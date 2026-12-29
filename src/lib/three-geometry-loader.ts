import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import type { BufferGeometry } from "three";
import type { TriangleBuffers } from "./triangle-buffers";

export async function loadThreeGeometry(
  geometry: Geom3 | TriangleBuffers,
  signal?: AbortSignal,
): Promise<BufferGeometry> {
  const { jscadToThreeGeometry } = await import("@/lib/jscad-to-three");
  signal?.throwIfAborted();
  return jscadToThreeGeometry(geometry);
}
