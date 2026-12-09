import type { RetestState } from '@/domain/retest'
import { SEED_ROWS } from './seed'

/**
 * 复测子系统的内置场景数据，精确对应任务叙述的事故现场：
 * - REPO-0005（覆盖版本 1.2.3）是修复前按相近基线 11.2.3 错误发布的旧记录；
 * - 运营已为 1.2.3 发出复测安排 RT-20261209-01，报告已被下游使用；
 * - 第一份生产样本只证实 /desk.html 图册首开（1.2.3）；
 * - /profile.js 剖面分片（1.2.3）仍在请求中；
 * - 并发到达的 /profile.js（11.2.3）成功样本属于另一个发行，不能关闭原等待事项；
 * - 审计与归档只追加，保留「当时已发布（实为错用证据）」的历史结论供下载核对。
 */
export function createDefaultRetestState(): RetestState {
  const incidentReport = SEED_ROWS.report.find((row) => Number(row.id) === 5) ?? null

  return {
    arrangements: [
      {
        id: 'RT-20261209-01',
        reportId: 5,
        reportNo: 'REPO-0005',
        title: '1.2.3版本发布性能复测报告（错用证据旧记录）',
        release: '1.2.3',
        issuedAt: '2026-12-09 09:10:00',
        issuedBy: '运营·林岚',
        status: 'partial',
        downstreamUsed: true,
        stageScope: ['图册首开', '剖面分片'],
        earlyEvidence: {
          release: '1.2.3',
          sampleIds: ['SAMP-SEED-1'],
          paths: ['/desk.html'],
          at: '2026-12-09 09:12:03',
        },
        note: '运营人员已给这次1.2.3发布发出复测安排；早期真证据仅覆盖图册首开，剖面分片仍在请求。所选发行报告已被下游使用。',
      },
    ],
    samples: [
      {
        id: 'SAMP-SEED-1',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        path: '/desk.html',
        release: '1.2.3',
        stage: '图册首开',
        requestRef: 'WATE-0005',
        status: 'observed',
        ok: true,
        observedAt: '2026-12-09 09:12:03',
        recordedAt: '2026-12-09 09:12:03',
        source: 'production',
        note: '第一份生产观察：现场路线图册首开成功，只证实图册首开。',
      },
      {
        id: 'SAMP-SEED-2',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        path: '/profile.js',
        release: '1.2.3',
        stage: '剖面分片',
        requestRef: 'WATE-0006',
        status: 'in-flight',
        ok: false,
        observedAt: '2026-12-09 09:12:20',
        recordedAt: '2026-12-09 09:12:20',
        source: 'production',
        note: '沿线剖面分片（北坡/山脊/东谷）动态导入，请求仍在进行中。',
      },
      {
        id: 'SAMP-SEED-3',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        path: '/profile.js',
        release: '11.2.3',
        stage: '剖面分片',
        requestRef: 'WATE-0007',
        status: 'observed',
        ok: true,
        observedAt: '2026-12-09 09:12:31',
        recordedAt: '2026-12-09 09:12:31',
        source: 'production',
        note: '同一次复验中并发到达的另一个发行11.2.3同路径真实样本；其成功不能把1.2.3的等待事项当作已通过。',
      },
    ],
    audit: [
      {
        id: 'AUDIT-SEED-1',
        at: '2026-12-08 18:02:11',
        actor: '旧版匹配逻辑',
        module: 'report',
        action: '发布报告',
        ref: 'REPO-0005',
        reportId: 5,
        release: '1.2.3',
        detail:
          '旧逻辑以 String(基线版本).includes(覆盖版本) 核对证据，基线“11.2.3”包含子串“1.2.3”而被误判为同一发行；REPO-0005 被置为「已确认」。这是错用相近字符串证据的失败旧记录。',
        tags: ['wrong-evidence', 'legacy-incident'],
        snapshot: incidentReport ? JSON.parse(JSON.stringify(incidentReport)) : null,
      },
      {
        id: 'AUDIT-SEED-2',
        at: '2026-12-09 09:10:00',
        actor: '运营·林岚',
        module: 'retest',
        action: '发出复测安排',
        ref: 'RT-20261209-01',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        release: '1.2.3',
        detail: '运营人员为1.2.3发布发出复测安排，范围：/desk.html 图册首开、/profile.js 剖面分片；该发行报告已被下游使用。',
      },
      {
        id: 'AUDIT-SEED-3',
        at: '2026-12-09 09:12:03',
        actor: '生产观察接入',
        module: 'retest',
        action: '登记生产样本',
        ref: 'RT-20261209-01',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        release: '1.2.3',
        detail: '样本 SAMP-SEED-1：/desk.html（发行1.2.3）图册首开已证实。',
      },
      {
        id: 'AUDIT-SEED-4',
        at: '2026-12-09 09:12:20',
        actor: '生产观察接入',
        module: 'retest',
        action: '登记生产样本',
        ref: 'RT-20261209-01',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        release: '1.2.3',
        detail: '样本 SAMP-SEED-2：/profile.js（发行1.2.3）剖面分片请求中。',
      },
      {
        id: 'AUDIT-SEED-5',
        at: '2026-12-09 09:12:31',
        actor: '生产观察接入',
        module: 'retest',
        action: '登记生产样本',
        ref: 'RT-20261209-01',
        arrangementId: 'RT-20261209-01',
        reportId: 5,
        release: '11.2.3',
        detail:
          '样本 SAMP-SEED-3：/profile.js（发行11.2.3）并发到达并成功。按「发行+路径」精确隔离，仅作并发提示，不计入1.2.3事项。',
        tags: ['cross-release-concurrency'],
      },
    ],
    archives: [
      {
        id: 'ARC-SEED-1',
        kind: 'wrong-evidence-report',
        ref: 'REPO-0005',
        at: '2026-12-08 18:02:11',
        reason: '修复前错用11.2.3相近基线发布1.2.3报告的失败旧记录快照；仍可供下载核对。',
        payload: incidentReport ? JSON.parse(JSON.stringify(incidentReport)) : null,
        auditIds: ['AUDIT-SEED-1'],
      },
    ],
  }
}
