import * as OpenCC from 'opencc-js';
import { CN_TW_ALIAS_MAP } from '@poe2-planner/shared';

export type TermScriptMode = 'zh-CN' | 'zh-TW';

const cnToTw = OpenCC.Converter({ from: 'cn', to: 'tw' });
const twToCn = OpenCC.Converter({ from: 'tw', to: 'cn' });
const twToCnCache = new Map<string, string>();

/**
 * 保留国际服官方译名体系，仅按当前模式在繁中 / 简中字形间切换
 */
export function formatTerm(text: string | undefined, mode: TermScriptMode): string {
  if (!text) return '';
  if (mode === 'zh-TW') return text;
  let cached = twToCnCache.get(text);
  if (cached === undefined) {
    cached = twToCn(text);
    if (twToCnCache.size > 20000) {
      twToCnCache.clear();
    }
    twToCnCache.set(text, cached);
  }
  return cached;
}

export function expandCnQueryToTerms(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const terms = new Set<string>();
  terms.add(trimmed.toLowerCase());
  terms.add(cnToTw(trimmed).toLowerCase());

  for (const [alias, targets] of Object.entries(CN_TW_ALIAS_MAP)) {
    if (trimmed.includes(alias)) {
      for (const target of targets) {
        terms.add(trimmed.replaceAll(alias, target).toLowerCase());
        terms.add(target.toLowerCase());
      }
    }
  }
  return [...terms];
}

export function matchesExpandedTerms(haystack: string, expandedTerms: string[]): boolean {
  if (expandedTerms.length === 0) return false;
  const lower = haystack.toLowerCase();
  return expandedTerms.some((t) => lower.includes(t));
}
