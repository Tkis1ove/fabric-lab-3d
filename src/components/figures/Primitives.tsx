import { createContext, useContext, useId, type ReactNode } from 'react';

export const FONT_SANS = '"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
export const FONT_MONO = '"JetBrains Mono", Consolas, monospace';

export const C = {
  bg0: '#0d1728',
  bg1: '#0a1220',
  text: '#e6f0ff',
  sub: '#93a8c7',
  sub2: '#8ea3c2',
  muted: '#6f86a8',
  cyan: '#38f2d0',
  blue: '#58a6ff',
  purple: '#a78bfa',
  sky: '#38bdf8',
  amber: '#f5a623',
  green: '#8ce63b',
  rose: '#fb7185',
  gold: '#fbbf24',
  slate0: '#263449',
  slate1: '#192434',
  metal0: '#cfdbe8',
  metal1: '#9fb0c3',
  pcb: '#133d2e',
  pcbStroke: '#2b7a5c',
  pcbTeal: '#103339',
  pcbTealStroke: '#2b8c85',
  die: '#0b1320',
} as const;

export type MarkerTone = 'cyan' | 'blue' | 'purple' | 'sky' | 'amber' | 'green' | 'rose' | 'gold' | 'muted' | 'text';

const MARKER_COLORS: Record<MarkerTone, string> = {
  cyan: C.cyan,
  blue: C.blue,
  purple: C.purple,
  sky: C.sky,
  amber: C.amber,
  green: C.green,
  rose: C.rose,
  gold: C.gold,
  muted: '#7f96b8',
  text: C.text,
};

function toneForColor(color: string): MarkerTone {
  const found = (Object.keys(MARKER_COLORS) as MarkerTone[]).find((k) => MARKER_COLORS[k] === color);
  return found ?? 'blue';
}

interface SvgContextValue {
  prefix: string;
  id: (name: string) => string;
  url: (name: string) => string;
}

const SvgContext = createContext<SvgContextValue>({
  prefix: 'fl-figure',
  id: (name) => `fl-figure-${name}`,
  url: (name) => `url(#fl-figure-${name})`,
});

export function useSvg(): SvgContextValue {
  return useContext(SvgContext);
}

/** Generate a per-component-instance prefix at the top-level figure body so both
 *  outer JSX and child components reference the exact same <defs> ids. */
export function useSvgPrefix(slug: string = "figure"): SvgContextValue {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const prefix = `fl-${slug}-${reactId}`;
  return {
    prefix,
    id: (name: string) => `${prefix}-${name}`,
    url: (name: string) => `url(#${prefix}-${name})`,
  };
}

export interface LegendItem {
  color: string;
  label: string;
  outline?: boolean;
}

function approxWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) > 255 ? size : size * 0.58;
  }
  return w;
}

export interface SvgFrameProps {
  slug: string;
  prefix?: string;
  category: string;
  accent: string;
  ariaLabel: string;
  meta?: string;
  legend?: LegendItem[];
  children: ReactNode;
}

