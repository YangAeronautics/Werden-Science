import * as React from 'react'
import { DownloadIcon, RefreshCwIcon, ShieldCheckIcon, TerminalIcon } from 'lucide-react'
import type {
  UpdaterChannel,
  UpdaterDshCompatibility,
  UpdaterProgress,
  UpdaterStatus,
} from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'
import { Badge } from './registry/ui/badge.tsx'
import { Button } from './registry/ui/button.tsx'
import { SectionLabel, SettingsCard, SettingsRow } from './registry/blocks/agent-ui/research-workbench/settings-primitives.tsx'

type UpdaterAction = 'check' | 'channel' | 'install' | 'cancel' | 'ack' | 'refresh'

export interface UpdaterSettingsSectionProps {
  /** False in demo-only mode where no authenticated bridge is connected. */
  real?: boolean
  onChanged?: (() => void) | undefined
  /** Incremented when the bell asks this section to check for updates. Does not install. */
  autoCheckNonce?: number
}

function channelLabel(channel: UpdaterChannel): string {
  return channel === 'next' ? 'Next（预览）' : 'Stable（稳定）'
}

function compatibilityBlocked(status: UpdaterStatus): boolean {
  const compatibility = status.compatibility
  if (!compatibility) return false
  return compatibility.status !== 'compatible' && compatibility.status !== 'compatible-unverified'
}

function CompatibilityNotice({ compatibility }: { compatibility: UpdaterDshCompatibility }) {
  if (compatibility.status === 'needs-dsh') {
    return (
      <div
        role="alert"
        data-slot="updater-dsh-required"
        className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs leading-relaxed"
      >
        <p className="text-sm font-medium text-foreground">需要先升级 DeepSeek Harness</p>
        <p className="mt-1 text-muted-foreground">
          当前 DSH 版本：{compatibility.currentDsh ?? '未知'}；要求版本：{compatibility.requiredDshRange ?? '未知'}
          {compatibility.minimumDsh ? `（最低 ${compatibility.minimumDsh}）` : ''}。
        </p>
        {compatibility.message ? <p className="mt-1 text-muted-foreground">{compatibility.message}</p> : null}
        {compatibility.upgradeMethod ? (
          <p className="mt-1 text-foreground" data-slot="updater-upgrade-method">
            升级方法：{compatibility.upgradeMethod}
          </p>
        ) : null}
      </div>
    )
  }
  if (compatibility.status === 'compatible-unverified') {
    return (
      <div
        role="status"
        data-slot="updater-dsh-unverified"
        className="rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs leading-relaxed"
      >
        <p className="font-medium text-foreground">当前 DSH 版本尚未经过我们验证</p>
        <p className="mt-1 text-muted-foreground">
          {compatibility.message ?? `当前 DSH ${compatibility.currentDsh ?? '未知'} 尚未经过验证，更新可继续安装，如遇异常请反馈。`}
        </p>
      </div>
    )
  }
  if (compatibility.status === 'compatible') return null
  return (
    <div
      role="alert"
      data-slot="updater-dsh-incompatible"
      className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs leading-relaxed"
    >
      <p className="text-sm font-medium text-foreground">目标版本与当前 DSH 版本不兼容</p>
      <p className="mt-1 text-muted-foreground">
        当前 DSH 版本：{compatibility.currentDsh ?? '未知'}；要求版本：{compatibility.requiredDshRange ?? '未知'}。
      </p>
      {compatibility.message ? <p className="mt-1 text-muted-foreground">{compatibility.message}</p> : null}
      {compatibility.upgradeMethod ? <p className="mt-1 text-muted-foreground">{compatibility.upgradeMethod}</p> : null}
    </div>
  )
}

function ProgressBlock({ progress, targetVersion }: { progress: UpdaterProgress | null; targetVersion: string | null }) {
  return (
    <div
      role="status"
      data-slot="updater-progress"
      data-step={progress?.step ?? 'preparing'}
      className="flex items-start gap-3 rounded-xl border border-border bg-card/70 px-4 py-3 text-xs"
    >
      <span
        aria-hidden
        className="mt-0.5 size-3.5 shrink-0 rounded-full border-2 border-primary border-r-transparent motion-safe:animate-spin"
      />
      <div className="min-w-0">
        <p className="font-medium text-foreground">
          {progress?.message ?? '正在更新…'}
          {targetVersion ? `（目标版本 ${targetVersion}）` : ''}
        </p>
        <p className="mt-1 text-muted-foreground">更新完成前请勿关闭 DSH；取消或失败时会恢复旧版本。</p>
      </div>
    </div>
  )
}

