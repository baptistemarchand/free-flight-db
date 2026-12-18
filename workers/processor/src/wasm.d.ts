/** wrangler compiles a `.wasm` import to a WebAssembly.Module (its default CompiledWasm rule). */
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
