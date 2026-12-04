# NiKiGallery Gates

[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Status](https://img.shields.io/badge/status-active-brightgreen)](#)

喵星图（NiKiGallery / MeowStarMap）的 **PR 前硬性门禁集**：打包与发布产物校验、热链合规、文档版本与链接、CHANGELOG 收口、i18n 白名单、核心路径授权、NikkiSync 装载面与环境诊断。

> **本项目是可选的。** 只在向主仓库提交 PR 前运行；日常开发以产品仓库内的 `lint` / `typecheck` / `test` 为准，无需检出或安装本项目。

---

## 特性

- **单一入口**：`npm run gate:all` 串联全部阻断性门禁，行为与 CI 约定一致。
- **跨仓运行**：门禁自身不复制产品代码，直接读取目标仓库文件；目标仓库可显式指定。
- **只读优先**：除 `verify` 构建类检查外，不修改目标仓库；会生成产物的门禁按设计显式失败。
- **可单项执行**：任何门禁都能单独运行，便于定位问题（`node src/cli.mjs <gate> --repo <path>`）。
- **归档分离**：历史计划、审查、发布说明、排障资料集中在 `docs/`，产品仓库只保留开发文档。

## 环境要求

| 依赖 | 版本 |
| --- | --- |
| Node.js | ≥ 20 |
| 产品仓库 | 与本仓库**同级检出**（默认查找 `../MeowStarMap`），或通过参数/环境变量指定 |

## 快速开始

### 1. 克隆并安装

```bash
git clone https://github.com/Utaoki-henji/MeowStarMap-Gates.git ../MeowStarMap-Gates
cd ../MeowStarMap-Gates
npm install
```

### 2. 与产品仓库放在同一父目录

```text
workspace/
├─ MeowStarMap/          # 产品仓库（目标）
└─ MeowStarMap-Gates/    # 本仓库
```

### 3. 运行门禁

在产品仓库根目录执行：

```bash
npm run gate:all            # 完整门禁（推荐；PR 前跑这个）
npm run gate -- --help      # 列出全部单项门禁
npm run gate -- docs:links  # 单项
```

也可以直接调用本仓 CLI：

```bash
node ../MeowStarMap-Gates/src/cli.mjs all --repo ../MeowStarMap
node ../MeowStarMap-Gates/src/cli.mjs docs:links --repo ../MeowStarMap
```

## 命令速查

| 命令（本仓库） | 作用 |
| --- | --- |
| `npm run gate -- <gate>` | 运行单项门禁 |
| `npm run gate:all` | 运行阻断性门禁全集 |
| `npm test` | 门禁自身的单测（Vitest） |
| `npm run typecheck` | 门禁自身的类型检查 |

## 门禁清单

| 门禁 | 内容 |
| --- | --- |
| `verify` / `verify:staged` | typecheck + eslint（只读）+ prettier `--check` + 相关单测 + 核心路径闸门 |
| `core-gate` | 受保护路径（preload/api、ipc/handlers、services、shared/errors）实质改动必须带 `@core-change` 授权注释 |
| `docs:links` | 被跟踪 Markdown 的死引用；已迁出门禁的文件按 moved 提醒，不判死引用 |
| `docs:versions` | README / ARCHITECTURE 中 Electron 版本、测试文件数等计数与真实工作树一致 |
| `docs:changelog` | `CHANGELOG.md` 已收口（版本节存在、`[Unreleased]` 清空） |
| `i18n:keys` / `i18n:guard` | locale key 对齐；i18n 硬编码白名单只减不增 |
| `preview:drift` | `preview.html` 与渲染层源码漂移 |
| `doctor` | 环境体检（Node / 原生模块 / DLL / 数据库） |
| `dist:check` / `dist:asar` / `pre-dist` | 打包前产物检查、asar 内容校验，以及 `dist:check + docs:versions + docs:changelog` 组合 |
| `release:verify` | 发布产物（payload / footer / 双 feed / NSIS / build-identity） |
| `nikkisync:verify` | `@nikkisync` 依赖自包含、链接、dist 产物、schema 可读 |
| `ci:linux` | 按 CI（ubuntu-latest）宿主语义跑产品测试面（配置在 `config/`） |
| `posix-host` | 按 POSIX 宿主语义（不带 CI 装置）跑产品测试面 |
| `all` | `i18n:keys → i18n:guard → docs:links → docs:versions → docs:changelog → core-gate → verify` |

> 需要构建产物的门禁（`dist:*`、`release:verify`、`preview:drift`）须先在产品仓库执行
> `npm run build` / `npm run build:preview` / 打包；否则会**按设计失败**，不是门禁缺陷。

## 目标仓库解析

按以下优先级确定目标仓库：

1. 命令行参数 `--repo <path>`
2. 环境变量 `NIKKI_GATE_TARGET_REPO`
3. 从当前目录向上查找（同时含 `package.json` 与 `src/main`）
4. 同级目录 `../MeowStarMap`（兼容 `../meowstarmap` / `../NikkiGallery` 等历史目录名）

## 目录结构

```text
.
├─ src/
│  ├─ cli.mjs              # 门禁 CLI 入口
│  ├─ repo-root.ts         # 跨仓目标解析
│  └─ gates/               # 各门禁实现（docs/verify/dist/release/i18n/...）
├─ config/                 # 宿主语义复现配置（ci:linux / posix-host）
├─ docs/                   # 归档区：plans / sync-integration / reference / release / tutorial / reports / archive
├─ tests/                  # 门禁自身单测与台账
├─ package.json
└─ tsconfig.json
```

- `docs/`：非开发类资料归档（开发计划/审查、同步集成、安装器兼容与旧版迁移、发布说明、用户教程、取证与性能记录）。产品仓库 `docs/` 只保留开发文档；缺陷与技术债走 GitHub Issue。
- `config/`：宿主语义复现配置，对应 `ci:linux` / `posix-host` 门禁。

## 开发

本项目不提供 `vitest.config.ts` / setup 文件，测试参数显式写在命令里：

```bash
npm test        # 等价 npx vitest run --testTimeout=60000 --hookTimeout=60000
npm run typecheck
```

新增门禁的约定：

1. 在 `src/gates/` 实现纯函数/类，避免读本仓副本，一律经 `src/repo-root.ts` 解析目标仓库；
2. 在 `src/cli.mjs` 注册命令名与参数；
3. 补 `tests/` 单测；涉及阻断的加入 `all` 组合；
4. 更新本 README 的门禁清单。

## 设计说明

- 门禁实现从产品仓库原样迁移，仅把「仓库根」从 `import.meta.url` 改为跨仓解析器；门禁读目标仓库的文件，不读自己的副本。
- 少量文件在产品仓库仍保留（`link-nikkisync.ts`、`stage-nikkisync-pc-assets.ts`、`serve-dev-update-feed.ts`、`unpacked-manifest.mjs` 等建设链/开发工具），本仓为运行需要内置了副本，**两边改动需同步**。
- 文档迁移说明见产品仓库根 `AGENTS.md` 的「门禁仓库（可选，只在提 PR 前用）」。

## 常见问题

**Q：`docs:links` 报了很多 `legacy/` 下的死引用？**
A：归档到 `legacy/` 的旧版资料不参与门禁跟踪；若仍被扫描，检查 `.gitignore` / 台账配置，或按 moved 提醒处理。

**Q：`dist:*` / `release:verify` 一上来就失败？**
A：这些门禁依赖构建产物，先在产品仓库完成 `build` 或打包。

**Q：能放进 CI 吗？**
A：可以，但它定位是 PR 前本地/流水线阻断门禁；日常 CI 仍以产品仓库自身的 lint/typecheck/test 为主。

## 贡献

1. Fork 并新建分支（`feat/<gate>` 或 `fix/<gate>`）；
2. 按「开发」一节的约定实现并补测试；
3. 提交前跑 `npm run typecheck && npm test`，并在目标仓库验证新门禁行为；
4. 提交 PR，说明门禁的触发条件、误报边界与对现有 `all` 组合的影响。

## 许可

本仓库为**私有项目**（`package.json` 中 `private: true`），未声明开源许可，未经授权请勿复制、分发或用于其他项目。
