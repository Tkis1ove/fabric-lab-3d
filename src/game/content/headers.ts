import type { HeaderExplanation, HeaderField, HeaderSegment, PacketHeaderInput } from "../contracts";
import type { QpType, VerbOpcode } from "../model";

/** verbs 操作码的中文教学标签。 */
export const OPCODE_LABELS: Record<VerbOpcode, string> = {
  RDMA_WRITE: "RDMA Write（单边写）",
  RDMA_WRITE_IMM: "RDMA Write with Imm（单边写 + 立即数通知）",
  RDMA_SEND: "RDMA Send（双边发送）",
  RDMA_SEND_IMM: "RDMA Send with Imm（双边发送 + 立即数）",
  RDMA_READ: "RDMA Read（单边读）",
  ATOMIC_FA: "Atomic Fetch & Add（原子加并取旧值）",
  ATOMIC_CAS: "Atomic Cmp & Swp（原子比较并交换）",
  TCP_SEND: "TCP Send（非 verbs 的 Socket 对照路径）",
};

/**
 * 各 QP 类型支持的 verbs 操作（依据 ibv_post_send(3)）。
 * 注意：TCP_SEND 不属于 verbs opcode，不列入任何 QpType 的支持数组；
 * UI 可始终允许点击它作为对照项，由引擎按 TCP/socket 路径处理。
 */
export const OPCODE_SUPPORT: Record<QpType, VerbOpcode[]> = {
  RC: [
    "RDMA_WRITE",
    "RDMA_WRITE_IMM",
    "RDMA_SEND",
    "RDMA_SEND_IMM",
    "RDMA_READ",
    "ATOMIC_FA",
    "ATOMIC_CAS",
  ],
  UC: ["RDMA_SEND", "RDMA_SEND_IMM", "RDMA_WRITE", "RDMA_WRITE_IMM"],
  UD: ["RDMA_SEND", "RDMA_SEND_IMM"],
};

/** 引擎若在 input 上附带额外上下文（如 PCIe 代次、显式 qpType/VLAN/GRH 开关），此处安全读取。 */
interface ExtraHeaderContext {
  pcieGen?: number;
  qpType?: QpType;
  isGlobal?: boolean;
  useGrh?: boolean;
  vlanId?: number;
  sl?: number;
  mpsBytes?: number;
  hopLimit?: number;
  ipv6?: boolean;
  useUfh32?: boolean;
  uetMode?: "RUD" | "ROD" | "RUDI" | "UUD";
  tcpTimestamp?: boolean;
  atmAddOrSwap?: string;
  atmCompare?: string;
  pfcQuanta?: number;
  solicited?: boolean;
}

type SegmentLayer = HeaderSegment["layer"];

const C = {
  eth: "#38bdf8",
  l3: "#34d399",
  ce: "#ef4444",
  udp: "#2dd4bf",
  bth: "#f59e0b",
  ext: "#a78bfa",
  payload: "#60a5fa",
  icrc: "#f472b6",
  fcs: "#94a3b8",
  pcie: "#22d3ee",
  stp: "#64748b",
  mgmt: "#c084fc",
  nvl: "#76b900",
  uet: "#fb923c",
} as const;

function seg(
  name: string,
  bytes: number,
  layer: SegmentLayer,
  color: string,
  fields: HeaderField[],
  highlight?: boolean,
): HeaderSegment {
  return {
    name,
    bytes: Math.max(0, Math.round(bytes)),
    layer,
    color,
    ...(highlight ? { highlight: true } : {}),
    fields,
  };
}

function sumBytes(segments: HeaderSegment[]): number {
  return segments.reduce((acc, s) => acc + s.bytes, 0);
}

function finish(
  title: string,
  subtitle: string,
  segments: HeaderSegment[],
  notes: string[],
): HeaderExplanation {
  const totalWireBytes = sumBytes(segments);
  const payloadBytes = segments
    .filter((s) => s.layer === "Payload")
    .reduce((acc, s) => acc + s.bytes, 0);
  const trailerBytes = segments
    .filter((s) => s.name.startsWith("Ethernet FCS"))
    .reduce((acc, s) => acc + s.bytes, 0);
  const headersBytes = totalWireBytes - payloadBytes - trailerBytes;
  const efficiencyPct = payloadBytes > 0 && totalWireBytes > 0 ? (payloadBytes / totalWireBytes) * 100 : 0;
  const trimmedNotes = notes.slice(0, 5);
  while (trimmedNotes.length < 3) {
    trimmedNotes.push("提示：点击各段字段核对字节偏移；比较带宽前先统一单向/双向与 Gb/s（比特）/ GB/s（字节）口径。");
  }
  return { title, subtitle, totalWireBytes, headersBytes, payloadBytes, efficiencyPct, segments, notes: trimmedNotes };
}

function hex(value: number, digits: number): string {
  const n = Math.floor(Math.max(0, value)) >>> 0;
  return "0x" + n.toString(16).toUpperCase().padStart(digits, "0");
}

function hex24(value: number): string {
  const n = ((Math.floor(value) % 16777216) + 16777216) % 16777216;
  return "0x" + n.toString(16).toUpperCase().padStart(6, "0");
}

function normalizeOpcode(raw: string): string {
  let s = raw.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s.startsWith("IBV_WR_")) s = s.slice("IBV_WR_".length);
  s = s.replace(/_WITH_IMMEDIATE$/, "_IMM").replace(/_WITH_IMM$/, "_IMM");
  // 先识别引擎飞行 token 里携带的展示/线标签（如 "0x0B WRITE_ONLY_IMM"、"0x15 FETCH_ADD"），
  // 以语义关键字为准，再输出规范正确的 OpCode（Atomic 正确值为 0x14 FA / 0x13 CAS）。
  if (s.includes("PFC") || s.startsWith("802.1QBB")) return "PFC";
  if (s.startsWith("FCP") || s.includes("FCCL")) return "FCP";
  if (s.includes("TCP")) return "TCP_SEND";
  if (s.includes("CNP")) return "CNP";
  if (s.includes("SMP") || s === "SM" || s.includes("MAD")) return "SMP";
  if (s.includes("BECN")) return "BECN";
  if (s.includes("ATOMIC_ACK") || s.includes("ATOMIC_ACKNOWLEDGE")) return "ATOMIC_ACK";
  if (s.includes("FETCH") || s.includes("FAA") || s === "ATOMIC_FA" || s === "FA") return "ATOMIC_FA";
  if (s.includes("CMP") || s.includes("CAS") || s === "ATOMIC_CAS") return "ATOMIC_CAS";
  if (s.includes("READ") && s.includes("RESP")) return "RDMA_READ_RESP";
  if (s.includes("READ_REQ") || s.includes("RDMA_READ") || s === "READ") return "RDMA_READ";
  if (s.includes("WRITE")) return s.includes("IMM") ? "RDMA_WRITE_IMM" : "RDMA_WRITE";
  if (s.includes("SEND")) return s.includes("IMM") ? "RDMA_SEND_IMM" : "RDMA_SEND";
  if (s.includes("NAK") || s === "RNR") return "NAK";
  if (s === "ACK" || s.endsWith("_ACK") || s.includes("ACK_")) return "ACK";
  const aliases: Record<string, string> = { WRITE: "RDMA_WRITE", WRITE_IMM: "RDMA_WRITE_IMM", SEND: "RDMA_SEND", SEND_IMM: "RDMA_SEND_IMM", READ: "RDMA_READ", FAA: "ATOMIC_FA", FETCH_ADD: "ATOMIC_FA", CAS: "ATOMIC_CAS", CMP_SWAP: "ATOMIC_CAS", CMP_AND_SWP: "ATOMIC_CAS", TCP: "TCP_SEND", RNR: "NAK" };
  return aliases[s] ?? s;
}

function isPcieOpcode(raw: string): boolean {
  const u = raw.trim().toUpperCase().replace(/\s+/g, " ");
  return [
    "MWR", "MRD", "CPLD", "CPL", "DOORBELL MMIO", "DOORBELL",
    "DLLP ACK", "DLLP ACK/NAK", "UPDATEFC", "INITFC1", "INITFC2",
  ].includes(u);
}

function defaultPayload(input: PacketHeaderInput, fallback = 256): number {
  const raw = input.payloadBytes ?? input.sizeBytes ?? fallback;
  const mtu = input.mtuBytes && input.mtuBytes > 0 ? input.mtuBytes : 4096;
  const n = input.payloadBytes !== undefined ? raw : Math.min(raw, mtu);
  return Math.max(0, Math.floor(n));
}

function isIpv6Address(s?: string): boolean {
  return typeof s === "string" && s.includes(":");
}

function ecnText(ecn: number): string {
  switch (ecn & 3) {
    case 0: return "00 Not-ECT（不支持/未参与 ECN）";
    case 1: return "01 ECT(1)（ECN 能力传输）";
    case 2: return "10 ECT(0)（ECN 能力传输，RFC 3168 推荐优先用 ECT(0)）";
    default: return "11 CE（Congestion Experienced，已遇拥塞！）";
  }
}

function macPair(input: PacketHeaderInput): { dmac: string; smac: string } {
  return { dmac: "02:00:00:00:00:02", smac: "02:00:00:00:00:01" };
}

/* ============================= PCIe / TLP / DLLP ============================= */

