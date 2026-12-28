import { useEffect, useMemo, useState } from "react";
import { Crosshair, MousePointer2, RotateCcw, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSelectionBounds } from "@/lib/canvas-slot-geometry";
import type { CanvasSlotUpdate } from "@/lib/canvas-types";
import { MAX_TRAY_SIZE } from "@/lib/config";
import { buildCanvasTransformUpdates } from "@/lib/layout-canvas-interaction";
import type { FreeSlot } from "@/types/custom-tray";

interface TransformPanelProps {
  selectedSlots: FreeSlot[];
  trayWidth: number;
  trayDepth: number;
  onUpdateSlots: (updates: CanvasSlotUpdate[]) => void;
  onPreview?: (preview: ReadonlyMap<string, CanvasSlotUpdate> | undefined) => void;
}

type Field = "x" | "y" | "angle";
type Draft = Partial<Record<Field, string>>;
const display = (value: number) => String(Number(value.toFixed(3)));

export default function TransformPanel(props: TransformPanelProps) {
  const { selectedSlots } = props;
  const [relative, setRelative] = useState(false);
  const bounds = useMemo(() => getSelectionBounds(selectedSlots), [selectedSlots]);
  if (!bounds) return (
    <div className="space-y-2 text-xs leading-relaxed text-[#b9ad97]">
      <MousePointer2 className="size-5 text-primary" aria-hidden="true" />
      <p className="font-medium text-foreground">先选择要变换的槽位</p>
      <p>点选一个槽位，或在空白处拖动框选。按住 Ctrl / ⌘ 点选可增减选区。</p>
    </div>
  );
  const { minX, minY, maxX, maxY } = bounds;
  const single = selectedSlots.length === 1 ? selectedSlots[0] : null;
  const cx = single?.x ?? (minX + maxX) / 2;
  const cy = single?.y ?? (minY + maxY) / 2;
  return (
    <div className="space-y-2 text-xs lg:space-y-3">
      <div className="flex flex-wrap justify-between gap-x-2 gap-y-1.5 text-[#b9ad97] sm:grid sm:grid-cols-[auto_1fr]">
        <span>中心</span>
        <span className="text-right font-mono text-[#f3dfb6]">{display(cx)}, {display(cy)}</span>
        <span>宽 × 深</span>
        <span className="text-right font-mono">{display(maxX - minX)} × {display(maxY - minY)} mm</span>
      </div>
      <div role="group" aria-label="变换方式" className="grid grid-cols-2 rounded-sm border border-[#41372b] bg-[#0a0908] p-0.5">
        {["绝对坐标", "相对偏移"].map((label, i) => (
          <Button key={label} type="button" variant="ghost" size="sm" aria-pressed={relative === (i === 1)}
            className="rounded-sm px-1 text-xs text-[#b9ad97] aria-pressed:bg-[#362916] aria-pressed:text-[#ffe4ab]"
            onClick={() => setRelative(i === 1)}>{label}</Button>
        ))}
      </div>
      <TransformFields {...props} relative={relative} cx={cx} cy={cy} />
    </div>
  );
}

