import {
  DEFAULT_SETTINGS,
  isSiteEnabled,
  WINDOW_MSG_SOURCE_BRIDGE,
  WINDOW_MSG_SOURCE_HOOK,
  type ExtensionSettings
} from '@peek-dock/shared';
import { STORAGE_KEY_SETTINGS } from '../shared/runtime-messages.js';

function pushConfigToMainWorld(settings: ExtensionSettings): void {
  const enabled = isSiteEnabled(window.location.host, settings.rules);
  try {
    window.postMessage(
      {
        source: WINDOW_MSG_SOURCE_BRIDGE,
        type: 'config_update',
        config: {
          enabled,
          includePatterns: settings.rules.includePatterns,
          excludePatterns: settings.rules.excludePatterns
        }
      },
      '*'
    );
  } catch {
    // ignore
  }
}

async function syncSettings(): Promise<void> {
  try {
    const res = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      ...(res[STORAGE_KEY_SETTINGS] as Partial<ExtensionSettings> | undefined),
      rules: {
        ...DEFAULT_SETTINGS.rules,
        ...(res[STORAGE_KEY_SETTINGS]?.rules ?? {})
      },
      copy: {
        ...DEFAULT_SETTINGS.copy,
        ...(res[STORAGE_KEY_SETTINGS]?.copy ?? {})
      },
      mcp: {
        ...DEFAULT_SETTINGS.mcp,
        ...(res[STORAGE_KEY_SETTINGS]?.mcp ?? {})
      }
    };
    pushConfigToMainWorld(settings);
  } catch {
    pushConfigToMainWorld(DEFAULT_SETTINGS);
  }
}

// 1. 立即同步配置到 MAIN World
void syncSettings();

// 2. 监听配置变更，无需刷新页面即可实时更新域名/Path 规则
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY_SETTINGS]) {
    void syncSettings();
  }
});

// 3. 转发 MAIN World 捕获到的接口记录给 Background
window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || !event.data) return;
  if (event.data.source !== WINDOW_MSG_SOURCE_HOOK) return;

  if (event.data.type === 'request_config') {
    void syncSettings();
    return;
  }

  if (event.data.type === 'captured' && event.data.payload) {
    try {
      void chrome.runtime.sendMessage({
        type: 'record_captured',
        payload: event.data.payload
      });
    } catch {
      // 扩展重新加载后旧页面可能抛 Extension context invalidated，静默忽略
    }
  }
});
