# 三端打包链路差距审计（Windows exe / iOS IPA / 安卓 APK · 3.14a）

> 对象：`desktop/`（Windows Electron）、`ios-app/ios/`（Capacitor iOS）、`ios-app/android/`（Capacitor 安卓）、`codemagic.yaml`、`.github/workflows/build-ios.yml`。
> 方法：只读源码与 CI 配置取证（文件名、行数、脚本命令、gradle/pbxproj 配置），**本轮只审计、未打包、未签名、未上真机/云端跑构建**。
> 结论口径：`已具备（代码/配置层，未实跑）` / `缺口（未具备或已损坏）` / `待云端或真机验证`。禁写「已打包成功」（`TEAM.md:37`）。
> 铁律：先 PC 定版再同步手机（`TEAM.md:32`）；三端齐了才发（`TEAM.md:36`）；不提交签名证书、Cookie、账号（`TEAM.md:60`）；已定版五套播放页与 p2 起雾玻璃本轮不碰（`TEAM.md:33`）。

## 0. 结论速览

| 端 | 构建入口 | CI | 签名现状 | 判定 |
| --- | --- | --- | --- | --- |
| Windows exe（NSIS x64） | `desktop/package.json:22` `npm run dist` → electron-builder | **无** CI，仅本地/手动 | 关闭内置签名（`electron-builder.yml:35` `signAndEditExecutable:false`），无 Authenticode 证书 | 配置齐、可本地打；**未实跑、未可信签名** |
| iOS IPA | `codemagic.yaml`（手动触发）、`.github/workflows/build-ios.yml`（自动） | Codemagic + GitHub Actions **双套并存** | 两条链路都产出**未签名** IPA（`CODE_SIGNING_ALLOWED=NO`）；无 Team ID / 描述文件 / entitlements | **GitHub Actions 链路已损坏**；Codemagic 链路配置完整但未实跑验证 |
| 安卓 APK | 应走 `npx cap sync android` + gradlew assembleRelease | **无** CI、无构建脚本 | 无 signingConfigs、无 keystore | **缺口最大：原生工程骨架不完整，干净检出无法构建** |

一句话结论：三端**都还没有可验收的正式包**。Windows 配置齐但未实跑、未签名；iOS 有完整 Codemagic 配置但 GitHub Actions 文件被截断且两条链路都只出未签名包；安卓只有 `app/` 源码片段，缺 gradle wrapper 与根工程文件，干净检出打不出包。三端版本号均仍是 `3.1.3a`，未随 3.14a 更新。

---

## 1. Windows exe（Electron + electron-builder NSIS）

### 1.1 已具备（配置/代码层，未实跑）

- `desktop/package.json:16,22`：`build` = 双 typecheck + `build:electron`(tsc) + `build:renderer`(vite)；`dist` = `npm run build && electron-builder --win --x64`。链路定义完整。
- `desktop/electron-builder.yml:30-51`：`win.target` 为 NSIS x64；`nsis` 配置非一键安装、可改安装目录（per-user 免管理员）、桌面 + 开始菜单快捷方式、装完自动启动、卸载保留用户数据、产物名 `Xmusic-Setup-${version}.${ext}`。
- `:20-21` `asarUnpack: ['**/*.node']`（better-sqlite3 原生模块必需）；`:26` `npmRebuild:false`（依赖本机预置的 `better-sqlite3` 预编译 `.node`，不打包期源码编译）。
- `:17` `afterPack: scripts/afterPack.cjs`（存在，1887 字节）：因 `signAndEditExecutable:false` 关闭内置 rcedit，改由该脚本写图标与版本信息。
- `desktop/scripts/acceptance-windows.ps1`：安装/快捷方式/单实例/数据落盘/卸载基础九项脚本（`ACCEPTANCE-PC.md:19` 已记，不覆盖 A–F 细项）。

### 1.2 缺口

