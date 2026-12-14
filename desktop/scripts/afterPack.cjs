/**
 * afterPack：在没有管理员权限 / 没有 winCodeSign 解压权限的 Windows 机器上，
 * 用随项目自带的 rcedit 给 PulsePlayer.exe 写入图标与版本信息。
 *
 * 背景：electron-builder 默认会下载 winCodeSign-2.6.0.7z，其中含 macOS 的符号链接
 * （darwin/10.12/lib/*.dylib）。普通用户没有 SeCreateSymbolicLinkPrivilege，
 * 7za 解压会报 “Cannot create symbolic link” 并整体失败。
 * 因此 electron-builder.yml 里设了 win.signAndEditExecutable: false，改由本脚本完成。
 */
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  const projectDir = context.packager.projectDir
  const exe = path.join(context.appOutDir, 'PulsePlayer.exe')
  const icon = path.join(projectDir, 'build', 'icon.ico')
  const rcedit = path.join(projectDir, 'build', 'tools', 'rcedit-x64.exe')

  if (!fs.existsSync(exe)) {
    console.log(`[afterPack] 跳过：未找到 ${exe}`)
    return
  }
  if (!fs.existsSync(rcedit)) {
    console.log(`[afterPack] 跳过：未找到 ${rcedit}`)
    return
  }

  const args = [
    exe,
    '--set-version-string', 'FileDescription', 'PulsePlayer 音乐播放器',
    '--set-version-string', 'ProductName', 'PulsePlayer',
    '--set-version-string', 'CompanyName', 'PulsePlayer',
    '--set-version-string', 'LegalCopyright', 'Copyright © 2026 PulsePlayer',
    '--set-file-version', context.packager.appInfo.version,
    '--set-product-version', context.packager.appInfo.version,
  ]
  if (fs.existsSync(icon)) args.push('--set-icon', icon)

  execFileSync(rcedit, args, { stdio: 'inherit' })
  console.log(`[afterPack] 已写入图标与版本信息：${exe}`)
}
