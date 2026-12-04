/**
 * POSIX 宿主（**不带装置**）复现配置 —— 归门禁仓所有，**不进 CI**。
 *
 * 跑法（产品仓根）：`node ../NikkiGallery-Gates/src/cli.mjs posix-host -- <路径过滤>`
 *
 * 与 ci-linux 同构：从产品仓 `vitest.config.ts` 派生，只叠 posix 宿主 setup。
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
      setupFiles: ['./tests/setup.ts', './tests/posix-host.setup.ts'],
    },
  }
})
