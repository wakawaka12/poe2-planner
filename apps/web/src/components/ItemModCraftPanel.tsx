import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2
} from 'lucide-react';
import type {
  CraftModFamily,
  CraftModTier,
  EquippedItemState,
  ItemBaseMeta,
  ItemModPoolResponse
} from '@poe2-planner/shared';
import { fetchItemModPool } from '../api';
import { toProxiedIconUrl } from '../utils/equipment';
import {
  expandCnQueryToTerms,
  formatTerm,
  matchesExpandedTerms,
  type TermScriptMode
} from '../utils/search';

const BASE_TYPE_LABELS_ZH: Record<string, string> = {
  Wand: '法杖',
  Staff: '長杖',
  Sceptre: '權杖',
  Bow: '弓',
  Crossbow: '十字弓',
  Spear: '長矛',
  Talisman: '魔符',
  'One Hand Mace': '單手錘',
  'Two Hand Mace': '雙手錘',
  'One Hand Sword': '單手劍',
  'Two Hand Sword': '雙手劍',
  'One Hand Axe': '單手斧',
  'Two Hand Axe': '雙手斧',
  Claw: '爪',
  Dagger: '匕首',
  Flail: '連枷',
  Focus: '法器',
  Shield: '盾牌',
  Quiver: '箭袋',
  'Body Armour': '胸甲',
  Helmet: '頭部',
  Gloves: '手套',
  Boots: '鞋子',
  Ring: '戒指',
  Amulet: '項鍊',
  Belt: '腰帶',
  Flask: '藥劑',
  Charm: '護符'
};

const ARMOUR_SUBTYPE_LABELS_ZH: Record<string, string> = {
  Armour: '純護甲',
  Evasion: '純閃避',
  'Energy Shield': '純能量護盾',
  'Armour/Evasion': '護甲/閃避',
  'Armour/Energy Shield': '護甲/護盾',
  'Evasion/Energy Shield': '閃避/護盾',
  'Armour/Evasion/Energy Shield': '全能護甲'
};

const ELEMENT_RESTRICTION_META: Record<
  NonNullable<ItemBaseMeta['spellElementRestriction']>,
  { label: string; cls: string }
> = {
  fire: { label: '僅限火焰法術詞綴', cls: 'border-[#7C2D12] bg-[#24130C] text-[#FB923C]' },
  cold: { label: '僅限冰冷法術詞綴', cls: 'border-[#164E63] bg-[#0B1E26] text-[#38BDF8]' },
  lightning: { label: '僅限閃電法術詞綴', cls: 'border-[#713F12] bg-[#231B0A] text-[#FACC15]' },
  chaos: { label: '僅限混沌法術詞綴', cls: 'border-[#581C87] bg-[#1E1029] text-[#C084FC]' },
  physical: { label: '僅限物理法術詞綴', cls: 'border-[#3F3F46] bg-[#18181B] text-[#D4D4D8]' }
};

function getBaseKey(b: ItemBaseMeta): string {
  return b.id ?? b.name;
}

function getBaseTypeLabel(type: string, termMode: TermScriptMode): string {
  const zh = BASE_TYPE_LABELS_ZH[type] ?? type;
  return formatTerm(zh, termMode);
}

function getSubTypeLabel(subType: string | undefined, termMode: TermScriptMode): string {
  if (!subType) return '';
  const zh = ARMOUR_SUBTYPE_LABELS_ZH[subType] ?? subType;
  return formatTerm(zh, termMode);
}

function formatBaseStatsLine(b: ItemBaseMeta, termMode: TermScriptMode): string {
  const parts: string[] = [];
  if (b.armourSummary) {
    const a = b.armourSummary;
    if (a.armour) parts.push(`${formatTerm('護甲', termMode)} ${a.armour}`);
    if (a.evasion) parts.push(`${formatTerm('閃避', termMode)} ${a.evasion}`);
    if (a.energyShield) parts.push(`${formatTerm('能量護盾', termMode)} ${a.energyShield}`);
    if (a.ward) parts.push(`${formatTerm('結界', termMode)} ${a.ward}`);
    if (a.blockChance) parts.push(`${formatTerm('格擋', termMode)} ${a.blockChance}%`);
  }
  if (b.weaponSummary) {
    const w = b.weaponSummary;
    if (w.physicalMin || w.physicalMax) {
      parts.push(`${formatTerm('物傷', termMode)} ${w.physicalMin ?? 0}-${w.physicalMax ?? 0}`);
    }
    if (w.critChance) parts.push(`${formatTerm('暴擊', termMode)} ${w.critChance}%`);
    if (w.attackRate) parts.push(`${formatTerm('攻速', termMode)} ${w.attackRate}`);
  }
  return parts.join(' · ');
}

function getPrimaryDefenseScore(b: ItemBaseMeta): number {
  if (b.armourSummary) {
    return (
      (b.armourSummary.energyShield ?? 0) * 3 +
      (b.armourSummary.armour ?? 0) +
      (b.armourSummary.evasion ?? 0) +
      (b.armourSummary.ward ?? 0) * 2
    );
  }
  if (b.weaponSummary) {
    return (
      (((b.weaponSummary.physicalMin ?? 0) + (b.weaponSummary.physicalMax ?? 0)) / 2) *
      (b.weaponSummary.attackRate ?? 1)
    );
  }
  return b.req?.level ?? 0;
}

interface SelectedCraftMod {
  familyId: string;
  family: CraftModFamily;
  tier: CraftModTier;
  values: number[];
}

interface ItemModCraftPanelProps {
  selectedSlot: string;
  selectedSlotLabel: string;
  activeSlotState?: EquippedItemState;
  itemBases: ItemBaseMeta[];
  xml?: string;
  loading: boolean;
  comparing: boolean;
  termMode: TermScriptMode;
  onCompareCandidate: (title: string, rawText: string) => Promise<void> | void;
  onEquipCrafted: (rawText: string) => void;
}

type SourceFilter = 'all' | 'Prefix' | 'Suffix' | 'desecrated' | 'corrupted';

