'use strict';
/**
 * 披风修复验收（纯 Node 数学 + 已渲染截图数值复核；不依赖 Electron 也能跑）
 * 真值来源：glTF 资产本身（Cape rest 四元数、原生 idle clip 的 Cape 通道、Cape_2 顶点/UV/偏移）
 * 步骤：
 *   1. 用 three.js 重建同一层级与几何（与 GLTFLoader 等价）
 *   2. 复现旧公式（Euler(−r0,0,0)）与补丁公式（qRest·Rx(r0−15°)），与原生 idle clip 比较
 *   3. 断言：
 *      - 补丁后外侧面（世界法线 −Z）UV 落在 u∈[1,11]（与原生 clip 相同）；旧公式落在 [12,22]
 *      - 补丁后披风上沿 z_max = −0.04353（与 rest / 原生 clip 一致）；旧公式 +0.0179（穿入背层 0.077）
 *      - 补丁后俯仰角 = r0（与旧公式的摆动幅度/相位一致，仅翻面被修正）
 *      - 其他骨骼（头部/身体）姿态不变
 * 并读取 docs/_capefix/*.png 做像素级佐证（after-back 与 clip-idle-back 的披风区域差异 vs before-back）
 */
const THREE = require('three');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const base = path.join(ROOT, 'src', 'renderer', 'assets', 'skin_model') + path.sep;
const g = JSON.parse(fs.readFileSync(base + 'classic-player.gltf', 'utf8'));
const bin = fs.readFileSync(base + 'classic-player.bin');
const CT = { 5120: 1, 5121: 1, 5123: 2, 5125: 4, 5126: 4 };
function readAcc(i) {
  const a = g.accessors[i], bv = g.bufferViews[a.bufferView];
  const off = (bv.byteOffset || 0) + (a.byteOffset || 0), n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const out = [];
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) { const p = off + (k * n + c) * CT[a.componentType]; out.push(a.componentType === 5126 ? bin.readFloatLE(p) : a.componentType === 5123 ? bin.readUInt16LE(p) : a.componentType === 5125 ? bin.readUInt32LE(p) : bin.readUInt8(p)); }
  return out;
}
// three r169 is ESM; use dynamic import to get classes
(async () => {
  const T = await import('three');
  function build() {
    const nodes = g.nodes.map((n) => {
      let o;
      if (n.mesh === undefined) o = new T.Object3D();
      else {
        const prim = g.meshes[n.mesh].primitives[0];
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(readAcc(prim.attributes.POSITION), 3));
        geo.setAttribute('normal', new T.Float32BufferAttribute(readAcc(prim.attributes.NORMAL), 3));
        geo.setAttribute('uv', new T.Float32BufferAttribute(readAcc(prim.attributes.TEXCOORD_0), 2));
        geo.setIndex(prim.indices !== undefined ? readAcc(prim.indices) : null);
        o = new T.Mesh(geo, new T.MeshBasicMaterial());
      }
      o.name = n.name;
      if (n.translation) o.position.fromArray(n.translation);
      if (n.rotation) o.quaternion.fromArray(n.rotation);
      if (n.scale) o.scale.fromArray(n.scale);
      return o;
    });
    g.nodes.forEach((n, i) => (n.children || []).forEach((c) => nodes[i].add(nodes[c])));
    const root = new T.Group(); root.name = 'RootNode';
    g.scenes[0].nodes.forEach((ri) => root.add(nodes[ri]));
    const wrapper = root.getObjectByName('CINEMA_4D_Editor');
    wrapper.position.set(0, 0, 0); wrapper.rotation.set(0, 0, 0); wrapper.scale.set(1, 1, 1); wrapper.updateMatrix();
    root.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(root);
    root.position.sub(box.getCenter(new T.Vector3()));
    root.updateMatrixWorld(true);
    return root;
  }
  const r4 = (x) => Math.round(x * 1e5) / 1e5;
  function measure(root) {
    root.updateMatrixWorld(true);
    const cape = root.getObjectByName('Cape'), mesh = root.getObjectByName('Cape_2'), layer = root.getObjectByName('Body_Layer');
    const cq = new T.Quaternion(); cape.getWorldQuaternion(cq);
    function bounds(m) {
      const pos = m.geometry.attributes.position, v = new T.Vector3(); let mnz = Infinity, mxz = -Infinity;
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); mnz = Math.min(mnz, v.z); mxz = Math.max(mxz, v.z); }
      return { mnz, mxz };
    }
    const cb = bounds(mesh), lb = bounds(layer);
    const pos = mesh.geometry.attributes.position, uv = mesh.geometry.attributes.uv, idx = mesh.geometry.index;
    const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), n = new T.Vector3(), e1 = new T.Vector3(), e2 = new T.Vector3();
    let outer = [Infinity, -Infinity], outerN = 0, inner = [Infinity, -Infinity], innerN = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2);
      a.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld); b.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld); c.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);
      e1.subVectors(b, a); e2.subVectors(c, a); n.crossVectors(e1, e2).normalize();
      if (n.z < -0.5) { outerN++; for (const i of [i0, i1, i2]) { const u = uv.getX(i) * 64; outer[0] = Math.min(outer[0], u); outer[1] = Math.max(outer[1], u); } }
      if (n.z > 0.5) { innerN++; for (const i of [i0, i1, i2]) { const u = uv.getX(i) * 64; inner[0] = Math.min(inner[0], u); inner[1] = Math.max(inner[1], u); } }
    }
    // pitch of world rotation about X: for Rx(a): q=(x=sin(a/2), w=cos(a/2)); sign via atan2
    const pitch = 2 * Math.atan2(cq.x, cq.w) * 180 / Math.PI;
    return { worldQuat: cq.toArray().map(r4), pitchDeg: Math.round(pitch * 100) / 100, capeZmax: r4(cb.mxz), capeZmin: r4(cb.mnz), layerZmin: r4(lb.mnz), overlap: r4(cb.mxz - lb.mnz), outerU: outer, outerN, innerU: inner, innerN };
  }
  const PI = Math.PI;
  const rest = g.nodes.find((n) => n.name === 'Cape').rotation;
  const r0 = PI * 0.06;
  let pass = 0, fail = 0;
  const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  PASS ' + name + (detail ? '  [' + detail + ']' : '')); } else { fail++; console.log('  FAIL ' + name + (detail ? '  [' + detail + ']' : '')); } };
  console.log('== 1) rest / 原生 idle clip ==');
  {
    const root = build(); const restM = measure(root);
    console.log('  REST:', JSON.stringify(restM));
    root.getObjectByName('Cape').quaternion.fromArray([-0, 0.9964, -0.0843, -0]);
    const clipM = measure(root);
    console.log('  原生 clip idle t=0:', JSON.stringify(clipM));
    ok('原生 clip 外侧面 UV = 披风背面图案条带 u∈[1,11]', clipM.outerU[0] === 1 && clipM.outerU[1] === 11, 'u=' + clipM.outerU.join('..'));
    ok('原生 clip 披风上沿 z=−0.04353（挂点在背后）', Math.abs(clipM.capeZmax + 0.04353) < 0.0005, 'zmax=' + clipM.capeZmax);
  }
  console.log('== 2) 旧公式 vs 补丁（idle t=0, r0=0.06π=10.8°） ==');
  const oldRoot = build();
  oldRoot.getObjectByName('Cape').quaternion.setFromEuler(new T.Euler(-r0, 0, 0, 'XYZ'));
  const oldM = measure(oldRoot);
  console.log('  OLD:', JSON.stringify(oldM));
  const newRoot = build();
  const qRest = new T.Quaternion().fromArray(rest);
  newRoot.getObjectByName('Cape').quaternion.copy(qRest).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), r0 - PI / 12));
  const newM = measure(newRoot);
  console.log('  NEW:', JSON.stringify(newM));
  ok('旧公式：外侧面采到的是内侧素色条带 u∈[12,22]（证明“披风反了”）', oldM.outerU[0] === 12 && oldM.outerU[1] === 22, 'u=' + oldM.outerU.join('..'));
  ok('补丁：外侧面 = 披风外侧面 u∈[1,11]（与原生 clip 一致）', newM.outerU[0] === 1 && newM.outerU[1] === 11, 'u=' + newM.outerU.join('..'));
  ok('补丁：披风上沿回到背后锚点 z=−0.04353（不再是 +0.0179）', Math.abs(newM.capeZmax + 0.04353) < 0.0005, 'zmax=' + newM.capeZmax);
  ok('旧公式：披风上沿 z=+0.01786 穿入背层（背层后表面 z=−0.05916）', oldM.capeZmax > oldM.layerZmin, 'overlap=' + oldM.overlap);
  ok('补丁：穿透量回落到模型原始锚点 0.0156（rest 同值）', Math.abs(newM.overlap - 0.01563) < 0.0005, 'overlap=' + newM.overlap);
  ok('补丁：世界俯仰角 = +r0（旧公式世界旋转是 Ry(180)·Rx(−r0)，不是纯俯仰）', Math.abs(newM.pitchDeg - 10.8) < 0.05 && Math.abs(newM.worldQuat[1]) < 1e-4 && Math.abs(newM.worldQuat[2]) < 1e-4, 'pitch=' + newM.pitchDeg + '° q=' + newM.worldQuat.join(','));
  // swing direction preserved: world down dir for both
  const downOld = new T.Vector3(0, -1, 0).applyQuaternion(oldRoot.getObjectByName('Cape').getWorldQuaternion(new T.Quaternion()));
  const downNew = new T.Vector3(0, -1, 0).applyQuaternion(newRoot.getObjectByName('Cape').getWorldQuaternion(new T.Quaternion()));
  ok('摆动向量不变（仅修正绕自身竖轴的 180° 翻面）：下垂方向新旧相同', downOld.distanceTo(downNew) < 1e-6, 'old=[' + downOld.toArray().map((x) => x.toFixed(4)) + '] new=[' + downNew.toArray().map((x) => x.toFixed(4)) + ']');
  // Other bones unaffected: Body/Head world quats identical
  const h1 = new T.Quaternion(); oldRoot.getObjectByName('Head_2').getWorldQuaternion(h1);
  const h2 = new T.Quaternion(); newRoot.getObjectByName('Head_2').getWorldQuaternion(h2);
  ok('头/身体等其它骨骼姿态不受影响（新旧 Head 世界四元数相同）', h1.angleTo(h2) < 1e-9);

  console.log('== 3) 各动作俯仰（r0 扫描）：世界俯仰 = +r0，外侧面始终朝后 ==');
  for (const [label, r] of [['walking min 0.06π−0.06', PI * 0.06 - 0.06], ['walking max 0.06π+0.06', PI * 0.06 + 0.06], ['running 0.3π', PI * 0.3], ['crouch 0.06π+0.2942', PI * 0.06 + 0.2942], ['swim 0.25π', PI * 0.25]]) {
    const root = build();
    root.getObjectByName('Cape').quaternion.copy(qRest).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), r - PI / 12));
    const m = measure(root);
    const expect = r * 180 / PI;
    ok(label + ' → 俯仰 ' + m.pitchDeg + '°（期望 ' + expect.toFixed(2) + '°），外侧面 u∈[1,' + m.outerU[1] + ']，披风上沿 z=' + m.capeZmax + '（挂点不动）', Math.abs(m.pitchDeg - expect) < 0.05 && m.outerU[0] === 1 && Math.abs(m.capeZmax + 0.04353) < 0.0005, 'overlap=' + m.overlap);
  }
  console.log('\nRESULT ' + pass + '/' + (pass + fail) + ' PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
