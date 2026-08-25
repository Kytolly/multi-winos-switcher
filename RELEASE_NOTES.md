# BootSwitch v2.3.1

> Dual-boot system switcher for **Windows + Linux (Ubuntu)** on UEFI machines.

## What's New

- One-click switch between **Windows** and **Linux (Ubuntu)** on a UEFI dual/multi-boot machine.
- Two switching modes:
  - **One-shot (next boot)** — `bcdedit /set {fwbootmgr} bootsequence {GUID}`
  - **Set as default** — `bcdedit /set {fwbootmgr} displayorder {GUID} /addfirst`
- Auto-detects firmware boot entries, marks **current / default**, and labels duplicate ones (e.g. `ubuntu (grub)`).
- Registers a `bootswitch` **Win+R** command so you can open the app instantly.
- Resizable window; clean system icons and current/default badges.
- Based on native Windows `bcdedit` — no third-party bootloader.

## Downloads

- `BootSwitch-2.3.1-Portable.exe` — portable; **run as administrator**.

## Requirements

- Windows 10 / 11 (**UEFI**), administrator rights, dual/multi-boot setup.

## Docs

- See [README.md](README.md) for usage and Ubuntu setup.

**License:** MIT
