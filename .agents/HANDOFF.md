# 交接记录

最新在最上面。格式见 TEAM.md「交接」一节。

## 2026-12-16 DeepSeek 壁纸融合机制核实 + 壁纸播放器样机（deepseek/3.14-wallpaper）
- 改了什么：
  - 机制核实：读 REFERENCES-3.14.md 笔记 7/8 + desktop 现有代码，结合 Wallpaper Engine 官方 CLI/壁纸类型文档、Electron BrowserWindow/Page Visibility 文档与 WorkerW 社区资料，写清三条路线（Wallpaper Engine 对接、桌面层 WorkerW 注入、Electron 透明/置顶窗）各自可行点与代价限制，结论已写入 `.agents/DECISIONS.md` 标「待 Claude 确认」；明确 Mineradio 不是网页壁纸、其真实实现从笔记无法断言、本轮未真机验证不拍板。**本轮没有实现 Wallpaper Engine 对接或 WorkerW 注入。**
  - 样机：新增默认关、设置里开的「壁纸播放器样机（实验）」。设置入口在右下面板「更多 → 舞台与桌面」与命令面板；开启后主窗最小化，开独立无边框透明窗（`#wallpaper-proto`，铺主屏工作区、非置顶、不盖任务栏），封面取色半透明蒙层透出桌面壁纸 + 三行歌词/译文 + 极简底部胶囊（封面/上一首/播放暂停/下一首/进度/时间）；播放且约 3.2s 无操作自动隐藏胶囊与样机标，暂停/移动/按键立即显形，Esc/退出钮退出并恢复主窗。低资源：样机窗默认 `backgroundThrottling:true`，隐藏/最小化时停 rAF 频谱绘制、清画布、停 CSS 过渡，并通过主进程 `wallpaper-proto:view-state` 让主窗停止 40 bins 频谱采样与状态推送；暂停也停频谱；未修改五套定版形态、未复活旧壁纸包/旧 WallpaperView。新增 `WallpaperProtoPayload`、样机 IPC 通道与 preload API；旧壁纸残留 IPC 保持原样未复用。
- 动了哪些文件：`desktop/src/shared/ipc.ts`、`desktop/electron/preload.ts`、`desktop/electron/main.ts`、`desktop/src/renderer/main.ts`、`desktop/src/renderer/App.vue`、`desktop/src/renderer/stores/ui.ts`、`desktop/src/renderer/components/WallpaperProto.vue`（新）、`desktop/src/renderer/components/ControlPanel.vue`、`desktop/src/renderer/components/CommandPalette.vue`；文档 `.agents/{DECISIONS,TASKS,HANDOFF}.md`、`.agents/status/deepseek.md`。未动 `ios-app/`、`stylePacks.ts`、五个定版主页/播放组件、音频链路业务逻辑、密钥/Cookie。
- 怎么测的 / 结果：在 `desktop/` 用同 package-lock 的本地 `node_modules`（从兄弟 worktree 复制，未提交）跑 `npm run typecheck:electron`、`npm run typecheck:renderer`，两条均 0 错误通过；`git diff --check` 通过；静态自查默认值 `wallpaperProtoOn:false`、旧 `WallpaperView.vue` 未复活、uiStore 未恢复 `wallpaperWindowOn`。顺手跑既有 `scripts/test-style-packs.mjs` 在本工作副本被基线已有的 `NowPlayingView`「人声进胶囊+静止隐退」断言拦住（main 基线文件同样无该标记，与本次改动无关）；`scripts/test-wallpaper.mjs` 因本沙箱禁止子进程 `spawnSync cmd` 报 EPERM 未跑完。**均为代码层验证，未在 Windows 真机 Electron 窗口运行过。**
- 没验证的：真机透明窗是否真透出桌面壁纸/图标与 DWM 合成、任务栏与多屏/DPI、Win+D/最小化/恢复与层级关系、桌面图标/其他窗口点击拦截、主窗最小化-样机窗显示-退出恢复主窗联动、歌词/封面取色/FFT 数据在独立窗的真实同步与帧率、自动隐藏与唤醒手感、隐藏/最小化后 CPU/GPU 是否真降、Esc/关闭/崩溃恢复；Wallpaper Engine CLI/工程方案与 WorkerW 注入均未实际对接验证；性能未测。按铁律一律只写「代码层已改，待验证」。
- 风险与下一步：样机是非置顶透明普通窗近似桌面共存，会截获其区域内桌面图标点击、会被其他应用窗口盖住、最小化后需从任务栏恢复主窗；主窗恢复后样机仍在背后（可在设置/命令面板关闭）。等 Claude 验收合并（不自行合 main、不 push）；待 Claude/Muse 确认机制结论与样机边界后，真机按 DECISIONS 列表逐项验；若要升格真桌面融合，先定「自建 WE Web 壁纸工程」或「WorkerW 原生注入」路线并单独立项验证，样机不进入正式默认。

