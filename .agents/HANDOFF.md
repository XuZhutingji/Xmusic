# 交接记录

最新在最上面。格式见 TEAM.md「交接」一节。

## 2026-12-16 CodeBuddy GitHub Actions iOS/安卓 workflow 触发核查（只读）
- 改了什么：仅追加本交接条目，未改任何代码 / CI 配置 / 业务文件。
- 动了哪些文件：`.agents/HANDOFF.md`。未动 `.github/workflows/*`、`ios-app/`、`desktop/`。
- 怎么测的 / 结果：GitHub 网页只读核查 Actions（本机 `gh` 未登录，未用 CLI）。
  - 安卓 `Build Android APK (debug)`（ubuntu-latest）：最近两次均**成功**——#2 commit `ed78c60`（1m57s）、#1 commit `18f659b`（2m1s）。触发与链路健康。
  - iOS `Build iOS IPA (unsigned)`（macos-14）：push 触发正常，但**从未成功**。最新 #47 commit `ed78c60` **cancelled**（2s），关键日志行：`The configuration 'macos-14-arm64-us-default' is not supported`；#45 commit `bce1049` **failed**（15m2s），关键日志行：`The job was not acquired by Runner of type hosted even after multiple attempts` / `Internal server error. Correlation ID: 5b008975-b65b-436e-a5e3-550fec2e9981` / `Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.`。#46 commit `18f659b` 同为 cancelled（2s）；#44–#25 全部 failed。
- 没验证的：未复跑 workflow、未读逐 step 全文日志（仅取状态与 annotations）、未下载/检查产物；gh 因未登录未用。
- 风险与下一步：iOS 失败发生在 runner 获取层（runner 配置不被支持 / 内部错误 / arm64 容量不足），非构建脚本编译错误；需仓库主人确认 macos-14 runner 可用性（换 macos-13/intel 或指定可用标签）后再判。安卓完工可用。本轮只读，无代码改动；分支 `workbuddy/3.14-ci-2`，未合 main、未 push。

