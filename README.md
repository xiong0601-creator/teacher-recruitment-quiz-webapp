# 教师招聘综合测试刷题（网页版）

一个零构建、零依赖的本地刷题网页：846 道教师招聘综合测试题，支持错题本、收藏、纠错、BYOK AI 解析，以及文字/语音追问。

> 这是网页版主项目。仓库不包含个人做题进度、API Key 或原始 PDF。

## ⚠️ 题库数据未包含在仓库

按“只上传代码/文档”的选择，`webapp/public/questions.js` 和 `webapp/public/questions.json` **没有提交**，并已加入 `.gitignore`，避免题库和个人数据误传。

仓库可以直接查看、修改代码；本地运行时，请从完整交付 zip 中把这两个文件复制到 `webapp/public/`：

```powershell
# 假设完整交付包已解压到 D:\AAAA找工作\综合测试文件
Copy-Item "D:\AAAA找工作\综合测试文件\webapp\public\questions.js"  ".\webapp\public\"
Copy-Item "D:\AAAA找工作\综合测试文件\webapp\public\questions.json" ".\webapp\public\"
```

如果只克隆仓库而不放题库，页面会因为没有 `questions.js` 而无法加载题目，这是预期行为。

## 功能

- 846 题，四个来源可筛选：真题回忆版、CSJ 首批真题、长三角高频题、魔都教师题库
- 顺序 / 随机 / 错题 / 收藏四种练习模式
- 选择题即时判分，错题本、收藏、题干/选项/答案纠错
- BYOK：自己填 OpenAI 兼容接口地址、API Key、模型；先测连接再拉模型
- AI 解析按需调用：不点按钮不会发 AI 请求
- 文字追问 + 浏览器语音输入（Chrome/Edge）
- 做题进度同时写 localStorage 和本机 `data/progress.json`，同一电脑的手机/电脑、不同端口可共享
- 移动端适配，同一 Wi-Fi 下手机可访问

## 快速启动

需要 Node.js 22 或更高版本。先把题库文件放回 `webapp/public/`（见上），然后：

```powershell
cd webapp
node server.mjs
```

打开：

- 电脑：<http://127.0.0.1:8787>
- 手机：控制台会打印当前局域网地址，例如 `http://192.168.1.199:8787`

也可以双击 `webapp/start.bat`。

## 目录

```text
webapp/
  server.mjs             零依赖静态服务 + AI 代理 + 进度同步 API
  public/                前端页面、样式、题库
  tools/                 构建、mock 供应商、E2E 测试
  docs/                  题库覆盖报告、性能检查清单
  data/progress.json     本机进度（首次答题后生成，不提交）
```

## BYOK 与隐私

- API Key 只保存在当前浏览器 localStorage，不写入仓库、不写入服务端进度文件。
- AI 请求经本机 `server.mjs` 转发到用户填写的接口，不写日志、不落盘。
- 语音识别由浏览器厂商提供，音频不经过本项目服务器。
- 进度数据只在本机/局域网内使用；不要把服务端口转发到公网。
- 本仓库为私有仓库；题库文件仍只保留在本地完整交付包中。

## 测试

```powershell
cd webapp
$env:NODE_PATH="$PWD\node_modules\.pnpm\node_modules"
node tools/test-dom.mjs
node tools/test-voice.mjs
```

跨地址进度同步测试需要隔离端口和临时数据目录，详见 `webapp/README.md`。

## 题库说明

题库来自四份扫描件 OCR，已做结构校验、去重和人工修正，仍可能有错字或串题。答题页的「纠错」只改本机副本，不影响原始文件。

## 交付包

完整可运行版本（含题库）仍保留在本地 `教师招聘刷题_网页版.zip`，不随仓库提交。
