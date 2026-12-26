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
  tag?: 'implicit' | 'enchant' | 'rune' | 'fractured' | 'crafted' | 'desecrated' | 'mutated';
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
  suggestedSlots?: string[];
  primarySlot?: string;
  resolvedBaseType?: string;
  isJewel?: boolean;
}

export interface FullDpsSkillEntry {
  name: string;
  nameZhTw?: string;
  dps: number;
  count: number;
  totalDps: number;
  sharePct: number;
  trigger?: string;
  skillPart?: string;
  source?: string;
}

export interface OffenceStats {
  totalDps: number;
  combinedDps: number;
  hitAverage: number;
  critChance: number;
  critMultiplier: number;
  speed: number;
  hitChance: number;
  hitSpeed?: number;
  isTotem?: boolean;
  activeTotemLimit?: number;
  igniteDps: number;
  bleedDps: number;
  poisonDps: number;
  totalDotDps: number;
  manaCost?: number;
  manaPerSecondCost?: number;
  fullDps?: number;
  fullDotDps?: number;
  fullDpsSkills?: FullDpsSkillEntry[];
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
  physicalMaxHit?: number;
  fireMaxHit?: number;
  coldMaxHit?: number;
  lightningMaxHit?: number;
  chaosMaxHit?: number;
  effMaxHit?: number;
  fireResMax?: number;
  coldResMax?: number;
  lightningResMax?: number;
  chaosResMax?: number;
  blockChance?: number;
  spellBlockChance?: number;
  str?: number;
  dex?: number;
  int?: number;
  reqStr?: number;
  reqDex?: number;
  reqInt?: number;
  manaRegen?: number;
  netManaRegen?: number;
  manaUnreserved?: number;
}

export interface GemState {
  index: number;
  nameSpec: string;
  nameZhTw?: string;
  gemId: string;
  level: number;
  quality: number;
  effectiveLevel?: number;
  levelBonus?: number;
  effectiveQuality?: number;
  qualityBonus?: number;
  enabled: boolean;
  isSupport: boolean;
  tier?: number;
  gemFamily?: string;
  naturalMaxLevel?: number;
  isSupporting?: boolean;
  superseded?: boolean;
  icon?: string;
  description?: string;
  descriptionZhTw?: string;
  tagString?: string;
  tagsZhTw?: string[];
  statLines?: string[];
  statLinesZhTw?: string[];
  qualityStatLines?: string[];
  qualityStatLinesZhTw?: string[];
}

export interface ActiveSkillDamageBreakdown {
  physical: number;
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
}

export interface ActiveSkillCalcDetails {
  activeIndex: number;
  name: string;
  nameZhTw?: string;
  icon?: string;
  triggeredBy?: string;
  triggeredByZhTw?: string;
  isAttack: boolean;
  isSpell: boolean;
  isCurse: boolean;
  isMinion: boolean;
  isTotem?: boolean;
  activeTotemLimit?: number;
  hasReservation: boolean;
  showAverage: boolean;
  totalDps: number;
  combinedDps: number;
  hitAverage: number;
  critChance: number;
  critMultiplier: number;
  speed: number;
  hitSpeed?: number;
  hitChance: number;
  igniteDps: number;
  bleedDps: number;
  poisonDps: number;
  totalDotDps: number;
  damageBreakdown?: ActiveSkillDamageBreakdown;
  manaCost: number;
  manaPerSecondCost: number;
  lifeCost: number;
  lifePerSecondCost: number;
  esCost: number;
  rageCost: number;
  spiritReserved: number;
  spiritReservedPercent: number;
  manaReserved: number;
  manaReservedPercent: number;
  lifeReserved: number;
  lifeReservedPercent: number;
  cooldown: number;
  duration: number;
  aoeRadiusMetres: number;
  projectileCount: number;
  curseDelay: number;
  supportNames: string[];
  supportNamesZhTw?: string[];
  description?: string;
  descriptionZhTw?: string;
  tagString?: string;
  tagsZhTw?: string[];
  statLines?: string[];
  statLinesZhTw?: string[];
  qualityStatLines?: string[];
  qualityStatLinesZhTw?: string[];
}

