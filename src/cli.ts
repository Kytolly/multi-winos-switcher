#!/usr/bin/env node
import * as path from 'path';
import * as os from 'os';
import { spawn, ChildProcess } from 'child_process';
import { promises as fs, statSync, existsSync } from 'fs';
import { createRequire } from 'module';
import { LinuxBootManager } from './linuxBootManager';
import { BootEntry } from './types';
import { GuiSessionServer } from './guiSession';
import { TerminalUI } from './terminalUI';
import { resolveTarget, tryConnectDaemon, runDaemon } from './daemon';
import { CliToGuiMessage, GuiToCliMessage } from './protocol';

const require2 = createRequire(__filename);
const APP_VERSION = '1.1.0-dev';
const projectRoot = path.resolve(__dirname, '..');

function isRoot(): boolean {
  return typeof process.getuid === 'function' ? process.getuid() === 0 : false;
}

function requireRoot(context: string): void {
  if (process.env.BOOTSWITCH_ALLOW_NON_ROOT === '1') return;
  if (process.platform !== 'linux') {
    throw new Error('bootswitch 命令行仅支持 Linux（Windows 请直接运行 Multi-WinOS Switcher.exe）');
  }
  if (!isRoot()) {
    throw new Error(context + ' 需要 root 权限，请使用: sudo bootswitch');
  }
}

