import type { LucideIcon } from 'lucide-react'
import { Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { isLocale, SUPPORTED_LOCALES, useLocale } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { SettingsSection } from './SettingsForm'

export function AppearanceTab() {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const { locale, setLocale } = useLocale()
  return (
    <div className="space-y-10">
      <SettingsSection title={t('settings.appearance.themeTitle')} description={t('settings.appearance.deviceHint')}>
        <div role="radiogroup" aria-label={t('settings.appearance.themeTitle')} className="inline-flex items-center gap-0.5 rounded-md border border-border bg-card p-0.5">
          <Segment icon={Sun} label={t('settings.appearance.themeLight')} active={theme === 'light'} onClick={() => setTheme('light')} />
          <Segment icon={Moon} label={t('settings.appearance.themeDark')} active={theme === 'dark'} onClick={() => setTheme('dark')} />
        </div>
      </SettingsSection>

      <SettingsSection title={t('settings.appearance.languageTitle')} description={t('settings.appearance.deviceHint')}>
        <Select value={locale} onValueChange={value => isLocale(value) && setLocale(value)}>
          <SelectTrigger className="w-56 max-w-full text-sm" aria-label={t('settings.appearance.languageTitle')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUPPORTED_LOCALES.map(option => (
              <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsSection>
    </div>
  )
}

function Segment({ icon: Icon, label, active, onClick }: {
  icon?: LucideIcon
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded px-3 text-xs font-semibold transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        active ? 'bg-background text-foreground shadow-[inset_0_0_0_1.5px_var(--rule)]' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {Icon && <Icon className="size-3.5" />}
      {label}
    </button>
  )
}
