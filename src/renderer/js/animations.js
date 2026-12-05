/**
 * QCL 电脑版 · 程序化人物动作（移植自安卓版 1.6.6 `PlayerAnimations.kt`）
 *
 * ## 和 glTF 内置片段的关系
 *
 * glTF 自带 4 条烘焙片段（`idle` / `idle_sub_1~3`）+ 1 条 `interact`，
 * 那是关键帧动画，幅度固定。安卓 1.6.6 补了 **11 个程序化动作**：
 * 每帧按公式算骨骼角度，能做「走 / 跑 / 飞 / 游」这类随节奏变化的动作。
 *
 * 本文件是那 11 个的 JS 版本，公式逐行照抄 `PlayerAnimations.kt`。
 *
 * ## 两个必须照抄的坑（都在安卓端踩过）
 *
 * ### ① 没写值的骨骼必须显式归零
 *
 * glTF 的 rest 旋转里，四肢自带 **10° 外撇**。安卓端原来写 `?: continue`
 * 跳过没赋值的骨骼 ⇒ 左右腿各保留 +10°/−10° ⇒ 看起来**一只脚在前一只脚在后**、
 * 腿和身体不连接（用户实测反馈）。
 * ⇒ 现在每帧先把所有骨骼归零，再写本动作用到的那些。
 *
 * ### ② 「邦友的酒」会改 root 的 scale，切换动作时要恢复
 *
 * 那个动作靠 `rootScaleY/XZ` 做 Q 弹压扁。不恢复的话切到别的动作时
 * 模型一直扁着，看着「变异」。
 *
 * ## 单位
 *
 * 全部用**弧度**和**模型像素**，与安卓一致。
 */

const PI = Math.PI;

/** 三种风格共用的骨骼名（glTF 节点名） */
const BONES = ['Body', 'Head', 'Left_Arm', 'Right_Arm', 'Left_Leg', 'Right_Leg', 'Cape', 'Orbit'];

/**
 * FCL 各部件的**静止绝对坐标**（模型像素），照 `GltfPose.kt` 的 FCL_BASE_*。
 *
 * ★★★ 为什么 Pose 的位置必须从这里开始
 *
 * 安卓的动画代码写的是**绝对坐标**，例如潜行：
 * ```kotlin
 * pose.bodyPosY = 2f - 2.103677462f * s      // 2 就是 FCL_BASE_BODY[1]
 * ```
 * 真正的位移是 `pos - FCL_BASE`（见 `GltfPose.apply()` 的 dx/dy/dz 计算）。
 *
 * 我的第一版把 Pose 的位置全初始化为 0，于是 `2 - 2.1*s` 被当成了**位移**，
 * 躯干被推到 y=2 像素而不是 -0.1 像素 —— 整个人散架。
 * ⇒ 必须用 FCL_BASE 初始化，`setPos` 才能写绝对坐标。
 */
export const FCL_BASE = {
  head: [0, 8, 0],
  body: [0, 2, 0],
  rightArm: [-5, 6, 0],
  leftArm: [5, 6, 0],
  rightLeg: [-1.9, -4, -0.1],
  leftLeg: [1.9, -4, -0.1],
  cape: [0, 8, -2],
  root: [0, 0, 0]
};

/**
 * 一个「姿态」容器：先归零，动画往里写绝对角度/位移，最后一次性写进 Three.js 节点。
 */
class Pose {
  constructor() {
    this.reset();
  }

