// 由 run-dom.mjs 打包后在 jsdom 全局环境中执行：挂载真实 RetestPanel.vue 并模拟交互。
import assert from 'node:assert/strict'
import { createApp } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import RetestPanel from '../src/components/RetestPanel.vue'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const doc = globalThis.document

const host = doc.createElement('div')
doc.body.appendChild(host)

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { render: () => null } },
    { path: '/baseline', component: { render: () => null } },
    { path: '/report', component: { render: () => null } },
    { path: '/retest', component: { render: () => null } },
  ],
})

const app = createApp(RetestPanel)
app.use(router)
await router.push('/baseline')
await router.isReady()
app.mount(host)
await sleep(250)

const panel = doc.querySelector('[data-testid="retest-panel"]')
assert.ok(panel, '复测面板应挂载')
const text = panel.textContent ?? ''
for (const expected of ['性能基线 · 复测清单', '1.2.3', '11.2.3', '图册首开', '剖面分片', '错用证据旧记录', '部分复测可继续', '报告已被下游使用']) {
  assert.ok(text.includes(expected), `面板应包含文案：${expected}`)
}
console.log('  ✓ DOM 初始渲染：标题、版本、环节、错用标记、续测结论、下游标记齐全')

const card5 = doc.querySelector('[data-testid="retest-card-5"]')
assert.ok(card5, '应渲染 REPO-0005 卡片')
assert.equal(card5.getAttribute('data-evidence'), 'wrong-evidence')
assert.equal(card5.getAttribute('data-verdict'), 'partial-continue')

const profileRow = doc.querySelector('[data-testid="retest-item-1.2.3::/profile.js"]')
assert.ok(profileRow, '应存在 1.2.3 /profile.js 事项行')
assert.equal(profileRow.getAttribute('data-state'), 'in-flight')
assert.equal(profileRow.querySelector('[data-testid="retest-item-state"]').textContent.trim(), '请求中')
const concurrent = profileRow.querySelector('[data-testid="concurrent-sample"]')
assert.ok(concurrent && concurrent.textContent.includes('11.2.3'), '应展示 11.2.3 并发样本且标注不计入')

const deskRow = doc.querySelector('[data-testid="retest-item-1.2.3::/desk.html"]')
assert.equal(deskRow.getAttribute('data-state'), 'verified')
console.log('  ✓ DOM 事项状态：图册首开已证实、剖面分片请求中、11.2.3 并发隔离可见')

// 通过表单登记一份同发行成功样本（模拟后到的真实剖面证据的手工录入路径）
const pathInput = doc.querySelector('[data-testid="sample-path"]')
const releaseInput = doc.querySelector('[data-testid="sample-release"]')
const resultSelect = doc.querySelector('[data-testid="sample-result"]')
pathInput.value = '/profile.js'
pathInput.dispatchEvent(new Event('input', { bubbles: true }))
releaseInput.value = '1.2.3'
releaseInput.dispatchEvent(new Event('input', { bubbles: true }))
resultSelect.value = 'observed-ok'
resultSelect.dispatchEvent(new Event('change', { bubbles: true }))
doc.querySelector('[data-testid="submit-sample"]').click()
await sleep(300)

const profileRowAfter = doc.querySelector('[data-testid="retest-item-1.2.3::/profile.js"]')
assert.equal(profileRowAfter.getAttribute('data-state'), 'verified', '登记同发行成功样本后事项应闭合')
assert.equal(doc.querySelector('[data-testid="retest-verdict-5"]').textContent.trim(), '复测已完成')
console.log('  ✓ DOM 表单登记样本：剖面分片闭合，结论变为复测已完成')

// 一键补录后到证据按钮在全部证实后应禁用
const lateBtn = doc.querySelector('[data-testid="late-evidence-5"]')
assert.equal(lateBtn.disabled, true, '全部事项证实后补录按钮应禁用')

// 申请新的完整复测：产生新安排与审计
doc.querySelector('[data-testid="new-full-5"]').click()
await sleep(300)
const auditText = doc.querySelector('[data-testid="audit-log"]').textContent
assert.ok(auditText.includes('申请新的完整复测'), '审计区应出现新完整复测记录')
assert.ok(doc.querySelector('[data-testid="audit-event-AUDIT-SEED-1"]'), '历史错用发布审计事件应保留渲染')
const cardAfter = doc.querySelector('[data-testid="retest-card-5"]')
assert.ok(['empty', 'waiting', 'in-progress', 'partial-continue', 'completed', 'new-full-required', 'superseded'].includes(cardAfter.getAttribute('data-verdict')))
console.log('  ✓ DOM 申请新完整复测：新安排/审计出现，历史审计保留')

// 下载旧记录按钮不应抛错（jsdom 无真实下载，桩掉锚点点击）
let clickedDownload = false
const originalClick = HTMLAnchorElement.prototype.click
HTMLAnchorElement.prototype.click = function () { clickedDownload = true }
try {
  doc.querySelector('[data-testid="download-incident-5"]').click()
  await sleep(100)
  assert.ok(clickedDownload, '点击下载旧记录应触发下载锚点')
} finally {
  HTMLAnchorElement.prototype.click = originalClick
}
console.log('  ✓ DOM 下载失败旧记录核对包触发下载')

app.unmount()
console.log('\nDOM 挂载交互冒烟全部通过 ✅')
