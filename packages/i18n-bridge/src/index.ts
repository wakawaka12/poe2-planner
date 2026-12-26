import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as OpenCC from 'opencc-js';
import {
  CN_TW_ALIAS_MAP,
  type ClientStringsDict,
  type DictionaryBundle,
  type ItemEntry,
  type ItemModKind,
  type ItemModLine,
  type ItemRuneInfo,
  type ParsedItemResult,
  type ParsedModLine,
  type StatEntry,
  type StatMatcher
} from '@poe2-planner/shared';

const cnToTwConverter = OpenCC.Converter({ from: 'cn', to: 'tw' });

export interface IndexedStatCandidate {
  entry: StatEntry;
  matcher: StatMatcher;
  placeholderCount: number;
}

export interface CsdStatVariant {
  en: string;
  zh: string;
}

export interface CompiledTextTemplate {
  en: string;
  zh: string;
  regex: RegExp;
  placeholderIndices: number[];
  textIndices: Set<number>;
}

export type CsdZhToken =
  | { kind: 'slot'; slot: number }
  | { kind: 'literal'; expected: number };

export interface IndexedCsdZhCandidate {
  en: string;
  zh: string;
  tokens: CsdZhToken[];
  hasLeadingPlusEn: boolean;
}

export interface CompiledReverseTextTemplate {
  en: string;
  zh: string;
  regex: RegExp;
  placeholderIndices: number[];
  textIndices: Set<number>;
}

export interface DictionaryIndex {
  bundle: DictionaryBundle;
  itemByZhTw: Map<string, ItemEntry[]>;
  statByNormTemplate: Map<string, IndexedStatCandidate[]>;
  statByEnTemplate: Map<string, StatEntry>;
  gemByEnName: Map<string, ItemEntry>;
  nameEnToZhTw: Map<string, string>;
  nameZhTwToEn: Map<string, string>;
  descEnToZhTw: Map<string, string>;
  csdTemplateByKey: Map<string, CsdStatVariant[]>;
  csdByNormZhTemplate: Map<string, IndexedCsdZhCandidate[]>;
  csdTextTemplates: CompiledTextTemplate[];
  csdReverseTextTemplates: CompiledReverseTextTemplate[];
  iconByNsAndName: Map<string, string>;
  iconByName: Map<string, string>;
  fallbackIconByCategory: Map<string, string>;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&quot;|&#0*34;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileTextTemplate(tpl: {
  en?: string;
  zh?: string;
  text?: number[];
}): CompiledTextTemplate | null {
  if (!tpl.en || !tpl.zh) return null;
  const textIndices = new Set<number>(tpl.text ?? []);
  const placeholderIndices: number[] = [];
  const parts: string[] = [];
  const reToken = /\{(\d+)\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = reToken.exec(tpl.en)) !== null) {
    if (match.index > lastIndex) {
      parts.push(escapeRegExp(tpl.en.slice(lastIndex, match.index)));
    }
    const idx = Number(match[1]);
    placeholderIndices.push(idx);
    parts.push(textIndices.has(idx) ? '(.+?)' : '([+-]?\\d+(?:\\.\\d+)?)');
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < tpl.en.length) {
    parts.push(escapeRegExp(tpl.en.slice(lastIndex)));
  }

  return {
    en: tpl.en,
    zh: tpl.zh,
    regex: new RegExp(`^${parts.join('').replace(/\s+/g, '\\s+')}$`, 'i'),
    placeholderIndices,
    textIndices
  };
}