export function SvgFrame({ slug, prefix: prefixProp, category, accent, ariaLabel, meta, legend, children }: SvgFrameProps) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const prefix = prefixProp ?? `fl-${slug}-${reactId}`;
  const id = (name: string) => `${prefix}-${name}`;
  const url = (name: string) => `url(#${id(name)})`;
  const ctx: SvgContextValue = { prefix, id, url };

  let legendX = 0;
  let legendTotal = 0;
  if (legend && legend.length > 0) {
    const gaps = (legend.length - 1) * 22;
    legendTotal = legend.reduce((acc, item) => acc + 8 + 7 + approxWidth(item.label, 10.5), 0) + gaps;
    legendX = Math.max(22, (720 - legendTotal) / 2);
  }

  return (
    <SvgContext.Provider value={ctx}>
      <svg
        viewBox="0 0 720 340"
        style={{ display: 'block', width: '100%', height: 'auto' }}
        role="img"
        aria-label={ariaLabel}
        fontFamily={FONT_SANS}
      >
        <defs>
          <linearGradient id={id('bg')} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={C.bg0} />
            <stop offset="100%" stopColor={C.bg1} />
          </linearGradient>
          <radialGradient id={id('halo')} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={accent} stopOpacity="0.085" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </radialGradient>
          <pattern id={id('dots')} width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="10" cy="10" r="0.7" fill="#b8d4ff" opacity="0.045" />
          </pattern>
          <linearGradient id={id('slate')} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={C.slate0} />
            <stop offset="100%" stopColor={C.slate1} />
          </linearGradient>
          <linearGradient id={id('silver')} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={C.metal0} />
            <stop offset="100%" stopColor={C.metal1} />
          </linearGradient>
          <linearGradient id={id('pcb')} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#154835" />
            <stop offset="100%" stopColor="#0f3024" />
          </linearGradient>
          <linearGradient id={id('tealpcb')} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#12434b" />
            <stop offset="100%" stopColor="#0d2d33" />
          </linearGradient>
          <linearGradient id={id('die')} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#16263d" />
            <stop offset="100%" stopColor={C.die} />
          </linearGradient>
          {(Object.keys(MARKER_COLORS) as MarkerTone[]).map((tone) => (
            <marker
              key={tone}
              id={id(`arrow-${tone}`)}
              viewBox="0 0 10 10"
              refX="8.4"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
              markerUnits="userSpaceOnUse"
            >
              <path d="M 0.8 1.2 L 8.8 5 L 0.8 8.8 L 2.4 5 Z" fill={MARKER_COLORS[tone]} />
            </marker>
          ))}
        </defs>

        <rect x="0" y="0" width="720" height="340" fill={url('bg')} />
        <ellipse cx="360" cy="168" rx="310" ry="150" fill={url('halo')} />
        <rect x="0" y="0" width="720" height="340" fill={url('dots')} />

        <text
          x="22"
          y="25"
          fill={accent}
          fontSize="10.5"
          fontWeight="600"
          letterSpacing="1"
        >
          {category}
        </text>
        {meta ? (
          <text x="698" y="25" textAnchor="end" fill={C.muted} fontSize="10" fontFamily={FONT_MONO}>
            {meta}
          </text>
        ) : null}

        {children}

        {legend && legend.length > 0 ? (
          <g>
            {(() => {
              let cx = legendX;
              return legend.map((item, i) => {
                const w = 8 + 7 + approxWidth(item.label, 10.5);
                const node = (
                  <g key={`${item.label}-${i}`}>
                    <rect
                      x={cx}
                      y="316"
                      width="8"
                      height="8"
                      rx="2"
                      fill={item.outline ? 'none' : item.color}
                      stroke={item.color}
                      strokeWidth={item.outline ? 1.2 : 0}
                    />
                    <text x={cx + 15} y="324" fill={C.sub} fontSize="10.5">
                      {item.label}
                    </text>
                  </g>
                );
                cx += w + 22;
                return node;
              });
            })()}
          </g>
        ) : null}
      </svg>
    </SvgContext.Provider>
  );
}

export interface TProps {
  x: number;
  y: number;
  children: ReactNode;
  size?: number;
  fill?: string;
  weight?: number | string;
  anchor?: 'start' | 'middle' | 'end';
  mono?: boolean;
  opacity?: number;
  spacing?: number;
}

export function T({ x, y, children, size = 11, fill = C.text, weight, anchor = 'start', mono, opacity, spacing }: TProps) {
  return (
    <text
      x={x}
      y={y}
      fill={fill}
      fontSize={size}
      fontWeight={weight}
      textAnchor={anchor}
      fontFamily={mono ? FONT_MONO : FONT_SANS}
      opacity={opacity}
      letterSpacing={spacing}
    >
      {children}
    </text>
  );
}

export interface BoxProps {
  x: number;
  y: number;
  w: number;
  h: number;
  rx?: number;
  fill?: string;
  stroke?: string;
  sw?: number;
  dash?: string;
  opacity?: number;
}

export function Box({ x, y, w, h, rx = 6, fill, stroke = 'rgba(148,184,226,0.22)', sw = 1.2, dash, opacity }: BoxProps) {
  const { url } = useSvg();
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={rx}
      fill={fill ?? url('slate')}
      fillOpacity={opacity}
      stroke={stroke}
      strokeWidth={sw}
      strokeDasharray={dash}
    />
  );
}

export interface NodeBoxProps extends BoxProps {
  title: string;
  sub?: string;
  color?: string;
  titleSize?: number;
  subSize?: number;
  align?: 'center' | 'left';
  badge?: string;
}

