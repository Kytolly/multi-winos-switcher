# BootSwitch

<p align="center">
  <b>English</b> · <a href="./README.zh-CN.md">简体中文</a>
</p>

**BootSwitch** (formerly *Multi-WinOS Switcher*) is a lightweight Windows desktop app for **UEFI dual-boot / multi-boot** machines. It lets you switch between **Windows and Linux (Ubuntu)** without waiting at the boot-manager / GRUB menu — pick a system in the app and reboot straight into it.

It works by reading the **UEFI firmware boot entries** (`bcdedit /enum firmware`) and switching between them via the native Windows `bcdedit` — no third-party boot manager required.

## Table of Contents

- [Features](#features)
- [Requirements](#requirements)
- [Install & Usage](#install--usage)
- [How It Works](#how-it-works)
- [Development](#development)
- [License](#license)

## Features

- 🚀 **One-click switch** — select a target OS and reboot straight into it (no boot menu).
- 🔁 **One-shot mode** — boot the target OS **once** (next boot), then automatically return to the previous default.
- 📌 **Set-as-default mode** — make the target OS the persistent firmware default (e.g. restore the boot menu / GRUB).
- 🔎 **Auto-detection** — enumerates all firmware boot entries (Windows Boot Manager, Ubuntu, …) and marks **current** / **default** systems.
- 🖥️ **Win+R launch** — registers a `bootswitch` Run command so you can open the app instantly.
- 🎨 **Clean & resizable UI** — system-agnostic icons, current/default badges, resizable window.
- 🛡️ **Native & safe** — based on Windows' `bcdedit`, no third-party bootloader changes.

## Requirements

- Windows 10 / Windows 11 (**UEFI** boot).
- **Administrator** privileges (required to modify boot configuration).
- A UEFI **dual-boot / multi-boot** setup (Windows + Linux, or multiple Windows).

## Install & Usage

1. Download the portable executable from the **Releases**.
2. **Run as administrator** (right-click → *Run as administrator*). This also registers the `bootswitch` Win+R command.
3. Press **Win+R**, type `bootswitch`, press Enter to open the app.
4. The app lists all bootable systems:
   - Click a system to select it.
   - Choose a mode: **One-shot (next boot)** or **Set as default**.
   - Click **Restart now** and confirm.

## How It Works

The app uses Windows' native boot configuration:

| Action | Command |
|--------|---------|
| List firmware entries | `bcdedit /enum firmware` |
| One-shot switch (next boot) | `bcdedit /set {fwbootmgr} bootsequence {GUID}` |
| Set as default | `bcdedit /set {fwbootmgr} displayorder {GUID} /addfirst` |
| Reboot | `shutdown /r /t 0` |

- `{fwbootmgr}` is the UEFI **firmware boot manager**; `bootsequence` is the one-time boot sequence (the *BootNext* variable). After the next boot it is cleared automatically, so the system returns to the normal default.
- The app also recognizes a Linux/GRUB entry (e.g. path `\EFI\ubuntu\shimx64.efi`) and labels duplicate entries (e.g. `ubuntu (grub)`) so you can tell them apart.

## Development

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

## License

[MIT](LICENSE)
