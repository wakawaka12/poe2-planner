import type {
  BuildMutations,
  CalcResult,
  GemMetaItem,
  ParsedItemResult,
  RuneMetaItem,
  TreeMetaResponse,
  UniqueItemTemplate,
  UniqueJewelTemplate
} from '@poe2-planner/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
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
