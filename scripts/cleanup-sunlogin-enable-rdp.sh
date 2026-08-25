#!/usr/bin/env bash
set -uo pipefail

# =============================================================================
# 清理向日葵(Sunlogin) + 终止残留 greeter 会话 + 启用 GNOME 自带 RDP
#
# 用法:  bash scripts/cleanup-sunlogin-enable-rdp.sh
# 需要 root 权限(脚本内部用 sudo)。只对 gdm-greeter 的闲置登录屏幕下手,
# 不会终止你的活跃桌面会话(kytolly/tty2)。
# =============================================================================

echo '== 1) 卸载向日葵(Sunlogin) =='

if [ -f /usr/local/sunlogin/scripts/uninstall.sh ]; then
  echo '  使用官方卸载脚本...'
  sudo bash /usr/local/sunlogin/scripts/uninstall.sh || echo '  官方脚本出错, 继续手动清理'
fi

echo '  停止并禁用服务...'
sudo systemctl disable --now runsunloginclient.service 2>/dev/null || true
sudo rm -f /etc/systemd/system/runsunloginclient.service
sudo systemctl daemon-reload || true

echo '  清理进程...'
sudo pkill -f sunloginclient 2>/dev/null || true
sudo pkill -f oray_rundaemon 2>/dev/null || true
sudo pkill -f sunlogin 2>/dev/null || true

echo '  删除安装目录...'
sudo rm -rf /usr/local/sunlogin

echo '  清理自启动残留...'
sudo rm -f /etc/xdg/autostart/sunlogin*.desktop 2>/dev/null || true
rm -f "$HOME/.config/autostart/"sunlogin*.desktop 2>/dev/null || true

echo '== 2) 终止残留 greeter 会话(不动你的桌面会话) =='

# 找出所有 gdm-greeter 的闲置登录屏幕并终止
MAP=$(loginctl --no-legend 2>/dev/null | awk '$3=="gdm-greeter" {print $1}')
if [ -n "$MAP" ]; then
  for sid in $MAP; do
    echo "  terminate session $sid"
    sudo loginctl terminate-session "$sid" 2>/dev/null || true
  done
fi
sudo pkill -u gdm-greeter 2>/dev/null || true
sleep 1

echo '--- 当前会话 ---'
loginctl

echo '== 3) 检查/启用 GNOME 自带 RDP =='
RDP_STATE=$(gsettings get org.gnome.desktop.remote-desktop.rdp enable 2>/dev/null)
echo "  RDP 开关: $RDP_STATE"
if [ "$RDP_STATE" != 'true' ]; then
  echo '  RDP 未开启, 请到 设置->系统->远程桌面 开启 RDP 并设置用户名/密码。'
fi
echo '  3389 端口:'
ss -ltn 2>/dev/null | grep ':3389' || echo '  (3389 未监听, 请先在 GNOME 设置里开启远程桌面并设密码)'

echo
echo '完成。请在 iPad 的微软 Windows App(远程桌面) 连接 本机IP:3389, 使用远程桌面的用户名/密码。'
