# 贡献指南（CONTRIBUTING）

欢迎为 **Fabric Lab 3D · 互联深潜** 提交 Issue、讨论或 Pull Request！

本项目的定位是**面向 AI Infra / 算子与框架工程师的「因果机理教学沙盒」**——让抽象的拓扑、队列、协议头与流控变成看得见的数据流，而不是替代 ns-3 / HTSim / ASTRA-sim 的逐包高精度工业仿真器。围绕这一定位，我们特别欢迎以下贡献：

- 新的教学关卡、A/B 对比实验、反取巧判分条件；
- 新的协议头字段、Verbs 语义场景、拥塞控制 / 路由策略机理；
- 新的机型拓扑预设、一键生成骨干（Fabric Pattern）或 3D 交互细节；
- 百科手册条目、规范出处核对、仿真 CLI 命令、测试覆盖与性能优化。

---

## 1. 开发环境与常用命令

- **Node.js**：20.19+ 或 22.12+（推荐 Node 22；CI 也使用 Node 22）。
- **浏览器**：支持 WebGL2 的现代浏览器（推荐 Chrome / Edge / Chromium）。

```bash
npm ci                  # 按 package-lock.json 安装依赖
npm run dev             # 启动开发服务器（默认端口 3000，可 npm run dev -- --port 7100 覆盖）

npm run check           # tsc -b 类型检查
npm test                # 运行 36 项协议与关卡单元测试（Vitest，纯 Node 可跑，不依赖浏览器/GPU）
npm run build           # 类型检查 + 生产构建到 dist/

npm run verify          # 三态冒烟、画布非黑、W/D 方向断言、零控制台报错（需先 npm run build）
npm run verify:full     # 全流程浏览器 E2E：36 项真实 UI / Verbs / 任务 / DIY / 百科断言与截图
```

浏览器自检脚本会自动搜索 `CHROMIUM_PATH` 环境变量、本机 Playwright 缓存以及系统 Chrome / Edge。如果都没有，先执行 `npx playwright install chromium`。

---

## 2. 目录与分层约定

```text
src/
  components/            # React HUD（面板、检查器、百科、终端、图表等）
  pages/                 # 路由页面入口
  game/
    boot.ts              # 启动装配（把 SceneManager、SimEngine、GameController 接起来）
    controller.ts        # 游戏状态机与交互编排（任务、编辑模式、Verbs 操作、验收压测）
    engine.ts            # 游戏侧门面封装
    model.ts             # 核心类型定义（Topology / NetworkPolicy / MissionDefinition / ConditionMetric 等）
    contracts.ts         # 跨层接口契约（IGameController / ISimEngine / PacketHeaderInput / HeaderExplanation 等）
    config.ts            # 全局常量与档位参数
    audio.ts             # Web Audio 程序化音效
    storage.ts           # localStorage 进度与拓扑存档持久化
    sim/                 # 纯仿真内核（不依赖 DOM / WebGL）
      topology.ts        # 拓扑构建（createPreset / Builder / applyFabricPattern / layoutTopology / 诊断 / 容量计算）
      engine.ts          # 固定步长仿真内核（链路队列、信用、PFC/ECN/DCQCN、QP 状态机、集合通信）
      cli.ts             # 仿真 CLI（nvidia-smi、lspci、ibstat、ib_write_bw、set ... 等）
    scene/               # Three.js 渲染层（SceneManager / builders / palette / overlays / shaders）
    content/             # 纯数据内容（missions.ts / headers.ts / encyclopedia.ts）
tests/                   # Vitest 单元测试（自带 localStorage/window 桩，可在 Node 直接跑）
scripts/                 # 构建辅助、E2E 自检与 Pages 一键发布脚本
docs/                    # 深度调研报告与 README 展示截图
```

**最重要的架构纪律：**
1. **仿真内核与渲染解耦**：`src/game/sim/` 与 `src/game/content/` 必须是纯逻辑 / 纯数据，不直接访问 `window`、`document` 或 WebGL。单元测试（`tests/*.spec.ts`）在 Node 中用模拟 `scene` 直接驱动 `GameController` 与 `SimEngine`，新增仿真能力应保持这一可测性。
2. **React HUD 不跑在渲染热路径上**：3D 渲染循环由 `SceneManager` 独立驱动，HUD 通过 `useSyncExternalStore` 以约 5 Hz 快照刷新（离散操作立即刷新）。不要把每帧状态塞进 React state。
3. **性能预算意识**：数据块、队列柱、特效使用 `InstancedMesh` 池化与几何合批。新增粒子/模型后请留意 `scene.getStats()` 的 draw calls 与三角形数，并提供 Low / Medium / High 画质下的合理表现。

