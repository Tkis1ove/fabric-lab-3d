import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, BookOpen, Check, ChevronRight, Code2, Copy, ExternalLink, Search, Tag, X } from 'lucide-react'
import { ENCYCLOPEDIA_SECTIONS } from '@/game/content/encyclopedia'
import type { EncyclopediaBlock, EncyclopediaSection } from '@/game/contracts'
import Modal from './Modal'

export interface HandbookModalProps {
  initialSectionId?: string | null
  onClose: () => void
}

function blockToText(b: EncyclopediaBlock): string {
  const parts: string[] = []
  if (b.heading) parts.push(b.heading)
  if (b.paragraphs) parts.push(...b.paragraphs)
  if (b.bullets) parts.push(...b.bullets)
  if (b.table) parts.push(...b.table.headers, ...b.table.rows.flat())
  if (b.ascii) parts.push(b.ascii)
  if (b.code) parts.push(b.code)
  if (b.callout) parts.push(b.callout.title, b.callout.text)
  return parts.join(' ')
}

export function sectionSearchText(s: EncyclopediaSection): string {
  return `${s.title} ${s.subtitle} ${s.category} ${s.tags.join(' ')} ${s.blocks.map(blockToText).join(' ')}`.toLowerCase()
}

function inlineCode(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return <code key={i}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i} className="fl-md-strong">{part.slice(2, -2)}</strong>
    }
    return <span key={i}>{part}</span>
  })
}

function findSnippet(s: EncyclopediaSection, q: string): string {
  const needle = q.toLowerCase()
  for (const b of s.blocks) {
    for (const text of [...(b.paragraphs || []), ...(b.bullets || []), b.callout?.text || '', b.heading || '']) {
      if (text.toLowerCase().includes(needle)) {
        const idx = text.toLowerCase().indexOf(needle)
        const start = Math.max(0, idx - 28)
        const end = Math.min(text.length, idx + q.length + 48)
        return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
      }
    }
  }
  return s.subtitle
}

const TONE_CLASS: Record<string, string> = {
  red: 'fl-callout--red',
  amber: 'fl-callout--amber',
  cyan: 'fl-callout--cyan',
  violet: 'fl-callout--violet',
  green: 'fl-callout--green',
}

