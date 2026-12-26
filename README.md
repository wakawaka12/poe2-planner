# poe2-planner

Path of Exile 2 配装模拟器 —— 用 **国际服繁中词条** 做构筑规划、装备工作台、天赋树加点与 DPS/防御实时计算。

前端 React 18 + Vite + Tailwind 4，后端 Fastify BFF，计算内核直接跑 **Path of Building PoE2** 的 Lua 源码（无头 LuaJIT 常驻进程 + NDJSON 桥），并叠加一层简繁中文词典桥接，让简中玩家能用「闪电伤害 / 暗金 / 爆伤」这类社区黑话直接检索繁中词条。

### 核心能力与近期新增特性
- **PoE2 1.0 全量数据与中文映射**：升级至 PoB2 0.26.0 / `1_0` 天赋树与图集、最新繁中词典与 1.0 职业/升华中文映射；天赋图集已转 WebP 并启用预压缩 ETag 缓存。
- **完整构筑导入与反向还原**：支持 PoB2 分享码 / XML、`pobb.in` / `poe2db.tw` / `pob.cool` 免装同步链接及官方 `.build` 文件反向导入（含跨初始点珠宝支持与天赋识别）。
- **双语装备文本解析与全局试穿对比**：兼容国际服繁/简中 `Ctrl+C`、`Ctrl+Alt+C` 高级词缀区间与英文交易市场文本，支持剪贴板自动识别与全局 `Ctrl+V` 换装前 DPS/防御实时对比（`ItemCompareCard`）。
- **伤害乘区拆解与高阶收益分析**：提供 Inc / More 乘区详拆、多技能 Full DPS、五维一击线体检、周边天赋边际收益、珠宝半径圆环排行及项链涂油 Top 15 排行。
- **第三套武器（WS3）全链路**：打通决斗者 Master at Arms 第三套武器槽位与相关 UI。
- **短链分享、历史构筑与移动端适配**：支持短链分享（`/api/shares`）、按设备/浏览器隔离的历史构筑管理（`BuildHistoryDrawer`）、`localStorage` 自动保存、侧栏折叠（快捷键 `[` / `]` / `\`）及手机端响应式 4 Tab 底部导航。

---

## 它解决什么问题

PoB2（Path of Building PoE2）本身很好用，但：

- 它是桌面 Lua 应用，无法嵌进网页做交互式配装器；
- 词条体系是**国际服繁中**，简中玩家搜「护盾」「灵魂」「爆伤」搜不到；
- 装备需要手打或粘贴，缺一个「粘贴繁中装备文本 → 结构化词条 → 直接穿到构筑上」的链路。

这个项目把 PoB2 的计算内核抽成可被 Node 调用的服务，再在前面套一层繁中优先、简繁互通的中文层。

## 架构

```
apps/
  web/                 React 18 + Vite + Tailwind 4 前端
    src/App.tsx          主壳：加载 meta、维护构筑 XML 与计算结果
    src/components/
      PassiveTreeCanvas  天赋树画布（雪碧图集 + 连线剪枝 + 搜索高亮）
      EquipmentWorkbench 装备工作台（槽位、符文、词条、粘贴解析）
      JewelSocketModal   珠宝孔位弹窗（传奇珠宝模板）
      LeftPanel          技能组 / 天赋 / 装备侧栏
      StatsPanel         DPS 与防御面板（含与上一次计算的对比）
      TopBar             导入 / 导出 / 分享码 / 简繁切换
  server/              Fastify BFF（默认 127.0.0.1:3100）
    src/index.ts         路由聚合 + 词典富化（enrichCalcResult）
    src/treeLoader.ts    天赋树 0_5：坐标、连线、图标图集索引
    src/*Loader.ts       传奇装备 / 传奇珠宝 / 符文元数据装载

packages/
  shared/              跨端类型 + 简繁黑话别名表（CN_TW_ALIAS_MAP）
  i18n-bridge/         词典装载、繁中装备文本解析、英→繁中回退翻译
  build-converter/     PoB2 分享码 <-> XML <-> 官方 .build 文件
  pob-worker/          LuaJIT 常驻进程封装（NDJSON、超时熔断、崩溃自愈）
    lua/HeadlessBridge.lua  在标准 LuaJIT 下垫掉 PoB2 的扩展语法

scripts/
  sync-data.ts         从上游拉取并裁剪繁中词典
  build-tree-sprites.ts 把 PoB2 的 BC1/DDS 图集解码重打包成 PNG 雪碧图
  verify-m1.ts         端到端验收（检索 / 解析 / 计算 / 导出）
  check-*.ts           词条与装备覆盖率体检
```

### 计算链路

```
浏览器  --POST /api/calc/mutate {xml, mutations}-->  Fastify
                                                      |
                                          PobWorkerPool（串行队列）
                                                      | stdin NDJSON
                                            luajit HeadlessBridge.lua
                                                      | cwd = vendor/PathOfBuilding-PoE2/src
                                                 PoB2 原生计算
                                                      | stdout NDJSON
                                                      v
                       offence / defence / buildInfo / state / xml
```

`pob-worker` 做了三件关键的事：请求串行化（PoB 全局状态不重入）、5s 超时后杀进程重建、以及捕获 `Modules/` `Classes/` 类内部报错时重启干净 Worker 重试一次。

### 中文层

- `i18n-bridge` 装载四份词典：词条（stats）、物品（items）、客户端字符串（client_strings）、以及 CSD 文本模板。
- 繁中装备文本解析走「模板匹配 + 占位符正则」，把 `增加 45% 閃電傷害` 还原成 `statRef` + 数值。
- 简中检索走 `expandCnQueryToTerms`：OpenCC 简→繁 + `CN_TW_ALIAS_MAP` 黑话展开，两路并集去匹配。
- 展示层用 `formatTerm` 只在字形上做繁/简切换，**不换译名体系**——保证和国际服客户端一致。

## 快速开始

### 依赖

- Node.js ≥ 20，pnpm ≥ 9
- Windows（当前 `pob-worker` 默认指向 `tools/luajit/luajit.exe`；其他平台用 `POB_LUAJIT_BIN` 覆盖）

### 1. 准备第三方源码

`vendor/` 不进版本库（PoB2 本体 + build-forge 合计约 900MB）。跑一次引导脚本，按固定 commit 拉取：

```powershell
pwsh -File scripts/bootstrap.ps1
```

它等价于：

```powershell
git clone https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git vendor/PathOfBuilding-PoE2
git -C vendor/PathOfBuilding-PoE2 checkout 3d6df1a6600976d50131baa5698e606f31e51db5
git clone https://github.com/chesler410/poe2-build-forge.git vendor/poe2-build-forge
git -C vendor/poe2-build-forge checkout 689b38b714d91d89f4b73ff818b14d047ffd78c8
```

### 2. 准备 LuaJIT

需要一个 **LuaJIT 2.1** 运行时（Windows 下要 `luajit.exe`、`lua51.dll`、`lua/`、`luarocks.exe`）放到 `tools/luajit/`：

```powershell
scoop install luajit          # 或者从 luajit.org 自行编译
# 然后把 luajit.exe / lua51.dll / lua/ 拷到 tools/luajit/
```

也可以完全不放到默认位置，用环境变量指定：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `POB_LUAJIT_BIN` | `tools/luajit/luajit.exe` | LuaJIT 可执行文件 |
| `POB_SRC_DIR` | `vendor/PathOfBuilding-PoE2/src` | PoB2 源码目录（worker 的 cwd） |
| `POB_RUNTIME_DIR` | `vendor/PathOfBuilding-PoE2/runtime` | PoB2 的 dll 运行时 |
| `PORT` / `HOST` | `3100` / `127.0.0.1` | BFF 监听地址 |

### 3. 安装与构建

```powershell
pnpm install
pnpm build:forge      # 编译 build-forge 的 schema + core
pnpm sync-data        # 拉取繁中词典到 data/dictionaries/
```

词典与天赋树雪碧图已经随仓库提供（`data/dictionaries/`、`data/assets/`）。想更新到最新游戏版本时重跑 `pnpm sync-data`；图集重打包用：

```powershell
pnpm tsx scripts/build-tree-sprites.ts
```

### 4. 启动

```powershell
pnpm dev:server       # 终端 A：Fastify BFF，http://127.0.0.1:3100
pnpm dev:web          # 终端 B：Vite，http://127.0.0.1:5173
```

Vite 把 `/api` 反代到 3100。打开 5173 就能用。

### 5. 验收

```powershell
pnpm typecheck          # 全量 workspace TypeScript 类型检查
pnpm verify:m1          # 检索 / 装备解析 / 计算 / 导出 四段端到端断言
pnpm verify:regression  # 回归测试集
```

## HTTP 接口

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/health` | Worker 存活 + 节点/技能/词条数量 |
| GET | `/api/meta/tree` | 天赋树坐标、连线、图集索引 |
| GET | `/api/meta/gems` | 技能石元数据（含繁中名与图标） |
| GET | `/api/meta/uniques` | 传奇装备模板（按槽位归类） |
| GET | `/api/meta/jewels` | 传奇珠宝模板 |
| GET | `/api/meta/runes` | 符文 / 灵魂核心及其可镶嵌槽位 |
| GET | `/api/meta/item-bases` | 装备基底元数据（含基底词缀与自带技能汉化） |
| GET | `/api/meta/item-mods` | 指定基底的词缀池（`?baseName=`） |
| GET | `/api/assets/tree-icons-*.webp` / `.png` | 天赋树雪碧图集（active / disabled） |
| GET | `/api/sample` | 内置示例构筑的计算结果 |
| GET | `/api/blank` | 空白构筑（1 级，Spark） |
| POST | `/api/import` | 接受 PoB2 分享码 / XML / `.build` / `pobb.in`、`poe2db.tw`、`pob.cool` 链接 |
| POST | `/api/calc/mutate` | 对 XML 施加一次变更并重算 |
| POST | `/api/calc/analysis` | 主力技能 Inc/More 伤害乘区拆解与词缀提升测算 |
| POST | `/api/calc/node-power` | 周边天赋节点 DPS/EHP 边际收益计算 |
| POST | `/api/calc/anoints` | 项链涂油 Top 15 收益排行 |
| POST | `/api/items/parse-zhtw` | 解析国际服繁/简中（含 `Ctrl+Alt+C`）或英文市集装备文本 |
| POST | `/api/items/compare` | 候选装备穿戴前 DPS/防御差异对比 |
| POST | `/api/export` | 导出 `.build` / `.xml` / PoB2 分享码 |
| POST/GET | `/api/shares` / `/api/shares/:code` | 创建与读取短链构筑分享 |
| GET/POST/PATCH/DELETE | `/api/history` | 历史构筑存储、置顶、删除与 `/api/history/:id/load` 一键切换 |
| GET | `/api/assets/icon?u=` | GGG CDN 图标代理 + 本地磁盘缓存（严格白名单） |

`/api/assets/icon` 只允许 `https://web.poecdn.com`，按 URL 的 SHA-256 落盘到 `data/cache/icons/`，避免开放代理与 SSRF。

## Linux 生产部署要点（OpenCloudOS / CentOS / Ubuntu）

1. **安装系统 LuaJIT 与 `lua-utf8.so`**：
   - 安装 `luajit` 与 `luajit-devel`，使用 `gcc -O2 -shared -fPIC` 从 `luautf8` 源码编译出 `lua-utf8.so` 并放入 `/usr/local/lib/lua/5.1/`。
   - 保留 `vendor/PathOfBuilding-PoE2/runtime/lua/`（提供纯 Lua `xml.lua`、`dkjson.lua` 等基础模块）。
2. **构建前端并托管**：
   - 本地或构建机执行 `pnpm --filter @poe2-planner/web build` 生成 `apps/web/dist/`，由 Nginx 托管静态资源并将 `/api/` 反向代理至 Fastify（默认 `127.0.0.1:3100`）。
3. **Systemd 守护后端**：
   - 显式设置 `POB_LUAJIT_BIN=/usr/bin/luajit`、`HOST=127.0.0.1`、`PORT=3100`，通过 `node_modules/.bin/tsx apps/server/src/index.ts` 启动（建议配置 `MemoryMax` 与 `Restart=on-failure`）。
   - 其他超时阈值可在根目录 `.env` 中参考 `.env.example` 配置（`POB_STARTUP_TIMEOUT_MS`、`POB_REQUEST_TIMEOUT_MS`、`POB_BATCH_TIMEOUT_MS`）。

## 一些实现取舍

- **为什么用常驻 LuaJIT 进程而不是每次 spawn**：PoB2 启动要加载几百个 Lua 模块，冷启动秒级；配装器每点一个天赋都要重算，必须复用进程。
- **为什么请求必须串行**：PoB2 的计算是全局状态机，并发调用会互相污染。`PobWorkerPool` 用一条 Promise 链把请求排队。
- **为什么垫 `HeadlessBridge.lua`**：PoB2 依赖 PoB 自带的 LuaJIT 扩展语法（`+=`、`?.`），标准 LuaJIT 跑不了。桥接层在 `loadfile` 阶段做源码改写，让上游代码一行不用改。
- **为什么繁中优先**：国际服的词条文本是繁中，所有解析、匹配、导出都以繁中为真值源；简中只是显示层的字形转换 + 检索层的别名展开。这样不会因为"翻译"和游戏实际文本对不上而导致词条匹配失败。
- **雪碧图为什么自己解码**：PoB2 的图集是 BC1 压缩的 DDS，浏览器不支持。`build-tree-sprites.ts` 手写 BC1 解码 + 双线性重采样 + PNG 编码（含 CRC32），零第三方图像依赖。

## 数据来源

- [PathOfBuildingCommunity/PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) —— 计算内核、天赋树数据、基础物品
- [chesler410/poe2-build-forge](https://github.com/chesler410/poe2-build-forge) —— 官方 `.build` 文件映射与 JSON Schema 校验
- [Kvan7/Exiled-Exchange-2](https://github.com/Kvan7/Exiled-Exchange-2) —— 繁中词条 / 物品 / 客户端字符串
- [Orangeeewei/poe-ninja-pob-zh](https://github.com/Orangeeewei/poe-ninja-pob-zh) —— 繁中名称与 CSD 文本模板
- 图标与天赋图集版权归 Grinding Gear Games 所有

## 说明

个人学习 / 自用项目，与 Grinding Gear Games 无关。游戏素材仅用于本地展示。
