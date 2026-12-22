/**
 * Privacy hook registry (FR-PRIV-03/04). Every module that owns personal data registers one export hook and one
 * erase hook from its `register()` via `ctx.privacyHooks`. The registry lives in the platform layer so modules
 * need no import of `privacy` (the SRS §3.3 dependency direction is privacy → modules); the `privacy` module
 * reads it when it runs an export or an erasure.
 */

export interface ExportFile {
  /** Path inside the ZIP, e.g. `ledger/transactions.csv`. Relative, `/`-separated, no `..`. */
  path: string;
  contentType: "application/json" | "text/csv";
  body: string | Buffer;
}

export interface ExportSection {
  name: string;
  files: ExportFile[];
}

export interface EraseContext {
  requestId: string;
  now: Date;
}

/** Counts only, never personal data (it is stored in `privacy.requests.meta`). */
export interface EraseReport {
  deleted?: Record<string, number>;
  anonymised?: Record<string, number>;
  kept?: Record<string, number>;
}

export type ExportHook = (userId: string) => Promise<ExportSection>;
export type EraseHook = (userId: string, ctx: EraseContext) => Promise<EraseReport>;

export interface PrivacyHooks {
  registerExportHook(moduleName: string, fn: ExportHook): void;
  registerEraseHook(moduleName: string, fn: EraseHook): void;
  /** In registration order. */
  exportHooks(): readonly { module: string; fn: ExportHook }[];
  eraseHooks(): readonly { module: string; fn: EraseHook }[];
}

export function createPrivacyHooks(): PrivacyHooks {
  const exportHooks = new Map<string, ExportHook>();
  const eraseHooks = new Map<string, EraseHook>();
  const add = <T>(map: Map<string, T>, kind: string, moduleName: string, fn: T) => {
    if (!/^[a-z][a-z0-9-]*$/.test(moduleName)) throw new Error(`invalid module name for ${kind} hook: ${moduleName}`);
    if (map.has(moduleName)) throw new Error(`duplicate ${kind} hook for module ${moduleName}`);
    map.set(moduleName, fn);
  };
  return {
    registerExportHook: (m, fn) => add(exportHooks, "export", m, fn),
    registerEraseHook: (m, fn) => add(eraseHooks, "erase", m, fn),
    exportHooks: () => [...exportHooks].map(([module, fn]) => ({ module, fn })),
    eraseHooks: () => [...eraseHooks].map(([module, fn]) => ({ module, fn })),
  };
}
