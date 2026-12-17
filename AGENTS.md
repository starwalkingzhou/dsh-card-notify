# AGENTS.md

本文件供编码 Agent 在本仓库工作时参考。

## 项目概览

`dsh-card-notify` 是 Windows 专用的 DeepSeek Harness（DSH）宿主插件：监听 DSH 事件，用 PowerShell WinForms 在屏幕右下角绘制置顶提醒卡片。目标是让 DSH 在后台、等待审批/回答或出错时能被注意到，而不依赖 Windows Toast。

- 运行时：Node.js ESM（>= 20）+ Windows PowerShell 5.1 WinForms
- DSH 版本约束：`engines.dsh >= 0.3.0-rc.1`（已在 0.3.0-rc.2 上验证）
- 插件只负责提醒，**不自动批准或自动拒绝审批请求**
- 仓库：https://github.com/starwalkingzhou/dsh-card-notify
- npm：https://www.npmjs.com/package/dsh-card-notify

## 目录结构

- `index.js`：稳定入口；以 `./impl.js?v=<timestamp>` 动态 import 实现，避开 DSH 的模块缓存；导出 `name`、`apply`、`Config`、`notifyTest`
- `impl.js`：事件监听、配置解析、审批原因与工具名映射、卡片生命周期、点击跳转的宿主路由和临时点击文件监听
- `client.js`：Web/Desktop GUI 客户端半；轮询宿主路由，收到会话 id 后作为用户操作打开会话
- `popup.ps1`：始终置顶的 WinForms 卡片；读取环境变量：
  `CARD_TITLE`、`CARD_BODY`、`CARD_DURATION`（`0` 表示常驻）、`CARD_SOUND`、`CARD_INDEX`、
  `CARD_BOTTOM_OFFSET_PX`（底边距屏幕底部像素，默认 120）、`CARD_BACKGROUND` / `CARD_ACCENT` /
  `CARD_TITLE_COLOR` / `CARD_BODY_COLOR` / `CARD_CLOSE_COLOR`（`#RRGGBB` 颜色）、
  `CARD_CLICK_FILE` / `CARD_SESSION_ID`（点击正文时写入会话 id）、`CARD_ONLY_WHEN_BACKGROUND`、
  `CARD_WINDOW_SUFFIX`、`CARD_APP_PATH`
- `cordis.patch.yml`：bundle 注册（entry id `card-notify`）
- `test/module.test.mjs`：Node 单元测试；`DSH_CARD_NOTIFY_DRY_RUN=1` 关闭真实弹窗
- `assets/demo.png`：README 演示图；必须保留在 `package.json` 的 `files` 数组中
- `README.md`：用户文档；`PUBLISH.md`：维护者发布清单
- `package.json` 的 `exports["./client"]` 和 `dsh.client` 负责加载 `client.js`；新增客户端文件时同步更新 `files` 与 `exports`

## 行为约定

- 监听事件：`api-session/activity`、`agent/status`、`agent/error`、`approval/request`、`user-questions/request`
- `approval/request` 与 `user-questions/request` 是 waterfall：插件只做提醒，必须调用并原样返回 `next()`；不得自行返回批准、拒绝或答案。两者分别返回 `Promise<ApprovalOutcome>` 和 `Promise<AskUserQuestionAnswer>`
- 审批/提问卡片默认常驻（`persistOnApproval` / `persistOnQuestion`）；请求 Promise 解决或 `request.signal` 中止后由宿主关闭卡片
- 任务完成提醒默认只在 DSH 不在前台时显示（`completeOnlyWhenBackground`）。卡片脚本发现 DSH 在前台时以退出码 3 结束；宿主记录 `spawn skipped :: DSH in foreground`。审批、提问、出错提醒不受此限制
- 同一轮 `agent/error` 后，该会话随后的 `idle` 不触发完成提醒；下一次 `running` 重新开始后才恢复
- 审批卡片显示申请原因：优先中文 `displayReason`，然后 `reason`，最后英文 `displayReason`；约 50 字截断
- 审批工具名通过 `TOOL_LABELS` 映射为中文（如 `pwsh` → `PowerShell 命令`，`apply_patch` → `修改文件`）；未收录工具保留原名
- 卡片默认 `480x120`；正文含换行时 `480x132`。点击正文聚焦 DSH 主窗口（窗口隐藏到托盘时也会先恢复显示）、写入 `CARD_CLICK_FILE` 请求打开对应会话并关闭卡片；右上角 `×` 只关闭卡片，不激活 DSH（脚本里用 `[char]0x00D7` 生成）
- 所有卡片都显示在屏幕右下角；底边距由 `bottomOffsetPx` 控制（默认 120）；卡片栈由宿主统一分配空闲 index
- `DEFAULTS` 和 schemastery `Config` 包含 `bottomOffsetPx` 与五个颜色键；颜色必须是 `#RRGGBB`，非法值由 `resolveConfig` 回退到默认色
- 点击跳转流程：`impl.js` 在首个卡片出现时按需注册宿主路由 `GET /dsh-card-notify/open`（需要可选 `webServer` 服务）并创建临时点击目录，路由注册失败时后续卡片会重试；`popup.ps1` 正文点击通过临时文件原子替换写入会话 id；宿主每 150ms 扫描 `.click` 文件并暂存最新 sessionId；`client.js` 每 800ms 用相对 URL 轮询路由（页面隐藏时跳过），收到后调用 `ctx.uiWorkspace.openSession(sessionId)`。路由使用默认 Web 认证；客户端 fetch 依赖桌面 `dsh-app://app` 转发或同源 Cookie
- 会话选择是 Web 客户端状态，宿主没有直接切换入口；不要在宿主伪造 selection
- 卡片栈由宿主管理；点击目录、监听与路由随插件 dispose / 宿主退出清理

## 开发规则

- `popup.ps1` 必须保持纯 ASCII：Windows PowerShell 5.1 会按系统 ANSI 代码页读取无 BOM 的 `.ps1`，UTF-8 符号会乱码
- 修改 `impl.js` 后需要重新加载插件或完全重启 DSH；只修改 `popup.ps1` 时，新弹出的卡片会直接使用新脚本
- 新增配置项时同步更新 `DEFAULTS` 与 schemastery `Config` schema
- 不要提交 npm token、个人邮箱等敏感信息
- 改动行为时同步更新测试、`README.md` 和 `PUBLISH.md`（如涉及发布）
- 不要在本插件里实现自动批准/自动拒绝逻辑
- `client.js` 走 `window.__ModuleLoader__.load` 工厂格式，不能写 ESM import/export；修改后刷新页面或重启 DSH 重新加载客户端插件
- 点击跳转的宿主路由路径与客户端 `OPEN_ROUTE` 保持一致；客户端必须用相对 `document.baseURI` 的 URL，兼容桌面 `dsh-app://app` 与 Web 前缀代理

## 常用命令

在仓库根目录运行：

```sh
node test/module.test.mjs
node --check index.js
node --check impl.js
node --check client.js
```

- 受限沙箱中 `node --test test/module.test.mjs` 可能因测试运行器创建子进程而报 `EPERM`；直接运行 `node test/module.test.mjs` 即可
- 提交前检查 `popup.ps1` 仍为 ASCII-only，并通过 PowerShell 语法解析
- 如果 `npm` 不在 `PATH`，可使用与 `node` 同目录的 `npm.exe`
- 发布、打包检查和提交推送步骤见 `PUBLISH.md`

## 权限与发布

- 未经用户明确要求，不要执行 `npm publish`、`git push` 或修改 GitHub 仓库设置
- npm registry 发布后可能有短暂索引延迟