export default function HandbookModal({ initialSectionId, onClose }: HandbookModalProps) {
  const sections = ENCYCLOPEDIA_SECTIONS as EncyclopediaSection[]
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (initialSectionId && sections.some((s) => s.id === initialSectionId)) return initialSectionId
    return sections[0]?.id || ''
  })
  const [query, setQuery] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (initialSectionId && sections.some((s) => s.id === initialSectionId)) {
      setSelectedId(initialSectionId)
      setQuery('')
    }
  }, [initialSectionId, sections])

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
  }, [])

  const activeSection = sections.find((s) => s.id === selectedId) || sections[0]

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [activeSection?.id])

  const categories = useMemo(() => {
    const map = new Map<string, EncyclopediaSection[]>()
    for (const s of sections) {
      const list = map.get(s.category) || []
      list.push(s)
      map.set(s.category, list)
    }
    return Array.from(map.entries())
  }, [sections])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const terms = q.split(/\s+/).filter(Boolean)
    return sections.filter((s) => {
      const text = sectionSearchText(s)
      return terms.every((t) => text.includes(t))
    })
  }, [query, sections])

  // Auto-select first matching section on search when current section is not among matches
  useEffect(() => {
    if (query.trim() && results.length > 0 && !results.some((s) => s.id === selectedId)) {
      setSelectedId(results[0].id)
    }
  }, [results, query, selectedId])

  const copyCode = (code: string, key: string) => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    const mark = () => {
      setCopiedKey(key)
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null)
        copyTimerRef.current = null
      }, 1800)
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(code).then(mark, mark)
    } else mark()
  }

  const selectSection = (id: string) => {
    setSelectedId(id)
    setQuery('')
  }

  return (
    <Modal
      title="互联协议百科手册"
      subtitle="工程术语、报文字节格式、硬件路径与已核验协议红线 · 支持全文检索"
      icon={<BookOpen size={20} />}
      onClose={onClose}
      width="min(1180px, 95vw)"
      height="86vh"
      className="fl-handbook-modal"
      headerExtra={<span className="fl-badge fl-badge--cyan">{sections.length} 章节</span>}
    >
      <div className="fl-handbook">
        <aside className="fl-handbook-nav">
          <div className="fl-handbook-search">
            <Search size={14} />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索 WQE、4791、PFC、NVLink…" aria-label="搜索百科内容" />
            {query && <button type="button" onClick={() => setQuery('')} aria-label="清空搜索"><X size={12} /></button>}
          </div>
          <div className="fl-hot-search">
            {['WQE', '4791', 'NVLink', 'PFC', 'IOMMU'].map((kw) => (
              <button key={kw} type="button" className={`fl-chip fl-chip--small ${query === kw ? 'is-active' : ''}`} onClick={() => setQuery(kw)}>{kw}</button>
            ))}
          </div>
          <div className="fl-handbook-nav-list fl-scroll">
            {query.trim() ? (
              <>
                <div className="fl-handbook-group-title">搜索结果 · {results.length} 个章节匹配</div>
                {results.length === 0 ? (
                  <div className="fl-handbook-no-result">
                    <p>没有找到同时包含「{query}」的内容。</p>
                    <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" onClick={() => setQuery('')}>清空搜索查看目录</button>
                  </div>
                ) : results.map((s) => (
                  <button key={s.id} type="button" className={`fl-handbook-nav-item fl-handbook-nav-item--result ${s.id === activeSection?.id ? 'is-active' : ''}`} onClick={() => selectSection(s.id)}>
                    <span className="fl-handbook-nav-cat">{s.category}</span>
                    <strong>{s.title}</strong>
                    <small>{findSnippet(s, query.trim())}</small>
                  </button>
                ))}
              </>
            ) : (
              categories.map(([cat, list]) => (
                <div key={cat} className="fl-handbook-group">
                  <div className="fl-handbook-group-title">{cat}<span>{list.length}</span></div>
                  {list.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`fl-handbook-nav-item ${s.id === activeSection?.id ? 'is-active' : ''}`}
                      onClick={() => selectSection(s.id)}
                    >
                      <ChevronRight size={12} className="fl-handbook-nav-arrow" />
                      <span>{s.title}</span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </aside>

        <article className="fl-handbook-content fl-scroll" ref={contentRef}>
          {activeSection ? (
            <>
              <header className="fl-handbook-article-head">
                <div className="fl-card-kicker">{activeSection.category}</div>
                <h2>{activeSection.title}</h2>
                <p>{activeSection.subtitle}</p>
                <div className="fl-tag-row">
                  {activeSection.tags.map((tag) => <span key={tag} className="fl-tag"><Tag size={10} /> {tag}</span>)}
                </div>
              </header>

              <div className="fl-handbook-blocks">
                {activeSection.blocks.map((b, i) => {
                  const codeKey = `${activeSection.id}-${i}`
                  return (
                    <section key={codeKey} className="fl-handbook-block">
                      {b.heading && <h3>{inlineCode(b.heading)}</h3>}
                      {b.paragraphs?.map((p, pi) => <p key={`p-${pi}`}>{inlineCode(p)}</p>)}
                      {b.bullets && b.bullets.length > 0 && <ul>{b.bullets.map((item, bi) => <li key={`b-${bi}`}>{inlineCode(item)}</li>)}</ul>}
                      {b.callout && (
                        <div className={`fl-callout ${TONE_CLASS[b.callout.tone] || 'fl-callout--cyan'}`}>
                          <strong>{inlineCode(b.callout.title)}</strong>
                          <p>{inlineCode(b.callout.text)}</p>
                        </div>
                      )}
                      {b.ascii && <pre className="ascii-diagram">{b.ascii}</pre>}
                      {b.table && (
                        <div className="fl-table-scroll fl-handbook-table-wrap">
                          <table className="fl-table fl-handbook-table">
                            <thead><tr>{b.table.headers.map((h, hi) => <th key={hi}>{inlineCode(h)}</th>)}</tr></thead>
                            <tbody>
                              {b.table.rows.map((row, ri) => (
                                <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{inlineCode(cell)}</td>)}</tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {b.code && (
                        <div className="fl-code-block">
                          <div className="fl-code-block__head">
                            <span><Code2 size={12} /> 命令 / 代码示例</span>
                            <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => copyCode(b.code!, codeKey)}>
                              {copiedKey === codeKey ? <><Check size={11} /> 已复制</> : <><Copy size={11} /> 复制</>}
                            </button>
                          </div>
                          <pre>{b.code}</pre>
                        </div>
                      )}
                    </section>
                  )
                })}
              </div>

              {activeSection.sources.length > 0 && (
                <footer className="fl-handbook-sources">
                  <h3>参考来源与规范原文</h3>
                  <p className="fl-note-text">点击在新标签页打开官方规范、标准文档或论文（外部链接需联网访问）。</p>
                  <div className="fl-source-list">
                    {activeSection.sources.map((s, si) => (
                      <a key={`${s.url}-${si}`} href={s.url} target="_blank" rel="noreferrer" className="fl-source-link">
                        <ExternalLink size={13} />
                        <span><strong>{s.label}</strong>{s.note && <small>{s.note}</small>}</span>
                      </a>
                    ))}
                  </div>
                </footer>
              )}

              <div className="fl-handbook-backtop">
                <button type="button" className="fl-btn fl-btn--tiny fl-btn--ghost" onClick={() => contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}><ArrowUp size={11} /> 回到本节顶部</button>
              </div>
            </>
          ) : (
            <div className="fl-empty-inline">百科内容模块正在初始化，请稍后重试。</div>
          )}
        </article>
      </div>
    </Modal>
  )
}
