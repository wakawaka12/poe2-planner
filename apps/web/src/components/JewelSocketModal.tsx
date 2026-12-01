import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Gem, Search, Trash2, X } from 'lucide-react';
import type {
  ItemModKind,
  ParsedItemResult,
  SocketedJewelState,
  UniqueJewelTemplate
} from '@poe2-planner/shared';
import { parseZhTwItemApi } from '../api';
import { toProxiedIconUrl } from '../utils/equipment';
import {
  expandCnQueryToTerms,
  formatTerm,
  matchesExpandedTerms,
  type TermScriptMode
} from '../utils/search';

interface JewelSocketModalProps {
  nodeId: number;
  currentJewel: SocketedJewelState | null;
  jewelTemplates: UniqueJewelTemplate[];
  termMode: TermScriptMode;
  loading: boolean;
  onClose: () => void;
  onSocket: (nodeId: number, rawText: string) => void;
  onUnsocket: (nodeId: number) => void;
  onDeallocateNode: (nodeId: number) => void;
}

const JEWEL_RARITY_LABELS_ZH: Record<string, string> = {
  UNIQUE: '傳奇',
  RARE: '稀有',
  MAGIC: '魔法',
  NORMAL: '普通'
};

const JEWEL_KIND_LABELS_ZH: Record<ItemModKind, string> = {
  implicit: '基底',
  explicit: '顯性',
  rune: '符文',
  enchant: '附魔',
  fractured: '破裂',
  desecrated: '褻瀆',
  mutated: '變異',
  crafted: '工藝'
};

const SAMPLE_ZHTW_JEWEL = `物品種類: 珠寶
稀有度: 稀有
烈焰核心
紅寶石
--------
物品等級: 80
--------
增加 15% 法術傷害
增加 15% 暴擊傷害加成
增加 12% 最大能量護盾`;

