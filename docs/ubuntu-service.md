# Ubuntu 安装与 systemd 服务部署

Multi-WinOS Switcher 的 Linux 部分（命令为 `bootswitch`）在 Ubuntu 上既可以作为单次命令使用，
也可以安装为**常驻 systemd 守护进程**，让 `list / switch / status` 等通过本地套接字访问。

本页说明 **源码构建 → 安装到系统 → 配置为 systemd 服务 → 验证 → 卸载** 的完整流程，以及常见问题排查。

> 本文对应仓库文件：`build/bootswitch`（命令包装脚本）、`build/bootswitch.service`（systemd 单元）、
> 安装逻辑 `src/cli.ts` 的 `cmdServiceInstall` / `cmdServiceUninstall`，以及守护进程 `src/daemon.ts`。

---

## 1. 系统要求

- **Ubuntu**（或其他使用 GRUB2 的发行版）。
- **grub2-common**：提供 `grub-reboot` / `grub-editenv` / `grub-set-default`。
- **Node.js**：构建（需要 npm / TypeScript）与运行 CLI 都需要；建议 Node 18+。
- **Electron**：仅图形界面（GUI）需要；可通过 `ELECTRON_BIN` 指定二进制，或者复制 node_modules 里的 Electron 运行时。
- **root 权限**：读取 `/boot/grub/grub.cfg`、写入 `/boot/grub/grubenv`、安装服务都需要 root。

```bash
# 基础依赖
sudo apt update && sudo apt install -y grub2-common

# Node.js（若尚未安装）
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

---

## 2. 从源码构建

```bash
cd multi-winos-switcher
npm install
npm run build          # tsc 编译 TypeScript 到 dist/
```

构建产物：`dist/`（CLI/守护进程/启动管理模块）、`renderer/`（GUI 页面）、`build/`（包装脚本、systemd 单元）。

---

## 3. 安装为 systemd 服务（推荐路径）

### 3.1 从仓库安装

在仓库根目录执行（用仓库自带的 `build/bootswitch` 包装脚本才能把**当前源码**复制到系统目录）：

```bash
sudo build/bootswitch service-install --enable
```

`service-install`（对应 `src/cli.ts` 的 `cmdServiceInstall`）会依次：

1. 复制 `dist/`、`renderer/`、`assets/`、`build/`、`package.json` 到 **`/usr/local/lib/bootswitch`**；
2. 若存在 `node_modules/electron`，一并复制 Electron 运行时（否则 GUI 不可用，可用 `ELECTRON_BIN` 指定）；
3. 安装命令包装脚本到 **`/usr/local/bin/bootswitch`**（`chmod 755`）；
4. 安装 systemd 单元到 **`/etc/systemd/system/bootswitch.service`**；
5. 执行 `systemctl daemon-reload`；
6. `--enable` 时执行 `systemctl enable --now bootswitch`（开机自启并立即启动）。

### 3.2 已安装后的重新部署

修改源码并重新 `npm run build` 后，用系统命令重新同步（此时 `/usr/local/bin/bootswitch` 已存在，指向 `/usr/local/lib/bootswitch`）：

```bash
sudo bootswitch service-install --enable
```

---

## 4. systemd 服务单元说明

`build/bootswitch.service` 关键字段：

```ini
[Unit]
Description=Multi-WinOS Switcher daemon (bootswitch)
After=local-fs.target

[Service]
Type=simple
ExecStart=/usr/local/bin/bootswitch daemon
Restart=on-failure
RestartSec=3
TimeoutStopSec=10
User=root
NoNewPrivileges=false

[Install]
WantedBy=multi-user.target
```

- 以 **root** 运行守护进程，通过 `/run/bootswitch.sock` 提供服务（`src/daemon.ts` 的 `DaemonServer`）。
- 守护进程加载后，客户端命令通过 RPC 访问它，无需自行读取 GRUB 配置。
- `Restart=on-failure`：异常退出后自动重启。

---

## 5. 验证服务与功能

```bash
# 1) 服务运行状态
systemctl status bootswitch

# 2) 应用状态（无需 sudo，读操作走守护进程）
bootswitch status

# 3) 查看启动项（当前实现需 sudo，见下方“已知限制”）
sudo bootswitch list

# 4) 切换下次启动（仅设置，不重启）
sudo bootswitch switch 2

