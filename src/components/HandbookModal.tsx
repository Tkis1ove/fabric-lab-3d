import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, BookOpen, Check, ChevronRight, Code2, Copy, ExternalLink, Link2, Search, Sparkles, Tag, X } from 'lucide-react'
import { ENCYCLOPEDIA_SECTIONS } from '@/game/content/encyclopedia'
import { LESSONS } from '@/game/content/lessons'
import { useUi } from './uiContext'
import type { EncyclopediaBlock, EncyclopediaSection } from '@/game/contracts'
import Modal from './Modal'
import { EncyclopediaFigure } from './figures/EncyclopediaFigure'

export interface HandbookModalProps {
  initialSectionId?: string | null
  highlightKeyword?: string | null
  onClose: () => void
}

function blockToText(b: EncyclopediaBlock): string {
  const parts: string[] = []
  if (b.heading) parts.push(b.heading)
  if (b.paragraphs) parts.push(...b.paragraphs)
  if (b.bullets) parts.push(...b.bullets)
  if (b.specs) for (const s of b.specs) parts.push(s.label, s.value, s.hint || '')
  if (b.caption) parts.push(b.caption)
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
  const candidates: string[] = []
  for (const b of s.blocks) {
    candidates.push(...(b.paragraphs || []), ...(b.bullets || []), b.callout?.text || '', b.heading || '', b.caption || '')
    for (const sp of b.specs || []) candidates.push(sp.value, sp.hint || '')
  }
  for (const text of candidates) {
    if (text.toLowerCase().includes(needle)) {
      const idx = text.toLowerCase().indexOf(needle)
      const start = Math.max(0, idx - 28)
      const end = Math.min(text.length, idx + q.length + 48)
      return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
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

export default function HandbookModal({ initialSectionId, highlightKeyword, onClose }: HandbookModalProps) {
  const { controller, snapshot } = useUi()
  const masteryMap = snapshot.practiceMastery || {}
  const masteredCount = Object.keys(masteryMap).length
  const sections = ENCYCLOPEDIA_SECTIONS as EncyclopediaSection[]
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (initialSectionId && sections.some((s) => s.id === initialSectionId)) return initialSectionId
    return sections[0]?.id || ''
  })
  const [query, setQuery] = useState('')
  const [activeHighlight, setActiveHighlight] = useState<string | null>(highlightKeyword ?? null)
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

  useEffect(() => {
    setActiveHighlight(highlightKeyword ?? null)
  }, [highlightKeyword])

  // Deep-link part highlight: scroll to the paragraph/bullet mentioning this component and mark it
  useEffect(() => {
    const root = contentRef.current
    root?.querySelectorAll('.fl-part-focus').forEach((el) => el.classList.remove('fl-part-focus'))
    if (!root || !activeHighlight || !activeSection) return
    const needle = activeHighlight.toLowerCase()
    const timer = window.setTimeout(() => {
      const nodes = Array.from(root.querySelectorAll<HTMLElement>('.fl-handbook-blocks li, .fl-handbook-blocks p, .fl-handbook-blocks td'))
      const hit = nodes.find((el) => (el.textContent || '').toLowerCase().includes(needle))
      if (!hit) return
      hit.classList.add('fl-part-focus')
      const top = hit.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 120
      root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [activeSection?.id, activeHighlight])

  const categories = useMemo(() => {
    const map = new Map<string, EncyclopediaSection[]>()
    for (const s of sections) {
      const list = map.get(s.category) || []
      list.push(s)
      map.set(s.category, list)
    }
    return Array.from(map.entries())
  }, [sections])

  const sectionById = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections])

  const relatedSections = useMemo(() => {
    if (!activeSection?.related) return []
    const seen = new Set<string>([activeSection.id])
    const out: EncyclopediaSection[] = []
    for (const id of activeSection.related) {
      const hit = sectionById.get(id)
      if (hit && !seen.has(hit.id)) {
        seen.add(hit.id)
        out.push(hit)
      }
    }
    return out
  }, [activeSection, sectionById])

  const outline = useMemo(() => {
    if (!activeSection) return []
    return activeSection.blocks
      .map((b, i) => ({ heading: b.heading || '', index: i }))
      .filter((x) => Boolean(x.heading))
      .slice(0, 10)
  }, [activeSection])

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
    setActiveHighlight(null)
  }

  const jumpToBlock = (blockIndex: number) => {
    const root = contentRef.current
    if (!root) return
    const blocks = root.querySelectorAll('.fl-handbook-blocks > .fl-handbook-block')
    const target = blocks.item(blockIndex)
    if (!target) return
    const top = target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 14
    root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }

  return (
    <Modal
      title="互联百科 · 硬件图鉴与协议手册"
      subtitle="12 篇逐硬件解剖图鉴、精致矢量结构插画、协议字节格式与已核验红线 · 支持全文检索与章节直达"
      icon={<BookOpen size={20} />}
      onClose={onClose}
      width="min(1260px, 96vw)"
      height="88vh"
      className="fl-handbook-modal"
      headerExtra={
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {masteredCount > 0 && <span className="fl-badge" style={{ background: 'rgba(52,211,153,.14)', color: '#34d399', border: '1px solid rgba(52,211,153,.35)' }}>✓ 实践掌握 {masteredCount} 章</span>}
          <span className="fl-badge fl-badge--cyan">{sections.length} 篇专章</span>
        </div>
      }
    >
      <div className="fl-handbook">
        <aside className="fl-handbook-nav">
          <div style={{ padding: '8px 10px', marginBottom: 6, borderRadius: 8, background: masteredCount > 0 ? 'rgba(52,211,153,.08)' : 'rgba(56,242,208,.05)', border: '1px solid rgba(56,242,208,.18)', fontSize: 11, lineHeight: 1.5, color: '#b8d8f2' }}>
            <strong style={{ color: '#34d399' }}>✓ 已实践点亮 {masteredCount} 章</strong> · 做实验代替啃原文，未读长文也能直接闯关
          </div>
          <div className="fl-handbook-search">
            <Search size={14} />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索 GPU、网卡、NVSwitch、4791…" aria-label="搜索百科内容" />
            {query && <button type="button" onClick={() => setQuery('')} aria-label="清空搜索"><X size={12} /></button>}
          </div>
          <div className="fl-hot-search">
            {['GPU', 'NVSwitch', '网卡', 'PFC', 'NVLink'].map((kw) => (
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
                <div key={cat} className={`fl-handbook-group ${cat === '硬件图鉴' ? 'fl-handbook-group--hw' : ''}`}>
                  <div className="fl-handbook-group-title">
                    <span className="fl-handbook-group-name">
                      {cat === '硬件图鉴' && <Sparkles size={11} />}
                      {cat}
                    </span>
                    <span>{list.length}</span>
                  </div>
                  {list.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`fl-handbook-nav-item ${s.id === activeSection?.id ? 'is-active' : ''}`}
                      onClick={() => selectSection(s.id)}
                    >
                      <ChevronRight size={12} className="fl-handbook-nav-arrow" />
                      <span style={{ flex: 1, minWidth: 0 }}>{s.title}</span>
                      {masteryMap[s.id] && <span title="已通过研习课动手实践掌握本主题" style={{ marginLeft: 'auto', fontSize: 10, fontWeight: 700, color: '#34d399', whiteSpace: 'nowrap' }}>✓ 已实践</span>}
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

              {masteryMap[activeSection.id] ? (
                <div data-testid="handbook-mastery-card" style={{ marginBottom: 14, padding: '13px 15px', borderRadius: 11, background: 'linear-gradient(155deg, rgba(16,56,48,.55), rgba(11,26,40,.85))', border: '1px solid rgba(52,211,153,.42)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13, color: '#34d399' }}>🎓 你已亲手做实验掌握了这一主题（来自「{masteryMap[activeSection.id].title}」）</strong>
                    <button type="button" className="fl-btn fl-btn--tiny fl-btn--secondary" onClick={() => { controller.startLesson(masteryMap[activeSection.id].lessonId); onClose() }}>
                      再练一次这课
                    </button>
                  </div>
                  <ul style={{ margin: '8px 0 6px', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.65, color: '#dcfcef' }}>
                    {masteryMap[activeSection.id].takeaways.map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                  <p style={{ margin: 0, fontSize: 11.5, color: '#9fc5b8' }}>以下百科原文已变为「选读深入资料」，不必逐字通读；遇到想深挖的参数、字段格式或排障命令时再来查即可。</p>
                </div>
              ) : (() => {
                const linked = LESSONS.find((l) => l.encyclopediaIds.includes(activeSection.id))
                if (!linked) return null
                return (
                  <div style={{ marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', padding: '9px 13px', borderRadius: 9, background: 'rgba(56,242,208,.06)', border: '1px solid rgba(56,242,208,.22)', fontSize: 12, color: '#cde8f5' }}>
                    <span>💡 不想先读长文？去「第 {linked.index} 课 · {linked.componentTag}」动手做实验，约 2 分钟即可点亮本章。</span>
                    <button type="button" className="fl-btn fl-btn--tiny fl-btn--primary" onClick={() => { controller.startLesson(linked.id); onClose() }} data-testid="handbook-go-practice">
                      去动手掌握本章
                    </button>
                  </div>
                )
              })()}

              {activeHighlight && (
                <div className="fl-highlight-banner" role="status">
                  <Sparkles size={13} />
                  <span>已定位并高亮包含「<strong>{activeHighlight}</strong>」的部件说明段落</span>
                  <button type="button" onClick={() => setActiveHighlight(null)} aria-label="清除部件高亮"><X size={12} /></button>
                </div>
              )}

              {outline.length >= 2 && (
                <div className="fl-block-toc" aria-label="本节内容导航">
                  {outline.map((item) => (
                    <button key={item.index} type="button" className="fl-block-toc__chip" onClick={() => jumpToBlock(item.index)}>
                      {item.heading.replace(/\*\*/g, '')}
                    </button>
                  ))}
                </div>
              )}

              <div className="fl-handbook-blocks">
                {activeSection.blocks.map((b, i) => {
                  const codeKey = `${activeSection.id}-${i}`
                  return (
                    <section key={codeKey} className={`fl-handbook-block ${b.heading || b.specs || b.figure ? '' : 'fl-handbook-block--plain'}`}>
                      {b.heading && <h3>{inlineCode(b.heading)}</h3>}
                      {b.specs && b.specs.length > 0 && (
                        <div className="fl-spec-grid">
                          {b.specs.map((sp, si) => (
                            <div key={si} className="fl-spec-card">
                              <span className="fl-spec-card__label">{sp.label}</span>
                              <strong className="fl-spec-card__value">{inlineCode(sp.value)}</strong>
                              {sp.hint && <small className="fl-spec-card__hint">{inlineCode(sp.hint)}</small>}
                            </div>
                          ))}
                        </div>
                      )}
                      {b.figure && (
                        <figure className="fl-figure-card">
                          <div className="fl-figure-canvas">
                            <EncyclopediaFigure id={b.figure} />
                          </div>
                          {b.caption && <figcaption className="fl-figure-caption">{inlineCode(b.caption)}</figcaption>}
                        </figure>
                      )}
                      {!b.figure && b.caption && <p className="fl-figure-caption">{inlineCode(b.caption)}</p>}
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

              {relatedSections.length > 0 && (
                <nav className="fl-related-nav" aria-label="相关章节">
                  <div className="fl-related-nav__title"><Link2 size={13} /> 相关章节 · 继续深入</div>
                  <div className="fl-related-nav__list">
                    {relatedSections.map((rs) => (
                      <button key={rs.id} type="button" className="fl-related-chip" onClick={() => selectSection(rs.id)} title={`跳转到：${rs.title}`}>
                        <span>{rs.title}</span><ChevronRight size={12} />
                      </button>
                    ))}
                  </div>
                </nav>
              )}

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
