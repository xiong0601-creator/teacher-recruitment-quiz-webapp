// 用 jsdom 跑一遍真实页面：首页渲染、选择题、答题、纠错、BYOK 测试与 AI 生成。
import { JSDOM } from 'jsdom';
import assert from 'node:assert';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const dom = await JSDOM.fromURL(BASE + '/', {
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  beforeParse(window) {
    let chatCalls = 0;
    window.fetch = (input, init) => {
      const url = typeof input === 'string' && input.startsWith('/') ? BASE + input : input;
      if (String(url).includes('/api/chat')) chatCalls++;
      return globalThis.fetch(url, init);
    };
    window.__chatCalls = () => chatCalls;
    window.scrollTo = () => {};
    window.confirm = () => true;
    window.alert = () => {};
  }
});
const { window } = dom;
const { document } = window;

await new Promise((resolve) => window.addEventListener('load', resolve));
await new Promise((r) => setTimeout(r, 400));

const $ = (id) => document.getElementById(id);
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const waitFor = async (fn, label, timeout = 8000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('timeout: ' + label);
};

assert.strictEqual($('stat-total').textContent, '846', '总题量应为 846');
assert.strictEqual(document.querySelectorAll('#source-chips .chip').length, 5, '应有全部 + 4 个来源');
assert.ok($('source-summary').textContent.includes('846 题'), '来源摘要');

// 选 s3
const s3 = [...document.querySelectorAll('#source-chips .chip')].find((el) => el.getAttribute('data-source') === 's3');
click(s3);
const s3After = [...document.querySelectorAll('#source-chips .chip')].find((el) => el.getAttribute('data-source') === 's3');
assert.ok(s3After.classList.contains('active'), 's3 应高亮');
assert.ok($('source-summary').textContent.includes('长三角'), 's3 名称');

// 顺序练习
click(document.querySelector('[data-mode="seq"]'));
assert.ok(!$('view-quiz').classList.contains('hidden'), '进入答题页');
assert.ok($('q-stem').textContent.length > 5, '题干非空');
assert.strictEqual(document.querySelectorAll('#q-options .option').length, 4, '四个选项');
assert.ok($('quiz-counter').textContent.startsWith('1 /'), '计数从 1 开始');

// 答第一题
click(document.querySelector('#q-options .option'));
assert.ok(!$('q-feedback').classList.contains('hidden'), '显示反馈');
assert.ok(['回答正确', '回答错误'].includes($('q-result').textContent), '结果文案');
assert.ok($('q-answer').textContent.includes('正确答案'), '答案行');

// 收藏
click($('btn-fav'));
assert.ok($('btn-fav').textContent.includes('已收藏'), '收藏状态');

// 纠错：修改题干并保存
const beforeStem = $('q-stem').textContent;
click($('quiz-fix'));
assert.ok($('fix-stem'), '打开纠错弹窗');
$('fix-stem').value = beforeStem + '（测试修正）';
$('fix-stem').dispatchEvent(new window.Event('input', { bubbles: true }));
click($('fix-save'));
await waitFor(() => $('q-stem').textContent.includes('（测试修正）'), '纠错生效');
assert.ok($('q-fixed').textContent.includes('已修正'), '已修正标签');

// 下一题（保存修正后题目会重置为未作答，需要重新选）
click(document.querySelector('#q-options .option'));
click($('btn-next'));
assert.ok($('quiz-counter').textContent.startsWith('2 /'), '进入第 2 题');

// BYOK 设置：指向本地 mock provider
click([...document.querySelectorAll('.topnav [data-view]')].find((el) => el.getAttribute('data-view') === 'settings'));
assert.ok(!$('view-settings').classList.contains('hidden'), '进入设置');
$('cfg-base').value = 'http://127.0.0.1:8899';
$('cfg-key').value = 'sk-mock';
$('cfg-model').value = 'mock-chat';
['cfg-base', 'cfg-key', 'cfg-model'].forEach((id) => $(id).dispatchEvent(new window.Event('input', { bubbles: true })));
click($('btn-test'));
await waitFor(() => $('probe-result').classList.contains('ok'), '探活成功', 10000);
assert.ok($('probe-result').textContent.includes('找到 2 个模型'), '模型列表');
click($('btn-save'));
assert.ok($('settings-status').textContent.includes('mock-chat'), '配置已保存');

// 回答题页，生成 AI 解析
click([...document.querySelectorAll('.topnav [data-view]')].find((el) => el.getAttribute('data-view') === 'home'));
click(document.querySelector('[data-mode="seq"]'));
click(document.querySelector('#q-options .option'));
assert.strictEqual(window.__chatCalls(), 0, '未点按钮时不应自动调用 AI');
click($('btn-ai'));
await waitFor(() => $('q-ai-text').textContent.includes('mock 模型'), 'AI 解析生成', 10000);
assert.strictEqual(window.__chatCalls(), 1, '生成解析只应调用一次 AI');
assert.ok(!$('q-ai-text').classList.contains('hidden'), 'AI 文本可见');

// 追问 AI：展开、文字发送、收到回复并持久化
click($('btn-followup-toggle'));
assert.ok(!$('followup-panel').classList.contains('hidden'), '追问面板展开');
$('chat-input').value = '为什么不是 B？请再解释一下。';
click($('btn-send'));
await waitFor(() => document.querySelectorAll('#chat-messages .chat-bubble.assistant:not(.pending)').length >= 1, '追问回复', 10000);
assert.ok($('chat-messages').textContent.includes('mock 模型'), '追问回复内容');
assert.strictEqual(window.__chatCalls(), 2, '追问只应再调用一次 AI');
assert.strictEqual($('chat-messages').querySelectorAll('.pending').length, 0, '回复后不应残留“正在思考”');
const chats = JSON.parse(window.localStorage.getItem('web_ai_chats_v1') || '{}');
assert.ok(Array.isArray(chats[stateQuestionId()]) && chats[stateQuestionId()].length >= 2, '追问记录已保存');
assert.ok($('chat-messages').querySelectorAll('.chat-bubble.user').length >= 1, '用户消息可见');
assert.ok($('btn-mic').title.includes('不支持'), 'jsdom 下应提示语音不可用');

console.log('DOM E2E passed: 首页 846 题 / 选择题 / 答题判分 / 纠错 / BYOK 探活 / AI 生成 / 文字追问');
window.close();

function stateQuestionId() {
  return $('q-id').textContent.trim();
}
