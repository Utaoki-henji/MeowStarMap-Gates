# AGENTS.md — NiKiGallery 门禁项目

本文件写给 Agent。**先读这一句：本项目只在「向主仓库提交 PR 前」使用，日常改产品代码时不需要读、不需要检出、不需要安装。**

## 什么时候用

| 场景 | 动作 |
| --- | --- |
| 日常改 NiKiGallery 代码 | **不要**碰本项目。在产品仓库跑 `npm run lint` / `npm run typecheck` / `npm run typecheck:e2e` / `npm test`。 |
| 准备向主仓库提 PR | 在本机检出本项目 → `npm install` → 到产品仓库根跑 `npm run gate:all`，全绿再提 PR。 |
| 门禁自身要改 | 在本项目改 `src/gates/*` 或 `tests/*`，跑下面的门禁自测命令。 |

**禁止**：把门禁实现复制回产品仓库、为让门禁变绿而放宽断言、跳过或删除门禁用例。门禁不通过就改产品代码（或按流程修订门禁，并在 PR 里说明理由）。

## 指令（显式写死，不依赖任何配置文件）

本项目**没有** `vitest.config.ts`，也没有 setup 文件——命令与参数都显式写在这里和 `package.json` 里，Agent 照抄即可：

```bash
# 门禁自测（在本项目根）
npx vitest run --testTimeout=60000 --hookTimeout=60000
#   等价：npm test

# 类型检查
npx tsc --noEmit -p tsconfig.json
#   等价：npm run typecheck

# 跑某项门禁（在产品仓库根，自动找同级 ../NikkiGallery-Gates）
npm run gate -- docs:links
npm run gate:all
```

**目标仓库怎么找**（`src/repo-root.ts`，四条候选按序）：

1. 命令行 `--repo <path>`
2. 环境变量 `NIKKI_GATE_TARGET_REPO`
3. 从 `cwd` 向上找「同时含 `package.json` 与 `src/main`」的目录
4. 本项目**同级**目录 `../NikkiGallery`（兼容 `nikkigallery` / `MeowStarMap` / `meowstarmap`）

四条都落空才报错，不回退到本项目自身（否则会把「没找到仓库」判成全部合规）。所以 `npx vitest run` 在本项目根直接跑即可，不需要额外配置。

## 目录

```text
src/cli.mjs              门禁入口（子进程转发到 src/gates/*）
src/repo-root.ts         目标仓库解析（--repo / NIKKI_GATE_TARGET_REPO / 向上查找 / 同级检出）
src/gates/*.ts           门禁实现（自产品仓库迁入，仅改仓库根解析）
tests/*.test.ts          门禁单测（自产品仓库迁入，路径基改为目标仓库）
```

## docs/（归档区）

本仓 `docs/` 收的是产品仓不保留的非开发资料：`plans/`、`sync-integration/`、`reference/`、`release/`（含 CHANGELOG 全文归档）、`tutorial/`、`reports/`、`archive/`；宿主语义复现配置在 `config/`。`archive/` 里的技术债台账**已停用**——缺陷与技术债改走 GitHub Issue（`QianQianLuLu1/MeowStarMap`，标签 `bug` / `debt` / `known-issue`），本仓不再提供 `debt:check`。

## 运行约定

- 门禁以子进程运行（`tsx src/gates/<file>`），退出码原样透传；`all` / `pre-dist` 是组合门禁，遇错即停。
- 需要构建产物的门禁先让产品仓库产出：`dist:check`/`dist:asar` 需 `npm run build`（含 `dist/`），`preview:drift` 需 `npm run build:preview`，`release:verify` 需打好的 `release/`。

## 与产品仓库的分工

| 责任 | 归属 |
| --- | --- |
| 能否编译、能否运行、单测是否通过 | 产品仓库（CI + 本地） |
| 能否发布、能否提 PR | 本项目 |

产品仓库保留 `scripts/gate-bridge.mjs` 作转发器：npm 门禁脚本经它调用本项目；找不到本项目时，人工门禁报错、打包链路提示后跳过。

## 迁移遗留

以下文件在产品仓库仍有实现（建设链/开发工具在用），本项目为门禁运行内置了副本，两边改动要同步：

- `link-nikkisync.ts`（`npm run link:nikkisync`）
- `stage-nikkisync-pc-assets.ts`（`dist:win` 前置）
- `serve-dev-update-feed.ts`（dev 假更新源，门禁测试当夹具用）
- `unpacked-manifest.mjs`（`build-installer.mjs` 也用）
- `verify-release-artifacts.mjs`（`build-installer.mjs` 直接调用，产品仓库保留原件）

`tests/` 里的仓库级契约用例（计数、链接、i18n 白名单）断言的是**目标仓库当前状态**；产品仓库结构变化导致红灯时，先判断是产品真的漂移，还是迁移本身需要同步基线。
