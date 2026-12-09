import type { EntryRow } from '@/data/types'
import {
  canonicalRelease,
  evidenceMatchesAdopted,
  findLookalikeReleases,
  normalizePath,
  resolveAdoptedRelease,
  samePath,
  sameRelease,
  type AdoptedRelease,
  type LookalikeRelease,
} from './release'

/**
 * 性能基线「复测清单」领域逻辑。
 *
 * 业务约束（来自本次错用证据事故）：
 * 1. 清单由报告详情真正采用的发行（精确版本）回写，清单发行与报告采用发行必须一致；
 * 2. 每个复测事项对应一条真实资源路径（加载时序里的实际请求）；
 * 3. 生产样本按「发行 + 路径」双重精确匹配，只有同发行且同路径的成功样本才能证实事项；
 * 4. 并发到达的另一发行同路径成功样本（如 11.2.3 的 /profile.js）绝不能关闭 1.2.3 的等待事项；
 * 5. 早期同发行真证据支撑的部分复测可以继续；早期证据属于别的发行时，必须从原材料申请新的完整复测；
 * 6. 审计与旧记录只追加、不回写，后来补证不得把旧失败记录改写成「当时已发布」。
 */

export type SampleStatus = 'observed' | 'in-flight' | 'failed'
export type ItemState = 'verified' | 'in-flight' | 'waiting' | 'failed'
export type EvidenceVerdict = 'ok' | 'wrong-evidence'
export type RetestVerdict =
  | 'empty'
  | 'waiting'
  | 'in-progress'
  | 'partial-continue'
  | 'completed'
  | 'new-full-required'
  | 'superseded'

export const SAMPLE_STATUS_LABEL: Record<SampleStatus, string> = {
  observed: '已证实',
  'in-flight': '请求中',
  failed: '失败',
}

export const ITEM_STATE_LABEL: Record<ItemState, string> = {
  verified: '已证实',
  'in-flight': '请求中',
  waiting: '等待中',
  failed: '失败',
}

export const RETEST_VERDICT_LABEL: Record<RetestVerdict, string> = {
  empty: '清单暂无实际请求',
  waiting: '等待证据',
  'in-progress': '复验进行中',
  'partial-continue': '部分复测可继续',
  completed: '复测已完成',
  'new-full-required': '须申请新的完整复测',
  superseded: '已被新复测取代',
}

export interface ProductionSample {
  id: string
  arrangementId?: string
  reportId?: number
  /** 原始资源路径（展示用） */
  path: string
  /** 样本实际所属发行（规范版本号），与路径独立，禁止从路径或相近字符串推断 */
  release: string
  /** 观察环节，如 图册首开 / 剖面分片 */
  stage: string
  /** 关联的加载时序请求编号 */
  requestRef?: string
  status: SampleStatus
  ok: boolean
  observedAt: string
  recordedAt: string
  source: 'production' | 'raw-material' | 'manual'
  note?: string
  /** 外部夹具可能使用别名，归一化时保留原始字段 */
  raw?: Record<string, unknown>
}

export interface AuditEvent {
  id: string
  at: string
  actor: string
  module: 'report' | 'baseline' | 'retest' | 'system' | string
  action: string
  ref?: string
  reportId?: number
  arrangementId?: string
  release?: string
  detail: string
  tags?: string[]
  /** 事件发生时的记录快照（不可变证据） */
  snapshot?: unknown
}

export interface ArchivedRecord {
  id: string
  kind: string
  ref: string
  at: string
  reason: string
  payload: unknown
  auditIds?: string[]
}

export type ArrangementStatus = 'arranged' | 'partial' | 'completed' | 'new-required' | 'superseded'

export interface EarlyEvidence {
  release: string
  sampleIds: string[]
  paths: string[]
  at: string
}

