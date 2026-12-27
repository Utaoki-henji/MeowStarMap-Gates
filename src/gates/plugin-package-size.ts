/**
 * 插件本体体积规范。
 *
 * 口径：门禁实际产出的插件安装包（zip）大小——优先取插件 `npm run pack` 的产物，
 * 否则取门禁按 manifest + dist 自行组包的 zip；不按源码目录或解压后体积计算。
 * 规则：≤ 20MB 通过；> 20MB 警告但不阻断；> 50MB 直接失败并阻断门禁。
 * 阈值可注入，便于单测覆盖边界而无需在仓库提交大文件。
 */
import { statSync } from 'node:fs'

export const PLUGIN_PACKAGE_WARN_BYTES = 20 * 1024 * 1024
export const PLUGIN_PACKAGE_FAIL_BYTES = 50 * 1024 * 1024

export interface PluginPackageSizeLimits {
  warnBytes: number
  failBytes: number
}

export type PluginPackageSizeLevel = 'ok' | 'warn' | 'error'

export interface PluginPackageSizeResult {
  sizeBytes: number
  sizeText: string
  level: PluginPackageSizeLevel
  message: string
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)}MB`
}

/** 同时给出原始字节数与 MB 值，方便日志对照 */
export function formatBytes(bytes: number): string {
  return `${bytes}B（${formatMegabytes(bytes)}）`
}

export function checkPluginPackageSize(
  sizeBytes: number,
  limits: Partial<PluginPackageSizeLimits> = {},
): PluginPackageSizeResult {
  const warnBytes = limits.warnBytes ?? PLUGIN_PACKAGE_WARN_BYTES
  const failBytes = limits.failBytes ?? PLUGIN_PACKAGE_FAIL_BYTES
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new Error(`非法插件包大小：${sizeBytes}`)
  }
  if (!Number.isFinite(warnBytes) || !Number.isFinite(failBytes) || warnBytes < 0 || failBytes < warnBytes) {
    throw new Error(`插件体积阈值配置非法：warn=${warnBytes} fail=${failBytes}`)
  }
  const sizeText = formatBytes(sizeBytes)
  const ruleText = `≤${formatMegabytes(warnBytes)} 通过，>${formatMegabytes(warnBytes)} 警告，>${formatMegabytes(failBytes)} 阻断`
  if (sizeBytes > failBytes) {
    return {
      sizeBytes,
      sizeText,
      level: 'error',
      message: `插件本体大小 ${sizeText}，超过 ${formatMegabytes(failBytes)} 硬上限，门禁阻断（规范：${ruleText}）`,
    }
  }
  if (sizeBytes > warnBytes) {
    return {
      sizeBytes,
      sizeText,
      level: 'warn',
      message: `插件本体大小 ${sizeText}，超过 ${formatMegabytes(warnBytes)} 建议上限，警告但不阻断（规范：${ruleText}）`,
    }
  }
  return {
    sizeBytes,
    sizeText,
    level: 'ok',
    message: `插件本体大小 ${sizeText}，符合体积规范（${ruleText}）`,
  }
}

export function checkPluginPackageFile(
  filePath: string,
  limits: Partial<PluginPackageSizeLimits> = {},
): PluginPackageSizeResult {
  return checkPluginPackageSize(statSync(filePath).size, limits)
}
