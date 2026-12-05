import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  detectBizError,
  derivePrefixPattern,
  evaluateRequestRules,
  extractTraceId,
  formatAsCurl,
  formatRecordAll,
  formatRecordsBatch,
  isSiteEnabled,
  type ApiRecord
} from '../index.js';

const sampleRecord: ApiRecord = {
  id: 'req_1',
  tabId: 10,
  pageUrl: 'https://admin-fat.internal.com/orders',
  pageHost: 'admin-fat.internal.com',
  source: 'fetch',
  timestamp: 1733409123456,
  duration: 128,
  method: 'POST',
  url: 'https://api-fat.internal.com/v1/order/create?source=pc',
  host: 'api-fat.internal.com',
  path: '/v1/order/create',
  status: 500,
  bizError: true,
  traceId: 'tr-123456',
  query: { source: 'pc' },
  requestHeaders: {
    'content-type': 'application/json',
    authorization: 'Bearer secret-token-123'
  },
  requestBody: { orderId: '7310029182', password: 'plain-password' },
  responseHeaders: { 'x-trace-id': 'tr-123456' },
  responseBody: { code: 50001, msg: '余额不足' },
  pinnedForAi: true
};

test('isSiteEnabled supports wildcard port and subdomain', () => {
  const rules = {
    enabledSites: ['localhost:*', '*.fat.com', 'admin.internal.com'],
    enableAllSites: false,
    includePatterns: [],
    excludePatterns: []
  };
  assert.equal(isSiteEnabled('localhost:5173', rules), true);
  assert.equal(isSiteEnabled('order.fat.com', rules), true);
  assert.equal(isSiteEnabled('admin.internal.com', rules), true);
  assert.equal(isSiteEnabled('www.google.com', rules), false);
});

test('evaluateRequestRules prioritizes exclude over include and matches host/path wildcards', () => {
  const rules = {
    includePatterns: ['api-fat.internal.com/v1/order/*', '/v1/fee/*'],
    excludePatterns: ['*/heartbeat*', 'log.analytics.com/*']
  };

  assert.equal(
    evaluateRequestRules(
      {
        url: 'https://api-fat.internal.com/v1/order/create',
        host: 'api-fat.internal.com',
        path: '/v1/order/create'
      },
      rules
    ).capture,
    true
  );

  assert.equal(
    evaluateRequestRules(
      {
        url: 'https://other.com/v1/fee/calc',
        host: 'other.com',
        path: '/v1/fee/calc'
      },
      rules
    ).capture,
    true
  );

  assert.equal(
    evaluateRequestRules(
      {
        url: 'https://api-fat.internal.com/v1/order/heartbeat',
        host: 'api-fat.internal.com',
        path: '/v1/order/heartbeat'
      },
      rules
    ).capture,
    false
  );

  assert.equal(
    evaluateRequestRules(
      {
        url: 'https://api-fat.internal.com/v1/user/profile',
        host: 'api-fat.internal.com',
        path: '/v1/user/profile'
      },
      rules
    ).capture,
    false
  );
});

test('formatRecordAll supports text, markdown, pathOnly, and masking', () => {
  const textOut = formatRecordAll(sampleRecord, {
    ...DEFAULT_SETTINGS.copy,
    format: 'text',
    pathOnly: false,
    maskSensitive: true
  });
  assert.match(textOut, /接口：POST https:\/\/api-fat\.internal\.com\/v1\/order\/create\?source=pc/);
  assert.match(textOut, /TraceId：tr-123456/);
  assert.match(textOut, /\*\*\* \(已脱敏\)/);
  assert.doesNotMatch(textOut, /plain-password/);

  const mdOut = formatRecordAll(sampleRecord, {
    ...DEFAULT_SETTINGS.copy,
    format: 'markdown',
    pathOnly: true,
    includeMeta: false
  });
  assert.match(mdOut, /\*\*接口\*\*：`POST \/v1\/order\/create`/);
  assert.match(mdOut, /```json/);
});

test('formatRecordsBatch joins multiple records cleanly', () => {
  const out = formatRecordsBatch([sampleRecord, { ...sampleRecord, id: 'req_2' }], DEFAULT_SETTINGS.copy);
  assert.match(out, /【接口 1】/);
  assert.match(out, /【接口 2】/);
});

test('formatAsCurl masks sensitive headers', () => {
  const curl = formatAsCurl(sampleRecord, true);
  assert.match(curl, /authorization: \*\*\* \(已脱敏\)/);
  assert.doesNotMatch(curl, /secret-token-123/);
});

test('extractTraceId, detectBizError, and derivePrefixPattern work as expected', () => {
  assert.equal(extractTraceId({ 'X-Trace-Id': 'abc-999' }, {}), 'abc-999');
  assert.equal(extractTraceId({}, { traceId: 'body-trace-1' }), 'body-trace-1');
  assert.equal(detectBizError(200, { code: 0 }), false);
  assert.equal(detectBizError(200, { code: 50001 }), true);
  assert.equal(detectBizError(200, { success: false }), true);
  assert.equal(detectBizError(500, { code: 0 }), true);
  assert.equal(derivePrefixPattern('/api/v1/order/create'), '/api/v1/order/*');
  assert.equal(derivePrefixPattern('/v1/fee'), '/v1/*');
});
