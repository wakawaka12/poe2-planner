import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ClipboardPaste,
  Gem,
  RefreshCw,
  X
} from 'lucide-react';
import type {
  CalcResult,
  EquippedItemState,
  ItemCompareResult,
  ParsedItemResult,
  TreeMetaResponse
} from '@poe2-planner/shared';
import { compareItemApi, parseZhTwItemApi } from '../api';
import {
  getSlotDisplayName,
  pickBestTargetSlot,
  RARITY_LABELS_ZH
} from '../utils/equipment';
import { formatTerm, type TermScriptMode } from '../utils/search';
import { ItemCompareCard } from './ItemCompareCard';

interface QuickPasteCompareModalProps {
  rawText: string;
  xml: string;
  calc: CalcResult | null;
  treeMeta: TreeMetaResponse | null;
  termMode: TermScriptMode;
  loading: boolean;
  onEquip: (slotName: string, englishItemText: string) => void;
  onSocketJewel: (nodeId: number, englishItemText: string) => void;
  onClose: () => void;
}

function getRarityTextClass(rarity: ParsedItemResult['rarity']): string {
  switch (rarity) {
    case 'UNIQUE':
      return 'text-[#AF6025] border-[#AF6025]/60 bg-[#1D130B]';
    case 'RARE':
      return 'text-[#FFB800] border-[#FFB800]/60 bg-[#1E1A0E]';
    case 'MAGIC':
      return 'text-[#8888FF] border-[#8888FF]/60 bg-[#121324]';
    default:
      return 'text-[#E6E8E3] border-[#363C31] bg-[#171A15]';
  }
}

