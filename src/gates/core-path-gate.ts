/**
 * 核心路径授权闸门（提交面 diff 判定）
 *
 * 受保护范围对齐产品仓 AGENTS.md「宿主架构只读」：除架构开发者本人外，
 * 他人/AI 不得直接改宿主代码；确需改动时先提 issue，授权后在 diff 里带一行
 * `// @core-change: <本次真实原因>`（或 CSS 用 `/* @core-change: ... *\/`）。
 *
 * 用法：
 *   tsx src/gates/core-path-gate.ts            # 工作区 diff
 *   tsx src/gates/core-path-gate.ts --staged   # 暂存区 diff
 *   tsx src/gates/core-path-gate.ts a.ts b.ts  # 仅检查指定文件（客户端相对路径）
 *
 * 退出码：0 通过/跳过；1 存在违规。
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CLIENT_ROOT, ROOT, clientRelativePath } from '../repo-root'

/** 客户端内的宿主架构路径（相对 meow-star-map/） */
export const PROTECTED_DIRS = [
  'src/main',
  'src/preload',
  'src/renderer',
  'src/shared/contracts',
  'src/shared/plugin-kernel',
  'src/shared/plugin-sdk',
  'src/shared/theme',
  'plugins-builtin/core-ui',
] as const

export const PROTECTED_GLOBS = [
  'src/main/**/*.{ts,tsx,css}',
  'src/preload/**/*.{ts,tsx,css}',
  'src/renderer/**/*.{ts,tsx,css}',
  'src/shared/contracts/**/*.{ts,tsx,css}',
  'src/shared/plugin-kernel/**/*.{ts,tsx,css}',
  'src/shared/plugin-sdk/**/*.{ts,tsx,css}',
  'src/shared/theme/**/*.{ts,tsx,css}',
  'plugins-builtin/core-ui/**/*.{ts,tsx,css}',
] as const

/** 批量初始化占位文案：任何新增授权注释都不得再使用（避免恒真前置条件回归） */
export const BATCH_INIT_REASON = '核心路径保护规则初始化'

const AUTH_COMMENT_RE = /^\s*(?:\/\/|\/\*|<!--)\s*@core-change:\s?(.*?)(?:\*\/|-->)?\s*$/

export interface ParsedDiff {
  added: string[]
  removed: string[]
  isNewFile: boolean
  isDeleted: boolean
}

export interface DiffAnalysis {
  substantive: boolean
  addedAuthReasons: string[]
  removedAuthCount: number
  isNewFile: boolean
  isDeleted: boolean
}

export type GateViolationType = 'missing-auth' | 'empty-reason' | 'batch-text'

export interface GateEntry {
  path: string
  status: string
  analysis: DiffAnalysis
}

export interface GateViolation {
  path: string
  type: GateViolationType
  reason?: string
}

/**
 * 判定客户端相对路径是否受保护。
 * 测试文件、`__tests__/` 与 `.d.ts` 豁免；`plugins-builtin/core-ui` 的样式与组件都在范围内。
 */
export function isProtectedPath(p: string): boolean {
  const normalized = p.replace(/\\/g, '/')
  if (!/\.(ts|tsx|css)$/.test(normalized)) return false
  if (normalized.endsWith('.d.ts')) return false
  const segments = normalized.split('/')
  if (segments.some((s) => s === '__tests__')) return false
  const base = segments[segments.length - 1]
  if (/\.test\.tsx?$/.test(base) || /\.spec\.tsx?$/.test(base)) return false
  const dir = segments.slice(0, -1).join('/')
  return (PROTECTED_DIRS as readonly string[]).some(
    (d) => dir === d || dir.startsWith(`${d}/`),
  )
}

export function parseUnifiedDiff(diffText: string): ParsedDiff {
  const added: string[] = []
  const removed: string[] = []
  let isNewFile = false
  let isDeleted = false
  let inHunk = false

  for (const rawLine of diffText.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (!inHunk) {
      if (line.startsWith('@@')) inHunk = true
      else if (line.startsWith('new file mode')) isNewFile = true
      else if (line.startsWith('deleted file mode')) isDeleted = true
      continue
    }
    if (line.startsWith('@@')) continue
    if (line.startsWith('\\')) continue
    if (line.startsWith('+')) added.push(line.slice(1))
    else if (line.startsWith('-')) removed.push(line.slice(1))
  }
  return { added, removed, isNewFile, isDeleted }
}

export function extractAuthReason(rawLine: string): string | null {
  const line = rawLine
    .replace(/^[+-]/, '')
    .replace(/^\uFEFF/, '')
    .replace(/\r$/, '')
  const match = line.match(AUTH_COMMENT_RE)
  if (!match) return null
  return match[1].trim()
}

