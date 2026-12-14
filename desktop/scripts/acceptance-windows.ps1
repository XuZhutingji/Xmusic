# ============================================================================
#  PulsePlayer · Windows 真机验收脚本（九项清单）
#  用法：在解压后的 pulse-player 目录里，用 PowerShell 执行
#      powershell -ExecutionPolicy Bypass -File scripts\acceptance-windows.ps1
#  可选参数：
#      -SkipBuild    跳过 npm install / npm run dist（release 已有 exe 时用）
#      -SkipUninstall 跳过第 9 项卸载（想保留本次安装时用）
#  产物：acceptance-report.txt（请把整个文件内容回传给工作伙伴）
#
#  自动判定项：1 安装 / 2 快捷方式 / 3 单实例锁 / 8 数据落盘 / 9 卸载
#  引导人工确认项：4 歌单导入 / 5 播放链路 / 6 VIP 熔断 / 7 粒子可视化 / 8 重启后数据
#  兼容 Windows PowerShell 5.1（Win10/11 自带）
# ============================================================================

param(
  [switch]$SkipBuild,
  [switch]$SkipUninstall
)

$ErrorActionPreference = 'Stop'
$AppName = 'PulsePlayer'
$ExeName = 'PulsePlayer.exe'
$SetupRel = 'release\PulsePlayer-Setup-0.1.0.exe'
$ReportPath = Join-Path (Get-Location) 'acceptance-report.txt'
$script:Results = New-Object System.Collections.ArrayList

function Add-Result([int]$Id, [string]$Name, [bool]$Pass, [string]$Note) {
  $tag = 'PASS'
  if (-not $Pass) { $tag = 'FAIL' }
  $line = '{0}. {1} | {2} | {3}' -f $Id, $Name, $tag, $Note
  [void]$script:Results.Add($line)
  Write-Host ("  [{0}] {1} — {2}" -f $tag, $Name, $Note)
}

function Ask-Manual([string]$Prompt) {
  $ans = Read-Host ("  请在窗口里操作后回答：{0}（y=通过 n=失败）" -f $Prompt)
  return ($ans -match '^[yY]')
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSec) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

Write-Host '================ PulsePlayer Windows 真机验收 ================'
$osCaption = (Get-CimInstance Win32_OperatingSystem).Caption
Write-Host ("系统：{0}" -f $osCaption)

# ---------- 0. 构建（可跳过） ----------
if (-not $SkipBuild) {
  Write-Host "`n[0/9] npm install + npm run dist（首次约 3-8 分钟；国内网络慢可先在终端执行：`$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'）"
  $nodeOk = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeOk) {
    Write-Host '  node 不可用——先安装 Node.js LTS（>=20）再跑本脚本。'
    Add-Result 1 '安装' $false 'node 不可用，无法构建'
    exit 1
  }
  Write-Host ("  node {0}" -f (node --version))
  npm install
  if ($LASTEXITCODE -ne 0) { Add-Result 1 '安装' $false 'npm install 失败'; exit 1 }
  npm run dist
  if ($LASTEXITCODE -ne 0) { Add-Result 1 '安装' $false 'npm run dist 失败（看上方红字）'; exit 1 }
} else {
  Write-Host "`n[0/9] 跳过构建（-SkipBuild）"
}

$SetupPath = Join-Path (Get-Location) $SetupRel
if (-not (Test-Path $SetupPath)) {
  Write-Host ("  找不到 {0}——去掉 -SkipBuild 重新跑，或先 npm run dist。" -f $SetupRel)
  Add-Result 1 '安装' $false '安装器不存在'
  exit 1
}

# ---------- 1. 安装（NSIS 静默装到默认目录） ----------
Write-Host "`n[1/9] 静默安装 Setup.exe（per-user，装到 %LOCALAPPDATA%\Programs）"
Start-Process -FilePath $SetupPath -ArgumentList '/S' -Wait

