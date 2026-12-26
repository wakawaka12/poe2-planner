import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Shield,
  Sliders,
  Sparkles,
  Swords,
  Trash2
} from 'lucide-react';
import type {
  ActiveSkillCalcDetails,
  BuildMutations,
  BuildState,
  CalcResult,
  GemMetaItem,
  ItemCompareResult,
  ParsedItemResult,
  RuneMetaItem,
  SkillGroupState
} from '@poe2-planner/shared';
import { compareItemApi, parseZhTwItemApi } from '../api';
import { ConfigTabPanel } from './ConfigTabPanel';
import { ItemCompareCard } from './ItemCompareCard';
import {
  EXTRA_SLOT_LABELS_ZH,
  getModKindBadgeClass,
  getSlotDisplayName,
  getValidRunesForSlot,
  MOD_KIND_LABELS_ZH,
  pickBestTargetSlot,
  RARITY_LABELS_ZH,
  SLOT_LABELS_ZH,
  toProxiedIconUrl
} from '../utils/equipment';
import {
  expandCnQueryToTerms,
  formatTerm,
  matchesExpandedTerms,
  type TermScriptMode
} from '../utils/search';

interface LeftPanelProps {
  xml?: string;
  calc?: CalcResult | null;
  buildState: BuildState | null;
  gemsMeta: GemMetaItem[];
  runesMeta: RuneMetaItem[];
  loading: boolean;
  termMode: TermScriptMode;
  inspectedSkill?: { groupIndex: number; activeIndex: number } | null;
  onInspectSkill?: (sel: { groupIndex: number; activeIndex: number } | null) => void;
  onMutate: (mutations: BuildMutations) => void;
  onOpenJewelSocket: (nodeId: number) => void;
  onOpenEquipmentWorkbench?: () => void;
}

function formatCompactSkillNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  if (Math.abs(n) >= 100) return Math.round(n).toLocaleString('en-US');
  return n.toFixed(1).replace(/\.0$/, '');
}

function formatGroupSourceTag(source?: string): string | null {
  if (!source) return null;
  if (source.startsWith('Item:')) return '装备赋予';
  if (source.startsWith('Tree:')) return '天赋赋予';
  return '固有技能';
}

function pickDefaultActiveIndex(group: SkillGroupState): number {
  const list = group.activeSkills ?? [];
  if (list.length === 0) return 1;
  const preferred = list.find((a) => a.activeIndex === (group.mainActiveSkill || 1));
  if (preferred && (preferred.combinedDps > 0 || preferred.totalDps > 0 || list.length === 1)) {
    return preferred.activeIndex;
  }
  const effDps = (a: ActiveSkillCalcDetails) =>
    a.showAverage && a.totalDps > 0 ? a.totalDps : a.combinedDps || a.totalDps;
  const highestDps = [...list].sort((a, b) => effDps(b) - effDps(a))[0];
  return highestDps && (highestDps.combinedDps > 0 || highestDps.totalDps > 0)
    ? highestDps.activeIndex
    : (preferred?.activeIndex ?? list[0].activeIndex);
}

const DAMAGE_PARTS = [
  { key: 'physical', label: '物理', color: '#D1D5DB' },
  { key: 'fire', label: '火焰', color: '#F97316' },
  { key: 'cold', label: '冰冷', color: '#38BDF8' },
  { key: 'lightning', label: '闪电', color: '#FACC15' },
  { key: 'chaos', label: '混沌', color: '#C084FC' }
] as const;

function getSkillPrimaryChipLabel(act: ActiveSkillCalcDetails): {
  text: string;
  toneClass: string;
} {
  if (act.showAverage && act.combinedDps > 0) {
    return {
      text: `单次 ${formatCompactSkillNum(act.combinedDps)}`,
      toneClass: 'text-[#FFB800] border-[#4A3B14] bg-[#1F1A0E]'
    };
  }
  const dps = act.combinedDps > 0 ? act.combinedDps : act.totalDps;
  if (dps > 0) {
    return {
      text: `${formatCompactSkillNum(dps)} DPS`,
      toneClass: 'text-[#FFB800] border-[#4A3B14] bg-[#1F1A0E]'
    };
  }
  if (act.hitAverage > 0) {
    return {
      text: `${formatCompactSkillNum(act.hitAverage)} 均伤`,
      toneClass: 'text-[#FFB800] border-[#4A3B14] bg-[#1F1A0E]'
    };
  }
  if (act.spiritReserved > 0) {
    return {
      text: `精魂 -${Math.round(act.spiritReserved)}`,
      toneClass: 'text-[#4FD1C5] border-[#1F4A46] bg-[#102422]'
    };
  }
  if (act.spiritReservedPercent > 0) {
    return {
      text: `精魂 -${act.spiritReservedPercent.toFixed(0)}%`,
      toneClass: 'text-[#4FD1C5] border-[#1F4A46] bg-[#102422]'
    };
  }
  if (act.duration > 0) {
    return {
      text: `持续 ${act.duration.toFixed(1)}s`,
      toneClass: 'text-[#A8D5BA] border-[#283B2F] bg-[#131C16]'
    };
  }
  if (act.cooldown > 0) {
    return {
      text: `冷却 ${act.cooldown.toFixed(1)}s`,
      toneClass: 'text-[#A8D5BA] border-[#283B2F] bg-[#131C16]'
    };
  }
  if (act.aoeRadiusMetres > 0) {
    return {
      text: `范围 ${act.aoeRadiusMetres.toFixed(1)}m`,
      toneClass: 'text-[#A8D5BA] border-[#283B2F] bg-[#131C16]'
    };
  }
  return {
    text: '已激活',
    toneClass: 'text-[#8E9587] border-[#252922] bg-[#171A15]'
  };
}

const SAMPLE_ZHTW_RING = `物品種類: 戒指
稀有度: 稀有
烈陽之握
紫晶戒指
--------
物品等級: 82
--------
+13% 混沌抗性 (implicit)
--------
+160 最大生命
+42% 火焰抗性`;

