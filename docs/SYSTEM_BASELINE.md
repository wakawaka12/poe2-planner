# PoE2 配装模拟器 · 当前系统已完成工作基线（v0.4）

> **线上正式站点**：`https://poe2.girlspoetic.top`（兼容保留 `http://124.222.202.211:8088`）  
> **部署环境**：腾讯云 `my-vps`（OpenCloudOS 9.4）+ Nginx HTTPS（Let's Encrypt 证书至 `2027-03-01`）+ systemd `poe2-planner.service`  
> **文档用途**：作为 NotebookLM 的系统现状基准来源，用于和 `ROADMAP.md`、`CHANGELOG.md`、`ops-digest-latest.md` 交叉对照，评估后续需求复用点与排期优先级。

---

## 一、系统架构与代码模块清单

### 1. 前端应用（`apps/web` · React + TypeScript + Vite）
- **主入口与接口层**：[App.tsx](file:///D:/projects/poe2-planner/apps/web/src/App.tsx)、[api.ts](file:///D:/projects/poe2-planner/apps/web/src/api.ts)
- **12 个核心界面组件**：
  - 顶部导航与导出/历史/账号入口：[TopBar.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/TopBar.tsx)
  - 左侧构筑控制栏（角色等级/升华、技能组与宝石、武器集绑定）：[LeftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/LeftPanel.tsx)
  - 中央可交互天赋树画布（WebP 图集、武器集红绿双色、热力图、触摸缩放）：[PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx)
  - 右侧面板（属性总结与进攻/生存数值）：[StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx)
  - 装备台与分屏穿戴编辑：[EquipmentWorkbench.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/EquipmentWorkbench.tsx)
  - 市集风词条打造器：[ItemModCraftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemModCraftPanel.tsx)
  - 装备替换 DPS / EHP 对比卡片：[ItemCompareCard.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemCompareCard.tsx)
  - 伤害乘区拆解与边际收益卡片：[DamageAnalysisCard.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/DamageAnalysisCard.tsx)
  - PoB2 Config 参数配置面板：[ConfigTabPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ConfigTabPanel.tsx)
  - 珠宝插槽弹窗：[JewelSocketModal.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/JewelSocketModal.tsx)
  - 个人隔离历史构筑抽屉：[BuildHistoryDrawer.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/BuildHistoryDrawer.tsx)
  - PoE 官方账号绑定与角色导入弹窗：[AccountBindModal.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/AccountBindModal.tsx)
- **4 个核心工具模块**：[equipment.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/equipment.ts)、[passivePoints.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/passivePoints.ts)、[search.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/search.ts)、[treeGraph.ts](file:///D:/projects/poe2-planner/apps/web/src/utils/treeGraph.ts)

### 2. 后端服务（`apps/server` · Fastify + TypeScript）
- **API 入口与静态预压缩缓存层**：[index.ts](file:///D:/projects/poe2-planner/apps/server/src/index.ts)
- **5 个元数据加载器**：
  - [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts)（天赋树、坐标、武器集支持、`isFreeAllocate` / `isMultipleChoiceOption`）
  - [itemModPoolLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/itemModPoolLoader.ts)（1,505 件基底全量汉化、合法词缀池与前后缀约束）
  - [uniqueItemLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/uniqueItemLoader.ts)（传奇装备数据库与中文映射）
  - [runeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/runeLoader.ts)（符文/灵魂核心插槽数据）
  - [jewelLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/jewelLoader.ts)（珠宝列表与属性池）
- **2 个按设备/浏览器隔离的持久化服务**：
  - [buildHistoryService.ts](file:///D:/projects/poe2-planner/apps/server/src/buildHistoryService.ts)
  - [poeAccountService.ts](file:///D:/projects/poe2-planner/apps/server/src/poeAccountService.ts)

### 3. 核心共享包（`packages/*`）
- **PoB2 Headless 计算池（`packages/pob-worker`）**：[src/index.ts](file:///D:/projects/poe2-planner/packages/pob-worker/src/index.ts) + [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua)
  - 已实现的 **8 个 LuaJIT Action**：`ping`、`get_gem_catalog`、`node_power`、`damage_analysis`、`evaluate_xml`、`inspect_xml`、`mutate_and_evaluate`、`import_character_json`。
- **构筑格式转换器（`packages/build-converter`）**：[src/index.ts](file:///D:/projects/poe2-planner/packages/build-converter/src/index.ts)，支持 `.build` / PoB2 分享码 / `.xml` / `pobb.in` / `poe2db.tw` 双向转换与校验。
- **繁简中文词典桥接（`packages/i18n-bridge`）**：[src/index.ts](file:///D:/projects/poe2-planner/packages/i18n-bridge/src/index.ts)
  - 已同步词典规模（见 [sync-meta.json](file:///D:/projects/poe2-planner/data/dictionaries/sync-meta.json)）：`stats` `2,431` 条、`items` `4,063` 条、`clientStrings` `156` 条、`poe2Names` `10,435` 条、`poe2Descriptions` `20,231` 条、`poe2UiAuto` `3,224` 条、`poe2CsdTemplates` `28,239` 条、`trade2EnStats` `8,317` 条。
- **前后端共享契约（`packages/shared`）**：[src/index.ts](file:///D:/projects/poe2-planner/packages/shared/src/index.ts)
  - `BuildMutations` 已完整支持：`level`、`className`、`ascendClassName`、`mainSocketGroup`、`mainActiveSkill`、`setSkillWeaponSet`、`activeWeaponSet`、`config`、`tree`（含 `weaponSet1Nodes` / `weaponSet2Nodes`）、`toggleGroup`、`toggleGem`、`updateGem`、`addGem`、`addSkillGroup`、`removeGem`、`equipItem`、`clearSlot`、`updateItemRunes`、`socketJewel`、`unsocketJewel`。

---

## 二、已完成核心功能全景（8 大模块）

1. **多格式构筑导入与导出**：支持桌面 PoB2 `.build` 反向导入与导出、PoB2 Base64 分享码、原生 `.xml`、`pobb.in` / `poe2db.tw` 网页链接，以及空白初始化构筑与范例加载。
2. **PoB2 原生 LuaJIT 计算与分析**：实时返回进攻面板（DPS、平均击中、暴击/命中等）与防御面板（HP/ES/护甲/闪避/抗性/EHP）；提供伤害乘区拆解、+20% Inc / 基础点伤 / 暴击等边际收益提示，以及周边天赋节点收益热力图（`node-power`）。
3. **天赋树画布与武器集全链路**：
   - 严格区分通用路径、一号手（红色）、二号手（绿色）节点分配与切换。
   - 支持技能组绑定 `set1` / `set2` / `通用`，自动联动 PoB2 切换对应武器与分支天赋重算。
   - 按 PoB2 原生规则校正常规上限 `(等级 - 1) + 24 + 额外点数`、武器集 `24`、升华 `8`，正确排除血法师免费节点与多选分支节点。
4. **装备工作台与 1,505 基底汉化打造器**：
   - 覆盖 1,505 件装备基底逐行中文效果与自带技能翻译，默认折叠符锻结界变体。
   - 市集风打造器按 PoB2 `GetModSpawnWeight` 约束合法词缀与前后缀上限；支持游戏内/市集文本智能识槽粘贴，以及传奇装备、符文镶嵌、珠宝插槽与装备替换盈亏对比。
5. **技能 / 宝石与构筑配置（Config）**：支持新增技能组、增删启停辅佐宝石、调整等级与品质，并在 Config 面板切换敌人状态与战斗增益条件。
6. **多端数据隔离与历史构筑管理**：通过 `poe2_uid` Cookie + `X-Client-Id` 请求头将数据读写隔离到 `users/<uid>.json`，支持历史记录保存、置顶、重命名、加载与删除。
7. **PoE 官方 OAuth 2.1 BFF 骨架 + JSON 兜底**：后端已实现 PKCE S256 授权流、角色列表拉取与角色转换导入，同时支持手动粘贴官方角色 API JSON 离线导入（当前等待 GGG 审批颁发 `Client ID / Secret`）。
8. **性能优化与移动端适配**：天赋树图标由 `4.7 MB` PNG 压至 `762 KB` WebP 图集，`/api/meta/*` 启用预压缩响应与 ETag 强缓存；`< 1024px` 视口具备 4-Tab 底部导航、单指平移/双指缩放、分屏装备台与响应式弹窗。

---

## 三、当前已上线后端 API 清单（共 34 条路由）

### 1. 健康检查、元数据与静态资源（13 条）
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/health` | 服务与 Worker 池健康状态 |
| `GET` | `/api/meta/tree` | 天赋树结构、节点坐标与免费/多选标记 |
| `GET` | `/api/meta/gems` | 全量技能/辅助宝石元数据（预压缩 + ETag） |
| `GET` | `/api/meta/jewels` | 珠宝元数据（预压缩 + ETag） |
| `GET` | `/api/meta/uniques` | 传奇装备池（预压缩 + ETag） |
| `GET` | `/api/meta/runes` | 符文/灵魂核心池（预压缩 + ETag） |
| `GET` | `/api/meta/item-bases` | 1,505 件装备基底全量汉化数据（预压缩 + ETag） |
| `GET` | `/api/meta/item-mods` | 指定 `baseName` 合法词缀池与权重约束 |
| `GET` | `/api/assets/tree-icons-active.webp` | 激活态天赋图集（WebP） |
| `GET` | `/api/assets/tree-icons-disabled.webp` | 未激活态天赋图集（WebP） |
| `GET` | `/api/assets/tree-icons-active.png` | 激活态天赋图集（PNG 兼容兜底） |
| `GET` | `/api/assets/tree-icons-disabled.png` | 未激活态天赋图集（PNG 兼容兜底） |
| `GET` | `/api/assets/icon` | PoE CDN 图标代理与磁盘缓存 |

### 2. 构筑读写、导出与计算（7 条）
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/sample` | 获取默认范例构筑计算结果 |
| `GET` | `/api/blank` | 获取空白初始构筑 |
| `POST` | `/api/import` | 导入分享码 / XML / `.build` / 外部链接 |
| `POST` | `/api/export` | 导出 `.build` / `.xml` / PoB2 分享码 |
| `POST` | `/api/calc/mutate` | 应用 `BuildMutations` 并触发 PoB2 重算 |
| `POST` | `/api/calc/node-power` | 计算当前点亮周边 1–4 步节点收益热力 |
| `POST` | `/api/calc/analysis` | 伤害乘区拆解与边际收益启发式分析 |

### 3. 装备解析与换装对比（2 条）
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `POST` | `/api/items/parse-zhtw` | 解析国际服繁中装备文本并智能识别可用槽位 |
| `POST` | `/api/items/compare` | 对比候选装备与当前穿戴装备的 DPS/EHP 变化 |

### 4. 官方 OAuth 与角色导入（7 条）
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/auth/poe/status` | 查询当前设备隔离会话的 PoE OAuth 状态 |
| `GET` | `/api/auth/poe/login` | 生成 PKCE 授权跳转地址 |
| `GET` | `/api/auth/poe/callback` | 接收 GGG OAuth 回调并写入隔离凭证 |
| `POST` | `/api/auth/poe/unbind` | 解绑当前设备授权 |
| `GET` | `/api/account/characters` | 拉取当前账号下 PoE2 角色列表 |
| `POST` | `/api/account/characters/:name/import` | 拉取指定角色详情并转化为构筑 |
| `POST` | `/api/account/import-character-json` | 直接粘贴官方角色 JSON 导入构筑 |

### 5. 历史构筑管理（5 条）
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/history` | 列出当前隔离空间的历史构筑 |
| `POST` | `/api/history` | 保存或更新当前构筑快照 |
| `PATCH` | `/api/history/:id` | 重命名或置顶指定历史记录 |
| `DELETE` | `/api/history/:id` | 删除指定历史记录 |
| `POST` | `/api/history/:id/load` | 加载历史构筑并重算最新面板 |

---

## 四、现状 vs 后续规划对照矩阵（Baseline vs Roadmap）

| 阶段 | 规划特性 | 当前已具备可复用底座 | 当前空白（待开发部分） |
| :--- | :--- | :--- | :--- |
| **OAuth 上线** | 官方授权登录全流程 | BFF、PKCE、隔离存储、域名 HTTPS 已全部完成 | 写入 GGG 颁发的 `Client ID / Secret`、为生产环境 Cookie 加 `; Secure`、真机联调 |
| **M1-1** | 五维一击线（Max Hit）+ 体检诊断 | [HeadlessBridge.lua](file:///D:/projects/poe2-planner/packages/pob-worker/lua/HeadlessBridge.lua) 已汇总 `mainOutput`；[StatsPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/StatsPanel.tsx) 已有基础防御显示 | 导出五维 Max Hit 与回蓝/需求属性对比指标，并新增诊断告警 UI |
| **M1-2** | 短链接一键分享（`/s/<code8>`） | 已有 [buildHistoryService.ts](file:///D:/projects/poe2-planner/apps/server/src/buildHistoryService.ts) 快照模式与导入链路 | 缺只读短链存储服务、`GET/POST /api/shares` 及前端分享页克隆入口 |
| **M2-3** | 词条打造器 → 官方市集一键搜装 | 词典 stat 已带官方 `trade.ids`；已有 [ItemModCraftPanel.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/ItemModCraftPanel.tsx) 和边际收益数据 | 缺 PoE2 Trade API JSON 拼装器及 Weighted Sum 权重直达链接 |
| **M3-4** | 项链涂油 Top 15 排行 + 配方 | 已有 `node_power` 批算框架与 [treeLoader.ts](file:///D:/projects/poe2-planner/apps/server/src/treeLoader.ts) 元数据 | 缺核心天赋 `recipe` 油瓶导出、`anoint_power` Lua 动作及涂油对比 UI |
| **M3-5** | 多技能合并总输出（`Full DPS`） | 已有技能组切换、`mainActiveSkill` 与单组重算 | 缺 `includeInFullDPS` / `groupCount` 透传、置顶合并面板及明细占比 |
| **M3-6** | A / B 构筑差异对比 | 已有 [BuildHistoryDrawer.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/BuildHistoryDrawer.tsx) 多构筑存储与计算结果 | 缺双构筑勾选、数值差额计算、天赋增删高亮与换装 diff 弹窗 |
| **M4-7** | 天赋撤回/重做 + 累计属性汇总 | 前端状态均集中于 [App.tsx](file:///D:/projects/poe2-planner/apps/web/src/App.tsx) 与 [PassiveTreeCanvas.tsx](file:///D:/projects/poe2-planner/apps/web/src/components/PassiveTreeCanvas.tsx) | 缺节点与武器集 20 步历史栈、`Ctrl+Z`/`Ctrl+Y` 与已点属性累计浮窗 |
| **M4-8** | 多阶段构筑预设（开荒→毕业） | PoB2 底层原生支持 `<Spec>` / `ItemSet` / `SkillSet` | 缺 Lua 导出/切换多 Preset 的接口与前端下拉切换器 |

---

## 五、当前已知边界与运维关注点（结合运行摘要）

1. **GGG OAuth 尚在审批期**：线上已配置好域名和回调 URI，收到邮件后方能激活官方一键登录。
2. **`/api/assets/icon` 外部图标拉取存在冷启动长尾**：近期脱敏日志显示近 7 天 329 次请求中出现 1 次 `502`（`10498.9ms`）及数次 4–8 秒长尾，提示对上游 PoE CDN 网络超时与并发缓存策略可做进一步保护。
3. **复杂构筑加载偶发 5000ms 计算超时**：脱敏日志捕捉到 1 次 `POST /api/history/:id/load` 因 `PoB2 计算超时 (5000ms)` 触发 Worker 重置并返 `500`，后续可评估对大构筑适当放宽单次评估超时或在队列空闲时预热 Worker。
