import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  decodePobCode as forgeDecodePobCode,
  deriveBuildFilename,
  emitBuildFile,
  mapPobToBuild,
  parsePobXml,
  type AscendancyLookup,
  type BuildFile,
  type MapWarning,
  type PassiveLookup
} from '@poe2-build-forge/core';
import { validate, type ValidationResult } from '@poe2-build-forge/schema';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');
const FORGE_DATA_DIR = join(
  REPO_ROOT,
  'vendor',
  'poe2-build-forge',
  'packages',
  'core',
  'data',
  'pruned'
);
const POB_TREE_JSON_PATH = join(REPO_ROOT, 'data', 'assets', 'tree-1_0.json');
const POB_GEMS_LUA_PATH = join(
  REPO_ROOT,
  'vendor',
  'PathOfBuilding-PoE2',
  'src',
  'Data',
  'Gems.lua'
);

export interface BuildConversionResult {
  build: BuildFile;
  content: string;
  filename: string;
  validation: ValidationResult;
  warnings: MapWarning[];
}

export interface BuildImportGemMeta {
  name: string;
  gameId: string;
  altGameId?: string;
  variantId?: string;
  grantedEffectId?: string;
  isSupport: boolean;
}

export interface BuildImportUniqueMeta {
  name: string;
  nameZhTw?: string;
  baseName?: string;
  rawTemplate: string;
}

export interface BuildToPobOptions {
  gemsByGameId?: Map<string, BuildImportGemMeta>;
  uniquesByName?: Map<string, BuildImportUniqueMeta>;
}

export interface BuildToPobResult {
  xml: string;
  buildName: string;
  className: string;
  ascendClassName: string;
  level: number;
  passiveCount: number;
  skillGroupCount: number;
  itemCount: number;
  warnings: string[];
}

export interface ResolvedImportInput {
  xml: string;
  sourceFormat: 'build' | 'xml' | 'pob_code' | 'url';
  buildName?: string;
  warnings?: string[];
}

interface TreeClassLookupEntry {
  classId: number;
  integerId: number;
  ascendancies: Map<
    string,
    { ascendClassId: number; canonicalName: string; internalId?: string }
  >;
}

const JEWEL_DISTANCE_MULTIPLIER = 0.84;
const FROM_NOTHING_OUTER_SQ = (1000 * JEWEL_DISTANCE_MULTIPLIER) ** 2;

const METAMORPHOSIS_RINGS: Array<{ label: string; innerSq: number; outerSq: number }> = [
  { label: 'Very Small Ring', inner: 650, outer: 950 },
  { label: 'Small Ring', inner: 800, outer: 1100 },
  { label: 'Medium-Small Ring', inner: 950, outer: 1250 },
  { label: 'Medium Ring', inner: 1100, outer: 1400 },
  { label: 'Medium-Large Ring', inner: 1250, outer: 1550 },
  { label: 'Large Ring', inner: 1400, outer: 1700 },
  { label: 'Very Large Ring', inner: 1650, outer: 1950 },
  { label: 'Massive Ring', inner: 1800, outer: 2100 }
].map((r) => ({
  label: r.label,
  innerSq: (r.inner * JEWEL_DISTANCE_MULTIPLIER) ** 2,
  outerSq: (r.outer * JEWEL_DISTANCE_MULTIPLIER) ** 2
}));

interface InferredRadiusJewel {
  kind: 'from_nothing' | 'controlled_metamorphosis';
  socketNodeId: number;
  keystoneName?: string;
  ringLabel?: string;
  seedNodeIds: number[];
  coveredNodeIds: Set<number>;
}

let cachedLookups: {
  passives: PassiveLookup;
  ascendancies: AscendancyLookup;
  reversePassives: Map<string, number>;
  reversePassivesLower: Map<string, number>;
  treeNodeIds: Set<number>;
  treeAdj: Map<number, number[]>;
  treeNodeAscendancy: Map<number, string>;
  jewelSocketNodeIds: Set<number>;
  nodeCoords: Map<number, { x: number; y: number }>;
  keystones: Array<{ id: number; name: string; x: number; y: number }>;
  allClassStartRegions: Array<{
    startNodeId: number;
    splitPersonalityClass: string;
    classesStart: string[];
  }>;
  classStartNodes: Map<string, number>;
  ascStartNodes: Map<string, number>;
  treeClassesByName: Map<string, TreeClassLookupEntry>;
  treeAscendancyOwner: Map<string, { className: string; ascendClassName: string }>;
} | null = null;

let cachedLuaGems: Map<string, BuildImportGemMeta> | null = null;

function normalizeGemGameId(id: string): string {
  return id.trim().replace('/Gem/', '/Gems/').toLowerCase();
}

