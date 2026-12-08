// Synthetic public receipts and an in-memory dispatcher. No model or shell calls.
import {compareGuardedReuse} from './guarded_reuse_fixture.mjs';

const {guarded} = await compareGuardedReuse();
console.log(JSON.stringify({
  scope: 'Synthetic controller demonstration; no benchmark or measured token savings',
  executed_actions: guarded.executed_actions,
  certified_substitutions: guarded.certificates.length,
  slow_calls_after_graph_exhaustion: guarded.slow_callbacks,
  bypassed_callbacks: guarded.certificates.map(event => event.bypassed_slow_callback_id),
}, null, 2));
