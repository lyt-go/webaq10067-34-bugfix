<template>
  <section class="rt-panel" data-testid="retest-panel" :data-board-cards="board?.cards.length ?? 0">
    <header class="rt-head">
      <div>
        <h3 class="rt-title">性能基线 · 复测清单</h3>
        <p class="rt-sub">
          清单由性能报告确认状态回写，目标发行与报告详情真正采用的版本<b>精确一致</b>；
          生产样本按「发行 + 同路径」双重核对，相近字符串（如 11.2.3 之于 1.2.3）不得冒充运行，
          另一发行的并发成功不会闭合本发行的等待事项。
        </p>
      </div>
      <div class="rt-toolbar">
        <button class="btn" type="button" data-testid="retest-refresh" @click="reload">刷新清单</button>
        <button class="btn" type="button" data-testid="retest-export-csv" @click="exportCsv">导出复测清单CSV</button>
        <button class="btn" type="button" data-testid="retest-export-audit" @click="exportAudit">导出审计记录JSON</button>
      </div>
    </header>

    <div v-if="board" class="rt-summary" data-testid="retest-summary">
      <span class="rt-summary-item">清单卡片 <strong data-testid="summary-cards">{{ board.summary.cards }}</strong></span>
      <span class="rt-summary-item">复测事项 <strong data-testid="summary-items">{{ board.summary.items }}</strong></span>
      <span class="rt-summary-item ok">已证实 <strong data-testid="summary-verified">{{ board.summary.verified }}</strong></span>
      <span class="rt-summary-item run">请求中 <strong data-testid="summary-inflight">{{ board.summary.inFlight }}</strong></span>
      <span class="rt-summary-item wait">等待 <strong data-testid="summary-waiting">{{ board.summary.waiting + board.summary.failed }}</strong></span>
      <span class="rt-summary-item bad">错用证据旧记录 <strong data-testid="summary-wrong">{{ board.summary.wrongEvidence }}</strong></span>
      <span class="rt-summary-item">审计事件 <strong data-testid="summary-audit">{{ board.summary.audit }}</strong></span>
    </div>

    <form class="rt-sample-form" data-testid="sample-form" @submit.prevent="submitSample">
      <h4>登记生产观察样本</h4>
      <div class="rt-form-grid">
        <label class="rt-field">
          <span>关联报告</span>
          <select v-model="form.reportId" data-testid="sample-report">
            <option value="">不关联报告（仅登记样本）</option>
            <option v-for="card in board?.cards ?? []" :key="card.reportId ?? card.arrangement?.id" :value="String(card.reportId ?? '')">
              {{ card.reportNo || card.arrangement?.id || '未关联' }} · {{ card.title || card.targetRelease }}（{{ card.targetRelease || '无发行' }}）
            </option>
          </select>
        </label>
        <label class="rt-field">
          <span>资源路径（同路径核对键）</span>
          <input v-model="form.path" data-testid="sample-path" placeholder="例如 /profile.js 或 /desk.html" />
        </label>
        <label class="rt-field">
          <span>样本所属发行（精确版本）</span>
          <input v-model="form.release" data-testid="sample-release" placeholder="例如 1.2.3" />
        </label>
        <label class="rt-field">
          <span>观察环节</span>
          <input v-model="form.stage" list="rt-stage-options" data-testid="sample-stage" placeholder="图册首开 / 剖面分片" />
          <datalist id="rt-stage-options">
            <option value="图册首开"></option>
            <option value="剖面分片"></option>
            <option value="生产请求"></option>
          </datalist>
        </label>
        <label class="rt-field">
          <span>样本结果</span>
          <select v-model="form.result" data-testid="sample-result">
            <option value="observed-ok">已证实（生产成功）</option>
            <option value="in-flight">请求中（在途）</option>
            <option value="failed">失败</option>
          </select>
        </label>
        <label class="rt-field">
          <span>观察时刻（留空取当前）</span>
          <input v-model="form.at" data-testid="sample-at" placeholder="YYYY-MM-DD HH:mm:ss" />
        </label>
        <label class="rt-field rt-field-wide">
          <span>备注</span>
          <input v-model="form.note" data-testid="sample-note" placeholder="观察来源、并发情况等" />
        </label>
      </div>
      <div class="rt-form-actions">
        <button class="btn primary" type="submit" data-testid="submit-sample">登记样本并重新核对清单</button>
        <span v-if="notice" class="rt-notice" data-testid="sample-message">{{ notice }}</span>
        <span v-if="error" class="error-text" data-testid="panel-error">{{ error }}</span>
      </div>
    </form>

    <div v-if="loading" class="rt-loading" data-testid="retest-loading">正在读取复测清单…</div>

    <article
      v-for="card in board?.cards ?? []"
      :key="String(card.reportId ?? card.arrangement?.id)"
      class="rt-card"
      :data-testid="`retest-card-${card.reportId ?? card.arrangement?.id}`"
      :data-report-id="card.reportId ?? ''"
      :data-release="card.targetRelease"
      :data-evidence="card.evidenceVerdict"
      :data-verdict="card.retestVerdict"
    >
      <div class="rt-card-head">
        <div class="rt-card-title">
          <h4>{{ card.title || card.reportNo || '复测安排卡片' }}</h4>
          <div class="rt-card-meta">
            <span data-testid="card-report-no">{{ card.reportNo || card.arrangement?.reportNo || '—' }}</span>
            <span>报告状态：<b>{{ card.reportStatus || '—' }}</b></span>
            <span>覆盖版本：<b data-testid="card-declared">{{ card.declaredVersion || '—' }}</b></span>
            <span>真正采用发行：<b class="rt-release" data-testid="card-adopted-release">{{ card.targetRelease || '—' }}</b></span>
            <span v-if="card.arrangement" :data-testid="`arrangement-${card.reportId}`">
              复测安排 {{ card.arrangement.id }} · {{ card.arrangement.issuedBy }} · {{ card.arrangement.issuedAt }}
            </span>
            <span v-if="card.arrangement?.downstreamUsed" class="rt-badge rt-badge-downstream" data-testid="downstream-used">报告已被下游使用</span>
          </div>
        </div>
        <div class="rt-badges">
          <span
            class="rt-badge"
            :class="card.evidenceVerdict === 'wrong-evidence' ? 'rt-badge-bad' : 'rt-badge-ok'"
            :data-testid="`evidence-verdict-${card.reportId ?? card.arrangement?.id}`"
          >
            {{ card.evidenceVerdict === 'wrong-evidence' ? '错用证据旧记录' : '证据核对通过' }}
          </span>
          <span
            class="rt-badge"
            :class="`rt-verdict-${card.retestVerdict}`"
            :data-testid="`retest-verdict-${card.reportId ?? card.arrangement?.id}`"
          >
            {{ verdictLabel(card.retestVerdict) }}
          </span>
        </div>
      </div>

      <div v-if="card.evidenceVerdict === 'wrong-evidence'" class="rt-evidence-warning" data-testid="wrong-evidence-box">
        <p>
          该报告的确认结论没有与采用发行 <b>{{ card.targetRelease }}</b> 精确一致的性能基线支撑；
          失败旧记录原样保留，可供下载核对，后来补证不会把它改写为「当时已正确发布」。
        </p>
        <ul v-if="card.lookalikes.length" class="rt-lookalike-list" data-testid="lookalike-list">
          <li v-for="item in card.lookalikes" :key="item.version" data-testid="lookalike-item">
            {{ item.reason }}（基线编号 {{ item.baselineNo || '—' }}）
          </li>
        </ul>
        <p v-if="card.remediated" class="rt-remediated" data-testid="remediated-note">
          该旧记录已纠正为「已撤回」；原始发布结论与快照保存在审计日志和归档中。
        </p>
        <div class="rt-card-actions">
          <button class="btn" type="button" :data-testid="`download-incident-${card.reportId}`" @click="downloadIncident(card)">
            下载失败旧记录核对（JSON）
          </button>
          <button
            v-if="card.reportStatus !== '已撤回'"
            class="btn danger"
            type="button"
            :data-testid="`remediate-${card.reportId}`"
            @click="remediate(card)"
          >
            纠正错用证据并撤回旧记录
          </button>
          <span v-else class="rt-notice" data-testid="remediated-tag">已纠正并撤回</span>
        </div>
      </div>

      <div class="rt-evidence-line" data-testid="evidence-line">
        <span>精确基线：
          <template v-if="card.baselineMatches.length">
            <span v-for="row in card.baselineMatches" :key="String(row.id)" class="rt-chip" data-testid="baseline-match">
              {{ row['登记编号'] }} / {{ row['基线版本'] }}
            </span>
          </template>
          <span v-else class="rt-muted">无精确一致基线</span>
        </span>
        <span>实际请求（加载时序）：{{ card.requestMatches.length }} 条</span>
      </div>

      <div class="rt-table-scroll">
        <table class="data-table rt-item-table">
          <thead>
            <tr>
              <th>复测事项（环节）</th>
              <th>资源路径</th>
              <th>目标发行</th>
              <th>关联请求</th>
              <th>事项状态</th>
              <th>命中的同发行生产样本</th>
              <th>并发的其他发行同路径样本（不计入）</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in card.items"
              :key="item.key"
              :data-testid="`retest-item-${item.key}`"
              :data-state="item.state"
              :data-release="item.release"
            >
              <td data-testid="item-stage">{{ item.stage }}</td>
              <td class="rt-path" data-testid="item-path">{{ item.path }}</td>
              <td><b data-testid="item-release">{{ item.release }}</b></td>
              <td data-testid="item-request">{{ item.requestNo || '—' }}</td>
              <td>
                <span class="rt-state" :class="`rt-state-${item.state}`" data-testid="retest-item-state">
                  {{ itemStateLabel(item.state) }}
                </span>
              </td>
              <td>
                <ul v-if="item.matchedSamples.length" class="rt-sample-list">
                  <li v-for="sample in item.matchedSamples" :key="sample.id" :data-testid="`matched-sample-${sample.id}`">
                    {{ sample.release }} · {{ sample.path }} · {{ sampleStatusLabel(sample.status) }} · {{ sample.observedAt || sample.recordedAt || '时刻未知' }}
                    <em v-if="sample.source === 'raw-material'" class="rt-source-tag">（由实际请求推导）</em>
                  </li>
                </ul>
                <span v-else class="rt-muted">尚无同发行样本</span>
              </td>
              <td>
                <ul v-if="item.concurrentSamples.length || item.concurrentRequests.length" class="rt-sample-list rt-concurrent-list" data-testid="concurrent-evidence">
                  <li v-for="sample in item.concurrentSamples" :key="`cs-${sample.id}`" data-testid="concurrent-sample">
                    {{ sample.release }} · {{ sample.path }} · {{ sampleStatusLabel(sample.status) }}
                    <span class="rt-concurrent-flag">其他发行，不计入本事项</span>
                  </li>
                  <li v-for="row in item.concurrentRequests" :key="`cr-${String(row.id)}`" data-testid="concurrent-request">
                    {{ row['生效版本'] }} · {{ row['资源路径'] }} · 请求行 {{ row['登记编号'] }}
                    <span class="rt-concurrent-flag">其他发行实际请求</span>
                  </li>
                </ul>
                <span v-else class="rt-muted">无并发同路径证据</span>
              </td>
            </tr>
            <tr v-if="!card.items.length">
              <td colspan="7" class="empty-state" data-testid="retest-empty-items">
                该发行的复测清单还没有实际请求；请先在「加载时序」登记精确发行的请求，或登记生产样本。
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="rt-verdict-box" :class="`rt-verdict-box-${card.retestVerdict}`" data-testid="verdict-box">
        <p><b>核对结论：</b><span data-testid="verdict-text">{{ card.verdictText }}</span></p>
        <p class="rt-recommendation" data-testid="verdict-recommendation">处置建议：{{ card.recommendation }}</p>
        <div class="rt-card-actions">
          <button
            class="btn primary"
            type="button"
            :data-testid="`late-evidence-${card.reportId}`"
            :disabled="card.counts.total === 0 || card.counts.verified === card.counts.total"
            @click="lateEvidence(card)"
          >
            补录后到的同发行证据（闭合剩余事项）
          </button>
          <button class="btn" type="button" :data-testid="`new-full-${card.reportId}`" @click="newFullRetest(card)">
            从原材料申请新的完整复测
          </button>
          <RouterLink class="btn rt-link-btn" :to="'/baseline'">查看性能基线模块</RouterLink>
          <RouterLink class="btn rt-link-btn" :to="'/report'">查看性能报告模块</RouterLink>
        </div>
      </div>

      <details class="rt-card-audit" :data-testid="`card-audit-${card.reportId ?? card.arrangement?.id}`">
        <summary>本报告/安排的审计留痕（{{ card.audit.length }}）</summary>
        <ul class="rt-audit-list">
          <li v-for="event in card.audit" :key="event.id" :data-testid="`card-audit-event-${event.id}`">
            <span class="rt-audit-at">{{ event.at }}</span>
            <span class="rt-audit-action">{{ event.action }}</span>
            <span class="rt-audit-detail">{{ event.detail }}</span>
          </li>
          <li v-if="!card.audit.length" class="rt-muted">暂无留痕</li>
        </ul>
      </details>
    </article>

    <section class="rt-audit-panel" data-testid="audit-log">
      <h4>操作审计与旧记录（只追加，不改写历史）</h4>
      <p class="rt-muted">
        每次发布拦截、确认回写、样本登记、复测申请与证据纠正都追加一条审计；后来补证只产生新事件，
        不会把 2026-12-08 的失败旧记录改写成当时已正确发布。
      </p>
      <ul class="rt-audit-list rt-audit-full">
        <li v-for="event in recentAudit" :key="event.id" :data-testid="`audit-event-${event.id}`" :data-action="event.action">
          <span class="rt-audit-at">{{ event.at }}</span>
          <span class="rt-audit-actor">{{ event.actor }}</span>
          <span class="rt-audit-action">{{ event.action }}</span>
          <span class="rt-audit-ref">{{ event.ref ?? '' }}</span>
          <span class="rt-audit-detail">{{ event.detail }}</span>
        </li>
      </ul>
      <p v-if="board && board.state.audit.length > recentAudit.length" class="rt-muted">
        仅显示最近 {{ recentAudit.length }} 条，完整记录请用「导出审计记录JSON」下载核对。
      </p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  downloadAuditJSON,
  downloadChecklistCSV,
  downloadIncidentArchive,
  getRetestBoard,
  arriveLateEvidence,
  correctWrongEvidence,
  recordSample,
  requestNewFullRetest,
} from '@/api/retest-service'
import {
  ITEM_STATE_LABEL,
  RETEST_VERDICT_LABEL,
  SAMPLE_STATUS_LABEL,
  type RetestCard,
  type RetestBoard,
  type RetestVerdict,
  type ItemState,
  type SampleStatus,
} from '@/domain/retest'

