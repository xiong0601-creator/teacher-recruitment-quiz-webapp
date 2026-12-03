// 继续上次练习回归测试。只对隔离端口运行：
//   $env:PORT='8793'; $env:DATA_DIR="$PWD\data-test"; node server.mjs
//   $env:BASE='http://127.0.0.1:8793'; node tools/test-resume.mjs
import { JSDOM } from 'jsdom';

const BASE = (process.env.BASE || 'http://127.0.0.1:8793').replace(/\/$/, '');
if (/:8787(?:\/|$)/.test(BASE)) {
  throw new Error('测试会清空进度，请用隔离端口，不要指向 8787');
}

function load(records) {
  return JSDOM.fromURL(BASE + '/', {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.confirm = () => true;
      window.alert = () => {};
      if (records) window.localStorage.setItem('web_quiz_records_v1', JSON.stringify(records));
      window.fetch = (input, init) => fetch(
        typeof input === 'string' && input.startsWith('/') ? BASE + input : input,
        init
      );
    }
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const click = (window, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

async function ready(dom) {
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  await wait(500);
}

async function clear() {
  const res = await fetch(BASE + '/api/progress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clear: true })
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.message || '清空失败');
}

await clear();

const seeded = {
  's1-0002-037': { times: 1, right: 0, wrong: 1, lastCorrect: false, fav: false, updatedAt: 1000 },
  's1-0002-038': { times: 1, right: 1, wrong: 0, lastCorrect: true, fav: false, updatedAt: 2000 }
};
const first = await load(seeded);
await ready(first);
const doc = first.window.document;
if (doc.getElementById('resume-box').classList.contains('hidden')) {
  throw new Error('已有做题记录但没有出现继续上次入口');
}
const title = doc.getElementById('resume-title').textContent;
if (!/继续第 [2-9]\d* 题/.test(title)) {
  throw new Error('推断的继续位置不对：' + title);
}
click(first.window, doc.getElementById('btn-resume'));
await wait(100);
const firstCounter = doc.getElementById('quiz-counter').textContent;
const firstQid = doc.getElementById('q-id').textContent.trim();
if (firstCounter.startsWith('1 /')) throw new Error('仍然从第一题开始：' + firstCounter);
console.log('1/3 旧记录推断位置:', title, '=>', firstCounter, firstQid);

const options = doc.querySelectorAll('#q-options .option');
click(first.window, options[0]);
await wait(100);
click(first.window, doc.getElementById('btn-next'));
await wait(100);
const secondCounter = doc.getElementById('quiz-counter').textContent;
await wait(500);

const second = await load(null);
await ready(second);
click(second.window, second.window.document.getElementById('btn-resume'));
await wait(100);
const reloadCounter = second.window.document.getElementById('quiz-counter').textContent;
if (reloadCounter !== secondCounter) {
  throw new Error('刷新后没有保持下一题位置，期望 ' + secondCounter + '，实际 ' + reloadCounter);
}
console.log('2/3 作答并下一题:', secondCounter, '; 重新加载后继续:', reloadCounter);

await clear();
first.window.close();
second.window.close();
console.log('Resume E2E passed: 旧记录推断 / 继续入口 / 下一题位置保持');
