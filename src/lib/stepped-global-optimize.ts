/**
 * 阶梯式布局优化的候选搜索编排 + 外部 API。
 *
 * 在全部凹槽中搜索候选，先检查开口，再比较布局和材料成本。
 * - 槽位几何/排序工具 → stepped-optimize-slot-geometry.ts
 * - 行装箱引擎       → stepped-optimize-shelf-packer.ts
 * - 候选评估/比较    → stepped-optimize-evaluator.ts
 * - 策略配置（魔数） → stepped-optimize-config.ts
 */
import { MAX_BUILD_SIZE } from "@/lib/config";
import { getSteppedColumnHeights } from "@/lib/stepped-base-hole";
import { buildSteppedBridgeWarning } from "@/lib/stepped-bridge-warning";
import { findCoveredSteppedSlots } from "@/lib/stepped-cad-feature-graph";
import { calculateSteppedEffectiveDimensions } from "@/lib/stepped-layout-math";
import { trimSteppedBaseplate } from "@/lib/stepped-layout-slot-actions";
import type { SteppedLayoutParams, SteppedSlot } from "@/types/custom-tray";
import {
  CANDIDATE_WIDTH_FACTORS,
  COMPACT_CANDIDATE_LIMIT,
} from "@/lib/stepped-optimize-config";
import {
  compareCompactCandidateEvaluations,
  constructCandidateState,
  evaluateCompactCandidate,
  serializeSlots,
  type CompactCandidateEvaluation,
} from "@/lib/stepped-optimize-evaluator";
import {
  buildAlternatingOrder,
  getSlotGeometry,
  getTargetShelfWidth,
  normalizeSlotsToOrigin,
  roundToStep,
  sortSlotsByEffectiveSize,
} from "@/lib/stepped-optimize-slot-geometry";
import {
  packSlotsIntoShelves,
} from "@/lib/stepped-optimize-shelf-packer";

type ProposalKind = "compact";

interface ProposalSeed {
  kind: ProposalKind;
  label: string;
  slots: SteppedSlot[];
}

interface CompactCandidate {
  metrics: CompactCandidateEvaluation;
  slots: SteppedSlot[];
  key: string;
}

export interface SteppedOptimizationMetrics {
  width: number;
  depth: number;
  area: number;
  displacement: number;
  hasBridgeWarning: boolean;
  isOversized: boolean;
}

export interface SteppedOptimizationProposal {
  id: ProposalKind;
  kind: ProposalKind;
  label: string;
  description: string;
  params: SteppedLayoutParams;
  metrics: SteppedOptimizationMetrics;
}

function buildCompactCandidates(params: SteppedLayoutParams): CompactCandidate[] {
  const ordered = sortSlotsByEffectiveSize(params.slots, params.spacing);
  const baseWidth = getTargetShelfWidth(params.slots, params.spacing);
  const maxSlotWidth = Math.max(
    ...params.slots.map(
      (slot) => getSlotGeometry(slot, params.spacing).effectiveHalfW * 2,
    ),
  );
  const candidateWidths = Array.from(
    new Set(
      CANDIDATE_WIDTH_FACTORS.map((factor) =>
        roundToStep(Math.max(baseWidth * factor, maxSlotWidth)),
      ),
    ),
  );
  const orderVariants = [
    params.slots,
    ordered,
    [...ordered].reverse(),
    buildAlternatingOrder(ordered),
  ];
  const candidates = new Map<string, CompactCandidate>();
  const slotAreas = new Map<string, number>();
  const heights = getSteppedColumnHeights(params);

  function consider(slots: SteppedSlot[], width: number, separateLevels = false) {
    const packed = packSlotsIntoShelves(slots, params.spacing, width, heights, separateLevels);
    const normalized = normalizeSlotsToOrigin(packed.slots, params.spacing);
    const key = serializeSlots(normalized);
    const existing = candidates.get(key);
    const metrics = existing
      ? { ...existing.metrics, symmetryPenalty: packed.symmetryPenalty, rowCount: packed.rowCount }
      : evaluateCompactCandidate(params, normalized, packed.symmetryPenalty, packed.rowCount, slotAreas);
    if (!existing || compareCompactCandidateEvaluations(metrics, existing.metrics) < 0) {
      candidates.set(key, { key, metrics, slots: normalized });
    }
  }

  for (const width of candidateWidths) {
    for (const slots of orderVariants) consider(slots, width);
  }
  const fixed = params.footprintStyle === "rectangular" && params.traySizingMode === "fixed";
  const maxWidth = fixed ? params.trayWidth : MAX_BUILD_SIZE;
  const maxDepth = fixed ? params.trayDepth : MAX_BUILD_SIZE;
  const fits = ({ metrics }: CompactCandidate) => metrics.width <= maxWidth && metrics.depth <= maxDepth;
  const hasClearLayout = () => [...candidates.values()].some(candidate => fits(candidate) && !candidate.metrics.coveredSlotCount);
  if (!hasClearLayout()) {
    // 仍允许不同组共行，只有常规排布全被挡时才尝试把相近高度放在一起。
    const byHeight = [...ordered].sort((a, b) => (heights.get(b.groupId) ?? 0) - (heights.get(a.groupId) ?? 0));
    for (const width of candidateWidths) consider(byHeight, width);
    if (!hasClearLayout()) {
      const edge = params.boundarySpacingIndependent ? params.boundarySpacing ?? params.spacing : params.spacing;
      consider(byHeight, Math.max(maxSlotWidth, maxWidth - edge * 2 + params.spacing), true);
    }
  }

  const all = [...candidates.values()];
  const fitting = all.filter(fits);
  const layouts = hasClearLayout() || (fixed && fitting.length > 0) ? fitting : all;
  const leastCovered = Math.min(...layouts.map(candidate => candidate.metrics.coveredSlotCount));
  return layouts
    .filter(candidate => candidate.metrics.coveredSlotCount === leastCovered)
    .sort((left, right) =>
      compareCompactCandidateEvaluations(left.metrics, right.metrics) || left.key.localeCompare(right.key))
    .slice(0, COMPACT_CANDIDATE_LIMIT);
}