function buildPcie(input: PacketHeaderInput): HeaderExplanation {
  const ext = input as ExtraHeaderContext;
  const rawUpper = input.opcode.trim().toUpperCase().replace(/\s+/g, " ");
  const isAckDllp =
    rawUpper === "DLLP ACK" ||
    rawUpper === "DLLP ACK/NAK" ||
    rawUpper === "ACK DLLP" ||
    (input.medium === "pcie" && (rawUpper === "ACK" || rawUpper === "NAK"));
  const isUpdateFc = rawUpper.includes("UPDATEFC") || rawUpper.includes("INITFC");

  if (isAckDllp || isUpdateFc) {
    const title = isUpdateFc ? "PCIe UpdateFC 流控信用通告" : "PCIe DLLP ACK / NAK 链路确认";
    const bodyFields: HeaderField[] = isUpdateFc
      ? [
          { label: "DLLP Type", value: rawUpper.includes("INITFC") ? "InitFC1 / InitFC2（链路初始化信用协商）" : "UpdateFC（更新 P / NP / Cpl 信用池）", note: "具体信用类别由 DLLP Type 编码区分 P、NP、Cpl" },
          { label: "HdrScale / HdrFC（头信用）", value: "累计 Header Credit（模 2^8 语义；PCIe 4+ 支持 ×1/×4/×16 缩放）", note: "1 Header Credit = 1 个最大规格 TLP 头缓冲槽，不是 1 字节" },
          { label: "DataScale / DataFC（数据信用）", value: "累计 Data Credit（模 2^12 语义；1 Data Credit = 4 DW = 16 字节）", note: "不同 TLP 的不足 16B 尾段不共享 credit" },
          { label: "DLLP CRC", value: "16-bit DLLP 专用 CRC", note: "DLLP 本体 6B = 4B 信用信息域 + 2B CRC" },
        ]
      : [
          { label: "DLLP Type", value: rawUpper === "NAK" ? "NAK（否定确认，触发相邻上游重传）" : "ACK（确认相邻上游 TLP，可累积确认）", note: "ACK Seq=5 隐含 Seq 1..5 均已正确接收；NAK 触发从指定 Seq 重放" },
          { label: "AckNak_Seq_Num", value: "12-bit 链路序列号（示例 0x105）", note: "对应 TLP 序列号（Gen3–5 嵌在 STP Token 内）" },
          { label: "Reserved / 控制位", value: "按 DLLP 格式保留位", note: "DLLP 信息区共 4B" },
          { label: "DLLP CRC", value: "16-bit DLLP CRC", note: "保护本 DLLP 本体" },
        ];
    const segments = [
      seg("SDP Token（Gen3–5 链路封装）", 2, "L1", C.stp, [
        { label: "Token 类型", value: "SDP（Data Link Layer Packet 起始成帧 Token）", note: "Symbols 0..1 为 2B SDP Token；其后是 6B DLLP 信息" },
      ]),
      seg("DLLP 本体（Data Link Layer Packet）", 6, "L2", C.pcie, bodyFields),
    ];
    return finish(title, `Gen3–5 数据块字节口径：SDP(2B) + DLLP 本体(6B) = 8B（反向全双工链路发送）`, segments, [
      "DLLP 是相邻两个 PCIe 端口之间的链路层通信（link-local）：经过交换机时不会在交换机里继续路由到最终 Endpoint，每条链路各自维护自己的 ACK/重传与信用账目。",
      "LLC/DLLP 本身、LCRC 和成帧符号都不消耗 PH/PD/NPH/NPD/CPLH/CPLD 六个 TLP 信用池；链路层重传也不重复扣 TLP 信用。",
      "信用返还（FC Credit Returned）和逐跳 ACK（Link-ACKed）都不等于事务完成或数据对目标可见：Posted MWr 没有事务层 Cpl，信用回收只说明下一跳接收缓冲腾出来了。",
      "MRd 只消耗 NPH（1 个）而不耗 NPD；因此 NPD 耗尽挡不住 MRd，但对端的 CPLD 耗尽会让对端无法发 CplD 回来，最终同样卡住读完成。Gen6/7 FLIT Mode 取消独立 SDP/DLLP CRC，把 ACK/NAK 固定放进每个 256B FLIT 的 DLP 槽位里。",
    ]);
  }

  let kind: "mwr" | "mrd" | "cpld" | "cpl" | "doorbell" = "mwr";
  if (rawUpper.includes("DOORBELL")) kind = "doorbell";
  else if (rawUpper.includes("MWR/CPLD")) kind = "mwr";
  else if (rawUpper.includes("MRD") || (input.medium === "pcie" && normalizeOpcode(input.opcode) === "RDMA_READ")) kind = "mrd";
  else if (rawUpper.includes("CPLD")) kind = "cpld";
  else if (rawUpper === "CPL" || rawUpper.endsWith(" CPL")) kind = "cpl";

  const defaultAddr = kind === "doorbell" ? "0x00000000FE100000" : "0x0000003870000000";
  const addrStr = input.remoteAddr ?? defaultAddr;
  const hexDigits = addrStr.replace(/^0x/i, "").length;
  const is64 = kind !== "cpld" && kind !== "cpl" && hexDigits > 8;
  const headerBytes = kind === "cpld" || kind === "cpl" ? 12 : is64 ? 16 : 12;

  let payload = 0;
  if (kind === "doorbell") payload = input.payloadBytes !== undefined ? input.payloadBytes : 4;
  else if (kind === "mwr") {
    const mps = ext.mpsBytes ?? 256;
    payload = input.payloadBytes !== undefined ? input.payloadBytes : Math.min(input.sizeBytes ?? mps, mps, 256);
  } else if (kind === "cpld") {
    payload = input.payloadBytes !== undefined ? input.payloadBytes : Math.min(input.sizeBytes ?? 64, 64);
  }
  payload = Math.max(0, Math.floor(payload));

  const readReqBytes = Math.max(1, Math.floor(input.sizeBytes ?? input.payloadBytes ?? 4096));
  const lengthDw = kind === "mrd" ? Math.ceil(readReqBytes / 4) : Math.ceil(payload / 4);
  const firstByte = kind === "mrd" ? (is64 ? 0x20 : 0x00) : kind === "cpld" ? 0x4a : kind === "cpl" ? 0x0a : is64 ? 0x60 : 0x40;
  const creditText = kind === "mrd" ? "NPH（仅 1 NPH，0 NPD）" : kind === "cpld" ? "CPLH（CplH）+ CPLD（CplD）" : kind === "cpl" ? "仅 CPLH（无数据完成）" : "PH + PD（Posted Header + Posted Data）";

  const fields: HeaderField[] = [
    {
      label: "Fmt / Type（byte 0）",
      value: `${hex(firstByte, 2)}（${kind === "mrd" ? `Fmt=${is64 ? "001" : "000"}b, Type=00000b` : kind === "cpld" || kind === "cpl" ? "Fmt=010b (带数据完成) / 000b, Type=01010b" : `Fmt=${is64 ? "011" : "010"}b, Type=00000b`}）`,
      note: kind === "mrd" ? "MRd 的 Fmt/Type 不含数据标志，Length 只声明想读的字节数" : kind === "cpld" ? "Completion with Data 固定 3DW 头（0x4A），按 ID 路由" : "Memory Write Posted 编码（0x40 = 3DW，0x60 = 4DW）",
    },
    {
      label: "Length[9:0]（DW 数）",
      value: `${lengthDw} DW（${lengthDw * 4}B 槽位）`,
      note: kind === "mrd" ? "声明期望读取的长度（示例请求字节数 " + readReqBytes + " B）；MRd 包里并没有这些 payload！10b 值 0 表示 1024 DW=4096B" : "Length 以 4 字节 DWORD 为单位；尾字节有效位由 First/Last DW Byte Enable 指定",
    },
  ];

  if (kind === "cpld" || kind === "cpl") {
    fields.push(
      { label: "Completer ID（bytes 2..3）", value: "BDF（示例 0000:17:00.0 的 Completer BDF）", note: "提供数据的设备 Function 的 BDF" },
      { label: "Status / Byte Count[11:0]", value: kind === "cpl" ? "Status=UR/CA 等错误状态（终止本次读）" : "Status=SC（Successful Completion）；ByteCount=该请求剩余总字节数", note: "Byte Count 不是本包 payload 字节数，而是本请求尚未完成的剩余字节数！" },
      { label: "Requester ID（bytes 6..7）", value: "原请求方 BDF（Cpl 按此 ID 路由回请求方）", note: "Cpl/CplD 按 Requester ID 做 ID 路由，不是按内存地址路由" },
      { label: "Tag + Lower Address[6:0]", value: `Tag=0x2A；LowerAddr=${hex(payload % 128, 2)}`, note: "请求方用 Requester ID + Tag 匹配在途 NP 请求（Transaction ID）；默认 32 个 Tag，Extended Tag 开启后 256 个" },
    );
  } else {
    fields.push(
      { label: kind === "doorbell" ? "Requester ID / Tag（MMIO 发起者）" : "Requester ID / Tag", value: "Requester BDF（示例 0000:17:00.0）+ Tag 0x2A", note: kind === "mwr" || kind === "doorbell" ? "Posted 写不返回 Cpl，Tag 不用于写完成匹配；CPU 写 MMIO doorbell 时 Requester 为 CPU/RC" : "Tag 用于匹配随后的 CplD/Cpl" },
      { label: `${is64 ? "64-bit 地址（4DW 头）" : "32-bit 地址（3DW 头）"}`, value: addrStr, note: headerBytes === 12 ? "规范规定地址 < 4GB 必须使用 32-bit（3DW）格式；PCIe Memory 请求不得跨 4KB 页边界" : "高 32 位地址放在第 3 DW（4DW 头 = 16B）；BAR1 显存窗口常位于高地址" },
    );
  }
  fields.push({ label: "信用消耗类型", value: creditText, note: "每个 VC 独立维护六类信用池；本 TLP 只有 H 与 D 信用都足够才发得出去" });

  const segments: HeaderSegment[] = [];
  const gen = ext.pcieGen ?? 4;
  const isFlit = gen >= 6;

  if (!isFlit) {
    const payloadDw = Math.ceil(payload / 4);
    const stpLengthDw = 1 + headerBytes / 4 + payloadDw + 1; // STP(1DW) + Header + Payload DW + LCRC(1DW)
    segments.push(seg("STP Token（4B，含 Seq 与 Length）", 4, "PCIe", C.stp, [
      { label: "STP 标识 + TLP Length[10:0]", value: `1111b；Length = ${stpLengthDw} DW`, note: "Length 包含：1DW STP Token 自身 + TLP 头 + 载荷 DW + 1DW LCRC（不含 ECRC 时示例）" },
      { label: "Sequence Number（12-bit）", value: "Seq[11:0] 直接嵌在 STP Token 内", note: "12-bit Seq 在计算 LCRC 前补 4 个 0，但线上不再单独发送 2B Seq 字段！" },
      { label: "FCRC[3:0] + Parity", value: "Token 头校验与奇偶位", note: "好 TLP 后面没有 END 符号；Gen1/2 的 STP+Seq(2B)+... +END 布局不要套到 Gen3–5" },
    ]));
  }

  segments.push(seg(`TLP Base Header（${headerBytes / 4} DW = ${headerBytes}B）`, headerBytes, "PCIe", C.pcie, fields, kind === "doorbell"));

  if (payload > 0) {
    segments.push(seg(kind === "doorbell" ? "Doorbell MMIO 数据（Posted MWr Payload）" : "TLP Data Payload", payload, "Payload", C.payload, [
      { label: "Payload 字节数", value: `${payload} B`, note: kind === "doorbell" ? "Doorbell 写在 PCIe 上就是一次普通 Posted Memory Write（常见仅 4B 数据，效率低但延迟敏感）" : kind === "cpld" ? "承载读请求返回的数据；受路径 MPS 与 RCB（RC 常 64B、EP 128B）约束切片" : "写数据内容；4KB 边界与 MPS 共同限制单包最大 payload" },
      { label: "Byte Enable", value: payload % 4 === 0 ? "首/尾 DW Byte Enable 全有效（FBE/BE 按位）" : `尾部有效字节数 ${payload % 4}（由 Last DW BE 掩码标明）`, note: "线上数据槽位按整 DWORD 分配；本视图 payloadBytes 统计有效用户/数据字节数" },
    ]));
  }

  if (!isFlit) {
    segments.push(seg("LCRC（4B）", 4, "Integrity", C.fcs, [
      { label: "Link CRC（32-bit）", value: "CRC-32（覆盖 TLP 头与数据及补 0 的 Seq 等规范范围）", note: "逐跳（hop-by-hop）完整性校验：过 Switch 后入口剥离并校验，出口重新分配 Seq、重算 LCRC；可选 ECRC 才是端到端摘要" },
    ]));
  } else {
    const overhead = Math.max(1, Math.round((headerBytes + payload) * 20 / 236));
    segments.push(seg("FLIT 共享开销摊销（教学估计）", overhead, "L1", C.stp, [
      { label: "摊销依据", value: `按 256B FLIT 中 20B 非 TLP 开销 / 236B TLP 区比例折算（本段示意 ${overhead}B）`, note: "256B FLIT = 236B TLP 区 + 6B DLP + 8B CRC + 6B FEC；实际一个 TLP 可跨多个 FLIT、一个 FLIT 也可装多个 TLP，此处仅作单包等效展示" },
    ]));
  }

  const title = kind === "mrd" ? "PCIe Memory Read TLP（MRd）" : kind === "cpld" ? "PCIe Completion with Data（CplD）" : kind === "cpl" ? "PCIe Completion（Cpl，无数据）" : kind === "doorbell" ? "PCIe Doorbell MMIO 写（Posted MWr）" : "PCIe Memory Write TLP（MWr）";
  const subtitle = isFlit
    ? `PCIe ${gen}.0 FLIT 模式示意：无逐 TLP STP/LCRC，TLP 重格式化进 236B TLP 区`
    : `Gen4/5 数据块口径：STP(4B) + TLP(${headerBytes}+${payload}B) + LCRC(4B)${payload === 0 && kind !== "mrd" ? "" : ""}`;

  const npNote = kind === "mrd"
    ? "MRd 是 Non-Posted 请求：请求 TLP 自身 payload = 0 字节（MPS 不限制 MRd，MRRS 才限制单 MRd 长度），Completer 随后用 1 个或多个 CplD 按 ID 路由返回数据。"
    : kind === "cpld" || kind === "cpl"
      ? "Completion 是 Non-Posted 请求的响应：固定 12B（3DW）头，按原始 Requester ID 路由；请求方收齐全部 Cpl（Byte Count 归零）才算事务层完成。"
      : "MWr 是 Posted 请求：数据单向发往目的 BAR/内存地址，最终 Completer 不返回事务层 Cpl；要确认写入到达/可见，需靠后续 NP/Cpl 排序推进或上层 fence/doorbell/CUDA 同步。";

  const perfNote = kind === "mrd"
    ? "读比写慢的根源之一：MRd 包本身 100% 是协议开销，还要靠足够 outstanding Tag/在途字节按 Little's Law（吞吐 ≤ 在途字节/RTT）掩盖 RTT，且返回 CplD 常被 RCB=64B 切碎。"
    : kind === "cpld"
      ? `本包载荷效率 ${(payload > 0 ? ((payload / (headerBytes + payload + (isFlit ? 0 : 8))) * 100).toFixed(2) : "0.00")}%（未计反向 MRd、SKP、DLLP 与 128b/130b 编码）：RCB=64 时效率约 76.19%，明显低于大 MWr。`
      : "Posted MWr 反向链路只需跑轻量的 ACK/UpdateFC DLLP（不占正向数据带宽）；但 Posted 并不意味着写完立刻全局可见，信用回收与逐跳 ACK 也不代表完成。";

  return finish(title, subtitle, segments, [
    npNote,
    `信用类型：${creditText}。1 Data Credit = 16B（4 DW）且不同 TLP 不拼尾段信用；MRd 仅耗 1 NPH。UpdateFC 返还信用只代表下一跳接收缓冲可用，不代表写完成。`,
    isFlit
      ? "Gen6/7 强制 FLIT Mode：64 GT/s（Gen6）/128 GT/s（Gen7）PAM4 下取消 2-bit Sync Header、逐包 STP Token 与逐包 LCRC；每个 256B FLIT 自带 DLP、CRC 与 FEC，重传以 FLIT 为粒度。PAM4 的 64 GT/s 已是每 lane 64 Gb/s，不要再乘 2。"
      : "Gen3–5 线上数据块为 STP(4B) + TLP(H+P) + LCRC(4B)，非载荷固定开销 8B（3DW 无 ECRC 总开销 20B）；物理串行速率还需再乘 128b/130b 编码效率（Gen4 x16 编码后 31.51 GB/s、Gen5 x16 63.02 GB/s）。",
    "Gen6/7 FLIT 模式提示：若链路训练进入 Flit Mode（64 GT/s 强制），256B FLIT 中 236B 为 TLP 区、6B DLP（含固定 ACK/NAK 槽与信用）、8B CRC、6B FEC，TLP 可跨 FLIT 或多个 TLP 共占一个 FLIT；只要 LinkUp 保持，降速也不退回非 Flit 模式。",
    perfNote + (kind === "doorbell" ? " Doorbell MMIO 写进 NIC 用户态 UAR 页，用于 kernel bypass 通知 HCA 读取已发布的 WQE。" : " 切片同时受 MPS、MRRS（读请求）、RCB（完成边界）和 4KB 页边界约束；ACS ReqRedir 或 IOMMU translated 会把流量推向更慢路径。"),
  ]);
}

/* ============================= PFC / FCP ============================= */

function buildPfc(input: PacketHeaderInput): HeaderExplanation {
  const priority = Math.min(7, Math.max(0, Math.floor(input.priority ?? 3)));
  const vector = 1 << priority;
  const quanta = extPfcQuanta(input) ?? 255;
  const activeQuanta = Math.min(65535, Math.max(0, Math.floor(quanta)));
  const { dmac, smac } = { dmac: "01:80:C2:00:00:01", smac: macPair(input).smac };
  const segments = [
    seg("Ethernet MAC Header（14B）", 14, "L2", C.eth, [
      { label: "Destination MAC（bytes 0..5）", value: dmac, note: "IEEE 保留 MAC Control 地址：任何 Bridge 都不得转发该帧！PFC 只在相邻链路的两个端口间生效" },
      { label: "Source MAC（bytes 6..11）", value: smac, note: `发起暂停端口（向 ${input.dstLabel} 发送暂停）的源 MAC；实际帧由链路本端发出，SMAC 为本端口 MAC` },
      { label: "EtherType（bytes 12..13）", value: "0x8808", note: "MAC Control EtherType；本帧没有 IP 头、没有 UDP 头、通常也不带业务 VLAN Tag" },
    ]),
    seg("PFC MAC Control 载荷区（Opcode + Vector + time[0..7]，20B）", 20, "L2", C.bth, [
      { label: "Opcode（bytes 14..15）", value: "0x0101", note: "PFC 操作码；对比传统 802.3x 全链路 PAUSE 的 opcode 是 0x0001" },
      { label: "priority_enable_vector（bytes 16..17）", value: `${hex(vector, 4)}（低 8 位 e[${priority}]=1，高 8 位保留为 0）`, note: "低 8 位 bit e[0](LSB)..e[7] 对应 priority 0..7；bit=1 表示对应 time[n] 非零值生效" },
      { label: `time[${priority}]（2B 大端）`, value: `0x${activeQuanta.toString(16).toUpperCase().padStart(4, "0")}（${activeQuanta} pause_quanta）`, note: "time>0 暂停该优先级；time=0 立即恢复（Resume / 相当于 XON）" },
      { label: "time[0..7] 其余 7 项（共 14B）", value: "0x0000（本示例其余项为 0）", note: "固定 8 个 uint16 共 16B 总是全部在线发送，不会因为 enable 位为 0 而省略字段" },
    ], true),
    seg("Pad（补零至最小 MAC 数据长度 60B）", 26, "L2", C.stp, [
      { label: "Pad[0..25]", value: "全 0x00（26B）", note: "18B PFC 头+向量+时间表 + 16B MAC 头 = 34B，补 26B 凑满不含 FCS 的 60B 最小以太网帧长" },
    ]),
    seg("FCS（4B）", 4, "Integrity", C.fcs, [
      { label: "Frame Check Sequence", value: "CRC-32（4B）", note: "含 FCS 总长 64B；不含 8B 前导码/SFD 与 12B IFG（计入物理开销则 84B 线时间）" },
    ]),
  ];
  return finish("PFC PAUSE 帧（IEEE 802.1Qbb / 802.3bd）", `L2 MAC Control 帧：DMAC 01:80:C2:00:00:01，EtherType 0x8808，Opcode 0x0101，暂停 priority ${priority}`, segments, [
    "quanta 单位是 512 bit（比特）不是 512 字节！1 quanta = 512 / R_bit：400 Gb/s 下为 1.28 ns、100G 下 5.12 ns、10G 下 51.2 ns；最大 65535 quanta 在 400G 下约 83.88 µs。收到 time[n]=0 立即恢复该优先级。",
    "PFC 只暂停对应 priority（本帧 e[" + priority + "]=1）：上游在当前正在串行化的帧发完后不再从该 priority 调度新帧，其它优先级（如 priority 6 的 CNP）仍可通行。同端口启用 PFC 后不再使用传统 802.3x 全局 Link Pause。",
    "触发与恢复看的是接收端入口队列/入缓冲优先级组（ingress PG）的 XOFF 与 XON，而不是出口队列（出口队列深度用于 ECN 标记）。从发 PAUSE 到上游真正停发存在往返延迟，必须在 XOFF 之下预留 Headroom 吸收在途包，否则仍会溢出丢包。",
    "效率 0% 是因为它是纯 L2 控制帧，但其价值是逐跳防溢出：PFC 帧本身不跨桥转发，拥塞扩散靠“上游被 Pause 后本地缓冲堆积、再向上游发出新的 PAUSE”逐跳接力。它按端口+优先级一刀切，不区分流，因此会导致 HoL 阻塞、拥塞扩散和 victim flow 误伤。",
  ]);
}

