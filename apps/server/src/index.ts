import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import {
  convertPobToBuildFile,
  encodePobXmlToCode,
  resolveInputToXml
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
  translateNameEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import { PobWorkerPool } from '@poe2-planner/pob-worker';
import type {
  BuildMutations,
  CalcResult,
  GemMetaItem,
  RuneMetaItem,
  TreeMetaResponse,
  UniqueItemTemplate
} from '@poe2-planner/shared';
import { loadUniqueJewels } from './jewelLoader.js';
import { loadRunesMeta } from './runeLoader.js';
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
    <Spec title="Default" treeVersion="0_5" classId="5" ascendClassId="0" nodes=""/>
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

function enrichCalcResult(res: CalcResult, dict: DictionaryIndex): CalcResult {
  if (res.buildInfo?.mainSkillName) {
    const gemHit = lookupGemZhTw(res.buildInfo.mainSkillName, dict);
    res.buildInfo.mainSkillNameZhTw =
      gemHit?.name ?? translateNameEnToZhTw(res.buildInfo.mainSkillName, dict);
  }
  if (!res.state) return res;
  res.state.classNameZhTw = CLASS_ZH_TW[res.state.className] ?? res.state.className;
  res.state.ascendClassNameZhTw =
    ASCENDANCY_ZH_TW[res.state.ascendClassName] ?? res.state.ascendClassName;

  for (const group of res.state.skills) {
    for (const gem of group.gems) {
      const entry = lookupGemZhTw(gem.nameSpec, dict);
      if (entry) {
        gem.nameZhTw = entry.name;
        gem.icon = entry.icon;
      } else if (gem.nameSpec) {
        gem.nameZhTw = translateNameEnToZhTw(gem.nameSpec, dict);
      }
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

  await app.register(cors, { origin: true });

  console.log('[server] 加载国际服繁中词典...');
  const dictIndex = await loadDictionaries(DICT_DIR);

  console.log('[server] 构建天赋树 0_5 坐标与繁中索引...');
  const treeMeta: TreeMetaResponse = await loadTreeMeta(REPO_ROOT, dictIndex);
  const uniqueJewels = await loadUniqueJewels(REPO_ROOT, dictIndex);
  const uniqueItems: UniqueItemTemplate[] = await loadUniqueItems(REPO_ROOT, dictIndex);
  const runesMeta: RuneMetaItem[] = await loadRunesMeta(REPO_ROOT, dictIndex);

  const gemsMeta: GemMetaItem[] = dictIndex.bundle.items
    .filter((it) => it.namespace === 'GEM' && it.name && it.refName)
    .map((it) => ({
      nameZhTw: it.name,
      refName: it.refName,
      category: it.category ?? 'Skill Gem',
      isSupport: (it.category ?? '').toLowerCase().includes('support'),
      icon: it.icon
    }));

  console.log('[server] 预热 PoB2 Headless LuaJIT Worker...');
  const pobPool = new PobWorkerPool();
  await pobPool.start();
  console.log('[server] PoB2 Worker 就绪');

  app.get('/api/health', async () => {
    const pingOk = await pobPool.ping();
    return {
      ok: pingOk,
      treeNodes: treeMeta.nodes.length,
      gems: gemsMeta.length,
      stats: dictIndex.bundle.stats.length
    };
  });

  app.get('/api/meta/tree', async () => treeMeta);

  app.get('/api/meta/gems', async () => ({ gems: gemsMeta }));

  app.get('/api/meta/jewels', async () => ({ jewels: uniqueJewels }));

  app.get('/api/meta/uniques', async () => ({ uniques: uniqueItems }));

  app.get('/api/meta/runes', async () => ({ runes: runesMeta }));

  // 本地天赋树雪碧图集静态服务
  app.get('/api/assets/tree-icons-active.png', async (_, reply) => {
    const buf = await readFile(join(ASSETS_DIR, 'tree-icons-active.png'));
    return reply
      .header('Content-Type', 'image/png')
      .header('Cache-Control', 'public, max-age=86400')
      .send(buf);
  });

  app.get('/api/assets/tree-icons-disabled.png', async (_, reply) => {
    const buf = await readFile(join(ASSETS_DIR, 'tree-icons-disabled.png'));
    return reply
      .header('Content-Type', 'image/png')
      .header('Cache-Control', 'public, max-age=86400')
      .send(buf);
  });

  // 官方 CDN 图标本地磁盘缓存代理（存放在 D: 盘 data/cache/icons，严格白名单防 SSRF）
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

    try {
      const upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': 'poe2-planner/0.3' }
      });
      if (!upstream.ok) {
        return reply.status(502).send({ ok: false, error: `Upstream HTTP ${upstream.status}` });
      }
      const arrBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      await mkdir(ICON_CACHE_DIR, { recursive: true });
      await writeFile(cachePath, buf);
      return reply
        .header('Content-Type', upstream.headers.get('content-type') || 'image/png')
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(buf);
    } catch (err) {
      return reply.status(502).send({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/sample', async () => {
    const rawXml = await readFile(SAMPLE_XML_PATH, 'utf8');
    const xml = rawXml.replace('mainSocketGroup="9"', 'mainSocketGroup="5"');
    const calc = await pobPool.inspectXml(xml);
    return enrichCalcResult(calc, dictIndex);
  });

  app.get('/api/blank', async () => {
    const calc = await pobPool.inspectXml(BLANK_BUILD_XML);
    return enrichCalcResult(calc, dictIndex);
  });

  app.post<{ Body: { input?: string } }>('/api/import', async (req, reply) => {
    const input = req.body?.input?.trim();
    if (!input) {
      return reply.status(400).send({ ok: false, error: '请输入 PoB2 分享码、XML 或链接' });
    }
    try {
      const xml = await resolveInputToXml(input);
      const calc = await pobPool.inspectXml(xml);
      return enrichCalcResult(calc, dictIndex);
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
    return { ok: true, parsed };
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
