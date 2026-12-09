"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type ReactNode,
} from "react";
import { ListTree } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  EMPTY_PARAMETER_SIDEBAR_PREFERENCES,
  commitParameterSidebarPreference,
  getParameterSidebarPreferencesSnapshot,
  subscribeParameterSidebarPreferences,
  type ParameterSidebarPreferences,
} from "@/lib/parameter-sidebar-prefs";
import type {
  ParameterIssueLink,
  ParameterSectionEntry,
} from "@/types/parameter-sidebar";

interface ParameterSidebarContextValue {
  issue: ParameterIssueLink | null;
  isNavigationTarget: (id: string) => boolean;
  isOpen: (id: string, defaultOpen: boolean) => boolean;
  toggle: (id: string, defaultOpen: boolean) => void;
  expandForVisit: (id: string) => void;
  navigate: (id: string) => void;
  focusSection: (id: string, fallbackId?: string) => boolean;
  registerAnchor: (id: string, node: HTMLElement | null) => void;
}

const ParameterSidebarContext = createContext<ParameterSidebarContextValue | null>(null);

/** 读取当前面板的目录上下文；未接入目录的面板返回 null。 */
export function useParameterSidebar() {
  return useContext(ParameterSidebarContext);
}

interface ParameterSidebarProviderProps {
  mode: string;
  sections: readonly ParameterSectionEntry[];
  issue?: ParameterIssueLink | null;
  /** 会话替换（导入、载入草稿、重置）时递增，用于清理临时展开与待定位目标。 */
  sessionKey?: number | string;
  scrollRegionRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

export function ParameterSidebarProvider({
  mode,
  sections,
  issue = null,
  sessionKey,
  scrollRegionRef,
  children,
}: ParameterSidebarProviderProps) {
  const collapsibleKey = sections
    .filter((entry) => entry.collapsible)
    .map((entry) => entry.id)
    .sort()
    .join("|");
  // 服务端与首次水合用默认值，水合后用本模式的手动偏好。
  const preferences = useSyncExternalStore(
    subscribeParameterSidebarPreferences,
    () => getParameterSidebarPreferencesSnapshot(mode, collapsibleKey),
    () => EMPTY_PARAMETER_SIDEBAR_PREFERENCES,
  );
  const [overrideState, setOverrideState] = useState<{
    session: number | string | undefined;
    values: ParameterSidebarPreferences;
  }>({ session: undefined, values: EMPTY_PARAMETER_SIDEBAR_PREFERENCES });
  const [request, setRequest] = useState<{
    id: string;
    fallbackId?: string;
    session: number | string | undefined;
  } | null>(null);
  const anchors = useRef(new Map<string, HTMLElement>());
  // 临时展开和待定位目标跟随面板会话；会话替换后自然失效，不写回偏好。
  const overrides = overrideState.session === sessionKey
    ? overrideState.values
    : EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
  const activeRequest = request?.session === sessionKey ? request : null;

  const updateOverrides = useCallback(
    (mutate: (values: ParameterSidebarPreferences) => ParameterSidebarPreferences) => {
      setOverrideState((current) => {
        const values = current.session === sessionKey
          ? current.values
          : EMPTY_PARAMETER_SIDEBAR_PREFERENCES;
        const next = mutate(values);
        return next === values ? current : { session: sessionKey, values: next };
      });
    },
    [sessionKey],
  );

  const isOpen = useCallback(
    (id: string, defaultOpen: boolean) =>
      overrides[id] ?? preferences[id] ?? defaultOpen,
    [overrides, preferences],
  );

  const toggle = useCallback(
    (id: string, defaultOpen: boolean) => {
      const next = !(overrides[id] ?? preferences[id] ?? defaultOpen);
      setRequest(null);
      updateOverrides((values) => {
        const copy = { ...values };
        delete copy[id];
        return copy;
      });
      commitParameterSidebarPreference(mode, id, next);
    },
    [mode, overrides, preferences, updateOverrides],
  );

  const expandForVisit = useCallback((id: string) => {
    setRequest(null);
    updateOverrides((values) => ({ ...values, [id]: true }));
  }, [updateOverrides]);

  const registerAnchor = useCallback((id: string, node: HTMLElement | null) => {
    if (node) anchors.current.set(id, node);
    else anchors.current.delete(id);
  }, []);

  const getAnchor = useCallback((id: string, fallbackId?: string) => {
    return anchors.current.get(id) ?? (fallbackId ? anchors.current.get(fallbackId) : undefined);
  }, []);

  // 菜单关闭时只处理焦点，滚动由导航提交负责。
  const focusSection = useCallback(
    (id: string, fallbackId?: string) => {
      const node = getAnchor(id, fallbackId);
      node?.focus({ preventScroll: true });
      return node === document.activeElement;
    },
    [getAnchor],
  );

  const navigate = useCallback(
    (id: string) => {
      const entry = sections.find((candidate) => candidate.id === id);
      updateOverrides((values) => {
        const next = { ...values };
        if (entry?.parentSectionId) next[entry.parentSectionId] = true;
        next[id] = true;
        return next;
      });
      setRequest({
        id,
        fallbackId: entry?.parentSectionId,
        session: sessionKey,
      });
    },
    [sections, sessionKey, updateOverrides],
  );

  useLayoutEffect(() => {
    if (!activeRequest) return;
    const node = getAnchor(activeRequest.id, activeRequest.fallbackId);
    const region = scrollRegionRef.current;
    if (node && region) {
      const offset = node.getBoundingClientRect().top - region.getBoundingClientRect().top;
      region.scrollTop = Math.max(0, region.scrollTop + offset - 8);
      node.focus({ preventScroll: true });
    }
  }, [activeRequest, getAnchor, scrollRegionRef]);

  return (
    <ParameterSidebarContext.Provider
      value={{
        issue,
        isNavigationTarget: (id) => activeRequest?.id === id || activeRequest?.fallbackId === id,
        isOpen, toggle, expandForVisit, navigate, focusSection, registerAnchor,
      }}
    >
      {children}
    </ParameterSidebarContext.Provider>
  );
}

/** 把任意控件登记为目录条目在本次访问中的定位锚点。 */
export function useParameterAnchor(sectionId: string | undefined) {
  const sidebar = useParameterSidebar();
  return useCallback(
    (node: HTMLElement | null) => {
      if (sectionId && sidebar) sidebar.registerAnchor(sectionId, node);
    },
    [sectionId, sidebar],
  );
}

/**
 * 面板根组件位于 Provider 之上时，用它把 Provider 之外的既有控件登记为锚点。
 * targetKey 变化（例如切换当前组）时重新登记新节点。
 */
export function ParameterAnchor({
  id,
  target,
  targetKey,
}: {
  id: string;
  target: RefObject<HTMLElement | null>;
  targetKey?: string | null;
}) {
  const sidebar = useParameterSidebar();
  const registerAnchor = sidebar?.registerAnchor;
  const registered = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!registerAnchor) return;
    const register = () => {
      const node = target.current;
      if (!node || registered.current === node) return;
      if (registered.current) registerAnchor(id, null);
      registerAnchor(id, node);
      registered.current = node;
    };
    register();
    // 后面的兄弟控件可能在本组件的布局副作用之后才挂上 ref，补登记一次。
    const retry = window.setTimeout(register, 0);
    return () => {
      window.clearTimeout(retry);
      if (registered.current) {
        registerAnchor(id, null);
        registered.current = null;
      }
    };
  }, [id, registerAnchor, target, targetKey]);
  return null;
}

