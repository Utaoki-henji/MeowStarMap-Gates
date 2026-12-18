import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLIENT_ROOT, ROOT, isProjectRoot, isWorkspaceRoot } from '../src/repo-root'

describe('repo-root：monorepo 解析', () => {
  it('当前目标解析到 workspace 根，并派生客户端根', () => {
    expect(ROOT).toBeTruthy()
    expect(CLIENT_ROOT.startsWith(ROOT)).toBe(true)
    if (CLIENT_ROOT !== ROOT) {
      expect(path.basename(CLIENT_ROOT)).toBe('meow-star-map')
    }
    expect(isWorkspaceRoot(ROOT)).toBe(true)
  })

  it('后台拆分后 isProjectRoot 只按项目目录是否存在判断', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'msm-gates-project-'))
    try {
      const server = path.join(root, 'server')
      expect(isProjectRoot(server)).toBe(false)
      mkdirSync(server, { recursive: true })
      writeFileSync(path.join(server, 'package.json'), '{"name":"server"}')
      expect(isProjectRoot(server)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('识别临时 monorepo 结构', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'msm-gates-root-'))
    try {
      const client = path.join(root, 'meow-star-map')
      mkdirSync(path.join(client, 'src', 'main'), { recursive: true })
      writeFileSync(path.join(client, 'package.json'), '{"name":"x"}')
      expect(isWorkspaceRoot(root)).toBe(true)
      expect(isWorkspaceRoot(client)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