const props = defineProps<{ moduleKey?: string }>()
void props

const board = ref<RetestBoard | null>(null)
const loading = ref(false)
const notice = ref('')
const error = ref('')
const form = ref({
  reportId: '',
  path: '/profile.js',
  release: '1.2.3',
  stage: '剖面分片',
  result: 'observed-ok',
  at: '',
  note: '',
})

const recentAudit = computed(() => {
  const events = board.value?.state.audit ?? []
  return [...events].sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, 30)
})

function verdictLabel(verdict: RetestVerdict): string {
  return RETEST_VERDICT_LABEL[verdict] ?? verdict
}
function itemStateLabel(state: ItemState): string {
  return ITEM_STATE_LABEL[state] ?? state
}
function sampleStatusLabel(status: SampleStatus): string {
  return SAMPLE_STATUS_LABEL[status] ?? status
}

async function reload(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    board.value = getRetestBoard()
    if (!form.value.reportId && board.value.cards.length) {
      const preferred =
        board.value.cards.find((card) => card.evidenceVerdict === 'wrong-evidence' && card.reportId !== null) ??
        board.value.cards.find((card) => card.reportId !== null)
      if (preferred?.reportId !== null && preferred?.reportId !== undefined) {
        form.value.reportId = String(preferred.reportId)
      }
    }
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '复测清单读取失败'
  } finally {
    loading.value = false
  }
}

