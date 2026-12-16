# desktop/ 资源占用热点只读审计清单

审计人：CodeBuddy（WorkBuddy），日期：2026-12-16，分支：`workbuddy/3.14-accept2`。
范围：`desktop/src/renderer/**`（动画循环 / 模糊 / 图片解码）、`desktop/electron/**`（常驻定时器与后台节流策略）。
性质：**只读静态审计**，未改任何业务代码、未做真机验证。所有结论均为「代码层已识别，待真机性能数据验证」，不得写成「已修好 / 已优化」（`TEAM.md:37`）。

## 铁律约束（先看）

- 已定版五套播放页不要乱动（`TEAM.md:33`）；本清单**不改任何视觉输出**。
- **p2 起雾玻璃（`FogGlass.vue`）保留本来效果**：其帧循环虽是资源热点，本轮只「测量 + 记录」，**不建议改其视觉逻辑**；若真机超预算，交 Muse 定夺（`TASKS.md:8`）。
- 先 PC 定版再同步手机（`TEAM.md:32`）；本清单全部是 PC `desktop/` 侧，手机端不在此轮。
- 性能改动若涉及关掉/降低可见特效，须 Muse/用户确认后才动，不自行拍板（`TEAM.md:62`）。

## 结论摘要（按影响 × 修复风险排序）

| # | 热点 | 证据锚点 | 是否默认常驻 | 影响 | 修复风险 | 建议 |
|---|---|---|---|---|---|---|
| R1 | 全屏 WebGL 粒子 viz 默认开 + rAF 常驻 | `stores/viz.ts:32`、`App.vue:424`、`viz/scene.ts:67-83` | **是（默认 enabled=true）** | 高（GPU/CPU 全程） | 低（已有开关，加可见性门控不改视觉） | 先做 |
| R2 | `getSpectrum()` 每帧两次数组分配 | `audio/engine.ts:152-157` | 是（viz 开时每帧） | 中（GC churn） | 极低（无视觉影响） | 先做 |
| R3 | 播放页运镜 / 粒子地形 rAF 无隐藏页门控 | `NowPlayingView.vue:801`、`ParticleTerrain.vue:70-79`、`main.ts:112` | 是（播放页/主页期间） | 中 | 低（仅 `document.hidden` 门控） | 先做 |
| R4 | `backgroundThrottling:false` 全局不节流 | `electron/main.ts:107-112` | 是（全局） | 高（后台不省电的系统性放大器） | 高（设计取舍，牵连扫码/双轨） | 先评估，待确认 |
| R5 | `backdrop-filter` 历史 192 处 + 大半径残留 | `perf.css:3`、`global.css`/多组件 | 部分（多已被 perf.css 覆盖） | 中→低 | 中（改错会破视觉） | 核对后清理死声明 |
| R6 | 封面取色 / 解码缓存 | `coverColor.ts:147-185`、`FogGlass.vue:715-741` | 否（切歌时一次性） | 低→中（长期运行累积） | 低 | 低优先 |
| R7 | 起雾玻璃逐帧合成（**保留不动**） | `FogGlass.vue:529-690` | 否（仅 brushdiag 模式） | 中（已高度优化） | — | 只测量，不改 |

> 说明：R1/R3 的 rAF 循环**默认就会跑**（viz.enabled=true、particleTerrainOn=true），是本清单最值得先动的「常态开销」。R7 虽重，但已自带收敛降帧/隐藏页门控/缓存，且属铁律保护区。

---

## 一、常驻定时器

### R4【高·系统性】`backgroundThrottling: false` 让所有渲染层定时器后台满速
- 证据：`electron/main.ts:107-112` 显式 `backgroundThrottling: false`，注释说明是为「人声分离双轨同步、扫码轮询、歌词运镜」不被压到分钟级。
- 影响：Electron 窗口最小化/切后台时，渲染层所有 `setTimeout`/`setInterval`/`requestAnimationFrame` 都不节流——R1/R3 的纯装饰动画、R2 的每帧分配在后台照常烧 CPU/GPU 与电量。这是把所有热点在后台「放大」的总开关。
- 建议方向：**分级**而非一刀切关。真正需要后台精确的是「扫码轮询（`qrLogin.ts:672-686`）」与「双轨同步（`engine.ts:123` 的 250ms 定时器）」；纯装饰动画应在 `document.hidden` 时暂停（见 R3）。属产品/体验取舍，**标注待 Muse/用户确认**，单独真机回归后再动。

### R4b【中·条件常驻】人声分离双轨 250ms 同步定时器
- 证据：`audio/engine.ts:36` 声明 `stemSyncTimer`，`:123` `setInterval(syncStemTracksNow, 250)`，`:92-101` 每次回读两条 `<audio>.currentTime` 并按 150ms 阈值纠偏；`:105-126` `setStemTracks` 创建、`:127-129` `clearStemTracks` 清除。
- 判定：**非全程常驻**——只在使用「模型双轨分离」时创建，切走/清除即停。但开启分离期间为 4Hz 常驻，且因 R4 在后台仍跑。
- 建议方向：保持事件驱动为主（`playing/pause/seeked/ratechange` 已挂 `syncStemTracksNow`，`:183-186`），定时器仅作漂移兜底；可评估把 250ms 放宽或仅在 `!document.hidden` 时纠偏。属人声分离功能，改动需 C 组真机回归，**非本轮动**。

