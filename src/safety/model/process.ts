/** Runs one model in its own low-priority process: the chat server never waits for it, a
 * fault here cannot stop the chats, and ending it gives all of its memory back. It reads
 * files the manager has already verified and has no key, database or network use. */
import { readFileSync } from 'node:fs';
import { setPriority } from 'node:os';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { env, InferenceSession, Tensor } from './vendor/onnxruntime-web.mjs';
import { Tokenizer } from './tokenizer.js';
import { encodeInput, type ModelInput } from './input.js';

const [graph, weights, tokenizerFile, runtime] = process.argv.slice(2);
const answer = (message: object) => { if (process.connected) process.send!(message); };
process.on('disconnect', () => process.exit(0));
const read = (path: string) => new Uint8Array(readFileSync(path));
/** Its own function, so that nothing here still holds the file's bytes afterwards. */
function load() {
  return InferenceSession.create(read(graph), { executionProviders: ['wasm'], externalData: [{ path: 'weights.bin', data: read(weights) }] });
}
function collect() { setFlagsFromString('--expose-gc'); (runInNewContext('gc') as () => void)(); }
try {
  try { setPriority(10); } catch { /* Not allowed everywhere; only a courtesy. */ }
  env.wasm.numThreads = 1;
  env.wasm.proxy = false;
  env.wasm.wasmBinary = read(runtime);
  const session = await load();
  // The runtime has its own copy of the weights now; free ours before anything else is read.
  await new Promise(resolve => setTimeout(resolve, 0));
  collect();
  const tokenizer = new Tokenizer(JSON.parse(readFileSync(tokenizerFile, 'utf8')));
  const tensor = (values: number[]) => new Tensor('int64', BigInt64Array.from(values, BigInt), [1, values.length]);
  process.on('message', async (message: unknown) => {
    const { id, input } = message as { id: number; input: ModelInput };
    try {
      const { ids, target } = encodeInput(tokenizer, input);
      const { p } = await session.run({ input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)), target_mask: tensor(target) });
      answer({ id, p: Array.from(p.data) });
    } catch { answer({ id, failed: true }); } // Never the text or a library's message about it.
  });
  answer({ ready: true });
} catch { answer({ failed: true }); process.exitCode = 1; if (process.connected) process.disconnect(); }
