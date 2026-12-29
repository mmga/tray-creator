"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type * as THREE from "three";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import { useToast } from "@/hooks/useToast";
import { useRequestSequence } from "@/hooks/useRequestSequence";

export interface PreviewLifecycleResult<G = Geom3> {
  geometry: G;
  threeGeometry: THREE.BufferGeometry;
  volume: number;
  /** 盒体预览时的盒体/盖子分项体积（普通托盘不返回）。 */
  bodyVolume?: number;
  lidVolume?: number;
}

interface UsePreviewLifecycleOptions<P, S, E, G> {
  getParams: () => P;
  captureSnapshot: (params: P) => S;
  /** 校验通过后、任何异步生成前调用；返回值必须与 Snapshot 配对且不再引用可变状态。 */
  captureExportContext: (snapshot: S) => E;
  fingerprintSnapshot: (snapshot: S) => string;
  generatePreview: (snapshot: S, signal: AbortSignal) => Promise<PreviewLifecycleResult<G> | null>;
  exportModel: (snapshot: S, geometry: G, context: E) => Promise<string | void>;
  validateSnapshot?: (snapshot: S) => string | null;
  onInvalidate?: () => void;
}

interface PreviewRequest {
  seq: number;
  fingerprint: string;
  forExport: boolean;
  controller: AbortController;
}

interface UsePreviewLifecycleReturn {
  threeGeometry: THREE.BufferGeometry | null;
  volume: number;
  bodyVolume?: number;
  lidVolume?: number;
  isGenerating: boolean;
  isPreviewStale: boolean;
  invalidatePreview: () => void;
  handleGenerate: () => Promise<void>;
  cancelGeneration: () => void;
  handleExportSTL: () => Promise<void>;
}

export function usePreviewLifecycle<P, S, E, G = Geom3>({
  getParams,
  captureSnapshot,
  captureExportContext,
  fingerprintSnapshot,
  generatePreview,
  exportModel,
  validateSnapshot,
  onInvalidate,
}: UsePreviewLifecycleOptions<P, S, E, G>): UsePreviewLifecycleReturn {
  const { toast } = useToast();
  const [threeGeometry, setThreeGeometry] =
    useState<THREE.BufferGeometry | null>(null);
  const [volume, setVolume] = useState(0);
  const [bodyVolume, setBodyVolume] = useState<number | undefined>(undefined);
  const [lidVolume, setLidVolume] = useState<number | undefined>(undefined);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isPreviewStale, setIsPreviewStale] = useState(false);
  const geometryRef = useRef<G | null>(null);
  const threeGeometryRef = useRef<THREE.BufferGeometry | null>(null);
  const geometryFingerprintRef = useRef<string | null>(null);
  const pendingRef = useRef<{
    request: PreviewRequest;
    geometry: Promise<G | null>;
  } | null>(null);
  const { nextSeq, isStale } = useRequestSequence();

  const retirePreview = useCallback(() => {
    const previous = pendingRef.current?.request;
    pendingRef.current = null;
    // 已有导出在等同一份几何时，编辑只废弃显示结果，继续保留点击时的快照。
    if (previous && !previous.forExport) previous.controller.abort();
    return nextSeq();
  }, [nextSeq]);

  useEffect(
    () => () => {
      retirePreview();
      threeGeometryRef.current?.dispose();
      threeGeometryRef.current = null;
    },
    [retirePreview],
  );

  const cancelGeneration = useCallback(() => {
    const request = pendingRef.current?.request;
    if (!request) return;
    if (request.forExport) {
      request.controller.abort();
      toast("info", "已取消锻造和等待本次建模的 STL 导出");
    }
    retirePreview();
    setIsGenerating(false);
  }, [retirePreview, toast]);

  const invalidatePreview = useCallback(() => {
    retirePreview();
    geometryRef.current = null;
    geometryFingerprintRef.current = null;
    setVolume(0);
    setBodyVolume(undefined);
    setLidVolume(undefined);
    setIsGenerating(false);
    setIsPreviewStale(true);
    onInvalidate?.();
  }, [retirePreview, onInvalidate]);

  const captureValidatedSnapshot = useCallback(() => {
    const snapshot = captureSnapshot(getParams());
    const blockingReason = validateSnapshot?.(snapshot);
    if (blockingReason) {
      toast("error", blockingReason);
      return null;
    }
    return { snapshot, fingerprint: fingerprintSnapshot(snapshot) };
  }, [captureSnapshot, fingerprintSnapshot, getParams, toast, validateSnapshot]);

  const generateCurrentPreview = useCallback(async (
    snapshot: S,
    request: PreviewRequest,
  ): Promise<G | null> => {
    try {
      const result = await generatePreview(snapshot, request.controller.signal);
      if (!result) {
        return null;
      }

      if (isStale(request.seq)) {
        result.threeGeometry.dispose();
        return request.controller.signal.aborted ? null : result.geometry;
      }

      geometryRef.current = result.geometry;
      geometryFingerprintRef.current = request.fingerprint;
      setVolume(result.volume);
      setBodyVolume(result.bodyVolume);
      setLidVolume(result.lidVolume);
      threeGeometryRef.current?.dispose();
      threeGeometryRef.current = result.threeGeometry;
      setThreeGeometry(result.threeGeometry);
      setIsPreviewStale(false);
      return result.geometry;
    } catch (err) {
      if (request.controller.signal.aborted) return null;
      console.error("生成失败:", err);
      toast(
        "error",
        `模型生成失败：${err instanceof Error ? err.message : "未知错误"}`,
      );
      return null;
    }
  }, [generatePreview, isStale, toast]);

  const getGeometry = useCallback(async (snapshot: S, fingerprint: string, forExport: boolean) => {
    if (forExport) {
      if (geometryRef.current && geometryFingerprintRef.current === fingerprint) {
        return geometryRef.current;
      }
      const pending = pendingRef.current;
      if (pending?.request.fingerprint === fingerprint) {
        // 后续编辑可以废弃预览，但导出仍需要点击时的几何。
        pending.request.forExport = true;
        return pending.geometry;
      }
    }
    const request = { seq: retirePreview(), fingerprint, forExport, controller: new AbortController() };
    setIsGenerating(true);
    try {
      const geometry = generateCurrentPreview(snapshot, request);
      pendingRef.current = { request, geometry };
      return await geometry;
    } finally {
      if (!isStale(request.seq)) {
        pendingRef.current = null;
        setIsGenerating(false);
      }
    }
  }, [generateCurrentPreview, isStale, retirePreview]);

  const handleGenerate = useCallback(async () => {
    const current = captureValidatedSnapshot();
    if (current) await getGeometry(current.snapshot, current.fingerprint, false);
  }, [captureValidatedSnapshot, getGeometry]);

  const handleExportSTL = useCallback(async () => {
    const current = captureValidatedSnapshot();
    if (!current) return;
    const { snapshot, fingerprint } = current;
    const exportContext = captureExportContext(snapshot);
    const geometry = await getGeometry(snapshot, fingerprint, true);
    if (!geometry) return;

    try {
      const warning = await exportModel(snapshot, geometry, exportContext);
      if (warning) toast("info", warning);
    } catch (err) {
      console.error("STL导出失败:", err);
      toast(
        "error",
        `STL 导出失败：${err instanceof Error ? err.message : "未知错误"}`,
      );
    }
  }, [captureExportContext, captureValidatedSnapshot, exportModel, getGeometry, toast]);

  return {
    threeGeometry,
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
    invalidatePreview,
    handleGenerate,
    cancelGeneration,
    handleExportSTL,
  };
}
