import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Lock, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import type {
  CraftModFamily,
  CraftModTier,
  EquippedItemState,
  ItemBaseMeta,
  ItemModPoolResponse
} from '@poe2-planner/shared';
import { fetchItemModPool } from '../api';
import {
  expandCnQueryToTerms,
  formatTerm,
  matchesExpandedTerms,
  type TermScriptMode
} from '../utils/search';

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

  // 未选用瓦尔基底词缀时，保留基底本身固有固定词缀（取最大值）
  if (corruptedSelected.length === 0 && base.implicit) {
    const cleanImplicit = base.implicit.replace(
      /\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g,
      (_, _a: string, bStr: string) => bStr
    );
    implicitLines.push(cleanImplicit);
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
  const [selectedBaseName, setSelectedBaseName] = useState<string>('');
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

  // 槽位变更时优先匹配当前槽位穿戴装备的基底，否则默认选取最高阶常规基底
  useEffect(() => {
    if (slotBases.length === 0) {
      setSelectedBaseName('');
      return;
    }
    const equippedBase = activeSlotState?.id && activeSlotState.id > 0
      ? slotBases.find((b) => b.name.toLowerCase() === (activeSlotState.baseName || '').toLowerCase())
      : undefined;
    const stillValid = slotBases.find((b) => b.name === selectedBaseName);
    if (equippedBase) {
      setSelectedBaseName(equippedBase.name);
    } else if (!stillValid) {
      setSelectedBaseName(slotBases[0].name);
    }
  }, [selectedSlot, slotBases, activeSlotState?.baseName, activeSlotState?.id]);

  // 切换基底时加载真实合法词缀池，并严格剔除不再合法的已选词条
  useEffect(() => {
    if (!selectedBaseName) {
      setModPool(null);
      return;
    }
    let active = true;
    setPoolError('');
    setPruneNotice('');

    const cached = poolCacheRef.current.get(selectedBaseName);
    const applyPool = (res: ItemModPoolResponse) => {
      if (!active) return;
      setModPool(res);
      const famMap = new Map(res.families.map((f) => [f.familyId, f]));
      setSelectedMods((prev) => {
        if (prev.length === 0) return prev;
        const kept: SelectedCraftMod[] = [];
        let removedCount = 0;
        for (const item of prev) {
          const nextFam = famMap.get(item.familyId);
          if (!nextFam) {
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
            `已切换至「${formatTerm(res.base.nameZhTw, termMode) || res.base.name}」，自动移除 ${removedCount} 条不适用于该基底的词条`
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
    void fetchItemModPool(selectedBaseName)
      .then((res) => {
        poolCacheRef.current.set(selectedBaseName, res);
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
  }, [selectedBaseName]);

  const filteredBases = useMemo(() => {
    const terms = expandCnQueryToTerms(baseQuery);
    if (terms.length === 0) return slotBases;
    return slotBases.filter((b) =>
      matchesExpandedTerms(
        `${b.nameZhTw} ${b.name} ${b.subType ?? ''} ${b.implicitZhTw ?? ''} ${b.implicit ?? ''}`,
        terms
      )
    );
  }, [slotBases, baseQuery]);

  const currentBase = useMemo(
    () => slotBases.find((b) => b.name === selectedBaseName) ?? modPool?.base ?? null,
    [slotBases, selectedBaseName, modPool]
  );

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
    if (family.affixType === 'Prefix' && prefixCount >= 3) return;
    if (family.affixType === 'Suffix' && suffixCount >= 3) return;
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
      {/* 1. 基底与物等设置卡 */}
      <div className="border border-[#252922] bg-[#111310] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#FFB800] flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5" />
            装备基底（仅「{selectedSlotLabel}」可用，共 {slotBases.length} 种）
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

        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1.5 bg-[#0B0C0A] border border-[#252922] px-2 py-1 flex-1 min-w-0">
            <Search className="w-3 h-3 text-[#8E9587] shrink-0" />
            <input
              type="text"
              value={baseQuery}
              onChange={(e) => setBaseQuery(e.target.value)}
              placeholder="筛选底材（简/繁/英文）..."
              className="w-full bg-transparent text-[11px] text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none"
            />
          </div>
          <select
            value={selectedBaseName}
            onChange={(e) => setSelectedBaseName(e.target.value)}
            className="flex-[1.5] min-w-0 bg-[#0B0C0A] border border-[#252922] px-2 py-1 text-[11px] text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
          >
            {filteredBases.map((b) => (
              <option key={b.name} value={b.name}>
                {formatTerm(b.nameZhTw, termMode) || b.name} ({b.name})
                {b.req?.level ? ` · Lv${b.req.level}` : ''}
              </option>
            ))}
          </select>
        </div>

        {currentBase && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-[#8E9587] pt-0.5">
            <span className="px-1.5 py-0.5 bg-[#171A15] border border-[#252922] text-[#E6E8E3]">
              {currentBase.type}
              {currentBase.subType ? ` · ${currentBase.subType}` : ''}
            </span>
            {currentBase.implicit && (
              <span className="text-[#93C5FD]">
                固有基底：{formatTerm(currentBase.implicitZhTw || currentBase.implicit, termMode)}
              </span>
            )}
            {modPool && (
              <span className="ml-auto text-[#00E676]">
                已锁定合法词缀池：{modPool.families.length} 族
              </span>
            )}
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
                prefixCount >= 3
                  ? 'border-[#FFB800] text-[#FFB800] bg-[#1F1A0E]'
                  : 'border-[#252922] text-[#8E9587] bg-[#171A15]'
              }`}
            >
              前缀 {prefixCount}/3
            </span>
            <span
              className={`px-1.5 py-0.5 border text-[10px] ${
                suffixCount >= 3
                  ? 'border-[#FFB800] text-[#FFB800] bg-[#1F1A0E]'
                  : 'border-[#252922] text-[#8E9587] bg-[#171A15]'
              }`}
            >
              后缀 {suffixCount}/3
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
                ((family.affixType === 'Prefix' && prefixCount >= 3) ||
                  (family.affixType === 'Suffix' && suffixCount >= 3) ||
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
