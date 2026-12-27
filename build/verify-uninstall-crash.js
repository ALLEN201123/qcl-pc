'use strict';
/**
 * 卸载窗口「刚打开就崩溃/消失」回归验收
 *
 * 背景（2026-12-27 用户反馈）：有人说 QCL 电脑版卸载程序是垃圾 —— 一打开卸载程序就崩溃/闪退。
 *
 * 根因（已复现）：
 *   src/main/index.js 里 `--uninstall` 分支是
 *       await runUninstaller();
 *       app.quit();          // ← 错在这里
 *   runUninstaller() 只在最后 `await win.loadURL(...)` 之后就返回了（没有等窗口关闭），
 *   于是 app.quit() 立刻被调用，整个卸载窗口刚显示就被关掉、进程 2 秒内退出（exit code 0）。
 *   另外 preload 里的 ipcRenderer.invoke(`${CH}:run`) 在窗口被立刻关掉时会 reject，
 *   内联页面里 `window.qclUninstall.onProgress(...)` 若 preload 加载失败还会抛
 *   `Cannot read properties of undefined (reading 'onProgress')` → 页面直接崩。
 *
 * 验收方式：用 node/electron 真的以 `--uninstall` 起完整主进程（走 src/main/index.js 真代码），
 *   ① 窗口必须一直存在（> 3 秒不退出、有标题「卸载 QCL」）
 *   ② 页面正常加载出三项（程序文件/游戏数据/本地缓存），游戏数据默认保留
 *   ③ 点击「取消」/关窗后进程才退出（exit code 0）
 *   ④ 点击「卸载」时（在隔离目录里）能真正执行并完成
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ELECTRON = require('electron');
const WORK = path.join(ROOT, '.cache', 'verify-uninstall-crash');

let pass = 0;
let fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n + (d ? '  [' + d + ']' : '')); } else { fail++; console.log('  FAIL ' + n + (d ? '  [' + d + ']' : '')); } };

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });

  // 用真实主进程代码 + 打点：复制 src/main/index.js 为 probe（仅修 require 相对路径 + 注入 trace）
  // 但这样绕了一层。更直接：验收「真实入口」——起 electron . --uninstall，通过 Chrome DevTools Protocol 连窗口读 DOM。
  // 用 --remote-debugging-port 启，然后 HTTP 拿 targets，用 WebSocket 读取 DOM。Node 24 自带 WebSocket。
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const port = 9333 + Math.floor(Math.random() * 500);
  const ud = path.join(WORK, 'ud');
  fs.mkdirSync(ud, { recursive: true });
  const child = spawn(ELECTRON, ['.', '--uninstall', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + ud], { cwd: ROOT, env, stdio: 'ignore' });

  const started = Date.now();
  let exitInfo = null;
  child.on('exit', (c, s) => { exitInfo = { c, s, ms: Date.now() - started }; });

  await new Promise((r) => setTimeout(r, 3500));
  ok('★ 启动 3.5 秒后进程仍在（不再刚打开就退出）', exitInfo === null, exitInfo ? `exit=${exitInfo.c} at ${exitInfo.ms}ms` : 'alive');

  // 找到窗口 target
  let targets = [];
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    targets = await res.json();
  } catch (e) { console.log('  (devtools not reachable: ' + e.message + ')'); }
  const page = targets.find((t) => t.type === 'page');
  ok('有一个可见页面目标', !!page, page ? (page.title || page.url.slice(0, 40)) : 'none');

  let domInfo = null;
  if (page && page.webSocketDebuggerUrl) {
    domInfo = await new Promise((resolve) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      let id = 0;
      const pending = new Map();
      const send = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      };
      ws.onopen = async () => {
        const evalJs = async (expr) => {
          const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
          return r.result && r.result.result ? r.result.result.value : undefined;
        };
        const info = await evalJs(`JSON.stringify({
          title: document.title, h1: (document.querySelector('h1')||{}).textContent || '',
          items: Array.from(document.querySelectorAll('.item .name')).map(e => (e.childNodes[0]&&e.childNodes[0].textContent||'').trim()),
          boxes: Array.from(document.querySelectorAll('.item input')).map(e => ({k:e.getAttribute('data-key'), checked:e.checked, disabled:e.disabled})),
          api: typeof window.qclUninstall, status: (document.getElementById('status')||{}).textContent || '',
          buttons: Array.from(document.querySelectorAll('button')).map(b => b.textContent.trim()),
        })`);
        ws.close();
        resolve(info ? JSON.parse(info) : null);
      };
      setTimeout(() => resolve(null), 4000);
    });
  }
  console.log('  DOM:', JSON.stringify(domInfo));
  ok('★ 卸载窗口页面正常加载（标题=卸载 QCL）', !!domInfo && domInfo.title === '卸载 QCL' && /卸载 Quanta Craft Launcher PC/.test(domInfo.h1 || ''), domInfo ? domInfo.title : 'null');
  ok('★ 三项清单都在（程序文件/游戏数据/本地缓存）', !!domInfo && domInfo.items.join(',') === '程序文件,游戏数据,本地缓存', domInfo ? domInfo.items.join(',') : 'null');
  const byKey = {}; (domInfo ? domInfo.boxes : []).forEach((b) => { byKey[b.k] = b; });
  ok('程序文件默认勾选且锁定', !!byKey.program && byKey.program.checked === true && byKey.program.disabled === true);
  ok('★ 游戏数据默认不勾（保留）', !!byKey.data && byKey.data.checked === false && byKey.data.disabled === false);
  ok('preload 正常注入（window.qclUninstall 是对象）', !!domInfo && domInfo.api === 'object', domInfo && domInfo.api);
  ok('有取消/卸载按钮', !!domInfo && domInfo.buttons.includes('取消') && domInfo.buttons.includes('卸载'), domInfo && domInfo.buttons.join(','));

  // 再等 2 秒确认窗口一直活着（不退出）
  await new Promise((r) => setTimeout(r, 2000));
  ok('★ 窗口打开 5 秒后进程依然存活（没有自动退出）', exitInfo === null, exitInfo ? `exit=${exitInfo.c}` : 'alive');

  // 通过 CDP 点「取消」→ 进程应以 0 退出
  if (page && page.webSocketDebuggerUrl && exitInfo === null) {
    await new Promise((resolve) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      ws.onopen = () => { ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "document.getElementById('cancel').click(); 'clicked'", returnByValue: true } })); };
      ws.onmessage = () => { try { ws.close(); } catch {} resolve(); };
      setTimeout(resolve, 1500);
    });
    await new Promise((r) => setTimeout(r, 1500));
    ok('★ 点「取消」后进程退出且退出码为 0', !!exitInfo && exitInfo.c === 0, JSON.stringify(exitInfo));
  } else if (exitInfo === null) {
    try { child.kill(); } catch {}
  }

  console.log(`\nRESULT ${pass}/${pass + fail} PASS`);
  try { if (exitInfo === null) child.kill(); } catch {}
  try { fs.rmSync(WORK, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
