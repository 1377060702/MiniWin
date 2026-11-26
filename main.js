const { app, BrowserWindow, ipcMain, screen, session, Menu, Tray, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

const MIN_WIDTH = 280;
const MIN_HEIGHT = 200;
const DEFAULT_WIDTH = 380;
const DEFAULT_HEIGHT = 560;
const HIDDEN_OPACITY = 0.01;
const WINDOW_TITLE = 'Microsoft Edge';
const HISTORY_LIMIT = 100;

let win = null;
let tray = null;
let state = null;
let stateFile = null;

let hidden = false;
let editing = false;
let fadeTimer = null;
let pollTimer = null;
let resizeSession = null;
let outsideSince = 0;
let saveTimer = null;
let appIcon = null;
let videoFullscreen = false;
let videoFullscreenBounds = null;
let normalBounds = null;
let lastExternalNotice = 0;

let quitting = false;

function resolveAppIcon() {
  const candidates = [];
  if (app.isPackaged) {
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
      candidates.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'icon.png'));
    }
    candidates.push(path.join(path.dirname(process.execPath), 'icon.png'));
  } else {
    candidates.push(path.join(__dirname, 'icon.png'));
  }
  candidates.push(path.join(__dirname, 'assets', 'icon.png'));
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const icon = nativeImage.createFromPath(file);
      if (!icon.isEmpty()) return icon;
    } catch (e) {
      /* try the next icon */
    }
  }
  return nativeImage.createEmpty();
}

function defaultQuickSites() {
  return [
    { id: 'bilibili', name: 'B 站', url: 'https://www.bilibili.com' },
    { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com' },
    { id: 'github', name: 'GitHub', url: 'https://github.com' },
    { id: 'zhihu', name: '知乎', url: 'https://www.zhihu.com' },
  ];
}

function sanitizeQuickSites(sites) {
  if (!Array.isArray(sites)) return defaultQuickSites();
  return sites.slice(0, 20).map((site, index) => {
    const name = String(site && site.name || '').trim().slice(0, 30);
    const rawUrl = String(site && site.url || '').trim();
    let url = '';
    try {
      const parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') url = parsed.href;
    } catch (e) {
      url = '';
    }
    if (!name || !url) return null;
    return {
      id: String(site && site.id || `site-${Date.now()}-${index}`).replace(/[^\w-]/g, '').slice(0, 64),
      name,
      url,
    };
  }).filter(Boolean);
}

function sanitizeHistory(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const result = [];
  for (const item of entries) {
    const rawUrl = String(item && item.url || '').trim();
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (e) {
      continue;
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    const timestamp = Number(item && item.timestamp);
    result.push({
      id: String(item && item.id || `history-${Date.now()}-${result.length}`).replace(/[^\w-]/g, '').slice(0, 80),
      title: String(item && item.title || '').trim().slice(0, 160) || parsed.hostname || parsed.href,
      url: parsed.href,
      timestamp: Number.isFinite(timestamp) && timestamp > 0 ? Math.round(timestamp) : Date.now(),
    });
    if (result.length >= HISTORY_LIMIT) break;
  }
  return result;
}

function defaultState() {
  return {
    bounds: null,
    url: '',
    quickSites: defaultQuickSites(),
    history: [],
    contentOpacity: 1,
    bgOpacity: 0.96,
    autoHide: true,
    alwaysOnTop: true,
    immersive: false,
  };
}

function loadState() {
  try {
    const raw = fs.readFileSync(stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    const merged = { ...defaultState(), ...parsed };
    merged.quickSites = sanitizeQuickSites(parsed.quickSites);
    merged.history = sanitizeHistory(parsed.history);
    return merged;
  } catch (e) {
    return defaultState();
  }
}

function saveStateNow() {
  try {
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8');
  } catch (e) {
    /* ignore */
  }
}

function scheduleSaveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveStateNow, 300);
}

function publicState() {
  return {
    url: state.url || '',
    quickSites: sanitizeQuickSites(state.quickSites),
    history: sanitizeHistory(state.history),
    contentOpacity: state.contentOpacity,
    bgOpacity: state.bgOpacity,
    autoHide: !!state.autoHide,
    alwaysOnTop: !!state.alwaysOnTop,
    immersive: !!state.immersive,
  };
}

function broadcastState() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('state:changed', publicState());
  }
  refreshTrayMenu();
}

