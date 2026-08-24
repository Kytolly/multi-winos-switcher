const { ipcRenderer } = require('electron');

let bootEntries = [];
let selectedIndex = 0;
let platformInfo = { platform: 'win32', bootloader: null, osName: '' };
let suppressSelectionEvent = false;

// 图标 SVG
const windowsIconSVG = '<svg viewBox="0 0 88 88" xmlns="http://www.w3.org/2000/svg"><path d="M0 12.402l35.687-4.86.016 34.423-35.67.203zm35.67 33.529l.028 34.453L.028 75.48.026 45.7zm4.326-39.025L87.314 0v41.527l-47.318.376zm47.329 39.349l-.011 41.34-47.318-6.678-.066-34.739z"/></svg>';
const linuxIconSVG = '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><path d="M50 4c-3 6-8 9-11 14-2 3-1 6-2 9-3-1-5-4-9-3-1 0-1 2 0 3 3 2 6 3 7 6 1 3 0 6 2 8 2 2 5 2 8 1 4 7 9 11 14 13 5-2 10-6 14-13 3 1 6 1 8-1 2-2 1-5 2-8 1-3 4-4 7-6 1-1 1-3 0-3-4-1-6 2-9 3-1-3 0-6-2-9-3-5-8-8-11-14z"/><circle cx="41" cy="38" r="3" fill="#fff"/><circle cx="59" cy="38" r="3" fill="#fff"/><path d="M42 52c5 3 11 3 16 0-1 4-5 7-8 7s-7-3-8-7z"/></svg>';
const genericIconSVG = '<svg viewBox="0 0 88 88" xmlns="http://www.w3.org/2000/svg"><circle cx="44" cy="44" r="34" fill="none" stroke="#fff" stroke-width="6"/><circle cx="44" cy="44" r="10" fill="#fff"/></svg>';

function iconFor(entry) {
  if (entry.type === 'windows') return windowsIconSVG;
  if (entry.type === 'linux') return linuxIconSVG;
  return genericIconSVG;
}

// 页面加载完成
window.addEventListener('DOMContentLoaded', async () => {
  try {
    platformInfo = await ipcRenderer.invoke('get-platform');
  } catch (e) {
    platformInfo = { platform: 'win32', bootloader: null, osName: '' };
  }
  await loadBootEntries();
});

// 键盘快捷键：↑/↓ 选择，Enter 确认，Esc 取消
window.addEventListener('keydown', (e) => {
  if (document.querySelector('.confirm-overlay')) {
    if (e.key === 'Escape') {
      cancelSwitch();
    }
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    selectItem(Math.max(0, selectedIndex - 1));
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    selectItem(Math.min(bootEntries.length - 1, selectedIndex + 1));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    confirmSwitch(selectedIndex);
  } else if (e.key === 'Escape') {
    closeApp();
  }
});

// 来自终端会话的输入（CLI -> Electron main -> renderer）
ipcRenderer.on('gui-select', (_e, index) => {
  suppressSelectionEvent = true;
  selectItem(index);
  suppressSelectionEvent = false;
});
ipcRenderer.on('gui-confirm', (_e, { index, reboot }) => {
  suppressSelectionEvent = true;
  selectedIndex = index;
  updateSelection();
  suppressSelectionEvent = false;
  confirmSwitch(index, reboot);
});
ipcRenderer.on('gui-cancel', () => {
  cancelSwitch();
});

// 加载启动项列表
async function loadBootEntries() {
  const loadingEl = document.getElementById('loading');
  const errorEl = document.getElementById('error');
  const osListEl = document.getElementById('os-list');

  try {
    // 获取启动项列表
    bootEntries = await ipcRenderer.invoke('get-boot-entries');

    // 获取当前默认启动项与下次启动项
    const [currentDefault, nextEntry] = await Promise.all([
      ipcRenderer.invoke('get-current-default'),
      ipcRenderer.invoke('get-next-entry'),
    ]);

    if (bootEntries.length === 0) {
      throw new Error('未检测到任何可用的系统启动项');
    }

    // 标记下次启动
    if (nextEntry) {
      bootEntries.forEach((entry) => {
        if (entry.identifier === nextEntry || entry.description === nextEntry) {
          entry.isNext = true;
        }
      });
    }

    // 隐藏加载，显示列表
    loadingEl.style.display = 'none';
    osListEl.style.display = 'flex';

    // 渲染列表
    renderBootEntries(currentDefault);

    // 通知终端：界面已加载（用于同步日志）
    ipcRenderer.send('ui:loaded', { entries: bootEntries, currentDefault, nextEntry });
  } catch (error) {
    loadingEl.style.display = 'none';
    errorEl.style.display = 'block';
    errorEl.querySelector('.error-message').textContent =
      '错误: ' + (error.message || '无法读取启动配置');

    ipcRenderer.send('ui:error', error.message || '无法读取启动配置');

    // 隐藏底部提示和取消按钮
    const footerEl = document.getElementById('footer');
    if (footerEl) {
      footerEl.style.display = 'none';
    }
  }
}

