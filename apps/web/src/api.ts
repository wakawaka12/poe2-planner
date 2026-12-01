import type {
  BuildHistorySource,
  BuildHistorySummary,
  BuildMutations,
  CalcResult,
  DamageAnalysisResult,
  GemMetaItem,
  ItemBaseMeta,
  ItemCompareResult,
  ItemModPoolResponse,
  NodePowerResult,
  ParsedItemResult,
  PoeAccountStatus,
  PoeCharacterSummary,
  RuneMetaItem,
  TreeMetaResponse,
  UniqueItemTemplate,
  UniqueJewelTemplate
} from '@poe2-planner/shared';

const CLIENT_UID_STORAGE_KEY = 'poe2_client_uid_v1';
const VALID_CLIENT_UID_RE = /^[a-f0-9]{24,64}$/;

let cachedClientUid: string | null = null;

function generateHexUid(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getOrCreateClientUid(): string {
  if (cachedClientUid && VALID_CLIENT_UID_RE.test(cachedClientUid)) {
    return cachedClientUid;
  }
  try {
    const existing = globalThis.localStorage?.getItem(CLIENT_UID_STORAGE_KEY)?.trim().toLowerCase();
    if (existing && VALID_CLIENT_UID_RE.test(existing)) {
      cachedClientUid = existing;
      return existing;
    }
    const created = generateHexUid();
    globalThis.localStorage?.setItem(CLIENT_UID_STORAGE_KEY, created);
    cachedClientUid = created;
    return created;
  } catch {
    cachedClientUid = generateHexUid();
    return cachedClientUid;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const uid = getOrCreateClientUid();
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Client-Id': uid,
      ...(init?.headers ?? {})
    }
  });
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export function fetchTreeMeta(): Promise<TreeMetaResponse> {
  return requestJson<TreeMetaResponse>('/api/meta/tree');
}

export function fetchGemsMeta(): Promise<{ gems: GemMetaItem[] }> {
  return requestJson<{ gems: GemMetaItem[] }>('/api/meta/gems');
}

export function fetchJewelsMeta(): Promise<{ jewels: UniqueJewelTemplate[] }> {
  return requestJson<{ jewels: UniqueJewelTemplate[] }>('/api/meta/jewels');
}

export function fetchUniquesMeta(): Promise<{ uniques: UniqueItemTemplate[] }> {
  return requestJson<{ uniques: UniqueItemTemplate[] }>('/api/meta/uniques');
}

export function fetchRunesMeta(): Promise<{ runes: RuneMetaItem[] }> {
  return requestJson<{ runes: RuneMetaItem[] }>('/api/meta/runes');
}

export function fetchItemBasesMeta(): Promise<{ ok: boolean; bases: ItemBaseMeta[] }> {
  return requestJson<{ ok: boolean; bases: ItemBaseMeta[] }>('/api/meta/item-bases');
}

export function fetchItemModPool(baseName: string): Promise<ItemModPoolResponse> {
  return requestJson<ItemModPoolResponse>(
    `/api/meta/item-mods?baseName=${encodeURIComponent(baseName)}`
  );
}

export function fetchSampleBuild(): Promise<CalcResult> {
  return requestJson<CalcResult>('/api/sample');
}

export function fetchBlankBuild(): Promise<CalcResult> {
  return requestJson<CalcResult>('/api/blank');
}

export function importBuild(input: string): Promise<CalcResult> {
  return requestJson<CalcResult>('/api/import', {
    method: 'POST',
    body: JSON.stringify({ input })
  });
}

export function mutateBuild(xml: string, mutations: BuildMutations): Promise<CalcResult> {
  return requestJson<CalcResult>('/api/calc/mutate', {
    method: 'POST',
    body: JSON.stringify({ xml, mutations })
  });
}

export function parseZhTwItemApi(
  rawText: string
): Promise<{ ok: boolean; parsed: ParsedItemResult }> {
  return requestJson<{ ok: boolean; parsed: ParsedItemResult }>('/api/items/parse-zhtw', {
    method: 'POST',
    body: JSON.stringify({ rawText })
  });
}

