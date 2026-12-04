/**
 * CI（ubuntu-latest）宿主模拟配置 —— 归门禁仓所有，**不进 CI**。
 *
 * 跑法（产品仓根）：`node ../NikkiGallery-Gates/src/cli.mjs ci:linux -- <路径过滤>`
 *
 * 刻意不复制一份测试作用域，而是从产品仓 `vitest.config.ts` 派生，再只追加 CI 装置 setup：
 * 复制 glob 会与真实 CI 面漂移。coverage 块整块去掉：模拟态读数不代表 CI 读数。
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { defineConfig } from 'vitest/config'

import { resolveRepoRoot } from '../src/repo-root'

const ROOT = resolveRepoRoot(import.meta.url)

export default defineConfig(async () => {
  // 产品仓 vitest.config.ts 是 CJS 语义（vitest 默认以 CJS 打包配置，用 `__dirname`）；
  // 这里以 ESM 动态 import 它，先补一个指向产品根的 `__dirname`，否则报 not defined。
  ;(globalThis as { __dirname?: string }).__dirname = ROOT
  const base = await import(pathToFileURL(path.join(ROOT, 'vitest.config.ts')).href)
  const baseConfig = (base.default ?? base) as Record<string, unknown>
  const baseTest = (baseConfig.test as Record<string, unknown> | undefined) ?? {}
  // 留一个 `coverage: undefined` 会让 vitest 读到 undefined.enabled
  const testWithoutCoverage = Object.fromEntries(
    Object.entries(baseTest).filter(([key]) => key !== 'coverage'),
  )
  const baseAlias = ((baseConfig.resolve as { alias?: Record<string, string> } | undefined)?.alias ??
    {}) as Record<string, string>

  return {
    ...baseConfig,
    root: ROOT,
    resolve: {
      alias: Object.entries(baseAlias).map(([find, replacement]) => ({ find, replacement })),
    },
    test: {
      ...testWithoutCoverage,
      setupFiles: ['./tests/setup.ts', './tests/ci-linux.setup.ts'],
    },
  }
})