function buildFcp(input: PacketHeaderInput): HeaderExplanation {
  const vl = Math.min(14, Math.max(0, input.vl ?? 0));
  const segments = [
    seg("FCP 首 16-bit：OP + FCTBS", 2, "L2", C.pcie, [
      { label: "OP（Operand，4 bit）", value: "0x0（正常流控包；0x1 = 流控初始化包，仅 LinkInitialize 状态发送）", note: "链路初始化完成进入 LinkArm/LinkActive 后使用 OP=0" },
      { label: "FCTBS（12 bit）", value: "累计发送总块数（示例 0x040 = 64 blocks）", note: "Flow Control Total Blocks Sent：发送方把本端累计已发块数捎带给对端，供接收方校准 ABR，抗瞬时错误后账目漂移" },
    ]),
    seg("FCP 次 16-bit：VL + FCCL", 2, "L2", C.bth, [
      { label: "VL（4 bit）", value: `${vl}（本信用通告作用的 Virtual Lane）`, note: "按 VL 独立核算信用与接收缓冲；VL15 管理通道不受普通 VL 链路信用流控限制" },
      { label: "FCCL（12 bit）", value: "FCCL = ABR + Available Buffer Space（示例 0x080 = 128 blocks）", note: "Flow Control Credit Limit 是绝对信用上限；12-bit 字段按模 4096 表示，单次最大有效窗口为 2048 credits（128 KB）" },
    ], true),
    seg("LPCRC（2B）", 2, "Integrity", C.fcs, [
      { label: "LPCRC（16-bit Link Packet CRC）", value: "覆盖 FCP 前 4 字节（OP/FCTBS/VL/FCCL）", note: "链路本地包 CRC；FCP 没有普通数据包的 LRH/BTH/ICRC" },
    ]),
  ];
  return finish("InfiniBand Flow Control Packet（FCP 链路信用包）", "IB 链路本地控制包：4B 信用域（OP4 + FCTBS12 + VL4 + FCCL12）+ 2B LPCRC = 6B 逻辑包体", segments, [
    "FCP 是点对点相邻链路端口之间的链路层控制包：不进入子网路由、不被 IB 交换机转发到其他端口，也没有 LRH、BTH 或 ICRC。此处 totalWireBytes=6B 为逻辑链路包体字节；线上物理开销随编码代次（8b/10b、64b/66b 或更高速 PAM4/FLIT 编码及起止定界）而异，需另算物理开销。",
    "绝对信用规则：接收方计算 FCCL = ABR + Available Buffer Space；发送方维护 FCTBS，仅当 FCTBS + 待发包块数 ≤ 最近收到的 FCCL（模 4096 语义与 2048 窗口）时才准发包。单位 block = 64 字节（对比 PCIe Data Credit 是 16B，二者千万别混）。",
    "为什么不怕丢一张 FCP：FCCL 是绝对累计上限而非增量 token，丢一张只代表旧上限晚到；下一张 FCP 携带最新绝对上限并捎带 FCTBS 对账 ABR，天然从短暂丢失中恢复。若自研仿真把它简化成可丢失 token，必须让 FCP 不可丢或周期重发绝对剩余额度。",
    "更新频率与隔离：规范建议每 VL 每累计约 64KB（或更早）发送信用更新；某 VL 信用耗尽只停该 VL 发包，其它仍有信用的 VL 可继续走，减少跨 VL 队头阻塞。",
    "与以太网 PFC 的本质区别：IB 信用流控是“发包前先持有接收方发放的缓冲许可”（预防式流控），PFC 是“先发给对方，等对方入口队列到 XOFF 再事后发 PAUSE 叫停”（事后反压，需 Headroom）。但信用制只防单跳溢出，不消除多对一下游热点造成的全网排队——那还需要 CCA（FECN→BECN→CCTI）等拥塞控制。",
  ]);
}

/* ============================= 传输层公共构造（BTH / 扩展头） ============================= */

interface TransportBuild {
  segments: HeaderSegment[];
  opcodeValue: number;
  opcodeLabel: string;
  qpType: QpType;
  part: "ONLY" | "FIRST" | "MIDDLE" | "LAST";
  specificNote: string;
  payloadLen: number;
  pad: number;
}

function syndromeInfo(input: PacketHeaderInput, rawNorm: string): { text: string; isNak: boolean } {
  if (input.syndrome) {
    const isNak = !input.syndrome.includes("0x00") || input.syndrome.toUpperCase().includes("NAK");
    return { text: input.syndrome, isNak };
  }
  if (rawNorm === "BECN") return { text: "0x00（ACK，BTH 中 B/BECN=1 捎带拥塞回传）", isNak: false };
  if (rawNorm === "NAK") return { text: "0x60（NAK，PSN Sequence Error；RNR 时 syndrome 为 0x20–0x3F）", isNak: true };
  return { text: "0x00（ACK，确认 PSN 见 BTH.apsn）", isNak: false };
}

function buildTransport(input: PacketHeaderInput, options: { isIb: boolean }): TransportBuild {
  const ext = input as ExtraHeaderContext;
  const rawNorm0 = normalizeOpcode(input.opcode);
  const rawUpper = input.opcode.toUpperCase();
  const qpType: QpType = ext.qpType ?? (rawUpper.startsWith("UD_") ? "UD" : rawUpper.startsWith("UC_") ? "UC" : "RC");
  const isUd = qpType === "UD";
  const base = qpType === "UC" ? 0x20 : isUd ? 0x60 : 0x00;

  const part: "ONLY" | "FIRST" | "MIDDLE" | "LAST" =
    input.segmentPart ??
    (rawUpper.includes("_FIRST") ? "FIRST" : rawUpper.includes("_MIDDLE") ? "MIDDLE" : rawUpper.includes("_LAST") ? "LAST" : "ONLY");

  const forceWriteImm = rawNorm0 === "RDMA_WRITE_IMM";
  const forceSendImm = rawNorm0 === "RDMA_SEND_IMM";
  const wantsImm = Boolean(input.hasImm ?? (input.immData !== undefined || forceWriteImm || forceSendImm || rawNorm0.endsWith("_IMM")));
  const immOnWire = wantsImm && (part === "ONLY" || part === "LAST");

  let kind: "write" | "send" | "readReq" | "readResp" | "atomicFa" | "atomicCas" | "ack" | "atomicAck" = "write";
  if (rawNorm0 === "RDMA_READ") kind = "readReq";
  else if (rawNorm0 === "RDMA_READ_RESP" || rawNorm0 === "RDMA_READ_RESPONSE" || rawNorm0 === "READ_RESP") kind = "readResp";
  else if (rawNorm0 === "ATOMIC_FA") kind = "atomicFa";
  else if (rawNorm0 === "ATOMIC_CAS") kind = "atomicCas";
  else if (rawNorm0 === "ACK" || rawNorm0 === "NAK" || rawNorm0 === "BECN") kind = "ack";
  else if (rawNorm0 === "ATOMIC_ACK") kind = "atomicAck";
  else if (rawNorm0 === "RDMA_SEND" || rawNorm0 === "RDMA_SEND_IMM" || isUd) kind = "send";
  else kind = "write";

  let opcodeValue = 0;
  let opcodeLabel = "";
  const segments: HeaderSegment[] = [];

  const sendOp = (b: number, imm: boolean) => {
    if (part === "ONLY") return b + (imm ? 0x05 : 0x04);
    if (part === "FIRST") return b + 0x00;
    if (part === "MIDDLE") return b + 0x01;
    return b + (imm ? 0x03 : 0x02);
  };
  const writeOp = (b: number, imm: boolean) => {
    if (part === "ONLY") return b + (imm ? 0x0b : 0x0a);
    if (part === "FIRST") return b + 0x06;
    if (part === "MIDDLE") return b + 0x07;
    return b + (imm ? 0x09 : 0x08);
  };

  const udOrderPrefix = isUd && kind === "send";
  let udDethSegment: HeaderSegment | null = null;
  if (udOrderPrefix) {
    opcodeValue = immOnWire ? 0x65 : 0x64;
    opcodeLabel = `UD SEND${immOnWire ? " ONLY WITH IMMEDIATE" : " ONLY"}`;
    udDethSegment = seg("DETH（Datagram Extended Transport Header，8B）", 8, "ExtHeader", C.ext, [
      { label: "Q_Key（bytes 0..3）", value: input.rkey && input.rkey.startsWith("0xQ") ? input.rkey : "Q_Key（示例 0x00000000；管理 QP 按规范 Q_Key）", note: "UD 收端校验 Q_Key 是否匹配目标 UD QP，不匹配丢弃并计 Q_Key 违例（与单边 RETH 的 R_Key 不同）" },
      { label: "Source QPN（bytes 4..7，24b 有效）", value: hex24(input.srcQpn ?? 0x1001), note: "发送方 UD QP 号，使对端知道回复/来源 QP（WC.src_qp 也仅对 UD 有效）" },
    ]);
  } else if (kind === "send") {
    opcodeValue = sendOp(base, immOnWire);
    opcodeLabel = `${qpType} SEND ${part}${immOnWire ? " WITH IMMEDIATE" : ""}`;
  } else if (kind === "write") {
    opcodeValue = writeOp(qpType === "UC" ? 0x20 : 0x00, immOnWire);
    opcodeLabel = `${qpType} RDMA WRITE ${part}${immOnWire ? " WITH IMMEDIATE" : ""}`;
  } else if (kind === "readReq") {
    opcodeValue = 0x0c;
    opcodeLabel = "RC RDMA READ REQUEST";
  } else if (kind === "readResp") {
    const m: Record<string, number> = { FIRST: 0x0d, MIDDLE: 0x0e, LAST: 0x0f, ONLY: 0x10 };
    opcodeValue = m[part];
    opcodeLabel = `RC RDMA READ RESPONSE ${part}`;
  } else if (kind === "atomicFa") {
    opcodeValue = 0x14;
    opcodeLabel = "RC ATOMIC FETCH & ADD";
  } else if (kind === "atomicCas") {
    opcodeValue = 0x13;
    opcodeLabel = "RC ATOMIC COMPARE & SWAP";
  } else if (kind === "atomicAck") {
    opcodeValue = 0x12;
    opcodeLabel = "RC ATOMIC ACKNOWLEDGE";
  } else {
    opcodeValue = 0x11;
    opcodeLabel = kind === "ack" && rawNorm0 === "NAK" ? "RC ACKNOWLEDGE（NAK，由 AETH syndrome 区分）" : "RC ACKNOWLEDGE（ACK / NAK）";
  }

  const carriesPayload = kind === "write" || kind === "send" || kind === "readResp";
  const payloadLen = carriesPayload ? defaultPayload(input, 256) : 0;
  const pad = payloadLen > 0 ? (4 - (payloadLen % 4)) % 4 : 0;

  const isAckFamily = kind === "ack" || kind === "atomicAck";
  const ackReq = !isAckFamily && (part === "ONLY" || part === "LAST" || kind === "readReq" || kind === "atomicFa" || kind === "atomicCas");
  const isNak = kind === "ack" && (rawNorm0 === "NAK" || Boolean(input.syndrome && !input.syndrome.includes("0x00")));
  const byte4 = kind === "ack" && rawNorm0 === "BECN" && options.isIb ? 0x40 : 0x00;
  const ackPsn = isNak ? ((input.psn ?? 0) + 1) % 16777216 : (input.psn ?? 0);

  segments.push(seg(`BTH（Base Transport Header，12B）`, 12, "Transport", C.bth, [
    { label: "OpCode（byte 0）", value: `${hex(opcodeValue, 2)}（${opcodeLabel}）`, note: `传输基值：RC=0x00、UC=0x20、UD=0x60；UD 的 Send Only 是 0x64 / Send Only Imm 是 0x65（不是 0x68）` },
    { label: "SE / M / PadCnt / TVer（byte 1）", value: hex((pad & 3) << 4, 2), note: `SE=0（${(input as ExtraHeaderContext).solicited ? "Solicited 场景可置 1" : "Solicited Event 位"}）、M=0、PadCnt=${pad}（低 2 bit 在 byte1 bits[5:4]，表示 payload 后填充字节数）、TVer=0` },
    { label: "P_Key（bytes 2..3）", value: "0x7FFF（默认分区 P_Key 示例）", note: "P_Key 在 IB 和 RoCE 里都会校验！不匹配端口 P_Key 表项则丢弃并计 P_Key 违例" },
    { label: "F / B / Res6（byte 4）", value: hex(byte4, 2), note: options.isIb ? "bit7=FECN(F)、bit6=BECN(B)，用于原生 IB CCA；普通数据包未标拥塞时为 0" : "RoCEv2 按 IBTA A17 CA17-29 忽略 BTH 的 F/B 位；拥塞管理用 IP ECN + CNP（CNP 抓包常见 byte4=0x40）" },
    { label: "DestQP（bytes 5..7，24-bit）", value: hex24(input.destQpn ?? 0x1001), note: "目的 HCA 上的目标 QP 编号（bytes 5..7）。RoCEv2 若收到 DestQP=QP0 须静默丢弃" },
    { label: "AckReq / Res7（byte 8）与 PSN（bytes 9..11）", value: `${ackReq ? "0x80（AckReq=1）" : "0x00（AckReq=0）"}；PSN=${hex24(isAckFamily ? ackPsn : (input.psn ?? 0))}`, note: isAckFamily ? "ACK 包 byte8..11 字段（apsn）承载被确认包的 PSN（NAK 时指示期望重传的 PSN），与 AETH.MSN 配合" : "24-bit PSN（包序号），初始发送 PSN 在 RTR/RTS 与对端 rq_psn 交叉配对" },
  ], options.isIb ? false : input.ecn === 3 && kind !== "ack"));

  if (udDethSegment) segments.push(udDethSegment);

  const needReth = (kind === "write" && (part === "FIRST" || part === "ONLY")) || kind === "readReq";
  if (needReth) {
    const dmaLen = kind === "readReq" ? readReqLen(input, payloadLen) : Math.max(input.sizeBytes ?? 0, payloadLen);
    segments.push(seg("RETH（RDMA Extended Header，16B）", 16, "ExtHeader", C.ext, [
      { label: "VA（bytes 0..7，64-bit 远端虚拟地址）", value: input.remoteAddr ?? "0x0000003870000000", note: "写入对端的虚拟地址/IOVA（GPUDirect RDMA 时指向对端 GPU BAR1 映射的 HBM 地址）" },
      { label: "R_Key（bytes 8..11，32-bit）", value: input.rkey ?? "0x1A2B3C4D", note: "线上传的是 R_Key（远端访问键），绝不是本地 lkey！本地 lkey 只供本端 HCA 检查本地 SGE，永不上线" },
      { label: "DMA Length（bytes 12..15，32-bit）", value: `${dmaLen} B（${hex(dmaLen, 8)}）`, note: kind === "readReq" ? "RDMA Read 请求本身无 payload，这里声明要读取的字节数" : "本条 RDMA Write 消息的总长度；后续 MIDDLE/LAST 分片不带 RETH，由 responder 上下文自动累加 VA 偏移" },
    ]));
  }

  if (kind === "atomicFa" || kind === "atomicCas") {
    segments.push(seg("ATMEth（Atomic Extended Header，28B）", 28, "ExtHeader", C.ext, [
      { label: "VA（8B）", value: input.remoteAddr ?? "0x0000003870000000", note: "远端原子变量地址，必须按 8 字节（64-bit）自然对齐，否则报对齐/操作错误" },
      { label: "R_Key（4B）", value: input.rkey ?? "0x1A2B3C4D", note: "远端 MR 必须开 REMOTE_ATOMIC（注册时隐含需同时开 LOCAL_WRITE），且 QP access flags 允许 REMOTE_ATOMIC" },
      { label: "Swap / Add（8B，bytes 12..19）", value: ext.atmAddOrSwap ?? (kind === "atomicFa" ? "1（0x0000000000000001，Fetch&Add 加数）" : "1（Cmp&Swap 交换目标值 swap）"), note: "大端 64-bit 操作数" },
      { label: "Compare（8B，bytes 20..27）", value: ext.atmCompare ?? (kind === "atomicCas" ? "0（期望旧值 compare）" : "0x0000000000000000（Fetch&Add 不使用该字段）"), note: "CAS 语义：old = M[VA]; if (old == compare) M[VA] = swap; 无论是否交换都返回 old" },
    ]));
  }

  const needAeth =
    kind === "ack" ||
    kind === "atomicAck" ||
    (kind === "readResp" && (part === "FIRST" || part === "LAST" || part === "ONLY"));
  if (needAeth) {
    const syn = syndromeInfo(input, rawNorm0);
    segments.push(seg("AETH（ACK Extended Header，4B）", 4, "ExtHeader", C.ext, [
      { label: "Syndrome（byte 0，8-bit）", value: syn.text, note: "编码速查：0x00 ACK；0x20–0x3F RNR NAK（低 5 位为 timer 编码）；0x60 PSN Seq Err；0x61 Invalid Req；0x62 Remote Access Err；0x63 Remote Op Err" },
      { label: "MSN（bytes 1..3，24-bit）", value: hex24(input.psn !== undefined ? 1 : 0), note: "Message Sequence Number：标识应答哪一条消息；ACK 确认的具体包序号由 BTH 的 apsn 字段给出" },
    ], syn.isNak));
  }

  if (kind === "atomicAck") {
    segments.push(seg("ATMACK（Atomic ACK 原值返回，8B）", 8, "ExtHeader", C.ext, [
      { label: "Original Value（64-bit 大端原值）", value: ext.atmCompare ?? "0x000000000000002A（修改前内存值 old）", note: "顺序为 BTH → AETH(4B) → ATMACK(8B)：AETH 在前、ATMACK 在后，总头 12+4+8=24B；原值写入发起端本地 result SGE 前 8B" },
    ]));
  }

  const immSegmentBeforePayload = immOnWire && kind !== "readReq" && kind !== "ack" && kind !== "atomicAck" && kind !== "atomicFa" && kind !== "atomicCas";
  if (immSegmentBeforePayload) {
    const immVal = (input.immData ?? 0) >>> 0;
    segments.push(seg("IMMDT（Immediate Data，4B）", 4, "ExtHeader", "#eab308", [
      { label: "Immediate Data（32-bit，网络字节序 BE）", value: `${hex(immVal, 8)}（十进制无符号 ${immVal}）`, note: "写进接收端 WC 的 imm_data 字段（先查 wc_flags & IBV_WC_WITH_IMM，并用 ntohl/be32toh 转换），不会写入接收 MR 数据区" },
    ], true));
  }

  if (payloadLen > 0) {
    segments.push(seg("Payload（RDMA 用户载荷）", payloadLen, "Payload", C.payload, [
      { label: "本包有效载荷", value: `${payloadLen} B（BTH 后线上偏移起算）`, note: part === "ONLY" ? "单包消息/分片 ONLY：本条消息完整装在 1 个包内" : `分片 ${part}：由 HCA 按 Path MTU 自动分段/重组（Path MTU 枚举 256/512/1024/2048/4096B）` },
      { label: "接收落点权限要求", value: kind === "write" ? "远端 MR：REMOTE_WRITE（且隐含 LOCAL_WRITE）+ 对端 QP ACCESS_REMOTE_WRITE" : "接收端投递的 Recv SGE：必须开 LOCAL_WRITE（本端 HCA 要把数据写进去）", note: "Inline（IBV_SEND_INLINE）只改变发送端 WQE 打包方式（免 PCIe DMA gather、不查源 lkey），线上仍是普通 Payload，不生成 IMMDT" },
    ]));
  }

  if (pad > 0) {
    segments.push(seg(`Pad（填充 ${pad}B 对齐到 4B）`, pad, "ExtHeader", C.stp, [
      { label: "填充字节数", value: `${pad} B（同步写入 BTH.PadCnt = ${pad}）`, note: "使 ICRC 落在 4 字节对齐边界；Pad 不计入 Payload 字节数" },
    ]));
  }

  let specificNote = "";
  if (kind === "write") {
    if (part === "LAST" && immOnWire) {
      specificNote = `本分片是 WRITE LAST WITH IMMEDIATE（OpCode ${hex(opcodeValue, 2)}，RC=0x09 / UC=0x29）：线序只有 BTH + IMMDT(4B) + Payload，没有 RETH！LAST 的 VA 偏移由接收端 responder 上下文累加，IMMDT 放在 BTH 之后、Payload 之前。`;
    } else if (immOnWire) {
      specificNote = `Write with Immediate（OpCode ${hex(opcodeValue, 2)}）顺序为 BTH → RETH(16B，仅 ONLY/FIRST) → IMMDT(4B) → Payload：RETH 在 IMMDT 前！它会消耗对端 1 个 RQ/SRQ WQE 并给对端产生 IBV_WC_RECV_RDMA_WITH_IMM（对端 RQ 空触发 RNR NAK），发起端收到 ACK 后只有自己的 SQ CQE。`;
    } else {
      specificNote = `纯 RDMA Write（本分片 OpCode ${hex(opcodeValue, 2)}）${needReth ? "带 16B RETH（VA+R_Key+DMALen）" : "不带 RETH（由 responder 上下文累加地址偏移）"}：它不消耗对端 RQ WQE、对端应用收不到 CQE 通知，发起端也只有（signaled 时的）SQ CQE。多包写入顺序与内存可见性不靠“盯 buffer 变化”，需协议同步/flag 或改用 Write with Imm。`;
    }
  } else if (kind === "send") {
    specificNote = isUd
      ? `UD Send（OpCode ${hex(opcodeValue, 2)}）头部为 BTH → DETH(8B) → ${immOnWire ? "IMMDT(4B) → " : ""}Payload：UD 仅支持 Send/Send-Imm、单包消息不跨 MTU 分段、不可靠不重传；接收端 SGE 前 40 字节被保留给 GRH（数据从偏移 40B 起，WC 带 IBV_WC_GRH），支持向 SA join 后 attach 组播。`
      : `${qpType} Send（OpCode ${hex(opcodeValue, 2)}）是双边操作：消耗对端 RQ/SRQ 一个接收 WQE 并产生 RQ CQE（IBV_WC_RECV，带 Imm 时另有 WC_WITH_IMM），对端 RQ 空触发 RNR NAK。UC 不支持 RDMA Read/Atomic，且不保证可靠重传；RC 才支持全部操作。`;
  } else if (kind === "readReq") {
    specificNote = "RDMA Read Request（OpCode 0x0C）自身 Payload=0、效率显示 0%，所有信息在 RETH（要读的长度写在 RETH.DMA Length）；对端回 Read Response（FIRST/LAST/ONLY 带 AETH，MIDDLE 不带），发起端把数据写进本地 SGE（必须开 LOCAL_WRITE）后产生 SQ CQE（IBV_WC_RDMA_READ）。不要把它和本机 PCIe 层的 MRd/CplD 混为一谈。";
  } else if (kind === "atomicFa" || kind === "atomicCas") {
    specificNote = "Atomic（RC 专属）固定操作 8B/64-bit 且地址 8B 对齐：操作数装在 ATMEth(28B) 扩展头里而非 Payload 段，因此按 Payload=0 计算的载荷效率为 0。原子性只对同一 RDMA 硬件路径内访问互斥，不与 CPU 普通 store 互斥；返回的旧值通过 Atomic ACK 送回本地 8B result SGE（部分 HCA 默认大端返回，注意字节序）。";
  } else {
    specificNote = `纯 ACK/NAK 控制包（BTH OpCode 0x11 + AETH 4B，Payload=0）：0% 载荷效率不代表无用——它承载 RC 的确认与重传控制。RNR NAK（0x20 起）与 PSN Seq Err（0x60）属 Class B 可重试 NAK，而 Remote Access Err（0x62）属 Class C 错误 NAK，会直接触发错误 CQE 并使 QP 进 ERR。`;
  }

  return { segments, opcodeValue, opcodeLabel, qpType, part, specificNote, payloadLen, pad };
}

