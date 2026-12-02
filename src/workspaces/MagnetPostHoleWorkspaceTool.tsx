"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import type { MagnetPostHoleEditorProps } from "@/components/MagnetPostHoleEditor";
import {
  getFlatMagnetHoleTargetIds, prepareFlatMagnetHoleApplication,
  type ApplyFlatMagnetHoleRequest, type MagnetHoleEditSession,
} from "@/lib/flat-magnet-hole-application";
import type { FlatTraySnapshot } from "@/lib/manual-split-plan";
import { getGridCutGeometry } from "@/lib/grid-layout-math";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import { getMagnetPatternForTarget } from "@/lib/magnet-post-hole-layout";
import { migrateLegacyMagnetPostHoles } from "@/lib/magnet-post-hole-migration";

const Editor = dynamic(() => import("@/components/MagnetPostHoleEditor"), { ssr: false });

export function MagnetHoleLibraryTool() {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" size="sm" onClick={() => setOpen(true)}>磁铁桩孔样式库</Button>
    {open && <Editor onClose={() => setOpen(false)} />}
  </>;
}

export function MagnetPostHoleWorkspaceTool({ snapshot, session, selectedIds, endEditing, apply }: {
  snapshot: FlatTraySnapshot;
  session: MagnetHoleEditSession;
  selectedIds?: readonly string[];
  endEditing?: () => void;
  apply: (session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => string | undefined;
}) {
  const [opened, setOpened] = useState<MagnetHoleEditSession | null>(null);
  const disabled = snapshot.mode === "grid" ? snapshot.params.basePlateOnly : snapshot.params.bottomHollowing?.enabled;
  const ids = getFlatMagnetHoleTargetIds(snapshot);
  const layout = snapshot.params.magnetPostHoles ?? migrateLegacyMagnetPostHoles(snapshot.params);
  const open = opened?.epoch === session.epoch;
  const buildTargets = (): MagnetPostHoleEditorProps["targets"] => {
    if (snapshot.mode === "custom") return snapshot.params.slots.map((slot, index) => ({
      id: slot.id, label: `槽位 ${index + 1}`, pattern: getMagnetPatternForTarget(layout, slot.id),
      reference: { ...getFreeSlotProfileGeometry(slot), shape: slot.shape },
    }));
    const { columns } = snapshot.params;
    const slot = getGridCutGeometry(snapshot.params);
    return ids.map((id, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      return { id, row, column, label: `第 ${row + 1} 行第 ${column + 1} 列`,
        pattern: getMagnetPatternForTarget(layout, id),
        reference: { shape: slot.shape, width: slot.slotWidth, height: slot.slotHeight } };
    });
  };
  return <div className="space-y-2">
    <Button variant="outline" disabled={disabled || ids.length === 0} onClick={() => {
      endEditing?.(); setOpened(session);
    }}>设计磁铁桩孔</Button>
    {disabled && <p className="text-xs text-muted-foreground">
      {snapshot.mode === "grid" ? "当前为磁吸底板" : "请从底部镂空入口调整镂空孔位"}
    </p>}
    {open && opened && <Editor
      targets={buildTargets()} preselectedTargetIds={selectedIds}
      onClose={() => setOpened(null)}
      preview={(request) => prepareFlatMagnetHoleApplication(snapshot, request)}
      apply={(pattern, selection) => apply(opened, { ...selection, pattern })}
    />}
  </div>;
}