interface CategoryPreset {
  id: string;
  label: string;
  match: (f: CraftModFamily) => boolean;
}

const CATEGORY_PRESETS: CategoryPreset[] = [
  { id: 'all', label: '全部', match: () => true },
  {
    id: 'damage',
    label: '伤害',
    match: (f) =>
      f.modTags.some((t) =>
        ['damage', 'elemental_damage', 'physical_damage', 'chaos_damage', 'caster_damage'].includes(
          t
        )
      ) || /damage|added .* damage/i.test(f.displayEn)
  },
  {
    id: 'caster',
    label: '法术',
    match: (f) =>
      f.modTags.some((t) => ['caster', 'caster_damage', 'caster_critical', 'caster_speed'].includes(t)) ||
      /spell/i.test(f.displayEn)
  },
  {
    id: 'attack',
    label: '攻击',
    match: (f) =>
      f.modTags.includes('attack') || /\battack\b|accuracy/i.test(f.displayEn)
  },
  {
    id: 'critical',
    label: '暴击',
    match: (f) =>
      f.modTags.some((t) => t.includes('critical')) || /critical/i.test(f.displayEn)
  },
  {
    id: 'defences',
    label: '防御',
    match: (f) =>
      f.modTags.some((t) =>
        ['defences', 'armour', 'evasion', 'energy_shield', 'block'].includes(t)
      ) || /armour|evasion|energy shield|block/i.test(f.displayEn)
  },
  {
    id: 'resource',
    label: '生命/魔力/精魂',
    match: (f) =>
      f.modTags.some((t) => ['resource', 'life', 'mana'].includes(t)) ||
      /maximum life|maximum mana|spirit/i.test(f.displayEn)
  },
  {
    id: 'resistance',
    label: '抗性',
    match: (f) =>
      f.modTags.some((t) => t.includes('resistance')) || /resistance/i.test(f.displayEn)
  },
  {
    id: 'attribute',
    label: '属性',
    match: (f) =>
      f.modTags.includes('attribute') || /strength|dexterity|intelligence|all attributes/i.test(f.displayEn)
  },
  {
    id: 'speed',
    label: '速度',
    match: (f) =>
      f.modTags.some((t) => t.includes('speed')) || /speed/i.test(f.displayEn)
  },
  {
    id: 'gem',
    label: '技能等级',
    match: (f) =>
      f.modTags.includes('gem') || /level of all .* skills/i.test(f.displayEn)
  },
  {
    id: 'minion',
    label: '召唤',
    match: (f) =>
      f.modTags.some((t) => t.includes('minion')) || /minion/i.test(f.displayEn)
  }
];

function renderModLinesWithValues(lines: string[], values: number[]): string[] {
  let cursor = 0;
  return lines.map((line) =>
    line.replace(/\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g, () => {
      const val = values[cursor++];
      return val !== undefined ? String(val) : '0';
    })
  );
}

function clampRollValue(val: number, min: number, max: number, isFloat: boolean): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const clamped = Math.min(hi, Math.max(lo, val));
  return isFloat ? Math.round(clamped * 100) / 100 : Math.round(clamped);
}

function defaultMaxValuesForTier(tier: CraftModTier): number[] {
  return tier.ranges.map((r) => clampRollValue(Math.max(r.min, r.max), r.min, r.max, r.isFloat));
}

export function buildCraftedItemRawText(params: {
  base: ItemBaseMeta;
  itemLevel: number;
  quality: number;
  selectedMods: SelectedCraftMod[];
}): string {
  const { base, itemLevel, quality, selectedMods } = params;
  const implicitLines: string[] = [];
  const explicitLines: string[] = [];
  let isCorrupted = false;

  const corruptedSelected = selectedMods.filter((m) => m.family.source === 'corrupted');
  for (const mod of corruptedSelected) {
    isCorrupted = true;
    const filled = renderModLinesWithValues(mod.tier.linesEn, mod.values);
    implicitLines.push(...filled);
  }

  // 未选用瓦尔基底词缀时，保留基底本身固有固定词缀（取最大值，按换行拆分以保证 Implicits 行数准确）
  if (corruptedSelected.length === 0 && base.implicit) {
    const rawLines = base.implicit
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (const rawLine of rawLines) {
      let line = rawLine;
      const varMatch = line.match(/^\{variant:(\d+)\}(.*)$/);
      if (varMatch) {
        if (varMatch[1] !== '1') continue;
        line = varMatch[2].trim();
      }
      if (!line) continue;
      const cleanLine = line.replace(
        /\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g,
        (_, _a: string, bStr: string) => bStr
      );
      implicitLines.push(cleanLine);
    }
  }

  for (const mod of selectedMods) {
    if (mod.family.source === 'corrupted') continue;
    const filled = renderModLinesWithValues(mod.tier.linesEn, mod.values);
    for (const line of filled) {
      explicitLines.push(mod.family.source === 'desecrated' ? `{desecrated}${line}` : line);
    }
  }

  const lines: string[] = [
    'Rarity: RARE',
    `Crafted ${base.name}`,
    base.name,
    `Quality: ${Math.max(0, Math.min(30, Math.round(quality)))}`,
    `Item Level: ${Math.max(1, Math.min(100, Math.round(itemLevel)))}`,
    `Implicits: ${implicitLines.length}`,
    ...implicitLines,
    ...explicitLines
  ];
  if (isCorrupted) {
    lines.push('Corrupted');
  }
  return lines.join('\n');
}

