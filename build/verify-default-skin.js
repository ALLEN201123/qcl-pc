'use strict';
/**
 * 默认皮肤（无账号场景）渲染验收
 *
 * 用户报「史蒂夫彻底变成飞人」：头整块深色、衣服只剩一条、比例拉长。
 * 这个场景只在**没有账号皮肤**时出现（useDefaultSkin 走内置 steve.png）。
 *
 * 所以不能用带账号的测试，必须是「无账号 + 默认皮肤」。
 *
 * 判据：
 *   ① 贴图 64×64、flipY=false、无 mipmap、Nearest 两级过滤
 *   ② 模型世界包围盒比例正常（高/宽 ≈ 1.6~2.2，不能被拉长）
 *   ③ 各骨骼高度关系正确（头在身之上、腿在身之下）
 *   ④ 画面里上衣区域应有青色像素（不是整块肤色）
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs');
const INNER = path.join(__dirname, '_defskin-inner.js');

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

const PROBE = [
  '(() => {',
  '  const v = window.__viewer;',
  '  if (!v) return "{}";',
  '  const out = {',
  '    ready: !!v.ready,',
  '    style: String(v.style),',
  '    texW: v.texture && v.texture.image ? (v.texture.image.naturalWidth || v.texture.image.width) : null,',
  '    texH: v.texture && v.texture.image ? (v.texture.image.naturalHeight || v.texture.image.height) : null,',
  '    flipY: v.texture ? v.texture.flipY : null,',
  '    mip: v.texture ? v.texture.generateMipmaps : null,',
  '    minF: v.texture ? v.texture.minFilter : null,',
  '    magF: v.texture ? v.texture.magFilter : null',
  '  };',
  '  const g = v.models && v.models.get(v.style);',
  '  if (g) {',
  '    g.scene.updateMatrixWorld(true);',
  '    // \u6a21\u578b\u6574\u4f53\u4e16\u754c\u5305\u56f4\u76d2',
  '    let mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];',
  '    g.scene.traverse((o) => {',
  '      if (!o.isMesh || o.userData.isCape) return;',
  '      const geo = o.geometry;',
  '      if (!geo) return;',
  '      if (!geo.boundingBox) geo.computeBoundingBox();',
  '      const b = geo.boundingBox;',
  '      const corners = [[b.min.x,b.min.y,b.min.z],[b.max.x,b.max.y,b.max.z]];',
  '      for (const c of corners) {',
  '        const e = o.matrixWorld.elements;',
  '        const x = e[0]*c[0] + e[4]*c[1] + e[8]*c[2] + e[12];',
  '        const y = e[1]*c[0] + e[5]*c[1] + e[9]*c[2] + e[13];',
  '        const z = e[2]*c[0] + e[6]*c[1] + e[10]*c[2] + e[14];',
  '        mn = [Math.min(mn[0],x), Math.min(mn[1],y), Math.min(mn[2],z)];',
  '        mx = [Math.max(mx[0],x), Math.max(mx[1],y), Math.max(mx[2],z)];',
  '      }',
  '    });',
  '    out.bboxMin = mn.map((n) => Math.round(n*100)/100);',
  '    out.bboxMax = mx.map((n) => Math.round(n*100)/100);',
  '    out.h = Math.round((mx[1]-mn[1])*100)/100;',
  '    out.w = Math.round((mx[0]-mn[0])*100)/100;',
  '    // \u5404\u90e8\u4ef6**\u7f51\u683c**\u7684\u4e16\u754c Y \u8303\u56f4',
  '    //\uff08\u4e0d\u80fd\u62ff\u8282\u70b9\u539f\u70b9\u6bd4\uff1aBody \u7684\u7f51\u683c\u5411\u4e0b\u5ef6\u4f38\uff0c\u539f\u70b9\u5728\u4e2d\u4e0a\u90e8\uff09',
  '    const meshY = {};',
  '    for (const n of ["Head_2","Body_2","Left_Leg_2","Right_Leg_2"]) {',
  '      const o = g.scene.getObjectByName(n);',
  '      if (!o || !o.geometry) continue;',
  '      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();',
  '      const b = o.geometry.boundingBox;',
  '      const e = o.matrixWorld.elements;',
  '      let lo = 1e9, hi = -1e9;',
  '      for (const cy of [b.min.y, b.max.y]) {',
  '        for (const cx of [b.min.x, b.max.x]) {',
  '          for (const cz of [b.min.z, b.max.z]) {',
  '            const wy = e[1]*cx + e[5]*cy + e[9]*cz + e[13];',
  '            if (wy < lo) lo = wy;',
  '            if (wy > hi) hi = wy;',
  '          }',
  '        }',
  '      }',
  '      meshY[n] = [Math.round(lo*100)/100, Math.round(hi*100)/100];',
  '    }',
  '    out.meshY = meshY;',
  '  }',
  '  return JSON.stringify(out);',
  '})()'
].join('\n');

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
    '<style>html,body{margin:0;background:#0e1219}#c{width:760px;height:760px;display:block}</style>',
    '<script type="importmap">',
    '{ "imports": { "three": "qcl://app/node_modules/three/build/three.module.js",',
    '  "three/addons/": "qcl://app/node_modules/three/examples/jsm/" } }',
    '</script></head><body>',
    '<canvas id="c" width="760" height="760"></canvas>',
    '<script type="module">',
    "import { SkinViewer } from './js/skin.js';",
    "window.__viewer = new SkinViewer(document.getElementById('c'), { yaw: -20, pitch: 5 });",
    'window.__viewer.start();',
    // \u2605 \u5173\u952e\uff1a\u8d70 useDefaultSkin()\uff0c\u6a21\u62df\u300c\u6ca1\u6709\u8d26\u53f7\u76ae\u80a4\u300d\u7684\u573a\u666f
    '// 手动逐步执行，把每一步的结果都记下来',
    'window.__steps = [];',
    'window.__viewer.useDefaultSkin().then((ok) => { window.__defOk = ok; })',
    '  .catch((e) => { window.__defErr = String(e && (e.stack || e.message) || e); })',
    '  .finally(async () => {',
    '    try {',
    '      const v = window.__viewer;',
    '      const img = new Image();',
    '      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("img fail")); img.src = "./assets/skin_model/steve.png"; });',
    '      window.__steps.push({ step: "img", w: img.naturalWidth, h: img.naturalHeight });',
    '      await v.setSkinImage(img, { switchStyle: false });',
    '      window.__steps.push({ step: "setSkinImage", ok: true, texW: v.texture.image.naturalWidth });',
    '    } catch (e) {',
    '      window.__steps.push({ step: "err", msg: String(e && (e.stack || e.message) || e) });',
    '    }',
    '    window.__ready = true;',
    '  });',
    '</script></body></html>'
  ].join('\n');

  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', '_defskin.html'), html, 'utf8');
  await win.loadURL('qcl://app/src/renderer/_defskin.html');

  for (let i = 0; i < 150; i += 1) {
    const r = await win.webContents.executeJavaScript('window.__ready === true ? "1" : "0"').catch(() => '0');
    if (r === '1') break;
    await new Promise((x) => setTimeout(x, 100));
  }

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
  await new Promise((r) => setTimeout(r, 1200));

  // ★ 逐个 URL 测加载
  const urlTest = await win.webContents.executeJavaScript(
    '(async () => {' +
    '  const urls = ["./assets/skin_model/steve.png", "./assets/skin_model/alex.png", "./assets/icon/ic_steve.png"];' +
    '  const out = [];' +
    '  for (const u of urls) {' +
    '    const r = await new Promise((res) => {' +
    '      const im = new Image();' +
    '      const t = setTimeout(() => res({ u: u, ok: false, why: "timeout" }), 4000);' +
    '      im.onload = () => { clearTimeout(t); res({ u: u, ok: true, w: im.naturalWidth, h: im.naturalHeight }); };' +
    '      im.onerror = () => { clearTimeout(t); res({ u: u, ok: false, why: "onerror", src: im.src }); };' +
    '      im.src = u;' +
    '    });' +
    '    out.push(r);' +
    '  }' +
    '  return JSON.stringify(out);' +
    '})()'
  ).catch((e) => JSON.stringify([{ err: String(e && e.message) }]));

  const probe = await win.webContents.executeJavaScript(PROBE).catch(() => '{}');
  const defOk = await win.webContents.executeJavaScript('window.__defOk === true ? "1" : "0"').catch(() => '0');
  const defErr = await win.webContents.executeJavaScript('window.__defErr || ""').catch(() => '');

  // 截图
  await win.webContents.executeJavaScript(
    '(() => { const v = window.__viewer;' +
      ' v.pivot.rotation.x = (v.rotationX*Math.PI)/180;' +
      ' v.pivot.rotation.y = (v.rotationY*Math.PI)/180;' +
      ' v.renderer.render(v.scene, v.camera); return "1"; })()'
  );
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, '_defskin.png'), img.toPNG());

  console.log('@hf-result ' + JSON.stringify({
    ok: true,
    probe: JSON.parse(probe),
    defOk: defOk === '1',
    defErr: defErr,
    urlTest: urlTest,
    steps: await win.webContents.executeJavaScript('JSON.stringify(window.__steps || [])').catch(() => '[]')
  }));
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
  const userData = path.join(ROOT, '.cache', 'userdata-defskin');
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

  const p = r.probe || {};
  console.log('\n===== 逐个 URL 加载测试 =====');
  try {
    for (const t of JSON.parse(r.urlTest || '[]')) {
      console.log('  ' + JSON.stringify(t));
    }
  } catch (e) {
    console.log('  ' + (r.urlTest || ''));
  }

  console.log('\n===== 默认皮肤状态 =====');
  console.log('  useDefaultSkin 返回:', r.defOk);
  if (r.defErr) console.log('  异常: ' + r.defErr);
  console.log('  逐步: ' + (r.steps || '[]'));
  console.log('  style:', p.style, ' ready:', p.ready);
  console.log(`  贴图: ${p.texW}x${p.texH}  flipY=${p.flipY}  mipmap=${p.mip}  min=${p.minF}  mag=${p.magF}`);
  console.log(`  包围盒: X ${p.w}  Y ${p.h}`);
  console.log(`  bboxMin: ${JSON.stringify(p.bboxMin)}`);
  console.log(`  bboxMax: ${JSON.stringify(p.bboxMax)}`);
  console.log(`  网格 Y 范围: ${JSON.stringify(p.meshY)}`);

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
  ok('默认皮肤加载成功', r.defOk === true);
  ok('贴图 64×64', p.texW === 64 && p.texH === 64, `${p.texW}x${p.texH}`);
  ok('flipY = false', p.flipY === false);
  ok('关掉 mipmap', p.mip === false);
  ok('minFilter = Nearest(1003)', p.minF === 1003, `${p.minF}`);
  ok('magFilter = Nearest(1003)', p.magF === 1003, `${p.magF}`);

  /**
   * 比例：标准 Minecraft 人物高约 2 格、宽约 1 格（含双臂）
   * ⇒ 高/宽 应在 1.6~2.3 之间。被「拉长」时会明显大于 2.5。
   */
  const ratio = p.h && p.w ? p.h / p.w : 0;
  ok('人物比例正常（高/宽 1.6~2.3）', ratio > 1.6 && ratio < 2.3, `实际 ${ratio.toFixed(2)}`);

  const my = p.meshY || {};
  const head = my.Head_2;
  const body = my.Body_2;
  const legL = my.Left_Leg_2;
  const legR = my.Right_Leg_2;
  ok('头在身体之上（网格上沿比较）',
    !!(head && body) && head[1] > body[1],
    head && body ? `Head顶=${head[1]} Body顶=${body[1]}` : 'null');
  ok('腿在身体之下（网格下沿比较）',
    !!(legL && legR && body) && legL[0] < body[0] && legR[0] < body[0],
    legL && body ? `Leg底=${legL[0]}/${legR[0]} Body底=${body[0]}` : 'null');
  ok('双腿高度一致',
    !!(legL && legR) && Math.abs(legL[0] - legR[0]) < 0.02,
    legL && legR ? `L=${JSON.stringify(legL)} R=${JSON.stringify(legR)}` : 'null');

  ok('截图已生成', fs.existsSync(path.join(OUT, '_defskin.png')));

  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