export interface RetestArrangement {
  id: string
  reportId?: number
  reportNo?: string
  title: string
  /** 本次复测目标发行（必须等于报告真正采用的发行） */
  release: string
  issuedAt: string
  issuedBy: string
  status: ArrangementStatus
  /** 所选发行的报告是否已被下游使用 */
  downstreamUsed: boolean
  stageScope?: string[]
  /** 发出部分复测时依据的早期真证据（用于判断能否续测） */
  earlyEvidence?: EarlyEvidence | null
  /** 若本安排是「从原材料申请的新完整复测」，指向被取代的旧安排 */
  newFullRetestFor?: string
  note?: string
}

export interface RetestState {
  arrangements: RetestArrangement[]
  samples: ProductionSample[]
  audit: AuditEvent[]
  archives: ArchivedRecord[]
}

export interface RetestItem {
  key: string
  arrangementId: string
  /** 事项要求的目标发行 */
  release: string
  path: string
  stage: string
  requestId?: number
  requestNo?: string
  state: ItemState
  /** 同发行 + 同路径命中的样本 */
  matchedSamples: ProductionSample[]
  /** 同路径但属于其他发行的并发样本（不计入本事项） */
  concurrentSamples: ProductionSample[]
  /** 同路径但属于其他发行的实际请求（加载时序行） */
  concurrentRequests: EntryRow[]
  /** 由加载时序行直接推导的原始请求证据（未登记样本时的回退） */
  implicitEvidence?: ProductionSample
  legacy?: boolean
}

export interface CardLookalike extends LookalikeRelease {
  baselineId: number
  baselineNo: string
}

export interface RetestCard {
  report: EntryRow | null
  reportId: number | null
  reportNo: string
  title: string
  declaredVersion: string
  adopted: AdoptedRelease | null
  targetRelease: string
  evidenceVerdict: EvidenceVerdict
  /** 报告当前状态（历史结论保持存储原值，不被补证改写） */
  reportStatus: string
  baselineMatches: EntryRow[]
  requestMatches: EntryRow[]
  lookalikes: CardLookalike[]
  arrangement: RetestArrangement | null
  /** 同一报告的全部安排（含被取代的旧安排） */
  arrangements: RetestArrangement[]
  items: RetestItem[]
  retestVerdict: RetestVerdict
  verdictText: string
  recommendation: string
  counts: { total: number; verified: number; inFlight: number; waiting: number; failed: number }
  audit: AuditEvent[]
  archive?: ArchivedRecord
  remediated: boolean
}

export interface RetestBoard {
  generatedAt: string
  cards: RetestCard[]
  state: RetestState
  summary: {
    cards: number
    wrongEvidence: number
    items: number
    verified: number
    inFlight: number
    waiting: number
    failed: number
    samples: number
    audit: number
  }
}

/** 根据资源路径推断观察环节，与现场路线图册的真实产物对应。 */
export function stageForPath(path: unknown, note?: unknown): string {
  const p = normalizePath(path).toLowerCase()
  const n = String(note ?? '')
  if (n.includes('图册') || n.includes('首开') || p.includes('desk.html') || p.includes('atlas') || p.includes('album') || p.includes('map')) {
    return '图册首开'
  }
  if (n.includes('剖面分片') || n.includes('分片') || p.includes('profile') || p.includes('chunk') || p.includes('segment')) {
    return '剖面分片'
  }
  return '生产请求'
}

export function itemKey(release: unknown, path: unknown): string {
  return `${canonicalRelease(release)}::${normalizePath(path)}`
}

function sortSamples(samples: ProductionSample[]): ProductionSample[] {
  return [...samples].sort((a, b) => (a.recordedAt || a.observedAt || '').localeCompare(b.recordedAt || b.observedAt || ''))
}

/**
 * 评估单个复测事项。匹配规则严格执行「发行精确相等 + 路径归一化相等」。
 * 其他发行的同路径样本只作为并发提示返回，绝不参与状态判定。
 */
