# Fabric Lab 3D · 互联深潜

[![在线试玩](https://img.shields.io/badge/🎮_在线试玩-GitHub_Pages-38f2d0)](https://tkis1ove.github.io/fabric-lab-3d/)
[![CI](https://github.com/Tkis1ove/fabric-lab-3d/actions/workflows/ci.yml/badge.svg)](https://github.com/Tkis1ove/fabric-lab-3d/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

> 🎮 **免安装在线试玩（GitHub Pages）**：<https://tkis1ove.github.io/fabric-lab-3d/> （本地执行 `npm run deploy:pages` 即可一键更新）

面向 AI Infra / 算子与框架工程师的 **3D 交互式网络拓扑与通信协议实验室**。把 PCIe、NVLink/NVSwitch、RDMA Verbs、InfiniBand、RoCEv2（PFC/ECN/DCQCN）、GPUDirect RDMA、NCCL 集合通信、PXN、NVLS/SHARP 以及 UEC 1.1 / UALink 等前沿标准，做成能拆解硬件、能连线、能发包、能注入故障、能抓包解剖的立体沙盒。

适合熟悉算子 / 训练框架、但对网络硬件与协议缺少实机触感的工程师：在这里你可以把抽象的 QP、LID/GID、PFC 反压、Rail 分组、NCCL 通道变成眼前看得见的数据流。

| 标题页 · 实时数据中心全景 | RDMA Verbs 建连与报文字节解剖 |
| :---: | :---: |
| ![标题页全景](./docs/screenshots/01-title.png) | ![RDMA Verbs 报文解剖](./docs/screenshots/03-verbs-packet.png) |
| **RoCEv2 PFC / DCQCN 拥塞风暴** | **单机 HGX 与 NVLS 集合通信** |
| ![PFC 拥塞与 DCQCN](./docs/screenshots/04-m4-congestion.png) | ![HGX NVLS 集合通信](./docs/screenshots/02-hgx-nvlink.png) |

**动手研习之路（Learn by Doing）· 不用先读百科：从一块 GPU 起步，一课只学一个组件，做会一课点亮一页百科图鉴**

| 第 1 课：画面里只有一块 GPU（教练卡一两句引导 + 金色信标，手动操作或点按钮均可过关） | 亲手拆开 GPU 找到 HBM 显存层 |
| :---: | :---: |
| ![第 1 课单 GPU 起步](./docs/screenshots/12-learn-single-gpu.png) | ![拆解 GPU 学 HBM](./docs/screenshots/13-learn-gpu-exploded-hbm.png) |
| **学习地图：11 课循序进阶，也可自由跳课** | **学完自动点亮百科：心得置顶、原文变选读、目录标「✓ 已实践」** |
| ![研习学习地图](./docs/screenshots/14-lesson-map.png) | ![百科实践掌握点亮](./docs/screenshots/15-handbook-practice-mastery.png) |

**彩色流线 + 线上圆点流 · 一条专属色细线，光珠沿线从源流向目的，一看就懂数据怎么流**

| 单流彩色流线与圆点流（干净细线，无多余环框/杂饰） | 「跟随粒子镜头」跟拍光珠沿流线移动 |
| :---: | :---: |
| ![单流彩色流线](./docs/screenshots/07-flow-line-solo.png) | ![跟随流线圆点镜头](./docs/screenshots/08-flow-line-follow.png) |

**多流并行：不同点对点流专属色细线，共享链路自动并排分道不重叠，左栏颜色图例一一对应**

![多流并行彩色流线](./docs/screenshots/09-multiflow-lines.png)

**拥塞反压直接演成堵车：真实 PFC XOFF 触发时，受阻线区段局部染成 PFC 珊瑚红、光珠变红停住排队，解除后加速冲出**

![PFC 反压堵车实测](./docs/screenshots/10-line-pfc-backpressure.png)

**逐硬件图鉴百科 · 12 篇专章与原创 SVG 结构插画（点 3D 硬件即可直达对应专章）**

![硬件图鉴百科](./docs/screenshots/05-hardware-guide.png)

**硬件爆炸拆解（Exploded View）· 按物理层拆开 3D 硬件，逐层点选学原理、直达百科高亮段落**

![硬件爆炸拆解](./docs/screenshots/06-exploded-gpu.png)

**抓包与封装按真实介质说话 · 机内 PCIe 流抓出 MWr TLP（不套 IB 头），路径绕 CPU0 一眼可见，点击通道里小球即可抓包**

![机内 PCIe TLP 抓包与路径可视化](./docs/screenshots/11-pcie-tlp-packet.png)

> 完整 13 章背景调研与规范出处见：[AI-Infra 网络与互联调研报告](./docs/AI-Infra-网络与互联调研报告.md)。

## 游戏目标与玩法

- **动手研习之路（Learn by Doing，11 课循序进阶）**：彻底告别“先啃完百科长文才能开始玩”。标题页第一主入口「从一块 GPU 开始」，第 1 课画面里**只有 1 块 GPU**，随后逐课叠加 PCIe 连线、CPU/DRAM 绕路与 ACS、PCIe Switch、NIC/HCA、Leaf 交换机、IB SM/LID/LFT、Leaf-Spine 多跳、PFC/ECN/DCQCN 拥塞控制、RDMA QP/Verbs 到 NCCL NVLS。每课只生成当前所需极简拓扑，镜头自动对焦目标硬件，上方悬浮金色小菱形信标（不画地面圈）；底部浮动「教练卡」每步只有一两句人话提示并内嵌操作按钮，**自己手动在 3D 或面板里操作同样判定过关**（条件全部读取真实仿真状态），永远支持跳过本步、重学本课、学习地图自由跳课或一键退出自由探索。每通关一课弹出「实践毕业」心得卡，并把对应百科章节写入 `localStorage` 持久化的 `practiceMastery`：百科目录出现绿色「✓ 已实践」徽章，章节顶部展示你亲手验证的要点卡片、提示原文为选读（未点亮的硬件章节也提供「去动手掌握本章」直达按钮）。顺带修正了 IB 仿真门禁一致性：SM 未就绪（无有效 LID/LFT）时跨机新数据流在寻路入口即被拦截并明确提示运行 SM，不再绕过 LFT 直接发包。
- **8 个递进任务关卡**：从单机 PCIe P2P 门禁、GPUDirect RDMA 路径、RDMA QP 建连与 RNR/权限错误，到 PFC/DCQCN 拥塞、ECMP 哈希碰撞、Fail-slow 慢链路诊断、在网计算（NVLS/SHARP），最后到预算约束下 DIY 32 GPU 骨干网络。
- **自由拓扑沙盒**：添加/拖拽/连接 GPU、CPU/RC、PCIe Switch、NVSwitch、HCA/NIC、IB/以太网 Leaf/Spine、存储、Subnet Manager；一键生成 Clos、Rail-Clos、Rail-only、三层 Fat-tree、Dragonfly、Torus、背靠背拓扑；支持撤销/重做、本地多存档、JSON 导入导出；连线时有固定悬浮源提示与 A→光标 3D 预览线，选中已有链路可直接改速率（也可在右侧链路检查改），制式混接体检项提供一键局部统一修复。
- **RDMA Verbs 实验台**：真实模拟 `PD/MR/QP/CQ`、权限多重闸门、`RESET→INIT→RTR→RTS`、OOB / RDMA-CM 名片交换、WQE/DBR/UAR Doorbell、Inline、纯 Write 不消耗接收 WQE、Write+Imm 的 `imm_data`、RNR/超时/访问权限重试、QP `ERR` 冲刷与恢复、手动/自动/事件 CQ 与 CQ Overrun。
- **报文解剖器**：**点击玻璃通道里发光的小球**或在协议栈点「捕获该流真实数据包」即可抓一个真实在途包并自动切到「实时飞行包」详情（支持镜头跟随）；手动组包支持 IB / RoCEv1 / RoCEv2 / CNP / PFC / PCIe TLP / NVLink / UET 报文，并按**流路径上的真实链路介质**构造预览（纯 PCIe 机内流显示 MWr TLP 而非 IB 帧；跨机流可切换「机内 PCIe 段 TLP ↔ 网络段 IB/RoCE」对比封装变化）。字节条自适应换行不溢出，字段值列不挤压，手动组包点击字节段也能点亮「解剖报文」里程碑。
- **逐硬件图鉴百科**：11 种硬件（GPU、CPU/NUMA、PCIe Switch、NVSwitch、HCA/NIC、NVMe 存储、IB Leaf/Spine、RoCE Leaf/Spine、Subnet Manager）与线缆/光模块介质各有独立专章，配**原创精致 SVG 硬件结构插画**（引线标注部件与参数）、核心参数卡、数据面/控制面旅程、游戏内实验指南与规范出处；在 3D 中点选设备可一键跳转对应专章，支持全文检索、章内目录与相关章节互跳。
- **硬件爆炸拆解（Exploded View）**：所有硬件均可分层悬浮拆开——GPU 拆出 PCB/封装中介层/HBM/Die/Stiffener，CPU 拆出插槽/基板/IHS/DIMM 阵列，网卡拆出 PCB/去耦时钟/主控 ASIC/OSFP 光笼，交换机更会把平时藏在壳内的交换主板与 ASIC 散热模组一起掀开。支持程度滑块（10%–100%）、3D 点击零件层、层标签与部件列表三处同步选择；合拢时与组装态严格几何重合。
- **新手体验与试玩回归打磨**：预设弹窗全中文参数标签（原始 JSON 收进折叠的高级项）；关卡标题序号去重；「导览」在非教学拓扑时会先弹确认避免误覆盖沙盒，第 3 步按真实机制区分 ACS 机内 P2P 门禁与跨机 GDR 并提供一键切换按钮；M3 进关自动落到任务顶部与 Verbs 面板、IB 未分配 LID 显示琥珀色「待SM」提示而非红色 ERR（正常上电待初始化状态）、A/B 端默认同轨配对、QP 卡状态条只读与迁移按钮分离；M4 等任务首屏直接展示验收按钮与实时目标进度（背景长故事默认折叠）、Markdown 正常渲染并提供 PFC/ECN/DCQCN 参数面板一键打开；选中 PCIe GPU 只展示 BDF/PCIe/NUMA 身份而非 LID/GID；爆炸拆解部件详情就地展开在选中项下方；Esc 暂停恢复保持折叠与滚动状态、下拉框聚焦 Esc 不触发全局暂停；流量页提供最多 6 条可见玻璃通道的颜色图例（点色卡直达单流）。
- **彩色流线 + 线上圆点流与单流聚焦**：默认开启按流着色——**每条活跃业务流一根专属色细线**（高饱和实色，非粗玻璃管，无多余门环/竖线/大箭头杂饰），线上**发光圆点（亮白偏本流色的光珠）从源流向目的持续流动**，到达后无缝绕回源端循环（随顶栏 `0.25×`–`16×` 倍速联动，暂停仿真全部圆点冻结在流线上）。流线只走硬件上方安全净空路径，不钻进机箱壳里；共享链路的并发细线自动并排分道（最多 6 条、优先手动 P2P/Verbs 流），左栏「流线颜色对照」色卡可一键单流。**点细线进单流**（独立加粗拾取代理，悬在交换机上方也不会被下方交换机抢点击），**点圆点直接抓真实在途数据包**。「跟随粒子镜头」平滑跟拍圆点流。**圆点流速度严格耦合真实链路指标**：① RoCE PFC PAUSE（按本流优先级与方向匹配 `pausedPriorities`）使受阻路段圆点刹停排队并变珊瑚红、对应线段局部染色，带 `0.85s` 反压迟滞防抖，XON 解除后加速冲出；② IB 信用耗尽停发、低信用节流；③ 拥塞排队减速呈琥珀色；④ 链路 down 停住变红。单流卡实时显示所在段、速度倍率与原因并标「● 圆点在此」。选中硬件直接三维本体微发光（无任何地面圆圈）。

## 如何运行

环境要求：Node.js 20.19+ 或 22.12+（推荐 Node 22）、支持 WebGL2 的现代浏览器。

```bash
git clone https://github.com/Tkis1ove/fabric-lab-3d.git
cd fabric-lab-3d
npm ci               # 按 package-lock.json 精确安装依赖
npm run dev          # 开发服务器（默认 Vite 端口 3000；可 npm run dev -- --port 7100 指定端口）
npm run build        # 类型检查 + 生产构建到 dist/
npm run preview      # 预览构建产物
```

自检与测试：

```bash
npm test                    # 61 项单元测试（协议关卡、百科 SVG、爆炸拆解、按流配色与单流、通道粒子/PFC 隔离、抓包与 SM 状态、11 课自动通关与点亮持久化，纯 Node）
npm run verify              # 三态冒烟、画布非黑、W/D 方向断言、零控制台报错（需先 npm run build）
npm run verify:full         # 全流程浏览器 E2E：36 项真实 UI/六态/任务/Verbs/终端/DIY/百科/缩放断言与多状态截图
npm run verify:channels     # 彩色流线+圆点流专项 E2E：21 项细线挂载/圆点在线/暂停冻结/倍速/无缝绕圈/跟拍/点线单流/点圆点抓包/并行净距/PFC 圆点刹停与线段染色断言
npm run verify:ux           # 试玩体验回归 E2E：35 项导览/PCIe 封装/字节条排版/身份卡/拆解详情/Esc 状态保持/M3 首屏与 M4/M6/M8 闭环/链路速率编辑/连线预览线/制式一键修复/颜色图例断言
npm run verify:lessons      # 动手研习之路专项 E2E：18 项单 GPU 极简场景、真鼠标点 3D GPU 过关、拆解选 HBM、百科「已实践」点亮、自由跳课 SM 扫描分配 LID、刷新持久化断言
```

> 浏览器自检脚本会自动查找本机 Playwright 缓存的 Chromium 或系统 Chrome / Edge（也可先执行 `npx playwright install chromium` 安装自带 Chromium）。所有游戏模型与音效均由代码程序化生成，开箱即玩，无需外部素材下载。

发布更新到 GitHub Pages（需拥有目标仓库的推送权限，首次使用需在仓库 Settings → Pages 选择 `gh-pages` / `/ (root)`）：

```bash
npm run deploy:pages                # 自动执行生产构建，并把 dist/ 发布到 gh-pages 分支
npm run deploy:pages -- --no-build  # 跳过构建，直接发布当前已有的 dist/
```

脚本在系统临时目录构造干净的单提交 `gh-pages` 分支再推送，**不会切换或改动你当前的工作分支和未提交改动**，也不会把旧的哈希构建产物堆积进 Git 历史。

## 控制与快捷键

鼠标：
- **左键拖动空白**：旋转镜头（Orbit）；**右键拖动**：平移镜头；**滚轮**：缩放。
- **单击 GPU/CPU/交换机/链路**：右侧检查器查看详情与故障注入。
- **单击飞行数据块**：自动切到右侧「协议栈」报文解剖，并可开启镜头跟随（Chase Cam）。
- 「搭建 → 连线」模式下依次点击设备 A 与设备 B；「移动」模式下按住设备拖动落位；「删除」模式点击即删（可 Ctrl+Z 撤销）。

键盘（输入框聚焦时不会抢占输入）：
- `Space`：标题屏进入任务；游戏中暂停/继续数据流仿真（镜头仍可动）。
- `Esc`：优先取消连线/退出编辑模式；否则打开/关闭暂停菜单。
- `W / A / S / D`（或方向键）：平移镜头；`Shift` 加速；`Q / E`：环绕旋转；`F`：聚焦选中对象或全景。
- `U`：运行 Subnet Manager（IB 拓扑扫描、分配 LID、下发 LFT）。
- `X`：对当前选中的硬件切换**爆炸拆解 / 平滑合拢**（3D 拆开后可直接点击零件层或浮动层标签查看内部构造，右侧部件卡片可一键跳转百科并高亮对应段落）。
- `` ` ``（反引号）：开关仿真 CLI 终端。
- `?`（Shift + `/`）：打开百科手册；`1 / 2 / 3`：切换观察 / 连线 / 移动编辑模式；`Ctrl+Z / Ctrl+Y`：撤销 / 重做。

## 主要系统与关键技术

- **双层渲染解耦**：Three.js WebGL（ACES Tone Mapping、PMREM 环境反射、InstancedMesh 池化数据块/特效/队列柱、合并顶点色硬件几何、CanvasTexture 速度档流光材质池）独立于 React 渲染循环；React HUD 通过 `useSyncExternalStore` 以约 5Hz 快照更新，离散操作立即刷新。
- **精修 3D 硬件建模与材质**：金属外轮廓采用轻量 45° 倒角（44 三角形/件）捕捉锐利切边高光，配程序化拉丝金属与 PCB 微表面法线贴图；模型细化到多层 HBM 堆栈、差分铜色扇出走线、DIMM 内存颗粒与金手指、铜热管与散热鳍片、OSFP 屏蔽笼散热齿与光模块拉环、NVLink 背板连接器阵列；护套线缆采用圆截面 Tube 与柔和抗锯齿蓝图地网格。
- **协议与队列仿真**：固定时间步推进的全双工双向通道、按优先级队列调度、IB 链路信用与 FCP 绝对额度概念、RoCE PFC XOFF/XON 反压与 ECN RED 标记、CNP/DCQCN 速率闭环、IB CCA FECN/BECN/CCTI 节流、PSN/重传与乱序 GBN 惩罚、NCCL Ring/Tree/NVLS/NVLSTree/SHARP/AlltoAll 依赖汇合与 `algbw/busbw/wireGB/s` 多口径指标。
- **Verbs 分阶段状态机**：控制面慢路径与数据面快路径分离展示，精确覆盖 verbs 操作语义矩阵与错误码因果。
- **CLI 终端**：仿真 `nvidia-smi topo -m`、`-p2p`、`lspci -tv/-vvv`、`ibstat`、`ibv_devinfo`、GID 表、`opensm`、`ibdiagnet`、`show pfc/ecn`、`ib_write_bw`、`nccl env`、`nccl-tests` 及 `set ...` 实时调参。
- **持久化**：进度、星级、画质和拓扑存档保存在当前浏览器 `localStorage`（不跨设备同步，清理浏览器数据会丢失）。

## 已验证的测试与性能基线

- **单元测试**：`tests/protocol.spec.ts`（拓扑不变量、带宽精确公式、IB/RoCEv1/v2/CNP/PFC 字节布局、纯 Write 不耗 RQ、RNR 重试耗尽进 ERR 再恢复、错 rkey 访问权限错误）+ `tests/missions.spec.ts`（8 关全部“初始基线无法过关、参考解可拿星通关”，外加“关 PFC 取巧”和“无重排盲目喷洒”反取巧断言、状态机、DIY 撤销重做/存档/导入导出、CLI 与百科全部快捷命令）+ `tests/encyclopedia.spec.ts`（25 篇章节结构、12 篇硬件图鉴覆盖全部 `DeviceKind`、`related` 零死链、零 ASCII 图、17 张 SVG 插画同时挂载全局 ID 唯一且引用完整）。再加 `tests/exploded.spec.ts`（爆炸分层顺序与合拢包围盒等价、全部部件百科定位关键词在正文段落中真实命中、控制器拆解状态机与自动复位）。再加 `tests/flow-colors.spec.ts`（并发点对点流颜色互不相同、`flowVisuals` 路径合法且与 token `flowId` 对应、默认按流着色与单流聚焦互斥清理逻辑）+ `tests/channel-flow.spec.ts`（跟随粒子镜头开关与 `SceneUiState` 同步、退出单流/停流自动复位、`particleFlowScale` 随倍速与暂停变化、`computeSegmentPace` PFC 优先级/方向隔离、IB 信用节流、链路 down 与拥塞减速、流优先级与主粒子遥测快照透传、`stripMissionOrdinal`、`inspectFlowPacket` 真实抓包、`markHeaderInspected` 里程碑、IB 待 SM 正常初始态与同轨配对）+ `tests/lessons.spec.ts`（11 课定义与百科 ID 合法性、各课极简拓扑 `validateTopology` 零 error、纯条件求值器单测、11 课全部经教练卡主操作自动循环通关并写入与重读 `practiceMastery` 持久化）。共 **61/61 通过**。
- **浏览器验证路径**：Playwright + Chromium，在真实 GPU **Intel Arc B390（ANGLE D3D11）** 上验证；官方 `verify-game.mjs` 与全流程 `verify-full.mjs` 均为 **0 控制台错误、0 未捕获异常、0 HTTP 404/5xx**。
- **代表性性能**（精修模型后在 Intel Arc B390 上实测 High 画质）：标题实时场景约 38 draw calls / 12.2 万三角形；HGX 单机沙盒约 28 draw calls / 4.2 万三角形；NVL72 72 卡全景约 28 draw calls / 35.3 万三角形 / **144 FPS**；繁忙 Rail 集群 Ring 压测约 **144 FPS**、33 draw calls / 约 11.7 万三角形。同时支持 Low / Medium / High 画质降级。

## 建模边界与诚实说明

本游戏是**因果机理教学沙盒**，不是替代 ns-3 / HTSim / ASTRA-sim 的逐包高精度工业仿真器：
- 链路速率使用真实物理量级（如 400 Gb/s = 50 GB/s/向、H100 NVLink4 单向 450 GB/s/向），可视数据块为聚合载荷块（代表多个 MTU 包）以便肉眼观察排队与流控；真实的协议包数、PCIe MPS 切片数与头部字节在报文解剖和事件中按精确字节公式计算展示。
- 传播与毫秒级超时动画做了视觉放慢/压缩以便观察，阈值与参数旁均注明模型尺度；实时吞吐、利用率与队列指标由当前仿真模型计算。

## License

代码与原创文档采用 [MIT License](./LICENSE) 开源；第三方许可与商标说明见 [CREDITS.md](./CREDITS.md)；深度调研报告见 [AI-Infra-网络与互联调研报告](./docs/AI-Infra-网络与互联调研报告.md)。

欢迎提交 Issue 与 PR 一起完善新的拓扑场景与协议实验！开始前建议阅读 [贡献指南 CONTRIBUTING.md](./CONTRIBUTING.md)（含新增关卡/协议头/拓扑预设的具体文件位置、数值口径红线与测试 Checklist）。
