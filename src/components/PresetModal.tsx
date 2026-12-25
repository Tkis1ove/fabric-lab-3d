import { useMemo, useState } from 'react'
import { Layers, Play, SlidersHorizontal, Sparkles } from 'lucide-react'
import { PRESET_CATALOG } from '@/game/content/missions'
import type { PresetParams } from '@/game/model'
import { QUICK_SCENE_CARDS } from './presetData'
import Modal from './Modal'
import { useUi } from './uiContext'

interface CatalogItem {
  id: string
  name: string
  category: string
  description: string
  defaultParams?: PresetParams
}

export default function PresetModal({ onClose }: { onClose: () => void }) {
  const { controller, pushNotice } = useUi()
  const catalog = PRESET_CATALOG as CatalogItem[]
  const categories = useMemo(() => Array.from(new Set(catalog.map((c) => c.category))), [catalog])
  const [selectedId, setSelectedId] = useState<string>(catalog[0]?.id || QUICK_SCENE_CARDS[0].id)
  const [categoryFilter, setCategoryFilter] = useState<string>('__all__')

  const selected = catalog.find((c) => c.id === selectedId) || catalog[0]
  const [params, setParams] = useState<PresetParams>(() => ({ ...(catalog[0]?.defaultParams || {}) }))

  const shownCatalog = categoryFilter === '__all__' ? catalog : catalog.filter((c) => c.category === categoryFilter)

  const selectPreset = (item: CatalogItem) => {
    setSelectedId(item.id)
    setParams({ ...(item.defaultParams || {}) })
  }

  const patchNum = (key: keyof PresetParams, raw: string) => {
    const n = Number(raw)
    if (Number.isFinite(n)) setParams((p) => ({ ...p, [key]: n }))
  }

  const loadIntoSandbox = () => {
    if (!selected) return
    const cleaned: PresetParams = {
      ...selected.defaultParams,
      ...params,
      nodeCount: params.nodeCount ? Math.max(1, Math.min(16, Math.round(params.nodeCount))) : selected.defaultParams?.nodeCount,
    }
    controller.loadPreset(selected.id, cleaned)
    if (controller.getUiSnapshot().phase === 'title') controller.enterPlay('sandbox')
    onClose()
    pushNotice(`已载入拓扑预设「${selected.name}」`, 'success')
  }

  const loadQuickDirect = (id: string, name: string) => {
    controller.loadPreset(id)
    if (controller.getUiSnapshot().phase === 'title') controller.enterPlay('sandbox')
    onClose()
    pushNotice(`已载入「${name}」并进入沙盒`, 'success')
  }

  return (
    <Modal
      title="拓扑预设与参数化生成器"
      subtitle="选择工程验证过的拓扑骨架，微调规模、端口速率与收敛比后立即生成 3D 拓扑"
      icon={<SlidersHorizontal size={18} />}
      onClose={onClose}
      width="min(1040px, 94vw)"
      height="84vh"
      className="fl-preset-modal"
    >
      <div className="fl-preset-layout">
        <aside className="fl-preset-left">
          <div className="fl-chip-wrap fl-chip-wrap--tight fl-preset-cats">
            <button type="button" className={`fl-chip fl-chip--small ${categoryFilter === '__all__' ? 'is-active' : ''}`} onClick={() => setCategoryFilter('__all__')}>全部</button>
            {categories.map((c) => (
              <button key={c} type="button" className={`fl-chip fl-chip--small ${categoryFilter === c ? 'is-active' : ''}`} onClick={() => setCategoryFilter(c)}>{c}</button>
            ))}
          </div>
          <div className="fl-preset-list fl-scroll">
            {shownCatalog.map((item) => (
              <button key={item.id} type="button" className={`fl-preset-card ${selected?.id === item.id ? 'is-active' : ''}`} onClick={() => selectPreset(item)}>
                <span className="fl-preset-cat">{item.category}</span>
                <strong>{item.name}</strong>
                <p>{item.description}</p>
              </button>
            ))}
          </div>
        </aside>

        <div className="fl-preset-right fl-scroll">
          {selected ? (
            <>
              <div className="fl-preset-detail-head">
                <span className="fl-mode-badge">{selected.category}</span>
                <h3>{selected.name}</h3>
                <p>{selected.description}</p>
              </div>

              <div className="fl-preset-form-grid">
                <label className="fl-field" title="nodeCount：服务器节点数量（1~16）">
                  <span>服务器节点数 (1~16)</span>
                  <input type="number" min={1} max={16} value={params.nodeCount ?? selected.defaultParams?.nodeCount ?? 4} onChange={(e) => patchNum('nodeCount', e.target.value)} />
                  <small className="fl-field-hint">单机/固定机架预设由生成器决定是否采用</small>
                </label>
                <label className="fl-field" title="gpusPerNode：每台服务器配置的 GPU 数量">
                  <span>每机 GPU 数</span>
                  <select value={params.gpusPerNode ?? selected.defaultParams?.gpusPerNode ?? 8} onChange={(e) => patchNum('gpusPerNode', e.target.value)}>
                    {[1, 2, 4, 8, 16].map((n) => <option key={n} value={n}>{n} GPU / 机</option>)}
                  </select>
                </label>
                <label className="fl-field" title="networkSpeedGbps：网络端口标称速率">
                  <span>网络端口速率</span>
                  <select value={params.networkSpeedGbps ?? selected.defaultParams?.networkSpeedGbps ?? 400} onChange={(e) => patchNum('networkSpeedGbps', e.target.value)}>
                    {[100, 200, 400, 800].map((s) => <option key={s} value={s}>{s} Gb/s</option>)}
                  </select>
                </label>
                <label className="fl-field" title="oversubscription：收敛比，下行带宽与上行带宽之比，1:1 表示无阻塞">
                  <span>收敛比</span>
                  <select value={params.oversubscription ?? selected.defaultParams?.oversubscription ?? 1} onChange={(e) => patchNum('oversubscription', e.target.value)}>
                    <option value={1}>1 : 1（无阻塞）</option>
                    <option value={1.5}>1.5 : 1</option>
                    <option value={2}>2 : 1</option>
                    <option value={4}>4 : 1</option>
                  </select>
                </label>
                <label className="fl-field" title="formFactor：GPU 封装与板卡形态">
                  <span>GPU 板型</span>
                  <select value={params.formFactor ?? selected.defaultParams?.formFactor ?? 'sxm'} onChange={(e) => setParams((p) => ({ ...p, formFactor: e.target.value as 'sxm' | 'pcie' }))}>
                    <option value="sxm">SXM（NVSwitch 全互联基板）</option>
                    <option value="pcie">PCIe 双宽卡（PCIe Switch / RC）</option>
                  </select>
                </label>
                <label className="fl-field" title="pcieGen：PCIe 总线代次">
                  <span>PCIe 代次</span>
                  <select value={params.pcieGen ?? selected.defaultParams?.pcieGen ?? 5} onChange={(e) => patchNum('pcieGen', e.target.value)}>
                    {[4, 5, 6, 7].map((g) => <option key={g} value={g}>PCIe Gen{g}</option>)}
                  </select>
                </label>
                <label className="fl-field" title="nvlinkGen：NVLink 互连代次">
                  <span>NVLink 代次</span>
                  <select value={params.nvlinkGen ?? selected.defaultParams?.nvlinkGen ?? 4} onChange={(e) => patchNum('nvlinkGen', e.target.value)}>
                    {[4, 5, 6].map((g) => <option key={g} value={g}>NVLink Gen{g}</option>)}
                  </select>
                </label>
                <label className="fl-field" title="leafRadix：Leaf 交换机下行端口基数（留空由生成器自动计算）">
                  <span>Leaf 交换基数（可选）</span>
                  <input
                    type="number"
                    min={4}
                    max={512}
                    placeholder="自动生成器默认"
                    value={params.leafRadix ?? ''}
                    onChange={(e) => {
                      const v = e.target.value
                      if (!v) setParams((p) => ({ ...p, leafRadix: undefined }))
                      else patchNum('leafRadix', v)
                    }}
                  />
                </label>
              </div>

              <details className="fl-preset-param-preview" style={{ padding: '6px 10px', wordBreak: 'normal' }}>
                <summary style={{ cursor: 'pointer', userSelect: 'none', fontSize: 11, color: 'var(--fl-muted)' }}>高级 · 查看生成的参数 JSON</summary>
                <pre
                  style={{
                    margin: '6px 0 0',
                    maxHeight: 120,
                    overflow: 'auto',
                    fontSize: 10.5,
                    lineHeight: 1.5,
                    color: 'var(--fl-cyan)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-all',
                  }}
                >
                  {JSON.stringify({ ...selected.defaultParams, ...params }, null, 2)}
                </pre>
              </details>

              <div className="fl-preset-actions">
                <button type="button" className="fl-btn fl-btn--primary fl-btn--validate" onClick={loadIntoSandbox}>
                  <Play size={15} fill="currentColor" /> 载入此预设到沙盒
                </button>
              </div>
            </>
          ) : (
            <div className="fl-empty-inline">当前未找到目录预设，请从下方快捷场景直接载入。</div>
          )}

          <div className="fl-preset-quick-section">
            <div className="fl-mini-label"><Sparkles size={12} /> 推荐工程场景一键直达</div>
            <div className="fl-preset-quick-grid">
              {QUICK_SCENE_CARDS.map((q) => (
                <button key={q.id} type="button" className="fl-preset-quick" onClick={() => loadQuickDirect(q.id, q.name)}>
                  <Layers size={14} style={{ color: q.accent }} />
                  <span><strong>{q.name}</strong><small>{q.tag}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}
