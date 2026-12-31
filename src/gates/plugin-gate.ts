/**
 * 插件开发门禁
 *
 * 面向第三方插件工程（默认校验产品仓 plugins/hello-plugin，也可 --plugin 指定）：
 *   1. manifest：宿主 zod schema + 引擎范围 + kind=extension / type（renderer|hybrid|main-process）
 *   2. 源码约束：不得 import 宿主源码/Electron/react-dom；不得占用 core: 前缀
 *   3. 构建：执行插件自己的 npm run build，校验入口与后台入口产物存在
 *   4. 激活：renderer/hybrid 用桩 MSM_HOST 求值 IIFE 并检查贡献与 slots 一致；hybrid/main-process 校验后台入口导出
 *   5. 打包：优先跑插件自己的 npm run pack；没有则用 fflate 按 manifest + dist/入口组包
 *   6. 体积规范：以产出的插件 zip 为准，>20MB 警告但不阻断，>50MB 失败阻断
 *   7. 安装：调用产品仓真实的 installFromZip 校验包结构/大小/路径安全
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
import { checkPluginPackageFile } from './plugin-package-size'

const DEFAULT_PLUGIN_DIR = path.join(CLIENT_ROOT, 'plugins', 'hello-plugin')
const MAX_PLUGIN_ICON_BYTES = 512 * 1024

/** 宿主菜单图标注册表（见 App.tsx menuIcon），未知名称会静默回落默认图标 */
const KNOWN_MENU_ICONS = new Set(['settings', 'chart', 'map', 'store', 'shield'])
/** 宿主维护的菜单分组（见 shell/menu.ts HOST_GROUPS） */
const KNOWN_MENU_GROUPS = new Set(['settings'])
/** 宿主强制校验的权限白名单 */
const KNOWN_PERMISSIONS = new Set([
  'net.request',
  'net.ws',
  'net.listen',
  'net.probe',
  'net.p2p',
  'library.read',
  'library.write',
  'library.delete',
  'library.import',
  'files.read',
  'files.write',
  'handlers.call',
  'identity',
  'ai.infer',
  'paper.read',
])

/** 源代码里的能力调用 → 清单权限；用于发现漏声明与过度索取 */
const CAPABILITY_RULES: ReadonlyArray<{ permission: string; pattern: RegExp }> = [
  { permission: 'net.request', pattern: /\bnet\s*\.\s*request\b/ },
  { permission: 'net.ws', pattern: /\bnet\s*\.\s*ws\b/ },
  { permission: 'net.listen', pattern: /\bnet\s*\.\s*serve\b/ },
  { permission: 'net.probe', pattern: /\bnet\s*\.\s*probe\b/ },
  { permission: 'net.p2p', pattern: /\bnet\s*\.\s*p2p\b/ },
  { permission: 'library.read', pattern: /\blibrary\s*\.\s*(?:list|get|getMany|count)\b/ },
  { permission: 'library.write', pattern: /\blibrary\s*\.\s*(?:trash|restore|rename|transfer)\b/ },
  { permission: 'library.delete', pattern: /\blibrary\s*\.\s*(?:permanentDelete|emptyTrash)\b/ },
  { permission: 'library.import', pattern: /\blibrary\s*\.\s*import\b/ },
  { permission: 'files.read', pattern: /\bfiles\s*\.\s*(?:list|stat|readBase64)\b/ },
  { permission: 'files.write', pattern: /\bfiles\s*\.\s*(?:writeBase64|appendBase64|remove)\b/ },
  { permission: 'handlers.call', pattern: /\bhandlers\s*\.\s*callOther\b/ },
  { permission: 'identity', pattern: /\bctx\s*\.\s*identity\b/ },
  { permission: 'ai.infer', pattern: /\bai\s*\.\s*run\b/ },
  { permission: 'paper.read', pattern: /\bpaper\s*\.\s*(?:notebook|suitList)\b/ },
]

