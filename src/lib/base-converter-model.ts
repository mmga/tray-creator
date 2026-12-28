import {
  booleans,
  extrusions,
  geometries,
  primitives,
  measurements,
  transforms,
  maths,
} from "@jscad/modeling";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import { RENDER_CONFIG } from "@/lib/config";
import {
  BASE_MAGNET_TARGETS,
  normalizeBaseConverterParams,
  resolveBaseConverterGeometry,
  validateBaseConverterParams,
} from "@/lib/base-converter-config";
import { sampleConversionTargetProfile } from "@/lib/base-converter-profile";
import {
  createRoundBaseBody,
  createRoundBaseOuterBody, getRoundBaseTopDiameter,
  ROUND_BASE_SHELL_THICKNESS,
} from "@/lib/round-base-profile";
import { createSquareBaseBody, getSquareBaseTopDimensions } from "@/lib/square-base-profile";
import {
  createPushFitHexHoleVertices,
  createPushFitHexWallOuterVertices,
  PUSH_FIT_WALL_BOTTOM_CLEARANCE,
} from "@/lib/push-fit-hex-hole";
import type { BaseConverterParams } from "@/types/custom-tray";
import { createProjectedMagnetPostHolePlan } from "@/lib/base-hole-construction-plan";
import { circleFitsMaterialEdges, type SlotProfilePoint } from "@/lib/slot-profile-geometry";
import { profileEdges, subtractBaseHoleConstructionPlan } from "@/lib/model-utils";

const { intersect, subtract, union } = booleans;
const { extrudeFromSlices, extrudeLinear, slice } = extrusions;
const { ellipse, roundedRectangle } = primitives;
const { geom2 } = geometries;
const { mat4 } = maths;
const { translate } = transforms;
const CUT_EPSILON = 0.02;

function targetProfile(
  target: ReturnType<typeof resolveBaseConverterGeometry>["target"],
  inset: number,
): Geom2 {
  return geom2.fromPoints(
    sampleConversionTargetProfile(target, inset).map(
      (point): [number, number] => [point.x, point.y],
    ),
  );
}

function createConverterBody(
  target: ReturnType<typeof resolveBaseConverterGeometry>["target"],
  height: number,
  sideBevelWidth: number,
): Geom3 {
  const bottomProfile = targetProfile(target, 0);
  if (sideBevelWidth === 0) {
    return extrudeLinear({ height }, bottomProfile);
  }

  const bottomSlice = slice.fromSides(geom2.toSides(bottomProfile));
  const topProfile = targetProfile(target, sideBevelWidth);
  return extrudeFromSlices(
    {
      numberOfSlices: 2,
      callback: (progress) => {
        const profile = progress === 0 ? bottomProfile : topProfile;
        return slice.transform(
          mat4.fromTranslation(mat4.create(), [0, 0, height * progress]),
          slice.fromSides(geom2.toSides(profile)),
        );
      },
    },
    bottomSlice,
  );
}

function createRecessProfile(resolved: ReturnType<typeof resolveBaseConverterGeometry>): Geom2 {
  const { source, recess } = resolved;
  return source.shape === "circle"
    ? ellipse({ radius: [recess.width / 2, recess.depth / 2], segments: RENDER_CONFIG.cylinderSegments })
    : roundedRectangle({ size: [recess.width, recess.depth], roundRadius: recess.cornerRadius,
      segments: RENDER_CONFIG.cornerSegments });
}

export function getBaseConverterMagnetTarget(params: BaseConverterParams) {
  if (params.generationKind === "conversion") {
    const geometry = resolveBaseConverterGeometry(params);
    return {
      id: BASE_MAGNET_TARGETS.conversion, floorHeight: geometry.params.floorThickness,
      shape: geometry.source.shape,
      width: geometry.recess.width, height: geometry.recess.depth, profile: createRecessProfile(geometry),
    };
  }
  if (params.generationKind === "plain" && params.plainBaseShape === "square") {
    const top = getSquareBaseTopDimensions(params.squareBaseSnapshot);
    return { id: BASE_MAGNET_TARGETS.square, floorHeight: params.squareBaseSnapshot.height,
      shape: "rectangle" as const, width: top.width, height: top.depth,
      profile: roundedRectangle({ size: [top.width, top.depth], roundRadius: top.cornerRadius,
        segments: RENDER_CONFIG.cornerSegments }) };
  }
  const width = getRoundBaseTopDiameter(params.roundBaseSnapshot);
  return { id: params.generationKind === "push-fit" ? BASE_MAGNET_TARGETS.pushFit : BASE_MAGNET_TARGETS.circle,
    floorHeight: params.roundBaseSnapshot.height, shape: "circle" as const, width, height: width,
    profile: ellipse({ radius: [width / 2, width / 2], segments: RENDER_CONFIG.cylinderSegments }) };
}

