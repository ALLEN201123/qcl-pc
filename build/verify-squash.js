'use strict';
/**
 * 点击按压脉冲验收（对齐安卓 1.6.6 `squashTap` / `currentSquash`）
 *
 * 动作：点一下人物 → 模型往下压一下再弹回来（阻尼弹簧脉冲）。
 *
 * 验三层：
 *   ① **公式层**（纯算法）：脉冲曲线形状对不对
 *      - t=0 时最深（≈0.92）
 *      - 1 秒内衰减回 1
 *      - 衰减过程中有回弹（squash 会越过 1 再回落）
 *   ② **渲染层**（离屏 + 真实 skin.js）：
 *      - 调用 squashTap() 后，pivot.scale.y < 1
 *      - pivot.scale.x/z > 1（横向鼓出）
 *      - pivot.position.y 为负（脚底为支点 ⇒ 整体下移）
 *      - 1.2 秒后完全恢复 1
 *   ③ **触发层**：单击会触发、拖动不会触发
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '_squash');
const INNER = path.join(__dirname, '_squash-inner.js');

/* ---------------- ① 公式层：纯 Node 先算一遍 ---------------- */

const DEPTH = 0.08;
const DAMPING = 10;
const FREQUENCY = 24;
const DURATION = 1.0;

function squashAt(t) {
  if (t > DURATION) return 1;
  return 1 - DEPTH * Math.exp(-DAMPING * t) * Math.cos(FREQUENCY * t);
}

function formulaTests() {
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

  console.log('===== ① 脉冲公式（纯算法）=====');
  const s0 = squashAt(0);
  ok('t=0 时压到最深（≈1−0.08=0.92）', Math.abs(s0 - 0.92) < 0.001, `得到 ${s0.toFixed(4)}`);
  ok('t=0 时确实小于 1（有压下去）', s0 < 0.95);

  // 采样整条曲线
  const samples = [];
  for (let t = 0; t <= 1.2; t += 0.02) samples.push({ t, s: squashAt(t) });

  const minS = Math.min(...samples.map((x) => x.s));
  ok('最深不超过 0.95（不会压扁过头）', minS > 0.9, `最深 ${minS.toFixed(4)}`);

  // 回弹：应该有 t>0 的位置 squash > 1
  const overshoot = samples.filter((x) => x.s > 1.0001);
  ok('有回弹（squash 会越过 1）', overshoot.length > 0, `${overshoot.length} 个采样点 > 1`);

  // 1 秒后归位
  const sEnd = squashAt(1.0);
  ok('t=1.0 时已回到 1 附近', Math.abs(sEnd - 1) < 0.002, `得到 ${sEnd.toFixed(5)}`);
  ok('t>DURATION 返回 1', squashAt(1.5) === 1);

  // 单调趋近：后 0.5 秒的振幅应比前 0.5 秒小
  const amps = [];
  for (let t = 0; t < 1.0; t += 0.1) amps.push(Math.abs(squashAt(t) - 1));
  const firstHalf = Math.max(...amps.slice(0, 5));
  const secondHalf = Math.max(...amps.slice(5));
  ok('振幅随时间衰减（阻尼生效）', secondHalf < firstHalf * 0.6,
    `前 0.5s 最大 ${firstHalf.toFixed(4)}，后 0.5s 最大 ${secondHalf.toFixed(4)}`);

  // 打印曲线
  console.log('\n  曲线（每 0.05s）：');
  let line = '    ';
  for (let t = 0; t <= 1.0; t += 0.05) {
    line += squashAt(t).toFixed(3) + ' ';
    if (line.length > 90) {
      console.log(line);
      line = '    ';
    }
  }
  if (line.trim()) console.log(line);

  return { pass, fail };
}

/* ---------------- ② 渲染层 + ③ 触发层 ---------------- */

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

