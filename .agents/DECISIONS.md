# 已定决定

新决定追加在最上面，写日期和依据；拿不准的标注「待用户确认」。

## 2026-12-16 三端签名方案（待确认）
- Windows：安装包暂**不签名**，用户安装时可能遇到 SmartScreen 警告，需手动「仍要运行」；后续是否购买代码签名证书待用户确认。
- iOS：Release 走**自签名**（个人/团队 Apple ID），免费证书 7 天过期需重装；是否加入 Apple Developer Program（$99/年）换正式分发待用户确认。CI 产出的是未签名 IPA，按 README-ios 用本地 Apple ID 签名安装。
- Android：签名用本地 **keystore**，该 keystore（含密码/key 别名）**不进仓库**，仅本地保管；丢失后无法对既有安装做覆盖升级，是否另做备份待用户确认。
- 以上三项均待用户确认后再定稿，确认前不引入任何证书/密钥文件到仓库。

## 2026-12-16 音频分离模型分发与运行边界（Codex，待 Muse/用户确认）
- 默认模型沿用已认可的 UVR-MDX-NET-Voc_FT.onnx（MDX-Net），不回退中/侧声道伪分离。来源：`https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx`；准确体积 66,762,490 bytes（约 63.7 MiB）；SHA-256 `534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111`。UVR 官方声明按 MIT 使用并须署名 Ultimate Vocal Remover / Anjok07 / aufr33 及 MDX-Net（KUIELab）；运行时 onnxruntime-web 也是 MIT。Demucs 权重声明仅供科研，不采用。
- 体积边界：模型与整首分离 WAV 都不进 git、不进安装包；模型首用下载到 `userData/models`，流式写 `.part`，SHA-256 通过后原子改名；结果缓存仍在 `userData/separations`。下载在主进程后台，带进度和取消；推理在渲染层 module Web Worker（ORT WebGPU 优先、WASM 兜底），worker 可终止取消。
- 待确认：当前只接 UVR 官方 GitHub release 直链，不引入第三方加速域名。若目标用户网络对 GitHub 下载慢，需要用户确认是否加官方可验证镜像/自建下载通道；在确认前只保留进度+取消，不把模型塞进仓库。