function readReqLen(input: PacketHeaderInput, payloadLen: number): number {
  return Math.max(1, Math.floor(input.sizeBytes ?? payloadLen ?? 256));
}

/* ============================= InfiniBand（含 SMP 与 FCP） ============================= */

function makeGrhSegment(input: PacketHeaderInput, payloadAfterGrhBytes: number): HeaderSegment {
  const ext = input as ExtraHeaderContext;
  const hop = ext.hopLimit ?? 64;
  const srcGid = isIpv6Address(input.srcIp) ? input.srcIp! : "fe80::205:5dff:fe00:1001（示例 SGID）";
  const dstGid = isIpv6Address(input.dstIp) ? input.dstIp! : "fe80::205:5dff:fe00:2002（示例 DGID）";
  return seg("GRH（Global Route Header，40B）", 40, "L3", C.l3, [
    { label: "IPVer / TClass / FlowLabel", value: "IPVer=6；TClass=流量类别（可选）；FlowLabel=流标签", note: "采用 IPv6 基本头布局但承载 IBA 传输头（不是普通 IPv6 TCP/UDP 包）" },
    { label: "Payload Length（2B）", value: `${payloadAfterGrhBytes} B`, note: "GRH 之后到 ICRC 末尾的字节数（含 BTH/扩展头/Payload/Pad/ICRC）" },
    { label: "Next Header / Hop Limit", value: `NextHeader=IBA 传输层标识；HopLimit=${hop}`, note: "IB Router 跨子网转发时按 DGID 查路由、Hop Limit 递减，并剥旧 LRH、建新 LRH" },
    { label: "SGID（bytes 8..23，128b）", value: srcGid, note: "源全局标识（由 64-bit 子网前缀 + Interface ID 构成，与 LID 相互独立，LID 重分不改变 GID）" },
    { label: "DGID（bytes 24..39，128b）", value: dstGid, note: "目的全局标识：跨子网路由与 SA PathRecord 查询依据（多播时放 MGID）" },
  ]);
}

function makeIcrcVcrc(icrcNoteExtra = ""): HeaderSegment[] {
  return [
    seg("ICRC（Invariant CRC，4B）", 4, "Integrity", C.icrc, [
      { label: "32-bit Invariant CRC", value: "端到端 CRC（仅覆盖跨跳不变字段，可变字段按规范置全 1 计算）", note: "穿过交换机和 IB Router 保持不变，防止中间改写后经逐跳 CRC 重算被“洗白”" + icrcNoteExtra },
    ]),
    seg("VCRC（Variant CRC，2B）", 2, "Integrity", C.fcs, [
      { label: "16-bit Variant CRC", value: "链路层 CRC（覆盖含逐跳可变字段的整个链路包）", note: "每一跳 IB 交换机/路由器都重新计算并替换 VCRC，抓单跳链路误码" },
    ]),
  ];
}

function makeLrh(input: PacketHeaderInput, vl: number, useGrh: boolean, preVcrcBytes: number): HeaderSegment {
  const sl = Math.min(15, Math.max(0, (input as ExtraHeaderContext).sl ?? 0));
  return seg("LRH（Local Route Header，8B）", 8, "L2", C.eth, [
    { label: "VL（4b）/ LVer（4b）", value: `${hex(vl, 1)} / 0x0`, note: vl === 15 ? "VL15 为管理通道专用，最高优先级且不受普通数据 VL 的链路信用流控限制" : `当前链路所在数据 VL=${vl}（由出端口 SL2VL 表映射，可逐跳改变）` },
    { label: "SL（4b）/ Res / LNH（2b）", value: `SL=${sl}，LNH=${useGrh ? "0x3（IBA_GLOBAL，后接 GRH）" : "0x2（IBA_LOCAL，后接 BTH）"}`, note: "SL 在整个子网路径中保持不变（端到端 QoS 意图）；LNH 编码：2=IBA_LOCAL、3=IBA_GLOBAL、1=IP（ib_pack.h）" },
    { label: "DLID（bytes 2..3）", value: hex(input.dlid ?? 0x1002, 4), note: "子网内 16-bit 目的 LID（由 SM 分配）；普通 IB 交换机按 DLID 查 LFT（Linear Forwarding Table）转发，不改写 LID" },
    { label: "PktLen（11-bit，单位 4B 字）", value: `${preVcrcBytes / 4} DW（= ${preVcrcBytes} 字节）`, note: "精确规范定义：PktLen 以 4-byte word 为单位，范围从 LRH 第 1 字节到 VCRC 前最后一字节（含 LRH 与 ICRC，不含 2B VCRC）！" },
    { label: "SLID（bytes 6..7）", value: hex(input.slid ?? 0x1001, 4), note: "本子网源端口 LID；RoCE 没有 LID（lid=0），不要混用" },
  ]);
}

function buildIbPacket(input: PacketHeaderInput): HeaderExplanation {
  const ext = input as ExtraHeaderContext;
  const t = buildTransport(input, { isIb: true });
  const isUd = t.qpType === "UD";
  const useGrh = Boolean(ext.useGrh || ext.isGlobal || isIpv6Address(input.dstIp) || isUd);

  const bodyBytes = sumBytes(t.segments);
  const grhBytes = useGrh ? 40 : 0;
  const preVcrcBytes = 8 + grhBytes + bodyBytes + 4;
  const segments: HeaderSegment[] = [
    makeLrh(input, input.vl ?? 0, useGrh, preVcrcBytes),
  ];
  if (useGrh) segments.push(makeGrhSegment(input, bodyBytes + 4));
  segments.push(...t.segments, ...makeIcrcVcrc());

  return finish(
    `InfiniBand 原生报文 — ${t.opcodeLabel}`,
    `${t.qpType} · ${useGrh ? "LRH(8B) + GRH(40B)" : "LRH(8B，无 GRH)"} + BTH(12B) + 扩展头 + Payload(${t.payloadLen}B) + ICRC(4B) + VCRC(2B)`,
    segments,
    [
      "子网内转发看 LRH.DLID 查 SM 下发的 LFT（静态规划转发表，不是以太网 MAC 自学习/洪泛），普通 IB Switch 不改写 DLID；SL 子网内不变，VL 经各出端口 SL2VL 映射逐跳可变（最少支持 VL0+VL15）。跨子网才由 IB Router 剥旧 LRH、按 GRH.DGID 路由并建新 LRH。",
      "双 CRC 分工：VCRC(16b) 含逐跳可变字段、每台交换机重算，抓单跳误码；ICRC(32b) 只保护端到端不变字段、跨跳不变。PktLen 单位是 4B 字且不含末尾 2B VCRC（本包 PktLen=" + (preVcrcBytes / 4) + " DW）。逻辑包总长 " + (preVcrcBytes + 2) + "B，不含物理层起止定界与线路编码/FEC 开销。",
      t.specificNote,
      isUd
        ? "UD 专用规则：DETH(8B) 在 BTH 后、IMMDT 前并携带 Q_Key；UD 消息必须单包不超 Path MTU，且只有 UD 支持组播（先向 SA 发 join 配好组播树再 ibv_attach_mcast）。接收缓冲前 40B 留给 GRH（UD 本视图默认带 GRH），用户数据从偏移 40B 写起。"
        : "流控与拥塞要分清：普通数据 VL 按 64B block 的绝对信用（FCCL/FCTBS + 反向 FCP）逐跳防溢出；拥塞控制可选 CCA（BTH.FECN→回程 BECN→源端 CCT/CCTI 增大包间 IPD，CCTI=0 恢复线速），但标准 OpenSM 的 --congestion-control 默认关闭且标 EXPERIMENTAL。",
    ],
  );
}

