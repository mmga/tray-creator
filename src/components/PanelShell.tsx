"use client";

import { useRef, type ReactNode } from "react";
import { ParameterDirectory, ParameterSidebarProvider } from "@/components/ParameterSidebar";
import type { ParameterIssueLink, ParameterSectionEntry } from "@/types/parameter-sidebar";

export interface PanelShellSidebar {
  /** 参数目录的存储边界，同时用于区分同 ID 的跨模式偏好。 */
  mode: string;
  sections: readonly ParameterSectionEntry[];
  issue?: ParameterIssueLink | null;
  /** 会话替换信号；变化时清理临时展开与待定位目标。 */
  sessionKey?: number | string;
}

interface PanelShellProps {
  summary: ReactNode;
  /** 桌面固定显示，窄屏随参数滚动的附加读数。 */
  summaryDetails?: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  /** 可选参数目录；未接入的面板继续使用原有三个区域。 */
  sidebar?: PanelShellSidebar;
}

/** 左侧工作区统一骨架：结果固定、参数滚动、主操作固定。 */
export function PanelShell({ summary, summaryDetails, children, actions, sidebar }: PanelShellProps) {
  const scrollRegionRef = useRef<HTMLDivElement>(null);
  const layout = (
    <div data-testid="panel-shell" className="grid h-full min-h-0 grid-cols-1 grid-rows-[fit-content(45%)_minmax(0,1fr)_auto] bg-[#0e0d0b]">
      <div data-testid="panel-summary" className="relative z-20 min-h-0 overflow-y-auto overscroll-contain border-b border-[#2e2a24] px-4 pt-3 pb-2 shadow-lg shadow-black/20">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{summary}</div>
          {sidebar ? <ParameterDirectory sections={sidebar.sections} /> : null}
        </div>
        {summaryDetails && <div className="mt-2 hidden md:block">{summaryDetails}</div>}
      </div>
      <div ref={scrollRegionRef} data-testid="panel-scroll-region" className="min-h-0 overflow-y-auto overscroll-contain px-4 py-3 [scrollbar-gutter:stable]">
        {summaryDetails && <div className="mb-3 md:hidden">{summaryDetails}</div>}
        {children}
      </div>
      <div data-testid="panel-action-bar" className="relative z-20 border-t border-[#3d372e] bg-[#11100d]/98 px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-10px_24px_rgba(0,0,0,0.35)] backdrop-blur-sm">
        {actions}
      </div>
    </div>
  );

  if (!sidebar) return layout;

  return (
    <ParameterSidebarProvider
      mode={sidebar.mode}
      sections={sidebar.sections}
      issue={sidebar.issue}
      sessionKey={sidebar.sessionKey}
      scrollRegionRef={scrollRegionRef}
    >
      {layout}
    </ParameterSidebarProvider>
  );
}
