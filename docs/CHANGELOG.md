# PoE2 配装模拟器 · 开发迭代与排障复盘日志

> **线上正式站点**：`https://poe2.girlspoetic.top`（兼容保留 `http://124.222.202.211:8088`）  
> **维护约定**：每次功能发版、热修复或线上排障完成后，同步追加本文件并通过 Google Drive 更新到 NotebookLM，方便按时间线检索架构决策与避坑经验。

---

## 一、版本演进时间线（v0.1 → v0.6.0）

### v0.6.0 · M2 硬核配装深度分析（珠宝圆环排行 + 项链涂油 Top 15 + Full DPS）（2026-12-16）
- **珠宝半径圆环可视化与全树最优孔位排行**
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 导出已镶嵌珠宝的 `radiusIndex / radiusInner / radiusOuter / radiusColor` 及 `From Nothing` 目标 Keystone ID。
  - [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) 新增「珠宝范围」控制面板与画布圆环渲染（含 `Controlled Metamorphosis` 双环镂空与 `From Nothing` 孤岛中心圆环），并实时按 6 档半径遍历全树 66 个珠宝孔排序展示已点核心/总数。
- **项链涂油（蒸馏情绪）Top 15 排行与一键试涂**
  - [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts) 接入 `0_5` 涂油配方兜底（匹配 `807` 颗 `1_0` 核心天赋）与 13 种蒸馏情绪繁中译名。
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 新增 `anoint_power` 全树核心批算与 `anointAmulet` 突变，[apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts) 新增 `POST /api/calc/anoints`，前端新建 [AnointRankCard.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/AnointRankCard.tsx) 支持按 DPS/EHP 排行、搜配方与一键试涂对比。
- **多技能合并总输出（`Full DPS`）**
  - 打通 PoB2 `out.FullDPS / out.SkillDPS` 与 `includeInFullDPS / groupCount`（`setSkillFullDps`），在 [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx) 新增技能组「总伤」开关与 `×N` 实例步进器，并在 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 展示合并总伤及各技能百分比构成条。