# 从桌面/开始菜单快捷方式反查安装目录（最可靠）；快捷方式可能迟几秒出现，先轮询
$DesktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) ($AppName + '.lnk')
$StartMenuLnk = Join-Path ([Environment]::GetFolderPath('StartMenu')) ('Programs\' + $AppName + '.lnk')
[void](Wait-Until { (Test-Path $DesktopLnk) -or (Test-Path $StartMenuLnk) } 60)
$InstallDir = $null
$sh = New-Object -ComObject WScript.Shell
foreach ($lnk in @($DesktopLnk, $StartMenuLnk)) {
  if ((Test-Path $lnk) -and -not $InstallDir) {
    try { $InstallDir = Split-Path ($sh.CreateShortcut($lnk).TargetPath) -Parent } catch { }
  }
}
if (-not $InstallDir) {
  foreach ($cand in @(
    (Join-Path $env:LOCALAPPDATA "Programs\$AppName"),
    (Join-Path $env:LOCALAPPDATA "Programs\pulse-player")
  )) {
    if (Test-Path (Join-Path $cand $ExeName)) { $InstallDir = $cand; break }
  }
}
$ExePath = $null
if ($InstallDir) { $ExePath = Join-Path $InstallDir $ExeName }
$installed = ($ExePath -and (Test-Path $ExePath))
$dirNote = '未定位到'
if ($InstallDir) { $dirNote = $InstallDir }
Add-Result 1 '安装' $installed ("目录 {0}" -f $dirNote)

# ---------- 2. 快捷方式 ----------
Write-Host "`n[2/9] 桌面 + 开始菜单快捷方式与图标"
$desk = Test-Path $DesktopLnk
$start = Test-Path $StartMenuLnk
Add-Result 2 '快捷方式' ($desk -and $start) ("桌面={0} 开始菜单={1}（图标为青蓝脉冲波纹请目视确认）" -f $desk, $start)

# ---------- 3. 单实例锁 ----------
Write-Host "`n[3/9] 单实例锁：启动应用 → 再启动一次 → 应只有一个进程"
Start-Process -FilePath $ExePath
$up = Wait-Until { Get-Process -Name $AppName -ErrorAction SilentlyContinue } 30
$single = $false
if ($up) {
  Start-Process -FilePath $ExePath
  Start-Sleep -Seconds 4
  $procs = @(Get-Process -Name $AppName -ErrorAction SilentlyContinue)
  $single = ($procs.Count -le 1)
} else {
  Write-Host '  应用进程未起来——安装可能失败，后续人工项无法验收。'
}
Add-Result 3 '单实例锁' ($up -and $single) ("进程数={0}（≤1 即正确）" -f (@(Get-Process -Name $AppName -ErrorAction SilentlyContinue).Count))

# ---------- 4-7 人工确认项（应用此刻应开着窗口） ----------
Write-Host "`n[4/9] 歌单导入：点「导入」→ 粘贴网易云或 QQ 歌单链接 → 出预览抽屉并入库"
$r4 = Ask-Manual '10 秒内出预览且勾选入库成功？'
Add-Result 4 '歌单导入' $r4 '人工确认'

Write-Host "`n[5/9] 播放链路：双击歌曲起播 → 拖进度条 → 调音量/静音 → 切随机/循环模式"
$r5 = Ask-Manual '播放起播、进度、音量、模式全部生效？'
Add-Result 5 '播放链路' $r5 '人工确认'

Write-Host "`n[6/9] VIP 曲目：找一首 VIP 曲（如《体面》）播放 → 应红字提示并自动跳下一首"
$r6 = Ask-Manual 'VIP 红字提示 + 自动跳过？连续 5 首失败是否熔断停播（可拿一个全 VIP 歌单试）？'
Add-Result 6 'VIP 熔断' $r6 '人工确认'

Write-Host "`n[7/9] 粒子可视化：背景漩涡星云随低/中/高频律动；点播放条 ✦ 打开面板调密度/感应/形状/颜色；切三模式"
$r7 = Ask-Manual '粒子律动与面板调节实时生效？'
Add-Result 7 '粒子可视化' $r7 '人工确认'

# ---------- 8. 数据落盘 + 重启数据仍在 ----------
Write-Host "`n[8/9] 完全退出 → 检查 %APPDATA%\PulsePlayer\pulse-player.db → 重启验证数据仍在"
Write-Host '  请先完全关闭 PulsePlayer 窗口，然后回车继续'
[void](Read-Host '  （回车继续）')
Get-Process -Name $AppName -ErrorAction SilentlyContinue | Stop-Process -Force
$DbPath = Join-Path $env:APPDATA ($AppName + '\pulse-player.db')
$dbExists = Test-Path $DbPath
$restartOk = $false
if ($dbExists -and $ExePath) {
  Start-Process -FilePath $ExePath
  $up2 = Wait-Until { Get-Process -Name $AppName -ErrorAction SilentlyContinue } 30
  if ($up2) {
    $restartOk = Ask-Manual '重启后歌单列表还在？'
  }
}
Add-Result 8 '重启数据' ($dbExists -and $restartOk) ("db 文件={0} 重启后列表={1}" -f $dbExists, $restartOk)

# ---------- 9. 卸载 ----------
Write-Host "`n[9/9] 卸载：跑静默卸载器 → 安装目录与快捷方式消失 → 用户数据目录保留"
Get-Process -Name $AppName -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
if (-not $SkipUninstall) {
  if (-not $InstallDir) {
    Add-Result 9 '卸载' $false '安装目录未定位到（安装环节已失败）'
  } else {
  $uninstaller = Get-ChildItem -Path $InstallDir -Filter '*.exe' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match 'uninstall' } | Select-Object -First 1
  if ($uninstaller) {
    Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait
    Start-Sleep -Seconds 5
    # NSIS 卸载器可能异步删目录：轮询等待
    [void](Wait-Until { -not (Test-Path $InstallDir) } 30)
  }
  $dirGone = -not (Test-Path $InstallDir)
  $lnkGone = (-not (Test-Path $DesktopLnk)) -and (-not (Test-Path $StartMenuLnk))
  $dataKept = Test-Path (Join-Path $env:APPDATA $AppName)
  Add-Result 9 '卸载' ($dirGone -and $lnkGone) ("目录已删={0} 快捷方式已删={1}；用户数据目录保留={2}（预期应保留）" -f $dirGone, $lnkGone, $dataKept)
  }
} else {
  Add-Result 9 '卸载' $true ('跳过（-SkipUninstall）——人工卸载时核对：目录与快捷方式消失、%APPDATA%\PulsePlayer 保留')
}

# ---------- 报告 ----------
$report = @()
$report += 'PulsePlayer Windows 真机验收报告'
$report += ('生成时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
$report += ('系统：' + $osCaption)
try { $report += ('Node：' + (node --version)) } catch { $report += 'Node：未安装' }
$report += ('安装目录：' + $InstallDir)
$report += '-----------------------------------------'
$report += [string[]]$script:Results.ToArray()
$report += '-----------------------------------------'
$failCount = @($script:Results | Where-Object { $_ -match '\| FAIL \|' }).Count
if ($failCount -gt 0) {
  $report += ('结论：{0} 项未通过——请把本文件全文回传给工作伙伴修复。' -f $failCount)
} else {
  $report += '结论：九项全部通过。'
}
$report | Out-File -FilePath $ReportPath -Encoding UTF8

Write-Host "`n报告已写入 $ReportPath"
Write-Host '请把 acceptance-report.txt 的全部内容回传给工作伙伴（无论是否全过）。'
if ($failCount -gt 0) { exit 1 } else { exit 0 }