function compileReverseTextTemplate(tpl: {
  en?: string;
  zh?: string;
  text?: number[];
}): CompiledReverseTextTemplate | null {
  if (!tpl.en || !tpl.zh) return null;
  const textIndices = new Set<number>(tpl.text ?? []);
  const placeholderIndices: number[] = [];
  const parts: string[] = [];
  const reToken = /\{(\d+)\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const escapeZhLiteral = (literal: string): string =>
    escapeRegExp(literal)
      .replace(/\\?\s+/g, '\\s*')
      .replace(/，|,/g, '[，,]')
      .replace(/：|:/g, '[：:]');

  while ((match = reToken.exec(tpl.zh)) !== null) {
    if (match.index > lastIndex) {
      parts.push(escapeZhLiteral(tpl.zh.slice(lastIndex, match.index)));
    }
    const idx = Number(match[1]);
    placeholderIndices.push(idx);
    parts.push(textIndices.has(idx) ? '(.+?)' : '([+-]?\\d+(?:\\.\\d+)?)');
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < tpl.zh.length) {
    parts.push(escapeZhLiteral(tpl.zh.slice(lastIndex)));
  }

  return {
    en: tpl.en,
    zh: tpl.zh,
    regex: new RegExp(`^\\s*${parts.join('')}\\s*$`),
    placeholderIndices,
    textIndices
  };
}

function indexCsdZhVariant(
  variant: CsdStatVariant,
  target: Map<string, IndexedCsdZhCandidate[]>
): void {
  const en = variant.en?.trim();
  const zh = variant.zh?.trim();
  if (!en || !zh) return;
  if (en.includes('\n') || zh.includes('\n')) return;
  if (/[<>@]/.test(en) || /[<>@]/.test(zh)) return;
  if (/\{(?!\d+\})/.test(en) || /\{(?!\d+\})/.test(zh)) return;

  const tokens: CsdZhToken[] = [];
  const zhPattern = zh.replace(/\{(\d+)\}|([+-]?\d+(?:\.\d+)?)/g, (_m, slotStr, numStr) => {
    if (slotStr !== undefined) {
      tokens.push({ kind: 'slot', slot: Number(slotStr) });
    } else if (numStr !== undefined) {
      tokens.push({ kind: 'literal', expected: Number(numStr) });
    }
    return '#';
  });

  const candidate: IndexedCsdZhCandidate = {
    en,
    zh,
    tokens,
    hasLeadingPlusEn: /^\+\{\d+\}/.test(en)
  };

  const addKey = (key: string) => {
    if (!key) return;
    const list = target.get(key) ?? [];
    list.push(candidate);
    target.set(key, list);
  };

  const primaryKey = normalizeMatcherKey(zhPattern);
  addKey(primaryKey);

  if (zhPattern.includes('+#')) {
    const noPlusKey = normalizeMatcherKey(zhPattern.replace(/\+#/g, '#'));
    if (noPlusKey !== primaryKey) {
      addKey(noPlusKey);
    }
  }
}

function normalizeEnTemplateKey(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

async function readOptionalJson<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * 归一化繁中词缀模板：去除空白、去除 [本地] 等方括号注解，统一标点
 */
export function normalizeMatcherKey(text: string): string {
  return text
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\s+/g, '')
    .replace(/，/g, ',')
    .replace(/：/g, ':')
    .trim();
}

export async function loadDictionaries(dictDir: string): Promise<DictionaryIndex> {
  const [statsRaw, itemsRaw, clientStringsRaw, namesFile, statTemplatesFile] =
    await Promise.all([
      readFile(join(dictDir, 'stats-zhtw.json'), 'utf8'),
      readFile(join(dictDir, 'items-zhtw.json'), 'utf8'),
      readFile(join(dictDir, 'client-strings-zhtw.json'), 'utf8'),
      readOptionalJson<{
        names?: Record<string, string>;
        descriptions?: Record<string, string>;
        uiAuto?: Record<string, string>;
      }>(join(dictDir, 'poe2-names-zhtw.json')),
      readOptionalJson<{
        templates?: Record<string, CsdStatVariant[]>;
        textTemplates?: Array<{ en?: string; zh?: string; text?: number[] }>;
      }>(join(dictDir, 'poe2-stat-templates-zhtw.json'))
    ]);

  const bundle: DictionaryBundle = {
    stats: JSON.parse(statsRaw) as StatEntry[],
    items: JSON.parse(itemsRaw) as ItemEntry[],
    clientStrings: JSON.parse(clientStringsRaw) as ClientStringsDict
  };

  const itemByZhTw = new Map<string, ItemEntry[]>();
  for (const item of bundle.items) {
    if (!item.name) continue;
    const key = item.name.trim();
    const list = itemByZhTw.get(key) ?? [];
    list.push(item);
    itemByZhTw.set(key, list);
  }

  const statByNormTemplate = new Map<string, IndexedStatCandidate[]>();
  for (const entry of bundle.stats) {
    for (const matcher of entry.matchers ?? []) {
      const key = normalizeMatcherKey(matcher.string);
      if (!key) continue;
      const placeholderCount = (matcher.string.match(/#/g) ?? []).length;
      const list = statByNormTemplate.get(key) ?? [];
      list.push({ entry, matcher, placeholderCount });
      statByNormTemplate.set(key, list);
    }
  }

  const statByEnTemplate = new Map<string, StatEntry>();
  for (const entry of bundle.stats) {
    if (!entry.ref) continue;
    const enKey = normalizeEnTemplateKey(entry.ref);
    if (!statByEnTemplate.has(enKey)) {
      statByEnTemplate.set(enKey, entry);
    }
  }

  const gemByEnName = new Map<string, ItemEntry>();
  const nameEnToZhTw = new Map<string, string>();
  const nameZhTwToEn = new Map<string, string>();
  const iconByNsAndName = new Map<string, string>();
  const iconByName = new Map<string, string>();
  const fallbackIconByCategory = new Map<string, string>();

  // 优先录入装备/传奇/技能宝石基础名称映射
  for (const item of bundle.items) {
    if (item.refName && item.name) {
      const zhName = item.name.trim();
      const enName = item.refName.trim();
      nameEnToZhTw.set(enName.toLowerCase(), zhName);
      if (
        (item.namespace === 'ITEM' || item.namespace === 'UNIQUE' || item.namespace === 'GEM') &&
        !nameZhTwToEn.has(zhName)
      ) {
        nameZhTwToEn.set(zhName, enName);
      }
    }
    if (item.namespace === 'GEM' && item.refName) {
      gemByEnName.set(item.refName.toLowerCase(), item);
    }
    if (item.icon && item.icon.startsWith('http')) {
      const refLower = item.refName?.trim().toLowerCase();
      if (refLower) {
        const nsKey = `${item.namespace}:${refLower}`;
        if (!iconByNsAndName.has(nsKey)) {
          iconByNsAndName.set(nsKey, item.icon);
        }
        if (!iconByName.has(refLower)) {
          iconByName.set(refLower, item.icon);
        }
      }
      if (item.category) {
        const catKey = item.category.trim().toLowerCase();
        if (!fallbackIconByCategory.has(catKey)) {
          fallbackIconByCategory.set(catKey, item.icon);
        }
      }
    }
  }

  for (const item of bundle.items) {
    if (item.refName && item.name) {
      const zhName = item.name.trim();
      if (!nameZhTwToEn.has(zhName)) {
        nameZhTwToEn.set(zhName, item.refName.trim());
      }
    }
  }

  for (const [k, v] of Object.entries(namesFile?.uiAuto ?? {})) {
    if (k && v) {
      const enName = k.trim();
      const zhName = v.trim();
      nameEnToZhTw.set(enName.toLowerCase(), zhName);
      if (!nameZhTwToEn.has(zhName)) {
        nameZhTwToEn.set(zhName, enName);
      }
    }
  }
  for (const [k, v] of Object.entries(namesFile?.names ?? {})) {
    if (k && v) {
      const enName = k.trim();
      const zhName = v.trim();
      nameEnToZhTw.set(enName.toLowerCase(), zhName);
      if (!nameZhTwToEn.has(zhName)) {
        nameZhTwToEn.set(zhName, enName);
      }
    }
  }

  const descEnToZhTw = new Map<string, string>();
  for (const [k, v] of Object.entries(namesFile?.descriptions ?? {})) {
    if (k && v) {
      descEnToZhTw.set(normalizeEnTemplateKey(k), v.trim());
    }
  }

  const csdTemplateByKey = new Map<string, CsdStatVariant[]>();
  const csdByNormZhTemplate = new Map<string, IndexedCsdZhCandidate[]>();
  for (const [key, variants] of Object.entries(statTemplatesFile?.templates ?? {})) {
    if (!key || !Array.isArray(variants) || variants.length === 0) continue;
    const normKey = normalizeEnTemplateKey(key);
    if (!csdTemplateByKey.has(normKey)) {
      csdTemplateByKey.set(normKey, variants);
    }
    for (const variant of variants) {
      indexCsdZhVariant(variant, csdByNormZhTemplate);
    }
  }

  // 补充 PoB2 特有变体命名（含上游拼写差异）及全局防御词条模板兜底
  const fallbackNames: Array<[string, string]> = [
    ['shrine sceptre (purity of lighting)', '神殿權杖（閃電淨化）'],
    ['energy blade one handed', '能量之刃（單手）'],
    ['energy blade two handed', '能量之刃（雙手）']
  ];
  for (const [enKey, zhVal] of fallbackNames) {
    if (!nameEnToZhTw.has(enKey)) {
      nameEnToZhTw.set(enKey, zhVal);
    }
  }

  const fallbackTemplates: Array<[string, CsdStatVariant[]]> = [
    [
      '{}% increased global defences',
      [{ en: '{0}% increased Global Defences', zh: '全域防禦提高{0}%' }]
    ],
    [
      '{}% reduced global defences',
      [{ en: '{0}% reduced Global Defences', zh: '全域防禦降低{0}%' }]
    ]
  ];
  for (const [tmplKey, variants] of fallbackTemplates) {
    if (!csdTemplateByKey.has(tmplKey)) {
      csdTemplateByKey.set(tmplKey, variants);
    }
    for (const variant of variants) {
      indexCsdZhVariant(variant, csdByNormZhTemplate);
    }
  }

  const csdTextTemplates: CompiledTextTemplate[] = [];
  const csdReverseTextTemplates: CompiledReverseTextTemplate[] = [];
  for (const rawTpl of statTemplatesFile?.textTemplates ?? []) {
    const compiled = compileTextTemplate(rawTpl);
    if (compiled) {
      csdTextTemplates.push(compiled);
    }
    const reverseCompiled = compileReverseTextTemplate(rawTpl);
    if (reverseCompiled) {
      csdReverseTextTemplates.push(reverseCompiled);
    }
  }

  return {
    bundle,
    itemByZhTw,
    statByNormTemplate,
    statByEnTemplate,
    gemByEnName,
    nameEnToZhTw,
    nameZhTwToEn,
    descEnToZhTw,
    csdTemplateByKey,
    csdByNormZhTemplate,
    csdTextTemplates,
    csdReverseTextTemplates,
    iconByNsAndName,
    iconByName,
    fallbackIconByCategory
  };
}

/**
 * 简搜繁 + 黑话别名展开检索器
 */
export function expandSearchQueries(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const queries = new Set<string>();
  queries.add(trimmed);
  queries.add(trimmed.toLowerCase());

  const twText = cnToTwConverter(trimmed);
  queries.add(twText);

  for (const [alias, targets] of Object.entries(CN_TW_ALIAS_MAP)) {
    if (trimmed.includes(alias)) {
      for (const target of targets) {
        queries.add(trimmed.replaceAll(alias, target));
        queries.add(target);
      }
    }
  }

  return [...queries];
}

export interface SearchableTerm {
  labelZhTw: string;
  labelEn: string;
  extra?: string;
}

export function searchTerms<T extends SearchableTerm>(
  query: string,
  terms: T[],
  limit = 20
): T[] {
  const expanded = expandSearchQueries(query);
  if (expanded.length === 0) return [];

  const results: T[] = [];
  for (const item of terms) {
    const haystack = `${item.labelZhTw} ${item.labelEn} ${item.extra ?? ''}`.toLowerCase();
    const matched = expanded.some((q) => haystack.includes(q.toLowerCase()));
    if (matched) {
      results.push(item);
      if (results.length >= limit) break;
    }
  }
  return results;
}

const ITEM_CLASS_ZH_TO_EN: Record<string, string> = {
  單手劍: 'One Hand Swords',
  雙手劍: 'Two Hand Swords',
  單手斧: 'One Hand Axes',
  雙手斧: 'Two Hand Axes',
  單手錘: 'One Hand Maces',
  雙手錘: 'Two Hand Maces',
  細杖: 'Quarterstaves',
  長杖: 'Staves',
  法杖: 'Wands',
  權杖: 'Sceptres',
  弓: 'Bows',
  十字弓: 'Crossbows',
  箭袋: 'Quivers',
  匕首: 'Daggers',
  爪: 'Claws',
  長矛: 'Spears',
  連枷: 'Flails',
  胸甲: 'Body Armours',
  頭部: 'Helmets',
  手套: 'Gloves',
  鞋子: 'Boots',
  盾牌: 'Shields',
  法器: 'Foci',
  護身符: 'Amulets',
  戒指: 'Rings',
  腰帶: 'Belts',
  珠寶: 'Jewels',
  生命藥劑: 'Life Flasks',
  魔力藥劑: 'Mana Flasks',
  護符: 'Charms',
  魔符: 'Talismans',
  小圓盾: 'Bucklers',
  陷阱工具: 'Trap Tools',
  普羅斯佩羅硬幣: "Prospero's Coin",
  超然肢體: 'Transcendent Limb'
};

const ITEM_CLASS_EN_TO_ZH: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [zh, en] of Object.entries(ITEM_CLASS_ZH_TO_EN)) {
    map[en.toLowerCase()] = zh;
    if (en.endsWith('s') && en.toLowerCase() !== 'staves' && en.toLowerCase() !== 'quarterstaves') {
      map[en.slice(0, -1).toLowerCase()] = zh;
    }
  }
  map['wand'] = '法杖';
  map['staff'] = '長杖';
  map['quarterstaff'] = '細杖';
  map['sceptre'] = '權杖';
  map['focus'] = '法器';
  map['body armour'] = '胸甲';
  map['talisman'] = '魔符';
  map['talismans'] = '魔符';
  map['life flask'] = '生命藥劑';
  map['mana flask'] = '魔力藥劑';
  return map;
})();

const TWO_HAND_WEAPON_BASE_TYPES = new Set([
  'two hand swords',
  'two hand sword',
  'two hand axes',
  'two hand axe',
  'two hand maces',
  'two hand mace',
  'staves',
  'staff',
  'quarterstaves',
  'quarterstaff',
  'bows',
  'bow',
  'crossbows',
  'crossbow',
  'talismans',
  'talisman'
]);

const ONE_HAND_WEAPON_BASE_TYPES = new Set([
  'one hand swords',
  'one hand sword',
  'one hand axes',
  'one hand axe',
  'one hand maces',
  'one hand mace',
  'wands',
  'wand',
  'sceptres',
  'sceptre',
  'daggers',
  'dagger',
  'claws',
  'claw',
  'spears',
  'spear',
  'flails',
  'flail',
  'thrusting one hand swords',
  'rune daggers'
]);

const OFFHAND_BASE_TYPES = new Set([
  'shields',
  'shield',
  'foci',
  'focus',
  'quivers',
  'quiver',
  'bucklers',
  'buckler'
]);

/**
 * 根据 PoE2 / PoB2 物品分类名解析所有合法穿戴槽位及是否为珠宝
 */
export function resolveSlotsFromItemClass(itemClassEn: string): {
  slots: string[];
  isJewel: boolean;
} {
  const low = (itemClassEn || '').trim().toLowerCase();
  if (!low) return { slots: [], isJewel: false };
  if (low === 'jewels' || low === 'jewel') {
    return { slots: [], isJewel: true };
  }
  if (low === 'body armours' || low === 'body armour') {
    return { slots: ['Body Armour'], isJewel: false };
  }
  if (low === 'helmets' || low === 'helmet') {
    return { slots: ['Helmet'], isJewel: false };
  }
  if (low === 'gloves') {
    return { slots: ['Gloves'], isJewel: false };
  }
  if (low === 'boots') {
    return { slots: ['Boots'], isJewel: false };
  }
  if (low === 'amulets' || low === 'amulet') {
    return { slots: ['Amulet'], isJewel: false };
  }
  if (low === 'rings' || low === 'ring') {
    return { slots: ['Ring 1', 'Ring 2', 'Ring 3'], isJewel: false };
  }
  if (low === 'belts' || low === 'belt') {
    return { slots: ['Belt'], isJewel: false };
  }
  if (low === 'life flasks' || low === 'life flask') {
    return { slots: ['Flask 1'], isJewel: false };
  }
  if (low === 'mana flasks' || low === 'mana flask') {
    return { slots: ['Flask 2'], isJewel: false };
  }
  if (low === 'utility flasks' || low === 'flasks' || low === 'flask') {
    return { slots: ['Flask 1', 'Flask 2'], isJewel: false };
  }
  if (low === 'charms' || low === 'charm') {
    return { slots: ['Charm 1', 'Charm 2', 'Charm 3'], isJewel: false };
  }
  if (low === "prospero's coin" || low === "prospero's coins") {
    return { slots: ["Prospero's Coin 1", "Prospero's Coin 2"], isJewel: false };
  }
  if (low === 'transcendent arm') {
    return { slots: ['Arm 1', 'Arm 2'], isJewel: false };
  }
  if (low === 'transcendent leg') {
    return { slots: ['Leg 1', 'Leg 2'], isJewel: false };
  }
  if (low === 'transcendent limb') {
    return { slots: ['Arm 1', 'Arm 2', 'Leg 1', 'Leg 2'], isJewel: false };
  }
  if (OFFHAND_BASE_TYPES.has(low)) {
    return { slots: ['Weapon 2', 'Weapon 2 Swap', 'Weapon 2 Set 3'], isJewel: false };
  }
  if (TWO_HAND_WEAPON_BASE_TYPES.has(low)) {
    return { slots: ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'], isJewel: false };
  }
  if (ONE_HAND_WEAPON_BASE_TYPES.has(low)) {
    return {
      slots: ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3'],
      isJewel: false
    };
  }
  return { slots: [], isJewel: false };
}

const ITEM_CLASS_ZH_ALIAS: Record<string, string> = {
  ...ITEM_CLASS_ZH_TO_EN,
  单手剑: 'One Hand Swords',
  双手剑: 'Two Hand Swords',
  单手斧: 'One Hand Axes',
  双手斧: 'Two Hand Axes',
  单手锤: 'One Hand Maces',
  双手锤: 'Two Hand Maces',
  细杖: 'Quarterstaves',
  长杖: 'Staves',
  权杖: 'Sceptres',
  弩: 'Crossbows',
  盾: 'Shields',
  护身符: 'Amulets',
  腰带: 'Belts',
  珠宝: 'Jewels',
  生命药剂: 'Life Flasks',
  魔力药剂: 'Mana Flasks',
  护符: 'Charms'
};

type ModTag = ParsedModLine['tag'];

/**
 * 剥离 Ctrl+Alt+C 高级词缀说明中的行内随机区间或固定基准值，如 +156(150-164) -> +156
 */
function stripAdvancedRollRanges(text: string): string {
  return text
    .replace(
      /([+-]?\d+(?:\.\d+)?)\(\s*[+-]?\d+(?:\.\d+)?\s*[-–]\s*[+-]?\d+(?:\.\d+)?\s*\)/g,
      '$1'
    )
    .replace(/([+-]?\d+(?:\.\d+)?)\(\s*[+-]?\d+(?:\.\d+)?\s*\)/g, '$1');
}

function stripTrailingModQualifiers(text: string): string {
  return text
    .replace(/\s*\(augmented\)\s*$/i, '')
    .replace(/\s*\(unscalable\)\s*$/i, '')
    .replace(/\s*[—-]\s*Unscalable Value\s*$/i, '')
    .replace(/\s*[—-]\s*無法變動的值\s*$/, '')
    .replace(/\s*[—-]\s*无法变动的值\s*$/, '')
    .trim();
}

function extractModTag(line: string): { clean: string; tag?: ModTag } {
  const tagMap: Array<[RegExp, ModTag]> = [
    [/\s*\((?:implicit|固定詞綴|固定词缀)\)\s*$/i, 'implicit'],
    [/\s*\((?:enchant|附魔|汙染附魔|污染附魔)\)\s*$/i, 'enchant'],
    [/\s*\((?:rune|符文)\)\s*$/i, 'rune'],
    [/\s*\((?:fractured|已破裂)\)\s*$/i, 'fractured'],
    [/\s*\((?:crafted|已工藝|已工艺)\)\s*$/i, 'crafted'],
    [/\s*\((?:desecrated|已褻瀆|已亵渎)\)\s*$/i, 'desecrated'],
    [/\s*\((?:mutated|已突變|已突变)\)\s*$/i, 'mutated']
  ];

  let clean = stripTrailingModQualifiers(line.trim());
  let tag: ModTag;

  for (const [re, t] of tagMap) {
    if (re.test(clean)) {
      clean = clean.replace(re, '').trim();
      tag = t;
      break;
    }
  }

  clean = stripTrailingModQualifiers(clean);

  return { clean, tag };
}

const ADVANCED_HEADER_KEYWORD_RE =
  /(?:前綴|後綴|前缀|后缀|固定詞綴|固定词缀|附魔|傳奇詞綴|传奇词缀|瓦爾傳奇|瓦尔传奇|已工藝|已工艺|已褻瀆|已亵渎|已破裂|已突變|已突变|符文|Modifier|Enhancement|Rune|Implicit|Enchant|Prefix|Suffix|Unique)/i;

/**
 * 解析 Ctrl+Alt+C 高级词缀标头行（整行由 { ... } 包裹），提取附带的词缀类别标签
 */
function parseAdvancedModHeader(
  line: string
): { isHeader: true; tag?: ModTag } | { isHeader: false } {
  const outerMatch = line.trim().match(/^\{\s*(.+?)\s*\}$/);
  if (!outerMatch) return { isHeader: false };

  const inner = outerMatch[1];
  const prefixPart = inner.split(/["“「(\-—]/)[0]?.trim() ?? '';
  if (!prefixPart || !ADVANCED_HEADER_KEYWORD_RE.test(prefixPart)) {
    return { isHeader: false };
  }

  let tag: ModTag;
  if (/符文|Rune/i.test(prefixPart)) {
    tag = 'rune';
  } else if (/附魔|Enhancement|Enchant/i.test(prefixPart)) {
    tag = 'enchant';
  } else if (/固定詞綴|固定词缀|Implicit/i.test(prefixPart)) {
    tag = 'implicit';
  } else if (/已褻瀆|已亵渎|Desecrated/i.test(prefixPart)) {
    tag = 'desecrated';
  } else if (/已破裂|Fractured/i.test(prefixPart)) {
    tag = 'fractured';
  } else if (/已工藝|已工艺|Crafted/i.test(prefixPart)) {
    tag = 'crafted';
  } else if (/已突變|已突变|瓦爾傳奇|瓦尔传奇|Mutated|Vaal Unique/i.test(prefixPart)) {
    tag = 'mutated';
  }

  return { isHeader: true, tag };
}

function applyPobTagPrefix(text: string, tag?: ModTag): string {
  if (tag === 'enchant') return `{enchant}${text}`;
  if (tag === 'rune') return `{rune}${text}`;
  if (tag === 'fractured') return `{fractured}${text}`;
  if (tag === 'crafted') return `{crafted}${text}`;
  if (tag === 'desecrated') return `{desecrated}${text}`;
  if (tag === 'mutated') return `{mutated}${text}`;
  return text;
}

function formatEnglishModFromRef(
  ref: string,
  values: number[],
  hadLeadingPlus: boolean,
  tag?: ModTag
): string {
  let idx = 0;
  let text = ref.replace(/#/g, () => {
    const val = values[idx] ?? 0;
    idx += 1;
    return String(val);
  });

  // 如果模板以数字开头且原词缀是正数加成（如 +84 to maximum Life）
  if (hadLeadingPlus && /^\d/.test(text) && !text.startsWith('+') && (values[0] ?? 0) >= 0) {
    text = `+${text}`;
  }

  return applyPobTagPrefix(text, tag);
}

function lookupItemEn(nameZhTw: string, index: DictionaryIndex): ItemEntry | undefined {
  const candidates = index.itemByZhTw.get(nameZhTw.trim());
  if (!candidates || candidates.length === 0) return undefined;
  return (
    candidates.find((c) => c.namespace === 'ITEM' || c.namespace === 'UNIQUE') ??
    candidates[0]
  );
}

const LEGACY_ZH_NAME_ALIASES: Record<string, string> = {
  拋法者: 'Spellslinger',
  抛法者: 'Spellslinger'
};

function lookupNameEn(nameZh: string, index: DictionaryIndex): string | undefined {
  const trimmed = nameZh.trim();
  if (!trimmed) return undefined;

  const legacyHit = LEGACY_ZH_NAME_ALIASES[trimmed];
  if (legacyHit) return legacyHit;

  const directItem = lookupItemEn(trimmed, index);
  if (directItem?.refName) return directItem.refName;

  const directName = index.nameZhTwToEn.get(trimmed);
  if (directName) return directName;

  const twText = cnToTwConverter(trimmed);
  if (twText !== trimmed) {
    const twItem = lookupItemEn(twText, index);
    if (twItem?.refName) return twItem.refName;
    const twName = index.nameZhTwToEn.get(twText);
    if (twName) return twName;
  }

  return undefined;
}

function formatCsdCandidateToEnglish(
  candidate: IndexedCsdZhCandidate,
  values: number[],
  hadLeadingPlus: boolean,
  tag?: ModTag
): string {
  const slotValues = new Map<number, number>();
  for (let i = 0; i < candidate.tokens.length; i++) {
    const tok = candidate.tokens[i];
    if (tok.kind === 'slot') {
      slotValues.set(tok.slot, values[i] ?? 0);
    }
  }

  let text = candidate.en.replace(/\{(\d+)\}/g, (_m, slotStr: string) => {
    const val = slotValues.get(Number(slotStr));
    return val !== undefined ? String(val) : '0';
  });

  text = text.replace(/^\+-/, '-').replace(/\s\+-/g, ' -');

  if (hadLeadingPlus && /^\d/.test(text) && !text.startsWith('+') && (values[0] ?? 0) >= 0) {
    text = `+${text}`;
  }

  return applyPobTagPrefix(text, tag);
}

function selectCsdZhCandidate(
  candidates: IndexedCsdZhCandidate[] | undefined,
  values: number[],
  hadLeadingPlus: boolean
): IndexedCsdZhCandidate | undefined {
  if (!candidates || candidates.length === 0) return undefined;

  const compatible = candidates.filter(
    (c) =>
      c.tokens.length === values.length &&
      c.tokens.every((tok, idx) => tok.kind !== 'literal' || values[idx] === tok.expected)
  );
  if (compatible.length === 0) return undefined;
  if (compatible.length === 1) return compatible[0];

  const plusMatched = compatible.filter((c) => c.hasLeadingPlusEn === hadLeadingPlus);
  const pool = plusMatched.length > 0 ? plusMatched : compatible;
  if (pool.length === 1) return pool[0];

  if (values.length === 1) {
    const isSingular = Math.abs(values[0]) === 1;
    const singularHit = pool.find((c) => !/\b(?:seconds?|times?|charges?|levels?|targets?|arrows?|fissures?|volleys?|enemies)\b/i.test(c.en) || /\b(?:second|time|charge|level|target|arrow|fissure|volley)\b(?!s)/i.test(c.en));
    const pluralHit = pool.find((c) => /\b(?:seconds|times|charges|levels|targets|arrows|fissures|volleys)\b/i.test(c.en));
    if (isSingular && singularHit) return singularHit;
    if (!isSingular && pluralHit) return pluralHit;
  }

  return pool[0];
}

function matchStatLine(
  rawLine: string,
  index: DictionaryIndex,
  inheritedTag?: ModTag
): ParsedModLine | null {
  const { clean, tag } = extractModTag(rawLine);
  if (!clean) return null;
  const effectiveTag = tag ?? inheritedTag;
  const cleanNoRange = stripAdvancedRollRanges(clean);

  const tryMatchZh = (text: string): ParsedModLine | null => {
    // 1. 先尝试无数字的固定词缀直接匹配（如暴击时获得暴击球 value: 100）
    const exactNorm = normalizeMatcherKey(text);
    const exactCandidates = index.statByNormTemplate.get(exactNorm);
    if (exactCandidates && exactCandidates.length > 0) {
      const chosen = exactCandidates[0];
      const values = chosen.matcher.value !== undefined ? [chosen.matcher.value] : [];
      return {
        rawZhTw: rawLine,
        englishText: formatEnglishModFromRef(chosen.entry.ref, values, false, effectiveTag),
        statRef: chosen.entry.ref,
        tag: effectiveTag,
        values
      };
    }

    const exactCsdCandidates = index.csdByNormZhTemplate.get(exactNorm);
    const exactCsd = exactCsdCandidates?.find((c) => c.tokens.length === 0);
    if (exactCsd) {
      return {
        rawZhTw: rawLine,
        englishText: applyPobTagPrefix(exactCsd.en, effectiveTag),
        statRef: exactCsd.en,
        tag: effectiveTag,
        values: []
      };
    }

    // 2. 提取数值（支持小数、正负号，例如 +84, -10, 12.5）
    const values: number[] = [];
    const hadLeadingPlus = /^\s*\+\d/.test(text) || /\s\+\d/.test(text);
    const templateStr = text.replace(/([+-]?\d+(?:\.\d+)?)/g, (m) => {
      values.push(Number(m));
      return '#';
    });

    if (values.length > 0) {
      const normKey = normalizeMatcherKey(templateStr);
      const candidates = index.statByNormTemplate.get(normKey);
      if (candidates && candidates.length > 0) {
        // 优先匹配占位符数量完全一致的候选
        const chosen =
          candidates.find((c) => c.placeholderCount === values.length) ?? candidates[0];
        const finalValues = chosen.matcher.negate ? values.map((v) => -v) : values;
        return {
          rawZhTw: rawLine,
          englishText: formatEnglishModFromRef(
            chosen.entry.ref,
            finalValues,
            hadLeadingPlus,
            effectiveTag
          ),
          statRef: chosen.entry.ref,
          tag: effectiveTag,
          values: finalValues
        };
      }

      // 若带 + 号导致不匹配（如原文 "+25% 火焰抗性" 但模板为 "#% 火焰抗性" 或相反），剥除前缀 + 再试一次
      const noPlusNorm = normalizeMatcherKey(
        text.replace(/([+-]?\d+(?:\.\d+)?)/g, '#').replace(/\+#/g, '#')
      );
      const fallbackCandidates = index.statByNormTemplate.get(noPlusNorm);
      if (fallbackCandidates && fallbackCandidates.length > 0) {
        const chosen =
          fallbackCandidates.find((c) => c.placeholderCount === values.length) ??
          fallbackCandidates[0];
        const finalValues = chosen.matcher.negate ? values.map((v) => -v) : values;
        return {
          rawZhTw: rawLine,
          englishText: formatEnglishModFromRef(
            chosen.entry.ref,
            finalValues,
            hadLeadingPlus,
            effectiveTag
          ),
          statRef: chosen.entry.ref,
          tag: effectiveTag,
          values: finalValues
        };
      }

      // 2.5 回退至官方 .csd 繁中模板反向索引（解决游戏现行语序与旧词库差异）
      const csdChosen =
        selectCsdZhCandidate(index.csdByNormZhTemplate.get(normKey), values, hadLeadingPlus) ??
        (noPlusNorm !== normKey
          ? selectCsdZhCandidate(
              index.csdByNormZhTemplate.get(noPlusNorm),
              values,
              hadLeadingPlus
            )
          : undefined);
      if (csdChosen) {
        return {
          rawZhTw: rawLine,
          englishText: formatCsdCandidateToEnglish(
            csdChosen,
            values,
            hadLeadingPlus,
            effectiveTag
          ),
          statRef: csdChosen.en,
          tag: effectiveTag,
          values
        };
      }
    }

    // 3. 含文本占位符反向模板匹配（如 配置{0}、全部{1}技能+{0}等級 等）
    for (const tpl of index.csdReverseTextTemplates) {
      const m = text.match(tpl.regex);
      if (!m) continue;
      const slotMap = new Map<number, string>();
      const extractedValues: number[] = [];
      for (let i = 0; i < tpl.placeholderIndices.length; i++) {
        const slotIdx = tpl.placeholderIndices[i];
        const rawVal = (m[i + 1] ?? '').trim();
        if (tpl.textIndices.has(slotIdx)) {
          slotMap.set(slotIdx, lookupNameEn(rawVal, index) ?? rawVal);
        } else {
          const numVal = Number(rawVal);
          if (!Number.isNaN(numVal)) extractedValues.push(numVal);
          slotMap.set(slotIdx, rawVal.replace(/^\+/, ''));
        }
      }
      const enText = tpl.en
        .replace(/\{(\d+)\}/g, (_, idxStr: string) => slotMap.get(Number(idxStr)) ?? '')
        .trim();
      return {
        rawZhTw: rawLine,
        englishText: applyPobTagPrefix(enText, effectiveTag),
        statRef: tpl.en,
        tag: effectiveTag,
        values: extractedValues
      };
    }

    return null;
  };

  const direct = tryMatchZh(cleanNoRange);
  if (direct) return direct;

  if (/[\u3400-\u9fff]/.test(cleanNoRange)) {
    const twText = cnToTwConverter(cleanNoRange);
    if (twText !== cleanNoRange) {
      return tryMatchZh(twText);
    }
  }

  return null;
}

const EN_MOD_PREFIX_RE =
  /^(?:Bonded:|Allocates |Limited to:|Radius:|Only affects |Passives in Radius|Can Allocate |Socketed |Cannot |Your |You |Skills |Attacks |Spells |Hits |Critical |Always |Never |All |Enemies |Minions |Projectiles |Deal |Gain |Take |Trigger |While |When |If |On |Has |Immune |Unaffected |Adds |Causes |Inflicts |Converts |Recovers |Recover )/i;

const EN_BOILERPLATE_RE =
  /^(?:Place into an allocated Jewel Socket|Right click to drink|Can only hold charges|Shift click to unstack|This item can be anointed|Unidentified|Split|Shaper Item|Elder Item|Fractured Item|Synthesised Item|Mirrored Item|Note:|Talisman Tier:)/i;

function matchEnglishStatLine(
  rawLine: string,
  index: DictionaryIndex,
  inheritedTag?: ModTag
): ParsedModLine | null {
  const { clean, tag } = extractModTag(rawLine);
  const cleanNoRange = stripAdvancedRollRanges(clean);
  if (!cleanNoRange || /[\u3400-\u9fff]/.test(cleanNoRange) || EN_BOILERPLATE_RE.test(cleanNoRange)) {
    return null;
  }
  const effectiveTag = tag ?? inheritedTag;

  // 处理 Grants Skill: Level 19 Mana Drain
  const grantsMatch = cleanNoRange.match(/^Grants\s+Skill:\s*(.+)$/i);
  if (grantsMatch) {
    const normalizedEn = `Grants Skill: ${grantsMatch[1].trim()}`;
    const zh = translateSingleLineEnToZhTw(normalizedEn, index);
    return {
      rawZhTw: zh.translated ? zh.text : normalizedEn,
      englishText: normalizedEn,
      statRef: normalizedEn,
      tag: 'implicit',
      values: []
    };
  }

  const zhHit = translateSingleLineEnToZhTw(cleanNoRange, index);
  const looksLikeMod =
    zhHit.translated ||
    /\d/.test(cleanNoRange) ||
    Boolean(effectiveTag) ||
    EN_MOD_PREFIX_RE.test(cleanNoRange);
  if (!looksLikeMod) {
    return null;
  }

  const values: number[] = [];
  cleanNoRange.replace(/([+-]?\d+(?:\.\d+)?)/g, (m) => {
    values.push(Number(m));
    return '#';
  });

  return {
    rawZhTw: zhHit.translated ? zhHit.text : cleanNoRange,
    englishText: applyPobTagPrefix(cleanNoRange, effectiveTag),
    statRef: cleanNoRange,
    tag: effectiveTag,
    values
  };
}

function shouldSkipDisplayPropertyLine(
  cleanRaw: string,
  cs: DictionaryIndex['bundle']['clientStrings']
): boolean {
  const zhPrefixes = [
    cs.REQUIREMENTS,
    '需求:',
    '等級:',
    '等级:',
    '力量:',
    '敏捷:',
    '智慧:',
    cs.PHYSICAL_DAMAGE,
    cs.ELEMENTAL_DAMAGE,
    cs.LIGHTNING_DAMAGE,
    cs.COLD_DAMAGE,
    cs.FIRE_DAMAGE,
    cs.CRIT_CHANCE,
    cs.ATTACK_SPEED,
    cs.ARMOUR,
    cs.EVASION,
    cs.ENERGY_SHIELD,
    cs.BLOCK_CHANCE,
    cs.CHARM_SLOTS,
    cs.BASE_SPIRIT,
    cs.RELOAD_SPEED,
    cs.RUNIC_WARD,
    cs.CANNOT_USE_ITEM,
    cs.UNMODIFIABLE,
    cs.FRACTURED_ITEM,
    cs.PRICE_NOTE,
    cs.VEILED_PREFIX,
    cs.VEILED_SUFFIX,
    '混沌傷害:',
    '混沌伤害:',
    '武器範圍:',
    '武器范围:',
    '備註:',
    '备注:'
  ].filter(Boolean);
  if (zhPrefixes.some((p) => cleanRaw.startsWith(p))) {
    return true;
  }

  if (
    cleanRaw === '未鑑定' ||
    cleanRaw === '未鉴定' ||
    cleanRaw === '已分化' ||
    /^(?:\([^()]+\)|（[^（）]+）)$/.test(cleanRaw)
  ) {
    return true;
  }

  return /^(?:Requirements:|Level:|Str:|Dex:|Int:|Strength:|Dexterity:|Intelligence:|Physical Damage:|Elemental Damage:|Fire Damage:|Cold Damage:|Lightning Damage:|Chaos Damage:|Critical (?:Hit|Strike) Chance:|Attacks per Second:|Weapon Range:|Armour:|Evasion(?: Rating)?:|Energy Shield:|Block Chance:|Chance to Block:|Spirit:|Charm Slots:|Reload Time:|Requires |Unidentified$|Split$|Note:)/i.test(
    cleanRaw
  );
}

/**
 * 统一解析 PoE2 装备剪贴板文本（同时兼容国际服繁/简中 Ctrl+C 与英文 Trade 市集复制文本），
 * 还原为 PoB2 可直接载入并参与计算的英文 Item 文本与中文词条预览
 */
export function parseZhTwItem(rawText: string, index: DictionaryIndex): ParsedItemResult {
  const cs = index.bundle.clientStrings;
  const sections = rawText
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n-{4,}(?:\n|$)/)
    .map((s) =>
      s
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && !/^-{4,}$/.test(l))
    )
    .filter((s) => s.length > 0);

  let itemClassZhTw = '';
  let itemClassEn = '';
  let rarity: ParsedItemResult['rarity'] = 'UNKNOWN';
  let nameZhTw = '';
  let baseNameZhTw = '';
  let baseNameEn = '';
  let nameEn = '';

  const headerLines = sections[0] ?? [];
  const nameLines: string[] = [];

  for (const line of headerLines) {
    if (line.startsWith(cs.ITEM_CLASS) || /^物品[種种][類类]\s*:/.test(line)) {
      const val = line.includes(':') ? line.split(':').slice(1).join(':').trim() : '';
      itemClassZhTw = val;
      itemClassEn = ITEM_CLASS_ZH_ALIAS[val] ?? val;
    } else if (/^Item Class\s*:/i.test(line)) {
      const val = line.replace(/^Item Class\s*:/i, '').trim();
      itemClassEn = val;
      itemClassZhTw = ITEM_CLASS_EN_TO_ZH[val.toLowerCase()] ?? val;
    } else if (line.startsWith(cs.RARITY) || /^稀有度\s*:/.test(line)) {
      const rVal = line.includes(':') ? line.split(':').slice(1).join(':').trim() : '';
      const rLow = rVal.toLowerCase();
      if (rLow === 'normal' || rVal === cs.RARITY_NORMAL || rVal === '普通') rarity = 'NORMAL';
      else if (rLow === 'magic' || rVal === cs.RARITY_MAGIC || rVal === '魔法') rarity = 'MAGIC';
      else if (rLow === 'rare' || rVal === cs.RARITY_RARE || rVal === '稀有') rarity = 'RARE';
      else if (
        rLow === 'unique' ||
        rVal === cs.RARITY_UNIQUE ||
        rVal === '傳奇' ||
        rVal === '传奇'
      ) {
        rarity = 'UNIQUE';
      }
    } else if (/^Rarity\s*:/i.test(line)) {
      const rVal = line.replace(/^Rarity\s*:/i, '').trim();
      const rLow = rVal.toLowerCase();
      if (rLow === 'normal') rarity = 'NORMAL';
      else if (rLow === 'magic') rarity = 'MAGIC';
      else if (rLow === 'rare') rarity = 'RARE';
      else if (rLow === 'unique') rarity = 'UNIQUE';
    } else {
      nameLines.push(line);
    }
  }

  const containsCjk = (s: string) => /[\u3400-\u9fff]/.test(s);

  if (rarity === 'UNIQUE' && nameLines.length >= 2) {
    const rawTitle = nameLines[0];
    const rawBase = nameLines[1];
    if (!containsCjk(rawTitle) && !containsCjk(rawBase)) {
      nameEn = rawTitle;
      baseNameEn = rawBase;
      nameZhTw = translateNameEnToZhTw(nameEn, index);
      baseNameZhTw = translateNameEnToZhTw(baseNameEn, index);
    } else {
      nameZhTw = rawTitle;
      baseNameZhTw = rawBase;
      const uniqueEntry = lookupItemEn(nameZhTw, index);
      const baseEntry = lookupItemEn(baseNameZhTw, index);
      nameEn = uniqueEntry?.refName ?? lookupNameEn(nameZhTw, index) ?? nameZhTw;
      baseNameEn =
        baseEntry?.refName ??
        uniqueEntry?.unique?.base ??
        lookupNameEn(baseNameZhTw, index) ??
        baseNameZhTw;
    }
  } else if (rarity === 'RARE' && nameLines.length >= 2) {
    const rawTitle = nameLines[0];
    const rawBase = nameLines[1];
    if (!containsCjk(rawBase)) {
      nameEn = !containsCjk(rawTitle) ? rawTitle : 'Imported Rare';
      baseNameEn = rawBase;
      nameZhTw = containsCjk(rawTitle) ? rawTitle : rawTitle;
      baseNameZhTw = translateNameEnToZhTw(baseNameEn, index);
    } else {
      nameZhTw = rawTitle;
      baseNameZhTw = rawBase;
      const baseEntry = lookupItemEn(baseNameZhTw, index);
      nameEn = 'Imported Rare';
      baseNameEn = baseEntry?.refName ?? lookupNameEn(baseNameZhTw, index) ?? baseNameZhTw;
    }
  } else if (nameLines.length >= 1) {
    const rawBase = nameLines[nameLines.length - 1];
    if (!containsCjk(rawBase)) {
      baseNameEn = rawBase;
      nameEn = rawBase;
      baseNameZhTw = translateNameEnToZhTw(baseNameEn, index);
      nameZhTw = baseNameZhTw;
    } else {
      baseNameZhTw = rawBase;
      nameZhTw = baseNameZhTw;
      const baseEntry = lookupItemEn(baseNameZhTw, index);
      baseNameEn = baseEntry?.refName ?? lookupNameEn(baseNameZhTw, index) ?? baseNameZhTw;
      nameEn = baseNameEn;
    }
  }

  const outLines: string[] = [];
  if (rarity !== 'UNKNOWN') outLines.push(`Rarity: ${rarity}`);
  if (rarity === 'UNIQUE' || rarity === 'RARE') {
    outLines.push(nameEn);
  }
  if (baseNameEn) {
    outLines.push(baseNameEn);
  }

  const parsedMods: ParsedModLine[] = [];
  const unparsedLines: string[] = [];
  let itemLevelLine = '';
  let qualityLine = '';
  let socketsLine = '';
  let corruptedLine = '';
  let doubleCorruptedLine = '';
  let sanctifiedLine = '';
  let mirroredLine = '';

  const runeLines: string[] = [];
  const enchantLines: string[] = [];
  const implicitLines: string[] = [];
  const explicitLines: string[] = [];

  for (let i = 1; i < sections.length; i++) {
    let pendingAdvancedTag: ModTag | undefined = undefined;
    for (const rawLine of sections[i]) {
      const cleanRaw = rawLine.replace(/\s*\(augmented\)\s*$/i, '').trim();
      if (!cleanRaw) continue;

      if (cleanRaw.startsWith(cs.ITEM_LEVEL) || /^物品[等]?[級级]\s*:/i.test(cleanRaw) || /^Item Level\s*:/i.test(cleanRaw)) {
        const ilvl = cleanRaw.split(':').slice(1).join(':').trim();
        itemLevelLine = `Item Level: ${ilvl}`;
        continue;
      }
      if (
        cleanRaw.startsWith(cs.QUALITY) ||
        /^品[質质](?:\s*\([^)]+\))?\s*:/.test(cleanRaw) ||
        /^Quality(?:\s*\([^)]+\))?\s*:/i.test(cleanRaw)
      ) {
        const q = cleanRaw.split(':').slice(1).join(':').trim();
        qualityLine = `Quality: ${q.replace(/^\+?/, '').replace(/%$/, '').trim()}`;
        continue;
      }
      if (cleanRaw.startsWith(cs.SOCKETS) || /^插槽\s*:/.test(cleanRaw) || /^Sockets\s*:/i.test(cleanRaw)) {
        const s = cleanRaw.split(':').slice(1).join(':').trim();
        const socketTokens = s.match(/S/gi);
        if (socketTokens && socketTokens.length > 0) {
          socketsLine = `Sockets: ${socketTokens.map(() => 'S').join(' ')}`;
        } else if (s) {
          socketsLine = `Sockets: ${s}`;
        }
        continue;
      }
      if (
        cleanRaw === cs.CORRUPTED ||
        cleanRaw === '已汙染' ||
        cleanRaw === '已污染' ||
        /^Corrupted$/i.test(cleanRaw)
      ) {
        corruptedLine = 'Corrupted';
        continue;
      }
      if (
        cleanRaw === cs.DOUBLE_CORRUPTED ||
        cleanRaw === '雙重汙染' ||
        cleanRaw === '双重污染' ||
        /^Twice Corrupted$/i.test(cleanRaw)
      ) {
        doubleCorruptedLine = 'Twice Corrupted';
        continue;
      }
      if (
        cleanRaw === cs.SANCTIFIED ||
        cleanRaw === '聖化的' ||
        cleanRaw === '圣化的' ||
        /^Sanctified$/i.test(cleanRaw)
      ) {
        sanctifiedLine = 'Sanctified';
        continue;
      }
      if (
        cleanRaw === cs.MIRRORED ||
        cleanRaw === '已複製' ||
        cleanRaw === '已复制' ||
        /^Mirrored$/i.test(cleanRaw)
      ) {
        mirroredLine = 'Mirrored';
        continue;
      }

      if (shouldSkipDisplayPropertyLine(cleanRaw, cs)) {
        continue;
      }

      // Ctrl+Alt+C 高级词缀标头行：提取词缀类型标签并应用于随后的词条行
      const advHeader = parseAdvancedModHeader(cleanRaw);
      if (advHeader.isHeader) {
        pendingAdvancedTag = advHeader.tag;
        continue;
      }

      // 处理繁/简中 賦予技能: 等級 X <技能名>
      const cleanGrants = stripAdvancedRollRanges(cleanRaw);
      const zhGrants = cleanGrants.match(/^[賦赋]予技能\s*[:：]\s*[等][級级]\s*(\d+)\s+(.+)$/);
      if (zhGrants) {
        const lv = zhGrants[1];
        const skillZh = zhGrants[2].trim();
        const lookedUpSkillEn = lookupNameEn(skillZh, index);
        if (lookedUpSkillEn) {
          const grantsEn = `Grants Skill: Level ${lv} ${lookedUpSkillEn}`;
          parsedMods.push({
            rawZhTw: cleanRaw,
            englishText: grantsEn,
            statRef: grantsEn,
            tag: 'implicit',
            values: [Number(lv)]
          });
          implicitLines.push(grantsEn);
          continue;
        }
        const statGrants = matchStatLine(cleanGrants, index, 'implicit');
        if (statGrants) {
          parsedMods.push(statGrants);
          implicitLines.push(statGrants.englishText);
          continue;
        }
        const grantsEn = `Grants Skill: Level ${lv} ${skillZh}`;
        parsedMods.push({
          rawZhTw: cleanRaw,
          englishText: grantsEn,
          statRef: grantsEn,
          tag: 'implicit',
          values: [Number(lv)]
        });
        implicitLines.push(grantsEn);
        continue;
      }

      // 优先走繁中模板词库解析；未命中且为英文市集/英文客户端词缀则直通 PoB2 并附中文译名预览
      const parsed =
        matchStatLine(rawLine, index, pendingAdvancedTag) ??
        (!containsCjk(cleanRaw)
          ? matchEnglishStatLine(rawLine, index, pendingAdvancedTag)
          : null);
      if (parsed) {
        parsedMods.push(parsed);
        if (parsed.tag === 'rune') {
          runeLines.push(parsed.englishText);
        } else if (parsed.tag === 'enchant') {
          enchantLines.push(parsed.englishText);
        } else if (parsed.tag === 'implicit') {
          implicitLines.push(parsed.englishText);
        } else {
          explicitLines.push(parsed.englishText);
        }
      } else if (containsCjk(cleanRaw)) {
        unparsedLines.push(rawLine);
      } else {
        // 英文传奇风味描述（纯文学短句、无数字）不视为报错未解析词条
        const hasDigit = /\d/.test(cleanRaw);
        if (hasDigit) {
          unparsedLines.push(rawLine);
        }
      }
    }
  }

  const allImplicits = [...runeLines, ...enchantLines, ...implicitLines];
  if (qualityLine) outLines.push(qualityLine);
  if (socketsLine) outLines.push(socketsLine);
  if (itemLevelLine) outLines.push(itemLevelLine);
  outLines.push(`Implicits: ${allImplicits.length}`);
  outLines.push(...allImplicits);
  outLines.push(...explicitLines);
  if (sanctifiedLine) outLines.push(sanctifiedLine);
  if (doubleCorruptedLine) outLines.push(doubleCorruptedLine);
  else if (corruptedLine) outLines.push(corruptedLine);
  if (mirroredLine) outLines.push(mirroredLine);

  const slotInfo = resolveSlotsFromItemClass(itemClassEn);

  return {
    rarity,
    itemClassEn,
    itemClassZhTw,
    nameZhTw,
    baseNameZhTw,
    baseNameEn,
    englishItemText: outLines.join('\n'),
    parsedMods,
    unparsedLines,
    ...(slotInfo.slots.length > 0
      ? { suggestedSlots: slotInfo.slots, primarySlot: slotInfo.slots[0] }
      : {}),
    ...(itemClassEn ? { resolvedBaseType: itemClassEn } : {}),
    ...(slotInfo.isJewel ? { isJewel: true } : {})
  };
}

export const CLASS_ZH_TW: Record<string, string> = {
  Ranger: '遊俠',
  Huntress: '女獵手',
  Duelist: '決鬥者',
  Shadow: '暗影刺客',
  Warrior: '戰士',
  Mercenary: '傭兵',
  Druid: '德魯伊',
  Witch: '女巫',
  Sorceress: '魔巫',
  Monk: '武僧'
};

export const ASCENDANCY_ZH_TW: Record<string, string> = {
  None: '未升華',
  Deadeye: '銳眼',
  Pathfinder: '追獵者',
  Amazon: '亞馬遜',
  'Spirit Walker': '靈行者',
  Ritualist: '儀式師',
  'Master at Arms': '萬兵之主',
  Knight: '斷罪驍騎',
  Assassin: '刺客',
  Infiltrator: '潛伏者',
  Titan: '泰坦',
  Warbringer: '戰爭使者',
  'Smith of Kitava': '奇塔弗的鐵匠',
  Tactician: '戰術家',
  Witchhunter: '獵巫人',
  'Gemling Legionnaire': '古靈軍團',
  Oracle: '先知',
  Shaman: '薩滿',
  Infernalist: '獄火師',
  'Blood Mage': '血法師',
  Lich: '巫妖',
  'Abyssal Lich': '深淵巫妖',
  Stormweaver: '風暴編織者',
  Chronomancer: '時空幻術師',
  'Disciple of Varashta': '瓦拉什塔的信徒',
  'Martial Artist': '武術家',
  Invoker: '祈求者',
  'Acolyte of Chayula': '夏烏拉的侍僧'
};

export function translateNameEnToZhTw(
  enName: string,
  index: DictionaryIndex
): string {
  const trimmed = decodeHtmlEntities(enName).trim();
  if (!trimmed) return enName;
  const hit = index.nameEnToZhTw.get(trimmed.toLowerCase());
  if (hit) return hit;

  // 处理带括号变体名，如 Shrine Sceptre (Purity of Fire)
  const parenMatch = trimmed.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    const baseEn = parenMatch[1].trim();
    const subEn = parenMatch[2].trim();
    const baseZh = index.nameEnToZhTw.get(baseEn.toLowerCase()) ?? baseEn;
    const subZh = index.nameEnToZhTw.get(subEn.toLowerCase()) ?? subEn;
    if (baseZh !== baseEn || subZh !== subEn) {
      return `${baseZh}（${subZh}）`;
    }
  }

  return trimmed;
}

