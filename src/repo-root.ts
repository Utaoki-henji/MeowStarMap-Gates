import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const GATE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 目标仓库判定：必须同时具备 package.json 与 src/main。
 * 只靠 package.json 名字会把门禁包自身（nikkigallery-gates）误判成目标仓库。
 */
function looksLikeTargetRepo(dir: string): boolean {
  if (!fs.existsSync(path.join(dir, 'package.json'))) return false
  return fs.existsSync(path.join(dir, 'src', 'main'))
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
 * 解析目标仓库根目录。优先级：
 *   1. `NIKKI_GATE_TARGET_REPO` 环境变量（CLI 注入；单元测试由 vitest setup 注入）
 *   2. 命令行 `--repo <path>`
 *   3. 从 `process.cwd()` 向上查找同时含 package.json 与 src/main 的目录
 *
 * 找不到时抛错而不是退回门禁包自身——避免把「没找到仓库」误判成「全部合规」。
 */
export function resolveRepoRoot(fromUrl?: string): string {
  if (cached) return cached

  const envRoot = process.env.NIKKI_GATE_TARGET_REPO
  if (envRoot && envRoot.trim()) {
    cached = path.resolve(envRoot)
    return cached
  }

  const argRoot = fromArgv()
  if (argRoot && argRoot.trim()) {
    cached = path.resolve(argRoot)
    return cached
  }

  let dir = process.cwd()
  for (;;) {
    if (looksLikeTargetRepo(dir)) {
      cached = dir
      return cached
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  // 4. 同级检出：门禁仓库与产品仓库并排放时，单测可直接跑，不必配环境变量
  const gateRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  for (const name of ['NikkiGallery', 'nikkigallery', 'MeowStarMap', 'meowstarmap']) {
    const sibling = path.join(path.dirname(gateRoot), name)
    if (looksLikeTargetRepo(sibling)) {
      cached = sibling
      return cached
    }
  }

  const where = fromUrl ? `（调用点：${fromUrl}）` : ''
  throw new Error(
    `无法定位目标仓库根目录${where}。请用 \`--repo <path>\` 或环境变量 NIKKI_GATE_TARGET_REPO 指定 NiKiGallery 检出目录。`,
  )
}

/**
 * 目标仓库根目录的默认实例。
 * 经 CLI 启动时 NIKKI_GATE_TARGET_REPO 已就绪；手动 `tsx src/gates/xxx.ts` 时按 cwd 向上查找。
 */
export const ROOT = resolveRepoRoot()