  reset() {
    /** 绝对欧拉角（弧度） */
    this.rot = {
      body: [0, 0, 0],
      head: [0, 0, 0],
      leftArm: [0, 0, 0],
      rightArm: [0, 0, 0],
      leftLeg: [0, 0, 0],
      rightLeg: [0, 0, 0],
      cape: [0, 0, 0],
      root: [0, 0, 0]
    };
    /** 绝对位置（FCL 坐标，模型像素）—— 从 FCL_BASE 起，不是 0 */
    this.pos = {
      body: FCL_BASE.body.slice(),
      head: FCL_BASE.head.slice(),
      leftArm: FCL_BASE.leftArm.slice(),
      rightArm: FCL_BASE.rightArm.slice(),
      leftLeg: FCL_BASE.leftLeg.slice(),
      rightLeg: FCL_BASE.rightLeg.slice(),
      cape: FCL_BASE.cape.slice(),
      root: FCL_BASE.root.slice()
    };
    this.rootScaleY = 1;
    this.rootScaleXZ = 1;
    /** 有谁真的被写过（用于调试/断言） */
    this.touched = new Set();
  }

  /** 便捷写绝对角（弧度） */
  setRot(bone, x, y, z) {
    const r = this.rot[bone];
    if (x !== undefined && x !== null) r[0] = x;
    if (y !== undefined && y !== null) r[1] = y;
    if (z !== undefined && z !== null) r[2] = z;
    this.touched.add(bone);
  }

  /** 便捷写绝对位置（模型像素） */
  setPos(bone, x, y, z) {
    const p = this.pos[bone];
    if (x !== undefined && x !== null) p[0] = x;
    if (y !== undefined && y !== null) p[1] = y;
    if (z !== undefined && z !== null) p[2] = z;
    this.touched.add(bone);
  }
}

/**
 * 动画基类：`update(pose, delta)` 先用当前 progress 算姿态，再累加 progress。
 * 与安卓 `PlayerAnimation` 语义一致。
 */
class PlayerAnimation {
  constructor() {
    this.speed = 1;
    this.progress = 0;
  }

  /** 动画超出静态取景时相机的额外后拉（模型像素），0 为沿用默认 */
  get cameraPullback() {
    return 0;
  }

  update(pose, deltaTime) {
    const delta = deltaTime * this.speed;
    this.animate(pose, delta);
    this.progress += delta;
  }

  /** 子类实现 */
  animate() {
    throw new Error('animate() 未实现');
  }

  /** 切换走时把 progress 归零（安卓的进度是持久的，但切动作重来更自然） */
  resetProgress() {
    this.progress = 0;
  }
}

/* ============================== 待机 ============================== */

class IdleAnimation extends PlayerAnimation {
  animate(pose) {
    const t = this.progress * 2;
    const basicArmRotationZ = PI * 0.02;
    pose.setRot('leftArm', null, null, Math.cos(t) * 0.03 + basicArmRotationZ);
    pose.setRot('rightArm', null, null, Math.cos(t + PI) * 0.03 - basicArmRotationZ);
    pose.setRot('cape', Math.sin(t) * 0.01 + PI * 0.06);
  }
}

/* ============================== 走路 ============================== */

class WalkingAnimation extends PlayerAnimation {
  constructor(headBobbing = true) {
    super();
    this.headBobbing = headBobbing;
  }

  animate(pose) {
    const t = this.progress * 8;

    pose.setRot('leftLeg', Math.sin(t) * 0.5);
    pose.setRot('rightLeg', Math.sin(t + PI) * 0.5);

    pose.setRot('leftArm', Math.sin(t + PI) * 0.5);
    pose.setRot('rightArm', Math.sin(t) * 0.5);
    const basicArmRotationZ = PI * 0.02;
    pose.setRot('leftArm', null, null, Math.cos(t) * 0.03 + basicArmRotationZ);
    pose.setRot('rightArm', null, null, Math.cos(t + PI) * 0.03 - basicArmRotationZ);

    if (this.headBobbing) {
      // 安卓端第 3 参是 z；这里 y 用 sin(t/4)，x 用 sin(t/5)
      pose.setRot('head', Math.sin(t / 5) * 0.1, Math.sin(t / 4) * 0.2, 0);
    } else {
      pose.setRot('head', 0, 0, 0);
    }

    pose.setRot('cape', Math.sin(t / 1.5) * 0.06 + PI * 0.06);
  }
}