function translateSingleLineEnToZhTw(
  enLine: string,
  index: DictionaryIndex
): { text: string; translated: boolean } {
  const trimmed = decodeHtmlEntities(enLine).trim();
  if (!trimmed) return { text: enLine, translated: false };

  // 0. 装备赋予技能行，如 Grants Skill: Level 19 Sigil of Power
  const grantsMatch = trimmed.match(/^Grants\s+Skill:\s*Level\s+(\d+)\s+(.+)$/i);
  if (grantsMatch) {
    const lv = grantsMatch[1];
    const skillEn = grantsMatch[2].trim();
    const gemHit = lookupGemZhTw(skillEn, index);
    const skillZh = gemHit?.name ?? translateNameEnToZhTw(skillEn, index);
    return {
      text: `賦予技能：等級 ${lv} ${skillZh}`,
      translated: true
    };
  }

  const normExact = normalizeEnTemplateKey(trimmed);

  // 1. 精确文本查表（无数字特殊词条、基石/升华完整效果描述）
  const exactDesc = index.descEnToZhTw.get(normExact);
  if (exactDesc) {
    return { text: exactDesc, translated: true };
  }
  const exactName = index.nameEnToZhTw.get(trimmed.toLowerCase());
  if (exactName) {
    return { text: exactName, translated: true };
  }

  // 2. 官方 .csd 词缀模板查表（PoE2 28,000+ 模板）
  const csdValues: string[] = [];
  const hadLeadingPlus = /^\+\d/.test(trimmed);
  const csdKeyRaw = trimmed.replace(/([+-]?\d+(?:\.\d+)?)/g, (m) => {
    csdValues.push(m.replace(/^\+/, ''));
    return '{}';
  });
  const csdCandidates = [
    normalizeEnTemplateKey(csdKeyRaw),
    normalizeEnTemplateKey(csdKeyRaw.replace(/^\+\{\}/, '{}').replace(/\s+\+\{\}/g, ' {}'))
  ];

  for (const candKey of csdCandidates) {
    const variants = index.csdTemplateByKey.get(candKey);
    if (!variants || variants.length === 0) continue;

    // 优先选择带/不带前导 + 号特征最接近的变体
    const chosen =
      variants.find((v) =>
        hadLeadingPlus ? v.en.startsWith('+{0}') : !v.en.startsWith('+{0}')
      ) ?? variants[0];

    let text = chosen.zh
      .replace(/\{(\d+)\}/g, (_, idxStr: string) => {
        const idx = Number(idxStr);
        return csdValues[idx] ?? '';
      })
      .replace(/\]$/, '')
      .trim();

    if (hadLeadingPlus && /^\d/.test(text) && !text.startsWith('+')) {
      text = `+${text}`;
    }
    return { text, translated: true };
  }

  // 2.5 含文本占位符模板查表（如 Allocates {0}、+{0} to Level of all {1} Skills 等）
  for (const tpl of index.csdTextTemplates) {
    const match = trimmed.match(tpl.regex);
    if (!match) continue;
    const slotValues = new Map<number, string>();
    for (let i = 0; i < tpl.placeholderIndices.length; i++) {
      const slotIdx = tpl.placeholderIndices[i];
      const rawVal = (match[i + 1] ?? '').trim();
      if (tpl.textIndices.has(slotIdx)) {
        const nameHit = translateNameEnToZhTw(rawVal, index);
        if (nameHit !== rawVal) {
          slotValues.set(slotIdx, nameHit);
        } else {
          const statHit = translateSingleLineEnToZhTw(rawVal, index);
          slotValues.set(slotIdx, statHit.translated ? statHit.text : rawVal);
        }
      } else {
        slotValues.set(slotIdx, rawVal.replace(/^\+/, ''));
      }
    }
    const text = tpl.zh
      .replace(/\{(\d+)\}/g, (_, idxStr: string) => slotValues.get(Number(idxStr)) ?? '')
      .trim();
    return { text, translated: true };
  }

  // 3. 回退至 Exiled-Exchange-2 stats-zhtw.json 模板表
  const values: string[] = [];
  const tmplRaw = trimmed.replace(/([+-]?\d+(?:\.\d+)?)/g, (m) => {
    values.push(m.replace(/^\+/, ''));
    return '#';
  });

  const candidates = [
    normalizeEnTemplateKey(tmplRaw),
    normalizeEnTemplateKey(tmplRaw.replace(/^\+#/, '#').replace(/\s\+#/g, ' #'))
  ];

  let inverted = false;
  if (/\breduced\b/i.test(tmplRaw)) {
    candidates.push(normalizeEnTemplateKey(tmplRaw.replace(/\breduced\b/gi, 'increased')));
    inverted = true;
  } else if (/\bless\b/i.test(tmplRaw)) {
    candidates.push(normalizeEnTemplateKey(tmplRaw.replace(/\bless\b/gi, 'more')));
    inverted = true;
  }

  for (let idx = 0; idx < candidates.length; idx++) {
    const entry = index.statByEnTemplate.get(candidates[idx]);
    if (!entry) continue;
    const isNegatedLookup = inverted && idx === candidates.length - 1;
    const matcher =
      (isNegatedLookup
        ? entry.matchers?.find((m) => m.negate)
        : entry.matchers?.find((m) => !m.negate)) ?? entry.matchers?.[0];
    if (!matcher?.string) continue;

    let vIdx = 0;
    const cleanPattern = matcher.string.replace(/\[[^\]]+\]/g, '');
    const text = cleanPattern.replace(/#/g, () => values[vIdx++] ?? '');
    return { text, translated: true };
  }

  // 4. PoE2 符文連結 (Bonded) 詞綴兜底：剥离 Bonded: 前缀并翻译内文
  const bondedMatch = trimmed.match(/^Bonded:\s*(.+)$/i);
  if (bondedMatch) {
    const inner = translateSingleLineEnToZhTw(bondedMatch[1].trim(), index);
    if (inner.translated) {
      return { text: `連結：${inner.text}`, translated: true };
    }
  }

  return { text: trimmed, translated: false };
}

export interface ParsedPobRawItemDetails {
  itemLevel?: number;
  quality?: number;
  corrupted: boolean;
  runes: ItemRuneInfo[];
  mods: ItemModLine[];
}

function detectModKindFromTags(
  tagString: string,
  suffixTag: string,
  isImplicitPosition: boolean
): ItemModKind {
  const combined = `${tagString} ${suffixTag}`.toLowerCase();
  if (combined.includes('rune')) return 'rune';
  if (combined.includes('enchant')) return 'enchant';
  if (combined.includes('fractured')) return 'fractured';
  if (combined.includes('desecrated')) return 'desecrated';
  if (combined.includes('mutated')) return 'mutated';
  if (combined.includes('crafted')) return 'crafted';
  if (combined.includes('implicit') || isImplicitPosition) return 'implicit';
  return 'explicit';
}

/**
 * 统一解析 PoB2 装备 / 珠宝的 item.raw，提取物等、品质、腐化、符文与全部词条并翻译为国际服繁中
 */
export function parsePobRawItemDetails(
  raw: string,
  index: DictionaryIndex
): ParsedPobRawItemDetails {
  if (!raw) {
    return { corrupted: false, runes: [], mods: [] };
  }

  const decoded = decodeHtmlEntities(raw);
  const lines = decoded
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let itemLevel: number | undefined;
  let quality: number | undefined;
  let selectedVariant: number | undefined;
  let corrupted = false;
  let passedImplicits = false;
  let implicitCount = 0;
  let modSeenAfterImplicits = 0;

  const runes: ItemRuneInfo[] = [];
  const rawEntries: Array<{ en: string; kind: ItemModKind }> = [];

  for (const line of lines) {
    const ilvlMatch = line.match(/^Item Level:\s*(\d+)/i);
    if (ilvlMatch) {
      itemLevel = Number(ilvlMatch[1]);
      continue;
    }

    const qualityMatch = line.match(/^Quality:\s*\+?(\d+)/i);
    if (qualityMatch) {
      quality = Number(qualityMatch[1]);
      continue;
    }

    const selVarMatch = line.match(/^Selected Variant:\s*(\d+)/i);
    if (selVarMatch) {
      selectedVariant = Number(selVarMatch[1]);
      continue;
    }

    const runeMatch = line.match(/^Rune:\s*(.+)$/i);
    if (runeMatch) {
      const runeEn = runeMatch[1].trim();
      runes.push({
        en: runeEn,
        zhTw: translateNameEnToZhTw(runeEn, index)
      });
      continue;
    }

    if (line === 'Corrupted') {
      corrupted = true;
      continue;
    }

    const impMatch = line.match(/^Implicits:\s*(\d+)/i);
    if (impMatch) {
      passedImplicits = true;
      implicitCount = Number(impMatch[1]);
      continue;
    }

    if (!passedImplicits) {
      continue;
    }

    if (
      line === 'Mirrored' ||
      line === 'Split' ||
      line === 'Unidentified' ||
      line.startsWith('<')
    ) {
      continue;
    }

    // 剥离 PoB 行首所有 {tag}，但切勿因为以 { 开头就丢弃词条
    const leadingTagsMatch = line.match(/^((?:\{[^}]+\})+)\s*(.*)$/);
    const tagString = leadingTagsMatch ? leadingTagsMatch[1] : '';
    let body = leadingTagsMatch ? leadingTagsMatch[2].trim() : line;

    // 若携带 {variant:...} 且存在选中变体，则仅保留激活变体词条
    if (selectedVariant !== undefined && tagString) {
      const varMatch = tagString.match(/\{variant:([\d,]+)\}/i);
      if (varMatch) {
        const activeVars = varMatch[1].split(',').map((v) => Number(v.trim()));
        if (!activeVars.includes(selectedVariant)) {
          continue;
        }
      }
    }

    const suffixMatch = body.match(/\s*\((implicit|enchant|rune)\)\s*$/i);
    const suffixTag = suffixMatch ? suffixMatch[1] : '';
    if (suffixMatch) {
      body = body.slice(0, suffixMatch.index).trim();
    }

    if (!body) continue;

    const isImplicitPosition = modSeenAfterImplicits < implicitCount;
    modSeenAfterImplicits += 1;

    const kind = detectModKindFromTags(tagString, suffixTag, isImplicitPosition);
    rawEntries.push({ en: body, kind });
  }

  // 翻译词条并处理 PoB 导出产生的跨行折行（如 Bonded 長詞綴被斷成兩行）
  const mods: ItemModLine[] = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const cur = rawEntries[i];
    const single = translateStatEnToZhTw(cur.en, index);
    if (single.translated) {
      mods.push({
        en: cur.en,
        zhTw: single.text,
        translated: true,
        kind: cur.kind
      });
      continue;
    }

    const next = rawEntries[i + 1];
    if (next && next.kind === cur.kind) {
      const nextBody = next.en.replace(/^Bonded:\s*/i, '').trim();
      const mergedEn = `${cur.en} ${nextBody}`.replace(/\s+/g, ' ').trim();
      const mergedTrans = translateStatEnToZhTw(mergedEn, index);
      if (mergedTrans.translated) {
        mods.push({
          en: mergedEn,
          zhTw: mergedTrans.text,
          translated: true,
          kind: cur.kind
        });
        i += 1;
        continue;
      }
    }

    mods.push({
      en: cur.en,
      zhTw: single.text,
      translated: false,
      kind: cur.kind
    });
  }

  return { itemLevel, quality, corrupted, runes, mods };
}

