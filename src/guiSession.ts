import * as fs from 'fs';
import * as net from 'net';
import {
  connectJsonLines,
  createJsonLinesServer,
  JsonLineConnection,
} from './protocol';
import { CliToGuiMessage, GuiToCliMessage } from './protocol';

/**
 * GUI 会话：终端 CLI 作为服务端，Electron main 作为客户端。
 * 终端的选择/确认会推送给界面；界面的点击/确认会回传给终端日志。
 */
export class GuiSessionServer {
  private server: net.Server | null = null;
  private conns: JsonLineConnection[] = [];

  onMessage?: (msg: GuiToCliMessage) => void;
  onDisconnect?: () => void;

  constructor(public sockPath: string) {}

  async start(): Promise<void> {
    this.server = await createJsonLinesServer(this.sockPath, (conn, raw) => {
      // 每个连接只注册一次（避免广播重复）
      if (!this.conns.includes(conn)) {
        this.conns.push(conn);
      }
      const msg = raw as unknown as GuiToCliMessage;
      this.onMessage?.(msg);
    });
  }

  broadcast(msg: CliToGuiMessage): void {
    for (const conn of this.conns) conn.send(msg);
  }

  async stop(): Promise<void> {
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
}

export class GuiSessionClient {
  private conn: JsonLineConnection | null = null;

  onMessage?: (msg: CliToGuiMessage) => void;
  onDisconnect?: () => void;

  constructor(public sockPath: string) {}

  async connect(timeoutMs = 10000): Promise<void> {
    const conn = await connectJsonLines(
      this.sockPath,
      msg => this.onMessage?.(msg as unknown as CliToGuiMessage),
      timeoutMs
    );
    this.conn = conn;
  }

  send(msg: GuiToCliMessage): void {
    this.conn?.send(msg);
  }

  isConnected(): boolean {
    return this.conn !== null;
  }

  close(): void {
    this.conn?.close();
    this.conn = null;
  }
}