export function analyzeProtectedDiff(diffText: string): DiffAnalysis {
  const parsed = parseUnifiedDiff(diffText)
  let substantive = false
  const addedAuthReasons: string[] = []
  let removedAuthCount = 0
  const isBlank = (content: string): boolean => content.replace(/^\uFEFF/, '').trim() === ''

  for (const line of parsed.added) {
    const reason = extractAuthReason(line)
    if (reason !== null) {
      addedAuthReasons.push(reason)
      continue
    }
    if (!isBlank(line)) substantive = true
  }
  for (const line of parsed.removed) {
    if (extractAuthReason(line) !== null) {
      removedAuthCount++
      continue
    }
    if (!isBlank(line)) substantive = true
  }
  return {
    substantive,
    addedAuthReasons,
    removedAuthCount,
    isNewFile: parsed.isNewFile,
    isDeleted: parsed.isDeleted,
  }
}

export function evaluateGate(entries: GateEntry[]): GateViolation[] {
  const violations: GateViolation[] = []
  for (const entry of entries) {
    if (entry.status === 'D' || entry.analysis.isDeleted) continue
    const { substantive, addedAuthReasons } = entry.analysis
    if (substantive && addedAuthReasons.length === 0) {
      violations.push({ path: entry.path, type: 'missing-auth' })
    }
    for (const reason of addedAuthReasons) {
      if (reason === '') violations.push({ path: entry.path, type: 'empty-reason' })
      else if (reason === BATCH_INIT_REASON) {
        violations.push({ path: entry.path, type: 'batch-text', reason })
      }
    }
  }
  return violations
}

interface GitResult {
  status: number | null
  stdout: string
  stderr: string
}

interface ChangeTarget {
  /** workspace 相对路径（git 口径） */
  path: string
  /** 客户端相对路径（用于 isProtectedPath） */
  clientPath: string
  status: string
  isUntracked: boolean
}

function runGit(literalArgs: readonly string[]): GitResult {
  const result = spawnSync('git', [...literalArgs], {
    cwd: ROOT,
    encoding: 'utf-8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function gitOk(result: GitResult, label: string): string {
  if (result.status !== 0) {
    console.error(`[CORE-GATE] ✗ git ${label} 失败：${result.stderr.trim()}`)
    process.exit(1)
  }
  return result.stdout
}

function resolveClientPath(input: string): { path: string; clientPath: string } | null {
  const normalized = input.replace(/\\/g, '/')
  const asWorkspace = clientRelativePath(normalized)
  if (asWorkspace !== null) return { path: normalized, clientPath: asWorkspace }
  if (isProtectedPath(normalized)) {
    const workspace = CLIENT_ROOT === ROOT ? normalized : `${CLIENT_ROOT.slice(ROOT.length + 1)}/${normalized}`
    return { path: workspace.replace(/\\/g, '/'), clientPath: normalized }
  }
  return null
}

function gitNameStatus(staged: boolean, base: string | null): ChangeTarget[] {
  const range = base ? `${base}...HEAD` : null
  const output = staged
    ? gitOk(runGit(['diff', '--cached', '--name-status', '--diff-filter=ACMR']), 'diff --cached --name-status')
    : range
      ? gitOk(runGit(['diff', range, '--name-status', '--diff-filter=ACMR']), `diff ${range} --name-status`)
      : gitOk(runGit(['diff', 'HEAD', '--name-status', '--diff-filter=ACMR']), 'diff HEAD --name-status')
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const fields = line.split('\t')
      const workspacePath = fields[fields.length - 1] ?? ''
      const status = fields[0]?.charAt(0) ?? 'M'
      const clientPath = clientRelativePath(workspacePath)
      return { path: workspacePath, status, isUntracked: false, clientPath: clientPath ?? '' }
    })
    .filter((t) => t.path !== '' && t.clientPath !== '')
    .filter((t) => isProtectedPath(t.clientPath))
}

function collectTargets(staged: boolean, positional: string[], base: string | null): ChangeTarget[] {
  if (positional.length > 0) {
    return positional
      .map(resolveClientPath)
      .filter((target): target is { path: string; clientPath: string } => target !== null)
      .filter((target) => isProtectedPath(target.clientPath))
      .map((target) => ({ ...target, status: 'M', isUntracked: false }))
  }
  const targets = gitNameStatus(staged, base)
  if (!staged && !base) {
    const untracked = gitOk(runGit(['ls-files', '--others', '--exclude-standard']), 'ls-files --others')
      .split('\n')
      .filter(Boolean)
    for (const workspacePath of untracked) {
      const clientPath = clientRelativePath(workspacePath)
      if (clientPath && isProtectedPath(clientPath)) {
        targets.push({ path: workspacePath, clientPath, status: 'A', isUntracked: true })
      }
    }
  }
  return targets
}

