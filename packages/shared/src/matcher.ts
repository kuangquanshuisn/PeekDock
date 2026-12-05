import type { FilterRules } from './types.js';

/**
 * 将通配符（支持 *）或 /regex/ 字符串转为 RegExp。
 * - 以 `/pattern/` 包裹时按正则解析
 * - 其余情况按不区分大小写的通配符子串匹配，* 代表任意字符
 */
export function compilePattern(rawPattern: string): RegExp | null {
  const pattern = rawPattern.trim();
  if (!pattern) return null;

  if (pattern.length >= 2 && pattern.startsWith('/') && pattern.endsWith('/')) {
    const body = pattern.slice(1, -1);
    try {
      return new RegExp(body, 'i');
    } catch {
      return null;
    }
  }

  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  try {
    return new RegExp(escaped, 'i');
  } catch {
    return null;
  }
}

/**
 * 判断页面 host（含可选端口，如 localhost:5173 或 admin.example.com）是否允许启用抓包
 */
export function isSiteEnabled(pageHost: string, rules: FilterRules): boolean {
  if (rules.enableAllSites) return true;
  if (!pageHost) return false;
  const normalizedHost = pageHost.toLowerCase();
  const hostWithoutPort = normalizedHost.split(':')[0];

  return rules.enabledSites.some((sitePattern) => {
    const trimmed = sitePattern.trim().toLowerCase();
    if (!trimmed) return false;
    // 精确或通配符匹配 host（含端口）或裸 hostname
    const escaped = trimmed
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    try {
      const re = new RegExp(`^${escaped}$`, 'i');
      return re.test(normalizedHost) || re.test(hostWithoutPort);
    } catch {
      return false;
    }
  });
}

export interface RequestTarget {
  url: string;
  host: string;
  path: string;
}

export function matchRequestPattern(target: RequestTarget, rawPattern: string): boolean {
  const pattern = rawPattern.trim();
  if (!pattern) return false;

  // 若用户写成裸域名（不含 / 且不含 * 且不以 / 开头），优先匹配 host
  const isBareDomain = !pattern.includes('/') && !pattern.includes('*') && pattern.includes('.');
  if (isBareDomain) {
    return target.host.toLowerCase().includes(pattern.toLowerCase());
  }

  const re = compilePattern(pattern);
  if (!re) return false;

  const hostAndPath = `${target.host}${target.path}`;
  return (
    re.test(target.url) ||
    re.test(hostAndPath) ||
    re.test(target.path) ||
    re.test(target.host)
  );
}

export interface CaptureDecision {
  capture: boolean;
  reason?: string;
  matchedRule?: string;
}

/**
 * 判断一条接口请求是否应该被捕获：
 * 1. 先检查黑名单（excludePatterns），命中则直接跳过
 * 2. 若白名单（includePatterns）非空，必须至少命中一条才捕获
 */
export function evaluateRequestRules(
  target: RequestTarget,
  rules: Pick<FilterRules, 'includePatterns' | 'excludePatterns'>
): CaptureDecision {
  for (const ex of rules.excludePatterns) {
    if (matchRequestPattern(target, ex)) {
      return {
        capture: false,
        reason: 'excluded',
        matchedRule: ex
      };
    }
  }

  const activeIncludes = rules.includePatterns.map((s) => s.trim()).filter(Boolean);
  if (activeIncludes.length > 0) {
    const hit = activeIncludes.find((inc) => matchRequestPattern(target, inc));
    if (!hit) {
      return {
        capture: false,
        reason: 'not_in_whitelist'
      };
    }
    return {
      capture: true,
      matchedRule: hit
    };
  }

  return { capture: true };
}

/**
 * 根据请求路径推导出“只看此类”的快捷前缀通配符，例如：
 * /api/v1/order/create -> /api/v1/order/*
 * /v1/order/create -> /v1/order/*
 * /order -> /order*
 */
export function derivePrefixPattern(path: string, host?: string): string {
  const segments = path.split('/').filter(Boolean);
  if (segments.length >= 3) {
    return `/${segments.slice(0, segments.length - 1).join('/')}/*`;
  }
  if (segments.length === 2) {
    return `/${segments[0]}/*`;
  }
  if (segments.length === 1) {
    return `/${segments[0]}*`;
  }
  return host ? `${host}/*` : '*';
}
