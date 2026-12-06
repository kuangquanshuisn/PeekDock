#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ApiBridgeRuntime } from './hub.js';

const wsPort = Number(process.env.PEEK_DOCK_WS_PORT || process.env.API_COPY_WS_PORT || 27182);
const bridge = new ApiBridgeRuntime(wsPort);

const server = new McpServer({
  name: 'peekdock',
  version: '1.0.0'
});

server.tool(
  'list_requests',
  '获取用户 Chrome 浏览器 PeekDock 插件实时捕获的接口请求摘要列表（不含大体积入参出参）。当用户提到“标记的接口”、“标记的方法”、“标记的api”时，请优先调用此工具，不要让用户手动复制粘贴。拿到目标 id 后再调用 get_request_detail 获取完整 URL、入参和出参。',
  {
    keyword: z.string().optional().describe('按 URL 或路径关键字过滤，如 order/create'),
    method: z.string().optional().describe('按 HTTP 方法过滤，如 GET、POST'),
    domain: z.string().optional().describe('按接口域名或页面域名过滤'),
    status: z
      .enum(['all', 'error', 'ok'])
      .optional()
      .describe('按状态过滤：error 仅返回 HTTP>=400 或业务异常接口'),
    pinnedOnly: z
      .boolean()
      .optional()
      .describe('设为 true 时仅返回用户在侧边栏点击 🤖 标记给 AI 的接口'),
    limit: z.number().int().min(1).max(100).optional().describe('返回条数上限，默认 20')
  },
  async (args) => {
    const [items, status] = await Promise.all([
      bridge.listRequests(args),
      bridge.getStatus()
    ]);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              extensionConnected: status.extensionConnected,
              totalCached: status.cachedCount,
              count: items.length,
              items
            },
            null,
            2
          )
        }
      ]
    };
  }
);

server.tool(
  'get_request_detail',
  '根据请求 id 获取浏览器接口的完整 URL、入参（已合并 Query 与 Body）和出参 JSON（敏感字段已自动脱敏）。先通过 list_requests 或 search_requests 找到目标 id，再调用本工具读取详情。',
  {
    id: z.string().describe('请求唯一 ID，来自 list_requests 或 search_requests'),
    includeHeaders: z
      .boolean()
      .optional()
      .describe('是否附带脱敏后的请求/响应 Headers，默认 false'),
    maxBodyLength: z
      .number()
      .int()
      .min(1000)
      .max(200000)
      .optional()
      .describe('单个入参或出参最大字符数，默认 30000')
  },
  async (args) => {
    const detail = await bridge.getRequestDetail(args);
    if (!detail) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `未找到 id 为 ${args.id} 的接口记录（可能已被清空或超出缓存上限）。`
          }
        ]
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(detail, null, 2)
        }
      ]
    };
  }
);

server.tool(
  'get_latest_error',
  '直接获取浏览器中最近一条失败接口（HTTP >= 400、网络错误或命中业务错误码）的完整 URL、入参和出参。当用户说“刚才页面报错了”、“看下最新失败的接口”时直接调用此工具。',
  {
    maxBodyLength: z
      .number()
      .int()
      .min(1000)
      .max(200000)
      .optional()
      .describe('单个入参或出参最大字符数，默认 30000')
  },
  async (args) => {
    const detail = await bridge.getLatestError(args.maxBodyLength);
    if (!detail) {
      const status = await bridge.getStatus();
      return {
        content: [
          {
            type: 'text',
            text: status.extensionConnected
              ? '当前浏览器缓存中没有捕获到失败或业务异常的接口。'
              : 'PeekDock 浏览器插件尚未连接到本地 MCP Server，请确认 Chrome 侧边栏已开启 MCP 同步且对应网站已开启监听。'
          }
        ]
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(detail, null, 2)
        }
      ]
    };
  }
);

server.tool(
  'search_requests',
  '在浏览器已捕获接口的 URL、入参、出参和 TraceId 中全文检索关键字（例如按订单号、错误文案或字段值反查对应接口），返回匹配的摘要列表。',
  {
    query: z.string().min(1).describe('要检索的关键字，如单号 7310029182 或报错文案'),
    limit: z.number().int().min(1).max(100).optional().describe('返回条数上限，默认 20')
  },
  async (args) => {
    const items = await bridge.searchRequests(args);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              query: args.query,
              count: items.length,
              items
            },
            null,
            2
          )
        }
      ]
    };
  }
);

async function main() {
  const role = await bridge.start();
  console.error(`[peekdock-mcp] Started in ${role} mode on ws://127.0.0.1:${wsPort}`);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    await bridge.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[peekdock-mcp] Fatal error:', err);
  process.exit(1);
});
