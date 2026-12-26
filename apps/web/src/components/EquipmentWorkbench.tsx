import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Check,
  ClipboardPaste,
  Gem,
  Hammer,
  Search,
  Sparkles,
  Swords,
  Trash2
} from 'lucide-react';
import type {
  BuildMutations,
  BuildState,
  CalcResult,
  EquippedItemState,
  ItemBaseMeta,
  ItemCompareResult,
  ParsedItemResult,
  RuneMetaItem,
  UniqueItemTemplate
} from '@poe2-planner/shared';
import { compareItemApi, parseZhTwItemApi } from '../api';
import { ItemCompareCard } from './ItemCompareCard';
import { ItemModCraftPanel } from './ItemModCraftPanel';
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

interface EquipmentWorkbenchProps {
  xml?: string;
  calc?: CalcResult | null;
  buildState: BuildState | null;
  runesMeta: RuneMetaItem[];
  uniquesMeta: UniqueItemTemplate[];
  itemBasesMeta: ItemBaseMeta[];
  loading: boolean;
  termMode: TermScriptMode;
  onMutate: (mutations: BuildMutations) => void;
  onOpenJewelSocket: (nodeId: number) => void;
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

function getRarityColors(rarity: string, equipped: boolean) {
  if (!equipped) {
    return {
      border: 'border-[#252922] hover:border-[#4A5243]',
      bg: 'bg-[#0F110E]',
      title: 'text-[#5A6055]',
      headerBg: 'bg-[#171A15]',
      accentHex: '#363C31'
    };
  }
  const r = rarity.toUpperCase();
  if (r === 'UNIQUE') {
    return {
      border: 'border-[#9B5125] hover:border-[#E07A3E]',
      bg: 'bg-[#19120D]',
      title: 'text-[#E07A3E]',
      headerBg: 'bg-[#2B170D]',
      accentHex: '#E07A3E'
    };
  }
  if (r === 'RARE') {
    return {
      border: 'border-[#946C14] hover:border-[#FFB800]',
      bg: 'bg-[#17150D]',
      title: 'text-[#FFB800]',
      headerBg: 'bg-[#261E0B]',
      accentHex: '#FFB800'
    };
  }
  if (r === 'MAGIC') {
    return {
      border: 'border-[#4D57A8] hover:border-[#8E95FF]',
      bg: 'bg-[#10121B]',
      title: 'text-[#8E95FF]',
      headerBg: 'bg-[#161B2E]',
      accentHex: '#8E95FF'
    };
  }
  return {
    border: 'border-[#5A6055] hover:border-[#E6E8E3]',
    bg: 'bg-[#141713]',
    title: 'text-[#E6E8E3]',
    headerBg: 'bg-[#1D201B]',
    accentHex: '#E6E8E3'
  };
}

function getSlotDisplayTitle(slot: EquippedItemState | undefined, termMode: TermScriptMode) {
  if (!slot || slot.id <= 0) return '';
  const r = (slot.rarity || '').toUpperCase();
  if (r === 'UNIQUE') {
    return formatTerm(slot.nameZhTw, termMode) || slot.name;
  }
  return formatTerm(slot.baseNameZhTw, termMode) || slot.baseName || slot.name;
}

export function EquipmentWorkbench({
  xml,
  calc,
  buildState,
  runesMeta,
  uniquesMeta,
  itemBasesMeta,
  loading,
  termMode,
  onMutate,
  onOpenJewelSocket
}: EquipmentWorkbenchProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [weaponSet, setWeaponSet] = useState<1 | 2 | 3>(1);
  const [mobilePane, setMobilePane] = useState<'doll' | 'inspector'>('doll');
  const [selectedSlot, setSelectedSlot] = useState<string>('Body Armour');
  const [inspectorTab, setInspectorTab] = useState<'detail' | 'uniques' | 'paste' | 'craft'>('detail');
  const [slotDetectNote, setSlotDetectNote] = useState<string>('');

  // 悬停游戏风浮窗状态
  const [hoveredSlotName, setHoveredSlotName] = useState<string | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // 符文编辑器状态
  const [editingSocketIdx, setEditingSocketIdx] = useState<number | null>(null);
  const [runeQuery, setRuneQuery] = useState('');
  const [extraSocketUnlocked, setExtraSocketUnlocked] = useState<Record<string, boolean>>({});

  // 传奇装备库搜索与换装对比状态
  const [uniqueQuery, setUniqueQuery] = useState('');
  const [comparing, setComparing] = useState(false);
  const [compareState, setCompareState] = useState<{
    title: string;
    rawText: string;
    result: ItemCompareResult;
  } | null>(null);

  // 剪贴板解析状态
  const [pasteText, setPasteText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedItemResult | null>(null);
  const [parseError, setParseError] = useState('');

  const slotMap = useMemo(() => {
    const map = new Map<string, EquippedItemState>();
    for (const it of buildState?.items ?? []) {
      map.set(it.slotName, it);
    }
    return map;
  }, [buildState]);

  const activeSlotState = slotMap.get(selectedSlot);
  const hoveredSlotState = hoveredSlotName ? slotMap.get(hoveredSlotName) : undefined;
  const hasThirdRing = slotMap.has('Ring 3');
  const hasProsperosCoins =
    slotMap.has("Prospero's Coin 1") || slotMap.has("Prospero's Coin 2");
  const extraLimbSlots = (['Arm 1', 'Arm 2', 'Leg 1', 'Leg 2'] as const).filter((s) =>
    slotMap.has(s)
  );
  const hasThirdWeaponSet =
    (buildState?.weaponSetCount ?? 2) >= 3 ||
    slotMap.has('Weapon 1 Set 3') ||
    slotMap.has('Weapon 2 Set 3');
  const defaultWeaponSet: 1 | 2 | 3 =
    buildState?.defaultWeaponSet ?? (buildState?.useSecondWeaponSet ? 2 : 1);

  const mainHandSlotName =
    weaponSet === 1 ? 'Weapon 1' : weaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1 Set 3';
  const offHandSlotName =
    weaponSet === 1 ? 'Weapon 2' : weaponSet === 2 ? 'Weapon 2 Swap' : 'Weapon 2 Set 3';

  useEffect(() => {
    if (!hasThirdWeaponSet && weaponSet === 3) {
      setWeaponSet(1);
      setSelectedSlot((cur) => {
        if (cur === 'Weapon 1 Set 3') return 'Weapon 1';
        if (cur === 'Weapon 2 Set 3') return 'Weapon 2';
        return cur;
      });
    }
  }, [hasThirdWeaponSet, weaponSet]);

  const handleSwitchWeaponSet = (nextSet: 1 | 2 | 3) => {
    setWeaponSet(nextSet);
    setEditingSocketIdx(null);
    if (
      selectedSlot === 'Weapon 1' ||
      selectedSlot === 'Weapon 1 Swap' ||
      selectedSlot === 'Weapon 1 Set 3'
    ) {
      setSelectedSlot(
        nextSet === 1 ? 'Weapon 1' : nextSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1 Set 3'
      );
    } else if (
      selectedSlot === 'Weapon 2' ||
      selectedSlot === 'Weapon 2 Swap' ||
      selectedSlot === 'Weapon 2 Set 3'
    ) {
      setSelectedSlot(
        nextSet === 1 ? 'Weapon 2' : nextSet === 2 ? 'Weapon 2 Swap' : 'Weapon 2 Set 3'
      );
    }
  };

  const handleSelectSlot = (slotName: string) => {
    setSelectedSlot(slotName);
    setMobilePane('inspector');
    setEditingSocketIdx(null);
    setRuneQuery('');
    setCompareState(null);
    if (slotName === 'Weapon 1' || slotName === 'Weapon 2') setWeaponSet(1);
    if (slotName === 'Weapon 1 Swap' || slotName === 'Weapon 2 Swap') setWeaponSet(2);
    if (slotName === 'Weapon 1 Set 3' || slotName === 'Weapon 2 Set 3') setWeaponSet(3);
  };

  const handleCompareCandidate = async (title: string, rawText: string) => {
    if (!xml) return;
    setComparing(true);
    setParseError('');
    try {
      const res = await compareItemApi(xml, rawText, selectedSlot);
      if (!res.ok) {
        setParseError(res.error || '装备对比计算失败');
      } else {
        setCompareState({ title, rawText, result: res });
      }
    } catch (err) {
      setParseError((err as Error).message);
    } finally {
      setComparing(false);
    }
  };

  // 当前槽位适用的全部传奇装备（426 件按槽位自动过滤）
  const slotUniques = useMemo(() => {
    return uniquesMeta.filter((u) => u.validSlots.includes(selectedSlot));
  }, [uniquesMeta, selectedSlot]);

  const filteredUniques = useMemo(() => {
    const terms = expandCnQueryToTerms(uniqueQuery);
    if (terms.length === 0) return slotUniques;
    return slotUniques.filter((u) =>
      matchesExpandedTerms(
        `${u.nameZhTw} ${u.name} ${u.baseNameZhTw} ${u.baseName} ${u.previewMods.join(' ')}`,
        terms
      )
    );
  }, [slotUniques, uniqueQuery]);

  // 当前锁定装备的可用符文列表
  const validRunes = useMemo(() => {
    if (!activeSlotState || activeSlotState.id <= 0) return [];
    return getValidRunesForSlot(activeSlotState, runesMeta);
  }, [activeSlotState, runesMeta]);

  const filteredRunes = useMemo(() => {
    const terms = expandCnQueryToTerms(runeQuery);
    if (terms.length === 0) return validRunes.slice(0, 40);
    return validRunes
      .filter((r) =>
        matchesExpandedTerms(
          `${r.nameZhTw} ${r.name} ${r.mods.map((m) => `${m.zhTw} ${m.en}`).join(' ')}`,
          terms
        )
      )
      .slice(0, 40);
  }, [validRunes, runeQuery]);

  const handleParsePaste = async (text: string) => {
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
      setCompareState(null);

      const decision = pickBestTargetSlot(
        parsed,
        selectedSlot,
        weaponSet,
        slotMap,
        hasThirdRing,
        hasThirdWeaponSet
      );
      if (parsed.isJewel) {
        setSlotDetectNote('检测到这是珠宝，请切回天赋树视图点击空珠宝孔进行镶嵌。');
      } else if (decision.targetSlot && decision.autoSwitched) {
        handleSelectSlot(decision.targetSlot);
        const typeText =
          formatTerm(parsed.itemClassZhTw, termMode) ||
          parsed.resolvedBaseType ||
          parsed.baseNameEn;
        setSlotDetectNote(
          `已自动识别「${typeText}」，已为您切换到「${formatTerm(getSlotDisplayName(decision.targetSlot), termMode)}」`
        );
      } else if (decision.targetSlot) {
        const typeText =
          formatTerm(parsed.itemClassZhTw, termMode) ||
          parsed.resolvedBaseType ||
          parsed.baseNameEn;
        setSlotDetectNote(
          `识别为「${typeText}」，适用槽位：${formatTerm(getSlotDisplayName(decision.targetSlot), termMode)}`
        );
      }
    } catch (err) {
      setParseError((err as Error).message);
      setParsedPreview(null);
    } finally {
      setParsing(false);
    }
  };

  const renderDollSlot = (
    slotName: string,
    shortLabel: string,
    gridAreaClass: string,
    compact = false
  ) => {
    const slot = slotMap.get(slotName);
    const equipped = Boolean(slot && slot.id > 0);
    const selected = selectedSlot === slotName;
    const palette = getRarityColors(slot?.rarity ?? '', equipped);
    const title = getSlotDisplayTitle(slot, termMode);
    const runeSlots = slot?.runeSlots ?? [];
    const socketCount = slot?.socketCount ?? runeSlots.length;
    const iconUrl = equipped ? toProxiedIconUrl(slot?.icon) : undefined;

    return (
      <button
        key={slotName}
        type="button"
        onClick={() => handleSelectSlot(slotName)}
        onMouseEnter={(e) => {
          if (!equipped) return;
          const rect = rootRef.current?.getBoundingClientRect();
          if (rect) {
            setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
          }
          setHoveredSlotName(slotName);
        }}
        onMouseMove={(e) => {
          if (!equipped) return;
          const rect = rootRef.current?.getBoundingClientRect();
          if (rect) {
            setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
          }
        }}
        onMouseLeave={() => {
          setHoveredSlotName((prev) => (prev === slotName ? null : prev));
        }}
        className={`${gridAreaClass} relative overflow-hidden border text-left p-1 flex flex-col justify-between transition-colors cursor-pointer select-none ${
          palette.bg
        } ${
          selected
            ? 'border-[#FFB800] ring-1 ring-[#FFB800]/60'
            : equipped
              ? palette.border
              : 'border-dashed border-[#2A2F26] hover:border-[#4A5243]'
        }`}
      >
        {/* 装备高清背景贴图（居中自适应比例，保留底部可读遮罩） */}
        {equipped && iconUrl && (
          <div className="absolute inset-0 flex items-center justify-center p-2 pb-4 pointer-events-none">
            <img
              src={iconUrl}
              alt={title}
              loading="lazy"
              className="max-h-full max-w-full object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]"
            />
          </div>
        )}

        {/* 顶行：部位标签 + 污染标志 */}
        <div className="relative z-10 flex items-center justify-between gap-1 w-full">
          <span className="text-[9px] px-1 bg-[#0B0C0A]/75 text-[#9DA596] truncate">
            {shortLabel}
          </span>
          {equipped && slot?.corrupted && (
            <span className="text-[9px] px-1 bg-[#2A1111]/90 border border-[#FF3B30]/50 text-[#FF3B30] shrink-0">
              {formatTerm('污', termMode)}
            </span>
          )}
        </div>

        {/* 中部空占位或文字叠加 */}
        {!equipped && (
          <div className="my-auto text-center text-[10px] text-[#454B40]">空</div>
        )}

        {/* 底行：暗底中文名条 + 格内符文孔位点 */}
        {equipped && (
          <div className="relative z-10 mt-auto w-full space-y-0.5">
            {socketCount > 0 && (
              <div className="flex items-center justify-center gap-1">
                {Array.from({ length: socketCount }, (_, idx) => {
                  const filled = Boolean(runeSlots[idx]?.en);
                  return (
                    <span
                      key={idx}
                      title={
                        filled
                          ? formatTerm(runeSlots[idx].zhTw, termMode)
                          : '空符文槽'
                      }
                      className={`inline-block w-2 h-2 rotate-45 border ${
                        filled
                          ? 'bg-[#00E5FF] border-[#80F3FF] shadow-[0_0_4px_#00E5FF]'
                          : 'bg-[#0B0C0A] border-[#788070]'
                      }`}
                    />
                  );
                })}
              </div>
            )}
            <div
              className={`w-full text-center px-0.5 py-0.5 bg-[#0B0C0A]/82 truncate font-medium leading-none ${
                compact ? 'text-[9px]' : 'text-[10px]'
              } ${palette.title}`}
            >
              {title}
            </div>
          </div>
        )}
      </button>
    );
  };

  const selectedSlotLabel = formatTerm(
    SLOT_LABELS_ZH[selectedSlot] ?? EXTRA_SLOT_LABELS_ZH[selectedSlot] ?? selectedSlot,
    termMode
  );

  // 右侧详情区符文计算参数
  const activeSocketCount = activeSlotState?.socketCount ?? activeSlotState?.runeSlots?.length ?? 0;
  const activeRuneSlots = activeSlotState?.runeSlots ?? [];
  const activeStdLimit = activeSlotState?.standardSocketLimit ?? 0;
  const activeMaxLimit =
    activeSlotState?.maxSocketLimit ?? Math.max(activeSocketCount, activeStdLimit);
  const activeOverStandard = activeSocketCount > activeStdLimit;
  const activeUnlockedExtra =
    Boolean(activeSlotState?.corrupted) ||
    activeOverStandard ||
    Boolean(extraSocketUnlocked[selectedSlot]);
  const activeAllowedMax = activeUnlockedExtra
    ? activeMaxLimit
    : Math.max(activeSocketCount, activeStdLimit);

  return (
    <main
      ref={rootRef}
      className="flex-1 relative bg-[#0B0C0A] overflow-hidden flex flex-col lg:flex-row min-w-0"
    >
      {/* 左区：PoE2 游戏内人偶装备网格 */}
      <div
        className={`${
          mobilePane === 'doll' ? 'flex' : 'hidden'
        } lg:flex flex-1 lg:flex-none lg:w-[420px] xl:w-[450px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#252922] bg-[#0D0F0C] p-2.5 sm:p-3 overflow-y-auto flex-col gap-3`}
      >
        {/* 顶部栏：标题 + 武器集 I/II 切换 */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#252922]">
          <div>
            <div className="text-xs font-semibold text-[#FFB800] tracking-wide">
              角色装备面板
            </div>
            {buildState && (
              <div className="text-[10px] text-[#8E9587] mt-0.5">
                {formatTerm(buildState.classNameZhTw, termMode)} ·{' '}
                {formatTerm(buildState.ascendClassNameZhTw, termMode)} · Lv {buildState.level}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center bg-[#171A15] border border-[#252922] text-[11px]">
              <button
                type="button"
                onClick={() => handleSwitchWeaponSet(1)}
                className={`px-2 py-1 cursor-pointer ${
                  weaponSet === 1
                    ? 'bg-[#FF3B30] text-[#0B0C0A] font-semibold'
                    : 'text-[#8E9587] hover:text-[#E6E8E3]'
                }`}
              >
                一号手 I
              </button>
              <button
                type="button"
                onClick={() => handleSwitchWeaponSet(2)}
                className={`px-2 py-1 border-l border-[#252922] cursor-pointer ${
                  weaponSet === 2
                    ? 'bg-[#00E676] text-[#0B0C0A] font-semibold'
                    : 'text-[#8E9587] hover:text-[#E6E8E3]'
                }`}
              >
                二号手 II
              </button>
              {hasThirdWeaponSet && (
                <button
                  type="button"
                  onClick={() => handleSwitchWeaponSet(3)}
                  title="决斗者升华「Manifold Master」解锁的第三套武器"
                  className={`px-2 py-1 border-l border-[#252922] cursor-pointer ${
                    weaponSet === 3
                      ? 'bg-[#38BDF8] text-[#0B0C0A] font-semibold'
                      : 'text-[#8E9587] hover:text-[#E6E8E3]'
                  }`}
                >
                  三号手 III
                </button>
              )}
            </div>
            {buildState && (
              <button
                type="button"
                disabled={loading || defaultWeaponSet === weaponSet}
                onClick={() => onMutate({ activeWeaponSet: weaponSet })}
                title="将当前查看的武器集设为“通用”技能默认手持套装并重算"
                className={`px-2 py-1 border text-[10px] cursor-pointer ${
                  defaultWeaponSet === weaponSet
                    ? 'border-[#FFB800]/60 bg-[#221D10] text-[#FFB800] cursor-default'
                    : 'border-[#363C31] bg-[#171A15] text-[#8E9587] hover:text-[#FFB800] hover:border-[#FFB800]'
                }`}
              >
                {defaultWeaponSet === weaponSet
                  ? '默认手持'
                  : '设为默认手持'}
              </button>
            )}
          </div>
        </div>

        {/* PoE2 经典人偶主网格（7 行 x 5 列精密栅格） */}
        <div className="bg-[#0B0C0A] border border-[#252922] p-2 sm:p-2.5">
          <div className="grid grid-cols-5 grid-rows-[42px_42px_42px_42px_42px_42px_48px] sm:grid-rows-[48px_48px_48px_48px_48px_48px_52px] gap-1 sm:gap-1.5">
            {/* 主手武器：第1列 1-6行 */}
            {renderDollSlot(
              mainHandSlotName,
              weaponSet === 1 ? '主手 I' : weaponSet === 2 ? '主手 II' : '主手 III',
              'col-start-1 row-start-1 row-span-6'
            )}

            {/* 副手/盾牌：第5列 1-6行 */}
            {renderDollSlot(
              offHandSlotName,
              weaponSet === 1 ? '副手 I' : weaponSet === 2 ? '副手 II' : '副手 III',
              'col-start-5 row-start-1 row-span-6'
            )}

            {/* 头部：第3列 1-2行 */}
            {renderDollSlot('Helmet', '头部', 'col-start-3 row-start-1 row-span-2')}

            {/* 项链：第4列 第2行 */}
            {renderDollSlot('Amulet', '项链', 'col-start-4 row-start-2 row-span-1', true)}

            {/* 戒指 1：第2列 第3行 */}
            {renderDollSlot('Ring 1', '戒 1', 'col-start-2 row-start-3 row-span-1', true)}

            {/* 胸甲：第3列 3-5行 */}
            {renderDollSlot('Body Armour', '胸甲', 'col-start-3 row-start-3 row-span-3')}

            {/* 戒指 2：第4列 第3行 */}
            {renderDollSlot('Ring 2', '戒 2', 'col-start-4 row-start-3 row-span-1', true)}

            {/* 手套：第2列 4-5行 */}
            {renderDollSlot('Gloves', '手套', 'col-start-2 row-start-4 row-span-2')}

            {/* 鞋子：第4列 4-5行 */}
            {renderDollSlot('Boots', '鞋子', 'col-start-4 row-start-4 row-span-2')}

            {/* 腰带：第3列 第6行 */}
            {renderDollSlot('Belt', '腰带', 'col-start-3 row-start-6 row-span-1', true)}

            {/* 仪式师额外戒指 3（若激活） */}
            {hasThirdRing &&
              renderDollSlot('Ring 3', '戒 3', 'col-start-2 row-start-6 row-span-1', true)}

            {/* 底栏药剂与护符托盘：第7行 */}
            {renderDollSlot('Flask 1', '血瓶', 'col-start-1 row-start-7 row-span-1', true)}
            {renderDollSlot('Charm 1', '护符 1', 'col-start-2 row-start-7 row-span-1', true)}
            {renderDollSlot('Charm 2', '护符 2', 'col-start-3 row-start-7 row-span-1', true)}
            {renderDollSlot('Charm 3', '护符 3', 'col-start-4 row-start-7 row-span-1', true)}
            {renderDollSlot('Flask 2', '蓝瓶', 'col-start-5 row-start-7 row-span-1', true)}
          </div>
        </div>

        {/* 1.0 专属扩展槽位：暗影刺客硬币槽 & 已穿戴的超然肢体 */}
        {(hasProsperosCoins || extraLimbSlots.length > 0) && (
          <div className="bg-[#0B0C0A] border border-[#252922] p-2 space-y-1.5">
            <div className="text-[10px] font-semibold text-[#FFB800]">
              1.0 专属扩展槽位
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 auto-rows-[48px]">
              {slotMap.has("Prospero's Coin 1") &&
                renderDollSlot("Prospero's Coin 1", '硬币 1', 'col-span-1 row-span-1', true)}
              {slotMap.has("Prospero's Coin 2") &&
                renderDollSlot("Prospero's Coin 2", '硬币 2', 'col-span-1 row-span-1', true)}
              {extraLimbSlots.map((limbSlot) => {
                const label =
                  limbSlot === 'Arm 1'
                    ? '右臂'
                    : limbSlot === 'Arm 2'
                      ? '左臂'
                      : limbSlot === 'Leg 1'
                        ? '右腿'
                        : '左腿';
                return renderDollSlot(limbSlot, label, 'col-span-1 row-span-1', true);
              })}
            </div>
          </div>
        )}

        {/* 天赋树已激活珠宝插槽快捷区 */}
        {(buildState?.jewels?.length ?? 0) > 0 && (
          <div className="bg-[#0B0C0A] border border-[#252922] p-2 space-y-1.5">
            <div className="text-[10px] font-semibold text-[#00E5FF] flex items-center gap-1.5">
              <Gem className="w-3 h-3" />
              天赋树珠宝插槽 ({buildState!.jewels.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {buildState!.jewels.map((j) => {
                const equipped = j.itemId > 0;
                const isUnique = (j.rarity || '').toUpperCase() === 'UNIQUE';
                const label = equipped
                  ? isUnique
                    ? formatTerm(j.nameZhTw, termMode) || j.name
                    : formatTerm(j.baseNameZhTw, termMode) || j.baseName
                  : `空 #${j.nodeId}`;
                return (
                  <button
                    key={j.nodeId}
                    type="button"
                    onClick={() => onOpenJewelSocket(j.nodeId)}
                    className={`px-2 py-1 text-[10px] border cursor-pointer flex items-center gap-1.5 ${
                      equipped
                        ? isUnique
                          ? 'bg-[#19120D] border-[#9B5125] text-[#E07A3E] hover:border-[#E07A3E]'
                          : 'bg-[#17150D] border-[#946C14] text-[#FFB800] hover:border-[#FFB800]'
                        : 'bg-[#111310] border-[#252922] text-[#5A6055] hover:border-[#00E5FF]'
                    }`}
                  >
                    {equipped && toProxiedIconUrl(j.icon) && (
                      <img
                        src={toProxiedIconUrl(j.icon)}
                        alt=""
                        loading="lazy"
                        className="w-3.5 h-3.5 object-contain shrink-0"
                      />
                    )}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setMobilePane('inspector')}
          className="lg:hidden w-full py-2 px-3 bg-[#171A15] border border-[#FFB800]/60 text-xs text-[#FFB800] font-medium cursor-pointer"
        >
          查看 / 编辑已选槽位（{selectedSlotLabel}）→
        </button>

        <div className="hidden lg:block text-[10px] text-[#5A6055] leading-relaxed">
          提示：悬停人偶格子查看完整中文浮窗；点击任意格子在右侧切换传奇装备库、粘贴导入或调整符文孔位。
        </div>
      </div>

      {/* 右区：当前锁定槽位详情 / 传奇装备库 / 繁中剪贴板导入 */}
      <div
        className={`${
          mobilePane === 'inspector' ? 'flex' : 'hidden'
        } lg:flex flex-1 flex-col min-w-0 min-h-0 bg-[#0B0C0A]`}
      >
        <div className="flex lg:hidden items-center justify-between px-3 py-2 bg-[#141713] border-b border-[#252922] shrink-0">
          <button
            type="button"
            onClick={() => setMobilePane('doll')}
            className="text-xs text-[#FFB800] font-medium cursor-pointer"
          >
            ← 返回人偶总览
          </button>
          <span className="text-[11px] text-[#8E9587]">{selectedSlotLabel}</span>
        </div>
        {/* 锁定槽位头栏 */}
        <div className="px-4 py-2.5 bg-[#111310] border-b border-[#252922] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="text-[10px] text-[#8E9587]">当前锁定槽位</div>
            <div className="text-xs font-semibold text-[#FFB800] truncate">
              {selectedSlotLabel}
              {activeSlotState && activeSlotState.id > 0 && (
                <span className="ml-2 text-[#E6E8E3] font-normal">
                  · {getSlotDisplayTitle(activeSlotState, termMode)}
                </span>
              )}
            </div>
          </div>
          {activeSlotState && activeSlotState.id > 0 && (
            <button
              type="button"
              disabled={loading}
              onClick={() => onMutate({ clearSlot: selectedSlot })}
              className="flex items-center gap-1 px-2 py-1 text-[11px] border border-[#362222] text-[#FF3B30] hover:bg-[#241212] disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Trash2 className="w-3 h-3" />
              卸下此槽位
            </button>
          )}
        </div>

        {/* 右侧四合一操作 Tabs */}
        <div className="grid grid-cols-4 border-b border-[#252922] bg-[#111310] shrink-0">
          <button
            type="button"
            onClick={() => setInspectorTab('detail')}
            className={`py-2 text-[11px] font-medium flex items-center justify-center gap-1 border-r border-[#252922] cursor-pointer ${
              inspectorTab === 'detail'
                ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            详情符文
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('craft')}
            className={`py-2 text-[11px] font-medium flex items-center justify-center gap-1 border-r border-[#252922] cursor-pointer ${
              inspectorTab === 'craft'
                ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <Hammer className="w-3 h-3" />
            词条打造
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('uniques')}
            className={`py-2 text-[11px] font-medium flex items-center justify-center gap-1 border-r border-[#252922] cursor-pointer ${
              inspectorTab === 'uniques'
                ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <BookOpen className="w-3 h-3" />
            传奇 ({slotUniques.length})
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('paste')}
            className={`py-2 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
              inspectorTab === 'paste'
                ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <ClipboardPaste className="w-3 h-3" />
            粘贴装备
          </button>
        </div>

        {/* 右侧主体滚动区 */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {compareState && calc && (
            <ItemCompareCard
              currentCalc={calc}
              compare={compareState.result}
              title={compareState.title}
              loading={loading}
              onEquip={() => {
                const rawText = compareState.rawText;
                setCompareState(null);
                onMutate({
                  equipItem: { slotName: selectedSlot, rawText }
                });
              }}
              onClose={() => setCompareState(null)}
            />
          )}
          {/* Tab 1: 当前详情与逐孔位符文编辑器 */}
          {inspectorTab === 'detail' && (
            <>
              {!activeSlotState || activeSlotState.id <= 0 ? (
                <div className="border border-dashed border-[#252922] bg-[#111310] p-4 text-xs text-[#8E9587] space-y-2">
                  <div>当前「{selectedSlotLabel}」暂无穿戴装备。</div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setInspectorTab('uniques')}
                      className="px-2.5 py-1 text-[11px] bg-[#171A15] border border-[#FFB800] text-[#FFB800] cursor-pointer"
                    >
                      浏览此部位传奇库 ({slotUniques.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectorTab('paste')}
                      className="px-2.5 py-1 text-[11px] bg-[#171A15] border border-[#363C31] text-[#E6E8E3] cursor-pointer"
                    >
                      粘贴游戏内装备
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* 装备概览头卡 */}
                  <div className="border border-[#252922] bg-[#111310] p-3 flex items-center gap-3">
                    {toProxiedIconUrl(activeSlotState.icon) && (
                      <img
                        src={toProxiedIconUrl(activeSlotState.icon)}
                        alt=""
                        className="w-12 h-12 object-contain bg-[#0B0C0A] border border-[#252922] p-1 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm font-semibold truncate ${
                            getRarityColors(activeSlotState.rarity, true).title
                          }`}
                        >
                          {getSlotDisplayTitle(activeSlotState, termMode)}
                        </span>
                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 border border-[#252922] bg-[#0B0C0A] text-[#8E9587]">
                          {formatTerm(
                            RARITY_LABELS_ZH[(activeSlotState.rarity || '').toUpperCase()] ??
                              activeSlotState.rarity,
                            termMode
                          )}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8E9587] flex items-center flex-wrap gap-2">
                        <span>
                          {(activeSlotState.rarity || '').toUpperCase() === 'UNIQUE'
                            ? formatTerm(activeSlotState.baseNameZhTw, termMode) ||
                              activeSlotState.baseName
                            : activeSlotState.name}
                        </span>
                        {activeSlotState.itemLevel !== undefined && (
                          <span>· 物品等级 {activeSlotState.itemLevel}</span>
                        )}
                        {activeSlotState.quality !== undefined &&
                          activeSlotState.quality > 0 && (
                            <span className="text-[#00E676]">
                              · 品质 +{activeSlotState.quality}%
                            </span>
                          )}
                        {activeSlotState.corrupted && (
                          <span className="text-[#FF3B30] font-semibold">
                            · {formatTerm('已汙染', termMode)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 符文插槽管理器 */}
                  {activeMaxLimit > 0 && (
                    <div className="border border-[#252922] bg-[#111310] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div>
                          <span className="text-[#E6E8E3] font-semibold">
                            符文插槽 {activeSocketCount}/{activeAllowedMax}
                          </span>
                          <span className="ml-2 text-[#8E9587]">
                            {activeOverStandard
                              ? `标准 ${activeStdLimit} 孔 · 含额外 +${activeSocketCount - activeStdLimit} 孔`
                              : `标准固定 ${activeStdLimit} 孔`}
                          </span>
                          {activeSlotState.augmentRestrict === 'SoulCore' && (
                            <span className="ml-2 px-1 py-0.5 text-[10px] border border-[#1E4A52] bg-[#0E1E22] text-[#00E5FF]">
                              {formatTerm('僅限靈魂核心', termMode)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={loading || activeSocketCount <= 0}
                            onClick={() => {
                              const nextCount = Math.max(0, activeSocketCount - 1);
                              const nextRunes = activeRuneSlots
                                .slice(0, nextCount)
                                .map((r) => r.en);
                              setEditingSocketIdx(null);
                              onMutate({
                                updateItemRunes: {
                                  slotName: selectedSlot,
                                  socketCount: nextCount,
                                  runes: nextRunes
                                }
                              });
                            }}
                            className="w-5 h-5 border border-[#252922] bg-[#171A15] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-35 cursor-pointer"
                          >
                            -
                          </button>
                          <button
                            type="button"
                            disabled={loading || activeSocketCount >= activeAllowedMax}
                            onClick={() => {
                              const nextCount = Math.min(
                                activeAllowedMax,
                                activeSocketCount + 1
                              );
                              const nextRunes = Array.from(
                                { length: nextCount },
                                (_, i) => activeRuneSlots[i]?.en ?? ''
                              );
                              onMutate({
                                updateItemRunes: {
                                  slotName: selectedSlot,
                                  socketCount: nextCount,
                                  runes: nextRunes
                                }
                              });
                            }}
                            className="w-5 h-5 border border-[#252922] bg-[#171A15] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-35 cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      {!activeSlotState.corrupted &&
                        !activeOverStandard &&
                        activeMaxLimit > activeStdLimit && (
                          <label className="flex items-center gap-1.5 text-[10px] text-[#8E9587] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={Boolean(extraSocketUnlocked[selectedSlot])}
                              onChange={(e) =>
                                setExtraSocketUnlocked((prev) => ({
                                  ...prev,
                                  [selectedSlot]: e.target.checked
                                }))
                              }
                              className="accent-[#FFB800]"
                            />
                            解锁污染 / 卓越额外孔上限（最高 {activeMaxLimit} 孔）
                          </label>
                        )}

                      <div className="space-y-1.5">
                        {Array.from({ length: activeSocketCount }, (_, idx) => {
                          const cur = activeRuneSlots[idx] ?? { en: '', zhTw: '' };
                          const isOpen = editingSocketIdx === idx;
                          return (
                            <div key={idx} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 px-2 py-1.5 bg-[#0B0C0A] border border-[#252922] text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-[10px] text-[#5A6055] shrink-0">
                                    孔 #{idx + 1}
                                  </span>
                                  {cur.en && toProxiedIconUrl(cur.icon) && (
                                    <img
                                      src={toProxiedIconUrl(cur.icon)}
                                      alt=""
                                      loading="lazy"
                                      className="w-4 h-4 object-contain shrink-0"
                                    />
                                  )}
                                  <span
                                    className={`truncate ${
                                      cur.en ? 'text-[#00E5FF]' : 'text-[#5A6055]'
                                    }`}
                                  >
                                    {cur.en
                                      ? formatTerm(cur.zhTw, termMode) || cur.en
                                      : '空符文槽'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                                  <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() => {
                                      setRuneQuery('');
                                      setEditingSocketIdx(isOpen ? null : idx);
                                    }}
                                    className="px-2 py-0.5 border border-[#252922] text-[#FFB800] hover:border-[#FFB800] cursor-pointer"
                                  >
                                    {isOpen ? '收起' : cur.en ? '更换' : '镶嵌'}
                                  </button>
                                  {cur.en && (
                                    <button
                                      type="button"
                                      disabled={loading}
                                      onClick={() => {
                                        const nextRunes = Array.from(
                                          { length: activeSocketCount },
                                          (_, i) =>
                                            i === idx ? '' : activeRuneSlots[i]?.en ?? ''
                                        );
                                        setEditingSocketIdx(null);
                                        onMutate({
                                          updateItemRunes: {
                                            slotName: selectedSlot,
                                            socketCount: activeSocketCount,
                                            runes: nextRunes
                                          }
                                        });
                                      }}
                                      className="px-1.5 py-0.5 text-[#5A6055] hover:text-[#FF3B30] cursor-pointer"
                                    >
                                      清空
                                    </button>
                                  )}
                                </div>
                              </div>

                              {isOpen && (
                                <div className="border border-[#00E5FF]/50 bg-[#0B0C0A] p-2 space-y-1.5">
                                  <input
                                    type="text"
                                    value={runeQuery}
                                    onChange={(e) => setRuneQuery(e.target.value)}
                                    placeholder="简搜繁筛选符文/灵魂核心，如 抗性 / 法术 / 护盾..."
                                    className="w-full bg-[#171A15] border border-[#252922] px-2 py-1 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#00E5FF]"
                                  />
                                  <div className="max-h-44 overflow-y-auto divide-y divide-[#1A1D17] border border-[#252922]">
                                    {filteredRunes.map((opt) => (
                                      <button
                                        key={opt.name}
                                        type="button"
                                        disabled={loading}
                                        onClick={() => {
                                          const nextRunes = Array.from(
                                            { length: activeSocketCount },
                                            (_, i) =>
                                              i === idx
                                                ? opt.name
                                                : activeRuneSlots[i]?.en ?? ''
                                          );
                                          setEditingSocketIdx(null);
                                          setRuneQuery('');
                                          onMutate({
                                            updateItemRunes: {
                                              slotName: selectedSlot,
                                              socketCount: activeSocketCount,
                                              runes: nextRunes
                                            }
                                          });
                                        }}
                                        className="w-full text-left px-2 py-1.5 hover:bg-[#171A15] cursor-pointer space-y-0.5"
                                      >
                                        <div className="flex items-center justify-between gap-2 text-xs">
                                          <span className="flex items-center gap-1.5 text-[#00E5FF] font-medium min-w-0">
                                            {toProxiedIconUrl(opt.icon) && (
                                              <img
                                                src={toProxiedIconUrl(opt.icon)}
                                                alt=""
                                                loading="lazy"
                                                className="w-4 h-4 object-contain shrink-0"
                                              />
                                            )}
                                            <span className="truncate">
                                              {formatTerm(opt.nameZhTw, termMode)}
                                            </span>
                                          </span>
                                          {opt.limit !== undefined && (
                                            <span className="text-[10px] text-[#FFB800]">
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
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 全部中文词条明细 */}
                  <div className="border border-[#252922] bg-[#111310] p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#8E9587]">
                      全部装备词条 ({activeSlotState.mods?.length ?? 0})
                    </div>
                    {activeSlotState.mods && activeSlotState.mods.length > 0 ? (
                      <div className="space-y-1.5 text-xs leading-relaxed">
                        {activeSlotState.mods.map((m, idx) => (
                          <div key={idx} className="flex items-start gap-1.5">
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
                              className={m.translated ? 'text-[#E6E8E3]' : 'text-[#8E9587]'}
                            >
                              {m.translated ? formatTerm(m.zhTw, termMode) : m.en}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-[#5A6055]">暂无词条明细</div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Tab 2: 市集风词条打造器 */}
          {inspectorTab === 'craft' && (
            <ItemModCraftPanel
              selectedSlot={selectedSlot}
              selectedSlotLabel={selectedSlotLabel}
              activeSlotState={activeSlotState}
              itemBases={itemBasesMeta}
              xml={xml}
              loading={loading}
              comparing={comparing}
              termMode={termMode}
              onCompareCandidate={handleCompareCandidate}
              onEquipCrafted={(rawText) => {
                setCompareState(null);
                onMutate({ equipItem: { slotName: selectedSlot, rawText } });
              }}
            />
          )}

          {/* Tab 3: 按当前槽位过滤的 PoB2 传奇装备库 */}
          {inspectorTab === 'uniques' && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 bg-[#111310] border border-[#252922] px-2.5 py-1.5">
                <Search className="w-3.5 h-3.5 text-[#8E9587] shrink-0" />
                <input
                  type="text"
                  value={uniqueQuery}
                  onChange={(e) => setUniqueQuery(e.target.value)}
                  placeholder={`在「${selectedSlotLabel}」中简搜繁，如 精魂 / 抗性 / 能量护盾...`}
                  className="flex-1 bg-transparent text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none"
                />
              </div>

              {filteredUniques.length === 0 ? (
                <div className="p-4 border border-[#252922] bg-[#111310] text-xs text-[#5A6055]">
                  当前槽位暂无匹配的传奇装备。
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredUniques.map((u, idx) => (
                    <div
                      key={`${u.name}-${idx}`}
                      className="border border-[#252922] bg-[#111310] p-2.5 flex items-start justify-between gap-2.5 hover:border-[#9B5125]"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {toProxiedIconUrl(u.icon) && (
                          <img
                            src={toProxiedIconUrl(u.icon)}
                            alt={u.nameZhTw}
                            loading="lazy"
                            className="w-11 h-11 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                          />
                        )}
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-[#E07A3E]">
                              {formatTerm(u.nameZhTw, termMode)}
                            </span>
                            {u.nameZhTw !== u.name && (
                              <span className="text-[10px] text-[#5A6055]">{u.name}</span>
                            )}
                            <span className="text-[10px] px-1 border border-[#252922] bg-[#171A15] text-[#8E9587]">
                              {formatTerm(u.baseNameZhTw, termMode)}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#A8B0A0] space-y-0.5">
                            {u.previewMods.slice(0, 6).map((pm, i) => (
                              <div key={i}>· {formatTerm(pm, termMode)}</div>
                            ))}
                            {u.previewMods.length > 6 && (
                              <div className="text-[10px] text-[#5A6055]">
                                … 其余 {u.previewMods.length - 6} 条词缀
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col gap-1">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => {
                            setCompareState(null);
                            onMutate({
                              equipItem: { slotName: selectedSlot, rawText: u.rawTemplate }
                            });
                          }}
                          className="px-2.5 py-1 text-xs font-medium bg-[#E07A3E] text-[#0B0C0A] hover:bg-[#f08b4f] disabled:opacity-40 cursor-pointer"
                        >
                          穿戴
                        </button>
                        <button
                          type="button"
                          disabled={comparing || !xml}
                          onClick={() =>
                            void handleCompareCandidate(
                              formatTerm(u.nameZhTw, termMode) || u.name,
                              u.rawTemplate
                            )
                          }
                          className="px-2 py-0.5 text-[11px] border border-[#FFB800]/60 bg-[#171A15] text-[#FFB800] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          对比
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: 游戏内繁中 Ctrl+C 剪贴板导入当前槽位 */}
          {inspectorTab === 'paste' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#8E9587] flex items-center gap-1.5">
                  <Swords className="w-3.5 h-3.5 text-[#FFB800]" />
                  目标槽位：「{selectedSlotLabel}」
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPasteText(SAMPLE_ZHTW_RING);
                    void handleParsePaste(SAMPLE_ZHTW_RING);
                  }}
                  className="text-[11px] text-[#FFB800] underline cursor-pointer"
                >
                  填入测试戒指
                </button>
              </div>

              {slotDetectNote && (
                <div
                  className={`px-2 py-1.5 text-[11px] border ${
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

              {parsedPreview?.suggestedSlots &&
                parsedPreview.suggestedSlots.filter(
                  (s) =>
                    (s !== 'Ring 3' || hasThirdRing) &&
                    ((s !== 'Weapon 1 Set 3' && s !== 'Weapon 2 Set 3') || hasThirdWeaponSet) &&
                    (!s.startsWith("Prospero's Coin") || hasProsperosCoins) &&
                    ((s !== 'Arm 1' && s !== 'Arm 2' && s !== 'Leg 1' && s !== 'Leg 2') ||
                      slotMap.has(s))
                ).length > 1 && (
                  <div className="flex items-center flex-wrap gap-1 text-[10px]">
                    <span className="text-[#8E9587]">可选槽位:</span>
                    {parsedPreview.suggestedSlots
                      .filter(
                        (s) =>
                          (s !== 'Ring 3' || hasThirdRing) &&
                          ((s !== 'Weapon 1 Set 3' && s !== 'Weapon 2 Set 3') ||
                            hasThirdWeaponSet) &&
                          (!s.startsWith("Prospero's Coin") || hasProsperosCoins) &&
                          ((s !== 'Arm 1' && s !== 'Arm 2' && s !== 'Leg 1' && s !== 'Leg 2') ||
                            slotMap.has(s))
                      )
                      .map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => handleSelectSlot(s)}
                          className={`px-1.5 py-0.5 border cursor-pointer ${
                            selectedSlot === s
                              ? 'border-[#FFB800] bg-[#1F1A0E] text-[#FFB800] font-medium'
                              : 'border-[#252922] bg-[#141713] text-[#8E9587] hover:text-[#E6E8E3]'
                          }`}
                        >
                          {formatTerm(getSlotDisplayName(s), termMode)}
                        </button>
                      ))}
                  </div>
                )}

              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text');
                  if (pasted) setTimeout(() => void handleParsePaste(pasted), 20);
                }}
                placeholder="支持游戏内繁/简中 Ctrl+C 或市集英文复制文本，直接 Ctrl+V 粘贴..."
                className="w-full bg-[#111310] border border-[#252922] p-2.5 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
              />

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={parsing || !pasteText.trim()}
                  onClick={() => void handleParsePaste(pasteText)}
                  className="flex-1 py-1.5 text-xs bg-[#171A15] border border-[#363C31] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer"
                >
                  {parsing ? '解析中...' : '解析词条'}
                </button>
                <button
                  type="button"
                  disabled={comparing || !parsedPreview || !xml}
                  onClick={() =>
                    parsedPreview &&
                    void handleCompareCandidate(
                      formatTerm(
                        parsedPreview.nameZhTw || parsedPreview.baseNameZhTw,
                        termMode
                      ) || parsedPreview.baseNameEn,
                      parsedPreview.englishItemText
                    )
                  }
                  className="px-3 py-1.5 text-xs bg-[#171A15] border border-[#FFB800]/60 text-[#FFB800] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer flex items-center gap-1"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  对比
                </button>
                <button
                  type="button"
                  disabled={loading || !parsedPreview}
                  onClick={() => {
                    if (!parsedPreview) return;
                    setCompareState(null);
                    onMutate({
                      equipItem: {
                        slotName: selectedSlot,
                        rawText: parsedPreview.englishItemText
                      }
                    });
                  }}
                  className="flex-1 py-1.5 text-xs font-medium bg-[#00E676] text-[#0B0C0A] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  穿戴并重算
                </button>
              </div>

              {parseError && (
                <div className="text-xs text-[#FF3B30] border border-[#FF3B30] bg-[#241212] p-2">
                  {parseError}
                </div>
              )}

              {parsedPreview && (
                <div className="bg-[#111310] border border-[#252922] p-2.5 space-y-1.5 text-[11px]">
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
                  {parsedPreview.parsedMods.map((m, idx) => (
                    <div key={idx} className="text-[#E6E8E3]">
                      <div>· {formatTerm(m.rawZhTw, termMode)}</div>
                      <div className="text-[10px] text-[#5A6055] pl-2 truncate">
                        → {m.englishText}
                      </div>
                    </div>
                  ))}
                  {parsedPreview.unparsedLines.length > 0 && (
                    <div className="pt-1 border-t border-[#362222] text-[#FF3B30] flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div>
                        未匹配词缀：{parsedPreview.unparsedLines.join(' | ')}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 游戏风鼠标悬停装备浮窗 */}
      {hoveredSlotState && hoveredSlotState.id > 0 && (
        <div
          style={{
            left: Math.min(
              mousePos.x + 18,
              (rootRef.current?.clientWidth ?? 800) - 330
            ),
            top: Math.max(
              8,
              Math.min(
                mousePos.y + 12,
                (rootRef.current?.clientHeight ?? 650) - 340
              )
            )
          }}
          className={`hidden lg:block absolute z-40 w-[315px] bg-[#0B0C0A]/98 border pointer-events-none shadow-2xl ${
            getRarityColors(hoveredSlotState.rarity, true).border
          }`}
        >
          <div
            className={`px-3 py-2 border-b border-[#252922] flex items-center justify-center gap-2.5 ${
              getRarityColors(hoveredSlotState.rarity, true).headerBg
            }`}
          >
            {toProxiedIconUrl(hoveredSlotState.icon) && (
              <img
                src={toProxiedIconUrl(hoveredSlotState.icon)}
                alt=""
                className="w-9 h-9 object-contain shrink-0 drop-shadow"
              />
            )}
            <div className="text-center min-w-0">
              <div
                className={`text-xs font-semibold truncate ${
                  getRarityColors(hoveredSlotState.rarity, true).title
                }`}
              >
                {getSlotDisplayTitle(hoveredSlotState, termMode)}
              </div>
              <div className="text-[10px] text-[#A8B0A0] truncate">
                {(hoveredSlotState.rarity || '').toUpperCase() === 'UNIQUE'
                  ? formatTerm(hoveredSlotState.baseNameZhTw, termMode) ||
                    hoveredSlotState.baseName
                  : hoveredSlotState.name}
              </div>
            </div>
          </div>

          <div className="p-2.5 space-y-2 text-[11px]">
            <div className="flex items-center justify-center flex-wrap gap-2 text-[10px] text-[#8E9587]">
              {hoveredSlotState.itemLevel !== undefined && (
                <span>物品等级 {hoveredSlotState.itemLevel}</span>
              )}
              {hoveredSlotState.quality !== undefined && hoveredSlotState.quality > 0 && (
                <span className="text-[#00E676]">品质 +{hoveredSlotState.quality}%</span>
              )}
              {(hoveredSlotState.socketCount ?? 0) > 0 && (
                <span className="text-[#00E5FF]">
                  {(hoveredSlotState.runeSlots ?? []).filter((r) => Boolean(r.en)).length}/
                  {hoveredSlotState.socketCount} 孔
                </span>
              )}
              {hoveredSlotState.corrupted && (
                <span className="text-[#FF3B30] font-semibold">
                  {formatTerm('已汙染', termMode)}
                </span>
              )}
            </div>

            {hoveredSlotState.runeSlots &&
              hoveredSlotState.runeSlots.some((r) => Boolean(r.en)) && (
                <div className="border-t border-[#252922] pt-1.5 flex flex-wrap gap-1 justify-center">
                  {hoveredSlotState.runeSlots.map((r, i) =>
                    r.en ? (
                      <span
                        key={i}
                        className="text-[10px] px-1.5 py-0.5 bg-[#0E1E22] border border-[#1E4A52] text-[#00E5FF]"
                      >
                        {formatTerm(r.zhTw, termMode)}
                      </span>
                    ) : null
                  )}
                </div>
              )}

            {hoveredSlotState.mods && hoveredSlotState.mods.length > 0 && (
              <div className="border-t border-[#252922] pt-1.5 space-y-1">
                {hoveredSlotState.mods.map((m, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 leading-snug">
                    {m.kind && m.kind !== 'explicit' && (
                      <span
                        className={`shrink-0 text-[9px] px-1 py-0 border mt-0.5 ${getModKindBadgeClass(
                          m.kind
                        )}`}
                      >
                        {formatTerm(MOD_KIND_LABELS_ZH[m.kind], termMode)}
                      </span>
                    )}
                    <span className={m.translated ? 'text-[#E6E8E3]' : 'text-[#8E9587]'}>
                      {m.translated ? formatTerm(m.zhTw, termMode) : m.en}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
