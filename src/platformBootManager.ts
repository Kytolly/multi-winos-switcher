import { WindowsBootManager } from './bootManager';
import { LinuxBootManager } from './linuxBootManager';
import { BootEntry } from './types';

export { BootEntry };

export interface SwitchResult {
  message: string;
  rebooted: boolean;
}

/**
 * 跨平台启动管理门面：
 * - Windows 走 bcdedit（原有行为不变）
 * - Linux  走 GRUB2 / systemd-boot（grub-reboot / bootctl）
 */
export class BootManager {
  static isWindows(): boolean {
    return process.platform === 'win32';
  }

  static isLinux(): boolean {
    return process.platform === 'linux';
  }

  static async getBootEntries(): Promise<BootEntry[]> {
    return this.isWindows()
      ? WindowsBootManager.getBootEntries()
      : LinuxBootManager.getBootEntries();
  }

  static async getCurrentDefault(): Promise<string> {
    return this.isWindows()
      ? WindowsBootManager.getCurrentDefault()
      : LinuxBootManager.getCurrentDefault();
  }

  /** Linux: 待生效的 next_entry；Windows 无此概念 */
  static async getNextEntry(): Promise<string | null> {
    return this.isLinux() ? LinuxBootManager.getNextEntry() : null;
  }

  /** Linux: 检测到的启动管理器（grub / systemd-boot / unknown） */
  static async getBootloader(): Promise<string | null> {
    return this.isLinux() ? LinuxBootManager.detectBootloader() : null;
  }

  static async getOsInfo(): Promise<{ name: string; id: string } | null> {
    return this.isLinux() ? LinuxBootManager.getOsInfo() : null;
  }

  /**
   * 切换系统。
   * @param identifier Windows: {uuid}；Linux: GRUB id/标题
   * @param reboot     Linux: 是否设置后立即重启；Windows 忽略（原有行为：总是重启）
   */
  static async switchToSystem(identifier: string, reboot = true): Promise<SwitchResult> {
    if (this.isWindows()) {
      await WindowsBootManager.switchToSystem(identifier);
      return { message: '已切换并重启系统', rebooted: true };
    }
    return LinuxBootManager.switchToSystem(identifier, { reboot });
  }

  static async isAdmin(): Promise<boolean> {
    return this.isWindows() ? WindowsBootManager.isAdmin() : LinuxBootManager.isAdmin();
  }
}
