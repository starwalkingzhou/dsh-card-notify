# dsh-card-notify

![dsh-card-notify 提醒卡片](assets/demo.png)

**给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）用的提醒卡片插件（Windows）。**

DSH 需要你操作（等待回答、等待批准工具）或干完活（一轮完成、执行出错）时，
在**屏幕右下角**弹一张自绘的常驻卡片，第一行是会话名，第二行是具体情况。

它**不走 Windows Toast**，而是一个自己画的置顶窗口，所以：

- 不受“专注助手 / 勿扰模式”影响（Toast 会被静默吞掉，卡片不会）
- 不受企业策略锁掉的通知设置影响
- 点击卡片会把 DSH 窗口带到最前，然后关掉卡片
- 卡片右上角的 `×` 只关闭卡片，不激活 DSH

## English

A Windows-only reminder-card plugin for DeepSeek Harness (DSH). When DSH needs you
(a question or an approval is waiting) or finishes work (a turn completed, a run
failed) it draws an always-on-top card in the bottom-right corner of the screen.

It is a self-drawn window, not a Windows Toast, so focus assist / Do Not Disturb
cannot silently swallow it — the case this plugin was written for. Clicking the card
brings the DSH window forward and closes the card.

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
```

配置由插件在加载时读取；修改后若未生效，请重新加载插件或重启 DSH。

如果 DSH 能解析到可选的 `@deepseek-ai/schemastery` 包，插件会额外导出 `Config` schema，
在 **设置 → 插件 → dsh-card-notify** 里以表单形式呈现；解析不到就只走上面的 YAML，功能不受影响。

## 自检

不需要等真实事件，直接画一张卡片：

```powershell
# 在 DSH 宿主进程里才有意义；最简单的方式是先触发一次“等待你回答”的提问
```

或者单独跑脚本（需要把环境变量传进去）——见 `popup.ps1` 头部注释里的四个变量。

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
- **点击只置顶窗口，不切换会话**：卡片进程和页面是两个世界，切会话需要额外的客户端半，
  目前没做；点击会先激活 DSH 窗口，再关闭卡片。
- **杀软 / 组策略** 可能拦截 `powershell.exe -ExecutionPolicy Bypass`，此时卡片不显示，日志里有 spawn 记录。
- **任务栏图标** 不会变化（不提供小红点 / 徽标）。

## 隐私

本插件不联网、不上传任何数据。卡片文本来自本地会话状态，日志只写到本机的
`%USERPROFILE%\.dsh\dsh-card-notify.log`。

## 开发与测试

```sh
node --test test/module.test.mjs
```

测试用 `DSH_CARD_NOTIFY_DRY_RUN=1` 关闭真实弹窗，只验证模块契约、事件注册、瀑布流委托、
开关行为、卡片常驻以及请求解决后的自动关闭。

插件入口 `index.js` 带缓存破坏参数动态 import `impl.js`，所以改了实现后只要重新安装或切换该行就会生效，
不必重启宿主。

## 许可

MIT。见 [LICENSE](LICENSE)。