## 2026-12-16 DeepSeek 手机端同步批量（stylePacks 对齐 / 方向布局 / 返回点击；deepseek/3.14-mobile-sync）
- 改了什么：
  - **stylePacks 定义层对齐 PC + 整套切换**：`ios-app/src/stylePacks.ts` 补齐 `home`/`playing`/`themeId`/`homeView`/`lyricsMode`/`lyricsPool` 与 `LyricsModeId`/`ThemeId`/`HomeView` 类型、`stylePackDef`、`pickPackLyricsMode`；五套 id/名称/元数据与 `desktop/src/renderer/stylePacks.ts` 逐字段一致（脚本比对 PASS）。`App.vue` 用 `packDef/packHomeView/isWallHome/packLyricsMode` 真驱动：`homeView:'wall'` 的 slant/rhythm/bravais 统一走拼贴墙（slant 斜切格+白强调、bravais 磁贴格+封面色、rhythm 曲风墙；bravais 不再是「回退为 rhythm 式」的轮播），carousel 的 misthand 恢复拍立得白框、free 恢复取景框虚线；播放页模板分支与逐字版式消费 `lyricsMode/lyricsPool`（bravais 按歌哈希在 poster/immersive 间变、每 4 行换副版式），`themeId` 落到 `theme-*` class/data 属性，不再只是换色。
  - **方向布局**：删掉 `style.css` 横屏整段 `!important` 叠写（empty/capsule/sheet/drawer/now stage）与失效的 chrome-idle 旧层，横屏布局统一收口到 `App.vue` 一处（胶囊居中且给 fab/盲盒留安全边、面板/提示/空状态唯一权威）；清理 App.vue 旧横屏重复块与 dead central-wrap/now-top 规则。竖屏/强转竖屏关键尺寸由 vw/vh/dvh 改 cqw/cqh（slant/misthand/rhythm 舞台、bravais 网格与字砖、cam-next 等），force-portrait 下不再被物理视口带偏。
  - **p1 字重叠（slant）**：拆词巨字字号/行高/gap 收紧、舞台上下按 cqh+安全区留白、上句固定到顶栏下方、底行固定贴胶囊上方（留 84px）；横屏矮屏拆词字号按 cqw/cqh 缩到 .64 倍并重算舞台/底行留白，长句不再压上句/底行。
  - **p2 只修动画与 UI 乱（misthand）**：`FogGlass.vue`/`CamText.vue` 一行未动，竖排/横排/邻句位置的字搭配方向不改；逐字过渡从 color/text-shadow/transform 0.9s 收敛为 opacity/transform/scale 短过渡（减少逐字重绘），竖排上句右移进安全边距不再压正文，主歌词/下一句/译文留白与字号改容器单位；播放页 idle 细进度线改浅色可读。
  - **p3 排太满（rhythm）**：`foliaGeom` 竖屏 6×11→5×9、横屏 11×6→8×6（格子约减 1/3，hole 仍 2×2），外圈 dim-2/3 不显示格名；起雾玻璃形态与字搭配未动，只把右侧封面卡挪到顶栏下方并收窄 brush-sub 防与卡片互压。
  - **p4/p5 竖屏**：free 的 cam-card 从底部挪到右上顶栏下（竖/横分别定位并收窄最小宽），cam-next 让出卡片宽度与安全底边；bravais 播放页隐藏邻句/译文/回声/粒子干扰、字砖墙网格与字砖字号全改 cqw/cqh 并限高裁剪、横屏另收紧；bravais 主页改回磁贴墙骨架（随 homeView）。顺带修掉 bravais 横屏网格按 vw/vh 画歪、字砖被物理视口放大的竖屏怪。
  - **返回点不动/按钮无反应**：`goBackLayer` 顺序改为 弹窗→盲盒→面板→播放页→胶囊展开（顶部返回键恒定直接回主页，不被胶囊展开吃掉；补上盲盒返回）；遮罩/面板返回/返回键/安卓 back/Esc 全走同一 `goBackLayer`；轮播中央卡补 `@click="tapCentral"`（此前只有 dblclick，手机点封面无反应），与拼贴墙中央格/舞台钮一致；长按松手补抑制点击防误触；播放页自动隐藏时顶栏其余内容隐身但仍占位、返回键常驻 44px 视觉热区可点且 `pointer-events:auto`，`pokeChrome` 在隐藏态点到已显形控件不先唤醒（避免顶栏位移导致 click 落空）；播放/暂停、面板、盲盒、提示、胶囊展开状态按既有规则自动显隐，播放中无操作 3.5s（播放页）/5s（主页）隐藏，暂停即显形。
