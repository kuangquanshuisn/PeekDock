import type { ApiRecord, ExtensionSettings } from '@peek-dock/shared';

export const STORAGE_KEY_SETTINGS = 'peek_dock_settings_v1';
export const LEGACY_STORAGE_KEY_SETTINGS = 'api_copy_settings_v1';
export const PORT_NAME_SIDEPANEL = 'peek_dock_sidepanel';

export interface ActiveTabInfo {
  tabId: number;
  url: string;
  host: string;
  title: string;
}

export type RuntimeRequest =
  | { type: 'record_captured'; payload: Omit<ApiRecord, 'tabId' | 'pinnedForAi' | 'afterRefresh'> }
  | { type: 'get_initial_state' }
  | { type: 'get_tab_records'; tabId: number }
  | { type: 'clear_tab_records'; tabId: number }
  | { type: 'toggle_pin_ai'; tabId: number; recordId: string }
  | { type: 'update_settings'; settings: ExtensionSettings }
  | { type: 'reconnect_mcp' };

export type SidePanelPushEvent =
  | {
      type: 'init_state';
      activeTab: ActiveTabInfo | null;
      records: ApiRecord[];
      settings: ExtensionSettings;
      mcpConnected: boolean;
      aiReadIds: string[];
    }
  | { type: 'active_tab_changed'; activeTab: ActiveTabInfo; records: ApiRecord[] }
  | { type: 'record_added'; tabId: number; record: ApiRecord }
  | { type: 'record_updated'; tabId: number; recordId: string; pinnedForAi: boolean }
  | { type: 'tab_records_replaced'; tabId: number; records: ApiRecord[] }
  | { type: 'settings_changed'; settings: ExtensionSettings }
  | { type: 'mcp_status'; connected: boolean }
  | { type: 'ai_read_records'; ids: string[] };
