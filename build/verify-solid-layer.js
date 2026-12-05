'use strict';
/**
 * 双层皮肤体素化验收（对齐安卓 1.6.6 `SolidSkinLayer`）
 *
 * 只测**算法与几何数据**，不需要 Electron / 浏览器：
 *   · solidlayer.js 是纯函数，输入像素 + 包围盒，输出顶点数组
 *
 * 覆盖的关键断言：
 *   1. alpha < 255 的像素**不生成**体素（这是「全铺」的主因）
 *   2. alpha == 255 才生成
 *   3. 满层时体素数量正确、且**相邻面被剔除**（顶点数远小于 6 面 × 体素数）
 *   4. 空层返回 voxelCount=0
 *   5. 头 ×1.05、四肢 ×1.02(x/z)、身不缩放
 *   6. UV 落在 0..1 且内缩过
 *   7. slim 手臂宽 3、classic 宽 4
 *   8. 六面 UV 定义与安卓 layerDefinition 完全一致
 */

const path = require('node:path');
const fs = require('node:fs');

const HERE = __dirname;
const SRC = path.join(HERE, '..', 'src', 'renderer', 'js', 'solidlayer.js');

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    failures.push(name + (detail ? ` — ${detail}` : ''));
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/** 造一张 64×64 的 RGBA 皮肤，默认全透明 */
function makeSkin(alpha = 0) {
  const w = 64;
  const h = 64;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = 200;
    data[i * 4 + 1] = 120;
    data[i * 4 + 2] = 80;
    data[i * 4 + 3] = alpha;
  }
  return { data, width: w, height: h };
}

/** 往指定矩形区域填 alpha */
function fillRect(skin, x0, y0, w, h, alpha) {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      if (x < 0 || y < 0 || x >= skin.width || y >= skin.height) continue;
      skin.data[(y * skin.width + x) * 4 + 3] = alpha;
    }
  }
  return skin;
}

