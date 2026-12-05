'use strict';
/**
 * 人物渲染验收 —— 照记忆里的标准测试方式（verify-skin-button.js / verify-cape-avatar.js）
 *
 * 和之前那些"自己搭轻量页面"的差别：
 *   · 加载**真实** `qcl://app/index.html`（不是自制 HTML）
 *   · 注册**真实**主进程 IPC（settings / ipc / accounts）
 *   · 用**真实**微软账号资料（HaoGE201123 的皮肤与披风 URL）
 *   · 通过 `window.__qclSkinViewer` 读运行时状态
 *   · `capturePage()` 截真实界面
 *
 * 窗口用 `show: false`：真实页面渲染不需要可见窗口，
 * 这样绝不抢占用户鼠标和屏幕（上一版 show:true 就是在跟你抢）。
 *
 * 验收点：
 *   ① 人物模型已就绪、style = slim（HaoGE201123 是细手臂）
 *   ② 双脚位置正确：腿网格世界 Y 范围应在身体下方、且左右腿高度一致
 *   ③ 第二层有立体感：Layer 网格存在且可见
 *   ④ 右栏头像已裁出（data:image/png）
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const HOME = path.join(ROOT, '.skin-view-test');
const SHOT = path.join(ROOT, 'docs', '_skin-view-launcher.png');
const INNER = path.join(__dirname, '_skinview-inner.js');

/* ------------------------------------------------------------------ */
/* inner：照 verify-skin-button.js 的模板                              */
/* ------------------------------------------------------------------ */

