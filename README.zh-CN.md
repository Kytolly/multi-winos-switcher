# BootSwitch

<p align="center">
  <a href="./README.md">English</a> · <b>简体中文</b>
</p>

**BootSwitch**（原 *Multi-WinOS Switcher*）是一款轻量的 Windows 桌面应用，专为 **UEFI 双系统/多系统** 机器设计。它让你在 **Windows 与 Linux（Ubuntu）** 之间直接切换：在应用中选择目标系统并重启即可进入，无需在启动菜单 / GRUB 界面等待。

应用读取 **UEFI 固件启动项**（`bcdedit /enum firmware`），并通过 Windows 原生 `bcdedit` 在它们之间切换——不依赖任何第三方引导器。

## 目录

<!-- TOC -->

- [功能特性](#功能特性)
- [系统要求](#系统要求)
- [安装与使用](#安装与使用)
- [Ubuntu 的安装与使用](#ubuntu-的安装与使用)
- [工作原理](#工作原理)
- [开发](#开发)
- [许可证](#许可证)

<!-- /TOC -->

## 功能特性

- 🚀 **一键切换** —— 选择目标系统后直接重启进入，无需等启动菜单。
- 🔁 **仅下次启动一次** —— 目标系统只在下一次开机生效，之后自动回到之前的默认（相当于固件的 *BootNext* 一次性启动）。
- 📌 **设为默认** —— 把目标系统设为固件持久默认（可恢复开机菜单 / GRUB）。
- 🔎 **自动识别** —— 读取所有 UEFI 固件启动项（Windows Boot Manager、Ubuntu 等），并标注「当前系统」「默认系统」。
- 🖥️ **Win+R 启动** —— 注册 `bootswitch` 运行命令，输入即可打开。
- 🎨 **清爽可缩放界面** —— 系统图标、当前/默认徽章、窗口可缩放。
- 🛡️ **原生安全** —— 基于 Windows 原生 `bcdedit`，不改第三方引导器。

## 系统要求

- Windows 10 / Windows 11（**UEFI** 启动）。
- **管理员权限**（需以管理员身份运行才能修改启动配置）。
- UEFI **双系统/多系统**（Windows + Linux，或多个 Windows）。

## 安装与使用

1. 从 **Releases** 下载便携版可执行文件。
2. **以管理员身份运行**（右键 → 以管理员身份运行）——会自动注册 `bootswitch` 的 Win+R 命令。
3. 按 **Win+R**，输入 `bootswitch` 回车即可打开。
4. 界面列出所有可启动系统：
   - 单击一项选中；
   - 选择模式：**仅下次启动一次** / **设为默认**；
   - 点 **立即重启** 并在弹窗确认。

## Ubuntu 的安装与使用

BootSwitch 在**固件启动项**之间切换。要让 Ubuntu 出现并可切换，请以 **UEFI** 方式把它和 Windows 一起安装，并确保它的启动项（通常是 `\EFI\ubuntu\shimx64.efi` → GRUB）已注册到 UEFI 固件。

- **识别 Ubuntu** —— 应用会自动列出 Ubuntu；若有多条重复项，会用 `ubuntu (grub)`、`ubuntu (2)` 等标注以便区分，选择能进入正确系统的那一条。
- **切换到 Ubuntu** —— 选中 Ubuntu 条目，选择 **仅下次启动一次** 或 **设为默认**，然后点 **立即重启**。
  - *仅下次* 只在下一次开机进入 Ubuntu，之后回到之前的默认（Windows）。
  - *设为默认* 让 Ubuntu / GRUB 成为持久默认，并恢复开机菜单。
- **自动进入（无需手动）** —— 让 GRUB 不等待按键。在 Ubuntu 编辑 `/etc/default/grub`，设置 `GRUB_DEFAULT=0`、`GRUB_TIMEOUT=3`（或 `GRUB_TIMEOUT_STYLE=menu` / `hidden`），然后 `sudo update-grub`。这样 GRUB 倒计时几秒后自动进入 Ubuntu。
- **可选：远程桌面** —— 要 RDP 进 Ubuntu，安装 `xrdp`（`sudo apt install xrdp`）并启用。Ubuntu 用 **GNOME** 时必须走 **Xorg** 会话（xrdp 不支持 Wayland 会话）。
- **切回 Windows** —— 在 GRUB 菜单选 *Windows Boot Manager*，或在 Ubuntu 执行 `sudo grub-reboot "Windows Boot Manager"`（一次性）后重启。

> 提示：如果机器掉进 `grub>` 应急 shell，说明 GRUB 配置损坏/缺失——重新执行 `sudo update-grub` 修复（可从恢复模式或 Live U 盘做）。

## 工作原理

应用基于 Windows 原生启动配置：

| 动作 | 命令 |
|------|------|
| 列举固件启动项 | `bcdedit /enum firmware` |
| 仅下次切换 | `bcdedit /set {fwbootmgr} bootsequence {GUID}` |
| 设为默认 | `bcdedit /set {fwbootmgr} displayorder {GUID} /addfirst` |
| 重启 | `shutdown /r /t 0` |

- `{fwbootmgr}` 是 UEFI **固件启动管理器**；`bootsequence` 是**一次性启动序列**（相当于 *BootNext*），下次开机后自动清除，因此会回到正常默认项。
- 应用会识别 Linux/GRUB 条目（如路径 `\EFI\ubuntu\shimx64.efi`），并对重复的同名条目加标记（如 `ubuntu (grub)`）以便区分。

## 开发

> 需要 Node.js 18+。

```bash
# 安装依赖
npm install

# TypeScript 编译
npm run build

# 开发模式运行（需管理员）
npm run dev

# 打包 Windows 便携 exe -> release/
npm run dist
```

编译产物在 `dist/`，便携版可执行文件在 `release/BootSwitch-<version>-Portable.exe`。

## 许可证

[MIT](LICENSE)