export function evaluateItem(
  seed: { arrangementId: string; release: string; path: string; stage: string; requestId?: number; requestNo?: string; legacy?: boolean },
  samples: ProductionSample[],
  fallbackRequest?: EntryRow,
): RetestItem {
  const key = itemKey(seed.release, seed.path)
  const sameIdentity = samples.filter(
    (sample) => sameRelease(sample.release, seed.release) && samePath(sample.path, seed.path),
  )
  const concurrentSamples = samples.filter(
    (sample) => samePath(sample.path, seed.path) && !sameRelease(sample.release, seed.release),
  )
  const concurrentRequests: EntryRow[] = []
  // 并发的其他发行实际请求由调用方通过 fallbackRequest 之外的渠道注入更合适；
  // 这里保持纯函数签名简单，buildCard 会补齐。

  let implicitEvidence: ProductionSample | undefined
  let matched = sortSamples(sameIdentity)
  if (matched.length === 0 && fallbackRequest) {
    const requestVersion = String(fallbackRequest['生效版本'] ?? '')
    const requestStatus = String(fallbackRequest.status ?? '')
    const note = String(fallbackRequest['附注'] ?? '')
    if (requestStatus === '已确认') {
      implicitEvidence = {
        id: `implicit-wate-${fallbackRequest.id}`,
        path: String(fallbackRequest['资源路径'] ?? seed.path),
        release: canonicalRelease(requestVersion) || seed.release,
        stage: seed.stage,
        requestRef: String(fallbackRequest['登记编号'] ?? ''),
        status: 'observed',
        ok: true,
        observedAt: String(fallbackRequest['采集时刻'] ?? ''),
        recordedAt: '',
        source: 'raw-material',
        note: '由已确认的加载时序实际请求推导',
      }
      matched = [implicitEvidence]
    } else if (/请求中|在途|加载中|进行中/.test(note)) {
      implicitEvidence = {
        id: `implicit-wate-${fallbackRequest.id}`,
        path: String(fallbackRequest['资源路径'] ?? seed.path),
        release: canonicalRelease(requestVersion) || seed.release,
        stage: seed.stage,
        requestRef: String(fallbackRequest['登记编号'] ?? ''),
        status: 'in-flight',
        ok: false,
        observedAt: '',
        recordedAt: '',
        source: 'raw-material',
        note,
      }
      matched = [implicitEvidence]
    }
  }

  let state: ItemState = 'waiting'
  if (matched.some((s) => s.status === 'observed' && s.ok)) state = 'verified'
  else if (matched.some((s) => s.status === 'in-flight')) state = 'in-flight'
  else if (matched.some((s) => s.status === 'failed')) state = 'failed'

  return {
    key,
    arrangementId: seed.arrangementId,
    release: canonicalRelease(seed.release),
    path: normalizePath(seed.path) || String(seed.path ?? ''),
    stage: seed.stage,
    requestId: seed.requestId,
    requestNo: seed.requestNo,
    state,
    matchedSamples: matched,
    concurrentSamples: sortSamples(concurrentSamples),
    concurrentRequests,
    implicitEvidence,
    legacy: seed.legacy,
  }
}

/**
 * 根据安排与事项状态判定复测走势。
 * 返回 verdict 与给运营看的结论/建议。
 */
