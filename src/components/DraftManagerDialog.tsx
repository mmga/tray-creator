"use client";

import { useState, type ReactNode } from "react";
import {
  BookMarked,
  Check,
  Clock,
  Download,
  FolderOpen,
  Pencil,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { AppMode } from "@/types/custom-tray";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DraftBackupControls } from "@/components/DraftBackupControls";
import { Input } from "@/components/ui/input";
import { formatDraftTime, MAX_DRAFTS_PER_MODE } from "@/lib/local-drafts";

const MODE_DIALOG_TITLE: Record<AppMode, string> = {
  grid: "网格模式草稿",
  custom: "自定义模式草稿",
  "base-converter": "底盘生成草稿",
  stepped: "阶梯模式草稿",
  "storage-stepped": "阶梯收纳展示台草稿",
};

export interface DraftManagerItem {
  id: string;
  title: string;
  updatedAt: string;
}

export interface DraftManagerDialogProps<TItem extends DraftManagerItem> {
  mode: AppMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drafts: TItem[];
  currentDraftId: string | null;
  hasUnsavedChanges: boolean;
  draftNameInput: string;
  onDraftNameInputChange: (value: string) => void;
  onSaveAsNew: () => void;
  onSaveCurrent: () => void;
  onDraftsRestored: () => void;
  onLoad: (id: string) => void;
  onRename: (item: TItem, newTitle: string) => void;
  onDelete: (item: TItem) => void;
  onExport: (id: string) => void;
  renderSummary: (item: TItem) => ReactNode;
}

interface DraftItemRowProps<TItem extends DraftManagerItem> {
  item: TItem;
  isCurrent: boolean;
  onLoad: () => void;
  onRename: (newTitle: string) => void;
  onDelete: () => void;
  onExport: () => void;
  renderSummary: (item: TItem) => ReactNode;
}

