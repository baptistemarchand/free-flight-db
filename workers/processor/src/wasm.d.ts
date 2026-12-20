/** wrangler compiles a `.wasm` import to a WebAssembly.Module (its default CompiledWasm rule). */
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}

/** wrangler bundles a `.sql` import as a string (its default Text rule). */
declare module '*.sql' {
  const text: string;
  export default text;
}