export function UpdaterSettingsSection({ real = true, onChanged, autoCheckNonce = 0 }: UpdaterSettingsSectionProps) {
  const [status, setStatus] = React.useState<UpdaterStatus | null>(null)
  const [loading, setLoading] = React.useState(real)
  const [busy, setBusy] = React.useState<UpdaterAction | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [confirmMigration, setConfirmMigration] = React.useState(false)
  const pollInFlight = React.useRef(false)
  const mounted = React.useRef(true)
  const statusEpoch = React.useRef(0)

  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      if (!real) {
        setLoading(false)
        return
      }
      const epoch = statusEpoch.current
      try {
        const next = await request<UpdaterStatus>('updater', undefined, signal)
        if (signal?.aborted || !mounted.current || epoch !== statusEpoch.current) return
        setStatus(next)
        setError(null)
      } catch (loadError) {
        void loadError
        if (!signal?.aborted && mounted.current) setError('无法读取更新状态，请稍后重试。')
      } finally {
        if (mounted.current) setLoading(false)
      }
    },
    [real],
  )

  React.useEffect(() => {
    if (!real) {
      setLoading(false)
      return
    }
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load, real])

  React.useEffect(() => {
    if (!real || status?.phase !== 'installing') return
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      if (pollInFlight.current || controller.signal.aborted) return
      pollInFlight.current = true
      void request<UpdaterStatus>('updater', undefined, controller.signal)
        .then(next => {
          if (!controller.signal.aborted && mounted.current) {
            setStatus(next)
            if (next.phase !== 'installing') setError(null)
          }
        })
        .catch((pollError: unknown) => {
          void pollError
        })
        .finally(() => {
          pollInFlight.current = false
        })
    }, 700)
    return () => {
      controller.abort()
      pollInFlight.current = false
      window.clearInterval(timer)
    }
  }, [real, status?.phase])

  const runAction = React.useCallback(
    async (
      action: UpdaterAction,
      body: unknown,
      route: string,
      method: 'POST' | 'PUT',
      options: { readonly refreshOnError?: boolean; readonly errorMessage?: string } = {},
    ) => {
      if (busy) return
      const epoch = ++statusEpoch.current
      setBusy(action)
      setError(null)
      try {
        const next = await request<UpdaterStatus>(route, body, undefined, method)
        if (!mounted.current || epoch !== statusEpoch.current) return
        setStatus(next)
        onChanged?.()
      } catch (actionError) {
        if (!mounted.current) return
        const message = actionError instanceof Error && actionError.message ? actionError.message : options.errorMessage
        const safeMessage = message ?? '操作失败，请稍后重试。'
        setError(safeMessage)
        if (options.refreshOnError) {
          await load()
          if (mounted.current) setError(safeMessage)
        }
      } finally {
        if (mounted.current) setBusy(null)
      }
    },
    [busy, load, onChanged],
  )

  const checkForUpdate = React.useCallback(async () => {
    setConfirmMigration(false)
    await runAction('check', {}, 'updater/check', 'POST', { errorMessage: '检查更新失败，请稍后重试。' })
  }, [runAction])

  const checkStableFromBell = React.useCallback(async () => {
    setConfirmMigration(false)
    await runAction('channel', { channel: 'stable' }, 'updater/channel', 'PUT', { errorMessage: '检查更新失败，请稍后重试。' })
  }, [runAction])

  const seenAutoCheck = React.useRef(0)
  React.useEffect(() => {
    if (!real || autoCheckNonce <= 0 || seenAutoCheck.current === autoCheckNonce) return
    seenAutoCheck.current = autoCheckNonce
    void checkStableFromBell()
  }, [autoCheckNonce, checkStableFromBell, real])

  const changeChannel = React.useCallback(
    async (channel: UpdaterChannel) => {
      if (busy || loading) return
      setConfirmMigration(false)
      await runAction('channel', { channel }, 'updater/channel', 'PUT', { errorMessage: '切换更新通道失败，请稍后重试。' })
    },
    [busy, loading, runAction],
  )

  const startInstall = React.useCallback(
    async (migration: boolean) => {
      if (!status || busy) return
      setConfirmMigration(false)
      const candidate = status.candidate
      const body = {
        channel: status.channel,
        ...(candidate ? { expectedVersion: candidate.version } : {}),
        ...(migration ? { migration: true } : {}),
      }
      await runAction('install', body, 'updater/install', 'POST', {
        refreshOnError: true,
        errorMessage: '更新未能开始，请稍后重试。',
      })
    },
    [busy, runAction, status],
  )

  if (!real) {
    return (
      <div data-slot="updater-settings" data-phase="disabled" className="rounded-xl border border-border bg-card/60 px-4 py-3 text-xs text-muted-foreground">
        关于与更新仅在连接到真实科研宿主时可用。
      </div>
    )
  }

  if (loading && !status) {
    return (
      <div data-slot="updater-settings" data-phase="loading" className="flex flex-col gap-3">
        <SectionLabel>关于与更新</SectionLabel>
        <p role="status" className="text-xs text-muted-foreground">
          正在读取更新状态…
        </p>
      </div>
    )
  }

  if (!status) {
    return (
      <div data-slot="updater-settings" data-phase="unavailable" className="flex flex-col gap-3">
        <SectionLabel>关于与更新</SectionLabel>
        <div role="alert" data-slot="updater-request-error" className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs">
          <p className="text-foreground">{error ?? '无法读取更新状态，请稍后重试。'}</p>
          <Button type="button" size="xs" variant="outline" className="mt-2" onClick={() => void load()}>
            <RefreshCwIcon aria-hidden />
            重新加载
          </Button>
        </div>
      </div>
    )
  }

  const channelSwitchable = status.sourceKind === 'tag' || status.sourceKind === 'legacy-commit' || status.sourceKind === 'registry'
  const installing = status.phase === 'installing'
  const blocked = compatibilityBlocked(status)
  const candidate = status.candidate
  const isLegacy = status.phase === 'legacy-fixed-source' || status.sourceKind === 'legacy-commit'
  const migrationAvailable = Boolean(isLegacy && status.legacy?.migrationAvailable && candidate)
  const checkFailed = status.check.status === 'failed'
  const disableControls = installing || busy !== null

  return (
    <div data-slot="updater-settings" data-phase={status.phase} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <SectionLabel>版本与更新通道</SectionLabel>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            新版本通知只出现在顶栏铃铛。此处用于确认并执行更新：Stable 依次从 GitHub、npm、OBS 发现版本，更新说明只读取对应 GitHub Release 正文。只有你点击更新后才会安装，不会自动安装或静默更新；更新完成后需要重启 DSH 生效。
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-slot="updater-check-button"
          disabled={disableControls}
          onClick={() => void checkForUpdate()}
        >
          <RefreshCwIcon aria-hidden className={busy === 'check' ? 'motion-safe:animate-spin' : undefined} />
          {busy === 'check' ? '正在检查更新…' : '检查更新'}
        </Button>
      </div>

      {error ? (
        <div role="alert" data-slot="updater-request-error" className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-foreground">
          {error}
        </div>
      ) : null}

      <SettingsCard>
        <SettingsRow
          label="当前版本"
          description={
            status.currentSource
              ? status.currentSource.startsWith('link:')
                ? '本地开发预览（直接链接工作区代码，改动后需重新构建并重启生效）'
                : `安装来源：${status.currentSource.replace(/^link:/, '')}`
              : '尚未读取到安装来源'
          }
        >
          <span data-slot="updater-current-version">
            <Badge variant="secondary">{status.currentVersion ?? '未知'}</Badge>
          </span>
        </SettingsRow>
        <SettingsRow
          label="更新通道"
          description={channelSwitchable
            ? `当前：${channelLabel(status.channel)}；默认通道：${channelLabel(status.defaultChannel)}。切换通道会重新检查，不会自动安装。`
            : `当前：${channelLabel(status.channel)}。本地链接开发安装模式下固定使用当前更新通道，打包安装后可切换。`}
        >
          <div className="flex flex-col items-end gap-1">
            <div className="flex items-center gap-1" role="group" aria-label="更新通道">
              {(['stable', 'next'] as const).map(channel => (
                <Button
                  key={channel}
                  type="button"
                  size="xs"
                  variant={status.channel === channel ? 'default' : 'outline'}
                  aria-pressed={status.channel === channel}
                  data-slot={`updater-channel-${channel}`}
                  title={!channelSwitchable ? '本地开发链接安装不支持在界面内切换更新通道' : '切换更新通道（不会自动安装）'}
                  disabled={disableControls || !channelSwitchable}
                  onClick={() => void changeChannel(channel)}
                >
                  {channel === 'stable' ? '稳定版' : '预览版'}
                </Button>
              ))}
            </div>
          </div>
        </SettingsRow>
        <SettingsRow
          label="DeepSeek Harness 兼容性"
          description={`当前 DSH 版本：${status.dsh.version ?? '未知'}；已验证范围：${status.dsh.verifiedLabel}；声明兼容范围：${status.dsh.declaredRange}。`}
        >
          <Badge variant={status.dsh.status === 'verified' ? 'secondary' : 'outline'}>
            {status.dsh.status === 'verified'
              ? '已验证'
              : status.dsh.status === 'unverified'
                ? '未验证（可继续使用）'
                : status.dsh.status === 'outside'
                  ? '超出声明范围'
                  : '版本未知'}
          </Badge>
        </SettingsRow>
      </SettingsCard>

      {status.dsh.status === 'unverified' || status.dsh.status === 'outside' ? (
        <div
          role="status"
          data-slot="updater-host-unverified"
          className="rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs leading-relaxed"
        >
          <p className="text-sm font-medium text-foreground">
            {status.dsh.notice ?? (status.dsh.status === 'unverified' ? '当前 DSH 版本尚未经过我们验证' : '当前 DSH 版本不在本版本声明的兼容范围内')}
          </p>
          <p className="mt-1 text-muted-foreground">
            当前 DSH 版本：{status.dsh.version ?? '未知'}；已验证范围：{status.dsh.verifiedLabel}。
            {status.dsh.status === 'unverified' ? '可继续使用；如遇异常请反馈。' : '继续使用可能遇到不兼容。'}
          </p>
        </div>
      ) : null}

      {installing ? (
        <div className="flex flex-col gap-2">
          <ProgressBlock progress={status.progress} targetVersion={candidate?.version ?? null} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-slot="updater-cancel-button"
              disabled={busy !== null}
              onClick={() => void runAction('cancel', {}, 'updater/cancel', 'POST', { errorMessage: '取消更新失败，请稍后重试。' })}
            >
              {busy === 'cancel' ? '正在取消…' : '取消更新'}
            </Button>
            <span className="text-xs text-muted-foreground">取消后会恢复旧版本；如正在写入文件，需等待回滚/修复完成。</span>
          </div>
        </div>
      ) : null}

      {status.phase === 'restart-required' ? (
        <div
          role="status"
          data-slot="updater-restart-required"
          className="rounded-xl border border-primary/35 bg-primary/10 px-4 py-3 text-xs leading-relaxed"
        >
          <p className="text-sm font-medium text-foreground">{status.message ?? '更新已安装，重启 DSH 后生效。'}</p>
          <p className="mt-1 text-muted-foreground">重启 DSH 后新版本才会被加载；重启后本区域会显示「已更新到 X」提示。</p>
        </div>
      ) : null}

      {status.phase === 'updated' ? (
        <div
          role="status"
          data-slot="updater-updated"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/10 px-4 py-3 text-xs"
        >
          <div>
            <p className="text-sm font-medium text-foreground">
              已更新到 {status.lastUpdated?.toVersion ?? status.currentVersion ?? '新版本'}
            </p>
            {status.lastUpdated ? (
              <p className="mt-1 text-muted-foreground">
                从 {status.lastUpdated.fromVersion} 更新到 {status.lastUpdated.toVersion}，当前已生效。
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-slot="updater-ack-button"
            disabled={busy !== null}
            onClick={() => void runAction('ack', {}, 'updater/acknowledge', 'POST')}
          >
            知道了
          </Button>
        </div>
      ) : null}

      {status.phase === 'legacy-fixed-source' ? (
        <div
          data-slot="updater-legacy"
          className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs leading-relaxed"
        >
          <div>
            <p className="text-sm font-medium text-foreground">当前为固定提交安装，无法自动发现后续版本</p>
            <p className="mt-1 text-muted-foreground">{status.legacy?.message}</p>
            {status.currentSource ? <p className="mt-1 break-all text-muted-foreground">当前来源：{status.currentSource}</p> : null}
          </div>
          {status.legacy?.command ? (
            <div className="rounded-md border border-border bg-background/70 px-3 py-2">
              <p className="text-muted-foreground">进入版本标签更新轨道的 DSH CLI 命令（使用当前实际 profile）：</p>
              <code data-slot="updater-legacy-command" className="mt-1 block break-all font-mono text-xs text-foreground">
                {status.legacy.command}
              </code>
              <p className="mt-1 text-muted-foreground">桌面端也可以在 DSH 的「插件」页面重装该插件。一次性迁移不会删除科研数据。</p>
            </div>
          ) : null}

          {migrationAvailable && candidate ? (
            <div className="flex flex-col gap-2">
              <div>
                <p className="font-medium text-foreground">发现可迁移的版本标签：{candidate.version}</p>
                <p className="mt-1 text-muted-foreground">{candidate.title}</p>
                {candidate.notes ? (
                  <p data-slot="updater-notes" className="mt-1 whitespace-pre-wrap text-muted-foreground">
                    {candidate.notes}
                  </p>
                ) : null}
              </div>
              {status.compatibility ? <CompatibilityNotice compatibility={status.compatibility} /> : null}
              {confirmMigration ? (
                <div
                  data-slot="updater-migration-confirm"
                  className="rounded-lg border border-border bg-background/70 px-3 py-2"
                >
                  <p className="text-foreground">
                    确认将当前固定提交安装迁移/重装为版本标签源 {candidate.tag}？迁移会走与更新相同的锁内事务，失败会恢复旧版本；完成后需重启 DSH，科研数据不受影响。
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="xs"
                      data-slot="updater-migration-confirm-button"
                      disabled={busy !== null}
                      onClick={() => void startInstall(true)}
                    >
                      确认迁移到 {candidate.version}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      data-slot="updater-migration-cancel-button"
                      disabled={busy !== null}
                      onClick={() => setConfirmMigration(false)}
                    >
                      暂不迁移
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-slot="updater-migrate-button"
                    disabled={disableControls || blocked}
                    onClick={() => setConfirmMigration(true)}
                  >
                    <DownloadIcon aria-hidden />
                    迁移到版本标签源 {candidate.version}
                  </Button>
                  <a
                    href={candidate.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center px-2 text-xs text-primary underline-offset-2 hover:underline"
                  >
                    查看发布说明 ↗
                  </a>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {status.phase === 'available' && candidate ? (
        <SettingsCard>
          <SettingsRow
            label="可用版本"
            description={`${channelLabel(status.channel)} 通道发现 ${candidate.version}${candidate.publishedAt ? ` · 发布于 ${candidate.publishedAt.slice(0, 10)}` : ''}`}
          >
            <span data-slot="updater-candidate-version">
              <Badge variant="secondary">{candidate.version}</Badge>
            </span>
          </SettingsRow>
          <SettingsRow stacked label={candidate.title || candidate.tag} description={candidate.notesAvailable === false ? '版本已确认，但 GitHub Release 更新说明暂时无法获取。' : '更新说明来自 GitHub Release，已按纯文本清洗；不会作为指令执行。'}>
            <div className="flex flex-col gap-2">
              <p
                data-slot="updater-notes"
                className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-background/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground"
              >
                {candidate.notesAvailable === false ? '更新说明暂时无法获取。' : (candidate.notes || '该版本没有填写更新说明。')}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={candidate.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-primary underline-offset-2 hover:underline"
                >
                  在 GitHub 查看发布说明 ↗
                </a>
              </div>
            </div>
          </SettingsRow>
        </SettingsCard>
      ) : null}

      {status.compatibility && status.phase === 'available' ? (
        <CompatibilityNotice compatibility={status.compatibility} />
      ) : null}

      {status.phase === 'available' && candidate ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            data-slot="updater-install-button"
            disabled={disableControls || blocked}
            onClick={() => void startInstall(false)}
          >
            <DownloadIcon aria-hidden />
            {busy === 'install' ? '正在准备更新…' : `更新到 ${candidate.version}`}
          </Button>
          <span className="text-xs text-muted-foreground">
            {blocked ? '当前 DSH 版本不满足目标版本要求，暂时不能安装。' : '点击后开始兼容预检与原地升级；完成后需重启 DSH 生效。'}
          </span>
        </div>
      ) : null}

      {status.phase === 'failed' ? (
        <div
          role="alert"
          data-slot="updater-failed"
          className="flex flex-col gap-2 rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs leading-relaxed"
        >
          <p className="text-sm font-medium text-foreground">{status.error?.message ?? status.message ?? '更新失败，旧版本保持不变。'}</p>
          {status.error ? (
            <p className="text-muted-foreground">
              错误码：{status.error.code}
              {status.error.profileName ? `；profile：${status.error.profileName}` : ''}
              {status.error.fromVersion ? `；当前版本：${status.error.fromVersion}` : ''}
              {status.error.toVersion ? `；目标版本：${status.error.toVersion}` : ''}
            </p>
          ) : null}
          {status.error?.recoveryCommand ? (
            <div className="rounded-md border border-border bg-background/70 px-3 py-2">
              <p className="text-muted-foreground">需要在 DSH Plugins 页面或使用 DSH CLI 修复时，可执行：</p>
              <code data-slot="updater-recovery-command" className="mt-1 block break-all font-mono text-xs text-foreground">
                {status.error.recoveryCommand}
              </code>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {candidate && status.error?.code !== 'UPDATE_REPAIR_FAILED' ? (
              isLegacy && migrationAvailable ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  data-slot="updater-retry-button"
                  disabled={disableControls || blocked}
                  onClick={() => setConfirmMigration(true)}
                >
                  重试迁移到 {candidate.version}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  data-slot="updater-retry-button"
                  disabled={disableControls || blocked}
                  onClick={() => void startInstall(false)}
                >
                  重试更新到 {candidate.version}
                </Button>
              )
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-slot="updater-retry-check-button"
              disabled={disableControls}
              onClick={() => void checkForUpdate()}
            >
              重新检查
            </Button>
          </div>
        </div>
      ) : null}

      {status.phase === 'channel-unavailable' ? (
        <div
          role="status"
          data-slot="updater-channel-unavailable"
          className="rounded-xl border border-border bg-card/60 px-4 py-3 text-xs leading-relaxed"
        >
          <p className="text-foreground">{status.message ?? '暂无可用版本'}</p>
          <p className="mt-1 text-muted-foreground">切换通道不会安装旧版本或预览版；请检查更新或选择其他通道。</p>
        </div>
      ) : null}

      {status.phase === 'up-to-date' ? (
        <div
          role="status"
          data-slot="updater-up-to-date"
          className="rounded-xl border border-border bg-card/60 px-4 py-3 text-xs text-muted-foreground"
        >
          {status.message ?? '已是最新版本'}
        </div>
      ) : null}

      {status.phase === 'unavailable' ? (
        <div
          role="alert"
          data-slot="updater-unavailable"
          className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs leading-relaxed"
        >
          <p className="text-foreground">{status.error?.message ?? status.message ?? '更新器当前不可用。'}</p>
          {status.error?.code ? <p className="mt-1 text-muted-foreground">错误码：{status.error.code}</p> : null}
        </div>
      ) : null}

      {status.phase === 'idle' ? (
        <div data-slot="updater-idle" className="rounded-xl border border-border bg-card/60 px-4 py-3 text-xs leading-relaxed">
          {checkFailed ? (
            <p role="status" data-slot="updater-check-failed" className="text-foreground">
              检查更新失败：{status.check.errorMessage ?? '请稍后重试。'}
              {status.check.errorCode ? `（${status.check.errorCode}）` : ''}
            </p>
          ) : (
            <p className="text-muted-foreground">
              {status.check.status === 'never' ? '尚未检查更新。点击「检查更新」查看当前通道的可用版本。' : '当前没有可用更新。'}
            </p>
          )}
        </div>
      ) : null}

      {status.phase !== 'idle' && checkFailed && status.phase !== 'installing' ? (
        <p role="status" data-slot="updater-check-failed" className="text-xs text-muted-foreground">
          最近一次检查更新失败：{status.check.errorMessage ?? '请稍后重试。'}
          {status.check.errorCode ? `（${status.check.errorCode}）` : ''}
        </p>
      ) : null}

      <details className="text-xs text-muted-foreground">
        <summary className="flex min-h-6 cursor-pointer items-center gap-1.5">
          <ShieldCheckIcon aria-hidden className="size-3.5" />
          更新安全边界与手动恢复
        </summary>
        <div className="mt-2 space-y-1.5 leading-relaxed">
          <p>更新只接受官方仓库的合法 Stable/Next 版本标签；Stable 不安装预览版，不降级，切回 Stable 只安装当前稳定版或更高的稳定版。</p>
          <p>安装前会校验目标版本声明的 DSH 兼容范围；需要更高 DSH 时会拒绝安装并提示先升级 DeepSeek Harness。当前 DSH 低于声明下界时宿主会禁用插件，界面无法给出升级提示，完整安装包负责保证 DSH 版本满足。</p>
          <p className="flex items-center gap-1.5">
            <TerminalIcon aria-hidden className="size-3.5" />
            更新失败且自动修复未完成时，可在 DSH Plugins 页面或使用 DSH CLI 执行 `dsh plugin --profile &lt;当前profile&gt; add &lt;旧版本来源&gt;` 手动修复。
          </p>
        </div>
      </details>
    </div>
  )
}
