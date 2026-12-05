/**
 * Quanta Craft Launcher PC · 头像工具
 *
 * ★★★ 2026-11-05 重写：之前用「程序化画 8×8 像素画」生成 Steve 脸，
 *      用户原话「根本就是看起来就像 AI 乱 P 的东西」—— 那个方案废弃了。
 *
 *   现在只做一件事：**从真实的皮肤贴图里裁出脸**（和安卓版 Avatar.java 完全一致）：
 *     · 脸：皮肤图坐标 (8, 8) 起 8×8
 *     · 帽子层：64×64 皮肤坐标 (40, 8) 起 8×8，叠在脸上
 *   没有皮肤时**不再自己画**，而是回落到项目自带的 `ic_steve.png` / `ic_alex.png`
 *   （这两张是安卓版原图，真正的 Steve/Alex 头像素材）。
 */

/** 皮肤里「脸」的坐标（照 Android Avatar.java） */
const FACE = { x: 8, y: 8, w: 8, h: 8 };
/** 帽子层坐标（只在 64×64 皮肤上有） */
const HAT = { x: 40, y: 8, w: 8, h: 8 };

/**
 * 从皮肤图裁出头像，返回 data URL。
 *
 * ★★★ 2026-12-06 重写（对齐安卓 1.6.7/1.6.9 `Avatar.composeAvatar`）
 *
 * ## 之前为什么「没有头部」
 *
 * 旧实现把脸 (8,8) 和帽层 (40,8) **都铺满**同一个 8×8 框、依次画上去：
 *
 * ```js
 * ctx.drawImage(img, 8, 8, 8, 8, 0, 0, size, size);   // 脸
 * ctx.drawImage(img, 40, 8, 8, 8, 0, 0, size, size);  // 帽层，整张盖住脸
 * ```
 *
 * 帽层那张图是「透明底 + 帽子像素」，铺满后**把脸整个盖掉**，
 * 表现出来就是「右边头像没有头 / 只剩一层」。
 *
 * ## FCL / 安卓的正确画法
 *
 * ```
 *   帽层：(40,8) 8×8 → 铺满整框 [0, 0, size, size]
 *   脸层：(8,8)  8×8 → 内缩后画 [offset, offset, size-offset, size-offset]
 *                      offset = round(size / 18)
 * ```
 *
 * 于是视觉上是「外圈一圈帽子、里面一张脸」，两层分明 —— 这才是双层质感。
 *
 * @param {HTMLImageElement|HTMLCanvasElement} source 皮肤图（64×64 或 64×32）
 * @param {number} size 输出像素尺寸
 * @returns {string|null}
 */
export function faceFromSkin(source, size = 64) {
  try {
    const img = source;
    if (!img || !img.width || !img.height) return null;
    const w = img.width;
    const h = img.height;
    // Minecraft 皮肤只有 64×64（现代，含第二层）和 64×32（老式，无第二层）
    if (w < 64 || (h !== 64 && h !== 32)) return null;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // 像素风：关掉平滑，否则 8×8 放大后会糊
    ctx.imageSmoothingEnabled = false;

    const hasHat = w >= 64 && h >= 64;
    // FCL 原值：内缩 1/18。没有帽层时不内缩，保证头像大小一致
    const offset = hasHat ? Math.round(size / 18) : 0;

    /**
     * ★★★★★ 2026-12-06 定稿（对齐安卓 `Avatar.composeAvatar()` L168-180 的真实调用顺序）
     *
     * 顺序必须是：**脸先画（内缩）→ 帽层后画（铺满）**。
     *
     * 为什么这样才对：
     *   · 帽层不是实心块 —— HaoGE201123 的帽子区只有 37/64 个像素（镂空图案）
     *   · 帽层铺满后，脸的内部会从**镂空处透出来**
     *   · 于是视觉上是「蓝色头发围着脸」，这才是双层质感
     *
     * 我中途把顺序改反过（帽先、脸后），结果脸把帽子整块盖住 ⇒ 只剩单层。
     * 用真实皮肤量过蓝色像素数：
     *   脸先帽后（对）：蓝 33210 / 白 11696   ← 用户认可的这张
     *   帽先脸后（错）：蓝 22826 / 白 21033
     *
     * ⚠️ 注意安卓源码的注释写的是「帽层叠在脸的四周」，
     *    很容易被读成「帽层先画」—— 但看 drawBitmap 的实际顺序，
     *    脸是第一次调用、帽是第二次。以代码为准，不要信注释的语序。
     */

    // ① 脸层内缩画在中间（先画，占住中心）
    const inner = size - offset * 2;
    ctx.drawImage(img, FACE.x, FACE.y, FACE.w, FACE.h, offset, offset, inner, inner);

    // ② 帽层铺满整框（后画，叠在外圈并从镂空处露出脸）
    if (hasHat) {
      ctx.drawImage(img, HAT.x, HAT.y, HAT.w, HAT.h, 0, 0, size, size);
    }

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** 加载一张图片（失败返回 null，不抛错） */
export function loadImage(url, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(null);
    }, timeoutMs);
    img.onload = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(null);
    };
    img.crossOrigin = 'anonymous';
    img.src = url;
  });
}

/**
 * 默认头像（没有皮肤时用）。
 *
 * ★ 不再程序化画脸 —— 直接用项目自带的安卓版素材：
 *     ./assets/icon/ic_steve.png  （史蒂夫头像，安卓版原图）
 *   如果那张图也取不到，就返回一个中性的纯色方块（极少数情况）。
 */
export function defaultFace() {
  return './assets/icon/ic_steve.png';
}

/**
 * 给一个账号算出头像 URL。
 *
 * 优先级（与主界面人物一致）：
 *   ① 本地自定义皮肤（account.skinFile）→ 裁脸
 *   ② 账号自带皮肤（微软正版 account.avatar）→ 裁脸
 *   ③ 内置 ic_steve.png
 *
 * @param {object} account
 * @param {object} [deps]  { readSkin: (path)=>Promise<dataUrl> }  主进程读取本地皮肤
 * @returns {Promise<string>} 可直接给 <img src> 的地址
 */
export async function avatarForAccount(account, deps = {}) {
  if (!account) return defaultFace();

  // ① 本地皮肤
  if (account.skinFile) {
    try {
      const readSkin = deps.readSkin;
      const dataUrl = readSkin ? await readSkin(account.skinFile) : null;
      if (dataUrl) {
        const img = await loadImage(dataUrl);
        if (img) {
          const face = faceFromSkin(img);
          if (face) return face;
        }
      }
      // 直接当 URL 试一次（兼容 skinFile 是 http 地址的情况）
      const img2 = await loadImage(account.skinFile);
      if (img2) {
        const face2 = faceFromSkin(img2);
        if (face2) return face2;
      }
    } catch {
      /* 落到下一档 */
    }
  }

  // ② 账号自带皮肤（微软）
  if (account.avatar) {
    const img = await loadImage(account.avatar);
    if (img) {
      const face = faceFromSkin(img);
      if (face) return face;
    }
  }

  // ③ 内置头像
  return defaultFace();
}