function buildSmpMad(input: PacketHeaderInput): HeaderExplanation {
  // struct ib_smp 精确布局（Linux ib_smi.h，packed）：
  // 24B 公共 MAD 头 + M_Key(8) + dr_slid(2) + dr_dlid(2) + reserved(28) [小计前 64B]
  // + data[64] + initial_path[64] + return_path[64] = 256B 固定 MAD 长度。
  const madDataAfterLrhBthDeth = 256;
  const preVcrcBytes = 8 + 12 + 8 + madDataAfterLrhBthDeth + 4; // 288B，PktLen = 72 DW
  const segments: HeaderSegment[] = [
    makeLrh({ ...input, vl: 15 }, 15, false, preVcrcBytes),
    seg("BTH（12B，UD QP0 管理发送）", 12, "Transport", C.bth, [
      { label: "OpCode（byte 0）", value: "0x64（UD SEND ONLY）", note: "SMP 采用 UD 传输语义发送子网管理报文（不是 RC 可靠连接）" },
      { label: "P_Key（bytes 2..3）", value: "0x7FFF", note: "管理分区默认 P_Key（OpenSM 默认分区 P_Key = 0x7fff）" },
      { label: "DestQP（bytes 5..7）", value: "0x000000（QP0）", note: "QP0 专属子网管理（SMI/SMA）；QP1 才是 GSI/SA 查询通道。QP0/VL15 不受普通数据 VL 信用限制" },
      { label: "PSN（bytes 9..11）", value: hex24(input.psn ?? 0), note: "UD 序号；SMP 可靠响应靠 MAD 头 TransactionID（TID）匹配请求与应答，而不是 RC ACK 状态机" },
    ]),
    seg("DETH（8B）", 8, "ExtHeader", C.ext, [
      { label: "Q_Key（4B）", value: "SMI 管理 Q_Key（按规范管理键校验）", note: "SMP 真正授权改配置还靠 MAD 内部的 M_Key（Management Key）与端口权限，不只是 Q_Key" },
      { label: "Source QPN（4B，低 24b）", value: "0x000000（QP0）", note: "SMP 收发双方都是 QP0（SM 侧 SMI 与设备侧 SMA）" },
    ]),
    seg("MAD 公共头（24B）", 24, "Mgmt", C.mgmt, [
      { label: "BaseVersion / MgmtClass", value: "BaseVersion=1；MgmtClass=0x01（LID-Routed SMP）或 0x81（Directed Route SMP）", note: "Directed Route 用于拓扑初始发现（沿指定端口路径走，不依赖已分配 LID/LFT）；LID-routed 用于已分配 LID 后的管理" },
      { label: "ClassVersion / Method", value: "ClassVersion=1；Method=0x01 GET / 0x02 SET（响应 GET_RESP=0x81、SET 响应）", note: "方法码与通用 MAD 一致：GET 0x01、SET 0x02、GET_RESP 0x81、TRAP 0x05 等" },
      { label: "Status（含方向位）/ HopPtr / HopCnt（bytes 4..7）", value: "Status 2B（响应方向位置位 IB_SMP_DIRECTION=0x8000）；HopPtr 1B；HopCnt 1B", note: "这 4 个字节在 struct ib_smp 中依次是 status/hop_ptr/hop_cnt（对应通用 MAD 的 status/class_specific 位置）" },
      { label: "TransactionID（TID，8B）", value: "0x0000000000000001（示例事务号）", note: "SMA 回复时原样带回 TID，SM 据此匹配未完成的 SMP 事务（默认事务超时 200ms、重试 3 次）" },
      { label: "AttributeID（2B）", value: "示例 0x0019 = LinearForwardTable（LFT）；其它：0x0010 NodeDesc、0x0011 NodeInfo、0x0015 PortInfo、0x0012 SwitchInfo", note: "告诉 SMA 要读写哪类管理属性" },
      { label: "Reserved / AttributeModifier（6B）", value: "Resv=0x0000；AttrMod 4B（表偏移/端口索引等，如 LFT 块偏移或 P_Key 索引）", note: "AttrMod 指示访问表属性的哪一块或哪个元素" },
    ]),
    seg("SMP 专用固定字段（40B，凑齐前 64B 管理头区）", 40, "Mgmt", C.mgmt, [
      { label: "M_Key（bytes 24..31，8B）", value: "管理密钥 M_Key（示例全 0 默认未改状态）", note: "M_Key 用于授权对受保护管理属性的修改，防非授权主机伪造 SET SMP 改端口/LID/LFT" },
      { label: "dr_slid / dr_dlid（各 2B）", value: "DR SMP 源/目的 LID（Directed Route 回复路径用；LID-routed 按规范保留）", note: "偏移 32..35（相对 SMP MAD 起点）" },
      { label: "Reserved（28B）", value: "保留置 0（bytes 36..63）", note: "至此 SMP MAD 偏移 0..63 恰好 64B：这就是“SMP 前 64 字节固定管理头区”的由来，但整个 SMP MAD 不止 64B！" },
    ]),
    seg("SMP Attribute Data（data[64]，64B）", 64, "Mgmt", "#d8b4fe", [
      { label: "data[0..63]（IB_SMP_DATA_SIZE = 64B）", value: "属性值数据区（NodeInfo / PortInfo / LinearForwardTable 块等）", note: "例如 LFT 属性用 AttributeModifier 选块、在本 64B 区携带一组 LID→出端口表项" },
    ]),
    seg("Directed Route 路径数组（initial_path 64B + return_path 64B）", 128, "Mgmt", "#e9d5ff", [
      { label: "initial_path[0..63]（64B）", value: "DR 初始去程端口号路径序列（未用槽位置 0）", note: "DR SMP 到达某交换机时读取 initial_path[HopPtr] 决定下一跳端口并 HopPtr++" },
      { label: "return_path[0..63]（64B）", value: "DR 返程路径序列（SMA 生成响应时按记录的回程端口填充）", note: "保证响应能沿原发现路径准确返回 SM（无需已知子网 LID 即可先发现全网）" },
    ]),
    ...makeIcrcVcrc(),
  ];

  return finish("InfiniBand SMP（Subnet Management Packet）", "QP0 + VL15 管理包：LRH(8B, VL15) + BTH(12B, 0x64, QP0) + DETH(8B) + 固定 256B struct ib_smp + ICRC(4B) + VCRC(2B) = 290B 逻辑字节", segments, [
    "为什么强调“MAD 64B 以上”：通用 struct ib_mad 是 24B 公共头 + 232B data = 256B；而 SMP 的 struct ib_smp（ib_smi.h packed）固定也是 256B——前 64B 是公共头 24B + M_Key/DR SLID·DLID/保留 40B，随后才是 64B 的 data 属性区，末尾还有 initial_path(64B)+return_path(64B) 共 128B 路径数组。只画 64B 会丢掉 DR 路径数组。",
    "通道特权与隔离：SMP 走 QP0 且 exclusively 在 VL15 上发送，VL15 不受普通数据 VL 的链路信用流控限制（普通 QP1 上的 SA/GSI GMP 则走正常数据 VL 并遵循普通信用流控）。因为 VL15 优先级极高，OpenSM 默认用 --maxsmps 4 限制同时在网未完成的 SMP 数量。",
    "角色区分：SM（OpenSM 主进程）是主动发现与配置大脑；SMA（每个 HCA 和交换机内嵌代理）在 QP0 上接收执行 SMP（写 LID、PortInfo、LFT）；SA（通常与 Master SM 同部署）通过 QP1 应答主机/CM 的 PathRecord、GID 与多播查询。",
    "SM 七步与默认行为：选举（优先级 0–15 再比 GUID）→ DR/LID 拓扑发现 → 链路端口初始化（SUBNET UP）→ 分配 LID（LMC 默认 0）→ 分区 P_Key 与可选 QoS/CC 下发（-Q 默认关，--congestion-control 默认关且 EXPERIMENTAL）→ 计算路由并下发 LFT（默认路由引擎 minhop，可选 updn/ftree/lash 防信用环）→ 周期 sweep（默认 10s）与 trap 恢复。",
    "效率口径：SMP 属于纯子网管理控制流量，本视图不把管理属性数据计入用户业务 Payload（payloadBytes=0，efficiencyPct=0）。管理面稳态不影响数据面：SM 短暂卡死时，已写入交换机 ASIC 的 LFT 仍能继续转发存量 RDMA 流，但拓扑变化与新端口初始化会受影响。",
  ]);
}

/* ============================= RoCE v1 / v2 / CNP ============================= */

function makeEthSegment(input: PacketHeaderInput, etherType: string, layerNote?: string): HeaderSegment {
  const ext = input as ExtraHeaderContext;
  const { dmac, smac } = macPair(input);
  const vlan = ext.vlanId !== undefined;
  const pcp = Math.min(7, Math.max(0, input.priority ?? 3));
  const fields: HeaderField[] = [
    { label: "Destination MAC（bytes 0..5）", value: dmac, note: `目的二层地址（当前目的端：${input.dstLabel}；RoCEv2 跨 L3 时每经过一跳路由器 DMAC/SMAC 都会换成下一跳 MAC）` },
    { label: "Source MAC（bytes 6..11）", value: smac, note: `源二层地址（源端：${input.srcLabel}）` },
  ];
  if (vlan) {
    fields.push(
      { label: "TPID（bytes 12..13）", value: "0x8100（802.1Q VLAN Tag）", note: "带 VLAN 时以太网头从 14B 变为 18B（多 4B Tag）" },
      { label: "PCP / DEI / VID", value: `PCP=${pcp}（3b），DEI=0，VID=${ext.vlanId}（12b）`, note: "PCP 是 802.1p 二层优先级（0–7），只有带 VLAN Tag 的帧线上才有 PCP！RoCEv1 无 IP 头时靠它映射优先级" },
    );
  }
  fields.push({ label: vlan ? "内层 EtherType（bytes 16..17）" : "EtherType（bytes 12..13）", value: etherType, note: layerNote ?? "以太网帧类型标识（不含前导码与 IFG）" });
  return seg(vlan ? "Ethernet Header + 802.1Q VLAN（18B）" : "Ethernet Header（14B）", vlan ? 18 : 14, "L2", C.eth, fields);
}

function makeFcsAndMinPad(existing: HeaderSegment[]): HeaderSegment[] {
  const preFcs = sumBytes(existing);
  const pad = preFcs < 60 ? 60 - preFcs : 0;
  const out: HeaderSegment[] = [];
  if (pad > 0) {
    out.push(seg(`Ethernet 最小帧填充 Pad（${pad}B）`, pad, "L2", C.stp, [
      { label: "填充至 60B（不含 FCS）", value: `${pad}B 零填充`, note: "IEEE 802.3 要求不含 FCS 的帧长至少 60B（含 FCS 64B）；小包若不足需链路层补齐" },
    ]));
  }
  out.push(seg("Ethernet FCS（4B）", 4, "Integrity", C.fcs, [
    { label: "Frame Check Sequence（CRC-32）", value: "以太网帧尾 CRC（4B）", note: "逐跳（每经过一个以太网交换机/路由器转发）都会剥离并重新计算；不像端到端 ICRC 那样跨路由不变" },
  ]));
  return out;
}

function buildRoceV1(input: PacketHeaderInput): HeaderExplanation {
  const t = buildTransport(input, { isIb: false });
  const bodyBytes = sumBytes(t.segments);
  const grh = seg("GRH（RoCE v1 全局路由头，40B）", 40, "L3", C.l3, [
    { label: "EtherType 后的下一头", value: "GRH(40B)（因为 EtherType=0x8915 明确指示后接 RoCE v1 GRH）", note: "RoCE v1 的封装与原生 IB 的 GRH 段结构一致，后面才接 BTH" },
    { label: "IPVer / TClass / FlowLabel", value: "IPv6 兼容格式字段（TClass 不承载 IPv4 ECN 标记语义）", note: "RoCE v1 没有 IP 头，因此**不能用标准 IP ECN**；QoS 主要靠带 VLAN 时的 PCP（PCP = SL & 7）" },
    { label: "Payload Length / Next Header / Hop Limit", value: `PayloadLen=${bodyBytes + 4}B（到 ICRC）`, note: "RoCE v1 限制在同一 L2 子网内运行，不经普通 L3 路由器转发" },
    { label: "SGID / DGID（各 16B）", value: `${input.srcIp ? "由源 GID/地址映射" : "SGID（源 GID 表项）"} → ${input.dstIp ? "由目的 GID/地址映射" : "DGID（目的 GID）"}`, note: "LID=0（无 IB SM）；AV 里选择本端 sgid_index 对应 GID 表项，其 GID type 为 RoCE v1 才发出 v1 封装" },
  ]);
  const icrc = seg("ICRC（32-bit Invariant CRC，4B）", 4, "Integrity", C.icrc, [
    { label: "端到端不变 CRC", value: "CRC-32（4B）", note: "覆盖不变字段（RoCE v1 在 L2 内传输），与逐跳重算的 FCS 职责不同" },
  ]);
  const tail = [...t.segments, icrc];
  const preFcsSegments = [makeEthSegment(input, "0x8915", "RoCE v1 专用 EtherType：下一头为 40B GRH，再接 BTH"), grh, ...tail];
  const cleanSegments = [...preFcsSegments, ...makeFcsAndMinPad(preFcsSegments)];

  return finish("RoCE v1 报文（EtherType 0x8915）", `Eth(${ext(input).vlanId !== undefined ? 18 : 14}B) → GRH(40B) → BTH(12B) → 扩展头 → Payload(${t.payloadLen}B) → ICRC(4B) → FCS(4B)`, cleanSegments, [
    "RoCE v1 逐字节骨架是 Eth(14B 或 VLAN 18B，EtherType 0x8915) → GRH(40B) → BTH(12B)：最容易漏画的就是 0x8915 后面这 40B GRH（RoCE v2 才在 UDP 后直接接 BTH）。",
    "RoCE v1 没有 IP 头，只能在同一个以太网二层广播域/VLAN 内通信，普通 IP 路由器不会路由 EtherType 0x8915 帧。它没有 IP DSCP 与 IP ECN，QoS 依赖二层 VLAN PCP（PCP = SL & 7），且只有带 VLAN Tag 的帧线上才携带 PCP。",
    t.specificNote,
    "虽然 RoCE 没有 OpenSM 动态管理，BTH 中的 P_Key 仍然会被 HCA 按 QP pkey_index 对应表项校验（默认分区常见 0x7fff/0xffff）；GID 表项的 type（v1 vs v2）在 INIT→RTR 选定 sgid_index 时决定线上封装。",
  ]);
}

function extPfcQuanta(input: PacketHeaderInput): number | undefined {
  return (input as ExtraHeaderContext).pfcQuanta;
}

function ext(input: PacketHeaderInput): ExtraHeaderContext {
  return input as ExtraHeaderContext;
}

