// Stdio MCP surface for one fixed, synthetic example.
import {createInterface} from 'node:readline';
import {compareGuardedReuse} from './guarded_reuse_fixture.mjs';

// The March 2025 revision requires batch handling, which this server does not implement.
const protocolVersions = ['2024-11-05', '2025-06-18', '2025-11-25'];
const knownClientCapabilities = ['experimental', 'roots', 'sampling', 'elicitation', 'tasks'];
const tool = {
  name: 'compare_guarded_reuse',
  description: 'Compare ordinary and guarded callbacks for a fixed in-memory HarnessMM fixture.',
  // Intentionally empty. Real paths, commands, plans, and receipts are outside this demo.
  inputSchema: {type: 'object', additionalProperties: false},
};

let lifecycle = 'new';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function handle(request) {
  const {id, method, params} = request;
  const envelope = {jsonrpc: '2.0', id: id ?? null};
  const error = (code, message) => ({...envelope, error: {code, message}});
  const result = value => ({...envelope, result: value});

  if (request.jsonrpc !== '2.0' || typeof method !== 'string' ||
    (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id))) {
    return {...envelope, id: null, error: {code: -32600, message: 'Invalid request'}};
  }
  const validParams = params === undefined ||
    (isObject(params) && (params._meta === undefined || isObject(params._meta)));
  if (id === undefined) {
    if (method === 'notifications/initialized' && lifecycle === 'initializing' && validParams) {
      lifecycle = 'ready';
    }
    return;
  }
  if (!validParams) return error(-32602, 'Invalid parameters');

  switch (method) {
    case 'initialize':
      if (lifecycle !== 'new' || typeof params?.protocolVersion !== 'string' ||
        !isObject(params.capabilities) || knownClientCapabilities.some(key =>
          Object.hasOwn(params.capabilities, key) && !isObject(params.capabilities[key])) ||
        !isObject(params.clientInfo) ||
        typeof params.clientInfo.name !== 'string' || typeof params.clientInfo.version !== 'string') {
        return error(-32602, 'Invalid initialization');
      }
      lifecycle = 'initializing';
      return result({
        protocolVersion: protocolVersions.includes(params.protocolVersion)
          ? params.protocolVersion : protocolVersions.at(-1),
        capabilities: {tools: {}},
        serverInfo: {name: 'harnessmm-fixture', version: '1.0.0'},
      });
    case 'ping':
      return result({});
  }
  if (lifecycle !== 'ready') return error(-32002, 'Server is not initialized');

  switch (method) {
    case 'tools/list':
      if (params?.cursor !== undefined) return error(-32602, 'This tool list has no continuation cursor');
      return result({tools: [tool]});
    case 'tools/call': {
      const {name, arguments: args = {}} = params ?? {};
      if (name !== tool.name || !isObject(args) || Object.keys(args).length !== 0) {
        return error(-32602, 'Expected compare_guarded_reuse with empty arguments');
      }
      try {
        const comparison = await compareGuardedReuse();
        return result({content: [{type: 'text', text: JSON.stringify(comparison)}]});
      } catch {
        return result({isError: true, content: [{type: 'text', text: 'The synthetic fixture failed.'}]});
      }
    }
    default:
      return error(-32601, 'Method not found');
  }
}

const lines = createInterface({input: process.stdin, crlfDelay: Infinity});
const write = response => process.stdout.write(JSON.stringify(response) + '\n');

for await (const line of lines) {
  if (!line.trim()) continue;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    write({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Invalid JSON'}});
    continue;
  }
  const response = await handle(isObject(request) ? request : {});
  if (response) write(response);
}
