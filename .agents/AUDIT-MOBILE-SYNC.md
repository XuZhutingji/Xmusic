# 手机端 ↔ PC 同步差距审计（3.14a · 静态代码取证，未真机）

> 对象：对照 `desktop/`（当前 `main`）与 `ios-app/`（Vue 3 + Capacitor 6；安卓壳 `ios-app/android/`、`ios-app/src/services/`）。
> 方法：只读源码比对 + 既有手机自评/修复记录（`ios-app/docs/mobile-2.0-self-review.md`、`mobile-bugfix-report.md`、`mobile-3.1-sync.md`）；**本轮不改业务代码、未跑真机/模拟器**。
> 结论口径只有三档：`已同步（代码层）` / `代码层已改，待验证` / `存在差距（未同步）`。禁写「已修好」（`TEAM.md:37`）。
> 铁律：先 PC 定版再同步手机（`:32`）；已定版五套播放页不乱动、p2 起雾玻璃保留本来效果（`:33`）；音源只 QQ + 网易云原唱完整版带封面、VIP 只走本人会员不绕付费墙（`:34`）；clean-room（`:35`）；三端齐了才发（`:36`）；不提交凭据（`:60`）。

---

## 0. 结论速览（按「PC 定版后同步顺序」排优先级）

| 梯队 | 项 | PC（`desktop/` main） | 手机（`ios-app/`） | 判定 |
| --- | --- | --- | --- | --- |
| 门禁 | 壁纸播放器 | 有 `WallpaperProto.vue` + 机制核实 commit `01b0a06`，但 `TASKS.md:20` 仍待验收 | 只有 `default-wallpaper-mobile.mp4.b64` 资源，无样机组件 | **PC 未定版 → 手机不提前同步** |
| 1 | 盲盒不播 / 无封面 | `components/BlindBox.vue`：演示曲无静态封面、演示不 emit play、取色走 `fetchCoverImage` | 同组件**已分叉**：真 CDN 封面 + 首字渐变兜底 + 演示搜播兜底；`App.vue:386-448` 真曲池/封面优先 | 代码层已改，待验证；两端实现**存在分叉** |
| 1 | VIP 读不到 | `qrLogin.ts` 会员判定 + 搜索行 VIP/下架徽标（`G1/A5`） | `sync.ts:704-962` 同口径会员深挖/探针、`sources.ts` 权益映射、`App.vue:3397,3430` 显示 | 代码层已同步，待验证；UI 徽标形态与 PC 不一致 |
| 1 | 返回点不动 | 命令面板/Esc 逐层退（`NowPlayingView.vue:103`） | `App.vue:89-101,287-310,2853-2862,2893` 逐层栈 + 常驻返回键 + 安卓 history | 代码层已改，待验证 |
| 2 | 横屏 | 桌面窗口无方向概念（不适用） | `App.vue:204-253,4867-4965,5200-5318` + `style.css:49-85,938-965` 完整横屏布局 | 代码层已改，待验证；CSS 多处 `!important` 叠写有冲突风险 |
| 2 | p4/p5 竖屏 | `stylePacks.ts` 有 `homeView`/`lyricsMode`/`lyricsPool` 元数据 | `stylePacks.ts` 仅 id/name/hint（**简化版**） | **定义层存在差距**；布局代码层有实现，待验证 |
| 3 | p1 字重叠 | 定版播放页（只验不改） | `App.vue:1154,4173-4206,4744-4783,5800-5814` 巨字自适应/防重叠/横屏收紧 | 代码层已改，待验证 |
| 3 | p2 动画 / 起雾玻璃 | 定版 + Muse 重做中（`TASKS.md:8`） | `FogGlass.vue`/`CamText.vue` + `mobile-3.1-sync.md:58-67` 逐帧写自身、静态阴影 | 代码层已改，待验证；**铁律：不改起雾玻璃本来效果** |
| 3 | p3 排满 | 定版封面墙 | `App.vue:1123,451-459` 格子密度降档、竖屏 4×5/6、横屏 8×4 | 代码层已改，待验证 |
| 4 | 预设无区别 | `customSettings.ts`（与手机逐字一致）+ 场景层 | 同文件 + `App.vue:2793-2800` 事件接风格包整套切 | **已同步（代码层）**，待验证 |
| 5 | 原生壳 / 打包 | Electron 打包脚本 | `MainActivity.java` edge-to-edge、`MediaPlaybackPlugin`、`PlaybackService`、`Info.plist`/`AndroidManifest` 已放行横屏 | 代码层已改，待验证（签名/cap sync/灰度未验） |

