import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  lookupItemIcon,
  resolveSlotsFromItemClass,
  translateNameEnToZhTw,
  translateStatEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import type {
  CraftModAffixType,
  CraftModFamily,
  CraftModRangeSpec,
  CraftModSource,
  CraftModTier,
  ItemBaseMeta,
  ItemModPoolResponse
} from '@poe2-planner/shared';

interface RawModEntry {
  id: string;
  source: CraftModSource;
  affixType: CraftModAffixType;
  affix: string;
  linesEn: string[];
  linesZhTw: string[];
  ranges: CraftModRangeSpec[];
  level: number;
  group: string;
  weightKey: string[];
  weightVal: number[];
  modTags: string[];
}

export interface ItemModPoolRegistry {
  bases: ItemBaseMeta[];
  baseByNameLower: Map<string, ItemBaseMeta>;
  jewelNamesLower: Set<string>;
  allModsCount: number;
  getPoolForBase: (baseName: string) => ItemModPoolResponse | null;
}

const SKIP_BASE_FILES = new Set([
  'fishing.lua',
  'incursionlimb.lua',
  'traptool.lua',
  'jewel.lua'
]);

function unescapeLuaString(raw: string, preserveNewlines = false): string {
  return raw
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\n/g, preserveNewlines ? '\n' : ' ')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * 在 Lua 源码片段中扫描成对花括号块，跳过字符串字面量与单行注释
 */
