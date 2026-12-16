# 已定决定

新决定追加在最上面，写日期和依据；拿不准的标注「待用户确认」。

## 2026-12-16 QQ guid 持久化暂不改（Codex，代码层评估）
- 现状：desktop/electron/api/sources/qq.ts 的 vkey GUID 进程内随机、不持久化；qrLogin.ts 的会员探针每次另生成随机 guid。审计只指出“可能”与 Cookie 绑定导致 VIP 误判，未提供真机证据。
- 结论：在没有 C2/D2 真机复现前，改持久化 guid 会引入本机凭据存储、迁移与旧 Cookie 兼容风险，且无法证明收益；本轮不硬改。若真机复现“本人会员 Cookie 拿不到 purl / 探针误判非会员”，再按用户数据目录持久化稳定 guid 并同步扫码与 Cookie 链路。

## 2026-12-14 PC UI 硬编码色收口范围（DeepSeek，待 Muse 确认）
- 本轮只动 UI 控件与面板（顶/底胶囊、右下面板、搜索/命令/设置/扫码/自定义/粒子面板、加入歌单、桌面歌词）；五套定版主页与播放形态、盲盒 v5、开屏、封面占位与封面取色色板、粒子/歌词配色、预设场景与色样一律不动。
- 颜色优先级：已有 `--ui-*` / `--cover-*` / `--text-*` / `--danger` 令牌优先；只新增一对反相控件令牌 `--ui-invert-bg/--ui-invert-ink`（深色包浅底深字、雾字浅色包反过来）。平台品牌色保留识别色相但与当前墨色相混；二维码静区近白、错误红不随主题。
- 低风险去繁只删已被全局 CSS 隐藏的死标记（TopCapsule 左段/分隔线、SearchPanel 标题/说明/平台注释）；未删除未引用旧组件（DynamicIsland / StylePackHome / MidPlayer / WaveformBars / RingCursor），留待 Muse 确认后再清。
- 手机端本轮不同步（按铁律 PC 定版后再同步）；CustomSettingsPanel / customSettings 注释写「桌面/手机两端逐字一致」，若 Muse 接受本轮改法，后续需同步到 `ios-app/`。

## 2026-12-13 多 agent 协作方式
- Muse、Codex、DeepSeek Harness、WorkBuddy/CodeBuddy 共享本仓库，各自 worktree + 分支，规则见 TEAM.md。
- Orca 作为本地编排工具：官方支持 Codex、DeepSeek Harness、CodeBuddy；WorkBuddy 桌面版不走窗口桥接，用 CodeBuddy CLI 代替。Muse 通过 GitHub 仓库与协作空间同步。

## 2026-12-13 开发顺序
- 先把 PC 做好定版，再通过源代码同步手机，不要反过来。

## 长期决定
- 音源只用 QQ 音乐 + 网易云原唱完整版；VIP 只走用户本人会员，不绕付费墙。
- Folia、Mineradio 只 clean-room 借鉴，不复制源码。
- 正式版三端同步齐了再发，不修一个 bug 发一版。
- 仓库保持公开。
