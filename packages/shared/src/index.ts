/**
 * 前后端与词典桥接共享的核心类型定义及简繁术语别名表
 */

export interface StatMatcher {
  string: string;
  negate?: boolean;
  value?: number;
  advanced?: string;
}

export interface StatEntry {
  id?: string;
  ref: string;
  better?: number;
  matchers: StatMatcher[];
  trade?: {
    ids?: Record<string, string[]>;
  };
}

export interface ItemEntry {
  name: string;
  refName: string;
  namespace: string;
  category?: string;
  icon?: string;
  unique?: {
    base?: string;
  };
}

export interface ClientStringsDict {
  RARITY: string;
  RARITY_NORMAL: string;
  RARITY_MAGIC: string;
  RARITY_RARE: string;
  RARITY_UNIQUE: string;
  ITEM_CLASS: string;
  ITEM_LEVEL: string;
  QUALITY: string;
  SOCKETS: string;
  REQUIREMENTS: string;
  PHYSICAL_DAMAGE: string;
  ELEMENTAL_DAMAGE: string;
  LIGHTNING_DAMAGE: string;
  COLD_DAMAGE: string;
  FIRE_DAMAGE: string;
  CRIT_CHANCE: string;
  ATTACK_SPEED: string;
  ARMOUR: string;
  EVASION: string;
  ENERGY_SHIELD: string;
  BLOCK_CHANCE: string;
  CORRUPTED: string;
  MIRRORED: string;
  CHARM_SLOTS: string;
  BASE_SPIRIT: string;
  [key: string]: string;
}

export interface DictionaryBundle {
  stats: StatEntry[];
  items: ItemEntry[];
  clientStrings: ClientStringsDict;
}

export interface ParsedModLine {
  rawZhTw: string;
  englishText: string;
  statRef: string;
  tag?: 'implicit' | 'enchant' | 'rune' | 'fractured' | 'crafted' | 'desecrated';
  values: number[];
}

export interface ParsedItemResult {
  rarity: 'NORMAL' | 'MAGIC' | 'RARE' | 'UNIQUE' | 'UNKNOWN';
  itemClassEn: string;
  itemClassZhTw: string;
  nameZhTw: string;
  baseNameZhTw: string;
  baseNameEn: string;
  englishItemText: string;
  parsedMods: ParsedModLine[];
  unparsedLines: string[];
}

export interface OffenceStats {
  totalDps: number;
  combinedDps: number;
  hitAverage: number;
  critChance: number;
  critMultiplier: number;
  speed: number;
  hitChance: number;
  igniteDps: number;
  bleedDps: number;
  poisonDps: number;
  totalDotDps: number;
}

export interface DefenceStats {
  life: number;
  energyShield: number;
  mana: number;
  spiritTotal: number;
  spiritReserved: number;
  armour: number;
  evasion: number;
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  effectiveHitPool: number;
}

export interface GemState {
  index: number;
  nameSpec: string;
  nameZhTw?: string;
  gemId: string;
  level: number;
  quality: number;
  enabled: boolean;
  isSupport: boolean;
  icon?: string;
}

export interface SkillGroupState {
  index: number;
  enabled: boolean;
  label: string;
  mainActiveSkill: number;
  slot?: string;
  gems: GemState[];
}

export type ItemModKind =
  | 'implicit'
  | 'explicit'
  | 'rune'
  | 'enchant'
  | 'fractured'
  | 'desecrated'
  | 'mutated'
  | 'crafted';

export interface ItemModLine {
  en: string;
  zhTw: string;
  translated: boolean;
  kind?: ItemModKind;
}

export interface ItemRuneInfo {
  en: string;
  zhTw: string;
  icon?: string;
}

export interface RuneSlotModMeta {
  slot: string;
  type: string;
  limit?: number;
  levelReq?: number;
  canSocketInUniqueItems: boolean;
  canSocketInJewellery: boolean;
  mods: Array<{
    en: string;
    zhTw: string;
    translated: boolean;
    bonded?: boolean;
  }>;
}

export interface RuneMetaItem {
  name: string;
  nameZhTw: string;
  type: string;
  icon?: string;
  slots: Record<string, RuneSlotModMeta>;
}

export interface EquippedItemState {
  slotName: string;
  id: number;
  name: string;
  nameZhTw?: string;
  baseName: string;
  baseNameZhTw?: string;
  rarity: string;
  raw: string;
  icon?: string;
  itemLevel?: number;
  quality?: number;
  corrupted?: boolean;
  runes?: ItemRuneInfo[];
  mods?: ItemModLine[];
  socketCount?: number;
  standardSocketLimit?: number;
  maxSocketLimit?: number;
  runeNames?: string[];
  runeSlots?: ItemRuneInfo[];
  augmentBaseType?: string;
  augmentSpecificType?: string;
  augmentSoulCoreTypes?: string[];
  augmentRestrict?: 'SoulCore' | 'Rune' | '';
}

export interface SocketedJewelState {
  nodeId: number;
  itemId: number;
  name: string;
  nameZhTw?: string;
  baseName: string;
  baseNameZhTw?: string;
  rarity: string;
  raw: string;
  icon?: string;
  mods: ItemModLine[];
}

