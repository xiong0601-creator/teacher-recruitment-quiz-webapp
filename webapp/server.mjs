// 零依赖本地服务：静态网页 + OpenAI 兼容接口代理（解决浏览器 CORS）。
// 默认监听所有网卡，手机同一 Wi-Fi 可访问；API Key 只随请求经过内存，不写入磁盘、不打印日志。
import http from 'node:http';
import os from 'node:os';
import { readFile, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const PORT = Number(process.env.PORT || 8787);
// 默认监听所有网卡，手机连同一 Wi-Fi 就能访问；只想本机用可设 HOST=127.0.0.1。
const HOST = process.env.HOST || '0.0.0.0';

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        out.push({ name, address: info.address });
      }
    }
  }
  return out;
}
const MAX_BODY = 2 * 1024 * 1024;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(HERE, 'data');
const PROGRESS_FILE = path.join(DATA_DIR, 'progress.json');
const MAX_PROGRESS = 2 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const COMPRESSIBLE = /^(text\/|application\/(javascript|json|xml)|image\/svg)/i;
const compressedCache = new Map();

function compressedBody(filePath, info, data, acceptEncoding) {
  if (data.length < 1024) return null;
  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  if (!COMPRESSIBLE.test(type)) return null;
  const accepts = String(acceptEncoding || '').toLowerCase();
  const encoding = accepts.includes('br') ? 'br' : accepts.includes('gzip') ? 'gzip' : '';
  if (!encoding) return null;
  const key = `${filePath}:${info.size}:${Math.floor(info.mtimeMs)}:${encoding}`;
  if (compressedCache.has(key)) return { encoding, buffer: compressedCache.get(key) };
  const buffer = encoding === 'br'
    ? brotliCompressSync(data, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
    : gzipSync(data, { level: 6 });
  // 文件更新后旧条目会在下次请求被新 key 替代；限制条数，避免长期运行时无限增长。
  if (compressedCache.size > 20) compressedCache.clear();
  compressedCache.set(key, buffer);
  return { encoding, buffer };
}

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(new Error('JSON 格式错误'));
      }
    });
    req.on('error', reject);
  });
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function readProgress() {
  try {
    const raw = await readFile(PROGRESS_FILE, 'utf8');
    const data = JSON.parse(raw);
    return isPlainObject(data) ? data : null;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

let progressWrite = Promise.resolve();
function saveProgress(data) {
  const text = JSON.stringify(data);
  if (Buffer.byteLength(text) > MAX_PROGRESS) {
    return Promise.reject(new Error('进度数据超过 2MB，请先清理 AI 追问记录'));
  }
  progressWrite = progressWrite.catch(() => {}).then(async () => {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = PROGRESS_FILE + '.tmp';
    await writeFile(tmp, text, 'utf8');
    await rename(tmp, PROGRESS_FILE);
  });
  return progressWrite;
}

function normalizeBase(input) {
  let url = String(input || '').trim().replace(/\/+$/, '');
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  url = url.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
  return url.replace(/\/+$/, '');
}

function candidateBases(input) {
  const base = normalizeBase(input);
  if (!base) return [];
  const list = [base];
  if (!/\/v1$/i.test(base)) list.push(base + '/v1');
  return [...new Set(list)];
}

function errorText(err) {
  if (!err) return '网络请求失败';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return '请求超时，检查网络或代理';
  const code = err.cause && err.cause.code;
  if (code === 'ENOTFOUND') return '域名解析失败，检查地址拼写';
  if (code === 'ECONNREFUSED') return '端口没有服务监听，本地服务可能没启动';
  if (code === 'CERT_HAS_EXPIRED') return 'HTTPS 证书已过期';
  return (err.cause && err.cause.message) || err.message || '网络请求失败';
}

async function fetchJson(url, options, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    let data = null;
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      data = { raw: text.slice(0, 500) };
    }
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

function detailOf(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (data.error) {
    if (typeof data.error === 'string') return data.error;
    return data.error.message || data.error.code || JSON.stringify(data.error);
  }
  if (data.message) return data.message;
  if (data.raw) return data.raw;
  return JSON.stringify(data).slice(0, 300);
}

function readContent(data) {
  if (!data) return '';
  const choice = data.choices && data.choices[0];
  if (choice) {
    if (choice.message) return choice.message.content || choice.message.reasoning_content || '';
    if (choice.text) return choice.text;
  }
  return data.output_text || '';
}

function readModels(data) {
  const out = [];
  const push = (item) => {
    if (!item) return;
    if (typeof item === 'string') out.push(item);
    else if (item.id) out.push(String(item.id));
    else if (item.model) out.push(String(item.model));
  };
  const raw = Array.isArray(data && data.data) ? data.data
    : Array.isArray(data && data.models) ? data.models
      : [];
  raw.forEach(push);
  if (data && data.data && Array.isArray(data.data.models)) data.data.models.forEach(push);
  return [...new Set(out)].sort();
}

async function probe(body) {
  const baseUrl = normalizeBase(body.baseUrl);
  const key = String(body.key || '').trim();
  const model = String(body.model || '').trim();
  if (!baseUrl || !key || !model) {
    return { ok: false, message: '地址、Key、模型都要填', steps: [] };
  }
  const candidates = candidateBases(baseUrl);
  const steps = [];
  const started = Date.now();

  const chatProbe = async (base, models) => {
    steps.push({ name: '模型列表', ok: true, detail: models.length ? `找到 ${models.length} 个模型` : '接口可用（未返回模型列表）' });
    try {
      const res = await fetchJson(base + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
          temperature: 0
        })
      }, 30000);
      if (res.ok) {
        steps.push({ name: '对话能力', ok: true, detail: readContent(res.data) ? '模型已返回内容' : '接口可用' });
        return { ok: true, base, models, latency: Date.now() - started, message: '连接成功', steps };
      }
      const msg = res.status === 401 || res.status === 403
        ? '密钥无效或没有权限（HTTP ' + res.status + '）：' + detailOf(res.data)
        : res.status === 404
          ? '接口地址或模型名不对（HTTP 404）：' + detailOf(res.data)
          : res.status === 429
            ? '触发限流（HTTP 429），稍后再试'
            : '请求失败（HTTP ' + res.status + '）：' + detailOf(res.data);
      steps.push({ name: '对话能力', ok: false, detail: msg });
      return { ok: false, base, models, latency: Date.now() - started, message: msg, steps };
    } catch (e) {
      const msg = errorText(e);
      steps.push({ name: '对话能力', ok: false, detail: msg });
      return { ok: false, base, models, latency: Date.now() - started, message: msg, steps };
    }
  };

  const tryAt = async (index) => {
    if (index >= candidates.length) {
      return { ok: false, message: '接口地址不对：常见是少了 /v1，或域名写错', steps };
    }
    const base = candidates[index];
    steps.push({ name: '地址', ok: true, detail: base });
    let res;
    try {
      res = await fetchJson(base + '/models', {
        headers: { Authorization: 'Bearer ' + key }
      }, 15000);
    } catch (e) {
      const msg = errorText(e);
      steps.push({ name: '模型列表', ok: false, detail: msg });
      return { ok: false, message: msg, steps };
    }
    if (res.ok) return chatProbe(base, readModels(res.data));
    if (res.status === 401 || res.status === 403) {
      const msg = '密钥无效或没有权限（HTTP ' + res.status + '）：' + detailOf(res.data);
      steps.push({ name: '模型列表', ok: false, detail: msg });
      return { ok: false, message: msg, steps };
    }
    if (res.status === 404) {
      steps.push({ name: '模型列表', ok: false, detail: '该地址没有 /models，尝试下一个候选地址' });
      return tryAt(index + 1);
    }
    steps.push({ name: '模型列表', ok: false, detail: detailOf(res.data) });
    return chatProbe(base, []);
  };

  return tryAt(0);
}

