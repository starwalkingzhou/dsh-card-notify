# 发布步骤（dsh-card-notify）

这个文件是给你自己看的，发布前可以删掉，也可以留在仓库里。

## 0. 身份信息（已填好，需要时再改）

- `package.json`：`author` 为 `starwalkingzhou`，仓库地址为 `https://github.com/starwalkingzhou/dsh-card-notify`
- `LICENSE`：`Copyright (c) 2026 starwalkingzhou`
- 没有使用公司邮箱 `zhouzhigang@horeysz.com`，避免公开暴露

## 1. 登录

```sh
gh auth login -h github.com      # 选 starwalkingzhou 这个账号
npm login                        # 或 npm adduser
```

注意：这台机器上 `gh` 之前缓存的是 `zhouzhigang0023-byte` 且 token 已失效，
登录时确认账号是 `starwalkingzhou`。

## 2. 建一个独立的 GitHub 仓库

不要把插件放进业务仓库（`universal_system`），那是公司内网仓库。

```sh
cd D:\code\universal_system\plugins\dsh-card-notify
git init
git add .
git commit -m "feat: dsh-card-notify 0.1.0"
git branch -M main
git remote add origin https://github.com/starwalkingzhou/dsh-card-notify.git
git push -u origin main
```

仓库设置里加上 topic：`dsh-plugin`（社区索引站点按这个 topic 收录）。
也可以顺手加 `deepseek-harness`、`cordis`。

## 3. 发布到 npm

需要 npm 账号并先 `npm login`：

```sh
cd D:\code\universal_system\plugins\dsh-card-notify
npm pack --dry-run     # 先核对打包内容
npm publish
```

`dsh-card-notify` 这个包名我已查过，npm 上目前**未被占用**；如果发布时提示已存在，就换个名字，
同时把 `README.md` 和 `package.json` 里的名字一起改。

## 4. 让别人能装到

```powershell
dsh plugin --profile desktop add dsh-card-notify
```

或者从 GitHub 直接装（`dsh plugin` 转发给 pnpm，pnpm 支持 git 依赖）：

```powershell
dsh plugin --profile desktop add github:starwalkingzhou/dsh-card-notify
```

## 5. 可选：提交到插件索引

社区目录站点（例如 `dshplugin.online`、`dshplugin.store`）主要按 GitHub 仓库收录，
给仓库打上 `dsh-plugin` topic 通常就能被扫到。具体收录规则各站不同，提交前先看它们首页的说明，
不要盲目发邮件或提 issue。

## 发布前自查清单

- [ ] 身份信息已确认（作者、仓库地址）
- [ ] `npm pack --dry-run` 的清单里没有多余文件（`node_modules`、日志、`.png` 截图等）
- [ ] `node --test test/module.test.mjs` 通过
- [ ] 在 0.3.0-rc.1 上装一遍，确认 `apply start` / `apply done` 出现在 `%USERPROFILE%\.dsh\dsh-card-notify.log`
- [ ] 确认 README 里写的限制（仅 Windows、点击只置顶不切会话、不进通知中心）与实际一致
