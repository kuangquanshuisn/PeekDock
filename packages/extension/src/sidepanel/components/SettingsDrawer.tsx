import React, { useState } from 'react';
import type { ExtensionSettings } from '@peek-dock/shared';
import { RefreshCw } from 'lucide-react';

interface SettingsDrawerProps {
  settings: ExtensionSettings;
  mcpConnected: boolean;
  onChange: (next: ExtensionSettings) => void;
  onReconnectMcp: () => void;
  onClose: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  settings,
  mcpConnected,
  onChange,
  onReconnectMcp,
  onClose
}) => {
  const [wsUrlInput, setWsUrlInput] = useState(settings.mcp.wsUrl);

  const updateCopy = <K extends keyof ExtensionSettings['copy']>(
    key: K,
    value: ExtensionSettings['copy'][K]
  ) => {
    onChange({
      ...settings,
      copy: {
        ...settings.copy,
        [key]: value
      }
    });
  };

  const applyWsUrl = () => {
    const trimmed = wsUrlInput.trim();
    if (!trimmed) return;
    onChange({
      ...settings,
      mcp: {
        ...settings.mcp,
        wsUrl: trimmed
      }
    });
  };

  return (
    <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 px-3 py-3 text-xs space-y-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-800 dark:text-slate-100">复制偏好与 MCP 设置</span>
        <button
          onClick={onClose}
          className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 px-1"
        >
          收起 ✕
        </button>
      </div>

      {/* 复制选项 */}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 cursor-pointer">
          <span>URL 仅复制 Path</span>
          <input
            type="checkbox"
            checked={settings.copy.pathOnly}
            onChange={(e) => updateCopy('pathOnly', e.target.checked)}
            className="accent-blue-600"
          />
        </label>
        <label className="flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 cursor-pointer">
          <span>JSON 缩进格式化</span>
          <input
            type="checkbox"
            checked={settings.copy.prettyJson}
            onChange={(e) => updateCopy('prettyJson', e.target.checked)}
            className="accent-blue-600"
          />
        </label>
        <label className="flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 cursor-pointer">
          <span>附带状态/TraceId</span>
          <input
            type="checkbox"
            checked={settings.copy.includeMeta}
            onChange={(e) => updateCopy('includeMeta', e.target.checked)}
            className="accent-blue-600"
          />
        </label>
        <label className="flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 cursor-pointer">
          <span>敏感字段脱敏</span>
          <input
            type="checkbox"
            checked={settings.copy.maskSensitive}
            onChange={(e) => updateCopy('maskSensitive', e.target.checked)}
            className="accent-blue-600"
          />
        </label>
        <label className="col-span-2 flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 cursor-pointer">
          <span>刷新页面保留历史日志（用分割线隔开）</span>
          <input
            type="checkbox"
            checked={settings.copy.preserveLog}
            onChange={(e) => updateCopy('preserveLog', e.target.checked)}
            className="accent-blue-600"
          />
        </label>
      </div>

      {/* MCP 连接配置 */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between">
          <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={settings.mcp.enabled}
              onChange={(e) =>
                onChange({
                  ...settings,
                  mcp: { ...settings.mcp, enabled: e.target.checked }
                })
              }
              className="accent-blue-600"
            />
            启用本地 MCP 同步
          </label>
          <span
            className={
              mcpConnected
                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                : 'text-slate-400'
            }
          >
            {mcpConnected ? '● 已连接' : '○ 未连接'}
          </span>
        </div>

        <div className="flex gap-1.5">
          <input
            value={wsUrlInput}
            onChange={(e) => setWsUrlInput(e.target.value)}
            onBlur={applyWsUrl}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyWsUrl();
            }}
            placeholder="ws://127.0.0.1:27182"
            className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs focus:outline-none focus:border-blue-500"
          />
          <button
            onClick={() => {
              applyWsUrl();
              onReconnectMcp();
            }}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-500 inline-flex items-center gap-1 shrink-0"
            title="重新连接本地 MCP Server"
          >
            <RefreshCw className="w-3 h-3" /> 重连
          </button>
        </div>
      </div>
    </div>
  );
};
