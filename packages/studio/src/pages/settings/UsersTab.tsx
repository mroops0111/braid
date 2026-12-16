import type { AdminUser } from '@/lib/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Loader2, MoreHorizontal, Plus, Shield, Trash2 } from 'lucide-react'
import { DropdownMenu as DropdownPrimitive } from 'radix-ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArmedConfirmBar } from '@/components/ArmedConfirmBar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { humaniseApiError } from '@/lib/errors'
import { queryKeys, useAdminInvites, useAdminUsers, useMe } from '@/lib/queries'
import { Field, FormPlate, SELECT_CLASS, SettingsSection } from './SettingsForm'

function isPlausibleEmail(value: string): boolean {
  if (/\s/.test(value))
    return false
  const at = value.indexOf('@')
  if (at <= 0 || at === value.length - 1)
    return false
  const domain = value.slice(at + 1)
  const dot = domain.indexOf('.')
  return dot > 0 && dot < domain.length - 1
}

type ServerRole = AdminUser['serverRole']
type WorkspaceRole = AdminUser['workspaces'][number]['role']

/** A server role by its translated name, never its code. */
function useServerRoleLabel(): (role: ServerRole) => string {
  const { t } = useTranslation()
  return role => role === 'admin' ? t('admin.users.roleAdmin') : t('admin.users.roleUser')
}

/** A workspace role by the name the workspace details sheet gives it. */
function useWorkspaceRoleLabel(): (role: WorkspaceRole) => string {
  const { t } = useTranslation()
  return role => role === 'owner'
    ? t('workspace.details.roleOwner')
    : role === 'maintainer'
      ? t('workspace.details.roleMaintainer')
      : t('workspace.details.roleGuest')
}

export function UsersTab() {
  return (
    <div className="space-y-10">
      <InvitesSection />
      <UsersSection />
    </div>
  )
}

function InvitesSection() {
  const { t } = useTranslation()
  const { data, isLoading, error } = useAdminInvites(true)
  const [adding, setAdding] = useState(false)
  return (
    <SettingsSection
      title={t('admin.users.pendingInvitations')}
      action={!adding && (
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)} className="h-8 text-xs">
          <Plus className="size-3.5" />
          {t('admin.users.addInvitationButton')}
        </Button>
      )}
    >
      {error && <p className="text-xs text-danger-ink">{humaniseApiError(error)}</p>}
      {isLoading
        ? <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
        : data && data.items.length === 0
          ? <p className="text-xs text-muted-foreground">{t('admin.users.emptyDescription')}</p>
          : (
              <ul className="overflow-hidden rounded-md border border-border bg-card">
                {data?.items.map(invite => (
                  <InviteRow key={invite.email} email={invite.email} role={invite.serverRole} />
                ))}
              </ul>
            )}
      {adding && <AddInviteForm onClose={() => setAdding(false)} />}
    </SettingsSection>
  )
}

function InviteRow({ email, role }: { email: string, role: ServerRole }) {
  const { t } = useTranslation()
  const roleLabel = useServerRoleLabel()
  const qc = useQueryClient()
  const [armed, setArmed] = useState(false)
  const revoke = useMutation({
    mutationFn: () => api.revokeInvite(email),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminInvites() })
    },
  })
  return (
    <li className="border-b border-border px-3 py-2 text-xs last:border-b-0">
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <span className="min-w-0 truncate font-mono">{email}</span>
        <Badge variant="outline" className="text-2xs text-muted-foreground">
          {roleLabel(role)}
        </Badge>
        {!armed && (
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('admin.users.revokeInvitation')}
            aria-label={t('admin.users.revokeInvitation')}
            className="ml-auto text-danger-ink hover:bg-danger-muted hover:text-danger-ink"
            onClick={() => setArmed(true)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        )}
      </div>
      {armed && (
        <div className="mt-1 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2">
          <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setArmed(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="h-8 text-xs"
            onClick={() => revoke.mutate()}
            disabled={revoke.isPending}
          >
            {t('admin.users.revokeButton')}
          </Button>
        </div>
      )}
    </li>
  )
}

function AddInviteForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const roleLabel = useServerRoleLabel()
  const qc = useQueryClient()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<ServerRole>('user')
  const [error, setError] = useState<string | null>(null)
  const add = useMutation({
    mutationFn: () => api.addInvite({ email: email.trim().toLowerCase(), serverRole: role }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminInvites() })
      onClose()
    },
    onError: (err) => {
      setError(humaniseApiError(err))
    },
  })

  function submit() {
    setError(null)
    const trimmed = email.trim()
    if (!isPlausibleEmail(trimmed)) {
      setError(t('admin.users.invalidEmail'))
      return
    }
    add.mutate()
  }

  return (
    <FormPlate
      title={t('admin.users.newInvitation')}
      footer={(
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={add.isPending}>{t('common.cancel')}</Button>
          <Button size="sm" onClick={submit} disabled={add.isPending}>
            {add.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {add.isPending ? t('common.saving') : t('common.save')}
          </Button>
        </>
      )}
    >
      <Field label={t('admin.users.email')} htmlFor="invite-email" error={error}>
        <Input
          id="invite-email"
          type="email"
          autoFocus
          placeholder={t('admin.users.invitationEmailPlaceholder')}
          value={email}
          aria-invalid={error !== null || undefined}
          onChange={e => setEmail(e.target.value)}
        />
      </Field>
      <Field label={t('admin.users.initialServerRole')} htmlFor="invite-role">
        <select
          id="invite-role"
          value={role}
          onChange={e => setRole(e.target.value as ServerRole)}
          className={SELECT_CLASS}
        >
          <option value="user">{roleLabel('user')}</option>
          <option value="admin">{roleLabel('admin')}</option>
        </select>
      </Field>
    </FormPlate>
  )
}