async function submitSample(): Promise<void> {
  error.value = ''
  notice.value = ''
  try {
    const sample = recordSample({
      reportId: form.value.reportId === '' ? undefined : form.value.reportId,
      path: form.value.path,
      release: form.value.release,
      stage: form.value.stage,
      result: form.value.result as 'observed-ok' | 'in-flight' | 'failed',
      at: form.value.at,
      note: form.value.note,
    })
    notice.value = `样本 ${sample.id} 已登记，清单已按「发行+路径」重新核对。`
    form.value.note = ''
    await reload()
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '样本登记失败'
  }
}

function exportCsv(): void {
  error.value = ''
  try {
    downloadChecklistCSV()
    notice.value = '复测清单 CSV 已导出。'
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '导出失败'
  }
}

function exportAudit(): void {
  error.value = ''
  try {
    downloadAuditJSON()
    notice.value = '审计记录 JSON 已导出。'
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '导出失败'
  }
}

function downloadIncident(card: RetestCard): void {
  error.value = ''
  try {
    if (card.reportId === null) throw new Error('该卡片没有关联报告记录')
    downloadIncidentArchive(card.reportId)
    notice.value = `旧记录 ${card.reportNo} 核对包已下载。`
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '下载失败'
  }
}

async function lateEvidence(card: RetestCard): Promise<void> {
  error.value = ''
  notice.value = ''
  try {
    if (card.reportId === null) throw new Error('该卡片没有关联报告记录')
    const created = arriveLateEvidence(card.reportId)
    notice.value = created.length
      ? `已补录 ${created.length} 份后到的同发行证据，剩余事项已闭合，部分复测可继续/完成。`
      : '没有待闭合事项。'
    await reload()
    notifyDataChanged()
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '补录证据失败'
  }
}

