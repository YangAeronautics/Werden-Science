# Stable 发版已知坑

- 本地 `git archive` 与 GitHub 公开 tag 归档字节不同。安装包必须用公开下载。
- 替换已有安装时用 `@werden-science/dsh-science@<归档地址>`。
- 上一版若仍用 `github:...#v<ver>` 更新，需要 git，且不能继承 `GIT_CONFIG_*`。
- Desktop 宿主不读 `NODE_OPTIONS`。
- 更新过程中工作台会卸载回宿主界面，完成与否看 updater journal。
- Desktop 登录框不要点 Close 或窗口 X。先点 Add API Key，再点 Set up later。
- 关主窗口只进托盘。完全退出用托盘菜单 Quit DeepSeek Harness。
- Windows PowerShell 5.1 在没有 DeepSeek Harness 进程时 `Get-Process` 退出码为 1。空输出表示已退出。
- 全黑截图不算视觉 PASS。
- 开发账户不跑安装包。QA 只在干净标准账户。
- NSIS 会把编译时间写进 exe。同一份 payload 重打后，exe 哈希通常会变。只有新 exe 的字节数和 SHA-256 都等于已 PASS 的那份，才能沿用上一轮 QA。
- payload 和输出放到短 ASCII 路径，避免 NSIS 超过 MAX_PATH。
- 云电脑 DNS 若把 OBS 解析到 `198.18.0.0/15`，持续上传会在前几十 MB 后变慢。停止并交接。
- 不要复用过期密封 PUT 或上一台机器的上传私钥。
- 匿名访问 OBS 对象返回 403 表示对象还不存在。
- 已发布 Release 不可变，不能事后补挂安装包。
- 真实外部模型不可用时，对话标 `EXTERNAL_REQUIRED`。
- 完整 gate 需要 Python 在 PATH 上。
