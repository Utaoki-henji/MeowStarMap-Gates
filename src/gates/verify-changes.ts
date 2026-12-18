/**
 * 变更后最小验证（只读）
 *
 * 按 monorepo 结构分项目执行：
 *   - meow-star-map/            客户端：typecheck + lint + test
 *   - meow-star-map/installer/  安装器：cargo fmt --check + cargo test
 *   - meow-star-map-admin/server/ 后台 API（仅本地保留该拆分目录时）：typecheck + lint + test
 *   - meow-star-map-admin/web/    管理前端（同上）：typecheck + lint + test
 * 另外始终对本次 diff 跑核心路径授权闸门。管理后台已拆分为独立私有仓库，当前主仓库默认不含该目录。
 *
 * 用法：
 *   node ../MeowStarMap-Gates/src/cli.mjs verify [--repo <workspace>]
 *   node ../MeowStarMap-Gates/src/cli.mjs verify:staged [--repo <workspace>]
 *
 * 环境变量：
 *   GATES_FORCE_DB_TESTS=1  强制跑 server 测试（默认自动探测 MySQL 3306）
 *
 * 退出码：0 通过；1 存在失败项。
 */

import { spawnSync } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import {
  CLIENT_ROOT,
  GATE_ROOT,
  INSTALLER_ROOT,
  ROOT,
  SERVER_ROOT,
  WEB_ROOT,
  clientRelativePath,
  isProjectRoot,
} from '../repo-root'

interface StepResult {
  step: string
  ok: boolean
  duration: number
  skipped?: boolean
}

const args = process.argv.slice(2)
const stagedOnly = args.includes('--staged')
const allProjects = args.includes('--all')
const explicitFiles = args.filter((a) => !a.startsWith('--'))
const results: StepResult[] = []

function log(message = ''): void {
  process.stdout.write(`${message}\n`)
}

function runStep(label: string, cmd: string, cmdArgs: string[], cwd: string, env?: NodeJS.ProcessEnv): StepResult {
  const start = Date.now()
  log(`\n${'='.repeat(64)}\n[VERIFY] ▶ ${label}\n${'='.repeat(64)}`)
  const isCmd = process.platform === 'win32' && /\.cmd$/i.test(cmd)
  const result = isCmd
    ? spawnSync(process.env.COMSPEC || 'cmd.exe', ['/c', cmd, ...cmdArgs], {
        cwd,
        stdio: 'inherit',
        env: { ...process.env, ...env },
      })
    : spawnSync(cmd, cmdArgs, {
        cwd,
        stdio: 'inherit',
        env: { ...process.env, ...env },
      })
  const ok = result.status === 0
  const duration = Date.now() - start
  log(`\n[VERIFY] ${ok ? '✓' : '✗'} ${label} — ${ok ? '通过' : '失败'} (${duration}ms)`)
  const step = { step: label, ok, duration }
  results.push(step)
  return step
}

function skipStep(label: string, reason: string): void {
  log(`\n[VERIFY] ⊘ ${label} 跳过：${reason}`)
  results.push({ step: label, ok: true, duration: 0, skipped: true })
}

function runNpm(root: string, label: string, script: string): StepResult {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  return runStep(`${label} · npm run ${script}`, npm, ['run', script], root)
}

function getChangedFiles(): string[] {
  const git = (gitArgs: string[]): string[] => {
    const r = spawnSync('git', gitArgs, { cwd: ROOT, encoding: 'utf-8' })
    if (r.status !== 0) return []
    return (r.stdout || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  }
  const base = stagedOnly
    ? git(['diff', '--cached', '--name-only', '--diff-filter=ACM'])
    : git(['diff', 'HEAD', '--name-only', '--diff-filter=ACM'])
  const untracked = stagedOnly ? [] : git(['ls-files', '--others', '--exclude-standard'])
  return [...new Set([...base, ...untracked])]
}

function underRoot(file: string, root: string): boolean {
  const abs = path.resolve(ROOT, file)
  const rel = path.relative(root, abs)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function hasCargo(): boolean {
  const r = spawnSync('cargo', ['--version'], { encoding: 'utf-8', env: cargoEnv() })
  return r.status === 0
}

function cargoEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  const cargoBin = path.join(process.env.USERPROFILE ?? '', '.cargo', 'bin')
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'Path'
  env[pathKey] = `${cargoBin}${path.delimiter}${env[pathKey] ?? ''}`
  return env
}

function mysqlLikelyAvailable(): Promise<boolean> {
  if (process.env.GATES_FORCE_DB_TESTS === '1') return Promise.resolve(true)
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) return Promise.resolve(true)
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: 3306 })
    const done = (ok: boolean): void => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(700)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

function detectBase(): string | null {
  for (const ref of ['upstream/main', 'origin/main', 'main']) {
    const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: ROOT })
    if (r.status === 0) return ref
  }
  return null
}

