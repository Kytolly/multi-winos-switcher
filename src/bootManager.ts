import { exec } from 'child_process';
import { promisify } from 'util';

const execPromise = promisify(exec);

// 匹配 bcdedit 输出中的标准 GUID（带花括号）
const GUID_REGEX = /\{[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\}/;

// 用于识别 Linux 启动项的关键字
const LINUX_KEYWORDS = /ubuntu|grub|shim|linux|debian|fedora|arch|opensuse|centos/i;

export type OsKind = 'windows' | 'linux';

export interface BootEntry {
  /** 固件启动项 GUID，形如 {11111111-2222-3333-4444-555555555555} */
  id: string;
  /** 显示名称，如 "Windows Boot Manager" / "ubuntu" */
  name: string;
  /** 系统类型：Windows 或 Linux */
  kind: OsKind;
  /** EFI 引导文件路径，如 \EFI\ubuntu\shimx64.efi */
  path: string;
  /** 是否为当前正在运行的系统 */
  isCurrent: boolean;
  /** 是否为固件默认启动项 */
  isDefault: boolean;
}

interface FirmwareSection {
  identifier: string;
  description: string;
  path: string;
}

export class BootManager {
  /**
   * 执行 bcdedit 命令（chcp 65001 保证 UTF-8 输出）
   */
  private static async execBcdEdit(args: string): Promise<string> {
    const { stdout } = await execPromise('chcp 65001 >nul && bcdedit ' + args, {
      encoding: 'utf8',
      shell: 'cmd.exe',
      maxBuffer: 16 * 1024 * 1024
    });
    return stdout;
  }

  /**
   * 解析 bcdedit /enum firmware 输出，返回固件应用程序条目
   */
  private static parseFirmwareEntries(output: string): FirmwareSection[] {
    const entries: FirmwareSection[] = [];
    const blocks = output.split(/\r?\n\s*\r?\n/);

    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      let identifier = '';
      let description = '';
      let path = '';

      for (const line of lines) {
        const text = line.trim();

        const idMatch = text.match(/^(?:标识符|identifier)\s+(\{[0-9a-fA-F-]+\})/i);
        if (idMatch) {
          identifier = idMatch[1];
          continue;
        }

        const descMatch = text.match(/^(?:描述|description)\s+(.+)$/i);
        if (descMatch) {
          description = descMatch[1].trim();
          continue;
        }

        const pathMatch = text.match(/^path\s+(.+)$/i);
        if (pathMatch) {
          path = pathMatch[1].trim();
        }
      }

      // 只保留带真实 GUID 且有描述的固件应用程序条目（自动排除 {fwbootmgr} 管理器）
      if (GUID_REGEX.test(identifier) && description) {
        entries.push({ identifier, description, path });
      }
    }

    return entries;
  }

  /**
   * 解析 {fwbootmgr} 的 displayorder，返回默认启动项标识符
   * （可能是真实 GUID，也可能是 {bootmgr} 表示 Windows Boot Manager）
   */
  private static parseFirmwareDefault(output: string): string {
    const blocks = output.split(/\r?\n\s*\r?\n/);

    for (const block of blocks) {
      if (!/identifier\s+\{fwbootmgr\}/i.test(block)) {
        continue;
      }

      // 收集该段内所有 {xxx} 令牌（displayorder 及其续行）
      const tokens: string[] = block.match(/\{[0-9a-fA-F-]+\}|\{bootmgr\}/gi) || [];
      if (tokens.length > 0) {
        return tokens[0];
      }
    }

    return '';
  }

  /**
   * 汇总所有可切换系统（Windows + Linux），并标记当前/默认
   */
  static async getBootEntries(): Promise<BootEntry[]> {
    const raw = await this.execBcdEdit('/enum firmware');
    const firmware = this.parseFirmwareEntries(raw);
    const defaultToken = this.parseFirmwareDefault(raw).toLowerCase();

    return firmware.map((f) => {
      const isWindowsManager = /bootmgfw\.efi/i.test(f.path);
      const isLinux = LINUX_KEYWORDS.test(f.description) || LINUX_KEYWORDS.test(f.path);
      const kind: OsKind = isLinux ? 'linux' : 'windows';

      // 应用运行在 Windows 上，bootmgfw.efi 即当前 Windows Boot Manager
      const isCurrent = isWindowsManager;

      // {bootmgr} 对应 Windows Boot Manager；否则按 GUID 比较
      const isDefault =
        defaultToken === '{bootmgr}'
          ? isWindowsManager
          : defaultToken === f.identifier.toLowerCase();

      return {
        id: f.identifier,
        name: f.description,
        kind,
        path: f.path,
        isCurrent,
        isDefault
      };
    });
  }

  /**
   * 一次性切换：仅下次启动进入目标系统，之后恢复默认
   */
  static async switchOnce(id: string): Promise<void> {
    try {
      await this.execBcdEdit('/set {fwbootmgr} bootsequence ' + id);
      await execPromise('shutdown /r /t 0');
    } catch (error) {
      throw new Error('一次性切换失败: ' + error);
    }
  }

  /**
   * 设为默认：把目标系统提到固件启动顺序首位（每次开机生效）
   */
  static async setDefault(id: string): Promise<void> {
    try {
      await this.execBcdEdit('/set {fwbootmgr} displayorder ' + id + ' /addfirst');
      await execPromise('shutdown /r /t 0');
    } catch (error) {
      throw new Error('设为默认失败: ' + error);
    }
  }

  /**
   * 检查是否以管理员身份运行
   */
  static async isAdmin(): Promise<boolean> {
    try {
      await execPromise('net session');
      return true;
    } catch {
      return false;
    }
  }
}
