import { ChevronLeft, ChevronRight, LocateFixed } from "lucide-react";
import type { CanvasConnectorPair } from "@/lib/canvas-collision-model";

interface CanvasIssueNavigatorProps {
  boundaryIds: readonly string[];
  boundaryLabels?: ReadonlyMap<string, string>;
  pairs: readonly CanvasConnectorPair[];
  touchingPairs: readonly Omit<CanvasConnectorPair, "key">[];
  selectedIds: ReadonlySet<string>;
  onLocate: (ids: string[]) => void;
  disabled: boolean;
}

export function CanvasIssueNavigator({
  boundaryIds, boundaryLabels, pairs: conflicts, touchingPairs, selectedIds, onLocate, disabled,
}: CanvasIssueNavigatorProps) {
  const touching = !boundaryIds.length && !conflicts.length;
  const pairs = touching ? touchingPairs : conflicts;
  const count = boundaryIds.length + pairs.length;
  if (!count) return null;
  const slotLabel = boundaryLabels ? "问题槽" : "越界槽";
  const pairLabel = touching ? "槽口相切" : "间距不足";
  const issue = boundaryIds.length && pairs.length ? "问题" : pairs.length ? pairLabel : slotLabel;

  // 由当前选区反查序号，修复或删除凹槽后不会沿用旧下标。
  const pair = selectedIds.size === 2
    ? pairs.findIndex(({ firstId, secondId }) => selectedIds.has(firstId) && selectedIds.has(secondId))
    : -1;
  const current = selectedIds.size === 1
    ? boundaryIds.findIndex(id => selectedIds.has(id))
    : pair < 0 ? -1 : boundaryIds.length + pair;

  function locate(direction: 1 | -1) {
    const index = current < 0
      ? direction === 1 ? 0 : count - 1
      : (current + direction + count) % count;
    if (index < boundaryIds.length) return onLocate([boundaryIds[index]]);
    const { firstId, secondId } = pairs[index - boundaryIds.length];
    onLocate([firstId, secondId]);
  }

  const buttonClass = "flex h-10 items-center justify-center gap-1.5 px-2.5 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 lg:min-h-8 lg:h-auto";
  return (
    <div role="group" aria-label="布局问题定位"
      className={`pointer-events-auto flex items-center divide-x rounded-sm border text-xs shadow-md ${touching
        ? "divide-amber-400/20 border-[#7c5a1c] bg-[#2a2115]/95 text-amber-300"
        : "divide-red-400/20 border-[#8b3632] bg-[#311917]/95 text-[#ffb8ab]"}`}>
      {count > 1 && (
        <button type="button" className={buttonClass} aria-label={touching ? "定位上一对相切槽口" : "定位上一个布局问题"}
          disabled={disabled} onClick={() => locate(-1)}>
          <ChevronLeft aria-hidden="true" className="size-4" />
        </button>
      )}
      <button type="button" className={buttonClass} disabled={disabled}
        aria-label={touching
          ? count > 1 ? "定位下一对相切槽口" : "定位相切槽口"
          : count > 1 ? "定位下一个布局问题" : "定位布局问题"}
        title={touching ? "槽口相切，STL 可能无法闭合。请拉开槽位。" : `${boundaryIds.length} 个${slotLabel}，${pairs.length} 对间距不足`}
        onClick={() => locate(1)}>
        <LocateFixed aria-hidden="true" className="size-4" />
        <span aria-live="polite">
          {current < 0 ? `定位${issue} · ${count}`
            : `${pair < 0 ? boundaryLabels?.get(boundaryIds[current]) ?? "凹槽越界" : pairLabel} · ${current + 1}/${count}`}
          {touching && <span className="block text-[10px]">请拉开槽位，以免 STL 无法闭合</span>}
        </span>
        {count > 1 && <ChevronRight aria-hidden="true" className="size-4" />}
      </button>
    </div>
  );
}