---

## 3. 如何新增内容

### A. 新增一个任务关卡

关卡定义在 `src/game/content/missions.ts` 的 `MISSIONS: MissionDefinition[]`，接口定义见 `src/game/model.ts` 的 `MissionDefinition`。

主要字段：

| 字段 | 说明 |
| --- | --- |
| `id` / `index` / `title` / `subtitle` | `id` 全局唯一，作为 `localStorage` 进度存档 key（**发布后尽量不要改名已有 id**，否则老玩家存档失联）；`index` 为显示序号 |
| `difficulty` / `tags` | 难度 `1 \| 2 \| 3` 与标签数组 |
| `presetId` / `presetParams` | 初始拓扑预设（`presetId` 必须是 `src/game/sim/topology.ts` 中 `KNOWN_PRESETS` 支持的 id）及覆盖参数 |
| `initialPolicy` | 关卡初始网络 / 机内策略覆盖（`Partial<NetworkPolicy>`） |
| `briefing` / `story` / `goalsText` / `hints` | 简报、背景故事、分步目标文案与递进提示 |
| `referenceSolution` | 人类可读的参考解步骤说明 |
| `knowledge` | 过关后展示的知识点总结 |
| `objectives` | `ObjectiveCondition[]` 通关条件数组 |
| `validation` | `ValidationProfile` 验收压测配置 |
| `costBudget` | 可选预算上限（配合 `val.costCredits` 等指标做造价约束） |

#### `ObjectiveCondition` 的前缀与 `scope` 必须严格对应

`metric` 是 `src/game/model.ts` 中封闭的联合类型 `ConditionMetric`，对应关系为：

| `metric` 前缀 | `scope` | 常用 `op` / `target` | 数据来源与注意事项 |
| --- | --- | --- | --- |
| `policy.*` | `policy` | 布尔项用 `op: '=='`，`target` 为 `1`（开）或 `0`（关） | 实时读取当前策略配置 |
| `flag.*` | `flag` | `op: '>='` 或 `'=='`，`target: 1` | 引擎里程碑标志（如 `flag.smSweepDone`、`flag.verbsCleanWriteImm`、`flag.qpBothRts`） |
| `val.*` | `validation` | `'>='` / `'<='` | **只有点击「运行验收压测」完成对应 `validation.kind` 压测后才会写入**；光改策略不跑验收不会刷新 `val.*` |
| `live.*` | `live` | `'>='` / `'<='` | 实时运行指标（如 `live.goodputGBs`、`live.jainFairness`） |

`validation`（`ValidationProfile`）的 `kind` 可选值：`'none' | 'p2p' | 'gdr-pair' | 'incast' | 'permutation' | 'collective' | 'fail-slow' | 'verbs'`，另可配置 `label`、`messageMb`、`algo`、`durationRealSec`（加速压测真实秒数，通常 5–7 秒）。

如果需要全新的度量指标（不在现有 `ConditionMetric` 内），需要依次扩展：`model.ts` 的 `ConditionMetric` 联合类型 → `contracts.ts` 的 `ValidationMetrics` / 对应状态结构 → 引擎采样与 `runMissionValidation()` 写入逻辑 → 前端展示。

#### 新增关卡必须同步补充单元测试（硬性要求）

`tests/missions.spec.ts` 会**遍历 `MISSIONS` 中的每一个关卡**执行两条强制断言：

1. **初始基线不可直接通关**：载入后不做任何修改直接 `runMissionValidation()`，不能得到 `victory`；
2. **参考解可拿星通关**：调用测试文件内的 `applyReferenceSolution(c, e, m.id)` 后再次验收，必须进入 `gameover` 且 `outcome === 'victory'`、`stars >= 1`、写入通关记录，关闭结算框后仍能继续调优。

因此新增关卡时，**务必在 `tests/missions.spec.ts` 的 `applyReferenceSolution` 中添加对应 `m.id` 分支**，把你在 `referenceSolution` 文案里写的人工操作翻译成真实的 controller / engine 调用。

同时建议为高优先级约束补充**反取巧测试**（参考文件里 M4「关 PFC 规避暂停必失败」、M5「无重排盲目喷洒必失败」的写法），确保玩家不能靠钻判分空子过关。

---

### B. 新增或修改协议报文字段