const INNER_SRC = String.raw`'use strict';
const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const ROOT = __ROOT__;
const HOME = __HOME__;
const SHOT = __SHOT__;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'qcl',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
]);

app.whenReady().then(async () => {
  const RENDERER = path.join(ROOT, 'src', 'renderer');
  protocol.handle('qcl', async (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname || '');
    if (rel.startsWith('/')) rel = rel.slice(1);
    if (!rel) rel = 'index.html';
    const t = path.normalize(path.join(RENDERER, rel));
    try {
      return await net.fetch(pathToFileURL(t).toString());
    } catch {
      return new Response('404');
    }
  });

  // 真实主进程上下文
  const { Settings } = require(path.join(ROOT, 'src', 'main', 'settings.js'));
  const settings = new Settings({ documentsDir: path.dirname(HOME), homeOverride: HOME });
  settings.load();
  const ipcMod = require(path.join(ROOT, 'src', 'main', 'ipc.js'));
  ipcMod.initContext({ settings });
  ipcMod.registerIpc();

  // 真实账号：微软 slim + 真皮肤 URL
  const accounts = require(path.join(ROOT, 'src', 'main', 'core', 'accounts.js'));
  const acc = await accounts.addOffline(HOME, 'SkinViewTest');
  await accounts.updateAccount(HOME, acc.uuid, {
    type: 'microsoft',
    name: 'HaoGE201123',
    skinModel: 'slim',
    avatar: 'http://textures.minecraft.net/texture/74006bda6658ba56ad7f5b160afb9d7a873dce5d5ac1dc2a181101bd6fdd1569',
    skinUrl: 'http://textures.minecraft.net/texture/74006bda6658ba56ad7f5b160afb9d7a873dce5d5ac1dc2a181101bd6fdd1569',
    capeUrl: 'http://textures.minecraft.net/texture/5ec930cdd2629c8771655c60eebeb867b4b6559b0e6d3bc71c40c96347fa03f0'
  });

  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    show: false, // ★ 不显示，避免抢占用户屏幕
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      offscreen: false
    }
  });
  win.webContents.setBackgroundThrottling(false);

  const loaded = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('加载超时')), 40000);
    win.webContents.once('did-finish-load', () => {
      clearTimeout(t);
      res();
    });
  });
  win.loadURL('qcl://app/index.html');
  await loaded;

  // 等皮肤与模型就绪（轮询，而不是死等）
  const PROBE = [
    '(() => {',
    '  const v = window.__qclSkinViewer;',
    '  const av = document.querySelector("#account-avatar");',
    '  if (!v) return { noViewer: true };',
    '  const gltf = v.models && v.models.get(v.style);',
    '  let meshes = [];',
    '  if (gltf) {',
    '    gltf.scene.updateMatrixWorld(true);',
    '    gltf.scene.traverse((o) => {',
    '      if (!o.isMesh) return;',
    '      const g = o.geometry;',
    '      if (!g) return;',
    '      if (!g.boundingBox) g.computeBoundingBox();',
    '      const bb = g.boundingBox.clone();',
    '      bb.applyMatrix4(o.matrixWorld);',
    '      meshes.push({',
    '        name: o.name,',
    '        isLayer: !!o.userData.layerMesh,',
    '        isBase: !!o.userData.baseMesh,',
    '        visible: o.visible,',
    '        renderOrder: o.renderOrder,',
    '        verts: g.attributes.position.count,',
    '        min: [bb.min.x, bb.min.y, bb.min.z],',
    '        max: [bb.max.x, bb.max.y, bb.max.z]',
    '      });',
    '    });',
    '  }',
    '  return {',
    '    ready: v.ready,',
    '    hasTexture: !!v.texture,',
    '    mixers: (v.mixers || []).length,',
    '    modelsCount: v.models ? v.models.size : 0,',
    '    style: v.style,',
    '    hasModel: !!gltf,',
    '    anim: v.currentAnimation,',
    '    raf: !!v.raf,',
    '    frameCount: v._frameCount || 0,',
    '    meshes: meshes,',
    '    avatarIsDataUrl: av ? String(av.src).startsWith("data:image/png") : false,',
    '    avatarLen: av ? String(av.src).length : 0,',
    '    skinName: (document.querySelector("#skin-name") || {}).textContent || "",',
    '    texW: v.texture && v.texture.image ? (v.texture.image.naturalWidth || v.texture.image.width) : null,',
    '    texH: v.texture && v.texture.image ? (v.texture.image.naturalHeight || v.texture.image.height) : null,',
    '    texFlipY: v.texture ? v.texture.flipY : null,',
    '    texMip: v.texture ? v.texture.generateMipmaps : null,',
    '    texMinF: v.texture ? v.texture.minFilter : null,',
    '    skinSrcHead: v.skinImage ? [v.skinImage.naturalWidth, v.skinImage.naturalHeight] : null,',
    '    legQ: (() => {',
    '      const g = window.__qclSkinViewer && window.__qclSkinViewer.models && window.__qclSkinViewer.models.get(window.__qclSkinViewer.style);',
    '      if (!g) return null;',
    '      const L = g.scene.getObjectByName("Left_Leg");',
    '      const R = g.scene.getObjectByName("Right_Leg");',
    '      if (!L || !R) return null;',
    '      return {',
    '        L: [L.quaternion.x, L.quaternion.y, L.quaternion.z, L.quaternion.w],',
    '        R: [R.quaternion.x, R.quaternion.y, R.quaternion.z, R.quaternion.w]',
    '      };',
    '    })()',
    '  };',
    '})()'
  ].join('\n');

  let probe = null;
  for (let i = 0; i < 90; i += 1) {
    probe = await win.webContents.executeJavaScript(PROBE).catch(() => null);
    if (probe && probe.hasModel && probe.ready) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  // 再等动画跑一会，让姿态离开 rest
  await new Promise((r) => setTimeout(r, 2500));
  const finalProbe = await win.webContents.executeJavaScript(PROBE).catch(() => probe);

  const img = await win.webContents.capturePage();
  fs.writeFileSync(SHOT, img.toPNG());

  console.log('@hf-result ' + JSON.stringify({ ok: true, probe: finalProbe, shot: SHOT }));
  app.exit(0);
}).catch((e) => {
  console.log('@hf-result ' + JSON.stringify({ ok: false, error: String((e && e.stack) || e) }));
  app.exit(1);
});
`;

/* ------------------------------------------------------------------ */

