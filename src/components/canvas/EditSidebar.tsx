import type { ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";

export const EDIT_SIDEBAR_RAIL_WIDTH = 68;
export const actionBtnClass = "flex h-9 items-center justify-center gap-1 whitespace-nowrap rounded-sm border border-[#3a352c] bg-[#1a1813] px-1 @max-[12rem]/tools:px-0 text-xs text-[#d8d1c5] transition-colors hover:border-[#5d5547] hover:bg-[#252119] hover:text-white disabled:cursor-not-allowed disabled:opacity-35";

export interface EditSidebarTab {
  id: string;
  label: string;
  summary: string;
  icon: LucideIcon;
  content: ReactNode;
}

interface EditSidebarProps {
  tabs: EditSidebarTab[];
  activeTabId: string | null;
  onTabChange: (tabId: string | null) => void;
  selectionCount: number;
}

export default function EditSidebar({
  tabs,
  activeTabId,
  onTabChange,
  selectionCount,
}: EditSidebarProps) {
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#120f0c] text-foreground sm:flex-row">
      <nav aria-label="布局工具分类" className="flex h-14 w-full shrink-0 flex-row gap-2 border-b border-[#2e2a24] bg-[linear-gradient(180deg,rgba(97,75,43,0.16),rgba(18,15,12,0.96))] px-2 py-1.5 sm:h-auto sm:w-[68px] sm:flex-col sm:border-b-0 sm:border-r lg:py-3">
        <div className="flex min-h-0 flex-1 flex-row gap-2 sm:flex-col sm:overflow-y-auto">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === activeTabId;

            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onTabChange(isActive ? null : tab.id)}
                className={`group flex min-h-0 flex-1 flex-row items-center justify-center gap-2 rounded-sm border px-2 py-2 text-center transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:min-h-16 sm:max-h-[108px] sm:flex-col sm:gap-1 sm:py-1 lg:min-h-20 lg:gap-3 lg:py-3 ${isActive
                  ? "border-[#8e6f3a] bg-[#241b11] text-[#f3dfb6] shadow-[inset_0_0_0_1px_rgba(216,194,154,0.08)]"
                  : "border-[#3a3025] bg-[#15110d] text-[#ccbda4] hover:border-[#5a4b36] hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span
                  className="text-[11px] font-semibold uppercase tracking-[0.22em] sm:[writing-mode:vertical-rl]"
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
        {activeTab && (
          <button type="button" aria-label="收起布局工具" title="收起布局工具并显示参数面板"
            className="grid size-11 shrink-0 place-items-center self-center rounded-sm text-[#ccbda4] hover:bg-[#30291f] focus-visible:outline-primary lg:hidden"
            onClick={() => onTabChange(null)}>
            <X className="size-5" aria-hidden="true" />
          </button>
        )}
      </nav>

      {activeTab && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="hidden border-b border-[#30291f] bg-[linear-gradient(180deg,rgba(97,75,43,0.18),rgba(18,15,12,0.95))] px-4 py-3 lg:block">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#d8c29a]">
                  {activeTab.label}
                </div>
                <div className="mt-1 text-xs text-[#b9ad97]">{activeTab.summary}</div>
              </div>
              <div className="shrink-0 rounded-sm border border-[#4b4032] bg-[#1a1611] px-2 py-1 text-[11px] font-mono text-[#ccbda4]">
                {selectionCount > 0 ? `已选 ${selectionCount}` : "未选择"}
              </div>
            </div>
          </div>

          <div className="@container/tools min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 lg:p-4">
            {activeTab.content}
          </div>
        </div>
      )}
    </div>
  );
}