function fail(message: string): never {
  console.error(`\n[PLUGIN-GATE] ✗ ${message}`)
  process.exit(1)
}

function ok(message: string): void {
  console.log(`[PLUGIN-GATE] ✓ ${message}`)
}

const warnings: string[] = []

function warn(message: string): void {
  warnings.push(message)
  console.warn(`[PLUGIN-GATE] ⚠ ${message}`)
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function collectCodeFiles(
  pluginDir: string,
  entryPath: string | null,
  backgroundPath: string | null,
): string[] {
  const srcDir = path.join(pluginDir, 'src')
  if (existsSync(srcDir)) {
    return walkFiles(srcDir).filter((file) => /\.(?:ts|tsx|js|jsx|mjs)$/.test(file))
  }
  return [...new Set([entryPath, backgroundPath].filter((file): file is string => Boolean(file)))]
}

function scanCapabilities(files: string[]): {
  permissions: Set<string>
  usesServe: boolean
  registersHandlers: boolean
} {
  const permissions = new Set<string>()
  let usesServe = false
  let registersHandlers = false
  for (const file of files) {
    const source = stripComments(readFileSync(file, 'utf8'))
    for (const rule of CAPABILITY_RULES) {
      if (rule.pattern.test(source)) permissions.add(rule.permission)
    }
    if (/\bnet\s*\.\s*serve\b/.test(source)) usesServe = true
    if (/\bhandlers\s*\.\s*register\b/.test(source)) registersHandlers = true
  }
  return { permissions, usesServe, registersHandlers }
}

function checkManifestIcon(pluginDir: string, manifest: Record<string, any>): void {
  if (!manifest.icon) {
    warn('未声明 manifest.icon（插件管理页使用默认图标）')
    return
  }
  const iconPath = resolvePluginFile(pluginDir, String(manifest.icon))
  if (!iconPath) fail(`manifest.icon 指向的文件不存在：${manifest.icon}`)
  const stat = statSync(iconPath)
  if (!stat.isFile()) fail(`manifest.icon 不是文件：${manifest.icon}`)
  if (stat.size > MAX_PLUGIN_ICON_BYTES) {
    fail(`插件图标超过 ${MAX_PLUGIN_ICON_BYTES / 1024}KB 上限：${manifest.icon}`)
  }
  ok(`manifest.icon 存在（${manifest.icon}，${stat.size}B）`)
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

function findBundledModelFiles(pluginDir: string): string[] {
  const ignored = new Set(['node_modules', '.git', '.idea', 'release'])
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name)) walk(path.join(dir, entry.name))
      } else if (entry.isFile() && /\.(?:onnx|pt|pth|safetensors|gguf|tflite)$/i.test(entry.name)) {
        found.push(path.relative(pluginDir, path.join(dir, entry.name)).replace(/\\/g, '/'))
      }
    }
  }
  walk(pluginDir)
  return found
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
  validatePluginSettingsDeclaration(raw: unknown): unknown
  satisfiesEngine(range: string, version: string): boolean
}

interface InstallerModule {
  installFromZip(
    zipPath: string,
    store: unknown,
    options: { reservedNames: ReadonlySet<string>; signature: unknown },
  ): Record<string, any>
}

interface StoreModule {
  ExternalPluginStore: new (rootDir: string) => { pluginDir(name: string): string; rootDir?: string }
}

interface SignatureModule {
  PluginAuthorKeyStore: new (filePath: string) => unknown
}

function resolvePluginFile(pluginDir: string, relative: string): string | null {
  const direct = path.join(pluginDir, ...relative.split('/'))
  if (existsSync(direct)) return direct
  const underDist = path.join(pluginDir, 'dist', ...relative.split('/'))
  if (existsSync(underDist)) return underDist
  return null
}

