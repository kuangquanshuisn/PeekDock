import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import type { ApiRecord, BridgeToMcpMessage, McpToBridgeMessage } from '@peek-dock/shared';
import { ApiBridgeRuntime } from '../hub.js';

const mockRecord: ApiRecord = {
  id: 'req_e2e_1',
  tabId: 7,
  pageUrl: 'https://admin-fat.internal.com/orders',
  pageHost: 'admin-fat.internal.com',
  source: 'fetch',
  timestamp: Date.now(),
  duration: 95,
  method: 'POST',
  url: 'https://api-fat.internal.com/v1/order/create',
  host: 'api-fat.internal.com',
  path: '/v1/order/create',
  status: 500,
  bizError: true,
  traceId: 'tr-hub-01',
  query: null,
  requestHeaders: { authorization: 'Bearer real-secret' },
  requestBody: { orderId: '7310029182' },
  responseHeaders: { 'x-trace-id': 'tr-hub-01' },
  responseBody: { code: 50001, msg: '余额不足' },
  pinnedForAi: true
};

test('Hub + Proxy multi-window sharing and extension push work end-to-end', async () => {
  const port = 27991;
  const hub = new ApiBridgeRuntime(port);
  const proxy = new ApiBridgeRuntime(port);

  const role1 = await hub.start();
  assert.equal(role1, 'hub');

  const role2 = await proxy.start();
  assert.equal(role2, 'proxy');

  // 模拟 Chrome 插件连接并推送一条接口
  const readNotifiedIds: string[] = [];
  const extWs = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>((resolve, reject) => {
    extWs.once('open', resolve);
    extWs.once('error', reject);
  });

  extWs.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8')) as McpToBridgeMessage;
    if (msg.type === 'record_read_by_ai') {
      readNotifiedIds.push(...msg.ids);
    }
  });

  const hello: BridgeToMcpMessage = { type: 'hello', client: 'extension', version: '1.0.0' };
  const added: BridgeToMcpMessage = { type: 'record_added', record: mockRecord };
  extWs.send(JSON.stringify(hello));
  extWs.send(JSON.stringify(added));

  // 等待消息落地
  await new Promise((r) => setTimeout(r, 80));

  // 通过 Proxy 进程查询 Hub 中的数据（验证多窗口共享）
  const list = await proxy.listRequests({ pinnedOnly: true });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'req_e2e_1');

  const searchRes = await proxy.searchRequests({ query: '7310029182' });
  assert.equal(searchRes.length, 1);

  const detail = await proxy.getRequestDetail({ id: 'req_e2e_1', includeHeaders: true });
  assert.ok(detail);
  assert.equal(detail.requestHeaders?.authorization, '*** (已脱敏)');
  assert.deepEqual(detail.response, { code: 50001, msg: '余额不足' });

  const latestErr = await hub.getLatestError();
  assert.ok(latestErr);
  assert.equal(latestErr.id, 'req_e2e_1');

  await new Promise((r) => setTimeout(r, 60));
  assert.ok(readNotifiedIds.includes('req_e2e_1'));

  extWs.close();
  await proxy.close();
  await hub.close();
});