function animateOpacity(target, duration = 120) {
  if (!win || win.isDestroyed()) return;
  if (fadeTimer) {
    clearInterval(fadeTimer);
    fadeTimer = null;
  }
  let current = 1;
  try {
    current = win.getOpacity();
  } catch (e) {
    current = 1;
  }
  if (duration <= 0 || Math.abs(current - target) < 0.005) {
    try { win.setOpacity(target); } catch (e) { /* ignore */ }
    return;
  }
  const start = current;
  const t0 = Date.now();
  fadeTimer = setInterval(() => {
    if (!win || win.isDestroyed()) {
      clearInterval(fadeTimer);
      fadeTimer = null;
      return;
    }
    const k = Math.min(1, (Date.now() - t0) / Math.max(1, duration));
    try { win.setOpacity(start + (target - start) * k); } catch (e) { /* ignore */ }
    if (k >= 1) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
  }, 16);
}

function hideWindow(force = false) {
  if (!win || win.isDestroyed()) return;
  if (!force && !state.autoHide) return;
  if (hidden) return;
  hidden = true;
  animateOpacity(HIDDEN_OPACITY, 0);
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  hidden = false;
  animateOpacity(1, 0);
  refreshTrayMenu();
}

function startAutoHideLoop() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !state) return;
    if (!state.autoHide) {
      outsideSince = 0;
      if (hidden) showWindow();
      return;
    }
    if (resizeSession) return;
    if (win.isMinimized() || !win.isVisible()) return;
    if (editing) {
      outsideSince = 0;
      if (hidden) showWindow();
      return;
    }
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    if (inside) {
      outsideSince = 0;
      if (hidden) showWindow();
    } else if (!hidden) {
      hideWindow();
    }
  }, 16);
}

function isBoundsVisible(bounds) {
  if (!bounds) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const overlapX = Math.max(0, Math.min(bounds.x + bounds.width, a.x + a.width) - Math.max(bounds.x, a.x));
    const overlapY = Math.max(0, Math.min(bounds.y + bounds.height, a.y + a.height) - Math.max(bounds.y, a.y));
    return overlapX >= 60 && overlapY >= 60;
  });
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  let bounds = state.bounds;
  if (!isBoundsVisible(bounds)) {
    bounds = {
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      x: area.x + area.width - DEFAULT_WIDTH - 24,
      y: area.y + 56,
    };
  }

  win = new BrowserWindow({
    title: WINDOW_TITLE,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    thickFrame: false,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    show: false,
    icon: appIcon || path.join(__dirname, 'assets', 'icon.png'),
    alwaysOnTop: !!state.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false,
      disableHtmlFullscreenWindowResize: true,
    },
  });

  normalBounds = { ...win.getBounds() };
  win.setTitle(WINDOW_TITLE);
  win.on('page-title-updated', (event) => {
    event.preventDefault();
    if (win && !win.isDestroyed()) win.setTitle(WINDOW_TITLE);
  });
  win.webContents.on('will-attach-webview', (event, webPreferences) => {
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.disableHtmlFullscreenWindowResize = true;
  });

  win.setAlwaysOnTop(!!state.alwaysOnTop, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    win.setOpacity(1);
    win.show();
  });

  const persistBounds = () => {
    if (!win || win.isDestroyed() || videoFullscreen || win.isFullScreen()) return;
    normalBounds = { ...win.getBounds() };
    state.bounds = { ...normalBounds };
    scheduleSaveState();
  };
  win.on('resize', persistBounds);
  win.on('move', persistBounds);

  win.on('closed', () => {
    win = null;
    videoFullscreen = false;
    videoFullscreenBounds = null;
    normalBounds = null;
  });

  win.on('minimize', () => {
    hidden = false;
    animateOpacity(1, 0);
  });

  win.on('restore', () => {
    win.setOpacity(1);
    hidden = false;
  });

  bindShortcuts(win.webContents);
}

function bindShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    if (input.control && !input.alt && !input.shift && key === 'q') {
      event.preventDefault();
      quitApp();
    }
  });
}

function startResize(data) {
  if (!win || win.isDestroyed()) return;
  stopResize();
  const dir = String(data && data.dir || '');
  if (!/^(n|s|e|w|ne|nw|se|sw)$/.test(dir)) return;
  const startPoint = screen.getCursorScreenPoint();
  resizeSession = {
    dir,
    startX: Number.isFinite(data && data.x) ? data.x : startPoint.x,
    startY: Number.isFinite(data && data.y) ? data.y : startPoint.y,
    base: win.getBounds(),
  };
  showWindow();
}

