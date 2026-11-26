const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const pages = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const page = pages.find((item) => item.url.includes('/renderer/index.html'));
  if (!page) throw new Error('找不到迷你窗渲染页面');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let sequence = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };

  const check = (name, condition, detail = '') => {
    if (!condition) throw new Error(`验证失败：${name} ${detail}`);
    console.log(`PASS ${name}${detail ? ` - ${detail}` : ''}`);
  };

  const waitFor = async (name, predicate, timeout = 12000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await predicate()) return;
      await sleep(250);
    }
    throw new Error(`等待超时：${name}`);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await sleep(1000);

  check('主界面加载', await evaluate(`!!document.querySelector('#root')`));

  if (process.env.MINIWIN_DEFAULT_ONLY === '1') {
    const initial = await evaluate(`window.mini.getState()`);
    check('成品默认主页和常用网站', !initial.url && initial.autoHide && initial.quickSites.length === 4 && initial.quickSites[0].name === 'B 站');
    check('成品主页默认显示', await evaluate(`!document.querySelector('#empty').classList.contains('hidden') && document.querySelector('#webWrap').classList.contains('hidden') && document.querySelectorAll('#quickRow .quick').length === 4`));
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const finalShot = path.join(__dirname, '..', 'assets', 'miniwin-final.png');
    fs.writeFileSync(finalShot, Buffer.from(shot.data, 'base64'));
    console.log(`SCREENSHOT ${finalShot}`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await sleep(700);
    ws.close();
    return;
  }

  if (process.env.MINIWIN_PERSIST_ONLY === '1') {
    const restored = await evaluate(`window.mini.getState()`);
    check('重启后恢复常用网站', restored.quickSites.length === 2 && restored.quickSites[0].name === '示例一站' && restored.quickSites[1].url.includes('example.org'));
    check('重启后主页显示已保存网站', await evaluate(`[...document.querySelectorAll('#quickRow .quick')].map((el) => el.textContent).join(',') === '示例一站,示例二站'`));
    check('重启后保留历史记录', restored.history.length >= 1 && restored.history.every((item) => /^https?:\/\//.test(item.url)));
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await sleep(700);
    ws.close();
    return;
  }

  if (process.env.MINIWIN_NATIVE_FULLSCREEN_ONLY === '1') {
    await evaluate(`(() => {
      const autoHide = document.querySelector('#btnAutoHide');
      if (autoHide.classList.contains('active')) autoHide.click();
      const dt = new DataTransfer();
      dt.setData('text/uri-list', 'https://example.com/');
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('原生全屏测试页', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.com'));
    await sleep(1500);
    const guestScript = `
      document.body.innerHTML = '<video id="testVideo" controls width="320" height="180" style="background:#000;width:100%;height:100%"></video>';
      document.getElementById('testVideo').requestFullscreen();
    `;
    await evaluate(`document.querySelector('#view').executeJavaScript(${JSON.stringify(guestScript)}, true)`);
    await waitFor('原生视频全屏就绪', async () => {
      const fullscreen = await evaluate(`document.querySelector('#view').executeJavaScript('!!document.fullscreenElement')`);
      return fullscreen && await evaluate(`document.querySelector('#root').classList.contains('immersive')`);
    });
    await evaluate(`(() => {
      const content = document.querySelector('#contentSlider');
      content.value = '55';
      content.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#btnAutoHide').click();
    })()`);
    console.log('NATIVE_FULLSCREEN_READY');
    ws.close();
    return;
  }

  if (process.env.MINIWIN_DOUYIN_ONLY === '1') {
    await evaluate(`(() => {
      const autoHide = document.querySelector('#btnAutoHide');
      if (autoHide.classList.contains('active')) autoHide.click();
      const dt = new DataTransfer();
      dt.setData('text/uri-list', 'https://www.douyin.com/');
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    await waitFor('打开真实抖音网站', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('douyin.com'), 20000);
    await sleep(10000);
    const result = await evaluate(`(async () => ({
      url: document.querySelector('#view').getURL(),
      title: document.title,
      visible: !document.querySelector('#webWrap').classList.contains('hidden'),
      history: (await window.mini.getState()).history.map((item) => item.url)
    }))()`);
    check('真实抖音网页保持打开', result.visible && result.url.includes('douyin.com'), result.url);
    check('抖音网页下 Alt+Tab 标题固定', result.title === 'Microsoft Edge');
    check('抖音外部协议不写入历史', result.history.every((url) => !url.startsWith('bytedance:')));
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const target = path.join(__dirname, '..', 'assets', 'miniwin-douyin.png');
    fs.writeFileSync(target, Buffer.from(shot.data, 'base64'));
    console.log(`SCREENSHOT ${target}`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await sleep(700);
    ws.close();
    return;
  }

  await evaluate(`(() => {
    const autoHide = document.querySelector('#btnAutoHide');
    if (autoHide.classList.contains('active')) autoHide.click();
    const top = document.querySelector('#btnTop');
    if (!top.classList.contains('active')) top.click();
  })()`);

  await evaluate(`document.querySelector('#btnHome').click()`);
  await sleep(200);
  await evaluate(`document.querySelector('#manageSites').click()`);
  await evaluate(`(() => {
    document.querySelectorAll('#siteEditorRows .remove-site').forEach((button) => button.click());
    document.querySelector('#addSiteRow').click();
    document.querySelector('#addSiteRow').click();
    const rows = [...document.querySelectorAll('#siteEditorRows .site-edit-row')];
    const values = [
      ['示例一站', 'https://example.com/'],
      ['示例二站', 'https://example.org/'],
    ];
    rows.forEach((row, index) => {
      row.querySelector('.site-name').value = values[index][0];
      row.querySelector('.site-url').value = values[index][1];
    });
    document.querySelector('#saveSites').click();
  })()`);
  await sleep(350);
  const quickSites = await evaluate(`({
    names: [...document.querySelectorAll('#quickRow .quick')].map((el) => el.textContent),
    urls: [...document.querySelectorAll('#quickRow .quick')].map((el) => el.dataset.url),
    editorClosed: document.querySelector('#siteEditor').classList.contains('hidden')
  })`);
  check('常用网站新增、改名、改网址和删除',
    quickSites.names.length === 2 && quickSites.names[0] === '示例一站' && quickSites.names[1] === '示例二站' &&
    quickSites.urls[0].includes('example.com') && quickSites.urls[1].includes('example.org') && quickSites.editorClosed,
    quickSites.names.join(' / '));
  const savedSites = await evaluate(`window.mini.getState()`);
  check('常用网站写入持久状态', savedSites.quickSites.length === 2 && savedSites.quickSites[0].name === '示例一站');

  const dropResult = await evaluate(`(() => {
    const dt = new DataTransfer();
    dt.setData('text/uri-list', 'https://example.com/');
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return !document.querySelector('#webWrap').classList.contains('hidden');
  })()`);
  check('拖入链接后显示网页', dropResult);
  await sleep(2500);
  const loadedUrl = await evaluate(`document.querySelector('#view').getURL()`);
  check('网页加载', loadedUrl.includes('example.com'), loadedUrl);

  const navigate = async (url, host) => {
    await evaluate(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true, cancelable: true }));
      const input = document.querySelector('#addressInput');
      input.value = '${url}';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`打开 ${host}`, async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes(host));
    check('地址栏打开网页', (await evaluate(`document.querySelector('#view').getURL()`)).includes(host), host);
  };
  await navigate('https://example.org/', 'example.org');
  await navigate('https://example.net/', 'example.net');
  check('网页打开后窗口标题固定', (await evaluate(`document.title`)) === 'Microsoft Edge');

  await evaluate(`document.querySelector('#view').executeJavaScript("window.location.href = 'bytedance://miniwin-test';", true).catch(() => {})`);
  await sleep(800);
  check('拦截 bytedance 外部协议', (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.net'));
  check('外部协议拦截提示', (await evaluate(`document.querySelector('#toast').textContent`)).includes('已拦截外部客户端'));
  check('外部协议不写入历史', await evaluate(`window.mini.getState().then((s) => s.history.every((item) => !item.url.startsWith('bytedance:')))`));

  await evaluate(`document.querySelector('#btnBack').click()`);
  await waitFor('后退到 example.org', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.org'));
  check('后退按钮返回上一页', (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.org'));
  await evaluate(`document.querySelector('#btnBack').click()`);
  await waitFor('后退到 example.com', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.com'));
  check('后退按钮连续返回', (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.com'));
  await evaluate(`document.querySelector('#btnForward').click()`);
  await waitFor('前进到 example.org', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.org'));
  check('前进按钮恢复下一页', (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.org'));
  await evaluate(`document.querySelector('#btnForward').click()`);
  await waitFor('前进到 example.net', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.net'));
  check('前进按钮连续前进', (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.net'));

  await waitFor('历史记录生成', async () => (await evaluate(`window.mini.getState()`)).history.length >= 3);
  await evaluate(`document.querySelector('#btnHistory').click()`);
  await sleep(200);
  const historyBefore = await evaluate(`(async () => {
    const saved = await window.mini.getState();
    return {
      visible: !document.querySelector('#historyPanel').classList.contains('hidden'),
      rows: document.querySelectorAll('#historyList .history-item').length,
      firstUrl: document.querySelector('#historyList .history-open').dataset.url,
      count: saved.history.length
    };
  })()`);
  check('顶部历史记录列表', historyBefore.visible && historyBefore.rows >= 3 && historyBefore.count >= 3, `${historyBefore.rows} 条`);
  await evaluate(`document.querySelector('#historyList .history-remove').click()`);
  await waitFor('删除单条历史', async () => (await evaluate(`window.mini.getState()`)).history.length === historyBefore.count - 1);
  check('删除单条历史记录', await evaluate(`window.mini.getState().then((s) => s.history.every((item) => item.url !== ${JSON.stringify(historyBefore.firstUrl)}))`));
  await evaluate(`document.querySelector('#clearHistory').click()`);
  await waitFor('清空历史', async () => (await evaluate(`window.mini.getState()`)).history.length === 0);
  check('一键清空历史和空状态', await evaluate(`document.querySelector('#historyList .history-empty')?.textContent === '暂无历史记录' && document.querySelector('#clearHistory').disabled`));
  await evaluate(`document.querySelector('#btnHistory').click()`);

  await evaluate(`document.querySelector('#btnHome').click()`);
  await sleep(400);
  const homeState = await evaluate(`({
    empty: !document.querySelector('#empty').classList.contains('hidden'),
    webHidden: document.querySelector('#webWrap').classList.contains('hidden'),
    backDisabled: document.querySelector('#btnBack').disabled,
    forwardDisabled: document.querySelector('#btnForward').disabled,
    saved: window.mini.getState()
  })`);
  check('主页按钮返回内置主页', homeState.empty && homeState.webHidden && homeState.backDisabled && homeState.forwardDisabled && !homeState.saved.url);

  await evaluate(`document.querySelector('#quickRow .quick').click()`);
  await waitFor('常用网站按钮打开网页', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.com'));
  check('常用网站按钮使用编辑后的网址', (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.com'));
  await evaluate(`document.querySelector('#btnHome').click()`);
  await sleep(250);

  await evaluate(`(() => {
    const content = document.querySelector('#contentSlider');
    content.value = '55';
    content.dispatchEvent(new Event('input', { bubbles: true }));
    const bg = document.querySelector('#bgSlider');
    bg.value = '65';
    bg.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const opacity = await evaluate(`window.mini.getState()`);
  check('内容透明度', Math.abs(opacity.contentOpacity - 0.55) < 0.001);
  const foregroundOpacity = await evaluate(`({
    titlebar: getComputedStyle(document.querySelector('#titlebar')).opacity,
    home: getComputedStyle(document.querySelector('.drop-card')).opacity
  })`);
  check('顶部按钮和主页内容同步透明度', Math.abs(Number(foregroundOpacity.titlebar) - 0.55) < 0.001 && Math.abs(Number(foregroundOpacity.home) - 0.55) < 0.001,
    `工具栏 ${foregroundOpacity.titlebar}，主页 ${foregroundOpacity.home}`);
  check('背景透明度', Math.abs(opacity.bgOpacity - 0.65) < 0.001);

  await evaluate(`document.querySelector('#quickRow .quick').click()`);
  await waitFor('透明度测试页加载', async () => (await evaluate(`document.querySelector('#view').getURL()`)).includes('example.com'));
  await evaluate(`document.querySelector('#btnImmersive').click()`);
  await sleep(250);
  const immersive = await evaluate(`({
    active: document.querySelector('#root').classList.contains('immersive'),
    titlebar: getComputedStyle(document.querySelector('#titlebar')).display,
    stagePadding: getComputedStyle(document.querySelector('#stage')).padding
  })`);
  check('铺满模式隐藏工具栏', immersive.active && immersive.titlebar === 'none' && immersive.stagePadding === '0px');

  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(200);
  check('Esc 退出铺满', !(await evaluate(`document.querySelector('#root').classList.contains('immersive')`)));

  const nativeBefore = await evaluate(`({ width: innerWidth, height: innerHeight })`);
  const guestFullscreenScript = `
    document.body.innerHTML = '<video id="testVideo" controls width="320" height="180" style="background:#000;width:100%;height:100%"></video>';
    document.getElementById('testVideo').requestFullscreen();
  `;
  await evaluate(`document.querySelector('#view').executeJavaScript(${JSON.stringify(guestFullscreenScript)}, true)`);
  await waitFor('视频进入小窗全屏', async () => {
    const guestFullscreen = await evaluate(`document.querySelector('#view').executeJavaScript('!!document.fullscreenElement')`);
    return guestFullscreen && await evaluate(`document.querySelector('#root').classList.contains('immersive')`);
  }, 8000);
  const nativeDuring = await evaluate(`({ width: innerWidth, height: innerHeight })`);
  check('视频全屏不改变迷你窗尺寸', Math.abs(nativeDuring.width - nativeBefore.width) <= 2 && Math.abs(nativeDuring.height - nativeBefore.height) <= 2,
    `${nativeBefore.width}x${nativeBefore.height} -> ${nativeDuring.width}x${nativeDuring.height}`);
  check('视频全屏保持内容透明度', Math.abs(Number(await evaluate(`getComputedStyle(document.querySelector('#webWrap')).opacity`)) - 0.55) < 0.001);
  check('全屏提示初始显示', await evaluate(`document.querySelector('#root').classList.contains('show-immersive-hint')`));
  await sleep(2300);
  check('全屏提示 2 秒后消失', await evaluate(`!document.querySelector('#root').classList.contains('show-immersive-hint') && getComputedStyle(document.querySelector('#immersiveExit')).opacity === '0'`));
  await evaluate(`document.querySelector('#dragStrip').dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }))`);
  check('移到顶部重新显示提示', await evaluate(`document.querySelector('#root').classList.contains('show-immersive-hint')`));
  await sleep(2100);
  check('再次自动隐藏提示', await evaluate(`!document.querySelector('#root').classList.contains('show-immersive-hint')`));
  await evaluate(`document.querySelector('#immersiveExit').click()`);
  await waitFor('退出视频全屏', async () => {
    const guestFullscreen = await evaluate(`document.querySelector('#view').executeJavaScript('!!document.fullscreenElement')`);
    return !guestFullscreen && await evaluate(`!document.querySelector('#root').classList.contains('immersive')`);
  }, 8000);
  const nativeAfter = await evaluate(`({ width: innerWidth, height: innerHeight })`);
  check('退出视频全屏恢复窗口', Math.abs(nativeAfter.width - nativeBefore.width) <= 2 && Math.abs(nativeAfter.height - nativeBefore.height) <= 2);
  await sleep(500);
  await send('Page.bringToFront');

  await evaluate(`(() => {
    const content = document.querySelector('#contentSlider');
    content.value = '100';
    content.dispatchEvent(new Event('input', { bubbles: true }));
    const bg = document.querySelector('#bgSlider');
    bg.value = '96';
    bg.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  const beforeResize = await evaluate(`({ width: innerWidth, height: innerHeight, handle: (() => { const r = document.querySelector('.rh.se').getBoundingClientRect(); return { x: r.x + 5, y: r.y + 5 }; })() })`);
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: beforeResize.handle.x, y: beforeResize.handle.y,
    button: 'left', buttons: 1, clickCount: 1,
  });
  await sleep(150);
  await send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: beforeResize.handle.x + 80, y: beforeResize.handle.y + 50,
    button: 'left', buttons: 1,
  });
  await sleep(250);
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: beforeResize.handle.x + 80, y: beforeResize.handle.y + 50,
    button: 'left', buttons: 0, clickCount: 1,
  });
  await sleep(300);
  const afterResize = await evaluate(`({ width: innerWidth, height: innerHeight })`);
  check('右下角调整窗口大小', afterResize.width >= beforeResize.width + 60 && afterResize.height >= beforeResize.height + 35,
    `${beforeResize.width}x${beforeResize.height} -> ${afterResize.width}x${afterResize.height}`);

  await evaluate(`document.querySelector('#btnHome').click()`);
  await sleep(350);
  const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const target = path.join(__dirname, '..', 'assets', 'miniwin-verified.png');
  fs.writeFileSync(target, Buffer.from(screenshot.data, 'base64'));
  console.log(`SCREENSHOT ${target}`);

  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true, cancelable: true }))`);
  await sleep(1000);
  let closed = false;
  try {
    await fetch('http://127.0.0.1:9222/json/list', { signal: AbortSignal.timeout(1500) });
  } catch (error) {
    closed = true;
  }
  check('Ctrl+Q 关闭软件', closed);

  ws.close();
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