function createCompactSeed(
  params: SteppedLayoutParams,
  variantIndex: number = 0,
): ProposalSeed {
  const candidates = buildCompactCandidates(params);
  const selectedCandidate =
    candidates[
      ((variantIndex % candidates.length) + candidates.length) %
        candidates.length
    ];
  const fallbackSlots = normalizeSlotsToOrigin(
    sortSlotsByEffectiveSize(params.slots, params.spacing),
    params.spacing,
  );

  return {
    kind: "compact",
    label: "紧凑对称",
    slots: selectedCandidate?.slots ?? fallbackSlots,
  };
}

function calculateDisplacement(
  originalSlots: SteppedSlot[],
  nextSlots: SteppedSlot[],
): number {
  const originalById = new Map(
    originalSlots.map((slot) => [slot.id, slot] as const),
  );
  let total = 0;

  nextSlots.forEach((slot) => {
    const original = originalById.get(slot.id);
    if (!original) {
      return;
    }

    total += Math.hypot(slot.x - original.x, slot.y - original.y);
  });

  return Number(total.toFixed(3));
}

function finalizeProposal(
  params: SteppedLayoutParams,
  seed: ProposalSeed,
): SteppedOptimizationProposal {
  const compactedSlots = normalizeSlotsToOrigin(seed.slots, params.spacing);
  const compactedParams = { ...params, slots: compactedSlots };
  const compactedDims = calculateSteppedEffectiveDimensions(
    compactedParams,
    constructCandidateState(compactedParams),
  );
  const usesFixedRectangularFootprint =
    params.footprintStyle === "rectangular" &&
    params.traySizingMode === "fixed";
  const fitsFixedFootprint =
    compactedDims.width <= params.trayWidth &&
    compactedDims.depth <= params.trayDepth;
  const nextParams = usesFixedRectangularFootprint
    ? fitsFixedFootprint
      ? {
          ...compactedParams,
          slots: compactedSlots.map((slot) => ({
            ...slot,
            x:
              slot.x +
              params.trayWidth / 2 -
              (compactedDims.minX + compactedDims.maxX) / 2,
            y:
              slot.y +
              params.trayDepth / 2 -
              (compactedDims.minY + compactedDims.maxY) / 2,
          })),
        }
      : params
    : trimSteppedBaseplate(compactedParams, compactedDims);
  const state = constructCandidateState(nextParams);
  const contentDims = calculateSteppedEffectiveDimensions(nextParams, state);
  const covered = findCoveredSteppedSlots(nextParams, state).length;
  const dims = usesFixedRectangularFootprint
    ? {
        ...contentDims,
        width: params.trayWidth,
        depth: params.trayDepth,
      }
    : contentDims;
  const hasBridgeWarning = buildSteppedBridgeWarning(nextParams) !== null;
  const metrics: SteppedOptimizationMetrics = {
    width: dims.width,
    depth: dims.depth,
    area: dims.width * dims.depth,
    displacement: calculateDisplacement(params.slots, nextParams.slots),
    hasBridgeWarning,
    isOversized: dims.width > MAX_BUILD_SIZE || dims.depth > MAX_BUILD_SIZE,
  };

  return {
    id: seed.kind,
    kind: seed.kind,
    label: seed.label,
    description: covered
      ? `仍有 ${covered} 个槽口被上层遮挡，请检查分组或调整位置。`
      : "在全部凹槽间自由排列，保留分组，优先保证槽口畅通。",
    params: nextParams,
    metrics,
  };
}

export function generateSteppedOptimizationProposals(
  params: SteppedLayoutParams,
  options: { variantIndex?: number } = {},
): SteppedOptimizationProposal[] {
  if (params.slots.length === 0) {
    return [];
  }

  return [finalizeProposal(params, createCompactSeed(params, options.variantIndex ?? 0))];
}
