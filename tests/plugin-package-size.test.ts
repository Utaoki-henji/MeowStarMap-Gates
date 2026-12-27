import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PLUGIN_PACKAGE_FAIL_BYTES,
  PLUGIN_PACKAGE_WARN_BYTES,
  checkPluginPackageFile,
  checkPluginPackageSize,
  formatBytes,
} from '../src/gates/plugin-package-size'

const MB = 1024 * 1024

describe('插件本体体积规范（20MB 警告 / 50MB 阻断）', () => {
  it('默认阈值为 20MB 与 50MB', () => {
    expect(PLUGIN_PACKAGE_WARN_BYTES).toBe(20 * MB)
    expect(PLUGIN_PACKAGE_FAIL_BYTES).toBe(50 * MB)
  })

  it('20MB 以内通过且无警告', () => {
    for (const size of [0, 1, 10 * MB, 20 * MB]) {
      const result = checkPluginPackageSize(size)
      expect(result.level).toBe('ok')
      expect(result.message).toContain('符合体积规范')
    }
  })

  it('边界：恰好 20MB 通过，20MB+1 警告不阻断，不超过 50MB 仍是警告', () => {
    expect(checkPluginPackageSize(20 * MB).level).toBe('ok')
    for (const size of [20 * MB + 1, 30 * MB, 50 * MB]) {
      const result = checkPluginPackageSize(size)
      expect(result.level).toBe('warn')
      expect(result.message).toContain('警告但不阻断')
      expect(result.message).toContain('20.00MB')
    }
  })

  it('边界：恰好 50MB 警告，50MB+1 直接报错阻断', () => {
    expect(checkPluginPackageSize(50 * MB).level).toBe('warn')
    for (const size of [50 * MB + 1, 80 * MB]) {
      const result = checkPluginPackageSize(size)
      expect(result.level).toBe('error')
      expect(result.message).toContain('门禁阻断')
      expect(result.message).toContain('50.00MB')
    }
  })

  it('按 zip 文件实际字节数应用默认阈值（临时文件，不提交大文件）', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'msm-gates-size-'))
    const file = path.join(dir, 'plugin.zip')
    try {
      writeFileSync(file, Buffer.from([0]))
      const check = (bytes: number) => {
        truncateSync(file, bytes)
        return checkPluginPackageFile(file)
      }
      expect(check(20 * MB).level).toBe('ok')
      expect(check(20 * MB + 1).level).toBe('warn')
      expect(check(50 * MB).level).toBe('warn')
      expect(check(50 * MB + 1).level).toBe('error')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('支持注入阈值并校验非法配置', () => {
    expect(checkPluginPackageSize(15, { warnBytes: 10, failBytes: 20 }).level).toBe('warn')
    expect(checkPluginPackageSize(25, { warnBytes: 10, failBytes: 20 }).level).toBe('error')
    expect(() => checkPluginPackageSize(15, { warnBytes: 20, failBytes: 10 })).toThrow('阈值配置非法')
  })

  it('formatBytes 同时输出字节数与 MB', () => {
    expect(formatBytes(0)).toBe('0B（0.00MB）')
    expect(formatBytes(20 * MB)).toBe('20971520B（20.00MB）')
  })
})
