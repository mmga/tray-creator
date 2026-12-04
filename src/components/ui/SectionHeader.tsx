"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useParameterAnchor, useParameterSidebar } from "@/components/ParameterSidebar";

interface SectionHeaderProps {
    icon: LucideIcon;
    title: string;
    /** 是否可折叠 */
    collapsible?: boolean;
    /** 默认是否展开（仅 collapsible=true 时生效） */
    defaultOpen?: boolean;
    /** 折叠时显示的摘要文本 */
    summary?: string;
    /** 参数目录中的稳定组 ID；提供后由目录接管开合与定位。 */
    sectionId?: string;
    /** 由外围卡片登记锚点时关闭标题自身登记，例如带功能开关的镂空卡片。 */
    registerAnchor?: boolean;
    /** 子内容（折叠区域） */
    children?: ReactNode;
}

/** 带金色装饰线的帝国风格分区标题，支持折叠 */
export function SectionHeader({
    icon: Icon,
    title,
    collapsible = false,
    defaultOpen = true,
    summary,
    sectionId,
    registerAnchor = true,
    children,
}: SectionHeaderProps) {
    const sidebar = useParameterSidebar();
    const [localOpen, setLocalOpen] = useState(() => {
        if (!collapsible) return true;
        return defaultOpen;
    });

    const canCollapse = collapsible;
    const controlled = Boolean(sidebar && sectionId);
    const isOpen = canCollapse
        ? controlled
            ? sidebar!.isOpen(sectionId!, defaultOpen)
            : localOpen
        : true;
    const anchorRef = useParameterAnchor(registerAnchor ? sectionId : undefined);
    const headingId = sectionId ? `parameter-section-${sectionId}-heading` : undefined;
    const contentId = sectionId ? `parameter-section-${sectionId}-content` : undefined;
    // 跳转时先提交最终展开布局，避免动画结束后再次抢占滚动。
    const isNavigating = sectionId ? sidebar?.isNavigationTarget(sectionId) : false;

    const handleToggle = () => {
        if (controlled) {
            sidebar!.toggle(sectionId!, defaultOpen);
            return;
        }
        setLocalOpen((previous) => !previous);
    };

    return (
        <div data-parameter-section={sectionId}>
            {/* 标题行 */}
            <div
                className="relative pb-3 mb-1"
            >
                {canCollapse ? (
                    <button
                        ref={anchorRef}
                        id={headingId}
                        type="button"
                        onClick={handleToggle}
                        aria-expanded={isOpen}
                        className="flex w-full select-none items-center gap-2.5 text-left active:opacity-80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/60"
                    >
                        <span className="flex items-center justify-center w-6 h-6 border border-primary/40 bg-[#1c1a16]">
                            <Icon aria-hidden="true" className="w-3.5 h-3.5 text-primary" />
                        </span>
                        <span className="text-xs font-bold text-primary/90 tracking-[0.2em] uppercase parchment-glow flex-1">
                            {title}
                        </span>
                        <ChevronDown
                            aria-hidden="true"
                            className={`w-4 h-4 text-primary/60 transition-transform duration-200 ${isOpen ? 'rotate-180' : 'rotate-0'}`}
                        />
                    </button>
                ) : (
                    <div className="flex items-center gap-2.5">
                        <div className="flex items-center justify-center w-6 h-6 border border-primary/40 bg-[#1c1a16]">
                            <Icon aria-hidden="true" className="w-3.5 h-3.5 text-primary" />
                        </div>
                        <h3
                            ref={anchorRef}
                            id={headingId}
                            tabIndex={sectionId ? -1 : undefined}
                            className="text-xs font-bold text-primary/90 tracking-[0.2em] uppercase parchment-glow flex-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/60"
                        >
                            {title}
                        </h3>
                    </div>
                )}
                {/* 折叠态摘要 */}
                {canCollapse && !isOpen && summary && (
                    <p className="text-[10px] text-muted-foreground/60 mt-1.5 ml-8.5 truncate">
                        {summary}
                    </p>
                )}
                {/* Gold underline */}
                <div className="absolute bottom-0 left-0 right-0 h-px gold-trim opacity-40" />
            </div>

            {/* 可折叠内容区 */}
            {children != null && (
                <div
                    id={contentId}
                    role={sectionId ? "group" : undefined}
                    aria-labelledby={sectionId ? headingId : undefined}
                    data-parameter-section-content={canCollapse ? "" : undefined}
                    aria-hidden={canCollapse && !isOpen ? "true" : undefined}
                    inert={canCollapse && !isOpen ? true : undefined}
                    className={`grid ${isNavigating ? 'transition-none' : 'transition-[grid-template-rows,opacity] duration-200 ease-in-out'} ${canCollapse && !isOpen ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'}`}
                >
                    <div className="min-h-0 overflow-hidden">{children}</div>
                </div>
            )}
        </div>
    );
}