function hasActivateExport(source: string): boolean {
  return /(?:export\s+(?:async\s+)?function\s+activate\b|export\s+(?:const|let|var)\s+activate\b|export\s*\{[^}]*\bactivate\b|exports\.activate\s*=)/.test(
    source,
  )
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
  if (existsSync(distDir)) {
    for (const file of walkFiles(distDir)) {
      const rel = path.relative(pluginDir, file).split(path.sep).join('/')
      files[rel] = new Uint8Array(readFileSync(file))
    }
  }
  const required: string[] = []
  if (manifest.type !== 'main-process' && manifest.entry) required.push(String(manifest.entry))
  if (manifest.background?.entry) required.push(String(manifest.background.entry))
  if (manifest.icon) required.push(String(manifest.icon))
  for (const rel of required) {
    if (files[rel]) continue
    const file = resolvePluginFile(pluginDir, rel)
    if (!file) fail(`构建后缺少 ${rel}`)
    files[rel] = new Uint8Array(readFileSync(file))
  }
  if (Object.keys(files).length <= 1) fail('构建后没有可打包产物')
  writeFileSync(outFile, zipSync(files))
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

function createElementStub(): any {
  const element: any = {
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    className: '',
    textContent: '',
    innerHTML: '',
    attributes: [],
    clientWidth: 1280,
    clientHeight: 800,
    appendChild() {
      return element
    },
    append() {},
    remove() {},
    setAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null
    },
    querySelectorAll() {
      return []
    },
    getContext() {
      return null
    },
    cloneNode() {
      return createElementStub()
    },
  }
  return element
}

function createDomStub(): any {
  const documentElement = createElementStub()
  const head = createElementStub()
  const body = createElementStub()
  const documentStub: any = {
    documentElement,
    head,
    body,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => createElementStub(),
    addEventListener() {},
    removeEventListener() {},
    execCommand() {},
  }
  return documentStub
}

function evaluateBundle(source: string, manifest: Record<string, any>) {
  const contributions = {
    pages: [] as any[],
    sidebars: [] as any[],
    views: [] as any[],
    themes: [] as any[],
    settings: [] as any[],
    mediaActions: [] as any[],
    widgets: [] as any[],
  }
  const React = { createElement: () => null, useEffect: () => {}, useState: () => [null, () => {}] }
  const jsxRuntime = { jsx: () => null, jsxs: () => null, Fragment: Symbol('Fragment') }
  const ReactDOM = { createPortal: (children: any) => children }
  const ReactDOMClient = { createRoot: () => ({ render() {}, unmount() {} }) }
  const sdk = {
    invoke: async () => [],
    thumbnailUrl: (filePath: string) => filePath,
    photoUrl: (filePath: string) => filePath,
  }
  const HOST = { React, jsxRuntime, ReactDOM, ReactDOMClient, sdk }
  const documentStub = createDomStub()
  const navigatorStub = { userAgent: 'meowstarmap-gates', platform: 'Win32', maxTouchPoints: 0 }
  class ImageStub {
    src = ''
    crossOrigin: string | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 0
    naturalHeight = 0
    width = 0
    height = 0
    style: Record<string, unknown> = {}
    decode = async () => {}
    addEventListener() {}
    removeEventListener() {}
  }
  const windowStub: any = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    devicePixelRatio: 1,
    location: { reload() {}, href: '' },
    navigator: navigatorStub,
    document: documentStub,
    Image: ImageStub,
    open: () => null,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  documentStub.defaultView = windowStub
  let mod: any
  try {
    const factory = new Function(
      'MSM_HOST',
      'window',
      'document',
      'navigator',
      'localStorage',
      'getComputedStyle',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'MutationObserver',
      'HTMLElement',
      'HTMLImageElement',
      'HTMLLinkElement',
      'Image',
      `${source}\n;return typeof MSM_PLUGIN === 'undefined' ? undefined : MSM_PLUGIN`,
    )
    mod = factory(
      HOST,
      windowStub,
      documentStub,
      navigatorStub,
      { getItem: () => null, setItem() {}, removeItem() {} },
      () => ({ getPropertyValue: () => '', color: '' }),
      () => 0,
      () => {},
      class {
        observe() {}
        disconnect() {}
      },
      class {},
      class {},
      class {},
      ImageStub,
    )
  } catch (error) {
    fail(`插件脚本执行失败：${String(error)}`)
  }
  if (!mod || typeof mod.activate !== 'function') fail('插件未导出 activate(ctx)（检查 IIFE 全局名 MSM_PLUGIN）')

  const ctx = {
    manifest,
    registerPage: (page: any) => contributions.pages.push(page),
    registerSidebarEntry: (entry: any) => contributions.sidebars.push(entry),
    registerGalleryView: (view: any) => contributions.views.push(view),
    registerSettingsSection: (section: any) => contributions.settings.push(section),
    registerMediaAction: (action: any) => contributions.mediaActions.push(action),
    registerPageWidget: (widget: any) => contributions.widgets.push(widget),
    registerTheme: (theme: any) => contributions.themes.push(theme),
    invoke: sdk.invoke,
    storage: {
      get: async () => null,
      set: async () => {},
      remove: async () => {},
    },
    ui: {
      openOverlay: () => '',
      closeOverlay: () => {},
      openMediaDetail: () => {},
      motion: {
        get: () => ({ mode: 'auto', effective: 'full', groups: {}, level: () => 'full' }),
        subscribe: () => () => {},
        durations: {},
      },
    },
    net: {
      request: async () => ({ ok: false, status: 0, headers: {}, body: '' }),
      p2p: {
        connect: async () => {
          throw new Error('门禁桩未提供真实 P2P')
        },
      },
    },
    secrets: { set: async () => {}, remove: async () => {}, has: async () => false },
    handlers: { call: async () => null, callOther: async () => null },
    events: { on: () => () => {} },
    install: {
      requestPackage: async () => {
        throw new Error('门禁桩未提供真实安装请求')
      },
    },
  }
  const result = mod.activate(ctx)
  if (result && typeof result.then === 'function') {
    return { contributions, promise: result as Promise<void> }
  }
  return { contributions, promise: Promise.resolve() }
}

