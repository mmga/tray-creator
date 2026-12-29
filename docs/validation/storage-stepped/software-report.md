# 收纳展示台软件验收报告

记录日期为 2026-11-26。以下全量测试数、性能数据和浏览器步骤来自 `461049c` 的默认 240 mm 三阶方案。后续平底与 300 mm 方案的覆盖见文末。切片与实物测试见[实物验收清单](physical-validation.md)。

## 分阶段证据摘要

| 阶段 | 历史记录 |
| --- | --- |
| 参数与接口 `19a8950` | 16 项定向测试。240 mm 方案安装口为 236 × 76 × 6 mm，下仓净宽与净深为 232 × 72 mm，相邻仓隔墙截面 8 mm。标准和收纳高度的理论总容积约 3.087 L 和 3.588 L。 |
| 主体与托盘 `9bb4548` | 16 项定向几何测试，覆盖闭合实体、仓腔隔断、打印底面 Z=0、装配齐平和底孔冲突。原阶段记录的外形偏差不超过 0.001 mm，属于当时的样本结果。 |
| 托盘编辑 `b8c0356` | 49 项定向测试，覆盖候选预设、自定义槽位快照导入、边界冲突和底孔厚度约束。 |
| 交互与预览 `636ca2a`、`18dc9a6` | 有桌面装配和提起实测。自动用例覆盖复制并撤销、各类修改的缓存失效范围、过期结果处理、Worker 重试和几何释放。 |
| 参数与导出 `636ca2a` | 27 项定向测试，覆盖草稿、参数往返、单件与整套导出及浏览器未触发下载。另有一次并发负载下全量单测失败（含装配干涉断言），隔离几何测试和重新运行全量单测均通过。 |

## 一、执行命令与结果

```sh
# 收纳模式定向测试（12 个文件）
pnpm exec vitest run src/lib/storage-stepped-plan.test.ts \
  src/lib/storage-stepped-model.test.ts \
  src/lib/storage-stepped-presets.test.ts \
  src/lib/storage-stepped-normalization.test.ts \
  src/lib/storage-stepped-param-artifact.test.ts \
  src/lib/storage-stepped-drafts.test.ts \
  src/lib/storage-stepped-export.test.ts \
  src/hooks/useStorageStepped.test.tsx \
  src/components/StorageSteppedPanel.test.tsx \
  src/viewports/layout-editor/storageSteppedViewportModel.test.ts \
  src/components/ModeTabs.test.tsx \
  src/mode-editor/catalog.test.ts
# Test Files 12 passed，Tests 102 passed

pnpm exec vitest run --config vitest.performance.config.ts \
  src/lib/storage-stepped.performance.test.ts
# 1 passed

pnpm typecheck
# 通过

pnpm lint
# 通过（--max-warnings=0）

pnpm test
# 单元：144 文件 / 957 测试通过
# 集成：4 文件 / 30 测试通过
# 静态服务器：2 测试通过

pnpm build
# 通过；Worker bundle、初始包大小（4472 / 16384 bytes）校验通过
```

### 测试抖动复测记录

- 第一次全量 `pnpm test`（后台静态服务器与浏览器同时运行）出现 2 个既有时序测试 5 s 超时：`stepped-global-optimize.test.ts`、`tray-model.test.ts`；无断言失败。
- 关闭浏览器与静态服务器后重跑，**全部通过**。保留首次失败事实，判断为并发 CPU 竞争导致的超时抖动。
- 之后机器负载再次升高时，既有重型 JSCAD 测试（`tray-model.test.ts`、`stepped-global-optimize.test.ts`、`manual-split.worker.test.ts`）反复在 5 s 默认上限超时，均无断言失败。已将 `vitest.config.ts` / `vitest.integration.config.ts` 的默认 `testTimeout` 调整为 20 s，仅吸收负载抖动，不改变任何断言或显式超时；调整后 `pnpm test` 全部通过（单元 957、集成 30、静态服务器 2）。

## 二、性能基线（Node，同机单进程）

命令：`pnpm exec vitest run --config vitest.performance.config.ts src/lib/storage-stepped.performance.test.ts`

| 场景 | 耗时 |
| --- | --- |
| 首次主体（标准高度） | 68.1 ms |
| 再次主体（标准高度） | 41.5 ms |
| 主体（收纳高度） | 45.6 ms |
| 平板托盘 | 0.8 ms |
| 32 mm 十人交错托盘（10 槽） | 138.6 ms |
| 主体 + 三块托盘（第 1 阶 10 槽） | 134.5 ms |
| 修改槽位后单块托盘 | 7.9 ms |

说明：建模全部在 Web Worker 中执行，界面不产生新的同步重型建模。以上为单机记录，仅用于后续回归比较，不作为产品性能承诺。

## 三、浏览器实测

环境：macOS、Chrome、本地静态构建、桌面 1440×900；窄屏不追加专用布局（用户确认）。

