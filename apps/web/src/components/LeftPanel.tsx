import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Shield,
  Sparkles,
  Swords,
  Trash2
} from 'lucide-react';
import type {
  BuildMutations,
  BuildState,
  GemMetaItem,
  ParsedItemResult,
  RuneMetaItem
} from '@poe2-planner/shared';
import { parseZhTwItemApi } from '../api';
import {
  EXTRA_SLOT_LABELS_ZH,
  getModKindBadgeClass,
  getValidRunesForSlot,
  MOD_KIND_LABELS_ZH,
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
  buildState: BuildState | null;
  gemsMeta: GemMetaItem[];
  runesMeta: RuneMetaItem[];
  loading: boolean;
  termMode: TermScriptMode;
  onMutate: (mutations: BuildMutations) => void;
  onOpenJewelSocket: (nodeId: number) => void;
  onOpenEquipmentWorkbench?: () => void;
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
  buildState,
  gemsMeta,
  runesMeta,
  loading,
  termMode,
  onMutate,
  onOpenJewelSocket,
  onOpenEquipmentWorkbench
}: LeftPanelProps) {
  const [tab, setTab] = useState<'skills' | 'items'>('skills');

  // 技能搜索添加状态
  const [addingToGroup, setAddingToGroup] = useState<number | null>(null);
  const [gemQuery, setGemQuery] = useState('');
  const [newGroupQuery, setNewGroupQuery] = useState('');

  // 装备粘贴解析与符文编辑状态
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

  const filteredGems = useMemo(() => {
    const terms = expandCnQueryToTerms(gemQuery);
    if (terms.length === 0) return gemsMeta.slice(0, 16);
    const out: GemMetaItem[] = [];
    for (const g of gemsMeta) {
      if (matchesExpandedTerms(`${g.nameZhTw} ${g.refName} ${g.category}`, terms)) {
        out.push(g);
        if (out.length >= 24) break;
      }
    }
    return out;
  }, [gemQuery, gemsMeta]);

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
      return;
    }
    setParsing(true);
    setParseError('');
    try {
      const res = await parseZhTwItemApi(trimmed);
      setParsedPreview(res.parsed);
    } catch (err) {
      setParseError((err as Error).message);
      setParsedPreview(null);
    } finally {
      setParsing(false);
    }
  };

  const handleEquipParsed = () => {
    if (!parsedPreview) return;
    onMutate({
      equipItem: {
        slotName: selectedSlot || undefined,
        rawText: parsedPreview.englishItemText
      }
    });
  };

  return (
    <aside className="w-[340px] shrink-0 bg-[#111310] border-r border-[#252922] flex flex-col h-full overflow-hidden">
      {/* Tab 切换栏 */}
      <div className="grid grid-cols-2 border-b border-[#252922] shrink-0">
        <button
          type="button"
          onClick={() => setTab('skills')}
          className={`py-2.5 text-xs font-medium flex items-center justify-center gap-1.5 border-r border-[#252922] cursor-pointer ${
            tab === 'skills'
              ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
              : 'bg-[#111310] text-[#8E9587] hover:text-[#E6E8E3]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          技能与精魂 ({buildState?.skills.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setTab('items')}
          className={`py-2.5 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
            tab === 'items'
              ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
              : 'bg-[#111310] text-[#8E9587] hover:text-[#E6E8E3]'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          装备粘贴 ({buildState?.items.filter((i) => i.id > 0).length ?? 0})
        </button>
      </div>

      {/* 技能 Tab */}
      {tab === 'skills' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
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
                    onClick={() => {
                      setNewGroupQuery('');
                      onMutate({ addSkillGroup: { gemNameSpec: g.refName } });
                    }}
                    className="w-full px-2 py-1.5 text-left text-xs hover:bg-[#171A15] flex items-center justify-between gap-2 cursor-pointer"
                  >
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
                    <div className="flex items-center gap-2 min-w-0">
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
                        className="accent-[#FFB800]"
                      />
                      <span className="text-xs font-medium text-[#E6E8E3] truncate">
                        {formatTerm(group.gems[0]?.nameZhTw, termMode) ||
                          group.gems[0]?.nameSpec ||
                          `技能组 #${group.index}`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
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

                  {/* 向当前技能组添加宝石下拉框 */}
                  {addingToGroup === group.index && (
                    <div className="p-2 border-b border-[#252922] bg-[#0B0C0A]">
                      <input
                        type="text"
                        value={gemQuery}
                        onChange={(e) => setGemQuery(e.target.value)}
                        placeholder="搜索辅助/主动宝石 (支持简搜繁)..."
                        className="w-full bg-[#171A15] border border-[#252922] px-2 py-1 text-xs text-[#E6E8E3] focus:outline-none focus:border-[#00E676]"
                      />
                      <div className="mt-1 max-h-36 overflow-y-auto divide-y divide-[#1A1D17] border border-[#252922]">
                        {filteredGems.map((g) => (
                          <button
                            key={g.refName}
                            type="button"
                            disabled={loading}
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
                            className="w-full px-2 py-1 text-left text-xs hover:bg-[#171A15] flex items-center justify-between gap-2 cursor-pointer"
                          >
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
                            </span>
                            <span className="text-[10px] text-[#8E9587] shrink-0">
                              {g.refName}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 宝石列表 */}
                  <div className="divide-y divide-[#1D211A]">
                    {group.gems.map((gem) => (
                      <div
                        key={`${group.index}-${gem.index}`}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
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
                            className="accent-[#00E676]"
                          />
                          {toProxiedIconUrl(gem.icon) && (
                            <img
                              src={toProxiedIconUrl(gem.icon)}
                              alt=""
                              loading="lazy"
                              className="w-5 h-5 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div
                              className={`truncate ${
                                !gem.enabled
                                  ? 'text-[#5A6055] line-through'
                                  : gem.isSupport
                                    ? 'text-[#A8D5BA]'
                                    : 'text-[#E6E8E3] font-medium'
                              }`}
                            >
                              {formatTerm(gem.nameZhTw, termMode) || gem.nameSpec}
                            </div>
                            {gem.nameZhTw && gem.nameZhTw !== gem.nameSpec && (
                              <div className="text-[10px] text-[#5A6055] truncate">
                                {gem.nameSpec}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 text-[11px]">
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
                        </div>
                      </div>
                    ))}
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
              placeholder="在游戏内对装备按 Ctrl+C 后直接 Ctrl+V 粘贴到此处..."
              className="w-full bg-[#0B0C0A] border border-[#252922] p-2 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800] resize-y"
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={parsing || !pasteText.trim()}
                onClick={() => void handleParseText(pasteText)}
                className="flex-1 py-1.5 text-xs bg-[#111310] border border-[#363C31] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer"
              >
                {parsing ? '解析中...' : '解析繁中词条'}
              </button>
              <button
                type="button"
                disabled={loading || !parsedPreview}
                onClick={handleEquipParsed}
                className="flex-1 py-1.5 text-xs font-medium bg-[#00E676] text-[#0B0C0A] border border-[#00E676] hover:bg-[#19f089] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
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
