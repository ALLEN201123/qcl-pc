'use strict';
/**
 * 11 个程序化动作验收
 *
 * 采用**已验证能跑通**的 offscreen 路线（见 verify-offscreen-skin.js），
 * 不用完整 index.html，避免 IPC/preload 层的序列化干扰。
 *
 * 验：
 *   ① 11 个动作都能切换（currentAnimation 真的变了）
 *   ② 骨骼世界坐标不离谱（不散架）
 *   ③ 左右对称（待机时左右手/腿到中线距离接近）
 *   ④ 每个动作的四肢关节相对位移在合理范围（手不乱飞）
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs');
const INNER = path.join(__dirname, '_anim-offscreen-inner.js');

const ANIM_LIST = [
  'proc:idle',
  'proc:walking',
  'proc:running',
  'proc:hands_up_running',
  'proc:hands_up_jumping',
  'proc:flying',
  'proc:swim',
  'proc:crouch',
  'proc:wave',
  'proc:hit',
  'proc:spin_jump'
];

/* ------------------------------------------------------------------ */

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = __ROOT__;
const OUT = __OUT__;
const ANIMS = __ANIMS__;

app.disableHardwareAcceleration();

protocol.registerSchemesAsPrivileged([
  { scheme: 'qcl', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

/** 读骨骼世界坐标（只用矩阵数字，不 new 三维对象） */
const READ_JS = [
  '(() => {',
  '  const v = window.__viewer;',
  '  const gltf = v.models.get(v.style);',
  '  if (!gltf) return "{}";',
  '  gltf.scene.updateMatrixWorld(true);',
  '  const NAMES = ["Orbit","Body","Head","Left_Arm","Right_Arm","Left_Leg","Right_Leg","Cape"];',
  '  const b = {};',
  '  for (let i = 0; i < NAMES.length; i += 1) {',
  '    const n = gltf.scene.getObjectByName(NAMES[i]);',
  '    if (!n) continue;',
  '    const e = n.matrixWorld.elements;',
  '    b[NAMES[i]] = [Math.round(e[12]*10000)/10000, Math.round(e[13]*10000)/10000, Math.round(e[14]*10000)/10000];',
  '  }',
  '  return JSON.stringify({ anim: String(v.currentAnimation), bones: b });',
  '})()'
].join('\n');

app.whenReady().then(async () => {
  protocol.handle('qcl', (req) => {
    const rel = decodeURIComponent(req.url.slice('qcl://app/'.length));
    return net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
  });

  const win = new BrowserWindow({
    width: 900,
    height: 900,
    show: false,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false
    }
  });

  const html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>html,body{margin:0;background:#0b0f16}#c{display:block;width:900px;height:900px}</style>',
    '<script type="importmap">',
    '{ "imports": {',
    '  "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/"',
    '} }',
    '</script></head><body>',
    '<canvas id="c" width="900" height="900"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    'window.__ready = true;',
    '</script></body></html>'
  ].join('\n');

  const page = path.join(ROOT, 'src', 'renderer', '_anim.html');
  fs.writeFileSync(page, html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_anim.html');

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
      '  await new Promise((res, rej) => {',
      '    img.onload = res;',
      '    img.onerror = () => rej(new Error("skin fail"));',
      "    img.src = 'qcl://app/build/_real-skin/HaoGE201123-skin.png';",
      '  });',
      '  await v.setSkinImage(img, { switchStyle: true });',
      '  return "1";',
      '})().catch(() => "0")'
    ].join('\n')
  );

  // 等模型
  for (let i = 0; i < 150; i += 1) {
    const r = await win.webContents
      .executeJavaScript(
        '(() => { const v = window.__viewer; return (v && v.models && v.models.get(v.style)) ? "1" : "0"; })()'
      )
      .catch(() => '0');
    if (r === '1') break;
    await new Promise((x) => setTimeout(x, 100));
  }

  const results = [];
  for (const id of ANIMS) {
    // 切动作
    await win.webContents
      .executeJavaScript(
        '(() => { try { window.__viewer.setAnimation(' + JSON.stringify(id) + '); return "1"; } catch (e) { return "0"; } })()'
      )
      .catch(() => '0');

    // 跑 900ms 让动作到位
    await new Promise((r) => setTimeout(r, 900));

    // 读数据（返回 JSON 字符串）
    const raw = await win.webContents.executeJavaScript(READ_JS).catch(() => '{"error":"read fail"}');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      parsed = { error: 'parse fail' };
    }
    results.push({ id: id, data: parsed });
  }

  // ★ 专项：「邦友的酒」旋转归属（身体转 vs 只有腿转）
  const spinProbe = [];
  await win.webContents.executeJavaScript(
    '(() => { window.__viewer.setAnimation("proc:spin_jump"); return "1"; })()'
  );
  for (let k = 0; k < 4; k += 1) {
    await new Promise((r) => setTimeout(r, 350));
    const raw2 = await win.webContents.executeJavaScript(
      '(() => { const v = window.__viewer; const g = v.models.get(v.style); g.scene.updateMatrixWorld(true);' +
        ' const out = {};' +
        ' for (const n of ["Orbit","Body","Left_Leg","Right_Leg","Head"]) {' +
        '   const o = g.scene.getObjectByName(n); if (!o) continue;' +
        '   const e = o.matrixWorld.elements;' +
        '   out[n] = [Math.round(e[0]*1000)/1000, Math.round(e[2]*1000)/1000];' +
        ' }' +
        ' return JSON.stringify({ t: k, world: out, orbitQ: (() => { const o = g.scene.getObjectByName("Orbit"); return [Math.round(o.quaternion.x*1000)/1000, Math.round(o.quaternion.y*1000)/1000, Math.round(o.quaternion.z*1000)/1000, Math.round(o.quaternion.w*1000)/1000]; })(), prog: Math.round((window.__viewer.activeProc||{}).progress*100)/100 });' +
        '})()'
    ).catch(() => '{}');
    spinProbe.push(JSON.parse(raw2));
  }

  // 多截几张关键动作的图
  const shots = [];
  for (const id of ['proc:idle', 'proc:walking', 'proc:wave', 'proc:spin_jump']) {
    await win.webContents.executeJavaScript(
      '(() => { try { window.__viewer.setAnimation(' + JSON.stringify(id) + '); return "1"; } catch (e) { return "0"; } })()'
    );
    await new Promise((r) => setTimeout(r, 700));
    const img = await win.webContents.capturePage();
    const name = '_anim-' + id.replace('proc:', '') + '.png';
    fs.writeFileSync(path.join(OUT, name), img.toPNG());
    shots.push(name);
  }

  console.log('@hf-result ' + JSON.stringify({ ok: true, results: results, shots: shots, spinProbe: spinProbe }));
  app.exit(0);
}).catch((e) => {
  console.log('@hf-result ' + JSON.stringify({ ok: false, error: String((e && e.stack) || e) }));
  app.exit(1);
});
`;

/* ------------------------------------------------------------------ */

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT))
    .replace('__OUT__', JSON.stringify(OUT))
    .replace('__ANIMS__', JSON.stringify(ANIM_LIST));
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
  const userData = path.join(ROOT, '.cache', 'userdata-animoff');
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
    process.stderr.write(d);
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

  const results = r.results || [];
  const base = results.find((x) => x.id === 'proc:idle');
  const baseBones = base && base.data && base.data.bones;

  console.log('\n===== 11 个动作骨骼世界坐标 =====');
  console.log(
    '  ' + 'action'.padEnd(24) + '切成功'.padEnd(8) + 'Left_Arm Y/X'.padEnd(20) + 'Right_Arm Y/X'
  );
  for (const it of results) {
    const d = it.data || {};
    if (d.error || !d.bones) {
      console.log('  ' + it.id.padEnd(24) + 'ERR ' + (d.error || 'no bones'));
      continue;
    }
    const la = d.bones.Left_Arm || [0, 0, 0];
    const ra = d.bones.Right_Arm || [0, 0, 0];
    console.log(
      '  ' +
        it.id.padEnd(24) +
        String(d.anim === it.id).padEnd(8) +
        `${la[1].toFixed(2)}/${la[0].toFixed(2)}`.padEnd(20) +
        `${ra[1].toFixed(2)}/${ra[0].toFixed(2)}`
    );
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
  ok('11 个动作都有结果', results.length === 11, `${results.length}`);
  ok('待机基准有效', !!baseBones, '基准缺失');

  for (const it of results) {
    const d = it.data || {};
    ok(`${it.id} 切换成功`, d.anim === it.id, `得到 ${d.anim}`);
  }

  // 骨骼不能飞出合理范围（模型高约 1.5 米，中心在原点附近）
  for (const it of results) {
    const d = it.data || {};
    if (!d.bones) continue;
    let maxAbs = 0;
    for (const v of Object.values(d.bones)) {
      maxAbs = Math.max(maxAbs, Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
    }
    ok(`${it.id} 骨骼不飞出画面（|坐标| < 3）`, maxAbs < 3.0, `max=${maxAbs.toFixed(2)}`);
  }

  // 手不能离开肩部太远：Left_Arm/Right_Arm 相对 Body 的距离
  if (baseBones) {
    for (const it of results) {
      const d = it.data || {};
      if (!d.bones || !d.bones.Body) continue;
      const body = d.bones.Body;
      for (const armName of ['Left_Arm', 'Right_Arm']) {
        const a = d.bones[armName];
        if (!a) continue;
        const dist = Math.hypot(a[0] - body[0], a[1] - body[1], a[2] - body[2]);
        ok(`${it.id} ${armName} 不离肩（距 < 1.2m）`, dist < 1.2, `距离 ${dist.toFixed(2)}m`);
      }
    }
  }

  // 待机左右对称
  if (baseBones) {
    const dL = baseBones.Left_Arm ? Math.hypot(baseBones.Left_Arm[0], baseBones.Left_Arm[2]) : NaN;
    const dR = baseBones.Right_Arm ? Math.hypot(baseBones.Right_Arm[0], baseBones.Right_Arm[2]) : NaN;
    ok('待机左右手对称', Math.abs(dL - dR) / Math.max(dL, dR) < 0.15,
      `L=${dL.toFixed(3)} R=${dR.toFixed(3)}`);
    const lL = baseBones.Left_Leg ? Math.hypot(baseBones.Left_Leg[0], baseBones.Left_Leg[2]) : NaN;
    const lR = baseBones.Right_Leg ? Math.hypot(baseBones.Right_Leg[0], baseBones.Right_Leg[2]) : NaN;
    ok('待机左右腿对称', Math.abs(lL - lR) / Math.max(lL, lR) < 0.15,
      `L=${lL.toFixed(3)} R=${lR.toFixed(3)}`);
  }

  if (r.spinProbe) {
    console.log('\n===== 「邦友的酒」旋转归属 =====');
    for (const sp of r.spinProbe) {
      const w = sp.world || {};
      console.log('  t=' + sp.t + '  progress=' + sp.prog +
        '  Orbit.quat=' + JSON.stringify(sp.orbitQ) +
        '  Body.m00/m02=' + JSON.stringify(w.Body) +
        '  L_Leg=' + JSON.stringify(w.Left_Leg));
    }
  }

  const jp = path.join(OUT, '_anim-test.json');
  fs.writeFileSync(jp, JSON.stringify(r, null, 2), 'utf8');

  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  console.log(`  截图：${(r.shots || []).join(', ')}`);
  console.log(`  数据：${jp}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