- 动了哪些文件：`ios-app/src/stylePacks.ts`、`ios-app/src/App.vue`、`ios-app/src/style.css`；文档 `.agents/{TASKS,HANDOFF}.md`、`.agents/status/deepseek.md`。未改 `ios-app/src/services/` 音源与 VIP 链路、未改 `FogGlass.vue`/`CamText.vue`、未动 `desktop/`、未同步壁纸样机/资源、未提交任何密钥 Cookie 账号/生成物。
- 怎么测的 / 结果：`ios-app` 用 `npm ci --ignore-scripts --cache .npm-cache` 装依赖后 `npx vue-tsc --noEmit` 通过（exit 0）；`@vue/compiler-sfc` 编译 App.vue script/template/scoped style + 全局 style 通过；`postcss` 解析 App.vue 两段 style、style.css、perf.css 通过；Node 脚本对比两端 stylePacks 全部字段逐项一致 PASS；`git diff --check` 通过。`npm run build` 的 ensure-assets 还原 bunny/字体/ort 资源成功，但随包模型从 GitHub 下载 ECONNRESET 未完成，且本沙箱禁止 esbuild 子进程 spawn（EPERM），`vite build` 无法在本环境跑完（与既往轮次同一环境限制）；已清理 npm 缓存、还原产物与临时文件。未做真机/模拟器与截图，全部视觉/交互结论按铁律记「代码层已改，待验证」。
- 没验证的：真机/模拟器五套主页与播放页视觉并排（slant/bravais 新墙、misthand 拍立得/雾字、free 展柜运镜、rhythm 起雾玻璃原样）；横屏自然旋转与选横屏/竖屏强转两条路径的落点/安全区/字不压行；p1 长句横竖屏不压字；p2 帧率/逐字过渡手感与竖排上句不互压；p3 密度观感；p4/p5 竖屏卡片与字砖不溢出；返回键/顶部返回/安卓物理返回/遮罩/盲盒各层；播放中 3.5s/5s 自动隐藏与唤醒；预设事件整套切换。
- 风险与下一步：bravais/slant 主页由轮播改为拼贴墙属结构级变化（按 PC homeView 元数据对齐），需 Claude/Muse 真机并排确认是否接受；misthand 拍立得白框横屏已单独收窄，仍需真机核对高度；p2 去掉 color/text-shadow 过渡属观感微调，如需保留渐变更可只留 opacity/transform。等 Claude 验收后由 Muse 合并 main，不自行合 main、不 push；壁纸样机继续按门禁不同步。
## 2026-12-16 CodeBuddy 文档漂移更正 + 手机真机清单 + 三端打包审计
- 改了什么：①**更正文档漂移**——`.agents/ACCEPTANCE-PC.md` 第 I 节 I3 原写「声道法只在模型就绪前兜底（`SeparationPanel.vue:181-182`）」与实现不符，改为「模型未就绪保持原曲、不回中/侧声道法兜底」，锚定 `engine.ts:59` 与 `applySeparationGains()`（mid/side 恒 0、无双轨时原曲恒 1）；`desktop/docs/SEPARATION-RESEARCH.md` 补注「3.14 已停用声道法」，保留 2026-12-10 调研表原文。顺查：status/codex.md、TASKBOOK-3.14.md、ACCEPTANCE-PC.md I 节导语/第 8 节状态均与停用现状一致不动；DELIVERY-1.1.0.md / UI-CHANGELOG.md 为历史版本记录不改。②**新增手机真机验收清单** `.agents/ACCEPTANCE-MOBILE.md`：把 AUDIT-MOBILE-SYNC 九项问题（盲盒播放/封面、VIP、横屏、p1–p5、返回、预设整套切换）+ 灵动岛点开返回、锁屏大封面写成可执行真机步骤（测什么/怎么测/算过/证据/结论），与 ACCEPTANCE-PC.md 第 7 节 M1–M11 交叉引用；按用户要求标注「预置未执行，等 app 总体做好、三端齐了再验」。③**新增三端打包差距审计** `.agents/AUDIT-PACKAGING.md`：Windows exe / iOS IPA / 安卓逐条列构建入口、CI、签名现状与缺口。④`ACCEPTANCE-PC.md` 第 7/8 节加两处交叉引用与漂移更正记录。
- 动了哪些文件：`.agents/ACCEPTANCE-PC.md`、`.agents/HANDOFF.md`、`.agents/status/workbuddy.md`、`.agents/ACCEPTANCE-MOBILE.md`（新）、`.agents/AUDIT-PACKAGING.md`（新）、`desktop/docs/SEPARATION-RESEARCH.md`（补注）。**未改任何业务代码、CI 配置、五套定版播放页；p2 起雾玻璃保留本来效果；未提交密钥/Cookie/账号。**
- 怎么测的 / 结果：静态取证——读 `engine.ts:35-70` 与 `SeparationPanel.vue` 确认声道法已停用（midGain/sideGain 恒 0）；全仓 grep「声道法/兜底」分类核对当前态与历史文档；`wc -l` + `git show` 核实 `.github/workflows/build-ios.yml` 自 `7698ae6` 起即 64 行截断（模板 81 行，缺 zip/upload 步骤，自动构建从未成功）；`find` 核实安卓仅 `app/` 8 文件、无 gradle wrapper/根工程文件、无 keystore/证书/entitlements；`grep` 核实三端版本仍 3.1.3a、安卓无 cleartext/网络安全配置、iOS pbxproj `CODE_SIGN_STYLE=Automatic` 但无 Team ID、Codemagic 与 GitHub Actions 均 `CODE_SIGNING_ALLOWED=NO`。全部为文档/配置静态核对，未跑构建、未打包、未上真机。
- 没验证的：三端均未实跑构建/签名；GitHub Actions 与 Codemagic 云端 IPA 产物、Windows Setup.exe 安装体验、安卓 APK 产出均待验；手机 8 个执行项 + M1–M11 全部「预置未执行」；按用户要求等 app 总体做好再真机验收。
- 风险与下一步：①修/停用已损坏的 `build-ios.yml` 并改 `README-ios.md:19-22` 的「需手动建 workflow」漂移；②安卓工程骨架缺失为最大缺口，需补 gradle wrapper 与根工程文件 + CI + 签名；③三端升版 3.14a 并定签名/凭据方案（写 DECISIONS.md 待确认）；④三端产物齐备后按 `ACCEPTANCE-MOBILE.md` 真机过。分支 `workbuddy/3.14-mobile-doc`，本轮提交见下，**未合 main、未 push**，交 Claude/Muse 验收合并。

