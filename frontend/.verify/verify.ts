import assert from 'node:assert/strict'
import {
  arriveLateEvidence,
  correctWrongEvidence,
  getRetestBoard,
  requestNewFullRetest,
} from '../src/api/retest-service'
import { createEntry, runAction } from '../src/api/local-service'
import { listRows, saveRows } from '../src/data/local-store'
import { buildChecklistCSV, buildIncidentArchive, decideRetestVerdict } from '../src/domain/retest'
import { releaseMatches, sameRelease, samePath, canonicalRelease } from '../src/domain/release'
import type { RetestArrangement, RetestItem } from '../src/domain/retest'

let passed = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    console.error(`  ✗ ${name}`)
    throw error
  }
}

console.log('— 发行身份精确匹配 —')
check('1.2.3 与 11.2.3 不是同一发行（子串包含不得冒充）', () => {
  assert.equal(sameRelease('1.2.3', '11.2.3'), false)
  assert.equal(releaseMatches('1.2.3', '11.2.3'), false)
  assert.equal(canonicalRelease('v1.2.3'), '1.2.3')
  assert.equal(sameRelease('v1.2.3', '1.2.3'), true)
})
check('历史区间写法 1.2.x 组件级兼容且不跨段误配', () => {
  assert.equal(releaseMatches('1.2.x', '1.2.0'), true)
  assert.equal(releaseMatches('1.2.x', '1.2.1'), true)
  assert.equal(releaseMatches('1.2.x', '11.2.3'), false)
  assert.equal(releaseMatches('1.2.*', '1.2.9'), true)
})
check('同路径归一化（URL/查询/尾斜杠）', () => {
  assert.equal(samePath('/profile.js', '/profile.js/'), true)
  assert.equal(samePath('https://x.example/profile.js?v=1', '/profile.js'), true)
  assert.equal(samePath('/desk.html', '/profile.js'), false)
})

console.log('— 内置事故场景看板 —')
const board0 = getRetestBoard()
const card5 = board0.cards.find((card) => card.reportId === 5)
assert.ok(card5, '应存在 REPO-0005 卡片')

check('REPO-0005 采用发行精确为 1.2.3 且标记错用证据旧记录', () => {
  assert.equal(card5!.targetRelease, '1.2.3')
  assert.equal(card5!.evidenceVerdict, 'wrong-evidence')
  assert.ok(card5!.lookalikes.some((item) => item.version === '11.2.3'))
  assert.equal(card5!.reportStatus, '已确认')
  assert.equal(card5!.arrangement?.downstreamUsed, true)
})

const deskItem = card5!.items.find((item) => item.path === '/desk.html')!
const profileItem = card5!.items.find((item) => item.path === '/profile.js' && item.release === '1.2.3')!
check('图册首开 /desk.html 的 1.2.3 样本证实事项', () => {
  assert.ok(deskItem)
  assert.equal(deskItem.state, 'verified')
  assert.ok(deskItem.matchedSamples.some((s) => s.id === 'SAMP-SEED-1'))
})
check('剖面分片 /profile.js 的 1.2.3 事项仍为请求中', () => {
  assert.equal(profileItem.state, 'in-flight')
  assert.ok(profileItem.matchedSamples.some((s) => s.id === 'SAMP-SEED-2'))
})
check('并发的 11.2.3 同路径成功样本不得闭合 1.2.3 等待事项', () => {
  assert.ok(profileItem.concurrentSamples.some((s) => s.release === '11.2.3' && s.id === 'SAMP-SEED-3'))
  assert.equal(profileItem.matchedSamples.some((s) => s.release === '11.2.3'), false)
  assert.equal(profileItem.state, 'in-flight')
})
check('早期同发行真证据支撑 → 结论为部分复测可继续', () => {
  assert.equal(card5!.retestVerdict, 'partial-continue')
  assert.match(card5!.recommendation, /继续/)
})