## 2026-12-16 Codex desktop 审计修复
- 改了什么：搜索结果透传 isPaid/unavailable 到 SearchSong/UI 并加 VIP/下架徽标（不静默删除 VIP）；searchAll 超时把 AbortSignal 透传到 QQ/网易云搜索、直链解析和探针，探针首块定时器已清理；扫码诊断脱敏疑似凭据整值打码；expired/error 关面板/切平台与取码开始都清旧 QR 会话；success 无 cookie 返回 error 不假成功并保留会话；loading/expired/error 清空旧二维码；同步歌单 UI 限勾 50 个并提示分批；desktop/HANDOFF.md 去掉酷我漂移并按代码改时长闸门；新增不联网 dist-electron 断言脚本。QQ guid 持久化按 P3 评估暂不改，结论写入 DECISIONS.md。
- 动了哪些文件：desktop/electron/{main.ts,services/musicSource.ts,services/qrLogin.ts,api/sources/{qq,netease,validate}.ts}；desktop/src/shared/ipc.ts、renderer/stores/{search,settings}.ts、components/SearchPanel.vue；desktop/scripts/test-audit-pure.mjs、package.json；desktop/HANDOFF.md；.agents/{TASKS,DECISIONS,HANDOFF}.md、status/codex.md。
- 怎么测的 / 结果：npm run typecheck:electron、npm run typecheck:renderer、npm run build:electron、npm run test:audit-pure 全通过；audit-pure 11/11 PASS。
- 没验证的：Electron 真机 UI 搜索/徽标、超时取消性能、扫码全态与自动刷新、QR 会话取消、会员 Cookie VIP 播放、同步歌单导入；P3 结论也需 C2/D2 真机复核。
- 风险与下一步：按 TEAM.md 记「代码层已改，待验证」；等待 Claude 审查后 Muse 合并，Codex 不自行合 main。

