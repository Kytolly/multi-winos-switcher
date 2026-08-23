import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import { exec } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { BootManager, BootEntry } from './bootManager';

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    minWidth: 640,
    minHeight: 520,
    frame: false,
    resizable: true,
    transparent: false,
    backgroundColor: '#0078d7',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    },
    icon: path.join(__dirname, '../assets/icon.ico')
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/**
 * 注册 Win+R 快捷命令 bootswitch（写入 App Paths，幂等）。
 * 便携版通过 PORTABLE_EXECUTABLE_FILE 拿到真实 exe 路径。
 */
function registerRunAlias(): void {
  const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  if (!target) {
    return;
  }

  // 方式 1：App Paths（运行窗口的标准解析入口）
  const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\bootswitch.exe';
  exec('reg add "' + key + '" /ve /t REG_SZ /d "' + target + '" /f', (error) => {
    if (error) {
      console.error('注册 App Paths 别名失败:', error);
    } else {
      console.log('bootswitch App Paths 已注册 ->', target);
    }
  });

  // 方式 2：在 System32 写入 bootswitch.cmd（System32 在 PATH 中，Win+R 必能解析，双保险）
  try {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const cmdPath = path.join(systemRoot, 'System32', 'bootswitch.cmd');
    fs.writeFileSync(cmdPath, '@echo off\r\npowershell -NoProfile -Command "Start-Process -FilePath \'' + target + '\' -Verb RunAs"\r\n');
    console.log('bootswitch.cmd 已写入 ->', cmdPath);
  } catch (error) {
    console.error('写入 bootswitch.cmd 失败:', error);
  }
}

app.whenReady().then(async () => {
  const isAdmin = await BootManager.isAdmin();

  if (!isAdmin) {
    dialog.showErrorBox(
      '权限不足',
      '此应用需要以管理员身份运行才能切换系统。\n请右键点击程序，选择"以管理员身份运行"。'
    );
    app.quit();
    return;
  }

  registerRunAlias();
  createWindow();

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

ipcMain.handle('get-boot-entries', async (): Promise<BootEntry[]> => {
  return await BootManager.getBootEntries();
});

ipcMain.handle('switch-system', async (_event, id: string, mode: 'once' | 'default'): Promise<void> => {
  if (mode === 'default') {
    await BootManager.setDefault(id);
  } else {
    await BootManager.switchOnce(id);
  }
});

ipcMain.handle('close-app', () => {
  app.quit();
});
