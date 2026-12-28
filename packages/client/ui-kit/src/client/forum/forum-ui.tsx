import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Eye, Pin, Lock, RotateCw, MessageSquareOff } from 'lucide-react'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../registry/ui/empty.tsx'
import { Button } from '../registry/ui/button.tsx'
import type { ForumBootstrapDto, ForumDiscussionDto, ForumTagDto, ForumUserDto } from './forum-types.ts'

export function unreadCount(discussion: ForumDiscussionDto): number {
  return Math.max(0, (discussion.lastPostNumber ?? 0) - (discussion.lastReadPostNumber ?? 0))
}

/** Tag colour is data from the forum admin; only a plain hex value becomes an inline CSS variable. */
export function tagStyle(tag: ForumTagDto): CSSProperties | undefined {
  const color = tag.color
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{3,8}$/.test(color)) return undefined
  return { '--forum-tag-color': color } as CSSProperties
}

export function ForumAvatar({ user, size, className }: { user: ForumUserDto | null; size?: number; className?: string }) {
  const label = (user?.displayName ?? user?.username ?? '?').trim().slice(0, 1) || '?'
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [user?.avatarUrl])
  const style = size === undefined
    ? undefined
    : ({ '--forum-avatar-size': `${size}px`, '--forum-avatar-font': `${Math.max(12, Math.round(size * 0.42))}px` } as CSSProperties)
  return (
    <span className={className === undefined ? 'forum-avatar' : `forum-avatar ${className}`} style={style}>
      {user !== null && user.avatarUrl !== null && !failed
        ? <img src={user.avatarUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <span className="forum-avatar-label" aria-hidden="true">{label}</span>}
    </span>
  )
}

export function ForumBadge({ kind }: { kind: 'sticky' | 'locked' }) {
  return (
    <span className="forum-badge" data-kind={kind} data-slot={kind === 'sticky' ? 'forum-badge-sticky' : 'forum-badge-locked'} title={kind === 'sticky' ? '置顶' : '已锁定'}>
      {kind === 'sticky' ? <Pin size={10} aria-hidden="true" /> : <Lock size={10} aria-hidden="true" />}
    </span>
  )
}

export function ForumSkeleton({ kind }: { kind: 'list' | 'detail' }) {
  return (
    <div className="forum-skeleton" data-slot="forum-skeleton" data-kind={kind} aria-hidden="true">
      {kind === 'list'
        ? <><div className="forum-skeleton-card" /><div className="forum-skeleton-card" /><div className="forum-skeleton-card" /></>
        : <><div className="forum-skeleton-card" style={{ height: 180 }} /><div className="forum-skeleton-card" style={{ height: 140 }} /></>}
    </div>
  )
}

export function ForumEmpty({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="forum-empty" data-slot="forum-empty">
      <p className="forum-empty-title">{title}</p>
      <p className="forum-empty-text">{text}</p>
      {action}
    </div>
  )
}

export function ForumErrorCard({ message, code, onRetry, offline }: { message: string; code?: string | undefined; onRetry: () => void; offline?: boolean | undefined }) {
  return (
    <div className="forum-error" data-slot="forum-error" data-code={code ?? 'FORUM_UNKNOWN'} role="alert">
      <p className="forum-error-title">{offline ? '网络已断开' : '社区论坛暂时不可用'}</p>
      <p className="forum-error-text">{message}</p>
      <button type="button" className="forum-button-ghost" onClick={onRetry}>
        <RotateCw size={13} aria-hidden="true" />重试
      </button>
    </div>
  )
}