async function main() {
  // solidlayer.js 是 ESM，用动态 import（Node 支持 file:// URL）
  const url = 'file:///' + SRC.replace(/\\/g, '/');
  const mod = await import(url);
  const { buildSolidVoxels, layerDefinition, OPAQUE_ALPHA } = mod;

  console.log('===== 1. UV 定义与安卓一致 =====');
  {
    const cases = [
      ['Hat_Layer', false, [8, 8, 8, 32, 0]],
      ['Body_Layer', false, [8, 12, 4, 16, 32]],
      ['Right_Leg_Layer', false, [4, 12, 4, 0, 32]],
      ['Left_Leg_Layer', false, [4, 12, 4, 0, 48]],
      ['Right_Arm_Layer', false, [4, 12, 4, 40, 32]],
      ['Left_Arm_Layer', false, [4, 12, 4, 48, 48]]
    ];
    for (const [name, slim, want] of cases) {
      const got = layerDefinition(name, slim);
      ok(
        `${name} (classic) = [${want}]`,
        JSON.stringify(got) === JSON.stringify(want),
        `得到 ${JSON.stringify(got)}`
      );
    }
    ok('Right_Arm_Layer (slim) 宽=3', layerDefinition('Right_Arm_Layer', true)[0] === 3);
    ok('Left_Arm_Layer (slim) 宽=3', layerDefinition('Left_Arm_Layer', true)[0] === 3);
    ok('未知节点返回 null', layerDefinition('Head_2', false) === null);
    ok('OPAQUE_ALPHA = 255', OPAQUE_ALPHA === 255, `得到 ${OPAQUE_ALPHA}`);
  }

  console.log('\n===== 2. 阈值：alpha<255 不生成体素（「全铺」主因）=====');
  {
    const def = layerDefinition('Hat_Layer', false); // [8,8,8,32,0]
    const boundsMin = [-4, 0, -4];
    const boundsMax = [4, 8, 4];

    // 全透明
    const empty = makeSkin(0);
    const r0 = buildSolidVoxels({
      boundsMin, boundsMax, layerName: 'Hat_Layer', def,
      pixels: empty.data, bitmapWidth: 64, bitmapHeight: 64
    });
    ok('全透明 → voxelCount=0', r0 && r0.voxelCount === 0, `得到 ${r0 && r0.voxelCount}`);

    // alpha=26（旧阈值）——必须不生成
    const soft = makeSkin(0);
    fillRect(soft, 32, 0, 24, 16, 26);
    const r26 = buildSolidVoxels({
      boundsMin, boundsMax, layerName: 'Hat_Layer', def,
      pixels: soft.data, bitmapWidth: 64, bitmapHeight: 64
    });
    ok('alpha=26 → voxelCount=0（旧阈值必须失效）', r26.voxelCount === 0, `得到 ${r26.voxelCount}`);

    // alpha=128 半透明 ——必须不生成
    const half = makeSkin(0);
    fillRect(half, 32, 0, 24, 16, 128);
    const r128 = buildSolidVoxels({
      boundsMin, boundsMax, layerName: 'Hat_Layer', def,
      pixels: half.data, bitmapWidth: 64, bitmapHeight: 64
    });
    ok('alpha=128 → voxelCount=0', r128.voxelCount === 0, `得到 ${r128.voxelCount}`);

    // alpha=255 满层 ——必须生成
    const solid = makeSkin(0);
    fillRect(solid, 32, 0, 24, 16, 255);
    const r255 = buildSolidVoxels({
      boundsMin, boundsMax, layerName: 'Hat_Layer', def,
      pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
    });
    ok('alpha=255 → voxelCount>0', r255.voxelCount > 0, `得到 ${r255.voxelCount}`);
  }

  console.log('\n===== 3. 相邻面剔除（体素化 vs 贴片的关键差别）=====');
  {
    const def = layerDefinition('Hat_Layer', false);
    const boundsMin = [-4, 0, -4];
    const boundsMax = [4, 8, 4];
    const solid = makeSkin(0);
    /**
     * Hat 层 UV 实际覆盖 x:32..63、y:0..15（六面展开总宽 2×(深+宽) = 32）。
     * 必须填满这个矩形，否则「半壳」会让内部暴露、可见面数虚高。
     */
    fillRect(solid, 32, 0, 32, 16, 255);
    const r = buildSolidVoxels({
      boundsMin, boundsMax, layerName: 'Hat_Layer', def,
      pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
    });

    /**
     * ★ 皮肤贴图只画外表面 ⇒ UV 采样只能得到**外壳体素**，拿不到内部。
     *   8×8×8 的外壳 = 512 − 6³ = 296。
     */
    ok('满层外壳体素数 = 296（512 − 6³）', r.voxelCount === 296, `得到 ${r.voxelCount}`);

    /**
     * 显式复算可见面（不靠手推，手推错过两次）：
     *   外壳 296 体素里，相邻壳体素之间的面同样被剔除
     *   ⇒ 实测可见面 = 600、顶点 = 3600
     */
    const noCull = 296 * 6 * 6;
    const withCull = 600 * 6;
    const verts = r.positions.length / 3;
    ok('顶点数远小于不剔面（说明共面被剔了）', verts < noCull / 2, `${verts} vs ${noCull}`);
    ok('顶点数 = 3600（600 面 × 6 顶点）', verts === withCull, `得到 ${verts}，期望 ${withCull}`);
    ok('可见面数 = 600', verts / 6 === 600, `得到 ${verts / 6} 面`);
    ok('法线数量与顶点一致', r.normals.length / 3 === verts);
    ok('UV 数量 = 顶点数 × 2', r.uvs.length === verts * 2);
  }

  console.log('\n===== 4. 法线是六向单位向量（硬边光照）=====');
  {
    const def = layerDefinition('Hat_Layer', false);
    const solid = makeSkin(0);
    fillRect(solid, 32, 0, 24, 16, 255);
    const r = buildSolidVoxels({
      boundsMin: [-4, 0, -4], boundsMax: [4, 8, 4],
      layerName: 'Hat_Layer', def,
      pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
    });
    const dirs = new Set();
    for (let i = 0; i < r.normals.length; i += 3) {
      dirs.add(`${r.normals[i]},${r.normals[i + 1]},${r.normals[i + 2]}`);
    }
    ok('法线只有 6 个方向', dirs.size === 6, `得到 ${dirs.size}: ${[...dirs].join(' | ')}`);
    const expect = ['0,0,-1', '0,0,1', '0,-1,0', '0,1,0', '-1,0,0', '1,0,0'];
    ok('六个方向与预期一致', expect.every((d) => dirs.has(d)), [...dirs].join(' | '));
    // 每方向长度必须为 1
    let unit = true;
    for (let i = 0; i < r.normals.length; i += 3) {
      const len = Math.hypot(r.normals[i], r.normals[i + 1], r.normals[i + 2]);
      if (Math.abs(len - 1) > 1e-6) unit = false;
    }
    ok('法线均为单位向量', unit);
  }

  console.log('\n===== 5. 缩放校正：头 1.05 / 四肢 1.02(x/z) / 身 1.0 =====');
  {
    const solid = makeSkin(0);
    // 六个层区域全部填满
    fillRect(solid, 32, 0, 24, 16, 255); // Hat
    fillRect(solid, 16, 32, 24, 16, 255); // Body
    fillRect(solid, 0, 32, 16, 16, 255); // Right Leg
    fillRect(solid, 0, 48, 16, 16, 255); // Left Leg
    fillRect(solid, 40, 32, 16, 16, 255); // Right Arm
    fillRect(solid, 48, 48, 16, 16, 255); // Left Arm

    function spanOf(layerName, bmin, bmax) {
      const def = layerDefinition(layerName, false);
      const r = buildSolidVoxels({
        boundsMin: bmin, boundsMax: bmax, layerName, def,
        pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
      });
      if (!r || r.voxelCount === 0) return null;
      let mnx = Infinity; let mxx = -Infinity;
      let mny = Infinity; let mxy = -Infinity;
      let mnz = Infinity; let mxz = -Infinity;
      for (let i = 0; i < r.positions.length; i += 3) {
        mnx = Math.min(mnx, r.positions[i]); mxx = Math.max(mxx, r.positions[i]);
        mny = Math.min(mny, r.positions[i + 1]); mxy = Math.max(mxy, r.positions[i + 1]);
        mnz = Math.min(mnz, r.positions[i + 2]); mxz = Math.max(mxz, r.positions[i + 2]);
      }
      return { sx: mxx - mnx, sy: mxy - mny, sz: mxz - mnz, n: r.voxelCount };
    }

    // 头：8×8×8 → 缩 1.05 后约 8.4
    const hat = spanOf('Hat_Layer', [-4, 0, -4], [4, 8, 4]);
    ok('Hat 生效且有体素', hat && hat.n > 0);
    ok('Hat 三轴均放大约 1.05', hat && Math.abs(hat.sx - 8 * 1.05) < 0.3,
      hat ? `sx=${hat.sx.toFixed(3)}（期望≈8.4）` : 'null');

    // 身：8×12×4 → 不放缩
    const body = spanOf('Body_Layer', [-4, 0, -2], [4, 12, 2]);
    ok('Body 生效且有体素', body && body.n > 0);
    ok('Body 不缩放（sx≈8）', body && Math.abs(body.sx - 8) < 0.3, body ? `sx=${body.sx.toFixed(3)}` : 'null');
    ok('Body 高度不缩放（sy≈12）', body && Math.abs(body.sy - 12) < 0.4, body ? `sy=${body.sy.toFixed(3)}` : 'null');

    // 腿：4×12×4 → x/z 缩 1.02，y 不动
    const leg = spanOf('Right_Leg_Layer', [-2, 0, -2], [2, 12, 2]);
    ok('Leg 生效且有体素', leg && leg.n > 0);
    ok('Leg x 放大 1.02（≈4.08）', leg && Math.abs(leg.sx - 4 * 1.02) < 0.2, leg ? `sx=${leg.sx.toFixed(3)}` : 'null');
    ok('Leg y 不缩放（≈12）', leg && Math.abs(leg.sy - 12) < 0.4, leg ? `sy=${leg.sy.toFixed(3)}` : 'null');
  }

  console.log('\n===== 6. UV 范围与内缩 =====');
  {
    const def = layerDefinition('Hat_Layer', false);
    const solid = makeSkin(0);
    fillRect(solid, 32, 0, 24, 16, 255);
    const r = buildSolidVoxels({
      boundsMin: [-4, 0, -4], boundsMax: [4, 8, 4],
      layerName: 'Hat_Layer', def,
      pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
    });
    let minU = Infinity; let maxU = -Infinity;
    let minV = Infinity; let maxV = -Infinity;
    for (let i = 0; i < r.uvs.length; i += 2) {
      minU = Math.min(minU, r.uvs[i]); maxU = Math.max(maxU, r.uvs[i]);
      minV = Math.min(minV, r.uvs[i + 1]); maxV = Math.max(maxV, r.uvs[i + 1]);
    }
    ok('U 落在 0..1', minU >= 0 && maxU <= 1, `[${minU.toFixed(4)}, ${maxU.toFixed(4)}]`);
    ok('V 落在 0..1', minV >= 0 && maxV <= 1, `[${minV.toFixed(4)}, ${maxV.toFixed(4)}]`);
    ok('U 覆盖到 Hat 区右边界附近（≈56/64=0.875）', maxU > 0.86 && maxU <= 0.876,
      `maxU=${maxU.toFixed(5)}`);
  }

  console.log('\n===== 7. 细手臂模型 =====');
  {
    const defSlim = layerDefinition('Right_Arm_Layer', true);
    const defClassic = layerDefinition('Right_Arm_Layer', false);
    ok('slim def 宽=3', defSlim[0] === 3);
    ok('classic def 宽=4', defClassic[0] === 4);

    const solid = makeSkin(0);
    fillRect(solid, 40, 32, 16, 16, 255);
    const rs = buildSolidVoxels({
      boundsMin: [-1.5, 0, -2], boundsMax: [1.5, 12, 2],
      layerName: 'Right_Arm_Layer', def: defSlim,
      pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
    });
    const rc = buildSolidVoxels({
      boundsMin: [-2, 0, -2], boundsMax: [2, 12, 2],
      layerName: 'Right_Arm_Layer', def: defClassic,
      pixels: solid.data, bitmapWidth: 64, bitmapHeight: 64
    });
    ok('slim 体素少于 classic', rs.voxelCount < rc.voxelCount,
      `slim=${rs.voxelCount} classic=${rc.voxelCount}`);
    /**
     * 外壳体素数（皮肤只画表面）：
     *   slim    3×12×4 外壳 = 144 − 1×10×2 = 124
     *   classic 4×12×4 外壳 = 192 − 2×10×2 = 152
     */
    ok('slim 外壳体素数 = 124', rs.voxelCount === 124, `得到 ${rs.voxelCount}`);
    ok('classic 外壳体素数 = 152', rc.voxelCount === 152, `得到 ${rc.voxelCount}`);
    // slim 的包围盒更窄（3 宽 vs 4 宽），体素更少、总顶点更少 —— 这是真正的几何差异
    const spanX = (r) => {
      let mn = Infinity; let mx = -Infinity;
      for (let i = 0; i < r.positions.length; i += 3) {
        mn = Math.min(mn, r.positions[i]); mx = Math.max(mx, r.positions[i]);
      }
      return mx - mn;
    };
    ok('slim 臂比 classic 窄', spanX(rs) < spanX(rc),
      `slim=${spanX(rs).toFixed(2)} classic=${spanX(rc).toFixed(2)}`);
    ok('slim 总顶点少于 classic', rs.positions.length < rc.positions.length,
      `slim=${rs.positions.length / 3} classic=${rc.positions.length / 3}`);
  }

  console.log('\n===== 8. 真实账号皮肤（HaoGE201123，微软正版 · slim）=====');
  {
    const { decodePng } = require('./_png.js');
    const skinPath = path.join(HERE, '_real-skin', 'HaoGE201123-skin.png');
    if (!fs.existsSync(skinPath)) {
      console.log(`  SKIP  未找到 ${skinPath}`);
    } else {
      const img = decodePng(skinPath);
      ok('真皮肤解码成功 64×64', img.width === 64 && img.height === 64,
        `${img.width}×${img.height}`);

      // 这张皮肤第二层**没有任何半透明像素**（已实测），所以阈值收紧不应损失任何体素
      let soft = 0;
      for (let i = 0; i < img.data.length; i += 4) {
        const a = img.data[i + 3];
        if (a > 0 && a < 255) soft += 1;
      }
      ok('真皮肤无半透明像素 ⇒ 新阈值不会误伤', soft === 0, `半透明 ${soft} 个`);

      // 逐层体素化（slim 手臂宽 3）
      const layers = [
        ['Hat_Layer', [-4, 0, -4], [4, 8, 4]],
        ['Body_Layer', [-4, 0, -2], [4, 12, 2]],
        ['Right_Leg_Layer', [-2, 0, -2], [2, 12, 2]],
        ['Left_Leg_Layer', [-2, 0, -2], [2, 12, 2]],
        ['Right_Arm_Layer', [-1.5, 0, -2], [1.5, 12, 2]],
        ['Left_Arm_Layer', [-1.5, 0, -2], [1.5, 12, 2]]
      ];

      // 已用独立脚本算出的期望值（真皮肤实测）
      const want = {
        Hat_Layer: [143, 484],
        Body_Layer: [63, 258],
        Right_Leg_Layer: [38, 148],
        Left_Leg_Layer: [39, 156],
        Right_Arm_Layer: [30, 94],
        Left_Arm_Layer: [30, 94]
      };

      let totalVox = 0;
      let totalFaces = 0;
      for (const [name, bmin, bmax] of layers) {
        const def = layerDefinition(name, true);
        const r = buildSolidVoxels({
          boundsMin: bmin,
          boundsMax: bmax,
          layerName: name,
          def,
          pixels: img.data,
          bitmapWidth: 64,
          bitmapHeight: 64
        });
        const faces = r.positions.length / 3 / 6;
        const [wv, wf] = want[name];
        totalVox += r.voxelCount;
        totalFaces += faces;
        ok(`${name} 体素 ${wv} / 面 ${wf}`, r.voxelCount === wv && faces === wf,
          `得到 ${r.voxelCount} / ${faces}`);
        ok(`${name} 每个体素都有可见面`, r.voxelCount === 0 || faces > 0);
      }

      ok('六层合计 343 体素 / 1234 面',
        totalVox === 343 && totalFaces === 1234,
        `得到 ${totalVox} / ${totalFaces}`);

      // 关键对比：旧实现（筛面片）在这张皮肤上只有 898 个零厚度三角形
      ok('新实现的面数 > 旧实现三角形数（说明生成了侧面）',
        totalFaces > 898, `${totalFaces} 面 vs 旧 898 三角形`);

      // 镂空判据：Hat_Layer 是图案状，不是整块
      const hatDef = layerDefinition('Hat_Layer', true);
      const hatR = buildSolidVoxels({
        boundsMin: [-4, 0, -4], boundsMax: [4, 8, 4],
        layerName: 'Hat_Layer', def: hatDef,
        pixels: img.data, bitmapWidth: 64, bitmapHeight: 64
      });
      ok('Hat_Layer 是镂空图案（体素远少于满壳 296）',
        hatR.voxelCount < 296 * 0.7,
        `${hatR.voxelCount} < ${Math.round(296 * 0.7)}`);
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  console.log('='.repeat(60));
  if (fail > 0) {
    console.log('\n失败项：');
    failures.forEach((f) => console.log('  · ' + f));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('验收脚本异常：', err);
  process.exitCode = 1;
});