> 其余 electron 侧均为一次性/请求级定时器，非热点：`musicSource.ts:138-143` `withDeadline`、`qrLogin.ts:672-686` 轮询超时、`http.ts:46` 退避、`validate.ts:132` 首块 4s（第二轮已修 `done()` 清理）、`qq.ts:343-347` 搜索竞速 timer。

---

## 二、频谱 / 动画循环

### R1【高·默认常驻】全屏 WebGL 粒子可视化
- 证据：`stores/viz.ts:32` `enabled: true`（默认开）；`App.vue:424` `<VizBackground>` 常驻挂载；`VizBackground.vue:42,55-61` 挂载即 `start()`、`v-show` + `stop()` 由 `vizStore.enabled` 门控；`viz/scene.ts:67-83` rAF 循环 + `:129-148` 每帧 `getSpectrum(512)` → 平滑 → 写 uniform → `renderer.render()` 全屏绘制。兜底 `viz/fallback2d.ts:61-76,110-143` 每帧画 2000 个 `arc()+fill()`。
- 已有缓解：`scene.ts:56,112` dpr≤1.5 + `powerPreference:'low-power'`、`:135-138` 待机呼吸；`fallback2d.ts` 低配降粒子；`VizBackground.vue:124` 画布 opacity 0.16。
- 缺口：`vizStore.enabled` 默认 `true` 即**从启动到退出全程全屏 rAF**；`VizScene` 没有 `document.hidden` 门控（不播放时只降为「待机呼吸」，仍在渲染）；`prefers-reduced-motion` 的 CSS 规则（`perf.css:73-77`）只关 CSS 动画，不会停 canvas rAF。
- 建议方向（不改视觉）：① `document.hidden` / 窗口失焦时 `stop()`，可见再 `start()`；② 把「是否默认开」交 Muse/用户确认（涉及视觉，属产品决策）；③ viz 画布在不可见区域（播放页已盖全屏时）暂停。开关本身已存在，不新增用户开关。

### R2【中】`getSpectrum()` 每帧两次数组分配
- 证据：`audio/engine.ts:152-157`，每次调用 `new Uint8Array(analyser.frequencyBinCount)` 再 `data.slice(0,bins)`；被 `scene.ts:131` / `fallback2d.ts:114` 每帧以 `bins=512` 调用。
- 影响：viz 开启期间每帧分配两个数组（1024 + 512 字节），长时播放产生持续 GC churn；与「减少资源占用」目标相悖。
- 建议方向：复用一块 `Uint8Array` 缓冲区（模块级缓存，按 `frequencyBinCount` 分配一次），用 `subarray` 代替 `slice`；返回引用需调用方仅读不持有。改动局部、无视觉影响，可优先做，但仍**待真机性能数据验证**。

### R3【中】播放页运镜 / 粒子地形 rAF 缺隐藏页门控
- 证据：`NowPlayingView.vue:800-802` 播放页挂载即起 `camRaf`（相机巡运镜），仅 `prefers-reduced-motion` 时不启动，`:806` 卸载才 cancel；`ParticleTerrain.vue:70-79` 全屏粒子 rAF 自循环，`:74-77` 有「帧耗时>26ms 连续 24 帧则降采样」自适应，但无 `document.hidden` 门控；`stores/ui.ts:47` `particleTerrainOn: true` 默认开。
- 判定：这些是播放页/主页期间**全程常驻**的纯装饰循环；配合 R4 后台不节流，切后台后仍跑。
- 建议方向：rAF 回调用 `if (document.hidden) { raf=...; return }` 早退或 `stop()`（与 `FogGlass.vue:533` 已有的 `document.hidden` 门控对齐），不改可见时的动画。**不动五套定版构图**。

### R7【中·铁律保护，只测量不改】起雾玻璃逐帧合成
- 证据：`FogGlass.vue:529-690` 单帧约 20+ 次 `drawImage`（清层/雾副本/遮罩/云带/字形阴影/湿痕/薄雾/水滴/切歌淡化），全屏 canvas。
- 已有缓解（已做得很好）：`props.active` 与 `document.hidden` 双门控（`:530,533`）、进度收敛后降到 ~20fps（`:544-547`）、画布宽度封顶 960px（`:697`）、字形/染色层缓存并 trim（`:511-527`）、预渲染层 + 帧内无 `ctx.filter`（除切歌淡化 `:685`）、摩阻/尺寸防抖（`:748-756`）。
- 结论：已是同类实现中较省的写法；**本轮不改其视觉与帧逻辑**。真机若仍超预算，记录数据交 Muse，不自行降质。

> 其余循环为短时/交互驱动，非热点：`BlindBox.vue:151-154` 仅 spin 期间；`RingCursor.vue:28/52/61`、`DynamicIsland.vue`、`StylePackHome.vue`、`MidPlayer.vue` 未见于 `App.vue` 挂载（遗留死组件，当前无运行时开销，清理属可选项）；`useCoverColor.ts:124-126` 为短时颜色过渡 rAF；`FluidBackground.vue:42-45` 为一次性 reveal。

