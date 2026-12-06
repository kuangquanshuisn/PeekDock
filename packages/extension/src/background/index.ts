import {
  DEFAULT_SETTINGS,
  isSiteEnabled,
  maskHeaders,
  maskSensitiveData,
  type ApiRecord,
  type BridgeToMcpMessage,
  type ExtensionSettings,
  type McpToBridgeMessage
} from '@peek-dock/shared';
import {
  LEGACY_STORAGE_KEY_SETTINGS,
  PORT_NAME_SIDEPANEL,
  STORAGE_KEY_SETTINGS,
  type ActiveTabInfo,
  type RuntimeRequest,
  type SidePanelPushEvent
} from '../shared/runtime-messages.js';

// 每个 Tab 的请求环形缓存（最新在数组头部）
const tabRecords = new Map<number, ApiRecord[]>();
// 标记刷新后下一条请求需要展示“页面已刷新”分割线
const tabRefreshMarker = new Set<number>();
// AI 已读记录 ID
const aiReadIds = new Set<string>();
// 已连接的 Side Panel 端口
const sidePanelPorts = new Set<chrome.runtime.Port>();

const BADGE_OFF_COLOR = '#89909e';

let currentSettings: ExtensionSettings = structuredClone(DEFAULT_SETTINGS);
let settingsLoaded = false;
let settingsLoadPromise: Promise<ExtensionSettings> | null = null;
let mcpSocket: WebSocket | null = null;
let mcpConnected = false;
let mcpReconnectTimer: ReturnType<typeof setTimeout> | null = null;

function mergeSettings(raw?: Partial<ExtensionSettings>): ExtensionSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    rules: {
      ...DEFAULT_SETTINGS.rules,
      ...(raw?.rules ?? {})
    },
    copy: {
      ...DEFAULT_SETTINGS.copy,
      ...(raw?.copy ?? {})
    },
    mcp: {
      ...DEFAULT_SETTINGS.mcp,
      ...(raw?.mcp ?? {})
    }
  };
}

async function loadSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get([STORAGE_KEY_SETTINGS, LEGACY_STORAGE_KEY_SETTINGS]);
  const raw = (data[STORAGE_KEY_SETTINGS] ?? data[LEGACY_STORAGE_KEY_SETTINGS]) as
    | Partial<ExtensionSettings>
    | undefined;
  currentSettings = mergeSettings(raw);
  settingsLoaded = true;
  if (!data[STORAGE_KEY_SETTINGS] && data[LEGACY_STORAGE_KEY_SETTINGS]) {
    await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: currentSettings });
  }
  return currentSettings;
}

function ensureSettingsLoaded(): Promise<ExtensionSettings> {
  if (settingsLoaded) return Promise.resolve(currentSettings);
  if (!settingsLoadPromise) {
    settingsLoadPromise = loadSettings().finally(() => {
      settingsLoadPromise = null;
    });
  }
  return settingsLoadPromise;
}

async function saveSettings(next: ExtensionSettings): Promise<void> {
  currentSettings = mergeSettings(next);
  settingsLoaded = true;
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: currentSettings });
  broadcastToSidePanels({ type: 'settings_changed', settings: currentSettings });
  syncMcpConnection();
  void refreshAllTabBadges();
}

function broadcastToSidePanels(event: SidePanelPushEvent): void {
  for (const port of sidePanelPorts) {
    try {
      port.postMessage(event);
    } catch {
      sidePanelPorts.delete(port);
    }
  }
}

function sanitizeRecordForMcp(record: ApiRecord): ApiRecord {
  const mask = currentSettings.copy.maskSensitive;
  return {
    ...record,
    requestHeaders: maskHeaders(record.requestHeaders, mask),
    responseHeaders: maskHeaders(record.responseHeaders, mask),
    requestBody: maskSensitiveData(record.requestBody, mask),
    responseBody: maskSensitiveData(record.responseBody, mask)
  };
}

function sendToMcp(msg: BridgeToMcpMessage): void {
  if (!mcpSocket || mcpSocket.readyState !== WebSocket.OPEN) return;
  try {
    mcpSocket.send(JSON.stringify(msg));
  } catch {
    // ignore
  }
}

function getAllRecordsFlat(): ApiRecord[] {
  const all: ApiRecord[] = [];
  for (const list of tabRecords.values()) {
    all.push(...list);
  }
  all.sort((a, b) => b.timestamp - a.timestamp);
  return all.slice(0, 300);
}

function scheduleMcpReconnect(): void {
  if (mcpReconnectTimer) clearTimeout(mcpReconnectTimer);
  if (!currentSettings.mcp.enabled) return;
  mcpReconnectTimer = setTimeout(() => {
    connectMcp();
  }, 4000);
}

