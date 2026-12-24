# SOUNDSCAPE

Windows build: 1.8.1

一款面向个人本地无损曲库的 Windows 桌面音乐播放器。围绕**专辑、歌单（磁带收藏）、正在播放、播放队列、音乐轨迹**五大栏目设计，坚持**本地优先、零打扰、默认不修改音频原文件**。

---

## 核心特性

- **无损音频与专业播放**
  - 支持常见无损/有损本地格式（FLAC / WAV / ALAC / APE / TTA / MP3 / AAC / OGG 等）、整轨 CUE 分轨按需播放与 SACD ISO / DSD 本地 PCM 兼容解码。
  - 支持 **ReplayGain 响度均衡**（关闭 / 专辑优先 / 单曲）与普通分轨**无缝衔接（Gapless）**。
  - 完整的播放模式（顺序 / 列表循环 / 单曲循环 / 随机洗牌）、音量与静音记忆、断点续听持久化，以及 Windows 系统 **Media Session** 多媒体键与系统浮层控制。
- **70 款工业风磁带收藏系统**
  - 内置 **14 大风格系列 × 5 款配色 = 70 款**统一工业规范的矢量磁带皮肤（涵盖精密金属、开放卷盘、标准标签、椭圆视窗、透明带盘、暗透平板、陶瓷导带、透明骨架、纸签索引、晶透实验室、信号工业、柔纸档案、霓虹流体、数据机芯）。
  - **环抱式一屏风格工作台**：中央固定高清主效果图，左右 7+7 风格胶囊环抱，主图正下方悬浮二级色板，悬停即可实时大图预览。
  - 支持为任意自定义歌单与「我的喜欢」独立更换磁带风格并持久化。
- **个人曲库与沉浸式聆听**
  - **多维度搜索与歌手页**：按歌曲 / 歌手 / 专辑聚合检索，支持拼音与繁简兼容，点击歌手直达独立歌手页。
  - **灵活排序与目录管理**：支持按专辑名 / 歌手 / 发行年份 / 最近添加升降序排列，以及多目录增删与增量扫描；移动硬盘休眠或刚接入导致根目录瞬时不可用时会自动重试，断开后重新接入会自动恢复在线，目录封面也会缓存到本地，离线时仍可显示。
  - **沉浸式正在播放页**：完整专辑封套（可轻拖微倾）与瓷白唱片机双视图切换，支持双语同步 `.lrc` / `.zh.lrc` 歌词、日夜自适应主题色。
  - **按需曲库体检与本地资产补全**：日常界面纯净零干扰；按需开启体检模式批量排查缺封面/缺歌词，支持直接拖入本地图片与 LRC 文件补全，并提供显式确认后的音频标签无损写回与“在资源管理器中定位”。
  - **音乐轨迹与红心收藏**：后端持久化聆听次数与时间范围统计（全部 / 近 30 天），全站红心一键汇聚「我的喜欢」，支持歌单拖拽排序、队列插队与存为歌单。

---

## 快速开始（Windows）

1. 前往 [Releases](https://github.com/from-horizon/SoundScape/releases) 下载最新版 `SOUNDSCAPE-Desktop-1.8.1.exe`（单文件便携版，无需安装，可核对 `SHA256SUMS.txt`）。
2. 双击运行即可（需 Windows 自带的 .NET Framework 与 WebView2 Runtime）。
3. 在「专辑」页添加你的本地音乐目录并扫描，即可开始聆听。

### 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Space` | 播放 / 暂停 |
| `Ctrl` 或 `Alt` + `←` / `→` | 上一首 / 下一首 |
| `↑` / `↓` | 增大 / 减小音量 |
| `M` | 静音 / 取消静音 |
| `Ctrl + F` 或 `/` | 聚焦搜索框 |
| `?` | 查看快捷键速查 |

---

## 本地开发与构建

环境要求：**Node.js 22.12+**。

```powershell
# 安装前端与服务依赖
npm ci

# 开发模式（前端）
npm run dev

# 生产构建（TypeScript + Vite + 离线资源清单）
npm run build

# 启动本地音乐服务
npm run music
```

### 运行测试

```powershell
# 核心单元测试（62 项）
node --experimental-strip-types --test scripts/check-p0.mjs scripts/check-p1.mjs scripts/check-p2.mjs scripts/check-track-tags.mjs scripts/check-adaptive-brand.mjs scripts/check-ui-v11.mjs scripts/check-ui-v1.mjs scripts/check-history.mjs scripts/check-music-player.mjs scripts/check-soundscape-ui.mjs scripts/check-soundscape.mjs scripts/check-music-library.mjs

# 功能回归测试（59 项）
npm run check:features

# 版本同步与发布安全检查
npm run check:version
npm run check:release-safety
```

### 打包 Windows 单文件 EXE

Windows 离线运行时依赖说明见 [EXTERNAL-RUNTIME-INPUTS.json](EXTERNAL-RUNTIME-INPUTS.json)。准备好外部运行时组件后，执行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1 -Release
```

---

## 数据安全与隐私

- **纯本地运行**：应用索引、歌单、收藏、聆听轨迹与断点状态保存在 `%LOCALAPPDATA%\SoundScape\music-data-v3`（从旧版升级时会自动无损迁移原有数据），不上传任何个人曲库或听歌记录。
- **音频原文件保护**：常规扫描与播放只读不写；仅在用户主动打开“歌曲资料 → 编辑标签”并勾选显式确认后，才执行无损标签写回。

---

## 致谢与许可证

本项目基于 **MIT License** 开源，详见 [LICENSE](LICENSE)、[NOTICE.md](NOTICE.md) 与 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。完整版本演进记录见 [CHANGELOG.md](CHANGELOG.md)。