export function decideRetestVerdict(card: {
  arrangement: RetestArrangement | null
  items: RetestItem[]
}): { verdict: RetestVerdict; text: string; recommendation: string } {
  const { arrangement, items } = card
  if (arrangement?.status === 'new-required') {
    return {
      verdict: 'new-full-required',
      text: `安排 ${arrangement.id} 已判定需要新的完整复测`,
      recommendation: '请从原材料（精确发行的全部实际请求）申请新的完整复测，旧部分复测不再续用。',
    }
  }
  if (arrangement?.status === 'superseded') {
    return {
      verdict: 'superseded',
      text: `旧安排 ${arrangement.id} 已被新的完整复测取代`,
      recommendation: '以新安排的清单与样本为准；旧安排与审计记录保留可查。',
    }
  }

  const total = items.length
  if (total === 0) {
    return {
      verdict: 'empty',
      text: '复测清单中没有该发行的实际请求',
      recommendation: '先从加载时序/原材料补登记精确发行的实际请求，再发出复测安排；不得用相近版本的请求凑数。',
    }
  }

  const verified = items.filter((i) => i.state === 'verified').length
  const inFlight = items.filter((i) => i.state === 'in-flight').length
  const failed = items.filter((i) => i.state === 'failed').length
  const pending = total - verified - inFlight - failed

  // 早期部分复测所依据的证据若属于另一个发行，则不能在本发行上续测。
  const early = arrangement?.earlyEvidence ?? null
  if (early && arrangement && !sameRelease(early.release, arrangement.release)) {
    return {
      verdict: 'new-full-required',
      text: `此前部分复测依据的早期证据属于发行“${canonicalRelease(early.release)}”，与目标发行“${arrangement.release}”不是同一发行`,
      recommendation: '早期证据再真实也不能跨发行续用；必须从原材料（发行 ' + arrangement.release + ' 的全部实际请求）申请新的完整复测。',
    }
  }

  if (verified === total) {
    return {
      verdict: 'completed',
      text: `全部 ${total} 个同发行同路径事项均已被真实样本证实`,
      recommendation: '复测完成，可按清单结论核对报告；审计与旧记录保持原样留存。',
    }
  }

  if (verified > 0) {
    const waitingParts = items
      .filter((i) => i.state !== 'verified')
      .map((i) => `「${i.stage} ${i.path}」(${ITEM_STATE_LABEL[i.state]})`)
      .join('、')
    const earlySame = early ? sameRelease(early.release, arrangement?.release) : true
    return {
      verdict: 'partial-continue',
      text: `早期同发行真证据已证实 ${verified}/${total} 项，部分复测可以继续；剩余：${waitingParts}`,
      recommendation: earlySame
        ? '已证实事项的证据继续有效，等待发行 ' + (arrangement?.release ?? '') + ' 的同路径样本到达后逐项闭合；其他发行的并发成功不计入。'
        : '请核对早期证据发行归属后再决定续测或重发。',
    }
  }

  if (inFlight > 0) {
    return {
      verdict: 'in-progress',
      text: `${inFlight} 个事项的同发行样本仍在请求中，${pending + failed} 个等待证据`,
      recommendation: '保持原等待事项，直到同发行同路径样本到达；并发的其他发行成功不能代为通过。',
    }
  }

  if (failed > 0) {
    return {
      verdict: 'waiting',
      text: `${failed} 个事项样本失败，${pending} 个事项等待证据`,
      recommendation: '针对失败路径重新采集同发行生产样本后再闭合事项。',
    }
  }

  return {
    verdict: 'waiting',
    text: `清单已列出 ${total} 个实际请求事项，尚未收到同发行样本`,
    recommendation: '运营已发出复测安排，等待第一份同发行生产观察到达。',
  }
}

interface BuildCardParams {
  report: EntryRow | null
  reports: EntryRow[]
  baselines: EntryRow[]
  waterfalls: EntryRow[]
  state: RetestState
  now?: string
}

function pickActiveArrangement(arrangements: RetestArrangement[]): RetestArrangement | null {
  if (!arrangements.length) return null
  const ranked = [...arrangements].sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''))
  // 优先未被取代的最新安排
  const active = ranked.find((a) => a.status !== 'superseded')
  return active ?? ranked[0]
}

function cardAudit(state: RetestState, reportId: number | null, reportNo: string, arrangementIds: string[]): AuditEvent[] {
  return state.audit
    .filter((event) => {
      if (reportId !== null && event.reportId === reportId) return true
      if (reportNo && event.ref === reportNo) return true
      if (event.arrangementId && arrangementIds.includes(event.arrangementId)) return true
      return false
    })
    .sort((a, b) => (a.at || '').localeCompare(b.at || ''))
}

