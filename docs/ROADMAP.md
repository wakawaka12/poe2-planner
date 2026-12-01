# PoE2 配装模拟器 · 后续迭代规划（v0.5 → v1.0）

> **线上正式站点**：`https://poe2.girlspoetic.top`（兼容保留 `http://124.222.202.211:8088`）  
> **当前版本**：`v0.4.1`（2026-12-01）  
> **当前研发状态**：⏸ **暂停新功能开发，优先等待 GGG OAuth Client 邮件批复**。收到凭证后第一时间上线「官方在线角色读取」全链路，随后再按本规划推进 `M0 → M6`（全程专注纯玩法硬核工具，不引入 AI 生成能力）。

---

## 一、当前线上基线（v0.4.1 已完成）

- **PoB2 原生 LuaJIT 计算内核**：支持 `.build` / PoB2 分享码 / `.xml` / `pobb.in` / `poe2db.tw` 双向导入导出，伤害乘区拆解与边际收益测算、周边天赋收益热力图（WebP 图集 + 预压缩 ETag 强缓存）。
- **武器套装与点数上限**：一号手（红）/ 二号手（绿）配色同步游戏内习惯，技能组支持绑定 `set1` / `set2` / `通用` 自动重算；按 PoB2 原生规则对齐 `(等级 - 1) + 24 + 额外`、武器集 `24`、升华 `8`（排除免费节点与多选分支）。
- **隔空半径珠宝完整支持（`v0.4.1` 修复）**：`.build` 反向导入自动识别孤岛天赋并按 `0_5` 精确坐标与 `1.2` 倍率 `jewelRadius` 补插 `From Nothing（无中生有）` 或 `Controlled Metamorphosis（受控变形）`；天赋树画布支持直接单击点亮半径内节点。
- **辅助宝石阶级与装备/符文联动（`v0.4.1` 修复）**：全量接入 865 颗宝石（区分 `T1–T5` 阶位与 `I / II / III` 同家族一键切换）；通过 PoB2 `displayEffect` 实时展示装备与符文带来的技能等级/品质 `+N` 加成及生效状态。
- **1,505 件装备基底全量汉化 + 市集风打造器**：严格按 PoB2 权重约束词缀与前后缀上限；支持智能识槽粘贴。
- **多端数据隔离与手机端适配**：基于 `poe2_uid` Cookie + `X-Client-Id` 按设备彻底隔离历史构筑与 OAuth 状态；移动端（`< 1024px`）具备 4-Tab 底部导航、单指拖动/双指捏合缩放与分屏装备台。
- **HTTPS 正式域名与运维体系**：`poe2.girlspoetic.top` 已配置独立 Nginx 反代与 Let's Encrypt 证书；配套脱敏运行日志导出脚本 `pnpm ops:digest`。

---

## 二、最高优先级挂起事项：GGG OAuth 在线角色读取上线

> **已提交申请信息**（发往 `oauth@grindinggear.com`）：  
> - Application Name：`poe2-planner`  
> - Website & Redirect URI：`https://poe2.girlspoetic.top/api/auth/poe/callback`  
> - Owner Account：`玛卡巴卡#5860` ｜ Contact Email：`1771626269@qq.com`

收到 GGG 回复邮件后**立即恢复开发并按以下 3 步上线**：
- [ ] 在 `my-vps` 的 `/opt/poe2-planner/.env` 写入 `POE_OAUTH_CLIENT_ID`、`POE_OAUTH_CLIENT_SECRET`，并设置 `POE_OAUTH_USER_AGENT="OAuth <client_id>/0.4.1 (contact: 1771626269@qq.com)"`。
- [ ] 在 [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts) 为 Cookie 补充 HTTPS 判断或环境变量开关，使正式域名下自动附加 `; Secure`。
- [ ] 重启 `poe2-planner.service` 后在 `https://poe2.girlspoetic.top` 实测官方一键登录、在线拉取 PoE2 角色列表/装备/天赋树导入以及多设备隔离不串号。

---

## 三、两阶段迭代路线图（M0 → M6 · 纯玩法硬核工具，零 AI）

> **推进策略**：第一阶段（`M0 → M3`）先固稳线上底座并把配装主线做到极致；第二阶段（`M4 → M6`）横向扩展独立玩法工具，从单点配装器升级为 **PoE2 全能中文配装与做装工作台**。

```mermaid
flowchart LR
  OAuth["等待 GGG OAuth 批复 -> 上线官方在线角色读取"] --> M0["M0: 线上抗压 + 回归脚本固化"]
  M0 --> M1["M1 (v0.5): 五维一击线体检 + 短链分享"]
  M1 --> M2["M2 (v0.6): 珠宝圆环可视化 + 涂油排行 + Full DPS"]
  M2 --> M3["M3 (v0.7): A/B 对比 + 天赋撤回 + 多阶段预设"]
  M3 --> M4["M4 (v0.8): 市集一键 Weighted Sum 搜装"]
  M4 --> M5["M5 (v0.9): 做装模拟器 + 蒙特卡洛成本 + 穿戴试算"]
  M5 --> M6["M6 (v1.0): 洗图/扫货正则生成器 + 异界天赋树"]
```

### 第一阶段：稳底座 + 把配装主线做圆润（v0.4.1 → v0.7）

#### M0 · 线上稳定性与回归护栏（前置插队，解决运行日志暴露隐患）
- **图标代理抗压**：在 [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts) 为 `/api/assets/icon` 增加并发请求合并（singleflight）与短超时兜底，消掉脱敏运行日志中出现的 `10.5s` / `502` 长尾。
- **Lua Worker 分级超时与预热**：区分常规重算与批量计算超时，避免复杂构筑加载触发 `5000ms` 超时返 `500`。
- **自动化回归测试入库**：把 `From Nothing` / `Controlled Metamorphosis`、辅助 `I/II/III` 切换、装备/符文联动等真实 PoB2 测试固化进仓库回归脚本，服务新赛季快速跟进校验。

#### M1（v0.5）· 防御体检与好友协作
1. **五维一击线（Max Hit）+ 构筑体检面板**：在 [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 与 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 展示物/火/冰/电/混单次最大承伤，自动对“抗性不满 75%、属性缺口、蓝耗大于回蓝、命中未满”给出红/黄诊断预警。
2. **短链接一键分享（`/s/<code8>`）**：新建 `apps/server/src/shareService.ts` 存储 8 位只读短链快照，微信/QQ 发短链即可在手机无缓存直开预览并支持“克隆到我的隔离空间”。

#### M2（v0.6）· 硬核配装深度分析
1. **珠宝半径圆环可视化 + 最优孔位推荐**：基于 `v0.4.1` 精确半径数据，直接在 [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) 渲染 `From Nothing` / `Controlled Metamorphosis` / 常规小中大超大圆环，实时统计圈内节点加成并遍历全树珠宝孔给出最优插槽排行。
2. **项链涂油（蒸馏情绪）Top 15 排行 + 配方查询**：在 [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts) 导出核心天赋 `recipe`，[HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 批算全树未点核心天赋的 DPS / EHP 提升，展示 3 瓶蒸馏情绪中文配方并支持一键试涂对比。
3. **多技能合并总输出（`Full DPS`）**：打通 `includeInFullDPS` 与 `groupCount`，在 [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx) 与 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 汇总主力/图腾/触发/召唤物真实综合总输出与各技能占比。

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