## 2026-12-16 CodeBuddy 手机↔PC 同步差距审计 + 音频分离验收节
- 改了什么：新增 `.agents/AUDIT-MOBILE-SYNC.md`——对照 desktop/ 当前 main 与 ios-app/（及安卓/iOS 壳），按「PC 定版后同步顺序」分门禁+五梯队逐项核九项已知真机问题（盲盒不播无封面、VIP 读不到、横屏、p1 字重叠、p2 动画、p3 排满、p4/p5 竖屏、返回点不动、预设无区别）；`.agents/ACCEPTANCE-PC.md` 新增第 I 节音频分离验收（I1 下了就能去、I2 下载不卡返回、I3 比例控制、I4 资源安全边界），6s/8s 与 I1–I3 判定线仍标「待用户确认」。
- 动了哪些文件：`.agents/AUDIT-MOBILE-SYNC.md`（新）、`.agents/ACCEPTANCE-PC.md`、`.agents/HANDOFF.md`、`.agents/status/workbuddy.md`。未改任何业务代码，未动五套定版播放页，p2 起雾玻璃保留本来效果。
- 怎么测的 / 结果：只读比对 desktop/ 与 ios-app/ 源码 + 既有手机自评文档；`diff` 核实两端 customSettings.ts 逐字一致、stylePacks.ts 与 BlindBox.vue 存在分叉；`grep` 核对会员链路（sync.ts:704-962）、盲盒兜底（BlindBox.vue:98-152、App.vue:386-448）、横屏/返回/各套布局代码锚点、桌面分离实现（SeparationPanel.vue/engine.ts/mdx.ts/electron/services/separation.ts）与 IPC；文档写完回读章节结构与「待用户确认」。结论：九项真机问题代码层均有修复痕迹，按 TEAM.md:37 一律记「代码层已改，待验证」；真正未同步的是壁纸播放器（PC 未定版，门禁不提前同步）、stylePacks 定义层、BlindBox 两端分叉、桌面模块化组件在手机端为内联实现。
- 没验证的：全部结论均为静态代码审计；未跑构建、未上真机/模拟器；未验证盲盒是否真出声、VIP 会员/权益真机读取、横屏/竖屏/字效各套截图与定版并排、预设事件在手机是否整套切形态、分离下载/切歌作废/比例控制真机行为。
- 风险与下一步：门禁项（壁纸样机/搜索判定线/p2 玻璃重做）先由 Muse 定版；共享文件（stylePacks、BlindBox）分叉需定版后对齐；再按审计文档第 7 节顺序交实施与真机验收。分支 `workbuddy/3.14-mobile-audit`（提交 `68570e4`，未合 main、未 push），等 Claude 验收合并。
## 2026-12-16 DeepSeek desktop 资源占用修复（R4/R1/R2/R5/R6，R7 只测量；deepseek/3.14-resource）
- 改了什么：
  - **R4 后台节流动态开关**：主窗 `backgroundThrottling` 由 `false` 改回 `true`（隐藏/最小化恢复 Chromium 定时器与 rAF 节流）；新增主进程 `syncMainBackgroundThrottling()`，仅在确有后台精确节奏任务时用 `webContents.setBackgroundThrottling(false)` 临时放开——壁纸播放器样机窗 / 旧壁纸窗 / 桌面歌词窗可见（主窗常被最小化但仍要 70~120ms 推歌词与频谱）、扫码轮询会话在飞（渲染层 1.2s setTimeout 轮询）；窗关/会话清立即恢复节流。桌面歌词窗、壁纸窗显式 `backgroundThrottling:true`。因临时关闭节流时 Chromium 可能仍把 `document.hidden` 报成 false，新增 `setWindowActivitySuspended()`：App 在壁纸样机可见（`wallpaperProtoOn && wallProtoVisible`）时显式挂起主窗装饰动画/频谱，退出恢复，避免主窗在样机背后偷跑 rAF。
  - **R1 全屏 WebGL 粒子降耗**：新增 `viz/budget.ts`（clean-room）：像素比封顶 1.5→1.25，并设单帧像素预算 2.8MP（4K 屏自动降倍，下限 0.7）；常规帧率门控 30fps（原 60fps），失焦低功耗 15fps（沿用），隐藏由 `windowActivity.hidden` 停帧；`scene.ts` 与 `fallback2d.ts` 共用同一预算。不改粒子数量/配色/透明度/构图。
  - **R2 getSpectrum 每帧零分配**：`audio/engine.ts` 模块级复用 `Uint8Array` + `subarray` 视图；无 analyser 时复用零缓冲；`viz/dsp.ts` 的 `BandSmoother` 复用 raw 64 段缓冲并缓存 log 桶边界，去掉每帧 `new Uint8Array`/`new Float32Array`/边界数组分配。返回共享只读视图，调用方仅即时消费（已核对 scene/fallback2d/App 的 Array.from 均不持有）。
  - **R5 backdrop-filter 残留大面积收敛**：`perf.css` 把漏在面板实底化名单外的 `.viz-panel`（原生效 blur(20px)）并入统一实底（`backdrop-filter:none`，含雾字包）；盲盒全屏纱幕 `.bb-veil` 整屏 blur 9px→5px（形态/层次不变）；清理 ControlPanel/CommandPalette/TopCapsule/PlayerBar/AddToPlaylist/App(`.pack-flash`)/VizSettingsPanel 中已被 `perf.css !important` 覆盖的死声明（无视觉变化）。未动 `NowPlayingView.vue` 五套定版与 `FogGlass.vue`。
  - **R6 封面解码缓存与尺寸上限**：主进程 `coverImage.ts` 加 URL→data URL 复用缓存（32 条 / 16M 字符双上限 LRU）、失败 20s 退避、并发去重、`nativeImage` 将最长边 >768px 的封面缩到 768 再回传（降 IPC 体积与渲染层解码内存）；渲染层 `coverColor.ts` 的 `paletteCache` 加 64 条 LRU、`imageCache` 改 LRU 24 条、CORS/取色失败 60s 退避且保留已解码图不再每次切回重下（完全失败不缓存坏 Promise）。
  - **R7 起雾玻璃只测量不改**：`FogGlass.vue` 一行未动（保留本来效果）。代码层记录：canvas 宽度封顶 960px、单帧 20+ 次 drawImage、进度收敛后 ~20fps、`active`/`document.hidden` 双门控、字形/染色/预渲染层缓存。未做真机采样，测量方法见下。
