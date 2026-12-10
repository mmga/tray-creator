import type { BaseHoleParams, ManualSplitCapableParams, StackableBoxCapableParams } from "@/types/tray";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
export type { BaseHoleStructure } from "@/types/tray";

export type AppMode =
  | "grid"
  | "custom"
  | "base-converter"
  | "stepped"
  | "storage-stepped";

/**
 * 模型级底座轮廓样式：描述整件模型的底座构造规则。
 * - "rectangular"：矩形包络底座（可选圆角、侧面斜角、固定尺寸）
 * - "contoured"：贴合槽位的轮廓底座（可能产生多个独立可打印实体）
 *
 * 一件托盘只能有一个 Baseplate Footprint Style，不允许每个高度组独立选择。
 * 缺失字段时由各模式默认值补全：custom 默认 rectangular，stepped 默认 contoured。
 */
export type BaseplateFootprintStyle = "rectangular" | "contoured";
export type CustomBaseplateFootprintStyle = BaseplateFootprintStyle | "polygonal";
export type PolygonalCornerStyle = "manual" | "tangent";

export interface ConversionSourceGeometrySnapshot {
  standardId?: string;
  customId?: string;
  name: string;
  shape: "rectangle" | "circle";
  nominalWidth: number;
  nominalDepth: number;
  fitWidth: number;
  fitDepth: number;
  cornerRadius: number;
}

export interface ConversionTargetGeometrySnapshot {
  standardId?: string;
  customId?: string;
  name: string;
  shape: "circle" | "ellipse" | "rectangle";
  width: number;
  depth: number;
  profileExponent: number;
}

export interface ConversionGeometrySnapshot {
  source: ConversionSourceGeometrySnapshot;
  target: ConversionTargetGeometrySnapshot;
}

export type BaseGenerationKind = "plain" | "push-fit" | "conversion";

/** 普通底盘的底面形状；旧配置缺失该字段时按 circle 兼容。 */
export type BasePlateShape = "circle" | "square";

export interface RoundBaseProfileSnapshot {
  standardId: string;
  name: string;
  nominalDiameter: number;
  height: number;
  topInset: number;
}

/**
 * 方形/矩形普通底盘几何快照。
 * width/depth 来自网格模式的方形/矩形预设并锁定，height/topInset/cornerRadius 可按实测修改。
 */
export interface SquareBaseProfileSnapshot {
  standardId: string;
  name: string;
  width: number;
  depth: number;
  height: number;
  topInset: number;
  cornerRadius: number;
}

export interface PushFitHexHoleParams {
  /** 正六边形最终生成尺寸，以两条相对平边之间的距离表示 (mm) */
  acrossFlats: number;
  /** 孔中心相对底盘中心的水平偏移，向右为正 (mm) */
  offsetX: number;
  /** 孔中心相对底盘中心的垂直偏移，向上为正 (mm) */
  offsetY: number;
}

export interface BaseConverterParams {
  magnetPostHoles?: MagnetHoleLayout;
  magnetPostHolesEnabled?: boolean;
  generationKind: BaseGenerationKind;
  /** 普通底盘的底面形状；仅 generationKind === "plain" 时生效。 */
  plainBaseShape: BasePlateShape;
  roundBaseStandardId: string;
  roundBaseSnapshot: RoundBaseProfileSnapshot;
  /** 方形/矩形普通底盘规格；仅在 plain + square 时生效，切换形状时保留。 */
  squareBaseStandardId: string;
  squareBaseSnapshot: SquareBaseProfileSnapshot;
  pushFitHexHole: PushFitHexHoleParams;
  sourceStandardId: string;
  targetStandardId: string;
  geometrySnapshot: ConversionGeometrySnapshot;
  /** 源适配轮廓的等距外扩距离 (mm) */
  conversionClearance: number;
  /** 凹槽底部保留厚度 (mm) */
  floorThickness: number;
  /** 从顶面向下挖的凹槽深度，同时也是四向挡边高度 (mm) */
  recessDepth: number;
  /** 转换底盘底边到顶边的水平内缩 (mm) */
  sideBevelWidth: number;
}

