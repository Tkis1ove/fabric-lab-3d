import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  tone = 'cyan',
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  hint?: string
  tone?: 'cyan' | 'blue' | 'amber' | 'red' | 'violet' | 'green'
}) {
  return (
    <label className={`fl-toggle fl-toggle--${tone}`} title={hint || label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="fl-toggle__track" aria-hidden="true"><span className="fl-toggle__thumb" /></span>
      <span className="fl-toggle__label">{label}</span>
    </label>
  )
}

export function ConfirmButton({
  label,
  confirmLabel = '再次点击确认',
  onConfirm,
  className = 'fl-btn fl-btn--danger-ghost',
  title,
}: {
  label: ReactNode
  confirmLabel?: string
  onConfirm: () => void
  className?: string
  title?: string
}) {
  const [armed, setArmed] = useState(false)
  const timerRef = useRef<number | null>(null)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => clearTimer, [])

  return (
    <button
      type="button"
      className={`${className}${armed ? ' is-armed' : ''}`}
      title={title}
      onClick={() => {
        if (armed) {
          clearTimer()
          setArmed(false)
          onConfirm()
        } else {
          setArmed(true)
          clearTimer()
          timerRef.current = window.setTimeout(() => {
            setArmed(false)
            timerRef.current = null
          }, 2800)
        }
      }}
    >
      {armed ? confirmLabel : label}
    </button>
  )
}

export function Meter({ ratio, tone = 'cyan' }: { ratio: number; tone?: 'cyan' | 'blue' | 'green' | 'amber' | 'red' | 'violet' }) {
  const clamped = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0
  return (
    <div className={`fl-meter fl-meter--${tone}`} aria-hidden="true">
      <span className="fl-meter__fill" style={{ width: `${clamped * 100}%` }} />
    </div>
  )
}

export function FoldCard({
  title,
  subtitle,
  defaultOpen = false,
  open,
  onOpenChange,
  children,
  className = '',
  badge,
}: {
  title: string
  subtitle?: string
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
  className?: string
  badge?: ReactNode
}) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen)
  const isOpen = open !== undefined ? open : innerOpen
  return (
    <section className={`fl-fold ${className}`}>
      <button
        type="button"
        className="fl-fold__head"
        onClick={() => {
          const next = !isOpen
          if (open === undefined) setInnerOpen(next)
          onOpenChange?.(next)
        }}
        aria-expanded={isOpen}
      >
        <span className="fl-fold__chevron">{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        <span className="fl-fold__titles">
          <span className="fl-fold__title">{title}</span>
          {subtitle && <span className="fl-fold__sub">{subtitle}</span>}
        </span>
        {badge && <span className="fl-fold__badge" onClick={(e) => e.stopPropagation()}>{badge}</span>}
      </button>
      {isOpen && <div className="fl-fold__body">{children}</div>}
    </section>
  )
}

export function InlineNotice({ tone = 'info', children }: { tone?: 'info' | 'success' | 'warn' | 'error'; children: ReactNode }) {
  if (!children) return null
  return <div className={`fl-inline-notice fl-inline-notice--${tone}`} role="status">{children}</div>
}