### v0.5.0 · 移除 GGG OAuth + M0 稳定性护栏 + M1 五维一击线体检与短链分享（2026-12-16）
- **移除 GGG OAuth 申请与在线绑定模块**
  - 删除 `poeAccountService.ts`、`AccountBindModal.tsx` 及全部 `/api/auth/poe/*`、`/api/account/*` 接口与前端 OAuth 回调/绑定入口，精简 [.env.example](file:///D:/projects/poe2-planner/.env.example) 与 [packages/shared/src/index.ts](file:///D:/projects/poe2-planner/packages/shared/src/index.ts) 类型。
- **M0 · 线上稳定性与回归护栏**
  - [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts)：`/api/assets/icon` 接入 `iconInFlight` singleflight 并发去重、`4.5s` 请求超时与 `60s` 失败负缓存，消除 CDN 抖动引起的长尾阻塞。
  - [packages/pob-worker/src/index.ts](file:///D:/projects/poe2-planner/packages/pob-worker/src/index.ts)：新增 `startupTimeoutMs (20s)` / `requestTimeoutMs (15s)` / `batchTimeoutMs (30s)` 三级超时策略（支持 `POB_*_TIMEOUT_MS` 环境变量）。
  - 新增 [scripts/verify-regression.ts](file:///D:/projects/poe2-planner/scripts/verify-regression.ts)（`pnpm verify:regression`），覆盖半径珠宝、辅助阶级、符文装备联动、M1 一击线字段与短链存储服务全链路断言。
- **M1 · 五维一击线、构筑体检与短链分享**
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 与 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx)：新增物理/火焰/冰冷/闪电/混沌单次最大承伤（`Max Hit`，含 CI 混沌免疫 `-1` 与短板高亮）、格挡率、力敏智属性缺口与自动化「构筑体检」告警面板。
  - 新建 [apps/server/src/shareService.ts](file:///D:/projects/poe2-planner/apps/server/src/shareService.ts) 并在 [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts)、[TopBar.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/TopBar.tsx)、[App.tsx](file:///D:/projects/poe2-planner/apps/web/src/App.tsx) 打通 `/s/<code8>` 短链生成、去重、只读预览横幅与一键克隆到隔离空间。

### v0.4.3 · PoE2 1.0（Conquerors of Wraeclast）全量数据升级（2026-12-16）
- **升级上游计算内核与词典数据集**
  - `PathOfBuilding-PoE2` 升级至 `0.26.0`（commit `3d6df1a`，新增 `TreeData/1_0`）；`poe2-build-forge` 升级至 `data-refresh`（`689b38b`）并修复 [scripts/bootstrap.ps1](file:///D:/projects/poe2-planner/scripts/bootstrap.ps1) 拉取非默认分支的逻辑。
  - 重新同步最新版 `Exiled-Exchange-2`（`dc2a099`）+ `poe-ninja-pob-zh`（`570f2e7`）繁中词典：`stats` `2,431 → 2,862`、`items` `4,063 → 4,535`、`poe2Names` `10,435 → 11,705`、`poe2Descriptions` `20,231 → 21,928`、`poe2CsdTemplates` `28,239 → 30,649`、`trade2EnStats` `8,317 → 9,423`。
- **切换至 PoE2 `1_0` 天赋树与图集重建**
  - 由 LuaJIT 从 `TreeData/1_0/tree.lua` 导出 [data/assets/tree-1_0.json](file:///D:/projects/poe2-planner/data/assets/tree-1_0.json)（共 `5,422` 原始节点），[treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts)、[apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts) 与 [packages/build-converter/src/index.ts](file:///D:/projects/poe2-planner/packages/build-converter/src/index.ts) 统一切至 `treeVersion="1_0"`；半径珠宝倍率由 `1.2` 同步为 PoB2 `0.26.0` 的 `0.84`。
  - [packages/i18n-bridge/src/index.ts](file:///D:/projects/poe2-planner/packages/i18n-bridge/src/index.ts) 新增 1.0 职业与升华：`決鬥者`（`萬兵之主` / `斷罪驍騎`）与 `暗影刺客`（`刺客` / `潛伏者`），并保留旧译名 `拋法者 → Spellslinger` 兼容 1.0 改名 `法術回音`。
  - 重写 [scripts/build-tree-sprites.ts](file:///D:/projects/poe2-planner/scripts/build-tree-sprites.ts) 适配 `1_0/skills.webp` + `spriteCoords`（663 图标），生成双态图集（`activeWebp=710.1 KB`、`disabledWebp=362.8 KB`）。
- **兼容 PoB2 `0.26.0` `Data/Bases/*.lua` 与 Lineage 血脉辅助**
  - 修复 [itemModPoolLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/itemModPoolLoader.ts)、[uniqueItemLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/uniqueItemLoader.ts) 与 [check-equipment-i18n.ts](file:///D:/projects/poe2-planner/scripts/check-equipment-i18n.ts) 读取新键 `itemBases["Metadata/Items/..."]` 下的真实 `name` 字段，同时恢复 16 种可见 Jewel 基底加载（当前全量基底 `1,547` 件、原生词缀 `2,035` 条）。
  - 优化 [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx) 对 `Tier 0` 血脉辅助（如 `Frantic Rapid Attacks`）的家族排序与标签显示。

### v0.4.2 · 游戏内 Ctrl+Alt+C 高级词缀装备粘贴解析修复（2026-12-02）
- **支持繁简中 `Ctrl+Alt+C` 高级说明格式与区间数值粘贴**
  - [packages/i18n-bridge/src/index.ts](file:///D:/projects/poe2-planner/packages/i18n-bridge/src/index.ts)：在 `parseZhTwItem` 中新增高级词缀头解析（识别 `{ 前綴 / 後綴 / 已褻瀆 / 已工藝 ... }` 繁简中与英文标头并继承 `desecrated`/`crafted`/`fractured`/`implicit`/`rune` 标签）；在词条匹配前自动剥离行内 `(min-max)` 区间范围标注（如 `+156(150-164)`、`84(74-89)%`）。
  - 补充 `.csd` 繁中词条反向索引与 `lookupNameEn` 兜底，覆盖无空格直连词条（如 `+1全部法術技能等級 (rune)`、`+4全部冰冷法術技能等級`、`賦予技能: 等級 18 拋法者`、`單挑法杖`）。
  - [scripts/verify-m1.ts](file:///D:/projects/poe2-planner/scripts/verify-m1.ts)：补充 `Ctrl+Alt+C` 繁中单挑法杖与简中高级词缀戒指端到端解析及 PoB2 重算用例。

### v0.4.1 · 半径珠宝隔空导入、辅助宝石阶级与技能联动修复（2026-12-01）
- **修复 `.build` 反向导入与画布无法隔空点亮半径珠宝节点**
  - [packages/build-converter/src/index.ts](file:///D:/projects/poe2-planner/packages/build-converter/src/index.ts)：引入 `0_5` 天赋精确坐标公式与 `1.2` 倍率 `jewelRadius` 表，对 `.build` 孤岛天赋自动反推 `From Nothing`（Core Keystone `Small` 半径）与 `Controlled Metamorphosis`（8 档 Ring）并写入 `<Item>` / `<Socket>`，避免被 PoB2 `BuildAllDependsAndPaths` 静默裁剪。
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)：在 `disconnectedAllowedNodes` 中同时导出当前半径珠宝覆盖的未点击节点，并在 `socketJewel`/`unsocketJewel` 后主动刷新 `BuildAllDependsAndPaths`。
  - [treeGraph.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/treeGraph.ts) / [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx)：修复 `findShortestPathToNode` 将可隔空点亮节点误当作 `startIds` 导致返回空路径的 Bug，支持直接单击点亮与正确剪枝。
- **区分辅助宝石阶级（`T1–T5` / `I·II·III`）与同家族切换**
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 与 [apps/server/src/index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts)：从 `Gems.lua` 导出 `tier`、`gemFamily`、`naturalMaxLevel`，在 `/api/meta/gems` 补全 `Rapid Attacks I / II / III` 等全量辅助阶级变体及中文映射。
  - [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx)：新增 `全部/主动/辅T1~T5` 搜索过滤与阶位徽标，去除固定 1 级辅助宝石的无效 `Lv 1~40` 输入框，提供同家族 `I / II / III` 一键切换按钮。
- **打通技能宝石与装备/符文词条联动显示**
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)：读取 PoB2 `gem.displayEffect` 导出 `effectiveLevel`、`levelBonus`、`effectiveQuality`、`qualityBonus`、`isSupporting`、`superseded`，并使用生效等级/品质重新提取技能词条说明。
  - [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx)：在技能行直观展示装备/符文带来的 `+N` 等级/品质加成与实际生效等级，并标注“被覆盖/未生效”状态。

### v0.4 · 域名合规上线与计算精准化（2026-12-01）
- **`7bba6bd`** `docs: 新增 PoE2 配装模拟器后续迭代规划与 OAuth 上线清单`
  - 建立 [docs/ROADMAP.md](file:///D:/projects/poe2-planner/docs/ROADMAP.md)，规划 M1–M4 里程碑与 GGG OAuth 上线 3 步验收清单。
- **HTTPS 正式域名与反代配置（`my-vps`）**
  - 配置 `/etc/nginx/conf.d/poe2.girlspoetic.top.conf` 独立反代至后端服务，申请 Let's Encrypt 证书（有效期至 `2027-03-01`）。
  - 更新 `/opt/poe2-planner/.env` 中的 `POE_OAUTH_REDIRECT_URI=https://poe2.girlspoetic.top/api/auth/poe/callback` 与 `POE_FRONTEND_ORIGIN=https://poe2.girlspoetic.top`，并提交 GGG OAuth Client 注册邮件。
- **`e303590`** `fix: 导出免费/多选升华节点标记对齐PoB2计数，修复空白构筑职业ID并升级前端快照版本`
  - [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts) 与 [passivePoints.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/passivePoints.ts) 导出并处理 `isFreeAllocate` / `isMultipleChoiceOption`，精准排除血法师等免费节点与多选分支对点数的占用。
  - 修复 `BLANK_BUILD_XML` 中的 `classId="1"`，升级前端缓存快照键 `poe2_current_build_calc_v2`，在 [StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 补充点数上限兜底统计。

### v0.3 · 全端响应式、多用户隔离与全量基底汉化（2026-12-01）
- **`ab07b7f`** `feat: 优化手机端网页响应式布局、4Tab底部导航、天赋树手势缩放及装备台分屏体验`
  - 在 `< 1024px` 视口提供 4-Tab 底部导航、双行压缩 [TopBar.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/TopBar.tsx)、[PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) 单指拖拽与双指捏合缩放、[EquipmentWorkbench.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/EquipmentWorkbench.tsx) 移动端分屏，以及 `max-h-[92dvh]` 弹窗适配。
- **`72dac9f`** `feat: 补全1505件基底词缀与自带技能全量汉化，并实现按设备/浏览器隔离历史与账号绑定`
  - [itemModPoolLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/itemModPoolLoader.ts) 补全 1,505 件装备基底词缀及自带技能中文翻译，并在 [ItemModCraftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemModCraftPanel.tsx) 默认折叠符锻结界变体。
  - [buildHistoryService.ts](file:///D:/projects/poe2-planner/apps/server/src/buildHistoryService.ts) 与 [poeAccountService.ts](file:///D:/projects/poe2-planner/apps/server/src/poeAccountService.ts) 改为按 `users/<uid>.json` 分目录持久化，前后端通过 `poe2_uid` Cookie + `X-Client-Id` 请求头实现严格的跨浏览器数据与 OAuth 状态隔离。
- **`05dfc7a`** `feat: 修正一号手红二号手绿配色、支持技能绑定武器集重算与等级剧情天赋点上限`
  - [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) 与 [LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx) 统一“一号手红 / 二号手绿”颜色编码。
  - [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 支持技能绑定 `set1` / `set2` 触发武器切换与对应分支天赋重算；新增 PoB2 原生天赋上限校验（常规 `(Lv - 1) + 24 + 额外`，武器集 `24`，升华 `8`）。

### v0.2 · 性能首屏优化与市集风打造器（2026-12-01）
- **`976b0c3`** `perf: 转换天赋图集为 WebP、预压缩元数据加 ETag 强缓存、优化首屏秒开与分包`
  - 将 `tree-icons-active` / `tree-icons-disabled` 从 `4.7 MB` PNG 转换为 `762 KB` WebP 图集；服务端对 `/api/meta/*` 启用预压缩响应与 ETag 强缓存，前端优化构建分包。
- **`62e569f`** `feat: 优化装备词条选择器基底UI（分层中文筛选、元素限制与前后缀上限标注）`
  - 优化 [ItemModCraftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemModCraftPanel.tsx) 分层中文类别筛选、单条基底与全局前后缀数量限制校验。
- **`575f9bf`** `feat: 修复技能DPS展示与超时、新增装备粘贴智能识槽与市集风词条打造器`
  - 修复 LuaJIT Worker 超时问题与主/子技能 DPS 展示；新增游戏/市集复制文本智能识槽与按 PoB2 权重筛选的词条打造器。

### v0.1 · 核心引擎与构筑基础闭环（2026-11-30 ~ 2026-12-01）
- **`749f390`** `feat: 完善 .build 反向导入、历史构筑、账号绑定、市场英文解析与伤害分析`
  - 打通 `.build` / 分享码双向转换、构筑历史抽屉、PoE OAuth BFF 骨架、市场英文装备解析、构筑对比卡片与伤害乘区/边际收益分析。
- **`37cc5f3`** `feat: PoE2 配装模拟器初始提交`
  - 初始化 monorepo（`apps/web`、`apps/server`、`packages/pob-worker`、`packages/build-converter`、`packages/i18n-bridge`、`packages/shared`），集成 PoB2 Headless LuaJIT 内核、天赋树画布、装备台、宝石与珠宝弹窗及繁简中文词典。

---

## 二、关键踩坑与修复复盘

### 1. 天赋点数统计偏差（血法师免费节点 & 多选分支虚占点数）
- **现象**：部分升华/特殊天赋（如血法师免费节点、可二选一分支子节点）被按普通天赋点计入已用数量，导致前端剩余点数提示不准。
- **根因**：[treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts) 导出天赋树 JSON 时未携带 `isFreeAllocate` 和 `isMultipleChoiceOption` 标记，前端只能按选中节点数简单累加。
- **解决（`e303590`）**：在服务端树节点序列化中补充这两个布尔标记，并在 [passivePoints.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/passivePoints.ts) 的扣点规则中显式排除。
- **经验**：凡是涉及 PoB2 原生规则的数值（点数上限、词缀生成权重、DPS 计算），优先让 Lua/元数据侧吐出原始标记，不在前端硬编码节点 ID。

### 2. 多用户同时访问导致历史构筑与账号绑定串号
- **现象**：在无账号登录体系的早期版本，服务端将历史记录与 OAuth 状态保存在共享文件中，不同浏览器/访客之间会互相覆盖。
- **根因**：[buildHistoryService.ts](file:///D:/projects/poe2-planner/apps/server/src/buildHistoryService.ts) 与 [poeAccountService.ts](file:///D:/projects/poe2-planner/apps/server/src/poeAccountService.ts) 缺少请求隔离标识。
- **解决（`72dac9f`）**：引入 `poe2_uid` Cookie 与 `X-Client-Id` 请求头双重校验，持久化拆分至 `data/users/<uid>.json`，并升级前端快照版本避免旧缓存污染（`e303590`）。

### 3. 空白默认构筑初始化职业异常与前端旧快照残留
- **现象**：新访客首次打开站点或清空构筑后，默认空白构筑职业状态异常，且部分升级后用户的本地缓存仍读到旧结构。
- **解决（`e303590`）**：修正 `BLANK_BUILD_XML` 中的 `classId="1"`，并将前端本地缓存 key 升级至 `poe2_current_build_calc_v2`。

### 4. 首屏天赋图集体积过大拖慢加载速度
- **现象**：初始 `tree-icons-active.png` 与 `tree-icons-disabled.png` 单文件达 `4.7 MB`，公网环境下首屏加载明显阻塞。
- **解决（`976b0c3`）**：将两张图集无损/高质转换为 `762 KB` WebP，并对 `/api/meta/*` 大体积静态字典增加预压缩缓存与 ETag 校验。

### 5. 技能 DPS 超时与武器集切换未联动重算
- **现象**：部分技能配置下 LuaJIT Worker 计算超时，或技能切换绑定到一号手/二号手后，未同步切换对应武器集天赋分支重新计算。
- **解决（`575f9bf`、`05dfc7a`）**：调整 Worker 超时与保护逻辑，在 [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 内支持按技能组绑定 `set1` / `set2` 触发武器切换重算。

---

## 三、线上排障复盘模板（Incident Template）

后续每次线上出现异常或热修复，直接按以下格式追加到「二、关键踩坑与修复复盘」上方：

```markdown
### N. [日期] 问题简述
- **现象**：用户/监控看到的报错或异常行为（附上对应路由、状态码、复现条件，不贴真实 IP/UID）。
- **影响范围**：影响全量用户 / 仅移动端 / 仅特定构筑或职业。
- **根因**：定位到的具体文件、函数或外部依赖原因。
- **解决（`<commit>`）**：修改方式与验证结果。
- **预防措施**：补充的单测、校验或监控告警规则。
```
