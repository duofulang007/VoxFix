# VoxFix 安卓输入法

VoxFix 是可在系统中独立选择的 Android 输入法（`local.voxfix.debug`），参考讯飞小米版的界面与交互，接入本机离线语音。保留手机上的讯飞小米版 `com.iflytek.inputmethod.miui`。

开发从 [docs/开发入口.md](docs/开发入口.md) 开始，协作规则见 [AGENTS.md](AGENTS.md)。当前状态以 AGENTS「当前进度」与 `docs/` 各专题文档为准；[USB 真机验收](docs/USB真机验收.md) 与[问题清单](docs/现有功能问题清单.md)（截至 2026-11-05）只作历史档案。

## 当前能力

- **键盘**：原生 WebView 承载 `preview/`，优先维护 26 键与九键（九键完整链路、还原拼音组合、九键英文候选、8 组模糊音纠错）；中文拼音使用 librime 1.17.0，支持个人词库、候选记忆、备份与合并导入；按键震动配置真源在原生 `HapticPrefs`（0–100 无级强度，键盘设置与外壳「设置 → 键盘 → 按键反馈」共用同一份）。
- **App 外壳**：启动入口为 `HomeActivity`，四栏信息架构（首页／屏幕／输入／设置），模块开关集中在 `Modules.kt`（6 开关两组），主题与控件令牌在 `ui/VoxFixTheme.kt`／`ui/VoxFixUi.kt`／`ui/VoxFixBlocks.kt`，图标在 `res/drawable/ic_vx_*.xml`；`MainActivity` 降为「试用键盘」页，真机脚本仍以 `am start -n local.voxfix.debug/.MainActivity` 拉起，开发者工具在关于页连点 7 次开启。**外壳视觉以[外壳视觉 v2](docs/App外壳设计-2026-11-15.md)为唯一依据**（钢蓝 accent `#2F6EA8`，深色 `#7CB6E0`）；v1 的 Ant Design 令牌与 `design/app-shell.html` 原型已归档到 `docs/archive/design/`，勿再作视觉参考。图标方案在 `design/icon/`。
- **离线语音**：SenseVoice Small R5 INT8＋silero VAD＋CT-Transformer；定稿 → CTC 热词救援 → 个人词典 → 标点。长按空格 180ms 进入（短按仍插空格），上滑取消、松手定稿；支持常驻、逐字呈现和长录音内部接续。键盘出现即预热，空闲 5 分钟释放。不保存日常录音或转写。
- **编辑与剪贴板**：滑轨长按锁定、自定义编辑框、八方向盘及宿主选区弹出；删除语义——拼音/英文组合中逐字符退格，无拼音且联想候选显示时第一次只收联想并回快捷工具栏、不改正文，按住连删到「联想收起 / 拼音清零」边界即停；剪贴板拆词、全历史检索与候选引用，工具栏长按拖动排序；超长条目向左拖动跟手查看（位移记忆＋松手惯性，存储原文不变）；图片重复复制自动置顶；电脑推送条目带「电脑」角标，支持电脑↔手机剪贴板双向同步（`tools/` 伴生工具，经 scrcpy 与 CopyQ，支持 USB 与免 USB 的 Wi-Fi/IPv6 自动连接，见 [AGENTS.md](AGENTS.md) 当前进度）。实体键盘与电脑投屏按键由原生通道转给键盘前端，电脑输入法中文态走剪贴板粘贴通道。
- **备份与设备**：本地备份/恢复为 ZIP（`backup.json` + 剪贴板图片，轮换保留 2 份），支持「从文件恢复」；偏好恢复改为**运行中即时写回**（`PrefsXml`+`PrefsStore`，整份覆盖 SharedPreferences，不重启、不丢无障碍授权），前端镜像同时应用 snippets／layout／keyboard。设置 →「设备」（`PcSyncActivity`）显示 USB/Wi-Fi 连接、电脑地址、CopyQ 监听与心跳，并提供手机侧文本/图片接收开关（`PcSyncPrefs`，默认全开，关闭即丢弃并删临时文件）。见[备份恢复与电脑同步](docs/备份恢复与电脑同步控件-2026-11-15.md)。
- **屏幕取字**：独立无障碍服务、侧边弧形入口、整屏/框选与结果保护；主包由 ML Kit 定位行、PP-OCRv6 small 识别并做段落排序，不上传截图。独立 OCR 对照宿主在 `android/screenTextUiTest/`。展开胶囊后第二枚按钮是无线调试开关（写 `Settings.Global.adb_wifi_enabled`，需一次性 `pm grant WRITE_SECURE_SETTINGS`，Wi-Fi 未连时系统回滚）；功能菜单「截图工具 · 修复」按 listed／bound／live 自检无障碍服务并一键重绑，见[无线调试开关](docs/无线调试开关-可行性评估与设计-2026-11-09.md)。
- **截图工程**：参考 Snow Shot 1.1.8，支持绘图、滤镜、文字/序号、贴图、单对象反复编辑与工具栏自定义；图片并入剪贴板，保存工程后可重开，裁剪另存保留工程。所有工具可从选框外起笔，导出只裁框内。画布缩放为照片查看器式：双指捏合以焦点为锚、单指拖动、双击整幅↔满宽、松手吸附档位，整幅/适应宽度由 `ScreenshotCanvasFit`（Kotlin 与 `preview/image-fit.mjs` 同公式）决定；编辑过的元素可从图片剪贴板同一条记录点「编辑」继续调整（工具、颜色、线宽、字号一并恢复），普通图片首次编辑保存即原地升级为工程、列表不新增条目。见[实现与验收](docs/截图可编辑工程-实现与验收-2026-11-04.md)与[剪贴板图片编辑修复](docs/剪贴板图片编辑修复-2026-11-13.md)。
- **Snow Shot 逐项复刻（进行中）**：目标为全部 44 项（T01–T28 工具动作、A01–A16 辅助入口）。已接画笔、形状、直线、箭头、橡皮、高亮、聚光灯、序号、文字、水印、非矩形选区，以及 T22 的多选、混合态、八向边角缩放、插点、拖段、层级／对齐／分布／复制与移动／缩放吸附；智能选择支持连续点按换目标与文字行／段落细化，智能条已精简、工具栏与贴图编辑条贴选区；T27 手机长截屏已接手动跟拍、自动滚动和实时裁边，成品进图片剪贴板；T28 录屏已接选区 MP4 录制、麦克风／系统音、暂停恢复、相册保存、导出设置面板、延迟倒计时、打开录制文件夹、录制区域边框与录制前设置阶段（蓝框可调选区、区域裁切、GIF/APNG/WebP 动画导出、混音/分轨均已真机验证）。T08、T15、T16、T22、T28 代码面均已收口，剩余为原版同尺度叠图与真人走查；A07 捕捉光标已判定不做（Android 无指针捕捉能力）。识别/翻译/识码进行中在对应按钮上显示忙碌转圈。B 线原版叠图管线已建成（经 MCP 驱动本机原版 1.1.8），已出 T08 画笔首对叠图。进度与未闭环项以[交接最后两节](docs/SnowShot复刻接续交接-2026-11-04.md)为准；自动化口径是 JVM 550 项与 K60 截图设备套件，**套件通过不等于原版叠图或真人通过**。
- **离线翻译**：截图工具条接 Hy-MT2-1.8B 1.25bit，约 462 MB，首次使用下载，不随 APK 打包；支持原文/译文、段落重排、编辑及撤销/重做。中文长文本译英文仍有超时问题，下载恢复与复杂版面待验，见[OCR 与翻译交接](docs/OCR与翻译续做交接-2026-11-04.md)。
- **其他**：表情包同屏搜索（搜狗图源，联网）、横屏独立布局。手写、安卓 Qwen 润色、电脑语音服务、自动改字学习和旧双遍引擎已删除。

