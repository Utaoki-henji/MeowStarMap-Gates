/**
 * 插件开发门禁
 *
 * 面向第三方插件工程（默认校验产品仓 examples/hello-plugin，也可 --plugin 指定）：
 *   1. manifest：宿主 zod schema + 引擎范围 + kind/type/slots
 *   2. 源码约束：不得 import 宿主源码/Electron/react-dom；不得占用 core: 前缀
 *   3. 构建：执行插件自己的 npm run build
 *   4. 激活：用桩 MSM_HOST 求值 IIFE，调用 activate，检查贡献与 slots 一致
 *   5. 打包：优先跑插件自己的 npm run pack；没有则用 fflate 按 manifest+dist 组包
 *   6. 安装：调用产品仓真实的 installFromZip 校验包结构/大小/路径安全
 *
 * 用法：
 *   node ../MeowStarMap-Gates/src/cli.mjs plugin [--repo <workspace>] [-- --plugin <dir>]
 */

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLIENT_ROOT, ROOT } from '../repo-root'

const EXAMPLE_DIR = path.join(CLIENT_ROOT, 'examples', 'hello-plugin')
const MAX_ZIP_BYTES = 20 * 1024 * 1024

function fail(message: string): never {
  console.error(`\n[PLUGIN-GATE] ✗ ${message}`)
  process.exit(1)
}

function ok(message: string): void {
  console.log(`[PLUGIN-GATE] ✓ ${message}`)
}

function argValue(name: string): string | undefined {
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name) return argv[i + 1]
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1)
  }
  return undefined
}

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

function run(command: string, args: string[], cwd: string, label: string): void {
  console.log(`[PLUGIN-GATE] ▶ ${label}`)
  const isCmd = process.platform === 'win32' && /\.cmd$/i.test(command)
  const result = isCmd
    ? spawnSync(process.env.COMSPEC || 'cmd.exe', ['/c', command, ...args], { cwd, stdio: 'inherit' })
    : spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) fail(`${label} 失败（exit ${result.status ?? 'unknown'}）`)
}

function npmRun(dir: string, script: string): void {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  run(npm, ['run', script], dir, `npm run ${script}`)
}

async function importClientModule<T>(relativePath: string): Promise<T> {
  const abs = path.join(CLIENT_ROOT, ...relativePath.split('/'))
  if (!existsSync(abs)) fail(`产品仓缺少插件校验依赖：${relativePath}`)
  return (await import(pathToFileURL(abs).href)) as T
}

interface ManifestModule {
  validateManifest(raw: unknown): Record<string, any>
  satisfiesEngine(range: string, version: string): boolean
}

interface InstallerModule {
  installFromZip(
    zipPath: string,
    store: unknown,
    options: { reservedNames: ReadonlySet<string> },
  ): Record<string, any>
}

interface StoreModule {
  ExternalPluginStore: new (rootDir: string) => { pluginDir(name: string): string }
}

async function makeZip(pluginDir: string, manifest: Record<string, any>, outFile: string): Promise<string> {
  const requireFromClient = createRequire(path.join(CLIENT_ROOT, 'package.json'))
  const fflatePath = requireFromClient.resolve('fflate')
  const fflate = (await import(pathToFileURL(fflatePath).href)) as {
    zipSync?: (data: Record<string, Uint8Array>) => Uint8Array
    strToU8?: (s: string) => Uint8Array
    default?: { zipSync: (data: Record<string, Uint8Array>) => Uint8Array; strToU8: (s: string) => Uint8Array }
  }
  const zipSync = fflate.zipSync ?? fflate.default?.zipSync
  const strToU8 = fflate.strToU8 ?? fflate.default?.strToU8
  if (!zipSync || !strToU8) fail('无法加载 fflate（产品仓依赖缺失）')

  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8')),
  }
  const distDir = path.join(pluginDir, 'dist')
  if (!existsSync(distDir)) fail('构建后缺少 dist/')
  for (const file of walkFiles(distDir)) {
    const rel = path.relative(pluginDir, file).split(path.sep).join('/')
    files[rel] = new Uint8Array(readFileSync(file))
  }
  writeFileSync(outFile, zipSync(files))
  const size = statSync(outFile).size
  if (size > MAX_ZIP_BYTES) fail(`插件包超过 20MB：${size}`)
  return outFile
}

