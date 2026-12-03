// 性能探针：静态资源下载、首屏加载、各视图切换、846 条错题渲染、题库解析成本。
// 运行前先启动 server.mjs（8787）。jsdom 的数字用于横向比较，不等于真机绝对耗时。
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const root = path.resolve(import.meta.dirname, '..', 'public');
const qdata = JSON.parse(fs.readFileSync(path.join(root, 'questions.json'), 'utf8'));

function median(values) {
  const a = values.slice().sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}
function ms(n) { return Number(n.toFixed(2)); }

async function timedFetch(url, init) {
  const t = performance.now();
  const res = await fetch(url, init);
  const buf = await res.arrayBuffer();
  return { ms: performance.now() - t, bytes: buf.byteLength, status: res.status };
}

const network = [];
for (const asset of ['/', '/styles.css', '/app.js', '/questions.js']) {
  const runs = [];
  let bytes = 0;
  for (let i = 0; i < 12; i++) {
    const r = await timedFetch(BASE + asset, { headers: { 'Accept-Encoding': 'gzip' } });
    runs.push(r.ms);
    bytes = r.bytes;
  }
  network.push({ asset, bytes, medianMs: ms(median(runs)), minMs: ms(Math.min(...runs)) });
}

// 单独测 questions.js 的 JS 解析/执行成本，以及 JSON.parse 对照
const jsSource = fs.readFileSync(path.join(root, 'questions.js'), 'utf8');
const jsonSource = fs.readFileSync(path.join(root, 'questions.json'), 'utf8');
const parseRuns = [];
for (let i = 0; i < 12; i++) {
  const t = performance.now();
  const sandbox = { window: {} };
  vm.runInNewContext(jsSource, sandbox);
  parseRuns.push(performance.now() - t);
}
const jsonRuns = [];
for (let i = 0; i < 12; i++) {
  const t = performance.now();
  JSON.parse(jsonSource);
  jsonRuns.push(performance.now() - t);
}

function makeDom(beforeParse) {
  return JSDOM.fromURL(BASE + '/', {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = (input, init2) => {
        const url = typeof input === 'string' && input.startsWith('/') ? BASE + input : input;
        return globalThis.fetch(url, init2);
      };
      window.scrollTo = () => {};
      window.confirm = () => true;
      window.__t0 = window.performance.now();
      if (beforeParse) beforeParse(window);
    }
  });
}
function timeAction(window, fn) {
  const t = window.performance.now();
  fn();
  return window.performance.now() - t;
}

// 首页 + 答题 + 设置
const dom = await makeDom();
const { window } = dom;
const { document } = window;
await new Promise((resolve) => window.addEventListener('load', resolve));
await new Promise((r) => setTimeout(r, 200));
const loadMs = window.performance.now() - window.__t0;

const $ = (id) => document.getElementById(id);
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const actions = {};
actions.domAfterLoad = document.querySelectorAll('*').length;
actions.homeRerender = ms(timeAction(window, () => click($('brand-home'))));
actions.startSeq = ms(timeAction(window, () => click(document.querySelector('[data-mode="seq"]'))));
actions.answerAndNext = ms(timeAction(window, () => {
  click(document.querySelector('#q-options .option'));
  click($('btn-next'));
}));
actions.settings = ms(timeAction(window, () => click($('btn-settings'))));
actions.homeAgain = ms(timeAction(window, () => click($('brand-home'))));
window.close();

// 846 条错题/收藏的最坏情况列表
const allRecords = {};
for (const q of qdata.questions) {
  allRecords[q.id] = { times: 1, right: 0, wrong: 1, lastCorrect: false, fav: true };
}
const heavy = await makeDom((w) => {
  w.localStorage.setItem('web_quiz_records_v1', JSON.stringify(allRecords));
});
const hw = heavy.window;
const hdoc = hw.document;
await new Promise((resolve) => hw.addEventListener('load', resolve));
await new Promise((r) => setTimeout(r, 200));
const h$ = (id) => hdoc.getElementById(id);
const hclick = (el) => el.dispatchEvent(new hw.MouseEvent('click', { bubbles: true }));
const heavyActions = {};
heavyActions.homeWith846Records = ms(timeAction(hw, () => hclick(h$('brand-home'))));
heavyActions.wrongList846 = ms(timeAction(hw, () => hclick(h$('nav-wrong'))));
heavyActions.listDomNodes = hdoc.querySelectorAll('*').length;
heavyActions.listItems = hdoc.querySelectorAll('#list-items .list-item').length;
heavyActions.detailFromList = ms(timeAction(hw, () => hclick(hdoc.querySelector('#list-items .list-item'))));
const heavyLoadMs = hw.performance.now() - hw.__t0;
hw.close();

console.log(JSON.stringify({
  network,
  parse: {
    questionsJs: ms(median(parseRuns)),
    questionsJson: ms(median(jsonRuns))
  },
  load: { firstLoadJsdom: ms(loadMs), heavyLoadJsdom: ms(heavyLoadMs) },
  actions,
  heavyActions
}, null, 2));
