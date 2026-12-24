// The shared website code (../src/lib) mentions import.meta.env, which only exists there.
interface ImportMeta {
  readonly env: Record<string, string | undefined>;
}
