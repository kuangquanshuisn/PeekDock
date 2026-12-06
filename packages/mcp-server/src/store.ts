import {
  formatPayload,
  getMergedRequestParams,
  maskHeaders,
  maskSensitiveData,
  toApiSummary,
  type ApiRecord,
  type ApiSummary
} from '@peek-dock/shared';

export interface ListRequestsInput {
  keyword?: string;
  method?: string;
  domain?: string;
  status?: 'all' | 'error' | 'ok';
  pinnedOnly?: boolean;
  limit?: number;
}

export interface GetDetailInput {
  id: string;
  includeHeaders?: boolean;
  maxBodyLength?: number;
}

export interface SearchRequestsInput {
  query: string;
  limit?: number;
}

export interface RequestDetailResult {
  id: string;
  method: string;
  url: string;
  path: string;
  host: string;
  status: number;
  duration: number;
  timestamp: number;
  bizError: boolean;
  networkError?: string;
  traceId?: string;
  pinnedForAi: boolean;
  request: unknown;
  response: unknown;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  truncatedByLimit?: boolean;
}

function truncateValue(value: unknown, maxLen: number): { value: unknown; truncated: boolean } {
  if (value === null || value === undefined) return { value, truncated: false };
  const serialized = typeof value === 'string' ? value : formatPayload(value, false);
  if (serialized.length <= maxLen) {
    return { value, truncated: false };
  }
  return {
    value: `${serialized.slice(0, maxLen)}\n... [超过 ${maxLen} 字符，已自动截断]`,
    truncated: true
  };
}

export class RequestStore {
  private records: ApiRecord[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 300) {
    this.maxSize = maxSize;
  }

  replaceAll(list: ApiRecord[]): void {
    this.records = [...list]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, this.maxSize);
  }

  add(record: ApiRecord): void {
    const idx = this.records.findIndex((r) => r.id === record.id);
    if (idx >= 0) {
      this.records.splice(idx, 1);
    }
    this.records.unshift(record);
    if (this.records.length > this.maxSize) {
      this.records.length = this.maxSize;
    }
  }

  updatePin(id: string, pinnedForAi: boolean): void {
    const target = this.records.find((r) => r.id === id);
    if (target) {
      target.pinnedForAi = pinnedForAi;
    }
  }

  clearTab(tabId: number): void {
    this.records = this.records.filter((r) => r.tabId !== tabId);
  }

  clearAll(): void {
    this.records = [];
  }

  size(): number {
    return this.records.length;
  }

  list(input: ListRequestsInput = {}): ApiSummary[] {
    const kw = input.keyword?.trim().toLowerCase();
    const method = input.method?.trim().toUpperCase();
    const domain = input.domain?.trim().toLowerCase();
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);

    const matched = this.records.filter((r) => {
      if (input.pinnedOnly && !r.pinnedForAi) return false;
      if (method && r.method.toUpperCase() !== method) return false;
      if (domain && !r.host.toLowerCase().includes(domain) && !r.pageHost.toLowerCase().includes(domain)) {
        return false;
      }
      if (input.status === 'error' && !(r.status >= 400 || r.status === 0 || r.bizError)) {
        return false;
      }
      if (input.status === 'ok' && (r.status >= 400 || r.status === 0 || r.bizError)) {
        return false;
      }
      if (kw && !r.url.toLowerCase().includes(kw)) {
        return false;
      }
      return true;
    });

    return matched.slice(0, limit).map(toApiSummary);
  }

  getDetail(input: GetDetailInput): RequestDetailResult | null {
    const record = this.records.find((r) => r.id === input.id);
    if (!record) return null;

    const maxLen = Math.min(Math.max(input.maxBodyLength ?? 30000, 1000), 200000);
    const mergedReq = maskSensitiveData(getMergedRequestParams(record), true);
    const safeRes = maskSensitiveData(record.responseBody, true);

    const reqTrim = truncateValue(mergedReq, maxLen);
    const resTrim = truncateValue(safeRes, maxLen);

    const detail: RequestDetailResult = {
      id: record.id,
      method: record.method,
      url: record.url,
      path: record.path,
      host: record.host,
      status: record.status,
      duration: record.duration,
      timestamp: record.timestamp,
      bizError: record.bizError,
      networkError: record.networkError,
      traceId: record.traceId,
      pinnedForAi: record.pinnedForAi,
      request: reqTrim.value,
      response: resTrim.value,
      truncatedByLimit: reqTrim.truncated || resTrim.truncated
    };

    if (input.includeHeaders) {
      detail.requestHeaders = maskHeaders(record.requestHeaders, true);
      detail.responseHeaders = maskHeaders(record.responseHeaders, true);
    }

    return detail;
  }

  getLatestError(maxBodyLength = 30000): RequestDetailResult | null {
    const errRec = this.records.find((r) => r.status >= 400 || r.status === 0 || r.bizError);
    if (!errRec) return null;
    return this.getDetail({ id: errRec.id, includeHeaders: false, maxBodyLength });
  }

  search(input: SearchRequestsInput): ApiSummary[] {
    const kw = input.query.trim().toLowerCase();
    if (!kw) return [];
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);

    const matched = this.records.filter((r) => {
      const hay = `${r.url} ${r.traceId ?? ''} ${JSON.stringify(r.query ?? '')} ${JSON.stringify(r.requestBody ?? '')} ${JSON.stringify(r.responseBody ?? '')}`.toLowerCase();
      return hay.includes(kw);
    });

    return matched.slice(0, limit).map(toApiSummary);
  }
}
