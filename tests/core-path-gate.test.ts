import { describe, expect, it } from 'vitest'
import {
  BATCH_INIT_REASON,
  analyzeProtectedDiff,
  evaluateGate,
  extractAuthReason,
  isProtectedPath,
  parseUnifiedDiff,
  type GateEntry
} from '../src/gates/core-path-gate'

function diffFor(path: string, lines: string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    '@@ -1,2 +1,3 @@',
    ' // 既有注释',
    ...lines,
    ''
  ].join('\n')
}

function entry(path: string, diff: string, status = 'M'): GateEntry {
  return { path, status, analysis: analyzeProtectedDiff(diff) }
}

describe('isProtectedPath：宿主架构范围', () => {
  it('主进程 / preload / renderer / 契约 / 插件内核 / 内置 UI 都在范围内', () => {
    for (const p of [
      'src/main/index.ts',
      'src/preload/index.ts',
      'src/renderer/src/App.tsx',
      'src/shared/contracts/index.ts',
      'src/shared/plugin-kernel/manifest.ts',
      'src/shared/plugin-sdk/index.ts',
      'src/shared/theme/registry.ts',
      'plugins-builtin/core-ui/AboutPage.tsx',
      'src/renderer/src/theme/tokens.css'
    ]) {
      expect(isProtectedPath(p), p).toBe(true)
    }
  })

  it('测试、__tests__、.d.ts 与非宿主目录豁免', () => {
    for (const p of [
      'src/main/telemetry/reporter.test.ts',
      'src/shared/contracts/__tests__/media.test.ts',
      'src/renderer/src/env.d.ts',
      'plugins/hello-plugin/src/index.jsx',
      'plugins/nikki-decoder-plugin/src/background.ts',
      'scripts/verify-release-artifacts.mjs',
      'package.json'
    ]) {
      expect(isProtectedPath(p), p).toBe(false)
    }
  })
})

describe('diff 解析与授权注释', () => {
  it('区分实质改动与授权注释', () => {
    const diff = diffFor('src/main/index.ts', [
      '+// @core-change: 接入新契约通道',
      '+const next = 2'
    ])
    const analysis = analyzeProtectedDiff(diff)
    expect(analysis.substantive).toBe(true)
    expect(analysis.addedAuthReasons).toEqual(['接入新契约通道'])
  })

  it('CSS 授权注释同样可识别', () => {
    expect(extractAuthReason('/* @core-change: 调整日夜令牌 */')).toBe('调整日夜令牌')
    expect(extractAuthReason('// @core-change:')).toBe('')
  })

  it('仅空行与授权注释不算实质改动', () => {
    const diff = diffFor('src/main/index.ts', ['+', '+// @core-change: 只补注释'])
    expect(analyzeProtectedDiff(diff).substantive).toBe(false)
  })

  it('删除文件跳过', () => {
    const diff = ['deleted file mode 100644', '@@ -1 +0,0 @@', '-const x = 1'].join('\n')
    expect(parseUnifiedDiff(diff).isDeleted).toBe(true)
    expect(evaluateGate([entry('src/main/old.ts', diff, 'D')])).toEqual([])
  })
})

describe('evaluateGate', () => {
  it('实质改动缺少授权 ⇒ missing-auth', () => {
    const violations = evaluateGate([
      entry('src/main/index.ts', diffFor('src/main/index.ts', ['+const next = 2']))
    ])
    expect(violations).toEqual([{ path: 'src/main/index.ts', type: 'missing-auth' }])
  })

  it('授权原因为空 / 批量占位 ⇒ 违规', () => {
    const empty = evaluateGate([
      entry('src/main/index.ts', diffFor('src/main/index.ts', ['+// @core-change:', '+const x = 1']))
    ])
    expect(empty.map((v) => v.type)).toEqual(['empty-reason'])

    const batch = evaluateGate([
      entry(
        'src/main/index.ts',
        diffFor('src/main/index.ts', [`+// @core-change: ${BATCH_INIT_REASON}`, '+const x = 1'])
      )
    ])
    expect(batch.map((v) => v.type)).toEqual(['batch-text'])
  })

  it('实质改动 + 有效授权 ⇒ 通过', () => {
    const violations = evaluateGate([
      entry(
        'src/main/index.ts',
        diffFor('src/main/index.ts', ['+// @core-change: 修复退出时序', '+const x = 1'])
      )
    ])
    expect(violations).toEqual([])
  })
})
