import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import * as path from 'path';
import { BootManager, BootEntry } from './platformBootManager';
import { GuiSessionClient } from './guiSession';
import { CliToGuiMessage, GuiToCliMessage } from './protocol';

let mainWindow: BrowserWindow | null = null;
let session: GuiSessionClient | null = null;

// 以 root 运行时 Chromium 沙箱不可用，必须禁用（sudo bootswitch 场景）
if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0) {
  app.commandLine.appendSwitch('no-sandbox');
}

// Linux 下禁用 GPU 硬件加速：
// - root 运行时 Chromium 的 GPU 进程容易启动失败/合成异常，导致界面黑屏
// - 本应用为简单列表界面，软件渲染完全够用
// - 若仍黑屏，可设置环境变量 BOOTSWITCH_FORCE_SWIFTSHADER=1 强制软件 GL
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  if (process.env.BOOTSWITCH_FORCE_SWIFTSHADER === '1') {
    app.commandLine.appendSwitch('use-angle', 'swiftshader');
    app.commandLine.appendSwitch('use-gl', 'angle');
  }
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    app.commandLine.appendSwitch('disable-dev-shm-usage');
  }
}

function sendToCli(msg: GuiToCliMessage): void {
  session?.send(msg);
}

function createWindow(): void {
  const isLinux = process.platform === 'linux';
  mainWindow = new BrowserWindow({
    width: 800,
    height: 620,
    useContentSize: true, // 800x620 即内容区尺寸（不含边框）
    minWidth: 800,
    minHeight: 620,
    maxWidth: 800,
    maxHeight: 620,
    frame: false,
    resizable: false,
    transparent: false,
    backgroundColor: '#0078d7',
    show: false, // 等待 ready-to-show 再显示，避免白屏闪烁；另有 3s 兜底强制显示
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
    icon: path.join(__dirname, '../assets', isLinux ? 'icon.png' : 'icon.ico'),
  });
  // 双重保险：部分窗口管理器会忽略 resizable:false，这里再强制一次
  mainWindow.setResizable(false);
  mainWindow.setMinimumSize(800, 620);
  mainWindow.setMaximumSize(800, 620);

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  // 渲染完成后再显示；若 GPU/合成异常导致 ready-to-show 不触发，3 秒后强制显示
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      console.log('[bootswitch] ready-to-show 未触发，强制显示窗口');
      mainWindow.show();
    }
  }, 3000);

  // 渲染诊断：加载失败/渲染进程崩溃/控制台错误 -> 同步到终端日志
  mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDescription) => {
    sendToCli({
      type: 'gui:error',
      message: '界面加载失败 (' + errorCode + '): ' + errorDescription,
    });
    console.error('界面加载失败:', errorCode, errorDescription);
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    const reason = (details && (details.reason || '')) || 'unknown';
    sendToCli({ type: 'gui:error', message: '界面渲染进程退出 (' + reason + ')，可能为 GPU/显示环境问题' });
    console.error('渲染进程退出:', details);
  });
  mainWindow.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) {
      console.error('[renderer]', message);
    }
  });

  // 开发模式下打开开发者工具
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    sendToCli({ type: 'gui:closed' });
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  // 权限检查
  if (process.platform === 'linux') {
    if (process.env.BOOTSWITCH_ALLOW_NON_ROOT !== '1' && !BootManager.isAdmin()) {
      dialog.showErrorBox(
        '权限不足',
        '此应用需要 root 权限才能切换系统。\n请使用 sudo bootswitch 启动，或通过图形界面以 root 运行。'
      );
      app.quit();
      return;
    }
  } else {
    const isAdmin = await BootManager.isAdmin();
    if (!isAdmin) {
      dialog.showErrorBox(
        '权限不足',
        '此应用需要以管理员身份运行才能切换系统。\n请右键点击程序，选择"以管理员身份运行"。'
      );
      app.quit();
      return;
    }
  }

  createWindow();

  // 连接终端会话（由 CLI 传入）
  const sock = process.env.BOOTSWITCH_SESSION_SOCK;
  if (sock) {
    session = new GuiSessionClient(sock);
    session.onMessage = (msg: CliToGuiMessage) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      switch (msg.type) {
        case 'cli:select':
          mainWindow.webContents.send('gui-select', msg.index);
          break;
        case 'cli:confirm':
          mainWindow.webContents.send('gui-confirm', { index: msg.index, reboot: msg.reboot });
          break;
        case 'cli:cancel':
          mainWindow.webContents.send('gui-cancel');
          break;
        case 'cli:close':
          app.quit();
          break;
        default:
          break;
      }
    };
    session
      .connect()
      .then(() => {
        sendToCli({ type: 'gui:hello', pid: process.pid, version: app.getVersion() });
      })
      .catch(err => {
        console.error('无法连接终端会话: ' + ((err as Error).message || err));
      });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  sendToCli({ type: 'gui:closed', reason: 'quit' });
  session?.close();
});