function DraftItemRow<TItem extends DraftManagerItem>({
  item,
  isCurrent,
  onLoad,
  onRename,
  onDelete,
  onExport,
  renderSummary,
}: DraftItemRowProps<TItem>) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [pendingTitle, setPendingTitle] = useState(item.title);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const commitRename = () => {
    if (pendingTitle.trim()) {
      onRename(pendingTitle.trim());
    }
    setEditingTitle(false);
  };

  const cancelRename = () => {
    setPendingTitle(item.title);
    setEditingTitle(false);
  };

  const startRename = () => {
    setPendingTitle(item.title);
    setConfirmDelete(false);
    setEditingTitle(true);
  };

  return (
    <div
      className={`rounded border transition-colors ${
        isCurrent
          ? "border-[#5a4a2a] bg-[#1e1a10]"
          : "border-[#2e2a24] bg-[#16140e] hover:border-[#3d372e]"
      }`}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
        {editingTitle ? (
          <>
            <Input
              aria-label={`重命名草稿：${item.title}`}
              value={pendingTitle}
              onChange={(event) => setPendingTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") commitRename();
                if (event.key === "Escape") cancelRename();
              }}
              autoFocus
              className="h-6 flex-1 bg-[#1c1a16] px-2 text-xs border-[#5a4a2a]"
            />
            <button
              type="button"
              onClick={commitRename}
              aria-label={`确认重命名草稿：${item.title}`}
              className="text-[#8cb880] transition-colors hover:text-[#a8d49a]"
              title="确认"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={cancelRename}
              aria-label={`取消重命名草稿：${item.title}`}
              className="text-muted-foreground transition-colors hover:text-foreground"
              title="取消"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <>
            <span title={item.title} className="flex-1 truncate text-xs font-medium text-foreground">
              {item.title}
            </span>
            {isCurrent ? (
              <span className="shrink-0 rounded border border-[#5a4a2a] bg-[#2a2518] px-1.5 py-0.5 text-[11px] text-[#c8a84e]">
                当前
              </span>
            ) : null}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <Clock className="h-3 w-3" />
          {formatDraftTime(item.updatedAt)}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {renderSummary(item)}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 border-t border-[#2a2518] px-2 py-1.5">
        {confirmDelete ? (
          <div className="flex flex-1 items-center gap-2">
            <span className="text-[11px] text-red-400">确认删除？</span>
            <button
              type="button"
              onClick={() => {
                onDelete();
                setConfirmDelete(false);
              }}
              aria-label={`确认删除草稿：${item.title}`}
              className="rounded border border-red-800 min-h-8 px-1.5 py-1 text-[11px] sm:px-2 text-red-400 transition-colors hover:text-red-300"
            >
              删除
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              aria-label={`取消删除草稿：${item.title}`}
              className="rounded border border-[#2e2a24] min-h-8 px-1.5 py-1 text-[11px] sm:px-2 text-muted-foreground transition-colors hover:text-foreground"
            >
              取消
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onLoad}
              aria-label={`加载草稿：${item.title}`}
              className="flex items-center gap-1 rounded border border-[#4a6741] min-h-8 px-1.5 py-1 text-[11px] sm:px-2 text-[#8cb880] transition-colors hover:border-[#5a7a51] hover:text-[#a8d49a]"
            >
              <FolderOpen className="h-3 w-3" />
              加载
            </button>
            <button
              type="button"
              onClick={startRename}
              aria-label={`重命名草稿：${item.title}`}
              className="flex items-center gap-1 rounded border border-[#2e2a24] min-h-8 px-1.5 py-1 text-[11px] sm:px-2 text-muted-foreground transition-colors hover:border-[#3d372e] hover:text-foreground"
            >
              <Pencil className="h-3 w-3" />
              重命名
            </button>
            <button
              type="button"
              onClick={onExport}
              aria-label={`导出草稿：${item.title}`}
              className="flex items-center gap-1 rounded border border-[#2e2a24] min-h-8 px-1.5 py-1 text-[11px] sm:px-2 text-muted-foreground transition-colors hover:border-[#3d372e] hover:text-foreground"
            >
              <Download className="h-3 w-3" />
              导出
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`删除草稿：${item.title}`}
              className="ml-auto flex items-center gap-1 rounded border border-transparent min-h-8 px-1.5 py-1 text-[11px] sm:px-2 text-muted-foreground transition-colors hover:border-red-900 hover:text-red-400"
            >
              <Trash2 className="h-3 w-3" />
              删除
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function DraftManagerDialog<TItem extends DraftManagerItem>({
  mode,
  open,
  onOpenChange,
  drafts,
  currentDraftId,
  hasUnsavedChanges,
  draftNameInput,
  onDraftNameInputChange,
  onSaveAsNew,
  onSaveCurrent,
  onDraftsRestored,
  onLoad,
  onRename,
  onDelete,
  onExport,
  renderSummary,
}: DraftManagerDialogProps<TItem>) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matches = query ? drafts.filter(draft => draft.title.toLowerCase().includes(query)) : drafts;
  const currentDraft = drafts.find((draft) => draft.id === currentDraftId) ?? null;
  const isAtLimit = drafts.length >= MAX_DRAFTS_PER_MODE;
  const isNearLimit = !isAtLimit && drafts.length >= MAX_DRAFTS_PER_MODE - 5;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg [--muted-foreground:#b8ac98]">
        <DialogHeader className="px-4 sm:px-6">
          <DialogTitle className="flex items-center gap-2">
            <BookMarked className="h-4 w-4 text-[#c8a84e]" />
            {MODE_DIALOG_TITLE[mode]}
          </DialogTitle>
          <DialogDescription className="leading-relaxed">
            草稿保存在当前浏览器。备份包含本模式全部已保存草稿。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-4 pb-5 pt-4 sm:px-6">
          <div className="space-y-2.5 rounded border border-[#2e2a24] bg-[#16140e] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              保存当前配置
            </div>

            {currentDraft ? (
              <div className="flex flex-wrap items-center gap-2 rounded bg-[#2a2518]/60 px-2 py-1.5 text-xs text-[#c8a84e]/80">
                <BookMarked className="h-3 w-3 shrink-0" />
                <span title={currentDraft.title} className="min-w-16 flex-1 truncate">{currentDraft.title}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {formatDraftTime(currentDraft.updatedAt)}
                </span>
                {hasUnsavedChanges ? (
                  <span className="shrink-0 rounded border border-[#5a4a2a] bg-[#1f1a12] px-1.5 py-0.5 text-[11px] text-[#e3c774]">
                    有未保存修改
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="flex gap-2">
              <Input
                aria-label="新草稿名称"
                value={draftNameInput}
                onChange={(event) => onDraftNameInputChange(event.target.value)}
                placeholder="草稿名称（留空自动生成）"
                disabled={isAtLimit}
                className="h-8 flex-1 border-[#3d372e] bg-[#1c1a16] text-xs placeholder:text-muted-foreground/80"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) onSaveAsNew();
                }}
              />
              <Button
                size="sm"
                onClick={onSaveAsNew}
                disabled={isAtLimit}
                className="h-8 shrink-0 border border-[#4a6741] bg-[#2a3528] text-xs text-[#8cb880] shadow-none hover:bg-[#354530] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Save className="mr-1 h-3 w-3" />
                另存新草稿
              </Button>
            </div>

            {currentDraft ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onSaveCurrent}
                className="h-8 w-full border-[#5a4a2a] text-xs text-[#c8a84e] hover:border-[#7a6a3a] hover:bg-[#2a2518]"
              >
                <Save className="mr-1 h-3 w-3" />
                <span className="truncate">覆盖「{currentDraft.title}」</span>
              </Button>
            ) : null}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                已保存草稿
              </div>
              <div
                className={`text-[11px] font-mono ${
                  isAtLimit
                    ? "text-red-400"
                    : isNearLimit
                      ? "text-[#c8a84e]"
                      : "text-muted-foreground"
                }`}
              >
                {drafts.length} / {MAX_DRAFTS_PER_MODE}
              </div>
            </div>

            <DraftBackupControls key={mode} mode={mode} count={drafts.length} onRestored={() => {
              setSearch("");
              onDraftsRestored();
            }} />
            {drafts.length > 0 && (
              <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                <Input type="search" aria-label="搜索草稿" placeholder="按名称搜索" value={search}
                  onChange={event => setSearch(event.target.value)}
                  className="h-9 border-[#3d372e] bg-[#1c1a16] pl-8 text-xs" />
              </div>
            )}

            {isAtLimit ? (
              <div className="rounded border border-red-900/50 bg-red-950/30 px-2.5 py-1.5 text-[11px] text-red-400">
                草稿数量已达上限，请在列表中删除不需要的草稿
              </div>
            ) : null}
            {isNearLimit ? (
              <div className="rounded border border-[#5a4a2a]/50 bg-[#2a2518]/60 px-2.5 py-1.5 text-[11px] text-[#c8a84e]">
                草稿数量即将达到上限，建议清理旧草稿
              </div>
            ) : null}

            {drafts.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                <BookMarked className="h-8 w-8" />
                <p className="text-xs">暂无已保存草稿</p>
                <p className="text-[11px]">输入名称后点击「另存新草稿」开始保存</p>
              </div>
            ) : !matches.length ? (
              <p role="status" className="py-5 text-center text-xs text-muted-foreground">没有匹配的草稿</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {matches.map((item) => (
                  <DraftItemRow
                    key={`${item.id}:${item.updatedAt}`}
                    item={item}
                    isCurrent={item.id === currentDraftId}
                    onLoad={() => onLoad(item.id)}
                    onRename={(newTitle) => onRename(item, newTitle)}
                    onDelete={() => onDelete(item)}
                    onExport={() => onExport(item.id)}
                    renderSummary={renderSummary}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