function moveResize(data) {
  if (!resizeSession || !win || win.isDestroyed() || !data) return;
  if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
  const { dir, startX, startY, base } = resizeSession;
  const dx = data.x - startX;
  const dy = data.y - startY;
  let x = base.x;
  let y = base.y;
  let w = base.width;
  let h = base.height;

  if (dir.includes('e')) w = base.width + dx;
  if (dir.includes('s')) h = base.height + dy;
  if (dir.includes('w')) {
    x = base.x + dx;
    w = base.width - dx;
  }
  if (dir.includes('n')) {
    y = base.y + dy;
    h = base.height - dy;
  }
  if (w < MIN_WIDTH) {
    if (dir.includes('w')) x = base.x + base.width - MIN_WIDTH;
    w = MIN_WIDTH;
  }
  if (h < MIN_HEIGHT) {
    if (dir.includes('n')) y = base.y + base.height - MIN_HEIGHT;
    h = MIN_HEIGHT;
  }
  win.setBounds({
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(w),
    height: Math.round(h),
  });
}

function stopResize() {
  if (resizeSession) {
    resizeSession = null;
    if (win && !win.isDestroyed()) {
      state.bounds = win.getBounds();
      scheduleSaveState();
    }
  }
  outsideSince = 0;
}

function refreshTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: hidden ? '显示迷你窗' : '隐藏迷你窗',
      click: () => (hidden ? showWindow() : hideWindow(true)),
    },
    { type: 'separator' },
    {
      label: '鼠标移开自动隐藏',
      type: 'checkbox',
      checked: !!state.autoHide,
      click: (item) => {
        state.autoHide = item.checked;
        if (!state.autoHide && hidden) showWindow();
        scheduleSaveState();
        broadcastState();
      },
    },
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: !!state.alwaysOnTop,
      click: (item) => {
        state.alwaysOnTop = item.checked;
        if (win) win.setAlwaysOnTop(state.alwaysOnTop, 'floating');
        scheduleSaveState();
        broadcastState();
      },
    },
    { type: 'separator' },
    { label: '退出', click: () => quitApp() },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  try {
    const icon = appIcon && !appIcon.isEmpty()
      ? appIcon
      : nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
    tray.setToolTip(WINDOW_TITLE);
    tray.on('click', () => (hidden ? showWindow() : hideWindow(true)));
    refreshTrayMenu();
  } catch (e) {
    tray = null;
  }
}

function quitApp() {
  quitting = true;
  saveStateNow();
  app.quit();
}

