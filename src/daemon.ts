import * as net from 'net';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinuxBootManager } from './linuxBootManager';
import { BootEntry } from './types';
import {
  connectJsonLines,
  createJsonLinesServer,
  daemonSocketCandidates,
  DaemonEvent,
  DaemonRequest,
  DaemonResponse,
  JsonLineConnection,
} from './protocol';

export const DAEMON_VERSION = '1.1.0-dev';

/** 默认守护进程套接字路径 */
export function defaultDaemonSocketPath(): string {
  if (process.env.BOOTSWITCH_SOCK) return process.env.BOOTSWITCH_SOCK;
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    return '/run/bootswitch.sock';
  }
  return path.join(os.tmpdir(), 'bootswitch-' + (typeof process.getuid === 'function' ? process.getuid() : 'user') + '.sock');
}

/**
 * 将用户输入解析为具体的启动项：
 * - 纯数字 "2"  -> 1-based 列表序号
 * - 精确匹配 identifier
 * - 精确匹配标题
 * - 唯一的不区分大小写子串匹配
 */
export function resolveTarget(entries: BootEntry[], target: string): BootEntry {
  const t = String(target).trim();
  if (!t) throw new Error('未指定目标系统');

  // 1-based 序号
  if (/^\d+$/.test(t)) {
    const idx = Number(t) - 1;
    if (idx >= 0 && idx < entries.length) return entries[idx];
    throw new Error('序号越界: ' + t + '（共 ' + entries.length + ' 项）');
  }

  const exactId = entries.find(e => e.identifier === t);
  if (exactId) return exactId;
  const exactTitle = entries.find(e => e.description === t);
  if (exactTitle) return exactTitle;

  const lower = t.toLowerCase();
  const fuzzy = entries.filter(e => e.description.toLowerCase().includes(lower) || e.identifier.toLowerCase().includes(lower));
  if (fuzzy.length === 1) return fuzzy[0];
  if (fuzzy.length > 1) {
    throw new Error('目标不明确，匹配到多个条目: ' + fuzzy.map(e => e.description).join('、'));
  }
  throw new Error('未找到匹配的启动项: ' + t);
}

export class DaemonServer {
  private server: net.Server | null = null;
  private conns: JsonLineConnection[] = [];
  private pendingReboot: NodeJS.Timeout | null = null;

  constructor(public sockPath: string) {}

  async start(): Promise<void> {
    this.server = await createJsonLinesServer(this.sockPath, (conn, raw) => {
      // 每个连接只注册一次（避免广播重复）
      if (!this.conns.includes(conn)) {
        this.conns.push(conn);
      }
      this.handleRequest(conn, raw as unknown as DaemonRequest).catch(err => {
        conn.send({ id: -1, ok: false, error: String((err as Error).message || err) } satisfies DaemonResponse);
      });
    });
  }

  broadcast(ev: DaemonEvent): void {
    for (const conn of this.conns) conn.send(ev);
  }