---

## 三、backdrop-filter 大面积 / 大半径使用

### R5【中→低】历史 192 处声明，大头已被 perf.css 覆盖，残留需核对
- 证据：`styles/perf.css:3` 自述「backdrop-filter 共 192 处声明」。`perf.css:28-35,116-149` 已把常驻胶囊/面板/弹窗/抽屉/命令面板/全屏 mask 用 `!important` 降半径或改近不透明实底 + `backdrop:none`；`:40-44` 砍面板内嵌套模糊；`:46-51,159-170` 进出场只走 opacity/transform；`:66-77` 系统 `prefers-reduced-*` 降级。
- 残留风险点（需逐项核对运行时是否真生效）：
  - `ControlPanel.vue:364,537` `blur(40px)/blur(36px)`、`CommandPalette.vue:381` `blur(28px)`、`global.css:356/507` `blur(28px)`、`TopCapsule.vue:45` `blur(24px)`、`DynamicIsland.vue:69` `blur(24px)` 等大半径声明。
  - 其中常驻控件/面板类大概率被 `perf.css` 的 `!important` 覆盖而不生效；`ControlPanel` 内部装饰（`blur(40px)`）是否属于覆盖选择器之外的元素，需真机确认。
- 影响：若仍有「大面积 + 大半径 + 叠在动态背景（Fluid/Viz）之上」的组合，会造成每帧整块重采样模糊，是切 UI 卡顿与字发虚的经典来源（`perf.css:1-10` 已记录该成因）。
- 建议方向：**先核对后清理**——用 DevTools/Chromium 任务管理器确认运行时实际生效的 backdrop-filter 元素与其面积；对被 `perf.css` 覆盖的「死声明」做清理（纯维护，无视觉变化）；对确实生效的大面积层评估改实底或降半径，**改前留截图、改后并排核对**。不改五套定版视觉；p2 雾玻璃不在本项范围。

---

## 四、图片解码 / 取色

### R6【低→中】封面取色与解码缓存
- 证据：
  - `services/coverColor.ts:127-135` `new Image()` 直接加载；`:138-145` 经 `window.api.fetchCoverImage` 取 data URL；`:147-173` `imageCache`（上限 24）+ `paletteCache`；`:76-125` `sampleCoverPalette` 用 28×28 canvas + `getImageData` 采样。
  - `:162-166` 无 CORS 直载「只能画不能读」时不进缓存、下次切回重试——失败路径会重复网络 + 解码。
  - `FogGlass.vue:715-741` 切歌取图 + `sampleCoverPalette` + `fadeCanvas` 快照；`CamText.vue:215-216,250`、`BlindBox.vue:195-198` 同类取色/绘制；`FluidBackground.vue:43-45` `new Image()` + `img.decode()` 一次性。
  - 主进程：`main.ts:178` → `services/coverImage.ts:28` `fetchCoverImageDataUrl`（需确认其内部是否有 url→dataURL 缓存）。
- 判定：均非每帧发生，**切歌时一次性**，不构成常态热点。
- 建议方向（低优先）：
  1. `paletteCache`（`coverColor.ts:148`）按 URL 无上限累积——长期切大量歌会缓慢增长，建议加上限（与 `imageCache` 同口径 LRU/截断）。
  2. 无 CORS 失败路径（`:164-166`）加去重/退避，避免反复切回同一封面时重复下载 + 解码。
  3. 切歌交叉淡化期间的快照画布（`FogGlass.vue:720-735`）确认在淡化结束后释放（`fadeCanvas=null` 已做，`:677`）。

---

## 五、建议处理顺序（按 收益/风险 与 可逆性）

1. **R2** `getSpectrum()` 复用 buffer——局部、零视觉影响、零回归风险，先做。
2. **R3** 给播放页运镜 / 粒子地形 rAF 加 `document.hidden` 门控——不动可见视觉，配合现有 `prefers-reduced-motion` 口径。
3. **R1** viz 常驻：保留用户开关，补「隐藏页 / 未播放时暂停渲染」门控；是否把默认 `enabled` 改为随播放态，**属视觉/产品取舍，先问 Muse/用户**。
4. **R4** `backgroundThrottling:false` 分级——牵连扫码与双轨同步，必须与 C 组真机回归一起做，**待 Muse/用户确认**，不单独拍板。
5. **R5** backdrop-filter 死声明清理——先核对运行时生效项，再决定是否动大半径；改前留图、改后并排核对。
6. **R6** 图片缓存上限/失败退避——长期运行收益，低优先。
7. **R7（保留不动）** 起雾玻璃只做真机性能测量并记录；超限交 Muse，不改视觉逻辑。

> 全部项目在真机/模拟器用 Electron 任务管理器（GPU/CPU/内存）、Windows 性能监视器、`performance` 面板采到数据前，一律记「代码层已识别，待验证」。本轮**未改任何业务代码**，仅新增本文件。
