'use strict';
/**
 * 程序化动作验收（对齐安卓 1.6.6 `PlayerAnimations.kt` 的 11 个动作）
 *
 * 纯算法验证，不依赖浏览器 / Electron：
 *   · animations.js 只吃 Pose 容器、输出骨骼角度
 *
 * 覆盖：
 *   1. 11 个动作用安卓一致的 id、中文名
 *   2. 每个动作都能跑满 3 秒不抛异常
 *   3. 每个动作确实改动了骨骼（不是空实现）
 *   4. 关键公式抽查（待机/走路/奔跑/挥手/潜行/邦友的酒）
 *   5. 归零语义：没用到的骨骼保持 0（覆盖 glTF rest 的 10° 外撇）
 *   6. 邦友的酒改了 rootScale，切走时要能恢复
 */

const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src', 'renderer', 'js', 'animations.js');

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

function near(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}

/**
 * 最小 Three.js 替身：只实现游泳动作真正用到的三件事
 *   ① `Quaternion.setFromEuler(Euler)` —— 欧拉角 → 四元数
 *   ② `Quaternion.slerp(q, t)` —— 球面插值
 *   ③ `Euler.setFromQuaternion(q, 'XYZ')` —— 四元数 → 欧拉角
 *
 * 公式用标准 XYZ 内旋约定（与 Three.js 默认 'XYZ' 一致）。
 */
function makeMinimalThree() {
  class Quaternion {
    constructor(x = 0, y = 0, z = 0, w = 1) {
      this.x = x; this.y = y; this.z = z; this.w = w;
    }

    clone() {
      return new Quaternion(this.x, this.y, this.z, this.w);
    }

    setFromEuler(e) {
      const c1 = Math.cos(e.x / 2); const c2 = Math.cos(e.y / 2); const c3 = Math.cos(e.z / 2);
      const s1 = Math.sin(e.x / 2); const s2 = Math.sin(e.y / 2); const s3 = Math.sin(e.z / 2);
      // XYZ 顺序
      this.x = s1 * c2 * c3 + c1 * s2 * s3;
      this.y = c1 * s2 * c3 - s1 * c2 * s3;
      this.z = c1 * c2 * s3 + s1 * s2 * c3;
      this.w = c1 * c2 * c3 - s1 * s2 * s3;
      return this;
    }

    slerp(qb, t) {
      let { x, y, z, w } = this;
      let bx = qb.x; let by = qb.y; let bz = qb.z; let bw = qb.w;
      let cosHalf = x * bx + y * by + z * bz + w * bw;
      if (cosHalf < 0) {
        bx = -bx; by = -by; bz = -bz; bw = -bw; cosHalf = -cosHalf;
      }
      if (cosHalf >= 1.0) return this;
      const sinHalf = Math.sqrt(1.0 - cosHalf * cosHalf);
      let ratioA; let ratioB;
      if (sinHalf > 1e-6) {
        const halfAngle = Math.atan2(sinHalf, cosHalf);
        ratioA = Math.sin((1 - t) * halfAngle) / sinHalf;
        ratioB = Math.sin(t * halfAngle) / sinHalf;
      } else {
        ratioA = 1 - t; ratioB = t;
      }
      this.x = ratioA * x + ratioB * bx;
      this.y = ratioA * y + ratioB * by;
      this.z = ratioA * z + ratioB * bz;
      this.w = ratioA * w + ratioB * bw;
      return this;
    }
  }

  class Euler {
    constructor(x = 0, y = 0, z = 0, order = 'XYZ') {
      this.x = x; this.y = y; this.z = z; this.order = order;
    }

    setFromQuaternion(q, order = 'XYZ') {
      this.order = order;
      // XYZ 顺序的标准反解
      const { x, y, z, w } = q;
      const m11 = 1 - 2 * (y * y + z * z);
      const m12 = 2 * (x * y - z * w);
      const m13 = 2 * (x * z + y * w);
      const m22 = 1 - 2 * (x * x + z * z);
      const m23 = 2 * (y * z - x * w);
      const m32 = 2 * (y * z + x * w);
      const m33 = 1 - 2 * (x * x + y * y);

      this.y = Math.asin(Math.max(-1, Math.min(1, m13)));
      if (Math.abs(m13) < 0.9999999) {
        this.x = Math.atan2(-m23, m33);
        this.z = Math.atan2(-m12, m11);
      } else {
        this.x = Math.atan2(m32, m22);
        this.z = 0;
      }
      return this;
    }
  }

  return { Quaternion, Euler };
}