function getLookups() {
  if (!cachedLookups) {
    const passives = JSON.parse(
      readFileSync(join(FORGE_DATA_DIR, 'passives_default.json'), 'utf8')
    ) as PassiveLookup;
    const ascendancies = JSON.parse(
      readFileSync(join(FORGE_DATA_DIR, 'ascendancies.json'), 'utf8')
    ) as AscendancyLookup;

    const reversePassives = new Map<string, number>();
    const reversePassivesLower = new Map<string, number>();
    for (const [pobIdStr, rawEntry] of Object.entries(passives)) {
      const entry = rawEntry as { id?: string } | undefined;
      const pobId = Number(pobIdStr);
      if (!Number.isFinite(pobId) || !entry?.id) continue;
      reversePassives.set(entry.id, pobId);
      reversePassivesLower.set(entry.id.toLowerCase(), pobId);
    }

    const rawTree = JSON.parse(readFileSync(POB_TREE_JSON_PATH, 'utf8')) as {
      constants?: {
        orbitRadii?: number[];
        orbitAnglesByOrbit?: number[][];
      };
      groups?: Array<{ x: number; y: number; isProxy?: boolean } | null> | Record<string, { x: number; y: number; isProxy?: boolean }>;
      classes: Array<{
        name: string;
        integerId?: number;
        ascendancies?: Array<{ id?: string; internalId?: string; name: string }>;
      }>;
      nodes?: Record<
        string,
        {
          name?: string;
          stringId?: string;
          ascendancyName?: string;
          isAscendancyStart?: boolean;
          isJewelSocket?: boolean;
          isKeystone?: boolean;
          isBlighted?: boolean;
          isProxy?: boolean;
          isOnlyImage?: boolean;
          group?: number;
          orbit?: number;
          orbitIndex?: number;
          classesStart?: string[];
          connections?: Array<{ id: number }>;
        }
      >;
    };

    const treeClassesByName = new Map<string, TreeClassLookupEntry>();
    const treeAscendancyOwner = new Map<
      string,
      { className: string; ascendClassName: string }
    >();

    for (let idx = 0; idx < rawTree.classes.length; idx++) {
      const cls = rawTree.classes[idx];
      const intId = typeof cls.integerId === 'number' ? cls.integerId : idx;
      const ascMap = new Map<
        string,
        { ascendClassId: number; canonicalName: string; internalId?: string }
      >();
      for (let ai = 0; ai < (cls.ascendancies?.length ?? 0); ai++) {
        const asc = cls.ascendancies![ai];
        const info = {
          ascendClassId: ai + 1,
          canonicalName: asc.name,
          internalId: asc.internalId
        };
        ascMap.set(asc.name.toLowerCase(), info);
        if (asc.id) ascMap.set(asc.id.toLowerCase(), info);
        if (asc.internalId) ascMap.set(asc.internalId.toLowerCase(), info);
        treeAscendancyOwner.set(asc.name.toLowerCase(), {
          className: cls.name,
          ascendClassName: asc.name
        });
      }
      treeClassesByName.set(cls.name.toLowerCase(), {
        classId: intId,
        integerId: intId,
        ascendancies: ascMap
      });
    }

    const treeNodeIds = new Set<number>();
    const treeAdjMap = new Map<number, Set<number>>();
    const treeNodeAscendancy = new Map<number, string>();
    const jewelSocketNodeIds = new Set<number>();
    const nodeCoords = new Map<number, { x: number; y: number }>();
    const keystones: Array<{ id: number; name: string; x: number; y: number }> = [];
    const orbitRadii = rawTree.constants?.orbitRadii ?? [];
    const orbitAnglesByOrbit = rawTree.constants?.orbitAnglesByOrbit ?? [];
    const isGroupsArray = Array.isArray(rawTree.groups);
    const allClassStartRegions: Array<{
      startNodeId: number;
      splitPersonalityClass: string;
      classesStart: string[];
    }> = [];
    const classStartNodes = new Map<string, number>();
    const ascStartNodes = new Map<string, number>();
    const SPLIT_PERSONALITY_PRIORITY = [
      'Warrior',
      'Ranger',
      'Sorceress',
      'Mercenary',
      'Templar',
      'Shadow'
    ];

    const addEdge = (a: number, b: number) => {
      if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return;
      let setA = treeAdjMap.get(a);
      if (!setA) {
        setA = new Set<number>();
        treeAdjMap.set(a, setA);
      }
      setA.add(b);
      let setB = treeAdjMap.get(b);
      if (!setB) {
        setB = new Set<number>();
        treeAdjMap.set(b, setB);
      }
      setB.add(a);
    };

    for (const [idStr, node] of Object.entries(rawTree.nodes ?? {})) {
      const id = Number(idStr);
      if (!Number.isFinite(id) || !node || typeof node !== 'object') continue;
      treeNodeIds.add(id);
      const grp =
        node.group !== undefined
          ? isGroupsArray
            ? (rawTree.groups as Array<{ x: number; y: number; isProxy?: boolean } | null>)[node.group - 1]
            : (rawTree.groups as Record<string, { x: number; y: number; isProxy?: boolean }> | undefined)?.[
                String(node.group)
              ]
          : undefined;
      if (grp && !node.isBlighted && !node.isProxy && !grp.isProxy && !node.isOnlyImage) {
        const orbit = node.orbit ?? 0;
        const orbitIdx = node.orbitIndex ?? 0;
        const radius = orbitRadii[orbit] ?? 0;
        const angle = orbitAnglesByOrbit[orbit]?.[orbitIdx] ?? 0;
        const x = grp.x + radius * Math.sin(angle);
        const y = grp.y - radius * Math.cos(angle);
        nodeCoords.set(id, { x, y });
        if (node.isKeystone && node.name) {
          keystones.push({ id, name: node.name, x, y });
        }
      }
      if (node.stringId) {
        if (!reversePassives.has(node.stringId)) reversePassives.set(node.stringId, id);
        if (!reversePassivesLower.has(node.stringId.toLowerCase())) {
          reversePassivesLower.set(node.stringId.toLowerCase(), id);
        }
      }
      if (node.isJewelSocket) {
        jewelSocketNodeIds.add(id);
      }
      if (node.ascendancyName) {
        treeNodeAscendancy.set(id, node.ascendancyName);
        if (node.isAscendancyStart) {
          ascStartNodes.set(node.ascendancyName.toLowerCase(), id);
        }
      }
      if (Array.isArray(node.classesStart) && node.classesStart.length > 0) {
        for (const clsName of node.classesStart) {
          classStartNodes.set(clsName, id);
        }
        const splitPersonalityClass =
          SPLIT_PERSONALITY_PRIORITY.find((name) => node.classesStart!.includes(name)) ??
          node.classesStart[0];
        allClassStartRegions.push({
          startNodeId: id,
          splitPersonalityClass,
          classesStart: node.classesStart
        });
      }
      for (const conn of node.connections ?? []) {
        if (typeof conn?.id === 'number') {
          addEdge(id, conn.id);
        }
      }
    }

    const treeAdj = new Map<number, number[]>();
    for (const [id, set] of treeAdjMap.entries()) {
      treeAdj.set(id, [...set]);
    }

    cachedLookups = {
      passives,
      ascendancies,
      reversePassives,
      reversePassivesLower,
      treeNodeIds,
      treeAdj,
      treeNodeAscendancy,
      jewelSocketNodeIds,
      nodeCoords,
      keystones,
      allClassStartRegions,
      classStartNodes,
      ascStartNodes,
      treeClassesByName,
      treeAscendancyOwner
    };
  }
  return cachedLookups;
}

/**
 * 本地兜底解析 PoB2 `Data/Gems.lua`，确保无需运行中 Worker 也能独立反解 `.build` 宝石 ID
 */
function getFallbackGemsByGameId(): Map<string, BuildImportGemMeta> {
  if (cachedLuaGems) return cachedLuaGems;
  const map = new Map<string, BuildImportGemMeta>();
  try {
    const src = readFileSync(POB_GEMS_LUA_PATH, 'utf8');
    const entryRe =
      /\["(Metadata\/Items\/Gems?\/[^"]+)"\]\s*=\s*\{([\s\S]*?)\n\t\},/g;
    let match: RegExpExecArray | null;
    while ((match = entryRe.exec(src)) !== null) {
      const pobGemId = match[1];
      const block = match[2];
      const nameMatch = /\bname\s*=\s*"([^"]+)"/.exec(block);
      if (!nameMatch) continue;
      const innerGameIdMatch = /\bgameId\s*=\s*"([^"]+)"/.exec(block);
      const variantMatch = /\bvariantId\s*=\s*"([^"]+)"/.exec(block);
      const grantedMatch = /\bgrantedEffectId\s*=\s*"([^"]+)"/.exec(block);
      const isSupport =
        /\bgemType\s*=\s*"Support"/.test(block) ||
        /\bsupport\s*=\s*true\b/.test(block) ||
        pobGemId.includes('Support') ||
        (innerGameIdMatch?.[1] ?? '').includes('/SupportGem');
      const meta: BuildImportGemMeta = {
        name: nameMatch[1],
        gameId: pobGemId,
        altGameId: innerGameIdMatch?.[1],
        variantId: variantMatch?.[1],
        grantedEffectId: grantedMatch?.[1],
        isSupport
      };
      for (const idStr of [pobGemId, innerGameIdMatch?.[1]]) {
        if (!idStr) continue;
        map.set(idStr.toLowerCase(), meta);
        map.set(normalizeGemGameId(idStr), meta);
      }
    }
  } catch {
    // ignore missing lua fallback
  }
  cachedLuaGems = map;
  return map;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 剥离 `.build` 注解里的嵌套 `<gold>{...}` / `<m>{...}` 富文本标签
 */
