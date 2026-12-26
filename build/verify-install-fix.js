'use strict';
/**
 * 安装失败修复验收（「原版 b1.7.3 已装好，但 ModLoader 安装失败：ZIP 条目 g.class 的本地头损坏」）
 *
 * ## 这个 bug 是什么
 * 用户 2026-12-26 在 QCL 1.1.3 上装 b1.7.3 + ModLoader，jar 下载到本地后其 49152 字节被
 * 按 4096 字节块轮转（sha1 不再是官方的 43db9b49…），流程却把坏 jar 当成「已就绪」，
 * 中文补丁先失败（被 try/catch 吞掉只记一条警告），ModLoader 再失败。
 * 直接原因：downloader 只校验了「下载流」里累加的 sha1，没有校验落盘后的文件；
 * 而后续读取 ZIP 时也没检查 CRC/条目是否可读。
 *
 * ## 本脚本验的几件事
 * ① zip.readEntry 现在校验 CRC32：坏 jar 报「数据已损坏」；所有正常 jar 通过。
 * ② zip.verify 整包自检：坏 jar 返回 ok=false，正常 b1.7.3 / 26.3 通过。
 * ③ downloader.isUpToDate：损坏的 jar（即使大小一样）判为不可用 → 会重新下载。
 * ④ downloader 下载后按「落盘文件」重读 sha1 + 可选 ZIP 校验；模拟服务器第一次给坏字节、第二次给好字节 → 重试后拿到好文件；
 *    服务器一直给坏字节 → 报错、不留目标文件。
 * ⑤ 完整安装流程（隔离临时 home）：从坏 jar 的实例出发 → 自动重下、重新注入中文补丁 + ModLoader（15 个 class）；
 *    正常二次安装不再丢中文补丁（旧的 .cnpack_lang/.modloader 标记会随新下载的 jar 清理）。
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const httpNode = require('node:http');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'src', 'main', 'core');
const zip = require(path.join(CORE, 'zip.js'));
const downloader = require(path.join(CORE, 'downloader.js'));
const zipwriter = require(path.join(CORE, 'zipwriter.js'));
const install = require(path.join(CORE, 'install.js'));
const instances = require(path.join(CORE, 'instances.js'));
const { execFileSync } = require('node:child_process');
// 本机 Node 的 fetch 访问 GitHub 偶尔 TLS 失败（Steam++ 代理 / 证书），而系统 curl 稳定。
// 验收脚本用 curl 取「官方客户端 jar」和「ModLoader Fix 包」两份文件，再交给真实安装流程；
// 这不是绕过安装逻辑——install()/modloader/chinesepack/zipwriter 仍以本地文件方式走完整流程。
function fetchViaCurl(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync('C:\\Windows\\System32\\curl.exe', ['--ssl-no-revoke', '-sS', '-L', '--max-time', '120', '-o', dest, url], { stdio: 'ignore' });
  if (!fs.existsSync(dest) || fs.statSync(dest).size < 1000) throw new Error('curl 下载失败：' + url);
  return fs.readFileSync(dest);
}
const ML_FIX_URL = 'https://github.com/coffeenotfound/ModloaderFix-b1.7.3/releases/download/v1.0.0/ModLoader.Fix.b1.7.3-1.0.0.jar';
const httpMod = require(path.join(CORE, 'http.js'));
{
  const mlCache = path.join(ROOT, 'build', '_mlfix.jar');
  if (!fs.existsSync(mlCache)) fetchViaCurl(ML_FIX_URL, mlCache);
  const mlFixBuf = fs.readFileSync(mlCache);
  const realOpenStream = httpMod.openStream;
  httpMod.openStream = async function patchedOpenStream(url, opts) {
    if (/ModloaderFix|ModLoader\.Fix/i.test(String(url))) {
      return new Response(mlFixBuf, { status: 200, headers: { 'content-length': String(mlFixBuf.length), 'content-type': 'application/zip' } });
    }
    return realOpenStream.call(this, url, opts);
  };
}
const mixroot = path.join(ROOT, 'build', '.verify-install-fix');

const B173_SHA1 = '43db9b498cb67058d2e12d394e6507722e71bb45';
const B173_SIZE = 1465375;

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`); }
}
function sha1(buf) { return crypto.createHash('sha1').update(buf).digest('hex'); }

/** 拿一份官方 b1.7.3 jar（优先用工作区缓存的 _official_b173.jar，否则现场下载） */
async function getOfficialJar() {
  const cached = path.join(ROOT, 'build', '_official_b173.jar');
  if (fs.existsSync(cached) && sha1(fs.readFileSync(cached)) === B173_SHA1) return fs.readFileSync(cached);
  fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
    const r = await downloader.downloadAll([{
    url: 'https://launcher.mojang.com/v1/objects/43db9b498cb67058d2e12d394e6507722e71bb45/client.jar',
    dest: cached, sha1: B173_SHA1, size: B173_SIZE, name: 'official-b173.jar',
  }], { threads: 1, source: 'official', timeoutMs: 120000 }).catch(() => ({ failed: [{ error: 'fetch 不可用' }] }));
  if (r.failed.length) fetchViaCurl('https://launcher.mojang.com/v1/objects/43db9b498cb67058d2e12d394e6507722e71bb45/client.jar', cached);
  if (sha1(fs.readFileSync(cached)) !== B173_SHA1) throw new Error('官方 b1.7.3 jar 校验不符');
  return fs.readFileSync(cached);
}