报文解剖器的数据构造函数是 `src/game/content/headers.ts` 的：

```ts
buildPacketHeader(input: PacketHeaderInput): HeaderExplanation
```

- 输入 `PacketHeaderInput` 与输出 `HeaderExplanation` / `HeaderSegment` / `HeaderField` 的类型定义在 `src/game/contracts.ts`（第 260 行附近）。
- 每个协议层用文件内的 `seg(name, bytes, layer, color, fields, highlight?)` 帮助函数构建，颜色统一取自 `C` 色板常量，保持视觉上同一层同一色。
- `bytes` 为该协议头的**真实字节数**（支持按需按 MTU / MPS / 扩展头参数计算），各 `segment.bytes` 之和应等于 `totalWireBytes`，`headersBytes` + `payloadBytes` 应与之一致，`efficiencyPct` 保持自洽。
- 字段的 `note` 用来写「工程含义 / 为什么重要」（例如什么情况下该字段触发门控或丢包），而不只是字段名翻译。
- 改完后**检查并更新 `tests/protocol.spec.ts` 中 IB / RoCEv1 / RoCEv2 / CNP / PFC 的字节布局断言**。协议红线示例：RoCEv2 目的 UDP 端口恒为 `4791`、UDP 头后直接是 BTH（不插 GRH，除非显式建模特殊封装）；BTH 固定 12 字节、RETH 16 字节、Immediate 4 字节等，均以规范和现有测试为准。

若要新增 verbs 操作码，需同步检查：
1. `src/game/model.ts` 的 `VerbOpcode` 联合类型；
2. `src/game/content/headers.ts` 的 `OPCODE_LABELS` 与 `OPCODE_SUPPORT`（注意：`TCP_SEND` 是 Socket 对照项，**不属于 verbs**，不要加进 `RC`/`UC`/`UD` 的支持数组）；
3. `src/game/sim/engine.ts` 的 verbs 发送、RQ 消耗与 CQ 语义分支；
4. 如支持对应 perftest 命令，同步 `src/game/sim/cli.ts` 与 `encyclopedia.ts` 中的命令说明。

---

### C. 新增拓扑预设或 DIY 一键骨干

代码里有**两套不同机制**，贡献前先选对：

#### 1）固定机型预设 `presetId`（如 `hgx-h100-single`、`dual-socket-pcie-8`）

需要改 3 处：

1. `src/game/sim/topology.ts`：把新 id 加进 `KNOWN_PRESETS`（如有旧名映射可加到 `PRESET_ALIASES`），并在 `createPreset(presetId, params)` 的 `switch (canonical)` 中实现构建分支（可复用文件内的 `Builder`、内部服务节点构建辅助函数，最后确保坐标布局经过 `layoutTopology`）。
2. `src/game/content/missions.ts`：在 `PRESET_CATALOG` 注册 `{ id, name, category, description, defaultParams }`（文件注释约定：`id` 必须与 `createPreset` 支持的集合一致）。这样它会出现在「预设生成」弹窗中。
3. （可选）`src/components/presetData.ts`：若希望它出现在标题页的快捷直达卡片，在 `QUICK_SCENE_CARDS` 添加卡片。注意当前是 2 列 × 3 行共 6 张卡的布局，增删请同步检查标题页排版。

#### 2）一键生成骨干 `TopologyPattern`（如 `clos`、`rail-clos`、`dragonfly`）

这是搭建面板「一键生成」和控制器 `controller.applyFabric(pattern, options)` 使用的骨干模式，需同步 3 处：

1. `src/game/model.ts`：扩展 `TopologyPattern` 联合类型；
2. `src/game/sim/topology.ts`：在 `applyFabricPattern(...)` 中实现该 pattern 的设备、链路与策略生成；
3. `src/components/BuildPanel.tsx`：在顶部 `PATTERNS` 数组中添加 `{ value, label, hint }` 下拉项。

完成后请写单测验证：`controller.applyFabric(pattern, { oversubscription, speedGbps })` 返回 `{ ok: true }`，且生成拓扑在 `validateTopology(topology)` 下满足预期的连线与容量不变量（测试参考 M8 中 `rail-clos` 的写法）。

---

### D. 百科手册（硬件图鉴）与仿真 CLI 命令

