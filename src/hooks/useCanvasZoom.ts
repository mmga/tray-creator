"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CanvasPoint } from "@/lib/canvas-types";

interface UseCanvasZoomOptions {
  svgRef: React.RefObject<SVGSVGElement | null>;
  baseW: number;
  baseH: number;
  trayWidth: number;
  trayDepth: number;
}

interface View {
  zoom: number;
  pan: CanvasPoint;
}

const initialView = { zoom: 1, pan: { x: 0, y: 0 } };
const clampZoom = (zoom: number) => Math.min(5, Math.max(0.5, zoom));

// 两个画布都按 xMidYMid meet 适配，偏移统一换算为 100% 缩放时的毫米数。
function offsetFromCenter(svg: SVGSVGElement, baseW: number, baseH: number, x: number, y: number) {
  const rect = svg.getBoundingClientRect();
  const scale = Math.min(rect.width / baseW, rect.height / baseH);
  if (!(scale > 0)) return { x: 0, y: 0 };
  return { x: (x - rect.left - rect.width / 2) / scale, y: (y - rect.top - rect.height / 2) / scale };
}

function anchoredView(view: View, zoom: number, from: CanvasPoint, to: CanvasPoint) {
  return {
    zoom,
    pan: {
      x: view.pan.x + (to.x / zoom - from.x / view.zoom),
      y: view.pan.y + (to.y / zoom - from.y / view.zoom),
    },
  };
}

export function useCanvasZoom({ svgRef, baseW, baseH, trayWidth, trayDepth }: UseCanvasZoomOptions) {
  const [view, setView] = useState(initialView);
  const { zoom, pan } = view;
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0 });
  const pinchRef = useRef<{ view: View; distance: number; center: CanvasPoint } | null>(null);

  const viewW = baseW / zoom;
  const viewH = baseH / zoom;
  const minX = trayWidth / 2 - viewW / 2 - pan.x;
  const minY = trayDepth / 2 - viewH / 2 - pan.y;
  const viewBox = `${minX} ${minY} ${viewW} ${viewH}`;

  const setPan = (next: React.SetStateAction<CanvasPoint>) => {
    setView((prev) => ({ ...prev, pan: typeof next === "function" ? next(prev.pan) : next }));
  };

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    if (event.deltaY || event.ctrlKey || event.metaKey) event.preventDefault();
    if (!event.deltaY || !svgRef.current || pinchRef.current) return;
    const offset = offsetFromCenter(svgRef.current, baseW, baseH, event.clientX, event.clientY);
    const change = event.deltaY < 0 ? 0.1 : -0.1;
    setView((prev) => anchoredView(prev, clampZoom(prev.zoom + change), offset, offset));
  });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    // React 的滚轮监听是被动的。画布缩放时需阻止外层滚动和浏览器缩放。
    const wheel = (event: WheelEvent) => handleWheel(event);
    // 快速划动结束后，浏览器的惯性手势可能吞掉下一次点按。仅接管画布内的滑动。
    const touchMove = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    svg.addEventListener("wheel", wheel, { passive: false });
    svg.addEventListener("touchmove", touchMove, { passive: false });
    return () => {
      svg.removeEventListener("wheel", wheel);
      svg.removeEventListener("touchmove", touchMove);
    };
  }, [svgRef]);

  const touchPair = (event: React.TouchEvent<SVGSVGElement>) => {
    const [a, b] = [event.touches[0], event.touches[1]];
    return {
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      center: offsetFromCenter(event.currentTarget, baseW, baseH,
        (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
    };
  };

  const handleTouchStart = (event: React.TouchEvent<SVGSVGElement>) => {
    if (event.touches.length === 2) pinchRef.current = { view, ...touchPair(event) };
  };

  const handleTouchMove = (event: React.TouchEvent<SVGSVGElement>) => {
    const pinch = pinchRef.current;
    if (!pinch || event.touches.length !== 2) return;
    const { distance, center } = touchPair(event);
    if (!pinch.distance) {
      pinchRef.current = { view, distance, center };
      return;
    }
    const nextZoom = clampZoom(pinch.view.zoom * distance / pinch.distance);
    setView(anchoredView(pinch.view, nextZoom, pinch.center, center));
  };

  const handleTouchEnd = (event: React.TouchEvent<SVGSVGElement>) => {
    // 剩下一指时仍屏蔽取点和拖动，直到本轮触摸全部抬起。
    if (event.touches.length === 0) pinchRef.current = null;
    else if (event.touches.length === 2) handleTouchStart(event);
  };

  const adjustZoom = (amount: number) => {
    setView((prev) => ({ ...prev, zoom: clampZoom(prev.zoom + amount) }));
  };

  const focusBounds = ({ minX, maxX, minY, maxY }: {
    minX: number; maxX: number; minY: number; maxY: number;
  }) => {
    // 在选区周围留出操作空间，托盘的 Y 轴与 SVG 相反。
    const fit = Math.min(baseW / (maxX - minX + 24), baseH / (maxY - minY + 24));
    setView({
      zoom: clampZoom(fit),
      pan: { x: (trayWidth - minX - maxX) / 2, y: (minY + maxY - trayDepth) / 2 },
    });
  };

  return {
    zoom, pan, setPan, viewBox, viewW, viewH, minX, minY,
    isSpacePressed, setIsSpacePressed, isPanning, setIsPanning, panStartRef,
    isPinching: () => pinchRef.current !== null,
    handleTouchStart, handleTouchMove, handleTouchEnd,
    adjustZoom, focusBounds, resetZoom: () => setView(initialView),
  };
}
