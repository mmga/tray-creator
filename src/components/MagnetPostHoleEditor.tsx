"use client";

import { useRef, useState, type PointerEvent } from "react";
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
import type { MagnetHoleDefinition, MagnetPatternSnapshot } from "@/types/magnet-post-hole";
import { sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import type { ApplyFlatMagnetHoleRequest } from "@/lib/flat-magnet-hole-application";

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
    row?: number; column?: number; groupId?: string }[];
  preselectedTargetIds?: readonly string[];
  onClose: () => void;
  apply?: (pattern: MagnetPatternSnapshot, selection: Omit<ApplyFlatMagnetHoleRequest, "pattern">) => string | undefined;
  preview?: (request: ApplyFlatMagnetHoleRequest) => {
    status: "ready" | "invalid" | "confirm"; message?: string; otherHoleCount?: number; replacesMagneticBaseHoles?: boolean;
  };
}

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

/** 编辑稿和样式库独立于模型。模式只通过应用回调接收已确认的样式。 */
export default function MagnetPostHoleEditor({
  initialPattern, singlePart, targetReference, targets = [], preselectedTargetIds, onClose, apply, preview,
}: MagnetPostHoleEditorProps) {
  const initialIds = preselectedTargetIds?.length ? preselectedTargetIds : targets.map(({ id }) => id);
  const firstTarget = targets.find(({ id }) => initialIds.includes(id));
  const [targetIds, setTargetIds] = useState<readonly string[]>(initialIds);
  const [previewId, setPreviewId] = useState(firstTarget?.id ?? "");
  const [operation, setOperation] = useState<"replace" | "append">("replace");
  const [updateDefault, setUpdateDefault] = useState(false);
  const [confirmActivation, setConfirmActivation] = useState(false);
  const [patternExplicit, setPatternExplicit] = useState(initialPattern !== undefined);
  const initial = initialPattern ?? firstTarget?.pattern ?? emptyPattern;
  const [draft, setDraft] = useState(initial);
  const [savedDraft, setSavedDraft] = useState(initial);
  const [undoStack, setUndoStack] = useState<MagnetPatternSnapshot[]>([]);
  const [confirmClose, setConfirmClose] = useState(false);
  const [library, setLibrary] = useState(() => {
    try { return readMagnetHolePatternLibrary(window.localStorage); }
    catch { return null; }
  });
  const [name, setName] = useState("");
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
  const holes = resolveMagnetPatternHoles(draft);
  const overlaps = holes.some((hole, index) => holes.slice(index + 1).some((other) =>
    Math.hypot(hole.offsetX - other.offsetX, hole.offsetY - other.offsetY) <
      (hole.diameter + other.diameter) / 2 + MAGNET_POST_HOLE_MIN_SIDE_WALL - 1e-6));
  const valid = !validateMagnetPattern(draft) && !overlaps;
  const selection = { targetIds, operation, updateDefault: operation === "replace" && updateDefault, confirmActivation };
  const assessment = valid && preview && (!mixed || patternExplicit)
    ? preview({ ...selection, confirmActivation: false, pattern: draft }) : null;
  function changeTargetIds(ids: readonly string[]) {
    setTargetIds(ids);
    if (!ids.includes(previewId)) {
      const next = targets.find(({ id }) => id === ids[0]);
      setPreviewId(next?.id ?? "");
      if (next && !patternExplicit) { setDraft(next.pattern); setSavedDraft(next.pattern); setUndoStack([]); }
    }
    setConfirmActivation(false);
  }
  const activeHole = draft.holes.find(({ id }) => id === activeHoleId);
  const padding = 8;
  const { width, height } = reference;
  const outline = reference.shape === "rectangle" ? null :
    sampleSlotProfilePoints(width, height, reference.shape, "outerOffset" in reference ? reference.outerOffset ?? 0 : 0,
      64, "profileExponent" in reference ? reference.profileExponent : 2);

  function remember(previous: MagnetPatternSnapshot) {
    setUndoStack((stack) => [...stack.slice(-49), previous]);
  }

  function undo() {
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
    if (JSON.stringify(draft) === JSON.stringify(savedDraft)) onClose();
    else setConfirmClose(true);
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
    const step = draft.diameter + MAGNET_POST_HOLE_MIN_SIDE_WALL;
    if (!Number.isFinite(step) || step <= 0) return;
    const candidates = draft.diameter <= Math.min(width, height) ? [0] : [];
    for (let x = step; x + draft.diameter / 2 <= width / 2; x += step) candidates.push(x, -x);
    const offsetX = candidates.find((x) => holes.every((hole) =>
      Math.hypot(hole.offsetX - x, hole.offsetY) >=
        (hole.diameter + draft.diameter) / 2 + MAGNET_POST_HOLE_MIN_SIDE_WALL - 1e-6));
    if (offsetX === undefined) { setMessage("没有自动放置位置，请调整相邻孔或参考轮廓"); return; }
    const id = randomIdFactory.createId();
    remember(draft);
    setDraft((old) => ({ ...old, holes: [...old.holes, { id, offsetX, offsetY: 0 }] }));
    setActiveHoleId(id);
    setMessage("");
  }

  function selectPattern(id: string) {
    const item = library?.items.find((entry) => entry.id === id);
    setSelectedId(id);
    if (item) {
      setDraft(item.geometry); setSavedDraft(item.geometry); setUndoStack([]);
      setName(item.name); setPatternExplicit(true); setConfirmActivation(false);
    }
    setMessage("");
  }

  function reload() {
    try {
      setLibrary(readMagnetHolePatternLibrary(window.localStorage));
      setMessage("已读取样式库");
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
      if (operation !== "remove") { setSavedDraft(draft); setConfirmClose(false); }
      setMessage(operation === "remove" ? "已从样式库删除" : "已保存样式");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "写入样式库失败");
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-3xl"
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
        <DialogTitle>磁铁桩孔设计</DialogTitle>
        <DialogDescription>使用毫米坐标设计孔位。保存样式后可以在不同模式中复用。</DialogDescription>
        <div className="grid gap-4 sm:grid-cols-[minmax(12rem,1fr)_2fr]">
          <section className="space-y-3">
            {targets.length > 0 && <div className="space-y-2 rounded-md border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={() => changeTargetIds(targets.map(({ id }) => id))}>全部槽位</Button>
                {selectedTargets.length > 0 && <span className="text-sm">选中 {selectedTargets.length} 个</span>}
              </div>
              <label className="block text-sm">应用目标
                <select multiple className="mt-1 h-20 w-full rounded-md border bg-background px-2"
                  value={[...targetIds]} onChange={(event) => changeTargetIds(Array.from(event.target.selectedOptions, ({ value }) => value))}>
                  {targets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <label className="block text-sm">预览槽位
                <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={previewId}
                  onChange={(event) => {
                    const id = event.target.value;
                    setPreviewId(id);
                    const next = targets.find((target) => target.id === id);
                    if (next && !patternExplicit) { setDraft(next.pattern); setSavedDraft(next.pattern); setUndoStack([]); }
                  }}>
                  {selectedTargets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              {activeTarget && <div className="flex flex-wrap gap-2">
                {activeTarget.row !== undefined && <Button variant="outline"
                  onClick={() => changeTargetIds(targets.filter((target) => target.row === activeTarget.row).map(({ id }) => id))}>整行</Button>}
                {activeTarget.column !== undefined && <Button variant="outline"
                  onClick={() => changeTargetIds(targets.filter((target) => target.column === activeTarget.column).map(({ id }) => id))}>整列</Button>}
                {activeTarget.groupId && <Button variant="outline"
                  onClick={() => changeTargetIds(targets.filter((target) => target.groupId === activeTarget.groupId).map(({ id }) => id))}>整个分组</Button>}
                <Button variant="outline" onClick={() => {
                  setDraft(activeTarget.pattern); setPatternExplicit(true); setConfirmActivation(false);
                }}>以预览槽位为样式</Button>
              </div>}
              {mixed && !patternExplicit && <p role="status">选中槽位孔位不同。请选择样式，或以预览槽位为样式。</p>}
            </div>}
            {!activeTarget && !targetReference && <label className="block text-sm">参考轮廓
              <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={referenceKey}
                onChange={(event) => setReferenceKey(event.target.value as keyof typeof references)}>
                <option value="circle">圆形</option><option value="ellipse">椭圆</option>
                <option value="rectangle">矩形</option>
              </select>
            </label>}
            <svg ref={svg} aria-label="孔位预览" role="img" className="h-44 w-full touch-none rounded-md border bg-background"
              viewBox={`${-width / 2 - padding} ${-height / 2 - padding} ${width + padding * 2} ${height + padding * 2}`}
              onPointerMove={moveDrag} onPointerUp={(event) => endDrag(event)} onPointerCancel={(event) => endDrag(event, true)}
              onLostPointerCapture={(event) => endDrag(event, true)}>
              {outline ? <polygon points={outline.map(({ x, y }) => `${x},${-y}`).join(" ")}
                fill="#241e16" stroke="#8b7355" strokeWidth={0.3} />
                : <rect x={-width / 2} y={-height / 2} width={width} height={height}
                  fill="#241e16" stroke="#8b7355" strokeWidth={0.3} />}
              {holes.map((hole) => <circle key={hole.id} cx={hole.offsetX} cy={-hole.offsetY} r={Math.max(0, hole.diameter / 2)}
                fill={hole.id === activeHoleId ? "#fbce74" : "#15110e"} stroke="#fbce74" strokeWidth={0.4}
                className="cursor-grab" onPointerDown={(event) => startDrag(event, hole)} />)}
            </svg>
            <label className="block text-sm">样式库
              <select className="mt-1 h-9 w-full rounded-md border bg-background px-2"
                value={selectedId} onChange={(event) => selectPattern(event.target.value)}>
                <option value="">选择样式</option>
                {library?.items.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
              </select>
            </label>
            {!library && <p role="alert">无法读取磁铁孔样式库</p>}
            <Input aria-label="样式名称" placeholder="样式名称" value={name} onChange={(event) => setName(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={!library || !name.trim() || !valid} onClick={() => save("new")}>另存</Button>
              <Button variant="outline" disabled={!library || !selectedId || !name.trim() || !valid}
                onClick={() => save("update")}>覆盖</Button>
              <Button variant="outline" disabled={!library || !selectedId} onClick={() => save("remove")}>删除样式</Button>
              <Button variant="ghost" onClick={reload}>重新读取</Button>
            </div>
          </section>
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {(["diameter", "depth"] as const).map((key) => {
                const label = key === "diameter" ? "默认孔径" : "默认孔深";
                return <label key={key} className="text-sm">{label}（mm）
                  <DraftNumberInput aria-label={label} {...MAGNET_POST_HOLE_LIMITS[key]}
                    value={draft[key]} onFocus={beginInput} onBlur={endInput} onValueChange={(value) => {
                      if (!fieldStart.current) remember(draft);
                      setDraft((old) => ({ ...old, [key]: value }));
                    }} />
                </label>;
              })}
            </div>
            <ol className="space-y-2">
              {draft.holes.map((hole, index) => <li key={hole.id} className="flex items-center gap-2">
                {(["offsetX", "offsetY"] as const).map((key, axis) => {
                  const label = `孔 ${index + 1} ${axis === 0 ? "X" : "Y"}`;
                  return <label key={key} className="min-w-0 text-sm">{label}
                    <DraftNumberInput aria-label={label} value={hole[key]} onFocus={() => {
                      beginInput(); setActiveHoleId(hole.id);
                    }} onBlur={endInput}
                      step={0.1} onValueChange={(value) => updateHole(hole.id, { [key]: value })} />
                  </label>;
                })}
                <Button variant="ghost" aria-label={`选择孔 ${index + 1}`}
                  onClick={() => setActiveHoleId(hole.id)}>规格</Button>
                <Button variant="ghost" aria-label={`删除孔 ${index + 1}`}
                  onClick={() => {
                    remember(draft);
                    setDraft((old) => ({ ...old, holes: old.holes.filter(({ id }) => id !== hole.id) }));
                  }}>删除</Button>
              </li>)}
            </ol>
            {activeHole && <fieldset className="grid grid-cols-2 gap-2">
              <legend className="mb-1 text-sm">选中孔的规格</legend>
              {(["diameter", "depth"] as const).map((key) => {
                const label = key === "diameter" ? "单孔孔径" : "单孔孔深";
                return <div key={key} className="space-y-1">
                  <label className="text-sm"><input type="checkbox" className="mr-1"
                    checked={activeHole[key] !== undefined} onChange={(event) => updateHole(activeHole.id, {
                      [key]: event.target.checked ? draft[key] : undefined,
                    })} />自定义{label}</label>
                  <DraftNumberInput aria-label={label} disabled={activeHole[key] === undefined}
                    onFocus={beginInput} onBlur={endInput}
                    {...MAGNET_POST_HOLE_LIMITS[key]} value={activeHole[key] ?? draft[key]}
                    onValueChange={(value) => updateHole(activeHole.id, { [key]: value })} />
                </div>;
              })}
            </fieldset>}
            <Button variant="outline" onClick={addHole}>添加孔</Button>
          </section>
        </div>
        {!valid && <p role="alert">{overlaps ? "孔之间没有足够的隔墙" : "孔位或尺寸无效"}</p>}
        {apply && targets.length > 0 && <fieldset className="flex flex-wrap gap-3">
          <legend className="text-sm">应用方式</legend>
          <label><input type="radio" checked={operation === "replace"} onChange={() => {
            setOperation("replace"); setConfirmActivation(false);
          }} /> 替换</label>
          <label><input type="radio" checked={operation === "append"} onChange={() => {
            setOperation("append"); setConfirmActivation(false);
          }} /> 追加</label>
          {!singlePart && operation === "replace" && <label><input type="checkbox" checked={updateDefault} onChange={(event) => {
            setUpdateDefault(event.target.checked); setConfirmActivation(false);
          }} /> 同时作为新增槽位默认</label>}
        </fieldset>}
        {assessment?.status === "confirm" && <label className="text-sm">
          <input type="checkbox" checked={confirmActivation} onChange={(event) => setConfirmActivation(event.target.checked)} />
          {" "}{singlePart ? "启用当前底盘的磁铁桩孔。" :
            `启用整盘磁铁桩孔。未选中槽位将恢复 ${assessment.otherHoleCount ?? 0} 个孔。`}
          {assessment.replacesMagneticBaseHoles && "现有磁吸孔将停止生成。"}
        </label>}
        {assessment?.status === "invalid" && <p role="alert">{assessment.message}</p>}
        {message && <p role="status">{message}</p>}
        {confirmClose && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border p-2">
          <span>当前孔位有未保存的修改。</span>
          <Button variant="outline" onClick={() => setConfirmClose(false)}>继续编辑</Button>
          <Button variant="destructive" onClick={onClose}>放弃修改</Button>
        </div>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={!undoStack.length} onClick={undo}>撤销孔位编辑</Button>
          <Button variant="outline" onClick={requestClose}>返回</Button>
          {apply && <Button disabled={!valid || (mixed && !patternExplicit) ||
            assessment?.status === "invalid" || (assessment?.status === "confirm" && !confirmActivation)} onClick={() => {
            const error = apply(draft, selection);
            if (error) setMessage(error);
            else onClose();
          }}>应用</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
