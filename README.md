> 不想看英文？点这里 → [简体中文](#简体中文) / Not a native English speaker? Switch to [English](#english)

# BootSwitch

<p align="center">
  <img src="assets/icon.png" alt="BootSwitch" width="96" />
</p>

**BootSwitch** (formerly *Multi-WinOS Switcher*) is a lightweight Windows desktop app for **UEFI dual-boot / multi-boot** machines. It lets you switch between **Windows and Linux (Ubuntu)** without waiting at the boot-manager / GRUB menu — pick a system in the app and reboot straight into it.

It works by reading the **UEFI firmware boot entries** (`bcdedit /enum firmware`) and switching between them via the native Windows `bcdedit` — no third-party boot manager required.

---

## Table of Contents

- [English](#english)
- [简体中文](#简体中文)

---

## <a id="english"></a>English

### Features

- 🚀 **One-click switch** — select a target OS and reboot straight into it (no boot menu).
- 🔁 **One-shot mode** — boot the target OS **once** (next boot), then automatically return to the previous default.
- 📌 **Set-as-default mode** — make the target OS the persistent firmware default (e.g. restore the boot menu / GRUB).
- 🔎 **Auto-detection** — enumerates all firmware boot entries (Windows Boot Manager, Ubuntu, …) and marks **current** / **default** systems.
- 🖥️ **Win+R launch** — registers a `bootswitch` Run command so you can open the app instantly.
- 🎨 **Clean & resizable UI** — system-agnostic icons, current/default badges, resizable window.
- 🛡️ **Native & safe** — based on Windows' `bcdedit`, no third-party bootloader changes.

### Requirements

- Windows 10 / Windows 11 (**UEFI** boot).
- **Administrator** privileges (required to modify boot configuration).
- A UEFI **dual-boot / multi-boot** setup (Windows + Linux, or multiple Windows).

### Install & Usage

1. Download the portable executable from the **Releases**.
2. **Run as administrator** (right-click → *Run as administrator*). This also registers the `bootswitch` Win+R command.
3. Press **Win+R**, type `bootswitch`, press Enter to open the app.
4. The app lists all bootable systems:
   - Click a system to select it.
   - Choose a mode: **One-shot (next boot)** or **Set as default**.
   - Click **Restart now** and confirm.

### How It Works

The app uses Windows' native boot configuration:

| Action | Command |
|--------|---------|
| List firmware entries | `bcdedit /enum firmware` |
| One-shot switch (next boot) | `bcdedit /set {fwbootmgr} bootsequence {GUID}` |
| Set as default | `bcdedit /set {fwbootmgr} displayorder {GUID} /addfirst` |
| Reboot | `shutdown /r /t 0` |

- `{fwbootmgr}` is the UEFI **firmware boot manager**; `bootsequence` is the one-time boot sequence (the *BootNext* variable). After the next boot it is cleared automatically, so the system returns to the normal default.
- The app also recognizes a Linux/GRUB entry (e.g. path `\EFI\ubuntu\shimx64.efi`) and labels duplicate entries (e.g. `ubuntu (grub)`) so you can tell them apart.

### Development

> Requires Node.js 18+.

```bash
# Install dependencies
npm install

# TypeScript build
npm run build

# Run in dev mode (as administrator)
npm run dev

# Package a portable Windows exe -> release/
npm run dist
```

The compiled app is emitted to `dist/`, and the portable executable is built to `release/BootSwitch-<version>-Portable.exe`.

### License

[MIT](LICENSE)

---

## <a id="简体中文"></a>简体中文

### 功能特性

- 🚀 **一键切换** —— 选择目标系统后直接重启进入，无需等启动菜单。
- 🔁 **仅下次启动一次** —— 目标系统只在下一次开机生效，之后自动回到之前的默认（相当于固件的 *BootNext* 一次性启动）。
- 📌 **设为默认** —— 把目标系统设为固件持久默认（可恢复开机菜单 / GRUB）。
- 🔎 **自动识别** —— 读取所有 UEFI 固件启动项（Windows Boot Manager、Ubuntu 等），并标注「当前系统」「默认系统」。
- 🖥️ **Win+R 启动** —— 注册 `bootswitch` 运行命令，输入即可打开。
- 🎨 **清爽可缩放界面** —— 系统图标、当前/默认徽章、窗口可缩放。
- 🛡️ **原生安全** —— 基于 Windows 原生 `bcdedit`，不改第三方引导器。

### 系统要求

- Windows 10 / Windows 11（**UEFI** 启动）。
- **管理员权限**（需以管理员身份运行才能修改启动配置）。
- UEFI **双系统/多系统**（Windows + Linux，或多个 Windows）。

### 安装与使用

1. 从 **Releases** 下载便携版可执行文件。
2. **以管理员身份运行**（右键 → 以管理员身份运行）——会自动注册 `bootswitch` 的 Win+R 命令。
3. 按 **Win+R**，输入 `bootswitch` 回车即可打开。
4. 界面列出所有可启动系统：
   - 单击一项选中；
   - 选择模式：**仅下次启动一次** / **设为默认**；
   - 点 **立即重启** 并在弹窗确认。

### 工作原理

应用基于 Windows 原生启动配置：

| 动作 | 命令 |
|------|------|
| 列举固件启动项 | `bcdedit /enum firmware` |
| 仅下次切换 | `bcdedit /set {fwbootmgr} bootsequence {GUID}` |
| 设为默认 | `bcdedit /set {fwbootmgr} displayorder {GUID} /addfirst` |
| 重启 | `shutdown /r /t 0` |

- `{fwbootmgr}` 是 UEFI **固件启动管理器**；`bootsequence` 是**一次性启动序列**（相当于 *BootNext*），下次开机后自动清除，因此会回到正常默认项。
- 应用会识别 Linux/GRUB 条目（如路径 `\EFI\ubuntu\shimx64.efi`），并对重复的同名条目加标记（如 `ubuntu (grub)`）以便区分。

### 开发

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

### 许可证

[MIT](LICENSE)