- 动了哪些文件：`desktop/electron/main.ts`、`desktop/electron/services/coverImage.ts`、`desktop/src/renderer/{App.vue,audio/engine.ts,services/coverColor.ts,composables/useWindowActivity.ts,styles/perf.css,viz/dsp.ts,viz/fallback2d.ts,viz/scene.ts}`、`desktop/src/renderer/viz/budget.ts`（新）、`desktop/src/renderer/components/{AddToPlaylist,BlindBox,CommandPalette,ControlPanel,PlayerBar,TopCapsule,VizSettingsPanel}.vue`；文档 `.agents/{TASKS,HANDOFF}.md`、`.agents/status/deepseek.md`。未动 `ios-app/`、`src/shared/ipc.ts`、`preload.ts`、五套定版播放页、`FogGlass.vue`、音源/VIP/密钥。
- 怎么测的 / 结果：在 `desktop/` 用从兄弟 worktree 复制且未提交的本地 `node_modules` 跑 `npm run typecheck:electron`、`npm run typecheck:renderer` 均 0 错误；`git diff --check` 通过；`dsp.ts` 用 TypeScript `transpileModule` 做无子进程 smoke（`logBucket64`/`BandSmoother` 两帧输出三频段 >0）通过；`scripts/test-stage4.mjs` 因本沙箱禁止 esbuild 子进程 spawn 报 EPERM 未跑完（与壁纸轮同样环境限制）；`viz/budget.ts` 纯函数已静态核对（1080p→1.16、1280×800→1.25、4K→0.7 下限）。全部为代码层验证，未在 Windows 真机 Electron 运行。
- 每项预期省什么 / 怎么测（真机）：
  - R4：预期隐藏/最小化时渲染层 rAF/定时器从满速降到 Chromium 节流档，后台 CPU 与耗电显著下降；验证：主窗最小化 60s 对比 Windows 任务管理器 / Electron 任务管理器 CPU 前后（旧版 vs 本轮），并回归「开门壁纸样机时歌词/频谱持续更新不卡顿、退出后恢复」「扫码时最小化主窗仍能扫成功」「桌面歌词最小化主窗仍更新」。
  - R1：预期 GPU/CPU 约减半（60→30fps）+ 高分辨率屏填充像素降约 30%（dpr 1.5→1.25）；验证：DevTools Rendering FPS meter 应稳定≈30、失焦≈15、最小化停帧；Performance 面板录 10s 对比 GPU/CPU 与三套粒子模式观感；4K/150% 缩放各看一次粒子清晰度。
  - R2：预期长时播放可视化期间 GC 事件与分配速率降到 0/帧；验证：DevTools Memory Allocation instrumentation on timeline 录 30s，看 `getSpectrum`/`BandSmoother.update` 不再产生 Uint8Array/Float32Array 分配；歌声频谱响应与旧版一致。
  - R5：预期去掉 viz-panel 一块 20px 整面板重采样与盲盒整屏 9→5px 模糊成本；验证：DevTools Rendering → Paint flashing / Layer 面板核对 `.viz-panel`、`.bb-veil` 真正生效的 backdrop-filter；与旧版截图并排核对 viz 面板底色与盲盒背景（重点雾字包）；五套播放页逐屏确认未受影响。
  - R6：预期反复切歌不再重复下载/解码同一封面，长时运行 palette/img 缓存有界，超大封面占用的 IPC/解码内存下降；验证：DevTools Network 反复切回同一首歌封面只请求一次；Memory 面板看 Img/Decoded 稳定；主进程日志或断点确认缓存条目 ≤32、总字符 ≤16M；封面取色与 p2 雾玻璃/盲盒观感无变化。
  - R7：预期不省（不改形态），只量化预算；真机在 p2 雾玻璃模式用 DevTools Performance 录 10s，统计 FogGlass canvas 每帧耗时/帧率与 Electron GPU/CPU 占用，若超预算记录数据交 Muse 定夺，不自行降质。
