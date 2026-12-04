#!/usr/bin/env node
/**
 * 宿主语义复现门禁：用门禁仓自己的 vitest 配置（ci-linux / posix-host）跑产品仓的测试面。
 *
 * 这两个 profile 是**约束**——「同一批用例在 CI 宿主语义下是否仍然成立」，
 * 因此配置归门禁仓所有；产品仓只留被复用的测试装置（tests/*.setup.ts 与 mocks）。
 *
 * 用法（任意目录）：
 *   node <gate>/src/gates/host-profile.ts --profile ci-linux -- <vitest 透传参数>
 * 产品仓脚本入口：
 *   npm run gate -- ci:linux -- src/shared/xxx.test.ts
 */
import { spawn } from 'node:child_process'
import path from 'node:path'

import { resolveRepoRoot, GATE_ROOT } from '../repo-root'

const PROFILES = {
  'ci-linux': 'vitest.ci-linux.config.ts',
  'posix-host': 'vitest.posix-host.config.ts',
} as const

type Profile = keyof typeof PROFILES

function parseArgs(argv: string[]): { profile: Profile; rest: string[] } {
  let profile: Profile | undefined
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--profile') {
      const value = argv[++i]
      if (value !== 'ci-linux' && value !== 'posix-host') {
        throw new Error(`未知 profile：${value ?? '(缺少值)'}；可选 ci-linux | posix-host`)
      }
      profile = value
      continue
    }
    rest.push(a)
  }
  if (!profile) throw new Error('缺少 --profile <ci-linux|posix-host>')
  return { profile, rest }
}

async function main(): Promise<void> {
  const { profile, rest } = parseArgs(process.argv.slice(2))
  const root = resolveRepoRoot(import.meta.url)
  const config = path.join(GATE_ROOT, 'config', PROFILES[profile])

  console.log(`[host-profile] env=${profile} root=${root}`)
  const child = spawn(
    process.platform === 'win32' ? 'cmd.exe' : 'npx',
    process.platform === 'win32'
      ? ['/c', 'npx', 'vitest', 'run', '--root', root, '--config', config, ...rest]
      : ['vitest', 'run', '--root', root, '--config', config, ...rest],
    { cwd: root, stdio: 'inherit', env: { ...process.env, VITEST_HOST_PROFILE: profile } },
  )

  const code = await new Promise<number>((resolve) => {
    child.on('exit', (c) => resolve(c ?? 1))
  })
  process.exit(code)
}

main().catch((err: unknown) => {
  console.error(`[host-profile] ✖ ${(err as Error).message}`)
  process.exit(1)
})
