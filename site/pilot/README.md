# 站位管理试点

只改「爵士金克丝 · 八级成型」测试副本的终盘站位。管理站和游客页均绑定本机回环地址。这里的“发布”只更新试点库，不写入攻略快照、GitHub、原站主库或正式域名。浏览器内的手机尺寸可模拟窄屏操作，真机从外网无法访问。

## 试用

在 `site/` 按项目说明准备依赖，使用无数据库连接和站主凭据的公开快照工作树。先运行 `npm run pilot:build`，再在交互终端运行 `npm run pilot:start`。构建生成的内容在 `out/position-preview` 与 `out/position-pilot` 下。更新代码或底稿后关闭服务再重新构建。普通 `npm run build:vinext` 仍输出到 `dist`，不启用试点。

1. 保持启动窗口打开，使用窗口本次生成的口令登录[管理站](http://localhost:19786/guides/jazz-jinx?team=lv8)。也可在管理站粘贴对应的正式站直链。口令和会话密钥每次启动重新生成。
2. 选择「改站位」，把金克丝从 D1 拖至 D2，或依次点棋子和目标格。核对移动说明。点「保存草稿」后可用另一个浏览器登录继续，游客仍看到原盘。
3. 选择「保存并发布」。看到「已生效」后刷新[游客页](http://127.0.0.1:19787/guides/jazz-jinx?team=lv8)，确认新位置。若提示「已保存，待核对」，点「重新核对」。发生冲突时先比对两版再选择。
4. 在发布历史选择「部署底稿」或旧版本，预览后可确认恢复。恢复会新增一条发布记录。按 Ctrl+C 停止，草稿和历史保留在本工作树的 `.wrangler/state/position-pilot`，清理工作树前先备份。

## 数据与故障处理

- 只有管理 Worker 绑定本地 D1。访客只能从指定的内部只读入口取得这一张盘最新发布的站位。草稿、会话和操作记录不进入游客响应。游客端沿用原站的公开配装查询，管理端不需要访问外部服务。
- 每次改动用版本条件追加一条记录，当前公开版和历史从同一张表索引读取。相同操作重试只记一次。原底稿和改动按棋子身份合并，换人、同一位置冲突或重叠不自动覆盖。游客读取失败时优先沿用同版可合并的已核对站位，无法匹配时显示部署底稿和提示。
- 启动前核对底稿，启动时比较已存记录和游客响应。服务运行中可用 `node --experimental-strip-types scripts/sync-local-board-edits.mjs --pilot` 只读核对，不可混用 `--apply`。`base` 表示无发布记录，`included` 表示底稿已含改动，`overlay` 表示可叠加，`conflict` 需人工核对。`checkCutover` 用于演练切换过程中有新发布时阻止切换，尚未接入正式部署。
- 关闭试点后，在当前进程安全提供至少 20 位的独立环境变量 `TFT_POSITION_BACKUP_PASSWORD`。用 `node --experimental-strip-types pilot/archive-cli.mjs backup <仓库外新文件>` 做加密备份，再以相同口令运行 `node --experimental-strip-types pilot/archive-cli.mjs restore-check <已有备份>`。后者检查独立空库恢复，不覆盖当前试点。结束后移除环境变量，单独保管口令和备份。不要将试点数据、口令或备份提交到仓库。

## 验证

关闭本地服务后运行 `npm run pilot:test` 和 `npm run pilot:browser -- --measure`。浏览器检查需要 Playwright Chromium，两组检查均使用临时库。截图、首次与重复访问的写入和可见耗时在 `out/position-pilot/qa`。本地结果仅用于回归。

真实试点仍需另行核对 Cloudflare 的权限、免费用量、公开版稳定性和回退，完成独立备份、部署前后对账、国内宽带与手机网络各 20 次刷新及跨北京时间 08:00 的完整用量周期验证。正式站仍按[单源发布与验收](../docs/双站发布.md)执行。