export function JewelSocketModal({
  nodeId,
  currentJewel,
  jewelTemplates,
  termMode,
  loading,
  onClose,
  onSocket,
  onUnsocket,
  onDeallocateNode
}: JewelSocketModalProps) {
  const [tab, setTab] = useState<'library' | 'paste'>('library');
  const [query, setQuery] = useState('');

  const [pasteText, setPasteText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedItemResult | null>(null);
  const [parseError, setParseError] = useState('');

  const filteredTemplates = useMemo(() => {
    const terms = expandCnQueryToTerms(query);
    if (terms.length === 0) return jewelTemplates;
    return jewelTemplates.filter((j) =>
      matchesExpandedTerms(
        `${j.nameZhTw} ${j.name} ${j.baseNameZhTw} ${j.baseName} ${j.previewMods.join(' ')}`,
        terms
      )
    );
  }, [query, jewelTemplates]);

  const handleParse = async (text: string) => {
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

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-2xl bg-[#111310] border border-[#363C31] flex flex-col max-h-[92dvh]">
        {/* 头部 */}
        <div className="px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[#252922] bg-[#141713] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Gem className="w-4 h-4 text-[#00E5FF]" />
            <span className="text-xs font-semibold text-[#E6E8E3]">
              天赋树珠宝插槽 #{nodeId}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                onDeallocateNode(nodeId);
                onClose();
              }}
              className="px-2 py-1 text-[11px] border border-[#362222] text-[#FF3B30] hover:bg-[#241212] cursor-pointer"
            >
              取消此天赋孔位
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 当前已镶嵌状态 */}
        <div className="px-4 py-3 border-b border-[#252922] bg-[#0E100D]">
          {currentJewel && currentJewel.itemId > 0 ? (
            (() => {
              const rarityUpper = (currentJewel.rarity || '').toUpperCase();
              const isUnique = rarityUpper === 'UNIQUE';
              const baseZh =
                formatTerm(currentJewel.baseNameZhTw, termMode) || currentJewel.baseName;
              const primaryTitle = isUnique
                ? formatTerm(currentJewel.nameZhTw, termMode) || currentJewel.name
                : baseZh || currentJewel.name;
              const rarityZh = formatTerm(
                JEWEL_RARITY_LABELS_ZH[rarityUpper] ?? currentJewel.rarity,
                termMode
              );
              return (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {toProxiedIconUrl(currentJewel.icon) && (
                        <img
                          src={toProxiedIconUrl(currentJewel.icon)}
                          alt={primaryTitle}
                          className="w-7 h-7 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                        />
                      )}
                      <span
                        className={`text-xs font-semibold ${
                          isUnique
                            ? 'text-[#E07A3E]'
                            : rarityUpper === 'RARE'
                              ? 'text-[#FFB800]'
                              : 'text-[#8E95FF]'
                        }`}
                      >
                        {primaryTitle}
                      </span>
                      <span className="text-[10px] px-1 border border-[#252922] bg-[#171A15] text-[#8E9587]">
                        {rarityZh}
                      </span>
                      <span className="text-[11px] text-[#8E9587]">
                        {isUnique ? baseZh : currentJewel.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        onUnsocket(nodeId);
                        onClose();
                      }}
                      className="flex items-center gap-1 px-2 py-1 text-[11px] border border-[#363C31] text-[#FF3B30] hover:border-[#FF3B30] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      卸下珠宝
                    </button>
                  </div>
                  {currentJewel.mods.length > 0 && (
                    <div className="grid grid-cols-1 gap-1 text-[11px] text-[#E6E8E3]">
                      {currentJewel.mods.map((m, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          {m.kind && m.kind !== 'explicit' && (
                            <span className="shrink-0 text-[9px] px-1 border border-[#2A3127] bg-[#171A15] text-[#8E9587] mt-0.5">
                              {formatTerm(JEWEL_KIND_LABELS_ZH[m.kind], termMode)}
                            </span>
                          )}
                          <span>
                            {m.translated ? formatTerm(m.zhTw, termMode) : m.en}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="text-xs text-[#8E9587]">
              当前插槽为空，可从下方选择传奇/预设珠宝，或粘贴游戏内复制的繁中珠宝。
            </div>
          )}
        </div>

        {/* Tab 切换 */}
        <div className="grid grid-cols-2 border-b border-[#252922] shrink-0">
          <button
            type="button"
            onClick={() => setTab('library')}
            className={`py-2 text-xs font-medium border-r border-[#252922] cursor-pointer ${
              tab === 'library'
                ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            传奇与预设珠宝库 ({jewelTemplates.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('paste')}
            className={`py-2 text-xs font-medium cursor-pointer ${
              tab === 'paste'
                ? 'bg-[#171A15] text-[#FFB800] border-b-2 border-b-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            国际服繁中剪贴板粘贴
          </button>
        </div>

        {/* Tab 内容 */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'library' ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 bg-[#0B0C0A] border border-[#252922] px-2.5 py-1.5">
                <Search className="w-3.5 h-3.5 text-[#8E9587]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="简搜繁搜索珠宝名/底材/词条，如 巨光谱 / 蓝宝石 / 精魂..."
                  className="flex-1 bg-transparent text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                {filteredTemplates.map((tpl, idx) => (
                  <div
                    key={`${tpl.name}-${tpl.baseName}-${idx}`}
                    className="bg-[#141713] border border-[#252922] p-3 flex items-start justify-between gap-3 hover:border-[#363C31]"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {toProxiedIconUrl(tpl.icon) && (
                        <img
                          src={toProxiedIconUrl(tpl.icon)}
                          alt={tpl.nameZhTw}
                          loading="lazy"
                          className="w-9 h-9 object-contain bg-[#0B0C0A] border border-[#252922] p-0.5 shrink-0"
                        />
                      )}
                      <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-xs font-semibold ${
                            tpl.rawTemplate.includes('Rarity: UNIQUE')
                              ? 'text-[#E07A3E]'
                              : 'text-[#FFB800]'
                          }`}
                        >
                          {formatTerm(tpl.nameZhTw, termMode)}
                        </span>
                        {tpl.nameZhTw !== tpl.name && (
                          <span className="text-[10px] text-[#5A6055]">{tpl.name}</span>
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 bg-[#171A15] border border-[#252922] text-[#8E9587]">
                          {formatTerm(tpl.baseNameZhTw, termMode)}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#A8B0A0] space-y-0.5">
                        {tpl.previewMods.map((pm, i) => (
                          <div key={i}>· {formatTerm(pm, termMode)}</div>
                        ))}
                      </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        onSocket(nodeId, tpl.rawTemplate);
                        onClose();
                      }}
                      className="shrink-0 px-3 py-1.5 text-xs font-medium bg-[#00E5FF] text-[#0B0C0A] hover:bg-[#33ebff] disabled:opacity-40 cursor-pointer"
                    >
                      镶嵌
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#8E9587]">
                  在游戏内对红/绿/蓝宝石或传奇珠宝按 Ctrl+C 后直接粘贴：
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPasteText(SAMPLE_ZHTW_JEWEL);
                    void handleParse(SAMPLE_ZHTW_JEWEL);
                  }}
                  className="text-[11px] text-[#FFB800] underline cursor-pointer"
                >
                  填入测试红宝石
                </button>
              </div>

              <textarea
                rows={6}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text');
                  if (pasted) setTimeout(() => void handleParse(pasted), 20);
                }}
                placeholder="物品種類: 珠寶&#10;稀有度: 稀有&#10;..."
                className="w-full bg-[#0B0C0A] border border-[#252922] p-2.5 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={parsing || !pasteText.trim()}
                  onClick={() => void handleParse(pasteText)}
                  className="flex-1 py-1.5 text-xs bg-[#171A15] border border-[#363C31] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-40 cursor-pointer"
                >
                  {parsing ? '解析中...' : '解析珠宝词条'}
                </button>
                <button
                  type="button"
                  disabled={loading || !parsedPreview}
                  onClick={() => {
                    if (!parsedPreview) return;
                    onSocket(nodeId, parsedPreview.englishItemText);
                    onClose();
                  }}
                  className="flex-1 py-1.5 text-xs font-medium bg-[#00E676] text-[#0B0C0A] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  镶嵌并重算
                </button>
              </div>

              {parseError && (
                <div className="text-xs text-[#FF3B30] border border-[#FF3B30] bg-[#241212] p-2">
                  {parseError}
                </div>
              )}

              {parsedPreview && (
                <div className="bg-[#0B0C0A] border border-[#252922] p-2.5 space-y-1 text-[11px]">
                  <div className="text-[#00E676]">
                    识别底材：{formatTerm(parsedPreview.baseNameZhTw, termMode)}（
                    {parsedPreview.baseNameEn} ·{' '}
                    {formatTerm(
                      JEWEL_RARITY_LABELS_ZH[parsedPreview.rarity] ?? parsedPreview.rarity,
                      termMode
                    )}
                    ）
                  </div>
                  {parsedPreview.parsedMods.map((m, idx) => (
                    <div key={idx} className="text-[#E6E8E3]">
                      <div>· {formatTerm(m.rawZhTw, termMode)}</div>
                      <div className="text-[10px] text-[#5A6055] pl-2">
                        → {m.englishText}
                      </div>
                    </div>
                  ))}
                  {parsedPreview.unparsedLines.length > 0 && (
                    <div className="pt-1 border-t border-[#362222] text-[#FF3B30] flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div>
                        未识别行：{parsedPreview.unparsedLines.join(' | ')}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