- **百科条目**：在 `src/game/content/encyclopedia.ts` 的 `ENCYCLOPEDIA_SECTIONS: EncyclopediaSection[]` 中添加小节。`blocks` 支持 `specs`（4 项核心参数卡）、`figure` + `caption`（精致内联 SVG 矢量插画与图注）、`paragraphs`、`bullets`、`table`、`callout`（`tone: 'red' | 'amber' | 'cyan' | 'violet' | 'green'`）、`code` 混排；**请勿新增 `ascii` 字符画块**（已有字符画已全部替换为 SVG 插画，`tests/encyclopedia.spec.ts` 有断言）。`sources` 请填写真实可访问的规范、论文或官方文档链接，标注章节出处；`related` 填写 2–5 个真实存在的章节 ID 供读者一键跳转（测试会校验无死链）。
- **插画组件**：百科 SVG 插画位于 `src/components/figures/`，统一 `viewBox="0 0 720 340"`，根组件 `EncyclopediaFigure({ id })` 按 ID 分发。所有 `<defs>` 内的渐变与 `<marker>` 必须用 `useId()` 生成唯一前缀（测试会同时渲染全部 17 张图检查全局无重复 `id` 且 `url(#)` 引用可解析）。保持「少即是多」：清晰几何面 + 细描边 + 两侧引线标注，最小字号 ≥10px，标注文字不压线不重叠。
- **新增硬件类别时**：若新增 `DeviceKind`，需同步更新 `src/game/content/hardwareIds.ts` 的 `HARDWARE_SECTION_ID_BY_KIND` 映射、撰写对应的「硬件图鉴」专章与 SVG 解剖图，并在 `tests/encyclopedia.spec.ts` 的 `DEVICE_KINDS` 列表中补充。右侧设备检查器会自动根据该映射显示「硬件图鉴 · 结构解剖与原理」直达按钮。
- **仿真 CLI**：在 `src/game/sim/cli.ts` 的 `executeCliCommand(engine, command)` 实现命令解析与输出，并在 `src/game/content/encyclopedia.ts` 的 `GAME_TERMINAL_COMMANDS` 登记 `{ cmd, desc }`（终端 `help` 与快捷命令列表同源）。
  - **红线**：`GAME_TERMINAL_COMMANDS` 前 8 条必须是**只读巡检命令**（终端侧栏直接点击执行，不能改变策略状态）。
  - `tests/missions.spec.ts` 会遍历执行所有 `QUICK_COMMANDS` 断言不抛异常，新增命令请保证无拓扑/无 QP 等边界状态下也不崩溃。

### E. 爆炸拆解（Exploded View）分层约定

爆炸拆解复用 `src/game/scene/builders.ts` 的同一批 `PartBucket` 几何代码，通过 `setLayer('<layerKey>')` 把每个物理零件归入对应层，`buildExplodedLayers(variantKey, fabric)` 在捕获模式下产出按层分桶的几何体（正常 `buildVariantGeometry` 不开启捕获、零额外三角形开销）。改建模或加分层时务必遵守：

1. **key 与顺序契约**：每个变体的层 `key` 与从下到上顺序必须与 `src/game/content/explodedParts.ts` 中 `EXPLODED_LAYER_KEYS_BY_VARIANT` 完全一致（右侧部件列表按它渲染）；新增内部隐藏件（如交换机拆开后才露出的主板/ASIC）必须完全包在现有壳体实心体内，保证 `tests/exploded.spec.ts` 的**合拢包围盒 0 误差等价断言**通过。
2. **部件知识库**：新增层时在 `explodedParts.ts` 的 `SPECS`（或 `IB_SWITCH_OVERRIDES` / `ETH_SWITCH_OVERRIDES`）补齐 `name`/`summary`/`detail`/`tip`/`sectionId`/`keyword`/`accent`。`keyword` 必须真实出现在 `sectionId` 对应百科章节的**正文段落或列表项**里（`detail` 和 `tip` 支持 `**加粗**` 与 `` `代码` `` 内联格式），`tests/exploded.spec.ts` 会逐条校验，防止「百科定位」按钮跳过去找不到高亮段落。
3. **交互状态**：开关状态由 `GameController.explodeState` 管理并通过 `SceneUiState` 每帧传给 `SceneManager` 做平滑插值（合拢动画保持 `deviceId` 直到 `explodeCur` 归零）；切换硬件、切换编辑模式或重载拓扑会自动复位爆炸态。

### F. 流量颜色与图例约定（按流着色）

