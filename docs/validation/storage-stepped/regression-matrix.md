# 收纳展示台软件回归矩阵

本表记录 2026-11-26 默认 240 mm 三阶方案的软件验收，来源见[软件报告](software-report.md)。后续规格的自动用例列在文末，实物工作见[验收清单](physical-validation.md)。

## 覆盖矩阵

| 类别 | 样本 | 覆盖方式 | 结果 |
| --- | --- | --- | --- |
| 主体高度 | 标准 30/70/110 | `storage-stepped-plan.test.ts`、`model.test.ts` | 通过 |
| 主体高度 | 收纳 40/80/120 | 同上 + 浏览器切换实测 | 通过 |
| 托盘预设 | 平板 0 槽 | `storage-stepped-presets.test.ts` | 通过 |
| 托盘预设 | 25 / 28.5 / 32 交错 / 40 | 同上，0/10/10/10/5 槽 | 通过 |
| 自定义布局 | 增删、移动、旋转、复制、对称插入、撤销 | `presets.test.ts`、`useStorageStepped.test.tsx` | 通过 |
| 槽位边界 | 越界、间距不足 | `plan.test.ts`、二维编辑模型测试 | 通过 |
| 底孔 | 关闭 / 磁铁桩孔合法 / 磁铁桩孔超深 / 磁吸底孔 | `plan.test.ts`、`model.test.ts`、导出测试 | 通过 |
| 接口参数 | 默认值 | 全部派生与几何测试 | 通过 |
| 接口参数 | 偏离默认（宽度、间隙等） | 校验警告 + 生成 | 通过 |
| 负例 | 未知接口版本 | `plan.test.ts`、`normalization.test.ts`、参数文件测试 | 通过 |
| 负例 | 非有限数、负间隙、上沿不小于下壁 | `plan.test.ts`、`normalization.test.ts` | 通过 |
| 负例 | 固定 6 mm 被改写、槽深越界、阶索引错位 | `normalization.test.ts` | 通过 |
| 负例 | Worker 单件失败与重试 | `useStorageStepped.test.tsx` | 通过 |
| 负例 | 下载未触发 | `storage-stepped-export.test.ts` | 通过 |
| 异步 | 快速编辑后过期结果不覆盖 | `useStorageStepped.test.tsx` | 通过 |
| 缓存 | 高度→仅主体；槽位→仅该托盘；接口→全部 | 指纹测试 + Hook 测试 + 浏览器体积对照 | 通过 |
| 持久化 | 参数 JSON 往返 | `storage-stepped-export.test.ts` | 通过 |
| 持久化 | 草稿保存 / 刷新恢复 / 摘要 / 删除 | `storage-stepped-drafts.test.ts` + 浏览器实测 | 通过 |
| 导出 | 单件主体 / 单件托盘 / 全套 4 STL + JSON | `storage-stepped-export.test.ts` + 浏览器动作区 | 通过 |
| 既有模式 | 网格、自定义、底盘生成、普通阶梯 | 全量既有测试回归 | 通过 |
| 全量 | 单元 + 集成 + 静态服务器 | `pnpm test` | 通过 |

## 后续规格的自动用例

| 项目 | 用例 |
| --- | --- |
| 平底和 300 mm 分阶尺寸 | [主体与托盘建模](../../../src/lib/storage-stepped-model.test.ts) |
| 按宽深排布预设 | [托盘预设](../../../src/lib/storage-stepped-presets.test.ts) |
| 四阶草稿摘要与五件 STL、JSON 往返 | [草稿](../../../src/lib/storage-stepped-drafts.test.ts)、[导出](../../../src/lib/storage-stepped-export.test.ts) |
