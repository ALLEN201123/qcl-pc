'use strict';
/**
 * 「邦友的酒」旋转归属验收
 *
 * 用户实测问题：「身体没旋转，只有脚在那里转，而且脚是上下左右乱转」
 *
 * 期望（对齐手机端）：
 *   ① 整个身体（Body/Head/双手/双腿）**一起绕 Y 轴自转**
 *   ② 腿只有**上下抬**（rotationX），不该有绕 Z/Y 的乱转
 *   ③ root 的四元数必须是**纯 Y 轴**（x=z=0）
 *
 * 用离屏页面 + 真实 skin.js 跑，不抢屏幕。
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const INNER = path.join(__dirname, '_spin-inner.js');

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

// 读：Orbit / Body / Head / Leg 的**世界旋转**（用 matrixWorld 左上 3x3 判断朝向）
const READ = [
  '(() => {',
  '  const v = window.__viewer;',
  '  const g = v.models.get(v.style);',
  '  if (!g) return "{}";',
  '  g.scene.updateMatrixWorld(true);',
  '  const out = {};',
  '  const names = ["Orbit","Body","Head","Left_Leg","Right_Leg"];',
  '  for (let i = 0; i < names.length; i += 1) {',
  '    const o = g.scene.getObjectByName(names[i]);',
  '    if (!o) continue;',
  '    const e = o.matrixWorld.elements;',
  '    // 世界朝向：段落向量 (0,0,1) 变换后的方向，用来判「正面朝哪」',
  '    // 绕 Y 轴的角度（从世界矩阵取 atan2），用来判「是不是同一个自转角」',
  '    const yaw = Math.round(Math.atan2(e[8], e[10]) * 1000) / 1000;',
  '    out[names[i]] = {',
  '      yaw: yaw,',
  '      fwd: [Math.round(e[8]*1000)/1000, Math.round(e[9]*1000)/1000, Math.round(e[10]*1000)/1000],',
  '      quat: [Math.round(o.quaternion.x*1000)/1000, Math.round(o.quaternion.y*1000)/1000, Math.round(o.quaternion.z*1000)/1000, Math.round(o.quaternion.w*1000)/1000]',
  '    };',
  '  }',
  '  return JSON.stringify({ anim: String(v.currentAnimation), bones: out, prog: Math.round(((v.activeProc||{}).progress||0)*100)/100 });',
  '})()'
].join('\n');

app.whenReady().then(async () => {
  protocol.handle('qcl', (req) => {
    const rel = decodeURIComponent(req.url.slice('qcl://app/'.length));
    return net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
  });

  const win = new BrowserWindow({
    width: 900, height: 900, show: false,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false }
  });

  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#0b0f16}#c{display:block;width:900px;height:900px}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="900" height="900"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');

  const page = path.join(ROOT, 'src', 'renderer', '_spin.html');
  fs.writeFileSync(page, html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_spin.html');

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

  // 切到邦友的酒，采样多个时刻
  await win.webContents.executeJavaScript('(() => { window.__viewer.setAnimation("proc:spin_jump"); return "1"; })()');

  const samples = [];
  for (let k = 0; k < 5; k += 1) {
    await new Promise((r) => setTimeout(r, 420));
    const raw = await win.webContents.executeJavaScript(READ).catch(() => '{}');
    samples.push(JSON.parse(raw));
  }

  console.log('@hf-result ' + JSON.stringify({ ok: true, samples }));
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
  const userData = path.join(ROOT, '.cache', 'userdata-spin');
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

  const samples = r.samples || [];
  console.log('\n===== 采样（fwd = 面朝方向，应有明显变化 => 在自转）=====');
  for (const s of samples) {
    const b = s.bones || {};
    const fmt = (n) => (b[n] ? `fwd=[${b[n].fwd.join(',')}]` : '-');
    console.log(`  prog=${s.prog}  Body ${fmt('Body')}`);
    console.log(`              Head ${fmt('Head')}`);
    console.log(`               左腿 ${fmt('Left_Leg')}`);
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
  ok('采到 5 帧', samples.length === 5, `${samples.length}`);

  // ① Orbit 四元数必须是纯 Y 轴（x=z=0）
  let pureY = true;
  for (const s of samples) {
    const q = s.bones && s.bones.Orbit && s.bones.Orbit.quat;
    if (!q) { pureY = false; break; }
    if (Math.abs(q[0]) > 0.02 || Math.abs(q[2]) > 0.02) pureY = false;
  }
  ok('Orbit 只绕 Y 轴转（x=z≈0）', pureY);

  // ② 身体朝向必须真的在变（自转）
  const fwdOf = (s, n) => (s.bones && s.bones[n] ? s.bones[n].fwd : null);
  const changed = (n) => {
    const first = fwdOf(samples[0], n);
    if (!first) return false;
    return samples.some((s) => {
      const f = fwdOf(s, n);
      if (!f) return false;
      return Math.abs(f[0] - first[0]) > 0.05 || Math.abs(f[2] - first[2]) > 0.05;
    });
  };
  ok('Body 朝向随自转变化（身体在转）', changed('Body'));
  ok('Head 朝向随自转变化（头跟着转）', changed('Head'));
  ok('左腿朝向随自转变化（脚跟着转）', changed('Left_Leg'));
  ok('右腿朝向随自转变化', changed('Right_Leg'));

  /**
   * ③ 身体与腿的**绕 Y 角度**必须一致（同一个自转）。
   *
   * 不能拿 fwd 向量直接比：腿抬起来后 rotationX ≈ -90°，
   * fwd 指向下方（Y 为主），与身体的水平 fwd 天然不同 —— 那是正常的抬腿。
   * 判「是不是同一个自转」只能看绕 Y 的角度。
   */
  const yawOf = (s, n) => (s.bones && s.bones[n] && typeof s.bones[n].yaw === 'number' ? s.bones[n].yaw : null);
  let synced = true;
  const pairs = [];
  for (const s of samples) {
    const yb = yawOf(s, 'Body');
    const yl = yawOf(s, 'Left_Leg');
    if (yb === null || yl === null) continue;
    // 角度差需折还到 -π..π
    let d = Math.abs(yb - yl);
    if (d > Math.PI) d = 2 * Math.PI - d;
    pairs.push({ yb: yb, yl: yl, d: d });
    if (d > 0.12) synced = false;
  }
  for (const pr of pairs) {
    console.log('    yaw: Body=' + pr.yb + '  Leg=' + pr.yl + '  差=' + pr.d.toFixed(3));
  }
  ok('腿与身体同步自转（绕 Y 角度一致）', synced);

  // ④ 腿只能有抬腿（rotationX），不应有绕 Y 的局部旋转——否则就是「脚在乱转」
  let legPureX = true;
  for (const s of samples) {
    const q = s.bones && s.bones.Left_Leg && s.bones.Left_Leg.quat;
    if (!q) continue;
    // 局部 ±90°抬腿 + 0.08 张开，Y 分量应近乎 0
    if (Math.abs(q[1]) > 0.12) legPureX = false;
  }
  ok('腿只有抬腿动作（没有绕 Y 乱转）', legPureX);

  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
