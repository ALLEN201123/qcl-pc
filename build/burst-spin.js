'use strict';
/**
 * 连拍：邦友的酒 持续旋转确认
 *
 * 每 250ms 截一帧，共 8 帧。看人物朝向有没有一圈圈变化。
 * 同时输出每帧 Orbit 的 quaternion（判「旋转有没有写进节点」）。
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '_burst');
const INNER = path.join(__dirname, '_burst-inner.js');

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = __ROOT__;
const OUT = __OUT__;

app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
  { scheme: 'qcl', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

const READ = [
  '(() => {',
  '  const v = window.__viewer;',
  '  const g = v.models.get(v.style);',
  '  if (!g) return "{}";',
  '  const o = g.scene.getObjectByName("Orbit");',
  '  const b = g.scene.getObjectByName("Body");',
  '  g.scene.updateMatrixWorld(true);',
  '  const eb = b.matrixWorld.elements;',
  '  const r3 = (x) => Math.round(x * 100) / 100;',
  '  return JSON.stringify({',
  '    prog: Math.round(((v.activeProc||{}).progress||0)*100)/100,',
  '    orbitQ: o ? [r3(o.quaternion.x), r3(o.quaternion.y), r3(o.quaternion.z), r3(o.quaternion.w)] : null,',
  '    bodyUp: [r3(eb[4]), r3(eb[5]), r3(eb[6])],',
  '    bodyZ: [r3(eb[8]), r3(eb[9]), r3(eb[10])]',
  '  });',
  '})()'
].join('\n');

app.whenReady().then(async () => {
  protocol.handle('qcl', (req) => {
    const rel = decodeURIComponent(req.url.slice('qcl://app/'.length));
    return net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
  });

  const win = new BrowserWindow({
    width: 620, height: 620, show: false,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false }
  });

  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#0e1219}#c{width:620px;height:620px;display:block}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="620" height="620"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');

  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_burst.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_burst.html');

  for (let i = 0; i < 120; i += 1) {
    const r = await win.webContents.executeJavaScript('window.__ready === true ? "1" : "0"').catch(() => '0');
    if (r === '1') break;
    await new Promise((x) => setTimeout(x, 100));
  }

  await win.webContents.executeJavaScript(
    [
      '(async () => {',
      '  const v = window.__viewer;',
      '  const img = new Image();',
      '  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("x"));',
      "    img.src = 'qcl://app/build/_real-skin/HaoGE201123-skin.png'; });",
      '  await v.setSkinImage(img, { switchStyle: true });',
      '  return "1";',
      '})().catch(() => "0")'
    ].join('\n')
  );

  for (let i = 0; i < 150; i += 1) {
    const r = await win.webContents
      .executeJavaScript(
        '(() => { const v = window.__viewer; return (v && v.models && v.models.get(v.style)) ? "1" : "0"; })()'
      )
      .catch(() => '0');
    if (r === '1') break;
    await new Promise((x) => setTimeout(x, 100));
  }

  // 切到邦友的酒，进度归零
  await win.webContents.executeJavaScript(
    '(() => { const v = window.__viewer; v.setAnimation("proc:spin_jump");' +
      ' if (v.activeProc) v.activeProc.progress = 0; return "1"; })()'
  );

  const shots = [];
  for (let k = 0; k < 8; k += 1) {
    await new Promise((r) => setTimeout(r, 250));
    const raw = await win.webContents.executeJavaScript(READ).catch(() => '{}');
    // 强制渲染一帧
    await win.webContents.executeJavaScript(
      '(() => { const v = window.__viewer;' +
        ' v.pivot.rotation.x = (v.rotationX*Math.PI)/180;' +
        ' v.pivot.rotation.y = (v.rotationY*Math.PI)/180;' +
        ' v.renderer.render(v.scene, v.camera); return "1"; })()'
    );
    const img = await win.webContents.capturePage();
    const name = 'spin-' + String(k).padStart(2, '0') + '.png';
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
    shots.push({ name: name, data: JSON.parse(raw) });
  }

  console.log('@hf-result ' + JSON.stringify({ ok: true, shots: shots }));
  app.exit(0);
}).catch((e) => {
  console.log('@hf-result ' + JSON.stringify({ ok: false, error: String((e && e.stack) || e) }));
  app.exit(1);
});
`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT)).replace('__OUT__', JSON.stringify(OUT));
  fs.writeFileSync(INNER, src, 'utf8');

  const { execFileSync } = require('node:child_process');
  try {
    execFileSync(process.execPath, ['--check', INNER], { stdio: 'pipe' });
  } catch (e) {
    console.error('inner 语法错误：' + String(e.stderr || e.message));
    process.exit(1);
  }

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const userData = path.join(ROOT, '.cache', 'userdata-burst');
  fs.mkdirSync(userData, { recursive: true });

  const child = spawn(
    require('electron'),
    [INNER, '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', `--user-data-dir=${userData}`],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let out = '';
  child.stdout.on('data', (d) => (out += d.toString()));
  child.stderr.on('data', () => {});

  const code = await new Promise((r) => child.on('exit', r));
  const m = out.match(/@hf-result (\{[\s\S]*\})\s*$/m);
  if (!m) {
    console.error('未拿到结果 exit=' + code);
    process.exit(1);
  }
  const r = JSON.parse(m[1]);
  if (!r.ok) {
    console.error('失败：' + r.error);
    process.exit(1);
  }

  console.log('\n===== 连拍 8 帧（每 250ms）=====');
  console.log('  帧             progress  Orbit.quat                       Body.up          Body.Z');
  for (const s of r.shots) {
    const d = s.data || {};
    const q = d.orbitQ ? '[' + d.orbitQ.join(',') + ']' : 'null';
    const up = d.bodyUp ? '[' + d.bodyUp.join(',') + ']' : '-';
    const bz = d.bodyZ ? '[' + d.bodyZ.join(',') + ']' : '-';
    console.log(
      '  ' + s.name.padEnd(14) + String(d.prog).padEnd(10) + q.padEnd(34) + up.padEnd(17) + bz
    );
  }
  console.log('\n  截图目录：' + OUT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
