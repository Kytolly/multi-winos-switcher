# Multi-WinOS Switcher

![Build Status](https://github.com/xiaoheicat/multi-winos-switcher/workflows/Build%20Windows%20Executable/badge.svg)
![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue.svg)

快速切换 Windows / Linux (Ubuntu) 双系统/多系统的 Electron 应用程序，无需重启到启动管理器界面即可直接选择目标系统。
Windows 基于 bcdedit；Linux (Ubuntu) 基于 GRUB2 的 grub-reboot，支持 systemd-boot，并可在无图形环境下通过终端交互切换。


## ✨ 功能特点

- 🚀 **一键切换** - 无需重启到启动管理器，直接选择目标系统
- 💻 **绿色便携** - 无需安装，解压即用
- 🎨 **现代界面** - 参考 Windows 启动管理器的简洁设计
- ⌨️ **快捷操作** - 支持键盘快捷键，操作便捷高效
- 🔄 **智能识别** - 自动读取系统启动项，标记当前系统
- 🎯 **安全可靠** - 基于 Windows 原生 bcdedit 命令

## 📋 系统要求

- Windows 10 / Windows 11
- ⚠️ **必须以管理员身份运行**
- 支持双系统/多系统环境（包括 VHD 虚拟硬盘系统）

## 🚀 使用方法

### 下载安装

1. 从 [Releases](https://github.com/xiaoheicat/multi-winos-switcher/releases) 下载最新版本
2. 解压到任意目录
3. 右键点击 `Multi-WinOS Switcher.exe`，选择"以管理员身份运行"

### 操作流程

1. **启动应用** - 以管理员身份运行程序
2. **选择系统** - 界面会显示所有可用的 Windows 系统
3. **确认切换** - 点击目标系统或按 Enter 确认
4. **自动重启** - 系统将在 1 秒后自动重启到选定系统

### ⌨️ 键盘快捷键

| 快捷键 | 功能 |
|--------|------|
| `↑` / `↓` | 上下选择系统 |
| `Enter` | 确认切换到选中的系统 |
| `Esc` | 取消并关闭应用 |

## 🐧 Linux (Ubuntu) 使用指南

在 Ubuntu/Linux 上，应用保留核心 Electron 界面，同时提供 `bootswitch` 命令行：
默认 `sudo bootswitch` 进入**终端交互模式**；需要图形界面时加 `sudo bootswitch --gui`。
GUI 模式下终端与界面双向同步 —— 界面的点击/确认会写入终端日志，终端的输入也会同步到界面。

### 系统要求

- Ubuntu（或其他使用 GRUB2 的发行版），需要 `grub2-common`（提供 `grub-reboot` / `grub-editenv`）
- 支持 systemd-boot 的机器会自动使用 `bootctl`
- **必须以 root 运行**（读取 grub.cfg、写 grubenv 都需要权限）

### 构建

```bash
npm install
npm run build          # 编译 TypeScript 到 dist/
```

### 日常使用

```bash
sudo bootswitch                  # 默认进入终端交互模式
sudo bootswitch --gui            # 弹出图形界面（需显示环境 + Electron）
sudo bootswitch --headless       # 强制终端模式
bootswitch list                  # 列出启动项（服务运行时可免 sudo）
bootswitch switch 2              # 切换下次启动到第 2 项（支持序号/标题/id）
bootswitch switch 2 --reboot     # 设置并立即重启
bootswitch set-default 1         # 设置持久默认启动项
bootswitch next                  # 查看 next_entry / saved_entry
bootswitch clear-next            # 取消已安排的"下次启动"
bootswitch status                # 查看守护进程/启动管理器状态
bootswitch reboot                # 立即重启
```

终端交互模式按键：`↑/↓` 或数字键选择 · `Enter` 确认（可选"仅设置下次启动"或"设置并立即重启"）· `r` 立即重启 · `q` 退出 · `h` 帮助。

### 配置为 systemd 服务

```bash
sudo bootswitch service-install --enable   # 安装命令 + 服务并启用
bootswitch status                          # 确认守护进程运行中
sudo bootswitch service-uninstall          # 卸载
```

服务以 root 运行 `bootswitch daemon`，通过 `/run/bootswitch.sock` 提供服务；
守护进程运行后，`bootswitch list / switch / set-default` 等命令无需再使用 sudo。

> 📘 完整的 Ubuntu 安装与 systemd 服务部署流程（依赖、从源码构建、`service-install` 做了什么、手动安装、卸载、已知限制与排障）见 **[docs/ubuntu-service.md](docs/ubuntu-service.md)**。

### Linux 工作原理

| 操作 | 命令 |
|------|------|
| 读取启动项 | 解析 /boot/grub/grub.cfg（menuentry / submenu） |
| 切换下次启动 | `grub-reboot <id|标题>`（写入 next_entry，仅一次生效） |
| 设置持久默认 | `grub-set-default <id|标题>` |
| 立即重启 | `systemctl reboot -i` |
| systemd-boot | `bootctl set-oneshot / set-default` |

> ⚠️ `grub-reboot` 只影响**下一次**启动（GRUB 会在启动后自动清除 `next_entry`），
> 选择"仅设置下次启动"后请手动重启，或按 `r` 立即重启。

### 注意事项（Linux）

- **root 沙箱**：Electron 以 root 运行时自动追加 `--no-sandbox`；
- **黑屏排查**：root 下已默认禁用 GPU 硬件加速（软件渲染）。若仍黑屏，请按顺序尝试：
  1. 确认已重新构建并重装（`npm run build`，安装版需再次 `sudo bootswitch service-install`）；
  2. `sudo BOOTSWITCH_FORCE_SWIFTSHADER=1 bootswitch`（强制 SwiftShader）；
  3. `sudo BOOTSWITCH_ELECTRON_ARGS="--in-process-gpu" bootswitch`；
  4. 查看终端是否有 `[界面] 错误:` / `界面渲染进程退出` 诊断日志（渲染进程崩溃/加载失败原因）。
- **sudo 环境保留**：`bootswitch` 启动命令会自动保留 `DISPLAY` / `WAYLAND_DISPLAY` /
  `XAUTHORITY` / `XDG_RUNTIME_DIR` 等，使 `sudo bootswitch` 也能弹出界面；
- **Wayland**：如 GNOME Wayland 下无法弹窗，可设置 `ELECTRON_OZONE_PLATFORM_HINT=x11` 或使用 XWayland；
- **安全**：`bootswitch.service` 以 root 运行并开放本地套接字，仅建议在个人桌面使用。

## 🛠️ 开发指南

### 环境准备

```bash
# 克隆仓库
git clone https://github.com/xiaoheicat/multi-winos-switcher.git
cd multi-winos-switcher

# 安装依赖
npm install
```

### 本地开发

```bash
# 编译并运行（需要管理员权限）
npm run dev

# 或者分步执行
npm run build   # 编译 TypeScript
npm start       # 启动应用
```

### 打包构建

```bash
# 构建便携版可执行文件
npm run build
npm run dist
```

构建完成后，便携版应用位于 `release/` 目录。

### 项目结构

```
multi-winos-switcher/
├── src/                    # TypeScript 源代码
│   ├── main.ts            # Electron 主进程
│   └── bootManager.ts     # 启动项管理模块
├── renderer/              # 渲染进程（前端）
│   ├── index.html         # 主界面
│   ├── styles.css         # 样式文件
│   └── renderer.js        # 前端逻辑
├── assets/                # 资源文件
│   └── icon.ico           # 应用图标
├── build/                 # 构建配置
│   └── app.manifest       # Windows 清单
├── .github/workflows/     # GitHub Actions
│   └── build.yml          # 自动构建配置
└── scripts/               # 辅助脚本
    └── run-as-admin.bat   # 管理员启动脚本
```

## 🔧 技术栈

| 技术 | 版本 | 用途 |
|------|------|------|
| Electron | 28.x | 跨平台桌面应用框架 |
| TypeScript | 5.x | 类型安全的开发语言 |
| Windows API | bcdedit | 启动配置管理 |
| electron-builder | 24.x | 应用打包工具 |

## 📚 工作原理

本应用通过 Windows 原生命令实现系统切换：

```mermaid
graph LR
    A[启动应用] --> B[读取启动项]
    B --> C[bcdedit /enum]
    C --> D[解析 UUID 和描述]
    D --> E[显示系统列表]
    E --> F[用户选择系统]
    F --> G[设置默认启动项]
    G --> H[bcdedit /default UUID]
    H --> I[取消等待时间]
    I --> J[bcdedit /timeout 0]
    J --> K[系统重启]
    K --> L[shutdown /r /t 0]
```

### 核心命令

```cmd
# 读取所有启动项
bcdedit /enum

# 设置默认启动项
bcdedit /default {UUID}

# 取消启动等待时间
bcdedit /timeout 0

# 立即重启系统
shutdown /r /t 0
```

## ⚠️ 注意事项

| 项目 | 说明 |
|------|------|
| ⚡ 管理员权限 | **必须以管理员身份运行**，否则无法修改启动配置 |
| 💾 保存工作 | 切换前请保存所有工作；选择"设置并立即重启"会立刻重启 |
| 🪟 系统限制 | Windows 版仅支持 Windows 系统之间的切换 |
| 🐧 Linux 支持 | Linux 版支持 Windows/Linux 双系统、多系统切换（GRUB2 / systemd-boot） |
| 🔄 备份建议 | 首次使用前建议备份重要数据 |

## 🤝 贡献指南

欢迎提交 Issue 和 Pull Request！

### 报告问题

如果遇到问题，请提供以下信息：

- Windows 版本
- 启动配置（`bcdedit /enum` 的输出，隐私信息可打码）
- 错误截图或日志

### 开发规范

- 遵循 TypeScript 类型规范
- 提交前运行 `npm run build` 确保编译通过
- 保持代码风格一致

## 📄 许可证

本项目采用 [MIT License](LICENSE) 开源协议。

## 👤 作者

**xiaoheicat**

- GitHub: [@xiaoheicat](https://github.com/xiaoheicat)

## ⭐ Star History

如果这个项目对你有帮助，请给个 Star ⭐

## 🙏 致谢

- 灵感来源于文章：[双系统、多系统快速切换](https://blog.csdn.net/example)
- 使用 [Electron](https://www.electronjs.org/) 构建
- 感谢所有贡献者
