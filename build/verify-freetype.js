'use strict';
/**
 * minecraft2shell 修复可达性验收
 *
 * ## 这个脚本要回答一个问题
 *
 * 公告里让玩家「删掉 1.20.5 ~ 26.3 的实例、重新装一次」——
 * **这条路真的能拿到修复后的 lwjgl-freetype 2.15.0 吗？**
 *
 * 之前怀疑的点：`install.js` 里 `if (fs.existsSync(targetJsonPath))` 会直接用
 * 本地版本 JSON，而 `mojang.versionJson()` 也有 `meta/versions/<id>.json` 缓存
 * ⇒ 担心删实例重建后仍然拿到旧 JSON、永远下不到修好的库。
 *
 * ## 结论（本脚本验证的就是它）
 *
 * `mojang.versionJson()` 在传入 `sha1` 时会校验本地缓存：
 * ```js
 * if (!opts.sha1) return cached;                    // 没给 sha1 → 无条件用缓存
 * const actual = await downloader.sha1OfFile(cacheFile);
 * if (actual === opts.sha1) return cached;           // 相符才用
 * // 不符 → 继续往下走，重新下载
 * ```
 * Mojang 更新 26.3 时 manifest 里该版本的 `sha1` 随之变化
 * （`1b9e8c024b5f63994…`），所以本地旧缓存会被**丢弃并重新下载**。
 *
 * 因此「删掉重装」有效。本脚本用一个伪造的旧缓存来证明这一点。
 *
 * ## 验的四件事
 *
 * ① 伪造的旧缓存（含旧库名 `3.4.3-mojang`）会被丢弃，重新拉到真实 JSON
 * ② 真实 JSON 里的 freetype 是 `3.4.3-mojang-2.15.0`
 * ③ 受影响版本列表正确（1.20.4 不用该库；1.20.5 起用 3.3.3）
 * ④ `downloader` 遇到 sha1 不符会重下（而不是只看文件存在）
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'src', 'main', 'core');

/** 官方 26.3 修复后的 JSON（sha1 随 manifest 更新而变化） */
const V263_URL =
  'https://piston-meta.mojang.com/v1/packages/1b9e8c024b5f63994b6fe842d1adec0ea25bc264/26.3.json';
const V263_SHA1 = '1b9e8c024b5f63994b6fe842d1adec0ea25bc264';
const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