/**
 * 将英文天赋/装备词条反向映射为国际服繁体中文展示文本；未命中时优雅回退英文
 */
export function translateStatEnToZhTw(
  enLine: string,
  index: DictionaryIndex
): { text: string; translated: boolean } {
  if (!enLine.includes('\n')) {
    return translateSingleLineEnToZhTw(enLine, index);
  }
  const lines = enLine.split('\n');
  const mapped = lines.map((line) => translateSingleLineEnToZhTw(line, index));
  return {
    text: mapped.map((m) => m.text).join('\n'),
    translated: mapped.every((m) => m.translated)
  };
}

const SKILL_TAG_ZH_TW: Record<string, string> = {
  spell: '法術',
  attack: '攻擊',
  projectile: '投射物',
  aoe: '效果區域',
  area: '區域',
  fire: '火焰',
  cold: '冰冷',
  lightning: '閃電',
  chaos: '混沌',
  physical: '物理',
  duration: '持續時間',
  curse: '詛咒',
  minion: '召喚物',
  meta: '中繼',
  trigger: '觸發',
  buff: '增益',
  persistent: '持續狀態',
  aura: '光環',
  melee: '近戰',
  slam: '重擊',
  strike: '打擊',
  warcry: '戰吼',
  totem: '圖騰',
  trap: '陷阱',
  mine: '地雷',
  bow: '弓',
  crossbow: '十字弓',
  travel: '位移',
  blink: '瞬移',
  channelling: '引導',
  nova: '新星',
  chain: '連鎖',
  chaining: '連鎖',
  payoff: '終結技',
  hazard: '危害',
  orb: '法球',
  mark: '印記',
  shapeshift: '變身',
  companion: '同伴',
  sustained: '持續',
  support: '輔助',
  lineage: '血脈',
  repeatable: '可重複',
  limit: '上限',
  reservation: '保留',
  cooldown: '冷卻',
  ground: '地面',
  remnant: '痕跡',
  infusion: '灌注',
  bear: '巨熊',
  wolf: '座狼',
  wyvern: '飛龍',
  plant: '植物',
  talisman: '魔符',
  quarterstaff: '細杖',
  spear: '長矛',
  mace: '錘',
  wand: '法杖',
  staff: '長杖',
  focus: '法器',
  shield: '盾牌',
  command: '指令',
  spirit: '精魂',
  herald: '捷光環',
  banner: '戰旗',
  guard: '防禦'
};

