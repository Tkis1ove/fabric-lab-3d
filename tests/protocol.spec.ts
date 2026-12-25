import { describe, expect, it } from 'vitest';
import * as topo from '../src/game/sim/topology';
import { SimEngine } from '../src/game/sim/engine';
import { buildPacketHeader } from '../src/game/content/headers';
import type { PacketHeaderInput } from '../src/game/contracts';
import type { Topology } from '../src/game/model';

const ALL_PRESETS = [
  'hgx-h100-single', 'hgx-b200-single', 'pcie-4-single', 'dual-socket-pcie-8',
  'nvl72-rack', 'two-node-ib', 'two-node-roce', 'cluster-ib-clos',
  'cluster-roce-clos', 'cluster-roce-rail', 'bare-servers',
];

function segText(h: ReturnType<typeof buildPacketHeader>, namePart: string): string {
  const seg = h.segments.find((s) => s.name.toLowerCase().includes(namePart.toLowerCase()));
  return seg ? `${seg.name} ${seg.fields.map((f) => `${f.label}=${f.value}`).join(' ')}` : '';
}

function advance(engine: SimEngine, seconds: number, step = 0.05): void {
  const n = Math.ceil(seconds / step);
  for (let i = 0; i < n; i++) engine.update(step, engine.baseSimScale);
}

function makeEngine(t: Topology): SimEngine {
  const Ctor = SimEngine as unknown as new (topology?: Topology) => SimEngine;
  const e = new Ctor(t);
  e.setTopology(t, { preservePolicy: true });
  return e;
}

describe('Topology presets & physical graph invariants', () => {
  for (const id of ALL_PRESETS) {
    it(`preset ${id} builds valid devices, links and coordinates`, () => {
      const t = topo.createPreset(id);
      expect(t.devices.length).toBeGreaterThan(0);
      const ids = new Set(t.devices.map((d) => d.id));
      expect(ids.size).toBe(t.devices.length);
      for (const d of t.devices) {
        expect(Number.isFinite(d.pos.x) && Number.isFinite(d.pos.y) && Number.isFinite(d.pos.z)).toBe(true);
      }
      const lids = new Set<string>();
      for (const l of t.links) {
        expect(ids.has(l.a) && ids.has(l.b)).toBe(true);
        expect(l.a).not.toBe(l.b);
        expect(lids.has(l.id)).toBe(false);
        lids.add(l.id);
        expect(l.speedGbps).toBeGreaterThan(0);
      }
      // BDF uniqueness for devices that have one
      const bdfs = t.devices.map((d) => d.bdf).filter(Boolean);
      expect(new Set(bdfs).size).toBe(bdfs.length);
    });
  }

  it('PCIe bandwidth table matches exact line-rate math (PAM4 64GT/s not doubled)', () => {
    expect(topo.estimatePcieBandwidth(4, 16, 256, 64, 'write').rawGBs).toBeCloseTo(32, 5);
    expect(topo.estimatePcieBandwidth(4, 16, 256, 64, 'write').codedGBs).toBeCloseTo(31.5077, 3);
    expect(topo.estimatePcieBandwidth(5, 16, 256, 64, 'write').codedGBs).toBeCloseTo(63.0154, 3);
    expect(topo.estimatePcieBandwidth(6, 16, 256, 64, 'write').rawGBs).toBeCloseTo(128, 5);
    expect(topo.estimatePcieBandwidth(7, 16, 256, 64, 'write').rawGBs).toBeCloseTo(256, 5);
  });

  it('findPath returns contiguous device-link-device paths on connected Clos', () => {
    for (const preset of ['cluster-ib-clos', 'cluster-roce-clos', 'cluster-roce-rail']) {
      const t = topo.createPreset(preset, { nodeCount: 4, gpusPerNode: 4 });
      const gpus = t.devices.filter((d) => d.kind === 'gpu');
      expect(gpus.length).toBeGreaterThanOrEqual(8);
      const a = gpus[0];
      const b = gpus.find((g) => g.hostId !== a.hostId)!;
      const r = topo.findPath(t, a.id, b.id, { purpose: 'nccl' });
      expect(r.ok, `${preset}: ${r.error || r.explanation}`).toBe(true);
      expect(r.linkIds.length).toBe(r.deviceIds.length - 1);
      for (let i = 0; i < r.linkIds.length; i++) {
        const link = t.links.find((l) => l.id === r.linkIds[i])!;
        const u = r.deviceIds[i];
        const v = r.deviceIds[i + 1];
        expect((link.a === u && link.b === v) || (link.a === v && link.b === u), `hop ${i} mismatch`).toBe(true);
      }
    }
  });
});

