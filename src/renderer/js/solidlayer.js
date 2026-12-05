/**
 * QCL 电脑版 · 双层皮肤体素化（移植自安卓版 1.6.6 `SolidSkinLayer.kt`）
 *
 * ## 为什么要重写
 *
 * PC 端 1.1.0 及以前用的是 `skin.js` 的 `buildSolidGeometry()`：
 * 它把 glTF 的零厚度面片层按**三角形**筛一遍，UV 三点 + 重心全 `alpha >= 26` 才留下。
 *
 * 这有两个问题，正好对上用户反馈的「双层全铺」：
 *
 *   ① **阈值太宽**：安卓版 1.6.6 已实测改成 `alpha == 255`（只收全不透明），
 *      PC 端还停在 `>= 26`，把第二层里的半透明阴影像素也当成了实体
 *      ⇒ 第二层比该有的厚度**多出一圈**，边缘毛糙。
 *
 *   ② **没有体素化**：只筛三角形 = 保留原零厚度面片，
 *      相邻像素之间没有侧面、没有面剔除、没有方向法线 ⇒ 看起来是「一层贴纸铺上去」，
 *      而不是「一层有厚度的方块」。安卓端的立体感来自**每个不透明像素生成一个六面立方体，
 *      相邻体素之间剔除共面**。
 *
 * ## 算法（逐行对应 SolidSkinLayer.kt，不要凭感觉改）
 *
 *   1. 遍历部件六个面的 UV 格点，取像素；`alpha == 255` 才算体素
 *   2. 同一体素被多面命中时，各面各留自己的 UV 锚点（避免采样到错位邻居像素）
 *   3. 生成立方体时，邻位有体素就剔除那一面
 *   4. 头 ×1.05、四肢 ×1.02（仅 x/z）、身 ×1.0 —— 复刻 Axolotl 的缩放校正
 *   5. UV 内缩 1/4096 像素，防 NEAREST 采样渗色
 *   6. 立方体间留 epsilon 重叠，消接缝
 */

/** 纹理边长（皮肤归一化后恒为 64） */
const TEXTURE_SIZE = 64;

/** 只收全不透明像素。安卓版 FCL `SolidSkinLayer` L187 实测值 */
export const OPAQUE_ALPHA = 255;

/** 面序号（3D Skin Layers 的模型空间面命名） */
const DOWN = 0;
const UP = 1;
const NORTH = 2;
const SOUTH = 3;
const WEST = 4;
const EAST = 5;

/**
 * 第二层部件 UV 定义 `[宽, 高, 深, u, v]`。
 * 与安卓版 `GltfModel.layerDefinition()` 逐字一致（Minecraft 皮肤规范）。
 *
 * @param {string} name  glTF 节点名
 * @param {boolean} slim 细手臂模型（手臂宽 3）
 * @returns {number[]|null}
 */
export function layerDefinition(name, slim) {
  switch (name) {
    case 'Hat_Layer':
      return [8, 8, 8, 32, 0];
    case 'Body_Layer':
      return [8, 12, 4, 16, 32];
    case 'Right_Leg_Layer':
      return [4, 12, 4, 0, 32];
    case 'Left_Leg_Layer':
      return [4, 12, 4, 0, 48];
    case 'Right_Arm_Layer':
      return [slim ? 3 : 4, 12, 4, 40, 32];
    case 'Left_Arm_Layer':
      return [slim ? 3 : 4, 12, 4, 48, 48];
    default:
      return null;
  }
}

/** 面上 (u,v) 格点 → 体素坐标与纹理像素；越界返回 null */
function facePixel(face, u, v, width, height, depth, u0, v0) {
  switch (face) {
    case DOWN:
      return { x: u, y: height - 1, z: depth - 1 - v, tu: u0 + depth + u, tv: v0 + v };
    case UP:
      return { x: u, y: 0, z: depth - 1 - v, tu: u0 + depth + width + u, tv: v0 + v };
    case NORTH:
      return { x: width - 1 - u, y: height - 1 - v, z: 0, tu: u0 + depth + u, tv: v0 + depth + v };
    case SOUTH:
      return {
        x: u,
        y: height - 1 - v,
        z: depth - 1,
        tu: u0 + depth + width + depth + u,
        tv: v0 + depth + v
      };
    case WEST:
      return { x: width - 1, y: height - 1 - v, z: depth - 1 - u, tu: u0 + u, tv: v0 + depth + v };
    case EAST:
      return { x: 0, y: height - 1 - v, z: u, tu: u0 + depth + width + u, tv: v0 + depth + v };
    default:
      return null;
  }
}

/** 源面命名与几何面命名轴向相反（down↔up、west↔east） */
function flipFace(face) {
  switch (face) {
    case DOWN:
      return UP;
    case UP:
      return DOWN;
    case WEST:
      return EAST;
    case EAST:
      return WEST;
    default:
      return face;
  }
}