/** 构造一张报告视角的复测卡片（含清单、样本评估、并发隔离与结论）。 */
export function buildCard(params: BuildCardParams & { report: EntryRow }): RetestCard {
  const { report, baselines, waterfalls, state } = params
  const adopted = resolveAdoptedRelease(report)
  const reportId = Number(report.id)
  const reportNo = String(report['登记编号'] ?? '')
  const targetRelease = adopted.release

  const baselineMatches = baselines.filter((row) => evidenceMatchesAdopted(adopted, row['基线版本']))
  const requestMatches = waterfalls.filter((row) => evidenceMatchesAdopted(adopted, row['生效版本']))
  const lookalikes: CardLookalike[] = findLookalikeReleases(
    targetRelease || adopted.declared,
    baselines.map((row) => ({ version: row['基线版本'] })),
  ).map((item) => {
    const matched = baselines.find((row) => canonicalRelease(row['基线版本']) === item.version)
    return {
      ...item,
      baselineId: matched ? Number(matched.id) : 0,
      baselineNo: matched ? String(matched['登记编号'] ?? '') : '',
    }
  })

  const arrangements = state.arrangements
    .filter((arr) => arr.reportId === reportId || (reportNo && arr.reportNo === reportNo))
    .sort((a, b) => (a.issuedAt || '').localeCompare(b.issuedAt || ''))
  const arrangement = pickActiveArrangement(arrangements)

  const archive = state.archives.find((arc) => arc.ref === reportNo || (arc.payload as EntryRow | null)?.id === reportId)
  const historicalMisuse = state.audit.some(
    (event) => event.reportId === reportId && event.tags?.includes('wrong-evidence'),
  )
  const hasIncidentHistory = Boolean(archive) || historicalMisuse
  const remediated = report.status === '已撤回' && hasIncidentHistory

  // 证据维度：
  // - 有错用证据历史（归档/审计标记）的旧记录，永久保留「错用证据旧记录」身份，
  //   后来即便补齐了精确基线/样本，也只产生新事件，不把旧结论改写成当时已正确发布；
  // - 否则，当前已确认但拿不到精确基线的报告按错用证据处理。
  const evidenceVerdict: EvidenceVerdict = hasIncidentHistory
    ? 'wrong-evidence'
    : report.status === '已确认' && baselineMatches.length === 0
      ? 'wrong-evidence'
      : 'ok'

  // 事项种子：以精确发行的实际请求（加载时序）为清单骨架。
  const seeds: Array<{
    key: string
    arrangementId: string
    release: string
    path: string
    stage: string
    requestId?: number
    requestNo?: string
    legacy?: boolean
    fallback?: EntryRow
  }> = []
  const seedIndex = new Map<string, number>()
  for (const request of requestMatches) {
    const path = String(request['资源路径'] ?? '')
    if (!path) continue
    const itemRelease = adopted.mode === 'legacy-range' ? canonicalRelease(request['生效版本']) || targetRelease : targetRelease
    const key = itemKey(itemRelease, path)
    if (seedIndex.has(key)) continue
    const stage = stageForPath(path, request['附注'])
    const seed = {
      key,
      arrangementId: arrangement?.id ?? `report-${reportId}`,
      release: itemRelease,
      path,
      stage,
      requestId: Number(request.id),
      requestNo: String(request['登记编号'] ?? ''),
      legacy: adopted.mode === 'legacy-range',
      fallback: request,
    }
    seedIndex.set(key, seeds.length)
    seeds.push(seed)
  }

  // 样本里出现、但加载时序尚未登记的同发行路径，也作为事项补入清单（证据先行）。
  // 其他发行的同路径样本（如并发到达的 11.2.3）只能作为并发提示，不能在本卡片生成事项。
  const linkedSamples = state.samples.filter((sample) => {
    if (!evidenceMatchesAdopted(adopted, sample.release)) return false
    if (arrangement && sample.arrangementId === arrangement.id) return true
    if (sample.reportId === reportId) return true
    return false
  })
  for (const sample of linkedSamples) {
    const key = itemKey(sample.release, sample.path)
    if (seedIndex.has(key)) continue
    const seed = {
      key,
      arrangementId: arrangement?.id ?? `report-${reportId}`,
      release: canonicalRelease(sample.release),
      path: sample.path,
      stage: sample.stage || stageForPath(sample.path, sample.note),
    }
    seedIndex.set(key, seeds.length)
    seeds.push(seed)
  }

  const items: RetestItem[] = seeds.map((seed) => {
    const item = evaluateItem(seed, state.samples, seed.fallback)
    // 补齐并发的其他发行实际请求（同路径、发行不属于本事项）。
    item.concurrentRequests = waterfalls.filter(
      (row) =>
        samePath(String(row['资源路径'] ?? ''), seed.path) &&
        !sameRelease(String(row['生效版本'] ?? ''), seed.release) &&
        String(row['资源路径'] ?? '') !== '',
    )
    return item
  })

  const decision = decideRetestVerdict({ arrangement, items })
  const counts = {
    total: items.length,
    verified: items.filter((i) => i.state === 'verified').length,
    inFlight: items.filter((i) => i.state === 'in-flight').length,
    waiting: items.filter((i) => i.state === 'waiting').length,
    failed: items.filter((i) => i.state === 'failed').length,
  }

  const audit = cardAudit(state, reportId, reportNo, arrangements.map((a) => a.id))

  return {
    report,
    reportId,
    reportNo,
    title: String(report['报告标题'] ?? ''),
    declaredVersion: adopted.declared,
    adopted,
    targetRelease,
    evidenceVerdict,
    reportStatus: String(report.status ?? ''),
    baselineMatches,
    requestMatches,
    lookalikes,
    arrangement,
    arrangements,
    items,
    retestVerdict: decision.verdict,
    verdictText: decision.text,
    recommendation: decision.recommendation,
    counts,
    audit,
    archive,
    remediated,
  }
}

