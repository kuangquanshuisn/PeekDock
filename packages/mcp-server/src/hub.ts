import { WebSocket, WebSocketServer } from 'ws';
import type { BridgeToMcpMessage, McpToBridgeMessage } from '@peek-dock/shared';
import {
  RequestStore,
  type GetDetailInput,
  type ListRequestsInput,
  type RequestDetailResult,
  type SearchRequestsInput
} from './store.js';

export type RpcMethod = 'list_requests' | 'get_request_detail' | 'get_latest_error' | 'search_requests' | 'get_status';

interface RpcRequestPacket {
  type: 'rpc_request';
  reqId: string;
  method: RpcMethod;
  params: unknown;
}

interface RpcResponsePacket {
  type: 'rpc_response';
  reqId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface BridgeStatus {
  role: 'hub' | 'proxy';
  port: number;
  extensionConnected: boolean;
  cachedCount: number;
}

/**
 * 智能双模桥接层：
 * - 第一个启动的 MCP 进程在 127.0.0.1:<port> 成为 Hub，直接接收 Chrome 插件推送，并服务其他 IDE 窗口
 * - 后续同时启动的 MCP 进程若遇到 EADDRINUSE，自动切换为 Proxy 模式连向 Hub 转发工具调用
 */
export class ApiBridgeRuntime {
  private readonly host: string;
  private readonly port: number;
  private readonly store = new RequestStore(300);

  private role: 'hub' | 'proxy' = 'hub';
  private wss: WebSocketServer | null = null;
  private extensionClients = new Set<WebSocket>();
  private proxyClient: WebSocket | null = null;
  private pendingRpc = new Map<
    string,
    { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private rpcSeq = 1;
  private closed = false;

  constructor(port = Number(process.env.PEEK_DOCK_WS_PORT || process.env.API_COPY_WS_PORT || 27182), host = '127.0.0.1') {
    this.port = port;
    this.host = host;
  }

  async start(): Promise<'hub' | 'proxy'> {
    const startedAsHub = await this.tryStartHub();
    if (startedAsHub) {
      this.role = 'hub';
      return 'hub';
    }
    this.role = 'proxy';
    await this.connectProxy();
    return 'proxy';
  }

  private tryStartHub(): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: this.host, port: this.port });