export interface SkillGroupState {
  index: number;
  enabled: boolean;
  label: string;
  mainActiveSkill: number;
  slot?: string;
  source?: string;
  set1?: boolean;
  set2?: boolean;
  set3?: boolean;
  weaponSetLocked?: boolean;
  weaponSetForcedBoth?: boolean;
  activeWeaponSet?: 1 | 2 | 3;
  includeInFullDPS?: boolean;
  groupCount?: number;
  gems: GemState[];
  activeSkills?: ActiveSkillCalcDetails[];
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
  radiusIndex?: number;
  radiusInner?: number;
  radiusOuter?: number;
  radiusLabel?: string;
  radiusColor?: string;
  fromNothingKeystones?: Array<{ nodeId: number; name: string }>;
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

export type EnemyBossPreset = 'None' | 'Boss' | 'Pinnacle' | 'Uber';

export interface BuildConfigState {
  enemyIsBoss: EnemyBossPreset;
  enemyLevel?: number;
  usePowerCharges: boolean;
  overridePowerCharges?: number;
  useFrenzyCharges: boolean;
  overrideFrenzyCharges?: number;
  useEnduranceCharges: boolean;
  overrideEnduranceCharges?: number;
  conditionCritRecently: boolean;
  conditionKilledRecently: boolean;
  conditionBeenHitRecently: boolean;
  conditionLeeching: boolean;
  conditionLowLife: boolean;
  conditionFullLife: boolean;
  conditionFullEnergyShield: boolean;
  multiplierNearbyEnemies?: number;
  conditionEnemyShocked: boolean;
  conditionShockEffect?: number;
  conditionEnemyChilled: boolean;
  conditionEnemyFrozen: boolean;
  conditionEnemyIgnited: boolean;
  conditionEnemyBleeding: boolean;
  conditionEnemyPoisoned: boolean;
  conditionEnemyIntimidated: boolean;
  conditionEnemyUnnerved: boolean;
  conditionEnemyCoveredInAsh: boolean;
  conditionEnemyFireExposure: boolean;
  conditionEnemyColdExposure: boolean;
  conditionEnemyLightningExposure: boolean;
  customMods: string;
}

export interface NodePowerItem {
  id: number;
  dist: number;
  dpsDelta: number;
  dpsDeltaPct: number;
  ehpDelta: number;
  ehpDeltaPct: number;
  dpsPerPointPct: number;
  ehpPerPointPct: number;
  lifeDelta: number;
  esDelta: number;
}

export interface NodePowerResult {
  ok: boolean;
  error?: string;
  durationMs: number;
  maxDist: number;
  baseDps: number;
  baseEhp: number;
  evaluatedCount: number;
  nodes: NodePowerItem[];
}

export interface AnointRankItem {
  id: number;
  name: string;
  nameZhTw?: string;
  dpsDelta: number;
  dpsDeltaPct: number;
  ehpDelta: number;
  ehpDeltaPct: number;
  lifeDelta: number;
  esDelta: number;
  stats: string[];
  statsZhTw?: string[];
  recipe?: string[];
  recipeZhTw?: string[];
}

export interface AnointRankResult {
  ok: boolean;
  error?: string;
  durationMs: number;
  baseDps: number;
  baseEhp: number;
  currentAnointName?: string;
  currentAnointNameZhTw?: string;
  evaluatedCount: number;
  byDps: AnointRankItem[];
  byEhp: AnointRankItem[];
}

export interface DamageTypeMultiplierStage {
  type: 'Physical' | 'Fire' | 'Cold' | 'Lightning' | 'Chaos';
  baseMin: number;
  baseMax: number;
  summedMin: number;
  summedMax: number;
  incPct: number;
  moreMult: number;
  hitAvg: number;
  combinedAvg: number;
}

export interface MarginalGainItem {
  key: string;
  label: string;
  category: 'offence' | 'defence';
  dpsDeltaPct: number;
  ehpDeltaPct: number;
}

export interface DamageAnalysisResult {
  ok: boolean;
  error?: string;
  durationMs: number;
  skillName: string;
  skillNameZhTw?: string;
  overall: {
    combinedDps: number;
    totalDps: number;
    totalDotDps: number;
    averageHit: number;
    critChance: number;
    critMultiplier: number;
    critEffect: number;
    hitChance: number;
    speed: number;
    speedIncPct: number;
    speedMoreMult: number;
    dpsMultiplier: number;
  };
  stages: DamageTypeMultiplierStage[];
  marginalGains: MarginalGainItem[];
  hints: string[];
}

export interface ItemCompareResult {
  ok: boolean;
  error?: string;
  durationMs: number;
  slotName: string;
  candidateLabel?: string;
  offence: OffenceStats;
  defence: DefenceStats;
}

export interface PassivePointBudget {
  regularUsed: number;
  sharedUsed: number;
  weaponSet1Used: number;
  weaponSet2Used: number;
  weaponSet3Used?: number;
  ascUsed: number;
  secondaryAscUsed: number;
  questPointsMax: number;
  extraPoints: number;
  extraWeaponSetPoints: number;
  maxRegularPoints: number;
  maxWeaponSetPoints: number;
  maxAscPoints: number;
}

export interface BuildState {
  className: string;
  classNameZhTw?: string;
  ascendClassName: string;
  ascendClassNameZhTw?: string;
  level: number;
  mainSocketGroup: number;
  activeWeaponSet?: 1 | 2 | 3;
  defaultWeaponSet?: 1 | 2 | 3;
  weaponSetCount?: 2 | 3;
  useSecondWeaponSet?: boolean;
  currentAnointName?: string;
  config?: BuildConfigState;
  tree: {
    nodes: number[];
    weaponSet1Nodes: number[];
    weaponSet2Nodes: number[];
    weaponSet3Nodes?: number[];
    alternateStartNodes?: number[];
    disconnectedAllowedNodes?: number[];
    freeAllocatedNodes?: number[];
    passivePoints?: PassivePointBudget;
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
  mainActiveSkill?: { groupIndex: number; activeIndex: number };
  setSkillWeaponSet?: { groupIndex: number; set1: boolean; set2: boolean; set3?: boolean };
  setSkillFullDps?: { groupIndex: number; includeInFullDPS?: boolean; groupCount?: number };
  anointAmulet?: { notableName: string | null };
  activeWeaponSet?: 1 | 2 | 3;
  config?: Partial<BuildConfigState>;
  tree?: {
    nodes: number[];
    weaponSet1Nodes?: number[];
    weaponSet2Nodes?: number[];
    weaponSet3Nodes?: number[];
  };
  toggleGroup?: { groupIndex: number; enabled: boolean };
  toggleGem?: { groupIndex: number; gemIndex: number; enabled: boolean };
  updateGem?: { groupIndex: number; gemIndex: number; level?: number; quality?: number; nameSpec?: string };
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
  importMeta?: {
    sourceFormat: 'build' | 'xml' | 'pob_code' | 'url' | 'share';
    buildName?: string;
    characterName?: string;
    league?: string;
    warnings?: string[];
  };
}

export interface ShareBuildMeta {
  code: string;
  title: string;
  createdAt: string;
  views: number;
  className: string;
  classNameZhTw?: string;
  ascendClassName: string;
  ascendClassNameZhTw?: string;
  level: number;
  mainSkillName?: string;
  mainSkillNameZhTw?: string;
  totalDps: number;
  effectiveHitPool: number;
}

export type BuildHistorySource =
  | 'build'
  | 'xml'
  | 'pob_code'
  | 'url'
  | 'share'
  | 'sample'
  | 'blank'
  | 'snapshot';

export interface BuildHistorySummary {
  id: string;
  title: string;
  sourceFormat: BuildHistorySource;
  className: string;
  classNameZhTw?: string;
  ascendClassName: string;
  ascendClassNameZhTw?: string;
  level: number;
  mainSkillName?: string;
  mainSkillNameZhTw?: string;
  totalDps: number;
  effectiveHitPool: number;
  nodeCount: number;
  skillCount: number;
  itemCount: number;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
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
  isFreeAllocate?: boolean;
  isMultipleChoiceOption?: boolean;
  ascendancyName?: string;
  classesStart?: string[];
  classesStartZhTw?: string[];
  startAttributeLabelZhTw?: string;
  options?: Record<string, TreeNodeOptionView>;
  stats: TreeStatLine[];
  recipe?: string[];
  recipeZhTw?: string[];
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
  tier?: number;
  gemFamily?: string;
  naturalMaxLevel?: number;
  variantId?: string;
  gameId?: string;
  icon?: string;
  descriptionZhTw?: string;
  tagsZhTw?: string[];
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

export interface ItemBaseMeta {
  id?: string;
  name: string;
  nameZhTw: string;
  type: string;
  subType?: string;
  socketLimit: number;
  tags: string[];
  spellElementRestriction?: 'fire' | 'cold' | 'lightning' | 'chaos' | 'physical';
  isRuneforged?: boolean;
  maxPrefixes?: number;
  maxSuffixes?: number;
  implicit?: string;
  implicitZhTw?: string;
  grantedSkillName?: string;
  grantedSkillDescZhTw?: string;
  req?: {
    level?: number;
    str?: number;
    dex?: number;
    int?: number;
  };
  armourSummary?: {
    armour?: number;
    evasion?: number;
    energyShield?: number;
    ward?: number;
    blockChance?: number;
  };
  weaponSummary?: {
    physicalMin?: number;
    physicalMax?: number;
    critChance?: number;
    attackRate?: number;
  };
  icon?: string;
  validSlots: string[];
}

export type CraftModSource = 'explicit' | 'desecrated' | 'corrupted';
export type CraftModAffixType = 'Prefix' | 'Suffix' | 'Corrupted';

export interface CraftModRangeSpec {
  lineIndex: number;
  min: number;
  max: number;
  isFloat: boolean;
}

export interface CraftModTier {
  id: string;
  tierLabel: string;
  affix: string;
  affixType: CraftModAffixType;
  source: CraftModSource;
  level: number;
  group: string;
  linesEn: string[];
  linesZhTw: string[];
  ranges: CraftModRangeSpec[];
}

export interface CraftModFamily {
  familyId: string;
  source: CraftModSource;
  affixType: CraftModAffixType;
  group: string;
  modTags: string[];
  displayZhTw: string;
  displayEn: string;
  maxLevel: number;
  tiers: CraftModTier[];
}

export interface ItemModPoolResponse {
  ok: boolean;
  base: ItemBaseMeta;
  families: CraftModFamily[];
}