**一句话结论**：九项已知真机问题在手机代码层**均有对应修复痕迹**，但按铁律一律只能记「代码层已改，待验证」；真正未同步的是①壁纸播放器（PC 未定版，按门禁不提前同步）、②两端 `stylePacks.ts` 定义层、③盲盒组件两端实现分叉、④桌面模块化组件（lyricsModes/themes/viz/SeparationPanel 等）在手机端以内联方式实现、无同构模块。

---

## 1. 门禁：PC 未定版项，手机不得提前同步

- **壁纸播放器**：`desktop/src/renderer/components/WallpaperProto.vue` 与机制核实提交 `01b0a06` 已在 main，但 `TASKS.md:20` 状态为「待验收」，`ACCEPTANCE-PC.md` 第 H 节明确「样机未产出前不判过」。手机端无对应样机组件（仅 `ios-app/src/assets/default-wallpaper-mobile.mp4.b64` 资源）。按 `TEAM.md:32`，**保持现状，不在本轮同步**。
- **搜索判定线** 6s/8s 仍「待用户确认」（`ACCEPTANCE-PC.md:24`）；手机端无独立搜索耗时判定，不自行定线。
- **p2 起雾玻璃质感重做**为 Muse 进行中任务（`TASKS.md:8`）；铁律要求保留本来效果，手机端 `FogGlass.vue` 本轮不动（`:33`、`ACCEPTANCE-PC.md:283`）。

---

## 2. 第一梯队：音源 / 权益 / 播放核心（PC 定版后先同步）

### 2.1 盲盒不播、无封面

- 已知真机问题：揭晓后不播、封面空框/演示曲无封面。
- 手机代码现状：
  - `ios-app/src/components/BlindBox.vue:98-121`：新增 `coverBroken`/`effectiveCover`/`fallbackStyle`/`haloCover`，封面缺失或加载失败统一走「歌名+歌手哈希双色渐变 + 首字」，卡片/立方体/光晕/分享卡都不露空框。
  - `:137-152`：揭晓一律 `emit('play')`，演示曲也播（上层按歌名+歌手搜播）；真曲写已开/当日抽取/收听计数。
  - `App.vue:386-448`：`blindTracks` 取全部歌单去重真曲；无歌单时 `ensureBlindDemo()` 用 `aggregateSearch` 拉真曲真封面（`.filter(t => t.coverUrl)`、按 `isPaid` 升序），`playBlind` 按「本地曲 → 搜到的真曲 → 歌名+歌手现搜」三级兜底并给 toast。
  - `App.vue:2810-2820`：开屏自动弹盒最多等歌单水合约 6 秒，避免空池被冻结成演示曲。
- 与 PC 差距：`desktop/src/renderer/components/BlindBox.vue` 与手机版**分叉**——PC 版演示曲 `coverUrl` 全空、无首字渐变兜底、演示曲**不 emit play**（手机版是相反的增强版）；PC 取色走 `services/coverColor.ts:fetchCoverImage`。同步时应以 PC 定版为准做对齐（或把手机增强回灌并请 Muse 定版），**不得擅改已定版播放页**。
- 口径风险：手机 `BlindBox.vue:24` 演示曲封面含 `img1.kuwo.cn` 第三方图源——虽是图片非音源，但与「只 QQ + 网易云」口径不一致，建议后续替换为两平台封面（本轮只记录，不改码）。
- 判定：**代码层已改，待验证**。真机需验：无歌单/有歌单两种池下揭晓是否出声、封面是否空框、开盒过程点外面能否取消。