export function ItemModCraftPanel({
  selectedSlot,
  selectedSlotLabel,
  activeSlotState,
  itemBases,
  xml,
  loading,
  comparing,
  termMode,
  onCompareCandidate,
  onEquipCrafted
}: ItemModCraftPanelProps) {
  const slotBases = useMemo(() => {
    return itemBases
      .filter((b) => b.validSlots.includes(selectedSlot))
      .sort((a, b) => (b.req?.level ?? 0) - (a.req?.level ?? 0) || a.name.localeCompare(b.name));
  }, [itemBases, selectedSlot]);

  const [baseQuery, setBaseQuery] = useState('');
  const [basePickerOpen, setBasePickerOpen] = useState(false);
  const [selectedBaseType, setSelectedBaseType] = useState<string>('all');
  const [selectedSubType, setSelectedSubType] = useState<string>('all');
  const [runeforgedMode, setRuneforgedMode] = useState<'all' | 'hide' | 'only'>('hide');
  const [baseSortBy, setBaseSortBy] = useState<'level' | 'stat'>('level');
  const [selectedBaseKey, setSelectedBaseKey] = useState<string>('');
  const [itemLevel, setItemLevel] = useState<number>(82);
  const [quality, setQuality] = useState<number>(20);

  const poolCacheRef = useRef<Map<string, ItemModPoolResponse>>(new Map());
  const [modPool, setModPool] = useState<ItemModPoolResponse | null>(null);
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolError, setPoolError] = useState('');
  const [pruneNotice, setPruneNotice] = useState('');

  const [selectedMods, setSelectedMods] = useState<SelectedCraftMod[]>([]);
  const [modQuery, setModQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // 槽位变更时重置过滤器并优先匹配当前槽位穿戴装备的基底
  useEffect(() => {
    setBasePickerOpen(false);
    setSelectedBaseType('all');
    setSelectedSubType('all');
    setBaseQuery('');

    if (slotBases.length === 0) {
      setRuneforgedMode('hide');
      setSelectedBaseKey('');
      return;
    }
    const equippedBase =
      activeSlotState?.id && activeSlotState.id > 0
        ? slotBases.find(
            (b) => b.name.toLowerCase() === (activeSlotState.baseName || '').toLowerCase()
          )
        : undefined;
    setRuneforgedMode(equippedBase?.isRuneforged ? 'all' : 'hide');
    const stillValid = slotBases.find((b) => getBaseKey(b) === selectedBaseKey);
    if (equippedBase) {
      setSelectedBaseKey(getBaseKey(equippedBase));
    } else if (!stillValid) {
      const preferredDefault = slotBases.find((b) => !b.isRuneforged) ?? slotBases[0];
      setSelectedBaseKey(getBaseKey(preferredDefault));
    }
  }, [selectedSlot, slotBases, activeSlotState?.baseName, activeSlotState?.id]);

  // 切换基底时加载真实合法词缀池，并严格剔除不再合法或超出前后缀上限的已选词条
  useEffect(() => {
    if (!selectedBaseKey) {
      setModPool(null);
      return;
    }
    let active = true;
    setPoolError('');
    setPruneNotice('');

    const cached = poolCacheRef.current.get(selectedBaseKey);
    const applyPool = (res: ItemModPoolResponse) => {
      if (!active) return;
      setModPool(res);
      const maxP = res.base.maxPrefixes ?? 3;
      const maxS = res.base.maxSuffixes ?? 3;
      const famMap = new Map(res.families.map((f) => [f.familyId, f]));
      setSelectedMods((prev) => {
        if (prev.length === 0) return prev;
        const kept: SelectedCraftMod[] = [];
        let pUsed = 0;
        let sUsed = 0;
        let removedCount = 0;
        for (const item of prev) {
          const nextFam = famMap.get(item.familyId);
          if (!nextFam) {
            removedCount += 1;
            continue;
          }
          if (nextFam.affixType === 'Prefix' && pUsed >= maxP) {
            removedCount += 1;
            continue;
          }
          if (nextFam.affixType === 'Suffix' && sUsed >= maxS) {
            removedCount += 1;
            continue;
          }
          const matchedTier =
            nextFam.tiers.find((t) => t.id === item.tier.id) ??
            nextFam.tiers.find((t) => t.level <= itemLevel) ??
            nextFam.tiers[0];
          if (!matchedTier) {
            removedCount += 1;
            continue;
          }
          if (nextFam.affixType === 'Prefix') pUsed += 1;
          if (nextFam.affixType === 'Suffix') sUsed += 1;
          kept.push({
            familyId: nextFam.familyId,
            family: nextFam,
            tier: matchedTier,
            values:
              matchedTier.id === item.tier.id
                ? item.values
                : defaultMaxValuesForTier(matchedTier)
          });
        }
        if (removedCount > 0) {
          setPruneNotice(
            `已切换至「${formatTerm(res.base.nameZhTw, termMode) || res.base.name}」，自动移除 ${removedCount} 条不适用于该基底或超出词缀上限的词条`
          );
        }
        return kept;
      });
    };

    if (cached) {
      applyPool(cached);
      return () => {
        active = false;
      };
    }

    setPoolLoading(true);
    void fetchItemModPool(selectedBaseKey)
      .then((res) => {
        poolCacheRef.current.set(selectedBaseKey, res);
        applyPool(res);
      })
      .catch((err: Error) => {
        if (active) setPoolError(err.message);
      })
      .finally(() => {
        if (active) setPoolLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedBaseKey]);

  const baseTypeOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of slotBases) {
      counts.set(b.type, (counts.get(b.type) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);
  }, [slotBases]);

  const subTypeOptions = useMemo(() => {
    const pool =
      selectedBaseType === 'all'
        ? slotBases
        : slotBases.filter((b) => b.type === selectedBaseType);
    const counts = new Map<string, number>();
    for (const b of pool) {
      if (b.subType) counts.set(b.subType, (counts.get(b.subType) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([subType, count]) => ({ subType, count }));
  }, [slotBases, selectedBaseType]);

  const hasAnyRuneforged = useMemo(
    () => slotBases.some((b) => b.isRuneforged),
    [slotBases]
  );

  const filteredBases = useMemo(() => {
    const terms = expandCnQueryToTerms(baseQuery);
    const explicitlySearchingRuneforged = /符[锻鍛]|结界|結界|runeforged|ward/i.test(baseQuery);
    const list = slotBases.filter((b) => {
      if (selectedBaseType !== 'all' && b.type !== selectedBaseType) return false;
      if (selectedSubType !== 'all' && b.subType !== selectedSubType) return false;
      if (runeforgedMode === 'hide' && !explicitlySearchingRuneforged && b.isRuneforged) {
        return false;
      }
      if (runeforgedMode === 'only' && !b.isRuneforged) return false;
      if (terms.length > 0) {
        const hay = `${b.nameZhTw} ${b.name} ${getBaseTypeLabel(b.type, 'zh-TW')} ${getSubTypeLabel(b.subType, 'zh-TW')} ${b.implicitZhTw ?? ''} ${b.implicit ?? ''} ${b.grantedSkillDescZhTw ?? ''}`;
        if (!matchesExpandedTerms(hay, terms)) return false;
      }
      return true;
    });
    if (baseSortBy === 'stat') {
      return [...list].sort(
        (a, b) =>
          getPrimaryDefenseScore(b) - getPrimaryDefenseScore(a) ||
          (b.req?.level ?? 0) - (a.req?.level ?? 0)
      );
    }
    return list;
  }, [slotBases, selectedBaseType, selectedSubType, runeforgedMode, baseQuery, baseSortBy]);

  const currentBase = useMemo(
    () => slotBases.find((b) => getBaseKey(b) === selectedBaseKey) ?? modPool?.base ?? null,
    [slotBases, selectedBaseKey, modPool]
  );

  const maxPrefixes = currentBase?.maxPrefixes ?? 3;
  const maxSuffixes = currentBase?.maxSuffixes ?? 3;
  const prefixCount = selectedMods.filter((m) => m.family.affixType === 'Prefix').length;
  const suffixCount = selectedMods.filter((m) => m.family.affixType === 'Suffix').length;
  const corruptedCount = selectedMods.filter((m) => m.family.affixType === 'Corrupted').length;
  const usedGroups = useMemo(
    () => new Set(selectedMods.map((m) => m.family.group)),
    [selectedMods]
  );
  const selectedFamilyIds = useMemo(
    () => new Set(selectedMods.map((m) => m.familyId)),
    [selectedMods]
  );

  const activeCategory =
    CATEGORY_PRESETS.find((c) => c.id === categoryFilter) ?? CATEGORY_PRESETS[0];

  const availableFamilies = useMemo(() => {
    const all = modPool?.families ?? [];
    const terms = expandCnQueryToTerms(modQuery);

    return all.filter((f) => {
      // 至少存在一个满足当前 iLvl 的档位
      if (!f.tiers.some((t) => t.level <= itemLevel)) return false;

      if (sourceFilter === 'Prefix' && f.affixType !== 'Prefix') return false;
      if (sourceFilter === 'Suffix' && f.affixType !== 'Suffix') return false;
      if (sourceFilter === 'desecrated' && f.source !== 'desecrated') return false;
      if (sourceFilter === 'corrupted' && f.source !== 'corrupted') return false;

      if (!activeCategory.match(f)) return false;

      if (terms.length > 0) {
        const hay = `${f.displayZhTw} ${f.displayEn} ${f.group} ${f.tiers.map((t) => t.affix).join(' ')} ${f.modTags.join(' ')}`;
        if (!matchesExpandedTerms(hay, terms)) return false;
      }
      return true;
    });
  }, [modPool, modQuery, sourceFilter, activeCategory, itemLevel]);

  const craftedRawText = useMemo(() => {
    if (!currentBase) return '';
    return buildCraftedItemRawText({
      base: currentBase,
      itemLevel,
      quality,
      selectedMods
    });
  }, [currentBase, itemLevel, quality, selectedMods]);

  const handleAddFamily = (family: CraftModFamily) => {
    const validTiers = family.tiers.filter((t) => t.level <= itemLevel);
    const tier = validTiers[0];
    if (!tier) return;
    if (family.affixType === 'Prefix' && prefixCount >= maxPrefixes) return;
    if (family.affixType === 'Suffix' && suffixCount >= maxSuffixes) return;
    if (family.affixType === 'Corrupted' && corruptedCount >= 1) return;
    if (usedGroups.has(family.group)) return;

    setSelectedMods((prev) => [
      ...prev,
      {
        familyId: family.familyId,
        family,
        tier,
        values: defaultMaxValuesForTier(tier)
      }
    ]);
  };

  const handleChangeTier = (familyId: string, nextTierId: string) => {
    setSelectedMods((prev) =>
      prev.map((m) => {
        if (m.familyId !== familyId) return m;
        const nextTier = m.family.tiers.find((t) => t.id === nextTierId);
        if (!nextTier) return m;
        return {
          ...m,
          tier: nextTier,
          values: defaultMaxValuesForTier(nextTier)
        };
      })
    );
  };

  const handleChangeRollValue = (familyId: string, rangeIdx: number, rawVal: number) => {
    setSelectedMods((prev) =>
      prev.map((m) => {
        if (m.familyId !== familyId) return m;
        const spec = m.tier.ranges[rangeIdx];
        if (!spec) return m;
        const nextValues = [...m.values];
        nextValues[rangeIdx] = clampRollValue(rawVal, spec.min, spec.max, spec.isFloat);
        return { ...m, values: nextValues };
      })
    );
  };

  const handleMaxRoll = (familyId: string) => {
    setSelectedMods((prev) =>
      prev.map((m) =>
        m.familyId === familyId ? { ...m, values: defaultMaxValuesForTier(m.tier) } : m
      )
    );
  };

  if (slotBases.length === 0) {
    return (
      <div className="border border-[#252922] bg-[#111310] p-4 text-xs text-[#8E9587]">
        当前槽位「{selectedSlotLabel}」暂无可用的可打造装备基底。
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      {/* 1. 基底与物等设置卡（分层可视化选择器） */}
      <div className="border border-[#252922] bg-[#111310] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#FFB800] flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5" />
            装备基底（{slotBases.length} 件可选）
          </span>
          <div className="flex items-center gap-2 text-[11px] text-[#8E9587]">
            <label className="flex items-center gap-1">
              <span>物等</span>
              <input
                type="number"
                min={1}
                max={100}
                value={itemLevel}
                onChange={(e) =>
                  setItemLevel(Math.max(1, Math.min(100, Number(e.target.value) || 82)))
                }
                className="w-12 bg-[#0B0C0A] border border-[#252922] px-1.5 py-0.5 text-[#E6E8E3] text-center focus:outline-none focus:border-[#FFB800]"
              />
            </label>
            <label className="flex items-center gap-1">
              <span>品质</span>
              <input
                type="number"
                min={0}
                max={30}
                value={quality}
                onChange={(e) =>
                  setQuality(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                }
                className="w-11 bg-[#0B0C0A] border border-[#252922] px-1.5 py-0.5 text-[#E6E8E3] text-center focus:outline-none focus:border-[#FFB800]"
              />
            </label>
          </div>
        </div>

        {/* 当前选中基底摘要卡 */}
        {currentBase && (
          <div className="border border-[#2D3329] bg-[#0B0C0A] p-2 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                {toProxiedIconUrl(currentBase.icon) && (
                  <img
                    src={toProxiedIconUrl(currentBase.icon)}
                    alt=""
                    className="w-9 h-9 object-contain bg-[#141713] border border-[#252922] p-0.5 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-[#E6E8E3]">
                      {formatTerm(currentBase.nameZhTw, termMode) || currentBase.name}
                    </span>
                    <span className="text-[10px] text-[#7D8577]">{currentBase.name}</span>
                    {currentBase.req?.level && (
                      <span className="text-[10px] text-[#8E9587]">
                        · Lv{currentBase.req.level}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-wrap text-[10px]">
                    <span className="px-1.5 py-0.5 bg-[#171A15] border border-[#252922] text-[#E6E8E3]">
                      {getBaseTypeLabel(currentBase.type, termMode)}
                      {currentBase.subType
                        ? ` · ${getSubTypeLabel(currentBase.subType, termMode)}`
                        : ''}
                    </span>
                    {currentBase.isRuneforged && (
                      <span className="px-1.5 py-0.5 border border-[#1E4A52] bg-[#0E1E22] text-[#00E5FF]">
                        {formatTerm('符鍛（含結界）', termMode)}
                      </span>
                    )}
                    {currentBase.spellElementRestriction ? (
                      <span
                        className={`px-1.5 py-0.5 border ${
                          ELEMENT_RESTRICTION_META[currentBase.spellElementRestriction].cls
                        }`}
                      >
                        {formatTerm(
                          ELEMENT_RESTRICTION_META[currentBase.spellElementRestriction].label,
                          termMode
                        )}
                      </span>
                    ) : (
                      (currentBase.type === 'Wand' || currentBase.type === 'Staff') && (
                        <span className="px-1.5 py-0.5 border border-[#254231] bg-[#0F1E16] text-[#00E676]">
                          全系法术词缀通用
                        </span>
                      )
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBasePickerOpen((v) => !v)}
                className={`px-2 py-1 text-[11px] border shrink-0 flex items-center gap-1 cursor-pointer ${
                  basePickerOpen
                    ? 'border-[#FFB800] bg-[#1F1A0E] text-[#FFB800]'
                    : 'border-[#363C31] bg-[#171A15] text-[#FFB800] hover:border-[#FFB800]'
                }`}
              >
                <span>{basePickerOpen ? '收起' : '更换基底'}</span>
                {basePickerOpen ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            </div>

            {formatBaseStatsLine(currentBase, termMode) && (
              <div className="text-[10px] text-[#A8B0A0]">
                {formatBaseStatsLine(currentBase, termMode)}
              </div>
            )}

            <div className="flex items-start justify-between gap-2 pt-1 border-t border-[#171A15] text-[10px]">
              <div className="min-w-0 flex-1 space-y-0.5">
                {currentBase.implicit ? (
                  (currentBase.implicitZhTw || currentBase.implicit)
                    .split('\n')
                    .map((line, i) => (
                      <div key={i} className="text-[#93C5FD] leading-snug">
                        {i === 0 ? '固有基底：' : '　　　　　'}
                        {formatTerm(line, termMode)}
                      </div>
                    ))
                ) : (
                  <div className="text-[#5A6055]">无固有基底词缀</div>
                )}
                {currentBase.grantedSkillDescZhTw && (
                  <div className="text-[#8EA8A8] leading-snug">
                    自带技能说明：{formatTerm(currentBase.grantedSkillDescZhTw, termMode)}
                  </div>
                )}
              </div>
              {modPool && (
                <span className="text-[#00E676] ml-auto shrink-0">
                  合法词缀：{modPool.families.length} 族
                </span>
              )}
            </div>
          </div>
        )}

        {/* 可展开的分层可视化基底挑选面板 */}
        {basePickerOpen && (
          <div className="border border-[#363C31] bg-[#0B0C0A] p-2 space-y-2">
            {/* 第一层：大类与防御子类型过滤胶囊 */}
            {baseTypeOptions.length > 1 && (
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBaseType('all');
                    setSelectedSubType('all');
                  }}
                  className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                    selectedBaseType === 'all'
                      ? 'border-[#FFB800] bg-[#1F1A0E] text-[#FFB800] font-medium'
                      : 'border-[#252922] bg-[#141713] text-[#8E9587] hover:text-[#E6E8E3]'
                  }`}
                >
                  全部大类 ({slotBases.length})
                </button>
                {baseTypeOptions.map((opt) => (
                  <button
                    key={opt.type}
                    type="button"
                    onClick={() => {
                      setSelectedBaseType(opt.type);
                      setSelectedSubType('all');
                    }}
                    className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                      selectedBaseType === opt.type
                        ? 'border-[#FFB800] bg-[#1F1A0E] text-[#FFB800] font-medium'
                        : 'border-[#252922] bg-[#141713] text-[#8E9587] hover:text-[#E6E8E3]'
                    }`}
                  >
                    {getBaseTypeLabel(opt.type, termMode)} ({opt.count})
                  </button>
                ))}
              </div>
            )}

            {(subTypeOptions.length > 1 || hasAnyRuneforged) && (
              <div className="flex flex-wrap items-center gap-1">
                {subTypeOptions.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSelectedSubType('all')}
                      className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                        selectedSubType === 'all'
                          ? 'border-[#00E676] bg-[#0F1E16] text-[#00E676]'
                          : 'border-[#1E221B] bg-[#111310] text-[#7D8577] hover:text-[#E6E8E3]'
                      }`}
                    >
                      全防具类型
                    </button>
                    {subTypeOptions.map((opt) => (
                      <button
                        key={opt.subType}
                        type="button"
                        onClick={() => setSelectedSubType(opt.subType)}
                        className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                          selectedSubType === opt.subType
                            ? 'border-[#00E676] bg-[#0F1E16] text-[#00E676]'
                            : 'border-[#1E221B] bg-[#111310] text-[#7D8577] hover:text-[#E6E8E3]'
                        }`}
                      >
                        {getSubTypeLabel(opt.subType, termMode)} ({opt.count})
                      </button>
                    ))}
                  </>
                )}
                {hasAnyRuneforged && (
                  <button
                    type="button"
                    onClick={() =>
                      setRuneforgedMode((m) =>
                        m === 'all' ? 'hide' : m === 'hide' ? 'only' : 'all'
                      )
                    }
                    className={`ml-auto px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                      runeforgedMode === 'all'
                        ? 'border-[#252922] bg-[#111310] text-[#8E9587]'
                        : 'border-[#00E5FF]/60 bg-[#0E1E22] text-[#00E5FF]'
                    }`}
                  >
                    {runeforgedMode === 'hide'
                      ? '常规底材（已隐藏符锻）'
                      : runeforgedMode === 'all'
                        ? '全部底材（含符锻）'
                        : '仅看符锻（结界）'}
                  </button>
                )}
              </div>
            )}

            {/* 第二层：关键词搜索与排序 */}
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-1.5 bg-[#111310] border border-[#252922] px-2 py-1 flex-1 min-w-0">
                <Search className="w-3 h-3 text-[#8E9587] shrink-0" />
                <input
                  type="text"
                  value={baseQuery}
                  onChange={(e) => setBaseQuery(e.target.value)}
                  placeholder="搜底材名 / 防御类型 / 固有词缀（如 火抗 / 魔力吸取）..."
                  className="w-full bg-transparent text-[11px] text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setBaseSortBy((s) => (s === 'level' ? 'stat' : 'level'))}
                className="px-2 py-1 text-[10px] border border-[#252922] bg-[#141713] text-[#8E9587] hover:text-[#FFB800] cursor-pointer shrink-0"
              >
                {baseSortBy === 'level' ? '按等级 ↓' : '按主属性 ↓'}
              </button>
            </div>

            {/* 第三层：可视化基底卡片列表 */}
            <div className="max-h-[250px] overflow-y-auto divide-y divide-[#171A15] border border-[#22271E]">
              {filteredBases.length === 0 ? (
                <div className="p-3 text-center text-[11px] text-[#5A6055]">
                  没有匹配的基底，请放宽上方筛选条件。
                </div>
              ) : (
                filteredBases.map((b) => {
                  const key = getBaseKey(b);
                  const isActive = key === selectedBaseKey;
                  const statsText = formatBaseStatsLine(b, termMode);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setSelectedBaseKey(key);
                        setBasePickerOpen(false);
                      }}
                      className={`w-full text-left px-2 py-1.5 flex items-start gap-2 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#1D190E] border-l-2 border-l-[#FFB800]'
                          : 'hover:bg-[#141713]'
                      }`}
                    >
                      {toProxiedIconUrl(b.icon) && (
                        <img
                          src={toProxiedIconUrl(b.icon)}
                          alt=""
                          loading="lazy"
                          className="w-8 h-8 object-contain bg-[#111310] border border-[#22271E] p-0.5 shrink-0 mt-0.5"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <span
                              className={`text-[11px] font-medium ${
                                isActive ? 'text-[#FFB800]' : 'text-[#E6E8E3]'
                              }`}
                            >
                              {formatTerm(b.nameZhTw, termMode) || b.name}
                            </span>
                            <span className="text-[10px] text-[#5A6055]">{b.name}</span>
                          </div>
                          <span className="text-[10px] text-[#8E9587] shrink-0">
                            {b.req?.level ? `Lv${b.req.level}` : 'Lv1'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 flex-wrap text-[9px]">
                          <span className="px-1 py-0.2 bg-[#171A15] border border-[#252922] text-[#9DA596]">
                            {getBaseTypeLabel(b.type, termMode)}
                            {b.subType ? ` · ${getSubTypeLabel(b.subType, termMode)}` : ''}
                          </span>
                          {b.isRuneforged && (
                            <span className="px-1 border border-[#1E4A52] bg-[#0E1E22] text-[#00E5FF]">
                              符锻
                            </span>
                          )}
                          {b.spellElementRestriction && (
                            <span
                              className={`px-1 border ${
                                ELEMENT_RESTRICTION_META[b.spellElementRestriction].cls
                              }`}
                            >
                              {formatTerm(
                                ELEMENT_RESTRICTION_META[b.spellElementRestriction].label,
                                termMode
                              )}
                            </span>
                          )}
                          {statsText && <span className="text-[#A8B0A0]">{statsText}</span>}
                        </div>
                        {b.implicit && (
                          <div className="space-y-0.5 pt-0.5">
                            {(b.implicitZhTw || b.implicit).split('\n').map((line, idx) => (
                              <div key={idx} className="text-[10px] text-[#93C5FD] leading-snug">
                                {idx === 0 ? '基底：' : ''}
                                {formatTerm(line, termMode)}
                              </div>
                            ))}
                          </div>
                        )}
                        {b.grantedSkillDescZhTw && (
                          <div className="text-[10px] text-[#8EA8A8] line-clamp-2 leading-snug">
                            技能效果：{formatTerm(b.grantedSkillDescZhTw, termMode)}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {pruneNotice && (
          <div className="text-[11px] text-[#FFB800] bg-[#1F1A0E] border border-[#4A3B14] px-2 py-1">
            {pruneNotice}
          </div>
        )}
        {poolError && (
          <div className="text-[11px] text-[#FF3B30] bg-[#241212] border border-[#FF3B30] px-2 py-1">
            {poolError}
          </div>
        )}
      </div>

      {/* 2. 已选词条装配台（前3 / 后3 / 瓦尔1） */}
      <div className="border border-[#252922] bg-[#111310] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="font-semibold text-[#E6E8E3]">已选词条</span>
            <span
              className={`px-1.5 py-0.5 border text-[10px] ${
                prefixCount >= maxPrefixes
                  ? 'border-[#FFB800] text-[#FFB800] bg-[#1F1A0E]'
                  : 'border-[#252922] text-[#8E9587] bg-[#171A15]'
              }`}
            >
              前缀 {prefixCount}/{maxPrefixes}
            </span>
            <span
              className={`px-1.5 py-0.5 border text-[10px] ${
                suffixCount >= maxSuffixes
                  ? 'border-[#FFB800] text-[#FFB800] bg-[#1F1A0E]'
                  : 'border-[#252922] text-[#8E9587] bg-[#171A15]'
              }`}
            >
              后缀 {suffixCount}/{maxSuffixes}
            </span>
            {corruptedCount > 0 && (
              <span className="px-1.5 py-0.5 border border-[#FF3B30]/60 text-[#FF3B30] bg-[#241212] text-[10px]">
                瓦尔基底 {corruptedCount}/1
              </span>
            )}
          </div>
          {selectedMods.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedMods([])}
              className="text-[10px] text-[#8E9587] hover:text-[#FF3B30] flex items-center gap-0.5 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              清空
            </button>
          )}
        </div>

        {selectedMods.length === 0 ? (
          <div className="text-[11px] text-[#5A6055] border border-dashed border-[#252922] p-2.5 text-center">
            从下方市集词条池选择合法词条，模拟理想满 Roll 或对比不同词缀组合收益
          </div>
        ) : (
          <div className="space-y-1.5">
            {selectedMods.map((item) => {
              const validTiers = item.family.tiers.filter((t) => t.level <= itemLevel);
              const filledZh = renderModLinesWithValues(item.tier.linesZhTw, item.values);
              return (
                <div
                  key={item.familyId}
                  className="border border-[#252922] bg-[#0E100D] p-2 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                        <span
                          className={`text-[9px] px-1 py-0.5 border ${
                            item.family.affixType === 'Corrupted'
                              ? 'border-[#FF3B30]/50 text-[#FF3B30] bg-[#241212]'
                              : item.family.source === 'desecrated'
                                ? 'border-[#3A284A] text-[#C89BFF] bg-[#191220]'
                                : item.family.affixType === 'Prefix'
                                  ? 'border-[#284266] text-[#93C5FD] bg-[#101824]'
                                  : 'border-[#254231] text-[#00E676] bg-[#0F1E16]'
                          }`}
                        >
                          {item.family.source === 'desecrated'
                            ? `渎灵${item.family.affixType === 'Prefix' ? '前' : '后'}`
                            : item.family.affixType === 'Corrupted'
                              ? '瓦尔基底'
                              : item.family.affixType === 'Prefix'
                                ? '前缀'
                                : '后缀'}
                        </span>
                        <span className="text-[11px] text-[#E6E8E3] leading-snug">
                          {filledZh.map((ln) => formatTerm(ln, termMode)).join(' · ')}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#5A6055] truncate">
                        {renderModLinesWithValues(item.tier.linesEn, item.values).join(' · ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMods((prev) =>
                          prev.filter((m) => m.familyId !== item.familyId)
                        )
                      }
                      className="text-[#8E9587] hover:text-[#FF3B30] p-0.5 cursor-pointer shrink-0"
                      title="移除此词条"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Tier 选择与数值区间调整 */}
                  <div className="flex items-center flex-wrap gap-1.5 pt-1 border-t border-[#191D16]">
                    <select
                      value={item.tier.id}
                      onChange={(e) => handleChangeTier(item.familyId, e.target.value)}
                      className="bg-[#141713] border border-[#252922] px-1.5 py-0.5 text-[10px] text-[#FFB800] focus:outline-none focus:border-[#FFB800]"
                    >
                      {(validTiers.length > 0 ? validTiers : item.family.tiers).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.tierLabel} · iLvl {t.level}
                          {t.ranges[0] ? ` (${t.ranges[0].min}-${t.ranges[0].max})` : ''}
                        </option>
                      ))}
                    </select>

                    {item.tier.ranges.map((spec, rIdx) => (
                      <label
                        key={rIdx}
                        className="flex items-center gap-1 text-[10px] text-[#8E9587] bg-[#141713] border border-[#252922] px-1.5 py-0.5"
                      >
                        <span>
                          {spec.min}~{spec.max}:
                        </span>
                        <input
                          type="number"
                          step={spec.isFloat ? '0.1' : '1'}
                          min={Math.min(spec.min, spec.max)}
                          max={Math.max(spec.min, spec.max)}
                          value={item.values[rIdx] ?? spec.max}
                          onChange={(e) =>
                            handleChangeRollValue(
                              item.familyId,
                              rIdx,
                              Number(e.target.value)
                            )
                          }
                          className="w-12 bg-[#0B0C0A] border border-[#252922] px-1 text-[#E6E8E3] text-center focus:outline-none focus:border-[#FFB800]"
                        />
                      </label>
                    ))}

                    {item.tier.ranges.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleMaxRoll(item.familyId)}
                        className="ml-auto px-1.5 py-0.5 text-[10px] border border-[#363C31] text-[#00E676] hover:border-[#00E676] cursor-pointer"
                      >
                        满Roll
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            disabled={comparing || !craftedRawText || !xml}
            onClick={() =>
              currentBase &&
              void onCompareCandidate(
                `打造 ${formatTerm(currentBase.nameZhTw, termMode) || currentBase.name}`,
                craftedRawText
              )
            }
            className="px-3 py-1.5 text-xs bg-[#171A15] border border-[#FFB800]/60 text-[#FFB800] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer flex items-center gap-1"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            {comparing ? '对比中...' : '对比收益'}
          </button>
          <button
            type="button"
            disabled={loading || !craftedRawText}
            onClick={() => craftedRawText && onEquipCrafted(craftedRawText)}
            className="flex-1 py-1.5 text-xs font-medium bg-[#00E676] text-[#0B0C0A] hover:bg-[#19f089] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
          >
            <Check className="w-3.5 h-3.5" />
            穿戴到「{selectedSlotLabel}」并重算
          </button>
        </div>
      </div>

      {/* 3. 市集风词条筛选与候选词条列表 */}
      <div className="border border-[#252922] bg-[#111310] p-2.5 space-y-2">
        <div className="flex items-center gap-2 bg-[#0B0C0A] border border-[#252922] px-2.5 py-1.5">
          <Search className="w-3.5 h-3.5 text-[#8E9587] shrink-0" />
          <input
            type="text"
            value={modQuery}
            onChange={(e) => setModQuery(e.target.value)}
            placeholder="市集词条筛选：法术等级 / 爆伤 / 护盾 / 移动速度 / 精魂..."
            className="flex-1 bg-transparent text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none"
          />
          <span className="text-[10px] text-[#8E9587] shrink-0">
            {poolLoading ? '加载中...' : `${availableFamilies.length} 组合法`}
          </span>
        </div>

        {/* 词缀位与来源过滤 */}
        <div className="flex flex-wrap gap-1">
          {(
            [
              { id: 'all', label: '全部位置' },
              { id: 'Prefix', label: '前缀' },
              { id: 'Suffix', label: '后缀' },
              { id: 'desecrated', label: '渎灵词缀' },
              { id: 'corrupted', label: '瓦尔基底' }
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSourceFilter(s.id)}
              className={`px-2 py-0.5 text-[10px] border cursor-pointer ${
                sourceFilter === s.id
                  ? 'border-[#FFB800] bg-[#1F1A0E] text-[#FFB800] font-medium'
                  : 'border-[#252922] bg-[#141713] text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* 属性大类快捷标签 */}
        <div className="flex flex-wrap gap-1">
          {CATEGORY_PRESETS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryFilter(cat.id)}
              className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                categoryFilter === cat.id
                  ? 'border-[#00E676] bg-[#0F1E16] text-[#00E676]'
                  : 'border-[#1E221B] bg-[#0E100D] text-[#7D8577] hover:text-[#E6E8E3]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* 合法词条候选清单 */}
        <div className="max-h-[340px] overflow-y-auto divide-y divide-[#1A1D17] border border-[#252922] bg-[#0B0C0A]">
          {poolLoading ? (
            <div className="p-4 text-center text-[#8E9587]">正在根据基底标签过滤官方词缀池...</div>
          ) : availableFamilies.length === 0 ? (
            <div className="p-4 text-center text-[#5A6055]">
              当前过滤条件下无适用于该基底的合法词条。
            </div>
          ) : (
            availableFamilies.slice(0, 80).map((family) => {
              const validTiers = family.tiers.filter((t) => t.level <= itemLevel);
              const bestTier = validTiers[0];
              const alreadySelected = selectedFamilyIds.has(family.familyId);
              const groupBlocked = !alreadySelected && usedGroups.has(family.group);
              const slotFull =
                !alreadySelected &&
                ((family.affixType === 'Prefix' && prefixCount >= maxPrefixes) ||
                  (family.affixType === 'Suffix' && suffixCount >= maxSuffixes) ||
                  (family.affixType === 'Corrupted' && corruptedCount >= 1));
              const disabled = alreadySelected || groupBlocked || slotFull || !bestTier;

              return (
                <div
                  key={family.familyId}
                  className="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-[#131611]"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[9px] px-1 py-0.5 border shrink-0 ${
                          family.affixType === 'Corrupted'
                            ? 'border-[#FF3B30]/50 text-[#FF3B30] bg-[#241212]'
                            : family.source === 'desecrated'
                              ? 'border-[#3A284A] text-[#C89BFF] bg-[#191220]'
                              : family.affixType === 'Prefix'
                                ? 'border-[#284266] text-[#93C5FD] bg-[#101824]'
                                : 'border-[#254231] text-[#00E676] bg-[#0F1E16]'
                        }`}
                      >
                        {family.source === 'desecrated'
                          ? `渎灵${family.affixType === 'Prefix' ? '前' : '后'}`
                          : family.affixType === 'Corrupted'
                            ? '瓦尔'
                            : family.affixType === 'Prefix'
                              ? '前'
                              : '后'}
                      </span>
                      <span className="text-[11px] text-[#E6E8E3]">
                        {formatTerm(family.displayZhTw, termMode)}
                      </span>
                      <span className="text-[10px] text-[#8E9587]">
                        · {validTiers.length}档 (T1 Lv{bestTier?.level ?? family.maxLevel})
                      </span>
                    </div>
                    <div className="text-[10px] text-[#5A6055] truncate">{family.displayEn}</div>
                  </div>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleAddFamily(family)}
                    className={`px-2 py-1 text-[10px] border shrink-0 flex items-center gap-0.5 ${
                      alreadySelected
                        ? 'border-[#00E676]/40 bg-[#0F1E16] text-[#00E676] opacity-70'
                        : disabled
                          ? 'border-[#252922] bg-[#141713] text-[#5A6055] cursor-not-allowed'
                          : 'border-[#363C31] bg-[#171A15] text-[#FFB800] hover:border-[#FFB800] cursor-pointer'
                    }`}
                  >
                    {alreadySelected ? (
                      '已添加'
                    ) : groupBlocked ? (
                      <>
                        <Lock className="w-2.5 h-2.5" />
                        互斥
                      </>
                    ) : slotFull ? (
                      '满额'
                    ) : (
                      <>
                        <Plus className="w-3 h-3" />
                        添加
                      </>
                    )}
                  </button>
                </div>
              );
            })
          )}
          {availableFamilies.length > 80 && (
            <div className="px-2.5 py-1.5 text-center text-[10px] text-[#8E9587] bg-[#111310]">
              仅展示前 80 条（共 {availableFamilies.length} 条），请输入关键词进一步精确搜索
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
