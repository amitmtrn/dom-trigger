/**
 * @jest-environment node
 */
import { execFileSync, execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** run a script in a new node process, at the package root so the package resolves itself by name through `exports` */
function node(args: string[]): string {
  return execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' }).trim();
}

const EXPORTS = ['DEFAULT_PREFIX', 'DomTrigger', 'EVENT_NAME_RE', 'createDomPort', 'createEmitter', 'isEventName', 'resolveFlowModules'];

// what a consumer does on the server: import, register, start (no-op), run against an EventTarget
const SMOKE = `
  const calls = [];
  const flows = { execute: async (...args) => { calls.push(args); return {}; } };
  const target = new EventTarget();
  const trigger = new m.DomTrigger(flows, { target });
  trigger.register('a', [{ type: 'dom', event: 'a.run' }]);
  const noop = new m.DomTrigger(flows).start();
  trigger.start();
  const handled = m.createEmitter().emit(target, 'a.run', { n: 1 });
  trigger.stop();
  console.log(JSON.stringify({ exports: Object.keys(m).sort(), noop: typeof noop, handled, flowId: calls[0][0], detail: calls[0][1].detail }));
`;

describe('the built package', () => {
  beforeAll(() => {
    execSync('npm run build', { cwd: root, stdio: 'pipe' });
  }, 120_000);

  it('has every file package.json points to', () => {
    const files = [pkg.main, pkg.module, pkg.types, pkg.exports['.'].types, pkg.exports['.'].import, pkg.exports['.'].require];

    files.forEach((file) => expect(existsSync(join(root, file))).toBe(true));
    expect(JSON.parse(readFileSync(join(root, 'dist/esm/package.json'), 'utf8')).type).toBe('module');
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.sideEffects).toBe(false);
  });

  it("works with require('@codeinkit/dom-trigger')", () => {
    const out = JSON.parse(node(['-e', `const m = require('${pkg.name}');${SMOKE}`]));

    expect(out).toEqual({ exports: EXPORTS, noop: 'function', handled: true, flowId: 'a', detail: { n: 1 } });
    expect(node(['-p', `require.resolve('${pkg.name}')`])).toBe(join(root, 'dist/cjs/index.js'));
  });

  it("works with import '@codeinkit/dom-trigger'", () => {
    const out = JSON.parse(node(['--input-type=module', '-e', `const m = await import('${pkg.name}');${SMOKE}`]));

    expect(out).toEqual({ exports: EXPORTS, noop: 'function', handled: true, flowId: 'a', detail: { n: 1 } });
    expect(node(['--input-type=module', '-e', `import { DomTrigger, isEventName } from '${pkg.name}'; console.log(typeof DomTrigger, isEventName('a.b'))`])).toBe('function true');
    expect(node(['--input-type=module', '-e', `console.log(import.meta.resolve('${pkg.name}'))`])).toMatch(/dist\/esm\/index\.js$/);
  });

  it('exposes its package.json', () => {
    expect(node(['-p', `require('${pkg.name}/package.json').version`])).toBe(pkg.version);
  });

  it('imports nothing but its own files at runtime (no @codeinkit/flows, no dependency)', () => {
    for (const dir of ['dist/cjs', 'dist/esm']) {
      for (const file of ['index.js', 'dom-trigger.js', 'emitter.js', 'modules.js', 'names.js', 'types.js']) {
        const source = readFileSync(join(root, dir, file), 'utf8');
        const specifiers = [...source.matchAll(/(?:require\(|\bfrom\s+|\bimport\s+)['"]([^'"]+)['"]/g)].map((match) => match[1]);

        specifiers.forEach((specifier) => expect(specifier).toMatch(/^\.\/[a-z-]+\.js$/));
      }
    }
  });
});
