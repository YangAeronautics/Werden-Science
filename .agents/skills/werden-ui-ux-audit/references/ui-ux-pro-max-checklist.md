# ui-ux-pro-max-skill 10 类优先级 → 自动化检查映射

参考 `nextlevelbuilder/ui-ux-pro-max-skill` 的 10 类优先级与 Pre-Delivery Checklist，落到本仓库的 `scripts/ui-a11y-audit.mjs` + `scripts/ui-aesthetic-audit.mjs`。

| 优先级 | 类别 | 自动化检查项 | 实现位置 / 判据 |
| --- | --- | --- | --- |
| 1 | Accessibility（CRITICAL） | WCAG AA 对比度、图标按钮可访问名、表单标签、图片 `alt`、模态 Tab 焦点陷阱、reduced-motion | `ui-a11y-audit.mjs`：`auditA11yInPage`（解析 `rgb/rgba/color(srgb)/oklch/oklab`，含 alpha/多级 `opacity` 合成，4.5:1 / 3:1）；`use-modal-focus-trap.ts` + `checkFocusTrap` 真实 Tab 30–40 次（设置/首启/工坊复核，`escapes=0`）；静态检查 `prefers-reduced-motion` |
| 2 | Touch & Interaction | Web 24×24 指针目标（WCAG 2.5.8 间距例外）、禁用提示、加载/四态反馈 | `rectPassesSpacingException` / `circleOverlapsOther`：小于 24×24 时检查 24px 居中圆是否与相邻目标相交；忽略全视口模态遮罩关闭按钮；禁用按钮须有 `title` 说明；四态由逐屏采样 + 单测 |
| 3 | Performance | 布局稳定、无横向溢出、运行时异常/5xx、总览可复查 | 1024 窄屏 `scrollWidth <= innerWidth`；`pageErrors/5xx` 采集；分册拼图板 ≤1568px + 索引供定位 |
| 4 | Style Selection | OKLCH 语义令牌、Lucide 1.5px 线宽、禁 Emoji 结构性图标 | 静态扫描无 hex/rgba/`!important`/裸 `:root`；Lucide 计算 `stroke-width: 1.5px`；`emojiControls` 禁用 `Extended_Pictographic` |
| 5 | Layout & Responsive | 1440 / 1024 响应式、左栏 0 宽收起、行高一致、窄屏折行 | `ui-aesthetic-audit.mjs` 左栏三态、列表行高、窄屏溢出与按钮孤字检测 |
| 6 | Typography & Color | 正文字号 ≥12px、长段落行高 ≥1.3、9 皮肤 × 浅色/深色对比度 | `smallTexts` / `lineHeightIssues`（12px/16px≈1.33 属可读下限）；皮肤明暗令牌与深色论坛检查 |
| 7 | Animation | `prefers-reduced-motion` 降级覆盖、无 `!important` 动效覆盖 | `scanClientStaticSources` 检查 `hasReducedMotion`；`agent-ui-motion.css` / `topic-intake/style.css` 规则检查 |
| 8 | Forms & Feedback | 输入控件可见标签/`aria-label`、置灰说明、空态动作、错误反馈、焦点闭环 | `unlabeledControls`（仅 placeholder 不算标签）；逐屏置灰/空态动作/错误条检查 |
| 9 | Navigation Patterns | 左栏 7 入口、设置 11 页签、首启 4 阶段、弹窗焦点闭环与可逆退出 | `ui-coverage-tour.mjs` 动态枚举比对（7/7、4/4、11/11、7/10/9/3、退出重入残留 0）；焦点陷阱 3/3 |
| 10 | Charts & Data | 指标表头中文映射、原始英文键扫描、表格/内容溢出 | `METRIC_ZH` 映射 + `raw-metric-key` 扫描 + 表格溢出检测 |

## 误报排除与口径说明（先核对再判缺陷）

- **色值解析**：Chromium 在 `color-mix` / Tailwind 透明度下会输出 `oklab(...)` 或 `oklch(...)`；解析器已完整支持，不要回退为白色/透明猜测。
- **闭合 `<details>`**：隐藏内容在 Chromium 中可能仍有非零 rect；可见性判断排除闭合 `<details>` 内的非 `<summary>` 后代，但 `<summary>` 本身继续检查对比度与 24px 目标。
- **全屏遮罩关闭按钮**：模态遮罩的 `absolute inset-0` 按钮覆盖全视口（≥80% 视口宽高）时，不作为相邻可点击目标参与 24px 间距例外计算。
- **行高下限**：`text-xs` 默认 12px/16px≈1.33 属于紧凑可读，行高不足阈值设为 `<1.3`；更紧（<1.3）才判问题。
- **禁用控件**：`button:disabled` / `aria-disabled="true"` 不参与文本对比度与点击目标判定，但需有可见或因由提示（如 `title`）。
- **装饰节点**：`aria-hidden="true"` 的装饰图标/分隔符不参与文本对比度与目标审计。
- **WCAG 非文本对比豁免**：大面积纯图形/装饰不按正文对比度规则误报，只检查真实文本与交互语义。
- **外部依赖不可用**：外部社区索引 504、需真实 OIDC 登录/模型推理/论坛写操作无法自动闭环的项，标 `EXTERNAL_REQUIRED`；慢网断网四态动态故障注入、桌面宿主系统窗口控制栏等标 `NOT_RUN`。
