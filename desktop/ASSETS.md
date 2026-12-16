# 缺失的二进制资产说明

本目录只包含 PC 端文本源码。以下二进制资产未随仓库推送，克隆后需补齐才能完整构建/打包：

| 路径 | 说明 | 来源 / 再生方式 |
|---|---|---|
| `resources/models/UVR-MDX-NET-Voc_FT.onnx` | 人声分离模型（约 64MB），随 Windows 安装包内置 | `npm run ensure:model` 自动补齐并校验 SHA-256；`npm run dist` 打包前会自动执行 |
| `src/renderer/assets/ort/ort-wasm-simd-threaded.jsep.wasm` | onnxruntime-web 的 WASM 运行时（人声/伴奏分离用，约 23MB） | `npm install` 后从 `node_modules/onnxruntime-web/dist/` 复制同名文件到该路径 |
| `src/renderer/assets/fonts/MaShanZheng.woff2` | 马善政字体（约 3.1MB） | 开源字体，可从 Google Fonts 下载 Ma Shan Zheng 后转 woff2，或从现有 Xmusic 安装包中提取 |
| `src/renderer/assets/default-wallpaper.mp4` | 默认壁纸视频（约 1.4MB） | 从现有 Xmusic 安装包中提取，或替换为任意同名 mp4 |
| `src/renderer/assets/bunny-icon.png` | 应用内兔子图标 | 从现有 Xmusic 安装包中提取 |
| `build/icon.png` | 应用图标 PNG（非 Windows 打包必需） | 从现有 Xmusic 安装包中提取，或由源图重新生成 |
| `build/tools/rcedit-x64.exe` | Windows 资源编辑工具（打包脚本用） | 从 rcedit 官方 GitHub releases 下载 x64 版 |
| `docs/*.png` | 文档截图（约 25 张） | 仅文档配图，缺失不影响构建，可按需重新截图 |

补齐后执行 `npm install` 即可按 package.json 的脚本开发/构建。
