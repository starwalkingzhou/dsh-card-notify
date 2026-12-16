# 发布步骤（dsh-card-notify）

维护者发布新版本时的检查清单。当前版本见 `package.json`。

- GitHub：https://github.com/starwalkingzhou/dsh-card-notify
- npm：https://www.npmjs.com/package/dsh-card-notify

## 发布前

1. 更新 `package.json` 的 `version`（semver）。
2. 运行测试：

   ```sh
   node test/module.test.mjs
   ```

   受限沙箱里 `node --test test/module.test.mjs` 可能因测试运行器创建子进程而报 `EPERM`；直接用上面的命令即可。
3. 检查打包内容：

   ```sh
   npm pack --dry-run
   ```

   预期包含 `index.js`、`impl.js`、`client.js`、`popup.ps1`、`cordis.patch.yml`、`README.md`、`LICENSE`、`assets/demo.png`、`test/module.test.mjs`；不要包含 `node_modules`、日志或临时文件。
4. 如果行为或配置有变化，确认 `README.md` 和测试已同步。
5. 提交并推送：

   ```sh
   git add .
   git commit -m "chore: release x.y.z"
   git push origin main
   ```

## 发布到 npm

确认 npm 登录的是有发布权限的账号：

```sh
npm whoami
npm publish --access public
npm view dsh-card-notify version
```

- 如果 `npm` 不在 `PATH`，使用与 `node` 同目录的 `npm.exe`。
- 发布后 registry 可能短暂延迟，`npm view` 可稍后重试。
- 不要在命令行或文档中暴露 npm token。

## 本地安装与调试

- DSH desktop profile 可以链接到插件源码目录进行本地调试；修改 `impl.js` 后需要重新加载插件或完全重启 DSH。
- 只修改 `popup.ps1` 时，新卡片会使用新脚本。
- 插件日志：`%USERPROFILE%\.dsh\dsh-card-notify.log`。

## 发布前自查

- [ ] 版本号已更新
- [ ] 测试通过
- [ ] `npm pack --dry-run` 内容符合预期，包含 `assets/demo.png`
- [ ] 在当前 DSH 版本上验证 `apply start` / `apply done`
- [ ] README 的已知限制与实际一致
- [ ] 文件里没有 token、个人邮箱等敏感信息
