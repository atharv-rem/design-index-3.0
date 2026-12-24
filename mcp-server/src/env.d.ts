// The shared website code (../src/lib) mentions import.meta.env, which only exists there.
interface ImportMeta {
  readonly env: Record<string, string | undefined>;
}

// esbuild puts the file's bytes in the program.
declare module "*.png" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