/* ---------------- IPC：渲染进程 -> 主进程 ---------------- */

ipcMain.handle('get-boot-entries', async (): Promise<BootEntry[]> => {
  try {
    const entries = await BootManager.getBootEntries();
    return entries;
  } catch (error) {
    sendToCli({ type: 'gui:error', message: String((error as Error).message || error) });
    console.error('获取启动项失败:', error);
    throw error;
  }
});

ipcMain.handle('get-current-default', async (): Promise<string> => {
  try {
    return await BootManager.getCurrentDefault();
  } catch (error) {
    console.error('获取默认启动项失败:', error);
    throw error;
  }
});

ipcMain.handle('get-next-entry', async (): Promise<string | null> => {
  try {
    return await BootManager.getNextEntry();
  } catch (error) {
    console.error('获取下次启动项失败:', error);
    return null;
  }
});

ipcMain.handle('get-platform', async (): Promise<{ platform: string; bootloader: string | null; osName: string }> => {
  const osInfo = await BootManager.getOsInfo();
  return {
    platform: process.platform,
    bootloader: await BootManager.getBootloader(),
    osName: (osInfo && osInfo.name) || '',
  };
});

ipcMain.handle(
  'switch-system',
  async (_event, identifier: string, reboot: boolean = true): Promise<{ message: string; rebooted: boolean }> => {
    try {
      const result = await BootManager.switchToSystem(identifier, reboot);
      sendToCli({ type: 'gui:switch-done', ok: true, message: result.message, rebooted: result.rebooted });
      return result;
    } catch (error) {
      const message = String((error as Error).message || error);
      sendToCli({ type: 'gui:switch-error', message });
      console.error('切换系统失败:', error);
      throw error;
    }
  }
);

ipcMain.handle('close-app', () => {
  app.quit();
});

/* ---------------- 渲染进程事件 -> CLI（终端同步日志） ---------------- */

ipcMain.on('ui:loaded', (_e, payload: { entries: BootEntry[]; currentDefault: string; nextEntry: string | null }) => {
  sendToCli({
    type: 'gui:entries',
    entries: payload.entries,
    currentDefault: payload.currentDefault,
    nextEntry: payload.nextEntry,
    platform: process.platform,
    bootloader: null,
  });
});

ipcMain.on('ui:selection', (_e, index: number) => {
  sendToCli({ type: 'gui:selection', index, source: 'gui' });
});

ipcMain.on('ui:confirm-open', (_e, index: number) => {
  sendToCli({ type: 'gui:confirm-open', index, source: 'gui' });
});

ipcMain.on('ui:confirmed', (_e, payload: { index: number; title: string; reboot: boolean }) => {
  sendToCli({ type: 'gui:confirmed', ...payload, source: 'gui' });
});

ipcMain.on('ui:error', (_e, message: string) => {
  sendToCli({ type: 'gui:error', message });
});
