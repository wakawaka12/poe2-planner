import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FlaskConical, RefreshCw, Sparkles, X } from 'lucide-react';
import type { AnointRankResult, BuildMutations, CalcResult } from '@poe2-planner/shared';
import { computeAnointRankApi } from '../api';
import { formatTerm, type TermScriptMode } from '../utils/search';

interface AnointRankCardProps {
  xml?: string;
  calc: CalcResult | null;
  termMode: TermScriptMode;
  loading?: boolean;
  onMutate?: (mutations: BuildMutations) => void;
}

const EMOTION_BADGE_COLORS: Record<string, string> = {
  Ire: 'border-[#52525B] bg-[#1F1F23] text-[#D4D4D8]',
  Guilt: 'border-[#52525B] bg-[#1F1F23] text-[#D4D4D8]',
  Greed: 'border-[#854D0E] bg-[#241B08] text-[#FDE047]',
  Paranoia: 'border-[#0369A1] bg-[#0C2133] text-[#7DD3FC]',
  Envy: 'border-[#15803D] bg-[#0E2417] text-[#86EFAC]',
  Disgust: 'border-[#15803D] bg-[#0E2417] text-[#86EFAC]',
  Despair: 'border-[#6D28D9] bg-[#1D1233] text-[#C4B5FD]',
  Fear: 'border-[#B45309] bg-[#291708] text-[#FDBA74]',
  Suffering: 'border-[#B91C1C] bg-[#291111] text-[#FCA5A5]',
  Isolation: 'border-[#BE123C] bg-[#2C101A] text-[#FDA4AF]',
  Contempt: 'border-[#9F1239] bg-[#281018] text-[#FBCFE8]',
  Ferocity: 'border-[#9F1239] bg-[#281018] text-[#FBCFE8]',
  Melancholy: 'border-[#4338CA] bg-[#161533] text-[#A5B4FC]'
};

