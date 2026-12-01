import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes
} from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  PoeAccountProfile,
  PoeAccountStatus,
  PoeCharacterSummary
} from '@poe2-planner/shared';

const POE_OAUTH_AUTHORIZE_URL = 'https://www.pathofexile.com/oauth/authorize';
const POE_OAUTH_TOKEN_URL = 'https://www.pathofexile.com/oauth/token';
const POE_API_BASE_URL = 'https://api.pathofexile.com';
const DEFAULT_REDIRECT_URI = 'http://127.0.0.1:5173/api/auth/poe/callback';
const DEFAULT_SCOPES = ['account:profile', 'account:leagues', 'account:characters'];
const STATE_TTL_MS = 10 * 60 * 1000;
const VALID_SCOPE_RE = /^[a-f0-9]{24,64}$/;

function assertValidScopeId(scopeId: string): string {
  const clean = (scopeId || '').trim().toLowerCase();
  if (!VALID_SCOPE_RE.test(clean)) {
    throw new Error('无效的用户作用域标识');
  }
  return clean;
}

interface StoredAuthRecord {
  accessToken: string;
  refreshToken?: string;
  expiresAtMs?: number;
  scopes: string[];
  profile: PoeAccountProfile;
  boundAt: string;
  lastSyncAt?: string;
  needsReauth?: boolean;
}

interface EncryptedEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
}

interface PendingOAuthState {
  scopeId: string;
  codeVerifier: string;
  redirectUri: string;
  scopes: string[];
  createdAt: number;
}

