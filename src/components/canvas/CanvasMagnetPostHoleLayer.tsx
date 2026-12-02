interface HoleMarker { key: string; x: number; y: number; radius: number }

export function CanvasMagnetPostHoleLayer({ holes, depth }: { holes: readonly HoleMarker[]; depth: number }) {
  if (!holes.length) return null;
  return (
    <g aria-label="磁铁桩孔" pointerEvents="none">
      {holes.map(({ key, x, y, radius }) => (
        <circle key={key} cx={x} cy={depth - y} r={radius}
          fill="#15110e" fillOpacity={0.8} stroke="#fbce74" strokeWidth={0.4} />
      ))}
    </g>
  );
}