### 2.2 VIP 读不到

- 已知真机问题：会员状态读不到 / VIP 曲权益读不到、点播失败只报笼统错误。
- 手机代码现状：
  - `services/sync.ts:704-962`：与桌面 `qrLogin.ts` 同口径——深挖 `vip*` 字段且校验到期（`:713-736`）、Cookie 字段解析（`:743`）、原生 Cookie 仓清理（`:803-817`）、带 Cookie/匿名探针判会员（`:891-928`）、基础信息+个人主页 creator 子树双信号（`:929-962`）；返回 `isVip`/`vipLabel`。
  - `services/sources.ts:34-43,72-73,148-150,200,290,395,415`：网易云 `fee`/`privilege.st`、`QQ pay.pay_play` 均映射为 `isPaid`/`unavailable`。
  - `App.vue:3397` 搜索结果显示 `· VIP`；`:3430` 同步面板显示 `昵称 · 会员已生效 / 已登录（非会员）`；`:1985` 试听片段提示「VIP 曲请扫码登录本人会员」；`:2601` 会员状态与歌单并行拉、失败不阻断。
- 与 PC 差距：PC 有独立 `VIP`/`下架` 徽标（`SearchPanel.vue:140-143`，第二轮 P1 已改），手机仅副标题 `· VIP` 文案、歌单墙/盲盒里 `isPaid` 只用于排序不展示 `unavailable`。**展示形态不一致但权益链路已对齐**；真机「读不到」是否仍存在需按 `ACCEPTANCE-PC.md` A5/G1/C1/C2 同口径实测。
- 铁律核对：只走本人扫码/Cookie，未发现绕付费墙或第三方音源；`sources.ts:6-7` 明示只走官方源。
- 判定：**代码层已同步，待验证**；若真机出现「本人会员被判非会员 / VIP 拿不到 purl」，按 `DECISIONS.md` 2026-12-16 的 P3 条件复现处理，不自行硬改。

### 2.3 返回点不动

- 已知真机问题：播放页没有可见返回键、面板滚动后 ✕ 随内容滚出屏、第一下点击落不到返回键。
- 手机代码现状：
  - `App.vue:89-101`：面板内返回逐层（子面板→抽屉→关面板）；chrome 真隐藏时第一下只唤醒、第二下才点到返回键，避免循环藏掉。
  - `:287-310`：`exitStage()` + `goBackLayer()` 统一层栈；`:2853-2862`：Esc 与安卓返回键/history 共用同栈，吃掉一层补一条 `history.pushState`。
  - `:2893` 播放页常驻 `top-back` 返回键；`:3279` 面板 `sheet-back`；`:4237` 关闭/返回永不淡出、热区 ≥44px、标题栏粘性常驻。
- 与 PC 差距：PC 用命令面板 + Esc 逐层退（`NowPlayingView.vue:103`），手机为触屏/手势/物理返回三入口，形态不同但语义一致；无功能缺失。
- 判定：**代码层已改，待验证**。真机需验：播放页返回键每次可点、长面板滚动后关闭键仍可点、安卓物理返回不退飞多层。

---

## 3. 第二梯队：方向与布局

### 3.1 横屏

- 手机代码现状：
  - `App.vue:204-253`：`OrientationPref='auto'|'portrait'|'landscape'`，`isLandscape`/`forceLandscape`/`forcePortrait` 计算，监听 `orientationchange` 与 `matchMedia('(orientation: landscape)')`，尝试 `screen.orientation.lock`；`:2803` 挂载即按偏好锁一次。
  - 设置面板 `:3479-3486` 三选一，持久化 `xmusic.orientation` + `.v2`。
  - 布局：`App.vue:4867-4965`（墙 8×4、中央卡横排、播放全屏沉浸、面板收窄）、`:5200-5225`、`:5233-5318`、`:5494-5507`、`:5662-5678`、`:5800-5814`（矮屏固定留白防压字）；`style.css:49-85,938-965,1008,1040,1112-1113`。
  - 原生清单已放行横屏（`Info.plist` / `AndroidManifest.xml`）；iOS WKWebView 无方向锁时用 `style.css:62-67` 的 CSS 90° 强转兜底。
