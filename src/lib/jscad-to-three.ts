import { triangulateJscad } from "./jscad-triangulation";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import * as THREE from "three";

// 预分配复用向量，避免循环中大量临时对象分配
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _edge1 = new THREE.Vector3();
const _edge2 = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _triNormal = new THREE.Vector3();
const SIDE_WALL_TOLERANCE = 1e-5;
const SMOOTH_SIDE_WALL_COSINE = Math.cos(Math.PI / 6);

function smoothSideWallNormals(positions: Float32Array, faceNormals: Float32Array): Float32Array {
  const verticesByPosition = new Map<string, number[]>();
  for (let vertex = 0; vertex < positions.length; vertex += 3) {
    if (Math.abs(faceNormals[vertex + 2]) > SIDE_WALL_TOLERANCE) continue;
    const key = `${positions[vertex]},${positions[vertex + 1]},${positions[vertex + 2]}`;
    const vertices = verticesByPosition.get(key);
    if (vertices) vertices.push(vertex);
    else verticesByPosition.set(key, [vertex]);
  }

  const normals = faceNormals.slice();
  for (const vertices of verticesByPosition.values()) {
    if (vertices.length < 2) continue;
    const cornerAngles = vertices.map((vertex) => {
      const cornerOffset = vertex % 9;
      const triangleStart = vertex - cornerOffset;
      _v0.fromArray(positions, vertex);
      _edge1.fromArray(positions, triangleStart + (cornerOffset + 3) % 9).sub(_v0);
      _edge2.fromArray(positions, triangleStart + (cornerOffset + 6) % 9).sub(_v0);
      return _edge1.angleTo(_edge2);
    });
    for (const vertex of vertices) {
      _normal.fromArray(faceNormals, vertex);
      _triNormal.set(0, 0, 0);
      for (const [i, neighbor] of vertices.entries()) {
        _v1.fromArray(faceNormals, neighbor);
        if (_normal.dot(_v1) >= SMOOTH_SIDE_WALL_COSINE) {
          // 按顶点处的角度加权，避免三角剖分让同一平面得到额外权重。
          _triNormal.addScaledVector(_v1, cornerAngles[i]);
        }
      }
      _triNormal.normalize().toArray(normals, vertex);
    }
  }
  return normals;
}

/** 已完成三角化的顶点直接进入 Three.js，保留原绕序和侧壁的角度加权法线。 */
export function jscadToThreeGeometry(jscadGeom: Geom3): THREE.BufferGeometry {
  const triangles = triangulateJscad(jscadGeom);
  const positions = new Float32Array(triangles.length * 9);
  const normals = new Float32Array(positions.length);
  let offset = 0;
  for (const { vertices } of triangles) {
    positions.set(vertices[0], offset);
    positions.set(vertices[1], offset + 3);
    positions.set(vertices[2], offset + 6);

    // 单精度下很近的两个顶点会重合，按实际送入显卡的坐标排除退化面。
    _v0.fromArray(positions, offset);
    _edge1.fromArray(positions, offset + 3).sub(_v0);
    _edge2.fromArray(positions, offset + 6).sub(_v0);
    _normal.crossVectors(_edge1, _edge2);
    if (_normal.lengthSq() === 0) continue;
    _normal.normalize();
    for (let i = 0; i < 9; i += 3) _normal.toArray(normals, offset + i);
    offset += 9;
  }

  const points = positions.subarray(0, offset);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(smoothSideWallNormals(points, normals.subarray(0, offset)), 3));
  return geometry;
}