export function AnointRankCard({
  xml,
  calc,
  termMode,
  loading,
  onMutate
}: AnointRankCardProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sortBy, setSortBy] = useState<'dps' | 'ehp'>('dps');
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<AnointRankResult | null>(null);
  const [resultXml, setResultXml] = useState('');

  const runCompute = async () => {
    if (!xml) return;
    setOpen(true);
    setBusy(true);
    setError('');
    try {
      const res = await computeAnointRankApi(xml);
      if (!res.ok) {
        setError(res.error || '涂油排行计算失败');
      } else {
        setResult(res);
        setResultXml(xml);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const currentAnoint = calc?.state?.currentAnointName || '';
  const isStale = Boolean(result && xml && resultXml !== xml);

  const visibleItems = useMemo(() => {
    if (!result) return [];
    const pool = sortBy === 'dps' ? result.byDps : result.byEhp;
    const q = query.trim().toLowerCase();
    const filtered = q
      ? pool.filter((it) => {
          const hay = [
            it.name,
            it.nameZhTw || '',
            ...(it.recipe || []),
            ...(it.recipeZhTw || []),
            ...(it.statsZhTw || [])
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
      : pool;
    return filtered.slice(0, 15);
  }, [result, sortBy, query]);

  return (
    <section className="border border-[#252922] bg-[#141713]">
      <div className="px-2.5 py-2 flex items-center justify-between gap-2 border-b border-[#252922]">
        <button
          type="button"
          onClick={() => {
            if (!open && !result && xml) {
              void runCompute();
            } else {
              setOpen((v) => !v);
            }
          }}
          className="flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#8E9587] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8E9587] shrink-0" />
          )}
          <FlaskConical className="w-3.5 h-3.5 text-[#C084FC] shrink-0" />
          <span className="text-[11px] font-semibold text-[#C084FC] uppercase tracking-wider truncate">
            项链涂油排行 Top 15
          </span>
        </button>

        <button
          type="button"
          disabled={busy || !xml}
          onClick={() => void runCompute()}
          className="px-2 py-0.5 text-[10px] border border-[#363C31] bg-[#171A15] text-[#E6E8E3] hover:border-[#C084FC] hover:text-[#C084FC] disabled:opacity-50 cursor-pointer flex items-center gap-1 shrink-0"
        >
          {busy ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
          {busy ? '批算中...' : result ? (isStale ? '重算(已变动)' : '重算') : '测算涂油'}
        </button>
      </div>

      {currentAnoint && (
        <div className="px-2.5 py-1 bg-[#1A1424] border-b border-[#252922] flex items-center justify-between gap-2 text-[10px]">
          <span className="text-[#D8B4FE] truncate">
            当前涂油：
            <strong className="text-[#E6E8E3]">
              {result?.currentAnointName === currentAnoint && result.currentAnointNameZhTw
                ? formatTerm(result.currentAnointNameZhTw, termMode)
                : currentAnoint}
            </strong>
          </span>
          {onMutate && (
            <button
              type="button"
              disabled={loading}
              onClick={() => onMutate({ anointAmulet: { notableName: null } })}
              className="text-[#8E9587] hover:text-[#FF3B30] cursor-pointer flex items-center gap-0.5 shrink-0"
              title="移除项链涂油"
            >
              <X className="w-3 h-3" />
              清除
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="p-2.5 space-y-2 text-[11px]">
          {error && (
            <div className="bg-[#241212] border border-[#FF3B30] px-2 py-1 text-[#FF6B63]">
              {error}
            </div>
          )}

          {!result && !busy && !error && (
            <div className="text-[#8E9587] text-[11px]">
              点击「测算涂油」全树批算未分配核心天赋，自动列出蒸馏情绪配方与一键试涂。
            </div>
          )}

          {result && (
            <>
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex border border-[#252922] bg-[#0B0C0A] text-[10px]">
                  <button
                    type="button"
                    onClick={() => setSortBy('dps')}
                    className={`px-2 py-0.5 cursor-pointer ${
                      sortBy === 'dps'
                        ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                        : 'text-[#8E9587] hover:text-[#E6E8E3]'
                    }`}
                  >
                    DPS 收益
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortBy('ehp')}
                    className={`px-2 py-0.5 border-l border-[#252922] cursor-pointer ${
                      sortBy === 'ehp'
                        ? 'bg-[#00E676] text-[#0B0C0A] font-semibold'
                        : 'text-[#8E9587] hover:text-[#E6E8E3]'
                    }`}
                  >
                    EHP 生存
                  </button>
                </div>
                <span className="text-[10px] text-[#8E9587]">
                  评估 {result.evaluatedCount} 核心 ({result.durationMs}ms)
                </span>
              </div>

              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选核心名 / 情绪配方 / 词条..."
                className="w-full bg-[#0B0C0A] border border-[#252922] px-2 py-1 text-[11px] text-[#E6E8E3] placeholder-[#6A7165] focus:outline-none focus:border-[#C084FC]"
              />

              <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-0.5">
                {visibleItems.map((item, idx) => {
                  const isActive =
                    currentAnoint && item.name.toLowerCase() === currentAnoint.toLowerCase();
                  return (
                    <div
                      key={item.id}
                      className={`p-2 border space-y-1 ${
                        isActive
                          ? 'bg-[#1D1628] border-[#C084FC]'
                          : 'bg-[#111310] border-[#252922] hover:border-[#363C31]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-[#8E9587] font-mono">#{idx + 1}</span>
                            <span className="font-medium text-[#E6E8E3] truncate">
                              {formatTerm(item.nameZhTw || item.name, termMode)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[10px] mt-0.5">
                            <span
                              className={
                                item.dpsDeltaPct > 0.05 ? 'text-[#FFB800] font-medium' : 'text-[#8E9587]'
                              }
                            >
                              DPS {item.dpsDeltaPct >= 0 ? '+' : ''}
                              {item.dpsDeltaPct.toFixed(1)}%
                            </span>
                            <span
                              className={
                                item.ehpDeltaPct > 0.05 ? 'text-[#00E676] font-medium' : 'text-[#8E9587]'
                              }
                            >
                              EHP {item.ehpDeltaPct >= 0 ? '+' : ''}
                              {item.ehpDeltaPct.toFixed(1)}%
                            </span>
                          </div>
                        </div>

                        {onMutate && (
                          <button
                            type="button"
                            disabled={loading || Boolean(isActive)}
                            onClick={() => onMutate({ anointAmulet: { notableName: item.name } })}
                            className={`px-2 py-0.5 text-[10px] border shrink-0 cursor-pointer ${
                              isActive
                                ? 'border-[#00E676]/60 bg-[#122016] text-[#00E676] cursor-default'
                                : 'border-[#C084FC]/60 bg-[#1F162B] text-[#E9D5FF] hover:bg-[#C084FC] hover:text-[#0B0C0A]'
                            }`}
                          >
                            {isActive ? '已试涂' : '试涂'}
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {item.recipe && item.recipe.length > 0 ? (
                          item.recipe.map((oil, rIdx) => {
                            const zh = item.recipeZhTw?.[rIdx] || oil;
                            const badgeCls =
                              EMOTION_BADGE_COLORS[oil] ??
                              'border-[#363C31] bg-[#171A15] text-[#C8CEC2]';
                            return (
                              <span
                                key={`${oil}-${rIdx}`}
                                className={`px-1.5 py-0.2 border text-[9px] ${badgeCls}`}
                              >
                                {formatTerm(zh, termMode)}
                              </span>
                            );
                          })
                        ) : (
                          <span className="px-1.5 py-0.2 border border-[#323A2E] bg-[#171A15] text-[9px] text-[#8E9587]">
                            1.0 新增核心（待补充油配方）
                          </span>
                        )}
                      </div>

                      {(item.statsZhTw ?? item.stats).length > 0 && (
                        <div className="text-[10px] text-[#9EA697] leading-snug space-y-0.5 pt-0.5">
                          {(item.statsZhTw ?? item.stats).slice(0, 3).map((line, lIdx) => (
                            <div key={lIdx}>{formatTerm(line, termMode)}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {visibleItems.length === 0 && (
                  <div className="text-center py-2 text-[#8E9587]">暂无匹配的可涂油核心天赋</div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
