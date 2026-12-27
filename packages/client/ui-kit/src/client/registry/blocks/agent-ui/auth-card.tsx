"use client"

import * as React from "react"
import {
  CircleAlertIcon,
  CircleMinusIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  LogInIcon,
  LogOutIcon,
  MailCheckIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  UserRoundIcon,
} from "lucide-react"

import { useMotionConfig } from "../../hooks/use-motion-config.ts"
import { cn } from "../../lib/utils.ts"
import { Button } from "../../ui/button.tsx"
import { Checkbox } from "../../ui/checkbox.tsx"
import { Input } from "../../ui/input.tsx"
import { InputOtp } from "../../ui/input-otp.tsx"
import { Label } from "../../ui/label.tsx"
import { SocialButton } from "../../ui/social-button.tsx"
import { SOCIAL_PROVIDERS, type SocialProvider } from "../../ui/social-providers.ts"
import { useDirection } from "../../ui/direction.tsx"

/**
 * Sign-in, sign-up and one-time-code card.
 * `media` turns it into a split layout that collapses with the container,
 * not the viewport, so a 560px / 375px booth keeps the form alone.
 */

export type AuthLayout = "stacked" | "inline" | "grid"
export type AuthMode = "signin" | "signup" | "verify"

export interface AuthCardProps {
  mode?: AuthMode
  /** Verify only: address the code was sent to. */
  email?: string
  codeLength?: number
  onComplete?: (code: string) => void
  onResend?: () => void
  layout?: AuthLayout
  providers?: SocialProvider[]
  title?: React.ReactNode
  description?: React.ReactNode
  media?: React.ReactNode
  logo?: React.ReactNode
  centered?: boolean
  /** Sign-up only: adds a confirm-password field. */
  confirmPassword?: boolean
  footnote?: React.ReactNode
  onSubmit?: (data: FormData) => void
  onProvider?: (provider: SocialProvider) => void
  /** Footer link. Ignored when `onSwitch` is set. */
  switchHref?: string
  onSwitch?: () => void
  forgotHref?: string
  onForgot?: () => void
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6
  className?: string
}

const COPY: Record<
  AuthMode,
  { title: string; description: string; cta: string; switchLead: string; switchAction: string }
> = {
  signin: {
    title: "欢迎回来",
    description: "登录后从上次离开的地方继续。",
    cta: "登录",
    switchLead: "还没有账号？",
    switchAction: "创建账号",
  },
  signup: {
    title: "创建账号",
    description: "几分钟内开始搭建你的智能体工作台。",
    cta: "创建账号",
    switchLead: "已经有账号？",
    switchAction: "去登录",
  },
  verify: {
    title: "查收验证码",
    description: "输入我们发送的验证码以完成登录。",
    cta: "验证并继续",
    switchLead: "没有收到验证码？",
    switchAction: "重新发送",
  },
}

const HEADING_TAG = {
  1: "h1",
  2: "h2",
  3: "h3",
  4: "h4",
  5: "h5",
  6: "h6",
} as const satisfies Record<NonNullable<AuthCardProps["headingLevel"]>, keyof React.JSX.IntrinsicElements>

