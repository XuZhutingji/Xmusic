# Xmusic 3.14 任务书

发布人：序（2026-12-14）。总控：Muse。执行：DeepSeek Harness（批量）、Codex（核心/质检）、CodeBuddy（审计/杂活）。
先读 TEAM.md。铁律不变：PC 先定版再同步手机；已定版风格不乱动；音源只 QQ+网易云原唱；VIP 只走用户本人会员；clean-room；未真机验证不算修好；三端齐了才正式发。

## 目标
在现有基础上不改变基础功能，做创新与改变，版本大更新到 **3.14a**；讨论改进并持续制作、确认可行性后推进到 **3.14b**。

## 一、参考学习（先学再改）
逐条看以下抖音参考，提炼设计语言与动效机制，写学习笔记到 .agents/HANDOFF.md（学到什么、用在哪、不用什么及原因），Muse 确认后再动手改 UI：
1. fuyutsik《Folia 重量级更新 0.7.26 正式支持 AM 平台》https://v.douyin.com/RAExsV5yUls/
2. 凯尔希《好高级的播放器》https://v.douyin.com/CEEQjF79ojs/
3. fuyutsik《Folia 全新版本 新歌词特效发布》https://v.douyin.com/t8cs4OU9hmg/
4. 《用上 Folia 你就是全世界最忧郁之人》https://v.douyin.com/-9JwFKH84NQ/ （Folia 开源 github.com/chthollyphile/folia-major，只学设计、代码 clean-room）
5. JiAng-es.《买实体 CD 的人，桌面都缺这个软件》https://v.douyin.com/Nr5WMnwZma4/
6. 猫猫的小毛毛呀《MIMI Music：轻于网页，沉于声光》https://v.douyin.com/rlc8qeVmq_4/
7. 舔狗壹号《爱是最高规格的抑制剂…Mineradio》https://v.douyin.com/JMt23z2HnzQ/
8. Memory-《Mineradio 二创 1.5.7 加入 3D…》https://v.douyin.com/_PB2g5K0eWU/

重点解决：**壁纸播放器**（Mineradio 式桌面壁纸融合/联动）。先核实机制再做样机，不许未核实断言。

## 二、三端顺序与性能
顺序：Windows 先优化 → iOS / 安卓后优化（源代码同步，不先改手机）。
- Windows：减少资源占用（内存/CPU/GPU、动画帧率、搜索耗时）。已知问题：聚合搜索慢、QQ 0 首（Codex 审计结论见 HANDOFF/聊天记录：直链预校验扇出、legacy-first 通道未同步）。
- 手机：随后优化性能与布局（p1 字重叠、p2 动画、p3 排太满、p4/p5 竖屏、返回点不动、盲盒不播、VIP 读不到等真机问题逐项过）。

## 三、UI 与音频分离
- 整体 UI 布局重新设计：去繁留最有用的，常驻 UI 再隐藏、层次更深、顶部简洁、所有 UI 随背景/风格走、字必须看得清。
- 人声/伴奏分离（去音频）：解决「下了就能去」——模型自带或首次下载快且不卡返回，用户下载即用，不许下载慢/卡死。默认模型分离效果已获认可，不要即时声道法凑合。

## 四、讨论与迭代到 3.14b
- 在确保以上内容的前提下，四家讨论还需要改进的地方（写进 .agents/DECISIONS.md，标「待 Muse/用户确认」），继续改进制作，直到确认可行性为止，推进到 3.14b。
- 每轮只报真验过的、明说未验的；预览先与定版风格并排自核；演示视频带真实歌曲声音、展示每套风格。
- 正式发布：Windows/iOS/安卓三端同步，齐了才发 3.14a；3.14b 同理。

## 分工建议（Muse 派活时细化）
- DeepSeek Harness（lead）：参考学习笔记汇总、批量改动、初筛 bug。
- Codex：搜索/QQ 通道修复、性能与核心代码、合并前质检。
- CodeBuddy：真机验收清单、审计、文档。
- Muse：拆任务、验收、合并 main、三端打包与汇报。
