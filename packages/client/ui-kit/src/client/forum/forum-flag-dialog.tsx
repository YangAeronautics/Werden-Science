import { useState } from 'react'
import { X } from 'lucide-react'
import { forumErrorMessage, forumHttp, isForumClientError } from './forum-http.ts'
import type { ForumFlagInput } from './forum-types.ts'

interface FlagReasonOption {
  readonly id: ForumFlagInput['type']
  readonly label: string
  readonly hint: string
}

/** Flarum `FlagPostModal` reasons; `other` requires a free-text detail. */
const FLAG_REASONS: readonly FlagReasonOption[] = [
  { id: 'spam', label: '垃圾广告', hint: '广告、灌水或诱导性内容' },
  { id: 'off_topic', label: '偏离主题', hint: '与讨论主题无关' },
  { id: 'inappropriate', label: '不适当内容', hint: '冒犯、骚扰或不当言论' },
  { id: 'other', label: '其他', hint: '请补充说明' },
]

export interface ForumFlagDialogProps {
  readonly postId: number
  readonly onClose: () => void
  readonly onSubmitted?: () => void
}

/**
 * Flag dialog (domain modal rendered inside the forum shell, never on `document.body`).
 * The `type` value is sent to the bridge, which maps it to Flarum's `reason`.
 */
export function ForumFlagDialog({ postId, onClose, onSubmitted }: ForumFlagDialogProps) {
  const [reason, setReason] = useState<ForumFlagInput['type'] | null>(null)
  const [detail, setDetail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function submit(): Promise<void> {
    if (busy) return
    if (reason === null) {
      setError('请选择举报原因')
      return
    }
    const trimmed = detail.trim()
    if (reason === 'other' && trimmed === '') {
      setError('请填写举报说明')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await forumHttp.flagPost(postId, trimmed === '' ? { type: reason } : { type: reason, reasonDetail: trimmed })
      setDone(true)
      onSubmitted?.()
    } catch (cause) {
      setError(isForumClientError(cause) && cause.code === 'FORUM_INVALID_FLAG_REASON' ? '请填写举报说明' : forumErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="forum-flag-overlay"
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div
        className="forum-flag-dialog"
        data-slot="forum-flag-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="forum-flag-title"
        tabIndex={-1}
        onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}
      >
        <div className="forum-flag-head">
          <h2 className="forum-flag-title" id="forum-flag-title">举报这条回复</h2>
          <button type="button" className="forum-flag-close" aria-label="关闭举报对话框" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {done ? (
          <div className="forum-flag-done" data-slot="forum-flag-success" role="status">
            <p className="forum-flag-done-title">已收到举报</p>
            <p className="forum-empty-text">感谢你的反馈，我们会在核实后处理。</p>
            <div className="forum-flag-actions">
              <button type="button" className="forum-button-primary" onClick={onClose}>完成</button>
            </div>
          </div>
        ) : (
          <form
            className="forum-flag-form"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <fieldset className="forum-flag-reasons">
              <legend className="forum-flag-legend">请选择原因</legend>
              {FLAG_REASONS.map(option => (
                <label
                  key={option.id}
                  className="forum-flag-option"
                  data-reason={option.id}
                  data-active={reason === option.id ? 'true' : undefined}
                >
                  <input
                    type="radio"
                    name="forum-flag-reason"
                    data-slot="forum-flag-reason"
                    value={option.id}
                    checked={reason === option.id}
                    onChange={() => {
                      setReason(option.id)
                      setError(null)
                    }}
                  />
                  <span className="forum-flag-option-body">
                    <span className="forum-flag-option-label">{option.label}</span>
                    <span className="forum-flag-option-hint">{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            <label className="forum-flag-detail-label">
              <span>补充说明{reason === 'other' ? '（必填）' : '（选填）'}</span>
              <textarea
                className="forum-flag-detail"
                data-slot="forum-flag-detail"
                value={detail}
                rows={3}
                maxLength={500}
                placeholder="请描述具体问题（最多 500 字）"
                onChange={(event) => {
                  setDetail(event.target.value)
                  setError(null)
                }}
              />
            </label>

            {error !== null && <p className="forum-flag-error" role="alert" data-slot="forum-flag-error">{error}</p>}

            <div className="forum-flag-actions">
              <button type="button" className="forum-button-ghost" data-slot="forum-flag-cancel" onClick={onClose} disabled={busy}>取消</button>
              <button type="submit" className="forum-button-primary" data-slot="forum-flag-submit" disabled={busy}>
                {busy ? '提交中…' : '提交举报'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