/** 为没有对应报告行的安排生成卡片（夹具只给了复测安排时仍可核对）。 */
export function buildOrphanCard(
  params: Omit<BuildCardParams, 'report'>,
  arrangement: RetestArrangement,
): RetestCard {
  const { baselines, waterfalls, state } = params
  const adopted: AdoptedRelease = {
    declared: arrangement.release,
    release: canonicalRelease(arrangement.release),
    mode: isStrictLike(arrangement.release) ? 'strict-covered' : 'legacy-range',
  }
  const pseudoReport: EntryRow = {
    id: arrangement.reportId ?? 0,
    status: arrangement.status === 'completed' ? '已确认' : '待确认',
    pending: arrangement.status !== 'completed',
    abnormal: arrangement.status === 'new-required',
    报告标题: arrangement.title,
    覆盖版本: arrangement.release,
    登记编号: arrangement.reportNo ?? arrangement.id,
    生效版本: arrangement.release,
  }
  return buildCard({ ...params, report: pseudoReport })
}

function isStrictLike(version: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(canonicalRelease(version))
}

/** 汇总整个复测看板：所有报告卡片 + 孤儿安排卡片。 */
export function buildRetestBoard(input: {
  reports: EntryRow[]
  baselines: EntryRow[]
  waterfalls: EntryRow[]
  state: RetestState
  generatedAt?: string
}): RetestBoard {
  const { reports, baselines, waterfalls, state } = input
  const cards: RetestCard[] = reports.map((report) =>
    buildCard({ report, reports, baselines, waterfalls, state }),
  )
  const knownReportIds = new Set(reports.map((r) => Number(r.id)))
  const knownReportNos = new Set(reports.map((r) => String(r['登记编号'] ?? '')))
  for (const arrangement of state.arrangements) {
    const hasReport =
      (typeof arrangement.reportId === 'number' && knownReportIds.has(arrangement.reportId)) ||
      (Boolean(arrangement.reportNo) && knownReportNos.has(arrangement.reportNo as string))
    if (!hasReport) {
      cards.push(buildOrphanCard({ reports, baselines, waterfalls, state }, arrangement))
    }
  }

  const summary = {
    cards: cards.length,
    wrongEvidence: cards.filter((c) => c.evidenceVerdict === 'wrong-evidence').length,
    items: cards.reduce((sum, c) => sum + c.counts.total, 0),
    verified: cards.reduce((sum, c) => sum + c.counts.verified, 0),
    inFlight: cards.reduce((sum, c) => sum + c.counts.inFlight, 0),
    waiting: cards.reduce((sum, c) => sum + c.counts.waiting, 0),
    failed: cards.reduce((sum, c) => sum + c.counts.failed, 0),
    samples: state.samples.length,
    audit: state.audit.length,
  }

  return {
    generatedAt: input.generatedAt ?? nowStamp(),
    cards,
    state,
    summary,
  }
}

