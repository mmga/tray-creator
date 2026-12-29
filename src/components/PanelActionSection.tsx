"use client";

import { useRef, useState } from "react";
import { BookMarked, Download, Ellipsis, ListChecks, Loader2, Play, RotateCcw, Save, Share2, Upload } from "lucide-react";
import { MagnetHoleSummaryDialog } from "@/components/MagnetHoleSummaryDialog";
import { summarizeMagnetHoles, type MagnetHoleSource, type MagnetHoleSummary } from "@/lib/magnet-hole-summary";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useParameterSidebar } from "@/components/ParameterSidebar";
import { useToast } from "@/hooks/useToast";
import { useStepExport } from "@/hooks/useStepExport";
import type { FlatTraySnapshot } from "@/lib/manual-split-plan";
import type { Availability, DraftActionAreaAdapter, DraftActionResult, StandardDraftActionIntent } from "@/workspaces/draft-action-area";

function isDisabled(availability: Availability) {
  return availability.state !== "available";
}

interface PanelActionSectionProps {
  adapter: DraftActionAreaAdapter;
  stepSnapshot?: FlatTraySnapshot;
  magnetHoles?: MagnetHoleSource;
}

export function PanelActionSection({ adapter, stepSnapshot, magnetHoles }: PanelActionSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const moreActionsRef = useRef<HTMLButtonElement>(null);
  const [holeSummary, setHoleSummary] = useState<MagnetHoleSummary | null>(null);
  const { toast } = useToast();
  const sidebar = useParameterSidebar();
  const issue = sidebar?.issue ?? null;
  const { state } = adapter;
  const generating = state.generate.state === "busy";
  const exports = [state.exportWhole];
  if (adapter.kind === "stepped") exports.push(adapter.state.exportSplit);
  if (adapter.kind === "storage-stepped") exports.push(adapter.state.exportBody, adapter.state.exportTray, adapter.state.exportAll);
  const pending = exports.find(action => action.state === "busy");
  const exporting = Boolean(pending);
  const exportLabel = pending
    ? <><Loader2 className="size-4 animate-spin" />{pending.label}</>
    : <><Download className="size-4" />导出</>;
  const generationTitle = state.generate.state === "blocked"
    ? state.generate.reason
    : generating ? "停止当前建模，同时取消等待本次建模的 STL 导出" : undefined;
  const step = useStepExport(stepSnapshot, "whole", state.generate.state === "blocked" ? state.generate.reason : null);
  const blocked = new Map<string, string[]>();
  function describeAction(label: string, action: Availability) {
    if (action.state === "blocked") {
      blocked.set(action.reason, [...(blocked.get(action.reason) ?? []), label]);
    }
  }
  describeAction("锻造", state.generate);
  describeAction("完整导出", state.exportWhole);
  if (adapter.kind === "stepped") describeAction("分件导出", adapter.state.exportSplit);
  if (adapter.kind === "storage-stepped") {
    describeAction("主体导出", adapter.state.exportBody);
    describeAction("全部零件导出", adapter.state.exportAll);
    describeAction("当前托盘导出", adapter.state.exportTray);
  }
  const blockedMessages = Array.from(blocked, ([reason, labels]) => `${labels.join("、")}：${reason}`);

  const reportResult = (result: DraftActionResult) => {
    if (result.status === "error") toast("error", result.message);
  };

  const perform = async (intent: StandardDraftActionIntent) => {
    reportResult(await adapter.perform(intent));
  };

  function showHoleSummary() {
    if (!magnetHoles || state.exportWhole.state === "blocked") return;
    try {
      setHoleSummary(summarizeMagnetHoles(magnetHoles));
    } catch (error) {
      toast("error", error instanceof Error ? error.message : "无法生成磁孔清单");
    }
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    step.cancel();
    await perform({ type: "import-params", file });
    event.target.value = "";
  };

  return (
    <div className="relative flex flex-col gap-2">
      {state.stale ? <div className="rounded-sm border border-[#5a4a2a] bg-[#2a2518]/95 px-3 py-1.5 text-[11px] text-[#d7b95d]">当前预览已过期{state.generate.state === "available" ? "，请重新锻造。" : "。"}</div> : null}
      {step.phase ? <div className="flex items-center justify-between gap-2 text-xs"><span role="status">STEP · {step.phase}</span><Button size="sm" variant="ghost" onClick={step.cancel}>取消 STEP 导出</Button></div> : null}
      {issue ? (
        <div
          className={`flex items-start gap-2 rounded-sm border px-3 py-1.5 text-[11px] ${
            issue.severity === "error"
              ? "border-[#633737] bg-[#281717]/95 text-[#e0a0a0]"
              : "border-[#7c5a1c] bg-[#2a2115]/95 text-[#f0d8b8]"
          }`}
        >
          <span role="status" aria-live="polite" className="min-w-0 flex-1">{issue.message}</span>
          <button
            type="button"
            onClick={() => sidebar?.navigate(issue.sectionId)}
            className="shrink-0 underline decoration-dotted underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/60"
          >
            查看参数
          </button>
        </div>
      ) : blockedMessages.length > 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-sm border border-[#633737] bg-[#281717]/95 px-3 py-1.5 text-[11px] text-[#e0a0a0]"
        >
          暂不可操作：{blockedMessages.join("；")}
        </div>
      ) : null}
      {state.hasUnsavedChanges ? <div className="absolute -top-1 right-0 size-2 rounded-full bg-[#e3c774] shadow-[0_0_8px_#e3c774]" title="有未保存修改"><span className="sr-only">有未保存修改</span></div> : null}
      <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleFileChange} />

      <div className="grid grid-cols-[1fr_0.82fr_2.75rem] gap-2">
        <Button
          title={generationTitle}
          onClick={() => void perform({ type: generating ? "cancel-generation" : "generate" })}
          disabled={state.generate.state === "blocked"}
          className="h-11 min-w-0 blood-red px-2 text-xs font-bold tracking-wider text-[#f0d8b8] border border-[#a02020] shadow-lg shadow-[#8b1a1a30] hover:brightness-125 disabled:opacity-50"
        >
          {generating ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
          {state.generate.state === "busy" ? state.generate.label : "开始锻造"}
        </Button>

        {adapter.kind === "stepped" || adapter.kind === "storage-stepped" || stepSnapshot ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button aria-busy={exporting} className="h-11 min-w-0 bg-[#2a3528] px-2 text-xs text-[#8cb880] border border-[#4a6741] hover:bg-[#354530]">{exportLabel}</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuLabel>导出模型</DropdownMenuLabel>
              <DropdownMenuItem disabled={isDisabled(state.exportWhole)} title={state.exportWhole.state === "blocked" ? state.exportWhole.reason : undefined} onSelect={() => void perform({ type: "export-whole" })}><Download className="size-4" />完整 STL</DropdownMenuItem>
              {adapter.kind === "stepped" ? <DropdownMenuItem disabled={isDisabled(adapter.state.exportSplit)} title={adapter.state.exportSplit.state === "blocked" ? adapter.state.exportSplit.reason : undefined} onSelect={() => void adapter.perform({ type: "export-split" }).then(reportResult)}><Download className="size-4" />分件 STL</DropdownMenuItem> : null}
              {adapter.kind === "storage-stepped" ? <>
                <DropdownMenuItem disabled={isDisabled(adapter.state.exportBody)} title={adapter.state.exportBody.state === "blocked" ? adapter.state.exportBody.reason : undefined} onSelect={() => void adapter.perform({ type: "export-body" }).then(reportResult)}><Download className="size-4" />主体 STL</DropdownMenuItem>
                <DropdownMenuItem disabled={isDisabled(adapter.state.exportTray)} title={adapter.state.exportTray.state === "blocked" ? adapter.state.exportTray.reason : undefined} onSelect={() => void adapter.perform({ type: "export-tray" }).then(reportResult)}><Download className="size-4" />当前托盘 STL</DropdownMenuItem>
                <DropdownMenuItem disabled={isDisabled(adapter.state.exportAll)} title={adapter.state.exportAll.state === "blocked" ? adapter.state.exportAll.reason : undefined} onSelect={() => void adapter.perform({ type: "export-all" }).then(reportResult)}><Download className="size-4" />全部零件（STL + JSON）</DropdownMenuItem>
              </> : null}
              {stepSnapshot ? <>
                <DropdownMenuItem disabled={Boolean(step.reason || step.phase)} onSelect={() => void step.run()}><Download className="size-4" />完整 STEP</DropdownMenuItem>
                {step.reason || step.sampled ? <DropdownMenuLabel className="max-w-56 whitespace-normal text-xs font-normal text-muted-foreground">{step.reason ?? "包含分段轮廓，部分侧壁由平面组成"}</DropdownMenuLabel> : null}
              </> : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button aria-busy={exporting} title={state.exportWhole.state === "blocked" ? state.exportWhole.reason : undefined} disabled={isDisabled(state.exportWhole)} onClick={() => void perform({ type: "export-whole" })} className="h-11 min-w-0 bg-[#2a3528] px-2 text-xs font-semibold tracking-wider text-[#8cb880] border border-[#4a6741] hover:bg-[#354530]">{exportLabel}</Button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button ref={moreActionsRef} variant="outline" size="icon" aria-label="更多操作" className="h-11 w-11 border-[#3d372e] bg-[#1c1a16] text-muted-foreground hover:text-primary"><Ellipsis className="size-5" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            <DropdownMenuLabel>项目与文件</DropdownMenuLabel>
            {adapter.kind === "automatic" ? <DropdownMenuCheckboxItem checked={adapter.state.preview.enabled} onCheckedChange={(enabled) => void adapter.perform({ type: "set-auto-preview", enabled }).then(reportResult)}>启用自动预览</DropdownMenuCheckboxItem> : null}
            <DropdownMenuItem onSelect={() => void perform({ type: "save-draft" })}><Save className="size-4" />{state.currentDraftId ? "更新草稿" : "保存草稿"}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void perform({ type: "open-drafts" })}><BookMarked className="size-4" />草稿列表</DropdownMenuItem>
            <DropdownMenuSeparator />
            {magnetHoles && (
              <DropdownMenuItem
                disabled={state.exportWhole.state === "blocked"}
                title={state.exportWhole.state === "blocked" ? state.exportWhole.reason : undefined}
                onSelect={showHoleSummary}
              >
                <ListChecks className="size-4" />磁孔清单
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void perform({ type: "export-params" })}><Share2 className="size-4" />导出参数</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}><Upload className="size-4" />导入参数</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { step.cancel(); void perform({ type: "reset" }); }} className="text-[#d06464] focus:bg-[#3a1919] focus:text-[#ef8585]"><RotateCcw className="size-4" />重置参数</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {holeSummary && (
        <MagnetHoleSummaryDialog
          summary={holeSummary}
          onClose={() => setHoleSummary(null)}
          returnFocus={() => moreActionsRef.current?.focus()}
        />
      )}
    </div>
  );
}
