import { ChevronLeft, ChevronRight, LocateFixed } from "lucide-react";
import type { CanvasConnectorPair } from "@/lib/canvas-collision-model";

interface CanvasIssueNavigatorProps {
  boundaryIds: readonly string[];
  boundaryLabels?: ReadonlyMap<string, string>;
  pairs: readonly CanvasConnectorPair[];
  selectedIds: ReadonlySet<string>;
  onLocate: (ids: string[]) => void;
  disabled: boolean;
}

export function CanvasIssueNavigator({
  boundaryIds, boundaryLabels, pairs, selectedIds, onLocate, disabled,
}: CanvasIssueNavigatorProps) {
  const count = boundaryIds.length + pairs.length;
  if (!count) return null;
  const slotLabel = boundaryLabels ? "问题槽" : "越界槽";
  const issue = boundaryIds.length && pairs.length ? "问题" : pairs.length ? "间距不足" : slotLabel;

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

  const buttonClass = "flex h-10 items-center justify-center gap-1.5 px-2.5 hover:bg-red-400/10 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 lg:h-8";
  return (
    <div role="group" aria-label="布局问题定位"
      className="pointer-events-auto flex items-center divide-x divide-red-400/20 rounded-sm border border-[#8b3632] bg-[#311917]/95 text-xs text-[#ffb8ab] shadow-md">
      {count > 1 && (
        <button type="button" className={buttonClass} aria-label="定位上一个布局问题"
          disabled={disabled} onClick={() => locate(-1)}>
          <ChevronLeft aria-hidden="true" className="size-4" />
        </button>
      )}
      <button type="button" className={buttonClass} disabled={disabled}
        aria-label={count > 1 ? "定位下一个布局问题" : "定位布局问题"}
        title={`${boundaryIds.length} 个${slotLabel}，${pairs.length} 对间距不足`}
        onClick={() => locate(1)}>
        <LocateFixed aria-hidden="true" className="size-4" />
        <span aria-live="polite">
          {current < 0 ? `定位${issue} · ${count}`
            : `${pair < 0 ? boundaryLabels?.get(boundaryIds[current]) ?? "凹槽越界" : "间距不足"} · ${current + 1}/${count}`}
        </span>
        {count > 1 && <ChevronRight aria-hidden="true" className="size-4" />}
      </button>
    </div>
  );
}
