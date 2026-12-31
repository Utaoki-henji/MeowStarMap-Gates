# MeowStarMap-Gates

[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Status](https://img.shields.io/badge/status-active-brightgreen)](#)

喵星图（MeowStarMap）的 **PR 前红绿灯门禁**，分为两条独立轨道：

- **框架 / 宿主门禁**：monorepo 各项目校验、宿主架构授权、文档链接。
- **插件门禁**：manifest、源码约束、构建、activate、打包与真实安装。

> 本项目是可选的。只在向主仓库提交 PR 前运行；日常开发以产品仓库内的 `lint` / `typecheck` / `test` 为准。

---

## 环境要求

| 依赖 | 版本 / 说明 |
| --- | --- |
| Node.js | ≥ 20 |
| 产品仓库 | 与本仓库同级检出（默认 `../MeowStarMap`），或 `--repo` / 环境变量指定 workspace 根 |
| 客户端依赖 | `meow-star-map/node_modules` 已安装（插件门禁会复用宿主 schema / installFromZip / esbuild） |
| 后台依赖 | 可选；本地保留 `meow-star-map-admin/server|web/node_modules` 时框架全量校验附带后台 |
| Rust | 安装器有改动时需 `cargo` 在 PATH（或在 `%USERPROFILE%\.cargo\bin`） |
| MySQL | 可选；探测不到 127.0.0.1:3306 时后台测试自动跳过，可 `GATES_FORCE_DB_TESTS=1` 强制 |

目标仓库支持两种形态：

1. **当前 monorepo**：根下有 `meow-star-map/`（客户端）；管理后台已拆分为独立私有仓库，仅在本地保留 `meow-star-map-admin/` 时可选参与校验；
2. **旧单仓**：根下直接是 `package.json` + `src/main`（历史兼容）。

workspace 根用于 docs / README / AGENTS；门禁内部自动派生客户端、安装器根目录，后台目录存在时再派生后台 / 管理前端。

## 快速开始

```bash
cd ../MeowStarMap-Gates
npm install

# 框架 / 宿主改动（含全项目 typecheck/lint/test + 核心路径授权 + 文档链接）
npm run gate:framework

# 插件改动（默认校验 meow-star-map/plugins/hello-plugin）
npm run gate:plugin

# PR 前完整门禁
npm run gate:all
```

也可以直接调用 CLI：

```bash
node ../MeowStarMap-Gates/src/cli.mjs all --repo ../MeowStarMap
node ../MeowStarMap-Gates/src/cli.mjs plugin --repo ../MeowStarMap -- --plugin <插件目录>
```

## 门禁清单

| 门禁 | 内容 |
| --- | --- |
| `verify` | 按本次改动范围校验：客户端 / 安装器（后台目录存在时含后台 API / 管理前端）+ 核心路径闸门 |
| `verify:staged` | 只按暂存区改动决定校验范围（pre-commit） |
| `verify:full` | 全项目校验（PR 前；核心路径按 `upstream/main...HEAD` 分支 diff） |
| `core-gate` | 宿主架构核心路径授权（工作区 diff） |
| `core-gate:staged` | 暂存区核心路径授权（pre-commit） |
| `docs:links` | 被跟踪 Markdown 的相对链接与锚点 |
| `plugin` | 插件门禁：manifest / 源码 / 构建 / activate / 打包 / 真实安装 |
| `all` | `docs:links → verify:full → plugin` |

### 框架 / 宿主门禁

- **校验矩阵**：客户端 `typecheck + lint + test`；安装器 `cargo fmt --check + cargo test`；本地保留 `meow-star-map-admin/` 时追加后台 API 与管理前端 `typecheck + lint + test`（管理后台拆分后的主仓库默认跳过）。
- **核心路径（受保护）**：`src/main`、`src/preload`、`src/renderer`、`src/shared/contracts|plugin-kernel|plugin-sdk|theme`、`plugins-builtin/core-ui`（`.ts/.tsx/.css`，测试与 `.d.ts` 豁免）。
- **授权规则**：
  - 本地 diff / pre-commit：受保护文件有实质改动时，同批 diff 需新增 `// @core-change: <本次真实原因>`（CSS 用 `/* @core-change: ... */`）。
  - 分支 diff（PR）：如果触及受保护文件的提交全部来自架构开发者邮箱，自动视为已授权；他人的宿主改动仍要求 `@core-change` 或先提 issue。
  - 默认架构开发者邮箱可在 `core-path-gate.ts` 的 `DEFAULT_OWNER_EMAILS` 调整，或用 `MSM_CORE_OWNER_EMAIL=a@x,b@y` 覆盖。
- **文档链接**：扫描被跟踪 Markdown；`legacy/`、`docs/plans/` 与本机留存区跳过；monorepo 内 `src/...` 会按各项目根自动解析。

### 插件门禁

默认目标：`meow-star-map/plugins/hello-plugin`；用 `-- --plugin <dir>` 校验其他插件工程。

依次执行：

1. **manifest**：宿主 zod schema、引擎范围（`satisfiesEngine`）、`kind=extension`、`type=renderer|hybrid|main-process`；校验 `manifest.settings` 声明（禁止浮窗/更新检查/主题材质等违规项）、`manifest.ai` 任务声明与 `ai.infer` 权限配对、重复的 `slots` / `permissions`、未知权限、`manifest.icon` 文件存在与 512KB 上限（未声明图标给出提醒）。
2. **源码约束**：禁止 import 宿主源码（`@shared/`）、Electron；禁止占用 `core:` 前缀（`react-dom` 允许但必须经 `MSM_HOST` 注入）；禁止内置推理引擎（`onnxruntime-*`、`@tensorflow/tfjs`、`@xenova/transformers`、`node-llama-cpp`）与模型权重文件（`.onnx/.pt/.pth/.safetensors/.gguf/.tflite`），本机 AI 必须经 `manifest.ai` + `ai.infer` 使用宿主 `ctx.ai`。
3. **构建**：存在 `npm run build` 时执行；校验 renderer 的 `manifest.entry`、后台的 `background.entry` 与 `icon` 产物存在。
4. **声明与权限审查**：
   - 按源码实际能力调用核对 `permissions`：漏声明或声明未使用（过度索取）都失败；`ctx.net.serve` 必须声明 `listeners`，`ctx.handlers.register` 必须声明 `main.handlers` 插槽；声明 `background.afterScan` 时后台必须实际注册 handler。
   - `renderer` / `hybrid` 用桩 `MSM_HOST` 求值 IIFE，调用 `activate(ctx)`，检查贡献字段完整、贡献 id 与 `slots`（`page` / `sidebar.entry` / `gallery.view` / `settings.section` / `media.actions` / `page.widget`）一致；可见页面的 `menu.icon` 必填且须为宿主内置图标名（`settings` / `chart` / `map` / `store` / `shield`），`menu.parent` 须为已知分组；`page.widget` 的 `size` 仅允许 `auto` / `full`；使用已弃用的 `settings.section` 会输出警告。
   - `hybrid` / `main-process` 校验后台入口导出 `activate(ctx)`；构建产物不得打入 React/ReactDOM。
5. **打包**：优先执行插件自己的 `npm run pack`；没有则用 `fflate` 按 `manifest.json + dist/` 与入口/图标文件组包。
6. **体积规范**：以门禁实际产出的插件安装包（zip，即插件 `npm run pack` 的产物或门禁自行组包的 zip）大小为准——≤20MB 通过；>20MB 输出 warning 但不阻断，并在门禁汇总中列出；>50MB 输出 error 并直接阻断门禁（不得继续安装/发布）。阈值严于宿主安装器的硬上限，超规包在门禁阶段即被拦下。
7. **真实安装**：调用产品仓 `installFromZip`（含预留内置名与签名校验选项），校验包大小、路径安全、manifest、入口与注册表写入。

## 目标仓库解析

优先级：

1. 命令行 `--repo <path>`
2. 环境变量 `MEOWSTARMAP_GATE_TARGET_REPO`
3. 从当前目录向上查找 `meow-star-map/package.json + meow-star-map/src/main`（或旧单仓 `package.json + src/main`）
4. 同级目录 `../MeowStarMap`（兼容 `../meowstarmap`）

传入客户端根 `.../meow-star-map` 会自动归一到 workspace 根。找不到时直接报错，不回退到门禁仓自身。

## 目录结构

```text
.
├─ src/
│  ├─ cli.mjs                 # 门禁 CLI
│  ├─ repo-root.ts            # monorepo / 旧单仓目标解析
│  └─ gates/
│     ├─ verify-changes.ts    # 框架校验矩阵
│     ├─ core-path-gate.ts    # 宿主架构授权
│     ├─ check-md-links.ts    # 文档链接
│     ├─ plugin-gate.ts       # 插件全链路
│     └─ find-related-tests.ts
├─ tests/                     # 门禁单测
├─ docs/                      # 归档资料（历史计划 / 报告 / 发布说明）
├─ package.json
└─ tsconfig.json
```

旧的 i18n / preview / NikkiSync / NSIS / dist/asar / 环境体检等门禁已随架构迁移退役，代码保留在 git 历史中，不再参与当前红灯。

## 开发

```bash
npm test        # vitest（门禁自身单测）
npm run typecheck
```

新增门禁的约定：

1. 在 `src/gates/` 实现，仓库根统一经 `src/repo-root.ts` 解析；
2. 在 `src/cli.mjs` 注册命令名；
3. 补 `tests/` 单测；阻断项加入 `all`；
4. 更新本 README 的门禁清单与 AGENTS.md。

## 常见问题

**Q：`verify` 什么都没跑？**
A：`verify` 按工作区改动决定范围；提交后请用 `verify:full` / `gate:framework` 跑全项目。

**Q：后台测试被跳过？**
A：未探测到本地 MySQL。设置 `DATABASE_URL` / `TEST_DATABASE_URL`，或 `GATES_FORCE_DB_TESTS=1` 强制运行。

**Q：插件门禁能校验外部插件吗？**
A：可以，但仍需产品仓作为宿主：`node src/cli.mjs plugin --repo <workspace> -- --plugin <插件目录>`。

**Q：核心路径为什么没要求 `@core-change`？**
A：分支模式命中架构开发者邮箱会自动放行；若你是其他贡献者，请先在 issue 获得授权，再按提示添加授权注释。

## 许可

本仓库为**私有项目**（`package.json` 中 `private: true`），未声明开源许可，未经授权请勿复制、分发或用于其他项目。
