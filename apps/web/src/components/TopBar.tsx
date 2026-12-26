import { useState } from 'react';
import {
  ChevronDown,
  CloudDownload,
  Copy,
  Download,
  FileCode2,
  FolderInput,
  GitBranch,
  History,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Share2,
  Shield
} from 'lucide-react';
import type {
  BuildMutations,
  BuildState,
  TreeClassMeta
} from '@poe2-planner/shared';
import { formatTerm, type TermScriptMode } from '../utils/search';

interface TopBarProps {
  buildState: BuildState | null;
  classes: TreeClassMeta[];
  loading: boolean;
  termMode: TermScriptMode;
  mainView: 'tree' | 'equipment';
  equippedCount: number;
  historyCount: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  sharing?: boolean;
  onChangeMainView: (view: 'tree' | 'equipment') => void;
  onChangeTermMode: (mode: TermScriptMode) => void;
  onMutate: (mutations: BuildMutations) => void;
  onLoadSample: () => void;
  onLoadBlank: () => void;
  onOpenHistory: () => void;
  onOpenSync: () => void;
  onOpenImport: () => void;
  onShareBuild: () => void;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
  onToggleFocusMode: () => void;
  onExport: (format: 'build' | 'xml' | 'pob_code') => void;
}

export function TopBar({
  buildState,
  classes,
  loading,
  termMode,
  mainView,
  equippedCount,
  historyCount,
  leftCollapsed,
  rightCollapsed,
  sharing,
  onChangeMainView,
  onChangeTermMode,
  onMutate,
  onLoadSample,
  onLoadBlank,
  onOpenHistory,
  onOpenSync,
  onOpenImport,
  onShareBuild,
  onToggleLeftPanel,
  onToggleRightPanel,
  onToggleFocusMode,
  onExport
}: TopBarProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const currentClass = classes.find((c) => c.name === buildState?.className);
  const ascendancies = currentClass?.ascendancies ?? [];

  const renderExportMenu = () =>
    exportOpen ? (
      <div className="absolute right-0 top-full mt-1 w-56 bg-[#111310] border border-[#363C31] z-50 shadow-2xl">
        <button
          type="button"
          onClick={() => {
            setExportOpen(false);
            onShareBuild();
          }}
          className="w-full px-3 py-2 text-left text-xs hover:bg-[#171A15] flex items-center gap-2 border-b border-[#252922] cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5 text-[#38BDF8]" />
          <div>
            <div className="text-[#E6E8E3]">生成短链分享 (/s/...)</div>
            <div className="text-[10px] text-[#8E9587]">微信/QQ 直开只读预览</div>
          </div>
        </button>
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
    ) : null;

  return (
    <header className="bg-[#111310] border-b border-[#252922] shrink-0 select-none relative">
      {(exportOpen || moreOpen) && (
        <div
          onClick={() => {
            setExportOpen(false);
            setMoreOpen(false);
          }}
          className="fixed inset-0 z-40"
        />
      )}

      {/* 手机端紧凑双行顶栏 (< lg) */}
      <div className="flex lg:hidden flex-col">
        <div className="h-11 px-2.5 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="inline-block w-2 h-2 bg-[#FFB800] shrink-0" />
            <span className="text-xs font-semibold tracking-wider text-[#E6E8E3] whitespace-nowrap">
              POE2
            </span>
            <div className="flex items-center bg-[#171A15] border border-[#252922] text-[10px] whitespace-nowrap">
              <button
                type="button"
                onClick={() => onChangeTermMode('zh-CN')}
                className={`px-1.5 py-0.5 cursor-pointer ${
                  termMode === 'zh-CN'
                    ? 'bg-[#22261E] text-[#FFB800] font-semibold'
                    : 'text-[#8E9587]'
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
                    : 'text-[#8E9587]'
                }`}
              >
                繁
              </button>
            </div>
            {loading && <RefreshCw className="w-3.5 h-3.5 text-[#FFB800] animate-spin shrink-0" />}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenHistory}
              disabled={loading}
              className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#171A15] border border-[#252922] text-[#E6E8E3] disabled:opacity-50 cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#FFB800]" />
              <span>历史</span>
              {historyCount > 0 && (
                <span className="px-1 text-[9px] bg-[#221E12] text-[#FFB800]">
                  {historyCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenImport}
              disabled={loading}
              className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#171A15] border border-[#252922] text-[#E6E8E3] disabled:opacity-50 cursor-pointer"
            >
              <FolderInput className="w-3.5 h-3.5 text-[#FFB800]" />
              <span>导入</span>
            </button>

            <div className="relative z-50">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setExportOpen((v) => !v);
                }}
                disabled={!buildState || loading}
                className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#FFB800] text-[#0B0C0A] border border-[#FFB800] disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>导出</span>
              </button>
              {renderExportMenu()}
            </div>

            <div className="relative z-50">
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  setMoreOpen((v) => !v);
                }}
                aria-label="更多操作"
                className="p-1.5 bg-[#171A15] border border-[#252922] text-[#E6E8E3] cursor-pointer"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
              {moreOpen && (
                <div className="absolute right-0 top-full mt-1 w-44 bg-[#111310] border border-[#363C31] z-50 shadow-2xl text-xs">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenSync();
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[#171A15] border-b border-[#252922] text-[#00E676] cursor-pointer flex items-center gap-2"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    从 pob.cool 同步角色
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setMoreOpen(false);
                      onLoadSample();
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[#171A15] border-b border-[#252922] text-[#E6E8E3] cursor-pointer"
                  >
                    加载示范构筑
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setMoreOpen(false);
                      onLoadBlank();
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[#171A15] border-b border-[#252922] text-[#8E9587] cursor-pointer flex items-center gap-2"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    新建空白构筑
                  </button>
                  <button
                    type="button"
                    disabled={!buildState || loading || sharing}
                    onClick={() => {
                      setMoreOpen(false);
                      onShareBuild();
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[#171A15] text-[#38BDF8] disabled:opacity-50 cursor-pointer flex items-center gap-2"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span className="truncate">{sharing ? '生成短链中...' : '分享短链给好友'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {buildState && (
          <div className="px-2.5 py-1.5 border-t border-[#1D211A] bg-[#0E100D] flex items-center gap-1.5 text-[11px]">
            <select
              value={buildState.className}
              disabled={loading}
              aria-label="职业"
              onChange={(e) =>
                onMutate({ className: e.target.value, ascendClassName: 'None' })
              }
              className="flex-1 min-w-0 bg-[#171A15] border border-[#252922] text-[#E6E8E3] px-1.5 py-1 text-[11px] focus:outline-none focus:border-[#FFB800]"
            >
              {classes.map((c) => (
                <option key={c.name} value={c.name}>
                  {formatTerm(c.nameZhTw, termMode)}
                </option>
              ))}
            </select>

            <select
              value={buildState.ascendClassName || 'None'}
              disabled={loading}
              aria-label="升华"
              onChange={(e) => onMutate({ ascendClassName: e.target.value })}
              className="flex-1 min-w-0 bg-[#171A15] border border-[#252922] text-[#E6E8E3] px-1.5 py-1 text-[11px] focus:outline-none focus:border-[#FFB800]"
            >
              <option value="None">{formatTerm('未升華', termMode)}</option>
              {ascendancies.map((a) => (
                <option key={a.name} value={a.name}>
                  {formatTerm(a.nameZhTw, termMode)}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[#8E9587]">Lv</span>
              <input
                type="number"
                min={1}
                max={100}
                defaultValue={buildState.level}
                key={`m-lv-${buildState.level}`}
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
                className="w-12 bg-[#171A15] border border-[#252922] text-[#FFB800] px-1 py-1 text-[11px] text-center focus:outline-none focus:border-[#FFB800]"
              />
            </div>
          </div>
        )}
      </div>

      {/* 桌面端单行工作台顶栏 (>= lg) */}
      <div className="hidden lg:flex h-12 px-3 items-center justify-between gap-3">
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

      <div className="flex items-center gap-1.5 shrink-0">
        {loading && (
          <span className="flex items-center gap-1 text-xs text-[#FFB800] mr-0.5 whitespace-nowrap">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            计算中
          </span>
        )}

        <div className="flex items-center bg-[#171A15] border border-[#252922]">
          <button
            type="button"
            onClick={onToggleLeftPanel}
            title={leftCollapsed ? '展开左侧栏 ([)' : '收起左侧栏 ([)'}
            aria-label={leftCollapsed ? '展开左侧栏' : '收起左侧栏'}
            className={`p-1.5 cursor-pointer ${
              !leftCollapsed ? 'text-[#FFB800]' : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleFocusMode}
            title={leftCollapsed && rightCollapsed ? '恢复双侧栏 (\\)' : '专注大核心区 (\\)'}
            aria-label={leftCollapsed && rightCollapsed ? '恢复双侧栏' : '专注大核心区'}
            className={`p-1.5 border-l border-[#252922] cursor-pointer ${
              leftCollapsed && rightCollapsed
                ? 'bg-[#221E12] text-[#FFB800]'
                : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            {leftCollapsed && rightCollapsed ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onToggleRightPanel}
            title={rightCollapsed ? '展开右侧栏 (])' : '收起右侧栏 (])'}
            aria-label={rightCollapsed ? '展开右侧栏' : '收起右侧栏'}
            className={`p-1.5 border-l border-[#252922] cursor-pointer ${
              !rightCollapsed ? 'text-[#FFB800]' : 'text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={onLoadBlank}
          disabled={loading}
          title="新建空白构筑"
          className="flex items-center gap-1 px-2 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] hover:border-[#363C31] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          空白
        </button>

        <button
          type="button"
          onClick={onLoadSample}
          disabled={loading}
          title="加载示范构筑"
          className="px-2 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          示范
        </button>

        <button
          type="button"
          onClick={onOpenHistory}
          disabled={loading}
          title="浏览历史 BD 并一键切换"
          className="flex items-center gap-1 px-2 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <History className="w-3.5 h-3.5 text-[#FFB800]" />
          历史
          {historyCount > 0 && (
            <span className="px-1 text-[10px] bg-[#221E12] text-[#FFB800]">
              {historyCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSync}
          disabled={loading}
          title="免装 PoB2，通过 pob.cool 或剪贴板一键同步角色（支持任意界面 Ctrl+V）"
          className="flex items-center gap-1 px-2 py-1 text-xs bg-[#0F1B14] border border-[#1E442A] text-[#00E676] hover:border-[#00E676] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <CloudDownload className="w-3.5 h-3.5" />
          同步角色
        </button>

        <button
          type="button"
          onClick={onOpenImport}
          disabled={loading}
          title="导入 .build / XML / 分享码"
          className="flex items-center gap-1 px-2 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#E6E8E3] hover:border-[#FFB800] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <FolderInput className="w-3.5 h-3.5 text-[#FFB800]" />
          导入
        </button>

        <button
          type="button"
          onClick={onShareBuild}
          disabled={!buildState || loading || sharing}
          title="生成 8 位只读短链并复制给好友"
          className="flex items-center gap-1 px-2 py-1 text-xs bg-[#171A15] border border-[#252922] text-[#E6E8E3] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <Share2 className="w-3.5 h-3.5 text-[#38BDF8]" />
          {sharing ? '生成中...' : '分享短链'}
        </button>

        <div className="relative z-50">
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setExportOpen((v) => !v);
            }}
            disabled={!buildState || loading}
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-[#FFB800] text-[#0B0C0A] border border-[#FFB800] hover:bg-[#ffc72c] disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出 BD
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {renderExportMenu()}
        </div>
      </div>
      </div>
    </header>
  );
}
