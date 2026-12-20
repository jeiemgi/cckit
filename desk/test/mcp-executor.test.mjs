// DynamicWorkerExecutor, built from the same options the Worker uses, against a fake Worker Loader: the
// loader sees globalOutbound null, and the generated sandbox module runs the client calls through the host.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { EXEC_TIMEOUT_MS, sandboxOptions } from '../src/mcp.js';

register('./cf-workers-hook.mjs', import.meta.url);
const { DynamicWorkerExecutor } = await import('@cloudflare/codemode');

// A loader whose load() records the options and runs the sandbox module in this process. The runtime is
// what really blocks fetch when globalOutbound is null; here a null option shadows fetch with a thrower.
function fakeLoader() {
  const loads = [];
  return {
    loads,
    load(options) {
      loads.push(options);
      return {
        getEntrypoint: () => ({
          async evaluate(dispatchers, connectors) {
            const source = options.modules['executor.js'].replace(
              'import { WorkerEntrypoint } from "cloudflare:workers";',
              `class WorkerEntrypoint {}\nconst setTimeout = (fn, ms) => globalThis.setTimeout(fn, ms).unref();\nconst fetch = ${options.globalOutbound === null ? '() => { throw new Error("outbound is blocked"); }' : 'globalThis.fetch'};`,
            );
            const mod = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
            return new mod.default().evaluate(dispatchers, connectors);
          },
        }),
      };
    },
  };
}

const providers = [{ name: 'codemode', fns: { cards_list: async (args) => ({ cards: [], echoed: args }) } }];

test('the executor passes globalOutbound null and the time limit to the loader', async () => {
  const loader = fakeLoader();
  const executor = new DynamicWorkerExecutor(sandboxOptions({ LOADER: loader }));
  const out = await executor.execute('async () => 1', providers);
  assert.equal(out.result, 1);
  assert.equal(loader.loads.length, 1);
  assert.equal(loader.loads[0].globalOutbound, null);
  assert.ok(loader.loads[0].modules['executor.js'].includes(`setTimeout(() => reject(new Error("Execution timed out")), ${EXEC_TIMEOUT_MS})`));
  assert.equal(loader.loads[0].env, undefined, 'nothing is bound into the sandbox');
});

test('sandbox code reaches the host only through the codemode client, and fetch throws', async () => {
  const loader = fakeLoader();
  const executor = new DynamicWorkerExecutor(sandboxOptions({ LOADER: loader }));
  const ok = await executor.execute('async () => codemode.cards_list({ status: "open" })', providers);
  assert.deepEqual(ok.result, { cards: [], echoed: { status: 'open' } });
  const net = await executor.execute("async () => { await fetch('https://example.com'); return 'reached'; }", providers);
  assert.equal(net.error, 'outbound is blocked');
});
