import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  derivePrefixPattern,
  formatRecordsBatch,
  isSiteEnabled,
  type ApiRecord,
  type ExtensionSettings,
  type FilterRules
} from '@peek-dock/shared';
import {
  Filter,
  Pin,
  PinOff,
  Search,
  Settings,
  Trash2
} from 'lucide-react';
import {
  PORT_NAME_SIDEPANEL,
  type ActiveTabInfo,
  type SidePanelPushEvent
} from '../shared/runtime-messages.js';
import { RequestCard } from './components/RequestCard.js';
import { RulesDrawer } from './components/RulesDrawer.js';
import { SettingsDrawer } from './components/SettingsDrawer.js';

type FilterKind = 'all' | 'error' | 'ai';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTabInfo | null>(null);
  const [lockedTab, setLockedTab] = useState(false);
  const [records, setRecords] = useState<ApiRecord[]>([]);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [mcpConnected, setMcpConnected] = useState(false);
  const [aiReadIds, setAiReadIds] = useState<Set<string>>(new Set());

  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [openDrawer, setOpenDrawer] = useState<'none' | 'rules' | 'settings'>('none');
  const [toast, setToast] = useState('');

  const lockedTabRef = useRef(lockedTab);
  const activeTabIdRef = useRef<number | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  lockedTabRef.current = lockedTab;
  activeTabIdRef.current = activeTab?.tabId ?? null;

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 1800);
  };

  useEffect(() => {
    const port = chrome.runtime.connect({ name: PORT_NAME_SIDEPANEL });

    const handleMessage = (evt: SidePanelPushEvent) => {
      if (evt.type === 'init_state') {
        setActiveTab(evt.activeTab);
        setRecords(evt.records);
        setSettings(evt.settings);
        setMcpConnected(evt.mcpConnected);
        setAiReadIds(new Set(evt.aiReadIds));
        return;
      }

      if (evt.type === 'active_tab_changed') {
        if (!lockedTabRef.current) {
          setActiveTab(evt.activeTab);
          setRecords(evt.records);
          setSelectedIds(new Set());
          setExpandedId(null);
        }
        return;
      }

      if (evt.type === 'record_added') {
        if (evt.tabId === activeTabIdRef.current) {
          setRecords((prev) => [evt.record, ...prev].slice(0, 150));
        }
        return;
      }

      if (evt.type === 'record_updated') {
        if (evt.tabId === activeTabIdRef.current) {
          setRecords((prev) =>
            prev.map((r) => (r.id === evt.recordId ? { ...r, pinnedForAi: evt.pinnedForAi } : r))
          );
        }
        return;
      }

      if (evt.type === 'tab_records_replaced') {
        if (evt.tabId === activeTabIdRef.current) {
          setRecords(evt.records);
          setSelectedIds(new Set());
          setExpandedId(null);
        }
        return;
      }

      if (evt.type === 'settings_changed') {
        setSettings(evt.settings);
        return;
      }

      if (evt.type === 'mcp_status') {
        setMcpConnected(evt.connected);
        return;
      }

      if (evt.type === 'ai_read_records') {
        setAiReadIds((prev) => {
          const next = new Set(prev);
          for (const id of evt.ids) next.add(id);
          return next;
        });
      }
    };

    port.onMessage.addListener(handleMessage);
    return () => {
      port.onMessage.removeListener(handleMessage);
      port.disconnect();
    };
  }, []);

  const persistSettings = (next: ExtensionSettings) => {
    setSettings(next);
    void chrome.runtime.sendMessage({ type: 'update_settings', settings: next });
  };

  const currentHost = activeTab?.host ?? '';
  const currentSiteListening = useMemo(
    () => (currentHost ? isSiteEnabled(currentHost, settings.rules) : false),
    [currentHost, settings.rules]
  );

  const toggleCurrentSite = () => {
    if (!currentHost) {
      showToast('当前页面不是可监听网页');
      return;
    }
    const rules = settings.rules;
    if (rules.enableAllSites) {
      persistSettings({
        ...settings,
        rules: { ...rules, enableAllSites: false }
      });
      showToast('已关闭全站监听，切回按域名列表控制');
      return;
    }

    if (currentSiteListening) {
      const nextSites = rules.enabledSites.filter(
        (site) => !isSiteEnabled(currentHost, { ...rules, enabledSites: [site], enableAllSites: false })
      );
      persistSettings({
        ...settings,
        rules: { ...rules, enabledSites: nextSites }
      });
      showToast(`已停止监听 ${currentHost}`);
    } else {
      persistSettings({
        ...settings,
        rules: {
          ...rules,
          enabledSites: [...rules.enabledSites, currentHost]
        }
      });
      showToast(`已开启监听 ${currentHost}`);
    }
  };

  const updateRules = (nextRules: FilterRules) => {
    persistSettings({
      ...settings,
      rules: nextRules
    });
  };

  const handleClear = () => {
    if (!activeTab) return;
    void chrome.runtime.sendMessage({ type: 'clear_tab_records', tabId: activeTab.tabId });
    setRecords([]);
    setSelectedIds(new Set());
    setExpandedId(null);
    showToast('已清空当前页请求');
  };

  const handleTogglePinAi = (recordId: string) => {
    if (!activeTab) return;
    void chrome.runtime.sendMessage({
      type: 'toggle_pin_ai',
      tabId: activeTab.tabId,
      recordId
    });
  };

  const handleQuickOnlyPrefix = (record: ApiRecord) => {
    const prefix = derivePrefixPattern(record.path, record.host);
    updateRules({
      ...settings.rules,
      includePatterns: [prefix]
    });
    showToast(`已限定仅监听 ${prefix}`);
  };

  const handleQuickExcludePath = (record: ApiRecord) => {
    const pattern = `*${record.path}`;
    if (!settings.rules.excludePatterns.includes(pattern)) {
      updateRules({
        ...settings.rules,
        excludePatterns: [...settings.rules.excludePatterns, pattern]
      });
    }
    setRecords((prev) => prev.filter((r) => r.path !== record.path));
    showToast(`已屏蔽 ${record.path}`);
  };

  const filteredRecords = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return records.filter((r) => {
      if (filterKind === 'error' && !(r.status >= 400 || r.status === 0 || r.bizError)) {
        return false;
      }
      if (filterKind === 'ai' && !r.pinnedForAi) {
        return false;
      }
      if (kw) {
        const haystack = `${r.url} ${JSON.stringify(r.query ?? '')} ${JSON.stringify(r.requestBody ?? '')} ${JSON.stringify(r.responseBody ?? '')}`.toLowerCase();
        if (!haystack.includes(kw)) return false;
      }
      return true;
    });
  }, [records, filterKind, search]);

  const errorCount = useMemo(
    () => records.filter((r) => r.status >= 400 || r.status === 0 || r.bizError).length,
    [records]
  );
  const aiCount = useMemo(() => records.filter((r) => r.pinnedForAi).length, [records]);

  const handleBatchCopy = async () => {
    const chosen = records.filter((r) => selectedIds.has(r.id)).reverse();
    if (!chosen.length) return;
    const text = formatRecordsBatch(chosen, settings.copy);
    await navigator.clipboard.writeText(text);
    showToast(`已合并复制 ${chosen.length} 条接口`);
  };

  const ruleCount = settings.rules.includePatterns.length + settings.rules.excludePatterns.length;

  return (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
      {/* 1. 顶栏 */}
      <header className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0" />
          <span className="font-semibold truncate">PeekDock</span>
          <button
            onClick={() => setOpenDrawer(openDrawer === 'settings' ? 'none' : 'settings')}
            title={mcpConnected ? '本地 MCP 已连接' : '本地 MCP 未连接（点此配置）'}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 shrink-0"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                mcpConnected ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            <span>MCP</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setOpenDrawer(openDrawer === 'rules' ? 'none' : 'rules')}
            className={`px-2 py-1 rounded border inline-flex items-center gap-1 transition ${
              openDrawer === 'rules'
                ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400'
            }`}
            title="配置监听域名 / Path 规则"
          >
            <Filter className="w-3 h-3" />
            <span>规则</span>
            <span className="font-mono text-blue-600 dark:text-blue-400">({ruleCount})</span>
          </button>

          <button
            onClick={() => {
              const next = !lockedTab;
              setLockedTab(next);
              showToast(next ? '已锁定当前标签页' : '已恢复跟随当前标签页');
            }}
            title={lockedTab ? '当前已锁定，点击恢复跟随' : '锁定当前标签页（切去聊天窗口粘贴时列表不跳走）'}
            className={`p-1.5 rounded border transition ${
              lockedTab
                ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400'
            }`}
          >
            {lockedTab ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={() => setOpenDrawer(openDrawer === 'settings' ? 'none' : 'settings')}
            title="复制偏好与 MCP 设置"
            className={`p-1.5 rounded border transition ${
              openDrawer === 'settings'
                ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={handleClear}
            title="清空当前页接口记录"
            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-rose-400 hover:text-rose-500 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* 2. 当前站点监听开关 + 纯文本/MD 快切 */}
      <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs shrink-0">
        <button
          onClick={toggleCurrentSite}
          title="点击开启或暂停当前网站的接口监听"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400 transition min-w-0"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              currentSiteListening ? 'bg-emerald-500' : 'bg-slate-400'
            }`}
          />
          <span className="font-mono truncate">
            {currentHost || '非网页标签'}
          </span>
          <span
            className={`shrink-0 font-medium ${
              currentSiteListening
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-400'
            }`}
          >
            {currentSiteListening ? '监听中' : '未开启'}
          </span>
        </button>

        <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5 shrink-0">
          <button
            onClick={() =>
              persistSettings({ ...settings, copy: { ...settings.copy, format: 'text' } })
            }
            className={`px-2 py-0.5 rounded text-xs transition ${
              settings.copy.format === 'text'
                ? 'bg-blue-600 text-white'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            纯文本
          </button>
          <button
            onClick={() =>
              persistSettings({ ...settings, copy: { ...settings.copy, format: 'markdown' } })
            }
            className={`px-2 py-0.5 rounded text-xs transition ${
              settings.copy.format === 'markdown'
                ? 'bg-blue-600 text-white'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            MD
          </button>
        </div>
      </div>

      {/* 折叠抽屉：规则 / 设置 */}
      {openDrawer === 'rules' && (
        <RulesDrawer
          rules={settings.rules}
          currentHost={currentHost}
          onChange={updateRules}
          onClose={() => setOpenDrawer('none')}
        />
      )}
      {openDrawer === 'settings' && (
        <SettingsDrawer
          settings={settings}
          mcpConnected={mcpConnected}
          onChange={persistSettings}
          onReconnectMcp={() => {
            void chrome.runtime.sendMessage({ type: 'reconnect_mcp' });
            showToast('正在尝试连接本地 MCP...');
          }}
          onClose={() => setOpenDrawer('none')}
        />
      )}

      {/* 3. 搜索与筛选栏 */}
      <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-2 text-xs shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索 URL / 入参 / 出参..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:border-blue-500 select-text"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                ['all', `全部 (${records.length})`],
                ['error', `异常 (${errorCount})`],
                ['ai', `标记 (${aiCount})`]
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilterKind(k)}
                className={`px-2 py-0.5 rounded transition ${
                  filterKind === k
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {selectedIds.size > 0 && (
            <button
              onClick={() => void handleBatchCopy()}
              className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium"
            >
              批量复制 ({selectedIds.size})
            </button>
          )}
        </div>

        {/* 白名单生效提示 */}
        {settings.rules.includePatterns.length > 0 && (
          <div className="px-2 py-1 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-300 flex items-center justify-between gap-2">
            <span className="truncate font-mono">
              🎯 仅监听：{settings.rules.includePatterns.join(', ')}
            </span>
            <button
              onClick={() => updateRules({ ...settings.rules, includePatterns: [] })}
              className="shrink-0 underline"
            >
              取消限定
            </button>
          </div>
        )}
      </div>

      {/* 4. 请求卡片列表 */}
      <main className="flex-1 overflow-y-auto p-2.5 space-y-2 select-text">
        {!currentSiteListening && records.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              当前网站 <span className="font-mono text-slate-800 dark:text-slate-200">{currentHost || '未知'}</span> 尚未开启监听（默认仅监听 localhost / 127.0.0.1，避免无关网页耗费性能）
            </div>
            {currentHost && (
              <button
                onClick={toggleCurrentSite}
                className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
              >
                立即开启监听 {currentHost}
              </button>
            )}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">
            {records.length === 0
              ? '等待页面发出 Fetch / XHR 接口请求...'
              : '没有符合筛选条件的接口记录'}
          </div>
        ) : (
          filteredRecords.map((rec) => (
            <RequestCard
              key={rec.id}
              record={rec}
              copyPrefs={settings.copy}
              selected={selectedIds.has(rec.id)}
              expanded={expandedId === rec.id}
              aiRead={aiReadIds.has(rec.id)}
              onToggleSelect={() => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(rec.id)) next.delete(rec.id);
                  else next.add(rec.id);
                  return next;
                });
              }}
              onToggleExpand={() => setExpandedId((prev) => (prev === rec.id ? null : rec.id))}
              onTogglePinAi={() => handleTogglePinAi(rec.id)}
              onQuickOnlyPrefix={() => handleQuickOnlyPrefix(rec)}
              onQuickExcludePath={() => handleQuickExcludePath(rec)}
              onCopySuccess={showToast}
            />
          ))
        )}
      </main>

      {/* 5. 底部状态栏 */}
      <footer className="px-3 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-400 shrink-0">
        <span>点击卡片展开详情 · 快捷键 Alt+Shift+C</span>
        <span className="text-emerald-600 dark:text-emerald-400 font-medium truncate max-w-[180px]">
          {toast}
        </span>
      </footer>
    </div>
  );
}