console.log('— 发布门禁 —')
check('对旧记录再次点「发布报告」被拦截且点名 11.2.3', () => {
  const result = runAction('report', 5, '发布报告')
  assert.equal(result.ok, false)
  assert.match(result.message, /1\.2\.3/)
  assert.match(result.message, /11\.2\.3/)
  assert.match(result.message, /精确/)
  assert.equal(listRows('report').find((r) => Number(r.id) === 5)?.status, '已确认')
  const board = getRetestBoard()
  assert.ok(board.state.audit.some((e) => e.action === '发布报告被拦截' && e.reportId === 5))
})

check('新登记 1.2.3 报告在只有 11.2.3 基线时不能发布', () => {
  const created = createEntry('report', {
    报告标题: '临时1.2.3发布核对报告',
    覆盖版本: '1.2.3',
    生成时刻: '2026-12-09',
  } as Record<string, string>)
  assert.equal(created.ok, true, created.message)
  const newId = Math.max(...listRows('report').map((r) => Number(r.id)))
  const result = runAction('report', newId, '发布报告')
  assert.equal(result.ok, false)
  assert.match(result.message, /11\.2\.3/)
})

check('真实精确发行基线与请求到位后，发布成功并回写一致的复测清单', () => {
  const baselines = listRows('baseline')
  saveRows('baseline', [
    ...baselines,
    {
      id: 6, status: '已确认', pending: false, abnormal: false,
      基线版本: '1.2.3', 测量指标: 'LCP', 基线数值: '1200',
      登记编号: 'BASE-0006', 负责人: 'ops', 生效版本: '1.2.3', 附注: '真实1.2.3基线',
    },
  ])
  const waters = listRows('waterfall')
  saveRows('waterfall', [
    ...waters,
    {
      id: 8, status: '已确认', pending: false, abnormal: false,
      请求编号: 'WATE-0008', 资源路径: '/api/gallery', 耗时毫秒: 80,
      登记编号: 'WATE-0008', 负责人: 'ops', 生效版本: '1.2.3', 附注: '图册接口实际请求',
    },
  ])
  const created = createEntry('report', {
    报告标题: '真实1.2.3发行报告',
    覆盖版本: '1.2.3',
    生成时刻: '2026-12-09',
    登记编号: 'REPO-0006',
    负责人: 'ops',
    生效版本: '1.2.3',
    附注: '精确证据齐备',
  } as Record<string, string>)
  assert.equal(created.ok, true, created.message)
  const okId = Math.max(...listRows('report').map((r) => Number(r.id)))
  const result = runAction('report', okId, '发布报告')
  assert.equal(result.ok, true, result.message)
  assert.equal(listRows('report').find((r) => Number(r.id) === okId)?.status, '已确认')

  const board = getRetestBoard()
  const card = board.cards.find((c) => c.reportId === okId)!
  assert.equal(card.evidenceVerdict, 'ok')
  assert.equal(card.targetRelease, '1.2.3')
  assert.ok(card.arrangement, '确认后应回写复测安排')
  assert.equal(card.arrangement!.release, '1.2.3')
  assert.ok(card.items.some((i) => i.path === '/api/gallery' && i.release === '1.2.3'))
  assert.ok(board.state.audit.some((e) => e.action === '确认状态回写复测清单' && e.reportId === okId))
})

