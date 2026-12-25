# Credits & Third-party Licenses

Fabric Lab 3D 的全部三维模型（GPU/HBM、CPU/IHS/DIMM、PCIe Switch、NVSwitch、HCA/光模块、机架与叶脊交换机、机柜外壳、线缆曲线、粒子与脉冲特效）、材质贴图（CanvasTexture 程序化纹理）、材质法线/粗糙度微表面贴图、以及全部音效与环境音（Web Audio 合成）均由代码在运行时程序化生成。

百科手册中的硬件解剖图、协议流程图与拓扑示意图（「硬件图鉴」与原理章节）全部为项目原创的内联 **SVG React 矢量组件**（`src/components/figures/`），由代码实时渲染，不依赖任何外部图片文件或第三方图库。

- **未使用任何第三方 3D 模型、照片贴图、字体文件、音频文件或商标 Logo 图片。**
- 文中出现的 PCIe、NVLink、InfiniBand、RoCE、ConnectX、Quantum、Spectrum、NCCL 等名称仅作技术教学指代，归各自权利人所有。

运行时与开发依赖（通过 npm 安装并打包）：

- `three` — MIT License（含 `examples/jsm` 下 OrbitControls / RoomEnvironment / BufferGeometryUtils）
- `react`, `react-dom` — MIT License
- `react-router` — MIT License
- `lucide-react` — ISC License（Lucide 图标）
- `@dimforge/rapier3d-compat`（模板预装，若未在场景调用则不参与运行）— Apache-2.0
- `vite`, `typescript`, `vitest`, `playwright` — MIT / Apache-2.0（构建与测试工具链）

教学内容参考的公开规范、论文与官方文档链接见游戏内「百科手册 → 参考来源」及 [AI-Infra-网络与互联调研报告](./docs/AI-Infra-网络与互联调研报告.md)。游戏内的物理/协议模型与文案为面向教学的原创实现与总结。
