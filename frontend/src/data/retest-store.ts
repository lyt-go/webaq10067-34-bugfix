import type { AuditEvent, ProductionSample, RetestArrangement, RetestState } from '@/domain/retest'
import { canonicalRelease, normalizePath } from '@/domain/release'
import { allRows } from './local-store'
import { createDefaultRetestState } from './retest-seed'

/**
 * 复测子系统的持久化。使用独立 localStorage 键，避免污染
 * `perf-profile-desk:entries` 里的标准模块行结构。
 *
 * 同时兼容评测夹具把复测集合直接塞进主 entries 存储的情况
 * （retest / retestArrangements / retestSamples / retestAudit 等键），
 * 并对字段别名与中文状态做归一化。
 */
export const RETEST_STORAGE_KEY = 'perf-profile-desk:retest:v1'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasBrowserStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

let cache: RetestState | null = null
let memoryFallback: RetestState | null = null

function ensureArrays(state: Partial<RetestState> | null): RetestState {
  const seed = createDefaultRetestState()
  if (!state || typeof state !== 'object') return seed
  return {
    arrangements: Array.isArray(state.arrangements) ? (state.arrangements as RetestArrangement[]) : seed.arrangements,
    samples: Array.isArray(state.samples) ? (state.samples as ProductionSample[]) : seed.samples,
    audit: Array.isArray(state.audit) ? (state.audit as AuditEvent[]) : seed.audit,
    archives: Array.isArray(state.archives) ? state.archives : seed.archives,
  }
}

function readRaw(): RetestState {
  if (hasBrowserStorage()) {
    const raw = window.localStorage.getItem(RETEST_STORAGE_KEY)
    if (!raw) {
      const seeded = createDefaultRetestState()
      try {
        window.localStorage.setItem(RETEST_STORAGE_KEY, JSON.stringify(seeded))
      } catch {
        /* 存储不可用时退化为内存态 */
      }
      return seeded
    }
    try {
      return ensureArrays(JSON.parse(raw) as Partial<RetestState>)
    } catch {
      return createDefaultRetestState()
    }
  }
  if (!memoryFallback) memoryFallback = createDefaultRetestState()
  return clone(memoryFallback)
}

/** 归一化外部夹具里的样本（兼容 version/版本、url/路径、中文状态等别名）。 */
export function normalizeExternalSample(raw: Record<string, unknown>): ProductionSample | null {
  const path = normalizePath(raw['path'] ?? raw['资源路径'] ?? raw['路径'] ?? raw['url'] ?? raw['URL'] ?? raw['资源地址'])
  const release = canonicalRelease(raw['release'] ?? raw['发行版本'] ?? raw['版本'] ?? raw['version'] ?? raw['基线版本'])
  if (!path || !release) return null
  const statusText = String(raw['status'] ?? raw['状态'] ?? '').trim()
  let status: ProductionSample['status'] = 'observed'
  let ok = true
  if (/请求中|在途|进行中|加载中|in-?flight|pending|waiting/i.test(statusText)) {
    status = 'in-flight'
    ok = false
  } else if (/失败|错误|failed|error|fail/i.test(statusText)) {
    status = 'failed'
    ok = false
  } else if (/已证实|成功|完成|observed|success|ok|confirmed/i.test(statusText)) {
    status = 'observed'
    ok = raw['ok'] === undefined ? true : Boolean(raw['ok'])
  } else if (typeof raw['ok'] === 'boolean') {
    ok = raw['ok']
    status = ok ? 'observed' : 'failed'
  }
  const at = String(raw['observedAt'] ?? raw['观察时刻'] ?? raw['at'] ?? raw['recordedAt'] ?? '')
  return {
    id: String(raw['id'] ?? raw['样本编号'] ?? `EXT-SAMPLE-${Math.random().toString(36).slice(2, 9)}`),
    arrangementId: raw['arrangementId'] ? String(raw['arrangementId']) : raw['复测安排'] ? String(raw['复测安排']) : undefined,
    reportId: raw['reportId'] === undefined ? undefined : Number(raw['reportId']),
    path,
    release,
    stage: String(raw['stage'] ?? raw['环节'] ?? raw['观察环节'] ?? ''),
    requestRef: raw['requestRef'] ?? raw['请求编号'] ? String(raw['requestRef'] ?? raw['请求编号']) : undefined,
    status,
    ok,
    observedAt: at,
    recordedAt: String(raw['recordedAt'] ?? at ?? ''),
    source: 'production',
    note: raw['note'] ?? raw['附注'] ? String(raw['note'] ?? raw['附注']) : undefined,
    raw,
  }
}