已验证：

1. 五个模式入口存在，第五个「阶梯收纳展示台」可切换。
2. 收纳模式摘要：240×240×110、235.4×75.4×6、仓净高 21.6/61.6/101.6、理论容积 3.087 L。
3. 第 1 阶应用「32 mm 十人交错双排」：10 槽、校验通过。
4. 开始锻造 → 3D 装配：四件独立零件，体积 614.9 / 81.7 / 106.4 / 106.4 cm³。
5. 选中第 1 阶托盘并提起/放下：仅视图位移，体积不变。
6. 切换收纳高度：240×240×120、仓净高 31.6/71.6/111.6，出现预览过期提示。
7. 重新锻造：主体 689.7 cm³，三块托盘体积不变；过期提示消失。
8. 切到网格模式再切回：高度、第 1 阶 10 槽与 3D 视图选择均保留。
9. 保存草稿 → 刷新页面 → 草稿列表显示「收纳高度 / 10/0/0 槽 / 接口 v1 / 235.4×75.4mm」→ 加载后恢复 240×240×120 与 10 槽。
10. 重置参数：恢复 240×240×110 与 0 槽。
11. 页面无 console 错误或未捕获异常。

证据见[桌面装配截图](desktop-3d-assembly.png)及[软件回归矩阵](regression-matrix.md)。

## 四、后续实现与覆盖

- `f62ff79` 增加导入平移预览。界面展示槽位、源和目标尺寸、整体平移量与冲突。
- `40e870f` 取消托盘底部倒角。现行[几何测试](../../../src/lib/storage-stepped-model.test.ts)检查平底外形和打印坐标。
- `0bebcbd` 增加 300 mm 深度预设。现行几何测试覆盖按阶深度建模和装配，[导出测试](../../../src/lib/storage-stepped-export.test.ts)覆盖四阶产生五件 STL 以及第四阶参数往返。以上桌面记录只覆盖默认三阶方案。

## 五、2026-12-29 多孔托盘复测

以默认三阶平底托盘为例，每阶 2 行 7 列，成品槽径 25.6 mm、槽深 3 mm，槽心相对托盘中心按 X 间距 31 mm、Y 偏移 ±16 mm 对称分布。每槽 8 个直径 4 mm、深 1.5 mm 的孔，沿半径 7.5 mm 等分。

- 原托盘逐次布尔后按模型尺寸取整。孔壁与槽底共边位置不同，闭合 STL 仍有 128 对相交面。改为按槽底和各孔顶底共用分层截面。单槽八孔[最小回归](../../../src/lib/storage-stepped-model.test.ts)检查槽底面方向及开边，主体指扣继续使用原工艺。
- Windows 本机对照 `d519041`，预热后交替 7 次。单件 112 孔建模中位数从 1,345 降至 128 ms，严格导出从 162 降至 48 ms。STL 从 47,330 降到 33,000 面。Chromium 151 生产页面整套、单件、换高度后整套分别重建 0、0、1 件。FreeCAD 1.1.4 回读 9 件 STL，均闭合且未见自交。Blender 5.2.5 从整套检查 42 槽、336 孔，中心射线测深与四向测半径的最大偏差小于 0.00005 mm。
- 另按 60、80、100 mm 阶深组合平板、单排、双排、交错及旋转椭圆，覆盖无孔、磁吸腔、居中桩孔、不同孔径和孔深、单槽零孔。60 mm 阶容不下双排，排除 12 种组合。余下 63 件共 484 槽、560 孔，FreeCAD 网格检查通过，孔口和孔底圆周采样最大偏差小于 0.000083 mm。

### 试切片

OrcaSlicer 2.5.3，Bambu Lab A1，0.4 mm 喷嘴，Generic PLA，纹理 PEI 板，首层 0.2 mm，2 道墙、15% 交叉填充，普通自动支撑。每件单独估算，均未生成支撑。

| 单件 | 后续层高 | 层数 | 预计耗时 | 耗材 |
| --- | --- | --- | --- | --- |
| 标准高度主体 | 0.2 mm | 550 | 39,813 秒 | 419.15 g |
| 收纳高度主体 | 0.2 mm | 600 | 44,093 秒 | 460.88 g |
| 112 孔托盘 | 0.2 mm | 30 | 6,922 秒 | 55.04 g |
| 同一托盘，仅调层高 | 0.1 mm | 59 | 11,139 秒 | 54.03 g |

逐孔读回 G-code 外墙圆弧，0.2 mm 层高下旧网格为 8 层孔壁，新网格为 7 层。1.5 mm 孔深落在半层边界，微小坐标差也会改变层数。0.1 mm 复切的 112 个孔各有 15 层孔壁，耗时估算增加约 61%。实际孔深、配合、翘曲和承载仍需[打样](physical-validation.md)。
