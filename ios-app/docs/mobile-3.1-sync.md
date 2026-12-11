# Xmusic 3.1 手机同步大变化（clean-room 自行实现）

范围：`ios-app/src/App.vue`、`src/style.css`、`index.html`、`capacitor.config.ts`、
Android `MainActivity.java` + `res/values{,-v27}/styles.xml`、
iOS `LaunchScreen.storyboard`、`Info.plist`、`DynamicIslandPlugin.swift`、
`Shared/XmusicActivityAttributes.swift`、`XmusicWidget/XmusicWidget.swift`（及 `ios/XmusicWidget/` 同步副本）。
未推送、未打包、未 cap sync（打包轮次同步 dist 到原生 public）。

## 全屏无黑边
- 前端根层 `position:fixed; inset:0; height:100dvh`，背景铺满物理屏，安全区只避让控件。
- Android edge-to-edge：透明状态/导航栏、`decorFitsSystemWindows=false`、刘海 shortEdges、
  窗口底色与 App 同为 #0B0E13（启动/运行无闪边）；主题改 DayNight.NoActionBar 深色。
- iOS 启动屏由 375×667 白底改为全面屏深色四边约束；状态栏浅色字；
  Capacitor `contentInset:'never'` + `scrollEnabled:false`；Web 侧 black-translucent。

## 巨字歌词运镜逐字（视频要点融入）
- rAF 运镜引擎逐帧读 `audio.currentTime` 算行进度写 CSS 变量（不触发 Vue 重渲染）：
  `--line-p` 驱动逐字连续点亮/峰值放大（CSS calc），`--cam-*` 驱动整句虚拟镜头
  推拉/横移穿行/微旋（四套方向不同，逐帧 lerp 换行不跳），背景反向视差。
- 巨字字号随句长自适应（短句 20vw 顶满、长句自动收档），占大半屏不溢出。
- 逐字版式轮换：弧线/散点/叠排/竖排每句轮换（顺序按风格包错开，确定性伪随机不抖），
  版式变量与运镜/点亮叠加。
- 多层景深：封面辉光（远）→ 回声残影放大模糊反向视差（中）→ 邻句退远模糊 →
  当前句（焦）→ 粒子雾尘（前，播放时漂移）；辉光色差红/青错位随唱到程度增强。
- HUD 取景框：四角 + XMUSIC·风格 / 行号 / 时码 / 分离状态，静止退极淡。

## 四套真差异形态（非换色）
主页既有四结构（斜切带+编号 / 拍立得+横线本 / 海报+胶片条 / 环墙展柜）保留；
播放页四形态：slant 拆词叠压斜移、misthand 竖排逐字（轮换时转横排弧线/散点）、
rhythm 左置海报巨字+律动柱+盖章、free 居中取景框辉光。运镜方向/版式顺序各套不同。

## 播放页重排
顶栏（返回/风格）→ 曲目条（旋转封面+歌名歌手+播放方式）→ 歌词舞台 →
贴底全宽控制舱（进度/切歌/人声伴奏滑杆直达，不再悬浮留黑缝）；
静止 2.5s 顶栏/曲目条/控制舱全淡出，只剩歌词+HUD 极淡+进度细线。

## 灵动岛点回 App + 锁屏
- 既有 `xmusic://now` 深链保留；修冷启动：队列+位置持久化恢复（不自动播放），
  点岛无 current 也落播放页（选首曲兜底），挂载后再取一次 pending 防桥未就绪丢事件。
- Live Activity 数据加 `lyric`/`progress`（容错解码兼容旧 Activity）：
  锁屏显示当前歌词行 + 渐变进度条 + 雾化封面底；展开态底部显示歌词；
  JS 按行变化/每 5 秒推送。MediaSession 加 seekto（锁屏拖进度）。

## 人声分离滑杆真生效（根因修复）
旧版单 `<audio>` 接 WebAudio 后回原曲播远程直链必静音（CDN 无 CORS 污染），
拖回中间就没声。改双元素隔离：plainAudio 播远程直链永不接图；
stemAudio 只播取回的本地 blob 并接声道图（+压缩器防爆）。
进分离/回原曲在双元素间无缝切换（位置/播放态接续），失败留在原元素继续出声；
控制舱内滑杆直达，拖动只改增益即时生效，预设按钮点「伴奏/人声」两端标签。

## 自检
- `npm run build`（ensure-assets + vue-tsc --noEmit + vite build）通过：
  JS 198.88 kB（gzip 75.21）、CSS 79.04 kB（gzip 14.67）。
- Android styles / iOS plist / LaunchScreen XML 解析通过；Widget 两份副本 diff 一致。
- 本机无可用 Electron 二进制，未做截图/真机验证（截图脚本已备 /tmp/capture-mobile-310.cjs）；
  需真机回归：四套主页/播放页、运镜流畅度、分离滑杆来回拖、灵动岛冷/热启动点回、锁屏歌词进度。

## 3.1 第二轮手机打磨（审查刚改 App.vue 后）
- 运镜性能：根因三处——① 7 个 CSS 变量逐帧写根 `.app`，整棵子树样式失效；
  改为只写运镜层自身 transform/`--line-p`，背景/回声直接写 transform。
  ② 逐字动画 `fill:both` 的 100% transform 永久覆盖 cam-ch 版式/峰值
  transform（逐字运镜其实没生效），改 backwards 并去掉无限 pulse。
  ③ 逐字 text-shadow 随 --peak 逐帧 calc 重绘，改静态阴影。
  另：rAF 限 60fps + dt 校正 lerp、主页封面墙/面板/后台停帧、暂停 seek
  一帧到位、progress 节流 0.2s、逐字样式 computed 缓存、粒子 18→12、
  bg 模糊 72→46px、辉光 92vw/58px→80vw/38px、回声/邻句去 filter、
  玻璃舱 backdrop 26→14px、面板去 backdrop、reduced-motion 缓存。
