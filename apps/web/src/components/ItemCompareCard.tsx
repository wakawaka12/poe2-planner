import { ArrowLeftRight, Check, X } from 'lucide-react';
import type { CalcResult, ItemCompareResult } from '@poe2-planner/shared';

interface ItemCompareCardProps {
  currentCalc: CalcResult;
  compare: ItemCompareResult;
  title: string;
  loading?: boolean;
  onEquip?: () => void;
  onClose: () => void;
}

function formatSigned(val: number, decimals = 0, suffix = ''): string {
  const sign = val > 0 ? '+' : '';
  const body =
    decimals === 0
      ? Math.round(val).toLocaleString('en-US')
      : val.toFixed(decimals).replace(/\.00$/, '');
  return `${sign}${body}${suffix}`;
}

export function ItemCompareCard({
  currentCalc,
  compare,
  title,
  loading,
  onEquip,
  onClose
}: ItemCompareCardProps) {
  const curOff = currentCalc.offence;
  const curDef = currentCalc.defence;
  const nextOff = compare.offence;
  const nextDef = compare.defence;

  const curDps = curOff.combinedDps || curOff.totalDps;
  const nextDps = nextOff.combinedDps || nextOff.totalDps;
  const dpsDiff = nextDps - curDps;
  const dpsPct = curDps > 0 ? (dpsDiff / curDps) * 100 : 0;

  const ehpDiff = nextDef.effectiveHitPool - curDef.effectiveHitPool;
  const ehpPct = curDef.effectiveHitPool > 0 ? (ehpDiff / curDef.effectiveHitPool) * 100 : 0;

  const extraDiffs = [
    { label: '均伤', diff: nextOff.hitAverage - curOff.hitAverage, dec: 0, suffix: '' },
    { label: '攻施速', diff: nextOff.speed - curOff.speed, dec: 2, suffix: '/s' },
    { label: '暴率', diff: nextOff.critChance - curOff.critChance, dec: 2, suffix: '%' },
    { label: '生命', diff: nextDef.life - curDef.life, dec: 0, suffix: '' },
    { label: '护盾', diff: nextDef.energyShield - curDef.energyShield, dec: 0, suffix: '' },
    { label: '护甲', diff: nextDef.armour - curDef.armour, dec: 0, suffix: '' },
    { label: '闪避', diff: nextDef.evasion - curDef.evasion, dec: 0, suffix: '' },
    { label: '精魂', diff: nextDef.spiritTotal - curDef.spiritTotal, dec: 0, suffix: '' },
    { label: '火抗', diff: nextDef.fireRes - curDef.fireRes, dec: 0, suffix: '%' },
    { label: '冰抗', diff: nextDef.coldRes - curDef.coldRes, dec: 0, suffix: '%' },
    { label: '电抗', diff: nextDef.lightningRes - curDef.lightningRes, dec: 0, suffix: '%' },
    { label: '混抗', diff: nextDef.chaosRes - curDef.chaosRes, dec: 0, suffix: '%' }
  ].filter((d) => Math.abs(d.diff) >= (d.dec === 2 ? 0.01 : 0.5));

  return (
    <div className="border border-[#FFB800]/60 bg-[#141713] p-2.5 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2 border-b border-[#252922] pb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <ArrowLeftRight className="w-3.5 h-3.5 text-[#FFB800] shrink-0" />
          <span className="font-semibold text-[#FFB800] truncate">对比：{title}</span>
          <span className="text-[10px] text-[#5A6055] shrink-0">{compare.durationMs}ms</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="bg-[#0E100D] border border-[#252922] p-2">
          <div className="text-[10px] text-[#8E9587]">综合 DPS 变化</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              Math.abs(dpsDiff) < 1
                ? 'text-[#8E9587]'
                : dpsDiff > 0
                  ? 'text-[#00E676]'
                  : 'text-[#FF3B30]'
            }`}
          >
            {Math.abs(dpsDiff) < 1 ? '0 (无变化)' : formatSigned(dpsDiff)}
          </div>
          {Math.abs(dpsPct) >= 0.05 && (
            <div className="text-[10px] text-[#A8B0A0]">
              {dpsPct > 0 ? '+' : ''}
              {dpsPct.toFixed(2)}%
            </div>
          )}
        </div>

        <div className="bg-[#0E100D] border border-[#252922] p-2">
          <div className="text-[10px] text-[#8E9587]">有效生命 (EHP) 变化</div>
          <div
            className={`text-sm font-bold mt-0.5 ${
              Math.abs(ehpDiff) < 1
                ? 'text-[#8E9587]'
                : ehpDiff > 0
                  ? 'text-[#00E676]'
                  : 'text-[#FF3B30]'
            }`}
          >
            {Math.abs(ehpDiff) < 1 ? '0 (无变化)' : formatSigned(ehpDiff)}
          </div>
          {Math.abs(ehpPct) >= 0.05 && (
            <div className="text-[10px] text-[#A8B0A0]">
              {ehpPct > 0 ? '+' : ''}
              {ehpPct.toFixed(2)}%
            </div>
          )}
        </div>
      </div>

      {extraDiffs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {extraDiffs.map((d) => (
            <span
              key={d.label}
              className={`px-1.5 py-0.5 text-[10px] border bg-[#0E100D] ${
                d.diff > 0
                  ? 'border-[#1E442A] text-[#00E676]'
                  : 'border-[#4D2020] text-[#FF3B30]'
              }`}
            >
              {d.label} {formatSigned(d.diff, d.dec, d.suffix)}
            </span>
          ))}
        </div>
      )}

      {onEquip && (
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={loading}
            onClick={onEquip}
            className="flex-1 py-1 text-[11px] font-semibold bg-[#00E676] text-[#0B0C0A] hover:bg-[#19f089] disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
          >
            <Check className="w-3.5 h-3.5" />
            确认换上并重算
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 text-[11px] bg-[#171A15] border border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}
    </div>
  );
}
