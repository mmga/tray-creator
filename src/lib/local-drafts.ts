/**
 * 草稿持久化模块。
 *
 * 聚焦"localStorage 双写事务（record + index）与回滚"，
 * legacy 兼容读取已提取到 draft-legacy-normalize.ts。
 */
import { buildDraftSummary } from "@/lib/draft-summary";
import type { DraftParamsByMode } from "@/lib/draft-summary";
import {
  extractCompatibilityFields,
  normalizeListItem,
  type DraftListItemCompatibilityByMode,
  type DraftListItemShape,
  type DraftMode,
  type UnknownDraftListItem,
} from "@/lib/draft-legacy-normalize";
import { downloadParamFile } from "@/lib/param-download";
import {
  captureModeParamSnapshot,
  type ModeParamSnapshot,
} from "@/lib/mode-param-snapshot";
import { readDraftParamArtifact } from "@/lib/historical-param-artifact-reader";
import {
  buildCurrentParamArtifact,
  serializeCurrentParamArtifact,
  type CurrentParamArtifact,
} from "@/lib/current-param-artifact-encoder";

export type { DraftMode } from "@/lib/draft-legacy-normalize";
export type { DraftListItemCompatibilityByMode } from "@/lib/draft-legacy-normalize";

export type DraftListItem<M extends DraftMode = "stepped"> = DraftListItemShape<M>;

export type AnyDraftListItem = {
  [M in DraftMode]: DraftListItem<M>;
}[DraftMode];

export interface DraftRecord<M extends DraftMode = "stepped"> {
  storageVersion: 1;
  item: DraftListItem<M>;
  paramFile: CurrentParamArtifact<M>;
}

const DRAFT_INDEX_KEY = "tray-creator:drafts:index:v1";

const draftRecordKey = (
  mode: DraftMode | "simple-stepped" | "stepped-cad",
  id: string,
): string =>
  `tray-creator:drafts:${mode}:${id}:v1`;

function getCompatibleDraftRecordKeys(mode: DraftMode, id: string): string[] {
  const keys = [draftRecordKey(mode, id)];
  if (mode === "stepped") {
    keys.push(
      draftRecordKey("stepped-cad", id),
      draftRecordKey("simple-stepped", id),
    );
  }
  return keys;
}

function findStoredDraftRecord(mode: DraftMode, id: string) {
  let stored: string | null = null;
  for (const key of getCompatibleDraftRecordKeys(mode, id)) {
    const raw = getItemOrThrow(key);
    if (raw === null) continue;
    if (stored !== null && stored !== raw) {
      throw new Error("阶梯草稿编号冲突，已保留不同版本的记录。请从原备份恢复。");
    }
    stored = raw;
  }
  return stored;
}

