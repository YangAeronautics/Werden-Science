#!/usr/bin/env node
/**
 * Render the public install commands and prompts for one Stable version.
 * Every path uses the GitHub tag archive, which needs no git and stays updatable in the app.
 *
 * Usage:
 *   node scripts/install-instructions.mjs --version X.Y.Z --dsh-range RANGE --out-dir DIR
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function archiveSpec(version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error(`not a Stable version: ${version}`)
  return `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v${version}.tar.gz`
}

export function renderInstallInstructions(version, dshRange) {
  const spec = archiveSpec(version)
  const header = `安装来源：${spec}\n支持的 DSH 版本：${dshRange}（Windows x64）`
  const webPrompt = `请在我的 DSH Web 实例中安装 Werden Science 科研套件 v${version}。
${header}

先只读检查：
1. 确认我使用的是 DSH Web 实例，找到它实际使用的 profile（默认是 web）和实际 DSH 版本。不要动其他 profile。
2. 检查这个 profile 是否已安装 @werden-science/dsh-science。已安装就报告当前版本和来源并停下来问我，不要自动移除或升级。
3. 当前 DSH 不在支持范围内就停止并说明。不要使用任何版本豁免（CLI 的 allow-version/version-exemptions/revoke-version，或 plugin_manager 的 set_version_exemption）。

预检通过后，只用下面一条命令安装（把 <actual-profile> 替换为实际 profile）：
dsh plugin --profile <actual-profile> add ${spec}

约束：
- pnpm 必须在 PATH 上；缺少时停下并报告，不要全局安装。
- 不要手工修改 DSH 安装文件、profile 的 package.json、cordis.patch.yml、pnpm-workspace.yaml 或 node_modules。
- 不要换用其他来源或版本自行重试；报错时停止并报告最早的真实错误。
- 命令退出 0 不等于插件已生效。确认没有 skipping profile bundle / disabling profile plugin，插件行已启用。需要重启 dsh web 时说明并等待我操作，然后刷新浏览器。
- 重启后确认左下角出现“科研工作台”入口，并打开工作台确认首屏正常。无法验证时写成“已安装、尚未验证”。
- 出现构建脚本审批或权限失败时，报告具体包名和最早的真实错误，停下来问我。

报告：实际版本、来源、profile、当前 DSH 版本、执行的命令、已验证的结果、需要我手动完成的步骤和未验证项。
卸载命令：dsh plugin --profile <actual-profile> remove @werden-science/dsh-science
回滚需要另行安装上一个精确版本，不要删除我的科研数据。
`
  const desktopPrompt = `请在当前 DeepSeek Harness 桌面端中，使用宿主内置的 plugin_manager 或插件页（Plugins），把 Werden Science 科研套件 v${version} 安装到当前 Desktop profile。
${header}

先做只读检查：
1. 记录当前是否为官方 Desktop、当前 profile 名（通常是 desktop）以及实际 DSH 版本。
2. 用 plugin_manager 的 list_bundles 检查是否已安装 @werden-science/dsh-science。已安装就报告版本和来源并停下来问我，不要自动卸载、覆盖或升级。
3. 当前 DSH 不在支持范围内就停止并说明。不要修改 engines/peerDependencies，也不要申请任何版本豁免（plugin_manager 的 set_version_exemption，或 CLI 的 allow-version/version-exemptions/revoke-version）。

安装：
- 使用 plugin_manager 的 install_bundle，target 填上面的安装来源。需要权限审批时先向我说明并等待批准。
- 不要运行 dsh plugin --profile web，不要用 npm 安装的 dsh CLI 管理 desktop profile。
- 不要编辑 DSH 安装目录、profile 的 package.json、cordis.patch.yml、pnpm-workspace.yaml 或 node_modules。
- Desktop 自带 pnpm，不要全局安装 pnpm 或修改 npm/pnpm 配置。
- 当前会话没有 plugin_manager 时，停下来告诉我去插件页粘贴同一个安装来源。
- 不要换用其他来源或版本。

安装后：
- 按宿主返回的 application、nextStep 处理是否需要重启。
- 确认插件已启用，左下角出现“科研工作台”入口，并打开工作台确认首屏正常。
- 遇到构建脚本授权时，先列出具体包与原因并问我，不要批量放行。

最后汇报：实际版本与来源、profile、当前 DSH 版本、执行的操作、已验证的结果、需要我手动完成的步骤和未验证项。卸载方式是通过插件页或 plugin_manager 移除 @werden-science/dsh-science；回滚需要另行安装上一个精确版本，不要删除我的科研数据。未验证的事项不要写成成功。
`
  return {
    spec,
    webCli: `dsh plugin --profile web add ${spec}`,
    desktopCli: `& "$env:LOCALAPPDATA\\Programs\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd" plugin --profile desktop add ${spec}`,
    webPrompt,
    desktopPrompt,
  }
}

export function parseInstallInstructionsArgs(argv) {
  const options = {}
  const map = { '--version': 'version', '--dsh-range': 'dshRange', '--out-dir': 'outDir' }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--' && index === 0) continue
    const key = map[arg]
    if (!key) throw new Error(`Unknown argument "${arg}"`)
    const next = argv[index + 1]
    if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
    options[key] = next
    index += 1
  }
  if (!options.version || !options.dshRange || !options.outDir) throw new Error('--version --dsh-range --out-dir are required')
  return options
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseInstallInstructionsArgs(process.argv.slice(2))
    const rendered = renderInstallInstructions(options.version, options.dshRange)
    const outDir = resolve(options.outDir)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'install-commands.json'), `${JSON.stringify({ spec: rendered.spec, webCli: rendered.webCli, desktopCli: rendered.desktopCli }, null, 2)}\n`, 'utf8')
    writeFileSync(join(outDir, 'prompt-web.txt'), rendered.webPrompt, 'utf8')
    writeFileSync(join(outDir, 'prompt-desktop.txt'), rendered.desktopPrompt, 'utf8')
    console.log(`[PASS] install instructions written to ${outDir}`)
  } catch (error) {
    console.error(`[FAIL] install-instructions: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
