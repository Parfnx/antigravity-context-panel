// BEGIN LOCAL CONTEXT PANEL
;
/* Main-process IPC helpers for scanning local rules/memories and opening customization files safely. */
;(() => {
  'use strict';
  if (global.__agyCtxPanelMainInstalled) return;
  global.__agyCtxPanelMainInstalled = true;

  const { ipcMain, shell } = require('electron');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');

  const BLOCKED_EXTS = new Set(['.exe', '.bat', '.cmd', '.ps1', '.vbs', '.js', '.msi', '.com', '.scr']);

  function assertOrigin(event) {
    const sf = event?.senderFrame;
    const sender = event?.sender;
    if (
      !sf ||
      sf.parent ||
      (sender?.mainFrame && sf !== sender.mainFrame) ||
      sender?.getType?.() === 'webview' ||
      !/^https:\/\/127\.0\.0\.1:\d+\//.test(sf.url || '')
    ) {
      throw new Error('Unsupported ctx-panel origin');
    }
  }

  function toLocalPath(rawPath) {
    let p = String(rawPath || '').trim();
    if (!p) return '';
    if (p.startsWith('file:///')) {
      try {
        p = decodeURIComponent(p.slice(8));
        if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
        p = p.replace(/\//g, path.sep);
      } catch {}
    }
    return path.resolve(p);
  }

  ipcMain.removeHandler('ctx-panel:scan-local');
  ipcMain.handle('ctx-panel:scan-local', async (event) => {
    assertOrigin(event);
    const home = os.homedir();
    const localRules = [];
    const ruleCandidates = [
      { title: 'Global GEMINI.md (~/.gemini/config)', file: path.join(home, '.gemini', 'config', 'GEMINI.md'), scope: 'global' },
      { title: 'User GEMINI.md (~/.gemini)', file: path.join(home, '.gemini', 'GEMINI.md'), scope: 'global' },
    ];
    for (const c of ruleCandidates) {
      try {
        if (fs.existsSync(c.file) && fs.statSync(c.file).isFile()) {
          const content = fs.readFileSync(c.file, 'utf8');
          localRules.push({ title: c.title, filePath: c.file, scope: c.scope, content });
        }
      } catch {}
    }
    return { rules: localRules };
  });

  ipcMain.removeHandler('ctx-panel:open-path');
  ipcMain.handle('ctx-panel:open-path', async (event, payload) => {
    assertOrigin(event);
    const target = toLocalPath(payload?.filePath);
    if (!target || !fs.existsSync(target)) {
      return { ok: false, error: 'File not found on disk' };
    }
    const ext = path.extname(target).toLowerCase();
    if (BLOCKED_EXTS.has(ext)) {
      return { ok: false, error: `Refused to open executable extension: ${ext}` };
    }
    const errMsg = await shell.openPath(target);
    return errMsg ? { ok: false, error: errMsg } : { ok: true, path: target };
  });

  ipcMain.removeHandler('ctx-panel:open-gemini-dir');
  ipcMain.handle('ctx-panel:open-gemini-dir', async (event, payload) => {
    assertOrigin(event);
    const home = os.homedir();
    const sub = payload?.sub === 'config' ? path.join('.gemini', 'config') : path.join('.gemini', 'antigravity');
    const dir = path.join(home, sub);
    const fallback = path.join(home, '.gemini');
    const target = fs.existsSync(dir) ? dir : fallback;
    const errMsg = await shell.openPath(target);
    return errMsg ? { ok: false, error: errMsg } : { ok: true, path: target };
  });
})();
// END LOCAL CONTEXT PANEL
