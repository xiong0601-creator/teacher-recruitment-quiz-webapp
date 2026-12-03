// 跨地址进度同步回归测试。
// 只对隔离的测试服务运行，不要指向正在使用的 8787：
//   $env:PORT='8791'; $env:DATA_DIR='...\webapp\data-test'; node server.mjs
//   $env:BASE_A='http://127.0.0.1:8791'; $env:BASE_B='http://localhost:8791'; node tools/test-sync.mjs
import { JSDOM } from 'jsdom';

const A = (process.env.BASE_A || 'http://127.0.0.1:8791').replace(/\/$/, '');
const B = (process.env.BASE_B || 'http://localhost:8791').replace(/\/$/, '');
if (/:8787(?:\/|$)/.test(A) || /:8787(?:\/|$)/.test(B)) {
  throw new Error('测试会清空进度，请用隔离端口启动 server.mjs，不要指向 8787');
}

function load(base) {
  return JSDOM.fromURL(base + '/', {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.confirm = () => true;
      window.alert = () => {};
      window.fetch = (input, init) => {
        const url = typeof input === 'string' && input.startsWith('/') ? base + input : input;
        return fetch(url, init);
      };
    }
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ready(dom) {
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  await wait(350);
}

function click(window, el) {
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}

async function getProgress() {
  const res = await fetch(A + '/api/progress');
  const data = await res.json();
  if (!data.ok) throw new Error(data.message || '读取进度失败');
  return data.progress;
}

async function clearProgress() {
  const res = await fetch(A + '/api/progress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clear: true })
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.message || '清空进度失败');
}

await clearProgress();

const first = await load(A);
await ready(first);
click(first.window, first.window.document.querySelector('[data-mode="seq"]'));
const qid = first.window.document.getElementById('q-id').textContent.trim();
const question = first.window.QUIZ_DATA.questions.find((q) => q.id === qid);
const wrongIndex = (Number(question.answer) + 1) % question.options.length;
click(first.window, first.window.document.querySelectorAll('#q-options .option')[wrongIndex]);
await wait(700);

const saved = await getProgress();
if (!saved || !saved.records || !saved.records[qid] || saved.records[qid].lastCorrect !== false) {
  throw new Error('答题后没有同步到服务端：' + JSON.stringify(saved));
}
console.log('1/3 答题后同步成功:', qid);

const second = await load(B);
await ready(second);
const wrongCount = second.window.document.getElementById('home-wrong-count').textContent.trim();
if (wrongCount !== '1') {
  throw new Error('换地址后没有恢复错题，期望 1，实际 ' + wrongCount);
}
console.log('2/3 换地址恢复成功: 错题数', wrongCount);

await clearProgress();
const third = await load(A);
await ready(third);
const clearedCount = third.window.document.getElementById('home-wrong-count').textContent.trim();
if (clearedCount !== '0') {
  throw new Error('清空后仍恢复旧记录，期望 0，实际 ' + clearedCount);
}
console.log('3/3 清空同步成功: 错题数', clearedCount);

first.window.close();
second.window.close();
third.window.close();
console.log('Sync E2E passed: 答题同步 / 换地址恢复 / 清空同步');