      const onError = (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          wss.close();
          resolve(false);
        } else {
          reject(err);
        }
      };

      wss.once('error', onError);
      wss.once('listening', () => {
        wss.off('error', onError);
        this.wss = wss;
        this.bindHubHandlers(wss);
        resolve(true);
      });
    });
  }

  private bindHubHandlers(wss: WebSocketServer): void {
    wss.on('connection', (ws) => {
      ws.on('message', (raw) => {
        let msg: BridgeToMcpMessage | RpcRequestPacket;
        try {
          msg = JSON.parse(raw.toString('utf8')) as BridgeToMcpMessage | RpcRequestPacket;
        } catch {
          return;
        }

        if (msg.type === 'hello' && msg.client === 'extension') {
          this.extensionClients.add(ws);
          const welcome: McpToBridgeMessage = {
            type: 'welcome',
            role: 'hub',
            port: this.port
          };
          ws.send(JSON.stringify(welcome));
          return;
        }

        if (msg.type === 'sync_snapshot') {
          this.extensionClients.add(ws);
          this.store.replaceAll(msg.records);
          return;
        }

        if (msg.type === 'record_added') {
          this.extensionClients.add(ws);
          this.store.add(msg.record);
          return;
        }

        if (msg.type === 'record_updated') {
          this.store.updatePin(msg.id, msg.pinnedForAi);
          return;
        }

        if (msg.type === 'tab_cleared') {
          this.store.clearTab(msg.tabId);
          return;
        }

        if (msg.type === 'all_cleared') {
          this.store.clearAll();
          return;
        }

        if (msg.type === 'rpc_request') {
          try {
            const result = this.executeLocal(msg.method, msg.params);
            const res: RpcResponsePacket = {
              type: 'rpc_response',
              reqId: msg.reqId,
              ok: true,
              result
            };
            ws.send(JSON.stringify(res));
          } catch (err) {
            const res: RpcResponsePacket = {
              type: 'rpc_response',
              reqId: msg.reqId,
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            };
            ws.send(JSON.stringify(res));
          }
        }
      });

      ws.on('close', () => {
        this.extensionClients.delete(ws);
      });
    });
  }

  private notifyExtensionAiRead(ids: string[]): void {
    if (ids.length === 0) return;
    const payload: McpToBridgeMessage = { type: 'record_read_by_ai', ids };
    const text = JSON.stringify(payload);
    for (const client of this.extensionClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(text);
      }
    }
  }

  private executeLocal(method: RpcMethod, params: unknown): unknown {
    switch (method) {
      case 'list_requests':
        return this.store.list((params as ListRequestsInput) || {});
      case 'get_request_detail': {
        const detail = this.store.getDetail(params as GetDetailInput);
        if (detail) this.notifyExtensionAiRead([detail.id]);
        return detail;
      }
      case 'get_latest_error': {
        const detail = this.store.getLatestError(
          (params as { maxBodyLength?: number } | undefined)?.maxBodyLength
        );
        if (detail) this.notifyExtensionAiRead([detail.id]);
        return detail;
      }
      case 'search_requests':
        return this.store.search(params as SearchRequestsInput);
      case 'get_status':
        return {
          role: 'hub',
          port: this.port,
          extensionConnected: this.extensionClients.size > 0,
          cachedCount: this.store.size()
        } satisfies BridgeStatus;
      default:
        throw new Error(`Unknown RPC method: ${String(method)}`);
    }
  }

  private connectProxy(): Promise<void> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://${this.host}:${this.port}`);
      this.proxyClient = ws;

      const finish = () => resolve();
      ws.once('open', finish);
      ws.once('error', finish);

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as RpcResponsePacket;
          if (msg.type === 'rpc_response') {
            const pending = this.pendingRpc.get(msg.reqId);
            if (pending) {
              clearTimeout(pending.timer);
              this.pendingRpc.delete(msg.reqId);
              if (msg.ok) pending.resolve(msg.result);
              else pending.reject(new Error(msg.error || 'Hub RPC error'));
            }
          }
        } catch {
          // ignore
        }
      });

      ws.on('close', () => {
        if (this.proxyClient === ws) {
          this.proxyClient = null;
        }
        // 如果原 Hub 关闭了，自动尝试接管升级为 Hub
        if (!this.closed) {
          setTimeout(() => {
            if (!this.closed && this.role === 'proxy') {
              void this.start();
            }
          }, 1500);
        }
      });
    });
  }

  private async callRpc<T>(method: RpcMethod, params?: unknown): Promise<T> {
    if (this.role === 'hub') {
      return this.executeLocal(method, params) as T;
    }

    if (!this.proxyClient || this.proxyClient.readyState !== WebSocket.OPEN) {
      await this.connectProxy();
    }
    if (!this.proxyClient || this.proxyClient.readyState !== WebSocket.OPEN) {
      throw new Error(`无法连接到本地 PeekDock Hub (ws://${this.host}:${this.port})`);
    }

    const reqId = `rpc_${Date.now()}_${this.rpcSeq++}`;
    const packet: RpcRequestPacket = {
      type: 'rpc_request',
      reqId,
      method,
      params
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpc.delete(reqId);
        reject(new Error('RPC timeout'));
      }, 5000);

      this.pendingRpc.set(reqId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      });

      this.proxyClient!.send(JSON.stringify(packet));
    });
  }

  listRequests(input: ListRequestsInput = {}) {
    return this.callRpc<ReturnType<RequestStore['list']>>('list_requests', input);
  }

  getRequestDetail(input: GetDetailInput) {
    return this.callRpc<RequestDetailResult | null>('get_request_detail', input);
  }

  getLatestError(maxBodyLength?: number) {
    return this.callRpc<RequestDetailResult | null>('get_latest_error', { maxBodyLength });
  }

  searchRequests(input: SearchRequestsInput) {
    return this.callRpc<ReturnType<RequestStore['search']>>('search_requests', input);
  }

  getStatus() {
    return this.callRpc<BridgeStatus>('get_status');
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const [, p] of this.pendingRpc) {
      clearTimeout(p.timer);
      p.reject(new Error('Bridge closed'));
    }
    this.pendingRpc.clear();
    if (this.proxyClient) {
      this.proxyClient.close();
      this.proxyClient = null;
    }
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }
  }
}