export function QuickPasteCompareModal({
  rawText,
  xml,
  calc,
  treeMeta,
  termMode,
  loading,
  onEquip,
  onSocketJewel,
  onClose
}: QuickPasteCompareModalProps) {
  const [parsing, setParsing] = useState(true);
  const [parseError, setParseError] = useState('');
  const [parsed, setParsed] = useState<ParsedItemResult | null>(null);
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState('');
  const [compareResult, setCompareResult] = useState<ItemCompareResult | null>(null);

  const compareSeqRef = useRef(0);

  const slotMap = useMemo(() => {
    const map = new Map<string, EquippedItemState>();
    for (const item of calc?.state?.items ?? []) {
      map.set(item.slotName, item);
    }
    return map;
  }, [calc?.state?.items]);

  const hasThirdRing = useMemo(() => {
    return slotMap.has('Ring 3');
  }, [slotMap]);

  const hasThirdWeaponSet = useMemo(() => {
    return (
      (calc?.state?.weaponSetCount ?? 2) >= 3 ||
      slotMap.has('Weapon 1 Set 3') ||
      slotMap.has('Weapon 2 Set 3')
    );
  }, [calc?.state?.weaponSetCount, slotMap]);

  const defaultWeaponSet: 1 | 2 | 3 =
    calc?.state?.defaultWeaponSet ?? (calc?.state?.useSecondWeaponSet ? 2 : 1);

  const allocatedJewelSockets = useMemo(() => {
    if (!calc?.state?.tree.nodes || !treeMeta?.nodes) return [];
    const socketIds = new Set(
      treeMeta.nodes.filter((n) => n.isJewelSocket).map((n) => n.id)
    );
    const jewelByNode = new Map(
      (calc.state.jewels ?? []).map((j) => [j.nodeId, j])
    );
    return calc.state.tree.nodes
      .filter((nid) => socketIds.has(nid))
      .map((nid) => ({
        nodeId: nid,
        currentJewel: jewelByNode.get(nid) ?? null
      }));
  }, [calc?.state?.tree.nodes, calc?.state?.jewels, treeMeta?.nodes]);

  const runCompare = async (itemText: string, slotName: string) => {
    if (!xml || !slotName) return;
    const seq = ++compareSeqRef.current;
    setComparing(true);
    setCompareError('');
    setCompareResult(null);
    try {
      const res = await compareItemApi(xml, itemText, slotName);
      if (seq !== compareSeqRef.current) return;
      if (!res.ok) {
        setCompareError(res.error || '装备对比计算失败');
      } else {
        setCompareResult(res);
      }
    } catch (err) {
      if (seq !== compareSeqRef.current) return;
      setCompareError((err as Error).message);
    } finally {
      if (seq === compareSeqRef.current) {
        setComparing(false);
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    compareSeqRef.current++;
    setParsing(true);
    setParseError('');
    setParsed(null);
    setAvailableSlots([]);
    setSelectedSlot('');
    setComparing(false);
    setCompareError('');
    setCompareResult(null);

    (async () => {
      try {
        const res = await parseZhTwItemApi(rawText);
        if (!active) return;
        const item = res.parsed;
        setParsed(item);

        const decision = pickBestTargetSlot(
          item,
          '',
          defaultWeaponSet,
          slotMap,
          hasThirdRing,
          hasThirdWeaponSet
        );
        if (item.isJewel) {
          return;
        }
        const slots =
          decision.availableSlots.length > 0
            ? decision.availableSlots
            : decision.targetSlot
              ? [decision.targetSlot]
              : [];
        const picked = decision.targetSlot ?? slots[0] ?? '';
        setAvailableSlots(slots);
        setSelectedSlot(picked);
        if (picked && xml) {
          void runCompare(item.englishItemText || rawText, picked);
        }
      } catch (err) {
        if (!active) return;
        setParseError((err as Error).message);
      } finally {
        if (active) setParsing(false);
      }
    })();

    return () => {
      active = false;
    };
    // 仅在 rawText 变化时重新解析，避免切换槽位触发重复解析
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawText]);

  const handleSelectSlot = (slotName: string) => {
    setSelectedSlot(slotName);
    if (parsed && !parsed.isJewel && xml) {
      void runCompare(parsed.englishItemText || rawText, slotName);
    }
  };

  const itemTitle = parsed
    ? [
        parsed.nameZhTw ? formatTerm(parsed.nameZhTw, termMode) : '',
        parsed.baseNameZhTw
          ? formatTerm(parsed.baseNameZhTw, termMode)
          : parsed.baseNameEn
      ]
        .filter((s, i, arr) => Boolean(s) && arr.indexOf(s) === i)
        .join(' · ')
    : '正在识别装备...';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[92dvh] overflow-y-auto bg-[#111310] border border-[#363C31] p-3 sm:p-4 space-y-3 shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-[#252922] pb-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <ClipboardPaste className="w-4 h-4 text-[#FFB800] shrink-0" />
            <span className="text-xs font-semibold text-[#FFB800] truncate">
              全局粘贴 · 装备极速试穿对比
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {parsing && (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#8E9587]">
            <RefreshCw className="w-4 h-4 animate-spin text-[#FFB800]" />
            <span>正在解析装备词条与匹配槽位...</span>
          </div>
        )}

        {!parsing && parseError && (
          <div className="text-xs text-[#FF3B30] border border-[#FF3B30] bg-[#241212] p-3 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{parseError}</span>
          </div>
        )}

        {!parsing && parsed && (
          <div className="space-y-3">
            {/* 解析后的装备摘要卡片 */}
            <div className="bg-[#0B0C0A] border border-[#252922] p-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[#E6E8E3] truncate">{itemTitle}</div>
                <span
                  className={`shrink-0 px-1.5 py-0.5 text-[10px] border ${getRarityTextClass(
                    parsed.rarity
                  )}`}
                >
                  {formatTerm(RARITY_LABELS_ZH[parsed.rarity] ?? parsed.rarity, termMode)}
                </span>
              </div>

              {parsed.baseNameEn && (
                <div className="text-[10px] text-[#8E9587]">
                  底材：{parsed.baseNameEn}
                  {parsed.itemClassZhTw
                    ? ` · ${formatTerm(parsed.itemClassZhTw, termMode)}`
                    : ''}
                </div>
              )}

              {parsed.parsedMods.length > 0 && (
                <div className="max-h-36 overflow-y-auto border-t border-[#1D211A] pt-1.5 space-y-1 text-[11px]">
                  {parsed.parsedMods.map((m, idx) => (
                    <div key={idx} className="text-[#E6E8E3] leading-snug">
                      <div>· {formatTerm(m.rawZhTw, termMode)}</div>
                      {m.englishText && (
                        <div className="text-[10px] text-[#5A6055] pl-2 truncate">
                          → {m.englishText}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {parsed.unparsedLines.length > 0 && (
                <div className="pt-1.5 border-t border-[#362222] text-[11px] text-[#FF3B30] flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="break-words">
                    未匹配词缀：{parsed.unparsedLines.join(' | ')}
                  </span>
                </div>
              )}
            </div>

            {parsed.isJewel ? (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs text-[#00E5FF]">
                  <Gem className="w-3.5 h-3.5" />
                  <span>识别为珠宝，请选择已点亮的天赋珠宝孔镶嵌：</span>
                </div>
                {allocatedJewelSockets.length === 0 ? (
                  <div className="text-xs text-[#8E9587] bg-[#171A15] border border-dashed border-[#363C31] p-3">
                    当前构筑尚未点亮任何天赋珠宝孔。请先在天赋树上点亮珠宝孔后，再粘贴镶嵌。
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {allocatedJewelSockets.map(({ nodeId, currentJewel }) => {
                      const hasJewel = Boolean(currentJewel?.raw || currentJewel?.name);
                      const jewelLabel = currentJewel
                        ? formatTerm(
                            currentJewel.nameZhTw || currentJewel.name || '已镶嵌珠宝',
                            termMode
                          )
                        : '空珠宝孔';
                      return (
                        <div
                          key={nodeId}
                          className="flex items-center justify-between gap-2 bg-[#171A15] border border-[#252922] px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="text-[#E6E8E3]">孔位 #{nodeId}</div>
                            <div
                              className={`text-[10px] truncate ${
                                hasJewel ? 'text-[#FFB800]' : 'text-[#00E676]'
                              }`}
                            >
                              当前：{jewelLabel}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() =>
                              onSocketJewel(nodeId, parsed.englishItemText || rawText)
                            }
                            className="shrink-0 px-2.5 py-1 text-[11px] font-semibold bg-[#00E676] text-[#0B0C0A] hover:bg-[#19f089] disabled:opacity-40 cursor-pointer"
                          >
                            镶嵌到此孔位并重算
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {availableSlots.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-[#8E9587]">试穿目标槽位：</div>
                    <div className="flex flex-wrap gap-1.5">
                      {availableSlots.map((slotName) => {
                        const equipped = slotMap.get(slotName);
                        const curTitle =
                          equipped && equipped.id > 0
                            ? formatTerm(
                                equipped.nameZhTw || equipped.baseNameZhTw || equipped.name,
                                termMode
                              )
                            : '空槽';
                        const active = selectedSlot === slotName;
                        return (
                          <button
                            key={slotName}
                            type="button"
                            onClick={() => handleSelectSlot(slotName)}
                            className={`px-2.5 py-1.5 text-left text-[11px] border cursor-pointer max-w-full ${
                              active
                                ? 'bg-[#221E12] border-[#FFB800] text-[#FFB800]'
                                : 'bg-[#171A15] border-[#252922] text-[#E6E8E3] hover:border-[#363C31]'
                            }`}
                          >
                            <div className="font-medium">
                              {formatTerm(getSlotDisplayName(slotName), termMode)}
                            </div>
                            <div className="text-[10px] text-[#8E9587] truncate max-w-[180px]">
                              当前：{curTitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-[#FFB800] bg-[#1E1A0E] border border-[#FFB800]/50 p-2.5">
                    未能自动识别适用槽位，请切换到「装备人偶台 → 粘贴装备」手动选择部位试穿。
                  </div>
                )}

                {comparing && (
                  <div className="flex items-center justify-center gap-2 py-4 text-xs text-[#8E9587] bg-[#0E100D] border border-[#252922]">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#FFB800]" />
                    <span>正在对比换装前后 DPS / EHP 变化...</span>
                  </div>
                )}

                {!comparing && compareError && (
                  <div className="text-xs text-[#FF3B30] border border-[#FF3B30] bg-[#241212] p-2.5">
                    {compareError}
                  </div>
                )}

                {!comparing && compareResult && calc && selectedSlot && (
                  <ItemCompareCard
                    currentCalc={calc}
                    compare={compareResult}
                    title={`${itemTitle} → ${formatTerm(
                      getSlotDisplayName(selectedSlot),
                      termMode
                    )}`}
                    loading={loading}
                    onEquip={() =>
                      onEquip(selectedSlot, parsed.englishItemText || rawText)
                    }
                    onClose={onClose}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
