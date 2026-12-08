import type { TFunction } from 'i18next'
import { Check, Globe, Laptop, Loader2, LogIn, LogOut, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { clearAuthToken } from '@/lib/authToken'
import {
  addRemote,
  getTokenFor,
  LOCAL_REMOTE_ID,
  removeRemote,
  setActiveRemoteId,
  useActiveRemoteId,
  useRemotes,
} from '@/lib/remotes'
import { DEFAULT_SERVER_URL, getServerUrlFor } from '@/lib/serverUrl'
import { startSignIn } from '@/lib/signIn'
import { Field, FormPlate, SettingsSection } from './SettingsForm'

export function ServersTab() {
  const { t } = useTranslation()
  const remotes = useRemotes()
  const activeId = useActiveRemoteId()
  const [adding, setAdding] = useState(false)
  return (
    <div className="space-y-10">
      <SettingsSection
        title={t('admin.servers.connections')}
        // At the title's trailing edge, where Users keeps its own add action, so the two tabs offer it in one place.
        action={!adding && (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)} className="h-8 text-xs">
            <Plus className="size-3.5" />
            {t('admin.servers.addRemoteButton')}
          </Button>
        )}
      >
        <ul className="overflow-hidden rounded-md border border-border bg-card">
          <ServerRow
            id={LOCAL_REMOTE_ID}
            name={t('admin.servers.localName')}
            url={getServerUrlFor(LOCAL_REMOTE_ID)}
            isLocal
            isActive={activeId === LOCAL_REMOTE_ID}
          />
          {remotes.map(remote => (
            <ServerRow
              key={remote.id}
              id={remote.id}
              name={remote.name}
              url={remote.url}
              isActive={activeId === remote.id}
            />
          ))}
        </ul>
        {adding && <AddRemoteForm onClose={() => setAdding(false)} />}
      </SettingsSection>
    </div>
  )
}

interface ServerRowProps {
  id: string
  name: string
  url: string
  isLocal?: boolean
  isActive: boolean
}

