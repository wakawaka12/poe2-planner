import { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  History,
  Pencil,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react';
import type { BuildHistorySource, BuildHistorySummary } from '@poe2-planner/shared';
import {
  expandCnQueryToTerms,
  formatTerm,
  matchesExpandedTerms,
  type TermScriptMode
} from '../utils/search';

interface BuildHistoryDrawerProps {
  items: BuildHistorySummary[];
  activeId: string | null;
  canSaveCurrent: boolean;
  defaultSnapshotTitle: string;
  loading: boolean;
  termMode: TermScriptMode;
  onClose: () => void;
  onSwitch: (id: string, autoClose: boolean) => Promise<void> | void;
  onSaveSnapshot: (title: string) => Promise<void> | void;
  onRename: (id: string, title: string) => Promise<void> | void;
  onTogglePin: (id: string, nextPinned: boolean) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
}

const SOURCE_LABELS: Record<string, string> = {
  build: '.build',
  xml: 'XML',
  pob_code: '分享码',
  url: '外链',
  share: '短链',
  poe_account: '旧导入',
  sample: '示范',
  blank: '空白',
  snapshot: '快照'
};

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return new Date(ts).toLocaleDateString();
}

export function BuildHistoryDrawer({
  items,
  activeId,
  canSaveCurrent,
  defaultSnapshotTitle,
  loading,
  termMode,
  onClose,
  onSwitch,
  onSaveSnapshot,
  onRename,
  onTogglePin,
  onDelete
}: BuildHistoryDrawerProps) {
  const [query, setQuery] = useState('');
  const [autoClose, setAutoClose] = useState(false);
  const [savingSnap, setSavingSnap] = useState(false);
  const [snapInputOpen, setSnapInputOpen] = useState(false);
  const [snapTitle, setSnapTitle] = useState(defaultSnapshotTitle);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    const terms = expandCnQueryToTerms(query);
    if (terms.length === 0) return items;
    return items.filter((item) => {
      const hay = [
        item.title,
        item.className,
        item.classNameZhTw ?? '',
        item.ascendClassName,
        item.ascendClassNameZhTw ?? '',
        item.mainSkillName ?? '',
        item.mainSkillNameZhTw ?? '',
        SOURCE_LABELS[item.sourceFormat] ?? ''
      ].join(' ');
      return matchesExpandedTerms(hay, terms);
    });
  }, [items, query]);

  const handleConfirmSnapshot = async () => {
    const title = snapTitle.trim() || defaultSnapshotTitle || '构筑快照';
    setSavingSnap(true);
    try {
      await onSaveSnapshot(title);
      setSnapInputOpen(false);
    } finally {
      setSavingSnap(false);
    }
  };

  const handleConfirmRename = async (id: string) => {
    const trimmed = editingTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await onRename(id, trimmed);
  };

  const handleSwitchCard = async (id: string) => {
    if (loading || switchingId) return;
    setSwitchingId(id);
    try {
      await onSwitch(id, autoClose);
    } finally {
      setSwitchingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-[390px] max-w-[92vw] h-full bg-[#111310] border-l border-[#363C31] flex flex-col shadow-2xl">
        <div className="px-4 py-3 border-b border-[#252922] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#FFB800]" />
            <span className="text-sm font-semibold text-[#E6E8E3]">
              历史构筑记录 ({items.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-[#252922] space-y-2 shrink-0 bg-[#0E100D]">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#8E9587] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜名称 / 职业 / 升华 / 主力技能..."
                className="w-full bg-[#171A15] border border-[#252922] pl-8 pr-2.5 py-1.5 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
              />
            </div>
            <button
              type="button"
              disabled={!canSaveCurrent || loading || savingSnap}
              onClick={() => {
                setSnapTitle(defaultSnapshotTitle);
                setSnapInputOpen((v) => !v);
              }}
              className="px-2.5 py-1.5 text-xs bg-[#221E12] border border-[#FFB800] text-[#FFB800] hover:bg-[#2F2815] disabled:opacity-40 cursor-pointer flex items-center gap-1 shrink-0"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              存快照
            </button>
          </div>

          {snapInputOpen && (
            <div className="flex items-center gap-1.5 bg-[#171A15] border border-[#363C31] p-1.5">
              <input
                type="text"
                value={snapTitle}
                onChange={(e) => setSnapTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleConfirmSnapshot();
                  if (e.key === 'Escape') setSnapInputOpen(false);
                }}
                placeholder="输入快照名称"
                className="flex-1 bg-[#0B0C0A] border border-[#252922] px-2 py-1 text-xs text-[#E6E8E3] focus:outline-none focus:border-[#FFB800]"
                autoFocus
              />
              <button
                type="button"
                disabled={savingSnap}
                onClick={() => void handleConfirmSnapshot()}
                className="px-2.5 py-1 text-xs bg-[#FFB800] text-[#0B0C0A] font-semibold cursor-pointer"
              >
                确认
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {filteredItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8E9587]">
              {items.length === 0
                ? '暂无历史构筑记录，导入、同步或点击「存快照」即可保存。'
                : '没有匹配筛选条件的历史构筑。'}
            </div>
          ) : (
            filteredItems.map((item) => {
              const isActive = item.id === activeId;
              const isBusy = switchingId === item.id;
              const clsDisplay = formatTerm(item.classNameZhTw || item.className, termMode);
              const ascDisplay =
                item.ascendClassName && item.ascendClassName !== 'None'
                  ? formatTerm(item.ascendClassNameZhTw || item.ascendClassName, termMode)
                  : '';
              const skillDisplay = item.mainSkillNameZhTw || item.mainSkillName
                ? formatTerm(item.mainSkillNameZhTw || item.mainSkillName || '', termMode)
                : '';

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (editingId === item.id) return;
                    void handleSwitchCard(item.id);
                  }}
                  className={`border p-2.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#1A1C15] border-[#FFB800] border-l-4'
                      : 'bg-[#171A15] border-[#252922] hover:border-[#363C31]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {editingId === item.id ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleConfirmRename(item.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            onBlur={() => void handleConfirmRename(item.id)}
                            className="w-full bg-[#0B0C0A] border border-[#FFB800] px-1.5 py-0.5 text-xs text-[#E6E8E3] focus:outline-none"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => void handleConfirmRename(item.id)}
                            className="p-1 text-[#00E676] hover:opacity-80 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isActive && (
                            <span className="px-1.5 py-0.5 text-[10px] bg-[#122016] text-[#00E676] border border-[#00E676]/50 shrink-0">
                              当前
                            </span>
                          )}
                          <span className="text-xs font-semibold text-[#E6E8E3] truncate">
                            {item.title}
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#8E9587] mt-1">
                        <span>
                          {clsDisplay}
                          {ascDisplay ? ` / ${ascDisplay}` : ''} · Lv {item.level}
                        </span>
                        {skillDisplay && (
                          <span className="text-[#FFB800]">· {skillDisplay}</span>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        title={item.pinned ? '取消置顶' : '置顶收藏'}
                        onClick={() => void onTogglePin(item.id, !item.pinned)}
                        className={`p-1 hover:text-[#FFB800] cursor-pointer ${
                          item.pinned ? 'text-[#FFB800]' : 'text-[#6A7165]'
                        }`}
                      >
                        <Star
                          className="w-3.5 h-3.5"
                          fill={item.pinned ? 'currentColor' : 'none'}
                        />
                      </button>
                      <button
                        type="button"
                        title="重命名"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingTitle(item.title);
                        }}
                        className="p-1 text-[#6A7165] hover:text-[#E6E8E3] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="删除历史记录"
                        onClick={() => void onDelete(item.id)}
                        className="p-1 text-[#6A7165] hover:text-[#FF3B30] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 text-[#B4BAA9]">
                      <span className="text-[#FFB800]">
                        DPS {formatCompact(item.totalDps)}
                      </span>
                      <span className="text-[#00E676]">
                        EHP {formatCompact(item.effectiveHitPool)}
                      </span>
                      <span>天赋 {item.nodeCount}</span>
                      <span>技能 {item.skillCount}</span>
                      <span>装备 {item.itemCount}</span>
                    </div>
                    <span className="px-2 py-0.5 bg-[#0B0C0A] border border-[#252922] text-[10px] text-[#8E9587] shrink-0">
                      {isBusy ? '切换中...' : SOURCE_LABELS[item.sourceFormat] || '历史'} ·{' '}
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[#252922] bg-[#0E100D] space-y-1 text-[11px] text-[#8E9587] shrink-0">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoClose}
                onChange={(e) => setAutoClose(e.target.checked)}
                className="accent-[#FFB800]"
              />
              切换后自动收起抽屉
            </label>
            <span>点击卡片即可一键切换</span>
          </div>
          <div className="text-[10px] text-[#5A6055]">
            按当前设备/浏览器独立隔离存储，跨设备请使用导入导出迁移。
          </div>
        </div>
      </aside>
    </div>
  );
}
