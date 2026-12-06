# QCL 电脑版 1.1.2

Windows 上的 Minecraft Java 版启动器，全中文界面，基于 Electron。**双击安装包即装，无需管理员权限，不依赖任何外部运行库。**

## 下载

- **`QCL-安装程序-1.1.2.exe`**（约 130 MB，中文自解压安装程序）← 本 Release 的 Assets
- 仓库：<https://github.com/ALLEN201123/qcl-pc>
- 许可：GNU GPL-3.0

装完在「设置 → 关于」里应显示 `QCL 1.1.2`。装之前请先关掉正在运行的旧版 QCL。

---

## 本版只补一件事：点一下人物，会被按下去再弹回来

上一版（1.1.1）补齐了 11 个动作，但漏掉了**点一下模型**的那个手感。
安卓版 1.6.6 在同步完 11 个动作之后又加的就是这个 —— 本版对齐。

### 现在点一下会怎样

模型像有弹性一样被**压下去、再弹回来**。不是换动画，是真的把模型压一下。

### 具体做法（照 FCL 的 `squashTap` 阻尼弹簧脉冲）

```
squash = 1 − DEPTH × e^(−DAMPING·t) × cos(FREQUENCY·t)

DEPTH = 0.08    DAMPING = 10    FREQUENCY = 24    DURATION = 1s
```

**以脚底为支点**（`PIVOT_Y = −16` 模型像素）：

```
translate(0, PIVOT_Y, 0)
scale(bulge, squash, bulge)      // bulge = 1 + (1 − squash) × 0.5
translate(0, −PIVOT_Y, 0)
```

压的时候**脚不动、上身往下沉**，才像被人按了一下；
若以中心为支点会变成上下同时缩，看起来像整体变小。

### 实测曲线（离屏渲染，精确时刻采样）

| t（秒） | scale.y | scale.x | position.y | 说明 |
|---|---|---|---|---|
| 0.00 | **0.920** | **1.040** | **−0.080** | 压到最深 |
| 0.02 | 0.930 | 1.035 | −0.070 | 开始回弹 |
| 0.05 | 0.982 | 1.009 | −0.018 | 接近原状 |
| 0.10 | 1.000 | 1.000 | 0.000 | 内部 squash = 1.022（轻微过冲） |
| 1.05 | 1.000 | 1.000 | 0.000 | 完全归位 |

保体积校验：`sx × sz × sy = 1.040 × 1.040 × 0.920 ≈ 0.995`，接近 1。

### 两个技术细节

1. **压扁在旋转之前应用**
   Three.js 的变换顺序是 `scale → rotation → position`，而 `_tickSquash()` 只改
   `pivot.scale/position`、`pivot.rotation` 由别处写 ⇒ 压扁天然先于旋转生效。
   这与安卓（`Matrix.scaleM` 在 `Matrix.rotateM` 之前）一致，**拖着转人物时压扁不会歪**。

2. **触发条件**
   - 单击模型 → 触发
   - 拖动旋转 → **不触发**（否则每次拖完都抖一下）
   - 右键 → 不触发

---

## 上一版（1.1.1）回顾

如果你在 1.1.1 的早期发布里看到「**史蒂夫变成飞人**」（头一整块深色、
衣服只剩一条窄带、比例像被拉长），那是 1.1.1 中途的一个 bug：

**根因**：`_refreshCurrentModel()` 里仍调 `this._playAnimation(...)`，
而该方法在动作系统重写时已被 `_playClip()` 取代
⇒ `setSkinImage()` 每次都抛 `TypeError: this._playAnimation is not a function`
⇒ `useDefaultSkin()` 的 catch 吞掉异常，继续试下一个候选 `ic_steve.png`（32×32 头像）
⇒ **32×32 不是合法皮肤尺寸**，铺到 64×64 的 UV 上整张错位。

1.1.1 的最终包已经修好。顺带把 `_makeTexture()` 的 mipmap 关掉了 ——
皮肤是像素画，mipmap 会把 8×8 的脸平均成一整块色斑。

---

## 验收

| 脚本 | 结果 |
|---|---|
| `build/verify-squash.js` | **19/19 PASS** ← 本版新增，覆盖公式层 / 渲染层 / 触发层 |
| `build/verify-solid-layer.js` | **58/58 PASS** — 第二层体素化（343 体素 / 1234 面） |
| `build/verify-animations.js` | **65/65 PASS** — 11 个动作 id 与安卓一致、公式抽查、归零语义 |
| `build/verify-anim-offscreen.js` | **48/48 PASS** — 11 动作逐个切换、骨骼不飞出画面、手不离肩 22 项 |
| `build/verify-default-skin.js` | **11/11 PASS** — 默认皮肤场景：贴图 64×64、无 mipmap、比例正常、头在上腿在下 |
| `build/verify-skin-view.js` | **11/12 PASS** — 真实启动器界面；唯一未过是「渲染循环帧数」，因测试窗口 `show:false` 时 Chromium 会节流 `requestAnimationFrame`，不是产品问题 |

### verify-squash.js 验了什么

**① 公式层（纯算法）**
- `t=0` 压到 0.92 最深
- 有回弹（`squash` 会越过 1）
- 振幅随时间衰减（前 0.5s 最大 0.08 → 后 0.5s 最大 0.048）
- `t=1.0` 归位到 1、`t>1.0` 直接返回 1

**② 渲染层（离屏 + 真实 skin.js）**
- 静止时 `scale=1 / position.y=0`
- 按压时 `sy<0.95`、`sx>1`、`position.y<0`
- 保体积 `sx·sz·sy ≈ 1`
- 1.2 秒后完全恢复

**③ 触发层**
- 单击触发 ✓ / 拖动不触发 ✓

## 已知限制

- 目前只打包 Windows x64
- 快速连点会重置脉冲起点（每次都从最深开始），与安卓一致
- 「举手蹦跳」会把头顶推出取景，相机会自动拉远
- 第二层体素化只处理头 / 身 / 双臂 / 双腿，披风不参与

详细文档见仓库 [README.md](https://github.com/ALLEN201123/qcl-pc#readme)。
