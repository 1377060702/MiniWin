const api = window.mini;
const root = document.getElementById('root');
const view = document.getElementById('view');
const webWrap = document.getElementById('webWrap');
const emptyEl = document.getElementById('empty');

const btnBack = document.getElementById('btnBack');
const btnForward = document.getElementById('btnForward');
const btnHome = document.getElementById('btnHome');
const btnHistory = document.getElementById('btnHistory');
const btnAutoHide = document.getElementById('btnAutoHide');
const btnOpacity = document.getElementById('btnOpacity');
const btnTop = document.getElementById('btnTop');
const btnImmersive = document.getElementById('btnImmersive');
const btnMin = document.getElementById('btnMin');
const btnClose = document.getElementById('btnClose');

const opacityPanel = document.getElementById('opacityPanel');
const contentSlider = document.getElementById('contentSlider');
const bgSlider = document.getElementById('bgSlider');
const contentVal = document.getElementById('contentVal');
const bgVal = document.getElementById('bgVal');

const addressPanel = document.getElementById('addressPanel');
const addressInput = document.getElementById('addressInput');
const addressGo = document.getElementById('addressGo');

const urlInput = document.getElementById('urlInput');
const btnGo = document.getElementById('btnGo');
const quickRow = document.getElementById('quickRow');
const manageSites = document.getElementById('manageSites');
const addSite = document.getElementById('addSite');
const siteEditor = document.getElementById('siteEditor');
const siteEditorRows = document.getElementById('siteEditorRows');
const siteEditorError = document.getElementById('siteEditorError');
const addSiteRow = document.getElementById('addSiteRow');
const closeSiteEditor = document.getElementById('closeSiteEditor');
const cancelSiteEdit = document.getElementById('cancelSiteEdit');
const saveSites = document.getElementById('saveSites');

const progress = document.getElementById('progress');
const toastEl = document.getElementById('toast');
const immersiveExit = document.getElementById('immersiveExit');
const dragStrip = document.getElementById('dragStrip');
const historyPanel = document.getElementById('historyPanel');
const historyList = document.getElementById('historyList');
const clearHistory = document.getElementById('clearHistory');

let state = {
  url: '',
  quickSites: [],
  history: [],
  contentOpacity: 1,
  bgOpacity: 0.96,
  autoHide: true,
  alwaysOnTop: true,
  immersive: false,
};

let currentUrl = '';
let attached = false;
let ready = false;
let resizeActive = false;
let resizePointer = null;
let dragDepth = 0;
let toastTimer = null;
let immersiveHintTimer = null;
let videoFullscreen = false;
let immersiveBeforeVideo = false;
let lastHistoryUrl = '';
let lastHistoryTitle = '';

(async function init() {
  try {
    const saved = await api.getState();
    state = { ...state, ...(saved || {}) };
  } catch (e) {
    /* ignore */
  }
  applyVisuals();
  bindUI();
  watchWebview();

  api.onStateChanged((next) => {
    state = { ...state, ...(next || {}) };
    applyVisuals();
  });
  api.onCommand(handleCommand);

  if (state.url) {
    loadUrl(state.url, { silent: true });
  }
})();

function applyVisuals() {
  root.style.setProperty('--bg-a', Number(state.bgOpacity).toFixed(3));
  root.style.setProperty('--content-a', Number(state.contentOpacity).toFixed(3));
  btnAutoHide.classList.toggle('active', !!state.autoHide);
  btnTop.classList.toggle('active', !!state.alwaysOnTop);
  root.classList.toggle('immersive', !!state.immersive);

  contentSlider.value = String(Math.round(Number(state.contentOpacity) * 100));
  bgSlider.value = String(Math.round(Number(state.bgOpacity) * 100));
  contentVal.textContent = Math.round(Number(state.contentOpacity) * 100) + '%';
  bgVal.textContent = Math.round(Number(state.bgOpacity) * 100) + '%';
  renderQuickSites();
  renderHistory();
}