export function translateSkillTagsEnToZhTw(
  tagString: string | undefined,
  index: DictionaryIndex
): string[] {
  if (!tagString) return [];
  return tagString
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((tag) => {
      const hit = SKILL_TAG_ZH_TW[tag.toLowerCase()];
      if (hit) return hit;
      const mapped = translateNameEnToZhTw(tag, index);
      return mapped || tag;
    });
}

export function translateSkillLineEnToZhTw(
  line: string,
  index: DictionaryIndex
): { text: string; translated: boolean } {
  const joined = line.replace(/\s*\n\s*/g, ' ').trim();
  if (!joined) return { text: '', translated: false };

  const direct = translateStatEnToZhTw(joined, index);
  if (direct.translated) return direct;

  const limitMatch = /^Supported Skills have ([+-]?\d+) to Limit$/i.exec(joined);
  if (limitMatch) {
    return {
      text: `被輔助技能的上限 ${limitMatch[1]}`,
      translated: true
    };
  }

  if (line.includes('\n')) {
    const parts = line
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => translateStatEnToZhTw(p, index));
    if (parts.length > 0 && parts.some((p) => p.translated)) {
      return {
        text: parts.map((p) => p.text).join(' '),
        translated: parts.every((p) => p.translated)
      };
    }
  }

  return direct;
}

