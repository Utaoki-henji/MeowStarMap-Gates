# AGENTS.md — MeowStarMap-Gates

本项目只在「向主仓库提交 PR 前」使用。日常改产品代码不需要检出或安装本项目。

## 什么时候用

| 场景 | 动作 |
| --- | --- |
| 改框架 / 宿主 / 后台 / 安装器 | 在产品仓跑常规 lint/typecheck/test；PR 前再跑 `npm run gate:framework`。 |
| 改插件或插件示例 | PR 前跑 `npm run gate:plugin`（默认校验 `meow-star-map/examples/hello-plugin`）。 |
| 完整 PR | `npm run gate:all`。 |
| 改门禁自身 | 在本仓改 `src/gates/*` / `src/cli.mjs` / `tests/*`，跑 `npm test` + `npm run typecheck`。 |

**禁止**：为了让门禁变绿而放宽断言、删除用例或跳过门禁。门禁不通过就改产品 / 插件代码；确需修订规则，用 PR 说明理由。

## 指令

```bash
# 本仓自测
npm test
npm run typecheck

# 在产品仓根运行（CLI 自动找同级 ../MeowStarMap-Gates）
npm run gate:framework
npm run gate:plugin
npm run gate:all

# 单项
npm run gate -- docs:links
npm run gate -- core-gate -- --base upstream/main
npm run gate -- plugin -- --plugin <插件目录>
```

**目标仓库解析**（`src/repo-root.ts`）：

1. `--repo <path>` / `MEOWSTARMAP_GATE_TARGET_REPO`
2. 从 cwd 向上找 monorepo（`meow-star-map/package.json + meow-star-map/src/main`）或旧单仓（`package.json + src/main`）
3. 同级 `../MeowStarMap`

传入客户端根会自动归一到 workspace 根；找不到直接报错，不回退到门禁仓自身。

## 两条轨道

### 框架 / 宿主（`gate:framework`）

- `docs:links`：被跟踪 Markdown 的链接检查；`legacy/`、`docs/plans/` 跳过。
- `verify:full`：
  - 客户端 `typecheck + lint + test`
  - 后台 API `typecheck + lint + test`（无 MySQL 时自动跳过测试，可 `GATES_FORCE_DB_TESTS=1`）
  - 管理前端 `typecheck + lint + test`
  - 安装器 `cargo fmt --check + cargo test`（有改动时）
  - 核心路径授权闸门
- **核心路径**：`src/main`、`src/preload`、`src/renderer`、`src/shared/contracts|plugin-kernel|plugin-sdk|theme`、`plugins-builtin/core-ui`（`.ts/.tsx/.css`；测试与 `.d.ts` 豁免）。
- **授权**：本地 diff 需同批新增 `// @core-change: <真实原因>`；PR 分支 diff 若受保护文件的提交全部来自架构开发者邮箱，自动放行。默认邮箱在 `DEFAULT_OWNER_EMAILS`，可用 `MSM_CORE_OWNER_EMAIL` 覆盖。其他贡献者需先在 issue 获得授权。

### 插件（`gate:plugin`）

1. manifest 通过宿主 zod schema + 引擎范围，`kind=extension`、`type=renderer`
2. 源码不得 import `@shared/` / Electron / `react-dom`，不得占用 `core:`
3. 执行插件 `npm run build`，入口产物存在
4. 桩 `MSM_HOST` 求值 IIFE，`activate(ctx)` 成功；贡献 id 与 `slots` 一致；产物不得打入 React
5. 打包：优先插件 `npm run pack`，否则用 `fflate` 组包
6. 调用宿主真实 `installFromZip` 校验大小 / 路径 / manifest / 入口 / 注册表

## docs/

归档区保留历史计划、报告、发布说明等。旧门禁（i18n / preview / NikkiSync / NSIS / dist/asar / doctor / host-profile）已随架构迁移退役，只在 git 历史中保留，不再参与红灯。

## 与产品仓库的分工

| 责任 | 归属 |
| --- | --- |
| 编译、运行、单测 | 产品仓库 |
| PR 前的红绿灯与宿主授权 | 本项目 |

产品仓库不再保留门禁脚本副本；门禁通过本仓 CLI 跨仓读取目标文件。