console.log('— 真实同发行证据到达后的续测 —')
check('补录后到的 1.2.3 剖面证据后清单全部证实、安排完成，且旧报告状态不被改写', () => {
  const createdSamples = arriveLateEvidence(5)
  assert.ok(createdSamples.length >= 1)
  const board = getRetestBoard()
  const card = board.cards.find((c) => c.reportId === 5)!
  const profile = card.items.find((i) => i.path === '/profile.js' && i.release === '1.2.3')!
  assert.equal(profile.state, 'verified')
  assert.equal(card.counts.verified, card.counts.total)
  assert.equal(card.retestVerdict, 'completed')
  assert.equal(card.arrangement?.status, 'completed')
  // 旧记录仍是当时的「已确认」，原始审计事件时间与快照未动
  assert.equal(listRows('report').find((r) => Number(r.id) === 5)?.status, '已确认')
  const seedAudit = board.state.audit.find((e) => e.id === 'AUDIT-SEED-1')!
  assert.equal(seedAudit.at, '2026-12-08 18:02:11')
  assert.equal((seedAudit.snapshot as { status: string }).status, '已确认')
  assert.ok(board.state.audit.some((e) => e.action === '复测事项全部证实'))
})

console.log('— 新完整复测分支 —')
check('早期证据属于其他发行时判定必须申请新的完整复测', () => {
  const wrongEarlyArrangement: RetestArrangement = {
    id: 'RT-WRONG-EARLY',
    release: '1.2.3',
    issuedAt: '2026-12-09 09:00:00',
    issuedBy: 'ops',
    status: 'partial',
    downstreamUsed: false,
    earlyEvidence: { release: '11.2.3', sampleIds: ['X'], paths: ['/profile.js'], at: '2026-12-09 09:05:00' },
  }
  const items: RetestItem[] = [
    {
      key: '1.2.3::/profile.js', arrangementId: wrongEarlyArrangement.id, release: '1.2.3', path: '/profile.js',
      stage: '剖面分片', state: 'in-flight', matchedSamples: [], concurrentSamples: [], concurrentRequests: [],
    },
  ]
  const decision = decideRetestVerdict({ arrangement: wrongEarlyArrangement, items })
  assert.equal(decision.verdict, 'new-full-required')
  assert.match(decision.recommendation, /原材料/)
})

check('一键从原材料申请新完整复测会取代旧安排并留痕', () => {
  const fresh = requestNewFullRetest(5, '需要从原材料重新完整复测')
  assert.equal(fresh.release, '1.2.3')
  assert.equal(fresh.status, 'arranged')
  assert.ok(fresh.newFullRetestFor)
  const board = getRetestBoard()
  const card = board.cards.find((c) => c.reportId === 5)!
  assert.equal(card.arrangement?.id, fresh.id)
  assert.equal(card.arrangement?.status, 'arranged')
  const old = card.arrangements.find((a) => a.id === 'RT-20261209-01')!
  assert.equal(old.status, 'superseded')
  assert.ok(board.state.audit.some((e) => e.action === '申请新的完整复测'))
})

console.log('— 旧记录纠正与下载核对 —')
check('纠正错用证据：报告撤回但快照/归档/审计保留，仍可导出', () => {
  const result = correctWrongEvidence(5)
  assert.equal(result.ok, true, result.message)
  assert.equal(listRows('report').find((r) => Number(r.id) === 5)?.status, '已撤回')
  const board = getRetestBoard()
  const card = board.cards.find((c) => c.reportId === 5)!
  assert.equal(card.evidenceVerdict, 'wrong-evidence')
  assert.equal(card.remediated, true)
  assert.ok(board.state.archives.some((arc) => arc.ref === 'REPO-0005'))
  assert.ok(board.state.audit.some((e) => e.action === '纠正错用证据并撤回旧记录'))
  const csv = buildChecklistCSV(board)
  assert.match(csv.content, /基线版本|目标发行/)
  assert.ok(csv.content.includes('11.2.3'))
  assert.ok(csv.content.includes('不计入'))
  const archive = buildIncidentArchive(card)
  assert.match(archive.filename, /REPO-0005/)
  const parsed = JSON.parse(archive.content)
  assert.equal(parsed.report['登记编号'], 'REPO-0005')
  assert.equal(parsed.evidenceVerdict, 'wrong-evidence')
  assert.ok(Array.isArray(parsed.audit) && parsed.audit.length > 0)
})

console.log(`\n全部 ${passed} 组断言通过 ✅`)
