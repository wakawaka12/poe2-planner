import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import {
  convertPobToBuildFile,
  encodePobXmlToCode,
  resolveImportInput,
  type BuildImportGemMeta,
  type BuildImportUniqueMeta
} from '@poe2-planner/build-converter';
import {
  ASCENDANCY_ZH_TW,
  CLASS_ZH_TW,
  loadDictionaries,
  lookupGemZhTw,
  lookupItemIcon,
  lookupRuneIcon,
  parsePobRawItemDetails,
  parseZhTwItem,
  resolveSlotsFromItemClass,
  translateNameEnToZhTw,
  translateSkillLineEnToZhTw,
  translateSkillTagsEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import { PobWorkerPool } from '@poe2-planner/pob-worker';
import type {
  AnointRankItem,
  AnointRankResult,
  BuildHistorySource,
  BuildMutations,
  CalcResult,
  GemMetaItem,
  RuneMetaItem,
  TreeMetaResponse,
  UniqueItemTemplate
} from '@poe2-planner/shared';
import { BuildHistoryService } from './buildHistoryService.js';
import { loadItemModPool } from './itemModPoolLoader.js';
import { loadUniqueJewels } from './jewelLoader.js';
import { loadRunesMeta } from './runeLoader.js';
import { ShareService } from './shareService.js';
import { loadTreeMeta } from './treeLoader.js';
import { loadUniqueItems } from './uniqueItemLoader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');
const DICT_DIR = join(REPO_ROOT, 'data', 'dictionaries');
const ASSETS_DIR = join(REPO_ROOT, 'data', 'assets');
const ICON_CACHE_DIR = join(REPO_ROOT, 'data', 'cache', 'icons');
const SAMPLE_XML_PATH = join(
  REPO_ROOT,
  'vendor',
  'poe2-build-forge',
  'packages',
  'core',
  'tests',
  'fixtures',
  'pob-L39C--IgzGad.xml'
);

const BLANK_BUILD_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="1" targetVersion="0_1" className="Witch" ascendClassName="None" characterLevelAutoMode="false" mainSocketGroup="1" viewMode="TREE"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="1" ascendClassId="0" nodes=""/>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" slot="" mainActiveSkill="1" mainActiveSkillCalcs="1">
        <Gem nameSpec="Spark" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <ItemSet id="1"/>
  </Items>
