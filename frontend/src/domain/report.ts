import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import {
  canonicalRelease,
  evidenceMatchesAdopted,
  findLookalikeReleases,
  resolveAdoptedRelease,
  type AdoptedRelease,
  type LookalikeRelease,
} from './release'

export const MODULE = 'report'
export const ENTITY = '性能报告'
export const NAME = '性能报告'
export const OPERATION_TERM = "发布报告"
export const FIELDS = ["报告标题", "覆盖版本", "生成时刻", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["报告标题", "覆盖版本", "生成时刻"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"发布报告": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  const warnings: string[] = []
  const version = (values['覆盖版本'] || '').trim()
  if (version && !/^\d+\.\d+\.\d+$/.test(version)) {
    warnings.push('覆盖版本格式应为x.y.z')
  }
  const timestamp = (values['生成时刻'] || '').trim()
  if (timestamp && !/\d{4}-\d{2}-\d{2}/.test(timestamp)) {
    warnings.push('生成时刻格式应为YYYY-MM-DD')
  }
  const title = (values['报告标题'] || '').trim()
  if (title && title.length < 3) {
    warnings.push('报告标题至少3个字符')
  }
  const registeredId = (values['登记编号'] || '').trim()
  if (registeredId && !/^REPO-\d{4}$/.test(registeredId)) {
    warnings.push('登记编号格式应为REPO-XXXX')
  }
  const rows = listRows(MODULE)
  if (registeredId && rows.some(row => row['登记编号'] === registeredId)) {
    warnings.push(`登记编号 ${registeredId} 已被使用`)
  }
  return missing.length ? missing : warnings
}

export function validateCrossModule(values: Record<string, string>): string[] {
  const issues: string[] = []
  const version = (values['覆盖版本'] || '').trim()
  if (version) {
    // 用与发布门禁一致的发行身份解析（严格版本精确匹配；历史 1.2.x 走组件前缀兼容）。
    const adopted = resolveAdoptedRelease(values as Record<string, unknown>)
    const baselines = listRows('baseline')
    const baselineHits = baselines.filter((row) => evidenceMatchesAdopted(adopted, row['基线版本']))
    if (baselines.length && !baselineHits.length) {
      const lookalikes = findLookalikeReleases(adopted.release || version, baselines.map((row) => ({ version: row['基线版本'] })))
      if (lookalikes.length) {
        issues.push(
          `覆盖版本"${version}"在性能基线模块中未找到精确一致版本；检测到相近版本${lookalikes
            .map((item) => `"${item.version}"`)
            .join('、')}，相近字符串不能冒充同一发行`,
        )
      } else {
        issues.push(`覆盖版本"${version}"在性能基线模块中未找到精确一致的基线版本`)
      }
    }
    const profiles = listRows('profile')
    const profileHits = profiles.filter((row) => evidenceMatchesAdopted(adopted, row['生效版本']))
    if (profiles.length && !profileHits.length) {
      issues.push(`覆盖版本"${version}"在剖析剖面模块中未找到同一发行（精确版本）的剖面`)
    }
  }
  return issues
}

export interface ReportEvidenceCheck {
  adopted: AdoptedRelease
  baselineHits: EntryRow[]
  requestHits: EntryRow[]
  lookalikes: Array<LookalikeRelease & { baselineId: number; baselineNo: string }>
  ok: boolean
  message: string
  reasons: string[]
}

/**
 * 发布门禁：报告点「发布报告」置为已确认之前，必须存在与报告真正采用发行
 * 精确一致的性能基线。旧的 includes 子串匹配会让 1.2.3 借用 11.2.3 的基线，
 * 这里在动作层硬性拦截，并点名相近冒充版本。
 */
export function verifyReportPublication(report: EntryRow): ReportEvidenceCheck {
  const adopted = resolveAdoptedRelease(report)
  const reasons: string[] = []

  if (adopted.mode === 'missing') {
    return {
      adopted,
      baselineHits: [],
      requestHits: [],
      lookalikes: [],
      ok: false,
      message: '发布被拦截：报告缺少「覆盖版本」或「生效版本」，无法核对发行证据。',
      reasons: ['缺少覆盖版本/生效版本'],
    }
  }

  const baselines = listRows('baseline')
  const waterfall = listRows('waterfall')
  const baselineHits = baselines.filter((row) => evidenceMatchesAdopted(adopted, row['基线版本']))
  const requestHits = waterfall.filter((row) => evidenceMatchesAdopted(adopted, row['生效版本']))
  const lookalikes = findLookalikeReleases(adopted.release || adopted.declared, baselines.map((row) => ({ version: row['基线版本'] }))).map(
    (item) => {
      const matched = baselines.find((row) => canonicalRelease(row['基线版本']) === item.version)
      return {
        ...item,
        baselineId: matched ? Number(matched.id) : 0,
        baselineNo: matched ? String(matched['登记编号'] ?? '') : '',
      }
    },
  )

  const target = adopted.release || adopted.declared
  if (baselineHits.length === 0) {
    reasons.push(
      adopted.mode === 'legacy-range'
        ? `覆盖版本"${adopted.declared}"对应的同系列性能基线不存在，不能发布`
        : `覆盖版本"${adopted.declared}"（采用发行 ${target}）在性能基线中没有精确一致的基线，不能发布`,
    )
    for (const item of lookalikes) reasons.push(item.reason)
    reasons.push('实际发布不得用相近字符串冒充运行；请先登记精确发行的基线与实际请求，再走复测确认')
    return {
      adopted,
      baselineHits,
      requestHits,
      lookalikes,
      ok: false,
      message: `发布被拦截：${reasons.join('；')}`,
      reasons,
    }
  }

  return {
    adopted,
    baselineHits,
    requestHits,
    lookalikes,
    ok: true,
    message: `发行"${target}"证据核对通过：精确基线 ${baselineHits.length} 条、对应实际请求 ${requestHits.length} 条，可发布并回写复测清单。`,
    reasons: [],
  }
}

export function aggregations(rows: EntryRow[]) {
  const confirmed = rows.filter(row => row.status === '已确认').length
  const versions = new Set(rows.map(row => String(row['覆盖版本'] || ''))).size
  const publishDates: Record<string, number> = {}
  for (const row of rows) {
    const date = String(row['生成时刻'] || '').slice(0, 7)
    if (date) publishDates[date] = (publishDates[date] || 0) + 1
  }
  return {
    confirmedReports: confirmed,
    uniqueVersions: versions,  
    publishDates,
    reportHealthScore: calcReportHealth(rows),
  }
}

function calcReportHealth(rows: EntryRow[]): number {
  if (!rows.length) return 0
  const confirmed = rows.filter(row => row.status === '已确认').length
  const hasRecentReports = rows.some(row => {
    const date = String(row['生成时刻'] || '')
    const d = new Date(date)
    return !isNaN(d.getTime()) && Date.now() - d.getTime() < 30 * 86400000
  })
  return Math.round((confirmed / rows.length * 60 + (hasRecentReports ? 40 : 0)))
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}聚合快照`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
    aggregations: aggregations(rows),
  }
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function detectAnomalies(rows: EntryRow[]): { rowId: number; message: string }[] {
  const anomalies: { rowId: number; message: string }[] = []
  const titles = new Map<string, number>()
  for (const row of rows) {
    const title = String(row['报告标题'] || '')
    titles.set(title, (titles.get(title) || 0) + 1)
  }
  for (const [title, count] of titles) {
    if (count > 1) anomalies.push({ rowId: 0, message: `报告标题"${title}"存在${count}份重复报告` })
  }
  // 错用证据检测：已确认报告若没有与采用发行精确一致的基线，
  // 典型如 1.2.3 借用相近字符串 11.2.3 的基线，必须在异常面板点名。
  for (const row of rows) {
    if (String(row.status) !== '已确认') continue
    const check = verifyReportPublication(row)
    if (!check.ok) {
      const lookalikeText = check.lookalikes.length
        ? `；疑似相近版本 ${check.lookalikes.map((item) => `"${item.version}"`).join('、')} 不能作为证据`
        : ''
      anomalies.push({
        rowId: Number(row.id),
        message: `报告 ${String(row['登记编号'] ?? row.id)}「${String(row['报告标题'] ?? '')}」覆盖版本"${check.adopted.declared}"缺少精确一致的性能基线证据${lookalikeText}`,
      })
    }
  }
  return anomalies
}