export type SplitGrooveType = "profile" | "inset";

/** 阶梯底座分组（一组凹槽统一高度，并形成阶梯结构的一层） */
export interface SlotGroup {
  id: string;
  name: string;
  color: string;
  /** 该组所有凹槽柱子从底板向上的高度 (mm)，决定阶梯层的高度边界 */
  bottomHeight: number;
  /** 是否使用该组自己的平滑半径；关闭时跟随全局参数 */
  useGroupSmoothingRadius: boolean;
  /** 该组缓存的平滑半径值；仅在开启独立设置时生效 */
  groupSmoothingRadius: number;
  /** 是否使用该组自己的断链距离；关闭时跟随全局参数 */
  useGroupDisconnectDistance: boolean;
  /** 该组缓存的断链距离值；仅在开启独立设置时生效 */
  groupDisconnectDistance: number;
  /** 拆件导出时并入的目标分组；为空时该组单独拆件 */
  splitPartGroupId?: string;
  /**
   * 历史 simple-stepped 行带的矩形几何快照。
   * 仅由历史转换器写入，用于保留旧模型中“所有高层行带等宽”的几何；
   * 现行阶梯编辑创建的分组不使用该字段，仍由槽位包络自动推导。
   */
  legacyRectangularFootprint?: {
    centerX: number;
    centerY: number;
    width: number;
    depth: number;
  };
}

/** 分组轮廓预览（供 2D 编辑器逐组渲染） */
export interface GroupOutlinePreview {
  key: string;
  groupId: string;
  color: string;
  /** 该组的高度（mm），用于 2D 编辑器按高度排序渲染（低组先画，高组后画覆盖） */
  bottomHeight: number;
  /** 采样后的闭合多边形点列（用户坐标系） */
  points: { x: number; y: number }[];
  /** 直边包络的有效折角标记（用户坐标系），只用于二维辅助显示。 */
  cornerMarkers?: readonly { x: number; y: number }[];
  /** 是否为整体外轮廓（所有凹槽的包络，用于显示整体边界） */
  isOverall?: boolean;
}

/** 自由放置的凹槽 */
export interface FreeSlot {
  id: string; // 唯一标识（UUID）
  x: number; // 中心 X 坐标 (mm)，相对于托盘左下角
  y: number; // 中心 Y 坐标 (mm)，相对于托盘左下角
  shape: "circle" | "ellipse";
  width: number; // 圆形时为直径，椭圆时长轴
  height: number; // 圆形时为直径，椭圆时短轴
  /** 创建该槽位所用的统一凹槽定义 ID；旧数据可能没有 */
  slotDefinitionId?: string;
  /** 最终生成的槽宽快照；圆形时为已内置公差的直径 */
  slotWidth?: number;
  /** 最终生成的槽高快照；圆形时为已内置公差的直径 */
  slotHeight?: number;
  rotation: number; // 旋转角度 (度)
  /** 椭圆凹槽专属：轮廓向外等距扩张的距离 (mm) */
  outerOffset?: number;
  /** 椭圆凹槽专属：2 为标准椭圆，大于 2 会让中段弧线更饱满 */
  profileExponent?: number;
}

/** 阶梯底座凹槽：继承 FreeSlot，通过 groupId 关联到所属分组 */
export interface SteppedSlot extends FreeSlot {
  /** 所属分组 ID */
  groupId: string;
}

/** 简易阶梯模式凹槽：x 为“行本地坐标” */
export interface SimpleSteppedSlot {
  id: string;
  /** 所属行 ID */
  rowId: string;
  /** 第一版仅支持圆形 */
  shape: "circle";
  /** 凹槽直径（mm） */
  diameter: number;
  /** 创建该槽位所用的统一凹槽定义 ID；旧数据可能没有 */
  slotDefinitionId?: string;
  /** 最终生成的凹槽直径快照，已内置公差 */
  effectiveDiameter?: number;
  /** 相对所属行局部坐标系的 X 偏移（mm） */
  x: number;
  /** 相对所属行中心线的 Y 偏移（mm） */
  y: number;
}

