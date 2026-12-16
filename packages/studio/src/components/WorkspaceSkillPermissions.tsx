import type { SkillManifest, SkillPermission, WorkspaceMember } from '@braidhq/schema'
import type { TFunction } from 'i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Minus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { HintText } from '@/components/blocks/HintText'
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
import { queryKeys, useMe, useSkills, useUsers, useWorkspaceMembers } from '@/lib/queries'
import { bucketByGroup } from '@/lib/skillGroups'

type CellState = 'allow' | 'deny' | 'inherit'

function cycleState(current: CellState): CellState {
  if (current === 'inherit')
    return 'allow'
  if (current === 'allow')
    return 'deny'
  return 'inherit'
}

interface SectionHeaderProps {
  title: string
}

function SectionHeader({ title }: SectionHeaderProps) {
  return (
    <h3 className="flex min-h-8 items-center text-xs font-medium text-muted-foreground">
      {title}
    </h3>
  )
}

export function WorkspaceSkillPermissions({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const { data: members, isLoading: membersLoading } = useWorkspaceMembers(workspaceId)
  const { data: skills, isLoading: skillsLoading } = useSkills(workspaceId)
  const { data: allUsers } = useUsers()
  const { data: me } = useMe()

  if (membersLoading || skillsLoading) {
    return (
      <section>
        <SectionHeader title={t('workspace.permissions.title')} />
        <p className="mt-3 text-xs text-muted-foreground">{t('common.loading')}</p>
      </section>
    )
  }

  // Owners always pass the ACL gate regardless of overrides, so showing a row for them would be misleading.
  // Hidden skills are orchestration-only and never user-runnable, so they are not actionable here either.
  const visibleMembers = (members?.items ?? []).filter(m => m.role !== 'owner')
  // Mirror the Actions page column order, so members map cells to the page they'll find the skill on.
  // That order is ask, build by `order`, generate, then custom.
  const visibleSkills = orderSkillsForGrid((skills?.items ?? []).filter(s => !s.frontmatter.braid.hidden))

  if (visibleMembers.length === 0 || visibleSkills.length === 0) {
    return (
      <section>
        <SectionHeader title={t('workspace.permissions.title')} />
        <p className="mt-3 text-xs text-muted-foreground">
          {visibleMembers.length === 0
            ? t('workspace.permissions.noMembers')
            : t('workspace.permissions.noSkills')}
        </p>
      </section>
    )
  }

  return (
    <section>
      <SectionHeader title={t('workspace.permissions.title')} />
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {t('workspace.permissions.cycleHint')}
      </p>
      <CellLegend />
      {/* A grid this wide scrolls sideways inside its own box, with the member column pinned so a row keeps its name. */}
      <div className="mt-3 overflow-x-auto rounded-md border border-border bg-card scrollbar-thin">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-rule text-left text-xs font-medium text-muted-foreground">
              <th className="sticky left-0 z-10 bg-card px-3 py-2">{t('workspace.permissions.memberLabel')}</th>
              {visibleSkills.map(skill => (
                <th key={skill.id} className="px-2 py-2 text-center font-normal">
                  <HintText hint={skillTooltip(skill, t)} className="font-mono text-2xs text-foreground">
                    {skill.id.replace(/^braid-/, '')}
                  </HintText>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleMembers.map((member, idx) => (
              <PermissionRow
                key={member.userId}
                workspaceId={workspaceId}
                member={member}
                displayName={
                  allUsers?.items.find(u => u.id === member.userId)?.displayName ?? member.userId
                }
                skills={visibleSkills}
                isMe={me?.id === member.userId}
                isLast={idx === visibleMembers.length - 1}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function PermissionRow({ workspaceId, member, displayName, skills, isMe, isLast }: {
  workspaceId: string
  member: WorkspaceMember
  displayName: string
  skills: SkillManifest[]
  isMe: boolean
  isLast: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const patch = useMutation({
    mutationFn: (nextOverrides: Record<string, SkillPermission>) =>
      api.patchWorkspaceMember(workspaceId, member.userId, {
        // PATCH replaces skillOverrides wholesale, sending {} clears.
        skillOverrides: Object.keys(nextOverrides).length > 0 ? nextOverrides : {},
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workspaceMembers(workspaceId) })
    },
  })

  function flip(skillId: string) {
    const overrides = (member.skillOverrides ?? {}) as Record<string, SkillPermission>
    const current = (overrides[skillId] ?? 'inherit') as CellState
    const next = cycleState(current)
    const updated: Record<string, SkillPermission> = { ...overrides }
    if (next === 'inherit')
      delete updated[skillId]
    else
      updated[skillId] = next
    patch.mutate(updated)
  }

  return (
    <tr className={isLast ? '' : 'border-b border-border'}>
      <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-semibold text-foreground">{displayName}</span>
          {isMe && (
            <Badge variant="outline" className="border-rule text-2xs text-foreground">
              {t('workspace.permissions.currentUserLabel')}
            </Badge>
          )}
          <Badge variant="outline" className="text-2xs text-muted-foreground">
            {roleLabel(member.role, t)}
          </Badge>
        </div>
      </td>
      {skills.map((skill) => {
        const state = (member.skillOverrides?.[skill.id] ?? 'inherit') as CellState
        const allowedByDefault = skill.frontmatter.braid.allowedRoles.includes(member.role)
        return (
          <td key={skill.id} className="px-2 py-1.5 text-center">
            <button
              type="button"
              onClick={() => flip(skill.id)}
              disabled={patch.isPending}
              className="inline-flex size-9 items-center justify-center rounded-md outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
              title={cellTooltip(state, allowedByDefault, member.role, t)}
              aria-label={`${displayName}, ${skill.id}: ${cellTooltip(state, allowedByDefault, member.role, t)}`}
            >
              <CellIcon state={state} allowedByDefault={allowedByDefault} />
            </button>
          </td>
        )
      })}
    </tr>
  )
}

/**
 * An override is a mark in its family, allow as success and deny as danger.
 * Inherit stays a quiet dash in the default's family, so the cell still says what access is in effect,
 * while reading as weaker than a choice someone made.
 */
function CellIcon({ state, allowedByDefault }: { state: CellState, allowedByDefault: boolean }) {
  if (state === 'allow')
    return <Check aria-hidden className="size-4 text-success-ink" strokeWidth={2.5} />
  if (state === 'deny')
    return <X aria-hidden className="size-4 text-danger-ink" strokeWidth={2.5} />
  return (
    <Minus aria-hidden className={allowedByDefault ? 'size-4 text-success' : 'size-4 text-muted-foreground'} />
  )
}

/** What the three marks mean, set once above the grid rather than discovered one hover at a time. */
function CellLegend() {
  const { t } = useTranslation()
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <li className="flex items-center gap-1">
        <Check aria-hidden className="size-3.5 text-success-ink" strokeWidth={2.5} />
        {t('workspace.permissions.overrideAllow')}
      </li>
      <li className="flex items-center gap-1">
        <X aria-hidden className="size-3.5 text-danger-ink" strokeWidth={2.5} />
        {t('workspace.permissions.overrideDeny')}
      </li>
      <li className="flex items-center gap-1">
        <Minus aria-hidden className="size-3.5 text-success" />
        {t('workspace.permissions.legendInherit')}
      </li>
    </ul>
  )
}

function roleLabel(role: WorkspaceMember['role'], t: TFunction): string {
  return role === 'owner'
    ? t('workspace.details.roleOwner')
    : role === 'maintainer'
      ? t('workspace.details.roleMaintainer')
      : t('workspace.details.roleGuest')
}

function skillTooltip(skill: SkillManifest, t: TFunction): string {
  return t('workspace.permissions.defaultRoles', { roles: skill.frontmatter.braid.allowedRoles.map(role => roleLabel(role, t)).join(', ') })
}

function cellTooltip(state: CellState, allowedByDefault: boolean, role: WorkspaceMember['role'], t: TFunction): string {
  if (state === 'allow')
    return t('workspace.permissions.overrideAllow')
  if (state === 'deny')
    return t('workspace.permissions.overrideDeny')
  const stateLabel = allowedByDefault ? t('workspace.permissions.allowedLabel') : t('workspace.permissions.deniedLabel')
  return t('workspace.permissions.inheritTooltip', { state: stateLabel, role: roleLabel(role, t) })
}

function orderSkillsForGrid(skills: SkillManifest[]): SkillManifest[] {
  const buckets = bucketByGroup(skills)
  return [...buckets.ask, ...buckets.build, ...buckets.generate, ...buckets.custom]
}
