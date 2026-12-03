// 从原生小程序题库生成网页版数据：题目 + 内置修正 + 来源。
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.resolve(here, '..', '..');
const root = path.join(workspace, '刷题小程序_v2');
const bank = require(path.join(root, 'data', 'questions.js'));
const corrections = require(path.join(root, 'data', 'corrections.js'));

const payload = {
  generatedAt: new Date().toISOString(),
  sources: bank.sources,
  corrections,
  questions: bank.questions
};

const outDir = path.resolve(here, '..', 'public');
await mkdir(outDir, { recursive: true });
const json = JSON.stringify(payload);
const outFile = path.join(outDir, 'questions.json');
await writeFile(outFile, json, 'utf8');
// 同时写一份脚本版：直接双击 index.html 也能读题（AI 仍需本地服务）。
const scriptFile = path.join(outDir, 'questions.js');
await writeFile(scriptFile, 'window.QUIZ_DATA = ' + json + ';\n', 'utf8');

const bytes = (await readFile(outFile)).length;
console.log(JSON.stringify({
  questions: bank.questions.length,
  corrections: Object.keys(corrections).length,
  bytes
}, null, 2));