- **未实跑/无产物**：`desktop/README.md:296` 明确沙箱为 Linux 且跳过 Electron 二进制下载，Setup.exe 实际产出与安装体验只能在 Windows 上完成；本轮未打包、未出 exe。判定 `待 Windows 真机验证`。
- **无代码签名**：`electron-builder.yml:33-35` 因「普通用户无符号链接权限、winCodeSign 解压失败」关闭内置 rcedit/签名，无 Authenticode 证书配置。未签名安装包会触发 SmartScreen 警告，不可作为正式发布包。签名证书本身不应入仓（正确做法），但缺签名的分发方案未定（对照 `DECISIONS.md` 待确认项）。
- **图标素材缺失**：`electron-builder.yml:31` 指向 `build/icon.ico`，但仓库无 `desktop/build/` 目录；`desktop/README.md:29` 自述「当前未放置则使用默认图标」。正式包需补图标资源。
- **原生模块可移植性风险**：`npmRebuild:false` 依赖已有的 `node_modules/better-sqlite3/build/Release/better_sqlite3.node`（`electron-builder.yml:23-25`），该二进制不在 git；干净检出 + 无预编译二进制的机器上 `npm run dist` 可能失败。需在构建说明中固化「先备好预编译 .node 或改回 rebuild」。
- **无 CI、无版本号对齐**：`desktop/package.json:4` 仍 `3.1.3a`，未到 3.14a；无 Windows 构建工作流，产物靠人工本地执行与分发。

### 1.3 待办（本轮不执行）

1. 升版本到 3.14a；补 `build/icon.ico`；在 Windows 真机跑 `npm run dist`，核对 `Xmusic-Setup-3.14a.exe` 产出与安装九项脚本。
2. 定签名方案（自有代码签名证书 + electron-builder 签名配置，凭据走 CI secrets 不入仓）。
3. 固化 better-sqlite3 预编译二进制的获取步骤，避免干净机构建失败。

---

## 2. iOS IPA（Capacitor 6）

### 2.1 已具备（配置层，未实跑）

- `codemagic.yaml:1-68`（仓库根）：工作流 `xmusic-ios-unsigned`，mac_mini_m2 / node 20 / xcode latest / cocoapods default，**无 triggering 段 → 仅在 Codemagic UI 手动 Start new build**（省免费分钟）。步骤：`npm ci` → `npm run build` → `npx cap sync ios` → base64 解码图标/启动图 → `pod install` → `xcodebuild ... CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""` → `zip` 成 `Xmusic.ipa` → artifacts。链路完整、无凭据入仓。
- `ios-app/build-ios.workflow.yml:1-81`：GitHub Actions 模板（macos-14 / macos-latest 变体），同样 `npm ci → build → npx cap sync ios → pod install → 未签名 xcodebuild → zip → upload-artifact`，与 Codemagic 等价。
- `ios-app/capacitor.config.ts:2-10`：`appId: app.xmusic.player`、webDir `dist`、`CapacitorHttp: { enabled: true }`。
- 原生壳：`ios/App/App.xcodeproj/project.pbxproj`（含主 App + 两个 widget target，bundle id `app.xmusic.player.widget`，`CODE_SIGN_STYLE = Automatic`，deployment target 17.0）、`Info.plist:63` 含 `xmusic` URL scheme（深链）、`Podfile`、`DynamicIslandPlugin.swift`、`XmusicWidget/`（Live Activity）。
- `ios-app/README-ios.md:32-49`：写明未签名 IPA 需用本人 Apple ID 经 AltStore / Sideloadly 签名安装，免费 Apple ID 7 天过期、AltStore 同 Wi-Fi 自动续签。这是当前唯一可执行的分发路径。

### 2.2 缺口（含一处已损坏配置）

