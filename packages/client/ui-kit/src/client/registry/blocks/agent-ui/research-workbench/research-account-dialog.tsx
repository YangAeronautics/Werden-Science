"use client"

import * as React from "react"
import {
  Building2Icon,
  CheckCircle2Icon,
  CreditCardIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  TicketIcon,
  UserRoundIcon,
  WalletIcon,
  XIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Badge } from "../../../ui/badge.tsx"
import { Button } from "../../../ui/button.tsx"
import { Input } from "../../../ui/input.tsx"
import { OidcAccountCard, type OidcAccountCardActions } from "../auth-card.tsx"

import type {
  ResearchAccountActions,
  ResearchAccountModalMode,
  ResearchAccountState,
} from "./research-types.ts"

const MICRO_CNY_PER_YUAN = 1_000_000

export function formatMicroCnyYuan(microCny: number | undefined | null): string {
  const value = typeof microCny === "number" && Number.isFinite(microCny) ? microCny : 0
  return `¥${(value / MICRO_CNY_PER_YUAN).toFixed(2)}`
}

export interface ResearchAccountDialogProps {
  open: boolean
  mode: ResearchAccountModalMode
  account: ResearchAccountState
  actions?: ResearchAccountActions
  onOpenChange: (open: boolean) => void
  onModeChange?: (mode: ResearchAccountModalMode) => void
}

type RechargeTab = "redeem" | "online" | "transfer"

const ONLINE_PRESET_YUAN = [20, 50, 100, 300] as const