export function lookupGemZhTw(enName: string, index: DictionaryIndex): ItemEntry | undefined {
  if (!enName) return undefined;
  return index.gemByEnName.get(enName.trim().toLowerCase());
}

const SLOT_CATEGORY_FALLBACKS: Record<string, string[]> = {
  helmet: ['helmet'],
  'body armour': ['body armour'],
  gloves: ['gloves'],
  boots: ['boots'],
  amulet: ['amulet'],
  ring: ['ring'],
  belt: ['belt'],
  quiver: ['quiver'],
  shield: ['shield'],
  focus: ['focus'],
  wand: ['wand'],
  staff: ['staff'],
  sceptre: ['sceptre'],
  bow: ['bow'],
  crossbow: ['crossbow'],
  spear: ['spear'],
  talisman: ['talisman'],
  'life flask': ['life flask'],
  'mana flask': ['mana flask'],
  flask: ['life flask', 'mana flask'],
  charm: ['charm'],
  jewel: ['jewel']
};

export function lookupItemIcon(
  nameEn: string,
  baseNameEn: string,
  rarity: string,
  index: DictionaryIndex,
  categoryHint?: string
): string | undefined {
  const rUpper = (rarity || '').toUpperCase();
  const cleanName = decodeHtmlEntities(nameEn || '').trim().toLowerCase();
  const cleanBase = decodeHtmlEntities(baseNameEn || '').trim().toLowerCase();

  if (rUpper === 'UNIQUE' && cleanName) {
    const uniqHit =
      index.iconByNsAndName.get(`UNIQUE:${cleanName}`) ??
      index.iconByName.get(cleanName);
    if (uniqHit) return uniqHit;
  }

  if (cleanBase) {
    const baseHit =
      index.iconByNsAndName.get(`ITEM:${cleanBase}`) ??
      index.iconByName.get(cleanBase);
    if (baseHit) return baseHit;
  }

  if (cleanName && rUpper !== 'UNIQUE') {
    const fallbackNameHit = index.iconByName.get(cleanName);
    if (fallbackNameHit) return fallbackNameHit;
  }

  if (categoryHint) {
    const hintLower = categoryHint.trim().toLowerCase();
    const candidates = SLOT_CATEGORY_FALLBACKS[hintLower] ?? [hintLower];
    for (const c of candidates) {
      const catHit = index.fallbackIconByCategory.get(c);
      if (catHit) return catHit;
    }
  }
  return undefined;
}

export function lookupRuneIcon(
  runeNameEn: string,
  index: DictionaryIndex
): string | undefined {
  const clean = decodeHtmlEntities(runeNameEn || '').trim().toLowerCase();
  if (!clean) return undefined;
  return index.iconByNsAndName.get(`ITEM:${clean}`) ?? index.iconByName.get(clean);
}
