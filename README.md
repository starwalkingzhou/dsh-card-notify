# dsh-card-notify

![dsh-card-notify 提醒卡片](assets/demo.png)

**给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）用的提醒卡片插件（Windows）。**

DSH 需要你操作（等待回答、等待批准工具）或干完活（一轮完成、执行出错）时，
在**屏幕右下角**弹一张自绘的置顶卡片。
第一行是会话名，第二行是具体情况；审批和提问卡片会常驻，完成和错误卡片会自动消失。

它**不走 Windows Toast**，而是一个自己画的置顶窗口，所以：

- 不受“专注助手 / 勿扰模式”影响（Toast 会被静默吞掉，卡片不会）
- 不受企业策略锁掉的通知设置影响
- 点击卡片会把 DSH 窗口带到最前、切换到该提醒对应的会话，然后关掉卡片
- 卡片右上角的 `×` 只关闭卡片，不激活 DSH

## English

A Windows-only reminder-card plugin for DeepSeek Harness (DSH). When DSH needs you
(a question or an approval is waiting) or finishes work (a turn completed, a run
failed), it draws an always-on-top card in the bottom-right corner of the screen.

It is a self-drawn window, not a Windows Toast, so focus assist / Do Not Disturb
cannot silently swallow it — the case this plugin was written for. Clicking the card
brings the DSH window forward, opens the session the reminder is about, and closes
the card.

```powershell
dsh plugin --profile desktop add dsh-card-notify
```

Then fully quit and reopen DSH. Configuration and known limits are in the sections
below (in Chinese).

## 触发时机

| 时机 | 第一行 | 第二行 | 配置键 |
| --- | --- | --- | --- |
| 一轮任务结束（空闲满 `idleGraceMs`，默认仅 DSH 不在前台时） | 会话名 | `任务完成 · 用时 …` | `showOnComplete` / `completeOnlyWhenBackground` |
| 执行出错（`agent/error`） | 会话名 | `执行出错 · <错误摘要>` | `showOnError` |
| 等你作答（`user-questions/request`） | 会话名 | `正在等待你的选择 · <问题>` | `showOnQuestion` |
| 等你批准工具（`approval/request`） | 会话名 | `需要你确认权限 · <工具中文名>`，有原因时下一行附 `原因：…` | `showOnApproval` |

**等待审批和等待回答的卡片默认常驻**：不会按 `durationMs` 自动消失；请求在 DSH 里
处理完或被取消后，插件会自动关掉对应卡片。想恢复定时消失，把
`persistOnApproval` / `persistOnQuestion` 设为 `false`。

**完成提醒默认只在 DSH 窗口不在前台时弹**：如果完成时 DSH 在前台，插件会跳过
这次卡片和提示音；审批、出错、提问不受影响。把 `completeOnlyWhenBackground`
设为 `false` 可恢复总是提醒。

同一轮执行出错后，随后的空闲不会额外弹“任务完成”卡片；下一轮重新开始后才恢复完成提醒。

审批卡片会带上 DSH 提供的申请原因：优先取中文 `displayReason`，没有中文时回退到
`reason`，再回退到英文 `displayReason`；原因过长会截断到约 50 字。

常见工具名会转成中文显示：`pwsh` → `PowerShell 命令`，`apply_patch` → `修改文件`；
未收录的工具保留原名。

会话名来自 `sessionQuery` 服务；刚创建还没标题的会话会退到 `DeepSeek Harness`。

## 安装

```powershell
dsh plugin --profile desktop add dsh-card-notify
```

装完需要**完全退出 DSH 再打开**（从系统托盘退出，不是只关窗口）。
bundle 的注册信息只在宿主启动时读取；装完后如果插件日志里没有 `apply start`，就是还没重启。

插件日志：`%USERPROFILE%\.dsh\dsh-card-notify.log`

## 配置