export function AuthCard({
  mode = "signin",
  email,
  codeLength = 6,
  onComplete,
  onResend,
  layout = "stacked",
  providers = ["google", "apple", "github"],
  title,
  description,
  media,
  logo,
  centered = false,
  confirmPassword = false,
  footnote,
  onSubmit,
  onProvider,
  switchHref,
  onSwitch,
  forgotHref,
  onForgot,
  headingLevel = 1,
  className,
}: AuthCardProps) {
  const TitleHeading = HEADING_TAG[headingLevel]
  const rememberId = React.useId()
  const [remember, setRemember] = React.useState(true)
  const [code, setCode] = React.useState("")
  const copy = COPY[mode]
  const signup = mode === "signup"
  const verify = mode === "verify"

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (verify) data.set("code", code)
    if (!signup && !verify) data.set("remember", remember ? "on" : "")
    onSubmit?.(data)
  }

  const mark =
    logo ??
    (verify ? <MailCheckIcon className="size-8 text-foreground" aria-hidden /> : null)

  const body = (
    <>
      {mark ? (
        <div className={cn("mb-5 flex", centered ? "justify-center" : "justify-start")}>{mark}</div>
      ) : null}

      <div className={cn("flex flex-col gap-1.5", centered && "text-center")}>
        <TitleHeading className="text-xl font-semibold tracking-tight text-foreground">
          {title ?? copy.title}
        </TitleHeading>
        <p className="text-sm text-muted-foreground">
          {description ??
            (verify && email ? (
              <>
                输入发送至 <span className="font-medium text-foreground">{email}</span> 的验证码以完成登录。
              </>
            ) : (
              copy.description
            ))}
        </p>
      </div>

      <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
        {verify ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">验证码</span>
            <InputOtp
              value={code}
              onChange={setCode}
              {...(onComplete ? { onComplete } : {})}
              length={codeLength}
              {...(codeLength % 2 === 0 ? { groupEvery: codeLength / 2 } : {})}
              aria-label="验证码"
            />
          </div>
        ) : null}

        {signup ? (
          <AuthField name="name" label="姓名" placeholder="林夏" autoComplete="name" required />
        ) : null}

        {verify ? null : (
          <AuthField
            name="email"
            type="email"
            label="邮箱"
            placeholder="you@company.com"
            autoComplete="email"
            {...(signup ? { hint: "只用于联系你，不会对外分享。" } : {})}
            required
          />
        )}

        {verify ? null : (
          <>
            <AuthField
              name="password"
              type="password"
              label="密码"
              placeholder={signup ? "至少 8 位" : "输入密码"}
              autoComplete={signup ? "new-password" : "current-password"}
              required
            />
            {signup && confirmPassword ? (
              <AuthField
                name="confirmPassword"
                type="password"
                label="确认密码"
                placeholder="再输入一次密码"
                autoComplete="new-password"
                required
              />
            ) : null}
          </>
        )}

        {signup || verify ? null : (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id={rememberId}
                checked={remember}
                onCheckedChange={(checked) => setRemember(checked === true)}
              />
              <Label htmlFor={rememberId} className="text-sm font-normal">
                记住我
              </Label>
            </div>
            {onForgot || (forgotHref && forgotHref !== "#") ? (
              <TextAction
                {...(forgotHref && forgotHref !== "#" ? { href: forgotHref } : {})}
                {...(onForgot ? { onClick: onForgot } : {})}
              >
                忘记密码？
              </TextAction>
            ) : null}
          </div>
        )}

        <Button type="submit" className="w-full">
          {copy.cta}
        </Button>

        {signup && !footnote ? (
          <p className="text-xs text-muted-foreground">创建账号即表示你同意服务条款与隐私政策。</p>
        ) : null}
      </form>

      {!verify && providers.length > 0 ? (
        <>
          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="shrink-0 text-xs text-muted-foreground">或使用以下方式继续</span>
            <div className="h-px flex-1 bg-border" />
          </div>
          <div
            className={cn(
              layout === "stacked" && "flex flex-col gap-2.5",
              layout === "inline" && "flex flex-wrap justify-center gap-2",
              layout === "grid" && "grid grid-flow-col auto-cols-fr gap-2.5"
            )}
          >
            {providers.map((provider) => (
              <SocialButton
                key={provider}
                brand={provider}
                appearance="white"
                iconOnly={layout !== "stacked"}
                fullWidth={layout === "stacked"}
                {...(layout === "grid" ? { className: "w-full" } : {})}
                aria-label={`使用 ${SOCIAL_PROVIDERS[provider].label} 继续`}
                onClick={() => onProvider?.(provider)}
              >
                {`使用 ${SOCIAL_PROVIDERS[provider].label} 继续`}
              </SocialButton>
            ))}
          </div>
        </>
      ) : null}

      {verify ? (
        onResend ? (
          <p className="mt-6 text-center text-sm text-muted-foreground">
            {copy.switchLead}{" "}
            <TextAction onClick={onResend}>{copy.switchAction}</TextAction>
          </p>
        ) : null
      ) : onSwitch || (switchHref && switchHref !== "#") ? (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          {copy.switchLead}{" "}
          <TextAction
            {...(!onSwitch && switchHref ? { href: switchHref } : {})}
            {...(onSwitch ? { onClick: onSwitch } : {})}
          >
            {copy.switchAction}
          </TextAction>
        </p>
      ) : null}
    </>
  )

  return (
    <div
      data-slot="block-auth-card"
      className={cn("@container/auth flex w-full flex-col items-center gap-4", !media && "mx-auto max-w-md", className)}
    >
      <div
        className={cn(
          "grid w-full overflow-hidden rounded-3xl border border-border bg-card text-card-foreground shadow-sm",
          media && "@3xl/auth:grid-cols-2"
        )}
      >
        <div
          className="flex min-w-0 flex-col"
          style={{ padding: "var(--card-padding)" }}
        >
          {body}
        </div>
        {media ? (
          <div className="relative hidden min-h-72 bg-muted @3xl/auth:block">{media}</div>
        ) : null}
      </div>
      {footnote ? (
        <p className="max-w-lg text-center text-xs text-muted-foreground">{footnote}</p>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* OIDC account card                                                          */
/* -------------------------------------------------------------------------- */

export type OidcAccountPhase = "unauthenticated" | "pending" | "authenticated" | "error"

export interface OidcAccountUser {
  displayName: string
  email: string
  emailVerified: boolean
  username?: string | null
}

export interface OidcAccountError {
  code: string
  message: string
  cancelled?: boolean
}

/** Four-state standard OIDC account snapshot. Structurally matches `ResearchOidcState`; never carries tokens. */
export interface OidcAccountState {
  phase: OidcAccountPhase
  user?: OidcAccountUser
  error?: OidcAccountError
  /** Present only while pending, so the UI can reopen the same authorization request. */
  authorizationUrl?: string | null
  /** Host capability: controls the login/register copy and the 「注册科研账号」 entry. */
  registrationEnabled?: boolean
  /** Host capability: reserved phone verification entry; hidden unless explicitly enabled. */
  phoneVerificationEnabled?: boolean
  accountConsoleUrl?: string
  issuer?: string
  startedAt?: string | null
  expiresAt?: string | null
}

export interface OidcAccountCardActions {
  onOidcLogin?: () => Promise<void>
  /** Starts the host-side OIDC registration flow (PKCE through the system browser). */
  onOidcRegister?: () => Promise<void>
  onOidcCancel?: () => Promise<void>
  onLogout?: () => Promise<void>
  /** Re-reads the host OIDC account snapshot without changing credentials or billing state. */
  onRefresh?: () => Promise<void>
}

export interface OidcAccountCardProps {
  oidc?: OidcAccountState | null
  actions?: OidcAccountCardActions
  /** `full` renders a bordered card (settings / dialog); `compact` centers the content (first-run step). */
  variant?: "full" | "compact"
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6
  onSkip?: () => void
  skipLabel?: string
  /** Primary button label in the unauthenticated state; defaults to login-only unless registration is enabled. */
  loginLabel?: string
  /** Shown only in the authenticated state (first-run continue action). */
  onContinue?: () => void
  continueLabel?: string
  className?: string
}

/** Maps host error codes to user language; technical codes stay in logs/snapshots, never in the main message. */
function userFacingOidcError(error: OidcAccountError | undefined): string {
  switch (error?.code) {
    case "OIDC_DISCOVERY_FAILED":
    case "OIDC_CALLBACK_ERROR":
    case "OIDC_CALLBACK_PORT_IN_USE":
    case "OIDC_NOT_AVAILABLE":
      return "科研账号服务暂时不可用，请稍后重试。"
    case "OIDC_SESSION_EXPIRED":
    case "OIDC_REFRESH_FAILED":
      return "登录已过期，请重新登录。"
    case "OIDC_STORAGE_FAILED":
      return "无法保存登录状态，请稍后重试。"
    case "OIDC_TIMEOUT":
      return "等待登录超时，请重试。"
    default:
      return "登录未完成，请重试。"
  }
}

const OIDC_CANCELLED_MESSAGE = "登录已取消，可随时重新登录。"

/**
 * Standard OIDC research-account entry with the four UI states:
 * unauthenticated → pending (waiting for the system browser) → authenticated → failed/cancelled.
 *
 * Cancellation is rendered as a neutral result (`data-phase="cancelled"`, `role="status"`, no destructive colour),
 * failures show user-facing copy mapped from `OIDC_*` codes, and logout goes through a confirmation dialog that
 * spells out its scope before clearing host credentials. It never renders an email/password form or a `#` link;
 * tokens stay in the host's credential store.
 */
export function OidcAccountCard({
  oidc,
  actions,
  variant = "full",
  headingLevel = 3,
  onSkip,
  skipLabel = "暂不登录，沿用 DSH 已有模型",
  loginLabel,
  onContinue,
  continueLabel = "继续",
  className,
}: OidcAccountCardProps) {
  const [busy, setBusy] = React.useState<"login" | "register" | "cancel" | "logout" | "refresh" | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [confirmLogout, setConfirmLogout] = React.useState(false)
  const logoutTitleId = React.useId()
  const logoutDescId = React.useId()
  const TitleHeading = HEADING_TAG[headingLevel]
  const phase: OidcAccountPhase = oidc?.phase ?? "unauthenticated"
  const compact = variant === "compact"
  const registrationEnabled = oidc?.registrationEnabled === true
  const effectiveLoginLabel = loginLabel ?? (registrationEnabled ? "登录 / 注册科研账号" : "登录科研账号")
  const phoneVerificationEnabled = oidc?.phoneVerificationEnabled === true
  const cancelled = phase === "error" && oidc?.error?.cancelled === true

  React.useEffect(() => {
    setActionError(null)
  }, [oidc?.phase])

  React.useEffect(() => {
    if (phase !== "authenticated") setConfirmLogout(false)
  }, [phase])

  React.useEffect(() => {
    if (!confirmLogout) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // Esc belongs to the confirmation dialog only: consume it in the capture phase so an enclosing
      // settings/first-run dialog does not close as a side effect. While logout is busy, keep it open.
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (busy === null) setConfirmLogout(false)
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [confirmLogout, busy])

  const run = async (
    kind: "login" | "register" | "cancel" | "logout" | "refresh",
    action?: () => Promise<void>
  ) => {
    if (!action || busy) return
    setBusy(kind)
    setActionError(null)
    try {
      await action()
      if (kind === "logout") setConfirmLogout(false)
    } catch (error) {
      void error
      setActionError(
        kind === "login"
          ? "登录未完成，请稍后重试。"
          : kind === "register"
            ? "注册未完成，请稍后重试。"
            : kind === "cancel"
              ? "取消登录失败，请稍后重试。"
              : kind === "refresh"
                ? "刷新失败，请稍后重试。"
                : "退出未完成，请稍后重试。"
      )
    } finally {
      setBusy(null)
    }
  }

  const openExternal = (url: string | null | undefined) => {
    if (!url || url === "#") return
    window.open(url, "_blank", "noopener,noreferrer")
  }

  const rootClassName = cn(
    "@container/oidc flex w-full flex-col gap-3",
    !compact && "rounded-2xl border border-border/70 bg-card p-4 text-card-foreground",
    compact && "items-center text-center",
    className,
  )

  const skipButton = onSkip ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={busy !== null}
      data-slot="oidc-skip-button"
      onClick={onSkip}
    >
      {skipLabel}
    </Button>
  ) : null

  const actionNotice = actionError ? (
    <p
      role="alert"
      data-slot="oidc-action-error"
      className="w-full rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-left text-xs text-destructive"
    >
      {actionError}
    </p>
  ) : null

  const registerButton = registrationEnabled ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy !== null || !actions?.onOidcRegister}
      data-slot="oidc-register-button"
      aria-busy={busy === "register" ? true : undefined}
      onClick={() => void run("register", actions?.onOidcRegister)}
    >
      {busy === "register" ? (
        <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <ExternalLinkIcon className="size-3.5" aria-hidden />
      )}
      {busy === "register" ? "正在打开浏览器…" : "注册科研账号"}
    </Button>
  ) : null

  const phoneEntry = phoneVerificationEnabled ? (
    <div
      data-slot="oidc-phone-verification"
      className={cn("flex w-full flex-col gap-1", compact ? "items-center" : "items-start")}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled
        aria-disabled="true"
        data-slot="oidc-phone-entry"
      >
        手机验证码注册/登录
      </Button>
      <p data-slot="oidc-phone-entry-hint" className="text-xs text-muted-foreground">
        当前仅支持邮箱注册与验证
      </p>
    </div>
  ) : null

  if (phase === "authenticated") {
    const displayName = oidc?.user?.displayName || "已登录科研账号"
    const email = oidc?.user?.email || ""
    const verified = oidc?.user?.emailVerified === true
    const consoleUrl = oidc?.accountConsoleUrl
    const initial = Array.from(displayName.trim())[0] ?? "科"
    return (
      <div data-slot="oidc-account-card" data-phase="authenticated" className={rootClassName}>
        <div className={cn("flex w-full items-start gap-3", compact && "justify-center text-left")}>
          <span
            aria-hidden
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/12 text-sm font-semibold text-primary"
          >
            {initial}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <TitleHeading className="truncate text-base font-semibold tracking-tight text-foreground">
                {displayName}
              </TitleHeading>
              <span
                data-slot="oidc-verify-badge"
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                  verified ? "bg-success/12 text-success" : "bg-warning/12 text-warning",
                )}
              >
                {verified ? (
                  <ShieldCheckIcon className="size-3" aria-hidden />
                ) : (
                  <CircleAlertIcon className="size-3" aria-hidden />
                )}
                {verified ? "已验证" : "未验证"}
              </span>
            </div>
            <p data-slot="oidc-account-email" className="truncate text-sm text-muted-foreground">
              {email || "未提供邮箱"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">已登录科研账号 · 只读资料来自科研账号</p>
          </div>
        </div>

        {actionNotice}

        <div className={cn("flex w-full flex-wrap items-center gap-2", compact && "justify-center")}>
          {!verified && consoleUrl ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="oidc-verify-email"
              onClick={() => openExternal(consoleUrl)}
            >
              <MailCheckIcon className="size-3.5" aria-hidden />
              去验证邮箱
            </Button>
          ) : null}
          {consoleUrl ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="oidc-manage-account"
              onClick={() => openExternal(consoleUrl)}
            >
              管理科研账号（账户控制台）↗
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null || !actions?.onRefresh}
            data-slot="oidc-refresh-button"
            aria-busy={busy === "refresh" ? true : undefined}
            onClick={() => void run("refresh", actions?.onRefresh)}
          >
            <RefreshCwIcon
              className={cn("size-3.5", busy === "refresh" && "animate-spin motion-reduce:animate-none")}
              aria-hidden
            />
            刷新账号状态
          </Button>
          {actions?.onLogout ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              data-slot="oidc-logout"
              onClick={() => {
                setActionError(null)
                setConfirmLogout(true)
              }}
            >
              <LogOutIcon className="size-3.5" aria-hidden />
              退出科研账号
            </Button>
          ) : null}
          {onContinue ? (
            <Button type="button" size="sm" data-slot="oidc-continue" onClick={onContinue}>
              {continueLabel}
            </Button>
          ) : null}
        </div>

        {confirmLogout ? (
          <div
            data-slot="oidc-logout-confirm-backdrop"
            className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/35 p-4 backdrop-blur-xs"
          >
            <button
              type="button"
              aria-label="关闭退出确认"
              className="absolute inset-0 cursor-default"
              onClick={() => {
                if (busy === null) setConfirmLogout(false)
              }}
            />
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={logoutTitleId}
              aria-describedby={logoutDescId}
              data-slot="oidc-logout-confirm"
              className="relative z-10 flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-xl"
            >
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                >
                  <LogOutIcon className="size-4" />
                </span>
                <h3 id={logoutTitleId} className="text-base font-semibold tracking-tight text-foreground">
                  退出科研账号？
                </h3>
              </div>
              <ul
                id={logoutDescId}
                className="flex list-disc flex-col gap-1.5 pl-4 text-xs leading-relaxed text-muted-foreground"
              >
                <li>清除本机 DSH 中保存的科研账号凭据。</li>
                <li>按当前配置结束科研账号会话（系统浏览器模式下会打开账号退出页）。</li>
                <li>论坛本地会话由 Flarum 标准登出流程处理，不承诺所有端即时退出。</li>
                <li>本地文件与科研数据不受影响。</li>
              </ul>
              {actionError ? (
                <p
                  role="alert"
                  data-slot="oidc-logout-error"
                  className="rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {actionError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-slot="oidc-logout-cancel"
                  disabled={busy !== null}
                  onClick={() => setConfirmLogout(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  data-slot="oidc-logout-confirm-button"
                  disabled={busy !== null}
                  onClick={() => void run("logout", actions?.onLogout)}
                >
                  {busy === "logout" ? "正在退出…" : "确认退出"}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  if (phase === "pending") {
    return (
      <div data-slot="oidc-account-card" data-phase="pending" className={rootClassName} role="status" aria-live="polite">
        <div className={cn("flex flex-col gap-1.5", compact && "items-center")}>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
              <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            </span>
            <TitleHeading className="text-base font-semibold tracking-tight text-foreground">
              等待浏览器登录…
            </TitleHeading>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            已在系统浏览器打开科研账号登录页。完成登录后这里会自动更新；若浏览器没有打开，可重新打开或取消。
          </p>
        </div>
        {actionNotice}
        <div className={cn("flex w-full flex-wrap items-center gap-2", compact && "justify-center")}>
          {oidc?.authorizationUrl ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="oidc-reopen-browser"
              onClick={() => openExternal(oidc.authorizationUrl)}
            >
              <ExternalLinkIcon className="size-3.5" aria-hidden />
              重新打开浏览器
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy !== null || !actions?.onOidcCancel}
            data-slot="oidc-cancel-button"
            onClick={() => void run("cancel", actions?.onOidcCancel)}
          >
            {busy === "cancel" ? "正在取消…" : "取消登录"}
          </Button>
        </div>
      </div>
    )
  }

  if (phase === "error" && cancelled) {
    return (
      <div
        data-slot="oidc-account-card"
        data-phase="cancelled"
        className={rootClassName}
        role="status"
        aria-live="polite"
      >
        <div className={cn("flex flex-col gap-1.5", compact && "items-center")}>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <CircleMinusIcon className="size-4" aria-hidden />
            </span>
            <TitleHeading className="text-base font-semibold tracking-tight text-foreground">
              已取消登录
            </TitleHeading>
          </div>
          <p data-slot="oidc-cancelled-message" className="text-sm leading-relaxed text-muted-foreground">
            {OIDC_CANCELLED_MESSAGE}
          </p>
        </div>
        {actionNotice}
        <div className={cn("flex w-full flex-wrap items-center gap-2", compact && "justify-center")}>
          <Button
            type="button"
            size="sm"
            disabled={busy !== null || !actions?.onOidcLogin}
            data-slot="oidc-login-button"
            onClick={() => void run("login", actions?.onOidcLogin)}
          >
            {busy === "login" ? (
              <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <LogInIcon className="size-3.5" aria-hidden />
            )}
            {busy === "login" ? "正在打开浏览器…" : "重新登录"}
          </Button>
          {registerButton}
          {skipButton}
        </div>
        {phoneEntry}
      </div>
    )
  }

  if (phase === "error") {
    const errorMessage = actionError ?? userFacingOidcError(oidc?.error)
    return (
      <div data-slot="oidc-account-card" data-phase="error" className={rootClassName} role="alert">
        <div className={cn("flex flex-col gap-1.5", compact && "items-center")}>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/12 text-destructive">
              <CircleAlertIcon className="size-4" aria-hidden />
            </span>
            <TitleHeading className="text-base font-semibold tracking-tight text-foreground">
              登录未完成
            </TitleHeading>
          </div>
          <p data-slot="oidc-error-message" className="text-sm leading-relaxed text-muted-foreground">
            {errorMessage}
          </p>
        </div>
        <div className={cn("flex w-full flex-wrap items-center gap-2", compact && "justify-center")}>
          <Button
            type="button"
            size="sm"
            disabled={busy !== null || !actions?.onOidcLogin}
            data-slot="oidc-login-button"
            onClick={() => void run("login", actions?.onOidcLogin)}
          >
            {busy === "login" ? (
              <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <LogInIcon className="size-3.5" aria-hidden />
            )}
            {busy === "login" ? "正在打开浏览器…" : "重新登录"}
          </Button>
          {registerButton}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null || !actions?.onRefresh}
            data-slot="oidc-error-refresh-button"
            aria-busy={busy === "refresh" ? true : undefined}
            onClick={() => void run("refresh", actions?.onRefresh)}
          >
            <RefreshCwIcon
              className={cn("size-3.5", busy === "refresh" && "animate-spin motion-reduce:animate-none")}
              aria-hidden
            />
            刷新状态
          </Button>
          {skipButton}
        </div>
        {phoneEntry}
      </div>
    )
  }

  return (
    <div data-slot="oidc-account-card" data-phase="unauthenticated" className={rootClassName}>
      <div className={cn("flex flex-col gap-1.5", compact && "items-center")}>
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
            <UserRoundIcon className="size-4" aria-hidden />
          </span>
          <TitleHeading className="text-base font-semibold tracking-tight text-foreground">
            登录科研账号
          </TitleHeading>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {registrationEnabled
            ? "使用科研账号登录或注册；登录将在系统浏览器中打开，首次使用可在登录页注册科研账号。"
            : "使用科研账号登录；登录将在系统浏览器中打开。"}
        </p>
      </div>
      {actionNotice}
      <div className={cn("flex w-full flex-col gap-2", compact ? "items-center" : "items-start")}>
        <Button
          type="button"
          size={compact ? "default" : "sm"}
          className={compact ? "w-full max-w-xs" : undefined}
          disabled={busy !== null || !actions?.onOidcLogin}
          data-slot="oidc-login-button"
          onClick={() => void run("login", actions?.onOidcLogin)}
        >
          {busy === "login" ? (
            <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <LogInIcon className="size-4" aria-hidden />
          )}
          {busy === "login" ? "正在打开浏览器…" : effectiveLoginLabel}
        </Button>
        {registerButton}
        {phoneEntry}
        {skipButton}
      </div>
    </div>
  )
}

function AuthField({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  const id = React.useId()
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...props} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function TextAction({
  href,
  onClick,
  children,
}: {
  href?: string
  onClick?: () => void
  children: React.ReactNode
}) {
  const className = "text-sm font-medium text-primary underline-offset-4 hover:underline"
  if (onClick || !href) {
    return (
      <button type="button" onClick={onClick} className={className}>
        {children}
      </button>
    )
  }
  return (
    <a href={href} className={className}>
      {children}
    </a>
  )
}

/* -------------------------------------------------------------------------- */
/* Media                                                                      */
/* -------------------------------------------------------------------------- */

const CARD_SCALE = 0.82
const ENTER_SCALE = 0.8
const PERSPECTIVE = 850
const DEPTH = 220
const TILT = 48
const SHRINK_MS = 450
const HOLD_MS = 200
const SLIDE_MS = 700
const GROW_MS = 500

type Phase = "idle" | "shrink" | "slide" | "enter"

const NEXT_PHASE: Record<Phase, Phase> = {
  idle: "shrink",
  shrink: "slide",
  slide: "enter",
  enter: "idle",
}

export interface AuthMediaSlide {
  src?: string
  alt?: string
  label?: string
  className?: string
}

/**
 * Atmosphere beside the form. It advances on its own and holds the first
 * slide when the viewer prefers reduced motion or the panel is off-screen.
 */
export function AuthMediaCarousel({
  slides,
  interval = 3200,
  className,
}: {
  slides: AuthMediaSlide[]
  interval?: number
  className?: string
}) {
  const motionConfig = useMotionConfig<HTMLDivElement>()
  const [index, setIndex] = React.useState(0)
  const [phase, setPhase] = React.useState<Phase>("idle")
  const inlineSign = useDirection() === "rtl" ? -1 : 1
  const count = slides.length
  const decorative = slides.every((slide) => !slide.alt)

  React.useEffect(() => {
    if (motionConfig.reducedMotion) {
      setPhase("idle")
      setIndex(0)
    }
  }, [motionConfig.reducedMotion])

  React.useEffect(() => {
    if (!motionConfig.shouldAnimate || count < 2) return
    const delay = {
      idle: interval,
      shrink: SHRINK_MS + HOLD_MS,
      slide: SLIDE_MS,
      enter: 20,
    }[phase]
    const timer = window.setTimeout(() => {
      if (phase === "slide") setIndex((current) => (current + 1) % count)
      setPhase(NEXT_PHASE[phase])
    }, delay)
    return () => window.clearTimeout(timer)
  }, [phase, count, interval, motionConfig.shouldAnimate])

  return (
    <div
      ref={motionConfig.ref}
      data-slot="auth-media-carousel"
      aria-hidden={decorative || undefined}
      style={{ perspective: `${PERSPECTIVE}px` }}
      className={cn("absolute inset-0 overflow-hidden", className)}
    >
      {slides.map((slide, slideIndex) => {
        const position = (slideIndex - index + count) % count
        const current = position === 0
        const upNext = position === 1
        const transform = current
          ? phase === "slide"
            ? `translateX(${-100 * inlineSign}%) translateZ(${-DEPTH}px) rotateY(${-TILT * inlineSign}deg) scale(${CARD_SCALE})`
            : phase === "shrink"
              ? `scale(${CARD_SCALE})`
              : phase === "enter"
                ? `scale(${ENTER_SCALE})`
                : "scale(1)"
          : upNext && phase === "slide"
            ? `scale(${ENTER_SCALE})`
            : `translateX(${100 * inlineSign}%) translateZ(${-DEPTH}px) rotateY(${TILT * inlineSign}deg) scale(${ENTER_SCALE})`
        const moving = current || (upNext && phase === "slide")
        const transitionMs =
          phase === "slide" ? SLIDE_MS : phase === "shrink" ? SHRINK_MS : GROW_MS

        return (
          <div
            key={slide.src ?? slide.label ?? slideIndex}
            style={{
              transform,
              transitionDuration: moving && phase !== "enter" ? `${transitionMs}ms` : "0ms",
            }}
            className={cn(
              "absolute inset-0 overflow-hidden",
              current && phase === "idle" ? "rounded-none" : "rounded-2xl",
              moving && phase !== "enter"
                ? "transition-[transform,border-radius] ease-in-out motion-reduce:transition-none"
                : "transition-none"
            )}
          >
            {slide.src ? (
              <img
                src={slide.src}
                alt={slide.alt ?? ""}
                loading={slideIndex === 0 ? "eager" : "lazy"}
                className="size-full object-cover"
              />
            ) : (
              <div className={cn("flex size-full items-end bg-muted p-6", slide.className)}>
                {slide.label ? <p className="text-lg font-medium text-foreground">{slide.label}</p> : null}
              </div>
            )}
          </div>
        )
      })}

      {slides.length > 1 ? (
        <div className="absolute inset-x-0 bottom-4 flex justify-center gap-1.5">
          {slides.map((slide, slideIndex) => (
            <span
              key={slide.src ?? slide.label ?? slideIndex}
              aria-hidden
              className={cn(
                "h-1.5 rounded-full bg-background/90 shadow-sm transition-all duration-500 ease-out motion-reduce:transition-none",
                slideIndex === index ? "w-5 opacity-90" : "w-1.5 opacity-45"
              )}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
