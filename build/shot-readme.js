'use strict';
/**
 * QCL 电脑版 · README 截图抓取
 *
 * 用真实主进程 IPC + 真实用户数据（Documents\QCL）渲染当前界面，逐页截图到 .github/images/。
 * 只读真实数据；窗口 show:false 不抢焦点。
 *
 * 用法：node build/shot-readme.js [页面id ...]
 * 默认：home versionlist download versionsetting setting server toolbox
 */
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.github', 'images');
fs.mkdirSync(OUT, { recursive: true });

const PAGES = process.argv.slice(2).length ? process.argv.slice(2) : ['home', 'versionlist', 'download', 'versionsetting', 'setting', 'server', 'toolbox'];

const innerScript = path.join(__dirname, '_shot-readme-inner.js');
fs.writeFileSync(
  innerScript,
  `'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const ROOT = ${JSON.stringify(ROOT)};
const OUT = ${JSON.stringify(OUT)};
const PAGES = ${JSON.stringify(PAGES)};
const HOME = path.join(os.homedir(), 'Documents', 'QCL');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[shot]', ...a);

protocol.registerSchemesAsPrivileged([{ scheme: 'qcl', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

app.whenReady().then(async () => {
  const RENDERER = path.join(ROOT, 'src', 'renderer');
  protocol.handle('qcl', async (req) => {
    try {
      const u = new URL(req.url);
      let rel = decodeURIComponent(u.pathname || '');
      if (rel.startsWith('/')) rel = rel.slice(1);
      if (!rel) rel = 'index.html';
      const target = path.normalize(path.join(RENDERER, rel));
      if (target !== RENDERER && !target.startsWith(RENDERER + path.sep)) return new Response('403', { status: 403 });
      const r = await net.fetch(pathToFileURL(target).toString());
      if (r.ok || r.status !== 404) return r;
      return new Response('404', { status: 404 });
    } catch (e) {
      return new Response('404 ' + String(e && e.message || e), { status: 404 });
    }
  });

  const { Settings } = require(path.join(ROOT, 'src', 'main', 'settings.js'));
  const settings = new Settings({ documentsDir: path.dirname(HOME), homeOverride: HOME });
  settings.load();
  const ipcMod = require(path.join(ROOT, 'src', 'main', 'ipc.js'));
  ipcMod.initContext({ settings });
  ipcMod.registerIpc();

  const win = new BrowserWindow({
    width: 1600, height: 900, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'index.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false,
    },
  });
  win.webContents.setBackgroundThrottling(false);
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) errors.push(message);
  });

  const loaded = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('页面加载超时')), 60000);
    win.webContents.once('did-finish-load', () => { clearTimeout(t); res(); });
  });
  win.loadURL('qcl://app/index.html');
  await loaded;

  const js = (c) => win.webContents.executeJavaScript(c, true);
  // 等界面初始化（__qclDebug 就绪）
  for (let i = 0; i < 120; i++) {
    const ok = await js('!!(window.__qclDebug && window.__qclDebug.current())').catch(() => false);
    if (ok) break;
    await sleep(500);
  }
  await sleep(6000);

  let selected = null;
  try {
    const r = await js('window.__qclDebug.state && (window.__qclDebug.state.selectedInstance || (window.__qclDebug.state.settings && window.__qclDebug.state.settings.selectedInstance))');
    selected = r || null;
  } catch {}
  log('selectedInstance', selected);

  for (const id of PAGES) {
    try {
      if (id === 'versionsetting' && selected) {
        await js('window.__qclDebug.navigate("versionsetting", { instanceId: ' + JSON.stringify(selected) + ' })');
      } else {
        await js('window.__qclDebug.navigate(' + JSON.stringify(id) + ')');
      }
      await sleep(3500);
      const img = await win.webContents.capturePage();
      const out = path.join(OUT, 'qcl-pc-' + id + '.png');
      fs.writeFileSync(out, img.toPNG());
      log('CAPTURED', id, '->', out, JSON.stringify(img.getSize()));
    } catch (e) {
      log('FAIL', id, String(e && e.message || e));
    }
  }
  if (errors.length) log('CONSOLE_ERRORS', JSON.stringify(errors.slice(0, 30), null, 2));
  app.exit(0);
}).catch((e) => { console.log('[shot] FATAL', e && e.stack || e); app.exit(1); });
`,
  'utf8'
);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_NO_ATTACH_CONSOLE;
const userData = path.join(ROOT, '.cache', 'userdata-shot-readme');
fs.mkdirSync(userData, { recursive: true });
const child = spawn(require('electron'), [innerScript, '--no-sandbox', '--disable-gpu', `--user-data-dir=${userData}`], {
  env,
  stdio: 'inherit',
});
child.on('exit', (code) => {
  try { fs.unlinkSync(innerScript); } catch { /* ignore */ }
  process.exitCode = code ?? 0;
});
