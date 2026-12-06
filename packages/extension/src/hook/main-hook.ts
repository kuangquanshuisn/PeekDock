import {
  detectBizError,
  evaluateRequestRules,
  extractTraceId,
  WINDOW_MSG_SOURCE_BRIDGE,
  WINDOW_MSG_SOURCE_HOOK,
  type FilterRules
} from '@peek-dock/shared';

interface HookConfig {
  enabled: boolean;
  includePatterns: string[];
  excludePatterns: string[];
}

interface CapturedPayload {
  id: string;
  pageUrl: string;
  pageHost: string;
  source: 'fetch' | 'xhr';
  timestamp: number;
  duration: number;
  method: string;
  url: string;
  host: string;
  path: string;
  status: number;
  statusText?: string;
  networkError?: string;
  bizError: boolean;
  traceId?: string;
  query: Record<string, unknown> | null;
  requestHeaders: Record<string, string>;
  requestBody: unknown;
  responseHeaders: Record<string, string>;
  responseBody: unknown;
  truncated?: boolean;
}

const MAX_BODY_CHARS = 1024 * 1024; // 1MB
const STATIC_EXT_RE =
  /\.(js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|mp4|webm|mp3|wav|pdf|zip)(\?.*)?$/i;
const SKIP_CONTENT_TYPE_RE =
  /^(image|video|audio|font)\/|application\/(octet-stream|pdf|zip|wasm)|text\/event-stream/i;