- **业务数据流按流分色**：仿真分组 `FlowGroup.color` 是纯展示属性（**严禁在仿真逻辑里读 `.color` 做业务判断**），新流通过 `nextFlowPaletteColor()` 选取当前活跃流中用得最少的调色盘色，保证并发点对点流颜色不同；`SimEngine.getRenderState().flowVisuals` 每约 0.2s（或增删流量强制刷新时）向 3D 层输出活跃流的颜色与有序 `pathLinkIds`。
- **3D 渲染分工（玻璃数据通道 + 主粒子）**（`SceneManager.ts` 的 `rebuildFlowTrailSlot` / `updateFlowTrails`）：
  - `heatmapMode === 'flow'`（默认）时隐藏旧的逐链路 `flowMesh` 叠加光带与业务流散点数据块（`t.flowId.startsWith('flow-')` 的 `data`/`tlp`/`nvlink`/`dma` token 不绘制），改由 `flowTrailPool`（12 槽位池化复用，单流只画 1 条，非单流最多画 6 条并优先 `p2p`/`verbs`）为每条可见流画一根端到端连续的 `TubeGeometry` 玻璃通道管，并在 `segMap` 中记录每条物理链路对应的曲线弧长区间 `u0..u1` 与方向 `ab`。
  - **玻璃管材质**：自定义 `ShaderMaterial`（`FrontSide`、`depthWrite: false`、`NormalBlending`），片元里用 `pow(1 - |N·V|, 2.2)` 计算菲涅尔项——边缘 rim alpha 高（清晰轮廓）、管中心 alpha 低（看得清管内粒子），叠加两道高光条纹（`spec`）呈现玻璃质感；`uColor` 为流色，`#include <colorspace_fragment>` 保证与 UI 色一致。不要改回 `DoubleSide` 或无光照纯色低透明（会变成扁带或全景隐形）。
  - **安全净空路径点（严禁钻进机箱/交换机）**：沿 `pathLinkIds` 从 `srcId` 推出有序节点序列 `nodeRts`；物理顶面 `deviceTopY(rt)` 由 `fanAnchors`（`a.y + 0.22`）与机身/顶盖高度取最大值得出（**不要用 `labelY` 当物理高度**，它只是浮动标签高度）。纯机内节点放在 `deviceTopY + channelRadius + 0.42`（贴板低飞）；邻接外部交换机的机内边界节点（如出口 NIC）抬到 `>= 3.3`（越过服务器顶框 `2.48`）；外部交换机节点放在 `deviceTopY + channelRadius + 0.72`。相邻节点间用控制点更高的二次贝塞尔采样（凸组合保证曲线高度不低于端点），再用 `'centripetal'` `CatmullRomCurve3` 平滑。
  - **并行分道的世界坐标不变量**：非单流时每个槽位加**恒定世界偏移** `(offX, offY, offZ)`（只与 `slotIdx`/`visCount` 有关，**绝不随局部切线旋转**——旋转偏移会在多流汇入同一 Spine 时把车道拧到一起）。因为同一共享链路的端点 `nodePts` 相差常量向量，共享该链路的所有流的管段互为平行平移副本，天然并排分道。
  - **主粒子与配件**：`particleGroup` 含 `ball`（`heroSphereGeo`，亮白偏流色）与 `halo`（径向渐变 `CanvasTexture` 的 `THREE.Sprite`，柔光晕，不用 `BackSide` 球壳以免变成硬边圆片）。相位 `cycleT` 前 `travelSec`（`5.5~12s`）对应 `u: 0→1`（前 0.35s 淡入放大），随后 `0.9s` 在 `u=1` 做 `1 + 0.55*sin(pi*p)` 到达脉冲（保留 `cycleT` 推进模型以便测试直接写 `s.cycleT` 定位球）。每帧积分 `cycleT += dtReal * ui.particleFlowScale * speedFactor`（`particleFlowScale` 由 `controller.render()` 写入：仿真暂停/暂停菜单为 `0`、否则 `timeScale`，所以手动暂停优先冻结一切）。门环（`flowGatePool`，torus 按切线定向）画在两端管口（`portal`）与每个中间节点（`hop`），`risers` 从 `deviceTopY` 连到门环下沿（`flowRiserPool` 圆柱），管内中心线放 `flowArrowPool` 小箭头指方向。
  - **拥塞耦合速度模型（`src/game/scene/channelCongestion.ts` 纯函数 + 场景迟滞）**：根据 `s.segs`（每段链路在曲线上的弧长区间 `u0/u1`、方向 `ab`、两端设备名）找到小球当前所在段，调 `computeSegmentPace` 得到目标 `factor` 与 `kind`（`none/pfc/credit/queue/down`）：RoCE PFC 只在本流 `fv.priority`（`FlowVisualInfo.priority`，来自 `Flow.prio`）命中当前方向 `pausedPrioritiesAb/Ba` 时触发（无 `pausedPriorities` 列表时回退 `abPaused`），IB 在 `credits ≤ 1%` 给 0、`<35%` 线性节流，高 `util`/队列 `qMb` 连续降速，链路 `status !== 'up'` 停住/闪烁。速度平滑 lerp（刹车快、加速慢），`targetFactor === 0` 且 `speedFactor < 0.012` 时直接清零保证位置严格不变。场景层再加 **`pfcHoldTimer`（`0.85s`）迟滞保持**（当前段每次观察到 PFC 即刷新计时器，避免 XOFF/XON 震荡导致球抖动）。被卡时 `s.alertAmt` 平滑上升，驱动玻璃 `ShaderMaterial` 的 `uAlertPos / uAlertColor / uAlertAmt / uAlertRadius` 在管身球周围渲染一圈高斯衰减警示光带（PFC 用 `C_PFC` `#fb4d6d`、down 用 `C_DROP`、信用/队列用 `C_AMBER`），同时球心与光晕转为警示色呼吸闪烁。槽位 `0` 的实时状态写入 `this.heroTelemetry`，通过 `getHeroParticleTelemetry()` 由 `controller.rebuildSnapshot()`（0.2s 节流）采样进 `UiSnapshot.heroParticle`，`SoloFlowPathCard.tsx` 据此渲染 `data-testid="hero-particle-status"` 状态卡与「● 小球在此」链路高亮。
  - **反馈包沿通道滑行**：`computeTokenWorldPos` 对 `activeTrailsByFlowId` 中可见流的非隐藏 token 用 `segMap` 把 `(linkId, progress)` 映射到 `curve.getPointAt(u)`（反向包自动 `1 - p`），所以打开「ACK / 信用包」后 ACK/FCP/CNP 会沿着玻璃管反向飞回去。
  - **点管道选流与最近命中**：`handleClickAt` 中先算 `pickTokenAt`，再在同一 NDC 射线上分别求最近的可见设备代理距离 `devDist` 与最近的可见玻璃管距离 `chDist`——当 `chDist <= devDist + 0.05` 时调用 `onFlowChannelClick(flowId)` → `controller.toggleSoloFlow(flowId)`。这点很关键：管道悬在交换机上方，若沿用旧的“设备优先不看距离”，点击管道会被下方交换机代理盒抢走。
  - **跟随粒子镜头**：`ui.followSoloParticle && ui.soloFlowId` 时关闭飞行插值（`flightActive = false`），镜头位置向 `particlePos + (8.5, 7.2, 10.5)`、观察目标向 `particlePos + tangent * 1.8` 平滑 lerp（优先于静态单流自动取景）；退出单流/停止流量/重载拓扑时 `controller` 自动把 `followSoloParticle` 复位为 `false`。
  - **圆点流渲染模型（一根细线 + 线上圆点，当前正式视觉）**：`flowTrailPool` 每槽位 `mesh` 是细 `TubeGeometry`（`MeshBasicMaterial({ vertexColors: true })`，半径非单流 `0.042~0.055`、单流 `0.075~0.095`，**必须 `flowTrailGroup.add(mesh)` 挂载到场景图**，否则 `mesh.visible=true` 也不会渲染），不生成门环/竖线/箭头（对应 InstPool 空转 `count=0`）。圆点统一放进共享 `this.flowDotMesh`（一个 `InstancedMesh`，单 draw call），每槽 `dotU` 数组按各段 `segFactor` 推进并对 `1` 取模循环绕回；拥塞染色通过线体 `color` 顶点属性按 `u` 命中 `s.segs` 区段局部混入警示色（`lineColorDirty` 控制空闲零更新）。细线拾取用独立未挂载的加粗代理 `s.pickMesh`（`radius 0.6`），点击圆点用 `raycaster.intersectObject(flowDotMesh)` 的 `instanceId` 查 `flowDotFlowIds` 映射到 `flowId` → `onHeroParticleClick` → `controller.inspectFlowPacket` 抓真实包。点击线段代理则 `onFlowChannelClick` 进单流。
  - 热力图模式（`utilization` / `queue` / `pfc` / `ecn` / `credit`）仍使用 `flowMesh` 链路色阶光带；物理线缆在 `flow` 模式下统一染深灰蓝底色。
  - **IB 未分配 LID 的展示约定**：`lid === 0xffff`（SM 未运行）属于正常上电 `INIT` 态，`DeviceMetric.hasError` 为 `false`、`smReady` 为 `false`，拓扑校验 `lid-unassigned` 为 `warn`（不要改回 `error` 或红 `ERR` 徽标）；3D 标签显示琥珀色 `待SM`，右栏提示运行 SM 扫描。
