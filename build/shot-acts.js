'use strict';
/**
 * 三个 root 旋转动作的逐帧截图（飞行 / 游泳 / 邦友的酒）
 *
 * 用户反馈这三个都错了（手机端是对的）。先看实际画面，再对照代码。
 * 离屏渲染，不抢屏幕。
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '_acts');
const INNER = path.join(__dirname, '_acts-inner.js');

/** 要观察的动作 + 采样时刻（毫秒） */
const TARGETS = [
  { id: 'proc:flying', frames: [300, 900, 1800] },
  { id: 'proc:swim', frames: [300, 900, 1800] },
  { id: 'proc:spin_jump', frames: [300, 900, 1800] }
];

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = __ROOT__;
const OUT = __OUT__;
const TARGETS = __TARGETS__;

app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
  { scheme: 'qcl', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

app.whenReady().then(async () => {
  protocol.handle('qcl', (req) => {
    const rel = decodeURIComponent(req.url.slice('qcl://app/'.length));
    return net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
  });

  const win = new BrowserWindow({
    width: 760, height: 760, show: false,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false }
  });

  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#10141c}#c{display:block;width:760px;height:760px}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="760" height="760"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');

  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_acts.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_acts.html');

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

  const saved = [];
  for (const t of TARGETS) {
    // 切动作 + 重置进度，保证从 t=0 开始
    await win.webContents.executeJavaScript(
      '(() => { const v = window.__viewer; v.setAnimation(' + JSON.stringify(t.id) + ');' +
        ' if (v.activeProc) v.activeProc.progress = 0; return "1"; })()'
    );
    let elapsed = 0;
    for (const ms of t.frames) {
      await new Promise((r) => setTimeout(r, ms - elapsed));
      elapsed = ms;
      // 强制渲染一帧再截
      await win.webContents.executeJavaScript(
        '(() => { const v = window.__viewer;' +
          ' v.pivot.rotation.x = (v.rotationX*Math.PI)/180;' +
          ' v.pivot.rotation.y = (v.rotationY*Math.PI)/180;' +
          ' v.renderer.render(v.scene, v.camera); return "1"; })()'
      );
      const img = await win.webContents.capturePage();
      const name = t.id.replace('proc:', '') + '-' + ms + 'ms.png';
      fs.writeFileSync(path.join(OUT, name), img.toPNG());
      saved.push(name);
    }
  }

  console.log('@hf-result ' + JSON.stringify({ ok: true, saved }));
  app.exit(0);
}).catch((e) => {
  console.log('@hf-result ' + JSON.stringify({ ok: false, error: String((e && e.stack) || e) }));
  app.exit(1);
});
`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT))
    .replace('__OUT__', JSON.stringify(OUT))
    .replace('__TARGETS__', JSON.stringify(TARGETS));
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
  const userData = path.join(ROOT, '.cache', 'userdata-acts');
  fs.mkdirSync(userData, { recursive: true });

  const child = spawn(
    require('electron'),
    [INNER, '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', `--user-data-dir=${userData}`],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let out = '';
  child.stdout.on('data', (d) => (out += d.toString()));
  child.stderr.on('data', (d) => {
    const s = d.toString();
    if (/DevTools|Vulkan|dxgi|angle|GroupMarker|GPU stall/i.test(s)) return;
  });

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

  console.log('已生成 ' + r.saved.length + ' 张：');
  r.saved.forEach((s) => console.log('  ' + path.join(OUT, s)));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
