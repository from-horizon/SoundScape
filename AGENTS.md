# SOUNDSCAPE 1.7.2 修改交接

这是当前发布版源码，发布版本以 version.json 为准。用户明确允许的修改直接实施；不自动升级版本，用户要求小更新时按补丁位递增。

入口 src/main.ts -> src/soundscape-app.ts；主样式 src/soundscape/soundscape.css；图标 src/soundscape/artwork.ts；播放内核 src/music-player.ts；匹配面板 src/qq-album-panel.ts；匹配算法 scripts/qq-albums.mjs；音乐服务 scripts/music-server.mjs；桌面壳 DesktopProgram.cs。music-app.ts、archive-main.ts 等为历史代码，不是正式版入口。

邻近的 SOUNDSCAPE-DevTools-1.7.2 内有离线 Node/npm、依赖、WebView2 SDK、音频解码组件和脚本。先读其 README.md。Prepare.ps1 不覆盖现有源码。Build.ps1 打包到独立时间戳目录，不覆盖历史产物。Debug.ps1 使用隔离 debug-data，Stop-Debug.ps1 只关闭身份匹配的调试服务。Verify.ps1 为已验证回归集，-Browser 增加 Edge 无头浏览器验证。

正式用户数据位于 %LOCALAPPDATA%\Rhine Music\music-data-v3。修改与测试不得清理或写入该数据，不得改写用户音乐文件。旧名称属于兼容数据路径；不要为了清理名称破坏兼容性。应用无独立背景配乐；只播放用户选择的歌曲及正常队列。保持 CUE 分轨、日夜独立图标、封面主题色、专辑返回位置和批量匹配。

同版本替换 EXE 必须保持资源 SHA-256 标记检查，不能仅按版本号跳过解压。播放/暂停不仅 SVG 容器要居中，还须核对实际图形重心；.transport button 为 44px 方形、零内边距。匹配成功关闭对话框，失败自动显示结果。

交付前运行相关测试及 Windows 构建，记录实际验证；版权许可和第三方署名必须保留。未明确授权不要删除工程或外部文件。

1.6 已移除在线获取歌词与封面。scanAndCheck 统一扫描与本地检查；勿恢复旧获取界面或网络写入接口。