const STATUS_LABELS = {
  enabled: "已启用",
  disabled: "关闭",
  dormant: "休眠",
  warning: "警告",
  error: "错误",
} as const;

function statusClassName(status: NonNullable<ParameterSectionEntry["status"]>) {
  switch (status) {
    case "enabled":
      return "text-[#8cb880]";
    case "dormant":
      return "text-muted-foreground";
    case "disabled":
      return "text-muted-foreground";
    case "warning":
      return "text-[#d6a84f]";
    case "error":
      return "text-[#d75b5b]";
  }
}

/** 结果摘要区的固定目录入口：单列列出当前面板的组，选择后定位。 */
export function ParameterDirectory({ sections }: { sections: readonly ParameterSectionEntry[] }) {
  const sidebar = useParameterSidebar();
  const [open, setOpen] = useState(false);
  const pendingSelection = useRef<{ id: string; fallbackId?: string } | null>(null);
  if (!sidebar) return null;

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) pendingSelection.current = null;
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 shrink-0 gap-1.5 border-[#2e2a24] bg-[#1c1a16] px-2 text-[11px] text-muted-foreground hover:text-primary"
        >
          <ListTree className="size-3.5" aria-hidden="true" />
          参数目录
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto!"
        onCloseAutoFocus={(event) => {
          // 选中条目时由目录接管焦点，避免先到目标又回到触发器。
          const target = pendingSelection.current;
          if (!target) return;
          pendingSelection.current = null;
          if (sidebar.focusSection(target.id, target.fallbackId)) event.preventDefault();
        }}
      >
        <DropdownMenuLabel>参数目录</DropdownMenuLabel>
        {sections.map((entry) => {
          const status = entry.status ? STATUS_LABELS[entry.status] : null;
          return (
            <DropdownMenuItem
              key={entry.id}
              aria-label={[entry.label, entry.summary, status === entry.summary ? null : status].filter(Boolean).join(" · ")}
              onSelect={() => {
                pendingSelection.current = {
                  id: entry.id,
                  fallbackId: entry.parentSectionId,
                };
                sidebar.navigate(entry.id);
              }}
              className="flex-col items-stretch gap-0.5"
            >
              <span className="flex w-full items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs text-foreground/90">
                  {entry.label}
                </span>
                {status ? (
                  <span className={`shrink-0 text-[10px] ${statusClassName(entry.status!)}`}>
                    {status}
                  </span>
                ) : null}
              </span>
              {entry.summary ? (
                <span className="w-full truncate text-[10px] text-muted-foreground">
                  {entry.summary}
                </span>
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