</PathOfBuilding2>`;

const VALID_SCOPE_RE = /^[a-f0-9]{24,64}$/;
const SCOPE_COOKIE_NAME = 'poe2_uid';

function parseCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eqIdx + 1).trim());
    }
  }
  return undefined;
}

function appendScopeCookie(reply: FastifyReply, scopeId: string): void {
  // 生产环境可能通过纯 HTTP 端口访问，因此不加 Secure 属性；HttpOnly + SameSite=Lax 保障多设备隔离
  const cookieVal = `${SCOPE_COOKIE_NAME}=${scopeId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`;
  const existing = reply.getHeader('Set-Cookie');
  if (!existing) {
    reply.header('Set-Cookie', cookieVal);
  } else if (Array.isArray(existing)) {
    reply.header('Set-Cookie', [...existing.map(String), cookieVal]);
  } else {
    reply.header('Set-Cookie', [String(existing), cookieVal]);
  }
}

function resolveUserScopeId(req: FastifyRequest, reply: FastifyReply): string {
  reply.header('Cache-Control', 'no-store, private');
  const cookieRaw = parseCookieValue(req.headers.cookie, SCOPE_COOKIE_NAME)?.trim().toLowerCase();
  const headerRaw =
    typeof req.headers['x-client-id'] === 'string'
      ? req.headers['x-client-id'].trim().toLowerCase()
      : undefined;

  if (cookieRaw && VALID_SCOPE_RE.test(cookieRaw)) {
    return cookieRaw;
  }
  if (headerRaw && VALID_SCOPE_RE.test(headerRaw)) {
    appendScopeCookie(reply, headerRaw);
    return headerRaw;
  }
  const generated = randomBytes(16).toString('hex');
  appendScopeCookie(reply, generated);
  return generated;
}

function createCachedJsonPayload(data: unknown, maxAgeSec = 86400) {
  const rawBuf = Buffer.from(JSON.stringify(data), 'utf8');
  const gzBuf = gzipSync(rawBuf, { level: 6 });
  const etag = `"${createHash('sha1').update(rawBuf).digest('hex').slice(0, 16)}"`;
  const cacheControl = `public, max-age=${maxAgeSec}, stale-while-revalidate=604800`;

  return {
    send(req: FastifyRequest, reply: FastifyReply) {
      if (req.headers['if-none-match'] === etag) {
        return reply
          .status(304)
          .header('ETag', etag)
          .header('Cache-Control', cacheControl)
          .header('Vary', 'Accept-Encoding')
          .send();
      }
      const ae = String(req.headers['accept-encoding'] ?? '');
      if (ae.includes('gzip')) {
        return reply
          .header('Content-Type', 'application/json; charset=utf-8')
          .header('Content-Encoding', 'gzip')
          .header('ETag', etag)
          .header('Cache-Control', cacheControl)
          .header('Vary', 'Accept-Encoding')
          .send(gzBuf);
      }
      return reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('ETag', etag)
        .header('Cache-Control', cacheControl)
        .header('Vary', 'Accept-Encoding')
        .send(rawBuf);
    }
  };
}

function enrichSkillTextFields(
  target: {
    description?: string;
    descriptionZhTw?: string;
    tagString?: string;
    tagsZhTw?: string[];
    statLines?: string[];
    statLinesZhTw?: string[];
    qualityStatLines?: string[];
    qualityStatLinesZhTw?: string[];
  },
  dict: DictionaryIndex
) {
  if (target.description) {
    target.descriptionZhTw = translateSkillLineEnToZhTw(target.description, dict).text;
  }
  if (target.tagString) {
    target.tagsZhTw = translateSkillTagsEnToZhTw(target.tagString, dict);
  }
  if (Array.isArray(target.statLines) && target.statLines.length > 0) {
    target.statLinesZhTw = target.statLines.map(
      (line) => translateSkillLineEnToZhTw(line, dict).text
    );
  }
  if (Array.isArray(target.qualityStatLines) && target.qualityStatLines.length > 0) {
    target.qualityStatLinesZhTw = target.qualityStatLines.map(
      (line) => translateSkillLineEnToZhTw(line, dict).text
    );
  }
}

function resolveGemDisplayMeta(
  rawName: string,
  dict: DictionaryIndex,
  extraByLower?: Map<string, { nameZhTw?: string; icon?: string }>
): { name: string; icon?: string } {
  const direct = lookupGemZhTw(rawName, dict);
  if (direct) {
    return { name: direct.name, icon: direct.icon };
  }
  const trimmed = rawName.trim();
  const extraDirect = extraByLower?.get(trimmed.toLowerCase());
  if (extraDirect?.nameZhTw) {
    return { name: extraDirect.nameZhTw, icon: extraDirect.icon };
  }

  const tierMatch = trimmed.match(/^(.*?)\s+(I|II|III|IV|V)$/);
  if (tierMatch) {
    const baseEn = tierMatch[1].trim();
    const roman = tierMatch[2];
    const baseHit =
      lookupGemZhTw(baseEn, dict) ??
      lookupGemZhTw(`${baseEn} Support`, dict) ??
      lookupGemZhTw(`${baseEn} I`, dict);
    if (baseHit) {
      const cleanZh = baseHit.name.replace(/\s+(I|II|III|IV|V)$/, '').trim();
      return { name: `${cleanZh} ${roman}`, icon: baseHit.icon };
    }
    const extraBase =
      extraByLower?.get(baseEn.toLowerCase()) ??
      extraByLower?.get(`${baseEn} i`.toLowerCase());
    if (extraBase?.nameZhTw) {
      const cleanZh = extraBase.nameZhTw.replace(/\s+(I|II|III|IV|V)$/, '').trim();
      return { name: `${cleanZh} ${roman}`, icon: extraBase.icon };
    }
    const zhBase = translateNameEnToZhTw(baseEn, dict);
    return { name: `${zhBase} ${roman}` };
  }

  return { name: translateNameEnToZhTw(trimmed, dict) };
}

const FULL_DPS_AGG_ZH_TW: Record<string, string> = {
  'Best Ignite DPS': '最高點燃 DPS',
  'Best Bleed DPS': '最高流血 DPS',
  'Best Poison DPS': '最高中毒 DPS',
  'Best Burning Ground DPS': '最高燃燒地面 DPS',
  'Best Caustic Ground DPS': '最高腐蝕地面 DPS',
  'Best Corr. Blood DPS': '最高腐化之血 DPS',
  'Full Impale DPS': '穿刺總 DPS',
  'Full Decay DPS': '腐朽總 DPS',
  'Full DoT DPS': '綜合持續傷害 DPS',
  'Full Culling DPS': '斬殺等效 DPS'
};

function enrichCalcResult(res: CalcResult, dict: DictionaryIndex): CalcResult {
  if (res.buildInfo?.mainSkillName) {
    res.buildInfo.mainSkillNameZhTw = resolveGemDisplayMeta(
      res.buildInfo.mainSkillName,
      dict
    ).name;
  }
  if (Array.isArray(res.offence?.fullDpsSkills)) {
    for (const sk of res.offence.fullDpsSkills) {
      if (sk.name) {
        sk.nameZhTw =
          FULL_DPS_AGG_ZH_TW[sk.name] ?? resolveGemDisplayMeta(sk.name, dict).name;
      }
    }
  }
  if (!res.state) return res;
  res.state.classNameZhTw = CLASS_ZH_TW[res.state.className] ?? res.state.className;
  res.state.ascendClassNameZhTw =
    ASCENDANCY_ZH_TW[res.state.ascendClassName] ?? res.state.ascendClassName;

  for (const group of res.state.skills) {
    for (const gem of group.gems) {
      if (gem.nameSpec) {
        const meta = resolveGemDisplayMeta(gem.nameSpec, dict);
        gem.nameZhTw = meta.name;
        if (meta.icon) gem.icon = meta.icon;
      }
      enrichSkillTextFields(gem, dict);
    }

    for (const act of group.activeSkills ?? []) {
      if (act.name) {
        const meta = resolveGemDisplayMeta(act.name, dict);
        act.nameZhTw = meta.name;
        if (meta.icon) act.icon = meta.icon;
      }
      if (act.triggeredBy) {
        act.triggeredByZhTw = resolveGemDisplayMeta(act.triggeredBy, dict).name;
      }
      act.supportNamesZhTw = (act.supportNames ?? []).map(
        (supName) => resolveGemDisplayMeta(supName, dict).name
      );
      enrichSkillTextFields(act, dict);
    }
  }

  for (const item of res.state.items) {
    if (item.id > 0) {
      const rarityUpper = (item.rarity || '').toUpperCase();
      if (rarityUpper === 'UNIQUE' && item.name) {
        item.nameZhTw = translateNameEnToZhTw(item.name, dict);
      }
      if (item.baseName) {
        item.baseNameZhTw = translateNameEnToZhTw(item.baseName, dict);
      }
      const details = parsePobRawItemDetails(item.raw, dict);
      item.mods = details.mods;
      item.runes = details.runes.map((r) => ({
        ...r,
        icon: lookupRuneIcon(r.en, dict)
      }));
      item.itemLevel = details.itemLevel;
      item.quality = details.quality;
      item.corrupted = details.corrupted;
      item.icon = lookupItemIcon(
        item.name,
        item.baseName,
        item.rarity,
        dict,
        item.augmentSpecificType
      );
      const rawRuneNames = Array.isArray(item.runeNames) ? item.runeNames : [];
      item.runeSlots = rawRuneNames.map((en) => ({
        en,
        zhTw: en ? translateNameEnToZhTw(en, dict) : '',
        icon: en ? lookupRuneIcon(en, dict) : undefined
      }));
    } else {
      item.mods = [];
      item.runes = [];
      item.runeSlots = [];
    }
  }

  for (const jewel of res.state.jewels ?? []) {
    if (jewel.itemId > 0) {
      const rarityUpper = (jewel.rarity || '').toUpperCase();
      if (rarityUpper === 'UNIQUE' && jewel.name) {
        jewel.nameZhTw = translateNameEnToZhTw(jewel.name, dict);
      }
      if (jewel.baseName) {
        jewel.baseNameZhTw = translateNameEnToZhTw(jewel.baseName, dict);
      }
      jewel.icon = lookupItemIcon(
        jewel.name,
        jewel.baseName,
        jewel.rarity,
        dict,
        'jewel'
      );
      const details = parsePobRawItemDetails(jewel.raw, dict);
      jewel.mods = details.mods;
    } else {
      jewel.mods = [];
    }
  }
  return res;
}

async function main() {
  const app = Fastify({
    logger: { level: 'info' },
    bodyLimit: 4 * 1024 * 1024
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-Client-Id']
  });

  const buildHistory = new BuildHistoryService(REPO_ROOT);
  const shareService = new ShareService(REPO_ROOT);

  console.log('[server] 加载国际服繁中词典...');
  const dictIndex = await loadDictionaries(DICT_DIR);

  console.log('[server] 构建天赋树 1_0 坐标与繁中索引...');
  const treeMeta: TreeMetaResponse = await loadTreeMeta(REPO_ROOT, dictIndex);
  const uniqueJewels = await loadUniqueJewels(REPO_ROOT, dictIndex);
  const uniqueItems: UniqueItemTemplate[] = await loadUniqueItems(REPO_ROOT, dictIndex);
  const runesMeta: RuneMetaItem[] = await loadRunesMeta(REPO_ROOT, dictIndex);
  const itemModPool = await loadItemModPool(REPO_ROOT, dictIndex);
  console.log(
    `[server] 已装载可打造基底 ${itemModPool.bases.length} 件，原生词缀模板 ${itemModPool.allModsCount} 条`
  );

  const gemsByRefMap = new Map<string, GemMetaItem>();
  for (const it of dictIndex.bundle.items) {
    if (it.namespace !== 'GEM' || !it.name || !it.refName) continue;
    const key = it.refName.trim().toLowerCase();
    const existing = gemsByRefMap.get(key);
    const candidate: GemMetaItem = {
      nameZhTw: it.name,
      refName: it.refName,
      category: it.category ?? 'Skill Gem',
      isSupport: (it.category ?? '').toLowerCase().includes('support'),
      icon: it.icon
    };
    if (!existing || (!existing.icon && candidate.icon)) {
      gemsByRefMap.set(key, candidate);
    }
  }
  const gemsMeta: GemMetaItem[] = [...gemsByRefMap.values()];

  console.log('[server] 预热 PoB2 Headless LuaJIT Worker...');
  const pobPool = new PobWorkerPool();
  await pobPool.start();
  console.log('[server] PoB2 Worker 就绪');

  const importGemsByGameId = new Map<string, BuildImportGemMeta>();
  const importUniquesByName = new Map<string, BuildImportUniqueMeta>();
  for (const u of uniqueItems) {
    importUniquesByName.set(u.name.trim().toLowerCase(), {
      name: u.name,
      nameZhTw: u.nameZhTw,
      baseName: u.baseName,
      rawTemplate: u.rawTemplate
    });
  }

  try {
    const gemCatalog = await pobPool.getGemCatalog();
    const catalogByLower = new Map(
      Object.entries(gemCatalog).map(([name, info]) => [name.toLowerCase(), { name, info }])
    );
    for (const [gemName, info] of Object.entries(gemCatalog)) {
      const targetGemId = info.pobGemId || info.gameId;
      if (targetGemId) {
        const meta: BuildImportGemMeta = {
          name: gemName,
          gameId: targetGemId,
          altGameId: info.gameId || undefined,
          variantId: info.variantId,
          grantedEffectId: info.grantedEffectId,
          isSupport: Boolean(info.isSupport)
        };
        for (const idStr of [info.pobGemId, info.gameId]) {
          if (!idStr) continue;
          importGemsByGameId.set(idStr.trim().toLowerCase(), meta);
          importGemsByGameId.set(
            idStr.trim().replace('/Gem/', '/Gems/').toLowerCase(),
            meta
          );
        }
      }

      // 将 PoB2 原生辅助宝石（含 I / II / III 阶级变体）及族谱信息补齐进前端目录
      const lowName = gemName.toLowerCase();
      const existing = gemsByRefMap.get(lowName);
      if (existing) {
        existing.tier = info.tier ?? existing.tier ?? 0;
        existing.gemFamily = info.gemFamily || existing.gemFamily || '';
        existing.naturalMaxLevel = info.naturalMaxLevel ?? (existing.isSupport ? 1 : 20);
        existing.variantId = info.variantId || existing.variantId;
        existing.gameId = info.gameId || existing.gameId;
      } else if (info.isSupport) {
        const familyHit = info.gemFamily
          ? gemsByRefMap.get(info.gemFamily.toLowerCase()) ??
            gemsByRefMap.get(`${info.gemFamily} i`.toLowerCase())
          : undefined;
        const resolved = resolveGemDisplayMeta(gemName, dictIndex, gemsByRefMap);
        const created: GemMetaItem = {
          nameZhTw: resolved.name,
          refName: gemName,
          category: 'Support Gem',
          isSupport: true,
          tier: info.tier ?? 0,
          gemFamily: info.gemFamily || '',
          naturalMaxLevel: info.naturalMaxLevel ?? 1,
          variantId: info.variantId || undefined,
          gameId: info.gameId || undefined,
          icon: resolved.icon ?? familyHit?.icon
        };
        gemsByRefMap.set(lowName, created);
      }
    }

    gemsMeta.length = 0;
    gemsMeta.push(...gemsByRefMap.values());
    gemsMeta.sort((a, b) => {
      if (a.isSupport !== b.isSupport) return a.isSupport ? 1 : -1;
      const famA = (a.gemFamily || a.refName).toLowerCase();
      const famB = (b.gemFamily || b.refName).toLowerCase();
      if (famA !== famB) return famA.localeCompare(famB);
      const tierDiff = (a.tier ?? 0) - (b.tier ?? 0);
      if (tierDiff !== 0) return tierDiff;
      return a.refName.localeCompare(b.refName);
    });

    let enrichedCount = 0;
    const skillDescByLower = new Map<string, string>();
    for (const gemItem of gemsMeta) {
      const hit =
        gemCatalog[gemItem.refName] ?? catalogByLower.get(gemItem.refName.toLowerCase())?.info;
      if (hit?.description) {
        gemItem.descriptionZhTw = translateSkillLineEnToZhTw(hit.description, dictIndex).text;
        skillDescByLower.set(gemItem.refName.toLowerCase(), gemItem.descriptionZhTw);
        enrichedCount++;
      }
      if (hit?.tagString) {
        gemItem.tagsZhTw = translateSkillTagsEnToZhTw(hit.tagString, dictIndex);
      }
    }
    for (const [skillName, info] of Object.entries(gemCatalog)) {
      const low = skillName.toLowerCase();
      if (info?.description && !skillDescByLower.has(low)) {
        skillDescByLower.set(low, translateSkillLineEnToZhTw(info.description, dictIndex).text);
      }
    }

    let baseSkillDescCount = 0;
    for (const base of itemModPool.bases) {
      if (!base.grantedSkillName) continue;
      const low = base.grantedSkillName.toLowerCase();
      const aliasLow = low === 'skeletal warrior minion' ? 'skeletal warrior' : low;
      const desc = skillDescByLower.get(low) ?? skillDescByLower.get(aliasLow);
      if (desc) {
        base.grantedSkillDescZhTw = desc;
        baseSkillDescCount++;
      }
    }
    console.log(
      `[server] 已丰富宝石描述词库: ${enrichedCount}/${gemsMeta.length}，基底自带技能说明: ${baseSkillDescCount}`
    );
  } catch (err) {
    console.warn('[server] 获取宝石目录描述失败:', (err as Error).message);
  }

  const treeMetaPayload = createCachedJsonPayload(treeMeta);
  const gemsMetaPayload = createCachedJsonPayload({ gems: gemsMeta });
  const jewelsMetaPayload = createCachedJsonPayload({ jewels: uniqueJewels });
  const uniquesMetaPayload = createCachedJsonPayload({ uniques: uniqueItems });
  const runesMetaPayload = createCachedJsonPayload({ runes: runesMeta });
  const itemBasesPayload = createCachedJsonPayload({ ok: true, bases: itemModPool.bases });

  app.get('/api/health', async () => {
    const pingOk = await pobPool.ping();
    return {
      ok: pingOk,
      treeNodes: treeMeta.nodes.length,
      gems: gemsMeta.length,
      stats: dictIndex.bundle.stats.length,
      itemBases: itemModPool.bases.length
    };
  });

  app.get('/api/meta/tree', (req, reply) => treeMetaPayload.send(req, reply));

  app.get('/api/meta/gems', (req, reply) => gemsMetaPayload.send(req, reply));

  app.get('/api/meta/jewels', (req, reply) => jewelsMetaPayload.send(req, reply));

  app.get('/api/meta/uniques', (req, reply) => uniquesMetaPayload.send(req, reply));

  app.get('/api/meta/runes', (req, reply) => runesMetaPayload.send(req, reply));

  app.get('/api/meta/item-bases', (req, reply) => itemBasesPayload.send(req, reply));

  app.get<{ Querystring: { baseName?: string } }>('/api/meta/item-mods', async (req, reply) => {
    const baseName = req.query?.baseName?.trim();
    if (!baseName) {
      return reply.status(400).send({ ok: false, error: '缺少 baseName 参数' });
    }
    const pool = itemModPool.getPoolForBase(baseName);
    if (!pool) {
      return reply.status(404).send({ ok: false, error: `未找到基底「${baseName}」` });
    }
    return pool;
  });

  // 本地天赋树雪碧图集静态服务（优先 WebP，带内存缓存 + ETag + 长期强缓存）
  const atlasCache = new Map<string, { buf: Buffer; etag: string }>();
  const serveAtlasFile = async (
    fileName: string,
    contentType: string,
    req: FastifyRequest,
    reply: FastifyReply
  ) => {
    let entry = atlasCache.get(fileName);
    if (!entry) {
      try {
        const buf = await readFile(join(ASSETS_DIR, fileName));
        const etag = `"${createHash('sha1').update(buf).digest('hex').slice(0, 16)}"`;
        entry = { buf, etag };
        atlasCache.set(fileName, entry);
      } catch {
        return reply.status(404).send({ ok: false, error: `Asset not found: ${fileName}` });
      }
    }
    if (req.headers['if-none-match'] === entry.etag) {
      return reply
        .status(304)
        .header('ETag', entry.etag)
        .header('Cache-Control', 'public, max-age=604800, immutable')
        .send();
    }
    return reply
      .header('Content-Type', contentType)
      .header('ETag', entry.etag)
      .header('Cache-Control', 'public, max-age=604800, immutable')
      .send(entry.buf);
  };

  app.get('/api/assets/tree-icons-active.webp', (req, reply) =>
    serveAtlasFile('tree-icons-active.webp', 'image/webp', req, reply)
  );
  app.get('/api/assets/tree-icons-disabled.webp', (req, reply) =>
    serveAtlasFile('tree-icons-disabled.webp', 'image/webp', req, reply)
  );
  app.get('/api/assets/tree-icons-active.png', (req, reply) =>
    serveAtlasFile('tree-icons-active.png', 'image/png', req, reply)
  );
  app.get('/api/assets/tree-icons-disabled.png', (req, reply) =>
    serveAtlasFile('tree-icons-disabled.png', 'image/png', req, reply)
  );

  // 官方 CDN 图标本地磁盘缓存代理（存放在 D: 盘 data/cache/icons，严格白名单防 SSRF + singleflight + 短超时负缓存）
  const iconInFlight = new Map<string, Promise<{ buf: Buffer; contentType: string }>>();
  const iconFailedUntil = new Map<string, number>();

  app.get<{ Querystring: { u?: string } }>('/api/assets/icon', async (req, reply) => {
    const rawUrl = req.query?.u;
    if (!rawUrl) {
      return reply.status(400).send({ ok: false, error: 'Missing icon url' });
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return reply.status(400).send({ ok: false, error: 'Invalid icon url' });
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'web.poecdn.com') {
      return reply.status(403).send({ ok: false, error: 'Forbidden icon origin' });
    }

    const hash = createHash('sha256').update(parsed.toString()).digest('hex');
    const cachePath = join(ICON_CACHE_DIR, `${hash}.png`);
    try {
      const cached = await readFile(cachePath);
      return reply
        .header('Content-Type', 'image/png')
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(cached);
    } catch {
      // cache miss -> fetch from GGG CDN
    }

    const failedUntil = iconFailedUntil.get(hash) ?? 0;
    if (failedUntil > Date.now()) {
      return reply.status(502).send({ ok: false, error: 'Icon upstream temporarily unavailable' });
    }

    let task = iconInFlight.get(hash);
    if (!task) {
      task = (async () => {
        const upstream = await fetch(parsed.toString(), {
          headers: { 'User-Agent': 'poe2-planner/0.5' },
          signal: AbortSignal.timeout(4500)
        });
        if (!upstream.ok) {
          throw new Error(`Upstream HTTP ${upstream.status}`);
        }
        const arrBuf = await upstream.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        const contentType = upstream.headers.get('content-type') || 'image/png';
        await mkdir(ICON_CACHE_DIR, { recursive: true });
        await writeFile(cachePath, buf);
        return { buf, contentType };
      })();
      iconInFlight.set(hash, task);
      task.finally(() => {
        iconInFlight.delete(hash);
      });
    }

    try {
      const { buf, contentType } = await task;
      return reply
        .header('Content-Type', contentType)
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(buf);
    } catch (err) {
      iconFailedUntil.set(hash, Date.now() + 60_000);
      return reply.status(502).send({ ok: false, error: (err as Error).message });
    }
  });

  let cachedSampleCalc: CalcResult | null = null;
  let pendingSamplePromise: Promise<CalcResult> | null = null;
  app.get('/api/sample', async () => {
    if (cachedSampleCalc) return cachedSampleCalc;
    if (!pendingSamplePromise) {
      pendingSamplePromise = (async () => {
        const rawXml = await readFile(SAMPLE_XML_PATH, 'utf8');
        const xml = rawXml.replace('mainSocketGroup="9"', 'mainSocketGroup="5"');
        const calc = await pobPool.inspectXml(xml);
        const enriched = enrichCalcResult(calc, dictIndex);
        if (enriched.ok) cachedSampleCalc = enriched;
        return enriched;
      })().finally(() => {
        pendingSamplePromise = null;
      });
    }
    return pendingSamplePromise;
  });

  app.get('/api/blank', async () => {
    const calc = await pobPool.inspectXml(BLANK_BUILD_XML);
    return enrichCalcResult(calc, dictIndex);
  });

  app.post<{ Body: { input?: string } }>('/api/import', async (req, reply) => {
    const input = req.body?.input?.trim();
    if (!input) {
      return reply
        .status(400)
        .send({ ok: false, error: '请输入 .build JSON、PoB2 分享码、XML 或构筑链接' });
    }
    try {
      const resolved = await resolveImportInput(input, {
        gemsByGameId: importGemsByGameId,
        uniquesByName: importUniquesByName
      });
      const calc = await pobPool.inspectXml(resolved.xml);
      const enriched = enrichCalcResult(calc, dictIndex);
      enriched.importMeta = {
        sourceFormat: resolved.sourceFormat,
        buildName: resolved.buildName,
        warnings: resolved.warnings
      };
      return enriched;
    } catch (err) {
      return reply.status(400).send({ ok: false, error: (err as Error).message });
    }
  });

  app.post<{ Body: { xml?: string; mutations?: BuildMutations } }>(
    '/api/calc/mutate',
    async (req, reply) => {
      const xml = req.body?.xml;
      if (!xml) {
        return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
      }
      const calc = await pobPool.mutateAndEvaluate(xml, req.body?.mutations ?? {});
      return enrichCalcResult(calc, dictIndex);
    }
  );

  app.post<{ Body: { rawText?: string } }>('/api/items/parse-zhtw', async (req, reply) => {
    const rawText = req.body?.rawText?.trim();
    if (!rawText) {
      return reply.status(400).send({ ok: false, error: '请粘贴国际服繁中装备文本' });
    }
    const parsed = parseZhTwItem(rawText, dictIndex);

    // 结合 PoB2 原生基底表补充或修正智能穿戴槽位（兼容复制漏掉 Item Class 行及区分单/双手武器）
    const baseCandidates = [parsed.baseNameEn, parsed.baseNameZhTw, parsed.nameZhTw]
      .map((s) => (s || '').trim().toLowerCase())
      .filter(Boolean);

    let matchedBase = undefined as ReturnType<typeof itemModPool.baseByNameLower.get>;
    let matchedJewel = false;
    for (const candidate of baseCandidates) {
      if (itemModPool.jewelNamesLower.has(candidate)) {
        matchedJewel = true;
        break;
      }
      const hit = itemModPool.baseByNameLower.get(candidate);
      if (hit) {
        matchedBase = hit;
        break;
      }
    }

    if (matchedJewel) {
      parsed.isJewel = true;
      parsed.suggestedSlots = [];
      parsed.primarySlot = undefined;
      parsed.resolvedBaseType = parsed.resolvedBaseType || 'Jewel';
      if (!parsed.itemClassEn) parsed.itemClassEn = 'Jewels';
      if (!parsed.itemClassZhTw) parsed.itemClassZhTw = '珠寶';
    } else if (matchedBase) {
      parsed.resolvedBaseType = matchedBase.type;
      parsed.suggestedSlots = matchedBase.validSlots;
      parsed.primarySlot = matchedBase.validSlots[0];
      if (!parsed.itemClassEn) parsed.itemClassEn = matchedBase.type;
      if (!parsed.itemClassZhTw) parsed.itemClassZhTw = matchedBase.type;
    } else if ((!parsed.suggestedSlots || parsed.suggestedSlots.length === 0) && parsed.itemClassEn) {
      const slotInfo = resolveSlotsFromItemClass(parsed.itemClassEn);
      if (slotInfo.isJewel) {
        parsed.isJewel = true;
      } else if (slotInfo.slots.length > 0) {
        parsed.suggestedSlots = slotInfo.slots;
        parsed.primarySlot = slotInfo.slots[0];
      }
    }

    return { ok: true, parsed };
  });

  app.post<{ Body: { xml?: string; slotName?: string; rawText?: string } }>(
    '/api/items/compare',
    async (req, reply) => {
      const xml = req.body?.xml;
      const rawText = req.body?.rawText?.trim();
      if (!xml || !rawText) {
        return reply.status(400).send({ ok: false, error: '缺少构筑 XML 或候选装备文本' });
      }
      const res = await pobPool.evaluateXml(xml, {
        slotName: req.body?.slotName,
        rawText
      });
      return {
        ok: res.ok,
        error: res.error,
        durationMs: res.durationMs,
        slotName: req.body?.slotName ?? '',
        offence: res.offence,
        defence: res.defence
      };
    }
  );

  const treeNodeById = new Map(treeMeta.nodes.map((n) => [n.id, n]));
  const treeNotableByNameLower = new Map(
    treeMeta.nodes
      .filter((n) => n.isNotable && n.name)
      .map((n) => [n.name.toLowerCase(), n])
  );

  app.post<{ Body: { xml?: string; maxDist?: number } }>(
    '/api/calc/node-power',
    async (req, reply) => {
      const xml = req.body?.xml;
      if (!xml) {
        return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
      }
      const maxDist = Math.max(1, Math.min(4, Number(req.body?.maxDist ?? 3) || 3));
      return pobPool.computeNodePower(xml, maxDist);
    }
  );

  const anointResultCache = new Map<string, AnointRankResult>();
  const anointInFlight = new Map<string, Promise<AnointRankResult>>();

  app.post<{ Body: { xml?: string } }>('/api/calc/anoints', async (req, reply) => {
    const xml = req.body?.xml;
    if (!xml) {
      return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
    }
    const cacheKey = createHash('sha256').update(xml).digest('hex');
    const cached = anointResultCache.get(cacheKey);
    if (cached) {
      anointResultCache.delete(cacheKey);
      anointResultCache.set(cacheKey, cached);
      return { ...cached, durationMs: 1 };
    }

    let task = anointInFlight.get(cacheKey);
    if (!task) {
      task = (async () => {
        const raw = await pobPool.computeAnointPower(xml);
        if (!raw.ok) return raw;

        const enrichAnointList = (list: AnointRankItem[]): AnointRankItem[] =>
          list.map((item) => {
            const node = treeNodeById.get(item.id);
            return {
              ...item,
              nameZhTw: node?.nameZhTw || translateNameEnToZhTw(item.name, dictIndex),
              statsZhTw:
                node?.stats.map((s) => s.zhTw) ??
                item.stats.map((line) => translateSkillLineEnToZhTw(line, dictIndex).text),
              recipe: node?.recipe,
              recipeZhTw: node?.recipeZhTw
            };
          });

        const curNode = raw.currentAnointName
          ? treeNotableByNameLower.get(raw.currentAnointName.toLowerCase())
          : undefined;

        const result: AnointRankResult = {
          ...raw,
          currentAnointNameZhTw: raw.currentAnointName
            ? curNode?.nameZhTw || translateNameEnToZhTw(raw.currentAnointName, dictIndex)
            : undefined,
          byDps: enrichAnointList(raw.byDps),
          byEhp: enrichAnointList(raw.byEhp)
        };
        anointResultCache.set(cacheKey, result);
        if (anointResultCache.size > 20) {
          const oldest = anointResultCache.keys().next().value;
          if (oldest) anointResultCache.delete(oldest);
        }
        return result;
      })();
      anointInFlight.set(cacheKey, task);
      task.finally(() => {
        anointInFlight.delete(cacheKey);
      });
    }

    return task;
  });

  app.post<{ Body: { xml?: string } }>('/api/calc/analysis', async (req, reply) => {
    const xml = req.body?.xml;
    if (!xml) {
      return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
    }
    const analysis = await pobPool.analyzeDamage(xml);
    if (analysis.ok && analysis.skillName) {
      const gemHit = lookupGemZhTw(analysis.skillName, dictIndex);
      analysis.skillNameZhTw =
        gemHit?.name ?? translateNameEnToZhTw(analysis.skillName, dictIndex);
    }
    if (analysis.ok) {
      const hints: string[] = [];
      const offGains = [...analysis.marginalGains]
        .filter((g) => g.category === 'offence')
        .sort((a, b) => b.dpsDeltaPct - a.dpsDeltaPct);
      const topOff = offGains[0];
      if (topOff && topOff.dpsDeltaPct > 0.05) {
        hints.push(`当前进攻收益最高词缀：${topOff.label}（DPS +${topOff.dpsDeltaPct.toFixed(2)}%）`);
      }
      const mainStage = [...analysis.stages].sort((a, b) => b.combinedAvg - a.combinedAvg)[0];
      const incProbe = analysis.marginalGains.find((g) => g.key === 'incDmg');
      if (mainStage && mainStage.incPct >= 250 && incProbe && incProbe.dpsDeltaPct < 5) {
        hints.push(
          `${mainStage.type} 提高区间已达 +${Math.round(mainStage.incPct)}%，边际递减明显（+20% Inc 仅提升 ${incProbe.dpsDeltaPct.toFixed(2)}% DPS），优先找 More 乘区、基础点伤或穿透/爆伤`
        );
      }
      if (analysis.overall.critChance >= 90) {
        hints.push(
          `暴击率已达 ${analysis.overall.critChance.toFixed(1)}% 接近满暴，可减少纯暴率投入，转向暴伤加成或基础点伤`
        );
      } else if (analysis.overall.hitChance < 95) {
        hints.push(
          `命中率仅 ${analysis.overall.hitChance.toFixed(0)}%，会同时压低实际命中与暴击确认，建议优先补足命中率`
        );
      }
      const defGains = [...analysis.marginalGains]
        .filter((g) => g.category === 'defence')
        .sort((a, b) => b.ehpDeltaPct - a.ehpDeltaPct);
      if (defGains[0] && defGains[0].ehpDeltaPct > 0.05) {
        hints.push(
          `生存面每 +100 点数值中「${defGains[0].label}」对 EHP 提升最高（+${defGains[0].ehpDeltaPct.toFixed(2)}%）`
        );
      }
      analysis.hints = hints;
    }
    return analysis;
  });

  app.post<{
    Body: { xml?: string; format?: 'build' | 'xml' | 'pob_code'; name?: string };
  }>('/api/export', async (req, reply) => {
    const xml = req.body?.xml;
    const format = req.body?.format ?? 'build';
    if (!xml) {
      return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
    }

    if (format === 'xml') {
      return {
        ok: true,
        format,
        filename: `${req.body?.name || 'poe2-build'}.xml`,
        content: xml
      };
    }

    if (format === 'pob_code') {
      const code = encodePobXmlToCode(xml);
      return {
        ok: true,
        format,
        filename: `${req.body?.name || 'poe2-build'}.txt`,
        content: code
      };
    }

    const conv = convertPobToBuildFile(xml, { name: req.body?.name });
    return {
      ok: true,
      format: 'build',
      filename: conv.filename,
      content: conv.content,
      validation: conv.validation,
      warnings: conv.warnings
    };
  });

  const shareCalcCache = new Map<string, CalcResult>();
  const setShareCalcCache = (code: string, result: CalcResult) => {
    if (shareCalcCache.has(code)) shareCalcCache.delete(code);
    shareCalcCache.set(code, result);
    if (shareCalcCache.size > 50) {
      const oldest = shareCalcCache.keys().next().value;
      if (oldest) shareCalcCache.delete(oldest);
    }
  };

  app.post<{
    Body: { xml?: string; title?: string; calc?: CalcResult };
  }>('/api/shares', async (req, reply) => {
    const xml = req.body?.xml?.trim();
    if (!xml) {
      return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
    }
    if (xml.length > 512_000) {
      return reply.status(400).send({ ok: false, error: '构筑内容过大，超过 512KB 上限' });
    }
    try {
      let calc = req.body?.calc;
      if (!calc || !calc.ok) {
        const rawCalc = await pobPool.inspectXml(xml);
        calc = enrichCalcResult(rawCalc, dictIndex);
      }
      if (!calc.ok) {
        return reply.status(400).send({ ok: false, error: calc.error || '构筑计算校验失败' });
      }
      const meta = await shareService.create({
        title: req.body?.title,
        xml,
        calc
      });
      setShareCalcCache(meta.code, calc);
      return {
        ok: true,
        code: meta.code,
        path: `/s/${meta.code}`,
        meta
      };
    } catch (err) {
      return reply.status(500).send({ ok: false, error: (err as Error).message });
    }
  });

  app.get<{ Params: { code: string } }>('/api/shares/:code', async (req, reply) => {
    const rec = await shareService.getAndIncrementViews(req.params.code);
    if (!rec) {
      return reply.status(404).send({ ok: false, error: '分享短链不存在或已失效' });
    }
    let calc = shareCalcCache.get(rec.meta.code);
    if (!calc) {
      const rawCalc = await pobPool.inspectXml(rec.xml);
      calc = enrichCalcResult(rawCalc, dictIndex);
      if (!calc.ok) {
        return reply.status(400).send({ ok: false, error: calc.error || '分享构筑解析失败' });
      }
      setShareCalcCache(rec.meta.code, calc);
    }
    const enriched: CalcResult = {
      ...calc,
      xml: calc.xml || rec.xml,
      importMeta: {
        sourceFormat: 'share',
        buildName: rec.meta.title,
        warnings: []
      }
    };
    return {
      ok: true,
      meta: rec.meta,
      calc: enriched
    };
  });

  app.get('/api/history', async (req, reply) => {
    const scopeId = resolveUserScopeId(req, reply);
    const items = await buildHistory.list(scopeId);
    return { ok: true, items };
  });

  app.post<{
    Body: {
      id?: string;
      title?: string;
      sourceFormat?: BuildHistorySource;
      xml?: string;
      calc?: CalcResult;
      pinned?: boolean;
    };
  }>('/api/history', async (req, reply) => {
    const scopeId = resolveUserScopeId(req, reply);
    const xml = req.body?.xml?.trim();
    if (!xml) {
      return reply.status(400).send({ ok: false, error: '缺少构筑 XML' });
    }
    try {
      let calc = req.body?.calc;
      if (!calc || !calc.ok) {
        const rawCalc = await pobPool.inspectXml(xml);
        calc = enrichCalcResult(rawCalc, dictIndex);
      }
      if (!calc.ok) {
        return reply.status(400).send({ ok: false, error: calc.error || '构筑校验失败' });
      }
      const item = await buildHistory.save(scopeId, {
        id: req.body?.id,
        title: req.body?.title,
        sourceFormat: req.body?.sourceFormat,
        xml,
        calc,
        pinned: req.body?.pinned
      });
      return { ok: true, item };
    } catch (err) {
      return reply.status(500).send({ ok: false, error: (err as Error).message });
    }
  });

  app.patch<{
    Params: { id: string };
    Body: { title?: string; pinned?: boolean };
  }>('/api/history/:id', async (req, reply) => {
    const scopeId = resolveUserScopeId(req, reply);
    const item = await buildHistory.updateMeta(scopeId, req.params.id, {
      title: req.body?.title,
      pinned: req.body?.pinned
    });
    if (!item) {
      return reply.status(404).send({ ok: false, error: '未找到指定历史构筑' });
    }
    return { ok: true, item };
  });

  app.delete<{ Params: { id: string } }>('/api/history/:id', async (req, reply) => {
    const scopeId = resolveUserScopeId(req, reply);
    const removed = await buildHistory.remove(scopeId, req.params.id);
    if (!removed) {
      return reply.status(404).send({ ok: false, error: '未找到指定历史构筑' });
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/history/:id/load', async (req, reply) => {
    const scopeId = resolveUserScopeId(req, reply);
    const rec = await buildHistory.get(scopeId, req.params.id);
    if (!rec) {
      return reply.status(404).send({ ok: false, error: '未找到指定历史构筑' });
    }
    const rawCalc = await pobPool.inspectXml(rec.xml);
    const enriched = enrichCalcResult(rawCalc, dictIndex);
    if (!enriched.ok) {
      return reply.status(400).send({ ok: false, error: enriched.error || '加载历史构筑失败' });
    }
    const updatedSummary = await buildHistory.save(scopeId, {
      id: rec.summary.id,
      title: rec.summary.title,
      sourceFormat: rec.summary.sourceFormat,
      xml: rec.xml,
      calc: enriched
    });
    const mappedSource: 'build' | 'xml' | 'pob_code' | 'url' | 'share' =
      rec.summary.sourceFormat === 'build' ||
      rec.summary.sourceFormat === 'xml' ||
      rec.summary.sourceFormat === 'pob_code' ||
      rec.summary.sourceFormat === 'url' ||
      rec.summary.sourceFormat === 'share'
        ? rec.summary.sourceFormat
        : 'xml';
    enriched.importMeta = {
      sourceFormat: mappedSource,
      buildName: updatedSummary.title,
      warnings: []
    };
    return { ...enriched, historyItem: updatedSummary };
  });

  const port = Number(process.env.PORT ?? 3100);
  const host = process.env.HOST ?? '127.0.0.1';

  const shutdown = async () => {
    await pobPool.close();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port, host });
  console.log(`[server] Fastify BFF 已就绪: http://${host}:${port}`);
}

main().catch((err) => {
  console.error('[server] 启动失败:', err);
  process.exit(1);
});
