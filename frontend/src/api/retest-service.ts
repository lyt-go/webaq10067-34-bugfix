import { listRows, saveRows } from '@/data/local-store'
import {
  loadRetestState,
  resetRetestState,
  saveRetestState,
} from '@/data/retest-store'
import type { EntryRow } from '@/data/types'
import {
  buildAuditJSON,
  buildChecklistCSV,
  buildIncidentArchive,
  buildRetestBoard,
  newId,
  nowStamp,
  stageForPath,
  type AuditEvent,
  type ProductionSample,
  type RetestArrangement,
  type RetestBoard,
  type RetestState,
  type SampleStatus,
} from '@/domain/retest'
import { resolveAdoptedRelease } from '@/domain/release'

/** 读取复测看板（标准模块行 + 复测状态实时派生）。 */
export function getRetestBoard(): RetestBoard {
  const state = loadRetestState()
  return buildRetestBoard({
    reports: listRows('report'),
    baselines: listRows('baseline'),
    waterfalls: listRows('waterfall'),
    state,
  })
}

function appendAudit(state: RetestState, event: Omit<AuditEvent, 'id' | 'at'> & { at?: string }): AuditEvent {
  const full: AuditEvent = {
    id: newId('AUD'),
    at: event.at ?? nowStamp(),
    ...event,
  }
  state.audit.push(full)
  return full
}

function findReport(reportId: number | string): EntryRow {
  const id = Number(reportId)
  const row = listRows('report').find((item) => Number(item.id) === id)
  if (!row) throw new Error(`没有找到编号为 ${reportId} 的性能报告`)
  return row
}

function activeArrangementFor(state: RetestState, report: EntryRow): RetestArrangement | null {
  const reportId = Number(report.id)
  const reportNo = String(report['登记编号'] ?? '')
  const linked = state.arrangements.filter(
    (arr) => arr.reportId === reportId || (Boolean(reportNo) && arr.reportNo === reportNo),
  )
  if (!linked.length) return null
  return [...linked].sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''))[0]
}

/** 根据最新清单状态回写安排生命周期（arranged/partial/completed），并留审计。 */
function reconcileArrangementStatus(state: RetestState, reportId: number): void {
  const board = buildRetestBoard({
    reports: listRows('report'),
    baselines: listRows('baseline'),
    waterfalls: listRows('waterfall'),
    state,
  })
  const card = board.cards.find((item) => item.reportId === reportId)
  const arrangement = card?.arrangement ?? null
  if (!card || !arrangement) return
  if (card.retestVerdict === 'completed' && arrangement.status !== 'completed') {
    arrangement.status = 'completed'
    appendAudit(state, {
      actor: '复测清单',
      module: 'retest',
      action: '复测事项全部证实',
      ref: arrangement.id,
      arrangementId: arrangement.id,
      reportId,
      release: arrangement.release,
      detail: `安排 ${arrangement.id} 的 ${card.counts.total} 个同发行同路径事项全部由真实样本证实，复测完成。`,
    })
  } else if (
    card.counts.verified > 0 &&
    (arrangement.status === 'arranged' || arrangement.status === 'new-required')
  ) {
    arrangement.status = 'partial'
    appendAudit(state, {
      actor: '复测清单',
      module: 'retest',
      action: '部分事项已证实',
      ref: arrangement.id,
      arrangementId: arrangement.id,
      reportId,
      release: arrangement.release,
      detail: `安排 ${arrangement.id} 已证实 ${card.counts.verified}/${card.counts.total} 项，部分复测可继续。`,
    })
  }
}

export interface RecordSampleInput {
  reportId?: number | string
  path: string
  release: string
  stage?: string
  result?: 'observed-ok' | 'in-flight' | 'failed' | SampleStatus
  at?: string
  note?: string
  source?: ProductionSample['source']
}