export const MAX_DRAFTS_PER_MODE = 30;

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    throw new Error(
      `存储失败（可能超出配额）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function getItemOrThrow(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    throw new Error(
      `存储失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function removeItemOrThrow(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    throw new Error(
      `存储失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function describeStorageError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 当前格式只读索引。按需恢复旧尺寸或损坏摘要时，单条记录不能阻断其余草稿。
function readRecordSummary(mode: DraftMode, id: string) {
  try {
    return getDraft(mode, id)?.item.summary ?? null;
  } catch {
    return null;
  }
}

function parseIndex(raw: string | null, strict: boolean, refreshMode?: DraftMode): AnyDraftListItem[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const seen = new Set<string>();
      const items = parsed
        .map(item => item && typeof item === "object"
          ? normalizeListItem(item as UnknownDraftListItem, undefined, readRecordSummary, refreshMode)
          : null)
        .filter((item): item is AnyDraftListItem => {
          if (!item) return false;
          const key = draftRecordKey(item.mode, item.id);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      if (!strict || items.length === parsed.length) return items;
    }
  } catch {
    // 展示列表时容忍损坏，写入和整批备份必须保留完整索引。
  }
  if (strict) throw new Error("草稿索引损坏或编号重复，已停止操作以保留原数据");
  return [];
}

function readDraftIndex() {
  const raw = getItemOrThrow(DRAFT_INDEX_KEY);
  return { raw, items: parseIndex(raw, true) };
}

function buildListItem<M extends DraftMode>(
  snapshot: ModeParamSnapshot<M>,
  id: string,
  title: string,
  createdAt: string,
  updatedAt: string,
): DraftListItem<M> {
  const { mode } = snapshot;
  const summary = buildDraftSummary(snapshot);
  return {
    id,
    mode: mode as M,
    title,
    createdAt,
    updatedAt,
    summary,
    ...(extractCompatibilityFields(summary) as DraftListItemCompatibilityByMode[M]),
  };
}

export function getDraft<M extends DraftMode>(
  mode: M,
  id: string,
): DraftRecord<M> | null {
  const raw = findStoredDraftRecord(mode, id);
  if (raw === null) return null;
  let parsed: {
    storageVersion?: unknown;
    item?: UnknownDraftListItem;
    paramFile?: { version?: unknown; mode?: unknown; params?: unknown };
  };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed?.storageVersion !== 1 || !parsed.paramFile) return null;

  // 只有没写模式的旧草稿才沿用存储位置。显式声明必须通过参数文件的同一套校验。
  const { mode: storedMode = mode, version, params: rawParams } = parsed.paramFile;
  const params = readDraftParamArtifact({ version, mode: storedMode, params: rawParams }, mode);
  const itemSource = storedMode === "simple-stepped"
    ? { ...parsed.item, mode: "stepped", summary: undefined }
    : parsed.item ?? {};
  const item = normalizeListItem(itemSource, mode, () => buildDraftSummary({ mode, params }));
  if (!item || item.id !== id || item.mode !== mode) return null;
  return buildRecord(mode, item, params);
}

function buildRecord<M extends DraftMode>(
  mode: M,
  item: DraftListItem<M>,
  params: DraftParamsByMode[M],
): DraftRecord<M> {
  return {
    storageVersion: 1,
    item,
    paramFile: buildCurrentParamArtifact({ mode, params }),
  };
}

function writeRecord(key: string, raw: string | null) {
  if (raw === null) removeItemOrThrow(key);
  else safeSetItem(key, raw);
}

// 记录全部写好后才发布索引。中途失败时，即使某一项回滚失败也继续还原其余项。
function commitDraftChanges(
  index: ReturnType<typeof readDraftIndex>,
  changes: Map<string, string | null>,
  action: "保存" | "删除" = "保存",
) {
  const written = new Map<string, string | null>();
  try {
    for (const [key, value] of changes) {
      const previous = getItemOrThrow(key);
      if (value === previous) continue;
      writeRecord(key, value);
      written.set(key, previous);
    }
    if (getItemOrThrow(DRAFT_INDEX_KEY) !== index.raw) {
      throw new Error("草稿列表已变化，请重新打开草稿管理后再试");
    }
    safeSetItem(DRAFT_INDEX_KEY, JSON.stringify(index.items));
  } catch (error) {
    const failures: string[] = [];
    for (const [key, previous] of [...written].reverse()) {
      try {
        // 其他窗口可能已经提交同一条记录，只撤销仍属于本次写入的值。
        if (getItemOrThrow(key) === changes.get(key)) writeRecord(key, previous);
      } catch (rollbackError) {
        failures.push(describeStorageError(rollbackError));
      }
    }
    if (failures.length) {
      throw new Error(
        `${action}草稿失败且回滚失败：原始错误：${describeStorageError(error)}；回滚错误：${failures.join("，")}`,
      );
    }
    throw error;
  }
}

function saveExistingDraft<M extends DraftMode>(
  record: DraftRecord<M>,
  index: ReturnType<typeof readDraftIndex>,
): DraftRecord<M> {
  const { mode, id } = record.item;
  const position = index.items.findIndex(entry => entry.mode === mode && entry.id === id);
  if (position < 0) throw new Error("草稿不在索引中，请重新打开草稿管理后再试");
  index.items[position] = record.item as AnyDraftListItem;
  const [currentKey, ...legacyKeys] = getCompatibleDraftRecordKeys(mode, id);
  const changes = new Map<string, string | null>([[currentKey, JSON.stringify(record)]]);
  for (const key of legacyKeys) changes.set(key, null);
  commitDraftChanges(index, changes);
  return record;
}

function appendDrafts<M extends DraftMode>(
  mode: M,
  drafts: { title: string; params: DraftParamsByMode[M] }[],
  restoring: boolean,
): DraftRecord<M>[] {
  const index = readDraftIndex();
  const existing = index.items.filter(item => item.mode === mode);
  if (existing.length + drafts.length > MAX_DRAFTS_PER_MODE) {
    throw new Error(`草稿数量已达上限（${MAX_DRAFTS_PER_MODE} 个），当前还可添加 ${Math.max(0, MAX_DRAFTS_PER_MODE - existing.length)} 个`);
  }
  const names = new Set(existing.map(item => item.title));
  const changes = new Map<string, string>();
  const now = new Date().toISOString();
  const records = drafts.map(({ title, params }) => {
    const id = crypto.randomUUID();
    if (index.items.some(item => item.id === id) ||
        getCompatibleDraftRecordKeys(mode, id).some(key => getItemOrThrow(key) !== null)) {
      throw new Error("草稿编号冲突，请重试");
    }
    let name = title;
    if (restoring && names.has(name)) {
      name = `${title}（副本）`;
      for (let n = 2; names.has(name); n++) name = `${title}（副本 ${n}）`;
    }
    names.add(name);
    const item = buildListItem({ mode, params }, id, name, now, now);
    const record = buildRecord(mode, item, params);
    if (!restoring) readDraftParamArtifact(record.paramFile, mode);
    changes.set(draftRecordKey(mode, id), JSON.stringify(record));
    index.items.push(item as AnyDraftListItem);
    return record;
  });
  commitDraftChanges(index, changes);
  return records;
}

// ── 公共 API ──────────────────

function itemsForMode<M extends DraftMode>(items: AnyDraftListItem[], mode: M): DraftListItem<M>[] {
  return items
    .filter((item) => item.mode === mode)
    .sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    ) as unknown as DraftListItem<M>[];
}

export function listDrafts<M extends DraftMode>(mode: M): DraftListItem<M>[] {
  return itemsForMode(parseIndex(safeGetItem(DRAFT_INDEX_KEY), false, mode), mode);
}

const BACKUP_KIND = "tray-creator-drafts";
const BACKUP_VERSION = 1;

export function buildDraftBackup<M extends DraftMode>(mode: M) {
  const items = itemsForMode(readDraftIndex().items, mode);
  if (!items.length) throw new Error("当前模式暂无可备份的草稿");
  const drafts = items.map(({ id, title }) => {
    try {
      const record = getDraft(mode, id);
      if (!record || !title.trim()) throw new Error("记录缺失或已损坏，请从原备份恢复或重建");
      return { title, paramFile: record.paramFile };
    } catch (error) {
      throw new Error(`草稿「${title}」备份已中止：${describeStorageError(error)}`);
    }
  });
  return { kind: BACKUP_KIND, version: BACKUP_VERSION, mode, drafts };
}

export interface DraftRestorePreview {
  readonly titles: readonly string[];
  restore: () => number;
}

export function prepareDraftRestore<M extends DraftMode>(mode: M, data: unknown): DraftRestorePreview {
  if (!data || typeof data !== "object" || !("kind" in data) || data.kind !== BACKUP_KIND) {
    throw new Error("请选择草稿备份文件，单份参数请使用导入参数");
  }
  if (!("version" in data) || data.version !== BACKUP_VERSION) throw new Error("不支持的草稿备份版本");
  if (!("mode" in data) || data.mode !== mode) throw new Error("备份与当前模式不匹配，请切换到对应模式");
  if (!("drafts" in data) || !Array.isArray(data.drafts) ||
      data.drafts.length < 1 || data.drafts.length > MAX_DRAFTS_PER_MODE) {
    throw new Error(`备份应包含 1 至 ${MAX_DRAFTS_PER_MODE} 份草稿`);
  }
  const drafts = data.drafts.map((entry: unknown, i) => {
    if (!entry || typeof entry !== "object" || !("title" in entry) || !("paramFile" in entry)) {
      throw new Error(`第 ${i + 1} 份草稿格式错误`);
    }
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const file = entry.paramFile;
    if (!title || !file || typeof file !== "object" || !("version" in file)) {
      throw new Error(`第 ${i + 1} 份草稿缺少名称或参数文件`);
    }
    try {
      return { title, params: readDraftParamArtifact(file, mode) };
    } catch (error) {
      throw new Error(`第 ${i + 1} 份草稿无效：${describeStorageError(error)}`);
    }
  });
  return {
    titles: drafts.map(draft => draft.title),
    restore: () => appendDrafts(mode, drafts, true).length,
  };
}

export function createDraft<M extends DraftMode>(
  title: string,
  snapshot: ModeParamSnapshot<M>,
): DraftRecord<M> {
  const { mode, params } = snapshot;
  return appendDrafts(mode, [{ title: title.trim() || defaultDraftTitle(mode), params }], false)[0];
}

// 确认删除或改名时需要区分同一毫秒内的连续写入。
function nextDraftTime(previous: string) {
  return new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString();
}

export function updateDraft<M extends DraftMode>(
  id: string,
  title: string,
  snapshot: ModeParamSnapshot<M>,
  boundSnapshot?: string | null,
): DraftRecord<M> {
  const { mode, params } = snapshot;
  const index = readDraftIndex();
  const existing = getDraft(mode, id);
  if (!existing) throw new Error("草稿不存在或已损坏，当前编辑已保留。请在草稿列表中「另存新草稿」。");

  if (boundSnapshot != null) {
    const stored = serializeCurrentParamArtifact(existing.paramFile);
    if (boundSnapshot !== stored) {
      // 读回时可能补齐槽位快照等默认值，按相同规则复核，避免误报。
      const bound = readDraftParamArtifact(JSON.parse(boundSnapshot), mode);
      if (serializeCurrentParamArtifact({ mode, params: bound }) !== stored) {
        throw new Error("其他页面已更新这份草稿，当前编辑已保留。请在草稿列表中「另存新草稿」或重新加载。");
      }
    }
  }

  const now = nextDraftTime(existing.item.updatedAt);
  const cleanTitle = title.trim() || existing.item.title;
  const updatedItem = buildListItem(
    snapshot,
    id,
    cleanTitle,
    existing.item.createdAt,
    now,
  );

  const record = buildRecord(mode, updatedItem, params);
  readDraftParamArtifact(record.paramFile, mode);
  return saveExistingDraft(record, index);
}

export type DraftRevision = Pick<AnyDraftListItem, "id" | "updatedAt" | "title">;

function readUnchangedDraftIndex(mode: DraftMode, shown: DraftRevision) {
  const index = readDraftIndex();
  const latest = index.items.find(item => item.mode === mode && item.id === shown.id);
  if (!latest || latest.updatedAt !== shown.updatedAt || latest.title !== shown.title) {
    throw new Error("草稿已变化或被删除。请核对最新列表后再操作。");
  }
  return index;
}

export function renameDraft<M extends DraftMode>(
  mode: M,
  shown: DraftRevision,
  title: string,
): DraftRecord<M> {
  const index = readUnchangedDraftIndex(mode, shown);
  const existing = getDraft(mode, shown.id);
  if (!existing) throw new Error("草稿不存在或已损坏，请从原备份恢复或重建");

  const cleanTitle = title.trim();
  if (!cleanTitle) throw new Error("草稿名称不能为空");

  const updatedItem: DraftListItem<M> = {
    ...existing.item,
    title: cleanTitle,
    updatedAt: nextDraftTime(existing.item.updatedAt),
  };

  return saveExistingDraft(buildRecord(mode, updatedItem, existing.paramFile.params), index);
}

export function deleteDraft(mode: DraftMode, shown: DraftRevision): void {
  const index = readUnchangedDraftIndex(mode, shown);
  const { id } = shown;
  // 删除会清理历史键，不能同时删掉同编号的另一份设计。
  if (mode === "stepped") findStoredDraftRecord(mode, id);
  index.items = index.items.filter(item => item.mode !== mode || item.id !== id);
  commitDraftChanges(index, new Map(getCompatibleDraftRecordKeys(mode, id).map(key => [key, null])), "删除");
}

export function exportDraft<M extends DraftMode>(
  mode: M,
  id: string,
): void {
  const record = getDraft(mode, id);
  if (!record) throw new Error("草稿不存在或已损坏，请从原备份恢复或重建");

  const slug = record.item.title
    .replace(/[^\w\u4e00-\u9fa5-]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const filename = `${mode}-draft-${slug || id.slice(0, 8)}.json`;
  downloadParamFile(
    captureModeParamSnapshot(mode, record.paramFile.params),
    filename,
  );
}

export function defaultDraftTitle(mode: DraftMode = "stepped"): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const label = {
    grid: "网格草稿",
    custom: "自定义草稿",
    "base-converter": "底盘生成草稿",
    stepped: "阶梯草稿",
    "storage-stepped": "收纳阶梯草稿",
  }[mode];

  return `${label} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDraftTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
