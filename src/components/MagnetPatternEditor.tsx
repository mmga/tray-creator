"use client";

import { useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, Magnet, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DraftNumberInput } from "@/components/ui/DraftNumberInput";
import { Input } from "@/components/ui/input";
import { CanvasHollowingLayer } from "@/components/canvas/CanvasHollowingLayer";
import { CUSTOM_BOTTOM_HOLLOWING_LIMITS } from "@/lib/custom-config";
import { MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/base-hole-config";
import { addBottomHollowingMagnet, getBottomHollowingConfig, planCustomBottomHollowing, resolveSlotMagnetPlacements } from "@/lib/custom-bottom-hollowing";
import { isValidMagnetPatternGeometry, prepareMagnetPattern, readMagnetPatterns, writeMagnetPatterns, type MagnetPattern, type MagnetPatternGeometry } from "@/lib/magnet-patterns";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import { randomIdFactory } from "@/lib/id-factory";
import type { useCustomLayout } from "@/hooks/useCustomLayout";
import type { CustomMagnetPlacement } from "@/types/custom-tray";

interface Props {
  model: Pick<ReturnType<typeof useCustomLayout>, "persistedParams" | "contouredFootprintState" | "applyMagnetPattern">;
  slotIds: readonly string[];
  onClose: () => void;
}

const referenceSlots = {
  circle: createFreeSlotInstance({ id: "preview", x: 0, y: 0, width: 40 }),
  ellipse: createFreeSlotInstance({ id: "preview", x: 0, y: 0, width: 75, height: 43.2 }),
};

const fieldClass = "h-9 w-full rounded-sm border border-[#59462d] bg-[#17140f] px-2 text-sm text-[#f0d8b8]";

export default function MagnetPatternEditor({ model, slotIds, onClose }: Props) {
  const params = model.persistedParams;
  const config = getBottomHollowingConfig(params);
  const targets = params.slots.filter((slot) => slotIds.includes(slot.id));
  const [reference, setReference] = useState(targets[0]?.id ?? "circle");
  const [diameter, setDiameter] = useState(config.magnetDiameter);
  const [depth, setDepth] = useState(config.magnetDepth);
  const [holes, setHoles] = useState<CustomMagnetPlacement[]>(() =>
    targets[0] ? resolveSlotMagnetPlacements(config, targets[0].id) : [{ id: "center", offsetX: 0, offsetY: 0 }]);
  const [name, setName] = useState("");
  const [savedId, setSavedId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [opener] = useState(() => document.activeElement);
  const [library, setLibrary] = useState(() => {
    try { return { patterns: readMagnetPatterns(window.localStorage), error: "" }; }
    catch { return { patterns: [], error: "无法读取此浏览器的磁铁孔样式库" }; }
  });
  const svg = useRef<SVGSVGElement>(null);
  const gridId = useId();
  const drag = useRef<{ pointerId: number; hole: CustomMagnetPlacement; x: number; y: number } | null>(null);

  const geometry = useMemo<MagnetPatternGeometry>(() => ({
    magnetDiameter: diameter,
    magnetDepth: depth,
    offsets: holes.map(({ offsetX, offsetY }) => ({ offsetX, offsetY })),
  }), [diameter, depth, holes]);
  const slot = targets.find(({ id }) => id === reference) ??
    (reference === "ellipse" ? referenceSlots.ellipse : referenceSlots.circle);
  const profile = getFreeSlotProfileGeometry(slot);
  const width = profile.width + 16;
  const height = profile.height + 16;
  const minimumBaseThickness = depth + MAGNET_POST_HOLE_BOTTOM_WALL;
  const localParams = {
    ...params,
    slots: [{ ...slot, id: "preview", x: 0, y: 0, rotation: 0 }],
    baseThickness: targets.length ? params.baseThickness : minimumBaseThickness,
    bottomHollowing: {
      ...config, enabled: true, magnetDiameter: diameter, magnetDepth: depth,
      magnetsBySlotId: { preview: holes },
    },
  };
  const local = planCustomBottomHollowing({ params: localParams, centerX: 0, centerY: 0 });
  const preview = useMemo(() => slotIds.length
    ? prepareMagnetPattern(params, slotIds, geometry, model.contouredFootprintState)
    : null, [geometry, model.contouredFootprintState, params, slotIds]);
  const previewError = preview && "error" in preview ? preview.error : null;
  const violations = preview?.layout?.violations ?? local.violations;
  const changesSpecification = preview?.changesSpecification ?? false;
  const otherSlots = params.slots.filter(({ id }) =>
    !slotIds.includes(id) && resolveSlotMagnetPlacements(config, id).length > 0);
  const canApply = Boolean(preview?.candidate && !preview.layout.blocked && (!changesSpecification || confirmed));
  const validGeometry = isValidMagnetPatternGeometry(geometry);
  const canSave = name.trim() && validGeometry && !library.error &&
    local.violations.every(({ code }) => code === "bottom-wall");

  function move(id: string, offsetX: number, offsetY: number) {
    setFeedback(null);
    setHoles((current) => current.map((hole) => hole.id === id ? { ...hole, offsetX, offsetY } : hole));
  }

  function point(event: PointerEvent) {
    const matrix = svg.current?.getScreenCTM();
    return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null;
  }

  function startDrag(event: PointerEvent, _slotId: string, magnetId: string) {
    if (event.button !== 0 || drag.current) return;
    const start = point(event);
    const hole = holes.find(({ id }) => id === magnetId);
    if (!start || !hole) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedId(magnetId);
    drag.current = { pointerId: event.pointerId, hole, x: start.x, y: start.y };
  }

  function dragHole(event: PointerEvent) {
    const start = drag.current;
    if (start?.pointerId !== event.pointerId) return;
    const current = point(event);
    if (current) move(start.hole.id,
      Number((start.hole.offsetX + current.x - start.x).toFixed(2)),
      Number((start.hole.offsetY - current.y + start.y).toFixed(2)));
  }

  function endDrag(event: PointerEvent) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  function load(pattern: MagnetPattern) {
    setName(pattern.name);
    setSavedId(pattern.id);
    setDiameter(pattern.magnetDiameter);
    setDepth(pattern.magnetDepth);
    setHoles(pattern.offsets.map((offset) => ({ ...offset, id: randomIdFactory.createId() })));
    setSelectedId(null);
    setConfirmed(false);
    setFeedback(null);
  }

  function save(overwrite: boolean) {
    if (!canSave) return;
    try {
      const patterns = readMagnetPatterns(window.localStorage);
      if (overwrite && !patterns.some(({ id }) => id === savedId)) throw new Error("样式已删除，可以另存新样式");
      const pattern = { ...geometry, id: overwrite ? savedId : randomIdFactory.createId(), name: name.trim() };
      const next = overwrite ? patterns.map((item) => item.id === savedId ? pattern : item) : [...patterns, pattern];
      writeMagnetPatterns(window.localStorage, next);
      setSavedId(pattern.id);
      setLibrary({ patterns: next, error: "" });
      setFeedback({ message: `已保存「${pattern.name}」`, error: false });
    } catch (error) {
      setFeedback({ message: `保存样式失败：${error instanceof Error ? error.message : "浏览器存储不可用"}`, error: true });
    }
  }

  function removePattern() {
    try {
      const next = readMagnetPatterns(window.localStorage).filter(({ id }) => id !== savedId);
      writeMagnetPatterns(window.localStorage, next);
      setSavedId("");
      setLibrary({ patterns: next, error: "" });
      setFeedback({ message: "已从样式库删除，当前编辑稿仍可保存或应用", error: false });
    } catch {
      setFeedback({ message: "删除样式失败，样式库仍保持原状", error: true });
    }
  }

  function addHole() {
    const result = addBottomHollowingMagnet({ ...localParams, baseThickness: minimumBaseThickness }, "preview", randomIdFactory);
    if (!result.magnetId) {
      setFeedback({ message: result.reason ?? "无法添加磁铁孔", error: true });
      return;
    }
    setHoles(resolveSlotMagnetPlacements(getBottomHollowingConfig(result.params), "preview"));
    setSelectedId(result.magnetId);
    setFeedback(null);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="max-h-[100dvh] min-h-[100dvh] max-w-none overflow-y-auto p-0 md:max-h-[94dvh] md:min-h-0 md:w-[min(92vw,1180px)]"
        onPointerDownOutside={(event) => event.preventDefault()}
        onKeyDown={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          if (opener instanceof HTMLElement && opener.isConnected) {
            event.preventDefault();
            opener.focus();
          }
        }}
      >
        <header className="flex items-start gap-4 border-b border-[#59462d] bg-[#1d1913] p-5 pr-12">
          <Button type="button" variant="outline" size="icon" onClick={onClose} aria-label="返回托盘布局"><ArrowLeft /></Button>
          <div>
            <DialogTitle className="text-xl text-[#f0d8b8]">磁铁孔样式</DialogTitle>
            <DialogDescription className="mt-1">{targets.length ? `应用目标 · ${targets.length} 个槽位` : "样式库 · 选择参考槽形试排"}</DialogDescription>
          </div>
        </header>
        <div className="grid gap-px bg-[#59462d] md:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
          <section className="min-w-0 space-y-3 bg-[#14120e] p-4 md:p-6">
            <label className="flex items-center gap-3 text-sm text-muted-foreground">
              <span className="shrink-0">{targets.length ? "预览槽位" : "参考槽形"}</span>
              <select className={fieldClass} value={reference} onChange={(event) => setReference(event.target.value)}>
                {targets.length ? targets.map((item) => <option key={item.id} value={item.id}>槽位 {params.slots.indexOf(item) + 1} · {item.width} × {item.height} mm</option>) :
                  <><option value="circle">圆槽 · 40 mm</option><option value="ellipse">椭圆槽 · 75 × 43.2 mm</option></>}
              </select>
            </label>
            <svg ref={svg} role="img" aria-label="磁铁孔和镂空结构预览"
              viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`}
              className="h-[min(48vh,460px)] w-full touch-none rounded-sm border border-[#59462d] bg-[#0d0c09]"
              onPointerMove={dragHole} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
              <defs><pattern id={gridId} width="5" height="5" patternUnits="userSpaceOnUse">
                <path d="M 5 0 H 0 V 5" fill="none" stroke="#352b1f" strokeWidth=".18" />
              </pattern></defs>
              <rect x={-width / 2} y={-height / 2} width={width} height={height} fill={`url(#${gridId})`} />
              <CanvasHollowingLayer trayDepth={0} hollowing={{ ...local, magnetHoleRadius: diameter / 2 }}
                selected={selectedId ? { slotId: "preview", magnetId: selectedId } : null}
                errorMagnetIds={new Set(local.violations.flatMap(({ magnetIds }) => magnetIds ?? []))} />
              <path d={`M ${-width / 2} 0 H ${width / 2} M 0 ${-height / 2} V ${height / 2}`}
                stroke="#a28b5c" strokeWidth=".13" strokeDasharray="1 1" pointerEvents="none" />
              <CanvasHollowingLayer part="hits" trayDepth={0} hollowing={local} onMagnetPointerDown={startDrag} />
            </svg>
            <p className="text-xs text-muted-foreground">局部坐标 · 中心为原点 · 网格 5 mm</p>
            <p className="text-xs text-muted-foreground">{holes.length === 0 ? "零孔编排无需预留盲孔底壁" : targets.length
              ? `磁铁盲孔底壁 ${Number((params.baseThickness - depth).toFixed(2))} mm · 最小 ${MAGNET_POST_HOLE_BOTTOM_WALL} mm`
              : `应用时底板至少需要 ${Number(minimumBaseThickness.toFixed(2))} mm`}</p>
            {previewError && <p role="alert" className="text-sm text-red-300">{previewError}</p>}
            {violations.length > 0 && <ul aria-label="适配问题" className="max-h-32 list-disc space-y-1 overflow-auto pl-5 text-xs text-red-300">
              {violations.map((violation, index) => <li key={index}>
                {preview?.layout && violation.slotIds.map((id) => `槽位 ${params.slots.findIndex((item) => item.id === id) + 1}`).join("、")} {violation.message}
              </li>)}
            </ul>}
          </section>
          <section className="min-w-0 space-y-5 bg-[#1b1711] p-4 md:p-6">
            <div className="space-y-2">
              <label className="block space-y-1 text-sm">
                <span>已保存样式</span>
                <select className={fieldClass} value={savedId} onChange={(event) => {
                  const saved = library.patterns.find(({ id }) => id === event.target.value);
                  if (saved) load(saved); else { setSavedId(""); setName(""); }
                }}>
                  <option value="">自定义编辑稿</option>
                  {library.patterns.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.offsets.length} 孔 · ⌀{item.magnetDiameter} × {item.magnetDepth}</option>)}
                </select>
              </label>
              {library.error && <p role="alert" className="text-xs text-red-300">{library.error}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {([{ key: "magnetDiameter", value: diameter, set: setDiameter }, { key: "magnetDepth", value: depth, set: setDepth }] as const).map(({ key, value, set }) => {
                const { label, min, max, step } = CUSTOM_BOTTOM_HOLLOWING_LIMITS[key];
                return <label key={key} className="space-y-1 text-sm"><span>{label}（mm）</span>
                  <DraftNumberInput className={fieldClass} value={value} min={min} max={max} step={step}
                    onValueChange={(next) => { set(next); setConfirmed(false); setFeedback(null); }} />
                </label>;
              })}
            </div>
            {!validGeometry && <p role="alert" className="text-xs text-red-300">孔径或孔深超出允许范围。</p>}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-[#f0d8b8]"><Magnet className="mr-1 inline size-4" />孔位 · {holes.length}</h2>
                <Button type="button" variant="outline" size="sm" disabled={!validGeometry} onClick={addHole}><Plus />添加孔位</Button>
              </div>
              {holes.length === 0 && <p className="text-xs text-muted-foreground">零孔编排保留基础十字筋。</p>}
              <ul className="max-h-52 space-y-2 overflow-auto">
                {holes.map((hole, index) => <li key={hole.id} className={`grid grid-cols-[auto_1fr_1fr_auto] items-end gap-2 rounded-sm border p-2 ${selectedId === hole.id ? "border-primary" : "border-[#59462d]"}`}>
                  <Button type="button" variant="ghost" size="sm" aria-pressed={selectedId === hole.id} onClick={() => setSelectedId(hole.id)}>孔 {index + 1}</Button>
                  <label className="min-w-0 text-xs">X（mm）<DraftNumberInput aria-label={`孔 ${index + 1} X`} className={fieldClass} step={0.1} value={hole.offsetX} onValueChange={(next) => move(hole.id, next, hole.offsetY)} /></label>
                  <label className="min-w-0 text-xs">Y（mm）<DraftNumberInput aria-label={`孔 ${index + 1} Y`} className={fieldClass} step={0.1} value={hole.offsetY} onValueChange={(next) => move(hole.id, hole.offsetX, next)} /></label>
                  <Button type="button" variant="ghost" size="icon" aria-label={`删除孔 ${index + 1}`} onClick={() => { setHoles((current) => current.filter(({ id }) => id !== hole.id)); setFeedback(null); }}><Trash2 /></Button>
                </li>)}
              </ul>
            </div>
            <label className="block space-y-1 text-sm"><span>样式名称</span>
              <Input className={fieldClass} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={!canSave} onClick={() => save(false)}>另存为样式</Button>
              {savedId && <>
                <Button type="button" variant="outline" disabled={!canSave} onClick={() => save(true)}>更新样式</Button>
                <Button type="button" variant="ghost" onClick={removePattern}>删除样式</Button>
              </>}
            </div>
            {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-sm text-red-300" : "text-sm text-primary"}>{feedback.message}</p>}
          </section>
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-[#59462d] bg-[#1d1913] p-4">
          {changesSpecification && <label className="mr-auto flex items-center gap-2 text-sm text-[#f0d8b8]">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            更新整盘孔径和孔深{otherSlots.length > 0 && `，同时影响选区外 ${otherSlots.length} 个槽位`}
          </label>}
          <Button type="button" variant="outline" onClick={onClose}>{targets.length ? "取消应用" : "返回布局"}</Button>
          {targets.length > 0 && <Button type="button" disabled={!canApply} onClick={() => {
            if (!canApply) return;
            const error = model.applyMagnetPattern(slotIds, geometry);
            if (error) setFeedback({ message: error, error: true }); else onClose();
          }}>应用到当前托盘</Button>}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