function runCoreGate(base: string | null): void {
  const tsxBin = path.join(GATE_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx')
  const script = path.join(GATE_ROOT, 'src', 'gates', 'core-path-gate.ts')
  const gateArgs = [script, ...(stagedOnly ? ['--staged'] : base ? ['--base', base] : [])]
  const env = { ...process.env, MEOWSTARMAP_GATE_TARGET_REPO: ROOT }
  const cmd =
    process.platform === 'win32'
      ? { cmd: process.env.COMSPEC || 'cmd.exe', args: ['/c', tsxBin, ...gateArgs] }
      : { cmd: tsxBin, args: gateArgs }
  runStep('核心路径授权闸门 (@core-change)', cmd.cmd, cmd.args, ROOT, env)
}

async function main(): Promise<void> {
  const changed = explicitFiles.length > 0 ? explicitFiles : getChangedFiles()
  const clientChanged =
    allProjects ||
    changed.some((f) => {
      const rel = clientRelativePath(f)
      if (rel === null) return false
      if (rel === '') return false
      return !rel.startsWith('installer/')
    })
  const installerChanged = allProjects || changed.some((f) => underRoot(f, INSTALLER_ROOT))
  const serverPresent = isProjectRoot(SERVER_ROOT)
  const webPresent = isProjectRoot(WEB_ROOT)
  const serverChanged = serverPresent && (allProjects || changed.some((f) => underRoot(f, SERVER_ROOT)))
  const webChanged = webPresent && (allProjects || changed.some((f) => underRoot(f, WEB_ROOT)))

  log('[VERIFY] 变更后最小验证（只读）')
  log(`[VERIFY] workspace: ${ROOT}`)
  log(`[VERIFY] 模式: ${allProjects ? '全项目' : stagedOnly ? '暂存文件' : explicitFiles.length > 0 ? '指定文件' : '所有变更'}`)
  log(`[VERIFY] 影响面: 客户端=${clientChanged} 安装器=${installerChanged} 后台=${serverChanged} 前端=${webChanged}`)
  if (!serverPresent && !webPresent) {
    log('[VERIFY] 未发现 meow-star-map-admin/：管理后台已拆分为独立仓库，跳过后台与管理前端校验')
  }

  runCoreGate(allProjects ? detectBase() : null)

  if (clientChanged) {
    runNpm(CLIENT_ROOT, '客户端', 'typecheck')
    runNpm(CLIENT_ROOT, '客户端', 'lint')
    runNpm(CLIENT_ROOT, '客户端', 'test')
  }

  if (serverChanged) {
    runNpm(SERVER_ROOT, '后台 API', 'typecheck')
    runNpm(SERVER_ROOT, '后台 API', 'lint')
    if (await mysqlLikelyAvailable()) {
      runNpm(SERVER_ROOT, '后台 API', 'test')
    } else {
      skipStep('后台 API · npm run test', '未探测到 MySQL（可设 GATES_FORCE_DB_TESTS=1 强制运行）')
    }
  }

  if (webChanged) {
    runNpm(WEB_ROOT, '管理前端', 'typecheck')
    runNpm(WEB_ROOT, '管理前端', 'lint')
    runNpm(WEB_ROOT, '管理前端', 'test')
  }

  if (installerChanged) {
    if (!hasCargo()) {
      results.push({ step: '安装器 · cargo', ok: false, duration: 0 })
      log('\n[VERIFY] ✗ 安装器有改动但未找到 cargo（请把 %USERPROFILE%\\.cargo\\bin 加入 PATH）')
    } else {
      const cwd = path.join(INSTALLER_ROOT, 'src-tauri')
      const env = cargoEnv()
      runStep('安装器 · cargo fmt --check', 'cargo', ['fmt', '--check'], cwd, env)
      runStep('安装器 · cargo test', 'cargo', ['test', '--quiet'], cwd, env)
    }
  }

  if (!clientChanged && !installerChanged && !serverChanged && !webChanged) {
    log('\n[VERIFY] ⊘ 变更不涉及可执行项目（仅文档/配置），跳过项目级检查')
  }

  const failed = results.filter((r) => !r.ok)
  log(`\n${'='.repeat(64)}\n[VERIFY] 汇总\n${'='.repeat(64)}`)
  for (const r of results) {
    const mark = r.skipped ? '⊘' : r.ok ? '✓' : '✗'
    log(`  ${mark} ${r.step} ${r.skipped ? '(skipped)' : `${r.duration}ms`}`)
  }
  if (failed.length > 0) {
    log(`\n[VERIFY] ✗ 失败项: ${failed.map((r) => r.step).join(', ')}`)
    process.exit(1)
  }
  log('\n[VERIFY] ✓ 全部通过')
}

main().catch((error) => {
  process.stderr.write(`[VERIFY] 异常: ${String(error)}\n`)
  process.exit(1)
})
