// 用伪 SpeechRecognition 验证语音按钮的接线（真实语音识别由浏览器/系统提供）。
import { JSDOM } from 'jsdom';
import assert from 'node:assert';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const dom = await JSDOM.fromURL(BASE + '/', {
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.fetch = (input, init) => {
      const url = typeof input === 'string' && input.startsWith('/') ? BASE + input : input;
      return globalThis.fetch(url, init);
    };
    window.scrollTo = () => {};
    window.confirm = () => true;
    window.SpeechRecognition = class FakeRecognition {
      constructor() { window.__rec = this; }
      start() {
        if (this.onstart) this.onstart();
        setTimeout(() => {
          const result = [{ transcript: '为什么选 A' }];
          if (this.onresult) this.onresult({ resultIndex: 0, results: [result] });
          if (this.onend) this.onend();
        }, 20);
      }
      stop() { if (this.onend) this.onend(); }
    };
  }
});
const { window } = dom;
const { document } = window;
await new Promise((resolve) => window.addEventListener('load', resolve));
await new Promise((r) => setTimeout(r, 300));

const $ = (id) => document.getElementById(id);
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const waitFor = async (fn, label, timeout = 4000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timeout: ' + label);
};

click(document.querySelector('[data-mode="seq"]'));
click(document.querySelector('#q-options .option'));
click($('btn-followup-toggle'));
assert.ok(!$('followup-panel').classList.contains('hidden'), '追问面板应展开');

click($('btn-mic'));
assert.ok($('btn-mic').classList.contains('recording'), '开始录音后麦克风应高亮');
await waitFor(() => $('chat-input').value.includes('为什么选 A'), '语音转写进入输入框');
await waitFor(() => !$('btn-mic').classList.contains('recording'), '识别结束后停止高亮');
assert.ok($('chat-hint').textContent.includes('已停止录音'), '提示已停止');

// 再点一次开始，再点一次停止
click($('btn-mic'));
assert.ok($('btn-mic').classList.contains('recording'), '第二次录音开始');
click($('btn-mic'));
assert.ok(!$('btn-mic').classList.contains('recording'), '再点一次应停止');

console.log('Voice E2E passed: 麦克风按钮 / 转写进输入框 / 自动停止 / 手动停止');
window.close();
