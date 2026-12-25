import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ENCYCLOPEDIA_SECTIONS, QUICK_COMMANDS } from '../src/game/content/encyclopedia';
import {
  ENCYCLOPEDIA_FIGURE_IDS,
  HARDWARE_GUIDE_SECTION_IDS,
  HARDWARE_SECTION_ID_BY_KIND,
} from '../src/game/content/hardwareIds';
import type { DeviceKind } from '../src/game/model';
import { EncyclopediaFigure } from '../src/components/figures/EncyclopediaFigure';

const DEVICE_KINDS: DeviceKind[] = [
  'gpu', 'cpu', 'pcieSwitch', 'nvSwitch', 'nic', 'storage',
  'ibLeaf', 'ibSpine', 'ethLeaf', 'ethSpine', 'sm',
];

describe('Encyclopedia hardware guide & refined figures', () => {
  it('has 25 sections with landscape first, 12 hardware guide chapters right after it, unique IDs and valid related links', () => {
    expect(ENCYCLOPEDIA_SECTIONS.length).toBe(25);
    expect(ENCYCLOPEDIA_SECTIONS[0].id).toBe('landscape');
    expect(ENCYCLOPEDIA_SECTIONS.slice(1, 13).map((s) => s.id)).toEqual([...HARDWARE_GUIDE_SECTION_IDS]);

    const ids = new Set(ENCYCLOPEDIA_SECTIONS.map((s) => s.id));
    expect(ids.size).toBe(ENCYCLOPEDIA_SECTIONS.length);

    for (const s of ENCYCLOPEDIA_SECTIONS) {
      expect(s.related?.length ?? 0, `${s.id} should declare related chapters`).toBeGreaterThan(0);
      for (const rel of s.related || []) {
        expect(ids.has(rel), `${s.id} related link ${rel} must exist`).toBe(true);
        expect(rel).not.toBe(s.id);
      }
      expect(s.sources.length, `${s.id} should cite sources`).toBeGreaterThan(0);
      for (const src of s.sources) {
        expect(src.url.startsWith('https://')).toBe(true);
      }
    }
  });

  it('covers every DeviceKind in the hardware guide with specs, figure, caption and substantive chapters', () => {
    for (const kind of DEVICE_KINDS) {
      const sectionId = HARDWARE_SECTION_ID_BY_KIND[kind];
      const sec = ENCYCLOPEDIA_SECTIONS.find((s) => s.id === sectionId);
      expect(sec, `hardware section for ${kind}`).toBeDefined();
      expect(sec!.category).toBe('硬件图鉴');
      expect(sec!.blocks.length).toBeGreaterThanOrEqual(5);
      expect(sec!.blocks[0].specs?.length).toBe(4);
      expect(sec!.blocks.some((b) => b.figure)).toBe(true);
      expect(sec!.blocks.some((b) => b.caption)).toBe(true);
      const text = JSON.stringify(sec!.blocks);
      expect(text.length).toBeGreaterThan(2500);
    }
    const cables = ENCYCLOPEDIA_SECTIONS.find((s) => s.id === 'hw-cables');
    expect(cables?.category).toBe('硬件图鉴');
  });

  it('eliminates crude ASCII diagrams and references valid, non-orphan figures', () => {
    const figureIds = new Set<string>(ENCYCLOPEDIA_FIGURE_IDS);
    const used = new Set<string>();
    for (const s of ENCYCLOPEDIA_SECTIONS) {
      for (const b of s.blocks) {
        expect(b.ascii, `${s.id} must not use ASCII art blocks`).toBeUndefined();
        if (b.figure) {
          expect(figureIds.has(b.figure), `${s.id} references unknown figure ${b.figure}`).toBe(true);
          used.add(b.figure);
        }
      }
    }
    for (const fid of ENCYCLOPEDIA_FIGURE_IDS) {
      expect(used.has(fid), `figure ${fid} should be referenced by at least one chapter`).toBe(true);
    }
  });

  it('renders all 17 inline SVG figures cleanly with globally unique element IDs and valid url(#) references', () => {
    const chunks: string[] = [];
    for (const fid of ENCYCLOPEDIA_FIGURE_IDS) {
      const html = renderToStaticMarkup(createElement(EncyclopediaFigure, { id: fid }));
      expect(html.startsWith('<svg')).toBe(true);
      expect(html).toContain('viewBox="0 0 720 340"');
      expect(html.length).toBeGreaterThan(1800);
      const textCount = (html.match(/<text[\s>]/g) || []).length;
      expect(textCount, `${fid} should have meaningful labels, not empty frames`).toBeGreaterThanOrEqual(14);
      chunks.push(html);
    }

    // Simulate several figures mounted simultaneously in DOM (e.g. strict-mode or search/preview)
    const combined = chunks.join('\n');
    const allIds = [...combined.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(allIds).size, 'no duplicate SVG id across simultaneously rendered figures').toBe(allIds.length);

    const idSet = new Set(allIds);
    const refs = [...combined.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
    for (const r of refs) {
      expect(idSet.has(r), `url(#${r}) must resolve to an existing SVG id`).toBe(true);
    }
  });

  it('preserves terminal quick commands and knowledge red lines', () => {
    expect(QUICK_COMMANDS.length).toBe(30);
    const allText = ENCYCLOPEDIA_SECTIONS.map((s) => JSON.stringify(s)).join(' ');
    expect(allText).toContain('DCQCN');
    expect(allText).toContain('4791');
    expect(allText).toContain('ReqRedir');
  });
});
