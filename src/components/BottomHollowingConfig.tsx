"use client";

import { useMemo } from "react";
import { AlertTriangle, Crosshair, Magnet, Plus, Trash2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ParamSlider } from "@/components/ui/ParamSlider";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { DraftNumberInput } from "@/components/ui/DraftNumberInput";
import {
  CUSTOM_BOTTOM_HOLLOWING_LIMITS,
} from "@/lib/custom-config";
import { MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/base-hole-config";
import type { CustomLayoutParams } from "@/types/custom-tray";
import {
  getBottomHollowingConfig,
  resolveSlotMagnetPlacements,
  type CustomBottomHollowingLayout,
  type HollowingViolation,
} from "@/lib/custom-bottom-hollowing";
import type { BottomHollowingStructureParam } from "@/lib/custom-bottom-hollowing-actions";

interface BottomHollowingConfigProps {
  params: CustomLayoutParams;
  layout: CustomBottomHollowingLayout;
  selectedSlotId?: string;
  selectedMagnet: { slotId: string; magnetId: string } | null;
  onEnabledChange: (enabled: boolean) => void;
  onParamChange: (
    key: Exclude<BottomHollowingStructureParam, "enabled">,
    value: number,
  ) => void;
  onAddMagnet: (slotId: string) => string | undefined;
  onRemoveMagnet: (slotId: string, magnetId: string) => void;
  onSelectMagnet: (selection: { slotId: string; magnetId: string } | null) => void;
  onMagnetOffsetLive: (slotId: string, magnetId: string, x: number, y: number) => void;
  onFixBaseThickness: (value: number) => void;
  onBeginContinuousEdit?: () => boolean | void;
  onCommitContinuousEdit?: () => void;
  onCancelContinuousEdit?: () => void;
  onContinuousStructureChange?: (
    key: Exclude<BottomHollowingStructureParam, "enabled">,
    value: number,
  ) => void;
}

function getStructureParamConfig(
  key: Exclude<BottomHollowingStructureParam, "enabled">,
) {
  return CUSTOM_BOTTOM_HOLLOWING_LIMITS[key];
}

function violationSlotLabel(
  params: CustomLayoutParams,
  violation: HollowingViolation,
): string {
  const indexes = violation.slotIds
    .map((slotId) => params.slots.findIndex((slot) => slot.id === slotId))
    .filter((index) => index >= 0)
    .map((index) => `槽位 ${index + 1}`);
  return indexes.length > 0 ? indexes.join("、") : "布局";
}

export function BottomHollowingConfig({
  params,
  layout,
  selectedSlotId,
  selectedMagnet,
  onEnabledChange,
  onParamChange,
  onAddMagnet,
  onRemoveMagnet,
  onSelectMagnet,
  onMagnetOffsetLive,
  onFixBaseThickness,
  onBeginContinuousEdit,
  onCommitContinuousEdit,
  onCancelContinuousEdit,
  onContinuousStructureChange,
}: BottomHollowingConfigProps) {
  const config = layout.config;
  const enabled = config.enabled;
  const selectedSlot = params.slots.find((slot) => slot.id === selectedSlotId);
  const selectedSlotIndex = selectedSlot
    ? params.slots.indexOf(selectedSlot) + 1
    : null;
  const magnets = useMemo(() => {
    if (!selectedSlotId || !enabled) return [];
    // 使用工作态参数，拖动磁铁时列表与画布保持同步。
    return resolveSlotMagnetPlacements(getBottomHollowingConfig(params), selectedSlotId);
  }, [enabled, params, selectedSlotId]);
  const bottomWallViolation = layout.violations.find(
    (violation) => violation.code === "bottom-wall",
  );
  const suggestedBaseThickness = bottomWallViolation?.suggestedBaseThickness;
  const continuous = (key: Exclude<BottomHollowingStructureParam, "enabled">) =>
    onContinuousStructureChange
      ? {
          onContinuousChangeStart: onBeginContinuousEdit,
          onContinuousChange: (value: number) =>
            onContinuousStructureChange(key, value),
          onContinuousChangeCommit: onCommitContinuousEdit,
          onContinuousChangeCancel: onCancelContinuousEdit,
        }
      : {};

  const summary = enabled
    ? `圈 ${config.rimWidth} / 筋 ${config.ribWidth} / 孔 ⌀${config.magnetDiameter}×${config.magnetDepth}`
    : "关闭时保留编排，沿用原底板孔位";

  return (
    <div className="iron-panel rounded-sm p-4">
      <div className="mb-2 flex items-center justify-between gap-3 rounded-sm border border-[#2e2a24] bg-[#1c1a16] p-3">
        <div className="space-y-0.5">
          <Label htmlFor="custom-bottom-hollowing" className="text-sm cursor-pointer text-[#f0d8b8]">
            启用底部镂空
          </Label>
          <p className="text-[11px] text-muted-foreground">
            {enabled
              ? "只挖通槽内底板，保留承托圈、连接筋与磁铁座"
              : "默认关闭；开启后旧底板孔位休眠并保留配置"}
          </p>
        </div>
        <Switch
          id="custom-bottom-hollowing"
          aria-label="启用底部镂空"
          checked={enabled}
          onCheckedChange={onEnabledChange}
          className="data-[state=checked]:bg-[#8cb880]"
        />
      </div>
      <SectionHeader
        // 开关切换时重挂载，让新开启的配置区直接展开。
        key={String(enabled)}
        icon={Magnet}
        title="镂空结构"
        collapsible
        defaultOpen={enabled}
        summary={summary}
      >
        <div className="space-y-3">
          {enabled && (
            <>
              {(["rimWidth", "ribWidth", "magnetWallThickness", "magnetDiameter", "magnetDepth"] as const).map((key) => {
                const limits = getStructureParamConfig(key);
                const value = config[key];
                return (
                  <ParamSlider
                    key={key}
                    label={limits.label}
                    value={value}
                    config={limits}
                    onChange={(next) => onParamChange(key, next)}
                    {...continuous(key)}
                    unit={limits.unit}
                  />
                );
              })}

              <p className="text-[11px] text-muted-foreground">
                磁铁盲孔从凹槽面向下开孔，底壁厚度保持 {MAGNET_POST_HOLE_BOTTOM_WALL}mm 以上。
              </p>

              {bottomWallViolation && suggestedBaseThickness !== undefined && (
                <div className="space-y-2 rounded-sm border border-[#5a4824] bg-[#2a2418] p-3 text-[11px] text-[#d8b878]">
                  <p className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{bottomWallViolation.message}</span>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 border-[#5a4824] bg-[#120f0c] px-3 text-xs text-[#d8b878] hover:bg-[#2a2418]"
                    onClick={() => onFixBaseThickness(suggestedBaseThickness)}
                  >
                    将底板厚度提高到 {suggestedBaseThickness}mm
                  </Button>
                </div>
              )}

              {layout.notices.length > 0 && (
                <ul className="space-y-1 rounded-sm border border-[#2e2a24] bg-[#1c1a16] p-2 text-[11px] text-muted-foreground">
                  {layout.notices.map((notice) => (
                    <li key={notice}>{notice}</li>
                  ))}
                </ul>
              )}

              {layout.violations.filter((violation) => violation.code !== "bottom-wall").length > 0 && (
                <ul className="space-y-1 rounded-sm border border-[#5a2418] bg-[#2a1815] p-2 text-[11px] text-[#f2b8b8]">
                  {layout.violations
                    .filter((violation) => violation.code !== "bottom-wall")
                    .slice(0, 4)
                    .map((violation) => (
                      <li key={`${violation.code}-${violation.message}`}>
                        {violationSlotLabel(params, violation)}：{violation.message}
                      </li>
                    ))}
                </ul>
              )}

              <div className="space-y-2 rounded bg-[#1c1a16] border border-[#2e2a24] p-3">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="text-sm text-[#f0d8b8]">磁铁槽编排</div>
                    <p className="text-[11px] text-muted-foreground">
                      {selectedSlot
                        ? `槽位 ${selectedSlotIndex}，孔位按槽位局部坐标偏移`
                        : "先选中一个槽位再编排磁铁槽"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!selectedSlotId}
                    className="h-8 shrink-0 border-[#2e2a24] bg-[#120f0c] px-3 text-xs hover:bg-[#2e2a24] hover:text-primary"
                    onClick={() => {
                      if (selectedSlotId) onAddMagnet(selectedSlotId);
                    }}
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    添加磁铁槽
                  </Button>
                </div>

                {selectedSlotId && magnets.length === 0 && (
                  <p className="rounded border border-[#3a352c] bg-[#181510] p-2 text-[11px] text-muted-foreground">
                    该槽位没有磁铁槽，将保留基础十字筋。
                  </p>
                )}

                {selectedSlotId && magnets.length > 0 && (
                  <ul className="space-y-1.5">
                    {magnets.map((placement, index) => {
                      const isSelected = selectedMagnet?.slotId === selectedSlotId &&
                        selectedMagnet.magnetId === placement.id;
                      const errorMagazine = layout.violations.some((violation) =>
                        violation.magnetIds?.includes(placement.id));
                      return (
                        <li
                          key={placement.id}
                          className={`rounded-sm border p-2 ${errorMagazine
                            ? "border-[#8b1a1a] bg-[#241414]"
                            : isSelected
                              ? "border-primary/60 bg-[#241f18]"
                              : "border-[#2e2a24] bg-[#120f0c]"}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              aria-pressed={isSelected}
                              aria-label={`选中槽位 ${selectedSlotIndex} 的第 ${index + 1} 个磁铁槽`}
                              onClick={() => onSelectMagnet(
                                isSelected ? null : { slotId: selectedSlotId, magnetId: placement.id },
                              )}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-[#f0d8b8]"
                            >
                              <Crosshair className={`h-3 w-3 shrink-0 ${isSelected ? "text-primary" : ""}`} />
                              磁铁 {index + 1}
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`删除第 ${index + 1} 个磁铁槽`}
                              className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-[#f2b8b8]"
                              onClick={() => onRemoveMagnet(selectedSlotId, placement.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                            {(["X", "Y"] as const).map((axis) => {
                              const value = axis === "X" ? placement.offsetX : placement.offsetY;
                              return (
                                <label
                                  key={axis}
                                  className="flex items-center gap-1 text-[11px] text-muted-foreground"
                                >
                                  <span className="w-4 shrink-0">{axis}</span>
                                  <DraftNumberInput
                                    aria-label={`磁铁 ${index + 1} 局部 ${axis} 偏移`}
                                    step={0.1}
                                    value={Number(value.toFixed(2))}
                                    onFocus={() => onBeginContinuousEdit?.()}
                                    onBlur={() => onCommitContinuousEdit?.()}
                                    onValueChange={(next) => onMagnetOffsetLive(
                                      selectedSlotId,
                                      placement.id,
                                      axis === "X" ? next : placement.offsetX,
                                      axis === "Y" ? next : placement.offsetY,
                                    )}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") event.currentTarget.blur();
                                      if (event.key === "Escape") onCancelContinuousEdit?.();
                                    }}
                                    className="h-8 min-w-0 flex-1 border-[#2e2a24] bg-[#120f0c] font-mono text-xs"
                                  />
                                </label>
                              );
                            })}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </SectionHeader>
    </div>
  );
}