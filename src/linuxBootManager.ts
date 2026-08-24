import { execFile } from 'child_process';
import { promisify } from 'util';
import { promises as fs, statSync } from 'fs';
import * as path from 'path';
import { BootEntry, EntryType } from './types';

const execFileAsync = promisify(execFile);

export type BootLoader = 'grub' | 'systemd-boot' | 'unknown';

export interface GrubEnv {
  savedEntry: string | null;
  nextEntry: string | null;
}

export interface OsInfo {
  name: string;
  id: string;
}

/** GRUB 配置文件候选路径（Ubuntu / RHEL 系） */
export const GRUB_CFG_PATHS = ['/boot/grub/grub.cfg', '/boot/grub2/grub.cfg'];

/** systemd-boot 条目目录候选 */
export const SYSTEMD_BOOT_DIRS = ['/boot/loader/entries', '/efi/loader/entries', '/boot/efi/loader/entries'];

const ENTRY_LINE_RE = /^(submenu|menuentry)\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/;
const ID_OPTION_RE = /\$menuentry_id_option\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\s--id\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/;

/** 还原 GRUB 标题中的转义引号/反斜杠 */
export function decodeGrubTitle(raw: string): string {
  return raw.replace(/\\(['"\\])/g, '$1');
}

function unquote(q: string): string {
  if (q.length >= 2 && (q[0] === '"' || q[0] === "'") && q[q.length - 1] === q[0]) {
    return decodeGrubTitle(q.slice(1, -1));
  }
  return decodeGrubTitle(q);
}

/** 从标题猜测条目类型（用于图标等） */
export function guessEntryType(title: string): EntryType {
  const t = title.toLowerCase();
  if (t.includes('windows') || t.includes('win10') || t.includes('win11') || t.includes('nt loader')) {
    return 'windows';
  }
  if (/(ubuntu|debian|linux|fedora|arch|manjaro|mint|pop!\s*_?os|opensuse|kali|elementary|zorin|endeavouros|gentoo|nixos|tuxedo|deepin|uos)/.test(t)) {
    return 'linux';
  }
  return 'other';
}

/**
 * 解析 grub.cfg 文本，返回所有 menuentry（含子菜单项）。
 * 子菜单项的 identifier 使用 "子菜单标题>菜单项标题" 形式，可直接交给
 * grub-reboot / grub-set-default（GRUB 支持 > 分隔的子菜单路径）。
 */
export function parseGrubConfig(cfgText: string): BootEntry[] {
  const entries: BootEntry[] = [];
  const stack: string[] = [];
  let depth = 0;

  const lines = cfgText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const m = line.match(ENTRY_LINE_RE);
    if (m) {
      const kind = m[1];
      const title = unquote(m[2]);
      if (kind === 'submenu') {
        stack.push(title);
      } else {
        // menuentry
        let id: string | undefined;
        const idm = line.match(ID_OPTION_RE);
        if (idm) {
          const q = idm[1] || idm[2] || idm[3] || idm[4];
          if (q) id = unquote(q);
        }
        const fullPath = stack.length > 0 ? [...stack, title].join('>') : title;
        entries.push({
          identifier: id && id.length > 0 ? id : fullPath,
          description: title,
          isCurrent: false,
          type: guessEntryType(title),
        });
      }
    }

    const opens = (line.match(/\{/g) || []).length;
    const closes = (line.match(/\}/g) || []).length;
    depth += opens - closes;
    while (stack.length > depth && stack.length > 0) stack.pop();
  }

  return entries;
}

/** 解析 grub-editenv list / grubenv 文件文本 */
export function parseGrubEnv(text: string): GrubEnv {
  const env: GrubEnv = { savedEntry: null, nextEntry: null };
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!m) continue;
    if (m[1] === 'saved_entry') env.savedEntry = m[2];
    else if (m[1] === 'next_entry') env.nextEntry = m[2];
  }
  return env;
}

/** 根据 grubenv 与运行中的发行版信息为条目附加状态标记 */
export function decorateGrubEntries(entries: BootEntry[], env: GrubEnv, osId: string): BootEntry[] {
  const osToken = (osId || '').trim().toLowerCase();
  for (const e of entries) {
    if (osToken && e.description.toLowerCase().includes(osToken)) {
      e.isCurrent = true;
    }
    if (env.savedEntry && (e.identifier === env.savedEntry || e.description === env.savedEntry)) {
      e.isDefault = true;
    }
    if (env.nextEntry && (e.identifier === env.nextEntry || e.description === env.nextEntry)) {
      e.isNext = true;
    }
  }
  return entries;
}

/** systemd-boot 条目 conf 解析 */
export function parseSystemdBootEntry(fileName: string, text: string): BootEntry | null {
  const fields: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9-]+)\s+(.*)$/);
    if (m) fields[m[1]] = m[2];
  }
  if (!fields.title && !fields.linux) return null;
  const title = fields.title || fields.linux || fileName;
  return {
    identifier: fields.id || fileName.replace(/\.conf$/i, ''),
    description: title,
    isCurrent: false,
    type: guessEntryType(title),
  };
}