function electronBinaryPath(): string | null {
  try {
    const p = require2('electron');
    if (typeof p === 'string' && p && existsSync(p)) return p;
  } catch {
    /* 未安装 electron */
  }
  const candidates = [
    process.env.ELECTRON_BIN,
    path.join(projectRoot, 'node_modules/electron/dist/electron'),
    '/usr/local/lib/bootswitch/node_modules/electron/dist/electron',
    '/usr/lib/electron/electron',
    '/usr/bin/electron',
    '/opt/electron/electron',
  ];
  for (const c of candidates) {
    if (c) {
      try {
        if (statSync(c).isFile()) return c;
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

function canUseGui(): boolean {
  if (process.env.BOOTSWITCH_FORCE_HEADLESS === '1') return false;
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  return electronBinaryPath() !== null;
}

function entryView(entry: BootEntry): string {
  const badges: string[] = [];
  if (entry.isCurrent) badges.push('当前系统');
  if (entry.isDefault) badges.push('默认');
  if (entry.isNext) badges.push('下次启动');
  return '  ' + entry.description + (badges.length ? '   [' + badges.join('] [') + ']' : '');
}

function printEntries(entries: BootEntry[], opts: { json?: boolean } = {}): void {
  if (opts.json) {
    process.stdout.write(JSON.stringify({ entries }, null, 2) + '\n');
    return;
  }
  console.log('共 ' + entries.length + ' 个可用的启动项：');
  entries.forEach((entry, i) => console.log(' ' + (i + 1) + '.' + entryView(entry)));
}

async function loadForCli(): Promise<{ entries: BootEntry[]; currentDefault: string; nextEntry: string | null; osName: string; bootloader: string }> {
  const bootloader = await LinuxBootManager.detectBootloader();
  const entries = await LinuxBootManager.getBootEntries();
  const currentDefault = await LinuxBootManager.getCurrentDefault();
  const nextEntry = await LinuxBootManager.getNextEntry();
  const osInfo = await LinuxBootManager.getOsInfo();
  return { entries, currentDefault, nextEntry, osName: osInfo.name, bootloader };
}

/* ================= 单次命令 ================= */

async function cmdList(args: string[]): Promise<number> {
  requireRoot('列出启动项');
  const json = args.includes('--json');
  const daemon = await tryConnectDaemon();
  if (daemon) {
    try {
      const res = await daemon.request('list');
      if (res.ok && res.result) {
        if (json) {
          process.stdout.write(JSON.stringify(res.result, null, 2) + '\n');
        } else {
          const entries = (res.result.entries as BootEntry[]) || [];
          printEntries(entries);
          const os = res.result.osInfo as { name?: string } | undefined;
          console.log('当前系统: ' + (os?.name || '未知') + '    下次启动: ' + ((res.result.nextEntry as string) || '（未设置）'));
        }
        daemon.close();
        return 0;
      }
      daemon.close();
      throw new Error(res.error || '守护进程返回错误');
    } catch (e) {
      daemon.close();
      throw e;
    }
  }
  const data = await loadForCli();
  if (json) {
    process.stdout.write(JSON.stringify({ entries: data.entries, currentDefault: data.currentDefault, nextEntry: data.nextEntry, osInfo: { name: data.osName } }, null, 2) + '\n');
  } else {
    printEntries(data.entries);
    console.log('当前系统: ' + data.osName + '    下次启动: ' + (data.nextEntry || '（未设置）'));
  }
  return 0;
}

async function cmdStatus(args: string[]): Promise<number> {
  const json = args.includes('--json');
  const daemon = await tryConnectDaemon();
  const info: Record<string, unknown> = {
    version: APP_VERSION,
    root: isRoot(),
    daemonSocket: null,
    daemon: false,
  };
  if (daemon) {
    try {
      const res = await daemon.request('status');
      if (res.ok && res.result) {
        info.daemon = true;
        info.daemonSocket = daemon.sockPath;
        Object.assign(info, res.result);
      }
      daemon.close();
    } catch {
      daemon.close();
    }
  }
  if (!info.daemon) {
    try {
      const data = await loadForCli();
      Object.assign(info, {
        bootloader: data.bootloader,
        currentDefault: data.currentDefault,
        nextEntry: data.nextEntry,
        osInfo: { name: data.osName },
        entryCount: data.entries.length,
        pid: process.pid,
      });
    } catch (e) {
      info.error = String((e as Error).message || e);
    }
  }
  if (json) {
    process.stdout.write(JSON.stringify(info, null, 2) + '\n');
    return 0;
  }
  console.log('bootswitch 版本: ' + info.version);
  console.log('运行权限: ' + (info.root ? 'root' : '非 root'));
  console.log('守护进程: ' + (info.daemon ? '运行中（' + info.daemonSocket + '）' : '未运行（单次命令将直接执行）'));
  console.log('启动管理器: ' + (info.bootloader || '未知'));
  if (info.entryCount !== undefined) console.log('启动项数量: ' + info.entryCount);
  if (info.currentDefault) console.log('默认启动项: ' + info.currentDefault);
  console.log('下次启动: ' + (info.nextEntry || '（未设置）'));
  const osi = info.osInfo as { name?: string } | undefined;
  if (osi && osi.name) console.log('当前系统: ' + osi.name);
  if (info.error) console.log('错误: ' + info.error);
  return 0;
}

async function cmdNext(): Promise<number> {
  requireRoot('查看下次启动');
  const daemon = await tryConnectDaemon();
  if (daemon) {
    try {
      const res = await daemon.request('status');
      daemon.close();
      if (res.ok && res.result) {
        console.log('下次启动: ' + (res.result.nextEntry || '（未设置）'));
        console.log('默认启动项: ' + (res.result.currentDefault || '（未设置）'));
        return 0;
      }
      throw new Error(res.error || '未知错误');
    } catch (e) {
      daemon.close();
      throw e;
    }
  }
  const env = await LinuxBootManager.readGrubEnv();
  console.log('下次启动(next_entry): ' + (env.nextEntry || '（未设置）'));
  console.log('默认启动项(saved_entry): ' + (env.savedEntry || '（未设置）'));
  return 0;
}

async function cmdSwitch(args: string[]): Promise<number> {
  requireRoot('切换系统');
  const targetArg = args.find(a => !a.startsWith('-')) || '';
  if (!targetArg) {
    console.error('用法: bootswitch switch <序号|标题|id> [--reboot]');
    return 2;
  }
  const reboot = args.includes('--reboot') || args.includes('-r');
  const daemon = await tryConnectDaemon();
  if (daemon) {
    try {
      const res = await daemon.request('switch', { target: targetArg, reboot });
      daemon.close();
      if (!res.ok) throw new Error(res.error || '切换失败');
      const r = res.result || {};
      console.log((r.message as string) || '已切换');
      return 0;
    } catch (e) {
      daemon.close();
      throw e;
    }
  }
  const data = await loadForCli();
  const resolved = resolveTarget(data.entries, targetArg);
  const result = await LinuxBootManager.switchToSystem(resolved.identifier, { reboot });
  console.log(result.message);
  return 0;
}

async function cmdSetDefault(args: string[]): Promise<number> {
  requireRoot('设置默认启动项');
  const targetArg = args.find(a => !a.startsWith('-')) || '';
  if (!targetArg) {
    console.error('用法: bootswitch set-default <序号|标题|id>');
    return 2;
  }
  const daemon = await tryConnectDaemon();
  if (daemon) {
    try {
      const res = await daemon.request('set-default', { target: targetArg });
      daemon.close();
      if (!res.ok) throw new Error(res.error || '设置失败');
      console.log((res.result && res.result.message) || '已设置');
      return 0;
    } catch (e) {
      daemon.close();
      throw e;
    }
  }
  const data = await loadForCli();
  const resolved = resolveTarget(data.entries, targetArg);
  console.log(await LinuxBootManager.setDefault(resolved.identifier));
  return 0;
}

async function cmdClearNext(): Promise<number> {
  requireRoot('清除下次启动');
  const daemon = await tryConnectDaemon();
  if (daemon) {
    try {
      const res = await daemon.request('clear-next');
      daemon.close();
      if (!res.ok) throw new Error(res.error || '清除失败');
      console.log((res.result && res.result.message) || '已清除');
      return 0;
    } catch (e) {
      daemon.close();
      throw e;
    }
  }
  console.log(await LinuxBootManager.clearNext());
  return 0;
}

async function cmdReboot(): Promise<number> {
  requireRoot('立即重启');
  const daemon = await tryConnectDaemon();
  if (daemon) {
    try {
      const res = await daemon.request('reboot');
      daemon.close();
      if (!res.ok) throw new Error(res.error || '重启失败');
      console.log((res.result && res.result.message) || '系统将在 3 秒后重启');
      return 0;
    } catch (e) {
      daemon.close();
      throw e;
    }
  }
  console.log('系统将在 3 秒后重启（Ctrl+C 取消）…');
  await new Promise<void>(resolve => setTimeout(resolve, 3000));
  await LinuxBootManager.rebootNow();
  return 0;
}

/* ================= 服务安装/卸载 ================= */

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  const names = await fs.readdir(src);
  for (const name of names) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const st = await fs.stat(s);
    if (st.isDirectory()) {
      await copyDir(s, d);
    } else {
      await fs.copyFile(s, d);
    }
  }
}

async function cmdServiceInstall(args: string[]): Promise<number> {
  requireRoot('安装服务');
  const enable = args.includes('--enable');
  const src = projectRoot;
  const dest = '/usr/local/lib/bootswitch';

  for (const sub of ['dist', 'renderer', 'assets', 'build']) {
    if (!existsSync(path.join(src, sub))) {
      console.error('缺少 ' + sub + '/ 目录，请先在项目根目录运行: npm run build');
      return 1;
    }
  }

  console.log('复制应用文件到 ' + dest + ' …');
  await fs.mkdir(dest, { recursive: true });
  await copyDir(path.join(src, 'dist'), path.join(dest, 'dist'));
  await copyDir(path.join(src, 'renderer'), path.join(dest, 'renderer'));
  await copyDir(path.join(src, 'assets'), path.join(dest, 'assets'));
  await copyDir(path.join(src, 'build'), path.join(dest, 'build'));
  await fs.copyFile(path.join(src, 'package.json'), path.join(dest, 'package.json'));

  // Electron 运行时（GUI 需要）
  if (existsSync(path.join(src, 'node_modules/electron'))) {
    console.log('复制 Electron 运行时（约数百 MB，仅 GUI 模式需要）…');
    await copyDir(path.join(src, 'node_modules/electron'), path.join(dest, 'node_modules/electron'));
  } else {
    console.log('警告: 未找到 node_modules/electron，GUI 模式将不可用（可通过 ELECTRON_BIN 指定）');
  }

  console.log('安装命令 /usr/local/bin/bootswitch …');
  const wrapperSrc = path.join(dest, 'build/bootswitch');
  await fs.copyFile(wrapperSrc, '/usr/local/bin/bootswitch');
  await fs.chmod('/usr/local/bin/bootswitch', 0o755);

  console.log('安装 systemd 服务 bootswitch.service …');
  await fs.copyFile(path.join(dest, 'build/bootswitch.service'), '/etc/systemd/system/bootswitch.service');
  const { execFileSync } = await import('child_process');
  execFileSync('systemctl', ['daemon-reload']);

  if (enable) {
    execFileSync('systemctl', ['enable', '--now', 'bootswitch']);
    console.log('服务已启用并启动。');
  } else {
    console.log('服务已安装但未启用。如需启用: sudo bootswitch service-install --enable');
  }

  console.log('');
  console.log('安装完成。使用方法:');
  console.log('  sudo bootswitch               # 图形界面（无显示时自动进入终端模式）');
  console.log('  bootswitch list               # 列出启动项（守护进程运行时可免 sudo）');
  console.log('  bootswitch switch 2           # 切换下次启动');
  console.log('  sudo bootswitch daemon        # 手动前台运行守护进程');
  return 0;
}

async function cmdServiceUninstall(): Promise<number> {
  requireRoot('卸载服务');
  const { execFileSync } = await import('child_process');
  for (const cmd of [['systemctl', 'disable', '--now', 'bootswitch'], ['systemctl', 'daemon-reload']]) {
    try {
      execFileSync(cmd[0], cmd.slice(1), { stdio: 'ignore' });
    } catch {
      /* 服务可能未安装 */
    }
  }
  for (const f of ['/etc/systemd/system/bootswitch.service', '/usr/local/bin/bootswitch']) {
    try {
      await fs.unlink(f);
    } catch {
      /* ignore */
    }
  }
  try {
    await fs.rm('/usr/local/lib/bootswitch', { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  console.log('bootswitch 服务、命令与 /usr/local/lib/bootswitch 已移除。');
  return 0;
}

/* ================= 交互模式 ================= */

function spawnElectron(sockPath: string): ChildProcess {
  const bin = electronBinaryPath();
  if (!bin) throw new Error('未找到 Electron 可执行文件');
  const args = [projectRoot, '--no-sandbox'];
  // root 下追加兜底参数（GPU 禁用主要由 main.ts 处理，这里双保险）
  if (isRoot()) {
    args.push('--disable-dev-shm-usage');
  }
  // 用户可追加额外 Chromium/Electron 参数，例如:
  //   sudo BOOTSWITCH_ELECTRON_ARGS="--in-process-gpu" bootswitch
  //   sudo BOOTSWITCH_ELECTRON_ARGS="--ozone-platform=x11" bootswitch
  const extra = (process.env.BOOTSWITCH_ELECTRON_ARGS || '').trim();
  if (extra) {
    args.push(...extra.split(/\s+/).filter(Boolean));
  }
  return spawn(bin, args, {
    env: {
      ...process.env,
      BOOTSWITCH_SESSION_SOCK: sockPath,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    },
    stdio: 'inherit',
  });
}

function handleGuiMessage(msg: GuiToCliMessage, ui: TerminalUI, entries: BootEntry[]): void {
  switch (msg.type) {
    case 'gui:hello':
      ui.log('[界面] 图形界面已连接 (pid ' + msg.pid + ')');
      break;
    case 'gui:entries':
      ui.log('[界面] 已加载 ' + msg.entries.length + ' 个启动项');
      break;
    case 'gui:selection': {
      const entry = entries[msg.index];
      ui.log('[界面] 点击选择: ' + (msg.index + 1) + ') ' + (entry ? entry.description : '未知'));
      ui.setSelection(msg.index, 'gui');
      break;
    }
    case 'gui:confirm-open': {
      const entry = entries[msg.index];
      ui.log('[界面] 打开确认对话框: ' + (entry ? entry.description : '未知'));
      break;
    }
    case 'gui:confirmed':
      ui.log('[界面] 确认切换: ' + msg.title + (msg.reboot ? '（设置并立即重启）' : '（仅设置下次启动）'));
      break;
    case 'gui:switch-done':
      if (msg.ok) {
        ui.log('[系统] ' + msg.message);
        ui.allowRebootNow = !msg.rebooted;
      } else {
        ui.log('[系统] 切换失败: ' + msg.message);
      }
      break;
    case 'gui:switch-error':
      ui.log('[系统] 切换失败: ' + msg.message);
      break;
    case 'gui:error':
      ui.log('[界面] 错误: ' + msg.message);
      break;
    case 'gui:closed':
      ui.log('[界面] 界面已关闭（终端会话继续，按 q 退出）');
      break;
    default:
      ui.log('[界面] 未知消息: ' + JSON.stringify(msg));
  }
}

async function runInteractive(opts: { headless: boolean; gui: boolean }): Promise<number> {
  requireRoot('交互式选择');

  const data = await loadForCli();
  const useGui = !opts.headless && (opts.gui || canUseGui());
  let guiActive = false;

  const ui = new TerminalUI({
    entries: data.entries,
    platform: 'linux',
    bootloader: data.bootloader,
    osName: data.osName,
    quitOnInputClose: !useGui,
  });

  let server: GuiSessionServer | null = null;
  let electronChild: ChildProcess | null = null;

  const doSwitchLocal = async (index: number, reboot: boolean): Promise<void> => {
    const entry = data.entries[index];
    if (!entry) return;
    try {
      const result = await LinuxBootManager.switchToSystem(entry.identifier, { reboot });
      ui.log('[系统] ' + result.message);
      ui.allowRebootNow = !result.rebooted;
      if (result.rebooted) {
        ui.log('[系统] 系统正在重启…');
        setTimeout(() => process.exit(0), 500);
      }
    } catch (e) {
      ui.log('[系统] 切换失败: ' + ((e as Error).message || e));
    }
  };

  if (useGui) {
    const sockPath = path.join(os.tmpdir(), 'bootswitch-' + process.pid + '.sock');
    server = new GuiSessionServer(sockPath);
    server.onMessage = msg => handleGuiMessage(msg, ui, data.entries);
    await server.start();

    try {
      electronChild = spawnElectron(sockPath);
      guiActive = true;
    } catch (e) {
      ui.log('[界面] 无法启动图形界面: ' + ((e as Error).message || e) + '（进入终端模式）');
      guiActive = false;
      ui.quitOnInputClose = true;
    }

    if (electronChild) {
      electronChild.on('exit', code => {
        if (server) {
          void server.stop().then(() => {
            server = null;
          });
        }
        ui.log('[界面] 图形界面进程已退出 (code ' + code + ')');
        guiActive = false;
        // 非交互（管道）会话：界面退出即结束会话
        if (!process.stdin.isTTY) {
          process.exit(0);
        }
      });
    }

    ui.onSelect = index => {
      if (guiActive && server) {
        server.broadcast({ type: 'cli:select', index } satisfies CliToGuiMessage);
      }
    };
    ui.onConfirm = async (index, reboot) => {
      if (guiActive && server) {
        server.broadcast({ type: 'cli:confirm', index, reboot } satisfies CliToGuiMessage);
        ui.log('[终端] 已请求切换: ' + (data.entries[index] ? data.entries[index].description : '未知'));
      } else {
        await doSwitchLocal(index, reboot);
      }
    };
    ui.onRebootNow = async () => {
      if (guiActive && server) {
        server.broadcast({ type: 'cli:confirm', index: ui.selectedIndex, reboot: true } satisfies CliToGuiMessage);
      } else {
        try {
          await LinuxBootManager.rebootNow();
        } catch (e) {
          ui.log('[系统] 重启失败: ' + ((e as Error).message || e));
        }
      }
    };
    ui.onQuit = () => {
      if (server) server.broadcast({ type: 'cli:close' } satisfies CliToGuiMessage);
      if (electronChild) electronChild.kill('SIGTERM');
      void server?.stop();
      process.exit(0);
    };

    process.on('SIGINT', () => {
      if (server) server.broadcast({ type: 'cli:close' } satisfies CliToGuiMessage);
      if (electronChild) electronChild.kill('SIGTERM');
      process.exit(130);
    });

    ui.log('[界面] 正在启动图形界面…');
    if (!guiActive) ui.log('[终端] 当前处于终端模式，输入数字选择、Enter 确认');
    await ui.start();
  } else {
    ui.log('[终端] 进入终端交互模式（需要图形界面请用: --gui）');
    ui.onConfirm = (index, reboot) => doSwitchLocal(index, reboot);
    ui.onRebootNow = async () => {
      try {
        await LinuxBootManager.rebootNow();
        ui.log('[系统] 系统正在重启…');
      } catch (e) {
        ui.log('[系统] 重启失败: ' + ((e as Error).message || e));
      }
    };
    ui.onQuit = () => process.exit(0);
    await ui.start();
  }

  return 0;
}

/* ================= 入口 ================= */

function printHelp(): void {
  const L: string[] = [];
  L.push('Multi-WinOS Switcher (bootswitch) v' + APP_VERSION);
  L.push('在 Ubuntu/Linux 上切换下次启动系统的工具。默认进入终端交互模式；');
  L.push('指定 --gui 弹出 Electron 图形界面（GUI 模式下终端与界面双向同步）。');
  L.push('');
  L.push('用法:');
  L.push('  bootswitch                    交互模式（默认终端选择）');
  L.push('  bootswitch --headless         强制终端模式（无界面）');
  L.push('  bootswitch --gui              强制图形界面模式');
  L.push('  bootswitch list [--json]      列出启动项');
  L.push('  bootswitch switch <序号|标题|id> [--reboot]   切换下次启动');
  L.push('  bootswitch set-default <序号|标题|id>         设置持久默认启动项');
  L.push('  bootswitch next               查看 next_entry / saved_entry');
  L.push('  bootswitch clear-next         取消已安排的“下次启动”');
  L.push('  bootswitch status [--json]    查看状态（守护进程、启动管理器等）');
  L.push('  bootswitch reboot             立即重启系统');
  L.push('  bootswitch daemon [--socket PATH]             前台运行守护进程（systemd 服务使用）');
  L.push('  bootswitch service-install [--enable]         安装命令 + systemd 服务');
  L.push('  bootswitch service-uninstall                  卸载');
  L.push('  bootswitch --help | --version');
  L.push('');
  L.push('通用选项:');
  L.push('  --dry-run        只打印将执行的命令，不真正执行（测试用）');
  L.push('  --allow-non-root 允许非 root 运行（测试用）');
  L.push('');
  L.push('交互模式按键:');
  L.push('  ↑/↓ 或数字键 选择 · Enter 确认 · r 立即重启 · q 退出 · h 帮助');
  L.push('--gui 模式下终端与界面双向同步：界面的点击/确认写入终端日志；终端的输入实时同步到界面。');
  console.log(L.join('\n'));
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);

  // 全局选项
  if (args.includes('--dry-run')) process.env.BOOTSWITCH_DRY_RUN = '1';
  if (args.includes('--allow-non-root')) process.env.BOOTSWITCH_ALLOW_NON_ROOT = '1';

  const cmd = args[0];
  const rest = args.slice(1);

  try {
    switch (cmd) {
      case undefined:
      case 'interactive':
        return runInteractive({ headless: true, gui: false });
      case '--headless':
        return runInteractive({ headless: true, gui: false });
      case '--gui':
        return runInteractive({ headless: false, gui: true });
      case 'list':
        return cmdList(rest);
      case 'status':
        return cmdStatus(rest);
      case 'next':
        return cmdNext();
      case 'switch':
        return cmdSwitch(rest);
      case 'set-default':
        return cmdSetDefault(rest);
      case 'clear-next':
        return cmdClearNext();
      case 'reboot':
        return cmdReboot();
      case 'daemon': {
        requireRoot('守护进程');
        const sockIdx = rest.indexOf('--socket');
        const sock = sockIdx >= 0 ? rest[sockIdx + 1] : undefined;
        await runDaemon({ socket: sock });
        return 0;
      }
      case 'service-install':
        return cmdServiceInstall(rest);
      case 'service-uninstall':
        return cmdServiceUninstall();
      case '--help':
      case '-h':
      case 'help':
        printHelp();
        return 0;
      case '--version':
      case '-V':
      case 'version':
        console.log(APP_VERSION);
        return 0;
      default:
        console.error('未知命令: ' + cmd + '（使用 bootswitch --help 查看帮助）');
        return 2;
    }
  } catch (e) {
    console.error('错误: ' + ((e as Error).message || e));
    return 1;
  }
}

main()
  .then(code => {
    if (code) process.exitCode = code;
  })
  .catch(err => {
    console.error('错误: ' + ((err as Error).message || err));
    process.exitCode = 1;
  });
