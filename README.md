# PeekDock

> 轻轻一瞥，停靠在浏览器侧边的接口抓包与一键复制工具（Chrome Side Panel + 可选本地 MCP）

**PeekDock** 专为“**找到接口 → 一键复制 `URL + 入参 + 出参` → 贴去描述问题或喂给 AI**”这一高频联调场景打造。无需打开占屏的 F12 DevTools，也不必在 Headers / Payload / Response 之间反复切换。

---

## 核心特性

- **常驻 Side Panel 侧边栏**：点击插件图标或按 `Alt + Shift + C` 呼出；支持 **`📌 锁定当前 Tab`**，切去钉钉/飞书/文档粘贴时列表不跳走。
- **C 位一键复制三件套**：每条请求卡片直接提供 **`复制全部`**（`URL + 入参 + 出参`）、`URL`、`入参`、`出参`，同时支持多选合并**批量复制**与 **cURL 导出**。
- **双格式与细节偏好**：顶栏一键切换 **`纯文本`**（发群聊/提 Bug）或 **`Markdown`**（贴 AI/文档）；支持仅复制 Path、JSON 缩进格式化、自动提取状态码与 `TraceId`、自动脱敏 `Authorization / Cookie / Password`。
- **精准域名 / Path 监听过滤**：
  - **按网站开关**：默认仅对 `localhost:*`、`127.0.0.1:*` 启用，顶栏一键开启/关闭当前网站，无关网页零开销。
  - **白名单（只监听）**：支持 `*` 通配符或 `/regex/`，精准盯住目标接口域名或 Path（如 `api-fat.xxx.com/v1/order/*`）。
  - **黑名单（排除噪音）**：内置心跳、健康检查、埋点规则；卡片展开后可一键 **`🎯 只看此类`** 或 **`🚫 屏蔽`**，修改后**无需刷新页面实时生效**。
- **业务异常自动高亮**：除 HTTP `>= 400` / 网络错误外，自动识别常见业务失败响应（如 `code !== 0/200`、`success === false`）。
- **可选本地 MCP 联动（多窗口共享）**：在侧边栏给目标接口点 **`🤖`** 标记，直接在 AI 对话框里描述问题即可，由本地 MCP 自动拉取接口详情；内置 **Hub + Proxy** 协商，同时打开多个 IDE 窗口也不端口冲突。

---

## 整体架构

```text
[页面 MAIN World]        ──postMessage──▶  [Content Bridge]  ──runtime──▶  [Background SW]  ◀──Port──▶  [Side Panel UI]
(非侵入 Hook fetch/XHR)                    (按域名下发规则)                 (按 Tab 缓存 150 条)         (搜索/复制/规则)
                                                                                 │
                                                                 WebSocket (ws://127.0.0.1:27182, 可选)
                                                                                 ▼
                                                                      [Local MCP Server (Hub/Proxy)]
                                                                                 ▲ stdio
                                                                      [AI 客户端 (Antigravity / Cursor / Claude)]
```

---

## 目录结构

```text
PeekDock/
├── package.json                       # npm workspaces 根脚本
├── tsconfig.base.json                 # 共享 TypeScript 编译配置
└── packages/
    ├── shared/                        # 共享类型、通配符/正则规则引擎、格式化与脱敏逻辑
    ├── extension/                     # Chrome MV3 扩展（Vite + React + TailwindCSS + esbuild）
    │   ├── public/manifest.json       # MV3 清单（sidePanel + MAIN world 注入）
    │   ├── scripts/build.mjs          # 一键打包 Side Panel、hook.js、content.js、background.js
    │   └── src/
    │       ├── hook/main-hook.ts      # MAIN World fetch/XHR 拦截（跳过二进制与超 1MB 截断）
    │       ├── content/bridge.ts      # ISOLATED Bridge 与实时规则同步
    │       ├── background/index.ts    # Service Worker 环形缓存与 MCP WS 客户端
    │       └── sidepanel/             # Side Panel React 界面、规则抽屉与设置面板
    └── mcp-server/                    # 本地 stdio MCP Server + 多窗口 WebSocket Hub/Proxy
        └── src/
            ├── index.ts               # MCP 工具注册与 stdio 入口
            ├── hub.ts                 # Hub / Proxy 自动协商与反向 AI 已读通知
            └── store.ts               # 纯内存环形存储与脱敏查询
```

---

## 快速开始

### 1. 环境要求

- Node.js `>= 20`
- Chrome / Edge（支持 Chrome Manifest V3 Side Panel，Chrome 116+）

### 2. 安装依赖并构建

```bash
npm install
npm run build
```

