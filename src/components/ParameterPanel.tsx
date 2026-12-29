"use client";
import type { TrayParams } from "@/types/tray";
import { BASE_PRESETS } from "@/lib/config";
import {
  OLD_WORLD_RECTANGULAR_PRESETS,
  getGridSlotGeometry,
  isRectangularGridSlot,
} from "@/lib/grid-config";
import { PARAM_CONFIG } from "@/lib/grid-config";
import {
  getGridBoundarySpacingAxes,
  getGridSpacingAxes,
  getGridCornerRisk,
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
  formatGridLayout,
  shouldRemoveGridIslands,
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
import type { useTrayModel } from "@/hooks/useTrayModel";

interface ParameterPanelProps {
  magnetPostHoleTool?: ReactNode;
  params: TrayParams;
  updateParam: <K extends keyof TrayParams>(key: K, value: TrayParams[K]) => void;
  continuous?: ReturnType<typeof useTrayModel>["continuous"];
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
  continuous,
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
    : params.halfCircleSlots && canUseHalfCircleSlots
      ? "half-circle"
      : "full";
  const tangentAxis = structureMode !== "full" || isRectangularSlot || shouldRemoveGridIslands(params)
    ? null
    : params.columns > 1 && spacingX === 0 ? "X"
    : params.rows > 1 && spacingY === 0 ? "Y" : null;
  const tangentSpacing = !tangentAxis ? null : !params.spacingIndependent ? "spacing"
    : tangentAxis === "X" ? "spacingX" : "spacingY";
  const cornerRisk = getGridCornerRisk(params);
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
  const manufacturingSummary = params.basePlateOnly
    ? `底厚 ${params.baseThickness} mm · ${baseHolePlan.instructions.length} 个磁吸孔`
    : `底厚 ${params.baseThickness} mm · 槽深 ${params.holeDepth} mm`;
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
      summary: `${formatGridLayout(params)} / ${isRectangularSlot
        ? `${slotGeometry.baseWidth}×${slotGeometry.baseHeight}mm`
        : `⌀${params.holeDiameter}mm`} / ${spacingSummary}`,
      collapsible: true,
    },
    ...(tangentSpacing ? [{
      id: "grid-spacing",
      label: PARAM_CONFIG[tangentSpacing].label,
      parentSectionId: "layout",
      status: "warning" as const,
    }] : []),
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
    ...(cornerRisk ? [{
      id: "grid-corner",
      label: PARAM_CONFIG.cornerRadius.label,
      parentSectionId: "manufacturing",
      status: "warning" as const,
    }] : []),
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
      : tangentSpacing
        ? {
            message: `${tangentAxis} 轴圆槽相切，STL 可能无法闭合。请增大「${PARAM_CONFIG[tangentSpacing].label}」。`,
            severity: "warning",
            sectionId: "grid-spacing",
          }
        : cornerRisk
          ? {
              message: cornerRisk === "thin"
                ? "圆角处侧壁不足 0.4 mm，切片可能缺壁。请减小「圆角半径」或增大边界间距。"
                : "槽口与底板圆角相交，侧壁可能断开。请减小「圆角半径」或增大边界间距。",
              severity: "warning",
              sectionId: "grid-corner",
            }
          : null;

  function sliderProps(key: keyof typeof PARAM_CONFIG) {
    const config = PARAM_CONFIG[key];
    return {
      label: config.label,
      sectionId: key === tangentSpacing ? "grid-spacing"
        : cornerRisk && key === "cornerRadius" ? "grid-corner" : undefined,
      config,
      unit: config.unit,
      onChange: (value: number) => updateParam(key, value),
      onContinuousChangeStart: continuous?.begin,
      onContinuousChange: continuous ? (value: number) => continuous.preview(key, value) : undefined,
      onContinuousChangeCommit: continuous?.commit,
      onContinuousChangeCancel: continuous?.cancel,
    };
  }

  const handleStructureModeChange = (
    mode: "full" | "half-circle" | "base-plate-only",
  ) => {
    if (mode === structureMode) return;
    if (mode === "full") {
      updateParam(params.basePlateOnly ? "basePlateOnly" : "halfCircleSlots", false);
    } else if (mode === "half-circle") {
      if (canUseHalfCircleSlots) updateParam("halfCircleSlots", true);
    } else {
      updateParam("basePlateOnly", true);
    }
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
        boxHeight={boxHeight}
        onExpandToFit={handleExpandBoxToFit}
        sectionId="box"
      />

      {/* 布局参数 — 移动端默认展开 */}
      <div className="iron-panel rounded-sm p-4">
        <SectionHeader icon={Layout} title="布局" collapsible defaultOpen={true}
          sectionId="layout"
          summary={`${formatGridLayout(params)} / ${structureModeLabel} / ${isRectangularSlot ? `${slotGeometry.baseWidth}×${slotGeometry.baseHeight}mm` : `⌀${params.holeDiameter}mm`} / ${spacingSummary} / ${boundarySummary}`}>
          <div className="space-y-4">
            {/* 底座预设 */}
            <div className="space-y-1.5">
              <Label htmlFor="grid-base-preset" className="text-sm text-muted-foreground">底座规格</Label>
              <Select
                value={selectedPresetValue ?? ""}
                onValueChange={(id) => updateParam("slotDefinitionId", id)}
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

            <ParamSlider {...sliderProps("columns")} value={params.columns} />
            <ParamSlider {...sliderProps("rows")} value={params.rows} />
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
                <ParamSlider {...sliderProps("spacingX")} label={spacingXLabel} value={params.spacingX} />
                <ParamSlider {...sliderProps("spacingY")} label={spacingYLabel} value={params.spacingY} />
              </>
            ) : (
              <ParamSlider {...sliderProps("spacing")} label={spacingLabel} value={params.spacing} />
            )}
            {usesZeroSpacingTolerance && (
              <div className="space-y-1.5">
                <ParamSlider {...sliderProps("zeroSpacingTolerance")} value={params.zeroSpacingTolerance ?? 1} />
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
                  <ParamSlider {...sliderProps("boundarySpacing")} value={params.boundarySpacing} />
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

            <ParamSlider {...sliderProps("baseThickness")} value={params.baseThickness} />
            {params.basePlateOnly ? (
              <p className="text-[11px] text-muted-foreground">
                仅底板不切凹槽，磁吸孔深度由磁片规格决定。切回托盘后沿用原槽深。
              </p>
            ) : (
              <ParamSlider {...sliderProps("holeDepth")} value={params.holeDepth} />
            )}
            {!box.enabled ? (
              <>
                <ParamSlider {...sliderProps("cornerRadius")} value={params.cornerRadius} />
                <ParamSlider {...sliderProps("sideBevelWidth")} value={params.sideBevelWidth} />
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
                {params.basePlateOnly ? "每个位置双铁片" : "每槽双铁片"}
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
        previewParam={continuous?.preview}
        onBeginContinuousEdit={continuous?.begin}
        onCommitContinuousEdit={continuous?.commit}
        onCancelContinuousEdit={continuous?.cancel}
        collapsible
        defaultOpen={false}
        sectionId="base-holes"
      />

    </div>
    </PanelShell>
  );
}
