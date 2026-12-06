import React, { useState } from 'react';
import {
  formatAsCurl,
  formatPayload,
  formatRecordAll,
  formatUrlForCopy,
  getMergedRequestParams,
  maskHeaders,
  maskSensitiveData,
  type ApiRecord,
  type CopyPreferences
} from '@peek-dock/shared';
import { Ban, Bot, Check, ChevronDown, ChevronUp, ClipboardCopy, Target } from 'lucide-react';

interface RequestCardProps {
  record: ApiRecord;
  copyPrefs: CopyPreferences;
  selected: boolean;
  expanded: boolean;
  aiRead: boolean;
  onToggleSelect: () => void;
  onToggleExpand: () => void;
  onTogglePinAi: () => void;
  onQuickOnlyPrefix: () => void;
  onQuickExcludePath: () => void;
  onCopySuccess: (label: string) => void;
}

type DetailTab = 'req' | 'res' | 'headers' | 'curl';

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

export const RequestCard: React.FC<RequestCardProps> = ({
  record,
  copyPrefs,
  selected,
  expanded,
  aiRead,
  onToggleSelect,
  onToggleExpand,
  onTogglePinAi,
  onQuickOnlyPrefix,
  onQuickExcludePath,
  onCopySuccess
}) => {
  const [detailTab, setDetailTab] = useState<DetailTab>('res');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const mergedParams = getMergedRequestParams(record);
  const hasParams = mergedParams !== null;

  const writeClipboard = async (key: string, text: string, label: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    onCopySuccess(label);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1000);
  };

  const methodBadge =
    record.method === 'GET'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
      : record.method === 'DELETE'
        ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
        : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300';

  const statusBadge =
    record.status >= 400 || record.status === 0
      ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
      : record.bizError
        ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300';

  const statusText = record.networkError
    ? 'ERR'
    : record.status >= 400
      ? String(record.status)
      : record.bizError
        ? `${record.status} 异常`
        : String(record.status);

  const renderDetailContent = () => {
    if (detailTab === 'req') {
      if (!hasParams) return '// 该请求无入参';
      return formatPayload(maskSensitiveData(mergedParams, copyPrefs.maskSensitive), true);
    }
    if (detailTab === 'res') {
      if (record.networkError) return `// 网络请求失败：${record.networkError}`;
      if (record.responseBody === null || record.responseBody === undefined || record.responseBody === '') {
        return '// 响应体为空';
      }
      return formatPayload(maskSensitiveData(record.responseBody, copyPrefs.maskSensitive), true);
    }
    if (detailTab === 'headers') {
      return JSON.stringify(
        {
          requestHeaders: maskHeaders(record.requestHeaders, copyPrefs.maskSensitive),
          responseHeaders: maskHeaders(record.responseHeaders, copyPrefs.maskSensitive)
        },
        null,
        2
      );
    }
    return formatAsCurl(record, copyPrefs.maskSensitive);
  };

  return (
    <>
      {record.afterRefresh && (
        <div className="flex items-center gap-2 py-1 text-xs text-slate-400">
          <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
          <span>页面已刷新</span>
          <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
        </div>
      )}

      <div
        onClick={onToggleExpand}
        className={`rounded-lg border p-2.5 cursor-pointer transition bg-white dark:bg-slate-900 ${
          expanded
            ? 'border-blue-500 ring-1 ring-blue-500/30'
            : 'border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500'
        }`}
      >
        {/* 第一行：多选 + Method + Path + 状态 + 耗时 */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <input
              type="checkbox"
              checked={selected}
              onClick={(e) => e.stopPropagation()}
              onChange={onToggleSelect}
              className="accent-blue-600 shrink-0 cursor-pointer"
              title="勾选用于批量合并复制"
            />
            <span className={`px-1.5 py-0.5 rounded font-mono font-semibold shrink-0 ${methodBadge}`}>
              {record.method}
            </span>
            <span
              className="font-mono font-medium truncate text-slate-800 dark:text-slate-100"
              title={record.url}
            >
              {record.path}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className={`px-1.5 py-0.5 rounded font-mono ${statusBadge}`}>{statusText}</span>
            <span className="font-mono text-slate-400">{record.duration}ms</span>
          </div>
        </div>

        {/* 第二行：C 位复制按钮组 + AI 标记 */}
        <div className="mt-2 flex items-center justify-between gap-1 text-xs">
          <div className="flex items-center gap-1 flex-wrap">
            <button
              onClick={(e) =>
                writeClipboard('all', formatRecordAll(record, copyPrefs), '已复制：URL + 入参 + 出参', e)
              }
              className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium inline-flex items-center gap-1 transition"
            >
              {copiedKey === 'all' ? (
                <>
                  <Check className="w-3 h-3" /> 已复制
                </>
              ) : (
                <>
                  <ClipboardCopy className="w-3 h-3" /> 复制全部
                </>
              )}
            </button>

            <button
              onClick={(e) =>
                writeClipboard('url', formatUrlForCopy(record, copyPrefs.pathOnly), '已复制：URL', e)
              }
              className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400 transition"
            >
              {copiedKey === 'url' ? '✓' : 'URL'}
            </button>

            <button
              disabled={!hasParams}
              onClick={(e) =>
                writeClipboard(
                  'req',
                  formatPayload(maskSensitiveData(mergedParams, copyPrefs.maskSensitive), copyPrefs.prettyJson),
                  '已复制：入参',
                  e
                )
              }
              className={`px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 transition ${
                hasParams ? 'hover:border-blue-400' : 'opacity-40 cursor-not-allowed'
              }`}
            >
              {copiedKey === 'req' ? '✓' : '入参'}
            </button>

            <button
              onClick={(e) =>
                writeClipboard(
                  'res',
                  formatPayload(maskSensitiveData(record.responseBody, copyPrefs.maskSensitive), copyPrefs.prettyJson),
                  '已复制：出参',
                  e
                )
              }
              className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400 transition"
            >
              {copiedKey === 'res' ? '✓' : '出参'}
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {aiRead && (
              <span
                className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300"
                title="AI 已通过 MCP 读取此接口"
              >
                AI已读
              </span>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onTogglePinAi();
              }}
              title={record.pinnedForAi ? '已标记给 AI（MCP 可优先读取），点击取消' : '标记给 AI（MCP）'}
              className={`p-1 rounded-md border transition ${
                record.pinnedForAi
                  ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-400 hover:border-blue-400'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
            </button>
            <span className="text-slate-400 pl-0.5">
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </div>
        </div>

        {/* 展开详情区域 */}
        {expanded && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mt-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs"
          >
            <div className="font-mono text-slate-500 dark:text-slate-400 break-all bg-slate-50 dark:bg-slate-950 px-2 py-1 rounded border border-slate-200 dark:border-slate-800">
              {record.url}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1">
                {(
                  [
                    ['req', '入参'],
                    ['res', '出参'],
                    ['headers', 'Headers'],
                    ['curl', 'cURL']
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setDetailTab(key)}
                    className={`px-2 py-0.5 rounded transition ${
                      detailTab === key
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={onQuickOnlyPrefix}
                  className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline"
                  title="将此前缀加入监听白名单"
                >
                  <Target className="w-3 h-3" /> 只看此类
                </button>
                <button
                  onClick={onQuickExcludePath}
                  className="inline-flex items-center gap-0.5 text-slate-500 hover:text-rose-500"
                  title="将该 Path 加入黑名单"
                >
                  <Ban className="w-3 h-3" /> 屏蔽
                </button>
              </div>
            </div>

            <div className="relative">
              <pre className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2 font-mono text-xs leading-relaxed max-h-56 overflow-auto whitespace-pre-wrap break-words">
                {renderDetailContent()}
              </pre>
              {detailTab === 'curl' && (
                <button
                  onClick={(e) =>
                    writeClipboard('curl', formatAsCurl(record, copyPrefs.maskSensitive), '已复制：cURL 命令', e)
                  }
                  className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-blue-600 text-white text-xs hover:bg-blue-700"
                >
                  {copiedKey === 'curl' ? '✓ 已复制' : '复制 cURL'}
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-slate-400 font-mono">
              <span>{record.traceId ? `TraceId: ${record.traceId}` : `Host: ${record.host}`}</span>
              <span>
                {record.source.toUpperCase()} · {formatTime(record.timestamp)}
              </span>
            </div>
          </div>
        )}
      </div>
    </>
  );
};
