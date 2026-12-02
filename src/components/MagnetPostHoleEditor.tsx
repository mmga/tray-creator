"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DraftNumberInput } from "@/components/ui/DraftNumberInput";
import { Input } from "@/components/ui/input";
import { MAGNET_POST_HOLE_LIMITS } from "@/lib/base-hole-config";
import { randomIdFactory } from "@/lib/id-factory";
import {
  readMagnetHolePatternLibrary, writeMagnetHolePatternLibrary,
} from "@/lib/magnet-hole-pattern-library";
import { validateMagnetPattern } from "@/lib/magnet-post-hole-layout";
import type { MagnetPatternSnapshot } from "@/types/magnet-post-hole";

export interface MagnetPostHoleEditorProps {
  initialPattern?: MagnetPatternSnapshot;
  onClose: () => void;
  apply?: (pattern: MagnetPatternSnapshot) => string | undefined;
}

const emptyPattern: MagnetPatternSnapshot = { diameter: 5, depth: 2, holes: [] };

/** 编辑稿和样式库独立于模型。模式只通过应用回调接收已确认的样式。 */
export default function MagnetPostHoleEditor({ initialPattern = emptyPattern, onClose, apply }: MagnetPostHoleEditorProps) {
  const [draft, setDraft] = useState(initialPattern);
  const [library, setLibrary] = useState(() => {
    try { return readMagnetHolePatternLibrary(window.localStorage); }
    catch { return null; }
  });
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [message, setMessage] = useState("");
  const [opener] = useState(() => document.activeElement);
  const valid = !validateMagnetPattern(draft);

  function selectPattern(id: string) {
    const item = library?.items.find((entry) => entry.id === id);
    setSelectedId(id);
    if (item) { setDraft(item.geometry); setName(item.name); }
    setMessage("");
  }

  function reload() {
    try {
      setLibrary(readMagnetHolePatternLibrary(window.localStorage));
      setMessage("已读取样式库");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "读取样式库失败");
    }
  }

  function save(operation: "new" | "update" | "remove") {
    if (!library) return;
    try {
      const id = operation === "new" ? randomIdFactory.createId() : selectedId;
      const existing = library.items.some((item) => item.id === id);
      if (operation !== "new" && !existing) throw new Error("样式已不存在，请重新读取样式库");
      const next = operation === "remove" ? library.items.filter((item) => item.id !== id)
        : [...library.items.filter((item) => item.id !== id), { id, name: name.trim(), geometry: draft }];
      writeMagnetHolePatternLibrary(window.localStorage, library, next);
      setLibrary(readMagnetHolePatternLibrary(window.localStorage));
      setSelectedId(operation === "remove" ? "" : id);
      setMessage(operation === "remove" ? "已从样式库删除" : "已保存样式");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "写入样式库失败");
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-3xl"
        onPointerDownOutside={(event) => event.preventDefault()}
        onKeyDown={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          if (opener instanceof HTMLElement && opener.isConnected) { event.preventDefault(); opener.focus(); }
        }}>
        <DialogTitle>磁铁桩孔设计</DialogTitle>
        <DialogDescription>使用毫米坐标设计孔位。保存样式后可以在不同模式中复用。</DialogDescription>
        <div className="grid gap-4 sm:grid-cols-[minmax(12rem,1fr)_2fr]">
          <section className="space-y-3">
            <label className="block text-sm">样式库
              <select className="mt-1 h-9 w-full rounded-md border bg-background px-2"
                value={selectedId} onChange={(event) => selectPattern(event.target.value)}>
                <option value="">选择样式</option>
                {library?.items.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
              </select>
            </label>
            {!library && <p role="alert">无法读取磁铁孔样式库</p>}
            <Input aria-label="样式名称" placeholder="样式名称" value={name} onChange={(event) => setName(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={!library || !name.trim() || !valid} onClick={() => save("new")}>另存</Button>
              <Button variant="outline" disabled={!library || !selectedId || !name.trim() || !valid}
                onClick={() => save("update")}>覆盖</Button>
              <Button variant="outline" disabled={!library || !selectedId} onClick={() => save("remove")}>删除样式</Button>
              <Button variant="ghost" onClick={reload}>重新读取</Button>
            </div>
          </section>
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {(["diameter", "depth"] as const).map((key) => {
                const label = key === "diameter" ? "默认孔径" : "默认孔深";
                return <label key={key} className="text-sm">{label}（mm）
                  <DraftNumberInput aria-label={label} {...MAGNET_POST_HOLE_LIMITS[key]}
                    value={draft[key]} onValueChange={(value) => setDraft((old) => ({ ...old, [key]: value }))} />
                </label>;
              })}
            </div>
            <ol className="space-y-2">
              {draft.holes.map((hole, index) => <li key={hole.id} className="flex items-center gap-2">
                {(["offsetX", "offsetY"] as const).map((key, axis) => {
                  const label = `孔 ${index + 1} ${axis === 0 ? "X" : "Y"}`;
                  return <label key={key} className="min-w-0 text-sm">{label}
                    <DraftNumberInput aria-label={label} value={hole[key]}
                      step={0.1} onValueChange={(value) => setDraft((old) => ({
                        ...old, holes: old.holes.map((item) => item.id === hole.id ? { ...item, [key]: value } : item),
                      }))} />
                  </label>;
                })}
                <Button variant="ghost" aria-label={`删除孔 ${index + 1}`}
                  onClick={() => setDraft((old) => ({ ...old, holes: old.holes.filter(({ id }) => id !== hole.id) }))}>删除</Button>
              </li>)}
            </ol>
            <Button variant="outline" onClick={() => setDraft((old) => ({
              ...old, holes: [...old.holes, { id: randomIdFactory.createId(), offsetX: 0, offsetY: 0 }],
            }))}>添加孔</Button>
          </section>
        </div>
        {!valid && <p role="alert">孔位或尺寸无效</p>}
        {message && <p role="status">{message}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>关闭</Button>
          {apply && <Button disabled={!valid} onClick={() => {
            const error = apply(draft);
            if (error) setMessage(error);
            else onClose();
          }}>应用</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
