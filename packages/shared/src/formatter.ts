import type { ApiRecord, ApiSummary, CopyPreferences } from './types.js';

const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|x-auth-token|x-access-token|x-token|token|access_token|refresh_token|password|passwd|secret|api[-_]?key)$/i;

export function maskHeaders(
  headers: Record<string, string>,
  enabled = true
): Record<string, string> {
  if (!enabled) return { ...headers };
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      result[k] = '*** (已脱敏)';
    } else {
      result[k] = v;
    }
  }
  return result;
}

export function maskSensitiveData(value: unknown, enabled = true, depth = 0): unknown {
  if (!enabled || depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveData(item, enabled, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k) && typeof v === 'string' && v.length > 0) {
        out[k] = '*** (已脱敏)';
      } else {
        out[k] = maskSensitiveData(v, enabled, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * 合并 Query 与 RequestBody 为直观的入参展示对象
 */
export function getMergedRequestParams(record: Pick<ApiRecord, 'query' | 'requestBody'>): unknown {
  const hasQuery = record.query !== null && record.query !== undefined && Object.keys(record.query).length > 0;
  const hasBody =
    record.requestBody !== null &&
    record.requestBody !== undefined &&
    record.requestBody !== '';

  if (hasQuery && hasBody) {
    return {
      query: record.query,
      body: record.requestBody
    };
  }
  if (hasBody) return record.requestBody;
  if (hasQuery) return record.query;
  return null;
}

export function formatPayload(value: unknown, pretty = true): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const parsed = JSON.parse(trimmed);
        return pretty ? JSON.stringify(parsed, null, 2) : JSON.stringify(parsed);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function formatUrlForCopy(record: Pick<ApiRecord, 'url' | 'path'>, pathOnly: boolean): string {
  return pathOnly ? record.path : record.url;
}

/**
 * 按用户偏好格式化单条接口的「URL + 入参 + 出参」
 */
export function formatRecordAll(record: ApiRecord, prefs: CopyPreferences): string {
  const targetUrl = formatUrlForCopy(record, prefs.pathOnly);
  const rawParams = getMergedRequestParams(record);
  const params = rawParams !== null ? maskSensitiveData(rawParams, prefs.maskSensitive) : null;
  const response = maskSensitiveData(record.responseBody, prefs.maskSensitive);
  const statusStr = record.networkError
    ? `网络异常 (${record.networkError})`
    : `${record.status} (${record.duration}ms)`;

  if (prefs.format === 'markdown') {
    const lines: string[] = [];
    lines.push(`**接口**：\`${record.method} ${targetUrl}\``);
    if (prefs.includeMeta) {
      const tracePart = record.traceId ? ` | **TraceId**：\`${record.traceId}\`` : '';
      lines.push(`**状态**：${statusStr}${tracePart}`);
    }
    if (params !== null) {
      const formattedParams = formatPayload(params, prefs.prettyJson);
      lines.push(`**入参**：\n\`\`\`json\n${formattedParams}\n\`\`\``);
    } else {
      lines.push(`**入参**：无`);
    }
    const formattedRes =
      response !== null && response !== undefined && response !== ''
        ? formatPayload(response, prefs.prettyJson)
        : '(空)';
    lines.push(`**出参**：\n\`\`\`json\n${formattedRes}\n\`\`\``);
    return lines.join('\n');
  }

  const lines: string[] = [];
  lines.push(`接口：${record.method} ${targetUrl}`);
  if (prefs.includeMeta) {
    const tracePart = record.traceId ? ` | TraceId：${record.traceId}` : '';
    lines.push(`状态：${statusStr}${tracePart}`);
  }
  if (params !== null) {
    const formattedParams = formatPayload(params, prefs.prettyJson);
    lines.push(prefs.prettyJson ? `入参：\n${formattedParams}` : `入参：${formattedParams}`);
  } else {
    lines.push(`入参：无`);
  }
  const formattedRes =
    response !== null && response !== undefined && response !== ''
      ? formatPayload(response, prefs.prettyJson)
      : '(空)';
  lines.push(prefs.prettyJson ? `出参：\n${formattedRes}` : `出参：${formattedRes}`);
  return lines.join('\n');
}

export function formatRecordsBatch(records: ApiRecord[], prefs: CopyPreferences): string {
  if (records.length === 0) return '';
  if (records.length === 1) return formatRecordAll(records[0], prefs);
  return records
    .map((rec, idx) => `【接口 ${idx + 1}】\n${formatRecordAll(rec, prefs)}`)
    .join('\n\n------------------------\n\n');
}

export function formatAsCurl(record: ApiRecord, maskSensitive = true): string {
  const escapeSingleQuote = (str: string) => str.replace(/'/g, `'\\''`);
  const parts: string[] = [`curl -X ${record.method} '${escapeSingleQuote(record.url)}'`];
  const headers = maskHeaders(record.requestHeaders, maskSensitive);
  for (const [k, v] of Object.entries(headers)) {
    parts.push(`  -H '${escapeSingleQuote(`${k}: ${v}`)}'`);
  }
  if (record.requestBody !== null && record.requestBody !== undefined && record.requestBody !== '') {
    const masked = maskSensitiveData(record.requestBody, maskSensitive);
    const bodyStr = typeof masked === 'string' ? masked : JSON.stringify(masked);
    parts.push(`  --data-raw '${escapeSingleQuote(bodyStr)}'`);
  }
  return parts.join(' \\\n');
}

/**
 * 从响应头或响应 JSON 中提取 TraceId
 */
export function extractTraceId(
  responseHeaders: Record<string, string>,
  responseBody: unknown
): string | undefined {
  const headerKeys = ['x-trace-id', 'trace-id', 'x-request-id', 'eagleeye-traceid', 'x-b3-traceid'];
  for (const [k, v] of Object.entries(responseHeaders)) {
    if (headerKeys.includes(k.toLowerCase()) && v) {
      return v.trim();
    }
  }
  if (responseBody && typeof responseBody === 'object' && !Array.isArray(responseBody)) {
    const obj = responseBody as Record<string, unknown>;
    for (const key of ['traceId', 'trace_id', 'requestId', 'request_id', 'tid']) {
      const val = obj[key];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
  }
  return undefined;
}

/**
 * 常见业务异常启发式识别：
 * - success === false 或 status === false
 * - code 存在且不在常见成功集合（0, 200, "0", "200", "OK", "SUCCESS"）内
 */
export function detectBizError(httpStatus: number, responseBody: unknown): boolean {
  if (httpStatus >= 400 || httpStatus === 0) return true;
  if (!responseBody || typeof responseBody !== 'object' || Array.isArray(responseBody)) {
    return false;
  }
  const obj = responseBody as Record<string, unknown>;
  if (obj.success === false || obj.status === false) {
    return true;
  }
  if ('code' in obj && obj.code !== undefined && obj.code !== null) {
    const codeStr = String(obj.code).toUpperCase();
    const okCodes = new Set(['0', '200', 'OK', 'SUCCESS', '0000', '00000', '20000']);
    if (!okCodes.has(codeStr)) {
      return true;
    }
  }
  return false;
}

export function toApiSummary(record: ApiRecord): ApiSummary {
  const params = getMergedRequestParams(record);
  const reqStr = params !== null ? formatPayload(params, false) : '';
  const resStr =
    record.responseBody !== null && record.responseBody !== undefined
      ? formatPayload(record.responseBody, false)
      : '';
  return {
    id: record.id,
    tabId: record.tabId,
    pageHost: record.pageHost,
    timestamp: record.timestamp,
    duration: record.duration,
    method: record.method,
    url: record.url,
    host: record.host,
    path: record.path,
    status: record.status,
    bizError: record.bizError,
    networkError: record.networkError,
    traceId: record.traceId,
    pinnedForAi: record.pinnedForAi,
    hasParams: params !== null,
    reqSize: reqStr.length,
    resSize: resStr.length
  };
}
