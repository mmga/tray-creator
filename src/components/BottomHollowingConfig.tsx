"use client";

import { AlertTriangle, Magnet } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ParamSlider } from "@/components/ui/ParamSlider";
import { SectionHeader } from "@/components/ui/SectionHeader";
import {
  CUSTOM_BOTTOM_HOLLOWING_LIMITS,
} from "@/lib/custom-config";
import { MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/base-hole-config";
import type { CustomLayoutParams } from "@/types/custom-tray";
import {
  getBottomHollowingSectionSummary,
  type CustomBottomHollowingLayout,
  type HollowingViolation,
} from "@/lib/custom-bottom-hollowing";
import type { BottomHollowingStructureParam } from "@/lib/custom-bottom-hollowing-actions";
import { useParameterAnchor, useParameterSidebar } from "@/components/ParameterSidebar";
import type { ReactNode } from "react";

interface BottomHollowingConfigProps {
  magnetPostHoleTool?: ReactNode;
  params: CustomLayoutParams;
  layout: CustomBottomHollowingLayout;
  selectedSlotIds?: readonly string[];
  onOpenPatterns: (fromSelection: boolean) => void;
  onEnabledChange: (enabled: boolean) => void;
  onParamChange: (
    key: Exclude<BottomHollowingStructureParam, "enabled">,
    value: number,
  ) => void;
  onFixBaseThickness: (value: number) => void;
  onBeginContinuousEdit?: () => boolean | void;
  onCommitContinuousEdit?: () => void;
  onCancelContinuousEdit?: () => void;
  onContinuousStructureChange?: (
    key: Exclude<BottomHollowingStructureParam, "enabled">,
    value: number,
  ) => void;
  /** 参数目录中的稳定组 ID；锚点落在这张含开关的卡片上。 */
  sectionId?: string;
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
  magnetPostHoleTool,
  params,
  layout,
  selectedSlotIds,
  onOpenPatterns,
  onEnabledChange,
  onParamChange,
  onFixBaseThickness,
  onBeginContinuousEdit,
  onCommitContinuousEdit,
  onCancelContinuousEdit,
  onContinuousStructureChange,
  sectionId,
}: BottomHollowingConfigProps) {
  const config = layout.config;
  const enabled = config.enabled;
  const anchorRef = useParameterAnchor(sectionId);
  const sidebar = useParameterSidebar();
  const selectedIds = new Set(selectedSlotIds);
  const selection = params.slots.filter(({ id }) => selectedIds.has(id));
  const magnetCount = layout.holes.filter(({ slotId }) => selectedIds.has(slotId)).length;
  const bottomWallViolation = layout.violations
    .filter((violation) => violation.code === "bottom-wall")
    .sort((left, right) => (right.suggestedBaseThickness ?? 0) - (left.suggestedBaseThickness ?? 0))[0];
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

  const summary = getBottomHollowingSectionSummary(layout, enabled);

  return (
    <div ref={anchorRef} className="iron-panel rounded-sm p-4" tabIndex={sectionId ? -1 : undefined}>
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
          onCheckedChange={(next) => {
            // 用户显式开启时沿用原自动展开行为，本次访问可继续编辑配置。
            if (next && sectionId) sidebar?.expandForVisit(sectionId);
            onEnabledChange(next);
          }}
          className="data-[state=checked]:bg-[#8cb880]"
        />
      </div>
      {magnetPostHoleTool === undefined && <Button type="button" variant="outline" size="sm" className="mb-2" onClick={() => onOpenPatterns(false)}>磁铁孔样式库</Button>}
      <SectionHeader
        // 开关切换时重挂载，让新开启的配置区直接展开。
        key={String(enabled)}
        icon={Magnet}
        title="镂空结构"
        collapsible
        defaultOpen={enabled}
        summary={summary}
        sectionId={sectionId}
        registerAnchor={false}
      >
        <div className="space-y-3">
          {enabled && (
            <>
              {(["rimWidth", "ribWidth", "magnetWallThickness"] as const).map((key) => {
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

              <div className="space-y-2 rounded-sm border border-[#2e2a24] bg-[#1c1a16] p-3">
                <p className="text-sm text-[#f0d8b8]">
                  全盘 {params.slots.length} 个托盘槽位 · {layout.blocked ? "镂空结构待修正" : `${layout.magnetCount} 个镂空磁孔`}
                </p>
                {!config.magnetPostHoles && (
                  <p className="text-xs text-muted-foreground">磁铁盲孔 ⌀{config.magnetDiameter} × {config.magnetDepth} mm</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {selection.length
                    ? <>选中 {selection.length} 个托盘槽位{!layout.blocked && ` · ${magnetCount} 个镂空磁孔`}</>
                    : "选中槽位后可编辑或套用样式"}
                </p>
                {magnetPostHoleTool ?? <Button type="button" variant="outline" size="sm" disabled={!selection.length} onClick={() => onOpenPatterns(true)}>
                  {selection.length > 1 ? "为选中槽位套用样式" : "编辑磁铁孔"}
                </Button>}
              </div>
            </>
          )}
        </div>
      </SectionHeader>
    </div>
  );
}
