import { useMemo } from 'react';
import type {
  ActiveSkillCalcDetails,
  BuildMutations,
  CalcResult,
  OffenceStats,
  SkillGroupState,
  TreeMetaResponse,
  TreeNodeView
} from '@poe2-planner/shared';
import { computePassivePointBudget } from '../utils/passivePoints';
import { formatTerm, type TermScriptMode } from '../utils/search';
import { AnointRankCard } from './AnointRankCard';
import { DamageAnalysisCard } from './DamageAnalysisCard';

interface StatsPanelProps {
  xml?: string;
  calc: CalcResult | null;
  prevCalc: CalcResult | null;
  treeMeta?: TreeMetaResponse | null;
  termMode: TermScriptMode;
  loading?: boolean;
  inspectedSkill?: { groupIndex: number; activeIndex: number } | null;
  onInspectSkill?: (sel: { groupIndex: number; activeIndex: number } | null) => void;
  onMutate?: (mutations: BuildMutations) => void;
}

const DAMAGE_PARTS = [
  { key: 'physical', label: '物理', color: '#D1D5DB' },
  { key: 'fire', label: '火焰', color: '#F97316' },
  { key: 'cold', label: '冰冷', color: '#38BDF8' },
  { key: 'lightning', label: '闪电', color: '#FACC15' },
  { key: 'chaos', label: '混沌', color: '#C084FC' }
] as const;

interface ActiveSkillOption {
  group: SkillGroupState;
  skill: ActiveSkillCalcDetails;
  isMainSkill: boolean;
}

// PoB2 对 showAverage 技能（如恐怖之柱）的 CombinedDPS 实为单次施放平均伤害，并非 DPS
function isAverageOnlySkill(skill: ActiveSkillCalcDetails | null | undefined): boolean {
  return Boolean(skill?.showAverage && skill.combinedDps > 0);
}

function summarizeSkillForOption(skill: ActiveSkillCalcDetails): string {
  if (isAverageOnlySkill(skill)) {
    return `单次 ${formatNum(skill.combinedDps)}${skill.totalDps > 0 ? ` · ${formatNum(skill.totalDps)} DPS` : ''}`;
  }
  const dps = skill.combinedDps > 0 ? skill.combinedDps : skill.totalDps;
  if (dps > 0) return `${formatNum(dps)} DPS`;
  if (skill.spiritReserved > 0) return `精魂 -${Math.round(skill.spiritReserved)}`;
  if (skill.duration > 0) return `持续 ${skill.duration.toFixed(1)}s`;
  if (skill.cooldown > 0) return `冷却 ${skill.cooldown.toFixed(1)}s`;
  if (skill.aoeRadiusMetres > 0) return `范围 ${skill.aoeRadiusMetres.toFixed(1)}m`;
  return '已激活';
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return Math.round(n).toLocaleString('en-US');
  if (Math.abs(n) >= 100) return n.toFixed(1);
  return n.toFixed(2).replace(/\.00$/, '');
}

function DeltaBadge({
  current,
  previous,
  suffix = ''
}: {
  current: number;
  previous?: number;
  suffix?: string;
}) {
  if (previous === undefined || previous === null) return null;
  const diff = current - previous;
  if (Math.abs(diff) < 0.01) return null;
  const positive = diff > 0;
  const pct = previous !== 0 ? (diff / Math.abs(previous)) * 100 : 0;
  return (
    <span
      className={`ml-1.5 text-[11px] ${
        positive ? 'text-[#00E676]' : 'text-[#FF3B30]'
      }`}
    >
      {positive ? '+' : ''}
      {formatNum(diff)}
      {suffix}
      {previous !== 0 && Math.abs(pct) >= 0.1
        ? ` (${positive ? '+' : ''}${pct.toFixed(1)}%)`
        : ''}
    </span>
  );
}

function StatRow({
  label,
  value,
  prevValue,
  suffix = '',
  highlight,
  warn
}: {
  label: string;
  value: number;
  prevValue?: number;
  suffix?: string;
  highlight?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="flex items-center justify-between py-1 border-b border-[#1D211A] text-xs">
      <span className="text-[#8E9587]">{label}</span>
      <div className="text-right">
        <span
          className={
            warn
              ? 'text-[#FF3B30] font-semibold'
              : highlight
                ? 'text-[#FFB800] font-semibold'
                : 'text-[#E6E8E3]'
          }
        >
          {formatNum(value)}
          {suffix}
        </span>
        <DeltaBadge current={value} previous={prevValue} suffix={suffix} />
      </div>
    </div>
  );
}