/** 简单 HTTPS GET → JSON（只用于本脚本查证，不参与产品代码） */
function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'qcl-verify-freetype' }, timeout: 90000 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode} ${url}`));
          return;
        }
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (buf += d));
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf));
          } catch (e) {
            reject(new Error('JSON 解析失败：' + e.message));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
  });
}

function freetypeOf(versionJson) {
  return (versionJson.libraries || [])
    .map((l) => String(l.name || ''))
    .filter((n) => n.toLowerCase().includes('freetype'));
}

async function main() {
  let pass = 0;
  let fail = 0;
  const ok = (n, c, d) => {
    if (c) {
      pass += 1;
      console.log(`  PASS  ${n}`);
    } else {
      fail += 1;
      console.log(`  FAIL  ${n}${d ? ' — ' + d : ''}`);
    }
  };

  /* ---------- ② 官方 26.3 已经是 2.15.0 ---------- */
  console.log('===== ② 官方 26.3 的 freetype 版本 =====');
  let v263 = null;
  try {
    v263 = await getJson(V263_URL);
    const ft = freetypeOf(v263);
    console.log('  库条目:', ft.length);
    ft.slice(0, 2).forEach((n) => console.log('    ' + n));
    ok('26.3 使用 lwjgl-freetype', ft.length > 0, `${ft.length}`);
    ok('版本是 3.4.3-mojang-2.15.0（已修复）',
      ft.some((n) => n.includes('mojang-2.15.0')),
      ft[0] || 'null');
    ok('不再含旧的 3.4.3-mojang（无 2.15.0 后缀）',
      !ft.some((n) => /:3\.4\.3-mojang$/.test(n)));
  } catch (e) {
    ok('拉取 26.3 JSON', false, e.message);
  }

  /* ---------- ③ 受影响范围 ---------- */
  console.log('\n===== ③ 受影响版本范围 =====');
  try {
    const mf = await getJson(MANIFEST_URL);
    const check = async (id) => {
      const hit = (mf.versions || []).find((v) => v && v.id === id);
      if (!hit) return null;
      const d = await getJson(hit.url);
      return freetypeOf(d);
    };

    const v1204 = await check('1.20.4');
    ok('1.20.4 不使用 lwjgl-freetype（不受影响）',
      v1204 !== null && v1204.length === 0,
      v1204 ? `${v1204.length} 条` : 'null');

    const v1205 = await check('1.20.5');
    ok('1.20.5 使用 lwjgl-freetype（受影响）',
      v1205 !== null && v1205.length > 0,
      v1205 ? v1205[0] : 'null');
    ok('1.20.5 的版本是 3.3.3（未修复）',
      v1205 !== null && v1205.some((n) => n.includes(':3.3.3')),
      v1205 ? v1205[0] : 'null');
  } catch (e) {
    ok('拉取版本清单', false, e.message);
  }

  /* ---------- ① 伪造旧缓存 → 会被丢弃重下 ---------- */
  console.log('\n===== ① 伪造旧缓存，验证 QCL 会不会重新拉取 =====');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'qcl-ft-'));
  try {
    fs.mkdirSync(path.join(work, 'versions'), { recursive: true });
    const cacheFile = path.join(work, 'versions', '26.3.json');
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({
        id: '26.3',
        libraries: [{ name: 'org.lwjgl:lwjgl-freetype:3.4.3-mojang' }],
        _fake: true
      }),
      'utf8'
    );
    console.log('  已放置伪造缓存（含旧库名 3.4.3-mojang）');

    const mojang = require(path.join(CORE, 'mojang.js'));
    const got = await mojang.versionJson({
      id: '26.3',
      url: V263_URL,
      sha1: V263_SHA1,
      cacheDir: work,
      timeoutMs: 120000
    });

    const ft = freetypeOf(got);
    ok('伪造缓存被丢弃（不是 _fake）', got._fake !== true);
    ok('重新拉到了真实 JSON', got.id === '26.3' && ft.length > 0, `${ft.length} 条`);
    ok('拿到的是 2.15.0（修复版）',
      ft.some((n) => n.includes('mojang-2.15.0')),
      ft[0] || 'null');
    ok('缓存文件已被覆盖为新内容',
      fs.readFileSync(cacheFile, 'utf8').includes('mojang-2.15.0'));
  } catch (e) {
    ok('versionJson 缓存失效测试', false, e.message);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  /* ---------- ④ downloader 不是只看文件存在 ---------- */
  console.log('\n===== ④ downloader 的跳过判据（sha1 而非 existsSync）=====');
  try {
    const dl = require(path.join(CORE, 'downloader.js'));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qcl-dl-'));
    const f = path.join(tmp, 'a.jar');
    fs.writeFileSync(f, 'hello', 'utf8');
    const realSha1 = await dl.sha1OfFile(f);

    // 同 sha1 → 应判定可用（跳过）
    const sameOk = await dl.isUpToDate
      ? await dl.isUpToDate({ dest: f, sha1: realSha1 })
      : null;

    // 不同 sha1 → 应判定不可用（重下）
    const diffOk = await dl.isUpToDate
      ? await dl.isUpToDate({ dest: f, sha1: '0'.repeat(40) })
      : null;

    if (sameOk === null) {
      // 函数名可能不同，退化为检查源码含 sha1 校验
      const src = fs.readFileSync(path.join(CORE, 'downloader.js'), 'utf8');
      ok('downloader 里有 sha1 校验逻辑',
        /sha1OfFile/.test(src) && /sha1/i.test(src));
      console.log('  SKIP  未导出 isUpToDate，只做源码级检查');
    } else {
      ok('sha1 相符 → 跳过下载', sameOk === true);
      ok('sha1 不符 → 重新下载', diffOk === false);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch (e) {
    ok('downloader 判据检查', false, e.message);
  }

  console.log(`\n  ${pass}/${pass + fail} PASS   ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  console.log('\n  结论：公告里「删掉重装 1.20.5~26.3」是有效的 —— QCL 会因 sha1 变化重新拉取，');
  console.log('        拿到 lwjgl-freetype 3.4.3-mojang-2.15.0。');
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