function disconnectMcp(): void {
  if (mcpReconnectTimer) {
    clearTimeout(mcpReconnectTimer);
    mcpReconnectTimer = null;
  }
  if (mcpSocket) {
    try {
      mcpSocket.close();
    } catch {
      // ignore
    }
    mcpSocket = null;
  }
  if (mcpConnected) {
    mcpConnected = false;
    broadcastToSidePanels({ type: 'mcp_status', connected: false });
  }
}

function connectMcp(): void {
  if (!currentSettings.mcp.enabled || !currentSettings.mcp.wsUrl) {
    disconnectMcp();
    return;
  }
  if (mcpSocket && (mcpSocket.readyState === WebSocket.OPEN || mcpSocket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    const ws = new WebSocket(currentSettings.mcp.wsUrl);
    mcpSocket = ws;

    ws.onopen = () => {
      mcpConnected = true;
      broadcastToSidePanels({ type: 'mcp_status', connected: true });
      sendToMcp({ type: 'hello', client: 'extension', version: '1.0.0' });
      sendToMcp({
        type: 'sync_snapshot',
        records: getAllRecordsFlat().map(sanitizeRecordForMcp)
      });
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as McpToBridgeMessage;
        if (msg.type === 'record_read_by_ai' && Array.isArray(msg.ids)) {
          for (const id of msg.ids) aiReadIds.add(id);
          broadcastToSidePanels({ type: 'ai_read_records', ids: msg.ids });
        }
      } catch {
        // ignore malformed message
      }
    };

    ws.onclose = () => {
      if (mcpSocket === ws) {
        mcpSocket = null;
      }
      if (mcpConnected) {
        mcpConnected = false;
        broadcastToSidePanels({ type: 'mcp_status', connected: false });
      }
      scheduleMcpReconnect();
    };

    ws.onerror = () => {
      // 静默处理未启动本地 MCP Server 时的连接错误
    };
  } catch {
    scheduleMcpReconnect();
  }
}

function syncMcpConnection(): void {
  if (!currentSettings.mcp.enabled) {
    disconnectMcp();
  } else {
    connectMcp();
  }
}

function extractTabInfo(tab?: chrome.tabs.Tab): ActiveTabInfo | null {
  if (!tab || tab.id === undefined) return null;
  const url = tab.url || '';
  let host = '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      host = parsed.host;
    }
  } catch {
    host = '';
  }
  return {
    tabId: tab.id,
    url,
    host,
    title: tab.title || ''
  };
}

async function updateTabBadge(tab?: chrome.tabs.Tab | null): Promise<void> {
  if (!tab || tab.id === undefined) return;
  await ensureSettingsLoaded();
  const tabId = tab.id;
  const info = extractTabInfo(tab);
  const enabled = Boolean(info?.host && isSiteEnabled(info.host, currentSettings.rules));

  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: enabled ? '' : 'OFF' }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_OFF_COLOR }),
    chrome.action.setTitle({
      tabId,
      title: enabled ? `PeekDock · 监听中 (${info!.host})` : 'PeekDock · 未开启监听'
    })
  ]).catch(() => {
    // 标签页可能在异步更新期间已关闭，忽略错误
  });
}

async function refreshAllTabBadges(): Promise<void> {
  await ensureSettingsLoaded();
  await Promise.all([
    chrome.action.setBadgeText({ text: 'OFF' }),
    chrome.action.setBadgeBackgroundColor({ color: BADGE_OFF_COLOR }),
    chrome.action.setTitle({ title: 'PeekDock · 未开启监听' })
  ]).catch(() => {});

  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((tab) => updateTabBadge(tab)));
  } catch {
    // ignore
  }
}

async function getCurrentActiveTab(): Promise<ActiveTabInfo | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return extractTabInfo(tab);
}

// ============ Chrome 事件初始化 ============
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void loadSettings().then(() => {
    void chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: currentSettings });
    syncMcpConnection();
    void refreshAllTabBadges();
  });
});

chrome.runtime.onStartup.addListener(() => {
  void loadSettings().then(() => {
    syncMcpConnection();
    void refreshAllTabBadges();
  });
});

// Service Worker 唤醒时加载设置并恢复连接
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
void ensureSettingsLoaded().then(() => {
  syncMcpConnection();
  void refreshAllTabBadges();
});

