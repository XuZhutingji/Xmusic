# 交接记录

最新在最上面。格式见 TEAM.md「交接」一节。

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
