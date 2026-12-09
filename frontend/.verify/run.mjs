// 用项目自带的 esbuild 把验证脚本连同 @/ 别名打包到 .verify/out.mjs，然后由 node 执行。
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { existsSync, statSync } from 'node:fs'

const srcRoot = new URL('../src/', import.meta.url).pathname

function resolveAlias(specifier) {
  const base = `${srcRoot}${specifier.slice(2)}`
  const candidates = [base, `${base}.ts`, `${base}.vue`, `${base}/index.ts`]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return `${base}.ts`
}

const aliasPlugin = {
  name: 'at-alias',
  setup(buildInstance) {
    buildInstance.onResolve({ filter: /^@\// }, (args) => ({
      path: resolveAlias(args.path),
    }))
  },
}

await build({
  entryPoints: [new URL('./verify.ts', import.meta.url).pathname],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: new URL('./out.mjs', import.meta.url).pathname,
  plugins: [aliasPlugin],
  logLevel: 'warning',
})

await import(pathToFileURL(new URL('./out.mjs', import.meta.url).pathname).href)