# 5) 设置并立即重启
sudo bootswitch switch 2 --reboot
```

预期 `bootswitch status` 输出：

```
bootswitch 版本: 1.1.0-dev
运行权限: 非 root
守护进程: 运行中（/run/bootswitch.sock）
启动管理器: grub
启动项数量: 9
下次启动: （未设置）
当前系统: Ubuntu 24.04.4 LTS
```

---

## 6. 手动安装（可选，便于理解）

若不想用 `service-install`，可手动执行等价步骤：

```bash
sudo mkdir -p /usr/local/lib/bootswitch
sudo cp -r dist renderer assets build package.json /usr/local/lib/bootswitch/
sudo cp /usr/local/lib/bootswitch/build/bootswitch /usr/local/bin/bootswitch
sudo chmod 755 /usr/local/bin/bootswitch
sudo cp /usr/local/lib/bootswitch/build/bootswitch.service /etc/systemd/system/bootswitch.service
sudo systemctl daemon-reload
sudo systemctl enable --now bootswitch
```

> 环境变量：`BOOTSWITCH_DIR` 可指定应用目录；`ELECTRON_BIN` 可指定 Electron 二进制；
> `BOOTSWITCH_SOCK` 可覆盖守护进程套接字路径；`BOOTSWITCH_GRUB_CFG` / `BOOTSWITCH_GRUBENV` 可指定 GRUB 配置与 grubenv。

---

## 7. 卸载

```bash
sudo bootswitch service-uninstall
```

`service-uninstall`（`src/cli.ts` 的 `cmdServiceUninstall`）会：

1. `systemctl disable --now bootswitch`（若存在）；
2. `systemctl daemon-reload`；
3. 删除 `/etc/systemd/system/bootswitch.service`、`/usr/local/bin/bootswitch`；
4. 递归删除 `/usr/local/lib/bootswitch`。

---

## 8. 已知限制（当前实现）

- **`list / switch / set-default / next / clear-next / reboot` 目前仍需要 `sudo`**：
  这些命令在连接守护进程**之前**先执行 root 检查（`src/cli.ts` 各命令开头的 `requireRoot`），
  与 README 中“守护进程运行后可免 sudo”的表述有出入。`status` 没有该检查，可免 sudo。
  （这是一个待修复项：应先尝试连接守护进程，命中后再跳过 `requireRoot`。）

- **测试/隔离时的守护进程回退**：显式设置 `BOOTSWITCH_SOCK`（测试隔离）时只使用该套接字，
  避免回退到真实守护进程从而误触发整机重启（见 `src/protocol.ts` 的 `daemonSocketCandidates`）。

---

## 9. 常见问题排查

| 问题 | 处理 |
|------|------|
| 黑屏 / 渲染异常 | root 下已禁用 GPU 硬件加速（软件渲染）。仍黑屏按序尝试：`sudo BOOTSWITCH_FORCE_SWIFTSHADER=1 bootswitch` → `sudo BOOTSWITCH_ELECTRON_ARGS="--in-process-gpu" bootswitch` |
| 找不到 Node | 包装脚本自动查找；或设置 `BOOTSWITCH_DIR` 指定应用目录 |
| GUI 起不来 | 确认 `DISPLAY` / `WAYLAND_DISPLAY` 已保留、`ELECTRON_BIN` 正确；Wayland 下可 `ELECTRON_OZONE_PLATFORM_HINT=x11` |
| 服务未运行 | `systemctl status bootswitch`、`journalctl -u bootswitch -n 50` |
| socket 权限 | `/run/bootswitch.sock` 为 `0666`，允许本地用户连接；若报连接失败检查套接字是否存在 |
| 找不到 GRUB 配置 | 确认 `/boot/grub/grub.cfg` 存在于系统；或设置 `BOOTSWITCH_GRUB_CFG` |
| 切换后仍进原系统 | `grub-reboot` 只对下一次启动生效；确认已 `systemctl reboot`，且 `next_entry` 已写入 |

---

## 10. 相关源码

- `build/bootswitch`：命令包装（保留 GUI 会话环境、定位应用目录、查找 node）。
- `build/bootswitch.service`：systemd 单元。
- `src/linuxBootManager.ts`：Linux 启动管理（GRUB2 / systemd-boot）。
- `src/daemon.ts`：守护进程（`DaemonServer` / `DaemonClient` / `resolveTarget`）。
- `src/cli.ts`：CLI 入口与各子命令（含 `service-install` / `service-uninstall`）。
- `src/protocol.ts`：JsonLines 套接字协议与 `daemonSocketCandidates`。
