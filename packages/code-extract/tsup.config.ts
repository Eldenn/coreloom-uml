import { defineConfig } from 'tsup'

/**
 * One ESM file for Node 22+, run by the GitHub import's `EXTRACT` line in a repository sandbox
 * (`node code-extract.mjs <root> <graph.json> <map.json.gz>`). Everything is bundled in (the
 * parser, `@coreloom-uml/codemap`, zod): the sandbox installs nothing.
 */
export default defineConfig({
  entry: { 'code-extract': 'src/main.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outExtension: () => ({ js: '.mjs' }),
  clean: true,
  minify: true,
  treeshake: true,
  sourcemap: false,
  noExternal: [/.*/],
})
