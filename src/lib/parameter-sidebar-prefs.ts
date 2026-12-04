export type ParameterSidebarPreferences = Record<string, boolean>;

const STORAGE_KEY_PREFIX = "tray-creator:parameter-sidebar:";

export const EMPTY_PARAMETER_SIDEBAR_PREFERENCES: ParameterSidebarPreferences =
  Object.freeze({});

export function parameterSidebarStorageKey(mode: string): string {
  return `${STORAGE_KEY_PREFIX}${mode}:v1`;
}

function readRaw(mode: string): string | null {
  try {
    return window.localStorage.getItem(parameterSidebarStorageKey(mode));
  } catch {
    return null;
  }
}

/** 只接受本版本登记的可折叠组和布尔值；异常数据一律回退到空偏好。 */
export function parseParameterSidebarPreferences(
  raw: string | null,
  collapsibleIds: readonly string[],
): ParameterSidebarPreferences {
  if (!raw) return EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
  }
  const allowed = new Set(collapsibleIds);
  const entries = Object.entries(parsed).filter(
    ([id, value]) => allowed.has(id) && typeof value === "boolean",
  );
  return entries.length > 0 ? Object.fromEntries(entries) : EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
}

export function readParameterSidebarPreferences(
  mode: string,
  collapsibleIds: readonly string[],
): ParameterSidebarPreferences {
  if (typeof window === "undefined") return EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
  return parseParameterSidebarPreferences(readRaw(mode), collapsibleIds);
}

export function writeParameterSidebarPreferences(
  mode: string,
  preferences: ParameterSidebarPreferences,
): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(
      parameterSidebarStorageKey(mode),
      JSON.stringify(preferences),
    );
    return true;
  } catch {
    return false;
  }
}

// useSyncExternalStore 需要一个稳定快照：原始字符串不变时复用同一对象。
let cachedMode: string | null = null;
let cachedKey = "\u0000";
let cachedRaw: string | null = null;
let cachedPreferences: ParameterSidebarPreferences = EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
const listeners = new Set<() => void>();
// 写入失败时保留内存偏好；原始存储未变化前以内存为准。
const failedWrites = new Map<
  string,
  { raw: string | null; values: ParameterSidebarPreferences }
>();

function preferenceEntryId(mode: string, collapsibleKey: string): string {
  return `${mode}\u0000${collapsibleKey}`;
}

export function getParameterSidebarPreferencesSnapshot(
  mode: string,
  collapsibleKey: string,
): ParameterSidebarPreferences {
  if (typeof window === "undefined") return EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
  const raw = readRaw(mode);
  const memory = failedWrites.get(preferenceEntryId(mode, collapsibleKey));
  const effectiveRaw = memory && memory.raw === raw ? `memory:${raw ?? ""}` : raw;
  if (mode === cachedMode && collapsibleKey === cachedKey && effectiveRaw === cachedRaw) {
    return cachedPreferences;
  }
  cachedMode = mode;
  cachedKey = collapsibleKey;
  cachedRaw = effectiveRaw;
  cachedPreferences = memory && memory.raw === raw
    ? memory.values
    : parseParameterSidebarPreferences(
        raw,
        collapsibleKey ? collapsibleKey.split("|") : [],
      );
  return cachedPreferences;
}

/** 读取原始 JSON 中的全部布尔偏好，用于写入时保留当前不可见的组。 */
function readAllPreferences(raw: string | null): ParameterSidebarPreferences {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => typeof value === "boolean"),
    ) as ParameterSidebarPreferences;
  } catch {
    return {};
  }
}

export function subscribeParameterSidebarPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 按当前快照合并单个组的展开偏好，只写入用户手动选择。 */
export function commitParameterSidebarPreference(
  mode: string,
  collapsibleKey: string,
  id: string,
  open: boolean,
): void {
  // 与原始记录合并，避免当前不可见的组在写入其他组时丢失偏好。
  const raw = readRaw(mode);
  const entryId = preferenceEntryId(mode, collapsibleKey);
  const memory = failedWrites.get(entryId);
  const current = {
    ...readAllPreferences(raw),
    ...(memory && memory.raw === raw ? memory.values : {}),
  };
  const merged = { ...current, [id]: open };
  if (writeParameterSidebarPreferences(mode, merged)) {
    failedWrites.delete(entryId);
  } else {
    failedWrites.set(entryId, { raw, values: merged });
  }
  for (const listener of listeners) listener();
}