function buildRoceV2(input: PacketHeaderInput): HeaderExplanation {
  const t = buildTransport(input, { isIb: false });
  const isV6 = Boolean(ext(input).ipv6 || isIpv6Address(input.dstIp) || isIpv6Address(input.srcIp));
  const dscp = input.dscp ?? 26;
  const ecn = input.ecn ?? 2;
  const dsByte = ((dscp & 0x3f) << 2) | (ecn & 3);
  const isCe = ecn === 3;
  const destQpn = input.destQpn ?? 0x1001;
  const sport = 49152 + (destQpn % 16000);

  const tBytes = sumBytes(t.segments);
  const udpLength = 8 + tBytes + 4; // 8B UDP 头 + BTH..Pad + 4B ICRC
  const ipHeaderBytes = isV6 ? 40 : 20;
  const ipTotalOrPayload = isV6 ? udpLength : ipHeaderBytes + udpLength;

  const l3 = isV6
    ? seg("IPv6 Header（40B 基本头）", 40, "L3", isCe ? C.ce : C.l3, [
        { label: "Version / Traffic Class", value: `Version=6；Traffic Class = ${hex(dsByte, 2)}（DSCP=${dscp}，ECN=${ecn}）`, note: ecnText(ecn) + "。Traffic Class 含 DSCP+ECN，在 ICRC 计算时整体按全 1 处理" },
        { label: "Flow Label", value: "20-bit Flow Label（可按流固定）", note: "IPv6 Flow Label 属于沿途允许变化的字段之一，ICRC 计算时按全 1 处理" },
        { label: "Payload Length（2B）", value: `${udpLength} B（= UDP Length，从 UDP 头算到 ICRC）`, note: "Linux rxe_net.c 源码 ip6h->payload_len = htons(skb->len - sizeof(*ip6h)) 证实从 UDP 头开始算（A17 CA17-15 括号注有笔误）" },
        { label: "Next Header / Hop Limit", value: "NextHeader = 0x11（UDP）；Hop Limit = AV.hop_limit（示例 64）", note: "IPv6 基础头没有 DF 字段，靠端到端 Path MTU（DF 思想）保证 HCA 事先按 Path MTU 切好 RDMA 包" },
        { label: "SIP / DIP（各 16B IPv6 地址）", value: `${input.srcIp ?? "源 GID 对应 IPv6"} → ${input.dstIp ?? "目的 GID 对应 IPv6"}`, note: "跨 L3 子网路由依据；DIP 来自 AV.dgid" },
      ], isCe)
    : seg("IPv4 Header（20B）", 20, "L3", isCe ? C.ce : C.l3, [
        { label: "Version / IHL（byte 0）", value: "0x45（Version=4，IHL=5 → 20B 基本头，禁 IP Options）", note: "CA17-3 强制 IHL=5：没有 IP 选项字段" },
        { label: "DS 字段：DSCP / ECN（byte 1，ToS）", value: `${hex(dsByte, 2)}（DSCP=${dscp} << 2 | ECN=${ecn}）`, note: ecnText(ecn) + `。示例换算：DSCP 26 + ECT(0)=2 → traffic_class = 26<<2 | 2 = 106 (0x6A)。trust dscp 时交换机常用 DSCP 26 → SP3` },
        { label: "Total Length（bytes 2..3）", value: `${ipTotalOrPayload} B（${hex(ipTotalOrPayload, 4)}）`, note: "精确公式：IPv4 头 20B + UDP Length（含 BTH/扩展头/Payload/Pad + ICRC 4B）。本包 ICRC 包含在 IP Total Length 内！" },
        { label: "Identification / Flags / Frag Offset", value: `ID=按实现递增；Flags=010（DF=1），Fragment Offset=0`, note: "CA17-7/8 强制 DF=1 且不分片：包大小必须由 HCA 按 Path MTU 提前切好，绝不能靠路由器做 IP 分片" },
        { label: "TTL / Protocol / Header Checksum", value: "TTL=AV.hop_limit（示例 64）；Protocol=0x11（UDP 17）；HdrChecksum 按规范计算", note: "每经过一跳 L3 路由器 TTL 减 1 并重算 IPv4 Header Checksum；ICRC 计算时 TOS/TTL/HdrChecksum 全部按全 1 处理" },
        { label: "SIP / DIP（bytes 12..19）", value: `${input.srcIp ?? "10.10.1.1"} → ${input.dstIp ?? "10.10.2.2"}`, note: "SIP 来自本地端口 GID 表 sgid_index 项编码的 IPv4（GID 常为 ::ffff:a.b.c.d）；DIP 来自 AV.dgid 编码的 IPv4" },
      ], isCe);

  const udp = seg("UDP Header（8B）", 8, "L4", C.udp, [
    { label: "Source Port（sport）", value: `${sport}（流熵标识，QP 关联）`, note: "A17：同一有序 QP 序列应在各包保持固定 sport，保证普通五元组 ECMP 不把同一 QP 的包哈希到不同路径造成乱序" },
    { label: "Destination Port（dport）", value: "4791（0x12B7，IANA 分配）", note: "双向所有 RoCEv2 包（包括 CNP 回程）目的 UDP 端口都是 4791！标准五元组哈希因此丢失 dport 方向的熵" },
    { label: "Length（bytes 4..5）", value: `${udpLength} B（${hex(udpLength, 4)}）`, note: `UDP Length = 8(UDP 头自身) + ${tBytes}(BTH+扩展头+Payload+Pad) + 4(ICRC) = ${udpLength}B（必须包含末尾 4B ICRC）` },
    { label: "Checksum（bytes 6..7）", value: "0x0000（设为 0）", note: "A17.3.2.4：RoCEv2 的 UDP Checksum should be set to 0（数据完整性由端到端 ICRC 保障；计算 ICRC 时该字段替换为全 1）" },
  ]);

  const icrc = seg("ICRC（32-bit Invariant CRC，4B）", 4, "Integrity", C.icrc, [
    { label: "端到端 ICRC", value: "32-bit CRC（以 64 位全 1 初始化进入）", note: "覆盖从 IP 头第 1 字节到 ICRC 前最后 1 字节，但 IPv4 的 TOS/TTL/HeaderChecksum（或 IPv6 TrafficClass/FlowLabel/HopLimit）与 UDP Checksum 在计算时替换为全 1" },
  ]);

  const preFcs = [makeEthSegment(input, isV6 ? "0x86DD" : "0x0800"), l3, udp, ...t.segments, icrc];
  const segments = [...preFcs, ...makeFcsAndMinPad(preFcs)];
  const ecnNote = isCe
    ? "本包当前 IP ECN = CE(11)！这意味着沿途某台交换机出口队列超过了 Kmin（RED-ECN 标记）或发生了拥塞标记：包仍继续发往目的端（ECN 标记不是丢包），接收端 HCA（NP）应识别 CE 并按节流规则向源端发送 CNP，源端 RP 收到 CNP 后按该 CNP.DestQP 指示的本地发起流 QP 降速。因为 ICRC 把 TOS/TTL/HdrChecksum 按全 1 计算，交换机改 CE 后 ICRC 依然匹配！"
    : "为什么改 ECN/TTL 后 ICRC 仍匹配：ICRC 计算时把 IPv4 TOS(含 DSCP+ECN)/TTL/HeaderChecksum（或 IPv6 TrafficClass/FlowLabel/HopLimit）和 UDP Checksum 全部替换为全 1。因此交换机把 ECN 改成 CE(3)、TTL 减 1、重算 IPv4 头校验和并换 MAC/重算 FCS 后，端到端 ICRC 结果完全不变。";

  return finish(
    `RoCEv2 报文 — ${t.opcodeLabel}`,
    `${isV6 ? "Eth + IPv6(40B) + UDP(8B)" : "Eth + IPv4(20B) + UDP(8B)"} → 直接 BTH(12B，无 GRH！) → ${t.opcodeValue.toString(16).toUpperCase().padStart(2, "0")} 扩展头 → Payload(${t.payloadLen}B) → ICRC(4B) + FCS(4B)`,
    segments,
    [
      "最高频画错点：RoCEv2 的 UDP 头之后直接就是 BTH（第 1 字节为 BTH.OpCode），网线上绝没有 40B GRH！verbs AV 里的 grh 字段只是配置参数载体（映射成 IP 的 DSCP/TTL/DIP 等），Linux rxe 收包源码直接 pkt->hdr = (u8 *)(udph + 1) 解析 BTH。",
      ecnNote,
      `UDP 双向 dport 恒为 4791、sport 为流熵（本示例 ${sport}），UDP Length=${udpLength}B（含 4B ICRC）且 Checksum=0；IPv4 DF=1 禁止 IP 分片，IHL=5。` + t.specificNote,
      "RoCE 无 IB Subnet Manager（LID=0），官方建议用 RDMA-CM 自动解析路由并填写 AV/PathRecord；AV SL 0–7 直接映射以太网优先级 0–7（SL 8–15 保留），BTH 中 P_Key 仍被校验，PFC 是否生效取决于 trust（dscp/pcp）与 DSCP→SP 映射链是否把流量送进了开启 PFC 的那个优先级。",
      "排障 GID index（如 NCCL_IB_GID_INDEX）：在 INIT→RTR 选定的 sgid_index 对应 GID 表项类型（RoCE v1 vs RoCE v2）决定 QP 线上封装。务必用 ibv_devinfo -v / show_gids 确认索引指向目标业务 IPv4 的 RoCE v2 项（::ffff:a.b.c.d），不要误指 v1 项或 IPv6 link-local（fe80:: 跨 L3 不可路由）。",
    ],
  );
}

function buildCnp(input: PacketHeaderInput): HeaderExplanation {
  const isV6 = Boolean(ext(input).ipv6 || isIpv6Address(input.dstIp));
  const dscp = input.dscp ?? 48;
  const ecn = input.ecn ?? 2;
  const dsByte = ((dscp & 0x3f) << 2) | (ecn & 3);
  const destQpn = input.destQpn ?? input.srcQpn ?? 210; // 发送端本地待限速 QP
  const ipHeaderBytes = isV6 ? 40 : 20;
  const udpLength = 40; // 8 UDP + 12 BTH + 16 Reserved + 4 ICRC = 40
  const ipTotal = ipHeaderBytes + udpLength; // IPv4: 60B

  const l3 = isV6
    ? seg("IPv6 Header（40B）", 40, "L3", C.l3, [
        { label: "Traffic Class / Payload Length", value: `TrafficClass=${hex(dsByte, 2)}（DSCP=${dscp}）；Payload Length=${udpLength}B`, note: "IPv6 Payload Length = UDP Length = 40B（从 UDP 头到 ICRC）" },
        { label: "Next Header / Hop Limit", value: "NextHeader=0x11（UDP）；HopLimit=合法跳数", note: "CNP 走 IP/UDP 普通三层路由回到发送端" },
        { label: "SIP / DIP", value: `${input.srcIp ?? "CNP 发送方（原接收端 B）地址"} → ${input.dstIp ?? "CNP 目的（原发送端 A）地址"}`, note: "与发生拥塞的原数据流方向相反：NP（原接收端）发回 RP（原发送端）" },
      ])
    : seg("IPv4 Header（20B）", 20, "L3", C.l3, [
        { label: "Version / IHL / DS 字节", value: `0x45；DS=${hex(dsByte, 2)}（DSCP=${dscp}，ECN=${ecn}）`, note: `CNP 常用 DSCP 48（48>>3 = priority 6，48 也可由 input.dscp 覆盖）；DS 字节 ${hex(dsByte, 2)}` },
        { label: "Total Length（bytes 2..3）", value: `${ipTotal} B（${hex(ipTotal, 4)}）`, note: "IPv4：20B IP 头 + UDP Length 40B = 60B（0x003C），不多不少" },
        { label: "Flags / Protocol / TTL", value: "DF=1；Protocol=0x11（UDP）；TTL=合法 Hop Limit", note: "Header Checksum 按 IPv4 规范计算（参与 ICRC 时按全 1 替换）" },
        { label: "SIP / DIP", value: `${input.srcIp ?? "10.10.2.2（NP/接收端）"} → ${input.dstIp ?? "10.10.1.1（RP/原发送端）"}`, note: "源/目的 IP 相对原数据流反转：从收到 CE 的接收端 HCA 发回产生流量的源端 HCA" },
      ]);

  const bth = seg("BTH（CNP 基本传输头，12B）", 12, "Transport", C.bth, [
    { label: "OpCode（byte 0）", value: "0x81（二进制 10000001）", note: "IBTA A17 Figure 6 规定的 RoCEv2 CNP OpCode（位于 0x80 CNP 空间），不是普通 ACK（0x11）" },
    { label: "SE / M / PadCnt / TVer（byte 1）", value: "0x00", note: "SE=0、M=0、PadCnt=0（后面 16B Reserved 已满足对齐）、TVer=0" },
    { label: "P_Key（bytes 2..3）", value: "与触发本次 CNP 的原 ECN 标记包 BTH.P_Key 相同（示例 0x7FFF）", note: "A17 规范要求 CNP 的 P_Key 与被标记包的 P_Key 保持一致" },
    { label: "F/B/Res6（byte 4）", value: "常见抓包为 0x40（B 位置位示例）", note: "NVIDIA 官方 CNP 字节示例中 byte4 常见 0x40；但按 A17 CA17-29，RoCEv2 接收端口忽略 BTH F/B 位，不靠它做拥塞判定" },
    { label: "DestQP（bytes 5..7，24-bit）", value: hex24(destQpn), note: `关键语义：填发送端（RP）本地“待限速的那条发起流 QP”的 QPN！例如数据流 A(QPA)→B(QPB) 被标 CE，B 回 CNP 到 A 时 DestQP=${hex24(destQpn)}=QPA，这样 A 的 HCA 按 DestQP 找到本地 QPA 上下文降速`, },
    { label: "AckReq / PSN（bytes 8..11）", value: "byte8=0x00（AckReq=0）；PSN=0x000000（PSN 必须为 0）", note: "CNP 自己不请求 RC ACK，PSN 规范固定置 0" },
  ], true);

  const preFcs = [
    makeEthSegment(input, isV6 ? "0x86DD" : "0x0800", "CNP 外层以太网头（通常不带业务 VLAN；IPv4 EtherType 0x0800）"),
    l3,
    seg("UDP Header（8B）", 8, "L4", C.udp, [
      { label: "Source Port / Destination Port", value: `sport=流熵示例 ${49152 + (destQpn % 16000)} / dport=4791 (0x12B7)`, note: "CNP 的 UDP dport 同样是 4791（双向所有 RoCEv2 包都是 4791），交换机/网卡按 UDP 4791 识别 RoCE 封装" },
      { label: "Length（bytes 4..5）", value: "40 B（0x0028）", note: "精确核算：8(UDP头) + 12(BTH) + 16(Reserved) + 4(ICRC) = 40B" },
      { label: "Checksum", value: "0x0000（Checksum=0）", note: "与 RoCEv2 数据包一致，UDP checksum 置 0，计算 ICRC 时该字段按全 1 替换" },
    ]),
    bth,
    seg("Reserved（16B 全 0 保留区）", 16, "ExtHeader", C.ext, [
      { label: "Reserved[0..15]（bytes 24..39 相对 BTH 起算 12..27）", value: "全 0x00（16 字节全部置 0）", note: "A17 强制：发送端 MUST be set to 0，接收端忽略。伪造 CNP 时漏掉这 16B 是最常见错误（漏了它 UDP Length 会错成 24B 而非 40B）" },
    ]),
    seg("ICRC（4B）", 4, "Integrity", C.icrc, [
      { label: "32-bit Invariant CRC", value: "按 RoCEv2 ICRC 规则计算", note: "覆盖 IP 头到 Reserved 末尾，TOS/ECN、TTL、Header Checksum 及 UDP Checksum 计算时替换为全 1，初始 64 位全 1" },
    ]),
  ];
  const segments = [...preFcs, ...makeFcsAndMinPad(preFcs)];
  const title = "RoCEv2 CNP（Congestion Notification Packet，拥塞通知包）";
  const subtitle = `精确长度：Eth(${isV6 ? "14+IPv6 40" : "14+IPv4 20"}) + UDP(8) + BTH(12, 0x81) + Reserved(16) + ICRC(4) + FCS(4) = ${segments.reduce((a, s) => a + s.bytes, 0)}B${!isV6 ? "（IPv4 标准 78B，含 FCS 不含前导码/IFG/VLAN）" : "（IPv6 版本）"}；payloadBytes=0，headersBytes=${segments.reduce((a, s) => a + s.bytes, 0)}`;

  return finish(title, subtitle, segments, [
    "CNP 是端到端拥塞反馈信令包：Payload=0 所以载荷效率 efficiencyPct=0，但它的价值是通知源端 HCA 对指定 QP 降速（IBTA CA17-45）。正常无拥塞时网络中不应出现 CNP（DCQCN：no CNPs are generated in the common case of no congestion）。",
    "CNP 必须走高优先级且不被 PFC 卡住：常见配置 DSCP 48 → Switch Priority 6 → TC 6（Strict Priority 严格优先调度），且 PFC 只对数据 SP3 开、不对 SP6 开。若 CNP 排在拥塞大象流后面或与数据同优先级一起被 Pause，调速闭环就会断裂、反馈延迟爆炸。",
    "发送端收到 CNP 后只对 BTH.DestQP 指向的本地发起流 QP 降速（DCQCN 公式 RT=RC, RC=RC×(1−α/2)），而不是把整张网卡所有流一刀切停掉；无新 CNP 时再由 Timer（55µs）与 ByteCounter 双驱动经 Fast Recovery → Additive（RAI=40Mbps）→ Hyper 恢复。",
    "线上字节核对（IPv4 无 VLAN）：BTH 12 + Reserved 16 + ICRC 4 = UDP 数据 32B → UDP Length=40B → IPv4 Total Length=60B → 线帧含 FCS 总长 14+60+4=78B，headersBytes=74B。Ethernet FCS 逐跳重算，ICRC 因易变字段按全 1 计算而不受沿途 ECN/TTL 修改影响。",
    "断环定位三计数器：np_ecn_marked_roce_packets（接收端是否真收到 CE 包）→ np_cnp_sent（接收端 NP 有没有发 CNP，不涨查 NP 开关/节流间隔）→ rp_cnp_handled（发送端 RP 有没有实际处理 CNP 降速，不涨查 CNP 回程优先级/被 PFC 误伤/丢失及 RP 开关）。",
  ]);
}

