# Xmusic iOS 版

忧郁雾感封面墙音乐播放器 iOS 版（Capacitor 包裹移动端 Web UI）。
QQ 音乐 + 网易云聚合搜索，只保留原唱完整版；VIP 曲用本人会员
Cookie 播放，不绕付费墙、不接灰色源。

## 功能

- 封面墙（竖屏网格）+ 中央卡预览/播放
- 播放页歌词舞台：取景框 / 辉光两种模式可切换
- 聚合搜索（QQ + 网易云，原唱过滤）
- 歌单导入：QQ / 网易云歌单链接、分享文案、纯数字 ID
- 每日推荐（网易云，需粘贴本人 Cookie）
- 设置里粘贴 QQ / 网易云 Cookie（只存本机）
- 后台播放 + 锁屏控制（MediaSession）

## 拿到 IPA

⚠️ **首次需手动建一次 workflow 文件**（Muse 的 GitHub 应用没有
workflows 权限，无法代建）：在 GitHub 打开仓库 →
`Add file → Create new file`，文件名填 `.github/workflows/build-ios.yml`，
把仓库里 `ios-app/build-ios.workflow.yml` 的内容粘贴进去并提交。
之后每次推送到 `main`，GitHub Actions 都会在云端 Mac 上自动编译
**未签名 IPA**：

1. 打开仓库的 **Actions** 页 → 最新一次 `Build iOS IPA (unsigned)` 运行
2. 等运行变绿（约 5–10 分钟）
3. 在运行页底部 **Artifacts** 下载 `Xmusic-unsigned-ipa`，解压得到 `Xmusic.ipa`

也可以在 Actions 页手动点 `Run workflow` 重新打包。

## 签名安装（自己 Apple ID）

未签名 IPA 不能直接装，需要用自己的 Apple ID 签名，二选一：

### AltStore（推荐，可自动续签）

1. 电脑装 AltServer（altstore.io），手机装 AltStore
2. AltStore 里 `My Apps → +` 选择 `Xmusic.ipa`，用自己的 Apple ID 签名安装
3. 免费 Apple ID 签名 **7 天过期**，AltStore 在同一 Wi-Fi 下会自动续签

### Sideloadly

1. 电脑装 Sideloadly（sideloadly.io），USB 连手机
2. 拖入 `Xmusic.ipa`，填自己的 Apple ID，点 Start
3. 同样 7 天过期，过期后连电脑重签一次

朋友想用：把同一个 `Xmusic.ipa` 发给他，各自用自己的 Apple ID 签名即可。
首次打开若提示未受信任：设置 → 通用 → VPN 与设备管理 → 信任你的 Apple ID。

## 本地开发

```bash
cd ios-app
npm ci
npm run build
npx cap sync ios
# iOS 编译需要 macOS + Xcode；Linux 上只能构建 Web 部分
```

## 目录

- `src/` 移动端 UI 与音源逻辑（QQ/网易云官方接口、原唱过滤、歌词）
- `ios/` Capacitor iOS 原生工程（Pods 在 CI 里装）
- `assets/` 图标/启动图（base64 文本，CI 时解码，方便经 API 推送）
- `.github/workflows/build-ios.yml` 云端打包流程（仓库根目录同名文件生效）
