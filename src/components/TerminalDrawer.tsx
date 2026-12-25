import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Command, CornerDownLeft, Terminal as TerminalIcon, Trash2, X } from 'lucide-react'
import { QUICK_COMMANDS } from '@/game/content/encyclopedia'
import { useUi } from './uiContext'

const QUICK_CHIPS = [
  'help',
  'nvidia-smi topo -m',
  'lspci -tv',
  'ibstat',
  'show gid',
  'show pfc',
  'show ecn',
  'ibdiagnet',
  'opensm',
  'nccl env',
  'nccl-tests',
  'set pfc off',
  'set ecn on',
  'set routing eecmp',
]

function normalizeQuickCommands(raw: unknown): { cmd: string; label: string; desc: string }[] {
  if (!Array.isArray(raw)) return []
  const out: { cmd: string; label: string; desc: string }[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push({ cmd: item, label: item, desc: item })
      continue
    }
    if (item && typeof item === 'object') {
      const r = item as Record<string, unknown>
      const cmd = typeof r.cmd === 'string' ? r.cmd : typeof r.command === 'string' ? r.command : typeof r.cli === 'string' ? r.cli : ''
      const label = typeof r.label === 'string' ? r.label : typeof r.title === 'string' ? r.title : cmd
      const desc = typeof r.description === 'string' ? r.description : typeof r.desc === 'string' ? r.desc : typeof r.note === 'string' ? r.note : label
      if (cmd) out.push({ cmd, label, desc })
    }
  }
  return out
}

function splitLegendBlock(output: string): { body: string; legend: string | null } {
  const match = /\r?\nLegend:\r?\n/.exec(output)
  if (!match) return { body: output, legend: null }
  const legend = output.slice(match.index + match[0].length).trimEnd()
  return { body: output.slice(0, match.index), legend: legend || '暂无额外字段说明。' }
}