function stripPoeMarkupTags(raw: string): string {
  let out = raw.replace(/\r\n/g, '\n');
  const tagStartRe = /<[a-zA-Z0-9_(),\s]+>\{/;
  let safety = 0;
  while (safety++ < 64) {
    const m = tagStartRe.exec(out);
    if (!m) break;
    const startIdx = m.index;
    let depth = 0;
    let endIdx = -1;
    for (let i = startIdx + m[0].length - 1; i < out.length; i++) {
      if (out[i] === '{') depth++;
      else if (out[i] === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx === -1) {
      out = out.slice(0, startIdx);
      break;
    }
    out = out.slice(0, startIdx) + out.slice(endIdx + 1);
  }
  return out.replace(/\n{2,}/g, '\n').trim();
}

const KNOWN_TWO_HAND_BASES = [
  'staff',
  'quarterstaff',
  'bow',
  'crossbow',
  'two hand',
  'greatsword',
  'greatclub',
  'maul'
];

function isTwoHandedBaseHint(text?: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return KNOWN_TWO_HAND_BASES.some((kw) => lower.includes(kw));
}

function resolvePobSlotFromBuildItem(
  inventoryId: string,
  slotX: number,
  rawTextHint: string,
  weapon1IsTwoHand: boolean
): string | null {
  switch (inventoryId) {
    case 'Helm1':
      return 'Helmet';
    case 'BodyArmour1':
      return 'Body Armour';
    case 'Gloves1':
      return 'Gloves';
    case 'Boots1':
      return 'Boots';
    case 'Amulet1':
      return 'Amulet';
    case 'Belt1':
      return 'Belt';
    case 'Ring1':
      return 'Ring 1';
    case 'Ring2':
      return 'Ring 2';
    case 'Ring3':
      return 'Ring 3';
    case 'Flask1':
      return slotX === 1 ? 'Flask 2' : 'Flask 1';
    case 'Charm1':
      if (slotX === 1) return 'Charm 2';
      if (slotX === 2) return 'Charm 3';
      return 'Charm 1';
    case 'Weapon1':
      return 'Weapon 1';
    case 'Weapon2':
      if (weapon1IsTwoHand || isTwoHandedBaseHint(rawTextHint)) {
        return 'Weapon 1 Swap';
      }
      return 'Weapon 2';
    default:
      return null;
  }
}

function buildPobRawItemFromHintText(additionalText: string): string | null {
  const cleaned = stripPoeMarkupTags(additionalText);
  if (!cleaned) return null;

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  // 格式 1：由本工具导出（例如 `RARE: Opulent Gloves ("Sol Paw")`）
  const exportedMatch = /^(RARE|MAGIC|NORMAL|UNIQUE):\s*(.+)$/i.exec(lines[0]);
  if (exportedMatch) {
    const rarity = exportedMatch[1].toUpperCase();
    const rest = exportedMatch[2].trim();
    const namedMatch = /^(.+?)\s*\("(.+)"\)$/.exec(rest);
    if (rarity === 'RARE' && namedMatch) {
      return `Rarity: RARE\n${namedMatch[2]}\n${namedMatch[1]}`;
    }
    return `Rarity: ${rarity}\n${rest}`;
  }

  // 格式 2：Mobalytics / Maxroll / 游戏内提示（首行底材名，后续带编号词缀 `1. ...`）
  const baseLine = lines[0].replace(/^\d+\.\s*/, '').trim();
  if (!baseLine) return null;

  const modLines: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    const mLine = lines[i].replace(/^\d+\.\s*/, '').trim();
    if (!mLine) continue;
    // 跳过明显的纯注释文本，避免干扰 PoB2 ItemParser
    if (/^(prefix|suffix|prefixes|suffixes|note|tip):/i.test(mLine)) continue;
    modLines.push(mLine);
  }

  const rarity = modLines.length > 2 ? 'RARE' : modLines.length > 0 ? 'MAGIC' : 'NORMAL';
  if (rarity === 'RARE') {
    return [`Rarity: RARE`, `Imported Rare`, baseLine, ...modLines].join('\n');
  }
  return [`Rarity: ${rarity}`, baseLine, ...modLines].join('\n');
}

const CLASS_ZH_TO_EN: Record<string, string> = {
  女巫: 'Witch',
  魔巫: 'Sorceress',
  遊俠: 'Ranger',
  游侠: 'Ranger',
  女獵手: 'Huntress',
  女猎手: 'Huntress',
  決鬥者: 'Duelist',
  决斗者: 'Duelist',
  暗影刺客: 'Shadow',
  暗影: 'Shadow',
  戰士: 'Warrior',
  战士: 'Warrior',
  傭兵: 'Mercenary',
  佣兵: 'Mercenary',
  德魯伊: 'Druid',
  德鲁伊: 'Druid',
  武僧: 'Monk',
  魔法師: 'Sorceress'
};

const ASC_ZH_TO_EN: Record<string, string> = {
  煉獄師: 'Infernalist',
  炼狱师: 'Infernalist',
  獄火師: 'Infernalist',
  狱火师: 'Infernalist',
  血法師: 'Blood Mage',
  血法师: 'Blood Mage',
  巫妖: 'Lich',
  深淵巫妖: 'Abyssal Lich',
  深渊巫妖: 'Abyssal Lich',
  風暴編織者: 'Stormweaver',
  风暴编织者: 'Stormweaver',
  時空術師: 'Chronomancer',
  时空术师: 'Chronomancer',
  時空幻術師: 'Chronomancer',
  时空幻术师: 'Chronomancer',
  瓦拉什塔門徒: 'Disciple of Varashta',
  瓦拉什塔的信徒: 'Disciple of Varashta',
  銳眼: 'Deadeye',
  锐眼: 'Deadeye',
  追獵者: 'Pathfinder',
  追猎者: 'Pathfinder',
  亞馬遜: 'Amazon',
  亚马逊: 'Amazon',
  靈行者: 'Spirit Walker',
  灵行者: 'Spirit Walker',
  祭祀者: 'Ritualist',
  儀式師: 'Ritualist',
  仪式师: 'Ritualist',
  萬兵之主: 'Master at Arms',
  万兵之主: 'Master at Arms',
  斷罪驍騎: 'Knight',
  断罪骁骑: 'Knight',
  刺客: 'Assassin',
  潛伏者: 'Infiltrator',
  潜伏者: 'Infiltrator',
  泰坦: 'Titan',
  戰爭使者: 'Warbringer',
  战争使者: 'Warbringer',
  奇塔弗鐵匠: 'Smith of Kitava',
  奇塔弗的鐵匠: 'Smith of Kitava',
  奇塔弗的铁匠: 'Smith of Kitava',
  戰術家: 'Tactician',
  猎巫人: 'Witchhunter',
  獵巫人: 'Witchhunter',
  古靈使徒: 'Gemling Legionnaire',
  古靈軍團: 'Gemling Legionnaire',
  古灵军团: 'Gemling Legionnaire',
  先知: 'Oracle',
  薩滿: 'Shaman',
  萨满: 'Shaman',
  武術家: 'Martial Artist',
  武术家: 'Martial Artist',
  祈求者: 'Invoker',
  夏烏拉侍僧: 'Acolyte of Chayula',
  夏烏拉的侍僧: 'Acolyte of Chayula',
  夏乌拉的侍僧: 'Acolyte of Chayula'
};

function countConnectedFromStart(
  startId: number | undefined,
  nodeSet: Set<number>,
  adj: Map<number, number[]>
): number {
  if (!startId || nodeSet.size === 0) return 0;
  const visited = new Set<number>([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nb of adj.get(cur) ?? []) {
      if (visited.has(nb)) continue;
      if (!nodeSet.has(nb)) continue;
      visited.add(nb);
      queue.push(nb);
    }
  }
  return visited.size - 1;
}

function resolveClassAndAscendancy(
  parsed: Record<string, unknown>,
  passivesList: unknown[],
  allNodes: Set<number>
): {
  className: string;
  ascendClassName: string;
  classId: number;
  ascendClassId: number;
  ascendInternalId?: string;
} {
  const lookups = getLookups();
  let className = '';
  let ascendClassName = 'None';

  const rawHint =
    (typeof parsed.ascendancy === 'string' && parsed.ascendancy.trim()) ||
    (typeof parsed.ascendancy_name === 'string' && parsed.ascendancy_name.trim()) ||
    (typeof parsed.class === 'string' && parsed.class.trim()) ||
    (typeof parsed.className === 'string' && parsed.className.trim()) ||
    '';

  if (rawHint) {
    const mappedHint = ASC_ZH_TO_EN[rawHint] ?? CLASS_ZH_TO_EN[rawHint] ?? rawHint;
    const ascKeyHit = lookups.ascendancies[mappedHint] ?? lookups.ascendancies[rawHint];
    if (ascKeyHit) {
      ascendClassName = ascKeyHit.name;
      const owner = lookups.treeAscendancyOwner.get(ascKeyHit.name.toLowerCase());
      if (owner) {
        className = owner.className;
      } else {
        const clsMatch = /^([A-Za-z]+)\d/.exec(mappedHint);
        if (clsMatch) className = clsMatch[1];
      }
    } else {
      const owner = lookups.treeAscendancyOwner.get(mappedHint.toLowerCase());
      if (owner) {
        className = owner.className;
        ascendClassName = owner.ascendClassName;
      } else if (lookups.treeClassesByName.has(mappedHint.toLowerCase())) {
        className = mappedHint;
      }
    }
  }

  // 若无显式升华字段但点出了升华节点，直接从 0_5 天赋节点反推升华与职业
  if (ascendClassName === 'None') {
    for (const nodeId of allNodes) {
      const nodeAsc = lookups.treeNodeAscendancy.get(nodeId);
      if (nodeAsc) {
        const owner = lookups.treeAscendancyOwner.get(nodeAsc.toLowerCase());
        if (owner) {
          className = owner.className;
          ascendClassName = owner.ascendClassName;
          break;
        }
      }
    }
  }

  // 再结合节点 stringId 前缀反推（如 AscendancyDruid1 / druid_start）
  if (!className) {
    for (const entry of passivesList) {
      const pid =
        typeof entry === 'string'
          ? entry
          : typeof entry === 'object' && entry !== null && typeof (entry as { id?: unknown }).id === 'string'
            ? (entry as { id: string }).id
            : '';
      if (!pid) continue;
      const ascNodeMatch = /^Ascendancy([A-Za-z]+)\d/.exec(pid);
      if (ascNodeMatch && lookups.treeClassesByName.has(ascNodeMatch[1].toLowerCase())) {
        className = ascNodeMatch[1];
        break;
      }
      const startMatch = /^([a-z]+)_start/i.exec(pid);
      if (startMatch) {
        const prefix = startMatch[1].toLowerCase();
        const aliasMap: Record<string, string> = {
          sorcerer: 'Sorceress',
          sorceress: 'Sorceress',
          witch: 'Witch',
          ranger: 'Ranger',
          huntress: 'Huntress',
          warrior: 'Warrior',
          mercenary: 'Mercenary',
          druid: 'Druid',
          monk: 'Monk'
        };
        if (aliasMap[prefix]) {
          className = aliasMap[prefix];
          break;
        }
      }
    }
  }

  // 基于 0_5 天赋树图连通性校验并自动反推最佳起始职业（彻底避免无 ascendancy 时误落回 Witch 导致整树断连）
  const CANONICAL_CLASSES = [
    'Witch',
    'Sorceress',
    'Ranger',
    'Huntress',
    'Warrior',
    'Mercenary',
    'Druid',
    'Monk'
  ];
  const curStart = className ? lookups.classStartNodes.get(className) : undefined;
  const curConn = countConnectedFromStart(curStart, allNodes, lookups.treeAdj);
  if (!className || (ascendClassName === 'None' && allNodes.size > 0 && curConn === 0)) {
    let bestClass = className;
    let bestScore = 0;
    for (const cand of CANONICAL_CLASSES) {
      const score = countConnectedFromStart(
        lookups.classStartNodes.get(cand),
        allNodes,
        lookups.treeAdj
      );
      if (score > bestScore) {
        bestScore = score;
        bestClass = cand;
      }
    }
    if (bestClass) className = bestClass;
  }

  if (!className || !lookups.treeClassesByName.has(className.toLowerCase())) {
    className = 'Witch';
  }

  const clsEntry = lookups.treeClassesByName.get(className.toLowerCase())!;
  const canonicalClass =
    CANONICAL_CLASSES.find((c) => c.toLowerCase() === className.toLowerCase()) ?? 'Witch';

  let ascendClassId = 0;
  let ascendInternalId: string | undefined;
  if (ascendClassName !== 'None') {
    const ascHit = clsEntry.ascendancies.get(ascendClassName.toLowerCase());
    if (ascHit) {
      ascendClassId = ascHit.ascendClassId;
      ascendClassName = ascHit.canonicalName;
      ascendInternalId = ascHit.internalId;
    } else {
      ascendClassName = 'None';
    }
  }

  return {
    className: canonicalClass,
    ascendClassName,
    classId: clsEntry.integerId,
    ascendClassId,
    ascendInternalId
  };
}

/**
 * 在 0_5 天赋树图上提升被武器集切断路径的桥接节点为共用节点（0），
 * 避免 PoB2 `BuildAllDependsAndPaths` 因共享路径经过了武器集节点而静默裁剪整片后续天赋
 */
function promoteWeaponSetBridges(
  roots: number[],
  allNodes: Set<number>,
  nodeMode: Map<number, 0 | 1 | 2 | 3>,
  adj: Map<number, number[]>
): void {
  if (allNodes.size === 0 || roots.length === 0) return;

  const bfsReachable = (allowed: (mode: 0 | 1 | 2 | 3) => boolean): Set<number> => {
    const reached = new Set<number>(roots);
    const queue = [...roots];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nb of adj.get(cur) ?? []) {
        if (reached.has(nb) || !allNodes.has(nb)) continue;
        const m = nodeMode.get(nb) ?? 0;
        if (!allowed(m)) continue;
        reached.add(nb);
        queue.push(nb);
      }
    }
    return reached;
  };

  // Pass 1: 保护所有共用节点（0）的路径不被 WS1/WS2 节点截断
  for (let iter = 0; iter < allNodes.size + 1; iter++) {
    const sharedReach = bfsReachable((m) => m === 0);
    const strandedShared: number[] = [];
    for (const id of allNodes) {
      if ((nodeMode.get(id) ?? 0) === 0 && !sharedReach.has(id)) {
        strandedShared.push(id);
      }
    }
    if (strandedShared.length === 0) break;

    const parent = new Map<number, number | null>();
    const queue: number[] = [];
    for (const r of sharedReach) {
      parent.set(r, null);
      queue.push(r);
    }
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nb of adj.get(cur) ?? []) {
        if (parent.has(nb) || !allNodes.has(nb)) continue;
        parent.set(nb, cur);
        queue.push(nb);
      }
    }

    let promoted = false;
    for (const target of strandedShared) {
      if (!parent.has(target)) continue;
      let cur: number | null = target;
      while (cur !== null && !sharedReach.has(cur)) {
        if (allNodes.has(cur) && (nodeMode.get(cur) ?? 0) !== 0) {
          nodeMode.set(cur, 0);
          promoted = true;
        }
        cur = parent.get(cur) ?? null;
      }
    }
    if (!promoted) break;
  }

  // Pass 2: 保护 WS1 / WS2 / WS3 节点不被其他武器集节点截断
  for (const ws of [1, 2, 3] as const) {
    for (let iter = 0; iter < allNodes.size + 1; iter++) {
      const wsReach = bfsReachable((m) => m === 0 || m === ws);
      const strandedWs: number[] = [];
      for (const id of allNodes) {
        if ((nodeMode.get(id) ?? 0) === ws && !wsReach.has(id)) {
          strandedWs.push(id);
        }
      }
      if (strandedWs.length === 0) break;

      const parent = new Map<number, number | null>();
      const queue: number[] = [];
      for (const r of wsReach) {
        parent.set(r, null);
        queue.push(r);
      }
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nb of adj.get(cur) ?? []) {
          if (parent.has(nb) || !allNodes.has(nb)) continue;
          parent.set(nb, cur);
          queue.push(nb);
        }
      }

      let promoted = false;
      for (const target of strandedWs) {
        if (!parent.has(target)) continue;
        let cur: number | null = target;
        while (cur !== null && !wsReach.has(cur)) {
          const curMode = nodeMode.get(cur) ?? 0;
          if (allNodes.has(cur) && curMode !== 0 && curMode !== ws) {
            nodeMode.set(cur, 0);
            promoted = true;
          }
          cur = parent.get(cur) ?? null;
        }
      }
      if (!promoted) break;
    }
  }
}