/* ============================== 奔跑 ============================== */

class RunningAnimation extends PlayerAnimation {
  animate(pose) {
    const t = this.progress * 15 + PI * 0.5;

    pose.setRot('leftLeg', Math.cos(t + PI) * 1.3);
    pose.setRot('rightLeg', Math.cos(t) * 1.3);

    pose.setRot('leftArm', Math.cos(t) * 1.5);
    pose.setRot('rightArm', Math.cos(t + PI) * 1.5);
    const basicArmRotationZ = PI * 0.1;
    pose.setRot('leftArm', null, null, Math.cos(t) * 0.1 + basicArmRotationZ);
    pose.setRot('rightArm', null, null, Math.cos(t + PI) * 0.1 - basicArmRotationZ);

    pose.setPos('root', Math.cos(t) * 0.15, Math.cos(t * 2), 0);
    pose.setRot('root', 0, 0, Math.cos(t + PI) * 0.01);

    pose.setRot('cape', Math.sin(t * 2) * 0.1 + PI * 0.3);
  }
}

/* ============================== 举手奔跑 ============================== */

class HandsUpRunningAnimation extends PlayerAnimation {
  animate(pose) {
    const t = this.progress * 15 + PI * 0.5;

    pose.setRot('leftLeg', Math.cos(t + PI) * 1.3);
    pose.setRot('rightLeg', Math.cos(t) * 1.3);

    // 举手是 rotationX = PI（绕 X 轴转到头顶上方），不是 Z 轴横举
    pose.setRot('leftArm', PI + Math.sin(t) * 0.8, null, 0.35);
    pose.setRot('rightArm', PI + Math.sin(t + PI) * 0.8, null, -0.35);

    pose.setPos('root', Math.cos(t) * 0.15, Math.cos(t * 2), 0);
    pose.setRot('root', 0, 0, Math.cos(t + PI) * 0.01);

    pose.setRot('cape', Math.sin(t * 2) * 0.1 + PI * 0.3);
  }
}

/* ============================== 举手蹦跳 ============================== */

class HandsUpJumpingAnimation extends PlayerAnimation {
  get cameraPullback() {
    return 4.2;
  }

  animate(pose) {
    const t = (this.progress * PI) / 0.45;
    const bounce = Math.abs(Math.sin(t));

    pose.setPos('root', null, bounce * 3, null);

    const legBend = (1 - bounce) * 0.35;
    const swing = Math.sin(t * 2) * 0.18;
    pose.setRot('leftLeg', -legBend + swing, null, Math.sin(t) * 0.08);
    pose.setRot('rightLeg', -legBend - swing, null, -Math.sin(t) * 0.08);

    pose.setRot('leftArm', PI + Math.sin(t * 2) * 0.15, null, 0.35 + Math.sin(t) * 0.15);
    pose.setRot('rightArm', PI - Math.sin(t * 2) * 0.15, null, -0.35 - Math.sin(t) * 0.15);

    pose.setRot('root', Math.sin(t) * 0.06, null, Math.sin(t) * 0.04);
  }
}

/* ============================== 飞行 ============================== */

class FlyingAnimation extends PlayerAnimation {
  animate(pose) {
    const t = this.progress > 0 ? this.progress * 20 : 0;
    const startProgress = Math.min(1, Math.max(0, (t * t) / 100));

    pose.setRot('root', (startProgress * PI) / 2, null, null);
    const rootX = (startProgress * PI) / 2;
    pose.setRot('head', startProgress > 0.5 ? PI / 4 - rootX : 0, null, null);

    const basicArmRotationZ = PI * 0.25 * startProgress;
    pose.setRot('leftArm', null, null, basicArmRotationZ);
    pose.setRot('rightArm', null, null, -basicArmRotationZ);
  }
}

/* ============================== 游泳 ============================== */

/** 用 Three.js 的四元数做 slerp（安卓端自己实现了 Quat） */
let THREE_REF = null;
/** 允许外部注入 THREE，避免本模块强依赖 */
export function provideThree(THREE) {
  THREE_REF = THREE;
}

