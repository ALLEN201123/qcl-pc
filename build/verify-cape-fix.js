'use strict';
/**
 * 披风姿态修复验收（真实 skin.js + 正版皮肤/披风贴图，离屏 Electron 软件 WebGL）
 *
 * 场景（全部在「模型自身坐标系」测量：拖拽视角/按压脉冲清零、pivot 单位变换）：
 *   A. 修复后 proc:idle 待机（真实 rAF 运行中）
 *   B. 待机整段 sin 扫描（progress 0..π）
 *   C. 修复前对照：把 Cape 的四元数换回旧公式 Euler(−r0,0,0) 直接测（绕过本帧 tick）
 *   D. 其他程序化动作：走/跑/蹲/游/飞/挥手/旋转跳
 *   E. 内建 clip:idle
 *
 * 指标：
 *   - capeBackZ = Cape_2 世界 AABB 的 z_max（最靠身体的一端）
 *   - layerBackZ = Body_Layer 世界 AABB 的 z_min（背层最靠后表面）
 *   - overlap = capeBackZ − layerBackZ（>0 表示披风上沿伸进背层体积内）
 *   - outerU = 世界法线朝 −Z（面对 +Z 相机即「背面外侧」）的三角形采到的披风贴图 U 像素区间（64 宽）
 *   - downDir = 世界下方向经 Cape 旋转后的方向（披风自然下垂方向；z 越负越往后飘）
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '_capefix');
fs.mkdirSync(OUT, { recursive: true });
const INNER = path.join(__dirname, '_capefix-inner.js');

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const ROOT = __ROOT__;
const OUT = __OUT__;
const LOG = path.join(OUT, 'run.log');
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
  const win = new BrowserWindow({ width: 700, height: 700, show: false, webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false } });
  win.webContents.on('console-message', (e, level, message) => { if (level >= 2 && /\[QCL\]/.test(message)) log('[page]', message); });
  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#0e1219}#c{width:700px;height:700px;display:block}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="700" height="700"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "import * as THREE from 'three';",
    'window.__THREE = THREE;',
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');
  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_capefix.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_capefix.html');
  for (let i = 0; i < 120; i += 1) {
    const r = await win.webContents.executeJavaScript('window.__ready === true ? "1" : "0"').catch(() => '0');
    if (r === '1') break;
    await sleep(100);
  }
  const setup = await win.webContents.executeJavaScript([
    '(async () => {',
    '  const v = window.__viewer;',
    '  const load = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("load " + src)); im.src = src; });',
    '  const skin = await load("qcl://app/build/_real-skin/HaoGE201123-skin.png");',
    '  await v.setSkinImage(skin, { switchStyle: true });',
    '  const ok = await v.setCapeFromUrl("qcl://app/build/_real-skin/HaoGE201123-cape.png");',
    '  return JSON.stringify({ ok, style: v.style, anim: v.animation });',
    '})()'
  ].join('\n')).catch((e) => 'ERR ' + String(e));
  log('SETUP', setup);
  for (let i = 0; i < 150; i += 1) {
    const r = await win.webContents.executeJavaScript('(() => { const v = window.__viewer; return (v && v.models && v.models.get(v.style)) ? "1" : "0"; })()').catch(() => '0');
    if (r === '1') break;
    await sleep(100);
  }
  await sleep(600);

  const MEASURE = [
    '(function () {',
    '  const v = window.__viewer; const T = window.__THREE; const g = v.models.get(v.style);',
    '  const r4 = (x) => Math.round(x * 100000) / 100000;',
    '  g.scene.updateMatrixWorld(true);',
    '  const cape = g.scene.getObjectByName("Cape"); const capeMesh = g.scene.getObjectByName("Cape_2");',
    '  const layer = g.scene.getObjectByName("Body_Layer"); const head = g.scene.getObjectByName("Head_2");',
    '  function worldBounds(mesh) {',
    '    const pos = mesh.geometry.attributes.position; const v3 = new T.Vector3();',
    '    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];',
    '    for (let i = 0; i < pos.count; i++) { v3.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld); const a = v3.toArray(); for (let k = 0; k < 3; k++) { if (a[k] < mn[k]) mn[k] = a[k]; if (a[k] > mx[k]) mx[k] = a[k]; } }',
    '    return { mn: mn.map(r4), mx: mx.map(r4) };',
    '  }',
    '  const cb = worldBounds(capeMesh); const lb = worldBounds(layer);',
    '  const pos = capeMesh.geometry.attributes.position, uv = capeMesh.geometry.attributes.uv, idx = capeMesh.geometry.index;',
    '  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), n = new T.Vector3(), e1 = new T.Vector3(), e2 = new T.Vector3();',
    '  let outerU = [Infinity, -Infinity], outerN = 0, innerU = [Infinity, -Infinity], innerN = 0;',
    '  for (let t = 0; t < idx.count; t += 3) {',
    '    const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2);',
    '    a.fromBufferAttribute(pos, i0).applyMatrix4(capeMesh.matrixWorld); b.fromBufferAttribute(pos, i1).applyMatrix4(capeMesh.matrixWorld); c.fromBufferAttribute(pos, i2).applyMatrix4(capeMesh.matrixWorld);',
    '    e1.subVectors(b, a); e2.subVectors(c, a); n.crossVectors(e1, e2).normalize();',
    '    if (n.z < -0.5) { outerN++; for (const i of [i0, i1, i2]) { const u = uv.getX(i) * 64; outerU[0] = Math.min(outerU[0], u); outerU[1] = Math.max(outerU[1], u); } }',
    '    if (n.z > 0.5) { innerN++; for (const i of [i0, i1, i2]) { const u = uv.getX(i) * 64; innerU[0] = Math.min(innerU[0], u); innerU[1] = Math.max(innerU[1], u); } }',
    '  }',
    '  const cq = new T.Quaternion(); cape.getWorldQuaternion(cq); const cp = new T.Vector3(); cape.getWorldPosition(cp);',
    '  // 模型自身坐标系 = 父链（含 pivot，此时单位变换）到 Orbit 的父级；Orbit 只在非 Idle 动作会有 root 旋转 → 用 pivot 世界逆',
    '  const inv = new T.Quaternion(); v.pivot.getWorldQuaternion(inv).invert();',
    '  const cqLocal = inv.clone().multiply(cq);',
    '  const down = new T.Vector3(0, -1, 0).applyQuaternion(cqLocal);',
    '  return JSON.stringify({ capeQModel: cqLocal.toArray().map(r4), capePosModel: cp.toArray().map(r4), downDir: down.toArray().map(r4), capeBounds: cb, layerBounds: lb, outerN, innerN, outerU: outerU.map(r4), innerU: innerU.map(r4), headQModel: (() => { const q = new T.Quaternion(); head.getWorldQuaternion(q); return inv.clone().multiply(q).toArray().map(r4); })() });',
    '})()'
  ].join('\n');
  // 测量前把视角/脉冲复位（Orbit root 旋转保留，以观察动作自身的整体旋转）
  async function resetViewport() {
    await win.webContents.executeJavaScript('(() => { const v = window.__viewer; v.rotationX = 0; v.rotationY = 0; v.pivot.rotation.x = 0; v.pivot.rotation.y = 0; v._squashStart = -1; v._squash = 1; v.pivot.scale.set(1,1,1); v.pivot.position.set(0,0,0); v.pivot.updateMatrixWorld(true); return "1"; })()');
  }
  async function measure(label) {
    const s = await win.webContents.executeJavaScript(MEASURE);
    const m = JSON.parse(s);
    log('M', label + ' | overlap=' + (m.capeBounds.mx[2] - m.layerBounds.mn[2]).toFixed(4) + ' | ' + s);
    return m;
  }
  async function setAnim(animId, progress) {
    await win.webContents.executeJavaScript('(() => { const v = window.__viewer; if (v.activeProcId !== ' + JSON.stringify(animId) + ') v.setAnimation(' + JSON.stringify(animId) + '); v.activeProc.progress = ' + progress + '; v._tickProcAnimation(0); return "1"; })()');
  }

  await resetViewport();
  const live = await measure('A live proc:idle');

  for (let k = 0; k <= 8; k += 1) {
    const p = (k / 8) * Math.PI;
    await setAnim('proc:idle', p);
    await measure('B idle progress=' + p.toFixed(3));
  }

  // 旧公式（与皮肤贴图匹配的 slim 体格也测一遍：当前就是 slim）
  await setAnim('proc:idle', 0);
  // 冻结 rAF 写入：先停循环，再改四元数、再手工 updateMatrixWorld
  const oldQ = await win.webContents.executeJavaScript([
    '(() => {',
    '  const v = window.__viewer; const T = window.__THREE; const g = v.models.get(v.style);',
    '  v.stop();',
    '  const r0 = Math.PI * 0.06;',
    '  g.scene.getObjectByName("Cape").quaternion.copy(new T.Quaternion().setFromEuler(new T.Euler(-r0, 0, 0, "XYZ")));',
    '  g.scene.updateMatrixWorld(true);',
    '  return "1";',
    '})()'
  ].join('\n'));
  await measure('C OLD formula (stopped rAF) idle t=0');
  await win.webContents.executeJavaScript('(() => { window.__viewer.start(); return "1"; })()');
  await setAnim('proc:idle', 0);
  await measure('A2 restored idle t=0');

  for (const [anim, prog] of [['proc:walking', 0.5], ['proc:running', 0.4], ['proc:crouch', 0.0], ['proc:crouch', 0.2], ['proc:swim', 0.9], ['proc:flying', 0.9], ['proc:wave', 0.3], ['proc:spin_jump', 0.3]]) {
    await setAnim(anim, prog);
    await measure('D ' + anim + ' progress=' + prog);
  }

  await win.webContents.executeJavaScript('(() => { window.__viewer.setAnimation("clip:idle"); return "1"; })()');
  await sleep(900);
  await measure('E clip:idle (live)');

  app.exit(0);
}).catch((e) => { try { log('FATAL', String(e && e.stack || e)); } catch {} app.exit(1); });
`;

const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT)).replace('__OUT__', JSON.stringify(OUT));
fs.writeFileSync(INNER, src, 'utf8');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const userData = path.join(ROOT, '.cache', 'userdata-capefix17');
fs.mkdirSync(userData, { recursive: true });
const electron = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const child = spawn(electron, [INNER, '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', `--user-data-dir=${userData}`], { env, stdio: 'ignore', windowsHide: true });
const timer = setTimeout(() => { console.error('TIMEOUT'); try { child.kill(); } catch {} process.exit(2); }, 120000);
child.on('exit', (code) => {
  clearTimeout(timer);
  try { fs.unlinkSync(INNER); } catch {}
  console.log('EXIT', code);
  try {
    const txt = fs.readFileSync(path.join(OUT, 'run.log'), 'utf8');
    // 精简输出
    for (const line of txt.split('\n')) {
      if (line.startsWith('M ')) {
        const i = line.indexOf(' | {');
        console.log(line.slice(0, i));
        if (process.argv.includes('--full')) console.log('    ' + line.slice(i + 3));
      } else console.log(line);
    }
  } catch (e) { console.log('no log', String(e)); }
});
