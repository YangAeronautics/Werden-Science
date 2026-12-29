"use client"

/**
 * 科研账号弹窗（W458/W462）：只承载标准 OIDC 科研账号的四态登录与只读身份信息。
 * 账号弹窗只有「auth」一种模式，登录/取消/登出全部走宿主 OIDC 动作；模型与 API Key 只在 DSH 设置中配置。
 */

import * as React from "react"
import { ShieldAlertIcon, UserRoundIcon, XIcon } from "lucide-react"

import { Button } from "../../../ui/button.tsx"
import { OidcAccountCard, type OidcAccountCardActions } from "../auth-card.tsx"

import type {
  ResearchAccountActions,
  ResearchAccountModalMode,
  ResearchAccountState,
} from "./research-types.ts"

export interface ResearchAccountDialogProps {
  open: boolean
  mode: ResearchAccountModalMode
  account: ResearchAccountState
  actions?: ResearchAccountActions
  onOpenChange: (open: boolean) => void
  onModeChange?: (mode: ResearchAccountModalMode) => void
}

function ResearchAccountDialog({
  open,
  account,
  actions,
  onOpenChange,
}: ResearchAccountDialogProps) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setError(null)
    setBusy(false)
  }, [open])

  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onOpenChange])

  if (!open) return null

  const oidc = account.oidc
  const legacyAuthenticated = !oidc && account.status === "authenticated"
  const authenticated = oidc ? oidc.phase === "authenticated" : legacyAuthenticated
  const accountLabel =
    oidc?.user?.displayName || account.user?.username || account.user?.email || "已登录科研账号"
  const accountEmail = oidc?.user?.email || account.user?.email || ""

  const oidcActions: OidcAccountCardActions = {
    ...(actions?.onOidcLogin ? { onOidcLogin: actions.onOidcLogin } : {}),
    ...(actions?.onOidcRegister ? { onOidcRegister: actions.onOidcRegister } : {}),
    ...(actions?.onOidcCancel ? { onOidcCancel: actions.onOidcCancel } : {}),
    ...(actions?.onLogout
      ? {
          onLogout: async () => {
            await actions.onLogout?.()
            onOpenChange(false)
          },
        }
      : {}),
    ...(actions?.onRefresh ? { onRefresh: actions.onRefresh } : {}),
  }

  return (
    <div
      data-slot="research-account-dialog-backdrop"
      className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label="关闭账号弹窗"
        onClick={() => onOpenChange(false)}
        className="absolute inset-0 bg-foreground/35 backdrop-blur-xs"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="科研账号"
        data-slot="research-account-dialog"
        className="relative z-10 flex max-h-[min(88vh,720px)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-xl"
      >
        <header className="flex items-center justify-between gap-2 border-b border-border/70 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <UserRoundIcon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">科研账号</h2>
              <p className="truncate text-xs text-muted-foreground">
                {authenticated ? accountLabel : "使用统一科研账号安全登录"}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭账号弹窗"
            data-slot="research-account-dialog-close"
            onClick={() => onOpenChange(false)}
          >
            <XIcon aria-hidden />
          </Button>
        </header>

        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          {account.status === "offline_degraded" && !oidc ? (
            <div
              role="status"
              data-slot="research-account-degraded"
              className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
            >
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">科研账号服务暂不可达</p>
                <p className="mt-0.5 text-muted-foreground">
                  {account.degradedReason ?? "模型选择与对话仍可继续使用 DSH 当前可用的模型。"}
                </p>
              </div>
            </div>
          ) : null}

          {error ? (
            <p
              role="alert"
              data-slot="research-account-error"
              className="rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </p>
          ) : null}

          {oidc !== undefined || !authenticated ? (
            <OidcAccountCard
              {...(oidc !== undefined ? { oidc } : {})}
              actions={oidcActions}
              variant="full"
              headingLevel={3}
            />
          ) : null}

          {legacyAuthenticated ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-muted/35 p-3.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{accountLabel}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {accountEmail || "已登录科研账号"}
                </p>
              </div>
              {actions?.onLogout ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={busy}
                  data-slot="oidc-legacy-logout"
                  onClick={() => {
                    setBusy(true)
                    setError(null)
                    void actions
                      .onLogout?.()
                      .then(() => onOpenChange(false))
                      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                      .finally(() => setBusy(false))
                  }}
                >
                  退出科研账号
                </Button>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs leading-5 text-muted-foreground">
            科研账号仅用于身份登录与账号信息；模型与 API Key 只在 DSH 设置中配置。
          </p>
        </div>
      </section>
    </div>
  )
}

export { ResearchAccountDialog }
