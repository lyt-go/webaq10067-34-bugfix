<template>
  <section class="page" data-module="retest">
    <header class="page-head">
      <div>
        <h2>复测清单</h2>
        <p class="page-desc">
          性能报告确认状态回写到性能基线的复测安排：按报告真正采用的发行精确核对实际请求与生产样本，
          跟踪部分复测能否继续或是否需要从原材料申请新的完整复测。
        </p>
      </div>
    </header>
    <RetestPanel />
  </section>
</template>

<script setup lang="ts">
import RetestPanel from '@/components/RetestPanel.vue'
</script>
