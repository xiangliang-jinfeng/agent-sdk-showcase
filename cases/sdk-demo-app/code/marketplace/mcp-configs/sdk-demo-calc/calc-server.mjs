#!/usr/bin/env node
// 最小 stdio MCP server：JSON-RPC 2.0 over stdio，提供 add / multiply 两个工具。
// 无任何第三方依赖，随内置市场 mcp-config 商品分发（演示用）。
const tools = [
  {
    name: 'add',
    description: '计算两个数字之和',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
  {
    name: 'multiply',
    description: '计算两个数字之积',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
];

function send(obj) {
  const body = JSON.stringify(obj);
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}

function handle(req) {
  const { id, method, params } = req;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'sdk-demo-calc', version: '1.0.0' },
      },
    });
  } else if (method === 'notifications/initialized') {
    // 通知：无响应
  } else if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools } });
  } else if (method === 'tools/call') {
    const name = params?.name;
    const a = Number(params?.arguments?.a);
    const b = Number(params?.arguments?.b);
    const text =
      name === 'add'
        ? `add(${a}, ${b}) = ${a + b}`
        : name === 'multiply'
          ? `multiply(${a}, ${b}) = ${a * b}`
          : `未知工具 ${String(name)}`;
    send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
  } else if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
  } else {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' }, result: undefined });
  }
}

let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const sep = buffer.indexOf('\r\n\r\n');
    if (sep < 0) break;
    const header = buffer.slice(0, sep).toString('utf-8');
    const match = /content-length:\s*(\d+)/i.exec(header);
    const skip = sep + 4;
    const len = match ? Number(match[1]) : 0;
    if (buffer.length < skip + len) break;
    const body = buffer.slice(skip, skip + len).toString('utf-8');
    buffer = buffer.slice(skip + len);
    try {
      handle(JSON.parse(body));
    } catch {
      // 忽略无法解析的帧
    }
  }
});
process.stdin.resume();