function findPackedZip(pluginDir: string, name: string): string | null {
  const releaseDir = path.join(pluginDir, 'release')
  if (!existsSync(releaseDir)) return null
  const zips = readdirSync(releaseDir)
    .filter((f) => f.endsWith('.zip') && f.includes(name))
    .map((f) => path.join(releaseDir, f))
  if (zips.length === 0) return null
  zips.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return zips[0]!
}

function evaluateBundle(source: string, manifest: Record<string, any>) {
  const contributions = { pages: [] as any[], sidebars: [] as any[], views: [] as any[], themes: [] as any[] }
  const React = { createElement: () => null, useEffect: () => {}, useState: () => [null, () => {}] }
  const jsxRuntime = { jsx: () => null, jsxs: () => null, Fragment: Symbol('Fragment') }
  const sdk = {
    invoke: async () => [],
    thumbnailUrl: (filePath: string) => filePath,
    photoUrl: (filePath: string) => filePath,
  }
  const HOST = { React, jsxRuntime, sdk }
  let mod: any
  try {
    mod = new Function('MSM_HOST', `${source}\n;return typeof MSM_PLUGIN === 'undefined' ? undefined : MSM_PLUGIN`)(HOST)
  } catch (error) {
    fail(`插件脚本执行失败：${String(error)}`)
  }
  if (!mod || typeof mod.activate !== 'function') fail('插件未导出 activate(ctx)（检查 IIFE 全局名 MSM_PLUGIN）')

  const ctx = {
    manifest,
    registerPage: (page: any) => contributions.pages.push(page),
    registerSidebarEntry: (entry: any) => contributions.sidebars.push(entry),
    registerGalleryView: (view: any) => contributions.views.push(view),
    registerTheme: (theme: any) => contributions.themes.push(theme),
    invoke: sdk.invoke,
  }
  const result = mod.activate(ctx)
  if (result && typeof result.then === 'function') {
    return { contributions, promise: result as Promise<void> }
  }
  return { contributions, promise: Promise.resolve() }
}

