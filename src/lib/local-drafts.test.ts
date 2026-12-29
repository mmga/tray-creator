import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { SIMPLE_STEPPED_LAYOUT_DEFAULTS } from "@/lib/simple-stepped-config";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { BASE_CONVERTER_DEFAULTS } from "@/lib/base-converter-config";
import { createDefaultStorageSteppedParams } from "@/lib/storage-stepped-config";
import type {
  CustomLayoutParams,
  SimpleSteppedLayoutParams,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { TrayParams } from "@/types/tray";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { serializeCurrentParamArtifact } from "@/lib/current-param-artifact-encoder";
import type { DraftParamsByMode } from "@/lib/draft-summary";
import type { DraftMode } from "@/lib/local-drafts";

const { downloadParamFileMock } = vi.hoisted(() => ({
  downloadParamFileMock: vi.fn(),
}));

vi.mock("@/lib/param-download", async () => {
  const actual = await vi.importActual<typeof import("@/lib/param-download")>(
    "@/lib/param-download",
  );
  return {
    ...actual,
    downloadParamFile: downloadParamFileMock,
  };
});

import {
  MAX_DRAFTS_PER_MODE,
  buildDraftBackup,
  createDraft as createDraftFromSnapshot,
  defaultDraftTitle,
  deleteDraft,
  exportDraft,
  formatDraftTime,
  getDraft,
  listDrafts,
  prepareDraftRestore,
  renameDraft,
  updateDraft as updateDraftFromSnapshot,
} from "@/lib/local-drafts";

function createDraft<M extends DraftMode>(
  title: string,
  mode: M,
  params: DraftParamsByMode[M],
) {
  return createDraftFromSnapshot(
    title,
    captureModeParamSnapshot(mode, params),
  );
}

function updateDraft<M extends DraftMode>(
  mode: M,
  id: string,
  title: string,
  params: DraftParamsByMode[M],
) {
  return updateDraftFromSnapshot(
    id,
    title,
    captureModeParamSnapshot(mode, params),
  );
}

function createGridParams(overrides: Partial<TrayParams> = {}): TrayParams {
  return {
    ...DEFAULT_TRAY_PARAMS,
    ...overrides,
  };
}

function createCustomParams(
  overrides: Partial<CustomLayoutParams> = {},
): CustomLayoutParams {
  return {
    ...CUSTOM_LAYOUT_DEFAULTS,
    ...overrides,
    slots:
      overrides.slots?.map((slot) => ({ ...slot })) ?? [
        {
          id: "custom-slot-1",
          x: 40,
          y: 50,
          shape: "circle",
          width: 25,
          height: 25,
          rotation: 0,
        },
      ],
  };
}

function createSteppedParams(
  overrides: Partial<SteppedLayoutParams> = {},
): SteppedLayoutParams {
  const groups =
    overrides.groups?.map((group) => ({ ...group })) ??
    STEPPED_LAYOUT_DEFAULTS.groups.map((group) => ({ ...group }));
  return {
    ...STEPPED_LAYOUT_DEFAULTS,
    ...overrides,
    groups,
    slots:
      overrides.slots?.map((slot) => ({ ...slot })) ?? [
        {
          id: "slot-1",
          x: 30,
          y: 40,
          shape: "circle",
          width: 25,
          height: 25,
          rotation: 0,
          groupId: groups[0].id,
        },
      ],
  };
}

function createSimpleSteppedParams(
  overrides: Partial<SimpleSteppedLayoutParams> = {},
): SimpleSteppedLayoutParams {
  const rows =
    overrides.rows?.map((row) => ({ ...row, slotIds: [...row.slotIds] })) ?? [
      {
        id: "row-1",
        name: "行 1",
        slotIds: ["simple-slot-1"],
      },
    ];
  return {
    ...SIMPLE_STEPPED_LAYOUT_DEFAULTS,
    ...overrides,
    rows,
    slots:
      overrides.slots?.map((slot) => ({ ...slot })) ?? [
        {
          id: "simple-slot-1",
          rowId: rows[0].id,
          shape: "circle",
          diameter: 25,
          x: 0,
          y: 0,
        },
      ],
  };
}

describe("local drafts", () => {
  it.each(["manual", "tangent"] as const)("%s 直边草稿往返保留转角方式、休眠参数及派生尺寸摘要", polygonCornerStyle => {
    const params = createCustomParams({ footprintStyle: "polygonal", traySizingMode: "fixed",
      polygonCornerStyle, smoothingRadius: 23, sideBevelWidth: 8, boundarySpacingIndependent: true, boundarySpacing: 2,
      slots: [{ id: "a", x: 20, y: 20, shape: "circle", width: 20, height: 20,
        slotWidth: 20, slotHeight: 20, rotation: 0 }] });
    const saved = createDraft("直边", "custom", params);
    expect(listDrafts("custom")[0].summary).toMatchObject({
      footprintStyle: "polygonal", trayWidth: polygonCornerStyle === "tangent" ? 24 : 28,
      trayDepth: polygonCornerStyle === "tangent" ? 24 : 28,
    });
    expect(getDraft("custom", saved.item.id)?.paramFile.params).toMatchObject({
      footprintStyle: "polygonal", polygonCornerStyle, traySizingMode: "fixed", smoothingRadius: 23, sideBevelWidth: 8,
    });
  });

  beforeEach(() => {
    localStorage.clear();
    let sequence = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => `draft-${++sequence}`);
    downloadParamFileMock.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-09T10:20:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const indexKey = "tray-creator:drafts:index:v1";

  it("读取索引失败时禁止写入空列表覆盖原草稿", () => {
    createDraft("原件", "grid", createGridParams());
    const before = { ...localStorage };
    const read = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === indexKey) throw new Error("无法读取");
      return read.call(this, key);
    });
    expect(() => createDraft("新建", "grid", createGridParams())).toThrow(/无法读取/);
    expect({ ...localStorage }).toEqual(before);
  });

  const modeSamples = [
    ["grid", createGridParams()],
    ["custom", createCustomParams()],
    ["stepped", createSteppedParams()],
    ["base-converter", BASE_CONVERTER_DEFAULTS],
    ["storage-stepped", createDefaultStorageSteppedParams("standard")],
  ] as const;

  it.each(modeSamples)("%s 新建后可以直接更新，读取补全的默认值不触发冲突", (mode, params) => {
    const snapshot = captureModeParamSnapshot(mode, params);
    const { item } = createDraftFromSnapshot("原件", snapshot);
    const bound = serializeCurrentParamArtifact(snapshot);
    expect(updateDraftFromSnapshot(item.id, "", snapshot, bound).item.id).toBe(item.id);
  });

  it.each(modeSamples)("%s 摘要和旧平铺尺寸都损坏时按原记录恢复，读取不回写", (mode, params) => {
    const { item } = createDraft("尺寸", mode, params);
    const key = `tray-creator:drafts:${mode}:${item.id}:v1`;
    const record = JSON.parse(localStorage.getItem(key)!);
    record.item.summary.trayWidth = "79.8";
    record.item.trayWidth = null;
    localStorage.setItem(indexKey, JSON.stringify([record.item]));
    localStorage.setItem(key, JSON.stringify(record));
    const before = { ...localStorage };
    expect(listDrafts(mode)[0].summary).toEqual(item.summary);
    expect(getDraft(mode, item.id)?.item.summary).toEqual(item.summary);
    expect(buildDraftBackup(mode).drafts).toHaveLength(1);
    expect({ ...localStorage }).toEqual(before);
  });

  it("单条摘要和原记录都不可读时仍可导出其他草稿，不允许丢弃损坏项写回", () => {
    const valid = createDraft("可读", "grid", createGridParams());
    const broken = createDraft("损坏", "grid", createGridParams());
    const bad = { ...broken.item, summary: { ...broken.item.summary, baseSizeLabel: {} } };
    localStorage.setItem(indexKey, JSON.stringify([bad, valid.item]));
    localStorage.setItem(`tray-creator:drafts:grid:${bad.id}:v1`, "{");
    const before = { ...localStorage };
    expect(listDrafts("grid").map(item => item.title)).toEqual(["可读"]);
    exportDraft("grid", valid.item.id);
    expect(downloadParamFileMock).toHaveBeenCalledOnce();
    expect(() => createDraft("新建", "grid", createGridParams())).toThrow(/索引/);
    expect({ ...localStorage }).toEqual(before);
  });

  it("能读取完整摘要时不逐份访问参数，收纳分层数值异常时才重算", () => {
    const { item } = createDraft("收纳", "storage-stepped", createDefaultStorageSteppedParams());
    const read = vi.spyOn(Storage.prototype, "getItem");
    expect(listDrafts("storage-stepped")[0].summary).toEqual(item.summary);
    expect(read).toHaveBeenCalledExactlyOnceWith(indexKey);
    for (const invalid of [{ trayDepths: ["42"] }, { slotCounts: 3 }, { interfaceVersion: {} }]) {
      const summary = { ...item.summary, ...invalid };
      localStorage.setItem(indexKey, JSON.stringify([{ ...item, summary }]));
      expect(listDrafts("storage-stepped")[0].summary).toEqual(item.summary);
    }
  });

  it.each(modeSamples)("备份和恢复 %s，仅追加新编号和本地重算的摘要", (mode, params) => {
    const original = createDraft("模型 A", mode, params);
    const backup = buildDraftBackup(mode);
    expect(backup.drafts).toHaveLength(1);
    expect(Object.keys(backup.drafts[0]).sort()).toEqual(["paramFile", "title"]);
    const data = JSON.parse(JSON.stringify(backup));
    Object.assign(data.drafts[0], { id: original.item.id, summary: { trayWidth: 99999 } });
    const preview = prepareDraftRestore(mode, data);
    expect(preview.titles).toEqual(["模型 A"]);
    expect(listDrafts(mode)).toHaveLength(1);
    data.drafts[0].paramFile.params = null;
    expect(preview.restore()).toBe(1);
    const copy = listDrafts(mode).find(entry => entry.id !== original.item.id)!;
    expect(copy.title).toBe("模型 A（副本）");
    expect(copy.summary).toEqual(original.item.summary);
    expect(getDraft(mode, copy.id)?.paramFile).toEqual(getDraft(mode, original.item.id)?.paramFile);
    expect(getDraft(mode, original.item.id)?.item.title).toBe("模型 A");
  });

  it("备份只包含当前模式，恢复检查完整文件后才能写入", () => {
    createDraft("其他模式", "custom", createCustomParams());
    createDraft("已保存", "grid", createGridParams());
    const backup = buildDraftBackup("grid");
    expect(backup.drafts).toHaveLength(1);
    const entry = backup.drafts[0];
    for (const invalid of [
      null, entry.paramFile, { ...backup, version: 777 }, { ...backup, mode: "custom" },
      { ...backup, drafts: [] }, { ...backup, drafts: Array(MAX_DRAFTS_PER_MODE + 1).fill(entry) },
      ...[null, { ...entry, title: "  " }, { ...entry, paramFile: entry.paramFile.params },
        { ...entry, paramFile: { ...entry.paramFile, version: 777 } },
        { ...entry, paramFile: { ...entry.paramFile, params: {} } },
        buildDraftBackup("custom").drafts[0],
      ].map(bad => ({ ...backup, drafts: [entry, bad] })),
    ]) expect(() => prepareDraftRestore("grid", invalid)).toThrow();
    expect(localStorage.length).toBe(3);
    expect(listDrafts("custom")).toHaveLength(1);
  });

  it("预览后新增的草稿也计入容量，超限时不写入任何副本", () => {
    createDraft("原件", "grid", createGridParams());
    const backup = buildDraftBackup("grid");
    const preview = prepareDraftRestore("grid", {
      ...backup, drafts: Array(MAX_DRAFTS_PER_MODE - 1).fill(backup.drafts[0]),
    });
    createDraft("新保存", "grid", createGridParams());
    expect(() => preview.restore()).toThrow(/上限/);
    expect(localStorage.length).toBe(3);
  });

  it.each(["第二份", "索引"])("恢复时写入%s失败，保留原索引和全部已有记录", (failAt) => {
    createDraft("保留", "grid", createGridParams());
    createDraft("保留二", "grid", createGridParams());
    const restore = prepareDraftRestore("grid", buildDraftBackup("grid"));
    const before = { ...localStorage };
    const write = Storage.prototype.setItem;
    let writes = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (failAt === "索引" ? key === indexKey : ++writes === 2) throw new DOMException("配额不足");
      write.call(this, key, value);
    });
    expect(() => restore.restore()).toThrow(/配额不足/);
    expect({ ...localStorage }).toEqual(before);
  });

  it("写记录时发现索引已被其他窗口更新，保留新索引并清理本次副本", () => {
    const original = createDraft("原件", "grid", createGridParams());
    const preview = prepareDraftRestore("grid", buildDraftBackup("grid"));
    const changed = JSON.stringify([{ ...original.item, title: "已改名" }]);
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      write.call(this, key, value);
      if (key !== indexKey) write.call(this, indexKey, changed);
    });
    expect(() => preview.restore()).toThrow(/列表已变化/);
    expect(localStorage.getItem(indexKey)).toBe(changed);
    expect(localStorage.length).toBe(2);
  });

  it("另一窗口已提交同一草稿时，回滚不能覆盖它的记录", () => {
    const original = createDraft("原件", "grid", createGridParams());
    const other = { ...original, item: { ...original.item, title: "另一窗口提交的版本" } };
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(function (this: Storage, key, value) {
      write.call(this, key, value);
      write.call(this, key, JSON.stringify(other));
      write.call(this, indexKey, JSON.stringify([other.item]));
    });
    expect(() => renameDraft("grid", original.item, "当前窗口改名")).toThrow(/列表已变化/);
    expect(listDrafts("grid")[0].title).toBe(other.item.title);
    expect(getDraft("grid", original.item.id)?.item.title).toBe(other.item.title);
  });

  it("旧列表上的删除或改名不能作用于已保存的新版本，新列表仍可操作", () => {
    const original = createDraft("初稿", "grid", createGridParams());
    const updated = updateDraft("grid", original.item.id, "", createGridParams({ holeDepth: 4 }));
    const latest = { ...localStorage };
    expect(() => deleteDraft("grid", original.item)).toThrow(/已变化/);
    expect(() => renameDraft("grid", original.item, "过期改名")).toThrow(/已变化/);
    expect({ ...localStorage }).toEqual(latest);
    const renamed = renameDraft("grid", updated.item, "新版");
    expect(() => deleteDraft("grid", updated.item)).toThrow(/已变化/);
    expect(getDraft("grid", original.item.id)?.paramFile.params.holeDepth).toBe(4);
    deleteDraft("grid", renamed.item);
    expect(listDrafts("grid")).toEqual([]);
  });

  it.each([
    ["间距", { params: { ...createGridParams(), spacing: "11" } }, /间距|spacing/],
    ["超深凹槽", { params: createGridParams({ holeDepth: 5 }) }, /凹槽深度.*holeDepth.*5.*4/],
    ["行数超限", { params: createGridParams({ rows: 31 }) }, /rows.*31.*30/],
    ["未知模式", { mode: "future-grid" }, /模式|Mode/],
    ["空模式", { mode: null }, /模式|Mode/],
    ["未来版本", { version: 999 }, /版本/],
  ] as const)("草稿%s异常时保留具体报错与重建指引，禁止改写或导出", (_, invalid, reason) => {
    const { item, paramFile } = createDraft("旧设计", "grid", createGridParams());
    const key = `tray-creator:drafts:grid:${item.id}:v1`;
    localStorage.setItem(key, JSON.stringify({ storageVersion: 1, item, paramFile: { ...paramFile, ...invalid } }));
    const before = { ...localStorage };
    for (const action of [
      () => getDraft("grid", item.id),
      () => exportDraft("grid", item.id),
      () => buildDraftBackup("grid"),
      () => renameDraft("grid", item, "新名"),
      () => updateDraft("grid", item.id, "", createGridParams()),
    ]) {
      expect(action).toThrow(reason);
      expect(action).toThrow(/重建/);
    }
    expect(() => buildDraftBackup("grid")).toThrow(/旧设计/);
    expect({ ...localStorage }).toEqual(before);
    expect(downloadParamFileMock).not.toHaveBeenCalled();
  });

  it("新建、覆盖和批量恢复前拒绝读取时会被改尺寸的参数", () => {
    const { item } = createDraft("已有草稿", "grid", createGridParams());
    const backup = buildDraftBackup("grid");
    const params = createGridParams({ holeDepth: 5 });
    const before = { ...localStorage };
    expect(() => createDraft("超深", "grid", params)).toThrow(/holeDepth.*重建/);
    expect(() => updateDraft("grid", item.id, "", params)).toThrow(/holeDepth.*重建/);
    const entry = backup.drafts[0];
    backup.drafts.push({ ...entry, paramFile: { ...entry.paramFile, params } });
    expect(() => prepareDraftRestore("grid", backup)).toThrow(/第 2 份.*holeDepth.*重建/);
    expect({ ...localStorage }).toEqual(before);
  });

  it("缺少模式的旧草稿仍可按存储位置和参数结构读取", () => {
    const { item } = createDraft("旧设计", "grid", createGridParams());
    const key = `tray-creator:drafts:grid:${item.id}:v1`;
    const paramFile = { version: 1, params: createGridParams({ rows: 4 }) };
    localStorage.setItem(key, JSON.stringify({ storageVersion: 1, item, paramFile }));
    expect(getDraft("grid", item.id)?.paramFile.params.rows).toBe(4);
  });

  it("同模式索引重复时只展示一个入口，禁止一并删除、覆盖或备份", () => {
    const { item } = createDraft("保留", "grid", createGridParams());
    localStorage.setItem(indexKey, JSON.stringify([item, { ...item, title: "同编号" }]));
    const before = { ...localStorage };
    expect(listDrafts("grid")).toHaveLength(1);
    expect(() => deleteDraft("grid", item)).toThrow(/索引/);
    expect(() => updateDraft("grid", item.id, "", createGridParams())).toThrow(/索引/);
    expect(() => buildDraftBackup("grid")).toThrow(/索引/);
    expect({ ...localStorage }).toEqual(before);
  });

  it("同编号的当前阶梯和历史记录内容不同时不擅自选择或清理", () => {
    const { item, paramFile } = createDraft("保留", "stepped", createSteppedParams());
    const oldKey = `tray-creator:drafts:stepped-cad:${item.id}:v1`;
    const legacy = { ...paramFile, mode: "stepped-cad", params: { ...paramFile.params, trayWidth: 148 } };
    localStorage.setItem(oldKey, JSON.stringify({ storageVersion: 1, item, paramFile: legacy }));
    const before = { ...localStorage };
    expect(() => getDraft("stepped", item.id)).toThrow(/编号冲突/);
    expect(() => renameDraft("stepped", item, "改名")).toThrow(/编号冲突/);
    expect(() => deleteDraft("stepped", item)).toThrow(/编号冲突/);
    expect(() => buildDraftBackup("stepped")).toThrow(/编号冲突/);
    expect({ ...localStorage }).toEqual(before);
  });

  it("拒绝备份缺失的记录，索引损坏时不覆盖旧数据", () => {
    const first = createDraft("保留", "grid", createGridParams());
    const preview = prepareDraftRestore("grid", buildDraftBackup("grid"));
    const second = createDraft("找不到内容", "grid", createGridParams());
    localStorage.removeItem(`tray-creator:drafts:grid:${second.item.id}:v1`);
    expect(() => buildDraftBackup("grid")).toThrow(/找不到内容/);
    for (const raw of ["{bad-json", "{}", "[null]", JSON.stringify([first.item, { id: "遗漏" }])]) {
      localStorage.setItem(indexKey, raw);
      const before = { ...localStorage };
      expect(() => preview.restore()).toThrow(/索引/);
      expect(() => createDraft("新建", "grid", createGridParams())).toThrow(/索引/);
      expect(() => renameDraft("grid", first.item, "改名")).toThrow(/索引/);
      expect(() => deleteDraft("grid", first.item)).toThrow(/索引/);
      expect({ ...localStorage }).toEqual(before);
    }
  });

  it("恢复时即使新编号与没有索引的旧记录冲突也不覆盖", () => {
    createDraft("原件", "grid", createGridParams());
    const preview = prepareDraftRestore("grid", buildDraftBackup("grid"));
    vi.spyOn(crypto, "randomUUID").mockReturnValue("unlisted");
    const key = "tray-creator:drafts:grid:unlisted:v1";
    localStorage.setItem(key, "保留旧数据");
    expect(() => preview.restore()).toThrow(/编号/);
    expect(localStorage.getItem(key)).toBe("保留旧数据");
    expect(listDrafts("grid")).toHaveLength(1);
  });

  it("底盘草稿保留已关闭的孔位和完整坐标精度", () => {
    const magnetPostHoles = {
      schemaVersion: 1 as const,
      defaultPattern: { diameter: 4, depth: 2, holes: [] },
      overridesByTargetId: {
        conversion: { diameter: 4, depth: 2, holes: [{ id: "left", offsetX: -4.00001, offsetY: 0 }] },
      },
    };
    const params = { ...BASE_CONVERTER_DEFAULTS, magnetPostHolesEnabled: false, magnetPostHoles };
    const draft = createDraft("底盘孔位", "base-converter", params);
    expect(getDraft("base-converter", draft.item.id)?.paramFile).toMatchObject({
      version: 2, mode: "base-converter", params: { magnetPostHolesEnabled: false, magnetPostHoles },
    });
  });

  it.each([
    ["custom", createCustomParams()],
    ["stepped", createSteppedParams()],
  ] as const)("%s 旧草稿的休眠长宽只在本模式回读，列表不改写原件", (mode, params) => {
    const { item } = createDraft("旧尺寸", mode, params);
    const key = `tray-creator:drafts:${mode}:${item.id}:v1`;
    const record = JSON.parse(localStorage.getItem(key)!);
    record.item.trayWidth = record.item.summary.trayWidth = 260;
    record.item.trayDepth = record.item.summary.trayDepth = 260;
    delete record.item.summary.footprintStyle;
    localStorage.setItem(key, JSON.stringify(record));
    localStorage.setItem(indexKey, JSON.stringify([record.item]));
    const before = { ...localStorage };
    const read = vi.spyOn(Storage.prototype, "getItem");
    listDrafts("grid");
    expect(read).toHaveBeenCalledTimes(1);
    const size = { trayWidth: 35.6, trayDepth: 35.6 };
    expect(listDrafts(mode)[0]).toMatchObject({ ...size, summary: size });
    expect(getDraft(mode, item.id)?.item.summary).toMatchObject(size);
    expect({ ...localStorage }).toEqual(before);
  });

  it("新草稿只读索引，自动矩形计入斜角和独立边距，贴合忽略固定长宽", () => {
    createDraft("斜角", "custom", createCustomParams({
      boundarySpacingIndependent: true, boundarySpacing: 2, sideBevelWidth: 1,
    }));
    createDraft("贴合", "custom", createCustomParams({ footprintStyle: "contoured", traySizingMode: "fixed" }));
    const read = vi.spyOn(Storage.prototype, "getItem");
    const items = listDrafts("custom");
    expect(items.find(item => item.title === "斜角")).toMatchObject({ trayWidth: 31.6, trayDepth: 31.6 });
    expect(items.find(item => item.title === "贴合")).toMatchObject({ trayWidth: 35.6, trayDepth: 35.6 });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("creates, lists, and reads stepped drafts with derived summary fields", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("test-uuid");
    const record = createDraft("   ", "stepped", createSteppedParams());

    expect(record.item.id).toBe("test-uuid");
    expect(record.item.title).toBe(defaultDraftTitle());
    expect(record.item.summary).toEqual({
      mode: "stepped",
      footprintStyle: "contoured",
      groupCount: 1,
      slotCount: 1,
      trayWidth: 35.6,
      trayDepth: 35.6,
    });

    expect(listDrafts("stepped")).toEqual([record.item]);
    const loaded = getDraft("stepped", record.item.id);
    expect(loaded).toMatchObject({
      storageVersion: 1,
      item: record.item,
      paramFile: {
        version: 2,
        mode: "stepped",
        params: expect.objectContaining({
          enableSplitAssembly: false,
          baseHoleSize: "20",
        }),
      },
    });
    expect(loaded?.paramFile.params.slots[0]).toMatchObject({
      slotDefinitionId: "circle-25",
      slotWidth: 25.6,
      slotHeight: 25.6,
    });
    expect(loaded?.paramFile.params).not.toHaveProperty("activeGroupId");
  });

  it("读取历史 CAD 草稿为统一阶梯，并在更新时迁移存储键", () => {
    const id = "cad-stepped";
    const params = createSteppedParams();
    const item = {
      id,
      mode: "stepped-cad",
      title: "CAD 阶梯",
      createdAt: "2026-04-08T10:20:00.000Z",
      updatedAt: "2026-04-08T10:20:00.000Z",
      groupCount: 1,
      slotCount: 1,
      trayWidth: 260,
      trayDepth: 260,
    };
    localStorage.setItem("tray-creator:drafts:index:v1", JSON.stringify([item]));
    localStorage.setItem(
      `tray-creator:drafts:stepped-cad:${id}:v1`,
      JSON.stringify({
        storageVersion: 1,
        item,
        paramFile: {
          version: 1,
          mode: "stepped-cad",
          params: { ...params, enableSplitAssembly: undefined },
        },
      }),
    );

    expect(listDrafts("stepped").map((draft) => draft.id)).toEqual([id]);
    expect(getDraft("stepped", id)?.paramFile.params.enableSplitAssembly).toBe(true);
    const backup = buildDraftBackup("stepped");
    expect(backup.drafts[0].paramFile).toMatchObject({
      version: 2, mode: "stepped", params: { enableSplitAssembly: true },
    });
    expect(prepareDraftRestore("stepped", backup).titles).toEqual(["CAD 阶梯"]);

    updateDraft("stepped", id, "已迁移", params);
    expect(localStorage.getItem(`tray-creator:drafts:stepped:${id}:v1`)).not.toBeNull();
    expect(localStorage.getItem(`tray-creator:drafts:stepped-cad:${id}:v1`)).toBeNull();
  });

  it("当前阶梯 Draft 也通过 Historical Param Artifact Reader 归一化", () => {
    const record = createDraft("待归一化阶梯", "stepped", createSteppedParams());
    const key = `tray-creator:drafts:stepped:${record.item.id}:v1`;
    const stored = JSON.parse(localStorage.getItem(key)!);
    delete stored.paramFile.params.enableSplitAssembly;
    delete stored.paramFile.params.slots[0].slotWidth;
    delete stored.paramFile.params.slots[0].slotHeight;
    localStorage.setItem(key, JSON.stringify(stored));

    const loaded = getDraft("stepped", record.item.id);

    expect(loaded?.paramFile.params.enableSplitAssembly).toBe(false);
    expect(loaded?.paramFile.params.slots[0]).toMatchObject({
      slotDefinitionId: "circle-25",
      slotWidth: 25.6,
      slotHeight: 25.6,
    });
  });

  it("在阶梯草稿中发现历史简易阶梯并在更新时迁移存储键", () => {
    const id = "legacy-simple-stepped";
    const params = createSimpleSteppedParams({
      trayWidth: 180,
      trayDepth: 120,
    });
    const item = {
      id,
      mode: "simple-stepped",
      title: "历史简易阶梯",
      createdAt: "2026-04-08T10:20:00.000Z",
      updatedAt: "2026-04-08T10:20:00.000Z",
      rowCount: 1,
      slotCount: 1,
      trayWidth: 180,
      trayDepth: 120,
    };
    localStorage.setItem("tray-creator:drafts:index:v1", JSON.stringify([item]));
    localStorage.setItem(
      `tray-creator:drafts:simple-stepped:${id}:v1`,
      JSON.stringify({
        storageVersion: 1,
        item,
        paramFile: {
          version: 1,
          mode: "simple-stepped",
          params,
        },
      }),
    );

    expect(listDrafts("stepped").map((draft) => draft.id)).toEqual([id]);
    const converted = getDraft("stepped", id);
    expect(converted?.paramFile.mode).toBe("stepped");
    expect(converted?.paramFile.params).toMatchObject({
      footprintStyle: "rectangular",
      traySizingMode: "fixed",
      trayWidth: 180,
      trayDepth: 120,
    });
    expect(converted?.item.summary).toMatchObject({
      mode: "stepped",
      groupCount: 1,
      slotCount: 1,
    });

    updateDraft("stepped", id, "已迁移简易阶梯", converted!.paramFile.params);
    expect(localStorage.getItem(`tray-creator:drafts:stepped:${id}:v1`)).not.toBeNull();
    expect(localStorage.getItem(`tray-creator:drafts:simple-stepped:${id}:v1`)).toBeNull();
  });

  it("stores base converter drafts with source and target standards", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("converter-1");
    const record = createDraft(
      "转换底盘",
      "base-converter",
      BASE_CONVERTER_DEFAULTS,
    );
    expect(record.item.summary).toEqual({
      mode: "base-converter",
      sourceLabel: "20 × 20mm",
      targetLabel: "Ø25mm",
      trayWidth: 25,
      trayDepth: 25,
    });
    expect(listDrafts("base-converter")).toEqual([record.item]);
  });

  it("records a square plain draft with its preset footprint", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("square-base");
    const record = createDraft("方形底盘", "base-converter", {
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
      squareBaseStandardId: "old-world-25x50",
      squareBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
        standardId: "old-world-25x50",
        name: "25 × 50mm",
        width: 25,
        depth: 50,
      },
    });

    expect(record.item.summary).toMatchObject({
      mode: "base-converter",
      sourceLabel: "普通底盘 · 方形",
      targetLabel: "25 × 50mm",
      trayWidth: 25,
      trayDepth: 50,
    });
  });

  it("fills the square shape defaults when reading legacy base converter drafts", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("converter-legacy-shape");
    const record = createDraft(
      "旧普通底盘",
      "base-converter",
      BASE_CONVERTER_DEFAULTS,
    );
    const key = `tray-creator:drafts:base-converter:${record.item.id}:v1`;
    const stored = JSON.parse(localStorage.getItem(key)!);
    delete stored.paramFile.params.plainBaseShape;
    delete stored.paramFile.params.squareBaseStandardId;
    delete stored.paramFile.params.squareBaseSnapshot;
    localStorage.setItem(key, JSON.stringify(stored));

    expect(getDraft("base-converter", record.item.id)?.paramFile.params)
      .toMatchObject({
        plainBaseShape: "circle",
        squareBaseStandardId: "old-world-25x25",
        squareBaseSnapshot: {
          width: 25,
          depth: 25,
          height: 4,
          topInset: 1.5,
          cornerRadius: 0,
        },
      });
  });

  it("distinguishes ordinary and push-fit base drafts", () => {
    vi.spyOn(crypto, "randomUUID")
      .mockReturnValueOnce("plain-base")
      .mockReturnValueOnce("push-fit-base");
    const plain = createDraft("普通底盘", "base-converter", {
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
    });
    const pushFit = createDraft("简版底盘", "base-converter", {
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit",
      pushFitHexHole: { acrossFlats: 3, offsetX: 1.2, offsetY: -0.8 },
    });

    expect(plain.item.summary).toMatchObject({
      sourceLabel: "普通底盘",
      targetLabel: "Ø32mm",
      trayWidth: 32,
      trayDepth: 32,
    });
    expect(pushFit.item.summary).toMatchObject({
      sourceLabel: "简版底盘 · 六边孔 3mm · X1.2 Y-0.8",
      targetLabel: "Ø32mm",
      trayWidth: 32,
      trayDepth: 32,
    });
  });

  it("migrates legacy base converter drafts to reproducible geometry snapshots when read", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("converter-legacy");
    const record = createDraft(
      "旧转换底盘",
      "base-converter",
      BASE_CONVERTER_DEFAULTS,
    );
    const key = `tray-creator:drafts:base-converter:${record.item.id}:v1`;
    const stored = JSON.parse(localStorage.getItem(key)!);
    stored.paramFile.params = {
      sourceStandardId: "source-25x50",
      targetStandardId: "target-ellipse-35x60",
      floorThickness: 1.2,
      recessDepth: 2,
    };
    localStorage.setItem(key, JSON.stringify(stored));

    expect(getDraft("base-converter", record.item.id)?.paramFile.params)
      .toMatchObject({
        conversionClearance: 0.2,
        sideBevelWidth: 0,
        geometrySnapshot: {
          source: {
            standardId: "source-25x50",
            fitWidth: 25,
            fitDepth: 50,
          },
          target: {
            standardId: "target-ellipse-35x60",
            profileExponent: 2.05,
          },
        },
      });
  });

  it("normalizes legacy fields in current-mode draft records", () => {
    vi.spyOn(crypto, "randomUUID")
      .mockReturnValueOnce("legacy-grid")
      .mockReturnValueOnce("legacy-custom")
      .mockReturnValueOnce("legacy-stepped");
    const grid = createDraft("旧网格", "grid", createGridParams());
    const custom = createDraft("旧自定义", "custom", createCustomParams());
    const stepped = createDraft("旧阶梯", "stepped", createSteppedParams());

    const removeFields = (mode: DraftMode, id: string, fields: string[]) => {
      const key = `tray-creator:drafts:${mode}:${id}:v1`;
      const stored = JSON.parse(localStorage.getItem(key)!);
      for (const field of fields) {
        delete stored.paramFile.params[field];
      }
      localStorage.setItem(key, JSON.stringify(stored));
    };
    removeFields("grid", grid.item.id, ["slotDefinitionId", "slotDiameter"]);
    removeFields("custom", custom.item.id, ["footprintStyle", "smoothingRadius"]);
    removeFields("stepped", stepped.item.id, [
      "footprintStyle",
      "boundarySpacing",
      "boundarySpacingIndependent",
    ]);

    expect(getDraft("grid", grid.item.id)?.paramFile.params).toMatchObject({
      slotDefinitionId: DEFAULT_TRAY_PARAMS.slotDefinitionId,
      slotDiameter: DEFAULT_TRAY_PARAMS.slotDiameter,
    });
    expect(getDraft("custom", custom.item.id)?.paramFile.params).toMatchObject({
      footprintStyle: "rectangular",
      smoothingRadius: CUSTOM_LAYOUT_DEFAULTS.smoothingRadius,
    });
    expect(getDraft("stepped", stepped.item.id)?.paramFile.params).toMatchObject({
      footprintStyle: "contoured",
      boundarySpacing: STEPPED_LAYOUT_DEFAULTS.spacing,
      boundarySpacingIndependent: false,
    });
  });

  it("stores custom conversion snapshots and derives draft summaries from them", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("converter-custom");
    const params = {
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: "custom-source-draft",
      targetStandardId: "custom-target-draft",
      geometrySnapshot: {
        source: {
          customId: "custom-source-draft",
          name: "草稿源规格",
          shape: "rectangle" as const,
          nominalWidth: 20,
          nominalDepth: 40,
          fitWidth: 19.8,
          fitDepth: 39.7,
          cornerRadius: 2,
        },
        target: {
          customId: "custom-target-draft",
          name: "草稿目标规格",
          shape: "ellipse" as const,
          width: 30,
          depth: 50,
          profileExponent: 3,
        },
      },
    };

    const record = createDraft(
      "自定义转换底盘",
      "base-converter",
      params,
    );

    expect(record.paramFile.params).toEqual(params);
    expect(record.item.summary).toEqual({
      mode: "base-converter",
      sourceLabel: "草稿源规格",
      targetLabel: "草稿目标规格",
      trayWidth: 30,
      trayDepth: 50,
    });
  });

  it("stores and lists drafts independently per mode", () => {
    vi.spyOn(crypto, "randomUUID")
      .mockReturnValueOnce("grid-1")
      .mockReturnValueOnce("custom-1")
      .mockReturnValueOnce("stepped-1");

    const grid = createDraft(
      "网格草稿",
      "grid",
      createGridParams({
        rows: 1,
        columns: 2,
        holeDiameter: 25,
        slotDiameter: 25.2,
        halfCircleSlots: true,
      }),
    );
    const custom = createDraft(
      "自定义草稿",
      "custom",
      createCustomParams({
        traySizingMode: "fixed",
        trayWidth: 120,
        trayDepth: 80,
      }),
    );
    const stepped = createDraft("阶梯草稿", "stepped", createSteppedParams());

    expect(listDrafts("grid").map((item) => item.id)).toEqual([grid.item.id]);
    expect(listDrafts("custom").map((item) => item.id)).toEqual([
      custom.item.id,
    ]);
    expect(listDrafts("stepped").map((item) => item.id)).toEqual([
      stepped.item.id,
    ]);

    expect(grid.item.summary).toEqual({
      mode: "grid",
      kind: "tray",
      rows: 1,
      columns: 2,
      structureMode: "half-circle",
      baseSizeLabel: "25mm",
      trayWidth: 65.4,
      trayDepth: 35.2,
    });
    expect(custom.item.summary).toEqual({
      mode: "custom",
      kind: "tray",
      footprintStyle: "rectangular",
      slotCount: 1,
      trayWidth: 120,
      trayDepth: 80,
    });
  });

  it("updates, renames, deletes, and exports stored drafts", () => {
    const initial = createDraft(" 初始草稿 ", "stepped", createSteppedParams());
    vi.advanceTimersByTime(60_000);

    const nextParams = createSteppedParams({
      trayWidth: 180,
      trayDepth: 170,
      slots: [
        {
          id: "slot-1",
          x: 30,
          y: 40,
          shape: "circle",
          width: 25,
          height: 25,
          rotation: 0,
          groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        },
        {
          id: "slot-2",
          x: 70,
          y: 80,
          shape: "circle",
          width: 32,
          height: 32,
          rotation: 0,
          groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        },
      ],
    });
    const updated = updateDraft(
      "stepped",
      initial.item.id,
      "更新后草稿",
      nextParams,
    );

    expect(updated.item.title).toBe("更新后草稿");
    // 两轴中心距 40，加上半径 12.8、16.2 和两侧各 5 mm 的边距。
    expect(updated.item.summary).toMatchObject({
      mode: "stepped",
      slotCount: 2,
      trayWidth: 79,
      trayDepth: 79,
    });
    expect(updated.paramFile.params).toMatchObject({ trayWidth: 180, trayDepth: 170 });
    expect(updated.item.updatedAt).not.toBe(initial.item.updatedAt);

    const renamed = renameDraft("stepped", updated.item, "  Final Draft  ");
    expect(renamed.item.title).toBe("Final Draft");
    expect(getDraft("stepped", initial.item.id)?.item.title).toBe("Final Draft");

    const normalizedParams = getDraft(
      "stepped",
      initial.item.id,
    )!.paramFile.params;
    exportDraft("stepped", initial.item.id);
    expect(downloadParamFileMock).toHaveBeenCalledWith(
      {
        mode: "stepped",
        params: normalizedParams,
      },
      "stepped-draft-final-draft.json",
    );

    deleteDraft("stepped", renamed.item);
    expect(getDraft("stepped", initial.item.id)).toBeNull();
    expect(listDrafts("stepped")).toEqual([]);
  });

  it("sorts drafts by updated time and formats timestamps", () => {
    vi.spyOn(crypto, "randomUUID")
      .mockReturnValueOnce("draft-1")
      .mockReturnValueOnce("draft-2");

    createDraft("旧草稿", "stepped", createSteppedParams());
    vi.advanceTimersByTime(60_000);
    const newer = createDraft("新草稿", "stepped", createSteppedParams());

    expect(listDrafts("stepped").map((item) => item.id)).toEqual([
      newer.item.id,
      "draft-1",
    ]);
    expect(formatDraftTime(newer.item.updatedAt)).toBe("2026-04-09 10:21");
    expect(formatDraftTime("not-a-date")).toBe("not-a-date");
  });

  it("recovers from corrupt storage payloads", () => {
    localStorage.setItem("tray-creator:drafts:index:v1", "{bad-json");
    expect(listDrafts("stepped")).toEqual([]);

    localStorage.setItem(
      "tray-creator:drafts:stepped:bad:v1",
      JSON.stringify({ storageVersion: 2 }),
    );
    expect(getDraft("stepped", "bad")).toBeNull();
  });

  it("keeps reading legacy stepped records through the generic API", () => {
    const legacyItem = {
      id: "legacy-stepped",
      mode: "stepped" as const,
      title: "旧阶梯草稿",
      createdAt: "2026-04-09T10:20:00.000Z",
      updatedAt: "2026-04-09T10:20:00.000Z",
      slotCount: 2,
      groupCount: 1,
      trayWidth: 180,
      trayDepth: 160,
    };
    localStorage.setItem(
      "tray-creator:drafts:index:v1",
      JSON.stringify([legacyItem]),
    );
    localStorage.setItem(
      "tray-creator:drafts:stepped:legacy-stepped:v1",
      JSON.stringify({
        storageVersion: 1,
        item: legacyItem,
        paramFile: {
          version: 1,
          mode: "stepped",
          params: createSteppedParams({
            trayWidth: 180,
            trayDepth: 160,
            slots: [
              {
                id: "slot-1",
                x: 30,
                y: 40,
                shape: "circle",
                width: 25,
                height: 25,
                rotation: 0,
                groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
              },
              {
                id: "slot-2",
                x: 70,
                y: 80,
                shape: "circle",
                width: 32,
                height: 32,
                rotation: 0,
                groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
              },
            ],
          }),
        },
      }),
    );

    expect(getDraft("stepped", "legacy-stepped")?.paramFile.mode).toBe(
      "stepped",
    );
    expect(listDrafts("stepped")[0]?.summary).toEqual({
      mode: "stepped",
      footprintStyle: "contoured",
      groupCount: 1,
      slotCount: 2,
      trayWidth: 79,
      trayDepth: 79,
    });
  });

  it("enforces draft limits per mode and rolls back create failures", () => {
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      const nextId = localStorage.length.toString();
      return `draft-${nextId}`;
    });

    for (let index = 0; index < MAX_DRAFTS_PER_MODE; index += 1) {
      createDraft(`草稿 ${index}`, "grid", createGridParams());
    }

    expect(() =>
      createDraft("超限草稿", "grid", createGridParams()),
    ).toThrow(`草稿数量已达上限（${MAX_DRAFTS_PER_MODE} 个）`);
    expect(() =>
      createDraft("custom still ok", "custom", createCustomParams()),
    ).not.toThrow();

    localStorage.clear();
    vi.spyOn(crypto, "randomUUID").mockReturnValue("rollback-id");
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (key === "tray-creator:drafts:index:v1") {
        throw new DOMException("Quota exceeded");
      }
      return originalSetItem.call(this, key, value);
    });

    expect(() =>
      createDraft("失败草稿", "stepped", createSteppedParams()),
    ).toThrow("存储失败");
    expect(getDraft("stepped", "rollback-id")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("rolls draft records back when updating the index fails", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("persisted-id");
    const initial = createDraft("原始标题", "stepped", createSteppedParams());
    const originalSetItem = Storage.prototype.setItem;

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (key === "tray-creator:drafts:index:v1") {
        throw new DOMException("Quota exceeded");
      }
      return originalSetItem.call(this, key, value);
    });

    expect(() =>
      updateDraft(
        "stepped",
        initial.item.id,
        "不会成功",
        createSteppedParams({ trayWidth: 180 }),
      ),
    ).toThrow("存储失败");

    expect(getDraft("stepped", initial.item.id)?.item.title).toBe("原始标题");
    expect(
      (getDraft("stepped", initial.item.id)?.paramFile.params as SteppedLayoutParams)
        .trayWidth,
    ).toBe(STEPPED_LAYOUT_DEFAULTS.trayWidth);
  });

  it("reports when a failed create cannot remove its orphan record", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("orphaned-create-id");
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (key === "tray-creator:drafts:index:v1") {
        throw new DOMException("Quota exceeded");
      }
      return originalSetItem.call(this, key, value);
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable");
    });

    expect(() =>
      createDraft("孤儿草稿", "stepped", createSteppedParams()),
    ).toThrow("保存草稿失败且回滚失败");
  });

  it("reports when a failed update cannot restore its previous record", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("unrestored-update-id");
    const initial = createDraft("原始标题", "stepped", createSteppedParams());
    const recordKey = `tray-creator:drafts:stepped:${initial.item.id}:v1`;
    const originalSetItem = Storage.prototype.setItem;
    let recordWriteCount = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (key === recordKey) {
        recordWriteCount += 1;
        if (recordWriteCount === 2) {
          throw new DOMException("Storage unavailable");
        }
      }
      if (key === "tray-creator:drafts:index:v1") {
        throw new DOMException("Quota exceeded");
      }
      return originalSetItem.call(this, key, value);
    });

    expect(() =>
      updateDraft(
        "stepped",
        initial.item.id,
        "不会完整提交",
        createSteppedParams({ trayWidth: 180 }),
      ),
    ).toThrow("保存草稿失败且回滚失败");
  });

  it("rolls a deleted draft back when updating the index fails", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("delete-rollback-id");
    const initial = createDraft("保留草稿", "stepped", createSteppedParams());
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (key === "tray-creator:drafts:index:v1") {
        throw new DOMException("Quota exceeded");
      }
      return originalSetItem.call(this, key, value);
    });

    expect(() => deleteDraft("stepped", initial.item)).toThrow("存储失败");
    expect(getDraft("stepped", initial.item.id)?.item.title).toBe("保留草稿");
    expect(listDrafts("stepped")).toHaveLength(1);
  });

  it("keeps the draft index when deleting its record fails", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("delete-failure-id");
    const initial = createDraft("删除失败", "stepped", createSteppedParams());
    const recordKey = `tray-creator:drafts:stepped:${initial.item.id}:v1`;
    const originalRemoveItem = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (
      this: Storage,
      key,
    ) {
      if (key === recordKey) {
        throw new DOMException("Storage unavailable");
      }
      return originalRemoveItem.call(this, key);
    });

    expect(() => deleteDraft("stepped", initial.item)).toThrow("存储失败");
    expect(getDraft("stepped", initial.item.id)?.item.title).toBe("删除失败");
    expect(listDrafts("stepped")).toHaveLength(1);
  });

  it("uses base-plate-only as the grid summary structure mode when enabled", () => {
    const record = createDraft(
      "仅底板",
      "grid",
      createGridParams({
        rows: 1,
        columns: 2,
        holeDiameter: 40,
        slotDiameter: 40.4,
        halfCircleSlots: true,
        basePlateOnly: true,
      }),
    );

    expect(record.item.summary).toMatchObject({
      mode: "grid",
      structureMode: "base-plate-only",
      baseSizeLabel: "40mm",
    });
  });

  it.each([false, true])("矩形网格草稿按底盘宽深标注规格，堆叠盒体 %s", enabled => {
    const params = createGridParams({
      rows: 1, columns: 2, slotShape: "rectangle", slotDefinitionId: "old-world-25x50",
      holeDiameter: 25, slotBaseWidth: 25, slotBaseHeight: 50, slotWidth: 25.4, slotHeight: 50.4,
      stackableBox: { ...DEFAULT_TRAY_PARAMS.stackableBox!, enabled },
    });
    const { item } = createDraft("矩形", "grid", params);
    expect(listDrafts("grid")[0].baseSizeLabel).toBe("25×50mm");
    expect(getDraft("grid", item.id)?.item.summary.baseSizeLabel).toBe("25×50mm");
  });

  it("marks box drafts with external dimensions and height", () => {
    const gridRecord = createDraft(
      "盒体网格",
      "grid",
      createGridParams({
        rows: 2,
        columns: 2,
        stackableBox: {
          enabled: true,
          outerWidth: 200,
          outerDepth: 150,
          outerHeight: 50,
          minimumWallClearance: 2,
          xyFitClearance: 0.25,
          lidThickness: 2.4,
        },
      }),
    );

    expect(gridRecord.item.summary).toMatchObject({
      mode: "grid",
      kind: "box",
      trayWidth: 200,
      trayDepth: 150,
      trayHeight: 50,
    });
  });
});
