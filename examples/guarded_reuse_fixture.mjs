// Synthetic public receipts and an in-memory dispatcher. No model or shell calls.
import assert from 'node:assert/strict';
import {ExecutableSubdag} from '../integrations/deepseek_harness/sar_v2.mjs';

const policy = {version: 6, enabled: true, maximum_candidates: 16,
  maximum_fast_steps: 8, maximum_public_bytes: 65536};
const tool = {name: 'terminal', parameters: {type: 'object',
  properties: {command: {type: 'string'}}, required: ['command'],
  additionalProperties: false}};
const commands = ['compile example.py', 'test example.py', 'report example.py'];
const model = 'synthetic-no-provider';

// A slow actor would author these literal actions before the root tool call.
const nodes = commands.map((command, index) => ({
  candidate_id: 'ABC'[index], predecessor_id: index ? 'ABC'[index - 1] : 'root',
  tool: 'terminal', arguments: {command}, guard: {return_code: 0},
  required_receipt_fields: ['return_code'],
  expected_local_cost: {selector_upper_tokens: 8192}, dependency_ids: [],
}));
const rootCall = {type: 'tool-call', id: 'root-call', name: 'terminal',
  arguments: JSON.stringify({command: 'prepare example.py'})};
const authorMessage = {role: 'assistant', content: [
  {type: 'text', text: `<CHISEL_PLAN>${JSON.stringify({candidates: nodes})}</CHISEL_PLAN>`},
  rootCall,
]};
const receipt = (callId, returnCode) => ({role: 'tool', toolCallId: callId, content: [
  {type: 'text', text: JSON.stringify({return_code: returnCode, stdout: 'OK', stderr: null})},
]});

function dispatch(executed, callId, args) {
  // Fixture strings only. They are labels for in-memory operations.
  assert.equal(args.command, commands[executed.length]);
  executed.push(args);
  return receipt(callId, 0);
}

function runBaseline() {
  let previous = receipt(rootCall.id, 0);
  let slowCallbacks = 0;
  const executed = [];
  const decide = prior => {
    slowCallbacks += 1;
    if (JSON.parse(prior.content[0].text).return_code === 0) return commands[executed.length];
  };
  for (let command = decide(previous); command !== undefined; command = decide(previous)) {
    previous = dispatch(executed, `baseline-${executed.length}`, {command});
  }
  return {executed_actions: executed, slow_callbacks: slowCallbacks};
}

async function runGuarded(rootReturnCode) {
  const events = [];
  const executed = [];
  let slowCallbacks = 0;
  const controller = new ExecutableSubdag({policy, model,
    record: event => events.push(event),
    request: () => {throw new Error('This deterministic example needs no selector call');},
  });
  // Synthetic prior used only to exercise the declared admission rule.
  controller.slowTokens = 40000;
  const options = {model, tools: [tool], messages: [
    {role: 'user', content: [{type: 'text', text: 'Compile, test and report the example.'}]},
    authorMessage, receipt(rootCall.id, rootReturnCode),
  ]};
  const originalSlowStream = async function* () {slowCallbacks += 1;};

  for (let index = 0; index <= nodes.length; index += 1) {
    let call;
    const callbackId = index === nodes.length ? 'after-exhaustion' : `callback-${index}`;
    for await (const chunk of controller.stream(options, originalSlowStream, callbackId)) {
      if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') call = chunk.block;
    }
    if (!call) break;
    assert.ok(index < nodes.length, 'The exhausted plan must return control');
    assert.equal(call.name, tool.name);
    const args = JSON.parse(call.arguments);
    assert.deepEqual(args, nodes[index].arguments);
    const result = dispatch(executed, call.id, args);
    controller.observeTool({call_id: call.id, name: call.name, arguments: args,
      result: {observation: result.content[0].text}});
    options.messages.push({role: 'assistant', content: [call]}, result);
  }

  const certificates = events.filter(event => event.kind === 'sar/substitution-certificate');
  assert.equal(slowCallbacks, 1);
  assert.equal(certificates.length, rootReturnCode === 0 ? nodes.length : 0);
  return {executed_actions: executed, slow_callbacks: slowCallbacks, certificates};
}

export async function compareGuardedReuse() {
  const baseline = runBaseline();
  const guarded = await runGuarded(0);
  assert.deepEqual(guarded.executed_actions, baseline.executed_actions);
  return {
    scope: 'Synthetic controller comparison. Callback counts are fixture-only.',
    baseline, guarded, failed_guard: await runGuarded(1), model_requests: 0,
  };
}