/** 登记一份生产观察样本（严格携带发行与路径，绝不做相近字符串归并）。 */
export function recordSample(input: RecordSampleInput): ProductionSample {
  const path = String(input.path ?? '').trim()
  const release = String(input.release ?? '').trim()
  if (!path) throw new Error('样本缺少资源路径')
  if (!release) throw new Error('样本缺少所属发行版本')

  const state = loadRetestState()
  const report = input.reportId !== undefined && input.reportId !== '' ? findReport(input.reportId) : null
  const arrangement = report ? activeArrangementFor(state, report) : null

  const result = input.result ?? 'observed-ok'
  let status: SampleStatus
  let ok: boolean
  if (result === 'observed-ok' || result === 'observed') {
    status = 'observed'
    ok = true
  } else if (result === 'in-flight') {
    status = 'in-flight'
    ok = false
  } else if (result === 'failed') {
    status = 'failed'
    ok = false
  } else {
    status = result
    ok = status === 'observed'
  }
  const at = input.at?.trim() || nowStamp()
  const sample: ProductionSample = {
    id: newId('SAMP'),
    arrangementId: arrangement?.id,
    reportId: report ? Number(report.id) : undefined,
    path,
    release,
    stage: input.stage?.trim() || stageForPath(path, input.note),
    status,
    ok,
    observedAt: at,
    recordedAt: nowStamp(),
    source: input.source ?? 'production',
    note: input.note?.trim() || undefined,
  }
  state.samples.push(sample)
  appendAudit(state, {
    at,
    actor: '运营人员',
    module: 'retest',
    action: '登记生产样本',
    ref: arrangement?.id,
    arrangementId: arrangement?.id,
    reportId: report ? Number(report.id) : undefined,
    release,
    detail: `登记样本 ${sample.id}：${path}（发行 ${release}，环节 ${sample.stage ?? '未指定'}）状态「${status === 'observed' ? (ok ? '已证实' : '观测完成') : status === 'in-flight' ? '请求中' : '失败'}」。`,
  })
  if (report) reconcileArrangementStatus(state, Number(report.id))
  saveRetestState(state)
  return sample
}

/** 发布门禁拦截一次错误发布时，把拦截原因与尝试快照写入只追加审计。 */
export function recordBlockedPublish(report: EntryRow, reason: string): void {
  const state = loadRetestState()
  appendAudit(state, {
    actor: '发布门禁',
    module: 'report',
    action: '发布报告被拦截',
    ref: String(report['登记编号'] ?? ''),
    reportId: Number(report.id),
    release: String(report['覆盖版本'] ?? report['生效版本'] ?? ''),
    detail: reason,
    tags: ['publish-blocked', 'evidence-gate'],
    snapshot: JSON.parse(JSON.stringify(report)),
  })
  saveRetestState(state)
}

/**
 * 报告确认（发布）成功后的回写钩子：
 * 保证性能基线复测清单存在，且清单目标发行与报告详情真正采用的发行严格一致。
 */
