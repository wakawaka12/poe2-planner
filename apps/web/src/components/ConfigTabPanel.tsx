import { useEffect, useState } from 'react';
import { Flame, Shield, Sliders, Swords, Terminal } from 'lucide-react';
import type {
  BuildConfigState,
  BuildMutations,
  EnemyBossPreset
} from '@poe2-planner/shared';

interface ConfigTabPanelProps {
  config?: BuildConfigState;
  loading: boolean;
  onMutate: (mutations: BuildMutations) => void;
}

const BOSS_PRESETS: Array<{ value: EnemyBossPreset; label: string }> = [
  { value: 'None', label: '普通怪' },
  { value: 'Boss', label: '首领' },
  { value: 'Pinnacle', label: '巅峰 Boss' },
  { value: 'Uber', label: '终极巅峰' }
];

export function ConfigTabPanel({ config, loading, onMutate }: ConfigTabPanelProps) {
  const [customDraft, setCustomDraft] = useState(config?.customMods ?? '');

  useEffect(() => {
    setCustomDraft(config?.customMods ?? '');
  }, [config?.customMods]);

  if (!config) {
    return (
      <div className="p-3 text-xs text-[#8E9587]">
        正在加载构筑战斗配置...
      </div>
    );
  }

  const updateConfig = (patch: Partial<BuildConfigState>) => {
    onMutate({ config: patch });
  };

  return (
    <div className="space-y-3 text-xs">
      {/* 1. 敌人预设 */}
      <section className="bg-[#141713] border border-[#252922] p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#FFB800] flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5" />
            目标敌人类型
          </span>
          <div className="flex items-center gap-1 text-[10px]">
            <span className="text-[#8E9587]">等级</span>
            <input
              type="number"
              min={1}
              max={100}
              placeholder="默认"
              defaultValue={config.enemyLevel ?? ''}
              key={`enemy-lv-${config.enemyLevel ?? 'auto'}`}
              disabled={loading}
              onBlur={(e) => {
                const raw = e.target.value.trim();
                const val = raw === '' ? 0 : Math.max(1, Math.min(100, Number(raw) || 0));
                if ((config.enemyLevel ?? 0) !== val) {
                  updateConfig({ enemyLevel: val });
                }
              }}
              className="w-12 bg-[#0B0C0A] border border-[#252922] px-1 py-0.5 text-center text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
            />
          </div>
        </div>
        <div className="grid grid-cols-4 border border-[#252922] bg-[#0B0C0A]">
          {BOSS_PRESETS.map((p, idx) => {
            const active = config.enemyIsBoss === p.value;
            return (
              <button
                key={p.value}
                type="button"
                disabled={loading}
                onClick={() => updateConfig({ enemyIsBoss: p.value })}
                className={`py-1.5 text-[10px] cursor-pointer ${
                  idx > 0 ? 'border-l border-[#252922]' : ''
                } ${
                  active
                    ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                    : 'text-[#8E9587] hover:text-[#E6E8E3]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. 充能球与角色战斗状态 */}
      <section className="bg-[#141713] border border-[#252922] p-2.5 space-y-2">
        <div className="text-[11px] font-semibold text-[#00E676] flex items-center gap-1.5">
          <Swords className="w-3.5 h-3.5" />
          充能球与战斗状态
        </div>

        <div className="space-y-1.5">
          {(
            [
              {
                flag: 'usePowerCharges',
                count: 'overridePowerCharges',
                label: '暴击球 (Power Charges)',
                color: 'text-[#60A5FA]'
              },
              {
                flag: 'useFrenzyCharges',
                count: 'overrideFrenzyCharges',
                label: '狂怒球 (Frenzy Charges)',
                color: 'text-[#00E676]'
              },
              {
                flag: 'useEnduranceCharges',
                count: 'overrideEnduranceCharges',
                label: '耐力球 (Endurance Charges)',
                color: 'text-[#F87171]'
              }
            ] as const
          ).map((ch) => (
            <div key={ch.flag} className="flex items-center justify-between gap-2">
              <label className={`flex items-center gap-1.5 cursor-pointer ${ch.color}`}>
                <input
                  type="checkbox"
                  checked={config[ch.flag]}
                  disabled={loading}
                  onChange={(e) => updateConfig({ [ch.flag]: e.target.checked })}
                  className="accent-[#FFB800]"
                />
                <span className="text-[11px]">{ch.label}</span>
              </label>
              {config[ch.flag] && (
                <input
                  type="number"
                  min={0}
                  max={20}
                  placeholder="上限"
                  defaultValue={config[ch.count] ?? ''}
                  key={`${ch.count}-${config[ch.count] ?? 'max'}`}
                  disabled={loading}
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    const v = raw === '' ? 0 : Math.max(0, Math.min(20, Number(raw) || 0));
                    if ((config[ch.count] ?? 0) !== v) {
                      updateConfig({ [ch.count]: v });
                    }
                  }}
                  className="w-12 bg-[#0B0C0A] border border-[#252922] px-1 py-0.5 text-[10px] text-center text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
                />
              )}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#1D211A]">
          {(
            [
              { key: 'conditionCritRecently', label: '近期暴击过' },
              { key: 'conditionKilledRecently', label: '近期击杀过' },
              { key: 'conditionBeenHitRecently', label: '近期被击中过' },
              { key: 'conditionLeeching', label: '正在偷取' },
              { key: 'conditionFullLife', label: '处于满血' },
              { key: 'conditionFullEnergyShield', label: '处于满护盾' },
              { key: 'conditionLowLife', label: '处于低血' }
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-center gap-1.5 text-[11px] text-[#E6E8E3] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={config[item.key]}
                disabled={loading}
                onChange={(e) => updateConfig({ [item.key]: e.target.checked })}
                className="accent-[#00E676]"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-[#1D211A] text-[11px]">
          <span className="text-[#8E9587]">周围敌人数量</span>
          <input
            type="number"
            min={0}
            max={99}
            placeholder="1"
            defaultValue={config.multiplierNearbyEnemies ?? ''}
            key={`nearby-${config.multiplierNearbyEnemies ?? 'def'}`}
            disabled={loading}
            onBlur={(e) => {
              const raw = e.target.value.trim();
              const v = raw === '' ? 0 : Math.max(0, Math.min(99, Number(raw) || 0));
              if ((config.multiplierNearbyEnemies ?? 0) !== v) {
                updateConfig({ multiplierNearbyEnemies: v });
              }
            }}
            className="w-14 bg-[#0B0C0A] border border-[#252922] px-1.5 py-0.5 text-center text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
          />
        </div>
      </section>

      {/* 3. 敌人异常与减益 */}
      <section className="bg-[#141713] border border-[#252922] p-2.5 space-y-2">
        <div className="text-[11px] font-semibold text-[#FACC15] flex items-center gap-1.5">
          <Flame className="w-3.5 h-3.5" />
          敌人异常与减益状态
        </div>

        <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#1D211A]">
          <label className="flex items-center gap-1.5 text-[11px] text-[#FACC15] cursor-pointer">
            <input
              type="checkbox"
              checked={config.conditionEnemyShocked}
              disabled={loading}
              onChange={(e) => updateConfig({ conditionEnemyShocked: e.target.checked })}
              className="accent-[#FACC15]"
            />
            <span>敌人处于感电 (Shock)</span>
          </label>
          {config.conditionEnemyShocked && (
            <div className="flex items-center gap-1 text-[10px]">
              <input
                type="number"
                min={0}
                max={100}
                placeholder="默认"
                defaultValue={config.conditionShockEffect ?? ''}
                key={`shock-${config.conditionShockEffect ?? 'auto'}`}
                disabled={loading}
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const v = raw === '' ? 0 : Math.max(0, Math.min(100, Number(raw) || 0));
                  if ((config.conditionShockEffect ?? 0) !== v) {
                    updateConfig({ conditionShockEffect: v });
                  }
                }}
                className="w-12 bg-[#0B0C0A] border border-[#252922] px-1 py-0.5 text-center text-[#FACC15] focus:outline-none focus:border-[#FACC15]"
              />
              <span className="text-[#8E9587]">%</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { key: 'conditionEnemyChilled', label: '敌人被冰缓' },
              { key: 'conditionEnemyFrozen', label: '敌人被冰冻' },
              { key: 'conditionEnemyIgnited', label: '敌人被点燃' },
              { key: 'conditionEnemyBleeding', label: '敌人处于流血' },
              { key: 'conditionEnemyPoisoned', label: '敌人处于中毒' },
              { key: 'conditionEnemyIntimidated', label: '威吓 (+10%承伤)' },
              { key: 'conditionEnemyUnnerved', label: '恐吓 (+10%法术)' },
              { key: 'conditionEnemyCoveredInAsh', label: '灰烬 (+20%火伤)' },
              { key: 'conditionEnemyFireExposure', label: '火焰曝晒 (-20%)' },
              { key: 'conditionEnemyColdExposure', label: '冰冷曝晒 (-20%)' },
              { key: 'conditionEnemyLightningExposure', label: '闪电曝晒 (-20%)' }
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-center gap-1.5 text-[11px] text-[#E6E8E3] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={config[item.key]}
                disabled={loading}
                onChange={(e) => updateConfig({ [item.key]: e.target.checked })}
                className="accent-[#FFB800]"
              />
              <span className="truncate">{item.label}</span>
            </label>
          ))}
        </div>
      </section>

      {/* 4. 自定义模拟词条 */}
      <section className="bg-[#141713] border border-[#252922] p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#C4B5FD] flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5" />
            自定义模拟词条（PoB2 英文）
          </span>
          <Sliders className="w-3 h-3 text-[#5A6055]" />
        </div>
        <textarea
          rows={3}
          value={customDraft}
          onChange={(e) => setCustomDraft(e.target.value)}
          placeholder={'例如：\n30% increased Spell Damage\n+2 to Level of all Lightning Spell Skills'}
          className="w-full bg-[#0B0C0A] border border-[#252922] p-2 text-[11px] text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#C4B5FD]"
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => updateConfig({ customMods: customDraft })}
            className="flex-1 py-1 text-[11px] font-medium bg-[#1F1A2E] border border-[#6D5CAE] text-[#C4B5FD] hover:bg-[#2A233E] cursor-pointer disabled:opacity-40"
          >
            应用自定义词条并重算
          </button>
          {customDraft && (
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setCustomDraft('');
                updateConfig({ customMods: '' });
              }}
              className="px-2.5 py-1 text-[11px] bg-[#171A15] border border-[#252922] text-[#8E9587] hover:text-[#FF3B30] cursor-pointer"
            >
              清空
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