async function main() {
  fs.rmSync(HOME, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true });
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });

  const src = INNER_SRC.replace('__ROOT__', JSON.stringify(ROOT))
    .replace('__HOME__', JSON.stringify(HOME))
    .replace('__SHOT__', JSON.stringify(SHOT));
  fs.writeFileSync(INNER, src, 'utf8');

  // 语法自检：坏文件绝不交给 Electron（上次崩了弹窗）
  const { execFileSync } = require('node:child_process');
  try {
    execFileSync(process.execPath, ['--check', INNER], { stdio: 'pipe' });
  } catch (e) {
    console.error('inner 语法错误，已中止：');
    console.error(String(e.stderr || e.message));
    process.exit(1);
  }

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const userData = path.join(ROOT, '.cache', 'userdata-skinview');
  fs.mkdirSync(userData, { recursive: true });

  const child = spawn(
    require('electron'),
    [INNER, '--no-sandbox', '--disable-gpu', `--user-data-dir=${userData}`],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let out = '';
  child.stdout.on('data', (d) => {
    out += d.toString();
    process.stdout.write(d);
  });
  child.stderr.on('data', (d) => {
    const s = d.toString();
    if (/DevTools|Vulkan|dxgi|angle|GPU stall|GroupMarker/i.test(s)) return;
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

  const p = r.probe || {};
  console.log('\n===== 运行时状态 =====');
  console.log('  ready:', p.ready, ' style:', p.style, ' 模型:', p.hasModel);
  console.log('  texture:', p.hasTexture, ' mixers:', p.mixers, ' models:', p.modelsCount);
  console.log('  动作:', p.anim, ' raf:', p.raf, ' 帧数:', p.frameCount);
  console.log('  皮肤栏:', p.skinName);
  console.log('  贴图尺寸:', p.texW + 'x' + p.texH, ' flipY:', p.texFlipY, ' mipmap:', p.texMip, ' minFilter:', p.texMinF);
  console.log('  skinImage:', JSON.stringify(p.skinSrcHead));
  if (p.legQ) {
    console.log('  左腿四元数:', JSON.stringify(p.legQ.L.map((v) => +v.toFixed(4))));
    console.log('  右腿四元数:', JSON.stringify(p.legQ.R.map((v) => +v.toFixed(4))));
  }
  console.log('  头像:', p.avatarIsDataUrl ? `已裁出(${p.avatarLen} 字符)` : '未裁出');

  const meshes = p.meshes || [];
  console.log('\n===== 网格世界坐标 =====');
  console.log('  ' + 'name'.padEnd(24) + 'vis'.padEnd(6) + 'ord'.padEnd(5) + 'verts'.padEnd(8) + 'Y范围');
  for (const mm of meshes) {
    if (!/Layer|_2$/.test(mm.name)) continue;
    console.log(
      '  ' +
        mm.name.padEnd(24) +
        String(mm.visible).padEnd(6) +
        String(mm.renderOrder).padEnd(5) +
        String(mm.verts).padEnd(8) +
        `[${mm.min[1].toFixed(2)},${mm.max[1].toFixed(2)}]`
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
  ok('人物渲染器已就绪', p.ready === true);
  ok('模型已加载', p.hasModel === true);
  ok('细手臂模型（HaoGE201123）', p.style === 'slim', p.style);
  ok('渲染循环在跑', p.raf === true && (p.frameCount || 0) > 10, `raf=${p.raf} frames=${p.frameCount}`);
  ok('右栏头像已裁出', p.avatarIsDataUrl === true);

  /**
   * ★ 双脚位置：这是用户报的核心问题（「脚的位置全错」）
   *   判据：左右腿网格的 Y 范围必须**一致**且都在身体下方。
   *   rest 姿态错乱时，两条腿会一高一低（±10° 外撇导致）。
   */
  const legR = meshes.find((x) => x.name === 'Right_Leg_2');
  const legL = meshes.find((x) => x.name === 'Left_Leg_2');
  const bodyM = meshes.find((x) => x.name === 'Body_2');
  if (legR && legL) {
    ok(
      '左右腿高度一致（不再一高一低）',
      Math.abs(legR.min[1] - legL.min[1]) < 0.02,
      `R.minY=${legR.min[1].toFixed(3)} L.minY=${legL.min[1].toFixed(3)}`
    );
    if (bodyM) {
      ok(
        '腿在身体下方（脚没长到身上）',
        legR.max[1] <= bodyM.min[1] + 0.05,
        `腿 maxY=${legR.max[1].toFixed(2)} 身体 minY=${bodyM.min[1].toFixed(2)}`
      );
    }
  } else {
    ok('找到左右腿网格', false, '未找到 Right_Leg_2 / Left_Leg_2');
  }

  // ② 第二层存在且可见
  const layers = meshes.filter((x) => x.isLayer);
  ok('第二层网格存在', layers.length === 6, `${layers.length}/6`);
  ok('第二层全部可见', layers.every((x) => x.visible === true));

  if (p.legQ) {
    const lx = p.legQ.L[0];
    const rx = p.legQ.R[0];
    ok('左右腿 X 旋转都接近 0（不再一前一后）',
      Math.abs(lx) < 0.02 && Math.abs(rx) < 0.02,
      `L.x=${lx.toFixed(4)} R.x=${rx.toFixed(4)}`);
    ok('两条腿旋转一致（不对称就是外撇）',
      Math.abs(lx + rx) < 0.02 && Math.abs(Math.abs(lx) - Math.abs(rx)) < 0.02,
      `L.x=${lx.toFixed(4)} R.x=${rx.toFixed(4)}`);
  }

  ok('截图已生成', fs.existsSync(SHOT), SHOT);

  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  console.log(`  截图：${SHOT}`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