/** 转换件在槽底以下实心。沿实际侧面求交，保留椭圆斜面三角剖分处的折点。 */
function conversionFloorSection(outer: Geom3, height: number) {
  const edges: [SlotProfilePoint, SlotProfilePoint][] = [];
  let nested = true;
  for (const face of geometries.geom3.toPolygons(outer)) {
    const points: SlotProfilePoint[] = [];
    const { vertices } = face;
    for (const [i, a] of vertices.entries()) {
      const b = vertices[(i + 1) % vertices.length];
      if ((a[2] < height) === (b[2] < height)) continue;
      const t = (height - a[2]) / (b[2] - a[2]);
      points.push({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t });
    }
    if (points.length !== 2) continue;
    edges.push([points[0], points[1]]);
    // 两层放样的外壁全部向内收时，槽底是孔腔经过的最窄截面。
    if (geometries.poly3.plane(face)[2] < -1e-9) nested = false;
  }
  return { edges, nested };
}

export function createBaseConverterModel(params: BaseConverterParams): Geom3 {
  const { body, holes } = planBaseConverterModel(params);
  return holes ? subtractBaseHoleConstructionPlan(body, holes) : body;
}

export function planBaseConverterModel(params: BaseConverterParams) {
  const validationError = validateBaseConverterParams(params);
  if (validationError) {
    throw new Error(validationError);
  }
  const normalized = normalizeBaseConverterParams(params);
  const { body, outer } = createBaseConverterBodyWithoutMagnetHoles(normalized);
  const layout = normalized.magnetPostHolesEnabled ? normalized.magnetPostHoles : undefined;
  if (!layout) return { body };
  const target = getBaseConverterMagnetTarget(normalized);
  const edges = profileEdges(target.profile);
  const section = outer && conversionFloorSection(outer, target.floorHeight);
  const containsMaterial = (x: number, y: number, radius: number, bottom: number, top: number) => {
    const height = top - bottom;
    if (bottom < -1e-6 || height <= 0) return false;
    if (section) {
      if (!circleFitsMaterialEdges(section.edges, x, y, radius)) return false;
      if (section.nested) return true;
    }
    const probe = translate([x, y, bottom + height / 2],
      primitives.cylinder({ radius, height, segments: RENDER_CONFIG.cylinderSegments }));
    const expected = measurements.measureVolume(probe);
    const material = Math.abs(measurements.measureVolume(intersect(body, probe)));
    return material >= expected - Math.max(1e-6, expected * 1e-5);
  };
  const holes = createProjectedMagnetPostHolePlan(layout, "base-converter", [{
    id: target.id, partId: target.id, x: 0, y: 0, floorHeight: target.floorHeight,
    openingError: normalized.generationKind === "push-fit" ? "磁铁桩孔孔口超出顶面或与六边贯穿孔冲突" : undefined,
    containsMaterial,
    containsOpening: (x, y, radius) => circleFitsMaterialEdges(edges, x, y, radius) &&
      containsMaterial(x, y, radius, target.floorHeight - 0.05, target.floorHeight),
  }]);
  return { body, holes };
}

function createBaseConverterBodyWithoutMagnetHoles(normalized: BaseConverterParams): { body: Geom3; outer?: Geom3 } {
  if (normalized.generationKind !== "conversion") {
    if (
      normalized.generationKind === "plain"
      && normalized.plainBaseShape === "square"
    ) {
      return { body: createSquareBaseBody(normalized.squareBaseSnapshot) };
    }
    const body = createRoundBaseBody(normalized.roundBaseSnapshot);
    if (normalized.generationKind === "plain") return { body };
    const holeProfile = geom2.fromPoints(
      createPushFitHexHoleVertices(normalized.pushFitHexHole).map(
        (point): [number, number] => [point.x, point.y],
      ),
    );
    const holeCut = translate(
      [0, 0, -CUT_EPSILON],
      extrudeLinear(
        { height: normalized.roundBaseSnapshot.height + CUT_EPSILON * 2 },
        holeProfile,
      ),
    );
    const wallOuterProfile = geom2.fromPoints(
      createPushFitHexWallOuterVertices(
        normalized.pushFitHexHole,
        ROUND_BASE_SHELL_THICKNESS,
      ).map((point): [number, number] => [point.x, point.y]),
    );
    const wallOuter = translate(
      [0, 0, PUSH_FIT_WALL_BOTTOM_CLEARANCE],
      extrudeLinear(
        {
          height:
            normalized.roundBaseSnapshot.height
            - PUSH_FIT_WALL_BOTTOM_CLEARANCE,
        },
        wallOuterProfile,
      ),
    );
    const clippedWall = intersect(
      createRoundBaseOuterBody(normalized.roundBaseSnapshot),
      wallOuter,
    );
    return { body: subtract(union(body, clippedWall), holeCut) };
  }
  const resolved = resolveBaseConverterGeometry(normalized);
  const {
    params: conversionParams,
    target,
    totalHeight,
  } = resolved;
  const body = createConverterBody(
    target,
    totalHeight,
    conversionParams.sideBevelWidth,
  );
  const recessProfile = createRecessProfile(resolved);
  const recessCut = translate(
    [0, 0, conversionParams.floorThickness],
    extrudeLinear(
      { height: conversionParams.recessDepth + CUT_EPSILON },
      recessProfile,
    ),
  );
  return { body: subtract(body, recessCut), outer: body };
}