- 风险：`.app.is-landscape .capsule` 等在 `App.vue:4919,5219` 与 `style.css:948-951` 多处重复且带 `!important`，存在叠写冲突隐患。
- 与 PC 差距：不适用（桌面无固定横竖屏）。属手机**新增能力**，PC 定版后随源码同步即可，无反向阻塞。
- 判定：**代码层已改，待验证**。真机需验：自然旋转与"选横屏但竖持"两种路径、旋转后返回键/胶囊落点、矮屏（如 844×390）字不压行。

### 3.2 p4/p5 竖屏（雾中展柜 free / 无界拼贴 bravais）

- 代码现状：`stylePacks.ts:10-11` 定义两套 id/name/hint；`App.vue` 内有 `pack-free`/`pack-bravais` 对应舞台（取景框辉光 / 拼贴溶解巨字），并有 `.app.is-landscape.view-home.pack-free` 等横屏规则（`:5317,5506`）。
- **定义层差距（明确）**：`ios-app/src/stylePacks.ts` 的 `StylePackDef` 只有 `id/name/hint`；`desktop/src/renderer/stylePacks.ts:13-56` 还带 `home`/`playing`/`themeId`/`homeView`/`lyricsMode`/`lyricsPool`。即 PC 定版的「主页骨架类型 + 歌词形态池 + 主题」元数据**未以同构结构同步到手机**；手机目前靠 `App.vue` 内联分支实现，后续 PC 再调风格包时手机无法自动跟随。
- 判定：**定义层存在差距（未同步）**；布局代码层有实现，待验证。同步顺序上放在横屏之后、字效之前。

---

## 4. 第三梯队：字与动效

### 4.1 p1 字重叠（斜切舞台）

- 代码现状：`App.vue:1154` 巨字按句长自适应收档；`:4173-4206` Folia 三态留白 + 搜索列表防重叠（窄屏按钮换到第二行右对齐）；`:4744-4783` 统一 now 布局 + 防溢出；`:5800-5814` 横屏三套舞台固定留白，注释明确修「矮屏巨字与流内小字压字」。
- 判定：**代码层已改，待验证**（真机截图与定版并排核）。

### 4.2 p2 动画（雾字跳动）

- 代码现状：`FogGlass.vue` / `CamText.vue` 读 `customSettings` reactive；`mobile-3.1-sync.md:58-67` 记录性能根因修复——逐帧只写运镜层自身 transform/`--line-p`、逐字 `fill: backwards`、静态 text-shadow、rAF 60fps + dt 校正、暂停 seek 一帧到位、粒子 18→12、模糊 72→46px。
- 铁律：p2 起雾玻璃保留本来效果（`TEAM.md:33`、`ACCEPTANCE-PC.md:283`）；Muse 重做进行中，手机端本轮不动。
- 判定：**代码层已改，待验证**（帧率、动画不闪、玻璃质感与定版一致）。

### 4.3 p3 排满（律动海报）

- 代码现状：`App.vue:1123` 注释「封面太密 → 格子放大密度降约 1/4–1/3（横屏 14→11 列）」；`wallCells` `:451-459` 竖屏 4 列×5/6 行、横屏 8×4 且补位到 20/32 格不露空框。
- 判定：**代码层已改，待验证**。

---

## 5. 第四梯队：预设无区别

