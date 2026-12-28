import {
  BOX_EPSILON, calculateBottomGuideInset, calculateBottomSeatSlopeHeight, calculateTopSeatSupportHeight, STACKABLE_BOX_SPECS,
} from "./stackable-box";
import type { TrayBodyProfile } from "./tray-body-profiles";

export const MIN_BOX_PROFILE_RADIUS = 0.01;

export interface StackableBoxLidInput {
  outerWidth: number;
  outerDepth: number;
  lidThickness: number;
  xyFitClearance: number;
}

export interface StackableBoxBodyInput {
  outerWidth: number;
  outerDepth: number;
  outerHeight: number;
  trayTopZ: number;
  xyFitClearance: number;
}

function boxProfile(input: Pick<StackableBoxBodyInput, "outerWidth" | "outerDepth">, z: number, inset = 0): TrayBodyProfile {
  const width = input.outerWidth - 2 * inset;
  const depth = input.outerDepth - 2 * inset;
  const radius = Math.max(MIN_BOX_PROFILE_RADIUS, Math.min(STACKABLE_BOX_SPECS.outerCornerRadius - inset, width / 2 - 0.01, depth / 2 - 0.01));
  return { width, depth, radius, z };
}

/** 编辑孔位只需外轮廓，盒高未满足承重座要求时仍能检查盒底。 */
export function planStackableBoxEnvelope(input: Omit<StackableBoxBodyInput, "trayTopZ">) {
  const bottomInset = calculateBottomGuideInset(input);
  const bottomSlope = calculateBottomSeatSlopeHeight(input);
  const envelope = [boxProfile(input, 0, bottomInset), boxProfile(input, bottomSlope), boxProfile(input, input.outerHeight)];
  return { envelope, bottomInset, bottomSlope };
}

export function planStackableBoxBody(input: StackableBoxBodyInput) {
  const { outerWidth, outerDepth, outerHeight, trayTopZ, xyFitClearance } = input;
  if (![outerWidth, outerDepth, outerHeight].every(Number.isFinite)) {
    throw new Error("堆叠盒体外部尺寸必须是有限数值");
  }
  if (!Number.isFinite(trayTopZ) || trayTopZ <= 0) {
    throw new Error("盒底厚度必须是大于 0 的有限数值");
  }
  const { bodyWallThickness: wall, topRimWidth: rim, guideChamferHeight: guide } = STACKABLE_BOX_SPECS;
  const { envelope, bottomInset, bottomSlope } = planStackableBoxEnvelope(input);
  const support = calculateTopSeatSupportHeight(input);
  const topSeat = outerHeight - guide;
  const transition = topSeat - support;
  const wallStart = Math.max(trayTopZ, bottomSlope);
  if (transition < wallStart - BOX_EPSILON) {
    throw new Error(`盒体外高 ${outerHeight} mm 不足以容纳上下互补斜面和承重座（至少需要 ${Number((wallStart + support + guide).toFixed(6))} mm）`);
  }
  const lowerCavity = trayTopZ < bottomSlope - BOX_EPSILON
    ? [boxProfile(input, trayTopZ, bottomInset * (1 - trayTopZ / bottomSlope) + wall), boxProfile(input, bottomSlope, wall)]
    : [boxProfile(input, trayTopZ, wall)];
  if (transition > wallStart + BOX_EPSILON) lowerCavity.push(boxProfile(input, transition, wall));
  lowerCavity.push(boxProfile(input, topSeat, rim + xyFitClearance));
  return { envelope, lowerCavity, upperCavity: [boxProfile(input, topSeat, guide), boxProfile(input, outerHeight)] };
}

export function planStackableBoxLid(input: StackableBoxLidInput) {
  const slope = calculateBottomSeatSlopeHeight(input);
  const { lidThickness, xyFitClearance } = input;
  return [boxProfile(input, 0), boxProfile(input, lidThickness),
    boxProfile(input, lidThickness + slope, STACKABLE_BOX_SPECS.guideChamferHeight + xyFitClearance)];
}
