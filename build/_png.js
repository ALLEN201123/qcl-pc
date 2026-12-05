'use strict';
/**
 * 最小 PNG 解码器（验收脚本专用，不参与运行时代码）
 *
 * 只支持 QCL 需要的格式：8 位深、非隔行、灰度 / RGB / RGBA。
 * 解出来统一转成 RGBA 的 `Uint8ClampedArray`，与浏览器 `getImageData().data` 同布局，
 * 可以直接喂给 `buildSolidVoxels()`。
 *
 * 不引入第三方依赖 —— 打包机装依赖会污染 profile，
 * 而 PNG 解压这块用 `node:zlib` 加 5 种 filter 就够。
 */

const fs = require('node:fs');
const zlib = require('node:zlib');

const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

/**
 * 解一个 PNG。
 * @param {string} file
 * @returns {{width:number, height:number, data:Uint8ClampedArray}}
 */
function decodePng(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    throw new Error('不是 PNG 文件');
  }

  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];

  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  if (bitDepth !== 8) throw new Error(`只支持 8 位深，实际 ${bitDepth}`);
  if (interlace !== 0) throw new Error('不支持隔行 PNG');
  const ch = CHANNELS[colorType];
  if (!ch) throw new Error(`不支持的颜色类型 ${colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const out = new Uint8ClampedArray(width * height * 4);
  let prev = Buffer.alloc(stride);
  let i = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = raw[i];
    i += 1;
    const line = Buffer.from(raw.subarray(i, i + stride));
    i += stride;

    // PNG 五种行过滤器（规范 9.2）
    switch (filter) {
      case 0:
        break;
      case 1: // Sub
        for (let x = ch; x < stride; x += 1) line[x] = (line[x] + line[x - ch]) & 0xff;
        break;
      case 2: // Up
        for (let x = 0; x < stride; x += 1) line[x] = (line[x] + prev[x]) & 0xff;
        break;
      case 3: // Average
        for (let x = 0; x < stride; x += 1) {
          const a = x >= ch ? line[x - ch] : 0;
          line[x] = (line[x] + ((a + prev[x]) >> 1)) & 0xff;
        }
        break;
      case 4: // Paeth
        for (let x = 0; x < stride; x += 1) {
          const a = x >= ch ? line[x - ch] : 0;
          const b = prev[x];
          const c = x >= ch ? prev[x - ch] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          line[x] = (line[x] + pr) & 0xff;
        }
        break;
      default:
        throw new Error(`未知的行过滤器 ${filter}`);
    }

    // 展开成 RGBA
    for (let x = 0; x < width; x += 1) {
      const s = x * ch;
      const d = (y * width + x) * 4;
      if (ch === 4) {
        out[d] = line[s];
        out[d + 1] = line[s + 1];
        out[d + 2] = line[s + 2];
        out[d + 3] = line[s + 3];
      } else if (ch === 3) {
        out[d] = line[s];
        out[d + 1] = line[s + 1];
        out[d + 2] = line[s + 2];
        out[d + 3] = 255;
      } else if (ch === 1) {
        out[d] = line[s];
        out[d + 1] = line[s];
        out[d + 2] = line[s];
        out[d + 3] = 255;
      } else if (ch === 2) {
        out[d] = line[s];
        out[d + 1] = line[s];
        out[d + 2] = line[s];
        out[d + 3] = line[s + 1];
      }
    }

    prev = line;
  }

  return { width, height, data: out };
}

module.exports = { decodePng };