- **GitHub Actions 文件被截断（明确损坏）**：`.github/workflows/build-ios.yml` 仅 **64 行**，模板 `ios-app/build-ios.workflow.yml` 为 **81 行**。文件末尾停在第 64 行 `test -n "$APP`——引号未闭合、`echo "App bundle: $APP"` 后的打包（rm -rf Payload / mkdir / cp / zip）、`ls -lh Xmusic.ipa`、upload-artifact 全部缺失。追溯 `git show`：`7698ae6`（首次安装）起就是 64 行，`2edb062`/`c540d80` 只改过 `runs-on`。即 **push 到 main 触发的自动构建从未成功产出 IPA**，会在 YAML 解析或 shell 语法阶段失败。判定 `缺口（已损坏）`，需按模板补全 81 行。
- **文档漂移**：`README-ios.md:19-22` 仍写「首次需手动建一次 workflow 文件」，但 `.github/workflows/build-ios.yml` 已存在（只是坏的）。应改为「文件已存在，当前截断待修复」，避免 Muse 重复建文件覆盖。
- **签名缺口**：两条链路都显式禁用签名，产物**未签名**，不可上架 App Store / TestFlight，只能本人 Apple ID 自签（7 天有效、需续签）；无 `DEVELOPMENT_TEAM`、无 provisioning profile、无 `.entitlements` 文件（全仓 `find` 无结果），Live Activity / Widget 推送能力无签名配置支撑。判定 `缺口`。
- **两套链路并存且不一致**：Codemagic（手动、可工作）与 GitHub Actions（自动、已损坏）都是 `ios-app/` 路径触发，构建口径重复、易混淆；需定版保留哪一套。
- **构建产物未验证**：`BUILD_TRIGGER.md` 仅有 2026-12-10/11 的 IPA 重触发记录，无成功校验；本轮未实跑 Codemagic 云端构建。判定 `待云端验证`。
- **版本号**：`ios-app/package.json:3` 仍 `3.1.3a`；iOS 构建未随 3.14a 更新。

### 2.3 待办（本轮不执行）

1. 按 `ios-app/build-ios.workflow.yml` 补全 `.github/workflows/build-ios.yml` 至 81 行；或决定停用 GitHub Actions、只保留 Codemagic，并同步改 `README-ios.md`。
2. 决定签名路线：本人 Apple ID 自签（现状）vs 付费开发者账号 + Codemagic codesigning identity/描述文件（凭据入 Codemagic secrets，不入仓）。
3. 若走正式分发，补 `DEVELOPMENT_TEAM`、entitlements（含 Live Activity 能力）与 exportOptions plist。
4. Codemagic 手动跑一次全流程，确认 `Xmusic.ipa` 产出与 `cap sync ios` 后的原生工程一致。

---

## 3. 安卓 APK（Capacitor 6）

### 3.1 已具备（源码/配置层）

- `ios-app/android/app/` 共 8 个文件：`build.gradle`、`capacitor.build.gradle`、`src/main/AndroidManifest.xml`、`MainActivity.java`、`MediaPlaybackPlugin.java`、`PlaybackService.java`、`res/values/styles.xml`、`res/values-v27/styles.xml`。
- `build.gradle:1-5`：`com.android.application`，namespace/applicationId `app.xmusic.player`；`:10-11` `versionCode 320` / `versionName 3.1.3a`；`:19-24` 定义 release buildType（无 signingConfigs）。
- `AndroidManifest.xml:13` 已声明 `orientation|screenSize|...` 配置变更（不旋转重启）；`:48` INTERNET 权限。原生壳含 edge-to-edge、MediaSession 前台服务（见 `AUDIT-MOBILE-SYNC.md:6`）。
- `capacitor.config.ts:8` 安卓背景色；`CapacitorHttp` 开启。

### 3.2 缺口（三端最大）

- **原生工程骨架不完整，干净检出无法构建**：`ios-app/android/` 下**只有 `app/`**，缺 gradle wrapper（`gradlew`、`gradlew.bat`、`gradle/wrapper/gradle-wrapper.jar`、`gradle-wrapper.properties`）、根 `build.gradle`、`settings.gradle`、`gradle.properties`、`capacitor.settings.gradle`、`local.properties`。这是标准 Capacitor 安卓平台必备文件，`npx cap sync android` / `./gradlew assembleRelease` 都无法在当前仓库直接跑。判定 `缺口（不可构建）`。
- **无构建入口与 CI**：`ios-app/package.json:6-10` 只有 `dev`/`build`（Web 层）/ `preview`，**没有** `cap sync android` 或 gradle 构建脚本；`.github/workflows/` 下只有 `build-ios.yml`（且已损坏），**没有安卓工作流**；`codemagic.yaml` 只配 iOS。判定 `缺口`。
- **无签名配置**：`build.gradle` 无 `signingConfigs`、无 `release.signingConfig`；全仓无 `.jks`/`.keystore`/`key.properties`。只能打 debug 包或未签名 release，不可正式分发。判定 `缺口`。
- **网络明文约束未配置**：`AndroidManifest.xml` 无 `usesCleartextTraffic`、无 `networkSecurityConfig`，res 下无对应 XML；配合 `AUDIT-MOBILE-SYNC.md` M2（安卓 cleartext 拦 http 直链），需真机验证音频直链是否被拦，必要时补网络安全配置。判定 `待真机验证`。
- **版本号**：`versionCode 320` / `versionName 3.1.3a`，未随 3.14a 更新。

