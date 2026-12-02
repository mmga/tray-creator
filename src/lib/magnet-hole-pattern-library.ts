import type { MagnetPatternLibraryItem } from "@/types/magnet-post-hole";
import { validateMagnetPattern } from "./magnet-post-hole-layout";

const LEGACY_KEY = "tray-creator:magnet-patterns:v1";
const LIBRARY_KEY = "tray-creator:magnet-patterns:v2";

interface PatternLibraryRead {
  readonly items: readonly MagnetPatternLibraryItem[];
  readonly currentValue: string | null;
  readonly legacyValue: string | null;
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("磁铁孔样式库格式无效");
  }
  return value as Record<string, unknown>;
}

function validateItems(raw: unknown): readonly MagnetPatternLibraryItem[] {
  if (!Array.isArray(raw)) throw new Error("磁铁孔样式库格式无效");
  const ids = new Set<string>();
  return raw.map((value) => {
    const { id, name, geometry } = record(value);
    if (typeof id !== "string" || !id.trim() || ids.has(id) ||
        typeof name !== "string" || !name.trim() || validateMagnetPattern(geometry)) {
      throw new Error("磁铁孔样式库条目无效");
    }
    ids.add(id);
    return { id, name, geometry: geometry as MagnetPatternLibraryItem["geometry"] };
  });
}

export function readMagnetHolePatternLibrary(storage: Pick<Storage, "getItem">): PatternLibraryRead {
  const currentValue = storage.getItem(LIBRARY_KEY);
  if (currentValue !== null) {
    const data = record(JSON.parse(currentValue));
    if (data.version !== 2) throw new Error("磁铁孔样式库版本无效");
    return { items: validateItems(data.items), currentValue, legacyValue: null };
  }
  const legacyValue = storage.getItem(LEGACY_KEY);
  if (legacyValue === null) return { items: [], currentValue, legacyValue };
  const legacy: unknown = JSON.parse(legacyValue);
  if (!Array.isArray(legacy)) throw new Error("旧磁铁孔样式库格式无效");
  const items = validateItems(legacy.map((value) => {
    const { id, name, magnetDiameter, magnetDepth, offsets } = record(value);
    if (!Array.isArray(offsets)) throw new Error("旧磁铁孔样式库格式无效");
    return {
      id, name,
      geometry: {
        diameter: magnetDiameter,
        depth: magnetDepth,
        holes: offsets.map((position, index) => {
          const { offsetX, offsetY } = record(position);
          return { id: `legacy-${index + 1}`, offsetX, offsetY };
        }),
      },
    };
  }));
  return { items, currentValue, legacyValue };
}

export function writeMagnetHolePatternLibrary(
  storage: Pick<Storage, "getItem" | "setItem">,
  read: PatternLibraryRead,
  items: readonly MagnetPatternLibraryItem[],
): void {
  if (storage.getItem(LIBRARY_KEY) !== read.currentValue ||
      (read.currentValue === null && storage.getItem(LEGACY_KEY) !== read.legacyValue)) {
    throw new Error("磁铁孔样式库已更新，请重新读取后再保存");
  }
  storage.setItem(LIBRARY_KEY, JSON.stringify({ version: 2, items: validateItems(items) }));
}