正文黄色标记条与水滴标注已删除；编辑框、八方向盘、滑轨锁定与宿主选区必须保留。

## 目录

| 目录 | 用途 |
|---|---|
| `android/app/src/main/` | 原生输入法、截图、OCR、翻译、资源及许可 |
| `android/app/src/voice/` | R5 离线语音 |
| `android/app/src/test/` / `androidTest/` | JVM 自检与隔离安卓测试 |
| `android/screenTextUiTest/` | 独立、无联网权限的 OCR 对照宿主 |
| `preview/` | APK 共用键盘前端、网页回归、参考图 |
| `design/` | 图标方案与备选（`icon/`）；旧外壳原型已归档到 `docs/archive/design/` |
| `releases/` | 发版记录与更新源清单（`manifest.json` 及其历史版本） |
| `testdata/` | 截图/长截屏/翻译的固定测试素材 |
| `tools/` | 构建、模型/词库准备、评测脚本及手机伴生工具（插拔自动投屏、剪贴板同步守护） |
| `docs/` | 当前约定与验收；旧方案在 `archive/`，待决策稿在 `design/` |

## 准备与构建

本机依赖不入库，首次克隆需准备 `.venv`、JDK/Gradle/SDK、拼音数据与模型：

- 公共 VAD/标点：`tools/setup_voice.py`；本机 R5：`tools/prepare_desktop_voice.py --source <R5目录>`。
- 拼音：`tools/setup_pinyin_rime.py`、`tools/prepare_personal_pinyin.py`。
- OCR：`tools/prepare_screen_ocr.py`（构建任务调用）；翻译原生库：`tools/setup_translate_native.py`、`tools/build_translate_native.py`，固定依赖与补丁在 `tools/translate-dependencies.json`、`tools/patches/`。翻译权重在手机首次使用时下载。

