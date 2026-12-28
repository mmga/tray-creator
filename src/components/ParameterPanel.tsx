"use client";
import type { TrayParams } from "@/types/tray";
import { BASE_PRESETS } from "@/lib/config";
import {
  OLD_WORLD_RECTANGULAR_PRESETS,
  getGridSlotGeometry,
  isRectangularGridSlot,
} from "@/lib/grid-config";
import { selectGridSlotDefinition } from "@/lib/grid-model-state";
import { PARAM_CONFIG } from "@/lib/grid-config";
import {
  getGridBoundarySpacingAxes,
  getGridSpacingAxes,
} from "@/lib/tray-model";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useMemo, type ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Layout, Redo2, SlidersHorizontal, Undo2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UseEditableParamsReturn } from "@/hooks/useEditableParams";
import { BaseHoleConfig } from "@/components/BaseHoleConfig";
import { getBaseHoleSectionSummary } from "@/lib/base-hole-config";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { ParamSlider } from "@/components/ui/ParamSlider";
import { PanelShell } from "@/components/PanelShell";
import { TrayResultSummary } from "@/components/TrayResultSummary";
import { StackableBoxConfig } from "@/components/StackableBoxConfig";
import { projectGridTrayResult } from "@/lib/tray-result-projection";
import {
  calculateGridBoxRequiredOuterSize,
  validateGridBox,
} from "@/lib/grid-layout-math";
import {
  calculateBoxHeightProjection,
  calculateBoxUsableOpening,
  getStackableBoxSectionSummary,
  resolveStackableBoxParams,
} from "@/lib/stackable-box";
import type { BaseHoleFitViolation } from "@/lib/base-hole-construction-plan";
import type { ParameterIssueLink, ParameterSectionEntry } from "@/types/parameter-sidebar";
import { createGridBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import type { BaseHoleConstructionPlan } from "@/lib/base-hole-construction-plan";
import { useToast } from "@/hooks/useToast";

interface ParameterPanelProps {
  magnetPostHoleTool?: ReactNode;
  params: TrayParams;
  updateParam: <K extends keyof TrayParams>(key: K, value: TrayParams[K]) => void;
  replaceParams: (next: TrayParams) => void;
  history: Pick<UseEditableParamsReturn<TrayParams>, "canUndo" | "undo" | "canRedo" | "redo">;
  actions: ReactNode;
  isGenerating: boolean;
  isPreviewStale: boolean;
  volume: number;
  bodyVolume?: number;
  lidVolume?: number;
  baseHoleFitViolations?: readonly BaseHoleFitViolation[];
  baseHolePlan?: BaseHoleConstructionPlan;
  /** 会话替换信号；变化时参数目录清理临时展开。 */
  sessionEpoch?: number;
}

export default function ParameterPanel({
  params,
  updateParam,
  replaceParams,
  history,
  actions,
  isGenerating,
  isPreviewStale,
  volume,
  bodyVolume,
  lidVolume,
  baseHoleFitViolations = [],
  baseHolePlan: authoritativeBaseHolePlan,
  magnetPostHoleTool,
  sessionEpoch,
}: ParameterPanelProps) {
  const { toast } = useToast();
  const slotGeometry = getGridSlotGeometry(params);
  const isRectangularSlot = isRectangularGridSlot(params);
  const result = projectGridTrayResult(params, {
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
  });
  const box = resolveStackableBoxParams(params.stackableBox);
  const boxValidation = validateGridBox(params);
  const boxOpening = calculateBoxUsableOpening(box);
  const boxHeight = calculateBoxHeightProjection(
    box,
    params.baseThickness,
    params.holeDepth,
    params.basePlateOnly,
  );
  const handleExpandBoxToFit = () => {
    const required = calculateGridBoxRequiredOuterSize(params);
    updateParam("stackableBox", {
      ...box,
      outerWidth: required.outerWidth,
      outerDepth: required.outerDepth,
    });
  };
  const handleBoxChange = (nextBox: typeof box) => {
    if (!box.enabled && nextBox.enabled && params.halfCircleSlots) {
      toast("info", "堆叠盒体不支持半圆槽，已自动切换为完整槽");
    }
    updateParam("stackableBox", nextBox);
  };
  const { spacingX, spacingY } = getGridSpacingAxes(params);
  const usesZeroSpacingTolerance =
    isRectangularSlot && (spacingX === 0 || spacingY === 0);
  const { boundarySpacingX, boundarySpacingY } =
    getGridBoundarySpacingAxes(params);
  const spacingSummary = params.spacingIndependent
    ? `${isRectangularSlot ? "底盘距" : "槽距"} X${spacingX}mm / Y${spacingY}mm`
    : `${isRectangularSlot ? "底盘距" : "槽距"}${params.spacing}mm`;
  const spacingLabel = isRectangularSlot ? "底盘间距" : PARAM_CONFIG.spacing.label;
  const spacingXLabel = isRectangularSlot
    ? "X 轴底盘间距"
    : PARAM_CONFIG.spacingX.label;
  const spacingYLabel = isRectangularSlot
    ? "Y 轴底盘间距"
    : PARAM_CONFIG.spacingY.label;
  const boundarySummary = params.boundarySpacingIndependent
    ? `边距${params.boundarySpacing}mm`
    : params.spacingIndependent
      ? `边距 X${boundarySpacingX}mm / Y${boundarySpacingY}mm`
      : `边距${boundarySpacingX}mm`;
  const canUseHalfCircleSlots =
    !box.enabled && !isRectangularSlot && (params.rows === 1 || params.columns === 1);
  const structureMode = params.basePlateOnly
    ? "base-plate-only"
    : params.halfCircleSlots && !box.enabled
      ? "half-circle"
      : "full";
  const structureModeLabel =
    structureMode === "base-plate-only"
      ? "仅内嵌孔底板"
      : structureMode === "half-circle"
        ? "半圆槽"
        : isRectangularSlot
          ? "完整矩形槽"
          : "完整圆槽";
  const selectedPresetValue = isRectangularSlot
    ? OLD_WORLD_RECTANGULAR_PRESETS.find(preset =>
        preset.width === slotGeometry.baseWidth && preset.height === slotGeometry.baseHeight)?.id
    : BASE_PRESETS.some((preset) => preset.diameter === params.holeDiameter)
      ? `circle-${params.holeDiameter}`
      : undefined;
  const baseHolePlan = useMemo(
    () => authoritativeBaseHolePlan ?? createGridBaseHoleConstructionPlan(params),
    [authoritativeBaseHolePlan, params],
  );
  const magnetPostHoleCount = baseHolePlan.instructions
    .filter(({ kind }) => kind === "magnet-post-hole").length;
  const manufacturingSummary =
    `底厚 ${params.baseThickness} mm · 孔深 ${params.holeDepth} mm`;
  const sections: ParameterSectionEntry[] = [
    {
      id: "box",
      label: "堆叠盒体",
      summary: getStackableBoxSectionSummary(box),
      status: box.enabled ? "enabled" : "disabled",
      collapsible: true,
    },
    {
      id: "layout",
      label: "布局",
      summary: `${params.columns}×${params.rows} / ${isRectangularSlot
        ? `${slotGeometry.baseWidth}×${slotGeometry.baseHeight}mm`
        : `⌀${params.holeDiameter}mm`} / ${spacingSummary}`,
      collapsible: true,
    },
    {
      id: "structure-mode",
      label: "结构模式",
      summary: structureModeLabel,
      collapsible: true,
    },
    {
      id: "manufacturing",
      label: "制造结构",
      summary: manufacturingSummary,
      collapsible: true,
    },
    {
      id: "base-holes",
      label: "底板孔位",
      summary: getBaseHoleSectionSummary({
        baseHoleStructure: params.baseHoleStructure,
        resolvedBaseHoleSizes: baseHolePlan.resolvedMagneticPresets,
        magnetPostHoleCount,
        magnetPostHoleDiameter: params.magnetPostHoleDiameter,
        magnetPostHoleDepth: params.magnetPostHoleDepth,
      }),
      collapsible: true,
    },
  ];
  const issue: ParameterIssueLink | null = !boxValidation.valid
    ? {
        message: boxValidation.blockingReasons[0]?.message ?? "堆叠盒体参数无效",
        severity: "error",
        sectionId: "box",
      }
    : baseHoleFitViolations[0]
      ? {
          message: `底板孔位不适配：${baseHoleFitViolations[0].message}`,
          severity: "error",
          sectionId: "base-holes",
        }
      : null;

  const handlePresetChange = (value: string) => {
    replaceParams(selectGridSlotDefinition(params, value));
  };

  const handleStructureModeChange = (
    mode: "full" | "half-circle" | "base-plate-only",
  ) => {
    if (mode === "full") {
      updateParam("halfCircleSlots", false);
      updateParam("basePlateOnly", false);
      return;
    }

    if (mode === "half-circle") {
      if (!canUseHalfCircleSlots) {
        return;
      }
      updateParam("halfCircleSlots", true);
      return;
    }

    updateParam("basePlateOnly", true);
  };



  return (
    <PanelShell
      summary={<div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><TrayResultSummary result={result} /></div>
        <div className="flex gap-1" role="group" aria-label="网格编辑历史">
          <Button type="button" variant="outline" size="icon" aria-label="撤销上一步"
            title="撤销上一步" disabled={!history.canUndo} onClick={history.undo}><Undo2 aria-hidden /></Button>
          <Button type="button" variant="outline" size="icon" aria-label="重做下一步"
            title="重做下一步" disabled={!history.canRedo} onClick={history.redo}><Redo2 aria-hidden /></Button>
        </div>
      </div>}
      actions={actions}
      sidebar={{ mode: "grid", sections, issue, sessionKey: sessionEpoch }}
    >
    <div className="flex flex-col gap-4 animate-fade-in">
      {/* 堆叠盒体结构 */}
      <StackableBoxConfig
        box={box}
        onChange={handleBoxChange}
        validation={boxValidation}
        usableWidth={boxOpening.usableWidth}
        usableDepth={boxOpening.usableDepth}
        lidClearHeight={boxHeight.lidClearHeight}
        stackClearHeight={boxHeight.stackClearHeight}
        onExpandToFit={handleExpandBoxToFit}
        sectionId="box"
      />

      {/* 布局参数 — 移动端默认展开 */}
      <div className="iron-panel rounded-sm p-4">
        <SectionHeader icon={Layout} title="布局" collapsible defaultOpen={true}
          sectionId="layout"
          summary={`${params.columns}×${params.rows} / ${structureModeLabel} / ${isRectangularSlot ? `${slotGeometry.baseWidth}×${slotGeometry.baseHeight}mm` : `⌀${params.holeDiameter}mm`} / ${spacingSummary} / ${boundarySummary}`}>
          <div className="space-y-4">
            {/* 底座预设 */}
            <div className="space-y-1.5">
              <Label htmlFor="grid-base-preset" className="text-sm text-muted-foreground">底座规格</Label>
              <Select
                value={selectedPresetValue ?? ""}
                onValueChange={handlePresetChange}
              >
                <SelectTrigger id="grid-base-preset" className="bg-[#1c1a16] border-[#2e2a24] text-foreground hover:border-primary/40 cursor-pointer transition-all duration-200">
                  <SelectValue placeholder={isRectangularSlot
                    ? `${slotGeometry.baseWidth}×${slotGeometry.baseHeight}mm`
                    : "选择底座规格"} />
                </SelectTrigger>
                <SelectContent className="bg-[#16140f] border-[#2e2a24]">
                  <SelectGroup>
                    <SelectLabel className="font-semibold tracking-wide text-[#b9ad9d]">
                      圆形底盘
                    </SelectLabel>
                    {BASE_PRESETS.map((preset) => (
                      <SelectItem
                        key={preset.diameter}
                        value={`circle-${preset.diameter}`}
                        className="text-foreground/90 cursor-pointer focus:bg-primary/10 focus:text-primary"
                      >
                        {preset.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectSeparator className="bg-[#3a342b]" />
                  <SelectGroup>
                    <SelectLabel className="font-semibold tracking-wide text-[#d6a84f]">
                      旧世界方形/矩形底盘
                    </SelectLabel>
                    {OLD_WORLD_RECTANGULAR_PRESETS.map((preset) => (
                      <SelectItem
                        key={preset.id}
                        value={preset.id}
                        className="text-foreground/90 cursor-pointer focus:bg-primary/10 focus:text-primary"
                      >
                        {preset.width}×{preset.height}mm
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <ParamSlider
              label={PARAM_CONFIG.columns.label}
              value={params.columns}
              config={PARAM_CONFIG.columns}
              onChange={(v) => updateParam("columns", v)}
              unit={PARAM_CONFIG.columns.unit}
            />
            <ParamSlider
              label={PARAM_CONFIG.rows.label}
              value={params.rows}
              config={PARAM_CONFIG.rows}
              onChange={(v) => updateParam("rows", v)}
              unit={PARAM_CONFIG.rows.unit}
            />
            <div className="flex items-center justify-between p-3 rounded bg-[#1c1a16] border border-[#2e2a24]">
              <Label htmlFor="grid-spacing-independent" className="text-sm cursor-pointer text-[#f0d8b8]">
                X / Y 间距独立调整
              </Label>
              <Switch
                id="grid-spacing-independent"
                checked={params.spacingIndependent}
                onCheckedChange={(checked) => updateParam("spacingIndependent", checked)}
                className="data-[state=checked]:bg-[#8cb880]"
              />
            </div>
            {params.spacingIndependent ? (
              <>
                <ParamSlider
                  label={spacingXLabel}
                  value={params.spacingX}
                  config={PARAM_CONFIG.spacingX}
                  onChange={(v) => updateParam("spacingX", v)}
                  unit={PARAM_CONFIG.spacingX.unit}
                />
                <ParamSlider
                  label={spacingYLabel}
                  value={params.spacingY}
                  config={PARAM_CONFIG.spacingY}
                  onChange={(v) => updateParam("spacingY", v)}
                  unit={PARAM_CONFIG.spacingY.unit}
                />
              </>
            ) : (
              <ParamSlider
                label={spacingLabel}
                value={params.spacing}
                config={PARAM_CONFIG.spacing}
                onChange={(v) => updateParam("spacing", v)}
                unit={PARAM_CONFIG.spacing.unit}
              />
            )}
            {usesZeroSpacingTolerance && (
              <div className="space-y-1.5">
                <ParamSlider
                  label={PARAM_CONFIG.zeroSpacingTolerance.label}
                  value={params.zeroSpacingTolerance ?? 1}
                  config={PARAM_CONFIG.zeroSpacingTolerance}
                  onChange={(v) => updateParam("zeroSpacingTolerance", v)}
                  unit={PARAM_CONFIG.zeroSpacingTolerance.unit}
                />
                <p className="text-[10px] leading-relaxed text-muted-foreground/70">
                  仅增加在零间距连续槽阵列的整体外轮廓，不会按行列数累计。
                </p>
              </div>
            )}
            {!box.enabled ? (
              <>
                <div className="flex items-center justify-between p-3 rounded bg-[#1c1a16] border border-[#2e2a24]">
                  <Label htmlFor="grid-boundary-spacing-independent" className="text-sm cursor-pointer text-[#f0d8b8]">
                    边界间距独立调整
                  </Label>
                  <Switch
                    id="grid-boundary-spacing-independent"
                    checked={params.boundarySpacingIndependent}
                    onCheckedChange={(checked) => updateParam("boundarySpacingIndependent", checked)}
                    className="data-[state=checked]:bg-[#8cb880]"
                  />
                </div>
                {params.boundarySpacingIndependent && (
                  <ParamSlider
                    label={PARAM_CONFIG.boundarySpacing.label}
                    value={params.boundarySpacing}
                    config={PARAM_CONFIG.boundarySpacing}
                    onChange={(v) => updateParam("boundarySpacing", v)}
                    unit={PARAM_CONFIG.boundarySpacing.unit}
                  />
                )}
              </>
            ) : null}
          </div>
        </SectionHeader>
      </div>

      {/* 高级设置 — 结构模式互斥选择 */}
      <div className="iron-panel rounded-sm p-4">
        <SectionHeader icon={SlidersHorizontal} title="结构模式" collapsible defaultOpen={false}
          sectionId="structure-mode" summary={structureModeLabel}>
          <div className="space-y-2">
            <Label className="text-sm text-muted-foreground">结构模式</Label>
            <div className={`grid ${isRectangularSlot ? "grid-cols-2" : "grid-cols-3"} gap-1 rounded-sm border border-[#2e2a24] bg-[#1c1a16] p-1`}>
              {[
                { mode: "full" as const, label: isRectangularSlot ? "完整矩形槽" : "完整圆槽", disabled: false },
                ...(!isRectangularSlot
                  ? [{ mode: "half-circle" as const, label: "半圆槽", disabled: !canUseHalfCircleSlots }]
                  : []),
                { mode: "base-plate-only" as const, label: "仅内嵌孔底板", disabled: false },
              ].map(({ mode, label, disabled }) => {
                const active = structureMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => handleStructureModeChange(mode)}
                    className={`min-h-9 px-2 text-xs font-semibold transition-colors ${active
                      ? "bg-[#8cb880] text-[#11140f]"
                      : "text-[#d8d1c5] hover:bg-[#252119] disabled:cursor-not-allowed disabled:opacity-35"
                      }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </SectionHeader>
      </div>

      {/* 结构参数 — 移动端默认折叠 */}
      <div className="iron-panel rounded-sm p-4">
        <SectionHeader icon={Wrench} title="制造结构" collapsible defaultOpen={false}
          sectionId="manufacturing" summary={manufacturingSummary}>
          <div className="space-y-4">

            <ParamSlider
              label={PARAM_CONFIG.baseThickness.label}
              value={params.baseThickness}
              config={PARAM_CONFIG.baseThickness}
              onChange={(v) => updateParam("baseThickness", v)}
              unit={PARAM_CONFIG.baseThickness.unit}
            />
            <ParamSlider
              label={PARAM_CONFIG.holeDepth.label}
              value={params.holeDepth}
              config={PARAM_CONFIG.holeDepth}
              onChange={(v) => updateParam("holeDepth", v)}
              unit={PARAM_CONFIG.holeDepth.unit}
            />
            {!box.enabled ? (
              <>
                <ParamSlider
                  label={PARAM_CONFIG.cornerRadius.label}
                  value={params.cornerRadius}
                  config={PARAM_CONFIG.cornerRadius}
                  onChange={(v) => updateParam("cornerRadius", v)}
                  unit={PARAM_CONFIG.cornerRadius.unit}
                />
                <ParamSlider
                  label={PARAM_CONFIG.sideBevelWidth.label}
                  value={params.sideBevelWidth}
                  config={PARAM_CONFIG.sideBevelWidth}
                  onChange={(v) => updateParam("sideBevelWidth", v)}
                  unit={PARAM_CONFIG.sideBevelWidth.unit}
                />
              </>
            ) : (
              <div className="text-[10px] text-muted-foreground">
                盒体启用时，圆角与侧面斜面休眠，采用固定 6mm 外圆角与垂直墙。
              </div>
            )}
          </div>
        </SectionHeader>
      </div>

      {/* 底板孔位 — 移动端默认折叠 */}
      <BaseHoleConfig<TrayParams>
        magneticBaseHoleTool={isRectangularSlot && slotGeometry.baseWidth !== slotGeometry.baseHeight && (
          <div className="flex items-center justify-between gap-2">
            <div>
              <Label htmlFor="grid-dual-plates" className="cursor-pointer text-sm text-[#f0d8b8]">
                每槽双铁片
              </Label>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {params.dualMagneticBaseHoles
                  ? `沿长边对称放置，中心距 ${Math.max(slotGeometry.baseWidth, slotGeometry.baseHeight) / 2} mm`
                  : "当前为单片居中，开启后两端各放一片"}
              </p>
            </div>
            <Switch
              id="grid-dual-plates"
              checked={params.dualMagneticBaseHoles ?? false}
              onCheckedChange={(checked) => updateParam("dualMagneticBaseHoles", checked)}
            />
          </div>
        )}
        magnetPostHoleTool={magnetPostHoleTool}
        magnetPostHoleCount={magnetPostHoleCount}
        baseHoleStructure={params.baseHoleStructure}
        magnetPostHoleDiameter={params.magnetPostHoleDiameter}
        magnetPostHoleDepth={params.magnetPostHoleDepth}
        smallBaseHoleSize={params.smallBaseHoleSize}
        supportingThickness={params.baseThickness}
        resolvedBaseHoleSizes={baseHolePlan.resolvedMagneticPresets}
        fitViolations={baseHoleFitViolations}
        updateParam={updateParam}
        collapsible
        defaultOpen={false}
        sectionId="base-holes"
      />

    </div>
    </PanelShell>
  );
}
