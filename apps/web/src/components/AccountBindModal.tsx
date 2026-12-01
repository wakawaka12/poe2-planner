import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  KeyRound,
  Link2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  X
} from 'lucide-react';
import type {
  CalcResult,
  PoeAccountStatus,
  PoeCharacterSummary
} from '@poe2-planner/shared';
import {
  fetchPoeAccountStatus,
  fetchPoeCharactersApi,
  importPoeCharacterApi,
  importPoeCharacterJsonApi,
  startPoeOAuthLoginUrl,
  unbindPoeAccountApi
} from '../api';
import { formatTerm, type TermScriptMode } from '../utils/search';

interface AccountBindModalProps {
  status: PoeAccountStatus | null;
  termMode: TermScriptMode;
  onClose: () => void;
  onStatusChange: (status: PoeAccountStatus) => void;
  onImportedBuild: (result: CalcResult) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function AccountBindModal({
  status,
  termMode,
  onClose,
  onStatusChange,
  onImportedBuild,
  onNotify
}: AccountBindModalProps) {
  const [activeTab, setActiveTab] = useState<'oauth' | 'offline'>('oauth');
  const [busy, setBusy] = useState(false);
  const [syncingChar, setSyncingChar] = useState<string | null>(null);
  const [characters, setCharacters] = useState<PoeCharacterSummary[]>([]);
  const [charsLoaded, setCharsLoaded] = useState(false);
  const [selectedLeague, setSelectedLeague] = useState<string>('__all__');
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [offlineJson, setOfflineJson] = useState('');
  const [offlineFileName, setOfflineFileName] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const offlineFileRef = useRef<HTMLInputElement | null>(null);

  const loadCharacters = async () => {
    setBusy(true);
    setErrorText(null);
    try {
      const list = await fetchPoeCharactersApi();
      setCharacters(list);
      setCharsLoaded(true);
    } catch (err) {
      setErrorText((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (status?.connected && !charsLoaded) {
      void loadCharacters();
    }
  }, [status?.connected, charsLoaded]);

  const leagues = useMemo(() => {
    const set = new Set<string>();
    for (const c of characters) {
      if (c.league) set.add(c.league);
    }
    return [...set];
  }, [characters]);

  const visibleCharacters = useMemo(() => {
    if (selectedLeague === '__all__') return characters;
    return characters.filter((c) => c.league === selectedLeague);
  }, [characters, selectedLeague]);

  const handleReloadEnv = async () => {
    setBusy(true);
    setErrorText(null);
    try {
      const next = await fetchPoeAccountStatus(true);
      onStatusChange(next);
      onNotify(
        next.configured ? 'ok' : 'err',
        next.configured
          ? '已检测到 .env 中的 GGG OAuth 凭证，现在可以发起官方授权绑定'
          : '仍未检测到 POE_OAUTH_CLIENT_ID，请确认已保存根目录 .env 文件'
      );
    } catch (err) {
      setErrorText((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUnbind = async () => {
    setBusy(true);
    setErrorText(null);
    try {
      const next = await unbindPoeAccountApi();
      onStatusChange(next);
      setCharacters([]);
      setCharsLoaded(false);
      onNotify('ok', '已解除 PoE2 官方账号绑定并清除本地加密凭证');
    } catch (err) {
      setErrorText((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncCharacter = async (name: string) => {
    setSyncingChar(name);
    setErrorText(null);
    try {
      const result = await importPoeCharacterApi(name);
      onImportedBuild(result);
      const refreshedStatus = await fetchPoeAccountStatus(false);
      onStatusChange(refreshedStatus);
      onClose();
    } catch (err) {
      setErrorText((err as Error).message);
    } finally {
      setSyncingChar(null);
    }
  };

  const handleCopyEmailTemplate = async () => {
    if (!status?.oauthApplicationEmail) return;
    try {
      await navigator.clipboard.writeText(status.oauthApplicationEmail);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2500);
      onNotify('ok', '已复制 GGG OAuth 申请邮件模板（发送至 oauth@grindinggear.com）');
    } catch {
      onNotify('err', '浏览器未授予剪贴板权限，请手动全选下方邮件模板复制');
    }
  };

  const handleOfflineFile = async (file: File) => {
    try {
      const text = await file.text();
      if (!text.trim()) {
        setErrorText(`文件「${file.name}」内容为空`);
        return;
      }
      setOfflineJson(text);
      setOfflineFileName(file.name);
      setErrorText(null);
    } catch (err) {
      setErrorText(`读取文件失败：${(err as Error).message}`);
    }
  };

  const handleImportOfflineJson = async () => {
    const trimmed = offlineJson.trim();
    if (!trimmed) return;
    setBusy(true);
    setErrorText(null);
    try {
      const result = await importPoeCharacterJsonApi(trimmed);
      onImportedBuild(result);
      onClose();
    } catch (err) {
      setErrorText((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const statusBadge = !status?.configured ? (
    <span className="px-2 py-0.5 text-[11px] bg-[#241E10] border border-[#FFB800]/60 text-[#FFB800]">
      未配置 OAuth 凭证
    </span>
  ) : status.connected ? (
    <span className="px-2 py-0.5 text-[11px] bg-[#122016] border border-[#00E676]/60 text-[#00E676]">
      已绑定：{status.profile?.name}
    </span>
  ) : status.needsReauth ? (
    <span className="px-2 py-0.5 text-[11px] bg-[#241212] border border-[#FF3B30]/60 text-[#FF3B30]">
      授权已失效，需重新绑定
    </span>
  ) : (
    <span className="px-2 py-0.5 text-[11px] bg-[#171A15] border border-[#363C31] text-[#E6E8E3]">
      已就绪 · 待授权绑定
    </span>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-2xl bg-[#111310] border border-[#363C31] flex flex-col max-h-[92dvh]">
        <div className="flex items-center justify-between gap-2 flex-wrap px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[#252922]">
          <div className="flex items-center gap-2.5">
            <Link2 className="w-4 h-4 text-[#FFB800]" />
            <span className="text-sm font-semibold text-[#E6E8E3]">
              PoE2 官方账号绑定与角色同步
            </span>
            {statusBadge}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex border-b border-[#252922] bg-[#0E100D] px-4 text-xs">
          <button
            type="button"
            onClick={() => {
              setActiveTab('oauth');
              setErrorText(null);
            }}
            className={`px-3 py-2 border-b-2 cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'oauth'
                ? 'border-[#FFB800] text-[#FFB800] font-semibold'
                : 'border-transparent text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            GGG 官方 OAuth2 绑定
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('offline');
              setErrorText(null);
            }}
            className={`px-3 py-2 border-b-2 cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'offline'
                ? 'border-[#FFB800] text-[#FFB800] font-semibold'
                : 'border-transparent text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            角色 JSON 离线导入（poe_api_response.json）
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          {errorText && (
            <div className="bg-[#241212] border border-[#FF3B30] px-3 py-2 text-[#FF6B63]">
              {errorText}
            </div>
          )}

          {activeTab === 'oauth' ? (
            !status?.configured ? (
              <div className="space-y-3">
                <div className="bg-[#171A15] border border-[#252922] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-[#FFB800] flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      接入前置说明：向 GGG 申请官方 OAuth 凭证
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReloadEnv()}
                      className="px-2.5 py-1 bg-[#221E12] border border-[#FFB800] text-[#FFB800] hover:bg-[#2F2815] cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />
                      重新检测 .env 配置
                    </button>
                  </div>
                  <p className="text-[#B4BAA9] leading-relaxed">
                    Path of Exile 2 官方角色 API 强制要求 OAuth 2.1 授权（已废弃旧版 `POESESSID` 方式）。本工具已完整内置 PKCE 授权、AES-256-GCM 凭证加密存储、Token 自动续签与 PoB2 角色同步管线，只需填入审核通过后的 `client_id` 即可立即启用：
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-[#D0D5C8]">
                    <li>
                      发送申请邮件至{' '}
                      <span className="text-[#FFB800] font-mono">oauth@grindinggear.com</span>
                      （可使用下方一键复制的标准模板）。
                    </li>
                    <li>
                      将根目录{' '}
                      <span className="text-[#00E676] font-mono">.env.example</span> 复制为{' '}
                      <span className="text-[#00E676] font-mono">.env</span>，填入{' '}
                      <span className="font-mono text-[#E6E8E3]">POE_OAUTH_CLIENT_ID</span>
                      （及可选的 <span className="font-mono text-[#E6E8E3]">POE_OAUTH_CLIENT_SECRET</span>）。
                    </li>
                    <li>
                      确保申请的回调地址与当前配置一致：
                      <span className="ml-1 font-mono text-[#00E676] select-all">
                        {status?.redirectUri || 'http://127.0.0.1:5173/api/auth/poe/callback'}
                      </span>
                    </li>
                  </ol>
                </div>

                <div className="bg-[#0B0C0A] border border-[#252922] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8E9587]">GGG OAuth 申请邮件模板（英文）</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyEmailTemplate()}
                      className="px-2.5 py-1 bg-[#171A15] border border-[#363C31] text-[#E6E8E3] hover:border-[#FFB800] cursor-pointer flex items-center gap-1.5"
                    >
                      {copiedEmail ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#00E676]" />
                          已复制模板
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#FFB800]" />
                          复制申请邮件模板
                        </>
                      )}
                    </button>
                  </div>
                  <textarea
                    readOnly
                    rows={11}
                    value={status?.oauthApplicationEmail || ''}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full bg-[#111310] border border-[#252922] p-2.5 font-mono text-[11px] text-[#D0D5C8] leading-relaxed focus:outline-none"
                  />
                </div>
              </div>
            ) : !status.connected ? (
              <div className="bg-[#171A15] border border-[#252922] p-4 space-y-3">
                <div className="text-sm font-semibold text-[#E6E8E3]">
                  授权绑定 Path of Exile 2 官方账号
                </div>
                <p className="text-[#B4BAA9] leading-relaxed">
                  已检测到 OAuth Client（<span className="font-mono text-[#00E676]">{status.clientIdPreview}</span>）。点击下方按钮将跳转至 GGG 官网授权页（PKCE S256 校验），仅申请以下只读权限：
                </p>
                <div className="flex flex-wrap gap-2">
                  {status.scopes.map((sc) => (
                    <span
                      key={sc}
                      className="px-2 py-0.5 bg-[#0B0C0A] border border-[#363C31] font-mono text-[11px] text-[#FFB800]"
                    >
                      {sc}
                    </span>
                  ))}
                </div>
                <div className="text-[11px] text-[#8E9587]">
                  回调地址：<span className="font-mono text-[#D0D5C8]">{status.redirectUri}</span>
                </div>
                <div className="pt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      window.location.href = startPoeOAuthLoginUrl();
                    }}
                    className="px-4 py-2 bg-[#FFB800] text-[#0B0C0A] font-semibold hover:bg-[#ffc72c] cursor-pointer flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    前往 Path of Exile 官方授权绑定
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReloadEnv()}
                    className="px-3 py-2 bg-[#111310] border border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
                  >
                    刷新状态
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="bg-[#122016]/60 border border-[#00E676]/40 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[#00E676] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4" />
                      已绑定账号：{status.profile?.name}
                    </div>
                    <div className="text-[11px] text-[#8E9587]">
                      绑定时间：{status.boundAt ? new Date(status.boundAt).toLocaleString() : '-'}
                      {status.lastSyncAt && (
                        <span className="ml-3">
                          最近同步：{new Date(status.lastSyncAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void loadCharacters()}
                      className="px-2.5 py-1 bg-[#171A15] border border-[#363C31] text-[#E6E8E3] hover:border-[#FFB800] cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      刷新角色列表
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUnbind()}
                      className="px-2.5 py-1 bg-[#241212] border border-[#FF3B30]/50 text-[#FF6B63] hover:border-[#FF3B30] cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      解除绑定
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#8E9587]">
                    PoE2 角色列表（共 {visibleCharacters.length} 个）
                  </span>
                  <select
                    value={selectedLeague}
                    onChange={(e) => setSelectedLeague(e.target.value)}
                    className="bg-[#171A15] border border-[#252922] text-[#E6E8E3] px-2 py-1 text-xs focus:outline-none focus:border-[#FFB800]"
                  >
                    <option value="__all__">全部赛季</option>
                    {leagues.map((lg) => (
                      <option key={lg} value={lg}>
                        {lg}
                      </option>
                    ))}
                  </select>
                </div>

                {busy && !charsLoaded ? (
                  <div className="py-8 text-center text-[#8E9587]">正在从 GGG API 拉取角色列表...</div>
                ) : visibleCharacters.length === 0 ? (
                  <div className="py-8 text-center text-[#8E9587] bg-[#171A15] border border-[#252922]">
                    当前账户暂无可导入的 PoE2 角色（请确认官网隐私设置未隐藏角色列表）。
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                    {visibleCharacters.map((ch) => (
                      <div
                        key={ch.id || `${ch.realm}-${ch.name}`}
                        className="flex items-center justify-between bg-[#171A15] border border-[#252922] hover:border-[#363C31] px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#E6E8E3] truncate">
                              {ch.name}
                            </span>
                            <span className="px-1.5 py-0.5 text-[10px] bg-[#221E12] text-[#FFB800]">
                              Lv {ch.level}
                            </span>
                            {ch.current && (
                              <span className="px-1.5 py-0.5 text-[10px] bg-[#122016] text-[#00E676]">
                                当前角色
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#8E9587] mt-0.5">
                            {formatTerm(ch.classNameZhTw || ch.className, termMode)} ({ch.className}) ·{' '}
                            {ch.league}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={syncingChar !== null}
                          onClick={() => void handleSyncCharacter(ch.name)}
                          className="px-3 py-1.5 bg-[#FFB800] text-[#0B0C0A] font-semibold hover:bg-[#ffc72c] disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shrink-0"
                        >
                          <Download
                            className={`w-3.5 h-3.5 ${syncingChar === ch.name ? 'animate-bounce' : ''}`}
                          />
                          {syncingChar === ch.name ? '同步中...' : '一键同步'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-3">
              <p className="text-[#B4BAA9] leading-relaxed">
                在等待 GGG 审核通过 <span className="font-mono text-[#FFB800]">client_id</span> 期间，或当你在桌面端 PoB2 导入角色后保留了 API 响应文件（<span className="font-mono text-[#00E676]">poe_api_response.json</span> / 官方 <span className="font-mono text-[#D0D5C8]">/character/poe2/:name</span> JSON），可直接在此导入并通过同一套 PoB2 原生引擎还原装备、天赋、双武器集、宝石与属性。
              </p>
              <div className="flex items-center justify-between gap-2 bg-[#171A15] border border-dashed border-[#363C31] px-3 py-2">
                <input
                  ref={offlineFileRef}
                  type="file"
                  accept=".json,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleOfflineFile(file);
                    e.currentTarget.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => offlineFileRef.current?.click()}
                  className="px-2.5 py-1 bg-[#221E12] border border-[#FFB800] text-[#FFB800] hover:bg-[#2F2815] cursor-pointer flex items-center gap-1.5 shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  选择角色 JSON 文件
                </button>
                <span className="text-[11px] text-[#8E9587] truncate">
                  {offlineFileName ? (
                    <span className="text-[#00E676]">已载入：{offlineFileName}</span>
                  ) : (
                    '支持 GGG /character/poe2/:name 或 poe_api_response.json 格式'
                  )}
                </span>
              </div>
              <textarea
                rows={9}
                value={offlineJson}
                onChange={(e) => {
                  setOfflineJson(e.target.value);
                  if (offlineFileName) setOfflineFileName('');
                }}
                placeholder='{"character":{"name":"MyChar","class":"Stormweaver","level":90,"passives":{"hashes":[...]},"equipment":[...],"skills":[...]}}'
                className="w-full bg-[#0B0C0A] border border-[#252922] p-2.5 font-mono text-[11px] text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 bg-[#171A15] border border-[#252922] text-[#8E9587] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busy || !offlineJson.trim()}
                  onClick={() => void handleImportOfflineJson()}
                  className="px-4 py-1.5 bg-[#FFB800] text-[#0B0C0A] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {busy ? '正在解析并计算...' : '解析并同步角色'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
