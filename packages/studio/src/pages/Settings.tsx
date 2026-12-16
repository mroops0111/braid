import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListRow } from '@/components/ListRow'
import { UserPicker } from '@/components/UserPicker'
import { isDesktop } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { useWorkspacePolicy } from '@/policy'
import { AboutTab } from './settings/AboutTab'
import { AgentTab } from './settings/AgentTab'
import { AppearanceTab } from './settings/AppearanceTab'
import { ServersTab } from './settings/ServersTab'
import { UsersTab } from './settings/UsersTab'

type SettingsTab = 'servers' | 'users' | 'agent' | 'appearance' | 'about'

// i18next types the key, so the map is written out rather than derived.
const TAB_LABEL_KEYS = {
  servers: 'admin.navigation.servers',
  users: 'admin.navigation.users',
  agent: 'admin.navigation.agent',
  appearance: 'admin.navigation.appearance',
  about: 'admin.navigation.about',
} as const

/**
 * The tabs a given viewer may open, in nav order.
 *
 * Rendering the nav and the panel from one list keeps them from drifting,
 * so a tab can never appear without the panel behind it.
 */
function visibleTabs(viewer: { canManageServers: boolean, isAdmin: boolean }): readonly SettingsTab[] {
  return [
    ...(viewer.canManageServers ? ['servers' as const] : []),
    ...(viewer.isAdmin ? ['users' as const] : []),
    // Everyone's own, since a credential belongs to the person, rather than to whoever administers the server.
    'agent' as const,
    'appearance' as const,
    'about' as const,
  ]
}

export function SettingsPage({ navButton }: {
  /** The drawer button on a compact window, drawn in this page's own header since it has no workspace header. */
  navButton?: ReactNode
} = {}) {
  const { t } = useTranslation()
  // A page served by a server speaks only to that server, so the server list is a desktop affordance.
  // In a browser the same need is met by a new tab.
  const canManageServers = isDesktop()
  const { isServerAdmin: isAdmin, loading: policyLoading } = useWorkspacePolicy(null)
  const [chosen, setChosen] = useState<SettingsTab | null>(null)
  const tabs = visibleTabs({ canManageServers, isAdmin })
  // Landing on the first tab keeps the default aligned with the nav,
  // rather than pinning one that a given viewer may not even see.
  // A choice that outlives the viewer's access falls back the same way.
  const tab = chosen !== null && tabs.includes(chosen) ? chosen : tabs[0]!
  // The admin tabs hang on `/users/me`, so rendering before it lands would widen the nav under the pointer.
  if (policyLoading)
    return <div className="flex h-full flex-col" />
  return (
    <div className="flex h-full flex-col">
      <header className={cn('flex h-13 shrink-0 items-center justify-between gap-3 border-b-[3px] border-rule bg-card', navButton ? 'px-2' : 'px-4')}>
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          {navButton}
          {/* Set like the workspace header's breadcrumb, so the shell's top line reads the same on every page. */}
          <h1 className="truncate px-2 font-normal text-foreground">{t('admin.title')}</h1>
        </div>
        <UserPicker />
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* A column of rows beside the panel from md up, and a strip of tabs above it below md,
            where a 240px column would leave the form a sliver.
            The column takes its full 240px only from xl, so at 768 and 1024 the Users table keeps its tags and actions. */}
        <nav aria-label={t('admin.title')} className="shrink-0 border-b border-border md:w-44 md:border-b-0 md:border-r xl:w-60">
          <ul className="hidden md:block">
            {tabs.map(value => (
              <SettingsNavRow
                key={value}
                label={t(TAB_LABEL_KEYS[value])}
                value={value}
                active={tab === value}
                onClick={setChosen}
              />
            ))}
          </ul>
          <ul className="flex gap-1 overflow-x-auto px-3 py-2 scrollbar-thin md:hidden">
            {tabs.map(value => (
              <li key={value} className="shrink-0">
                <button
                  type="button"
                  aria-current={tab === value || undefined}
                  onClick={() => setChosen(value)}
                  className={cn(
                    'h-9 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors',
                    tab === value
                      ? 'bg-card text-foreground shadow-[inset_0_0_0_1.5px_var(--rule)]'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {t(TAB_LABEL_KEYS[value])}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
          <div className="max-w-2xl px-4 py-5 md:px-8 md:py-8">
            {tab === 'servers' && <ServersTab />}
            {tab === 'users' && <UsersTab />}
            {tab === 'agent' && <AgentTab />}
            {tab === 'appearance' && <AppearanceTab />}
            {tab === 'about' && <AboutTab />}
          </div>
        </div>
      </div>
    </div>
  )
}

function SettingsNavRow({ label, value, active, onClick }: {
  label: string
  value: SettingsTab
  active: boolean
  onClick: (next: SettingsTab) => void
}) {
  return (
    <ListRow active={active} onClick={() => onClick(value)}>
      <span className="text-xs font-medium">{label}</span>
    </ListRow>
  )
}