export function compareItemApi(
  xml: string,
  rawText: string,
  slotName?: string
): Promise<ItemCompareResult> {
  return requestJson<ItemCompareResult>('/api/items/compare', {
    method: 'POST',
    body: JSON.stringify({ xml, rawText, slotName })
  });
}

export function computeNodePowerApi(xml: string, maxDist = 3): Promise<NodePowerResult> {
  return requestJson<NodePowerResult>('/api/calc/node-power', {
    method: 'POST',
    body: JSON.stringify({ xml, maxDist })
  });
}

export function analyzeDamageApi(xml: string): Promise<DamageAnalysisResult> {
  return requestJson<DamageAnalysisResult>('/api/calc/analysis', {
    method: 'POST',
    body: JSON.stringify({ xml })
  });
}

export function exportBuildApi(
  xml: string,
  format: 'build' | 'xml' | 'pob_code',
  name?: string
): Promise<{
  ok: boolean;
  format: string;
  filename: string;
  content: string;
  validation?: { valid: boolean; errors: unknown[] | null };
  warnings?: Array<{ type: string; pobId: number }>;
}> {
  return requestJson('/api/export', {
    method: 'POST',
    body: JSON.stringify({ xml, format, name })
  });
}

export async function fetchPoeAccountStatus(reload = false): Promise<PoeAccountStatus> {
  const qs = reload ? '?reload=1' : '';
  const res = await requestJson<{ ok: boolean; status: PoeAccountStatus }>(
    `/api/auth/poe/status${qs}`
  );
  return res.status;
}

export function startPoeOAuthLoginUrl(): string {
  return '/api/auth/poe/login?redirect=1';
}

export async function unbindPoeAccountApi(): Promise<PoeAccountStatus> {
  const res = await requestJson<{ ok: boolean; status: PoeAccountStatus }>(
    '/api/auth/poe/unbind',
    {
      method: 'POST',
      body: '{}'
    }
  );
  return res.status;
}

export async function fetchPoeCharactersApi(): Promise<PoeCharacterSummary[]> {
  const res = await requestJson<{ ok: boolean; characters: PoeCharacterSummary[] }>(
    '/api/account/characters'
  );
  return res.characters;
}

export function importPoeCharacterApi(name: string): Promise<CalcResult> {
  return requestJson<CalcResult>(`/api/account/characters/${encodeURIComponent(name)}/import`, {
    method: 'POST',
    body: '{}'
  });
}

export function importPoeCharacterJsonApi(characterJson: string): Promise<CalcResult> {
  return requestJson<CalcResult>('/api/account/import-character-json', {
    method: 'POST',
    body: JSON.stringify({ characterJson })
  });
}

export async function fetchBuildHistoryApi(): Promise<BuildHistorySummary[]> {
  const res = await requestJson<{ ok: boolean; items: BuildHistorySummary[] }>('/api/history');
  return res.items;
}

export async function saveBuildHistoryApi(payload: {
  id?: string;
  title?: string;
  sourceFormat?: BuildHistorySource;
  xml: string;
  calc?: CalcResult;
  pinned?: boolean;
}): Promise<BuildHistorySummary> {
  const res = await requestJson<{ ok: boolean; item: BuildHistorySummary }>('/api/history', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  return res.item;
}

export async function updateBuildHistoryApi(
  id: string,
  patch: { title?: string; pinned?: boolean }
): Promise<BuildHistorySummary> {
  const res = await requestJson<{ ok: boolean; item: BuildHistorySummary }>(
    `/api/history/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }
  );
  return res.item;
}

export async function deleteBuildHistoryApi(id: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/history/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: '{}'
  });
}

export function loadBuildHistoryApi(
  id: string
): Promise<CalcResult & { historyItem?: BuildHistorySummary }> {
  return requestJson<CalcResult & { historyItem?: BuildHistorySummary }>(
    `/api/history/${encodeURIComponent(id)}/load`,
    {
      method: 'POST',
      body: '{}'
    }
  );
}