// 渲染启动项列表
function renderBootEntries(currentDefault) {
  const osListEl = document.getElementById('os-list');
  osListEl.innerHTML = '';

  bootEntries.forEach((entry, index) => {
    const isDefault = entry.identifier === currentDefault || entry.description === currentDefault;
    const isCurrent = entry.isCurrent;
    const isNext = entry.isNext;

    const item = document.createElement('div');
    item.className = 'os-item ' + (index === selectedIndex ? 'selected' : '') + (isCurrent ? ' current' : '');
    item.dataset.index = index;

    const badges = [];
    if (isCurrent) badges.push('<span class="os-badge">当前系统</span>');
    if (isNext) badges.push('<span class="os-badge os-badge-next">下次启动</span>');
    if (isDefault && !isNext) badges.push('<span class="os-badge os-badge-default">默认</span>');

    item.innerHTML =
      '<div class="os-icon">' + iconFor(entry) + '</div>' +
      '<div class="os-info"><div class="os-name">' + escapeHtml(entry.description) + '</div>' +
      (entry.device ? '<div class="os-details">' + escapeHtml(entry.device) + '</div>' : '') +
      '</div>' + badges.join('');

    item.addEventListener('click', () => selectItem(index));
    item.addEventListener('dblclick', () => confirmSwitch(index));

    osListEl.appendChild(item);
  });
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 选择项目
function selectItem(index) {
  if (index < 0 || index >= bootEntries.length) return;
  if (selectedIndex === index) {
    updateSelection();
    return;
  }
  selectedIndex = index;
  updateSelection();
  if (!suppressSelectionEvent) {
    ipcRenderer.send('ui:selection', index);
  }
}

// 更新选中状态
function updateSelection() {
  const items = document.querySelectorAll('.os-item');
  items.forEach((item, index) => {
    if (index === selectedIndex) {
      item.classList.add('selected');
      item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
      item.classList.remove('selected');
    }
  });
}

// 确认切换
function confirmSwitch(index, forcedReboot) {
  const entry = bootEntries[index];
  if (!entry) return;

  if (entry.isCurrent) {
    showMessage('提示', '您选择的是当前系统，无需切换。');
    return;
  }

  // 来自终端的确认（已带 reboot 选择）：直接执行，不再弹窗
  if (forcedReboot !== null && forcedReboot !== undefined) {
    performSwitch(index, forcedReboot);
    return;
  }

  ipcRenderer.send('ui:confirm-open', index);

  const isLinux = platformInfo.platform === 'linux';
  const buttons = [];
  if (isLinux) {
    buttons.push({ text: '仅设置下次启动', primary: false, action: () => performSwitch(index, false) });
    buttons.push({ text: '设置并立即重启', primary: true, action: () => performSwitch(index, true) });
  } else {
    buttons.push({ text: '确认重启', primary: true, action: () => performSwitch(index, true) });
  }

  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';

  const btnHtml = buttons
    .map((b, i) =>
      '<button class="' + (b.primary ? 'btn-confirm' : 'btn-cancel-dialog') + '" data-action="' + i + '">' + b.text + '</button>'
    )
    .join('');

  overlay.innerHTML =
    '<div class="confirm-dialog">' +
    '<h2>确认切换系统</h2>' +
    '<p>即将切换为:<br><strong>' + escapeHtml(entry.description) + '</strong></p>' +
    (isLinux ? '<p style="font-size: 14px; opacity: 0.8;">选择“仅设置下次启动”不会重启，下次手动重启时生效</p>' : '<p style="font-size: 14px; opacity: 0.8;">请保存您的工作后再继续</p>') +
    '<div class="confirm-buttons">' + btnHtml +
    '<button class="btn-cancel-dialog" data-action="cancel">取消</button></div>' +
    '</div>';

  document.body.appendChild(overlay);

  overlay.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.getAttribute('data-action');
      if (action === 'cancel') {
        cancelSwitch();
      } else {
        const idx = Number(action);
        const b = buttons.filter((x) => x.text)[idx];
        if (b) b.action();
      }
    });
  });

  // 点击背景关闭
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      cancelSwitch();
    }
  });
}

// 执行切换
async function performSwitch(index, reboot) {
  const entry = bootEntries[index];
  if (!entry) return;

  ipcRenderer.send('ui:confirmed', { index, title: entry.description, reboot });

  try {
    const result = await ipcRenderer.invoke('switch-system', entry.identifier, reboot);
    if (result && !result.rebooted) {
      cancelSwitch();
      showMessage('切换成功', result.message || '下次启动已设置，重启后生效。');
    }
    // rebooted=true：系统即将重启，无需提示
  } catch (error) {
    cancelSwitch();
    ipcRenderer.send('ui:error', error.message || '未知错误');
    showMessage('切换失败', '错误: ' + (error.message || '未知错误'));
  }
}

// 取消切换
function cancelSwitch() {
  const overlay = document.querySelector('.confirm-overlay');
  if (overlay) {
    overlay.remove();
  }
}

// 显示消息
function showMessage(title, message) {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML =
    '<div class="confirm-dialog">' +
    '<h2>' + escapeHtml(title) + '</h2>' +
    '<p>' + escapeHtml(message).replace(/\n/g, '<br>') + '</p>' +
    '<div class="confirm-buttons"><button class="btn-confirm" onclick="closeMessage()">确定</button></div>' +
    '</div>';
  document.body.appendChild(overlay);
}

// 关闭消息
function closeMessage() {
  const overlay = document.querySelector('.confirm-overlay');
  if (overlay) {
    overlay.remove();
  }
}

// 关闭应用
function closeApp() {
  ipcRenderer.invoke('close-app');
}
