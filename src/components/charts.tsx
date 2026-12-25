import { useEffect, useRef, useState } from 'react'
import type { TimeSample } from '@/game/model'

export interface ChartSeries {
  key: keyof Pick<TimeSample, 'goodput' | 'queue' | 'pfc' | 'ecn' | 'busbw'>
  label: string
  color: string
}

export function TelemetryChart({
  title,
  unit,
  samples,
  series,
  fixedMax,
}: {
  title: string
  unit: string
  samples: TimeSample[]
  series: ChartSeries[]
  fixedMax?: number
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 320, h: 72 })

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      setSize({ w: Math.max(80, rect.width), h: Math.max(40, rect.height) })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const { w, h } = size
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    // Subtle grid
    ctx.strokeStyle = 'rgba(120, 170, 255, 0.09)'
    ctx.lineWidth = 1
    for (let i = 1; i <= 3; i++) {
      const y = (h * i) / 4
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
      ctx.stroke()
    }

    if (!samples.length) {
      ctx.fillStyle = 'rgba(160, 190, 230, 0.5)'
      ctx.font = '10px system-ui, sans-serif'
      ctx.fillText('等待遥测采样…', 10, h / 2 + 3)
      return
    }

    const maxValue = Math.max(
      fixedMax ?? 0,
      ...samples.flatMap((s) => series.map((item) => Number(s[item.key]) || 0)),
      1e-6,
    )
    const scaleMax = fixedMax ? Math.max(fixedMax, ...samples.map((s) => Number(s[series[0]?.key] || 0))) : maxValue * 1.12
    const padX = 4
    const innerW = Math.max(1, w - padX * 2)
    const innerH = h - 8

    series.forEach((item, index) => {
      const pts = samples.map((s, i) => {
        const x = samples.length === 1 ? w - padX : padX + (i / (samples.length - 1)) * innerW
        const v = Math.max(0, Number(s[item.key]) || 0)
        const y = h - 4 - (v / scaleMax) * innerH
        return [x, y] as const
      })
      if (index === 0) {
        const grad = ctx.createLinearGradient(0, 0, 0, h)
        grad.addColorStop(0, `${item.color}38`)
        grad.addColorStop(1, `${item.color}00`)
        ctx.beginPath()
        pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
        ctx.lineTo(pts[pts.length - 1][0], h)
        ctx.lineTo(pts[0][0], h)
        ctx.closePath()
        ctx.fillStyle = grad
        ctx.fill()
      }
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
      ctx.strokeStyle = item.color
      ctx.lineWidth = index === 0 ? 1.8 : 1.4
      ctx.stroke()
    })

    const last = samples[samples.length - 1]
    const firstVal = series[0] ? Number(last[series[0].key]) || 0 : 0
    ctx.fillStyle = series[0]?.color || '#38f2d0'
    ctx.font = '600 10px ui-monospace, Consolas, monospace'
    ctx.fillText(`${firstVal.toFixed(firstVal >= 100 ? 0 : 1)}`, 6, 11)
  }, [samples, series, size, fixedMax])

  return (
    <div className="fl-chart">
      <div className="fl-chart__head">
        <span className="fl-chart__title">{title}</span>
        <span className="fl-chart__legend">
          {series.map((s) => (
            <span key={s.key} className="fl-chart__legend-item">
              <i style={{ background: s.color }} />{s.label}
            </span>
          ))}
          <em>{unit}</em>
        </span>
      </div>
      <div className="fl-chart__canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} />
      </div>
    </div>
  )
}
