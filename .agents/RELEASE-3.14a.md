# Xmusic 3.14a 三端打包出包步骤与门禁清单

> 性质：**流程文档**。本轮只写步骤与门禁，**不实际打包、不签名、不上真机/云端跑构建**。
> 口径：未拿到产物并核对前，一律写「待验证」；禁写「已打包成功」（`TEAM.md:37`）。
> 铁律：先 PC 定版再同步手机（`TEAM.md:32`）；三端齐了才发（`TEAM.md:36`）；
> 已定版五套播放页与 p2 起雾玻璃**不动**（`TEAM.md:33`）；不提交证书/Cookie/账号（`TEAM.md:60`）。
> 边界：只在分支 `workbuddy/3.14-release` 提交，**不合 main、不 push**，交 Muse 验收。

## 0. 出包前共同门禁（三端都过才进打包）

| 项 | 核对点 | 现状（代码层） |
| --- | --- | --- |
| 版本号 | `desktop/package.json:4`、`ios-app/package.json:3`、`ios-app/android/app/build.gradle:11` 均为 `3.14a` | 已对齐（安卓 versionCode 321） |
| 身份 | PC 安装身份 `com.pulseplayer.app` 不可改；手机 `app.xmusic.player` | 不改动 |
| 定版范围 | 壁纸样机 PC 未定版不进包；五套播放页 / p2 起雾玻璃原样 | 待 PC 定版 |
| 凭据 | 仓库无 keystore / 签名证书 / Cookie；签名凭据走 CI secrets | 符合，方案待定 |
| 签名/分发 | Windows Authenticode、iOS 自签或付费签名、安卓 keystore 三套方案需拍板 | 未定，写 `DECISIONS.md` 标「待确认」 |

## 1. Windows dist（Electron NSIS x64）

1. 前置：`better-sqlite3` 预编译 `.node` 就位（`npmRebuild:false`，`electron-builder.yml:26`）；补 `desktop/build/icon.ico`（现缺，走默认图标）。
2. 在 Windows 真机 `cd desktop && npm run dist`（`package.json:22` = `build` + `electron-builder --win --x64`）。
3. 产物核对：期望 `Xmusic-Setup-3.14a.exe`（`electron-builder.yml:50` artifactName）。
4. 验收：按 `acceptance-windows.ps1` 九项 + `ACCEPTANCE-PC.md` A–F；当前 `signAndEditExecutable:false`，未签名会触发 SmartScreen，**不得作为正式发布包**。
5. 证据：安装包文件名/大小、安装录屏、九项结论。未实操则写「待 Windows 真机验证」。

## 2. iOS IPA（Codemagic；GitHub Actions 为等价备选）

1. 入口：仓库根 `codemagic.yaml` 工作流 `xmusic-ios-unsigned`，无 triggering 段 → Codemagic UI 手动「Start new build」省分钟。
2. 链路：`npm ci → npm run build → npx cap sync ios → base64 还原图标/启动图 → pod install → xcodebuild CODE_SIGNING_ALLOWED=NO → zip → artifacts`（`codemagic.yaml:17-67`）。
3. 产物核对：Codemagic 产物 `ios-app/Xmusic.ipa`；GitHub Actions（`.github/workflows/build-ios.yml:79-80`，触发 push main `ios-app/**` 或 workflow_dispatch）产物名 `Xmusic-unsigned-ipa`，路径 `ios-app/Xmusic.ipa`。两链路版本号 `3.14a`。
4. 签名：两条都产**未签名** IPA，只能本人 Apple ID 经 AltStore / Sideloadly 自签（7 天有效、需续签）；不可上架 / TestFlight。若走正式分发需补 `DEVELOPMENT_TEAM`、entitlements（含 Live Activity）、exportOptions。
5. 证据：云端构建成功日志、`ls -lh Xmusic.ipa` 输出、自签安装录屏（灵动岛/Widget/深链）。未跑云构建写「待云端验证」。

## 3. 安卓 APK（GitHub Actions workflow）

1. 入口：`.github/workflows/build-android.yml`（push main `ios-app/**` 或 workflow_dispatch），ubuntu-latest / Node 20 / JDK 17。
2. 链路：`npm ci → npm run build → 缺 gradlew 时 cap add android 补脚手架并回填自定义原生文件 → npm run cap:sync:android → ./gradlew assembleDebug --no-daemon → upload-artifact`（`build-android.yml:31-65`）。
3. 产物核对：artifact `xmusic-debug-apk`，路径 `ios-app/android/app/build/outputs/apk/debug/*.apk`（`build-android.yml:62-65`）；签名未配置 → **仅 debug 未签名包**，版本 `3.14a`/versionCode 321、包名 `app.xmusic.player`。
4. 真机项：音频 http 直链 cleartext 是否被拦、MediaSession 前台服务、通知权限降级（见 `ACCEPTANCE-MOBILE.md`）。
5. 证据：APK 文件名/大小、真机安装录屏、上述真机项结论。未跑写「待真机验证」。

## 4. 演示视频要求（`TASKBOOK-3.14.md:33,75`）

- 带**真实歌曲声音**（QQ 音乐 / 网易云原唱完整版、带封面），不用无声或占位音。
- **展示每一套风格**：五套播放页逐一演示、每套停留足够时长；UI 项与 PC 定版参考并排自核（`TEAM.md:54`）。
- 五套播放页与 p2 起雾玻璃按定版原样呈现，**不为演示改动质感**。
- 录屏/诊断串不得出现 Cookie、账号等凭据（`TEAM.md:60`、`ACCEPTANCE-PC.md:12`）。
- 手机端用真机录屏，覆盖盲盒、VIP、横竖屏、返回等（`ACCEPTANCE-MOBILE.md`）。

## 5. 更新邮件（发布说明）

- 标题含版本号 `3.14a`；正文给三端获取方式：Windows 安装包名、iOS 自签安装提示（7 天续签）、安卓 debug APK；分发渠道未定前标「待确认」，不写死下载链接。
- 更新点按已验口径写：大版本更新、壁纸播放器机制、UI 减负与层级重排、去音频/人声分离（模型未就绪保留原曲、不回声道法）、Windows 资源占用优化；**只写真验过的**，未验项标注。
- 附演示视频与每套风格说明；不附任何证书 / Cookie / 账号 / 用户个人信息。
- 发出前由 Muse 复核措辞与「三端齐了才发」门禁（`TEAM.md:36`）。

## 6. 发布总门禁（全绿才由 Muse 合 main）

- [ ] 三端产物齐备且核对通过（Windows exe / iOS IPA / 安卓 APK，文件名、版本号、包名）
- [ ] 三端版本统一 `3.14a`；PC 定版后再同步手机；定版五套 / p2 雾感未改动
- [ ] 签名与分发方案已确认（凭据在 CI secrets，不入仓）
- [ ] `ACCEPTANCE-PC.md` / `ACCEPTANCE-MOBILE.md` 真机验收通过，证据齐全
- [ ] 演示视频满足第 4 节要求
- [ ] 更新邮件写好并经 Muse 复核
- [ ] 本分支自查通过、未合 main、未 push；交 Muse 验收
