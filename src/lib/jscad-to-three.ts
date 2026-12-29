import { triangulateJscad } from "./jscad-triangulation";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import * as THREE from "three";
import { triangleBuffers, type TriangleBuffers } from "./triangle-buffers";

export function jscadToThreeGeometry(source: Geom3 | TriangleBuffers): THREE.BufferGeometry {
  const { positions, normals } = "positions" in source ? source : triangleBuffers(triangulateJscad(source));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geometry;
}