- **控制反馈包与反馈层**：常规 ACK（`ack`）与 IB FCP 信用返还（`fcp`）数量极大，受 `layerVisibility.feedbackPackets` 开关控制（默认 `false` 隐藏，避免绿色碎块噪声）；`PFC`（`pfc`）、`CNP`（`cnp`）、`SM` 管理包不受该开关影响，保留固定协议语义色。`soloFlowId` 非空时只画这一条流的轨迹与它的数据包/反馈包（开启 `feedbackPackets` 时仅放行 `soloFlowLinks` 路径链路上的通用 FCP/ACK 包）。右侧「单流逐跳路径」清单（`src/components/SoloFlowPathCard.tsx`）读取快照 `soloFlowPath`（由 `GameController.buildSoloFlowPath()` 从 `flowVisuals` 有序 `pathLinkIds` 串接节点并附方向利用率/队列/PFC 指标），仅在 `soloFlowId` 非空时构建，无聚焦流时为零开销。
- **选中与悬停反馈（本体自发光，禁止地面圆圈）**：选中硬件通过 `bodyGlowGroup`（贴合 `variant` 几何的 BackSide 外层辉光 + FrontSide 微弱表面光泽，均用共享缓存几何与共享材质，切换 variant 时才重建包装 mesh）让硬件自身柔和泛光，并在 `updateDeviceInstances` 中提亮实例色；悬停仅做实例色轻微提亮。`selectRingPool` 不再绘制选中地面圆环，`hoverPool` 不绘制地面悬停环——严禁再画任何位于机箱底板上的选中/悬停圆圈或方框。
- **门环/曲线与 `segMap` 弧长映射**：`rebuildFlowTrailSlot` 在每个跳节点的 `nodePts` 位置以及每段二次贝塞尔采样点构建 `CatmullRomCurve3`，并用 `curve.getLengths(divisions)` 把各节点在 `pts` 中的索引换算为**物理弧长分数** `u`；`segMap` 的 `u0/u1` 就是每段物理链路两端节点的弧长位置，`computeTokenWorldPos` 用 `curve.getPointAt(u)` 让反馈包沿玻璃通道精确滑行，`hopGates` 的环位置也取自 `curve.getPointAt(u)`（与渲染出的 `TubeGeometry` 完全同心）。