function setupIpc() {
  ipcMain.handle('state:get', () => publicState());

  ipcMain.on('state:set', (event, patch) => {
    if (!patch || typeof patch !== 'object') return;
    if (patch.contentOpacity !== undefined) state.contentOpacity = Math.max(0, Math.min(1, Number(patch.contentOpacity) || 0));
    if (patch.bgOpacity !== undefined) state.bgOpacity = Math.max(0, Math.min(1, Number(patch.bgOpacity) || 0));
    if (patch.url !== undefined) state.url = String(patch.url);
    if (patch.autoHide !== undefined) {
      state.autoHide = !!patch.autoHide;
      if (!state.autoHide && hidden) showWindow();
    }
    if (patch.alwaysOnTop !== undefined) {
      state.alwaysOnTop = !!patch.alwaysOnTop;
      if (win) win.setAlwaysOnTop(state.alwaysOnTop, 'floating');
    }
    if (patch.immersive !== undefined) state.immersive = !!patch.immersive;
    scheduleSaveState();
  });

  ipcMain.on('ui:editing', (event, value) => {
    editing = !!value;
    if (editing && hidden) showWindow();
  });

  ipcMain.on('quick-sites:set', (event, sites) => {
    state.quickSites = sanitizeQuickSites(sites);
    scheduleSaveState();
    broadcastState();
  });

  ipcMain.on('history:add', (event, item) => {
    const entry = sanitizeHistory([{
      id: `history-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title: item && item.title,
      url: item && item.url,
      timestamp: Date.now(),
    }])[0];
    if (!entry) return;
    state.history = [entry, ...sanitizeHistory(state.history).filter((old) => old.url !== entry.url)].slice(0, HISTORY_LIMIT);
    scheduleSaveState();
    broadcastState();
  });

  ipcMain.on('history:remove', (event, id) => {
    const target = String(id || '');
    state.history = sanitizeHistory(state.history).filter((item) => item.id !== target);
    scheduleSaveState();
    broadcastState();
  });

  ipcMain.on('history:clear', () => {
    state.history = [];
    scheduleSaveState();
    broadcastState();
  });

  ipcMain.on('win:minimize', () => {
    if (win) win.minimize();
  });

  ipcMain.on('win:close', () => quitApp());

  ipcMain.on('win:toggle-top', () => {
    state.alwaysOnTop = !state.alwaysOnTop;
    if (win) win.setAlwaysOnTop(state.alwaysOnTop, 'floating');
    scheduleSaveState();
    broadcastState();
  });

  ipcMain.on('win:resize-start', (event, data) => startResize(data));
  ipcMain.on('win:resize-move', (event, data) => moveResize(data));
  ipcMain.on('win:resize-end', () => stopResize());
}

function isAllowedNavigation(url) {
  return /^(https?:|file:)\/\//i.test(url) || url === 'about:blank';
}

function notifyExternalBlocked(rawUrl) {
  const now = Date.now();
  if (now - lastExternalNotice < 1200) return;
  lastExternalNotice = now;
  if (!win || win.isDestroyed()) return;
  const scheme = String(rawUrl || '').split(':')[0].toLowerCase() || '外部';
  win.webContents.send('cmd', { type: 'external-blocked', scheme });
}

function setupWebviewSession() {
  const miniSession = session.fromPartition('persist:miniwin');
  miniSession.setPermissionCheckHandler((webContents, permission) => permission !== 'openExternal');
  miniSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission === 'openExternal') {
      notifyExternalBlocked(details && (details.externalURL || details.requestingUrl));
      callback(false);
      return;
    }
    callback(true);
  });
}

function leaveVideoFullscreen() {
  if (!win || win.isDestroyed()) return;
  const bounds = videoFullscreenBounds || normalBounds;
  videoFullscreen = false;
  videoFullscreenBounds = null;
  if (win.isFullScreen()) win.setFullScreen(false);
  if (bounds && isBoundsVisible(bounds)) {
    win.setBounds(bounds);
    normalBounds = { ...bounds };
    state.bounds = { ...bounds };
    scheduleSaveState();
  }
  win.webContents.send('cmd', { type: 'video-fullscreen-off' });
  animateOpacity(hidden ? HIDDEN_OPACITY : 1, 0);
}

function setupWebviewGuestHandlers() {
  app.on('web-contents-created', (event, contents) => {
    if (contents.getType() !== 'webview') return;
    bindShortcuts(contents);

    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedNavigation(url) && url !== 'about:blank') {
        if (win && !win.isDestroyed()) win.webContents.send('cmd', { type: 'open-url', url });
      } else if (url !== 'about:blank') {
        notifyExternalBlocked(url);
      }
      return { action: 'deny' };
    });

    contents.on('will-navigate', (event, url) => {
      if (isAllowedNavigation(url)) return;
      event.preventDefault();
      notifyExternalBlocked(url);
    });

    contents.on('before-input-event', (evt, input) => {
      if (input.type !== 'keyDown') return;
      const key = String(input.key || '').toLowerCase();
      if (input.control && !input.alt && key === 'l') {
        evt.preventDefault();
        if (win) win.webContents.send('cmd', { type: 'address' });
      }
      if (input.control && !input.alt && key === 'r') {
        evt.preventDefault();
        if (win) win.webContents.send('cmd', { type: 'reload' });
      }
      if (input.key === 'Escape') {
        if (win) win.webContents.send('cmd', { type: 'escape' });
      }
    });

    contents.on('enter-html-full-screen', () => {
      if (!win || win.isDestroyed()) return;
      if (!videoFullscreen) videoFullscreenBounds = normalBounds ? { ...normalBounds } : { ...win.getBounds() };
      videoFullscreen = true;
      if (win.isFullScreen()) win.setFullScreen(false);
      if (videoFullscreenBounds && isBoundsVisible(videoFullscreenBounds)) win.setBounds(videoFullscreenBounds);
      win.webContents.send('cmd', { type: 'video-fullscreen-on' });
      animateOpacity(hidden ? HIDDEN_OPACITY : 1, 0);
    });

    contents.on('leave-html-full-screen', leaveVideoFullscreen);
    contents.on('destroyed', () => {
      if (videoFullscreen) leaveVideoFullscreen();
    });
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(() => {
    stateFile = path.join(app.getPath('userData'), 'miniwin-state.json');
    state = loadState();
    appIcon = resolveAppIcon();
    Menu.setApplicationMenu(null);
    setupIpc();
    setupWebviewSession();
    setupWebviewGuestHandlers();
    createWindow();
    createTray();
    startAutoHideLoop();

    try {
      globalShortcut.register('Ctrl+Alt+M', () => {
        if (!win) return;
        if (hidden || !win.isVisible() || win.isMinimized()) showWindow();
        else hideWindow(true);
      });
    } catch (e) {
      /* ignore */
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    saveStateNow();
  });

  app.on('will-quit', () => {
    if (pollTimer) clearInterval(pollTimer);
    if (fadeTimer) clearInterval(fadeTimer);
    resizeSession = null;
    globalShortcut.unregisterAll();
  });
}
