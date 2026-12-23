export const env: { wasm: { numThreads: number; proxy: boolean; wasmBinary: Uint8Array } };
export class Tensor { constructor(type: 'int64', data: BigInt64Array, dims: readonly number[]); readonly data: ArrayLike<number> }
export const InferenceSession: { create(graph: Uint8Array, options: { executionProviders: string[]; externalData: { path: string; data: Uint8Array }[] }): Promise<{
  run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>> }> };