### G. 新增设备外观或 3D 交互

- 设备类别、链路介质定义在 `src/game/model.ts`（`DeviceKind`、`LinkMedium`），前端中文标签与颜色映射在 `src/components/format.ts` 及 `src/game/scene/palette.ts`。
- 所有三维外观在 `src/game/scene/builders.ts` 中通过 Three.js 几何体与程序化 CanvasTexture 构建，并在 `SceneManager.ts` 接入拾取（raycast）、标签与合并渲染。
- 新增可交互对象时，请同步处理鼠标悬停提示、单击选中与右侧「检查」面板详情，并在 `verify-full.mjs` 或单测中补充可验证断言。

---

## 4. 数值口径与协议红线（写内容前必读）

为避免误导学习者，本项目统一遵循以下约定：

1. **单位十进制**：`GB/s` 为十进制字节速率（`10^9 B/s`），`Gb/s` 为十进制比特速率（`10^9 bit/s`）。例如 400 Gb/s 单向线速 = 50 GB/s。
2. **单向 vs 双向口径先对齐**：NVLink 标称带宽常是双向合计（如 H100 NVLink4 单向 450 GB/s、双向合计 900 GB/s），与 PCIe / 网络对比时务必注明是单向还是双向、载荷还是线速。
3. **多口径吞吐不混用**：集合通信同时展示 `algbw`（算法带宽）、`busbw`（总线带宽）与 `wire`（线上字节速率）；NVLS / SHARP 开启后 `busbw` 是逻辑归一化带宽，可能超过物理链路速率——UI 上需保留相关说明。
4. **RDMA 队列红线**：纯 `RDMA Write` 不消耗接收端 WQE、不产生接收端 CQE；只有带 Immediate 的 Write 或 Send 才消耗 RQ WQE。RQ 无预投递 WQE 时收到 Send 会触发 RNR NAK 与重试。
5. **拥塞与无损因果关系**：ECN / DCQCN 应当早于 PFC 触发；只开 PFC 不开 ECN 虽能避免丢包，但会引入队头阻塞与拥塞扩散。若设计「关 PFC 也能过无损关」这类取巧路径，请在测试里堵住它。
6. **教学缩放诚实标注**：仿真对传播延迟和毫秒级超时做了视觉放慢/压缩以便肉眼观察；新增阈值或加速系数时，请在 UI 文案或说明中保持尺度透明，不夸大成精确物理时序。