export class LinuxBootManager {
  static isRoot(): boolean {
    if (process.platform !== 'linux') return false;
    return typeof process.getuid === 'function' ? process.getuid() === 0 : false;
  }

  static async isAdmin(): Promise<boolean> {
    return this.isRoot();
  }

  static async detectBootloader(): Promise<BootLoader> {
    for (const p of GRUB_CFG_PATHS) {
      try {
        const st = await fs.stat(p);
        if (st.isFile()) return 'grub';
      } catch {
        /* continue */
      }
    }
    try {
      await fs.access('/sys/firmware/efi');
      for (const d of SYSTEMD_BOOT_DIRS) {
        try {
          const st = await fs.stat(d);
          if (st.isDirectory()) return 'systemd-boot';
        } catch {
          /* continue */
        }
      }
    } catch {
      /* not EFI */
    }
    return 'unknown';
  }

  static resolveGrubCfgPath(): string {
    if (process.env.BOOTSWITCH_GRUB_CFG) return process.env.BOOTSWITCH_GRUB_CFG;
    for (const p of GRUB_CFG_PATHS) {
      try {
        const st = statSync(p);
        if (st.isFile()) return p;
      } catch {
        /* continue */
      }
    }
    throw new Error('未找到 GRUB 配置文件（/boot/grub/grub.cfg）');
  }

  static async getOsInfo(): Promise<OsInfo> {
    try {
      const text = await fs.readFile('/etc/os-release', 'utf8');
      const get = (key: string): string => {
        const m = text.match(new RegExp('^' + key + '=(.*)$', 'm'));
        return m ? m[1].replace(/^"|"$/g, '') : '';
      };
      return { name: get('PRETTY_NAME'), id: get('ID').toLowerCase() };
    } catch {
      return { name: '', id: '' };
    }
  }

  static async readGrubEnv(): Promise<GrubEnv> {
    try {
      const grubDir = path.dirname(this.resolveGrubCfgPath());
      const envPath = process.env.BOOTSWITCH_GRUBENV || path.join(grubDir, 'grubenv');
      if (process.env.BOOTSWITCH_RAW_GRUBENV !== '1') {
        try {
          const { stdout } = await execFileAsync('grub-editenv', [envPath, 'list'], { timeout: 10000 });
          return parseGrubEnv(stdout);
        } catch {
          /* 回退到直接读取 */
        }
      }
      // 直接读取 grubenv 文本（环境块是 1024 字节的 key=value 文件）
      const raw = await fs.readFile(envPath, 'utf8');
      return parseGrubEnv(raw);
    } catch {
      return { savedEntry: null, nextEntry: null };
    }
  }

  static async getCurrentDefault(): Promise<string> {
    const env = await this.readGrubEnv();
    return env.nextEntry || env.savedEntry || '';
  }

  static async getNextEntry(): Promise<string | null> {
    const env = await this.readGrubEnv();
    return env.nextEntry;
  }

  static async getGrubEntries(): Promise<BootEntry[]> {
    const cfgPath = this.resolveGrubCfgPath();
    let text: string;
    try {
      text = await fs.readFile(cfgPath, 'utf8');
    } catch (e) {
      throw new Error('无法读取 ' + cfgPath + '（需要 root 权限，请使用 sudo bootswitch）: ' + ((e as Error).message || e));
    }
    const entries = parseGrubConfig(text);
    if (entries.length === 0) {
      throw new Error('未在 ' + cfgPath + ' 中发现任何启动项');
    }
    const env = await this.readGrubEnv();
    const osInfo = await this.getOsInfo();
    return decorateGrubEntries(entries, env, osInfo.id);
  }

  static async getSystemdBootEntries(): Promise<BootEntry[]> {
    let dir: string | null = null;
    for (const d of SYSTEMD_BOOT_DIRS) {
      try {
        const st = await fs.stat(d);
        if (st.isDirectory()) {
          dir = d;
          break;
        }
      } catch {
        /* continue */
      }
    }
    if (!dir) throw new Error('未找到 systemd-boot 条目目录');
    const names = await fs.readdir(dir);
    const entries: BootEntry[] = [];
    for (const name of names) {
      if (!/\.conf$/i.test(name)) continue;
      try {
        const text = await fs.readFile(path.join(dir, name), 'utf8');
        const entry = parseSystemdBootEntry(name, text);
        if (entry) entries.push(entry);
      } catch {
        /* skip unreadable */
      }
    }
    if (entries.length === 0) throw new Error('未在 ' + dir + ' 中发现任何启动项');
    const env = await this.readGrubEnv();
    const osInfo = await this.getOsInfo();
    return decorateGrubEntries(entries, env, osInfo.id);
  }

  static async getBootEntries(): Promise<BootEntry[]> {
    const bootloader = await this.detectBootloader();
    if (bootloader === 'grub') return this.getGrubEntries();
    if (bootloader === 'systemd-boot') return this.getSystemdBootEntries();
    throw new Error('未检测到受支持的启动管理器（GRUB2 / systemd-boot）');
  }