function normalizeExternalArrangement(raw: Record<string, unknown>): RetestArrangement | null {
  const release = canonicalRelease(raw['release'] ?? raw['发行版本'] ?? raw['目标版本'] ?? raw['version'] ?? raw['覆盖版本'])
  if (!release) return null
  return {
    id: String(raw['id'] ?? raw['安排编号'] ?? raw['复测编号'] ?? `EXT-RT-${Math.random().toString(36).slice(2, 8)}`),
    reportId: raw['reportId'] === undefined ? undefined : Number(raw['reportId']),
    reportNo: raw['reportNo'] ?? raw['报告编号'] ? String(raw['reportNo'] ?? raw['报告编号']) : undefined,
    title: String(raw['title'] ?? raw['名称'] ?? '外部复测安排'),
    release,
    issuedAt: String(raw['issuedAt'] ?? raw['发出时刻'] ?? raw['at'] ?? ''),
    issuedBy: String(raw['issuedBy'] ?? raw['运营'] ?? '运营人员'),
    status: (/完成|completed/.test(String(raw['status'] ?? '')) ? 'completed' : /新|new/.test(String(raw['status'] ?? '')) ? 'new-required' : 'arranged'),
    downstreamUsed: Boolean(raw['downstreamUsed'] ?? raw['已被下游使用'] ?? false),
    note: raw['note'] ?? raw['附注'] ? String(raw['note'] ?? raw['附注']) : undefined,
    earlyEvidence: raw['earlyEvidence'] as RetestArrangement['earlyEvidence'] | undefined,
  }
}

/** 把主 entries 存储中可能存在的复测夹具集合合并进状态（按 id 去重）。 */
function mergeExternalCollections(state: RetestState): RetestState {
  let entries: Record<string, unknown> = {}
  try {
    entries = allRows() as unknown as Record<string, unknown>
  } catch {
    return state
  }
  const extraSamples: ProductionSample[] = []
  const extraArrangements: RetestArrangement[] = []
  const extraAudit: AuditEvent[] = []

  const collectArray = (key: string): unknown[] => {
    const value = entries[key]
    return Array.isArray(value) ? value : []
  }

  for (const raw of collectArray('retestSamples')) {
    if (raw && typeof raw === 'object') {
      const sample = normalizeExternalSample(raw as Record<string, unknown>)
      if (sample) extraSamples.push(sample)
    }
  }
  for (const raw of collectArray('retestArrangements')) {
    if (raw && typeof raw === 'object') {
      const arr = normalizeExternalArrangement(raw as Record<string, unknown>)
      if (arr) extraArrangements.push(arr)
    }
  }
  for (const raw of collectArray('retestAudit')) {
    if (raw && typeof raw === 'object') extraAudit.push(raw as AuditEvent)
  }
  const embedded = entries['retest']
  if (embedded && typeof embedded === 'object') {
    const embeddedState = embedded as Partial<RetestState>
    if (Array.isArray(embeddedState.samples)) {
      for (const raw of embeddedState.samples) {
        extraSamples.push(normalizeExternalSample(raw as unknown as Record<string, unknown>) ?? raw)
      }
    }
    if (Array.isArray(embeddedState.arrangements)) extraArrangements.push(...(embeddedState.arrangements as RetestArrangement[]))
    if (Array.isArray(embeddedState.audit)) extraAudit.push(...(embeddedState.audit as AuditEvent[]))
  }

  if (!extraSamples.length && !extraArrangements.length && !extraAudit.length) return state

  const sampleIds = new Set(state.samples.map((s) => s.id))
  const arrIds = new Set(state.arrangements.map((a) => a.id))
  const auditIds = new Set(state.audit.map((e) => e.id))
  return {
    ...state,
    samples: [...state.samples, ...extraSamples.filter((s) => !sampleIds.has(s.id))],
    arrangements: [...state.arrangements, ...extraArrangements.filter((a) => !arrIds.has(a.id))],
    audit: [...state.audit, ...extraAudit.filter((e) => e && e.id && !auditIds.has(e.id))],
  }
}

/** 读取复测状态（含外部夹具合并）。带模块级缓存，变更后请用 saveRetestState 写回。 */
export function loadRetestState(): RetestState {
  if (cache) return cache
  const state = ensureArrays(readRaw())
  cache = mergeExternalCollections(state)
  return cache
}

export function saveRetestState(state: RetestState): RetestState {
  const next = ensureArrays(state)
  cache = next
  memoryFallback = clone(next)
  if (hasBrowserStorage()) {
    try {
      window.localStorage.setItem(RETEST_STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* 配额或隐私模式下仅保留内存态 */
    }
  }
  return next
}

/** 回到内置事故场景（不影响标准模块数据）。 */
export function resetRetestState(): RetestState {
  const seeded = createDefaultRetestState()
  return saveRetestState(seeded)
}

/** 测试/夹具可直接替换内存缓存。 */
export function _setRetestStateForTest(state: RetestState): RetestState {
  cache = ensureArrays(state)
  memoryFallback = clone(cache)
  return cache
}