---

## 5. 素材与版权红线

本项目代码与原创文档采用 [MIT License](./LICENSE) 发布（详见 [CREDITS.md](./CREDITS.md)）：

- **禁止提交第三方 3D 模型（GLB/OBJ 等）、商业硬件实拍照片、厂商 Logo 图片、外部字体文件或商业音频素材**。全部 3D 外观、纹理与音效应保持代码程序化生成，保证仓库零外部素材版权风险、开箱即玩。
- NVIDIA、NVLink、InfiniBand、RoCE、ConnectX、Spectrum 等商标名称仅可在文字与教学标签中指代对应技术规范，不绘制或贴附官方商标图形。
- 引用规范或论文图表的结论时用自己的语言总结并附链接出处，不整段复制受版权保护的原文或扫描图。
- 提交 PR 即表示你同意相关贡献以仓库的 MIT License 开源。

---

## 6. Pull Request 流程与 Checklist

1. 从最新 `main` 切出特性分支，例如 `feat/mission-pfc-watchdog`、`fix/roce-vlan-byte-strip`。
2. Commit 信息遵循仓库现有的 Conventional Commits 风格：`feat:` / `fix:` / `docs:` / `test:` / `refactor:` / `chore:`。
3. 提交前本地自检：

   - [ ] `npm run check` 类型检查通过
   - [ ] `npm test` 全部单元测试通过（新增关卡已补 `applyReferenceSolution` 分支）
   - [ ] `npm run build` 生产构建通过
   - [ ] 若改动了 UI、3D 场景、交互或 CLI，已跑过 `npm run verify` 与 `npm run verify:full`（保持 0 控制台错误、0 HTTP 404）
   - [ ] 新增协议/规范结论附有规范或论文出处链接，带宽口径（单向/双向、GB/s vs Gb/s）已核对
   - [ ] 未引入任何第三方模型、Logo 图片、字体或音频素材

4. PR 正文会自动套用仓库的 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md)，请按模板写清楚：**解决什么问题 / 教什么概念** → **依据哪份规范或论文** → **数值阈值怎么定的** → **自测结果**（附 1–2 张 3D 场景截图或压测指标截图非常欢迎）。

### 反馈 Issue

仓库提供了两个结构化 Issue 模板（在 GitHub 点 **New issue** 即可选择）：

- **Bug 报告**：带场景下拉选择与复现步骤表单。若涉及拓扑、流量或策略异常，请按模板说明从左侧「搭建 → 保存 / 导入 / 导出」导出**拓扑 JSON** 附在 Issue 里（JSON 内已包含 `policy` 策略参数），维护者可直接用「导入 JSON」还原现场；若属于协议语义争议，请填写「协议 / 硬件机理依据」。
- **新实验 / 新协议场景 / 新功能提议**：引导写清「一句话核心机理」、交互与可视化设想以及规范/论文出处。

---

## 7. README 展示图与在线版本发布（维护者参考）

- README 的展示截图原文件放在 `docs/screenshots/`（1600×900 PNG）。
- 为了让 GitHub 仓库页的 README 稳定显示图片（避免 `raw.githubusercontent.com` 在并发加载大图时偶发 `503` 触发浏览器 `ERR_BLOCKED_BY_ORB`），`scripts/deploy-pages.mjs` 会把 `docs/screenshots/` 同步复制到 Pages 站点的 `/screenshots/` 目录；README 中统一用 `https://tkis1ove.github.io/fabric-lab-3d/screenshots/<文件名>.png` 完整地址引用（GitHub 会自动经自家 Camo 代理输出）。
- 维护者更新在线试玩版只需在本地运行：

  ```bash
  npm run deploy:pages
  ```

  该脚本会自动构建并把 `dist/` 与 `docs/screenshots/` 推送到 `gh-pages` 分支，不会切换或改动本地工作分支。
