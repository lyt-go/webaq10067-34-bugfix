import type { EntryRow } from '@/data/types'

/**
 * 发行版本身份核对。
 *
 * 事故根因：旧逻辑用 `String(版本).includes(覆盖版本)` 核对证据，
 * 于是基线 `11.2.3` 因为包含子串 `1.2.3` 被错当成报告覆盖版本 `1.2.3` 的证据，
 * 报告在没有同一发行基线/请求的情况下被发布成「已确认」。
 *
 * 本模块把「发行是否同一」收敛为唯一入口：
 * - 声明的是严格 x.y.z（如 1.2.3）时，候选发行必须**逐字符精确相等**；
 *   `11.2.3`、`1.2.30`、`v1.2.3`（统一去 v 前缀后）都不会再冒充。
 * - 兼容既有报告里的历史写法（如 `1.2.x`、`1.2.*`、`1.2`）：按点分段做
 *   组件级前缀/通配匹配，`1.2.x` 可命中 `1.2.0`，但永远不会命中 `11.2.3`
 *   （首段 1 !== 11）。
 */

export type ReleaseToken =
  | { type: 'num'; value: number }
  | { type: 'wild' }
  | { type: 'text'; value: string }

export interface ReleaseInfo {
  /** 去空白、去单个前导 v/V 后的规范写法 */
  canonical: string
  strict: boolean
  tokens: ReleaseToken[]
}

/** 规范化版本字符串：trim，并去掉一个前导 v/V（v1.2.3 与 1.2.3 视为同一写法）。 */
export function canonicalRelease(raw: unknown): string {
  return String(raw === null || raw === undefined ? '' : raw)
    .trim()
    .replace(/^[vV](?=\d)/, '')
    .trim()
}

const STRICT_RELEASE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

/** 是否为严格的三段数字发行号（允许预发布/构建后缀）。 */
export function isStrictRelease(raw: unknown): boolean {
  return STRICT_RELEASE.test(canonicalRelease(raw))
}

export function releaseTokens(raw: unknown): ReleaseToken[] {
  const canonical = canonicalRelease(raw)
  if (!canonical) return []
  return canonical
    .split('.')
    .filter((segment) => segment.length > 0)
    .map((segment): ReleaseToken => {
      if (/^[xX*]+$/.test(segment)) return { type: 'wild' }
      if (/^\d+$/.test(segment)) return { type: 'num', value: Number(segment) }
      return { type: 'text', value: segment }
    })
}

export function parseRelease(raw: unknown): ReleaseInfo {
  const canonical = canonicalRelease(raw)
  return { canonical, strict: isStrictRelease(canonical), tokens: releaseTokens(canonical) }
}

/**
 * 同一发行判定（精确身份）。生产样本、复测事项、报告采用发行之间一律用它。
 * 绝不使用子串包含。
 */
export function sameRelease(a: unknown, b: unknown): boolean {
  const ca = canonicalRelease(a)
  const cb = canonicalRelease(b)
  return ca.length > 0 && ca === cb
}

/**
 * 证据匹配：把「报告/安排声明的发行」与「基线版本 / 请求生效版本 / 样本发行」核对。
 *
 * 严格声明走精确相等；历史区间写法走组件级前缀通配。
 */
export function releaseMatches(declared: unknown, candidate: unknown): boolean {
  const declaredCanonical = canonicalRelease(declared)
  const candidateCanonical = canonicalRelease(candidate)
  if (!declaredCanonical || !candidateCanonical) return false

  // 严格发行号：只认精确同一发行，封堵 11.2.3 包含 1.2.3 的冒充。
  if (isStrictRelease(declaredCanonical)) {
    return declaredCanonical === candidateCanonical
  }

  // 兼容既有报告的 1.2.x / 1.2.* / 1.2 这类区间写法：按组件逐段比较。
  const declaredTokens = releaseTokens(declaredCanonical)
  const candidateTokens = releaseTokens(candidateCanonical)
  if (declaredTokens.length === 0 || declaredTokens.length > candidateTokens.length) {
    return false
  }
  return declaredTokens.every((token, index) => {
    if (token.type === 'wild') return true
    const candidateToken = candidateTokens[index]
    if (!candidateToken) return false
    if (token.type === 'num') {
      return candidateToken.type === 'num' && candidateToken.value === token.value
    }
    return candidateToken.type === 'text' && candidateToken.value === token.value
  })
}