/** 复刻用户坏 jar 的损坏形态：第 245177 字节起 49152 字节按 4096 字节块轮转 4 格（块位移 16384） */
function corruptLikeUser(good) {
  const bad = Buffer.from(good);
  const first = 245177, len = 49152, blk = 4096, rot = 4;
  const n = len / blk;
  for (let b = 0; b < n; b += 1) {
    const srcBlock = (b + rot) % n;
    good.copy(bad, first + b * blk, first + srcBlock * blk, first + (srcBlock + 1) * blk);
  }
  return bad;
}

(async () => {
  fs.rmSync(mixroot, { recursive: true, force: true });
  fs.mkdirSync(mixroot, { recursive: true });
  const good = await getOfficialJar();
  const bad = corruptLikeUser(good);

  /* ---------- ① ZIP 层校验 ---------- */
  console.log('== ① zip.readEntry / zip.verify ==');
  const goodPath = path.join(mixroot, 'good.jar');
  const badPath = path.join(mixroot, 'bad.jar');
  fs.writeFileSync(goodPath, good);
  fs.writeFileSync(badPath, bad);
  const gv = zip.verify(goodPath);
  ok('正常 b1.7.3 jar：zip.verify 通过（834 条）', gv.ok === true && gv.entries === 834, `entries=${gv.entries}`);
  const bv = zip.verify(badPath);
  ok('损坏 jar：zip.verify 返回失败', bv.ok === false, bv.error && bv.error.message);
  let badErr = null;
  try { const h = zip.open(badPath); for (const e of h.entries) { if (!e.isDirectory) h.readEntry(e); } } catch (e) { badErr = e; }
  ok('损坏 jar：逐条读取抛错（带出条目名/原因）', !!badErr && /CRC32|本地头损坏|解压失败/.test(badErr.message), badErr && badErr.message);
  ok('坏的 jar 大小仍与官方相同（1,465,375）——只看大小抓不到', bad.length === good.length);
  ok('坏的 jar sha1 不再是官方值（sha1 重算能抓到）', sha1(bad) !== B173_SHA1, sha1(bad).slice(0, 12));

  /* ---------- ② 下载器：跳过判据 ---------- */
  console.log('== ② downloader.isUpToDate：损坏的已有 jar 必须判不可用 ==');
  const taskBad = { dest: badPath, sha1: B173_SHA1, size: B173_SIZE, verify: 'zip' };
  ok('带 sha1 的损坏 jar → 不可用（会重新下载）', (await downloader.isUpToDate(taskBad)) === false);
  ok('不带 sha1 但损坏的 jar → verify:zip 仍判不可用（归档源任务）', (await downloader.isUpToDate({ dest: badPath, size: B173_SIZE, verify: 'zip' })) === false);
  ok('不带 sha1、不带 verify → 旧行为：只看大小 → true（库文件等小文件跳过 CRC）', (await downloader.isUpToDate({ dest: badPath, size: B173_SIZE })) === true);
  ok('正常 jar → 可跳过', (await downloader.isUpToDate({ dest: goodPath, sha1: B173_SHA1, size: B173_SIZE, verify: 'zip' })) === true);
  fs.rmSync(goodPath, { force: true });
  fs.rmSync(badPath, { force: true });

  /* ---------- ③ 下载器：流里 hash 是对的，但落盘被改坏 → 必须失败 ---------- */
  console.log('== ③ downloader：校验以落盘文件为准（磁盘上的损坏必须被发现） ==');
  // 用一个本地 HTTP 服务给「好字节」，但在下载完成前无法注入磁盘损坏；改为测「服务器给坏字节」与「首次坏、重试好」
  const srv = httpNode.createServer((req, res) => {
    const wantGood = req.url.includes('/good') || global.__serveGood;
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': good.length });
    res.end(wantGood ? good : bad);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const destGood = path.join(mixroot, 'dl-good.jar');
  const r1 = await downloader.downloadAll([{ url: `http://127.0.0.1:${port}/good`, dest: destGood, sha1: B173_SHA1, size: B173_SIZE, verify: 'zip', name: 'good' }], { threads: 1, source: 'official', timeoutMs: 15000, attempts: 2 });
  ok('好文件下载成功（sha1 落盘重读 + zip 自检通过）', r1.failed.length === 0 && fs.existsSync(destGood) && sha1(fs.readFileSync(destGood)) === B173_SHA1);

  const destBad = path.join(mixroot, 'dl-bad.jar');
  const r2 = await downloader.downloadAll([{ url: `http://127.0.0.1:${port}/bad`, dest: destBad, sha1: B173_SHA1, size: B173_SIZE, verify: 'zip', name: 'bad' }], { threads: 1, source: 'official', timeoutMs: 15000, attempts: 2 });
  ok('服务器给坏 bytes：sha1 校验失败、重试后仍失败并报错', r2.failed.length === 1 && /校验失败|sha1 不符|完整性校验失败/.test(r2.failed[0].error), r2.failed[0] && r2.failed[0].error);
  ok('失败后没有留下目标文件', !fs.existsSync(destBad));

  // 首次给坏、重试给好 → 最终得到好文件
  let hits = 0;
  const srv2 = httpNode.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': good.length });
    res.end(hits === 1 ? bad : good);
  });
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
  const destRetry = path.join(mixroot, 'dl-retry.jar');
  const r3 = await downloader.downloadAll([{ url: `http://127.0.0.1:${srv2.address().port}/c.jar`, dest: destRetry, sha1: B173_SHA1, size: B173_SIZE, verify: 'zip', name: 'retry' }], { threads: 1, source: 'official', timeoutMs: 15000, attempts: 3 });
  ok('第一次给坏字节、第二次给好字节 → 自动重试后成功', r3.failed.length === 0 && hits === 2 && fs.existsSync(destRetry) && sha1(fs.readFileSync(destRetry)) === B173_SHA1, `hits=${hits}`);
  srv.close(); srv2.close();

  /* ---------- ④ zipwriter 错误码 ---------- */
  console.log('== ④ zipwriter.readZip 在坏 jar 上抛带 code 的错误 ==');
  fs.writeFileSync(badPath, bad);
  let zwErr = null;
  try { zipwriter.readZip(badPath); } catch (e) { zwErr = e; }
  ok('readZip(坏 jar) 抛错且带 entryName', !!zwErr && /g.class|fz.class/.test(String(zwErr.entryName)), zwErr && zwErr.message);
  fs.rmSync(badPath, { force: true });

  /* ---------- ⑤ 完整安装流程（真实网络，隔离 home） ---------- */
  console.log('== ⑤ 完整安装：从损坏的旧实例出发 → 自动修复 ==');
  const home5 = path.join(mixroot, 'home5');
  fs.mkdirSync(path.join(home5, 'instances'), { recursive: true });
  // 在隔离 home 复刻用户现场：损坏 jar + 同名 .orig + 版本 JSON（sha1 正确）
  const vdir = path.join(home5, 'instances', 'broken-ml', '.minecraft', 'versions', 'b1.7.3');
  fs.mkdirSync(vdir, { recursive: true });
  fs.writeFileSync(path.join(vdir, 'b1.7.3.jar'), bad);
  fs.writeFileSync(path.join(vdir, 'b1.7.3.jar.orig'), bad);
  const srcJson = fs.readFileSync('C:\\Users\\123\\Documents\\QCL\\instances\\my458hzw-6a8f1752\\.minecraft\\versions\\b1.7.3\\b1.7.3.json');
  fs.writeFileSync(path.join(vdir, 'b1.7.3.json'), srcJson);
  fs.writeFileSync(path.join(home5, 'instances', 'broken-ml', 'instance.json'), JSON.stringify({
    id: 'broken-ml', name: 'b1.7.3 ModLoader', mcVersion: 'b1.7.3', installedVersion: 'b1.7.3',
    loader: { type: 'modloader', version: '' }, notCheckGameFiles: false, isolation: 'isolated',
  }, null, 2));
  /** 完整安装可能受 GitHub 偶发网络抖动影响，失败（下载失败）时重试整次安装，最多 5 次 */
  async function installWithRetry(args) {
    let lastErr = null;
    for (let i = 0; i < 5; i += 1) {
      try {
        return await install.install(args);
      } catch (e) {
        lastErr = e;
        if (!/下载失败|fetch failed|超时/.test(String(e && e.message))) throw e;
        console.log('    (网络抖动，重试安装 ' + (i + 1) + '/5：' + String(e.message).slice(0, 60) + ')');
      }
    }
    throw lastErr;
  }
  const rInst = await installWithRetry({
    home: home5, instanceId: 'broken-ml', mcVersion: 'b1.7.3', loader: { type: 'modloader', version: '' },
    source: 'official', threads: 4, timeoutMs: 60000, onLog: () => {},
  });
  const jar5 = path.join(vdir, 'b1.7.3.jar');
  const l5 = zip.list(jar5);
  ok('从损坏 jar 出发的完整安装成功', rInst.loader === 'modloader' && rInst.modloaderInjected === 15, `loader=${rInst.loader} injected=${rInst.modloaderInjected}`);
  ok('jar 被重新下载成官方原版并重新注入（15 个 ModLoader class 在、中文 234 项在、无坏条目）',
    l5.includes('BaseMod.class') && l5.includes('font/glyph_00.png') && l5.includes('lang/zh_CN.lang') && zip.verify(jar5).ok,
    `entries=${l5.length}`);
  ok('中文补丁标记已写回、.modloader 标记在', fs.existsSync(path.join(vdir, '.cnpack_lang')) && fs.existsSync(path.join(vdir, '.modloader')));
  ok('坏 jar 不再是坏状态（sha1 已不是 83a24d…）', sha1(fs.readFileSync(jar5)) !== '83a24d1b95e930baf30a9e9da533ebc55c041514');

  /* ---------- ⑥ 正常实例二次安装：中文补丁必须保留 ---------- */
  console.log('== ⑥ 正常实例二次安装（重复点安装）→ 中文补丁不能丢 ==');
  const rAgain = await installWithRetry({
    home: home5, instanceId: 'broken-ml', mcVersion: 'b1.7.3', loader: { type: 'modloader', version: '' },
    source: 'official', threads: 4, timeoutMs: 60000, onLog: () => {},
  });
  const l6 = zip.list(jar5);
  ok('二次安装成功', rAgain.modloaderInjected === 15, `injected=${rAgain.modloaderInjected}`);
  ok('二次安装后中文点阵/语言文件仍在（旧的「已是最新」误跳过已修）', l6.filter((n) => /^font\/glyph_.*\.png$/i.test(n)).length === 222 && l6.includes('lang/zh_CN.lang') && l6.includes('BaseMod.class'), `entries=${l6.length}`);
  ok('二次安装后 jar 完整可读', zip.verify(jar5).ok === true, `entries=${zip.verify(jar5).entries}`);
  ok('二次安装条目与一次安装完全一致（1066）', l6.length === 1066 && l5.length === 1066);

  console.log(`\nRESULT ${pass}/${pass + fail} PASS`);
  if (process.argv[2] !== '--keep') { try { fs.rmSync(mixroot, { recursive: true, force: true }); } catch {} }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