export function syncRetestOnReportConfirm(report: EntryRow): RetestArrangement {
  const state = loadRetestState()
  const adopted = resolveAdoptedRelease(report)
  const targetRelease = adopted.release
  if (!targetRelease) throw new Error('报告缺少覆盖版本/生效版本，无法回写复测清单')

  const reportId = Number(report.id)
  const reportNo = String(report['登记编号'] ?? '')
  let arrangement = activeArrangementFor(state, report)

  if (!arrangement) {
    arrangement = {
      id: newId('RT'),
      reportId,
      reportNo,
      title: String(report['报告标题'] ?? `报告 ${reportNo || reportId}`),
      release: targetRelease,
      issuedAt: nowStamp(),
      issuedBy: '系统（报告确认回写）',
      status: 'arranged',
      downstreamUsed: false,
      earlyEvidence: null,
      note: `报告 ${reportNo} 发布确认后按真正采用发行 ${targetRelease} 自动回写性能基线复测清单。`,
    }
    state.arrangements.push(arrangement)
  } else {
    const before = arrangement.release
    arrangement.title = String(report['报告标题'] ?? arrangement.title)
    arrangement.reportNo = reportNo || arrangement.reportNo
    arrangement.release = targetRelease
    if (before !== targetRelease) {
      appendAudit(state, {
        actor: '复测清单',
        module: 'retest',
        action: '清单发行一致性校正',
        ref: arrangement.id,
        arrangementId: arrangement.id,
        reportId,
        release: targetRelease,
        detail: `回写时发现清单发行“${before}”与报告真正采用发行“${targetRelease}”不一致，已按报告详情校正，确保二者一致。`,
        tags: ['release-reconciled'],
      })
    }
  }

  const board = buildRetestBoard({
    reports: listRows('report'),
    baselines: listRows('baseline'),
    waterfalls: listRows('waterfall'),
    state,
  })
  const card = board.cards.find((item) => item.reportId === reportId)
  appendAudit(state, {
    actor: '系统',
    module: 'retest',
    action: '确认状态回写复测清单',
    ref: arrangement.id,
    arrangementId: arrangement.id,
    reportId,
    release: targetRelease,
    detail: `报告 ${reportNo} 已确认，按发行“${targetRelease}”回写性能基线复测清单：精确基线 ${card?.baselineMatches.length ?? 0} 条、实际请求事项 ${card?.counts.total ?? 0} 个。`,
    tags: ['report-confirmed-writeback'],
  })
  saveRetestState(state)
  return arrangement
}

/**
 * 从原材料申请新的完整复测：把旧安排标记为被取代，
 * 为报告的精确发行创建范围完整的新安排（清单仍由精确发行的实际请求派生）。
 */
export function requestNewFullRetest(reportId: number | string, reason?: string): RetestArrangement {
  const report = findReport(reportId)
  const state = loadRetestState()
  const adopted = resolveAdoptedRelease(report)
  const targetRelease = adopted.release
  if (!targetRelease) throw new Error('报告缺少覆盖版本/生效版本，无法申请完整复测')

  const previous = activeArrangementFor(state, report)
  if (previous && previous.status !== 'superseded') {
    previous.status = 'superseded'
    appendAudit(state, {
      actor: '运营人员',
      module: 'retest',
      action: '旧部分复测终止续用',
      ref: previous.id,
      arrangementId: previous.id,
      reportId: Number(report.id),
      release: targetRelease,
      detail: reason?.trim() || `旧安排 ${previous.id} 的早期证据不能在发行 ${targetRelease} 上续用，改从原材料申请新的完整复测。`,
      tags: ['new-full-retest'],
    })
  }

  const fresh: RetestArrangement = {
    id: newId('RT-FULL'),
    reportId: Number(report.id),
    reportNo: String(report['登记编号'] ?? ''),
    title: String(report['报告标题'] ?? `报告 ${report['登记编号'] ?? report.id}`),
    release: targetRelease,
    issuedAt: nowStamp(),
    issuedBy: '运营人员（从原材料申请）',
    status: 'arranged',
    downstreamUsed: previous?.downstreamUsed ?? false,
    earlyEvidence: null,
    newFullRetestFor: previous?.id,
    note: '从原材料（精确发行的全部加载时序实际请求与原始剖面）发起的新完整复测，不沿用跨发行的早期部分结论。',
  }
  state.arrangements.push(fresh)
  appendAudit(state, {
    actor: '运营人员',
    module: 'retest',
    action: '申请新的完整复测',
    ref: fresh.id,
    arrangementId: fresh.id,
    reportId: Number(report.id),
    release: targetRelease,
    detail: `已为发行 ${targetRelease} 从原材料创建完整复测安排 ${fresh.id}${previous ? `，取代旧安排 ${previous.id}` : ''}。`,
    tags: ['new-full-retest'],
  })
  saveRetestState(state)
  return fresh
}

