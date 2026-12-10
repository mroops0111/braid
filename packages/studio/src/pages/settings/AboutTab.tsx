import type { LucideIcon } from 'lucide-react'
import { Bug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { GithubIcon } from '@/components/icons/GithubIcon'
import { McpEndpointCard } from './McpEndpointCard'
import { SettingsSection } from './SettingsForm'

const REPOSITORY_URL = 'https://github.com/mroops0111/braid'

export function AboutTab() {
  const { t } = useTranslation()
  const version = import.meta.env.VITE_BRAID_VERSION ?? 'dev'
  return (
    <div className="space-y-10">
      <SettingsSection title={t('admin.about.title')}>
        <div className="space-y-4 rounded-md border border-border bg-card p-4">
          <div className="flex items-baseline gap-2">
            <p className="text-base font-semibold text-foreground">Braid</p>
            <p className="text-2xs text-muted-foreground">{version}</p>
          </div>
          <div className="max-w-prose space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            <p className="text-foreground">{t('admin.about.tagline')}</p>
            <p>{t('admin.about.description')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
            <AboutLink href={REPOSITORY_URL} icon={GithubIcon} label={t('admin.about.githubRepository')} />
            <AboutLink href={`${REPOSITORY_URL}/issues`} icon={Bug} label={t('admin.about.reportAnIssue')} />
            <span className="ml-auto px-2 text-2xs text-muted-foreground">{t('admin.about.license')}</span>
          </div>
        </div>
      </SettingsSection>
      <McpEndpointCard />
    </div>
  )
}

function AboutLink({ href, icon: Icon, label }: { href: string, icon: LucideIcon, label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex h-9 w-fit items-center gap-2 rounded-md px-2 text-xs font-semibold text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <Icon className="size-3.5 text-muted-foreground" />
      {label}
    </a>
  )
}
