export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'DELETE'
  | 'PATCH'
  | 'HEAD'
  | 'OPTIONS'
  | string;

export interface ApiRecord {
  id: string;
  tabId: number;
  pageUrl: string;
  pageHost: string;
  source: 'fetch' | 'xhr';
  timestamp: number;
  duration: number;
  method: HttpMethod;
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
  pinnedForAi: boolean;
  afterRefresh?: boolean;
}

export interface ApiSummary {
  id: string;
  tabId: number;
  pageHost: string;
  timestamp: number;
  duration: number;
  method: HttpMethod;
  url: string;
  host: string;
  path: string;
  status: number;
  bizError: boolean;
  networkError?: string;
  traceId?: string;
  pinnedForAi: boolean;
  hasParams: boolean;
  reqSize: number;
  resSize: number;
}

export interface FilterRules {
  /** 允许开启抓包的网站列表（页面 host，如 localhost:* / *.fat.com），支持 * 通配符 */
  enabledSites: string[];
  /** 是否对所有网站默认启用（关闭时仅 enabledSites 生效） */
  enableAllSites: boolean;
  /** 白名单：只监听命中的请求域名或 Path，留空表示全部 */
  includePatterns: string[];
  /** 黑名单：优先排除的请求域名或 Path（心跳、埋点等） */
  excludePatterns: string[];
}

export type CopyFormatMode = 'text' | 'markdown';

export interface CopyPreferences {
  format: CopyFormatMode;
  pathOnly: boolean;
  prettyJson: boolean;
  includeMeta: boolean;
  maskSensitive: boolean;
  preserveLog: boolean;
}

export interface McpPreferences {
  enabled: boolean;
  wsUrl: string;
}

export interface ExtensionSettings {
  rules: FilterRules;
  copy: CopyPreferences;
  mcp: McpPreferences;
  maxRecordsPerTab: number;
}

export const DEFAULT_EXCLUDE_PATTERNS = [
  '*/heartbeat*',
  '*/health*',
  '*/ping',
  '*/track/*',
  '*/analytics/*',
  '*/metrics*'
];

export const DEFAULT_ENABLED_SITES = [
  'localhost:*',
  '127.0.0.1:*'
];

export const DEFAULT_SETTINGS: ExtensionSettings = {
  rules: {
    enabledSites: [...DEFAULT_ENABLED_SITES],
    enableAllSites: false,
    includePatterns: [],
    excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS]
  },
  copy: {
    format: 'text',
    pathOnly: false,
    prettyJson: true,
    includeMeta: true,
    maskSensitive: true,
    preserveLog: true
  },
  mcp: {
    enabled: true,
    wsUrl: 'ws://127.0.0.1:27182'
  },
  maxRecordsPerTab: 150
};

/** Hook 注入层与 Content Bridge 通信事件 */
export const WINDOW_MSG_SOURCE_HOOK = '__PEEK_DOCK_EXT_HOOK__';
export const WINDOW_MSG_SOURCE_BRIDGE = '__PEEK_DOCK_EXT_BRIDGE__';

/** 插件 <-> 本地 MCP Server WebSocket 协议 */
export type BridgeToMcpMessage =
  | { type: 'hello'; client: 'extension'; version: string }
  | { type: 'sync_snapshot'; records: ApiRecord[] }
  | { type: 'record_added'; record: ApiRecord }
  | { type: 'record_updated'; id: string; pinnedForAi: boolean }
  | { type: 'tab_cleared'; tabId: number }
  | { type: 'all_cleared' };

export type McpToBridgeMessage =
  | { type: 'welcome'; role: 'hub'; port: number }
  | { type: 'record_read_by_ai'; ids: string[] };
