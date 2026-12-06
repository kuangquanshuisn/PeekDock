import React, { useState } from 'react';
import type { FilterRules } from '@peek-dock/shared';
import { Plus, X } from 'lucide-react';

interface RulesDrawerProps {
  rules: FilterRules;
  currentHost: string;
  onChange: (nextRules: FilterRules) => void;
  onClose: () => void;
}

export const RulesDrawer: React.FC<RulesDrawerProps> = ({
  rules,
  currentHost,
  onChange,
  onClose
}) => {
  const [siteInput, setSiteInput] = useState('');
  const [includeInput, setIncludeInput] = useState('');
  const [excludeInput, setExcludeInput] = useState('');

  const addItem = (
    field: 'enabledSites' | 'includePatterns' | 'excludePatterns',
    raw: string,
    clear: () => void
  ) => {
    const val = raw.trim();
    if (!val) return;
    if (!rules[field].includes(val)) {
      onChange({
        ...rules,
        [field]: [...rules[field], val]
      });
    }
    clear();
  };

  const removeItem = (
    field: 'enabledSites' | 'includePatterns' | 'excludePatterns',
    idx: number
  ) => {
    const next = [...rules[field]];
    next.splice(idx, 1);
    onChange({
      ...rules,
      [field]: next
    });
  };

  return (
    <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 px-3 py-3 text-xs space-y-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          监听规则（支持 * 通配符，修改后实时生效）
        </span>
        <button
          onClick={onClose}
          className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 px-1"
        >
          收起 ✕
        </button>
      </div>

      {/* 1. 接口白名单 Include */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
          <span>🎯 只监听这些域名 / Path（留空则全抓）</span>
          {rules.includePatterns.length > 0 && (
            <button
              onClick={() => onChange({ ...rules, includePatterns: [] })}
              className="text-blue-600 dark:text-blue-400 hover:underline"
            >
              清空限定
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {rules.includePatterns.length === 0 ? (
            <span className="text-slate-400 dark:text-slate-500">
              当前不限，捕获所有未排除的 XHR / Fetch
            </span>
          ) : (
            rules.includePatterns.map((item, idx) => (
              <span
                key={item}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300 font-mono"
              >
                {item}
                <button
                  onClick={() => removeItem('includePatterns', idx)}
                  className="hover:opacity-70"
                  title="移除"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))
          )}
        </div>
        <div className="flex gap-1.5">
          <input
            value={includeInput}
            onChange={(e) => setIncludeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addItem('includePatterns', includeInput, () => setIncludeInput(''));
            }}
            placeholder="如 api.xxx.com/v1/order/* 或 /api/fee/*"
            className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs focus:outline-none focus:border-blue-500"
          />
          <button
            onClick={() => addItem('includePatterns', includeInput, () => setIncludeInput(''))}
            className="px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 inline-flex items-center gap-0.5 shrink-0"
          >
            <Plus className="w-3 h-3" /> 添加
          </button>
        </div>
      </div>

      {/* 2. 排除黑名单 Exclude */}
      <div className="space-y-1.5">
        <div className="text-slate-600 dark:text-slate-400">
          🚫 排除噪音域名 / Path（黑名单优先）
        </div>
        <div className="flex flex-wrap gap-1.5">
          {rules.excludePatterns.map((item, idx) => (
            <span
              key={item}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono"
            >
              {item}
              <button
                onClick={() => removeItem('excludePatterns', idx)}
                className="text-slate-400 hover:text-rose-500"
                title="移除"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex gap-1.5">
          <input
            value={excludeInput}
            onChange={(e) => setExcludeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addItem('excludePatterns', excludeInput, () => setExcludeInput(''));
            }}
            placeholder="如 */heartbeat* 或 log.xxx.com/*"
            className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs focus:outline-none focus:border-blue-500"
          />
          <button
            onClick={() => addItem('excludePatterns', excludeInput, () => setExcludeInput(''))}
            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-500 inline-flex items-center gap-0.5 shrink-0"
          >
            <Plus className="w-3 h-3" /> 添加
          </button>
        </div>
      </div>

      {/* 3. 开启抓包的网站范围 */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-slate-600 dark:text-slate-400">🌐 允许开启的网站列表</span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={rules.enableAllSites}
              onChange={(e) => onChange({ ...rules, enableAllSites: e.target.checked })}
              className="accent-blue-600"
            />
            全部网站生效
          </label>
        </div>

        {!rules.enableAllSites && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {rules.enabledSites.map((site, idx) => (
                <span
                  key={site}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-mono"
                >
                  {site}
                  <button
                    onClick={() => removeItem('enabledSites', idx)}
                    className="hover:opacity-70"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input
                value={siteInput}
                onChange={(e) => setSiteInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addItem('enabledSites', siteInput, () => setSiteInput(''));
                }}
                placeholder={currentHost ? `如 ${currentHost} 或 *.fat.com` : '如 localhost:* 或 *.test.com'}
                className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs focus:outline-none focus:border-blue-500"
              />
              <button
                onClick={() => addItem('enabledSites', siteInput, () => setSiteInput(''))}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-500 shrink-0"
              >
                添加
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