function readUntrackedAsDiff(workspacePath: string): string {
  const content = readFileSync(resolve(ROOT, workspacePath), 'utf-8')
  return content
    .split('\n')
    .map((line) => `+${line.replace(/\r$/, '')}`)
    .join('\n')
}

/** 架构开发者身份（默认本人，可用 MSM_CORE_OWNER_EMAIL 覆盖，逗号分隔） */
const DEFAULT_OWNER_EMAILS = ['julys08@163.com', 'Utaoki-henji@users.noreply.github.com']

function ownerEmails(): string[] {
  const fromEnv = process.env.MSM_CORE_OWNER_EMAIL?.trim()
  const raw = fromEnv ? fromEnv.split(',') : DEFAULT_OWNER_EMAILS
  return raw.map((email) => email.trim().toLowerCase()).filter(Boolean)
}

/** 分支内所有触及该路径的提交是否都由架构开发者本人提交 */
function ownerAuthored(workspacePath: string, base: string, owners: readonly string[]): boolean {
  const out = gitOk(
    runGit(['log', '--format=%ae', `${base}..HEAD`, '--', workspacePath]),
    `log ${base}..HEAD -- ${workspacePath}`,
  )
  const emails = out
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean)
  return emails.length > 0 && emails.every((email) => owners.includes(email))
}

function getDiffText(target: ChangeTarget, staged: boolean, base: string | null): string {
  if (target.isUntracked) return readUntrackedAsDiff(target.path)
  const range = base ? `${base}...HEAD` : null
  const diff = staged
    ? gitOk(runGit(['diff', '--cached', '--', target.path]), `diff --cached -- ${target.path}`)
    : range
      ? gitOk(runGit(['diff', range, '--', target.path]), `diff ${range} -- ${target.path}`)
      : gitOk(runGit(['diff', 'HEAD', '--', target.path]), `diff HEAD -- ${target.path}`)
  if (diff.trim() === '' && !staged && !base) return readUntrackedAsDiff(target.path)
  return diff
}

function describeViolation(v: GateViolation): string {
  switch (v.type) {
    case 'missing-auth':
      return '实质改动缺少本次授权：需在同批 diff 中新增一行 "@core-change: <本次真实原因>"'
    case 'empty-reason':
      return '@core-change 注释缺少变更原因'
    case 'batch-text':
      return `@core-change 原因不得使用批量占位文案「${v.reason}」，请替换为本次真实原因`
  }
}

function main(): void {
  const args = process.argv.slice(2)
  const staged = args.includes('--staged')
  const baseIndex = args.indexOf('--base')
  const base = baseIndex >= 0 ? (args[baseIndex + 1] ?? null) : null
  const positional = args.filter((a, i) => !a.startsWith('--') && i !== baseIndex + 1)
  const modeLabel = staged ? '暂存区 diff' : base ? `分支 diff (${base}...HEAD)` : '工作区 diff'

  console.log(`[CORE-GATE] ▶ 核心路径授权闸门（${modeLabel}判定）`)
  const targets = collectTargets(staged, positional, base)
  if (targets.length === 0) {
    console.log('[CORE-GATE] ⊘ 本次变更不涉及核心路径受保护文件，跳过')
    process.exit(0)
  }

  // 分支模式：架构开发者本人的提交视为已授权；他人的宿主改动仍要求 @core-change 或提 issue。
  let effective = targets
  if (base) {
    const owners = ownerEmails()
    const ownerOnly = targets.filter((target) => ownerAuthored(target.path, base, owners))
    effective = targets.filter((target) => !ownerOnly.includes(target))
    if (ownerOnly.length > 0) {
      console.log(
        `[CORE-GATE] ✓ ${ownerOnly.length} 个受保护文件的提交来自架构开发者（${owners.join(' / ')}），视为已授权`,
      )
    }
  }
  if (effective.length === 0) {
    console.log('[CORE-GATE] ✓ 核心路径改动均由架构开发者提交，通过')
    process.exit(0)
  }

  const entries: GateEntry[] = effective.map((target) => ({
    path: target.clientPath,
    status: target.status,
    analysis: analyzeProtectedDiff(getDiffText(target, staged, base)),
  }))
  const violations = evaluateGate(entries)
  if (violations.length > 0) {
    for (const v of violations) console.log(`[CORE-GATE] ✗ ${v.path} — ${describeViolation(v)}`)
    console.log(`[CORE-GATE] ✗ 闸门未通过：${violations.length} 处违规（${modeLabel}）`)
    console.log(
      '[CORE-GATE] 宿主架构只允许架构开发者本人改动；确需改动请先在 issue 中获授权，并在同批 diff 顶部加 "@core-change: <真实原因>"。',
    )
    process.exit(1)
  }
  console.log(`[CORE-GATE] ✓ 核心路径授权闸门通过（${targets.length} 个受保护文件）`)
  process.exit(0)
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('core-path-gate.ts')) {
  main()
}
