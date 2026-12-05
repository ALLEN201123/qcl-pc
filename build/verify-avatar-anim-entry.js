'use strict';
/**
 * 头像双层 + 动作入口 + 体素包围盒 的静态验收
 *
 * 这三个都是 2026-12-06 用户实测报出的问题，必须锁住防退化：
 *
 *   ① **头像双层**：脸必须内缩、帽层铺满。
 *      用户原话「右边显示的账号头像也没有头部/双层效果」。
 *      根因：旧实现两层都铺满 → 帽子把脸整个盖掉。
 *
 *   ② **长按人物选动作**：`skin.js` 必须有长按 + 右键监听，
 *      `home.js` 必须把 `viewer.onLongPress` 接上。
 *      用户原话「长按人物选择动作呢」。
 *
 *   ③ **体素包围盒必须用几何体局部坐标**：
 *      不能用 `Box3().setFromObject()`（会把父级世界变换乘进去），
 *      否则第二层错位、脚穿出身体。用户原话「双层效果全给被你搞偏」。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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

console.log('===== 1. 头像双层（脸内缩 + 帽层铺满）=====');
{
  const src = R('src/renderer/js/avatar.js');

  // 必须有 1/18 内缩
  ok('有 faceOffset = round(size / 18)', /size\s*\/\s*18/.test(src),
    '没找到 size/18');

  // 帽层必须先画且铺满整框（0,0,size,size）
  ok('帽层画到 (0,0,size,size)',
    /HAT\.x[^)]*0,\s*0,\s*size,\s*size\)/.test(src) ||
    /ctx\.drawImage\(img,\s*HAT\.x,\s*HAT\.y,\s*HAT\.w,\s*HAT\.h,\s*0,\s*0,\s*size,\s*size\)/.test(src),
    '帽层不是铺满');

  // 脸必须画到 offset..size-offset（不能是 0..size）
  ok('脸层内缩画（offset 起始）',
    /ctx\.drawImage\(img,\s*FACE\.x,\s*FACE\.y,\s*FACE\.w,\s*FACE\.h,\s*offset,\s*offset/.test(src),
    '脸层没有内缩');

  // 帽层必须先于脸层？不 —— 定稿是「脸先、帽后」，见 avatar.js 的说明
  const hatIdx = src.indexOf('HAT.x');
  const faceIdx = src.indexOf('FACE.x');
  ok('脸层在帽层之前绘制（定稿顺序）', hatIdx > 0 && faceIdx > 0 && faceIdx < hatIdx,
    `face@${faceIdx} hat@${hatIdx}`);

  // 不能出现「两层都铺满」的旧写法（脸的 dest 必须是 offset 起始）
  ok('不再出现两层都画到 (0,0,size,size)',
    !/FACE\.x,\s*FACE\.y,\s*FACE\.w,\s*FACE\.h,\s*0,\s*0,\s*size,\s*size/.test(src),
    '仍有旧写法');

  // 64×32 老皮肤没有帽层，不能内缩（否则头像缩小一圈）
  ok('无帽层时不内缩（保持大小）', /hasHat\s*\?\s*Math\.round\(size\s*\/\s*18\)\s*:\s*0/.test(src));
}

console.log('\n===== 2. 长按 / 右键打开动作面板 =====');
{
  const skin = R('src/renderer/js/skin.js');
  const home = R('src/renderer/js/pages/home.js');

  ok('skin.js 定义长按时长常量 LONG_PRESS_MS',
    /const\s+LONG_PRESS_MS\s*=\s*\d+/.test(skin));
  ok('长按时长 = 600ms（对齐安卓）',
    /const\s+LONG_PRESS_MS\s*=\s*600/.test(skin));
  ok('skin.js 有 onLongPress 回调钩子', /this\.onLongPress/.test(skin));
  ok('pointerdown 里启动长按计时', /_longPressTimer\s*=\s*setTimeout/.test(skin));
  ok('位移超过阈值时取消长按', /_longPressTimer[\s\S]{0,200}clearTimeout/.test(skin));
  ok('pointerup 里清理计时器', /_onPointerUp[\s\S]{0,400}clearTimeout\(this\._longPressTimer\)/.test(skin));
  ok('有右键监听 contextmenu', /addEventListener\('contextmenu'/.test(skin));
  ok('destroy 时移除 contextmenu', /removeEventListener\('contextmenu'/.test(skin));

  ok('home.js 把 viewer.onLongPress 接上', /viewer\.onLongPress\s*=/.test(home));
  ok('长按直接展开面板（不 toggle）',
    /onLongPress\s*=\s*\(\)\s*=>\s*\{[\s\S]{0,220}animsEl\.hidden\s*=\s*false/.test(home));
}

console.log('\n===== 3. 体素包围盒必须用局部坐标 + 单位一致 =====');
{
  const skin = R('src/renderer/js/skin.js');

  ok('用 geometry.computeBoundingBox',
    /layerGeo\.computeBoundingBox\(\)/.test(skin) || /\.computeBoundingBox\(\)/.test(skin));

  // 第二层区块内不能用 setFromObject 算包围盒
  //（注释里提到它是在解释「为什么不能用」，要排除掉再判断）
  const start = skin.indexOf('第二层：逐像素体素化');
  ok('找到第二层区块', start > 0);
  const layerBlock = start > 0 ? skin.slice(start, start + 3600) : '';
  const codeLines = layerBlock
    .split('\n')
    .filter((l) => !/^\s*(\*|\/\/)/.test(l)) // 去掉注释行
    .join('\n');
  ok('第二层代码里不再用 setFromObject', !/setFromObject/.test(codeLines),
    '仍在使用 setFromObject');

  // 但模型整体居中那一处必须保留（不然人物偏到画外）
  ok('模型居中仍用 setFromObject（这是对的）',
    /new THREE\.Box3\(\)\.setFromObject\(root\)/.test(skin));

  // 必须记录「米制 vs 像素制」这个坑
  ok('注释记录了单位空间不一致的坑',
    /单位|米制|UNIT_TO_PIXEL/.test(layerBlock));

  // 体素挂载必须原样复制 obj.scale（不能再乘除 16）
  ok('体素挂载时 solid.scale.copy(obj.scale)',
    /solid\.scale\.copy\(obj\.scale\)/.test(skin));
  ok('没有对体素做 ÷16 / ×16 缩放',
    !/obj\.scale\.[xyz]\s*\/\s*UNIT_TO_PIXEL/.test(skin) &&
    !/obj\.scale\.[xyz]\s*\*\s*UNIT_TO_PIXEL/.test(skin));
}

console.log('\n===== 4. 11 个动作清单完整性 =====');
{
  const anim = R('src/renderer/js/animations.js');
  const ids = [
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
  for (const id of ids) {
    ok(`动作 ${id} 已注册`, anim.includes(`'${id}'`));
  }
  ok('默认动作 proc:idle', /DEFAULT_ANIMATION_ID\s*=\s*'proc:idle'/.test(anim));

  const skin = R('src/renderer/js/skin.js');
  ok('_tickProcAnimation 每帧 pose.reset()',
    /_tickProcAnimation[\s\S]{0,700}pose\.reset\(\)/.test(skin));

  // 绝对角 → 局部角（父子继承）：必须有 inv(...).multiply(...)
  ok('有「父绝对求逆 × 自身」的局部化换算',
    /inv\(qBody\)\.multiply\(/.test(skin) && /inv\(qRoot\)\.multiply\(/.test(skin),
    '缺少父子继承换算');
  ok('腿归到 Orbit 下（兄弟关系）', /Right_Leg:\s*inv\(qRoot\)/.test(skin));
  ok('头/手/披风归到 Body 下', /Head:\s*inv\(qBody\)/.test(skin));

  // 位移基准必须是 FCL_BASE
  ok('导入并使用 FCL_BASE', /FCL_BASE/.test(skin));
  ok('位移 = 绝对 − FCL_BASE',
    /p\[0\]\s*-\s*b\[0\]/.test(skin) && /p\[1\]\s*-\s*b\[1\]/.test(skin));
}

console.log('\n===== 5. 双层体素化仍在（不能退化回筛面片）=====');
{
  const skin = R('src/renderer/js/skin.js');
  const solid = R('src/renderer/js/solidlayer.js');

  ok('skin.js 调 buildSolidVoxels', /buildSolidVoxels\(/.test(skin));
  ok('solidlayer 阈值 = 255', /OPAQUE_ALPHA\s*=\s*255/.test(solid));
  ok('solidlayer 有相邻面剔除', /hasVoxel\(/.test(solid));
  ok('solidlayer 有缩放校正', /applyScaleCorrection/.test(solid));
  ok('头 ×1.05', /isHead\s*\?\s*1\.05/.test(solid));
  ok('四肢 ×1.02', /isHead\s*\?\s*1\.05\s*:\s*1\.02/.test(solid));
}

console.log('\n' + '='.repeat(60));
console.log(`  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
console.log('='.repeat(60));
if (fail > 0) {
  console.log('\n失败项：');
  failures.forEach((f) => console.log('  · ' + f));
  process.exitCode = 1;
}