// 防止重复注入
const GUARD_KEY = '__PEEK_DOCK_MAIN_HOOK_INSTALLED__';
if (!(window as unknown as Record<string, boolean>)[GUARD_KEY]) {
  (window as unknown as Record<string, boolean>)[GUARD_KEY] = true;

  let configReady = false;
  let config: HookConfig = {
    enabled: false,
    includePatterns: [],
    excludePatterns: []
  };

  // 首屏配置同步前短暂缓冲，避免丢掉页面加载初期发出的首个接口
  let earlyBuffer: CapturedPayload[] = [];
  const earlyBufferTimer = setTimeout(() => {
    if (!configReady) {
      earlyBuffer = [];
    }
  }, 1500);

  let reqSeq = 1;

  function makeId(): string {
    return `req_${Date.now()}_${reqSeq++}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function parseUrlInfo(rawUrl: string): {
    url: string;
    host: string;
    path: string;
    query: Record<string, unknown> | null;
  } | null {
    try {
      const parsed = new URL(rawUrl, window.location.href);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      if (STATIC_EXT_RE.test(parsed.pathname)) {
        return null;
      }
      const query: Record<string, unknown> = {};
      let hasQuery = false;
      parsed.searchParams.forEach((value, key) => {
        hasQuery = true;
        if (key in query) {
          const existing = query[key];
          query[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
        } else {
          query[key] = value;
        }
      });
      return {
        url: parsed.href,
        host: parsed.host,
        path: parsed.pathname,
        query: hasQuery ? query : null
      };
    } catch {
      return null;
    }
  }

  function shouldInspectTarget(target: { url: string; host: string; path: string }): boolean {
    if (!configReady) return true;
    if (!config.enabled) return false;
    const rules: Pick<FilterRules, 'includePatterns' | 'excludePatterns'> = {
      includePatterns: config.includePatterns,
      excludePatterns: config.excludePatterns
    };
    return evaluateRequestRules(target, rules).capture;
  }

  function safeParseJsonOrText(text: string): { value: unknown; truncated: boolean } {
    let truncated = false;
    let slice = text;
    if (text.length > MAX_BODY_CHARS) {
      slice = text.slice(0, MAX_BODY_CHARS);
      truncated = true;
    }
    const trimmed = slice.trim();
    if (
      !truncated &&
      ((trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']')))
    ) {
      try {
        return { value: JSON.parse(trimmed), truncated: false };
      } catch {
        // fallback to text
      }
    }
    return {
      value: truncated ? `${slice}\n... [响应体超过 1MB，已截断]` : slice,
      truncated
    };
  }

  function normalizeRequestBody(body: unknown): unknown {
    if (body === null || body === undefined) return null;
    if (typeof body === 'string') {
      const trimmed = body.trim();
      if (!trimmed) return null;
      if (
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ) {
        try {
          return JSON.parse(trimmed);
        } catch {
          return trimmed.slice(0, MAX_BODY_CHARS);
        }
      }
      // 尝试识别 application/x-www-form-urlencoded
      if (trimmed.includes('=') && !trimmed.includes('\n') && !trimmed.startsWith('<')) {
        try {
          const sp = new URLSearchParams(trimmed);
          const obj: Record<string, string> = {};
          let count = 0;
          sp.forEach((v, k) => {
            obj[k] = v;
            count++;
          });
          if (count > 0) return obj;
        } catch {
          // ignore
        }
      }
      return trimmed.slice(0, MAX_BODY_CHARS);
    }
    if (body instanceof URLSearchParams) {
      const obj: Record<string, unknown> = {};
      body.forEach((v, k) => {
        obj[k] = v;
      });
      return obj;
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const obj: Record<string, unknown> = {};
      body.forEach((v, k) => {
        if (typeof File !== 'undefined' && v instanceof File) {
          obj[k] = `[File: ${v.name} (${v.size} bytes)]`;
        } else {
          obj[k] = v;
        }
      });
      return obj;
    }
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      return `[Blob: ${body.type || 'unknown'} (${body.size} bytes)]`;
    }
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      return `[Binary (${body.byteLength} bytes)]`;
    }
    return String(body);
  }

  function extractHeadersMap(headersInit?: HeadersInit): Record<string, string> {
    const out: Record<string, string> = {};
    if (!headersInit) return out;
    try {
      if (headersInit instanceof Headers) {
        headersInit.forEach((v, k) => {
          out[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(headersInit)) {
        for (const [k, v] of headersInit) {
          out[String(k).toLowerCase()] = String(v);
        }
      } else if (typeof headersInit === 'object') {
        for (const [k, v] of Object.entries(headersInit)) {
          if (v !== undefined) out[k.toLowerCase()] = String(v);
        }
      }
    } catch {
      // ignore
    }
    return out;
  }

  function emitRecord(record: CapturedPayload): void {
    if (!configReady) {
      if (earlyBuffer.length < 20) {
        earlyBuffer.push(record);
      }
      return;
    }
    if (!config.enabled) return;
    const decision = evaluateRequestRules(
      { url: record.url, host: record.host, path: record.path },
      config
    );
    if (!decision.capture) return;

    try {
      window.postMessage(
        {
          source: WINDOW_MSG_SOURCE_HOOK,
          type: 'captured',
          payload: record
        },
        '*'
      );
    } catch {
      // ignore postMessage errors
    }
  }

  // 接收 ISOLATED bridge 同步的配置
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source !== WINDOW_MSG_SOURCE_BRIDGE) return;
    if (event.data.type === 'config_update' && event.data.config) {
      config = event.data.config as HookConfig;
      configReady = true;
      clearTimeout(earlyBufferTimer);
      if (earlyBuffer.length > 0) {
        const pending = earlyBuffer;
        earlyBuffer = [];
        for (const item of pending) {
          emitRecord(item);
        }
      }
    }
  });

  // 主动向 bridge 询问一次配置
  try {
    window.postMessage({ source: WINDOW_MSG_SOURCE_HOOK, type: 'request_config' }, '*');
  } catch {
    // ignore
  }

  // ============ 1. Hook window.fetch ============
  const rawFetch = window.fetch.bind(window);
  window.fetch = function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const startTs = Date.now();
    let rawUrl = '';
    let method = 'GET';
    let requestHeaders: Record<string, string> = {};
    let requestBody: unknown = null;

    try {
      if (typeof input === 'string') {
        rawUrl = input;
      } else if (input instanceof URL) {
        rawUrl = input.href;
      } else if (input instanceof Request) {
        rawUrl = input.url;
        method = input.method || 'GET';
        requestHeaders = extractHeadersMap(input.headers);
      }
      if (init?.method) method = init.method;
      if (init?.headers) {
        requestHeaders = { ...requestHeaders, ...extractHeadersMap(init.headers) };
      }
      if (init?.body !== undefined) {
        requestBody = normalizeRequestBody(init.body);
      }
    } catch {
      // 不影响正常请求
    }

    const urlInfo = rawUrl ? parseUrlInfo(rawUrl) : null;
    const shouldCapture = urlInfo ? shouldInspectTarget(urlInfo) : false;

    const promise = rawFetch(input, init);

    if (!shouldCapture || !urlInfo) {
      return promise;
    }

    // 异步旁路读取响应，绝不阻塞原 Promise 返回
    promise.then(
      (response) => {
        try {
          const duration = Date.now() - startTs;
          const responseHeaders: Record<string, string> = {};
          response.headers.forEach((v, k) => {
            responseHeaders[k.toLowerCase()] = v;
          });

          const contentType = responseHeaders['content-type'] || '';
          const finalize = (responseBody: unknown, truncated = false) => {
            const traceId = extractTraceId(responseHeaders, responseBody);
            const bizError = detectBizError(response.status, responseBody);
            emitRecord({
              id: makeId(),
              pageUrl: window.location.href,
              pageHost: window.location.host,
              source: 'fetch',
              timestamp: startTs,
              duration,
              method: method.toUpperCase(),
              url: urlInfo.url,
              host: urlInfo.host,
              path: urlInfo.path,
              status: response.status,
              statusText: response.statusText,
              bizError,
              traceId,
              query: urlInfo.query,
              requestHeaders,
              requestBody,
              responseHeaders,
              responseBody,
              truncated
            });
          };

          if (response.type === 'opaque' || response.status === 204) {
            finalize(null);
            return;
          }
          if (contentType && SKIP_CONTENT_TYPE_RE.test(contentType)) {
            finalize(`[已跳过非文本响应: ${contentType}]`);
            return;
          }

          response
            .clone()
            .text()
            .then((text) => {
              const parsed = safeParseJsonOrText(text);
              finalize(parsed.value, parsed.truncated);
            })
            .catch(() => {
              finalize('[响应体读取失败]');
            });
        } catch {
          // ignore
        }
      },
      (err) => {
        try {
          const duration = Date.now() - startTs;
          emitRecord({
            id: makeId(),
            pageUrl: window.location.href,
            pageHost: window.location.host,
            source: 'fetch',
            timestamp: startTs,
            duration,
            method: method.toUpperCase(),
            url: urlInfo.url,
            host: urlInfo.host,
            path: urlInfo.path,
            status: 0,
            networkError: err instanceof Error ? err.message : String(err),
            bizError: true,
            query: urlInfo.query,
            requestHeaders,
            requestBody,
            responseHeaders: {},
            responseBody: null
          });
        } catch {
          // ignore
        }
      }
    );

    return promise;
  };

  // ============ 2. Hook XMLHttpRequest ============
  interface XhrMeta {
    method: string;
    rawUrl: string;
    headers: Record<string, string>;
    startTs: number;
    body: unknown;
  }

  const xhrMetaMap = new WeakMap<XMLHttpRequest, XhrMeta>();
  const rawOpen = XMLHttpRequest.prototype.open;
  const rawSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const rawSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedOpen(
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ): void {
    try {
      xhrMetaMap.set(this, {
        method: (method || 'GET').toUpperCase(),
        rawUrl: typeof url === 'string' ? url : url.href,
        headers: {},
        startTs: 0,
        body: null
      });
    } catch {
      // ignore
    }
    return rawOpen.call(this, method, url, async ?? true, username ?? null, password ?? null);
  };

  XMLHttpRequest.prototype.setRequestHeader = function patchedSetHeader(
    name: string,
    value: string
  ): void {
    try {
      const meta = xhrMetaMap.get(this);
      if (meta) {
        meta.headers[name.toLowerCase()] = value;
      }
    } catch {
      // ignore
    }
    return rawSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function patchedSend(body?: Document | XMLHttpRequestBodyInit | null): void {
    try {
      const meta = xhrMetaMap.get(this);
      if (meta) {
        meta.startTs = Date.now();
        meta.body = normalizeRequestBody(body);
        const urlInfo = parseUrlInfo(meta.rawUrl);
        if (urlInfo && shouldInspectTarget(urlInfo)) {
          let emitted = false;
          const recordXhr = (networkError?: string) => {
            if (emitted) return;
            emitted = true;
            try {
              const duration = Date.now() - meta.startTs;
              const responseHeaders: Record<string, string> = {};
              const rawHeaderStr = this.getAllResponseHeaders();
              if (rawHeaderStr) {
                for (const line of rawHeaderStr.trim().split(/[\r\n]+/)) {
                  const idx = line.indexOf(':');
                  if (idx > 0) {
                    const k = line.slice(0, idx).trim().toLowerCase();
                    const v = line.slice(idx + 1).trim();
                    responseHeaders[k] = v;
                  }
                }
              }

              const contentType = responseHeaders['content-type'] || '';
              let responseBody: unknown = null;
              let truncated = false;

              if (!networkError) {
                if (contentType && SKIP_CONTENT_TYPE_RE.test(contentType)) {
                  responseBody = `[已跳过非文本响应: ${contentType}]`;
                } else if (this.responseType === '' || this.responseType === 'text') {
                  const parsed = safeParseJsonOrText(this.responseText || '');
                  responseBody = parsed.value;
                  truncated = parsed.truncated;
                } else if (this.responseType === 'json') {
                  responseBody = this.response;
                } else {
                  responseBody = `[非文本响应类型: ${this.responseType}]`;
                }
              }

              const status = networkError ? 0 : this.status;
              const traceId = extractTraceId(responseHeaders, responseBody);
              const bizError = networkError ? true : detectBizError(status, responseBody);

              emitRecord({
                id: makeId(),
                pageUrl: window.location.href,
                pageHost: window.location.host,
                source: 'xhr',
                timestamp: meta.startTs,
                duration,
                method: meta.method,
                url: urlInfo.url,
                host: urlInfo.host,
                path: urlInfo.path,
                status,
                statusText: this.statusText,
                networkError,
                bizError,
                traceId,
                query: urlInfo.query,
                requestHeaders: meta.headers,
                requestBody: meta.body,
                responseHeaders,
                responseBody,
                truncated
              });
            } catch {
              // ignore
            }
          };

          this.addEventListener('load', () => recordXhr());
          this.addEventListener('error', () => recordXhr('Network Error'));
          this.addEventListener('timeout', () => recordXhr('Request Timeout'));
          this.addEventListener('abort', () => recordXhr('Request Aborted'));
        }
      }
    } catch {
      // ignore
    }
    return rawSend.call(this, body ?? null);
  };
}
