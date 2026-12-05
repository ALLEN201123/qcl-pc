'use strict';
/**
 * 皮肤 UV 布局检查：确认一张皮肤是不是标准的 64×64 Minecraft 布局。
 *
 * 用途：当人物渲染出「比例拉长 / 头部整块深色 / 衣服只剩一条」时，
 * 先排掉「皮肤文件本身就是坏图」这一项。
 */

const path = require('node:path');
const { decodePng } = require('./_png.js');

const ROOT = path.join(__dirname, '..');

/** 标准 64×64 皮肤的关键区域 */
const REGIONS = [
  ['脸部', 8, 8, 8, 8],
  ['头顶', 8, 0, 8, 8],
  ['身体正面', 20, 20, 8, 12],
  ['右腿正面', 4, 20, 4, 12],
  ['左腿正面', 20, 20 - 0, 0, 0], // 占位，下面单独处理
  ['右臂正面', 44, 20, 4, 12],
  ['第二层帽子', 40, 8, 8, 8]
];

function classify(r, g, b, a) {
  if (a < 20) return '.';
  if (r < 60 && g < 60 && b < 60) return 'K'; // 深色
  if (r > 200 && g > 180 && b > 150) return 'W'; // 亮（肤色/白）
  if (g > r && g > b) return 'G'; // 绿（上衣）
  if (b > r && b > g) return 'B'; // 蓝（裤子）
  return '?';
}

function dump(img, name, x0, y0, w, h) {
  if (w === 0) return;
  const { width, data } = img;
  console.log(`\n=== ${name}  (${x0},${y0}) ${w}×${h} ===`);
  for (let y = y0; y < y0 + h; y += 1) {
    let row = '';
    for (let x = x0; x < x0 + w; x += 1) {
      const i = (y * width + x) * 4;
      row += classify(data[i], data[i + 1], data[i + 2], data[i + 3]);
    }
    console.log('  ' + row);
  }
}

function stats(img) {
  const { width, height, data } = img;
  let opaque = 0;
  let total = width * height;
  const buckets = { K: 0, W: 0, G: 0, B: 0, '?': 0, '.': 0 };
  for (let i = 0; i < data.length; i += 4) {
    const c = classify(data[i], data[i + 1], data[i + 2], data[i + 3]);
    buckets[c] += 1;
    if (data[i + 3] > 20) opaque += 1;
  }
  return { total, opaque, buckets };
}

function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.log('用法: node inspect-skin-uv.js <皮肤.png> [...]');
    process.exit(1);
  }

  for (const rel of files) {
    const p = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
    console.log('='.repeat(70));
    console.log('文件: ' + rel);
    console.log('='.repeat(70));
    try {
      const img = decodePng(p);
      console.log(`尺寸: ${img.width}×${img.height}`);
      const s = stats(img);
      console.log(
        `不透明像素: ${s.opaque}/${s.total}  ` +
          `(深色 ${s.buckets.K} / 亮 ${s.buckets.W} / 绿 ${s.buckets.G} / 蓝 ${s.buckets.B} / 其他 ${s.buckets['?']})`
      );
      for (const [name, x0, y0, w, h] of REGIONS) {
        dump(img, name, x0, y0, w, h);
      }
    } catch (e) {
      console.log('读取失败: ' + e.message);
    }
    console.log();
  }
}

main();
