resource "cursor_platform_workflow" "werden_stable_release" {
  name        = "Werden-Science weekly Stable release"
  description = "Every Sunday 18:00 Asia/Shanghai, start the Werden-Science Stable release skill. Cron is UTC, so the schedule is 0 10 * * 0."
  scope       = "user"
  enabled     = true

  prompt         = file("${path.module}/../werden-stable-release.prompt.md")
  memory_enabled = true

  git_repo              = "github.com/YangAeronautics/Werden-Science"
  git_branch            = "main"
  environment_public_id = "45120cbb-ff55-11f1-88af-d6c969ff3bb3"

  trigger = [
    {
      cron = {
        schedule = "0 10 * * 0"
      }
    }
  ]

  action = [
    {
      git_pr = {}
    }
  ]
}