构建完成后，Chrome 插件产物位于 `packages/extension/dist`，MCP Server 产物位于 `packages/mcp-server/dist/index.js`。

### 3. 加载进 Chrome 浏览器

1. 在地址栏打开 `chrome://extensions/`，开启右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择项目中的构建目录：
   ```text
   <项目路径>/packages/extension/dist
   ```
3. 打开你的开发/测试网页（**首次安装插件后请刷新一次已打开的页面**，使 `document_start` Hook 注入生效）。
4. 点击浏览器右上角 **PeekDock** 图标（或按 `Alt + Shift + C`）打开侧边栏，点击顶栏域名胶囊开启监听即可使用。

---

## 监听规则写法说明

点击侧边栏顶部 **「规则」** 即可配置，**黑名单优先于白名单**，支持同时配置多条且即时生效：

| 场景 | 规则示例 | 说明 |
| :--- | :--- | :--- |
| 只监听某接口域名 | `api-fat.internal.com` | 匹配请求 Host 包含该域名（前后端分离跨域同样生效） |
| 只监听某 Path 前缀 | `/v1/order/*` | 支持 `*` 通配符匹配任意路径片段 |
| 域名 + Path 组合 | `api-fat.internal.com/v1/fee/*` | 同时限定接口域名与路径前缀 |
| 正则匹配 | `/\/v[12]\/order\/(create\|pay)/` | 以 `/` 包裹时按不区分大小写的正则表达式解析 |
| 排除轮询/埋点噪音 | `*/heartbeat*`、`log.analytics.com/*` | 加入黑名单后，拦截层直接跳过，不读响应体 |

---

## 复制输出示例

默认点击卡片上的 **`复制全部`**（纯文本模式）：

```text
接口：POST https://api-fat.internal.com/v1/order/create?source=pc
状态：500 (128ms) | TraceId：tr-8a91e04b2c
入参：
{
  "query": {
    "source": "pc"
  },
  "body": {
    "orderId": "7310029182",
    "amount": 19900
  }
}
出参：
{
  "code": 50001,
  "msg": "账户可用余额不足"
}
```

切换到 **`MD`** 模式后会自动使用 ```` ```json ```` 代码块包裹，适合直接粘贴到文档或 AI 对话框。

---

## 可选：配置本地 MCP 联动

如果希望在 AI 客户端里**免粘贴**直接查询浏览器接口，可在 MCP 配置文件（如 Antigravity / Cursor / Claude Desktop）中加入：

```json
{
  "mcpServers": {
    "peekdock": {
      "command": "node",
      "args": ["<项目绝对路径>/packages/mcp-server/dist/index.js"]
    }
  }
}
```

> 可通过环境变量 `PEEK_DOCK_WS_PORT` 修改默认 WebSocket 端口（默认 `27182`，同时需在插件侧边栏设置中同步调整 `ws://127.0.0.1:<port>`）。

### 暴露的 MCP 工具（只读）

| 工具名 | 说明 |
| :--- | :--- |
| `list_requests` | 返回接口摘要列表（支持按 `keyword`、`method`、`domain`、`status`、`pinnedOnly` 筛选，节省上下文 Token） |
| `get_request_detail` | 按 `id` 读取完整 URL、入参、出参（默认不返回 Headers，自动脱敏并按长度上限截断） |
| `get_latest_error` | 直接返回最近一条 HTTP 失败或业务异常接口的完整信息 |
| `search_requests` | 在 URL、入参、出参和 TraceId 中全文检索（如按单号反查接口） |

### 常见对话用法

- 在侧边栏点 `🤖` 标记 1~2 条接口后，对 AI 说：*“帮我看下我标记的接口，这里算出来的金额不对，结合代码查一下原因”*
- 页面刚报错时直接说：*“刚才浏览器报错了，查下最新失败的接口并定位代码”*
- 按业务单号反查：*“查下浏览器里包含单号 `7310029182` 的接口”*

### 隐私与安全边界

1. 仅同步你在侧边栏中开启监听的网站且命中过滤规则的接口，其他网站数据不会离开浏览器。
2. 推送至本地 MCP 前自动脱敏 `Authorization`、`Cookie`、`Token`、`Password` 等敏感字段。
3. MCP 服务端仅监听本地回环地址 `127.0.0.1`，所有记录仅存内存环形队列、不落盘，进程退出即销毁。

---

## 开发与测试命令

```bash
# 构建全部包（shared + extension + mcp-server）
npm run build

# 仅构建 Chrome 插件
npm run build:extension

# 仅构建本地 MCP Server
npm run build:mcp

# 全仓 TypeScript 类型检查
npm run typecheck

# 运行单元测试与 MCP Hub/Proxy 集成测试
npm test
```