function UsersSection() {
  const { t } = useTranslation()
  const { data, isLoading } = useAdminUsers(true)
  const { data: me } = useMe()
  const sorted = data ? sortUsers(data.items, me?.id) : []
  return (
    <SettingsSection title={t('admin.users.title')}>
      {isLoading
        ? <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
        : (
            // A table this wide scrolls sideways inside its own box in a narrow window, rather than crushing its columns.
            // `relative` makes the box the containing block of the visually hidden header,
            // which otherwise positions against the page and widens it by the table's overflow.
            <div className="relative overflow-x-auto rounded-md border border-border bg-card scrollbar-thin">
              <table className="w-full min-w-[28rem] text-xs">
                <thead>
                  <tr className="border-b border-rule text-left text-xs font-medium text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{t('admin.users.columnUser')}</th>
                    <th className="px-3 py-2 font-medium">{t('common.role')}</th>
                    <th className="px-3 py-2 font-medium">{t('admin.users.columnWorkspaces')}</th>
                    {/* Pinned to the right edge, so the actions stay in reach while the wider columns scroll under them. */}
                    <th className="sticky right-0 bg-card px-3 py-2 font-medium"><span className="sr-only">{t('common.actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((user, idx) => (
                    <UserRow
                      key={user.id}
                      user={user}
                      isMe={me?.id === user.id}
                      isLast={idx === sorted.length - 1}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </SettingsSection>
  )
}

function WorkspaceList({ workspaces }: { workspaces: AdminUser['workspaces'] }) {
  const { t } = useTranslation()
  const roleLabel = useWorkspaceRoleLabel()
  if (workspaces.length === 0)
    return <span className="text-2xs text-muted-foreground">{t('common.none')}</span>
  return (
    <ul className="flex flex-wrap gap-1">
      {workspaces.map(w => (
        <li
          key={w.workspaceId}
          className="inline-flex items-center gap-1.5 rounded-sm border border-border px-1.5 py-0.5 text-2xs"
        >
          <span className="font-mono text-foreground">{w.workspaceId}</span>
          <span className="text-muted-foreground">{roleLabel(w.role)}</span>
        </li>
      ))}
    </ul>
  )
}

// Self pinned at the top so the admin always sees their own row first,
// they need it to know they cannot demote themselves.
// Admins come next so the privileged accounts cluster.
// Within each tier, sort by displayName for a predictable scan.
function sortUsers(users: AdminUser[], myId: string | undefined): AdminUser[] {
  return [...users].sort((a, b) => {
    if (myId) {
      if (a.id === myId)
        return -1
      if (b.id === myId)
        return 1
    }
    if (a.serverRole !== b.serverRole)
      return a.serverRole === 'admin' ? -1 : 1
    return a.displayName.localeCompare(b.displayName)
  })
}

function UserRow({ user, isMe, isLast }: { user: AdminUser, isMe: boolean, isLast: boolean }) {
  const { t } = useTranslation()
  const roleLabel = useServerRoleLabel()
  const qc = useQueryClient()
  const [armedAction, setArmedAction] = useState<'role' | 'delete' | null>(null)
  const flip = useMutation({
    mutationFn: (next: 'admin' | 'user') => api.adminUpdateUserRole(user.id, next),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminUsers() })
      qc.invalidateQueries({ queryKey: queryKeys.users() })
      setArmedAction(null)
    },
  })
  const remove = useMutation({
    mutationFn: () => api.adminDeleteUser(user.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.adminUsers() })
      qc.invalidateQueries({ queryKey: queryKeys.users() })
      setArmedAction(null)
    },
  })
  const nextRole = user.serverRole === 'admin' ? 'user' : 'admin'
  const nextRoleLabel = nextRole === 'admin' ? t('admin.users.makeAdminButton') : t('admin.users.makeUserButton')
  const secondary = user.email ?? user.id
  // The server refuses these edits, a service account is reseeded on boot.
  const isServiceAccount = user.kind === 'service'
  const canManage = !isMe && !isServiceAccount
  const rowClass = isLast ? 'align-top' : 'border-b border-border align-top'
  return (
    <>
      <tr className={rowClass}>
        <td className="px-3 py-2">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold">{user.displayName}</span>
            {isMe && (
              <Badge variant="outline" className="border-rule text-2xs text-foreground">
                {t('admin.users.currentUserLabel')}
              </Badge>
            )}
            {isServiceAccount && (
              <Badge variant="outline" className="text-2xs text-muted-foreground">
                {t('admin.users.serviceAccountLabel')}
              </Badge>
            )}
          </div>
          <div className="truncate font-mono text-2xs text-muted-foreground">{secondary}</div>
        </td>
        <td className="px-3 py-2">
          <Badge
            variant="outline"
            className={`text-2xs ${user.serverRole === 'admin' ? 'text-foreground' : 'text-muted-foreground'}`}
          >
            {user.serverRole === 'admin' && <Shield className="size-3.5" />}
            {roleLabel(user.serverRole)}
          </Badge>
        </td>
        <td className="px-3 py-2">
          <WorkspaceList workspaces={user.workspaces} />
        </td>
        <td className="sticky right-0 bg-card px-3 py-2 text-right">
          {!canManage
            ? null
            : (
                <DropdownPrimitive.Root>
                  <DropdownPrimitive.Trigger asChild>
                    <Button variant="ghost" size="icon-sm" title={t('admin.users.userActions')} aria-label={t('admin.users.userActions')}>
                      <MoreHorizontal className="size-3.5" />
                    </Button>
                  </DropdownPrimitive.Trigger>
                  <DropdownPrimitive.Portal>
                    <DropdownPrimitive.Content
                      align="end"
                      sideOffset={4}
                      className="z-50 min-w-36 rounded-md border border-border bg-popover p-1 text-xs shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0"
                    >
                      <DropdownPrimitive.Item
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none hover:bg-accent focus:bg-accent"
                        onSelect={() => setArmedAction('role')}
                      >
                        <ChevronDown className="size-3.5" />
                        {nextRoleLabel}
                      </DropdownPrimitive.Item>
                      <DropdownPrimitive.Separator className="my-1 h-px bg-border" />
                      <DropdownPrimitive.Item
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-danger-ink outline-none hover:bg-danger-muted focus:bg-danger-muted"
                        onSelect={() => setArmedAction('delete')}
                      >
                        <Trash2 className="size-3.5" />
                        {t('admin.users.deleteUserButton')}
                      </DropdownPrimitive.Item>
                    </DropdownPrimitive.Content>
                  </DropdownPrimitive.Portal>
                </DropdownPrimitive.Root>
              )}
        </td>
      </tr>
      {armedAction && canManage && (
        <tr className="border-b border-border bg-muted/40">
          <td colSpan={4} className="px-3 py-2">
            {armedAction === 'role'
              ? (
                  <ArmedConfirmBar
                    message={t('admin.users.setRoleConfirm', { name: user.displayName, role: roleLabel(nextRole) })}
                    confirmLabel={flip.isPending ? t('common.saving') : nextRoleLabel}
                    confirmTone="primary"
                    disabled={flip.isPending}
                    onCancel={() => setArmedAction(null)}
                    onConfirm={() => flip.mutate(nextRole)}
                    errorMessage={flip.error ? humaniseApiError(flip.error) : null}
                  />
                )
              : (
                  <ArmedConfirmBar
                    message={t('admin.users.deleteConfirm', { name: user.displayName })}
                    confirmLabel={remove.isPending ? t('admin.users.deleting') : t('admin.users.deletePermanentlyButton')}
                    confirmTone="destructive"
                    disabled={remove.isPending}
                    onCancel={() => setArmedAction(null)}
                    onConfirm={() => remove.mutate()}
                    errorMessage={remove.error ? humaniseApiError(remove.error) : null}
                  />
                )}
          </td>
        </tr>
      )}
    </>
  )
}
