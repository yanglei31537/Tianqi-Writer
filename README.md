<div align="center">

<img src="desktop/icons/icon.png" width="84" alt="天启写作助手">

# 天启写作助手

**写长篇小说的本地工作台**

正文、设定、伏笔都留在你自己的电脑里。<br>
AI 可以读资料、列细纲、续写和改稿；动不动你的稿子、怎么动，由你决定。

<sub>A local-first novel-writing workspace for Windows, with an AI agent you stay in control of.</sub>

[![版本 1.0.0](https://img.shields.io/badge/%E7%89%88%E6%9C%AC-1.0.0-0071e3?style=flat-square)](#从源码构建)
[![平台 Windows 10 与 11，x64](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%2010%20%E4%B8%8E%2011%20%C2%B7%20x64-0071e3?style=flat-square)](#从源码构建)
[![数据 本机存储](https://img.shields.io/badge/%E6%95%B0%E6%8D%AE-%E6%9C%AC%E6%9C%BA%E5%AD%98%E5%82%A8-0071e3?style=flat-square)](#数据与隐私)
[![许可 免费自用](https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF-%E5%85%8D%E8%B4%B9%E8%87%AA%E7%94%A8-0071e3?style=flat-square)](#许可)

[功能](#功能) · [更多截图](#更多截图) · [从源码构建](#从源码构建) · [数据与隐私](#数据与隐私) · [许可](#许可)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspace-dark.png">
  <img src="docs/images/workspace-light.png" width="100%" alt="写作界面：左边是章节目录，中间是正文，右边的 Agent 把续写草稿放在对话里，等作者点“采用”">
</picture>

<sub>写作界面。截图里的作品和对话均为演示内容。</sub>

</div>

## 为什么用它

| 书稿在自己手里 | AI 怎么动，你说了算 | 写得再长也不乱 |
| :-- | :-- | :-- |
| 作品、历史版本、对话和设置都存在本机。不用注册，不配置模型也能建书开写。 | Agent 有三种写入方式：只读、先给我看、自动写入。改动原稿之前会先存一版，随时可以恢复。 | 故事记忆替你盯着伏笔、人物状态、时间线和前后矛盾。正文里提到哪条设定，参考栏就列出哪条。 |

## 功能

### Agent：把任务交给它，稿子还是你的

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/permissions-dark.png">
  <img src="docs/images/permissions-light.png" width="100%" alt="读写权限对话框：读取当前小说、自动写入、先给我看、只读">
</picture>

- **会自己查资料**：读目录和原文、搜索全书、查设定和细纲、对照历史版本，再动手续写、改写或整理设定。每一步都记在执行过程里，可以展开看。
- **三种写入方式**：「只读」只回答问题；「先给我看」把草稿放在对话里，你点「采用」才写进书里；「自动写入」直接动笔，改动原稿前先存一版。
- **有边界**：只作用于当前这本书，不能删除文件，也不会运行脚本。
- **在正文里也能用**：续写、改写、扩写、精简、去 AI 味、按要求改，一次可以要 1 到 3 个版本来挑。
- **写作技能**：除了内置技能，可以自己写、让助手写，或者导入技能包，并按书固定常用的几个。

### 构思：从一句梗概长成一本书

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/canvas-dark.png">
  <img src="docs/images/canvas-light.png" width="100%" alt="故事画布：故事梗概分成三幕，再展开为章节、场景、角色和地点卡片">
</picture>

- **故事画布**：把梗概、幕、章节、场景、节拍和情节点连成一张图，角色、地点、世界观、情节线也能放上去。
- **让 AI 往下拆**：梗概、幕、章节、场景卡片上有星光按钮，点一下，AI 就把它拆出下一层，并自动连好线。章节卡片可以直接送进正文。
- **大纲模板**：三幕式、起承转合、英雄之旅、救猫咪、故事环、黄金三章。选一种，AI 按它排出分章大纲，你确认后才保存。
- **每章细纲**：先列出这一章要写的几件事，再一条一条写。

### 记忆：伏笔埋在哪，它替你记着

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/memory-dark.png">
  <img src="docs/images/memory-light.png" width="100%" alt="故事记忆：按伏笔、人物状态、人物关系、时间线、世界规则、前后矛盾分类的记忆列表">
</picture>

- **分析一章，记下一章**：AI 会留下这一章的摘要，以及其中的伏笔、人物状态、人物关系、时间线和世界规则。每条都附原文出处，方便核对。
- **伏笔一直跟到收回**：没回收的伏笔保持「跟踪中」，直到你标记已解决。和前文对不上的地方单独列为「前后矛盾」，等你核对。
- **可以自动跟踪**：打开后，写完一段停笔，它会自己分析。
- **设定集**：角色、地点、世界观、情节线都支持别名。正文里提到谁，参考栏就列出谁，还能把另一章或一份资料并排放在旁边看。

### 书架与写作台

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/shelf-dark.png">
  <img src="docs/images/shelf-light.png" width="100%" alt="书架：每本书有封面、简介、章节数和字数进度，上方是今日字数和最近 30 天的写作统计">
</picture>

- **书架**：每本书有封面、进度和上次写到的章节，封面可以换成自己的图片。删除的书先进回收站，可以恢复。
- **写作统计**：今天写了多少字、每日目标、连续写作天数、最近 30 天的记录。
- **编辑器**：分章写作，调整章节顺序，内容自动保存。想安静写的时候开专注模式，只留正文。
- **历史版本**：随时存一版、随时恢复。全书查找替换之前，每一章都会先自动存一版。
- **检查**：错别字交给 AI 查；敏感词只在你的电脑上比对，可以维护自己的词库。
- **语音输入**：在本机识别，需要另行配置，见[语音输入](#语音输入可选)。
- **导入、导出和备份**：添加 TXT 或 Markdown 书稿，导出 Markdown，也可以把整本书导出成完整备份。支持通过 WebDAV 备份到自己的云盘，例如坚果云、Nextcloud。

### 工具箱

| 工具 | 用来做什么 |
| :-- | :-- |
| 大纲模板 | 选一种故事结构，让 AI 排出分章大纲 |
| 素材库 | 查到的资料、想到的桥段都放这里，Agent 写作时会来翻 |
| 风格蒸馏 | 上传一本 txt、md 或 docx（单次最多 10 万字），提炼成可以反复使用的文风技能。原文不保存 |
| 小说拆解 | 导入 TXT，自动识别章节，生成剧情摘要、关键节拍、人物和章节钩子 |
| 起名 | 人名、地名、门派、功法、兵器、法宝，每次给十二个候选 |
| 网文扫榜 | 打开番茄小说、起点中文网的官方公开榜单，看看现在什么题材受欢迎 |

### 模型：云端、本地，或者不用

不连接任何模型，书架、编辑器、设定、画布和历史版本照常可用。需要 AI 的时候，在「AI 服务」里选一种连接方式：

| 连接方式 | 说明 |
| :-- | :-- |
| OpenRouter | 用一个账号切换多家模型 |
| Kilo 公益模型 | 无需密钥；免费模型有使用限制 |
| OpenCode Zen | 用一个密钥连接多家模型 |
| OpenAI、Anthropic | 填入各自的 API 密钥 |
| 本地模型 | 在应用里安装 llama.cpp 并下载模型，或者连接已有的 Ollama 和其他兼容 OpenAI 接口的本地服务 |

「本地模型」页会检测这台电脑的显卡和内存，按配置推荐模型。还提供 LoRA 训练（Beta），可以用自己的文稿训练写作适配器，数据和成品都留在本机。

## 更多截图

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/beats-dark.png"><img width="49%" src="docs/images/beats-light.png" alt="写作界面右侧的细纲面板，列出这一章要写的四件事和各自的状态"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/codex-dark.png"><img width="49%" src="docs/images/codex-light.png" alt="设定集里的角色列表，每个角色有别名和描述"></picture>
</p>
<p align="center"><sub>左：每章细纲，先列出要写的几件事　右：设定集里的角色</sub></p>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/reference-dark.png"><img width="49%" src="docs/images/reference-light.png" alt="写作界面右侧的参考栏，列出这一章提到的人物和地点"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/tools-dark.png"><img width="49%" src="docs/images/tools-light.png" alt="工具页：大纲模板、素材库、风格蒸馏、小说拆解、起名、网文扫榜"></picture>
</p>
<p align="center"><sub>左：参考栏，自动列出这一章提到的人物和地点　右：工具箱</sub></p>

## 从源码构建

> [!NOTE]
> 仓库目前只提供源码，没有现成的安装包，需要按下面的步骤自己构建一次。

**准备环境**

- Windows 10 或 11，x64
- PowerShell 7、Git、Node.js 24 和 Bun 1.3.14
- .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime
- [Microsoft.Web.WebView2 1.0.2903.40](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40) SDK

**1. 获取源码，安装依赖**

在 PowerShell 中执行：

```powershell
git clone https://github.com/yanglei31537/Tianqi-Writer.git
Set-Location Tianqi-Writer
Set-Location backend
bun install --frozen-lockfile --ignore-scripts --linker hoisted
Set-Location ../frontend
npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
Set-Location ..
```

**2. 放入 WebView2 SDK**

把上面的 WebView2 NuGet 包当作 ZIP 解压到仓库根目录下的 `vendor/WebView2`，这个目录下应当直接有 `lib` 和 `runtimes` 两个文件夹。构建脚本会校验 SDK 文件的哈希值。

**3. 构建**

```powershell
pwsh -NoProfile -File ./build-windows.ps1 -Part App -SdkDirectory ./vendor/WebView2 -Destination ./builds/Tianqi
```

**4. 运行**

双击 `builds/Tianqi/天启写作助手.exe`。同目录下的界面文件、两个本机服务、DLL 和原生依赖要一起保留。再次构建时请换一个新的输出目录。

首次启动就可以创建作品，不需要先配置模型。

## 数据与隐私

- **数据目录**：默认在 `%LOCALAPPDATA%\TianqiWriter`。请在关闭程序后备份这个目录，不要把它提交到代码仓库。
- **可读镜像**：程序会在数据目录的 `projects` 文件夹里为每本书保留一份可读副本，章节是 Markdown 文件。
- **本机服务**：程序使用回环地址的 32301 和 32302 端口。
- **密钥**：AI 服务的密钥加密后保存在本机数据库里。
- **什么时候会联网**：使用云端模型时，请求内容和任务需要的上下文会发给你选择的服务商。联网检索、下载模型和远程备份会连接相应的服务。使用前请核对权限、数据范围和费用。

## 语音输入（可选）

语音识别在本机完成，模型需要事先保存在本地。启动程序之前设置以下环境变量：

| 变量 | 用途 |
| :-- | :-- |
| `TIANQI_SPEECH_PYTHON` | 已安装 faster-whisper 和 NumPy 的 Python 解释器绝对路径 |
| `TIANQI_SPEECH_MODEL` | 可供 faster-whisper 加载的模型目录绝对路径 |
| `TIANQI_SPEECH_CPU` | 设为 `1` 时仅使用 CPU |

## 开发与测试

安装完依赖后，在仓库根目录执行：

```powershell
Set-Location backend
bun run check-types
bun run test
bun run test:http
Set-Location ../frontend
npm run check-types
npm run test:run
Set-Location ..
```

问题和建议可以提到 [Issues](https://github.com/yanglei31537/Tianqi-Writer/issues)。

## 许可

本项目采用自定义的[天启进入入口的许可 1.0](LICENSE)。要点如下，一切以许可原文为准：

| 可以 | 不可以 | 改了代码之后 |
| :-- | :-- | :-- |
| 个人和单位内部免费自用。作者可以通过自己的作品获得稿酬和版税。 | 出售原版、改版及相关服务，或以其他方式变相收费。 | 投入使用或分发时，须按同一许可公开完整源码。 |

## 致谢

- 部分前端和服务端代码源于 [OpenWrite](https://github.com/ilrein/openwrite)。
- 本地模型运行和训练的部分实现源于 [Siming](https://github.com/teangtang1122/siming)，采用 Apache License 2.0。
- 应用图标基于 Lucide 的 Feather 图标。
- 桌面外壳的构建依赖 Microsoft WebView2 SDK。

第三方代码、图标和依赖保留各自的许可及署名，完整说明见 [NOTICE.md](NOTICE.md)。

<br>

<div align="center">
<sub>如果它对你的写作有帮助，欢迎点一个 Star，让更多写作者看到。</sub>
</div>
