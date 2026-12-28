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
import type { FreeSlot } from "@/types/custom-tray";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import { getGridCutGeometry } from "@/lib/grid-layout-math";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import { getMagnetPatternForTarget } from "@/lib/magnet-post-hole-layout";
import { migrateLegacyHollowingMagnetHoles, migrateLegacyMagnetPostHoles } from "@/lib/magnet-post-hole-migration";

const Editor = dynamic(() => import("@/components/MagnetPostHoleEditor"), { ssr: false });

export function magnetTargetsForFreeSlots(slots: readonly (FreeSlot & { groupId?: string })[], layout: MagnetHoleLayout) {
  return slots.map((slot, index) => ({
    id: slot.id, label: `槽位 ${index + 1}`, groupId: slot.groupId,
    pattern: getMagnetPatternForTarget(layout, slot.id), defaultPattern: layout.defaultPattern,
    reference: { ...getFreeSlotProfileGeometry(slot), shape: slot.shape },
  }));
}

export function MagnetHoleLibraryTool() {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" size="sm" onClick={() => setOpen(true)}>磁铁桩孔样式库</Button>
    {open && <Editor onClose={() => setOpen(false)} />}
  </>;
}

export function MagnetHoleTargetTool({ session, targets, selectedIds, endEditing, apply, preview, label, blocked, singlePart }: {
  session: MagnetHoleEditSession;
  targets: NonNullable<MagnetPostHoleEditorProps["targets"]>;
  selectedIds?: readonly string[];
  endEditing?: () => void;
  apply: (session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => string | undefined;
  preview: NonNullable<MagnetPostHoleEditorProps["preview"]>;
  label?: string;
  blocked?: string;
  singlePart?: boolean;
}) {
  const [opened, setOpened] = useState<MagnetHoleEditSession | null>(null);
  return <div className="space-y-2">
    <Button variant="outline" disabled={Boolean(blocked) || !targets.length} onClick={() => {
      endEditing?.(); setOpened(session);
    }}>{label ?? "设计磁铁桩孔"}</Button>
    {blocked && <p className="text-xs text-muted-foreground">{blocked}</p>}
    {opened?.epoch === session.epoch && <Editor targets={targets} singlePart={singlePart}
      preselectedTargetIds={selectedIds} onClose={() => setOpened(null)} preview={preview}
      apply={(request) => apply(opened, request)}
    />}
  </div>;
}

export function MagnetPostHoleWorkspaceTool({ snapshot, session, selectedIds, endEditing, apply, hollowing = false }: {
  snapshot: FlatTraySnapshot;
  session: MagnetHoleEditSession;
  selectedIds?: readonly string[];
  endEditing?: () => void;
  apply: (session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => string | undefined;
  hollowing?: boolean;
}) {
  const config = snapshot.mode === "custom" ? snapshot.params.bottomHollowing : undefined;
  const disabled = snapshot.mode === "grid" ? snapshot.params.basePlateOnly : Boolean(config?.enabled) !== hollowing;
  const ids = getFlatMagnetHoleTargetIds(snapshot);
  const layout = hollowing && config
    ? config.magnetPostHoles ?? migrateLegacyHollowingMagnetHoles(config)
    : snapshot.params.magnetPostHoles ?? migrateLegacyMagnetPostHoles(snapshot.params);
  const buildTargets = (): NonNullable<MagnetPostHoleEditorProps["targets"]> => {
    if (snapshot.mode === "custom") return magnetTargetsForFreeSlots(snapshot.params.slots, layout);
    const { columns } = snapshot.params;
    const slot = getGridCutGeometry(snapshot.params);
    return ids.map((id, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      return { id, row, column, label: `第 ${row + 1} 行第 ${column + 1} 列`,
        pattern: getMagnetPatternForTarget(layout, id), defaultPattern: layout.defaultPattern,
        reference: { shape: slot.shape, width: slot.slotWidth, height: slot.slotHeight } };
    });
  };
  return <MagnetHoleTargetTool session={session} targets={buildTargets()} selectedIds={selectedIds}
    endEditing={endEditing} apply={(current, request) => apply(current, { ...request, hollowing })}
    preview={(request) => prepareFlatMagnetHoleApplication(snapshot, { ...request, hollowing })}
    blocked={disabled ? snapshot.mode === "grid" ? "当前为磁吸底板" : "请从底部镂空入口调整镂空孔位" : undefined} />;
}
