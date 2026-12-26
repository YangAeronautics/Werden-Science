; =============================================================================
; Werden Science 安装程序 · 简体中文文案
; 由 WerdenScienceSetup.nsi 以 !include /CHARSET=UTF8 引入，必须保存为 UTF-8。
; 文案依据 01-installer-design.md §2.4（界面文案）与 §6.2（退出码）。
; 依赖：在 MUI_LANGUAGE "SimpChinese" 之后引入；PRODUCT_VERSION 已定义。
; =============================================================================

; ---------------------------------------------------------------------------
; 产品与版本信息
; ---------------------------------------------------------------------------
!define WS_PRODUCT_NAME     "Werden Science 科研智能体"
!define WS_BRANDING         "准有科技 · Werden Science ${PRODUCT_VERSION}"
!define WS_VI_PRODUCT_NAME  "Werden Science 科研智能体安装程序"
!define WS_VI_COMPANY       "准有科技有限公司"
!define WS_VI_COPYRIGHT     "Copyright (c) 准有科技有限公司. Werden Science 以 MIT 许可证发布；随附的 DeepSeek Harness 以 MIT 许可证再分发。"
!define WS_VI_DESCRIPTION   "安装 DeepSeek 官方 DeepSeek Harness 桌面版及 Werden Science 科研智能体插件。Werden Science 是独立第三方插件，与 DeepSeek 无关联，不代表 DeepSeek 官方背书。"

; ---------------------------------------------------------------------------
; 欢迎页
; ---------------------------------------------------------------------------
LangString STR_WELCOME_TITLE ${LANG_SIMPCHINESE} "Werden Science 科研智能体安装向导"
LangString STR_WELCOME_TEXT  ${LANG_SIMPCHINESE} "本向导会先安装 DeepSeek 官方的 DeepSeek Harness 桌面版，再装好 Werden Science 科研智能体。$\r$\n$\r$\n所需文件都已包含在安装包里，全程不需要联网下载。安装大约需要 2.4 GB 磁盘空间和几分钟时间。$\r$\n$\r$\nDeepSeek Harness 是杭州深度求索人工智能基础技术研究有限公司的产品。Werden Science 是准有科技开发的独立第三方插件，不代表 DeepSeek 官方背书。$\r$\n$\r$\n点击「下一步」继续。"

; ---------------------------------------------------------------------------
; 许可页
; ---------------------------------------------------------------------------
LangString STR_LICENSE_BOTTOM   ${LANG_SIMPCHINESE} "上面是 Werden Science 的 MIT 许可证。DeepSeek Harness 的 MIT 许可证、第三方组件许可清单与 NSIS 许可证，安装后可在安装目录的 licenses 文件夹中查看。"
LangString STR_LICENSE_CHECKBOX ${LANG_SIMPCHINESE} "我已阅读并同意上述许可条款"

; ---------------------------------------------------------------------------
; 安装进度
; ---------------------------------------------------------------------------
LangString STR_EXTRACTING       ${LANG_SIMPCHINESE} "正在准备安装文件…"
LangString STR_RUNNING          ${LANG_SIMPCHINESE} "正在安装，请稍候…"
LangString STR_CLEANING         ${LANG_SIMPCHINESE} "正在清理临时安装文件…"
LangString STR_ERR_INSTDIR_WRITE ${LANG_SIMPCHINESE} "无法写入安装目录。"

; ---------------------------------------------------------------------------
; 启动前检查（弹窗）
; ---------------------------------------------------------------------------
LangString STR_ERR_ALREADY_RUNNING ${LANG_SIMPCHINESE} "已有一个 Werden Science 安装或卸载程序正在运行。请等它结束后再试。（退出码 10）"
LangString STR_ERR_NOT_X64         ${LANG_SIMPCHINESE} "此安装包只支持 64 位（x64）Windows，当前系统不受支持。（退出码 20）"

; ---------------------------------------------------------------------------
; 完成页
; ---------------------------------------------------------------------------
LangString STR_FINISH_OK_TITLE   ${LANG_SIMPCHINESE} "安装完成！"
LangString STR_FINISH_OK_TEXT    ${LANG_SIMPCHINESE} "安装完成！在 DeepSeek Harness 左下角点击「科研工作台」即可开始。"
LangString STR_FINISH_FAIL_TITLE ${LANG_SIMPCHINESE} "安装没有完成"
LangString STR_FAIL_HINT         ${LANG_SIMPCHINESE} "可以重新运行安装程序重试。如果问题仍然存在，请把日志文件夹里的最新日志发给我们。"
LangString STR_EXIT_CODE_LABEL   ${LANG_SIMPCHINESE} "退出码："
LangString STR_LINK_OPEN_LOGS    ${LANG_SIMPCHINESE} "打开日志文件夹"
LangString STR_LINK_VIEW_LOG     ${LANG_SIMPCHINESE} "查看安装日志"