### 3.3 待办（本轮不执行）

1. 用 `npx cap add android`（或补回标准 Capacitor 安卓脚手架）恢复 gradle wrapper 与根工程文件，再 `npx cap sync android` 验证原生工程可生成。
2. 在 `ios-app/package.json` 补 `build:android` / `cap:sync:android` 脚本；新增安卓 CI（Codemagic 安卓 workflow 或 GitHub Actions `ubuntu-latest + JDK + gradlew assembleRelease`）。
3. 定签名方案：自建 keystore（不入仓、凭据进 CI secrets），在 `build.gradle` 接 signingConfigs；版本号升 3.14a、`versionCode` 递增。
4. 真机验 cleartext / MediaSession 前台服务 / 通知权限拒绝降级（对应 `ACCEPTANCE-MOBILE.md` M-8、`ACCEPTANCE-PC.md` M6）。

---

## 4. 三端共性与发布门禁

- **版本不一致**：三端仍 `3.1.3a`（`desktop/package.json:4`、`ios-app/package.json:3`、`android/build.gradle:11`），未到 3.14a；发布前需统一升版并核对 `appId`（PC `com.pulseplayer.app` 为安装身份不可改，手机 `app.xmusic.player`）。
- **无统一发布编排**：没有一处脚本/CI 同时构建三端并校验产物；`TEAM.md:36` 要求三端齐了才发，目前缺一个「三端产物齐备」的门禁检查。
- **无灰度/分发通道**：仓库无 TestFlight / 应用市场 / 内测分发配置；iOS 靠本人 Apple ID 自签（7 天续签），Windows 未签名，安卓未签名。
- **凭据管理正确但方案待定**：仓库无证书/keystore/Cookie（符合 `TEAM.md:60`），但也没有「凭据放哪、如何注入 CI」的落地方案；写进 `DECISIONS.md` 标「待 Muse/用户确认」。
- **先 PC 定版再同步**（`TEAM.md:32`）：壁纸样机 PC 未定版（`TASKS.md:20`），打包以定版源码为准；不要在打包轮同步未定版项。

## 5. 本轮边界与汇报

- 改了什么：仅新增本审计文档 + 在 `ACCEPTANCE-PC.md` 第 7/8 节加了交叉引用；**未打包、未签名、未改任何业务代码与 CI 配置**（含不修复已损坏的 `build-ios.yml`，按用户要求只审计）。
- 怎么核的：只读 `desktop/package.json`/`electron-builder.yml`/`scripts/afterPack.cjs`、`codemagic.yaml`、`.github/workflows/build-ios.yml`、`ios-app/build-ios.workflow.yml`、`ios-app/package.json`/`capacitor.config.ts`、`android/app/build.gradle`/`AndroidManifest.xml`、`ios/.../project.pbxproj`/`Info.plist`、`README-ios.md`、`BUILD_TRIGGER.md`；用 `wc -l` / `git show` 核实 workflow 截断（64 vs 81 行，自 7698ae6 起即截断）；`find` 核实无 keystore/证书/entitlements/gradle wrapper；`grep` 核实版本号与网络配置。
- 没验证的：三端构建均未实跑；Codemagic/GitHub Actions 云端产物、Windows Setup.exe 安装体验、安卓 APK 产出与签名均待验证。
- 风险与下一步：优先级 ①修 `build-ios.yml`（或停用）+ 改 `README-ios.md` 漂移 → ②补安卓脚手架与 CI（最大缺口）→ ③三端升版 3.14a + 定签名/凭据方案 → ④三端产物齐备后按 `ACCEPTANCE-MOBILE.md` 真机验收。本文件交 Claude/Muse 验收，**不自合 main、不 push**。