function ResearchAccountDialog({
  open,
  mode,
  account,
  actions,
  onOpenChange,
  onModeChange: _onModeChange,
}: ResearchAccountDialogProps) {
  const [rechargeTab, setRechargeTab] = React.useState<RechargeTab>("redeem")
  const [redeemCode, setRedeemCode] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setError(null)
    setNotice(null)
  }, [open, mode, rechargeTab])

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
  const legacyAuthenticated = account.status === "authenticated"
  const authenticated = oidc ? oidc.phase === "authenticated" : legacyAuthenticated
  const wallet = account.wallet
  const hasWallet = Boolean(wallet || (account.orgs && account.orgs.length > 0))
  const showingRecharge = authenticated && mode === "recharge" && hasWallet
  const caps = account.paymentCapabilities ?? {
    redeemCode: true,
    offlineTransfer: true,
    wechatPay: false,
    alipay: false,
  }
  const onlineEnabled = caps.wechatPay || caps.alipay
  const totalMicro = wallet?.totalMicroCny ?? 0
  const lowBalance = totalMicro > 0 && totalMicro < 5 * MICRO_CNY_PER_YUAN
  const zeroBalance = totalMicro <= 0
  const accountLabel = oidc?.user?.displayName || account.user?.username || account.user?.email || "已登录科研账号"
  const accountEmail = oidc?.user?.email || account.user?.email || ""

  const oidcActions: OidcAccountCardActions = {
    ...(actions?.onOidcLogin ? { onOidcLogin: actions.onOidcLogin } : {}),
    ...(actions?.onOidcCancel ? { onOidcCancel: actions.onOidcCancel } : {}),
    ...(actions?.onLogout
      ? {
          onLogout: async () => {
            await actions.onLogout?.()
            onOpenChange(false)
          },
        }
      : {}),
  }

  async function handleRedeemSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    const code = redeemCode.trim()
    if (!code) {
      setError("请输入充值兑换码。")
      return
    }
    if (!actions?.onRedeem) {
      setError("当前宿主未接入兑换码核销接口。")
      return
    }
    setBusy(true)
    try {
      const result = await actions.onRedeem(code)
      setRedeemCode("")
      const bucketLabel = result.bucket === "cash" ? "实充余额（可开票）" : "赠金余额"
      setNotice(
        `兑换成功！已入账 ${formatMicroCnyYuan(result.creditedMicroCny)}（${bucketLabel}），当前总余额 ${formatMicroCnyYuan(result.wallet.totalMicroCny)}。`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRefresh() {
    if (!actions?.onRefresh) return
    setError(null)
    setBusy(true)
    try {
      await actions.onRefresh()
      setNotice("余额与账户状态已刷新。")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleSwitchOrg(orgId: string) {
    if (!actions?.onSwitchOrg || orgId === account.activeOrg?.id) return
    setError(null)
    setBusy(true)
    try {
      await actions.onSwitchOrg(orgId)
      setNotice("已切换当前计费钱包。")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const showOidcCard = oidc !== undefined || !authenticated
  const showLegacySignedIn = !oidc && authenticated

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
        aria-label={showingRecharge ? "科研账号云钱包与充值" : "科研账号"}
        data-slot="research-account-dialog"
        className="relative z-10 flex max-h-[min(88vh,720px)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-xl"
      >
        <header className="flex items-center justify-between gap-2 border-b border-border/70 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
              {showingRecharge ? (
                <WalletIcon className="size-4" aria-hidden />
              ) : (
                <UserRoundIcon className="size-4" aria-hidden />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">
                {showingRecharge ? "Werden 云钱包与充值" : "科研账号"}
              </h2>
              <p className="truncate text-xs text-muted-foreground">
                {showingRecharge
                  ? accountEmail || "已登录科研账号"
                  : authenticated
                    ? accountLabel
                    : "统一科研账号 · 安全登录"}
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
          {!account.apiConfigured && (authenticated || legacyAuthenticated) && !account.oidc ? (
            <div
              role="status"
              data-slot="research-account-degraded"
              className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
            >
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">尚未配置 Werden 云服务地址</p>
                <p className="mt-0.5 text-muted-foreground">
                  {account.degradedReason ??
                    "不影响使用 DSH 官方与本地自配模型；配置云服务地址后即可登录充值。"}
                </p>
              </div>
            </div>
          ) : null}
          {account.status === "offline_degraded" && hasWallet ? (
            <div
              role="status"
              data-slot="research-account-degraded"
              className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
            >
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">云钱包服务暂不可达</p>
                <p className="mt-0.5 text-muted-foreground">
                  {account.degradedReason ?? "仍可使用 DSH 官方与本地自配模型。"}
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

          {notice ? (
            <p
              role="status"
              data-slot="research-account-notice"
              className="flex items-center gap-1.5 rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-xs text-foreground"
            >
              <CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden />
              <span>{notice}</span>
            </p>
          ) : null}

          {showOidcCard ? (
            <OidcAccountCard
              {...(account.oidc ? { oidc: account.oidc } : {})}
              actions={oidcActions}
              variant="full"
              headingLevel={3}
            />
          ) : null}

          {showLegacySignedIn ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-muted/35 p-3.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{accountLabel}</p>
                <p className="truncate text-xs text-muted-foreground">{accountEmail || "已登录科研账号"}</p>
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

          {authenticated && !hasWallet ? (
            <p
              data-slot="research-account-wallet-unavailable"
              className="rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground"
            >
              云钱包与充值尚未接入当前科研账号；接入后将按统一账号 sub 关联，并在设置页显示余额、兑换码与充值入口。
            </p>
          ) : null}

          {authenticated && hasWallet ? (
            <>
              <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-muted/35 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-muted-foreground">总可用余额（CNY）</p>
                    <p
                      data-slot="research-account-balance-total"
                      className={cn(
                        "mt-0.5 text-2xl font-semibold tracking-tight tabular-nums",
                        zeroBalance
                          ? "text-destructive"
                          : lowBalance
                            ? "text-warning"
                            : "text-foreground"
                      )}
                    >
                      {formatMicroCnyYuan(wallet?.totalMicroCny)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="刷新余额"
                      disabled={busy}
                      onClick={handleRefresh}
                    >
                      <RefreshCwIcon className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-2.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">实充（可开票）</span>
                    <p className="font-medium text-foreground tabular-nums">
                      {formatMicroCnyYuan(wallet?.cashMicroCny)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">赠金（优先抵扣）</span>
                    <p className="font-medium text-foreground tabular-nums">
                      {formatMicroCnyYuan(wallet?.promoMicroCny)}
                    </p>
                  </div>
                </div>

                {account.orgs && account.orgs.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
                    <span className="text-xs text-muted-foreground">当前钱包：</span>
                    {account.orgs.map((org) => {
                      const active = org.id === account.activeOrg?.id
                      return (
                        <button
                          key={org.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSwitchOrg(org.id)}
                          className={cn(
                            "cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors",
                            active
                              ? "bg-primary text-primary-foreground"
                              : "bg-card text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {org.name}
                        </button>
                      )
                    })}
                  </div>
                ) : null}
              </div>

              <div
                role="tablist"
                aria-label="充值方式"
                className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={rechargeTab === "redeem"}
                  onClick={() => setRechargeTab("redeem")}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                    rechargeTab === "redeem"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <TicketIcon className="size-3.5" aria-hidden />
                  兑换码
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rechargeTab === "online"}
                  onClick={() => setRechargeTab("online")}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                    rechargeTab === "online"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <CreditCardIcon className="size-3.5" aria-hidden />
                  在线充值
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rechargeTab === "transfer"}
                  onClick={() => setRechargeTab("transfer")}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                    rechargeTab === "transfer"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Building2Icon className="size-3.5" aria-hidden />
                  对公转账
                </button>
              </div>

              {rechargeTab === "redeem" ? (
                <form onSubmit={handleRedeemSubmit} className="flex flex-col gap-2.5">
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    充值兑换码
                    <Input
                      type="text"
                      value={redeemCode}
                      onChange={(e) => setRedeemCode(e.target.value)}
                      placeholder="例如：WD-XXXX-XXXX-XXXX"
                      data-slot="research-account-redeem-input"
                    />
                  </label>
                  <Button
                    type="submit"
                    disabled={busy || !redeemCode.trim()}
                    data-slot="research-account-redeem-submit"
                    className="w-full"
                  >
                    {busy ? "核销中…" : "立即兑换入账"}
                  </Button>
                </form>
              ) : null}

              {rechargeTab === "online" ? (
                <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs">
                  {onlineEnabled ? (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-foreground">选择人民币充值金额</span>
                        <div className="flex gap-1">
                          {caps.wechatPay ? <Badge variant="secondary">微信支付</Badge> : null}
                          {caps.alipay ? <Badge variant="secondary">支付宝</Badge> : null}
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {ONLINE_PRESET_YUAN.map((amount) => (
                          <Button key={amount} type="button" variant="outline" size="sm">
                            <span className="tabular-nums">¥{amount}</span>
                          </Button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <Badge variant="outline">办理中</Badge>
                        <span>微信支付 / 支付宝正在接入审核</span>
                      </div>
                      <p className="leading-relaxed text-muted-foreground">
                        支付资质通过后将自动启用扫码充值，无需更新插件。当前请使用「兑换码」或「对公转账」即时入账。
                      </p>
                    </div>
                  )}
                </div>
              ) : null}

              {rechargeTab === "transfer" ? (
                <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-medium text-foreground">高校科研经费对公转账与开票</p>
                  <p>
                    支持课题组经费对公打款并开具增值税普通 / 专用发票（仅统计实充余额，赠金不计入开票额）。核对到账后由管理员直接入账至课题组共享钱包或发放实充兑换码。
                  </p>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </section>
    </div>
  )
}

export { ResearchAccountDialog }