/* ============================= TCP Socket 对照 ============================= */

function buildTcp(input: PacketHeaderInput): HeaderExplanation {
  const extObj = ext(input);
  const mtu = input.mtuBytes && input.mtuBytes > 0 ? input.mtuBytes : 1500;
  const mss = Math.max(0, mtu - 40); // MSS 选项值按 IPv4(20B) + TCP 基本头(20B) 计算
  const useTs = extObj.tcpTimestamp ?? true;
  const tcpHeaderBytes = useTs ? 32 : 20;
  const effMss = Math.max(0, mss - (useTs ? 12 : 0));
  const requested = input.payloadBytes ?? input.sizeBytes ?? mss;
  const payload = Math.max(0, Math.min(Math.floor(requested), effMss || 1));
  const dscp = input.dscp ?? 0;
  const ecn = input.ecn ?? 0;
  const dsByte = ((dscp & 0x3f) << 2) | (ecn & 3);
  const isCe = ecn === 3;
  const ipTotal = 20 + tcpHeaderBytes + payload;

  const preFcs = [
    makeEthSegment(input, "0x0800", "普通 TCP/IPv4 以太网帧（EtherType 0x0800），不是 0x8915，dport 也不是 4791"),
    seg("IPv4 Header（20B）", 20, "L3", isCe ? C.ce : C.l3, [
      { label: "Version / IHL / DS 字节", value: `0x45；DS=${hex(dsByte, 2)}（DSCP=${dscp}，ECN=${ecn}）`, note: "默认 DSCP=0、ECN 按 input.ecn（无 ECN 协商则 00 Not-ECT）；TCP 流默认不会映射到 RoCE 的 lossless SP3，除非管理员特意如此配置" },
      { label: "Total Length / Flags / Protocol", value: `TotalLen=${ipTotal}B；DF=1；Protocol=0x06（TCP = 6）`, note: "IP 协议号 6 是 TCP（UDP 是 0x11=17）；IP Total Length 不含 4B 以太网 FCS" },
      { label: "Header Checksum / SIP / DIP", value: `${input.srcIp ?? "192.0.2.10"} → ${input.dstIp ?? "192.0.2.20"}（IP HdrChecksum 正常计算）`, note: "TCP 没有 ICRC；IP 头有 Header Checksum（逐跳重算），TCP 自己另有强校验和" },
    ], isCe),
    seg(`TCP Header（${tcpHeaderBytes}B，${useTs ? "带 Timestamps 选项" : "20B 基本头"}）`, tcpHeaderBytes, "L4", C.udp, [
      { label: "Source Port / Destination Port", value: `sport=${input.srcQpn ? 49152 + (input.srcQpn % 16000) : 51234} → dport=1024（示例业务端口）`, note: "Socket 四元组（SIP, DIP, sport, dport）唯一标识连接；ECMP 直接可见五元组，不需要像 RoCE 那样用 UDF 挖 BTH" },
      { label: "Seq / Ack Number（各 4B）", value: "Seq=字节流序号；Ack=下一个期望收到的字节序号", note: "TCP 按字节流编号、累积确认 + SACK 选择性确认（重传只补丢失字节段，不同于经典 RoCE 消息级 GBN 放大）" },
      { label: "Data Offset / Flags / Window", value: `DataOffset=${tcpHeaderBytes / 4}（${useTs ? 8 : 5}×32b = ${tcpHeaderBytes}B）；Flags=PSH,ACK；Window=接收窗口`, note: "Data Offset 以 32-bit 字为单位；TCP 流控用接收窗口 rwnd + 拥塞窗口 cwnd" },
      { label: "Checksum（2B，强制非 0）", value: "16-bit TCP Checksum（覆盖伪首部 + TCP 头 + 数据）", note: "对比 RoCEv2 UDP Checksum 置 0：TCP 的 checksum 必须真实计算（伪首部含源/目的 IP、Protocol=6、TCP 长度）" },
      { label: useTs ? "Options（12B = 2B NOP 填充 + 10B Timestamp）" : "Options", value: useTs ? "NOP, NOP, Kind=8, Length=10, TSval(4B), TSecr(4B)" : "无（20B 头）", note: useTs ? "Timestamps 选项本身 10B（Kind+Length+TSval+TSecr），为凑 4B 对齐前面加 2B NOP → 共 12B，使 TCP 头从 20B 变 32B" : "DataOffset=5；若只加 MSS 选项等看选项长度 4B 倍数补齐" },
      { label: "MSS 与有效数据上限", value: `MSS（协商基准）= MTU-40 = ${mss}B；本包带 TS 时有效数据上限 = MSS-12 = ${effMss}B`, note: "MSS 选项主要在 TCP SYN 握手宣告（不含 TCP 选项本身开销，故按 MTU-20-20 算）；真正发包带 12B TS 选项时每个数据段最多装 MTU-52（1500 MTU 下为 1448B）" },
    ]),
  ];
  if (payload > 0) {
    preFcs.push(seg("TCP Application Payload（Socket 字节流分段）", payload, "Payload", C.payload, [
      { label: "本段数据字节数", value: `${payload} B`, note: requested > payload ? `调用方给出的 ${requested}B 超过单段上限，真实 TCP 会拆成多个 TCP 段依次发送；本段取最大单段载荷 ${payload}B` : "对应一次或部分 write()/send() 的字节流切片（TCP 不保留应用消息边界）" },
      { label: "内核拷贝痕迹", value: "用户缓冲 →（copy_from_iter）→ 内核 socket buffer / skb → NIC", note: "与 RDMA 硬件直接从用户预注册 MR 做 DMA 不同，普通 TCP socket 默认要进内核套接字缓冲" },
    ]));
  }
  const segments = [...preFcs, ...makeFcsAndMinPad(preFcs)];
  return finish("TCP / Socket 对照报文（TCP_SEND）", `Eth(14B) + IPv4(20B) + TCP(${tcpHeaderBytes}B${useTs ? " 含 TS" : ""}) + Payload(${payload}B) + FCS(4B) —— 非 verbs 路径`, segments, [
    "TCP_SEND 是教学对照项而非 verbs opcode：OPCODE_SUPPORT 不包含它，但 UI 始终可点击它对比 socket 与 RDMA 的数据通路差异。在引擎里它按 TCP/socket 路径计算路由与吞吐。",
    "内核与拷贝路径差异：socket 发送走用户 write/send → 系统调用陷入内核 → copy_from_iter 拷入内核 socket buffer/skb → TCP 分段与拥塞控制（cwnd/rwnd）→ 协议栈与 NIC；接收端再由内核拷回用户空间（copy_to_iter）。跨机 GPU 数据若用 socket，还要额外经历 GPU↔Host DRAM 的 CUDA 拷贝。RDMA verbs 则是慢路径建 QP/MR 进内核，稳态数据面由 HCA 硬件直接 DMA 读写用户注册 MR（配 GDR 直接读写 GPU BAR1 显存），kernel bypass 且不经过内核 socket buffer。",
    `TCP 长度与 MSS 细节：MSS = MTU-40 = ${mss}B（IPv4 1500 MTU → MSS 1460B）；开启 Timestamps 后每包多 12B 选项，TCP 头变 32B，单包实际数据上限为 ${effMss}B（MTU-52，1500 MTU 下 1448B）。`,
    isCe
      ? "本包 ECN=CE(3)：按 RFC 3168，TCP 接收端在下一个 TCP ACK 中置 ECE（ECN-Echo），发送端收到 ECE 后像丢包一样将 cwnd 减半并降 ssthresh，随后发送置 CWR=1 的包告知接收端已降窗。这与 RoCEv2 不靠 TCP 头、而单独发 CNP 包（0x81）并用 DCQCN 限速完全不同。"
      : "拥塞反馈差异：TCP 拥塞反馈走 TCP ACK 的 ECE/CWR 标志并调 cwnd（DCTCP 用 EWMA α 做比例降窗），而 RoCEv2 数据面无 TCP 头，使用 IP ECN CE → 接收端 HCA 发 CNP → 发送端 HCA 按 QP 限速 DCQCN。TCP 的 checksum 非零且重传以 SACK 字节粒度为主，对丢包/乱序的容忍机制与经典 RoCE GBN 不同。",
    "吞吐量级差异的物理原因：内核 socket 多一次数据拷贝与上下文/软中断处理（除非开启用户态 TCP 或 DPDK/VMA 等 kernel bypass），且 TCP 在丢包/乱序下通过 cwnd 与 SACK 平滑恢复；高吞吐 RDMA 为了省去 CPU 与内存拷贝换极低速率开销，把复杂度前移到无损配置（IB 信用或 RoCE PFC/ECN）与硬件传输 offload 上。",
  ]);
}

/* ============================= UEC UET（教学归纳示例 profile） ============================= */