async function main() {
  const url = 'file:///' + SRC.replace(/\\/g, '/');
  const mod = await import(url);
  const {
    ANIMATION_ENTRIES,
    CLIP_ENTRIES,
    DEFAULT_ANIMATION_ID,
    ANIMATION_COUNT,
    createAnimation,
    Pose,
    provideThree,
    FCL_BASE
  } = mod;

  /**
   * 游泳动作要用 THREE 的四元数做 slerp。
   * 这里注入一个**只够用**的最小实现（Euler + Quaternion），
   * 避免为了跑算法测试去加载整个 Three.js。
   */
  provideThree(makeMinimalThree());

  console.log('===== 1. 动作清单与安卓一致 =====');
  {
    // 安卓 SkinAnimations.entries 的 11 个 proc 条目（顺序与 id 逐个对照）
    const expect = [
      ['proc:idle', '待机'],
      ['proc:walking', '走路'],
      ['proc:running', '奔跑'],
      ['proc:hands_up_running', '举手奔跑'],
      ['proc:hands_up_jumping', '举手蹦跳'],
      ['proc:flying', '飞行'],
      ['proc:swim', '游泳'],
      ['proc:crouch', '潜行'],
      ['proc:wave', '挥手'],
      ['proc:hit', '挥击'],
      ['proc:spin_jump', '邦友的酒']
    ];
    ok('程序化动作共 11 个', ANIMATION_COUNT === 11, `得到 ${ANIMATION_COUNT}`);
    ok('id 与顺序与安卓完全一致',
      JSON.stringify(ANIMATION_ENTRIES.map((e) => e[0] || e.id)) === JSON.stringify(expect.map((e) => e[0])),
      JSON.stringify(ANIMATION_ENTRIES.map((e) => e.id)));
    for (let i = 0; i < expect.length; i += 1) {
      const [id, zh] = expect[i];
      const got = ANIMATION_ENTRIES[i];
      ok(`${id} 中文名 = ${zh}`, got && got.id === id && got.nameZh === zh,
        got ? `${got.id}/${got.nameZh}` : 'missing');
    }
    ok('默认动作 = proc:idle', DEFAULT_ANIMATION_ID === 'proc:idle', DEFAULT_ANIMATION_ID);
    ok('保留 4 条 glTF 内置片段', CLIP_ENTRIES.length === 4, `得到 ${CLIP_ENTRIES.length}`);
    ok('片段 id 带 clip: 前缀', CLIP_ENTRIES.every((e) => e.id.startsWith('clip:')));
  }

  console.log('\n===== 2. 每个动作跑 3 秒不抛异常且真的改动骨骼 =====');
  {
    for (const entry of ANIMATION_ENTRIES) {
      let err = null;
      let touchedBones = new Set();
      let maxAbsRot = 0;
      try {
        const anim = createAnimation(entry.id);
        const pose = new Pose();
        // 60fps × 3 秒
        for (let i = 0; i < 180; i += 1) {
          pose.reset();
          anim.update(pose, 1 / 60);
          Object.keys(pose.rot).forEach((b) => {
            const r = pose.rot[b];
            const m = Math.max(Math.abs(r[0]), Math.abs(r[1]), Math.abs(r[2]));
            if (m > 1e-6) touchedBones.add(b);
            maxAbsRot = Math.max(maxAbsRot, m);
          });
          Object.keys(pose.pos).forEach((b) => {
            const p = pose.pos[b];
            if (Math.abs(p[0]) > 1e-6 || Math.abs(p[1]) > 1e-6 || Math.abs(p[2]) > 1e-6) {
              touchedBones.add(b);
            }
          });
        }
      } catch (e) {
        err = e;
      }
      ok(`${entry.id} 跑 3 秒无异常`, err === null, err ? err.message : '');
      ok(`${entry.id} 确实改动了至少一根骨骼`, touchedBones.size > 0,
        `改动 ${touchedBones.size} 根`);
    }
  }

  console.log('\n===== 3. 关键公式抽查 =====');
  {
    // 待机：t=0 时 leftArmZ = cos(0)*0.03 + PI*0.02
    const idle = createAnimation('proc:idle');
    const p1 = new Pose();
    idle.progress = 0;
    idle.animate(p1);
    ok('待机 leftArm.z @t=0 = 0.03 + PI*0.02',
      near(p1.rot.leftArm[2], 0.03 + Math.PI * 0.02, 1e-9),
      `${p1.rot.leftArm[2]}`);
    ok('待机 rightArm.z @t=0 = -0.03 - PI*0.02',
      near(p1.rot.rightArm[2], -0.03 - Math.PI * 0.02, 1e-9),
      `${p1.rot.rightArm[2]}`);
    ok('待机 cape.x @t=0 = PI*0.06',
      near(p1.rot.cape[0], Math.PI * 0.06, 1e-9), `${p1.rot.cape[0]}`);
    ok('待机不动腿', p1.rot.leftLeg[0] === 0 && p1.rot.rightLeg[0] === 0);

    // 走路：t=0 时左腿 sin(0)*0.5 = 0，右腿 sin(PI)*0.5 ≈ 0
    const walk = createAnimation('proc:walking');
    const p2 = new Pose();
    walk.progress = 0;
    walk.animate(p2);
    ok('走路 leftLeg.x @t=0 = 0', near(p2.rot.leftLeg[0], 0, 1e-9), `${p2.rot.leftLeg[0]}`);
    // progress=0.1 → t=0.8，左腿 sin(0.8)*0.5
    const p2b = new Pose();
    walk.progress = 0.1;
    walk.animate(p2b);
    ok('走路 leftLeg.x @progress=0.1 = sin(0.8)*0.5',
      near(p2b.rot.leftLeg[0], Math.sin(0.8) * 0.5, 1e-9), `${p2b.rot.leftLeg[0]}`);
    ok('走路左右腿反相', Math.abs(p2b.rot.leftLeg[0] + p2b.rot.rightLeg[0]) < 1e-9);

    // 奔跑：有 root 位移
    const run = createAnimation('proc:running');
    const p3 = new Pose();
    run.progress = 0.05;
    run.animate(p3);
    ok('奔跑有 root 位移', Math.abs(p3.pos.root[1]) > 0,
      `rootY=${p3.pos.root[1]}`);

    // 挥手：leftArm.x = 180（不是 PI）
    const wave = createAnimation('proc:wave');
    const p4 = new Pose();
    wave.progress = 0;
    wave.animate(p4);
    ok('挥手 leftArm.x = 180（FCL 原样，不是 PI）', p4.rot.leftArm[0] === 180,
      `${p4.rot.leftArm[0]}`);

    // 潜行：阶跃语义，progress 很小时 pr=floor(0)=0 → s=0
    const crouch = createAnimation('proc:crouch');
    const p5 = new Pose();
    crouch.progress = 0.05; // pr = 0.4 → floor = 0
    crouch.animate(p5);
    ok('潜行阶跃：progress=0.05 时 s=0（还没蹲）',
      p5.rot.body[0] === 0, `bodyX=${p5.rot.body[0]}`);
    const p5b = new Pose();
    crouch.progress = 0.2; // pr = 1.6 → floor = 1 → s=1
    crouch.animate(p5b);
    ok('潜行阶跃：progress=0.2 时 s=1（已蹲下）',
      near(p5b.rot.body[0], 0.4537860552, 1e-9), `bodyX=${p5b.rot.body[0]}`);
    ok('潜行 head 下移', p5b.pos.head[1] < 8, `headY=${p5b.pos.head[1]}`);

    // 邦友的酒：改 rootScale
    const spin = createAnimation('proc:spin_jump');
    const p6 = new Pose();
    spin.progress = 0.1;
    spin.animate(p6);
    ok('邦友的酒改了 rootScaleY', p6.rootScaleY !== 1, `${p6.rootScaleY}`);
    ok('邦友的酒改了 rootScaleXZ', p6.rootScaleXZ !== 1, `${p6.rootScaleXZ}`);
    ok('邦友的酒在自转（rootY 角随时间变）',
      p6.rot.root[1] > 0, `rootRotY=${p6.rot.root[1]}`);
    ok('邦友的酒 rootY 缩放范围 0.68~1.12',
      p6.rootScaleY >= 0.68 - 1e-9 && p6.rootScaleY <= 1.12 + 1e-9, `${p6.rootScaleY}`);

    // 飞行：startProgress 渐进
    const fly = createAnimation('proc:flying');
    const f1 = new Pose();
    fly.progress = 0.01;
    fly.animate(f1);
    const s1 = (0.01 * 20) ** 2 / 100;
    ok('飞行 rootRotX 随 startProgress 增长',
      near(f1.rot.root[0], (Math.min(1, s1) * Math.PI) / 2, 1e-9), `${f1.rot.root[0]}`);
  }

  console.log('\n===== 4. 归零语义（覆盖 glTF rest 的 10° 外撇）=====');
  {
    // 待机完全不动腿 ⇒ 腿角必须是 0，不能残留
    const idle = createAnimation('proc:idle');
    const p = new Pose();
    p.reset();
    idle.progress = 0.5;
    idle.update(p, 1 / 60);
    ok('待机时双腿角 = 0（防止一只脚在前）',
      p.rot.leftLeg[0] === 0 && p.rot.rightLeg[0] === 0 &&
      p.rot.leftLeg[2] === 0 && p.rot.rightLeg[2] === 0,
      `L=(${p.rot.leftLeg}), R=(${p.rot.rightLeg})`);
    // ★ 位移基准是 FCL_BASE（绝对坐标），待机不动 ⇒ 应恰好等于基准
    const eq = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
    ok('待机时腿位置 = FCL_BASE（未被动过）',
      eq(p.pos.leftLeg, FCL_BASE.leftLeg) && eq(p.pos.rightLeg, FCL_BASE.rightLeg),
      'L=' + JSON.stringify(p.pos.leftLeg) + ' base=' + JSON.stringify(FCL_BASE.leftLeg));

    // 飞行只写手臂 z 和 root/head x ⇒ 腿必须全 0
    const fly = createAnimation('proc:flying');
    const pf = new Pose();
    fly.progress = 0.2;
    fly.animate(pf);
    ok('飞行时腿角 = 0', pf.rot.leftLeg.every((v) => v === 0) && pf.rot.rightLeg.every((v) => v === 0));
  }

  console.log('\n===== 5. Pose 重置语义 =====');
  {
    const p = new Pose();
    p.setRot('leftArm', 1, 2, 3);
    p.setPos('head', 4, 5, 6);
    p.rootScaleY = 0.5;
    ok('setRot 生效', p.rot.leftArm[0] === 1 && p.rot.leftArm[1] === 2 && p.rot.leftArm[2] === 3);
    ok('setPos 生效', p.pos.head[0] === 4 && p.pos.head[1] === 5 && p.pos.head[2] === 6);
    p.reset();
    ok('reset 清空旋转', p.rot.leftArm.every((v) => v === 0));
    ok('reset 把位移恢复到 FCL_BASE',
      p.pos.head.every((v, i) => Math.abs(v - FCL_BASE.head[i]) < 1e-9),
      JSON.stringify(p.pos.head));
    ok('reset 恢复 rootScale', p.rootScaleY === 1 && p.rootScaleXZ === 1);
  }

  console.log('\n===== 6. 切换动作不残留 =====');
  {
    // 先跑邦友的酒（改了 scale），再切待机 —— 新 Pose 必须从 1 开始
    const spin = createAnimation('proc:spin_jump');
    const ps = new Pose();
    for (let i = 0; i < 30; i += 1) {
      ps.reset();
      spin.update(ps, 1 / 60);
    }
    ok('邦友的酒跑完 scale 确实被改', ps.rootScaleY !== 1, `${ps.rootScaleY}`);

    const idle = createAnimation('proc:idle');
    const pi = new Pose();
    idle.update(pi, 1 / 60);
    ok('切到待机后 scale 回到 1', pi.rootScaleY === 1 && pi.rootScaleXZ === 1,
      `${pi.rootScaleY}/${pi.rootScaleXZ}`);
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
