// 打包 dom-test.mjs（含真实 RetestPanel.vue 的最小 SFC 编译插件），
// 在 jsdom 全局环境中执行打包产物。
import { build } from 'esbuild'
import { JSDOM } from '/workspace/.verify-dom/node_modules/jsdom/lib/api.js'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { existsSync, statSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const projectRoot = '/workspace/frontend'
const srcRoot = `${projectRoot}/src/`
const entryName = process.argv[2] || 'dom-test'
const entryFile = `${projectRoot}/.verify/${entryName}.mjs`
const outfile = `${projectRoot}/.verify/out-${entryName}.mjs`

function resolveAlias(specifier) {
  const base = `${srcRoot}${specifier.slice(2)}`
  for (const candidate of [base, `${base}.ts`, `${base}.vue`, `${base}/index.ts`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return `${base}.ts`
}

const atAliasPlugin = {
  name: 'at-alias',
  setup(buildInstance) {
    buildInstance.onResolve({ filter: /^@\// }, (args) => ({ path: resolveAlias(args.path) }))
  },
}

const vueSfcPlugin = {
  name: 'vue-sfc-minimal',
  setup(buildInstance) {
    buildInstance.onLoad({ filter: /\.vue$/ }, (args) => {
      const filename = args.path
      const source = readFileSync(filename, 'utf8')
      const { descriptor, errors } = parse(source, { filename })
      if (errors?.length) throw errors[0]
      const id = `sfc_${Buffer.from(filename).toString('hex').slice(0, 16)}`
      const scriptResult = compileScript(descriptor, { id })
      let code = scriptResult.code ?? scriptResult.content
      code = code.replace(
        /export\s+default\s+\/\*@__PURE__\*\/_defineComponent\(\{/,
        'const __sfc__ = /*@__PURE__*/_defineComponent({',
      )
      if (descriptor.template) {
        const templateResult = compileTemplate({
          source: descriptor.template.content,
          filename,
          id,
          compilerOptions: { bindingMetadata: scriptResult.bindings },
        })
        if (templateResult.errors?.length) throw templateResult.errors[0]
        const renderCode = templateResult.code
          .replace(/export\s+function\s+render/, 'function render')
          .replace(/export\s+const\s+ssrRender[\s\S]*?\n}\n?/g, '')
        code += `\n${renderCode}\n__sfc__.render = render\n`
      }
      code += '\nexport default __sfc__\n'
      return { contents: code, loader: 'ts' }
    })
  },
}

await build({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile,
  logLevel: 'warning',
  define: {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  plugins: [atAliasPlugin, vueSfcPlugin],
})

// ---- jsdom 全局环境 ----
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1:5199/baseline',
  pretendToBeVisual: true,
})
const { window } = dom
const defineGlobal = (name, value) => {
  try {
    globalThis[name] = value
  } catch {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
}
defineGlobal('window', window)
defineGlobal('document', window.document)
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true })
for (const key of ['HTMLElement', 'HTMLAnchorElement', 'HTMLButtonElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'SVGElement', 'DocumentFragment']) {
  defineGlobal(key, window[key])
}
defineGlobal('localStorage', window.localStorage)
defineGlobal('history', window.history)
defineGlobal('location', window.location)
defineGlobal('requestAnimationFrame', (cb) => setTimeout(cb, 0))
defineGlobal('cancelAnimationFrame', (id) => clearTimeout(id))
// jsdom 不实现 blob URL 下载，桩掉下载链路中的 URL API（锚点 click 在测试内另桩）
window.URL.createObjectURL = () => 'blob:mock-download'
window.URL.revokeObjectURL = () => {}
defineGlobal('URL', window.URL)

await import(pathToFileURL(outfile).href)