function buildUetPacket(input: PacketHeaderInput): HeaderExplanation {
  const extObj = ext(input);
  const useUfh = Boolean(extObj.useUfh32);
  const mode = extObj.uetMode ?? "RUD";
  const norm = normalizeOpcode(input.opcode);
  const semOp = norm.includes("READ") ? "READ" : norm.includes("ATOMIC") ? "ATOMIC（按 Unified Local / 对应 profile 支持）" : norm.includes("WRITE") ? "WRITE" : "SEND";
  const ecn = input.ecn ?? 2;
  const dscp = input.dscp ?? 26;
  const dsByte = ((dscp & 0x3f) << 2) | (ecn & 3);
  const isCe = ecn === 3;
  const payload = defaultPayload(input, 256);

  const ses = seg("UET SES 语义头（示例 profile 取值：8B）", 8, "Transport", C.uet, [
    { label: "SES Op / 操作语义", value: semOp, note: "SES（Semantic Layer）负责应用/Verbs 语义：操作类型、内存句柄/tag、同步与完成语义映射" },
    { label: "Request / Transfer Handle（示例 4B）", value: hex((input.srcQpn ?? 0x1001) ^ 0x5a5a, 8), note: "关联请求上下文/消息标识（示例 profile 取值）" },
    { label: "Tag / Imm / 参数摘要（示例 3B）", value: input.hasImm || input.immData !== undefined ? `imm/tag=${hex(input.immData ?? 0, 6)}` : "按操作类型携带 offset/tag 参数（示例取值）", note: "SES 可选字段随 profile 变化；本段字节数为示例 profile 固定取值" },
  ]);

  const pds = seg(`UET PDS Prologue / 包投递头（${mode}，示例 profile 取值：16B）`, 16, "Transport", "#f59e0b", [
    { label: "PDS Delivery Mode", value: `${mode}（可选 ROD / RUD / RUDI / UUD）`, note: mode === "RUD" ? "RUD = Reliable Unordered Delivery（可靠无序投递）：允许跨路径乱序/喷洒到达，在消息/tag 边界向 SES 交付保序语义，配合 SACK 选择性确认与重传" : mode === "ROD" ? "ROD = Reliable Ordered Delivery（可靠有序投递）：强调包序交付/重排约束" : mode === "RUDI" ? "RUDI = Reliable Unordered Idempotent（可靠无序幂等）：重传/重复执行不产生额外副作用（适合读或幂等写）" : "UUD = Unreliable Unordered Delivery（不可靠无序）" },
    { label: "PSN / 包序列号（示例 4B）", value: hex(input.psn ?? 0, 8), note: "PDS 包级序号用于识别缺口、SACK 确认与选择性重传，区别于 RC 的纯顺序 GBN 窗口假设" },
    { label: "Entropy Value / 多路径熵值（示例 4B）", value: hex(0x3c0000 + ((input.destQpn ?? 0x1001) & 0xffff), 8), note: "UET 原生熵字段可直接用于交换机 ECMP/spraying 哈希，不必像传统 RoCE 那样只能依赖 UDP sport 五元组" },
    { label: "SACK / 确认与重传元数据摘要（示例 4B）", value: "ACK point + SACK 摘要（完整 SACK bitmap 为可选变长区）", note: "SACK bitmap 长度随窗口/已收区间变化：本段固定 4B 仅为示例 profile 的基础字段预算，真实变长部分见规范" },
  ], true);

  const cms = seg("CMS 拥塞反馈 / ACK_CC 区（示例 profile 取值：8B，可省略）", 8, "Transport", "#fbbf24", [
    { label: "拥塞状态反馈（供 NSCC / RCCC）", value: input.alpha !== undefined ? `α/速率反馈值=${input.alpha}` : isCe ? "携带 ECN/CN 拥塞标记计数或反馈摘要" : "当前窗口无拥塞反馈或携带空反馈字段（示例）", note: "CMS（Congestion Management Sublayer）消费反馈调节注入速率；CSIG 也可提供精确拥塞位置/排队时延信息" },
    { label: "ACK_CC / 负载均衡反馈控制", value: "确认节奏 / 路径或速率提示（示例 profile 字段）", note: "ACK_CC 类控制块是否存在及长度取决于 PDS 模式与 CM 算法选项，并非每个数据包都有固定 8B" },
  ]);

  const bodySegments = [ses, pds, cms];
  if (payload > 0) {
    bodySegments.push(seg("UET Payload（业务/集合载荷）", payload, "Payload", C.payload, [
      { label: "有效载荷字节数", value: `${payload} B`, note: extObj.uetMode === "UUD" || mode === "UUD" ? "不可靠无序模式可配合应用层恢复或组播类语义" : "PDS 按模式保证投递，SES 负责把消息/操作按应用期望语义交付（配合 UET Verbs Synchronization Groups 可复现 responder 按序完成）" },
      { label: "可选 CRC/校验切分", value: "按 UEC 1.1 对应 profile 的完整性保护方式", note: "UET 不以 RoCE ICRC 为封装标准：下一段单独列出传输 CRC 与以太网 FCS 的示例展示" },
    ]));
  }

  const crcSeg = seg("UET 传输完整性 CRC（示例 profile 取值：4B）", 4, "Integrity", C.icrc, [
    { label: "端到端传输保护", value: "CRC / 完整性校验域（按 UEC 1.1 profile 定义）", note: "区分于 RoCE 专有名称 ICRC：此处展示 UET 端到端完整性保护段的概念位置，精确多项式/覆盖范围以 UEC 1.1 规范为准" },
  ]);

  const afterEth: HeaderSegment[] = [];
  let l3Label = "";
  if (useUfh) {
    l3Label = "UFH_32 转发头（叠在 Eth 上，示例 profile 取值：8B）";
    afterEth.push(seg(l3Label, 8, "L3", C.l3, [
      { label: "UFH 标识 / Profile 类型", value: "UFH_32（Unified Forwarding Header，UEC 1.1 新头格式）", note: "UFH 叠在传统以太网头之上；官方口径：相比传统 IP 包节省 20 字节，同时保留完整 IP 路由功能、线兼容并可与传统以太网同时运行" },
      { label: "路由/地址映射与熵信息", value: "承载 IP 路由所需的转发映射与 UET 流熵（示例 8B 预算）", note: "本段 8B 是为了演示“传统 IPv4(20B)+UDP(8B)=28B 减去节省的 20B ≈ 8B”的示例 profile 预算；UFH_32 精确字节长度与位域必须以 UEC 1.1 规范原文为准，勿把 8B 当规范定长" },
    ], true));
  } else {
    const udpBytes = 8 + sumBytes(bodySegments) + 4; // 含 UDP 头与末尾 CRC 的示例预算
    const ipTotal = 20 + udpBytes;
    l3Label = "传统 IPv4(20B) + UDP(8B) 承载路径";
    afterEth.push(seg("IPv4 Header（20B 标准定长）", 20, "L3", isCe ? C.ce : C.l3, [
      { label: "Version / IHL / DS 字节", value: `0x45；DS=${hex(dsByte, 2)}（DSCP=${dscp}，ECN=${ecn}）`, note: ecnText(ecn) + "。UET 可利用 IP ECN（及 CSIG 等增强信号）感知拥塞" },
      { label: "Total Length / Protocol", value: `TotalLength=${ipTotal}B（示例含 UDP/UET 体与 CRC 的预算）；Protocol=0x11`, note: "UET 基于 IP 路由运行（传统 profile 以 UDP/IP 封装承载），支持标准 IP 路由与以太网生态" },
      { label: "SIP / DIP", value: `${input.srcIp ?? "10.10.1.1"} → ${input.dstIp ?? "10.10.2.2"}`, note: "保留标准 IP 路由使 UEC 1.1 可与普通以太网 IP 流量在同一网络同时运行" },
    ], isCe));
    afterEth.push(seg("UDP Header（8B 标准定长，传统 IP profile）", 8, "L4", C.udp, [
      { label: "Source Port / Dest Port", value: `sport=${49152 + ((input.destQpn ?? 1) % 16000)}（流/熵标识）/ dport=UET 指定端口`, note: "注意：4791 是 IBTA RoCEv2 专用 UDP dport，UET 使用自己的传输封装端口配置（示例不在此伪造固定端口号）；具体端口由 UEC/部署 profile 确定" },
      { label: "Length / Checksum", value: `Length=${udpBytes}B（示例预算）；Checksum 按 IP/UDP profile`, note: "若采用 UFH_32 替代传统 IP/UDP 头组合，可按 1.1 规范进一步削减头部开销（当前视图 useUfh32=false 展示传统 IP/UDP 对照）" },
    ]));
  }

  const preFcs = [makeEthSegment(input, useUfh ? "UFH 对应 EtherType（按 UEC 1.1 分配值）" : "0x0800", useUfh ? "UFH_32 叠在传统以太网头之上（EtherType 区分 UFH 与传统 IPv4）" : "标准以太网 + IPv4 EtherType"), ...afterEth, ...bodySegments, crcSeg];
  const segments = [...preFcs, ...makeFcsAndMinPad(preFcs)];

  return finish("UEC Ultra Ethernet Transport（UET）教学归纳布局", `${useUfh ? "Eth + UFH_32（UEC 1.1 示例 profile）" : "Eth + IPv4 + UDP（传统 UET 承载示例）"} → SES → PDS(${mode}) → CMS/ACK_CC → Payload(${payload}B) → CRC + FCS`, segments, [
    "这是教学归纳布局而非伪造的规范固定字节模板：SES 可选字段、PDS prologue、SACK bitmap 与 CMS/ACK_CC 反馈区在不同 UEC profile 与选项下长度可变。图中标注“示例 profile 取值”的段（SES 8B、PDS 16B、CMS 8B 以及 UFH_32 示例 8B）只是为了在同一张图上完整演示各层职责而选取的示例字节预算，精确位域与长度必须以 UEC 1.1 规范对应 profile 章节为准（IPv4 20B/UDP 8B/FCS 4B 等标准头长度本身为固定标准值）。",
    "UEC 版本口径：1.0 发布于 2025-06-11，此后 1.0.1（2025-09-05）、1.0.2（2026-01-28）、1.0.3（2026-07-16）；截至 2026-12 当前版本为 **UE 1.1（2026-10-12）**。1.1 新增的 UFH_32 叠在传统以太网头之上，官方称比传统 IP 包节省 20B，同时保留完整 IP 路由、线兼容与传统以太网同时运行能力（还配合减小 IPG 等 scale-up 优化）。",
    "PDS 投递模式分清：ROD（可靠有序）、RUD（可靠无序——支持多路径喷洒/乱序到达并在消息/tag 边界向应用交付）、RUDI（可靠无序幂等——重传不产生重复副作用）、UUD（不可靠无序）。1.1 的 UET Verbs 映射（支持 AI Base profile）配合更灵活 MR 映射与 **Synchronization Groups**，可在无序传输底座上复现传统 Verbs 的 responder 按序完成语义，降低存量应用迁移成本。",
    "分层安全与防丢：UEC 1.0 栈为 SES（语义）/ PDS（包投递）/ CMS（拥塞管理，如 NSCC、RCCC）/ TSS（传输安全）；链路层**可选** LLR（Link Layer Retry 相邻跳快速重传）与 CBFC（Credit-Based Flow Control 按信用发包），二者可配合或替代 PFC；网络层**可选** packet trimming（拥塞时不丢整包而裁掉载荷保留头部/序列通知，接收端立即感知丢包/拥塞而不苦等超时）。",
    `CSIG 与当前拥塞状态：CSIG 使用 **4B 或 8B L2 tag** 让交换机沿途写入拥塞位置、拥塞大小和瓶颈排队时延，供 NSCC 与 RCCC 消费（比单 bit ECN 信息丰富得多）。当前示例 ECN=${ecn}${isCe ? "（CE 已标记，CMS 应结合反馈触发降速/换路）" : "（未标 CE）"}。此外 UEC 1.1 还提供 INC（In-Network Collectives：1GB 结果传统每端发 2GB，INC 每端发 1GB，最高 2×）与 PCM（可编程拥塞管理语言与 API）。`,
  ]);
}

/* ============================= NVLink 与跨 Socket SMP 互连（非字节公开定长示意） ============================= */

function buildNvlinkPacket(input: PacketHeaderInput): HeaderExplanation {
  const payload = defaultPayload(input, 256);
  const segments = [
    seg("NVLink 包/事务头（教学归纳示意：8B）", 8, "L2", C.nvl, [
      { label: "事务类型（逻辑角色）", value: input.opcode === "RDMA_READ" ? "Read / Response 类内存事务" : "Write / Atomic / 归约或组播事务（按 token 标签映射）", note: "NVLink 承载 GPU 原生 load/store/atomic、NVSHMEM PGAS 与 NVLS 多播/归约，不是 PCIe TLP 也不是 IB BTH" },
      { label: "路由 / 端口与地址标识（示意）", value: `${input.srcLabel} → ${input.dstLabel}（NVSwitch LID / 地址映射域）`, note: "单机常规 NVLink 走共享地址空间/物理地址路由；NVLink Network 使用独立网络地址空间与地址转换隔离，并支持 LID/PKEY 分区" },
      { label: "CBFC 信用类别（逻辑标签）", value: "按 NVLink 通道/虚通道持有下一跳接收信用后注入", note: "CBFC（Credit-Based Flow Control）：发送端必须持有下一跳缓冲信用才注入包，属于无损预防式流控" },
    ]),
    seg("NVLink Payload（数据载荷）", payload, "Payload", C.payload, [
      { label: "有效载荷", value: `${payload} B`, note: "GPU SM 或 Copy Engine 发起，经 NVLink → NVSwitch crossbar → NVLink 到达目的 GPU（不过 PCIe Switch，也不进主机 DRAM）" },
    ]),
    seg("NVLink 链路完整性与重放保护（示意预算：4B）", 4, "Integrity", C.fcs, [
      { label: "CRC / FLIT 校验与重放保护", value: "链路校验码与重传状态（示意预算，非公开固定字节定长）", note: "DCGM 错误项包括 CRC FLIT、CRC data、replay、recovery，证明 NVLink 有真实 flit/CRC/重放机制" },
    ]),
  ];
  return finish("NVLink / NVSwitch 数据块（逻辑示意封装）", `NVLink 链路教学示意：头/路由与信用描述 + Payload(${payload}B) + 完整性/重放保护（精确 flit 布局随 NVLink 代次演进，不伪造固定规范字节）`, segments, [
    "重要边界：NVLink 各代（NVLink3/4/5/6）具体 flit/包头部字节编码属于厂商硬件规范细节且随代次演进，这里展示的是便于教学理解的逻辑字段分组，不把示意字节长度冒充为官方固定线协议字节数。",
    "NVLink 同样“有包、有 CRC、有重放、有信用流控”：Hopper 官方博客明确其具备 link-level error detection 与 packet replay；CBFC 让发送方只有在持有下一跳缓冲信用时才注入包（避免 PFC 式事后反压），但它不使用 PCIe 的 TLP/DLLP 或六信用池。",
    "物理路径：普通 HGX H100 跨机 GPU 默认不走 NVLink（本机 8 GPU 域），跨机走 IB/RoCE NIC；同 NVLink 域内两 GPU 之间是 GPU → NVSwitch crossbar → GPU（多 channel 条带化到不同链路与交换芯片），NVSwitch 不是物理两两全直连线。",
    "带宽口径提醒：H100 NVLink4 标称 900 GB/s、B200 NVLink5 标称 1.8 TB/s 都是**双向合计**（单向分别为 450 GB/s 与 900 GB/s）；Rubin 代 NVLink6 当前 NVLink 官方页为 3,000 GB/s 双向、36 链路（Preliminary），早期 CES 稿曾写 3.6 TB/s，引用规格须看发布日期与单向/双向标注。",
  ]);
}

function buildSocketSmpPacket(input: PacketHeaderInput): HeaderExplanation {
  const payload = defaultPayload(input, 64);
  const segments = [
    seg("UPI / xGMI（Socket SMP 互连）链路 Flit 头（教学示意：16B）", 16, "L2", C.stp, [
      { label: "链路类型", value: "CPU Socket 间一致性/SMP 互连（Intel UPI/QPI 或 AMD Infinity Fabric/xGMI）", note: "对应 nvidia-smi topo 的 SYS 跨 NUMA 路径（LinkMedium 里的 'smp' 指 socket 间互连介质，不是 IB 的 SMP 管理包！IB 管理包请用 opcode='SMP'）" },
      { label: "一致性 / 路由与信用控制", value: "跨 Socket 缓存一致性、Home Agent / 路由目标与链路信用", note: "与 CPU 跨 socket 访存、其他跨 socket DMA 共享同一条 UPI/xGMI 链路带宽" },
    ]),
    seg("跨 Socket 承载数据 / 封装载荷", payload, "Payload", C.payload, [
      { label: "承载内容", value: `${payload} B（缓存行/一致性事务或穿隧的 PCIe DMA 数据块）`, note: "PCIe P2P 跨 SYS 经过 UPI 时，数据封装进一致性互连事务跨 socket 转发" },
    ]),
    seg("链路层 CRC（示意 4B）", 4, "Integrity", C.fcs, [
      { label: "链路保护", value: "链路 CRC / 重传保护（示意）", note: "具体 flit 大小与 CRC 位宽取决于 CPU 平台 UPI/xGMI 代次" },
    ]),
  ];
  return finish("跨 Socket SMP 互连（UPI / xGMI）数据块示意", "CPU Socket0 ↔ Socket1 一致性互连路径（教学逻辑封装，非 PCIe TLP 直连格式）", segments, [
    "当 GPU 或 NIC 的 P2P/GDR 路径跨过不同 CPU Socket（nvidia-smi topo 显示 SYS），数据必须穿过 UPI / xGMI（Infinity Fabric）：RTT 变长、在途 outstanding 配额相对不足时读吞吐按 Little's Law 下跌，且与 CPU 跨 socket 访存争用带宽。",
    " LinkMedium 为 'smp' 在本模型中表示跨 socket 互连介质；只有 opcode 为 'SMP' / 'SM' 时才表示 InfiniBand Subnet Management Packet（本函数已在前面拦截）。",
    "部分平台 Root Complex 根本不允许跨 socket P2P hairpin（或在 CPU SoC 内部折返受限），驱动/NCCL 会回退 SHM 主机内存中转甚至网络回环；优化 GDR 时应把通信 GPU 与对应 NIC 放到同一 NUMA 节点并优先同一 PCIe Switch。",
  ]);
}

/* ============================= 总入口 ============================= */

/**
 * 根据输入介质、fabric 与 opcode 生成逐字节报文/段解释。
 * 纯函数：不修改输入对象，相同输入始终返回相同结构与数值。
 * 单位与统计约定：
 * - totalWireBytes = segments 各段 bytes 之和（逻辑线帧/包字节；以太网含 FCS 不含前导码/IFG，IB 含 LRH..VCRC 不含 PHY 定界编码开销）。
 * - payloadBytes = layer === 'Payload' 的段字节总和；headersBytes = totalWireBytes - payloadBytes - FCS 尾部字节
 *   （FCS 是以太网帧尾 trailer，因此 RoCEv2 CNP 为 totalWireBytes=78、headersBytes=74、payloadBytes=0）。
 * - efficiencyPct = payloadBytes / totalWireBytes * 100（控制包无 Payload 段时效率为 0）。
 */
export function buildPacketHeader(input: PacketHeaderInput): HeaderExplanation {
  const raw = input.opcode.trim();
  const upperSpace = raw.toUpperCase().replace(/\s+/g, " ");
  const norm = normalizeOpcode(raw);

  if (norm === "PFC" || upperSpace === "PFC") return buildPfc(input);
  if (norm === "FCP" || upperSpace === "FCP") return buildFcp(input);
  if (input.medium === "pcie" || isPcieOpcode(raw) || upperSpace.startsWith("PCIE ")) return buildPcie(input);
  if (norm === "CNP") return buildCnp(input);
  if (norm === "SMP" || upperSpace === "SMP MAD") return buildSmpMad(input);
  if (norm === "TCP_SEND") return buildTcp(input);

  if (input.medium === "nvlink") return buildNvlinkPacket(input);
  if (input.medium === "smp") return buildSocketSmpPacket(input);

  if (input.medium === "ib") return buildIbPacket(input);
  if (input.fabric === "uet") return buildUetPacket(input);
  if (input.fabric === "rocev1") return buildRoceV1(input);
  return buildRoceV2(input);
}
