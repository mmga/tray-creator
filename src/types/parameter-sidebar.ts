/** 参数目录中的一条分组入口；仅在当前面板作用域内使用。 */
export interface ParameterSectionEntry {
  id: string;
  label: string;
  summary?: string;
  status?: "enabled" | "disabled" | "dormant" | "warning" | "error";
  /** 平铺目录中的条目可依赖一个已有父组，例如阶梯的「当前组设置」。 */
  parentSectionId?: string;
  /** 由分区标题控制开合的组；只有这类条目会写入展开偏好。 */
  collapsible?: boolean;
}

/** 可定位到某个参数组的现有诊断，只描述去向，不改变操作可用性。 */
export interface ParameterIssueLink {
  message: string;
  severity: "error" | "warning";
  sectionId: string;
}
