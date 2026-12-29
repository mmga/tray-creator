import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import TrayViewer from "@/components/TrayViewer";
import StorageSteppedViewer from "@/components/StorageSteppedViewer";

const {
  useThreeState,
  orbitControlsPropsSpy,
  canvasRenderSpy,
  canvasCreatedGlSpy,
  glDomElement,
} = vi.hoisted(() => {
  const target = { copy: vi.fn() };
  const controls = { target, maxDistance: 900, update: vi.fn() };
  const glDom = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  const gl = {
    domElement: glDom,
    setClearColor: vi.fn(),
    toneMapping: null,
    toneMappingExposure: 0,
  };
  const camera = {
    fov: 45,
    near: 0.1,
    far: 2000,
    updateProjectionMatrix: vi.fn(),
    position: { set: vi.fn() },
  };

  return {
    useThreeState: { camera, controls, get: () => ({ camera, controls }), gl, size: { width: 1024, height: 768 }, invalidate: vi.fn() },
    orbitControlsPropsSpy: vi.fn(),
    canvasRenderSpy: vi.fn(),
    canvasCreatedGlSpy: gl,
    glDomElement: glDom,
  };
});

vi.mock("@react-three/fiber", async () => {
  const ReactModule = await import("react");

  return {
    Canvas({
      children,
      onCreated,
      frameloop,
    }: {
      children: React.ReactNode;
      onCreated?: (state: { gl: typeof canvasCreatedGlSpy }) => void;
      frameloop?: string;
    }) {
      canvasRenderSpy(frameloop);
      ReactModule.useEffect(() => {
        onCreated?.({ gl: canvasCreatedGlSpy });
      }, [onCreated]);

      return <div data-testid="mock-canvas">{children}</div>;
    },
    useThree() {
      return useThreeState;
    },
  };
});

vi.mock("@react-three/drei", () => ({
  OrbitControls(props: unknown) {
    orbitControlsPropsSpy(props);
    return <div data-testid="orbit-controls" />;
  },
}));

function createGeometry() {
  const geometry = new THREE.BoxGeometry(10, 20, 30);
  geometry.computeBoundingSphere();
  return geometry;
}