function renderQuickSites() {
  quickRow.replaceChildren();
  const sites = Array.isArray(state.quickSites) ? state.quickSites : [];
  sites.forEach((site) => {
    const button = document.createElement('button');
    button.className = 'quick';
    button.type = 'button';
    button.dataset.url = site.url;
    button.textContent = site.name;
    button.title = `${site.name} · ${site.url}`;
    quickRow.appendChild(button);
  });
}

function formatHistoryTime(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return date.toLocaleString('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit', hour12: false }
    : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function renderHistory() {
  historyList.replaceChildren();
  const entries = Array.isArray(state.history) ? state.history : [];
  clearHistory.disabled = entries.length === 0;
  btnHistory.classList.toggle('has-history', entries.length > 0);
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = '暂无历史记录';
    historyList.appendChild(empty);
    return;
  }
  entries.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'history-open';
    open.dataset.url = item.url;
    open.title = `${item.title}\n${item.url}`;

    const title = document.createElement('span');
    title.className = 'history-title';
    title.textContent = item.title;
    const url = document.createElement('span');
    url.className = 'history-url';
    url.textContent = item.url;
    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = formatHistoryTime(item.timestamp);
    open.append(title, url, time);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'history-remove';
    remove.dataset.historyId = item.id;
    remove.title = '删除这条记录';
    remove.textContent = '×';
    row.append(open, remove);
    historyList.appendChild(row);
  });
}

function hideHistory() {
  historyPanel.classList.add('hidden');
  btnHistory.classList.remove('active');
}

function showHistory() {
  opacityPanel.classList.add('hidden');
  hideAddress();
  renderHistory();
  historyPanel.classList.remove('hidden');
  btnHistory.classList.add('active');
}

