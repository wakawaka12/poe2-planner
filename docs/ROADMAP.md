# PoE2 配装模拟器 · 后续迭代规划（Roadmap Notebook）

> **线上正式站点**：`https://poe2.girlspoetic.top`（兼容保留 `http://124.222.202.211:8088`）  
> **更新日期**：2026-12-01  
> **当前阶段**：核心计算引擎与移动端适配已上线，等待 GGG OAuth Client 邮件批复期间按里程碑推进功能迭代。

---

## 一、当前线上基线（v0.4 已完成）

- **PoB2 原生 LuaJIT 计算内核**：支持 `.build` / PoB2 分享码 / `.xml` / `pobb.in` / `poe2db.tw` 双向导入导出，伤害乘区拆解与边际收益测算、周边天赋收益热力图（WebP 图集 + 预压缩 ETag 强缓存）。
- **武器套装全链路**：一号手（红）/ 二号手（绿）配色同步游戏内习惯；技能组支持绑定`一号手` / `二号手` / `通用`及默认手持切换，触发 PoB2 切换武器与分支天赋重新计算。
- **天赋点数模拟上限**：按 PoB2 原生规则对齐 `常规天赋上限 = (等级 - 1) + 24 剧情奖励 + 额外点数`、`一号手 / 二号手` 各上限 `24` 点、`升华`上限 `8` 点（自动排除血法师等免费节点与多选分支）。
- **1,505 件装备基底全量汉化 + 市集风打造器**：逐行汉化全部多行基底与自带技能中文效果，默认折叠符锻结界变体，严格按 PoB2 `GetModSpawnWeight` 约束合法词缀与前后缀上限；支持智能识槽粘贴。
- **多端数据隔离与手机端适配**：按设备/浏览器 `poe2_uid`（Cookie + `X-Client-Id`）彻底隔离历史构筑与 OAuth 绑定状态；移动端（`< 1024px`）提供 4-Tab 底部导航、单指拖动/双指捏合缩放与人偶分屏编辑。
- **HTTPS 正式域名**：`poe2.girlspoetic.top` 已配置独立 Nginx 反代与 Let's Encrypt 自动续期证书。

---

## 二、挂起待办：GGG OAuth 正式上线清单

> 已向 `oauth@grindinggear.com` 提交申请：  
> - Application：`poe2-planner`  
> - Website / Redirect URI：`https://poe2.girlspoetic.top/api/auth/poe/callback`  
> - Owner Account：`玛卡巴卡#5860` ｜ Contact Email：`1771626269@qq.com`

收到 GGG 回复邮件后执行以下 3 步：
- [ ] 在 `my-vps` 的 `/opt/poe2-planner/.env` 取消注释并写入 `POE_OAUTH_CLIENT_ID`、`POE_OAUTH_CLIENT_SECRET`，同时补充规范 `POE_OAUTH_USER_AGENT="OAuth <client_id>/0.4 (contact: 1771626269@qq.com)"`。
- [ ] 在 [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts) 为 Cookie 补充 HTTPS 判断或环境变量开关，使正式域名下自动附加 `; Secure`。
- [ ] 执行 `systemctl restart poe2-planner.service` 后在 `https://poe2.girlspoetic.top` 验证授权登录、拉取 PoE2 角色列表及多用户隔离不串号。

---

## 三、下一步迭代规划（M1 → M4）

```mermaid
flowchart LR
  M1["M1 (P0): 五维一击线体检 + 短链分享 /s/code"] --> M2["M2 (P0): 市集一键搜装 + 权重搜装"]
  M2 --> M3["M3 (P1): 项链涂油排行 + Full DPS + A/B 对比"]
  M3 --> M4["M4 (P2): 天赋撤回重做 + 多阶段构筑预设"]
```

### 里程碑 M1（P0 · 高频痛点与好友协作）