在 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml` 里那一行加 `config` 即可：

```yaml
- id: card-notify
  name: dsh-card-notify
  config:
    durationMs: 15000    # 完成/错误卡片停留时长（毫秒），默认 8000，范围 1200–60000
    sound: true          # 是否播放提示音
    idleGraceMs: 3000    # 空闲多久才算“完成”（毫秒）
    showOnComplete: true
    completeOnlyWhenBackground: true  # 仅当 DSH 不在前台时弹完成提醒
    showOnError: true
    showOnQuestion: true
    persistOnQuestion: true   # 提问卡片常驻到回答完成或手动关闭
    showOnApproval: true
    persistOnApproval: true   # 审批卡片常驻到处理完成或手动关闭
    bottomOffsetPx: 120       # 卡片底边距屏幕底部的像素，默认 120，范围 0-600
    backgroundColor: "#1E2129"
    accentColor: "#4D6BFE"
    titleColor: "#EBEEF5"
    bodyColor: "#A0A8B8"
    closeColor: "#828A98"
```

`bottomOffsetPx` 控制卡片底边距屏幕底部的像素（默认 120，范围 0-600），值越大卡片越高。
五个颜色键都是 `#RRGGBB`；在 YAML 中必须加引号（否则 `#` 会被当作注释），无效值会退回默认颜色。

配置由插件在加载时读取；修改后若未生效，请重新加载插件或重启 DSH。

如果 DSH 能解析到可选的 `@deepseek-ai/schemastery` 包，插件会额外导出 `Config` schema，
在 **设置 → 插件 → dsh-card-notify** 里以表单形式呈现；解析不到就只走上面的 YAML，功能不受影响。

## 自检

最简单的方式是触发一次审批或提问，观察右下角卡片和日志里的 `spawn` / `resolved` 记录。

单独运行 `popup.ps1` 时，需要的环境变量见文件头部注释。

## 环境要求

- Windows 10/11
- DSH 桌面端（宿主进程和桌面会话在同一个窗口站里）
- PowerShell 5.1（系统自带）或 `pwsh`
- Node 20+（由 DSH 宿主提供）

## 已知限制

- **仅 Windows**：其它平台加载后什么都不做（只写一行日志）。
- **宿主必须在运行**：卡片由宿主的子进程画出；DSH 完全退出后不会提醒。
- **卡片不在通知中心里**：自绘窗口不进 Windows 通知历史，关掉就没了，所以停留时间别设太短。
- **审批/提问卡片会常驻**：直到请求处理完、取消，或点右上角 `×` / 点击卡片关闭；
  完成与错误卡片仍按 `durationMs` 自动消失。
- **卡片位置**：所有卡片都在屏幕右下角；底边距由 `bottomOffsetPx` 控制，默认 120 像素
  （范围 0-600），目前只使用主显示器。
- **点击切换会话需要 Web GUI**：点击卡片正文通过 DSH Web/Desktop GUI 的客户端插件和宿主
  路由来打开对应会话；若宿主没有 Web 服务，点击只会把 DSH 窗口带到最前并关闭卡片。
- **杀软 / 组策略** 可能拦截 `powershell.exe -ExecutionPolicy Bypass`，此时卡片不显示，日志里有 spawn 记录。
- **任务栏图标** 不会变化（不提供小红点 / 徽标）。

## 隐私

本插件不联网、不上传任何数据。卡片文本来自本地会话状态，日志只写到本机的
`%USERPROFILE%\.dsh\dsh-card-notify.log`。

## 开发与测试

```sh
node --test test/module.test.mjs
```

测试用 `DSH_CARD_NOTIFY_DRY_RUN=1` 关闭真实弹窗，覆盖模块契约、事件注册、瀑布流委托、
开关行为、卡片常驻与自动关闭、完成提醒后台判断、审批原因、工具名映射、底部偏移和颜色配置、
客户端点击跳转轮询。

插件入口 `index.js` 带缓存破坏参数动态 import `impl.js`，但 DSH 宿主会缓存已加载的插件。
修改 `impl.js` 后需要重新加载插件或完全重启 DSH；只改 `popup.ps1` 时，新弹出的卡片会直接使用新脚本。
修改 `client.js` 后需要刷新页面或重启 DSH 以重新加载 Web 客户端插件。

## 许可

MIT。见 [LICENSE](LICENSE)。