/**
 * 后来到达的真实同发行剖面证据补录：为卡片中所有尚未证实的事项
 * 各登记一份同发行同路径成功样本。只追加证据，不改写报告行的历史状态。
 */
export function arriveLateEvidence(reportId: number | string): ProductionSample[] {
  const id = Number(reportId)
  const board = getRetestBoard()
  const card = board.cards.find((item) => item.reportId === id)
  if (!card) throw new Error(`没有找到编号为 ${reportId} 的报告复测卡片`)
  const pending = card.items.filter((item) => item.state !== 'verified')
  if (!pending.length) return []

  const created: ProductionSample[] = []
  for (const item of pending) {
    created.push(
      recordSample({
        reportId: id,
        path: item.path,
        release: item.release,
        stage: item.stage,
        result: 'observed-ok',
        note: '真实的同发行剖面证据后来才到，按事项路径补录；仅推进复测清单，不追溯改写报告当时的发布结论。',
        source: 'production',
      }),
    )
  }
  return created
}

/**
 * 纠正错用证据的旧记录：把报告置为「已撤回」，但先把原始行快照与纠正动作
 * 写入只追加审计和归档；旧记录仍保留在列表与导出中可供下载核对。
 */
export function correctWrongEvidence(reportId: number | string, reason?: string): { ok: boolean; message: string } {
  const id = Number(reportId)
  const rows = listRows('report')
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${reportId} 的性能报告` }
  const row = rows[index]
  const reportNo = String(row['登记编号'] ?? `REPORT-${id}`)
  const snapshot = JSON.parse(JSON.stringify(row)) as EntryRow
  const state = loadRetestState()

  const hasArchive = state.archives.some((arc) => arc.ref === reportNo)
  if (!hasArchive) {
    state.archives.push({
      id: newId('ARC'),
      kind: 'wrong-evidence-report',
      ref: reportNo,
      at: nowStamp(),
      reason: reason?.trim() || '错用相近版本证据发布的旧记录归档，纠正前快照。',
      payload: snapshot,
    })
  }
  appendAudit(state, {
    actor: '运营人员',
    module: 'report',
    action: '纠正错用证据并撤回旧记录',
    ref: reportNo,
    reportId: id,
    release: String(row['覆盖版本'] ?? row['生效版本'] ?? ''),
    detail:
      reason?.trim() ||
      `报告 ${reportNo} 原状态「${row.status}」系错用相近版本证据所得；现纠正为「已撤回」。原始结论与快照已入审计/归档，后续补证不追溯改写当时结论。`,
    tags: ['wrong-evidence', 'remediated'],
    snapshot,
  })

  const next = [...rows]
  next[index] = { ...row, status: '已撤回', pending: false, abnormal: true }
  saveRows('report', next)
  saveRetestState(state)
  return { ok: true, message: `旧记录 ${reportNo} 已纠正为「已撤回」，快照与审计保留，仍可下载核对。` }
}

export function resetRetestData(): RetestBoard {
  resetRetestState()
  return getRetestBoard()
}

function triggerDownload(filename: string, content: string, mime: string): void {
  if (typeof document === 'undefined') return
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function downloadChecklistCSV(): void {
  const board = getRetestBoard()
  const { filename, content } = buildChecklistCSV(board)
  triggerDownload(filename, content, 'text/csv;charset=utf-8')
}

export function downloadAuditJSON(): void {
  const state = loadRetestState()
  triggerDownload('retest-audit-log.json', buildAuditJSON(state), 'application/json;charset=utf-8')
}

export function downloadIncidentArchive(reportId: number | string): void {
  const board = getRetestBoard()
  const id = Number(reportId)
  const card = board.cards.find((item) => item.reportId === id)
  if (!card) throw new Error(`没有找到编号为 ${reportId} 的复测卡片`)
  const { filename, content } = buildIncidentArchive(card)
  triggerDownload(filename, content, 'application/json;charset=utf-8')
}