function ServerRow({ id, name, url, isLocal, isActive }: ServerRowProps) {
  const { t } = useTranslation()
  const token = isLocal ? null : getTokenFor(id)
  const connected = isLocal || !!token
  const [armedForRemove, setArmedForRemove] = useState(false)

  function beginSignIn() {
    void startSignIn(url, id)
  }

  function disconnect() {
    clearAuthToken(id)
    if (isActive)
      setActiveRemoteId(LOCAL_REMOTE_ID)
  }

  function activate() {
    setActiveRemoteId(id)
  }

  function confirmRemove() {
    removeRemote(id)
    setArmedForRemove(false)
  }

  return (
    <li className="border-b border-border p-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          {isLocal
            ? <Laptop className="size-4 shrink-0 text-muted-foreground" />
            : <Globe className="size-4 shrink-0 text-muted-foreground" />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-semibold">{name}</span>
              <ConnectionBadge isActive={isActive} connected={connected} />
            </div>
            <p className="truncate font-mono text-2xs text-muted-foreground">{url}</p>
          </div>
        </div>
        {!armedForRemove && (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {!isActive && connected && (
              <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={activate}>
                <Check className="size-3.5" />
                {t('admin.servers.useThisButton')}
              </Button>
            )}
            {!isLocal && !connected && (
              <Button variant="default" size="sm" className="h-8 text-xs" onClick={beginSignIn}>
                <LogIn className="size-3.5" />
                {t('common.signIn')}
              </Button>
            )}
            {!isLocal && connected && (
              <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={disconnect}>
                <LogOut className="size-3.5" />
                {t('common.signOut')}
              </Button>
            )}
            {!isLocal && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setArmedForRemove(true)}
                title={t('admin.servers.removeServerButton')}
                aria-label={t('admin.servers.removeServerButton')}
                className="text-danger-ink hover:bg-danger-muted hover:text-danger-ink"
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        )}
      </div>
      {armedForRemove && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('admin.servers.removeConfirm', { name })}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setArmedForRemove(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmRemove}>
              {t('admin.servers.removePermanentlyButton')}
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * One connection state per server, in the status families every surface shares.
 * The server in use is boxed in ink, the "you are here" of a list.
 * A signed-in one has succeeded, and one waiting on a sign-in waits on the reader.
 * The registry has no connection statuses of its own yet, so each borrows the status whose family it belongs to.
 */
function ConnectionBadge({ isActive, connected }: { isActive: boolean, connected: boolean }) {
  const { t } = useTranslation()
  if (isActive) {
    return (
      <span className="inline-flex items-center rounded-md border border-rule px-1.5 py-0.5 text-2xs font-medium text-foreground">
        {t('admin.servers.active')}
      </span>
    )
  }
  if (connected)
    return <StatusBadge status="connected" label={t('admin.servers.connected')} />
  return <StatusBadge status="notSignedIn" label={t('admin.servers.notSignedIn')} />
}

/** A probe failure carried as a message key, so the form can say it in the reader's language. */
class ProbeError extends Error {
  constructor(readonly key: 'unreachable' | 'status' | 'notJson' | 'notBraid', readonly params: Record<string, string> = {}) {
    super(key)
  }
}

function probeMessage(t: TFunction, err: ProbeError): string {
  switch (err.key) {
    case 'unreachable': return t('admin.servers.probe.unreachable', { url: err.params.url, reason: err.params.reason })
    case 'status': return t('admin.servers.probe.status', { status: err.params.status })
    case 'notJson': return t('admin.servers.probe.notJson')
    case 'notBraid': return t('admin.servers.probe.notBraid')
  }
}

async function probeBraidServer(url: string): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${url}/auth/config`, { method: 'GET' })
  }
  catch (err) {
    throw new ProbeError('unreachable', { url, reason: err instanceof Error ? err.message : '' })
  }
  if (!response.ok)
    throw new ProbeError('status', { status: String(response.status) })
  let body: unknown
  try {
    body = await response.json()
  }
  catch {
    throw new ProbeError('notJson')
  }
  if (typeof body !== 'object' || body === null || !('requiresAuth' in body) || !('loginProvider' in body))
    throw new ProbeError('notBraid')
}

function AddRemoteForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [validating, setValidating] = useState(false)

  function reset() {
    setName('')
    setUrl('')
    setError(null)
    setValidating(false)
    onClose()
  }

  async function save() {
    setError(null)
    const trimmedUrl = url.trim().replace(/\/$/, '')
    if (!trimmedUrl) {
      setError(t('admin.servers.urlRequired'))
      return
    }
    try {
      const parsed = new URL(trimmedUrl)
      if (!parsed.protocol.startsWith('http')) {
        setError(t('admin.servers.urlMustBeHttp'))
        return
      }
    }
    catch {
      setError(t('admin.servers.invalidUrl'))
      return
    }
    setValidating(true)
    try {
      await probeBraidServer(trimmedUrl)
    }
    catch (err) {
      setError(err instanceof ProbeError ? probeMessage(t, err) : err instanceof Error ? err.message : String(err))
      setValidating(false)
      return
    }
    const finalName = name.trim() || new URL(trimmedUrl).host
    addRemote({ name: finalName, url: trimmedUrl })
    reset()
  }

  return (
    <FormPlate
      title={t('admin.servers.newServer')}
      footer={(
        <>
          <Button variant="ghost" size="sm" onClick={reset} disabled={validating}>{t('common.cancel')}</Button>
          <Button size="sm" onClick={save} disabled={validating}>
            {validating && <Loader2 className="size-3.5 animate-spin" />}
            {validating ? t('admin.servers.verifying') : t('common.save')}
          </Button>
        </>
      )}
    >
      <Field label={t('admin.servers.url')} htmlFor="add-remote-url" error={error}>
        <Input
          id="add-remote-url"
          type="url"
          autoFocus
          placeholder={DEFAULT_SERVER_URL}
          value={url}
          aria-invalid={error !== null || undefined}
          onChange={e => setUrl(e.target.value)}
        />
      </Field>
      <Field label={t('admin.servers.optionalLabel')} htmlFor="add-remote-name">
        <Input
          id="add-remote-name"
          placeholder={t('admin.servers.namePlaceholder')}
          value={name}
          onChange={e => setName(e.target.value)}
        />
      </Field>
    </FormPlate>
  )
}
