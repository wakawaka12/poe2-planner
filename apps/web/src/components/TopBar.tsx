import { useState } from 'react';
import {
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FolderInput,
  GitBranch,
  RefreshCw,
  RotateCcw,
  Shield
} from 'lucide-react';
import type { BuildMutations, BuildState, TreeClassMeta } from '@poe2-planner/shared';
import { formatTerm, type TermScriptMode } from '../utils/search';

interface TopBarProps {
  buildState: BuildState | null;
  classes: TreeClassMeta[];
  loading: boolean;
  termMode: TermScriptMode;
  mainView: 'tree' | 'equipment';
  equippedCount: number;
  onChangeMainView: (view: 'tree' | 'equipment') => void;
  onChangeTermMode: (mode: TermScriptMode) => void;
  onMutate: (mutations: BuildMutations) => void;
  onLoadSample: () => void;
  onLoadBlank: () => void;
  onOpenImport: () => void;
  onExport: (format: 'build' | 'xml' | 'pob_code') => void;
}

export function TopBar({
  buildState,
  classes,
  loading,
  termMode,
  mainView,
  equippedCount,
  onChangeMainView,
  onChangeTermMode,
  onMutate,
  onLoadSample,
  onLoadBlank,
  onOpenImport,
  onExport
}: TopBarProps) {
  const [exportOpen, setExportOpen] = useState(false);

  const currentClass = classes.find((c) => c.name === buildState?.className);
  const ascendancies = currentClass?.ascendancies ?? [];

  return (
    <header className="h-12 bg-[#111310] border-b border-[#252922] px-3 flex items-center justify-between gap-3 shrink-0 select-none">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 pr-3 border-r border-[#252922]">
          <span className="inline-block w-2 h-2 bg-[#FFB800]" />
          <span className="text-xs font-semibold tracking-wider text-[#E6E8E3] whitespace-nowrap">
            POE2 配装模拟器
          </span>
          <div
            className="flex items-center bg-[#171A15] border border-[#252922] text-[11px] whitespace-nowrap"
            title="保持国际服官方译名，仅切换简/繁体字形"
          >
            <span className="px-1.5 py-0.5 text-[#8E9587] border-r border-[#252922]">
              词条
            </span>
            <button
              type="button"
              onClick={() => onChangeTermMode('zh-CN')}
              className={`px-1.5 py-0.5 cursor-pointer ${
                termMode === 'zh-CN'
                  ? 'bg-[#22261E] text-[#FFB800] font-semibold'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              简
            </button>
            <button
              type="button"
              onClick={() => onChangeTermMode('zh-TW')}
              className={`px-1.5 py-0.5 border-l border-[#252922] cursor-pointer ${
                termMode === 'zh-TW'
                  ? 'bg-[#22261E] text-[#FFB800] font-semibold'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              繁
            </button>
          </div>

          <div className="flex items-center bg-[#171A15] border border-[#252922] text-xs whitespace-nowrap ml-1">
            <button
              type="button"
              onClick={() => onChangeMainView('tree')}
              className={`flex items-center gap-1.5 px-2.5 py-1 cursor-pointer ${
                mainView === 'tree'
                  ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              天赋树
            </button>
            <button
              type="button"
              onClick={() => onChangeMainView('equipment')}
              className={`flex items-center gap-1.5 px-2.5 py-1 border-l border-[#252922] cursor-pointer ${
                mainView === 'equipment'
                  ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              装备人偶台 ({equippedCount})
            </button>
          </div>
        </div>

        {buildState && (
          <div className="flex items-center gap-2 text-xs">
            <label className="text-[#8E9587] whitespace-nowrap">职业</label>
            <select
              value={buildState.className}
              disabled={loading}
              onChange={(e) =>
                onMutate({ className: e.target.value, ascendClassName: 'None' })
              }
              className="bg-[#171A15] border border-[#252922] text-[#E6E8E3] px-2 py-1 text-xs focus:outline-none focus:border-[#FFB800]"
            >
              {classes.map((c) => (
                <option key={c.name} value={c.name}>
                  {formatTerm(c.nameZhTw, termMode)} ({c.name})
                </option>
              ))}
            </select>

            <label className="text-[#8E9587] whitespace-nowrap ml-1">升华</label>
            <select
              value={buildState.ascendClassName || 'None'}
              disabled={loading}
              onChange={(e) => onMutate({ ascendClassName: e.target.value })}
              className="bg-[#171A15] border border-[#252922] text-[#E6E8E3] px-2 py-1 text-xs focus:outline-none focus:border-[#FFB800]"
            >
              <option value="None">{formatTerm('未升華', termMode)} (None)</option>
              {ascendancies.map((a) => (
                <option key={a.name} value={a.name}>
                  {formatTerm(a.nameZhTw, termMode)} ({a.name})
                </option>
              ))}
            </select>

            <label className="text-[#8E9587] whitespace-nowrap ml-1">等级</label>
            <input
              type="number"
              min={1}
              max={100}
              defaultValue={buildState.level}
              key={buildState.level}
              disabled={loading}
              onBlur={(e) => {
                const lv = Math.max(1, Math.min(100, Number(e.target.value) || 1));
                if (lv !== buildState.level) onMutate({ level: lv });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const lv = Math.max(
                    1,
                    Math.min(100, Number((e.target as HTMLInputElement).value) || 1)
                  );
                  if (lv !== buildState.level) onMutate({ level: lv });
                }
              }}
              className="w-14 bg-[#171A15] border border-[#252922] text-[#FFB800] px-2 py-1 text-xs text-center focus:outline-none focus:border-[#FFB800]"
            />
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {loading && (
          <span className="flex items-center gap-1.5 text-xs text-[#FFB800] mr-1">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            正在计算
          </span>
        )}

        <button
          type="button"
          onClick={onLoadBlank}
          disabled={loading}
          className="flex items-center gap-1.5 px-2.5 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] hover:border-[#363C31] disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          新建空白
        </button>

        <button
          type="button"
          onClick={onLoadSample}
          disabled={loading}
          className="px-2.5 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-50 cursor-pointer"
        >
          示范构筑
        </button>

        <button
          type="button"
          onClick={onOpenImport}
          disabled={loading}
          className="flex items-center gap-1.5 px-2.5 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-50 cursor-pointer"
        >
          <FolderInput className="w-3.5 h-3.5 text-[#FFB800]" />
          导入构筑
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            disabled={!buildState || loading}
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-[#FFB800] text-[#0B0C0A] border border-[#FFB800] hover:bg-[#ffc72c] disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出 BD
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {exportOpen && (
            <div
              onMouseLeave={() => setExportOpen(false)}
              className="absolute right-0 top-full mt-1 w-56 bg-[#111310] border border-[#363C31] z-50"
            >
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport('build');
                }}
                className="w-full px-3 py-2 text-left text-xs hover:bg-[#171A15] flex items-center gap-2 border-b border-[#252922] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#00E676]" />
                <div>
                  <div className="text-[#E6E8E3]">导出游戏原生 .build</div>
                  <div className="text-[10px] text-[#8E9587]">放入游戏 BuildPlanner 目录</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport('pob_code');
                }}
                className="w-full px-3 py-2 text-left text-xs hover:bg-[#171A15] flex items-center gap-2 border-b border-[#252922] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-[#FFB800]" />
                <div>
                  <div className="text-[#E6E8E3]">复制 PoB2 分享码</div>
                  <div className="text-[10px] text-[#8E9587]">直接粘贴给好友或 pob.cool</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport('xml');
                }}
                className="w-full px-3 py-2 text-left text-xs hover:bg-[#171A15] flex items-center gap-2 cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[#8E9587]" />
                <div>
                  <div className="text-[#E6E8E3]">导出标准 PoB2 .xml</div>
                  <div className="text-[10px] text-[#8E9587]">桌面版 PoB2 构筑文件</div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