function findMatchingBraceEnd(src: string, openIdx: number): number {
  let depth = 0;
  let inQuote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (inQuote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }

    if (ch === '-' && src[i + 1] === '-') {
      const nl = src.indexOf('\n', i);
      if (nl === -1) return src.length - 1;
      i = nl;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function readLuaStringLiteral(src: string, startQuoteIdx: number): { value: string; endIdx: number } {
  const quote = src[startQuoteIdx];
  let out = '';
  let escaped = false;
  for (let i = startQuoteIdx + 1; i < src.length; i++) {
    const ch = src[i];
    if (escaped) {
      if (ch === 'n') out += ' ';
      else out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === quote) {
      return { value: out.trim(), endIdx: i };
    }
    out += ch;
  }
  return { value: out.trim(), endIdx: src.length - 1 };
}

function parseTopLevelStringsFromBlock(block: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let i = 0;
  let expectingKeyValue = false;

  while (i < block.length) {
    const ch = block[i];

    if (ch === '-' && block[i + 1] === '-') {
      const nl = block.indexOf('\n', i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }

    if (ch === '{') {
      depth += 1;
      expectingKeyValue = false;
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      expectingKeyValue = false;
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const lit = readLuaStringLiteral(block, i);
      if (depth === 1 && !expectingKeyValue && lit.value) {
        results.push(lit.value);
      }
      expectingKeyValue = false;
      i = lit.endIdx + 1;
      continue;
    }

    if (depth === 1) {
      if (ch === '=') {
        expectingKeyValue = true;
      } else if (ch === ',') {
        expectingKeyValue = false;
      }
    }
    i += 1;
  }

  return results;
}

function parseStringField(
  block: string,
  fieldName: string,
  preserveNewlines = false
): string | undefined {
  const re = new RegExp(`(?:^|[,{\\s])${fieldName}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm');
  const m = block.match(re);
  return m ? unescapeLuaString(m[1], preserveNewlines) : undefined;
}

function parseNumberField(block: string, fieldName: string): number | undefined {
  const re = new RegExp(`(?:^|[,{\\s])${fieldName}\\s*=\\s*(-?\\d+(?:\\.\\d+)?)`, 'm');
  const m = block.match(re);
  return m ? Number(m[1]) : undefined;
}

function parseSubTableBlock(block: string, fieldName: string): string | undefined {
  const re = new RegExp(`(?:^|[,{\\s])${fieldName}\\s*=\\s*\\{`);
  const m = block.match(re);
  if (!m || m.index === undefined) return undefined;
  const openIdx = block.indexOf('{', m.index);
  if (openIdx === -1) return undefined;
  const closeIdx = findMatchingBraceEnd(block, openIdx);
  if (closeIdx === -1) return undefined;
  return block.slice(openIdx, closeIdx + 1);
}

function parseLuaStringArray(subBlock: string | undefined): string[] {
  if (!subBlock) return [];
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(subBlock)) !== null) {
    out.push(unescapeLuaString(m[1]));
  }
  return out;
}

function parseLuaNumberArray(subBlock: string | undefined): number[] {
  if (!subBlock) return [];
  const out: number[] = [];
  const matches = subBlock.match(/-?\d+(?:\.\d+)?/g);
  if (!matches) return out;
  for (const token of matches) {
    out.push(Number(token));
  }
  return out;
}

function resolveValidSlotsForBase(
  itemType: string,
  baseName: string,
  tags: string[]
): string[] {
  const tagSet = new Set(tags);
  const lowType = itemType.toLowerCase();
  if (lowType === 'flask') {
    const lowName = baseName.toLowerCase();
    if (lowName.includes('life flask')) return ['Flask 1'];
    if (lowName.includes('mana flask')) return ['Flask 2'];
    if (lowName.includes('charm')) return ['Charm 1', 'Charm 2', 'Charm 3'];
    return ['Flask 1', 'Flask 2'];
  }
  if (tagSet.has('twohand')) {
    return ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'];
  }
  if (tagSet.has('onehand')) {
    return ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3'];
  }
  return resolveSlotsFromItemClass(itemType).slots;
}

function extractRangesAndTranslate(
  linesEn: string[],
  dictIndex: DictionaryIndex
): { ranges: CraftModRangeSpec[]; linesZhTw: string[] } {
  const ranges: CraftModRangeSpec[] = [];
  const linesZhTw: string[] = [];

  for (let lineIdx = 0; lineIdx < linesEn.length; lineIdx++) {
    const line = linesEn[lineIdx];
    const placeholders: Array<{ sentinel: string; rawRange: string; min: number; max: number }> = [];

    const masked = line.replace(
      /\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g,
      (full, aStr: string, bStr: string) => {
        const min = Number(aStr);
        const max = Number(bStr);
        const isFloat = aStr.includes('.') || bStr.includes('.');
        const idx = placeholders.length;
        const sentinelNum = 771 + idx;
        const sentinel = isFloat ? `${sentinelNum}.5` : `${sentinelNum}`;
        ranges.push({ lineIndex: lineIdx, min, max, isFloat });
        placeholders.push({
          sentinel,
          rawRange: `(${aStr}-${bStr})`,
          min,
          max
        });
        return sentinel;
      }
    );

    if (placeholders.length === 0) {
      const tr = translateStatEnToZhTw(line, dictIndex);
      linesZhTw.push(tr.text);
      continue;
    }

    const tr = translateStatEnToZhTw(masked, dictIndex);
    if (tr.translated) {
      let zhText = tr.text;
      let allRestored = true;
      for (const ph of placeholders) {
        if (zhText.includes(ph.sentinel)) {
          zhText = zhText.replace(ph.sentinel, ph.rawRange);
        } else {
          allRestored = false;
        }
      }
      if (allRestored) {
        linesZhTw.push(zhText);
        continue;
      }
    }

    // 回退：把范围替换成 max 尝试再翻译一次
    const withMax = line.replace(
      /\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g,
      (_, _a: string, bStr: string) => bStr
    );
    const maxTr = translateStatEnToZhTw(withMax, dictIndex);
    linesZhTw.push(maxTr.translated ? maxTr.text : line);
  }

  return { ranges, linesZhTw };
}

function detectSpellElementRestriction(
  tags: string[]
): ItemBaseMeta['spellElementRestriction'] | undefined {
  const allElems = ['fire', 'cold', 'lightning', 'chaos', 'physical'] as const;
  const tagSet = new Set(tags);
  const allowed = allElems.filter((el) => !tagSet.has(`no_${el}_spell_mods`));
  if (allowed.length === 1 && tags.some((t) => t.startsWith('no_') && t.endsWith('_spell_mods'))) {
    return allowed[0];
  }
  return undefined;
}

function parsePrefixSuffixLimitsAndTranslateImplicit(
  implicit: string,
  dictIndex: DictionaryIndex
): {
  implicitZhTw: string;
  maxPrefixes?: number;
  maxSuffixes?: number;
  grantedSkillName?: string;
} {
  const lines = implicit
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let maxPrefixes: number | undefined;
  let maxSuffixes: number | undefined;
  let grantedSkillName: string | undefined;
  const translatedLines: string[] = [];
  const variantSkillNamesZh: string[] = [];
  const variantSeen = new Set<string>();

  for (const rawLine of lines) {
    const varMatch = rawLine.match(/^\{variant:\d+\}(.*)$/);
    if (varMatch) {
      const inner = varMatch[1].trim();
      const skillMatch = inner.match(/^Grants Skill:\s*(?:Level\s*(?:\([^)]+\)|\d+)\s*)?(.+)$/i);
      if (skillMatch) {
        const skillEn = skillMatch[1].trim();
        const skillZh = translateNameEnToZhTw(skillEn, dictIndex) || skillEn;
        if (!variantSeen.has(skillZh)) {
          variantSeen.add(skillZh);
          variantSkillNamesZh.push(skillZh);
        }
      }
      continue;
    }

    const pMatch = rawLine.match(/([+-]\d+)\s+Prefix Modifiers?\s+allowed/i);
    if (pMatch) {
      const dp = Number(pMatch[1]);
      maxPrefixes = Math.max(0, 3 + dp);
      translatedLines.push(`${dp > 0 ? `+${dp}` : dp} 前綴詞綴上限`);
      continue;
    }

    const sMatch = rawLine.match(/([+-]\d+)\s+Suffix Modifiers?\s+allowed/i);
    if (sMatch) {
      const ds = Number(sMatch[1]);
      maxSuffixes = Math.max(0, 3 + ds);
      translatedLines.push(`${ds > 0 ? `+${ds}` : ds} 後綴詞綴上限`);
      continue;
    }

    const skillMatch = rawLine.match(/^Grants Skill:\s*(?:Level\s*(?:\([^)]+\)|\d+)\s*)?(.+)$/i);
    if (skillMatch && !grantedSkillName) {
      grantedSkillName = skillMatch[1].trim();
    }

    const tr = extractRangesAndTranslate([rawLine], dictIndex).linesZhTw[0];
    translatedLines.push(tr || rawLine);
  }

  if (variantSkillNamesZh.length > 0) {
    const preview = variantSkillNamesZh.slice(0, 4).join(' / ');
    translatedLines.push(
      `隨機賦予技能（共 ${variantSkillNamesZh.length} 種可選：${preview}${
        variantSkillNamesZh.length > 4 ? ' 等' : ''
      }）`
    );
  }

  return {
    implicitZhTw: translatedLines.join('\n'),
    ...(maxPrefixes !== undefined ? { maxPrefixes } : {}),
    ...(maxSuffixes !== undefined ? { maxSuffixes } : {}),
    ...(grantedSkillName ? { grantedSkillName } : {})
  };
}

function parseItemBasesFromFile(
  raw: string,
  dictIndex: DictionaryIndex
): ItemBaseMeta[] {
  const results: ItemBaseMeta[] = [];
  const headerRe = /itemBases\["((?:[^"\\]|\\.)+)"\]\s*=\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = headerRe.exec(raw)) !== null) {
    const rawKey = unescapeLuaString(match[1]);
    const openIdx = raw.indexOf('{', match.index);
    const closeIdx = findMatchingBraceEnd(raw, openIdx);
    if (openIdx === -1 || closeIdx === -1) continue;

    const block = raw.slice(openIdx, closeIdx + 1);
    headerRe.lastIndex = closeIdx + 1;
    // PoB2 0.26.0 将 itemBases 表键改为 Metadata/Items/...，显示基底名存放在字段 name 中
    const name = parseStringField(block, 'name') ?? rawKey;

    if (/(?:^|[,{\s])hidden\s*=\s*true\b/m.test(block)) {
      continue;
    }

    const type = parseStringField(block, 'type') ?? '';
    if (!type) continue;
    const subType = parseStringField(block, 'subType');
    const socketLimit = parseNumberField(block, 'socketLimit') ?? 0;

    const tagsBlock = parseSubTableBlock(block, 'tags');
    const tags: string[] = [];
    if (tagsBlock) {
      const tagRe = /([a-zA-Z0-9_]+)\s*=\s*true\b/g;
      let tm: RegExpExecArray | null;
      while ((tm = tagRe.exec(tagsBlock)) !== null) {
        tags.push(tm[1]);
      }
    }

    const implicit = parseStringField(block, 'implicit', true);
    let implicitZhTw: string | undefined;
    let maxPrefixes: number | undefined;
    let maxSuffixes: number | undefined;
    let grantedSkillName: string | undefined;
    if (implicit) {
      const impRes = parsePrefixSuffixLimitsAndTranslateImplicit(implicit, dictIndex);
      implicitZhTw = impRes.implicitZhTw;
      maxPrefixes = impRes.maxPrefixes;
      maxSuffixes = impRes.maxSuffixes;
      grantedSkillName = impRes.grantedSkillName;
    }

    const reqBlock = parseSubTableBlock(block, 'req');
    const req = reqBlock
      ? {
          level: parseNumberField(reqBlock, 'level'),
          str: parseNumberField(reqBlock, 'str'),
          dex: parseNumberField(reqBlock, 'dex'),
          int: parseNumberField(reqBlock, 'int')
        }
      : undefined;

    const armourBlock = parseSubTableBlock(block, 'armour');
    const armourSummary = armourBlock
      ? {
          armour: parseNumberField(armourBlock, 'Armour'),
          evasion: parseNumberField(armourBlock, 'Evasion'),
          energyShield: parseNumberField(armourBlock, 'EnergyShield'),
          ward: parseNumberField(armourBlock, 'Ward'),
          blockChance: parseNumberField(armourBlock, 'BlockChance')
        }
      : undefined;

    const weaponBlock = parseSubTableBlock(block, 'weapon');
    const weaponSummary = weaponBlock
      ? {
          physicalMin: parseNumberField(weaponBlock, 'PhysicalMin'),
          physicalMax: parseNumberField(weaponBlock, 'PhysicalMax'),
          critChance: parseNumberField(weaponBlock, 'CritChanceBase'),
          attackRate: parseNumberField(weaponBlock, 'AttackRateBase')
        }
      : undefined;

    const hasArmourStats = Boolean(
      armourSummary &&
        (armourSummary.armour ||
          armourSummary.evasion ||
          armourSummary.energyShield ||
          armourSummary.ward ||
          armourSummary.blockChance)
    );
    const hasWeaponStats = Boolean(
      weaponSummary &&
        (weaponSummary.physicalMin || weaponSummary.physicalMax || weaponSummary.attackRate)
    );

    // 跳过活动荣誉专属（demigods）以及无属性无隐性的空占位基底（如占位 "Ring"），保留所有可见 Jewel
    if (tags.includes('demigods')) continue;
    if (type !== 'Jewel' && !implicit && !hasArmourStats && !hasWeaponStats && !(req && req.level)) {
      continue;
    }

    const validSlots = resolveValidSlotsForBase(type, name, tags);
    const nameZhTw = translateNameEnToZhTw(name, dictIndex)
      .replace(/\(Purity of Cold\)|（Purity of Cold）/gi, '（冰霜淨化）')
      .replace(/\(Purity of Lighting\)|（Purity of Lighting）/gi, '（閃電淨化）');
    const spellElementRestriction = detectSpellElementRestriction(tags);
    const isRuneforged =
      Boolean(armourSummary?.ward && armourSummary.ward > 0) ||
      /^Runeforged\s+/i.test(name);

    results.push({
      name,
      nameZhTw,
      type,
      ...(subType ? { subType } : {}),
      socketLimit,
      tags,
      ...(spellElementRestriction ? { spellElementRestriction } : {}),
      ...(isRuneforged ? { isRuneforged: true } : {}),
      ...(maxPrefixes !== undefined ? { maxPrefixes } : {}),
      ...(maxSuffixes !== undefined ? { maxSuffixes } : {}),
      ...(implicit ? { implicit } : {}),
      ...(implicitZhTw ? { implicitZhTw } : {}),
      ...(grantedSkillName ? { grantedSkillName } : {}),
      ...(req && (req.level || req.str || req.dex || req.int) ? { req } : {}),
      ...(hasArmourStats && armourSummary ? { armourSummary } : {}),
      ...(hasWeaponStats && weaponSummary ? { weaponSummary } : {}),
      icon: lookupItemIcon(name, name, 'RARE', dictIndex, type),
      validSlots
    });
  }

  return results;
}

function parseModTableFile(
  raw: string,
  source: CraftModSource,
  dictIndex: DictionaryIndex
): RawModEntry[] {
  const entries: RawModEntry[] = [];
  const returnIdx = raw.indexOf('return');
  if (returnIdx === -1) return entries;
  const rootOpen = raw.indexOf('{', returnIdx);
  if (rootOpen === -1) return entries;

  const entryRe = /\["((?:[^"\\]|\\.)+)"\]\s*=\s*\{/g;
  entryRe.lastIndex = rootOpen + 1;
  let match: RegExpExecArray | null;

  while ((match = entryRe.exec(raw)) !== null) {
    const id = unescapeLuaString(match[1]);
    const openIdx = raw.indexOf('{', match.index);
    const closeIdx = findMatchingBraceEnd(raw, openIdx);
    if (openIdx === -1 || closeIdx === -1) continue;
    entryRe.lastIndex = closeIdx + 1;

    const block = raw.slice(openIdx, closeIdx + 1);
    const rawType = parseStringField(block, 'type') ?? '';
    let affixType: CraftModAffixType | null = null;
    if (source === 'corrupted') {
      if (rawType !== 'Corrupted') continue;
      affixType = 'Corrupted';
    } else {
      if (rawType === 'Prefix' || rawType === 'Suffix') {
        affixType = rawType;
      } else {
        continue;
      }
    }

    const linesEn = parseTopLevelStringsFromBlock(block);
    if (linesEn.length === 0) continue;

    const weightKey = parseLuaStringArray(parseSubTableBlock(block, 'weightKey'));
    const weightVal = parseLuaNumberArray(parseSubTableBlock(block, 'weightVal'));
    if (weightKey.length === 0 || weightVal.length === 0) continue;

    // 过滤没有任何正权重的条目
    if (!weightVal.some((v) => v > 0)) continue;

    const affix = parseStringField(block, 'affix') ?? '';
    const level = parseNumberField(block, 'level') ?? 1;
    const group = parseStringField(block, 'group') ?? id;
    const modTags = parseLuaStringArray(parseSubTableBlock(block, 'modTags'));

    const { ranges, linesZhTw } = extractRangesAndTranslate(linesEn, dictIndex);

    entries.push({
      id,
      source,
      affixType,
      affix,
      linesEn,
      linesZhTw,
      ranges,
      level,
      group,
      weightKey,
      weightVal,
      modTags
    });
  }

  return entries;
}

/**
 * 严格按 PoB2 ItemClass:GetModSpawnWeight 语义计算词条对指定基底标签的生成权重：
 * 顺序遍历 weightKey，遇到第一个命中 baseTagSet 的 key，立即返回其对应 weightVal[i]。
 */
export function getModSpawnWeight(mod: RawModEntry, baseTagSet: ReadonlySet<string>): number {
  const len = Math.min(mod.weightKey.length, mod.weightVal.length);
  for (let i = 0; i < len; i++) {
    if (baseTagSet.has(mod.weightKey[i])) {
      return mod.weightVal[i];
    }
  }
  return 0;
}

function normalizeTemplateSignature(linesEn: string[]): string {
  return linesEn
    .join(' / ')
    .replace(/\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g, '#')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .toLowerCase()
    .trim();
}

function formatOverallDisplayLine(
  tiers: CraftModTier[],
  lang: 'zhTw' | 'en'
): string {
  const best = tiers[0];
  if (!best) return '';
  const sourceLines = lang === 'zhTw' ? best.linesZhTw : best.linesEn;
  const joined = sourceLines.join(' · ');
  if (tiers.length <= 1 || best.ranges.length === 0) {
    return joined;
  }

  // 把 T1 展示文本中各数值范围扩展为所有 Tier 的合集区间 (minOfAll~maxOfAll)
  let rangeIdx = 0;
  return joined.replace(
    /\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g,
    (full) => {
      const idx = rangeIdx++;
      let low = Number.POSITIVE_INFINITY;
      let high = Number.NEGATIVE_INFINITY;
      for (const t of tiers) {
        const r = t.ranges[idx];
        if (!r) continue;
        if (r.min < low) low = r.min;
        if (r.max > high) high = r.max;
      }
      if (!Number.isFinite(low) || !Number.isFinite(high)) return full;
      return `(${low}~${high})`;
    }
  );
}

export async function loadItemModPool(
  repoRoot: string,
  dictIndex: DictionaryIndex
): Promise<ItemModPoolRegistry> {
  const dataDir = join(repoRoot, 'vendor', 'PathOfBuilding-PoE2', 'src', 'Data');
  const basesDir = join(dataDir, 'Bases');

  const files = (await readdir(basesDir)).filter((f) => f.endsWith('.lua'));
  const bases: ItemBaseMeta[] = [];
  const baseByIdLower = new Map<string, ItemBaseMeta>();
  const baseByNameLower = new Map<string, ItemBaseMeta>();
  const jewelNamesLower = new Set<string>();
  const rawCollected: ItemBaseMeta[] = [];

  for (const file of files) {
    if (file === 'jewel.lua') {
      const jewelRaw = await readFile(join(basesDir, file), 'utf8');
      for (const jBase of parseItemBasesFromFile(jewelRaw, dictIndex)) {
        jewelNamesLower.add(jBase.name.toLowerCase());
        jewelNamesLower.add(jBase.nameZhTw.toLowerCase());
      }
      continue;
    }
    if (SKIP_BASE_FILES.has(file)) continue;

    const raw = await readFile(join(basesDir, file), 'utf8');
    for (const base of parseItemBasesFromFile(raw, dictIndex)) {
      if (base.validSlots.length === 0) continue;
      rawCollected.push(base);
    }
  }

  // 为同名但不同隐性/标签的基底（如 Two-Stone Ring、Shrine Sceptre）生成唯一 id
  const nameTotals = new Map<string, number>();
  for (const b of rawCollected) {
    nameTotals.set(b.name, (nameTotals.get(b.name) ?? 0) + 1);
  }
  const nameCursor = new Map<string, number>();
  for (const b of rawCollected) {
    const total = nameTotals.get(b.name) ?? 1;
    const idx = (nameCursor.get(b.name) ?? 0) + 1;
    nameCursor.set(b.name, idx);
    const id = total > 1 ? `${b.name}#${idx}` : b.name;
    const finalized: ItemBaseMeta = { ...b, id };
    bases.push(finalized);
    baseByIdLower.set(id.toLowerCase(), finalized);
    if (!baseByNameLower.has(b.name.toLowerCase())) {
      baseByNameLower.set(b.name.toLowerCase(), finalized);
    }
    if (b.nameZhTw && !baseByNameLower.has(b.nameZhTw.toLowerCase())) {
      baseByNameLower.set(b.nameZhTw.toLowerCase(), finalized);
    }
  }

  const [itemRaw, veiledRaw, corruptedRaw] = await Promise.all([
    readFile(join(dataDir, 'ModItem.lua'), 'utf8'),
    readFile(join(dataDir, 'ModVeiled.lua'), 'utf8'),
    readFile(join(dataDir, 'ModCorrupted.lua'), 'utf8')
  ]);

  const allMods: RawModEntry[] = [
    ...parseModTableFile(itemRaw, 'explicit', dictIndex),
    ...parseModTableFile(veiledRaw, 'desecrated', dictIndex),
    ...parseModTableFile(corruptedRaw, 'corrupted', dictIndex)
  ];

  const poolCache = new Map<string, ItemModPoolResponse>();

  const getPoolForBase = (baseNameOrId: string): ItemModPoolResponse | null => {
    const q = baseNameOrId.trim().toLowerCase();
    const base = baseByIdLower.get(q) ?? baseByNameLower.get(q);
    if (!base) return null;

    const cacheKey = base.id ?? base.name;
    const cached = poolCache.get(cacheKey);
    if (cached) return cached;

    const tagSet = new Set(base.tags);
    const grouped = new Map<
      string,
      {
        source: CraftModSource;
        affixType: CraftModAffixType;
        group: string;
        modTags: Set<string>;
        rawEntries: RawModEntry[];
      }
    >();

    for (const mod of allMods) {
      if (getModSpawnWeight(mod, tagSet) <= 0) continue;
      const sig = normalizeTemplateSignature(mod.linesEn);
      const familyKey = `${mod.source}::${mod.affixType}::${mod.group}::${sig}`;
      let bucket = grouped.get(familyKey);
      if (!bucket) {
        bucket = {
          source: mod.source,
          affixType: mod.affixType,
          group: mod.group,
          modTags: new Set(mod.modTags),
          rawEntries: []
        };
        grouped.set(familyKey, bucket);
      } else {
        for (const t of mod.modTags) bucket.modTags.add(t);
      }
      bucket.rawEntries.push(mod);
    }

    const families: CraftModFamily[] = [];
    for (const [familyId, bucket] of grouped.entries()) {
      const sorted = [...bucket.rawEntries].sort((a, b) => {
        const aScore = a.ranges.reduce((s, r) => s + Math.abs(r.max), 0);
        const bScore = b.ranges.reduce((s, r) => s + Math.abs(r.max), 0);
        if (bScore !== aScore) return bScore - aScore;
        return b.level - a.level;
      });

      const tiers: CraftModTier[] = sorted.map((m, idx) => ({
        id: m.id,
        tierLabel: `T${idx + 1}`,
        affix: m.affix,
        affixType: m.affixType,
        source: m.source,
        level: m.level,
        group: m.group,
        linesEn: m.linesEn,
        linesZhTw: m.linesZhTw,
        ranges: m.ranges
      }));

      families.push({
        familyId,
        source: bucket.source,
        affixType: bucket.affixType,
        group: bucket.group,
        modTags: Array.from(bucket.modTags),
        displayZhTw: formatOverallDisplayLine(tiers, 'zhTw'),
        displayEn: formatOverallDisplayLine(tiers, 'en'),
        maxLevel: Math.max(...tiers.map((t) => t.level)),
        tiers
      });
    }

    families.sort((a, b) => {
      const srcOrder = { explicit: 0, desecrated: 1, corrupted: 2 };
      if (srcOrder[a.source] !== srcOrder[b.source]) {
        return srcOrder[a.source] - srcOrder[b.source];
      }
      const affOrder = { Prefix: 0, Suffix: 1, Corrupted: 2 };
      if (affOrder[a.affixType] !== affOrder[b.affixType]) {
        return affOrder[a.affixType] - affOrder[b.affixType];
      }
      return b.maxLevel - a.maxLevel || a.displayEn.localeCompare(b.displayEn);
    });

    const response: ItemModPoolResponse = {
      ok: true,
      base,
      families
    };
    poolCache.set(cacheKey, response);
    return response;
  };

  return {
    bases,
    baseByNameLower,
    jewelNamesLower,
    allModsCount: allMods.length,
    getPoolForBase
  };
}
