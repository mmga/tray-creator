export interface MagnetHoleDefinition {
  readonly id: string;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly diameter?: number;
  readonly depth?: number;
}

export interface MagnetPatternSnapshot {
  readonly diameter: number;
  readonly depth: number;
  readonly holes: readonly MagnetHoleDefinition[];
}

export interface MagnetHoleLayout {
  readonly schemaVersion: 1;
  readonly defaultPattern: MagnetPatternSnapshot;
  readonly overridesByTargetId: Readonly<Record<string, MagnetPatternSnapshot>>;
}

export interface MagnetPatternLibraryItem {
  readonly id: string;
  readonly name: string;
  readonly geometry: MagnetPatternSnapshot;
}

export interface MagnetHoleLayoutIssue {
  readonly code: "invalid-layout" | "invalid-pattern" | "invalid-hole" | "duplicate-hole-id";
  readonly targetId?: string;
  readonly holeIndex?: number;
}