/**
 * 将 PoE2 游戏官方 `.build` 文件 JSON 反向转换为 PoB2 XML 以便进行完整算力重算与编辑
 */
export function convertBuildFileToPobXml(
  rawJson: string,
  options?: BuildToPobOptions
): BuildToPobResult {
  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(rawJson.trim());
  } catch (err) {
    throw new Error(`.build 文件 JSON 解析失败: ${(err as Error).message}`);
  }
  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    throw new Error('.build 文件必须是 JSON 对象');
  }

  const parsed = parsedUnknown as Record<string, unknown>;
  const warnings: string[] = [];
  const validation = validate(parsed);
  if (!validation.valid && validation.errors?.length) {
    warnings.push('部分字段与官方 Schema 存在细微差异，已按兼容模式自动导入');
  }

  const lookups = getLookups();
  const fallbackGems = getFallbackGemsByGameId();
  const gemsMap = options?.gemsByGameId;

  const lookupGem = (gameId: string): BuildImportGemMeta | undefined => {
    const exact = gameId.trim().toLowerCase();
    const norm = normalizeGemGameId(gameId);
    return (
      gemsMap?.get(exact) ??
      gemsMap?.get(norm) ??
      fallbackGems.get(exact) ??
      fallbackGems.get(norm)
    );
  };

  const passivesInput = Array.isArray(parsed.passives)
    ? parsed.passives
    : Array.isArray(parsed.passive_skills)
      ? parsed.passive_skills
      : Array.isArray(parsed.passive_tree)
        ? parsed.passive_tree
        : Array.isArray(parsed.nodes)
          ? parsed.nodes
          : [];
  const skillsInput = Array.isArray(parsed.skills) ? parsed.skills : [];
  const itemsInput = Array.isArray(parsed.inventory_slots)
    ? parsed.inventory_slots
    : Array.isArray(parsed.items)
      ? parsed.items
      : [];

  // 1. 先解析并合并天赋节点及武器集标记（支持 stringId 与数字节点 ID）
  const allNodes = new Set<number>();
  const wsFlags = new Map<number, { shared: boolean; ws1: boolean; ws2: boolean; ws3: boolean }>();
  const unmappedPassives: string[] = [];
  let maxIntervalStart = 1;

  const bumpInterval = (interval: unknown) => {
    if (Array.isArray(interval) && typeof interval[0] === 'number' && Number.isFinite(interval[0])) {
      if (interval[0] > maxIntervalStart) maxIntervalStart = interval[0];
    }
  };

  const resolvePassiveId = (rawId: string | number): number | undefined => {
    if (typeof rawId === 'number') {
      return lookups.treeNodeIds.has(rawId) ? rawId : undefined;
    }
    const trimmed = rawId.trim();
    if (!trimmed) return undefined;
    const byStr =
      lookups.reversePassives.get(trimmed) ?? lookups.reversePassivesLower.get(trimmed.toLowerCase());
    if (byStr !== undefined) return byStr;
    if (/^\d+$/.test(trimmed)) {
      const numId = Number(trimmed);
      if (lookups.treeNodeIds.has(numId)) return numId;
    }
    return undefined;
  };

  for (const rawEntry of passivesInput) {
    let rawId: string | number | undefined;
    let weaponSet: number | undefined;
    if (typeof rawEntry === 'string' || typeof rawEntry === 'number') {
      rawId = rawEntry;
    } else if (typeof rawEntry === 'object' && rawEntry !== null) {
      const obj = rawEntry as Record<string, unknown>;
      const cand = obj.id ?? obj.node_id ?? obj.passive_id ?? obj.hash;
      if (typeof cand === 'string' || typeof cand === 'number') rawId = cand;
      const wsCand = obj.weapon_set ?? obj.weaponSet;
      if (typeof wsCand === 'number') weaponSet = wsCand;
      else if (typeof wsCand === 'string' && /^\d+$/.test(wsCand.trim())) {
        weaponSet = Number(wsCand.trim());
      }
      bumpInterval(obj.level_interval);
    }
    if (rawId === undefined || (typeof rawId === 'string' && !rawId.trim())) continue;

    const pobId = resolvePassiveId(rawId);
    if (pobId === undefined) {
      if (unmappedPassives.length < 10) unmappedPassives.push(String(rawId));
      continue;
    }
    allNodes.add(pobId);
    let flags = wsFlags.get(pobId);
    if (!flags) {
      flags = { shared: false, ws1: false, ws2: false, ws3: false };
      wsFlags.set(pobId, flags);
    }
    if (weaponSet === 1) flags.ws1 = true;
    else if (weaponSet === 2) flags.ws2 = true;
    else if (weaponSet === 3) flags.ws3 = true;
    else flags.shared = true;
  }
  if (unmappedPassives.length > 0) {
    warnings.push(`未映射天赋节点 (${unmappedPassives.join(', ')})`);
  }

  // 2. 结合节点图反推/校验职业与升华
  const { className, ascendClassName, classId, ascendClassId, ascendInternalId } =
    resolveClassAndAscendancy(parsed, passivesInput, allNodes);

  // 3. 合并同一节点的共用/武器集状态，并提升阻断路径的武器集桥接节点
  const nodeMode = new Map<number, 0 | 1 | 2 | 3>();
  for (const [pobId, flags] of wsFlags.entries()) {
    const activeSets = (flags.ws1 ? 1 : 0) + (flags.ws2 ? 1 : 0) + (flags.ws3 ? 1 : 0);
    if (flags.shared || activeSets > 1) {
      nodeMode.set(pobId, 0);
    } else if (flags.ws1) {
      nodeMode.set(pobId, 1);
    } else if (flags.ws2) {
      nodeMode.set(pobId, 2);
    } else if (flags.ws3) {
      nodeMode.set(pobId, 3);
    } else {
      nodeMode.set(pobId, 0);
    }
  }

  const roots: number[] = [];
  const clsStartId = lookups.classStartNodes.get(className);
  if (clsStartId) roots.push(clsStartId);
  if (ascendClassName !== 'None') {
    const ascStartId = lookups.ascStartNodes.get(ascendClassName.toLowerCase());
    if (ascStartId) roots.push(ascStartId);
  }

  const collectReachable = (seedRoots: number[], candidateSet: Set<number>): Set<number> => {
    const reached = new Set<number>();
    const visited = new Set<number>(seedRoots);
    const queue = [...seedRoots];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nb of lookups.treeAdj.get(cur) ?? []) {
        if (visited.has(nb) || !candidateSet.has(nb)) continue;
        visited.add(nb);
        reached.add(nb);
        queue.push(nb);
      }
    }
    return reached;
  };

  let injectedSplitPersonality:
    | {
        socketNodeId: number;
        splitPersonalityClass: string;
        startNodeId: number;
        connectedCount: number;
      }
    | undefined;

  const injectedRadiusJewels: InferredRadiusJewel[] = [];

  const seedRootSet = new Set(roots);
  const primaryReachable = collectReachable(roots, allNodes);
  const stranded = new Set<number>();
  for (const id of allNodes) {
    if (!primaryReachable.has(id) && !seedRootSet.has(id)) stranded.add(id);
  }

  if (stranded.size > 0) {
    let bestAlt:
      | { startNodeId: number; splitPersonalityClass: string; count: number }
      | undefined;
    for (const region of lookups.allClassStartRegions) {
      if (region.startNodeId === clsStartId) continue;
      const cnt = countConnectedFromStart(region.startNodeId, stranded, lookups.treeAdj);
      if (cnt > (bestAlt?.count ?? 0)) {
        bestAlt = {
          startNodeId: region.startNodeId,
          splitPersonalityClass: region.splitPersonalityClass,
          count: cnt
        };
      }
    }

    if (bestAlt && bestAlt.count > 0) {
      let chosenSocket: number | undefined;
      for (const id of primaryReachable) {
        if (lookups.jewelSocketNodeIds.has(id)) {
          chosenSocket = id;
          break;
        }
      }
      if (chosenSocket === undefined) {
        for (const id of allNodes) {
          if (lookups.jewelSocketNodeIds.has(id)) {
            chosenSocket = id;
            break;
          }
        }
      }

      if (chosenSocket !== undefined) {
        roots.push(bestAlt.startNodeId);
        seedRootSet.add(bestAlt.startNodeId);
        injectedSplitPersonality = {
          socketNodeId: chosenSocket,
          splitPersonalityClass: bestAlt.splitPersonalityClass,
          startNodeId: bestAlt.startNodeId,
          connectedCount: bestAlt.count
        };
        warnings.push(
          `已检测到 ${bestAlt.count} 个来自 ${bestAlt.splitPersonalityClass} 起点的跨职业天赋，已自动在珠宝孔 #${chosenSocket} 补插 Split Personality（人格分裂）以保留完整天赋树`
        );
      } else {
        warnings.push(
          `检测到 ${bestAlt.count} 个来自 ${bestAlt.splitPersonalityClass} 起点的跨职业天赋，但 .build 中未包含已点珠宝孔，无法自动补插 Split Personality 珠宝`
        );
      }
    }

    // 针对剩余孤岛天赋，按 PoB2 0_5 半径自动反推 From Nothing（无中生有）与 Controlled Metamorphosis（受控变形）
    const usedSocketIds = new Set<number>(
      injectedSplitPersonality ? [injectedSplitPersonality.socketNodeId] : []
    );
    const getIslandNodes = () => {
      const reachableNow = collectReachable(roots, allNodes);
      const set = new Set<number>();
      for (const id of allNodes) {
        if (!reachableNow.has(id) && !seedRootSet.has(id)) {
          set.add(id);
        }
      }
      return set;
    };

    const getFreeSockets = (reachableSet: Set<number>): number[] => {
      const list: number[] = [];
      for (const id of reachableSet) {
        if (lookups.jewelSocketNodeIds.has(id) && !usedSocketIds.has(id)) {
          list.push(id);
        }
      }
      for (const id of allNodes) {
        if (lookups.jewelSocketNodeIds.has(id) && !usedSocketIds.has(id) && !list.includes(id)) {
          list.push(id);
        }
      }
      return list;
    };

    const collectIslandReach = (seeds: number[], islandSet: Set<number>): Set<number> => {
      const reached = new Set<number>();
      const queue: number[] = [];
      for (const s of seeds) {
        if (!islandSet.has(s) || reached.has(s)) continue;
        reached.add(s);
        queue.push(s);
      }
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nb of lookups.treeAdj.get(cur) ?? []) {
          if (reached.has(nb) || !islandSet.has(nb)) continue;
          reached.add(nb);
          queue.push(nb);
        }
      }
      return reached;
    };

    let islandNodes = getIslandNodes();
    if (islandNodes.size > 0) {
      let hasFromNothing = false;
      let hasMetamorphosis = false;

      // 至多补插 1 颗 From Nothing 与 1 颗 Controlled Metamorphosis（二者均为 Limited to: 1）
      for (let round = 0; round < 2 && islandNodes.size > 0; round++) {
        const reachableNow = collectReachable(roots, allNodes);
        const freeSockets = getFreeSockets(reachableNow);
        if (freeSockets.length === 0) break;

        let bestFromNothing:
          | {
              keystoneName: string;
              seedNodeIds: number[];
              coveredNodeIds: Set<number>;
              score: number;
            }
          | undefined;
        if (!hasFromNothing) {
          for (const ks of lookups.keystones) {
            const seeds: number[] = [];
            for (const nid of islandNodes) {
              if (nid === ks.id || lookups.jewelSocketNodeIds.has(nid)) continue;
              if (lookups.treeNodeAscendancy.has(nid)) continue;
              const coord = lookups.nodeCoords.get(nid);
              if (!coord) continue;
              const dx = coord.x - ks.x;
              const dy = coord.y - ks.y;
              if (dx * dx + dy * dy <= FROM_NOTHING_OUTER_SQ) {
                seeds.push(nid);
              }
            }
            if (seeds.length === 0) continue;
            const covered = collectIslandReach(seeds, islandNodes);
            const score = covered.size * 100 + seeds.length;
            if (!bestFromNothing || score > bestFromNothing.score) {
              bestFromNothing = {
                keystoneName: ks.name,
                seedNodeIds: seeds,
                coveredNodeIds: covered,
                score
              };
            }
          }
        }

        let bestMeta:
          | {
              socketNodeId: number;
              ringLabel: string;
              seedNodeIds: number[];
              coveredNodeIds: Set<number>;
              score: number;
            }
          | undefined;
        if (!hasMetamorphosis) {
          for (const sockId of freeSockets) {
            const sockCoord = lookups.nodeCoords.get(sockId);
            if (!sockCoord) continue;
            for (const ring of METAMORPHOSIS_RINGS) {
              const seeds: number[] = [];
              for (const nid of islandNodes) {
                if (nid === sockId || lookups.jewelSocketNodeIds.has(nid)) continue;
                if (lookups.treeNodeAscendancy.has(nid)) continue;
                const coord = lookups.nodeCoords.get(nid);
                if (!coord) continue;
                const dx = coord.x - sockCoord.x;
                const dy = coord.y - sockCoord.y;
                const d2 = dx * dx + dy * dy;
                if (d2 >= ring.innerSq && d2 <= ring.outerSq) {
                  seeds.push(nid);
                }
              }
              if (seeds.length === 0) continue;
              const covered = collectIslandReach(seeds, islandNodes);
              const score = covered.size * 100 + seeds.length;
              if (!bestMeta || score > bestMeta.score) {
                bestMeta = {
                  socketNodeId: sockId,
                  ringLabel: ring.label,
                  seedNodeIds: seeds,
                  coveredNodeIds: covered,
                  score
                };
              }
            }
          }
        }

        const fnCov = bestFromNothing?.coveredNodeIds.size ?? 0;
        const metaCov = bestMeta?.coveredNodeIds.size ?? 0;
        if (fnCov === 0 && metaCov === 0) break;

        // 优先选择覆盖孤岛节点数量更多的珠宝；同等覆盖下优先无负抗性的 From Nothing
        if (fnCov >= metaCov && bestFromNothing) {
          const targetSock = freeSockets[0];
          usedSocketIds.add(targetSock);
          hasFromNothing = true;
          for (const sid of bestFromNothing.seedNodeIds) {
            roots.push(sid);
            seedRootSet.add(sid);
          }
          injectedRadiusJewels.push({
            kind: 'from_nothing',
            socketNodeId: targetSock,
            keystoneName: bestFromNothing.keystoneName,
            seedNodeIds: bestFromNothing.seedNodeIds,
            coveredNodeIds: bestFromNothing.coveredNodeIds
          });
          warnings.push(
            `检测到 ${bestFromNothing.coveredNodeIds.size} 个孤岛天赋落在核心天赋「${bestFromNothing.keystoneName}」半径内，已在珠宝孔 #${targetSock} 自动补插 From Nothing（无中生有）以保留完整天赋树`
          );
        } else if (bestMeta) {
          usedSocketIds.add(bestMeta.socketNodeId);
          hasMetamorphosis = true;
          for (const sid of bestMeta.seedNodeIds) {
            roots.push(sid);
            seedRootSet.add(sid);
          }
          injectedRadiusJewels.push({
            kind: 'controlled_metamorphosis',
            socketNodeId: bestMeta.socketNodeId,
            ringLabel: bestMeta.ringLabel,
            seedNodeIds: bestMeta.seedNodeIds,
            coveredNodeIds: bestMeta.coveredNodeIds
          });
          warnings.push(
            `检测到 ${bestMeta.coveredNodeIds.size} 个孤岛天赋落在珠宝孔 #${bestMeta.socketNodeId} 的「${bestMeta.ringLabel}」环内，已自动补插 Controlled Metamorphosis（受控变形）以保留完整天赋树`
          );
        }

        islandNodes = getIslandNodes();
      }
    }

    const totalReachable = collectReachable(roots, allNodes);
    const remainingIslands = [...allNodes].filter(
      (id) => !totalReachable.has(id) && !seedRootSet.has(id)
    ).length;
    if (remainingIslands > 0) {
      warnings.push(
        `另有 ${remainingIslands} 个未连向起点的孤岛天赋（超出已知半径珠宝覆盖范围或缺少可用已点珠宝孔，建议检查并手动补插对应珠宝）`
      );
    }
  }

  promoteWeaponSetBridges(roots, allNodes, nodeMode, lookups.treeAdj);

  const ws1Nodes = new Set<number>();
  const ws2Nodes = new Set<number>();
  const ws3Nodes = new Set<number>();
  for (const [pobId, mode] of nodeMode.entries()) {
    if (mode === 1) ws1Nodes.add(pobId);
    else if (mode === 2) ws2Nodes.add(pobId);
    else if (mode === 3) ws3Nodes.add(pobId);
  }

  // 2. 技能与辅助宝石组
  const skillXmlParts: string[] = [];
  const unmappedGems: string[] = [];

  const makeGemXml = (meta: BuildImportGemMeta) => {
    const lv = meta.isSupport ? 1 : 20;
    const attrs = [
      `nameSpec="${escapeXmlAttr(meta.name)}"`,
      `gemId="${escapeXmlAttr(meta.gameId)}"`,
      `level="${lv}"`,
      `quality="0"`,
      `enabled="true"`
    ];
    if (meta.variantId) attrs.push(`variantId="${escapeXmlAttr(meta.variantId)}"`);
    if (meta.grantedEffectId) attrs.push(`skillId="${escapeXmlAttr(meta.grantedEffectId)}"`);
    return `        <Gem ${attrs.join(' ')}/>`;
  };

  // 自动挑选最可能的主力输出技能组作为 mainSocketGroup（避开光环/诅咒/纯辅助 Buff）
  const NON_PRIMARY_SKILL_NAMES = new Set([
    'sigil of power',
    'elemental weakness',
    'conductivity',
    'flammability',
    'hypothermia',
    'despair',
    'vulnerability',
    'temporal chains',
    'enfeeble',
    'siphon elements',
    'mana remnants',
    'life remnants',
    'time of need',
    'arctic armour',
    'convalescence',
    'archmage',
    'blasphemy',
    'grim feast',
    'withering presence',
    'blink',
    'mana tempest',
    'clarity',
    'precision',
    'vitality',
    'herald of ice',
    'herald of thunder',
    'herald of ash',
    'wind dancer',
    'ghost dance',
    'barkskin',
    'berserk',
    'combat frenzy',
    'charge infusion',
    'alchemist\'s boon',
    'overwhelming presence',
    'scavenged plating',
    'attrition',
    'lingering illusion',
    'magma barrier',
    'time of need',
  ]);
  const isMetaTriggerName = (name: string) => {
    const low = name.toLowerCase();
    return (
      low.startsWith('cast on ') ||
      low.startsWith('cast when ') ||
      low.includes('invocation') ||
      low === 'spellslinger'
    );
  };
  const isContainerSkillName = (name: string) => {
    const low = name.toLowerCase();
    return (
      isMetaTriggerName(low) ||
      low === 'spell totem' ||
      low === 'ancestral warrior totem' ||
      low === 'blasphemy'
    );
  };
  let mainSocketGroup = 1;
  let bestGroupScore = -1;

  for (const rawSkill of skillsInput) {
    let mainId = '';
    let supportList: unknown[] = [];
    if (typeof rawSkill === 'string') {
      mainId = rawSkill.trim();
    } else if (typeof rawSkill === 'object' && rawSkill !== null) {
      const obj = rawSkill as Record<string, unknown>;
      if (typeof obj.id === 'string') mainId = obj.id.trim();
      if (Array.isArray(obj.support_skills)) supportList = obj.support_skills;
      bumpInterval(obj.level_interval);
    }
    if (!mainId) continue;

    const mainMeta = lookupGem(mainId);
    if (!mainMeta) {
      if (unmappedGems.length < 8) unmappedGems.push(mainId);
      continue;
    }

    const gemLines = [makeGemXml(mainMeta)];
    let hasEmbeddedActive = false;
    let activeSkillIndexInGroup = 1;
    let firstEmbeddedDamageActiveIndex = 0;
    let damageSupportCount = 0;
    for (const rawSup of supportList) {
      let supId = '';
      if (typeof rawSup === 'string') {
        supId = rawSup.trim();
      } else if (typeof rawSup === 'object' && rawSup !== null) {
        const supObj = rawSup as Record<string, unknown>;
        if (typeof supObj.id === 'string') supId = supObj.id.trim();
        bumpInterval(supObj.level_interval);
      }
      if (!supId) continue;
      const supMeta = lookupGem(supId);
      if (!supMeta) {
        if (unmappedGems.length < 8) unmappedGems.push(supId);
        continue;
      }
      if (!supMeta.isSupport) {
        hasEmbeddedActive = true;
        activeSkillIndexInGroup += 1;
        if (
          firstEmbeddedDamageActiveIndex === 0 &&
          !NON_PRIMARY_SKILL_NAMES.has(supMeta.name.toLowerCase()) &&
          !isContainerSkillName(supMeta.name)
        ) {
          firstEmbeddedDamageActiveIndex = activeSkillIndexInGroup;
        }
      } else {
        const sLow = supMeta.name.toLowerCase();
        if (!sLow.includes('blind') && !sLow.includes('mobility') && !sLow.includes('herald')) {
          damageSupportCount += 1;
        }
      }
      gemLines.push(makeGemXml(supMeta));
    }

    const targetMainActive =
      isContainerSkillName(mainMeta.name) && firstEmbeddedDamageActiveIndex > 0
        ? firstEmbeddedDamageActiveIndex
        : 1;

    skillXmlParts.push(
      `      <Skill enabled="true" slot="" mainActiveSkill="${targetMainActive}" mainActiveSkillCalcs="${targetMainActive}">\n${gemLines.join(
        '\n'
      )}\n      </Skill>`
    );

    const groupIdx = skillXmlParts.length;
    const lowName = mainMeta.name.toLowerCase();
    let score = 0;
    if (!mainMeta.isSupport) {
      if (lowName === 'spell totem' && firstEmbeddedDamageActiveIndex > 0) {
        score = 120 + gemLines.length * 2 + damageSupportCount;
      } else if (!NON_PRIMARY_SKILL_NAMES.has(lowName) && !isMetaTriggerName(lowName)) {
        score = 100 + gemLines.length * 2 + damageSupportCount;
      } else if (isMetaTriggerName(lowName) && hasEmbeddedActive) {
        score = 50 + gemLines.length;
      } else if (!NON_PRIMARY_SKILL_NAMES.has(lowName)) {
        score = 30 + gemLines.length;
      } else {
        score = 10 + gemLines.length;
      }
    }
    if (score > bestGroupScore) {
      bestGroupScore = score;
      mainSocketGroup = groupIdx;
    }
  }
  if (unmappedGems.length > 0) {
    warnings.push(`未识别技能宝石 (${unmappedGems.join(', ')})`);
  }
  if (skillXmlParts.length === 0) {
    skillXmlParts.push(
      `      <Skill enabled="true" slot="" mainActiveSkill="1" mainActiveSkillCalcs="1">\n        <Gem nameSpec="Spark" level="1" quality="0" enabled="true"/>\n      </Skill>`
    );
  }

  // 3. 装备槽位还原（传奇模板优先，其次解析 Mobalytics/导出 提示词条）
  const slotToRawItem = new Map<string, string>();
  const unmappedUniques: string[] = [];

  let weapon1RawHint = '';
  for (const rawSlot of itemsInput) {
    if (!rawSlot || typeof rawSlot !== 'object') continue;
    const obj = rawSlot as Record<string, unknown>;
    if (obj.inventory_id === 'Weapon1') {
      weapon1RawHint = `${String(obj.unique_name ?? '')} ${String(obj.additional_text ?? '')}`;
    }
  }
  const weapon1IsTwoHand = isTwoHandedBaseHint(weapon1RawHint);

  for (const rawSlot of itemsInput) {
    if (!rawSlot || typeof rawSlot !== 'object') continue;
    const obj = rawSlot as Record<string, unknown>;
    const invId = typeof obj.inventory_id === 'string' ? obj.inventory_id.trim() : '';
    const slotX = typeof obj.slot_x === 'number' ? obj.slot_x : 0;
    bumpInterval(obj.level_interval);
    if (!invId) continue;

    const uniqueName = typeof obj.unique_name === 'string' ? obj.unique_name.trim() : '';
    const additionalText =
      typeof obj.additional_text === 'string' ? obj.additional_text : '';
    const targetSlot = resolvePobSlotFromBuildItem(
      invId,
      slotX,
      `${uniqueName} ${additionalText}`,
      weapon1IsTwoHand
    );
    if (!targetSlot) continue;

    let itemRaw: string | null = null;
    if (uniqueName) {
      const uniqHit = options?.uniquesByName?.get(uniqueName.toLowerCase());
      if (uniqHit) {
        itemRaw = uniqHit.rawTemplate;
      } else {
        if (unmappedUniques.length < 6) unmappedUniques.push(uniqueName);
        if (additionalText) itemRaw = buildPobRawItemFromHintText(additionalText);
      }
    } else if (additionalText) {
      itemRaw = buildPobRawItemFromHintText(additionalText);
    }

    if (itemRaw) {
      slotToRawItem.set(targetSlot, itemRaw);
    }
  }
  if (unmappedUniques.length > 0) {
    warnings.push(`传奇库未匹配装备 (${unmappedUniques.join(', ')})`);
  }

  const itemXmlParts: string[] = [];
  const slotXmlParts: string[] = [];
  const socketXmlParts: string[] = [];
  let itemIdCounter = 1;
  for (const [slotName, rawText] of slotToRawItem.entries()) {
    const id = itemIdCounter++;
    itemXmlParts.push(`    <Item id="${id}">\n${escapeXmlText(rawText)}\n    </Item>`);
    slotXmlParts.push(`      <Slot name="${escapeXmlAttr(slotName)}" itemId="${id}"/>`);
  }
  if (injectedSplitPersonality) {
    const jewelId = itemIdCounter++;
    const splitRaw = [
      'Rarity: UNIQUE',
      'Split Personality',
      'Ruby',
      'Limited to: 1',
      `Can Allocate Passive Skills from the ${injectedSplitPersonality.splitPersonalityClass}'s starting point`,
      'Corrupted'
    ].join('\n');
    itemXmlParts.push(`    <Item id="${jewelId}">\n${escapeXmlText(splitRaw)}\n    </Item>`);
    socketXmlParts.push(
      `        <Socket nodeId="${injectedSplitPersonality.socketNodeId}" itemId="${jewelId}"/>`
    );
  }
  for (const rj of injectedRadiusJewels) {
    const jewelId = itemIdCounter++;
    const rawLines =
      rj.kind === 'from_nothing'
        ? [
            'Rarity: UNIQUE',
            'From Nothing',
            'Diamond',
            'Limited to: 1',
            'Radius: Small',
            `Passives in radius of ${rj.keystoneName} can be Allocated without being connected to your tree`,
            'Corrupted'
          ]
        : [
            'Rarity: UNIQUE',
            'Controlled Metamorphosis',
            'Diamond',
            'Limited to: 1',
            'Radius: Variable',
            `Only affects Passives in ${rj.ringLabel}`,
            'Passives in Radius can be Allocated without being connected to your tree',
            '-10% to all Elemental Resistances'
          ];
    itemXmlParts.push(`    <Item id="${jewelId}">\n${escapeXmlText(rawLines.join('\n'))}\n    </Item>`);
    socketXmlParts.push(
      `        <Socket nodeId="${rj.socketNodeId}" itemId="${jewelId}"/>`
    );
  }

  const inferredLevel =
    allNodes.size >= 50
      ? Math.max(85, Math.min(100, maxIntervalStart))
      : Math.max(1, Math.min(100, Math.max(maxIntervalStart, allNodes.size + 1)));

  const buildName =
    typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : `${className}${ascendClassName !== 'None' ? ` - ${ascendClassName}` : ''}`;

  const notesLines: string[] = [`Imported from .build: ${buildName}`];
  if (typeof parsed.author === 'string' && parsed.author.trim()) {
    notesLines.push(`Author: ${parsed.author.trim()}`);
  }
  if (typeof parsed.link === 'string' && parsed.link.trim()) {
    notesLines.push(`Link: ${parsed.link.trim()}`);
  }
  if (typeof parsed.description === 'string' && parsed.description.trim()) {
    notesLines.push(stripPoeMarkupTags(parsed.description));
  }

  const nodesStr = [...allNodes].join(',');
  const ws1Str = [...ws1Nodes].join(',');
  const ws2Str = [...ws2Nodes].join(',');
  const ws3Str = [...ws3Nodes].join(',');

  const ascInternalAttr = ascendInternalId
    ? ` ascendancyInternalId="${escapeXmlAttr(ascendInternalId)}"`
    : '';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="${inferredLevel}" targetVersion="0_1" className="${escapeXmlAttr(
    className
  )}" ascendClassName="${escapeXmlAttr(
    ascendClassName
  )}" characterLevelAutoMode="false" mainSocketGroup="${mainSocketGroup}" viewMode="TREE"/>
  <Tree activeSpec="1">
    <Spec title="Imported .build" treeVersion="1_0" classId="${classId}" classInternalId="${classId}" ascendClassId="${ascendClassId}"${ascInternalAttr} nodes="${nodesStr}">
      <WeaponSet1 nodes="${ws1Str}"/>
      <WeaponSet2 nodes="${ws2Str}"/>${
        ws3Nodes.size > 0 ? `\n      <WeaponSet3 nodes="${ws3Str}"/>` : ''
      }${
        socketXmlParts.length > 0
          ? `\n      <Sockets>\n${socketXmlParts.join('\n')}\n      </Sockets>`
          : ''
      }
    </Spec>
  </Tree>
  <Notes>${escapeXmlText(notesLines.join('\n'))}</Notes>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