export interface PoeOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
  userAgent: string;
  frontendOrigin: string;
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function parseDotEnv(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

export function buildOAuthApplicationEmail(redirectUri: string, scopes: string[]): string {
  return `To: oauth@grindinggear.com
Subject: PoE2 Build Planner OAuth Application Request (poe2-planner)

Hello Grinding Gear Games OAuth Team,

I am building a private / small-group Path of Exile 2 build planning web tool ("poe2-planner") powered by PathOfBuilding-PoE2 Headless for personal & friends' character calculation and planning.

Could you please register an OAuth client for my application?

- Account Name: <YOUR_POE_ACCOUNT_NAME#XXXX>
- Application Name: poe2-planner
- Client Type: Confidential Client (Backend BFF stores secret) / PKCE enabled
- Redirect URI: ${redirectUri}
- Requested Scopes: ${scopes.join(' ')}
- Usage Description: Read-only import of the authenticated user's own PoE2 characters, passive tree, skills, and equipment into the build planner (respecting official API rate limits). Not a public commercial service or scraper.

Thank you very much!`;
}

/**
 * GGG PoE2 官方 OAuth 2.1 授权绑定、AES-256-GCM 本地加密凭证管理与角色拉取服务
 */
export class PoeAccountService {
  private readonly repoRoot: string;
  private readonly authDir: string;
  private readonly usersDir: string;
  private readonly keyPath: string;
  private readonly loadedDotEnvKeys = new Set<string>();
  private readonly pendingStates = new Map<string, PendingOAuthState>();
  private readonly storeCacheByScope = new Map<string, StoredAuthRecord | null>();

  constructor(repoRoot: string, opts?: { authDir?: string }) {
    this.repoRoot = repoRoot;
    this.authDir = opts?.authDir ?? join(repoRoot, 'data', 'auth');
    this.usersDir = join(this.authDir, 'users');
    this.keyPath = join(this.authDir, '.key');
  }

  private getStorePath(scopeId: string): string {
    return join(this.usersDir, `${assertValidScopeId(scopeId)}.json`);
  }

  /**
   * 从项目根目录 `.env` 同步读取配置（不覆盖进程已有的外部环境变量，但允许更新上次由 `.env` 注入的键）
   */
  async reloadEnvConfig(): Promise<PoeOAuthConfig> {
    const envPath = join(this.repoRoot, '.env');
    try {
      const raw = await readFile(envPath, 'utf8');
      const parsed = parseDotEnv(raw);
      for (const prevKey of this.loadedDotEnvKeys) {
        if (!(prevKey in parsed)) {
          delete process.env[prevKey];
          this.loadedDotEnvKeys.delete(prevKey);
        }
      }
      for (const [key, val] of Object.entries(parsed)) {
        if (process.env[key] === undefined || this.loadedDotEnvKeys.has(key)) {
          process.env[key] = val;
          this.loadedDotEnvKeys.add(key);
        }
      }
    } catch {
      // .env 不存在时仅清空此前从 .env 加载的键
      for (const prevKey of this.loadedDotEnvKeys) {
        delete process.env[prevKey];
      }
      this.loadedDotEnvKeys.clear();
    }
    return this.getConfig();
  }

  getConfig(): PoeOAuthConfig {
    const clientId = process.env.POE_OAUTH_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.POE_OAUTH_CLIENT_SECRET?.trim() || '';
    const redirectUri = process.env.POE_OAUTH_REDIRECT_URI?.trim() || DEFAULT_REDIRECT_URI;
    const rawScopes = process.env.POE_OAUTH_SCOPES?.trim();
    const scopes = rawScopes
      ? rawScopes.split(/\s+/).filter(Boolean)
      : [...DEFAULT_SCOPES];
    const userAgent =
      process.env.POE_OAUTH_USER_AGENT?.trim() ||
      (clientId
        ? `OAuth ${clientId}/0.3 (contact: poe2-planner)`
        : 'OAuth poe2-planner/0.3 (contact: your-email@example.com)');
    const frontendOrigin = process.env.POE_FRONTEND_ORIGIN?.trim() || '';

    return {
      clientId,
      clientSecret,
      redirectUri,
      scopes,
      userAgent,
      frontendOrigin
    };
  }

  private async getOrCreateEncryptionKey(): Promise<Buffer> {
    const envKey = process.env.POE_AUTH_STORE_KEY?.trim();
    if (envKey && /^[0-9a-fA-F]{64}$/.test(envKey)) {
      return Buffer.from(envKey, 'hex');
    }
    try {
      const hex = (await readFile(this.keyPath, 'utf8')).trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    } catch {
      // 首次初始化自动生成 32 字节密钥
    }
    await mkdir(this.authDir, { recursive: true });
    const generated = randomBytes(32);
    await writeFile(this.keyPath, generated.toString('hex'), { mode: 0o600 });
    return generated;
  }

  async loadStore(scopeId: string): Promise<StoredAuthRecord | null> {
    const cleanScope = assertValidScopeId(scopeId);
    if (this.storeCacheByScope.has(cleanScope)) {
      return this.storeCacheByScope.get(cleanScope) ?? null;
    }
    try {
      const raw = await readFile(this.getStorePath(cleanScope), 'utf8');
      const env = JSON.parse(raw) as EncryptedEnvelope;
      if (env.v !== 1 || env.alg !== 'aes-256-gcm' || !env.iv || !env.tag || !env.data) {
        this.storeCacheByScope.set(cleanScope, null);
        return null;
      }
      const key = await this.getOrCreateEncryptionKey();
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(env.iv, 'base64')
      );
      decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(env.data, 'base64')),
        decipher.final()
      ]).toString('utf8');
      const record = JSON.parse(plain) as StoredAuthRecord;
      this.storeCacheByScope.set(cleanScope, record);
      return record;
    } catch {
      this.storeCacheByScope.set(cleanScope, null);
      return null;
    }
  }

  async saveStore(scopeId: string, record: StoredAuthRecord): Promise<void> {
    const cleanScope = assertValidScopeId(scopeId);
    await mkdir(this.usersDir, { recursive: true });
    const key = await this.getOrCreateEncryptionKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(record), 'utf8'),
      cipher.final()
    ]);
    const tag = cipher.getAuthTag();
    const envelope: EncryptedEnvelope = {
      v: 1,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64')
    };
    await writeFile(this.getStorePath(cleanScope), JSON.stringify(envelope, null, 2), { mode: 0o600 });
    this.storeCacheByScope.set(cleanScope, record);
  }

  async unbind(scopeId: string): Promise<PoeAccountStatus> {
    const cleanScope = assertValidScopeId(scopeId);
    this.storeCacheByScope.set(cleanScope, null);
    await rm(this.getStorePath(cleanScope), { force: true });
    return this.getStatus(cleanScope);
  }

  async getStatus(scopeId: string, reloadEnv = false): Promise<PoeAccountStatus> {
    const cfg = reloadEnv ? await this.reloadEnvConfig() : this.getConfig();
    const store = await this.loadStore(scopeId);
    const configured = Boolean(cfg.clientId);
    const clientIdPreview = cfg.clientId
      ? cfg.clientId.length > 8
        ? `${cfg.clientId.slice(0, 4)}***${cfg.clientId.slice(-3)}`
        : `${cfg.clientId.slice(0, 2)}***`
      : undefined;

    return {
      configured,
      connected: Boolean(store?.accessToken && !store?.needsReauth),
      needsReauth: store?.needsReauth || undefined,
      clientIdPreview,
      redirectUri: cfg.redirectUri,
      scopes: cfg.scopes,
      profile: store?.profile,
      boundAt: store?.boundAt,
      lastSyncAt: store?.lastSyncAt,
      expiresAt: store?.expiresAtMs ? new Date(store.expiresAtMs).toISOString() : undefined,
      oauthApplicationEmail: buildOAuthApplicationEmail(cfg.redirectUri, cfg.scopes)
    };
  }

  private pruneExpiredStates(): void {
    const now = Date.now();
    for (const [k, v] of this.pendingStates.entries()) {
      if (now - v.createdAt > STATE_TTL_MS) {
        this.pendingStates.delete(k);
      }
    }
  }

  createAuthorizeUrl(scopeId: string): { authorizeUrl: string; state: string } {
    const cleanScope = assertValidScopeId(scopeId);
    const cfg = this.getConfig();
    if (!cfg.clientId) {
      throw new Error('尚未配置 POE_OAUTH_CLIENT_ID，请先在项目根目录 .env 中填入 GGG OAuth 凭证');
    }

    this.pruneExpiredStates();
    const codeVerifier = toBase64Url(randomBytes(32));
    const codeChallenge = toBase64Url(createHash('sha256').update(codeVerifier).digest());
    const state = randomBytes(16).toString('hex');

    this.pendingStates.set(state, {
      scopeId: cleanScope,
      codeVerifier,
      redirectUri: cfg.redirectUri,
      scopes: cfg.scopes,
      createdAt: Date.now()
    });

    const params = new URLSearchParams({
      client_id: cfg.clientId,
      response_type: 'code',
      scope: cfg.scopes.join(' '),
      state,
      redirect_uri: cfg.redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256'
    });

    return {
      authorizeUrl: `${POE_OAUTH_AUTHORIZE_URL}?${params.toString()}`,
      state
    };
  }

  async handleCallback(
    code: string,
    state: string
  ): Promise<{ status: PoeAccountStatus; scopeId: string }> {
    if (!code || !state) {
      throw new Error('缺少 OAuth 回调参数 code 或 state');
    }
    this.pruneExpiredStates();
    const pending = this.pendingStates.get(state);
    if (!pending) {
      throw new Error('OAuth state 无效或已过期，请重新发起账号绑定');
    }
    this.pendingStates.delete(state);

    const cfg = this.getConfig();
    if (!cfg.clientId) {
      throw new Error('服务端缺少 POE_OAUTH_CLIENT_ID 配置');
    }

    const body = new URLSearchParams({
      client_id: cfg.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      scope: pending.scopes.join(' '),
      code_verifier: pending.codeVerifier
    });
    if (cfg.clientSecret) {
      body.set('client_secret', cfg.clientSecret);
    }

    const tokenRes = await fetch(POE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': cfg.userAgent
      },
      body: body.toString()
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => '');
      throw new Error(`GGG OAuth 换取 Token 失败 (HTTP ${tokenRes.status}): ${errText.slice(0, 200)}`);
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!tokenJson.access_token) {
      throw new Error('GGG OAuth 返回缺少 access_token');
    }

    const profileRes = await fetch(`${POE_API_BASE_URL}/profile`, {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        Accept: 'application/json',
        'User-Agent': cfg.userAgent
      }
    });
    if (!profileRes.ok) {
      const errText = await profileRes.text().catch(() => '');
      throw new Error(`获取 GGG 账号资料失败 (HTTP ${profileRes.status}): ${errText.slice(0, 200)}`);
    }

    const profileJson = (await profileRes.json()) as {
      uuid?: string;
      name?: string;
      realm?: string;
      guild?: { name?: string };
    };

    const record: StoredAuthRecord = {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresAtMs:
        typeof tokenJson.expires_in === 'number'
          ? Date.now() + tokenJson.expires_in * 1000
          : undefined,
      scopes: tokenJson.scope ? tokenJson.scope.split(/\s+/).filter(Boolean) : pending.scopes,
      profile: {
        uuid: profileJson.uuid,
        name: profileJson.name || 'PoE 账号',
        realm: profileJson.realm,
        guild: profileJson.guild?.name
      },
      boundAt: new Date().toISOString(),
      needsReauth: false
    };

    await this.saveStore(pending.scopeId, record);
    return { status: await this.getStatus(pending.scopeId), scopeId: pending.scopeId };
  }

  private async getValidAccessToken(scopeId: string, forceRefresh = false): Promise<string> {
    const cleanScope = assertValidScopeId(scopeId);
    const store = await this.loadStore(cleanScope);
    if (!store?.accessToken) {
      throw new Error('尚未绑定 PoE2 官方账号，请先完成 OAuth 授权');
    }

    const expiringSoon =
      typeof store.expiresAtMs === 'number' && Date.now() >= store.expiresAtMs - 60_000;

    if (!forceRefresh && !expiringSoon && !store.needsReauth) {
      return store.accessToken;
    }

    if (!store.refreshToken) {
      await this.saveStore(cleanScope, { ...store, needsReauth: true });
      throw new Error('GGG 授权凭证已过期且无 refresh_token，请重新绑定账号');
    }

    const cfg = this.getConfig();
    if (!cfg.clientId) {
      throw new Error('缺少 POE_OAUTH_CLIENT_ID，无法自动刷新 Token');
    }

    const body = new URLSearchParams({
      client_id: cfg.clientId,
      grant_type: 'refresh_token',
      refresh_token: store.refreshToken
    });
    if (cfg.clientSecret) {
      body.set('client_secret', cfg.clientSecret);
    }

    const res = await fetch(POE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': cfg.userAgent
      },
      body: body.toString()
    });

    if (!res.ok) {
      await this.saveStore(cleanScope, { ...store, needsReauth: true });
      throw new Error(`GGG 授权续签失败 (HTTP ${res.status})，请重新绑定账号`);
    }

    const refreshed = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!refreshed.access_token) {
      await this.saveStore(cleanScope, { ...store, needsReauth: true });
      throw new Error('GGG 授权续签响应无效，请重新绑定账号');
    }

    const updated: StoredAuthRecord = {
      ...store,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || store.refreshToken,
      expiresAtMs:
        typeof refreshed.expires_in === 'number'
          ? Date.now() + refreshed.expires_in * 1000
          : store.expiresAtMs,
      scopes: refreshed.scope ? refreshed.scope.split(/\s+/).filter(Boolean) : store.scopes,
      needsReauth: false
    };
    await this.saveStore(cleanScope, updated);
    return updated.accessToken;
  }

  private async fetchApiWithRetry<T>(scopeId: string, path: string): Promise<T> {
    const cfg = this.getConfig();
    let token = await this.getValidAccessToken(scopeId, false);
    let res = await fetch(`${POE_API_BASE_URL}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': cfg.userAgent
      }
    });

    if (res.status === 401) {
      token = await this.getValidAccessToken(scopeId, true);
      res = await fetch(`${POE_API_BASE_URL}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': cfg.userAgent
        }
      });
    }

    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after') || '10';
      throw new Error(`GGG API 请求过于频繁 (HTTP 429)，请 ${retryAfter} 秒后重试`);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GGG API 请求失败 (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }

    return (await res.json()) as T;
  }

  async fetchCharacters(scopeId: string, realm = 'poe2'): Promise<PoeCharacterSummary[]> {
    const data = await this.fetchApiWithRetry<{
      characters?: Array<{
        id?: string;
        name?: string;
        realm?: string;
        class?: string;
        league?: string;
        level?: number;
        experience?: number;
        current?: boolean;
      }>;
    }>(scopeId, `/character/${encodeURIComponent(realm)}`);

    const list = Array.isArray(data.characters) ? data.characters : [];
    return list
      .filter((c) => typeof c.name === 'string' && c.name.trim().length > 0)
      .map((c) => ({
        id: c.id,
        name: String(c.name),
        realm: String(c.realm || realm),
        className: String(c.class || 'Unknown'),
        league: String(c.league || 'Standard'),
        level: Number(c.level || 1),
        experience: typeof c.experience === 'number' ? c.experience : undefined,
        current: c.current
      }))
      .sort((a, b) => b.level - a.level);
  }

  async fetchCharacterDetail(
    scopeId: string,
    name: string,
    realm = 'poe2'
  ): Promise<Record<string, unknown>> {
    const cleanScope = assertValidScopeId(scopeId);
    const raw = await this.fetchApiWithRetry<Record<string, unknown>>(
      cleanScope,
      `/character/${encodeURIComponent(realm)}/${encodeURIComponent(name)}`
    );
    const store = await this.loadStore(cleanScope);
    if (store) {
      await this.saveStore(cleanScope, {
        ...store,
        lastSyncAt: new Date().toISOString()
      });
    }
    if (raw && typeof raw.character === 'object' && raw.character !== null) {
      return raw.character as Record<string, unknown>;
    }
    return raw;
  }
}