  private static grubArgsFor(target: string): string[] {
    try {
      const grubDir = path.dirname(this.resolveGrubCfgPath());
      if (grubDir.endsWith('grub2')) return ['--boot-directory=/boot', target];
    } catch {
      /* use defaults */
    }
    return [target];
  }

  private static assertCanRun(): void {
    if (process.env.BOOTSWITCH_DRY_RUN === '1') return;
    if (process.env.BOOTSWITCH_ALLOW_NON_ROOT === '1') return;
    if (!this.isRoot()) {
      throw new Error('需要 root 权限，请使用: sudo bootswitch');
    }
  }

  /**
   * 切换下次启动的系统。
   * - GRUB: grub-reboot（仅下一次启动生效）；reboot=true 时随后 systemctl reboot
   * - systemd-boot: bootctl set-oneshot
   */
  static async switchToSystem(
    identifier: string,
    opts: { reboot?: boolean; persistent?: boolean } = {}
  ): Promise<{ message: string; rebooted: boolean }> {
    this.assertCanRun();
    const bootloader = await this.detectBootloader();
    const reboot = !!opts.reboot;

    if (bootloader === 'grub') {
      if (process.env.BOOTSWITCH_DRY_RUN === '1') {
        console.log('[dry-run] grub-reboot ' + JSON.stringify(identifier));
      } else {
        await execFileAsync('grub-reboot', this.grubArgsFor(identifier), { timeout: 20000 });
      }
      if (reboot) {
        if (process.env.BOOTSWITCH_DRY_RUN === '1') {
          console.log('[dry-run] systemctl reboot -i');
        } else {
          await execFileAsync('systemctl', ['reboot', '-i'], { timeout: 20000 });
        }
        return { message: '已设置下次启动: ' + identifier + '，系统正在重启…', rebooted: true };
      }
      return { message: '已设置下次启动: ' + identifier + '（重启后生效）', rebooted: false };
    }

    if (bootloader === 'systemd-boot') {
      const cmd = opts.persistent ? 'set-default' : 'set-oneshot';
      if (process.env.BOOTSWITCH_DRY_RUN === '1') {
        console.log('[dry-run] bootctl ' + cmd + ' ' + JSON.stringify(identifier));
      } else {
        await execFileAsync('bootctl', [cmd, identifier], { timeout: 20000 });
      }
      if (reboot) {
        if (process.env.BOOTSWITCH_DRY_RUN === '1') {
          console.log('[dry-run] systemctl reboot -i');
        } else {
          await execFileAsync('systemctl', ['reboot', '-i'], { timeout: 20000 });
        }
        return { message: '已设置下次启动: ' + identifier + '，系统正在重启…', rebooted: true };
      }
      return { message: '已设置下次启动: ' + identifier + '（重启后生效）', rebooted: false };
    }

    throw new Error('未检测到受支持的启动管理器（GRUB2 / systemd-boot）');
  }

  /** 设置持久默认启动项（grub-set-default / bootctl set-default） */
  static async setDefault(target: string): Promise<string> {
    this.assertCanRun();
    const bootloader = await this.detectBootloader();
    if (bootloader === 'grub') {
      if (process.env.BOOTSWITCH_DRY_RUN === '1') {
        console.log('[dry-run] grub-set-default ' + JSON.stringify(target));
      } else {
        await execFileAsync('grub-set-default', this.grubArgsFor(target), { timeout: 20000 });
      }
      return '默认启动项已设置为: ' + target;
    }
    if (bootloader === 'systemd-boot') {
      if (process.env.BOOTSWITCH_DRY_RUN === '1') {
        console.log('[dry-run] bootctl set-default ' + JSON.stringify(target));
      } else {
        await execFileAsync('bootctl', ['set-default', target], { timeout: 20000 });
      }
      return '默认启动项已设置为: ' + target;
    }
    throw new Error('未检测到受支持的启动管理器');
  }

  /** 清除待生效的 next_entry（取消“下次启动”安排） */
  static async clearNext(): Promise<string> {
    this.assertCanRun();
    try {
      const grubDir = path.dirname(this.resolveGrubCfgPath());
      if (process.env.BOOTSWITCH_DRY_RUN === '1') {
        console.log('[dry-run] grub-editenv ' + path.join(grubDir, 'grubenv') + ' unset next_entry');
      } else {
        await execFileAsync('grub-editenv', [path.join(grubDir, 'grubenv'), 'unset', 'next_entry'], { timeout: 10000 });
      }
      return '已取消“下次启动”安排';
    } catch (e) {
      throw new Error('清除 next_entry 失败: ' + ((e as Error).message || e));
    }
  }

  /** 立即重启（systemd） */
  static async rebootNow(): Promise<void> {
    this.assertCanRun();
    if (process.env.BOOTSWITCH_DRY_RUN === '1') {
      console.log('[dry-run] systemctl reboot -i');
      return;
    }
    await execFileAsync('systemctl', ['reboot', '-i'], { timeout: 20000 });
  }
}
