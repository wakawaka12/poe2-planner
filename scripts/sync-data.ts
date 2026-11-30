import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClientStringsDict, ItemEntry, StatEntry } from '@poe2-planner/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DICT_DIR = join(ROOT, 'data', 'dictionaries');

const EE2_BASE =
  'https://raw.githubusercontent.com/Kvan7/Exiled-Exchange-2/master/renderer/public/data/cmn-Hant';
const POE_ZH_BASE =
  'https://raw.githubusercontent.com/Orangeeewei/poe-ninja-pob-zh/main/data';

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'poe2-planner-sync/0.2',
      ...headers
    }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text();
}

function parseNdjson<T>(raw: string): T[] {
  const results: T[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    results.push(JSON.parse(trimmed) as T);
  }
  return results;
}

function parseClientStringsJs(raw: string): ClientStringsDict {
  const match = raw.match(/export default\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (!match) {
    throw new Error('无法解析 client_strings.js 的 export default 对象');
  }
  const obj = new Function(`return (${match[1]})`)() as ClientStringsDict;
  return obj;
}

async function fetchTrade2StatCount(): Promise<{ enCount: number; zhtwCount: number } | null> {
  try {
    const [enRaw, twRaw] = await Promise.all([
      fetchText('https://www.pathofexile.com/api/trade2/data/stats'),
      fetchText('https://www.pathofexile.com/api/trade2/data/stats', {
        'Accept-Language': 'zh-TW'
      })
    ]);
    const enJson = JSON.parse(enRaw) as { result?: Array<{ entries?: unknown[] }> };
    const twJson = JSON.parse(twRaw) as { result?: Array<{ entries?: unknown[] }> };
    const enCount = (enJson.result ?? []).reduce((sum, g) => sum + (g.entries?.length ?? 0), 0);
    const twCount = (twJson.result ?? []).reduce((sum, g) => sum + (g.entries?.length ?? 0), 0);
    return { enCount, twCount };
  } catch (err) {
    console.warn('[sync-data] GGG Trade2 API 校验跳过:', (err as Error).message);
    return null;
  }
}

async function main() {
  await mkdir(DICT_DIR, { recursive: true });
  console.log('[sync-data] 开始拉取 Exiled-Exchange-2 + poe-ninja-pob-zh 国际服繁中词典...');

  const [
    statsNdjson,
    itemsNdjson,
    clientStringsJs,
    namesDictRaw,
    statTemplatesRaw,
    tradeStatsMeta
  ] = await Promise.all([
    fetchText(`${EE2_BASE}/stats.ndjson`),
    fetchText(`${EE2_BASE}/items.ndjson`),
    fetchText(`${EE2_BASE}/client_strings.js`),
    fetchText(`${POE_ZH_BASE}/dict.json`),
    fetchText(`${POE_ZH_BASE}/stat-templates.json`),
    fetchTrade2StatCount()
  ]);

  const rawStats = parseNdjson<StatEntry>(statsNdjson);
  const cleanStats: StatEntry[] = rawStats.map((s) => ({
    id: s.id,
    ref: s.ref,
    better: s.better,
    matchers: s.matchers,
    trade: s.trade
  }));

  const rawItems = parseNdjson<
    ItemEntry & { craftable?: { category?: string }; unique?: { base?: string } }
  >(itemsNdjson);
  const cleanItems: ItemEntry[] = rawItems.map((it) => ({
    name: it.name,
    refName: it.refName,
    namespace: it.namespace,
    category: it.craftable?.category,
    icon: it.icon,
    unique: it.unique
  }));

  const clientStrings = parseClientStringsJs(clientStringsJs);

  const namesDict = JSON.parse(namesDictRaw) as {
    names?: Record<string, string>;
    descriptions?: Record<string, string>;
    uiAuto?: Record<string, string>;
  };
  const statTemplates = JSON.parse(statTemplatesRaw) as {
    templates?: Record<string, Array<{ en: string; zh: string }>>;
    textTemplates?: Array<{ en: string; zh: string; text?: number[] }>;
  };

  const cleanNamesPayload = {
    names: namesDict.names ?? {},
    descriptions: namesDict.descriptions ?? {},
    uiAuto: namesDict.uiAuto ?? {}
  };
  const cleanStatTemplatesPayload = {
    templates: statTemplates.templates ?? {},
    textTemplates: statTemplates.textTemplates ?? []
  };

  const meta = {
    syncedAt: new Date().toISOString(),
    sources: {
      exiledExchange2: EE2_BASE,
      poeNinjaPobZh: POE_ZH_BASE,
      trade2ApiVerified: Boolean(tradeStatsMeta)
    },
    counts: {
      stats: cleanStats.length,
      items: cleanItems.length,
      clientStrings: Object.keys(clientStrings).length,
      poe2Names: Object.keys(cleanNamesPayload.names).length,
      poe2Descriptions: Object.keys(cleanNamesPayload.descriptions).length,
      poe2UiAuto: Object.keys(cleanNamesPayload.uiAuto).length,
      poe2CsdTemplates: Object.keys(cleanStatTemplatesPayload.templates).length,
      trade2EnStats: tradeStatsMeta?.enCount ?? null,
      trade2ZhTwStats: tradeStatsMeta?.zhtwCount ?? null
    }
  };

  await Promise.all([
    writeFile(join(DICT_DIR, 'stats-zhtw.json'), JSON.stringify(cleanStats, null, 2), 'utf8'),
    writeFile(join(DICT_DIR, 'items-zhtw.json'), JSON.stringify(cleanItems, null, 2), 'utf8'),
    writeFile(
      join(DICT_DIR, 'client-strings-zhtw.json'),
      JSON.stringify(clientStrings, null, 2),
      'utf8'
    ),
    writeFile(
      join(DICT_DIR, 'poe2-names-zhtw.json'),
      JSON.stringify(cleanNamesPayload),
      'utf8'
    ),
    writeFile(
      join(DICT_DIR, 'poe2-stat-templates-zhtw.json'),
      JSON.stringify(cleanStatTemplatesPayload),
      'utf8'
    ),
    writeFile(join(DICT_DIR, 'sync-meta.json'), JSON.stringify(meta, null, 2), 'utf8')
  ]);

  console.log('[sync-data] 同步完成！统计信息:', JSON.stringify(meta.counts));
}

main().catch((err) => {
  console.error('[sync-data] 失败:', err);
  process.exit(1);
});