- 手机代码现状：
  - `ios-app/src/customSettings.ts` 与 `desktop/src/renderer/customSettings.ts` **逐字一致**（`diff` 无差异）：`CustomPreset` 带 `scene` 全屏雾层 + `packId`（`:60-78`）；五个预设各有不同 `scene`/`chip`/参数（`:80-140`）；`applyCustomSettings` 经 `body::after` 落场景层（`:188-224,240-289`）；`applyPreset` 派发 `xmusic-custom-preset-pack`（`:298-308`）。
  - `App.vue:2793-2800` 监听该事件并 `setStylePack(id)`，即预设会整套切主页+播放形态，不是只换色；`CustomSettingsPanel.vue:50-52` 预设卡可点。
  - 注释 `:71-73` 明确记录旧问题「点了没区别」及修法。
- 判定：**已同步（代码层）**，待真机验证点击后主页与播放页同步变样、场景雾层可见且不盖字。
- 说明：这是九项里唯一代码层已完全同步的一项；放在第四梯队是为了不抢在播放核心之前验收。

---

## 6. 第五梯队：原生壳与打包（真机问题高发区）

- `ios-app/android/app/src/main/java/app/xmusic/player/MainActivity.java:14-42`：edge-to-edge、透明状态/导航栏、刘海 shortEdges、底色 `#0b0e13`，安全区交前端 `env(safe-area-inset-*)`。
- `MediaPlaybackPlugin.java` / `PlaybackService.java`：framework MediaSession + mediaPlayback 前台服务 + MediaStyle 通知卡（封面、上一首/播放暂停/下一首、点卡回 App）；声音仍由 WebView 出，原生只保活/呈现/转发控制。
- `ios-app/ios/App/App/DynamicIslandPlugin.swift` + `Shared/XmusicActivityAttributes.swift` + `XmusicWidget/`：灵动岛/Live Activity，深链 `xmusic://now` 点回；`mobile-3.1-sync.md:85-99` 记录锁屏大卡 282pt→167pt 收高。
- 已知手机专属约束（见 `ACCEPTANCE-PC.md` 第 7 节 M1–M10）：iOS ATS/安卓 cleartext 拦 http 直链、原生 HTTP 通道 CORS、用户手势音频解锁、锁屏组件、通知权限拒绝降级、`cap sync`/签名/灰度。这些**只能真机验**，本轮不判过。
- 判定：**代码层已改，待验证**；不提交任何凭据、壁纸版权素材或安装包。

---

## 7. 后续实施顺序（供 Muse 派活；本轮未执行）

1. **门禁确认**：PC 壁纸样机 / 搜索判定线 / p2 玻璃重做先定版；未定版项不往手机同步。
2. **先对齐共享文件**：以 PC 定版为基准统一两端 `stylePacks.ts`（补 `homeView`/`lyricsMode`/`lyricsPool` 或经 Muse 确认手机简化版合法）、`BlindBox.vue` 分叉二选一。
3. **播放核心三件**：盲盒真曲池 + 封面兜底 + 搜播、VIP 会员/权益链路、返回层栈——按第 2 节逐项真机验收后再判过。
4. **方向/布局**：横屏（含 CSS `!important` 叠写清理）→ p4/p5 竖屏 → p1/p2/p3 字效，逐项留截图与定版并排。
5. **预设**：复验 `xmusic-custom-preset-pack` 事件在手机上确实整套切形态。
6. **原生壳**：通知栏/锁屏/深链/`cap sync`/签名，最后做，三端齐了才发（`TEAM.md:36`）。

---

## 8. 本轮边界与汇报

- 改了什么：仅新增本审计文档 + 补 `ACCEPTANCE-PC.md` 音频分离验收节；**未改任何业务代码**。
- 怎么核的：静态读 `desktop/`、`ios-app/`、安卓/iOS 壳源码与既有手机自评文档；`diff` 比对两端共享文件；未跑构建、未跑真机/模拟器。
- 没验证的：第 0 节表格九项全部为「代码层已改/已同步，待验证」；定义层差距（stylePacks、BlindBox 分叉）需 Muse 定版后处理。
- 风险与下一步：按第 7 节顺序交实施与真机验收；本文件交 Claude/Muse 验收，**不自合 main、不 push**。
