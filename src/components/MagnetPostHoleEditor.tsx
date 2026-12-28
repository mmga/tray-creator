"use client";

import { useRef, useState, type PointerEvent } from "react";
import { ChevronDown, Plus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DraftNumberInput } from "@/components/ui/DraftNumberInput";
import { Input } from "@/components/ui/input";
import { MAGNET_POST_HOLE_LIMITS } from "@/lib/base-hole-config";
import { randomIdFactory } from "@/lib/id-factory";
import {
  readMagnetHolePatternLibrary, writeMagnetHolePatternLibrary,
} from "@/lib/magnet-hole-pattern-library";
import { MAGNET_POST_HOLE_MIN_SIDE_WALL, resolveMagnetPatternHoles, validateMagnetPattern } from "@/lib/magnet-post-hole-layout";
import type { MagnetHoleDefinition, MagnetPatternLibraryItem, MagnetPatternSnapshot } from "@/types/magnet-post-hole";
import { circleFitsMaterialEdges, sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import { RENDER_CONFIG } from "@/lib/config";
import type { ApplyFlatMagnetHoleRequest } from "@/lib/flat-magnet-hole-application";
import type { MagnetHoleApplicationIssue } from "@/lib/owned-magnet-hole-application";

export interface MagnetHoleReference {
  shape: "circle" | "ellipse" | "rectangle";
  width: number;
  height: number;
  outerOffset?: number;
  profileExponent?: number;
}

export interface MagnetPostHoleEditorProps {
  initialPattern?: MagnetPatternSnapshot;
  singlePart?: boolean;
  targetReference?: MagnetHoleReference;
  targets?: readonly { id: string; label: string; pattern: MagnetPatternSnapshot; reference: MagnetHoleReference;
    defaultPattern?: MagnetPatternSnapshot; row?: number; column?: number; groupId?: string }[];
  preselectedTargetIds?: readonly string[];
  onClose: () => void;
  apply?: (request: ApplyFlatMagnetHoleRequest) => string | undefined;
  preview?: (request: ApplyFlatMagnetHoleRequest) => {
    status: "ready" | "invalid" | "confirm"; message?: string; otherHoleCount?: number; replacesMagneticBaseHoles?: boolean;
    locations?: MagnetHoleApplicationIssue["locations"];
  };
}

const operationLabels = { replace: "替换", append: "追加", clear: "清空孔位", restore: "恢复默认" } as const;
const emptyPattern: MagnetPatternSnapshot = { diameter: 5, depth: 2, holes: [] };
const references = {
  circle: { shape: "circle", width: 40, height: 40 },
  ellipse: { shape: "ellipse", width: 75, height: 43.2 },
  rectangle: { shape: "rectangle", width: 50, height: 30 },
} satisfies Record<string, MagnetHoleReference>;

function patternCoordinates(pattern: MagnetPatternSnapshot) {
  return JSON.stringify(resolveMagnetPatternHoles(pattern)
    .map(({ offsetX, offsetY, diameter, depth }) => [offsetX, offsetY, diameter, depth]));
}

function findOverlap(holes: ReturnType<typeof resolveMagnetPatternHoles>) {
  for (const [index, hole] of holes.entries()) {
    for (let other = index + 1; other < holes.length; other++) {
      const next = holes[other];
      if (Math.hypot(hole.offsetX - next.offsetX, hole.offsetY - next.offsetY) <
          (hole.diameter + next.diameter) / 2 + MAGNET_POST_HOLE_MIN_SIDE_WALL - 1e-6) {
        return `孔 ${index + 1} 和孔 ${other + 1} 之间需要至少 ${MAGNET_POST_HOLE_MIN_SIDE_WALL} mm 隔墙`;
      }
    }
  }
}

/** 编辑稿和样式库独立于模型。模式只通过应用回调接收已确认的样式。 */
export default function MagnetPostHoleEditor({
  initialPattern, singlePart, targetReference, targets = [], preselectedTargetIds, onClose, apply, preview,
}: MagnetPostHoleEditorProps) {
  const initialIds = preselectedTargetIds?.length ? preselectedTargetIds : targets.map(({ id }) => id);
  const firstTarget = targets.find(({ id }) => initialIds.includes(id));
  const [targetIds, setTargetIds] = useState<readonly string[]>(initialIds);
  const [previewId, setPreviewId] = useState(firstTarget?.id ?? "");
  const [panel, setPanel] = useState<"targets" | "styles" | "application" | null>(null);
  const [mobileView, setMobileView] = useState<"canvas" | "parameters">("canvas");
  const [operation, setOperation] = useState<ApplyFlatMagnetHoleRequest["operation"]>("replace");
  const [updateDefault, setUpdateDefault] = useState(false);
  const [confirmActivation, setConfirmActivation] = useState(false);
  const [patternExplicit, setPatternExplicit] = useState(initialPattern !== undefined);
  const initial = initialPattern ?? firstTarget?.pattern ?? emptyPattern;
  const [draft, setDraft] = useState(initial);
  const [savedDraft, setSavedDraft] = useState(initial);
  const [undoStack, setUndoStack] = useState<MagnetPatternSnapshot[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState<"close" | "apply" | MagnetPatternLibraryItem | null>(null);
  const [library, setLibrary] = useState(() => {
    try { return readMagnetHolePatternLibrary(window.localStorage); }
    catch { return null; }
  });
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [message, setMessage] = useState("");
  const [opener] = useState(() => document.activeElement);
  const [referenceKey, setReferenceKey] = useState<keyof typeof references>("circle");
  const [activeHoleId, setActiveHoleId] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: number; hole: MagnetHoleDefinition; x: number; y: number; previous: MagnetPatternSnapshot } | null>(null);
  const fieldStart = useRef<MagnetPatternSnapshot | null>(null);
  const activeTarget = targets.find(({ id }) => id === previewId);
  const reference = activeTarget?.reference ?? targetReference ?? references[referenceKey];
  const selectedTargets = targets.filter(({ id }) => targetIds.includes(id));
  const representative = selectedTargets[0]?.pattern;
  const mixed = representative !== undefined && selectedTargets.some(({ pattern }) =>
    patternCoordinates(pattern) !== patternCoordinates(representative));
  const usesDraft = operation === "replace" || operation === "append";
  const displayed = operation === "clear" ? { ...(activeTarget?.pattern ?? draft), holes: [] }
    : operation === "restore" ? activeTarget?.defaultPattern ?? emptyPattern : draft;
  const holes = resolveMagnetPatternHoles(displayed);
  const overlap = findOverlap(holes);
  const valid = !validateMagnetPattern(displayed) && !overlap;
  const missingTarget = targets.length > 0 && selectedTargets.length === 0;
  const needsTemplate = usesDraft && mixed && !patternExplicit;
  const request: ApplyFlatMagnetHoleRequest = usesDraft
    ? { targetIds, operation, pattern: draft, updateDefault: operation === "replace" && updateDefault }
    : { targetIds, operation };
  const assessment = valid && !missingTarget && !needsTemplate ? preview?.(request) : null;
  const locations = assessment?.locations?.map(({ slotId, holeNumber }) => {
    const target = targets.find(({ id }) => id === slotId);
    if (!target) return;
    let label = target.label;
    if (holeNumber) label += ` · 孔 ${holeNumber}`;
    if (!targetIds.includes(slotId)) return label + "（未选中）";
    if (operation === "append" && holeNumber) {
      const added = holeNumber - target.pattern.holes.length;
      label += added > 0 ? `（追加孔 ${added}）` : "（原有）";
    }
    return label;
  }).filter(Boolean).join("、");
  const canApply = valid && !missingTarget && !needsTemplate && assessment?.status !== "invalid" &&
    (assessment?.status !== "confirm" || confirmActivation);
  const changed = draft !== savedDraft && JSON.stringify(draft) !== JSON.stringify(savedDraft);
  const unsaved = changed || name.trim() !== savedName;
  function changePreview(id: string) {
    setPreviewId(id);
    setConfirmActivation(false);
    // 编辑后切换的是参考轮廓，不应重置当前样式和局部撤销。
    if (changed || patternExplicit) return;
    const next = targets.find(target => target.id === id);
    if (next) {
      setDraft(next.pattern);
      setSavedDraft(next.pattern);
      setUndoStack([]);
    }
  }
  function changeTargetIds(ids: readonly string[]) {
    setTargetIds(ids);
    if (!ids.includes(previewId)) changePreview(ids[0] ?? "");
    else setConfirmActivation(false);
  }
  const activeHole = displayed.holes.find(({ id }) => id === activeHoleId) ?? displayed.holes[0];
  const activeHoleIndex = activeHole ? displayed.holes.indexOf(activeHole) + 1 : 0;
  const chooseTargets = Boolean(apply && !singlePart && targets.length > 1);
  const targetSummary = activeTarget && targets.length === 1
    ? activeTarget.label
    : selectedTargets.length === targets.length && targets.length > 0
      ? `全部 ${targets.length} 个槽位`
      : `已选 ${selectedTargets.length} 个槽位`;
  const applyLabel = targets.length === 0 ? "应用" : singlePart
    ? "应用到当前底盘" : missingTarget ? "应用孔位" : `应用到 ${selectedTargets.length} 个槽位`;
  function submit() {
    if (!apply || !canApply) return;
    setConfirmDiscard(null);
    const error = apply({ ...request, confirmActivation });
    if (error) setMessage(error);
    else onClose();
  }

  function togglePanel(next: NonNullable<typeof panel>) {
    setPanel(current => current === next ? null : next);
  }

  function confirmTemplate() {
    setPatternExplicit(true);
    setConfirmActivation(false);
  }
  const padding = 8;
  const { width, height } = reference;
  const outline = reference.shape === "rectangle" ? null :
    sampleSlotProfilePoints(width, height, reference.shape, "outerOffset" in reference ? reference.outerOffset ?? 0 : 0,
      RENDER_CONFIG.cylinderSegments, "profileExponent" in reference ? reference.profileExponent : 2);

  function remember(previous: MagnetPatternSnapshot) {
    setUndoStack((stack) => [...stack.slice(-49), previous]);
  }

  function undo() {
    if (!usesDraft) return;
    const previous = undoStack.at(-1);
    if (!previous) return;
    setUndoStack(undoStack.slice(0, -1));
    setDraft(previous);
  }

  function beginInput() { fieldStart.current = draft; }
  function endInput() {
    const previous = fieldStart.current;
    fieldStart.current = null;
    if (previous && JSON.stringify(previous) !== JSON.stringify(draft)) remember(previous);
  }

  function requestClose() {
    if (unsaved) setConfirmDiscard("close");
    else onClose();
  }

  function updateHole(id: string, changes: Partial<MagnetHoleDefinition>, rememberEdit = true) {
    if (rememberEdit && !fieldStart.current) remember(draft);
    setDraft((old) => ({ ...old, holes: old.holes.map((hole) => hole.id === id ? { ...hole, ...changes } : hole) }));
  }

  function point(event: PointerEvent) {
    const matrix = svg.current?.getScreenCTM();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : undefined;
  }

  function startDrag(event: PointerEvent<SVGCircleElement>, hole: MagnetHoleDefinition) {
    if (event.button !== 0 || drag.current) return;
    setActiveHoleId(hole.id);
    const from = point(event);
    if (!from) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, hole, x: from.x, y: from.y, previous: draft };
  }

  function moveDrag(event: PointerEvent) {
    const start = drag.current;
    const to = point(event);
    if (!start || start.id !== event.pointerId || !to) return;
    updateHole(start.hole.id, {
      offsetX: Number((start.hole.offsetX + to.x - start.x).toFixed(3)),
      offsetY: Number((start.hole.offsetY + start.y - to.y).toFixed(3)),
    }, false);
  }

  function endDrag(event: PointerEvent, cancel = false) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    drag.current = null;
    if (cancel) setDraft(start.previous);
    else if (JSON.stringify(start.previous) !== JSON.stringify(draft)) remember(start.previous);
  }

  function addHole() {
    if (validateMagnetPattern(draft)) {
      setMessage("请先修正孔位和规格");
      return;
    }
    const radius = draft.diameter / 2;
    const edges = outline?.map((a, i) => [a, outline[(i + 1) % outline.length]] as const);
    // 只试中心和已有孔的四邻，旧参数的超大轮廓不会放大搜索范围。
    const candidates = [{ offsetX: 0, offsetY: 0 }];
    for (const { offsetX: x, offsetY: y, diameter } of holes) {
      const step = diameter / 2 + radius + MAGNET_POST_HOLE_MIN_SIDE_WALL;
      candidates.push(
        { offsetX: x + step, offsetY: y }, { offsetX: x - step, offsetY: y },
        { offsetX: x, offsetY: y + step }, { offsetX: x, offsetY: y - step },
      );
    }
    const position = candidates.find(({ offsetX: x, offsetY: y }) =>
      (edges ? circleFitsMaterialEdges(edges, x, y, radius)
        : Math.abs(x) + radius <= width / 2 && Math.abs(y) + radius <= height / 2) &&
      holes.every((hole) => Math.hypot(hole.offsetX - x, hole.offsetY - y) >=
        hole.diameter / 2 + radius + MAGNET_POST_HOLE_MIN_SIDE_WALL - 1e-6));
    if (!position) { setMessage("没有自动放置位置，请调整相邻孔或参考轮廓"); return; }
    const id = randomIdFactory.createId();
    remember(draft);
    setDraft((old) => ({ ...old, holes: [...old.holes, { id, ...position }] }));
    setActiveHoleId(id);
    setMessage("");
  }

  function selectPattern(item?: MagnetPatternLibraryItem) {
    setConfirmDiscard(null);
    setSelectedId(item?.id ?? "");
    if (item) {
      setDraft(item.geometry); setSavedDraft(item.geometry); setUndoStack([]);
      setName(item.name); setSavedName(item.name.trim());
      setActiveHoleId(null); setPatternExplicit(true); setConfirmActivation(false);
    }
    setMessage("");
  }

  function reload() {
    try {
      const next = readMagnetHolePatternLibrary(window.localStorage);
      const previous = library?.items.find((item) => item.id === selectedId);
      const current = next.items.find((item) => item.id === selectedId);
      const stale = previous && JSON.stringify(previous) !== JSON.stringify(current);
      setLibrary(next);
      setConfirmDiscard(null);
      if (stale) setSelectedId("");
      setMessage(stale ? "所选样式已变更，已保留编辑稿。请另存或重新选择样式。" : "已读取样式库");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "读取样式库失败");
    }
  }

  function save(operation: "new" | "update" | "remove") {
    if (!library) return;
    try {
      const id = operation === "new" ? randomIdFactory.createId() : selectedId;
      const existing = library.items.some((item) => item.id === id);
      if (operation !== "new" && !existing) throw new Error("样式已不存在，请重新读取样式库");
      const next = operation === "remove" ? library.items.filter((item) => item.id !== id)
        : [...library.items.filter((item) => item.id !== id), { id, name: name.trim(), geometry: draft }];
      writeMagnetHolePatternLibrary(window.localStorage, library, next);
      setLibrary(readMagnetHolePatternLibrary(window.localStorage));
      setSelectedId(operation === "remove" ? "" : id);
      setConfirmDiscard(null);
      if (operation !== "remove") {
        setSavedDraft(draft);
        setSavedName(name.trim());
        setPatternExplicit(true);
      }
      setMessage(operation === "remove" ? "已从样式库删除" : "已保存样式");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "写入样式库失败");
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent className="flex h-[94dvh] max-h-[94dvh] w-[calc(100%-1rem)] max-w-[66rem] flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border-[#40382c] bg-[#16130f] md:h-[min(46rem,92dvh)]"
        onPointerDownOutside={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" &&
              !(event.target instanceof HTMLInputElement)) {
            event.preventDefault(); undo();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (opener instanceof HTMLElement && opener.isConnected) { event.preventDefault(); opener.focus(); }
        }}>
        <header className="shrink-0 border-b border-[#383024] px-4 pt-3 pb-2 pr-12 sm:px-5 sm:pr-12">
          <DialogTitle className="text-lg tracking-normal">{apply ? "磁铁桩孔设计" : "磁铁桩孔样式库"}</DialogTitle>
          <DialogDescription className="sr-only">拖动或输入毫米坐标来设计磁铁桩孔。</DialogDescription>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {apply && <span className="text-sm font-medium">{targetSummary}</span>}
            {chooseTargets && <Button variant="outline" size="sm" aria-expanded={panel === "targets"}
              onClick={() => togglePanel("targets")}>更改目标 <ChevronDown aria-hidden /></Button>}
            <Button variant="outline" size="sm" disabled={!usesDraft} aria-expanded={panel === "styles"}
              onClick={() => togglePanel("styles")}>{apply ? "样式" : "已保存样式"} <ChevronDown aria-hidden /></Button>
          </div>
          <div className="mt-2 flex gap-1 md:hidden" role="group" aria-label="编辑视图">
            <Button size="sm" variant={mobileView === "canvas" ? "secondary" : "ghost"}
              aria-pressed={mobileView === "canvas"} onClick={() => setMobileView("canvas")}>画布</Button>
            <Button size="sm" variant={mobileView === "parameters" ? "secondary" : "ghost"}
              aria-pressed={mobileView === "parameters"} onClick={() => setMobileView("parameters")}>参数</Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4 [@media(max-height:42rem)]:flex-none [@media(max-height:42rem)]:overflow-visible">
          {chooseTargets && panel === "targets" && <section aria-label="应用目标" className="mb-3 space-y-2 rounded-lg border border-[#40382c] bg-[#1d1913] p-3">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => changeTargetIds(targets.map(({ id }) => id))}>全选</Button>
              <Button size="sm" variant="ghost" onClick={() => changeTargetIds([])}>清除选择</Button>
              {activeTarget?.row !== undefined && <Button size="sm" variant="outline"
                onClick={() => changeTargetIds(targets.filter(target => target.row === activeTarget.row).map(({ id }) => id))}>整行</Button>}
              {activeTarget?.column !== undefined && <Button size="sm" variant="outline"
                onClick={() => changeTargetIds(targets.filter(target => target.column === activeTarget.column).map(({ id }) => id))}>整列</Button>}
              {activeTarget?.groupId && <Button size="sm" variant="outline"
                onClick={() => changeTargetIds(targets.filter(target => target.groupId === activeTarget.groupId).map(({ id }) => id))}>整个分组</Button>}
            </div>
            <div className="grid max-h-44 gap-1 overflow-y-auto sm:grid-cols-2">
              {targets.map(({ id, label }) => {
                const selected = targetIds.includes(id);
                return <label key={id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-sm ${selected ? "border-[#514536] bg-[#29231a]" : "border-transparent hover:bg-[#252017]"}`}>
                  <input type="checkbox" checked={selected}
                    aria-label={label} className="size-4 shrink-0 accent-[#aa926d]"
                    onChange={() => changeTargetIds(selected ? targetIds.filter(targetId => targetId !== id) : [...targetIds, id])} />
                  <span>{label}</span>
                  {id === previewId && <span className="ml-auto text-xs text-[#c3ae8e]">预览中</span>}
                </label>;
              })}
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => setPanel(null)}>完成选择</Button>
            </div>
          </section>}

          {panel === "styles" && <section aria-label="样式管理" className="mb-3 rounded-lg border border-[#40382c] bg-[#1d1913] p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[9rem] flex-1 text-sm">样式库
                <select className="mt-1 h-9 w-full rounded-md border bg-background px-2"
                  value={selectedId} onChange={(event) => {
                    const item = library?.items.find((entry) => entry.id === event.target.value);
                    if (item && unsaved) setConfirmDiscard(item);
                    else selectPattern(item);
                  }}>
                  <option value="">选择样式</option>
                  {library?.items.map(({ id, name: itemName }) => <option value={id} key={id}>{itemName}</option>)}
                </select>
              </label>
              {apply && <label className="min-w-[9rem] flex-1 text-sm">样式名称
                <Input className="mt-1" value={name} onChange={(event) => setName(event.target.value)} />
              </label>}
              <Button variant="outline" disabled={!library || !selectedId || !name.trim() || !valid}
                onClick={() => save("update")}>覆盖样式</Button>
              {apply && <Button variant="outline" disabled={!library || !name.trim() || !valid}
                onClick={() => save("new")}>另存为样式</Button>}
              <Button variant="ghost" disabled={!library || !selectedId} onClick={() => save("remove")}>删除样式</Button>
              <Button variant="ghost" onClick={reload}>重新读取</Button>
            </div>
          </section>}

          <div className="grid h-full gap-3 [@media(max-height:42rem)]:h-auto md:auto-rows-[minmax(0,1fr)] md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <section aria-label="孔位画布" className={`${mobileView === "canvas" ? "flex" : "hidden md:flex"} min-w-0 flex-col gap-3 rounded-lg border border-[#383024] bg-[#1b1711] p-3`}>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" className="border-[#8a7049] bg-[#33291a] text-[#eed7a8]"
                  disabled={!usesDraft} onClick={addHole}><Plus aria-hidden />添加孔</Button>
                <Button variant="ghost" size="icon" aria-label="撤销孔位编辑" title="撤销孔位编辑"
                  disabled={!usesDraft || !undoStack.length} onClick={undo}><Undo2 aria-hidden /></Button>
                <span className="ml-auto text-xs text-[#c3ae8e]">{holes.length} 个孔 · mm</span>
              </div>
              {chooseTargets && selectedTargets.length > 1 && <label className="flex flex-wrap items-center gap-2 text-sm">预览槽位
                <select className="min-h-9 max-w-full rounded-md border bg-background px-2" value={previewId}
                  onChange={(event) => changePreview(event.target.value)}>
                  {selectedTargets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>}
              {targets.length === 0 && !targetReference && <label className="flex flex-wrap items-center gap-2 text-sm">参考轮廓
                <select className="min-h-9 rounded-md border bg-background px-2" value={referenceKey}
                  onChange={(event) => setReferenceKey(event.target.value as keyof typeof references)}>
                  <option value="circle">圆形</option><option value="ellipse">椭圆</option><option value="rectangle">矩形</option>
                </select>
              </label>}
            <svg ref={svg} aria-label="孔位预览" role="img" className="h-0 min-h-[13rem] max-h-[60dvh] w-full flex-1 rounded-lg border border-[#3a3328] bg-[#0e0c09] md:min-h-[17rem]"
              viewBox={`${-width / 2 - padding} ${-height / 2 - padding} ${width + padding * 2} ${height + padding * 2}`}
              onPointerMove={moveDrag} onPointerUp={(event) => endDrag(event)} onPointerCancel={(event) => endDrag(event, true)}
              onLostPointerCapture={(event) => endDrag(event, true)}>
              {outline ? <polygon points={outline.map(({ x, y }) => `${x},${-y}`).join(" ")}
                fill="#241e16" stroke="#8b7355" strokeWidth={0.3} />
                : <rect x={-width / 2} y={-height / 2} width={width} height={height}
                  fill="#241e16" stroke="#8b7355" strokeWidth={0.3} />}
              {holes.map((hole) => <circle key={hole.id} cx={hole.offsetX} cy={-hole.offsetY} r={Math.max(0, hole.diameter / 2)}
                fill={hole.id === activeHole?.id ? "#fbce74" : "#15110e"} stroke="#fbce74" strokeWidth={0.4}
                className={usesDraft ? "cursor-grab touch-none" : undefined}
                onPointerDown={usesDraft ? (event) => startDrag(event, hole) : undefined} />)}
            </svg>
            </section>

            <section aria-label="孔位参数" className={`${mobileView === "parameters" ? "block" : "hidden md:block"} min-w-0 space-y-4 rounded-lg border border-[#383024] bg-[#1b1711] p-3 md:overflow-y-auto`}>
              <fieldset disabled={!usesDraft} className="grid grid-cols-2 gap-2">
                <legend className="mb-2 text-sm font-semibold">默认规格</legend>
                {(["diameter", "depth"] as const).map(key => {
                  const label = key === "diameter" ? "默认孔径" : "默认孔深";
                  return <label key={key} className="min-w-0 text-sm">{label}（mm）
                    <DraftNumberInput aria-label={label} {...MAGNET_POST_HOLE_LIMITS[key]}
                      value={displayed[key]} onFocus={beginInput} onBlur={endInput} onValueChange={(value) => {
                        if (!fieldStart.current) remember(draft);
                        setDraft(old => ({ ...old, [key]: value }));
                      }} />
                  </label>;
                })}
              </fieldset>

              {holes.length > 0 && <div className="border-t border-[#383024] pt-3">
                <ol aria-label="孔位列表" className="flex max-h-24 flex-wrap gap-1.5 overflow-auto">
                  {holes.map((hole, index) => <li key={hole.id}>
                    <Button variant="ghost" size="sm" aria-pressed={activeHole?.id === hole.id}
                      className="aria-pressed:bg-[#32291c] aria-pressed:text-[#efd7aa]"
                      onClick={() => setActiveHoleId(hole.id)}>孔 {index + 1}</Button>
                  </li>)}
                </ol>
              </div>}
              {activeHole && <fieldset disabled={!usesDraft} className="grid grid-cols-2 gap-2">
                <legend className="mb-2 text-sm font-semibold">孔 {activeHoleIndex} 的位置和规格</legend>
                {(["offsetX", "offsetY"] as const).map((key, axis) => {
                  const label = `孔 ${activeHoleIndex} ${axis === 0 ? "X" : "Y"}`;
                  return <label key={key} className="min-w-0 text-sm">{axis === 0 ? "X" : "Y"}（mm）
                    <DraftNumberInput aria-label={label} value={activeHole[key]} onFocus={beginInput} onBlur={endInput}
                      step={0.1} onValueChange={value => updateHole(activeHole.id, { [key]: value })} />
                  </label>;
                })}
                {(["diameter", "depth"] as const).map(key => {
                  const label = key === "diameter" ? "单孔孔径" : "单孔孔深";
                  return <div key={key} className="min-w-0 text-sm">
                    <label className="flex items-center gap-1.5"><input type="checkbox" aria-label={`自定义${label}`}
                      className="accent-[#aa926d]" checked={activeHole[key] !== undefined}
                      onChange={(event) => updateHole(activeHole.id, { [key]: event.target.checked ? draft[key] : undefined })} />
                      自定义{key === "diameter" ? "孔径" : "孔深"}</label>
                    <DraftNumberInput aria-label={label} disabled={activeHole[key] === undefined}
                      onFocus={beginInput} onBlur={endInput} {...MAGNET_POST_HOLE_LIMITS[key]} value={activeHole[key] ?? draft[key]}
                      onValueChange={value => updateHole(activeHole.id, { [key]: value })} />
                  </div>;
                })}
                <Button variant="ghost" size="sm" className="col-span-2 justify-self-end text-[#d8a190]"
                  onClick={() => {
                    remember(draft);
                    setDraft(old => ({ ...old, holes: old.holes.filter(({ id }) => id !== activeHole.id) }));
                  }}>删除孔 {activeHoleIndex}</Button>
              </fieldset>}
            </section>
          </div>
        </div>

        <footer className="shrink-0 space-y-2 border-t border-[#41372a] bg-[#211a12] px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
          {apply && targets.length > 0 && panel === "application" && <fieldset className="flex flex-wrap gap-x-4 gap-y-2 rounded-md border border-[#4a3e2e] p-2 text-sm">
            <legend className="px-1">应用方式</legend>
            {(["replace", "append", "clear", "restore"] as const).map((kind) =>
              (kind !== "restore" || targets[0].defaultPattern) &&
              <label key={kind}><input type="radio" name="magnet-operation" checked={operation === kind}
                onChange={() => {
                  setOperation(kind); setConfirmActivation(false); setConfirmDiscard(null); setMessage("");
                }} /> {operationLabels[kind]}</label>)}
            {!singlePart && operation === "replace" && <label><input type="checkbox" checked={updateDefault}
              onChange={(event) => { setUpdateDefault(event.target.checked); setConfirmActivation(false); }} /> 同时作为新增槽位默认</label>}
          </fieldset>}
          {!usesDraft && !missingTarget && <p role="status" className="text-sm text-[#edc995]">
            {operation === "clear" ? "选中目标将保留明确的零孔设置。" :
              `删除选中目标的独立设置，重新继承默认布局，每个目标 ${holes.length} 个孔。`}
            切回替换或追加可继续编辑样式。
          </p>}
          {missingTarget && <p role="status" className="text-sm text-[#edc995]">请选择至少一个应用目标。</p>}
          {needsTemplate && <div className="flex flex-wrap items-center gap-2 text-sm text-[#edc995]">
            <p role="status">所选槽位的孔位不同。请选择样式，或确认当前孔位。</p>
            <Button variant="outline" size="sm" onClick={confirmTemplate}>
              {changed ? "以当前编辑稿为样式" : "以预览槽位为样式"}
            </Button>
          </div>}
          {assessment?.status === "confirm" && <label className="flex items-start gap-2 rounded-md bg-[#35291a] p-2 text-sm text-[#efd7aa]">
            <input type="checkbox" className="mt-0.5 accent-[#b8963a]" checked={confirmActivation}
              onChange={(event) => setConfirmActivation(event.target.checked)} />
            <span>{singlePart ? "启用当前底盘的磁铁桩孔。" :
              `启用整盘磁铁桩孔。未选中槽位将恢复 ${assessment.otherHoleCount ?? 0} 个孔。`}
              {assessment.replacesMagneticBaseHoles && "现有磁吸孔将停止生成。"}</span>
          </label>}
          {!valid && <p role="alert" className="text-sm text-[#efa994]">{overlap ?? "孔位或尺寸无效"}</p>}
          {assessment?.status === "invalid" && <p role="alert" className="text-sm text-[#efa994]">
            {locations && <span className="block font-medium">{locations}</span>}
            {assessment.message}
          </p>}
          {!library && panel === "styles" && <p role="alert" className="text-sm text-[#efa994]">无法读取磁铁孔样式库</p>}
          {message && <p role="status" className="text-sm text-[#edc995]">{message}</p>}
          {confirmDiscard ? <div role="alert" className="flex flex-wrap items-center justify-end gap-2 text-sm">
            <span className="mr-auto break-all">当前样式有未保存的修改。
              {confirmDiscard === "apply" && `应用“${operationLabels[operation]}”会丢失这些修改。`}
              {typeof confirmDiscard === "object" && `切换到“${confirmDiscard.name}”会丢失这些修改。`}
            </span>
            <Button variant="outline" onClick={() => setConfirmDiscard(null)}>继续编辑</Button>
            {confirmDiscard === "close" ? <Button variant="destructive" onClick={onClose}>放弃修改</Button>
              : confirmDiscard === "apply" ? <Button variant="destructive" disabled={!canApply} onClick={submit}>放弃并应用</Button>
              : <Button variant="destructive" onClick={() => selectPattern(confirmDiscard)}>放弃并切换</Button>}
          </div> : <div className="flex flex-wrap items-end justify-end gap-2">
            {apply && targets.length > 0 && <Button variant="ghost" size="sm" className="mr-auto self-center"
              aria-expanded={panel === "application"} onClick={() => togglePanel("application")}>
              {operationLabels[operation]}{operation === "replace" && updateDefault && " · 设为新增默认"}
              <ChevronDown aria-hidden />
            </Button>}
            {!apply && <label className="min-w-[8rem] flex-1 text-sm">样式名称
              <Input className="mt-1" placeholder="输入名称以保存" value={name} onChange={(event) => setName(event.target.value)} />
            </label>}
            <Button variant="ghost" className="min-h-10" onClick={requestClose}>返回</Button>
            {apply ? <Button className="min-h-11 bg-[#e4bd68] font-semibold text-[#21180b] hover:bg-[#f1cd80]"
              disabled={!canApply} onClick={() => {
                if (!usesDraft && unsaved) setConfirmDiscard("apply");
                else submit();
              }}>{applyLabel}</Button> : <Button className="min-h-11 bg-[#e4bd68] font-semibold text-[#21180b] hover:bg-[#f1cd80]"
                disabled={!library || !name.trim() || !valid} onClick={() => save("new")}>保存样式</Button>}
          </div>}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