async function chatProxy(body) {
  const base = normalizeBase(body.baseUrl);
  const key = String(body.key || '').trim();
  const model = String(body.model || '').trim();
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!base || !key || !model) return { ok: false, message: '地址、Key、模型都要填' };
  if (!messages.length) return { ok: false, message: 'messages 不能为空' };

  try {
    const res = await fetchJson(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model,
        messages,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.2,
        max_tokens: body.maxTokens || 1200
      })
    }, 120000);
    if (res.ok) {
      const content = readContent(res.data);
      if (!content) return { ok: false, status: res.status, message: '接口未返回文本内容' };
      return { ok: true, content, usage: res.data && res.data.usage ? res.data.usage : null };
    }
    const msg = res.status === 401 || res.status === 403
      ? '密钥无效或没有权限（HTTP ' + res.status + '）：' + detailOf(res.data)
      : res.status === 404
        ? '接口地址或模型名不对（HTTP 404）：' + detailOf(res.data)
        : res.status === 429
          ? '触发限流（HTTP 429），稍后再试或换 Key'
          : '请求失败（HTTP ' + res.status + '）：' + detailOf(res.data);
    return { ok: false, status: res.status, message: msg };
  } catch (e) {
    return { ok: false, status: 0, message: errorText(e) };
  }
}

