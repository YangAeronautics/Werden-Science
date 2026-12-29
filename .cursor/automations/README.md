# Werden-Science 自动化

这里放每周 Stable 发版的代码定义。Cursor 目前用 Terraform 资源 `cursor_platform_workflow` 创建和更新 Automation。只把这些文件提交进仓库，不会自动创建任务。

## 每周 Stable 发版

- Terraform：[terraform/main.tf](terraform/main.tf)
- 提示词：[werden-stable-release.prompt.md](werden-stable-release.prompt.md)
- 计划：每周日 18:00 Asia/Shanghai。Automation cron 按 UTC 计算，所以写成 `0 10 * * 0`。
- 仓库：`github.com/YangAeronautics/Werden-Science`，分支 `main`
- 环境：个人 Windows 云端环境 `45120cbb-ff55-11f1-88af-d6c969ff3bb3`，便于真实浏览器和 Desktop 验收
- 范围：`user`，只对创建者可见

导入：

1. 在 [Cursor Dashboard → API Keys](https://cursor.com/dashboard) 创建个人 API key，不要把 key 写进仓库。
2. 在本机设置环境变量 `CURSOR_TOKEN`。
3. 进入 `.cursor/automations/terraform`，运行 `terraform init` 和 `terraform apply`。
4. 到 Automations 页面确认：计划是周日 18:00 上海时间，仓库是 `main`，提示词与 `werden-stable-release.prompt.md` 一致。

`terraform.tfstate` 留在本机，不要提交。以后改提示词或计划，改这些文件后再 `terraform apply`。

技能还在技能 PR 里、尚未合入 `main` 时，定时任务会读不到技能并停止。上一版 OBS、官网、论坛或公告未完成时，任务也不会升新版本。

定时启动不等于授权。合并 PR、打 tag、发布 Release、上传 OBS，仍要用户在当轮明确授权。
