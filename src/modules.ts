/** './flows/' | 'flows/' | './flows' => 'flows' */
function normalizeModulePath(p: string): string {
  return p.replace(/^(\.\/)+/, '').replace(/\/+$/, '');
}

function commonDirectory(keys: string[]): string {
  let common: string[] | null = null;

  for (const key of keys) {
    const dirs = key.split('/').slice(0, -1);

    if (common === null) {
      common = dirs;
      continue;
    }

    let n = 0;
    while (n < common.length && n < dirs.length && common[n] === dirs[n]) n++;
    common = common.slice(0, n);
  }

  return common ? common.join('/') : '';
}

export interface ResolvedFlowModule {
  flowId: string;
  module: Record<string, unknown>;
}

/**
 * The flow modules of an eager `import.meta.glob` object with their flow ids.
 * Must stay the same algorithm as `Flows#registerModules` of @codeinkit/flows 4.0.0-alpha.1
 * (test/modules.test.ts has the parity test): modules without an array `default` are skipped.
 */
export function resolveFlowModules(modules: Record<string, unknown>, base?: string): ResolvedFlowModule[] {
  const keys = Object.keys(modules);

  for (const key of keys) {
    if (typeof modules[key] === 'function') {
      throw new TypeError(`registerModules: "${key}" is a loader function, not a module. Use import.meta.glob(pattern, { eager: true })`);
    }
  }

  const normalized = keys.map(normalizeModulePath);
  const baseDir = base !== undefined ? normalizeModulePath(base) : commonDirectory(normalized);
  const prefix = baseDir === '' ? '' : `${baseDir}/`;
  const resolved: ResolvedFlowModule[] = [];

  keys.forEach((key, index) => {
    const mod = modules[key] as Record<string, unknown> | null | undefined;

    if (!mod || !Array.isArray(mod.default)) return;

    const filePath = normalized[index];
    const relativeFilePath = filePath.indexOf(prefix) === 0 ? filePath.slice(prefix.length) : filePath;

    resolved.push({ flowId: relativeFilePath.split('.')[0], module: mod });
  });

  return resolved;
}