function recordHistory(url, title = '') {
  if (!/^https?:\/\//i.test(String(url || ''))) return;
  const cleanTitle = String(title || '').trim();
  if (url === lastHistoryUrl && (!cleanTitle || cleanTitle === lastHistoryTitle)) return;
  lastHistoryUrl = url;
  if (cleanTitle) lastHistoryTitle = cleanTitle;
  api.addHistory({ url, title: cleanTitle || lastHistoryTitle });
}

function openSiteEditor(withNewRow = false) {
  hideHistory();
  opacityPanel.classList.add('hidden');
  hideAddress();
  siteEditorRows.replaceChildren();
  const sites = Array.isArray(state.quickSites) ? state.quickSites : [];
  sites.forEach((site) => appendSiteEditorRow(site));
  if (withNewRow || sites.length === 0) appendSiteEditorRow({ name: '', url: '' }, true);
  siteEditorError.textContent = '';
  siteEditor.classList.remove('hidden');
  api.setEditing(true);
  setTimeout(() => {
    const target = withNewRow ? siteEditorRows.lastElementChild : siteEditorRows.firstElementChild;
    const input = target && target.querySelector('input');
    if (input) input.focus();
  }, 0);
}

function appendSiteEditorRow(site = {}, focus = false) {
  if (siteEditorRows.children.length >= 20) {
    siteEditorError.textContent = '最多保存 20 个常用网站';
    return;
  }
  const row = document.createElement('div');
  row.className = 'site-edit-row';
  row.dataset.id = site.id || `site-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const nameLabel = document.createElement('label');
  nameLabel.className = 'site-field';
  nameLabel.textContent = '网站名称';
  const nameInput = document.createElement('input');
  nameInput.className = 'site-name';
  nameInput.maxLength = 30;
  nameInput.placeholder = '例如：B 站';
  nameInput.value = site.name || '';
  nameLabel.appendChild(nameInput);

  const urlLabel = document.createElement('label');
  urlLabel.className = 'site-field';
  urlLabel.textContent = '网站地址';
  const urlInputEl = document.createElement('input');
  urlInputEl.className = 'site-url';
  urlInputEl.placeholder = '例如：https://www.bilibili.com';
  urlInputEl.value = site.url || '';
  urlInputEl.spellcheck = false;
  urlLabel.appendChild(urlInputEl);

  const remove = document.createElement('button');
  remove.className = 'remove-site';
  remove.type = 'button';
  remove.title = '删除这个网站';
  remove.textContent = '×';
  remove.addEventListener('click', () => {
    row.remove();
    siteEditorError.textContent = '';
  });

  row.append(nameLabel, urlLabel, remove);
  siteEditorRows.appendChild(row);
  siteEditorError.textContent = '';
  if (focus) nameInput.focus();
}

function closeSiteEditorPanel() {
  siteEditor.classList.add('hidden');
  siteEditorError.textContent = '';
  api.setEditing(false);
}

function saveQuickSites() {
  const sites = [];
  const rows = [...siteEditorRows.querySelectorAll('.site-edit-row')];
  for (const row of rows) {
    const name = row.querySelector('.site-name').value.trim();
    const rawUrl = row.querySelector('.site-url').value.trim();
    if (!name && !rawUrl) continue;
    if (!name || !rawUrl) {
      siteEditorError.textContent = '每一行都要填写网站名称和地址，空行可删除';
      return;
    }
    const url = normalizeSiteUrl(rawUrl);
    if (!url) {
      siteEditorError.textContent = `“${name}”的地址无效，请输入 http 或 https 网址`;
      return;
    }
    sites.push({ id: row.dataset.id, name, url });
  }
  state.quickSites = sites;
  api.setQuickSites(sites);
  renderQuickSites();
  closeSiteEditorPanel();
  toast('常用网站已保存');
}

function normalizeSiteUrl(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href;
  } catch (e) {
    return '';
  }
}

function bindUI() {
  btnBack.addEventListener('click', goBack);
  btnForward.addEventListener('click', goForward);
  btnHome.addEventListener('click', goHome);
  btnHistory.addEventListener('click', (event) => {
    event.stopPropagation();
    if (historyPanel.classList.contains('hidden')) showHistory();
    else hideHistory();
  });
  historyList.addEventListener('click', (event) => {
    const remove = event.target.closest('.history-remove');
    if (remove) {
      api.removeHistory(remove.dataset.historyId || '');
      return;
    }
    const open = event.target.closest('.history-open');
    if (open && open.dataset.url) {
      hideHistory();
      loadUrl(open.dataset.url);
    }
  });
  clearHistory.addEventListener('click', () => {
    api.clearHistory();
    toast('历史记录已清空');
  });
  btnMin.addEventListener('click', () => api.minimize());
  btnClose.addEventListener('click', () => api.close());
  btnImmersive.addEventListener('click', () => setImmersive(true));
  immersiveExit.addEventListener('click', () => setImmersive(false));
  dragStrip.addEventListener('pointerenter', showImmersiveHint);
  dragStrip.addEventListener('pointermove', showImmersiveHint);
  immersiveExit.addEventListener('pointerenter', showImmersiveHint);

  btnAutoHide.addEventListener('click', () => {
    state.autoHide = !state.autoHide;
    api.setState({ autoHide: state.autoHide });
    applyVisuals();
    toast(state.autoHide ? '隐身已开启：鼠标移开自动隐藏' : '隐身已关闭');
  });

  btnTop.addEventListener('click', () => {
    state.alwaysOnTop = !state.alwaysOnTop;
    api.setState({ alwaysOnTop: state.alwaysOnTop });
    applyVisuals();
    toast(state.alwaysOnTop ? '已置顶' : '已取消置顶');
  });

  btnOpacity.addEventListener('click', (event) => {
    event.stopPropagation();
    hideHistory();
    opacityPanel.classList.toggle('hidden');
  });

  document.addEventListener('pointerdown', (event) => {
    if (!opacityPanel.classList.contains('hidden') &&
        !opacityPanel.contains(event.target) &&
        !btnOpacity.contains(event.target)) {
      opacityPanel.classList.add('hidden');
    }
    if (!historyPanel.classList.contains('hidden') &&
        !historyPanel.contains(event.target) &&
        !btnHistory.contains(event.target)) {
      hideHistory();
    }
  });

  contentSlider.addEventListener('input', () => {
    const value = Number(contentSlider.value) / 100;
    state.contentOpacity = value;
    contentVal.textContent = Math.round(value * 100) + '%';
    root.style.setProperty('--content-a', value.toFixed(3));
    api.setState({ contentOpacity: value });
  });

  bgSlider.addEventListener('input', () => {
    const value = Number(bgSlider.value) / 100;
    state.bgOpacity = value;
    bgVal.textContent = Math.round(value * 100) + '%';
    root.style.setProperty('--bg-a', value.toFixed(3));
    api.setState({ bgOpacity: value });
  });

  btnGo.addEventListener('click', submitFromEmpty);
  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitFromEmpty();
    }
  });

  quickRow.addEventListener('click', (event) => {
    const button = event.target.closest('.quick');
    if (button) loadUrl(button.dataset.url || '');
  });
  manageSites.addEventListener('click', () => openSiteEditor(false));
  addSite.addEventListener('click', () => openSiteEditor(true));
  addSiteRow.addEventListener('click', () => appendSiteEditorRow({}, true));
  closeSiteEditor.addEventListener('click', closeSiteEditorPanel);
  cancelSiteEdit.addEventListener('click', closeSiteEditorPanel);
  saveSites.addEventListener('click', saveQuickSites);

  addressGo.addEventListener('click', submitFromAddress);
  addressInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitFromAddress();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hideAddress();
    }
  });

  document.addEventListener('focusin', () => setTimeout(updateEditing, 0));
  document.addEventListener('focusout', () => setTimeout(updateEditing, 0));

  document.querySelectorAll('.rh').forEach((handle) => {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      resizeActive = true;
      resizePointer = {
        id: event.pointerId,
        dir: handle.dataset.dir || '',
        x: event.screenX,
        y: event.screenY,
      };
      try { handle.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      api.resizeStart(resizePointer);
    });
  });
  window.addEventListener('pointermove', (event) => {
    if (!resizeActive || !resizePointer || event.pointerId !== resizePointer.id) return;
    api.resizeMove({ x: event.screenX, y: event.screenY });
  }, true);
  window.addEventListener('pointerup', endResize, true);
  window.addEventListener('pointercancel', endResize, true);
  window.addEventListener('lostpointercapture', endResize, true);
  window.addEventListener('blur', endResize);

  window.addEventListener('dragenter', (event) => {
    event.preventDefault();
    dragDepth += 1;
    root.classList.add('dropping');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) root.classList.remove('dropping');
  });
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    try { event.dataTransfer.dropEffect = 'copy'; } catch (e) { /* ignore */ }
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    root.classList.remove('dropping');
    const data = event.dataTransfer;
    const picked = pickUrl(data.getData('text/uri-list')) || pickUrl(data.getData('text/plain'));
    if (picked) {
      loadUrl(picked);
    } else {
      toast('没有识别到网页链接');
    }
  });

  window.addEventListener('keydown', (event) => {
    const key = String(event.key || '').toLowerCase();
    if (event.ctrlKey && !event.alt && key === 'q') {
      event.preventDefault();
      api.close();
      return;
    }
    if (event.ctrlKey && !event.alt && key === 'l') {
      event.preventDefault();
      showAddress();
      return;
    }
    if (event.ctrlKey && !event.alt && key === 'r') {
      event.preventDefault();
      reloadPage();
      return;
    }
    if (event.key === 'Escape') {
      if (!siteEditor.classList.contains('hidden')) {
        closeSiteEditorPanel();
      } else if (!historyPanel.classList.contains('hidden')) {
        hideHistory();
      } else if (!addressPanel.classList.contains('hidden')) {
        hideAddress();
      } else if (!opacityPanel.classList.contains('hidden')) {
        opacityPanel.classList.add('hidden');
      } else if (state.immersive) {
        setImmersive(false);
      }
    }
  });
}

function updateEditing() {
  const el = document.activeElement;
  const editing = !siteEditor.classList.contains('hidden') ||
    (!!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'));
  api.setEditing(editing);
}

function submitFromEmpty() {
  const value = urlInput.value.trim();
  if (!value) {
    urlInput.focus();
    return;
  }
  loadUrl(value);
  urlInput.value = '';
  urlInput.blur();
}

function showAddress() {
  hideHistory();
  opacityPanel.classList.add('hidden');
  addressPanel.classList.remove('hidden');
  addressInput.value = currentUrl || state.url || '';
  setTimeout(() => {
    addressInput.focus();
    addressInput.select();
    api.setEditing(true);
  }, 0);
}

function hideAddress() {
  addressPanel.classList.add('hidden');
  addressInput.blur();
  api.setEditing(false);
}

function submitFromAddress() {
  const value = addressInput.value.trim();
  if (!value) {
    addressInput.focus();
    return;
  }
  loadUrl(value);
  hideAddress();
}

function normalizeInput(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  if (/^(javascript|data|blob):/i.test(text)) return '';
  if (/^https?:\/\//i.test(text)) return text;
  if (/^file:\/\//i.test(text)) return text;
  if (/^www\./i.test(text)) return 'https://' + text;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(text)) return 'https://' + text;
  return 'https://www.bing.com/search?q=' + encodeURIComponent(text);
}

function loadUrl(raw, options = {}) {
  const url = normalizeInput(raw);
  if (!url) {
    toast('这个链接不支持打开');
    return false;
  }
  currentUrl = url;
  hideHistory();
  state.url = url;
  api.setState({ url });

  emptyEl.classList.add('hidden');
  webWrap.classList.remove('hidden');

  if (!attached) {
    attached = true;
    view.setAttribute('src', url);
  } else {
    try {
      view.loadURL(url);
    } catch (e) {
      view.setAttribute('src', url);
    }
  }
  if (!options.silent) toast('已打开');
  return true;
}

function pickUrl(text) {
  if (!text) return '';
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^(https?:|file:)\/\//i.test(line) && line.indexOf('#') !== 0) || '';
}

function goHome() {
  hideAddress();
  hideHistory();
  opacityPanel.classList.add('hidden');
  if (!siteEditor.classList.contains('hidden')) closeSiteEditorPanel();
  if (state.immersive) setImmersive(false);
  try {
    if (attached) view.loadURL('about:blank');
  } catch (e) { /* ignore */ }
  attached = false;
  ready = false;
  currentUrl = '';
  state.url = '';
  api.setState({ url: '' });
  webWrap.classList.add('hidden');
  emptyEl.classList.remove('hidden');
  document.title = 'Microsoft Edge';
  lastHistoryUrl = '';
  lastHistoryTitle = '';
  updateNav();
  urlInput.blur();
  api.setEditing(false);
}

function goBack() {
  try {
    if (view.canGoBack()) view.goBack();
  } catch (e) { /* ignore */ }
}

function goForward() {
  try {
    if (view.canGoForward()) view.goForward();
  } catch (e) { /* ignore */ }
}

function reloadPage() {
  if (!attached) return;
  try { view.reload(); } catch (e) { /* ignore */ }
}

function updateNav() {
  try {
    btnBack.disabled = !attached || !view.canGoBack();
    btnForward.disabled = !attached || !view.canGoForward();
  } catch (e) {
    btnBack.disabled = true;
    btnForward.disabled = true;
  }
}

function syncNavigation(event) {
  updateNav();
  if (!attached || webWrap.classList.contains('hidden')) return;
  currentUrl = event.url || '';
  if (currentUrl && currentUrl !== 'about:blank') {
    state.url = currentUrl;
    api.setState({ url: currentUrl });
    let title = '';
    try { title = view.getTitle(); } catch (e) { /* ignore */ }
    recordHistory(currentUrl, title);
  }
}

function watchWebview() {
  view.addEventListener('dom-ready', () => {
    ready = true;
    updateNav();
  });
  view.addEventListener('did-navigate', syncNavigation);
  view.addEventListener('did-navigate-in-page', syncNavigation);
  view.addEventListener('did-start-loading', () => {
    progress.classList.add('on');
  });
  view.addEventListener('did-stop-loading', () => {
    progress.classList.remove('on');
    updateNav();
  });
  view.addEventListener('page-title-updated', (event) => {
    document.title = 'Microsoft Edge';
    recordHistory(currentUrl || event.url || '', event.title || '');
  });
  view.addEventListener('did-fail-load', (event) => {
    if (event.errorCode !== -3 && event.isMainFrame !== false) {
      toast('页面加载失败，试试别的链接');
    }
  });
}

function showImmersiveHint() {
  if (!state.immersive) return;
  root.classList.add('show-immersive-hint');
  clearTimeout(immersiveHintTimer);
  immersiveHintTimer = setTimeout(() => {
    root.classList.remove('show-immersive-hint');
  }, 2000);
}

function exitVideoFullscreen() {
  if (!attached) return;
  try {
    const result = view.executeJavaScript(`if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); }`, true);
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (e) { /* ignore */ }
}

function setImmersive(on, options = {}) {
  state.immersive = !!on;
  api.setState({ immersive: state.immersive });
  hideHistory();
  opacityPanel.classList.add('hidden');
  applyVisuals();
  clearTimeout(immersiveHintTimer);
  if (on) {
    showImmersiveHint();
  } else {
    root.classList.remove('show-immersive-hint');
    if (videoFullscreen && !options.fromVideo) {
      immersiveBeforeVideo = false;
      exitVideoFullscreen();
    }
  }
  if (!options.silent) toast(on ? '已铺满：只显示网页主体，Esc 退出' : '已退出铺满');
}

function handleCommand(command) {
  if (!command) return;
  if (command.type === 'open-url' && command.url) {
    loadUrl(command.url);
  } else if (command.type === 'address') {
    showAddress();
  } else if (command.type === 'escape') {
    if (!siteEditor.classList.contains('hidden')) closeSiteEditorPanel();
    else if (!historyPanel.classList.contains('hidden')) hideHistory();
    else if (!addressPanel.classList.contains('hidden')) hideAddress();
    else if (!opacityPanel.classList.contains('hidden')) opacityPanel.classList.add('hidden');
    else if (state.immersive) setImmersive(false);
  } else if (command.type === 'immersive-on') {
    setImmersive(true);
  } else if (command.type === 'video-fullscreen-on') {
    if (!videoFullscreen) immersiveBeforeVideo = !!state.immersive;
    videoFullscreen = true;
    setImmersive(true, { silent: true });
    toast('视频已在小窗内全屏');
  } else if (command.type === 'video-fullscreen-off') {
    const restore = immersiveBeforeVideo;
    videoFullscreen = false;
    immersiveBeforeVideo = false;
    setImmersive(restore, { silent: true, fromVideo: true });
  } else if (command.type === 'external-blocked') {
    toast('已拦截外部客户端唤起');
  } else if (command.type === 'reload') {
    reloadPage();
  }
}

function endResize(event) {
  if (!resizeActive) return;
  if (event && resizePointer && event.pointerId === resizePointer.id &&
      Number.isFinite(event.screenX) && Number.isFinite(event.screenY)) {
    api.resizeMove({ x: event.screenX, y: event.screenY });
  }
  resizeActive = false;
  resizePointer = null;
  api.resizeEnd();
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), 1600);
}
