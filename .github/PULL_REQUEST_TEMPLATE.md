## 关联 Issue 与动机

<!-- 例如：Closes #12；或简述这个 PR 想解决什么问题 / 教会什么网络机理 -->

## 改动类型

- [ ] 新教学关卡（Mission）
- [ ] 协议报文头 / Verbs / 仿真内核语义修正
- [ ] 新拓扑预设（Preset）或一键骨干（Fabric Pattern）
- [ ] 新流控 / 路由 / 拥塞控制策略
- [ ] 百科手册 / CLI 命令 / 文案数值修正
- [ ] 3D 渲染 / UI 交互 / 音效改进
- [ ] 测试、构建或文档工程化

## 改动内容与设计说明

<!-- 具体改了哪些文件/模块？交互和可视化上用户能看到什么变化？ -->

## 协议 / 硬件依据（涉及仿真语义或数值时必填）

<!-- 规范 / 论文 / 官方文档链接与章节号；若涉及带宽数字，注明单向还是双向、Gb/s 还是 GB/s、线速还是有效载荷 -->

## 本地自检清单

- [ ] `npm run check`（TypeScript 类型检查）通过
- [ ] `npm test`（Vitest 协议与关卡单元测试）全部通过
- [ ] `npm run build`（生产构建）通过
- [ ] 若改动了 UI、3D 场景、交互或 CLI：已跑 `npm run verify` 和 `npm run verify:full`（0 控制台错误、0 HTTP 404）
- [ ] 若为**新关卡**：已在 `tests/missions.spec.ts` 的 `applyReferenceSolution` 中补齐对应 `id` 分支，且基线不通关、参考解可拿星通关（含必要的反取巧约束）
- [ ] 已核对带宽与单位口径（`GB/s` vs `Gb/s`、单向 vs 双向、`algbw`/`busbw`/`wire`），协议头各段 `bytes` 与实际线长自洽
- [ ] 未引入任何第三方 3D 模型、商业 Logo 图片、外部字体或音频素材（全部外观/纹理/音效保持代码程序化生成）
- [ ] 已阅读并同意以仓库的 [MIT License](../LICENSE) 开源本贡献（完整约定见 [CONTRIBUTING.md](../CONTRIBUTING.md)）

## 截图 / 录屏（推荐）

<!-- 3D 数据流、报文解剖或压测指标的截图 / GIF，有助于快速理解视觉效果 -->