#### 1. 五维一击线（Max Hit）+ 角色体检诊断面板
- **目标**：一眼看清高难 Boss 暴毙短板与构筑硬伤（属性不够、回蓝扛不住魔耗、命中未满、抗性未满）。
- **实现方案**：
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)：从 `mainOutput` 导出五维最大单次承伤 `PhysicalMaximumHitTaken`、`FireMaximumHitTaken`、`ColdMaximumHitTaken`、`LightningMaximumHitTaken`、`ChaosMaximumHitTaken`，以及需求力敏智与当前属性、魔力每秒回复 (`ManaRegen`)、主力技能每秒魔耗 (`ManaPerSecondCost`)。
  - [packages/shared/src/index.ts](file:///D:/projects/poe2-planner/packages/shared/src/index.ts)：扩展 `DefenceStats` 与 `BuildDiagnostics` 字段。
  - [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx)：新增“一击线（Max Hit）五维条”与红/黄预警诊断条目（如属性缺口、蓝耗大于回蓝、抗性不满 75%）。
- **验收标准**：零额外计算耗时下展示准确五维一击线；故意降抗性或拔掉属性装时面板实时触发对应预警。

#### 2. 短链接一键分享 BD（`/s/<code8>`）
- **目标**：微信/QQ 里给朋友发一条短链接即可直达当前构筑，避免复制几千字符 PoB 分享码或发文件。
- **实现方案**：
  - 新建服务端 `apps/server/src/shareService.ts`：按 8 位随机短码生成只读快照（存盘于 `data/shares/<code8>.json`），提供 `POST /api/shares` 与 `GET /api/shares/:code`。
  - [TopBar.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/TopBar.tsx)：导出菜单新增“复制短链分享”。
  - [App.tsx](file:///D:/projects/poe2-planner/apps/web/src/App.tsx)：支持解析 `/s/<code>` 路径或 `?s=<code>` 参数只读预览，并提供一键“克隆到我的历史与当前槽位”按钮（不污染分享者原记录）。
- **验收标准**：电脑生成短链在手机无缓存打开可直接还原完整 BD，点击克隆后才进入访客个人隔离空间。

---

### 里程碑 M2（P0 · 交易市集闭环）

#### 3. 词条打造器 → 一键跳转官方市集搜装（Trade Search）
- **目标**：配好理想词条或看完边际收益后，一键直达国际服官网市集搜索真实在售装备。
- **实现方案**：
  - 复用 `data/dictionaries/` 中每条 stat 已携带的官方 `trade.ids`（见 [packages/shared/src/index.ts](file:///D:/projects/poe2-planner/packages/shared/src/index.ts#L17-L19)），按 PoE2 Trade API JSON 结构拼装查询（底材类别/名称、物等下限、选中词缀下限、以及基于边际收益的 **Weighted Sum 加权综合分**）。
  - [ItemModCraftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemModCraftPanel.tsx)：新增“生成市集搜装条件 / 一键去官网市集搜索”按钮。
  - [DamageAnalysisCard.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/DamageAnalysisCard.tsx)：针对当前槽位提供“按 DPS 边际收益生成 Weighted Sum 搜装”快捷入口。
- **验收标准**：在市集风打造器点选 3～4 条核心词条后生成的 Trade 查询能在官网市集正常回显对应词缀筛选。

---

### 里程碑 M3（P1 · 硬核配装深度工具）

#### 4. 项链涂油（蒸馏情绪）收益 Top 15 排行 + 配方查询
- **目标**：自动计算全树核心天赋涂油后的 DPS / EHP 提升排行，并给出对应 3 瓶蒸馏情绪的中文配方，支持一键涂上对比。
- **实现方案**：
  - [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts)：导出 PoB2 核心天赋 `recipe`（3 个蒸馏情绪油瓶索引及繁中/简中名）。
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)：新增 `anoint_power` 动作，复用 `build.calcsTab:GetMiscCalculator()` 批量评估所有未点亮可涂油核心天赋（去重 `modKey`）。
  - [EquipmentWorkbench.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/EquipmentWorkbench.tsx)：在`Amulet` 槽位新增“涂油推荐 Top 15”面板，点击即可附魔 `Allocates <Notable>` 并对比 DPS/EHP 变化。
- **验收标准**：排行计算耗时 `< 2s`，每条展示明确繁简中文天赋名、3 瓶蒸馏情绪配方与精准收益百分比。

#### 5. 多技能合并总输出（`Full DPS`）
- **目标**：同时包含主力技能、图腾、触发技能、召唤物的真实综合总 DPS 估算。
- **实现方案**：
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)：导出 `group.includeInFullDPS`、`group.groupCount` 以及 `out.FullDPS` / `out.FullDotDPS` / `out.SkillDPS`；`apply_mutations` 新增 `toggleIncludeInFullDPS`。
  - [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx)：每个技能组右上角增加「计入总 DPS」徽标开关。
  - [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx)：当有 >= 2 个技能计入 `Full DPS` 时置顶展示全技能合力总输出与各技能占比明细。
- **验收标准**：与桌面版 PoB2 `Full DPS` 数值一致。

#### 6. A / B 构筑差异对比（Build Diff）
- **目标**：直观对比两套 BD（或同一构筑调整前后）的数值、天赋增删与装备差异。
- **实现方案**：
  - [BuildHistoryDrawer.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/BuildHistoryDrawer.tsx)：支持勾选两条历史构筑点击“A/B 差异对比”。
  - 新建 `apps/web/src/components/BuildDiffModal.tsx`：对比 DPS / EHP / 五维一击线 / 抗性差值、天赋树新增（绿）与取消（红）节点清单、以及换装槽位变化。
- **验收标准**：可在抽屉中任选两条隔离历史记录，毫秒级列出属性与天赋差异。

---

### 里程碑 M4（P2 · 手感与长期打磨）

#### 7. 天赋树撤回/重做（Undo / Redo）+ 已点天赋累计加成汇总
- **目标**：点错剪掉一大片分支时一键撤回；随时查看当前天赋树一共拿了多少属性点、多少暴击/抗性/护盾加成。
- **实现方案**：
  - [App.tsx](file:///D:/projects/poe2-planner/apps/web/src/App.tsx) / [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx)：维护最多 20 步树节点与武器集快照栈，支持桌面快捷键 `Ctrl+Z` / `Ctrl+Y` 与手机悬浮撤回按钮；提供可收起的“已点天赋统计汇总”浮窗。
- **验收标准**：剪枝或误操作后按撤回可完整恢复原节点和武器集归属。

#### 8. 多阶段构筑预设（开荒 → 异界 → 毕业）
- **目标**：复用 PoB2 原生多 `<Spec>`、`ItemSet`、`SkillSet`，一套构筑存档内保留多个阶段配置并完全兼容桌面版 PoB2 导出。
- **实现方案**：
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)：导出 `treeTab.specList`、`itemsTab.itemSetOrderList`、`skillsTab.skillSetOrderList` 并支持切换与复制阶段。
  - [TopBar.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/TopBar.tsx) / [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx)：增加阶段方案切换下拉。
- **验收标准**：导入自带多阶段预设的桌面 PoB 分享码能无损切换与编辑。
