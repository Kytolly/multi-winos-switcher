import * as readline from 'readline';
import { BootEntry } from './types';

export interface TerminalUIOptions {
  entries: BootEntry[];
  platform: string;
  bootloader?: string | null;
  osName?: string;
  /** 选择变化时回调（source: 'terminal' | 'gui'） */
  onSelect?: (index: number, source: string) => void;
  /** 确认切换（reboot 表示是否设置后立即重启） */
  onConfirm?: (index: number, reboot: boolean) => Promise<void> | void;
  /** 立即重启 */
  onRebootNow?: () => Promise<void> | void;
  /** 退出 */
  onQuit?: () => void;
  /** 打印日志行（也可由外部调用向终端写入同步日志） */
  onLog?: (line: string) => void;
  /** 管道输入结束后是否自动退出（GUI 模式下置 false，等待界面会话结束） */
  quitOnInputClose?: boolean;
}

type UIMode = 'list' | 'confirm-switch' | 'confirm-reboot';

const MAX_LOG_LINES = 10;

function pad(s: string, n: number): string {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function markers(entry: BootEntry): string {
  const m: string[] = [];
  if (entry.isCurrent) m.push('当前系统');
  if (entry.isDefault) m.push('默认');
  if (entry.isNext) m.push('下次启动');
  return m.length ? ' [' + m.join('] [') + ']' : '';
}

/**
 * 终端交互界面：
 * - 有 TTY 时支持 ↑/↓/数字键 选择、Enter 确认、q 退出、r 立即重启、h 帮助；
 * - 无 TTY（管道/脚本）时退化为逐行输入模式（输入数字选择，空行确认，q 退出）。
 * 同时负责把 [界面] / [系统] / [终端] 等同步日志渲染到终端。
 */
export class TerminalUI {
  entries: BootEntry[];
  selectedIndex = 0;
  mode: UIMode = 'list';
  allowRebootNow = false;

  /** 管道输入结束后是否自动退出（GUI 模式下置 false，等待界面会话结束） */
  quitOnInputClose = true;

  /** 选择变化（source: 'terminal' | 'gui'） */
  onSelect?: (index: number, source: string) => void;
  /** 确认切换 */
  onConfirm?: (index: number, reboot: boolean) => Promise<void> | void;
  /** 立即重启 */
  onRebootNow?: () => Promise<void> | void;
  /** 退出 */
  onQuit?: () => void;
  /** 日志回调 */
  onLog?: (line: string) => void;

  private logLines: string[] = [];
  private opts: TerminalUIOptions;
  private quitting = false;
  private inputClosed = false;
  private pendingActions = 0;

  constructor(opts: TerminalUIOptions) {
    this.opts = opts;
    this.entries = opts.entries || [];
    if (this.entries.length === 0) {
      this.entries = [{ identifier: '', description: '(空)', isCurrent: false }];
    }
    this.onSelect = opts.onSelect;
    this.onConfirm = opts.onConfirm;
    this.onRebootNow = opts.onRebootNow;
    this.onQuit = opts.onQuit;
    this.onLog = opts.onLog;
    if (opts.quitOnInputClose !== undefined) this.quitOnInputClose = opts.quitOnInputClose;
  }

  get isTty(): boolean {
    return Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY);
  }

  /** 外部更新选中项（例如 GUI 点击），source 用于日志 */
  setSelection(index: number, source: string): void {
    if (index < 0 || index >= this.entries.length) return;
    if (this.selectedIndex === index && this.mode === 'list') return;
    this.selectedIndex = index;
    if (this.mode === 'list') {
      this.onSelect?.(index, source);
      this.render();
    }
  }

  move(delta: number): void {
    const next = Math.max(0, Math.min(this.entries.length - 1, this.selectedIndex + delta));
    this.setSelection(next, 'terminal');
  }

  log(line: string): void {
    this.logLines.push(line);
    if (this.logLines.length > MAX_LOG_LINES) this.logLines.shift();
    this.onLog?.(line);
    this.render();
  }

  async start(): Promise<void> {
    this.render();
    if (this.isTty) {
      readline.emitKeypressEvents(process.stdin);
      if (typeof (process.stdin as NodeJS.ReadStream).setRawMode === 'function') {
        (process.stdin as NodeJS.ReadStream).setRawMode(true);
      }
      process.stdin.resume();
      process.stdin.on('keypress', (str, key) => this.handleKey(str, key));
    } else {
      const rl = readline.createInterface({ input: process.stdin });
      rl.on('line', line => this.handleLine(line.trim()));
      rl.on('close', () => {
        // 管道输入结束：等待正在进行的异步操作（如切换命令）完成后再退出
        this.inputClosed = true;
        setImmediate(() => this.maybeQuit());
      });
    }
  }

  private maybeQuit(): void {
    if (this.quitOnInputClose && this.inputClosed && this.pendingActions === 0 && !this.quitting) {
      this.quit();
    }
  }

  private handleKey(str: string, key: readline.Key): void {
    if (key && key.name === 'up') {
      if (this.mode === 'list') this.move(-1);
      return;
    }
    if (key && key.name === 'down') {
      if (this.mode === 'list') this.move(1);
      return;
    }
    if (key && key.ctrl && key.name === 'c') {
      this.quit();
      return;
    }
    if (key && key.name === 'escape') {
      if (this.mode === 'list') this.quit();
      else this.mode = 'list';
      this.render();
      return;
    }
    if (str === 'q' || str === 'Q') {
      if (this.mode === 'list') this.quit();
      else {
        this.mode = 'list';
        this.render();
      }
      return;
    }
    if (str === 'h' || str === 'H') {
      this.render();
      return;
    }
    if (str === 'r' || str === 'R') {
      this.rebootKey();
      return;
    }
    if (key && key.name === 'return') {
      this.confirmKey();
      return;
    }
    if (str && /^[1-9]$/.test(str)) {
      const n = Number(str);
      if (this.mode === 'list') {
        this.setSelection(n - 1, 'terminal');
      } else if (this.mode === 'confirm-switch') {
        if (n === 1) void this.doConfirm(false);
        else if (n === 2) void this.doConfirm(true);
      } else if (this.mode === 'confirm-reboot') {
        if (n === 1) void this.doReboot();
        else this.mode = 'list';
        this.render();
      }
      return;
    }
    if (str === 'y' || str === 'Y') {
      if (this.mode === 'confirm-reboot') void this.doReboot();
      return;
    }
    if (str === 'n' || str === 'N') {
      if (this.mode === 'confirm-reboot') {
        this.mode = 'list';
        this.render();
      }
    }
  }

  private handleLine(line: string): void {
    if (!line) {
      this.confirmKey();
      return;
    }
    const c = line.toLowerCase();
    if (c === 'q' || c === 'quit') {
      // 确认阶段按 q 是取消（返回列表），列表阶段才是退出
      if (this.mode !== 'list') {
        this.mode = 'list';
        this.render();
      } else {
        this.quit();
      }
      return;
    }
    if (c === 'exit') {
      this.quit();
      return;
    }
    if (c === 'h' || c === 'help') {
      this.render();
      return;
    }
    if (c === 'r' || c === 'reboot') {
      this.rebootKey();
      return;
    }
    if (/^\d+$/.test(line)) {
      const n = Number(line);
      if (this.mode === 'list') {
        this.setSelection(n - 1, 'terminal');
      } else if (this.mode === 'confirm-switch') {
        if (n === 1) void this.doConfirm(false);
        else if (n === 2) void this.doConfirm(true);
      } else if (this.mode === 'confirm-reboot') {
        if (n === 1) void this.doReboot();
        else this.mode = 'list';
        this.render();
      }
      return;
    }
    if (this.mode === 'confirm-reboot') {
      if (c === 'y' || c === 'yes') void this.doReboot();
      else {
        this.mode = 'list';
        this.render();
      }
    }
  }

  private confirmKey(): void {
    if (this.mode === 'list') {
      if (this.entries.length === 0) return;
      this.mode = 'confirm-switch';
      this.render();
    } else if (this.mode === 'confirm-switch') {
      void this.doConfirm(true);
    } else if (this.mode === 'confirm-reboot') {
      void this.doReboot();
    }
  }

  private async doConfirm(reboot: boolean): Promise<void> {
    const entry = this.entries[this.selectedIndex];
    this.mode = 'list';
    this.pendingActions++;
    try {
      if (this.onConfirm) {
        await this.onConfirm(this.selectedIndex, reboot);
      }
    } finally {
      this.pendingActions--;
      this.maybeQuit();
    }
    void entry;
    this.render();
  }

  private rebootKey(): void {
    if (!this.allowRebootNow) {
      this.log('[终端] 尚未安排下次启动，无需立即重启（先 Enter 确认切换）');
      return;
    }
    if (this.mode === 'list') {
      this.mode = 'confirm-reboot';
      this.render();
    }
  }

  private async doReboot(): Promise<void> {
    this.mode = 'list';
    this.allowRebootNow = false;
    this.pendingActions++;
    try {
      if (this.onRebootNow) {
        await this.onRebootNow();
      }
    } finally {
      this.pendingActions--;
      this.maybeQuit();
    }
    this.render();
  }

  private quit(): void {
    if (this.quitting) return;
    this.quitting = true;
    this.onQuit?.();
  }

  /* ---------------- 渲染 ---------------- */

  private headerLines(): string[] {
    const lines: string[] = [];
    const platform = this.opts.platform === 'linux' ? 'Linux' : 'Windows';
    lines.push('Multi-WinOS Switcher  (平台: ' + platform + (this.opts.bootloader ? ' / ' + this.opts.bootloader : '') + ')');
    const next = this.entries.find(e => e.isNext);
    lines.push(
      '当前系统: ' + (this.opts.osName || '未知') +
      '    下次启动: ' + (next ? next.description : '（未设置）')
    );
    return lines;
  }

  private entryLines(): string[] {
    return this.entries.map((entry, i) => {
      const num = pad(String(i + 1), 2);
      const arrow = i === this.selectedIndex ? '▶' : ' ';
      const desc = entry.description || entry.identifier;
      const mark = markers(entry);
      return arrow + ' ' + num + ') ' + desc + mark;
    });
  }

  private promptLine(): string {
    switch (this.mode) {
      case 'confirm-switch': {
        const entry = this.entries[this.selectedIndex];
        return '确认切换到 «' + (entry.description || entry.identifier) + '»？  [1] 仅设置下次启动  [2] 设置并立即重启  [q] 取消';
      }
      case 'confirm-reboot':
        return '确认立即重启系统？ [y] 重启  [n] 取消';
      default:
        return '↑/↓ 或数字键选择 · Enter 确认 · ' + (this.allowRebootNow ? 'r 立即重启 · ' : '') + 'q 退出 · h 帮助';
    }
  }

  private buildScreen(): string {
    const parts: string[] = [];
    const sep = '-'.repeat(72);
    parts.push('='.repeat(72));
    parts.push(...this.headerLines());
    parts.push(sep);
    parts.push(...this.entryLines());
    parts.push(sep);
    parts.push(...this.logLines.slice(-MAX_LOG_LINES));
    parts.push(sep);
    parts.push(this.promptLine());
    parts.push('> ');
    return parts.join('\n');
  }

  render(): void {
    const screen = this.buildScreen();
    if (this.isTty) {
      process.stdout.write('\x1b[2J\x1b[H' + screen + '\n');
    } else {
      // 非 TTY：仅输出有变化的部分（保持脚本友好）
      process.stdout.write(this.diffOutput(screen));
    }
  }

  private lastScreen = '';
  private diffOutput(screen: string): string {
    // 简单起见：直接输出整屏（脚本模式信息量优先）
    if (screen === this.lastScreen) return '';
    this.lastScreen = screen;
    return screen + '\n';
  }
}
