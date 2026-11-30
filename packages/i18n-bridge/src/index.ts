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

export interface DictionaryIndex {
  bundle: DictionaryBundle;
  itemByZhTw: Map<string, ItemEntry[]>;
  statByNormTemplate: Map<string, IndexedStatCandidate[]>;
  statByEnTemplate: Map<string, StatEntry>;
  gemByEnName: Map<string, ItemEntry>;
  nameEnToZhTw: Map<string, string>;
  descEnToZhTw: Map<string, string>;
  csdTemplateByKey: Map<string, CsdStatVariant[]>;
  csdTextTemplates: CompiledTextTemplate[];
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
  const iconByNsAndName = new Map<string, string>();
  const iconByName = new Map<string, string>();
  const fallbackIconByCategory = new Map<string, string>();

  for (const item of bundle.items) {
    if (item.refName && item.name) {
      nameEnToZhTw.set(item.refName.trim().toLowerCase(), item.name.trim());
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

  for (const [k, v] of Object.entries(namesFile?.uiAuto ?? {})) {
    if (k && v) nameEnToZhTw.set(k.trim().toLowerCase(), v.trim());
  }
  for (const [k, v] of Object.entries(namesFile?.names ?? {})) {
    if (k && v) nameEnToZhTw.set(k.trim().toLowerCase(), v.trim());
  }

  const descEnToZhTw = new Map<string, string>();
  for (const [k, v] of Object.entries(namesFile?.descriptions ?? {})) {
    if (k && v) {
      descEnToZhTw.set(normalizeEnTemplateKey(k), v.trim());
    }
  }

  const csdTemplateByKey = new Map<string, CsdStatVariant[]>();
  for (const [key, variants] of Object.entries(statTemplatesFile?.templates ?? {})) {
    if (!key || !Array.isArray(variants) || variants.length === 0) continue;
    const normKey = normalizeEnTemplateKey(key);
    if (!csdTemplateByKey.has(normKey)) {
      csdTemplateByKey.set(normKey, variants);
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
  }

  const csdTextTemplates: CompiledTextTemplate[] = [];
  for (const rawTpl of statTemplatesFile?.textTemplates ?? []) {
    const compiled = compileTextTemplate(rawTpl);
    if (compiled) {
      csdTextTemplates.push(compiled);
    }
  }

  return {
    bundle,
    itemByZhTw,
    statByNormTemplate,
    statByEnTemplate,
    gemByEnName,
    nameEnToZhTw,
    descEnToZhTw,
    csdTemplateByKey,
    csdTextTemplates,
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
  護符: 'Charms'
};

type ModTag = ParsedModLine['tag'];

function extractModTag(line: string): { clean: string; tag?: ModTag } {
  const tagMap: Array<[RegExp, ModTag]> = [
    [/\s*\((?:implicit|固定詞綴)\)\s*$/i, 'implicit'],
    [/\s*\((?:enchant|附魔|汙染附魔)\)\s*$/i, 'enchant'],
    [/\s*\((?:rune|符文)\)\s*$/i, 'rune'],
    [/\s*\((?:fractured|已破裂)\)\s*$/i, 'fractured'],
    [/\s*\((?:crafted|已工藝)\)\s*$/i, 'crafted'],
    [/\s*\((?:desecrated|已褻瀆)\)\s*$/i, 'desecrated']
  ];

  let clean = line.trim();
  let tag: ModTag;

  for (const [re, t] of tagMap) {
    if (re.test(clean)) {
      clean = clean.replace(re, '').trim();
      tag = t;
      break;
    }
  }

  // 剥离游戏内增强/无法调整等后缀标记
  clean = clean
    .replace(/\s*\(augmented\)\s*$/i, '')
    .replace(/\s*\(unscalable\)\s*$/i, '')
    .replace(/\s*—\s*無法變動的值\s*$/, '')
    .trim();

  return { clean, tag };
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

  if (tag === 'implicit') return `${text} (implicit)`;
  if (tag === 'enchant') return `${text} (enchant)`;
  if (tag === 'rune') return `{enchant}{rune}${text}`;
  if (tag === 'fractured') return `{fractured}${text}`;
  if (tag === 'crafted') return `{crafted}${text}`;
  return text;
}

function matchStatLine(
  rawLine: string,
  index: DictionaryIndex
): ParsedModLine | null {
  const { clean, tag } = extractModTag(rawLine);
  if (!clean) return null;

  // 先尝试无数字的固定词缀直接匹配（如暴击时获得暴击球 value: 100）
  const exactNorm = normalizeMatcherKey(clean);
  const exactCandidates = index.statByNormTemplate.get(exactNorm);
  if (exactCandidates && exactCandidates.length > 0) {
    const chosen = exactCandidates[0];
    const values = chosen.matcher.value !== undefined ? [chosen.matcher.value] : [];
    return {
      rawZhTw: rawLine,
      englishText: formatEnglishModFromRef(chosen.entry.ref, values, false, tag),
      statRef: chosen.entry.ref,
      tag,
      values
    };
  }

  // 提取数值（支持小数、正负号，例如 +84, -10, 12.5）
  const values: number[] = [];
  const hadLeadingPlus = /^\s*\+\d/.test(clean) || /\s\+\d/.test(clean);
  const templateStr = clean.replace(/([+-]?\d+(?:\.\d+)?)/g, (m) => {
    values.push(Number(m));
    return '#';
  });

  if (values.length === 0) {
    return null;
  }

  const normKey = normalizeMatcherKey(templateStr);
  const candidates = index.statByNormTemplate.get(normKey);
  if (candidates && candidates.length > 0) {
    // 优先匹配占位符数量完全一致的候选
    const chosen =
      candidates.find((c) => c.placeholderCount === values.length) ?? candidates[0];
    const finalValues = chosen.matcher.negate ? values.map((v) => -v) : values;
    return {
      rawZhTw: rawLine,
      englishText: formatEnglishModFromRef(chosen.entry.ref, finalValues, hadLeadingPlus, tag),
      statRef: chosen.entry.ref,
      tag,
      values: finalValues
    };
  }

  // 若带 + 号导致不匹配（如原文 "+25% 火焰抗性" 但模板为 "#% 火焰抗性" 或相反），剥除前缀 + 再试一次
  const noPlusNorm = normalizeMatcherKey(
    clean.replace(/([+-]?\d+(?:\.\d+)?)/g, '#').replace(/\+#/g, '#')
  );
  const fallbackCandidates = index.statByNormTemplate.get(noPlusNorm);
  if (fallbackCandidates && fallbackCandidates.length > 0) {
    const chosen =
      fallbackCandidates.find((c) => c.placeholderCount === values.length) ??
      fallbackCandidates[0];
    const finalValues = chosen.matcher.negate ? values.map((v) => -v) : values;
    return {
      rawZhTw: rawLine,
      englishText: formatEnglishModFromRef(chosen.entry.ref, finalValues, hadLeadingPlus, tag),
      statRef: chosen.entry.ref,
      tag,
      values: finalValues
    };
  }

  return null;
}

function lookupItemEn(nameZhTw: string, index: DictionaryIndex): ItemEntry | undefined {
  const candidates = index.itemByZhTw.get(nameZhTw.trim());
  if (!candidates || candidates.length === 0) return undefined;
  return (
    candidates.find((c) => c.namespace === 'ITEM' || c.namespace === 'UNIQUE') ??
    candidates[0]
  );
}

/**
 * 解析国际服繁中客户端 Ctrl+C 复制的装备文本，还原为 PoB2 可直接载入的英文 Item 文本
 */
export function parseZhTwItem(rawText: string, index: DictionaryIndex): ParsedItemResult {
  const cs = index.bundle.clientStrings;
  const sections = rawText
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n-{4,}\n/)
    .map((s) =>
      s
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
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
    if (line.startsWith(cs.ITEM_CLASS)) {
      itemClassZhTw = line.slice(cs.ITEM_CLASS.length).trim();
      itemClassEn = ITEM_CLASS_ZH_TO_EN[itemClassZhTw] ?? itemClassZhTw;
    } else if (line.startsWith(cs.RARITY)) {
      const rVal = line.slice(cs.RARITY.length).trim();
      if (rVal === cs.RARITY_NORMAL || rVal === '普通') rarity = 'NORMAL';
      else if (rVal === cs.RARITY_MAGIC) rarity = 'MAGIC';
      else if (rVal === cs.RARITY_RARE) rarity = 'RARE';
      else if (rVal === cs.RARITY_UNIQUE) rarity = 'UNIQUE';
    } else {
      nameLines.push(line);
    }
  }

  if (rarity === 'UNIQUE' && nameLines.length >= 2) {
    nameZhTw = nameLines[0];
    baseNameZhTw = nameLines[1];
    const uniqueEntry = lookupItemEn(nameZhTw, index);
    const baseEntry = lookupItemEn(baseNameZhTw, index);
    nameEn = uniqueEntry?.refName ?? nameZhTw;
    baseNameEn = baseEntry?.refName ?? uniqueEntry?.unique?.base ?? baseNameZhTw;
  } else if (rarity === 'RARE' && nameLines.length >= 2) {
    nameZhTw = nameLines[0];
    baseNameZhTw = nameLines[1];
    const baseEntry = lookupItemEn(baseNameZhTw, index);
    nameEn = 'Imported Rare';
    baseNameEn = baseEntry?.refName ?? baseNameZhTw;
  } else if (nameLines.length >= 1) {
    baseNameZhTw = nameLines[nameLines.length - 1];
    nameZhTw = baseNameZhTw;
    const baseEntry = lookupItemEn(baseNameZhTw, index);
    baseNameEn = baseEntry?.refName ?? baseNameZhTw;
    nameEn = baseNameEn;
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
  let mirroredLine = '';

  const implicitLines: string[] = [];
  const explicitLines: string[] = [];

  for (let i = 1; i < sections.length; i++) {
    for (const rawLine of sections[i]) {
      const cleanRaw = rawLine.replace(/\s*\(augmented\)\s*$/i, '').trim();

      if (cleanRaw.startsWith(cs.ITEM_LEVEL)) {
        const ilvl = cleanRaw.slice(cs.ITEM_LEVEL.length).trim();
        itemLevelLine = `Item Level: ${ilvl}`;
        continue;
      }
      if (cleanRaw.startsWith(cs.QUALITY)) {
        const q = cleanRaw.slice(cs.QUALITY.length).trim();
        qualityLine = `Quality: ${q.replace(/^\+?/, '').replace(/%$/, '')}`;
        continue;
      }
      if (cleanRaw.startsWith(cs.SOCKETS)) {
        const s = cleanRaw.slice(cs.SOCKETS.length).trim();
        const socketTokens = s.match(/S/gi);
        if (socketTokens && socketTokens.length > 0) {
          socketsLine = `Sockets: ${socketTokens.map(() => 'S').join(' ')}`;
        } else if (s) {
          socketsLine = `Sockets: ${s}`;
        }
        continue;
      }
      if (cleanRaw === cs.CORRUPTED) {
        corruptedLine = 'Corrupted';
        continue;
      }
      if (cleanRaw === cs.MIRRORED) {
        mirroredLine = 'Mirrored';
        continue;
      }

      // 跳过纯属性显示行（PoB 会根据底材与词缀自行计算面板，或需求提示行）
      if (
        cleanRaw.startsWith(cs.REQUIREMENTS) ||
        cleanRaw.startsWith('等級:') ||
        cleanRaw.startsWith('力量:') ||
        cleanRaw.startsWith('敏捷:') ||
        cleanRaw.startsWith('智慧:') ||
        cleanRaw.startsWith(cs.PHYSICAL_DAMAGE) ||
        cleanRaw.startsWith(cs.ELEMENTAL_DAMAGE) ||
        cleanRaw.startsWith(cs.LIGHTNING_DAMAGE) ||
        cleanRaw.startsWith(cs.COLD_DAMAGE) ||
        cleanRaw.startsWith(cs.FIRE_DAMAGE) ||
        cleanRaw.startsWith(cs.CRIT_CHANCE) ||
        cleanRaw.startsWith(cs.ATTACK_SPEED) ||
        cleanRaw.startsWith(cs.ARMOUR) ||
        cleanRaw.startsWith(cs.EVASION) ||
        cleanRaw.startsWith(cs.ENERGY_SHIELD) ||
        cleanRaw.startsWith(cs.BLOCK_CHANCE) ||
        cleanRaw.startsWith(cs.CHARM_SLOTS) ||
        cleanRaw.startsWith(cs.BASE_SPIRIT)
      ) {
        continue;
      }

      // 传奇风味文字段落一般不含有数字或模板，先尝试词缀解析
      const parsed = matchStatLine(rawLine, index);
      if (parsed) {
        parsedMods.push(parsed);
        if (parsed.tag === 'implicit' || parsed.tag === 'enchant') {
          implicitLines.push(parsed.englishText);
        } else {
          explicitLines.push(parsed.englishText);
        }
      } else {
        unparsedLines.push(rawLine);
      }
    }
  }

  if (qualityLine) outLines.push(qualityLine);
  if (socketsLine) outLines.push(socketsLine);
  if (itemLevelLine) outLines.push(itemLevelLine);
  outLines.push(`Implicits: ${implicitLines.length}`);
  outLines.push(...implicitLines);
  outLines.push(...explicitLines);
  if (corruptedLine) outLines.push(corruptedLine);
  if (mirroredLine) outLines.push(mirroredLine);

  return {
    rarity,
    itemClassEn,
    itemClassZhTw,
    nameZhTw,
    baseNameZhTw,
    baseNameEn,
    englishItemText: outLines.join('\n'),
    parsedMods,
    unparsedLines
  };
}

export const CLASS_ZH_TW: Record<string, string> = {
  Ranger: '遊俠',
  Huntress: '女獵手',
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