export function LeftPanel({
  xml,
  calc,
  buildState,
  gemsMeta,
  runesMeta,
  loading,
  termMode,
  inspectedSkill,
  onInspectSkill,
  onMutate,
  onOpenJewelSocket,
  onOpenEquipmentWorkbench
}: LeftPanelProps) {
  const [tab, setTab] = useState<'skills' | 'items' | 'config'>('skills');

  // 技能搜索与详情展开状态
  const [addingToGroup, setAddingToGroup] = useState<number | null>(null);
  const [gemQuery, setGemQuery] = useState('');
  const [gemTierFilter, setGemTierFilter] = useState<'all' | 'active' | 1 | 2 | 3 | 4 | 5>('all');
  const [newGroupQuery, setNewGroupQuery] = useState('');
  const [expandedSkillGroups, setExpandedSkillGroups] = useState<Record<number, boolean>>({});
  const [selectedActiveByGroup, setSelectedActiveByGroup] = useState<Record<number, number>>({});
  const [expandedGems, setExpandedGems] = useState<Record<string, boolean>>({});

  // 装备粘贴解析、对比与符文编辑状态
  const [selectedSlot, setSelectedSlot] = useState<string>('Ring 2');
  const [expandedSlot, setExpandedSlot] = useState<string | null>(null);
  const [editingRunePicker, setEditingRunePicker] = useState<{
    slotName: string;
    socketIndex: number;
  } | null>(null);
  const [runeQuery, setRuneQuery] = useState('');
  const [extraSocketUnlocked, setExtraSocketUnlocked] = useState<Record<string, boolean>>({});
  const [pasteText, setPasteText] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedItemResult | null>(null);
  const [parseError, setParseError] = useState<string>('');
  const [slotDetectNote, setSlotDetectNote] = useState<string>('');
  const [comparing, setComparing] = useState(false);
  const [compareResult, setCompareResult] = useState<{
    title: string;
    rawText: string;
    result: ItemCompareResult;
  } | null>(null);

  const supportVariantsByFamily = useMemo(() => {
    const map = new Map<string, GemMetaItem[]>();
    for (const g of gemsMeta) {
      if (!g.isSupport) continue;
      const fam = (g.gemFamily || g.refName.replace(/\s+(I|II|III|IV|V)$/, '')).trim().toLowerCase();
      if (!fam) continue;
      const list = map.get(fam) ?? [];
      list.push(g);
      map.set(fam, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort(
        (a, b) =>
          (a.tier && a.tier > 0 ? a.tier : 99) - (b.tier && b.tier > 0 ? b.tier : 99) ||
          a.refName.localeCompare(b.refName)
      );
      map.set(k, list);
    }
    return map;
  }, [gemsMeta]);

  const gemMetaByRefLower = useMemo(() => {
    const m = new Map<string, GemMetaItem>();
    for (const g of gemsMeta) {
      m.set(g.refName.toLowerCase(), g);
    }
    return m;
  }, [gemsMeta]);

  const filteredGems = useMemo(() => {
    const terms = expandCnQueryToTerms(gemQuery);
    const pool = gemsMeta.filter((g) => {
      if (gemTierFilter === 'active') return !g.isSupport;
      if (typeof gemTierFilter === 'number') return g.isSupport && (g.tier ?? 0) === gemTierFilter;
      return true;
    });
    if (terms.length === 0) return pool.slice(0, 20);
    const out: GemMetaItem[] = [];
    for (const g of pool) {
      if (matchesExpandedTerms(`${g.nameZhTw} ${g.refName} ${g.category} T${g.tier ?? ''}`, terms)) {
        out.push(g);
        if (out.length >= 28) break;
      }
    }
    return out;
  }, [gemQuery, gemTierFilter, gemsMeta]);

  const filteredNewGroupGems = useMemo(() => {
    const terms = expandCnQueryToTerms(newGroupQuery);
    if (terms.length === 0) return [];
    return gemsMeta
      .filter(
        (g) => !g.isSupport && matchesExpandedTerms(`${g.nameZhTw} ${g.refName}`, terms)
      )
      .slice(0, 12);
  }, [newGroupQuery, gemsMeta]);

  const handleParseText = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setParsedPreview(null);
      setParseError('');
      setSlotDetectNote('');
      return;
    }
    setParsing(true);
    setParseError('');
    setSlotDetectNote('');
    try {
      const res = await parseZhTwItemApi(trimmed);
      const parsed = res.parsed;
      setParsedPreview(parsed);
      setCompareResult(null);

      const slotMap = new Map(
        (buildState?.items ?? []).map((it) => [it.slotName, it])
      );
      const hasThirdRing = slotMap.has('Ring 3');
      const hasThirdWeaponSet =
        (buildState?.weaponSetCount ?? 2) >= 3 ||
        slotMap.has('Weapon 1 Set 3') ||
        slotMap.has('Weapon 2 Set 3');
      const defaultWs: 1 | 2 | 3 =
        buildState?.defaultWeaponSet ?? (buildState?.useSecondWeaponSet ? 2 : 1);
      const decision = pickBestTargetSlot(
        parsed,
        selectedSlot,
        defaultWs,
        slotMap,
        hasThirdRing,
        hasThirdWeaponSet
      );
      if (parsed.isJewel) {
        setSlotDetectNote('检测到珠宝，请直接在中间天赋树点击空珠宝孔镶嵌。');
      } else if (decision.targetSlot && decision.autoSwitched) {
        setSelectedSlot(decision.targetSlot);
        const typeText =
          formatTerm(parsed.itemClassZhTw, termMode) ||
          parsed.resolvedBaseType ||
          parsed.baseNameEn;
        setSlotDetectNote(
          `已自动识别：${typeText} → ${formatTerm(getSlotDisplayName(decision.targetSlot), termMode)}`
        );
      } else if (decision.targetSlot) {
        const typeText =
          formatTerm(parsed.itemClassZhTw, termMode) ||
          parsed.resolvedBaseType ||
          parsed.baseNameEn;
        setSlotDetectNote(
          `已识别：${typeText}（${formatTerm(getSlotDisplayName(decision.targetSlot), termMode)}）`
        );
      }
    } catch (err) {
      setParseError((err as Error).message);
      setParsedPreview(null);
    } finally {
      setParsing(false);
    }
  };

  const handleEquipParsed = () => {
    if (!parsedPreview) return;
    setCompareResult(null);
    onMutate({
      equipItem: {
        slotName: selectedSlot || undefined,
        rawText: parsedPreview.englishItemText
      }
    });
  };

  const handleCompareParsed = async () => {
    if (!parsedPreview || !xml) return;
    setComparing(true);
    setParseError('');
    try {
      const res = await compareItemApi(
        xml,
        parsedPreview.englishItemText,
        selectedSlot || undefined
      );
      if (!res.ok) {
        setParseError(res.error || '装备对比计算失败');
      } else {
        setCompareResult({
          title:
            formatTerm(parsedPreview.nameZhTw || parsedPreview.baseNameZhTw, termMode) ||
            parsedPreview.baseNameEn,
          rawText: parsedPreview.englishItemText,
          result: res
        });
      }
    } catch (err) {
      setParseError((err as Error).message);
    } finally {
      setComparing(false);
    }
  };

  return (
    <aside className="w-full lg:w-[340px] shrink-0 bg-[#111310] lg:border-r border-[#252922] flex flex-col h-full overflow-hidden">
      {/* Tab 切换栏 */}
      <div className="grid grid-cols-3 border-b border-[#252922] shrink-0">
        <button
          type="button"
          onClick={() => setTab('skills')}
          className={`py-2.5 text-[11px] font-medium flex items-center justify-center gap-1 border-r border-[#252922] cursor-pointer ${
            tab === 'skills'
              ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
              : 'bg-[#111310] text-[#8E9587] hover:text-[#E6E8E3]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          技能 ({buildState?.skills.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setTab('items')}
          className={`py-2.5 text-[11px] font-medium flex items-center justify-center gap-1 border-r border-[#252922] cursor-pointer ${
            tab === 'items'
              ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
              : 'bg-[#111310] text-[#8E9587] hover:text-[#E6E8E3]'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          装备 ({buildState?.items.filter((i) => i.id > 0).length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setTab('config')}
          className={`py-2.5 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
            tab === 'config'
              ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
              : 'bg-[#111310] text-[#8E9587] hover:text-[#E6E8E3]'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          配置
        </button>
      </div>

      {/* 配置 Tab */}
      {tab === 'config' && (
        <div className="flex-1 overflow-y-auto p-3">
          <ConfigTabPanel config={buildState?.config} loading={loading} onMutate={onMutate} />
        </div>
      )}

      {/* 技能 Tab */}
      {tab === 'skills' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* 当前默认手持武器集（绑定“通用”的技能及辅助效果按此套装计算） */}
          {buildState && (
            <div className="bg-[#171A15] border border-[#252922] px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0">
                <div className="text-[#E6E8E3] font-medium">默认手持武器集</div>
                <div className="text-[10px] text-[#8E9587] truncate">
                  绑定「通用」的技能按此套装重算
                </div>
              </div>
              <div className="flex items-center bg-[#0B0C0A] border border-[#252922] shrink-0">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onMutate({ activeWeaponSet: 1 })}
                  className={`px-2 py-1 cursor-pointer flex items-center gap-1 ${
                    (buildState.defaultWeaponSet ?? (buildState.useSecondWeaponSet ? 2 : 1)) === 1
                      ? 'bg-[#241212] text-[#FF3B30] font-semibold'
                      : 'text-[#8E9587] hover:text-[#E6E8E3]'
                  }`}
                >
                  <span className="w-1.5 h-1.5 bg-[#FF3B30] shrink-0" />
                  一号手 I
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onMutate({ activeWeaponSet: 2 })}
                  className={`px-2 py-1 border-l border-[#252922] cursor-pointer flex items-center gap-1 ${
                    (buildState.defaultWeaponSet ?? (buildState.useSecondWeaponSet ? 2 : 1)) === 2
                      ? 'bg-[#0F1E16] text-[#00E676] font-semibold'
                      : 'text-[#8E9587] hover:text-[#E6E8E3]'
                  }`}
                >
                  <span className="w-1.5 h-1.5 bg-[#00E676] shrink-0" />
                  二号手 II
                </button>
                {(buildState.weaponSetCount ?? 2) >= 3 && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => onMutate({ activeWeaponSet: 3 })}
                    className={`px-2 py-1 border-l border-[#252922] cursor-pointer flex items-center gap-1 ${
                      (buildState.defaultWeaponSet ?? (buildState.useSecondWeaponSet ? 2 : 1)) === 3
                        ? 'bg-[#10202C] text-[#38BDF8] font-semibold'
                        : 'text-[#8E9587] hover:text-[#E6E8E3]'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 bg-[#38BDF8] shrink-0" />
                    三号手 III
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 快速新建主动技能组 */}
          <div className="bg-[#171A15] border border-[#252922] p-2.5">
            <div className="text-[11px] text-[#8E9587] mb-1.5">新增主动技能组（支持简搜繁）</div>
            <input
              type="text"
              value={newGroupQuery}
              onChange={(e) => setNewGroupQuery(e.target.value)}
              placeholder="输入简/繁/英文技能，如 电球 / 閃電箭..."
              className="w-full bg-[#0B0C0A] border border-[#252922] px-2 py-1 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
            />
            {filteredNewGroupGems.length > 0 && (
              <div className="mt-1.5 max-h-36 overflow-y-auto border border-[#252922] bg-[#0B0C0A] divide-y divide-[#1A1D17]">
                {filteredNewGroupGems.map((g) => (
                  <button
                    key={g.refName}
                    type="button"
                    disabled={loading}
                    title={g.descriptionZhTw ? formatTerm(g.descriptionZhTw, termMode) : undefined}
                    onClick={() => {
                      setNewGroupQuery('');
                      onMutate({ addSkillGroup: { gemNameSpec: g.refName } });
                    }}
                    className="w-full px-2 py-1.5 text-left text-xs hover:bg-[#171A15] cursor-pointer space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0 text-[#E6E8E3]">
                        {toProxiedIconUrl(g.icon) && (
                          <img
                            src={toProxiedIconUrl(g.icon)}
                            alt=""
                            loading="lazy"
                            className="w-4 h-4 object-contain shrink-0"
                          />
                        )}
                        <span className="truncate">{formatTerm(g.nameZhTw, termMode)}</span>
                      </span>
                      <span className="text-[10px] text-[#8E9587] shrink-0">{g.refName}</span>
                    </div>
                    {g.descriptionZhTw && (
                      <div className="text-[10px] text-[#7D8577] line-clamp-2 leading-snug pl-5">
                        {formatTerm(g.descriptionZhTw, termMode)}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!buildState?.skills.length ? (
            <div className="text-xs text-[#8E9587] p-3 border border-[#252922]">
              暂无技能组，请在上方搜索添加技能宝石。
            </div>
          ) : (
            buildState.skills.map((group) => {
              const isMain = buildState.mainSocketGroup === group.index;
              const sourceTag = formatGroupSourceTag(group.source);
              const activeList = group.activeSkills ?? [];
              const isDetailsOpen = !!expandedSkillGroups[group.index];
              const chosenActiveIdx =
                selectedActiveByGroup[group.index] ?? pickDefaultActiveIndex(group);
              const selectedAct =
                activeList.find((a) => a.activeIndex === chosenActiveIdx) ?? activeList[0] ?? null;

              return (
                <div
                  key={group.index}
                  className={`border bg-[#141713] ${
                    isMain
                      ? 'border-[#FFB800] border-l-2 border-l-[#FFB800]'
                      : 'border-[#252922]'
                  }`}
                >
                  <div className="px-2.5 py-2 border-b border-[#252922] flex items-center justify-between gap-2 bg-[#171A15]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={group.enabled}
                        disabled={loading}
                        onChange={(e) =>
                          onMutate({
                            toggleGroup: {
                              groupIndex: group.index,
                              enabled: e.target.checked
                            }
                          })
                        }
                        className="accent-[#FFB800] shrink-0"
                      />
                      <span className="text-xs font-medium text-[#E6E8E3] truncate">
                        {formatTerm(group.gems[0]?.nameZhTw, termMode) ||
                          group.gems[0]?.nameSpec ||
                          `技能组 #${group.index}`}
                      </span>
                      {sourceTag && (
                        <span className="text-[9px] px-1 py-0.5 border border-[#323A2E] text-[#8E9587] bg-[#111310] shrink-0">
                          {sourceTag}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={loading || !group.enabled}
                        title="计入多技能合并总输出 (Full DPS)"
                        onClick={() =>
                          onMutate({
                            setSkillFullDps: {
                              groupIndex: group.index,
                              includeInFullDPS: !group.includeInFullDPS
                            }
                          })
                        }
                        className={`text-[10px] px-1.5 py-0.5 border cursor-pointer disabled:opacity-40 ${
                          group.includeInFullDPS
                            ? 'bg-[#2C220B] border-[#FFB800] text-[#FFB800] font-semibold'
                            : 'bg-[#111310] border-[#363C31] text-[#8E9587] hover:text-[#FFB800]'
                        }`}
                      >
                        总伤
                      </button>
                      {group.includeInFullDPS && (
                        <div className="flex items-center border border-[#363C31] bg-[#111310] text-[10px]">
                          <button
                            type="button"
                            disabled={loading || (group.groupCount ?? 1) <= 1}
                            onClick={() =>
                              onMutate({
                                setSkillFullDps: {
                                  groupIndex: group.index,
                                  groupCount: Math.max(1, (group.groupCount ?? 1) - 1)
                                }
                              })
                            }
                            className="px-1 py-0.5 text-[#8E9587] hover:text-[#E6E8E3] disabled:opacity-40 cursor-pointer"
                            title="减少计入实例数量"
                          >
                            -
                          </button>
                          <span className="px-1 text-[#FFB800] font-mono">
                            ×{group.groupCount ?? 1}
                          </span>
                          <button
                            type="button"
                            disabled={loading || (group.groupCount ?? 1) >= 20}
                            onClick={() =>
                              onMutate({
                                setSkillFullDps: {
                                  groupIndex: group.index,
                                  groupCount: Math.min(20, (group.groupCount ?? 1) + 1)
                                }
                              })
                            }
                            className="px-1 py-0.5 text-[#8E9587] hover:text-[#E6E8E3] disabled:opacity-40 cursor-pointer"
                            title="增加计入实例数量（如多图腾 / 多释放）"
                          >
                            +
                          </button>
                        </div>
                      )}
                      {isMain ? (
                        <span className="text-[10px] px-1.5 py-0.5 bg-[#FFB800] text-[#0B0C0A] font-semibold">
                          主力计算
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => onMutate({ mainSocketGroup: group.index })}
                          className="text-[10px] px-1.5 py-0.5 border border-[#363C31] text-[#8E9587] hover:text-[#FFB800] hover:border-[#FFB800] cursor-pointer"
                        >
                          设为主力
                        </button>
                      )}
                      {activeList.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSkillGroups((prev) => ({
                              ...prev,
                              [group.index]: !prev[group.index]
                            }))
                          }
                          title="展开/收起技能详情"
                          className={`px-1.5 py-0.5 text-[10px] border flex items-center gap-0.5 cursor-pointer ${
                            isDetailsOpen
                              ? 'border-[#FFB800] text-[#FFB800] bg-[#1F1A0E]'
                              : 'border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] hover:border-[#363C31]'
                          }`}
                        >
                          <span>详情</span>
                          {isDetailsOpen ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setAddingToGroup(
                            addingToGroup === group.index ? null : group.index
                          )
                        }
                        title="添加宝石"
                        className="p-0.5 border border-[#252922] text-[#8E9587] hover:text-[#00E676] hover:border-[#00E676] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 武器集绑定栏（支持 一号手 / 二号手 / 三号手 / 通用 切换并触发 PoB2 重算） */}
                  <div className="px-2.5 py-1 border-b border-[#1D211A] bg-[#121511] flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-[#8E9587] shrink-0">
                      武器绑定
                      <span
                        className={`ml-1 ${
                          (group.activeWeaponSet ?? buildState.activeWeaponSet ?? 1) === 3
                            ? 'text-[#38BDF8]'
                            : (group.activeWeaponSet ?? buildState.activeWeaponSet ?? 1) === 2
                              ? 'text-[#00E676]'
                              : 'text-[#FF3B30]'
                        }`}
                      >
                        · 当前按
                        {(group.activeWeaponSet ?? buildState.activeWeaponSet ?? 1) === 3
                          ? '三号手'
                          : (group.activeWeaponSet ?? buildState.activeWeaponSet ?? 1) === 2
                            ? '二号手'
                            : '一号手'}
                        计算
                      </span>
                    </span>
                    {group.weaponSetLocked ? (
                      <span
                        title="武器自带技能，已锁定到对应武器集"
                        className={`px-1.5 py-0.5 border ${
                          group.set3 && group.set1 === false && group.set2 === false
                            ? 'border-[#38BDF8]/50 bg-[#10202C] text-[#38BDF8]'
                            : group.set2 && group.set1 === false
                              ? 'border-[#00E676]/50 bg-[#0F1E16] text-[#00E676]'
                              : 'border-[#FF3B30]/50 bg-[#241212] text-[#FF3B30]'
                        }`}
                      >
                        {group.set3 && group.set1 === false && group.set2 === false
                          ? '锁定三号手'
                          : group.set2 && group.set1 === false
                            ? '锁定二号手'
                            : '锁定一号手'}
                      </span>
                    ) : group.weaponSetForcedBoth ? (
                      <span
                        title="跨武器集持续保留效果，强制多套装生效"
                        className="px-1.5 py-0.5 border border-[#4A3B14] bg-[#1C180D] text-[#FFB800]"
                      >
                        多套装保留
                      </span>
                    ) : (
                      <div className="flex items-center bg-[#0B0C0A] border border-[#252922]">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            onMutate({
                              setSkillWeaponSet: {
                                groupIndex: group.index,
                                set1: true,
                                set2: false,
                                set3: false
                              }
                            })
                          }
                          title="绑定到一号手（红色武器与红线天赋）"
                          className={`px-1.5 py-0.5 cursor-pointer ${
                            group.set1 !== false && group.set2 === false && group.set3 === false
                              ? 'bg-[#241212] text-[#FF3B30] font-semibold'
                              : 'text-[#8E9587] hover:text-[#E6E8E3]'
                          }`}
                        >
                          一号手
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            onMutate({
                              setSkillWeaponSet: {
                                groupIndex: group.index,
                                set1: false,
                                set2: true,
                                set3: false
                              }
                            })
                          }
                          title="绑定到二号手（绿色武器与绿线天赋）"
                          className={`px-1.5 py-0.5 border-l border-[#252922] cursor-pointer ${
                            group.set1 === false && group.set2 !== false && group.set3 === false
                              ? 'bg-[#0F1E16] text-[#00E676] font-semibold'
                              : 'text-[#8E9587] hover:text-[#E6E8E3]'
                          }`}
                        >
                          二号手
                        </button>
                        {((buildState.weaponSetCount ?? 2) >= 3 ||
                          (group.set3 && group.set1 === false && group.set2 === false)) && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() =>
                              onMutate({
                                setSkillWeaponSet: {
                                  groupIndex: group.index,
                                  set1: false,
                                  set2: false,
                                  set3: true
                                }
                              })
                            }
                            title="绑定到三号手（蓝色武器与蓝线天赋）"
                            className={`px-1.5 py-0.5 border-l border-[#252922] cursor-pointer ${
                              group.set1 === false && group.set2 === false && group.set3 !== false
                                ? 'bg-[#10202C] text-[#38BDF8] font-semibold'
                                : 'text-[#8E9587] hover:text-[#E6E8E3]'
                            }`}
                          >
                            三号手
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            onMutate({
                              setSkillWeaponSet: {
                                groupIndex: group.index,
                                set1: true,
                                set2: true,
                                set3: true
                              }
                            })
                          }
                          title="所有武器集通用，跟随默认手持武器集计算"
                          className={`px-1.5 py-0.5 border-l border-[#252922] cursor-pointer ${
                            group.set1 !== false && group.set2 !== false && group.set3 !== false
                              ? 'bg-[#221D10] text-[#FFB800] font-semibold'
                              : 'text-[#8E9587] hover:text-[#E6E8E3]'
                          }`}
                        >
                          通用
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 实时数值摘要条：所有技能组直接可见 */}
                  {!group.enabled ? (
                    <div className="px-2.5 py-1 border-b border-[#1D211A] bg-[#111310] text-[10px] text-[#5A6055]">
                      已停用（勾选左侧复选框以启用计算）
                    </div>
                  ) : activeList.length > 0 ? (
                    <div className="px-2 py-1.5 border-b border-[#1D211A] bg-[#111310] flex flex-wrap items-center gap-1">
                      {activeList.map((act) => {
                        const chip = getSkillPrimaryChipLabel(act);
                        const isInspectedChip =
                          inspectedSkill?.groupIndex === group.index &&
                          inspectedSkill?.activeIndex === act.activeIndex;
                        const actLabel = formatTerm(act.nameZhTw, termMode) || act.name;
                        const showName =
                          activeList.length > 1 ||
                          act.name !== group.gems[0]?.nameSpec;
                        return (
                          <button
                            key={act.activeIndex}
                            type="button"
                            onClick={() => {
                              setExpandedSkillGroups((prev) => ({
                                ...prev,
                                [group.index]: true
                              }));
                              setSelectedActiveByGroup((prev) => ({
                                ...prev,
                                [group.index]: act.activeIndex
                              }));
                              onInspectSkill?.({
                                groupIndex: group.index,
                                activeIndex: act.activeIndex
                              });
                            }}
                            title="点击展开详情并在右侧属性面板详览"
                            className={`px-1.5 py-0.5 text-[10px] border flex items-center gap-1 cursor-pointer transition-colors ${
                              isInspectedChip
                                ? 'border-[#FFB800] ring-1 ring-[#FFB800]/40 bg-[#221D10] text-[#FFB800]'
                                : `${chip.toneClass} hover:border-[#5E6758]`
                            }`}
                          >
                            {showName && (
                              <span className="text-[#E6E8E3] truncate max-w-[96px]">
                                {actLabel}
                              </span>
                            )}
                            <span className="font-medium">{chip.text}</span>
                            {activeList.length === 1 && act.speed > 0 && (
                              <span className="text-[#8E9587]">
                                · {act.speed.toFixed(2)}/s
                              </span>
                            )}
                            {activeList.length === 1 && act.manaCost > 0 && (
                              <span className="text-[#60A5FA]">
                                · 魔力 {Math.round(act.manaCost)}
                              </span>
                            )}
                            {activeList.length === 1 && act.lifeCost > 0 && (
                              <span className="text-[#F87171]">
                                · 生命 {Math.round(act.lifeCost)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* 可展开完整计算详情抽屉 */}
                  {isDetailsOpen && selectedAct && (
                    <div className="p-2.5 border-b border-[#252922] bg-[#0E100D] space-y-2 text-[11px]">
                      {activeList.length > 1 && (
                        <div className="flex flex-wrap gap-1 pb-1.5 border-b border-[#1D211A]">
                          {activeList.map((act) => {
                            const activeTab = act.activeIndex === selectedAct.activeIndex;
                            return (
                              <button
                                key={act.activeIndex}
                                type="button"
                                onClick={() => {
                                  setSelectedActiveByGroup((prev) => ({
                                    ...prev,
                                    [group.index]: act.activeIndex
                                  }));
                                  onInspectSkill?.({
                                    groupIndex: group.index,
                                    activeIndex: act.activeIndex
                                  });
                                }}
                                className={`px-2 py-0.5 text-[10px] border cursor-pointer ${
                                  activeTab
                                    ? 'bg-[#FFB800] text-[#0B0C0A] border-[#FFB800] font-semibold'
                                    : 'bg-[#171A15] text-[#8E9587] border-[#252922] hover:text-[#E6E8E3]'
                                }`}
                              >
                                {formatTerm(act.nameZhTw, termMode) || act.name}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {selectedAct.triggeredBy && (
                        <div className="px-2 py-1 bg-[#181622] border border-[#3A3152] text-[10px] text-[#C4B5FD]">
                          由「
                          {formatTerm(selectedAct.triggeredByZhTw, termMode) ||
                            selectedAct.triggeredBy}
                          」触发
                        </div>
                      )}

                      {(selectedAct.descriptionZhTw ||
                        selectedAct.description ||
                        (selectedAct.tagsZhTw?.length ?? 0) > 0 ||
                        (selectedAct.statLinesZhTw?.length ?? 0) > 0) && (
                        <div className="p-2 bg-[#121511] border border-[#22271E] space-y-1.5">
                          {(selectedAct.tagsZhTw?.length ?? 0) > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {selectedAct.tagsZhTw!.map((tg, idx) => (
                                <span
                                  key={`${tg}-${idx}`}
                                  className="text-[9px] px-1.5 py-0.5 bg-[#171B15] border border-[#2A3026] text-[#9EA697]"
                                >
                                  {formatTerm(tg, termMode)}
                                </span>
                              ))}
                            </div>
                          )}
                          {(selectedAct.descriptionZhTw || selectedAct.description) && (
                            <div className="text-[11px] leading-relaxed text-[#C8CEC2]">
                              {formatTerm(
                                selectedAct.descriptionZhTw || selectedAct.description,
                                termMode
                              )}
                            </div>
                          )}
                          {(selectedAct.statLinesZhTw ?? selectedAct.statLines ?? []).length >
                            0 && (
                            <div className="pt-1 border-t border-[#1D211A] space-y-0.5 text-[10px] text-[#93C5FD]">
                              {(
                                selectedAct.statLinesZhTw ??
                                selectedAct.statLines ??
                                []
                              ).map((line, idx) => (
                                <div key={idx}>{formatTerm(line, termMode)}</div>
                              ))}
                            </div>
                          )}
                          {(selectedAct.qualityStatLinesZhTw ??
                            selectedAct.qualityStatLines ??
                            []).length > 0 && (
                            <div className="pt-1 border-t border-[#1D211A] space-y-0.5 text-[10px] text-[#4FD1C5]">
                              {(
                                selectedAct.qualityStatLinesZhTw ??
                                selectedAct.qualityStatLines ??
                                []
                              ).map((line, idx) => (
                                <div key={idx}>品质加成：{formatTerm(line, termMode)}</div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* 核心战斗与DPS参数 */}
                      {(selectedAct.combinedDps > 0 ||
                        selectedAct.totalDps > 0 ||
                        selectedAct.hitAverage > 0) && (
                        <div className="grid grid-cols-2 gap-x-2.5 gap-y-1">
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">
                              {selectedAct.showAverage ? '单次平均伤害' : '综合 DPS'}
                            </span>
                            <span className="text-[#FFB800] font-semibold">
                              {Math.round(selectedAct.combinedDps).toLocaleString('en-US')}
                            </span>
                          </div>
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">
                              {selectedAct.showAverage ? '折算综合 DPS' : '击中 DPS'}
                            </span>
                            <span className="text-[#E6E8E3]">
                              {Math.round(
                                selectedAct.showAverage
                                  ? selectedAct.totalDps + selectedAct.totalDotDps
                                  : selectedAct.totalDps
                              ).toLocaleString('en-US')}
                            </span>
                          </div>
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">单次均伤</span>
                            <span className="text-[#E6E8E3]">
                              {formatCompactSkillNum(selectedAct.hitAverage)}
                            </span>
                          </div>
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">
                              {selectedAct.triggeredBy
                                ? '触发频率'
                                : selectedAct.isAttack
                                  ? '攻击速度'
                                  : '施法速度'}
                            </span>
                            <span className="text-[#E6E8E3]">
                              {selectedAct.speed.toFixed(2)}/s
                            </span>
                          </div>
                          <div className="flex justify-between gap-1 border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587] whitespace-nowrap shrink-0">
                              暴击/倍率
                            </span>
                            <span className="text-[#E6E8E3] whitespace-nowrap">
                              {selectedAct.critChance.toFixed(1)}% ·{' '}
                              {Math.round(selectedAct.critMultiplier * 100)}%
                            </span>
                          </div>
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">命中率</span>
                            <span className="text-[#E6E8E3]">
                              {selectedAct.hitChance.toFixed(0)}%
                            </span>
                          </div>
                          {selectedAct.totalDotDps > 0 && (
                            <div className="col-span-2 flex justify-between border-b border-[#191D16] py-0.5">
                              <span className="text-[#8E9587]">异常持续总 DPS</span>
                              <span className="text-[#FB923C]">
                                {Math.round(selectedAct.totalDotDps).toLocaleString('en-US')}
                              </span>
                            </div>
                          )}
                          {selectedAct.activeTotemLimit && selectedAct.activeTotemLimit > 1 && (
                            <div className="col-span-2 flex justify-between border-b border-[#191D16] py-0.5">
                              <span className="text-[#8E9587]">
                                全部图腾总 DPS（×{Math.round(selectedAct.activeTotemLimit)} 根）
                              </span>
                              <span className="text-[#00E676] font-semibold">
                                {Math.round(
                                  (selectedAct.showAverage
                                    ? selectedAct.totalDps + selectedAct.totalDotDps
                                    : selectedAct.combinedDps || selectedAct.totalDps) *
                                    selectedAct.activeTotemLimit
                                ).toLocaleString('en-US')}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 伤害属性占比条 */}
                      {selectedAct.damageBreakdown &&
                        (() => {
                          const bd = selectedAct.damageBreakdown;
                          const entries = DAMAGE_PARTS.map((p) => ({
                            ...p,
                            val: bd[p.key]
                          })).filter((e) => e.val > 0);
                          const total = entries.reduce((acc, e) => acc + e.val, 0);
                          if (total <= 0) return null;
                          return (
                            <div className="space-y-1 pt-0.5">
                              <div className="h-1.5 w-full bg-[#171A15] flex overflow-hidden">
                                {entries.map((e) => (
                                  <div
                                    key={e.key}
                                    style={{
                                      width: `${(e.val / total) * 100}%`,
                                      backgroundColor: e.color
                                    }}
                                  />
                                ))}
                              </div>
                              <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px]">
                                {entries.map((e) => (
                                  <span key={e.key} style={{ color: e.color }}>
                                    {e.label} {formatCompactSkillNum(e.val)} (
                                    {Math.round((e.val / total) * 100)}%)
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })()}

                      {/* 消耗、保留与机制参数 */}
                      <div className="grid grid-cols-2 gap-x-2.5 gap-y-1">
                        {selectedAct.manaCost > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">魔力消耗</span>
                            <span className="text-[#60A5FA]">
                              {Math.round(selectedAct.manaCost)}
                            </span>
                          </div>
                        )}
                        {selectedAct.lifeCost > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">生命消耗</span>
                            <span className="text-[#F87171]">
                              {Math.round(selectedAct.lifeCost)}
                            </span>
                          </div>
                        )}
                        {selectedAct.esCost > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">护盾消耗</span>
                            <span className="text-[#93C5FD]">
                              {Math.round(selectedAct.esCost)}
                            </span>
                          </div>
                        )}
                        {selectedAct.spiritReserved > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">精魂保留</span>
                            <span className="text-[#4FD1C5]">
                              {Math.round(selectedAct.spiritReserved)}
                              {selectedAct.spiritReservedPercent > 0
                                ? ` (${selectedAct.spiritReservedPercent.toFixed(0)}%)`
                                : ''}
                            </span>
                          </div>
                        )}
                        {selectedAct.manaReserved > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">魔力保留</span>
                            <span className="text-[#60A5FA]">
                              {Math.round(selectedAct.manaReserved)}
                            </span>
                          </div>
                        )}
                        {selectedAct.cooldown > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">冷却时间</span>
                            <span className="text-[#E6E8E3]">
                              {selectedAct.cooldown.toFixed(2)}s
                            </span>
                          </div>
                        )}
                        {selectedAct.duration > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">持续时间</span>
                            <span className="text-[#E6E8E3]">
                              {selectedAct.duration.toFixed(2)}s
                            </span>
                          </div>
                        )}
                        {selectedAct.aoeRadiusMetres > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">效果范围</span>
                            <span className="text-[#E6E8E3]">
                              {selectedAct.aoeRadiusMetres.toFixed(1)}m
                            </span>
                          </div>
                        )}
                        {selectedAct.projectileCount > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">投射物数量</span>
                            <span className="text-[#E6E8E3]">
                              {Math.round(selectedAct.projectileCount)}
                            </span>
                          </div>
                        )}
                        {selectedAct.curseDelay > 0 && (
                          <div className="flex justify-between border-b border-[#191D16] py-0.5">
                            <span className="text-[#8E9587]">诅咒延迟</span>
                            <span className="text-[#E6E8E3]">
                              {selectedAct.curseDelay.toFixed(2)}s
                            </span>
                          </div>
                        )}
                      </div>

                      {/* 生效辅助列表 */}
                      {selectedAct.supportNames.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="text-[10px] text-[#8E9587] mr-0.5">
                            生效辅助 ({selectedAct.supportNames.length}):
                          </span>
                          {selectedAct.supportNames.map((supEn, i) => {
                            const supLabel =
                              formatTerm(selectedAct.supportNamesZhTw?.[i], termMode) || supEn;
                            return (
                              <span
                                key={`${supEn}-${i}`}
                                className="px-1.5 py-0.5 text-[10px] bg-[#141A15] border border-[#263529] text-[#A8D5BA]"
                              >
                                {supLabel}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {/* 快捷交互按钮 */}
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            onInspectSkill?.({
                              groupIndex: group.index,
                              activeIndex: selectedAct.activeIndex
                            })
                          }
                          className={`flex-1 py-1 text-[10px] border cursor-pointer ${
                            inspectedSkill?.groupIndex === group.index &&
                            inspectedSkill?.activeIndex === selectedAct.activeIndex
                              ? 'border-[#FFB800] text-[#FFB800] bg-[#221D10]'
                              : 'border-[#252922] text-[#E6E8E3] bg-[#171A15] hover:border-[#FFB800]'
                          }`}
                        >
                          右侧面板详览
                        </button>
                        {!(isMain && (group.mainActiveSkill || 1) === selectedAct.activeIndex) && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() =>
                              onMutate({
                                mainActiveSkill: {
                                  groupIndex: group.index,
                                  activeIndex: selectedAct.activeIndex
                                }
                              })
                            }
                            className="px-2.5 py-1 text-[10px] border border-[#363C31] text-[#8E9587] hover:text-[#FFB800] hover:border-[#FFB800] cursor-pointer"
                          >
                            设为主力技能
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 向当前技能组添加宝石下拉框 */}
                  {addingToGroup === group.index && (
                    <div className="p-2 border-b border-[#252922] bg-[#0B0C0A] space-y-1.5">
                      <div className="flex flex-wrap gap-1 text-[10px]">
                        {(
                          [
                            ['all', '全部'],
                            ['active', '主动'],
                            [1, '辅T1'],
                            [2, '辅T2'],
                            [3, '辅T3'],
                            [4, '辅T4'],
                            [5, '辅T5']
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={String(val)}
                            type="button"
                            onClick={() => setGemTierFilter(val)}
                            className={`px-1.5 py-0.5 border cursor-pointer ${
                              gemTierFilter === val
                                ? 'border-[#00E676] text-[#00E676] bg-[#0E1E14]'
                                : 'border-[#252922] text-[#8E9587] hover:text-[#E6E8E3]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={gemQuery}
                        onChange={(e) => setGemQuery(e.target.value)}
                        placeholder="搜索辅助/主动宝石 (支持简搜繁)..."
                        className="w-full bg-[#171A15] border border-[#252922] px-2 py-1 text-xs text-[#E6E8E3] focus:outline-none focus:border-[#00E676]"
                      />
                      <div className="max-h-40 overflow-y-auto divide-y divide-[#1A1D17] border border-[#252922]">
                        {filteredGems.map((g) => (
                          <button
                            key={g.refName}
                            type="button"
                            disabled={loading}
                            title={g.descriptionZhTw ? formatTerm(g.descriptionZhTw, termMode) : undefined}
                            onClick={() => {
                              setAddingToGroup(null);
                              setGemQuery('');
                              onMutate({
                                addGem: {
                                  groupIndex: group.index,
                                  nameSpec: g.refName,
                                  level: g.isSupport ? 1 : 20,
                                  quality: 0
                                }
                              });
                            }}
                            className="w-full px-2 py-1 text-left text-xs hover:bg-[#171A15] cursor-pointer space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`flex items-center gap-1.5 min-w-0 ${
                                  g.isSupport ? 'text-[#00E676]' : 'text-[#FFB800]'
                                }`}
                              >
                                {toProxiedIconUrl(g.icon) && (
                                  <img
                                    src={toProxiedIconUrl(g.icon)}
                                    alt=""
                                    loading="lazy"
                                    className="w-4 h-4 object-contain shrink-0"
                                  />
                                )}
                                <span className="truncate">
                                  {formatTerm(g.nameZhTw, termMode)}
                                </span>
                                {g.isSupport && (g.tier ?? 0) > 0 && (
                                  <span className="text-[9px] px-1 border border-[#274231] bg-[#101C15] text-[#6EE7B7] shrink-0">
                                    T{g.tier}
                                  </span>
                                )}
                              </span>
                              <span className="text-[10px] text-[#8E9587] shrink-0">
                                {g.refName}
                              </span>
                            </div>
                            {g.descriptionZhTw && (
                              <div className="text-[10px] text-[#7D8577] line-clamp-2 leading-snug pl-5">
                                {formatTerm(g.descriptionZhTw, termMode)}
                              </div>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 宝石列表 */}
                  <div className="divide-y divide-[#1D211A]">
                    {group.gems.map((gem) => {
                      const gemKey = `${group.index}-${gem.index}`;
                      const hasGemDesc = Boolean(
                        gem.descriptionZhTw ||
                          gem.description ||
                          (gem.statLinesZhTw?.length ?? 0) > 0 ||
                          (gem.statLines?.length ?? 0) > 0
                      );
                      const isGemExpanded = !!expandedGems[gemKey];
                      const catalogHit = gemMetaByRefLower.get(gem.nameSpec.toLowerCase());
                      const gemTier = gem.tier || catalogHit?.tier || 0;
                      const gemFamilyKey = (
                        gem.gemFamily ||
                        catalogHit?.gemFamily ||
                        gem.nameSpec.replace(/\s+(I|II|III|IV|V)$/, '')
                      )
                        .trim()
                        .toLowerCase();
                      const familyVariants =
                        gem.isSupport && gemFamilyKey
                          ? supportVariantsByFamily.get(gemFamilyKey) ?? []
                          : [];
                      const isFixedSupportLevel =
                        gem.isSupport && (gem.naturalMaxLevel ?? catalogHit?.naturalMaxLevel ?? 1) <= 1;
                      const lvBonus = gem.levelBonus ?? 0;
                      const effLevel = gem.effectiveLevel ?? gem.level;
                      const qBonus = gem.qualityBonus ?? 0;
                      const effQuality = gem.effectiveQuality ?? gem.quality;
                      const hasActiveSkillsInGroup = (group.activeSkills?.length ?? 0) > 0;
                      const isInactiveSupport =
                        gem.isSupport &&
                        gem.enabled &&
                        hasActiveSkillsInGroup &&
                        gem.isSupporting === false &&
                        !gem.superseded;

                      return (
                        <div key={gemKey}>
                          <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <input
                                type="checkbox"
                                checked={gem.enabled}
                                disabled={loading}
                                onChange={(e) =>
                                  onMutate({
                                    toggleGem: {
                                      groupIndex: group.index,
                                      gemIndex: gem.index,
                                      enabled: e.target.checked
                                    }
                                  })
                                }
                                className="accent-[#00E676] shrink-0"
                              />
                              <button
                                type="button"
                                disabled={!hasGemDesc}
                                onClick={() => {
                                  if (!hasGemDesc) return;
                                  setExpandedGems((prev) => ({
                                    ...prev,
                                    [gemKey]: !prev[gemKey]
                                  }));
                                }}
                                title={hasGemDesc ? '点击查看宝石说明与词条' : undefined}
                                className={`flex items-center gap-2 min-w-0 flex-1 text-left ${
                                  hasGemDesc ? 'cursor-pointer hover:opacity-90' : 'cursor-default'
                                }`}
                              >
                                {toProxiedIconUrl(gem.icon) && (
                                  <img
                                    src={toProxiedIconUrl(gem.icon)}
                                    alt=""
                                    loading="lazy"
                                    className="w-5 h-5 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1 min-w-0 flex-wrap">
                                    <span
                                      className={`truncate ${
                                        !gem.enabled || isInactiveSupport || gem.superseded
                                          ? 'text-[#5A6055] line-through'
                                          : gem.isSupport
                                            ? 'text-[#A8D5BA]'
                                            : 'text-[#E6E8E3] font-medium'
                                      }`}
                                    >
                                      {formatTerm(gem.nameZhTw, termMode) || gem.nameSpec}
                                    </span>
                                    {gem.isSupport && gemTier > 0 && (
                                      <span className="text-[9px] px-1 bg-[#101C15] border border-[#274231] text-[#6EE7B7] shrink-0">
                                        T{gemTier}
                                      </span>
                                    )}
                                    {gem.isSupport && gem.enabled && gem.superseded && (
                                      <span className="text-[9px] px-1 bg-[#221A0E] border border-[#5A421A] text-[#FFB800] shrink-0">
                                        被覆盖
                                      </span>
                                    )}
                                    {isInactiveSupport && (
                                      <span className="text-[9px] px-1 bg-[#221212] border border-[#532626] text-[#F87171] shrink-0">
                                        未生效
                                      </span>
                                    )}
                                    {(gem.quality > 0 || qBonus !== 0) && (
                                      <span
                                        title={
                                          qBonus !== 0
                                            ? `基础品质 ${gem.quality}% + 加成 ${qBonus > 0 ? `+${qBonus}` : qBonus}% = ${effQuality}%`
                                            : undefined
                                        }
                                        className="text-[9px] px-1 bg-[#131C22] border border-[#233947] text-[#38BDF8] shrink-0"
                                      >
                                        Q{gem.quality}%{qBonus !== 0 ? (qBonus > 0 ? `+${qBonus}%` : `${qBonus}%`) : ''}
                                      </span>
                                    )}
                                    {hasGemDesc &&
                                      (isGemExpanded ? (
                                        <ChevronDown className="w-3 h-3 text-[#FFB800] shrink-0" />
                                      ) : (
                                        <ChevronRight className="w-3 h-3 text-[#5A6055] shrink-0" />
                                      ))}
                                  </div>
                                  {gem.nameZhTw && gem.nameZhTw !== gem.nameSpec && (
                                    <div className="text-[10px] text-[#5A6055] truncate">
                                      {gem.nameSpec}
                                    </div>
                                  )}
                                </div>
                              </button>
                            </div>

                            <div className="flex items-center gap-1 shrink-0 text-[11px]">
                              {familyVariants.length > 1 && (
                                <div className="flex items-center border border-[#252922] bg-[#0B0C0A]">
                                  {familyVariants.map((variant) => {
                                    const romanMatch = variant.refName.match(/\s+(I|II|III|IV|V)$/);
                                    const btnLabel = romanMatch
                                      ? romanMatch[1]
                                      : variant.tier && variant.tier > 0
                                        ? `T${variant.tier}`
                                        : '特';
                                    const active =
                                      variant.refName.toLowerCase() === gem.nameSpec.toLowerCase();
                                    return (
                                      <button
                                        key={variant.refName}
                                        type="button"
                                        disabled={loading || active}
                                        title={`切换为 ${formatTerm(variant.nameZhTw, termMode)}（${variant.refName}）`}
                                        onClick={() =>
                                          onMutate({
                                            updateGem: {
                                              groupIndex: group.index,
                                              gemIndex: gem.index,
                                              nameSpec: variant.refName,
                                              level: 1
                                            }
                                          })
                                        }
                                        className={`px-1 py-0.5 text-[10px] cursor-pointer ${
                                          active
                                            ? 'bg-[#122B1B] text-[#00E676] font-medium'
                                            : 'text-[#8E9587] hover:text-[#E6E8E3]'
                                        }`}
                                      >
                                        {btnLabel}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {!isFixedSupportLevel && (
                                <>
                                  <span className="text-[#5A6055]">Lv</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={40}
                                    defaultValue={gem.level}
                                    key={`lv-${group.index}-${gem.index}-${gem.level}`}
                                    disabled={loading}
                                    onBlur={(e) => {
                                      const lv = Math.max(1, Math.min(40, Number(e.target.value) || 1));
                                      if (lv !== gem.level) {
                                        onMutate({
                                          updateGem: {
                                            groupIndex: group.index,
                                            gemIndex: gem.index,
                                            level: lv
                                          }
                                        });
                                      }
                                    }}
                                    className="w-10 bg-[#0B0C0A] border border-[#252922] text-center py-0.5 text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
                                  />
                                </>
                              )}
                              {lvBonus !== 0 && (
                                <span
                                  title={`基础 Lv ${gem.level}，受装备/符文/天赋联动后实际生效 Lv ${effLevel}`}
                                  className="px-1 py-0.5 text-[10px] bg-[#131C22] border border-[#233947] text-[#38BDF8] font-medium"
                                >
                                  {lvBonus > 0 ? `+${lvBonus}` : lvBonus}
                                </span>
                              )}
                              {group.source && gem.index === 1 ? (
                                <span className="text-[9px] px-1 text-[#5A6055]">固有</span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={loading}
                                  onClick={() =>
                                    onMutate({
                                      removeGem: {
                                        groupIndex: group.index,
                                        gemIndex: gem.index
                                      }
                                    })
                                  }
                                  title="移除宝石"
                                  className="p-0.5 text-[#5A6055] hover:text-[#FF3B30] cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>

                          {isGemExpanded && hasGemDesc && (
                            <div className="px-2.5 py-2 bg-[#0D0F0C] border-t border-[#1D211A] space-y-1.5 text-[10px]">
                              {lvBonus !== 0 && (
                                <div className="text-[10px] text-[#38BDF8]">
                                  当前生效：Lv {effLevel}（基础 Lv {gem.level}，装备/符文/天赋{' '}
                                  {lvBonus > 0 ? `+${lvBonus}` : lvBonus}）
                                </div>
                              )}
                              {(gem.tagsZhTw?.length ?? 0) > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {gem.tagsZhTw!.map((tg, idx) => (
                                    <span
                                      key={`${tg}-${idx}`}
                                      className="text-[9px] px-1.5 py-0.5 bg-[#171B15] border border-[#2A3026] text-[#9EA697]"
                                    >
                                      {formatTerm(tg, termMode)}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {(gem.descriptionZhTw || gem.description) && (
                                <div className="text-[11px] leading-relaxed text-[#C8CEC2]">
                                  {formatTerm(gem.descriptionZhTw || gem.description, termMode)}
                                </div>
                              )}
                              {(gem.statLinesZhTw ?? gem.statLines ?? []).length > 0 && (
                                <div className="pt-1 border-t border-[#1A1E17] space-y-0.5 text-[#93C5FD]">
                                  {(gem.statLinesZhTw ?? gem.statLines ?? []).map((line, idx) => (
                                    <div key={idx}>{formatTerm(line, termMode)}</div>
                                  ))}
                                </div>
                              )}
                              {(gem.qualityStatLinesZhTw ?? gem.qualityStatLines ?? []).length >
                                0 && (
                                <div className="pt-1 border-t border-[#1A1E17] space-y-0.5 text-[#4FD1C5]">
                                  {(
                                    gem.qualityStatLinesZhTw ??
                                    gem.qualityStatLines ??
                                    []
                                  ).map((line, idx) => (
                                    <div key={idx}>品质加成：{formatTerm(line, termMode)}</div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 装备 Tab */}
      {tab === 'items' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {onOpenEquipmentWorkbench && (
            <button
              type="button"
              onClick={onOpenEquipmentWorkbench}
              className="w-full py-2 px-3 bg-[#171A15] border border-[#FFB800] text-xs font-medium text-[#FFB800] hover:bg-[#221E12] cursor-pointer flex items-center justify-between"
            >
              <span>打开游戏内人偶配装台（426 件传奇库 + 浮窗）</span>
              <span>→</span>
            </button>
          )}
          {/* 繁中剪贴板粘贴区 */}
          <div className="bg-[#171A15] border border-[#252922] p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#FFB800] flex items-center gap-1.5">
                <Swords className="w-3.5 h-3.5" />
                国际服繁中装备剪贴板导入
              </span>
              <button
                type="button"
                onClick={() => {
                  setPasteText(SAMPLE_ZHTW_RING);
                  void handleParseText(SAMPLE_ZHTW_RING);
                }}
                className="text-[10px] text-[#8E9587] underline hover:text-[#FFB800] cursor-pointer"
              >
                填入测试戒指
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <label className="text-[#8E9587] shrink-0">目标槽位</label>
              <select
                value={selectedSlot}
                onChange={(e) => setSelectedSlot(e.target.value)}
                className="flex-1 bg-[#0B0C0A] border border-[#252922] px-2 py-1 text-xs text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
              >
                {Object.entries(SLOT_LABELS_ZH).map(([slotKey, label]) => (
                  <option key={slotKey} value={slotKey}>
                    {formatTerm(label, termMode)}
                  </option>
                ))}
              </select>
            </div>

            {slotDetectNote && (
              <div
                className={`px-2 py-1 text-[10px] border ${
                  parsedPreview?.isJewel ||
                  (parsedPreview?.suggestedSlots &&
                    parsedPreview.suggestedSlots.length > 0 &&
                    !parsedPreview.suggestedSlots.includes(selectedSlot))
                    ? 'border-[#FFB800]/60 bg-[#1F1A0E] text-[#FFB800]'
                    : 'border-[#00E676]/40 bg-[#0F1E16] text-[#00E676]'
                }`}
              >
                {slotDetectNote}
              </div>
            )}

            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (pasted) {
                  setTimeout(() => void handleParseText(pasted), 20);
                }
              }}
              placeholder="支持游戏内繁/简中 Ctrl+C 或市集英文复制文本，直接 Ctrl+V 粘贴..."
              className="w-full bg-[#0B0C0A] border border-[#252922] p-2 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800] resize-y"
            />

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={parsing || !pasteText.trim()}
                onClick={() => void handleParseText(pasteText)}
                className="flex-1 py-1.5 text-[11px] bg-[#111310] border border-[#363C31] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer"
              >
                {parsing ? '解析中...' : '解析词条'}
              </button>
              <button
                type="button"
                disabled={comparing || !parsedPreview || !xml}
                onClick={() => void handleCompareParsed()}
                className="px-2.5 py-1.5 text-[11px] bg-[#171A15] border border-[#FFB800]/60 text-[#FFB800] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                <ArrowLeftRight className="w-3 h-3" />
                {comparing ? '对比中' : '对比'}
              </button>
              <button
                type="button"
                disabled={loading || !parsedPreview}
                onClick={handleEquipParsed}
                className="flex-1 py-1.5 text-[11px] font-medium bg-[#00E676] text-[#0B0C0A] border border-[#00E676] hover:bg-[#19f089] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                穿戴
              </button>
            </div>

            {compareResult && calc && (
              <ItemCompareCard
                currentCalc={calc}
                compare={compareResult.result}
                title={compareResult.title}
                loading={loading}
                onEquip={() => {
                  const rawText = compareResult.rawText;
                  setCompareResult(null);
                  onMutate({
                    equipItem: {
                      slotName: selectedSlot || undefined,
                      rawText
                    }
                  });
                }}
                onClose={() => setCompareResult(null)}
              />
            )}

            {parseError && (
              <div className="text-xs text-[#FF3B30] border border-[#FF3B30] bg-[#241212] p-2">
                {parseError}
              </div>
            )}

            {parsedPreview && (
              <div className="bg-[#0B0C0A] border border-[#252922] p-2 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between text-[#00E676]">
                  <span>
                    识别底材：{formatTerm(parsedPreview.baseNameZhTw, termMode) || '?'}（
                    {parsedPreview.baseNameEn}）
                  </span>
                  <span>
                    {formatTerm(
                      RARITY_LABELS_ZH[parsedPreview.rarity] ?? parsedPreview.rarity,
                      termMode
                    )}
                  </span>
                </div>
                <div className="text-[#E6E8E3] space-y-1">
                  {parsedPreview.parsedMods.map((m, idx) => (
                    <div key={idx} className="leading-snug">
                      <div>· {formatTerm(m.rawZhTw, termMode)}</div>
                      <div className="text-[10px] text-[#5A6055] pl-2 truncate">
                        → {m.englishText}
                      </div>
                    </div>
                  ))}
                </div>
                {parsedPreview.unparsedLines.length > 0 && (
                  <div className="border-t border-[#362222] pt-1 text-[#FF3B30] flex items-start gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <div>
                      <div>未匹配词缀（已安全忽略）：</div>
                      {parsedPreview.unparsedLines.map((line, i) => (
                        <div key={i} className="text-[10px]">
                          {line}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 天赋树已激活珠宝孔 */}
          {(buildState?.jewels?.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#00E5FF] uppercase tracking-wider">
                天赋树珠宝插槽 ({buildState?.jewels.length})
              </div>
              {buildState!.jewels.map((j) => {
                const rarityUpper = (j.rarity || '').toUpperCase();
                const isUnique = rarityUpper === 'UNIQUE';
                const rarityZh = formatTerm(
                  RARITY_LABELS_ZH[rarityUpper] ?? j.rarity,
                  termMode
                );
                const primaryTitle = isUnique
                  ? formatTerm(j.nameZhTw, termMode) || j.name
                  : formatTerm(j.baseNameZhTw, termMode) || j.baseName || j.name;
                return (
                  <button
                    key={j.nodeId}
                    type="button"
                    onClick={() => onOpenJewelSocket(j.nodeId)}
                    className="w-full text-left p-2 border border-[#252922] bg-[#141713] hover:border-[#00E5FF] text-xs cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#8E9587]">插槽 #{j.nodeId}</span>
                      <span className="text-[#00E5FF]">配置</span>
                    </div>
                    {j.itemId > 0 ? (
                      <div className="mt-0.5 flex items-center gap-2">
                        {toProxiedIconUrl(j.icon) && (
                          <img
                            src={toProxiedIconUrl(j.icon)}
                            alt=""
                            loading="lazy"
                            className="w-7 h-7 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`truncate font-medium ${
                                isUnique
                                  ? 'text-[#E07A3E]'
                                  : rarityUpper === 'RARE'
                                    ? 'text-[#FFB800]'
                                    : 'text-[#8E95FF]'
                              }`}
                            >
                              {primaryTitle}
                            </span>
                            <span className="shrink-0 text-[10px] px-1 border border-[#252922] bg-[#171A15] text-[#8E9587]">
                              {rarityZh}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#5A6055] truncate flex items-center justify-between gap-2">
                            <span className="truncate">
                              {isUnique
                                ? formatTerm(j.baseNameZhTw, termMode) || j.baseName
                                : j.name}
                            </span>
                            <span className="shrink-0 text-[#8E9587]">
                              {j.mods.length} 词条
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[11px] text-[#5A6055]">空插槽</div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* 当前穿戴槽位列表 */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-[#8E9587] uppercase tracking-wider">
              当前装备槽位（点击展开词条）
            </div>
            {(buildState?.items ?? []).map((slot) => {
              const rarityUpper = (slot.rarity || '').toUpperCase();
              const isUnique = rarityUpper === 'UNIQUE';
              const isExpanded = expandedSlot === slot.slotName && slot.id > 0;
              const rarityZh = formatTerm(
                RARITY_LABELS_ZH[rarityUpper] ?? slot.rarity,
                termMode
              );
              const baseZh = formatTerm(slot.baseNameZhTw, termMode) || slot.baseName;
              const primaryTitle = isUnique
                ? formatTerm(slot.nameZhTw, termMode) || slot.name
                : baseZh || slot.name;
              const secondarySub = isUnique
                ? baseZh
                : slot.name && slot.name !== slot.baseName
                  ? slot.name
                  : '';
              const modCount = slot.mods?.length ?? 0;
              const runeSlots = slot.runeSlots ?? [];
              const filledRuneCount = runeSlots.filter((r) => Boolean(r.en)).length;
              const socketCount = slot.socketCount ?? runeSlots.length;
              const standardLimit = slot.standardSocketLimit ?? 0;
              const maxLimit = slot.maxSocketLimit ?? Math.max(socketCount, standardLimit);
              const isOverStandard = socketCount > standardLimit;
              const unlockedExtra =
                Boolean(slot.corrupted) ||
                isOverStandard ||
                Boolean(extraSocketUnlocked[slot.slotName]);
              const allowedSocketMax = unlockedExtra
                ? maxLimit
                : Math.max(socketCount, standardLimit);
              const canEditSockets = maxLimit > 0;
              const activeSlotOptions =
                isExpanded && canEditSockets
                  ? getValidRunesForSlot(slot, runesMeta)
                  : [];
              const filteredRuneOptions =
                editingRunePicker?.slotName === slot.slotName
                  ? (() => {
                      const terms = expandCnQueryToTerms(runeQuery);
                      if (terms.length === 0) return activeSlotOptions.slice(0, 30);
                      return activeSlotOptions
                        .filter((opt) =>
                          matchesExpandedTerms(
                            `${opt.nameZhTw} ${opt.name} ${opt.mods
                              .map((m) => `${m.zhTw} ${m.en}`)
                              .join(' ')}`,
                            terms
                          )
                        )
                        .slice(0, 30);
                    })()
                  : [];

              return (
                <div
                  key={slot.slotName}
                  onClick={() => {
                    setSelectedSlot(slot.slotName);
                    if (slot.id > 0) {
                      setExpandedSlot((prev) =>
                        prev === slot.slotName ? null : slot.slotName
                      );
                    }
                  }}
                  className={`p-2 border text-xs cursor-pointer ${
                    selectedSlot === slot.slotName
                      ? 'bg-[#171A15] border-[#FFB800]'
                      : 'bg-[#141713] border-[#252922] hover:border-[#363C31]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#8E9587] flex items-center gap-1 min-w-0 truncate">
                      {slot.id > 0 &&
                        (isExpanded ? (
                          <ChevronDown className="w-3 h-3 shrink-0 text-[#FFB800]" />
                        ) : (
                          <ChevronRight className="w-3 h-3 shrink-0 text-[#5A6055]" />
                        ))}
                      <span className="truncate">
                        {formatTerm(
                          SLOT_LABELS_ZH[slot.slotName] ??
                            EXTRA_SLOT_LABELS_ZH[slot.slotName] ??
                            slot.slotName,
                          termMode
                        )}
                      </span>
                    </span>
                    {slot.id > 0 && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMutate({ clearSlot: slot.slotName });
                        }}
                        className="text-[10px] text-[#5A6055] hover:text-[#FF3B30] cursor-pointer shrink-0"
                      >
                        卸下
                      </button>
                    )}
                  </div>
                  {slot.id > 0 ? (
                    <div className="mt-0.5 space-y-1">
                      <div className="flex items-center gap-2">
                        {toProxiedIconUrl(slot.icon) && (
                          <img
                            src={toProxiedIconUrl(slot.icon)}
                            alt=""
                            loading="lazy"
                            className="w-7 h-7 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`font-medium truncate ${
                                isUnique
                                  ? 'text-[#E07A3E]'
                                  : rarityUpper === 'RARE'
                                    ? 'text-[#FFB800]'
                                    : rarityUpper === 'MAGIC'
                                      ? 'text-[#8E95FF]'
                                      : 'text-[#E6E8E3]'
                              }`}
                            >
                              {primaryTitle}
                            </span>
                            <span className="shrink-0 text-[10px] px-1 border border-[#252922] bg-[#0B0C0A] text-[#8E9587]">
                              {rarityZh}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-[#8E9587]">
                            <span className="truncate text-[#5A6055]">{secondarySub}</span>
                            <span className="shrink-0">
                              {socketCount > 0 || standardLimit > 0
                                ? `${filledRuneCount}/${socketCount} 孔 · `
                                : ''}
                              {modCount}词条
                            </span>
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mt-1.5 pt-1.5 border-t border-[#252922] space-y-2 bg-[#0B0C0A] p-2 cursor-default"
                        >
                          <div className="flex items-center flex-wrap gap-2 text-[10px] text-[#8E9587]">
                            {slot.itemLevel !== undefined && (
                              <span>物品等级 {slot.itemLevel}</span>
                            )}
                            {slot.quality !== undefined && slot.quality > 0 && (
                              <span className="text-[#00E676]">品质 +{slot.quality}%</span>
                            )}
                            {slot.corrupted && (
                              <span className="text-[#FF3B30] font-semibold">
                                {formatTerm('已汙染', termMode)}
                              </span>
                            )}
                            {slot.augmentRestrict === 'SoulCore' && (
                              <span className="px-1 border border-[#1E4A52] bg-[#0E1E22] text-[#00E5FF]">
                                {formatTerm('僅限靈魂核心', termMode)}
                              </span>
                            )}
                          </div>

                          {/* 符文插槽规则与逐孔位编辑器 */}
                          {canEditSockets && (
                            <div className="border border-[#252922] bg-[#111310] p-1.5 space-y-1.5">
                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <div className="text-[#8E9587]">
                                  <span className="text-[#E6E8E3] font-medium">
                                    符文孔位 {socketCount}/{allowedSocketMax}
                                  </span>
                                  <span className="ml-1.5 text-[#5A6055]">
                                    {isOverStandard
                                      ? `标准 ${standardLimit} 孔 · 含额外 +${socketCount - standardLimit} 孔`
                                      : `标准固定 ${standardLimit} 孔`}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={loading || socketCount <= 0}
                                    onClick={() => {
                                      const nextCount = Math.max(0, socketCount - 1);
                                      const nextRunes = runeSlots
                                        .slice(0, nextCount)
                                        .map((r) => r.en);
                                      setEditingRunePicker(null);
                                      onMutate({
                                        updateItemRunes: {
                                          slotName: slot.slotName,
                                          socketCount: nextCount,
                                          runes: nextRunes
                                        }
                                      });
                                    }}
                                    className="w-4 h-4 border border-[#252922] bg-[#171A15] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-35 cursor-pointer flex items-center justify-center"
                                    title="减少 1 个符文孔"
                                  >
                                    -
                                  </button>
                                  <button
                                    type="button"
                                    disabled={loading || socketCount >= allowedSocketMax}
                                    onClick={() => {
                                      const nextCount = Math.min(
                                        allowedSocketMax,
                                        socketCount + 1
                                      );
                                      const nextRunes = Array.from(
                                        { length: nextCount },
                                        (_, i) => runeSlots[i]?.en ?? ''
                                      );
                                      onMutate({
                                        updateItemRunes: {
                                          slotName: slot.slotName,
                                          socketCount: nextCount,
                                          runes: nextRunes
                                        }
                                      });
                                    }}
                                    className="w-4 h-4 border border-[#252922] bg-[#171A15] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-35 cursor-pointer flex items-center justify-center"
                                    title="增加 1 个符文孔"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>

                              {!slot.corrupted &&
                                !isOverStandard &&
                                maxLimit > standardLimit && (
                                  <label className="flex items-center gap-1.5 text-[10px] text-[#5A6055] hover:text-[#8E9587] cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(extraSocketUnlocked[slot.slotName])}
                                      onChange={(e) =>
                                        setExtraSocketUnlocked((prev) => ({
                                          ...prev,
                                          [slot.slotName]: e.target.checked
                                        }))
                                      }
                                      className="accent-[#FFB800]"
                                    />
                                    解锁污染 / 卓越额外孔上限（最高 {maxLimit} 孔）
                                  </label>
                                )}

                              {socketCount > 0 ? (
                                <div className="space-y-1">
                                  {Array.from({ length: socketCount }, (_, idx) => {
                                    const curRune = runeSlots[idx] ?? { en: '', zhTw: '' };
                                    const pickerOpen =
                                      editingRunePicker?.slotName === slot.slotName &&
                                      editingRunePicker.socketIndex === idx;
                                    return (
                                      <div key={idx} className="space-y-1">
                                        <div className="flex items-center justify-between gap-1.5 text-[11px] bg-[#0B0C0A] border border-[#1E231B] px-1.5 py-1">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <span className="text-[10px] text-[#5A6055] shrink-0">
                                              #{idx + 1}
                                            </span>
                                            <span
                                              className={`truncate ${
                                                curRune.en
                                                  ? 'text-[#00E5FF]'
                                                  : 'text-[#5A6055]'
                                              }`}
                                            >
                                              {curRune.en
                                                ? formatTerm(curRune.zhTw, termMode) ||
                                                  curRune.en
                                                : '空符文槽'}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-1 shrink-0 text-[10px]">
                                            <button
                                              type="button"
                                              disabled={loading}
                                              onClick={() => {
                                                setRuneQuery('');
                                                setEditingRunePicker(
                                                  pickerOpen
                                                    ? null
                                                    : {
                                                        slotName: slot.slotName,
                                                        socketIndex: idx
                                                      }
                                                );
                                              }}
                                              className="px-1.5 py-0.5 border border-[#252922] text-[#FFB800] hover:border-[#FFB800] cursor-pointer"
                                            >
                                              {pickerOpen
                                                ? '收起'
                                                : curRune.en
                                                  ? '更换'
                                                  : '镶嵌'}
                                            </button>
                                            {curRune.en && (
                                              <button
                                                type="button"
                                                disabled={loading}
                                                onClick={() => {
                                                  const nextRunes = Array.from(
                                                    { length: socketCount },
                                                    (_, i) =>
                                                      i === idx ? '' : runeSlots[i]?.en ?? ''
                                                  );
                                                  setEditingRunePicker(null);
                                                  onMutate({
                                                    updateItemRunes: {
                                                      slotName: slot.slotName,
                                                      socketCount,
                                                      runes: nextRunes
                                                    }
                                                  });
                                                }}
                                                className="px-1 py-0.5 text-[#5A6055] hover:text-[#FF3B30] cursor-pointer"
                                              >
                                                清空
                                              </button>
                                            )}
                                          </div>
                                        </div>

                                        {pickerOpen && (
                                          <div className="border border-[#00E5FF]/50 bg-[#0B0C0A] p-1.5 space-y-1">
                                            <input
                                              type="text"
                                              value={runeQuery}
                                              onChange={(e) => setRuneQuery(e.target.value)}
                                              placeholder="简搜繁筛选符文/灵魂核心或词条，如 抗性/施法..."
                                              className="w-full bg-[#171A15] border border-[#252922] px-2 py-1 text-[11px] text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#00E5FF]"
                                            />
                                            <div className="max-h-40 overflow-y-auto divide-y divide-[#1A1D17] border border-[#252922]">
                                              {filteredRuneOptions.length === 0 ? (
                                                <div className="p-2 text-[10px] text-[#5A6055]">
                                                  无匹配该部位的合法符文
                                                </div>
                                              ) : (
                                                filteredRuneOptions.map((opt) => (
                                                  <button
                                                    key={opt.name}
                                                    type="button"
                                                    disabled={loading}
                                                    onClick={() => {
                                                      const nextRunes = Array.from(
                                                        { length: socketCount },
                                                        (_, i) =>
                                                          i === idx
                                                            ? opt.name
                                                            : runeSlots[i]?.en ?? ''
                                                      );
                                                      setEditingRunePicker(null);
                                                      setRuneQuery('');
                                                      onMutate({
                                                        updateItemRunes: {
                                                          slotName: slot.slotName,
                                                          socketCount,
                                                          runes: nextRunes
                                                        }
                                                      });
                                                    }}
                                                    className="w-full text-left px-2 py-1.5 hover:bg-[#171A15] cursor-pointer space-y-0.5"
                                                  >
                                                    <div className="flex items-center justify-between gap-2 text-[11px]">
                                                      <span className="text-[#00E5FF] font-medium truncate">
                                                        {formatTerm(opt.nameZhTw, termMode)}
                                                      </span>
                                                      {opt.limit !== undefined && (
                                                        <span className="text-[9px] text-[#FFB800] shrink-0">
                                                          限 {opt.limit}
                                                        </span>
                                                      )}
                                                    </div>
                                                    <div className="text-[10px] text-[#8E9587] truncate">
                                                      {opt.mods
                                                        .map((m) =>
                                                          m.translated
                                                            ? formatTerm(m.zhTw, termMode)
                                                            : m.en
                                                        )
                                                        .join(' · ')}
                                                    </div>
                                                  </button>
                                                ))
                                              )}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="text-[10px] text-[#5A6055]">
                                  当前 0 孔，可点击右上 + 打孔
                                </div>
                              )}
                            </div>
                          )}

                          {slot.mods && slot.mods.length > 0 ? (
                            <div className="space-y-1 text-[11px] leading-snug">
                              {slot.mods.map((m, mIdx) => (
                                <div key={mIdx} className="flex items-start gap-1.5">
                                  {m.kind && m.kind !== 'explicit' && (
                                    <span
                                      className={`shrink-0 text-[9px] px-1 py-0 border mt-0.5 ${getModKindBadgeClass(
                                        m.kind
                                      )}`}
                                    >
                                      {formatTerm(MOD_KIND_LABELS_ZH[m.kind], termMode)}
                                    </span>
                                  )}
                                  <span
                                    className={
                                      m.translated ? 'text-[#E6E8E3]' : 'text-[#8E9587]'
                                    }
                                  >
                                    {m.translated ? formatTerm(m.zhTw, termMode) : m.en}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[10px] text-[#5A6055]">暂无词条明细</div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-0.5 text-[11px] text-[#5A6055]">空槽位</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