- 四套差异：版式不再四套轮换同一组四种，改为每套签名版式（3/4 行）+
  专属副版式（每 4 行）；签名层分工 slant 斜切回声 / misthand 竖排描边
  回声 / rhythm 律动柱 / free 取景框 HUD+粒子，不再四套同挂全部层。
- 分离：切歌不再等整首 blob 下载才出声（先直链播、取回后无缝切）；
  去掉 plain 平行预下载；blob 并发去重防 revoke 正在播的 URL；切换瞬间
  重取位置/播放态（取回期间暂停不被擅自播起）；回原曲校验 src 为当前曲；
  切歌作废旧分离切换并清 currentRemoteUrl；base64 分块解码防长任务。
- 灵动岛/锁屏：MediaSession 加 playbackState/positionState/seek 前后跳，
  元数据与歌词不等 play 成功；Live Activity 数据加 position/duration/
  updatedAt（容错解码），锁屏进度 ProgressView(timerInterval:) 本地自走；
  插件 update/end 串行化防并发 request 双份 Activity。
- 扫码同步选歌单：歌单列表加载竞态 token、导入中禁切平台/勾选/退出、
  空歌单不计成功、逐个落盘、同步失败给明确错误与重新扫码出路、
  设置无 Cookie 不误跳、登录成功面板已关不空拉列表。
- 导入播放：切歌先停旧声、ended 后点播放从头、next/prev 解锁音频、
  seek 夹取并同步运镜/锁屏进度。

## 锁屏大封面卡 + 5 视频要点（同桌面）
- 锁屏 Live Activity 按参考重排：大封面卡（全宽 108pt 圆角卡，渐变压暗+
  XMUSIC/状态/声波叠角）占上半 → 歌名/歌手 → 当前歌词行灰字 →
  进度（自走）→ 控制行（上一首/播放暂停状态/下一首）。点按经
  `xmusic://now` 回播放页；控制行未接 AppIntent 桥接 WebView 音频，
  只呈现状态不假装可点，真机若要锁屏直控需另做 LiveActivityIntent。
  灵动岛展开态歌词同步改灰字。
- 5 要点落到四套签名（不新增第五套）：单色溶解竖排巨字=竖排版式去彩+
  上下 mask 溶解；3D 倾斜卡=slant 歌词卡面+运镜 perspective 倾斜；
  流体手写取景框=free HUD 流体圆角形变+衬线斜体巨字；光柱竖排辉光=
  rhythm 右侧竖直光柱替代横线；云雾手写=misthand 云雾渐变底+手写衬线。
- 自检：`npm run build` 通过 JS 201.65 kB（gzip 76.31）、CSS 83.40 kB
  （gzip 15.32）；Widget/Attributes 两份副本 diff 一致。未打包、未推送、
  未 cap sync。需真机回归：锁屏大卡高度是否被系统截断、运镜帧率、
  分离切歌无缝、灵动岛点回。

## 3.1 第三轮手机（安卓前台服务/锁屏收高/分离后台切 plain）
- 安卓前台服务/媒体通知基础：新增原生 `PlaybackService`（framework
  MediaSession + mediaPlayback 前台服务 + MediaStyle 通知卡，封面大图
  异步取回、上一首/播放暂停/下一首、点卡回 App、划掉停服务）与
  `MediaPlaybackPlugin` 桥（MainActivity 注册）；Manifest 加 service
  （foregroundServiceType=mediaPlayback）与 FOREGROUND_SERVICE /
  FOREGROUND_SERVICE_MEDIA_PLAYBACK / POST_NOTIFICATIONS 权限，通知
  权限首次播放问一次。声音仍由 WebView 出，原生只保活+呈现+转发控制；
  播放中 startForeground、暂停 detach 保留卡、无曲目停服务；已运行
  时插件直达实例更新，避开 Android 12+ 后台启动 FGS 限制，锁屏点播放
  服务先自提回前台。JS 与灵动岛同一节拍推状态（切歌/播放态/5 秒/seek/
  进后台），通知控制回流 play/pause/next/prev/seek/stop。
  不引入 androidx.media（本地离线 maven 无此包），framework API 21+ 够用。
- 锁屏高度收敛：Live Activity 锁屏总高约 282pt→约 167pt（无歌词约
  145pt）——歌名/歌手叠进封面卡底部渐变（去掉独立歌名块），封面卡
  108→74、间距 10→7、纵向内边距 14→11、控制行 30/20→26/18、歌词
  13.5→12.5；大卡观感保留且不被系统截断。Widget 两份副本同步。
- 分离后台切 plain：visibilitychange 进后台强制切回 plainAudio 直链
  保活（WebAudio 声道图后台被挂起=静音），保留 stemBalance 比例、
  挂起声道图省电，回前台自动切回分离；在途进分离切换/后台自动切歌
  的分离载入一律推迟到回前台。双元素切换改先新元素出声再停旧的，
  play 被拒时旧声还在响且不清比例。
- 自检：`npm run build` 通过 JS 203.58 kB（gzip 76.88）、CSS 83.40 kB
  （gzip 15.32）；安卓三 Java 文件 javac（android-34 + Capacitor/
  androidx 本地 jar）编译通过（gradle daemon 并发占用未跑通，
  compileDebugJavaWithJavac 待打包轮次复核）；Manifest XML 解析通过；
  Widget 两份副本 diff 一致。未打包、未推送、未 cap sync。
  需真机回归：安卓锁屏/通知栏媒体卡与控制、后台切歌保活、通知权限
  拒绝时降级、iOS 锁屏大卡高度、分离时锁屏续播与回前台恢复比例。