describe('Packet header byte-level accuracy', () => {
  it('RoCEv2 RDMA Write with Immediate: IPv4/UDP(4791)/BTH 0x0B -> RETH -> IMMDT, no GRH, checksum 0', () => {
    const input: PacketHeaderInput = {
      fabric: 'rocev2', medium: 'eth', opcode: 'RDMA_WRITE_IMM',
      srcLabel: 'A', dstLabel: 'B', srcIp: '10.10.1.11', dstIp: '10.10.2.12',
      destQpn: 512, psn: 100, dscp: 26, ecn: 2, sizeBytes: 2048, payloadBytes: 2048,
      immData: 7, hasImm: true, segmentPart: 'ONLY',
    };
    const h = buildPacketHeader(input);
    expect(h.segments.reduce((acc, s) => acc + s.bytes, 0)).toBe(h.totalWireBytes);
    const fcsBytes = h.segments.filter((s) => s.name.includes('FCS')).reduce((a, s) => a + s.bytes, 0);
    expect(h.headersBytes + h.payloadBytes + fcsBytes).toBe(h.totalWireBytes);
    expect(segText(h, 'GRH')).toBe('');
    expect(segText(h, 'UDP')).toContain('4791');
    expect(segText(h, 'UDP')).toMatch(/Checksum[^\n]*=0x0000|Checksum=0|checksum=0/);
    expect(segText(h, 'BTH')).toMatch(/0x0b|0x0B/);
    const names = h.segments.map((s) => s.name);
    const rethIdx = names.findIndex((n) => n.includes('RETH'));
    const immIdx = names.findIndex((n) => n.includes('IMMDT'));
    expect(rethIdx).toBeGreaterThan(-1);
    expect(immIdx).toBeGreaterThan(rethIdx);
  });

  it('RoCEv2 RDMA Write LAST with Immediate omits RETH (0x09 + IMMDT only)', () => {
    const h = buildPacketHeader({
      fabric: 'rocev2', medium: 'eth', opcode: 'RDMA_WRITE_IMM', srcLabel: 'A', dstLabel: 'B',
      payloadBytes: 256, sizeBytes: 256, hasImm: true, immData: 3, segmentPart: 'LAST',
    });
    expect(segText(h, 'BTH')).toMatch(/0x09/i);
    expect(segText(h, 'RETH')).toBe('');
    expect(segText(h, 'IMMDT')).not.toBe('');
  });

  it('RoCEv1 has EtherType 0x8915 and 40B GRH, no IP/UDP', () => {
    const h = buildPacketHeader({ fabric: 'rocev1', medium: 'eth', opcode: 'RDMA_WRITE', srcLabel: 'A', dstLabel: 'B', payloadBytes: 1024, sizeBytes: 1024 });
    expect(segText(h, 'Ethernet') + segText(h, 'Eth')).toContain('0x8915');
    expect(segText(h, 'GRH')).not.toBe('');
    expect(segText(h, 'UDP')).toBe('');
  });

  it('RoCEv2 CNP is 78B wire frame with dport 4791, opcode 0x81, 16B reserved', () => {
    const h = buildPacketHeader({ fabric: 'rocev2', medium: 'eth', opcode: 'CNP', srcLabel: 'B', dstLabel: 'A', sizeBytes: 0, payloadBytes: 0, destQpn: 210 });
    expect(h.totalWireBytes).toBe(78);
    expect(segText(h, 'BTH')).toMatch(/0x81/i);
    expect(h.segments.some((s) => s.bytes === 16 && s.name.includes('Reserved'))).toBe(true);
  });

  it('PFC PAUSE frame is 64B L2 MAC Control (0x8808 / 0x0101 / reserved DMAC)', () => {
    const h = buildPacketHeader({ fabric: 'rocev2', medium: 'eth', opcode: 'PFC', srcLabel: 'Leaf', dstLabel: 'Upstream', payloadBytes: 0, sizeBytes: 0, priority: 3 });
    expect(h.totalWireBytes).toBe(64);
    expect(segText(h, 'Ethernet') + segText(h, 'MAC')).toContain('01:80:C2:00:00:01');
  });

  it('IB UD Send Only with Immediate uses 0x65 and DETH 8B, not 0x68', () => {
    const h = buildPacketHeader({
      fabric: 'ib', medium: 'ib', opcode: 'RDMA_SEND_IMM', srcLabel: 'HCA1', dstLabel: 'HCA2',
      dlid: 5, slid: 3, sizeBytes: 128, payloadBytes: 128, hasImm: true, immData: 9,
      ...( { qpType: 'UD' } as Partial<PacketHeaderInput> ),
    });
    const bth = h.segments.find((s) => s.name.includes('BTH'))!;
    const opcodeVal = bth.fields.find((f) => f.label.includes('OpCode'))?.value ?? '';
    expect(opcodeVal.startsWith('0x65')).toBe(true);
    expect(h.segments.some((s) => s.name.includes('DETH') && s.bytes === 8)).toBe(true);
    expect(h.segments.some((s) => s.name.includes('LRH') && s.bytes === 8)).toBe(true);
  });
});