export interface LookalikeRelease {
  version: string
  reason: string
}

/**
 * 找出与目标「字符串相近但并非同一发行」的候选版本（典型：1.2.3 vs 11.2.3）。
 * 仅用于在拦截/告警里点名冒充者，绝不参与证据匹配。
 */
export function findLookalikeReleases(target: unknown, candidates: Array<{ version: unknown }>): LookalikeRelease[] {
  const wanted = canonicalRelease(target)
  if (!wanted) return []
  const result: LookalikeRelease[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    const version = canonicalRelease(candidate?.version)
    if (!version || seen.has(version)) continue
    seen.add(version)
    if (sameRelease(wanted, version) || releaseMatches(wanted, version)) continue
    // 旧的错误匹配正是 includes；这里把这种包含关系识别为「相近字符串冒充」。
    if (version.includes(wanted) || wanted.includes(version)) {
      result.push({
        version,
        reason: `相近版本“${version}”与目标发行“${wanted}”存在字符串包含关系，不能作为同一发行的证据`,
      })
    }
  }
  return result
}

export type AdoptedReleaseMode = 'strict-covered' | 'strict-effective' | 'legacy-range' | 'missing'

export interface AdoptedRelease {
  /** 报告上填写的覆盖版本原文（trim 后） */
  declared: string
  /** 报告详情真正采用的发行规范值（用于清单与样本的精确对齐） */
  release: string
  mode: AdoptedReleaseMode
}

/**
 * 解析一份报告「真正采用的发行」。
 * 优先使用严格的覆盖版本（本次事故的 1.2.3）；
 * 覆盖版本是历史区间（1.2.x）时，若生效版本是严格号则以生效版本为准，
 * 保证既有报告仍能回写出一致的复测清单。
 */
export function resolveAdoptedRelease(row: { [field: string]: unknown }): AdoptedRelease {
  const covered = String(row['覆盖版本'] ?? '').trim()
  const effective = String(row['生效版本'] ?? '').trim()
  if (isStrictRelease(covered)) {
    return { declared: covered, release: canonicalRelease(covered), mode: 'strict-covered' }
  }
  if (isStrictRelease(effective)) {
    return { declared: covered || effective, release: canonicalRelease(effective), mode: 'strict-effective' }
  }
  if (covered) {
    return { declared: covered, release: canonicalRelease(covered), mode: 'legacy-range' }
  }
  if (effective) {
    return { declared: effective, release: canonicalRelease(effective), mode: 'legacy-range' }
  }
  return { declared: '', release: '', mode: 'missing' }
}

/** 按报告解析出的采用发行，判断某个基线版本/请求版本是否属于同一证据发行。 */
export function evidenceMatchesAdopted(adopted: AdoptedRelease, candidateVersion: unknown): boolean {
  if (adopted.mode === 'missing') return false
  if (adopted.mode === 'legacy-range') {
    return releaseMatches(adopted.declared || adopted.release, candidateVersion)
  }
  // strict-covered / strict-effective：一律精确相等。
  return sameRelease(adopted.release, candidateVersion)
}

/** 资源路径归一化：完整 URL 取 pathname，去掉 query/hash 与结尾斜杠，用于「同路径」判定。 */
export function normalizePath(rawPath: unknown): string {
  let path = String(rawPath ?? '').trim()
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname
    } catch {
      // 退化为原始字符串处理
    }
  }
  path = path.split(/[?#]/)[0] ?? path
  if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '')
  return path
}

/** 两个生产样本是否为同一路径（按归一化后的路径比较，不比较发行）。 */
export function samePath(a: unknown, b: unknown): boolean {
  const pa = normalizePath(a)
  const pb = normalizePath(b)
  return pa.length > 0 && pa === pb
}

/** 便于领域层直接拿到行内版本字段的小工具。 */
export function rowVersion(row: EntryRow | Record<string, unknown>, field = '基线版本'): string {
  return canonicalRelease(row[field])
}
