"use client";

import { AlertTriangle, ChevronDown, Hammer, RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";

interface ResultSummaryProps {
  itemLabel: string;
  dimensions: [number, number, number];
  oversized?: boolean;
  generating?: boolean;
  blocked?: boolean;
  stale?: boolean;
  details?: ReactNode;
}

export function ResultSummary({ itemLabel, dimensions, oversized = false, blocked = false, generating = false, stale = false, details }: ResultSummaryProps) {
  const [open, setOpen] = useState(false);
  const status = oversized ? "超出常规尺寸" : blocked ? "暂不可锻造" : generating ? "正在锻造" : stale ? "预览待更新" : "可锻造";
  return (
    <div className={`rounded-sm border bg-[#16140f] ${oversized ? "border-[#8b1a1a]" : stale ? "border-[#5a4a2a]" : "border-[#2e2a24]"}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/60">
        <div className={`hidden size-7 shrink-0 items-center justify-center border min-[360px]:flex ${oversized ? "border-[#8b1a1a]/70 bg-[#3a1717] text-[#e06565]" : "border-primary/30 bg-[#1c1a16] text-primary"}`}>
          {oversized ? <AlertTriangle className="size-3.5" /> : generating ? <RefreshCw className="size-3.5 animate-spin" /> : <Hammer className="size-3.5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-balance text-[11px] font-semibold text-[#e6ded0] [overflow-wrap:anywhere]">{itemLabel} · {dimensions.map((value) => value.toFixed(1)).join("\u00a0×\u00a0")}{"\u00a0mm"}</div>
          <div className={`mt-0.5 text-[10px] ${oversized ? "text-[#d75b5b]" : stale ? "text-[#d7b95d]" : "text-muted-foreground"}`}>{status}</div>
        </div>
        {details ? <ChevronDown className={`size-4 text-primary/60 transition-transform ${open ? "rotate-180" : ""}`} /> : null}
      </button>
      {details && open ? (
        <div className="border-t border-[#2e2a24] px-3 py-2 animate-fade-in">
          {details}
        </div>
      ) : null}
    </div>
  );
}
