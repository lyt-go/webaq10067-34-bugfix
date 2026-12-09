# 性能剖析分析台

登记性能剖析剖面，核对操作前后的资源传输时间序列及脚本加载差异。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 剖析剖面 | `profile` | 剖析剖面 | 剖面名称、采集时刻、页面URL |
| 资源捆包 | `bundle` | 资源捆包 | 捆包名称、文件数量、总体积 |
| 拆包分片 | `chunk` | 拆包分片 | 分片编号、所属捆包、分片尺寸 |
| 加载时序 | `waterfall` | 加载时序 | 请求编号、资源路径、耗时毫秒 |
| 脚本开销 | `scriptcost` | 脚本开销 | 脚本路径、解析耗时、执行耗时 |
| 布局偏移 | `layout` | 布局偏移 | 偏移分数、触发元素、记录时刻 |
| 绘制事件 | `paint` | 绘制事件 | 事件类型、涉及元素、发生时刻 |
| 缓存策略 | `cache` | 缓存策略 | 资源路径、缓存命中、过期策略 |
| 预加载项 | `prefetch` | 预加载项 | 目标路径、预载策略、触发时机 |
| 字体加载 | `font` | 字体加载 | 字体名称、文件格式、加载耗时 |
| 图片加载 | `image` | 图片加载 | 图片路径、原始尺寸、压缩比 |
| 三方脚本 | `thirdparty` | 三方脚本 | 脚本来源、注入方式、加载后果 |
| DOM节点 | `dom` | DOM节点 | 节点标签、子节点数、渲染时刻 |
| 懒加载项 | `lazy` | 懒加载项 | 组件路径、可见阈值、触发滚动 |
| 摇树结果 | `tree` | 摇树结果 | 入口模块、移除导出、回收体积 |
| 性能报告 | `report` | 性能报告 | 报告标题、覆盖版本、生成时刻 |
| 性能基线 | `baseline` | 性能基线 | 基线版本、测量指标、基线数值 |
| 对比分析 | `compare` | 对比分析 | 基准剖面、目标剖面、差异比率 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `perf-profile-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 发行版本核对与性能基线复测清单

事故修复后，跨模块的版本证据一律按**同一发行精确核对**，入口集中在
`frontend/src/domain/release.ts`：

- 报告「覆盖版本」是严格 `x.y.z`（如 `1.2.3`）时，基线「基线版本」、请求「生效版本」、
  生产样本「发行」必须逐字符精确相等；`11.2.3` 虽包含子串 `1.2.3`，也不能再充当证据。
- 兼容既有报告的历史区间写法（`1.2.x`、`1.2.*`、`1.2`）：按点分段做组件级前缀/通配匹配，
  可命中 `1.2.0/1.2.1`，但不会跨段命中 `11.2.3`；覆盖版本为区间而「生效版本」是严格号时，
  以生效版本作为报告详情真正采用的发行。
- 报告点「发布报告」（置「已确认」）前由 `verifyReportPublication` 做发布门禁：
  没有精确一致基线时动作被拦截，错误信息会点名相近冒充版本；拦截事件写入只追加审计。
- 发布确认成功后，`syncRetestOnReportConfirm` 把与报告采用发行一致的复测清单回写到
  性能基线侧（`frontend/src/domain/retest.ts` + `frontend/src/api/retest-service.ts`）。

复测清单界面有两处入口：性能基线页与性能报告页底部的 `RetestPanel`，以及独立路由
`/retest`（导航「复测清单」，组件 `frontend/src/views/RetestView.vue`、
`frontend/src/components/RetestPanel.vue`）。清单按「报告卡片 → 复测事项」组织：

- 事项骨架来自该发行在「加载时序」里的真实请求（如 `/desk.html` 图册首开、
  `/profile.js` 剖面分片），并合并先到的生产样本路径。
- 样本按「发行精确相等 + 路径归一化相等」双重匹配；同路径但属于另一发行的并发成功
  （如 `11.2.3` 的 `/profile.js`）只作并发提示，不会闭合 `1.2.3` 的等待事项。
- 结论区分「部分复测可继续」（早期证据与目标发行一致，已证实项保留）与
  「须从原材料申请新的完整复测」（早期证据属于别的发行），并提供对应操作。
- 审计事件、复测安排、生产样本、失败旧记录归档保存在独立 localStorage 键
  `perf-profile-desk:retest:v1`（与标准模块行的 `perf-profile-desk:entries` 分开），
  只追加不改写；面板可导出复测清单 CSV、审计 JSON，并可下载错用证据旧记录核对包。
  后来补证只产生新事件，不会把旧失败记录追溯改写成「当时已正确发布」。

内置示例已包含完整事故现场：`REPO-0005`（覆盖版本 `1.2.3`，修复前按相近基线
`BASE-0005` 的 `11.2.3` 错误发布为已确认的旧记录）、`BASE-0005`（`11.2.3`）、
`WATE-0005/0006/0007`（`/desk.html` 与 `/profile.js` 在 `1.2.3`/`11.2.3` 下的真实请求），
以及安排 `RT-20261209-01` 的三份生产样本（图册首开已证实、剖面分片请求中、
另一发行同路径并发成功）和历史审计/归档。
