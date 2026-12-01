import { useEffect, useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { DamageAnalysisResult } from '@poe2-planner/shared';
import { analyzeDamageApi } from '../api';
import { formatTerm, type TermScriptMode } from '../utils/search';

interface DamageAnalysisCardProps {
  xml: string;
  termMode: TermScriptMode;
}

const TYPE_META: Record<string, { label: string; color: string }> = {
  Physical: { label: '物理', color: '#D1D5DB' },
  Fire: { label: '火焰', color: '#F97316' },
  Cold: { label: '冰冷', color: '#38BDF8' },
  Lightning: { label: '闪电', color: '#FACC15' },
  Chaos: { label: '混沌', color: '#C084FC' }
};

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString('en-US');
}

export function DamageAnalysisCard({ xml, termMode }: DamageAnalysisCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cachedXml, setCachedXml] = useState('');
  const [data, setData] = useState<DamageAnalysisResult | null>(null);

  const runAnalysis = async (force = false) => {
    if (!xml) return;
    if (!force && data && cachedXml === xml) return;
    setBusy(true);
    setError('');
    try {
      const res = await analyzeDamageApi(xml);
      if (!res.ok) {
        setError(res.error || '乘区分析失败');
      } else {
        setData(res);
        setCachedXml(xml);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (expanded && xml && cachedXml !== xml) {
      void runAnalysis(true);
    }
  }, [expanded, xml]);

  const maxOffPct = Math.max(
    1,
    ...(data?.marginalGains.filter((g) => g.category === 'offence').map((g) => Math.abs(g.dpsDeltaPct)) ?? [
      1
    ])
  );
  const maxDefPct = Math.max(
    1,
    ...(data?.marginalGains.filter((g) => g.category === 'defence').map((g) => Math.abs(g.ehpDeltaPct)) ?? [
      1
    ])
  );

  return (
    <section>
      <div className="flex items-center justify-between pb-1.5 border-b border-[#252922] mb-1.5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-[11px] font-semibold text-[#FFB800] uppercase tracking-wider cursor-pointer hover:opacity-85"
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>乘区拆解与边际收益</span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>
        {expanded && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAnalysis(true)}
            title="刷新分析"
            className="text-[10px] text-[#8E9587] hover:text-[#FFB800] flex items-center gap-0.5 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin text-[#FFB800]' : ''}`} />
            <span>{busy ? '分析中' : '刷新'}</span>
          </button>
        )}
      </div>

      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full py-1.5 px-2 text-[11px] bg-[#141713] border border-[#252922] text-[#8E9587] hover:text-[#FFB800] hover:border-[#FFB800] cursor-pointer text-left flex items-center justify-between"
        >
          <span>查看主力技能 Inc / More 乘区与词缀提升对比</span>
          <span className="text-[10px] text-[#FFB800]">展开分析 →</span>
        </button>
      ) : (
        <div className="space-y-2.5 text-[11px]">
          {error && (
            <div className="p-2 border border-[#FF3B30] bg-[#241212] text-[#FF3B30] text-[10px]">
              {error}
            </div>
          )}

          {data && (
            <>
              <div className="flex items-center justify-between text-[10px] text-[#8E9587]">
                <span>
                  分析目标：
                  <strong className="text-[#E6E8E3]">
                    {formatTerm(data.skillNameZhTw, termMode) || data.skillName}
                  </strong>
                </span>
                <span>{data.durationMs}ms</span>
              </div>

              {/* 短板与收益提示 */}
              {data.hints.length > 0 && (
                <div className="space-y-1">
                  {data.hints.map((h, i) => (
                    <div
                      key={i}
                      className="px-2 py-1 bg-[#1B1810] border border-[#4A3B14] text-[#FDE68A] text-[10px] leading-snug"
                    >
                      · {h}
                    </div>
                  ))}
                </div>
              )}

              {/* 各系伤害乘区链条 */}
              {data.stages.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] text-[#8E9587]">各属性伤害乘区链</div>
                  {data.stages.map((st) => {
                    const meta = TYPE_META[st.type] ?? { label: st.type, color: '#E6E8E3' };
                    return (
                      <div
                        key={st.type}
                        className="p-2 bg-[#0E100D] border border-[#1E231B] space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold" style={{ color: meta.color }}>
                            {meta.label}
                          </span>
                          <span className="text-[#E6E8E3] font-medium">
                            均伤 {fmtCompact(st.combinedAvg || st.hitAvg)}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#A8B0A0] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span>
                            基础(含转化) {Math.round(st.summedMin)}~{Math.round(st.summedMax)}
                          </span>
                          <span className="text-[#5A6055]">×</span>
                          <span className="text-[#93C5FD]">
                            Inc {(1 + st.incPct / 100).toFixed(2)} ({st.incPct >= 0 ? '+' : ''}
                            {Math.round(st.incPct)}%)
                          </span>
                          <span className="text-[#5A6055]">×</span>
                          <span className="text-[#FFB800]">More x{st.moreMult.toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })}
                  <div className="px-2 py-1.5 bg-[#141713] border border-[#252922] text-[10px] text-[#A8B0A0] flex flex-wrap gap-x-2 gap-y-0.5">
                    <span>× 暴击期望 x{data.overall.critEffect.toFixed(2)}</span>
                    <span>× 命中 {data.overall.hitChance.toFixed(0)}%</span>
                    <span>
                      × 攻施速 {data.overall.speed.toFixed(2)}/s (Inc{' '}
                      {data.overall.speedIncPct >= 0 ? '+' : ''}
                      {Math.round(data.overall.speedIncPct)}% · More x
                      {data.overall.speedMoreMult.toFixed(2)})
                    </span>
                  </div>
                </div>
              )}

              {/* 边际收益对比柱状条 */}
              {data.marginalGains.length > 0 && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="text-[10px] text-[#8E9587]">
                    边际收益模拟（额外加入同量词缀的提升幅度）
                  </div>
                  <div className="space-y-1">
                    {data.marginalGains.map((mg) => {
                      const isOff = mg.category === 'offence';
                      const pct = isOff ? mg.dpsDeltaPct : mg.ehpDeltaPct;
                      const widthPct = Math.min(
                        100,
                        Math.max(0, (Math.abs(pct) / (isOff ? maxOffPct : maxDefPct)) * 100)
                      );
                      return (
                        <div key={mg.key} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="text-[#E6E8E3]">{mg.label}</span>
                            <span
                              className={
                                pct > 0.01
                                  ? isOff
                                    ? 'text-[#FFB800] font-semibold'
                                    : 'text-[#00E676] font-semibold'
                                  : 'text-[#5A6055]'
                              }
                            >
                              {isOff ? 'DPS' : 'EHP'} {pct >= 0 ? '+' : ''}
                              {pct.toFixed(2)}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-[#171A15] overflow-hidden">
                            <div
                              style={{
                                width: `${widthPct}%`,
                                backgroundColor: isOff ? '#FFB800' : '#00E676'
                              }}
                              className="h-full"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
