# 人声分离调研结论（2026-12-10）

| 方案 | 代码许可 | 权重许可 | 本地可行性 | 结论 |
|---|---|---|---|---|
| Demucs / HTDemucs (Meta) | MIT | 作者声明权重不属 MIT、仅供科研（demucs#327），训练数据 MUSDB18-HQ 非商用 | ONNX 导出存在，316MB 级 | 不采用权重 |
| UVR MDX-Net (UVR 团队 Anjok07/aufr33，架构 KUIELab) | MIT | UVR 官方声明其团队模型可按 MIT 使用、须署名 UVR 及开发者 | .onnx 66.7MB，ONNX Runtime Web WebGPU/WASM 本地推理，RTX 3060 6GB 足够 | **采用** UVR-MDX-NET-Voc_FT，按需下载不打包，SHA-256 校验 |
| Spleeter (Deezer) | MIT | 预训练模型 MIT（论文声明） | TensorFlow 依赖重，11kHz 上限，质量低于 MDX | 不采用 |
| 中置/侧边声道法 (WebAudio) | 自写 | — | 即时零延迟 | 兜底：快但互相残留 |

落地：滑杆 -1..1 即时声道法；模型分离下载模型（进度提示）→ 本地推理（音频不出本机）→ 双轨缓存 WAV → 同步混音。手机端不做分离（算力/体积），桌面独占并已在界面说明差异。
