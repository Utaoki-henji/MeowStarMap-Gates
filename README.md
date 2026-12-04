# NiKiGallery Gates

**可选门禁项目。** 从 [NiKiGallery / MeowStarMap](https://github.com/QianQianLuLu1/MeowStarMap) 抽出的硬性门禁集：打包产物、发布产物、热链合规、文档版本与链接、CHANGELOG 收口、i18n 白名单、核心路径授权、NikkiSync 装载面、环境诊断。

> 只在**向主仓库提交 PR 前**运行。日常开发不需要检出、安装或阅读本项目——产品仓库里的 lint / typecheck / test 才是日常口径。

## 安装

```bash
git clone <this repo> ../NikkiGallery-Gates
cd ../NikkiGallery-Gates && npm install
```

要求 Node ≥ 20，与产品仓库同级检出（默认会自动找 `../NikkiGallery`）。

## 用法

在产品仓库根目录：

```bash
npm run gate:all                 # 完整门禁（推荐；PR 前跑这个）
npm run gate -- --help           # 列出全部单项门禁
npm run gate -- docs:links       # 单项
```

也可以直接调用本仓 CLI：

```bash
node ../NikkiGallery-Gates/src/cli.mjs all --repo ../NikkiGallery
node ../NikkiGallery-Gates/src/cli.mjs docs:links --repo ../NikkiGallery
```

目标仓库位置优先级：`--repo <path>` > 环境变量 `NIKKI_GATE_TARGET_REPO` > 从当前目录向上查找（同时含 `package.json` 与 `src/main`）。

## 门禁清单

| 门禁 | 内容 |
| --- | --- |
| `verify` / `verify:staged` | typecheck + eslint（只读）+ prettier `--check` + 相关单测 + 核心路径闸门 |
| `core-gate` | 受保护路径（preload/api、ipc/handlers、services、shared/errors）实质改动必须带 `@core-change` 授权注释 |
| `docs:links` | 被跟踪 Markdown 的死引用；**已迁出门禁的文件按 moved 提醒，不判死引用** |
| `docs:versions` | README/ARCHITECTURE 里 Electron 版本、测试文件数等计数与真实工作树一致 |
| `docs:changelog` | `CHANGELOG.md` 已收口（版本节存在、`[Unreleased]` 清空） |
| `i18n:keys` / `i18n:guard` | locale key 对齐；i18n 硬编码白名单只减不增 |
| `preview:drift` | `preview.html` 与渲染层源码漂移 |
| `doctor` | 环境体检（Node / 原生模块 / DLL / 数据库） |
| `dist:check` / `dist:asar` / `pre-dist` | 打包前产物检查、asar 内容校验、以及 `dist:check + docs:versions + docs:changelog` 组合 |
| `release:verify` | 发布产物（payload / footer / 双 feed / NSIS / build-identity） |
| `nikkisync:verify` | `@nikkisync` 依赖自包含、链接、dist 产物、schema 可读 |
| `ci:linux` | 按 CI（ubuntu-latest）宿主语义跑产品测试面（配置在 `config/`，产品仓不再有 replica 配置） |
| `posix-host` | 按 POSIX 宿主语义（不带 CI 装置）跑产品测试面 |
| `all` | `i18n:keys → i18n:guard → docs:links → docs:versions → docs:changelog → core-gate → verify` |

需要构建产物的门禁（`dist:*`、`release:verify`、`preview:drift`）先在产品仓库跑 `npm run build` / `npm run build:preview` / 打包，否则会按设计失败。

## docs/（归档区）

非开发类资料归档在这里：`plans/`（开发计划/审查/结案）、`sync-integration/`（同步集成阶段计划与审计）、`reference/`（安装器兼容、旧版迁移、排障、i18n SOP）、`release/`（发布说明、配图、**CHANGELOG 全文归档**）、`tutorial/`（用户教程）、`reports/`（取证、性能记录、手工冒烟清单）、`archive/`（停用的技术债台账）。产品仓库 `docs/` 只保留开发文档；**缺陷与技术债改走 GitHub Issue**，不再有本地台账和 `debt:check` 门禁。

`config/` 放宿主语义复现配置（`vitest.ci-linux.config.ts` / `vitest.posix-host.config.ts`），对应门禁 `ci:linux` / `posix-host`。

## 测试

本项目不提供 `vitest.config.ts` / setup 文件，参数显式写在命令里：

```bash
npx vitest run --testTimeout=60000 --hookTimeout=60000   # 等价 npm test
npx tsc --noEmit -p tsconfig.json                        # 等价 npm run typecheck
```

测试会自己解析目标仓库：`--repo` → `NIKKI_GATE_TARGET_REPO` → 从 cwd 向上找 → 同级 `../NikkiGallery`。所以把本项目与产品仓库放在同一父目录即可直接跑。

## 设计要点

- 门禁实现从产品仓库原样迁移，只把「仓库根」从 `import.meta.url` 改为跨仓解析器（`src/repo-root.ts`）。门禁自身读目标仓库的文件，不读自己的副本。
- 少量文件在产品仓库仍保留（`link-nikkisync.ts`、`stage-nikkisync-pc-assets.ts`、`serve-dev-update-feed.ts`、`unpacked-manifest.mjs` 等建设链/开发工具），本仓为门禁运行需要**内置了副本**；两边改动需同步。
- 文档迁移说明见产品仓库根 `AGENTS.md`「门禁仓库（可选，只在提 PR 前用）」。