- 没验证的：以上全部真机性能数据、壁纸样机与桌面歌词/扫码交互回归、五套播放页与 p2 雾玻璃视觉截图核对、封面尺寸上限在真实 QQ/网易云封面（含 PNG/WebP/超大图）上的效果、R4 下双轨 250ms 同步在最小化时的漂移（事件驱动仍在，隐藏计时器可能降到 ~1s，需 C 组真机回归）。
- 风险与下一步：R4 动态放开节流期间主窗渲染层不节流（已用显式挂起停装饰动画，只留数据推送）；R5 盲盒纱幕 9→5px 与 viz 面板实底化是可见层的轻微改动，请 Muse 真机并排截图确认；R7 若真机超预算再议。等 Claude 验收，Muse 合并 main，不自行合 main、不 push。

## 2026-12-16 CodeBuddy 第二轮九项验收步骤 + 资源占用只读审计
- 改了什么：`.agents/ACCEPTANCE-PC.md` 新增第 G 节，把第二轮九项（P1 VIP/下架徽标透传、P2 超时取消 AbortSignal、Q1 扫码会话全态清理、Q2 假成功防御、Q3 旧二维码清空、Q4 歌单 >50 截断提示、P4 文档漂移静态核对、P3 guid 评估复核、P5 不联网断言脚本）写成可执行验收步骤，锚定最新代码行号；新增第 H 节壁纸播放器样机预置验收节（开关/融合感/资源占用/隐藏UI/关掉后恢复原样）；把 A5/B2/B5/C2 的旧「代码缺口」注意改为「已改待验证」；6s/8s 搜索判定线仍标待用户确认。另新增 `.agents/AUDIT-RESOURCE.md`，只读审计常驻定时器、频谱/动画循环、backdrop-filter、图片解码四类热点并给建议顺序。
- 动了哪些文件：`.agents/ACCEPTANCE-PC.md`、`.agents/AUDIT-RESOURCE.md`、`.agents/HANDOFF.md`、`.agents/status/workbuddy.md`。未动任何 `desktop/` 业务代码，未动五套定版播放页，未动 p2 起雾玻璃效果。
- 怎么测的 / 结果：静态审计 + 文档回读（git show 核对第二轮修复提交 1723448、Grep 核对当前代码行号、grep 标题结构与 6s/8s 保留）；未做真机验证。
- 没验证的：G 节九项全部待真机/构建脚本验收（G9 断言脚本本轮未跑）；H 节样机机制未核实、样机未产出，全部不判过；资源审计所有性能结论待真机采样数据。
- 风险与下一步：请 Claude/Muse 先核对 diff 与行号锚点，真机按 G/H 执行后判过；R1/R3/R4 性能改动与 P3 guid 均属设计取舍，待 Muse/用户确认后再动，且不与五套定版/p2 雾玻璃视觉冲突。分支 workbuddy/3.14-accept2 待验收合并，不自行合 main、不 push。
## 2026-12-16 Codex UI 去繁与资源占用（Windows 先行）
- 改了什么：①顶胶囊「搜索歌曲」文字默认收起只留图标、hover/聚焦展开，静止透明度 0.62→0.74 保对比度；常驻三控件+盲盒入口已有 chromeIdle 自动隐藏（播放页 3.5s/主页 5s，鼠标/滚轮/按键唤醒），本轮只复核未改。②新增 windowActivity 全局状态：窗口隐藏/最小化/遮挡→频谱（three.js 与 2D 兜底）直接停帧、运镜 rAF 停、粒子地形停、圆环光标循环停、流体光斑 CSS 动画暂停；窗口失焦→频谱降 ~15fps、粒子地形降 ~20fps；回焦/回显全部自动恢复。音频双轨同步 250ms 定时器保留（后台播放必需）。
- 动了哪些文件：desktop/src/renderer/composables/useWindowActivity.ts（新）、components/{VizBackground,FluidBackground,ParticleTerrain,RingCursor,NowPlayingView,TopCapsule}.vue、viz/{scene,fallback2d}.ts；.agents/{TASKS,HANDOFF}.md、status/codex.md。未动搜索/起播链路（无新增扇出请求）、未动五套定版播放页形态、未动 p2 雾玻璃实现。
- 怎么测的 / 结果：npm run typecheck:electron、typecheck:renderer、build:electron、test:audit-pure（11/11 PASS）全过；git diff 核对仅上述文件。
- 没验证的：Electron 真机窗口最小化/遮挡/失焦的实际帧率与恢复、顶胶囊 hover 展开手感、五套风格包逐屏对比度截图核对；一律按「代码层已改，待验证」记。
- 风险与下一步：失焦降帧后歌词/频谱静止感更强属预期；等待 Claude 验收后 Muse 合并，Codex 不自行合 main。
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
## 2026-12-16 Codex 音频分离「下了就能去」
- 改了什么：模型不进 git/安装包；UVR-MDX-NET-Voc_FT 首用由主进程后台流式下载到 userData/models，保留进度事件并新增取消 IPC，SHA-256 校验通过后原子改名。推理从渲染主线程搬到 module Web Worker（ORT WebGPU 优先/WASM 兜底），worker 可终止取消。切歌/恢复原曲/面板卸载统一 generation 守卫并同时取消下载/推理；结果只存回起跑时锁定的那首歌缓存。引擎去掉模型未就绪时的中/侧声道伪分离，未就绪保持原曲；恢复原曲先淡出双轨/淡回原轨再卸载，减少爆音。CSP 补 connect-src 以允许本地代理模型/音源 fetch。模型体积、SHA-256、许可证与“是否需要加速镜像”写入 .agents/DECISIONS.md 标待确认。
- 动了哪些文件：desktop/electron/services/separation.ts、desktop/electron/main.ts、desktop/electron/preload.ts、desktop/src/shared/ipc.ts、desktop/src/renderer/audio/separationWorker.ts（新）、desktop/src/renderer/audio/separationWorkerClient.ts（新）、desktop/src/renderer/components/SeparationPanel.vue、desktop/src/renderer/audio/engine.ts、desktop/index.html；.agents/{DECISIONS,TASKS,HANDOFF}.md、.agents/status/codex.md。
- 怎么测的 / 结果：desktop 下 npm run typecheck:electron、npm run typecheck:renderer 均 0 错误；npm run build:electron 后 npm run test:audit-pure 11/11 PASS；git diff --check 通过。build:renderer 在本副本仍被既有缺失 bunny-icon.png 资产挡住，非本轮引入。
- 没验证的：Electron/Windows 真机未跑：模型实际下载速率、取消按钮、Worker ORT WebGPU/WASM 成功率、整首分离耗时、切歌/返回不串结果、恢复原曲听感无爆音均待验；按规则记“代码层已改，待验证”。
- 风险与下一步：当前只用 UVR 官方 GitHub release 直链，未自行加第三方加速域名；若真机首下仍慢，需用户确认镜像/自建通道后再改。已提交本分支，不自行合 main、不 push。
## 2026-12-16 Codex 分离双轨节流小修 + BlindBox图源合规
- 改了什么：
  - R4：新增 `background:precise-work` IPC；分离双轨 250ms 同步定时器建立时向主进程声明 preciseWork，主窗最小化也保持节流关闭；清双轨/恢复原曲时撤下。壁纸样机、壁纸窗、桌面歌词、扫码原判定取并集，不误伤。
  - BlindBox：手机 demo:3 的 kuwo 封面换成网易云专辑封面；两端组件主体对齐（封面/光晕失败兜底、演示曲可揭晓播、分享卡兜底），桌面保留主进程 fetchCoverImage 取图，避免 CDN CORS 导致分享图缺封面；桌面 App 补真曲演示池与按歌名+歌手搜播兜底。