/** Shown in place of the shell when `werden-forum` is missing/disabled or the bridge probe fails. */
export function ForumUnavailable({ onRetry, retryLabel = '重新检测' }: { onRetry?: (() => void) | undefined; retryLabel?: string | undefined }) {
  return (
    <div data-slot="forum-unavailable-root" className="flex h-full items-center justify-center bg-background p-6 text-foreground">
      <div data-slot="forum-unavailable" role="status" className="w-full max-w-md">
        <Empty className="border-0 bg-transparent p-4 text-center">
          <EmptyHeader>
            <EmptyMedia variant="icon"><MessageSquareOff aria-hidden /></EmptyMedia>
            <EmptyTitle className="font-sans text-base">社区论坛暂未开放</EmptyTitle>
            <EmptyDescription>
              当前社区服务尚未接入或未启用，本地课题、对话与素材库不受影响。
            </EmptyDescription>
          </EmptyHeader>
          {onRetry !== undefined ? (
            <EmptyContent className="flex-row justify-center">
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                <RotateCw aria-hidden />{retryLabel}
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      </div>
    </div>
  )
}

export interface ForumLoginGuideProps {
  readonly onClose: () => void
  readonly onLogin?: (() => void) | undefined
  /** Host capability: public self-registration is live; renders the 「注册科研账号」 entry (never a static URL). */
  readonly registrationEnabled?: boolean | undefined
  /** Starts the host PKCE registration flow (system browser, same as login). */
  readonly onRegister?: (() => void) | undefined
  /** Reserved host switch for phone-code registration/login; false or absent hides the entry. */
  readonly phoneVerificationEnabled?: boolean | undefined
}

export function ForumLoginGuide({ onClose, onLogin, registrationEnabled, onRegister, phoneVerificationEnabled }: ForumLoginGuideProps) {
  const canRegister = registrationEnabled === true
  return (
    <div className="forum-login-guide" data-slot="forum-login-guide">
      <div className="forum-login-guide-card">
        <div className="forum-login-guide-icon" aria-hidden="true"><Eye size={22} /></div>
        <p className="forum-unavailable-title">登录科研账号即可参与</p>
        <p className="forum-unavailable-text">
          论坛只使用科研账号（Keycloak）登录：点击后会通过系统浏览器打开统一登录页。登录完成后回到这里即可发帖、回复和互动。
        </p>
        {canRegister && (
          <p className="forum-empty-text">首次使用可先注册科研账号（邮箱注册与验证），再回到这里登录。</p>
        )}
        <div className="forum-login-guide-actions">
          {onLogin !== undefined && (
            <button type="button" className="forum-button-primary" data-slot="forum-login-guide-confirm" onClick={onLogin}>登录科研账号</button>
          )}
          {canRegister && onRegister !== undefined && (
            <button
              type="button"
              className="forum-button-ghost"
              data-slot="forum-login-guide-register"
              onClick={onRegister}
            >
              注册科研账号
            </button>
          )}
          <button type="button" className="forum-button-ghost" onClick={onClose}>关闭</button>
        </div>
        {phoneVerificationEnabled === true && (
          <div data-slot="forum-login-guide-phone-slot">
            <button
              type="button"
              className="forum-button-ghost"
              data-slot="forum-login-guide-phone"
              disabled
              aria-disabled="true"
            >
              手机验证码注册/登录
            </button>
            <p className="forum-empty-text">当前仅支持邮箱注册与验证。</p>
          </div>
        )}
        {onLogin === undefined && (
          <p className="forum-empty-text">请在科研智能体主界面右上角登录科研账号，然后返回论坛。</p>
        )}
        {canRegister && onRegister === undefined && (
          <p className="forum-empty-text">请在科研智能体主界面注册科研账号，然后返回论坛。</p>
        )}
      </div>
    </div>
  )
}

export function defaultWelcome(bootstrap: ForumBootstrapDto | null): { title: string; message: string; guestNotice: string | null } {
  return {
    title: bootstrap?.welcome?.title ?? '欢迎来到 Werden Science 社区',
    message: bootstrap?.welcome?.message ?? '',
    guestNotice: bootstrap?.guestNotice ?? '登录科研账号即可参与。',
  }
}