export default function TerminalDrawer() {
  const { controller, snapshot, terminalOpen, setTerminalOpen } = useUi()
  const [input, setInput] = useState('')
  const [, setHistoryTick] = useState(0)
  const [historyIdx, setHistoryIdx] = useState(-1)
  const historyRef = useRef<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const outputRef = useRef<HTMLDivElement>(null)
  const lastEntryRef = useRef<HTMLDivElement | null>(null)
  const timersRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
      timers.clear()
    }
  }, [])

  const quickRefs = normalizeQuickCommands(QUICK_COMMANDS).slice(0, 8)
  const fallbackRefs = [
    { cmd: 'help', label: 'help', desc: '列出全部仿真 CLI 命令' },
    { cmd: 'nvidia-smi topo -m', label: 'topo -m', desc: 'GPU 间互连矩阵（NV# / PIX / PHB / SYS）' },
    { cmd: 'ibstat', label: 'ibstat', desc: '查看 HCA 端口状态、LID、速率与链路层' },
    { cmd: 'show pfc', label: 'show pfc', desc: '查看 PFC 优先级水线与暂停统计' },
  ]
  const sideRefs = quickRefs.length > 0 ? quickRefs : fallbackRefs

  useEffect(() => {
    if (!terminalOpen) return
    const t = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(t)
  }, [terminalOpen])

  const scrollToLatestStart = () => {
    const container = outputRef.current
    if (!container) return
    const target = lastEntryRef.current
    if (!target) {
      container.scrollTop = container.scrollHeight
      return
    }
    const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
    container.scrollTop = Math.max(0, top - 6)
  }

  const latestHistoryItem = snapshot.terminalHistory[snapshot.terminalHistory.length - 1]

  useEffect(() => {
    if (!terminalOpen) return
    const raf = window.requestAnimationFrame(() => scrollToLatestStart())
    return () => window.cancelAnimationFrame(raf)
  }, [latestHistoryItem, terminalOpen])

  if (!terminalOpen) return null

  const execute = (raw: string) => {
    const cmd = raw.trim()
    if (!cmd) return
    controller.pushTerminalCommand(cmd)
    const h = historyRef.current
    if (h[h.length - 1] !== cmd) h.push(cmd)
    if (h.length > 100) h.shift()
    setHistoryIdx(-1)
    setInput('')
    setHistoryTick((n) => n + 1)
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer)
      scrollToLatestStart()
    }, 30)
    timersRef.current.add(timer)
  }

  const completions = Array.from(new Set([
    ...QUICK_CHIPS,
    ...sideRefs.map((r) => r.cmd),
    ...snapshot.terminalHistory.slice(-30).map((h) => h.cmd),
  ]))

  return (
    <section className="fl-terminal-drawer" aria-label="仿真 CLI 终端" onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
      <header className="fl-terminal-head">
        <span className="fl-terminal-dots"><i /><i /><i /></span>
        <TerminalIcon size={14} className="fl-text-cyan" />
        <strong>fabric-lab 仿真终端</strong>
        <span className="fl-terminal-sub">支持 nvidia-smi / lspci / ibstat / opensm / set pfc / set routing 等命令</span>
        <div className="fl-terminal-head-actions">
          <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={controller.clearEvents} title="清空事件缓冲区（不影响终端历史）"><Trash2 size={11} /> 清事件</button>
          <button type="button" className="fl-icon-btn fl-icon-btn--sm" onClick={() => setTerminalOpen(false)} title="关闭终端（Esc / `）" aria-label="关闭终端"><X size={14} /></button>
        </div>
      </header>

      <div className="fl-terminal-main">
        <div className="fl-terminal-shell">
          <div className="fl-term-output" ref={outputRef} aria-live="polite">
            <div className="fl-term-welcome">Fabric Lab Simulation Shell · 输入 <code>help</code> 查看命令；↑/↓ 翻阅历史，Tab 自动补全，Esc 或反引号关闭</div>
            {snapshot.terminalHistory.map((item, i) => {
              const { body, legend } = splitLegendBlock(item.output || '')
              const isLast = i === snapshot.terminalHistory.length - 1
              return (
                <div key={i} className="fl-term-entry" ref={isLast ? lastEntryRef : undefined}>
                  <div className="fl-term-cmd"><span>fabric-lab:~$</span> {item.cmd}</div>
                  {item.output && (legend !== null ? (
                    <>
                      {body && <pre className="fl-term-out">{body}</pre>}
                      <details style={{ marginTop: 4, fontSize: 10, color: 'var(--fl-muted)' }}>
                        <summary style={{ cursor: 'pointer', userSelect: 'none', color: '#8fb8d8' }}>字段含义说明 Legend</summary>
                        <pre className="fl-term-out" style={{ marginTop: 4, color: '#9db2d0', fontSize: 10 }}>{legend}</pre>
                      </details>
                    </>
                  ) : (
                    <pre className="fl-term-out">{item.output}</pre>
                  ))}
                </div>
              )
            })}
            {snapshot.terminalHistory.length === 0 && <div className="fl-term-entry"><div className="fl-term-cmd"><span>fabric-lab:~$</span> help</div><pre className="fl-term-out">提示：点击下方快捷命令 chips 可免打字直接执行。</pre></div>}
          </div>
          <div className="fl-term-input-row">
            <span className="fl-term-prompt">fabric-lab:~$</span>
            <input
              ref={inputRef}
              type="text"
              value={input}
              spellCheck={false}
              autoComplete="off"
              aria-label="输入仿真终端命令"
              placeholder="输入命令后回车执行，例如：set ecn on"
              onChange={(e) => { setInput(e.target.value); setHistoryIdx(-1) }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') {
                  e.preventDefault()
                  execute(input)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setTerminalOpen(false)
                } else if (e.key === '`' || e.key === 'Backquote') {
                  e.preventDefault()
                  setTerminalOpen(false)
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  const h = historyRef.current
                  if (!h.length) return
                  const next = historyIdx < 0 ? h.length - 1 : Math.max(0, historyIdx - 1)
                  setHistoryIdx(next)
                  setInput(h[next])
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  const h = historyRef.current
                  if (historyIdx < 0) return
                  const next = historyIdx + 1
                  if (next >= h.length) { setHistoryIdx(-1); setInput('') }
                  else { setHistoryIdx(next); setInput(h[next]) }
                } else if (e.key === 'Tab') {
                  e.preventDefault()
                  const prefix = input.trim().toLowerCase()
                  if (!prefix) return
                  const found = completions.find((c) => c.toLowerCase().startsWith(prefix) && c.toLowerCase() !== prefix)
                    || completions.find((c) => c.toLowerCase().startsWith(prefix))
                  if (found) setInput(found)
                }
              }}
            />
            <button type="button" className="fl-btn fl-btn--tiny fl-btn--primary" onClick={() => execute(input)} title="执行命令"><CornerDownLeft size={12} /> 执行</button>
          </div>
        </div>

        <aside className="fl-term-quick">
          <div className="fl-term-quick-title"><Command size={12} /> 高频命令速查</div>
          {sideRefs.map((r) => (
            <button key={`${r.cmd}-${r.label}`} type="button" className="fl-term-ref" onClick={() => execute(r.cmd)} title={`${r.desc}\n点击直接执行`}>
              <code>{r.label}</code>
              <small>{r.desc}</small>
            </button>
          ))}
        </aside>
      </div>

      <div className="fl-term-chips" aria-label="快捷命令" style={{ flexWrap: 'wrap', overflowX: 'visible', overflowY: 'auto', maxHeight: 58, rowGap: 4, alignContent: 'flex-start' }}>
        <span className="fl-term-chips-label"><ChevronRight size={11} /> 点击执行</span>
        {QUICK_CHIPS.map((cmd) => (
          <button key={cmd} type="button" className="fl-chip fl-chip--small fl-term-chip" onClick={() => execute(cmd)} title={`执行：${cmd}`}>{cmd}</button>
        ))}
      </div>
    </section>
  )
}
