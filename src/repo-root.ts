import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const GATE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const CLIENT_DIR = 'meow-star-map'
export const ADMIN_DIR = 'meow-star-map-admin'

function existsFile(p: string): boolean {
  return fs.existsSync(p) && fs.statSync(p).isFile()
}

function existsDir(p: string): boolean {
  return fs.existsSync(p) && fs.statSync(p).isDirectory()
}

/** 客户端根（旧单仓或 monorepo 子目录）：package.json + src/main */
function isClientRoot(dir: string): boolean {
  return existsFile(path.join(dir, 'package.json')) && existsDir(path.join(dir, 'src', 'main'))
}

/** monorepo 根：meow-star-map/package.json + meow-star-map/src/main */
export function isWorkspaceRoot(dir: string): boolean {
  const client = path.join(dir, CLIENT_DIR)
  return isClientRoot(client)
}

function looksLikeTargetRepo(dir: string): boolean {
  return isWorkspaceRoot(dir) || isClientRoot(dir)
}

/** 传入客户端根时归一到 workspace 根；旧单仓保持不变 */
function normalizeWorkspace(dir: string): string {
  if (isWorkspaceRoot(dir)) return dir
  if (isClientRoot(dir) && path.basename(dir) === CLIENT_DIR) return path.dirname(dir)
  return dir
}

function fromArgv(): string | undefined {
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--repo') return argv[i + 1]
    if (a.startsWith('--repo=')) return a.slice('--repo='.length)
  }
  return undefined
}

let cached: string | undefined

/**
 * 解析产品仓库的 workspace 根。
 * 优先级：环境变量 → `--repo` → 从 cwd 向上查找 → 同级检出。
 * 支持两种形态：
 *   - monorepo：根下有 `meow-star-map/`（当前架构）
 *   - 旧单仓：根下直接是 `package.json` + `src/main`（历史兼容）
 * 找不到时抛错，绝不回退到门禁仓自身。
 */
export function resolveRepoRoot(fromUrl?: string): string {
  if (cached) return cached

  const envRoot = process.env.MEOWSTARMAP_GATE_TARGET_REPO
  if (envRoot && envRoot.trim()) {
    cached = normalizeWorkspace(path.resolve(envRoot))
    return cached
  }

  const argRoot = fromArgv()
  if (argRoot && argRoot.trim()) {
    cached = normalizeWorkspace(path.resolve(argRoot))
    return cached
  }

  let dir = process.cwd()
  for (;;) {
    if (looksLikeTargetRepo(dir)) {
      cached = normalizeWorkspace(dir)
      return cached
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  for (const name of ['MeowStarMap', 'meowstarmap']) {
    const sibling = path.join(path.dirname(GATE_ROOT), name)
    if (looksLikeTargetRepo(sibling)) {
      cached = normalizeWorkspace(sibling)
      return cached
    }
  }

  const where = fromUrl ? `（调用点：${fromUrl}）` : ''
  throw new Error(
    `无法定位目标仓库根目录${where}。请用 \`--repo <path>\` 或环境变量 MEOWSTARMAP_GATE_TARGET_REPO 指定产品仓库检出目录。`,
  )
}

/** workspace 根（docs / README / AGENTS / legacy 所在目录） */
export const ROOT = resolveRepoRoot()

/** 客户端根：monorepo 下是 `<ROOT>/meow-star-map`，旧单仓下等于 ROOT */
export const CLIENT_ROOT = isWorkspaceRoot(ROOT)
  ? path.join(ROOT, CLIENT_DIR)
  : ROOT

export const ADMIN_ROOT = path.join(ROOT, ADMIN_DIR)
export const SERVER_ROOT = path.join(ADMIN_ROOT, 'server')
export const WEB_ROOT = path.join(ADMIN_ROOT, 'web')

/** 子项目是否存在（含 package.json）；管理后台已拆分为独立仓库，仅本地保留该目录时才参与门禁 */
export function isProjectRoot(dir: string): boolean {
  return existsFile(path.join(dir, 'package.json'))
}
export const INSTALLER_ROOT = path.join(CLIENT_ROOT, 'installer')

/** git 路径是 workspace 相对；转成客户端相对路径（不在客户端下返回 null） */
export function clientRelativePath(workspacePath: string): string | null {
  const normalized = workspacePath.replace(/\\/g, '/')
  if (CLIENT_ROOT === ROOT) return normalized
  const prefix = path.relative(ROOT, CLIENT_ROOT).replace(/\\/g, '/')
  if (normalized === prefix) return ''
  if (normalized.startsWith(`${prefix}/`)) return normalized.slice(prefix.length + 1)
  return null
}