export function NodeBox({
  x,
  y,
  w,
  h,
  rx = 7,
  title,
  sub,
  color = C.blue,
  fill,
  stroke,
  dash,
  sw = 1.3,
  titleSize = 11.5,
  subSize = 10,
  align = 'center',
  badge,
}: NodeBoxProps) {
  const { url } = useSvg();
  const tx = align === 'center' ? x + w / 2 : x + 10;
  const anchor = align === 'center' ? 'middle' : 'start';
  const titleY = sub ? y + (h >= 50 ? h / 2 - 2 : h / 2 + 1) : y + h / 2 + 4;
  const subY = titleY + 14;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={rx}
        fill={fill ?? url('slate')}
        stroke={stroke ?? color}
        strokeOpacity={stroke ? undefined : 0.62}
        strokeWidth={sw}
        strokeDasharray={dash}
      />
      <rect x={x + 1} y={y + 7} width="2.5" height={h - 14} rx="1.2" fill={color} opacity="0.9" />
      {badge ? (
        <g>
          <circle cx={x + 13} cy={y + 13} r="8.5" fill={color} />
          <text x={x + 13} y={y + 16.5} textAnchor="middle" fill="#0b1320" fontSize="10" fontWeight="700" fontFamily={FONT_MONO}>
            {badge}
          </text>
        </g>
      ) : null}
      <text x={tx} y={titleY} textAnchor={anchor} fill={C.text} fontSize={titleSize} fontWeight="600">
        {title}
      </text>
      {sub ? (
        <text x={tx} y={subY} textAnchor={anchor} fill={C.sub2} fontSize={subSize}>
          {sub}
        </text>
      ) : null}
    </g>
  );
}

export interface CalloutProps {
  side: 'left' | 'right';
  y: number;
  tx: number;
  ty: number;
  title: string;
  sub?: string;
  color?: string;
  elbowX?: number;
}

export function Callout({ side, y, tx, ty, title, sub, color = C.blue, elbowX }: CalloutProps) {
  const left = side === 'left';
  const ex = elbowX ?? (left ? 181 : 539);
  const end = left ? 155 : 565;
  const lx = left ? 20 : 700;
  const anchor = left ? 'start' : 'end';
  return (
    <g>
      <polyline
        points={`${tx},${ty} ${ex},${y} ${end},${y}`}
        fill="none"
        stroke={color}
        strokeOpacity="0.48"
        strokeWidth="1"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={tx} cy={ty} r="4.8" fill={color} opacity="0.14" />
      <circle cx={tx} cy={ty} r="2.5" fill={color} />
      <text x={lx} y={y - 3} textAnchor={anchor} fill={C.text} fontSize="11.5" fontWeight="600">
        {title}
      </text>
      {sub ? (
        <text x={lx} y={y + 12} textAnchor={anchor} fill={C.sub2} fontSize="10.5">
          {sub}
        </text>
      ) : null}
    </g>
  );
}

export interface FlowProps {
  d: string;
  color?: string;
  w?: number;
  dash?: string;
  arrow?: boolean;
  both?: boolean;
  opacity?: number;
  tone?: MarkerTone;
}

export function Flow({ d, color = C.blue, w = 1.5, dash, arrow = true, both = false, opacity = 1, tone }: FlowProps) {
  const { url } = useSvg();
  const marker = url(`arrow-${tone ?? toneForColor(color)}`);
  return (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={w}
      strokeDasharray={dash}
      strokeLinecap="round"
      strokeLinejoin="round"
      markerEnd={arrow ? marker : undefined}
      markerStart={both ? marker : undefined}
      opacity={opacity}
    />
  );
}

export function Badge({ x, y, n, color = C.cyan, r = 10 }: { x: number; y: number; n: string | number; color?: string; r?: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill={color} stroke="#0d1728" strokeWidth="1.5" />
      <text
        x={x}
        y={y + 3.8}
        textAnchor="middle"
        fill="#0b1320"
        fontSize="10.5"
        fontWeight="700"
        fontFamily={FONT_MONO}
      >
        {n}
      </text>
    </g>
  );
}

export function Pill({
  x,
  y,
  w,
  h = 22,
  label,
  color = C.blue,
  mono = false,
  size = 10,
}: {
  x: number;
  y: number;
  w: number;
  h?: number;
  label: string;
  color?: string;
  mono?: boolean;
  size?: number;
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={color} fillOpacity="0.1" stroke={color} strokeOpacity="0.45" strokeWidth="1" />
      <text
        x={x + w / 2}
        y={y + h / 2 + 3.6}
        textAnchor="middle"
        fill={color}
        fontSize={size}
        fontWeight="600"
        fontFamily={mono ? FONT_MONO : FONT_SANS}
      >
        {label}
      </text>
    </g>
  );
}