- 动了哪些文件：`desktop/electron/main.ts`、`desktop/electron/preload.ts`、`desktop/src/shared/ipc.ts`、`desktop/src/renderer/audio/engine.ts`、`desktop/src/renderer/App.vue`、`desktop/src/renderer/components/BlindBox.vue`、`ios-app/src/components/BlindBox.vue`；`.agents/HANDOFF.md`、`.agents/status/codex.md`。
- 怎么测的 / 结果：desktop `npm run typecheck:electron` 0 错误、`npm run typecheck:renderer` 0 错误、`npm run test:audit-pure` 11/11 PASS；手机端无独立 typecheck 脚本，`npm run build` 在 ensure-assets 下载 bundled model 阶段阻塞未完成，改跑其中的 `npx vue-tsc --noEmit` 0 错误。
- 没验证的：Windows/Electron 真机未跑（主窗最小化时分离双轨漂移、节流撤下/恢复、壁纸与扫码放行）；手机/PC 盲盒真机未跑（kuwo 换网易云封面加载、演示搜播、封面失败兜底、分享卡）。一律记“代码层已改，待验证”。
- 风险与下一步：`setStemTracks` 内部先 clear 后 set，IPC 状态最终为 true；如真机发现竞态可改为状态开关直写。BlindBox 对齐后需并排看两端卡片/立方体/分享卡无布局回退。分支 `codex/3.14-sepfix`，不自行合 main、不 push。
