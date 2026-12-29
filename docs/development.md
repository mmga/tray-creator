# 开发指南

## 代码入口

[应用页面](../src/app/page.tsx)通过 [Mode Editor](../src/hooks/useModeEditor.tsx)消费当前模式，统一处理模式切换与编辑会话替换。[模式目录](../src/mode-editor/catalog.ts)集中配对每个模式的 Workspace、Viewport 和参数提交入口。

- Workspace 管理模式参数面板、生成、草稿和导出操作。Viewport 管理二维编辑、三维预览及当前视图状态。
- 普通建模在 [JSCAD Worker](../src/lib/worker/tray.worker.ts)执行，预览由 Three.js 渲染。STEP 走按需加载的[独立 Worker](../src/lib/worker/step.worker.ts)。
- 建模请求在主线程按顺序排队，只有队首交给 Worker。线程异常时当前任务报错，未发出的任务换新线程继续。显式终止整个服务时才一起取消。修改队列后需覆盖开发环境的热更新和生产环境的连续请求。
- 验证阶梯拆件时分别挂起预览和已点击的导出，再切换到另一份设计。旧预览应让出队列，不能弹出旧错误或保留旧零件。已点击的导出仍使用点击时的参数，核对分件和配套参数文件。
- 参数默认值、限制和预设以 [共享配置入口](../src/lib/config.ts)及各模式配置为准。槽位规格、成品槽形和底孔校验的术语见 [CONTEXT.md](../CONTEXT.md)，设计决策见 [ADR](adr/)。
- 当前坐标或几何规则优先参考相应构造计划和测试。历史兼容用例保留在 [测试样本](../src/lib/fixtures/)中。

## 界面

主题、字体和共享样式由 [全局样式](../src/app/globals.css)和[根布局](../src/app/layout.tsx)定义。标题使用 Cinzel，数字与等宽读数沿用 IBM Plex Mono。面板和视口沿用 `iron-panel`、`forged-viewport` 等共享样式。新增面板沿用共享 UI 组件、区块标题和输入控件。保持图标按钮可通过可访问名称识别，保留键盘焦点和禁用原因。窄屏沿用同一套工作区并按现有断点调整间距。

