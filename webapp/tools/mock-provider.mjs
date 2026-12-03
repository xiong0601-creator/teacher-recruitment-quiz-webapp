// 本地演示供应商，只用于自测 BYOK 探活与代理；不对外网开放。
import http from 'node:http';

const PORT = Number(process.env.PORT || 8899);
const HOST = '127.0.0.1';

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + HOST + ':' + PORT);
  const json = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
  };

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    json(200, { data: [{ id: 'mock-chat' }, { id: 'mock-pro' }] });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(body || '{}'); } catch (e) {}
      if (!parsed.model) {
        json(400, { error: { message: 'model is required' } });
        return;
      }
      if (parsed.max_tokens === 1) {
        json(200, { choices: [{ message: { role: 'assistant', content: 'ok' } }] });
        return;
      }
      json(200, {
        choices: [{ message: { role: 'assistant', content: '这是 mock 模型的回答，用于验证本地代理链路。' } }],
        usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 }
      });
    });
    return;
  }

  json(404, { error: { message: 'not found: ' + url.pathname } });
});

server.listen(PORT, HOST, () => {
  console.log(`mock provider: http://${HOST}:${PORT}/v1 (key: 任意)`);
});
