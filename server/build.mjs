import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: 'dist/index.js',
  sourcemap: true,
  // Keep real node_modules packages external; bundle our own workspace code (@krik/shared).
  packages: 'external',
  alias: { '@krik/shared': '../shared/src/index.ts' },
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
});
console.log('built dist/index.js');
