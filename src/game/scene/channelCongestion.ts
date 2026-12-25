import type { LinkMetric } from '../model';

/**
 * 主粒子在玻璃通道某一段链路上的局部步速因子与阻塞类型（纯函数，便于单元测试）。
 * 规则与链路指标口径对齐：
 *  - 链路 down：完全停住；flapping：间歇通断
 *  - RoCE/以太网 PFC：只有「本流所在优先级」被 PAUSE 才刹停（体现优先级隔离，其他优先级不受影响）；
 *    刹停后 factor = 0，位置严格冻结，XON 解除后从原位恢复前进
 *  - InfiniBand 信用流控：信用耗尽（<=1%）完全停发；低信用按比例节流（<=35% 线性降速）
 *  - 拥塞排队（高利用率 / 出口队列堆积）：连续减速（模拟车流在繁忙交换机端口前减速排队）
 */
export type SegmentBlockKind = 'none' | 'pfc' | 'credit' | 'queue' | 'down';

export interface SegmentPaceInput {
  medium: string;
  status: string;
  metric: LinkMetric | null | undefined;
  isAB: boolean;
  flowPriority: number;
  pfcEnabled: boolean;
  visualTimeSec: number;
}

export interface SegmentPaceOutput {
  factor: number; // 0..1 nominal pace multiplier
  kind: SegmentBlockKind;
  pausedPriority?: number;
}

export function computeSegmentPace(input: SegmentPaceInput): SegmentPaceOutput {
  const { medium, status, metric, isAB } = input;
  if (status === 'down') return { factor: 0, kind: 'down' };
  if (status === 'flapping') {
    const open = Math.sin(input.visualTimeSec * 14) > -0.1;
    return open ? { factor: 0.3, kind: 'down' } : { factor: 0, kind: 'down' };
  }
  if (!metric) return { factor: 1, kind: 'none' };

  const util = Math.max(0, isAB ? metric.abUtil : metric.baUtil);
  const qMb = Math.max(0, isAB ? metric.abQueueMb : metric.baQueueMb);
  const credits = isAB ? metric.abCreditsPct : metric.baCreditsPct;
  const pausedList = isAB ? metric.pausedPrioritiesAb : metric.pausedPrioritiesBa;
  const anyPaused = isAB ? metric.abPaused : metric.baPaused;

  // 1) Priority-scoped PFC on Ethernet / RoCE
  if (medium === 'eth' && input.pfcEnabled) {
    const prio = Math.max(0, Math.min(7, Math.round(input.flowPriority)));
    const hasList = Array.isArray(pausedList) && pausedList.length > 0;
    const prioPaused = hasList ? pausedList.includes(prio) : Boolean(anyPaused);
    if (prioPaused) return { factor: 0, kind: 'pfc', pausedPriority: prio };
  }

  // 2) IB credit-based flow control
  if (medium === 'ib' && typeof credits === 'number' && credits < 35) {
    if (credits <= 1) return { factor: 0, kind: 'credit' };
    return { factor: Math.max(0.05, credits / 35), kind: 'credit' };
  }

  // 3) Queue / utilization congestion slowdown
  const utilPressure = Math.max(0, Math.min(1, (util - 0.85) / 0.3));
  const queuePressure = Math.max(0, Math.min(1, qMb / 1.5));
  const pressure = Math.min(1, utilPressure * 0.65 + queuePressure * 0.55);
  if (pressure < 0.02) return { factor: 1, kind: 'none' }; // deadband: negligible background queue stays at exact nominal pace
  const factor = 1 - pressure * 0.78;
  return { factor, kind: pressure > 0.25 ? 'queue' : 'none' };
}