export function StatsPanel({
  xml,
  calc,
  prevCalc,
  treeMeta,
  termMode,
  loading,
  inspectedSkill,
  onInspectSkill,
  onMutate
}: StatsPanelProps) {
  const nodeById = useMemo(() => {
    const map = new Map<number, TreeNodeView>();
    for (const n of treeMeta?.nodes ?? []) map.set(n.id, n);
    return map;
  }, [treeMeta]);

  const fallbackBudget = useMemo(() => {
    const st = calc?.state;
    if (!st || st.tree.passivePoints || nodeById.size === 0) return null;
    return computePassivePointBudget(
      st.tree.nodes,
      st.tree.weaponSet1Nodes,
      st.tree.weaponSet2Nodes,
      nodeById,
      {
        level: st.level,
        freeAllocatedSet: new Set(st.tree.freeAllocatedNodes ?? [])
      },
      st.tree.weaponSet3Nodes ?? []
    );
  }, [calc?.state, nodeById]);

  if (!calc) {
    return (
      <aside className="w-full lg:w-[320px] shrink-0 bg-[#111310] lg:border-l border-[#252922] p-4 text-xs text-[#8E9587]">
        正在等待 PoB2 计算引擎返回结果...
      </aside>
    );
  }

  const { offence, defence, buildInfo, state } = calc;
  const prevOff = prevCalc?.offence;
  const prevDef = prevCalc?.defence;

  const allActiveSkills: ActiveSkillOption[] = [];
  for (const group of state?.skills ?? []) {
    if (!group.enabled) continue;
    const isMainGroup = state?.mainSocketGroup === group.index;
    for (const skill of group.activeSkills ?? []) {
      allActiveSkills.push({
        group,
        skill,
        isMainSkill: isMainGroup && skill.activeIndex === (group.mainActiveSkill || 1)
      });
    }
  }

  const mainEntry =
    allActiveSkills.find((e) => e.isMainSkill) ??
    allActiveSkills.find((e) => e.group.index === state?.mainSocketGroup) ??
    null;

  const currentEntry =
    (inspectedSkill
      ? allActiveSkills.find(
          (e) =>
            e.group.index === inspectedSkill.groupIndex &&
            e.skill.activeIndex === inspectedSkill.activeIndex
        )
      : null) ?? mainEntry;

  const activeSkill = currentEntry?.skill ?? null;
  const isInspectingNonMain = Boolean(currentEntry && !currentEntry.isMainSkill);

  const prevSkillMatch =
    currentEntry && prevCalc?.state?.skills
      ? prevCalc.state.skills
          .find((g) => g.index === currentEntry.group.index)
          ?.activeSkills?.find((a) => a.activeIndex === currentEntry.skill.activeIndex) ?? null
      : null;

  const displayOffence: OffenceStats = activeSkill
    ? {
        totalDps: activeSkill.totalDps,
        combinedDps: activeSkill.combinedDps,
        hitAverage: activeSkill.hitAverage,
        critChance: activeSkill.critChance,
        critMultiplier: activeSkill.critMultiplier,
        speed: activeSkill.speed,
        hitSpeed: activeSkill.hitSpeed,
        hitChance: activeSkill.hitChance,
        isTotem: activeSkill.isTotem,
        activeTotemLimit: activeSkill.activeTotemLimit,
        igniteDps: activeSkill.igniteDps,
        bleedDps: activeSkill.bleedDps,
        poisonDps: activeSkill.poisonDps,
        totalDotDps: activeSkill.totalDotDps
      }
    : offence;

  const prevDisplayOffence: OffenceStats | undefined = activeSkill
    ? prevSkillMatch
      ? {
          totalDps: prevSkillMatch.totalDps,
          combinedDps: prevSkillMatch.combinedDps,
          hitAverage: prevSkillMatch.hitAverage,
          critChance: prevSkillMatch.critChance,
          critMultiplier: prevSkillMatch.critMultiplier,
          speed: prevSkillMatch.speed,
          hitSpeed: prevSkillMatch.hitSpeed,
          hitChance: prevSkillMatch.hitChance,
          isTotem: prevSkillMatch.isTotem,
          activeTotemLimit: prevSkillMatch.activeTotemLimit,
          igniteDps: prevSkillMatch.igniteDps,
          bleedDps: prevSkillMatch.bleedDps,
          poisonDps: prevSkillMatch.poisonDps,
          totalDotDps: prevSkillMatch.totalDotDps
        }
      : undefined
    : prevOff;

  const totalNodes = state?.tree.nodes.length ?? 0;
  const ws1Count = state?.tree.weaponSet1Nodes.length ?? 0;
  const ws2Count = state?.tree.weaponSet2Nodes.length ?? 0;
  const ws3Count = state?.tree.weaponSet3Nodes?.length ?? 0;
  const hasThirdWeaponSet = (state?.weaponSetCount ?? 2) >= 3 || ws3Count > 0;
  const pp = state?.tree.passivePoints ?? fallbackBudget ?? undefined;
  const charLevel = state?.level ?? buildInfo.level ?? 1;
  const questMax = pp?.questPointsMax ?? 24;
  const maxRegular = pp?.maxRegularPoints ?? Math.max(0, charLevel - 1 + questMax);
  const regularUsed =
    pp?.regularUsed ??
    Math.max(0, totalNodes - ws1Count - ws2Count - ws3Count) +
      Math.max(ws1Count, ws2Count, ws3Count);
  const maxWs = pp?.maxWeaponSetPoints ?? 24;
  const ascUsed = pp?.ascUsed ?? 0;
  const maxAsc = pp?.maxAscPoints ?? 8;
  const currentActiveWs: 1 | 2 | 3 =
    currentEntry?.group.activeWeaponSet ??
    state?.activeWeaponSet ??
    state?.defaultWeaponSet ??
    (state?.useSecondWeaponSet ? 2 : 1);
  const currentGroupIsBoth = Boolean(
    currentEntry &&
      currentEntry.group.set1 !== false &&
      currentEntry.group.set2 !== false &&
      (!hasThirdWeaponSet || currentEntry.group.set3 !== false) &&
      !currentEntry.group.weaponSetLocked &&
      !currentEntry.group.weaponSetForcedBoth
  );

  const hasSkillMechanics = Boolean(
    activeSkill &&
      (activeSkill.triggeredBy ||
        activeSkill.manaCost > 0 ||
        activeSkill.manaPerSecondCost > 0 ||
        activeSkill.lifeCost > 0 ||
        activeSkill.lifePerSecondCost > 0 ||
        activeSkill.esCost > 0 ||
        activeSkill.rageCost > 0 ||
        activeSkill.spiritReserved > 0 ||
        activeSkill.spiritReservedPercent > 0 ||
        activeSkill.manaReserved > 0 ||
        activeSkill.lifeReserved > 0 ||
        activeSkill.cooldown > 0 ||
        activeSkill.duration > 0 ||
        activeSkill.aoeRadiusMetres > 0 ||
        activeSkill.projectileCount > 0 ||
        activeSkill.curseDelay > 0 ||
        activeSkill.supportNames.length > 0)
  );

  const averageOnly = isAverageOnlySkill(activeSkill);
  const heroTitle =
    displayOffence.combinedDps > 0 || displayOffence.totalDps > 0
      ? averageOnly
        ? '单次施放平均伤害（PoB2 对该技能不按 DPS 展示）'
        : '综合 DPS（含异常）'
      : activeSkill && activeSkill.spiritReserved > 0
        ? '精魂保留消耗'
        : activeSkill && activeSkill.duration > 0
          ? '技能持续时间'
          : activeSkill && activeSkill.cooldown > 0
            ? '技能冷却时间'
            : '综合 DPS（含异常）';

  return (
    <aside className="w-full lg:w-[320px] shrink-0 bg-[#111310] lg:border-l border-[#252922] flex flex-col h-full overflow-hidden">
      {/* 顶部技能切换与核心仪表 */}
      <div className="p-3.5 border-b border-[#252922] bg-[#141713] space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E9587]">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="truncate">
              {isInspectingNonMain ? '预览技能' : '主力技能'}
            </span>
            {currentEntry &&
              (currentGroupIsBoth && onMutate ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const nextWs: 1 | 2 | 3 = hasThirdWeaponSet
                      ? currentActiveWs === 1
                        ? 2
                        : currentActiveWs === 2
                          ? 3
                          : 1
                      : currentActiveWs === 1
                        ? 2
                        : 1;
                    onMutate({ activeWeaponSet: nextWs });
                  }}
                  title={
                    hasThirdWeaponSet
                      ? '当前技能绑定为通用，点击循环切换默认手持一号手 / 二号手 / 三号手并重算'
                      : '当前技能绑定为通用，点击切换默认手持一号手 / 二号手并重算'
                  }
                  className={`px-1.5 py-0.5 text-[10px] border cursor-pointer shrink-0 ${
                    currentActiveWs === 3
                      ? 'border-[#38BDF8]/60 bg-[#10202C] text-[#38BDF8]'
                      : currentActiveWs === 2
                        ? 'border-[#00E676]/60 bg-[#0F1E16] text-[#00E676]'
                        : 'border-[#FF3B30]/60 bg-[#241212] text-[#FF3B30]'
                  }`}
                >
                  {currentActiveWs === 3
                    ? '三号手 III ⇄'
                    : currentActiveWs === 2
                      ? '二号手 II ⇄'
                      : '一号手 I ⇄'}
                </button>
              ) : (
                <span
                  className={`px-1.5 py-0.5 text-[10px] border shrink-0 ${
                    currentActiveWs === 3
                      ? 'border-[#38BDF8]/60 bg-[#10202C] text-[#38BDF8]'
                      : currentActiveWs === 2
                        ? 'border-[#00E676]/60 bg-[#0F1E16] text-[#00E676]'
                        : 'border-[#FF3B30]/60 bg-[#241212] text-[#FF3B30]'
                  }`}
                >
                  {currentActiveWs === 3
                    ? '三号手 III'
                    : currentActiveWs === 2
                      ? '二号手 II'
                      : '一号手 I'}
                </span>
              ))}
          </div>
          <span className="shrink-0">耗时 {calc.durationMs} ms</span>
        </div>

        {allActiveSkills.length > 0 ? (
          <select
            value={
              currentEntry
                ? `${currentEntry.group.index}:${currentEntry.skill.activeIndex}`
                : ''
            }
            onChange={(e) => {
              const [gStr, aStr] = e.target.value.split(':');
              const groupIndex = Number(gStr);
              const activeIndex = Number(aStr);
              if (!groupIndex || !activeIndex) return;
              const picked = allActiveSkills.find(
                (x) =>
                  x.group.index === groupIndex && x.skill.activeIndex === activeIndex
              );
              if (picked?.isMainSkill) {
                onInspectSkill?.(null);
              } else {
                onInspectSkill?.({ groupIndex, activeIndex });
              }
            }}
            className="w-full bg-[#0B0C0A] border border-[#2A2F26] px-2 py-1 text-xs text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
          >
            {allActiveSkills.map((opt) => {
              const label =
                formatTerm(opt.skill.nameZhTw, termMode) || opt.skill.name;
              const prefix = opt.isMainSkill ? '★ [主力] ' : '';
              const wsTag =
                opt.group.set1 !== false && opt.group.set2 === false && opt.group.set3 === false
                  ? ' [一号手]'
                  : opt.group.set1 === false && opt.group.set2 !== false && opt.group.set3 === false
                    ? ' [二号手]'
                    : opt.group.set1 === false && opt.group.set2 === false && opt.group.set3 !== false
                      ? ' [三号手]'
                      : '';
              return (
                <option
                  key={`${opt.group.index}:${opt.skill.activeIndex}`}
                  value={`${opt.group.index}:${opt.skill.activeIndex}`}
                >
                  {`${prefix}#${opt.group.index} ${label}${wsTag} · ${summarizeSkillForOption(opt.skill)}`}
                </option>
              );
            })}
          </select>
        ) : (
          <div className="text-xs text-[#E6E8E3]">
            {buildInfo.mainSkillNameZhTw
              ? `${formatTerm(buildInfo.mainSkillNameZhTw, termMode)}${
                  buildInfo.mainSkillName &&
                  buildInfo.mainSkillNameZhTw !== buildInfo.mainSkillName
                    ? ` (${buildInfo.mainSkillName})`
                    : ''
                }`
              : buildInfo.mainSkillName || '未选中'}
          </div>
        )}

        {isInspectingNonMain && currentEntry && (
          <div className="px-2 py-1 bg-[#1F1A0E] border border-[#4A3B14] flex items-center justify-between gap-2 text-[10px]">
            <span className="text-[#FFB800] truncate">预览非主力技能详情</span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onInspectSkill?.(null)}
                className="px-1.5 py-0.5 border border-[#363C31] bg-[#141713] text-[#E6E8E3] hover:border-[#FFB800] cursor-pointer"
              >
                回到主力
              </button>
              {onMutate && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    onMutate({
                      mainActiveSkill: {
                        groupIndex: currentEntry.group.index,
                        activeIndex: currentEntry.skill.activeIndex
                      }
                    })
                  }
                  className="px-1.5 py-0.5 bg-[#FFB800] text-[#0B0C0A] font-semibold cursor-pointer"
                >
                  设为主力
                </button>
              )}
            </div>
          </div>
        )}

        <div>
          <div className="text-[11px] text-[#8E9587]">{heroTitle}</div>
          {displayOffence.combinedDps > 0 || displayOffence.totalDps > 0 ? (
            <>
              <div className="text-2xl font-bold text-[#FFB800] tracking-tight mt-0.5 flex items-baseline flex-wrap">
                <span>
                  {Math.round(
                    displayOffence.combinedDps || displayOffence.totalDps
                  ).toLocaleString('en-US')}
                </span>
                <DeltaBadge
                  current={displayOffence.combinedDps || displayOffence.totalDps}
                  previous={
                    prevDisplayOffence
                      ? prevDisplayOffence.combinedDps || prevDisplayOffence.totalDps
                      : undefined
                  }
                />
              </div>
              <div className="mt-2 pt-2 border-t border-[#252922] flex items-center justify-between text-[11px]">
                <span className="text-[#8E9587]">
                  {averageOnly
                    ? displayOffence.totalDotDps > 0
                      ? '按施法速度折算综合 DPS（击中+异常）'
                      : '按施法速度折算 DPS（均伤×速度）'
                    : '直接击中 Total DPS'}
                </span>
                <span className="text-[#E6E8E3]">
                  {Math.round(
                    averageOnly
                      ? displayOffence.totalDps + displayOffence.totalDotDps
                      : displayOffence.totalDps
                  ).toLocaleString('en-US')}
                </span>
              </div>
              {displayOffence.activeTotemLimit && displayOffence.activeTotemLimit > 1 && (
                <div className="mt-1.5 pt-1.5 border-t border-[#1D211A] flex items-center justify-between text-[11px]">
                  <span className="text-[#8E9587]">
                    全部图腾总 DPS（×{Math.round(displayOffence.activeTotemLimit)} 根）
                  </span>
                  <span className="text-[#00E676] font-semibold">
                    {Math.round(
                      (averageOnly
                        ? displayOffence.totalDps + displayOffence.totalDotDps
                        : displayOffence.combinedDps || displayOffence.totalDps) *
                        displayOffence.activeTotemLimit
                    ).toLocaleString('en-US')}
                  </span>
                </div>
              )}
            </>
          ) : activeSkill && activeSkill.spiritReserved > 0 ? (
            <>
              <div className="text-2xl font-bold text-[#4FD1C5] tracking-tight mt-0.5">
                {Math.round(activeSkill.spiritReserved)} 精魂
              </div>
              <div className="mt-2 pt-2 border-t border-[#252922] flex items-center justify-between text-[11px]">
                <span className="text-[#8E9587]">
                  {activeSkill.cooldown > 0
                    ? '冷却时间'
                    : activeSkill.duration > 0
                      ? '持续时间'
                      : '状态'}
                </span>
                <span className="text-[#E6E8E3]">
                  {activeSkill.cooldown > 0
                    ? `${activeSkill.cooldown.toFixed(2)}s`
                    : activeSkill.duration > 0
                      ? `${activeSkill.duration.toFixed(2)}s`
                      : '光环 / 触发保留'}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="text-2xl font-bold text-[#A8D5BA] tracking-tight mt-0.5">
                {activeSkill && activeSkill.duration > 0
                  ? `${activeSkill.duration.toFixed(2)}s`
                  : activeSkill && activeSkill.cooldown > 0
                    ? `${activeSkill.cooldown.toFixed(2)}s`
                    : Math.round(displayOffence.combinedDps).toLocaleString('en-US')}
              </div>
              <div className="mt-2 pt-2 border-t border-[#252922] flex items-center justify-between text-[11px]">
                <span className="text-[#8E9587]">效果范围</span>
                <span className="text-[#E6E8E3]">
                  {activeSkill && activeSkill.aoeRadiusMetres > 0
                    ? `${activeSkill.aoeRadiusMetres.toFixed(1)} m`
                    : '-'}
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 多技能合并总输出 Full DPS 区块 */}
      <div className="px-3.5 py-2 border-b border-[#252922] bg-[#121511]">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#8E9587]">多技能合并总输出 (Full DPS)</span>
          {(offence.fullDps ?? 0) > 0 ? (
            <div className="text-right">
              <span className="text-sm font-bold text-[#00E676]">
                {formatNum(offence.fullDps ?? 0)}
              </span>
              {prevOff?.fullDps !== undefined && prevOff.fullDps > 0 && (
                <DeltaBadge current={offence.fullDps ?? 0} previous={prevOff.fullDps} />
              )}
            </div>
          ) : (
            <span className="text-[10px] text-[#6A7165]">未启用</span>
          )}
        </div>
        {(offence.fullDps ?? 0) > 0 && (offence.fullDpsSkills?.length ?? 0) > 0 ? (
          <div className="mt-1.5 space-y-1">
            {offence.fullDpsSkills!.slice(0, 6).map((sk, idx) => (
              <div key={`${sk.name}-${idx}`} className="text-[10px] space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#C8CEC2] truncate">
                    {formatTerm(sk.nameZhTw || sk.name, termMode)}
                    {sk.count > 1 && (
                      <span className="ml-1 text-[#FFB800] font-mono">×{sk.count}</span>
                    )}
                  </span>
                  <span className="text-[#E6E8E3] shrink-0">
                    {formatNum(sk.totalDps)} ({sk.sharePct.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-1 bg-[#1A1D18] overflow-hidden">
                  <div
                    className="h-full bg-[#00E676]"
                    style={{ width: `${Math.max(3, Math.min(100, sk.sharePct))}%`, opacity: 0.78 }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[10px] text-[#6A7165] mt-0.5">
            在左侧技能组点击「总伤」即可合并主力 / 图腾 / 触发技能总伤害
          </div>
        )}
      </div>

      {/* 中部详细属性滚动区 */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
        <section>
          <h3 className="text-[11px] font-semibold text-[#FFB800] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1">
            进攻明细
          </h3>
          <StatRow
            label="单次平均伤害"
            value={displayOffence.hitAverage}
            prevValue={prevDisplayOffence?.hitAverage}
          />
          <StatRow
            label={
              activeSkill?.triggeredBy
                ? '触发频率'
                : activeSkill?.isAttack
                  ? '攻击速度'
                  : activeSkill?.isSpell
                    ? '施法速度'
                    : '攻击 / 施法速度'
            }
            value={displayOffence.speed}
            prevValue={prevDisplayOffence?.speed}
            suffix="/s"
          />
          <StatRow
            label="暴击率"
            value={displayOffence.critChance}
            prevValue={prevDisplayOffence?.critChance}
            suffix="%"
          />
          <StatRow
            label="暴击伤害倍率"
            value={displayOffence.critMultiplier * 100}
            prevValue={
              prevDisplayOffence ? prevDisplayOffence.critMultiplier * 100 : undefined
            }
            suffix="%"
          />
          <StatRow
            label="命中率"
            value={displayOffence.hitChance}
            prevValue={prevDisplayOffence?.hitChance}
            suffix="%"
          />
          {displayOffence.activeTotemLimit && displayOffence.activeTotemLimit > 0 && (
            <StatRow
              label="最大召唤图腾数"
              value={displayOffence.activeTotemLimit}
              prevValue={prevDisplayOffence?.activeTotemLimit}
            />
          )}
          {displayOffence.totalDotDps > 0 && (
            <StatRow
              label="持续异常总 DPS"
              value={displayOffence.totalDotDps}
              prevValue={prevDisplayOffence?.totalDotDps}
            />
          )}
          {displayOffence.igniteDps > 0 && (
            <StatRow
              label="点燃 DPS"
              value={displayOffence.igniteDps}
              prevValue={prevDisplayOffence?.igniteDps}
            />
          )}
          {displayOffence.bleedDps > 0 && (
            <StatRow
              label="流血 DPS"
              value={displayOffence.bleedDps}
              prevValue={prevDisplayOffence?.bleedDps}
            />
          )}
          {displayOffence.poisonDps > 0 && (
            <StatRow
              label="中毒 DPS"
              value={displayOffence.poisonDps}
              prevValue={prevDisplayOffence?.poisonDps}
            />
          )}

          {activeSkill?.damageBreakdown &&
            (() => {
              const bd = activeSkill.damageBreakdown;
              const entries = DAMAGE_PARTS.map((p) => ({
                ...p,
                val: bd[p.key]
              })).filter((e) => e.val > 0);
              const total = entries.reduce((acc, e) => acc + e.val, 0);
              if (total <= 0) return null;
              return (
                <div className="pt-2 space-y-1">
                  <div className="text-[11px] text-[#8E9587]">伤害构成（单次均伤占比）</div>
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
                        {e.label} {formatNum(e.val)} ({Math.round((e.val / total) * 100)}%)
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}
        </section>

        {xml && <DamageAnalysisCard xml={xml} termMode={termMode} />}

        <AnointRankCard
          xml={xml}
          calc={calc}
          termMode={termMode}
          loading={loading}
          onMutate={onMutate}
        />

        {hasSkillMechanics && activeSkill && (
          <section>
            <h3 className="text-[11px] font-semibold text-[#C4B5FD] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1">
              技能消耗与机制
            </h3>
            {activeSkill.triggeredBy && (
              <div className="flex items-center justify-between py-1 border-b border-[#1D211A] text-xs">
                <span className="text-[#8E9587]">触发来源</span>
                <span className="text-[#C4B5FD]">
                  {formatTerm(activeSkill.triggeredByZhTw, termMode) ||
                    activeSkill.triggeredBy}
                </span>
              </div>
            )}
            {activeSkill.manaCost > 0 && (
              <StatRow label="魔力消耗" value={activeSkill.manaCost} />
            )}
            {activeSkill.manaPerSecondCost > 0 && (
              <StatRow label="每秒魔力消耗" value={activeSkill.manaPerSecondCost} suffix="/s" />
            )}
            {activeSkill.lifeCost > 0 && (
              <StatRow label="生命消耗" value={activeSkill.lifeCost} />
            )}
            {activeSkill.lifePerSecondCost > 0 && (
              <StatRow label="每秒生命消耗" value={activeSkill.lifePerSecondCost} suffix="/s" />
            )}
            {activeSkill.esCost > 0 && (
              <StatRow label="能量护盾消耗" value={activeSkill.esCost} />
            )}
            {activeSkill.rageCost > 0 && (
              <StatRow label="怒火消耗" value={activeSkill.rageCost} />
            )}
            {activeSkill.spiritReserved > 0 && (
              <StatRow label="精魂保留" value={activeSkill.spiritReserved} />
            )}
            {activeSkill.spiritReservedPercent > 0 && (
              <StatRow
                label="精魂百分比保留"
                value={activeSkill.spiritReservedPercent}
                suffix="%"
              />
            )}
            {activeSkill.manaReserved > 0 && (
              <StatRow label="魔力保留" value={activeSkill.manaReserved} />
            )}
            {activeSkill.lifeReserved > 0 && (
              <StatRow label="生命保留" value={activeSkill.lifeReserved} />
            )}
            {activeSkill.cooldown > 0 && (
              <StatRow label="冷却时间" value={activeSkill.cooldown} suffix="s" />
            )}
            {activeSkill.duration > 0 && (
              <StatRow label="持续时间" value={activeSkill.duration} suffix="s" />
            )}
            {activeSkill.aoeRadiusMetres > 0 && (
              <StatRow label="效果范围半径" value={activeSkill.aoeRadiusMetres} suffix="m" />
            )}
            {activeSkill.projectileCount > 0 && (
              <StatRow label="投射物数量" value={activeSkill.projectileCount} />
            )}
            {activeSkill.curseDelay > 0 && (
              <StatRow label="诅咒生效延迟" value={activeSkill.curseDelay} suffix="s" />
            )}
            {activeSkill.supportNames.length > 0 && (
              <div className="pt-1.5">
                <div className="text-[10px] text-[#8E9587] mb-1">
                  生效辅助宝石 ({activeSkill.supportNames.length})
                </div>
                <div className="flex flex-wrap gap-1">
                  {activeSkill.supportNames.map((supEn, i) => (
                    <span
                      key={`${supEn}-${i}`}
                      className="px-1.5 py-0.5 text-[10px] bg-[#141A15] border border-[#263529] text-[#A8D5BA]"
                    >
                      {formatTerm(activeSkill.supportNamesZhTw?.[i], termMode) || supEn}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {activeSkill &&
          (activeSkill.descriptionZhTw ||
            activeSkill.description ||
            (activeSkill.tagsZhTw?.length ?? 0) > 0 ||
            (activeSkill.statLinesZhTw?.length ?? 0) > 0 ||
            (activeSkill.statLines?.length ?? 0) > 0) && (
            <section>
              <h3 className="text-[11px] font-semibold text-[#93C5FD] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1.5">
                技能描述与词条
              </h3>
              <div className="space-y-2">
                {(activeSkill.tagsZhTw?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {activeSkill.tagsZhTw!.map((tg, idx) => (
                      <span
                        key={`${tg}-${idx}`}
                        className="text-[10px] px-1.5 py-0.5 bg-[#171B15] border border-[#2A3026] text-[#9EA697]"
                      >
                        {formatTerm(tg, termMode)}
                      </span>
                    ))}
                  </div>
                )}
                {(activeSkill.descriptionZhTw || activeSkill.description) && (
                  <p className="text-[11px] leading-relaxed text-[#C8CEC2]">
                    {formatTerm(
                      activeSkill.descriptionZhTw || activeSkill.description,
                      termMode
                    )}
                  </p>
                )}
                {(activeSkill.statLinesZhTw ?? activeSkill.statLines ?? []).length > 0 && (
                  <div className="pt-1.5 border-t border-[#1D211A] space-y-0.5 text-[11px] leading-snug text-[#93C5FD]">
                    {(activeSkill.statLinesZhTw ?? activeSkill.statLines ?? []).map(
                      (line, idx) => (
                        <div key={idx}>{formatTerm(line, termMode)}</div>
                      )
                    )}
                  </div>
                )}
                {(activeSkill.qualityStatLinesZhTw ?? activeSkill.qualityStatLines ?? []).length >
                  0 && (
                  <div className="pt-1.5 border-t border-[#1D211A] space-y-0.5 text-[11px] text-[#4FD1C5]">
                    {(
                      activeSkill.qualityStatLinesZhTw ??
                      activeSkill.qualityStatLines ??
                      []
                    ).map((line, idx) => (
                      <div key={idx}>品质加成：{formatTerm(line, termMode)}</div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

        {(() => {
          const items: Array<{ level: 'error' | 'warn'; title: string; detail: string }> = [];
          const fireCap = defence.fireResMax && defence.fireResMax > 0 ? defence.fireResMax : 75;
          const coldCap = defence.coldResMax && defence.coldResMax > 0 ? defence.coldResMax : 75;
          const lightCap =
            defence.lightningResMax && defence.lightningResMax > 0
              ? defence.lightningResMax
              : 75;
          if (defence.fireRes < fireCap) {
            items.push({
              level: 'error',
              title: '火焰抗性未满',
              detail: `当前 ${Math.round(defence.fireRes)}% / 上限 ${Math.round(fireCap)}%（缺 ${Math.round(fireCap - defence.fireRes)}%）`
            });
          }
          if (defence.coldRes < coldCap) {
            items.push({
              level: 'error',
              title: '冰冷抗性未满',
              detail: `当前 ${Math.round(defence.coldRes)}% / 上限 ${Math.round(coldCap)}%（缺 ${Math.round(coldCap - defence.coldRes)}%）`
            });
          }
          if (defence.lightningRes < lightCap) {
            items.push({
              level: 'error',
              title: '闪电抗性未满',
              detail: `当前 ${Math.round(defence.lightningRes)}% / 上限 ${Math.round(lightCap)}%（缺 ${Math.round(lightCap - defence.lightningRes)}%）`
            });
          }
          if (defence.chaosMaxHit !== -1 && defence.chaosRes < 0) {
            items.push({
              level: 'warn',
              title: '混沌抗性为负',
              detail: `当前 ${Math.round(defence.chaosRes)}%，高阶异界容易猝死`
            });
          }
          if ((defence.reqStr ?? 0) > (defence.str ?? 0)) {
            items.push({
              level: 'error',
              title: '力量属性缺口',
              detail: `当前 ${Math.round(defence.str ?? 0)} / 需求 ${Math.round(defence.reqStr ?? 0)}（缺 ${Math.round((defence.reqStr ?? 0) - (defence.str ?? 0))}）`
            });
          }
          if ((defence.reqDex ?? 0) > (defence.dex ?? 0)) {
            items.push({
              level: 'error',
              title: '敏捷属性缺口',
              detail: `当前 ${Math.round(defence.dex ?? 0)} / 需求 ${Math.round(defence.reqDex ?? 0)}（缺 ${Math.round((defence.reqDex ?? 0) - (defence.dex ?? 0))}）`
            });
          }
          if ((defence.reqInt ?? 0) > (defence.int ?? 0)) {
            items.push({
              level: 'error',
              title: '智慧属性缺口',
              detail: `当前 ${Math.round(defence.int ?? 0)} / 需求 ${Math.round(defence.reqInt ?? 0)}（缺 ${Math.round((defence.reqInt ?? 0) - (defence.int ?? 0))}）`
            });
          }
          if (defence.spiritReserved > defence.spiritTotal) {
            items.push({
              level: 'error',
              title: '精魂保留超限',
              detail: `已保留 ${Math.round(defence.spiritReserved)} / 总量 ${Math.round(defence.spiritTotal)}`
            });
          }
          const skillManaPerSec =
            (activeSkill?.manaPerSecondCost ?? 0) > 0
              ? activeSkill!.manaPerSecondCost
              : (offence.manaPerSecondCost ?? 0);
          const skillManaOnce =
            (activeSkill?.manaCost ?? 0) > 0
              ? activeSkill!.manaCost
              : (offence.manaCost ?? 0);
          const manaRegen = defence.manaRegen ?? 0;
          const manaAvail = defence.manaUnreserved ?? defence.mana;
          if (skillManaPerSec > 0 && manaRegen > 0 && skillManaPerSec > manaRegen * 1.05) {
            items.push({
              level: 'warn',
              title: '蓝耗高于自然回复',
              detail: `每秒耗蓝 ${skillManaPerSec.toFixed(1)} > 回蓝 ${manaRegen.toFixed(1)}`
            });
          }
          if (skillManaOnce > 0 && manaAvail > 0 && skillManaOnce > manaAvail) {
            items.push({
              level: 'error',
              title: '单次施放魔力不足',
              detail: `技能耗蓝 ${Math.round(skillManaOnce)} > 可用魔力 ${Math.round(manaAvail)}`
            });
          }
          if (displayOffence.hitChance > 0 && displayOffence.hitChance < 95) {
            items.push({
              level: 'warn',
              title: '命中率未达标',
              detail: `当前 ${displayOffence.hitChance.toFixed(1)}%，建议补命中或精准`
            });
          }
          if (
            regularUsed > maxRegular ||
            ascUsed > maxAsc ||
            ws1Count > maxWs ||
            ws2Count > maxWs
          ) {
            items.push({
              level: 'error',
              title: '天赋点数超出上限',
              detail: `常规 ${regularUsed}/${maxRegular} · 升华 ${ascUsed}/${maxAsc}`
            });
          }
          const errCount = items.filter((i) => i.level === 'error').length;
          const warnCount = items.length - errCount;
          return (
            <section>
              <div className="flex items-center justify-between pb-1.5 border-b border-[#252922] mb-1.5">
                <h3 className="text-[11px] font-semibold text-[#FFB800] uppercase tracking-wider">
                  构筑体检
                </h3>
                {items.length === 0 ? (
                  <span className="text-[10px] px-1.5 py-0.5 bg-[#122016] border border-[#00E676]/50 text-[#00E676]">
                    全部达标
                  </span>
                ) : (
                  <span className="text-[10px] text-[#8E9587]">
                    {errCount > 0 && <span className="text-[#FF3B30] mr-1.5">{errCount} 项异常</span>}
                    {warnCount > 0 && <span className="text-[#FFB800]">{warnCount} 项预警</span>}
                  </span>
                )}
              </div>
              {items.length === 0 ? (
                <div className="bg-[#122016]/60 border border-[#00E676]/30 px-2.5 py-1.5 text-[11px] text-[#9EE8BC]">
                  抗性、属性、续航、精魂与天赋点数均无明显短板
                </div>
              ) : (
                <div className="space-y-1">
                  {items.map((item, idx) => (
                    <div
                      key={`${item.title}-${idx}`}
                      className={`px-2 py-1 border text-[11px] ${
                        item.level === 'error'
                          ? 'bg-[#241212]/70 border-[#FF3B30]/45 text-[#FCA5A5]'
                          : 'bg-[#241E10]/70 border-[#FFB800]/40 text-[#FDE68A]'
                      }`}
                    >
                      <div className="font-medium leading-tight">{item.title}</div>
                      <div className="text-[10px] opacity-85 mt-0.5">{item.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })()}

        <section>
          <h3 className="text-[11px] font-semibold text-[#00E676] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1">
            生存与资源
          </h3>
          <StatRow
            label="最大生命"
            value={defence.life}
            prevValue={prevDef?.life}
            highlight
          />
          <StatRow
            label="能量护盾"
            value={defence.energyShield}
            prevValue={prevDef?.energyShield}
          />
          <StatRow
            label="最大魔力"
            value={defence.mana}
            prevValue={prevDef?.mana}
          />
          <StatRow
            label="有效生命 (EHP)"
            value={defence.effectiveHitPool}
            prevValue={prevDef?.effectiveHitPool}
          />
          <StatRow
            label="护甲值"
            value={defence.armour}
            prevValue={prevDef?.armour}
          />
          <StatRow
            label="闪避值"
            value={defence.evasion}
            prevValue={prevDef?.evasion}
          />
          {(defence.blockChance ?? 0) > 0 && (
            <StatRow
              label="格挡几率"
              value={defence.blockChance ?? 0}
              prevValue={prevDef?.blockChance}
              suffix="%"
            />
          )}
          {(defence.manaRegen ?? 0) > 0 && (
            <StatRow
              label="每秒回蓝"
              value={defence.manaRegen ?? 0}
              prevValue={prevDef?.manaRegen}
            />
          )}
          <div className="flex items-center justify-between py-1.5 border-b border-[#1D211A] text-xs">
            <span className="text-[#8E9587]">精魂保留 / 总量</span>
            <span
              className={
                defence.spiritReserved > defence.spiritTotal
                  ? 'text-[#FF3B30] font-semibold'
                  : 'text-[#E6E8E3]'
              }
            >
              {defence.spiritReserved} / {defence.spiritTotal}
            </span>
          </div>
          {((defence.str ?? 0) > 0 || (defence.dex ?? 0) > 0 || (defence.int ?? 0) > 0) && (
            <div className="grid grid-cols-3 gap-1.5 pt-2">
              {(
                [
                  { label: '力量', val: defence.str ?? 0, req: defence.reqStr ?? 0, color: '#F87171' },
                  { label: '敏捷', val: defence.dex ?? 0, req: defence.reqDex ?? 0, color: '#4ADE80' },
                  { label: '智慧', val: defence.int ?? 0, req: defence.reqInt ?? 0, color: '#60A5FA' }
                ] as const
              ).map((attr) => {
                const deficit = attr.req > attr.val;
                return (
                  <div
                    key={attr.label}
                    className={`bg-[#171A15] border px-1.5 py-1 text-center ${
                      deficit ? 'border-[#FF3B30]/70' : 'border-[#252922]'
                    }`}
                  >
                    <div className="text-[10px]" style={{ color: attr.color }}>
                      {attr.label}
                    </div>
                    <div
                      className={`text-xs font-semibold ${
                        deficit ? 'text-[#FF3B30]' : 'text-[#E6E8E3]'
                      }`}
                    >
                      {Math.round(attr.val)}
                    </div>
                    {attr.req > 0 && (
                      <div className="text-[9px] text-[#8E9587]">
                        需求 {Math.round(attr.req)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {((defence.physicalMaxHit ?? 0) > 0 ||
          (defence.fireMaxHit ?? 0) > 0 ||
          (defence.coldMaxHit ?? 0) > 0 ||
          (defence.lightningMaxHit ?? 0) > 0 ||
          (defence.chaosMaxHit ?? 0) !== 0) && (
          <section>
            <div className="flex items-center justify-between pb-1.5 border-b border-[#252922] mb-1.5">
              <h3 className="text-[11px] font-semibold text-[#38BDF8] uppercase tracking-wider">
                五维一击线 (Max Hit)
              </h3>
              {(defence.effMaxHit ?? 0) > 0 && (
                <span className="text-[10px] text-[#8E9587]">
                  综合线 {formatNum(defence.effMaxHit ?? 0)}
                </span>
              )}
            </div>
            {(() => {
              const rows = [
                {
                  key: 'physicalMaxHit' as const,
                  label: '物理',
                  color: '#D1D5DB',
                  val: defence.physicalMaxHit ?? 0,
                  prev: prevDef?.physicalMaxHit
                },
                {
                  key: 'fireMaxHit' as const,
                  label: '火焰',
                  color: '#F97316',
                  val: defence.fireMaxHit ?? 0,
                  prev: prevDef?.fireMaxHit
                },
                {
                  key: 'coldMaxHit' as const,
                  label: '冰冷',
                  color: '#38BDF8',
                  val: defence.coldMaxHit ?? 0,
                  prev: prevDef?.coldMaxHit
                },
                {
                  key: 'lightningMaxHit' as const,
                  label: '闪电',
                  color: '#FACC15',
                  val: defence.lightningMaxHit ?? 0,
                  prev: prevDef?.lightningMaxHit
                },
                {
                  key: 'chaosMaxHit' as const,
                  label: '混沌',
                  color: '#C084FC',
                  val: defence.chaosMaxHit ?? 0,
                  prev: prevDef?.chaosMaxHit
                }
              ];
              const finitePos = rows.filter((r) => r.val > 0).map((r) => r.val);
              const maxVal = finitePos.length > 0 ? Math.max(...finitePos) : 1;
              const minVal = finitePos.length > 0 ? Math.min(...finitePos) : -1;
              return (
                <div className="space-y-1.5">
                  {rows.map((r) => {
                    const immune = r.val === -1;
                    const isWeakest = !immune && r.val > 0 && r.val === minVal;
                    const widthPct = immune
                      ? 100
                      : Math.max(4, Math.min(100, (r.val / maxVal) * 100));
                    return (
                      <div key={r.key} className="space-y-0.5 text-[11px]">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span style={{ color: r.color }}>{r.label}</span>
                            {isWeakest && (
                              <span className="px-1 text-[9px] bg-[#241E10] border border-[#FFB800]/50 text-[#FFB800]">
                                短板
                              </span>
                            )}
                          </div>
                          <div>
                            {immune ? (
                              <span className="text-[#00E676] font-semibold">免疫</span>
                            ) : (
                              <>
                                <span
                                  className={
                                    isWeakest ? 'text-[#FFB800] font-semibold' : 'text-[#E6E8E3]'
                                  }
                                >
                                  {formatNum(r.val)}
                                </span>
                                {r.prev !== undefined && r.prev > 0 && (
                                  <DeltaBadge current={r.val} previous={r.prev} />
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        <div className="h-1 bg-[#171A15] overflow-hidden">
                          <div
                            className="h-full transition-all"
                            style={{
                              width: `${widthPct}%`,
                              backgroundColor: immune ? '#00E676' : r.color,
                              opacity: isWeakest ? 0.95 : 0.72
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </section>
        )}

        <section>
          <h3 className="text-[11px] font-semibold text-[#E6E8E3] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1">
            元素与混沌抗性
          </h3>
          <StatRow
            label="火焰抗性"
            value={defence.fireRes}
            prevValue={prevDef?.fireRes}
            suffix="%"
            warn={defence.fireRes < 75}
          />
          <StatRow
            label="冰冷抗性"
            value={defence.coldRes}
            prevValue={prevDef?.coldRes}
            suffix="%"
            warn={defence.coldRes < 75}
          />
          <StatRow
            label="闪电抗性"
            value={defence.lightningRes}
            prevValue={prevDef?.lightningRes}
            suffix="%"
            warn={defence.lightningRes < 75}
          />
          <StatRow
            label="混沌抗性"
            value={defence.chaosRes}
            prevValue={prevDef?.chaosRes}
            suffix="%"
          />
        </section>

        <section>
          <h3 className="text-[11px] font-semibold text-[#8E9587] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1">
            天赋点数统计
          </h3>
          <div className="grid grid-cols-2 gap-2 pt-1 text-center">
            <div
              className={`bg-[#171A15] border p-2 ${
                regularUsed > maxRegular ? 'border-[#FF3B30]' : 'border-[#252922]'
              }`}
            >
              <div className="text-[10px] text-[#8E9587]">
                常规天赋（Lv.{charLevel}+{questMax}剧情）
              </div>
              <div
                className={`text-sm font-semibold mt-0.5 ${
                  regularUsed > maxRegular ? 'text-[#FF3B30]' : 'text-[#FFB800]'
                }`}
              >
                {regularUsed} / {maxRegular}
              </div>
            </div>
            <div
              className={`bg-[#171A15] border p-2 ${
                ascUsed > maxAsc ? 'border-[#FF3B30]' : 'border-[#252922]'
              }`}
            >
              <div className="text-[10px] text-[#8E9587]">升华天赋</div>
              <div
                className={`text-sm font-semibold mt-0.5 ${
                  ascUsed > maxAsc ? 'text-[#FF3B30]' : 'text-[#FFB800]'
                }`}
              >
                {ascUsed} / {maxAsc}
              </div>
            </div>
            <div
              className={`bg-[#171A15] border p-2 ${
                ws1Count > maxWs ? 'border-[#FF3B30]' : 'border-[#4D2020]'
              }`}
            >
              <div className="text-[10px] text-[#8E9587]">一号手 (红)</div>
              <div className="text-sm font-semibold text-[#FF3B30] mt-0.5">
                {ws1Count} / {maxWs}
              </div>
            </div>
            <div
              className={`bg-[#171A15] border p-2 ${
                ws2Count > maxWs ? 'border-[#FF3B30]' : 'border-[#1E442A]'
              }`}
            >
              <div className="text-[10px] text-[#8E9587]">二号手 (绿)</div>
              <div className="text-sm font-semibold text-[#00E676] mt-0.5">
                {ws2Count} / {maxWs}
              </div>
            </div>
            {hasThirdWeaponSet && (
              <div
                className={`col-span-2 bg-[#171A15] border p-2 ${
                  ws3Count > maxWs ? 'border-[#FF3B30]' : 'border-[#1C4761]'
                }`}
              >
                <div className="text-[10px] text-[#8E9587]">三号手 (蓝)</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-0.5">
                  {ws3Count} / {maxWs}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}