/** 简易阶梯模式中的一行 */
export interface SimpleSteppedRow {
  id: string;
  name: string;
  /** 行内凹槽顺序，主要用于编辑态 */
  slotIds: string[];
}

/** 底部镂空模式下单个磁铁槽的位置编排：相对槽位未旋转局部坐标的偏移 (mm)。 */
export interface CustomMagnetPlacement {
  /** 同一托盘内唯一；用于选择、错误定位和复制映射。 */
  id: string;
  offsetX: number;
  offsetY: number;
}

/**
 * 自定义托盘底部镂空配置（仅 custom 模式）。
 *
 * magnetsBySlotId 缺少某个槽位键表示该槽位尚未初始化；存在键且数组为空表示
 * 用户明确不要磁铁槽。几何与校验结果不持久化。
 */
export interface CustomBottomHollowingParams {
  magnetPostHoles?: MagnetHoleLayout;
  /** 默认关闭；关闭后保留编排数据，再次开启恢复。 */
  enabled: boolean;
  /** 承托圈宽度 (mm)：槽轮廓向内的等距内缩量。 */
  rimWidth: number;
  /** 连接筋宽度 (mm)：所有磁铁座统一。 */
  ribWidth: number;
  /** 磁铁座侧壁厚度 (mm)：座外径为孔径加两倍侧壁厚度。 */
  magnetWallThickness: number;
  /** 磁铁孔径 (mm)：所有磁铁槽共用。 */
  magnetDiameter: number;
  /** 磁铁孔深 (mm)：从凹槽面向下的盲孔深度。 */
  magnetDepth: number;
  magnetsBySlotId: Record<string, CustomMagnetPlacement[]>;
}

/** 自定义布局参数（完全独立） */
export interface CustomLayoutParams extends BaseHoleParams, StackableBoxCapableParams, ManualSplitCapableParams {
  /**
   * 模型级底座轮廓样式；缺失时按 rectangular 兼容旧配置。
   * rectangular：矩形包络底座（cornerRadius / sideBevelWidth / traySizingMode 生效）
   * contoured：贴合槽位轮廓（休眠 fixed sizing / cornerRadius / sideBevelWidth）
   */
  footprintStyle?: CustomBaseplateFootprintStyle;
  /** 直边包络的转角方式；旧配置缺失时保留手调圆角。 */
  polygonCornerStyle?: PolygonalCornerStyle;
  /** 托盘尺寸模式；缺失时按自动尺寸兼容旧配置。仅在 rectangular footprint 下生效。 */
  traySizingMode?: "auto" | "fixed";
  /** 托盘宽度 (mm) */
  trayWidth: number;
  /** 托盘深度 (mm) */
  trayDepth: number;
  /** 凹槽列表 */
  slots: FreeSlot[];
  /** 凹槽间距 (mm)，凹槽与凹槽之间的最小距离 */
  spacing: number;
  /** 边界间距 (mm)，凹槽到有效底板边界的最小距离 */
  boundarySpacing: number;
  /** 是否独立调整边界间距（false 时跟随 spacing） */
  boundarySpacingIndependent: boolean;
  /** 底板厚度 (mm) */
  baseThickness: number;
  /** 凹槽深度 (mm) */
  holeDepth: number;
  /** 圆角半径 (mm) */
  cornerRadius: number;
  /** 侧面斜面宽度 (mm)，下沿保持有效底板尺寸，上沿向内收缩 */
  sideBevelWidth: number;
  /** 贴合轮廓平滑半径 (mm)；矩形包络下休眠并保留。 */
  smoothingRadius?: number;
  /** 贴合轮廓槽群断连距离 (mm)；矩形包络下休眠并保留。 */
  disconnectDistance?: number;
  /** 底部镂空配置；旧文件允许缺失，运行时由归一化补默认关闭。 */
  bottomHollowing?: CustomBottomHollowingParams;
}