## 2026-12-16 壁纸融合机制核实与样机边界（DeepSeek，待 Claude 确认）
- 依据：`REFERENCES-3.14.md` 笔记 7（Mineradio 沉浸全屏）、笔记 8（Mineradio 二创桌面共存）+ `desktop/` 现有代码（`electron/main.ts` 旧壁纸窗/桌面歌词窗、`renderer/main.ts` hash 挂载、`services/coverColor`、`audio/engine.ts` FFT、`App.vue` 歌词派生）+ 官方/社区资料：Wallpaper Engine 官方 CLI 文档（<https://help.wallpaperengine.io/en/functionality/cli.md>）、Wallpaper Engine 壁纸编辑/类型文档（<https://help.wallpaperengine.io/en/functionality/editingwallpapers.md>）、Electron BrowserWindow/Page Visibility（<https://www.electronjs.org/docs/latest/api/browser-window>）、weebp/Lively 的 Win32 桌面层路线资料。**以下只到「资料 + 代码层」，本轮未在 Windows 真机跑 Electron，也未安装/对接 Wallpaper Engine 实测；无法核实的点已单列。**
- 前提校正：**Mineradio 不是网页壁纸**。笔记 7 视频里无边框无图标无任务栏、没有证据证明嵌进 Windows 真壁纸层，只能确认是「壁纸即界面」的沉浸全屏观感（可能就是普通全屏/无边框窗盖住壁纸，无法从笔记断言具体实现）；笔记 8 只能确认是「桌面共存」观感（透明/半透明卡片铺在壁纸之上），同样不能从视频断言它用的是透明窗、Wallpaper Engine 还是 WorkerW 注入。后续不许把 Mineradio 当网页壁纸或把未核实实现写死。
- 机制一：**Wallpaper Engine 对接**。官方公开能力是 CLI `-control`（`openWallpaper`/`openPlaylist`/`openProfile`/`applyProperties`/`closeWallpaper`/`getWallpaper`，以及 `-playInWindow` 把壁纸开成独立窗口、`hideIcons`/`showIcons`），以及给壁纸作者做 Web/Scene/Video/Application 壁纸的工程格式；**没有「让外部播放器把自己的歌词/控件注入已有 WE 壁纸层」的公开 API**。外部能影响 WE 的主要是切换壁纸/配置或 `applyProperties` 改壁纸作者预留的属性，不能改任意 Scene/Video 壁纸内容。若走「自建 WE Web 壁纸工程 + 本机通道喂歌词/频谱」，需要用户额外装 WE 并导入/选中该壁纸，还要处理 WE 的 CEF 权限、跨域/本地通道、多屏与打包分发，且 Xmusic 主界面并不在壁纸层里；代价高、依赖重、未真机验证，本轮不作为默认也不写进样机。Application 类壁纸在官方文档里属于编译程序且不可编辑，能否用/是否仍受支持需真机确认，不作为方案。
- 机制二：**桌面层窗口（WorkerW / Progman 注入）**。Win32 社区常见路线是向 `Progman` 发未公开消息（`0x052C`）派生位于桌面图标后的 `WorkerW`，再把应用窗口 `SetParent` 进去（weebp、Lively 等的路线），可做到真正在桌面图标后、随壁纸层显示。代价与限制：未公开消息、Electron 无内置 API，必须引入原生模块/N-API 或 FFI；Explorer 重启会丢父窗/需重建；多显示器每屏 WorkerW、DPI 缩放、显示桌面/任务栏、全屏应用、输入与穿透均要处理；第三方资料显示 Windows 11 24H2 改过桌面窗口层级（Progman `WS_EX_NOREDIRECTIONBITMAP`、DefView layered 化；Lively/Rainmeter 已做分支适配），属系统版本敏感方案；还可能有安全软件/兼容性风险。**本轮未验证、不采用**，如要升格正式功能须单独立项真机验证。
- 机制三：**Electron 透明/置顶窗（近似桌面共存）**。现有 `main.ts` 的旧壁纸窗是 `frame:false, transparent:true, alwaysOnTop:false, skipTaskbar:true, focusable:true` 普通窗 + `setIgnoreMouseEvents(clickThrough,{forward:true})`，但渲染层 `WallpaperView.vue` 已删、`#wallpaper` 会落回主 App，属残留死路径；本轮**不复用、不复活**旧壁纸画布/旧壁纸包。Electron 文档明确：Page Visibility 在 Windows 仅最小化/隐藏时为 `hidden`（被其他窗盖住不算），`backgroundThrottling` 默认开，隐藏时应停昂贵操作；`setIgnoreMouseEvents` 是整窗硬开关，`forward:true` 只转发鼠标移动，不能同时做到「桌面可点 + 控件可点」。
  - 非置顶透明普通全屏窗：能借 DWM 透出桌面壁纸/图标，但它是普通顶层窗，其他应用会盖在它上面；不开穿透时整个屏幕区域（含桌面图标）都被它截获点击，桌面图标看得见点不到；Win+D/最小化会把它收起；不嵌入壁纸层，多屏要每屏开窗；透明+blur 对 GPU 有成本。优点是零原生依赖、可交互、可一键关，最像「桌面共存」样机。
  - 置顶透明覆盖窗（`alwaysOnTop`/`screen-saver` 级）：能压在所有普通窗/全屏应用/游戏上，会打扰使用，不适合做默认常驻；Windows 没有独立于置顶的「桌面层」z-order。配合 `setIgnoreMouseEvents(true)` 可做不可交互氛围歌词，但控件点不到，需另设解锁/热键，且仍未进真壁纸层。
  - 应用内全屏沉浸页：最稳、无窗口层级/穿透问题，但只是盖住桌面，不是与桌面壁纸融合；若样机方案被否可作为退路。
- 本轮采用（样机边界，待 Claude 确认）：只做第三种里最保守的**非置顶透明无边框主屏工作区窗**（`#wallpaper-proto`，不盖任务栏、不置顶、不进 Wallpaper Engine/WorkerW）作为可开关的实验样机：设置里开关（每次启动默认关）、主窗负责播放/歌词/FFT 经主进程转发、封面取色半透明蒙层透出桌面壁纸、三行歌词+译文、极简底部胶囊、播放且无操作约 3.2s 自动隐藏控件/样机标、暂停/操作立即显形；隐藏/最小化时停 rAF 与频谱、停 CSS 过渡并让主窗停发频谱采样。**不改五套定版形态、不改旧壁纸包迁移、不把样机设成默认、不进正式版默认。** 真机需验：透明窗是否真透出桌面/图标与 DWM 效果、任务栏/多屏/DPI、Win+D/最小化/恢复、点击拦截范围、层叠与其他窗口关系、CPU/GPU 与隐藏后是否真停、Esc/退出恢复主窗；未验前一律记「代码层已改，待验证」。
- 待确认/还剩：① 请 Claude/Muse 确认样机走「非置顶透明窗近似」是否可接受（副作用是桌面图标区被截获点击、其他窗口会盖住它）；若不接受则退回应用内沉浸页或等原生 WorkerW 方案；② Mineradio 真实实现仍需作者信息或真机抓窗口层级才能确认；③ 若未来要做真桌面融合，先定路线（自建 WE Web 壁纸工程 vs WorkerW 原生注入）再做真机验证，不在本轮拍板。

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
