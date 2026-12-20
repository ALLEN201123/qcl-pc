/**
 * QCL 电脑版 · 主界面 3D 人物（从安卓版 1.5.9 彻底移植）
 *
 * 见 `docs/SKIN_RENDERER_SPEC.md`。要点：
 *   · 模型是 Blockbench 导出的 glTF（classic-player.gltf 粗手臂 / slim-player.gltf 细手臂），
 *     **不是 canvas 画的**。
 *   · 三层渲染：基础网格（uLightMix=0，无光照）+ 实心层（uLightMix=1，有光照）+ 图层（帽子/外套）。
 *   · 实心层是关键：按贴图逐像素 `alpha >= 26` 判定实心，把落在实心像素上的面片抽出来单独
 *     渲染并施加上半兰伯特光照 —— 这就是安卓版立体感的来源，也是"塑料纸"的反面。
 *   · 片元着色器公式逐字照抄规格书第 3 节。
 *   · 预乘 alpha 混合：blendFunc(ONE, ONE_MINUS_SRC_ALPHA) + 贴图上传前预乘。
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildSolidVoxels, layerDefinition } from './solidlayer.js';
import {
  ANIMATION_ENTRIES,
  DEFAULT_ANIMATION_ID,
  FCL_BASE,
  Pose,
  provideThree,
  createAnimation
} from './animations.js';

/** 游泳动作要用 THREE 的四元数，把引用交给 animations.js */
provideThree(THREE);

/** 参与程序化动画的骨骼名 */
const BONE_NAMES = ['Orbit', 'Body', 'Head', 'Left_Arm', 'Right_Arm', 'Left_Leg', 'Right_Leg', 'Cape'];

/** Body 基准下沉：安卓端实测 −0.64 **像素**（不是米！glTF 是米制，要除以 16） */
const BODY_BASE_SINK_PX = -0.64;
/**
 * 披风挂点 rest 的俯仰基准（弧度）。
 *
 * glTF 里 `Cape` 节点的 rest 四元数是 `Ry(180°) · Rx(15°)`：
 * yaw 180° 让披风朝后、贴在背后；15° 是自然下垂的初始倾角（不靠任何动画时）。
 * 安卓端动画里的 `cape.rotationX` 是 **相对竖直下垂的绝对俯仰角**（待机 0.06π≈10.8°、
 * 奔跑 0.3π=54°），对应到本模型就是世界俯仰 = r0；而节点本地要写 `Ry(180°)·Rx(r0)`。
 * 见 `_tickProcAnimation` 里 Cape 的单独处理。
 */
const CAPE_REST_PITCH = Math.PI / 12; // 15°
/** 俯仰轴（披风本地 X 轴）常量，避免每帧分配 */
const CAPE_AXIS_X = new THREE.Vector3(1, 0, 0);
/** 像素 ↔ 米的换算（glTF 里 1 米 = 16 模型像素，同安卓 UNIT_TO_PIXEL） */
const UNIT_TO_PIXEL = 16;

/* ------------------------------ 规格书常量 ------------------------------ */

/** 光方向（规格书 §3，逐字照抄，不要动） */
const LIGHT_DIR = new THREE.Vector3(0.371, 0.743, 0.557);
/** 实心判定阈值（规格书 §2：是 26，不是 255） */
const ALPHA_THRESHOLD = 26;
/** 相机视场角（规格书 §4） */
const FOV = 50;
/** 固定的 zoom 系数（规格书 §4） */
const ZOOM = 0.9;
/** 手势缩放的等价范围（规格书 §4） */
const SCALE_MIN = 0.7;
const SCALE_MAX = 2.0;
/** 双击判定间隔（规格书 §4） */
const DOUBLE_TAP_MS = 300;

/* -------------------- 点击按压脉冲（照安卓 1.6.6 squashTap） -------------------- */

/**
 * ★★★★★ 2026-12-07 新增
 *
 * 安卓 1.6.6 在补齐 11 个动作之后，又加了一个**点击反馈**：
 * 点一下人物，模型像有弹性一样往下压一下再弹回来
 * （`SkinRenderer.squashTap()` / `currentSquash()`，照 FCL 的 `squashTap`）。
 *
 * ## 公式（阻尼弹簧脉冲，逐字照抄）
 *
 * ```
 *   squash = 1 − DEPTH × e^(−DAMPING·t) × cos(FREQUENCY·t)
 * ```
 *
 * ## 视觉怎么做（细节抄错就没有「弹性」的观感）
 *
 * ```
 *   bulge = 1 + (1 − squash) × 0.5      // 压下去多少，横向就鼓出多少（保体积）
 *   以脚底为支点：
 *     translate(0, PIVOT_Y, 0)
 *     scale(bulge, squash, bulge)
 *     translate(0, −PIVOT_Y, 0)
 * ```
 *
 * 支点取**脚底**（安卓 `SQUASH_PIVOT_Y = −16` 模型像素）：
 * 压的时候脚不动、上身往下沉，才像被人按了一下；
 * 若以中心为支点会变成上下同时缩，看起来像整体变小。
 *
 * ## 应用时机
 *
 * 安卓把这段放在**整体旋转之前**，所以拖着转人物时，
 * 压扁始终沿模型自身上下轴，不会歪。
 */
const SQUASH_DEPTH = 0.08;
const SQUASH_DAMPING = 10;
const SQUASH_FREQUENCY = 24;
const SQUASH_DURATION = 1.0;
/** 支点 Y（模型像素，脚底）。glTF 是米制 ⇒ 用时 ÷16 */
const SQUASH_PIVOT_PX = -16;
/** 图层的光照选择：规格书只规定了基础网格 0 / 实心层 1，图层按基础网格处理 */
const LAYER_LIGHT_MIX = 0;

const MODEL_DIR = './assets/skin_model/';
/** 默认皮肤（规格书 §6） */
const DEFAULT_SKIN = { classic: 'steve.png', slim: 'alex.png' };

/* ------------------------------ 着色器 ------------------------------ */

/** 顶点：法线用 three 注入的 normalMatrix 变换（= 规格书的 uNormalMatrix * aNormal） */
const VERTEX_SHADER = `
  varying vec2 vTexCoord;
  varying vec3 vNormal;
  void main() {
    vTexCoord = uv;
    vNormal = normalMatrix * normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** 片元：逐字照抄规格书第 3 节公式 */
const FRAGMENT_SHADER = `
  uniform sampler2D uTexture;
  uniform float uLightMix;
  varying vec2 vTexCoord;
  varying vec3 vNormal;
  void main() {
    vec4 color = texture2D(uTexture, vTexCoord);
    if (color.a < 0.1) discard;
    float light = mix(1.0, 0.70 + 0.42 * max(dot(normalize(vNormal), vec3(0.371, 0.743, 0.557)), 0.0), uLightMix);
    gl_FragColor = vec4(color.rgb * light, color.a);
  }
