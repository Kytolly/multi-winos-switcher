/**
 * 跨平台共享类型
 */

export type EntryType = 'windows' | 'linux' | 'other';

/**
 * 一个可切换的启动项。
 * - Windows: identifier 为 bcdedit 的 {uuid} / {default} 等
 * - Linux:   identifier 为 GRUB 菜单项 id（$menuentry_id_option）或标题，
 *            可直接作为 grub-reboot / grub-set-default 的参数
 */
export interface BootEntry {
  identifier: string;
  device?: string;
  description: string;
  locale?: string;
  isCurrent: boolean;
  /** 下一次启动将进入该项（Linux 的 next_entry / systemd-boot oneshot） */
  isNext?: boolean;
  /** 与当前默认启动项匹配 */
  isDefault?: boolean;
  /** 用于渲染图标的类型提示 */
  type?: EntryType;
}