/** 体素三维坐标打包成一个整数 key */
function voxelKey(x, y, z) {
  return x | (y << 8) | (z << 16);
}

/**
 * 按像素重建一个部件的体素网格。
 *
 * @param {object} opts
 * @param {number[]} opts.boundsMin  网格局部包围盒最小角（像素单位）
 * @param {number[]} opts.boundsMax  网格局部包围盒最大角
 * @param {string}   opts.layerName  glTF 节点名（决定缩放校正）
 * @param {number[]} opts.def        `layerDefinition()` 的返回值
 * @param {Uint8ClampedArray} opts.pixels RGBA 行主序像素
 * @param {number}   opts.bitmapWidth 位图宽度
 * @param {number}   [opts.bitmapHeight] 位图高度（默认同宽）
 * @returns {{positions:Float32Array, normals:Float32Array, uvs:Float32Array, voxelCount:number}|null}
 */
export function buildSolidVoxels(opts) {
  const { boundsMin, boundsMax, layerName, def, pixels, bitmapWidth } = opts || {};
  const bitmapHeight = opts && opts.bitmapHeight ? opts.bitmapHeight : bitmapWidth;
  /**
   * 单位比例：包围盒用的世界单位 / 目标像素单位。
   *   · 手机端把顶点乘到像素制（1 单位 = 16 像素），传 16 或不传；
   *   · PC 端 glTF 是米制，体素直接在米空间生成，传 1。
   * epsilon / inset 这类"亚像素"量必须按这个比例缩，否则在米制下
   * 0.01 的接缝补偿会变成 0.16 像素的可见空隙。
   */
  const unitScale = opts && opts.unitScale != null ? opts.unitScale : 1;
  if (!def || !pixels || !bitmapWidth) return null;

  const [width, height, depth, u0, v0] = def;
  const voxel = [
    (boundsMax[0] - boundsMin[0]) / width,
    (boundsMax[1] - boundsMin[1]) / height,
    (boundsMax[2] - boundsMin[2]) / depth
  ];

  const isOpaque = (u, v) => {
    if (u < 0 || v < 0 || u >= bitmapWidth || v >= bitmapHeight) return false;
    const idx = v * bitmapWidth + u;
    if (idx * 4 + 3 >= pixels.length) return false;
    // ★ 只收 alpha == 255。放宽就会凭空多出一圈体积（安卓版 1.6.6 已实测）
    return pixels[idx * 4 + 3] === OPAQUE_ALPHA;
  };

  // ---- 1. 六面 UV 格点 → 体素集合，各面记录自己的 UV 锚点 ----
  /** @type {Map<number, {pos:number[], anchors:object}>} */
  const voxels = new Map();
  for (let face = 0; face < 6; face += 1) {
    const faceWidth = face === WEST || face === EAST ? depth : width;
    const faceHeight = face === DOWN || face === UP ? depth : height;
    for (let u = 0; u < faceWidth; u += 1) {
      for (let v = 0; v < faceHeight; v += 1) {
        const p = facePixel(face, u, v, width, height, depth, u0, v0);
        if (!p) continue;
        if (!isOpaque(p.tu, p.tv)) continue;
        const key = voxelKey(p.x, p.y, p.z);
        let entry = voxels.get(key);
        if (!entry) {
          entry = { pos: [p.x, p.y, p.z], anchors: {} };
          voxels.set(key, entry);
        }
        entry.anchors[flipFace(face)] = [p.tu, p.tv];
      }
    }
  }

  if (voxels.size === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      voxelCount: 0
    };
  }

  // ---- 2. 逐体素生成可见面立方体（邻位有体素则剔面） ----
  const pos = [];
  const nrm = [];
  const uvsOut = [];
  /**
   * 相邻立方体微量重叠：glTF 网格边界常带小数坐标，投影后固定间隙仍可见。
   * 用**体素边长的 1%** 而不是绝对值 —— 这样在米制和像素制下观感一致。
   */
  const epsilon = 0.01;
  const min = [0, 0, 0];
  const max = [0, 0, 0];

  const hasVoxel = (x, y, z) => voxels.has(voxelKey(x, y, z));

  const pushQuad = (corners, normal, quads) => {
    const order = [0, 1, 2, 0, 2, 3];
    for (const idx of order) {
      const ci = idx * 3;
      pos.push(corners[ci], corners[ci + 1], corners[ci + 2]);
      nrm.push(normal[0], normal[1], normal[2]);
      uvsOut.push(quads[idx][0], quads[idx][1]);
    }
  };

  for (const entry of voxels.values()) {
    for (let c = 0; c < 3; c += 1) {
      min[c] = boundsMin[c] + entry.pos[c] * voxel[c] - voxel[c] * epsilon;
      max[c] = min[c] + voxel[c] + voxel[c] * epsilon * 2;
    }

    const a = entry.anchors;
    const fallback =
      a[NORTH] || a[SOUTH] || a[WEST] || a[EAST] || a[DOWN] || a[UP] || null;
    if (!fallback) continue;

    const inset = 1 / 4096;
    const faceUv = (face, du, dv) => {
      const anc = a[face] || fallback;
      return [
        (anc[0] + du + (du === 0 ? inset : -inset)) / TEXTURE_SIZE,
        (anc[1] + dv + (dv === 0 ? inset : -inset)) / TEXTURE_SIZE
      ];
    };

    const [x, y, z] = entry.pos;

    if (!hasVoxel(x, y, z - 1)) {
      pushQuad(
        [max[0], min[1], min[2], min[0], min[1], min[2], min[0], max[1], min[2], max[0], max[1], min[2]],
        [0, 0, -1],
        [faceUv(NORTH, 1, 1), faceUv(NORTH, 0, 1), faceUv(NORTH, 0, 0), faceUv(NORTH, 1, 0)]
      );
    }
    if (!hasVoxel(x, y, z + 1)) {
      pushQuad(
        [min[0], min[1], max[2], max[0], min[1], max[2], max[0], max[1], max[2], min[0], max[1], max[2]],
        [0, 0, 1],
        [faceUv(SOUTH, 0, 1), faceUv(SOUTH, 1, 1), faceUv(SOUTH, 1, 0), faceUv(SOUTH, 0, 0)]
      );
    }
    if (!hasVoxel(x, y - 1, z)) {
      pushQuad(
        [min[0], min[1], min[2], max[0], min[1], min[2], max[0], min[1], max[2], min[0], min[1], max[2]],
        [0, -1, 0],
        [faceUv(DOWN, 1, 1), faceUv(DOWN, 0, 1), faceUv(DOWN, 0, 0), faceUv(DOWN, 1, 0)]
      );
    }
    if (!hasVoxel(x, y + 1, z)) {
      pushQuad(
        [min[0], max[1], max[2], max[0], max[1], max[2], max[0], max[1], min[2], min[0], max[1], min[2]],
        [0, 1, 0],
        [faceUv(UP, 1, 0), faceUv(UP, 0, 0), faceUv(UP, 0, 1), faceUv(UP, 1, 1)]
      );
    }
    if (!hasVoxel(x - 1, y, z)) {
      pushQuad(
        [min[0], min[1], min[2], min[0], min[1], max[2], min[0], max[1], max[2], min[0], max[1], min[2]],
        [-1, 0, 0],
        [faceUv(WEST, 0, 1), faceUv(WEST, 1, 1), faceUv(WEST, 1, 0), faceUv(WEST, 0, 0)]
      );
    }
    if (!hasVoxel(x + 1, y, z)) {
      pushQuad(
        [max[0], min[1], max[2], max[0], min[1], min[2], max[0], max[1], min[2], max[0], max[1], max[2]],
        [1, 0, 0],
        [faceUv(EAST, 0, 1), faceUv(EAST, 1, 1), faceUv(EAST, 1, 0), faceUv(EAST, 0, 0)]
      );
    }
  }

  // ---- 3. 缩放校正（头 1.05、四肢 x/z 1.02、身不动） ----
  applyScaleCorrection(pos, layerName);

  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    uvs: new Float32Array(uvsOut),
    voxelCount: voxels.size
  };
}

/**
 * 缩放校正（复刻 Axolotl）：头 ×1.05、四肢 ×1.02（仅 x/z）、身 ×1.0。
 * 目的是让第二层与第一层之间留出可见的空气缝，避免 z-fighting。
 */
function applyScaleCorrection(pos, layerName) {
  if (layerName === 'Body_Layer') return;
  const isHead = layerName === 'Hat_Layer';
  const sx = isHead ? 1.05 : 1.02;
  const sy = isHead ? 1.05 : 1.0;
  const sz = isHead ? 1.05 : 1.02;
  if (pos.length === 0) return;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i] < minX) minX = pos[i];
    if (pos[i] > maxX) maxX = pos[i];
    if (pos[i + 1] < minY) minY = pos[i + 1];
    if (pos[i + 1] > maxY) maxY = pos[i + 1];
    if (pos[i + 2] < minZ) minZ = pos[i + 2];
    if (pos[i + 2] > maxZ) maxZ = pos[i + 2];
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = cx + (pos[i] - cx) * sx;
    pos[i + 1] = cy + (pos[i + 1] - cy) * sy;
    pos[i + 2] = cz + (pos[i + 2] - cz) * sz;
  }
}