async function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  try {
    filePath = decodeURIComponent(filePath);
  } catch (e) {
    send(res, 400, 'Bad path');
    return;
  }
  const resolved = path.resolve(PUBLIC, '.' + filePath);
  if (!resolved.startsWith(PUBLIC + path.sep) && resolved !== path.join(PUBLIC, 'index.html')) {
    send(res, 403, 'Forbidden');
    return;
  }
  try {
    const info = await stat(resolved);
    if (!info.isFile()) throw new Error('not file');
    const data = await readFile(resolved);
    const type = MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
    const etag = '"' + info.size.toString(16) + '-' + Math.floor(info.mtimeMs).toString(16) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        ETag: etag,
        'Cache-Control': 'no-cache',
        Vary: 'Accept-Encoding'
      });
      res.end();
      return;
    }
    const packed = compressedBody(resolved, info, data, req.headers['accept-encoding']);
    const headers = {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      ETag: etag,
      Vary: 'Accept-Encoding',
      'Access-Control-Allow-Origin': '*'
    };
    if (packed) {
      headers['Content-Encoding'] = packed.encoding;
      headers['Content-Length'] = packed.buffer.length;
      res.writeHead(200, headers);
      res.end(packed.buffer);
    } else {
      headers['Content-Length'] = data.length;
      res.writeHead(200, headers);
      res.end(data);
    }
  } catch (e) {
    send(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    send(res, 204, '');
    return;
  }
  const url = new URL(req.url, 'http://localhost:' + PORT);
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    return;
  }

  if (pathname === '/api/progress') {
    if (req.method === 'GET') {
      try {
        const progress = await readProgress();
        sendJson(res, 200, { ok: true, progress });
      } catch (e) {
        sendJson(res, 500, { ok: false, message: '读取本机进度失败：' + (e.message || '未知错误') });
      }
      return;
    }
    if (req.method === 'POST') {
      let body;
      try {
        body = await readJson(req);
      } catch (e) {
        sendJson(res, 400, { ok: false, message: e.message });
        return;
      }
      const clear = body.clear === true;
      if (!clear && !isPlainObject(body.records) && !isPlainObject(body.fixes) && !isPlainObject(body.chats) && !isPlainObject(body.positions)) {
        sendJson(res, 400, { ok: false, message: '进度数据格式不对' });
        return;
      }
      // 兼容旧版页面：旧版 POST 里没有 positions，不能因此把服务端已有位置清空。
      let previous = null;
      try {
        previous = await readProgress();
      } catch (e) {
        previous = null;
      }
      const hasPositions = Object.prototype.hasOwnProperty.call(body, 'positions');
      const incomingPositions = isPlainObject(body.positions) ? body.positions : null;
      const positions = clear
        ? {}
        : (hasPositions && incomingPositions !== null
            ? incomingPositions
            : (isPlainObject(previous && previous.positions) ? previous.positions : {}));
      const progress = {
        version: 1,
        records: clear ? {} : (isPlainObject(body.records) ? body.records : {}),
        fixes: clear ? {} : (isPlainObject(body.fixes) ? body.fixes : {}),
        chats: clear ? {} : (isPlainObject(body.chats) ? body.chats : {}),
        positions,
        updatedAt: Date.now(),
        clearedAt: clear ? Date.now() : undefined
      };
      try {
        await saveProgress(progress);
        sendJson(res, 200, { ok: true, savedAt: progress.updatedAt });
      } catch (e) {
        sendJson(res, 500, { ok: false, message: '保存本机进度失败：' + (e.message || '未知错误') });
      }
      return;
    }
    send(res, 405, 'Method not allowed');
    return;
  }

  if (req.method === 'POST' && (pathname === '/api/probe' || pathname === '/api/chat')) {
    let body;
    try {
      body = await readJson(req);
    } catch (e) {
      sendJson(res, 400, { ok: false, message: e.message });
      return;
    }
    const result = pathname === '/api/probe' ? await probe(body) : await chatProxy(body);
    sendJson(res, 200, result);
    return;
  }

  if (req.method !== 'GET') {
    send(res, 405, 'Method not allowed');
    return;
  }
  await serveStatic(req, res, pathname);
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用。可以换端口运行：set PORT=8788 && node server.mjs`);
  } else {
    console.error('服务启动失败：', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`本机访问: http://127.0.0.1:${PORT}`);
  if (HOST === '0.0.0.0') {
    const lan = lanAddresses();
    if (lan.length) {
      console.log('手机访问（手机与电脑连同一 Wi-Fi）:');
      for (const item of lan) {
        console.log(`  http://${item.address}:${PORT}  (${item.name})`);
      }
    } else {
      console.log('没有检测到局域网 IPv4 地址；请确认电脑已连 Wi-Fi/网线。');
    }
    console.log('仅限同一局域网使用，不要把端口转发到公网。');
  }
  console.log('Ctrl+C 停止；API Key 只经过内存，不落盘。');
});