// Side Panel 长连接
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME_SIDEPANEL) return;
  sidePanelPorts.add(port);

  // 打开侧边栏时顺便检查一次 MCP 连接
  syncMcpConnection();

  void (async () => {
    await loadSettings();
    const activeTab = await getCurrentActiveTab();
    const records = activeTab ? tabRecords.get(activeTab.tabId) ?? [] : [];
    const initEvent: SidePanelPushEvent = {
      type: 'init_state',
      activeTab,
      records,
      settings: currentSettings,
      mcpConnected,
      aiReadIds: Array.from(aiReadIds)
    };
    try {
      port.postMessage(initEvent);
    } catch {
      sidePanelPorts.delete(port);
    }
  })();

  port.onDisconnect.addListener(() => {
    sidePanelPorts.delete(port);
  });
});

// 监听新建标签页 -> 初始化角标状态
chrome.tabs.onCreated.addListener((tab) => {
  void updateTabBadge(tab);
});

// 监听当前标签页切换 -> 通知侧边栏跟随并同步角标
chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs.get(tabId).then((tab) => {
    void updateTabBadge(tab);
    const info = extractTabInfo(tab);
    if (!info) return;
    broadcastToSidePanels({
      type: 'active_tab_changed',
      activeTab: info,
      records: tabRecords.get(tabId) ?? []
    });
  }).catch(() => {});
});

// 监听标签页刷新 / 导航
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === 'loading' || changeInfo.status === 'complete') {
    void updateTabBadge(tab);
  }
  if (changeInfo.status === 'loading' && changeInfo.url) {
    if (currentSettings.copy.preserveLog) {
      if ((tabRecords.get(tabId)?.length ?? 0) > 0) {
        tabRefreshMarker.add(tabId);
      }
    } else {
      tabRecords.set(tabId, []);
      broadcastToSidePanels({ type: 'tab_records_replaced', tabId, records: [] });
      sendToMcp({ type: 'tab_cleared', tabId });
    }
  }
  if (tab.active && (changeInfo.url || changeInfo.status === 'complete')) {
    const info = extractTabInfo(tab);
    if (info) {
      broadcastToSidePanels({
        type: 'active_tab_changed',
        activeTab: info,
        records: tabRecords.get(tabId) ?? []
      });
    }
  }
});

// 监听预渲染标签页替换 -> 同步新标签页角标
chrome.tabs.onReplaced.addListener((addedTabId) => {
  void chrome.tabs.get(addedTabId).then((tab) => updateTabBadge(tab)).catch(() => {});
});

// 监听标签页关闭 -> 释放内存
chrome.tabs.onRemoved.addListener((tabId) => {
  tabRecords.delete(tabId);
  tabRefreshMarker.delete(tabId);
  sendToMcp({ type: 'tab_cleared', tabId });
});

// 消息处理（来自 Content Bridge 和 Side Panel）
chrome.runtime.onMessage.addListener((message: RuntimeRequest, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'record_captured') {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;

    const afterRefresh = tabRefreshMarker.has(tabId);
    if (afterRefresh) {
      tabRefreshMarker.delete(tabId);
    }

    const fullRecord: ApiRecord = {
      ...message.payload,
      tabId,
      pinnedForAi: false,
      afterRefresh
    };

    const list = tabRecords.get(tabId) ?? [];
    list.unshift(fullRecord);
    const maxLen = currentSettings.maxRecordsPerTab || 150;
    if (list.length > maxLen) {
      list.length = maxLen;
    }
    tabRecords.set(tabId, list);

    broadcastToSidePanels({ type: 'record_added', tabId, record: fullRecord });
    sendToMcp({ type: 'record_added', record: sanitizeRecordForMcp(fullRecord) });
    return false;
  }

  if (message.type === 'get_tab_records') {
    sendResponse({ records: tabRecords.get(message.tabId) ?? [] });
    return false;
  }

  if (message.type === 'clear_tab_records') {
    tabRecords.set(message.tabId, []);
    tabRefreshMarker.delete(message.tabId);
    broadcastToSidePanels({ type: 'tab_records_replaced', tabId: message.tabId, records: [] });
    sendToMcp({ type: 'tab_cleared', tabId: message.tabId });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'toggle_pin_ai') {
    const list = tabRecords.get(message.tabId) ?? [];
    const target = list.find((r) => r.id === message.recordId);
    if (target) {
      target.pinnedForAi = !target.pinnedForAi;
      broadcastToSidePanels({
        type: 'record_updated',
        tabId: message.tabId,
        recordId: target.id,
        pinnedForAi: target.pinnedForAi
      });
      sendToMcp({
        type: 'record_updated',
        id: target.id,
        pinnedForAi: target.pinnedForAi
      });
      sendResponse({ ok: true, pinnedForAi: target.pinnedForAi });
    } else {
      sendResponse({ ok: false });
    }
    return false;
  }

  if (message.type === 'update_settings') {
    void saveSettings(message.settings).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'reconnect_mcp') {
    disconnectMcp();
    connectMcp();
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