## 2026-12-16 CodeBuddy PC 验收清单可执行版 + desktop 搜索/扫码审计
- 改了什么：把上一轮（merrow 工作区，2026-12-14）PC 真机验收清单按最新 `desktop/` 与 3.14 任务书重锚定成可执行手册；搜索判定线完整歌名 6 秒 / 部分词 8 秒按 DECISIONS.md 标「待用户确认」。新增 desktop/ 搜索与扫码只读审计问题清单。
- 动了哪些文件：`.agents/ACCEPTANCE-PC.md`（新）、`.agents/AUDIT-DESKTOP-SEARCH-QR.md`（新）、`.agents/status/workbuddy.md`、`.agents/HANDOFF.md`。未改任何业务代码。
- 怎么测的 / 结果：重读 TEAM.md / TASKBOOK-3.14.md / REFERENCES-3.14.md / TASKS.md；逐文件静态审计 `desktop/electron/api/sources/{qq,netease,validate}.ts`、`api/http.ts`、`services/{musicSource,qrLogin}.ts`、`main.ts`、`renderer/stores/{search,settings}.ts`、`components/{SearchPanel,SettingsPanel}.vue`、`shared/ipc.ts`；文档写完后回读核对。审计结论：搜索 5 项问题（P1 结果无 VIP/权益标记影响 A5；P2 超时不取消底层请求；P3 QQ guid 不稳定待真机；P4 文档仍写酷我；P5 核心纯函数缺单测），扫码 4 项（Q1 expired/error 态关面板未取消主进程会话；Q2 success 无 cookie 假成功；Q3 旧二维码残留；Q4 同步 >50 歌单静默截断）；合规通过项 3 项（诊断脱敏、竞态守卫、音源合规）。
- 没验证的：全部结论均为静态审计，未在真机/模拟器运行；按 TEAM.md:37 一律记「代码层已改，待验证」。PC 验收清单本身尚未执行。
- 风险与下一步：P1/P3/Q1/Q4 会影响 A5/C2/B2/B5 判定，建议 Codex 先修或 Muse 确认按现状验收；6s/8s 判定线待 Muse/用户定稿。分支 `workbuddy/3.14-acceptance` 待 Claude 验收后由 Muse 合并，不自行合 main。
## 2026-12-16 Codex PC 搜索慢/QQ 0 首修复
- 改了什么：聚合搜索不再在返回前做直链预校验扇出（相关性排序直接返回，完整直链校验留给起播 resolveAudio）；QQ 搜索保持 legacy-first 竞速，并为 legacy/desktop/smartbox 通道补齐结果/失败诊断日志；忽略本地 .cache。
- 动了哪些文件：desktop/electron/services/musicSource.ts、desktop/electron/api/sources/qq.ts、desktop/.gitignore、.agents/TASKS.md、.agents/status/codex.md。
- 怎么测的 / 结果：Windows 侧 typecheck electron+renderer 通过；build:electron 通过；test:stage3 6/6 通过（QQ 解析、代理拉音频字节、Range、VIP 分类、白名单/404）。真实搜索复测「虚拟」「晴天 周杰伦」：QQ legacy 251–527ms 返回 15/30 首，聚合 276/392ms 返回 3/4 首；每条 QQ 通道 result/elapsed 日志可见。test-audio-source.mjs 有既有失败（QQ 本人歌单解析 1!==2，改动前同样失败）。
- 没验证的：Electron 真机 UI 搜索、搜索入库、点歌起播/VIP Cookie 直链、原版过滤在用户网络/账号下的完整链路；QQ 通道不同地区/登录态组合。另外，build:renderer 完整打包受仓库缺失 bunny-icon.png 阻塞，stage2 受 better-sqlite3 native 绑定缺失阻塞（均为改动前环境/仓库问题，未在本次顺手修）。
- 风险与下一步：搜索结果里可能有暂不可播的原唱，起播时会明确报错或聚合匹配；Muse 真机验收后再合并，不要由 Codex 自并。
## 2026-12-14 DeepSeek PC UI 硬编码颜色收口为变量 + 低风险去繁
- 改了什么：扫描 `desktop/src/renderer` 的 UI 控件与面板，把不随封面/风格包的硬编码颜色换成 `--ui-*` / `--cover-*` / `--text-*` / `--danger` 令牌（底栏播放胶囊、顶胶囊、右下面板、搜索/命令/会员账号/自定义/粒子设置面板、加入歌单菜单、桌面歌词小窗、主页盲盒入口/隐藏进度线/风格切换 toast）。全局只新增一对反相控件令牌 `--ui-invert-bg/--ui-invert-ink`（雾字浅色包取反），`perf.css` 与 `ControlPanel` 的开态圆钮/开态 tab 从写死 `#f4f6f5/#191a1e/#14181d` 改为吃令牌；平台品牌色（QQ 绿/网易云红）保留色相并与当前墨色相混，深浅包都能读清；错误红改吃 `--danger`；二维码近白静区保留固定近白（扫码必需）。低风险去繁：删除 v10 全局已 `display:none` 的死 UI 标记——TopCapsule 左上歌单/返回段与分隔线、SearchPanel 标题/说明/平台注释；TopCapsule 去掉无用 prop/emit，App.vue 调用收成 `<TopCapsule />`。桌面歌词小窗改为同一套封面取色（已唱/当前字跟封面，不再写死粉紫）。
- 动了哪些文件：`desktop/src/renderer/App.vue`、`components/{AddToPlaylist,CommandPalette,ControlPanel,CustomSettingsPanel,DesktopLyrics,PlayerBar,SearchPanel,SettingsPanel,TopCapsule,VizSettingsPanel}.vue`、`styles/global.css`（仅新增 2 行令牌）、`styles/perf.css`；文档 `.agents/{TASKS,HANDOFF,DECISIONS}.md`、`.agents/status/deepseek.md`。未动 `electron/`、`src/shared/`、stores、音频链路、手机端 `ios-app/`，未动五套定版主页/播放形态、盲盒 v5、开屏动画、封面占位、粒子/歌词配色与预设色样。
- 怎么测的 / 结果：`npm ci --ignore-scripts` 后 `npm run typecheck:renderer`（vue-tsc）0 错误；用 `@vue/compiler-sfc` 逐个编译 11 个改动 SFC（script/template/scoped style）全通过、`postcss` 解析 `global.css`/`perf.css` 通过；CSS 括号配平检查通过。`npm run build:renderer` 完成模块转换后因仓库未带二进制资产 `src/renderer/assets/bunny-icon.png`（见 `desktop/ASSETS.md`）中止，属本工作副本既有缺件，非本次改动引入。
- 没验证的：未在 Windows 真机/Electron 渲染窗口里实际查看五个风格包（尤其雾字浅色包）的对比度与切换效果，未截图/录屏并排核对；所有视觉结论均为「代码层已改，待验证」。
- 风险与下一步：改动集中在 scoped 样式与令牌读取，预期不改布局/点击/功能；桌面歌词新增封面取色依赖 `window.api.fetchCoverImage` 在歌词小窗可用（未真机验证，取不到色会回退到 CSS 兜底）。遗留未删的未引用旧组件 `DynamicIsland.vue`、`StylePackHome.vue`、`MidPlayer.vue`、`WaveformBars.vue`、`RingCursor.vue`（仍含硬编码色）与 `CoverImg` 占位渐变未动，待 Muse 定夺。分支 `deepseek/3.14-batch` 已提交，等 Muse 验收，不合并 main。

## 2026-12-13 Muse 建立协作规则
- 改了什么：新增 TEAM.md 与 .agents 共享区（任务看板、已定决定、交接记录、四份状态文件）。
- 动了哪些文件：TEAM.md、.agents/*
- 怎么测的 / 结果：提交后回读仓库确认文件存在。
- 没验证的：Orca 在用户电脑上的实际接入（Codex / DeepSeek Harness / CodeBuddy 登录与工作区）。
- 风险与下一步：用户在天选2装 Orca 并打开本仓库后，第一次派活验证全流程。