/** 读 pivot 的缩放 / 位置 / 内部 squash 值 */
const READ = [
  '(() => {',
  '  const v = window.__viewer;',
  '  if (!v) return "{}";',
  '  const r3 = (x) => Math.round(x * 10000) / 10000;',
  '  return JSON.stringify({',
  '    sx: r3(v.pivot.scale.x), sy: r3(v.pivot.scale.y), sz: r3(v.pivot.scale.z),',
  '    py: r3(v.pivot.position.y),',
  '    squash: r3(v._squash),',
  '    start: r3(v._squashStart),',
  '    clock: r3(v._squashClock || 0)',
  '  });',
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
    '<style>html,body{margin:0;background:#0e1219}#c{width:700px;height:700px;display:block}</style>',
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

  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_squash.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_squash.html');

  for (let i = 0; i < 120; i += 1) {
    const r = await win.webContents.executeJavaScript('window.__ready === true ? "1" : "0"').catch(() => '0');
    if (r === '1') break;
    await new Promise((x) => setTimeout(x, 100));
  }

  // 装真皮肤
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

  const result = { idle: null, pulse: [], after: null, trigger: {} };

  // 静止状态
  await new Promise((r) => setTimeout(r, 400));
  result.idle = JSON.parse(await win.webContents.executeJavaScript(READ).catch(() => '{}'));

  /**
   * ★ 不能用 sleep 采样：脉冲周期只有 0.26 秒，峰值瞬间就过。
   *   直接把 _squashClock 设到指定时刻再求值，才能测出真实曲线。
   */
  await win.webContents.executeJavaScript(
    '(() => { const v = window.__viewer; v.squashTap(); return "1"; })()'
  );
  const probeTimes = [0.0, 0.01, 0.02, 0.05, 0.1, 0.15, 0.3, 0.5, 0.8, 1.05];
  for (const t of probeTimes) {
    const raw = await win.webContents.executeJavaScript(
      '(() => { const v = window.__viewer;' +
        ' if (v._squashStart < 0) v._squashStart = 0;' +
        ' v._squashClock = v._squashStart + ' + t + ';' +
        ' v._tickSquash(0);' +
        ' const r3 = (x) => Math.round(x * 10000) / 10000;' +
        ' return JSON.stringify({ t: ' + t + ', sx: r3(v.pivot.scale.x), sy: r3(v.pivot.scale.y),' +
        '   sz: r3(v.pivot.scale.z), py: r3(v.pivot.position.y), squash: r3(v._squash) });' +
        '})()'
    ).catch(() => '{}');
    result.pulse.push(JSON.parse(raw));
  }

  // 等恢复
  await new Promise((r) => setTimeout(r, 1200));
  result.after = JSON.parse(await win.webContents.executeJavaScript(READ).catch(() => '{}'));

  /**
   * ③ 触发层：模拟一次「点击」与一次「拖动」
   * 直接调内部 handler，避免真实鼠标事件的时序问题
   */
  result.trigger = JSON.parse(
    await win.webContents.executeJavaScript(
      [
        '(() => {',
        '  const v = window.__viewer;',
        '  const out = {};',
        '  // 点击：dragMoved = false',
        '  v._squashStart = -1; v._squash = 1; v._squashClock = 0;',
        '  v.dragMoved = false;',
        '  v._onPointerUp({ pointerId: 1, button: 0 });',
        '  out.tapTriggered = v._squashStart >= 0;',
        '  // 拖动：dragMoved = true',
        '  v._squashStart = -1; v._squash = 1; v._squashClock = 0;',
        '  v.dragMoved = true;',
        '  v._onPointerUp({ pointerId: 1, button: 0 });',
        '  out.dragTriggered = v._squashStart >= 0;',
        '  return JSON.stringify(out);',
        '})()'
      ].join('\n')
    ).catch(() => '{}')
  );

  // 截三张：静止 / 最深 / 恢复后
  async function shot(name) {
    await win.webContents.executeJavaScript(
      '(() => { const v = window.__viewer;' +
        ' v.pivot.rotation.x = (v.rotationX*Math.PI)/180;' +
        ' v.pivot.rotation.y = (v.rotationY*Math.PI)/180;' +
        ' v.renderer.render(v.scene, v.camera); return "1"; })()'
    );
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
  }

  // 重新触发一次并立刻截图（最深时）
  await win.webContents.executeJavaScript(
    '(() => { const v = window.__viewer; v.squashTap(); v._tickSquash(0.0001); return "1"; })()'
  );
  await shot('squash-deep.png');
  await win.webContents.executeJavaScript(
    '(() => { const v = window.__viewer; v._squashStart = -1; v._squash = 1; v._tickSquash(0.016); return "1"; })()'
  );
  await shot('squash-normal.png');

  console.log('@hf-result ' + JSON.stringify({ ok: true, result: result }));
  app.exit(0);
}).catch((e) => {
  console.log('@hf-result ' + JSON.stringify({ ok: false, error: String((e && e.stack) || e) }));
  app.exit(1);
});
`;

async function renderTests() {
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
  const userData = path.join(ROOT, '.cache', 'userdata-squash');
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

  const res = r.result;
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

  console.log('\n===== ② 渲染层（离屏真实 skin.js）=====');
  console.log('  静止:', JSON.stringify(res.idle));
  console.log('  脉冲序列（每 100ms）:');
  for (const p of res.pulse) {
    console.log(`    sy=${p.sy}  sx=${p.sx}  py=${p.py}  squash=${p.squash}`);
  }
  console.log('  恢复后:', JSON.stringify(res.after));

  ok('静止时 scale = 1', res.idle && res.idle.sy === 1 && res.idle.sx === 1);
  ok('静止时 position.y = 0', res.idle && Math.abs(res.idle.py) < 1e-6);

  const deepest = (res.pulse || []).reduce((a, b) => (b.sy < a.sy ? b : a), res.pulse[0] || {});
  console.log('  最深一帧: ' + JSON.stringify(deepest));
  ok('按压最深时 Y 压缩到 0.92 附近（sy < 0.95）',
    !!deepest && deepest.sy < 0.95, `sy=${deepest && deepest.sy}`);
  ok('按压时 XZ 鼓出（sx > 1）', !!deepest && deepest.sx > 1.001, `sx=${deepest && deepest.sx}`);
  ok('按压时整体下移（position.y < 0）', !!deepest && deepest.py < 0, `py=${deepest && deepest.py}`);
  ok('保体积近似成立（sx·sz·sy ≈ 1）',
    !!deepest && Math.abs(deepest.sx * deepest.sz * deepest.sy - 1) < 0.12,
    deepest ? `${(deepest.sx * deepest.sz * deepest.sy).toFixed(3)}` : 'null');

  ok('1.2 秒后完全恢复 scale = 1',
    res.after && res.after.sy === 1 && res.after.sx === 1, JSON.stringify(res.after && res.after.sy));
  ok('恢复后 position.y 归零', res.after && Math.abs(res.after.py) < 1e-6);

  console.log('\n===== ③ 触发层 =====');
  console.log('  ' + JSON.stringify(res.trigger));
  ok('单击会触发按压', res.trigger && res.trigger.tapTriggered === true);
  ok('拖动不会触发按压', res.trigger && res.trigger.dragTriggered === false);

  ok('截图 squash-deep.png 已生成', fs.existsSync(path.join(OUT, 'squash-deep.png')));
  ok('截图 squash-normal.png 已生成', fs.existsSync(path.join(OUT, 'squash-normal.png')));

  return { pass, fail };
}

async function main() {
  const f = formulaTests();
  const r = await renderTests();
  const pass = f.pass + r.pass;
  const fail = f.fail + r.fail;
  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  console.log('  截图：' + OUT);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
