# PoE2 配装模拟器 · 后续迭代规划（v0.5 → v1.0）

> **线上正式站点**：`https://poe2.girlspoetic.top`（兼容保留 `http://124.222.202.211:8088`）  
> **当前版本**：`v0.6.0`（2026-12-16，PoE2 1.0 全量数据）  
> **当前研发状态**：🚀 **全力推进 `M0 → M6` 硬核玩法路线图**（已完成 `M0 → M2`，下一里程碑为 `M3：A/B 对比 + 天赋撤回/重做 + 多阶段预设`）。

---

## 一、当前线上基线（v0.6.0 已完成）

- **PoE2 1.0（Conquerors of Wraeclast）全量数据与图集**：PoB2 `0.26.0`（`TreeData/1_0`，`5,422` 原始节点 / `663` 双态 WebP 图标），支持 `決鬥者`、`暗影刺客` 新职业及 `Ctrl+Alt+C` 高级词缀粘贴。
- **M0 & M1（v0.5）底座与体检分享**：图标代理 singleflight+超时负缓存、Worker 三级超时、`pnpm verify:regression` 回归护栏；五维一击线（Max Hit）+ 构筑体检告警面板；`/s/<code8>` 短链只读分享与一键克隆。
- **M2（v0.6）硬核深度分析**：画布渲染已镶嵌珠宝真实范围圆环（含 `Controlled Metamorphosis` 环形与 `From Nothing` 目标核心圆环）及全树 `66` 珠宝孔最优孔位排行；项链涂油 `Top 15` 批算排行与蒸馏情绪配方一键试涂；多技能合并总输出 `Full DPS`（`includeInFullDPS` / `×N` 实例倍率）。
- **多端数据隔离与手机端适配**：基于 `poe2_uid` Cookie + `X-Client-Id` 按设备彻底隔离历史构筑；移动端（`< 1024px`）具备 4-Tab 底部导航、单指拖动/双指捏合缩放与分屏装备台。

---

## 二、两阶段迭代路线图（M0 → M6 · 纯玩法硬核工具，零 AI）

> **推进策略**：第一阶段（`M0 → M3`）固稳线上底座并把配装主线做到极致；第二阶段（`M4 → M6`）横向扩展独立玩法工具，从单点配装器升级为 **PoE2 全能中文配装与做装工作台**。

```mermaid
flowchart LR
  M0["M0 (已完成): 线上抗压 + 回归固化"] --> M1["M1 (v0.5 已上线): 五维一击线体检 + 短链分享"]
  M1 --> M2["M2 (v0.6 已上线): 珠宝圆环可视化 + 涂油排行 + Full DPS"]
  M2 --> M3["M3 (v0.7 下一步): A/B 对比 + 天赋撤回 + 多阶段预设"]
  M3 --> M4["M4 (v0.8): 市集一键 Weighted Sum 搜装"]
  M4 --> M5["M5 (v0.9): 做装模拟器 + 蒙特卡洛成本 + 穿戴试算"]
  M5 --> M6["M6 (v1.0): 洗图/扫货正则生成器 + 异界天赋树"]
```

### 第一阶段：稳底座 + 把配装主线做圆润（v0.5 → v0.7）

