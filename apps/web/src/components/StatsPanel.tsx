import type { CalcResult } from '@poe2-planner/shared';
import { formatTerm, type TermScriptMode } from '../utils/search';

interface StatsPanelProps {
  calc: CalcResult | null;
  prevCalc: CalcResult | null;
  termMode: TermScriptMode;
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

export function StatsPanel({ calc, prevCalc, termMode }: StatsPanelProps) {
  if (!calc) {
    return (
      <aside className="w-[320px] shrink-0 bg-[#111310] border-l border-[#252922] p-4 text-xs text-[#8E9587]">
        正在等待 PoB2 计算引擎返回结果...
      </aside>
    );
  }

  const { offence, defence, buildInfo, state } = calc;
  const prevOff = prevCalc?.offence;
  const prevDef = prevCalc?.defence;

  const totalNodes = state?.tree.nodes.length ?? 0;
  const ws1Count = state?.tree.weaponSet1Nodes.length ?? 0;
  const ws2Count = state?.tree.weaponSet2Nodes.length ?? 0;

  return (
    <aside className="w-[320px] shrink-0 bg-[#111310] border-l border-[#252922] flex flex-col h-full overflow-hidden">
      {/* 顶部主 DPS 核心仪表 */}
      <div className="p-4 border-b border-[#252922] bg-[#141713]">
        <div className="flex items-center justify-between text-[11px] text-[#8E9587] mb-1">
          <span>
            主力技能：
            {buildInfo.mainSkillNameZhTw
              ? `${formatTerm(buildInfo.mainSkillNameZhTw, termMode)}${
                  buildInfo.mainSkillName &&
                  buildInfo.mainSkillNameZhTw !== buildInfo.mainSkillName
                    ? ` (${buildInfo.mainSkillName})`
                    : ''
                }`
              : buildInfo.mainSkillName || '未选中'}
          </span>
          <span>耗时 {calc.durationMs} ms</span>
        </div>
        <div className="text-[11px] text-[#8E9587]">综合 DPS（含异常）</div>
        <div className="text-2xl font-bold text-[#FFB800] tracking-tight mt-0.5 flex items-baseline flex-wrap">
          <span>{Math.round(offence.combinedDps).toLocaleString('en-US')}</span>
          <DeltaBadge current={offence.combinedDps} previous={prevOff?.combinedDps} />
        </div>
        <div className="mt-2 pt-2 border-t border-[#252922] flex items-center justify-between text-[11px]">
          <span className="text-[#8E9587]">直接击中 Total DPS</span>
          <span className="text-[#E6E8E3]">
            {Math.round(offence.totalDps).toLocaleString('en-US')}
          </span>
        </div>
      </div>

      {/* 中部详细属性滚动区 */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
        <section>
          <h3 className="text-[11px] font-semibold text-[#FFB800] uppercase tracking-wider pb-1.5 border-b border-[#252922] mb-1">
            进攻明细
          </h3>
          <StatRow
            label="单次平均伤害"
            value={offence.hitAverage}
            prevValue={prevOff?.hitAverage}
          />
          <StatRow
            label="攻击 / 施法速度"
            value={offence.speed}
            prevValue={prevOff?.speed}
            suffix="/s"
          />
          <StatRow
            label="暴击率"
            value={offence.critChance}
            prevValue={prevOff?.critChance}
            suffix="%"
          />
          <StatRow
            label="暴击伤害倍率"
            value={offence.critMultiplier * 100}
            prevValue={prevOff ? prevOff.critMultiplier * 100 : undefined}
            suffix="%"
          />
          <StatRow
            label="命中率"
            value={offence.hitChance}
            prevValue={prevOff?.hitChance}
            suffix="%"
          />
          {offence.totalDotDps > 0 && (
            <StatRow
              label="持续异常总 DPS"
              value={offence.totalDotDps}
              prevValue={prevOff?.totalDotDps}
            />
          )}
        </section>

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
        </section>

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
          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="bg-[#171A15] border border-[#252922] p-2">
              <div className="text-[10px] text-[#8E9587]">总已点</div>
              <div className="text-sm font-semibold text-[#FFB800] mt-0.5">{totalNodes}</div>
            </div>
            <div className="bg-[#171A15] border border-[#252922] p-2">
              <div className="text-[10px] text-[#8E9587]">武器集 1</div>
              <div className="text-sm font-semibold text-[#00E676] mt-0.5">{ws1Count}</div>
            </div>
            <div className="bg-[#171A15] border border-[#252922] p-2">
              <div className="text-[10px] text-[#8E9587]">武器集 2</div>
              <div className="text-sm font-semibold text-[#FF3B30] mt-0.5">{ws2Count}</div>
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
}