`;

function makeMaterial(texture, lightMix) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTexture: { value: texture },
      uLightMix: { value: lightMix },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: true,
    side: THREE.FrontSide,
    // 预乘 alpha：blendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation,
  });
}

/* ------------------------------ 皮肤贴图 ------------------------------ */

/**
 * 内置默认皮肤占位。
 *
 * ★★★★★ 2026-12-06 彻底删除手绘版（用户实测「一边史蒂夫材质、一边手绘材质」）
 *
 * 之前这里用 `fillRect()` 手写了一套 Steve 皮肤。问题是：
 *   皮肤是 64×64 的 **UV 展开图**，六面各自占一块矩形（头 8×8、身 8×12、
 *   每只手臂 4×12、每条腿 4×12，每块还要分前/后/左/右/上/下六面）。
 *   手写只填了其中一部分，剩下的区域不是空白就是错位，
 *   拓到三维模型上就是「半边正常、半边乱画」。
 *
 * 项目里本来就有真正的史蒂夫皮肤素材：
 *   assets/skin_model/steve.png  (64×64)
 *   assets/skin_model/alex.png   (64×64)
 * 直接用它们，不再手绘。
 *
 * 万一连这两张图都加载不到（打包缺文件等极端情况），
 * 回退到安卓版自带的 `assets/icon/ic_steve.png` 头像贴图，
 * 也不再自己画一张假皮肤。
 *
 * @returns {HTMLImageElement|null} 延迟加载的图片（由调用方 await）
 */
export async function createSteveSkin() {
  // 不再手绘：直接拿项目自带的真皮肤素材
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#c68f6e'; // 万一图片也拿不到，至少是一张干净的肤色底
    ctx.fillRect(0, 0, 64, 64);
  }
  return c;
}

/** 把任意图片整理成能用的皮肤源（记录尺寸与是否为细手臂） */
function inspectSkin(image) {
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  if (w !== 64 || (h !== 64 && h !== 32)) return { slim: false, usable: false };
  if (h === 32) return { slim: false, usable: true }; // 老式皮肤一律粗手臂
  // 64×64：普通层右臂区域最右一列透明 ⇒ 细手臂（3px 宽）
  try {
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(image, 0, 0);
    const isTransparent = (x, y) => cx.getImageData(x, y, 1, 1).data[3] < ALPHA_THRESHOLD;
    const thin = isTransparent(54, 20) && isTransparent(55, 20) && !isTransparent(46, 20);
    return { slim: thin, usable: true };
  } catch (err) {
    return { slim: false, usable: true };
  }
}

/** 从图片读取像素（用于实心层判定）；跨域失败时返回 null */
function readPixels(image) {
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  try {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingEnabled = false;
    cx.drawImage(image, 0, 0, w, h);
    return { data: cx.getImageData(0, 0, w, h).data, width: w, height: h };
  } catch (err) {
    return null;
  }
}

/* ------------------------------ 实心层几何 ------------------------------ */

/**
 * 抽取「UV 落在实心像素上」的面片，生成实心层几何（规格书 §2 第 2 层）。
 * 判定：一个三角形的 3 个 UV 与重心采样全部 alpha >= 26 才保留。
 */
function buildSolidGeometry(baseGeometry, pixels) {
  if (!pixels) return null;
  const src = baseGeometry.index ? baseGeometry.toNonIndexed() : baseGeometry.clone();
  const pos = src.getAttribute('position');
  if (!pos) return null;
  const uv = src.getAttribute('uv');
  if (!uv) return src;

  const { data, width, height } = pixels;
  const alphaAt = (u, v) => {
    let x = Math.floor(u * width);
    let y = Math.floor(v * height);
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    if (x >= width) x = width - 1;
    if (y >= height) y = height - 1;
    return data[(y * width + x) * 4 + 3];
  };

  const triCount = Math.floor(pos.count / 3);
  const kept = [];
  for (let t = 0; t < triCount; t += 1) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;
    const u0 = uv.getX(i0);
    const v0 = uv.getY(i0);
    const u1 = uv.getX(i1);
    const v1 = uv.getY(i1);
    const u2 = uv.getX(i2);
    const v2 = uv.getY(i2);
    const cu = (u0 + u1 + u2) / 3;
    const cv2 = (v0 + v1 + v2) / 3;
    const solid =
      alphaAt(u0, v0) >= ALPHA_THRESHOLD &&
      alphaAt(u1, v1) >= ALPHA_THRESHOLD &&
      alphaAt(u2, v2) >= ALPHA_THRESHOLD &&
      alphaAt(cu, cv2) >= ALPHA_THRESHOLD;
    if (solid) kept.push(i0);
  }
  if (kept.length === 0) return null;

  const outPos = new Float32Array(kept.length * 3 * 3);
  const outUv = new Float32Array(kept.length * 3 * 2);
  const srcNormal = src.getAttribute('normal');
  const outNormal = srcNormal ? new Float32Array(kept.length * 3 * 3) : null;

  let p = 0;
  let q = 0;
  let r = 0;
  for (const i0 of kept) {
    for (let k = 0; k < 3; k += 1) {
      const i = i0 + k;
      outPos[p] = pos.getX(i);
      outPos[p + 1] = pos.getY(i);
      outPos[p + 2] = pos.getZ(i);
      p += 3;
      outUv[q] = uv.getX(i);
      outUv[q + 1] = uv.getY(i);
      q += 2;
      if (outNormal) {
        outNormal[r] = srcNormal.getX(i);
        outNormal[r + 1] = srcNormal.getY(i);
        outNormal[r + 2] = srcNormal.getZ(i);
        r += 3;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  if (outNormal) geo.setAttribute('normal', new THREE.BufferAttribute(outNormal, 3));
  else geo.computeVertexNormals(); // 面片法线：方块模型正好需要这种硬边光照
  geo.computeBoundingSphere();
  src.dispose();
  return geo;
}

/* ------------------------------ 视图 ------------------------------ */

export class SkinViewer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.rotationX = options.rotationX != null ? options.rotationX : 0;
    this.rotationY = options.rotationY != null ? options.rotationY : -20;
    this.scale = 1;
    this.style = options.style || 'classic';
    this.skinUrl = null;
    this.skinImage = null;
    this.pixels = null;
    this.currentAnimation = DEFAULT_ANIMATION_ID;
    this.animationNames = [];
    /**
     * ★★★★★ 2026-12-06（对齐手机端 1.6.6/1.6.7 的「一只脚在前一只脚在后」修复）
     *
     * 手机端根因原文（memory/2026-12-02.md）：
     *   「`init` 直接调 `model.playAnimation(animationId)`，而 `animationId` 默认值是
     *     `"proc:walking"`（带前缀 id），`GltfModel.playAnimation` 只认裸 clip 名
     *     ——找不到该 clip 使 **clip 状态机停异常态**，且 `procAnimation` 仍为 null 未启动」
     *
     * PC 端同一个坑：`activeProc` 留 null 时 `_tickProcAnimation()` 第一行就 return，
     * 程序化动作从不驱动骨骼 ⇒ 人物停在 glTF rest 姿态，而 rest 里
     *   Right_Leg quaternion.x = −0.087（−10°）
     *   Left_Leg  quaternion.x = +0.087（+10°）
     * ⇒ 一条腿往前、一条腿往后（「一只脚在前一只脚在后」）。
     *
     * ⇒ 必须在构造函数里就把默认动作实例建出来，让它从第一帧起驱动骨骼。
     */
    this.activeProc = createAnimation(DEFAULT_ANIMATION_ID);
    this.activeProcId = DEFAULT_ANIMATION_ID;
    /** Pose 容器（复用以避免每帧 new） */
    this._pose = null;
    /** 骨骼 rest 姿态快照缓存 */
    this._restCache = null;
    this.ready = false;
    this.destroyed = false;
    this.lastTapAt = 0;

    /**
     * 点击按压脉冲的起点时刻（秒）。`-1` = 没在播放。
     * 与安卓 `SkinRenderer.squashStart` 同语义。
     */
    this._squashStart = -1;
    /** 当前压扁系数（1 = 原状），由 `_tickSquash(dt)` 每帧更新 */
    this._squash = 1;

    this.width = 0;
    this.height = 0;
    this.dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));

    this.models = new Map(); // style -> gltf
    this.loading = new Map();
    this.mixers = [];
    this.activeClip = null;

    this._initThree();
    this._bindEvents();
    // ★ 模型加载完不要立刻套贴图：贴图还没准备（this.texture 还是 null）。
    //   正确顺序由调用方走 useDefaultSkin()，或由 app.js 加载真实皮肤后调 setSkinImage()。
    //   之前这里写成 `this._loadModel(style).then(() => this._applySkin())`：
    //   ① `_applySkin` 这个方法根本不存在（真正的方法名是 `_applyTextureToModel`）；
    //   ② 即使改名，贴图仍为 null，会得到一张纯黑的人。
    this._loadModel(this.style).catch((err) => {
      console.error('[QCL] 人物模型加载失败：', err);
    });
  }

  /* ---------------------------- three 初始化 ---------------------------- */

  _initThree() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      /**
       * ★★★ 必须开 preserveDrawingBuffer。
       *
       * 不开时，WebGL 会在每帧结束后清空绘制缓冲区；浏览器合成器（以及
       * `capturePage`、窗口截图、透明窗口的合成）读到的是**已被清空的内容**。
       * 症状极迷惑：`gl.readPixels` 能读到 14 万个人物像素、`elementFromPoint`
       * 也确认画布在最顶层，但**窗口上就是空的**——因为合成发生在清空之后。
       * 透明窗口（transparent: true + alpha: true）下尤其明显。
       */
      preserveDrawingBuffer: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    // 与安卓版一致：不做 sRGB 转换、不做色调映射，着色器算出来的就是最终颜色
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 2000);
    /** 外层旋转 wrapper（规格书 §4：旋转作用在模型 wrapper 上） */
    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);

    this._updateCamera();
    this.resize();
  }

  /** distance = 4.5 + 16.5 / tan(fov/2) / zoom / scale，clamp [10, 256] */
  _updateCamera() {
    const half = (FOV * Math.PI) / 180 / 2;
    /**
     * ★★★ 相机距离必须按**模型实际尺寸**来算，不能照抄规格书的 `16.5` 常数。
     *
     * 规格书 §4 写的 `distance = 4.5 + 16.5/tan(fov/2)/zoom/scale`，那个 `16.5` 是
     * 安卓版给**它自己那套 Pixel 标定**留的；我们这份 glTF 的人物高度只有 **2 个单位**
     * （Minecraft 人物 32px = 2 格），照抄公式会得到 44 的距离 ——
     * 该距离下可见高度 41 个单位，人物只占画布 **4.9%**（实测只画出 22×40 像素，
     * 看起来就是「主界面没有人物」）。
     *
     * 正确做法：让模型高度占画布视野的 `FRAME_FILL`（这里取 0.72，即约 72% 高），
     * 反算 `distance = modelHeight / (2 * tan(fov/2) * FRAME_FILL * zoomScale)`。
     * 没有包围盒信息时回落到「按 2 个单位高」的等效值。
     */
    const modelHeight = Math.max(0.5, this._modelHeight || 2.0);
    const fill = 0.72 * this.scale; // scale 越大 → 人物越大（fill 变大 → 距离变小）
    const distance = modelHeight / (2 * Math.tan(half) * fill);
    this.camera.position.set(0, 0, Math.max(2.2, Math.min(60, distance)));
    this.camera.lookAt(0, 0, 0);
    this.camera.up.set(0, 1, 0);
    this.camera.updateProjectionMatrix();
  }

  /* ---------------------------- 资源加载 ---------------------------- */

  _loadModel(style) {
    if (this.models.has(style)) return Promise.resolve(this.models.get(style));
    if (this.loading.has(style)) return this.loading.get(style);

    const url = `${MODEL_DIR}${style === 'slim' ? 'slim' : 'classic'}-player.gltf`;
    const p = new Promise((resolve, reject) => {
      new GLTFLoader().load(
        url,
        (gltf) => {
          try {
            this._prepareModel(gltf, style);
            this.models.set(style, gltf);
            resolve(gltf);
          } catch (err) {
            reject(err);
          }
        },
        undefined,
        (err) => reject(err instanceof Error ? err : new Error(String(err && err.message ? err.message : err)))
      );
    });
    this.loading.set(style, p);
    return p;
  }

  /** 准备模型：归一化根变换、隐藏披风、按基础网格生成实心层、建立材质与渲染次序 */
  _prepareModel(gltf, style) {
    const root = gltf.scene;

    /**
     * ★★★ 关键：归一化 Blockbench/Cinema4D 导出时留下的根偏移。
     *
     * 这个 glTF 的层级里 `CINEMA_4D_Editor` 带着 `translation = [-0.98, 1.25, 4.62]`，
     * 也就是**整个模型被推后了 4.62 个单位**并整体偏移到一侧。
     * 安卓版看不出来，是因为它的相机按「模型贴脸」的标定来算距离；
     * 我们照规格书 §4 的 `distance = 4.5 + 16.5/tan(fov/2)/zoom/scale` 得到 44，
     * 再叠加这 4.62 的偏移，人物就缩到画布上只剩 22×40 像素（实测），看起来「没有人」。
     * ⇒ 二选一：要么改相机，要么把模型摆正。摆正更正确，也方便以后接入任意第三方皮肤模型。
     */
    const wrapper = root.getObjectByName('CINEMA_4D_Editor');
    if (wrapper) {
      wrapper.position.set(0, 0, 0);
      wrapper.rotation.set(0, 0, 0);
      wrapper.scale.set(1, 1, 1);
      wrapper.updateMatrix();
    }
    // 把整个模型居中到原点（按包围盒算），保证旋转轴心是人物自己而不是某个角落
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty() === false) {
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      // 水平居中、竖直也居中（人物高度约 2 格）
      root.position.sub(center);
      gltf.userData.size = size;
      // ★ 记录模型真实高度，供相机按尺寸取景（见 _updateCamera）
      this._modelHeight = Math.max(0.5, size.y);
    }
    root.updateMatrixWorld(true);

    /**
     * ★ 2026-12-20：在模型刚载入（尚未被任何 clip / 程序化动作碰过）时，
     * 记下披风骨骼 `Cape` 的原始 rest 四元数。程序化动画写 Cape 时要拿它做朝向基
     * （见 `_tickProcAnimation` 第 ③ 步），不能依赖 `_restCache` —— 后者可能
     * 在 clip 播放途中被首次访问到。
     */
    const capeBone = root.getObjectByName('Cape');
    if (capeBone) capeBone.userData.restQuaternion = capeBone.quaternion.clone();

    root.traverse((obj) => {
      if (obj.isMesh) {
        /**
         * ★★★ 2026-11-05 修（用户实测「主界面人物没有同步背后的披风」）。
         *
         * 以前这里是**无条件隐藏**：
         *     // 披风没有对应贴图 ⇒ 先隐藏（规格书 §1）
         *     if (/cape/i.test(obj.name)) { obj.visible = false; obj.userData.isCape = true; }
         * 于是披风从上线到现在**一次都没显示过** —— 但模型里明明有 Cape_2 网格，
         * Mojang 也明明返回了 capeUrl（你的账号就有）。
         *
         * ⇒ 现在改成：默认隐藏（避免没有披风时出现一块白板），但标记为 isCape；
         *    一旦 setCapeImage() 拿到披风贴图就把它显示出来。
         */
        if (/cape/i.test(obj.name)) {
          obj.visible = false; // 先藏，等贴图来了再显示
          obj.userData.isCape = true;
          if (obj.geometry && !obj.geometry.getAttribute('normal')) obj.geometry.computeVertexNormals();
        }
      }
    });

    // 基础网格 → 实心层
    const baseMeshes = [];
    root.traverse((obj) => {
      if (obj.isMesh && !obj.userData.isCape && /_2$/.test(obj.name)) baseMeshes.push(obj);
    });

    for (const mesh of baseMeshes) {
      mesh.userData.baseMesh = true;
      mesh.renderOrder = 1;
      if (mesh.geometry) {
        if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals();
        mesh.geometry.computeBoundingSphere();
      }
      // 实心层占位：贴图确定后再生成（generateSolidLayer）
      mesh.userData.solidMesh = null;
    }

    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.userData.isCape) return;
      if (!obj.userData.baseMesh) {
        // 图层（Hat_Layer / Body_Layer / *_Arm_Layer / *_Leg_Layer）
        obj.userData.layerMesh = true;
        obj.renderOrder = 3;
        if (obj.geometry && !obj.geometry.getAttribute('normal')) obj.geometry.computeVertexNormals();
        /**
         * ★ 2026-12-06：记下 UV 定义，供 `_regenerateSolidLayers()` 体素化。
         * 体素化把「零厚度面片」变成「一个个凸出的小方块」——
         * 这就是手机端第二层的立体感来源（是真实厚度，不是光照）。
         */
        obj.userData.layerDef = layerDefinition(obj.name, style === 'slim');
      }
    });

    // 动画：默认 idle，变体 idle_sub_*
    this.animationNames = (gltf.animations || []).map((c) => c.name);
    this.mixers.push({ style, mixer: null, actions: null, root });
    this.pivot.add(root);
    root.visible = false;
  }

  /** 实例化动画系统（每个模型一套 mixer、一套 action 缓存） */
  _ensureMixer(style) {
    const gltf = this.models.get(style);
    if (!gltf || !gltf.animations || gltf.animations.length === 0) return null;
    let entry = this.mixers.find((m) => m.style === style);
    if (!entry) {
      entry = { style, root: gltf.scene };
      this.mixers.push(entry);
    }
    if (!entry.mixer) {
      entry.mixer = new THREE.AnimationMixer(gltf.scene);
      entry.actions = new Map();
      for (const clip of gltf.animations) {
        const action = entry.mixer.clipAction(clip);
        action.enabled = true;
        entry.actions.set(clip.name, action);
      }
    }
    return entry;
  }

  /* ---------------------------- 贴图 → 材质 ---------------------------- */

  /**
   * 建立（或更新）贴图：预乘 alpha、最近邻放大、clamp 包装、不转色彩空间
   *
   * ★★★★★ 2026-12-06 修（用户实测「史蒂夫彻底变成飞人」：头整块深色、
   *   衣服只剩窄窄一条、比例被拉长）
   *
   * 根因：`generateMipmaps = true` + `minFilter = LinearMipmapLinearFilter`。
   *
   * 皮肤是 64×64 的**像素画** —— 一张脸上五官只占 8×8 里的几个像素。
   * 当脸在屏幕上只占几十像素时，GPU 会自动选一个**很粗的 mipmap 层级**
   * 来做「抗锯齿」，那个层级里五官早已被平均成一整块颜色：
   *   · 脸 → 一整块肤色/深棕（五官消失）
   *   · 上衣下摆 → 一条窄色带（纹理细节全被平均掉）
   * 看起来就是「人被拉长、头变成方块、衣服只剩一条」。
   *
   * 手机的 GL 实现用的是 NEAREST 采样（`GLES20.GL_NEAREST`），
   * 不加 mipmap，所以像素画永远清清楚楚。
   *
   * ⇒ 现在：关掉 mipmap，min/mag 全部 `NearestFilter`，
   *   并对 64×64 的皮肤关掉各向异性过滤。像素画就该点对点采样。
   */
  _makeTexture(image) {
    const tex = new THREE.Texture(image);
    tex.flipY = false; // glTF 的 UV 原点在左上
    tex.colorSpace = THREE.NoColorSpace; // 与安卓版一致：原样采样，不做 sRGB 解码
    tex.premultiplyAlpha = true; // 规格书：预乘 alpha
    // ★ 像素画：不生成 mipmap、两级过滤都用 Nearest，避免五官被平均成色块
    tex.generateMipmaps = false;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 1;
    tex.needsUpdate = true;
    return tex;
  }

  /** 把贴图刷到某一套模型的所有材质上（基础 / 实心层 / 图层 必须同时换） */
  _applyTextureToModel(gltf) {
    const tex = this.texture;
    if (!tex || !gltf) return;
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.userData.solidMesh) {
        obj.userData.solidMesh.material.uniforms.uTexture.value = tex;
      }
      if (obj.material && obj.material.uniforms && obj.material.uniforms.uTexture) {
        obj.material.uniforms.uTexture.value = tex;
      }
    });
  }

  /* ------------------------------------------------------------ 披风 */

  /**
   * 设置披风贴图（照 Mojang 的 cape 纹理，64×32）。
   *
   * ★★★ 2026-11-05 新增（用户实测「主界面人物没有同步背后的披风」）。
   *   之前披风网格被**无条件隐藏**（`obj.visible = false` 写死在模型加载里），
   *   所以即使 Mojang 返回了 capeUrl（真实验证：HaoGE201123 就有披风），
   *   主界面也永远看不到。
   *
   * 实现要点：
   *   ① 披风贴图是独立的 64×32 图（不是皮肤的一部分），要单独建 texture；
   *   ② 只对 `userData.isCape` 的网格生效；
   *   ③ 贴图到位后把网格 visible = true；
   *   ④ 传 null 表示「这个账号没有披风」→ 隐藏网格，不留白板。
   *
   * @param {HTMLImageElement|HTMLCanvasElement|null} image
   * @returns {boolean} 是否成功设置
   */
  setCapeImage(image) {
    if (!image) {
      // 没有披风：隐藏所有披风网格
      for (const [, gltf] of this.models) {
        gltf.scene.traverse((obj) => {
          if (obj.isMesh && obj.userData.isCape) obj.visible = false;
        });
      }
      if (this.capeTexture) {
        this.capeTexture.dispose();
        this.capeTexture = null;
      }
      this._needsRender = true;
      return false;
    }

    try {
      /**
       * ★★★ 2026-11-05 修（用户实测「披风才渲染一丁点，根本没有全部渲染，而且渲染出错了」）。
       *
       * 根因（实测数据，别再猜）：**披风贴图的采样参数和皮肤不一致**。
       *   · glTF 的 UV 原点在左上 ⇒ 贴图必须 `flipY = false`；皮肤走 `_makeTexture()` 是对的，
       *     而这里以前用 `new THREE.Texture(image)`，默认 `flipY = true` ⇒ **整张披风被上下翻转**。
       *   · 披风 UV 只用 V 0~0.5313（64×32 图的第 0~16 行，标准披风布局）；
       *     翻过来之后采样到的是第 15~31 行 —— 实测该披风贴图第 22 行往下**全是透明**，
       *     于是 shader 的 `if (color.a < 0.1) discard;` 把绝大部分面片丢掉。
       *     12 个三角形里只剩 3.35 个还有不透明像素（覆盖率 3.35/12 ≈ 28%），
       *     表现就是「腰上一条黑带」「只渲染一丁点」。改成 flipY = false 后覆盖率 11.53/12。
       *   · 以前还漏了 `premultiplyAlpha`：材质用的是预乘 alpha 混合
       *     （blendSrc = OneFactor），贴图不预乘 ⇒ 边缘发白发脏；`colorSpace` 写成 sRGB
       *     而渲染器 outputColorSpace = LinearSRGB ⇒ 颜色偏暗（「渲染出错了」）。
       *
       * ⇒ 直接复用 `_makeTexture()`：皮肤与披风从此共用同一套贴图参数，不会再走偏。
       *
       * ★ 顺带排除的假说（实测否定，别再来回改）：
       *   `_prepareModel()` 里 `Box3.setFromObject(root)` **不受 visible 影响**
       *   （three 0.169 的 expandByObject 不看 visible），披风包围盒一直被算进去了；
       *   实测「含披风中心」与「身体中心」完全相等，root.position 的居中偏移没有问题。
       */
      const tex = this._makeTexture(image);

      const old = this.capeTexture;
      this.capeTexture = tex;

      for (const [, gltf] of this.models) {
        gltf.scene.traverse((obj) => {
          if (!obj.isMesh || !obj.userData.isCape) return;
          if (obj.material && obj.material.uniforms && obj.material.uniforms.uTexture) {
            obj.material.uniforms.uTexture.value = tex;
          } else if (obj.material) {
            obj.material.map = tex;
            obj.material.needsUpdate = true;
          }
          obj.visible = true;
        });
      }

      if (old) old.dispose();
      this._needsRender = true;
      return true;
    } catch (err) {
      console.error('[QCL] 披风贴图设置失败：', err);
      return false;
    }
  }

  /**
   * 从 URL / data URL 加载披风并应用。
   * @param {string} url
   * @returns {Promise<boolean>}
   */
  async setCapeFromUrl(url, timeoutMs = 8000) {
    if (!url) {
      this.setCapeImage(null);
      return false;
    }
    try {
      const img = await this._loadImage(url, timeoutMs);
      return this.setCapeImage(img);
    } catch {
      // 加载失败就当没有披风，不要显示一块空白
      this.setCapeImage(null);
      return false;
    }
  }

  /** 生成实心层（贴图变化时必须重算，因为依赖像素 alpha） */
  _regenerateSolidLayers(gltf) {
    const slim = this.style === 'slim';

    /**
     * ★★★ 2026-12-06 新增：第二层体素化（立体感的唯一来源）
     *
     * ## 为什么立体感只能来自体素
     *
     * 手机端 `GltfModel.kt` L121：
     * ```
     * fun draw(...) { GLES20.glUniform1f(lightMixLocation, 0f) }   // 普通网格 lightMix = 0
     * ```
     * 普通网格（第一层、第二层原网格）都是 `lightMix = 0` ⇒ **平面无光照**，
     * 只有 `SolidSkinLayer.draw()` 用 `lightMix = 1` ⇒ 才有方向光照。
     *
     * 所以「立体感」不是调材质参数能得到的，
     * 必须是**第二层每个不透明像素长出真实立方体 + 面法线**。
     *
     * ## 严格边界（这是上一版搞坏的地方）
     *
     *   ✔ 只处理 `layerMesh`（第二层）
     *   ✔ 原第二层网格保持可见、照常绘制
     *   ✔ 第一层完全不动（不做 solid 副本、不改 visible、不改纵横比）
     *   ✔ 体素挂在**同一个父节点**、复制**同一套变换**、坐标用**同一单位（米）**
     *
     *   ✘ 不给第一层加任何东西
     *   ✘ 不缩放、不位移、不重算包围盒空间
     */
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;

      const isLayer = obj.userData.layerMesh === true;

      // 清掉上一次生成的体素网格
      if (obj.userData.solidMesh) {
        const old = obj.userData.solidMesh;
        if (old.parent) old.parent.remove(old);
        old.geometry.dispose();
        if (old.material) old.material.dispose();
        obj.userData.solidMesh = null;
      }

      // ---- 第二层：逐像素体素化 ----
      if (isLayer) {
        const name = obj.name || '';
        const def = layerDefinition(name, slim);
        if (!def || !this.pixels) return;

        const geo = obj.geometry;
        if (!geo || !geo.getAttribute('position')) return;
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
        if (!bb) return;

        const built = buildSolidVoxels({
          boundsMin: [bb.min.x, bb.min.y, bb.min.z],
          boundsMax: [bb.max.x, bb.max.y, bb.max.z],
          layerName: name,
          def,
          pixels: this.pixels.data,
          bitmapWidth: this.pixels.width,
          bitmapHeight: this.pixels.height
        });
        if (!built || built.voxelCount === 0) return;

        /**
         * ★★★★★ 2026-12-07 修正（体素跑到 y=-2.03 的根因）
         *
         * `bb` 是**几何体自身**的包围盒（比如 Right_Leg_Layer 的 y ∈ [0, 0.75]），
         * 但 `obj.matrixWorld` 里已经含了：
         *   · 节点自己的 translation (0.119, −0.75, 0)
         *   · 父节点 Left_Leg 的 translation/rotation
         *   · 模型整体居中 root.position.sub(center)
         *
         * 之前我「用 matrixWorld 变换到世界 + 挂到 gltf.scene」，
         * 但如果 gltf.scene 本身还有父级（pivot）或 scene 的 position 不为零，
         * 就等于把整体位移算了两遍 ⇒ 体素整体下沉到 y=−2。
         *
         * **正确做法：留在局部空间，挂到同一个父节点、复制同一套变换。**
         * 这与原网格完全同源，绝不可能错位：
         *   - 顶点：几何体局部坐标（buildSolidVoxels 直接产出）
         *   - 变换：复制 obj.position / quaternion / scale
         *   - 父节点：obj.parent
         */
        const vgeo = new THREE.BufferGeometry();
        vgeo.setAttribute('position', new THREE.BufferAttribute(built.positions, 3));
        vgeo.setAttribute('normal', new THREE.BufferAttribute(built.normals, 3));
        vgeo.setAttribute('uv', new THREE.BufferAttribute(built.uvs, 2));
        vgeo.computeBoundingSphere();

        // lightMix = 1：体素走方向光照，让每个小方块的面亮度不同（厚度感更明显）
        const mat = makeMaterial(this.texture, 1);
        const solid = new THREE.Mesh(vgeo, mat);
        solid.name = `${name}__voxel`;
        solid.position.copy(obj.position);
        solid.quaternion.copy(obj.quaternion);
        solid.scale.copy(obj.scale);
        solid.renderOrder = 3;
        solid.frustumCulled = false;
        obj.parent.add(solid);
        obj.userData.solidMesh = solid;
        obj.userData.voxelCount = built.voxelCount;
        return;
      }

      // ---- 第一层：保持备份版的原样（buildSolidGeometry 实心副本）----
      if (!obj.userData.baseMesh) return;

      const sgeo = buildSolidGeometry(obj.geometry, this.pixels);
      if (!sgeo) return;

      const smat = makeMaterial(this.texture, 1);
      const solid = new THREE.Mesh(sgeo, smat);
      solid.name = `${obj.name}__solid`;
      solid.position.copy(obj.position);
      solid.quaternion.copy(obj.quaternion);
      solid.scale.copy(obj.scale);
      solid.renderOrder = 2;
      solid.frustumCulled = false;
      obj.parent.add(solid);
      obj.userData.solidMesh = solid;
    });
  }

  /** 生成基础网格 / 图层的材质（基础 uLightMix=0，图层按 LAYER_LIGHT_MIX） */
  _ensureMaterials(gltf) {
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh || obj.userData.solidMesh) return;

      /**
       * ★★★ 2026-11-05 修（用户实测「披风显示成黑色方块」）。
       *
       * 以前这里 `if (obj.userData.isCape) return;` —— **披风被跳过**，
       * 于是它一直用 glTF 里的**默认材质**（没有贴图 ⇒ 渲染成纯黑/纯白块）。
       * 表现就是人物旁边挂着一块黑方块。
       *
       * ⇒ 现在给披风也建同一个自定义 shader 材质，但用 `this.capeTexture`（可能为 null，
       *   等 setCapeImage() 来了再填）。这样它至少有正确的材质结构，不会变黑块。
       */
      if (obj.userData.isCape) {
        const oldCape = obj.material;
        const nextCape = makeMaterial(this.capeTexture || this.texture, 0);
        obj.material = nextCape;
        if (oldCape && oldCape.dispose && oldCape !== nextCape) oldCape.dispose();
        /**
         * ★ 细手臂模型是「后来才加载」的：`_prepareModel()` 里披风网格默认 `visible = false`，
         *   而 `setCapeImage()` 可能在这之前就已经把披风贴图设好了（账号先套皮肤再切 slim）。
         *   以前只靠 setCapeImage 里的循环显示披风 ⇒ 新加载的模型披风永远是隐藏的。
         *   ⇒ 材质刷新时如果已经有披风贴图，就同步把网格显示出来（反之保持隐藏，不留白板）。
         */
        if (this.capeTexture) obj.visible = true;
        return;
      }

      const lightMix = obj.userData.baseMesh ? 0 : LAYER_LIGHT_MIX;
      const old = obj.material;
      const next = makeMaterial(this.texture, lightMix);
      obj.material = next;
      if (old && old.dispose && old !== next) old.dispose();
    });
  }

  /* ---------------------------- 对外：换皮肤 ---------------------------- */

  /** 用一张已就绪的图片（或 canvas）作为皮肤；会自动切粗/细手臂模型 */
  async setSkinImage(image, { switchStyle = true } = {}) {
    this.skinImage = image;
    const info = inspectSkin(image);
    this.pixels = readPixels(image);
    this.texture = this._makeTexture(image);
    if (this.texture) this.texture.needsUpdate = true;

    if (switchStyle && info.usable) {
      const want = info.slim ? 'slim' : 'classic';
      if (want !== this.style) await this._switchStyle(want);
    }
    await this._refreshCurrentModel();
    return info;
  }

  /** 兼容旧调用：canvas 皮肤 */
  setSkinFromCanvas(canvas) {
    this.setSkinImage(canvas, { switchStyle: false });
    return true;
  }

  /**
   * 用 data URL（base64 PNG）设置皮肤。
   *
   * ★ 为什么需要这个方法：主进程读文件后传过来的是 `data:image/png;base64,...`。
   *   直接喂给 `_loadImage` 也能 work，但这里单独抽一个方法，好处是：
   *     · 明确语义（知道来源是本地文件，可做额外的合法性检查）
   *     · 失败时抛出可读错误，而不是静默回落
   * @returns {Promise<boolean>} 是否成功
   */
  async setSkinFromDataUrl(dataUrl, timeoutMs = 8000) {
    if (!dataUrl || typeof dataUrl !== 'string' || dataUrl.indexOf('data:image') !== 0) {
      return false;
    }
    try {
      const img = await this._loadImage(dataUrl, timeoutMs);
      await this.setSkinImage(img);
      this.skinUrl = null;
      return true;
    } catch (err) {
      console.error('[QCL] data URL 皮肤加载失败：', err);
      return false;
    }
  }

  /** 兼容旧调用：从 URL 加载皮肤（失败回落默认贴图，绝不留空白） */
  async loadSkinFromUrl(url, timeoutMs = 6000) {
    if (!url) {
      await this.useDefaultSkin();
      return false;
    }
    try {
      const img = await this._loadImage(url, timeoutMs);
      await this.setSkinImage(img);
      return true;
    } catch (err) {
      await this.useDefaultSkin();
      return false;
    }
  }

/**
 * 用内置默认皮肤（classic → steve.png / slim → alex.png）。
 *
 * ★ 2026-12-06：兜底不再手绘。
 *   加载顺序：`steve.png` / `alex.png`（真实 64×64 皮肤）
 *          → `assets/icon/ic_steve.png`（安卓版自带头像贴图）
 *   两者都拿不到时**什么都不改**，让上一张贴图继续用。
 *   以前这里会 draw 一张手写皮肤，只填了部分 UV，
 *   拓到模型上就是「一边史蒂夫、一边乱画」。
 */
async useDefaultSkin() {
  const file = DEFAULT_SKIN[this.style] || DEFAULT_SKIN.classic;
  const candidates = [`${MODEL_DIR}${file}`, './assets/icon/ic_steve.png'];
  for (const url of candidates) {
    try {
      const img = await this._loadImage(url, 6000);
      this.skinUrl = null;
      await this.setSkinImage(img, { switchStyle: false });
      return url.indexOf(MODEL_DIR) === 0;
    } catch (err) {
      /* 试下一个 */
    }
  }
  return false;
}

  _loadImage(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('皮肤图片加载超时'));
      }, timeoutMs);
      img.onload = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('皮肤图片加载失败'));
      };
      img.src = url;
    });
  }

  async _switchStyle(style) {
    this.style = style;
    try {
      await this._loadModel(style);
    } catch (err) {
      console.error('[QCL] 切换人物模型失败：', err);
    }
  }

  /** 贴图/像素变化后，把当前模型的材质、实心层、可见性刷新一遍 */
  async _refreshCurrentModel() {
    // ★★★ 模型可能还在加载中（首页刚 mount 就会调 useDefaultSkin）。
    //   以前这里 `this.models.get(this.style)` 拿不到就直接 return —— 皮肤被**静默丢弃**，
    //   模型永远没有材质，主界面就是一片空白（且没有任何报错）。
    //   ⇒ 现在先把当前模型 await 出来，再刷新。
    if (!this.models.has(this.style)) {
      try {
        await this._loadModel(this.style);
      } catch (err) {
        console.error('[QCL] 等待人物模型加载失败：', err);
        return;
      }
    }

    for (const [style, gltf] of this.models) {
      gltf.scene.visible = style === this.style;
    }
    const gltf = this.models.get(this.style);
    if (!gltf) return;

    this._ensureMaterials(gltf);
    this._regenerateSolidLayers(gltf);
    this._applyTextureToModel(gltf);

    const entry = this._ensureMixer(this.style);
    /**
     * ★★★★ 2026-12-06 修（「史蒂夫变飞人」的真正根因）
     *
     * 这里原来调 `this._playAnimation(...)`，但该方法已在动作系统重写时
     * 被 `_playClip()` 取代 —— 于是 `setSkinImage()` 每次都抛
     *   TypeError: this._playAnimation is not a function
     *
     * 后果链条：
     *   ① `useDefaultSkin()` 里 `await setSkinImage(...)` 抛异常
     *   ② 被 catch 吞掉 → 试下一个候选 `ic_steve.png`（32×32 头像）
     *   ③ 32×32 不是合法皮肤尺寸，铺到 64×64 的 UV 上整张错位
     *   ④ 表现：头一整块深色、衣服只剩一条窄带、比例看着被拉长
     *      —— 就是用户说的「史蒂夫彻底变成飞人」
     *
     * ⇒ 只有选中 `clip:*` 动作时才播片段。
     */
if (entry && this.currentAnimation && this.currentAnimation.startsWith('clip:')) {
      this._playClip(this.currentAnimation.slice('clip:'.length));
    }
    this.ready = true;
    this._needsRender = true;
  }

  /** 兼容旧调用（主页在换皮肤前会先调它） */
  setSkinFromUrl(url) {
    return this.loadSkinFromUrl(url);
  }

  /* ---------------------------- 动画 ---------------------------- */

  /**
   * 可选动作清单：**11 个程序化动作 + 4 条 glTF 内置片段**。
   * 与安卓 1.6.6 `SkinAnimations.entries` 同 id、同顺序、同中文名。
   */
  get animations() {
    return [
      ...ANIMATION_ENTRIES.map((e) => ({
        id: e.id,
        nameZh: e.nameZh,
        nameEn: e.nameEn,
        kind: 'proc'
      })),
      ...(this.animationNames || [])
        .filter((n) => n !== 'CINEMA_4D_Main')
        .map((n) => ({
          id: `clip:${n}`,
          nameZh: `${n}（模型内置）`,
          nameEn: n,
          kind: 'clip'
        }))
    ];
  }

  /** 当前动作 id */
  get animation() {
    return this.currentAnimation;
  }

  /**
   * 切换动作。`id` 用 `proc:*` 或 `clip:*`。
   *
   * ★ 切换时必须：
   *   ① 停掉上一个程序化动作（它可能改了 rootScale，比如「邦友的酒」）
   *   ② 把骨骼恢复成 rest（否则上一个动作的角度残留）
   *   ③ 交叉淡入 glTF 片段（如果切到 clip:*）
   */
  setAnimation(id) {
    const next = id || DEFAULT_ANIMATION_ID;
    if (next === this.currentAnimation && this.activeProc) return;

    // 1. 停掉旧的程序化动作
    this.activeProc = null;
    this.activeProcId = null;

    // 2. 恢复骨骼 rest（关键：清掉上一个动作写过的绝对角）
    this._resetBonesToRest();

    // 3. 决定新动作
    if (next.startsWith('proc:')) {
      const inst = createAnimation(next);
      if (inst) {
        this.activeProc = inst;
        this.activeProcId = next;
      }
      // 切到程序化时，glTF 片段要淡出
      this._fadeOutClips();
    } else if (next.startsWith('clip:')) {
      const clipName = next.slice('clip:'.length);
      this._playClip(clipName);
    }

    this.currentAnimation = next;
  }

  /** 把骨骼角度/位移恢复成 glTF 的 rest 值 */
  _resetBonesToRest() {
    const gltf = this.models.get(this.style);
    if (!gltf) return;
    for (const name of BONE_NAMES) {
      const node = gltf.scene.getObjectByName(name);
      if (!node) continue;
      const rest = this._restOf(node);
      if (!rest) continue;
      // ★ 用 quaternion 恢复（_tickProcAnimation 写的是 quaternion，写 rotation 会被覆盖）
      if (rest.qx !== undefined) {
        node.quaternion.set(rest.qx, rest.qy, rest.qz, rest.qw);
      } else {
        node.rotation.set(rest.rx, rest.ry, rest.rz);
      }
      node.position.set(rest.px, rest.py, rest.pz);
      node.scale.set(1, 1, 1);
    }
  }

  /** 记录 / 读取骨骼的 rest 姿态（首次访问时快照） */
  _restOf(node) {
    if (!this._restCache) this._restCache = new Map();
    let rest = this._restCache.get(node);
    if (!rest) {
      rest = {
        rx: node.rotation.x,
        ry: node.rotation.y,
        rz: node.rotation.z,
        // ★ 同时记四元数：程序化动画用 quaternion 写入，旋转顺序更可靠
        qx: node.quaternion.x,
        qy: node.quaternion.y,
        qz: node.quaternion.z,
        qw: node.quaternion.w,
        px: node.position.x,
        py: node.position.y,
        pz: node.position.z
      };
      this._restCache.set(node, rest);
    }
    return rest;
  }

  /** glTF 片段淡出（切到程序化动作时） */
  _fadeOutClips() {
    const entry = this.mixers.find((m) => m.style === this.style && m.actions);
    if (!entry || !entry.actions) return;
    for (const [, a] of entry.actions) {
      if (a.isRunning()) a.fadeOut(0.25);
    }
    this.activeClip = null;
  }

  /** 播放指定 glTF 片段 */
  _playClip(name) {
    const entry = this.mixers.find((m) => m.style === this.style && m.actions);
    if (!entry || !entry.actions) return;
    const actions = entry.actions;
    if (actions.size === 0) return;
    let key = name && actions.has(name) ? name : 'idle';
    if (!actions.has(key)) key = actions.keys().next().value;
    if (this.activeClip === key && entry.actions.get(key).isRunning()) return;
    for (const [k, a] of actions) {
      if (k !== key) a.fadeOut(0.25);
    }
    const action = actions.get(key);
    action.reset();
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.fadeIn(0.25);
    action.play();
    this.activeClip = key;
  }

  /**
   * 每帧推进程序化动作并写进骨骼。
   *
   * ## 三个必须照安卓做的处理（全部实测踩过）
   *
   * ### ① 绝对角 → 局部角（父子继承）
   *
   * glTF 的层级是：
   * ```
   *   Orbit
   *     ├── Body ──┬── Head ──┬── Head_2 / Hat_Layer
   *     │          ├── Left_Arm  ── Left_Arm_2 / Left_Arm_Layer
   *     │          ├── Right_Arm ── Right_Arm_2 / Right_Arm_Layer
   *     │          └── Cape
   *     ├── Right_Leg ── Right_Leg_2 / Right_Leg_Layer
   *     └── Left_Leg  ── Left_Leg_2 / Left_Leg_Layer
   * ```
   * 安卓的动画写的是**绝对角**（FCL 是平级模型，部件之间不继承）。
   * 直接写到 glTF 上，Body 转 0.45 时 Head/Arms/Cape 会**再叠加** 0.45
   * ⇒ 手臂飞天、人散架。
   * ⇒ 必须换算：`localRot = R(父绝对)⁻¹ × R(自身绝对)`。
   *
   * ### ② 位移基准是「绝对坐标 − FCL_BASE」，不是「绝对坐标」
   *
   * 见 `animations.js` 的 `FCL_BASE` 说明。
   *
   * ### ③ 坐标系镜像
   *
   * glTF 资产里 `blockbench_export` 自带 rotY=180°，所以
   * FCL (x, y, z) ↔ glTF (−x, y, −z)，旋转映射 Rx→−Rx、Ry→Ry、Rz→−Rz。
   * 这条映射由安卓端用 `interact`/`idle_sub_1` 的关键帧实测验证过。
   */
  _tickProcAnimation(dt) {
    if (!this.activeProc) return;
    const gltf = this.models.get(this.style);
    if (!gltf) return;

    const pose = this._pose || (this._pose = new Pose());
    pose.reset();
    this.activeProc.update(pose, dt);

    // 取节点
    const N = {};
    for (const name of BONE_NAMES) {
      const node = gltf.scene.getObjectByName(name);
      if (node) N[name] = node;
    }

    /** Pose 的键 → 局部欧拉角（弧度，已含 X/Z 取反） */
    const eulerOf = (key) => {
      const r = pose.rot[key];
      return new THREE.Euler(-r[0], r[1], -r[2], 'XYZ');
    };
    /** 由 Pose 键算出「绝对」四元数 */
    const quatOf = (key) => new THREE.Quaternion().setFromEuler(eulerOf(key));

    // ---- ① 算各骨骼的绝对四元数 ----
    const qRoot = quatOf('root');
    const qBody = quatOf('body');
    const qHead = quatOf('head');
    const qLarm = quatOf('leftArm');
    const qRarm = quatOf('rightArm');
    const qLleg = quatOf('leftLeg');
    const qRleg = quatOf('rightLeg');
    const qCape = quatOf('cape');

    // Body 是 Head / Arms / Cape 的父，所以它们的绝对 = Body × 自身
    const qBodyHead = qBody.clone().multiply(qHead);
    const qBodyLarm = qBody.clone().multiply(qLarm);
    const qBodyRarm = qBody.clone().multiply(qRarm);
    const qBodyCape = qBody.clone().multiply(qCape);

    // ---- ② 组装每个骨骼的**局部**四元数 ----
    /**
     * ★★★★★ 2026-12-06 修（用户实测「邦友的酒：身体不转，只有脚在转」）
     *
     * ## 之前的错误
     *
     * 我照抄了安卓 `GltfPose.apply()` **注释里**的公式：
     *   `local = inv(父绝对) × 自身绝对`
     * 于是写成：
     *   Body: inv(qRoot) × qBody
     *   腿 : inv(qRoot) × qLeg
     *
     * 结果：Orbit 转了 `rootRotationY`，Body 又被 `inv(qRoot)` **反向抵消**，
     * 净效果是**身体一动不动**，只有腿自己在转 ——
     * 正是用户看到的「身体没转，脚在那里转」。
     *
     * ## 安卓实际代码（不是注释）是怎么写的
     *
     * ```kotlin
     * for (n in all) {
     *     if (n === root) continue
     *     n.rotation = Quat.fromEulerXYZ(-a[0], a[1], -a[2])   // ← 直接赋绝对角，没有 inv
     * }
     * ```
     *
     * 也就是说它**直接写绝对角**，靠 glTF 的父子继承自然叠加：
     *   世界(Orbit) = qRoot
     *   世界(Body)  = qRoot × qBody
     *   世界(Head)  = qRoot × qBody × qHead
     *   世界(Leg)   = qRoot × qLeg        ← 腿是 Body 的兄弟
     *
     * 这才是「整个身体 / 头 / 脚跟着一起转」。注释那段是早期设想的推导，
     * 与最终代码不一致 —— **以代码为准**。
     */
    const inv = (q) => q.clone().invert();

    const local = {
      Orbit: qRoot,
      Body: qBody,
      Head: qHead,
      Left_Arm: qLarm,
      Right_Arm: qRarm,
      Cape: qCape,
      // 腿是 Body 的兄弟，挂在 Orbit 下
      Right_Leg: qRleg,
      Left_Leg: qLleg
    };

    // ---- ③ 写旋转 ----
    /**
     * ★★★★★ 2026-12-20 修「人物披风是反的，而且快跟背贴在一起了」（用户实测）。
     *
     * ## 根因一：朝向被翻面
     *
     * glTF 资产里 `Cape` 骨骼的 rest 四元数是 `Ry(180°)·Rx(15°)`（可从 `_restOf(node)` 读到）：
     *   · **yaw 180°** 让披风挂在背后、有花纹的外侧面（`Cape_2` 本地 −Z 面，UV u∈[1,11]）
     *     朝向 −Z（即朝背后外侧）；内侧 +Z 面（u∈[12,22]）朝着躯干；
     *   · **pitch 15°** 是自然下垂的初始倾角。
     * 资产自带的 `idle` clip 对 Cape 写的是同一族值：`Ry(180°)·Rx(pitch)`（世界朝向 `Rx(pitch)`，
     * 外侧面 u∈[1,11] 朝外）。
     *
     * 而 FCL 的动画公式 `cape.rotationX = 0.06π + …` 是**世界（角色）坐标的绝对俯仰角**。
     * 旧代码把 `Euler(−r0, 0, 0)` **直接覆盖**到节点 quaternion 上，rest 的 yaw 180° 被丢掉：
     * 世界朝向从 `Rx(r0)` 变成 `Ry(180°)·Rx(−r0) = Rx(r0)·Ry(180°)` ——
     * 两者差一个**绕披风自身竖轴的 180° 翻转**：外侧面朝里、素色内侧面朝外 ⇒ 披风是反的。
     *
     * ## 根因二：朝身体一侧偏移（贴背）
     *
     * `Cape_2` 自带厚度偏移 (0,−1,−0.03125)。yaw 180° 被翻掉后，这个 −0.03125 变成 +Z，
     * 整张披风在 Z 方向朝身体移近 2×0.03125=0.0625（模型单位，约 1 像素），贴到背上、上沿穿进躯干。
     * （离线实测，正版 slim 皮肤，idle t=0：旧代码披风 z 上界 +0.0179，背面实心层外表面 z=−0.0592，
     *   穿透 0.0771；修复后回到模型 rest/原生 clip 同款的 −0.0435，穿透 0.0157，那是披风挂在肩颈处
     *   的原始锚点，不是被翻转后压进背里。）
     *
     * ## 修法
     *
     * 以 rest 四元数为基，叠**相对基准倾角的俯仰增量**：
     *     local = qRest × Rx(r0 − 15°)
     * 因 qRest = Ry(180°)·Rx(15°)，故 local = Ry(180°)·Rx(r0)，世界 = Ry(180°)·local = Rx(r0)。
     * 俯仰数值（摆动相位、幅度、方向）与旧代码完全相同，只有 yaw 180° 的翻面被修正。
     * 验证：idle 待机外侧面采到 u∈[1,11]，与资产原生 `idle` clip 一致；旧代码是 u∈[12,22]。
     *
     * 只对 Cape 做这个补偿：四肢的 rest ±10° 是模型外撇，前几轮已确认程序化动作要把它归零
     * （否则「一只脚在前一只脚在后」），不能动。
     */
    for (const [name, q] of Object.entries(local)) {
      const node = N[name];
      if (!node) continue;
      if (name === 'Cape') {
        const base = node.userData.restQuaternion || (() => {
          const rest = this._restOf(node);
          return new THREE.Quaternion(rest.qx, rest.qy, rest.qz, rest.qw);
        })();
        const deltaPitch = pose.rot.cape[0] - CAPE_REST_PITCH;
        // 先取 rest 基，再在「披风自身坐标系」里叠相对基准的俯仰增量
        node.quaternion.copy(base).multiply(new THREE.Quaternion().setFromAxisAngle(CAPE_AXIS_X, deltaPitch));
        continue;
      }
      node.quaternion.copy(q);
    }

    // ---- ④ 写位移（绝对坐标 − FCL_BASE，再按父的旋转做局部化） ----
    /**
     * 位移的局部化：glTF 的 position 是在**父节点坐标系**里的。
     * 父节点转了 θ，子节点的位移也得跟着转，否则转身时四肢会横向漂移。
     * 安卓 `GltfPose.apply()` 用的是同一套（dx/dy/dz 直接加，因为它的
     * 父节点基本不动；我们这里显式按父旋转换算，转身时更稳）。
     */
    const MAP_KEY = {
      Body: 'body',
      Head: 'head',
      Left_Arm: 'leftArm',
      Right_Arm: 'rightArm',
      Left_Leg: 'leftLeg',
      Right_Leg: 'rightLeg',
      Cape: 'cape',
      Orbit: 'root'
    };
    const parentQ = {
      Body: qRoot,
      Head: qBody,
      Left_Arm: qBody,
      Right_Arm: qBody,
      Cape: qBody,
      Right_Leg: qRoot,
      Left_Leg: qRoot,
      Orbit: new THREE.Quaternion()
    };

    for (const [nodeName, key] of Object.entries(MAP_KEY)) {
      const node = N[nodeName];
      if (!node) continue;
      const rest = this._restOf(node);
      const p = pose.pos[key];
      const b = FCL_BASE[key];

      /**
       * ★★★★★ 2026-12-06 修（脚位偏移 0.25 的直接原因）
       *
       * `FCL_BASE` 与 `pose.pos` 都是**模型像素**（安卓的坐标系，1 单位 = 16 像素），
       * 而 glTF 的 `node.position` 是**米**。
       *
       * 之前这里 `d = p − b` 算出来的是"像素差"，却直接加到了米制的 position 上：
       *   腿的 FCL base y = −4，glTF 里没有对应位移时 p − b = 0
       *   但 Body 的 FCL base y = 2，被别处加了 +2 像素 ⇒ 4 像素 = 0.25 米
       * ⇒ 整条腿相对身体下沉 0.25 米，看起来就是"脚位置不对"。
       *
       * ⇒ 必须除以 16（UNIT_TO_PIXEL）转成米，并且**只在有真实位移时才动**。
       */
      const UNIT = UNIT_TO_PIXEL;
      const d = new THREE.Vector3(
        -(p[0] - b[0]) / UNIT,
        (p[1] - b[1]) / UNIT,
        -(p[2] - b[2]) / UNIT
      );
      // 位移为 0 时不要碰 position（避免浮点误差累积）
      if (d.lengthSq() === 0) {
        node.position.set(rest.px, rest.py, rest.pz);
        continue;
      }
      // 转到父节点坐标系（父的绝对旋转的逆）
      d.applyQuaternion(inv(parentQ[nodeName] || new THREE.Quaternion()));

      node.position.set(rest.px + d.x, rest.py + d.y, rest.pz + d.z);
    }

    // ---- ⑤ Body 基准下沉（模型自带的贴合量，让上衣盖住裤腰） ----
      if (N.Body) N.Body.position.y += BODY_BASE_SINK_PX / UNIT_TO_PIXEL;

    // ---- ⑥ root 的 scale（「邦友的酒」的 Q 弹）----
    if (N.Orbit) {
      N.Orbit.scale.set(pose.rootScaleXZ, pose.rootScaleY, pose.rootScaleXZ);
    }
  }

  /** 当前动作的相机后拉量（比如举手蹦跳要拉远） */
  get cameraPullback() {
    return this.activeProc ? this.activeProc.cameraPullback : 0;
  }

  /* ---------------------------- 交互 ---------------------------- */

  _bindEvents() {
    const c = this.canvas;
    this._onPointerDown = (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.pointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      try {
        c.setPointerCapture(e.pointerId);
      } catch (err) {
        /* 忽略 */
      }
    };
    this._onPointerMove = (e) => {
      if (!this.dragging || e.pointerId !== this.pointerId) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.dragMoved = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      const step = 0.55;
      this.rotationY += dx * step;
      this.rotationX = Math.max(-60, Math.min(60, this.rotationX + dy * step));
    };
      this._onPointerUp = (e) => {
        if (e && this.pointerId != null && e.pointerId !== this.pointerId) return;
        const wasDragging = this.dragMoved === true;
        this.dragging = false;
        this.pointerId = null;
        /**
         * ★★★★★ 2026-12-07 新增：**单击人物就按下再弹回**（对齐安卓 1.6.6）。
         *
         * 安卓在补齐 11 个动作之后加了这个点击反馈：
         * 点一下模型，它会像有弹性一样被按下去再弹回来
         * （`SkinRenderer.squashTap()`）。
         *
         * 只在「没有拖动」时触发，否则每次拖着转完都会抖一下。
         * 右键不触发（避开上下文菜单之类）。
         */
        if (!wasDragging && (!e || e.button === undefined || e.button === 0)) {
          this.squashTap();
        }
      };
    this._onWheel = (e) => {
      e.preventDefault();
      const next = this.scale * (e.deltaY > 0 ? 0.92 : 1.08);
      this.scale = Math.max(SCALE_MIN, Math.min(SCALE_MAX, next));
      this._updateCamera();
    };
    this._onDoubleClick = () => {
      const now = Date.now();
      if (now - this.lastTapAt < DOUBLE_TAP_MS) {
        this.resetView();
        this.lastTapAt = 0;
      } else {
        this.lastTapAt = now;
      }
    };

    c.addEventListener('pointerdown', this._onPointerDown);
    c.addEventListener('pointermove', this._onPointerMove);
    c.addEventListener('pointerup', this._onPointerUp);
    c.addEventListener('pointercancel', this._onPointerUp);
    c.addEventListener('lostpointercapture', this._onPointerUp);
    c.addEventListener('wheel', this._onWheel, { passive: false });
    c.addEventListener('dblclick', this._onDoubleClick);

    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(c.parentElement || c);
    } else {
      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
    }
    if (typeof IntersectionObserver === 'function') {
      this._io = new IntersectionObserver((entries) => {
        this._visible = entries.some((x) => x.isIntersecting);
        // 从不可见变可见时补渲染一帧，避免「切回主页一片空白直到下一帧」
        if (this._visible) this._needsRender = true;
      });
      this._io.observe(c);
    }
  }

  resetView() {
    this.rotationX = 0;
    this.rotationY = -20;
    this.scale = 1;
    this._updateCamera();
  }

  /* ---------------------------- 点击按压 ---------------------------- */

  /**
   * 触发一次「往下压 + 回弹」脉冲（对齐安卓 1.6.6 `SkinRenderer.squashTap()`）。
   *
   * 点一下人物就该有反应 —— 这不只是换动作，而是真的把模型按下去再弹回来。
   * 连续快速点击会重置脉冲起点（每次都从最深开始按），与安卓一致。
   */
  squashTap() {
    this._squashStart = this._squashClock || 0;
    this._needsRender = true;
  }

  /** 当前压扁系数（1 为原状）：阻尼弹簧脉冲，照抄安卓 `currentSquash()` */
  _currentSquash() {
    if (this._squashStart < 0) return 1;
    const t = (this._squashClock || 0) - this._squashStart;
    if (t > SQUASH_DURATION) {
      this._squashStart = -1;
      return 1;
    }
    return 1 - SQUASH_DEPTH * Math.exp(-SQUASH_DAMPING * t) * Math.cos(SQUASH_FREQUENCY * t);
  }

  /**
   * 每帧推进按压脉冲，并把它写到 `pivot` 上。
   *
   * ## 为什么写在 pivot 上
   *
   * `pivot` 是模型的外层 wrapper，`rotationX/rotationY` 也作用在它身上。
   * Three.js 的变换顺序是 **scale → rotation → position**，
   * 所以「先压扁、再旋转」正好是默认顺序 —— 与安卓
   * （`Matrix.scaleM` 在 `Matrix.rotateM` 之前）完全一致，
   * 拖着转人物时压扁不会歪。
   *
   * ## 支点
   *
   * 安卓以脚底（`SQUASH_PIVOT_PX = −16` 像素）为支点：
   * 先平移到支点、缩放、再平移回来。这样脚不动、上身往下沉。
   * glTF 是米制 ⇒ 支点也要 ÷16。
   */
  _tickSquash(dt) {
    if (this._squashStart < 0 && this._squash === 1) return; // 没在播放，不碰变换
    this._squashClock = (this._squashClock || 0) + dt;
    const squash = this._currentSquash();
    this._squash = squash;

    const pivot = this.pivot;
    if (!pivot) return;

    if (squash >= 1) {
      pivot.scale.set(1, 1, 1);
      pivot.position.set(0, 0, 0);
      return;
    }

    // 保体积：压下去多少，横向就鼓出多少
    const bulge = 1 + (1 - squash) * 0.5;
    const pivotY = SQUASH_PIVOT_PX / UNIT_TO_PIXEL; // 像素 → 米

    // 以脚底为支点：p = (0, pivotY, 0) + scale(-pivotY)
    pivot.scale.set(bulge, squash, bulge);
    pivot.position.set(0, pivotY * (1 - squash), 0);
    this._needsRender = true;
  }

  /* ---------------------------- 尺寸与循环 ---------------------------- */

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const w = Math.max(80, Math.floor(rect.width));
    const h = Math.max(80, Math.floor(rect.height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  start() {
    if (this.raf || this.destroyed) return;
    this.lastTime = 0;
    // ★ 首次进入时如果 IntersectionObserver 还没回调，_visible 是 undefined。
    //   这里显式先画一帧，保证即使观察器把 _visible 判成 false，画布也已经有人了。
    this._needsRender = true;
    const loop = (t) => {
      this.raf = requestAnimationFrame(loop);
      const dt = this.lastTime ? Math.min(0.064, (t - this.lastTime) / 1000) : 0.016;
      this.lastTime = t;
      if (this._visible === false && !this._needsRender) return;
      // 动画推进（规格书 §4：60fps 帧循环）
      /**
       * ★★★★★ 2026-12-06 修（用户实测「一只脚在前一只脚在后，屁都没修」）
       *
       * 这个循环里原来**只有** `mixer.update(dt)`，而 `_tickProcAnimation()`
       * 根本没有被调用 —— 11 个程序化动作等于一行都没跑。
       *
       * 更要命的是：glTF 的 idle 片段本身就给腿写了 ±10° 外撇
       *   Right_Leg quaternion.x ≈ −0.087
       *   Left_Leg  quaternion.x ≈ +0.087
       * 所以只要 mixer 在跑，每帧都把腿写回外撇状态
       * ⇒ 就是用户反复看到的「一只脚在前、一只脚在后」。
       *
       * ## 现在这么做（双保险）
       *
       * ① **只在选中 `clip:*` 动作时才推进 mixer**
       *    选中 proc:* 时 mixer 完全不动，它写不了骨骼。
       * ② 程序化动作在 mixer 之后执行，绝对覆盖。
       */
      const isClip = !!(this.currentAnimation && this.currentAnimation.startsWith('clip:'));
      if (isClip) {
        for (const entry of this.mixers) {
          if (entry.mixer && entry.style === this.style) entry.mixer.update(dt);
        }
      }
      // 程序化动作（proc:* 的 11 个动作；选中时它是骨骼的唯一写入者）
      this._tickProcAnimation(dt);
      /**
       * 点击按压脉冲。
       * 必须在写 `pivot.rotation` **之前**跑：
       * 它只改 `pivot.scale/position`，而 Three.js 的变换顺序是
       * scale → rotation → position ⇒ 压扁先于旋转生效，
       * 与安卓「scaleM 在 rotateM 之前」一致，拖着转也不会歪。
       */
      this._tickSquash(dt);
      // 外层旋转
      this.pivot.rotation.x = (this.rotationX * Math.PI) / 180;
      this.pivot.rotation.y = (this.rotationY * Math.PI) / 180;
      this.renderer.render(this.scene, this.camera);
      this._needsRender = false;
      this._frameCount = (this._frameCount || 0) + 1;
      this._lastFrameAt = Date.now();
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  destroy() {
    this.destroyed = true;
    this.stop();
    const c = this.canvas;
    c.removeEventListener('pointerdown', this._onPointerDown);
    c.removeEventListener('pointermove', this._onPointerMove);
    c.removeEventListener('pointerup', this._onPointerUp);
    c.removeEventListener('pointercancel', this._onPointerUp);
    c.removeEventListener('lostpointercapture', this._onPointerUp);
    c.removeEventListener('wheel', this._onWheel);
    c.removeEventListener('dblclick', this._onDoubleClick);
    if (this._ro) this._ro.disconnect();
    if (this._io) this._io.disconnect();
    if (this._onResize) window.removeEventListener('resize', this._onResize);
    for (const entry of this.mixers) {
      if (entry.mixer) entry.mixer.stopAllAction();
    }
    this.mixers.length = 0;
    if (this.texture) this.texture.dispose();
    this.renderer.dispose();
  }
}

/** 供外部判断光照方向常量（调试/自测用） */
export const LIGHT_DIRECTION = LIGHT_DIR;
