# Claude Code 项目约定

- 协作与语言约定见 [AGENTS.md](AGENTS.md)。
- 五种模式、启动命令和文档入口见 [README.md](README.md)。
- 架构、界面规范和验证命令见 [开发指南](docs/development.md)。
- 领域术语和设计决策见 [CONTEXT.md](CONTEXT.md)和 [ADR](docs/adr/)。

## 代码关系检索

仓库配置了 `code-review-graph` MCP。探索调用关系时先用 `query_graph` 或 `semantic_search_nodes`，评估修改影响时使用 `get_impact_radius`，审查变更时使用 `detect_changes` 和 `get_review_context`。图谱未覆盖的问题再直接读取源码。更新及状态检查由 [.claude 配置](.claude/settings.json)定义。

## 工程技能

- 仓库本地任务和 PRD 见 [任务跟踪约定](docs/agents/issue-tracker.md)。
- 任务状态见 [状态标签](docs/agents/triage-labels.md)。
- 领域文档与 ADR 的使用方式见 [领域文档约定](docs/agents/domain.md)。
