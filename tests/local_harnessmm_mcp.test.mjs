import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const server = fileURLToPath(new URL('../examples/local_harnessmm_mcp.mjs', import.meta.url));
const name = 'compare_guarded_reuse';
const request = (id, method, params) => ({jsonrpc: '2.0', id, method, params});
const ready = {jsonrpc: '2.0', method: 'notifications/initialized'};

function exchange(...messages) {
  const {status, stdout, stderr} = spawnSync(process.execPath, [server], {
    input: messages.map(message => JSON.stringify(message)).join('\n') + '\n',
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(status, 0, stderr);
  assert.equal(stderr, '');
  return stdout.trim().split('\n').map(line => JSON.parse(line));
}

const initialize = protocolVersion => request(1, 'initialize', {
  protocolVersion, capabilities: {}, clientInfo: {name: 'fixture-client', version: '1'},
});

for (const version of ['2024-11-05', '2025-11-25']) {
  test(`MCP ${version} runs the guarded fixture and its baseline`, () => {
    const [init, listing, run, again] = exchange(
      initialize(version), ready, request(2, 'tools/list'),
      request(3, 'tools/call', {name, arguments: {}}), request(4, 'tools/call', {name}),
    );
    assert.equal(init.result.protocolVersion, version);
    assert.deepEqual(listing.result.tools.map(tool => tool.name), [name]);
    assert.equal(listing.result.tools[0].inputSchema.additionalProperties, false);
    const result = JSON.parse(run.result.content[0].text);
    assert.deepEqual(again.result, run.result);
    assert.deepEqual(result.baseline.executed_actions, result.guarded.executed_actions);
    assert.equal(result.baseline.slow_callbacks, 4);
    assert.equal(result.guarded.slow_callbacks, 1);
    assert.deepEqual(result.guarded.certificates.map(certificate => certificate.bypassed_slow_callback_id),
      ['callback-0', 'callback-1', 'callback-2']);
    assert.ok(result.guarded.certificates.every(certificate => certificate.native_receipt_hash));
    assert.deepEqual(result.failed_guard, {slow_callbacks: 1, executed_actions: [], certificates: []});
    assert.equal(result.model_requests, 0);
  });
}

test('MCP rejects uninitialized calls, unknown tools and invalid arguments', () => {
  const replies = exchange(
    request(0, 'tools/call', {name}), initialize('2025-06-18'), ready,
    request(2, 'tools/call', {name: 'terminal'}),
    request(3, 'tools/call', {name, arguments: {command: 'anything'}}),
    request(4, 'tools/call', {name, arguments: []}),
    request(5, 'tools/call', {name, arguments: null}),
    request(6, 'ping'),
  );
  assert.deepEqual(replies.map(reply => reply.id), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(replies[0].error.code, -32002);
  for (const reply of replies.slice(2, 6)) assert.equal(reply.error.code, -32602);
  assert.deepEqual(replies[6].result, {});
});

test('malformed initialization cannot advance the MCP lifecycle', () => {
  const initial = initialize('2025-11-25');
  const replies = exchange(
    request(0, 'initialize', {protocolVersion: '2025-11-25'}),
    request(1, 'initialize', {...initial.params, capabilities: {roots: false}}),
    {...initial, id: 2, params: {...initial.params, capabilities: {future: true}}},
    {...ready, params: false},
    request(3, 'tools/list'),
    {...ready, params: {_meta: false}},
    request(4, 'tools/list'), ready,
    request(5, 'tools/list', {cursor: 7}),
    request(6, 'tools/list'),
  );
  assert.deepEqual(replies.map(reply => reply.id), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(replies[0].error.code, -32602);
  assert.equal(replies[1].error.code, -32602);
  assert.equal(replies[2].result.protocolVersion, '2025-11-25');
  assert.equal(replies[3].error.code, -32002);
  assert.equal(replies[4].error.code, -32002);
  assert.equal(replies[5].error.code, -32602);
  assert.equal(replies[6].result.tools[0].name, name);
});

test('the fixture module can be imported from stdin without writing stdout', () => {
  const {status, stdout, stderr} = spawnSync(process.execPath, ['--input-type=module', '-'], {
    input: "import './examples/guarded_reuse_fixture.mjs';",
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(status, 0, stderr);
  assert.equal(stdout, '');
});

test('the MCP server negotiates a supported version for a batch-era request', () => {
  const [reply] = exchange(initialize('2025-03-26'));
  assert.equal(reply.result.protocolVersion, '2025-11-25');
});