${skillXmlParts.join('\n')}
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
${itemXmlParts.join('\n')}
    <ItemSet id="1">
${slotXmlParts.join('\n')}
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

  return {
    xml,
    buildName,
    className,
    ascendClassName,
    level: inferredLevel,
    passiveCount: allNodes.size,
    skillGroupCount: skillXmlParts.length,
    itemCount: slotToRawItem.size,
    warnings
  };
}

/**
 * 将 PoB2 分享码（URL-safe Base64 + zlib）解码为标准 XML
 */
export function decodePobCodeToXml(code: string): string {
  return forgeDecodePobCode(code.trim());
}

/**
 * 将标准 PoB2 XML 编码为 PoB2 分享码（zlib + URL-safe Base64）
 */
export function encodePobXmlToCode(xml: string): string {
  const compressed = deflateSync(Buffer.from(xml, 'utf8'));
  return compressed
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * 统一解析导入输入（支持 `.build` JSON、外部短链 `pobb.in`/`poe2db.tw`、XML 及 PoB2 分享码）
 */
export async function resolveImportInput(
  input: string,
  options?: BuildToPobOptions
): Promise<ResolvedImportInput> {
  const trimmed = input.trim();
  if (trimmed.startsWith('{')) {
    const converted = convertBuildFileToPobXml(trimmed, options);
    return {
      xml: converted.xml,
      sourceFormat: 'build',
      buildName: converted.buildName,
      warnings: converted.warnings
    };
  }

  if (trimmed.startsWith('<')) {
    return { xml: trimmed, sourceFormat: 'xml' };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    let rawUrl = trimmed;
    if (url.hostname.includes('pobb.in')) {
      const id = url.pathname.replace(/^\/+/, '').split('/')[0];
      rawUrl = `https://pobb.in/${id}/raw`;
    } else if (url.hostname.includes('poe2db.tw')) {
      const parts = url.pathname.split('/').filter(Boolean);
      const id = parts[parts.length - 1];
      rawUrl = `https://poe2db.tw/pob/${id}/raw`;
    }

    const res = await fetch(rawUrl, {
      headers: {
        'User-Agent': 'poe2-planner/0.1 (build-importer)'
      }
    });
    if (!res.ok) {
      throw new Error(`拉取外部构筑链接失败 (${res.status}): ${rawUrl}`);
    }
    const body = (await res.text()).trim();
    if (body.startsWith('{')) {
      const converted = convertBuildFileToPobXml(body, options);
      return {
        xml: converted.xml,
        sourceFormat: 'build',
        buildName: converted.buildName,
        warnings: converted.warnings
      };
    }
    return {
      xml: body.startsWith('<') ? body : decodePobCodeToXml(body),
      sourceFormat: 'url'
    };
  }

  // 直接按 PoB2 分享码解码，并在异常时尝试原样 zlib 解压兜底
  try {
    return { xml: decodePobCodeToXml(trimmed), sourceFormat: 'pob_code' };
  } catch {
    const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    return {
      xml: inflateSync(Buffer.from(base64, 'base64')).toString('utf8'),
      sourceFormat: 'pob_code'
    };
  }
}

/**
 * 兼容外部短链（pobb.in / poe2db.tw）、`.build` JSON 或直接传入 XML / PoB2 分享码，统一解析出 XML
 */
export async function resolveInputToXml(
  input: string,
  options?: BuildToPobOptions
): Promise<string> {
  const res = await resolveImportInput(input, options);
  return res.xml;
}

/**
 * 将 PoB2 XML 或分享码转换为官方游戏内置 `.build` 文件并执行 JSON Schema 校验
 */
export function convertPobToBuildFile(
  xmlOrCode: string,
  options?: { name?: string; description?: string }
): BuildConversionResult {
  const trimmed = xmlOrCode.trim();
  const xml = trimmed.startsWith('<') ? trimmed : decodePobCodeToXml(trimmed);
  const pob = parsePobXml(xml);
  const lookups = getLookups();

  const { build, warnings } = mapPobToBuild(pob, {
    passives: lookups.passives,
    ascendancies: lookups.ascendancies,
    name: options?.name,
    description: options?.description
  });

  const { content } = emitBuildFile(build);
  const filename = deriveBuildFilename(build);
  const validation = validate(JSON.parse(content));

  return {
    build,
    content,
    filename,
    validation,
    warnings
  };
}
