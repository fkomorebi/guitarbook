// 浏览器端验证：真实 Chrome / Edge + 真实 AudioWorklet。
// 用法：
//   node tool/check_web_effects_dsp.mjs                                  # Linux 默认 /usr/bin/google-chrome
//   node tool/check_web_effects_dsp.mjs --browser "<浏览器可执行文件>"     # 命令行指定（Windows 用 Edge）
//   DSP_CHECK_BROWSER="<浏览器可执行文件>" node tool/check_web_effects_dsp.mjs
// 作用：起一个静态服务器托管仓库根目录，用 headless 浏览器打开
//       tool/web_effects_dsp_check.html，轮询页面里的断言结果并打印。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 8765;
const DEVTOOLS_PORT = 9222;
/** Linux 默认浏览器（保持原有 CI 用法不变）。 */
const DEFAULT_BROWSER = '/usr/bin/google-chrome';

/**
 * 解析浏览器可执行文件路径：命令行参数优先，其次环境变量，最后 Linux 默认值。
 * 命令行：--browser <路径> / --browser=<路径>（--chrome、--chrome-path 同义）
 * 环境变量：DSP_CHECK_BROWSER > CHROME_PATH > BROWSER_PATH > BROWSER
 * @returns {{browser: string, source: string}}
 */
function resolveBrowser (argv, env) {
  const strip = value => value.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  for (let i = 0; i < argv.length; i++) {
    const matched = /^--(?:browser|chrome|chrome-path|chromium)(?:=(.*))?$/.exec(argv[i]);
    if (!matched) continue;
    const value = matched[1] !== undefined ? matched[1] : argv[++i];
    if (!value) throw new Error(`${argv[i]} 缺少浏览器可执行文件路径`);
    return { browser: strip(value), source: '命令行参数' };
  }
  for (const key of ['DSP_CHECK_BROWSER', 'CHROME_PATH', 'BROWSER_PATH', 'BROWSER']) {
    const value = env[key];
    if (value && value.trim()) return { browser: strip(value), source: `环境变量 ${key}` };
  }
  return { browser: DEFAULT_BROWSER, source: '默认值' };
}

function printUsage () {
  console.log([
    '用法：node tool/check_web_effects_dsp.mjs [--browser <浏览器可执行文件>]',
    '',
    '  --browser <路径>   指定 headless 浏览器（Chrome / Edge / Chromium）',
    '  --help             显示本说明',
    '',
    '环境变量（命令行优先）：DSP_CHECK_BROWSER > CHROME_PATH > BROWSER_PATH > BROWSER',
    `默认值（Linux）：${DEFAULT_BROWSER}`,
    'Windows 示例：node tool/check_web_effects_dsp.mjs --browser "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"'
  ].join('\n'));
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  printUsage();
  process.exit(0);
}

const { browser: BROWSER, source: BROWSER_SOURCE } = resolveBrowser(process.argv.slice(2), process.env);
if (!fs.existsSync(BROWSER)) {
  console.error(`浏览器可执行文件不存在（来源：${BROWSER_SOURCE}）：${BROWSER}`);
  console.error('可用 --browser "<路径>" 或 DSP_CHECK_BROWSER="<路径>" 指定其它浏览器。');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'guitarbook-chrome-dsp-'));
const chrome = spawn(BROWSER, [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${DEVTOOLS_PORT}`,
  `--user-data-dir=${profile}`,
  '--autoplay-policy=no-user-gesture-required',
  'about:blank'
], { stdio: 'ignore' });
/** 浏览器进程启动失败（路径不存在 / 权限不足）时的错误信息。 */
let spawnError = null;
chrome.on('error', error => { spawnError = error; });

function cleanup () {
  try { server.close(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try {
    if (process.platform === 'win32' && chrome.pid) {
      // Windows 上 Edge / Chrome 会再拉起子进程，用 taskkill /T 收掉整棵进程树。
      spawn('taskkill', ['/F', '/T', '/PID', String(chrome.pid)], { stdio: 'ignore' });
    }
    chrome.kill('SIGKILL');
  } catch {}
}
process.on('exit', cleanup);

async function waitDevtools () {
  for (let i = 0; i < 100; i++) {
    if (spawnError) throw new Error(`浏览器启动失败（${BROWSER_SOURCE}：${BROWSER}）：${spawnError.message}`);
    try {
      const res = await fetch(`http://127.0.0.1:${DEVTOOLS_PORT}/json/version`);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`浏览器 DevTools 未就绪（${BROWSER_SOURCE}：${BROWSER}）`);
}

let exitCode = 1;
try {
  console.log(`使用浏览器：${BROWSER}（来源：${BROWSER_SOURCE}）`);
  await waitDevtools();
  const target = await (await fetch(`http://127.0.0.1:${DEVTOOLS_PORT}/json/new?${encodeURIComponent(`http://127.0.0.1:${PORT}/tool/web_effects_dsp_check.html`)}`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  const send = (method, params) => new Promise(resolve => {
    const myId = ++id;
    pending.set(myId, resolve);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });

  const expression = `new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const el = document.getElementById('results');
      const txt = el ? el.textContent : '';
      if (txt && /passed$/.test(txt.trim())) { clearInterval(timer); resolve(txt); }
      else if (Date.now() - started > 60000) { clearInterval(timer); resolve('TIMEOUT\\n' + txt); }
    }, 200);
  })`;
  // 页面刚打开时执行上下文可能还在导航中（/json/new 打开 URL 会先建空白页再导航，
  // 旧上下文随之销毁），这种一次性错误重试即可，避免被误判成失败。
  const evaluateWithRetry = async (attempts = 10) => {
    for (let i = 0; i < attempts; i++) {
      const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      const errorText = out.error ? (out.error.message || '') : '';
      if (!/Execution context was destroyed|Cannot find context/i.test(errorText)) return out;
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('页面执行上下文始终不可用（可能仍在导航或已被关闭）');
  };
  const out = await evaluateWithRetry();
  const text = out.result && out.result.result ? out.result.result.value : JSON.stringify(out);
  console.log(text);
  exitCode = /FAIL/.test(text) || /TIMEOUT/.test(text) ? 1 : 0;
  ws.close();
} catch (e) {
  console.error('浏览器验证失败：', e && e.message);
} finally {
  cleanup();
}
process.exit(exitCode);
