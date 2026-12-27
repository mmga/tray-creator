# Tray Creator

Tray Creator 是一个参数化 3D 建模工具，可在浏览器内设计微缩模型托盘、底盘及收纳展示台，预览后导出打印模型和可重新导入的参数 JSON。

## 建模模式

| 模式 | 用途 |
| --- | --- |
| 网格模式 | 按行列生成托盘，支持圆形和矩形槽、独立轴向间距及堆叠盒体。 |
| 自定义模式 | 在二维画布自由摆放、旋转和排列槽位，可选矩形、弧形贴合或直边包络。 |
| 底盘生成 | 生成普通圆形或方形底盘、简版插脚底盘及转换底盘。 |
| 自定义阶梯底座 | 按槽位分组设定高度，使用矩形阶梯或贴合轮廓，可启用分件与装配。 |
| 阶梯收纳展示台 | 生成三阶或四阶主体及各阶可取出的托盘，支持装配预览和独立打印。 |

左侧的「参数目录」列出当前模式的参数分组和关键读数，选择后直接展开并定位，只滚动参数区。手动展开或收起按模式记忆；导入参数、载入草稿或重置后保留手动偏好。锻造区出现可定位的诊断时，「查看参数」可跳到对应分组。

二维布局画布可逐项定位越界槽和间距不足的槽对，支持 `Ctrl+A` 或 `⌘A` 全选、`F` 聚焦。打开「更多操作」中的「草稿列表」可按名称搜索、备份当前模式的全部草稿，或预览备份并追加副本。详见[布局编辑](docs/layout-editing.md)和[草稿迁移](docs/parameters-and-drafts.md)。

打印前可在「更多操作 → 磁孔清单」核对标称磁片、设计孔径、孔深和数量，或下载 CSV。阶梯收纳展示台还会分别列出各阶用量。

## 本地运行

```sh
pnpm install
pnpm dev
```

打开 [本地开发页面](http://localhost:3000)。生产构建运行 `pnpm build`，将 `out/` 部署到静态文件服务，或用 `pnpm start` 在本机预览产物。

## 文档

- [布局编辑与阶梯底座](docs/layout-editing.md)
- [参数文件与浏览器草稿](docs/parameters-and-drafts.md)
- [STL、STEP 导出与磁孔清单](docs/model-export.md)
- [功能设计与性能实测](docs/layout-and-drafts-improvements.md)
- [阶梯收纳展示台规格](docs/storage-stepped.md)
- [收纳展示台软件验收](docs/validation/storage-stepped/software-report.md)和[实物验收清单](docs/validation/storage-stepped/physical-validation.md)
- [开发、界面规范与测试](docs/development.md)
