# 天启写作助手

天启写作助手是一款面向 Windows 的本地小说写作工具，支持分章写作、版本恢复、故事画布和 AI 辅助编辑。当前版本为 1.0.0。本仓库提供源码和构建说明。

**许可**　个人和单位内部可免费自用。禁止出售原版、改版及相关服务，也禁止变相收费。修改代码后投入使用或分发，须按同一许可公开完整源码。作者可以通过自己的作品获得稿酬和版税。详见 [LICENSE](LICENSE)。

## 功能

- 在书架上管理作品、封面和回收站。
- 编写章节，调整顺序，保存和恢复历史版本。
- 整理人物、地点、设定、剧情线和故事关系图。
- 使用 AI 助手查询资料、续写和修改正文，选择只读、审阅后采用或自动写入。
- 按作品管理写作技能，按需配置本地模型、语音输入和远程备份。

## 环境要求

- Windows 10 或 11，x64
- PowerShell 7、Git、Node.js 24 和 Bun 1.3.14
- .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime
- [Microsoft.Web.WebView2 1.0.2903.40](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2903.40) SDK

## 构建

在 PowerShell 中执行以下命令。

```powershell
git clone https://github.com/yanglei31537/Tianqi-Writer.git
Set-Location Tianqi-Writer
Set-Location backend
bun install --frozen-lockfile --ignore-scripts --linker hoisted
Set-Location ../frontend
npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund
Set-Location ..
```

将上述 WebView2 NuGet 包作为 ZIP 解压至仓库根目录下的 `vendor/WebView2`，确保其下直接包含 `lib` 和 `runtimes` 两个目录。构建脚本会检查 SDK 文件的哈希值。

```powershell
pwsh -NoProfile -File ./build-windows.ps1 -Part App -SdkDirectory ./vendor/WebView2 -Destination ./builds/Tianqi
```

双击 `builds/Tianqi/天启写作助手.exe`。请保留同目录下的界面文件、两个本机服务、DLL 和原生依赖。再次构建时请指定新的输出目录。

## 使用与数据

首次启动后可直接创建作品，无需配置模型。本机服务使用回环地址的 32301 和 32302 端口。默认数据目录为 `%LOCALAPPDATA%\TianqiWriter`。请在关闭程序后备份此目录，不要将它提交到仓库。

使用 AI 时，在「AI 服务」中自行选择服务并配置凭据。云端模型会接收请求内容和任务所需上下文。联网检索、下载模型和远程备份会连接相应服务。请核对权限、数据范围及费用。

语音输入是可选功能。在启动程序前设置以下环境变量。模型须已保存在本地。

| 变量 | 用途 |
| --- | --- |
| `TIANQI_SPEECH_PYTHON` | 已安装 faster-whisper 和 NumPy 的 Python 解释器绝对路径 |
| `TIANQI_SPEECH_MODEL` | 可供 faster-whisper 加载的模型目录绝对路径 |
| `TIANQI_SPEECH_CPU` | 设为 `1` 时仅使用 CPU |

## 检查与测试

在完成依赖安装后，从仓库根目录执行。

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

## 许可与第三方组件

本项目采用自定义的[天启进入入口的许可 1.0](LICENSE)。第三方代码、图标和依赖保留各自的许可及署名，见 [NOTICE.md](NOTICE.md)。