字体来自项目原先通过 Google Fonts 获取的四份拉丁字形文件，现由 `next/font/local` 直接读取[本地 WOFF2](../src/app/fonts)。Cinzel 使用 400–900 的可变字重，IBM Plex Mono 使用 400、500、600。中文等其他字形由系统字体补齐。已安装依赖后无需联网获取字体。更新字库时请核对上游 [Cinzel](https://raw.githubusercontent.com/google/fonts/main/ofl/cinzel/OFL.txt) 和 [IBM Plex Mono](https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexmono/OFL.txt) 的许可，并保留 [Cinzel 许可](../public/third-party/cinzel-OFL.txt)和 [IBM Plex Mono 许可](../public/third-party/ibmplexmono-OFL.txt)，它们随静态站点一起导出。

左侧参数栏在结果摘要右侧提供固定的「参数目录」。目录按当前表单顺序列出可见分组和实时摘要，选择后按需展开分组、只滚动左栏并聚焦目标；手动展开或收起按模式记入 `tray-creator:parameter-sidebar:<mode>:v1`，目录跳转与功能自动展开只影响本次访问。锻造区出现可定位诊断时显示一条问题和「查看参数」，详情仍在参数区。实现入口见[目录组件](../src/components/ParameterSidebar.tsx)、[偏好读写](../src/lib/parameter-sidebar-prefs.ts)和[面板骨架](../src/components/PanelShell.tsx)。

参数侧栏的摘要、参数和底部操作分区排列。长摘要在自身区域滚动，极矮的窗口允许整页滚动。调整布局时需检查 320 × 568 竖屏和 844 × 390 横屏，并在展开摘要后实际打开目录和导出菜单。

## 测试与构建

| 命令 | 用途 |
| --- | --- |
| `pnpm test` | 单元、集成和静态服务测试 |
| `pnpm test:step` | STEP 定向测试 |
| `pnpm test:performance` | 独立性能用例 |
| `pnpm test:coverage` | 单元覆盖率 |
| `pnpm typecheck`、`pnpm lint` | TypeScript 和 ESLint 检查 |
| `pnpm build` | 静态构建、Worker 与首屏包体检查、STEP 许可证复制 |

改动几何时优先检查尺寸、实体和打印坐标，并覆盖旧参数读取及 STL/STEP 导出差异。改动编辑交互时关注连续编辑撤销、重置或导入、模式切换和过期请求。静态构建可用 `pnpm start` 检查页面以及 Worker 和 WASM 资源加载。

### 二维性能复测

在自定义阶梯模式打开 `?perf=1`，依次加载 20 与 50 槽压力样本，等待初始化后分别做 3–5 秒单选和多选拖拽。抄录状态栏 `MOVE`（指针移动）、`COLL`（碰撞分析）、`OUTL`（阶梯分组轮廓预览）的最近值、均值和峰值。换样本前清空采样，使用 `?perf=0` 关闭采样。记录设备、浏览器、显示缩放和构建方式，比较时保持环境一致。当前入口和样本见[性能采样](../src/lib/perf.ts)与[压力样本](../src/lib/stepped-perf-fixtures.ts)。

先点选再拖动，或使用「全选凹槽」。画布拖动期间冻结阶梯外轮廓，槽位、吸附和碰撞继续更新。清空采样后，`OUTL` 应在松手且位置变化时才出现。贴合和直边样式记录分组几何构造，矩形样式记录分组预览派生。单次撤销应回到拖动前的坐标。

阶梯「全局优化」要分开记录首次搜索和同一布局下的方案轮换。建模线程只保留最近一轮候选，首次选中时才生成对应建议。修改间距、槽位或分组后重新搜索，检查选中方案的参数、尺寸和导出坐标。用 `src/lib/worker/tray.worker.test.ts` 检查同一请求的副本是否复用，性能基准仍执行完整搜索。

### 三维与性能复测

普通模型和收纳装配使用[同一预览画布](../src/components/ModelPreviewCanvas.tsx)，在场景、相机或尺寸改变时绘制。新增会直接修改 Three.js 对象的操作时，要确保触发重绘。使用大网格检查平板竖屏取景和缩放上限，旋转后切换横竖屏并复查观察方向。收纳模式另测单件、装配、提起及放下托盘。

验证绘制资源时，在打开 3D 视图前记录 WebGL2 的 `createBuffer`、`bufferData` 和 `deleteBuffer`。保持同一个画布，交替切换收纳高度和标准高度并重新锻造，等画面稳定后对照首次装配。每次应只更换主体的顶点、法线和描边，已删除的旧数组不应在换帧时重新上传，创建数减删除数应回到初值。这个差值只能检查显式释放，不能当作显存读数。

Node 基准覆盖[轮廓构造](../src/lib/contoured-footprint.performance.test.ts)、[画布与收纳校验](../src/lib/layout-editing.performance.test.ts)和[成批切削](../src/lib/tray-model.performance.test.ts)。浏览器与 Node 的测量方式和结果见[大布局编辑、草稿管理与模型输出](layout-and-drafts-improvements.md)。

## 底盘校准

普通底盘提供圆形和方形底面。简版底盘支持调整六边孔尺寸及位置。转换底盘使用源件与目标件几何快照。现有圆底开腔与插脚孔参数用于建模和打样，实际底盘外径、总高、顶面及壳厚，以及简版插脚对边、长度和配合手感仍需实物校准。默认值和几何限制见[底盘配置](../src/lib/base-converter-config.ts)。

## 文档维护

左侧参数栏的目录、折叠记忆和校验定位已实现，见[开发设计](parameter-sidebar-design.md)、[开发计划与验收](parameter-sidebar-plan.md)和实施记录。

跨模式磁铁桩孔功能处于方案阶段，见[开发方案](magnet-post-hole-design.md)和[开发计划](magnet-post-hole-plan.md)。两份文档规定独立编辑器、共享孔位布局、历史数据迁移、各模式材料约束和验收矩阵；不表示相关跨模式能力已经实现。

自定义托盘的底部镂空已按[开发设计](custom-bottom-hollowing-design.md)实现，实施与验收状态见[开发计划](custom-bottom-hollowing-plan.md)，结构与验收证据见[软件报告](validation/custom-bottom-hollowing/software-report.md)。几何统一入口是[结构规划](../src/lib/custom-bottom-hollowing.ts)与[二维切削轮廓](../src/lib/custom-bottom-hollowing-cut.ts)，不要再让界面、JSCAD 或 STEP 各自重建承托圈、筋或孔位。

底部镂空相关的定向命令：

```sh
pnpm exec vitest run src/lib/custom-bottom-hollowing.test.ts src/lib/custom-tray-model.test.ts src/lib/manual-split-cad.test.ts
pnpm test:step
```

实物样件、20/50 槽压力记录和目标 CAD 回读仍按计划待补，不计入当前软件完成项。

新增或变更用户操作时，更新对应指南。涉及长期架构取舍时补充 ADR。功能收尾时把仍有效的规格、验收证据和待办迁到正式文档，完成迁移的实施计划和会话记录可从工作树清理，保留 Git 历史以便追溯。
