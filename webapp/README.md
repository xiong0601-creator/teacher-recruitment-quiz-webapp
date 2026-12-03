# 教师招聘综合测试 · 网页版刷题

不依赖微信开发者工具，浏览器直接打开即可用。题库、BYOK、纠错、错题本都已包含。

## 现在就能用

当前已经启动服务：

- 电脑：**http://127.0.0.1:8787**
- 手机（同一 Wi-Fi）：**http://192.168.1.199:8787**

> 手机地址取决于电脑当前的局域网 IP；换网络后会变。启动 `server.mjs` 时控制台会打印实际可用的手机地址。这个服务只供同一局域网使用，不要转发到公网。

## 手动启动

双击 `start.bat`（Windows）或在 PowerShell 里：

```powershell
cd webapp
node server.mjs
```

默认监听 `0.0.0.0`，所以手机和电脑连同一个 Wi-Fi 就能访问。启动后看控制台打印的“手机访问”地址。

只想本机用、不让手机访问：

```powershell
$env:HOST = '127.0.0.1'
node server.mjs
```

如果 8787 被占用：

```powershell
$env:PORT = '8788'
node server.mjs
```

如果手机打不开：确认手机和电脑在同一个 Wi-Fi；Windows 防火墙弹窗时允许 Node.js 访问“专用网络”；公司/酒店网络可能开启了 AP 隔离，需要换网络或用手机热点。

## 功能

- **846 题**：四份 PDF 合并、去重后的题量；支持按来源筛选
- **四种练习**：顺序 / 随机 / 错题重练 / 收藏练习
- **记住进度**：顺序练习按题库记住做到哪一题，首页出现「继续上次」；也可以点「从头开始」。已有的做题记录会自动推断最后位置，不会升级后又从第一题重来
- **即时判分**：选完立刻显示正确答案与题库解析
- **错题本、收藏夹**：自动记录，可随时重练
- **BYOK**：填自己的 OpenAI 兼容接口地址 + API Key，测试连接、拉取模型、生成解析
- **按需 AI**：只有点「生成解析」或发送追问才会调用 API；进入题目、答题、切题都不会自动请求
- **追问 AI**：答完题后可继续问“为什么不是 B”，支持文字和浏览器语音输入
- **纠错**：改题干、选项、答案、解析，保存后只影响本机；支持 AI 核对 OCR 错误
- **纯本地**：答题记录、错题、收藏、修正、追问记录和顺序练习位置优先存浏览器 localStorage，并自动同步到本机 `data/progress.json`；API Key 不参与同步。无账号、不经过第三方服务器。
- **多端共用**：同一台电脑上，`127.0.0.1`、局域网 IP、手机访问共用同一份服务端进度；刷新、换端口不会丢记录，也会共用「继续上次」位置。

## 继续上次

- 首页会显示「继续上次」卡片：哪个题库、上次做到第几题、共多少题。
- 点卡片或「顺序练习」会从上次位置继续；点「从头开始」则从第一题重新开始。
- 每个题库分别记录位置：全部题库、综合测试一、二、三、四互不影响。
- 旧版本只有答题记录、没有位置时，会用最近一次作答的题自动推断位置。
- 「清空做题记录」会同时清空继续位置。

## 追问 AI / 语音

1. 答完一题，点「继续追问 AI」→「展开对话」
2. 输入问题，Enter 发送，Shift+Enter 换行
3. 或点输入框左侧 🎤，说完后会自动停止，再点一次可提前停止
4. 对话按题目保存，切回来还能看到

语音说明：

- 网页语音识别依赖浏览器的 Web Speech API。Chrome / Edge 支持最好；Firefox 通常不支持；iOS Safari 支持不稳定。
- 手机通过 `http://192.168.x.x` 访问时，浏览器可能以“非安全来源”为由禁止网页麦克风。**最稳的办法是直接点输入框，用手机键盘上的麦克风（讯飞/Gboard/搜狗输入法）说话**，效果一样，也不受这个限制。
- 语音识别由浏览器厂商提供，录音会发给浏览器厂商识别；不经本项目的 `server.mjs`，也不会存到题库服务里。不用语音就不会上传音频。

## BYOK 怎么填

1. 顶部「AI 设置」
2. 选预设（DeepSeek / 阿里百炼 / 硅基流动 / OpenAI / 自定义），或手填 Base URL
   - 可填 `api.deepseek.com`、`https://api.deepseek.com`、`.../v1`、甚至完整 `.../v1/chat/completions`
3. 填 API Key
4. 点「测试连接」：
   - 先请求 `GET {base}/models` 验证地址与 Key
   - 再请求 `POST {base}/chat/completions`，`max_tokens: 1`，验证模型能出字
   - 少了 `/v1` 会自动补，成功后回写实际使用的 base
5. 成功后可下拉选模型，点「保存并使用」
6. 答题后点「生成解析」即可；结果按题目缓存

Key 只存在本机浏览器；AI 请求经本机 `server.mjs` 转发（解决 CORS），不写日志、不落盘。

## 记录保存与找回