async function main(): Promise<void> {
  const pluginArg = argValue('--plugin')
  const pluginDir = pluginArg ? path.resolve(pluginArg) : EXAMPLE_DIR
  console.log(`[PLUGIN-GATE] workspace: ${ROOT}`)
  console.log(`[PLUGIN-GATE] plugin: ${pluginDir}`)

  if (!existsSync(path.join(pluginDir, 'manifest.json'))) fail(`缺少 manifest.json：${pluginDir}`)
  const jsonManifest = JSON.parse(readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'))
  const { validateManifest, satisfiesEngine } = await importClientModule<ManifestModule>(
    'src/shared/plugin-kernel/manifest.ts',
  )
  let manifest: Record<string, any>
  try {
    manifest = validateManifest(jsonManifest)
  } catch (error) {
    fail(`manifest 校验失败：${String(error)}`)
  }
  ok('manifest 通过宿主 schema')

  const clientPkg = JSON.parse(readFileSync(path.join(CLIENT_ROOT, 'package.json'), 'utf8'))
  if (!satisfiesEngine(manifest.engines.meowStarMap, clientPkg.version)) {
    fail(`引擎范围不匹配：插件要求 ${manifest.engines.meowStarMap}，当前客户端 ${clientPkg.version}`)
  }
  if (manifest.kind !== 'extension' || manifest.type !== 'renderer') {
    fail('第三方插件必须是 kind=extension、type=renderer')
  }
  ok(`引擎范围兼容（${manifest.engines.meowStarMap} / ${clientPkg.version}）`)

  // 源码约束（存在 src/ 时检查；dist-only 插件跳过）
  const srcDir = path.join(pluginDir, 'src')
  if (existsSync(srcDir)) {
    const offenders: string[] = []
    for (const file of walkFiles(srcDir).filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f))) {
      const text = readFileSync(file, 'utf8')
      const rel = path.relative(pluginDir, file)
      if (/from\s+['"](?:@shared\/|electron(?:['"/])|react-dom(?:['"/]))/.test(text)) {
        offenders.push(`${rel}: 不得 import 宿主源码 / Electron / react-dom`)
      }
      if (/id\s*:\s*['"]core:/.test(text)) {
        offenders.push(`${rel}: 第三方插件不得占用 core: 前缀`)
      }
    }
    if (offenders.length > 0) fail(`源码约束不通过：\n  ${offenders.join('\n  ')}`)
    ok('源码未引用宿主/Electron/react-dom，也未占用 core: 前缀')
  }

  // 构建
  const pkgPath = path.join(pluginDir, 'package.json')
  const pluginPkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {}
  if (pluginPkg.scripts?.build) {
    npmRun(pluginDir, 'build')
  } else if (!existsSync(path.join(pluginDir, 'dist'))) {
    fail('没有 build 脚本，且不存在 dist/')
  }
  const entryPath = path.join(pluginDir, ...String(manifest.entry).split('/'))
  if (!existsSync(entryPath)) fail(`manifest.entry 指向的文件不存在：${manifest.entry}`)
  ok(`构建产物存在（${manifest.entry}）`)

  // 激活冒烟
  const source = readFileSync(entryPath, 'utf8')
  if (/react-dom|ReactDOM|react\.production/.test(source)) {
    fail('构建产物疑似打入了 React/ReactDOM（应只引用 MSM_HOST 注入的运行时）')
  }
  const { contributions, promise } = evaluateBundle(source, manifest)
  await promise
  ok('activate(ctx) 执行成功')

  const slots = new Set<string>(manifest.slots ?? [])
  const pageIds = contributions.pages.map((p) => p.id)
  const viewIds = contributions.views.map((v) => v.id)
  if (pageIds.some((id) => String(id).startsWith('core:'))) fail('registerPage 使用了 core: 前缀')
  if (viewIds.some((id) => String(id).startsWith('core:'))) fail('registerGalleryView 使用了 core: 前缀')
  if (contributions.pages.length > 0 && !slots.has('page')) fail('注册了页面但 manifest.slots 未声明 page')
  if (contributions.sidebars.length > 0 && !slots.has('sidebar.entry')) {
    fail('注册了侧边栏入口但 manifest.slots 未声明 sidebar.entry')
  }
  if (contributions.views.length > 0 && !slots.has('gallery.view')) {
    fail('注册了图库视图但 manifest.slots 未声明 gallery.view')
  }
  ok(
    `贡献与 slots 一致（pages=${contributions.pages.length}, sidebars=${contributions.sidebars.length}, views=${contributions.views.length}, themes=${contributions.themes.length}）`,
  )

  // 打包 + 安装
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'msm-plugin-gate-'))
  try {
    let zipPath: string | null = null
    if (pluginPkg.scripts?.pack) {
      npmRun(pluginDir, 'pack')
      zipPath = findPackedZip(pluginDir, manifest.name)
      if (!zipPath) fail('npm run pack 执行后未在 release/ 找到插件 zip')
    } else {
      zipPath = await makeZip(pluginDir, manifest, path.join(tmp, `${manifest.name}.zip`))
    }
    ok(`插件包就绪（${path.relative(pluginDir, zipPath)}）`)

    const installer = await importClientModule<InstallerModule>('src/main/plugins/installer.ts')
    const storeModule = await importClientModule<StoreModule>('src/main/plugins/external-store.ts')
    const store = new storeModule.ExternalPluginStore(path.join(tmp, 'plugins'))
    const installed = installer.installFromZip(zipPath, store, { reservedNames: new Set() })
    if (installed.name !== manifest.name) fail('安装后的插件名与 manifest 不一致')
    ok(`真实 installFromZip 安装通过（${installed.name}@${installed.version}）`)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }

  console.log('\n[PLUGIN-GATE] ✓ 插件门禁全部通过')
}

main().catch((error) => {
  console.error(`[PLUGIN-GATE] 异常：${String(error)}`)
  process.exit(1)
})