function quatFromEulerDeg(x, y, z) {
  if (!THREE_REF) throw new Error('provideThree(THREE) 未调用');
  const e = new THREE_REF.Euler(
    (x * PI) / 180,
    (y * PI) / 180,
    (z * PI) / 180,
    'XYZ'
  );
  const q = new THREE_REF.Quaternion().setFromEuler(e);
  return q;
}

class SwimAnimation extends PlayerAnimation {
  constructor() {
    super();
    this.lock = false;
    this.appliedDive = 0;
  }

  animate(pose) {
    if (this.progress === 0) {
      this.lock = false;
      this.appliedDive = 0;
    }
    const period = 1.3;
    const t = this.progress % period;
    const phase = t / period;

    const times = [0, 0.7 / period, 1.1 / period, 1.0];
    const leftKeys = [
      [0, 180, 180],
      [0, 180, 287.2],
      [90, 180, 180],
      [0, 180, 180]
    ];
    const rightKeys = [
      [0, -180, 180],
      [0, -180, -287.2],
      [90, -180, 180],
      [0, -180, 180]
    ];

    let segment = times.length - 2;
    for (let i = 0; i < times.length - 1; i += 1) {
      if (phase >= times[i] && phase <= times[i + 1]) {
        segment = i;
        break;
      }
    }
    const denom = times[segment + 1] - times[segment];
    const p = denom === 0 ? 0 : (phase - times[segment]) / denom;

    /**
     * 入水下潜：照 FCL 的 ramp → lock 保持，**不浮回来**。
     * lock 条件 p*k >= 1，即 p 到 1/k ≈ 0.769 就锁住
     * ⇒ rootRotationX 峰值正好 90°，是水平游泳姿态，不会翻过去成倒立。
     */
    const k = 1.3;
    if (!this.lock) {
      if (segment === 0 && p * k < 1) {
        this.appliedDive = p;
      } else {
        this.lock = true;
        this.appliedDive = 1 / k;
      }
    }
    const pFcl = this.appliedDive;
    const dive = Math.min(1, Math.max(0, pFcl * k));
    pose.setPos('root', null, -5 * dive, null);
    pose.setRot('root', (1.3 * pFcl * PI) / 2, null, null);
    pose.setRot('head', (-PI / 4) * dive, null, null);
    pose.setRot('cape', (PI / 4) * dive, null, null);

    // 手臂四元数关键帧 slerp → 欧拉角
    const ql0 = quatFromEulerDeg(...leftKeys[segment]);
    const ql1 = quatFromEulerDeg(...leftKeys[segment + 1]);
    const qLeft = ql0.clone().slerp(ql1, p);
    const eL = new THREE_REF.Euler().setFromQuaternion(qLeft, 'XYZ');
    pose.setRot('leftArm', eL.x, eL.y, eL.z);

    const qr0 = quatFromEulerDeg(...rightKeys[segment]);
    const qr1 = quatFromEulerDeg(...rightKeys[segment + 1]);
    const qRight = qr0.clone().slerp(qr1, p);
    const eR = new THREE_REF.Euler().setFromQuaternion(qRight, 'XYZ');
    pose.setRot('rightArm', eR.x, eR.y, eR.z);

    // 双腿小幅打水
    const legFreq = (390 / 180) * PI;
    const legAmp = (17.2 / 180) * PI;
    pose.setRot('leftLeg', legAmp * Math.cos(this.progress * legFreq + PI), (-0.1 / 180) * PI, (-0.1 / 180) * PI);
    pose.setRot('rightLeg', legAmp * Math.cos(this.progress * legFreq), (0.1 / 180) * PI, (0.1 / 180) * PI);
  }
}

/* ============================== 潜行 ============================== */

class CrouchAnimation extends PlayerAnimation {
  constructor(showProgress = false, runOnce = false) {
    super();
    this.showProgress = showProgress;
    this.runOnce = runOnce;
  }