/** Small GPU package glyph (custom-drawn per card context). */
export function GpuGlyph({
  x,
  y,
  size = 48,
  label,
  color = C.green,
  sub,
}: {
  x: number;
  y: number;
  size?: number;
  label: string;
  color?: string;
  sub?: string;
}) {
  const { url } = useSvg();
  const inner = size * 0.42;
  const pad = (size - inner) / 2;
  return (
    <g>
      <rect x={x} y={y} width={size} height={size} rx="6" fill={url('pcbTeal')} stroke={color} strokeOpacity="0.75" strokeWidth="1.2" />
      <rect x={x + pad} y={y + pad} width={inner} height={inner} rx="2" fill={url('die')} stroke={color} strokeWidth="1" />
      {[0, 1].map((i) => (
        <g key={i}>
          <rect x={x + pad + i * (inner * 0.62)} y={y + 3.5} width={inner * 0.48} height={pad - 5} rx="1" fill="#28465a" stroke={C.cyan} strokeOpacity="0.45" strokeWidth="0.7" />
          <rect x={x + pad + i * (inner * 0.62)} y={y + size - pad + 1.5} width={inner * 0.48} height={pad - 5} rx="1" fill="#28465a" stroke={C.cyan} strokeOpacity="0.45" strokeWidth="0.7" />
        </g>
      ))}
      <text
        x={x + size / 2}
        y={sub ? y + size + 13 : y + size + 13}
        textAnchor="middle"
        fill={C.text}
        fontSize="10.5"
        fontWeight="600"
      >
        {label}
      </text>
      {sub ? (
        <text x={x + size / 2} y={y + size + 26} textAnchor="middle" fill={C.sub2} fontSize="10">
          {sub}
        </text>
      ) : null}
    </g>
  );
}

/** Rack switch chassis icon with front-panel port array. */
export function SwitchGlyph({
  x,
  y,
  w = 120,
  h = 30,
  label,
  sub,
  color = C.purple,
  activePorts = 6,
  highlight,
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  label?: string;
  sub?: string;
  color?: string;
  activePorts?: number;
  highlight?: boolean;
}) {
  const { url } = useSvg();
  const portCount = 12;
  const startX = x + 12;
  const usable = w - 48;
  const gap = 2.5;
  const pw = (usable - gap * (portCount - 1)) / portCount;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="5"
        fill={url('slate')}
        stroke={highlight ? color : 'rgba(160,195,240,0.4)'}
        strokeWidth={highlight ? 1.8 : 1.2}
      />
      <rect x={x + 2} y={y + 2} width={w - 4} height="4" rx="2" fill="rgba(210,230,255,0.08)" />
      {Array.from({ length: portCount }).map((_, i) => (
        <rect
          key={i}
          x={startX + i * (pw + gap)}
          y={y + h / 2 - 4}
          width={pw}
          height="8"
          rx="1.2"
          fill={i < activePorts ? color : '#111c2d'}
          fillOpacity={i < activePorts ? 0.3 : 1}
          stroke={i < activePorts ? color : '#3b4e6b'}
          strokeWidth="0.8"
        />
      ))}
      <circle cx={x + w - 12} cy={y + h / 2} r="2" fill={C.green} />
      {label ? (
        <text x={x + w / 2} y={y - 6} textAnchor="middle" fill={highlight ? color : C.text} fontSize="10.5" fontWeight="600">
          {label}
        </text>
      ) : null}
      {sub ? (
        <text x={x + w / 2} y={y + h + 13} textAnchor="middle" fill={C.sub2} fontSize="10">
          {sub}
        </text>
      ) : null}
    </g>
  );
}

/** Opaque label tag designed to sit cleanly on top of topology links. */
export function Tag({
  x,
  y,
  w,
  h = 22,
  label,
  color = C.blue,
  mono = false,
  size = 10,
}: {
  x: number;
  y: number;
  w: number;
  h?: number;
  label: string;
  color?: string;
  mono?: boolean;
  size?: number;
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="5" fill="#101b2c" stroke={color} strokeOpacity="0.55" strokeWidth="1" />
      <text
        x={x + w / 2}
        y={y + h / 2 + 3.6}
        textAnchor="middle"
        fill={color}
        fontSize={size}
        fontWeight="600"
        fontFamily={mono ? FONT_MONO : FONT_SANS}
      >
        {label}
      </text>
    </g>
  );
}
