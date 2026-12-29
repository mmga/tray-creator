export interface ConnectivityCircle {
  id: string;
  cx: number;
  cy: number;
  rOuter: number;
}

export interface BridgeWarning {
  groupId: string;
  groupName: string;
  separatedClusterCount: number;
  mergedClusterCount: number;
  effectiveBridgeGap: number;
}

export function getConnectivityRadius(
  width: number,
  height: number,
  spacing: number,
  widthTolerance: number,
  heightTolerance: number,
): number {
  return (
    Math.max(width + widthTolerance, height + heightTolerance) / 2 + spacing
  );
}

function getCircleGap(a: ConnectivityCircle, b: ConnectivityCircle): number {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.rOuter - b.rOuter;
}

export function getEffectiveBridgeGap(
  smoothingRadius: number,
  disconnectDistance: number,
): number {
  if (disconnectDistance > 0) {
    return Math.max(0, disconnectDistance);
  }

  // 自然桥接仍然保留，但避免仅因大平滑半径就把相距很远的槽群并成一整块。
  return Math.max(0, smoothingRadius);
}

export function clusterConnectivityCircles(
  circles: ConnectivityCircle[],
  maxGap: number,
): ConnectivityCircle[][] {
  if (circles.length === 0) return [];

  const clusters: ConnectivityCircle[][] = [];
  const visited = new Set<string>();
  const allowedGap = Math.max(0, maxGap);

  for (const circle of circles) {
    if (visited.has(circle.id)) continue;

    const queue = [circle];
    const cluster: ConnectivityCircle[] = [];
    visited.add(circle.id);

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) continue;
      cluster.push(current);

      for (const candidate of circles) {
        if (visited.has(candidate.id)) continue;
        if (getCircleGap(current, candidate) <= allowedGap + 1e-6) {
          visited.add(candidate.id);
          queue.push(candidate);
        }
      }
    }

    clusters.push(cluster);
  }

  return clusters;
}

export function analyzeBridgeWarning(
  circles: ConnectivityCircle[],
  effectiveBridgeGap: number,
  mergedClusterCount: number,
  groupMeta: { groupId: string; groupName: string },
): BridgeWarning | null {
  if (circles.length < 2 || effectiveBridgeGap <= 0) return null;
  const separatedClusterCount = clusterConnectivityCircles(circles, 0).length;
  if (mergedClusterCount >= separatedClusterCount) return null;

  return {
    groupId: groupMeta.groupId,
    groupName: groupMeta.groupName,
    separatedClusterCount,
    mergedClusterCount,
    effectiveBridgeGap,
  };
}