export function nowStamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  const escaped = /^[=+@-]/.test(text) ? `'${text}` : text
  return `"${escaped.replace(/"/g, '""')}"`
}

/** 导出复测清单 CSV：一行一个事项，发行/路径/状态/样本/并发隔离全部可见。 */
export function buildChecklistCSV(board: RetestBoard): { filename: string; content: string } {
  const header = [
    '报告登记编号',
    '报告标题',
    '报告覆盖版本',
    '真正采用发行',
    '证据结论',
    '复测安排',
    '复测结论',
    '事项环节',
    '资源路径',
    '目标发行',
    '关联请求',
    '事项状态',
    '命中的同发行样本',
    '并发其他发行同路径样本（不计入）',
  ]
  const lines = [header.map(csvCell).join(',')]
  for (const card of board.cards) {
    for (const item of card.items) {
      lines.push(
        [
          card.reportNo,
          card.title,
          card.declaredVersion,
          card.targetRelease,
          card.evidenceVerdict === 'wrong-evidence' ? '错用证据旧记录' : '证据核对通过',
          card.arrangement?.id ?? '',
          RETEST_VERDICT_LABEL[card.retestVerdict],
          item.stage,
          item.path,
          item.release,
          item.requestNo ?? '',
          ITEM_STATE_LABEL[item.state],
          item.matchedSamples.map((s) => `${s.release}@${s.path}(${SAMPLE_STATUS_LABEL[s.status]})`).join(' | '),
          item.concurrentSamples
            .map((s) => `${s.release}@${s.path}(${SAMPLE_STATUS_LABEL[s.status]})`)
            .concat(item.concurrentRequests.map((r) => `${canonicalRelease(r['生效版本'])}@${r['资源路径']}(请求行)`))
            .join(' | '),
        ]
          .map(csvCell)
          .join(','),
      )
    }
    if (card.items.length === 0) {
      lines.push(
        [
          card.reportNo,
          card.title,
          card.declaredVersion,
          card.targetRelease,
          card.evidenceVerdict === 'wrong-evidence' ? '错用证据旧记录' : '证据核对通过',
          card.arrangement?.id ?? '',
          RETEST_VERDICT_LABEL[card.retestVerdict],
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
        ]
          .map(csvCell)
          .join(','),
      )
    }
  }
  return { filename: 'baseline-retest-checklist.csv', content: `﻿${lines.join('\n')}` }
}

/** 失败旧记录的可下载核对包：报告行快照 + 证据核对 + 相关审计。 */
export function buildIncidentArchive(card: RetestCard): { filename: string; content: string } {
  const payload = {
    kind: 'wrong-evidence-report-record',
    exportedAt: nowStamp(),
    note: '这是事故当时的失败旧记录归档；后续补证只产生新的审计/样本事件，不追溯改写本记录的历史结论。',
    report: card.report,
    reportNo: card.reportNo,
    declaredVersion: card.declaredVersion,
    adoptedRelease: card.targetRelease,
    evidenceVerdict: card.evidenceVerdict,
    baselineMatches: card.baselineMatches.map((row) => ({ id: row.id, 登记编号: row['登记编号'], 基线版本: row['基线版本'] })),
    lookalikes: card.lookalikes,
    requestMatches: card.requestMatches.map((row) => ({ id: row.id, 登记编号: row['登记编号'], 资源路径: row['资源路径'], 生效版本: row['生效版本'] })),
    audit: card.audit,
    archive: card.archive ?? null,
  }
  return {
    filename: `incident-${card.reportNo || card.reportId || 'record'}.json`,
    content: JSON.stringify(payload, null, 2),
  }
}

export function buildAuditJSON(state: RetestState): string {
  return JSON.stringify(
    {
      module: 'performance-baseline-retest',
      exportedAt: nowStamp(),
      note: '审计事件只追加；旧发布结论与后来补证分别留痕，不得互相改写。',
      arrangements: state.arrangements,
      samples: state.samples,
      audit: state.audit,
      archives: state.archives,
    },
    null,
    2,
  )
}
