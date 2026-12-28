# OpenScience · 课题与会话 Demo

在仓库根目录运行 `node scripts/build-client-bundles.mjs` 生成组件样式，然后：

```sh
node docs/design/agent-ui-shell-demo/build.mjs
node docs/design/agent-ui-shell-demo/serve.mjs
```

- [工作台](http://127.0.0.1:8791/)：左栏保留四个全局入口，「会话库」在下面的历史区。收起后用档案盒图标进入；从画布也能直接进入。
- [全部课题](http://127.0.0.1:8791/#projects)：独立页面。搜索名称、问题、ID 或已关联的目录名，切换名称/时间排序。点课题只列出它自己的会话，此时不渲染工作台左栏、画布切换条、预设和详情栏。
- [新建课题](http://127.0.0.1:8791/#wizard)：所有创建入口共用一个 Agent-UI `Dialog`。名称必填，源文件夹可选。用系统选择器反复添加，保存前可逐条移除。取消不创建，保存失败保留输入。保存成功后进入该课题的会话页，新课题没有预置会话。
- [会话库](http://127.0.0.1:8791/#library)：`SessionList` 和 `SessionTranscript` 使用合成数据。切换来源、搜索和选中条目会同步更新正文。关联到课题后仅存示例 ID，以 `SessionRow` 展示，不会复制成课题内会话。
- [客户端](http://127.0.0.1:8791/#brands)：`AgentBrandBoard` 检索与分类。对话、画布、素材、能力展示不连接 DSH。
- [工作区与存储](http://127.0.0.1:8791/#storage)：工作台左下角、课题页或会话页右上角的「设置」打开同一预览。悬停或聚焦 OpenScience 可查看共享工作区；已选课题时，点「管理」可编辑该课题的源文件夹。

## 工作目录（仅预览）

[设计提案](../../architecture/science-storage-layout.md)建议新安装使用 `~/.dsh/data/werden-science/workspace` 作为所有科研会话的共同工作区。用户数据在工作区内的 `.werden/`；原生会话历史留在 DSH，默认是 `~/.dsh/sessions`，不再复制。展开各项可查看内容、管理方和备份范围。

打开设置会记住所在页面，浏览器后退或关闭时回到原处。从设置进入「管理源文件夹」时，取消或保存后仍回到原来的存储预览，保留路径格式和已展开的说明。当前会话、输入草稿和会话库筛选在开关弹窗时保留；刷新仍会清除未保存的草稿。可直接打开 [带示例会话的目录预览](http://127.0.0.1:8791/#storage?project=t-heat&session=s-1)。

切换 Windows、macOS / Linux 和自定义主目录只改变示例路径的显示与复制文本。浏览器不解析本机路径、不读取 DSH 主目录，也不新建或迁移任何目录。这里不能确认真实工作区创建时间，故不显示。

## 源文件夹和保存范围

创建和管理共用一次提交：写入本浏览器、当前站点的 IndexedDB 成功后才更新界面。支持 File System Access 的浏览器保留只读目录句柄，用 `isSameEntry()` 区分同名目录；原生授权随浏览器策略而定，保存引用不保证持续授权。浏览器不支持持久句柄时可通过目录输入记录顶层目录名，列表会标识「仅记录目录名」，同名按一个引用处理。不存绝对路径，不读取正文、不上传，不改变 DSH 工作区。清理站点数据会清除本地课题和关联。

创建后可以在课题会话页添加、移除源文件夹。只改引用，不对电脑里的文件做写入或删除。取消编辑保留原关联。会话和目录按课题隔离。页面使用 `mono` 深色语义令牌；弹层在同一 `[data-werden-ui]` 根下。

## 检查

```sh
pnpm exec tsc -p docs/design/agent-ui-shell-demo/tsconfig.json
node --test docs/design/agent-ui-shell-demo/verify-projects.mjs
```

测试使用合成目录和存储替身。系统目录选择器仍要由本人确认，不自动授予权限。真实本机历史仍在原 `topic-workspace-prototype` 服务中，由它自己的同源许可控制，两站点不共享浏览器数据库。
