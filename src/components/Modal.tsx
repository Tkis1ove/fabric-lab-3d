import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

type Entry = { id: string; onClose: () => void }
const stack: Entry[] = []
let listenerInstalled = false

function handleGlobalModalKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  const top = stack[stack.length - 1]
  if (!top) return
  e.preventDefault()
  e.stopPropagation()
  e.stopImmediatePropagation()
  top.onClose()
}

function pushModal(entry: Entry) {
  const idx = stack.findIndex((item) => item.id === entry.id)
  if (idx >= 0) stack.splice(idx, 1)
  stack.push(entry)
  if (!listenerInstalled && typeof window !== 'undefined') {
    window.addEventListener('keydown', handleGlobalModalKeyDown, true)
    listenerInstalled = true
  }
}

function removeModal(id: string) {
  const idx = stack.findIndex((item) => item.id === id)
  if (idx >= 0) stack.splice(idx, 1)
  if (stack.length === 0 && listenerInstalled && typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleGlobalModalKeyDown, true)
    listenerInstalled = false
  }
}

export interface ModalProps {
  title: ReactNode
  subtitle?: ReactNode
  icon?: ReactNode
  children: ReactNode
  onClose?: () => void
  className?: string
  width?: number | string
  height?: number | string
  headerExtra?: ReactNode
  footer?: ReactNode
}

export default function Modal({
  title,
  subtitle,
  icon,
  children,
  onClose,
  className = '',
  width = 720,
  height,
  headerExtra,
  footer,
}: ModalProps) {
  const id = useId()
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!onClose) return
    pushModal({ id, onClose: () => closeRef.current?.() })
    return () => removeModal(id)
  }, [id, Boolean(onClose)])

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) onClose()
      }}
    >
      <div
        className={`fl-modal ${className}`}
        style={{ width: typeof width === 'number' ? `min(${width}px, 94vw)` : width, height }}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="fl-modal__head">
          {icon && <div className="fl-modal__icon">{icon}</div>}
          <div className="fl-modal__head-text">
            <h2 className="fl-modal__title">{title}</h2>
            {subtitle && <div className="fl-modal__subtitle">{subtitle}</div>}
          </div>
          {headerExtra && <div className="fl-modal__head-extra">{headerExtra}</div>}
          {onClose && (
            <button type="button" className="fl-icon-btn fl-modal__close" onClick={onClose} title="关闭（Esc）" aria-label="关闭对话框">
              <X size={17} />
            </button>
          )}
        </header>
        <div className="fl-modal__body">{children}</div>
        {footer && <footer className="fl-modal__foot">{footer}</footer>}
      </div>
    </div>
  )
}