/** 阶梯底座布局参数 */
export interface SteppedLayoutParams extends BaseHoleParams {
  /**
   * 模型级底座轮廓样式；缺失时按 contoured 兼容旧配置。
   * contoured：贴合槽位轮廓（smoothingRadius / disconnectDistance 生效，可多体）
   * rectangular：矩形阶梯底座（最低层连续矩形+圆角，高层各分组矩形高度带）
   */
  footprintStyle?: BaseplateFootprintStyle;
  /** 托盘宽度 (mm) */
  trayWidth: number;
  /** 托盘深度 (mm) */
  trayDepth: number;
  /** 阶梯底座凹槽列表 */
  slots: SteppedSlot[];
  /** 分组列表（决定阶梯层高，每组凹槽共享相同高度） */
  groups: SlotGroup[];
  /** 凹槽间距 (mm)，同时作为柱子外扩量 */
  spacing: number;
  /**
   * 边界间距 (mm)，凹槽到派生底板边界的最小距离。
   * rectangular footprint 下决定最低连续层与各分组矩形高度带的外扩；
   * contoured footprint 下作为槽位轮廓向外扩张的间距。
   * boundarySpacingIndependent 为 false 时跟随 spacing。
   */
  boundarySpacing?: number;
  /** 是否独立调整边界间距（false 时跟随 spacing） */
  boundarySpacingIndependent?: boolean;
  /**
   * 矩形阶梯底座的托盘尺寸模式；缺失时按自动尺寸兼容旧配置。
   * 仅在 rectangular footprint 下生效，且只决定最低连续层的尺寸；
   * 固定尺寸不会传播到更高的分组矩形高度带。
   */
  traySizingMode?: "auto" | "fixed";
  /** 最低连续层外圆角半径 (mm)，仅在 rectangular footprint 下作用于最低层 */
  cornerRadius?: number;
  /** 凹槽深度 (mm)，全局固定，从柱顶向下挖的深度 */
  holeDepth: number;
  /** 拆件装配槽深度 (mm)；0 表示不生成公母装配槽 */
  splitGrooveDepth: number;
  /** 是否启用分件预览、分件导出与装配配置；关闭时保留配置但不生效 */
  enableSplitAssembly: boolean;
  /** CAD 拆件时在下方实体生成上方实体轮廓浅槽 */
  enableSplitRecess?: boolean;
  /** CAD 拆件装配槽型：完整轮廓或内缩轮廓 */
  splitGrooveType?: SplitGrooveType;
  /** CAD 拆件时生成定位柱和定位窝 */
  enableSplitLocators?: boolean;
  /** 旧字段：导入时兼容旧的装配方式选项 */
  splitAssemblyMode?: "profile-tenon" | "locator-recess";
  /** 平滑半径 (mm)，控制底座轮廓的圆滑程度 */
  smoothingRadius: number;
  /** 为 0 时沿用平滑半径的自然桥接行为；大于 0 时按显式边缘距离阈值断开槽群 */
  disconnectDistance: number;
  /** 调试开关：输出面朝向/体积日志（仅开发调试） */
  debugOrientation?: boolean;
}

/** 简易阶梯模式参数 */
export interface SimpleSteppedLayoutParams extends BaseHoleParams {
  /** 当前底板长度（mm），至少不小于内容推导出的最小长度。 */
  trayWidth: number;
  /** 当前底板深度（mm），至少不小于内容推导出的最小深度。 */
  trayDepth: number;
  /** 行列表 */
  rows: SimpleSteppedRow[];
  /** 槽位列表 */
  slots: SimpleSteppedSlot[];
  /** 第一排基础高度（mm） */
  firstRowHeight: number;
  /** 统一阶梯步进高度（mm） */
  stepHeight: number;
  /** 行与行之间的间距（mm） */
  rowGap: number;
  /** 同行凹槽最小边缘间距（mm） */
  spacing: number;
  /** 是否独立调整边界间距（false 时跟随 spacing） */
  outerMarginIndependent: boolean;
  /** 行矩形边界安全边距（mm） */
  outerMargin: number;
  /** 凹槽深度（mm） */
  holeDepth: number;
  /** 底板外边缘圆角（mm） */
  cornerRadius: number;
}