function TransformFields({
  selectedSlots, trayWidth, trayDepth, onPreview, onUpdateSlots, relative, cx, cy,
}: TransformPanelProps & { relative: boolean; cx: number; cy: number }) {
  const [edit, setEdit] = useState<{ source: string; fields: Draft }>();
  // 仅在有输入时核对选区，拖动和撤销时保留表单节点并丢弃过期的预览。
  const source = () => JSON.stringify([relative, trayWidth, trayDepth, cx, cy,
    selectedSlots.map(({ id, x, y, rotation }) => [id, x, y, rotation])]);
  if (edit && edit.source !== source()) setEdit(undefined);
  const draft = edit?.fields ?? {};
  const change = (fields: Draft) => setEdit({ source: source(), fields: { ...draft, ...fields } });
  const single = selectedSlots.length === 1;
  const initial = { x: relative ? 0 : cx, y: relative ? 0 : cy, angle: !relative && single ? selectedSlots[0].rotation : 0 };
  const number = (field: Field) => draft[field] === "" ? NaN : Number(draft[field] ?? initial[field]);
  const x = number("x"), y = number("y"), angle = number("angle");
  const invalid = ![x, y, angle].every(Number.isFinite);
  const tooFar = Math.abs(x) > MAX_TRAY_SIZE || Math.abs(y) > MAX_TRAY_SIZE;
  const turn = angle - initial.angle;
  const updates = useMemo(() => invalid || tooFar ? [] : buildCanvasTransformUpdates(
    selectedSlots, { x: cx, y: cy }, relative ? { x: cx + x, y: cy + y } : { x, y }, turn,
  ), [selectedSlots, cx, cy, relative, x, y, turn, invalid, tooFar]);

  useEffect(() => {
    if (!updates.length || !onPreview) return;
    onPreview(new Map(updates.map((update) => [update.id, update])));
    return () => onPreview(undefined);
  }, [updates, onPreview]);

  function field(id: Field, label: string, unit: string) {
    return (
      <label className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-1.5 gap-y-1 sm:@min-[12rem]/tools:grid-cols-[3rem_1fr_1.25rem]">
        <span className="text-[#c9b99e]">{label}</span>
        <Input aria-label={label} type="number" step="any" required
          value={draft[id] ?? display(initial[id])}
          aria-invalid={!Number.isFinite(number(id)) || (id !== "angle" && Math.abs(number(id)) > MAX_TRAY_SIZE)}
          className="col-span-2 row-start-2 h-9 rounded-sm border-[#494033] px-2 text-right font-mono text-[#f1dfbc] sm:@min-[12rem]/tools:col-span-1 sm:@min-[12rem]/tools:row-auto md:text-xs"
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => change({ [id]: event.currentTarget.value })} />
        <span className="font-mono text-[#ac9c81]">{unit}</span>
      </label>
    );
  }

  return (
    <form aria-label="选区变换" className="space-y-2 lg:space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (!updates.length) return;
      onUpdateSlots(updates);
      setEdit(undefined);
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        setEdit(undefined);
      }
    }}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-1">
        {field("x", relative ? "偏移 X" : "中心 X", "mm")}
        {field("y", relative ? "偏移 Y" : "中心 Y", "mm")}
        {!relative && (
          <Button type="button" size="sm" variant="outline" className="col-span-full w-full text-xs"
            onClick={() => change({ x: String(trayWidth / 2), y: String(trayDepth / 2) })}>
            <Crosshair aria-hidden="true" />托盘居中
          </Button>
        )}
      </div>
      {(relative || single) && (
        <div className="grid grid-cols-2 items-end gap-2 border-t border-[#362d21] pt-2 sm:grid-cols-1 lg:pt-3">
          {field("angle", relative ? "转角" : "角度", "°")}
          <div className="grid grid-cols-2 gap-2">
            {[90, -90].map((delta) => (
              <Button key={delta} type="button" size="sm" variant="outline" className="px-1 font-mono text-xs"
                aria-label={delta > 0 ? "逆时针旋转 90 度" : "顺时针旋转 90 度"}
                onClick={() => change({ angle: String(((angle || 0) + delta) % 360) })}>
                {delta > 0 ? <RotateCcw aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
                {delta > 0 ? "+90°" : "−90°"}
              </Button>
            ))}
          </div>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-[#b9ad97]">
        {relative ? "绕选区中心旋转后平移。正角逆时针，向右、向上为正。"
          : single ? "从托盘框左下角量起。正角逆时针。" : "以选区外接框中心定位。切到「相对偏移」可整体旋转。"}
      </p>
      {invalid || tooFar ? (
        <p role="alert" className="text-red-300">{invalid ? "请填写完整的数值。" : `坐标和偏移请填在 ±${MAX_TRAY_SIZE} mm 内。`}</p>
      ) : updates.length > 0 && (
        <p role="status" className="flex items-center gap-2 text-[11px] text-sky-300">
          <span className="w-5 border-t-2 border-dashed border-current" />虚线预览，尚未应用
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="ghost" className="px-2 text-xs"
          disabled={!edit} onClick={() => setEdit(undefined)}>还原</Button>
        <Button type="submit" size="sm" className="flex-1 px-2 text-xs" disabled={!updates.length}>应用变换</Button>
      </div>
    </form>
  );
}
