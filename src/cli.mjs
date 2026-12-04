#!/usr/bin/env node
/**
 * MeowStarMap-Gates 门禁 CLI —— 只用于「向主仓库提交 PR 前的硬性检查」。
 *
 * 用法：
 *   node ../MeowStarMap-Gates/src/cli.mjs <gate> [--repo <path>] [-- <透传参数>]
 *   node ../MeowStarMap-Gates/src/cli.mjs all  [--repo <path>]   # PR 前的完整门禁
 *
 * 设计：CLI 不 import 门禁实现，而是以子进程方式运行 src/gates/*.ts（经本包 tsx），
 * 这样每个门禁保持「可以单独跑」的形态，失败退出码原样透传。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const GATE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const GATES = {
  verify: { file: 'verify-changes.ts', desc: '按变更范围校验客户端/后台/前端/安装器 + 核心路径闸门' },
  'verify:staged': { file: 'verify-changes.ts', args: ['--staged'], desc: '只按暂存区改动决定校验范围' },
  'verify:full': { file: 'verify-changes.ts', args: ['--all'], desc: '全项目校验（PR 前；核心路径按 upstream/main...HEAD）' },
  'core-gate': { file: 'core-path-gate.ts', desc: '宿主架构核心路径 @core-change 授权闸门（工作区 diff）' },
  'core-gate:staged': { file: 'core-path-gate.ts', args: ['--staged'], desc: '暂存区核心路径授权闸门（pre-commit）' },
  'docs:links': { file: 'check-md-links.ts', desc: '被跟踪 Markdown 的相对链接与锚点' },
  plugin: { file: 'plugin-gate.ts', desc: '插件门禁：manifest/源码/构建/activate/打包/真实安装' },
}

/** `all`：PR 前完整门禁；遇到失败即停。 */
const ALL = ['docs:links', 'verify:full', 'plugin']

/** 组合门禁（当前无） */
const COMBOS = {}

function usage() {
  const lines = [
    'MeowStarMap-Gates 门禁（可选项目；只在向主仓库提交 PR 前跑）',
    '',
    '用法:',
    '  node ../MeowStarMap-Gates/src/cli.mjs <gate|all> [--repo <path>] [-- <参数>]',
    '',
    '门禁:',
  ]
  for (const [name, g] of Object.entries(GATES)) lines.push(`  ${name.padEnd(18)} ${g.desc}`)
  lines.push('  all                PR 前完整门禁（推荐）')
  lines.push('')
  lines.push('目标仓库: workspace 根（含 meow-star-map/ 的 monorepo，或旧单仓）；--repo <path> 或 MEOWSTARMAP_GATE_TARGET_REPO，缺省从当前目录向上查找。')
  return lines.join('\n')
}

function parse(argv) {
  let repo
  let gate
  const passthrough = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      passthrough.push(...argv.slice(i + 1))
      break
    }
    if (a === '--repo') {
      repo = argv[++i]
      continue
    }
    if (a.startsWith('--repo=')) {
      repo = a.slice('--repo='.length)
      continue
    }
    if (!gate) {
      gate = a
      continue
    }
    passthrough.push(a)
  }
  return { gate, repo, passthrough }
}

function localBin(name) {
  const dir = path.join(GATE_ROOT, 'node_modules', '.bin')
  const names = process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`, name] : [name]
  for (const n of names) {
    const c = path.join(dir, n)
    if (fs.existsSync(c)) return c
  }
  return null
}

function buildCommand(file, args) {
  const tsx = localBin('tsx')
  if (tsx) {
    // Windows 的 .cmd 不能直接 spawn，经 cmd.exe /c 转发（不用 shell:true，避免参数被拼接）
    if (process.platform === 'win32' && /\.cmd$/i.test(tsx)) {
      return { cmd: process.env.COMSPEC || 'cmd.exe', cmdArgs: ['/c', tsx, file, ...args] }
    }
    return { cmd: tsx, cmdArgs: [file, ...args] }
  }
  return { cmd: process.execPath, cmdArgs: ['--import', 'tsx', file, ...args] }
}

function runGate(name, { repo, passthrough }) {
  const gate = GATES[name]
  if (!gate) throw new Error(`未知门禁: ${name}`)
  const file = path.join(GATE_ROOT, 'src', 'gates', gate.file)
  if (!fs.existsSync(file)) throw new Error(`门禁实现缺失: ${file}`)
  const args = [...(gate.args ?? []), ...passthrough]

  const env = { ...process.env }
  if (repo) env.MEOWSTARMAP_GATE_TARGET_REPO = path.resolve(repo)

  const { cmd, cmdArgs } = gate.node
    ? { cmd: process.execPath, cmdArgs: [file, ...args] }
    : buildCommand(file, args)

  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, {
      cwd: repo ? path.resolve(repo) : process.cwd(),
      env,
      stdio: 'inherit',
    })
    child.on('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)))
    child.on('error', (err) => {
      process.stderr.write(`[gates] 启动失败: ${err.message}\n`)
      resolve(1)
    })
  })
}

async function main() {
  const { gate, repo, passthrough } = parse(process.argv.slice(2))
  if (!gate || gate === 'help' || gate === '--help' || gate === '-h') {
    process.stdout.write(usage() + '\n')
    return gate ? 0 : 1
  }

  const started = Date.now()
  const plan = gate === 'all' ? ALL : COMBOS[gate] ? COMBOS[gate] : [gate]
  if (!(gate === 'all' || COMBOS[gate] || GATES[gate])) throw new Error(`未知门禁: ${gate}`)
  for (const name of plan) {
    const label = plan.length > 1 ? `${gate} -> ${name}` : name
    process.stdout.write(`\n[gates] > ${label}\n`)
    const t0 = Date.now()
    const code = await runGate(name, { repo, passthrough: gate === 'all' ? [] : passthrough })
    if (code !== 0) {
      process.stderr.write(`\n[gates] x ${label} 失败（exit ${code}，${Date.now() - t0}ms）\n`)
      return typeof code === 'number' ? code : 1
    }
    process.stdout.write(`[gates] ok ${label} 通过（${Date.now() - t0}ms）\n`)
  }
  process.stdout.write(`\n[gates] ok 全部通过（${plan.length} 项，${Date.now() - started}ms）\n`)
  return 0
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`[gates] ${err.message}\n`)
    process.exit(1)
  },
)