  animate(pose) {
    let pr = this.progress * 8;
    if (this.runOnce) pr = Math.min(1, Math.max(-1, pr));
    // 默认阶跃（一下子蹲下去），不是平滑过渡
    if (!this.showProgress) pr = Math.floor(pr);
    const s = Math.abs(Math.sin((pr * PI) / 2));

    pose.setRot('body', 0.4537860552 * s, null, null);
    pose.setPos('body', null, 2 - 2.103677462 * s, (1.3256181 - 3.4500310377) * s);

    pose.setPos('cape', null, 8 - 1.851236166577372 * s, -2 + (3.786619432 - 3.4500310377) * s);
    pose.setRot('cape', PI * 0.06 + 0.294220265771 * s, null, null);

    pose.setPos('head', null, 8 - 3.618325234674 * s, null);

    const armOffsetZ = (3.618325234674 - 3.4500310377) * s;
    pose.setPos('leftArm', null, 6 - 2.53943318 * s, armOffsetZ);
    pose.setPos('rightArm', null, 6 - 2.53943318 * s, armOffsetZ);
    pose.setRot('leftArm', 0.410367746202 * s, null, 0.1);
    pose.setRot('rightArm', 0.410367746202 * s, null, -0.1);

    pose.setPos('rightLeg', null, null, -3.4500310377 * s);
    pose.setPos('leftLeg', null, null, -3.4500310377 * s);
  }
}

/* ============================== 挥手 ============================== */

class WaveAnimation extends PlayerAnimation {
  constructor(whichArm = 'left') {
    super();
    this.left = whichArm === 'left';
  }

  animate(pose) {
    const t = this.progress * 2 * PI * 0.5;
    const rotationZ = Math.sin(t) * 0.5;
    /**
     * ★ rotationX = 180（不是 PI）。
     * 安卓/FCL 原样如此：180 被当弧度用 ≈ 28.6 圈，效果是手臂绕 X 轴翻到上方并快速转动。
     * 「修正」成 PI 就变成只抬 180° = 半圈，动作当场停住。
     */
    if (this.left) {
      pose.setRot('leftArm', 180, null, rotationZ);
    } else {
      pose.setRot('rightArm', 180, null, rotationZ);
    }
  }
}

/* ============================== 挥击 ============================== */

class HitAnimation extends PlayerAnimation {
  animate(pose) {
    const t = this.progress * 18;

    pose.setRot('rightArm', -0.4537860552 * 2 + 2 * Math.sin(t + PI) * 0.3, null, null);
    const basicArmRotationZ = 0.01 * PI + 0.06;
    pose.setRot('rightArm', null, null, -Math.cos(t) * 0.403 + basicArmRotationZ);

    pose.setRot('body', null, -Math.cos(t) * 0.06, null);

    pose.setRot('leftArm', Math.sin(t + PI) * 0.077, null, -Math.cos(t) * 0.015 + 0.13 - 0.05);
    pose.setPos('leftArm', 5 - Math.cos(t) * 0.05, null, Math.cos(t) * 0.3);
  }
}

/* ============================== 邦友的酒 ============================== */