```powershell
pwsh -ExecutionPolicy Bypass -File tools/build_android.ps1
```

构建脚本校验依赖摘要，执行 `testDebugUnitTest assembleDebug`，不自动安装。APK 位于 `android/app/build/outputs/apk/debug/app-debug.apk`。Android 测试代码改动另需 `assembleDebugAndroidTest`。

在本机由 agent 构建时不要走这个 ps1（PowerShell 的 stdout 不回传，看不到失败原因），直接用 JDK 与 gradle-launcher：

```bash
.android/app-tools/jdk/bin/java.exe -classpath .android/app-tools/gradle/lib/gradle-launcher-8.9.jar \
  org.gradle.launcher.GradleMain --no-daemon --max-workers=2 \
  "-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g" \
  -Pkotlin.compiler.execution.strategy=in-process -g .android/gradle-cache -p android <任务名>
```

`-Dorg.gradle.jvmargs` 必须带，默认 512MB 堆会在编译期 GC 抖动直至失败。

## 验证与网页打包

```powershell
$env:NODE_PATH = 'D:/Projects/VoxFix/.android/pw/node_modules'  # 本机实测路径；换机时指向自己的 playwright node_modules
node preview/clipboard-images.test.mjs
node tools/check_module_boundaries.mjs
.venv/Scripts/python.exe tools/build_preview.py
```

`preview/*.test.mjs` 共 50 套，其中 43 套不依赖手机，7 套 `*-device` 需要 USB 与 WebView 调试端口转发。开发期只做 `:app:compileDebugKotlin` 编译自检，功能全部改完后统一跑一次全量（网页回归＋JVM＋仪器套件＋真机走查）；纯文档清理或无引用代码删除按受影响范围回归。网页测试使用 Playwright＋Edge。

开发预览使用本地 HTTP 下的 `preview/index.html`；根目录 `键盘试用页.html` 是分发产物。前端改完由 agent 打包，不使用监听模式。结构检查目前允许 `app.mjs` 的体积预警，达到 3000 行或 250 KB 必须拆分；`test-lexicon.mjs` 是测试共用模块，不进产物。

**网页通过 ≠ 原生通过；构建 ≠ 安装；安装 ≠ 真人验收。** 清理只动文档、无引用资源与无引用私有成员，不操作手机；真人触摸、真实麦克风、跨 App、下载恢复与长期稳定性不能由固定样本或构建证明。截图仍受其他应用的安全窗口/DRM 限制，不承诺通用捕获或 OCR 准确率。

## 仓库边界

只提交源码、脚本、必要文档、许可和参考图；模型、SDK/NDK、缓存、APK、密钥、录屏、日志、生成词库及单文件试用页不提交（见 `.gitignore`）。`androidTest/assets/` 的固定合成音频是测试夹具，随库保留。清理不碰用户数据、学习记录、剪贴板、个人词典和运行模型。本机 `.android/` 验收证据目录按轮次滚动清理：只保留最近几轮，历史轮次确认收口后即删（2026-11-08 已清理，22G→8.5G，见[本地清理](docs/本地清理-2026-11-08.md)）。

远端：[duofulang007/VoxFix](https://github.com/duofulang007/VoxFix)，主分支 `main`。提交和同步状态以实际 Git 检查为准。
