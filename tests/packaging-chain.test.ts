import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { computeUnpackedManifest } from '../src/gates/unpacked-manifest.mjs'
import { resolveRepoRoot } from '../src/repo-root'

const root = resolveRepoRoot(import.meta.url)
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}
const workflow = fs.readFileSync(path.join(root, '.github/workflows/build.yml'), 'utf8')

describe('发布链契约', () => {
  // 打包前检查 / asar 校验 / 严格发布校验都是门禁（本项目），已从产品仓构建链里摘除：
  // 构建只管构建，硬性校验在提 PR 时跑 `npm run gate:all`。
  it.each(['dist', 'dist:win', 'dist:win:installer'])(`%s 不含门禁步骤（门禁已外置）`, (name) => {
    expect(pkg.scripts[name]).not.toContain('pre-dist-check')
    expect(pkg.scripts[name]).not.toContain('verify:dist')
    expect(pkg.scripts[name]).toContain('electron-builder')
  })

  it('完整 Windows 链仍在安装器生成后记录同源标识', () => {
    expect(pkg.scripts['dist:win']).toContain('build-installer.mjs --record-nsis-identity')
    expect(pkg.scripts['dist:win']).not.toContain('verify:release')
  })

  it('E2E 副本写入诊断文件时 canonical 树哈希不变且日志保留', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-isolation-'))
    try {
      const canonical = path.join(temp, 'release/win-unpacked')
      const copy = path.join(temp, 'copy/win-unpacked')
      fs.mkdirSync(path.join(canonical, 'resources'), { recursive: true })
      fs.writeFileSync(path.join(canonical, 'resources/app.asar'), 'asar')
      fs.cpSync(canonical, copy, { recursive: true })
      const before = computeUnpackedManifest(canonical)
      fs.mkdirSync(path.join(copy, 'Diagnostics'), { recursive: true })
      fs.writeFileSync(path.join(copy, 'Diagnostics/diag.log'), 'kept')
      fs.writeFileSync(path.join(copy, 'install-manifest.json'), '{}')
      expect(computeUnpackedManifest(canonical)).toEqual(before)
      expect(computeUnpackedManifest(copy).unpackedTreeSha256).not.toBe(before.unpackedTreeSha256)
      expect(fs.readFileSync(path.join(copy, 'Diagnostics/diag.log'), 'utf8')).toBe('kept')
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('CI 不再承担门禁：产物校验挪到提 PR 前，CI 只保留打包与 E2E', () => {
    expect(workflow).toContain('MEOWSTARMAP_E2E_PACKAGED_DIR: .cache/e2e-packaged/win-unpacked')
    expect(workflow).not.toContain('npm run verify:dist')
    expect(workflow).not.toContain('npm run verify:release')
    expect(workflow).toContain('NikkiGallery-Gates')
  })
})
