# docs/ — 非开发类资料（归档区）

产品仓库 `docs/` 只保留**开发相关**文档（契约、编码规范、插件 API、i18n 基线、同步设计、计划与排障）。
下面这些随门禁仓库一起归档，**不再参与产品仓库日常维护**：

| 目录 | 内容 | 说明 |
| --- | --- | --- |
| `release/` | `2.5.0/` 发布说明插图版 + 7 张配图；`CHANGELOG-archive.md`（产品仓 CHANGELOG 精简前的全文，273 KB） | 发布材料与变更历史全文 |
| `tutorial/` | 用户使用教程 + 42 张截图 | 面向用户的手册 |
| `reports/` | 打包扫描崩溃取证、性能回归记录、启动静默失败排查计划、**手工冒烟清单**（`manual-smoke-checklist.md`） | 一次性取证、历史分析与发布验收清单 |
| `plans/` | 92 份开发计划、实施计划、审查与结案报告 | 每轮改动的计划与验收/探查记录 |
| `reference/` | 安装器兼容说明、旧版迁移、两条排障笔记、i18n 改造 SOP | 产品仓不常驻的参考/历史资料 |
| `sync-integration/` | NikkiSync 同步集成的 16 份阶段计划、代码探查与验收报告 + README + `verify-audit.mjs` | 原产品仓 `docs/sync-integration/` 整目录 |
| `archive/` | `技术债清单.md` 与 `debt-registry.json` | **已停用**：缺陷与技术债改走 GitHub Issue |

## 归档文档的引用口径

归档文档**保留原文**，其中对产品仓旧路径（`docs/archive/plans/**`、`../../src/main/...`、`docs/sync-integration/**` 等）的链接在迁移后不可解析，这是有意为之：改写历史会丢取证信息。追溯某轮细节按条目里的 commit 短哈希走 `git log`。

## 缺陷/技术债去哪了

不再维护本地台账。**新缺陷、技术债、已知问题一律开 GitHub Issue**（`QianQianLuLu1/MeowStarMap`），用标签区分 `bug` / `debt` / `known-issue`；修复时在 PR 描述里写 `Closes #<n>`。

`archive/` 里的两份文件仅作历史留存，字段与编号不再更新。