; ---------------------------------------------------------------------------
; 退出码一句话原因（§6.2）
; ---------------------------------------------------------------------------
LangString STR_REASON_0       ${LANG_SIMPCHINESE} "操作成功。"
LangString STR_REASON_1       ${LANG_SIMPCHINESE} "已取消安装。"
LangString STR_REASON_10      ${LANG_SIMPCHINESE} "已有一个安装程序正在运行。"
LangString STR_REASON_20      ${LANG_SIMPCHINESE} "当前系统不受支持，需要 64 位 Windows。"
LangString STR_REASON_21      ${LANG_SIMPCHINESE} "磁盘空间不足，需要约 2.4 GB 可用空间。"
LangString STR_REASON_30      ${LANG_SIMPCHINESE} "安装文件已损坏，请重新下载安装包。"
LangString STR_REASON_31      ${LANG_SIMPCHINESE} "内置的 DeepSeek Harness 安装程序校验失败，请重新下载安装包。"
LangString STR_REASON_40      ${LANG_SIMPCHINESE} "DeepSeek Harness 安装没有成功完成，或已被取消。"
LangString STR_REASON_41      ${LANG_SIMPCHINESE} "已安装的 DeepSeek Harness 版本尚未经过科研智能体验证，已按你的选择停止安装。"
LangString STR_REASON_50      ${LANG_SIMPCHINESE} "DeepSeek Harness 首次启动初始化没有完成。请手动打开一次 DeepSeek Harness 后重试。"
LangString STR_REASON_51      ${LANG_SIMPCHINESE} "DeepSeek Harness 仍在运行。请从托盘完全退出 DeepSeek Harness 后重试。"
LangString STR_REASON_60      ${LANG_SIMPCHINESE} "科研智能体插件安装失败。"
LangString STR_REASON_61      ${LANG_SIMPCHINESE} "科研智能体插件安装后检查未通过。"
LangString STR_REASON_62      ${LANG_SIMPCHINESE} "插件升级失败，且没能恢复到原来的版本。日志里有手动恢复的步骤。"
LangString STR_REASON_70      ${LANG_SIMPCHINESE} "科研智能体已经可以使用，但没能写入卸载信息。"
LangString STR_REASON_99      ${LANG_SIMPCHINESE} "发生了未预期的错误。"
LangString STR_REASON_UNKNOWN ${LANG_SIMPCHINESE} "发生了未知错误。"

; ---------------------------------------------------------------------------
; 卸载程序
; ---------------------------------------------------------------------------
LangString STR_UN_CONFIRM_TOP     ${LANG_SIMPCHINESE} "将从 DeepSeek Harness 中移除 Werden Science 科研智能体插件，并删除本安装程序的文件。不会卸载 DeepSeek Harness，也不会删除你的科研数据。请先退出 DeepSeek Harness。"
LangString STR_UN_RUNNING         ${LANG_SIMPCHINESE} "正在卸载 Werden Science 科研智能体，请稍候…"
LangString STR_UN_SCRIPT_MISSING  ${LANG_SIMPCHINESE} "找不到卸载脚本，安装目录可能已损坏。"
LangString STR_UN_OK_TITLE        ${LANG_SIMPCHINESE} "卸载完成"
LangString STR_UN_OK_TEXT         ${LANG_SIMPCHINESE} "Werden Science 科研智能体已卸载。DeepSeek Harness 与你的科研数据都已保留。$\r$\n$\r$\n如需卸载 DeepSeek Harness，请到 系统设置 → 应用 中自行卸载。"
LangString STR_UN_LINK_APPS       ${LANG_SIMPCHINESE} "打开 系统设置 → 应用"
LangString STR_UN_FAIL_TITLE      ${LANG_SIMPCHINESE} "卸载没有完成"
LangString STR_UN_FAIL_HINT       ${LANG_SIMPCHINESE} "请退出 DeepSeek Harness 后重新运行卸载程序。"