async function main(): Promise<void> {
  const pluginArg = argValue('--plugin')
  const pluginDir = pluginArg ? path.resolve(pluginArg) : DEFAULT_PLUGIN_DIR
  console.log(`[PLUGIN-GATE] workspace: ${ROOT}`)
  console.log(`[PLUGIN-GATE] plugin: ${pluginDir}`)

  if (!existsSync(path.join(pluginDir, 'manifest.json'))) fail(`缺少 manifest.json：${pluginDir}`)
  const jsonManifest = JSON.parse(readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'))
  const {
    validateManifest,
    validatePluginSettingsDeclaration,
    satisfiesEngine,
  } = await importClientModule<ManifestModule>('src/shared/plugin-kernel/manifest.ts')
  let manifest: Record<string, any>
  try {
    manifest = validateManifest(jsonManifest)
  } catch (error) {
    fail(`manifest 校验失败：${String(error)}`)
  }
  try {
    validatePluginSettingsDeclaration(jsonManifest.settings)
  } catch (error) {
    fail(`manifest.settings 声明校验失败：${error instanceof Error ? error.message : String(error)}`)
  }
  ok('manifest 通过宿主 schema（含 settings 声明校验）')

  const clientPkg = JSON.parse(readFileSync(path.join(CLIENT_ROOT, 'package.json'), 'utf8'))
  if (!satisfiesEngine(manifest.engines.meowStarMap, clientPkg.version)) {
    fail(`引擎范围不匹配：插件要求 ${manifest.engines.meowStarMap}，当前客户端 ${clientPkg.version}`)
  }
  if (manifest.kind !== 'extension') fail('第三方插件必须是 kind=extension')
  if (manifest.background?.mode === 'scheduled' && !manifest.background.schedule) {
    fail('scheduled 模式必须声明 schedule.intervalMinutes；仅 handler 按需调用请使用 mode: on-demand')
  }
  if (!['renderer', 'hybrid', 'main-process'].includes(manifest.type)) {
    fail(`不支持的插件类型：${manifest.type}`)
  }
  const hasRenderer = manifest.type === 'renderer' || manifest.type === 'hybrid'
  const hasBackground = manifest.type === 'hybrid' || manifest.type === 'main-process'
  ok(`引擎范围兼容（${manifest.engines.meowStarMap} / ${clientPkg.version}，type=${manifest.type}）`)

  const slots = new Set<string>(manifest.slots ?? [])
  const declaredSlots = Array.isArray(manifest.slots) ? manifest.slots.map(String) : []
  if (new Set(declaredSlots).size !== declaredSlots.length) {
    fail(`manifest.slots 存在重复声明：${declaredSlots.join(', ')}`)
  }
  const declaredPermissions = Array.isArray(manifest.permissions)
    ? manifest.permissions.map(String)
    : []
  if (new Set(declaredPermissions).size !== declaredPermissions.length) {
    fail(`manifest.permissions 存在重复声明：${declaredPermissions.join(', ')}`)
  }

  // 源码约束（存在 src/ 时检查；dist-only 插件跳过）
  const srcDir = path.join(pluginDir, 'src')
  if (existsSync(srcDir)) {
    const offenders: string[] = []
    for (const file of walkFiles(srcDir).filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f))) {
      const text = readFileSync(file, 'utf8')
      const rel = path.relative(pluginDir, file)
      if (/from\s+['"](?:@shared\/|electron(?:['"/]))/.test(text)) {
        offenders.push(`${rel}: 不得 import 宿主源码 / Electron`)
      }
      if (/id\s*:\s*['"]core:/.test(text)) {
        offenders.push(`${rel}: 第三方插件不得占用 core: 前缀`)
      }
      if (/\b(?:onnxruntime-(?:web|node)|@tensorflow\/tfjs|@xenova\/transformers|node-llama-cpp)\b/.test(text)) {
        offenders.push(`${rel}: 不得内置端侧推理引擎，请使用宿主 ctx.ai`)
      }
    }
    if (offenders.length > 0) fail(`源码约束不通过：\n  ${offenders.join('\n  ')}`)
    ok('源码未引用宿主源码/Electron，也未占用 core: 前缀')
  }

  // 构建
  const pkgPath = path.join(pluginDir, 'package.json')
  const pluginPkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {}
  if (pluginPkg.scripts?.build) npmRun(pluginDir, 'build')

  const entryPath = hasRenderer ? resolvePluginFile(pluginDir, String(manifest.entry)) : null
  if (hasRenderer && !entryPath) fail(`manifest.entry 指向的文件不存在：${manifest.entry}`)
  const backgroundEntry = hasBackground ? String(manifest.background?.entry ?? 'background.js') : null
  const backgroundPath = backgroundEntry ? resolvePluginFile(pluginDir, backgroundEntry) : null
  if (backgroundEntry && !backgroundPath) fail(`后台入口指向的文件不存在：${backgroundEntry}`)
  const builtLabels = [
    ...(hasRenderer ? [String(manifest.entry)] : []),
    ...(backgroundEntry ? [backgroundEntry] : []),
  ]
  if (builtLabels.length === 0) fail('插件没有可用入口产物')
  ok(`构建产物存在（${builtLabels.join('、')}）`)
  checkManifestIcon(pluginDir, manifest)

  const bundledModels = findBundledModelFiles(pluginDir)
  if (bundledModels.length > 0) {
    fail(
      `插件不得自带端侧模型权重：${bundledModels.join('、')}；请在 manifest 中声明 ai.tasks + ai.infer 权限，通过宿主 ctx.ai 统一入口使用宿主管理的模型`
    )
  }
  const codeFiles = collectCodeFiles(pluginDir, entryPath, backgroundPath)
  const capabilities = scanCapabilities(codeFiles)
  const unknownPermissions = declaredPermissions.filter((permission) => !KNOWN_PERMISSIONS.has(permission))
  if (unknownPermissions.length > 0) {
    fail(`manifest.permissions 包含未知权限：${unknownPermissions.join(', ')}`)
  }
  if (capabilities.usesServe && (manifest.listeners?.length ?? 0) === 0) {
    fail('后台使用了 ctx.net.serve 但 manifest.listeners 未声明监听器')
  }
  if (capabilities.registersHandlers && !slots.has('main.handlers')) {
    fail('后台注册了 handler 但 manifest.slots 未声明 main.handlers')
  }
  if (manifest.background?.afterScan && !capabilities.registersHandlers) {
    fail('manifest.background.afterScan 声明了扫描后任务但后台未注册 handler')
  }
  const missingPermissions = [...capabilities.permissions].filter(
    (permission) => !declaredPermissions.includes(permission),
  )
  if (missingPermissions.length > 0) {
    fail(`插件使用了未声明的权限：${missingPermissions.join(', ')}`)
  }
  const unusedPermissions = declaredPermissions.filter(
    (permission) => !capabilities.permissions.has(permission),
  )
  if (unusedPermissions.length > 0) {
    fail(`manifest.permissions 声明了未使用的权限（过度索取）：${unusedPermissions.join(', ')}`)
  }
  ok(
    `权限声明与代码使用一致（${declaredPermissions.length > 0 ? declaredPermissions.join(', ') : '无额外权限'}）`,
  )

  let contributions = {
    pages: [] as any[],
    sidebars: [] as any[],
    views: [] as any[],
    themes: [] as any[],
    settings: [] as any[],
    mediaActions: [] as any[],
    widgets: [] as any[],
  }
  if (hasRenderer && entryPath) {
    const source = readFileSync(entryPath, 'utf8')
    if (
      /__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED|ReactCurrentDispatcher|ReactCurrentOwner|react\.production|react-dom\.production|react\.development\.js/.test(
        source,
      )
    ) {
      fail('构建产物疑似打入了 React/ReactDOM（应通过 MSM_HOST 注入运行时）')
    }
    const evaluated = evaluateBundle(source, manifest)
    contributions = evaluated.contributions
    await evaluated.promise
    ok('renderer activate(ctx) 执行成功')
  }
  if (hasBackground && backgroundPath) {
    const backgroundSource = readFileSync(backgroundPath, 'utf8')
    if (!hasActivateExport(backgroundSource)) fail('后台入口未导出 activate(ctx)')
    ok('后台入口导出 activate(ctx)')
  }

  if (hasRenderer) {
    for (const page of contributions.pages) {
      if (!page?.id || !page?.title || typeof page?.component !== 'function') {
        fail('registerPage 缺少 id/title/component')
      }
      const menu = page.menu
      if (menu && !menu.hidden) {
        if (!menu.icon) {
          fail(
            `页面 ${page.id} 的菜单缺少 icon（可用：${[...KNOWN_MENU_ICONS].join(' / ')}）`,
          )
        }
        if (!KNOWN_MENU_ICONS.has(String(menu.icon))) {
          fail(
            `页面 ${page.id} 的菜单图标未知：${menu.icon}（可用：${[...KNOWN_MENU_ICONS].join(' / ')}）`,
          )
        }
        if (menu.parent && !KNOWN_MENU_GROUPS.has(String(menu.parent))) {
          fail(`页面 ${page.id} 的菜单分组未知：${menu.parent}`)
        }
      }
    }
    for (const view of contributions.views) {
      if (!view?.id || !view?.label || typeof view?.component !== 'function') {
        fail('registerGalleryView 缺少 id/label/component')
      }
    }
    for (const section of contributions.settings) {
      if (!section?.id || !section?.title || typeof section?.component !== 'function') {
        fail('registerSettingsSection 缺少 id/title/component')
      }
    }
    if (contributions.settings.length > 0) {
      warn('使用了已弃用的 registerSettingsSection（settings.section），请改用 manifest.settings 声明设置项')
    }
    for (const action of contributions.mediaActions) {
      if (!action?.id || !action?.label || typeof action?.run !== 'function') {
        fail('registerMediaAction 缺少 id/label/run')
      }
    }
    for (const widget of contributions.widgets) {
      if (!widget?.id || !widget?.pageId || typeof widget?.component !== 'function') {
        fail('registerPageWidget 缺少 id/pageId/component')
      }
      if (widget.size !== undefined && !['auto', 'full'].includes(String(widget.size))) {
        fail(`页面小组件 ${widget.id} 的 size 非法：${widget.size}（可选 auto / full）`)
      }
    }
    for (const theme of contributions.themes) {
      if (!theme?.id || !theme?.label) fail('registerTheme 缺少 id/label')
    }
    const contributionGroups = [
      ['页面', contributions.pages, 'page'],
      ['侧边栏入口', contributions.sidebars, 'sidebar.entry'],
      ['图库视图', contributions.views, 'gallery.view'],
      ['设置分区', contributions.settings, 'settings.section'],
      ['媒体动作', contributions.mediaActions, 'media.actions'],
      ['页面小组件', contributions.widgets, 'page.widget'],
    ] as const
    for (const [label, items] of contributionGroups) {
      if (items.some((item: any) => String(item?.id ?? '').startsWith('core:'))) {
        fail(`${label}贡献使用了 core: 前缀`)
      }
    }
    for (const [label, items, slot] of contributionGroups) {
      if (items.length > 0 && !slots.has(slot)) {
        fail(`注册了${label}但 manifest.slots 未声明 ${slot}`)
      }
    }
    ok(
      `贡献与 slots 一致（pages=${contributions.pages.length}, sidebars=${contributions.sidebars.length}, views=${contributions.views.length}, themes=${contributions.themes.length}, settings=${contributions.settings.length}, mediaActions=${contributions.mediaActions.length}, widgets=${contributions.widgets.length}）`,
    )
  }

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
    const sizeCheck = checkPluginPackageFile(zipPath)
    if (sizeCheck.level === 'error') fail(sizeCheck.message)
    if (sizeCheck.level === 'warn') warn(sizeCheck.message)
    ok(`插件包就绪（${path.relative(pluginDir, zipPath)}，${sizeCheck.sizeText}）`)

    const installer = await importClientModule<InstallerModule>('src/main/plugins/installer.ts')
    const storeModule = await importClientModule<StoreModule>('src/main/plugins/external-store.ts')
    const signatureModule = await importClientModule<SignatureModule>('src/main/plugins/signature.ts')
    const store = new storeModule.ExternalPluginStore(path.join(tmp, 'plugins'))
    const installed = installer.installFromZip(zipPath, store, {
      reservedNames: new Set(['meow-star-map.core-ui', 'nikki.decoder']),
      signature: {
        authorKeys: new signatureModule.PluginAuthorKeyStore(path.join(tmp, 'author-keys.json')),
        marketplaceKeys: new Map<string, Buffer>(),
      },
    })
    if (installed.name !== manifest.name) fail('安装后的插件名与 manifest 不一致')
    ok(`真实 installFromZip 安装通过（${installed.name}@${installed.version}）`)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }

  const warningSummary = warnings.length > 0 ? `（${warnings.length} 条警告）` : ''
  console.log(`\n[PLUGIN-GATE] ✓ 插件门禁全部通过${warningSummary}`)
  for (const message of warnings) console.log(`[PLUGIN-GATE] ⚠ 警告：${message}`)
}

main().catch((error) => {
  console.error(`[PLUGIN-GATE] 异常：${String(error)}`)
  process.exit(1)
})
