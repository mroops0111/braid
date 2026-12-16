import { useTranslation } from 'react-i18next'
import { MentionTextarea } from './references/MentionTextarea'
import { Label } from './ui/label'

interface MarkdownDescriptionFieldProps {
  id: string
  value: string
  onChange: (next: string) => void
  label?: string
  placeholder?: string
  helperText?: string
  rows?: number
  disabled?: boolean
}

/**
 * Shared multiline editor for Markdown text fields persisted to PRODUCT.md.
 * Workspace, per-source, and per-MCP descriptions all use this,
 * so the surface, sizing, and hint stay consistent across create and edit.
 * The agent reads the same raw text at skill runtime,
 * so the placeholder coaches authors to write something it can act on.
 */
export function MarkdownDescriptionField({
  id,
  value,
  onChange,
  label,
  placeholder,
  helperText,
  rows = 4,
  disabled,
}: MarkdownDescriptionFieldProps) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label ?? t('common.descriptionField.label')}</Label>
      <MentionTextarea
        id={id}
        value={value}
        onChange={onChange}
        placeholder={placeholder ?? t('common.descriptionField.placeholder')}
        rows={rows}
        {...(disabled === undefined ? {} : { disabled })}
      />
      {/* An empty string asks for no hint, so only an absent one falls back to the default. */}
      {(helperText ?? t('common.descriptionField.helper')) && <p className="text-xs text-muted-foreground">{helperText ?? t('common.descriptionField.helper')}</p>}
    </div>
  )
}
