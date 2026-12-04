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

/** 门禁名 -> { file, args, desc } */
const GATES = {
  verify: { file: 'verify-changes.ts', desc: '全量校验（typecheck + eslint + prettier + 相关单测 + 核心路径闸门）' },
  'verify:staged': { file: 'verify-changes.ts', args: ['--staged'], desc: '只校验暂存区改动' },
  'core-gate': { file: 'core-path-gate.ts', args: ['--staged'], desc: '核心路径 @core-change 授权闸门' },
  'docs:links': { file: 'check-md-links.ts', desc: 'Markdown 相对链接与锚点' },
  'docs:versions': { file: 'check-doc-versions.ts', desc: '文档版本号与 README/package.json 一致' },
  'docs:changelog': { file: 'check-changelog-release.ts', desc: 'CHANGELOG 发布片段与版本一致' },
  'i18n:keys': { file: 'check-i18n-keys.ts', desc: 'i18n key 集合与 zh-CN 基线一致' },
  'i18n:guard': { file: 'i18n-guard.ts', desc: 'i18n 硬编码守门（白名单基线）' },
  'preview:drift': { file: 'check-preview-drift.ts', desc: 'preview.html 与渲染层漂移' },
  doctor: { file: 'doctor.ts', desc: '环境体检' },
  'dist:check': { file: 'pre-dist-check.ts', desc: '打包前产物检查' },
  'dist:asar': { file: 'pre-dist-check.ts', args: ['--verify-asar'], desc: 'dist 产物 asar 内容校验' },
  'release:verify': { file: 'verify-release-artifacts.mjs', node: true, args: ['--require-nsis'], desc: '发布产物校验（NSIS）' },
  'nikkisync:verify': { file: 'verify-nikkisync-link.ts', desc: 'NikkiSync 链接与外部依赖校验' },
  'ci:linux': {
    file: 'host-profile.ts',
    args: ['--profile', 'ci-linux'],
    desc: '按 CI（ubuntu-latest）宿主语义跑产品测试面（配置归门禁仓）',
  },
  'posix-host': {
    file: 'host-profile.ts',
    args: ['--profile', 'posix-host'],
    desc: '按 POSIX 宿主语义（不带 ci 装置）跑产品测试面',
  },
}

/** `all`：PR 前完整门禁，顺序对齐历史 CI；遇到失败即停。 */
const ALL = [
  'i18n:keys',
  'i18n:guard',
  'docs:links',
  'docs:versions',
  'docs:changelog',
  'core-gate',
  'verify',
]

/** 打包链路的组合门禁（原 `npm run pre-dist-check` 的三段） */
const COMBOS = {
  'pre-dist': ['dist:check', 'docs:versions', 'docs:changelog'],
}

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
  lines.push('目标仓库: --repo <path> 或环境变量 MEOWSTARMAP_GATE_TARGET_REPO，缺省从当前目录向上查找。')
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
