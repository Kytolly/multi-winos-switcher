const { ipcRenderer } = require('electron');

let bootEntries = [];
let selectedIndex = 0;

const windowsIconSVG =
  '<svg viewBox="0 0 88 88" xmlns="http://www.w3.org/2000/svg">' +
  '<path fill="#ffffff" d="M0 12.402l35.687-4.86.016 34.423-35.67.203zm35.67 33.529l.028 34.453L.028 75.48.026 45.7zm4.326-39.025L87.314 0v41.527l-47.318.376zm47.329 39.349l-.011 41.34-47.318-6.678-.066-34.739z"/>' +
  '</svg>';

function iconFor(entry) {
  if (entry.kind === 'linux') {
    return '<img class="os-icon-img" src="../assets/ubuntu.svg" alt="Ubuntu">';
  }
  return windowsIconSVG;
}

function currentMode() {
  const el = document.querySelector('input[name="switch-mode"]:checked');
  return el ? el.value : 'once';
}

window.addEventListener('DOMContentLoaded', async () => {
  await loadBootEntries();
  // 切换"仅下次/设为默认"时刷新"立即重启"可用状态（当前系统+设为默认也可用）
  document.querySelectorAll('input[name="switch-mode"]').forEach((r) => {
    r.addEventListener('change', updateRebootButton);
  });
});

async function loadBootEntries() {
  const loadingEl = document.getElementById('loading');
  const errorEl = document.getElementById('error');
  const osListEl = document.getElementById('os-list');
  const modeEl = document.getElementById('mode-selector');

  try {
    bootEntries = await ipcRenderer.invoke('get-boot-entries');

    if (bootEntries.length === 0) {
      throw new Error('未检测到任何可启动系统');
    }

    loadingEl.style.display = 'none';
    osListEl.style.display = 'flex';
    modeEl.style.display = 'flex';

    renderBootEntries();
    updateRebootButton();
  } catch (error) {
    loadingEl.style.display = 'none';
    errorEl.style.display = 'block';
    errorEl.querySelector('.error-message').textContent =
      '错误: ' + (error.message || '无法读取启动配置');

    const footerEl = document.getElementById('footer');
    if (footerEl) {
      footerEl.style.display = 'none';
    }
  }
}

function renderBootEntries() {
  const osListEl = document.getElementById('os-list');
  osListEl.innerHTML = '';

  bootEntries.forEach((entry, index) => {
    const classes = ['os-item'];
    if (index === selectedIndex) classes.push('selected');
    if (entry.isCurrent) classes.push('current');

    const item = document.createElement('div');
    item.className = classes.join(' ');
    item.dataset.index = index;

    let badges = '';
    if (entry.isCurrent) badges += '<span class="os-badge current-badge">当前系统</span>';
    if (entry.isDefault) badges += '<span class="os-badge default-badge">默认系统</span>';

    let details = '';
    if (entry.path) {
      details =
        '<div class="os-details">' +
        '<span class="os-detail-label">EFI</span>' +
        '<span class="os-efi-path">' + entry.path + '</span>' +
        '</div>';
    }

    item.innerHTML =
      '<div class="os-icon">' + iconFor(entry) + '</div>' +
      '<div class="os-info">' +
      '<div class="os-name">' + entry.name + '</div>' +
      details +
      '</div>' +
      badges;

    item.addEventListener('click', () => selectItem(index));
    item.addEventListener('dblclick', () => confirmSwitch(index));

    osListEl.appendChild(item);
  });
}

function selectItem(index) {
  selectedIndex = index;
  updateSelection();
}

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
  updateRebootButton();
}

function updateRebootButton() {
  const btn = document.getElementById('btn-reboot');
  if (!btn) return;
  const entry = bootEntries[selectedIndex];
  if (!entry) {
    btn.disabled = true;
    return;
  }
  const mode = currentMode();
  // 当前系统：仅"设为默认"允许（把当前系统设为固件默认）；"仅下次"无意义
  btn.disabled = entry.isCurrent && mode === 'once';
}

function confirmSelected() {
  if (!bootEntries.length) return;
  confirmSwitch(selectedIndex);
}

function confirmSwitch(index) {
  const entry = bootEntries[index];
  const mode = currentMode();

  // 仅"当前系统 + 仅下次"无意义；"当前系统 + 设为默认"允许（设为固件默认）
  if (entry.isCurrent && mode === 'once') {
    showMessage('提示', '您选择的是当前系统，「仅下次启动一次」无需切换。\n如需让当前系统成为默认启动项，请选择「设为默认」。');
    return;
  }

  const modeText = mode === 'default'
    ? '设为默认启动项（每次开机生效，将恢复开机菜单）'
    : '仅下次启动一次（之后恢复默认启动顺序）';

  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML =
    '<div class="confirm-dialog">' +
    '<h2>确认切换系统</h2>' +
    '<p>即将重启并切换到:<br><strong>' + entry.name + '</strong></p>' +
    '<p class="mode-hint">' + modeText + '</p>' +
    '<p class="save-hint">请保存您的工作后再继续</p>' +
    '<div class="confirm-buttons">' +
    '<button class="btn-confirm" id="btn-confirm-switch">确认重启</button>' +
    '<button class="btn-cancel-dialog" id="btn-cancel-switch">取消</button>' +
    '</div>' +
    '</div>';

  document.body.appendChild(overlay);

  document.getElementById('btn-confirm-switch').addEventListener('click', () => {
    performSwitch(entry.id, mode);
  });
  document.getElementById('btn-cancel-switch').addEventListener('click', () => {
    cancelSwitch();
  });

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      cancelSwitch();
    }
  });
}

async function performSwitch(id, mode) {
  try {
    await ipcRenderer.invoke('switch-system', id, mode);
  } catch (error) {
    cancelSwitch();
    showMessage('切换失败', '错误: ' + (error.message || '未知错误'));
  }
}

function cancelSwitch() {
  const overlay = document.querySelector('.confirm-overlay');
  if (overlay) {
    overlay.remove();
  }
}

function showMessage(title, message) {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML =
    '<div class="confirm-dialog">' +
    '<h2>' + title + '</h2>' +
    '<p>' + message + '</p>' +
    '<div class="confirm-buttons">' +
    '<button class="btn-confirm" id="btn-close-message">确定</button>' +
    '</div>' +
    '</div>';

  document.body.appendChild(overlay);
  document.getElementById('btn-close-message').addEventListener('click', () => {
    closeMessage();
  });
}

function closeMessage() {
  const overlay = document.querySelector('.confirm-overlay');
  if (overlay) {
    overlay.remove();
  }
}

function closeApp() {
  ipcRenderer.invoke('close-app');
}
