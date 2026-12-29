# 百杰校审平台文档导航

[当前功能地图与开发顺序](CURRENT.md)记录现状。[根 README](../README.md)负责运行与验证，[开发约定](../AGENTS.md)记录工程约束，[领域术语](../CONTEXT.md)解释业务概念。

## 按任务查找依据

| 主题 | 规格与证据 |
|---|---|
| 首批范围 | [决策记录](superpowers/specs/2026-09-22-pilot-scope-decisions.md) · [交付边界](superpowers/specs/2026-09-22-pilot-delivery-scope.md) |
| 学校筹备与运营 | [官方目录](operations/official-catalogs.md) · [专业映射](superpowers/specs/2026-11-03-school-program-code-mapping-design.md) · [学校试点补充](superpowers/specs/2026-11-03-school-pilot-additions.md) |
| 派单与评阅 | [回避](superpowers/specs/2026-11-03-dispatch-exclusions.md) · [期限与延期](superpowers/specs/2026-11-03-dispatch-deadlines-workload-extension.md) · [规则快照](superpowers/specs/2026-09-28-t08-fixed-review-rules-design.md) |
| 版本更正与意见检查 | [更正](superpowers/specs/2026-10-12-e01-review-result-correction-design.md) · [评语提示](superpowers/specs/2026-10-12-e02-review-comment-checks-design.md) · [本人历史相似性](superpowers/specs/2026-10-12-e03-review-comment-similarity-design.md) |
| 交互与验收 | [页面设计提案](superpowers/specs/2026-11-04-ui-agent-brief.md)不代表已实现。按[验收矩阵](reviews/pilot-acceptance-matrix.md)、[分阶段验收记录](AGENT_HANDOFF.md)和当前测试核对 |
| 正式环境 | [放行清单](superpowers/plans/2026-09-28-pilot-deployment-gates.md) · [安全与恢复要求](superpowers/specs/2026-09-28-pilot-deployment-gates-design.md) · [本地恢复演练](operations/pilot-recovery-runbook.md) |

## 初始主链规格

下表记录早期接口与初版流程。后续同主题决定、当前切片和已验证行为对照阅读。

| 切片 | 规格 | 计划 |
|---|---|---|
| 0+1 | [auth-submit-ready](superpowers/specs/2026-08-31-slice-0-1-auth-submit-ready-design.md) | [plan](superpowers/plans/2026-08-31-slice-0-1-auth-submit-ready.md) |
| 2 | [dispatch-accept](superpowers/specs/2026-08-31-slice-2-dispatch-accept-design.md) | [plan](superpowers/plans/2026-08-31-slice-2-dispatch-accept.md) |
| 3 | [online-review](superpowers/specs/2026-09-01-slice-3-online-review-design.md) | [plan](superpowers/plans/2026-09-01-slice-3-online-review.md) |
| 4 | [summary-publish](superpowers/specs/2026-09-01-slice-4-summary-publish-design.md) | [plan](superpowers/plans/2026-09-01-slice-4-summary-publish.md) |
| 5 | [objection](superpowers/specs/2026-09-01-slice-5-objection-design.md) | [plan](superpowers/plans/2026-09-01-slice-5-objection.md) |
| 6 | [school-progress](superpowers/specs/2026-09-01-slice-6-school-progress-design.md) | [plan](superpowers/plans/2026-09-01-slice-6-school-progress.md) |

## 历史（不要当实现依据）

| 位置 | 说明 |
|---|---|
| `00_项目总览/` … `10_审查与决策/` | 2026-08 首版草稿与 ADR；决策编号仍可引用，规则以切片为准 |
| `engineering-specification.md`、`ui-design-system.md` | 同期工程/视觉草案 |
| `superpowers/archive/` | 8 月前端演示计划 |
| `99_原始材料/` | 只读原始需求，不删除、不改写 |
