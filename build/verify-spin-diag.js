'use strict';
/**
 * 「邦友的酒」姿态诊断
 *
 * 目的：分清两种可能
 *   A. 身体在绕竖直轴自转（正确，手机端就是这样）
 *   B. 身体本身歪倒了（错误）
 *
 * 判据：取 Body / Head 的**世界「上方向」**（局部 +Y 变换后的向量）。
 *   · 正确：始终接近 (0, 1, 0)，只有 XZ 分量在变（= 在自转）
 *   · 错误：Y 分量明显下降（= 身体歪倒）
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const INNER = path.join(__dirname, '_spindiag-inner.js');

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = __ROOT__;
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
  { scheme: 'qcl', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

/**
 * 读：各节点世界矩阵的「上方向」和「前方向」，外加 position
 */
const READ = [
  '(() => {',
  '  const v = window.__viewer;',
  '  const g = v.models.get(v.style);',
  '  if (!g) return "{}";',
  '  g.scene.updateMatrixWorld(true);',
  '  const names = ["Orbit","Body","Head","Left_Leg","Left_Arm"];',
  '  const out = {};',
  '  for (let i = 0; i < names.length; i += 1) {',
  '    const o = g.scene.getObjectByName(names[i]);',
  '    if (!o) continue;',
  '    const e = o.matrixWorld.elements;',
  '    // 矩阵列向量：第 1 列 = 局部 X，第 2 列 = 局部 Y（上），第 3 列 = 局部 Z',
  '    const r3 = (x) => Math.round(x * 1000) / 1000;',
  '    out[names[i]] = {',
  '      up: [r3(e[4]), r3(e[5]), r3(e[6])],',
  '      pos: [r3(e[12]), r3(e[13]), r3(e[14])]',
  '    };',
  '  }',
  '  return JSON.stringify({ prog: Math.round(((v.activeProc||{}).progress||0)*100)/100, bones: out });',
  '})()'
].join('\n');

app.whenReady().then(async () => {
  protocol.handle('qcl', (req) => {
    const rel = decodeURIComponent(req.url.slice('qcl://app/'.length));
    return net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
  });

  const win = new BrowserWindow({
    width: 700, height: 700, show: false,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false }
  });

  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#10141c}#c{width:700px;height:700px;display:block}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="700" height="700"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');

  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_spindiag.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_spindiag.html');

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

  // 三个动作都测
  const targets = ['proc:spin_jump', 'proc:flying', 'proc:swim'];
  const all = {};
  for (const id of targets) {
    await win.webContents.executeJavaScript(
      '(() => { const v = window.__viewer; v.setAnimation(' + JSON.stringify(id) + ');' +
        ' if (v.activeProc) v.activeProc.progress = 0; return "1"; })()'
    );
    const samples = [];
    // 第一次进来先查节点存在性
    if (!all['__probe']) {
      all['__probe'] = JSON.parse(await win.webContents.executeJavaScript(
        '(() => { const v = window.__viewer; const g = v.models.get(v.style);' +
        ' const names = ["Orbit","Body","Head","Left_Leg","Right_Leg","Left_Arm","Right_Arm","Cape"];' +
        ' const found = {};' +
        ' for (const n of names) { const o = g.scene.getObjectByName(n); found[n] = !!o; }' +
        ' const orbit = g.scene.getObjectByName("Orbit");' +
        ' return JSON.stringify({ found: found,' +
        '   orbitParent: orbit && orbit.parent ? (orbit.parent.name || "?") : null,' +
        '   orbitQ: orbit ? [orbit.quaternion.x, orbit.quaternion.y, orbit.quaternion.z, orbit.quaternion.w] : null' +
        ' }); })()'
      ).catch(() => '{}'));
    }
    for (let k = 0; k < 6; k += 1) {
      await new Promise((r) => setTimeout(r, 300));
      const raw = await win.webContents.executeJavaScript(READ).catch(() => '{}');
      samples.push(JSON.parse(raw));
    }
    all[id] = samples;
  }

  console.log('@hf-result ' + JSON.stringify({ ok: true, all }));
  app.exit(0);
}).catch((e) => {
  console.log('@hf-result ' + JSON.stringify({ ok: false, error: String((e && e.stack) || e) }));
  app.exit(1);
});
`;

async function main() {
  const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT));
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
  const userData = path.join(ROOT, '.cache', 'userdata-spindiag');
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

  if ((r.all || {})['__probe']) {
    console.log('=== 节点探针 ===');
    console.log('  ' + JSON.stringify(r.all['__probe']));
    console.log();
  }

  for (const [id, samples] of Object.entries(r.all || {})) {
    if (id === '__probe') continue;
    console.log(`\n===== ${id} =====`);
    console.log('  prog    Body.up               Body.pos            Orbit.up');
    for (const s of samples) {
      const b = (s.bones || {}).Body || {};
      const o = (s.bones || {}).Orbit || {};
      const up = b.up || [0, 0, 0];
      const pos = b.pos || [0, 0, 0];
      const oup = o.up || [0, 0, 0];
      console.log(
        `  ${String(s.prog).padEnd(6)}  [${up.map((v) => v.toFixed(2)).join(',')}]  ` +
          `[${pos.map((v) => v.toFixed(2)).join(',')}]  [${oup.map((v) => v.toFixed(2)).join(',')}]`
      );
    }
  }

  let pass = 0;
  let fail = 0;
  const ok = (n, c, d) => {
    if (c) {
      pass += 1;
      console.log(`  PASS  ${n}`);
    } else {
      fail += 1;
      console.log(`  FAIL  ${n}${d ? ' — ' + d : ''}`);
    }
  };

  console.log('\n===== 断言 =====');

  // 邦友的酒：身体必须保持竖直（up.y ≈ 1），只在水平面转
  const spin = (r.all || {})['proc:spin_jump'] || [];
  let spinUpright = true;
  let spinRotating = false;
  let firstX = null;
  for (const s of spin) {
    const up = ((s.bones || {}).Body || {}).up;
    if (!up) continue;
    if (up[1] < 0.95) spinUpright = false;
    if (firstX === null) firstX = up[0];
    if (Math.abs(up[0] - firstX) > 0.05) spinRotating = true;
  }
  ok('邦友的酒：身体保持竖直（up.y≈1，没歪倒）', spinUpright);
  ok('邦友的酒：身体确实在水平面自转', spinRotating);

  // 飞行：身体必须趴平（up.y 下降到接近 0）
  const fly = (r.all || {})['proc:flying'] || [];
  const flyLast = fly[fly.length - 1] || {};
  const flyUp = ((flyLast.bones || {}).Body || {}).up;
  ok('飞行：最终趴平（up.y < 0.2）', flyUp && flyUp[1] < 0.2,
    flyUp ? `up=[${flyUp.map((v) => v.toFixed(2)).join(',')}]` : 'null');

  // 游泳：同样趴平
  const swim = (r.all || {})['proc:swim'] || [];
  const swimLast = swim[swim.length - 1] || {};
  const swimUp = ((swimLast.bones || {}).Body || {}).up;
  ok('游泳：最终趴平（up.y < 0.2）', swimUp && swimUp[1] < 0.2,
    swimUp ? `up=[${swimUp.map((v) => v.toFixed(2)).join(',')}]` : 'null');

  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
