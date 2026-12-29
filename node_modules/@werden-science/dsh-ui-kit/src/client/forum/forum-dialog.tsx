export interface ForumConfirmDialogProps {
  readonly title: string
  readonly text: string
  readonly confirmLabel?: string
  readonly cancelLabel?: string
  readonly danger?: boolean
  readonly busy?: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

export function ForumConfirmDialog({
  title,
  text,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ForumConfirmDialogProps) {
  return (
    <div className="forum-overlay" role="presentation" onClick={() => { if (!busy) onCancel() }}>
      <div
        className="forum-confirm-dialog"
        data-slot="forum-confirm-dialog"
        data-variant={danger ? 'danger' : 'default'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="forum-confirm-title">{title}</p>
        <p className="forum-confirm-text">{text}</p>
        <div className="forum-confirm-actions">
          <button type="button" className="forum-button-ghost" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button
            type="button"
            className={danger ? 'forum-button-primary forum-button-danger' : 'forum-button-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