class SpinJumpAnimation extends PlayerAnimation {
  animate(pose) {
    pose.setRot('root', null, this.progress * SpinJumpAnimation.SPIN_SPEED, null);

    const swing = Math.sin((this.progress * PI) / 0.45) * 0.12;
    pose.setRot('leftLeg', -SpinJumpAnimation.LEG_LIFT + swing, null, SpinJumpAnimation.LEG_SPREAD);
    pose.setRot('rightLeg', -SpinJumpAnimation.LEG_LIFT - swing, null, -SpinJumpAnimation.LEG_SPREAD);
    pose.setPos('root', null, SpinJumpAnimation.SIT_SINK, null);

    pose.setRot('leftArm', -SpinJumpAnimation.ARM_REACH + swing * 0.6, null, SpinJumpAnimation.ARM_OUT);
    pose.setRot('rightArm', -SpinJumpAnimation.ARM_REACH + swing * 0.6, null, -SpinJumpAnimation.ARM_OUT);

    const t = (this.progress * PI) / 0.45;
    const bounce = Math.abs(Math.sin(t));
    pose.rootScaleY = 0.68 + bounce * 0.44;
    pose.rootScaleXZ = 1.3 - bounce * 0.3;
  }
}
SpinJumpAnimation.SPIN_SPEED = 1.5 * PI;
SpinJumpAnimation.LEG_LIFT = PI / 2;
SpinJumpAnimation.ARM_REACH = PI / 3;
SpinJumpAnimation.LEG_SPREAD = 0.08;
SpinJumpAnimation.ARM_OUT = 0.05;
SpinJumpAnimation.SIT_SINK = -2;

/* ============================== 注册表 ============================== */

/**
 * 动画条目顺序照安卓 `SkinAnimations.entries`
 * （待机 → 走 → 跑 → 举手跑 → 举手跳 → 飞 → 游泳 → 蹲 → 挥手 → 受击 → 旋转跳）。
 *
 * `id` 与安卓完全一致，便于以后两边配置互通。
 */
export const ANIMATION_ENTRIES = [
  { id: 'proc:idle', nameZh: '待机', nameEn: 'Idle', create: () => new IdleAnimation() },
  { id: 'proc:walking', nameZh: '走路', nameEn: 'Walking', create: () => new WalkingAnimation() },
  { id: 'proc:running', nameZh: '奔跑', nameEn: 'Running', create: () => new RunningAnimation() },
  {
    id: 'proc:hands_up_running',
    nameZh: '举手奔跑',
    nameEn: 'Hands-up Running',
    create: () => new HandsUpRunningAnimation()
  },
  {
    id: 'proc:hands_up_jumping',
    nameZh: '举手蹦跳',
    nameEn: 'Hands-up Jumping',
    create: () => new HandsUpJumpingAnimation()
  },
  { id: 'proc:flying', nameZh: '飞行', nameEn: 'Flying', create: () => new FlyingAnimation() },
  { id: 'proc:swim', nameZh: '游泳', nameEn: 'Swim', create: () => new SwimAnimation() },
  { id: 'proc:crouch', nameZh: '潜行', nameEn: 'Crouch', create: () => new CrouchAnimation() },
  { id: 'proc:wave', nameZh: '挥手', nameEn: 'Wave', create: () => new WaveAnimation('left') },
  { id: 'proc:hit', nameZh: '挥击', nameEn: 'Hit', create: () => new HitAnimation() },
  {
    id: 'proc:spin_jump',
    nameZh: '邦友的酒',
    nameEn: 'Spin Jump',
    create: () => new SpinJumpAnimation()
  }
];

/** glTF 内置片段（保留，排在程序化动作之后） */
export const CLIP_ENTRIES = [
  { id: 'clip:idle', nameZh: '待机（模型内置）', nameEn: 'Idle (clip)' },
  { id: 'clip:idle_sub_1', nameZh: '待机变体 1', nameEn: 'Idle variant 1' },
  { id: 'clip:idle_sub_2', nameZh: '待机变体 2', nameEn: 'Idle variant 2' },
  { id: 'clip:idle_sub_3', nameZh: '待机变体 3', nameEn: 'Idle variant 3' }
];

/** 默认动作 = 待机（与安卓 `SkinAnimations.DEFAULT_ID` 一致） */
export const DEFAULT_ANIMATION_ID = 'proc:idle';

/** 按 id 创建程序化动画实例 */
export function createAnimation(id) {
  const entry = ANIMATION_ENTRIES.find((e) => e.id === id);
  return entry ? entry.create() : null;
}

export { Pose, PlayerAnimation };
export const ANIMATION_COUNT = ANIMATION_ENTRIES.length;
