import type React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './ui/button'

interface ArmedConfirmBarProps {
  message: React.ReactNode
  confirmLabel: string
  confirmTone: 'primary' | 'destructive'
  disabled: boolean
  onCancel: () => void
  onConfirm: () => void
  errorMessage?: string | null
}

/**
 * Two-step destructive confirm pattern used across Settings, and Workspace Details.
 * The first click arms the action elsewhere, and this bar renders the message and the [Cancel] plus confirm pair.
 */
export function ArmedConfirmBar({
  message,
  confirmLabel,
  confirmTone,
  disabled,
  onCancel,
  onConfirm,
  errorMessage,
}: ArmedConfirmBarProps) {
  const { t } = useTranslation()
  // Esc takes back the armed step before anything around it closes, so a sheet holding the bar stays open.
  // Window capture runs ahead of the document listener a dialog uses for its own Escape.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || disabled)
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [onCancel, disabled])
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{message}</p>
      {errorMessage && <p className="text-xs text-destructive">{errorMessage}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={onCancel} disabled={disabled}>
          {t('common.cancel')}
        </Button>
        <Button
          size="sm"
          className={confirmTone === 'destructive'
            ? 'h-7 text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90'
            : 'h-7 text-xs'}
          onClick={onConfirm}
          disabled={disabled}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}
