'use strict';
/**
 * 披风修复前后截图（真实 skin.js + 真实账号皮肤/披风贴图，离屏软件 WebGL，页面内 renderer.render 后取 canvas.toDataURL）
 * 输出到 docs/_capefix/：after-back/front/side.png、before-back/front/side.png、clip-idle-back.png
 */
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '_capefix');
fs.mkdirSync(OUT, { recursive: true });
const INNER = path.join(__dirname, '_shotcape-inner.js');

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const ROOT = __ROOT__;
const OUT = __OUT__;
const LOG = path.join(OUT, 'shot.log');
fs.writeFileSync(LOG, '');
const log = (...a) => fs.appendFileSync(LOG, a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'qcl', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle('qcl', (req) => {
    const rel = decodeURIComponent(req.url.slice('qcl://app/'.length));
    return net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
  });
  const win = new BrowserWindow({ width: 700, height: 760, show: false, webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false } });
  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#0e1219}#c{width:700px;height:760px;display:block}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="700" height="760"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "import * as THREE from 'three';",
    'window.__THREE = THREE;',
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');
  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_shotcape.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_shotcape.html');
  for (let i = 0; i < 120; i += 1) {
    const r = await win.webContents.executeJavaScript('window.__ready === true ? "1" : "0"').catch(() => '0');
    if (r === '1') break;
    await sleep(100);
  }
  await win.webContents.executeJavaScript([
    '(async () => {',
    '  const v = window.__viewer;',
    '  const load = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("load " + src)); im.src = src; });',
    '  const skin = await load("qcl://app/build/_real-skin/HaoGE201123-skin.png");',
    '  await v.setSkinImage(skin, { switchStyle: true });',
    '  await v.setCapeFromUrl("qcl://app/build/_real-skin/HaoGE201123-cape.png");',
    '  return "1";',
    '})().catch((e) => "ERR " + e)'
  ].join('\n')).then((r) => log('SETUP', r));
  for (let i = 0; i < 150; i += 1) {
    const r = await win.webContents.executeJavaScript('(() => { const v = window.__viewer; return (v && v.models && v.models.get(v.style)) ? "1" : "0"; })()').catch(() => '0');
    if (r === '1') break;
    await sleep(100);
  }
  await sleep(500);
  // 停 rAF，手工可控渲染
  await win.webContents.executeJavaScript('(() => { window.__viewer.stop(); return "1"; })()');

  // 渲染并取图
  async function snap(name, yawDeg, pitchDeg) {
    const url = await win.webContents.executeJavaScript([
      '(function () {',
      '  const v = window.__viewer;',
      '  v.rotationY = ' + yawDeg + '; v.rotationX = ' + pitchDeg + '; v.scale = 1;',
      '  v._updateCamera();',
      '  v._squashStart = -1; v._squash = 1; v.pivot.scale.set(1,1,1); v.pivot.position.set(0,0,0);',
      '  v.pivot.rotation.x = (v.rotationX * Math.PI) / 180; v.pivot.rotation.y = (v.rotationY * Math.PI) / 180;',
      '  v.renderer.render(v.scene, v.camera);',
      '  return v.canvas.toDataURL("image/png");',
      '})()'
    ].join('\n'));
    fs.writeFileSync(path.join(OUT, name), Buffer.from(url.split(',')[1], 'base64'));
    log('SHOT', name);
  }
  // 1) 修复后（当前源码）：idle progress=0 → 手动 tick 一次
  await win.webContents.executeJavaScript('(() => { const v = window.__viewer; if (v.activeProcId !== "proc:idle") v.setAnimation("proc:idle"); v.activeProc.progress = 0; v._tickProcAnimation(0); return "1"; })()');
  await snap('after-back.png', 180, -6);
  await snap('after-back-left.png', 150, -6);
  await snap('after-back-right.png', 210, -6);
  await snap('after-side.png', 90, -6);
  await snap('after-front.png', 0, -6);
  await snap('after-front-default.png', -20, 0);

  // 2) 修复前（旧公式）
  await win.webContents.executeJavaScript('(() => { const v = window.__viewer; const T = window.__THREE; const g = v.models.get(v.style); const r0 = Math.PI * 0.06; g.scene.getObjectByName("Cape").quaternion.copy(new T.Quaternion().setFromEuler(new T.Euler(-r0, 0, 0, "XYZ"))); g.scene.updateMatrixWorld(true); return "1"; })()');
  await snap('before-back.png', 180, -6);
  await snap('before-back-left.png', 150, -6);
  await snap('before-back-right.png', 210, -6);
  await snap('before-side.png', 90, -6);
  await snap('before-front.png', 0, -6);
  await snap('before-front-default.png', -20, 0);

  // 3) 原生 idle clip 作为参考（重新启动 rAF，让它播 clip）
  await win.webContents.executeJavaScript('(() => { const v = window.__viewer; v.setAnimation("clip:idle"); v.start(); return "1"; })()');
  await sleep(1000);
  await win.webContents.executeJavaScript('(() => { window.__viewer.stop(); return "1"; })()');
  await snap('clip-idle-back.png', 180, -6);
  await snap('clip-idle-side.png', 90, -6);

  // 4) 修复后其它动作：走路/奔跑侧后方
  await win.webContents.executeJavaScript('(() => { const v = window.__viewer; v.start(); return "1"; })()');
  for (const [anim, prog] of [['proc:walking', 0.5], ['proc:running', 0.4]]) {
    await win.webContents.executeJavaScript('(() => { const v = window.__viewer; v.stop(); if (v.activeProcId !== "' + anim + '") v.setAnimation("' + anim + '"); v.activeProc.progress = ' + prog + '; v._tickProcAnimation(0); return "1"; })()');
    await snap('after-' + anim.split(':')[1] + '-back.png', 165, -6);
    await snap('after-' + anim.split(':')[1] + '-side.png', 90, -6);
  }
  log('DONE');
  app.exit(0);
}).catch((e) => { try { log('FATAL', String(e && e.stack || e)); } catch {} app.exit(1); });
`;

const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT)).replace('__OUT__', JSON.stringify(OUT));
fs.writeFileSync(INNER, src, 'utf8');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const userData = path.join(ROOT, '.cache', 'userdata-capefix18');
fs.mkdirSync(userData, { recursive: true });
const electron = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const child = spawn(electron, [INNER, '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', `--user-data-dir=${userData}`], { env, stdio: 'ignore', windowsHide: true });
const timer = setTimeout(() => { console.error('TIMEOUT'); try { child.kill(); } catch {} process.exit(2); }, 180000);
child.on('exit', (code) => {
  clearTimeout(timer);
  try { fs.unlinkSync(INNER); } catch {}
  console.log('EXIT', code);
  try { console.log(fs.readFileSync(path.join(OUT, 'shot.log'), 'utf8')); } catch (e) { console.log('no log', String(e)); }
});
