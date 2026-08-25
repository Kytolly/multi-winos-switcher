import * as net from 'net';
import * as fs from 'fs';
import { BootEntry } from './types';

/**
 * 统一的 JSON-Lines（每行一个 JSON 对象）Unix 域套接字协议。
 * 用于：
 *  1. 终端 CLI <-> Electron 界面（会话同步）
 *  2. bootswitch 守护进程 <-> 客户端（RPC）
 */

export interface JsonLineConnection {
  send(obj: unknown): void;
  close(): void;
}

export function attachJsonLines(socket: net.Socket, onMessage: (msg: Record<string, unknown>) => void): JsonLineConnection {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        onMessage(JSON.parse(line) as Record<string, unknown>);
      } catch {
        /* 忽略无法解析的行 */
      }
    }
  });
  return {
    send(obj) {
      try {
        socket.write(JSON.stringify(obj) + '\n');
      } catch {
        /* socket 已关闭 */
      }
    },
    close() {
      try {
        socket.end();
      } catch {
        /* ignore */
      }
    },
  };
}

export async function createJsonLinesServer(
  sockPath: string,
  onMessage: (conn: JsonLineConnection, msg: Record<string, unknown>) => void
): Promise<net.Server> {
  try {
    await fs.promises.unlink(sockPath);
  } catch {
    /* 不存在则忽略 */
  }
  const server = net.createServer(socket => {
    const conn = attachJsonLines(socket, msg => onMessage(conn, msg));
    socket.on('error', () => conn.close());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, () => {
      server.removeListener('error', reject);
      try {
        fs.chmodSync(sockPath, 0o666);
      } catch {
        /* ignore */
      }
      resolve();
    });
  });
  return server;
}

export async function connectJsonLines(
  sockPath: string,
  onMessage: (msg: Record<string, unknown>) => void,
  timeoutMs = 4000
): Promise<JsonLineConnection> {
  const socket = net.createConnection(sockPath);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('连接超时: ' + sockPath));
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return attachJsonLines(socket, onMessage);
}

/* ---------------- GUI 会话消息（CLI <-> Electron main） ---------------- */

export interface GuiHello { type: 'gui:hello'; pid: number; version: string }
export interface GuiEntries { type: 'gui:entries'; entries: BootEntry[]; currentDefault: string; nextEntry: string | null; platform: string; bootloader: string | null }
export interface GuiSelection { type: 'gui:selection'; index: number; source: 'gui' }
export interface GuiConfirmOpen { type: 'gui:confirm-open'; index: number; source: 'gui' }
export interface GuiConfirmed { type: 'gui:confirmed'; index: number; title: string; reboot: boolean; source: 'gui' }
export interface GuiSwitchDone { type: 'gui:switch-done'; ok: boolean; message: string; rebooted: boolean }
export interface GuiSwitchError { type: 'gui:switch-error'; message: string }
export interface GuiError { type: 'gui:error'; message: string }
export interface GuiClosed { type: 'gui:closed'; reason?: string }

export type GuiToCliMessage =
  | GuiHello
  | GuiEntries
  | GuiSelection
  | GuiConfirmOpen
  | GuiConfirmed
  | GuiSwitchDone
  | GuiSwitchError
  | GuiError
  | GuiClosed;

export interface CliSelect { type: 'cli:select'; index: number }
export interface CliConfirm { type: 'cli:confirm'; index: number; reboot: boolean }
export interface CliCancel { type: 'cli:cancel' }
export interface CliClose { type: 'cli:close' }
export interface CliSwitchResult { type: 'cli:switch-result'; ok: boolean; message: string; rebooted: boolean }

export type CliToGuiMessage = CliSelect | CliConfirm | CliCancel | CliClose | CliSwitchResult;

/* ---------------- 守护进程 RPC 消息 ---------------- */

export interface DaemonRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export interface DaemonResponse {
  id: number;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

export interface DaemonEvent {
  event: string;
  data?: Record<string, unknown>;
}

/* ---------------- 工具 ---------------- */

export function daemonSocketCandidates(): string[] {
  // 显式指定 BOOTSWITCH_SOCK 时只使用该套接字（测试隔离 / 自定义路径）。
  // 否则若回退到真实 /run/bootswitch.sock，测试里的 switch --reboot 会把重启
  // 命令发给正在运行的守护进程，导致整机意外重启/关机。
  const explicit = process.env.BOOTSWITCH_SOCK;
  if (explicit) return [explicit];
  const list: string[] = [];
  list.push('/run/bootswitch.sock');
  if (typeof process.getuid === 'function') {
    list.push('/tmp/bootswitch-' + process.getuid() + '.sock');
  }
  return [...new Set(list)];
}