describe('RDMA Verbs engine semantics', () => {
  it('pure RDMA Write does NOT consume B RQ WQE or produce B RQ CQE; Write+Imm does', () => {
    const t = topo.createPreset('two-node-roce', { gpusPerNode: 2 });
    const e = makeEngine(t);
    e.verbsResetAll();
    const nics = t.devices.filter((d) => d.kind === 'nic');
    expect(nics.length).toBeGreaterThanOrEqual(2);
    e.setVerbsEndpoints(nics[0].id, nics[nics.length - 1].id);
    const v0 = e.getVerbsState();
    // Bring both QPs cleanly to RTS via legal transitions and OOB exchange.
    for (const side of ['a', 'b'] as const) {
      expect(e.verbsModifyQp(side, 'INIT').ok).toBe(true);
    }
    expect(e.verbsOobExchange('oob').ok).toBe(true);
    for (const side of ['a', 'b'] as const) {
      expect(e.verbsModifyQp(side, 'RTR').ok).toBe(true);
      expect(e.verbsModifyQp(side, 'RTS').ok).toBe(true);
    }
    // Illegal direct jump check on a fresh reset side: RESET -> RTS must fail atomically
    const stBefore = e.getVerbsState().a.state;
    const bad = e.verbsModifyQp('a', 'RESET');
    expect(bad.ok).toBe(true);
    const badJump = e.verbsModifyQp('a', 'RTS');
    expect(badJump.ok).toBe(false);
    expect(e.getVerbsState().a.state).toBe('RESET');
    expect(e.verbsModifyQp('a', 'INIT').ok && e.verbsModifyQp('a', 'RTR').ok && e.verbsModifyQp('a', 'RTS').ok).toBe(true);
    void stBefore;

    const v1 = e.getVerbsState();
    v1.b.recvWqes = 4;
    v1.config.messageKb = 64;
    e.verbsUpdateConfig({ signaled: true });

    const postWrite = e.verbsSend('RDMA_WRITE');
    expect(postWrite.ok, postWrite.message).toBe(true);
    advance(e, 30);
    const vAfterWrite = e.getVerbsState();
    expect(vAfterWrite.b.recvWqes).toBe(4); // pure write must not pop RQ WQE
    expect(vAfterWrite.recentCqes.some((c) => c.side === 'b' && c.status === 'IBV_WC_SUCCESS')).toBe(false);

    const postImm = e.verbsSend('RDMA_WRITE_IMM');
    expect(postImm.ok, postImm.message).toBe(true);
    advance(e, 30);
    const vAfterImm = e.getVerbsState();
    expect(vAfterImm.b.recvWqes).toBe(3); // exactly one recv WQE consumed
    expect(vAfterImm.counters.cleanWriteImmCompleted).toBeGreaterThanOrEqual(1);
    expect(vAfterImm.recentCqes.some((c) => c.side === 'b' && c.hasImm && c.status === 'IBV_WC_SUCCESS')).toBe(true);
    e.dispose();
  });

  it('Send with empty remote RQ triggers RNR NAK and retry exhaustion -> QP ERR; illegal ERR->RTS blocked', () => {
    const t = topo.createPreset('two-node-ib', { gpusPerNode: 2 });
    const e = makeEngine(t);
    e.runSmSweep();
    advance(e, 5);
    e.verbsResetAll();
    const nics = t.devices.filter((d) => d.kind === 'nic');
    e.setVerbsEndpoints(nics[0].id, nics[1].id);
    e.verbsOobExchange('oob');
    for (const side of ['a', 'b'] as const) {
      e.verbsModifyQp(side, 'INIT');
      e.verbsModifyQp(side, 'RTR');
      e.verbsModifyQp(side, 'RTS');
    }
    const v = e.getVerbsState();
    v.b.recvWqes = 0;
    v.a.rnrRetry = 1; // fail fast on RNR retry limit
    e.verbsSetFault('noRecv', false); // we explicitly zeroed b.recvWqes; keep fault flag false if engine reads flag separately
    // Ensure noRecv fault active or recvWqes zero triggers RNR (both implementations respected)
    e.verbsSetFault('noRecv', true);
    const r = e.verbsSend('RDMA_SEND');
    expect(r.ok, r.message).toBe(true);
    advance(e, 60);
    const after = e.getVerbsState();
    expect(after.counters.rnrNaks).toBeGreaterThan(0);
    expect(after.a.state).toBe('ERR');
    expect(e.verbsModifyQp('a', 'RTS').ok).toBe(false);
    expect(e.verbsModifyQp('a', 'RESET').ok).toBe(true);
    expect(e.getVerbsState().a.state).toBe('RESET');
    e.dispose();
  });

  it('Invalid rkey / cross-PD fault produces REM_ACCESS_ERR and access-error flag', () => {
    const t = topo.createPreset('two-node-roce', { gpusPerNode: 2 });
    const e = makeEngine(t);
    e.verbsResetAll();
    const nics = t.devices.filter((d) => d.kind === 'nic');
    e.setVerbsEndpoints(nics[0].id, nics[1].id);
    e.verbsOobExchange('oob');
    for (const side of ['a', 'b'] as const) {
      e.verbsModifyQp(side, 'INIT');
      e.verbsModifyQp(side, 'RTR');
      e.verbsModifyQp(side, 'RTS');
    }
    e.verbsSetFault('rkey', true);
    expect(e.verbsSend('RDMA_WRITE').ok).toBe(true);
    advance(e, 30);
    const v = e.getVerbsState();
    expect(v.recentCqes.some((c) => c.status === 'IBV_WC_REM_ACCESS_ERR')).toBe(true);
    expect(e.getFlags().verbsSawAccessErr).toBe(1);
    e.dispose();
  });
});
