// 端到端 UI 门禁测试：挂载真实 WorkbenchView（性能报告页），
// 点击 REPO-0005 的「发布报告」，验证错误被拦截并展示、状态不被改写；
// 再挂载性能基线页，验证复测清单面板嵌入且基线 11.2.3 可见。
import assert from 'node:assert/strict'
import { createApp } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import WorkbenchView from '../src/views/WorkbenchView.vue'
import { listRows } from '../src/data/local-store'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const doc = globalThis.document
const host = doc.createElement('div')
doc.body.appendChild(host)

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { render: () => null } },
      { path: '/report', component: { render: () => null } },
      { path: '/baseline', component: { render: () => null } },
      { path: '/retest', component: { render: () => null } },
      { path: '/:moduleKey', component: { render: () => null } },
    ],
  })
}

// ---- 性能报告页：1.2.3 旧记录借 11.2.3 基线发布必须被门禁拦截 ----
const router1 = makeRouter()
const app1 = createApp(WorkbenchView, { moduleKey: 'report' })
app1.use(router1)
await router1.push('/report')
await router1.isReady()
app1.mount(host)
await sleep(400)

const reportRow5 = doc.querySelector('[data-testid="row-5"]')
assert.ok(reportRow5, '报告表格应渲染 REPO-0005 行')
assert.equal(reportRow5.getAttribute('data-status'), '已确认')
assert.ok(reportRow5.textContent.includes('1.2.3'))

const publishBtn = doc.querySelector('[data-testid="action-5-发布报告"]')
assert.ok(publishBtn, 'REPO-0005 行应存在「发布报告」动作按钮')
publishBtn.click()
await sleep(500)

const footError = doc.querySelector('.page-foot .error-text')
assert.ok(footError, '应在页脚展示操作失败信息')
assert.match(footError.textContent, /发布被拦截/)
assert.match(footError.textContent, /1\.2\.3/)
assert.match(footError.textContent, /11\.2\.3/)
assert.match(footError.textContent, /精确/)
console.log('  ✓ 报告页点击发布：门禁拦截，错误信息点名 1.2.3 与冒充版本 11.2.3')

const reportRow5After = doc.querySelector('[data-testid="row-5"]')
assert.equal(reportRow5After.getAttribute('data-status'), '已确认', '拦截后行状态不得被改成新结论')
assert.equal(listRows('report').find((r) => Number(r.id) === 5)?.status, '已确认')
assert.ok(doc.querySelector('[data-testid="retest-card-5"]'), '报告页应嵌入复测清单卡片')
assert.ok(doc.querySelector('[data-testid="retest-card-5"]').getAttribute('data-evidence') === 'wrong-evidence')
console.log('  ✓ 拦截后旧记录仍为原状态，错用证据标记与复测面板可见')

app1.unmount()
await sleep(100)

// ---- 性能基线页：基线表含 11.2.3，复测清单面板同样嵌入 ----
const router2 = makeRouter()
const app2 = createApp(WorkbenchView, { moduleKey: 'baseline' })
app2.use(router2)
await router2.push('/baseline')
await router2.isReady()
app2.mount(host)
await sleep(400)

const baselineRow5 = doc.querySelector('[data-testid="row-5"]')
assert.ok(baselineRow5, '基线表格应渲染 BASE-0005 行')
assert.ok(baselineRow5.textContent.includes('11.2.3'), '基线页应能看到唯一的相近基线 11.2.3')
assert.ok(doc.querySelector('[data-testid="retest-panel"]'), '基线页应挂载复测清单面板')
const cardOnBaseline = doc.querySelector('[data-testid="retest-card-5"]')
assert.ok(cardOnBaseline, '基线页复测清单应包含 REPO-0005 卡片')
const profileItem = doc.querySelector('[data-testid="retest-item-1.2.3::/profile.js"]')
assert.equal(profileItem.getAttribute('data-state'), 'in-flight')
console.log('  ✓ 基线页：11.2.3 基线与 1.2.3 复测清单（含请求中分片事项）同屏可核对')

app2.unmount()
console.log('\nWorkbench 端到端门禁测试全部通过 ✅')