export interface UniqueJewelTemplate {
  name: string;
  nameZhTw: string;
  baseName: string;
  baseNameZhTw: string;
  icon?: string;
  rawTemplate: string;
  previewMods: string[];
}

export interface UniqueItemTemplate {
  name: string;
  nameZhTw: string;
  baseName: string;
  baseNameZhTw: string;
  category: string;
  validSlots: string[];
  icon?: string;
  rawTemplate: string;
  previewMods: string[];
}

export interface BuildState {
  className: string;
  classNameZhTw?: string;
  ascendClassName: string;
  ascendClassNameZhTw?: string;
  level: number;
  mainSocketGroup: number;
  tree: {
    nodes: number[];
    weaponSet1Nodes: number[];
    weaponSet2Nodes: number[];
  };
  skills: SkillGroupState[];
  items: EquippedItemState[];
  jewels: SocketedJewelState[];
}

export interface BuildMutations {
  level?: number;
  className?: string;
  ascendClassName?: string;
  mainSocketGroup?: number;
  tree?: {
    nodes: number[];
    weaponSet1Nodes?: number[];
    weaponSet2Nodes?: number[];
  };
  toggleGroup?: { groupIndex: number; enabled: boolean };
  toggleGem?: { groupIndex: number; gemIndex: number; enabled: boolean };
  updateGem?: { groupIndex: number; gemIndex: number; level?: number; quality?: number };
  addGem?: { groupIndex: number; nameSpec: string; level?: number; quality?: number };
  addSkillGroup?: { gemNameSpec: string; label?: string };
  removeGem?: { groupIndex: number; gemIndex: number };
  equipItem?: { slotName?: string; rawText: string };
  clearSlot?: string;
  updateItemRunes?: { slotName: string; socketCount?: number; runes: string[] };
  socketJewel?: { nodeId: number; rawText: string };
  unsocketJewel?: { nodeId: number };
}

export interface CalcResult {
  ok: boolean;
  error?: string;
  durationMs: number;
  buildInfo: {
    className: string;
    ascendancyName: string;
    level: number;
    mainSkillName: string;
    mainSkillNameZhTw?: string;
  };
  offence: OffenceStats;
  defence: DefenceStats;
  state?: BuildState;
  xml?: string;
  rawOutput?: Record<string, number | string>;
}

export interface TreeStatLine {
  en: string;
  zhTw: string;
  translated: boolean;
}

export interface TreeNodeOptionView {
  name: string;
  nameZhTw: string;
  iconIndex?: number;
  stats: TreeStatLine[];
}

export interface TreeNodeView {
  id: number;
  name: string;
  nameZhTw: string;
  x: number;
  y: number;
  group: number;
  orbit: number;
  iconIndex?: number;
  isNotable: boolean;
  isKeystone: boolean;
  isJewelSocket: boolean;
  isAscendancyStart?: boolean;
  ascendancyName?: string;
  classesStart?: string[];
  classesStartZhTw?: string[];
  startAttributeLabelZhTw?: string;
  options?: Record<string, TreeNodeOptionView>;
  stats: TreeStatLine[];
  neighbors: number[];
}

export interface TreeClassMeta {
  idx: number;
  name: string;
  nameZhTw: string;
  startNodeId: number;
  ascendancies: Array<{
    name: string;
    nameZhTw: string;
  }>;
}

export interface TreeMetaResponse {
  version: string;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  iconAtlas?: {
    tileSize: number;
    cols: number;
    activeUrl: string;
    disabledUrl: string;
  };
  classes: TreeClassMeta[];
  nodes: TreeNodeView[];
  edges: Array<[number, number]>;
}

export interface GemMetaItem {
  nameZhTw: string;
  refName: string;
  category: string;
  isSupport: boolean;
  icon?: string;
}

/**
 * 常用简中社区黑话/差异词 -> 国际服繁中标准词条别名表
 */
export const CN_TW_ALIAS_MAP: Record<string, string[]> = {
  暗金: ['傳奇'],
  传奇: ['傳奇'],
  爆伤: ['暴擊傷害加成', '暴擊傷害'],
  暴伤: ['暴擊傷害加成', '暴擊傷害'],
  爆率: ['暴擊率'],
  暴率: ['暴擊率'],
  护盾: ['能量護盾'],
  灵魂: ['精魂'],
  精神: ['精魂'],
  攻速: ['攻擊速度'],
  施速: ['施法速度'],
  电伤: ['閃電傷害'],
  冰伤: ['冰冷傷害'],
  火伤: ['火焰傷害'],
  物伤: ['物理傷害'],
  混伤: ['混沌傷害'],
  大血: ['最大生命'],
  血量: ['最大生命'],
  全抗: ['全部元素抗性', '元素抗性'],
  电抗: ['閃電抗性'],
  冰抗: ['冰冷抗性'],
  火抗: ['火焰抗性'],
  混抗: ['混沌抗性'],
  魔耗: ['魔力消耗'],
  蓝耗: ['魔力消耗'],
  电球: ['電球']
};
