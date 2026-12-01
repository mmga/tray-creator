# 参数文件与浏览器草稿

参数 JSON 用于备份、分享和重新生成模型。浏览器草稿便于在本机继续编辑，可保存、载入、重命名、删除或导出为 JSON。草稿按模式管理，存储在当前浏览器配置与站点下。跨设备或清理站点数据前，可先导出参数文件。

## 导入与兼容

| 输入 | 读取行为 |
| --- | --- |
| 当前参数文件 | 外层包含 `version: 1`、`mode` 和 `params`。读取时按模式校验和归一化。 |
| 无外层包装的旧参数 | 识别可辨认的历史结构。导入界面会报告模式识别、参数调整及退役字段。 |
| 旧 `stepped` 与 `stepped-cad` | 都进入自定义阶梯。缺少分件总开关时，旧 `stepped-cad` 默认开启，旧 `stepped` 默认关闭。 |
| 旧 `simple-stepped` | 非空行按顺序转为高度组，行内坐标投影为全局位置，空行跳过。转换使用固定尺寸矩形阶梯。 |
| `base-converter` | 已保存的转换几何快照用于复现旧文件。 |
| `storage-stepped` | 读回接口版本、实际尺寸及各阶槽位。旧收纳文件缺少分阶深度时仍以统一深度读取。 |

新导出的阶梯文件和新保存的阶梯草稿使用 `stepped`。兼容目标是保留关键尺寸和可制造性，迁移前后的 STL 字节、网格面片和拓扑可能不同。未知文件版本、无效模式和模式结构冲突会被拒绝。导入失败时保留当前编辑状态。

## 编辑会话

模式切换保留各模式的参数、撤销历史、草稿绑定和视图。导入参数、加载草稿和重置会替换会话，覆盖有风险时先确认。连续编辑中的临时参数服务于可见预览，保存和模型操作从已提交的参数读取快照。

实现从[历史读取](../src/lib/historical-param-artifact-reader.ts)、[现行编码](../src/lib/current-param-artifact-encoder.ts)、[草稿存储](../src/lib/local-drafts.ts)和 [Mode Editor](../src/hooks/useModeEditor.tsx)开始查看。兼容与生命周期决策见 [ADR 0001](adr/0001-unify-custom-stepped-tray.md)、[ADR 0002](adr/0002-unify-simple-stepped-with-footprint-styles.md)、[ADR 0003](adr/0003-centralize-mode-editor-lifecycle.md)和 [ADR 0004](adr/0004-persist-conversion-geometry-snapshots.md)。