async function newFullRetest(card: RetestCard): Promise<void> {
  error.value = ''
  notice.value = ''
  try {
    if (card.reportId === null) throw new Error('该卡片没有关联报告记录')
    const arrangement = requestNewFullRetest(card.reportId)
    notice.value = `已从原材料创建新的完整复测安排 ${arrangement.id}，旧安排标记为被取代。`
    await reload()
    notifyDataChanged()
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '申请新复测失败'
  }
}

async function remediate(card: RetestCard): Promise<void> {
  error.value = ''
  notice.value = ''
  try {
    if (card.reportId === null) throw new Error('该卡片没有关联报告记录')
    const result = correctWrongEvidence(card.reportId)
    if (!result.ok) throw new Error(result.message)
    notice.value = result.message
    await reload()
    notifyDataChanged()
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : '纠正失败'
  }
}

function notifyDataChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('perf:data-changed'))
  }
}

function onDataChanged(): void {
  void reload()
}

onMounted(() => {
  void reload()
  window.addEventListener('perf:data-changed', onDataChanged)
})
onUnmounted(() => {
  window.removeEventListener('perf:data-changed', onDataChanged)
})
</script>

<style scoped>
.rt-panel {
  margin-top: 20px;
  background: #fff;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
  padding: 18px;
}
.rt-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}
.rt-title {
  margin: 0 0 6px;
  font-size: 18px;
  color: #163e32;
}
.rt-sub {
  margin: 0;
  max-width: 900px;
  font-size: 12.5px;
  line-height: 1.7;
  color: #50665e;
}
.rt-toolbar {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.rt-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 14px 0;
}
.rt-summary-item {
  background: #f1f5f2;
  border: 1px solid #dce6df;
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12.5px;
  color: #344e40;
}
.rt-summary-item strong {
  font-family: 'IBM Plex Mono', monospace;
  margin-left: 4px;
}
.rt-summary-item.ok { background: #e7f6ec; border-color: #bfe6cc; }
.rt-summary-item.run { background: #e8f1fd; border-color: #c3d8f7; }
.rt-summary-item.wait { background: #f6f1e7; border-color: #e7d9bd; }
.rt-summary-item.bad { background: #fdeceb; border-color: #f3c6c2; color: #b42318; }
.rt-sample-form {
  border: 1px dashed #9eafa4;
  border-radius: 10px;
  padding: 14px;
  margin-bottom: 16px;
  background: #fafcf9;
}
.rt-sample-form h4 { margin: 0 0 10px; font-size: 14px; color: #163e32; }
.rt-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px 12px;
}
.rt-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #50665e; }
.rt-field input,
.rt-field select {
  font: inherit;
  padding: 8px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  background: #fff;
}
.rt-field-wide { grid-column: 1 / -1; }
.rt-form-actions { display: flex; align-items: center; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.rt-notice { color: #175849; font-size: 13px; }
.rt-loading { color: #50665e; font-size: 13px; padding: 8px 0; }
.rt-card {
  border: 1px solid #dce6df;
  border-radius: 10px;
  padding: 14px;
  margin-bottom: 16px;
  background: #fff;
}
.rt-card-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.rt-card-title h4 { margin: 0 0 6px; font-size: 15.5px; color: #192e27; }
.rt-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: 12px;
  color: #50665e;
}
.rt-release {
  font-family: 'IBM Plex Mono', monospace;
  color: #175849;
  background: #e6ede7;
  border-radius: 4px;
  padding: 1px 6px;
}
.rt-badges { display: flex; gap: 8px; flex-wrap: wrap; align-items: flex-start; }
.rt-badge {
  display: inline-block;
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid transparent;
  white-space: nowrap;
}
.rt-badge-ok { background: #e7f6ec; color: #166534; border-color: #bfe6cc; }
.rt-badge-bad { background: #fdeceb; color: #b42318; border-color: #f3c6c2; }
.rt-badge-downstream { background: #eef2ff; color: #3730a3; border-color: #c7d2fe; }
.rt-verdict-partial-continue { background: #fef3c7; color: #92400e; border-color: #fde68a; }
.rt-verdict-completed { background: #e7f6ec; color: #166534; border-color: #bfe6cc; }
.rt-verdict-new-full-required { background: #fdeceb; color: #b42318; border-color: #f3c6c2; }
.rt-verdict-in-progress { background: #e8f1fd; color: #1d4ed8; border-color: #c3d8f7; }
.rt-verdict-waiting, .rt-verdict-empty { background: #f1f5f2; color: #50665e; border-color: #dce6df; }
.rt-verdict-superseded { background: #f1f5f9; color: #475569; border-color: #cbd5e1; }
.rt-evidence-warning {
  border: 1px solid #f3c6c2;
  background: #fef6f5;
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 10px;
  font-size: 13px;
  line-height: 1.7;
  color: #7a271a;
}
.rt-lookalike-list { margin: 6px 0; padding-left: 18px; }
.rt-remediated { color: #166534; font-weight: 600; }
.rt-evidence-line {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  font-size: 12.5px;
  color: #344e40;
  margin-bottom: 10px;
}
.rt-chip {
  display: inline-block;
  margin: 0 4px;
  padding: 1px 8px;
  border-radius: 999px;
  background: #e6ede7;
  border: 1px solid #cfdbd5;
  font-family: 'IBM Plex Mono', monospace;
  font-size: 11.5px;
}
.rt-muted { color: #8a9a92; }
.rt-table-scroll { overflow-x: auto; border: 1px solid #dce6df; border-radius: 8px; }
.rt-item-table { min-width: 980px; }
.rt-item-table th { white-space: nowrap; }
.rt-path { font-family: 'IBM Plex Mono', monospace; font-size: 12px; word-break: break-all; }
.rt-state {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  white-space: nowrap;
}
.rt-state-verified { background: #e7f6ec; color: #166534; }
.rt-state-in-flight { background: #e8f1fd; color: #1d4ed8; }
.rt-state-waiting { background: #f1f5f2; color: #50665e; }
.rt-state-failed { background: #fdeceb; color: #b42318; }
.rt-sample-list { margin: 0; padding-left: 16px; font-size: 12px; line-height: 1.7; color: #344e40; }
.rt-concurrent-list { color: #9a3412; }
.rt-concurrent-flag {
  display: inline-block;
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 4px;
  background: #ffedd5;
  color: #9a3412;
  font-size: 11px;
}
.rt-source-tag { color: #8a9a92; font-style: normal; }
.rt-verdict-box {
  margin-top: 12px;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.7;
  border: 1px solid #dce6df;
  background: #fafcf9;
}
.rt-verdict-box p { margin: 2px 0; }
.rt-verdict-box-partial-continue { border-color: #fde68a; background: #fffbeb; }
.rt-verdict-box-completed { border-color: #bfe6cc; background: #f0fdf4; }
.rt-verdict-box-new-full-required { border-color: #f3c6c2; background: #fef6f5; }
.rt-verdict-recommendation { color: #50665e; }
.rt-card-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; align-items: center; }
.btn.danger { border-color: #f3c6c2; color: #b42318; background: #fff; }
.btn.danger:hover { background: #fdeceb; }
.rt-link-btn { text-decoration: none; display: inline-flex; align-items: center; }
.rt-card-audit { margin-top: 10px; font-size: 12.5px; }
.rt-card-audit summary { cursor: pointer; color: #175849; font-weight: 600; }
.rt-audit-list { list-style: none; margin: 8px 0 0; padding: 0; }
.rt-audit-list li {
  display: grid;
  grid-template-columns: 150px 130px 150px 110px 1fr;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px dashed #e2e8e4;
  font-size: 12px;
  line-height: 1.6;
}
.rt-audit-full li { grid-template-columns: 150px 110px 150px 120px 1fr; }
.rt-audit-at { font-family: 'IBM Plex Mono', monospace; color: #50665e; white-space: nowrap; }
.rt-audit-action { font-weight: 600; color: #163e32; }
.rt-audit-ref { color: #175849; font-family: 'IBM Plex Mono', monospace; }
.rt-audit-detail { color: #475569; }
.rt-audit-panel {
  margin-top: 8px;
  border: 1px solid #dce6df;
  border-radius: 10px;
  padding: 14px;
  background: #fafcf9;
}
.rt-audit-panel h4 { margin: 0 0 6px; font-size: 15px; color: #163e32; }
@media (max-width: 900px) {
  .rt-audit-list li,
  .rt-audit-full li {
    grid-template-columns: 1fr;
    gap: 2px;
  }
}
</style>