#### M0 · 线上稳定性与回归护栏（已完成）
- [x] **图标代理抗压**：在 [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts) 为 `/api/assets/icon` 增加 singleflight 并发请求合并、`4.5s` 短超时与 `60s` 失败负缓存。
- [x] **Lua Worker 分级超时与预热**：区分 `startup (20s)` / `request (15s)` / `batch (30s)` 超时并支持环境变量覆盖，避免复杂批量分析误触熔断。
- [x] **自动化回归测试入库**：固化 [scripts/verify-regression.ts](file:///D:/projects/poe2-planner/scripts/verify-regression.ts)（`pnpm verify:regression`），覆盖半径珠宝、辅助阶级、装备符文联动、一击线与短链存储。

#### M1（v0.5）· 防御体检与好友协作（已完成）
1. [x] **五维一击线（Max Hit）+ 构筑体检面板**：在 [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 与 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 展示物/火/冰/电/混单次最大承伤及短板标示，自动诊断“抗性未满、负混沌抗、力敏智缺口、精魂超限、蓝耗大于回蓝、命中不足、点数溢出”。
2. [x] **短链接一键分享（`/s/<code8>`）**：新建 [shareService.ts](file:///D:/projects/poe2-planner/apps/server/src/shareService.ts) 存储 8 位只读短链快照（同构筑自动去重），好友直开只读预览并支持一键“克隆到我的空间”。

#### M2（v0.6）· 硬核配装深度分析（已完成）
1. [x] **珠宝半径圆环可视化 + 最优孔位推荐**：基于 `0.26.0` 精确半径（`0.84` 倍率），在 [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) 渲染 `From Nothing` / `Controlled Metamorphosis` / 常规小中大超大圆环，并提供全树珠宝孔实时评分排行与悬停预览。
2. [x] **项链涂油（蒸馏情绪）Top 15 排行 + 配方查询**：在 [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts) 导出核心天赋 `recipe` 与 13 种情绪中文映射，[HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 与 [AnointRankCard.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/AnointRankCard.tsx) 实现全树批算排行与一键试涂/清除。
3. [x] **多技能合并总输出（`Full DPS`）**：打通 `includeInFullDPS` 与 `groupCount`，在 [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx) 与 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 汇总多技能真实总输出与技能占比条。

#### M3（v0.7）· 对比、手感与分阶段成长
1. **A / B 构筑差异对比（Build Diff）**：在 [BuildHistoryDrawer.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/BuildHistoryDrawer.tsx) 勾选两条构筑，弹窗对比面板数值差额、天赋树增删节点清单与换装槽位变化。
2. **天赋树撤回/重做 + 已点天赋累计汇总**：[PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) 支持最多 20 步撤回/重做（`Ctrl+Z` / `Ctrl+Y` + 手机悬浮撤回按钮），并新增可收起的“已点天赋累计属性汇总”浮窗。
3. **多阶段构筑预设（开荒 → 异界 → 毕业）**：复用 PoB2 原生多 `<Spec>` / `ItemSet` / `SkillSet`，支持阶段切换、展示阶段间洗点清单并按阶段一键导出游戏内 `.build`。

---

### 第二阶段：横向扩展硬核玩法工具箱（v0.8 → v1.0）

#### M4（v0.8）· 市集一键搜装闭环
- 复用字典中已有官方 `trade.ids`，在 [ItemModCraftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemModCraftPanel.tsx) 与 [DamageAnalysisCard.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/DamageAnalysisCard.tsx) 按 PoE2 Trade API 结构拼装查询（含基于边际收益的 **Weighted Sum 加权综合分** 搜装），打通“算边际收益 → 官网市集搜真实在售装备 → 粘回网页对比 DPS”闭环。

#### M5（v0.9）· PoE2 做装模拟器 + 期望成本计算器（核心横向大模块）
- **定位**：打造全中文 Craft of Exile 级做装工具，并深度联动配装引擎。
- **方案**：复用现成 1,505 件汉化基底与 PoB2 词缀权重池（参考开源项目 `buzzkillb/exilecrafter` 状态机与通货规则），支持 **蜕变 / 增幅 / 富豪 / 崇高 / 剥离 / 混沌 / 神圣 / 瓦尔宝珠 + 精髓（Essence）+ 预兆（Omen）+ 符文 / 催化剂**。
- **核心亮点**：无限步骤撤回、做装过程存档、**10,000 次蒙特卡洛模拟期望通货成本**，以及成品一键 **「穿到当前 BD 槽位实测 DPS / 五维一击线变化」**。

#### M6（v1.0）· 刷图效率双模块：正则生成器 + 异界天赋树
1. **游戏内正则搜索生成器（中文版 `PoE2.RE`）**：支持引路石（Waystone）洗图避坑（反伤/减最大抗/无法回复等）、NPC 商人扫货、仓库批量筛底材，勾选中文词条后自动生成符合游戏内字符上限的最短正则表达式，点击即复制。
2. **异界天赋树规划器（Atlas Passive Tree）**：直接复用现有 Canvas 天赋树引擎（WebP 图集/搜索/剪枝/手机手势/短链），接入异界天赋数据并按裂隙/迷雾/祭坛/探险/Boss 等机制汇总策略总加成。