  async stop(): Promise<void> {
    if (this.pendingReboot) {
      clearTimeout(this.pendingReboot);
      this.pendingReboot = null;
    }
    for (const conn of this.conns) conn.close();
    this.conns = [];
    if (this.server) {
      const server = this.server;
      this.server = null;
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    try {
      await fs.promises.unlink(this.sockPath);
    } catch {
      /* ignore */
    }
  }

  private respond(conn: JsonLineConnection, id: number, result: Record<string, unknown>): void {
    conn.send({ id, ok: true, result } satisfies DaemonResponse);
  }

  private fail(conn: JsonLineConnection, id: number, error: string): void {
    conn.send({ id, ok: false, error } satisfies DaemonResponse);
  }

  private async handleRequest(conn: JsonLineConnection, req: DaemonRequest): Promise<void> {
    const { id, method, params = {} } = req;
    if (!method) {
      this.fail(conn, id, '缺少 method');
      return;
    }
    try {
      switch (method) {
        case 'ping': {
          this.respond(conn, id, { version: DAEMON_VERSION, uptimeSec: Math.round(process.uptime()) });
          break;
        }
        case 'list': {
          const entries = await LinuxBootManager.getBootEntries();
          const currentDefault = await LinuxBootManager.getCurrentDefault();
          const nextEntry = await LinuxBootManager.getNextEntry();
          const osInfo = await LinuxBootManager.getOsInfo();
          const bootloader = await LinuxBootManager.detectBootloader();
          this.respond(conn, id, { entries, currentDefault, nextEntry, osInfo, bootloader });
          break;
        }
        case 'status': {
          const bootloader = await LinuxBootManager.detectBootloader();
          const currentDefault = await LinuxBootManager.getCurrentDefault();
          const nextEntry = await LinuxBootManager.getNextEntry();
          const osInfo = await LinuxBootManager.getOsInfo();
          let entryCount = 0;
          let entryError: string | null = null;
          try {
            entryCount = (await LinuxBootManager.getBootEntries()).length;
          } catch (e) {
            entryError = String((e as Error).message || e);
          }
          this.respond(conn, id, {
            version: DAEMON_VERSION,
            bootloader,
            currentDefault,
            nextEntry,
            osInfo,
            entryCount,
            entryError,
            pid: process.pid,
          });
          break;
        }
        case 'switch': {
          const target = String(params.target || '');
          const reboot = !!params.reboot;
          const entries = await LinuxBootManager.getBootEntries();
          const resolved = resolveTarget(entries, target);
          const result = await LinuxBootManager.switchToSystem(resolved.identifier, { reboot });
          this.broadcast({
            event: 'switch',
            data: { identifier: resolved.identifier, title: resolved.description, reboot, message: result.message },
          });
          this.respond(conn, id, { ...result, identifier: resolved.identifier, title: resolved.description });
          break;
        }
        case 'set-default': {
          const target = String(params.target || '');
          const entries = await LinuxBootManager.getBootEntries();
          const resolved = resolveTarget(entries, target);
          const message = await LinuxBootManager.setDefault(resolved.identifier);
          this.broadcast({ event: 'set-default', data: { identifier: resolved.identifier, title: resolved.description } });
          this.respond(conn, id, { message });
          break;
        }
        case 'clear-next': {
          const message = await LinuxBootManager.clearNext();
          this.broadcast({ event: 'clear-next', data: { message } });
          this.respond(conn, id, { message });
          break;
        }
        case 'reboot': {
          if (this.pendingReboot) clearTimeout(this.pendingReboot);
          this.pendingReboot = setTimeout(() => {
            LinuxBootManager.rebootNow().catch(() => {
              /* 重启失败：忽略 */
            });
          }, 3000);
          this.respond(conn, id, { message: '系统将在 3 秒后重启（立即执行: systemctl reboot -i）' });
          break;
        }
        default: {
          this.fail(conn, id, '未知方法: ' + method);
        }
      }
    } catch (e) {
      this.fail(conn, id, String((e as Error).message || e));
    }
  }
}

export async function runDaemon(opts: { socket?: string } = {}): Promise<void> {
  const sockPath = opts.socket || defaultDaemonSocketPath();
  const server = new DaemonServer(sockPath);
  await server.start();
  console.log('[daemon] bootswitch 守护进程已启动: ' + sockPath);
  console.log('[daemon] 版本: ' + DAEMON_VERSION + '，pid: ' + process.pid);

  const shutdown = async () => {
    console.log('[daemon] 正在关闭…');
    await server.stop();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

/** 简单的 RPC 客户端（用于 CLI 单次命令） */
export class DaemonClient {
  private conn: JsonLineConnection | null = null;
  private pending = new Map<number, { resolve: (r: DaemonResponse) => void; timer: NodeJS.Timeout }>();
  private nextId = 1;

  constructor(public sockPath: string) {}

  async connect(timeoutMs = 1500): Promise<void> {
    this.conn = await connectJsonLines(
      this.sockPath,
      msg => this.onMessage(msg as unknown as DaemonResponse),
      timeoutMs
    );
  }

  private onMessage(msg: DaemonResponse): void {
    if (!msg || typeof msg.id !== 'number') return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    p.resolve(msg);
  }

  request(method: string, params?: Record<string, unknown>, timeoutMs = 10000): Promise<DaemonResponse> {
    return new Promise<DaemonResponse>((resolve, reject) => {
      if (!this.conn) {
        reject(new Error('未连接'));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('RPC 超时: ' + method));
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.conn.send({ id, method, params } satisfies DaemonRequest);
    });
  }

  close(): void {
    this.conn?.close();
    this.conn = null;
  }
}

/**
 * 尝试连接守护进程；成功返回 client，失败返回 null（不抛错）。
 */
export async function tryConnectDaemon(): Promise<DaemonClient | null> {
  for (const sockPath of daemonSocketCandidates()) {
    const client = new DaemonClient(sockPath);
    try {
      await client.connect(1200);
      // 验证是 bootswitch 守护进程
      const pong = await client.request('ping', undefined, 2000);
      if (pong.ok) return client;
      client.close();
    } catch {
      client.close();
    }
  }
  return null;
}