- 做题记录、错题、收藏、纠错、追问记录会同时写浏览器 localStorage 和 `webapp/data/progress.json`。
- 因此 `127.0.0.1:8787`、`192.168.1.199:8787`、不同端口、手机和电脑访问，都会合并到同一份服务端记录；刷新不会丢。
- 如果之前的数据还在另一个浏览器地址里（例如 `localhost:8787`、`127.0.0.1:8788` 或 `file://`），先打开那个旧地址一次，页面会把旧 localStorage 上传到服务端，之后新地址就能看到。
- “清空做题记录”会同时清空浏览器和 `data/progress.json`。
- 浏览器主记录损坏时，会用 `web_quiz_records_v1_backup` 自动恢复；清空记录会同时删除备份。
- 服务端数据只在局域网内可访问，没有账号体系；不要把端口转发到公网。

### 刷新后错题变成 0？

先确认三件事：**地址、浏览器、是否隐私窗口**是否和做题时一致。localStorage 按“浏览器 + 用户配置 + origin”隔离：Edge 里做的记录，Chrome 看不到；`127.0.0.1:8787` 和 `localhost:8787` 也互相看不到。

本版已加服务端同步：用**原来那个浏览器**打开**原来的地址**并刷新一次，页面会把旧 localStorage 上传到 `data/progress.json`，首页提示“已同步到本地服务”后，换浏览器/换地址也能看到。若旧浏览器的站点数据已被清理，服务端之前没有副本，就无法恢复。

## 文件

```
webapp/
  server.mjs             零依赖静态服务 + /api/probe、/api/chat 代理、/api/progress 进度同步
  start.bat / start.ps1  启动脚本
  data/
    progress.json        本机做题记录（首次答题后自动生成，不打包）
  public/
    index.html
    styles.css
    app.js               页面逻辑
    questions.js         题库数据（window.QUIZ_DATA）
    questions.json       同一份数据的 JSON
  tools/
    build-data.mjs       从小程序题库生成 public/questions.js
    mock-provider.mjs    本地演示供应商（自测用，端口 8899）
    test-dom.mjs         页面/答题/AI 追问 E2E
    test-voice.mjs       语音输入 E2E
    test-sync.mjs        跨地址进度同步 E2E（需隔离测试服务）
    test-resume.mjs      继续上次位置 E2E（需隔离测试服务）
    perf-probe.mjs       性能探针（资源、首屏、视图切换、846 条列表）
```

题库源在 `../刷题小程序_v2/data/`，重新生成：

```powershell
node tools/build-data.mjs
```

## 自测

```powershell
# 终端 1
node server.mjs

# 终端 2：本地 mock 供应商
node tools/mock-provider.mjs

# 终端 3
$env:NODE_PATH = "$PWD\node_modules\.pnpm\node_modules"
node tools/test-dom.mjs
node tools/test-voice.mjs
```

跨地址进度同步测试必须用隔离端口和临时数据目录，避免清空真实记录：

```powershell
# 终端 A
$env:PORT='8791'
$env:DATA_DIR="$PWD\data-test"
node server.mjs

# 终端 B
$env:BASE_A='http://127.0.0.1:8791'
$env:BASE_B='http://localhost:8791'
node tools/test-sync.mjs
```

继续上次位置测试同样必须用隔离服务：

```powershell
# 终端 A
$env:PORT='8793'
$env:DATA_DIR="$PWD\data-resume-test"
node server.mjs

# 终端 B
$env:BASE='http://127.0.0.1:8793'
node tools/test-resume.mjs
```

测试覆盖：首页 846 题、来源切换、顺序练习、判分、收藏、纠错保存、BYOK 探活（含补 `/v1`）、AI 生成、文字追问、未点按钮不调用 AI、语音转写接线、答题同步 / 换地址恢复 / 清空同步、旧记录推断位置 / 继续上次 / 刷新后保持位置。

## 性能

- 静态资源已启用 Brotli / Gzip 压缩：首屏 446 KB → Brotli 约 129 KB，其中题库 370.8 KB → 109.4 KB。
- 静态资源带 ETag，重复打开返回 304，不再重复传题库。
- 本机视图切换通常 1—8 ms；开始练习 15—35 ms。
- 最慢的前端场景是 846 条错题/收藏列表（约 70—101 ms），详见 `docs/性能检查清单.md`。
- AI 生成/追问耗时主要在模型服务（通常 1—20 秒），目前非流式、无取消按钮。

性能复测：

```powershell
$env:NODE_PATH = "$PWD\node_modules\.pnpm\node_modules"
node tools/perf-probe.mjs
```

## 题库覆盖

四份 PDF 的逐份缺口、缺失题号、未解析页段、作文专项，见 `docs/题库覆盖报告.md`。要点：s3 基本完整；s4 选择题基本完整但作文未入库；s1 缺 30 题；s2 只解析了 54/246 页，是最大缺口。

## 说明

- 题库来自扫描件 OCR，已做结构校验、去重和 3 处人工修正，仍可能有错字/串题；可用「纠错」改
- 616 题没有题库解析，这是 AI 解析的主要使用场景
- 直接双击 `index.html` 也能刷题（`questions.js` 是脚本），但 AI 需要本地服务；页面会提示
- `node_modules/` 只用于 jsdom 测试，不是运行依赖，可删除