describe("TrayViewer", { timeout: 15000 }, () => {
  beforeEach(() => {
    useThreeState.size = { width: 1024, height: 768 };
    useThreeState.camera.updateProjectionMatrix.mockReset();
    useThreeState.invalidate.mockReset();
    useThreeState.camera.position.set.mockReset();
    useThreeState.controls.target.copy.mockReset();
    useThreeState.controls.update.mockReset();
    canvasCreatedGlSpy.setClearColor.mockReset();
    glDomElement.addEventListener.mockReset();
    glDomElement.removeEventListener.mockReset();
    orbitControlsPropsSpy.mockReset();
    canvasRenderSpy.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("仅通过明确按钮重新生成过期的 3D 预览", () => {
    const onRegenerate = vi.fn();
    const { container, rerender } = render(
      <TrayViewer
        geometry={null}
        isStale={true}
        isGenerating={false}
        onRegenerate={onRegenerate}
      />,
    );
    expect(container.firstElementChild).toHaveClass("h-full", "min-h-0");
    expect(container.firstElementChild).not.toHaveClass("md:min-h-[400px]");

    fireEvent.click(screen.getByText("FORGE VIEW"));
    expect(onRegenerate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "预览待更新，重新锻造" }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);

    rerender(
      <TrayViewer
        geometry={null}
        isStale={false}
        isGenerating={false}
        onRegenerate={onRegenerate}
      />,
    );

    fireEvent.click(screen.getByText("FORGE VIEW"));
    expect(onRegenerate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "预览待更新，重新锻造" })).not.toBeInTheDocument();
  });

  it("shows and resets the loading bar based on generate state", () => {
    vi.useFakeTimers();
    const requestAnimationFrameSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    const cancelAnimationFrameSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => undefined);

    const { container, rerender } = render(
      <TrayViewer geometry={null} isGenerating={true} />,
    );
    const canvasRendersBeforeProgress = canvasRenderSpy.mock.calls.length;

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    const progressBar = container.querySelector(
      'div[style*="width:"]',
    ) as HTMLDivElement | null;
    expect(screen.getByRole("progressbar", { name: "正在生成模型预览" })).toHaveAttribute(
      "aria-valuenow",
      expect.stringMatching(/^[1-9]\d*$/),
    );
    expect(progressBar).not.toBeNull();
    expect(Number.parseFloat(progressBar!.style.width)).toBeGreaterThan(0);
    expect(canvasRenderSpy).toHaveBeenCalledTimes(canvasRendersBeforeProgress);

    rerender(<TrayViewer geometry={null} isGenerating={false} />);
    expect(container.querySelector('div[style*="width:"]')).toBeNull();

    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
    vi.useRealTimers();
  });

  it("shows progress while generating split preview", () => {
    vi.useFakeTimers();
    const requestAnimationFrameSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    const cancelAnimationFrameSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => undefined);

    const { container } = render(
      <TrayViewer geometry={null} isGeneratingSplitPreview={true} />,
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    const progressBar = container.querySelector(
      'div[style*="width:"]',
    ) as HTMLDivElement | null;
    expect(screen.getByRole("progressbar", { name: "正在生成拆件预览" })).toBeInTheDocument();
    expect(progressBar).not.toBeNull();
    expect(Number.parseFloat(progressBar!.style.width)).toBeGreaterThan(0);

    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
    vi.useRealTimers();
  });

  it("模型就绪后按需绘制，定位相机并监听 WebGL 上下文", () => {
    render(
      <TrayViewer
        geometry={createGeometry()}
        isStale={false}
        isGenerating={false}
      />,
    );

    expect(screen.getByTestId("mock-canvas")).toBeInTheDocument();
    expect(screen.getByTestId("orbit-controls")).toBeInTheDocument();
    expect(canvasRenderSpy).toHaveBeenCalledWith("demand");
    expect(useThreeState.camera.position.set).toHaveBeenCalledTimes(1);
    expect(useThreeState.controls.target.copy).toHaveBeenCalledTimes(1);
    expect(useThreeState.controls.update).toHaveBeenCalledTimes(1);
    expect(canvasCreatedGlSpy.setClearColor).toHaveBeenCalledTimes(1);
    expect(glDomElement.addEventListener).toHaveBeenCalledWith(
      "webglcontextlost",
      expect.any(Function),
    );
    expect(glDomElement.addEventListener).toHaveBeenCalledWith(
      "webglcontextrestored",
      expect.any(Function),
    );
    expect(orbitControlsPropsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        makeDefault: true,
        enableDamping: true,
        mouseButtons: {
          LEFT: THREE.MOUSE.ROTATE,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.PAN,
        },
        minDistance: 10,
        maxDistance: 900,
      }),
    );
  });

  it("在竖屏视口内放下整块大托盘，缩放上限和远裁剪面覆盖整个包围球", () => {
    useThreeState.size = { width: 385, height: 921 };
    const tray = new THREE.BoxGeometry(1059, 1059, 6);
    render(<TrayViewer geometry={tray} />);

    const { camera, controls } = useThreeState;
    const distance = Math.hypot(...camera.position.set.mock.calls[0]);
    const halfAngle = Math.atan(Math.tan(Math.PI / 8) * 385 / 921);
    const radius = Math.hypot(1059, 1059, 6) / 2;
    expect(distance * Math.sin(halfAngle)).toBeGreaterThan(radius);
    expect(controls.maxDistance).toBeGreaterThan(distance);
    expect(camera.far).toBeGreaterThan(controls.maxDistance + radius);
    expect(camera.near).toBeLessThan(10);
    expect(camera.updateProjectionMatrix).toHaveBeenCalledOnce();
    tray.dispose();
  });

  it("保留小底盘指定的相机最小距离", () => {
    render(
      <TrayViewer
        geometry={createGeometry()}
        minimumCameraDistance={120}
      />,
    );

    const [x, y, z] = useThreeState.camera.position.set.mock.calls[0];
    expect(x).toBeCloseTo(120 * Math.cos(Math.PI / 4));
    expect(y).toBeCloseTo(120 * Math.sin(Math.PI / 4));
    expect(z).toBeCloseTo(120 * Math.cos(Math.PI / 4));
  });

  it.each([false, true])("拆件等待和失败时不显示整件，重试只发起分件请求（手动拆件 %s）", (manualSplitControls) => {
    const solid = { geometry: createGeometry(), isStale: true, onRegenerate: vi.fn() };
    const split = { ...solid, manualSplitControls, onGenerateSplitPreview: vi.fn() };
    const { container, rerender } = render(<TrayViewer {...split} defaultToSplit isGeneratingSplitPreview />);
    expect(container.querySelector("mesh")).toBeNull();
    expect(screen.queryByLabelText("爆炸视图间距")).toBeNull();
    expect(screen.queryByText("生成拆件预览")).toBeNull();

    rerender(<TrayViewer {...split} splitParts={[]} />);
    expect(container.querySelector("mesh")).toBeNull();
    expect(screen.queryByText("预览待更新，重新锻造")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "生成拆件预览" }));
    expect(split.onGenerateSplitPreview).toHaveBeenCalledOnce();
    expect(solid.onRegenerate).not.toHaveBeenCalled();

    rerender(<TrayViewer {...solid} />);
    expect(screen.getByRole("button", { name: "整件", pressed: true })).toBeInTheDocument();
    expect(container.querySelector("mesh")).toBeInTheDocument();
    expect(screen.getByText("预览待更新，重新锻造")).toBeInTheDocument();
  });

  it("requests and displays split-part preview data", () => {
    const onGenerateSplitPreview = vi.fn();
    const splitGeometry = createGeometry();
    const { rerender } = render(
      <TrayViewer
        geometry={createGeometry()}
        splitParts={null}
        onGenerateSplitPreview={onGenerateSplitPreview}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /拆件/ }));
    expect(onGenerateSplitPreview).toHaveBeenCalledTimes(1);

    rerender(
      <TrayViewer
        geometry={createGeometry()}
        splitParts={[
          {
            index: 0,
            label: "低组",
            toHeight: 3,
            threeGeometry: splitGeometry,
          },
        ]}
        onGenerateSplitPreview={onGenerateSplitPreview}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /拆件/ }));
    expect(screen.getByText("拆件预览")).toBeInTheDocument();
    expect(screen.getByText("低组")).toBeInTheDocument();
    expect(screen.getByText("3mm")).toBeInTheDocument();

    const distanceSlider = screen.getByLabelText("爆炸视图间距");
    expect(distanceSlider).toHaveValue("42");
    expect(distanceSlider).toHaveAttribute("min", "-10");
    expect(distanceSlider).toHaveAttribute("step", "1");
    expect(useThreeState.camera.position.set).toHaveBeenCalledTimes(2);
    fireEvent.change(distanceSlider, { target: { value: "76" } });
    expect(distanceSlider).toHaveValue("76");
    expect(screen.getByText("76")).toBeInTheDocument();
    expect(useThreeState.camera.position.set).toHaveBeenCalledTimes(2);
    fireEvent.change(distanceSlider, { target: { value: "0" } });
    expect(distanceSlider).toHaveValue("0");
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(useThreeState.camera.position.set).toHaveBeenCalledTimes(2);
    fireEvent.change(distanceSlider, { target: { value: "-10" } });
    expect(distanceSlider).toHaveValue("-10");
    expect(screen.getByText("-10")).toBeInTheDocument();
    expect(useThreeState.camera.position.set).toHaveBeenCalledTimes(2);
  });

  it("丢失上下文后允许恢复，恢复时唤醒按需绘制，卸载后移除监听", () => {
    const { unmount } = render(
      <TrayViewer
        geometry={createGeometry()}
        isStale={false}
        isGenerating={false}
      />,
    );

    const lostHandlerCall = glDomElement.addEventListener.mock.calls.find(
      ([eventName]) => eventName === "webglcontextlost",
    );
    const restoredHandlerCall = glDomElement.addEventListener.mock.calls.find(
      ([eventName]) => eventName === "webglcontextrestored",
    );

    expect(lostHandlerCall).toBeDefined();
    expect(restoredHandlerCall).toBeDefined();

    const preventDefault = vi.fn();
    const lostHandler = lostHandlerCall?.[1] as ((event: Event) => void) | undefined;
    const restoredHandler = restoredHandlerCall?.[1] as (() => void) | undefined;

    lostHandler?.({ preventDefault } as unknown as Event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    useThreeState.invalidate.mockClear();
    canvasCreatedGlSpy.setClearColor.mockClear();
    restoredHandler?.();
    expect(canvasCreatedGlSpy.setClearColor).toHaveBeenCalledWith("#3d3b38");
    expect(useThreeState.invalidate).toHaveBeenCalledTimes(1);

    unmount();

    expect(glDomElement.removeEventListener).toHaveBeenCalledWith(
      "webglcontextlost",
      lostHandler,
    );
    expect(glDomElement.removeEventListener).toHaveBeenCalledWith(
      "webglcontextrestored",
      restoredHandler,
    );
  });

  it("收纳托盘按需绘制，提起和单件预览时分别根据装配坐标和原点定位", () => {
    const props = {
      parts: [{
        partId: "tray-1", label: "第一阶", kind: "tray" as const, stepIndex: 0,
        threeGeometry: createGeometry(), assemblyOffset: [2, 3, 4] as [number, number, number],
        color: "#abc", volume: 6000, stale: false, blockingReason: null,
      }],
      viewMode: "assembly" as const, selectedPartId: "tray-1", liftedStepIndex: null,
      onLiftChange: vi.fn(), onViewModeChange: vi.fn(), onSelectPart: vi.fn(),
      isStale: false, isGenerating: false, onGenerate: vi.fn(), missingPartLabels: [],
    };
    const { rerender } = render(<StorageSteppedViewer {...props} />);
    expect(canvasRenderSpy).toHaveBeenCalledWith("demand");
    expect(orbitControlsPropsSpy).toHaveBeenCalledWith(expect.objectContaining({ maxDistance: 1200 }));
    const focus = useThreeState.controls.target.copy;
    expect(focus).toHaveBeenLastCalledWith(new THREE.Vector3(2, 4, -3));
    rerender(<StorageSteppedViewer {...props} liftedStepIndex={0} />);
    expect(focus).toHaveBeenLastCalledWith(new THREE.Vector3(2, 44, -3));
    rerender(<StorageSteppedViewer {...props} viewMode="single" />);
    expect(focus).toHaveBeenLastCalledWith(new THREE.Vector3());
  });

  it("切回同一模型复用描边坐标，每次卸载仍释放绘制资源", () => {
    const geometry = createGeometry();
    const splitParts = [{ index: 0, label: "下层", toHeight: 3, threeGeometry: createGeometry() }];
    const setAttribute = vi.spyOn(THREE.BufferGeometry.prototype, "setAttribute");
    const dispose = vi.spyOn(THREE.BufferGeometry.prototype, "dispose");
    const positions = () => setAttribute.mock.calls.findLast(([name]) => name === "position")?.[1].array;
    const { unmount } = render(<TrayViewer geometry={geometry} splitParts={splitParts} />);
    const solid = positions();
    expect(solid).toBeInstanceOf(Float32Array);
    fireEvent.click(screen.getByRole("button", { name: "拆件" }));
    expect(positions()).not.toBe(solid);
    fireEvent.click(screen.getByRole("button", { name: "整件" }));
    expect(positions()).toBe(solid);
    unmount();
    const surfaces = dispose.mock.contexts
      .filter(g => g instanceof THREE.BufferGeometry)
      .filter(g => g.hasAttribute("normal"));
    expect(surfaces).toHaveLength(3);
    for (const [i, source] of [geometry, splitParts[0].threeGeometry, geometry].entries()) {
      expect(surfaces[i]).not.toBe(source);
      expect(surfaces[i].getAttribute("position")).toBe(source.getAttribute("position"));
      expect(surfaces[i].getAttribute("normal")).toBe(source.getAttribute("normal"));
      expect(surfaces[i].getIndex()).toBe(source.getIndex());
    }
    expect(dispose).toHaveBeenCalledTimes(6);
  });

  it("同一预览换模型时只清理上一帧的绘制几何，相同模型重渲染不释放", () => {
    const first = createGeometry();
    const second = createGeometry();
    const dispose = vi.spyOn(THREE.BufferGeometry.prototype, "dispose");
    const { rerender, unmount } = render(<TrayViewer geometry={first} />);
    rerender(<TrayViewer geometry={first} isStale />);
    expect(dispose).not.toHaveBeenCalled();
    rerender(<TrayViewer geometry={second} />);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(dispose.mock.contexts.some(g =>
      g instanceof THREE.BufferGeometry && g !== first && g.attributes === first.attributes,
    )).toBe(true);
    unmount();
    expect(dispose).toHaveBeenCalledTimes(4);
    expect(dispose.mock.contexts.some(g =>
      g instanceof THREE.BufferGeometry && g !== second && g.attributes === second.attributes,
    )).toBe(true);
  });

  it("卸载后释放派生的描边几何", () => {
    const disposeSpy = vi.spyOn(THREE.EdgesGeometry.prototype, "dispose");
    const { unmount } = render(
      <TrayViewer geometry={createGeometry()} />,
    );

    unmount();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });
});
