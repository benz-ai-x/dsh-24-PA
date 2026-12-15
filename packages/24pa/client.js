// 24私助工作区 panel (F01): business overview / access modules with the
// shared SVG + semantic-color + keyboard/focus vocabulary. Read-mostly for
// business content; parameters are editable through the System-category
// configuration form (F33), whose save path validates, rewrites the AGENTS.md
// config block, and reloads — chat and the form share one config source.
// F35 (2.6): workspace configuration management (binding/reload/effective
// config/health & budget) lives on the panel's System category under the
// Workspace & config card — the dsh settings「24私助」section is retired;
// the panel is the single entry for workspace management.
// F21 (P53): UI/UX walkthrough fixes — tighter vertical rhythm, one primary
// action per view, unified status-badge vocabulary, human-first copy with
// tech detail folded away, and design-doc tab color semantics.
// F26 (P58): capability cards — 首页总览 + 四分类 tab（事务与计划/知识与
// 资料/接入与设置/运行与维护），卡片由
// CARD_REGISTRY 驱动：注册即生卡，点卡片进入二级详情（原视图平移）。浅色为
// 设计主参考（--pa-ink/--pa-muted 双层文字层级暗色跟随不掉队）。
window.__ModuleLoader__.load({
  id: '@benz-ai-x/dsh-24pa',
  factory(require) {
    const React = require('react'), h = React.createElement;
    const zh = {
      panel: '24私助工作区', title: '24私助', home: '首页',
      work: '事务与计划', knowledge: '知识与资料', setup: '接入与设置', ops: '运行与维护',
      review: '手写审核', awaiting_review: '待审核', needs_rereview: '需重新审核', returned: '已退回', collecting: '收集中',
      collected: '已收齐', approved: '已通过', pending_review: '待审核', stale: '已失效', superseded: '已取代',
      reminderOnce: '单次', reminderDaily: '每日', reminderPaused: '已暂停', reminderCanceled: '已取消', reminderDone: '已结束',
      queued: '排队中', running: '处理中', completed: '已完成', accepted: '已接纳',
      sent: '已发送', pending: '待发送', sending: '发送中', failed: '未完成', limited: '投递受限', expired: '已过期', unknown: '结果未知', redirected: '已回退',
      waiting: '等待处理', stopping: '正在停止', timed_out: '累计执行超时', skipped: '已跳过', rejected: '已拒绝', delivering: '待投递', model_done: '已生成', unconfirmed: '待核对',
      abandoned: '已放弃',
      waiting_input: '等待补充', stopped: '已停止', needs_reconciliation: '需核对',
      'status.ok': '正常', 'status.warn': '待核验', 'status.error': '需要处理', 'status.missing': '待配置', 'status.unchecked': '尚未检查',
    };
    // F27（P59）：中英双语——命名空间字典走 register({zh,en})；内联文案走
    // resolveText({zh,en}) 的 L() 帮助函数（dsh 官方内联双语通道，与字符串
    // 同址维护）；切换即时生效由 Panel 的 useSyncExternalStore 订阅保证。
    const en = {
      panel: '24PA Workspace', title: '24PA', home: 'Home',
      work: 'Work & plans', knowledge: 'Knowledge & content', setup: 'Connections & setup', ops: 'Operations & maintenance',
      review: 'Handwriting Review', awaiting_review: 'Awaiting review', needs_rereview: 'Needs re-review', returned: 'Returned', collecting: 'Collecting',
      collected: 'All pages in', approved: 'Approved', pending_review: 'Awaiting review', stale: 'Stale', superseded: 'Superseded',
      reminderOnce: 'Once', reminderDaily: 'Daily', reminderPaused: 'Paused', reminderCanceled: 'Canceled', reminderDone: 'Done',
      queued: 'Queued', running: 'Running', completed: 'Completed', accepted: 'Accepted',
      sent: 'Sent', pending: 'Pending', sending: 'Sending', failed: 'Failed', limited: 'Delivery limited', expired: 'Expired', unknown: 'Unknown', redirected: 'Redirected',
      waiting: 'Waiting', stopping: 'Stopping', timed_out: 'Timed out', skipped: 'Skipped', rejected: 'Rejected', delivering: 'Awaiting delivery', model_done: 'Generated', unconfirmed: 'Unconfirmed',
      abandoned: 'Abandoned',
      waiting_input: 'Waiting for input', stopped: 'Stopped', needs_reconciliation: 'Needs reconciliation',
      'status.ok': 'OK', 'status.warn': 'Needs review', 'status.error': 'Needs attention', 'status.missing': 'Not configured', 'status.unchecked': 'Not checked',
    };
    const paths = {
      memory: ['M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Z', 'M8 7v10m8-10v10M8 9h4a3 3 0 0 1 0 6H8m8-6h-1'],
      spark: ['M10 3q0 8-8 9 8 1 8 9 1-8 9-9-8-1-9-9ZM19 2v6m-3-3h6'],
      gear: ['M10 2h4l1 3 2 1 3-1 2 4-2 2v2l2 2-2 4-3-1-2 1-1 3h-4l-1-3-2-1-3 1-2-4 2-2v-2L2 9l2-4 3 1 2-1Z', 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
      bot: ['M9 4h6M12 4V2', 'M6 7h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z', 'M8 12v2m8-2v2m-7 3h6M1 12v4m22-4v4'],
      chat: ['M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-2 2V11.5A8.5 8.5 0 0 1 10.5 3H13a8 8 0 0 1 8 8.5Z', 'M7 10h10M7 14h6'],
      grid: ['M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z'],
      note: ['M5 3h10l4 4v14H5ZM14 3v5h5M9 12h6m-6 4h6'],
      tasks: ['M10 6h11M10 12h11M10 18h11', 'm2 5 2 2 3-4m-5 8 2 2 3-4m-5 8 2 2 3-4'],
      plug: ['M8 2v5m8-5v5M6 7h12v4a6 6 0 0 1-12 0ZM12 17v5'],
      pulse: ['M2 12h4l3-8 6 16 3-8h4'],
      calendarClock: ['M8 2v4m8-4v4M3 9h13M5 4h14a2 2 0 0 1 2 2v6', 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z', 'M17 14.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM17 16v2l1.5 1.5'],
      plus: ['M12 5v14M5 12h14'],
      sunrise: ['M12 2v4M4.93 6.93l1.42 1.42M2 16h2m16 0h2M17.66 8.35l1.41-1.42M8 16a4 4 0 0 1 8 0M2 20h22'],
      sunset: ['M12 6V2M4.93 10.93l1.42 1.42M2 16h2m16 0h2M17.66 12.35l1.41-1.42M8 16a4 4 0 0 1 8 0M2 20h22'],
      calendarRange: ['M3 4h18v17H3ZM8 2v4m8-4v4M3 9h18M7 13h4m2 0h4M7 17h2m6 0h2'],
      play: ['m8 5 11 7-11 7Z'],
      pause: ['M9 5v14M15 5v14'],
      history: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5M12 7v5l3 2'],
      search: ['M21 21l-4.35-4.35M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'],
      filter: ['M4 5h16M7 12h10m-7 7h4'],
      refresh: ['M20 7a8 8 0 0 0-14-2L3 8m0-5v5h5M4 17a8 8 0 0 0 14 2l3-3m0 5v-5h-5'],
      check: ['m5 12 4 4L19 6'],
      clock: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2'],
      info: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v6m0-10v.1'],
      alert: ['m12 3 10 18H2ZM12 9v5m0 3v.1'],
      shield: ['m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6Z', 'm8 11 3 3 5-5'],
      code: ['m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18'],
      blocks: ['M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z'],
      close: ['m6 6 12 12M6 18 18 6'],
      arrow: ['M4 12h16m-6-6 6 6-6 6'],
      chevron: ['m9 5 7 7-7 7'],
      folder: ['M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'],
      external: ['M14 3h7v7m0-7-11 11M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'],
    };
    const icon = (name, props = {}) => h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false, ...props }, (paths[name] || paths.note).map((d, i) => h('path', { d, key: i })));
    const tile = (name, tone = 'neutral') => h('span', { className: 'pa24-icon-tile pa24-tone-' + tone }, icon(name));
    const badge = (label, tone = 'neutral', name) => h('span', { className: 'pa24-badge pa24-tone-' + tone }, name && icon(name, { width: 13, height: 13 }), label);
    const statusStyle = {
      accepted: ['neutral', 'clock'], queued: ['neutral', 'clock'], running: ['blue', 'pulse'], completed: ['blue', 'check'],
      waiting_input: ['amber', 'clock'], failed: ['danger', 'alert'], stopped: ['neutral', 'close'], needs_reconciliation: ['amber', 'info'],
      sent: ['blue', 'check'], pending: ['amber', 'clock'], sending: ['blue', 'pulse'], unknown: ['amber', 'info'], limited: ['amber', 'info'], expired: ['neutral', 'close'], redirected: ['neutral', 'info'],
    };
    // P53: 状态徽章统一语法——四档通用词（正常/待核验/需要处理/待配置/尚未检查）各配
    // 固定 tone 与图标；诊断徽章可用 label 覆盖具体原因词（未授权/已过期/企业不可用），
    // 但 tone/图标必须取自同一档，保证 SPEC §13「状态全局一致」。
    const STATUS = { ok: ['status.ok', 'blue', 'check'], warn: ['status.warn', 'amber', 'clock'], error: ['status.error', 'danger', 'alert'], missing: ['status.missing', 'amber', 'info'], unchecked: ['status.unchecked', 'neutral', 'clock'] };
    const style = `
      .pa24{--pa-ink:var(--dsw-alias-label-primary,#1f2937);--pa-muted:#667085;--pa-line:#e4e7ec;--pa-canvas:#f7f8fa;--pa-surface:var(--dsw-alias-bg-base,#fff);--pa-soft:#f2f4f7;--pa-brand:#2b5da8;--pa-brand-hover:#244f8e;--pa-blue:#2b5da8;--pa-blue-bg:#edf2fa;--pa-green:#1f7a4d;--pa-green-bg:#e9f5ef;--pa-violet:#6941c6;--pa-violet-bg:#f0ebfa;--pa-amber:#8a5b18;--pa-amber-bg:#fff7e8;--pa-danger:#b42318;--pa-danger-bg:#fff1f0;--pa-shadow:none;height:100%;overflow:auto;container-type:inline-size;padding:32px;color:var(--pa-ink);background:var(--pa-canvas);font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;scrollbar-gutter:stable}
      body[data-ds-dark-theme] .pa24{--pa-ink:var(--dsw-alias-label-primary,rgb(249 250 251));--pa-muted:color-mix(in srgb,var(--dsw-alias-label-caption,rgb(129 133 140)) 75%,#fff);--pa-line:color-mix(in srgb,var(--dsw-alias-border-l2,rgba(255 255 255/12%)) 55%,#fff);--pa-canvas:var(--dsw-alias-bg-base,var(--dsw-static-neutral-bluish-950,rgb(21 21 23)));--pa-surface:color-mix(in srgb,var(--dsw-alias-bg-layer-2,var(--dsw-static-neutral-bluish-850,rgb(44 44 46))) 90%,#fff);--pa-soft:color-mix(in srgb,var(--dsw-alias-bg-layer-3,var(--dsw-static-neutral-bluish-800,rgb(53 54 56))) 87%,#fff);--pa-brand:#3764ab;--pa-brand-hover:#4174c2;--pa-blue:#a0bdf0;--pa-blue-bg:#25364f;--pa-green:#7cc7a2;--pa-green-bg:#1f3226;--pa-violet:#b9a5ef;--pa-violet-bg:#2b2447;--pa-amber:#dfbc83;--pa-amber-bg:#3b3225;--pa-danger:#f0aaa5;--pa-danger-bg:#412b2c;--pa-shadow:none}
      .pa24 *{box-sizing:border-box}.pa24 svg{flex-shrink:0;vertical-align:middle}.pa24 h1,.pa24 h2,.pa24 h3,.pa24 p{margin:0}.pa24 h1{font-size:21px;line-height:1.35;letter-spacing:-.4px;font-weight:700}.pa24 h2{font-size:17px;line-height:1.5;font-weight:650}.pa24 h3{font-size:15px;line-height:1.55;font-weight:650}.pa24 p+p{margin-top:6px}.pa24-wrap{max-width:1100px;margin:auto;min-width:0}
      .pa24-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pa24-between{justify-content:space-between}.pa24-muted{color:var(--pa-muted)}.pa24-meta{font-size:12px;color:var(--pa-muted);overflow-wrap:anywhere}.pa24-ellip{display:inline-block;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}.pa24-note{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.85}
      .pa24 button,.pa24 .pa24-link-button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:8px 14px;border:1px solid var(--pa-line);border-radius:10px;color:var(--pa-ink);background:var(--pa-surface);font:inherit;font-size:13px;font-weight:550;cursor:pointer;transition:background .15s,border-color .15s;text-decoration:none}
      .pa24 button:hover:not(:disabled){background:var(--pa-soft);border-color:var(--pa-muted)}.pa24 button:disabled{opacity:.45;cursor:not-allowed}.pa24 button.pa24-primary{background:var(--pa-blue);color:#fff;border-color:var(--pa-blue)}.pa24 button.pa24-primary:hover:not(:disabled){background:color-mix(in srgb,var(--pa-blue) 90%,#000);border-color:var(--pa-blue)}body[data-ds-dark-theme] .pa24 button.pa24-primary{color:#172c27}
      .pa24 button.pa24-quiet{background:transparent;border-color:transparent;color:var(--pa-muted)}.pa24 button.pa24-quiet:hover:not(:disabled){background:var(--pa-soft);color:var(--pa-ink);border-color:var(--pa-line)}
      .pa24 :is(button,input,textarea,select,summary,a,[tabindex]):focus-visible{outline:3px solid var(--pa-blue);outline-offset:3px}.pa24 input,.pa24 select{min-height:42px;width:100%;font:inherit;padding:10px 12px;border:1px solid var(--pa-line);border-radius:10px;background:var(--pa-surface);color:var(--pa-ink)}
      .pa24-icon-tile{width:40px;height:40px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;background:var(--tone-bg);color:var(--tone)}.pa24-tone-blue{--tone:var(--pa-blue);--tone-bg:var(--pa-blue-bg)}.pa24-tone-green{--tone:var(--pa-green);--tone-bg:var(--pa-green-bg)}.pa24-tone-violet{--tone:var(--pa-violet);--tone-bg:var(--pa-violet-bg)}.pa24-tone-amber{--tone:var(--pa-amber);--tone-bg:var(--pa-amber-bg)}.pa24-tone-danger{--tone:var(--pa-danger);--tone-bg:var(--pa-danger-bg)}.pa24-tone-neutral{--tone:var(--pa-muted);--tone-bg:var(--pa-soft)}.pa24-badge{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:6px;background:var(--tone-bg);color:var(--tone);font-size:11px;font-weight:600;line-height:1.7;white-space:nowrap}
      .pa24-header{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-bottom:16px}.pa24-identity{display:flex;align-items:center;gap:12px}.pa24-brand{width:44px;height:44px;border-radius:11px;background:var(--pa-brand);color:#fff;display:inline-flex;align-items:center;justify-content:center}.pa24-brand svg{width:24px;height:24px}.pa24-title-row{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}.pa24-tagline{color:var(--pa-muted);font-size:13px}

      .pa24-fs-setup{overflow-wrap:anywhere}.pa24-fs-setup .pa24-row{flex-wrap:wrap}.pa24-fs-setup .pa24-row>*{min-width:0;max-width:100%}.pa24-fs-setup input{width:min(210px,100%);padding:8px 10px;background:var(--pa-surface);color:var(--pa-ink);border:1px solid var(--pa-line);border-radius:8px}.pa24-fs-setup label{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
      .pa24-fs-identity,.pa24-fs-browser,.pa24-fs-preview{margin:14px 0;padding:14px;border-radius:12px;background:var(--pa-soft)}.pa24-fs-preview,.pa24-fs-browser,.pa24-fs-options{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}.pa24-fs-items{max-height:290px;overflow:auto}.pa24-fs-name{flex:1 1 220px}.pa24-fs-item{padding:10px 2px;border-bottom:1px solid var(--pa-line)}.pa24-fs-feedback{margin:12px 0}.pa24-fs-feedback:empty{display:none}.pa24-fs-preview .pa24-example{display:block;border:1px solid var(--pa-line)}
      .pa24-notice{display:flex;gap:10px;align-items:flex-start;padding:12px 15px;border:1px solid color-mix(in srgb,var(--tone) 16%,transparent);border-radius:12px;color:var(--tone);background:var(--tone-bg);font-size:12px;margin-bottom:20px}.pa24-notice>svg{margin-top:1px}.pa24-notice>div{flex:1;min-width:0}
      .pa24-error{padding:16px;border:1px solid var(--pa-danger);border-radius:12px;background:var(--pa-danger-bg);margin:14px 0;color:var(--pa-danger);overflow-wrap:anywhere}
      .pa24-tabs{display:flex;gap:6px;border-bottom:1px solid var(--pa-line);margin:0 0 18px;overflow-x:auto;scrollbar-width:thin;padding:3px 0 10px}.pa24-tabs button{flex-shrink:0;min-height:40px;padding:8px 12px;background:transparent;border:1px solid transparent;border-radius:9px;color:var(--pa-muted);font-weight:500}.pa24-tabs button[aria-selected=true]{background:var(--tone-bg);color:var(--tone);font-weight:650}
      .pa24-section-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:12px}.pa24-section-title{display:flex;align-items:center;gap:10px}.pa24-section-desc{margin-top:5px!important;color:var(--pa-muted);font-size:13px}
      :is(.pa24-skills,.pa24-manager){min-width:0;overflow-wrap:anywhere}:is(.pa24-skills,.pa24-manager) .pa24-section-head{flex-wrap:wrap}:is(.pa24-skills,.pa24-manager) .pa24-section-head>div{flex:1 1 240px;min-width:0}:is(.pa24-skills,.pa24-manager) .pa24-section-head>button{flex-shrink:0;white-space:nowrap}:is(.pa24-skills,.pa24-manager) .pa24-row>label{min-width:0;max-width:100%}:is(.pa24-skills,.pa24-manager) .pa24-note>button{max-width:100%;white-space:normal}
      .pa24-card{min-width:0;background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:16px;padding:16px 18px;margin-bottom:16px;box-shadow:var(--pa-shadow)}.pa24-card>h2{margin-bottom:10px}.pa24-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}.pa24-grid>.pa24-card{margin:0}
      .pa24-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:16px}.pa24-stat{display:flex;align-items:center;gap:12px;padding:14px;border:1px solid var(--pa-line);border-radius:14px;background:var(--pa-surface)}.pa24-stat strong{font-size:22px;line-height:1.2;font-weight:650;font-variant-numeric:tabular-nums}.pa24-stat-label{font-size:12px;color:var(--pa-muted);margin-bottom:4px}.pa24-stat small{font-size:11px;color:var(--pa-muted);margin-left:8px}
      .pa24-empty{display:flex;flex-direction:column;align-items:center;text-align:center;padding:35px 18px}.pa24-empty>.pa24-icon-tile{width:64px;height:64px;border-radius:22px;margin-bottom:18px}.pa24-empty>.pa24-icon-tile svg{width:29px;height:29px}.pa24-empty h3{font-size:17px;margin:3px 0 8px}.pa24-empty p{max-width:440px;color:var(--pa-muted);font-size:13px}.pa24-empty .pa24-row{margin-top:18px;justify-content:center}
      .pa24-example{display:flex;align-items:center;gap:9px;padding:12px 16px;background:var(--pa-soft);border-radius:10px;font-size:12px;color:var(--pa-muted)}
      .pa24-dl{margin:0}.pa24-field{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;padding:7px 0;border-bottom:1px solid var(--pa-line)}.pa24-field:last-child{border-bottom:0}.pa24-field dt{font-size:12px;color:var(--pa-muted);overflow-wrap:anywhere}.pa24-field dd{margin:0;font-size:13px;overflow-wrap:anywhere}
      .pa24-helper{border-radius:10px;padding:12px 14px;background:var(--pa-soft);color:var(--pa-muted);font-size:12px;margin-top:16px}.pa24-helper .pa24-source-line{display:block;margin-bottom:6px}
      .pa24-searchbar{display:flex;gap:8px;align-items:center;padding:14px;background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:12px;margin-bottom:14px}.pa24-search{position:relative;flex:1;min-width:120px}.pa24-search>svg{position:absolute;left:12px;top:12px;color:var(--pa-muted);width:18px;height:18px}.pa24-search input{padding-left:38px;background:var(--pa-soft);font-size:13px}
      .pa24-memory-manager .pa24-searchbar{flex-wrap:wrap}.pa24-memory-manager .pa24-search{flex-basis:200px}.pa24-memory-manager .pa24-searchbar button{flex-shrink:0;white-space:nowrap}.pa24-memory-manager .pa24-search input{padding-left:38px}
      .pa24-result-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 2px 15px;font-size:12px;color:var(--pa-muted)}.pa24-memory-manager{min-width:0}.pa24-memory-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin:12px 0}.pa24-memory-filter{display:flex;flex-direction:column;gap:6px;min-width:0;font-size:12px}.pa24-memory-manager select,.pa24-memory-manager input,.pa24-memory-manager textarea{color:var(--pa-ink);background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:6px;padding:8px;min-width:0;max-width:100%;box-sizing:border-box}.pa24-memory-manager textarea{width:100%;resize:vertical}.pa24-memory-revisions{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;min-width:0}.pa24-memory-manager pre{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}.pa24-memory-manager .pa24-memory-heading{flex-wrap:wrap}.pa24-memory-list{display:grid;gap:14px}.pa24-memory-card{background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:14px;overflow:hidden}.pa24-memory-body{padding:20px 22px}.pa24-memory-heading{display:flex;align-items:flex-start;gap:10px;justify-content:space-between}.pa24-memory-heading h3{overflow-wrap:anywhere}.pa24-memory-card .pa24-note{margin:15px 0;font-size:14px}.pa24-memory-source{display:flex;gap:6px;align-items:flex-start;font-size:11px;color:var(--pa-muted);overflow-wrap:anywhere}.pa24-memory-footer{padding:10px 22px;background:var(--pa-soft);border-top:1px solid var(--pa-line)}.pa24-memory-footer details{border:0;margin:0;padding:0}.pa24-memory-footer summary{min-height:26px;padding:0;font-size:11px}.pa24-page-nav{display:flex;align-items:center;justify-content:center;gap:18px;margin-top:22px;font-size:12px;color:var(--pa-muted)}.pa24-page-nav button:first-child svg{transform:rotate(180deg)}
      .pa24-occurrences{margin:14px 0;padding:12px 14px;border:1px solid var(--pa-line);border-radius:12px}
      .pa24-occurrences[open]>summary{margin-bottom:12px}.pa24-occurrence{overflow-wrap:anywhere;min-width:0}
      .pa24-occurrence details,.pa24-read-sources{margin:10px 0}
      .pa24-job{padding:18px 0;border-top:1px solid var(--pa-line)}.pa24-job:first-of-type{border-top:0;padding-top:0}.pa24-job .pa24-note{margin:10px 0}.pa24-job .pa24-meta{margin:6px 0}
      .pa24-ready{display:grid;gap:10px}.pa24-ready-item{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border:1px solid var(--pa-line);border-radius:12px}.pa24-ready-item>svg{margin-top:2px;color:var(--tone)}.pa24-ready-item>div{flex:1;min-width:0}
      .pa24-resource{padding:15px 0;border-bottom:1px solid var(--pa-line)}.pa24-resource:last-child{border:0;padding-bottom:0}.pa24-resource:first-child{padding-top:0}.pa24-resource p{margin-top:5px;font-size:12px;color:var(--pa-muted);overflow-wrap:anywhere}
      .pa24 details{border-top:1px solid var(--pa-line);margin-top:16px;padding-top:10px}.pa24 summary{cursor:pointer;color:var(--pa-muted);font-size:12px;min-height:32px;padding:5px 0}.pa24 pre{padding:14px;border:1px solid var(--pa-line);border-radius:10px;background:var(--pa-soft);white-space:pre-wrap;overflow-wrap:anywhere;max-height:400px;overflow:auto;font:11px/1.75 ui-monospace,SFMono-Regular,Consolas,monospace;margin:10px 0 0}
      .pa24-starting .pa24-wrap{max-width:940px}
      .pa24-starting :is(.pa24-footer,.pa24-tabs,.pa24-tagline){display:none}
      .pa24-install{border-radius:16px;border:1px solid var(--pa-line);background:var(--pa-surface);padding:12px 18px;margin:14px 0;overflow-wrap:anywhere}
      .pa24-install small,.pa24-install-row>span{color:var(--pa-muted);font-size:13px}
      .pa24-install-row{display:grid;grid-template-columns:minmax(90px,18%) minmax(0,1fr) auto;gap:12px;align-items:center;padding:11px 0;border-top:1px solid var(--pa-line)}
      .pa24-install-row small{display:block;margin-top:4px}.pa24-install p{margin:12px 0}.pa24-install [aria-expanded=true] svg:last-child{transform:rotate(90deg)}
      .pa24-quick{max-width:860px;margin:clamp(28px,6vh,84px) auto 16px}
      .pa24-hub{display:grid;grid-template-columns:minmax(218px,27%) minmax(0,1fr);align-items:start;gap:20px;margin:18px 0}
      .pa24-hub-menu{display:grid;gap:8px}.pa24 .pa24-hub-menu button{justify-content:flex-start;padding:14px 16px;gap:14px;text-align:left;border-radius:16px}
      .pa24 .pa24-hub-menu button[aria-pressed=true]{background:var(--pa-blue-bg);border-color:var(--pa-blue)}
      .pa24-hub-menu small{display:block;color:var(--pa-muted);font-weight:400;line-height:1.5}
      .pa24-hub-body{border:1px solid var(--pa-line);border-radius:20px;padding:22px 24px;background:var(--pa-surface);min-width:0;overflow-wrap:anywhere}
      .pa24-hub-body>p{margin:8px 0 16px;line-height:1.65}.pa24-hub-step{display:flex;align-items:center;flex-wrap:wrap;gap:12px;padding:13px 0;border-top:1px solid var(--pa-line)}
      .pa24-hub-step>div:first-child{flex:1 1 150px}.pa24-hub-step b{font-size:14px}.pa24-hub-step small{display:block;font-size:12px;color:var(--pa-muted);margin-top:5px;line-height:1.5}
      .pa24-hub-info{background:var(--pa-soft);border-radius:12px;padding:14px 16px;margin-top:14px;font-size:13px;line-height:1.6}.pa24-hub-info p{margin-bottom:10px}
      @container(max-width:730px){.pa24-hub{grid-template-columns:minmax(0,1fr)}.pa24-hub-menu{grid-template-columns:repeat(2,minmax(0,1fr))}.pa24 .pa24-hub-menu button{padding:10px}.pa24-hub-body{padding:16px}}
      .pa24-quick-intro{position:relative;isolation:isolate;overflow:hidden;padding:32px 34px 34px;border-radius:24px;background:linear-gradient(110deg,var(--pa-blue-bg),color-mix(in srgb,var(--pa-blue-bg) 50%,var(--pa-surface)))}
      .pa24-quick-intro svg{position:absolute;right:0;bottom:0;width:36%;height:auto;z-index:-1;color:var(--pa-blue)}
      .pa24-quick-intro>div{max-width:69%}
      .pa24-quick-intro small{display:flex;align-items:center;gap:10px;color:var(--pa-blue);font-size:13px;font-weight:650}
      .pa24-quick-intro small::before{content:"";width:23px;height:3px;border-radius:3px;background:currentColor}
      .pa24-quick-intro h2{font-size:clamp(23px,3.3cqw,30px);letter-spacing:-.5px;line-height:1.32;margin:12px 0 8px;text-wrap:balance}
      .pa24-quick-intro h2:focus{outline:none}.pa24-quick-intro p{color:var(--pa-ink);font-size:14px}
      .pa24-goals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:20px 0}
      .pa24 .pa24-goal{position:relative;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:6px;text-align:left;min-width:0;padding:21px;border-radius:18px}
      .pa24-goal b{font-size:17px;font-weight:650;line-height:1.4;margin-top:9px}.pa24-goal small{font-size:13px;color:var(--pa-muted);font-weight:400}
      .pa24-goal>svg{position:absolute;right:18px;top:30px;color:var(--pa-muted)}
      .pa24 button.pa24-goal:hover:not(:disabled){border-color:var(--tone);background:color-mix(in srgb,var(--tone-bg) 42%,var(--pa-surface))}
      .pa24-goal:hover>svg{color:var(--tone)}
      .pa24 .pa24-preferences{width:min(790px,92vw);height:min(680px,88vh);padding:0;margin:auto;overflow:hidden;color:var(--pa-ink);background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:20px;box-shadow:0 20px 68px rgb(0 0 0 / 20%)}
      .pa24-preferences[open]{display:flex;flex-direction:column}.pa24-preferences::backdrop{background:rgb(15 35 33 / 34%);backdrop-filter:blur(4px)}
      .pa24 .pa24-preferences.pa24-pref-unbound{width:min(510px,92vw);height:auto;padding:24px;gap:14px;overflow:auto}.pa24-pref-unbound button{align-self:flex-end}
      .pa24-pref-nav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;padding:4px;margin:16px 22px 0;border-radius:12px;background:var(--pa-soft)}
      .pa24 .pa24-pref-nav button{background:transparent;border-color:transparent;white-space:normal;padding:6px;font-size:13px;color:var(--pa-muted)}.pa24 .pa24-pref-nav button[aria-pressed=true]{color:var(--pa-blue);background:var(--pa-surface);box-shadow:0 2px 5px rgb(0 0 0 / 8%)}
      .pa24-preferences .pa24-drawer-body{padding:14px 24px 20px;overflow-wrap:anywhere}.pa24-pref-pair,.pa24-pref-basic{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .pa24 .pa24-pref-basic{column-gap:24px}.pa24 .pa24-pref-basic .pa24-form-row{grid-template-columns:minmax(0,1fr);gap:6px;align-content:start;margin:0;padding:6px 0;border:none}
      .pa24 .pa24-preferences input[type=checkbox]{width:18px;min-height:18px;accent-color:var(--pa-blue)}
      .pa24-pref-footer{border-top:1px solid var(--pa-line);padding:14px 22px;overflow:auto;max-height:32vh}.pa24-pref-footer>p,.pa24-pref-footer>button{margin:0 0 8px}
      .pa24-quick-box{border-radius:18px;padding:22px 26px;background:var(--pa-surface);border:1px solid var(--pa-line);margin:18px 0;overflow-wrap:anywhere}
      .pa24-quick-box p{margin-top:8px}.pa24-quick-box details{margin-top:12px;color:var(--pa-muted);font-size:13px}
      .pa24-quick-draft{font-size:16px;line-height:1.7}.pa24-quick-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
      .pa24-quick-actions .pa24-primary{padding:11px 22px;font-size:14px}
      @container(max-width:700px){.pa24-quick{margin-top:18px}.pa24-quick-intro{padding:22px}.pa24-quick-intro>div{max-width:85%}.pa24-quick-intro svg{width:22%}.pa24-goals{grid-template-columns:1fr;gap:10px}.pa24 .pa24-goal{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:14px;row-gap:2px;padding:14px 48px 14px 16px}.pa24-goal>.pa24-icon-tile{grid-row:span 2}.pa24-goal b{margin:0;font-size:15px}.pa24-goal small{grid-column:2}.pa24-quick-box{padding:18px}}

      .pa24-footer{display:flex;gap:8px;align-items:baseline;margin:26px 0 5px;padding-top:16px;border-top:1px solid var(--pa-line);font-size:11px;color:var(--pa-muted)}
      .pa24-cardgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(272px,1fr));gap:14px;align-items:stretch}
      .pa24-cap{position:relative;display:flex;flex-direction:column;gap:10px;min-width:0;background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:16px;padding:15px 16px 13px;box-shadow:var(--pa-shadow);transition:border-color .15s}
      .pa24-cap:hover{border-color:color-mix(in srgb,var(--tone) 45%,var(--pa-line))}
      .pa24-cap .pa24-icon-tile{width:34px;height:34px;border-radius:10px}.pa24-cap .pa24-icon-tile svg{width:17px;height:17px}
      .pa24-cap-head{display:flex;align-items:flex-start;gap:10px}
      .pa24-cap-title{flex:1;min-width:0}.pa24-cap-title b{display:block;font-size:14px;font-weight:650;color:var(--pa-ink)}.pa24-cap-title small{display:-webkit-box;font-size:11px;color:var(--pa-muted);margin-top:2px;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2}
      .pa24-cap-att{border-color:color-mix(in srgb,var(--tone) 55%,var(--pa-line))}.pa24-cap-att .pa24-icon-tile{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tone) 35%,transparent)}
      .pa24-cap-att .pa24-cap-foot button{border-color:color-mix(in srgb,var(--tone) 45%,var(--pa-line));color:var(--tone);font-weight:650}
      .pa24-manage-done{background:var(--pa-blue-bg);color:var(--pa-blue);border-color:var(--pa-blue)}
      .pa24-cap-body{flex:1;font-size:12.5px;line-height:1.7}
      .pa24-cap-kpi{display:flex;gap:18px;flex-wrap:wrap}.pa24-cap-kpi strong{display:block;font-size:19px;line-height:1.25;font-weight:650;color:var(--tone);font-variant-numeric:tabular-nums}.pa24-cap-kpi small{display:block;font-size:11px;color:var(--pa-muted)}
      .pa24-cap-line{display:flex;justify-content:space-between;gap:8px}.pa24-cap-line b{font-weight:600;color:var(--pa-ink)}
      .pa24-cap-foot{display:flex;gap:8px;justify-content:flex-end;border-top:1px solid var(--pa-line);padding-top:10px}
      .pa24-cap-foot .pa24 button,.pa24-cap-foot button{min-height:30px;padding:4px 10px;font-size:12px;border-radius:8px}
      .pa24-cap-hidden{opacity:.55}
      .pa24-cap-hide{align-self:flex-end;padding:4px 10px!important;font-size:11px!important;display:none}
      .pa24-manage .pa24-cap-hide{display:inline-flex}.pa24-manage .pa24-cap{outline:1.5px dashed var(--pa-line);outline-offset:-6px}
      .pa24-filter-active{background:var(--pa-blue-bg);color:var(--pa-blue);border-color:var(--pa-blue)}
      .pa24-next{display:flex;align-items:flex-start;gap:7px;font-size:11.5px;line-height:1.6;padding:8px 10px;border-radius:9px;background:var(--tone-bg);color:var(--tone)}
      .pa24-chip{display:none;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:99px;font-size:10px;font-weight:700;background:var(--pa-amber-bg);color:var(--pa-amber)}
      .pa24-chip.show{display:inline-flex}.pa24-chip.error{background:var(--pa-danger-bg);color:var(--pa-danger)}
      .pa24-detail-bar{display:flex;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap}
      :is(.pa24-skills,.pa24-manager) label.pa24-field{display:flex;flex-direction:column;gap:6px;margin:12px 0;min-width:0;max-width:100%;font-size:13px}:is(.pa24-skills,.pa24-manager) label.pa24-field:has(input[type=checkbox]){flex-direction:row;align-items:flex-start}:is(.pa24-skills,.pa24-manager) label.pa24-field input:not([type=checkbox]),:is(.pa24-skills,.pa24-manager) label.pa24-field textarea,:is(.pa24-skills,.pa24-manager) label.pa24-field select{width:100%;min-width:0;max-width:100%;padding:8px;border:1px solid var(--pa-line);border-radius:8px;background:var(--pa-soft);color:var(--pa-ink);font:inherit}:is(.pa24-skills,.pa24-manager) label.pa24-field textarea{resize:vertical}:is(.pa24-skills,.pa24-manager) label.pa24-field input[type=checkbox]{flex:0 0 18px;width:18px;height:18px;min-height:18px;margin:2px 0;padding:0}:is(.pa24-skills,.pa24-manager) fieldset{min-width:0;border:1px solid var(--pa-line);border-radius:10px;padding:12px}:is(.pa24-skills,.pa24-manager) legend{font-size:12px;overflow-wrap:anywhere}
      .pa24-skill-layout{display:grid;grid-template-columns:minmax(350px,380px) minmax(0,1fr);gap:16px;align-items:start}.pa24-skill-layout>.pa24-card{margin:0}.pa24-skill-catalog{min-width:0;padding:12px}.pa24-skill-detail{min-width:0;padding:18px}.pa24-skill-filters{display:grid;grid-template-columns:minmax(0,1fr) 124px;gap:8px;margin:12px 0}.pa24-skill-filters label{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:11px;color:var(--pa-muted)}.pa24-skill-filters input,.pa24-skill-filters select{min-height:36px;padding:6px 8px;font-size:12px}.pa24-skill-list{display:grid;grid-template-columns:minmax(0,1fr);gap:3px;max-height:calc(100vh - 280px);overflow:auto;padding:2px;margin-top:8px}.pa24 button.pa24-skill-row{display:block;width:100%;min-height:58px;padding:7px 9px;text-align:left;border-color:transparent;background:transparent;border-radius:9px}.pa24-skill-row[aria-pressed=true]{background:var(--pa-blue-bg);border-color:color-mix(in srgb,var(--pa-blue) 35%,var(--pa-line));box-shadow:inset 3px 0 0 var(--pa-blue)}.pa24-skill-row-head{display:flex;align-items:center;justify-content:space-between;gap:7px;min-width:0;max-width:100%;flex-wrap:wrap}.pa24-skill-row-title{display:flex;align-items:baseline;gap:6px;min-width:0;max-width:100%;flex:1 1 130px}.pa24-skill-row-title strong{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}.pa24-skill-row-id{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pa-muted);font:10px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace}.pa24-skill-row-tags{display:flex;gap:4px;flex-shrink:0}.pa24-skill-tag{display:inline-block;padding:1px 5px;border-radius:5px;background:var(--pa-soft);color:var(--pa-muted);font-size:10px;line-height:1.6;white-space:nowrap}.pa24-skill-row-desc{display:block;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pa-muted);font-size:11px}.pa24-skill-row-error{display:block;margin-top:3px;color:var(--pa-danger);font-size:11px;overflow-wrap:anywhere}.pa24-skill-pagination{justify-content:center;margin-top:10px}.pa24-skill-actions{margin:14px 0}.pa24-skill-tabs{margin-top:14px}.pa24-skill-detail .pa24-empty{padding:28px 12px}.pa24-package-browser{min-width:0}.pa24-package-summary{margin:10px 0 0;color:var(--pa-muted);font-size:12px}.pa24-package-layout{display:grid;grid-template-columns:minmax(160px,220px) minmax(0,1fr);margin-top:12px;overflow:hidden;border:1px solid var(--pa-line);border-radius:10px}.pa24-package-tree{min-width:0;max-height:460px;overflow:auto;padding:6px;border-right:1px solid var(--pa-line);background:var(--pa-soft)}.pa24-package-tree ul{margin:0;padding:0;list-style:none}.pa24-package-tree li{margin:1px 0}.pa24-package-tree li ul{margin-left:10px;padding-left:5px;border-left:1px solid var(--pa-line)}.pa24-package-tree button{justify-content:flex-start;width:100%;min-height:30px;padding:4px 6px;border-color:transparent;border-radius:6px;background:transparent;font-size:11px;white-space:nowrap}.pa24-package-tree button[aria-current=true]{background:var(--pa-blue-bg);color:var(--pa-blue)}.pa24-package-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pa24-package-chevron{transition:transform .14s}.pa24-package-folder[aria-expanded=true] .pa24-package-chevron{transform:rotate(90deg)}.pa24-package-preview{min-width:0;padding:12px}.pa24-package-file-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.pa24-package-file-head>div{min-width:0}.pa24-package-file-head>button{flex-shrink:0;min-height:30px;padding:4px 7px}.pa24-package-path{font:600 11px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}.pa24-package-preview pre{max-height:360px;white-space:pre;overflow:auto}.pa24-package-browser>.pa24-meta{margin-top:10px}
      .pa24-material-source,.pa24-candidate{display:grid;gap:12px;grid-template-columns:minmax(0,1fr);align-content:start}
      .pa24-material-source{margin:0!important}.pa24-material-source>button,.pa24-candidate>button{justify-self:start;max-width:100%}
      .pa24-materials .pa24-row>*{min-width:0;overflow-wrap:anywhere}.pa24-materials .pa24-row input[type=radio]{flex-shrink:0}
      .pa24-material-gaps{margin:0;padding-left:18px;color:var(--pa-amber);font-size:13px}
      .pa24-materials .pa24-drawer-section>.pa24-card{display:grid;gap:16px}.pa24-materials .pa24-material-compare:has(>div:only-child){display:block}
      .pa24-materials{min-width:0;overflow-wrap:anywhere}.pa24-material-field{display:flex;flex-direction:column;gap:6px;margin:12px 0;min-width:0;font-size:13px}.pa24-material-field:has(input[type=checkbox]){flex-direction:row;align-items:center}.pa24-material-field input:not([type=checkbox]),.pa24-material-field textarea,.pa24-material-field select{width:100%;min-width:0;max-width:100%;box-sizing:border-box;background:var(--pa-soft);color:var(--pa-ink);border:1px solid var(--pa-line);border-radius:8px;padding:8px;font:inherit}.pa24-material-field input[type=checkbox]{flex:0 0 18px;width:18px;height:18px;min-height:18px}.pa24-material-text{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:13px;max-width:100%}.pa24-original{max-width:100%;height:auto;display:block;margin:12px auto}.pa24-material-compare{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:16px;margin-top:16px}.pa24-material-main{min-width:0}.pa24-materials fieldset{min-width:0;padding:12px;border:1px solid var(--pa-line);border-radius:8px;margin:12px 0}.pa24-materials button{white-space:normal}.pa24-materials>.pa24-section-head{flex-wrap:wrap}.pa24-materials>.pa24-section-head>button{flex-shrink:0;white-space:nowrap}.pa24-materials .pa24-note{white-space:pre-wrap}.pa24-materials .pa24-row{flex-wrap:wrap}@container(max-width:760px){.pa24-material-compare{display:block}.pa24-original-side{display:none}}
      .pa24-form-row{display:grid;grid-template-columns:150px minmax(0,1fr);gap:12px;align-items:center;padding:8px 0;border-bottom:1px solid var(--pa-line)}.pa24-form-row:last-child{border-bottom:0}.pa24-form-row>label{font-size:12px;color:var(--pa-muted)}.pa24-form-row input[type=text],.pa24-form-row input[type=number],.pa24-form-row select{min-height:36px}
      .pa24-backups>.pa24-section-head{flex-wrap:wrap}.pa24-backups>.pa24-section-head>button{flex-shrink:0;white-space:nowrap}
      .pa24-health{min-width:0;overflow-wrap:anywhere}.pa24-health .pa24-example{display:block}.pa24-health .pa24-example .pa24-check{display:flex;margin:12px 0}.pa24-health .pa24-check input{flex:0 0 18px;width:18px;height:18px}.pa24-health select{max-width:100%}
      .pa24-weixin{min-width:0;overflow-wrap:anywhere}.pa24-weixin .pa24-example{display:block}.pa24-weixin .pa24-example>label{display:block;margin:12px 0}.pa24-weixin .pa24-example>label.pa24-row{display:flex}.pa24-weixin .pa24-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.pa24-weixin .pa24-example>button{margin:6px 8px 0 0}
      .pa24-check{display:inline-flex;align-items:center;gap:6px;margin:0 16px 0 0;font-size:13px;min-height:32px;cursor:pointer}.pa24-check input{width:15px;height:15px;min-height:0}
      .pa24-source-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px;margin:12px 0}.pa24-source-fields label{display:flex;flex-direction:column;gap:5px;min-width:0}.pa24-sources input,.pa24-sources select{max-width:100%;box-sizing:border-box}.pa24-sources .pa24-check input{width:18px;flex:0 0 18px}.pa24-source-save{position:sticky;bottom:72px;background:var(--pa-surface);border-top:1px solid var(--pa-line);padding:12px 0;margin-top:16px;z-index:2}.pa24-source-save p{margin:6px 0 0}.pa24-sources .pa24-job{overflow-wrap:anywhere}
      .pa24-calendar-detail{min-width:0;overflow-wrap:anywhere}.pa24-calendar-detail>.pa24-section-head{flex-wrap:wrap}.pa24-calendar-detail>.pa24-section-head>div{min-width:0}.pa24-calendar-detail .pa24-notice{margin:12px 0 16px}.pa24-calendar-detail .pa24-notice button{margin-top:10px}.pa24-calendar-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 16px}.pa24-calendar-metric{min-width:0;padding:13px 14px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-surface)}.pa24-calendar-metric>span,.pa24-calendar-metric>small{display:block;color:var(--pa-muted);font-size:11px}.pa24-calendar-metric>strong{display:block;margin:4px 0;font-size:22px;line-height:1.25;font-variant-numeric:tabular-nums}.pa24-calendar-next{display:flex;align-items:center;gap:16px;min-width:0;margin:0 0 16px;padding:16px 18px;border:1px solid var(--pa-line);border-left:3px solid var(--pa-blue);border-radius:14px;background:var(--pa-surface)}.pa24-calendar-next-time{display:flex;align-items:center;gap:8px;min-width:78px;color:var(--pa-blue);font-size:20px;font-weight:650;font-variant-numeric:tabular-nums}.pa24-calendar-next-body{flex:1;min-width:0}.pa24-calendar-next-body h3{margin:7px 0 4px;font-size:17px;overflow-wrap:anywhere}.pa24-calendar-next-empty{color:var(--pa-muted);border-left-color:var(--pa-line)}.pa24-calendar-next-empty h3{margin-bottom:4px}.pa24-calendar-layout{display:grid;grid-template-columns:minmax(0,1fr) 292px;gap:16px;align-items:start}.pa24-calendar-main{min-width:0}.pa24-calendar-timeline{padding:14px 16px}.pa24-calendar-toolbar{border-bottom:1px solid var(--pa-line);margin-bottom:2px}.pa24-calendar-toolbar .pa24-source-fields{grid-template-columns:repeat(2,minmax(0,1fr));margin:8px 0 12px}.pa24-date-navigation{display:grid;grid-template-columns:auto minmax(150px,1fr) auto auto;gap:8px;align-items:end}.pa24-date-navigation>button:first-child svg{transform:rotate(180deg)}.pa24-date-navigation label{display:flex;flex-direction:column;gap:5px;min-width:0;color:var(--pa-muted);font-size:12px}.pa24-agenda-row{display:grid;grid-template-columns:68px minmax(0,1fr);gap:14px;padding:15px 0;border-bottom:1px solid var(--pa-line)}.pa24-agenda-row:last-child{border-bottom:0}.pa24-agenda-time{padding-top:10px;text-align:right;font-size:13px;font-weight:650;font-variant-numeric:tabular-nums}.pa24-agenda-time small{display:block;margin-top:3px;color:var(--pa-muted);font-size:10px;font-weight:400}.pa24-event-card{min-width:0;padding:12px 14px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-soft)}.pa24-event-card>.pa24-row{align-items:flex-start}.pa24-event-card h3{min-width:0;overflow-wrap:anywhere}.pa24-event-card>.pa24-meta{margin-top:5px}.pa24-event-location{padding:10px 0 0;margin-top:10px;border-top:1px solid var(--pa-line)}.pa24-event-location>.pa24-row{gap:6px}.pa24-event-location .pa24-row:last-child{margin-top:7px}.pa24-event-location button,.pa24-event-location .pa24-link-button{min-height:32px;padding:5px 9px;font-size:12px}.pa24-calendar-page-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:14px}.pa24-calendar-page-footer button:first-child svg{transform:rotate(180deg)}.pa24-source-scope{margin:0;padding:15px 16px}.pa24-source-scope>div:first-child h3{display:flex;align-items:center;gap:7px}.pa24-source-scope>div:first-child svg{width:17px;height:17px}.pa24-source-evidence{padding:13px 0;border-top:1px solid var(--pa-line)}.pa24-source-evidence:first-of-type{margin-top:10px}.pa24-source-evidence:last-child{padding-bottom:0}.pa24-source-evidence .pa24-row{align-items:flex-start;gap:6px}.pa24-source-evidence strong{min-width:0;overflow-wrap:anywhere}.pa24-source-evidence p{margin-top:5px}.pa24-source-evidence button{min-height:32px;margin:5px 0 0 -8px;padding:4px 8px;font-size:12px}.pa24-source-reason{color:var(--pa-amber);font-size:12px;overflow-wrap:anywhere}.pa24-source-catalog-error{margin:12px 0;padding:10px;border:1px solid var(--pa-danger);border-radius:10px;color:var(--pa-danger);font-size:12px}.pa24-source-catalog-error button{margin-top:8px;min-height:32px;padding:4px 8px}.pa24-calendar-draft textarea{display:block;width:100%;max-width:100%;min-height:120px;margin:12px 0;padding:12px;resize:vertical;border:1px solid var(--pa-line);border-radius:10px;background:var(--pa-soft);color:var(--pa-ink);font:inherit;line-height:1.65}@container(max-width:880px){.pa24-calendar-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.pa24-calendar-layout{grid-template-columns:minmax(0,1fr)}.pa24-source-scope{margin-bottom:16px}.pa24-source-evidence{display:inline-block;vertical-align:top;width:calc(50% - 12px);margin-right:20px}.pa24-source-evidence:nth-of-type(even){margin-right:0}}
      .pa24-todo-list{min-width:0;padding:14px 16px}.pa24-todo-filters{grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr));gap:10px}.pa24-todo-table{min-width:0}.pa24-todo-row{display:grid;grid-template-columns:minmax(190px,1.6fr) minmax(110px,.85fr) minmax(100px,.8fr) minmax(110px,.9fr) minmax(84px,.55fr);gap:12px;align-items:start;padding:14px 0;border-bottom:1px solid var(--pa-line)}.pa24-todo-row:last-child{border-bottom:0}.pa24-todo-head{padding:8px 0;color:var(--pa-muted);font-size:11px}.pa24-todo-primary,.pa24-todo-cell{min-width:0;overflow-wrap:anywhere}.pa24-todo-primary h3{margin:0 0 4px;font-size:14px;line-height:1.45}.pa24-todo-primary p{margin:0 0 4px}.pa24-todo-cell{font-size:12px;line-height:1.6}.pa24-todo-cell-label{display:block;margin-bottom:2px;color:var(--pa-muted);font-size:10px}.pa24-todo-source-name{display:block}.pa24-todo-work-link{min-height:28px!important;margin:2px 0 0 -7px;padding:3px 7px!important;font-size:11px!important}.pa24-todo-actions{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:9px;border-top:1px solid var(--pa-line)}.pa24-todo-actions button,.pa24-todo-actions .pa24-link-button{min-height:32px;padding:4px 8px;font-size:12px}.pa24-source-default{padding:12px 0;border-top:1px solid var(--pa-line);border-bottom:1px solid var(--pa-line);overflow-wrap:anywhere}.pa24-source-default p{margin-bottom:0}.pa24-drawer-backdrop{position:fixed;inset:0;z-index:70;display:flex;justify-content:flex-end;background:color-mix(in srgb,var(--pa-ink) 30%,transparent)}.pa24-source-drawer{display:flex;flex-direction:column;width:min(680px,100%);height:100%;min-width:0;background:var(--pa-surface);color:var(--pa-ink);border-left:1px solid var(--pa-line);box-shadow:-18px 0 45px color-mix(in srgb,var(--pa-ink) 18%,transparent)}.pa24-drawer-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 20px;border-bottom:1px solid var(--pa-line)}.pa24-drawer-header h2{margin:0 0 4px;font-size:20px}.pa24-drawer-header p{margin:0}.pa24-drawer-header>button{flex:0 0 auto}.pa24-drawer-body{flex:1;min-height:0;overflow-y:auto;padding:0 20px 18px}.pa24-drawer-body>.pa24-sources{padding:0;border:0;box-shadow:none}.pa24-drawer-body .pa24-source-save{bottom:0;padding-bottom:4px;background:var(--pa-surface)}
      .pa24-form-actions{position:sticky;bottom:0;z-index:2;display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 16px;margin-top:16px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-surface);box-shadow:0 -4px 14px color-mix(in srgb,var(--pa-ink) 9%,transparent)}
      .pa24-plan-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}.pa24-plan-metric{display:flex;align-items:flex-start;gap:10px;min-width:0;padding:12px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-surface)}.pa24-plan-metric strong{display:block;font-size:17px;line-height:1.35;font-variant-numeric:tabular-nums}.pa24-plan-metric small{display:block;margin-top:4px;color:var(--pa-muted);font-size:11px;line-height:1.5}.pa24-plan-metric .pa24-icon-tile{width:32px;height:32px;border-radius:9px}.pa24-plan-metric .pa24-icon-tile svg{width:16px;height:16px}
      .pa24-plan-list{padding:0 14px}.pa24-plan-row{display:grid;grid-template-columns:minmax(190px,1.4fr) minmax(145px,1fr) minmax(155px,1fr) minmax(92px,.55fr) minmax(170px,1.1fr);gap:12px;align-items:center;padding:13px 0;border-bottom:1px solid var(--pa-line)}.pa24-plan-row:last-child{border-bottom:0}.pa24-plan-row.pa24-plan-header{padding:8px 0;color:var(--pa-muted);font-size:11px}.pa24-plan-main{min-width:0}.pa24-plan-main>button{padding:0;min-height:0;border:0;background:transparent;color:var(--pa-blue);font-weight:650;text-align:left}.pa24-plan-cell{min-width:0;font-size:12px;overflow-wrap:anywhere}.pa24-plan-cell-label{display:block;margin-bottom:2px;color:var(--pa-muted);font-size:11px}
      .pa24-form-section{padding:2px 0 14px;margin-bottom:16px;border-bottom:1px solid var(--pa-line)}.pa24-form-section-title{display:flex;align-items:center;gap:8px;margin-bottom:10px}.pa24-form-section-title>svg{color:var(--pa-blue)}
      .pa24-history-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}.pa24-history-metric{min-width:0;padding:13px 14px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-surface)}.pa24-history-metric strong{display:block;font-size:21px;line-height:1.3;font-variant-numeric:tabular-nums}.pa24-history-metric span{display:block;margin-top:3px;font-size:12px;font-weight:600}.pa24-history-metric small{display:block;margin-top:4px;color:var(--pa-muted);font-size:11px;line-height:1.5}.pa24-history-metric.primary{border-color:color-mix(in srgb,var(--pa-blue) 42%,var(--pa-line))}.pa24-history-metric.attention{border-color:color-mix(in srgb,var(--pa-amber) 55%,var(--pa-line));background:var(--pa-amber-bg)}.pa24-history-metric.danger{border-color:color-mix(in srgb,var(--pa-danger) 48%,var(--pa-line))}
      .pa24-history-toolbar{display:grid;grid-template-columns:minmax(220px,1.5fr) minmax(135px,.65fr) minmax(150px,.75fr) auto;gap:10px;align-items:end;padding:14px;margin-bottom:12px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-surface)}.pa24-history-toolbar label.pa24-field{margin:0;font-size:11px;color:var(--pa-muted)}.pa24-history-toolbar .pa24-history-search{position:relative}.pa24-history-toolbar .pa24-history-search input{padding-left:36px}.pa24-history-toolbar .pa24-history-search>svg{position:absolute;left:11px;bottom:12px;width:17px;height:17px;color:var(--pa-muted)}.pa24-history-toolbar>button{white-space:nowrap;margin-bottom:1px}.pa24-history-custom{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 12px}.pa24-history-custom label{margin:0}.pa24-history-advanced{margin:0 0 16px;padding:14px;border:1px solid var(--pa-line);border-radius:12px;background:var(--pa-soft)}.pa24-history-advanced-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 12px}.pa24-history-advanced-grid label{margin:6px 0}.pa24-history-advanced-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px;flex-wrap:wrap}.pa24-history-scope{margin:0 0 14px;color:var(--pa-muted);font-size:12px}
      .pa24-history-list{padding:0 16px}.pa24-history-row{display:grid;gap:14px;align-items:center;padding:14px 0;border-bottom:1px solid var(--pa-line)}.pa24-history-row:last-child{border-bottom:0}.pa24-history-run-row{grid-template-columns:minmax(190px,1.45fr) minmax(140px,.85fr) minmax(140px,.9fr) minmax(108px,.6fr) minmax(108px,.6fr)}.pa24-history-work-row{grid-template-columns:minmax(200px,1.25fr) minmax(150px,.9fr) minmax(180px,1.1fr) minmax(110px,.6fr)}.pa24-history-event-row{grid-template-columns:minmax(200px,1.2fr) minmax(145px,.85fr) minmax(190px,1.2fr) minmax(100px,.55fr)}.pa24-history-header{padding:9px 0;color:var(--pa-muted);font-size:11px}.pa24-history-record-main{min-width:0}.pa24-history-record-main h3{overflow-wrap:anywhere}.pa24-history-record-main>button{display:block;max-width:100%;min-height:0;padding:0;border:0;border-radius:3px;background:transparent;color:var(--pa-ink);font-size:14px;font-weight:650;text-align:left;white-space:normal;overflow-wrap:anywhere}.pa24-history-record-main>button:hover:not(:disabled){border:0;background:transparent;color:var(--pa-blue);text-decoration:underline}.pa24-history-record-main .pa24-meta{margin-top:4px}.pa24-history-cell{min-width:0;font-size:12px;overflow-wrap:anywhere}.pa24-history-cell-label{display:block;margin-bottom:3px;color:var(--pa-muted);font-size:11px}.pa24-history-status{display:flex;align-items:flex-start;flex-direction:column;gap:5px}.pa24-history-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 0 0;border-top:1px solid var(--pa-line);flex-wrap:wrap}.pa24-history-footer nav{display:flex;gap:8px}.pa24-history-compatibility{margin-top:16px}.pa24-history-compatibility>summary{font-size:13px;color:var(--pa-ink)}.pa24-history-compatibility-content{padding-top:12px}
      .pa24-drawer-backdrop{position:fixed;inset:0;z-index:1000;display:flex;justify-content:flex-end;background:rgb(15 23 42 / 38%)}.pa24-drawer{display:flex;flex-direction:column;width:min(780px,88vw);height:100vh;background:var(--pa-canvas);border-left:1px solid var(--pa-line);box-shadow:-18px 0 48px rgb(15 23 42 / 18%);color:var(--pa-ink)}.pa24-drawer-header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;padding:20px 22px 16px;border-bottom:1px solid var(--pa-line);background:var(--pa-surface)}.pa24-drawer-header>div{min-width:0}.pa24-drawer-header h2{font-size:18px;overflow-wrap:anywhere}.pa24-drawer-header p{margin-top:5px}.pa24-drawer-close{flex-shrink:0;width:40px;padding:8px!important}.pa24-drawer-tabs{display:flex;gap:6px;padding:10px 22px 0;border-bottom:1px solid var(--pa-line);background:var(--pa-surface)}.pa24-drawer-tabs button{border-radius:8px 8px 0 0;border-bottom-color:transparent;background:transparent;color:var(--pa-muted)}.pa24-drawer-tabs button[aria-selected=true]{color:var(--pa-blue);background:var(--pa-blue-bg)}.pa24-drawer-body{flex:1;min-height:0;overflow:auto;padding:20px 22px 32px;overscroll-behavior:contain}.pa24-drawer-body>.pa24-card{padding:0;border:0;background:transparent}.pa24-drawer-section{min-width:0}.pa24-drawer-section>h3{margin-bottom:12px}.pa24-drawer-work-runs{display:grid;gap:8px}.pa24-drawer-work-runs>button{justify-content:flex-start;text-align:left;white-space:normal}
      @container(max-width:900px){.pa24-history-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.pa24-history-toolbar{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.pa24-history-advanced-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.pa24-history-header{display:none}.pa24-history-run-row,.pa24-history-work-row,.pa24-history-event-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
      @container(max-width:880px){.pa24-plan-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.pa24-plan-row{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)}.pa24-plan-row.pa24-plan-header{display:none}}
      .pa24-settings,.pa24-settings-title{margin:0 0 14px;overflow-wrap:anywhere}.pa24-helper .pa24-settings-title{margin:10px 0 0}
      .pa24-settings-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-top:12px}
      .pa24 .pa24-setting{position:relative;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:12px;min-width:0;text-align:left;padding:16px;border-radius:16px;border-color:color-mix(in srgb,var(--pa-line) 55%,var(--pa-surface))}
      .pa24 .pa24-setting:hover:not(:disabled){border-color:var(--tone);background:color-mix(in srgb,var(--tone-bg) 45%,var(--pa-surface))}
      .pa24-setting b,.pa24-setting small{display:block}.pa24-setting b{font-weight:600;font-size:15px}.pa24-setting small{margin-top:4px;color:var(--pa-muted);font-size:12px;font-weight:400}.pa24-setting>svg{position:absolute;top:28px;right:14px;color:var(--pa-muted)}
      .pa24 .pa24-settings details{margin:14px 0 24px;padding:0 16px;background:var(--pa-blue-bg);border:0;border-radius:12px}
      .pa24 .pa24-settings summary{padding:13px 0;color:var(--pa-blue);font-weight:600;font-size:14px}
      .pa24-settings-admin{display:grid;grid-template-columns:repeat(auto-fit,minmax(198px,1fr));gap:8px;padding-bottom:14px}.pa24 .pa24-settings-admin button{justify-content:flex-start;color:var(--pa-ink);text-align:left}.pa24-settings-admin button svg{color:var(--pa-blue);width:17px;height:17px}
      .pa24 .pa24-config-invalid{font-size:13px;color:var(--pa-danger);margin:5px 0;overflow-wrap:anywhere}.pa24 .pa24-form-row [aria-invalid=true]{border-color:var(--pa-danger)}
      .pa24 .pa24-settings-state{padding:8px 14px;border-radius:12px;background:var(--pa-blue-bg);margin-bottom:12px;font-size:13px}
      .pa24 .pa24-settings-state button{min-height:32px;padding:5px 8px;color:var(--pa-blue)}
      .pa24 .pa24-form-row [aria-invalid=true]{scroll-margin:85px 0 160px}
      @container(max-width:890px){.pa24-settings-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.pa24 .pa24-setting{flex-direction:row;align-items:center;padding-right:34px}}
      .pa24-home{min-width:0;overflow-wrap:anywhere}
      .pa24-home-hero{position:relative;isolation:isolate;overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px;padding:20px 22px;padding-right:clamp(155px,17cqw,195px);border-radius:18px;background:linear-gradient(110deg,var(--pa-blue-bg),color-mix(in srgb,var(--pa-blue-bg) 48%,var(--pa-surface)))}
      .pa24-home-hero>svg{position:absolute;right:0;bottom:0;width:clamp(155px,17cqw,163px);height:auto;color:var(--pa-blue);z-index:-1}
      .pa24-home-hero h2{font-size:22px;letter-spacing:-.4px;line-height:1.32}.pa24 .pa24-home-date{color:var(--pa-blue);font-size:13px;margin-bottom:5px;font-weight:600}
      .pa24-home-hero button,.pa24-planning-actions button{min-height:36px;padding:7px 11px;border-color:transparent}
      .pa24-home-hero button svg,.pa24-planning-actions button svg{width:16px;height:16px;color:var(--pa-blue)}
      .pa24-meetings h2{display:flex;align-items:center;gap:8px}.pa24-meetings h2 svg{color:var(--pa-blue)}.pa24-meetings .pa24-row>*{min-width:0;max-width:100%}.pa24-meetings select{width:min(300px,100%)}.pa24-meetings article{margin-top:10px}.pa24-meetings p,.pa24-meetings h3{margin-top:6px}.pa24-meetings details[open]{padding-bottom:6px}
      .pa24-home-priorities{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:16px}
      .pa24-home :is(.pa24-card,.pa24-home-more){border-color:color-mix(in srgb,var(--pa-line) 44%,var(--pa-surface));box-shadow:none}
      .pa24-home .pa24-home-board details{margin:8px 0 0;padding:0;border:0}.pa24-home .pa24-home-board summary{font-size:13px;color:var(--pa-blue)}
      .pa24-home ul{margin:4px 0;padding-left:20px}.pa24-home-choice{color:var(--pa-amber);background:var(--pa-amber-bg);border-radius:10px;padding:10px 14px;margin-bottom:10px}
      .pa24-planning-actions{gap:8px;margin:14px 0 2px}.pa24-planning-actions button{background:var(--pa-soft)}.pa24-planning-actions button:first-child{background:var(--pa-blue-bg);color:var(--pa-blue)}
      .pa24-home-planning-draft{margin:14px 0 0}.pa24-home-planning-draft textarea{width:100%;resize:vertical}.pa24-home-planning-draft .pa24-row{margin:8px 0}
      .pa24-home-kpis h2{display:flex;gap:8px;align-items:center}.pa24-home-kpis h2 svg{width:18px;height:18px;color:var(--pa-blue)}
      .pa24 .pa24-home-metric{width:100%;border-color:transparent;min-width:0;min-height:40px;text-align:left;gap:8px;padding:7px 10px}
      .pa24 .pa24-home-metric:hover:not(:disabled){border-color:transparent;background:var(--tone-bg)}
      .pa24-home-metric>span{flex:1;min-width:0}.pa24-home-metric small{display:block;font-weight:400;font-size:12px;color:var(--pa-muted)}
      .pa24-home-metric>strong{font-size:15px;font-variant-numeric:tabular-nums}.pa24-home-metric svg{color:var(--pa-muted)}.pa24-home-metric.attention :is(svg:first-child,strong){color:var(--tone)}
      .pa24-home-filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}.pa24-home-filters button{flex:1 1 160px;background:var(--pa-soft)}
      .pa24 .pa24-home-more{padding:0 16px;border:1px solid color-mix(in srgb,var(--pa-line) 44%,var(--pa-surface));background:var(--pa-surface);margin:0;border-radius:15px}
      .pa24 .pa24-home-more summary{padding:14px 0;font-size:14px;color:var(--pa-ink);font-weight:600}.pa24-home-more summary span{display:inline-block;margin-left:15px;font-size:13px;color:var(--pa-muted);font-weight:400}
      .pa24-home-boards{display:grid;grid-template-columns:minmax(0,1.06fr) minmax(0,.94fr);gap:16px;align-items:start}.pa24-home-board{padding:16px 18px}.pa24-home-board-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px}.pa24-home-board-head>div{min-width:0}.pa24-home-board-head h2{display:flex;align-items:center;gap:8px}.pa24-home-board-head h2 svg{color:var(--pa-blue);width:19px;height:19px}.pa24-home-board-head p{margin-top:4px;color:var(--pa-muted);font-size:12px}.pa24-home-board-head>button{flex-shrink:0;min-height:32px;padding:4px 8px;font-size:12px}.pa24-home-board .pa24-source-compact{margin:0 0 12px;padding:10px 12px}.pa24-home-board .pa24-source-compact p+p{margin-top:3px}.pa24-home-board .pa24-calendar-next{gap:12px;margin-bottom:8px;padding:13px 14px;background:var(--pa-soft)}.pa24-home-board .pa24-calendar-next-time{min-width:62px;font-size:17px}.pa24-home-board .pa24-calendar-next-body h3{font-size:15px}.pa24-home-board .pa24-calendar-next .pa24-link-button{min-height:30px;padding:4px 7px;font-size:11px}.pa24-home-list{min-width:0}.pa24-home-event{display:grid;grid-template-columns:54px minmax(0,1fr);gap:12px;padding:13px 0;border-bottom:1px solid var(--pa-line)}.pa24-home-event:last-child,.pa24-home-todo-row:last-child{border-bottom:0}.pa24-home-event-time{padding-top:2px;text-align:right;color:var(--pa-ink);font-size:12px;font-weight:650;font-variant-numeric:tabular-nums}.pa24-home-event-time small{display:block;color:var(--pa-muted);font-size:10px;font-weight:400}.pa24-home-event-body,.pa24-home-todo-main{min-width:0;overflow-wrap:anywhere}.pa24-home-event-body h3,.pa24-home-todo-main h3{font-size:14px;line-height:1.5}.pa24-home-event-body p,.pa24-home-todo-main p{margin-top:4px}.pa24-home-event-meta{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:7px}.pa24-home-event-meta .pa24-link-button{min-height:28px;padding:3px 6px;font-size:11px}.pa24-home-todo-row{padding:13px 0;border-bottom:1px solid var(--pa-line)}.pa24-home-todo-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.pa24-home-todo-head>.pa24-badge{flex-shrink:0}.pa24-home-todo-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px}.pa24-home-todo-foot>div{display:flex;align-items:center;gap:5px;flex-wrap:wrap}.pa24-home-todo-foot button,.pa24-home-todo-foot .pa24-link-button{min-height:28px;padding:3px 6px;font-size:11px}.pa24-home-board .pa24-empty{padding:22px 12px}.pa24-home-board .pa24-empty>.pa24-icon-tile{width:46px;height:46px;border-radius:15px;margin-bottom:12px}.pa24-home-board .pa24-empty>.pa24-icon-tile svg{width:22px;height:22px}.pa24-home-board .pa24-empty h3{font-size:15px}
      .pa24-home-assistant{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:0;padding:0;overflow:hidden}.pa24-home-assistant>section{min-width:0;padding:16px 18px}.pa24-home-assistant>section+section{border-left:1px solid var(--pa-line)}.pa24-home-assistant h3{display:flex;align-items:center;gap:8px;margin-bottom:10px}.pa24-home-assistant h3 svg{width:17px;height:17px;color:var(--pa-blue)}.pa24-home-runstats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.pa24-home-runstat{min-width:0;padding:9px 10px;border-radius:10px;background:var(--pa-soft)}.pa24-home-runstat strong{display:block;font-size:19px;line-height:1.3;font-variant-numeric:tabular-nums}.pa24-home-runstat span{display:block;color:var(--pa-muted);font-size:10px;line-height:1.5}.pa24-home-plan-next{padding:10px 12px;border-radius:10px;background:var(--pa-soft)}.pa24-home-plan-next strong{display:block;overflow-wrap:anywhere}.pa24-home-plan-next p{margin-top:4px;color:var(--pa-muted);font-size:12px}.pa24-home-assistant button{min-height:30px;margin-top:10px;padding:4px 7px;font-size:11px}
      @container(max-width:1040px){.pa24-home-runstats{grid-template-columns:repeat(2,minmax(0,1fr))}}
      @container(max-width:800px){.pa24-home-boards,.pa24-home-assistant,.pa24-home-priorities{grid-template-columns:minmax(0,1fr)}.pa24-home-assistant>section+section{border-left:0;border-top:1px solid var(--pa-line)}}
      @container(max-width:620px){.pa24-home-hero{padding-right:20px}.pa24-home-hero>svg{display:none}.pa24-home-board{padding:15px}}
      .pa24-spin{animation:pa24-spin 1s linear infinite}@keyframes pa24-spin{to{transform:rotate(360deg)}}
      @container(max-width:880px){.pa24-header{align-items:flex-start}.pa24-tabs{gap:2px}.pa24-field{grid-template-columns:110px minmax(0,1fr)}}
      @container(max-width:620px){.pa24-header{flex-direction:column;gap:16px}.pa24-form-row{grid-template-columns:1fr;gap:4px;padding:10px 0}.pa24 h1{font-size:19px}.pa24-grid{grid-template-columns:1fr}.pa24-stats{gap:8px}.pa24-stat{padding:12px;gap:8px}.pa24-stat>.pa24-icon-tile{display:none}.pa24-card{padding:18px}.pa24-form-actions{gap:8px;padding:10px 12px}.pa24-form-actions>.pa24-meta{display:none}}
      @media(max-width:760px){.pa24{padding:20px 16px}.pa24 button{min-height:44px}.pa24-tabs button{min-height:44px}.pa24 summary{min-height:40px;display:list-item}}
      @media(prefers-reduced-motion:reduce){.pa24 *{animation:none!important;transition:none!important}}
    `;
    return {
      inject: ['slots', 'locale', 'connection', 'uiWorkspace', 'sessions', 'remote'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('pa24', { zh, en }));
        const t = ctx.locale.bind('pa24');
        // F27: 内联双语通道——dsh locale 服务的 resolveText 按当前语言与回退
        // 链解析 {zh,en}；与字符串同址维护，避免大字典间接层。
        const L = (zhText, enText) => ctx.locale.resolveText({ zh: zhText, en: enText });
        // #306: the words for what supplies a CLI, as the access check reports it — a label for a row, a line for a note.
        const CLI_SOURCE = {
          official: { label: ['官方连接器提供', 'From the official connector'], line: ['由官方连接器提供。', 'comes from the official connector.'] },
          config: { label: ['插件行显式配置', 'Set in the plugin row'], line: ['由24私助插件行给出。', 'is named in the 24PA plugin row.'] },
          path: { label: ['PATH 上的可执行文件', 'Executable on PATH'], line: ['来自宿主的 PATH。', "is found on the host's PATH."] },
        };
        // The entry for the source the access check reported, or null when it reported none — before a check, or when the CLI is missing, there is none to name.
        const cliSourceEntry = cli => cli?.source && CLI_SOURCE[cli.source] ? CLI_SOURCE[cli.source] : null;
        // The label for a card's CLI row: on its own, or ahead of what the check said.
        const cliSourceLabel = cli => { const entry = cliSourceEntry(cli); return entry ? L(...entry.label) : null; };
        const cliSourceText = cli => [cliSourceLabel(cli), cli.message].filter(Boolean).join(' · ');
        // The same as a line of its own above a note: the program, then where it came from.
        const cliSourceLine = (cli, program) => { const entry = cliSourceEntry(cli); return entry ? h('span', { className: 'pa24-source-line' }, `${program} `, L(...entry.line)) : null; };
        const statusBadge = (tier, label) => { const item = STATUS[tier] || STATUS.unchecked; return badge(label || t(item[0]), item[1], item[2]); };
        // The backend sends the Chinese marker regardless of the panel locale.
        const UNRECORDED_TARGET = ['未记录目标', 'Target not recorded'];
        const UNREVIEWED_OPERATIONS = ['原运行含未核对动作', 'Review unresolved operations in run history before continuing.'];
        const wecomPermission = row => ['calendar', 'todo'].includes(row?.id) && ['expired', 'unauthorized'].includes(row.state);
        const wecomRenewalNote = row => {
          const name = row.id === 'calendar' ? L('日程', 'Calendar') : L('待办', 'Todo');
          const action = row.renewal
            ? L(`请复制下方地址，在企业微信内授权「${name}」。`, `Copy the address below and open it in WeCom to authorize ${name}.`)
            : L(`请本人打开企业微信「工作台 → 智能机器人 → 对应机器人 → 授权管理」，授权「${name}」。`,
                `Open WeCom → Workbench → Smart Bots → your bot → Manage permissions and authorize ${name}.`);
          const owner = L(`若机器人由他人创建，请联系创建者处理「${name}」，勿转发本人授权链接。完成后重新检查这一项。`,
            `If someone else created the bot, ask the creator to authorize ${name}. Keep your link private. Then check this service again.`);
          return h('div', { className: 'pa24-note pa24-meta' }, h('p', null, action),
            row.renewal && h('input', { readOnly: true, value: row.renewal, onFocus: e => e.target.select(),
              'aria-label': L(name + '本人授权链接', name + ' personal authorization link'), style: { width: '100%', minWidth: 0 } }),
            h('p', null, owner));
        };
        const wecomInstall = () => L('请先在宿主「插件」页安装或修复官方企业微信插件，重启宿主后再检查。若已指定 wecom-cli，请核对可执行路径。',
          'Install or repair the official WeCom plugin in Plugins, restart the host and check again. If you configured wecom-cli, check its executable path.');
        const wecomConnect = () => L('请先在宿主「插件 → 企业微信」核对本人和机器人，尚未连接时请本人扫码连接，再检查原项。',
          'Review your account and bot in Plugins → WeCom. If disconnected, scan the code yourself to connect. Then check again.');
        const wecomPermissionMessage = row => row.state === 'expired' ? L('授权已到期（850003）', 'Permission expired (850003)')
          : L('尚未授权（850002）', 'Permission missing (850002)');
        const wecomUnavailable = () => L('当前企业未开放这项能力（853006），请联系企业管理员。', 'Ask your administrator to enable this service (853006).');
        const wecomRecheck = () => L('请核对当前账号和机器人，在企业微信接入页重新执行只读检查。', 'Verify the current account and bot and run the read-only check again in WeCom access.');
        const wecomScope = scope => ({ wecom: 'all', 'wecom.calendar': 'calendar', 'wecom.todo': 'todo',
          'wecom.identity': 'identity', 'wecom.push-authorization': 'push' })[scope];
        const wecomRecovery = service => {
          const { state, identityVerified } = service;
          if (state === 'connectorUnavailable') return { message: L('企微插件不可用。', 'WeCom plugin unavailable.'), step: wecomInstall() };
          if (state === 'unavailable') return { message: wecomUnavailable() };
          if (state === 'changed') return { message: L('配置或身份已变化，请重新核验。', 'Configuration or identity changed. Check again.'), step: wecomRecheck() };
          if (state === 'timeout') return { message: L('检查超时，结果还不能确定。', 'The check timed out. The outcome is unknown.'), step: wecomRecheck() };
          const identityError = state === 'error' && ['identity', 'all'].includes(service.id);
          if (identityError || ['unauthorized', 'expired'].includes(state)) {
            if (identityVerified === true && wecomPermission(service)) return { message: wecomPermissionMessage(service), step: wecomRenewalNote(service) };
            if (!identityError && identityVerified == null) return { message: L('旧记录未核验身份。', 'The saved record does not confirm identity.'), step: wecomRecheck() };
            return { message: L('企微身份尚未核验。', 'WeCom identity has not been verified.'), step: wecomConnect() };
          }
          return { message: L('本次检查未通过。', 'This check did not pass.'), step: wecomRecheck() };
        };
        const wecomNextSteps = report => {
          if (!report) return [];
          if (report.cli?.state !== 'ok') return [wecomInstall()];
          if (report.identity?.state !== 'ok') {
            const advice = wecomRecovery({ id: 'identity', state: report.identity?.reason || report.identity?.state });
            return [advice.message, advice.step].filter(Boolean);
          }
          const active = (report.services || []).filter(row => row.state !== 'skipped');
          if (!active.length) return [L('尚未启用企微服务。', 'No WeCom service is enabled.')];
          const steps = active.filter(row => row.state !== 'ok').map(row => {
            if (row.state === 'unverified') return L('推送送达仍需真实回执。', 'Push delivery still needs a real receipt.');
            const advice = wecomRecovery({ ...row, state: row.reason || row.state, identityVerified: true });
            return h('div', null, advice.message, advice.step && h('div', null, advice.step));
          });
          return steps.length ? steps : [L('已启用的企微服务只读检查通过。', 'Read-only checks passed for the enabled WeCom services.')];
        };
        // Historical coverage contains the original source name. Translate only
        // the fixed suffix, even when the name itself looks like an error.
        const evidenceCoverage = row => {
          if (!row.scope.startsWith('source:')) return row.state === 'stale' ? row.scope : knownText(row.coverage) ?? row.scope;
          const suffix = ['；读/写授权逐项证据，不创建对象', ' · Read and write access are checked separately. No object was created.'];
          const text = row.coverage || row.scope;
          return text.endsWith(suffix[0]) ? text.slice(0, -suffix[0].length) + L(...suffix) : text;
        };
        // Saved notices include neutral and successful observations as well as errors.
        // An unknown sentence cannot turn a verified result into a failure.
        const observationText = row => {
          if (displayLocale() !== 'en-US') return row;
          if (row.state === 'no_activity') return {
            message: 'No qualifying activity has been recorded. This does not indicate a fault.',
            coverage: 'Events recorded since evidence tracking began in this workspace.',
            impact: 'End-to-end delivery remains unverified.',
            nextSteps: [row.scope === 'feishu.receive' ? 'Send /24pa in a private Feishu chat.'
              : row.scope === 'feishu.review-callback' ? 'Approve or return a real pending version on its Feishu review card.'
              : 'Review a normal delivery receipt or explicitly request a send test.'],
          };
          const outcome = { verified: 'Verified for this scope.', unverified: 'This scope remains unverified.',
            unchecked: 'Not checked yet.', partial: 'Only part of this scope is verified.', disabled: 'Not enabled.' }[row.state];
          return {
            message: knownText(row.message) ?? outcome ?? technicalText(row.message),
            coverage: evidenceCoverage(row),
            impact: knownText(row.impact) ?? 'This evidence covers only the indicated scope.',
            nextSteps: row.nextSteps.map(step => knownText(step) ?? 'Review the corresponding settings and repeat the check.'),
          };
        };
        // Saved evidence can outlive both the plugin process and the original bot.
        // Derive guidance from the recorded outcome. Only a live report can provide a link.
        const evidenceText = row => {
          const id = wecomScope(row.scope);
          if (row.state === 'stale' || id && row.identityChanged) return {
            message: L('旧配置或身份的证据已过期，请重新核验。', 'This evidence belongs to an earlier configuration or identity.'),
            coverage: evidenceCoverage(row), impact: L('旧记录不能证明当前设置可用。', 'It does not verify the current setup.'),
            nextSteps: [L('请对当前生效配置重新核验。', 'Check again with the current configuration.')],
          };
          if (!id) return observationText(row);
          const service = { id, state: row.detail?.result, identityVerified: row.detail?.identityVerified };
          const coverage = { all: L('插件、绑定身份与已启用的企微服务', 'Plugin, identity and enabled WeCom services'),
            identity: L('授权真人与机器人', 'Authorized user and bot'), calendar: L('日程只读授权', 'Calendar read access'),
            todo: L('待办只读授权', 'Todo read access'), push: L('推送目标绑定', 'Push target binding') }[id];
          const impact = L('仅覆盖本项，不能证明写入或推送送达。', 'This covers only the indicated scope. It does not verify writes or push delivery.');
          const show = (message, step) => ({ message, coverage, impact, nextSteps: step ? [step] : [] });
          if (row.state === 'verified') return show(L('该项只读核验通过。', 'Read-only check passed.'));
          if (row.state === 'disabled') return show(L('未启用。', 'Not enabled.'));
          if (row.state === 'partial') return show(L('部分企微服务待核验，请查看对应服务的记录。', 'Review the individual WeCom services that still need verification.'), wecomRecheck());
          if (row.state === 'unchecked' || row.state === 'unverified') return show(id === 'push'
            ? L('推送送达仍需真实回执。', 'Push delivery still needs a real receipt.') : L('尚未核验。', 'Not verified yet.'), id !== 'push' && wecomRecheck());
          const advice = wecomRecovery(service);
          return show(advice.message, advice.step);
        };
        const publicationMessages = new Map([
          ['为历史版本，请核对当前版本。', 'This is an older version. Check the current version.'],
          ['内容已变化，请核对后重新送审。', 'The content has changed. Check it and resubmit for review.'],
          ['缺少当前主人对该内容指纹的有效审核凭证，请重新核对。', 'No valid review by the current owner matches this exact content. Check the review record.'],
          ['旧凭证的审核范围不明，请重新核对。', 'The previous review record does not specify the scope. Check what was reviewed.'],
          ['已退回，旧凭证的审核范围不明，请重新核对。', 'Returned for revision. The previous review scope is unknown. Check what was reviewed.'],
          ['已退回，修改后可重新送审。', 'Returned for revision. Edit and resubmit for review.'],
          ['仅正文已退回，修改后可重新送审。', 'Only the body was returned. Edit and resubmit for review.'],
          ['正文和候选已退回，修改后可重新送审。', 'The body and candidate actions were returned. Edit and resubmit for review.'],
          ['仅正文已批准，摘要与候选需重新整理，旧行动不可执行。', 'Only the body was approved. Rebuild the summary and candidate actions. Previous actions cannot be executed.'],
          ['正文和候选已批准，但缺少同源证明，候选需重新整理。', 'The body and candidate actions were approved. Their common source could not be verified. Rebuild the candidate actions.'],
          ['正文已退回，本版没有候选行动。', 'The body was returned. This version has no candidate actions.'],
          ['正文已批准，本版没有候选行动。', 'The body was approved. This version has no candidate actions.'],
          ['正文和候选已批准。请分别核对各项行动的授权。', 'The body and candidate actions were approved. Check authorization for each action separately.'],
        ]);
        const [pausedZh, pausedEn] = ['已暂缓。请先恢复接入并重新确认，不会自动补发。',
          ' is paused. Resume the connection and confirm again. Nothing will be sent automatically.'];
        const deskMessages = new Map([
          ['请补充日期和开始时间。', 'Supply the date and start time.'],
          ['这场会议开多久？', 'How long should this meeting last?'],
          ['与另一项日程重叠，请核对时间。', 'Another event overlaps. Check the times.'],
          ['请补充晨报时间、频率和本人接收渠道中缺少的部分。', 'Check the time, frequency and delivery channel for your brief.'],
          ['内置晨报会使用你已排除的来源。请先在来源设置中停用该来源，再预览晨报。', 'The built-in brief would use a source you excluded. Disable it in source settings before previewing the brief.'],
          ['对应应用已暂缓，草稿保留。', 'Connection deferred. Your draft is saved.'],
          ...[['飞书', 'Feishu'], ['企业微信', 'WeCom'], ['个人微信', 'WeChat']].map(([zh, en]) => [zh + pausedZh, en + pausedEn]),
          ['当前没有可撤销的本地修改。只保留最近 25 步。', 'No local changes to undo. Up to 25 steps are retained.'],
          ['当前没有可重做的本地修改。', 'No local changes to redo.'],
          ['交办已在别处修改，请刷新并核对最新内容。', 'Updated elsewhere. Refresh to review the latest version.'],
          ['原选择或草稿已经变化，请重新核对后再操作。', 'The selection or draft has changed. Check it again.'],
          ['事项已由业务受理，不能用本地撤销修改。请先核对原回执，再单独预览和确认变更。', 'Already accepted. Check the original receipt and confirm changes separately.'],
          ['请核对起止时间，结束时间须晚于开始。', 'The end time must be later than the start.'],
          ['只能微调草稿的可编辑字段。', 'Check the editable fields in this draft.'],
          ['交办草稿的内容、日期或时间无效。', 'Check draft content, date and time.'],
          ['未能核对需求范围。请补充说明，或从「查看与调整」手动办理。', 'Clarify your request or use View and adjust to choose manually.'],
          ['工作区或预算已变化，请重新核对需求。', 'The workspace or budget changed. Review your request again.'],
          ['当前预算不允许调用模型。请检查「模型与预算」或手动办理。', 'The budget blocks this model request. Check Models and budget or continue manually.'],
          ['已取消本次需求理解。', 'Request interpretation cancelled.'],
          ['理解需求超时。请稍后重试或手动办理。', 'The model timed out. Try again or continue manually.'],
          ['暂时无法通过模型理解需求。请重试或手动办理。', 'The model is unavailable. Try again or continue manually.'],
          ['请说明要生成哪一份报告，以及它要用的资料和结果去向。', 'Specify the report, its sources and where to deliver it.'],
          ['请到工作晨报中单独试听语音。', 'Use Morning brief to preview the voice separately.'],
          ['接入预览已变化。请回到原交办，重新核对范围。', 'The preview changed. Return to the original request and review the scope again.'],
          ['已按你的要求停止，未生成草稿。', 'Stopped as requested. No draft was created.'],
          ['个人应用暂不支持按平台筛选同一类资料。请按日程或待办选择资料后再试。', 'Personal apps cannot filter the same type of data by platform. Choose calendar events, tasks, or both and try again.'],
        ]);
        const knownText = value => {
          const text = String(value ?? '');
          if (!/[\u3400-\u9fff]/.test(text) || displayLocale() !== 'en-US') return text;
          if (deskMessages.has(text)) return deskMessages.get(text);
          if (/个人应用目前只能读取日程和待办/.test(text)) return 'Personal apps can only read calendar events and tasks. Choose one or both and remove other sources before trying again.';
          const pending = /^已生成待审版本 (v\d+) 并回读确认；等待本人在飞书审核卡上批准或退回。$/.exec(text);
          if (pending) return `Created and verified ${pending[1]}. Approve or return it using the Feishu review card.`;
          const reviewed = /^(v\d+) (.+)$/.exec(text);
          if (reviewed && publicationMessages.has(reviewed[2])) return `${reviewed[1]} · ${publicationMessages.get(reviewed[2])}`;
          if (text.includes(UNREVIEWED_OPERATIONS[0])) return UNREVIEWED_OPERATIONS[1];
          if (/^实际应用：/.test(text)) return text.replace(/^实际应用：/, 'Reported app: ');
          if (/^实际企业：/.test(text)) return text.replace(/^实际企业：/, 'Reported organization: ');
          const rules = [
            [/^该版本此前已发布，未重复创建文档。$/, 'This version was already published. No duplicate document was created.'],
            [/旧操作没有完整单项授权|已有旧操作|已有行动授权缺少操作|已有行动授权属于其他版本/, 'Check the previous authorization and receipt. Do not create a duplicate.'],
            [/原资料的来源、账号或读取凭证已失效/, 'Source or account access expired. Verify access locally before reading again.'],
            [/所选日程与纪要记录的原始编号不符/, 'The event ID does not match the minutes. Choose the original event.'],
            [/草稿版本已变化/, 'The draft has changed. Read it again before linking.'],
            [/请先审核当前版本并补齐候选资料/, 'Review the current version and complete the candidate details first.'],
            [/原文版本已变更或无法核验/, 'The original version changed or cannot be verified. Check it again.'],
            [/尚未关联已核实的日程/, 'No verified event linked yet.'],
            [/日程来源或权限已变化/, 'Calendar source or permissions changed. Check the event again.'],
            [/缺少会议纪要/, 'Meeting minutes are missing.'],
            [/缺少已核实的听记/, 'No verified recording.'],
            [/缺少手写原稿/, 'No handwritten original.'],
            [/会议纪要原件已变化或无法核验/, 'The original minutes have changed or cannot be verified.'],
            [/缺少当前主人对该内容指纹的审核凭证/, 'The current owner has not reviewed this exact content.'],
            [/旧凭证未记录审核范围/, 'The old receipt has no review scope.'],
            [/该版本没有人工审核凭证/, 'This version has no review decision.'],
            [/缺少正文与候选同源的证明/, 'The candidates cannot be traced to this version.'],
            [/候选行动缺少原文引文/, 'No source quote is available.'],
            [/引文未在本版转写中找到/, 'This quote is missing from the transcript. Check the original.'],
            [/候选行动编号不唯一/, 'Candidate IDs are not unique.'],
            [/日程不能带待办截止日期或负责人/, 'Remove the task due date and assignees from this event before continuing.'],
            [/候选日期或起止时间无效/, 'Correct the due date or event times in the draft.'],
            [/候选行动仍有疑点/, 'Resolve uncertainties and fill in missing times in the draft.'],
            [/仅当前稿件的最新审核版本/, 'Only the latest reviewed revision can be used.'],
            [/其他版本已有关联行动/, 'An earlier version already has an action. Changes are suggestions only.'],
            [/请先核对办理位置和当前权限/, 'Check the destination and current permissions first.'],
            [/请核对原操作回执和当前来源权限/, 'Check the original receipt and current permissions. Do not create a duplicate.'],
            [/缺少与行动一致的操作记录/, 'The operation is missing. Check the original authorization.'],
            [/缺少当前主人对该版本、该候选/, 'Separate confirmation for this action is missing.'],
            [/缺少当前主人对本版正文和候选/, 'Review this version and its candidates before acting.'],
            [/行动授权与本次参数|办理位置或账号已变化|行动授权与所选候选/, 'The details, account or destination changed. Review the updated action before confirming.'],
            [/未取得执行回执|候选行动没有成功回执|缺少与本次行动一致的成功回执/, 'No verified receipt. Check the original action, permissions and source version before retrying.'],
            [/飞书只读检查完成/, 'Feishu read-only checks finished. They exclude messages, review callbacks and resource writes.'],
            [/逐项状态决定对应能力/, 'Each check covers a separate capability. A running connection does not prove end-to-end delivery.'],
            [/登录用户令牌有效，身份与主人一致/, 'The sign-in token is valid and the account matches the owner.'],
            [/不替代消息发送、入站或审核回调证据/, 'Sending, receiving and review callbacks require separate evidence.'],
            [/仅依赖本项的飞书能力受阻/, 'Only the Feishu features that depend on this check are blocked.'],
            [/飞书插件已登录；工作区尚未绑定主人/, 'Signed in to Feishu. The workspace owner has not been confirmed.'],
            [/登录用户或应用与当前配置不一致|飞书应用或企业与已确认的主人归属不符/, 'The Feishu account, app or organization does not match. Resources were not read.'],
            [/授权返回缺少实际应用身份/, 'The app identity is missing from the authorization result.'],
            [/身份匹配，但令牌有效性未确认/, 'Identity matches but the token remains unverified.'],
            [/文件与当前生效版本一致/, 'The workspace file matches the active configuration.'],
            [/文件已修改，尚未重载|AGENTS.md 已修改未重载/, 'Workspace settings changed on disk. Reload the workspace before checking again.'],
            [/AGENTS.md 读取失败/, 'Check workspace file permissions and try again.'],
            [/CLI 可执行/, 'The CLI is executable.'],
            [/文档目录（folderToken）未配置/, 'In Feishu access, select the document folder by name and confirm the selection.'],
            [/任务清单（tasklistId）未配置/, 'In Feishu access, select the task list by name and confirm the selection.'],
            [/本人日历（calendarId）未配置/, 'In Feishu access, select your calendar by name and confirm the selection.'],
            [/读取失败：多为权限点未开通/, 'Check Feishu resource access and publish the updated app permissions, then check again.'],
            [/未配置（可选/, 'No optional wiki configured. Memos and drafts use the document folder.'],
            [/^未配置$/, 'Not configured.'],
            [/读取接口成功/, 'Read access verified. Writes need a separate receipt.'],
            [/平台已接纳一条出站消息/, 'The platform accepted a message. This does not confirm it was read.'],
            [/只证明这次事件覆盖的链路/, 'This event verifies only the path it used.'],
            [/本项只覆盖列明的本地证据/, 'This local check does not verify real accounts, models or devices.'],
            [/明确触发发送测试/, 'Review a delivery receipt or explicitly request a send test.'],
            [/来源检查未通过/, 'Verify the selected source, account and permissions, then check again.'],
            [/来源已停用/, 'This source is disabled.'],
            [/检查超时|复核超时/, 'The check timed out. Verify the connection and check again.'],
            [/权限已过期/, 'Permission expired. Renew authorization for this service.'],
            [/核对接入应用所属企业/, 'Verify the organization for the app, then send a private message to confirm the inbound organization.'],
            [/登录账号信息未返回企业标识/, 'The account did not report its organization. Check a real inbound event.'],
            [/授权返回未包含实际应用标识/, 'The authorization did not report an app ID.'],
            [/应用不一致时不能/, 'A different app cannot be used as evidence for this connection.'],
            [/企业归属未验证/, 'The organization still needs independent verification.'],
            [/体验模式未启用真实飞书接入/, 'Live Feishu access is disabled in demo mode.'],
            [/尚无本范围的检查证据/, 'No check is recorded for this scope.'],
            [/选择此范围执行只读检查/, 'Select this scope and run a read-only check.'],
            [/源文件与生效配置一致/, 'The workspace configuration is current and the ledger is readable.'],
            [/源文件尚未生效/, 'The source file is inactive or unreadable. The previous settings remain active.'],
            [/记忆权威文件可读取/, 'The memory file is readable.'],
            [/材料来源、识别质量/, 'Check source access and recognition quality in Materials.'],
            [/Skill 管理目录可读取/, 'The skill directory is readable. Review each skill for dependencies and results.'],
            [/计划账本可读取/, 'The plan ledger is readable. Check each plan for blocks and run history.'],
            [/路由存在不代表模型可用/, 'Routing is configured. Model availability and budget have not been checked.'],
            [/语音未启用/, 'Voice is disabled.'],
            [/语音状态以当前配置/, 'Check the preflight and sample receipts for the current voice settings.'],
            [/本次只读检查不证明备份完整/, 'Check backup verification and restore drill records separately.'],
            [/飞书插件尚未登录账号/, 'In Plugins → Feishu, link the Feishu app first, then sign in to your Feishu account.'],
            [/接入检查全部通过/, 'Feishu checks passed. If the connection has not started, restart the host. Send /24pa in Feishu to verify messaging.'],
            [/接入前置全部就绪/, 'Prerequisites passed. Set the Feishu credentials in Parameters, enable Feishu mode and restart the host.'],
            [/需要官方飞书插件|lark-cli.*不可执行|找不到 lark-cli/, 'Install or repair the official Feishu plugin, check any configured lark-cli path and restart the host.'],
            [/飞书插件登录的用户或应用|ownerOpenId 未绑定|用户令牌有效性未确认|auth status --verify 失败/, 'Verify your account and app in Plugins → Feishu. Sign in again if needed, then confirm the original owner in Feishu access.'],
            [/需要官方企业微信插件|wecom-cli.*不可执行|找不到 wecom-cli/, wecomInstall()],
            [/^未解析。$|CLI 不可用，跳过/, 'Identity not checked.'],
            [/企微身份未核验|企微身份复核未通过|当前真人与机器人未核验/, wecomRecheck()],
            [/机器人已绑定/, 'Bot and authorized user verified.'],
            [/推送目标已解析/, 'Push target resolved. Delivery still needs a real receipt.'],
            [/推送目标未解析/, 'Check the authorized account and bot to resolve the push target.'],
            [/wecom-cli 已安装/, 'wecom-cli is installed.'],
            [/只读探测通过|该项只读核验通过/, 'Read-only check passed.'],
            [/该能力未启用/, 'Not enabled.'],
            [/找不到原账本或身份记录/, 'Restore the entire workspace from one backup, including its ledger and identity.'],
            [/找不到原工作区的设置文件/, 'Restore the original folder or select the folder containing your existing settings.'],
            [/新建工作区的确认已失效|工作区绑定标识无效|工作区已切换，请刷新后重新选择/, 'The workspace has changed. Refresh and select it again.'],
            [/原平台回执的身份、目标或对象不符/, 'The original receipt does not match the identity, target or object.'],
            [/原对象没有证实这次变更/, 'The original object does not confirm every change. Check the source platform.'],
            [/单个实例不能证实重复日程/, 'Check the original series. One occurrence cannot confirm a change to the series.'],
            [/企微日程列表不能核实组织者/, 'The WeCom calendar list cannot confirm the organizer. Check the original receipt.'],
            [/原操作记下的请求不完整|原操作没有可核实/, 'The original request or target is incomplete. Verify it on the source platform.'],
            [/平台上的日程没有读全/, 'Calendar data is incomplete. The operation remains unverified.'],
            [/无法唯一对应原操作|另一笔创建操作/, 'The calendar event could match multiple operations. Check the original receipt.'],
            [/没有找到与这次创建一致/, 'No matching event organized by the owner was found. Check the original calendar.'],
            [/企微清单无法确认完整范围|没有找到可唯一对应原创建请求的待办/, 'The task cannot be uniquely linked to this request. Check the original task list.'],
            [/邀请没有完整|邀请回执未覆盖/, 'The receipt does not confirm all invitees. No invitation was sent again.'],
            [/平台的答复还在路上/, 'The original request is still in progress. Wait for its response.'],
            [/原操作核对未完成/, 'Verification failed. Check the original records before trying again.'],
            [/原交办已变化|缺少交办编号/, 'Refresh the work item before checking receipts.'],
            [/原交办缺少可信/, 'The original acceptance or authorization record could not be verified.'],
            [/工作晨报依赖的待办能力已关闭/, 'Re-enable tasks in Settings under Capabilities and maintenance, then recheck the original schedule.'],
            [/工作晨报依赖的日程能力已关闭/, 'Re-enable calendars in Settings under Capabilities and maintenance, then recheck the original schedule.'],
            [/待办范围未完整核验/, 'Todo source coverage is incomplete; check the sources before drawing conclusions.'],
            [/日历范围未完整核验/, 'Calendar coverage is incomplete; free time cannot be confirmed.'],
            [/助理交办超过单次读取上限/, 'Work history exceeds the read limit; some older records are not included.'],
            [/尚未绑定工作区/, 'No workspace is bound.'],
            [/工作区已变化|工作区已切换/, 'The workspace changed or is not ready. Refresh and retry.'],
            [/首页响应或工作区不匹配|首页响应不完整/, 'The home response is incomplete or belongs to another workspace. Retry reading.'],
            [/日程响应不完整/, 'The calendar response is incomplete. Retry reading.'],
            [/待办响应或工作区不匹配|待办响应不完整/, 'The todo response is incomplete or belongs to another workspace. Retry reading.'],
            [/来源配置已变更|工作区配置已变更/, 'Configuration changed. Reload and merge your changes before saving.'],
            [/配置或变更影响已变化/, 'Configuration or impacts changed. Review the updated impact and save again. Your input is retained; nothing was written.'],
            [/密钥已保存但尚未生效|表单保存后重载失败/, 'Saved but not active. The previous configuration remains active. Review Workspace & config, then retry loading.'],
            [/PostgreSQL 连接变化不能热重载/, 'The active PostgreSQL connection cannot be changed here. Update the connection through the migration/rebinding procedure in the setup guide. Nothing was written.'],
            [/已登记的账本主人不能/, 'The ledger owner cannot be transferred or cleared. Use a separate workspace and empty ledger.'],
            [/maxWorkers.*整数/, 'Parallelism must be an integer from 1 to 8.'],
            [/缺少工作区绑定标识/, 'Workspace binding is missing. Refresh and retry.'],
            [/来源服务离线/, 'The source service is offline.'],
            [/原平台离线/, 'The source platform is offline.'],
            [/本地读取离线/, 'The local read failed.'],
            [/健康证据读取失败/, 'Failed to read health evidence. Retry reading.'],
            [/记忆读取失败/, 'Failed to read memories.'],
            [/计划变更尚未确认/, 'The plan change is not confirmed. Review the pending native task cleanup.'],
            [/原生任务待清理/, 'A native task cleanup is pending.'],
            [/未授权|失权|无权/, 'Permission denied or authorization expired.'],
            [/参数无效|校验失败|格式无效|格式错误/, 'Invalid parameters or validation failed.'],
            [/未知管理接口/, 'Unknown panel endpoint.'],
            [/读取失败|离线/, 'Read failed or the service is offline. Retry reading.'],
          ];
          for (const [pattern, translation] of rules) if (pattern.test(text)) return translation;
        };
        const technicalText = value => {
          const translated = knownText(value);
          if (translated != null) return translated;
          return 'The operation could not be completed. Retry or review the technical details.';
        };
        const rpc = async (endpoint, payload = {}, signal) => {
          const response = await fetch('./api/24pa', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint, payload }), signal });
          if (!response.ok) throw new Error('dsh HTTP ' + response.status);
          const result = await response.json();
          if (!result.ok) {
            const error = new Error(technicalText(result.error.message));
            error.originalMessage = result.error.message;
            if (result.error.code) error.code = result.error.code;
            if (result.error.evidence !== undefined) error.evidence = result.error.evidence;
            throw error;
          }
          return result.value;
        };
        const displayLocale = () => {
          const snapshot = ctx.locale.getSnapshot?.(), active = typeof snapshot === 'string' ? snapshot : snapshot?.active;
          return String(active || 'zh').toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN';
        };
        const date = (value, timeZone) => (value ? new Date(value).toLocaleString(displayLocale(), { timeZone: timeZone || 'Asia/Shanghai', hour12: false }) : L('尚无记录', 'No record yet'));
        const dayText = (value, timeZone) => new Intl.DateTimeFormat(displayLocale(), { timeZone, year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(value));
        const badgeOf = status => badge(t(status) || status, ...(statusStyle[status] || ['neutral', 'info']));
        const fields = items => h('dl', { className: 'pa24-dl' }, items.map(([label, value]) => h('div', { key: String(label), className: 'pa24-field' }, h('dt', null, label), h('dd', null, value ?? L('未配置', 'Not configured')))));
        const sectionHead = (name, title, description, action, tone = 'neutral') => h('div', { className: 'pa24-section-head' }, h('div', null, h('div', { className: 'pa24-section-title' }, h('span', { className: 'pa24-tone-' + tone, style: { color: 'var(--tone)' } }, icon(name)), title && h('h2', null, title)), description && h('p', { className: 'pa24-section-desc' }, description)), action);
        const empty = (name, tone, title, description, actions) => h('div', { className: 'pa24-empty' }, tile(name, tone), h('h3', null, title), h('p', null, description), actions && h('div', { className: 'pa24-row' }, actions));
        const WORKER_IDS = ['memo', 'tasks', 'calendar', 'reminders', 'handwriting', 'digest'];
        const WORKER_NAMES = {
          memo: ['备忘整理', 'Memo'], tasks: ['待办管理', 'Tasks'], calendar: ['日程编排', 'Calendar'],
          reminders: ['事项提醒', 'Reminders'], handwriting: ['手写整理', 'Handwriting'], digest: ['晨报复盘', 'Digest'],
        };
        const roleName = id => WORKER_NAMES[id] ? L(...WORKER_NAMES[id]) : id;
        const ACTIVE_WORK = ['accepted', 'queued', 'running', 'waiting_input'];

        // arch-5: the loading/ready/error triplet behind one hook. Views declare
        // the rpc key, payload and deps; abort-on-unmount and retry come along.
        const useRpc = (key, payload, deps, keepWhileLoading = false) => {
          const [retry, setRetry] = React.useState(0);
          const [view, setView] = React.useState({ status: 'loading', data: null, error: '' });
          React.useEffect(() => {
            const abort = new AbortController();
            setView(old => ({ status:'loading', data:keepWhileLoading ? old.data : null, error:'' }));
            void rpc(key, payload, abort.signal).then(data => {
              if (!abort.signal.aborted) setView({ status: 'ready', data, error: '' });
            }).catch(error => { if (!abort.signal.aborted) setView({ status: 'error', data: null, error: error.originalMessage || error.message }); });
            return () => abort.abort();
          }, [...deps, retry]);
          return [{ ...view, error: technicalText(view.error) }, () => setRetry(v => v + 1)];
        };

        function MemoryHistory({ id, workspace, binding }) {
          const [view, retry] = useRpc('memory.history', { id, workspaceBinding: binding }, [id, workspace.path, binding]);
          if (view.status === 'loading') return h('p', { role: 'status' }, L('正在读取修订…', 'Reading revisions…'));
          if (view.status === 'error') return h('div', { role: 'alert' }, view.error, h('button', { type: 'button', onClick: retry }, L('重试修订读取', 'Retry revisions')));
          if (view.data?.workspaceBinding !== binding) return h('p', { role: 'alert' }, L('工作区已变化，请重新读取。', 'Workspace changed; read again.'));
          const revisions = view.data?.revisions || [];
          return h('div', null, revisions.length ? revisions.map(row => h('details', { key: row.id },
            h('summary', null, L('修订 ', 'Revision ') + row.resultingRevision + ' · ' + date(row.appliedAt, workspace.config?.timeZone || 'Asia/Shanghai')),
            h('p', { className: 'pa24-meta' }, row.reason), h('p', { className: 'pa24-meta' }, row.id + ' · ' + row.appliedBy + ' · ' + (row.undoable ? L('撤销前仍需核对完整字段', 'Undo requires checking all current fields') : L('不可自动撤销', 'Cannot automatically undo'))),
            h('div', { className: 'pa24-memory-revisions' }, h('div', null, h('strong', null, L('修改前', 'Before')), h('pre', null, row.before ? JSON.stringify(row.before, null, 2) : L('无正文', 'No content'))), h('div', null, h('strong', null, L('修改后', 'After')), h('pre', null, row.after ? JSON.stringify(row.after, null, 2) : L('无正文', 'No content')))))) : h('p', { className: 'pa24-meta' }, L('没有可证明的修订快照；当前 JSON 内容仍可查阅。', 'No proven revision snapshots; the current JSON remains available.')));
        }

        function MemoryView({ workspace, binding, openRobot }) {
          const initial = { query: '', category: '', confirmation: '', lifecycle: '', freshness: '', project: '', sourceState: '', conflict: '' };
          const [filters, setFilters] = React.useState(initial), [draft, setDraft] = React.useState(''), [offset, setOffset] = React.useState(0), [tick, setTick] = React.useState(0);
          const [view, setView] = React.useState({ key: '', status: 'loading', data: null, error: '' });
          const [historyId, setHistoryId] = React.useState(null), [maintenance, setMaintenance] = React.useState(null), [instruction, setInstruction] = React.useState(''), [note, setNote] = React.useState('');
          const key = JSON.stringify([workspace.path, binding, filters, offset]);
          React.useEffect(() => {
            const abort = new AbortController();
            setView(previous => ({ key, status: 'loading', data: previous.key === key ? previous.data : null, error: '' }));
            void rpc('memory', { ...filters, offset, workspaceBinding: binding }, abort.signal).then(data => { if (data.workspaceBinding !== binding) throw new Error(L('工作区已变化，请刷新后重试。', 'Workspace changed; refresh and retry.')); if (!abort.signal.aborted) setView({ key, status: 'ready', data, error: '' }); })
              .catch(error => { if (!abort.signal.aborted) setView(previous => ({ key, status: 'error', data: previous.key === key ? previous.data : null, error: error.message })); });
            return () => abort.abort();
          }, [key, tick]);
          const retry = () => setTick(value => value + 1);
          const update = (name, value) => { setFilters(previous => ({ ...previous, [name]: value })); setOffset(0); };
          const search = () => { update('query', draft.trim()); retry(); };
          const clear = () => { setFilters(initial); setDraft(''); setOffset(0); };
          const data = view.key === key ? view.data : null;
          const categories = { preference: L('个人偏好', 'Preference'), fact: L('事实', 'Fact'), project: L('项目', 'Project'), decision: L('决定', 'Decision') };
          const lifeLabels = { active: L('使用中', 'Active'), inactive: L('已停用', 'Inactive'), recycled: L('已回收', 'Recycled') };
          const scopeLabels = { personal: L('个人', 'Personal'), company: L('公司', 'Company'), project: L('项目', 'Project') };
          const freshnessLabels = { current: L('有效期内', 'Within validity'), expired: L('已过期', 'Expired'), upcoming: L('尚未生效', 'Not yet valid') };
          const confirmationLabels = { verified: L('有本人确认依据', 'Owner confirmation recorded'), missing: L('标为确认但缺有效依据', 'Marked confirmed; valid evidence missing'), unverified: L('未确认', 'Unverified') };
          const sourceLabels = { unchecked: L('来源未核验', 'Source not checked'), current: L('来源已核验', 'Source checked'), changed: L('来源已变化', 'Source changed'), unavailable: L('来源不可访问', 'Source unavailable') };
          const conflictLabels = { none: L('无已知冲突', 'No known conflict'), candidate: L('可能冲突，待核对', 'Possible conflict; check needed'), unresolved: L('冲突未解决', 'Unresolved conflict'), resolved: L('冲突已处理', 'Conflict addressed') };
          const button = (name, label, onClick, props = {}) => h('button', { type: 'button', onClick, ...props }, icon(name), label);
          const select = (name, label, values) => h('label', { className: 'pa24-memory-filter' }, label, h('select', { value: filters[name], onChange: event => update(name, event.target.value) }, h('option', { value: '' }, L('全部', 'All')), Object.entries(values).map(([value, text]) => h('option', { key: value, value }, text))));
          const prepare = (record, action = 'edit') => {
            const revision = data?.revision;
            setMaintenance({ record, action, revision }); setNote('');
            const names = { new: ['新建记忆', 'create a memory'], edit: ['修改这条记忆', 'edit this memory'], confirm: ['确认这条记忆的内容', 'confirm this memory’s content'], deactivate: ['停用这条记忆', 'deactivate this memory'], activate: ['重新启用这条记忆', 'reactivate this memory'], delete: ['把这条记忆移入回收', 'move this memory to recycling'], restore: ['恢复这条已回收记忆', 'restore this recycled memory'], purge: ['永久删除这条已回收记忆及可恢复版本', 'permanently delete this recycled memory and its recoverable revisions'], undo: ['撤销我指定的修订', 'undo the revision I specify'] };
            const actionName = L(...names[action]);
            setInstruction(L(`请在本地帮我${actionName}。\n工作区：${workspace.path}\nexpectedRevision=${revision ?? '请先查询'}${record ? `\nid=${record.id}\n当前完整内容：\n${JSON.stringify(record, null, 2)}` : ''}\n${action === 'new' || action === 'edit' ? '我要保存的内容与来源：请填写。' : action === 'confirm' ? '我的明确确认指令：请填写；资料审核通过不代表记忆已确认。' : action === 'undo' ? '需要撤销的修订 ID：请填写；核对完整字段，不能覆盖后续修改。' : '这是我对上述单条记忆的维护指令。'}\n执行前重新读取当前版本；如有冲突先说明，批量变更须先给我预览选择。${action === 'purge' ? '\n仅处理记忆正文与修订副本；原始资料、会话和既有备份另行处理。' : ''}`,
              `Please ${actionName} in my local session.\nWorkspace: ${workspace.path}\nexpectedRevision=${revision ?? 'query first'}${record ? `\nid=${record.id}\nCurrent full content:\n${JSON.stringify(record, null, 2)}` : ''}\n${action === 'new' || action === 'edit' ? 'Content and source to save: please provide.' : action === 'confirm' ? 'My explicit confirmation: please provide; approving material does not confirm this memory.' : action === 'undo' ? 'Revision ID to undo: please provide; check all fields and do not overwrite later changes.' : 'This is my maintenance instruction for the memory above.'}\nRead the current version before acting; explain conflicts first. Preview bulk changes before I choose.${action === 'purge' ? '\nOnly process memory content and revision copies; source material, sessions, and existing backups are handled separately.' : ''}`));
          };
          return h('section', { className: 'pa24-memory-manager' },
            sectionHead('memory', null, L('查阅长期事实与线索；维护由你在本地会话发起。', 'Read long-term facts and clues; initiate maintenance in your local session.'), h('div', { className: 'pa24-row' }, button('refresh', L('刷新记忆', 'Refresh memories'), retry, { disabled: view.status === 'loading', className: 'pa24-quiet' }), button('plus', L('新建记忆', 'New memory'), () => prepare(null, 'new'))), 'neutral'),
            h('div', { className: 'pa24-searchbar' }, h('div', { className: 'pa24-search' }, icon('search'), h('input', { value: draft, placeholder: L('搜索正文、主题或来源…', 'Search content, topic, or source…'), 'aria-label': L('筛选记忆', 'Filter memories'), onChange: event => setDraft(event.target.value), onKeyDown: event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) search(); } })), button('search', L('筛选', 'Filter'), search), button('close', L('清空筛选', 'Clear filters'), clear, { className: 'pa24-quiet' })),
            h('div', { className: 'pa24-memory-filters' }, select('category', L('类别', 'Category'), categories), select('confirmation', L('确认依据', 'Confirmation'), confirmationLabels), select('lifecycle', L('使用状态', 'Lifecycle'), lifeLabels), select('freshness', L('时效', 'Validity'), freshnessLabels), select('conflict', L('冲突', 'Conflict'), conflictLabels), select('sourceState', L('来源核验', 'Source check'), sourceLabels), h('label', { className: 'pa24-memory-filter' }, L('项目名称', 'Project name'), h('input', { value: filters.project, onChange: event => update('project', event.target.value), placeholder: L('精确项目名称', 'Exact project name') }))),
            view.status === 'loading' && h('p', { role: 'status', className: 'pa24-row' }, icon('refresh', { className: 'pa24-spin' }), L('正在读取记忆内容…', 'Reading memories…')),
            view.status === 'error' && h('div', { role: 'alert', className: 'pa24-error' }, h('strong', null, L('记忆读取失败', 'Failed to read memories')), h('p', null, view.error), h('p', null, data ? L('下方为上次读取结果，当前文件尚未核实。', 'The last read is shown below; current content is unverified.') : L('请在本地检查记忆文件后重试；未用空记录替代读取失败。', 'Check the memory file locally, then retry.')), button('refresh', L('重试读取', 'Retry read'), retry)),
            data && h('div', null,
              h('div', { className: 'pa24-result-meta', role: 'status' }, h('span', null, L(`共 ${data.total} 条 · 匹配 ${data.matched} 条`, `${data.total} total · ${data.matched} matched`)), h('span', null, L('记忆版本 ', 'Memory revision ') + data.revision)),
              data.counts && h('p', { className: 'pa24-meta' }, L(`可作当前事实 ${data.counts.facts} · 待核实线索 ${data.counts.clues} · 停用 ${data.counts.inactive} · 回收 ${data.counts.recycled} · 冲突 ${data.counts.conflicts} · 永久删除标记 ${data.counts.permanent}`, `${data.counts.facts} current facts · ${data.counts.clues} clues · ${data.counts.inactive} inactive · ${data.counts.recycled} recycled · ${data.counts.conflicts} conflicts · ${data.counts.permanent} deletion markers`)),
              data.auditWarning && h('p', { role: 'alert' }, data.auditWarning), data.trackedRevision === 'changed' && h('p', { role: 'status' }, L('检测到 JSON 内容与已记录修订不同；显示当前文件，维护前请核对手工修改。', 'The JSON differs from its recorded revision; current file content is shown. Check manual changes before maintenance.')),
              data.total === 0 ? h('div', { className: 'pa24-card' }, empty('memory', 'neutral', L('从「记住这件事」开始', 'Start with “remember this”'), L('当前没有记忆正文。明确告诉本地24私助要记住的内容和来源。', 'No memory content yet. Tell your local 24PA what to remember and its source.'), button('chat', L('告诉24私助我的偏好', 'Tell 24PA my preferences'), () => prepare(null, 'new'), { className: 'pa24-primary' }))) : data.matched === 0 ? h('div', { className: 'pa24-card' }, empty('search', 'neutral', L('没有找到匹配的记忆', 'No matching memories'), L('可以清空筛选，或切换使用状态与时效。', 'Clear filters or change lifecycle and validity.'), button('close', L('查看全部', 'Show all'), clear))) : h('div', { className: 'pa24-memory-list' }, (data.records || []).map(record => {
                const state = record.effective || { lifecycle: record.lifecycle || 'active', freshness: 'current', confirmation: record.status === 'confirmed' ? 'missing' : 'unverified', conflict: 'none', useAs: 'clue', relatedIds: [] };
                return h('article', { key: record.id, className: 'pa24-memory-card' }, h('div', { className: 'pa24-memory-body' },
                  h('div', { className: 'pa24-memory-heading' }, h('div', { className: 'pa24-row' }, badge(categories[record.category] || record.category, 'neutral'), h('h3', null, record.topic || L('未设置主题', 'No topic set'))), badge(lifeLabels[state.lifecycle], state.lifecycle === 'active' ? 'blue' : 'neutral')),
                  h('div', { className: 'pa24-note' }, record.content), h('div', { className: 'pa24-row' }, badge(confirmationLabels[state.confirmation], state.confirmation === 'verified' ? 'blue' : 'amber'), badge(freshnessLabels[state.freshness], state.freshness === 'current' ? 'neutral' : 'amber'), badge(conflictLabels[state.conflict], ['candidate', 'unresolved'].includes(state.conflict) ? 'amber' : 'neutral')),
                  h('p', { className: 'pa24-meta' }, state.useAs === 'fact' ? L('可以作为当前事实；当前指令仍优先。', 'Usable as a current fact; current instructions take precedence.') : state.useAs === 'clue' ? L('仅作线索，关键参数须核实。', 'Clue only; verify important parameters.') : L('不进入当前业务检索。', 'Excluded from current business retrieval.')),
                  fields([[L('来源', 'Source'), record.source], [L('来源版本', 'Source version'), record.sourceVersion || L('未记录', 'Not recorded')], [L('范围', 'Scope'), record.scope ? [scopeLabels[record.scope.kind] || record.scope.kind, record.scope.name].filter(Boolean).join(' · ') : L('个人（旧记录默认）', 'Personal (legacy default)')], [L('确认依据', 'Confirmation evidence'), record.confirmation?.text || L('未记录本人确认依据', 'Owner confirmation evidence not recorded')], [L('来源核验', 'Source check'), sourceLabels[record.sourceCheck?.state || 'unchecked']], [L('有效期', 'Validity'), [record.validFrom || L('未设开始', 'No start'), record.validUntil || L('未设结束', 'No end')].join(' → ')]]),
                  record.sourceCheck?.evidence && h('p', { className: 'pa24-meta' }, record.sourceCheck.evidence + ' · ' + date(record.sourceCheck.checkedAt, workspace.config?.timeZone || 'Asia/Shanghai')), ['changed', 'unavailable'].includes(record.sourceCheck?.state) && h('p', { className: 'pa24-meta' }, L('来源状态需要关注，不代表事实已被推翻。', 'The source needs attention; this does not disprove the fact.')),
                  record.conflict?.reason && h('p', null, record.conflict.reason), state.relatedIds?.length > 0 && h('p', { className: 'pa24-meta' }, L('关联记忆：', 'Related memories: ') + state.relatedIds.join('、')),
                  h('time', { className: 'pa24-meta', dateTime: record.updatedAt }, date(record.updatedAt, workspace.config?.timeZone || 'Asia/Shanghai'))),
                  h('div', { className: 'pa24-memory-footer' }, h('div', { className: 'pa24-row' }, button('chat', L('维护此记忆', 'Manage this memory'), () => prepare(record)), button('clock', historyId === record.id ? L('收起修订', 'Hide revisions') : L('查看修订', 'View revisions'), () => setHistoryId(value => value === record.id ? null : record.id))),
                    h('details', null, h('summary', null, L('修订依据与 JSON', 'Revision basis & JSON')), h('p', { className: 'pa24-meta' }, L('修订依据：', 'Reason: ') + record.reason), h('p', { className: 'pa24-meta' }, L('修改会话：', 'Updated by: ') + record.updatedBy), h('pre', null, JSON.stringify(record, null, 2))), historyId === record.id && h(MemoryHistory, { id: record.id, workspace, binding })));
              })),
              data.matched > data.limit && h('nav', { className: 'pa24-page-nav', 'aria-label': L('记忆分页', 'Memory pagination') }, button('chevron', L('上一页', 'Previous'), () => setOffset(Math.max(0, data.offset - data.limit)), { disabled: data.offset === 0 }), h('span', null, `${Math.floor(data.offset / data.limit) + 1} / ${Math.ceil(data.matched / data.limit)}`), button('chevron', L('下一页', 'Next'), () => setOffset(data.offset + data.limit), { disabled: data.offset + data.limit >= data.matched }))),
            maintenance && h('section', { className: 'pa24-card', 'aria-label': L('记忆维护指令', 'Memory maintenance instruction') }, h('h3', null, L('在本地会话维护', 'Maintain in your local session')),
              maintenance.record && h('label', { className: 'pa24-memory-filter' }, L('维护操作', 'Maintenance action'), h('select', { value: maintenance.action, onChange: event => prepare(maintenance.record, event.target.value) }, Object.entries({ edit: L('修改', 'Edit'), confirm: L('确认内容', 'Confirm content'), ...(maintenance.record.lifecycle === 'recycled' ? { restore: L('恢复', 'Restore'), purge: L('永久删除', 'Permanently delete') } : { deactivate: L('停用', 'Deactivate'), activate: L('启用', 'Activate'), delete: L('移入回收', 'Recycle') }), undo: L('撤销指定修订', 'Undo a revision') }).map(([value, label]) => h('option', { key: value, value }, label)))),
              h('p', { className: 'pa24-meta' }, L('检查下方内容后复制到本地会话。页面不会替你提交修改。', 'Review and copy this into your local session; the page does not submit changes.')), h('textarea', { rows: 10, 'aria-label': L('记忆对话内容', 'Memory chat draft'), value: instruction, onChange: event => setInstruction(event.target.value) }),
              h('div', { className: 'pa24-row' }, button('chat', L('复制并打开本地对话', 'Copy and open local chat'), async () => { try { await navigator.clipboard.writeText(instruction); await openRobot(); setNote(L('已复制，请粘贴核对后发送。', 'Copied. Paste, review, and send.')); } catch (error) { setNote(L('复制或打开失败，请手动复制内容。', 'Copy or open failed; copy the content manually.') + ' ' + error.message); } }), button('close', L('关闭维护指令', 'Close instruction'), () => setMaintenance(null))), note && h('p', { role: 'status' }, note)),
            h('details', null, h('summary', null, L('存储位置与维护方式', 'Storage & maintenance')), h('p', { className: 'pa24-meta' }, (workspace.path || '') + '/.24pa/memory.json'), h('p', { className: 'pa24-meta' }, L('仅本地维护；批量先预览，撤销形成新修订。回收可以恢复，永久删除清除正文与可恢复版本并留下无正文标记；原资料、会话和备份分别处理。', 'Local maintenance only. Preview batches; undo creates a new revision. Recycling is reversible; permanent deletion removes content and recoverable revisions, leaving a deletion marker. Source material, sessions, and backups are handled separately.'))));
        }

        const materialEditors = new Map();
        const materialStatus = value => ({ collecting: ['收集中', 'Collecting'], collected: ['草稿待发布', 'Draft'], awaiting_review: ['待审核', 'Pending review'], pending_review: ['待审核', 'Pending review'], approved: ['已审核', 'Approved'], returned: ['已退回', 'Returned'], needs_rereview: ['需重新审核', 'Needs review'], stale: ['已失效', 'Stale'], superseded: ['历史版本', 'Historical'] }[value] || [value, value]);
        const MATERIAL_TABS = [['original','原稿与来源','Originals & source'],['recognition','识别结果','Recognition'],['draft','编辑草稿','Edit draft'],['version','冻结版本','Frozen version'],['actions','候选行动','Candidate actions']];
        const materialTime = (value, zone) => {
          if (!zone || !/(?:Z|[+-]\d\d:\d\d)$/.test(value || '') || !Number.isFinite(Date.parse(value))) return value;
          return h('time', { dateTime: value }, date(value, zone), h('small', { className: 'pa24-meta' }, ' · ' + value));
        };
        const materialParameters = c => fields([
          [L('行动', 'Action'), c.summary], [L('来源原话', 'Source quote'), c.sourceQuote],
          [L('截止日期', 'Due date'), materialTime(c.due, c.timeZone)], [L('日程开始', 'Event start'), materialTime(c.start, c.timeZone)], [L('日程结束', 'Event end'), materialTime(c.end, c.timeZone)],
          [L('目标来源', 'Target source'), c.sourceId], [L('公司', 'Company'), c.company], [L('项目', 'Project'), c.project],
          [L('负责人', 'Assignees'), c.assigneeIds?.length ? c.assigneeIds.join(L('、', ', ')) : c.start || c.end ? undefined : L('本人', 'Owner')],
          [L('待确认项', 'Uncertainties'), c.unknowns?.length ? c.unknowns.join(L('；', ', ')) : undefined],
        ].filter(([, value]) => value !== undefined && value !== null && value !== ''));
        const materialType = (kind, type) => kind === 'meeting-minutes' ? L('会议纪要', 'Meeting minutes')
          : ({ images: L('手写原稿', 'Handwriting'), transcript: L('听记转写', 'QwenNote transcript'), minutes: L('听记纪要', 'QwenNote summary'), 'quick-note': L('速记', 'Quick note') })[type] || type;
        const materialPlatform = name => ({ feishu: L('飞书', 'Feishu'), wecom: L('企业微信', 'WeCom') })[name] || name;
        const materialMissing = items => items?.length > 0 && h('ul', { className: 'pa24-material-gaps' },
          items.map((text, i) => h('li', { key: i }, /^缺少当前主人对该版本、该候选/.test(text) ? L('这项行动需要你单独确认。', 'This action needs your confirmation.') : knownText(text) || L('请核对该项依据。', 'Check the evidence for this item.'))));
        const reviewScopeLabel = scope => scope === 'body' ? L('仅正文，不含候选行动', 'Body only, excluding candidate actions')
          : scope === 'bodyAndCandidates' ? L('正文和候选行动', 'Body and candidate actions')
          : L('审核范围未记录', 'Review scope not recorded');
        const materialReview = (version, detail) => {
          const decision = detail.decisions.find(d => d.version_id === version.id);
          return h('div', { className: 'pa24-row' }, badge('v' + version.version + ' · ' + L(...materialStatus(version.status)), version.status === 'approved' ? 'blue' : 'amber', version.status === 'approved' ? 'check' : 'clock'),
            decision && h('span', null, L('审核范围 · ', 'Review scope · ') + reviewScopeLabel(decision.scope)),
            decision && h('span', { className: 'pa24-meta' }, (decision.decision === 'approve' ? L('批准于 ', 'Approved on ') : L('退回于 ', 'Returned on ')) + date(decision.decided_at, detail.candidates?.[0]?.facts.timeZone)));
        };
        const proposalView = proposal => proposal && h('section', { className: 'pa24-note' },
          h('p', null, L('原对象未修改。请先核对已有回执。', 'The original object is unchanged. Check its existing receipt first.')),
          proposal.previous && h('section', null, h('h5', null, L('原参数', 'Previous parameters')), materialParameters(proposal.previous)),
          h('section', null, h('h5', null, L('建议参数（需另行授权）', 'Proposed parameters (separate authorization required)')), materialParameters(proposal.proposed)));
        const verifiedReceipt = receipt => receipt?.status === 'succeeded' && typeof receipt.nativeId === 'string' && !!receipt.nativeId.trim();
        const operationStatus = receipt => ({ succeeded: verifiedReceipt(receipt) ? L('已成功', 'Succeeded') : L('历史操作已记录，原对象待核对', 'Past operation recorded. Verify the original object.'), failed: L('执行失败', 'Failed'), unknown: L('结果待核对', 'Result needs verification'), running: L('处理中', 'Running'), staged: L('已登记', 'Recorded') })[receipt?.status] || L('尚无可核对的结果', 'No verified result yet');
        function LegacyMaterialActions({ detail, busy, dirty, perform }) {
          const [selection, setSelection] = React.useState([]), [instruction, setInstruction] = React.useState('');
          const version = detail.selected;
          const candidates = version?.content?.derivedStatus === 'ready' ? version.content.candidates || [] : [];
          const disabled = busy || dirty || version?.status !== 'approved' || version.id !== detail.versions.at(-1)?.id;
          return h(React.Fragment, null, h('h3', null, L('冻结版本的候选行动', 'Candidate actions from the frozen version')),
            h('p', null, L('仅当前已审且内容仍一致的版本可执行。旧对象保留关联，变化先形成建议。', 'Only the current approved, unchanged version can execute. Existing objects remain linked. Changes become proposals.')),
            candidates.length ? candidates.map((candidate, index) => {
              const id = candidate.id || `legacy-${version.version}-${index}`;
              return h('article', { key: id, className: 'pa24-job' },
                h('label', { className: 'pa24-material-field' }, h('span', null, candidate.summary),
                  h('input', { type: 'checkbox', disabled, checked: selection.includes(id),
                    onChange: e => setSelection(e.target.checked ? [...selection, id] : selection.filter(x => x !== id)) })),
                !candidate.sourceQuote && h('p', { className: 'pa24-note' }, L('来源原话未单列，请核对正文。', 'Source quote is not separate. Check the body.')),
                materialParameters(candidate),
                h('details', null, h('summary', null, L('完整候选字段', 'Full candidate fields')), h('pre', { className: 'pa24-material-text' }, JSON.stringify(candidate, null, 2))));
            }) : h('p', null, L('没有可执行的同源候选，请整理草稿并发布审核。', 'No proven candidate actions. Edit and publish a draft.')),
            h('label', { className: 'pa24-material-field' }, h('span', null, L('本次明确授权', 'Authorization for this action')),
              h('textarea', { value: instruction, rows: 3, disabled, onChange: e => setInstruction(e.target.value),
                placeholder: L('例如：按以上最终参数执行选中的行动', 'Execute the selected actions with the shown parameters') })),
            h('button', { type: 'button', disabled: disabled || !selection.length || !instruction.trim(),
              onClick: () => perform('adopt_actions', { versionId: version.id, candidateIds: selection, instruction }) }, icon('check'), L('授权执行所选行动', 'Authorize selected actions')));
        }
        function MaterialActions({ detail, busy, dirty, perform, legacy }) {
          const [pending, setPending] = React.useState(null);
          const { selected: version, candidates = [], note } = detail;
          const current = version && version.id === detail.versions.at(-1)?.id;
          const decision = version && detail.decisions.find(d => d.version_id === version.id);
          const history = detail.actions.length > 0 && h('section', null, h('h3', null, L('已有对象与执行回执', 'Linked objects and receipts')),
            detail.actions.map(link => {
              const receipt = candidates.find(c => c.ref.versionId === link.version_id && c.ref.id === link.candidate_id
                && c.facts.receipt?.operationId === link.operation_id)?.facts.receipt;
              return h('details', { key: link.operation_id },
                h('summary', null, link.parameters.summary + ' · ' + operationStatus(receipt || link.operation)),
                fields([[L('授权版本', 'Authorized version'), link.version_id], [L('候选编号', 'Candidate ID'), link.candidate_id], [L('操作编号', 'Operation ID'), link.operation_id],
                  ...(verifiedReceipt(receipt) ? [[L('平台编号', 'Platform ID'), receipt.nativeId]] : [])]),
                materialParameters(link.parameters));
            }));
          if (legacy) return h(React.Fragment, null, h(LegacyMaterialActions, { detail, busy, dirty, perform }), history);
          const values = facts => h(React.Fragment, null,
            materialParameters({ ...facts.parameters, timeZone: facts.timeZone, sourceQuote: facts.sourceQuote, unknowns: facts.unknowns }),
            fields([[L('时区', 'Time zone'), facts.timeZone], [L('办理位置', 'Destination'), facts.target
              ? [materialPlatform(facts.target.platform), facts.target.source, facts.target.resource].join(' · ') : L('尚未核实', 'Unverified')]]));
          const preview = ({ ref, facts, missing }, index) => {
            const event = !!(facts.parameters.start || facts.parameters.end), receipt = facts.receipt;
            const valid = !facts.unknowns?.length && (!event || (facts.parameters.start && facts.parameters.end && !facts.parameters.due && !facts.parameters.assigneeIds?.length));
            const eligible = current && valid && decision?.decision === 'approve' && decision.scope === 'bodyAndCandidates' && version.status === 'approved' && facts.current && facts.approved && facts.scope === 'bodyAndCandidates'
              && !dirty && !facts.authorized && !receipt && !facts.changeProposal && ref.kind === 'candidateAction' && ref.noteId === note.id && ref.versionId === version.id;
            const canConfirm = eligible && facts.executable && facts.timeZone && !facts.needsTargetCheck && facts.target?.platform && facts.target.source && facts.target.resource && facts.parametersFingerprint;
            const title = L('候选 ', 'Candidate ') + (index + 1) + ' · ' + (event ? L('创建日程', 'Create event') : L('创建待办', 'Create task'));
            const close = () => setPending(null);
            return h('article', { key: ref.id + '-' + index, className: 'pa24-job pa24-candidate' },
              h('div', { className: 'pa24-row pa24-between' }, h('h3', null, title),
                facts.authorized ? badge(L('已单独授权', 'Authorized separately'), 'blue', 'shield') : badge(L('未授权', 'Not authorized'), 'amber', 'clock')),
              values(facts), proposalView(facts.changeProposal),
              receipt && h('p', { className: 'pa24-note' }, L('原操作回执 ', 'Original receipt '), badge(operationStatus(receipt), verifiedReceipt(receipt) ? 'blue' : 'amber', verifiedReceipt(receipt) ? 'check' : 'info'),
                verifiedReceipt(receipt) && ' · ' + (event ? L('日程编号 ', 'Event ID ') : L('待办编号 ', 'Task ID ')) + receipt.nativeId),
              materialMissing(missing),
              h('details', null, h('summary', null, L('候选编号与依据', 'Candidate ID and evidence')),
                fields([[L('候选编号', 'Candidate ID'), ref.id], [L('版本编号', 'Version ID'), ref.versionId], [L('操作编号', 'Operation ID'), receipt?.operationId]].filter(([, value]) => value))),
              eligible && facts.needsTargetCheck && h('button', { type: 'button', disabled: busy, onClick: () => perform('check_target', { versionId: version.id, candidateId: ref.id }) },
                icon('search'), L('核对办理位置', 'Check destination')),
              canConfirm && h('button', { type: 'button', 'aria-haspopup': 'dialog', disabled: busy, onClick: () => setPending(ref.id) },
                icon('shield'), L('核对这一项', 'Review this action')),
              canConfirm && pending === ref.id && h(HistoryDrawer, { title, subtitle: note.title + ' · v' + version.version, onClose: close }, () =>
                h('section', { className: 'pa24-card' }, materialReview(version, detail), values(facts),
                  h('p', { className: 'pa24-note' }, L('仅按以上内容和位置办理这一项。其他候选和记忆不受影响。', 'Only this action will be performed with these details and destination. Other candidates and memory stay unchanged.')),
                  h('div', { className: 'pa24-row' },
                    h('button', { type: 'button', onClick: close }, L('取消', 'Cancel')),
                    h('button', { type: 'button', disabled: busy, onClick: () => {
                      close();
                      perform('executeCandidate', { ref, params: { requestId: crypto.randomUUID(), authorization: {
                        confirmed: true, noteId: note.id, versionId: version.id, candidateId: ref.id, parametersFingerprint: facts.parametersFingerprint,
                        instruction: L('本人确认仅执行所选候选及显示的最终参数与目标', 'I authorize only this candidate with the displayed final parameters and destination'),
                      } } });
                    } }, icon('check'), event ? L('确认创建这项日程', 'Confirm event creation') : L('确认创建这项待办', 'Confirm task creation'))))));
          };
          return h(React.Fragment, null, version && materialReview(version, detail),
            h('p', { className: 'pa24-meta' }, L('批准内容后，仍需单独确认每项行动。记忆另行确认。', 'Review approval covers content. Each action and any memory change require separate confirmation.')),
            dirty && h('p', { className: 'pa24-note' }, L('草稿有未保存修改。保存并重新发布审核后再办理。', 'The draft has unsaved changes. Save and publish it for review first.')),
            candidates.length ? candidates.map(preview) : h('p', null, L('没有可核实的候选行动。请核对草稿和审核范围。', 'No verified candidates. Check the draft and review scope.')),
            history);
        }
        function MeetingPicker({ binding, timeZone, onClose, onBind }) {
          const [day, setDay] = React.useState(() => calendarDay(new Date(), timeZone)), [offset, setOffset] = React.useState(0);
          const [choice, select] = React.useState(null), limit = 20;
          const [view, retry] = useRpc('calendar', { workspaceBinding: binding, date: day, period: 'day', offset, limit, refresh: false }, [binding, day, offset]);
          const data = view.data?.workspaceBinding === binding ? view.data : null;
          const page = next => { select(null); setOffset(next); };
          return h(HistoryDrawer, { title: L('关联到一场会议', 'Link a meeting'), subtitle: L('从已保存的日程中选择一个来源。需要新记录时，请先到日程页核验。', 'Choose one source from saved events. Verify calendars first if an event is missing.'), onClose }, () =>
            h(React.Fragment, null,
              h('label', { className: 'pa24-material-field' }, L('会议日期', 'Meeting date') + ' · ' + timeZone,
                h('input', { type: 'date', value: day, onChange: e => { if (e.target.value) { setDay(e.target.value); page(0); } } })),
              view.status === 'loading' ? h('p', { role: 'status' }, L('正在读取已保存日程…', 'Reading saved events…'))
                : !Array.isArray(data?.events) ? h('div', { role: 'alert' }, view.error || L('日程归属已变化。', 'Calendar ownership changed.'),
                  h('button', { type: 'button', onClick: retry }, L('重试读取', 'Retry read')))
                : h(React.Fragment, null,
                  !data.complete && h('p', { className: 'pa24-meta' }, L('日历来源核验不完整，可能缺少部分会议。', 'Calendar coverage is incomplete. Some events may be missing.')),
                  !data.events.length && h('p', null, L('当天没有可选的已保存日程。', 'No saved events available for this date.')),
                  data.events.map(event => event.locations.map(location => h('label', { className: 'pa24-note pa24-row', key: location.sourceId },
                    h('input', { type: 'radio', name: 'pa24-meeting', checked: choice?.location === location, onChange: () => select({ event, location }) }),
                    h('span', null, event.summary, h('br'), date(event.start, timeZone) + ' · ' + materialPlatform(location.platform) + ' · ' + location.sourceName + ' · ' + location.locator.eventId)))),
                  h('div', { className: 'pa24-row' },
                    offset > 0 && h('button', { type: 'button', onClick: () => page(offset - limit) }, L('上一页', 'Previous')),
                    data.hasMore && h('button', { type: 'button', onClick: () => page(offset + limit) }, L('下一页', 'Next'))),
                  h('p', { className: 'pa24-note' }, L('关联会更新草稿修订，需重新发布和审核。', 'Linking revises this draft. Publish it again for review.')),
                  h('button', { type: 'button', disabled: !choice, onClick: () => onBind(choice.event.objectId, choice.location.sourceId) }, icon('check'), L('确认关联', 'Confirm link')))));
        }
        function MaterialSource({ detail, meeting, timeZone, busy, choose, bindMeeting, children }) {
          const [picking, setPicking] = React.useState(false);
          const { material, note, sourceText } = detail, { source } = material;
          const event = meeting?.event;
          const image = source.kind === 'handwriting';
          return h('section', { className: 'pa24-card pa24-material-source' },
            h('h3', null, materialType(source.kind, source.type)),
            fields([[L('来源标题', 'Source title'), source.title],
              [L('会议日程', 'Meeting'), event && event.title + ' · ' + event.source],
              [L('核实时间', 'Checked on'), event?.observedAt && date(event.observedAt, timeZone)],
              [L('读取时间', 'Read on'), source.readAt && date(source.readAt, timeZone)]].filter(([, value]) => value)),
            h('details', null, h('summary', null, L('资料与原始编号', 'Material and original IDs')),
              fields([[L('资料编号', 'Material ID'), note.id], [L('日程编号', 'Event ID'), event?.id],
                [L('纪要编号', 'Minutes ID'), meeting?.minutesId || source.minutesId], [L('听记编号', 'Recording ID'), meeting?.recordingId || source.recordingId],
                [L('备忘编号', 'Memo ID'), source.memoId], [L('原文档修订', 'Document revision'), source.memoRevision]].filter(([, value]) => value))),
            materialMissing(meeting?.missing),
            meeting?.related?.length > 0 && h('section', null, h('h3', null, L('同场会议的资料', 'Related materials')),
              meeting.related.map(row => h('button', { key: row.noteId, type: 'button', disabled: busy, onClick: () => choose(row.noteId) }, icon('note'), row.title + ' · ' + row.noteId))),
            bindMeeting && h('button', { type: 'button', disabled: busy, onClick: () => setPicking(true), 'aria-haspopup': 'dialog' }, icon('calendarRange'), event ? L('更改关联日程', 'Change linked event') : L('关联会议日程', 'Link meeting event')),
            picking && bindMeeting && h(MeetingPicker, { binding: detail.workspaceBinding, timeZone, onClose: () => setPicking(false), onBind: (objectId, sourceId) => { setPicking(false); bindMeeting(objectId, sourceId); } }),
            h('h3', null, image ? L('保存的原稿', 'Saved originals') : L('来源原文', 'Source text')),
            image ? children : h('pre', { className: 'pa24-material-text' }, sourceText || L('没有可核实的来源原文。', 'No verified source text.')));
        }
        const materialObjectLink = value => {
          const url = value?.url || value?.docUrl || value?.receipt?.url || value?.receipt?.docUrl;
          return /^https?:\/\//.test(url || '') && h('a', { className: 'pa24-link-button', href: url, target: '_blank', rel: 'noreferrer' }, icon('external'), L('打开原对象', 'Open original object'));
        };
        function MaterialValue({ value }) {
          if (value === null || value === undefined || (Array.isArray(value) && !value.length)) return h('span', null, L('未设置', 'Not set'));
          if (Array.isArray(value)) return h('ol', null, value.map((entry, index) => h('li', { key: index }, h(MaterialValue, { value: entry }))));
          if (typeof value === 'object') {
            const labels = { pageNo: ['页码','Page'], transcript: ['转写','Transcript'], kind: ['类型','Type'], quote: ['原话','Quote'], certainty: ['定位依据','Location basis'], region: ['原稿区域','Original region'], note: ['疑点说明','Doubt'], description: ['说明','Description'], original: ['日期原话','Original date phrase'], interpretation: ['日期解释','Date interpretation'], x: ['横坐标','X'], y: ['纵坐标','Y'], w: ['宽度','Width'], h: ['高度','Height'] };
            return fields(Object.entries(value).filter(([key]) => key !== 'id').map(([key, entry]) => [labels[key] ? L(...labels[key]) : key, h(MaterialValue, { value: entry })]));
          }
          return h('pre', { className: 'pa24-material-text' }, String(value));
        }
        const materialReceipt = value => { if (typeof value !== 'string') return value; try { return JSON.parse(value); } catch { return value; } };
        function materialInput(raw) {
          const input = materialReceipt(raw);
          if (!input || typeof input !== 'object') return null;
          return h('details', null, h('summary', null, L('当次资料操作输入', 'Material action input')),
            fields([[L('资料编号', 'Material ID'), input.noteId], [L('草稿修订', 'Draft revision'), input.expectedRevision],
              [L('版本编号', 'Version ID'), input.versionId], [L('候选编号', 'Candidate ID'), input.candidateIds?.join(', ')]].filter(([, v]) => v != null)));
        }
        // Older run records can contain the original authorization, session
        // and source identity. Limit the expandable receipt to business fields.
        const receiptFields = ({ noteId, versionId, version, candidateId, operationId, workId, runId, kind, index, status, ok, message, error, executed, failed, reused, guid, eventId, nativeId, url, docUrl }) =>
          ({ noteId, versionId, version, candidateId, operationId, workId, runId, kind, index, status, ok, message, error, executed, failed, reused, guid, eventId, nativeId, url, docUrl });
        function MaterialFeedback({ value }) {
          if (typeof value === 'string') return h('p', { role: 'status', className: 'pa24-note' }, technicalText(value));
          if (!value) return null;
          return h('section', { className: 'pa24-note', 'aria-label': L('资料操作结果', 'Material action result') },
            h('p', { role: value.error ? 'alert' : 'status' }, technicalText(value.message || value.error) || L('操作已返回，详见结果。', 'Action returned; see the result.')), materialObjectLink(value),
            (value.results || []).map((row, index) => h('article', { key: index }, h('h4', null, L('候选 ', 'Candidate ') + ((row.index ?? index) + 1)),
              h('p', null, technicalText(row.error || row.message) || (row.changeProposal ? L('仅提出变更建议，尚未修改原对象。', 'Change proposed; original object unchanged.') : row.ok ? operationStatus({ status: 'succeeded', nativeId: row.nativeId || row.eventId || row.guid || row.receipt?.eventId || row.receipt?.guid }) : L('请核对回执。', 'Check the receipt.'))),
              materialObjectLink(row), proposalView(row.changeProposal))),
            h('details', null, h('summary', null, L('操作回执详情', 'Receipt details')), h('pre', { className: 'pa24-material-text' }, JSON.stringify({ ...receiptFields(value), results: value.results?.map(receiptFields) }, null, 2))));
        }
        function ReviewView({ workspace, binding, openRobot, offline }) {
          const [query, setQuery] = React.useState(''), [status, setStatus] = React.useState('pending'), [offset, setOffset] = React.useState(0);
          const [list, setList] = React.useState({ data: null, key: '', error: '', busy: false }), [selected, setSelected] = React.useState(''), [versionId, setVersionId] = React.useState('');
          const [detail, setDetail] = React.useState(null), [detailError, setDetailError] = React.useState(''), [tick, setTick] = React.useState(0), [busy, setBusy] = React.useState(false), [feedback, setFeedback] = React.useState('');
          const [mode, setMode] = React.useState('draft'), [image, setImage] = React.useState(null), [imageError, setImageError] = React.useState(''), [preview, setPreview] = React.useState(false), [confirmed, setConfirmed] = React.useState(false);
          const [editTick, redraw] = React.useState(0);
          const epoch = React.useRef(0), detailEpoch = React.useRef(0), mounted = React.useRef(true);
          React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
          const limit = 20, key = JSON.stringify([binding, query, status, offset]);
          const editorKey = binding + ':' + selected, editor = materialEditors.get(editorKey);
          const button = (name, label, action, props = {}) => h('button', { type: 'button', onClick: action, ...props, disabled: busy || offline || props.disabled }, icon(name), label);
          const refresh = () => { setTick(v => v + 1); setFeedback(''); };
          React.useEffect(() => {
            const abort = new AbortController(), seq = ++epoch.current;
            if (offline) return;
            setList(old => ({ data: old.key === key ? old.data : null, key, error: '', busy: true }));
            rpc('materials', { workspaceBinding: binding, query, status, offset, limit }, abort.signal).then(data => {
              if (abort.signal.aborted || seq !== epoch.current) return;
              if (data.workspaceBinding !== binding || !Array.isArray(data.items)) throw new Error(L('资料响应与工作区不符。', 'Material response does not match this workspace.'));
              setList({ data, key, error: '', busy: false });
            }).catch(e => { if (!abort.signal.aborted && seq === epoch.current) {
              setList(old => ({ ...old, data: /权限|撤销|归属|工作区.*变化|身份|已失效|无权|拒绝|HTTP 40[13]/.test(e.originalMessage || e.message) ? null : old.data, error: e.originalMessage || e.message, busy: false }));
            } });
            return () => abort.abort();
          }, [key, tick, offline]);
          React.useEffect(() => {
            const abort = new AbortController(), seq = ++detailEpoch.current;
            setDetail(null); setImage(null); setImageError(''); setDetailError(''); setPreview(false); setConfirmed(false);
            if (offline || !selected) return;
            rpc('materials', { workspaceBinding: binding, kind: 'detail', noteId: selected, ...(versionId ? { versionId } : {}) }, abort.signal).then(data => {
              if (abort.signal.aborted || seq !== detailEpoch.current) return;
              if (data.workspaceBinding !== binding || data.note?.id !== selected || (versionId && data.selected?.id !== versionId)) throw new Error(L('资料归属已变化，请重新选择。', 'Material ownership changed. Select it again.'));
              const old = materialEditors.get(editorKey);
              if (!old?.dirty) materialEditors.set(editorKey, { draft: data.material.draft, revision: data.material.revision, dirty: false });
              setDetail(data);
            }).catch(e => { if (!abort.signal.aborted && seq === detailEpoch.current) setDetailError(e.originalMessage || e.message); });
            return () => abort.abort();
          }, [binding, selected, versionId, tick, offline]);
          const choose = id => { setSelected(id); setVersionId(''); setFeedback(''); };
          const filter = (setter, value) => { choose(''); setter(value); setOffset(0); };
          const updateDraft = patch => { if (!editor) return; materialEditors.set(editorKey, { ...editor, draft: { ...editor.draft, ...patch }, dirty: true }); setPreview(false); setConfirmed(false); redraw(editTick + 1); };
          const perform = async (action, payload = {}) => {
            if (busy || offline) return;
            const seq = detailEpoch.current, id = selected; setBusy(true); setFeedback('');
            try {
              const value = await rpc('action', action === 'executeCandidate'
                ? { type: 'ontology.act', action, workspaceBinding: binding, ...payload }
                : { type: 'material.change', action, workspaceBinding: binding, noteId: id, requestId: crypto.randomUUID(), ...payload });
              if (!mounted.current || seq !== detailEpoch.current || selected !== id) return;
              if (action === 'save_draft') { const old = materialEditors.get(editorKey); materialEditors.set(editorKey, { ...old, dirty: false, revision: value.revision }); }
              if (action === 'link_meeting') setFeedback(L('已更新草稿关联，请重新发布审核。', 'Draft link saved. Publish it again for review.'));
              else if (action === 'check_target') setFeedback(L('已核对办理位置，请检查详情后再确认。', 'Destination checked. Review the details before confirming.'));
              else if (action === 'executeCandidate') setFeedback(verifiedReceipt(value)
                ? L('已取得平台回执，编号 ', 'Platform receipt received. ID ') + value.nativeId : L('结果待核对，请勿重复创建。', 'Check the receipt before retrying.'));
              else setFeedback(value);
              if (action === 'publish_draft') setVersionId('');
              setTick(v => v + 1);
            } catch (e) {
              if (mounted.current && seq === detailEpoch.current) {
                setFeedback({ error: e.originalMessage || e.message });
                if (['check_target', 'executeCandidate', 'link_meeting'].includes(action)) setTick(v => v + 1);
              }
            }
            finally { if (mounted.current) setBusy(false); }
          };
          const field = (label, control) => h('label', { key: label, className: 'pa24-material-field' }, h('span', null, label), control);
          const input = (key, label, multiline = false) => field(label, h(multiline ? 'textarea' : 'input', { value: editor?.draft[key] ?? '', rows: multiline ? key === 'transcript' ? 14 : 4 : undefined, disabled: busy, onChange: e => updateDraft({ [key]: e.target.value }) }));
          const diffNames = { title: L('标题', 'Title'), transcript: L('正文', 'Body'), summary: L('摘要', 'Summary'), pageOrder: L('原稿页序', 'Original page order'), pages: L('逐页转写', 'Page transcripts'), doubts: L('定位疑点', 'Doubt locations'), unknowns: L('待确认项', 'Uncertainties'), suggestions: L('AI 建议', 'AI suggestions'), relativeDates: L('日期依据', 'Date basis'), diagrams: L('图示说明', 'Diagram notes') };
          const diffView = data => data && h('div', { className: 'pa24-note', 'aria-label': L('发布差异', 'Publication changes') }, h('p', null, L('与最新冻结版本比较：', 'Compared with the latest frozen version: ') + (data.fields.map(key => diffNames[key] || key).join(L('、', ', ')) || L('正文与页序未变化', 'Body and page order unchanged'))),
            (data.fieldChanges || []).map(change => h('section', { key: change.field }, h('h4', null, diffNames[change.field] || change.field),
              h('h5', null, L('发布前', 'Before')), h(MaterialValue, { value: change.before }), h('h5', null, L('发布后', 'After')), h(MaterialValue, { value: change.after }))),
            data.candidates.filter(c => c.change !== 'unchanged').map(c => h('section', { key: c.id }, h('h4', null, (c.change === 'added' ? L('新增候选：', 'New candidate: ') : L('变更候选：', 'Changed candidate: ')) + c.summary),
              c.before && h(React.Fragment, null, h('h5', null, L('发布前参数', 'Previous parameters')), materialParameters(c.before)), c.after && h(React.Fragment, null, h('h5', null, L('发布后参数', 'New parameters')), materialParameters(c.after)))),
            data.reordered && h('p', null, L('候选行动顺序已调整，关联标识保留。', 'Candidate order changed; identities are preserved.')),
            data.removed.map(c => h('section', { key: c.id }, h('h4', null, L('移除候选（不会删除外部对象）：', 'Removed candidate (external object remains): ') + c.summary), c.before && materialParameters(c.before))));
          const detailReady = !offline && detail?.note.id === selected && (!versionId || detail.selected?.id === versionId) && editor;
          const version = detailReady ? detail.selected : null;
          const legacy = detailReady && detail.legacyActions === true && workspace.config?.storage === 'postgres';
          const frozen = version && (mode === 'version' || mode === 'actions');
          const originalView = detailReady && h(MaterialSource, { detail, meeting: frozen ? detail.frozenMeeting : detail.meeting, timeZone: workspace.config?.timeZone || 'Asia/Shanghai', busy, choose,
            bindMeeting: !frozen && !legacy && !editor.dirty && !versionId && detail.meeting && (editor.revision > 0 || detail.pages.some(page => page.status === 'saved')) && ((objectId, sourceId) => perform('link_meeting', {
              objectId, sourceId, confirmed: true, expectedRevision: editor.revision,
            })) },
            h(React.Fragment, null, h('div', { className: 'pa24-row' }, detail.pages.map(page => button('image', L('第 ' + page.pageNo + ' 页', 'Page ' + page.pageNo), async () => {
                const seq = detailEpoch.current; setImageError('');
                try { const data = await rpc('materials', { kind: 'original', noteId: selected, pageNo: page.pageNo, workspaceBinding: binding }); if (seq === detailEpoch.current && mounted.current) { if (data.workspaceBinding !== binding || data.pageNo !== page.pageNo) throw new Error(L('原稿归属已变化。', 'Original changed.')); setImage(data); } }
                catch (e) { if (seq === detailEpoch.current && mounted.current) setImageError(e.message); }
              }, { key: page.pageNo, disabled: page.status !== 'saved' || busy }))), imageError && h('p', { role: 'alert', className: 'pa24-error' }, imageError), image && h('img', { src: image.data, alt: L('已核验原稿第 ' + image.pageNo + ' 页', 'Verified original page ' + image.pageNo), className: 'pa24-original' }), !image && h('p', { className: 'pa24-meta' }, L('选择页码读取已保存原稿；显示前核对原件摘要。', 'Choose a page to read the saved original; its digest is checked first.'))));
          return h('section', { className: 'pa24-materials' },
            sectionHead('pen', null, L('对照原稿、识别结果、草稿和冻结版本。保存与发布分开，批准或退回仍在飞书。', 'Compare originals, recognition, drafts, and frozen versions. Save and publish separately; approve or return in Feishu.'), button('refresh', L('刷新资料', 'Refresh materials'), refresh, { disabled: busy || list.busy }), 'danger'),
            list.data && capKpi([[list.data.counts.awaiting_review || 0, L('待审笔记', 'Pending notes')], [list.data.counts.returned || 0, L('退回笔记', 'Returned notes')], [list.data.counts.needs_rereview || 0, L('需重审笔记', 'Notes needing review')], [list.data.counts.verificationUnknown || 0, L('核验异常', 'Verification errors')]]),
            h('div', { className: 'pa24-source-fields' }, field(L('标题或资料编号', 'Title or material ID'), h('input', { value: query, disabled: busy || offline, onChange: e => filter(setQuery, e.target.value) })), field(L('资料状态', 'Material status'), h('select', { value: status, disabled: busy || offline, onChange: e => filter(setStatus, e.target.value) }, [['pending','待处理','Pending'],['','全部资料','All materials'],['collected','草稿待发布','Draft'],['approved','已审核','Approved'],['returned','已退回','Returned'],['needs_rereview','需重审','Needs review']].map(([value, zh, en]) => h('option', { key: value, value }, L(zh, en)))))),
            list.busy && !offline && h('p', { role: 'status' }, L('正在读取资料…', 'Reading materials…')),
            list.error && h('div', { role: 'alert', className: 'pa24-error' }, technicalText(list.error), list.data && h('p', null, L('当前显示上次读取的内容。', 'Showing the last successful read.')), button('refresh', L('重试读取', 'Retry read'), refresh)),
            list.data && h(React.Fragment, null, h('p', { className: 'pa24-meta' }, list.data.matched + L(' 条匹配 / ', ' matching / ') + list.data.total + L(' 份资料', ' total materials')),
              list.data.items.length ? list.data.items.map(row => h('article', { key: row.id, className: 'pa24-job' }, h('div', { className: 'pa24-row pa24-between' }, button('note', row.title || row.id, () => choose(row.id), { 'aria-pressed': selected === row.id }), badge(L(...materialStatus(row.status)), row.status === 'approved' ? 'blue' : 'amber')),
                h('p', { className: 'pa24-meta' }, materialType(row.sourceKind, row.materialType) + ' · ' + (row.latest ? 'v' + row.latest.version + ' · ' : '') + date(row.updatedAt, workspace.config?.timeZone))))
                : !list.busy && !list.error && empty('note', 'neutral', list.data.total ? L('没有匹配资料', 'No matching materials') : L('尚无资料记录', 'No materials yet'), list.data.total ? L('试试其他标题，或查看已审核资料中的候选行动。', 'Try another title or view actions in approved materials.') : L('在飞书提交手写原稿，或在本地对话选择听记资料。', 'Submit originals in Feishu or select minutes in local chat.'),
                    list.data.total ? button('search', L('查看全部资料', 'Show all materials'), () => { setQuery(''); filter(setStatus, ''); }) : button('chat', L('打开本地对话', 'Open local chat'), openRobot)),
              list.data.matched > limit && h('nav', { className: 'pa24-row', 'aria-label': L('资料分页', 'Material pages') }, button('chevron', L('上一页', 'Previous'), () => { choose(''); setOffset(Math.max(0, offset - limit)); }, { disabled: offset === 0 }), h('span', null, Math.floor(offset / limit) + 1), button('chevron', L('下一页', 'Next'), () => { choose(''); setOffset(offset + limit); }, { disabled: offset + limit >= list.data.matched }))),
            offline && h('p', { role: 'status' }, L('连接已断开，列表为上次读取结果。恢复连接后重新核对详情。', 'Offline. The list shows the last read. Check details again after reconnecting.')),
            !offline && selected && !detailReady && !detailError && h('p', { role: 'status' }, L('正在读取资料详情…', 'Reading material details…')),
            detailError && h('div', { role: 'alert', className: 'pa24-error' }, technicalText(detailError), button('refresh', L('重试读取详情', 'Retry details'), refresh)),
            detailReady && h('section', { className: 'pa24-card' }, h('h2', null, detail.note.title),
              h('p', { className: 'pa24-meta' }, L('草稿修订 ', 'Draft revision ') + detail.material.revision + (version ? ' · v' + version.version + ' · ' + L(...materialStatus(version.status)) : L(' · 尚未发布', ' · Unpublished'))),
              h('div', { className: 'pa24-row', role: 'tablist', 'aria-label': L('资料对照视图', 'Material comparison views') }, MATERIAL_TABS.map(([value, zh, en], index) => button('note', L(zh, en), () => setMode(value), {
                key: value, id: 'pa24-material-tab-' + value, role: 'tab', 'aria-selected': mode === value, 'aria-controls': 'pa24-material-content', tabIndex: mode === value ? 0 : -1, className: mode === value ? 'pa24-filter-active' : 'pa24-quiet',
                onKeyDown: e => { const next = e.key === 'ArrowRight' ? (index + 1) % MATERIAL_TABS.length : e.key === 'ArrowLeft' ? (index + MATERIAL_TABS.length - 1) % MATERIAL_TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? MATERIAL_TABS.length - 1 : null;
                  if (next === null || busy) return; e.preventDefault(); setMode(MATERIAL_TABS[next][0]); e.currentTarget.parentElement.querySelectorAll('[role=tab]')[next].focus(); },
              }))),
              h('div', { id: 'pa24-material-content', role: 'tabpanel', 'aria-labelledby': 'pa24-material-tab-' + mode, tabIndex: 0, className: 'pa24-material-compare' }, h('div', { className: mode === 'original' ? '' : 'pa24-original-side' }, originalView), mode !== 'original' && h('div', { className: 'pa24-material-main' },
                mode === 'recognition' && h(React.Fragment, null, h('h3', null, L('最近一次识别（未自动覆盖人工草稿）', 'Latest recognition (manual draft preserved)')), detail.material.recognition ? h(React.Fragment, null, h('pre', { className: 'pa24-material-text' }, detail.material.recognition.transcript), h('details', null, h('summary', null, L('疑点、页码与 AI 推断', 'Doubts, pages, and AI inferences')), h('pre', { className: 'pa24-material-text' }, JSON.stringify(detail.material.recognition, null, 2)))) : h('p', null, L('没有独立的图像识别结果；听记请对照来源文字。', 'No separate image recognition; compare minutes with their source text.'))),
                mode === 'draft' && h(React.Fragment, null, h('p', { className: 'pa24-meta' }, L('草稿修订 ', 'Draft revision ') + editor.revision + (editor.dirty ? L(' · 有未保存修改', ' · Unsaved changes') : L(' · 已保存', ' · Saved'))), input('title', L('标题', 'Title')), input('summary', L('整理摘要', 'Summary'), true), input('transcript', L('整理正文', 'Body'), true),
                  field(L('原稿页序（逗号分隔）', 'Original page order (comma separated)'), h('input', { value: editor.draft.pageOrder.join(','), disabled: busy || !detail.pages.length, onChange: e => updateDraft({ pageOrder: e.target.value.split(',').filter(Boolean).map(Number) }) })),
                  field(L('待确认项（每行一项）', 'Uncertainties (one per line)'), h('textarea', { value: editor.draft.unknowns.join('\n'), rows: 3, disabled: busy, onChange: e => updateDraft({ unknowns: e.target.value.split('\n').filter(Boolean) }) })),
                  h('h3', null, L('草稿候选行动（尚未授权）', 'Draft candidate actions (not authorized)')),
                  editor.draft.candidates.map((candidate, index) => h('fieldset', { key: candidate.id || 'new-' + index }, h('legend', null, L('候选 ', 'Candidate ') + (index + 1)),
                    [['summary','行动摘要','Action'],['sourceQuote','来源原话','Source quote'],['due','截止日期（可空）','Due date (optional)'],['start','日程开始（可空）','Event start (optional)'],['end','日程结束（可空）','Event end (optional)'],['sourceId','目标来源 ID（可空）','Source ID (optional)'],['company','公司（可空）','Company (optional)'],['project','项目（可空）','Project (optional)']].map(([key, zh, en]) => field(L(zh, en), h('input', { value: candidate[key] || '', disabled: busy, onChange: e => updateDraft({ candidates: editor.draft.candidates.map((c, i) => i === index ? { ...c, [key]: e.target.value } : c) }) }))),
                    field(L('负责人 ID（逗号分隔；空为本人）', 'Assignee IDs (comma separated; default owner)'), h('input', { value: (candidate.assigneeIds || []).join(','), disabled: busy, onChange: e => updateDraft({ candidates: editor.draft.candidates.map((c, i) => i === index ? { ...c, assigneeIds: e.target.value ? e.target.value.split(',').map(x => x.trim()).filter(Boolean) : undefined } : c) }) })),
                    field(L('本项疑点（每行一项）', 'Open questions for this action (one per line)'), h('textarea', { value: (candidate.unknowns || []).join('\n'), rows: 2, disabled: busy, onChange: e => updateDraft({ candidates: editor.draft.candidates.map((c, i) => i === index ? { ...c, unknowns: e.target.value.split('\n').filter(Boolean) } : c) }) })),
                    h('div', { className: 'pa24-row' }, button('chevron', L('上移', 'Move up'), () => { const rows = [...editor.draft.candidates]; [rows[index-1], rows[index]] = [rows[index], rows[index-1]]; updateDraft({ candidates: rows }); }, { disabled: index === 0 || busy }), button('close', L('移除候选', 'Remove candidate'), () => updateDraft({ candidates: editor.draft.candidates.filter((_, i) => i !== index) }))))),
                  button('plus', L('添加候选', 'Add candidate'), () => updateDraft({ candidates: [...editor.draft.candidates, { summary: '' }] })),
                  h('details', null, h('summary', null, L('逐页转写、疑点定位与 AI 建议', 'Page transcripts, doubt locations, and AI suggestions')), field(L('高级草稿字段 JSON', 'Advanced draft JSON'), h('textarea', { rows: 12, defaultValue: JSON.stringify({ pages: editor.draft.pages || [], doubts: editor.draft.doubts || [], diagrams: editor.draft.diagrams || [], suggestions: editor.draft.suggestions, relativeDates: editor.draft.relativeDates }, null, 2), onBlur: e => { try { const value = JSON.parse(e.target.value); updateDraft(Object.fromEntries(['pages','doubts','diagrams','suggestions','relativeDates'].filter(key => key in value).map(key => [key, value[key]]))); } catch { setFeedback(L('高级字段 JSON 无效，未应用。', 'Invalid advanced JSON; not applied.')); } } }))),
                  h('div', { className: 'pa24-row pa24-material-actions' }, button('check', L('保存草稿', 'Save draft'), () => perform('save_draft', { expectedRevision: editor.revision, draft: editor.draft }), { disabled: busy || !editor.dirty }), button('external', L('预览发布', 'Preview publication'), () => { setPreview(true); setConfirmed(false); }, { disabled: busy || editor.dirty || editor.revision === 0 })),
                  preview && h('section', { className: 'pa24-card' }, h('h3', null, L('发布这份草稿为新的待审版本', 'Publish this draft for review')), diffView(detail.diff), h('p', null, L('将创建飞书文档并发审核卡；内容审核不执行候选行动。', 'Creates a Feishu document and review card; review does not execute actions.')), field(L('已核对正文、原稿顺序与候选参数', 'I checked the body, original order, and candidate parameters'), h('input', { type: 'checkbox', checked: confirmed, onChange: e => setConfirmed(e.target.checked) })), button('external', L('确认发布', 'Confirm publication'), () => perform('publish_draft', { expectedRevision: editor.revision, instruction: L('主人在资料面板核对差异后明确发布此修订为待审版本', 'The owner reviewed the differences in the materials panel and explicitly publishes this revision for review') }), { disabled: busy || !confirmed || editor.dirty }))),
                mode === 'version' && h(React.Fragment, null, field(L('冻结版本', 'Frozen version'), h('select', { value: version?.id || '', disabled: busy, onChange: e => { setVersionId(e.target.value === detail.versions.at(-1)?.id ? '' : e.target.value); setFeedback(''); } }, detail.versions.map(v => h('option', { key: v.id, value: v.id }, 'v' + v.version + ' · ' + L(...materialStatus(v.status)))))),
                  version ? h(React.Fragment, null, materialReview(version, detail),
                    !legacy && h('p', { className: 'pa24-meta' }, detail.frozenMeeting?.event
                      ? L('本版会议 · ', 'Meeting for this version · ') + detail.frozenMeeting.event.title + ' · ' + detail.frozenMeeting.event.source + ' · ' + detail.frozenMeeting.event.id
                      : L('本版没有可核实的关联日程。', 'No verified event linked to this version.')),
                    h('pre', { className: 'pa24-material-text' }, version.content.transcript || version.normalized_text || L('无法读取冻结正文。', 'Frozen text unavailable.')),
                    h('details', null, h('summary', null, L('查看版本编号与派生字段', 'Version ID and derived fields')), h('p', { className: 'pa24-meta' }, L('指纹：', 'Fingerprint: ') + version.fingerprint), h('p', { className: 'pa24-meta' }, version.id), h('pre', { className: 'pa24-material-text' }, JSON.stringify(version.content, null, 2))),
                    (/^https?:\/\//.test(version.doc_url || '')) && h('a', { className: 'pa24-link-button', href: version.doc_url, target: '_blank', rel: 'noreferrer' }, icon('external'), L('前往飞书版本文档', 'Open Feishu version document')),
                    h('div', { className: 'pa24-row' }, button('shield', L('核验当前内容', 'Verify current content'), () => perform('verify'), { disabled: version.id !== detail.versions.at(-1)?.id }), button('chat', L('重发审核入口', 'Resend review entry'), () => perform('resend', { versionId: version.id }), { disabled: busy || version.id !== detail.versions.at(-1)?.id || version.status !== 'pending_review' })),
                    h('h3', null, L('审核凭证与状态同步', 'Review decisions and status sync')),
                    !detail.decisions.some(d => d.version_id === version.id) && h('p', { className: 'pa24-meta' }, L('该版本没有人工审核凭证。', 'This version has no review decision.')),
                    detail.decisions.filter(d => d.version_id === version.id).map(d => h('details', { key: d.id },
                      h('summary', null, (d.decision === 'approve' ? L('已批准', 'Approved') : L('已退回', 'Returned')) + ' · ' + date(d.decided_at, workspace.config?.timeZone)),
                      fields([[L('审核人', 'Reviewer'), d.reviewer_open_id], [L('审核凭证', 'Review receipt'), d.id],
                        [L('文档同步', 'Document sync'), d.doc_sync_status === 'synced' ? L('已同步', 'Synced') : d.doc_sync_status === 'failed' ? L('同步失败', 'Sync failed') : L('待同步', 'Pending sync')]])))) : h('p', null, L('尚未发布待审版本。', 'No published review version.'))),
                mode === 'actions' && h(MaterialActions, { detail, busy, dirty: editor.dirty, perform, legacy })))),
              feedback && h(MaterialFeedback, { value: feedback }), busy && h('p', { role: 'status' }, L('正在处理，请等待回执…', 'Working; waiting for the receipt…')));
        }

        // 面板动作外壳（busy/error/run/button）。reloadAfter 曾服务设置分区
        // （无轮询，动作后立即重读）；F35 设置分区撤销后无调用方，参数移除，
        // 面板自身有 2.5s 轮询。
        // 打开固定本地助理会话——面板各视图共用。

        // Rebuild only from the retained local session's durable window. On reconnect DSH
        // can replace the whole window, so incremental appends alone cannot recover it.
        function deskTranscript(entries) {
          const messages = [], calls = new Map(), approvals = new Map();
          let local = false, lastResult = 0;
          for (const { type, event } of entries) {
            if (type !== 'event') continue;
            const { type: kind, data, seq } = event;
            // DSH also records instructions and model context as user/message
            // after the owner's text. Hide those rows without dropping the turn.
            if (kind === 'turn/start') local = false;
            if (kind === 'user/message') {
              if (data.source?.kind !== 'user') continue;
              local = true;
            }
            if (!local) continue;
            if (kind === 'user/message' || kind === 'assistant/message') {
              const user = kind === 'user/message', content = user ? data.content : data.message?.content;
              const text = content?.filter(b => b.type === 'text').map(b => b.text).join('\n');
              if (text && !data.interrupted) messages.push({ id: seq, role: user ? 'user' : 'assistant', text });
            }
            if (kind === 'tool/call') {
              calls.set(data.callId, { id: seq, name: data.name, time: event.time, turn: data.turn });
            }
            if (kind === 'approval/asked') {
              const call = calls.get(data.callId);
              if (call) {
                approvals.set(data.id, call);
                call.approval = 'pending';
              }
            }
            if (kind === 'approval/decided') {
              const call = approvals.get(data.id);
              if (call) call.approval = data.outcome;
            }
            if (kind === 'tool/result') {
              const call = calls.get(data.message?.toolCallId);
              if (call) call.result = data.message.isError ? data.error?.code || 'failed' : 'executed';
              lastResult = seq;
            }
            if (kind === 'turn/end') {
              for (const call of calls.values()) {
                if (call.turn === data.turn && !call.result) call.result = 'unknown';
              }
              lastResult = seq;
              local = false;
            }
          }
          return { messages, records: [...calls.values()].reverse(), lastResult };
        }

        const deskReviewer = '@deepseek-ai/dsh-experimental-auto-review';
        const deskCatalog = async () => {
          try {
            const result = await ctx.get('remote.permissionPresets').catalog();
            if (result.ok) return result.value.options.some(item => item.value === 'auto');
          } catch { /* Some hosts do not expose the permission directory. */ }
          return null;
        };
        const deskInstalled = async () => {
          try {
            const result = await ctx.get('remote.pluginManager').listBundles({ names: [deskReviewer] });
            if (result.ok) {
              const bundle = result.value.find(item => item.name === deskReviewer);
              return !!(bundle?.installed || bundle?.availability === 'installation' || bundle?.availability === 'profile');
            }
          } catch { /* A denied inventory read is not proof of absence. */ }
          return null;
        };

        // Preserve an unacknowledged submission across panel navigation. The
        // same draft may be offered again only after checking the original chat.
        const deskUnconfirmed = new Map();
        function deskAccepted(binding, requestId) {
          const matches = message => message.source?.kind === 'user' && message.source.rpcId === requestId;
          const inbox = binding.session.projections.faceOf('inbox')?.getSnapshot();
          return ['next-turn', 'next-step'].some(queue => inbox?.[queue]?.some(matches))
            || binding.eventSource.getSnapshot().entries.some(row =>
              row.type === 'event' && row.event.type === 'user/message' && matches(row.event.data));
        }

        function useDeskSession({ workspaceBinding, sessionId, offline, onChange }) {
          const active = React.useRef(null), changed = React.useRef(onChange);
          const reviewedSession = React.useRef(null);
          changed.current = onChange;
          const [view, setView] = React.useState(null);
          const [generation, reconnect] = React.useReducer(n => n + 1, 0);
          const key = JSON.stringify([workspaceBinding, sessionId, offline, generation]);
          const unavailable = L('本地会话暂时不可用，请刷新后再试。', 'The local session is unavailable. Refresh to try again.');
          const mismatch = L('工作区或会话已变更，请刷新后核对原文。', 'The workspace or session changed. Refresh and check your draft.');
          const uncertain = L('未能确认是否已受理，请先在原会话核对，避免重复提交。', 'Receipt unknown. Check the original session before submitting again.');
          React.useEffect(() => {
            if (offline || !workspaceBinding) return;
            let ref, binding, opening, revision = 0, lastResult, previousWindow, transcript;
            let installed = null, available = null, sending = false, error = '';
            const stops = [], controller = new AbortController();
            const current = () => !controller.signal.aborted;
            const owns = () => {
              const state = binding?.session.getSnapshot();
              return state?.sessionId === binding?.sessionId && !!state && state.openState === 'open' &&
                !state.removed && state.subagent === null && binding.session.projections.faceOf('agentPreset').getSnapshot() === 'pa24';
            };
            const mode = () => binding?.session.projections.faceOf('permissions').getSnapshot()?.currentValue;
            const publish = () => {
              if (!current()) return;
              const ready = owns();
              if (ready && mode() === 'auto') reviewedSession.current = binding.sessionId;
              if (ready && mode() && !['auto', 'danger-full-access'].includes(mode())) reviewedSession.current = null;
              const state = binding?.session.getSnapshot();
              const window = ready ? binding.eventSource.getSnapshot() : null;
              if (window !== previousWindow) {
                previousWindow = window;
                transcript = window ? deskTranscript(window.entries) : null;
                if (transcript?.lastResult && lastResult != null && transcript.lastResult > lastResult) changed.current?.();
                lastResult = transcript?.lastResult;
              }
              setView({ key, busy: sending, messages: transcript?.messages || [],
                error: error || (state && !ready ? unavailable : ''),
                review: { installed, available, mode: ready ? mode() : null, records: transcript?.records || [] } });
            };
            const refresh = async () => {
              const token = ++revision;
              const status = await Promise.all([deskCatalog(), deskInstalled()]);
              if (current() && token === revision) {
                [available, installed] = status;
                publish();
              }
            };
            const ensure = async id => {
              if (!id || (sessionId && id !== sessionId) || (ref && id !== ref.sessionId)) throw Error(mismatch);
              if (!ref) {
                ref = ctx.sessions.retain(id, { source: 'pa24', facets: { conversation: true }, signal: controller.signal });
                opening = ref.ready.then(value => {
                  if (!current()) return;
                  if (value.sessionId !== id) throw Error(mismatch);
                  binding = value;
                  const { session, eventSource } = value;
                  stops.push(session.subscribe(publish), session.projections.faceOf('agentPreset').subscribe(publish),
                    session.projections.faceOf('permissions').subscribe(publish), eventSource.subscribe(() => {
                      const delta = eventSource.getSnapshot().change;
                      if (delta?.kind !== 'append' || delta.entries.some(e => e.type === 'event')) publish();
                    }));
                  publish();
                });
              }
              await opening;
            };
            const verify = async () => {
              const result = await rpc('action', { type: 'robot.open', workspaceBinding }, controller.signal);
              if (!current() || !result.sessionId || (sessionId && result.sessionId !== sessionId)) throw Error(mismatch);
              return result.sessionId;
            };
            const openSession = async () => {
              try {
                const id = await verify();
                if (current()) {
                  ctx.uiWorkspace.openSession(id);
                  const pending = deskUnconfirmed.get(workspaceBinding);
                  if (pending?.sessionId === id) pending.checked = true;
                }
              } catch { error = mismatch; publish(); }
            };
            const send = async text => {
              if (sending || !current() || !text?.trim()) return { ok: false };
              sending = true;
              error = '';
              publish();
              let handle;
              try {
                const id = await verify();
                await ensure(id);
                if (!current() || !owns()) throw Error(mismatch);
                const pending = deskUnconfirmed.get(workspaceBinding);
                if (pending?.sessionId === id && pending.text === text) {
                  if (deskAccepted(binding, pending.requestId)) {
                    deskUnconfirmed.delete(workspaceBinding);
                    return { ok: true, requestId: pending.requestId };
                  }
                  if (!pending.checked) {
                    error = uncertain;
                    return { ok: false, error, uncertain: true };
                  }
                }
                // Live removal of DSH's Auto plugin can switch a session to
                // Full access. Never silently continue under that fallback.
                const permission = mode();
                if (!permission || ((permission === 'auto' || reviewedSession.current === id) && await deskCatalog() !== true)) {
                  error = L('自动授权审查不可用，请在原会话核对权限后再试。', 'Auto review unavailable. Check permissions in the original session.');
                  return { ok: false, error };
                }
                if (!current() || !owns() || permission !== mode()) throw Error(mismatch);
                if (ctx.get?.('conversation')?.blocks.storeFor(id).getSnapshot() !== undefined) {
                  error = L('请先在原会话处理待决定的事项。', 'Resolve the pending decision in the original session first.');
                  return { ok: false, error };
                }
                const { session } = binding;
                handle = session.beginSubmission({ mode: 'queue', text, attachments: [] });
                deskUnconfirmed.set(workspaceBinding, { sessionId: id, requestId: handle.requestId, text });
                const result = await session.prompt([{ type: 'text', text }], 'queue', controller.signal, handle.requestId);
                if (!current() || !result.ok || !result.value?.accepted) {
                  error = uncertain;
                  return { ok: false, error, uncertain: true };
                }
                if (deskUnconfirmed.get(workspaceBinding)?.requestId === handle.requestId) deskUnconfirmed.delete(workspaceBinding);
                return { ok: true, requestId: handle.requestId };
              } catch {
                handle?.abandon();
                error = handle ? uncertain : mismatch;
                return { ok: false, error, uncertain: !!handle };
              } finally {
                sending = false;
                publish();
              }
            };
            active.current = { key, send, openSession };
            const reset = () => { if (current()) reconnect(); };
            if (ctx.on) stops.push(ctx.on('connection/reset', reset));
            if (ctx.remote?.$on) {
              stops.push(ctx.remote.$on('permission-presets/catalog-changed', refresh), ctx.remote.$on('plugin-manager/changed', refresh));
            }
            void refresh();
            if (sessionId) void ensure(sessionId).catch(() => { error = unavailable; publish(); });
            return () => {
              active.current = null;
              controller.abort();
              for (const stop of stops) stop();
              ref?.release();
            };
          }, [key]);
          const current = view?.key === key ? view : null;
          return { messages: current?.messages || [], busy: !!current?.busy, error: current?.error || '',
            review: current?.review || { records: [], offline, unbound: !workspaceBinding },
            send: text => active.current?.key === key ? active.current.send(text) : Promise.resolve({ ok: false, error: unavailable }),
            openSession: () => active.current?.key === key && active.current.openSession() };
        }

        function deskToolStatus(call) {
          const { approval, result } = call;
          switch (result || approval) {
            case 'AUTO_REVIEW_FAILED': return L('审查失败，未执行', 'Review failed, not executed');
            case 'AUTO_REVIEW_DENIED': return L('自动审查拒绝，未执行', 'Auto review denied, not executed');
            case 'APPROVAL_REJECTED': case 'rejected': return L('本人拒绝，未执行', 'Declined, not executed');
            case 'APPROVAL_CANCELLED': case 'cancelled': return L('已取消，未执行', 'Cancelled, not executed');
            case 'APPROVAL_UNAVAILABLE': case 'unavailable': return L('无法请求本人审批，未执行', 'Approval unavailable, not executed');
            case 'pending': return L('等你决定，尚未执行', 'Awaiting your decision');
            case 'allowed-once': return L('本人已放行一次，等待执行回执', 'Allowed once, awaiting tool receipt');
            case 'executed': return approval === 'allowed-once'
              ? L('本人已放行一次，工具已执行', 'Allowed once, tool executed')
              : L('工具已执行', 'Tool executed');
            case 'unknown': return L('回执缺失，请在原会话核对', 'Missing receipt. Check the session.');
            case undefined: return L('处理中，等待回执', 'In progress, awaiting receipt');
            default: return L('工具执行失败', 'Tool failed');
          }
        }

        function DesktopReview({ review, openSession }) {
          const { installed, available, mode, records, offline, unbound } = review;
          const navigation = ctx.get?.('pluginNavigation');
          const pending = records.some(row => !row.result && row.approval === 'pending');
          const status = offline ? L('离线', 'Offline') : unbound ? L('等待绑定工作区', 'No workspace')
            : available == null ? L('可用性待核实', 'Availability unknown')
            : !available ? (installed === false ? L('未安装', 'Not installed') : L('不可用', 'Unavailable'))
            : !mode ? L('会话权限待核实', 'Session mode unknown')
            : mode === 'auto' ? L('本会话已开启', 'On in this session') : L('本会话未开启', 'Off in this session');
          return h('details', { className: 'pa24-desk-review', 'data-testid': 'desktop-review' },
            h('summary', null, icon('shield'), ' ', L('自动授权审查', 'Auto review'), ' · ', status,
              pending && ' · ' + L('等你决定', 'Decision needed')),
            h('div', { className: 'pa24-note' },
              h('p', null, installed == null ? L('安装状态待核实', 'Installation unknown') :
                installed ? L('已安装', 'Installed') : L('未安装', 'Not installed'), ' · ',
                available == null ? L('可用性待核实', 'Availability unknown') :
                available ? L('当前可用', 'Available') : L('当前不可用', 'Unavailable'), ' · ',
                mode === 'auto' ? L('会话已选择自动审查', 'Session uses Auto') :
                mode ? L('会话未开启自动审查', 'Auto is off in this session') : L('会话权限待核实', 'Session mode unknown')),
              h('p', { className: 'pa24-meta' },
                L('DSH 在工具执行前检查权限。连接账号、授权和外发仍按各自规则确认。工具回执不能证明消息已送达。',
                  'DSH checks permissions before a tool runs. Accounts, authorization and sending have separate checks. Tool receipts do not confirm delivery.')),
              h('div', { className: 'pa24-row' },
                h('button', { type: 'button', disabled: !!(offline || unbound), onClick: openSession },
                  pending ? L('去原会话审批', 'Review in session') : L('查看会话权限', 'Session permissions')),
                navigation && !available && h('button', { type: 'button', onClick: () => navigation.openList() },
                  L('管理 DSH 插件', 'Manage DSH plugins'))),
              records.length > 0 ? h('ul', null, records.map(row =>
                h('li', { key: row.id, className: 'pa24-meta' }, date(row.time), ' · ', row.name, ' · ', deskToolStatus(row))))
                : h('p', { className: 'pa24-meta' }, L('最近的会话中暂无工具记录。', 'No recent tool activity.'))));
        }

        const openRobot = async workspaceBinding => { const r = await rpc('action', { type: 'robot.open', workspaceBinding }); ctx.uiWorkspace.openSession(r.sessionId); };
        function usePanelActions() {
          const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const run = async fn => { setBusy(true); setError(''); try { return await fn(); } catch (e) { setError(e.originalMessage || e.message); return null; } finally { setBusy(false); } };
          const button = (name, label, fn, props = {}) => h('button', { type: 'button', disabled: busy, onClick: () => void run(fn), ...props }, name && icon(name), label);
          return { busy, error: technicalText(error), run, button };
        }

        // F17: 工作区管理两张卡（绑定/切换 + 生效配置）独立成组件，F35 起
        // 仅由主面板「工作区与配置」卡的详情挂载；动作走既有 RPC，不新增端点。
        // path 为受控值由父级持有，详情返回即弃（切卡不丢已选未绑定的目录）。
        function WorkspaceCards({ snapshot, busy, button, openRobot, openConfig, path, onPathChange }) {
          const workspace = snapshot.workspace, config = workspace ? workspace.config : null;
          const enabledNames = (config && config.enabledWorkers ? config.enabledWorkers : []).map(roleName).join('、') || L('无', 'None');
          return h(React.Fragment, null,
            h('section', { className: 'pa24-card' },
              sectionHead('folder', L('当前工作区', 'Current workspace'), snapshot.setupState === 'recovery'
                ? L('请选择保存原有设置和记录的文件夹。找不到时，请先恢复原文件夹再重试。', 'Select the folder with your original settings and records. Restore it first if it is missing.')
                : L('在 dsh 添加服务器目录，再选择绑定。空目录首次绑定时生成 AGENTS.md。', 'Add the server directory in dsh, then bind. An empty directory gets an AGENTS.md on first bind.')),
              h('label', { style: { display: 'block', margin: '18px 0 12px' } },
                h('span', { className: 'pa24-meta' }, L('选择 dsh 工作区', 'Choose a dsh workspace')),
                h('select', { 'data-testid': 'install-folder', value: path, onChange: e => onPathChange(e.target.value), style: { marginTop: 6 } },
                  h('option', { value: '' }, L('选择一个工作区…', 'Pick a workspace…')),
                  (snapshot.availableWorkspaces || []).map(w => h('option', { value: w.path, key: w.id }, w.title + ' · ' + w.path)))),
              path && h('p',{className:'pa24-meta'},path,L(' · 新空间使用 SQLite，已有空间保留原存储与配置。',' · New spaces use SQLite. Existing spaces keep their storage and settings.')),
              button('folder', L('绑定所选工作区', 'Bind selected workspace'), () => rpc('action', { type: 'workspace.bind', path, workspaceBinding: snapshot.workspaceBinding }), { disabled: busy || !path, className: 'pa24-primary', 'data-testid': 'install-bind' }),
              h('div', { className: 'pa24-helper' }, L('当前目录', 'Current directory'), h('p', { className: 'pa24-meta' }, workspace ? workspace.path : L('未绑定', 'Not bound')))),
            h('section', { className: 'pa24-card' },
              sectionHead('code', L('当前生效配置', 'Effective configuration'), L('配置保存在工作区；密钥另存于工作区密钥库、服务器环境，或宿主「插件」页登录的账号。', 'Configuration lives in the workspace; credentials use its secret store, the server environment, or the account signed in on the host\'s Plugins page.'),
                h('div', { className: 'pa24-row' },
                  button('code', L('打开参数表单', 'Open config form'), openConfig, { className: 'pa24-quiet' }),
                  button('chat', L('通过对话修改配置', 'Change config in chat'), openRobot, { className: 'pa24-quiet' }),
                  button('refresh', L('重载 AGENTS.md', 'Reload AGENTS.md'), () => rpc('action', { type: 'workspace.reload' }), { className: 'pa24-quiet' })), 'blue'),
              workspace && fields([
                [L('lark-cli profile', 'lark-cli profile'), config ? config.larkProfile : null],
                [L('时区', 'Time zone'), config ? config.timeZone : null],
                [L('同时处理数', 'Parallel workers'), config ? config.maxWorkers : null],
                [L('已启用 Worker', 'Enabled workers'), enabledNames],
              ]),
              workspace && workspace.configError && h('div', { role: 'alert', className: 'pa24-error' }, h('strong', null, L('当前生效配置保留上一有效版本', 'Keeping the last valid configuration')), h('p', null, workspace.configError)),
              workspace && h('details', null, h('summary', null, L('内部会话与技术标识', 'Internal sessions and technical IDs')), fields([
                [L('飞书接入会话', 'Feishu access session'), workspace.accessSessionId || L('未建立', 'Not created')],
                [L('本地助理会话', 'Local assistant session'), workspace.localSessionId || L('未建立', 'Not created')],
              ])),
              h('details', null, h('summary', null, L('查看完整配置 JSON', 'View full configuration JSON')), h('pre', null, JSON.stringify(config, null, 2)))));
        }

        const budgetNumber = value => value === '' || value == null ? null : Number(value);
        const budgetValue = value => value == null ? L('未知', 'Unknown') : Number(value).toLocaleString(undefined, { maximumFractionDigits: 8 });
        const normalizeBudget = value => ({ ...value, warningRatio: Number(value.warningRatio), maxRequests: budgetNumber(value.maxRequests), maxTokens: budgetNumber(value.maxTokens), maxEstimatedCost: budgetNumber(value.maxEstimatedCost),
                  prices: value.prices.map(price => ({ provider: price.provider.trim(), model: price.model.trim(), basis: price.basis.trim(), inputPerMillion: budgetNumber(price.inputPerMillion), outputPerMillion: budgetNumber(price.outputPerMillion),
                    ...Object.fromEntries(['cacheReadPerMillion', 'cacheWritePerMillion'].filter(key => price[key] !== '' && price[key] != null).map(key => [key, Number(price[key])])) })) });
        function BudgetConfigFields({ value, onChange }) {
          const change = (key, next) => onChange({ ...value, [key]: next });
          const field = (label, node) => h('label', { className: 'pa24-memory-filter', key: label }, label, node);
          const number = (label, key, step = 'any') => field(label, h('input', { type: 'number', 'data-pref': key, 'data-testid': 'pref-' + key, min: 0, step, value: value[key] ?? '', onChange: event => change(key, event.target.value), placeholder: L('留空不限', 'Blank: no limit') }));
          const select = (label, key, choices) => field(label, h('select', { 'data-pref': key, 'data-testid': 'pref-' + key, value: value[key], onChange: event => change(key, event.target.value) }, choices.map(([id, text]) => h('option', { key: id, value: id }, text))));
          const priceChange = (index, key, next) => change('prices', value.prices.map((price, i) => i === index ? { ...price, [key]: next } : price));
          return h('section', { id: 'pa24-config-budget', 'aria-label': L('模型预算设置', 'Model budget settings') },
            h('h3', null, L('模型预算', 'Model budget')),
            h('p', { className: 'pa24-meta' }, L('按工作区时区统计。限额留空表示不限，0 表示暂停新受管请求；一次放行只影响指定运行的下一次请求。', 'Periods use the workspace timezone. Blank means unlimited; 0 pauses new managed requests. A one-time release allows only the next request of the selected run.')),
            h('div', { className: 'pa24-memory-filters' }, select(L('预算周期', 'Budget period'), 'period', [['day', L('每日', 'Daily')], ['month', L('每月', 'Monthly')]]), select(L('估算币种', 'Estimate currency'), 'currency', [['CNY', 'CNY'], ['USD', 'USD']]),
              number(L('请求次数限额', 'Request limit'), 'maxRequests', 1), number(L('Token 限额', 'Token limit'), 'maxTokens', 1), number(L('估算费用限额', 'Estimated cost limit'), 'maxEstimatedCost'), number(L('预警比例（0–1）', 'Warning ratio (0–1)'), 'warningRatio', 0.05)),
            h('details', null, h('summary', null, L('模型单价与依据', 'Model prices and sources')),
              h('p', { className: 'pa24-meta' }, L('每百万 token 单价，使用上方币种。缺少实际模型价格或缓存价格时费用未知；不会把估价当供应商账单。', 'Rates per million tokens in the selected currency. Missing model or cache prices leave cost unknown. Estimates are not provider bills.')),
              value.prices.map((price, i) => h('fieldset', { key: i, style: { minWidth: 0, border: '1px solid var(--pa-line)', margin: '12px 0' } }, h('legend', null, L('价格 ', 'Price ') + (i + 1)),
                h('div', { className: 'pa24-memory-filters' }, [['provider','提供方','Provider'],['model','模型','Model'],['basis','价格依据','Price source']].map(([key, zh, en]) => field(L(zh,en), h('input', { 'data-pref': 'price-' + i + '-' + key, value: price[key] ?? '', onChange: event => priceChange(i, key, event.target.value) }))),
                  [['inputPerMillion','输入单价','Input rate'],['outputPerMillion','输出单价','Output rate'],['cacheReadPerMillion','缓存读取单价（可选）','Cache read rate (optional)'],['cacheWritePerMillion','缓存写入单价（可选）','Cache write rate (optional)']].map(([key, zh, en]) => field(L(zh,en), h('input', { 'data-pref': 'price-' + i + '-' + key, type: 'number', min: 0, step: 'any', value: price[key] ?? '', onChange: event => priceChange(i,key,event.target.value) })))),
                h('button', { type: 'button', onClick: () => change('prices', value.prices.filter((_, index) => i !== index)) }, L('移除此价格', 'Remove price')))),
              h('button', { type: 'button', 'data-testid': 'pref-add-price', disabled: value.prices.length >= 100, onClick: () => change('prices', [...value.prices, { provider: '', model: '', inputPerMillion: '', outputPerMillion: '', basis: '' }]) }, L('添加模型价格', 'Add model price'))));
        }
        const canRetryPermit = row => row.status === 'ready' && !!row.record.error && !row.record.wake && !row.native_message_id
          && ['not-sent', 'rejected'].includes(row.record.wakeFailure);
        function permitFeedback(row) {
          if (!row?.record) return L('尚未取得放行记录，请刷新用量后核对。', 'No permit record was returned. Refresh usage and check the original run.');
          if (row.status === 'used') return L('原许可已使用。请查看原运行。', 'This permit has already been used. Check the original run.');
          if (!row.record.error) return L('一次放行已保存。其他阻断、授权和时限仍然生效。', 'One-time release saved. Other blockers, permissions and time limits still apply.');
          if (row.record.wakeFailure === 'accepted') return L('宿主已接纳，许可还未使用。请核对原运行。', 'The host accepted the input. The permit is still unused. Check the original run.');
          if (!canRetryPermit(row)) return L('接纳状态未知，请先核对原运行。', 'Acceptance is unknown. Check the original run first.');
          return row.record.wakeFailure === 'not-sent'
            ? L('续办请求尚未发给宿主。', 'The request has not been sent to the host.')
            : L('宿主拒绝了续办请求。', 'The host rejected the request.');
        }
        function BudgetDetail({ helpers }) {
          const binding = helpers.state.workspaceBinding;
          const [view, reload] = useRpc('budget', { workspaceBinding: binding }, [binding]);
          const [grant, setGrant] = React.useState(null), [confirm, setConfirm] = React.useState(false), [result, setResult] = React.useState(null), [offset, setOffset] = React.useState(0);
          const { busy, error, button } = usePanelActions();
          const data = view.data?.workspaceBinding === binding ? view.data : null;
          React.useEffect(() => { setOffset(0); }, [data?.period?.from, data?.records?.length]);
          const limit = value => value == null ? L('不限', 'Unlimited') : budgetValue(value);
          const prepare = row => { setGrant({ ...row, requestId: crypto.randomUUID() }); setConfirm(false); setResult(null); };
          const release = async (selected = grant) => {
            setResult(null);
            const receipt = await rpc('action', { type: 'budget.release', workspaceBinding: binding, requestId: selected.requestId ?? selected.id, runId: selected.run_id, workId: selected.work_item_id, sessionId: selected.session_id, scope: 'next-model-request', confirm: true });
            setResult({ binding, release: receipt?.release }); setGrant(null); setConfirm(false); reload(); await helpers.refresh();
          };
          const feedback = result && result.binding === binding
            ? permitFeedback(data?.releases.find(row => row.id === result.release?.id) ?? result.release) : '';
          const records = [...(data?.records || [])].reverse();
          const budgetMessage = (text, translation, fallback) => displayLocale() === 'en-US' && !translation
            ? h('details', { key:text }, h('summary', null, fallback), h('p', null, text))
            : h('p', { key:text, className:'pa24-helper' }, L(text, translation));
          const requestCount = n => n + L(' 次', n === 1 ? ' request' : ' requests');
          return h('section', { className: 'pa24-manager pa24-budget' },
            sectionHead('pulse', L('模型与预算', 'Models & budget'), L('受管请求的持久用量、实际模型和一次放行。', 'Durable usage, actual models, and one-time releases for managed requests.'),
              h('div', { className: 'pa24-row' }, button('refresh', L('刷新用量', 'Refresh usage'), reload), button('code', L('设置预算与模型', 'Configure budget and models'), () => helpers.openCard('config', 'pa24-config-budget')))),
            (error || feedback) && h('p', { role: error ? 'alert' : 'status', className: error ? 'pa24-error' : 'pa24-helper' }, error || feedback),
            view.status === 'loading' && h('p', { role: 'status' }, L('正在读取持久用量…', 'Reading durable usage…')),
            view.status === 'error' && h('div', { role: 'alert', className: 'pa24-error' }, view.error, button('refresh', L('重试读取', 'Retry reading'), reload)),
            data && h(React.Fragment, null,
              h('section', { className: 'pa24-card' }, h('div', { className: 'pa24-row' }, h('h3', null, L('本周期用量', 'Usage this period')), badge(data.status === 'blocked' ? L('等待预算处理', 'Budget action needed') : data.status === 'warning' ? L('接近限额', 'Near limit') : L('限额内', 'Within limits'), data.status === 'ok' ? 'blue' : 'amber', data.status === 'ok' ? 'check' : 'info')),
                fields([[L('统计时段', 'Period'), date(data.period.from, data.period.timeZone) + ' → ' + date(data.period.to, data.period.timeZone) + ' · ' + data.period.timeZone], [L('开始记录', 'Recorded since'), data.recordedSince ? date(data.recordedSince, data.period.timeZone) : L('尚无受管请求', 'No managed requests yet')],
                  [L('请求次数 / 限额', 'Requests / limit'), data.requests + ' / ' + limit(data.config.maxRequests)], [L('Token / 限额', 'Tokens / limit'), budgetValue(data.tokens) + ' / ' + limit(data.config.maxTokens)], [L('估算费用 / 限额', 'Estimated cost / limit'), budgetValue(data.estimatedCost) + ' / ' + limit(data.config.maxEstimatedCost) + ' ' + data.currency],
                  [L('未取得完整用量', 'Unknown usage'), requestCount(data.unknownUsage)], [L('费用未知', 'Unknown cost'), requestCount(data.unknownCost)], [L('未结算请求', 'Unsettled requests'), data.pending]]),
                data.unknownUsage > 0 && h('p', { className: 'pa24-meta' }, L('已知部分 Token：', 'Known token subtotal: ') + budgetValue(data.knownTokens)),
                data.unknownCost > 0 && h('p', { className: 'pa24-meta' }, L('已知部分估算：', 'Known estimated subtotal: ') + budgetValue(data.knownEstimatedCost) + ' ' + data.currency),
                data.reasons.map((text, i) => budgetMessage(text, data.reasonsEn?.[i], 'Budget hold · View original message')),
                data.warnings.map((text, i) => budgetMessage(text, data.warningsEn?.[i], 'Near limit · View original message')),
                h('p', { className: 'pa24-meta' }, L(data.coverage,
                  'This workspace counts model calls for request interpretation, managed Skills and delegated work. It excludes free chat, external CLIs, text-to-speech and requests unrecorded before the upgrade.')),
                h('p', { className: 'pa24-meta' }, L(data.basis,
                  'Each interpretation counts as one request. For managed runs, 24PA matches dispatch records to saved session events to avoid double counting. Estimates use the price per million tokens at request time. Your provider determines the final charge. Missing costs stay unknown.')),
                h('p', { className: 'pa24-helper' }, L(data.notice,
                  'A budget hold pauses new managed model requests. Requests already sent may still incur charges. Native calendar reminders continue, and completed results are still saved and delivered.'))),
              h('section', { className: 'pa24-card' }, h('h3', null, L('等待预算处理的运行', 'Runs awaiting budget action')),
                data.waiting.length ? data.waiting.map(row => h('article', { key: row.run_id + ':' + row.session_id, className: 'pa24-resource' }, h('strong', null, row.title),
                  budgetMessage(row.reason, null, 'Waiting for budget approval. Input and progress saved. View original message'),
                  row.blocks.filter(block => block.kind !== 'budget').map(block => h('p', { key: block.key }, L('另有阻断：', 'Other blocker: ') + block.reason)),
                  h('div', { className: 'pa24-row' }, button('check', L('准备放行一次', 'Prepare one-time release'), () => prepare(row)), button('clock', L('查看原运行', 'View original run'), () => helpers.openRuns({ query: row.run_id }))),
                  h('details', null, h('summary', null, L('原交办与运行标识', 'Original work and run IDs')), fields([[L('交办', 'Work'), row.work_item_id], [L('运行', 'Run'), row.run_id], [L('会话', 'Session'), row.session_id]])))) : h('p', { className: 'pa24-meta' }, L('没有等待预算处理的运行。', 'No runs awaiting budget action.'))),
              grant && h('section', { className: 'pa24-card', 'aria-label': L('确认预算放行范围', 'Confirm budget release scope') }, h('h3', null, grant.title),
                h('p', null, L('仅放行此运行的下一次受管模型请求；重试也占一次。其他阻断保持，已停止或结束的运行不会复活。', 'Allow only the next managed model request for this run; a retry also consumes it. Other blockers remain, and ended runs cannot be revived.')),
                fields([[L('运行', 'Run'), grant.run_id], [L('会话', 'Session'), grant.session_id]]),
                h('label', { className: 'pa24-check' }, h('input', { type: 'checkbox', checked: confirm, onChange: event => setConfirm(event.target.checked) }), L('确认仅放行以上范围一次', 'Confirm one request in this scope')),
                h('div', { className: 'pa24-row' }, button('check', L('确认放行一次', 'Allow one request'), () => release(), { disabled: busy || !confirm, className: 'pa24-primary' }), button('close', L('取消放行', 'Cancel release'), () => setGrant(null)))),
              h('section', { className: 'pa24-card' }, h('h3', null, L('实际模型与用量依据', 'Actual models and usage evidence')),
                records.length ? records.slice(offset, offset + 20).map(row => h('article', { key: row.id, className: 'pa24-resource' },
                  h('strong', null, row.record.actual ? row.record.actual.provider + ' / ' + row.record.actual.model : L('实际模型尚未回报', 'Actual model not yet reported')),
                  fields([[L('请求时间', 'Requested at'), date(row.record.at, data.period.timeZone)], [L('请求路由', 'Requested route'), [row.record.proposed?.provider, row.record.proposed?.model].filter(Boolean).join(' / ') || L('未记录', 'Not recorded')],
                    [L('Token', 'Tokens'), row.record.usage ? budgetValue(row.record.usage.totalTokens ?? row.record.usage.inputTokens + row.record.usage.outputTokens + (row.record.usage.cacheReadTokens ?? 0) + (row.record.usage.cacheWriteTokens ?? 0)) : L('未知', 'Unknown')], [L('估算费用', 'Estimated cost'), budgetValue(row.record.estimate) + ' ' + row.record.currency], [L('价格依据', 'Price source'), row.record.price?.basis || L('缺少可核对价格', 'No verified price')]]),
                  row.run_id ? button('clock', L('查看关联运行', 'View linked run'), () => helpers.openRuns({ query: row.run_id })) : L('需求理解','Request interpretation'), h('details', null, h('summary', null, L('完整计量记录', 'Full measurement record')), h('pre', null, JSON.stringify(row, null, 2))))) : h('p', { className: 'pa24-meta' }, L('本周期尚无受管请求；未记录不代表供应商没有费用。', 'No managed requests recorded this period; providers may still have charges.')),
                records.length > 20 && h('nav', { className: 'pa24-page-nav', 'aria-label': L('用量分页', 'Usage pagination') }, button('chevron', L('上一页', 'Previous'), () => setOffset(Math.max(0,offset-20)), { disabled: !offset }), h('span', null, `${offset+1}–${Math.min(offset+20,records.length)} / ${records.length}`), button('chevron', L('下一页', 'Next'), () => setOffset(offset+20), { disabled: offset+20 >= records.length }))),
              data.releases.length > 0 && h('details', { open: data.releases.some(row => row.status === 'ready' && row.record.error) }, h('summary', null, L('一次放行记录', 'One-time release history')), data.releases.map(row => h('div', { key: row.id, className: 'pa24-resource' },
                h('p', null, (row.status === 'used' ? L('已消费', 'Used') : L('等待可执行条件', 'Waiting for execution conditions')) + ' · ' + date(row.created_at, data.period.timeZone)), h('p', { className: 'pa24-meta' }, row.run_id),
                row.record.error && h('details', null, h('summary', null, L('查看原记录', 'View original record')), h('p', null, row.record.error)),
                row.status === 'ready' && row.record.error && h('div', { className: 'pa24-row' },
                  h('p', { role: 'status', className: 'pa24-helper' }, permitFeedback(row)),
                  canRetryPermit(row) && button('refresh', L('重试原许可续办', 'Retry the existing permit'), () => release(row)),
                  button('clock', L('查看原运行', 'View original run'), () => helpers.openRuns({ query: row.run_id }))))))));
        }

        function HealthBlock({ data: providedData, title }) {
          const [view, setView] = React.useState(() => providedData ? { status: 'ready', data: providedData, error: '' } : { status: 'idle', data: null, error: '' });
          React.useEffect(() => {
            if (providedData) setView({ status: 'ready', data: providedData, error: '' });
          }, [providedData]);
          const load = () => {
            setView({ status: 'loading', data: null, error: '' });
            void rpc('health', {}).then(data => setView({ status: 'ready', data, error: '' })).catch(error => setView({ status: 'error', data: null, error: error.message }));
          };
          // F39: info 档按能力位配词——tts＝预检未跑、calendar-sync＝同步未运行，
          // 都不是「检查未做」；lark-cli 的 info（检查未发起）维持「尚未检查」。
          const INFO_WORDS = { tts: ['未预检', 'Not probed'], 'calendar-sync': ['未运行', 'Not run yet'] };
          const badgeOfCap = c => statusBadge(['ok', 'warn', 'error'].includes(c.state) ? c.state : 'unchecked', c.state === 'info' && INFO_WORDS[c.id] ? L(...INFO_WORDS[c.id]) : undefined);
          const capName = id => ({
            'vision-route': L('手写视觉路由', 'Handwriting vision route'), 'lark-cli': L('飞书 CLI', 'Feishu CLI'), 'calendar-sync': L('日历同步', 'Calendar sync'),
            'wecom-cli': L('企业微信 CLI', 'WeCom CLI'), tts: L('语音引擎', 'Voice engine'), 'extra-local-tools': L('本地工具扩展', 'Local tool extensions'), 'qwennote-channel': L('听记通道', 'Minutes channel'),
          }[id] || id);
          const button = (name, label, onClick, props = {}) => h('button', { type: 'button', onClick, ...props }, icon(name), label);
          return h('section', null,
            sectionHead('pulse', title || L('健康与预算', 'Health & budget'), L('能力可用性、同步新鲜度与本 Host 的投入统计；凭据不进入诊断。', 'Capability availability, sync freshness, and this host’s usage; secrets never enter diagnostics.'),
              h('div', { className: 'pa24-row' }, button('refresh', view.status === 'idle' ? L('读取健康状态', 'Read health status') : L('刷新', 'Refresh'), load, { disabled: view.status === 'loading', className: 'pa24-quiet' })), 'blue'),
            view.status === 'idle' && h('div', { className: 'pa24-card' }, empty('pulse', 'neutral', L('尚未读取健康状态', 'Health not read yet'), L('点击「读取健康状态」查看能力、模型路由、用量与预算口径。', 'Read health to inspect capabilities, model routing, usage, and budget.'), button('refresh', L('读取健康状态', 'Read health status'), load))),
            view.status === 'loading' && h('div', { className: 'pa24-card pa24-row', role: 'status' }, icon('refresh', { className: 'pa24-spin' }), L('正在读取健康状态…', 'Reading health status…')),
            view.status === 'error' && h('div', { role: 'alert', className: 'pa24-error' }, h('div', { className: 'pa24-row' }, icon('alert'), h('strong', null, L('健康状态读取失败', 'Failed to read health status'))), h('p', null, view.error), button('refresh', L('重试', 'Retry'), load)),
            view.status === 'ready' && h('div', { className: 'pa24-card' },
              h('div', { className: 'pa24-ready' }, (view.data.capabilities ?? []).map(c => h('div', { key: c.id, className: 'pa24-ready-item pa24-tone-' + (c.state === 'ok' ? 'blue' : c.state === 'warn' ? 'amber' : c.state === 'info' ? 'neutral' : 'danger') }, icon(c.state === 'ok' ? 'check' : c.state === 'info' ? 'info' : 'alert', { width: 17, height: 17 }), h('div', null,
                h('div', { className: 'pa24-row pa24-between' }, h('strong', null, capName(c.id)), badgeOfCap(c)),
                h('p', { className: 'pa24-meta' }, technicalText(c.message)),
                (c.detail?.nextSteps ?? []).length > 0 && h('details', null, h('summary', null, L('处理建议', 'Next steps')), (c.detail.nextSteps).map((step, i) => h('p', { key: i, className: 'pa24-note pa24-meta' }, technicalText(step)))))))),
              view.data.usage && h('div', { style: { marginTop: 14 } }, fields([
                [L('模型轮次', 'Model turns'), view.data.usage.modelTurns], [L('输入笔记页', 'Note pages in'), view.data.usage.notePagesInput], [L('生成裁片', 'Crops generated'), view.data.usage.noteCrops],
                [L('发送队列', 'Outbox queued'), view.data.usage.outboxQueued], [L('结果未知', 'Unknown results'), (view.data.usage.outboxUnknown ?? 0) + (view.data.usage.operationsUnknown ?? 0)],
                [L('发送延迟 p50/p95', 'Outbox latency p50/p95'), (view.data.usage.outboxLatencyMs?.p50 ?? '—') + ' / ' + (view.data.usage.outboxLatencyMs?.p95 ?? '—') + ' ms'],
                [L('预算口径', 'Budget'), view.data.usage.quota],
              ]), h('p', { className: 'pa24-meta' }, view.data.usage.note)),
              view.data.dataFlow && h('details', null, h('summary', null, L('数据流与保留披露', 'Data flow & retention')), fields([
                [L('模型输入', 'Model input'), view.data.dataFlow.modelInput], [L('额外日志', 'Extra logs'), view.data.dataFlow.extraLogs], [L('保留期限', 'Retention'), view.data.dataFlow.retention], [L('凭据', 'Secrets'), view.data.dataFlow.secrets],
              ])),
              view.data.degraded && h('div', { className: 'pa24-example' }, icon('info', { width: 16, height: 16 }), view.data.degraded.modelDown + ' ' + view.data.degraded.pgDown)));
        }

        // F35: 设置「24私助」分区整体迁回主面板——「工作区与配置」卡的二级
        // 详情＝WorkspaceCards（绑定/切换＋生效配置/重载）＋健康与预算；
        // 复用配置保存服务；维护表单只呈现引用名与 PG 凭据。
        // 动作成功后立即重读快照（原设置分区 reloadAfter 的即时性，不等轮询）。
        function WorkspaceDetail({ helpers }) {
          const [path, setPath] = React.useState('');
          const [maintenance, setMaintenance] = React.useState(false), [dirty, setDirty] = React.useState(false);
          const refreshAfter = fn => async () => { const r = await fn(); await helpers.refresh(); return r; };
          const wButton = (name, label, fn, props) => helpers.button(name, label, refreshAfter(fn), props);
          if (maintenance) return h('div', null,
            h('button', { type: 'button', className: 'pa24-quiet', onClick: () => {
              if (!dirty || window.confirm(L('维护配置有未保存修改，确定放弃吗？', 'Discard unsaved maintenance changes?'))) setMaintenance(false);
            } }, L('返回工作区', 'Back to workspace')),
            h(ConfigFormDetail, { key: helpers.state.workspaceBinding, helpers, maintenance: true, onDirtyChange: setDirty }));
          return h('div', null,
            h(InstallationCheck, { state: helpers.state, offline: helpers.offline, initiallyOpen: helpers.state.setupState === 'recovery' }),
            h(ConfigurationEvidence, { state: helpers.state }),
            h('button', { type: 'button', className: 'pa24-quiet', onClick: () => setMaintenance(true) }, L('维护配置', 'Maintain configuration')),
            h(WorkspaceCards, { snapshot: helpers.state, busy: helpers.busy, button: wButton, openRobot: helpers.openRobot, openConfig: () => helpers.openCard('config'), path, onPathChange: setPath }),
            h(HealthBlock, { data: helpers.extra.health }));
        }

        // ---- F26: 能力卡片体系（原型 prototypes/pa24-card-panel v0.3 裁决）----
        // 一级导航＝首页 + 四分类 tab；卡片＝内容单元：元数据＋tier（角标聚合的纯函数）
        // ＋body（摘要）＋detail（二级详情，原视图平移）。注册即生卡。
        const CATEGORY_TABS = [['home', 'sunrise', 'blue'], ['work', 'grid', 'blue'], ['knowledge', 'memory', 'violet'], ['setup', 'plug', 'green'], ['ops', 'shield', 'amber']];
        const CARD_HIDDEN_KEY = 'pa24.panelCards.hidden';
        const CATEGORY_MIGRATION = {
          skills: 'work',
          work: 'work', activity: 'work', reminders: 'work', digest: 'work', review: 'knowledge', memory: 'knowledge',
          feishu: 'setup', weixin: 'setup', wecom: 'setup', qwennote: 'setup', wiki: 'setup', workspace: 'setup', config: 'setup',
          healthcheck: 'ops', storage: 'ops', budget: 'ops',
        };
        const readHiddenPrefs = () => {
          try {
            const stored = JSON.parse(localStorage.getItem(CARD_HIDDEN_KEY) || '{}');
            const migrated = {};
            for (const [oldCat, ids] of Object.entries(stored)) {
              for (const id of Array.isArray(ids) ? ids : []) {
                const cat = CATEGORY_MIGRATION[id] || oldCat;
                migrated[cat] = [...new Set([...(migrated[cat] || []), id])];
              }
            }
            return migrated;
          } catch (e) { return {}; }
        };
        const writeHiddenPrefs = prefs => { try { localStorage.setItem(CARD_HIDDEN_KEY, JSON.stringify(prefs)); } catch (e) { /* 无痕模式等场景静默降级为会话内记忆 */ } };
        // 面板级补充数据只在挂载、首页定时刷新、手动刷新和重绑工作区时读取；普通轮询只读保存观察。
        const useExtra = (workspacePath, tick, workspaceBinding) => {
          const [view, setView] = React.useState({ status: 'loading', data: null, errors: {} });
          React.useEffect(() => {
            const abort = new AbortController();
            if (!workspacePath) {
              setView({ binding: workspaceBinding, status: 'ready', data: {}, errors: {} });
              return () => abort.abort();
            }
            setView(v => ({ binding: workspaceBinding, status: 'loading', data: v.binding === workspaceBinding ? v.data : null, errors: v.binding === workspaceBinding ? v.errors : {}, originalErrors: v.binding === workspaceBinding ? v.originalErrors : {} }));
            const out = {}, errors = {}, originalErrors = {}, homeKeys = ['calendar', 'todos', 'review', 'plans', 'runs'];
            const capture = (key, request) => request.then(result => { out[key] = result; }).catch(error => { errors[key] = error.message; originalErrors[key] = error.originalMessage || error.message; });
            const captureHome = () => rpc('home', { workspaceBinding }, abort.signal).then(home => {
              if (!home || home.workspaceBinding !== workspaceBinding || homeKeys.some(key => home[key] === undefined)) throw new Error(L('首页响应或工作区不匹配，请刷新重试。', 'The home response or workspace changed. Refresh and retry.'));
              for (const key of homeKeys) out[key] = home[key];
              out.workPlanning = home.workPlanning ?? null;
              out.homeObservedAt = home.observedAt;
            }).catch(error => { for (const key of homeKeys) { errors[key] = error.message; originalErrors[key] = error.originalMessage || error.message; } });
            void Promise.all([
              captureHome(),
              capture('minutes', rpc('minutes', {}, abort.signal)),
              capture('memory', rpc('memory', { query: '', offset: 0 }, abort.signal)),
              capture('health', rpc('health', {}, abort.signal)),
              capture('budget', rpc('budget', { workspaceBinding }, abort.signal)),
              capture('roles', rpc('roles', {}, abort.signal)),
              capture('reminders', rpc('reminders', {}, abort.signal)),
              capture('digests', rpc('digests', {}, abort.signal)),
            ]).then(() => { if (!abort.signal.aborted) setView({ binding: workspaceBinding, status: 'ready', data: out, errors, originalErrors }); });
            return () => abort.abort();
          }, [workspacePath, tick, workspaceBinding]);
          const localizedErrors = Object.fromEntries(Object.entries(view.originalErrors || view.errors || {}).map(([key, message]) => [key, technicalText(message)]));
          return view.binding === workspaceBinding ? { ...(view.data || {}), _status: view.status, _errors: localizedErrors, _originalErrors: view.originalErrors || {} } : { _status: 'loading', _errors: {}, _originalErrors: {} };
        };
        const capLine = (label, value) => h('div', { className: 'pa24-cap-line' }, h('span', { className: 'pa24-muted' }, label), h('b', null, value));
        // F35: 模式显示词收敛一处（config/workspace 两卡 label＋body 共用）。
        const modeLabel = config => (config && config.mode === 'feishu' ? L('飞书', 'Feishu') : L('体验', 'Demo'));
        const capKpi = items => h('div', { className: 'pa24-cap-kpi' }, items.map(([value, label]) => h('div', { key: label }, h('strong', null, value), h('small', null, label))));
        const nextStrip = text => h('div', { className: 'pa24-next' }, icon('info', { width: 13, height: 13 }), h('span', null, text));
        const readinessTier = (state, ids) => {
          const rows = (state.readiness?.items || []).filter(i => ids.includes(i.id));
          if (!rows.length) return 'unchecked';
          if (rows.some(i => i.state === 'error')) return 'error';
          if (rows.some(i => i.state !== 'ok')) return 'warn';
          return 'ok';
        };
        // 全应用健康聚合（用户 2026-10-11 裁决：一键检查含主动平台探测）：
        // readiness 各项＋health capabilities＋消息通道，任一 error→需处理。
        const healthAggregate = ({ state, extra }) => {
          const rows = [];
          for (const item of (state.readiness?.items || [])) rows.push(item.state);
          for (const cap of (extra.health?.capabilities || [])) rows.push(cap.state);
          for (const proof of (extra.health?.connectionEvidence?.evidence || [])) rows.push(proof.state === 'fault' ? 'error' : proof.state === 'verified' ? 'ok' : ['unverified', 'stale', 'partial', 'unchecked'].includes(proof.state) ? 'warn' : 'info');
          if (state.transport) rows.push(state.transport.connected ? 'ok' : (state.workspace && state.workspace.config && state.workspace.config.mode === 'feishu' ? 'error' : 'warn'));
          if (!rows.length) return { tier: 'unchecked', ok: 0, warn: 0, error: 0 };
          const ok = rows.filter(x => x === 'ok').length, warn = rows.filter(x => x === 'warn').length, error = rows.filter(x => x === 'error').length;
          return { tier: error > 0 ? 'error' : warn > 0 ? 'warn' : 'ok', ok, warn, error };
        };
        const lastActiveCheck = state => {
          const times = [state.diagnostics && state.diagnostics.checkedAt, state.wecom && state.wecom.checkedAt].filter(Boolean).map(x => new Date(x).getTime());
          return times.length ? new Date(Math.max(...times)) : null;
        };
        const wecomChannelsOn = config => !!(config && (config.sources?.entries?.some(row => row.enabled && row.platform === 'wecom') || ['calendarChannel', 'todoChannel', 'notifyChannel'].some(k => config[k] === 'wecom')));
        const qwennoteConfigured = config => !!(config && (config.extraLocalTools || []).some(x => String(x).startsWith('mcp__qwennote__')));
        const extraToolCap = extra => (extra.health?.capabilities || []).find(c => c.id === 'extra-local-tools');
        // F34: 「需注意」档位统一口径——卡片描边、接入进度行与 tab 角标共用。
        const ATTENTION_TIERS = ['warn', 'error', 'missing'];

        const weixinPhase = value => ({ unbound: L('尚未绑定', 'Not bound'), stopped: L('已停止', 'Stopped'), connecting: L('正在连接', 'Connecting'), polling: L('正在收信', 'Receiving'), needs_login: L('需要重新登录', 'Sign in again'), error: L('连接待恢复', 'Connection needs attention'), idle: L('等待扫码登录', 'Ready to sign in'), requesting: L('正在获取二维码', 'Getting QR code'), wait: L('请用本人微信扫码', 'Scan with your own WeChat'), scaned: L('请在微信确认授权', 'Confirm in WeChat'), need_verifycode: L('请输入微信验证码', 'Enter WeChat verification code'), candidate: L('候选身份待确认', 'Review candidate identity'), expired: L('二维码已过期', 'QR code expired') }[value] || value);
        // The entry's own reasons, in English by kind: the Chinese messages carry a session id and a credential
        // state that no pattern rule can translate. A kept errorKind can sit under a later sign-in or apply
        // error, so a message that is not the kind's own is not translated here. Other locales go through
        // technicalText as before.
        const entryErrorText = data => {
          if (displayLocale() !== 'en-US' || !data?.errorKind || !/[\u3400-\u9fff]/.test(String(data.error ?? ''))) return technicalText(data?.error);
          const id = data.binding?.session_id ?? '';
          const missing = `The persisted file of access session ${id} is missing and the entry is not running; the binding is saved.`;
          const own = {
            session_missing: /^微信接入会话 /,
            session_mismatch: /绑定与凭据已保存，入口未启动/,
            credentials_unreadable: /^微信凭据库无法读取/,
            credentials_mismatch: /^微信凭据与原绑定身份不一致/,
            unavailable: /^微信会话未能恢复（/,
          };
          if (!own[data.errorKind]?.test(data.error)) return technicalText(data.error);
          const texts = {
            session_missing: /凭据完好：/.test(data.error)
              ? `${missing} The credentials are intact: preview and confirm "Session rebuild" on the computer (a blank session under the same binding and credentials; the old session's history cannot be recovered), or preview unbinding and sign in again.`
              : /凭据也不在：/.test(data.error) ? `${missing} The credentials are gone too: preview and confirm "Session rebuild" first (the old session's history cannot be recovered), then sign in again; or preview unbinding and bind again.`
              : /凭据库也无法读取/.test(data.error) ? `${missing} The credential store cannot be read either: check .24pa/weixin/secrets.json on the computer, then rebuild the session or sign in again.`
              : /凭据与原绑定不一致/.test(data.error) ? `${missing} The credentials do not belong to this binding: check which binding they belong to, or preview unbinding and bind again; a rebuilt session cannot receive until the credentials are sorted out.`
              : technicalText(data.error),
            session_mismatch: 'The access session is not this binding\'s own 24PA session (workspace, preset or parent). The binding and credentials are saved and the entry is not running; check the workspace path on the computer, or preview unbinding and sign in again.',
            credentials_unreadable: 'The WeChat credential store cannot be read. The binding and access session are saved and the entry is not running; check .24pa/weixin/secrets.json on the computer, or preview unbinding and sign in again.',
            credentials_mismatch: 'The credentials do not belong to the original binding. The binding and access session are saved and the entry is not running; check which binding they belong to, or preview unbinding and sign in again.',
            unavailable: 'The access session could not be restored; the reason is in the host log. The binding is saved but not active; check the host log on the computer.',
          };
          return texts[data.errorKind];
        };
        function WeixinDetail({ state, tz }) {
          const binding = state.workspaceBinding;
          const [data, setData] = React.useState(null), [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false);
          const [generation, setGeneration] = React.useState(''), [offset, setOffset] = React.useState(0);
          const [preview, setPreview] = React.useState(null), [approved, setApproved] = React.useState(false), [code, setCode] = React.useState('');
          const [review, setReview] = React.useState(null), [evidence, setEvidence] = React.useState(''), [note, setNote] = React.useState('');
          const epoch = React.useRef(0), live = React.useRef(true), request = React.useRef(null);
          const load = async () => {
            const id = ++epoch.current;
            try { const value = await rpc('weixin', { workspaceBinding: binding, generation: generation || undefined, offset });
              if (live.current && id === epoch.current && value.workspaceBinding === binding) { setData(value); setError(''); } }
            catch (failure) { if (live.current && id === epoch.current) setError(failure.message); }
          };
          React.useEffect(() => { live.current = true; void load(); const timer = setInterval(load, 5000); return () => { live.current = false; epoch.current++; clearInterval(timer); }; }, [binding, generation, offset]);
          const act = async (action, fields = {}) => {
            setBusy(true); setNote(''); epoch.current++;
            try {
              const payload = { type: 'weixin.change', action, workspaceBinding: binding, generation: generation || undefined, offset, ...fields };
              const key = JSON.stringify(payload);
              if (request.current?.key !== key) request.current = { key, id: globalThis.crypto.randomUUID() };
              const value = await rpc('action', { ...payload, requestId: request.current.id });
              if (!live.current || value.workspaceBinding !== binding) return;
              if (action === 'preview') { setPreview(value); setApproved(false); }
              else { setData(value); setPreview(null); setReview(null); setApproved(false); setEvidence(''); setCode(''); setNote(L('已保存，请核对当前状态。', 'Saved. Review the current state.')); }
              setError(''); request.current = null;
            } catch (failure) { if (live.current) setError(failure.message); }
            finally { if (live.current) setBusy(false); }
          };
          const choose = value => { setReview(value); setEvidence(''); setApproved(false); setPreview(null); };
          const actionButton = (label, action, fields, primary = false) => h('button', { type: 'button', disabled: busy || !data || !!error, className: primary ? 'pa24-primary' : '', onClick: () => void act(action, fields) }, label);
          const current = data?.binding, impact = preview?.impact;
          return h('div', { className: 'pa24-weixin', 'data-testid': 'weixin-detail' },
            h('section', { className: 'pa24-card' }, sectionHead('chat', L('微信 ClawBot', 'WeChat ClawBot'), L('本人私聊文字交办、进度查询与常用计划管理。计划结果的微信通知在电脑端为选定计划设置，只发文本。', 'Private text requests, work progress, and common plans. Plan results can go to WeChat: choose it for a plan on the computer, text only.'), h('button', { type: 'button', disabled: busy, onClick: () => void load() }, L('刷新状态', 'Refresh'))),
              !data && !error && h('p', { role: 'status' }, L('正在读取微信状态…', 'Loading WeChat state…')),
              error && h('p', { role: 'alert', className: 'pa24-note' }, error), note && h('p', { role: 'status' }, note),
              data && h(React.Fragment, null,
                h('p', { role: 'status' }, badge(error ? L('状态读取失败', 'State unavailable') : weixinPhase(data.phase), !error && data.phase === 'polling' ? 'blue' : 'amber', !error && data.phase === 'polling' ? 'check' : 'info')),
                data.error && h('p', { className: 'pa24-note' }, entryErrorText(data)),
                current?.session_rebuilt_at && h('p', { className: 'pa24-note' }, L('接入会话已于 ', 'The access session was rebuilt on ') + date(current.session_rebuilt_at, tz) + L(' 重建；此前的会话历史缺失，无法找回。', '. Its earlier history is missing and cannot be recovered.')),
                current && fields([[L('绑定账号', 'Bot account'), current.account_id], [L('本人微信', 'Owner identity'), current.owner_id], [L('最近收信', 'Last received'), date(current.last_received_at, tz)], [L('最近接纳回执', 'Last send acceptance'), date(current.last_sent_at, tz)]]),
                h('p', { className: 'pa24-meta' }, data.reply ? L('最近一条本人消息的回复 · ', 'Reply to your latest message · ') + appStateText(data.reply.state) +
                  (data.reply.state === 'unknown' ? L('。请核对下方原回执，不会自动重发。', '. Review the receipt below. No automatic resend.')
                    : L('。平台接收不能证明本人已读。', '. Platform acceptance does not prove a read.'))
                  : data.verified ? L('此绑定已有收信和发送接纳记录。', 'This binding has incoming and outgoing activity.')
                    : L('尚无收发记录。绑定后可从微信发「连上了吗」。', 'No activity yet. After linking, send “连上了吗” on WeChat.')),
                h('div', { className: 'pa24-actions' }, actionButton(current ? L('重新扫码登录', 'Sign in again') : L('扫码绑定微信', 'Bind WeChat'), 'login', {}, !current),
                  current && actionButton(current.enabled ? L('停止微信入口', 'Stop WeChat') : L('启用原绑定', 'Enable binding'), 'preview', { op: current.enabled ? 'disable' : 'enable' }),
                  current && actionButton(L('预览解绑', 'Preview unbind'), 'preview', { op: 'retire' }),
                  data.errorKind === 'session_missing' && actionButton(L('预览重建会话', 'Preview session rebuild'), 'preview', { op: 'rebuild' })),
                data.loginPhase !== 'idle' && h('section', { className: 'pa24-example' },
                  h('p', { role: 'status' }, weixinPhase(data.loginPhase)),
                  data.qrImage && !error && h('img', { src: data.qrImage, alt: L('微信登录二维码', 'WeChat sign-in QR code'), width: 256, height: 256, style: { background: '#fff', display: 'block', margin: '12px 0' } }),
                  data.expiresAt && h('p', { className: 'pa24-meta' }, L('本地有效期：', 'Local expiry: ') + date(data.expiresAt, tz)),
                  data.loginPhase === 'need_verifycode' && h('label', null, L('微信验证码', 'WeChat verification code'), h('input', { value: code, inputMode: 'numeric', autoComplete: 'off', onChange: event => setCode(event.target.value), maxLength: 8 }), actionButton(L('提交验证码', 'Submit code'), 'code', { code })),
                  data.candidate && h(React.Fragment, null, fields([[L('候选账号', 'Candidate bot'), data.candidate.accountId], [L('候选本人身份', 'Candidate owner'), data.candidate.ownerId]]), actionButton(L('预览启用此身份', 'Preview activation'), 'preview', { op: 'activate' }, true)),
                  actionButton(L('取消本次登录', 'Cancel sign-in'), 'cancel', {})),
                preview && h('section', { className: 'pa24-example', 'aria-label': L('微信绑定变更预览', 'WeChat binding change preview') },
                  h('h3', null, L('确认绑定变更', 'Confirm binding change')),
                  fields([[L('原身份', 'Current identity'), preview.current ? `${preview.current.accountId} / ${preview.current.ownerId}` : L('无', 'None')], [L('新身份', 'Candidate identity'), preview.candidate ? `${preview.candidate.accountId} / ${preview.candidate.ownerId}` : L('原身份', 'Unchanged')]]),
                  h('p', null, L(`受影响：${impact?.inbox.length || 0} 条输入、${impact?.work.length || 0} 个交办、${impact?.deliveries.length || 0} 条未结投递，其中 ${impact?.unknown.length || 0} 条发送待核对。`, `Affected: ${impact?.inbox.length || 0} inputs, ${impact?.work.length || 0} work items, ${impact?.deliveries.length || 0} unsettled deliveries (${impact?.unknown.length || 0} need verification).`)),
                  h('p', null, preview.sessionMissing ? (preview.credentials === 'present'
                    ? L('将沿用原绑定与凭据新建空白的接入会话，之后照常收信。原接入会话的历史已缺失，无法找回；此前的收件与投递记录仍在账本里。', 'A blank access session is created under the same binding and credentials, and receiving resumes. The previous session\'s history is missing and cannot be recovered; inbox and delivery records stay in the ledger.')
                    : L('将沿用原绑定新建空白的接入会话；凭据当前不可用，重建后还需要重新扫码登录才能收信。原接入会话的历史已缺失，无法找回；此前的收件与投递记录仍在账本里。', 'A blank access session is created under the same binding; the credentials are not usable now, so after the rebuild you sign in again before it receives. The previous session\'s history is missing and cannot be recovered; inbox and delivery records stay in the ledger.')) : preview.sameIdentity ? L('同一身份续期会保留原会话和收信位置。', 'Renewing the same identity preserves the session and receive cursor.') : L('切换身份或解绑前须处理原绑定未结记录；停止入口允许原在途工作保存结果。', 'Resolve unsettled records before changing identity or unbinding. Stopping allows in-flight work to save results.')),
                  h('label', { className: 'pa24-row' }, h('input', { type: 'checkbox', style: { width: 'auto' }, checked: approved, onChange: event => setApproved(event.target.checked) }), L('我已核对身份与上述影响', 'I reviewed the identities and effects')),
                  h('button', { type: 'button', className: 'pa24-primary', disabled: busy || !!error || !approved, onClick: () => void act('apply', { previewId: preview.previewId, confirm: true }) }, L('确认应用', 'Apply confirmed change'))))),
            data && h('section', { className: 'pa24-card' }, sectionHead('history', L('原绑定记录与核对', 'Binding records and verification'), L('所有记录保留原身份。补投只发送原结果，不重新执行业务。', 'Records keep their original identity. Retry sends the saved result without rerunning the work.')),
              h('label', null, L('查看绑定历史', 'Binding history'), h('select', { value: generation || data.generation || '', onChange: event => { setGeneration(event.target.value); setOffset(0); setReview(null); } }, data.bindings.map(row => h('option', { key: row.generation, value: row.generation }, row.account_id + ' / ' + row.owner_id + ' · ' + (row.state === 'retired' ? L('已退休', 'Retired') : row.enabled ? L('启用', 'Enabled') : L('停止', 'Stopped')))))),
              review && h('section', { className: 'pa24-example', role: 'region', 'aria-label': L('核对原记录', 'Verify original record') },
                h('h3', null, L('核对原记录', 'Verify original record')),
                h('p', { className: 'pa24-meta' }, review.eventId || L('投递编号 ', 'Delivery ') + review.id),
                h('p', null, review.action === 'input-close' ? L('仅关闭这条已核对输入，不证明业务成功，也不会重新执行。原会话仍在运行或排队时不能关闭。', 'Close this verified input without claiming success or rerunning it. Running or queued input cannot be closed.') : review.op === 'retry' ? L('确认微信中未收到后补投原内容。未知发送仍有重复风险，请先核对微信。', 'Retry the original content after checking it was not received. An unknown send can still result in a duplicate.') : review.op === 'received' ? L('本人确认已在微信看到这条原内容，仅补记，不再发送。', 'Confirm you saw this original content in WeChat. Record only; do not send again.') : L('放弃这条未发送投递，业务结果仍保留。分段消息需逐条核对。', 'Abandon this unsent delivery and retain the result. Verify each segment separately.')),
                h('label', null, L('本人核对依据', 'Your verification evidence'), h('input', { value: evidence, maxLength: 2000, onChange: event => setEvidence(event.target.value) })),
                h('label', { className: 'pa24-row' }, h('input', { type: 'checkbox', style: { width: 'auto' }, checked: approved, onChange: event => setApproved(event.target.checked) }), L('我已核对原记录，确认以上操作', 'I verified the original record and confirm this action')),
                h('button', { type: 'button', disabled: busy || !!error || !approved || !evidence.trim(), onClick: () => void act(review.action, { ...review, evidence, confirm: true }) }, L('保存核对', 'Save verification'))),
              h('h3', null, L('投递记录', 'Deliveries')),
              !data.deliveries.length && h('p', null, L('本页暂无投递记录。', 'No deliveries on this page.')),
              data.deliveries.map(row => h('article', { key: row.id, className: 'pa24-job' }, h('div', { className: 'pa24-row pa24-between' }, h('strong', null, L('投递 ', 'Delivery ') + row.id), row.acceptance?.basis === 'owner_visible' ? badge(L('本人确认收到', 'Owner confirmed receipt'), 'success', 'check') : badgeOf(row.status)),
                h('p', { className: 'pa24-meta' }, L('原收件人：', 'Original recipient: ') + row.target + (row.segment_group ? L(' · 段 ', ' · Segment ') + (row.segment_index + 1) : '')),
                h('details', null, h('summary', null, L('查看原内容与关联', 'Original content and references')), h('p', { className: 'pa24-note' }, row.content?.text),
                  // A reply to an input names that input and its work item; a plan result names its plan, run and notice. The server
                  // reads a record as a plan result when any of the three is present; the page asks the same question.
                  fields([...(!(row.association?.planId || row.association?.skillRunId || row.association?.noticeId) || row.association?.inboxEventId || row.association?.workItemId ? [[L('原消息', 'Input'), row.association?.inboxEventId], [L('原交办', 'Work item'), row.association?.workItemId]] : []),
                    ...(row.association?.planId || row.association?.skillRunId || row.association?.noticeId ? [[L('原计划', 'Plan'), row.association?.planId], [L('原运行', 'Run'), row.association?.skillRunId], [L('原通知', 'Notice'), row.association?.noticeId]] : []),
                    [L('平台消息号', 'Platform message ID'), row.message_id || L('未返回', 'Not returned')]])),
                row.last_error && h('p', { className: 'pa24-meta' }, technicalText(row.last_error)),
                h('div', { className: 'pa24-actions' }, (row.acceptance || row.message_id ? [] : row.status === 'unknown' ? [['received', L('我已收到', 'I received it')], ['retry', L('核对后补投', 'Verify and retry')]] : ['failed', 'limited'].includes(row.status) ? [['retry', L('核对后补投', 'Verify and retry')], ['abandon', L('放弃未发送投递', 'Abandon unsent delivery')]] : row.status === 'pending' ? [['abandon', L('放弃未发送投递', 'Abandon unsent delivery')]] : []).map(([op, label]) => h('button', { type: 'button', key: op, disabled: busy, onClick: () => choose({ action: 'delivery', op, id: Number(row.id), revision: row.revision, generation: row.binding_generation }) }, label))))),
              h('h3', null, L('收信记录', 'Received inputs')),
              !data.inbox.length && h('p', null, L('本页暂无收信记录。', 'No inputs on this page.')),
              data.inbox.map(row => h('article', { key: row.event_id, className: 'pa24-job' }, h('p', { className: 'pa24-note' }, row.payload.text || L('未接纳的消息', 'Rejected message')), h('p', { className: 'pa24-meta' }, row.event_id),
                h('p', null, ({ received: L('已保存，待处理', 'Saved, awaiting processing'), processing: L('正在接纳', 'Admitting'), admitted: L('已接纳，完成待核对', 'Admitted, completion pending'), delivered: L('输入已闭合', 'Input closed'), rejected: L('已拒绝', 'Rejected'), duplicate: L('重复输入', 'Duplicate') })[row.status]),
                row.error && h('p', { className: 'pa24-meta' }, technicalText(row.error)),
                h('button', { type: 'button', onClick: () => ctx.uiWorkspace.openSession(row.target_session) }, L('查看原会话', 'Open original session')),
                ['received', 'admitted'].includes(row.status) && h('button', { type: 'button', disabled: busy || current?.enabled, onClick: () => choose({ action: 'input-close', eventId: row.event_id, generation: row.binding_generation }) }, L('停止入口后核对关闭', 'Stop entry, then verify closure')))),
              h('div', { className: 'pa24-actions' }, h('button', { type: 'button', disabled: busy || offset === 0, onClick: () => setOffset(Math.max(0, offset - 50)) }, L('上一页', 'Previous page')), h('button', { type: 'button', disabled: busy || data.inbox.length < 50 && data.deliveries.length < 50, onClick: () => setOffset(offset + 50) }, L('下一页', 'Next page')))));
        }

        function WorkDetail({ state, extra, button, busy, workspace, openRobot }) {
          const items = state.work || [];
          const activeItems = items.filter(j => ACTIVE_WORK.includes(j.status));
          const historyItems = items.filter(j => !ACTIVE_WORK.includes(j.status));
          const roles = extra.roles?.roles ?? [];
          const enabled = workspace?.config?.enabledWorkers ?? [];
          const stats = [
            ['pulse', 'blue', L('正在处理', 'In progress'), activeItems.length, L('含排队与等待', 'incl. queued and waiting')],
            ['check', 'blue', L('已完成', 'Completed'), items.filter(j => j.status === 'completed').length, L('历史事项', 'past items')],
            ['note', 'neutral', L('备忘已保存', 'Memos saved'), (state.memos ?? items.filter(j => j.role === 'memo' && j.status === 'completed')).length, L('随手记与资料', 'quick notes & material')],
          ];
          const jobCard = j => h('article', { className: 'pa24-job', key: j.id },
            h('div', { className: 'pa24-row pa24-between' }, h('h3', null, j.title), badgeOf(j.status)),
            h('p', { className: 'pa24-meta' }, (j.origin === 'local' ? L('dsh 会话', 'dsh session') : j.origin === 'weixin' ? L('微信', 'WeChat') : L('飞书', 'Feishu')) + ' · ' + roleName(j.role)),
            j.progress && h('p', { className: 'pa24-note' }, j.progress),
            j.result && h('details', null, h('summary', null, L('查看处理结果', 'View result')), h('div', { className: 'pa24-note' }, j.result)),
            j.child_session_id && button('external', L('查看 Worker 会话', 'Open worker session'), () => ctx.uiWorkspace.openSession({ childSessionId: j.child_session_id, parentSessionId: j.parent_session_id, mode: 'continuable' }), { className: 'pa24-quiet' }),
            h('p', { className: 'pa24-meta' }, L('事项编号：' + j.id, 'Item ' + j.id)));
          return h('div', null,
            h('div', { className: 'pa24-stats' }, stats.map(([name, tone, label, value, hint]) =>
              h('div', { key: label, className: 'pa24-stat' }, tile(name, tone), h('div', null, h('div', { className: 'pa24-stat-label' }, label), h('strong', null, value), h('small', null, hint))))),
            h('section', { className: 'pa24-card' }, sectionHead('tasks', L('正在办理的事项', 'Items in flight'), L('进行中、排队和等待本人的事项。', 'Active, queued, and waiting items.')),
              activeItems.length ? activeItems.map(jobCard) : empty('chat', 'blue', L('下一件事，交给24私助', 'Hand the next thing to 24PA'), L('在飞书或这里发一段话，机器人会安排合适的 Worker，并把进度与结果带回来。', 'Send a message here or on Feishu; the bot picks the right worker and brings back progress and results.'),
                [button('chat', L('与24私助对话', 'Chat with 24PA'), openRobot, { key: 'chat', className: 'pa24-primary', disabled: busy || !workspace })]),
              !activeItems.length && h('div', { className: 'pa24-example' }, icon('info', { width: 16, height: 16 }), L('可以说：“记一下：下周讨论新的合作方向。”', 'Try: “Note: discuss the new partnership direction next week.”'))),
            historyItems.length > 0 && h('section', { className: 'pa24-card' }, sectionHead('check', L('历史事项', 'Item history'), L('已完成、未完成和已停止的事项。', 'Completed, failed, and stopped items.')), historyItems.map(jobCard)),
            h('section', { className: 'pa24-card' }, sectionHead('bot', L('Worker 可用状态', 'Worker availability'), L('启用来自当前配置；可用来自实际角色注册。', 'Enabled comes from config; availability comes from role registration.')),
              h('div', { className: 'pa24-ready' }, WORKER_IDS.map(id => {
                const role = roles.find(r => r.id === id);
                return h('div', { key: id, className: 'pa24-ready-item pa24-tone-' + (role?.available && enabled.includes(id) ? 'blue' : 'neutral') },
                  icon(role?.available && enabled.includes(id) ? 'check' : 'info', { width: 17, height: 17 }),
                  h('div', null, h('div', { className: 'pa24-row pa24-between' }, h('strong', null, roleName(id)),
                    h('span', { className: 'pa24-row' },
                      badge(enabled.includes(id) ? L('已启用', 'Enabled') : L('未启用', 'Disabled'), enabled.includes(id) ? 'blue' : 'neutral', enabled.includes(id) ? 'check' : 'close'),
                      role ? badge(role.available ? L('可用', 'Available') : L('不可用', 'Unavailable'), role.available ? 'blue' : 'amber', role.available ? 'check' : 'alert') : badge(L('尚未读取', 'Not read'), 'neutral', 'clock')))));
              }))));
        }

        function ActivityDetail({ state, button, openCard, tz }) {
          const workEvents = (state.work || []).map(j => ({
            id: 'work-' + j.id, at: j.updated_at || j.created_at, title: j.title, status: j.status,
            meta: (j.origin === 'local' ? L('本地会话', 'Local session') : j.origin === 'weixin' ? L('微信', 'WeChat') : L('飞书', 'Feishu')) + ' · ' + roleName(j.role), item: j, kind: 'work',
          }));
          const outboxKind = kind => ({ text: L('文本', 'Text'), card: L('卡片', 'Card'), audio: L('语音', 'Audio') }[kind] || kind);
          const outboxEvents = (state.outbox || []).map(o => ({
            id: 'outbox-' + o.id, at: o.sent_at || o.created_at, title: (o.channel === 'wecom' ? L('企微投递', 'WeCom delivery') : o.channel === 'local' ? L('本地投递', 'Local delivery') : L('飞书投递', 'Feishu delivery')) + ' · ' + outboxKind(o.kind),
            status: o.status, meta: o.dedup_key, item: o, kind: 'outbox',
          }));
          const events = [...workEvents, ...outboxEvents].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)).slice(0, 40);
          return h('section', null,
            sectionHead('pulse', null, L('实际事项与投递的只读时间线；异常提供原因与下一步。', 'Read-only timeline of real work and deliveries, with causes and next steps.'),
              button('shield', L('查看健康报告', 'Open health report'), () => openCard('healthcheck'), { className: 'pa24-quiet' }), 'blue'),
            events.length === 0
              ? h('div', { className: 'pa24-card' }, empty('clock', 'neutral', L('暂无运行记录', 'No activity yet'), L('事项处理或消息投递后，实际记录会出现在这里。', 'Real work and delivery events will appear here.')))
              : h('div', { className: 'pa24-card' }, events.map(event => h('article', { key: event.id, className: 'pa24-job' },
                  h('div', { className: 'pa24-row pa24-between' }, h('h3', null, event.title), badgeOf(event.status)),
                  h('p', { className: 'pa24-meta' }, date(event.at, tz) + ' · ' + event.meta),
                  event.kind === 'work' && event.item.progress && h('p', { className: 'pa24-note' }, event.item.progress),
                  event.kind === 'work' && event.item.result && h('details', null, h('summary', null, L('处理结果与诊断', 'Result and diagnostics')), h('div', { className: 'pa24-note' }, event.item.result)),
                  event.kind === 'work' && event.item.child_session_id && button('external', L('查看内部会话', 'Open internal session'), () => ctx.uiWorkspace.openSession({ childSessionId: event.item.child_session_id, parentSessionId: event.item.parent_session_id, mode: 'continuable' }), { className: 'pa24-quiet' }),
                  event.kind === 'outbox' && event.item.last_error && h('div', { className: 'pa24-error' }, h('strong', null, L('投递异常', 'Delivery error')), h('p', null, event.item.last_error), h('p', null, L('下一步：核对对应渠道与身份后重试；结果未知时先核对远端，不要重复创建。', 'Next: verify the channel and identity before retrying. If the result is unknown, reconcile remotely first.')))))));
        }

        // 二级详情：运行就绪（原 work tab 区块移入运行与维护分类）。
        function ReadinessDetail({ state }) {
          const readyItems = (state.readiness?.items || []).map(item => {
            const labels = { host: L('宿主', 'Host'), config: L('配置', 'Config'), postgres: L('业务账本', 'Ledger'), workspace: L('工作区', 'Workspace'), feishu: L('飞书接入', 'Feishu access'), 'vendor-cli': L('CLI 来源', 'CLI source'), sessions: L('固定会话', 'Fixed sessions') };
            const tier = item.state === 'ok' ? 'ok' : item.state === 'error' ? 'error' : 'warn';
            return h('div', { key: item.id, className: 'pa24-ready-item pa24-tone-' + STATUS[tier][1] },
              icon(STATUS[tier][2], { width: 17, height: 17 }),
              h('div', null,
                h('div', { className: 'pa24-row pa24-between' }, h('strong', null, labels[item.id] || item.id), statusBadge(tier)),
                h('p', { className: 'pa24-meta' }, technicalText(item.message))));
          });
          return h('section', { className: 'pa24-card' }, sectionHead('pulse', L('运行就绪', 'Readiness'), L('配置、账本与接入的真实状态；不把进程在线当作全部就绪。', 'Real state of config, ledger, and access; process-up alone does not mean ready.')),
            h('div', { className: 'pa24-ready' }, readyItems));
        }

        const backupOperation = operation => ({ create: L('备份产物', 'Backup artifact'), verify: L('完整性校验', 'Integrity verification'), restore_check: L('隔离恢复演练', 'Isolated restore drill') }[operation] || operation);
        const backupStatus = value => ({ running: L('进行中', 'Running'), succeeded: L('本项通过', 'This operation passed'), partial: L('部分检查未通过', 'Checks incomplete'), failed: L('失败', 'Failed'), interrupted: L('中断，待核对', 'Interrupted; check required') }[value] || value);
        function BackupRecordDetail({ id, binding, tz, revision }) {
          const [view, retry] = useRpc('backups.detail', { id, workspaceBinding: binding }, [id, binding, revision]);
          if (view.status === 'loading') return h('p', { role: 'status' }, L('正在读取记录…', 'Reading record…'));
          if (view.status === 'error') return h('div', { role: 'alert' }, view.error, h('button', { type: 'button', onClick: retry }, L('重试详情', 'Retry details')));
          if (view.data?.workspaceBinding !== binding || view.data?.record?.id !== id) return null;
          const record = view.data.record, result = record.result || {};
          const stepState = value => ({ passed: L('通过', 'Passed'), failed: L('失败', 'Failed'), not_checked: L('未检查', 'Not checked'), required: L('后续必做', 'Still required') }[value] || value);
          return h('section', { className: 'pa24-card pa24-backups' }, sectionHead('folder', backupOperation(record.operation), backupStatus(record.status), h('button', { type: 'button', onClick: retry }, L('刷新详情', 'Refresh details'))),
            fields([[L('备份位置', 'Backup location'), record.backup_dir || '—'], [L('隔离副本', 'Isolated copy'), record.target_dir || L('无持久副本', 'No retained copy')], [L('开始时间', 'Started'), date(record.started_at, tz)], [L('完成时间', 'Finished'), record.finished_at ? date(record.finished_at, tz) : L('尚未保存完成凭据', 'No completion receipt')]]),
            record.error && h('p', { role: 'alert' }, technicalText(record.error)), result.message !== record.error && h('p', null, technicalText(result.message)),
            h('p', { className: 'pa24-helper' }, L('备份产物、校验、隔离演练分别留档；通过本项不代表现场已恢复。凭据、远端对象和旧待发仍需核对。', 'Artifact creation, verification and drills are separate facts. Passing one does not prove production recovery. Credentials, remote objects and old deliveries still need reconciliation.')),
            // A step that passed with a warning (#336) opens like a failed one, so the warning is read without a click.
            (result.steps || []).map(step => h('details', { key: step.id, className: 'pa24-note', open: ['failed', 'not_checked'].includes(step.status) || step.warning === true },
              h('summary', null, stepState(step.status) + ' · ' + ({ files: L('备份清单与文件', 'Manifest and files'), isolation: L('执行隔离', 'Execution isolation'), ledger: L('实际账本', 'Restored ledger'), materials: L('原稿与审核快照', 'Originals and review snapshots'), skills: L('Skill 版本与资源', 'Skill versions and resources'), sessions: L('会话与附件', 'Sessions and attachments'), memory: L('记忆与删除保护', 'Memory and deletion protection'), 'remote-reconciliation': L('外部对象与旧待发', 'Remote objects and old deliveries'), credentials: L('凭据', 'Credentials'), cutover: L('人工切换', 'Manual cutover') }[step.id] || step.id) + (step.warning === true ? ' · ' + L('有警告', 'With a warning') : '')),
              h('p', null, technicalText(step.message)), step.evidence && h('pre', { className: 'pa24-json' }, JSON.stringify(step.evidence, null, 2)))),
            h('details', null, h('summary', null, L('范围、采集时间与版本', 'Scope, collection times and versions')), h('pre', { className: 'pa24-json' }, JSON.stringify({ coverage: result.coverage, capturedAt: result.capturedAt, sourceVersion: result.sourceVersion, manifestHash: record.manifest_hash, parts: result.parts }, null, 2))));
        }
        function BackupDetail({ state, config, button, openRobot }) {
          const binding = state.workspaceBinding, tz = tzOf(state);
          const [operation, setOperation] = React.useState('all'), [offset, setOffset] = React.useState(0), [tick, setTick] = React.useState(0), [selected, setSelected] = React.useState(null);
          const [view, setView] = React.useState({ key: '', status: 'loading', data: null, error: '' });
          const [task, setTask] = React.useState('backup_create'), [backupDir, setBackupDir] = React.useState(''), [targetDir, setTargetDir] = React.useState(''), [instruction, setInstruction] = React.useState(''), [note, setNote] = React.useState('');
          const key = JSON.stringify([binding, operation, offset]);
          React.useEffect(() => {
            const abort = new AbortController();
            setView(previous => ({ key, status: 'loading', data: previous.key === key ? previous.data : null, error: '' }));
            rpc('backups', { operation, offset, workspaceBinding: binding }, abort.signal).then(data => {
              if (data.workspaceBinding !== binding) throw new Error(L('工作区已变化，请刷新。', 'Workspace changed; refresh.'));
              if (!abort.signal.aborted) setView({ key, status: 'ready', data, error: '' });
            }).catch(error => { if (!abort.signal.aborted) setView(previous => ({ key, status: 'error', data: previous.key === key ? previous.data : null, error: error.message })); });
            return () => abort.abort();
          }, [key, tick]);
          React.useEffect(() => { const timer = setInterval(() => setTick(value => value + 1), 5000); return () => clearInterval(timer); }, []);
          React.useEffect(() => { setSelected(null); setInstruction(''); setNote(''); }, [binding, operation]);
          const current = view.key === key ? view : { status: 'loading', data: null, error: '' }, data = current.data;
          const prepare = () => {
            const requestId = 'backup-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36));
            const text = task === 'backup_create' ? L(`请为当前工作区创建一次联合备份，targetDir=${JSON.stringify(targetDir)}，requestId=${requestId}。备份形成后展示记录和实际覆盖范围。`,
              `Create one joint backup for the current workspace, targetDir=${JSON.stringify(targetDir)}, requestId=${requestId}. Show the resulting record and actual coverage.`)
              : task === 'backup_verify' ? L(`请校验当前工作区备份 ${JSON.stringify(backupDir)}，requestId=${requestId}。使用隔离副本核验实际账本、会话、原稿、Skill 和记忆，分别报告未检查项。`,
                `Verify the current workspace backup ${JSON.stringify(backupDir)}, requestId=${requestId}. Use an isolated copy to check the ledger, sessions, originals, Skills, and memories, reporting unchecked items separately.`)
                : L(`请先调用 backup_preview 预览 ${JSON.stringify(backupDir)} 的恢复保护与冲突。展示结果后由我确认，再使用返回的 previewToken 与 confirm=true 在全新目录 ${JSON.stringify(targetDir)} 执行 backup_restore_check，requestId=${requestId}。保留现场、当前记忆和删除标记；保持执行隔离。`,
                  `First call backup_preview for ${JSON.stringify(backupDir)} to preview restore protections and conflicts. After I confirm the result, use the returned previewToken with confirm=true to run backup_restore_check in the new directory ${JSON.stringify(targetDir)}, requestId=${requestId}. Preserve the current workspace, memories, and deletion markers; keep execution isolated.`);
            setInstruction(text); setNote('');
          };
          const copy = async () => { try { await navigator.clipboard.writeText(instruction); setNote(L('指令已复制；在本地会话发送后才开始执行。', 'Copied; execution begins only after sending in the local session.')); } catch { setNote(L('复制失败，请手工选中下方指令。', 'Copy failed; select the instruction below.')); } };
          return h(React.Fragment, null, h(ReadinessDetail, { state }),
            h('section', { className: 'pa24-card pa24-backups' }, sectionHead('folder', L('备份与恢复记录', 'Backup and recovery records'), L('持久展示三类独立事实；查询和刷新不会开始备份或恢复。', 'Three independent durable facts. Reading or refreshing starts no backup or restore.'), button('refresh', L('刷新记录', 'Refresh records'), () => setTick(value => value + 1), { className: 'pa24-quiet' }), 'blue'),
              h('label', { className: 'pa24-field' }, L('记录类型', 'Record type'), h('select', { value: operation, onChange: event => { setOperation(event.target.value); setOffset(0); } }, ['all', 'create', 'verify', 'restore_check'].map(value => h('option', { value, key: value }, value === 'all' ? L('全部', 'All') : backupOperation(value))))),
              current.status === 'loading' && h('p', { role: 'status' }, data ? L('正在刷新，暂时显示上次读取结果…', 'Refreshing; showing the previous result…') : L('正在读取备份记录…', 'Reading backup records…')),
              current.error && h('p', { role: 'alert' }, current.error + (data ? L('；以下为上次读取缓存。', '; showing cached results.') : ''), h('button', { type: 'button', onClick: () => setTick(value => value + 1) }, L('重试记录', 'Retry records'))),
              data && h('p', { className: 'pa24-meta' }, L('共 ', 'Total ') + data.total + L(' 条；账本：', ' records; ledger: ') + (config?.storage === 'postgres' ? 'PostgreSQL' : 'SQLite')),
              data && !data.total && h('p', null, operation === 'all' ? L('尚无持久备份记录。历史对话回报不会被推断成已校验或已恢复。', 'No durable backup records. Historical chat receipts are not inferred as verified or restored.') : L('当前筛选无记录。', 'No records match this filter.')),
              (data?.rows || []).map(row => h('div', { key: row.id, className: 'pa24-note' }, h('button', { type: 'button', onClick: () => { setSelected(row.id); setBackupDir(row.backup_dir || ''); } }, backupOperation(row.operation) + ' · ' + backupStatus(row.status)), h('p', { className: 'pa24-meta' }, date(row.started_at, tz)), h('p', { className: 'pa24-meta', style: { overflowWrap: 'anywhere' } }, row.backup_dir || row.target_dir || row.error))),
              data?.total > 20 && h('div', { className: 'pa24-row' }, h('button', { type: 'button', disabled: offset === 0, onClick: () => setOffset(Math.max(0, offset - 20)) }, L('上一页', 'Previous')), h('button', { type: 'button', disabled: offset + 20 >= data.total, onClick: () => setOffset(offset + 20) }, L('下一页', 'Next')))),
            selected && h(BackupRecordDetail, { key: binding + ':' + selected, id: selected, binding, tz, revision: JSON.stringify(data?.rows.find(row => row.id === selected)) }),
            h('section', { className: 'pa24-card' }, sectionHead('chat', L('本地维护入口', 'Local maintenance'), L('准备可核对的操作指令，再到本地24私助会话执行。', 'Prepare a reviewable instruction, then execute it in the local 24PA session.')),
              h('label', { className: 'pa24-field' }, L('操作', 'Operation'), h('select', { value: task, onChange: event => { setTask(event.target.value); setInstruction(''); } }, [['backup_create', L('创建备份', 'Create backup')], ['backup_verify', L('校验备份', 'Verify backup')], ['backup_restore_check', L('预览并引导恢复', 'Preview guided recovery')]].map(([value, label]) => h('option', { value, key: value }, label)))),
              task !== 'backup_create' && h('label', { className: 'pa24-field' }, L('备份绝对路径', 'Absolute backup path'), h('input', { value: backupDir, onChange: event => { setBackupDir(event.target.value); setInstruction(''); } })),
              task !== 'backup_verify' && h('label', { className: 'pa24-field' }, task === 'backup_create' ? L('备份目标父目录', 'Backup destination parent') : L('全新隔离目录（父目录须存在）', 'New isolated directory (parent must exist)'), h('input', { value: targetDir, onChange: event => { setTargetDir(event.target.value); setInstruction(''); } })),
              h('button', { type: 'button', disabled: task !== 'backup_create' && !backupDir.trim() || task !== 'backup_verify' && !targetDir.trim(), onClick: prepare }, L('生成维护指令', 'Prepare instruction')),
              instruction && h('div', null, h('textarea', { readOnly: true, value: instruction, rows: 5, 'aria-label': L('维护指令', 'Maintenance instruction') }), h('div', { className: 'pa24-row' }, h('button', { type: 'button', onClick: copy }, L('复制指令', 'Copy instruction')), button('chat', L('打开本地24私助会话', 'Open local 24PA session'), openRobot)), note && h('p', { role: 'status' }, note)),
              h('p', { className: 'pa24-helper' }, L('密钥与授权缓存不进入备份；远端平台内容只保留本地快照与引用。隔离检查后仍需核对原身份、外部对象、旧待发及凭据，再人工切换。', 'Credentials are excluded. Remote platforms are represented by local snapshots and references. Reconcile identity, remote objects, old deliveries and credentials before manual cutover.'))));
        }

        // arch-4: timezone resolves once through this helper — the snapshot
        // config is authoritative, the literal fallback covers the unbound state.
        const tzOf = state => (state.workspace && state.workspace.config ? state.workspace.config.timeZone : null) || 'Asia/Shanghai';

        // F22：wiki 资源行的查找与定档收敛一处（卡片 tier/body 与 WikiDetail 共用）。
        const wikiResource = state => (state.diagnostics && state.diagnostics.resources ? state.diagnostics.resources.find(r => r.id === 'wiki') : null);
        const resourceTierOf = row => (!row ? 'unchecked' : row.state === 'ok' ? 'ok' : ['error', 'mismatch'].includes(row.state) ? 'error' : row.state === 'missing' ? 'missing' : 'warn');

        // 二级详情：原 feishu tab 全量内容平移。
        function ConnectionEvidence({ state, platform, openRepair }) {
          const binding = state.workspaceBinding;
          const current = React.useRef(binding); current.current = binding;
          const [data, setData] = React.useState(null), [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false);
          const [scope, setScope] = React.useState(platform || 'all'), [sources, setSources] = React.useState([]);
          const [testAction, setTestAction] = React.useState(platform === 'wecom' ? 'wecom.push' : 'feishu.send');
          const [sourceId, setSourceId] = React.useState(''), [preview, setPreview] = React.useState(null), [approved, setApproved] = React.useState(false);
          const [cleanId, setCleanId] = React.useState(''), [identityApproved, setIdentityApproved] = React.useState(false), [feedback, setFeedback] = React.useState('');
          const requestId = React.useRef(null);
          const load = async () => {
            const owner = binding;
            const [health, catalog] = await Promise.all([rpc('health.snapshot', { workspaceBinding: owner }), rpc('sources', { workspaceBinding: owner })]);
            if (current.current !== owner) return;
            setData(health); setSources((catalog.entries || []).filter(row => !platform || row.platform === platform)); setError('');
          };
          React.useEffect(() => { let live = true; current.current = binding; setData(null); setSources([]); setPreview(null); setApproved(false); setCleanId(''); setFeedback('');
            void load().catch(failure => { if (live && current.current === binding) setError(failure.message); });
            return () => { live = false; current.current = null; };
          }, [binding, platform, state.workspace?.configVersion, state.diagnostics?.checkedAt, state.wecom?.checkedAt]);
          React.useEffect(() => { setPreview(null); setApproved(false); requestId.current = null; }, [testAction, sourceId]);
          React.useEffect(() => { setApproved(false); setIdentityApproved(false); }, [state.workspace?.configVersion, data?.identity?.observed?.ownerId, data?.identity?.observed?.authority]);
          const run = async work => { const owner = binding; setBusy(true); setFeedback(''); setError('');
            try { const message = await work(); if (current.current === owner) { setFeedback(message || L('操作已记录。', 'Action recorded.')); await load(); } }
            catch (failure) { if (current.current === owner) setError(failure.message); }
            finally { if (current.current === owner) setBusy(false); }
          };
          const names = { verified: L('已核验', 'Verified'), partial: L('部分可用', 'Partial'), unverified: L('未验证', 'Unverified'), unchecked: L('未检查', 'Unchecked'), disabled: L('未启用', 'Disabled'), no_activity: L('无活动', 'No activity'), fault: L('故障', 'Fault'), stale: L('证据已过期', 'Evidence expired') };
          const scopeNames = { workspace: L('工作区与账本', 'Workspace & ledger'), feishu: L('飞书', 'Feishu'), wecom: L('企业微信', 'WeCom'), sources: L('日历与待办来源', 'Calendar & todo sources'), materials: L('审核与听记', 'Review & minutes'), memory: L('结构化记忆', 'Structured memory'), skills: L('Skill 管理', 'Skill management'), plans: L('定时任务', 'Scheduled tasks'), models: L('模型路由', 'Model routing'), voice: L('语音', 'Voice'), backup: L('备份与恢复', 'Backup & recovery') };
          const rows = (data?.evidence || []).filter(row => !platform || row.scope === platform || row.scope.startsWith(platform + '.') || row.scope.startsWith('source:') && sources.some(source => 'source:' + source.id === row.scope));
          const tests = (data?.tests || []).filter(row => !platform || row.plan.platform === platform);
          const identityLabel = identity => identity ? `${identity.ownerId} · ${identity.authority}` : L('尚未核验', 'Not verified');
          const targetLabel = target => typeof target === 'string' ? target : `${target.platform} · ${target.sourceId} · ${target.resource?.id} · ${target.identity?.ownerId} · ${target.identity?.authority}`;
          const testTargetLabel = plan => targetLabel(plan.target) + (plan.identity ? ` · ${plan.identity.authority}` : '');
          return h('section', { className: 'pa24-card pa24-health' },
            sectionHead('shield', L('检查证据与明确测试', 'Evidence and explicit tests'), L('刷新只读已保存证据。主动检查不发消息、不创建对象、不读听记正文、不启动模型。', 'Refresh reads saved evidence; checks create no objects, send no messages, read no minutes, and invoke no model.'),
              h('button', { type: 'button', className: 'pa24-quiet', disabled: busy, onClick: () => void run(async () => { await load(); return L('已读取保存证据。', 'Saved evidence read.'); }) }, icon('refresh'), L('刷新证据', 'Refresh evidence'))),
            error && h('p', { role: 'alert', className: 'pa24-error' }, error, ' ', h('button', { type: 'button', disabled: busy, onClick: () => void run(load) }, L('重试读取', 'Retry read'))),
            feedback && h('p', { role: 'status', className: 'pa24-helper' }, technicalText(feedback)),
            !data && !error && h('p', { role: 'status' }, L('正在读取检查证据…', 'Reading evidence…')),
            h('div', { className: 'pa24-row' }, h('label', null, L('检查范围 ', 'Check scope '), h('select', { value: scope, onChange: event => setScope(event.target.value), disabled: busy },
              h('option', { value: 'all' }, L('全部模块', 'All modules')), Object.entries(scopeNames).map(([value, label]) => h('option', { key: value, value }, label)))),
              h('button', { type: 'button', disabled: busy, onClick: () => void run(async () => { const result = await rpc('action', { type: 'health.check', workspaceBinding: binding, ...(scope === 'all' ? {} : { scopes: [scope] }) }); return L('只读检查已完成，实际覆盖 ', 'Read-only check completed; covered ') + result.evidence.length + L(' 项证据。', ' evidence items.'); }) }, busy ? L('处理中…', 'Working…') : L('执行只读检查', 'Run read-only check'))),
            data && h('p', { className: 'pa24-meta' }, L('当前配置版本：', 'Current config version: ') + data.configVersion?.slice(0, 16) + ' · ' + L('读取时间：', 'Read at: ') + date(data.readAt, tzOf(state))),
            data && h(ReadAccess, { data, app: platform, tz: tzOf(state) }),
            rows.map(saved => {
              const owner = data.identity;
              const row = { ...saved, identityChanged: owner?.changed || [owner?.accepted_at, owner?.observed_at].some(at => Date.parse(at) > Date.parse(saved.checkedAt)) };
              const copy = evidenceText(row);
              return h('div', { className: 'pa24-resource', key: row.scope }, h('div', { className: 'pa24-row pa24-between' }, h('strong', null, scopeNames[row.scope] || row.scope), badge(names[row.state] || row.state, row.state === 'verified' ? 'green' : row.state === 'fault' ? 'danger' : 'neutral')),
              h('p', null, copy.message), h('p', { className: 'pa24-meta' }, copy.coverage), h('p', { className: 'pa24-meta' }, L('检查时间 ', 'Checked ') + date(row.checkedAt, tzOf(state)) + ' · ' + L('证据配置 ', 'Evidence config ') + row.configVersion?.slice(0, 16)),
              h('details', null, h('summary', null, L('影响与修复', 'Impact and repair')), h('p', null, copy.impact), copy.nextSteps.map((step, index) => h('div', { key: index }, step)), h('p', { className: 'pa24-meta' }, L('参数修改请到「参数配置」；修复后重新检查本项。', 'Edit Parameters, then recheck this scope.')), openRepair && h('button', { type: 'button', onClick: () => openRepair(row) }, L('定位修复配置', 'Open relevant configuration'))));
            }),
            data?.monitor && (!platform || platform === 'wecom') && h('details', null, h('summary', null, L('企业微信自动巡检', 'WeCom monitoring')), fields([
              [L('最近巡检', 'Last check'), date(data.monitor.checkedAt, tzOf(state))], [L('巡检频率', 'Cadence'), L('每 6 小时，只读', 'Every 6 hours, read-only')],
              [L('最近通知日', 'Last notification day'), data.monitor.notifiedDay || L('尚未通知', 'None')], [L('静默至', 'Silent until'), data.monitor.silentUntil ? date(data.monitor.silentUntil, tzOf(state)) : '—'],
              [L('通知错误', 'Notification error'), data.monitor.notificationError || '—'], [L('通知渠道', 'Notification channel'), data.monitor.notificationChannel || '—'],
              [L('通知投递状态', 'Notification delivery'), data.monitor.delivery?.status || '—'], [L('投递失败原因', 'Delivery error'), data.monitor.delivery?.last_error || '—'],
            ]), h('p', { className: 'pa24-meta' }, L('每天最多一条；问题持久去重。通知失败留在原渠道，不改投；恢复不清除主人暂停或其他阻断。', 'At most one notification per day; persistent deduplication, no channel fallback, no clearing unrelated blocks.'))),
            data?.identity?.changed && (!platform || platform === 'wecom') && h('div', { className: 'pa24-error' }, h('strong', null, L('企微绑定发生变化', 'WeCom binding changed')),
              h('p', null, L('原身份：', 'Previous: ') + identityLabel(data.identity.accepted)), h('p', null, L('当前检测：', 'Observed: ') + identityLabel(data.identity.observed)),
              h('label', { className: 'pa24-check' }, h('input', { type: 'checkbox', checked: identityApproved, onChange: event => setIdentityApproved(event.target.checked) }), L('我已核对原交办、待发和待审，确认使用以上新身份。', 'I have checked original work, pending deliveries, and reviews and confirm this identity.')),
              h('button', { type: 'button', disabled: busy || !identityApproved, onClick: () => void run(async () => { const result = await rpc('action', { type: 'health.identity-accept', workspaceBinding: binding, configVersion: data.configVersion, identity: data.identity.observed, confirm: true }); setIdentityApproved(false); return result.message; }) }, L('确认新绑定', 'Confirm new binding'))),
            h('details', null, h('summary', null, L('明确触发真实测试', 'Explicit real test')),
              h('p', { className: 'pa24-meta' }, L('以下动作会在原平台留下真实对象或消息，先预览目标再确认。', 'These actions leave real objects or messages. Preview the target before confirming.')),
              h('label', null, L('测试动作 ', 'Action '), h('select', { value: testAction, onChange: event => setTestAction(event.target.value), disabled: busy },
                (!platform || platform === 'feishu') && h('option', { value: 'feishu.send' }, L('发送飞书测试消息', 'Feishu test message')), (!platform || platform === 'wecom') && h('option', { value: 'wecom.push' }, L('发送企微测试消息', 'WeCom test message')), h('option', { value: 'source.create' }, L('创建来源测试对象', 'Create source test object')))),
              testAction === 'source.create' && h('label', null, L('登记来源 ', 'Registered source '), h('select', { value: sourceId, onChange: event => setSourceId(event.target.value), disabled: busy }, h('option', { value: '' }, L('请选择明确来源', 'Choose a source')), sources.filter(source => source.enabled && source.access === 'readwrite').map(source => h('option', { key: source.id, value: source.id }, `${source.name} · ${source.domain} · ${source.platform}`)))),
              h('button', { type: 'button', disabled: busy || testAction === 'source.create' && !sourceId, onClick: () => void run(async () => { const next = await rpc('health.test.preview', { workspaceBinding: binding, action: testAction, sourceId }); if (current.current === binding) { setPreview(next); setApproved(false); requestId.current = globalThis.crypto.randomUUID(); } return L('已生成测试预览，尚未执行。', 'Preview ready; no test executed.'); }) }, L('预览测试目标', 'Preview test target')),
              preview && h('div', { className: 'pa24-example' }, fields([[L('目标', 'Target'), testTargetLabel(preview.plan)], [L('动作', 'Action'), preview.plan.description], [L('费用', 'Cost'), preview.plan.cost], [L('残留与清理', 'Residue and cleanup'), preview.plan.residue]]),
                h('label', { className: 'pa24-check' }, h('input', { type: 'checkbox', checked: approved, onChange: event => setApproved(event.target.checked) }), L('确认对以上目标执行这一次测试', 'Confirm one test against this target')),
                h('button', { type: 'button', className: 'pa24-primary', disabled: busy || !approved, onClick: () => void run(async () => { const result = await rpc('action', { type: 'health.test', workspaceBinding: binding, requestId: requestId.current, ...preview, confirm: true }); setApproved(false); return L(`测试状态：${result.status} · ${result.result?.message || result.message || ''}`, `Test status: ${result.status} · ${technicalText(result.result?.message || result.message || '')}`); }) }, L('执行已确认测试', 'Execute confirmed test')))),
            tests.length > 0 && h('details', null, h('summary', null, L('测试记录、结果与清理', 'Test results and cleanup')), h('p', { className: 'pa24-meta' }, data.testCoverage), tests.map(test => h('div', { key: test.id, className: 'pa24-resource' }, h('strong', null, test.plan.parameters?.title || test.id),
              h('p', null, `${test.plan.action} · ${test.status} · ${testTargetLabel(test.plan)}`), h('p', null, test.result?.message || L('尚无确认回执；请先核对原目标。', 'No confirmed receipt; reconcile the original target first.')),
              test.result?.nativeId && h('p', { className: 'pa24-meta' }, L('原生对象：', 'Native object: ') + test.result.nativeId),
              test.result?.deliveryId && h('p', { className: 'pa24-meta' }, L('投递标识：', 'Delivery ID: ') + test.result.deliveryId + ' · ' + L('原生消息：', 'Native message: ') + (test.result.nativeMessageId || L('平台未返回', 'Not returned'))),
              h('p', { className: 'pa24-meta' }, test.cleanup?.message || test.result?.residue || test.plan.residue),
              test.status === 'succeeded' && test.plan.action === 'source.create' && !test.cleanup && h('div', null,
                h('label', { className: 'pa24-check' }, h('input', { type: 'checkbox', checked: cleanId === test.id, onChange: event => setCleanId(event.target.checked ? test.id : '') }), L('确认清理此测试对象', 'Confirm cleanup of this test object')),
                h('button', { type: 'button', disabled: busy || cleanId !== test.id, onClick: () => void run(async () => { const result = await rpc('action', { type: 'health.test.cleanup', workspaceBinding: binding, testId: test.id, confirm: true }); setCleanId(''); return result.cleanup?.message; }) }, L('清理测试对象', 'Clean up test object')))))),
            data?.traffic && h('details', null, h('summary', null, L('完整收发集合统计', 'Complete traffic totals')), h('p', { className: 'pa24-meta' }, data.traffic.coverage),
              fields((data.traffic.channels || []).map(row => [`${row.channel} · ${row.status}`, L(`${row.count} 条`, `${row.count} rows`)])), fields((data.traffic.inbox || []).map(row => [`${row.source} · ${row.kind} · ${row.status}`, L(`${row.count} 条`, `${row.count} rows`)]))));
        }

        function feishuProblem(code) {
          return ({
            connector: L('没有可用的飞书连接器。请在宿主插件页安装或修复官方飞书插件。', 'The Feishu connector is unavailable. Install or repair the official connector in Plugins.'),
            unconfigured: L('请在飞书插件中先关联应用，再登录本人账号。', 'Link an app in the Feishu plugin, then sign in with your own account.'),
            signedOut: L('尚未登录。请本人在飞书插件登录，再回来核验。', 'Sign in to the Feishu plugin yourself, then return here to check.'),
            expired: L('登录授权已过期或未核实。请到飞书插件重新授权。', 'Authorization expired or could not be verified. Sign in again in the Feishu plugin.'),
            app: L('登录应用与原应用不符。请切回原应用，原配置已保留。', 'This is a different app. Return to the original app. The previous settings are intact.'),
            owner: L('当前账号与原主人或刚才核验的账号不符。请切回本人账号。', 'The account differs from the owner or the account just checked. Switch back to your own account.'),
            tenant: L('企业身份已变化或无法确认，请核对原账号所属企业。', 'The organization changed or could not be confirmed. Check the original account.'),
            stale: L('本次核验已失效。请重新核验登录。', 'This check has expired. Check sign-in again.'),
            changed: L('工作区、配置、权限或目标已变化。请刷新并重新核验。', 'Workspace, settings, permissions or target changed. Refresh and check again.'),
            storage: L('快速接入仅支持 SQLite 工作区。仍可使用原配置入口。', 'Quick setup is available for SQLite workspaces. The original settings are still available.'),
            notApplied: L('配置已保存但重载失败。请到工作区核对生效版本，勿重复保存。', 'Saved, but reload failed. Check the active version in Workspace before trying again.'),
            denied: L('当前账号没有访问权限。请在飞书授权后重新核对。', 'This account lacks access. Grant permission in Feishu, then check again.'),
            deleted: L('目标已删除、归档或找不到。请重新获取列表并选择。', 'The target is deleted, archived or missing. Reload the list and choose again.'),
            name: L('请输入单行名称，最多 100 个字符、256 字节。', 'Enter a one-line name of up to 100 characters and 256 bytes.'),
            incomplete: L('未能完整读取列表。请重新获取，或在飞书核对。', 'The list is incomplete. Reload it or check in Feishu.'),
            exists: L('已有同名对象，请在列表中核对标识并选择。', 'An item with this name exists. Compare the IDs in the list and select it.'),
            disabled: L('该来源已停用。请先在参数配置中核对。', 'This source is disabled. Review it in Settings first.'),
            ambiguous: L('此资源已登记多次，请在参数配置中明确选择来源。', 'This resource has several registrations. Select the intended source in Settings.'),
            reconcile: L('已有创建记录，请先在飞书核对，再刷新列表选择已有资源。若确认不存在，可在飞书手动创建后再选，或使用其他名称。', 'Check Feishu for the previous attempt, then refresh and select the resource. If you confirm it does not exist, create it in Feishu or choose another name.'),
            partial: L('请先选择日历、清单和文档目录。', 'Choose a calendar, task list and docs folder first.'),
            credentials: L('还缺机器人应用凭据，请到参数配置核对。', 'Review the missing bot credentials in Settings.'),
            timeout: L('核验超时。请核对账号和实际目标后再继续。', 'Check timed out. Review your account and actual target before continuing.'),
            offline: L('连接中断。恢复后请先核对实际结果，再继续。', 'Connection lost. Verify the result after reconnecting before continuing.'),
          })[code] || L('无法核实飞书回执，请检查连接与授权后重试。', 'Could not verify the Feishu response. Check connectivity and authorization, then try again.');
        }

        function FeishuSetup({ helpers }) {
          const { state, offline, openFeishuPlugin, refresh, openCard } = helpers;
          const binding = state.workspaceBinding, config = state.workspace?.config;
          const [view, setView] = React.useState({}), [busy, setBusy] = React.useState(''), [name, setName] = React.useState(''), [query, setQuery] = React.useState('');
          const current = React.useRef(null), token = React.useRef(''), feedback = React.useRef(null);
          const invalidate = () => {
            current.current?.abort();
            current.current = null;
            if (token.current) void rpc('feishu.setup', { op: 'cancel', workspaceBinding: binding, token: token.current }).catch(() => {});
            token.current = '';
          };
          const leave = () => { invalidate(); setView({}); setBusy(''); setName(''); setQuery(''); };
          React.useEffect(() => () => invalidate(), [binding]);
          React.useEffect(() => {
            if (!busy && view.configVersion && view.configVersion !== state.workspace?.configVersion) {
              invalidate(); setView({ problem: 'changed' });
            }
          }, [busy, view.configVersion, state.workspace?.configVersion]);
          React.useEffect(() => {
            if (!view.expires) return;
            const timer = setTimeout(() => {
              if (!current.current) { invalidate(); setView({ problem: 'stale' }); }
            }, Math.max(0, view.expires - Date.now()));
            return () => clearTimeout(timer);
          }, [view.expires, busy]);
          React.useEffect(() => {
            if (!busy && (view.preview || view.problem || view.saved || view.created)) feedback.current?.focus();
          }, [busy, view]);
          if (!binding || !config) return null;
          const { account, page, preview } = view;
          const disabled = !!(busy || helpers.busy || offline);
          const labels = { calendar: L('日历', 'Calendar'), tasklist: L('任务清单', 'Task list'), folder: L('文档目录', 'Docs folder') };
          const access = { read: L('只读', 'Read only'), write: L('角色允许编辑', 'Editor role'), unknown: L('写入待验证', 'Writing unverified'), deleted: L('已删除或归档', 'Deleted or archived'), denied: L('权限不足', 'Insufficient permission') };
          const summary = item => h('div', { className: 'pa24-fs-name' }, h('strong', null, item.name || item.id),
            h('p', { className: 'pa24-meta' }, item.primary && L('本人主日历 · ', 'My primary calendar · '),
              item.shared && (item.kind === 'calendar' ? L('共享日历 · 新来源默认只看我参与的 · ', 'Shared calendar · New sources show my events · ')
                : L('共享清单 · 新来源默认只看我负责的 · ', 'Shared list · New sources show tasks I own · ')), access[item.access], ' · ', item.id));
          const run = async (op, payload = {}) => {
            if (disabled || current.current) return;
            if (op === 'check') invalidate();
            const abort = new AbortController();
            current.current = abort;
            setBusy(op);
            if (op === 'list') { setQuery(''); setName(''); }
            try {
              const next = await rpc('feishu.setup', { workspaceBinding: binding, op, token: token.current, ...payload }, abort.signal);
              if (current.current !== abort || next.workspaceBinding !== binding) return;
              if (next.saved || next.problem === 'notApplied') {
                await refresh().catch(() => {});
                if (current.current !== abort) return;
              }
              const clear = next.saved || next.token || op === 'check' || ['signedOut', 'expired', 'stale', 'app', 'owner', 'tenant', 'changed', 'notApplied', 'connector'].includes(next.problem);
              if (clear) token.current = next.token || '';
              setView({ ...(clear ? {} : { account, page: op === 'list' ? undefined : page, bound: view.bound, expires: view.expires,
                configVersion: view.configVersion, credentials: view.credentials, mode: view.mode, checkedAt: view.checkedAt }), ...next });
            } catch {
              if (current.current === abort) { token.current = ''; setView({ problem: 'offline' }); }
            } finally {
              if (current.current === abort) { current.current = null; setBusy(''); }
            }
          };
          const action = (image, label, op, payload = {}, primary = false) => h('button', { type: 'button', disabled, onClick: () => void run(op, payload), className: primary ? 'pa24-primary' : '' }, icon(image), label);
          const confirm = { bind: L('确认这是我的账号', 'Confirm my account'), save: L('确认保存目标', 'Save destination'), enable: L('确认启用飞书模式', 'Enable Feishu mode'), create: L('确认在飞书创建', 'Create in Feishu'), messages: L('确认接入飞书消息', 'Enable Feishu messaging') };
          const complete = !!(config.folderToken && config.tasklistId && config.calendarId);
          const rows = page?.items.filter(item => (item.name + ' ' + item.id).toLowerCase().includes(query.toLowerCase().trim()));
          const target = preview?.resources?.[0];
          const folder = parent => parent ? parent.name + ' · ' + parent.id : L('我的云空间', 'My Drive');
          return h('section', { className: 'pa24-card pa24-fs-setup', 'aria-busy': !!busy },
            sectionHead('plug', L('连接我的飞书', 'Connect my Feishu'), L('先在宿主「插件 → 飞书」关联应用并登录，再核验本人账号。核验不会创建资源。', 'Link an app and sign in under Plugins → Feishu, then check your account. Checking creates no resources.'), null, 'blue'),
            h('div', { className: 'pa24-row' },
              openFeishuPlugin && h('button', { type: 'button', disabled, onClick: openFeishuPlugin }, icon('external'), L('打开飞书插件', 'Open Feishu plugin')),
              action('refresh', account ? L('重新核验', 'Check again') : L('核验登录账号', 'Check sign-in'), 'check', {}, !account),
              (account || busy) && h('button', { type: 'button', disabled: busy === 'confirm', onClick: leave }, L('退出设置', 'Exit setup'))),
            config.larkProfile !== 'default' && h('p', { className: 'pa24-meta' }, L('正在核验具名配置，插件页仅管理当前生效账号。', 'Checking a named profile. The plugin page manages only the current account.'), ' ', config.larkProfile),
            busy && h('p', { role: 'status' }, busy === 'confirm' ? L('正在执行确认并核对回执…', 'Applying and checking the result…') : L('正在核验，请稍候…', 'Checking…')),
            account && h('div', { className: 'pa24-fs-identity' },
              h('div', { className: 'pa24-row' }, h('strong', null, account.name || account.owner), badge(view.bound ? L('已核对主人', 'Owner verified') : L('待本人确认', 'Awaiting your confirmation'), view.bound ? 'green' : 'amber')),
              h('p', { className: 'pa24-meta' }, account.owner, ' · ', L('应用 ', 'App '), account.appId, ' · ', account.tenant || L('企业待核验', 'Organization unverified'), ' · ', date(view.checkedAt, config.timeZone))),
            h('div', { tabIndex: -1, ref: feedback, className: 'pa24-fs-feedback', 'aria-live': 'polite' },
              (offline || view.problem) && h('p', { role: 'alert', className: 'pa24-error' },
                view.saved && L('已保存，随后复核未通过。', 'Saved, but the follow-up check failed. '), feishuProblem(offline ? 'offline' : view.problem),
                view.reason && ' ' + feishuProblem(view.reason)),
              !view.problem && view.saved && h('div', null, h('p', { role: 'status' },
                view.saved === 'bind' ? L('已保存本人账号。可以只接入消息，日历、清单和文档按需选择。', 'Account saved. Enable messaging alone or select resources as needed.')
                  : ['enable','messages'].includes(view.saved) ? view.connected ? L('机器人已启动。到应用页查看本人消息和对应回复的回执。', 'Bot started. Check your message and its reply receipt in Applications.') : L('飞书模式已保存，机器人尚未连接。', 'Feishu mode saved. Bot offline.')
                    : L('目标已生效，已复核读取权限。', 'Destination active. Read access checked.')), view.resources?.map(item => h('div', { key: item.kind }, summary(item)))),
              view.created && h('p', { role: 'status' }, L('已在飞书创建并核对。请在下方单独选择是否使用。', 'Created and checked in Feishu. Choose below whether to use it.')),
              preview && h('div', { className: 'pa24-fs-preview' },
                preview.action === 'bind' && h('p', null, L('将此账号设为当前工作区的主人。绑定后不能在此更换或清空，机器人暂不启用。', 'Make this account the owner of this workspace. It cannot be replaced or cleared here. The bot stays off.')),
                preview.action === 'create' && h('p', null, L('将在飞书新建', 'Create in Feishu '), labels[preview.kind], '「', preview.name, '」', preview.kind === 'folder' && ' · ' + folder(preview.parent), L('。只创建一个对象，不更改当前默认目标。', '. Creates one item without changing the current destination.')),
                preview.action === 'enable' && h('p', null, L('切换为飞书模式，使用已配置的应用凭据连接机器人。此操作不发送测试消息。', 'Switch to Feishu mode and connect the bot with the configured credentials. No test message will be sent.')),
                preview.action === 'messages' && h('p', null, L('将启用飞书机器人收发消息。保留已选来源，无需新授权日历、清单和文档。不会发送测试消息或启用晨报。', 'Start bot messaging and keep existing sources. No additional calendar, task or document access, test message or briefing schedule.')),
                preview.action === 'save' && h('p', null, target.kind === 'folder'
                  ? config.wikiNodeToken ? L('更改备用目录。笔记仍优先保存到原知识库，不搬移历史文件。', 'Change the fallback folder. The existing wiki keeps priority. No files move.')
                    : L('以后在此目录保存文档，不搬移历史文件。', 'New documents will use this folder. Existing files stay in place.')
                  : L('将飞书设为本项默认渠道，使用以下来源。保留原有计划、来源和历史。', 'Use Feishu and the source below by default for this category. Existing plans, sources and history stay in place.')),
                preview.resources?.map(item => h('div', { key: item.kind }, labels[item.kind],
                  preview.action === 'messages' && item.kind === 'calendar' && item.primary
                    ? h('p',null,L('保留原主日历登记，本次未核验读取或写入权限。','Your original primary calendar stays registered. Read and write access were not checked.'))
                    : summary(item))),
                preview.impact && h(ConfigurationImpact, { impact: { data: preview.impact } }),
                h('div', { className: 'pa24-row' },
                  action('check', confirm[preview.action], 'confirm', { ticket: preview.ticket, impactVersion: preview.impact?.version, confirm: true }, true),
                  h('button', { type: 'button', disabled, onClick: () => preview.action === 'bind' ? leave() : setView({ ...view, preview: undefined }) }, L('取消', 'Cancel'))))),
            view.bound && !preview && h('div', { className: 'pa24-fs-options' },
              view.mode === 'demo' && h('div', { className: 'pa24-helper' },
                h('p', null, L('只想接收晨报？先接入飞书消息，随后在晨报里选择接收时间。', 'To receive a briefing, start messaging here and set the schedule in Morning briefing.')),
                view.credentials ? action('chat', L('预览接入飞书消息', 'Preview messaging'), 'messagesPreview', {}, true)
                  : h('button', { type: 'button', disabled, onClick: () => openCard('config', null, { section: 'feishuCredentials' }) },
                    L('补充机器人凭据', 'Add bot credentials'))),
              view.mode === 'feishu' && h('button', { type: 'button', disabled, onClick: () => helpers.openApps('feishu') },
                L('查看飞书收发记录', 'Check Feishu receipts')),
              h('small', null, L('按需选择资料，接收消息可跳过。', 'Optional resources for reading or saving.')),
              h('div', { className: 'pa24-row' }, action('calendarRange', L('选择日历', 'Choose calendar'), 'list', { kind: 'calendar' }),
                action('tasks', L('选择任务清单', 'Choose task list'), 'list', { kind: 'tasklist' }),
                action('folder', L('选择文档目录', 'Choose docs folder'), 'list', { kind: 'folder' })),
              page && h('div', { className: 'pa24-fs-browser' },
                h('div', { className: 'pa24-row' }, h('h3', null, labels[page.kind], page.kind === 'folder' && ' · ' + folder(page.parent)),
                  page.parent && action('folder', L('返回云空间', 'Back to My Drive'), 'list', { kind: 'folder' }),
                  h('input', { type: 'search', value: query, disabled, onChange: e => setQuery(e.target.value), 'aria-label': L('在本页筛选', 'Filter this page'), placeholder: L('按名称筛选本页', 'Filter this page by name') })),
                h('div', { className: 'pa24-fs-items' },
                  rows.length === 0 && h('p', { className: 'pa24-meta' }, page.items.length ? L('本页没有匹配项。', 'No matches on this page.') : L('本页没有可列出的资源。', 'No resources on this page.')),
                  rows.map(item => h('div', { key: item.id, className: 'pa24-row pa24-fs-item' }, summary(item),
                    !['deleted', 'denied'].includes(item.access) && h('div', { className: 'pa24-row' },
                      item.kind === 'folder' && action('folder', L('进入', 'Open'), 'list', { kind: 'folder', into: item.id }),
                      action('check', L('选择', 'Select'), 'preview', { id: item.id }))))),
                page.more && action('refresh', L('下一页', 'Next page'), 'list', { kind: page.kind, next: true }),
                page.kind !== 'calendar' && h('div', { className: 'pa24-row' },
                  h('label', null, L('新建专用', 'Create a dedicated '), labels[page.kind], h('input', { value: name, disabled, maxLength: 100, onChange: e => setName(e.target.value), placeholder: L('名称', 'Name') })),
                  action('plus', L('预览创建', 'Preview creation'), 'createPreview', { name }))),
              view.mode === 'demo' && complete && view.credentials &&
                action('plug', L('核对所有资料并预览启用', 'Check all resources and preview activation'), 'enablePreview')));
        }

        function FeishuDetail({ state, busy, button, openRobot, openRepair }) {
          const workspace = state.workspace, config = workspace ? workspace.config : null, tz = tzOf(state);
          const check = state.diagnostics;
          const cli = check ? check.cli : null;
          const auth = check ? check.auth : null;
          // arch-5: the resource tier cascade has one home (resourceTierOf);
          // diagnosis is only the badge rendering of it plus the unconfigured shell.
          const diagnosis = (item, configured = true) => !item
            ? statusBadge(configured ? 'unchecked' : 'missing')
            : statusBadge(resourceTierOf(item));
          const pendingOutbox = String((state.outbox || []).filter(o => ['pending', 'sending', 'unknown'].includes(o.status)).length) + L(' 条', ' pending');
          const resourceRows = [['folder', L('文档目录', 'Docs folder'), config ? config.folderToken : null, 'folder'], ['wiki', L('知识库', 'Wiki node'), config ? config.wikiNodeToken : null, 'wiki'], ['tasklist', L('任务清单', 'Task list'), config ? config.tasklistId : null, 'tasks'], ['calendar', L('本人日历', 'Owner calendar'), config ? config.calendarId : null, 'calendar']].map(([id, label, value]) => {
            const resource = check && check.resources ? check.resources.find(r => r.id === id) : null;
            return h('div', { key: id, className: 'pa24-resource' },
              h('div', { className: 'pa24-row' },
                h('div', { style: { flex: 1, minWidth: 0 } }, h('h3', null, label), h('p', null, value || L('尚未配置', 'Not configured yet'))),
                diagnosis(resource, !!value)),
              resource ? h('p', null, technicalText(resource.message)) : null);
          });
          return h('div', { className: 'pa24-grid' },
            h(ConnectionEvidence, { state, platform: 'feishu', openRepair }),
            h('section', { className: 'pa24-card' },
              sectionHead('plug', L('飞书接入', 'Feishu access'), L('用自然语言配置，在这里查阅接入情况。', 'Configure in natural language; review the access state here.'),
                h('div', { className: 'pa24-row' },
                  button('refresh', busy ? L('检查中…', 'Checking…') : L('检查接入状态', 'Check access'), () => rpc('action', { type: 'health.check', scopes: ['feishu'], workspaceBinding: state.workspaceBinding })),
                  button('chat', L('通过对话配置', 'Configure in chat'), openRobot)), 'blue'),
              fields([
                [L('lark-cli profile', 'lark-cli profile'), badge(config ? config.larkProfile : L('未配置', 'Not configured'), 'neutral')],
                [L('接入模式', 'Mode'), config && config.mode === 'feishu' ? L('飞书模式', 'Feishu mode') : L('体验模式 · 未连接飞书', 'Demo · not connected to Feishu')],
                [L('上次检查', 'Last check'), check ? date(check.checkedAt, tz) : L('尚未检查，点击右上方按钮开始', 'Not checked yet — click the button above to start')],
              ]),
              h('div', { className: 'pa24-helper' }, L('可以说：“检查飞书接入，告诉我还缺什么。” 检查只读取，不创建飞书对象。', 'Try: “Check the Feishu access and tell me what is missing.” Checks are read-only and create no Feishu objects.'))),
            h('section', { className: 'pa24-card' },
              h('div', { className: 'pa24-row pa24-between' }, h('h2', null, L('机器人连接', 'Bot connection')), badge(state.transport && state.transport.connected ? L('长连接已启动', 'Connected') : L('未启动', 'Not started'), state.transport && state.transport.connected ? 'blue' : 'neutral', 'plug')),
              fields([
                [L('连接状态', 'Connection'), (state.transport && technicalText(state.transport.message)) || (state.transport && state.transport.connected ? L('长连接运行中（无报错）', 'Running (no errors)') : L('未启动', 'Not started'))],
                [L('最近收到本人消息', 'Last owner message in'), date(state.transport ? state.transport.lastReceivedAt : null, tz)],
                [L('最近发送获平台确认', 'Last send acknowledged'), date(state.transport ? state.transport.lastSentAt : null, tz)],
                [L('待发消息', 'Outbox pending'), pendingOutbox],
              ]),
              h('p', { className: 'pa24-helper' }, L('建议在飞书发一条 /24pa 实测收发；连接正常不代表消息一定送达，发送后以收发记录为准。', 'Send /24pa on Feishu to verify both directions; a healthy connection does not guarantee delivery — trust the send log.'))),
            h('section', { className: 'pa24-card' },
              h('div', { className: 'pa24-row pa24-between' }, h('h2', null, L('CLI 与账号登录', 'CLI & account sign-in')), diagnosis(auth)),
              fields([
                [L('CLI 来源', 'CLI source'), cli ? technicalText(cliSourceText(cli)) : L('尚未检查', 'Not checked')],
                [L('CLI 版本', 'CLI version'), cli ? cli.version : L('尚未检查', 'Not checked')],
                [L('账号登录', 'Account sign-in'), auth ? technicalText(auth.message) : L('尚未检查', 'Not checked')],
                [L('登录账号', 'Signed-in user'), auth ? auth.userName : L('尚未取得', 'Not acquired')],
                [L('用户令牌', 'User token'), auth ? auth.tokenStatus : L('尚未确认', 'Unconfirmed')],
              ]),
              // #307: linking the app and signing in are the official Feishu plugin's operations, done by the owner on the host's Plugins page.
              h('p', { className: 'pa24-helper' }, cliSourceLine(cli, 'lark-cli'),
                L('关联应用与登录由本人在宿主「插件」页的「飞书插件」里完成，这里只显示只读检查的结果。', 'Link the app and sign in on that plugin\'s block of the host\'s Plugins page; what shows here is the read-only check.')),
              h('details', null, h('summary', null, L('路径与身份明细', 'Path & identity details')),
                fields([
                  [L('CLI 路径', 'CLI path'), cli ? h('span', { className: 'pa24-ellip', title: cli.path }, cli.path) : L('尚未检查', 'Not checked')],
                  [L('CLI open_id', 'CLI open_id'), auth ? h('span', { className: 'pa24-ellip', title: auth.openId }, auth.openId) : L('尚未取得', 'Not acquired')],
                  [L('配置主人', 'Configured owner'), config ? h('span', { className: 'pa24-ellip', title: config.ownerOpenId }, config.ownerOpenId) : L('未配置', 'Not configured')],
                ]))),
            h('section', { className: 'pa24-card' },
              sectionHead('folder', L('使用的飞书资源', 'Feishu resources in use'), L('检查结果仅代表可读性；写入由实际任务回执验证。', 'Checks prove readability only; writes are verified by real task receipts.')),
              resourceRows,
              h('details', null, h('summary', null, L('配置来源与生效时间', 'Source & effective time')),
                fields([[L('配置来源', 'Source'), (workspace ? workspace.path : '') + '/AGENTS.md'], [L('生效时间', 'Effective at'), date(workspace ? workspace.loadedAt : null, tz)], [L('文件与生效版本', 'File vs. effective version'), check && check.source ? technicalText(check.source.message) : L('尚未检查', 'Not checked')]]))));
        }

        // 二级详情：飞书知识库（F22 转正——落库节点配置与可读性诊断）。
        function WikiDetail({ state, button, openRobot }) {
          const config = state.workspace ? state.workspace.config : null;
          const row = wikiResource(state);
          return h('div', null,
            sectionHead('folder', L('飞书知识库', 'Feishu wiki'), L('备忘与手写待审文档的落库节点；未配置时回退文档目录。', 'Where memos and pending review docs land; falls back to the docs folder when unset.'),
              h('div', { className: 'pa24-row' },
                button('refresh', L('检查接入状态', 'Check access'), () => rpc('action', { type: 'health.check', scopes: ['feishu'], workspaceBinding: state.workspaceBinding })),
                button('chat', L('通过对话配置', 'Configure in chat'), openRobot, { className: 'pa24-quiet' })), 'blue'),
            h('section', { className: 'pa24-card' },
              fields([
                [L('节点 token（wikiNodeToken）', 'Node token (wikiNodeToken)'), config && config.wikiNodeToken ? h('span', { className: 'pa24-ellip', title: config.wikiNodeToken }, config.wikiNodeToken) : L('未配置（可选）', 'Not configured (optional)')],
                [L('可读性诊断', 'Readability'), row ? row.message : L('尚未检查，点击上方按钮开始', 'Not checked yet — click the button above to start')],
                [L('落库去向', 'Landing target'), config && config.wikiNodeToken ? L('备忘与手写待审文档都建到该知识库节点下', 'Memos and pending review docs land under this wiki node') : L('回退文档目录（folderToken）', 'Falls back to the docs folder (folderToken)')],
              ]),
              h('div', { className: 'pa24-helper' }, L('待审文档直接建在知识库里，审核卡片即「写完了请审核」通知；批准或退回走版本状态机，文档位置不变。', 'Pending review docs are created inside the wiki; the review card is the “done, please review” notice. Approve/reject work through the version state machine and never move the doc.'))));
        }

        const minutesReadLabel = read => read?.state === 'failed' ? L('本次读取失败', 'Read failed')
          : read?.state === 'succeeded' && read.recording_id ? L('本次已读取指定听记正文', 'Recording text read successfully')
          : L('正文或原始编号未核实', 'Text or recording ID unverified');
        // 二级详情：QwenNote 听记（F18 WP3 的面板落点，状态来自维护健康）。
        function MinutesDetail({ state, extra, button, openRobot, openCard }) {
          const config = state.workspace ? state.workspace.config : null;
          const cap = extra.health?.capabilities?.find(row => row.id === 'qwennote-channel');
          const configured = qwennoteConfigured(config);
          const [view, refresh] = useRpc('minutes', {}, [state.workspaceBinding]);
          const minutes = view.data?.workspaceBinding === state.workspaceBinding ? view.data : null;
          return h('div', null,
            sectionHead('note', L('QwenNote 听记', 'QwenNote minutes'), L('仅在本地对话中按需读取听记。一次成功只证明当时读到了该份正文。', 'Read recordings on request in local chat. A successful read applies only to that recording at that time.'),
              h('div', { className: 'pa24-row' },
                button('code', L('打开本地工具配置', 'Open local tool config'), () => openCard('config', 'pa24-extra-tools'), { className: 'pa24-quiet' }),
                button('chat', L('在本地查询或读取听记', 'Query or read minutes in local chat'), openRobot, { className: 'pa24-quiet' }),
                button('refresh', L('刷新接入记录', 'Refresh connection records'), refresh, { disabled: view.status === 'loading' })), 'amber'),
            view.status === 'error' && h('p', { role: 'alert', className: 'pa24-error' }, view.error),
            h('section', { className: 'pa24-card' },
              fields([
                [L('工作区放行', 'Workspace allowance'), configured ? (config.extraLocalTools || []).filter(name => name.startsWith('mcp__qwennote__')).join(L('、', ', ')) : L('尚未放行（可在参数表单的高级工具区配置）', 'Not allowed yet (configure in the advanced tools section)')],
                [L('通道健康', 'Channel health'), cap ? knownText(cap.message) || L('请核对通道状态', 'Check channel status') : L('尚无健康结论；在运行与维护读取健康状态后显示', 'No health verdict yet — shows after reading health under Operations & maintenance')],
                [L('工具挂载', 'Tool mount'), minutes ? minutes.mounted == null ? L('尚未核验本地会话挂载', 'Local session mount not checked') : minutes.mounted ? L('已挂载（不等于可读）', 'Mounted (readability unproven)') : L('未挂载', 'Not mounted') : view.status === 'loading' ? L('正在读取…', 'Loading…') : L('尚未核实', 'Unverified')],
                [L('最近一次读取', 'Last read'), !minutes ? L('尚未核实', 'Unverified') : minutes.lastRead ? [minutesReadLabel(minutes.lastRead), minutes.lastRead.recording_id, date(minutes.lastRead.read_at, config?.timeZone), minutes.lastRead.tool_name].filter(Boolean).join(' · ') : L('尚无本工作区当前配置的实际读取回执', 'No actual read receipt for the current workspace configuration')],
              ]),
              nextStrip(L('首次接入请在宿主中连接听记，由本人完成浏览器授权，再在本地工具配置中放行所需读取工具。', 'Connect QwenNote in the host, authorize in your browser, then allow the required read tools in local tool settings.')),
              h('div', { className: 'pa24-helper' }, L('普通刷新不读取听记。请在本地对话先查询、读取，再明确选择保存哪份资料；所选文字可整理成草稿并进入审核，候选行动另行授权。不自动改源、同步全库或写记忆。', 'Refresh does not read minutes. Query and read in local chat, then explicitly choose material to save as a draft for review. Actions need separate authorization; no automatic source edits, library sync, or memory writes.')),
              button('pen', L('查看资料审核与候选行动', 'Open material review and actions'), () => openCard('review')),
              minutes?.tools?.length > 0 && h('details', null, h('summary', null, L('本地已挂载工具', 'Mounted local tools')), h('ul', null, minutes.tools.map(tool => h('li', { key: tool.name }, tool.name + (tool.description ? ' · ' + tool.description : '')))))));
        }

        // F19：tts 引擎是否启用（多卡判断收敛一处；none/未配置都按关闭）。
        const voiceOn = config => !!config?.tts?.engine && config.tts.engine !== 'none';

        const todoModels = new Map();
        function TodoDetail(helpers) {
          const { state, tz, button, openRobot, openCard } = helpers, binding = state.workspaceBinding;
          const initialRole = state.workspace?.config?.preferences?.todoFilter || '';
          if (!todoModels.has(binding) || todoModels.get(binding).initialRole !== initialRole) todoModels.set(binding, { initialRole, source: '', role: initialRole, status: 'open', deadline: 'all', query: '', offset: 0, draft: '', draftFocus: 0 });
          const model = todoModels.get(binding), [, redraw] = React.useReducer(n => n + 1, 0);
          const preset = helpers.detailPreset?.card === 'work' ? helpers.detailPreset.value : null, presetKey = JSON.stringify(preset || null), appliedPreset = React.useRef('');
          if (preset && appliedPreset.current !== presetKey) {
            Object.assign(model, { source: '', role: '', status: 'open', deadline: 'all', query: '', offset: 0, ...preset, draft: '', draftFocus: 0 });
            appliedPreset.current = presetKey;
          }
          const [view, setView] = React.useState({ key: '', data: null, busy: false, error: '', mode: 'read' });
          const [catalog, setCatalog] = React.useState({ key: '', entries: [], config: null, error: '', busy: false });
          const [sourceEpoch, reloadSources] = React.useReducer(n => n + 1, 0), [readEpoch, retryRead] = React.useReducer(n => n + 1, 0);
          const [drawerOpen, setDrawerOpen] = React.useState(false), [notice, setNotice] = React.useState('');
          const sequence = React.useRef(0), catalogSequence = React.useRef(0), draftRef = React.useRef(null), limit = 20;
          const args = JSON.stringify({ ...(model.source ? { sourceId: model.source } : {}), ...(model.role ? { role: model.role } : {}), status: model.status, deadline: model.deadline, query: model.query, offset: model.offset, limit, workspaceBinding: binding });
          const validate = result => {
            if (result.workspaceBinding !== binding || !Array.isArray(result.tasks) || !Array.isArray(result.sources) || !result.counts) throw new Error(L('待办响应或工作区不匹配，请刷新重试。', 'Todo response or workspace changed. Refresh and retry.'));
            return result;
          };
          const adoptCatalog = result => ({ key: binding, entries: result.entries.filter(row => row.domain === 'todo'), config: result.config, busy: false, error: '' });
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++catalogSequence.current;
            setCatalog(old => ({ key: binding, entries: old.key === binding ? old.entries : [], config: old.key === binding ? old.config : null, busy: true, error: '' }));
            void rpc('sources', { workspaceBinding: binding }, abort.signal).then(result => {
              if (result.workspaceBinding !== binding || !result.config || !Array.isArray(result.entries) || !result.entries.every(row => row && typeof row.id === 'string' && typeof row.domain === 'string' && typeof row.name === 'string')) throw new Error(L('待办来源响应或工作区不匹配。', 'Todo source response or workspace mismatch.'));
              if (!abort.signal.aborted && epoch === catalogSequence.current) setCatalog(adoptCatalog(result));
            }).catch(error => { if (!abort.signal.aborted && epoch === catalogSequence.current) setCatalog(old => ({ ...old, busy: false, error: error.message })); });
            return () => { abort.abort(); catalogSequence.current++; };
          }, [binding, sourceEpoch]);
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++sequence.current;
            setView(old => ({ key: args, data: old.key === args ? old.data : null, busy: true, error: '', mode: 'read' }));
            void rpc('todos', JSON.parse(args), abort.signal).then(result => {
              if (!abort.signal.aborted && epoch === sequence.current) setView({ key: args, data: validate(result), busy: false, error: '', mode: 'read' });
            }).catch(error => { if (!abort.signal.aborted && epoch === sequence.current) setView(old => ({ ...old, busy: false, error: error.originalMessage || error.message, mode: 'read' })); });
            return () => { abort.abort(); sequence.current++; };
          }, [args, readEpoch]);
          React.useEffect(() => { if (model.draftFocus && model.draft) { draftRef.current?.focus(); draftRef.current?.scrollIntoView?.({ block: 'nearest' }); } }, [model.draftFocus, binding]);
          const verify = async sourceId => {
            const epoch = ++sequence.current, request = JSON.parse(args);
            setView(old => ({ key: args, data: old.key === args ? old.data : null, busy: true, error: '', mode: 'verify' }));
            try {
              const verified = validate(await rpc('action', { type: 'todos.verify', ...request, ...(sourceId ? { sourceId } : {}) }));
              if (epoch !== sequence.current) return;
              const result = sourceId ? validate(await rpc('todos', request)) : verified;
              if (epoch === sequence.current) { setView({ key: args, data: result, busy: false, error: '', mode: 'read' }); reloadSources(); await helpers.refresh(); }
            } catch (error) { if (epoch === sequence.current) setView(old => ({ ...old, busy: false, error: error.originalMessage || error.message, mode: 'verify' })); }
          };
          const change = (key, value) => { model[key] = value; if (key !== 'offset' && key !== 'draft') model.offset = 0; redraw(); };
          const select = (label, key, options) => h('label', { className: 'pa24-field' }, label, h('select', { value: model[key], onChange: event => change(key, event.target.value) }, options.map(([value, title]) => h('option', { key: value, value }, title))));
          const data = view.key === args ? view.data : null, registrations = catalog.key === binding ? catalog.entries : [], activeConfig = catalog.key === binding ? catalog.config : null;
          const prepare = (action, task, location) => {
            const actionNames = { record: ['记录待办', 'record a todo'], edit: ['延期或修改', 'reschedule or edit this todo'], complete: ['完成待办', 'complete this todo'], cancel: ['取消待办', 'cancel this todo'] };
            const actionName = L(...actionNames[action]);
            const targetId = model.source || activeConfig?.defaults?.todo || '', target = registrations.find(row => row.id === targetId);
            const scope = task ? L(`原待办：${task.summary}，guid=${task.guid}，objectId=${task.objectId}。来源：${location.sourceName}（sourceId=${location.sourceId}）。`,
              `Original todo: ${task.summary}, guid=${task.guid}, objectId=${task.objectId}. Source: ${location.sourceName} (sourceId=${location.sourceId}).`)
              : targetId ? L(`写入来源：${target?.name || targetId}（sourceId=${targetId}）。`, `Write source: ${target?.name || targetId} (sourceId=${targetId}).`)
                : L('尚未设置默认写入目标，请明确唯一来源，不要擅自改投。', 'No default write target is set. Specify one source explicitly; do not redirect it.');
            model.draft = L(`请帮我${actionName}。${scope}${task ? '' : '内容：请补充。负责人默认我本人，未给截止时请保留未设置。仅记录业务工作，不自动交办助理执行。'}${action === 'edit' ? '新内容或截止：请补充。' : action === 'complete' || action === 'cancel' ? '请按原平台核对本人份额与整项影响，有歧义时先确认。' : ''}`,
              `Please ${actionName}. ${scope}${task ? '' : ' Content: please provide. Default assignee: me. Leave the deadline unset if not specified. Record business work only; do not assign it to the assistant for execution.'}${action === 'edit' ? ' New content or deadline: please provide.' : action === 'complete' || action === 'cancel' ? ' Check my share and the whole-item impact on the original platform; confirm first if anything is ambiguous.' : ''}`);
            model.draftFocus = (model.draftFocus || 0) + 1; setNotice(''); redraw();
          };
          const emptyState = () => {
            const filtered = Boolean(model.source || model.role || model.query.trim() || model.deadline !== 'all' || model.status !== 'open');
            if (data.count > 0) return empty('tasks', 'neutral', L('当前页没有待办', 'No todos on this page'), data.complete ? L('完整筛选结果仍在其他页，请返回上一页。', 'Other pages still contain filtered results; return to the previous page.') : L('当前可展示结果可能在其他页；范围未完整核验。', 'Available observations may be on other pages; coverage is incomplete.'), button('arrow', L('上一页', 'Previous'), () => change('offset', Math.max(0, model.offset - limit))));
            if (!data.sources.length) return empty('tasks', 'neutral', L('尚未登记待办来源', 'No todo sources'), L('登记并核验来源后才能查阅；当前状态不代表没有待办。', 'Register and verify sources before reading; this does not mean there are no todos.'), button('settings', L('配置待办来源', 'Configure sources'), () => setDrawerOpen(true)));
            if (!data.complete) return empty('tasks', 'amber', L('当前没有可展示待办', 'No displayable todos'), L('逐来源查看缺失原因并重试；未完整核验不等于全部完成。', 'Inspect source gaps and retry; incomplete coverage does not prove everything is complete.'), button('refresh', L('核验待办', 'Verify todos'), () => verify(), { disabled: view.busy }));
            if (data.fresh) return empty('tasks', 'neutral', filtered ? L('当前筛选没有匹配待办', 'No todos match this filter') : L('当前范围没有待办', 'No todos in this scope'), filtered ? L('可以调整来源、角色、状态、截止或搜索词。', 'Adjust source, role, status, deadline, or search text.') : L('本次完整核验没有发现符合当前条件的待办。', 'This complete verification found no matching todos.'), button('plus', L('记录待办', 'Record todo'), () => prepare('record')));
            return empty('tasks', 'neutral', filtered ? L('保存的完整观察中没有匹配', 'No match in saved complete observations') : L('保存的完整观察为空', 'Saved complete observations are empty'), L('这是普通查阅结果，未在本次访问原平台；需要最新状态时再明确核验。', 'This ordinary read did not access the platforms; explicitly verify when current state is needed.'), button('refresh', L('核验待办', 'Verify todos'), () => verify(), { disabled: view.busy }));
          };
          const enabled = data?.sources.filter(row => row.state !== 'disabled') || [];
          return h('section', { className: 'pa24-calendar-detail pa24-todo-detail', 'data-testid': 'todo-detail' },
            sectionHead('tasks', L('待办', 'Todos'), L('逾期、今日到期与原平台业务状态优先。记录待办与交办助理执行分别办理。', 'Overdue, due-today, and platform business status first. Recording and assistant execution stay separate.'),
              h('div', { className: 'pa24-row' }, button('refresh', L('刷新', 'Refresh'), retryRead, { disabled: view.busy, className: 'pa24-quiet' }),
                button('check', view.busy && view.mode === 'verify' ? L('核验中…', 'Verifying…') : L('核验待办', 'Verify todos'), () => verify(), { disabled: view.busy }),
                button('plus', L('记录待办', 'Record todo'), () => prepare('record'), { className: 'pa24-primary' }), button('settings', L('配置待办来源', 'Configure sources'), () => setDrawerOpen(true), { className: 'pa24-quiet', disabled: false })), 'blue'),
            h(SourceQueryState, { data, error: view.key === args ? view.error : '', busy: view.busy, verifying: view.busy && view.mode === 'verify', onRetry: view.mode === 'verify' ? () => verify() : retryRead, retryLabel: view.mode === 'verify' ? L('重试核验', 'Retry verification') : undefined, tz, domain: 'todo' }),
            data && h('div', { className: 'pa24-calendar-metrics', 'data-testid': 'todo-metrics' },
              [[data.counts.overdue, L('逾期', 'Overdue'), L('优先查看原平台未完成工作', 'Open platform work first')], [data.counts.today, L('今日到期', 'Due today'), L('按工作区时区计算', 'Using the workspace time zone')], [data.counts.open, L('未完成', 'Open'), data.complete ? L('完整筛选结果', 'Complete filtered result') : L('当前可展示，不是完整总数', 'Available observations, not a complete total')], [`${enabled.filter(row => row.state === 'complete').length} / ${enabled.length}`, L('完整来源', 'Complete sources'), data.fresh ? L('本次核验', 'This verification') : L('逐来源证据见侧栏', 'Per-source evidence in the sidebar')]].map(([value, label, meta]) => h('div', { className: 'pa24-calendar-metric', key: label }, h('span', null, label), h('strong', null, value), h('small', null, meta)))),
            h('div', { className: 'pa24-calendar-layout' }, h('div', { className: 'pa24-calendar-main' },
              h('section', { className: 'pa24-card pa24-todo-list', 'aria-label': L('待办列表', 'Todo list') },
                h('div', { className: 'pa24-source-fields pa24-todo-filters' },
                  select(L('待办来源', 'Todo source'), 'source', [['', L('全部已登记来源', 'All registered sources')], ...(model.source && !registrations.some(row => row.id === model.source) ? [[model.source, model.source + L('（来源待加载）', ' (source pending)')]] : []), ...registrations.map(row => [row.id, row.name])]),
                  select(L('本人角色', 'My role'), 'role', [['', L('按来源默认', 'Source defaults')], ...['all', 'responsible', 'following', 'assigned', 'creator'].map(value => [value, sourceRoleLabel(value)])]),
                  select(L('业务状态', 'Business status'), 'status', [['open', L('未完成', 'Open')], ['completed', L('已完成', 'Completed')], ['canceled', L('已取消', 'Canceled')], ['all', L('全部可见状态', 'All visible states')]]),
                  select(L('截止范围', 'Deadline'), 'deadline', [['all', L('全部截止', 'All deadlines')], ['overdue', L('已逾期', 'Overdue')], ['today', L('今日到期', 'Due today')], ['undated', L('未设置截止', 'No deadline')], ['upcoming', L('以后到期', 'Upcoming')]]),
                  h('label', { className: 'pa24-field' }, L('搜索待办', 'Search todos'), h('input', { type: 'search', value: model.query, placeholder: L('标题、负责人或来源', 'Title, assignee, or source'), onChange: event => change('query', event.target.value) }))),
                data && h('div', { className: 'pa24-todo-table' },
                  h('div', { className: 'pa24-todo-row pa24-todo-head', role: 'row' }, [L('待办／关联', 'Todo / links'), L('截止', 'Deadline'), L('负责人', 'Assignees'), L('来源', 'Source'), L('业务状态', 'Business status')].map(label => h('span', { key: label, role: 'columnheader' }, label))),
                  data.tasks.length === 0 ? emptyState() : data.tasks.map(task => {
                    const business = task.status === 'completed' ? [L('已完成', 'Completed'), 'green'] : task.status === 'open' ? [L('未完成', 'Open'), 'blue'] : task.status === 'canceled' ? [L('已取消', 'Canceled'), 'neutral'] : [L('待核验', 'Unverified'), 'amber'];
                    const due = task.dueDate || (task.dueAt ? date(task.dueAt, tz) : L('未设置', 'Not set')), url = /^https?:\/\//.test(task.url || '') ? task.url : null;
                    return h('article', { key: task.objectId, className: 'pa24-todo-row', 'data-testid': 'todo-row', role: 'row' },
                      h('div', { className: 'pa24-todo-primary', role: 'cell' }, h('h3', null, task.summary || L('无标题', 'Untitled')),
                        h('p', { className: 'pa24-meta' }, task.stale ? L('保存观察 · 业务状态以原平台为准', 'Saved observation · platform status is authoritative') : L('原平台业务对象', 'Platform business object')),
                        (task.workItemIds || []).map(id => h('button', { key: id, type: 'button', className: 'pa24-quiet pa24-todo-work-link', onClick: () => helpers.openRuns ? helpers.openRuns({ kind: 'work', workId: id, range: 'all' }) : openCard('activity') }, icon('pulse'), L('查看关联交办', 'View linked work')))),
                      h('div', { className: 'pa24-todo-cell', role: 'cell' }, h('span', { className: 'pa24-todo-cell-label' }, L('截止', 'Deadline')), task.bucket === 'overdue' && task.status === 'open' ? badge(L('逾期 · ', 'Overdue · ') + due, 'amber', 'clock') : task.bucket === 'today' && task.status === 'open' ? badge(L('今日 · ', 'Today · ') + due, 'blue', 'clock') : due),
                      h('div', { className: 'pa24-todo-cell', role: 'cell' }, h('span', { className: 'pa24-todo-cell-label' }, L('负责人', 'Assignees')), (task.assignees || []).map(person => person.name || person.id).join(L('、', ', ')) || L('尚未核实', 'Unverified')),
                      h('div', { className: 'pa24-todo-cell', role: 'cell' }, h('span', { className: 'pa24-todo-cell-label' }, L('来源', 'Source')), (task.locations || []).map(location => h('span', { key: location.sourceId, className: 'pa24-todo-source-name' }, location.sourceName))),
                      h('div', { className: 'pa24-todo-cell', role: 'cell' }, h('span', { className: 'pa24-todo-cell-label' }, L('业务状态', 'Business status')), badge(...business)),
                      h('div', { className: 'pa24-todo-actions' },
                        (task.locations || []).map(location => h('div', { className: 'pa24-row', key: location.sourceId },
                          h('span', { className: 'pa24-meta' }, location.sourceName + L(' · 本人关系：', ' · My roles: ') + (location.roles?.values?.map(sourceRoleLabel).join(L('、', ', ')) || L('待核验', 'Unverified'))),
                          button('check', L('完成待办', 'Complete todo'), () => prepare('complete', task, location)), button('edit', L('延期或修改', 'Reschedule or edit'), () => prepare('edit', task, location)), button('close', L('取消待办', 'Cancel todo'), () => prepare('cancel', task, location), { className: 'pa24-quiet' }))),
                        h('div', { className: 'pa24-row' }, url && h('a', { className: 'pa24-link-button', href: url, target: '_blank', rel: 'noreferrer' }, icon('external'), L('打开原待办', 'Open original todo')),
                          (task.workItemIds || []).length > 0 && h('span', { className: 'pa24-meta' }, L('关联交办仅作独立链接；执行进度不改变上述业务状态。', 'Linked work is independent; execution progress does not change business status.')))));
                  })),
                data && h('div', { className: 'pa24-calendar-page-footer' }, button('arrow', L('上一页', 'Previous'), () => change('offset', Math.max(0, model.offset - limit)), { disabled: view.busy || model.offset === 0 }),
                  h('span', { className: 'pa24-meta' }, `${data.tasks.length ? model.offset + 1 : 0}–${Math.min(model.offset + data.tasks.length, data.count)} / ${data.count}` + (data.complete ? L(' · 完整筛选先于分页', ' · complete filtering before pagination') : L(' · 当前可展示', ' · currently available'))),
                  button('arrow', L('下一页', 'Next'), () => change('offset', model.offset + limit), { disabled: view.busy || !data.hasMore }))),
              model.draft && h('section', { className: 'pa24-card pa24-calendar-draft pa24-todo-draft' }, h('h3', null, L('对话办理草稿', 'Chat request draft')),
                h('p', { className: 'pa24-meta' }, L('草稿已生成并聚焦。复制或打开对话不会自动发送，也不会直接写入原平台。', 'The draft is visible and focused. Copying or opening chat does not send or write automatically.')),
                h('textarea', { ref: draftRef, 'aria-label': L('待办对话内容', 'Todo chat draft'), rows: 5, value: model.draft, onChange: event => change('draft', event.target.value) }),
                h('div', { className: 'pa24-row' }, button('copy', L('复制草稿', 'Copy draft'), async () => { try { await navigator.clipboard.writeText(model.draft); setNotice(L('草稿已复制。', 'Draft copied.')); } catch { setNotice(L('复制失败，请选中文字手动复制。', 'Copy failed; select the draft and copy it.')); } }), draftHandoff(helpers, model.draft) || button('chat', L('打开24私助对话', 'Open 24PA chat'), openRobot)), notice && h('p', { role: 'status' }, notice))),
            h(SourceScopePanel, { sources: data?.sources || [], registrations, defaultSourceId: activeConfig ? activeConfig.defaults.todo : undefined, tz, onRetry: verify, busy: view.busy, catalogError: catalog.key === binding ? catalog.error : '', catalogBusy: catalog.busy, onReload: reloadSources, onConfigure: () => setDrawerOpen(true), loading: !data && view.busy, unavailable: !data && !view.busy, domain: 'todo' })),
            drawerOpen && h(SourceSettingsDrawer, { key: binding + ':todo-sources', helpers, domain: 'todo', onClose: () => setDrawerOpen(false),
              onApplied: applied => { if (applied.workspaceBinding !== binding) return; catalogSequence.current++; setCatalog(adoptCatalog(applied)); retryRead(); },
              onVerified: () => { reloadSources(); retryRead(); } }));
        }

        const sourceRoleLabel = value => ({ all: L('全部授权可见', 'All authorized'), involved: L('本人参与或组织', 'Participating or organizing'), organizer: L('本人组织', 'Organizing'), participant: L('本人参与', 'Participating'), responsible: L('我负责的', 'Assigned to me'), following: L('我关注的', 'Following'), assigned: L('我交办的', 'Assigned by me'), creator: L('我创建的', 'Created by me') }[value] || value);
        const sourceCapabilityLabel = value => ({ allowed: L('当前范围允许，实际结果看回执', 'Allowed in current scope; result needs receipt'), attemptable: L('可尝试，写权限未证实', 'Attemptable; write permission unproven'), denied: L('无权', 'Denied'), adapter_unavailable: L('接入方式待完善', 'Adapter unavailable'), unknown: L('待核验', 'Unverified') }[value] || L('待核验', 'Unverified'));
        const latestSourceTime = (rows, key) => rows.map(row => row[key]).filter(value => value && Number.isFinite(Date.parse(value))).sort().at(-1) || null;

        function SourceQueryState({ data, error, busy, verifying, onRetry, retryLabel, tz, domain = 'calendar', compact = false }) {
          const todo = domain === 'todo', itemName = todo ? L('待办', 'todos') : L('日程', 'events'), sourceName = todo ? L('待办来源', 'todo sources') : L('日历来源', 'calendar sources');
          const conclusion = todo ? L('全部完成', 'everything is complete') : L('全部空闲', 'complete availability');
          if (error) return h('div', { className: 'pa24-notice pa24-tone-danger' + (compact ? ' pa24-source-compact' : ''), role: 'alert', 'data-testid': 'source-query-state' }, icon('alert'), h('div', null,
            h('strong', null, data ? L('读取失败，以下保留旧观察', 'Read failed; saved observations remain below') : L(`${itemName}读取失败`, `${itemName} read failed`)),
            h('p', null, technicalText(error)), !compact && h('p', { className: 'pa24-meta' }, data ? L('当前筛选尚未重新读取，旧结果不代表现时平台状态。', 'This filter has not been read again; old results do not prove current platform state.') : L(`尚未取得可展示的${itemName}，读取失败不会替换为空结果。`, `No displayable ${itemName} were obtained; a failed read is not an empty result.`)),
            h('button', { type: 'button', onClick: onRetry, disabled: busy }, icon('refresh'), retryLabel || L('重试读取', 'Retry read'))));
          if (!data) return busy ? h('div', { className: 'pa24-notice pa24-tone-neutral' + (compact ? ' pa24-source-compact' : ''), role: 'status', 'data-testid': 'source-query-state' }, icon('refresh', { className: 'pa24-spin' }), h('div', null, verifying ? L('正在按明确操作核验原平台；完成前不把旧观察当作本次结果。', 'Verifying the platforms after an explicit request; old observations are not presented as this result.') : L('正在读取保存的来源观察；普通查阅不访问原平台。', 'Reading saved source observations; ordinary browsing does not access the platforms.'))) : null;
          const enabled = data.sources.filter(row => row.state !== 'disabled'), failed = enabled.some(row => row.state === 'failed');
          const completeAt = latestSourceTime(data.sources, 'lastCompleteAt'), checkedAt = latestSourceTime(data.sources, 'checkedAt');
          const title = !data.sources.length ? L(`尚未登记${sourceName}`, `No ${sourceName} registered`)
            : data.fresh ? L('本次已核验', 'Verified in this request') : data.complete ? L('保存的完整观察', 'Saved complete observations')
              : failed ? L('部分来源核验失败', 'Some source checks failed') : L('来源范围未完整核验', 'Source coverage is incomplete');
          const description = !data.sources.length ? L(`请在参数配置登记来源；不能据此判断没有${itemName}。`, `Register sources in configuration; this does not prove there are no ${itemName}.`)
            : data.fresh ? L(`当前筛选的 ${enabled.length} 个启用来源已完整读取。`, `${enabled.length} enabled sources were read completely for this filter.`)
              : data.complete ? L('本次为普通查阅，未发起原平台核验。', 'This is an ordinary read; no platform verification was started.')
                : L(`当前可展示 ${data.count} 个${itemName}；缺失范围与原因见逐来源证据，不能据此判断${conclusion}。`, `${data.count} ${itemName} are available; inspect per-source gaps and reasons. This does not prove ${conclusion}.`);
          return h('div', { className: 'pa24-notice ' + (data.complete ? 'pa24-tone-blue' : data.sources.length ? 'pa24-tone-amber' : 'pa24-tone-neutral') + (compact ? ' pa24-source-compact' : ''), role: 'status', 'data-testid': 'source-query-state' }, icon(data.complete ? 'check' : 'info'), h('div', null,
            h('strong', null, title), !compact && h('p', null, description),
            h('p', { className: 'pa24-meta' }, (completeAt ? L('最新一笔完整观察 ', 'Latest complete source observation ') + date(completeAt, tz) : L('尚无全来源完整观察', 'No complete all-source observation yet')) + (checkedAt ? L(' · 最近观察 ', ' · Latest observation ') + date(checkedAt, tz) : '')),
            busy && h('p', { className: 'pa24-meta' }, L('正在更新，现有结果保留到新响应通过校验。', 'Updating; current results remain until a new response passes validation.'))));
        }

        function SourceScopePanel({ sources, tz, onRetry, busy, catalogError, catalogBusy, onReload, onConfigure, loading, unavailable, roleLabel = sourceRoleLabel, domain = 'calendar', registrations = [], defaultSourceId }) {
          const todo = domain === 'todo', itemName = todo ? L('待办', 'todos') : L('日程', 'events');
          const stateLabel = row => row.state === 'complete' ? row.fresh ? L('本次已核验', 'Verified now') : L('完整观察', 'Complete observation')
            : ({ partial: L('范围不完整', 'Incomplete scope'), failed: L('核验失败', 'Verification failed'), disabled: L('已停用', 'Disabled'), unverified: L('未核验', 'Unverified') }[row.state] || row.state);
          const byId = new Map(registrations.map(row => [row.id, row]));
          const rows = [...new Set([...sources.map(row => row.sourceId), ...registrations.map(row => row.id)])].map(sourceId => {
            const registration = byId.get(sourceId), query = sources.find(row => row.sourceId === sourceId);
            if (query) return { ...registration, ...query, registration };
            const evidence = registration?.evidence;
            return { sourceId, name: registration?.name || sourceId, platform: registration?.platform, filter: registration?.filter,
              state: registration?.enabled === false ? 'disabled' : evidence?.state === 'failed' ? 'failed' : 'unverified', fresh: false,
              checkedAt: evidence?.checkedAt || null, lastCompleteAt: null, reason: evidence?.state === 'failed' ? evidence.message : L('尚未完成范围核验', 'Scope verification has not completed'), registration };
          });
          const defaultRegistration = defaultSourceId ? byId.get(defaultSourceId) : null, defaultEvidence = defaultRegistration?.evidence, create = defaultEvidence?.capabilities?.create;
          const defaultReason = !defaultRegistration ? null : !defaultRegistration.enabled ? L('来源已停用，后续默认写入阻断；不会自动换目标。', 'The default source is disabled and writes are blocked; no automatic replacement.')
            : defaultRegistration.access !== 'readwrite' ? L('声明为只读，后续默认写入阻断；不会自动换目标。', 'Declared read-only access blocks default writes; no automatic replacement.')
            : !defaultEvidence ? L('尚未核验，写入前必须完成身份、资源与能力检查。', 'Unverified; identity, resource, and capability checks are required before writing.')
            : defaultEvidence.state === 'failed' || ['denied', 'unknown', 'adapter_unavailable'].includes(create) ? L('当前失权或能力未核验，后续默认写入阻断；不会自动换目标。', 'Lost or unverified capability blocks default writes; no automatic replacement.')
            : create === 'attemptable' ? L('可按明确授权尝试，写权限尚未证实。', 'An authorized create may be attempted; write permission is unproven.') : null;
          return h('aside', { className: 'pa24-card pa24-source-scope', 'aria-label': L('来源与范围', 'Sources and scope'), 'data-testid': 'source-scope-panel' },
            h('div', { className: 'pa24-row pa24-between' }, h('h3', null, icon(todo ? 'tasks' : 'calendar'), L('来源与范围', 'Sources & scope')), onConfigure && h('button', { type: 'button', className: 'pa24-quiet', onClick: onConfigure }, icon('settings'), L('配置', 'Configure'))),
            defaultSourceId !== undefined && h('div', { className: 'pa24-source-default' },
              h('strong', null, L('默认写入：', 'Default write: ') + (defaultRegistration?.name || defaultSourceId || L('未设置，每次明确目标', 'Not set; ask each time'))),
              h('p', { className: 'pa24-meta' }, L('查询仍覆盖全部已登记来源；一次写入只选一个目标。', 'Queries cover all registered sources; each write has one target.')),
              defaultReason && h('p', { className: create === 'attemptable' && defaultEvidence?.state !== 'failed' ? 'pa24-meta' : 'pa24-source-reason' }, defaultReason)),
            catalogError && h('div', { className: 'pa24-source-catalog-error', role: 'alert' }, h('p', null, (todo ? L('待办来源加载失败：', 'Todo source loading failed: ') : L('来源目录加载失败：', 'Source directory failed: ')) + catalogError), h('button', { type: 'button', onClick: onReload, disabled: catalogBusy }, icon('refresh'), catalogBusy ? L('来源加载中…', 'Loading sources…') : L('重试加载来源', 'Retry sources'))),
            catalogBusy && !catalogError && h('p', { className: 'pa24-meta', role: 'status' }, L('正在读取来源目录…', 'Reading source directory…')),
            loading ? h('p', { className: 'pa24-meta' }, L('正在读取来源证据…', 'Reading source evidence…')) : unavailable ? h('p', { className: 'pa24-meta' }, L('来源查询证据尚未取得；读取失败不会替换为无来源或无结果。', 'Source query evidence is unavailable; a failed read is not replaced by no sources or an empty result.')) : rows.length === 0 && !catalogError ? h('p', { className: 'pa24-meta' }, L(`尚未登记来源，不能据此判断没有${itemName}。`, `No registered sources; this does not prove there are no ${itemName}.`)) : null,
            rows.map(row => {
              const registration = row.registration, evidence = registration?.evidence, isDefault = row.sourceId === defaultSourceId;
              return h('section', { className: 'pa24-source-evidence', key: row.sourceId },
                h('div', { className: 'pa24-row pa24-between' }, h('strong', null, row.name), h('div', { className: 'pa24-row' }, isDefault && badge(L('默认写入', 'Default write'), 'blue'), badge(stateLabel(row), row.state === 'complete' ? 'blue' : row.state === 'unverified' || row.state === 'disabled' ? 'neutral' : 'amber', row.state === 'complete' ? 'check' : row.state === 'failed' ? 'alert' : 'info'))),
                h('p', { className: 'pa24-meta' }, (row.platform === 'wecom' ? L('企业微信', 'WeCom') : L('飞书', 'Feishu')) + (registration ? L(' · 默认角色：', ' · Default role: ') + roleLabel(registration.filter) : L(' · 角色条件：', ' · Role filter: ') + roleLabel(row.filter))),
                registration && row.filter !== registration.filter && h('p', { className: 'pa24-meta' }, L('本次角色覆盖：', 'This query overrides: ') + roleLabel(row.filter)),
                registration && h('p', { className: 'pa24-meta' }, L('声明访问范围：', 'Declared access: ') + (registration.access === 'read' ? L('只读', 'Read only') : L('读取与写入', 'Read & write'))),
                evidence && h('p', { className: 'pa24-meta' }, L('能力证据 · 读取：', 'Capability evidence · read: ') + sourceCapabilityLabel(evidence.capabilities?.read) + L(' · 创建：', ' · create: ') + sourceCapabilityLabel(evidence.capabilities?.create)),
                h('p', { className: 'pa24-meta' }, L('最近完整：', 'Last complete: ') + (row.lastCompleteAt ? date(row.lastCompleteAt, tz) : L('尚无完整观察', 'No complete observation'))),
                h('p', { className: 'pa24-meta' }, L('最近观察：', 'Latest observation: ') + (row.checkedAt ? date(row.checkedAt, tz) : L('尚无观察', 'No observation')) + (evidence?.checkedAt ? L(' · 能力核验：', ' · capability check: ') + date(evidence.checkedAt, tz) : '')),
                row.reason && h('p', { className: row.state === 'failed' || row.state === 'partial' ? 'pa24-source-reason' : 'pa24-meta' }, technicalText(row.reason)),
                evidence?.state === 'failed' && evidence.message !== row.reason && h('p', { className: 'pa24-source-reason' }, technicalText(evidence.message)),
                row.state !== 'disabled' && onRetry && h('button', { type: 'button', className: 'pa24-quiet', disabled: busy, onClick: () => onRetry(row.sourceId) }, icon('refresh'), L(`重试${row.name}`, `Retry ${row.name}`)));
            }));
        }

        const calendarDay = (value, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
        const calendarTime = (value, timeZone) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
        const shiftCalendarDay = (value, amount) => {
          const [year, month, day] = value.split('-').map(Number), shifted = new Date(Date.UTC(year, month - 1, day + amount));
          return shifted.toISOString().slice(0, 10);
        };
        const calendarRange = (event, fallbackZone) => {
          const zone = event.timezone || fallbackZone || 'Asia/Shanghai', startDay = calendarDay(event.start, zone);
          if (event.allDay) {
            const endDay = calendarDay(new Date(Date.parse(event.end) - 1).toISOString(), zone), days = startDay === endDay ? startDay : L(`${startDay} 至 ${endDay}`, `${startDay} to ${endDay}`);
            return { zone, allDay: true, short: L('全天', 'All day'), detail: days + L(' · 全天', ' · All day') };
          }
          const endDay = calendarDay(event.end, zone), startTime = calendarTime(event.start, zone), endTime = calendarTime(event.end, zone);
          return { zone, allDay: false, startDay, endDay, startTime, endTime, short: startTime, detail: startDay === endDay ? `${startDay} · ${startTime}–${endTime}` : `${startDay} ${startTime} → ${endDay} ${endTime}` };
        };
        const originalLink = location => /^https?:\/\//.test(location.locator?.url || '') && h('a', { className: 'pa24-link-button', href: location.locator.url, target: '_blank', rel: 'noreferrer' }, icon('external'), L('打开原日程', 'Open original event'));

        function CalendarNext({ data, tz }) {
          const next = data.next;
          if (!next) return h('section', { className: 'pa24-calendar-next pa24-calendar-next-empty', 'data-testid': 'calendar-next' }, icon('clock'), h('div', null,
            h('h3', null, data.complete ? L('当前筛选没有下一场', 'No next event in this filter') : L('当前可展示结果没有下一场', 'No next event in available observations')),
            h('p', { className: 'pa24-meta' }, data.fresh ? L('本次完整筛选中没有结束时间晚于现在的日程。', 'This complete verification found no event ending after now.') : data.complete ? L('保存的完整筛选中没有结束时间晚于现在的日程；本次未访问原平台。', 'Saved complete observations contain no event ending after now; this read did not access the platforms.') : L('当前可展示结果未提供下一场；查询不完整，不能据此判断全部空闲。', 'Available observations have no next event; incomplete coverage does not prove availability.'))));
          const range = calendarRange(next, tz), ongoing = Date.parse(next.start) <= Date.now() && Date.parse(next.end) > Date.now();
          const conflict = data.conflicts.some(pair => pair.a === next.objectId || pair.b === next.objectId);
          return h('section', { className: 'pa24-calendar-next', 'data-testid': 'calendar-next' },
            h('div', { className: 'pa24-calendar-next-time' }, icon(ongoing ? 'pulse' : 'clock'), range.allDay ? L('全天', 'All day') : range.startTime),
            h('div', { className: 'pa24-calendar-next-body' }, h('div', { className: 'pa24-row' }, badge(ongoing ? L('进行中', 'In progress') : L('下一场', 'Next event'), ongoing ? 'green' : 'blue', ongoing ? 'pulse' : 'clock'), conflict && badge(L('已知时间冲突', 'Known conflict'), 'amber', 'alert'), next.stale && badge(L('保存观察', 'Saved observation'), data.complete ? 'neutral' : 'amber')),
              h('h3', null, next.summary || L('无标题', 'Untitled')), h('p', { className: 'pa24-meta' }, range.detail + ' · ' + range.zone),
              h('div', null, next.locations.map(row => h('p', { key: row.sourceId, className: 'pa24-meta' }, row.sourceName + (row.roles?.complete === false ? L(' · 本人关系未完整核验', ' · Personal role evidence incomplete') : row.roles?.values?.length ? L(' · ', ' · ') + row.roles.values.map(sourceRoleLabel).join(L('、', ', ')) : ''))))),
            h('div', { className: 'pa24-row' }, next.locations.map(row => h('span', { key: row.sourceId }, originalLink(row)))));
        }

        function CalendarEventRow({ event, data, tz, onPrepare, button }) {
          const range = calendarRange(event, tz), conflict = data.conflicts.some(pair => pair.a === event.objectId || pair.b === event.objectId);
          return h('div', { className: 'pa24-agenda-row', 'data-testid': 'calendar-event' },
            h('div', { className: 'pa24-agenda-time' }, range.allDay ? L('全天', 'All day') : range.startTime, h('small', null, range.allDay ? calendarDay(event.start, range.zone) : range.endDay === range.startDay ? range.endTime : range.endDay + ' ' + range.endTime)),
            h('article', { className: 'pa24-event-card' },
              h('div', { className: 'pa24-row pa24-between' }, h('h3', null, event.summary || L('无标题', 'Untitled')), h('div', { className: 'pa24-row' }, conflict && badge(L('已知时间冲突', 'Known conflict'), 'amber', 'alert'), event.stale && badge(L('保存观察', 'Saved observation'), data.complete ? 'neutral' : 'amber', 'clock'))),
              h('p', { className: 'pa24-meta' }, range.detail + ' · ' + range.zone),
              event.recurring && h('p', { className: 'pa24-meta' }, L('重复日程 · 变更前需明确本次、以后或全系列', 'Recurring event · specify this instance, future instances, or the series before changing')),
              event.locations.map(location => h('div', { key: location.sourceId, className: 'pa24-event-location' },
                h('div', { className: 'pa24-row' }, h('p', { className: 'pa24-meta' }, location.sourceName + ' · ' + (location.platform === 'wecom' ? L('企业微信', 'WeCom') : L('飞书', 'Feishu'))),
                  location.capabilities?.update === 'denied' && location.capabilities?.cancel === 'denied' && badge(L('只读来源', 'Read-only source'), 'neutral')),
                h('p', { className: 'pa24-meta' }, location.roles.complete ? location.roles.values.length ? location.roles.values.map(sourceRoleLabel).join(L('、', ', ')) : L('未确认本人参与或组织', 'No confirmed personal participation or organization') : L('本人关系未完整核验', 'Personal role evidence is incomplete')),
                location.roles.reason && h('p', { className: 'pa24-meta' }, technicalText(location.roles.reason)),
                h('div', { className: 'pa24-row' }, originalLink(location), button('chat', L('改期', 'Reschedule'), () => onPrepare('reschedule', event, location), { className: 'pa24-quiet' }),
                  button('chat', L('取消日程', 'Cancel event'), () => onPrepare('cancel', event, location), { className: 'pa24-quiet' }),
                  button('chat', L('仅取消本人提醒', 'Remove my reminder only'), () => onPrepare('removeReminder', event, location), { className: 'pa24-quiet' }))))));
        }

        function CalendarDetail(helpers) {
          const { state, tz, button, openRobot, openCard } = helpers, binding = state.workspaceBinding;
          const preset = helpers.detailPreset?.card === 'reminders' ? helpers.detailPreset.value : null;
          const today = () => calendarDay(new Date(), tz || 'Asia/Shanghai');
          const [day, setDay] = React.useState(preset?.date || today), [period, setPeriod] = React.useState(preset?.period || 'day'), [source, setSource] = React.useState(preset?.source || ''), [role, setRole] = React.useState(preset?.role || '');
          const [query, setQuery] = React.useState(preset?.query || ''), [offset, setOffset] = React.useState(preset?.offset || 0), [readEpoch, retryRead] = React.useReducer(n => n + 1, 0);
          const [view, setView] = React.useState({ key: '', data: null, error: '', busy: false, mode: 'read' });
          const [catalog, setCatalog] = React.useState({ key: '', entries: [], error: '', busy: false }), [sourceEpoch, reloadSources] = React.useReducer(n => n + 1, 0);
          const [draft, setDraft] = React.useState(''), [draftFocus, setDraftFocus] = React.useState(0), [note, setNote] = React.useState('');
          const sequence = React.useRef(0), catalogSequence = React.useRef(0), draftRef = React.useRef(null), limit = 20;
          const args = JSON.stringify({ date: day, period, ...(source ? { sourceId: source } : {}), ...(role ? { role } : {}), query, offset, limit, workspaceBinding: binding });
          const validateView = result => {
            if (result.workspaceBinding !== binding) throw new Error(L('工作区已变化，请刷新后重试。', 'Workspace changed. Refresh and retry.'));
            const validEvent = row => row && typeof row.objectId === 'string' && Number.isFinite(Date.parse(row.start)) && Number.isFinite(Date.parse(row.end)) && Array.isArray(row.locations);
            if (!Array.isArray(result.events) || !result.events.every(validEvent) || (result.next != null && !validEvent(result.next)) || !Array.isArray(result.sources) || !Array.isArray(result.conflicts)) throw new Error(L('日程响应不完整，请重新读取。', 'Incomplete calendar response. Retry reading.'));
            return result;
          };
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++catalogSequence.current;
            setCatalog(old => ({ key: binding, entries: old.key === binding ? old.entries : [], busy: true, error: '' }));
            void rpc('sources', { workspaceBinding: binding }, abort.signal).then(result => {
              if (result.workspaceBinding !== binding) throw new Error(L('日历来源响应或工作区不匹配。', 'Calendar source response or workspace mismatch.'));
              if (!Array.isArray(result.entries) || !result.entries.every(row => row && typeof row.id === 'string' && typeof row.domain === 'string' && typeof row.name === 'string')) throw new Error(L('日历来源响应不完整。', 'Incomplete calendar source response.'));
              if (!abort.signal.aborted && epoch === catalogSequence.current) setCatalog({ key: binding, entries: result.entries.filter(row => row.domain === 'calendar'), busy: false, error: '' });
            }).catch(error => { if (!abort.signal.aborted && epoch === catalogSequence.current) setCatalog(old => ({ ...old, busy: false, error: error.message })); });
            return () => { abort.abort(); catalogSequence.current++; };
          }, [binding, sourceEpoch]);
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++sequence.current;
            setView(old => ({ key: args, data: old.key === args ? old.data : null, busy: true, error: '', mode: 'read' }));
            void rpc('calendar', JSON.parse(args), abort.signal).then(result => {
              if (!abort.signal.aborted && epoch === sequence.current) setView({ key: args, data: validateView(result), busy: false, error: '', mode: 'read' });
            }).catch(error => { if (!abort.signal.aborted && epoch === sequence.current) setView(old => ({ ...old, busy: false, error: error.originalMessage || error.message, mode: 'read' })); });
            return () => { abort.abort(); sequence.current++; };
          }, [args, readEpoch]);
          React.useEffect(() => { if (draftFocus && draft) { draftRef.current?.focus(); draftRef.current?.scrollIntoView?.({ block: 'nearest' }); } }, [draftFocus]);
          const verify = async sourceId => {
            const epoch = ++sequence.current, request = JSON.parse(args);
            setView(old => ({ key: args, data: old.key === args ? old.data : null, busy: true, error: '', mode: 'verify' }));
            try {
              const verified = validateView(await rpc('action', { type: 'calendar.verify', ...request, ...(sourceId ? { sourceId } : {}) }));
              if (epoch !== sequence.current) return;
              const result = sourceId ? validateView(await rpc('calendar', request)) : verified;
              if (epoch === sequence.current) { setView({ key: args, data: result, busy: false, error: '', mode: 'read' }); reloadSources(); await helpers.refresh(); }
            } catch (error) { if (epoch === sequence.current) setView(old => ({ ...old, busy: false, error: error.originalMessage || error.message, mode: 'verify' })); }
          };
          const change = setter => value => { setter(value); setOffset(0); };
          const changeDay = value => { if (/^\d{4}-\d{2}-\d{2}$/.test(value)) change(setDay)(value); };
          const select = (label, value, setter, choices) => h('label', { className: 'pa24-field' }, label, h('select', { value, onChange: event => change(setter)(event.target.value) }, choices.map(([value, title]) => h('option', { key: value, value }, title))));
          const prepare = (action, event, location) => {
            const actionNames = { create: ['创建日程', 'create an event'], reschedule: ['改期', 'reschedule this event'], cancel: ['取消日程，先核验原来源与影响范围', 'cancel this event; first verify the original source and impact'], removeReminder: ['仅取消本人提醒，保留会议', 'remove only my reminder and keep the meeting'] };
            const actionName = L(...actionNames[action]);
            const scope = location ? L(`来源：${location.sourceName}（sourceId=${location.sourceId}），原日程 ${event.summary}，${event.start} 至 ${event.end}，eventId=${location.locator.eventId}，objectId=${event.objectId}。`,
              `Source: ${location.sourceName} (sourceId=${location.sourceId}), original event ${event.summary}, ${event.start} to ${event.end}, eventId=${location.locator.eventId}, objectId=${event.objectId}.`)
              : L(`日期：${day}，时区：${tz}。${source ? `sourceId=${source}。` : ''}`, `Date: ${day}, time zone: ${tz}. ${source ? `sourceId=${source}.` : ''}`);
            setDraft(L(`请帮我${actionName}。${scope}${action === 'reschedule' ? '新时间：请补充。' : action === 'create' ? '主题和起止时间：请补充。' : ''}${event?.recurring ? '这是重复日程，请先确认本次、以后或全系列范围。' : ''}`,
              `Please ${actionName}. ${scope}${action === 'reschedule' ? 'New time: please provide.' : action === 'create' ? 'Title and start/end times: please provide.' : ''}${event?.recurring ? 'This is a recurring event; confirm this instance, future instances, or the whole series first.' : ''}`));
            setNote(''); setDraftFocus(value => value + 1);
          };
          const data = view.key === args ? view.data : null, sources = catalog.key === binding ? catalog.entries : [];
          const filtered = Boolean(source || role || query.trim() || period !== 'day'), enabled = data?.sources.filter(row => row.state !== 'disabled') || [];
          const emptyState = () => {
            if (data.count > 0) return empty('calendar', 'neutral', L('当前页没有日程', 'No events on this page'), data.complete ? L('完整筛选结果仍在其他页，请返回上一页。', 'Other pages still contain filtered results; return to the previous page.') : L('当前可展示结果可能在其他页；范围未完整核验，请返回上一页查看。', 'Available observations may be on other pages; coverage is incomplete. Return to the previous page.'), button('arrow', L('上一页', 'Previous'), () => setOffset(Math.max(0, offset - limit))));
            if (!data.sources.length) return empty('calendar', 'neutral', L('尚未登记日历来源', 'No calendar sources'), L('登记并核验来源后才能查阅日程；当前状态不代表没有日程。', 'Register and verify sources to read events; this state does not mean there are no events.'), button('settings', L('配置日历来源', 'Configure sources'), () => openCard('config', 'pa24-sources')));
            if (!data.complete) return empty('calendar', 'amber', L('当前没有可展示日程', 'No displayable events'), L('可查看逐来源原因并重试；未完整核验不等于没有日程。', 'Inspect per-source reasons and retry; incomplete coverage does not mean no events.'), button('refresh', L('核验日历', 'Verify calendars'), () => verify(), { disabled: view.busy }));
            if (data.fresh) return empty('calendar', 'neutral', filtered ? L('当前筛选没有匹配日程', 'No events match this filter') : L('该日没有日程', 'No events on this day'), filtered ? L('可以调整日期、时段、来源、参与范围或搜索词。', 'Adjust the date, period, source, role, or search text.') : L('本次完整核验未发现与当前日期和时段重叠的日程。', 'This complete check found no events overlapping the selected date and period.'), button('plus', L('创建日程', 'Create event'), () => prepare('create')));
            return empty('calendar', 'neutral', filtered ? L('保存的完整观察中没有匹配', 'No match in saved complete observations') : L('保存的完整观察为空', 'Saved complete observations are empty'), L('这是普通查阅结果，未在本次访问原平台；需要最新状态时再明确核验。', 'This ordinary read did not access the platforms; explicitly verify when current state is needed.'), button('refresh', L('核验日历', 'Verify calendars'), () => verify(), { disabled: view.busy }));
          };
          return h('section', { className: 'pa24-calendar-detail', 'data-testid': 'calendar-detail' },
            sectionHead('calendar', L('日程', 'Calendar'), L('当前筛选的下一场、今日安排与查询完整性。普通查看只读保存观察。', 'Next event, today’s schedule, and query completeness for the current filter. Ordinary browsing only reads saved observations.'),
              h('div', { className: 'pa24-row' }, button('refresh', L('刷新', 'Refresh'), retryRead, { disabled: view.busy, className: 'pa24-quiet', title: L('刷新保存观察', 'Refresh saved observations') }),
                button('check', view.busy && view.mode === 'verify' ? L('核验中…', 'Verifying…') : L('核验日历', 'Verify calendars'), () => verify(), { disabled: view.busy }),
                button('plus', L('创建日程', 'Create event'), () => prepare('create'), { className: 'pa24-primary' }), button('settings', L('配置日历来源', 'Configure sources'), () => openCard('config', 'pa24-sources'), { className: 'pa24-quiet' })), 'amber'),
            h(SourceQueryState, { data, error: view.key === args ? view.error : '', busy: view.busy, verifying: view.busy && view.mode === 'verify', onRetry: retryRead, tz }),
            data && h('div', { className: 'pa24-calendar-metrics', 'data-testid': 'calendar-metrics' },
              [[data.count, data.complete ? day === today() ? L('今日安排', 'Today’s events') : L('当日安排', 'Events on this day') : day === today() ? L('今日可展示', 'Available today') : L('当前可展示', 'Currently available'), data.complete ? L('完整筛选结果', 'Complete filtered result') : L('保存观察，不是完整总数', 'Saved observations, not a complete total')],
                [data.events.length, L('本页日程', 'Events on this page'), L(`第 ${Math.floor(offset / limit) + 1} 页`, `Page ${Math.floor(offset / limit) + 1}`)],
                [data.conflicts.length, L('已知冲突', 'Known conflicts'), data.complete ? L('当前完整筛选，不自动改期', 'Complete filter; no automatic changes') : L('仅当前可展示证据，不自动改期', 'Available evidence only; no automatic changes')],
                [`${enabled.filter(row => row.state === 'complete').length} / ${enabled.length}`, L('完整来源', 'Complete sources'), data.fresh ? L('本次核验', 'This verification') : L('逐来源证据见侧栏', 'Per-source evidence in the sidebar')]].map(([value, label, meta]) => h('div', { className: 'pa24-calendar-metric', key: label }, h('span', null, label), h('strong', null, value), h('small', null, meta)))),
            data && h(CalendarNext, { data, tz }),
            h('div', { className: 'pa24-calendar-layout' }, h('div', { className: 'pa24-calendar-main' }, h('section', { className: 'pa24-card pa24-calendar-timeline' },
              h('div', { className: 'pa24-calendar-toolbar' },
                h('div', { className: 'pa24-date-navigation' }, button('arrow', L('前一天', 'Previous day'), () => changeDay(shiftCalendarDay(day, -1)), { className: 'pa24-quiet' }),
                  h('label', { className: 'pa24-field' }, L('日期', 'Date'), h('input', { type: 'date', value: day, onChange: event => changeDay(event.target.value) })), button('arrow', L('后一天', 'Next day'), () => changeDay(shiftCalendarDay(day, 1)), { className: 'pa24-quiet' }), button('clock', L('今天', 'Today'), () => changeDay(today()), { className: 'pa24-quiet' })),
                h('div', { className: 'pa24-source-fields' }, select(L('时段', 'Period'), period, setPeriod, [['day', L('全天', 'Whole day')], ['morning', L('上午', 'Morning')], ['afternoon', L('下午', 'Afternoon')], ['evening', L('晚间', 'Evening')]]),
                  select(L('日历来源', 'Calendar source'), source, setSource, [['', L('全部已登记来源', 'All registered sources')], ...(source && !sources.some(row => row.id === source) ? [[source, source + L('（来源待加载）', ' (source pending)')]] : []), ...sources.map(row => [row.id, row.name])]),
                  select(L('参与范围', 'Role filter'), role, setRole, [['', L('按各来源默认', 'Source defaults')], ['all', L('全部授权可见', 'All authorized events')], ['involved', L('本人参与或组织', 'Participating or organizing')], ['organizer', L('本人组织', 'Organizing')], ['participant', L('本人参与', 'Participating')]]),
                  h('label', { className: 'pa24-field' }, L('搜索日程', 'Search events'), h('input', { type: 'search', value: query, onChange: event => change(setQuery)(event.target.value) })))),
              data && h('div', { className: 'pa24-calendar-agenda', 'aria-label': L('日程时间线', 'Calendar timeline') }, data.events.length === 0 ? emptyState() : data.events.map(event => h(CalendarEventRow, { key: event.objectId, event, data, tz, onPrepare: prepare, button }))),
              data && h('div', { className: 'pa24-calendar-page-footer' }, button('arrow', L('上一页', 'Previous'), () => setOffset(Math.max(0, offset - limit)), { disabled: view.busy || offset === 0 }),
                h('span', { className: 'pa24-meta' }, L(`第 ${Math.floor(offset / limit) + 1} 页 · 本页 ${data.events.length} / 可展示 ${data.count}`, `Page ${Math.floor(offset / limit) + 1} · ${data.events.length} on this page / ${data.count} available`)),
                button('arrow', L('下一页', 'Next'), () => setOffset(offset + limit), { disabled: view.busy || !data.hasMore })))),
            h(SourceScopePanel, { sources: data?.sources || [], tz, onRetry: verify, busy: view.busy, catalogError: catalog.key === binding ? catalog.error : '', catalogBusy: catalog.busy, onReload: reloadSources, onConfigure: () => openCard('config', 'pa24-sources'), loading: !data && view.busy, unavailable: !data && !view.busy })),
            draft && h('section', { className: 'pa24-card pa24-calendar-draft' }, h('h3', null, L('带上下文继续对话', 'Continue with context')), h('p', { className: 'pa24-meta' }, L('补充草稿后回到对话核对，确认发送前不会改动日程。', 'Edit the draft, then review it in chat. Your calendar stays unchanged until you send.')),
              h('textarea', { ref: draftRef, 'aria-label': L('日程对话内容', 'Calendar chat draft'), rows: 5, value: draft, onChange: event => setDraft(event.target.value) }),
              h('div', { className: 'pa24-row' }, draftHandoff(helpers, draft) || h(React.Fragment, null, button('chat', L('复制并打开对话', 'Copy and open chat'), async () => { try { await navigator.clipboard.writeText(draft); } catch { setNote(L('无法自动复制，请手动复制上方内容后打开对话。', 'Copy the text manually, then open chat.')); return; } await openRobot(); setNote(L('已复制，请粘贴到对话并检查后发送。', 'Copied. Paste into chat, review, and send.')); }), button('chat', L('打开对话', 'Open chat'), openRobot, { className: 'pa24-quiet' }))), note && h('p', { role: 'status' }, note)),
            h('details', { className: 'pa24-card' }, h('summary', null, L('提醒备份与历史', 'Reminder backups and history')), h(ReminderDetail, helpers)));
        }

        function ReminderDetail({ extra, config, tz, button, openRobot, refresh }) {
          const data = extra.reminders;
          const rules = data?.rules ?? [];
          const occurrences = data?.occurrences ?? [];
          const kindName = kind => ({ once: L('单次', 'Once'), every: L('按间隔', 'Interval'), daily: L('每日', 'Daily'), weekly: L('每周', 'Weekly') }[kind] || kind);
          const ruleStatus = status => {
            const meta = {
              delegated: [L('日历 App 提醒', 'Calendar app reminder'), 'blue', 'calendar'],
              active: [L('已启用', 'Active'), 'blue', 'check'], paused: [L('已暂停', 'Paused'), 'amber', 'clock'],
              stopped: [L('已停止', 'Stopped'), 'neutral', 'close'], completed: [L('已结束', 'Completed'), 'neutral', 'check'],
            }[status];
            return meta ? badge(...meta) : badgeOf(status);
          };
          const occurrenceStatus = status => status === 'skipped'
            ? badge(L('已跳过', 'Skipped'), 'neutral', 'close')
            : status === 'snoozed' ? badge(L('已稍后', 'Snoozed'), 'amber', 'clock') : badgeOf(status);
          return h('section', null,
            sectionHead('clock', L('提醒管理', 'Reminder management'), L('时钟提醒由日历 App 送达，稍后与改期在对应 App 办理；条件跟进由智能任务执行。', 'Calendar apps deliver clock reminders and handle snoozing; agent skills handle follow-ups.'),
              h('div', { className: 'pa24-row' }, button('refresh', L('刷新', 'Refresh'), refresh, { className: 'pa24-quiet' }), button('chat', L('通过对话管理', 'Manage in chat'), openRobot)), 'amber'),
            extra._errors?.reminders && h('div', { role: 'alert', className: 'pa24-error' }, h('strong', null, L('提醒读取失败', 'Failed to read reminders')), h('p', null, extra._errors.reminders)),
            !data && !extra._errors?.reminders && h('div', { className: 'pa24-card pa24-row', role: 'status' }, icon('refresh', { className: 'pa24-spin' }), L('正在读取提醒…', 'Reading reminders…')),
            data && rules.length === 0 && occurrences.length === 0 && h('div', { className: 'pa24-card' }, empty('clock', 'amber', L('还没有提醒', 'No reminders yet'), L('告诉24私助要提醒的内容和时间，保存后可在这里核对。', 'Tell 24PA what and when to remind; saved rules will appear here.'), button('chat', L('与24私助对话', 'Chat with 24PA'), openRobot, { className: 'pa24-primary' }))),
            rules.length > 0 && h('section', { className: 'pa24-card' }, sectionHead('tasks', L('提醒规则', 'Reminder rules'), L('核对实际日历归属、事件与首次安排。', 'Inspect the actual calendar, event, and original start.')), rules.map(rule => h('article', { key: rule.ruleId, className: 'pa24-job' },
              h('div', { className: 'pa24-row pa24-between' }, h('h3', null, rule.text), ruleStatus(rule.status)),
              h('div', { className: 'pa24-row' }, badge(kindName(rule.kind), 'neutral', 'clock')),
              h('p', { className: 'pa24-meta' }, (rule.expression || rule.kind) + ' · ' + rule.timeZone),
              h('p', { className: 'pa24-meta' }, rule.calendarChannel ? (rule.calendarChannel === 'wecom' ? L('企微日历', 'WeCom Calendar') : L('飞书日历', 'Feishu Calendar')) + ' · ' + L('事件 ', 'Event ') + (rule.eventId || L('标识待核对', 'ID unconfirmed')) : L('历史账本记录', 'Legacy ledger record')),
              h('p', { className: 'pa24-meta' }, rule.firstStart ? L('首次安排 ', 'Original start ') + date(rule.firstStart, tz) + ' · ' + L('后续时间以日历 App 为准', 'Check the calendar app for future occurrences') : rule.nextDueAt ? L('下次触发 ', 'Next due ') + date(rule.nextDueAt, tz) : L('没有后续账本计时', 'No future ledger timer')),
              rule.firstReminderAt && h('p', { className: 'pa24-meta' }, L('首次提醒时刻 ', 'Original reminder time ') + date(rule.firstReminderAt, tz) + ' · ' + L('原生编辑后以 App 为准', 'After native edits, check the app')),
              rule.stopReason && h('p', { className: 'pa24-meta' }, rule.stopReason),
              rule.nextOccurrence && h('p', { className: 'pa24-meta' }, L('待发送实例 ', 'Pending occurrence ') + date(rule.nextOccurrence.dueAt, tz))))),
            occurrences.length > 0 && h('section', { className: 'pa24-card' }, sectionHead('pulse', L('最近投递实例', 'Recent occurrences'), L('到期、稍后、跳过、发送和异常状态。', 'Due, snoozed, skipped, sent, and failed occurrences.')), occurrences.slice(0, 12).map(row => h('article', { key: row.id, className: 'pa24-job' },
              h('div', { className: 'pa24-row pa24-between' }, h('h3', null, row.ruleId), occurrenceStatus(row.status)),
              h('p', { className: 'pa24-meta' }, L('计划时间 ', 'Due ') + date(row.dueAt, tz) + (row.deferredUntil ? L(' · 稍后到 ', ' · Snoozed until ') + date(row.deferredUntil, tz) : ''))))),
            h('p', { className: 'pa24-meta' }, L('提醒归属以每条记录的日历渠道为准；这里保留备份和历史，平台接受不代表本人已读。', 'Each record keeps its calendar channel; this view preserves backups and history. Platform acceptance does not mean read.')));
        }

        // Owned by Panel, keyed by workspace and plan; leaving the detail must
        // not discard an in-flight action, its result, or an unsaved draft.
        function planRowState(states, key, plan) {
          if (!states.has(key)) {
            let value = { plan, time: (plan.schedule?.daily ?? plan.schedule?.weekly)?.time ?? '', dirty: false, busy: false, note: '', error: '' };
            const listeners = new Set();
            states.set(key, {
              getSnapshot: () => value,
              subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
              update: patch => { value = { ...value, ...patch }; listeners.forEach(listener => listener()); },
            });
          }
          return states.get(key);
        }

        function PlanCard({ plan: incomingPlan, skills, config, tz, refresh, planStates, workspaceKey }) {
          const row = planRowState(planStates, JSON.stringify([workspaceKey, incomingPlan.planId]), incomingPlan);
          const { plan, time, busy, note, error } = React.useSyncExternalStore(row.subscribe, row.getSnapshot);
          const scheduleText = plan => {
            const schedule = plan.schedule || {};
            if (schedule.daily) return L('每日 ', 'Daily ') + schedule.daily.time + ' · ' + (schedule.daily.time_zone || config?.timeZone);
            if (schedule.weekly) return L('每周 ', 'Weekly, weekdays ') + (schedule.weekly.weekdays || []).join(L('、', ', ')) + ' ' + schedule.weekly.time + ' · ' + (schedule.weekly.time_zone || config?.timeZone);
            if (schedule.at) return L('单次 · ', 'Once · ') + date(schedule.at, tz);
            if (schedule.after_seconds) return L('单次 · ', 'Once · after ') + schedule.after_seconds + L(' 秒后', 's');
            return L('计划时间见原生 Schedule', 'See native Schedule');
          };
          const planStatus = status => status === 'active' ? badge(L('已启用', 'Active'), 'blue', 'check') : status === 'paused' ? badge(L('已暂停', 'Paused'), 'amber', 'clock') : badge(L('已停止', 'Stopped'), 'neutral', 'close');
          const planKind = kind => ({ morning: L('晨报', 'Morning digest'), evening: L('晚间回顾', 'Evening review'), weekly: L('每周回顾', 'Weekly review'), once: L('一次性简报', 'One-off digest') }[kind] || kind);
          // F40（spec 2.11）：计划行配置面——时间内联编辑、语音开关、skill 选择、立即运行一次。

            React.useEffect(() => {
              if (row.getSnapshot().busy) return;
              row.update({ plan: incomingPlan, ...(!row.getSnapshot().dirty ? { time: (incomingPlan.schedule?.daily ?? incomingPlan.schedule?.weekly)?.time ?? '' } : {}) });
            }, [incomingPlan, row]);
            const button = (name, label, fn, props = {}) => h('button', { type: 'button', onClick: () => void fn(), ...props }, name && icon(name), label);
            const editable = plan.status === 'active' && (plan.schedule?.daily || plan.schedule?.weekly);
            const act = async (fn, okText, confirmTime = false) => {
              if (row.getSnapshot().busy) return;
              row.update({ busy: true, error: '', note: '' });
              try {
                const r = await fn();
                const confirmed = (await rpc('digests')).plans?.find(row => row.planId === plan.planId);
                if (!confirmed) throw new Error(L('操作返回后未读到该计划，请刷新核对。', 'The updated plan could not be read; refresh to check.'));
                row.update({ plan: confirmed, note: okText + (r?.message ? '：' + r.message : ''),
                  ...(confirmTime || !row.getSnapshot().dirty ? { dirty: false, time: (confirmed.schedule?.daily ?? confirmed.schedule?.weekly)?.time ?? '' } : {}) });
                await refresh();
              } catch (e) {
                row.update({ error: e.message });
              } finally { row.update({ busy: false }); }
            };
            const saveTime = () => act(
              () => rpc('action', { type: 'digest.reschedule', planId: plan.planId, kind: plan.kind, time: time.length === 5 ? time + ':00' : time, timeZone: (plan.schedule?.daily ?? plan.schedule?.weekly)?.time_zone, weekdays: plan.schedule?.weekly?.weekdays }),
              L('已改时间', 'Rescheduled'), true);
            const toggleVoice = () => act(
              () => rpc('action', { type: 'digest.set-voice', planId: plan.planId, voice: !plan.voice }),
              plan.voice ? L('已切为纯文本', 'Switched to text') : L('已开启语音版', 'Voice enabled'));
            const setSkill = skill => act(() => rpc('action', { type: 'digest.set-skill', planId: plan.planId, skill }), L('已换 skill', 'Skill updated'));
            const runNow = () => act(() => rpc('action', { type: 'digest.run-now', planId: plan.planId }), L('已生成', 'Generated'));
            return h('article', { key: plan.planId, className: 'pa24-job' },
              h('div', { className: 'pa24-row pa24-between' }, h('h3', null, plan.title || planKind(plan.kind)), planStatus(plan.status)),
              h('div', { className: 'pa24-row', style: { flexWrap: 'wrap' } },
                badge(plan.voice ? L('语音＋文本', 'Voice + text') : L('纯文本', 'Text only'), 'neutral', plan.voice ? 'bot' : 'note'),
                badge(L('skill ', 'Skill ') + (plan.skill || '—'), 'neutral', 'code')),
              h('p', { className: 'pa24-meta' }, scheduleText(plan)),
              plan.pendingChange && h('p', { role: 'alert', className: 'pa24-error' },
                L('计划变更尚未确认：', 'Plan change is not confirmed: ') + (plan.pendingChange.error || L('正在核对原计划，请勿重复创建。', 'Checking the original plan; do not create a duplicate.'))),
              plan.lastWindow && h('p', { className: 'pa24-meta' }, L('最近窗口 ', 'Last window ') + plan.lastWindow),
              editable && h('div', { className: 'pa24-row', style: { flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--pa-muted)' } },
                  L('时间 ', 'Time '),
                  h('input', { type: 'time', step: 1, value: time, onChange: e => row.update({ dirty: true, time: e.target.value }), disabled: busy, style: { width: 110, minHeight: 34 } }),
                  button('check', L('保存', 'Save'), saveTime, { disabled: busy || !time, className: 'pa24-quiet' })),
                button(plan.voice ? 'note' : 'bot', plan.voice ? L('关语音', 'Voice off') : L('开语音', 'Voice on'), toggleVoice, { disabled: busy, className: 'pa24-quiet' }),
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--pa-muted)' } },
                  L('skill ', 'Skill '),
                  h('select', { value: plan.skill || '', onChange: e => e.target.value !== plan.skill && setSkill(e.target.value), disabled: busy, style: { width: 190, minHeight: 34 } },
                    skills.map(s => h('option', { key: s.name, value: s.name },
                      s.name + (s.track === 'template' ? '' : L('（agent 轨·模型执行）', ' (agent track·model-run)')))))),
                button('play', L('立即运行一次', 'Run now'), runNow, { disabled: busy, className: 'pa24-quiet' })),
              error && h('p', { role: 'alert', style: { color: 'var(--pa-danger, #b42318)', fontSize: 12, margin: '4px 0' } }, error),
              note && h('p', { style: { color: 'var(--pa-green, #1f7a4d)', fontSize: 12, margin: '4px 0' } }, note),
              (plan.recent ?? []).length > 0 && h('details', null,
                h('summary', null, L('最近执行记录', 'Recent runs')),
                plan.recent.map((run, i) => h('p', { key: i, className: 'pa24-meta' }, run.window + ' · ' + (t(run.status) || run.status) + (run.completedAt ? ' · ' + date(run.completedAt, tz) : '')))),
              h('details', null,
                h('summary', null, L('技术标识', 'Technical IDs')),
                h('p', { className: 'pa24-meta' }, plan.planId + (plan.scheduleId ? ' · ' + plan.scheduleId : ''))));
        }

        function DigestDetail({ extra, state, config, tz, button, openRobot, openCard, refresh, planStates }) {
          const plans = (extra.digests?.plans ?? []).filter(plan => !plan.managed);
          const skills = extra.digests?.skills ?? [];
          const on = voiceOn(config);
          const tts = state.tts;
          const probe = tts?.probe?.result;
          const engineLine = !on
            ? L('语音版未启用：可在参数表单的「语音 TTS」分组选择引擎。', 'Voice is off: choose an engine in the Voice TTS section of the config form.')
            : L(`语音引擎：${config.tts.engine}${tts?.voice ? ' · ' + tts.voice : ''}`, `Voice engine: ${config.tts.engine}${tts?.voice ? ' · ' + tts.voice : ''}`);
          return h('section', null,
            sectionHead('history', L('旧计划兼容控制', 'Legacy plan controls'), L('与上方相同的旧计划；保留原时间、语音、Skill 和运行控制，复杂变更仍通过24私助会话。', 'The same legacy plans as above, with their original timing, voice, skill and run controls; complex changes stay in chat.'),
              h('div', { className: 'pa24-row' }, button('refresh', L('刷新', 'Refresh'), refresh, { className: 'pa24-quiet' }), button('chat', L('通过对话调整', 'Adjust in chat'), openRobot)), 'green'),
            extra._errors?.digests && h('div', { role: 'alert', className: 'pa24-error' }, h('strong', null, L('计划读取失败', 'Failed to read plans')), h('p', null, extra._errors.digests)),
            !extra.digests && !extra._errors?.digests && h('div', { className: 'pa24-card pa24-row', role: 'status' }, icon('refresh', { className: 'pa24-spin' }), L('正在读取周期计划…', 'Reading digest plans…')),
            extra.digests && plans.length === 0 && !extra._errors?.digests && h('p', { className: 'pa24-meta' }, L('当前没有旧周期服务记录。上方定时任务使用同一计划账本，不在此新建另一套计划。', 'No legacy digest plans. The scheduled tasks above use the same plan ledger; no second plan type is created here.')),
            plans.length > 0 && h('section', { className: 'pa24-card' }, plans.map(p => h(PlanCard, { key: p.planId, plan: p, skills, tz, config, refresh, planStates, workspaceKey: state.workspace?.path ?? '' }))),
            h('section', { className: 'pa24-card' },
              sectionHead('bot', L('语音 TTS', 'Voice TTS'), L('语音版到点先送达语音，随后紧跟全文文本。', 'Voice plans deliver audio first, then the full text.'),
                button('code', L('打开语音配置', 'Open voice config'), () => openCard('config', 'pa24-tts-config'), { className: 'pa24-quiet' }), 'green'),
              h('div', { className: 'pa24-note' },
                h('p', { className: 'pa24-meta' }, engineLine),
                probe ? h('p', { className: 'pa24-meta' }, (probe.ready ? L('引擎预检通过。', 'Engine probe passed.') : L('引擎预检未通过：', 'Engine probe failed: ') + (probe.problems || []).join('；'))) : h('p', { className: 'pa24-meta' }, L('尚未预检（引擎/密钥/依赖存在性只读检查）。', 'Not probed yet (read-only check of engine/key/dependencies).')),
                on && h('p', { className: 'pa24-meta' }, L('引擎、音色与密钥引用均在参数表单维护。', 'Manage the engine, voice, and secret reference in the config form.'))),
              h('div', { className: 'pa24-row' },
                button('refresh', L('检测语音引擎', 'Probe voice engine'), () => rpc('action', { type: 'tts.probe' }), { className: 'pa24-quiet' }),
                on && button('bot', L('发一条测试语音', 'Send a test voice'), () => rpc('action', { type: 'tts.test' }), { key: 'test', className: 'pa24-quiet' }))));
        }

        const planStateLabel = plan => plan.recycled_at ? L('已回收', 'Recycled') : plan.delete_when_idle ? L('等待结束后删除', 'Deleting after completion')
          : plan.blocks?.length || plan.skillBlock ? L('需处理', 'Needs attention') : plan.status === 'active' && (!plan.task_config || plan.owner_enabled) ? L('已启用', 'Enabled') : L('已暂停', 'Paused');
        const planTimeZone = (plan, fallback) => plan.task_config?.timeZone ?? plan.schedule_spec?.daily?.time_zone ?? plan.schedule_spec?.weekly?.time_zone ?? plan.schedule_spec?.cron?.time_zone ?? plan.schedule_spec?.time_zone ?? fallback;
        const planTimingLabel = plan => {
          const spec = plan.schedule_spec || {}, zone = planTimeZone(plan);
          if (spec.at) return L('一次性 · ', 'Once · ') + date(spec.at, zone);
          if (spec.daily) return L('每天 ', 'Daily ') + spec.daily.time + ' · ' + zone;
          if (spec.weekly) return (plan.kind === 'weekdays' ? L('周一至周五（不含法定工作日判断）', 'Monday–Friday (no holiday calendar)')
            : L('每周 ', 'Weekly ') + spec.weekly.weekdays.map(day => L('星期' + '一二三四五六日'[day - 1], ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][day - 1])).join('、')) + ' · ' + spec.weekly.time + ' · ' + zone;
          if (spec.every_seconds) return L('每隔 ', 'Every ') + spec.every_seconds + L(' 秒', ' seconds');
          if (spec.cron) return L('规则 ', 'Rule ') + spec.cron.expression + ' · ' + zone + (plan.kind === 'monthly' ? L('（无该月日期则跳过）', ' (skip missing dates)') : '');
          return L('历史未记录时间规则', 'Timing rule not recorded');
        };
        const runStatusLabel = value => ({ pending: L('排队待执行', 'Queued'), running: L('执行中', 'Executing'), waiting: L('等待处理', 'Waiting'), timed_out: L('累计执行超时', 'Execution timed out'), stopping: L('正在停止', 'Stopping'), stopped: L('已停止', 'Stopped'), completed: L('执行已结束', 'Execution finished'), failed: L('执行失败', 'Execution failed'), needs_reconciliation: L('结果待核对', 'Needs reconciliation') }[value] || t(value));
        const runSourceLabel = row => row.test_delivery ? L('晨报试送', 'Test delivery')
          : ({ manual: L('手工', 'Manual'), schedule: L('到点触发', 'Scheduled'), trial: L('试运行', 'Trial'), rerun: L('重跑', 'Rerun'), continuation: L('接续', 'Continuation'), local: L('本地', 'Local'), feishu: L('飞书', 'Feishu') }[row.source] || L('历史未记录', 'Not recorded'));
        const deliveryLabel = (value, channel) => ({ not_requested: L('仅保存', 'Saved only'), suppressed: L('按规则不推送', 'Suppressed by rule'), pending: L('待投递', 'Pending delivery'), sending: L('正在投递', 'Sending'), sent: channel === 'local' ? L('已送入原会话', 'Delivered to original session') : channel ? L('平台已接收', 'Platform received') : L('结果已投递', 'Result delivered'), partial: L('部分投递', 'Partially delivered'), limited: L('投递受限', 'Delivery limited'), failed: L('投递失败', 'Delivery failed'), unknown: L('投递待核对', 'Delivery unknown'), expired: L('过期未投递', 'Expired'), redirected: L('已回退', 'Redirected') }[value] || L('历史未记录', 'Not recorded'));
        // #315: a notice delivered via a Feishu stand-in says so wherever its status is summed up.
        const deliveryBadge = status => { const style = { sent: ['blue', 'check'], failed: ['danger', 'alert'], unknown: ['amber', 'info'], partial: ['amber', 'info'], pending: ['amber', 'clock'], sending: ['blue', 'pulse'] }[status] || ['neutral', 'info']; return badge(deliveryLabel(status), ...style); };
        const viaStandIn = (status, fallback) => fallback && status === 'sent' ? L('已送达（微信未能送达，改由飞书送达）', 'Delivered via Feishu (WeChat did not receive it)') : deliveryLabel(status);
        const saveDownload = file => {
          const url = URL.createObjectURL(new Blob([file.content], { type: 'application/json;charset=utf-8' })), link = document.createElement('a');
          link.href = url; link.download = file.filename; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
        };
        const planSourceLabel = source => [
          source.name || source.sourceId,
          source.domain === 'todo' ? L('待办', 'Tasks') : L('日历', 'Calendar'),
          source.platform === 'wecom' ? L('企业微信', 'WeCom') : L('飞书', 'Feishu'),
        ].join(' · ');
        const weixinScheduleNotice = () => h('p', { className: 'pa24-note' }, L('仅文本。启用前将预览并确认固定微信身份和发送条件。主人相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过；微信明确没有送达时改由飞书送达并注明，结果未知的先由本人核对。', 'Text only. The fixed WeChat identity and sending conditions are previewed and confirmed before enabling. A send more than a day after the owner last wrote has not been verified on real WeChat; a result WeChat definitely did not take goes to Feishu with a note, and an unknown one is left for the owner to verify.'));
        function PlanAuthorization({ value, config }) {
          const auth = value.authorization, timeZone = value.timeZone || value.configuration?.timeZone;
          const sourceName = id => {
            const label = value.sourceLabels?.find(source => source.id === id);
            return label ? L(label.name,label.nameEn) : config?.sources?.entries?.find(source => source.id === id)?.name;
          };
          return h('div', { className: 'pa24-note' },
            value.message && h('p', null, L(value.message, value.messageEn || technicalText(value.message))), (value.notices || []).map((note, i) => h('p', { key: i }, note)),
            value.scheduleSpec && h('p', null, L('调整后的时间：', 'Timing after change: ') + planTimingLabel({ schedule_spec: value.scheduleSpec, kind: value.kind })),
            typeof value.voice === 'boolean' && h('p', null, L('语音：', 'Voice: ') + (value.voice ? L('语音并附完整文本', 'Voice plus full text') : L('纯文本', 'Text only'))),
            value.executionMode && h('p', null, L('执行方式：', 'Execution: ') + (value.usesModel === true ? L('使用模型', 'Uses the model') : value.usesModel === false ? L('固定模板，不调用模型', 'Fixed template, no model call') : L('原 Skill 来源待核对', 'Original skill source needs verification'))),
            value.legacy && h('p', null, L('旧计划当前通知配置：', 'Current legacy notification setting: ') + (value.legacyDelivery ? value.legacyDelivery.channel + ' · ' + (value.legacyDelivery.target || L('目标随原通知路径核验', 'Target checked by the original delivery path')) : L('仅保存', 'Save only'))),
            auth && h('div', null, h('p', null, L('Skill：', 'Skill: ') + auth.skill.name + ' · ' + auth.skill.versionId),
              h('p', null, L('工具：', 'Tools: ') + (auth.skill.tools.join('、') || L('无', 'None'))),
              h('p', null, L('包内资源：', 'Package resources: ') + (auth.skill.resources.join('、') || L('无', 'None'))),
              [...(auth.readTargets || []).map(target => ({ target, capability: 'read' })), ...auth.targets].map(({ target, capability }) =>
                h('p', { key: target.sourceId + capability }, (capability === 'read' ? L('读取', 'Read') : capability) + ' · '
                  + planSourceLabel({ ...target, name: sourceName(target.sourceId) }) + ' · ' + target.resource.id)),
              h('p', null, auth.delivery ? L('固定投递给主人：', 'Fixed owner delivery: ') + auth.delivery.channel + ' · ' + auth.delivery.target : L('结果仅保存', 'Save results only')),
              auth.delivery?.channel === 'weixin' && h('div', null,
                h('p', null, L('微信账号：', 'WeChat account: ') + auth.delivery.accountId),
                h('p', null, L('接收主人：', 'Receiving owner: ') + auth.delivery.ownerId),
                h('p', { className: 'pa24-meta' }, L('绑定版本：', 'Binding version: ') + auth.delivery.generation),
                h('p', null, L('仅文本。发送前仍须核验账号可用性与平台条件。微信明确发不出去时，同一份结果改由飞书送达并在正文开头注明，原目标不变；平台接纳不表示本人已读。主人相隔一天以上没有来信时的主动发送，还没有在真实微信上验证过。', 'Text only. Account availability and platform conditions are checked again before sending. When WeChat definitely cannot take it, the same result goes to Feishu with a note at the top and the target stays; platform acceptance does not mean you have read it. A send more than a day after the owner last wrote has not been verified on real WeChat.')))),
            value.nextTimes?.length > 0 && h('div', null, h('strong', null, L('未来触发时间', 'Upcoming occurrences') + (timeZone ? ' · ' + timeZone : '')), value.nextTimes.map(at => h('p', { key: at, className: 'pa24-meta' }, date(at, timeZone || 'UTC')))));
        }
        function TaskPlanForm({ form, setForm, catalog, binding, config, busy, onPreview, onSave, onDiscard, draft, refreshTick, formError }) {
          const [skill, setSkill] = React.useState(null), [error, setError] = React.useState('');
          const [voiceChoice, setVoiceChoice] = React.useState(false);
          React.useEffect(() => { setVoiceChoice(false); }, [binding, refreshTick]);
          React.useEffect(() => {
            const abort = new AbortController(); setSkill(null); setError('');
            if (form.skillId) rpc('skills.inspect', { id: form.skillId, workspaceBinding: binding }, abort.signal).then(value => { if (!abort.signal.aborted && value.workspaceBinding === binding) setSkill(value); }).catch(error => { if (!abort.signal.aborted) setError(error.message); });
            return () => abort.abort();
          }, [form.skillId, binding, refreshTick]);
          const field = (label, node) => h('label', { key: label, className: 'pa24-field' }, label, node);
          const set = (key, value) => setForm({ ...form, [key]: value });
          const timing = (key, value) => set('timing', { ...form.timing, [key]: value });
          const delivery = (key, value) => {
            if (key === 'channel' && value === 'weixin' && form.delivery.voice) { setVoiceChoice(true); return; }
            if (key === 'channel') setVoiceChoice(false);
            set('delivery', { ...form.delivery, [key]: value, ...(key === 'channel' && value !== 'feishu' ? { voice: false } : {}) });
          };
          const text = (value, onChange, props = {}) => h('input', { value: value ?? '', onChange: event => onChange(event.target.value), ...props });
          const options = (value, onChange, entries) => h('select', { value, onChange: event => onChange(event.target.value) }, entries.map(([key, label]) => h('option', { key, value: key }, label)));
          let parameters = null;
          try { const parsed = JSON.parse(form.parametersText); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parameters = parsed; } catch {}
          const parameterFields = skill?.metadata?.pa24?.parameters || (skill?.type === 'template' ? { title: { type: 'string', description: L('结果标题', 'Result title') } } : {});
          return h('fieldset', { className: 'pa24-card', disabled: busy }, h('legend', null, form.id ? L('编辑暂停的计划', 'Edit paused plan') : L('新建定时任务', 'New scheduled task')),
            h('section', { className: 'pa24-form-section' }, h('h3', { className: 'pa24-form-section-title' }, icon('note'), L('任务内容', 'Task content')),
              field(L('名称', 'Name'), text(form.title, value => set('title', value), { maxLength: 120 })),
              field('Skill', options(form.skillId, value => setForm({ ...form, skillId: value, parametersText: '{}' }), [['', L('选择任务或模板', 'Choose a task or template')], ...(catalog?.entries || []).filter(entry => ['task', 'template'].includes(entry.type)).map(entry => [entry.id, entry.name + ' · ' + (entry.source === 'builtin' ? L('内置原件', 'Built-in') : entry.source === 'managed' ? L('受管', 'Managed') : L('工作区', 'Workspace'))])])),
              form.skillId === 'builtin:daily-planning' && h('p', { className: 'pa24-note' }, L('智能工作晨报会使用模型：结合昨日进展、日程和截止，保存今日工作建议。采纳由你决定，已有采纳安排会保留。定时运行请将工作日期留空。', 'The intelligent morning brief uses the model to combine prior progress, calendar commitments and deadlines into a saved daily proposal. You decide what to adopt; accepted plans remain intact. Leave the work date blank for scheduled runs.')),
              error && h('p', { role: 'alert', className: 'pa24-error' }, error),
              Object.entries(parameterFields).map(([name, definition]) => field(form.skillId === 'builtin:daily-planning' && name === 'date'
                ? L('工作日期（可选，YYYY-MM-DD；定时晨报留空）', 'Work date (optional, YYYY-MM-DD; leave blank for scheduled briefs)')
                : name + (definition.required ? ' *' : '') + (definition.description ? ' · ' + definition.description : ''),
                h('input', { type: definition.type === 'boolean' ? 'checkbox' : ['integer', 'number'].includes(definition.type) ? 'number' : 'text',
                  ...(definition.type === 'boolean' ? { checked: parameters?.[name] ?? definition.default ?? false } : { value: parameters?.[name] ?? definition.default ?? '', step: definition.type === 'integer' ? 1 : 'any' }),
                  disabled: !parameters, onChange: event => { const value = definition.type === 'boolean' ? event.target.checked : ['integer', 'number'].includes(definition.type) ? Number(event.target.value) : event.target.value;
                    set('parametersText', JSON.stringify({ ...parameters, [name]: value }, null, 2)); } }))),
              !parameters && h('p', { role: 'alert' }, L('参数 JSON 必须是有效对象；修正后可继续编辑参数字段。', 'Parameters must be a valid JSON object before editing fields.')),
              h('details', null, h('summary', null, L('全部参数 JSON', 'All parameters as JSON')), field(L('参数对象', 'Parameter object'), h('textarea', { rows: 4, value: form.parametersText, onChange: event => set('parametersText', event.target.value) })))),
            h('section', { className: 'pa24-form-section' }, h('h3', { className: 'pa24-form-section-title' }, icon('calendarClock'), L('时间规则', 'Timing')),
              field(L('时间规则', 'Timing rule'), options(form.timing.type, value => timing('type', value), [['once', L('一次性', 'Once')], ['daily', L('每天', 'Daily')], ['weekdays', L('周一至周五', 'Monday–Friday')], ['weekly', L('每周', 'Weekly')], ['monthly', L('每月', 'Monthly')], ['interval', L('间隔', 'Interval')], ['advanced', L('高级规则', 'Advanced')]])),
              field(L('时区', 'Time zone'), text(form.timeZone, value => set('timeZone', value))),
              form.timing.type === 'once' && field(L('日期时间（按上方时区，可输入 ISO 偏移）', 'Date and time (zone above, or ISO offset)'), text(form.timing.at, value => timing('at', value), { placeholder: '2026-11-01T09:00:00' })),
              ['daily', 'weekdays', 'weekly', 'monthly'].includes(form.timing.type) && field(L('时刻', 'Time'), text(form.timing.time || '09:00:00', value => timing('time', value.length === 5 ? value + ':00' : value), { type: 'time', step: 60 })),
              form.timing.type === 'weekly' && h('fieldset', { className: 'pa24-note' }, h('legend', null, L('每周哪些天', 'Weekdays')), [1, 2, 3, 4, 5, 6, 7].map(day => field(L('星期' + '一二三四五六日'[day - 1], ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day - 1]), h('input', { type: 'checkbox', checked: (form.timing.weekdays || []).includes(day), onChange: event => timing('weekdays', event.target.checked ? [...(form.timing.weekdays || []), day].sort() : form.timing.weekdays.filter(value => value !== day)) })))),
              form.timing.type === 'monthly' && field(L('每月几日（无该日则跳过）', 'Day of month (skip missing dates)'), text(form.timing.day || 1, value => timing('day', Number(value)), { type: 'number', min: 1, max: 31 })),
              form.timing.type === 'interval' && field(L('间隔秒数（至少 60 秒）', 'Interval seconds (minimum 60)'), text(form.timing.seconds || 3600, value => timing('seconds', Number(value)), { type: 'number', min: 60 })),
              form.timing.type === 'advanced' && field(L('Cron 表达式', 'Cron expression'), text(form.timing.expression, value => timing('expression', value), { placeholder: '0 9 * * 1-5' })),
              field(L('累计执行时限（分钟，等待不计入）', 'Execution limit (minutes, waits excluded)'), text(form.executionLimitMs / 60000, value => set('executionLimitMs', Number(value) * 60000), { type: 'number', min: 1 / 60, max: 1440, step: 'any' }))),
            h('section', { className: 'pa24-form-section' }, h('h3', { className: 'pa24-form-section-title' }, icon('check'), L('结果、投递与授权', 'Results, delivery and authorization')),
              field(L('结果投递', 'Delivery'), options(form.delivery.channel, value => delivery('channel', value), [['none', L('仅保存', 'Save only')], ['feishu', L('飞书主人', 'Feishu owner')], ['wecom', L('企微主人', 'WeCom owner')],
                ['weixin', L('微信本人（文本）', 'WeChat owner (text)')]])),
              voiceChoice && h('div', { role: 'alert', className: 'pa24-note' }, h('p', null, L('微信仅支持文本。此计划已选择语音，请明确选择投递方式。', 'WeChat supports text only. This plan includes voice; choose how to deliver it.')),
                h('button', { type: 'button', onClick: () => { setVoiceChoice(false); set('delivery', { ...form.delivery, channel: 'weixin', voice: false }); } }, L('改用微信文本', 'Use WeChat text')),
                h('button', { type: 'button', onClick: () => setVoiceChoice(false) }, L('保留原渠道和语音', 'Keep the original channel and voice'))),
              form.delivery.channel === 'weixin' && weixinScheduleNotice(),
              field(L('通知条件', 'Notify when'), options(form.delivery.mode, value => delivery('mode', value), [['always', L('每次完成', 'Every completion')], ['changed', L('结果正文变化', 'Result text changes')], ['errors', L('仅异常或需处理', 'Errors or attention only')]])),
              form.delivery.channel === 'feishu' && field(L('语音并附完整文本', 'Voice plus full text'), h('input', { type: 'checkbox', checked: form.delivery.voice, onChange: event => delivery('voice', event.target.checked) })),
              field(L('我明确预约此时投递，可覆盖免打扰', 'Deliver at my reserved time, overriding quiet hours'), h('input', { type: 'checkbox', checked: form.delivery.overrideQuiet, onChange: event => delivery('overrideQuiet', event.target.checked) })),
              h('details', null, h('summary', null, L('业务写入目标', 'Business write targets')), h('p', { className: 'pa24-meta' }, L('不填时在启用核验时使用默认选择；确认后固定资源。', 'Blank uses the default during verification; confirmation pins the resource.')),
                ['calendar', 'todo'].map(domain => {
                  const label = domain === 'calendar' ? L('日历', 'Calendar') : L('待办', 'Task');
                  const selection = (key, value) => { const selectors = { ...form.selectors }, current = { ...selectors[domain] }; if (value.trim()) current[key] = value; else delete current[key];
                    if (Object.keys(current).length) selectors[domain] = current; else delete selectors[domain]; set('selectors', selectors); };
                  return h('fieldset', { key: domain }, h('legend', null, label),
                    field(label + L('来源', ' source'), options(form.selectors?.[domain]?.sourceId || '', value => selection('sourceId', value), [['', L('按公司／项目或默认来源', 'Use company/project or default')], ...(config?.sources?.entries || []).filter(entry => entry.domain === domain).map(entry => [entry.id, entry.name])])),
                    field(label + L('公司', ' company'), text(form.selectors?.[domain]?.company, value => selection('company', value))),
                    field(label + L('项目', ' project'), text(form.selectors?.[domain]?.project, value => selection('project', value))));
                }))),
            draft && h(PlanAuthorization, { value: draft, config }),
            h('div', { className: 'pa24-form-actions' },
              h('button', { type: 'button', disabled: voiceChoice, onClick: onPreview }, icon('calendarClock'), L('校验并预览时间', 'Validate and preview')),
              h('button', { type: 'button', className: 'pa24-primary', disabled: !draft || voiceChoice, onClick: onSave }, icon('check'), L('保存为暂停', 'Save paused')),
              h('button', { type: 'button', className: 'pa24-quiet', onClick: onDiscard }, icon('close'), L('放弃草稿', 'Discard draft')),
              formError && h('p', { role: 'alert', className: 'pa24-error' }, formError),
              h('p', { className: 'pa24-meta' }, draft ? L('预览已通过，可保存为暂停；不会触发运行。', 'Preview passed. Save paused without running.') : L('请先校验并预览时间；通过后才能保存为暂停。', 'Validate and preview first; saving paused unlocks after a valid preview.'))));
        }
        function PlanSettingsEditor({ plan, settings, draft, onChange, onPreview, disabled }) {
          const pending = draft?.planId === plan.id ? draft : null, values = { ...settings, ...pending?.values };
          const change = (key, value) => onChange({ planId: plan.id, revision: pending?.revision ?? plan.revision, values: { ...pending?.values, [key]: value } });
          const field = (label, node) => h('label', { className: 'pa24-field' }, label, node);
          return h('details', null, h('summary', null, L('调整时间与语音', 'Adjust timing and voice')),
            h('p', { className: 'pa24-meta' }, L('保留原启停选择和其他配置；预览后确认。', 'Keep the on/off choice and other settings; preview before confirming.')),
            field(L('时区', 'Time zone'), h('input', { value: values.timeZone || '', disabled, onChange: event => change('timeZone', event.target.value) })),
            values.time !== undefined && field(L('时刻', 'Time'), h('input', { type: 'time', step: 60, value: values.time, disabled, onChange: event => change('time', event.target.value) })),
            values.at !== undefined && field(L('一次性日期时间（含时区）', 'One-off date and time (with offset)'), h('input', { value: values.at, disabled, onChange: event => change('at', event.target.value) })),
            values.weekdays && h('fieldset', null, h('legend', null, L('每周哪些天', 'Weekdays')), [1, 2, 3, 4, 5, 6, 7].map(day => h('label', { key: day, className: 'pa24-check' },
              h('input', { type: 'checkbox', disabled, checked: values.weekdays.includes(day), onChange: event => change('weekdays', event.target.checked ? [...values.weekdays, day].sort() : values.weekdays.filter(value => value !== day)) }), L('星期' + '一二三四五六日'[day - 1], ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day - 1])))),
            field(L('语音并附完整文本', 'Voice plus full text'), h('input', { type: 'checkbox', checked: !!values.voice, disabled, onChange: event => change('voice', event.target.checked) })),
            h('button', { type: 'button', disabled: disabled || !pending, onClick: () => onPreview({ settings: pending.values, expectedRevision: pending.revision }) }, L('预览时间与语音调整', 'Preview timing and voice changes')));
        }

        // The admission decision is immutable. A queued run can still be skipped later.
        function PlanEvidence({ value, reads, openRun, deliveries }) {
          const e = value;
          const reasons = {
            preauthorized: L('已按确认范围接纳', 'Accepted within the confirmed scope'),
            plan_changed: L('设置或授权发生变化', 'Settings or authorization changed'),
            inactive: L('任务暂停或时间规则已变更', 'Task paused or schedule changed'),
            legacy_window: L('旧简报已处理本次任务', 'Already handled by the legacy digest'),
            expired: L('已超过补执行时间', 'Catch-up period expired'),
            superseded: L('已有更新的到点记录', 'A newer occurrence takes priority'),
            overlap: L('上次运行还未结束', 'Previous run still open'),
            cancelled: L('原请求已取消', 'Original request cancelled'),
            future: L('尚未到执行时间', 'Not due yet'),
            blocked: L('未通过执行检查，请核对任务设置和授权', 'Check the task settings and authorization before running'),
          };
          const source = e.test_delivery ? runSourceLabel(e) : e.source === 'manual' ? L('手动运行', 'Manual request') : e.source === 'rerun' ? L('本人重跑', 'Owner rerun')
            : e.source === 'schedule' ? L('定时触发', 'Scheduled') : L('来源待核对', 'Source unverified');
          const at = instant => {
            if (!instant) return L('时间未记录', 'Time unavailable');
            try { return date(instant, e.timeZone || 'UTC') + ' · ' + (e.timeZone || 'UTC'); } catch { return instant; }
          };
          const decision = reasons[e.reasonCode] || L('缺少当时的接纳依据', 'Admission evidence missing');
          const started = e.status === 'started', queued = e.status === 'queued';
          const state = { started: L('已启动', 'Started'), queued: L('排队中', 'Queued'), skipped: L('已跳过', 'Skipped'),
            rejected: L('未接纳', 'Rejected'), expired: L('已过期', 'Expired') }[e.status];
          const detail = [
            [L('决定时间', 'Decision time'), at(e.decidedAt)],
            [L('任务编号', 'Plan ID'), e.planId], [L('任务版本', 'Plan revision'), e.planRevision],
            [L('交办编号', 'Work ID'), e.workItemId], [L('运行编号', 'Run ID'), e.runId],
            [L('授权核验', 'Authorization checked'), e.verifiedAt && at(e.verifiedAt)],
            [L('原授权时间', 'Original authorization'), e.authorizedAt && at(e.authorizedAt)],
            ['Skill', [e.skillId, e.versionId].filter(Boolean).join(' · ')],
            [L('工具', 'Tools'), e.tools?.join(', ')], [L('操作', 'Actions'), e.actions?.join(', ')],
            [L('包内资源数', 'Package resources'), e.resourceCount], [L('写入目标数', 'Write targets'), e.targetCount],
            [L('获准读取的来源数', 'Permitted read sources'), e.readTargetCount],
            [L('原运行', 'Prior run'), e.fromRunId], [L('调度版本', 'Schedule generation'), e.generation],
            [L('原消息', 'Original message'), e.messageId], [L('发生记录', 'Occurrence'), e.triggerId],
            [L('准入规则', 'Admission policy'), e.policyVersion], [L('决定编号', 'Decision ID'), e.decisionId],
            [L('配置指纹', 'Configuration fingerprint'), e.configurationHash], [L('授权指纹', 'Authorization fingerprint'), e.authorizationHash],
            [L('程序包指纹', 'Package fingerprint'), e.packageHash], [L('结果指纹', 'Result fingerprint'), e.resultHash],
          ];
          return h('article', { className: 'pa24-job pa24-occurrence' },
            h('div', { className: 'pa24-row' }, badge(state || L('待核对', 'Needs review'), started ? 'blue' : queued ? 'neutral' : 'amber', started ? 'pulse' : queued ? 'clock' : 'info'),
              h('strong', null, source), h('span', { className: 'pa24-meta' }, at(e.triggeredAt))),
            h('div', { className: 'pa24-row' }, h('span', null, decision),
              e.runStatus && h('strong', null, runStatusLabel(e.runStatus)),
              deliveries && e.deliveryStatus && h('span', null, viaStandIn(e.deliveryStatus, deliveries.some(row => row.fallback)))),
            e.windowAt && e.windowAt !== e.triggeredAt && h('p', null, L('沿用原任务时间 ', 'Original reporting time ') + at(e.windowAt)),
            e.missing?.length > 0 && h('p', { className: 'pa24-meta' }, L(e.missing.join(' '), 'Some original records could not be verified. Check the task and run history.')),
            reads && h('div', { className: 'pa24-read-sources' }, h('strong', null, L('结果引用的业务来源', 'Business sources for this result')),
              reads.inherited && h('p', { className: 'pa24-meta' }, L('包括沿用的上下文', 'Includes inherited context')),
              reads.sources.map((item, index) => h('p', { key: index }, planSourceLabel(item))),
              !reads.complete ? h('p', null, L('部分来源记录缺失或当前无法核验。', 'Some source records are missing or cannot be verified.'))
                : !reads.sources.length && h('p', null, L('未记录日历或待办来源。', 'No calendar or task sources recorded.'))),
            h('details', null, h('summary', null, L('核对当时的配置与授权', 'Check original settings and authorization')),
              detail.filter(([, text]) => text != null && text !== '').map(([label, text]) => h('p', { key: label, className: 'pa24-meta' }, label + ' · ' + text))),
            e.runId && openRun && h('button', { type: 'button', className: 'pa24-quiet', onClick: () => openRun(e) }, icon('pulse'), L('查看本次运行与投递', 'View this run and delivery')));
        }
        function PlanOccurrences({ plan, page, offset, move, openRuns }) {
          const openRun = e => openRuns({ kind: 'runs', range: 'all', planId: plan.id }, {
            id: e.runId, skillId: e.skillId, source: e.source, test_delivery: e.test_delivery, createdAt: e.decidedAt, title: L('定时任务运行', 'Scheduled task run'),
          });
          return h('details', { className: 'pa24-occurrences' },
            h('summary', null, L('到点与手动请求', 'Scheduled and manual requests') + ' · ' + page.total),
            page.offset !== offset ? h('p', { role: 'status' }, L('正在读取记录…', 'Reading requests…'))
              : page.rows.length ? page.rows.map(row => h(PlanEvidence, { key: row.id, value: row.evidence, openRun }))
                : h('p', { role: 'status' }, L('还没有到点或手动请求。', 'No scheduled or manual requests yet.')),
            (page.total > 20 || offset > 0) && h('nav', { className: 'pa24-row', 'aria-label': L('请求记录分页', 'Request history pages') },
              h('button', { type: 'button', disabled: !offset, onClick: () => move(offset - 20) }, L('较新记录', 'Newer requests')),
              h('button', { type: 'button', disabled: offset + 20 >= page.total, onClick: () => move(offset + 20) }, L('更早记录', 'Older requests'))));
        }

        function TaskPlansDetail(helpers) {
          const { state, extra, config, tz, planStates, openCard, refresh } = helpers, binding = state.workspaceBinding;
          const model = planRowState(planStates, 'task-manager:' + binding, {}), view = React.useSyncExternalStore(model.subscribe, model.getSnapshot);
          const [catalog, setCatalog] = React.useState(null), [catalogError, setCatalogError] = React.useState(''), [list, setList] = React.useState({ loading: true }), [detail, setDetail] = React.useState(null);
          const triggerOffset = view.triggerPage && view.triggerPage.id === view.selected ? view.triggerPage.offset : 0;
          const query = view.query || '', filter = view.filter || '', skillFilter = helpers.appFilter ?? view.skillFilter ?? '', offset = view.offset || 0;
          React.useEffect(() => {
            const abort = new AbortController(); setCatalogError(''); setCatalog(previous => previous?.workspaceBinding === binding ? previous : null);
            rpc('skills.catalog', { workspaceBinding: binding }, abort.signal).then(value => { if (!abort.signal.aborted && value.workspaceBinding === binding) setCatalog(value); }).catch(error => { if (!abort.signal.aborted) setCatalogError(error.message); });
            return () => abort.abort();
          }, [binding, view.tick]);
          React.useEffect(() => {
            const abort = new AbortController(), key = JSON.stringify([binding, query, filter, skillFilter, offset]); let pending = false;
            setList(previous => previous.key === key ? { ...previous, loading: true, error: null } : { key, loading: true });
            const load = async () => { if (pending) return; pending = true; try {
              const result = await rpc('plans', { workspaceBinding: binding, query, state: filter, skillId: skillFilter, offset }, abort.signal);
              if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total)) throw new Error(L('计划列表响应不完整，请刷新重试。', 'Incomplete plan list; refresh to retry.'));
              if (!abort.signal.aborted && result.workspaceBinding === binding) setList({ key, data: result });
              if (view.selected) { const result = await rpc('plans.inspect', { workspaceBinding: binding, id: view.selected, offset: triggerOffset }, abort.signal); if (!abort.signal.aborted && result.workspaceBinding === binding) setDetail(result); }
            } catch (error) { if (!abort.signal.aborted) setList(previous => ({ ...previous, loading: false, error: error.message })); } finally { pending = false; } };
            setDetail(previous => previous?.workspaceBinding === binding && previous?.plan.id === view.selected ? previous : null); void load(); const timer = setInterval(load, 5000); return () => { abort.abort(); clearInterval(timer); };
          }, [binding, query, filter, skillFilter, offset, view.tick, view.selected, triggerOffset]);
          const update = patch => model.update({ ...patch, error: '', draftError: '', preview: null, approved: false });
          const change = async (payload, errorScope = 'detail') => {
            if (model.getSnapshot().busy) return;
            const selection = model.getSnapshot();
            const body = { type: 'plan.change', workspaceBinding: binding, ...payload }, key = JSON.stringify(body), prior = model.getSnapshot().request;
            const request = prior?.key === key ? prior : { key, id: crypto.randomUUID() }; model.update({ request, busy: true, ...(errorScope === 'form' ? { draftError: '' } : { error: '' }), note: '' });
            try {
              const result = await rpc('action', { ...body, requestId: request.id });
              const current = model.getSnapshot(), sameSelection = current.selected === selection.selected && current.form === selection.form;
              model.update({ ...(sameSelection ? { selected: result.plan?.id || selection.selected, form: null, settings: null, preview: null, approved: false } : {}), request: null, tick: (model.getSnapshot().tick || 0) + 1,
                note: result.trigger ? (result.trigger.reason || L('已接纳本次触发；执行状态见运行记录。', 'Trigger accepted; see run history for execution.')) : L('操作已保存，原历史保留。', 'Saved; original history retained.') });
              await refresh().catch(() => {});
            } catch (error) { model.update(errorScope === 'form' ? { draftError: error.message } : { error: error.message }); }
            finally { model.update({ busy: false }); }
          };
          const preview = async (endpoint, op, extra = {}) => {
            if (!detail || view.busy) return; model.update({ busy: true, error: '', preview: null, approved: false });
            try { const result = await rpc(endpoint, { id: detail.plan.id, workspaceBinding: binding, ...extra }); if (result.workspaceBinding === binding && model.getSnapshot().selected === detail.plan.id) model.update({ preview: { ...result, op, extra } }); }
            catch (error) { model.update({ error: error.message }); } finally { model.update({ busy: false }); }
          };
          const edit = form => update({ selected: form.id || null, form: { ...form, parameters: form.parameters || {}, parametersText: JSON.stringify(form.parameters || {}, null, 2) }, draft: null });
          const fresh = async preset => {
            if (!preset) { edit({ title: '', skillId: '', timing: { type: 'daily', time: '09:00:00' }, timeZone: config?.timeZone || 'Asia/Shanghai', executionLimitMs: 900000, parameters: {}, selectors: {}, delivery: { channel: config?.preferences?.notify || config?.notifyChannel || (config?.mode === 'feishu' ? 'feishu' : 'none'), mode: 'always', voice: false, overrideQuiet: false } }); return; }
            const selection = model.getSnapshot(); model.update({ busy: true, error: '' });
            try {
              const result = await rpc('plans.draft', { workspaceBinding: binding, preset, title: L(...({ morning: ['智能工作晨报', 'Intelligent morning brief'], evening: ['晚间复盘', 'Evening review'], weekly: ['周回顾', 'Weekly review'] })[preset]) });
              const current = model.getSnapshot();
              if (result.workspaceBinding === binding && current.selected === selection.selected && current.form === selection.form) edit(result.form);
            } catch (error) { model.update({ error: error.message }); } finally { model.update({ busy: false }); }
          };
          // An explicit preview click opens an editable draft. Preserve any unsaved work.
          const sceneRequest = React.useRef(null);
          React.useEffect(() => {
            const preset = helpers.detailPreset?.value?.scenario;
            if (!preset || sceneRequest.current === helpers.detailPreset) return;
            sceneRequest.current = helpers.detailPreset;
            if (!view.form && !view.busy) void fresh(preset);
            else model.update({ note: L('保留了正在编辑的设置，未覆盖为预设。', 'Your current draft has been preserved.') });
          }, [helpers.detailPreset]);
          const formPayload = () => {
            const { parametersText, ...form } = view.form, parameters = JSON.parse(parametersText);
            if (form.skillId === 'builtin:daily-planning' && parameters?.date === '') delete parameters.date;
            return { ...form, parameters };
          };
          const saveDraft = async save => { try {
            const form = formPayload(); if (save) await change({ ...form, op: 'save' }, 'form'); else { model.update({ busy: true, draft: null, draftError: '' }); const draft = await rpc('plans.draft', { ...form, workspaceBinding: binding }); if (draft.workspaceBinding === binding && model.getSnapshot().form === view.form) model.update({ draft }); }
          } catch (error) { model.update({ draftError: error.message }); } finally { if (!save) model.update({ busy: false }); } };
          const p = detail?.workspaceBinding === binding && detail?.plan.id === view.selected ? detail?.plan : null, selectedRow = list.data?.rows.find(row => row.id === p?.id), disabled = view.busy;
          const skillChanged = p?.task_config && p.task_authorization?.skill?.id && p.task_authorization.skill.id !== p.task_config.skillId;
          const button = (label, fn, { name, ...extra } = {}) => h('button', { key: label, type: 'button', disabled, onClick: () => void fn(), ...extra }, name && icon(name), label);
          const summary = helpers.appFilter === undefined ? extra.plans : null, summaryMetrics = summary ? [
            ['calendarClock', 'blue', L('下一次运行', 'Next run'), summary.next ? date(summary.next.at, summary.next.timeZone || tz) : L('暂无已核验触发时间', 'No verified occurrence'), summary.next ? summary.next.title + ' · ' + (summary.next.timeZone || tz) : L('当前没有可核验触发', 'No verified schedule')],
            ['play', 'green', L('启用', 'Enabled'), summary.enabled ?? 0, L('当前启用的计划', 'Enabled plans')],
            ['pause', 'neutral', L('暂停 / 未启用', 'Paused / inactive'), summary.paused ?? 0, L('不进入未来触发', 'No future occurrences')],
            ['alert', 'amber', L('需处理', 'Needs attention'), summary.blocked ?? 0, L('依赖、权限、预算或其他阻断', 'Dependency, permission, budget or other blockers')],
          ] : [];
          return h('section', { className: 'pa24-manager' },
            sectionHead('calendarClock', L('定时任务', 'Scheduled tasks'), L('时间 + Skill。保存、启用、单次执行和投递分别留档。', 'Time + skill. Configuration, activation, execution and delivery have separate records.'), button(L('新建计划', 'New plan'), () => fresh(null), { name: 'plus', className: 'pa24-primary' }), 'green'),
            summary && h('div', { className: 'pa24-plan-metrics' }, summaryMetrics.map(([name, tone, label, value, hint]) => h('div', { key: label, className: 'pa24-plan-metric' }, tile(name, tone), h('div', null, h('div', { className: 'pa24-plan-cell-label' }, label), h('strong', null, value), h('small', null, hint))))),
            summary?.timingError && h('p', { role: 'alert', className: 'pa24-error' }, technicalText(summary.timingError)),
            extra._errors?.plans && h('p', { role: 'alert', className: 'pa24-error' }, extra._errors.plans),
            h('div', { className: 'pa24-row' }, ['morning', 'evening', 'weekly'].map(preset => button(({ morning: L('晨报预设', 'Morning preset'), evening: L('复盘预设', 'Evening preset'), weekly: L('周回顾预设', 'Weekly preset') })[preset], () => fresh(preset), { name: preset === 'morning' ? 'sunrise' : preset === 'evening' ? 'sunset' : 'calendarRange' })), button(L('刷新', 'Refresh'), async () => { model.update({ tick: (view.tick || 0) + 1 }); await refresh().catch(() => {}); }, { name: 'refresh' })),
            catalogError && h('p', { role: 'alert', className: 'pa24-error' }, catalogError),
            catalog && catalog.discovery !== 'complete' && h('p', { role: 'alert' }, technicalText(catalog.discoveryError) || L('Skill 目录读取不完整，请核验接入后刷新。', 'Skill discovery is incomplete; check access and refresh.')),
            view.error && h('p', { role: 'alert', className: 'pa24-error' }, view.error), view.note && h('p', { role: 'status' }, view.note),
            view.form && h(TaskPlanForm, { form: view.form, setForm: form => update({ form, draft: null }), catalog: catalog?.workspaceBinding === binding ? catalog : null, binding, config, refreshTick: view.tick, busy: disabled, onPreview: () => saveDraft(false), onSave: () => saveDraft(true), onDiscard: () => update({ form: null, draft: null }), draft: view.draft, formError: view.draftError }),
            h('div', { className: 'pa24-row' }, h('label', { className: 'pa24-field' }, L('搜索计划', 'Search plans'), h('input', { value: query, onChange: event => update({ query: event.target.value, offset: 0 }) })),
              h('label', { className: 'pa24-field' }, L('计划状态', 'Plan status'), h('select', { value: filter, onChange: event => update({ filter: event.target.value, offset: 0 }) }, [['', L('全部未回收', 'All unrecycled')], ['enabled', L('启用', 'Enabled')], ['paused', L('暂停', 'Paused')], ['blocked', L('需处理', 'Needs attention')], ['recycled', L('回收站', 'Recycle bin')]].map(([value, label]) => h('option', { key: value, value }, label)))),
              helpers.appFilter === undefined && h('label', { className: 'pa24-field' }, L('按 Skill 筛选', 'Filter by skill'), h('select', { value: skillFilter, onChange: event => update({ skillFilter: event.target.value, offset: 0 }) }, h('option', { value: '' }, L('全部 Skill', 'All skills')), (catalog?.entries || []).map(entry => h('option', { key: entry.id, value: entry.id }, entry.name + ' · ' + entry.source))))),
            list.error && h('p', { role: 'alert', className: 'pa24-error' }, L('未能刷新计划，请重试。', 'Could not refresh plans. Please retry. ') + list.error,
              button(L('重试读取计划', 'Retry reading plans'), () => model.update({ tick: (view.tick || 0) + 1 }))),
            list.loading && h('p', { role: 'status' }, L('正在读取计划…', 'Reading plans…')),
            list.data && h('div', { className: 'pa24-card pa24-plan-list' }, h('p', { className: 'pa24-meta' }, L('匹配计划 ', 'Matching plans: ') + list.data.total),
              list.data.rows.length > 0 && h('div', { className: 'pa24-plan-row pa24-plan-header' }, h('span', null, L('计划 / Skill', 'Plan / skill')), h('span', null, L('时间规则', 'Timing')), h('span', null, L('下次运行', 'Next run')), h('span', null, L('状态', 'Status')), h('span', null, L('最近执行', 'Last execution'))),
              !list.data.rows.length && h('p', null, query || skillFilter || (filter && filter !== 'recycled') ? L('没有匹配的计划', 'No matching plans') : filter === 'recycled' ? L('回收站为空', 'The recycle bin is empty') : L('尚无计划，可新建或选择预设。', 'No plans. Create one or choose a preset.')),
              list.data.rows.map(row => h('article', { key: row.id, className: 'pa24-plan-row' },
                h('div', { className: 'pa24-plan-main' }, button(row.title, () => update({ selected: row.id, form: null, draft: null }), { 'aria-pressed': row.id === view.selected,'data-testid':'task-plan-'+row.id }), h('p', { className: 'pa24-meta' }, row.skill),
                  row.task_config && h('p',{className:'pa24-meta'},planTimeZone(row,tz),' · ',
                    ({none:L('只保存在工作区','Workspace only'),wecom:L('企微本人','Me on WeCom'),weixin:L('微信本人','Me on WeChat'),feishu:L('飞书本人','Me on Feishu')})[row.task_config.delivery?.channel] || L('去向待核对','Check destination'))),
                h('div', { className: 'pa24-plan-cell' }, h('span', { className: 'pa24-plan-cell-label' }, L('时间规则', 'Timing')), planTimingLabel(row)),
                h('div', { className: 'pa24-plan-cell' }, h('span', { className: 'pa24-plan-cell-label' }, L('下次运行', 'Next run')), row.nextTimes?.[0] ? date(row.nextTimes[0], planTimeZone(row, tz)) : L('暂无已核验触发时间', 'No verified occurrence')),
                h('div', { className: 'pa24-plan-cell' }, h('span', { className: 'pa24-plan-cell-label' }, L('状态', 'Status')), planStateLabel(row),
                  row.timingError && h('p', { role: 'alert', className: 'pa24-error' }, technicalText(row.timingError)),
                  !row.task_config && h('p', { className: 'pa24-meta' }, L('旧计划：可继续使用，迁移自选', 'Legacy plan: usable as is; migration is optional'))),
                h('div', { className: 'pa24-plan-cell' }, h('span', { className: 'pa24-plan-cell-label' }, L('最近执行', 'Last execution')), row.recentRun
                  ? h(React.Fragment, null, runStatusLabel(row.recentRun.status),
                    h('p', { className: 'pa24-meta' }, L('投递：', 'Delivery: ') + deliveryLabel(row.recentRun.delivery_status)),
                    h('p', { className: 'pa24-meta' }, row.recentRun.created_at ? date(row.recentRun.created_at, tz) : L('时间未记录', 'Time not recorded')))
                  : h('span', { className: 'pa24-meta' }, L('暂无执行', 'No executions'))))),
              (list.data.total > 20 || offset > 0) && h('div', { className: 'pa24-row' }, button(L('上一页', 'Previous'), () => update({ offset: Math.max(0, offset - 20) }), { disabled: disabled || !offset }), button(L('下一页', 'Next'), () => update({ offset: offset + 20 }), { disabled: disabled || offset + 20 >= list.data.total }))),
            view.selected && !detail && !list.error && h('p', { role: 'status' }, L('正在读取所选计划…', 'Reading selected plan…')),
            p && h('section', { className: 'pa24-card' }, h('h3', null, p.title), h('p', null, planStateLabel({ ...p, blocks: detail.blocks, skillBlock: selectedRow?.skillBlock })),
              h('p', { className: 'pa24-meta' }, L('主人选择：', 'Owner choice: ') + ((!p.task_config ? p.status === 'active' : p.owner_enabled) ? L('启用', 'Enabled') : L('暂停', 'Paused'))),
              p.task_config && h('p', null, L('固定时区：', 'Pinned time zone: ') + p.task_config.timeZone + ' · ' + L('累计时限 ', 'Execution limit ') + p.task_config.executionLimitMs / 60000 + L(' 分钟', ' min')),
              (detail.blocks || []).map(block => h('div', { key: block.key, className: 'pa24-note' }, h('p', null, block.reason), button(L('核验并解除此阻断', 'Verify and clear this blocker'), () => preview('plans.preview', 'repair', { key: block.key })))),
              selectedRow?.skillBlock && h('p', { role: 'alert' }, selectedRow.skillBlock.reason),
              p.lifecycle?.error && h('p', { role: 'alert' }, p.lifecycle.error),
              h('div', { className: 'pa24-row' },
                (p.task_config || ['morning', 'evening', 'weekly', 'once'].includes(p.kind)) && !p.recycled_at && !p.delete_when_idle && button(L('暂停未来运行', 'Pause future runs'), () => change({ op:'pause', id:p.id, expectedRevision:p.revision }),{'data-testid':'task-pause-'+p.id}),
                (p.task_config || ['morning', 'evening', 'weekly', 'once'].includes(p.kind)) && !p.recycled_at && !p.delete_when_idle && button(skillChanged ? L('核验新 Skill 并启用', 'Verify new skill and enable') : L('核验并启用', 'Verify and enable'), () => preview('plans.preview', 'enable', skillChanged ? { rebind: true } : {}),{'data-testid':'task-resume-'+p.id}),
                p.task_config && !p.recycled_at && !p.delete_when_idle && button(L('立即运行 · 先预览', 'Run now · preview'), () => preview('plans.run-preview', 'run')),
                p.task_config && !p.recycled_at && button(L('编辑配置', 'Edit configuration'), () => edit({ ...detail.form, id: p.id, expectedRevision: p.revision }), { disabled: disabled || p.status === 'active' || !!p.schedule_id || !!p.lifecycle }),
                p.task_config?.skillId === 'builtin:digest-morning' && !p.recycled_at && !p.delete_when_idle && button(L('改用智能工作晨报', 'Use intelligent morning brief'), () => edit({ ...detail.form, id: p.id, expectedRevision: p.revision, skillId: 'builtin:daily-planning', parameters: {} }), { disabled: disabled || p.status === 'active' || !!p.schedule_id || !!p.lifecycle }),
                p.task_config && button(L('复制为新计划', 'Copy plan'), () => edit({ ...detail.form, title: p.title + L(' 副本', ' copy') })),
                p.recycled_at && button(L('还原为暂停', 'Restore paused'), () => change({ op: 'restore', id: p.id, expectedRevision: p.revision })),
                button(L('查看全部运行', 'View all runs'), () => helpers.openRuns({ kind: p.task_config ? 'runs' : 'legacy', planId: p.id, range: 'all' })),
                detail.legacyHistory?.length > 0 && button(L('查看旧简报历史', 'View legacy digest history'), () => helpers.openRuns({ kind: 'legacy', planId: p.id, range: 'all' }), { name: 'history' })),
              p.task_config && detail.triggers?.offset != null && h(PlanOccurrences, { key: p.id, plan: p, page: detail.triggers, offset: triggerOffset,
                move: offset => model.update({ triggerPage: { id: p.id, offset } }), openRuns: helpers.openRuns }),
              detail.settings && (p.task_config || ['morning', 'evening', 'weekly', 'once'].includes(p.kind)) && !p.recycled_at && !p.delete_when_idle && h(PlanSettingsEditor, { plan: p, settings: detail.settings, draft: view.settings, disabled: disabled || !!p.lifecycle, onChange: settings => update({ settings }), onPreview: extra => preview('plans.settings-preview', 'settings', extra) }),
              p.status === 'active' && p.task_config && h('p', { className: 'pa24-meta' }, L('更换 Skill 或其他完整配置前先暂停；时间与语音可直接预览调整，当前运行继续使用原快照。', 'Pause before changing the skill or full configuration. Timing and voice can be previewed directly; in-flight runs keep their snapshot.')),
              !p.task_config && h('div', { className: 'pa24-note' }, h('p', null, L('旧计划可继续使用，无需迁移。只有主动选择下方迁移时，才核验并建立固定授权。', 'Legacy plans remain usable without migration. Only an explicit migration below verifies and pins authorization.')),
                p.skill === 'digest-morning' && h('p', null, L('切换智能晨报：先按原 Skill 完成迁移，再暂停并选择「改用智能工作晨报」。沿用同一计划，保留原时间和历史。', 'To switch to the intelligent brief, adopt this plan with its original skill, then pause it and choose Use intelligent morning brief. The same plan retains its timing and history.')),
                h('label', { className: 'pa24-field' }, L('原 Skill 来源', 'Original skill source'), h('select', { value: view.migrationSkill || '', onChange: event => update({ migrationSkill: event.target.value }) }, h('option', { value: '' }, L('请选择原来源', 'Select original source')), (catalog?.entries || []).filter(entry => (entry.internalName || entry.name) === p.skill).map(entry => h('option', { key: entry.id, value: entry.id }, entry.name + ' · ' + entry.source)))),
                button(L('预览旧计划迁移', 'Preview legacy migration'), () => preview('plans.migration-preview', 'migrate', { skillId: view.migrationSkill || undefined }))),
              p.task_config && !p.recycled_at && h('details', null, h('summary', null, L('重配目标与删除', 'Rebind or delete')),
                button(L('重新绑定目标 · 先预览', 'Rebind targets · preview'), () => preview('plans.preview', 'rebind', { rebind: true })),
                h('p', null, L('删除保留历史。若有当前运行，可等待结束或请求停止后回收。', 'Deletion keeps history. Wait for active runs or request their stop.')),
                button(L('等待当前运行结束后删除', 'Delete after current runs end'), () => change({ op: 'delete', id: p.id, expectedRevision: p.revision, running: 'wait' })),
                button(L('停止当前运行并删除', 'Stop current runs and delete'), () => change({ op: 'delete', id: p.id, expectedRevision: p.revision, running: 'stop' }))),
              h('details', null, h('summary', null, L('配置、原关联与迁移凭据', 'Configuration and migration evidence')), h('pre', { className: 'pa24-json' }, JSON.stringify({ schedule: p.schedule_spec, configuration: p.task_config, authorization: p.task_authorization, migration: detail.migration }, null, 2))),
              view.preview?.planId === p.id && h('section', { className: 'pa24-note' }, h(PlanAuthorization, { value: view.preview, config }),
                h('label', { className: 'pa24-field' }, h('input', { type: 'checkbox', checked: !!view.approved, onChange: event => model.update({ approved: event.target.checked }) }), L('确认本计划的工具、资源、目标和此项操作', 'Confirm tools, resources, targets and this action')),
                button(L('确认执行此操作', 'Confirm action'), () => change({ op: view.preview.op, id: p.id, expectedRevision: view.preview.revision, fingerprint: view.preview.fingerprint, confirm: true, ...view.preview.extra }), { disabled: disabled || !view.approved }))),
            h('details', null, h('summary', null, icon('history'), L('兼容与历史', 'Compatibility and history')), h(DigestDetail, helpers)));
        }

        function PlanDeliveryControls({ detail, binding, onChanged, tz }) {
          const [selected, setSelected] = React.useState(null), [outcome, setOutcome] = React.useState('not_sent'), [evidence, setEvidence] = React.useState(''), [messageId, setMessageId] = React.useState('');
          const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [note, setNote] = React.useState('');
          const request = React.useRef(null), alive = React.useRef(true);
          React.useEffect(() => () => { alive.current = false; }, []);
          const mutate = async (delivery, op) => {
            if (busy) return;
            const payload = { type: 'plan.delivery', workspaceBinding: binding, runId: detail.run.id, outboxId: Number(delivery.outbox_id), fingerprint: delivery.fingerprint, op, confirm: true,
              ...(op === 'review' ? { outcome, evidence, ...(outcome === 'sent' ? { messageId } : {}) } : {}) };
            const key = JSON.stringify(payload); if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
            setBusy(true); setError(''); setNote('');
            try { await rpc('action', { ...payload, requestId: request.current.id }); if (alive.current) { setSelected(null); setNote(op === 'fallback' ? L('已改为由飞书投递；是否送达看投递状态，业务不会重跑。', 'Now delivering via Feishu; the delivery status tells whether it arrived. Business execution is not rerun.') : op === 'retry' ? L('已接纳原投递的补投请求；业务不会重跑。', 'Original delivery retry accepted; business execution is not rerun.') : L('核对已保存；未送达的结果须另行明确补投。', 'Verification saved; confirmed unsent results need a separate retry.')); request.current = null; onChanged(); } }
            catch (failure) { if (alive.current) setError(failure.message); } finally { if (alive.current) setBusy(false); }
          };
          return h('section', { className: 'pa24-note' }, h('h4', null, L('结果投递与补投', 'Delivery and retry')), error && h('p', { role: 'alert', className: 'pa24-error' }, error), note && h('p', { role: 'status' }, note),
            detail.deliveries.map(notice => h('article', { key: notice.id, className: 'pa24-job' }, notice.kind !== 'work_result' && h('p', null, viaStandIn(notice.deliveryStatus, notice.fallback)), notice.reason && h('p', null, notice.reason),
              notice.deliveries.map(delivery => {
                // The latest records say why a row was redirected, or why nothing stood in for it. A row the owner can
                // still act on is one that definitely did not go out.
                const changes = [...(delivery.changes ?? [])].reverse(), redirected = delivery.outbox.status === 'redirected',
                  unsent = ['failed', 'limited', 'pending'].includes(delivery.outbox.status) && !delivery.outbox.message_id && !delivery.outbox.acceptance,
                  fallback = changes.find(change => change.record?.op === 'fallback'),
                  // Why nothing stood in: the reconciliation found no Feishu owner. That is current only while the row is
                  // still unsent and the record is its latest; once the row went out, or the owner handled it, it is history.
                  blocked = unsent && changes[0]?.record?.op === 'fallback_blocked';
                return h('div', { key: delivery.outbox_id, className: 'pa24-note' },
                  h('p', null, (delivery.component === 'audio' ? L('语音', 'Audio') : delivery.outbox.segment_group ? L('文本段 ', 'Text segment ') + (delivery.outbox.segment_index + 1) : L('完整文本', 'Full text')) + ' · ' + (delivery.outbox.acceptance?.basis === 'owner_visible' ? L('本人确认收到', 'Owner confirmed receipt') : deliveryLabel(delivery.outbox.status, delivery.outbox.channel))),
                  h('p', { className: 'pa24-meta' }, delivery.outbox.channel + ' · ' + L('固定接收者 ', 'Pinned recipient ') + delivery.outbox.target),
                  delivery.fallback_for_outbox_id != null && h('p', { className: 'pa24-meta' }, L('回退到飞书：原微信投递未能送达。', 'Feishu stand-in: the WeChat delivery did not arrive.')),
                  redirected && h('p', { className: 'pa24-meta' }, L('已回退到飞书，不再经微信发送。', 'Redirected to Feishu; not sent over WeChat again.')
                    + String(fallback?.record.reason ? ' ' + fallback.record.reason : '')),
                  // The owner's choice stays available on such a row: once a Feishu owner is configured it goes through,
                  // and until then the server refuses it with the reason.
                  blocked && h('p', { className: 'pa24-meta' }, L('未自动回退：', 'Not redirected automatically: ') + String(changes[0].record.reason)),
                  delivery.outbox.last_error && h('p', { role: 'alert' }, technicalText(delivery.outbox.last_error)),
                  delivery.expires_at && h('p', { className: 'pa24-meta' }, L('投递有效至：', 'Delivery expires: ') + date(delivery.expires_at, tz)),
                  delivery.outbox.message_id && h('p', { className: 'pa24-meta' }, (delivery.outbox.channel === 'local' ? L('本地投递标识：', 'Local delivery ID: ') : L('原平台回执：', 'Platform receipt: ')) + delivery.outbox.message_id),
                  unsent && ['failed', 'limited'].includes(delivery.outbox.status) && (notice.kind === 'work_result' && notice.businessConfirmed !== true
                    ? h('p', { className: 'pa24-meta' }, L('缺少原业务成功证据，不能补投此结果。', 'Retry is unavailable because the original business outcome is unconfirmed.'))
                    : h('button', { type: 'button', disabled: busy, onClick: () => mutate(delivery, 'retry') }, L('明确补投此结果', 'Retry this delivery'))),
                  delivery.outbox.channel === 'weixin' && delivery.fallback_for_outbox_id == null && unsent
                    && !notice.deliveries.some(other => Number(other.fallback_for_outbox_id) === Number(delivery.outbox_id))
                    && h('button', { type: 'button', disabled: busy, onClick: () => mutate(delivery, 'fallback') }, L('改由飞书送达', 'Send via Feishu instead')),
                  delivery.outbox.status === 'unknown' && !delivery.outbox.message_id && !delivery.outbox.acceptance && h('button', { type: 'button', disabled: busy, onClick: () => { setSelected(delivery.outbox_id); setEvidence(''); setMessageId(''); setOutcome('not_sent'); } }, L('核对原平台是否收到', 'Verify platform receipt')),
                  selected === delivery.outbox_id && h('fieldset', { disabled: busy }, h('legend', null, L('原投递核对', 'Verify original delivery')),
                    h('label', { className: 'pa24-field' }, L('核对结果', 'Verified outcome'), h('select', { value: outcome, onChange: event => setOutcome(event.target.value) }, h('option', { value: 'not_sent' }, L('确认未收到', 'Confirmed unsent')), h('option', { value: 'sent' }, L('确认已收到', 'Confirmed received')))),
                    h('label', { className: 'pa24-field' }, L('核对依据', 'Evidence'), h('textarea', { value: evidence, rows: 3, maxLength: 4000, onChange: event => setEvidence(event.target.value) })),
                    outcome === 'sent' && h('label', { className: 'pa24-field' }, delivery.outbox.channel === 'weixin' ? L('原平台消息标识（选填）', 'Original message ID (optional)') : L('原平台消息标识', 'Original message ID'), h('input', { value: messageId, maxLength: 500, onChange: event => setMessageId(event.target.value) })),
                    h('button', { type: 'button', disabled: !evidence.trim() || (outcome === 'sent' && delivery.outbox.channel !== 'weixin' && !messageId.trim()), onClick: () => mutate(delivery, 'review') }, L('确认并保存投递核对', 'Save delivery verification'))))}))));
        }
        function WorkReceiptChecks({ detail, binding, changed, stale, tz }) {
          const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [checks, setChecks] = React.useState(null);
          const { work, unsettled = [] } = detail;
          const alive = React.useRef(true);
          React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
          const recheck = async () => {
            if (busy || stale) return;
            setBusy(true); setError(''); setChecks(null);
            try {
              const result = await rpc('action', { type: 'work.recheck', workId: work.id, workspaceBinding: binding, expectedRevision: work.revision });
              if (!alive.current) return;
              if (result.workspaceBinding !== binding || !Array.isArray(result.checks)) throw new Error(L('核对结果已失效，请刷新交办。', 'Refresh the work item to check the current results.'));
              setChecks(result.checks); changed();
            } catch (failure) { if (alive.current) setError(failure.message); }
            finally { if (alive.current) setBusy(false); }
          };
          if (!unsettled.length && !checks && !busy && !error) return null;
          const repaired = checks?.filter(check => check.outcome === 'settled').length;
          return h('section', { className: 'pa24-form-section' },
            h('h3', { className: 'pa24-form-section-title' }, icon('history'), L('平台操作核对', 'Platform receipts')),
            !!unsettled.length && h('p', null, L('读取原平台记录，查实后补记本地回执。不会重新执行或发送通知。', 'Read the original platform records and save verified receipts locally. No action is repeated and no notification is sent.')),
            unsettled.map(row => {
              const latest = checks?.find(check => check.operationId === row.operationId);
              const reason = latest?.reason || row.checked?.reason;
              return h('article', { key: row.operationId, className: 'pa24-note' },
                h('div', { className: 'pa24-row' }, badgeOf(row.status), h('strong', null, row.target === UNRECORDED_TARGET[0] ? L(...UNRECORDED_TARGET) : row.target), row.action),
                h('p', { className: 'pa24-meta' }, L('操作编号 ', 'Operation ID ') + row.operationId),
                row.checked?.at && h('p', { className: 'pa24-meta' }, L('上次核对 ', 'Last checked ') + date(row.checked.at, tz)),
                reason && h('p', null, technicalText(reason)),
                reason && technicalText(reason) !== reason && h('details', null, h('summary', null, L('核对原文', 'Original diagnostic')), h('p', null, reason)));
            }),
            error && h('p', { role: 'alert', className: 'pa24-error' }, error),
            checks && h('p', { role: 'status' }, checks.length
              ? L(`已补记 ${repaired} 项，仍需核对 ${checks.length - repaired} 项。交办状态未变。`, `Saved ${repaired} receipts. ${checks.length - repaired} still need verification. Work status is unchanged.`)
              : L('没有待核对的平台操作。', 'No platform receipts need verification.')),
            !!unsettled.length && h('button', { type: 'button', disabled: busy || stale, onClick: recheck },
              icon('refresh', busy ? { className: 'pa24-spin' } : {}), busy ? L('正在核对…', 'Checking…') : L('现在核对', 'Check now')));
        }

        function WorkControls({ work, changes, binding, changed }) {
          const [op, setOp] = React.useState('supplement'), [instruction, setInstruction] = React.useState(''), [title, setTitle] = React.useState('');
          const [approved, setApproved] = React.useState(false), [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [note, setNote] = React.useState('');
          const request = React.useRef(null), alive = React.useRef(true);
          React.useEffect(() => () => { alive.current = false; }, []);
          React.useEffect(() => { setApproved(false); }, [work.revision]);
          const submit = async () => {
            if (busy) return; setBusy(true); setError(''); setNote('');
            const body = { type: 'work.change', workspaceBinding: binding, workId: work.id, expectedRevision: work.revision, op, instruction, title, confirm: approved };
            const key = JSON.stringify(body); if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
            try {
              const result = await rpc('action', { ...body, requestId: request.current.id });
              if (!alive.current || result.workspaceBinding !== binding) return;
              request.current = null; setApproved(false); setInstruction('');
              setNote(result.workId ? L('新目标已建立：', 'New goal created: ') + result.workId : L('操作已保存。补充是否采用及停止实际结果请查看关联运行。', 'Saved. Check the linked run for input adoption and actual stop confirmation.'));
              changed();
            } catch (error) { if (alive.current) setError(error.message); } finally { if (alive.current) setBusy(false); }
          };
          const active = ['running', 'waiting_input'].includes(work.status), ended = ['completed', 'failed', 'stopped'].includes(work.status);
          const choices = [...(work.execution_mode !== 'skill' && !work.id.startsWith('pa24-material-') ? [...(active ? [['supplement', L('补充原交办', 'Supplement original work')]] : []), ...(ended || work.status === 'waiting_input' ? [['continue', L('明确接续', 'Explicit continuation')]] : []), ...(!ended ? [['stop', L('停止当前交办', 'Stop current work')]] : [])] : []),
            ...(work.acceptance_required && work.status === 'completed' && ['pending','returned'].includes(work.acceptance_status) ? [['accept', L('接受交付物', 'Accept deliverable')], ['return', L('退回并说明未完成项', 'Return with remaining work')]] : []), ['new-goal', L('建立关联新目标', 'Create a linked new goal')]];
          React.useEffect(() => { if (!choices.some(([value]) => value === op)) { setOp(choices[0][0]); setApproved(false); } }, [work.status, work.acceptance_status, op]);
          return h('div', { className: 'pa24-note' },
            work.completion_criteria && h('p', null, L('完成标准：', 'Completion criteria: ') + work.completion_criteria),
            work.acceptance_required && h('p', null, L('主人验收：', 'Owner acceptance: ') + ({ none: L('尚未交付', 'Not delivered'), pending: L('等待验收', 'Awaiting acceptance'), accepted: L('已接受', 'Accepted'), returned: L('已退回', 'Returned') }[work.acceptance_status] || work.acceptance_status)),
            work.parent_work_item_id && h('p', { className: 'pa24-meta' }, L('关联原交办：', 'Related work: ') + work.parent_work_item_id),
            h('label', { className: 'pa24-field' }, L('交办操作', 'Work action'), h('select', { value: op, disabled: busy, onChange: event => { setOp(event.target.value); setApproved(false); } }, choices.map(([value, label]) => h('option', { key: value, value }, label)))),
            op === 'new-goal' && h('label', { className: 'pa24-field' }, L('新目标名称', 'New goal title'), h('input', { value: title, onChange: event => { setTitle(event.target.value); setApproved(false); } })),
            op !== 'stop' && h('label', { className: 'pa24-field' }, op === 'new-goal' ? L('新目标及你选定的上下文', 'New goal and selected context') : L('补充、剩余工作或验收依据', 'Supplement, remaining work or acceptance evidence'), h('textarea', { rows: 4, value: instruction, onChange: event => { setInstruction(event.target.value); setApproved(false); } })),
            h('p', { className: 'pa24-meta' }, op === 'stop' ? L('停止不会撤销已完成动作或关联待办；实际停止结果单独留档。', 'Stopping keeps completed actions and linked tasks. Actual stop confirmation is recorded separately.')
              : op === 'new-goal' ? L('仅携带你在上方填写的上下文，原交办保持原样。', 'Only the context entered above is included; the original work is preserved.')
              : op === 'continue' ? L('未结束运行沿原记录恢复；已结束则新建运行。请明确未完成部分，已成功步骤不重做。', 'Resume unfinished runs; finished runs get a new execution. Specify remaining work; completed steps are retained.')
              : L('收到补充与执行采用分别记录；接受或退回只记录验收，不自动执行新的工作。', 'Receipt and adoption are recorded separately. Acceptance and return do not start new work.')),
            h('label', { className: 'pa24-field' }, h('input', { type: 'checkbox', checked: approved, onChange: event => setApproved(event.target.checked) }), L('确认针对这项交办执行所选操作', 'Confirm this action on the selected work')),
            h('button', { type: 'button', disabled: busy || !approved || (op !== 'stop' && !instruction.trim()) || (op === 'new-goal' && !title.trim()), onClick: submit }, L('提交交办操作', 'Submit work action')),
            error && h('p', { role: 'alert', className: 'pa24-error' }, error), note && h('p', { role: 'status' }, note),
            h('details', null, h('summary', null, L('操作与验收历史', 'Control and acceptance history')), (changes || []).map(row => h('div', { key: row.request_id }, h('p', null, date(row.created_at) + ' · ' + row.record.op + ' · ' + row.record.phase), h('p', null, row.record.input?.instruction || row.record.error || '')))));
        }
        function WorkerRunReview({ detail, binding, changed }) {
          const [summary, setSummary] = React.useState(''), [completed, setCompleted] = React.useState(''), [remaining, setRemaining] = React.useState('');
          const [calls, setCalls] = React.useState({}), [confirmed, setConfirmed] = React.useState(false), [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const request = React.useRef(null), alive = React.useRef(true);
          React.useEffect(() => () => { alive.current = false; }, []);
          React.useEffect(() => { setConfirmed(false); }, [detail.fingerprint, detail.work.revision]);
          const unknown = detail.calls.filter(row => ['running','unknown'].includes(row.status));
          const unresolved = detail.operations.filter(row => ['running','unknown'].includes(row.status));
          const save = async () => {
            const input = { type: 'work.change', op: 'review', workId: detail.run.work_item_id, expectedRevision: detail.work.revision, runId: detail.run.id,
              fingerprint: detail.fingerprint, summary, completed, remaining, calls: unknown.map(row => ({ id: row.id, outcome: calls[row.id]?.outcome || 'partial', evidence: calls[row.id]?.evidence || '' })), confirm: confirmed, workspaceBinding: binding };
            const key = JSON.stringify(input); if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
            setBusy(true); setError('');
            try { const result = await rpc('action', { ...input, requestId: request.current.id }); if (alive.current && result.workspaceBinding === binding) { setConfirmed(false); changed(); } }
            catch (error) { if (alive.current) setError(error.message); } finally { if (alive.current) setBusy(false); }
          };
          return h('section', { className: 'pa24-note' }, h('h4', null, L('原运行核对', 'Review original run')),
            h('p', null, L('先核对原对象或文件。核对依据单独留档，原未知回执保留；接续须另行明确确认。', 'Check the original objects or files. Findings are stored separately from uncertain receipts; continuation needs a separate explicit action.')),
            !!unresolved.length && h('p', { role: 'alert' }, L('关联平台操作仍待核对：', 'Platform operations still need verification: ') + unresolved.map(row => row.id).join('、')),
            [[['核对摘要', 'Review summary'], summary, setSummary], [['已完成步骤', 'Completed steps'], completed, setCompleted], [['剩余步骤', 'Remaining steps'], remaining, setRemaining]].map(([labels, value, set]) => h('label', { key: labels[0], className: 'pa24-field' }, L(...labels), h('textarea', { value, rows: 2, maxLength: 4000, onChange: event => { set(event.target.value); setConfirmed(false); } }))),
            unknown.map(row => h('fieldset', { key: row.id }, h('legend', null, row.tool + ' · ' + row.id),
              h('select', { 'aria-label': L('动作核对结果', 'Verified action outcome'), value: calls[row.id]?.outcome || 'partial', onChange: event => { setCalls({ ...calls, [row.id]: { ...calls[row.id], outcome: event.target.value } }); setConfirmed(false); } },
                h('option', { value: 'partial' }, L('部分完成', 'Partially completed')), h('option', { value: 'completed' }, L('已完成', 'Completed')), h('option', { value: 'not_performed' }, L('明确未执行', 'Confirmed not performed'))),
              h('textarea', { 'aria-label': L('动作核对依据', 'Action verification evidence'), rows: 2, maxLength: 4000, value: calls[row.id]?.evidence || '', onChange: event => { setCalls({ ...calls, [row.id]: { ...calls[row.id], evidence: event.target.value } }); setConfirmed(false); } }))),
            h('label', { className: 'pa24-field' }, h('input', { type: 'checkbox', checked: confirmed, onChange: event => setConfirmed(event.target.checked) }), L('已核对实际效果及剩余步骤', 'I verified actual effects and remaining steps')),
            h('button', { type: 'button', disabled: busy || !confirmed || !!unresolved.length || !summary.trim() || !completed.trim() || !remaining.trim() || unknown.some(row => !calls[row.id]?.evidence?.trim()), onClick: save }, L('保存交办运行核对', 'Save work run findings')),
            error && h('p', { role: 'alert', className: 'pa24-error' }, error));
        }
        function WorkerRunDetail({ id, binding, openWork, section = 'all', tz }) {
          const [detail, setDetail] = React.useState(null), [error, setError] = React.useState(''), [diagnostic, setDiagnostic] = React.useState(null), [refresh, setRefresh] = React.useState(0);
          const alive = React.useRef(true);
          React.useEffect(() => { const abort = new AbortController(); let pending = false; alive.current = true;
            const load = async () => { if (pending) return; pending = true; try { const result = await rpc('worker.run', { runId: id, workspaceBinding: binding }, abort.signal); if (!abort.signal.aborted && result.workspaceBinding === binding) { setDetail(result); setError(''); } } catch (error) { if (!abort.signal.aborted) setError(error.message); } finally { pending = false; } };
            void load(); const timer = setInterval(load, 5000); return () => { alive.current = false; abort.abort(); clearInterval(timer); };
          }, [id, binding, refresh]);
          const preview = async () => { try { const result = await rpc('runs.diagnostics', { runId: id, workspaceBinding: binding }); if (alive.current && result.workspaceBinding === binding) setDiagnostic(result); } catch (error) { if (alive.current) setError(error.message); } };
          const run = detail?.run, directMaterial = run?.snapshot?.executor === 'material-action';
          const materialResult = materialReceipt(run?.result), overview = section === 'all' || section === 'overview', delivery = section === 'all' || section === 'delivery', diagnostics = section === 'all' || section === 'diagnostics';
          return h('section', { className: 'pa24-card' }, h('h3', null, L('交办执行与投递', 'Work execution and delivery')),
            h('button', { type: 'button', onClick: () => setRefresh(value => value + 1) }, L('刷新运行状态', 'Refresh run status')),
            error && h('p', { role: 'alert', className: 'pa24-error' }, error), !detail && h('p', { role: 'status' }, L('正在读取运行…', 'Reading run…')),
            run && h('div', null,
              overview && h(React.Fragment, null, run.snapshot?.executor === 'material-action' && h('p', { className: 'pa24-note' }, L('资料直接操作，未启动模型；结果返回原发起入口。重试请回原资料核对回执后明确操作。', 'Direct material action; no model started. Results return to the original entry. Check receipts in the material before retrying.')), h('p', null, runStatusLabel(run.status)), h('p', null, directMaterial ? run.snapshot.title : run.instruction), run.progress && h('p', null, run.progress), run.result && (directMaterial ? h(MaterialFeedback, { value: materialResult }) : h('pre', { className: 'pa24-json' }, run.result)), directMaterial && materialInput(run.instruction),
                run.progress_detail && h('div', null, h('p', null, L('已完成：', 'Completed: ') + run.progress_detail.completed), h('p', null, L('下一步：', 'Next: ') + run.progress_detail.next)),
                detail.execution && h('p', null, L('累计执行 ', 'Execution ') + Math.round(detail.execution.executionMs / 1000) + L(' 秒；剩余 ', ' s; remaining ') + Math.round(detail.execution.remainingMs / 1000) + L(' 秒', ' s')),
                detail.execution?.blocks.map(block => h('p', { key: block.key }, block.reason)),
                detail.execution?.stop && h('p', null, detail.execution.stop.settledAt ? L('宿主已确认停止', 'Host confirmed stop') : L('已请求停止，仍等待确认', 'Stop requested; awaiting confirmation')),
                h('button', { type: 'button', onClick: () => openWork(run.work_item_id) }, L('查看原助理交办', 'Open original work')),
                h('h4', null, L('补充收到与采用', 'Input receipt and adoption')), (detail.inputs || []).map(row => h('div', { key: row.execution_id }, h('p', null, ({ prepared: L('待接纳', 'Awaiting admission'), received: L('已收到，尚未采用', 'Received, not adopted'), adopted: L('已在原回合采用', 'Adopted in original turn'), rejected: L('未接纳', 'Not admitted'), unknown: L('接纳待核对', 'Admission uncertain') })[row.status]), directMaterial ? materialInput(row.instruction) : h('p', null, row.instruction))),
                h('h4', null, L('工具动作与原回执', 'Tool actions and original receipts')), (detail.calls || []).map(call => h('details', { key: call.id }, h('summary', null, call.tool + ' · ' + t(call.status)), h('pre', { className: 'pa24-json' }, JSON.stringify({ arguments: call.args, result: call.result }, null, 2)))),
                !!detail.reviews?.length && h('details', null, h('summary', null, detail.reviewed ? L('当前证据已核对', 'Current evidence reviewed') : L('已有核对，待核验新证据', 'Previous findings; new evidence needs review')), detail.reviews.map(row => h('pre', { key: row.request_id, className: 'pa24-json' }, JSON.stringify(row.record.result, null, 2)))),
                detail.work && ['stopped','failed','timed_out','completed'].includes(run.status) && h(WorkerRunReview, { detail, binding, changed: () => setRefresh(value => value + 1) }),
                h('details', null, h('summary', null, L('当次执行快照', 'Execution snapshot')), h('pre', { className: 'pa24-json' }, JSON.stringify(run.snapshot, null, 2))),
                h('button', { type: 'button', onClick: () => saveDownload({ filename: '24pa-result-' + id + '.json', content: JSON.stringify({ run, inputs: detail.inputs, calls: detail.calls, deliveries: detail.deliveries }, null, 2) }) }, L('下载当次结果', 'Download run result'))),
              delivery && h(React.Fragment, null, h('h4', null, L('固定结果投递', 'Fixed result delivery')), !(detail.deliveries || []).length && h('p', null, L('尚无结果投递', 'No result delivery yet')), (detail.deliveries || []).map(row => h('p', { key: row.id }, row.channel + ' · ' + row.target + ' · ' + deliveryLabel(row.status, row.channel) + (row.last_error ? ' · ' + technicalText(row.last_error) : ''))),
                !!detail.deliveries?.length && h(PlanDeliveryControls, { detail: { run, deliveries: detail.deliveries.map(row => ({ id: row.id, deliveryStatus: row.status, deliveries: [{ outbox_id: row.id, outbox: row, component: row.kind, fingerprint: row.fingerprint }] })) }, binding, onChanged: () => setRefresh(value => value + 1), tz })),
              diagnostics && h(React.Fragment, null, h('p', { className: 'pa24-meta' }, L('诊断只生成脱敏预览；确认预览内容后才下载。', 'Diagnostics require a redacted preview before download.')), h('button', { type: 'button', onClick: preview }, L('预览脱敏诊断', 'Preview redacted diagnostics')),
                diagnostic && h('div', { className: 'pa24-note' }, h('p', null, technicalText(diagnostic.message)), h('pre', { className: 'pa24-json' }, diagnostic.content), h('button', { type: 'button', onClick: () => saveDownload(diagnostic) }, L('确认下载这份诊断', 'Confirm diagnostic download'))))));
        }

        function HistoryDrawer({ title, subtitle, onClose, tabs, children }) {
          const [section, setSection] = React.useState(tabs?.[0]?.[0] || 'overview');
          const dialog = React.useRef(null), closeButton = React.useRef(null), previousFocus = React.useRef(null), closeHandler = React.useRef(onClose);
          closeHandler.current = onClose;
          React.useEffect(() => {
            previousFocus.current = document.activeElement;
            closeButton.current?.focus();
            const onKey = event => {
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeHandler.current(); return; }
              if (event.key !== 'Tab' || !dialog.current) return;
              const focusable = [...dialog.current.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')]
                .filter(node => !node.closest('[hidden]') && !(node.closest('details:not([open])') && node.tagName !== 'SUMMARY'));
              if (!focusable.length) { event.preventDefault(); dialog.current.focus(); return; }
              const first = focusable[0], last = focusable.at(-1), current = document.activeElement;
              if (event.shiftKey && (current === first || !dialog.current.contains(current))) { event.preventDefault(); last.focus(); }
              else if (!event.shiftKey && (current === last || !dialog.current.contains(current))) { event.preventDefault(); first.focus(); }
            };
            document.addEventListener('keydown', onKey, true);
            return () => { document.removeEventListener('keydown', onKey, true); if (previousFocus.current?.isConnected) previousFocus.current.focus(); };
          }, []);
          const current = tabs?.find(([value]) => value === section);
          return h('div', { className: 'pa24-drawer-backdrop' }, h('section', { ref: dialog, className: 'pa24-drawer', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'pa24-history-drawer-title', tabIndex: -1 },
            h('header', { className: 'pa24-drawer-header' }, h('div', null, h('h2', { id: 'pa24-history-drawer-title' }, title), h('p', { className: 'pa24-meta' }, subtitle)),
              h('button', { ref: closeButton, type: 'button', className: 'pa24-drawer-close', 'aria-label': L('关闭详情', 'Close details'), onClick: () => closeHandler.current() }, icon('close'))),
            tabs && h('nav', { className: 'pa24-drawer-tabs', role: 'tablist', 'aria-label': L('运行详情分区', 'Run detail sections') }, tabs.map(([value, label], index) => h('button', {
              key: value, id: 'pa24-history-drawer-tab-' + value, type: 'button', role: 'tab', 'aria-selected': section === value, 'aria-controls': 'pa24-history-drawer-panel', tabIndex: section === value ? 0 : -1,
              onClick: () => setSection(value), onKeyDown: event => { const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
                if (next === null) return; event.preventDefault(); setSection(tabs[next][0]); event.currentTarget.parentElement.querySelectorAll('[role=tab]')[next].focus(); },
            }, label))),
            h('div', { className: 'pa24-drawer-body' }, h('section', { className: 'pa24-drawer-section', id: tabs ? 'pa24-history-drawer-panel' : undefined, role: tabs ? 'tabpanel' : undefined, 'aria-labelledby': tabs && current ? 'pa24-history-drawer-tab-' + current[0] : undefined, tabIndex: tabs ? 0 : undefined },
              current && h('h3', null, current[1]), children(section)))));
        }

        function RunHistoryDetail(helpers) {
          const { state, extra, planStates, refresh, openCard, tz } = helpers, binding = state.workspaceBinding;
          const model = planRowState(planStates, 'run-history:' + binding, {}), view = React.useSyncExternalStore(model.subscribe, model.getSnapshot);
          const stored = view.filters || { kind: 'runs', range: '7', includeUnresolved: true }, offset = view.offset || 0;
          const filters = helpers.appFilter === undefined ? stored : helpers.appFilter && stored.kind === 'legacy'
            ? { kind:'runs',range:'all',skillId:helpers.appFilter,includeUnresolved:true } : { ...stored, skillId:helpers.appFilter };
          const [loadedList, setList] = React.useState({ loading: true }), [work, setWork] = React.useState(null), [workError, setWorkError] = React.useState(''), [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const alive = React.useRef(true); React.useEffect(() => () => { alive.current = false; }, []);
          const filterKey = JSON.stringify(filters);
          // On a tab change the previous rows can still be in state for one render. Never use a run id as a work id.
          const key = JSON.stringify([binding, filterKey, offset]);
          const list = loadedList.key === key ? loadedList : { loading: true };
          React.useEffect(() => {
            const abort = new AbortController(); let pending = false;
            setList(previous => previous.key === key ? { ...previous, loading: true, error: null } : { key, loading: true });
            setWork(previous => previous?.workspaceBinding === binding && previous?.work?.id === view.workId && previous?.runs.offset === (view.workOffset || 0) ? previous : null);
            setWorkError('');
            const load = async () => { if (pending) return; pending = true; try {
              const result = await rpc('runs', { ...filters, offset, workspaceBinding: binding }, abort.signal);
              if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total)) throw new Error(L('运行档案响应不完整，请刷新重试。', 'Incomplete run history; refresh to retry.'));
              if (!abort.signal.aborted && result.workspaceBinding === binding) setList({ key, data: result });
              if (view.workId) try {
                const inspected = await rpc('work.inspect', { workId: view.workId, offset: view.workOffset || 0, workspaceBinding: binding }, abort.signal);
                if (!abort.signal.aborted) { if (inspected.workspaceBinding !== binding) throw new Error(L('工作区已变化，请重新读取交办。', 'Workspace changed; read the work item again.')); setWork(inspected); setWorkError(''); }
              } catch (failure) { if (!abort.signal.aborted) setWorkError(failure.message); }
            } catch (failure) { if (!abort.signal.aborted) setList(previous => ({ ...previous, loading: false, error: failure.message })); } finally { pending = false; } };
            void load(); const timer = setInterval(load, 5000); return () => { abort.abort(); clearInterval(timer); };
          }, [binding, filterKey, offset, view.tick, view.workId, view.workOffset]);
          const closeDetails = () => model.update({ selectedRun: null, workId: null, workOffset: 0 });
          const set = (key, value) => model.update({ filters: { ...filters, [key]: value }, offset: 0, selectedRun: null, workId: null, workOffset: 0 });
          const openWork = id => model.update({ workId: id, workOffset: 0, selectedRun: null });
          const selectRun = row => model.update({ selectedRun: { id: row.id || row.run_id, skillId: row.skill_id, kind: row.record_kind || 'skill', title: row.title, source: row.source, test_delivery: row.test_delivery, createdAt: row.created_at }, workId: null, workOffset: 0 });
          const exportRows = async () => { setBusy(true); setError(''); try { const file = await rpc('runs.export', { ...filters, workspaceBinding: binding }); if (alive.current && file.workspaceBinding === binding) saveDownload(file); } catch (failure) { if (alive.current) setError(failure.message); } finally { if (alive.current) setBusy(false); } };
          const field = (label, node) => h('label', { key: label, className: 'pa24-field' }, label, node);
          const select = (key, entries) => h('select', { value: filters[key] || '', onChange: event => set(key, event.target.value) }, entries.map(([value, label]) => h('option', { key: value, value }, label)));
          const statuses = { runs: ['pending', 'running', 'waiting', 'stopping', 'completed', 'failed', 'stopped', 'timed_out', 'needs_reconciliation'], work: ['accepted', 'queued', 'running', 'waiting_input', 'completed', 'failed', 'stopped', 'needs_reconciliation'], events: ['skipped', 'rejected', 'expired', 'abandoned'], legacy: ['delivering', 'model_done', 'sent', 'unconfirmed'] };
          const sourceValues = { runs: ['manual', 'schedule', 'trial', 'rerun', 'continuation'], work: ['local', 'feishu', 'weixin'], events: ['manual', 'schedule', 'continuation'], legacy: [] };
          const views = [['runs', 'play', L('执行记录', 'Executions')], ['work', 'tasks', L('助理交办', 'Work items')], ['events', 'clock', L('未执行事件', 'Unexecuted events')]];
          const changeKind = kind => {
            if (!statuses[kind] || kind === filters.kind) return;
            model.update({ filters: { kind, range: filters.range || '7', from: filters.from, to: filters.to, includeUnresolved: filters.includeUnresolved !== false, query: filters.query,
              status: statuses[kind].includes(filters.status) ? filters.status : undefined, source: sourceValues[kind].includes(filters.source) ? filters.source : undefined,
              planId: filters.planId, workId: kind === 'legacy' ? undefined : filters.workId, skillId: kind === 'legacy' ? undefined : filters.skillId,
              versionId: kind === 'runs' ? filters.versionId : undefined, deliveryStatus: kind === 'runs' ? filters.deliveryStatus : undefined },
            offset: 0, selectedRun: null, workId: null, workOffset: 0 });
          };
          const clearFilters = () => model.update({ filters: { kind: filters.kind, range: '7', includeUnresolved: true }, offset: 0, selectedRun: null, workId: null, workOffset: 0 });
          const summary = helpers.appFilter === undefined ? extra.runs : null, active = view.selectedRun, legacy = filters.kind === 'legacy';
          const sourceOptions = filters.kind === 'work' ? [['local', L('本地', 'Local')], ['feishu', L('飞书', 'Feishu')], ['weixin', L('微信', 'WeChat')]] : [['manual', L('手工', 'Manual')], ['schedule', L('计划', 'Scheduled')], ...(filters.kind === 'runs' ? [['trial', L('试运行', 'Trial')], ['rerun', L('重跑', 'Rerun')], ['continuation', L('接续', 'Continuation')]] : filters.kind === 'events' ? [['continuation', L('接续', 'Continuation')]] : [])];
          const advancedFields = [...(!legacy ? ['source', 'skillId'] : []), 'planId', ...(!legacy ? ['workId'] : []), ...(filters.kind === 'runs' ? ['versionId', 'deliveryStatus'] : [])];
          const advancedCount = advancedFields.filter(key => (key !== 'skillId' || helpers.appFilter === undefined) && !!filters[key]).length + (filters.includeUnresolved === false ? 1 : 0);
          const clearAdvanced = () => model.update({ filters: { ...filters, source: undefined, planId: undefined, workId: undefined, skillId: undefined, versionId: undefined, deliveryStatus: undefined, includeUnresolved: true }, offset: 0, selectedRun: null, workId: null, workOffset: 0 });
          const toolbar = h(React.Fragment, null,
            h('div', { className: 'pa24-history-toolbar' },
              field(L('标题、摘要或标识', 'Title, summary or ID'), h('div', { className: 'pa24-history-search' }, icon('search'), h('input', { type: 'search', value: filters.query || '', onChange: event => set('query', event.target.value) }))),
              field(L('时间范围', 'Date range'), select('range', [['7', L('近 7 天', 'Last 7 days')], ['30', L('近 30 天', 'Last 30 days')], ['custom', L('自定义', 'Custom')], ['all', L('全部历史', 'All history')]])),
              field(L('当前状态', 'Current status'), select('status', [['', L('全部状态', 'All statuses')], ...statuses[filters.kind].map(value => [value, filters.kind === 'runs' ? runStatusLabel(value) : t(value)])])),
              h('button', { type: 'button', className: 'pa24-history-advanced-toggle', 'aria-expanded': !!view.advanced, 'aria-controls': 'pa24-history-advanced', onClick: () => model.update({ advanced: !view.advanced }) }, icon('filter'), L('高级筛选', 'Advanced filters'), badge(String(advancedCount), advancedCount ? 'blue' : 'neutral'))),
            filters.range === 'custom' && h('div', { className: 'pa24-history-custom' }, ['from', 'to'].map(key => field((key === 'from' ? L('开始', 'From') : L('结束', 'To')) + ' · ' + tz, h('input', { type: 'datetime-local', value: filters[key] || '', onChange: event => set(key, event.target.value) })))),
            view.advanced && h('div', { id: 'pa24-history-advanced', className: 'pa24-history-advanced' }, h('div', { className: 'pa24-history-advanced-grid' },
              !legacy && field(L('发起来源', 'Initiation source'), select('source', [['', L('全部来源', 'All sources')], ...sourceOptions])),
              [['planId', L('计划标识', 'Plan ID')], ...(!legacy ? [['workId', L('交办标识', 'Work ID')], ...(helpers.appFilter === undefined ? [['skillId', 'Skill ID']] : [])] : []), ...(filters.kind === 'runs' ? [['versionId', L('版本标识', 'Version ID')]] : [])].map(([key, label]) => field(label, h('input', { value: filters[key] || '', onChange: event => set(key, event.target.value) }))),
              filters.kind === 'runs' && field(L('投递状态', 'Delivery status'), select('deliveryStatus', [['', L('全部投递状态', 'All delivery statuses')], ...['not_requested', 'suppressed', 'pending', 'sent', 'partial', 'limited', 'failed', 'unknown', 'expired'].map(value => [value, deliveryLabel(value)])])),
              field(L('保留跨日待处理与未解决异常', 'Keep unresolved records across dates'), h('input', { type: 'checkbox', checked: filters.includeUnresolved !== false, onChange: event => set('includeUnresolved', event.target.checked) }))),
              h('div', { className: 'pa24-history-advanced-footer' }, h('p', { className: 'pa24-meta' }, L('默认保留跨日待处理；关闭后严格限制在所选时间范围。', 'Unresolved records cross date boundaries by default; disable this for a strict date range.')), h('button', { type: 'button', className: 'pa24-quiet', disabled: !advancedCount, onClick: clearAdvanced }, L('清除高级筛选', 'Clear advanced filters')))));
          const metric = (value, label, description, tone = '') => h('div', { className: 'pa24-history-metric' + (tone ? ' ' + tone : ''), key: label }, h('strong', null, value ?? 0), h('span', null, label), h('small', null, description));
          const metrics = !summary?.observedAt || legacy ? [] : filters.kind === 'runs' ? [
            metric(summary.runs24, L('24 小时运行', '24h runs'), L('独立统计，不受列表时间范围影响', 'Independent of the list date range'), 'primary'),
            metric(summary.failed24, L('24 小时执行失败', '24h execution failures'), L('不含同一运行的内部自动重试', 'Excludes retries within the same run'), summary.failed24 ? 'danger' : ''),
            metric(summary.delivery_failed24, L('24 小时投递失败', '24h delivery failures'), L('与执行结果分别统计', 'Counted separately from execution'), summary.delivery_failed24 ? 'danger' : ''),
            metric(summary.unresolved, L('全量需处理', 'All unresolved runs'), L('跨日保留，不是 24 小时计数', 'Across all dates, not a 24h count'), summary.unresolved ? 'attention' : 'primary'),
          ] : filters.kind === 'work' ? [
            metric(summary.active_work, L('进行中交办', 'Active work'), L('全部交办数据', 'All work items')),
            metric(summary.waiting_work, L('待我处理', 'Awaiting you'), L('含等待补充、核对与验收', 'Input, reconciliation and acceptance'), summary.waiting_work ? 'attention' : ''),
            metric(summary.failed_work, L('异常交办', 'Failed work'), L('与单次执行失败分开', 'Separate from individual run failures'), summary.failed_work ? 'danger' : ''),
          ] : [
            metric(summary.unexecuted24, L('24 小时未执行', '24h unexecuted events'), L('跳过、过期、拒绝和放弃不计执行', 'Skipped, expired, rejected and abandoned'), 'primary'),
            metric(summary.unresolved_events, L('全量待处理事件', 'All unresolved events'), L('跨日保留，修复后移出', 'Across dates until resolved'), summary.unresolved_events ? 'attention' : ''),
          ];
          const executionBadge = status => { const style = { pending: ['neutral', 'clock'], running: ['blue', 'pulse'], waiting: ['amber', 'clock'], stopping: ['amber', 'info'], completed: ['blue', 'check'], failed: ['danger', 'alert'], timed_out: ['danger', 'alert'], stopped: ['neutral', 'close'], needs_reconciliation: ['amber', 'info'] }[status] || ['neutral', 'info']; return badge(runStatusLabel(status), ...style); };
          const acceptanceBadge = row => {
            if (!row.acceptance_required) return null;
            const view = { pending: [L('待主人验收', 'Awaiting owner acceptance'), 'amber', 'clock'], accepted: [L('主人已验收', 'Accepted by owner'), 'blue', 'check'], returned: [L('验收退回', 'Acceptance returned'), 'amber', 'alert'], none: [L('尚未交付', 'Not yet delivered'), 'neutral', 'clock'] }[row.acceptance_status] || [L('验收状态未知', 'Unknown acceptance status'), 'neutral', 'info'];
            return badge(...view);
          };
          const workStage = row => {
            if (!row.progress_detail?.stage && row.progress?.startsWith(UNREVIEWED_OPERATIONS[0])) return technicalText(row.progress);
            if (row.status === 'completed' && row.acceptance_required) {
              if (row.acceptance_status === 'pending') return L('交付待主人验收', 'Deliverable awaiting owner acceptance');
              if (row.acceptance_status === 'accepted') return L('主人已验收', 'Accepted by owner');
              if (row.acceptance_status === 'returned') return L('验收退回，待继续处理', 'Returned for further work');
              return L('验收状态待核验', 'Acceptance status needs verification');
            }
            return row.progress_detail?.stage || row.progress || L('历史未记录阶段', 'Stage not recorded');
          };
          const workNext = row => {
            if (row.status === 'completed' && row.acceptance_required) {
              if (row.acceptance_status === 'pending') return L('等待主人验收', 'Await owner acceptance');
              if (row.acceptance_status === 'accepted') return null;
              if (row.acceptance_status === 'returned') return row.progress_detail?.next || L('按退回原因继续处理', 'Continue from the return findings');
              return L('核对验收记录', 'Verify acceptance records');
            }
            return row.progress_detail?.next || null;
          };
          const rangeLabel = { '7': L('近 7 天', 'Last 7 days'), '30': L('近 30 天', 'Last 30 days'), custom: L('自定义时间', 'Custom range'), all: L('全部历史', 'All history') }[filters.range || '7'];
          const recordMain = (row, action, actionLabel, meta) => h('div', { className: 'pa24-history-record-main' }, action ? h('button', { type: 'button', 'aria-label': actionLabel + '：' + (row.title || row.id), onClick: action }, row.title || row.id) : h('h3', null, row.title || row.id), h('p', { className: 'pa24-meta' }, meta));
          const cell = (label, value) => h('div', { className: 'pa24-history-cell' }, h('span', { className: 'pa24-history-cell-label' }, label), value);
          const rows = list.data?.rows || [];
          const listContent = list.data && h('div', { className: 'pa24-card pa24-history-list' },
            !!rows.length && filters.kind === 'runs' && h('div', { className: 'pa24-history-row pa24-history-run-row pa24-history-header' }, h('span', null, L('运行 / 来源', 'Run / source')), h('span', null, L('开始时间', 'Started')), h('span', null, 'Skill / ' + L('版本', 'version')), h('span', null, L('执行状态', 'Execution')), h('span', null, L('投递状态', 'Delivery'))),
            !!rows.length && filters.kind === 'work' && h('div', { className: 'pa24-history-row pa24-history-work-row pa24-history-header' }, h('span', null, L('交办 / 来源 / 运行', 'Work / source / runs')), h('span', null, L('当前阶段', 'Current stage')), h('span', null, L('最近进展', 'Recent progress')), h('span', null, L('当前状态', 'Status'))),
            !!rows.length && filters.kind === 'events' && h('div', { className: 'pa24-history-row pa24-history-event-row pa24-history-header' }, h('span', null, L('事件 / 来源', 'Event / source')), h('span', null, L('记录时间', 'Recorded')), h('span', null, L('原因', 'Reason')), h('span', null, L('当前状态', 'Status'))),
            rows.map(row => {
              if (filters.kind === 'runs') return h('article', { key: row.id,
                'data-testid':helpers.overview?.active?.some(run => run.id === row.id) ? 'task-history-' + row.id : 'task-run-' + row.id, className: 'pa24-history-row pa24-history-run-row' },
                recordMain(row, () => selectRun(row), L('查看执行与投递', 'View execution and delivery'), runSourceLabel(row) + ' · ' + row.id),
                cell(L('开始时间', 'Started'), date(row.created_at, tz)),
                cell('Skill / ' + L('版本', 'version'), row.record_kind === 'worker' ? L('Worker 执行 · 无 Skill 版本', 'Worker execution · no Skill version') : (row.skill_name || row.skill_id || L('历史未记录', 'Not recorded')) + ' · ' + (row.version_id || L('历史未记录', 'Not recorded'))),
                cell(L('执行状态', 'Execution'), h('span', { className: 'pa24-history-status' }, executionBadge(row.status))),
                cell(L('投递状态', 'Delivery'), h('span', { className: 'pa24-history-status' }, deliveryBadge(row.delivery_status),
                  row.delivery_stand_in_sent && h('span', { className: 'pa24-meta' }, L('经飞书回退送达', 'via Feishu stand-in')))));
              if (filters.kind === 'work') {
                const next = workNext(row);
                return h('article', { key: row.id, className: 'pa24-history-row pa24-history-work-row' },
                  recordMain(row, () => openWork(row.id), L('查看交办详情', 'View work item'), runSourceLabel(row) + ' · ' + L('关联 ', 'Linked: ') + (Number.isFinite(Number(row.run_count)) ? Number(row.run_count) : 0) + L(' 次运行', ' run(s)') + ' · ' + row.id),
                  cell(L('当前阶段', 'Current stage'), workStage(row)),
                  cell(L('最近进展', 'Recent progress'), h(React.Fragment, null, row.progress_detail?.completed || row.summary || L('尚无进展记录', 'No progress recorded'), next && h('p', { className: 'pa24-meta' }, L('下一步：', 'Next: ') + next))),
                  cell(L('当前状态', 'Status'), h('span', { className: 'pa24-history-status' }, badgeOf(row.status), acceptanceBadge(row))));
              }
              if (filters.kind === 'events') return h('article', { key: row.id, className: 'pa24-history-row pa24-history-event-row' },
                h('div', null, recordMain(row, row.run_id ? () => selectRun({ ...row, id: row.run_id }) : null, L('核对未执行原记录', 'Inspect original record'), runSourceLabel(row) + ' · ' + row.id), row.plan_id && h('button', { type: 'button', className: 'pa24-quiet', onClick: () => helpers.openPlan(row.plan_id) }, L('处理原计划', 'Open original plan'))),
                cell(L('记录时间', 'Recorded'), date(row.created_at, tz)),
                cell(L('原因', 'Reason'), row.summary || L('历史未记录原因', 'Reason not recorded')),
                cell(L('当前状态', 'Status'), badge(t(row.status), row.status === 'rejected' ? 'amber' : 'neutral', 'info')));
              return h('article', { key: row.id, className: 'pa24-job' }, h('h3', null, row.title || row.id), h('p', null, runStatusLabel(row.execution_status || row.status)), h('p', null, L('投递：', 'Delivery: ') + deliveryLabel(row.delivery_status)), h('p', { className: 'pa24-meta' }, date(row.created_at, tz) + ' · ' + row.id),
                h('details', null, h('summary', null, L('原始简报与旧关联', 'Original digest and links')), h('pre', { className: 'pa24-json' }, JSON.stringify(row, null, 2))));
            }),
            !rows.length && empty(list.data.empty ? 'history' : 'search', 'neutral', list.data.empty ? L('此类档案尚无记录', 'No records in this category') : L('当前筛选没有记录', 'No matching records'),
              list.data.empty ? L('实际运行、交办或未执行事件出现后，会按类别保留在这里。普通查看不会启动运行。', 'Actual executions, work and unexecuted events appear here. Browsing never starts a run.') : L('可扩大时间范围或清除筛选；读取失败不会显示为空档案。', 'Widen the date range or clear filters. Read failures are not shown as an empty ledger.'), !list.data.empty && h('button', { type: 'button', onClick: clearFilters }, L('清除筛选', 'Clear filters'))),
            h('footer', { className: 'pa24-history-footer' }, h('span', { className: 'pa24-meta' }, L('匹配记录 ', 'Matching records: ') + list.data.total + ' · ' + rangeLabel + (filters.includeUnresolved !== false && filters.range !== 'all' ? L(' · 含跨日待处理', ' · includes unresolved across dates') : '') + ' · ' + list.data.timeZone),
              (list.data.total > 20 || offset > 0) && h('nav', { 'aria-label': L('运行记录分页', 'Run history pages') }, h('button', { type: 'button', disabled: !offset, onClick: () => model.update({ offset: Math.max(0, offset - 20) }) }, L('上一页', 'Previous')), h('button', { type: 'button', disabled: offset + 20 >= list.data.total, onClick: () => model.update({ offset: offset + 20 }) }, L('下一页', 'Next')))));
          const workErrorNotice = workError && h('div', { role: 'alert', className: 'pa24-error' }, h('p', null, (work ? L('交办读取失败；当前详情可能为上次结果：', 'Work refresh failed; details may be stale: ') : L('交办读取失败：', 'Work read failed: ')) + workError),
            h('button', { type: 'button', onClick: () => model.update({ tick: (view.tick || 0) + 1 }) }, L('重试交办读取', 'Retry work read')));
          const workChanged = () => { model.update({ tick: (model.getSnapshot().tick || 0) + 1 }); void refresh().catch(() => {}); };
          const workDrawer = work ? h(React.Fragment, null, workErrorNotice,
            h('section', { className: 'pa24-form-section' }, h('h3', null, L('交办概览', 'Work overview')), h('p', null, badgeOf(work.work.status)),
              work.work.id.startsWith('pa24-material-') ? materialInput(work.work.instruction) : h('p', null, work.work.instruction),
              work.work.progress_detail && fields([[L('真实阶段', 'Current stage'), workStage(work.work)], [L('已完成', 'Completed'), work.work.progress_detail.completed], ...(workNext(work.work) ? [[L('下一步', 'Next'), workNext(work.work)]] : [])]),
              !work.work.progress_detail && work.work.progress && h('p', null, workStage(work.work)),
              work.work.result && (work.work.id.startsWith('pa24-material-') ? h(MaterialFeedback, { value: materialReceipt(work.work.result) }) : h('pre', { className: 'pa24-json' }, work.work.result)),
              h('p', { className: 'pa24-meta' }, L('来源：', 'Origin: ') + work.work.origin + ' · ' + L('结果回到：', 'Results return to: ') + work.work.delivery),
              work.work.child_session_id && h('button', { type: 'button', onClick: () => ctx.uiWorkspace.openSession({ childSessionId: work.work.child_session_id, parentSessionId: work.work.parent_session_id, mode: 'continuable' }) }, L('查看原交办会话', 'Open original work session'))),
            h(WorkReceiptChecks, { key: 'checks:' + binding + work.work.id, detail: work, binding, changed: workChanged, stale: !!workError, tz }),
            h(WorkControls, { key: binding + work.work.id, work: work.work, changes: work.changes, binding, changed: workChanged }),
            h('section', { className: 'pa24-form-section' }, h('h3', null, L('关联执行记录 ', 'Linked runs ') + work.runs.total), h('div', { className: 'pa24-drawer-work-runs' }, work.runs.rows.map(row => h('button', { key: row.id, type: 'button', onClick: () => selectRun(row) },
              h('span', null, runSourceLabel(row) + ' · ' + date(row.created_at, tz) + ' · ' + row.id), h('span', { className: 'pa24-meta' }, runStatusLabel(row.status) + ' · ' + deliveryLabel(row.delivery_status))))),
              !work.runs.rows.length && h('p', { className: 'pa24-meta' }, L('尚无真实执行主记录；未执行事件不计运行数。', 'No execution records yet; unexecuted events do not count as runs.')),
              work.runs.total > 20 && h('div', { className: 'pa24-row' }, h('button', { type: 'button', disabled: !(view.workOffset || 0), onClick: () => model.update({ workOffset: Math.max(0, (view.workOffset || 0) - 20) }) }, L('更近的运行', 'Newer runs')), h('button', { type: 'button', disabled: (view.workOffset || 0) + 20 >= work.runs.total, onClick: () => model.update({ workOffset: (view.workOffset || 0) + 20 }) }, L('更早的运行', 'Older runs'))))) : h(React.Fragment, null, workErrorNotice, !workError && h('p', { role: 'status' }, L('正在读取交办…', 'Reading work item…')));
          return h('section', { className: 'pa24-manager pa24-run-history' }, sectionHead('history', L('运行记录', 'Run history'), L('执行、投递与助理交办分别查阅；等待恢复和自动重试沿用原运行。', 'Review execution, delivery and work separately. Waits and automatic retries keep the same run.'),
            h('div', { className: 'pa24-row' }, h('button', { type: 'button', onClick: () => { model.update({ tick: (view.tick || 0) + 1 }); void refresh().catch(() => {}); } }, L('刷新', 'Refresh')), h('button', { type: 'button', disabled: busy || !list.data, onClick: exportRows }, L('导出全部筛选结果', 'Export all matching results')))),
            extra._errors?.runs && h('p', { role: 'alert', className: 'pa24-error' }, extra._errors.runs),
            h('nav', { className: 'pa24-tabs', role: 'tablist', 'aria-label': L('运行档案主视图', 'Run history views') }, views.map(([kind, name, label], index) => h('button', {
              key: kind, id: 'pa24-history-tab-' + kind, type: 'button', role: 'tab', className: 'pa24-tone-blue', 'aria-selected': !legacy && filters.kind === kind, 'aria-controls': 'pa24-history-primary', tabIndex: (!legacy && filters.kind === kind) || (legacy && index === 0) ? 0 : -1,
              onClick: () => changeKind(kind), onKeyDown: event => { const next = event.key === 'ArrowRight' ? (index + 1) % views.length : event.key === 'ArrowLeft' ? (index + views.length - 1) % views.length : event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : null;
                if (next === null) return; event.preventDefault(); changeKind(views[next][0]); event.currentTarget.parentElement.querySelectorAll('[role=tab]')[next].focus(); },
            }, icon(name, { width: 16, height: 16 }), label))),
            h('div', { id: 'pa24-history-primary', role: 'tabpanel', 'aria-labelledby': 'pa24-history-tab-' + (legacy ? 'runs' : filters.kind), tabIndex: 0, hidden: legacy }, !legacy && h(React.Fragment, null,
              !!metrics.length && h('div', { className: 'pa24-history-metrics' }, metrics),
              summary?.observedAt && h('p', { className: 'pa24-history-scope' },
                filters.kind === 'runs' && h(React.Fragment, null, h('span', { className: 'pa24-badge pa24-tone-' + (summary.delivery_unknown24 ? 'amber' : 'neutral') }, L('24 小时投递待核对 ', '24h delivery unknown: ') + (summary.delivery_unknown24 ?? 0)), ' ', L('未知不计入投递失败，仍保留在全量待处理。', 'Unknown is not a delivery failure and remains unresolved.'), ' · '),
                (filters.kind === 'runs' ? L('24 小时统计与全量未解决分开；列表默认近 7 天。', '24h statistics and all-time unresolved are separate; the list defaults to 7 days.') : filters.kind === 'work' ? L('交办统计来自全部数据，不从当前页推算。', 'Work statistics cover the complete ledger, not the current page.') : L('24 小时未执行与全量待处理事件分开。', '24h unexecuted events and all-time unresolved events are separate.')) + ' · ' + date(summary.observedAt, tz)),
              toolbar, error && h('p', { role: 'alert', className: 'pa24-error' }, error), list.error && h('p', { role: 'alert', className: 'pa24-error' }, L('读取失败；下方可能为上次结果：', 'Read failed; results below may be stale: ') + list.error), list.loading && h('p', { role: 'status' }, L('正在读取档案…', 'Reading history…')), listContent)),
            !helpers.appFilter && h('details', { className: 'pa24-history-compatibility', open: legacy ? true : undefined }, h('summary', null, icon('history', { width: 15, height: 15 }), L('兼容与历史', 'Compatibility and history')),
              legacy ? h('div', { className: 'pa24-history-compatibility-content' }, h('p', { className: 'pa24-history-scope' }, L('旧简报仅作为历史档案保留，不与三个主视图混合统计。', 'Legacy digests remain historical records and are not mixed into the three primary views.')), toolbar, error && h('p', { role: 'alert', className: 'pa24-error' }, error), list.error && h('p', { role: 'alert', className: 'pa24-error' }, list.error), list.loading && h('p', { role: 'status' }, L('正在读取档案…', 'Reading history…')), listContent)
                : h('div', { className: 'pa24-history-compatibility-content' }, h('p', { className: 'pa24-meta' }, L('旧简报档案与既有诊断保留规则可在这里查阅。', 'Read legacy digest archives and existing diagnostic retention rules here.')), h('button', { type: 'button', onClick: () => changeKind('legacy') }, L('查看旧简报档案', 'View legacy digests')))),
            (active || view.workId) && h(HistoryDrawer, { key: active ? 'run:' + active.id : 'work:' + view.workId,
              title: active ? (active.title || active.id) : (work?.work.title || L('助理交办', 'Work item')),
              subtitle: active ? runSourceLabel(active) + ' · ' + date(active.createdAt, tz) + ' · ' + active.id : L('交办标识：', 'Work ID: ') + view.workId,
              onClose: closeDetails, tabs: active ? [['overview', L('概览', 'Overview')], ['delivery', L('投递', 'Delivery')], ['diagnostics', L('诊断', 'Diagnostics')]] : null,
            }, section => active ? (active.kind === 'worker' ? h(WorkerRunDetail, { id: active.id, binding, openWork, section, tz }) : h(SkillRunControls, { data: { id: active.skillId }, binding, detailOnly: true, initialRunId: active.id, openWork, section, tz })) : workDrawer),
            h('p', { className: 'pa24-meta' }, L('详细诊断默认保留 90 天，可在参数配置调整；结果及业务回执长期保留。', 'Detailed diagnostics default to 90 days in configuration. Results and business receipts persist.')),
            h('button', { type: 'button', onClick: () => openCard('config') }, L('打开参数配置', 'Open configuration')));
        }

        function SkillRunReview({ detail, binding, onSaved }) {
          const [summary, setSummary] = React.useState(''), [completed, setCompleted] = React.useState(''), [remaining, setRemaining] = React.useState('');
          const [calls, setCalls] = React.useState({}), [native, setNative] = React.useState({}), [confirmed, setConfirmed] = React.useState(false);
          const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const request = React.useRef(null), alive = React.useRef(true);
          React.useEffect(() => () => { alive.current = false; }, []);
          const unknown = detail.calls.filter(call => ['running', 'unknown'].includes(call.status));
          const pending = detail.native.filter(item => (!item.end_data && item.recovery_data?.kind !== 'budget-paused') || item.end_data?.producerReported === false);
          const callKey = call => JSON.stringify([call.session_id, call.call_id]);
          const nativeKey = item => JSON.stringify([item.kind, item.owner_id, item.native_id]);
          const save = async () => {
            const payload = { type: 'skill.run', op: 'review', runId: detail.run.id, workspaceBinding: binding, fingerprint: detail.fingerprint,
              confirm: confirmed, summary, completed, remaining,
              calls: unknown.map(call => ({ sessionId: call.session_id, callId: call.call_id, ...calls[callKey(call)] })),
              native: pending.map(item => ({ kind: item.kind, ownerId: item.owner_id, nativeId: item.native_id, evidence: native[nativeKey(item)] })) };
            const key = JSON.stringify(payload);
            if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
            setBusy(true); setError('');
            try {
              const result = await rpc('action', { ...payload, requestId: request.current.id });
              if (alive.current) onSaved(result);
            } catch (failure) { if (alive.current) setError(failure.message); }
            finally { if (alive.current) setBusy(false); }
          };
          return h('details', { className: 'pa24-note' }, h('summary', null, L('核对实际结果并结束本次运行', 'Reconcile and close this run')),
            h('p', null, L('先检查文件或原平台对象。填写已完成与剩余步骤；核对结论单独留档，原始未知回执保留。保存后仍须另行预览确认接续。', 'Inspect the actual files or platform objects. Record completed and remaining steps. Findings supplement the original uncertain receipts; continuation needs a separate preview and confirmation.')),
            detail.unresolvedOperations.length > 0 && h('div', { role: 'alert' },
              h('p', null, L('关联平台动作仍待核对，须先修复原对象回执。', 'Related platform operations still require reconciliation of their original receipts.')),
              h('pre', { className: 'pa24-json' }, JSON.stringify(detail.unresolvedOperations, null, 2))),
            [[L('核对结论与依据', 'Findings and evidence'), summary, setSummary], [L('已完成步骤（没有则写“无”）', 'Completed steps (write none if empty)'), completed, setCompleted], [L('剩余工作（没有则写“无”）', 'Remaining work (write none if empty)'), remaining, setRemaining]].map(([label, value, setter]) =>
              h('label', { key: label, className: 'pa24-field' }, label, h('textarea', { value, maxLength: 4000, rows: 3, onChange: event => setter(event.target.value) }))),
            unknown.map(call => { const key = callKey(call), value = calls[key] || {}; return h('fieldset', { key, className: 'pa24-note' },
              h('legend', null, call.tool + ' · ' + call.call_id), h('p', { className: 'pa24-meta' }, call.session_id),
              h('label', { className: 'pa24-field' }, L('实际结果', 'Actual outcome'), h('select', { value: value.outcome || '', onChange: event => setCalls({ ...calls, [key]: { ...value, outcome: event.target.value } }) },
                h('option', { value: '' }, L('请选择', 'Choose')),
                h('option', { value: 'completed' }, L('已完成，保留结果', 'Completed; preserve result')),
                h('option', { value: 'not_performed' }, L('已核实没有执行', 'Verified not performed')),
                h('option', { value: 'partial' }, L('部分完成，按剩余步骤接续', 'Partially completed; continue remaining steps')))),
              h('label', { className: 'pa24-field' }, L('对象链接、文件位置及核对依据', 'Object link, file path and verification evidence'), h('textarea', { value: value.evidence || '', rows: 2, maxLength: 4000, onChange: event => setCalls({ ...calls, [key]: { ...value, evidence: event.target.value } }) }))); }),
            pending.map(item => h('label', { key: nativeKey(item), className: 'pa24-field' }, L('确认已结束的依据：', 'Evidence of termination: ') + item.native_id,
              h('textarea', { value: native[nativeKey(item)] || '', rows: 2, maxLength: 4000, onChange: event => setNative({ ...native, [nativeKey(item)]: event.target.value }) }))),
            h('label', { className: 'pa24-field' }, h('input', { type: 'checkbox', checked: confirmed, onChange: event => setConfirmed(event.target.checked) }), L('我已核对实际效果和停止状态，以上结论可用于后续接续。', 'I verified actual effects and termination; these findings can be used for continuation.')),
            error && h('p', { className: 'pa24-error', role: 'alert' }, error),
            h('button', { type: 'button', disabled: busy || !confirmed || detail.unresolvedOperations.length > 0, onClick: save }, L('保存核对并结束本次运行', 'Save findings and close run')));
        }

        function skillProgress(run, statusShown = false) {
          const status = runStatusLabel(run.status);
          const text = run.progress || status;
          if (!run.trial || displayLocale() !== 'en-US') return statusShown && text === status ? null : h('p', null, text);
          if (!run.progress || !['failed','needs_reconciliation','timed_out'].includes(run.status)) {
            return statusShown ? null : h('p', null, status);
          }
          const advice = run.status === 'needs_reconciliation' ? 'Check the original session before doing anything else. Do not resubmit this trial.'
            : run.status === 'timed_out' ? 'The trial timed out. Review the original run before retrying.'
            : /^启动未完成/.test(text) ? 'The trial could not start. Review the original error before retrying.'
            : 'The trial failed. Review the original error for details.';
          const reason = knownText(text);
          return h(React.Fragment, null, h('p', null, reason ? advice + ' ' + reason : advice),
            reason !== text && h('details', null, h('summary', null, L('原始错误','Original error')),
              h('pre', { className:'pa24-json' }, text)));
        }
        const skillResult = run => L(run.result,run.resultEn || run.result);
        function SkillRunControls({ data, binding, detailOnly = false, initialRunId = null, openWork, section = 'all', tz }) {
          const overview = section === 'all' || section === 'overview', deliveryView = section === 'all' || section === 'delivery', diagnosticsView = section === 'all' || section === 'diagnostics';
          const [values, setValues] = React.useState({}), [preview, setPreview] = React.useState(null);
          const [target, setTarget] = React.useState(null), [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const [history, setHistory] = React.useState(null), [selected, setSelected] = React.useState(initialRunId), [detail, setDetail] = React.useState(null);
          const [diagnostics, setDiagnostics] = React.useState(null);
          const [offset, setOffset] = React.useState(0), [refresh, setRefresh] = React.useState(0), [approved, setApproved] = React.useState(false);
          const [instruction, setInstruction] = React.useState('');
          const [resumeInput, setResumeInput] = React.useState(''), [limitMinutes, setLimitMinutes] = React.useState('15');
          const request = React.useRef(null), alive = React.useRef(true);
          const selectedRun = React.useRef(selected); selectedRun.current = selected;
          React.useEffect(() => { setDiagnostics(null); setPreview(null); setApproved(false); setInstruction(''); setResumeInput(''); }, [selected]);
          React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
          React.useEffect(() => {
            const abort = new AbortController();
            const load = async () => {
              try {
                if (!detailOnly) {
                  const result = await rpc('skills.runs', { id: data.id, offset, workspaceBinding: binding }, abort.signal);
                  if (!abort.signal.aborted && result.workspaceBinding === binding) setHistory(result);
                }
                if (selected) {
                  const result = await rpc('skills.run', { runId: selected, workspaceBinding: binding }, abort.signal);
                  if (!abort.signal.aborted && result.workspaceBinding === binding) setDetail(result);
                }
              } catch (failure) { if (!abort.signal.aborted) setError(failure.message); }
            };
            void load(); const timer = setInterval(load, 2500);
            return () => { abort.abort(); clearInterval(timer); };
          }, [data.id, binding, selected, offset, refresh]);
          const fields = data.metadata?.pa24?.parameters || {};
          const status = runStatusLabel;
          const prepare = async selection => {
            setBusy(true); setError(''); setPreview(null); setApproved(false); request.current = null;
            const requestedRun = selectedRun.current, next = selection ? { ...selection, instruction } : null; setTarget(next);
            try {
              const result = await rpc('skills.preview', { id: data.id, versionId: data.versionId, executionLimitMs: Math.round(Number(limitMinutes) * 60000), ...(!next ? { parameters: values } : {}), ...(next || {}), workspaceBinding: binding });
              if (alive.current && selectedRun.current === requestedRun && result.workspaceBinding === binding) setPreview(result);
            } catch (failure) { if (alive.current) setError(failure.message); }
            finally { if (alive.current) setBusy(false); }
          };
          const run = async trial => {
            if (!preview) return;
            const payload = { type: 'skill.run', id: data.id, versionId: preview.versionId, parameters: preview.parameters, ...(target || {}),
              executionLimitMs: preview.executionLimitMs, fingerprint: preview.fingerprint, confirm: true, trial, workspaceBinding: binding };
            const key = JSON.stringify(payload);
            if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
            setBusy(true); setError('');
            try {
              const result = await rpc('action', { ...payload, requestId: request.current.id });
              if (!alive.current) return;
              setSelected(result.run.id); setDetail(null); setRefresh(n => n + 1); setPreview(null); setApproved(false); request.current = null;
            } catch (failure) { if (alive.current) setError(failure.message); }
            finally { if (alive.current) setBusy(false); }
          };
          const stop = async runId => {
            setBusy(true); setError('');
            try { await rpc('action', { type: 'skill.run', op: 'stop', runId, workspaceBinding: binding }); if (alive.current) setRefresh(n => n + 1); }
            catch (failure) { if (alive.current) setError(failure.message); }
            finally { if (alive.current) setBusy(false); }
          };
          const resume = async recheck => {
            const payload = { type: 'skill.run', op: recheck ? 'recheck' : 'resume', runId: detail.run.id, workspaceBinding: binding, instruction: resumeInput, confirm: true };
            const key = JSON.stringify(payload);
            if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
            setBusy(true); setError('');
            try {
              const result = await rpc('action', { ...payload, requestId: request.current.id });
              if (alive.current && selectedRun.current === payload.runId && result.workspaceBinding === binding) { setDetail(result); setResumeInput(''); setRefresh(n => n + 1); }
            } catch (failure) { if (alive.current && selectedRun.current === payload.runId) setError(failure.message); }
            finally { if (alive.current) setBusy(false); }
          };
          const downloadResult = () => {
            const url = URL.createObjectURL(new Blob([detail.run.result || ''], { type: 'text/plain;charset=utf-8' }));
            const link = document.createElement('a'); link.href = url; link.download = 'skill-result-' + detail.run.id + '.txt';
            document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
          };
          const changeValue = (name, field, value) => {
            const next = { ...values };
            if (value === '' && field.type !== 'string') delete next[name]; else next[name] = field.type === 'boolean' ? value : ['number', 'integer'].includes(field.type) ? Number(value) : value;
            setValues(next); setPreview(null); setApproved(false);
          };
          return h('section', { className: 'pa24-note', 'aria-label': L('Skill 运行', 'Skill runs') },
            !detailOnly && h('h4', null, L('手工运行', 'Manual run')),
            !detailOnly && h('p', { className: 'pa24-meta' }, L('预览不会执行。试运行会真实调用获准工具，结果保存在独立运行记录，并关联助理交办。', 'Preview does not execute. A trial really invokes authorized tools; results are saved in a run linked to a work item.')),
            !detailOnly && Object.entries(fields).map(([name, field]) => h('label', { key: name, className: 'pa24-field' }, name + (field.required ? ' *' : '') + (field.description ? ' · ' + field.description : ''),
              h('input', { type: field.type === 'boolean' ? 'checkbox' : ['number', 'integer'].includes(field.type) ? 'number' : 'text',
                ...(field.type === 'boolean' ? { checked: values[name] ?? field.default ?? false } : { value: values[name] ?? field.default ?? '', step: field.type === 'integer' ? 1 : 'any' }),
                onChange: event => changeValue(name, field, field.type === 'boolean' ? event.target.checked : event.target.value) }))),
            !detailOnly && h('label', { className: 'pa24-field' }, L('累计执行时限（分钟，等待不计入）', 'Active execution limit (minutes; waits excluded)'),
              h('input', { type: 'number', min: 1 / 60, max: 1440, step: 'any', value: limitMinutes, onChange: event => { setLimitMinutes(event.target.value); setPreview(null); setApproved(false); } })),
            !detailOnly && h('button', { type: 'button', disabled: busy || ['disabled', 'deleted'].includes(data.entry?.status) || ['persona', 'setup'].includes(data.type), onClick: () => prepare(null) }, L('预览本次运行', 'Preview run')),
            error && h('p', { role: 'alert', className: 'pa24-error' }, error),
            preview && overview && h('div', { className: 'pa24-note' },
              h('p', null, preview.message), h('p', null, L('版本：', 'Version: ') + preview.versionId),
              h('p', null, L('累计执行时限：', 'Active execution limit: ') + (preview.executionLimitMs ?? 900000) / 60000 + L(' 分钟', ' minutes')),
              h('p', null, L('工具：', 'Tools: ') + (preview.tools.join('、') || L('无', 'None'))),
              preview.contract && h('p', null, L('完成标准：', 'Completion criteria: ') + preview.contract.completionCriteria),
              preview.continuation && h('div', { className: 'pa24-note' },
                h('p', null, L('将带入原交办的结果、动作回执和人工核对，仅接续剩余工作。', 'Previous results, receipts and human findings will be carried forward to continue remaining work.')),
                preview.continuation.runs.map(run => h('div', { key: run.id }, h('p', null, run.id + ' · ' + status(run.status)),
                  run.review && h('p', null, L('已完成：', 'Completed: ') + run.review.completed + '\n' + L('剩余：', 'Remaining: ') + run.review.remaining))),
                preview.continuation.instruction && h('p', null, preview.continuation.instruction)),
              h('pre', { className: 'pa24-json' }, JSON.stringify(preview.parameters, null, 2)),
              h('label', { className: 'pa24-field' }, h('input', { type: 'checkbox', checked: approved, onChange: event => setApproved(event.target.checked) }), L('确认这些参数、工具范围和真实执行。', 'Confirm these inputs, tools and actual execution.')),
              h('div', { className: 'pa24-row' },
                h('button', { type: 'button', disabled: busy || !approved, onClick: () => run(true) }, L('试运行', 'Trial run')),
                h('button', { type: 'button', disabled: busy || !approved || (!target && data.entry?.active_version !== preview.versionId), onClick: () => run(false) }, L('正式运行', 'Run')))),
            !detailOnly && h('h4', null, L('运行历史', 'Run history')),
            !detailOnly && (!history ? h('p', { role: 'status' }, L('正在读取运行记录…', 'Reading runs…')) : h('div', null,
              h('p', { className: 'pa24-meta' }, L('共 ' + history.total + ' 次', history.total + ' runs')),
              !history.rows.length && h('p', null, L('尚无运行记录；未试运行。', 'No runs yet; untested.')),
              history.rows.map(row => h('div', { key: row.id, className: 'pa24-row' },
                h('button', { type: 'button', onClick: () => { setSelected(row.id); setDetail(null); } }, row.id.slice(0, 8) + ' · ' + status(row.status)),
                h('span', { className: 'pa24-meta' }, (row.trial ? L('试运行', 'Trial') : L('正式运行', 'Run')) + ' · ' + date(row.created_at, tz)))))),
            history?.total > 20 && h('div', { className: 'pa24-row' },
              h('button', { disabled: offset === 0, onClick: () => setOffset(Math.max(0, offset - 20)) }, L('上一页', 'Previous')),
              h('button', { disabled: offset + 20 >= history.total, onClick: () => setOffset(offset + 20) }, L('下一页', 'Next'))),
            selected && !detail && h('p', { role: 'status' }, L('正在读取运行详情…', 'Reading run…')),
            detail && h('div', { className: 'pa24-note' },
              overview && h(React.Fragment, null,
                h('h4', null, status(detail.run.status)), skillProgress(detail.run, true),
                detail.execution ? h('div', { className: 'pa24-note' },
                  h('p', null, L('累计执行 ', 'Active execution ') + (detail.execution.executionMs / 1000).toFixed(1) + L(' 秒 · 剩余 ', ' s · Remaining ') + (detail.execution.remainingMs / 1000).toFixed(1) + L(' 秒', ' s')),
                  h('p', { className: 'pa24-meta' }, L('排队 ', 'Queued ') + (detail.execution.queuedMs / 1000).toFixed(1) + L(' 秒 · 等待 ', ' s · Waiting ') + (detail.execution.waitingMs / 1000).toFixed(1) + L(' 秒', ' s')),
                  detail.execution.blocks.map(block => h('p', { key: block.key }, block.reason)),
                  detail.execution.stop && h('p', { role: detail.execution.stop.error ? 'alert' : 'status' }, detail.execution.stop.error || (detail.execution.stop.settledAt
                    ? L('原生执行已确认停止。', 'Native execution has stopped.') : L('已请求停止，正在等待实际执行回执。', 'Stop requested; waiting for native receipts.'))))
                  : h('p', { className: 'pa24-meta' }, L('历史记录没有累计执行计时资料。', 'Active execution timing is unavailable for this legacy record.')),
                detail.run.status === 'waiting' && h('div', { className: 'pa24-note' },
                  h('p', null, L('补充和放行沿原运行继续，不重置时限。其他阻断须分别处理。', 'Resume this run without resetting its time limit. Resolve each remaining blocker separately.')),
                  detail.execution?.blocks.some(block => block.kind === 'input') && h('label', { className: 'pa24-field' }, L('补充给本次运行的信息', 'Information for this run'),
                    h('textarea', { value: resumeInput, rows: 3, maxLength: 4000, onChange: event => setResumeInput(event.target.value) })),
                  h('div', { className: 'pa24-row' },
                    detail.execution?.blocks.some(block => block.kind === 'input') && h('button', { type: 'button', disabled: busy || !resumeInput.trim(), onClick: () => resume(false) }, L('补充并继续原运行', 'Submit and resume')),
                    h('button', { type: 'button', disabled: busy, onClick: () => resume(true) }, L('重新检查并继续原运行', 'Recheck and resume')))),
                detail.planEvidence && h(PlanEvidence, { value: detail.planEvidence, reads: detail.planReads, deliveries: detail.deliveries }),
                h('p', { className: 'pa24-meta' }, L('助理交办：', 'Work item: ') + detail.run.work_item_id),
                h('p', { className: 'pa24-meta' }, L('版本：', 'Version: ') + (detail.run.version_id || L('历史未记录', 'Not recorded'))),
                h('p', { className: 'pa24-meta' }, L('触发时间：', 'Triggered: ') + (detail.run.triggered_at ? date(detail.run.triggered_at, tz) : L('历史未记录', 'Not recorded')) + ' · ' + L('接纳时间：', 'Admitted: ') + date(detail.run.created_at, tz)),
                detail.run.result && h('pre', { className: 'pa24-json' }, skillResult(detail.run)),
                ['completed', 'failed', 'stopped', 'timed_out'].includes(detail.run.status) && h('label', { className: 'pa24-field' }, L('接续补充说明（可选）', 'Continuation instructions (optional)'),
                  h('textarea', { value: instruction, maxLength: 4000, rows: 2, onChange: event => { setInstruction(event.target.value); setPreview(null); setApproved(false); } })),
                h('div', { className: 'pa24-row' },
                  detail.run.mode !== 'template' && h('button', { type: 'button', onClick: () => ctx.uiWorkspace.openSession(detail.run.mode === 'business' ? { childSessionId: detail.run.session_id, parentSessionId: detail.run.source_session_id, mode: 'continuable' } : detail.run.session_id) }, L('查看原执行会话', 'Open execution session')),
                  detail.run.result && h('button', { type: 'button', onClick: downloadResult }, L('下载结果', 'Download result')),
                  openWork && h('button', { type: 'button', onClick: () => openWork(detail.run.work_item_id) }, L('查看原助理交办', 'Open original work item')),
                  ['pending', 'running', 'waiting', 'stopping', 'needs_reconciliation'].includes(detail.run.status) && h('button', { type: 'button', disabled: busy, onClick: () => stop(detail.run.id) }, L('停止本次运行', 'Stop run')),
                  ['completed', 'failed', 'stopped', 'timed_out'].includes(detail.run.status) && h('button', { type: 'button', disabled: busy || ['disabled', 'deleted'].includes(data.entry?.status), onClick: () => prepare({ rerunId: detail.run.id, configuration: 'original' }) }, L('用原快照重跑 · 先预览', 'Rerun snapshot · preview')),
                  ['completed', 'failed', 'stopped', 'timed_out'].includes(detail.run.status) && h('button', { type: 'button', disabled: busy || ['disabled', 'deleted'].includes(data.entry?.status), onClick: () => prepare({ rerunId: detail.run.id, configuration: 'current' }) }, L('用当前配置重跑 · 先预览', 'Rerun current · preview'))),
                h('details', null, h('summary', null, L('输入、资源与版本快照', 'Input, resources and version snapshot')), h('pre', { className: 'pa24-json' }, JSON.stringify({ parameters: detail.run.parameters, contract: detail.run.contract, files: detail.run.files, plan: detail.run.plan }, null, 2))),
                detail.attempts?.length > 0 && h('details', null, h('summary', null, L('执行尝试（含自动重试）', 'Execution attempts (including retries)')),
                  detail.attempts.map(attempt => h('p', { key: attempt.number }, L('第 ', 'Attempt ') + attempt.number + L(' 次', '') + ' · ' + date(attempt.startedAt, tz) + (attempt.error ? ' · ' + technicalText(attempt.error) : '')))),
                h('details', null, h('summary', null, L('实际工具调用与回执', 'Actual tool calls and receipts')), h('pre', { className: 'pa24-json' }, JSON.stringify(detail.calls, null, 2))),
                detail.inputs?.length > 0 && h('details', null, h('summary', null, L('输入接纳与采用', 'Input receipt and adoption')),
                  detail.inputs.map(input => h('p', { key: input.message_id }, input.message_id + ' · ' + (!input.accepted ? L('归属未确认', 'Ownership not confirmed')
                    : input.adopted === true ? L('已采用', 'Adopted') : input.adopted === false ? L('已接纳，尚未采用', 'Accepted, not adopted') : L('采用状态暂不可核验', 'Adoption could not be verified'))))),
                detail.reviews?.length > 0 && h('details', null, h('summary', null, L('人工核对记录', 'Human verification history')),
                  !detail.reviewed && h('p', { role: 'alert' }, L('核对后收到新证据，需要重新核对后才能接续。', 'New evidence arrived after verification; review it before continuing.')),
                  h('pre', { className: 'pa24-json' }, JSON.stringify(detail.reviews, null, 2))),
                (detail.run.status === 'needs_reconciliation' || (['failed', 'stopped', 'timed_out'].includes(detail.run.status) && !detail.reviewed && detail.calls.some(call => ['running', 'unknown'].includes(call.status))) || (detail.reviews?.length > 0 && !detail.reviewed)) && h(SkillRunReview, { key: detail.run.id + ':' + detail.fingerprint, detail, binding,
                  onSaved: result => { setDetail(result); setRefresh(n => n + 1); } }),
                detail.native?.length > 0 && h('details', null, h('summary', null, L('子任务与后台作业', 'Subtasks and background jobs')),
                  detail.native.map(item => h('div', { key: item.kind + ':' + item.owner_id + ':' + item.native_id, className: 'pa24-note' },
                    h('p', null, (item.kind === 'job' ? L('后台作业', 'Background job') : L('子任务', 'Subtask')) + ' · ' + item.native_id),
                    h('p', { className: 'pa24-meta' }, L('所属会话：', 'Owner session: ') + item.owner_id),
                    h('p', null, item.end_data ? L('结束状态：', 'Terminal status: ') + (item.end_data.status || item.end_data.stopReason) : L('尚无结束回执', 'No terminal receipt yet')),
                    item.end_data?.detail && h('p', null, item.end_data.detail),
                    item.end_data?.producerReported === false && h('p', { role: 'alert' }, L('生产者未确认结束，需要核对实际状态。', 'The producer has not confirmed termination. Reconciliation is required.')))))),
              deliveryView && h(React.Fragment, null, h('h4', null, L('结果投递与原 Outbox', 'Delivery and original Outbox')), detail.deliveries?.[0]?.kind === 'work_result'
                ? h('div', { className: 'pa24-row' }, deliveryBadge(detail.run.delivery_status), L('补投只重发原结果，接收者不变，业务不会重跑。', 'Retry sends the original result to the same recipient without rerunning the Skill.'))
                : h('p', null, L('当前投递状态：', 'Current delivery status: ') + viaStandIn(detail.run.delivery_status, (detail.deliveries || []).some(row => row.fallback))),
                !(detail.deliveries || []).length && h('p', { className: 'pa24-meta' }, L('尚无投递明细；这不改变执行结果。', 'No delivery records yet; this does not change the execution result.')),
                (detail.deliveries || []).length > 0 && h(PlanDeliveryControls, { key: detail.run.id, detail, binding, onChanged: () => setRefresh(n => n + 1), tz })),
              diagnosticsView && h(React.Fragment, null, h('p', { className: 'pa24-meta' }, L('诊断只生成脱敏预览；确认预览内容后才下载。', 'Diagnostics require a redacted preview before download.')),
                h('button', { type: 'button', onClick: async () => { const id = detail.run.id; try { const result = await rpc('runs.diagnostics', { workspaceBinding: binding, runId: id }); if (alive.current && selectedRun.current === id && result.workspaceBinding === binding) setDiagnostics(result); } catch (failure) { if (alive.current) setError(failure.message); } } }, L('预览脱敏诊断', 'Preview redacted diagnostics')),
                diagnostics && h('div', { className: 'pa24-note' }, h('p', null, technicalText(diagnostics.message)), h('pre', { className: 'pa24-json' }, diagnostics.content), h('button', { type: 'button', onClick: () => saveDownload(diagnostics) }, L('确认下载这份诊断', 'Download this diagnostic preview'))))));
        }

        const validSkillHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
        const shortSkillHash = value => validSkillHash(value) ? value.slice(0, 12) + '…' : '';
        const formatSkillBytes = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1024 / 1024).toFixed(1) + ' MiB';
        const skillPackageTree = files => {
          const root = [];
          for (const file of files) {
            const parts = file.path.split('/');
            let siblings = root, path = '';
            for (let index = 0; index < parts.length; index++) {
              const name = parts[index]; path = path ? path + '/' + name : name;
              if (index === parts.length - 1) { siblings.push({ type: 'file', name, path, file }); break; }
              let folder = siblings.find(node => node.type === 'folder' && node.path === path);
              if (!folder) { folder = { type: 'folder', name, path, children: [] }; siblings.push(folder); }
              siblings = folder.children;
            }
          }
          const sort = nodes => {
            nodes.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, 'en') : a.type === 'folder' ? -1 : 1);
            for (const node of nodes) if (node.children) sort(node.children);
            return nodes;
          };
          return sort(root);
        };

        function SkillPackageBrowser({ data, binding, tz }) {
          const snapshotKey = JSON.stringify([binding, data.id, data.versionId || null, data.fingerprint]);
          const [manifest, setManifest] = React.useState({ status: 'loading', key: snapshotKey });
          const [selectedPath, setSelectedPath] = React.useState(''), [preview, setPreview] = React.useState({ status: 'idle' });
          const [collapsed, setCollapsed] = React.useState(new Set()), [reload, setReload] = React.useState(0), [previewTick, setPreviewTick] = React.useState(0);
          const [copyStatus, setCopyStatus] = React.useState('');
          const manifestEpoch = React.useRef(0), previewEpoch = React.useRef(0), treeRef = React.useRef(null);
          const packageData = manifest.key === snapshotKey && manifest.status === 'ready' ? manifest.data : null;
          const previewKey = JSON.stringify([snapshotKey, selectedPath]);
          const currentPreview = preview.key === previewKey && preview.status === 'ready' ? preview.data : null;
          const matchesSnapshot = (value, expectedHash) => !!value && value.id === data.id && value.workspaceBinding === binding
            && value.source === data.source && value.snapshot === (data.source === 'managed' ? 'immutable-version' : 'current-read')
            && value.fingerprint === data.fingerprint && (value.versionId || null) === (data.versionId || null)
            && validSkillHash(value.packageHash) && (!expectedHash || value.packageHash === expectedHash);
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++manifestEpoch.current;
            const expectedHash = data.packageHash || (manifest.key === snapshotKey ? manifest.data?.packageHash : undefined);
            setManifest({ status: 'loading', key: snapshotKey }); setSelectedPath(''); setPreview({ status: 'idle' }); setCopyStatus(''); setCollapsed(new Set());
            rpc('skills.package-content', { id: data.id, workspaceBinding: binding, fingerprint: data.fingerprint,
              ...(data.versionId ? { versionId: data.versionId } : {}), ...(expectedHash ? { packageHash: expectedHash } : {}) }, abort.signal).then(value => {
              if (epoch !== manifestEpoch.current || abort.signal.aborted) return;
              if (!matchesSnapshot(value, expectedHash) || !Array.isArray(value.files) || !Number.isSafeInteger(value.bytes)
                || value.files.some(file => typeof file.path !== 'string' || !Number.isSafeInteger(file.bytes) || !validSkillHash(file.hash))
                || value.files.reduce((sum, file) => sum + file.bytes, 0) !== value.bytes) throw new Error(L('包清单快照无效，请重新读取。', 'The package manifest snapshot is invalid. Read it again.'));
              setManifest({ status: 'ready', key: snapshotKey, data: value });
              setSelectedPath(value.files.some(file => file.path === 'SKILL.md') ? 'SKILL.md' : value.files[0]?.path || '');
            }).catch(error => { if (epoch === manifestEpoch.current && !abort.signal.aborted) setManifest({ status: 'error', key: snapshotKey, error: error.message }); });
            return () => abort.abort();
          }, [snapshotKey, reload]);
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++previewEpoch.current;
            if (!packageData || !selectedPath) { setPreview({ status: 'idle', key: previewKey }); return () => abort.abort(); }
            const expected = packageData.files.find(file => file.path === selectedPath);
            if (!expected) { setPreview({ status: 'error', key: previewKey, error: L('所选文件不在当前包清单中。', 'The selected file is not in this package manifest.') }); return () => abort.abort(); }
            setPreview({ status: 'loading', key: previewKey }); setCopyStatus('');
            rpc('skills.package-content', { id: data.id, workspaceBinding: binding, fingerprint: data.fingerprint, packageHash: packageData.packageHash,
              ...(data.versionId ? { versionId: data.versionId } : {}), path: selectedPath }, abort.signal).then(value => {
              if (epoch !== previewEpoch.current || abort.signal.aborted) return;
              if (!matchesSnapshot(value, packageData.packageHash) || value.packageBytes !== packageData.bytes || value.path !== selectedPath
                || value.bytes !== expected.bytes || value.hash !== expected.hash || !value.preview || !['text', 'binary', 'invalid-text'].includes(value.preview.kind)
                || typeof value.preview.truncated !== 'boolean' || (value.preview.kind === 'text' ? typeof value.preview.content !== 'string' : value.preview.content !== null)) {
                throw new Error(L('文件与包清单不属于同一快照，请重新读取。', 'The file and manifest do not belong to the same snapshot. Read them again.'));
              }
              setPreview({ status: 'ready', key: previewKey, data: value });
            }).catch(error => { if (epoch === previewEpoch.current && !abort.signal.aborted) setPreview({ status: 'error', key: previewKey, error: error.message }); });
            return () => abort.abort();
          }, [snapshotKey, packageData, selectedPath, previewTick]);
          const toggleFolder = (path, expand) => setCollapsed(previous => {
            const next = new Set(previous), shouldExpand = expand === undefined ? next.has(path) : expand;
            if (shouldExpand) next.delete(path); else next.add(path);
            return next;
          });
          const treeKeyDown = event => {
            const current = event.target.closest('button');
            if (current?.dataset.folderPath && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
              event.preventDefault(); toggleFolder(current.dataset.folderPath, event.key === 'ArrowRight'); return;
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const buttons = [...treeRef.current.querySelectorAll('button')], index = buttons.indexOf(current);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? Math.min(buttons.length - 1, index + 1) : Math.max(0, index - 1);
            event.preventDefault(); buttons[next]?.focus();
          };
          const copyPath = async () => {
            if (!selectedPath) return;
            try { await navigator.clipboard.writeText(selectedPath); setCopyStatus(L('已复制包相对路径。', 'Package-relative path copied.')); }
            catch { setCopyStatus(L('复制失败，请选中路径手工复制。', 'Copy failed. Select the path and copy it manually.')); }
          };
          const selectedFile = packageData?.files.find(file => file.path === selectedPath);
          const renderNodes = nodes => h('ul', null, nodes.map(node => h('li', { key: node.path },
            node.type === 'folder' ? [
              h('button', { key: 'folder', type: 'button', className: 'pa24-package-folder', 'data-folder-path': node.path,
                'aria-expanded': !collapsed.has(node.path), title: node.path, onClick: () => toggleFolder(node.path) },
                icon('chevron', { className: 'pa24-package-chevron', width: 14, height: 14 }), icon('folder', { width: 14, height: 14 }), h('span', { className: 'pa24-package-name' }, node.name)),
              !collapsed.has(node.path) && h(React.Fragment, { key: 'children' }, renderNodes(node.children)),
            ] : h('button', { type: 'button', className: 'pa24-package-file', 'data-file-path': node.path,
              'aria-current': selectedPath === node.path ? 'true' : undefined, title: node.path, onClick: () => setSelectedPath(node.path) },
              icon('note', { width: 14, height: 14 }), h('span', { className: 'pa24-package-name' }, node.name)))));
          return h('section', { className: 'pa24-package-browser', 'aria-label': L('Skill 包内容', 'Skill package content') },
            h('div', { className: 'pa24-row pa24-between' }, h('h4', null, L('包内容 · 只读预览', 'Package content · read-only preview')),
              h('button', { type: 'button', className: 'pa24-quiet', disabled: manifest.status === 'loading', onClick: () => setReload(value => value + 1) }, icon('refresh'), L('重新读取', 'Read again'))),
            manifest.status === 'loading' && h('p', { role: 'status' }, L('正在读取包清单…', 'Reading package manifest…')),
            manifest.status === 'error' && h('div', { role: 'alert', className: 'pa24-error' }, h('p', null, manifest.error), h('button', { type: 'button', onClick: () => setReload(value => value + 1) }, L('读取当前快照', 'Read current snapshot'))),
            packageData && h(React.Fragment, null,
              h('p', { className: 'pa24-package-summary' }, packageData.files.length + L(' 个文件 · ', ' files · ') + formatSkillBytes(packageData.bytes) + ' · SHA-256 ' + shortSkillHash(packageData.packageHash)),
              h('p', { className: 'pa24-meta', title: packageData.packageHash }, packageData.snapshot === 'immutable-version' ? L('不可变版本快照', 'Immutable version snapshot') : L('当前读取快照（非持久版本）', 'Current read snapshot (not a persistent version)'),
                packageData.versionId ? ' · ' + packageData.versionId : '', ' · ' + date(packageData.observedAt, tz)),
              h('div', { className: 'pa24-package-layout' },
                h('div', { className: 'pa24-package-tree', ref: treeRef, 'aria-label': L('包目录树', 'Package directory tree'), onKeyDown: treeKeyDown }, renderNodes(skillPackageTree(packageData.files))),
                h('div', { className: 'pa24-package-preview' },
                  selectedFile && h(React.Fragment, null,
                    h('div', { className: 'pa24-package-file-head' }, h('div', null, h('div', { className: 'pa24-package-path' }, selectedFile.path),
                      h('p', { className: 'pa24-meta', title: selectedFile.hash }, formatSkillBytes(selectedFile.bytes) + ' · SHA-256 ' + shortSkillHash(selectedFile.hash))),
                      h('button', { type: 'button', className: 'pa24-quiet', onClick: copyPath }, L('复制路径', 'Copy path'))),
                    copyStatus && h('p', { role: 'status', className: 'pa24-meta' }, copyStatus)),
                  preview.status === 'loading' && preview.key === previewKey && h('p', { role: 'status' }, L('正在读取文件预览…', 'Reading file preview…')),
                  preview.status === 'error' && preview.key === previewKey && h('div', { role: 'alert', className: 'pa24-error' }, h('p', null, preview.error), h('button', { type: 'button', onClick: () => setPreviewTick(value => value + 1) }, L('重试', 'Retry'))),
                  currentPreview?.preview.kind === 'binary' && h('p', { role: 'status', className: 'pa24-note' }, L('二进制文件，不返回正文预览。可经既有完整 ZIP 下载取得；不会解析或执行。', 'Binary file: no inline content is returned. Use the existing full ZIP download; nothing is parsed or executed.')),
                  currentPreview?.preview.kind === 'invalid-text' && h('p', { role: 'status', className: 'pa24-note' }, L('文本解码失败（不是有效 UTF-8）；不返回正文预览。可经既有完整 ZIP 下载核验；不会解析或执行。', 'Text decoding failed (not valid UTF-8). No inline preview. Use the existing full ZIP to inspect; nothing is parsed or executed.')),
                  currentPreview?.preview.kind === 'text' && h(React.Fragment, null,
                    currentPreview.preview.truncated && h('p', { role: 'status', className: 'pa24-note' }, L('仅显示前 256 KiB；完整内容请经既有完整 ZIP 下载取得。', 'Only the first 256 KiB is shown. Use the existing full ZIP download for complete content.')),
                    currentPreview.bytes === 0 && h('p', { role: 'status', className: 'pa24-meta' }, L('空文件 · 0 B', 'Empty file · 0 B')),
                    h('pre', { className: 'pa24-json', tabIndex: 0, 'aria-label': selectedPath + L(' 正文', ' content') }, currentPreview.preview.content))))),
            h('p', { className: 'pa24-meta' }, L('仅显示包相对路径。阅读清单或正文不会启动模型、执行脚本、安装依赖或写运行缓存。', 'Only package-relative paths are shown. Reading manifests or files does not start models, execute scripts, install dependencies, or write run caches.')));
        }

        function SkillsDetail({ binding, tz, initialSkill }) {
          const [catalog, setCatalog] = React.useState({ status: 'loading' });
          const [selected, setSelected] = React.useState(initialSkill || null), [detail, setDetail] = React.useState({ status: 'idle' });
          const [query, setQuery] = React.useState(''), [source, setSource] = React.useState('all'), [page, setPage] = React.useState(0);
          const [tick, setTick] = React.useState(0), [downloading, setDownloading] = React.useState(false), [downloadError, setDownloadError] = React.useState('');
          const [editor, setEditor] = React.useState(null), [busy, setBusy] = React.useState(false), [feedback, setFeedback] = React.useState('');
          const [version, setVersion] = React.useState(''), [confirmed, setConfirmed] = React.useState(false), [tab, setTab] = React.useState('overview');
          const mutation = React.useRef(null), catalogEpoch = React.useRef(0), detailEpoch = React.useRef(0);
          const alive = React.useRef(true);
          const detailTitle = React.useRef(null), importInput = React.useRef(null);
          React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
          React.useEffect(() => { setSelected(null); setEditor(null); setFeedback(''); setVersion(''); setConfirmed(false); mutation.current = null; }, [binding]);
          React.useEffect(() => { setVersion(''); setConfirmed(false); }, [tick]);
          React.useEffect(() => { if (detail.status === 'ready' && detail.id === selected) detailTitle.current?.focus(); }, [detail, selected]);
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++catalogEpoch.current;
            setCatalog(previous => ({ status: 'loading', data: previous.data?.workspaceBinding === binding ? previous.data : null })); setPage(0); setDownloadError('');
            rpc('skills.catalog', { workspaceBinding: binding }, abort.signal).then(data => {
              if (epoch === catalogEpoch.current && !abort.signal.aborted && data.workspaceBinding === binding) setCatalog({ status: 'ready', data });
            }).catch(error => {
              if (epoch === catalogEpoch.current && !abort.signal.aborted) setCatalog(previous => ({ status: 'error', error: error.message, data: previous.data?.workspaceBinding === binding ? previous.data : null }));
            });
            return () => abort.abort();
          }, [binding, tick]);
          React.useEffect(() => {
            const abort = new AbortController(), epoch = ++detailEpoch.current;
            setDownloadError('');
            if (!selected) { setDetail({ status: 'idle' }); return () => abort.abort(); }
            setDetail({ status: 'loading', id: selected });
            rpc(version ? 'skills.version' : 'skills.inspect', { id: selected, versionId: version, workspaceBinding: binding }, abort.signal).then(value => {
              if (epoch === detailEpoch.current && !abort.signal.aborted && value.workspaceBinding === binding && value.id === selected) setDetail({ status: 'ready', id: selected, data: value });
            }).catch(error => { if (epoch === detailEpoch.current && !abort.signal.aborted) setDetail({ status: 'error', id: selected, error: error.message }); });
            return () => abort.abort();
          }, [selected, binding, tick, version]);
          const selectSkill = id => { setSelected(id); setVersion(''); setConfirmed(false); setDownloadError(''); };
          const typeLabel = type => ({ task: L('智能任务', 'Agent task'), template: L('确定性模板', 'Template'), persona: L('职责', 'Persona'), setup: L('接入向导', 'Setup guide') }[type] || L('待核验', 'Unverified'));
          const sourceLabel = value => value === 'builtin' ? L('内置原件', 'Built-in original') : value === 'managed' ? L('受管 Skill', 'Managed skill') : L('工作区文件', 'Workspace file');
          const managedStatusLabels = { draft: L('草稿', 'Draft'), enabled: L('已启用', 'Enabled'), disabled: L('已禁用', 'Disabled'), deleted: L('已删除', 'Deleted') };
          const data = detail.id === selected && detail.status === 'ready' ? detail.data : null;
          const download = async (full = false) => {
            if (!data) return;
            const epoch = detailEpoch.current;
            setDownloading(true); setDownloadError('');
            try {
              const file = await rpc(full ? 'skills.package' : 'skills.export', { id: data.id, versionId: data.versionId, fingerprint: data.fingerprint, workspaceBinding: binding });
              if (!alive.current || epoch !== detailEpoch.current || file.workspaceBinding !== binding) return;
              const bytes = full ? Uint8Array.from(atob(file.base64), c => c.charCodeAt(0)) : file.content;
              const url = URL.createObjectURL(new Blob([bytes], { type: full ? 'application/zip' : 'text/markdown;charset=utf-8' }));
              const link = document.createElement('a'); link.href = url; link.download = file.filename;
              document.body.append(link); link.click(); link.remove();
              setTimeout(() => URL.revokeObjectURL(url), 0);
            } catch (error) { if (alive.current && epoch === detailEpoch.current) setDownloadError(error.message); }
            finally { if (alive.current) setDownloading(false); }
          };
          const change = async payload => {
            const key = JSON.stringify(payload);
            if (mutation.current?.key !== key) mutation.current = { key, requestId: crypto.randomUUID() };
            setBusy(true); setFeedback('');
            try {
              const result = await rpc('action', { type: 'skill.change', ...payload, requestId: mutation.current.requestId, workspaceBinding: binding });
              if (!alive.current) return;
              mutation.current = null; setEditor(null); setTick(t => t + 1);
              selectSkill('managed:' + result.entry.id);
              setFeedback((result.warnings || []).join('；') || L('已保存。', 'Saved.'));
            } catch (error) { if (alive.current) setFeedback(error.message); }
            finally { if (alive.current) setBusy(false); }
          };
          const seed = description => {
            const metadata = { track: 'agent', tools: [], pa24: { schemaVersion: 1, mode: 'local', parameters: {}, expectedResult: description || L('填写预期结果', 'Describe the expected result'), completionCriteria: L('完成目标并如实列出结果、依据与未完成项。', 'Complete the objective and honestly list outcomes, evidence, and unfinished work.') } };
            return '---\n' + JSON.stringify({ name: 'personal-skill', description: description || L('填写 Skill 用途', 'Describe the skill purpose'), metadata }, null, 2)
              + L('\n---\n\n## 目标\n', '\n---\n\n## Objective\n') + (description || L('填写具体目标。', 'Describe the concrete objective.'))
              + L('\n\n## 执行说明\n根据当次参数完成目标；缺少信息时说明需要补充的内容。\n', '\n\n## Execution\nComplete the objective using the current parameters; explain any missing information that is needed.\n');
          };
          const upload = async file => {
            if (!file) return;
            if (file.size > 8 * 1024 * 1024) { setFeedback(L('上传文件不能超过 8 MiB。', 'Uploads are limited to 8 MiB.')); return; }
            try {
              const base64 = await new Promise((resolve, reject) => {
                const reader = new FileReader(); reader.onerror = () => reject(new Error(L('文件读取失败。', 'Could not read file.')));
                reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(file);
              });
              if (alive.current) await change({ op: 'save', filename: file.name, base64, displayName: file.name.replace(/\.(zip|md)$/i, '') });
            } catch (error) { if (alive.current) setFeedback(error.message); }
          };
          const entries = catalog.data?.workspaceBinding === binding ? catalog.data.entries : [];
          const matches = entries.filter(entry => (source === 'all' || entry.source === source) && [entry.name, entry.internalName, entry.id, entry.description].filter(Boolean).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
          const rows = matches.slice(page * 20, (page + 1) * 20);
          const detailTabs = [['overview', L('概览', 'Overview')], ['versions', L('版本', 'Versions')], ['plans', L('关联计划', 'Linked plans')], ['package', L('包内容', 'Package')], ['instructions', L('指令正文', 'Instructions')]];
          const detailTabKey = (event, index) => {
            if (event.key === 'Enter') { event.preventDefault(); setTab(detailTabs[index][0]); return; }
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? detailTabs.length - 1 : event.key === 'ArrowRight' ? (index + 1) % detailTabs.length : (index + detailTabs.length - 1) % detailTabs.length;
            setTab(detailTabs[next][0]); event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
          };
          return h('div', { className: 'pa24-skills' },
            sectionHead('blocks', L('Skill 管理', 'Skill management'), L('查看内置、工作区与受管 Skill。读取和下载不会执行 Skill。', 'Inspect built-in, workspace and managed skills. Reading and downloading do not execute them.'),
              h('div', { className: 'pa24-row' },
                h('button', { type: 'button', className: 'pa24-primary', disabled: busy, onClick: () => setEditor({ displayName: '', description: '', markdown: seed('') }) }, L('新建 Skill', 'New skill')),
                h('button', { type: 'button', className: 'pa24-quiet', disabled: busy, onClick: () => importInput.current?.click() }, L('导入 Markdown / ZIP', 'Import Markdown / ZIP')),
                h('input', { ref: importInput, type: 'file', accept: '.md,.zip', hidden: true, disabled: busy, onChange: event => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file); } }),
                h('button', { type: 'button', className: 'pa24-quiet', onClick: () => setTick(value => value + 1), disabled: catalog.status === 'loading' }, icon('refresh'), L('刷新目录', 'Refresh catalog'))), 'violet'),
            h('details', { className: 'pa24-skill-help' }, h('summary', null, L('包与版本说明', 'Package and version notes')),
              h('p', { className: 'pa24-note' }, L('文件和内置原件可复制后编辑。草稿保存与启用分开；更新保留旧版本。完整包只包含 Skill 自身文件，不附带工作区配置、计划参数或运行历史。', 'Copy files or built-ins before editing. Saving a draft does not publish it. Earlier versions remain available. Packages contain only skill files.'))),
            feedback && h('p', { role: 'status', className: 'pa24-note' }, feedback),
            editor && h('section', { className: 'pa24-card', 'aria-label': L('Skill 编辑', 'Skill editor') },
              h('h3', null, editor.id ? L('编辑草稿', 'Edit draft') : L('新建草稿', 'New draft')),
              h('label', { className: 'pa24-field' }, L('显示名称', 'Display name'), h('input', { value: editor.displayName, maxLength: 120, onChange: event => setEditor({ ...editor, displayName: event.target.value }) })),
              !editor.id && h('label', { className: 'pa24-field' }, L('用一句话描述用途', 'Describe what this skill should do'), h('textarea', { rows: 3, value: editor.description, onChange: event => setEditor({ ...editor, description: event.target.value }) })),
              !editor.id && h('button', { type: 'button', onClick: () => setEditor({ ...editor, markdown: seed(editor.description) }) }, L('从描述整理草稿', 'Create draft from description')),
              h('p', { className: 'pa24-meta' }, L('在 SKILL.md 中维护指令、参数、预期结果与完成标准。tools 空数组表示不使用工具；需要工具时明确填写名称。保存草稿不会执行。', 'Edit instructions, parameters, expected output and completion criteria. An empty tools list permits no tools. Saving does not execute the skill.')),
              h('label', { className: 'pa24-field' }, 'SKILL.md', h('textarea', { rows: 18, value: editor.markdown, spellCheck: false, onChange: event => setEditor({ ...editor, markdown: event.target.value }) })),
              h('div', { className: 'pa24-row' },
                h('button', { type: 'button', disabled: busy || !editor.displayName.trim(), onClick: () => change({ op: 'save', id: editor.id, expectedRevision: editor.revision, baseVersionId: editor.versionId, displayName: editor.displayName, markdown: editor.markdown }) }, busy ? L('保存中…', 'Saving…') : L('保存草稿', 'Save draft')),
                h('button', { type: 'button', disabled: busy, onClick: () => setEditor(null) }, L('取消编辑', 'Cancel')))),
            catalog.status === 'loading' && !catalog.data && h('p', { role: 'status' }, L('正在读取 Skill 目录…', 'Reading skill catalog…')),
            catalog.status === 'error' && !catalog.data && h('p', { role: 'alert', className: 'pa24-error' }, catalog.error),
            catalog.data && h('div', { className: 'pa24-skill-layout' },
              h('section', { className: 'pa24-card pa24-skill-catalog', 'aria-label': L('Skill 目录', 'Skill catalog') },
                catalog.status === 'loading' && h('p', { role: 'status', className: 'pa24-meta' }, L('正在刷新；当前仍显示上次目录。', 'Refreshing; the previous catalog remains visible.')),
                catalog.status === 'error' && h('div', { role: 'alert', className: 'pa24-error' }, h('p', null, catalog.error), h('p', null, L('读取失败或当前离线；显示 ' + (catalog.data.observedAt || L('未知时间', 'unknown time')) + ' 的上次目录，内容可能不是最新。', 'Read failed or offline. Showing the previous catalog from ' + (catalog.data.observedAt || 'unknown time') + '; it may be stale.'))),
                h('p', { className: 'pa24-meta' }, catalog.data.discovery === 'complete'
                  ? L('当前目录已读取；同名工作区文件仅展示获胜来源。', 'Catalog loaded; only the winning workspace source for each name is shown.')
                  : catalog.data.discovery === 'unavailable' ? L('工作区目录不可用，当前仅展示内置原件。', 'Workspace catalog unavailable; showing built-in originals only.')
                  : L('工作区发现不完整或完整性未知，不能据此判断没有其他 Skill。', 'Workspace discovery is incomplete or unverified; other skills may exist.')),
                catalog.data.discoveryError && h('p', { role: 'alert', className: 'pa24-error' }, technicalText(catalog.data.discoveryError)),
                h('div', { className: 'pa24-skill-filters' },
                  h('label', null, L('搜索 Skill', 'Search skills'), h('input', { type: 'search', value: query, onChange: event => { setQuery(event.target.value); setPage(0); } })),
                  h('label', null, L('来源', 'Source'), h('select', { value: source, onChange: event => { setSource(event.target.value); setPage(0); } },
                    h('option', { value: 'all' }, L('全部', 'All')), h('option', { value: 'builtin' }, sourceLabel('builtin')), h('option', { value: 'project-dsh' }, sourceLabel('project-dsh')), h('option', { value: 'managed' }, sourceLabel('managed'))))),
                h('p', { className: 'pa24-meta' }, L('当前可见 ' + entries.length + ' 项，匹配 ' + matches.length + ' 项', entries.length + ' visible, ' + matches.length + ' matching')),
                !rows.length && h('p', { role: 'status' }, entries.length ? L('没有匹配项', 'No matches') : L('本次未返回目录项', 'No entries returned')),
                h('div', { className: 'pa24-skill-list' }, rows.map(entry => h('button', { type: 'button', key: entry.id, onClick: () => selectSkill(entry.id), 'aria-pressed': selected === entry.id, className: 'pa24-skill-row' },
                  h('span', { className: 'pa24-skill-row-head' },
                    h('span', { className: 'pa24-skill-row-title' }, h('strong', { title: entry.name }, entry.name), entry.internalName && entry.internalName !== entry.name && h('span', { className: 'pa24-skill-row-id', title: entry.internalName }, entry.internalName)),
                    h('span', { className: 'pa24-skill-row-tags' }, h('span', { className: 'pa24-skill-tag' }, sourceLabel(entry.source)), entry.managedStatus && entry.managedStatus !== 'enabled'
                      ? h('span', { className: 'pa24-skill-tag' }, managedStatusLabels[entry.managedStatus] || entry.managedStatus)
                      : entry.type && h('span', { className: 'pa24-skill-tag' }, typeLabel(entry.type)))),
                  h('span', { className: 'pa24-skill-row-desc' }, entry.description || L('尚无说明', 'No description')),
                  entry.status === 'error' && h('span', { className: 'pa24-skill-row-error' }, entry.error || L('待修正', 'Needs correction'))))),
                matches.length > 20 && h('div', { className: 'pa24-row pa24-skill-pagination' },
                  h('button', { type: 'button', disabled: page === 0, onClick: () => setPage(page - 1) }, L('上一页', 'Previous')),
                  h('span', null, (page + 1) + ' / ' + Math.ceil(matches.length / 20)),
                  h('button', { type: 'button', disabled: (page + 1) * 20 >= matches.length, onClick: () => setPage(page + 1) }, L('下一页', 'Next')))),
              h('section', { className: 'pa24-card pa24-skill-detail', 'aria-label': L('Skill 详情', 'Skill details') },
                !selected && empty('blocks', 'violet', L('选择一个 Skill', 'Select a skill'), L('从左侧目录查看概览、版本、关联计划和真实包内容；选择本身不会执行。', 'Select an item to inspect its overview, versions, linked plans and real package content. Selection does not execute it.')),
                selected && h(React.Fragment, null,
                  h('button', { type: 'button', onClick: () => selectSkill(null), className: 'pa24-quiet' }, L('返回 Skill 目录', 'Back to skill catalog')),
                  detail.status === 'loading' && h('p', { role: 'status' }, L('正在读取详情…', 'Reading details…')),
                  detail.status === 'error' && h('p', { role: 'alert', className: 'pa24-error' }, detail.error),
                  data && h('div', null,
                    h('h3', { ref: detailTitle, tabIndex: -1 }, data.name),
                    h('p', { className: 'pa24-meta' }, data.internalName || data.name), h('p', null, data.description),
                    data.entry?.status === 'deleted' && h('p', { role: 'status', className: 'pa24-note' }, L('此 Skill 已删除。版本、结果与运行历史仍可查阅；不能再编辑、启用或开始新运行。', 'This skill is deleted. Versions, results and run history remain accessible; editing, publishing and new runs are unavailable.')),
                    h('div', { className: 'pa24-row pa24-skill-actions' },
                      h('button', { type: 'button', disabled: busy || data.entry?.status === 'deleted', onClick: () => change({ op: 'save', copyFrom: data.id, versionId: data.versionId, fingerprint: data.fingerprint, displayName: (data.name + L(' 副本', ' copy')).slice(0, 120) }) }, L('复制为个人 Skill', 'Copy as personal skill')),
                      data.type === 'template' && h('button', { type: 'button', disabled: busy || data.entry?.status === 'deleted', onClick: () => change({ op: 'save', copyFrom: data.id, versionId: data.versionId, fingerprint: data.fingerprint, intelligentCopy: true, displayName: (data.name + L(' 智能副本', ' agent copy')).slice(0, 120) }) }, L('生成智能副本草稿', 'Create agent copy draft')),
                      h('button', { type: 'button', disabled: downloading, onClick: () => download(false) }, icon('note'), downloading ? L('准备下载…', 'Preparing download…') : L('下载指令 Markdown', 'Download instruction Markdown')),
                      h('button', { type: 'button', disabled: downloading, onClick: () => download(true) }, L('下载完整 ZIP 包', 'Download full ZIP package'))),
                    downloadError && h('p', { role: 'alert', className: 'pa24-error' }, downloadError),
                    h('div', { className: 'pa24-tabs pa24-skill-tabs', role: 'tablist', 'aria-label': L('Skill 详情视图', 'Skill detail views') }, detailTabs.map(([value, label], index) => h('button', {
                      key: value, id: 'pa24-skill-tab-' + value, type: 'button', role: 'tab', 'aria-selected': tab === value, 'aria-controls': 'pa24-skill-panel', tabIndex: tab === value ? 0 : -1,
                      className: tab === value ? 'pa24-filter-active' : 'pa24-quiet', onClick: () => setTab(value), onKeyDown: event => detailTabKey(event, index),
                    }, label))),
                    h('section', { id: 'pa24-skill-panel', role: 'tabpanel', 'aria-labelledby': 'pa24-skill-tab-' + tab },
                      tab === 'overview' && h(React.Fragment, null,
                        fields([[L('来源', 'Source'), sourceLabel(data.source)], [L('类型', 'Type'), typeLabel(data.type)], [L('执行轨', 'Track'), data.track], [L('内容指纹（非版本号）', 'Content fingerprint (not a version)'), data.fingerprint]]),
                        h('h4', null, L('运行范围与限制', 'Execution scope and restrictions')),
                        data.restrictions.map((text, index) => h('p', { className: 'pa24-meta', key: index }, text)),
                        data.verification && h('p', { className: 'pa24-meta' }, L('当前版本：运行 ' + data.verification.runs + ' 次，试运行 ' + data.verification.trials + ' 次，执行回合完成 ' + data.verification.completed + ' 次；业务完成请核对结果。', 'Current version: ' + data.verification.runs + ' runs, ' + data.verification.trials + ' trials, ' + data.verification.completed + ' completed executions; inspect results for business completion.')),
                        data.metadata?.pa24?.dependencies && h('details', null, h('summary', null, L('声明的运行依赖', 'Declared dependencies')), h('pre', { className: 'pa24-json' }, JSON.stringify(data.metadata.pa24.dependencies, null, 2))),
                        h('details', null, h('summary', null, L('声明与参数', 'Declared metadata')), h('pre', { className: 'pa24-json' }, JSON.stringify(data.metadata, null, 2))),
                        data.entry && h(SkillRunControls, { key: data.id + ':' + data.versionId, data, binding })),
                      tab === 'versions' && (data.entry ? h('section', { className: 'pa24-note' },
                        h('h4', null, L('版本与草稿', 'Versions and draft')),
                        fields([[L('状态', 'Status'), managedStatusLabels[data.entry.status] || data.entry.status], [L('修订', 'Revision'), String(data.entry.revision)], [L('当前启用版本', 'Published version'), data.entry.active_version || L('尚未启用', 'Unpublished')]]),
                        h('label', { className: 'pa24-field' }, L('查看版本', 'View version'), h('select', { value: version || data.entry.draft_version, onChange: event => { setVersion(event.target.value); setConfirmed(false); } },
                          data.versions.map(row => h('option', { key: row.id, value: row.id }, row.id.slice(0, 8) + ' · ' + (row.validation_error ? L('待修正', 'Invalid') : L('已保存', 'Saved')))))),
                        h('div', { className: 'pa24-row' },
                          h('button', { type: 'button', disabled: busy || data.entry.status === 'deleted', onClick: () => setEditor({ id: data.id, revision: data.entry.revision, versionId: data.versionId, displayName: data.name, markdown: data.markdown }) }, L('编辑此内容为新草稿', 'Edit as new draft')),
                          h('button', { type: 'button', disabled: busy || data.entry.status === 'deleted', onClick: () => change({ op: 'disable', id: data.id, expectedRevision: data.entry.revision }) }, L('禁用并暂停关联计划', 'Disable and pause plans'))),
                        h('label', { className: 'pa24-field' }, h('input', { type: 'checkbox', checked: confirmed, onChange: event => setConfirmed(event.target.checked) }), L('已核对本版本内容、权限声明和关联计划；启用只影响后续运行。', 'I reviewed this version, permissions and linked plans. Publishing affects future runs.')),
                        h('div', { className: 'pa24-row' },
                          h('button', { type: 'button', disabled: busy || data.entry.status === 'deleted' || !confirmed || data.restrictions.length > 0, onClick: () => change({ op: version && version !== data.entry.draft_version ? 'rollback' : 'publish', id: data.id, expectedRevision: data.entry.revision, versionId: data.versionId, confirm: true }) }, L('启用所选版本', 'Publish selected version')),
                          h('button', { type: 'button', disabled: busy || data.entry.status === 'deleted' || !confirmed || data.plansError || (data.plans || []).some(p => p.status !== 'stopped'), onClick: () => change({ op: 'delete', id: data.id, expectedRevision: data.entry.revision }) }, L('删除 Skill，保留历史', 'Delete skill, keep history'))))
                        : h('p', { className: 'pa24-note' }, L('此来源只有当前读取快照，没有受管持久版本。可复制为个人 Skill 后建立版本历史。', 'This source has only a current read snapshot, without managed persistent versions. Copy it as a personal skill to create version history.'))),
                      tab === 'plans' && h(React.Fragment, null,
                        h('h4', null, L('关联计划', 'Linked plans')),
                        h('p', { className: 'pa24-meta' }, data.source === 'managed' ? L('计划绑定稳定身份，修改显示名称不改变关联。', 'Plans bind to a stable identity; changing the display name preserves links.') : L('文件与内置项的既有计划按名称绑定。', 'Existing file and built-in plans bind by name.')),
                        data.plansError ? h('p', { role: 'alert', className: 'pa24-error' }, data.plansError) : data.plans?.length
                          ? data.plans.map(plan => h('p', { key: plan.id }, plan.kind + ' · ' + plan.id + ' · ' + plan.status)) : h('p', null, L('没有按此名称绑定的计划', 'No plans bound to this name'))),
                      tab === 'package' && h(SkillPackageBrowser, { key: JSON.stringify([binding, data.id, data.versionId || null, data.fingerprint, tick]), data, binding, tz }),
                      tab === 'instructions' && h(React.Fragment, null,
                        h('h4', null, L('指令正文', 'Instructions')), h('pre', { className: 'pa24-json' }, data.content),
                        data.type === 'template' && h('p', { className: 'pa24-note' }, L('确定性模板不调用模型。自由修改业务行为请先生成智能副本；智能副本更灵活，实际运行会产生模型用量，工具须另行声明。', 'Deterministic templates do not call a model. Create an agent copy to change behavior; running it uses model tokens and requires explicit tool declarations.')))))))));
        }

        // 卡片注册表：tier 为纯函数（角标聚合复用同一结果）；label 可覆盖状态词。
        const CARDS = [
          {
            id: 'skills', cat: 'work', tone: 'violet', icon: 'blocks', title: ['Skill 管理', 'Skill management'], sub: ['能力、版本与手工运行', 'Capabilities, versions and manual runs'], action: ['查看 Skill', 'Browse skills'],
            tier: () => 'unchecked',
            body: () => h('p', { className: 'pa24-meta' }, L('创建与导入 Skill、管理版本和关联计划，预览并执行任务，查看实际结果。', 'Create and import skills, manage versions and linked plans, preview and run tasks, and inspect actual results.')),
            detail: helpers => h(SkillsDetail, { key: helpers.state.workspaceBinding, binding: helpers.state.workspaceBinding ?? null, tz: helpers.tz, initialSkill: helpers.detailPreset?.value?.skillId }),
          },
          {
            id: 'work', cat: 'work', tone: 'blue', icon: 'tasks', title: ['待办', 'Todos'], sub: ['原平台业务工作与截止', 'Platform tasks and deadlines'], action: ['查看待办', 'View todos'],
            tier: ({ extra }) => extra.todos?.counts ? extra.todos.complete ? 'ok' : 'warn' : 'unchecked',
            body: ({ extra }) => {
              const data = extra.todos;
              return data?.counts ? h('div', null, capKpi([[data.counts.overdue, L('逾期', 'Overdue')], [data.counts.today, L('今日到期', 'Due today')], [data.counts.open, L('未完成', 'Open')]]),
                h('p', { className: 'pa24-meta' }, data.complete ? L('已保存的完整来源观察', 'Saved complete source observations') : L('来源未完整核验，以上为当前可展示计数', 'Sources incomplete; counts reflect available observations')))
                : h('p', { className: 'pa24-meta' }, extra._errors?.todos || L('正在读取待办…', 'Reading todos…'));
            },
            detail: helpers => h(TodoDetail, { key: helpers.state.workspaceBinding, ...helpers }),
          },
          {
            id: 'activity', cat: 'work', tone: 'blue', icon: 'history', title: ['运行记录', 'Run history'], sub: ['执行 · 投递 · 助理交办', 'Execution · delivery · work items'], action: ['查看运行档案', 'Open run history'],
            tier: ({ extra }) => extra._errors?.runs ? 'error' : !extra.runs?.observedAt || extra.runs.empty ? 'unchecked' : extra.runs.unresolved || extra.runs.unresolved_events || extra.runs.waiting_work || extra.runs.failed_work ? 'warn' : 'ok',
            label: ({ extra }) => !extra._errors?.runs && extra.runs?.empty ? L('暂无档案', 'No history') : null,
            body: ({ extra }) => {
              const summary = extra.runs;
              if (summary?.empty) return h('div', null, h('p', null, L('暂无运行档案', 'No run history yet')), h('p', { className: 'pa24-meta' }, L('这是中性空状态，不代表异常或健康检查通过。', 'Neutral empty state; neither an error nor a health pass.')));
              return summary?.observedAt ? h('div', null, capKpi([[summary.runs24, L('24 小时运行', '24h runs')], [summary.failed24, L('24 小时执行失败', '24h execution failures')], [summary.delivery_failed24, L('24 小时投递失败', '24h delivery failures')]]),
                capLine(L('24 小时投递待核对', '24h delivery unknown'), summary.delivery_unknown24 ?? 0), capLine(L('全量需处理运行', 'All unresolved runs'), summary.unresolved), capLine(L('全量待处理事件', 'All unresolved events'), summary.unresolved_events),
                capLine(L('待我处理交办', 'Work awaiting you'), summary.waiting_work), capLine(L('异常交办', 'Failed work'), summary.failed_work))
                : h('p', { className: 'pa24-meta' }, extra._errors?.runs || L('正在读取完整统计…', 'Reading complete statistics…'));
            },
            detail: helpers => h(React.Fragment, { key: helpers.state.workspaceBinding },
              h(DesktopHistory, { helpers }), h(RunHistoryDetail, helpers)),
          },
          {
            id: 'reminders', cat: 'work', tone: 'amber', icon: 'calendar', title: ['日程', 'Calendar'], sub: ['今日安排 · 多日历与原生提醒', 'Today · calendars and native reminders'], action: ['查看日程', 'View calendar'],
            tier: ({ extra }) => Array.isArray(extra.calendar?.sources) ? extra.calendar.complete ? 'ok' : 'warn' : 'unchecked',
            body: ({ extra, tz }) => {
              const data = Array.isArray(extra.calendar?.sources) ? extra.calendar : null;
              const ongoing = data?.next && Date.parse(data.next.start) <= Date.now() && Date.parse(data.next.end) > Date.now(), nextRange = data?.next ? calendarRange(data.next, tz) : null;
              return h('div', null, capLine(L('今日日程', 'Today’s events'), data ? data.count + (data.complete ? L(' 项（完整观察）', ' (complete observations)') : L(' 项（当前可展示）', ' (currently available)')) : extra._errors?.calendar || L('读取中…', 'Loading…')),
                capLine(ongoing ? L('进行中', 'In progress') : L('下一场', 'Next event'), data?.next ? data.next.summary + ' · ' + nextRange.detail + ' · ' + nextRange.zone : data?.complete ? L('当前筛选无下一场', 'No next event in this filter') : L('当前可展示结果无下一场', 'No next event in available observations')),
                data && capLine(L('已知冲突', 'Known conflicts'), data.conflicts.length + L(' 处', '')),
                data && capLine(L('查询完整性', 'Query completeness'), data.complete ? L('保存的完整观察', 'Saved complete observations') : L('范围不完整', 'Incomplete coverage')));
            },
            detail: helpers => h(CalendarDetail, { key: helpers.state.workspaceBinding, ...helpers }),
          },
          {
            id: 'review', cat: 'knowledge', tone: 'danger', icon: 'pen', title: ['手写审核', 'Handwriting review'], sub: ['会议资料、手写原稿与候选行动', 'Meetings, handwritten notes and actions'], action: ['打开审核', 'Open review'],
            tier: ({ extra }) => (extra.review ? (extra.review.count > 0 ? 'warn' : 'ok') : 'unchecked'),
            label: ({ extra }) => (extra.review && extra.review.count > 0 ? L('待审 ' + extra.review.count, extra.review.count + ' to review') : null),
            body: ({ extra }) => (extra.review && extra.review.count > 0
              ? h('div', null, capKpi([[String(extra.review.count), L('待处理', 'To review')], [String(extra.review.counts?.returned ?? 0), L('已退回', 'Returned')], [String(extra.review.counts?.needs_rereview ?? 0), L('需重审', 'Needs review')], [String(extra.review.counts?.verificationUnknown ?? 0), L('核验未知', 'Unverified')]]), h('p', { className: 'pa24-meta' }, L('批准/退回在飞书审核卡上完成', 'Approve/return happens on the Feishu review card')))
              : h('p', { className: 'pa24-meta' }, L('在这里核对资料或查看已审核的候选行动。', 'Review materials and check actions from approved notes.'))),
            detail: helpers => (helpers.workspace ? h(ReviewView, { key: helpers.state.workspaceBinding, workspace: helpers.workspace, binding: helpers.state.workspaceBinding, offline: helpers.offline, openRobot: helpers.openRobot }) : empty('pen', 'blue', L('尚未绑定工作区', 'No workspace bound'), L('在接入与设置的「工作区与配置」绑定工作区后，手写审核队列会显示在这里。', 'Bind a workspace via Workspace & config under Connections & setup and the review queue will show up here.'))),
          },
          {
            id: 'memory', cat: 'knowledge', tone: 'violet', icon: 'memory', title: ['结构化记忆', 'Structured memory'], sub: ['偏好 · 事实 · 项目背景', 'Preferences · facts · project background'], action: ['检索记忆', 'Search memories'],
            tier: ({ state }) => (state.workspace ? 'ok' : 'missing'),
            body: ({ extra }) => (extra.memory ? capLine(L('已保存', 'Stored'), extra.memory.total + L(' 条', '')) : h('p', { className: 'pa24-meta' }, L('读取中…', 'Loading…'))),
            detail: helpers => (helpers.workspace ? h(MemoryView, { key: helpers.state.workspaceBinding + helpers.workspace.path, workspace: helpers.workspace, binding: helpers.state.workspaceBinding, openRobot: helpers.openRobot }) : empty('memory', 'violet', L('尚未绑定工作区', 'No workspace bound'), L('绑定工作区后，记忆会按确认状态显示在这里。', 'Once a workspace is bound, memories show up here with their confirmation status.'))),
          },
          {
            id: 'digest', cat: 'work', tone: 'green', icon: 'calendarClock', title: ['定时任务', 'Scheduled tasks'], sub: ['时间 + Skill · 晨报与复盘预设', 'Time + skill · digest presets'], action: ['管理定时任务', 'Manage plans'],
            tier: ({ extra }) => extra._errors?.plans ? 'error' : extra.plans?.total === undefined || extra.plans.total === 0 ? 'unchecked' : extra.plans.blocked || extra.plans.timingError ? 'warn' : 'ok',
            label: ({ extra }) => extra.plans?.total === 0 ? L('暂无计划', 'No plans') : undefined,
            body: ({ extra, tz }) => {
              const plans = extra.plans;
              if (plans?.total === 0) return h('p', { className: 'pa24-meta' }, L('暂无计划；可新建或选择预设。', 'No plans yet. Create one or choose a preset.'));
              return plans?.total !== undefined ? h('div', null, capKpi([[plans.enabled, L('启用', 'Enabled')], [plans.paused, L('暂停', 'Paused')], [plans.blocked, L('需处理', 'Needs attention')]]),
                capLine(L('下次运行', 'Next run'), plans.next ? plans.next.title + ' · ' + date(plans.next.at, plans.next.timeZone || tz) : L('暂无已核验触发时间', 'No verified occurrence')))
                : h('p', { className: 'pa24-meta' }, extra._errors?.plans || L('正在读取计划统计…', 'Reading plan statistics…'));
            },
            detail: helpers => h(TaskPlansDetail, { key: helpers.state.workspaceBinding, ...helpers }),
          },
          {
            id: 'feishu', cat: 'setup', tone: 'green', icon: 'plug', title: ['飞书', 'Feishu'], sub: ['私聊交办 · 发件与审核卡', 'Private requests · outbound & review cards'], action: ['接入详情', 'Access details'],
            tier: ({ state, config }) => {
              if (config?.mode !== 'feishu') return 'unchecked';
              if (!state.transport?.connected) return 'warn';
              const check = state.diagnostics;
              if (!check?.auth) return 'unchecked';
              const rows = [check.auth, ...(check.resources ?? [])];
              if (rows.some(row => ['error', 'mismatch'].includes(row.state))) return 'error';
              if (rows.some(row => row.state === 'missing')) return 'warn';
              if (rows.some(row => row.state !== 'ok')) return 'unchecked';
              return 'ok';
            },
            body: ({ state }) => h('div', null,
              capLine(L('消息通道', 'Messaging'), state.transport && state.transport.connected ? L('长连接已启动', 'Connected') : L('未启动', 'Not started')),
              capLine(L('账号登录', 'Account sign-in'), state.diagnostics && state.diagnostics.auth ? (state.diagnostics.auth.state === 'ok' ? L('有效', 'Valid') : state.diagnostics.auth.message) : L('尚未检查', 'Not checked'))),
            detail: helpers => h(React.Fragment, null,
              h(FeishuSetup, { key: helpers.state.workspaceBinding, helpers }), h(FeishuDetail, helpers)),
          },
          {
            id: 'weixin', cat: 'setup', tone: 'green', icon: 'chat', title: ['微信 ClawBot', 'WeChat ClawBot'],
            sub: ['本人私聊 · 文字交办与常用计划', 'Private text requests and common plans'], action: ['绑定与核对', 'Binding & verification'],
            tier: ({ state }) => !state.weixin?.binding ? 'unchecked' : state.weixin.phase === 'polling' ? state.weixin.verified ? 'ok' : 'warn' : state.weixin.phase === 'stopped' ? 'unchecked' : 'error',
            body: ({ state }) => h('div', null, capLine(L('微信入口', 'WeChat entry'), weixinPhase(state.weixin?.phase || 'unbound')), capLine(L('未结投递', 'Unsettled deliveries'), String(state.weixin?.impact?.deliveries.length || 0))),
            detail: helpers => h(WeixinDetail, { key: helpers.state.workspaceBinding, state: helpers.state, tz: helpers.tz }),
          },
          {
            id: 'wecom', cat: 'setup', tone: 'amber', icon: 'bot', title: ['企业微信', 'WeCom'], sub: ['日程/待办第二渠道 · 单向推送', 'Second channel for calendar/todo · one-way push'], action: ['接入详情', 'Access details'],
            tier: ({ state }) => {
              const config = state.workspace ? state.workspace.config : null;
              if (!wecomChannelsOn(config) || !state.wecom) return 'unchecked';
              if (state.wecom.cli?.state !== 'ok' || state.wecom.identity?.state !== 'ok') return 'error';
              const states = (state.wecom.services || []).map(s => s.state);
              if (states.includes('error') || states.includes('unavailable')) return 'error';
              if (states.some(s => ['unauthorized', 'expired'].includes(s))) return 'warn';
              if (states.some(s => s === 'unverified')) return 'unchecked';
              return 'ok';
            },
            label: ({ state }) => {
              const services = state.wecom ? state.wecom.services || [] : [];
              const bad = services.find(s => ['unauthorized', 'expired'].includes(s.state));
              return bad ? (bad.state === 'expired' ? L('已过期', 'Expired') : L('未授权', 'Unauthorized')) : null;
            },
            body: ({ state, config }) => h('div', null,
                capLine(L('启用渠道', 'Channels'), wecomChannelsOn(config) ? L('已启用', 'Enabled') : L('未启用', 'Not enabled')),
                capLine(L('上次检查', 'Last check'), state.wecom ? date(state.wecom.checkedAt, tzOf(state)) : L('尚未检查', 'Not checked'))),
            detail: helpers => h(WecomView, helpers),
          },
          {
            id: 'qwennote', cat: 'setup', tone: 'amber', icon: 'note', title: ['QwenNote 听记', 'QwenNote minutes'], sub: ['录音卡转写 · 纪要 · 速记', 'Recorder transcripts · minutes · quick notes'], action: ['接入详情', 'Access details'],
            tier: ({ state, extra }) => {
              if (!qwennoteConfigured(state.workspace ? state.workspace.config : null)) return 'missing';
              if (extra.minutes?.lastRead) return extra.minutes.mounted && extra.minutes.lastRead.state === 'succeeded' && extra.minutes.lastRead.recording_id ? 'ok' : 'warn';
              const cap = extra.health?.capabilities?.find(row => row.id === 'qwennote-channel');
              if (!cap) return 'unchecked';
              return ['warn', 'error'].includes(cap.state) ? cap.state : 'unchecked';
            },
            label: ({ state, extra }) => !qwennoteConfigured(state.workspace ? state.workspace.config : null) ? L('待配置', 'Not configured') : extra.minutes?.lastRead ? minutesReadLabel(extra.minutes.lastRead) : L('读取未验证', 'Read unverified'),
            body: ({ extra }) => {
              const cap = extra.health?.capabilities?.find(row => row.id === 'qwennote-channel');
              return h('div', null,
                capLine(L('放行结论', 'Allowance'), cap ? knownText(cap.message) || L('请核对通道状态', 'Check channel status') : L('尚未检查', 'Not checked')),
                capLine(L('最近实际调用', 'Latest actual call'), extra.minutes?.lastRead ? date(extra.minutes.lastRead.read_at) : L('尚无回执', 'No receipt yet')),
                nextStrip(L('本人完成授权后，仍需在本地对话实际读取资料；工具挂载不代表可读。', 'After browser authorization, verify a real read in local chat. Mounted tools do not prove readability.')));
            },
            detail: helpers => h(MinutesDetail, helpers),
          },
          {
            // F22：知识库落库转正——已配置按诊断行定档，未配置保持「未检查或
            // 未启用」档（可选能力不催办，与占位期进度口径一致）。
            id: 'wiki', cat: 'setup', tone: 'blue', icon: 'folder', title: ['飞书知识库', 'Feishu wiki'], sub: ['备忘/待审文档落库节点', 'Where memos and pending docs land'], action: ['查看详情', 'Access details'],
            tier: ({ state, config }) => (!config || !config.wikiNodeToken ? 'unchecked' : resourceTierOf(wikiResource(state))),
            label: ({ state, config }) => (!config || !config.wikiNodeToken ? L('未配置（可选）', 'Not configured (optional)') : null),
            body: ({ state, config }) => {
              const row = wikiResource(state);
              return h('div', null,
                capLine(L('节点 token', 'Node token'), config && config.wikiNodeToken
                  ? h('span', { className: 'pa24-ellip', title: config.wikiNodeToken }, config.wikiNodeToken)
                  : L('未配置——备忘与待审文档回退文档目录', 'Not set — memos and pending docs fall back to the docs folder')),
                capLine(L('可读性', 'Readability'), row ? row.message : L('尚未检查', 'Not checked')));
            },
            detail: helpers => h(WikiDetail, helpers),
          },
          {
            id: 'workspace', cat: 'setup', tone: 'blue', icon: 'folder', title: ['工作区与配置', 'Workspace & config'], sub: ['绑定 · 切换 · 生效配置 · 健康预算', 'Bind · switch · effective config · health'], action: ['管理工作区', 'Manage workspace'],
            tier: ({ state }) => (state.workspace ? 'ok' : 'missing'),
            body: ({ state, config }) => (state.workspace
              ? h('div', null,
                capLine(L('当前目录', 'Directory'), h('span', { className: 'pa24-ellip', title: state.workspace.path }, state.workspace.path)),
                capLine(L('模式 / 存储', 'Mode / storage'), modeLabel(config) + ' / ' + (config && config.storage === 'postgres' ? 'PostgreSQL' : 'SQLite')))
              : h('p', { className: 'pa24-meta' }, L('尚未绑定工作区——点开本卡选择并绑定。', 'No workspace bound yet — open this card to pick and bind one.'))),
            detail: helpers => h(WorkspaceDetail, { key: helpers.state.workspaceBinding || helpers.state.setupToken || helpers.state.setupState, helpers }),
          },
          {
            id: 'healthcheck', cat: 'ops', tone: 'blue', icon: 'shield', title: ['全应用健康检查', 'Full-app health check'], sub: ['一键全量检查与总体结论', 'One-click full check & verdict'], action: ['全量报告', 'Full report'],
            tier: helpers => healthAggregate(helpers).tier,
            body: helpers => {
              const a = healthAggregate(helpers);
              const last = lastActiveCheck(helpers.state);
              const pending = a.warn + a.error;
              // F34: 口径单位明确化——数字是「检查项」，tab 角标是「卡片」；
              // 未跑主动检查时说明当前结论来自静态聚合，消除「有数字却说未检查」的矛盾。
              return h('div', null,
                capKpi([[String(a.ok), L('正常', 'OK')], [String(a.warn), L('待核验', 'Needs review')], [String(a.error), L('需要处理', 'Needs attention')]]),
                h('p', { className: 'pa24-meta', style: { marginTop: 6 } }, last ? L('最近主动检查 ' + date(last.toISOString(), helpers.tz) + '；以下数字按检查项计', 'Last active check ' + date(last.toISOString(), helpers.tz) + '; counts below are per check item') : L('尚未执行主动检查；以上为就绪与能力健康的静态聚合，按检查项计', 'No active check yet; the counts above are the passive readiness/capability aggregate, per check item')),
                pending > 0 && nextStrip(L('共 ' + (a.ok + a.warn + a.error) + ' 项检查：待核验 ' + a.warn + ' · 需要处理 ' + a.error + '——打开全量报告查看处理建议。', (a.ok + a.warn + a.error) + ' checks total: ' + a.warn + ' need review · ' + a.error + ' need attention — open the full report for next steps.')));
            },
            quick: helpers => helpers.button('refresh', helpers.busy ? L('检查中…', 'Checking…') : L('一键全量检查', 'Run full check'), () => helpers.run(helpers.runFullCheck), { disabled: helpers.busy }),
            detail: helpers => h(HealthReportDetail, { key: 'healthcheck', helpers }),
          },
          {
            id: 'storage', cat: 'ops', tone: 'blue', icon: 'folder', title: ['账本与备份', 'Ledger & backup'], sub: ['业务状态唯一权威', 'The single source of business truth'], action: ['运行与备份', 'Readiness and backup'],
            tier: ({ state }) => readinessTier(state, ['postgres', 'workspace']),
            body: ({ state }) => {
              const rows = (state.readiness?.items || []).filter(i => ['postgres', 'workspace'].includes(i.id));
              return h('div', null, rows.length ? rows.map(r => capLine(r.id === 'postgres' ? L('业务账本', 'Ledger') : L('工作区', 'Workspace'), r.state === 'ok' ? L('正常', 'OK') : r.message)) : h('p', { className: 'pa24-meta' }, L('读取中…', 'Loading…')));
            },
            detail: helpers => h(BackupDetail, { ...helpers, key: helpers.state.workspaceBinding }),
          },
          {
            id: 'config', cat: 'setup', tone: 'blue', icon: 'code', title: ['参数配置', 'Configuration'], sub: ['身份、资源与运行偏好', 'Identity, resources & preferences'], action: ['打开表单', 'Open form'],
            tier: ({ state }) => (state.workspace?.configError ? 'warn' : 'ok'),
            body: ({ config, state }) => (config ? h('div', null,
              capLine(L('模式', 'Mode'), modeLabel(config)),
              capLine(L('渠道', 'Channels'), [config.calendarChannel, config.todoChannel, config.notifyChannel].map(v => (v === 'wecom' ? L('企微', 'WeCom') : L('飞书', 'Feishu'))).join(' / ')),
              capLine(L('存储', 'Storage'), config.storage === 'postgres' ? 'PostgreSQL' : 'SQLite'),
              state.workspace?.configError && h('p', { className: 'pa24-meta', style: { color: 'var(--pa-danger)' } }, state.workspace.configError))
              : h('p', { className: 'pa24-meta' }, L('尚未绑定工作区', 'No workspace bound'))),
            detail: helpers => h(ConfigFormDetail, { key: helpers.state.workspaceBinding, helpers }),
          },
          {
            id: 'budget', cat: 'ops', tone: 'green', icon: 'pulse', title: ['模型与预算', 'Models & budget'], sub: ['实际模型 · 持久用量 · 限额', 'Actual models · durable usage · limits'], action: ['查看预算', 'View budget'],
            tier: ({ extra }) => extra._errors?.budget ? 'error' : !extra.budget?.status ? 'unchecked' : extra.budget.status === 'ok' ? 'ok' : 'warn',
            body: ({ extra }) => extra._errors?.budget ? h('p', { className: 'pa24-meta' }, L('用量读取失败，请打开重试。', 'Usage could not be read; open to retry.')) : extra.budget?.config
              ? h('div', null, capLine(L('本周期请求', 'Requests this period'), extra.budget.requests), capLine(L('Token', 'Tokens'), budgetValue(extra.budget.tokens)), capLine(L('估算费用', 'Estimated cost'), budgetValue(extra.budget.estimatedCost) + ' ' + extra.budget.currency), extra.budget.waiting?.length > 0 && nextStrip(extra.budget.waiting.length + L(' 项运行等待预算处理', ' runs need budget action')))
              : h('p', { className: 'pa24-meta' }, L('尚未读取持久用量', 'Durable usage not read')),
            detail: helpers => h(BudgetDetail, { key: helpers.state.workspaceBinding, helpers }),
          },
        ];
        const CARD_ORDER = ['skills', 'work', 'reminders', 'digest', 'activity', 'review', 'memory', 'feishu', 'weixin', 'wecom', 'qwennote', 'wiki', 'workspace', 'config', 'healthcheck', 'budget', 'storage'];
        CARDS.sort((a, b) => CARD_ORDER.indexOf(a.id) - CARD_ORDER.indexOf(b.id));
        const ACCESS_CARD_IDS = new Set(['feishu', 'weixin', 'wecom', 'qwennote', 'wiki']);

        // 二级详情：全应用健康检查——聚合结论＋运行就绪＋能力健康报告。
        function HealthReportDetail({ helpers }) {
          const { state } = helpers;
          const a = healthAggregate(helpers);
          const last = lastActiveCheck(state);
          const nextSteps = [...new Set((state.diagnostics?.nextSteps ?? []).map(technicalText)), ...wecomNextSteps(state.wecom)];
          return h('div', null,
            h(ConnectionEvidence, { state, openRepair: helpers.openRepair }),
            sectionHead('shield', null, L('聚合运行就绪、能力健康与消息通道的总体结论；一键全量检查会对飞书（及启用的企微渠道）发起只读平台探测。', 'An aggregated verdict over readiness, capability health, and messaging; the one-click full check runs read-only probes against Feishu (and any enabled WeCom channel).'),
              h('div', { className: 'pa24-row' }, helpers.button('refresh', helpers.busy ? L('检查中…', 'Checking…') : L('一键全量检查', 'Run full check'), () => helpers.run(helpers.runFullCheck), { disabled: helpers.busy, className: 'pa24-primary' })), 'blue'),
            h('section', { className: 'pa24-card' },
              h('div', { className: 'pa24-stats' }, [
                ['check', 'blue', L('正常', 'OK'), a.ok, L('各域健康', 'healthy domains')],
                ['clock', 'amber', L('待核验', 'Needs review'), a.warn, L('有处理建议', 'has next steps')],
                ['alert', 'danger', L('需要处理', 'Needs attention'), a.error, L('阻断对应能力', 'blocks its capability')],
              ].map(([name, tone, label, value, hint]) =>
                h('div', { key: label, className: 'pa24-stat' }, tile(name, tone), h('div', null, h('div', { className: 'pa24-stat-label' }, label), h('strong', null, value), h('small', null, hint))))),
              h('p', { className: 'pa24-meta' }, last ? L('最近主动检查：' + date(last.toISOString(), helpers.tz), 'Last active check: ' + date(last.toISOString(), helpers.tz)) : L('尚未执行主动检查——点击右上方按钮开始（只读，不创建平台对象）。', 'No active check yet — click the button above to start (read-only, creates no platform objects).'))),
            h(ReadinessDetail, { state }),
            h(HealthBlock, { data: helpers.extra.health }),
            nextSteps.length > 0 && h('details', null, h('summary', null, L('处理建议', 'Next steps')), nextSteps.map((step, i) => h('div', { key: i, className: 'pa24-note' }, step))));
        }

        // F33/P60: 参数配置表单——七组配置（F36 增密钥组）。保存＝workspace.config-update
        // （服务端校验→AGENTS.md 唯一 json 块替换→重载）；失败保留输入并显示
        // 字段级错误。storage/version/密钥引用名不在表单（白名单在服务端强制）。
        function SourceSettings({ helpers, domain = null, onApplied, onVerified, onDirtyChange, compact = false }) {
          const binding = helpers.state.workspaceBinding;
          const [data, setData] = React.useState(null), [draft, setDraft] = React.useState(null), [baseline, setBaseline] = React.useState(null);
          const [busy, setBusy] = React.useState(false), [feedback, setFeedback] = React.useState(null), [failure, setFailure] = React.useState(null);
          const epoch = React.useRef(0), currentBinding = React.useRef(binding); currentBinding.current = binding;
          const read = async owner => {
            const value = await rpc('sources', { workspaceBinding: owner });
            if (value.workspaceBinding !== owner || !value.config || !Array.isArray(value.config.entries) || !Array.isArray(value.entries) || typeof value.configHash !== 'string') throw new Error(L('来源响应或工作区不匹配，请重新读取。', 'Source response or workspace mismatch. Read again.'));
            return value;
          };
          const load = async (adopt = false) => {
            const request = ++epoch.current, owner = binding;
            try {
              const value = await read(owner);
              if (request !== epoch.current || owner !== currentBinding.current) return;
              setData(value); setFailure(null);
              if (adopt) { setDraft(JSON.parse(JSON.stringify(value.config))); setBaseline({ config: JSON.stringify(value.config), hash: value.configHash }); }
            } catch (error) { if (request === epoch.current && owner === currentBinding.current) setFailure(error.message || String(error)); }
          };
          React.useEffect(() => { load(true); return () => { epoch.current++; }; }, [binding]);
          const domainView = value => !domain ? value : { entries: value.entries.filter(row => row.domain === domain), defaults: { [domain]: value.defaults[domain] }, mappings: value.mappings.filter(row => row.domain === domain), ...(domain === 'calendar' ? { meetingDurationMinutes: value.meetingDurationMinutes } : {}) };
          const edited = Boolean(draft && JSON.stringify(domainView(draft)) !== (baseline ? JSON.stringify(domainView(JSON.parse(baseline.config))) : ''));
          const dirty = edited || !!data?.legacy;
          const submitted = draft && { ...draft,
            entries: draft.entries.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]))),
            mappings: draft.mappings.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]))) };
          const impact = useConfigurationImpact(binding, submitted ? { sources: submitted } : {}, [], dirty);
          React.useEffect(() => { onDirtyChange?.(edited); }, [edited, onDirtyChange]);
          const update = patch => { setDraft(value => ({ ...value, ...patch })); setFeedback(null); };
          const edit = (id, patch) => { setDraft(value => ({ ...value, entries: value.entries.map(row => row.id === id ? { ...row, ...patch } : row) })); setFeedback(null); };
          const input = (label, value, change, props = {}) => h('label', { className: 'pa24-field' }, label,
            h('input', { value, onChange: event => change(event.target.value), ...props }));
          const select = (label, value, change, options) => h('label', { className: 'pa24-field' }, label,
            h('select', { value, onChange: event => change(event.target.value) }, options.map(([key, title]) => h('option', { key, value: key }, title))));
          const platformLabel = value => value === 'wecom' ? L('企业微信', 'WeCom') : L('飞书', 'Feishu');
          const domainLabel = value => value === 'calendar' ? L('日历', 'Calendar') : L('待办', 'Todo');
          const capabilityLabel = value => ({ allowed: L('当前范围允许，实际结果看回执', 'Allowed in current scope; result needs receipt'), attemptable: L('可按明确授权尝试，写权限待核验', 'May attempt an authorized request; write permission unverified'), denied: L('无权', 'Denied'), adapter_unavailable: L('接入方式待完善', 'Adapter unavailable'), unknown: L('待核验', 'Unverified') })[value] || L('待核验', 'Unverified');
          const add = domain => {
            const id = 'source-' + crypto.randomUUID();
            update({ entries: [...draft.entries, { id, domain, platform: 'feishu', name: '', purpose: 'personal', ownerId: helpers.config?.ownerOpenId || '', resourceKind: domain === 'calendar' ? 'calendar' : 'tasklist', resourceId: '', filter: 'all', access: 'readwrite', enabled: true }] });
          };
          const remove = id => update({ entries: draft.entries.filter(row => row.id !== id), mappings: draft.mappings.filter(row => row.sourceId !== id),
            defaults: Object.fromEntries(Object.entries(draft.defaults).map(([kind, value]) => [kind, value === id ? null : value])) });
          const run = async action => {
            setBusy(true); setFeedback(null);
            try { await action(); }
            catch (error) {
              if (binding !== currentBinding.current) return;
              const evidence = error.evidence;
              setFeedback(evidence?.state === 'saved_not_applied'
                ? { ok: false, state: 'saved_not_applied', savedHash: evidence.savedHash, activeHash: evidence.activeHash, message: L('已保存未生效。', 'Saved but not active. ') + (error.message || String(error)) }
                : { ok: false, message: error.message || String(error) });
            }
            finally { if (binding === currentBinding.current) setBusy(false); }
          };
          const check = id => run(async () => {
            const owner = binding;
            await rpc('action', { type: 'source.check', sourceId: id, workspaceBinding: owner });
            const verified = domain === 'todo' ? await rpc('action', { type: 'todos.verify', sourceId: id, workspaceBinding: owner }) : null;
            if (verified && verified.workspaceBinding !== owner) throw new Error(L('工作区已切换，请重新核验。', 'Workspace changed. Verify again.'));
            await load(false);
            if (owner === currentBinding.current) {
              onVerified?.(verified);
              setFeedback({ ok: true, message: domain === 'todo'
                ? L('只读检查与待办范围核验已结束；请按实际身份、能力和缺失范围继续处理。', 'Access check and todo scope verification finished. Review actual identity, capabilities, and any missing scope.')
                : L('只读检查已结束，请查看该来源的身份、能力和核验时间。', 'Read-only check finished; inspect identity, capabilities and time below.') });
            }
          });
          const save = () => run(async () => {
            const owner = binding, request = ++epoch.current;
            let updated;
            try { updated = await rpc('action', { type: 'workspace.config-update', workspaceBinding: owner, config: { sources: submitted }, expectedSourcesHash: baseline.hash, expectedImpactVersion: impact.data?.version }); }
            catch (error) { impact.refresh(); throw error; }
            const expectedHash = updated?.workspace?.sourceHash;
            const applied = await read(owner);
            const evidence = await rpc('workspace.evidence', { workspaceBinding: owner });
            if (request !== epoch.current || owner !== currentBinding.current) return;
            const matches = JSON.stringify(applied.config) === JSON.stringify(submitted);
            const evidenceMatches = !!expectedHash && evidence.savedHash === expectedHash && evidence.activeHash === expectedHash;
            if (!matches || evidence.state !== 'applied' || !evidenceMatches) {
              setData(applied);
              setFeedback({ ok: false, state: 'saved_not_applied', savedHash: evidence.savedHash, activeHash: evidence.activeHash,
                message: L('来源已保存未生效；草稿和当前默认保持不变，请到工作区与配置核对。', 'Sources are saved but not active. Your draft and current defaults are preserved; check Workspace & config.') });
              return;
            }
            setData(applied); setDraft(JSON.parse(JSON.stringify(applied.config)));
            setBaseline({ config: JSON.stringify(applied.config), hash: applied.configHash });
            setFeedback({ ok: true, message: L('来源已保存、重载并重新读取确认；新登记或变更的范围仍需核验。', 'Sources were saved, reloaded, and confirmed by a fresh read. New or changed scopes still require verification.') });
            onApplied?.(applied);
            await helpers.refresh().catch(() => {});
          });
          const visibleEntries = draft ? draft.entries.filter(row => !domain || row.domain === domain) : [];
          const visibleMappings = draft ? draft.mappings.filter(row => !domain || row.domain === domain) : [];
          const editableDomains = domain ? [domain] : ['calendar', 'todo'];
          return h('section', { id: domain ? `pa24-${domain}-sources-editor` : 'pa24-sources', tabIndex: -1, className: 'pa24-card pa24-sources' },
            sectionHead(domain === 'todo' ? 'tasks' : 'calendar', domain ? domainLabel(domain) + L('来源', ' sources') : L('日历与待办来源', 'Calendar & todo sources'), L('登记需要查询和使用的资源。默认来源仅用于创建；查询覆盖全部启用来源。', 'Register the resources you use. Defaults select creation targets; queries cover all enabled sources.')),
            !compact && h('p', { className: 'pa24-helper' }, domain === 'todo'
              ? L('默认写入与核验状态是独立事实。旧默认即使停用、只读或失权也保留并显示阻断，不自动改投；既有对象和计划不改绑。', 'Default write targets and verification are independent. Disabled, read-only, or unauthorized defaults remain visibly blocked; existing objects and plans are not rebound.')
              : L('日历和待办均按已登记来源查询与办理。创建时使用明确指定或唯一匹配的来源；修改、完成和取消沿原对象办理。', 'Calendars and todos use registered sources. Creation uses the explicitly selected or uniquely matched source; changes, completion and cancellation retain the original object.')),
            failure && h('div', { role: 'alert', className: 'pa24-error' }, failure, h('button', { type: 'button', onClick: () => load(!draft) }, L('重试读取', 'Retry'))),
            !draft && !failure && h('p', { role: 'status' }, L('正在读取来源…', 'Loading sources…')),
            draft && h('fieldset', { disabled: busy, style: { border: 0, padding: 0, margin: 0, minWidth: 0 } },
              data.legacy && h('p', { className: 'pa24-helper' }, compact ? L('原配置的来源尚未保存，请核对身份和资源。', 'Sources from the prior configuration are unsaved. Check identity and resources.') : L('已按原配置准备迁移候选。保存保留旧对象和关联，不创建远端日历或待办。身份与真实资源请逐项检查。', 'Migration candidates preserve existing objects and links without creating remote resources. Check identity and resources individually.')),
              h('div', { className: 'pa24-actions' }, editableDomains.map(kind => h('button', { key: kind, type: 'button', onClick: () => add(kind) }, kind === 'calendar' ? L('添加日历来源', 'Add calendar') : L('添加待办来源', 'Add todo source')))),
              domain === 'todo' && h('p', { className: 'pa24-helper' }, L('登记仅表示准备使用。保存后由本人完成平台授权，再执行只读检查和待办范围核验；未核验来源不进入成功聚合或写入。', 'Registration only records intended use. After saving, the owner authorizes the platform, then runs read-only and todo-scope verification. Unverified sources do not enter successful aggregation or writes.')),
              visibleEntries.length === 0 && h('p', { className: 'pa24-helper' }, L('尚未登记来源；保存空列表会移除原登记，不恢复旧默认。', 'No sources registered. Saving this empty list removes registrations and keeps defaults empty.')),
              visibleEntries.map(source => {
                const saved = data.entries.find(row => row.id === source.id), active = saved || source, evidence = saved?.evidence;
                const unchanged = saved && JSON.stringify(Object.fromEntries(Object.keys(source).map(key => [key, saved[key]]))) === JSON.stringify(source);
                const isDefault = data.config.defaults[source.domain] === source.id, isDraftDefault = draft.defaults[source.domain] === source.id, create = evidence?.capabilities?.create;
                const defaultState = !isDefault ? null : !active.enabled ? L('默认写入保留；来源已停用，后续写入阻断。', 'Default retained; the source is disabled and writes are blocked.')
                  : active.access !== 'readwrite' ? L('默认写入保留；声明为只读，后续写入阻断。', 'Default retained; declared read-only access blocks writes.')
                  : !unchanged ? L('默认写入以已生效配置为准；当前只是未保存草稿。', 'The active default is unchanged; this is only a draft.')
                  : !evidence ? L('默认写入保留；尚未核验，写入前必须完成检查。', 'Default retained; verification is required before writing.')
                  : evidence.state === 'failed' || ['denied', 'unknown', 'adapter_unavailable'].includes(create) ? L('默认写入保留；当前失权或能力未核验，后续写入阻断。', 'Default retained; lost or unverified capability blocks writes.')
                  : create === 'attemptable' ? L('默认写入保留；可按明确授权尝试，写权限尚未证实。', 'Default retained; an authorized create may be attempted, but write permission is unproven.') : null;
                return h('article', { key: source.id, className: 'pa24-job' },
                  h('div', { className: 'pa24-row pa24-between' }, h('h3', null, domainLabel(source.domain), ' · ', source.name || L('新来源', 'New source')), h('div', { className: 'pa24-row' },
                    isDefault && badge(L('默认写入', 'Default write'), 'blue'), isDraftDefault && !isDefault && badge(L('草稿写入目标', 'Draft write target'), 'neutral'))),
                  h('div', { className: 'pa24-source-fields' },
                    input(L('来源名称', 'Name'), source.name, name => edit(source.id, { name })),
                    select(L('平台', 'Platform'), source.platform, platform => edit(source.id, { platform, ownerId: platform === 'feishu' ? helpers.config?.ownerOpenId || '' : '', resourceKind: platform === 'wecom' ? 'authorized_scope' : source.domain === 'calendar' ? 'calendar' : 'tasklist', resourceId: platform === 'wecom' ? 'authorized' : '' }), [['feishu', platformLabel('feishu')], ['wecom', platformLabel('wecom')]]),
                    select(L('用途', 'Purpose'), source.purpose, purpose => edit(source.id, { purpose, filter: purpose !== 'personal' ? source.domain === 'calendar' ? 'involved' : 'responsible' : source.filter }), [['personal', L('个人', 'Personal')], ['company', L('公司', 'Company')], ['project', L('项目', 'Project')]]),
                    select(L('使用范围', 'Access requested'), source.access, access => edit(source.id, { access }), [['read', L('只读', 'Read')], ['readwrite', L('读取与写入', 'Read & write')]]),
                    input(L('授权本人标识', 'Authorized owner ID'), source.ownerId, ownerId => edit(source.id, { ownerId }), { placeholder: L('检查后核对实际身份', 'Verify with the access check') }),
                    select(L('资源类型', 'Resource kind'), source.resourceKind, resourceKind => edit(source.id, { resourceKind, resourceId: resourceKind === 'authorized_scope' ? 'authorized' : '' }), [[source.domain === 'calendar' ? 'calendar' : 'tasklist', source.domain === 'calendar' ? L('具体日历', 'Calendar container') : L('具体待办清单', 'Task list')], ['authorized_scope', L('当前授权范围', 'Authorized scope')]]),
                    input(L('资源标识', 'Resource ID'), source.resourceId, resourceId => edit(source.id, { resourceId }), { readOnly: source.resourceKind === 'authorized_scope' }),
                    select(domain === 'todo' ? L('默认角色', 'Default role') : L('默认筛选', 'Default filter'), source.filter, filter => edit(source.id, { filter }), source.domain === 'calendar'
                      ? [['all', sourceRoleLabel('all')], ['involved', sourceRoleLabel('involved')]]
                      : ['all', 'responsible', 'following', 'assigned', 'creator'].map(value => [value, sourceRoleLabel(value)]))),
                  defaultState && h('p', { className: 'pa24-warning' }, defaultState),
                  source.resourceKind === 'authorized_scope' && h('p', { className: 'pa24-meta' }, L('这是当前账号的授权范围，并非独立日历或清单。', 'This is the account’s authorized scope, not a separate calendar or list.')),
                  h('div', { className: 'pa24-actions' },
                    h('label', { className: 'pa24-check' }, h('input', { type: 'checkbox', checked: source.enabled, onChange: event => edit(source.id, { enabled: event.target.checked }) }), L('启用来源', 'Enable source')),
                    h('button', { type: 'button', disabled: !unchanged || !source.enabled, onClick: () => check(source.id) }, domain === 'todo' ? evidence?.state === 'failed' ? L('重试检查并核验', 'Retry check & verify') : L('检查并核验待办', 'Check & verify todo') : L('只读检查', 'Check access')),
                    h('button', { type: 'button', onClick: () => remove(source.id) }, L('移除登记', 'Remove registration'))),
                  !unchanged && h('p', { className: 'pa24-meta' }, L('有未保存修改；先保存来源再检查。', 'Save the source before checking changes.')),
                  compact ? h('div', { className: 'pa24-source-capabilities' },
                    h('p', { className: 'pa24-meta' }, [
                      [L('读取', 'Read'), 'read'], [L('创建', 'Create'), 'create'], [L('修改', 'Update'), 'update'], [source.domain === 'calendar' ? L('取消', 'Cancel') : L('完成', 'Complete'), 'cancel'],
                    ].map(([name, key]) => name + '：' + (unchanged ? ({ allowed: L('当前范围允许', 'Allowed in scope'), attemptable: L('授权后可尝试，未验证可写', 'Authorized attempt; write access unverified'), denied: L('无权', 'Denied'), adapter_unavailable: L('接入待完善', 'Adapter unavailable') })[evidence?.capabilities?.[key]] || L('未核验', 'Unverified') : L('待重新核验', 'Recheck required'))).join(' · ')),
                    (!evidence || !unchanged || evidence.state === 'failed') && h('p', { className: evidence?.state === 'failed' ? 'pa24-error' : 'pa24-meta' }, evidence?.state === 'failed' && unchanged ? technicalText(evidence.message) : L('保存后授权并检查；登记不代表可用。', 'Save, authorize and check; registration alone does not prove access.')),
                    h('button', { type: 'button', className: 'pa24-quiet', onClick: () => helpers.openCard(source.domain === 'calendar' ? 'reminders' : 'work') }, L('前往来源详情', 'Open source details')))
                  : evidence && unchanged ? h('div', { className: evidence.state === 'failed' ? 'pa24-error' : 'pa24-helper' },
                    h('p', null, technicalText(evidence.message)),
                    fields([[L('实际身份', 'Verified identity'), evidence.identity ? evidence.identity.ownerId + ' · ' + evidence.identity.authority : L('未核验', 'Unverified')],
                      [L('实际资源', 'Resolved resource'), evidence.resource?.id || L('待解析', 'Unresolved')], [L('读取', 'Read'), capabilityLabel(evidence.capabilities?.read)], [L('创建', 'Create'), capabilityLabel(evidence.capabilities?.create)],
                      [L('修改', 'Update'), capabilityLabel(evidence.capabilities?.update)], [L('取消／完成', 'Cancel / complete'), capabilityLabel(evidence.capabilities?.cancel)], [L('最近核验', 'Checked at'), date(evidence.checkedAt, helpers.tz)]]))
                    : h('p', { className: 'pa24-meta' }, L('待核验；登记本身不授予平台权限。保存后由本人授权，再检查实际身份、资源与能力。', 'Unverified; registration grants no access. After saving, the owner authorizes before identity, resource, and capability checks.')));
              }),
              h('h3', null, domain === 'todo' ? L('默认写入目标', 'Default write target') : L('默认创建与会议时长', 'Creation defaults & meeting duration')),
              h('div', { className: 'pa24-source-fields' }, ...editableDomains.map(kind => select(kind === 'todo' && domain === 'todo' ? L('新待办默认写入', 'New todo write target') : domainLabel(kind) + L('默认来源', ' default'), draft.defaults[kind] || '', value => update({ defaults: { ...draft.defaults, [kind]: value || null } }), [['', L('每次明确目标', 'Ask each time')], ...draft.entries.filter(row => row.domain === kind).map(row => [row.id, row.name || row.id])])),
                (!domain || domain === 'calendar') && input(L('默认会议时长（分钟，留空则补问）', 'Meeting duration (minutes; blank to ask)'), draft.meetingDurationMinutes ?? '', value => update({ meetingDurationMinutes: value === '' ? null : Number(value) }), { type: 'number', min: 1, max: 1440 })),
              h('h3', null, L('公司／项目对应关系', 'Company / project mappings')),
              visibleMappings.map(mapping => {
                const index = draft.mappings.indexOf(mapping);
                return h('div', { key: index, className: 'pa24-source-fields' },
                  select(L('领域', 'Domain'), mapping.domain, kind => update({ mappings: draft.mappings.map((row, i) => i === index ? { ...row, domain: kind, sourceId: '' } : row) }), editableDomains.map(kind => [kind, domainLabel(kind)])),
                  select(L('对应类型', 'Mapping type'), mapping.kind, kind => update({ mappings: draft.mappings.map((row, i) => i === index ? { ...row, kind } : row) }), [['company', L('公司', 'Company')], ['project', L('项目', 'Project')]]),
                  input(L('公司或项目名称', 'Company or project name'), mapping.name, name => update({ mappings: draft.mappings.map((row, i) => i === index ? { ...row, name } : row) })),
                  select(L('写入来源', 'Write target'), mapping.sourceId, sourceId => update({ mappings: draft.mappings.map((row, i) => i === index ? { ...row, sourceId } : row) }), [['', L('请选择', 'Choose')], ...draft.entries.filter(row => row.domain === mapping.domain).map(row => [row.id, row.name || row.id])]),
                  h('button', { type: 'button', onClick: () => update({ mappings: draft.mappings.filter((_row, i) => i !== index) }) }, L('移除对应关系', 'Remove mapping')));
              }),
              h('button', { type: 'button', onClick: () => update({ mappings: [...draft.mappings, { domain: domain || 'calendar', kind: 'project', name: '', sourceId: '' }] }) }, L('添加对应关系', 'Add mapping')),
              !compact && h('p', { className: 'pa24-meta' }, L('明确来源优先于对应关系和默认值。移除登记保留远端对象与历史；未保存的修改不生效。', 'Explicit sources override mappings and defaults. Removing a registration preserves remote objects and history; unsaved edits do not apply.')),
              h('div', { className: 'pa24-source-save' },
                h(ConfigurationImpact, { impact }),
                h('button', { type: 'button', className: 'pa24-primary', disabled: !dirty || !impact.ready, onClick: save }, busy ? L('处理中…', 'Working…') : L('保存来源并重载', 'Save & reload sources')),
                h('button', { type: 'button', className: 'pa24-quiet', disabled: !dirty, onClick: () => { setFeedback(null); void load(true); } }, L('重置来源', 'Reset sources')),
                feedback && h('div', { role: feedback.ok ? 'status' : 'alert', className: feedback.ok ? 'pa24-helper' : 'pa24-error' }, h('p', null, feedback.message),
                  !compact && feedback.state === 'saved_not_applied' && h('p', { className: 'pa24-meta' }, L(`saved_not_applied · 源文件版本 ${feedback.savedHash || '无法读取'} · 生效版本 ${feedback.activeHash || '无法读取'}`, `saved_not_applied · Saved version ${feedback.savedHash || 'Unavailable'} · Active version ${feedback.activeHash || 'Unavailable'}`))),
                dirty && h('p', { className: 'pa24-meta' }, L('来源修改通过此按钮单独保存。', 'Save source changes with this button.')))));
        }

        function SourceSettingsDrawer({ helpers, domain, onClose, onApplied, onVerified }) {
          const [dirty, setDirty] = React.useState(false), dialogRef = React.useRef(null), returnFocus = React.useRef(null);
          const dirtyRef = React.useRef(dirty), closeRef = React.useRef(onClose); dirtyRef.current = dirty; closeRef.current = onClose;
          const requestClose = () => { if (!dirtyRef.current || window.confirm(L('来源配置有未保存修改，确定放弃吗？', 'Discard unsaved source changes?'))) closeRef.current(); };
          React.useEffect(() => {
            const node = dialogRef.current; returnFocus.current = document.activeElement;
            const focusable = () => [...node.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]')];
            node.querySelector('[data-drawer-title]')?.focus();
            const keydown = event => {
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); requestClose(); return; }
              if (event.key !== 'Tab') return;
              const items = focusable(), first = items[0], last = items.at(-1), active = document.activeElement;
              if (!first) { event.preventDefault(); node.focus(); return; }
              if (!node.contains(active)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); return; }
              if (event.shiftKey && (active === first || active === node || active.hasAttribute('data-drawer-title'))) { event.preventDefault(); last.focus(); }
              else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
            };
            document.addEventListener('keydown', keydown, true);
            return () => { document.removeEventListener('keydown', keydown, true); if (returnFocus.current?.isConnected) returnFocus.current.focus(); };
          }, []);
          const titleId = `pa24-${domain}-sources-title`;
          return h('div', { className: 'pa24-drawer-backdrop', onMouseDown: event => { if (event.target === event.currentTarget) requestClose(); } },
            h('section', { ref: dialogRef, className: 'pa24-source-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabIndex: -1 },
              h('header', { className: 'pa24-drawer-header' }, h('div', null, h('h2', { id: titleId, tabIndex: -1, 'data-drawer-title': true }, domain === 'todo' ? L('待办来源与范围', 'Todo sources & scope') : L('日历来源与范围', 'Calendar sources & scope')),
                h('p', { className: 'pa24-meta' }, L('先保存草稿，再读取生效配置；登记不扩大授权。', 'Save the draft, then confirm active configuration. Registration does not grant access.'))),
                h('button', { type: 'button', className: 'pa24-quiet', 'aria-label': L('关闭来源配置', 'Close source settings'), onClick: requestClose }, icon('close'))),
              h('div', { className: 'pa24-drawer-body' }, h(SourceSettings, { helpers, domain, onApplied, onVerified, onDirtyChange: setDirty }))));
        }

        function useConfigurationImpact(binding, config, secretKeys = [], enabled = true) {
          const signature = JSON.stringify({ config, secretKeys: [...secretKeys].sort() });
          const changed = enabled && (Object.keys(config).length > 0 || secretKeys.length > 0);
          const [view, setView] = React.useState(null), [tick, setTick] = React.useState(0);
          React.useEffect(() => {
            if (!changed) return;
            const abort = new AbortController();
            setView(null);
            void rpc('workspace.config-impact', { workspaceBinding: binding, ...JSON.parse(signature) }, abort.signal)
              .then(data => {
                if (data?.workspaceBinding !== binding || !data.version) throw new Error(L('配置影响读取失败，请重试。', 'Unable to read change impacts. Retry.'));
                if (!abort.signal.aborted) setView({ binding, signature, data });
              }).catch(error => { if (!abort.signal.aborted) setView({ binding, signature, error: error.originalMessage || error.message }); });
            return () => abort.abort();
          }, [binding, signature, changed, tick]);
          const current = view?.binding === binding && view?.signature === signature ? view : null;
          return { ...(current || {}), pending: changed && !current, ready: !changed || !!current?.data, refresh: () => setTick(value => value + 1) };
        }

        function ConfigurationImpact({ impact }) {
          if (impact.pending) return h('p', { role: 'status', className: 'pa24-meta' }, L('正在核对本次修改…', 'Checking this change…'));
          if (impact.error) return h('div', { role: 'alert', className: 'pa24-row pa24-error', title: impact.error }, configMessage(impact.error),
            impact.field && h('button', { type: 'button', onClick: () => focusConfigField(impact.field) }, L('定位字段', 'Go to field')),
            h('button', { type: 'button', onClick: impact.refresh }, L('重新核对', 'Check again')));
          const data = impact.data, kinds = data?.kinds;
          if (!kinds || !data.pendingSavedChanges && !Object.values(kinds).some(Boolean)) return null;
          const count = key => Number.isFinite(data.impacts?.[key]) ? data.impacts[key] : L('未核验', 'Unverified');
          return h('div', { className: 'pa24-example', role: 'status', style: { flex: '1 1 100%' }, 'aria-label': L('本次修改的影响', 'Impact of this change') },
            data.pendingSavedChanges && h('p', null, L('此前已保存但未生效的配置也将一起应用，请核对本次影响。', 'Previously saved changes are not active yet and will also be applied. Review the combined impact.')),
            kinds.identity && h('p', null, L(`身份变更前需核对：进行中交办 ${count('work')} 项、待发或未知投递 ${count('outbox')} 条、待审 ${count('reviews')} 份。已有归属和阻断规则继续适用。`, `Before an identity change, review active work: ${count('work')}; pending/unknown deliveries: ${count('outbox')}; pending reviews: ${count('reviews')}. Existing ownership and blockers still apply.`)),
            kinds.identity && data.activeWork && h('p', null, L('仍有未结束的工作或运行，请先完成或停止。', 'Unfinished work or runs remain. Complete or stop them first.')),
            kinds.targets && h('p', null, L('新的请求使用修改后的渠道、来源或落点；已有对象、已固定的计划和待发保留原目标。更改默认通知时，未固定位置的旧简报会改投，企微只发文字。变更的来源需重新核验，具体受影响数量尚未核验。', 'New requests use the changed channel, source or destination. Existing objects, fixed plans and pending deliveries retain their targets. Changing the notification channel reroutes older briefs without a fixed destination. WeCom sends text only. Changed sources need verification; the affected count is unverified.')),
            !!data.legacyDelivery?.length && h('p', null, L('受影响的旧计划：', 'Affected legacy plans: '), data.legacyDelivery.map(row => row.title).join(L('、', ', '))),
            kinds.postgres && h('p', null, data.storage === 'postgres'
              ? L('当前使用 PostgreSQL。活跃连接变化需按原流程重新绑定，本次保存不会热切换或迁移数据。', 'PostgreSQL is active. Connection changes require rebinding through the existing procedure; saving does not hot-swap or migrate data.')
              : L('当前使用 SQLite。保存 PG 凭据仅作后续准备，不切换账本或迁移数据。', 'SQLite is active. PG credentials are saved for later use; the ledger and data stay in place.')));
        }

        function ConfigurationEvidence({ state, concise = false, revision, compact = false }) {
          const binding = state.workspaceBinding, [view, setView] = React.useState({ data: null, error: '' }), [tick, setTick] = React.useState(0);
          React.useEffect(() => { let live = true; setView({ data: null, error: '' });
            void rpc('workspace.evidence', { workspaceBinding: binding }).then(data => { if (live) setView({ data, error: '' }); }).catch(error => { if (live) setView({ data: null, error: error.message }); });
            return () => { live = false; };
          }, [binding, state.workspace?.sourceHash, tick, revision]);
          const evidenceState = view.data?.activeHash === state.workspace?.sourceHash ? view.data?.state : 'unknown';
          const status = { applied: L('已保存并生效', 'Saved and active'), saved_not_applied: L('已保存未生效，当前仍使用旧配置', 'Saved but not active; prior configuration is still in use'), source_error: L('读取失败，当前仍使用旧配置', 'Read failed; prior configuration is still in use') }[evidenceState] || L('配置状态待核验', 'Configuration state unverified');
          const refresh = h('button', { type: 'button', className: 'pa24-quiet', onClick: () => setTick(value => value + 1) }, icon('refresh'), L('读取配置状态', 'Read configuration status'));
          if (compact) return h('div', { className: 'pa24-row pa24-between pa24-settings-state' },
            h('div', { role: view.error || view.data?.error ? 'alert' : 'status' },
              view.error ? technicalText(view.error) : view.data ? status : L('正在读取配置状态…', 'Reading configuration status…'),
              view.data?.error && h('p', null, technicalText(view.data.error))), refresh);
          return h('section', { className: 'pa24-card' }, sectionHead('folder', concise ? L('配置状态', 'Configuration status') : L('配置来源与生效', 'Saved and active configuration'), null, refresh),
            view.error && h('p', { className: 'pa24-error', role: 'alert' }, view.error), !view.data && !view.error && h('p', { role: 'status' }, L('正在读取配置来源…', 'Reading configuration source…')),
            view.data && h('div', null, concise ? h('p', { role: 'status' }, status) : fields([
              [L('当前状态', 'State'), status],
              [L('源文件版本', 'Saved version'), view.data.savedHash?.slice(0, 16) || L('无法读取', 'Unavailable')], [L('生效版本', 'Active version'), view.data.activeHash?.slice(0, 16)],
              [L('生效时间', 'Loaded at'), date(view.data.loadedAt, tzOf(state))], [L('进行中交办', 'Active work'), view.data.impacts?.work], [L('待发或未知投递', 'Pending or unknown deliveries'), view.data.impacts?.outbox], [L('待审版本', 'Pending reviews'), view.data.impacts?.reviews], [L('保留的定时任务', 'Retained plans'), view.data.impacts?.plans],
            ]), view.data.error && h('p', { role: 'alert', className: 'pa24-error' }, view.data.error), !concise && h('p', { className: 'pa24-meta' }, view.data.message)));
        }

        const preferencePages = {
          basic: ['日常偏好', 'Everyday'], source: ['来源与通知', 'Sources & notices'], voice: ['语音', 'Voice'],
          model: ['模型与预算', 'Models & budget'], advanced: ['能力与维护', 'Work & retention'],
        };
        function usePreferenceDialog(ref) {
          React.useEffect(() => {
            const node = ref.current, previous = document.activeElement;
            if (node.showModal) node.showModal(); else node.setAttribute('open', '');
            (node.querySelector('[aria-pressed="true"]') || node.querySelector('button'))?.focus();
            return () => { node.close?.(); if (previous?.isConnected) previous.focus(); };
          }, []);
        }
        function UnboundPreferences({ close }) {
          const ref = React.useRef(null);
          usePreferenceDialog(ref);
          return h('dialog', { ref, className: 'pa24-preferences pa24-pref-unbound', 'aria-labelledby': 'pa24-pref-title',
            'data-testid': 'preferences-dialog', onCancel: e => { e.preventDefault(); close(); } },
            h('h2', { id: 'pa24-pref-title' }, L('参数设置', 'Settings')),
            h('p', null, L('请先创建或选择工作区，才能查看和保存以下设置。', 'Create or select a workspace to view and save these settings.')),
            h('p', { className: 'pa24-meta' }, Object.values(preferencePages).map(label => L(...label)).join(' · ')),
            h('button', { type: 'button', className: 'pa24-primary', 'data-testid': 'pref-cancel', onClick: close }, L('返回', 'Back')));
        }
        function PreferenceAvailability({ helpers, pref, sources, channelName }) {
          const { data, wait } = useApplicationLinks(helpers);
          if (!data) return wait;
          const channels = new Set([pref.notify || helpers.config.notifyChannel]);
          const permissions = ['calendar', 'todo'].map(domain => {
            const target = sources?.entries.find(row => row.domain === domain && row.id === sources.defaults[domain]);
            const platform = pref[domain] || target?.platform;
            if (!platform) return null;
            channels.add(platform);
            const current = data.sources.find(row => row.domain === domain && row.platform === platform && row.id === target?.id);
            return h('p', { key: domain }, channelName(platform), ' · ',
              current ? sourceRights(current) : domain === 'calendar' ? L('新日程', 'New events') : L('新待办', 'New tasks'),
              (!current || current.state !== 'verified' || current.create !== 'allowed') &&
                L(' · 请在账号接入中核对本人和可写来源。', ' · Check identity and writable sources in Connections.'));
          });
          return h('div', { className: 'pa24-example', role: 'status', 'data-testid': 'pref-availability' },
            h('strong', null, L('当前接入记录', 'Current connection records')),
            [...channels].filter(Boolean).map(app => {
              if (app === 'weixin') return h('p', { key: app }, L('微信 · 请单独核对本人绑定和发送状态。', 'WeChat · Check your linked account and delivery separately.'));
              const { label, next } = appProgress(helpers, data, app);
              return h('p', { key: app }, channelName(app), ' · ', label, ' · ', next);
            }), permissions);
        }
        function PreferenceDialog({ helpers, initial, close }) {
          const { state, workspace, offline } = helpers;
          const { workspaceBinding } = state;
          const [base, setBase] = React.useState(workspace);
          const [tab, setTab] = React.useState(initial);
          const [busy, wait] = React.useState(false), [notice, report] = React.useState(null);
          const [review, confirm] = React.useState(null);
          const ref = React.useRef(null), body = React.useRef(null);
          const fields = state.configMeta?.fields || [];
          const voices = fields.find(f => f.name === 'tts.voice')?.options || [];
          const values = ({ config, preferenceSources }) => ({
            preferences: { ...(fields.find(f => f.name === 'preferences')?.default || {}), ...config.preferences },
            timeZone: config.timeZone, sources: preferenceSources || config.sources,
            enabledWorkers: config.enabledWorkers, maxWorkers: config.maxWorkers,
            diagnosticRetentionDays: config.diagnosticRetentionDays, workerModels: config.workerModels,
            tts: { ...config.tts, speed: config.tts.speed ?? 1 }, budget: config.budget,
          });
          const [draft, update] = React.useState(() => values(workspace));
          const pref = draft.preferences, sources = draft.sources, tts = draft.tts;
          const edit = changes => { update(prev => ({ ...prev, ...changes })); report(null); confirm(null); };
          const setPref = (key, value) => edit({ preferences: { ...pref, [key]: value } });
          const setVoice = (key, value) => edit({ tts: { ...tts, [key]: value } });
          const before = values(base);
          const normalized = {
            ...draft, timeZone: draft.timeZone.trim(), preferences: { ...pref, name: pref.name.trim(), reminderMinutes: Number(pref.reminderMinutes) },
            sources: sources && { ...sources, meetingDurationMinutes: budgetNumber(sources.meetingDurationMinutes) },
            budget: normalizeBudget(draft.budget), maxWorkers: Number(draft.maxWorkers), diagnosticRetentionDays: Number(draft.diagnosticRetentionDays),
          };
          const diff = (next, prior) => Object.fromEntries(Object.entries(next).filter(([k,v]) => JSON.stringify(v) !== JSON.stringify(prior[k])));
          const patch = diff(normalized, before);
          for (const key of ['preferences', 'tts', 'workerModels']) if (patch[key]) patch[key] = diff(normalized[key], before[key]);
          const changed = Object.keys(patch).length > 0;
          const stale = workspace.sourceHash !== base.sourceHash || workspace.preferenceSourcesHash !== base.preferenceSourcesHash;
          const invalid = () => {
            const whole = (n, min, max) => n !== '' && Number.isInteger(+n) && +n >= min && +n <= max;
            if ([...pref.name].length > 32) return ['basic', 'name', L('称呼最多 32 个字。', 'Use up to 32 characters.')];
            try { new Intl.DateTimeFormat('en', { timeZone: normalized.timeZone }); }
            catch { return ['basic', 'timeZone', L('请输入有效时区，例如 Asia/Shanghai。', 'Use a time zone such as Asia/Shanghai.')]; }
            if (normalized.sources?.meetingDurationMinutes != null && !whole(sources.meetingDurationMinutes, 1, 1440)) {
              return ['basic', 'minutes', L('会议时长请填 1–1440 的整数，或留空。', 'Enter 1–1440 whole minutes or leave blank.')];
            }
            if (!whole(pref.reminderMinutes, 0, 1440)) return ['basic', 'reminder', L('提前提醒请填 0–1440 的整数。', 'Enter 0–1440 whole minutes.')];
            if (!pref.quietStart || !pref.quietEnd || pref.quiet && pref.quietStart === pref.quietEnd) {
              return ['basic', !pref.quietStart ? 'quietStart' : 'quietEnd', L('请设置两个不同的时间。', 'Choose two different times.')];
            }
            if (tts.engine === 'volcengine' && !tts.voice) return ['voice', 'voice', L('请选择一个云端音色。', 'Choose a cloud voice.')];
            if (tts.engine === 'melo' && !tts.meloDir.startsWith('/')) return ['voice', 'meloDir', L('请填写本地 Melo 的完整部署路径。', 'Enter the full path to Melo.')];
            const b = normalized.budget;
            if (!(b.warningRatio > 0 && b.warningRatio < 1)) return ['model', 'warningRatio', L('预警比例须在 0 和 1 之间。', 'Set a warning ratio above 0 and below 1.')];
            for (const k of ['maxRequests', 'maxTokens', 'maxEstimatedCost']) {
              if (b[k] != null && (!Number.isFinite(b[k]) || b[k] < 0 || k !== 'maxEstimatedCost' && !Number.isSafeInteger(b[k]))) {
                return ['model', k, L('请求数和用量须为非负整数，费用须为非负数。', 'Use nonnegative counts and costs. Counts must be whole numbers.')];
              }
            }
            const models = new Set();
            for (const [index, price] of b.prices.entries()) {
              const field = 'price-' + index + '-';
              for (const key of ['provider', 'model', 'basis']) {
                if (!price[key] || price[key].length > 1000) return ['model', field + key,
                  L('请填写服务商、模型和价格依据，每项最多 1000 字。', 'Enter a provider, model and price source, up to 1,000 characters each.')];
              }
              for (const key of ['inputPerMillion', 'outputPerMillion', 'cacheReadPerMillion', 'cacheWritePerMillion']) {
                if (price[key] !== undefined && (!Number.isFinite(price[key]) || price[key] < 0)) return ['model', field + key,
                  L('请填写非负单价，缓存价格可以留空。', 'Use nonnegative rates. Cache rates are optional.')];
              }
              const route = JSON.stringify([price.provider, price.model]);
              if (models.has(route)) return ['model', field + 'model', L('同一模型只能设置一份价格。', 'Set only one rate per model.')];
              models.add(route);
            }
            if (!draft.enabledWorkers.length) return ['advanced', 'roles', L('请保留至少一项工作能力。', 'Keep at least one capability enabled.')];
            if (!whole(draft.maxWorkers, 1, 8)) return ['advanced', 'workers', L('同时办理上限请填 1–8 的整数。', 'Use a whole number from 1 to 8.')];
            if (!whole(draft.diagnosticRetentionDays, 1, 3650)) return ['advanced', 'retention', L('诊断保留天数请填 1–3650 的整数。', 'Use 1–3650 whole days.')];
          };
          const error = invalid();
          const impact = useConfigurationImpact(workspaceBinding, patch, [], changed && !error && !stale && !offline);
          const [pendingFocus, setPendingFocus] = React.useState(null);
          React.useLayoutEffect(() => {
            if (!pendingFocus) return;
            const field = ref.current?.querySelector('[data-pref="' + pendingFocus + '"]');
            const details = field?.closest('details');
            if (details) details.open = true;
            field?.focus();
            setPendingFocus(null);
          }, [pendingFocus]);
          const focus = (page, field) => {
            setTab(page); confirm(null); setPendingFocus(field || null);
            if (body.current) body.current.scrollTop = 0;
          };
          const canSave = changed && impact.ready && !!impact.data?.version && !!base.sourceHash &&
            (!patch.sources || !!base.preferenceSourcesHash) && !stale && !error && !offline && !busy;
          const dismiss = () => {
            if (!busy && (!changed || window.confirm(L('放弃尚未保存的修改？', 'Discard unsaved changes?')))) close();
          };
          usePreferenceDialog(ref);
          React.useEffect(() => { if (offline || stale) confirm(null); }, [offline, stale]);
          const save = async () => {
            if (!canSave) return;
            if (!review || review !== impact.data?.version) {
              confirm(impact.data.version);
              body.current.scrollTop = 0;
              return;
            }
            wait(true);
            let saved;
            try {
              saved = await rpc('action', { type: 'workspace.config-update', workspaceBinding, config: patch,
                expectedConfigHash: base.sourceHash, expectedImpactVersion: review,
                ...(patch.sources ? { expectedSourcesHash: base.preferenceSourcesHash } : {}) });
              if (!ref.current) return;
              const current = await helpers.refresh();
              if (!ref.current) return;
              if (saved?.workspaceBinding !== workspaceBinding || current.workspaceBinding !== workspaceBinding ||
                  !saved.workspace?.sourceHash || saved.workspace.sourceHash !== current.workspace?.sourceHash ||
                  saved.workspace.preferenceSourcesHash !== current.workspace.preferenceSourcesHash) {
                report({ message: L('保存回执与回读结果不一致，请核对当前配置。', 'The save receipt and current settings differ. Check the current values.') });
                return;
              }
              setBase(current.workspace); update(values(current.workspace));
              report({ ok: true, message: L('已保存并回读。新交办使用新偏好，原任务和计划保留。', 'Saved and read back. New work uses these preferences. Existing tasks and plans are preserved.') });
            } catch (e) {
              if (!ref.current) return;
              if (!saved) await helpers.refresh().catch(() => {});
              if (!ref.current) return;
              report({ message: saved ? L('保存后回读失败，已保留输入。请恢复连接后核对。', 'Readback failed. Your edits are kept. Verify settings after reconnecting.')
                : e.evidence?.state === 'saved_not_applied' ? L('已保存未生效，请核对配置状态。', 'Saved but not active. Check the configuration status.') : configMessage(e.originalMessage || e.message) });
              impact.refresh();
            } finally { confirm(null); wait(false); }
          };
          const fieldProps = id => ({ id: 'pa24-pref-' + id, 'data-testid': 'pref-' + id, 'data-pref': id, 'aria-invalid': error?.[1] === id || undefined });
          const row = (id, title, control, hint) => h('div', { key: id, className: 'pa24-form-row' },
            h('label', { htmlFor: 'pa24-pref-' + id }, title), h('div', { style: { minWidth: 0 } }, control,
              hint && h('p', { className: 'pa24-meta' }, hint)));
          const text = (id, value, change, attrs = {}) => h('input', { ...fieldProps(id), value: value ?? '', ...attrs, onChange: e => change(e.target.value) });
          const number = (id, value, change, min, max) => text(id, value, change, { type: 'number', min, max, step: 1 });
          const select = (id, value, change, choices) => h('select', { ...fieldProps(id), value: value ?? '', onChange: e => change(e.target.value) },
            choices.map(([key, label]) => h('option', { key, value: key }, label)));
          const channels = [['feishu', L('飞书', 'Feishu')], ['wecom', L('企业微信', 'WeCom')]];
          const channelName = value => channels.find(([id]) => value === id)?.[1] || L('微信', 'WeChat');
          const source = domain => {
            const list = sources.entries.filter(s => s.domain === domain);
            const chosen = pref[domain] || (sources.defaults[domain] ? 'id:' + sources.defaults[domain] : '');
            const target = list.find(s => 'id:' + s.id === chosen);
            const choices = [['', L('每次明确目标', 'Ask each time')], ...list.map(s => ['id:' + s.id, channelName(s.platform) + ' · ' + s.name]),
              ...channels.map(([v,n]) => [v, n + L(' · 仅记住平台', ' · platform only')])];
            return row(domain, domain === 'calendar' ? L('新日程', 'New events') : L('新待办', 'New tasks'),
              select(domain, chosen, v => edit({
                preferences: { ...pref, [domain]: v && !v.startsWith('id:') ? v : null },
                sources: { ...sources, defaults: { ...sources.defaults, [domain]: v.startsWith('id:') ? v.slice(3) : null } },
              }), choices),
              !chosen ? '' : !target ? L('只为新同步草稿建议平台。使用前请授权并选择可写来源。', 'Suggest a platform for new sync drafts. Authorize it and choose a writable source before use.')
                : !target.enabled || target.access !== 'readwrite' ? L('该来源已停用或只读，请在高级设置中核对。', 'This source is disabled or read-only. Check advanced settings.')
                : L('实际写入前仍会核对本人、来源授权并请你确认。', 'Writing still requires identity, source permission and your confirmation.'));
          };
          const capabilities = [...new Set([...WORKER_IDS, 'skill', ...draft.enabledWorkers, ...base.config.enabledWorkers])];
          const roleLabel = id => id === 'skill' ? L('业务 Skill', 'Business skills') : roleName(id);
          const routes = draft.enabledWorkers.map(id => {
            const route = draft.workerModels[id] || { provider: '', model: '' };
            const set = patch => edit({ workerModels: { ...draft.workerModels, [id]: { ...route, ...patch } } });
            return row('provider-' + id, roleLabel(id), h('div', { className: 'pa24-pref-pair' },
              text('provider-' + id, route.provider, provider => set({ provider }), { placeholder: L('默认服务商', 'Default provider'), 'aria-label': roleLabel(id) + L('服务商', ' provider') }),
              text('model-' + id, route.model, model => set({ model }), { placeholder: L('DSH 默认模型', 'DSH default model'), 'aria-label': roleLabel(id) + L('模型', ' model') })));
          });
          const note = message => h('p', { className: 'pa24-meta' }, message);
          const budgetBlock = ['maxRequests', 'maxTokens', 'maxEstimatedCost'].some(k => normalized.budget[k] === 0) &&
            h('p', { className: 'pa24-example', role: 'status', 'data-testid': 'pref-budget-block' },
              L('模型预算上限为 0，生效后会阻止新的受管模型请求。云端语音可能另行计费。', 'A zero model cap blocks new managed model requests once active. Separate charges may apply for cloud voice.'));
          const page = () => {
            if (tab === 'basic') return h(React.Fragment, null,
              row('name', L('怎么称呼你', 'Display name'), text('name', pref.name, v => setPref('name', v), { maxLength: 32 }), L('仅用于电脑端问候。', 'Used in the desktop greeting.')),
              row('timeZone', L('时区', 'Time zone'), text('timeZone', draft.timeZone, timeZone => edit({ timeZone }), { list: 'pa24-pref-zones' })),
              h('datalist', { id: 'pa24-pref-zones' }, ['Asia/Shanghai','Asia/Tokyo','Asia/Singapore','Europe/London','America/New_York','America/Los_Angeles','UTC'].map(value => h('option',{ key:value,value }))),
              sources && row('minutes', L('默认会议时长（分钟）', 'Meeting duration (minutes)'), number('minutes', sources.meetingDurationMinutes,
                v => edit({ sources: { ...sources, meetingDurationMinutes: v } }), 1, 1440), L('未给结束时间时使用，留空则先询问。', 'Used when no end is specified. Leave blank to ask.')),
              row('reminder', L('提前提醒（分钟）', 'Reminder lead (minutes)'), number('reminder', pref.reminderMinutes, v => setPref('reminderMinutes', v), 0, 1440),
                L('用于电脑端新日程草稿，0 表示准时提醒。同步前可核对。', 'For new desktop event drafts. Zero means at the start. Review before syncing.')),
              row('quiet', L('免打扰', 'Quiet hours'), h('input', { ...fieldProps('quiet'), type: 'checkbox', checked: pref.quiet, onChange: e => setPref('quiet', e.target.checked) }),
                L('按工作区时区暂缓一般通知。日历原生提醒、明确预约的投递和已有休假设置各自保留。', 'Hold regular notices in workspace time. Native calendar reminders, explicit overrides and existing vacations stay in place.')),
              (pref.quiet || !pref.quietStart || !pref.quietEnd) && row('quietStart', L('安静时段', 'Mute from'), h('div', { className: 'pa24-pref-pair' },
                text('quietStart', pref.quietStart, v => setPref('quietStart', v), { type: 'time' }),
                text('quietEnd', pref.quietEnd, v => setPref('quietEnd', v), { type: 'time', 'aria-label': L('免打扰结束', 'Mute until') })),
                pref.quietEnd < pref.quietStart && L('次日结束', 'Ends the following day')));
            if (tab === 'source') return h(React.Fragment, null,
              note(L('偏好只为新请求提供建议。保存不会授权，也不会改变已绑定账号。', 'Defaults suggest targets for new requests. Saving grants no permissions and leaves linked accounts unchanged.')),
              !offline && h(PreferenceAvailability, { helpers, pref, sources, channelName }),
              sources && source('calendar'), sources && source('todo'),
              row('notify', L('新计划通知位置', 'New plan notifications'), select('notify', pref.notify, v => setPref('notify', v || null),
                [['', L('沿用原设置', 'Inherit') + ' · ' + channelName(base.config.notifyChannel)], ...channels, ['weixin', L('微信', 'WeChat')]]),
                pref.notify === 'weixin' ? L('需绑定本人微信并验证可发送。', 'Link your own WeChat account and verify delivery first.')
                : pref.notify === 'wecom' ? L('需核验企微本人和机器人，仅发送文字。', 'Verify your WeCom identity and bot. Text only.')
                : L('发送前需核验本人接收位置。已确认的账号和计划不变。', 'Verify your destination before delivery. Confirmed accounts and plans stay unchanged.')),
              row('todoFilter', L('打开待办时筛选', 'Task list filter'), select('todoFilter', pref.todoFilter, v => setPref('todoFilter', v || null),
                [['', L('按来源默认', 'Source defaults')], ...['all','responsible','following','assigned','creator'].map(id => [id, sourceRoleLabel(id)])]),
                L('只改变电脑端待办列表的初始筛选。', 'Only the initial filter in the desktop task list changes.')));
            if (tab === 'voice') return h(React.Fragment, null,
              row('engine', L('合成方式', 'Voice engine'), select('engine', tts.engine, v => setVoice('engine', v),
                [['none', L('仅文字', 'Text only')], ['melo', L('Melo 本地', 'Melo local')], ['volcengine', L('豆包云', 'Volcengine cloud')]])),
              tts.engine === 'melo' && row('meloDir', L('本地部署目录', 'Local installation'), text('meloDir', tts.meloDir, v => setVoice('meloDir', v), { placeholder: '/opt/melo-tts' }),
                L('使用本机模型音色。需 Python、sherpa-onnx、模型和 ffmpeg。保存后可在晨报页检查。', 'Uses the local voice. Requires Python, sherpa-onnx, models and ffmpeg. Check readiness on the brief page after saving.')),
              tts.engine === 'volcengine' && row('voice', L('云端音色', 'Cloud voice'), select('voice', tts.voice, v => setVoice('voice', v),
                [['', L('请选择音色', 'Choose a voice')], ...voices.map(o => [o.value, o.label]), ...(tts.voice && !voices.some(o => o.value === tts.voice) ? [[tts.voice, tts.voice]] : [])]),
                state.secrets?.volcTtsKey?.set ? L('已配置云端凭据，尚需核验可用性。合成可能计费。', 'Cloud key set. Verify availability. Synthesis may cost money.')
                : L('未配置云端凭据。可先保存偏好，在高级设置中补充密钥。', 'No cloud key. Save your preference and add a key in advanced settings.')),
              tts.engine !== 'none' && row('speed', L('语速', 'Speech rate'), select('speed', tts.speed, v => setVoice('speed', Number(v)),
                [0.7,0.8,0.9,1,1.1,1.2,1.3,1.4,1.5].map(v => [v, v + '×']))),
              note(L('保存不会调用云端或发消息。可在晨报页单独确认试听，试听不投递。云端合成可能计费，缺少依赖可选「仅文字」。', 'Saving makes no cloud call or delivery. Confirm a sample separately on the brief page. It sends no message. Cloud voice may incur fees. Choose Text only if dependencies are missing.')),
              budgetBlock);
            if (tab === 'model') return h(React.Fragment, null,
              note(L('按工作能力选择服务商与模型，留空沿用 DSH 默认值。预算拦截时可在本页调整相应上限。', 'Select a provider and model per capability. Blank inherits DSH defaults. If blocked, adjust the corresponding cap here.')),
              budgetBlock, routes, h(BudgetConfigFields, { value: draft.budget, onChange: budget => edit({ budget }) }));
            return h(React.Fragment, null,
              row('roles', L('工作能力', 'Capabilities'), h('div', { ...fieldProps('roles'), tabIndex: -1 }, capabilities.map(id =>
                h('label', { key: id, className: 'pa24-check' }, h('input', { type: 'checkbox', checked: draft.enabledWorkers.includes(id), 'data-testid': 'pref-role-' + id,
                  onChange: e => edit({ enabledWorkers: e.target.checked ? [...draft.enabledWorkers, id] : draft.enabledWorkers.filter(r => r !== id) }) }), roleLabel(id)))),
                L('关闭后关联办理会被阻止。已绑定的账号保留，重新启用仍需有效授权。', 'Turning one off blocks related work. Accounts stay linked and valid authorization is still required.')),
              row('workers', L('同时办理上限', 'Parallel work limit'), number('workers', draft.maxWorkers, maxWorkers => edit({ maxWorkers }), 1, 8)),
              row('retention', L('诊断保留天数', 'Diagnostic retention (days)'), number('retention', draft.diagnosticRetentionDays,
                diagnosticRetentionDays => edit({ diagnosticRetentionDays }), 1, 3650), L('只清理过期的技术诊断，业务事项、结果和回执保留。', 'Only expired technical traces are cleaned up. Business records, results and receipts stay.')));
          };
          const reference = stale ? values(workspace) : before;
          const changes = [];
          const compare = (label, old, next) => { if (old !== next) changes.push(label + ' · ' + old + ' → ' + next); };
          const blank = L('留空', 'Blank');
          const display = v => v === null || v === '' ? blank : String(v);
          const labels = {
            name: L('称呼', 'Name'), reminderMinutes: L('提前提醒', 'Reminder lead'), quiet: L('免打扰', 'Quiet hours'),
            quietStart: L('开始', 'Start'), quietEnd: L('结束', 'End'), notify: L('新计划通知', 'Plan notifications'), todoFilter: L('待办筛选', 'Task filter'),
          };
          const displayPref = (key, v) => v == null ? L('沿用默认', 'Inherit') : key === 'notify' ? channelName(v)
            : key === 'todoFilter' ? sourceRoleLabel(v) : key === 'quiet' ? v ? L('开', 'On') : L('关', 'Off') : display(v);
          for (const [key, label] of Object.entries(labels)) compare(label, displayPref(key, reference.preferences[key]), displayPref(key, normalized.preferences[key]));
          compare(L('时区', 'Time zone'), reference.timeZone, normalized.timeZone);
          if (reference.sources && sources) {
            compare(L('会议时长', 'Duration'), display(reference.sources.meetingDurationMinutes), display(normalized.sources.meetingDurationMinutes));
            for (const domain of ['calendar','todo']) {
              const name = entry => entry.preferences[domain] ? channelName(entry.preferences[domain])
                : entry.sources.entries.find(s => s.id === entry.sources.defaults[domain])?.name || L('每次询问', 'Ask each time');
              compare(domain === 'calendar' ? L('新日程', 'New events') : L('新待办', 'New tasks'), name(reference), name(normalized));
            }
          }
          compare(L('工作能力', 'Capabilities'), reference.enabledWorkers.map(roleLabel).join(' / '), draft.enabledWorkers.map(roleLabel).join(' / '));
          compare(L('同时办理', 'Parallel work'), reference.maxWorkers, normalized.maxWorkers);
          compare(L('诊断保留天数', 'Diagnostic days'), reference.diagnosticRetentionDays, normalized.diagnosticRetentionDays);
          const engineLabel = engine => ({ none: L('仅文字', 'Text only'), melo: L('Melo 本地', 'Melo local'), volcengine: L('豆包云', 'Volcengine cloud') })[engine];
          const voiceLabel = id => voices.find(v => v.value === id)?.label || display(id);
          compare(L('语音合成', 'Voice synthesis'), engineLabel(reference.tts.engine), engineLabel(tts.engine));
          compare(L('音色', 'Voice'), voiceLabel(reference.tts.voice), voiceLabel(tts.voice));
          compare(L('语速', 'Speech rate'), reference.tts.speed + '×', tts.speed + '×');
          if (reference.tts.meloDir !== tts.meloDir) changes.push(L('更改 Melo 本地部署目录', 'Change local Melo installation directory'));
          for (const id of new Set([...Object.keys(reference.workerModels), ...Object.keys(draft.workerModels)])) {
            const label = route => [route?.provider, route?.model].filter(Boolean).join(' / ') || L('DSH 默认模型', 'DSH default');
            compare(roleLabel(id), label(reference.workerModels[id]), label(draft.workerModels[id]));
          }
          if (stale || patch.budget) {
            for (const [key, label] of Object.entries({ period: L('预算周期', 'Budget period'), currency: L('币种', 'Currency'),
              maxRequests: L('请求次数', 'Requests'), maxTokens: L('Token 上限', 'Token cap'), maxEstimatedCost: L('估算费用', 'Estimated cost'), warningRatio: L('预警比例', 'Warning ratio') })) {
              compare(label, display(reference.budget[key]), display(normalized.budget[key]));
            }
            if (JSON.stringify(reference.budget.prices) !== JSON.stringify(normalized.budget.prices)) changes.push(L('更新模型价格与依据', 'Update model rates and sources'));
          }
          return h('dialog', { ref, className: 'pa24-preferences', 'aria-labelledby': 'pa24-pref-title', 'data-testid': 'preferences-dialog',
            onCancel: e => { e.preventDefault(); dismiss(); } },
            h('div', { className: 'pa24-drawer-header' }, h('h2', { id: 'pa24-pref-title' }, L('参数设置', 'Settings')),
              h('button', { type: 'button', disabled: busy, className: 'pa24-quiet', onClick: dismiss, 'aria-label': L('关闭参数设置', 'Close settings') }, icon('close'))),
            h('div', { className: 'pa24-pref-nav', role: 'group', 'aria-label': L('参数分组', 'Settings groups') },
              Object.entries(preferencePages).map(([id, label]) => h('button', { key: id, type: 'button', disabled: busy, 'aria-pressed': !review && tab === id,
                'data-testid': 'pref-tab-' + id, onClick: () => focus(id) }, L(...label)))),
            h('div', { ref: body, className: 'pa24-drawer-body' }, h('fieldset', { disabled: busy, className: !review && tab === 'basic' ? 'pa24-pref-basic' : undefined, style: { border: 0, padding: 0, margin: 0, minWidth: 0 } },
              review ? h('section', { 'data-testid': 'pref-summary' }, h('h3', null, L('核对本次变更', 'Review changes')),
                h('ul', null, changes.map((line,i) => h('li', { key:i }, line))),
                h('p', null, L('保存后本工作区立即重载。新草稿使用新默认值，原计划、已确认的时间与接收账号保持不变。', 'Saving reloads this workspace. New drafts use the new defaults. Plans, confirmed times and recipient accounts stay unchanged.')),
                patch.enabledWorkers && note(L('已关闭能力的相关办理将被阻止，其他能力继续可用。', 'Work requiring disabled capabilities will be blocked. Other capabilities remain available.')),
                patch.tts && tts.engine === 'volcengine' && note(L('云端合成可能另行计费。本次保存不会合成语音或投递。', 'Cloud voice may incur separate charges. Saving does not generate audio or send messages.')),
                patch.budget && note(L('预算变更适用于后续模型请求。上限为 0 会阻止新的受管请求。', 'Budget changes apply to subsequent model calls. A zero cap blocks new managed requests.')),
                patch.diagnosticRetentionDays && note(L('新的清理期限仅适用于详细诊断。', 'The new retention period applies only to technical traces.')),
                h(ConfigurationImpact, { impact })) : page())),
            h('div', { className: 'pa24-pref-footer' },
              offline ? h('p', { role: 'alert' }, L('已断线，输入保留在此窗口。恢复连接后请重新核对。', 'Offline. Edits are kept in this window. Review again after reconnecting.'))
                : h(ConfigurationEvidence, { state, compact: true, revision: notice }),
              notice && !(notice.ok && stale) && h('p', { role: notice.ok ? 'status' : 'alert', className: notice.ok ? 'pa24-meta' : 'pa24-config-invalid', 'data-testid': 'pref-notice' }, notice.message),
              stale && !busy && h('div', { role: 'alert', 'data-testid': 'pref-conflict' },
                h('strong', null, L('配置已更新，已保留本次输入。当前配置 → 本次输入', 'Settings changed. Edits kept. Current values → your edits')),
                h('ul', null, changes.map((line, i) => h('li', { key: i }, line))),
                h('button', { type: 'button', disabled: offline, 'data-testid': 'pref-use-current',
                  onClick: () => { setBase(workspace); update(values(workspace)); confirm(null); report(null); } },
                  L('放弃本次输入，使用当前配置', 'Discard edits and use current settings'))),
              error && h('button', { type: 'button', className: 'pa24-config-invalid', onClick: () => focus(error[0], error[1]), 'data-testid': 'pref-error' }, error[2], ' · ', L('定位字段', 'Go to field')),
              !error && !review && (impact.error || impact.pending) && h(ConfigurationImpact, { impact }),
              h('div', { className: 'pa24-row pa24-between' },
                h('button', { type: 'button', disabled: changed || busy, onClick: () => { close(); helpers.openCard('config'); } }, L('高级设置', 'Advanced settings')),
                h('div', { className: 'pa24-row' }, changed && note(L('有未保存修改', 'Unsaved changes')),
                  review && h('button', { type: 'button', disabled: busy, onClick: () => confirm(null) }, L('返回修改', 'Edit')),
                  h('button', { type: 'button', disabled: busy, onClick: close, 'data-testid': 'pref-cancel' }, changed ? L('取消', 'Cancel') : L('关闭', 'Close')),
                  h('button', { type: 'button', className: 'pa24-primary', 'data-testid': review ? 'pref-confirm' : 'pref-review',
                    disabled: !canSave, onClick: save },
                    busy ? L('保存中…', 'Saving…') : review ? L('确认保存', 'Save changes') : L('核对并保存', 'Review and save'))))));
        }

        const dailySettings = {
          preferences: { title: ['个人偏好', 'Personal preferences'], fields: ['timeZone', 'tts.engine', 'tts.voice', 'tts.meloDir'] },
          notifications: { title: ['消息通知', 'Notifications'], fields: ['notifyChannel'] },
          privacy: { title: ['隐私与授权', 'Privacy and permissions'], fields: ['diagnosticRetentionDays'] },
        };
        const configMessage = original => {
          if (/^timeZone 无效/.test(original)) return L('请选择列表中的时区，或输入有效时区名，例如 Asia/Shanghai。', 'Choose a time zone or enter a valid name such as Asia/Shanghai.');
          if (/^diagnosticRetentionDays 必须/.test(original)) return L('请填写 1–3650 之间的整数天数。', 'Enter a whole number of days between 1 and 3650.');
          if (/tts\.meloDir/.test(original)) return L('请填写本机上 Melo 的完整部署路径。', 'Enter the full path to the local Melo installation.');
          if (/tts\.voice/.test(original)) return L('请选择有效的语音音色。', 'Choose a valid voice.');
          return technicalText(original);
        };
        function focusConfigField(field) {
          if (!field) return;
          const node = field === 'sources' ? document.getElementById('pa24-sources')
            : field === 'extraLocalTools' ? document.querySelector('#pa24-extra-tools summary')
            : field === 'budget' ? document.querySelector('#pa24-config-budget select')
            : [...document.querySelectorAll('[data-config-field]')].find(node => node.dataset.configField === field);
          const details = node?.closest('details');
          if (details) details.open = true;
          node?.focus?.(); node?.scrollIntoView?.({ block: 'center' });
        }
        function ConfigFormDetail({ helpers, maintenance = false, onDirtyChange }) {
          const { config, state } = helpers;
          const section = !maintenance && helpers.detailPreset?.card === 'config' ? helpers.detailPreset.value.section : null;
          const [expanded, setExpanded] = React.useState('');
          const daily = !expanded && dailySettings[section];
          const feishuCredentials = section === 'feishuCredentials';
          const full = !maintenance && !daily && !feishuCredentials;
          // arch-4: the voice list and the known extra tools ride the snapshot's
          // configMeta (single source in config.ts) — client.js carries no second copy.
          const configFields = state.configMeta && state.configMeta.fields ? state.configMeta.fields : [];
          const VOICES = configFields.find(f => f.name === 'tts.voice')?.options ?? [];
          const KNOWN_EXTRA = (configFields.find(f => f.name === 'extraLocalTools')?.options ?? []).map(option => option.value);
          const makeForm = (config = helpers.config) => ({
            mode: config?.mode ?? 'demo',
            larkProfile: config?.larkProfile ?? '',
            ownerOpenId: config?.ownerOpenId ?? '',
            timeZone: config?.timeZone ?? 'Asia/Shanghai',
            calendarChannel: config?.calendarChannel ?? 'feishu',
            todoChannel: config?.todoChannel ?? 'feishu',
            notifyChannel: config?.notifyChannel ?? 'feishu',
            folderToken: config?.folderToken ?? '',
            wikiNodeToken: config?.wikiNodeToken ?? '',
            tasklistId: config?.tasklistId ?? '',
            calendarId: config?.calendarId ?? 'primary',
            maxWorkers: config?.maxWorkers ?? 2,
            diagnosticRetentionDays: config?.diagnosticRetentionDays ?? 90,
            enabledWorkers: [...(config?.enabledWorkers ?? ['memo'])],
            workerModels: JSON.parse(JSON.stringify(config?.workerModels ?? {})),
            budget: JSON.parse(JSON.stringify(config?.budget ?? { period: 'month', warningRatio: 0.8, maxRequests: null, maxTokens: null, maxEstimatedCost: null, currency: 'CNY', prices: [] })),
            extraKnown: KNOWN_EXTRA.filter(x => (config?.extraLocalTools ?? []).includes(x)),
            extraSkills: (config?.extraBusinessSkills ?? []).join(', '),
            tts: { engine: config?.tts?.engine ?? 'none', voice: config?.tts?.voice ?? '', volcKeyEnv: config?.tts?.volcKeyEnv ?? '', meloDir: config?.tts?.meloDir ?? '' },
            appIdEnv: config?.appIdEnv ?? 'PA24_FEISHU_APP_ID',
            appSecretEnv: config?.appSecretEnv ?? 'PA24_FEISHU_APP_SECRET',
            pgDsnEnv: config?.pgDsnEnv ?? 'PA24_PG_DSN',
          });
          const [form, setForm] = React.useState(makeForm);
          // Polling may change the effective config while this draft is open.
          // Compare with its stable editing baseline, never a newer snapshot.
          const [baseline, setBaseline] = React.useState(makeForm);
          const sourceConfig = React.useRef(config);
          const configHash = React.useRef(state.workspace?.sourceHash);
          const liveBinding = React.useRef(state.workspaceBinding); liveBinding.current = state.workspaceBinding;
          React.useEffect(() => () => { liveBinding.current = null; }, []);
          const [saveState, setSaveState] = React.useState(null);
          React.useEffect(() => {
            if (!maintenance) focusConfigField(expanded || daily?.fields[0] ||
              ({ sources: 'sources', models: 'enabledWorkers', tools: 'extraLocalTools', feishuCredentials: 'feishuAppId' })[section] || helpers.repairContext?.field);
          }, [expanded, section, helpers.repairContext, maintenance]);
          const [busy, setBusy] = React.useState(false);
          const configDirty = JSON.stringify(form) !== JSON.stringify(baseline);
          const set = (key, value) => { setForm(f => ({ ...f, [key]: value })); setSaveState(null); };
          const setTts = (key, value) => { setForm(f => ({ ...f, tts: { ...f.tts, [key]: value } })); setSaveState(null); };
          const authOpenId = state.diagnostics?.auth?.openId;
          // F34: diagnostics 未加载时不再断言「尚未取得授权身份」（走查 P3）。
          const diagChecked = !!(state.diagnostics && state.diagnostics.checkedAt);
          const withFieldId = (node, id, field, invalid) => {
            let assigned = false;
            const visit = current => {
              if (!React.isValidElement(current)) return current;
              if (['input', 'select', 'textarea'].includes(current.type) && !assigned) {
                assigned = true;
                return React.cloneElement(current, { id, 'data-config-field': field,
                  'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? id + '-error' : undefined });
              }
              if (current.props?.children) return React.cloneElement(current, undefined, ...React.Children.map(current.props.children, visit));
              return current;
            };
            return visit(node);
          };
          const row = (field, label, control, hint) => {
            if (daily && !daily.fields.includes(field)) return null;
            const id = 'pa24-field-' + field.replaceAll('.', '-');
            const invalid = configImpact.field === field || saveState?.field === field;
            return h('div', { key: id, className: 'pa24-form-row' }, h('label', { htmlFor: id }, label),
              h('div', { style: { minWidth: 0 } }, withFieldId(control, id, field, invalid),
                invalid && h('p', { className: 'pa24-config-invalid', id: id + '-error' }, configMessage(configImpact.error || saveState.original)),
                hint && h('p', { className: 'pa24-meta', style: { marginTop: 2, marginBottom: 0 } }, hint)));
          };
          const txt = (value, onSet, extra = {}) => h('input', { type: 'text', value, onChange: e => onSet(e.target.value), ...extra });
          const sel = (options, value, onSet) => h('select', { value, onChange: e => onSet(e.target.value) }, options.map(([v, l]) => h('option', { key: v, value: v }, l)));
          // 粘贴飞书链接自动提取末段 token（folder/tasklist 链接形态）。
          const extractToken = v => { const s = String(v).trim(); if (!s.includes('://')) return s; const q = s.match(/[?&](?:token|node_token|guid)=([A-Za-z0-9_-]{10,})/); if (q) return q[1]; const tail = s.split('?')[0].split('/').filter(Boolean).pop() || ''; return /^[A-Za-z0-9_-]{16,}$/.test(tail) ? tail : s; };
          const toggleIn = key => (value, on) => setForm(f => { const cur = new Set(f[key]); if (on) cur.add(value); else cur.delete(value); return { ...f, [key]: [...cur] }; });
          const wmGet = role => form.workerModels[role] || {};
          const wmSet = (role, patch) => { setForm(f => ({ ...f, workerModels: { ...f.workerModels, [role]: { ...(f.workerModels[role] || {}), ...patch } } })); setSaveState(null); };
          const roleRows = [...new Set([...(form.enabledWorkers || []), ...Object.keys(form.workerModels)])].filter(r => WORKER_IDS.includes(r) || form.workerModels[r]);
          const normalize = draft => {
              const form = draft;
              const models = {};
              for (const [role, route] of Object.entries(form.workerModels)) {
                const provider = String(route.provider || '').trim(), model = String(route.model || '').trim();
                models[role] = { provider, model, simplePersona: !!route.simplePersona };
              }
              const extra = [...new Set([...form.extraKnown, ...(sourceConfig.current?.extraLocalTools ?? []).filter(v => !KNOWN_EXTRA.includes(v))])];
              const skills = (form.extraSkills || '').split(/[,，\n]/).map(x => x.trim()).filter(Boolean);
              return {
                mode: form.mode, larkProfile: form.larkProfile.trim(), ownerOpenId: form.ownerOpenId.trim(), timeZone: form.timeZone.trim(),
                calendarChannel: form.calendarChannel, todoChannel: form.todoChannel, notifyChannel: form.notifyChannel,
                folderToken: form.folderToken.trim(), wikiNodeToken: form.wikiNodeToken.trim(), tasklistId: form.tasklistId.trim(), calendarId: form.calendarId.trim(),
                maxWorkers: Number(form.maxWorkers), diagnosticRetentionDays: Number(form.diagnosticRetentionDays), enabledWorkers: form.enabledWorkers, workerModels: models, extraLocalTools: extra, extraBusinessSkills: skills,
                appIdEnv: form.appIdEnv.trim(), appSecretEnv: form.appSecretEnv.trim(), pgDsnEnv: form.pgDsnEnv.trim(),
                tts: form.tts,
                budget: normalizeBudget(form.budget),
              };
          };
          const adoptSaved = saved => {
            sourceConfig.current = saved;
            const canonical = makeForm(saved);
            setForm(canonical); setBaseline(canonical);
          };
          const configurationPatch = () => {
              const normalized = normalize(form), original = normalize(baseline);
              const patch = Object.fromEntries(Object.entries(normalized).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key])));
              if (patch.tts) patch.tts = Object.fromEntries(Object.entries(normalized.tts).filter(([key, value]) => value !== original.tts[key]));
              if (patch.workerModels) {
                const routes = {};
                for (const role of new Set([...Object.keys(normalized.workerModels), ...Object.keys(original.workerModels)])) {
                  const current = normalized.workerModels[role] || {}, previous = original.workerModels[role] || {};
                  const changed = {};
                  for (const [key, fallback] of Object.entries({ provider: '', model: '', simplePersona: false })) {
                    if ((current[key] ?? fallback) !== (previous[key] ?? fallback)) changed[key] = current[key] ?? fallback;
                  }
                  // Empty strings clear only edited fields; do not remove a
                  // whole route that may have concurrent changes elsewhere.
                  if (Object.keys(changed).length) routes[role] = changed;
                }
                if (Object.keys(routes).length) patch.workerModels = routes;
                else delete patch.workerModels;
              }
              return patch;
          };
          const patch = configurationPatch();
          const preview = useConfigurationImpact(state.workspaceBinding, patch, [], configDirty);
          const fieldFor = message => {
            if (!message) return undefined;
            const fields = configFields.filter(({ name }) => Object.hasOwn(patch, name.split('.')[0]) && message.includes(name));
            const match = fields.find(({ name }) => name.includes('.')) || fields[0];
            return match?.name === 'tts' ? 'tts.engine' : match?.name;
          };
          const configImpact = { ...preview, field: fieldFor(preview.error) };
          const save = async () => {
            const ownerBinding = state.workspaceBinding;
            if (configImpact.data?.legacyDelivery?.length && !window.confirm(L('未固定接收位置的旧简报也会改投，企微不发送语音。确认切换默认通知渠道吗？',
              'This also changes delivery for older briefs without fixed destinations. WeCom sends text only. Change the default channel?'))) return;
            setBusy(true);
            try {
              const saved = Object.keys(patch).length ? await rpc('action', { type: 'workspace.config-update', config: patch, workspaceBinding: ownerBinding, expectedConfigHash: configHash.current, expectedImpactVersion: configImpact.data?.version }) : state;
              if (liveBinding.current !== ownerBinding) return;
              configHash.current = saved.workspace.sourceHash;
              adoptSaved(saved.workspace.config);
              await helpers.refresh().catch(() => {});
              setSaveState({ ok: true, message: L('已保存并重载生效。', 'Saved and reloaded.') });
            } catch (e) {
              if (liveBinding.current === ownerBinding) {
                const original = e.originalMessage || e.message || String(e);
                const field = fieldFor(original);
                setSaveState({ ok: false, original, field }); configImpact.refresh();
              }
            }
            finally { if (liveBinding.current === ownerBinding) setBusy(false); }
          };
          // F36: 密钥组——只写不回显；非空＝写入密钥库，勾选清除＝清空该位，
          // 其余不动。走独立 action（workspace.secret-update），与 AGENTS.md 解耦。
          const SECRET_FIELDS = [
            ['feishuAppId', L('飞书 App ID', 'Feishu App ID')],
            ['feishuAppSecret', L('飞书 App Secret', 'Feishu App Secret')],
            ['pgDsn', L('PostgreSQL DSN', 'PostgreSQL DSN')],
            ['volcTtsKey', L('豆包语音密钥', 'Volcengine voice key')],
          ].filter(([key]) => maintenance ? key === 'pgDsn' : feishuCredentials ? key.startsWith('feishu') : key !== 'pgDsn');
          const secretPlaceholder = (secrets, key) => {
            const s = secrets && secrets[key];
            return s && s.set ? (s.source === 'env' ? L('已设置（来源：环境变量）', 'Set (from env var)') : L('已设置（来源：密钥库）', 'Set (from secret store)')) : L('未设置——在此填写', 'Not set — enter here');
          };
          const secretHelper = (secrets, key, clearing) => clearing
            ? L('保存后将清除密钥库中的该值（环境变量不受影响）。', 'Saving clears this value from the store (env vars, if any, stay).')
            : secrets?.[key]?.source === 'env' ? L('当前使用环境变量，修改这里不会覆盖它。', 'An environment variable is in use; edits here do not override it.')
            : L('留空保持；填写后替换。', 'Leave blank to keep; enter to replace.');
          const [secretDraft, setSecretDraft] = React.useState({});
          const [secretClears, setSecretClears] = React.useState({});
          const secretDirty = Object.values(secretDraft).some(value => String(value || '').trim()) || Object.values(secretClears).some(Boolean);
          const [sourceDirty, setSourceDirty] = React.useState(false);
          const dirty = configDirty || secretDirty || sourceDirty;
          React.useEffect(() => {
            if (!busy && saveState?.field) focusConfigField(saveState.field);
          }, [saveState, busy]);
          const secretKeys = SECRET_FIELDS.filter(([key]) => String(secretDraft[key] || '').trim() || secretClears[key]).map(([key]) => key);
          const secretImpact = useConfigurationImpact(state.workspaceBinding, {}, secretKeys, secretDirty);
          React.useEffect(() => {
            helpers.setFormDirty(dirty); onDirtyChange?.(dirty);
            return () => helpers.setFormDirty(false);
          }, [dirty, onDirtyChange]);
          const reset = () => {
            configHash.current = state.workspace?.sourceHash;
            adoptSaved(config);
            setSecretDraft({});
            setSecretClears({});
            setSaveState(null);
          };
          const saveSecrets = async () => {
            const ownerBinding = state.workspaceBinding;
            const values = {};
            let changed = false;
            for (const [key] of SECRET_FIELDS) {
              const draft = (secretDraft[key] || '').trim();
              if (draft) { values[key] = draft; changed = true; }
              else if (secretClears[key]) { values[key] = ''; changed = true; }
            }
            if (!changed) { setSaveState({ ok: true, message: L('密钥无改动。', 'No secret changes.') }); return; }
            setBusy(true);
            try {
              await rpc('action', { type: 'workspace.secret-update', values, workspaceBinding: ownerBinding, expectedImpactVersion: secretImpact.data?.version });
              if (liveBinding.current !== ownerBinding) return;
              setSecretDraft({}); setSecretClears({});
              await helpers.refresh().catch(() => {});
              if (liveBinding.current === ownerBinding) setSaveState({ ok: true, message: L('密钥已保存到工作区密钥库。', 'Secrets saved to the workspace store.') });
            } catch (e) { if (liveBinding.current === ownerBinding) { setSaveState({ ok: false, message: (e && e.message) || String(e) }); secretImpact.refresh(); } }
            finally { if (liveBinding.current === ownerBinding) setBusy(false); }
          };
          const tryVoice = async () => {
            setBusy(true);
            try { await rpc('action', { type: 'tts.test' }); setSaveState({ ok: true, message: L('试听已发送（使用当前已保存的配置）。', 'Sample sent (uses the saved config).') }); }
            catch (e) { setSaveState({ ok: false, message: L('试听失败：', 'Sample failed: ') + ((e && e.message) || e) }); }
            finally { setBusy(false); }
          };
          if (!config) return empty('code', 'blue', L('尚未绑定工作区', 'No workspace bound'), L('在接入与设置的「工作区与配置」绑定工作区后可编辑参数。', 'Bind a workspace via Workspace & config under Connections & setup to edit parameters.'));
          // F34: 保存/试听反馈随保存栏展示（sticky 常驻视口底）——原先渲染在
          // 表单顶部，用户在表单中下部点保存时错误在视口外不可见（走查 S6）。
          const context = helpers.repairContext;
          const repair = context && evidenceText(context.configVersion && state.workspace?.configVersion && context.configVersion !== state.workspace.configVersion
            ? { ...context, state: 'stale' } : context);
          return h('fieldset', { disabled: busy, style: { border: 0, padding: 0, margin: 0, minWidth: 0 }, 'data-testid': daily ? 'config-' + section : undefined },
            daily && h('div', { className: 'pa24-row pa24-between pa24-settings-title' },
              h('h2', null, L(...daily.title)),
              h('button', { type: 'button', onClick: () => setExpanded(daily.fields[0]), 'data-testid': 'config-expand' },
                icon('code'), L('查看全部参数', 'Show all settings'))),
            maintenance && sectionHead('code', L('维护配置', 'Maintain configuration'), L('环境变量引用与 PostgreSQL 凭据。', 'Environment references and PostgreSQL credentials.')),
            helpers.repairContext && h('section', { className: 'pa24-card', 'aria-label': L('修复上下文', 'Repair context') },
              h('h2', null, L('本次修复依据', 'Repair evidence')), h('p', null, repair.message),
              h('p', null, repair.impact), repair.nextSteps.map((step, index) => h('div', { key: index }, step)),
              h('button', { type: 'button', disabled: busy, onClick: () => void helpers.run(async () => {
                const scope = helpers.repairContext.scope.startsWith('source:') ? 'sources' : helpers.repairContext.scope.split('.')[0];
                await rpc('action', { type: 'health.check', workspaceBinding: state.workspaceBinding, scopes: [scope] }); await helpers.refresh(); helpers.openCard('healthcheck');
              }) }, L('修复后只读重验', 'Recheck after repair'))),
            !feishuCredentials && h(ConfigurationEvidence, { state, concise: true, revision: saveState, compact: !!daily }),
            full && h(SourceSettings, { key: state.workspaceBinding, helpers, compact: true, onDirtyChange: setSourceDirty }),
            (full || daily && section === 'preferences') && h('section', { className: 'pa24-card' },
              h('h2', null, daily ? L('日期与时间', 'Date and time') : L('模式与身份', 'Mode & identity')),
              row('mode', L('模式', 'Mode'), sel([['demo', L('体验模式', 'Demo')], ['feishu', L('飞书模式', 'Feishu')]], form.mode, v => set('mode', v)), form.mode === 'feishu' ? L('需要已设置的飞书应用凭据。', 'Feishu app credentials are required.') : null),
              row('larkProfile', L('lark-cli profile', 'lark-cli profile'), txt(form.larkProfile, v => set('larkProfile', v), { placeholder: 'default' }), L('lark-cli 的 profile 名；保持 default 时命令不带 --profile，与官方飞书插件用的是同一份当前配置。', 'The lark-cli profile name; keep default and commands carry no --profile, the same current configuration the official Feishu plugin uses.')),
              row('ownerOpenId', L('主人 OpenID', 'Owner OpenID'), h('div', { className: 'pa24-row', style: { flexWrap: 'nowrap' } },
                txt(form.ownerOpenId, v => set('ownerOpenId', v), { readOnly: true, style: { flex: 1, minWidth: 0 } }),
                h('button', { type: 'button', className: 'pa24-quiet', onClick: () => (authOpenId ? set('ownerOpenId', authOpenId) : setSaveState({ ok: false, message: L('先在「飞书接入」运行检查，读到登录账号后再应用。', 'Run the Feishu access check first to read the signed-in account.') })) }, L('应用登录账号', 'Apply signed-in account'))),
                L('身份字段只读；一键应用当前登录账号的 open_id' + (authOpenId ? '' : diagChecked ? '（检查过，尚未读到登录账号）' : '（在「接入」分类运行检查后可获取）') + '。', 'Identity is read-only; one-click apply of the signed-in account\'s open_id' + (authOpenId ? '' : diagChecked ? ' (checked, no signed-in account read yet)' : ' (run a check under Access to read it)') + '.')),
              row('extraBusinessSkills', L('业务 skill 放行面', 'Business skills'), h('textarea', { rows: 2, value: form.extraSkills, onChange: e => set('extraSkills', e.target.value), placeholder: 'standup-prep, my-routine' }, null), L('逗号或换行分隔的 kebab-case skill 名；点名目录外名会被过滤并在健康里提示。', 'Comma/newline-separated kebab-case skill names; unknown names are filtered with a health note.')),
              row('timeZone', L('时区', 'Time zone'), h('div', null, txt(form.timeZone, v => set('timeZone', v), { placeholder: 'Asia/Shanghai', list: 'pa24-tz-list' }),
                h('datalist', { id: 'pa24-tz-list' }, ['Asia/Shanghai', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'UTC'].map(z => h('option', { key: z, value: z })))), L('IANA 时区名，保存时即时校验。', 'IANA timezone name; validated on save.'))),
            (full || daily && section === 'notifications') && h('section', { className: 'pa24-card' },
              h('h2', null, daily ? L('默认通知渠道', 'Default notification channel') : L('渠道选择', 'Channels')),
              daily && h('p', null, L('更改默认渠道会影响新的通知和未固定投递位置的旧简报。企微只发文字。已固定位置的计划不变。', 'The new channel applies to new notifications and older briefs without a fixed destination. WeCom sends text only. Fixed destinations stay unchanged.')),
              row('calendarChannel', L('日程渠道', 'Calendar channel'), sel([['feishu', L('飞书', 'Feishu')], ['wecom', L('企微', 'WeCom')]], form.calendarChannel, v => set('calendarChannel', v)), L('日程事件的写入渠道。', 'Where calendar events are written.')),
              row('todoChannel', L('待办渠道', 'Todo channel'), sel([['feishu', L('飞书', 'Feishu')], ['wecom', L('企微', 'WeCom')]], form.todoChannel, v => set('todoChannel', v)), L('待办的写入渠道。', 'Where todos are written.')),
              row('notifyChannel', L('推送渠道', 'Push channel'), sel([['feishu', L('飞书', 'Feishu')], ['wecom', L('企微', 'WeCom')]], form.notifyChannel, v => set('notifyChannel', v)), L('用于智能跟进与汇报。时钟提醒走日历，企微仅支持单向推送。', 'Used for follow-ups and reports. Timed reminders use the calendar. WeCom is outbound only.')),
              daily && h('button', { type: 'button', onClick: () => helpers.openCard('digest') }, icon('calendarClock'), L('查看定时任务的发送位置', 'View scheduled task destinations'))),
            full && h('section', { className: 'pa24-card' },
              h('h2', null, L('飞书资源', 'Feishu resources')),
              row('folderToken', L('飞书文件夹', 'Feishu folder'), txt(form.folderToken, v => set('folderToken', v), { onBlur: e => set('folderToken', extractToken(e.target.value)), placeholder: L('粘贴文件夹链接或 token', 'Paste folder link or token') })),
              row('wikiNodeToken', L('知识库节点（可选）', 'Wiki node'), txt(form.wikiNodeToken, v => set('wikiNodeToken', v), { onBlur: e => set('wikiNodeToken', extractToken(e.target.value)), placeholder: L('粘贴知识库节点链接或 token，留空回退文件夹', 'Paste wiki node link or token; empty falls back to the folder') }), L('备忘与待审文档存入此节点；留空使用上方文件夹。', 'Memos and review documents go here; leave blank to use the folder above.')),
              row('tasklistId', L('任务清单', 'Task list'), txt(form.tasklistId, v => set('tasklistId', v), { onBlur: e => set('tasklistId', extractToken(e.target.value)), placeholder: L('粘贴任务清单链接或 guid', 'Paste task-list link or guid') })),
              row('calendarId', L('日历', 'Calendar'), txt(form.calendarId, v => set('calendarId', v), { placeholder: 'primary' }), L('默认 primary（本人日历）。', 'Defaults to primary (your calendar).'))),
            (full || daily && section === 'privacy') && h('section', { className: 'pa24-card' },
              h('h2', null, daily ? L('数据保留', 'Data retention') : L('运行参数', 'Runtime')),
              row('maxWorkers', L('并发数', 'Parallelism'), h('input', { type: 'number', min: 1, max: 8, step: 1, value: form.maxWorkers, onChange: e => set('maxWorkers', e.target.value) }), L('1–8 的整数。', 'An integer from 1 to 8.')),
              row('diagnosticRetentionDays', L('详细诊断保留天数', 'Diagnostic retention (days)'), h('input', { type: 'number', min: 1, max: 3650, step: 1, value: form.diagnosticRetentionDays, onChange: e => set('diagnosticRetentionDays', e.target.value) }), L('默认 90 天；仅清理技术诊断，运行快照、结果和动作回执长期保留。', 'Default: 90 days. Snapshots, results and action receipts remain.')),
              row('enabledWorkers', L('启用的 Worker', 'Enabled workers'), h('div', { style: { minWidth: 0 } }, WORKER_IDS.map(r =>
                h('label', { key: r, className: 'pa24-check' }, h('input', { type: 'checkbox', checked: form.enabledWorkers.includes(r), onChange: e => toggleIn('enabledWorkers')(r, e.target.checked) }), roleName(r))))),
              row('workerModels', L('模型路由', 'Model routes'), h('div', { style: { minWidth: 0 } },
                roleRows.length ? roleRows.map(role => h('div', { key: role, className: 'pa24-row', style: { flexWrap: 'nowrap', marginBottom: 6 } },
                  h('span', { style: { width: 86, fontSize: 12, color: 'var(--pa-muted)', flexShrink: 0 } }, roleName(role)),
                  txt(wmGet(role).provider || '', v => wmSet(role, { provider: v }), { placeholder: L('provider（留空继承默认）', 'provider (blank inherits default)'), 'aria-label': roleName(role) + L(' provider', ' provider') }),
                  txt(wmGet(role).model || '', v => wmSet(role, { model: v }), { placeholder: L('model（留空继承默认）', 'model (blank inherits default)'), 'aria-label': roleName(role) + L(' model', ' model') }),
                  h('label', { className: 'pa24-check', style: { margin: 0 } }, h('input', { type: 'checkbox', checked: !!wmGet(role).simplePersona, onChange: e => wmSet(role, { simplePersona: e.target.checked }), 'aria-label': roleName(role) + L(' 精简提示词', ' simple persona') }), L('精简', 'Simple'))))
                  : h('p', { className: 'pa24-meta' }, L('先勾选上方 Worker。', 'Check a worker above first.'))),
                L('按角色覆盖 provider/model，留空即继承默认路由。', 'Per-role provider/model overrides; blank fields inherit the default route.'),
                form.enabledWorkers.includes('handwriting') && !(form.workerModels.handwriting && (form.workerModels.handwriting.model || form.workerModels.handwriting.provider)) && h('p', { className: 'pa24-meta', style: { color: 'var(--pa-amber)' } }, L('已启用手写整理但未配置视觉模型路由——该能力将不可用。', 'Handwriting is enabled without a vision model route and will be unavailable.'))),
              full && h(BudgetConfigFields, { value: form.budget, onChange: value => set('budget', value) }),
              daily && h('div', { className: 'pa24-helper' },
                h('h3', null, L('谁能访问', 'Who has access')),
                h('p', null, L('只有本地会话能使用你放行的扩展工具。工作区内的长期记忆由你管理。', 'Only local sessions can use extra tools you allow. You control the workspace’s long-term memories.')),
                h('div', { className: 'pa24-row pa24-settings-title' },
                  h('button', { type: 'button', onClick: () => setExpanded('extraLocalTools') }, icon('shield'), L('管理工具授权', 'Manage tool permissions')),
                  h('button', { type: 'button', onClick: () => helpers.openCard('memory') }, icon('memory'), L('查看与管理记忆', 'Manage memories')),
                  h('button', { type: 'button', onClick: () => helpers.openCard('weixin') }, icon('chat'), L('管理微信绑定', 'Manage WeChat binding')))),
              full && h('details', { id: 'pa24-extra-tools', style: { marginTop: 4 } }, h('summary', null, L('本地扩展工具', 'Local extra tools')),
                h('div', { style: { minWidth: 0, paddingTop: 6 } }, KNOWN_EXTRA.map(x =>
                  h('label', { key: x, className: 'pa24-check' }, h('input', { type: 'checkbox', checked: form.extraKnown.includes(x), onChange: e => toggleIn('extraKnown')(x, e.target.checked) }), x)),
                  h('p', { className: 'pa24-meta' }, L('本地会话额外放行的工具；精确 qwennote 工具名经对话维护。腾讯文档经加载器按需载入，用通配放行。', 'Extra tools allowed in the local session; precise qwennote tool names are maintained in chat. Tencent Docs loads its tools on demand, so it goes by the wildcard.'))))),
            // F36: 密钥值只写不回显——进工作区密钥库（.24pa/secrets.json，0600），
            // 永不进 AGENTS.md/系统提示/备份；环境变量（下方引用名）存在时优先。
            !daily && h('section', { className: 'pa24-card' },
              h('h2', null, maintenance ? L('PostgreSQL 凭据', 'PostgreSQL credentials') : feishuCredentials ? L('飞书机器人凭据', 'Feishu bot credentials') : L('密钥', 'Secrets')),
              feishuCredentials && h('p', null, L('只填写缺少的应用凭据。请勿粘贴到聊天中。', 'Enter only missing bot credentials here. Keep them out of chat.')),
              SECRET_FIELDS.map(([key, label]) => row(key, label, h('div', { className: 'pa24-row', style: { flexWrap: 'nowrap' } },
                txt(secretDraft[key] || '', v => { setSecretDraft(d => ({ ...d, [key]: v })); setSecretClears(c => ({ ...c, [key]: false })); setSaveState(null); }, { type: 'password', autoComplete: 'new-password', placeholder: secretPlaceholder(state.secrets, key), style: { flex: 1, minWidth: 0 } }),
                h('button', { type: 'button', className: 'pa24-quiet', 'aria-pressed': secretClears[key] ? 'true' : 'false', onClick: () => {
                  const clear = !secretClears[key]; setSecretClears(c => ({ ...c, [key]: clear }));
                  if (clear) setSecretDraft(d => ({ ...d, [key]: '' })); setSaveState(null);
                } }, secretClears[key] ? L('撤销清除', 'Undo clear') : L('清除', 'Clear'))),
                secretHelper(state.secrets, key, secretClears[key]))),
              h(ConfigurationImpact, { impact: secretImpact }),
              h('div', { className: 'pa24-row' },
                h('button', { type: 'button', className: 'pa24-quiet', disabled: busy || !secretDirty || !secretImpact.ready, onClick: () => void saveSecrets() }, icon('shield', { width: 15, height: 15 }), L('保存密钥', 'Save secrets')),
                h('span', { className: 'pa24-meta' }, L('只写不回显。密钥通过此按钮单独保存。', 'Write-only. Save secrets separately with this button.')))),
            maintenance && h('section', { className: 'pa24-card' },
              h('h2', null, L('环境变量引用', 'Environment variable references')),
              row('storage', L('存储', 'Storage'), h('strong', null, config.storage === 'postgres' ? 'PostgreSQL' : 'SQLite'), L('切换存储后端涉及数据迁移，请按初始化指南的迁移流程办理。', 'Switching backends involves data migration — follow the migration procedure in the init guide.')),
              row('appIdEnv', L('App ID 引用', 'App ID ref'), txt(form.appIdEnv, v => set('appIdEnv', v), { placeholder: 'PA24_FEISHU_APP_ID' }), L('可选：环境变量引用名；同名环境变量存在时优先于密钥库。', 'Optional env-var reference; a set env var overrides the secret store.')),
              row('appSecretEnv', L('App Secret 引用', 'App Secret ref'), txt(form.appSecretEnv, v => set('appSecretEnv', v), { placeholder: 'PA24_FEISHU_APP_SECRET' }), L('可选：环境变量引用名；同名环境变量存在时优先于密钥库。', 'Optional env-var reference; a set env var overrides the secret store.')),
              row('tts.volcKeyEnv', L('语音密钥引用', 'Voice key reference'), txt(form.tts.volcKeyEnv, v => setTts('volcKeyEnv', v), { placeholder: 'VOLC_TTS_KEY' }), L('可选：环境变量优先；密钥值在参数配置中填写。', 'Optional: environment values take priority; enter the key in Configuration.')),
              row('pgDsnEnv', L('PG DSN 引用', 'PG DSN ref'), txt(form.pgDsnEnv, v => set('pgDsnEnv', v), { placeholder: 'PA24_PG_DSN' }), config.storage === 'sqlite' ? L('SQLite 模式不使用。', 'Unused under SQLite.') : L('可选：环境变量引用名；同名环境变量存在时优先于密钥库。', 'Optional env-var reference; a set env var overrides the secret store.'))),
            (full || daily && section === 'preferences') && h('section', { className: 'pa24-card', id: 'pa24-tts-config' },
              h('h2', null, daily ? L('晨报与复盘语音', 'Voice for briefings and reviews') : L('语音 TTS（晨报复盘）', 'Voice TTS (digests)')),
              daily && form.tts.engine !== 'none' && h('p', { className: 'pa24-meta' }, L('首次启用前，在全部参数中确认本地部署位置或云服务密钥。每项计划的语音开关单独设置。', 'Before first use, check the local installation or cloud key in all settings. Each plan has its own voice switch.')),
              row('tts.engine', L('语音引擎', 'Voice engine'), sel([['none', L('不启用', 'Off')], ['melo', L('Melo 本地', 'Melo local')], ['volcengine', L('豆包云', 'Volcengine')]], form.tts.engine, v => setTts('engine', v))),
              form.tts.engine === 'volcengine' && row('tts.voice', L('音色', 'Voice'), h('div', { className: 'pa24-row', style: { flexWrap: 'nowrap' } },
                sel(form.tts.voice && !VOICES.some(o => o.value === form.tts.voice) ? [[form.tts.voice, form.tts.voice], ...VOICES.map(o => [o.value, o.label])] : [['', L('请选择音色', 'Choose a voice')], ...VOICES.map(o => [o.value, o.label])], form.tts.voice, v => setTts('voice', v)),
                h('button', { type: 'button', className: 'pa24-quiet', disabled: busy, onClick: () => void tryVoice() }, icon('chat', { width: 15, height: 15 }), L('试听', 'Sample'))), L('试听发送到飞书，使用当前已保存的配置。', 'The sample goes to Feishu using the saved config.')),
              form.tts.engine === 'melo' && row('tts.meloDir', L('部署目录', 'Deploy dir'), txt(form.tts.meloDir, v => setTts('meloDir', v), { placeholder: '/opt/melo-tts' }), L('melo 部署目录（绝对路径）。', 'melo deployment directory (absolute path).'))),
            // F34: 保存栏与三个分组同层级（此前被嵌进「运行参数」section，
            // sticky 包含块被钳制导致首屏不可见——走查 P1 回归锚点见
            // client.test.mjs「表单结构守卫」）；保存/试听反馈随栏展示。
            h('div', { className: 'pa24-form-actions' },
              h(ConfigurationImpact, { impact: configImpact }),
              saveState && h('div', { role: saveState.ok ? 'status' : 'alert', className: saveState.ok ? 'pa24-example' : 'pa24-error', style: { flex: '1 1 100%', margin: 0 } }, icon(saveState.ok ? 'check' : 'alert', { width: 16, height: 16 }), h('span', { style: { minWidth: 0, overflowWrap: 'anywhere' }, title: saveState.original }, saveState.original ? technicalText(saveState.original) : saveState.message),
                saveState.field && h('button', { type: 'button', onClick: () => focusConfigField(saveState.field) }, L('定位字段', 'Go to field'))),
              h('button', { type: 'button', className: 'pa24-quiet', disabled: busy || (!configDirty && !secretDirty), onClick: reset }, icon('close', { width: 16, height: 16 }), L('重置修改', 'Reset changes')),
              feishuCredentials ? h('button', { type: 'button', disabled: busy || secretDirty, onClick: () => helpers.openCard('feishu') }, L('返回飞书接入', 'Back to Feishu setup'))
                : h('button', { type: 'button', className: 'pa24-primary', disabled: busy || !configDirty || !configImpact.ready, onClick: () => void save() }, icon('check', { width: 16, height: 16 }), busy ? L('保存中…', 'Saving…') : L('保存并重载', 'Save & reload')),
              h('span', { className: 'pa24-meta', role: 'status' }, configDirty ? L('参数有未保存修改', 'Unsaved configuration changes') : secretDirty ? L('密钥有未保存修改，请点「保存密钥」', 'Unsaved secrets — use Save secrets') : L('参数无未保存修改', 'No unsaved parameter changes'))));
        }

        const homeCoverage = data => {
          if (!data?.sources) return L('来源读取中', 'Reading sources');
          const enabled = data.sources.filter(row => row.state !== 'disabled');
          if (!enabled.length) return data.sources.length ? L('来源均已停用', 'All sources disabled') : L('尚未登记来源', 'No sources registered');
          const complete = enabled.filter(row => row.state === 'complete').length;
          return L(`${complete} / ${enabled.length} 个完整来源`, `${complete} / ${enabled.length} complete sources`);
        };
        const homeAvailable = (data, value) => {
          if (!data?.sources?.some(row => row.state !== 'disabled')) return null;
          return data.complete || value > 0 ? value : null;
        };
        function HomeMetric({ name, label, value, detail, onClick, tone = 'blue', testId, partial }) {
          const attention = value > 0 && tone !== 'blue';
          return h('button', { type: 'button', className: 'pa24-home-metric pa24-tone-' + tone + (attention ? ' attention' : ''), onClick, 'data-testid': testId },
            icon(name, { width: 17, height: 17 }), h('span', null, label, detail && h('small', null, detail)),
            partial && value > 0 && h('small', null, L('部分', 'Partial')),
            h('strong', null, value ?? '—'), icon('arrow', { width: 14, height: 14 }));
        }
        function HomeCalendarRow({ event, data, tz }) {
          const range = calendarRange(event, tz), conflict = data.conflicts.some(pair => pair.a === event.objectId || pair.b === event.objectId);
          return h('article', { className: 'pa24-home-event', 'data-testid': 'home-calendar-event' },
            h('div', { className: 'pa24-home-event-time' }, range.allDay ? L('全天', 'All day') : range.startTime,
              h('small', null, range.allDay ? calendarDay(event.start, range.zone) : range.endDay === range.startDay ? range.endTime : range.endDay)),
            h('div', { className: 'pa24-home-event-body' },
              h('div', { className: 'pa24-row pa24-between' }, h('h3', null, event.summary || L('无标题', 'Untitled')),
                h('div', { className: 'pa24-row' }, conflict && badge(L('时间冲突', 'Conflict'), 'amber', 'alert'), event.stale && badge(L('保存观察', 'Saved'), 'neutral', 'clock'))),
              h('p', { className: 'pa24-meta' }, range.detail + ' · ' + range.zone),
              h('div', { className: 'pa24-home-event-meta' }, h('span', { className: 'pa24-meta' }, event.locations.map(row => row.sourceName).join(L('、', ', '))),
                event.locations.map(row => h('span', { key: row.sourceId }, originalLink(row))))));
        }
        function HomeCalendarBoard({ data, error, helpers }) {
          const { tz } = helpers, events = data?.events || [], next = data?.next || null;
          const timeline = events.filter(event => event.objectId !== next?.objectId).slice(0, next ? 4 : 5);
          const open = () => helpers.openCalendar({ date: calendarDay(new Date(), tz || 'Asia/Shanghai'), period: 'day', offset: 0 });
          return h('section', { className: 'pa24-card pa24-home-board', 'aria-label': L('今日日程看板', 'Today calendar board'), 'data-testid': 'home-calendar-board' },
            h('div', { className: 'pa24-home-board-head' }, h('div', null, h('h2', null, icon('calendarRange'), L('今日日程', 'Today’s calendar')),
              data && h('p', null, homeCoverage(data), data.conflicts.length > 0 && L(` · ${data.conflicts.length} 处冲突`, ` · ${data.conflicts.length} conflict(s)`))),
              h('button', { type: 'button', className: 'pa24-quiet', onClick: open }, L('查看全部', 'View all'), icon('arrow', { width: 14, height: 14 }))),
            h('div', { className: 'pa24-home-filters' },
              h(HomeMetric, { name: 'calendarRange', label: L('今日安排', 'Today’s events'), value: homeAvailable(data, data?.count), partial: !data?.complete, onClick: open, testId: 'home-metric-calendar' })),
            h(SourceQueryState, { data, error, busy: helpers.refreshing, onRetry: () => void helpers.refresh().catch(() => {}), tz, compact: true }),
            data && (events.length || next ? h('div', { className: 'pa24-home-list' },
              next && h(CalendarNext, { data, tz }), timeline.map(event => h(HomeCalendarRow, { key: event.objectId, event, data, tz })),
              data.count > 5 && h('p', { className: 'pa24-meta' }, L('这里只预览 5 项，请查看全部日程。', 'Previewing 5 events. Open the calendar to see all.')))
              : h('p', null, !data.complete ? L('请到日程中核验来源，确认今天的安排。', 'Check sources in Calendar to confirm today’s events.')
                : data.fresh ? L('今天没有日程', 'No events today') : L('保存的完整观察为空', 'Saved complete observations are empty'))));
        }
        function HomeTodoRow({ task, helpers }) {
          const { tz } = helpers;
          const due = task.dueDate || (task.dueAt ? date(task.dueAt, tz) : L('未设置截止', 'No deadline'));
          const bucket = ({ overdue: [L('已逾期', 'Overdue'), 'amber'], today: [L('今日到期', 'Due today'), 'blue'], upcoming: [L('以后到期', 'Upcoming'), 'neutral'], undated: [L('无截止', 'No date'), 'neutral'] })[task.bucket] || [L('待核验', 'Unverified'), 'amber'];
          const url = /^https?:\/\//.test(task.url || '') ? task.url : null;
          return h('article', { className: 'pa24-home-todo-row', 'data-testid': 'home-todo-row' },
            h('div', { className: 'pa24-home-todo-head' }, h('div', { className: 'pa24-home-todo-main' }, h('h3', null, task.summary || L('无标题', 'Untitled')),
              h('p', { className: 'pa24-meta' }, (task.assignees || []).map(person => person.name || person.id).join(L('、', ', ')) || L('负责人待核验', 'Assignee unverified'))), badge(bucket[0], bucket[1], 'clock')),
            h('p', { className: 'pa24-meta' }, due + (task.stale ? L(' · 保存观察，业务状态以原平台为准', ' · Saved observation; platform status is authoritative') : '')),
            h('div', { className: 'pa24-home-todo-foot' }, h('span', { className: 'pa24-meta' }, (task.locations || []).map(row => row.sourceName).join(L('、', ', '))),
              h('div', null, (task.workItemIds || []).slice(0, 2).map(id => h('button', { key: id, type: 'button', className: 'pa24-quiet', onClick: () => helpers.openRuns({ kind: 'work', workId: id, range: 'all' }) }, icon('pulse', { width: 12, height: 12 }), L('关联交办', 'Linked work'))),
                url && h('a', { className: 'pa24-link-button', href: url, target: '_blank', rel: 'noreferrer' }, icon('external', { width: 12, height: 12 }), L('原待办', 'Original')))));
        }
        function HomeTodoBoard({ data, error, helpers }) {
          const tasks = (data?.tasks || []).filter(task => task.status === 'open').slice(0, 6);
          const open = deadline => helpers.openTodos({ status: 'open', deadline, offset: 0 });
          return h('section', { className: 'pa24-card pa24-home-board', 'aria-label': L('优先待办看板', 'Priority todo board'), 'data-testid': 'home-todo-board' },
            h('div', { className: 'pa24-home-board-head' }, h('div', null, h('h2', null, icon('tasks'), L('优先待办', 'Priority todos')),
              data && h('p', null, homeCoverage(data), data.complete && L(` · ${data.counts.open} 项未完成`, ` · ${data.counts.open} open`))),
              h('button', { type: 'button', className: 'pa24-quiet', onClick: () => open('all') }, L('查看全部', 'View all'), icon('arrow', { width: 14, height: 14 }))),
            h('div', { className: 'pa24-home-filters' },
              h(HomeMetric, { name: 'clock', label: L('逾期待办', 'Overdue'), value: homeAvailable(data, data?.counts.overdue), partial: !data?.complete, onClick: () => open('overdue'), tone: 'amber', testId: 'home-metric-overdue' }),
              h(HomeMetric, { name: 'tasks', label: L('今日到期', 'Due today'), value: homeAvailable(data, data?.counts.today), partial: !data?.complete, onClick: () => open('today'), testId: 'home-metric-today' })),
            h(SourceQueryState, { data, error, busy: helpers.refreshing, onRetry: () => void helpers.refresh().catch(() => {}), tz: helpers.tz, domain: 'todo', compact: true }),
            data && (tasks.length ? h('div', { className: 'pa24-home-list' }, tasks.map(task => h(HomeTodoRow, { key: task.objectId, task, helpers })),
              data.counts.open > tasks.length && h('p', { className: 'pa24-meta' }, L(`这里只预览 ${tasks.length} 项，请查看全部待办。`, `Previewing ${tasks.length} todos. Open Todos to see all.`)))
              : h('p', null, !data.complete ? L('请到待办中核验来源，确认还有哪些事要做。', 'Check sources in Todos to see what still needs doing.')
                : data.fresh ? L('当前没有未完成待办', 'No open todos') : L('保存观察中没有未完成待办', 'No open todos in saved observations'))));
        }
        function HomeAssistantStatus({ helpers }) {
          const { extra } = helpers, rawRuns = extra.runs, rawPlans = extra.plans;
          const runs = rawRuns && ['runs24', 'failed24', 'delivery_failed24', 'delivery_unknown24'].every(key => Number.isSafeInteger(rawRuns[key])) ? rawRuns : null;
          const plans = rawPlans && ['total', 'enabled', 'paused', 'blocked'].every(key => Number.isSafeInteger(rawPlans[key])) ? rawPlans : null;
          const stats = runs ? [[runs.runs24, L('24 小时运行', '24h runs')], [runs.failed24, L('执行失败', 'Execution failed')], [runs.delivery_failed24, L('投递失败', 'Delivery failed')], [runs.delivery_unknown24, L('投递待核对', 'Delivery unknown')]] : [];
          const warnings = [];
          if (!plans || !runs) warnings.push(extra._status === 'loading' ? L('正在读取…', 'Loading…') : L('状态待核对', 'Check status'));
          if (plans?.blocked || plans?.timingError) warnings.push(L('有定时任务需要检查', 'Check scheduled tasks'));
          if (runs?.failed24 || runs?.delivery_failed24 || runs?.delivery_unknown24) warnings.push(L('有运行或投递需要核对', 'Check runs and deliveries'));
          const message = warnings.length ? warnings.join(' · ')
            : plans.next ? L('下次运行 ', 'Next run ') + date(plans.next.at, plans.next.timeZone || helpers.tz) + ' · ' + (plans.next.timeZone || helpers.tz)
            : plans.total ? L('暂无已核验触发时间', 'No verified occurrence') : L('暂无定时任务', 'No scheduled tasks');
          return h('details', { className: 'pa24-home-more', 'data-testid': 'home-assistant-status' },
            h('summary', null, L('助理状态与定时任务', 'Assistant status and scheduled tasks'), h('span', null, message)),
            h('div', { className: 'pa24-home-assistant' },
            h('section', null, h('h3', null, icon('pulse'), L('运行与投递', 'Runs & delivery')),
              runs ? h('div', { className: 'pa24-home-runstats' }, stats.map(([value, label]) => h('div', { className: 'pa24-home-runstat', key: label }, h('strong', null, value), h('span', null, label))))
                : h('p', { className: 'pa24-meta' }, extra._errors?.runs || (rawRuns ? L('运行摘要响应不完整', 'Incomplete run summary') : L('正在读取运行摘要…', 'Reading run summary…'))),
              Number.isSafeInteger(runs?.active_work) && h('p', { className: 'pa24-meta' }, L(`进行中交办 ${runs.active_work}`, `${runs.active_work} active work item(s)`)),
              h('button', { type: 'button', className: 'pa24-quiet', onClick: () => helpers.openRuns({ kind: 'runs', range: '7', includeUnresolved: true }) }, L('查看运行记录', 'View run history'), icon('arrow', { width: 13, height: 13 }))),
            h('section', null, h('h3', null, icon('calendarClock'), L('下一次定时任务', 'Next scheduled task')),
              plans ? h('div', { className: 'pa24-home-plan-next' }, plans.next ? h(React.Fragment, null, h('strong', null, plans.next.title), h('p', null, date(plans.next.at, plans.next.timeZone || helpers.tz) + ' · ' + (plans.next.timeZone || helpers.tz)))
                : h('strong', null, plans.total === 0 ? L('暂无定时计划', 'No scheduled tasks') : L('暂无已核验触发时间', 'No verified occurrence')),
                h('p', null, L(`启用 ${plans.enabled} · 暂停 ${plans.paused} · 需处理 ${plans.blocked}`, `${plans.enabled} enabled · ${plans.paused} paused · ${plans.blocked} blocked`)))
                : h('p', { className: 'pa24-meta' }, extra._errors?.plans || (rawPlans ? L('计划摘要响应不完整', 'Incomplete plan summary') : L('正在读取计划摘要…', 'Reading plan summary…'))),
              h('button', { type: 'button', className: 'pa24-quiet', onClick: () => plans?.next ? helpers.openPlan(plans.next.id) : helpers.openCard('digest') }, L('管理定时任务', 'Manage scheduled tasks'), icon('arrow', { width: 13, height: 13 })))));
        }
        function HomeWorkPlanning({ helpers }) {
          const [draftKind, setDraftKind] = React.useState(''), [notice, setNotice] = React.useState('');
          const snapshot = helpers.extra.workPlanning;
          const data = snapshot?.date && snapshot.timeZone && (!snapshot.plan || Array.isArray(snapshot.plan.content?.items)) ? snapshot : null;
          const plan = data?.plan, accepted = plan?.content.accepted;
          const review = data?.review || data?.previousReview;
          const focuses = data?.focus?.content.items || [];
          // Each snapshot has its own order. A withheld row has no id to match across versions.
          const originalOrder = (items = [], hidden = []) => {
            const rows = items.slice();
            for (const position of hidden) rows.splice(position - 1, 0, null);
            return rows;
          };
          const proposals = originalOrder(plan?.content.items, plan?.content.hiddenPositions);
          const current = accepted ? originalOrder(accepted.items, accepted.hiddenPositions) : proposals;
          const newer = accepted && plan.revision > accepted.revision;
          const restricted = proposals.includes(null) || current.includes(null);
          const pending = !accepted ? [] : newer ? proposals : restricted
            ? (proposals.length > current.length ? proposals : [])
            : proposals.filter(item => !accepted.items.some(saved => saved.id === item.id));
          const proposalLabel = newer ? L('查看尚未采纳的新建议', 'View the new proposal')
            : restricted ? L('查看原建议', 'View the original proposal') : L('查看其他未采纳建议', 'View other proposals');
          const draftText = kind => {
            const context = data ? L(`工作日期 ${data.date}（${data.timeZone}），近期重点版本 ${data.focus?.revision ?? 0}，每日计划版本 ${plan?.revision ?? 0}。`, `Work date ${data.date} (${data.timeZone}), focus revision ${data.focus?.revision ?? 0}, daily plan revision ${plan?.revision ?? 0}.`) : '';
            const requests = {
              focus: L('请先读取当前近期重点，和我确认近期最重要的1–3个成果及完成标准，再按我的明确选择更新。', 'Read my current focus and help me confirm 1–3 near-term outcomes and completion criteria before updating my choices.'),
              plan: L('请核对已确认重点、真实日程待办和最近复盘，提出今天最值得做的事、理由和下一步。时间不够时给出取舍选项。先讨论，未采纳前不写入日历。', 'Check confirmed focus, actual calendars and todos, and the latest review. Propose today’s priorities, reasons, and next actions. Explain tradeoffs if time is short. Discuss before adopting; do not create calendar events yet.'),
              review: L('请读取当天已采纳安排及最新业务状态，复盘进展并提出后续调整。未知原因不要推断，只问影响下一步的关键问题。', 'Read the adopted plan and current work status, review progress, and propose adjustments. Do not infer unknown causes; ask only a question that affects the next step.'),
            };
            return `${context}\n${requests[kind]}`.trim();
          };
          const draft = draftKind ? draftText(draftKind) : '';
          const draftRef = React.useRef(null), trigger = React.useRef(null);
          React.useEffect(() => { if (draftKind) draftRef.current?.focus(); }, [draftKind]);
          const makeDraft = kind => {
            trigger.current = document.activeElement;
            setDraftKind(kind); setNotice('');
            if (draftKind === kind) draftRef.current?.focus();
          };
          const dismiss = () => { setDraftKind(''); trigger.current?.focus(); };
          const accessNotice = L('暂时无法确认授权。请核对原来源或交办的查看权限，再刷新首页。',
            'Access could not be verified. Check your permissions for the original source or assignment, then refresh the home page.');
          const missingNotice = (missing = []) => {
            if (!missing.length) return null;
            const diagnostics = [];
            const lines = missing.map(message => {
              if (/^因来源或交办授权变化/u.test(message)) return accessNotice;
              if (/^缺少复盘对应的原采纳项/u.test(message)) return L('缺少对应的采纳记录。请按复盘日期和版本核对原计划。',
                'The adopted item is missing. Check the original plan for the date and revision shown in this review.');
              const translated = knownText(message);
              if (translated == null) diagnostics.push(message);
              return L('数据缺失：', 'Missing data: ') + (translated ?? technicalText(message));
            });
            return h('p', { className: 'pa24-meta', role: 'status', title: diagnostics.join('\n') || undefined }, lines.join(' '));
          };
          const legacyNotice = ({ legacyGaps }) => legacyGaps?.length > 0 && h('p', { className: 'pa24-meta' },
            badge(L('待核对', 'Check needed'), 'amber', 'alert'), ' ',
            legacyGaps.map(gap => {
              if (/^原记录缺少关联用途。$/u.test(gap)) return L('原记录缺少关联用途。', 'The original record does not say why this was linked.');
              if (/^原记录缺少来源或观测依据。$/u.test(gap)) return L('原记录缺少来源或核验记录。', 'The source or verification record is missing.');
              return technicalText(gap);
            }).join(' '), L('请核对原始记录再判断进展。', ' Check the original records before assessing progress.'));
          const position = index => L(`第 ${index + 1} 项 · `, `Item ${index + 1} · `);
          const renderItems = (items, confirmed) => h('div', { className: 'pa24-home-list' }, items.map((item, index) => {
            const n = index + 1;
            if (!item) return h('p', { key: 'hidden-' + n, className: 'pa24-home-todo-row' }, badge(confirmed
              ? L(`采纳项 ${n} 已隐藏`, `Adopted item ${n} hidden`) : L(`建议第 ${n} 项已隐藏`, `Proposal ${n} hidden`), 'amber', 'alert'));
            return h('article', { className: 'pa24-home-todo-row', key: 'item-' + item.id },
              h('div', { className: 'pa24-home-todo-head' }, h('strong', null, items.includes(null) && position(index), item.title), badge(confirmed ? L('已采纳', 'Adopted') : L('建议', 'Proposed'), confirmed ? 'green' : 'blue', confirmed ? 'check' : 'tasks')),
              legacyNotice(item),
              h('p', null, L('下一步：', 'Next: ') + item.nextAction),
              h('details', null, h('summary', null, L('成果与安排依据', 'Outcome and rationale')),
                h('p', null, item.outcome), h('p', { className: 'pa24-meta' }, L('优先理由：', 'Why: ') + item.reason),
                h('p', { className: 'pa24-meta' }, item.estimateMinutes == null ? L('估时待确认', 'Estimate unknown') : L(`预计 ${item.estimateMinutes} 分钟`, `Estimated ${item.estimateMinutes} minutes`),
                  item.start ? ` · ${calendarTime(item.start, helpers.tz)}–${calendarTime(item.end, helpers.tz)}` : L(' · 尚未安排时间块', ' · No time block yet'))));
          }));
          const statusLabels = { completed: L('已完成', 'Completed'), progress: L('推进中', 'In progress'), blocked: L('受阻', 'Blocked'), changed: L('主动调整', 'Adjusted'), unknown: L('待核实', 'Unknown') };
          return h('section', { className: 'pa24-card pa24-home-board', 'data-testid': 'home-work-planning', 'aria-label': L('今日工作', 'Today’s work') },
            h('div', { className: 'pa24-home-board-head' }, h('h2', null, icon('sunrise'), L('今日工作', 'Today’s work'))),
            !data ? h('p', { role: helpers.extra._errors?.calendar ? 'alert' : 'status', className: 'pa24-meta' }, helpers.extra._errors?.calendar || (helpers.extra._status === 'loading'
              ? L('正在读取今日工作…', 'Loading today’s work…') : L('规划记录暂不可用，请刷新重试。', 'Planning records unavailable. Refresh to retry.'))) : h(React.Fragment, null,
              plan?.content.decisions?.length > 0 && h('div', { role: 'note', className: 'pa24-home-choice' }, h('h3', null, L('待你决定', 'Your decision needed')), h('ul', null, plan.content.decisions.map((decision, index) => h('li', { key: index }, decision)))),
              missingNotice(plan?.content.evidence?.missing),
              current.length ? renderItems(current, !!accepted) : h('p', null, L('今天还没有工作计划。先告诉我最想完成什么，我来帮你排个顺序。', 'No work plan yet. Tell me what matters most and I’ll help you prioritize.')),
              h('div', { className: 'pa24-row pa24-planning-actions' },
                helpers.button('chat', L('讨论安排', 'Discuss plan'), () => makeDraft('plan'), { 'data-testid': 'home-discuss' }),
                helpers.button('tasks', L('调整重点', 'Edit focus'), () => makeDraft('focus')),
                helpers.button('note', L('开始复盘', 'Review day'), () => makeDraft('review'))),
              draft && h('div', { className: 'pa24-home-planning-draft', onKeyDown: e => { if (e.key === 'Escape') dismiss(); } },
                h('label', { className: 'pa24-material-field' }, L('对话草稿', 'Chat draft'), h('textarea', { ref: draftRef, readOnly: true, rows: 4, value: draft })),
                h('div', { className: 'pa24-row' }, draftHandoff(helpers, draft) || helpers.button('chat', L('复制并打开对话', 'Copy and open chat'), async () => { try { await navigator.clipboard.writeText(draft); if (draftRef.current) { await helpers.openRobot(); setNotice('copied'); } } catch { setNotice('manual'); } }),
                  helpers.button('close', L('关闭草稿', 'Close draft'), dismiss)),
                h('p', { role: 'status', className: 'pa24-meta' }, notice === 'copied' ? L('已复制，请核对后发送。', 'Copied. Review and send in chat.') : notice === 'manual' ? L('请手动复制草稿并打开对话。', 'Copy the draft manually and open chat.') : L('尚未发送，请在对话中核对。', 'Nothing sent. Review the draft in chat.'))),
              focuses.length > 0 && h('details', null, h('summary', null, L('近期重点', 'Near-term focus')), h('ul', null, focuses.map(focus => h('li', { key: focus.id }, h('strong', null, focus.title), ' — ', focus.outcome,
                focus.until && h('span', { className: 'pa24-meta' }, L(` · 适用至 ${focus.until}`, ` · Through ${focus.until}`), focus.until < data.date ? L('（待更新）', ' (needs updating)') : ''))))),
              pending.length > 0 && h('details', { 'data-testid': 'home-work-proposals' }, h('summary', null, proposalLabel), renderItems(pending, false)),
              accepted?.resolvedDecisions?.length > 0 && h('details', null, h('summary', null, L('已确认的取舍', 'Confirmed tradeoffs')), h('ul', null, accepted.resolvedDecisions.map((decision, index) => h('li', { key: index }, decision)))),
              review && h('details', { 'data-testid': 'home-work-review' }, h('summary', null, L(`复盘 · ${review.content.date}`, `Review · ${review.content.date}`)),
                h('p', { className: 'pa24-meta' }, L(`对照已采纳版本 ${review.content.acceptedRevision}`, `Compared with adopted revision ${review.content.acceptedRevision}`)),
                missingNotice(review.content.missing),
                h('ul', null, originalOrder(review.content.results, review.content.hiddenPositions).map((result, index) => result
                  ? h('li', { key: 'item-' + result.itemId }, !!review.content.hiddenPositions?.length && position(index),
                    statusLabels[result.status] || statusLabels.unknown, ' · ', result.unknownReason === 'access'
                      ? L('原来源或交办授权已变化，暂时无法核实。', 'Access to the original source or assignment changed. Progress could not be verified during this review.')
                      : result.detail, legacyNotice(result))
                  : h('li', { key: 'hidden-' + index }, badge(L(`复盘第 ${index + 1} 项已隐藏`, `Review item ${index + 1} hidden`), 'amber', 'alert')))),
                review.content.adjustments.length > 0 && h(React.Fragment, null, h('h4', null, L('后续调整建议', 'Suggested adjustments')),
                  h('ul', null, review.content.adjustments.map((value, index) => h('li', { key: index }, value)))),
                review.content.question && h('p', null, L('待澄清：', 'Clarification: ') + review.content.question)),
              plan && h('p', { className: 'pa24-meta' }, L('采纳计划不会自动创建日程。', 'Adoption does not create calendar events.'))));
        }
        // A goal is a suggestion for this view only. Choosing one never runs it.
        function StartLandscape() {
          return h('svg', { viewBox: '0 0 320 180', 'aria-hidden': true, focusable: false, fill: 'none' },
            h('circle', { cx: 229, cy: 84, r: 59, fill: '#f5bc65', opacity: .78 }),
            h('path', { d: 'M12 180Q60 100 128 113T236 125Q285 106 320 60V180Z', fill: 'currentColor', opacity: .14 }),
            h('path', { d: 'M40 180Q116 145 165 155T320 103V180Z', fill: 'currentColor', opacity: .24 }),
            h('path', { d: 'M8 180Q104 82 179 142T320 140V180Z', fill: 'currentColor', opacity: .12 }),
            h('path', { d: 'M12 114C82 118 101 45 70 58S85 124 152 57', stroke: 'currentColor', strokeWidth: 1.7, strokeDasharray: '4 6', strokeLinecap: 'round' }),
            h('path', { d: 'm112 41 78-23-34 59-8-23-36-13Z', fill: 'var(--pa-brand)', stroke: 'var(--pa-brand)', strokeLinejoin: 'round', strokeWidth: 3 }),
            h('path', { d: 'm113 41 77-23-51 32Z', fill: '#fff', opacity: .92 }),
            h('path', { d: 'm139 50 51-32-42 36-9 14Z', fill: '#aac8f0' }));
        }

        // Only use the host's registered navigation service. Opening a plugin never grants access.
        const pluginNavigation = () => ctx.get?.('pluginNavigation');
        const componentLabel = state => ({
          missing: L('未安装', 'Not installed'), disabled: L('已安装，尚未启用', 'Installed, disabled'),
          pending: L('已安装，待加载', 'Installed, waiting to load'), failed: L('已安装，加载失败', 'Installed, load failed'),
          incompatible: L('版本或系统不兼容', 'Incompatible version or system'), broken: L('需修复', 'Repair needed'),
          loaded: L('组件已加载', 'Loaded'),
        }[state] || L('加载状态待核对', 'Load state unknown'));
        const componentHint = row => {
          if (row?.cli === 'config' || row?.cli === 'path') return L('已使用单独配置的程序。官方插件状态单列。', 'A separate command is configured. Plugin status is shown independently.');
          switch (row?.state) {
            case 'loaded': return L('登录和授权另行核对。', 'Check sign-in and access separately.');
            case 'missing': return L('用到这个应用时，再去 DSH 插件页安装。', 'Install from DSH Plugins when needed.');
            case 'disabled': return L('在 DSH 插件页确认启用，再返回检查。', 'Enable in DSH Plugins and check again.');
            case 'pending': return row.hmr
              ? L('稍后重新检查。仍未加载时，请维护人核对该实例的插件状态。', 'Check again shortly. If still pending, ask the operator to review this profile.')
              : L('该实例只在启动时加载。请维护人核对在办事项，取得中断许可后按原方式重启 DSH。', 'This profile loads at startup. Ask the operator to check ongoing work, obtain approval, then restart DSH as before.');
            case 'failed': return row.reload
              ? L('请在 DSH 插件页查看原因，修复后重试加载。', 'Check DSH Plugins, fix the issue and retry loading.')
              : L('请维护人核对当前实例的加载错误。需要重启时另行确认。', 'Ask the operator to check loading errors. Restart requires separate approval.');
            case 'incompatible': return L('请维护人核对当前 DSH、插件版本和操作系统。', 'Ask the operator to verify the DSH version, plugin and operating system.');
            case 'broken': return L('请核对已安装的组件、依赖和可执行文件。', 'Check installed files, dependencies and executable.');
            default: return L('请在 DSH 插件页核对后再检查。', 'Check in DSH Plugins, then refresh here.');
          }
        };

        function InstallationCheck({ state, offline, proceed, adjust, initiallyOpen = false }) {
          const [open, setOpen] = React.useState(initiallyOpen);
          const [check, setCheck] = React.useState(null);
          // Clear the previous view's result in the same render. Otherwise
          // Continue can receive keyboard focus and disappear on refresh.
          const toggleCheck = () => { setCheck(null); setOpen(!open); };
          const [revision, refresh] = React.useReducer(n => n + 1, 0);
          const binding = state.workspaceBinding ?? null;
          React.useEffect(() => {
            if ((!open && !adjust) || offline) return;
            const request = new AbortController();
            setCheck(null);
            rpc('installation', { workspaceBinding: binding }, request.signal).then(data => {
              if (!request.signal.aborted) setCheck(data?.workspaceBinding === binding && data?.setupState === state.setupState ? data : false);
            }, () => { if (!request.signal.aborted) setCheck(false); });
            return () => request.abort();
          }, [open, revision, offline, binding, state.setupState, state.setupToken]);
          React.useEffect(() => {
            if (!open) return;
            const refreshOnReturn = () => { if (!document.hidden) refresh(); };
            window.addEventListener('focus', refreshOnReturn);
            document.addEventListener('visibilitychange', refreshOnReturn);
            return () => {
              window.removeEventListener('focus', refreshOnReturn);
              document.removeEventListener('visibilitychange', refreshOnReturn);
            };
          }, [open]);
          const current = check && !offline && check.workspaceBinding === binding && check.setupState === state.setupState ? check : null;
          const row = (id, label, text, hint, action) => h('div', { className: 'pa24-install-row', 'data-testid': 'install-' + id, key: id },
            h('span', null, label), h('div', null, h('b', null, text), hint && h('small', null, hint)), action);
          const pluginRow = (app, label) => {
            const item = current.components[app];
            const nav = pluginNavigation();
            const useList = item.state === 'missing' || !nav?.openBundle;
            const go = useList ? nav?.openList && (() => nav.openList()) : () => nav.openBundle('@deepseek-ai/dsh-' + app);
            const install = item.state === 'missing' && item.cli === 'missing';
            const caption = install ? L('前往插件安装', 'Find plugin') : item.reload ? L('查看并重试', 'Review and retry') : L('查看插件', 'View plugin');
            return row(app, label, componentLabel(item.state) + (item.version ? ' · ' + item.version : ''), componentHint(item),
              go && h('button', { type: 'button', onClick: go, 'data-testid': 'install-plugin-' + app }, caption));
          };
          const active = current?.active;
          const pending = active && (active.work || active.writes || active.outbox || active.skills);
          const checked = current && h(React.Fragment, null,
            row('host', L('当前实例', 'DSH profile'), [current.profile || L('实例名待核对', 'Unknown profile'), current.version].filter(Boolean).join(' · '),
              current.compatibility === 'compatible' ? L('DSH 和24私助版本匹配', 'DSH and 24PA versions match')
                : current.compatibility === 'incompatible' ? L('版本不兼容。请维护人核对后再继续。', 'Incompatible versions. Ask the operator to check before continuing.') : L('版本兼容性待核对', 'Version compatibility unknown')),
            row('model', L('对话模型', 'Chat model'), current.model === 'registered' ? L('已登记，尚未试用', 'Provider registered, untested')
              : current.model === 'missing' ? L('未发现模型服务', 'No model provider') : L('待核对', 'Unknown'),
              current.model === 'missing' ? L('需要对话时在 DSH 设置中配置模型。', 'Set up a model in DSH Settings for chat.') : L('本次检查不会发送模型请求。', 'This check sends no model requests.')),
            row('workspace', L('工作区', 'Workspace'), state.workspace ? L('继续使用原工作区', 'Use existing workspace')
              : state.setupState === 'new' ? L('待你确认创建 · SQLite', 'Awaiting confirmation · SQLite') : L('先恢复原工作区', 'Recover original workspace'),
              state.workspace?.path || current.originalPath || state.setupDirectory),
            h('p', { className: 'pa24-meta' }, L('按需连接。安装、登录和授权分别由你确认。', 'Optional connections. Confirm installation, sign-in and permissions separately.')),
            pluginRow('wecom', L('企业微信', 'WeCom')), pluginRow('feishu', L('飞书', 'Feishu')),
            pending ? h('p', { className: 'pa24-note', 'data-testid': 'install-impact' }, L('存在未结工作。交办 ' + active.work + ' 项，写入 ' + active.writes + ' 项，投递 ' + active.outbox + ' 项。', 'Unsettled work. Requests ' + active.work + ', writes ' + active.writes + ', deliveries ' + active.outbox + '. '),
              active.skills && L('还有技能正在运行。', 'Skill runs are open. '),
              L('中断可能导致结果未知，请先核对回执，暂缓重载。', 'Interruption may leave results unknown. Check receipts and defer reloading.'))
              : h('p', { className: 'pa24-meta' }, L('若 DSH 提示重启，请维护人核对在办工作，取得你的许可后按原方式重启。回来后重新检查。', 'If DSH requires a restart, ask the operator to check ongoing work and get your approval first. Return here and check again.')),
            proceed && current.compatibility !== 'incompatible' && h('button', { type: 'button', className: 'pa24-primary', onClick: proceed, 'data-testid': 'install-continue' },
              state.workspace ? L('继续使用原工作区', 'Continue in this workspace') : L('继续准备工作区', 'Continue to workspace')));
          if (adjust && !open) return h('div', { className:'pa24-first-env' },
            h('div', {className:'pa24-row'}, icon('pulse'), current ? [
              'DSH ' + (current.version || ''), current.compatibility === 'compatible' ? L('版本兼容','Compatible')
                : current.compatibility === 'incompatible' ? L('版本不兼容，请维护人核对','Incompatible version. Contact your operator.') : L('版本待核对','Check compatibility'),
              current.model === 'registered' ? L('模型已登记，尚未试用','Model registered, untested')
                : current.model === 'missing' ? L('模型未登记','No model provider') : L('模型待核对','Check model')
            ].join(' · ') : check === false || offline ? L('暂时无法核对，可重新检查。','Check failed. Try again.') : L('正在核对 DSH 与模型…','Checking DSH and model…')),
            h('div',{className:'pa24-row'},icon('folder'),L('新建专用空间','Dedicated workspace'),' · SQLite',adjust),
            h('small',{className:'pa24-meta'},state.setupDirectory,'/24pa-workspace-…'),
            h('div',null,deskButton([L('安装并开始','Install and start'),icon('arrow',{key:'next'})], toggleCheck,
              {className:'pa24-primary','data-testid':'install-open', disabled:offline})));

          return h('section', { className: 'pa24-install' },
            h('div', { className: 'pa24-row pa24-between' },
              h('button', { className: 'pa24-quiet', type: 'button', 'aria-expanded': open, 'data-testid': 'install-open', onClick: toggleCheck },
                icon('pulse'), adjust ? L('返回安装首页','Back to start') : L('安装并开始', 'Install and start'), icon('arrow', { width: 14, height: 14 })),
              open ? h('button', { type: 'button', 'data-testid': 'install-refresh', disabled: offline || check === null, onClick: refresh },
                icon('refresh'), L('重新检查', 'Check again'))
                : h('small', null, L('核对 DSH、模型、工作区和组件', 'Check DSH, model, workspace and plugins'))),
            open && h('div', { 'data-testid': 'install-check' }, checked || h('p', { role: check === false ? 'alert' : 'status' }, offline
              ? L('连接已断开，重新连接后再检查。', 'Offline. Reconnect to check again.')
              : check === false ? L('暂时无法核对，请重试。', 'Cannot check now. Please retry.') : L('正在核对当前实例…', 'Checking this instance…'))));
        }

        function useApplicationLinks(helpers, keepWhileLoading = false) {
          const { state, workspace, offline } = helpers;
          const workspaceBinding = state.workspaceBinding, configVersion = workspace.configVersion;
          const [view, reload] = useRpc('applications', { workspaceBinding }, [workspaceBinding, configVersion, offline, helpers.extra.homeObservedAt],keepWhileLoading);
          const [busy, setBusy] = React.useState(''), [receipt, setReceipt] = React.useState(null);
          const current = view.data?.workspaceBinding === workspaceBinding && view.data?.configVersion === configVersion;
          const pending = React.useRef(null);
          React.useEffect(() => () => pending.current?.abort(), [workspaceBinding, configVersion]);
          const check = async scope => {
            if (!current || pending.current || offline) return;
            const abort = pending.current = new AbortController();
            const timeout = setTimeout(() => abort.abort(), 45000);
            setReceipt(null); setBusy(scope);
            try {
              const result = await rpc('action', { type: 'application.check', workspaceBinding, configVersion, scope }, abort.signal);
              if (result.workspaceBinding !== workspaceBinding || result.configVersion !== configVersion || result.scope !== scope) throw Error();
              setReceipt(result);
            } catch {
              setReceipt({ scope, state: abort.signal.aborted ? 'timeout' : 'fault', workspaceBinding, configVersion });
            } finally {
              clearTimeout(timeout); pending.current = null; setBusy(''); reload();
            }
          };
          const data = current ? view.data : null;
          return { data, busy, check, reload, refreshing:view.status === 'loading', receipt: receipt?.workspaceBinding === workspaceBinding && receipt.configVersion === configVersion ? receipt : null,
            wait: view.status === 'loading' ? h('p', { role: 'status' }, L('正在读取连接记录…', 'Reading connection records…'))
              : !current ? h('div', { role: 'alert' }, L('暂时无法读取当前工作区的记录。', 'Could not read the current workspace.'), view.error && h('p', null, view.error),
                h('button', { type: 'button', onClick: reload }, L('重新读取', 'Reload'))) : null };
        }
        const appStateText = state => ({
          verified: L('已核验', 'Verified'), missing: L('缺少连接器', 'Connector missing'), installed: L('已安装', 'Installed'),
          cliUnavailable: L('组件不可用', 'CLI unavailable'),
          signedOut: L('未登录', 'Signed out'), denied: L('授权不足', 'Insufficient access'),
          configured: L('已配置', 'Configured'), unverified: L('待核实', 'Unconfirmed'), disabled: L('未启用', 'Off'),
          partial: L('部分完成', 'Partial'), no_activity: L('暂无记录', 'No record'), changed: L('身份已变化', 'Identity changed'),
          stale: L('需重新检查', 'Check again'), expired: L('授权已过期', 'Grant expired'), unavailable: L('企业未开放', 'Unavailable in this organization'),
          unauthorized: L('需本人授权', 'Authorization required'), timeout: L('检查超时', 'Check timed out'), fault: L('需处理', 'Needs attention'),
          connected: L('已连接', 'Connected'), mounted: L('已挂载', 'Mounted'), paused: L('已暂停', 'Paused'),
          notMounted: L('未挂载', 'Not mounted'), notBound: L('未绑定', 'Not linked'), accepted: L('平台已接收', 'Accepted by platform'),
          missingCredentials: L('缺少凭据', 'Missing credentials'), pending: L('等待回复', 'Reply pending'),
          unknown: L('待核对', 'Needs review'), owner: L('本人确认收到', 'Confirmed by you'), simulated: L('模拟回执', 'Simulated receipt'),
        }[state] || L('尚未检查', 'Not checked'));
        const appBadge = value => statusBadge(['verified', 'accepted', 'mounted', 'connected', 'installed'].includes(value) ? 'ok'
          : ['fault', 'changed', 'expired', 'timeout', 'unavailable', 'cliUnavailable'].includes(value) ? 'error'
            : ['stale', 'partial', 'unauthorized', 'missing', 'notMounted'].includes(value) ? 'warn' : 'unchecked', appStateText(value));
        const accessFeedback = result => {
          if (!result) return null;
          const id = wecomScope(result.scope);
          const advice = id && result.state !== 'verified' ? wecomRecovery({ ...result, id }) : null;
          const text = advice?.message || {
            verified: L('这项只读检查通过了。没有发送消息或改动平台资料。', 'Read-only check passed. No message was sent and no platform data was changed.'),
            expired: L('此项授权已到期，请续期后重新检查。', 'Renew this permission and check again.'),
            unauthorized: L('请本人同意这项服务授权，再回来检查。', 'Approve this service, then check again.'),
            timeout: L('检查超时，结果还不能确定。请先重新读取记录。', 'The check timed out. Reload the records before trying again.'),
            unavailable: L('企业尚未开放这项能力，请联系企业管理员。', 'Ask your administrator to enable this service.'),
            changed: L('当前账号或机器人有变化。请先核对原身份。', 'The account or bot changed. Review the original identity first.'),
          }[result.state] || L('本次检查未通过。请核对账号和授权后重试。', 'Check the account and permissions, then retry.');
          return h('div', { role: 'status', className: 'pa24-hub-info', 'data-testid': 'app-receipt' }, text,
            advice?.step && h('div', null, advice.step));
        };
        const sourceLabel = row => row.oneTimeScope
          ? L(row.name, 'My authorized WeCom scope') : !row.legacy ? row.name : (row.platform === 'feishu' ? L('飞书', 'Feishu ') : L('企微', 'WeCom ')) +
          (row.domain === 'todo' ? L('待办', 'tasks') : L('日历', 'calendar'));
        function accessReason(row) {
          return ({
            role: L('来源已核验，只需开放工作角色。', 'Source verified. Enable only this role.'),
            ready: L('可读取，办理时会复核权限。', 'Ready to read. Access is checked at execution.'),
            demo: L('已选来源。体验模式限制常规读取。', 'Source selected. Demo mode limits regular reads.'),
            changed: L('本人或应用已变更，请核对原绑定。', 'Account or app changed. Review the original binding.'),
            expired: L('授权已到期，请只续期本项。', 'Access expired. Renew this scope only.'),
            denied: L('本项未获授权，请在官方应用中核对。', 'Permission denied. Review this scope in the official app.'),
            component: L('组件尚不可用，先核对安装和加载。', 'Check the connector installation and loading status.'),
            identity: L('本人身份核验失败，请核对当前账号。', 'Check the current account identity.'),
            service: L('来源核验失败，仅重查此项。', 'Source check failed. Retry just this scope.'),
            recheck: L('单次读取依据已失效，请重新核对。', 'Review the one-time read again.'),
            oneRead: L('上次单次读取已核验，未开放常规权限。', 'Last one-time read verified. Regular access unchanged.'),
            partialRead: L('上次只读到部分内容，无法确认完整范围。', 'Only partial results. Full coverage is unverified.'),
            confirmed: L('已确认单次范围，读取时复核身份。', 'Scope confirmed. Identity is checked at read time.'),
            stale: L('旧证据已失效，请重新核对此来源。', 'Evidence is out of date. Check this source again.'),
            unchecked: L('已登记，尚未核验读取。', 'Registered. Read access has not been checked.'),
            unselected: L('常规来源未选择。', 'No regular source selected.'),
          })[row.reason];
        }
        function EnableReadRole({ helpers, row }) {
          const [preview, setPreview] = React.useState(false);
          const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const { workspace, state, offline } = helpers;
          const patch = { enabledWorkers: [...workspace.config.enabledWorkers, row.role] };
          const impact = useConfigurationImpact(state.workspaceBinding, patch, [], preview);
          const role = row.domain === 'calendar' ? L('日程', 'Calendar') : L('待办', 'Tasks');
          const submit = async () => {
            if (busy || !impact.data?.version || impact.data.pendingSavedChanges) return;
            setBusy(true);
            try {
              const saved = await rpc('action', { type: 'workspace.config-update', workspaceBinding: state.workspaceBinding,
                expectedConfigHash: workspace.sourceHash, expectedImpactVersion: impact.data.version, config: patch });
              if (!saved.workspace.config.enabledWorkers.includes(row.role)) throw Error();
              await helpers.refresh();
              setPreview(false);
            } catch {
              setError(L('设置已变化或未能回读。请刷新后重新核对。', 'Settings changed or could not be read back. Refresh before trying again.'));
              setPreview(false);
            } finally { setBusy(false); }
          };
          return h('div', { className: 'pa24-row' },
            error && h('span', { role: 'alert' }, error),
            !preview ? h('button', { type: 'button', disabled: offline, 'data-testid': 'access-preview-' + row.sourceId,
              onClick: () => { setError(''); setPreview(true); } }, L('预览开放', 'Review role') + ' · ' + role)
              : h(React.Fragment, null,
                h('p', null, L('仅开放工作区的', 'Enable only the workspace role for ') + role +
                  L('角色。所有原来源和权限保持不变。写入仍需另行确认，不开提醒、推送或计划。',
                    '. Sources and permissions stay unchanged. Writes require separate confirmation. No reminders, notifications or schedules.')),
                h(ConfigurationImpact, { impact }),
                h('button', { type: 'button', disabled: offline || busy || !impact.ready || impact.data?.pendingSavedChanges,
                  onClick: submit, 'data-testid': 'access-enable-' + row.sourceId }, L('确认开放', 'Enable role')),
                h('button', { type: 'button', disabled: busy, onClick: () => setPreview(false) }, L('取消', 'Cancel'))));
        }
        function ReadAccess({ data, app, helpers, compact, tz }) {
          const rows = (data.access || []).filter(row => (!app || row.platform === app)
            && (row.sourceId || row.independent?.checkedAt));
          if (!rows.length) return null;
          return h('div', { 'data-testid': 'read-access-' + (app || 'all') }, rows.map(row => {
            const name = row.domain === 'calendar' ? L('日程', 'Calendar') : L('待办', 'Tasks');
            const key = row.sourceId || row.platform + row.domain;
            const at = ['oneRead','partialRead','confirmed','recheck'].includes(row.reason)
              ? row.independent?.checkedAt : row.checkedAt || row.service?.checkedAt;
            return h('div', { key, className: 'pa24-meta' },
              h('strong', null, sourceLabel(row) || name), ' · ', accessReason(row),
              !compact && at && h('small', null, ' · ', date(at, tz)),
              !compact && helpers && row.reason === 'role' && h(EnableReadRole, { key: helpers.workspace.sourceHash, helpers, row }));
          }));
        }

        function ApplicationSample({ helpers, data, app, goalId, refreshing }) {
          const [selection, select] = React.useState('');
          const [receipt, set] = React.useState(null);
          const [busy, wait] = React.useState(false);
          const controller = React.useRef(null);
          const history = !goalId && data.samples?.[app];
          const docs = app === 'docs';
          const source = docs ? L('腾讯文档', 'Tencent Docs') : L('听记纪要', 'QwenNote summary');
          const { workspaceBinding, configVersion } = data;
          const request = { workspaceBinding, configVersion, app:app === 'minutes' ? 'qwennote' : app, goalId };
          const preview = receipt?.state === 'preview', restore = receipt?.state === 'sessionRecovery';
          React.useEffect(() => () => controller.current?.abort(), []);
          React.useEffect(() => {
            if (preview || restore) return () => {
              rpc('application.sample', { ...request, token: receipt.token, cancel: true }).catch(() => {});
            };
          }, [receipt]);
          const check = async () => {
            if (controller.current) return;
            const control = new AbortController();
            controller.current = control;
            wait(true);
            try {
              const payload = restore ? { ...request, token:receipt.token, restore:true, confirm:true }
                : preview ? { ...request, reference: receipt.reference, token: receipt.token, confirm: true }
                : { ...request, reference: docs && selection.trim().startsWith('https://docs.qq.com/doc/') ? selection.trim().split(/[?#]/)[0] : selection.trim() };
              const result = await rpc('application.sample', payload, control.signal);
              if (!control.signal.aborted) {
                set(result);
                if (goalId && result.state === 'read') void helpers.observe();
                if (result.state === 'restored') void helpers.refresh().catch(() => {});
              }
            } catch {
              if (!control.signal.aborted) set({ state: 'failed' });
            } finally {
              if (controller.current === control) { controller.current = null; wait(false); }
            }
          };
          const cancel = () => {
            controller.current?.abort();
            controller.current = null;
            wait(false);
            set({ state: 'cancelled' });
          };
          const message = {
            sessionRecovery:L('DSH 把原空白会话切换到了其他预设。恢复后仍使用原会话和草稿，本次不读取资料。','DSH changed the preset on your empty session. Restore 24PA on that same session and keep your drafts. This does not read the selected item.'),
            sessionBlocked:L('原会话与当前工作区或身份不匹配，或已包含对话。请在 DSH 核对原会话和预设后重试。','Check the original session and preset in DSH. Its identity or workspace changed, or it now has messages.'),
            restored:L('原会话已恢复，请重新核对所选资料。','Session restored. Review your selection again.'),
            selection: docs ? L('请粘贴一份 docs.qq.com/doc/ 文档链接或文档 ID。', 'Paste a docs.qq.com/doc/ link or one document ID.')
              : L('请输入一份听记的纪要 ID。', 'Enter the ID of one meeting.'),
            missing: docs ? L('请先添加腾讯文档插件。', 'Add the Tencent Docs plugin first.') : L('请先在宿主中添加听记服务。', 'Add the QwenNote service to the host first.'),
            disabled: L('请在助理能力中允许本地会话读取此类资料。', 'Enable this reader for local chat in assistant capabilities.'),
            login: L('请用本人账号在服务中登录并完成授权，再试一次。', 'Sign in and authorize the service as yourself, then retry.'),
            unavailable: L('服务暂不可用。检查宿主中的连接状态后重试。', 'Service unavailable. Check its connection in the host and retry.'),
            unmounted: L('单份读取工具未就绪。请核对插件版本和助理能力，重新打开本地会话。', 'Single-item reader unavailable. Check the plugin and assistant capabilities, then reopen local chat.'),
            denied: L('未获读取许可。请核对账号和访问权限，或另选一份。', 'Access denied. Check the account and sharing permissions or select another item.'),
            expired: L('授权已过期。请重新登录并授权。', 'Authorization expired. Sign in and authorize again.'),
            removed: L('找不到这份资料，可能已被移除。请检查编号或重新选择。', 'Item missing or removed. Check the ID or choose another item.'),
            partial: L('只读到部分内容，未完成核验。请稍后重试。', 'Partial content only. Verification is incomplete. Retry later.'),
            stale: L('确认已失效。请重新读取连接记录后再选择。', 'Confirmation expired. Reload the connections and choose again.'),
            failed: L('无法核实本次读取。检查服务和资料编号后重试。', 'Could not verify the read. Check the service and item ID, then retry.'),
            cancelled: L('已取消。可以稍后继续。', 'Cancelled. You can resume later.'),
            empty: L('资料为空，未读到正文。可另选一份。', 'Empty item. No text was read. You can choose another item.'),
            read: L('已读到正文，仅展示开头片段。', 'Text received. Only the opening excerpt is shown.'),
          };
          const link = docs ? data.docs : data.minutes;
          const readiness = link.server?.startsWith('waiting-') ? 'login' : !link.server && (docs || !link.mounted) ? 'missing'
            : !link.configured ? 'disabled' : link.server && link.server !== 'connected' ? 'unavailable' : !link.mounted ? 'unmounted' : null;
          return h('section', { className: 'pa24-quick-box', 'data-testid': 'sample-' + app },
            h('h3', null, L('只读核验一份资料', 'Check one item, read only')),
            !receipt && history && h('p', { className: 'pa24-meta' }, history.state === 'read' ? L('上次读到正文', 'Last read with text') : L('上次资料为空', 'Last empty item'),
              ' · ', date(history.checkedAt, helpers.tz), L('。只代表当次读取。', '. Only that read was checked.')),
            !receipt && readiness && h('p', null, message[readiness]),
            (!link.configured || !link.mounted) && h('button', { type: 'button', onClick: () => helpers.openCard('config', null, { section: 'tools' }) },
              L('查看助理能力', 'Review assistant capabilities')),
            preview ? h('p', null, source, ' · ', receipt.reference) : h('label', null,
              docs ? L('文档链接或 ID', 'Document link or ID') : L('听记纪要 ID', 'Meeting ID'),
              h('input', { 'data-testid': 'sample-reference', value: selection, disabled: busy, autoComplete: 'off', maxLength: 2048,
                onChange: e => { select(e.target.value); set(null); } })),
            preview && h('p', null, L('只读取这一份资料，不改原件。片段只在这里显示，不加入晨报、记忆或消息。', 'Read this item only. The original stays unchanged. The excerpt stays here, outside briefings, memory and messages.')),
            h('div', { role: 'status', 'data-testid': 'sample-receipt' },
              busy ? h('p', null, L('正在核验…', 'Checking…')) : receipt && !preview && h(React.Fragment, null,
                h('p', null, message[receipt.state] || message.failed),
                receipt.title && h('b', null, receipt.title),
                receipt.excerpt && h('p', null, receipt.excerpt),
                receipt.checkedAt && h('p', { className: 'pa24-meta' }, source, ' · ', receipt.reference, ' · ', date(receipt.checkedAt, helpers.tz)))),
            h('div', { className: 'pa24-row' },
              h('button', { type: 'button', disabled: helpers.offline || refreshing || busy || !selection.trim(), onClick: check,
                'data-testid': restore ? 'sample-restore' : preview ? 'sample-confirm' : 'sample-preview' },
                restore ? L('恢复原会话','Restore original session') : preview ? L('确认只读核验','Confirm read-only check') : L('核对选择','Review selection')),
              preview && !busy && h('button', { type: 'button', onClick: () => set(null), 'data-testid': 'sample-back' }, L('返回修改', 'Edit selection')),
              (preview || busy || restore) && h('button', { type: 'button', onClick: cancel, 'data-testid': 'sample-cancel' }, L('取消', 'Cancel'))));
        }

        function Applications({ helpers }) {
          const links = useApplicationLinks(helpers);
          const { state, openCard, workspace, offline, detailPreset } = helpers;
          const [app, select] = React.useState(detailPreset?.value?.app || 'feishu');
          if (links.wait) return links.wait;
          const { data, check, receipt, busy, reload } = links;
          const { proofs, connectors, sources, minutes, docs } = data;
          const wx = state.weixin;
          const mode = workspace.config.mode === 'feishu';
          const proof = id => displayProof(proofs[id]);
          const supply = name => connectors[name] === 'official' ? 'installed' : connectors[name] === 'missing'
            ? officialPresent(data, name) ? 'cliUnavailable' : 'missing' : connectors[name] ? 'configured' : 'unchecked';
          const wxState = !wx?.binding ? 'notBound' : !wx.binding.enabled || wx.phase === 'stopped' ? 'paused'
            : wx.phase === 'polling' && wx.binding.session_ready ? 'connected' : 'fault';
          const docsState = !docs.server ? 'missing' : ['failed', 'disabled', 'closed'].includes(docs.server) ? 'fault'
            : docs.server.startsWith('waiting-') ? 'unauthorized' : !docs.configured ? 'disabled'
              : docs.server === 'connected' && docs.mounted > 0 ? 'mounted' : 'unverified';
          const minutesState = !minutes.configured ? 'disabled' : minutes.mounted === null ? 'unchecked' : minutes.mounted ? 'mounted' : 'notMounted';
          const rows = [
            ['feishu', 'plug', 'blue', L('飞书', 'Feishu'), L('日历、任务和笔记', 'Calendar, tasks and notes')],
            ['wecom', 'bot', 'green', L('企业微信', 'WeCom'), L('日程、待办和推送', 'Calendar, tasks and push')],
            ['weixin', 'chat', 'green', L('微信', 'WeChat'), L('私聊和结果回传', 'Chat and replies')],
            ['qwennote', 'note', 'amber', L('听记', 'QwenNote'), L('转写、纪要和速记', 'Transcripts and notes')],
            ['docs', 'note', 'blue', L('腾讯文档', 'Tencent Docs'), L('本地对话按需调用', 'On demand in local chat')],
          ];
          const button = (id, text, click, primary = false, disabled = false) => h('button', { type: 'button', onClick: click,
            disabled: disabled || !!busy, className: primary ? 'pa24-primary' : '', 'data-testid': 'app-' + id }, text);
          const plugin = (name, installed) => (installed ? pluginNavigation()?.openBundle : pluginNavigation()?.openList)
            ? button('plugin-' + app, installed ? L('打开官方插件', 'Open official plugin') : L('前往插件安装', 'Open plugins'),
              () => installed ? pluginNavigation().openBundle('@deepseek-ai/dsh-' + name) : pluginNavigation().openList(), false, offline)
            : h('small', null, L('请在左侧「插件」页打开对应官方插件。', 'Open the official plugin from Plugins in the sidebar.'));
          const action = (scope, label) => button('check-' + scope, busy === scope ? L('检查中…', 'Checking…') : label || L('检查', 'Check'), () => check(scope), false, offline);
          const line = (title, value, note, right, id = '') => {
            const item = typeof value === 'string' ? { state: value } : value;
            return h('div', { className: 'pa24-hub-step', key: id || title }, h('div', null, h('b', null, title),
              note && h('small', null, note), item.checkedAt && h('small', null, date(item.checkedAt, helpers.tz))),
              appBadge(item.state), right);
          };
          const proofLine = (title, id, note, right) => line(title, proof(id), note, right);
          const delivered = (title, id) => line(title, { ...proof(id), state: proof(id).state === 'verified' ? 'accepted' : proof(id).state },
            L('平台接收不代表设备已送达或已读。', 'Platform acceptance does not prove delivery or a read.'));
          const message = data.messages?.[app];
          const reply = message?.reply || { state: 'no_activity' };
          const paired = () => line(L('这条消息的回复', 'Reply to this message'),
            message?.simulated && reply.state === 'accepted' ? { ...reply, state: 'simulated' } : reply,
            reply.state === 'unknown' ? L('核对原回执。结果不明时不会自动重发。', 'Review the original receipt. Uncertain replies are never resent automatically.')
              : reply.state === 'accepted' ? L('仅代表平台接收，无法判断你是否已读。', 'Platform acceptance alone does not prove a read.')
              : reply.state === 'no_activity' ? L('暂无可配对的本人消息。', 'No matching message from you yet.')
              : L('根据同一条本人消息的投递记录核对。', 'Linked to the original message from you.'),
            reply.state === 'unknown' && button('reply-check', L('核对原回执', 'Review receipt'), () => openCard(app === 'weixin' ? 'weixin' : 'healthcheck')));
          const registered = sources.filter(s => s.platform === app);
          const details = button('manage', L('详细设置', 'Manage'), () => openCard(app === 'docs' ? 'config' : app, null, app === 'docs' ? { section: 'tools' } : null));
          const summary = rows.find(row => row[0] === app);
          const active = app === 'feishu' || app === 'wecom';
          const hint = {
            weixin: L('打开详细设置扫码并确认本人身份。只在你确认后启用。', 'Scan and confirm your identity in Manage. Only you can activate the link.'),
            qwennote: L('挂载工具后，在这里选择一份听记试读。最近一次成功仅代表当次读取。', 'Once mounted, try reading a recording here. A receipt only proves that specific read.'),
            docs: L('先安装并登录腾讯文档官方插件，再在助理能力中允许访问。工具按需加载，连接状态不代表文档可读。', 'Install and sign in to Tencent Docs, then allow it in assistant capabilities. Connection alone does not prove document access.'),
          }[app];
          return h('section', { 'data-testid': 'application-links' },
            h(EnvironmentStatus, { helpers, data }),
            h('div', { className: 'pa24-row pa24-between' }, h('p', { className: 'pa24-meta' },
              L('只连接需要的应用。超过一天的核验记录需复查。', 'Connect only what you need. Recheck records older than one day.')),
              button('reload', L('重新读取记录', 'Reload records'), reload)),
            h('div', { className: 'pa24-hub' },
              h('div', { className: 'pa24-hub-menu', role: 'group', 'aria-label': L('应用', 'Applications') }, rows.map(([id, glyph, tone, title, subtitle]) =>
                h('button', { type: 'button', key: id, 'aria-pressed': id === app, 'data-testid': 'app-pick-' + id, disabled: !!busy,
                  onClick: () => { helpers.rememberSelection({ app: id }); select(id); } }, tile(glyph, tone), h('span', null, h('b', null, title), h('small', null, subtitle))))),
              h('div', { className: 'pa24-hub-body', 'data-testid': 'app-detail-' + app },
                h('div', { className: 'pa24-row pa24-between' }, h('h2', null, summary[3]), details),
                active ? h(ConnectionProgress, { helpers, data, app }) : h('p', null, hint),
                active && line(L('接入组件', 'Connector'), supply(app),
                  data.readAt ? L('读取于 ', 'Read at ') + date(data.readAt, helpers.tz) : '',
                  plugin(app, officialPresent(data, app))),
                app === 'feishu' && h(React.Fragment, null,
                  proofLine(L('官方账号登录', 'Official sign-in'), 'feishu.login'),
                  proofLine(L('本人身份', 'Account'), 'feishu.identity', '', button('feishu', L('连接与核验', 'Connect and verify'), () => openCard('feishu'), true)),
                  proofLine(L('登录账号所属企业', 'Signed-in organization'), 'feishu.tenant',
                    proof('feishu.tenant').state === 'unverified' && L('尚未核实登录企业。来自机器人私聊的记录另列。', 'Organization not verified at sign-in. Bot messages are checked separately.')),
                  proofLine(L('应用匹配', 'App match'), 'feishu.application'),
                  line(L('机器人凭据', 'Bot credentials'), message?.credentials ? 'configured' : 'missingCredentials',
                    L('只接收晨报可跳过文档、日历和待办授权。', 'Receiving a briefing requires no document, calendar or task permissions.'),
                    !message?.credentials && button('bot-credentials', L('补充凭据', 'Add credentials'), () => openCard('config', null, { section: 'feishuCredentials' }))),
                  line(L('机器人启动', 'Bot connection'), mode && state.transport?.connected && state.transport?.name !== 'fake' ? 'connected' : mode ? 'unverified' : 'disabled'),
                  proofLine(L('收到本人消息', 'Message from you'), 'feishu.receive'), paired(),
                  !message && delivered(L('最近一次发送回执', 'Last send receipt'), 'feishu.send'),
                  workspace.config.wikiNodeToken && proofLine(L('笔记知识库', 'Notes wiki'), 'feishu.resource:wiki',
                    L('优先保存到这里。修改备用文件夹不会切换知识库。', 'This is the primary destination. Changing the fallback folder does not change it.'),
                    button('wiki', L('核对知识库', 'Check wiki'), () => openCard('wiki'))),
                  proofLine(workspace.config.wikiNodeToken ? L('备用文件夹', 'Fallback folder') : L('笔记文件夹', 'Notes folder'), 'feishu.resource:folder', '', button('folder', L('选择文件夹', 'Choose folder'), () => openCard('feishu')))),
                app === 'wecom' && h(React.Fragment, null,
                  line(L('真人和机器人', 'Account and bot'), data.changed ? 'changed' : proof('wecom.identity'), '', action('wecom.identity')),
                  proofLine(L('日程授权', 'Calendar access'), 'wecom.calendar', '', action('wecom.calendar')),
                  proofLine(L('待办授权', 'Task access'), 'wecom.todo', '', action('wecom.todo')),
                  delivered(L('推送回执', 'Push receipt'), 'wecom.push')),
                app === 'weixin' && h(React.Fragment, null, line(L('本人绑定与连接', 'Account and connection'), wxState),
                  line(L('最近收到消息', 'Last message received'), reply.receivedAt ? { state: reply.state === 'stale' ? 'stale' : 'verified', checkedAt: reply.receivedAt } : 'no_activity',
                    L('只核对当前微信绑定的私聊，飞书身份单独核验。', 'Only this WeChat binding counts. Feishu is checked separately.')), paired()),
                app === 'qwennote' && h(React.Fragment, null, line(L('本地对话工具', 'Local chat tools'), minutesState,
                  minutes.configured && !minutes.mounted ? L('请核对宿主中的听记连接，由本人完成浏览器授权后重新打开本地会话。', 'Check the QwenNote connection in the host. After authorization, reopen local chat.') : ''),
                  line(L('最近一次读取', 'Last read'), minutes, '', button('minutes', L('查看听记', 'View minutes'), () => openCard('qwennote')))),
                app === 'docs' && line(L('腾讯文档服务', 'Tencent Docs service'), docsState, '', plugin('tencent-docs', !!docs.server)),
                (app === 'docs' || app === 'qwennote') && h(ApplicationSample, { key: [app, data.workspaceBinding, data.configVersion].join(':'), helpers, app, data }),
                active && h('details', { open: registered.length > 0 },
                  h('summary', null, L('已选择的来源', 'Selected sources') + ' · ' + registered.length),
                  registered.map(item => line(sourceLabel(item), item, sourceRights(item),
                    mode && action('source:' + item.id), item.id)),
                  button('sources', L('管理来源', 'Manage sources'), () => openCard('config', null, { section: 'sources' }))),
                receipt && (receipt.scope.startsWith(app + '.') || registered.some(item => receipt.scope === 'source:' + item.id)) && accessFeedback(receipt),
                h('div', { className: 'pa24-hub-info' },
                  h('div', { className: 'pa24-row pa24-between' }, L('也可以稍后再连接。', 'You can connect later.'),
                    button('chat', L('打开对话', 'Open chat'), helpers.openRobot, false, offline || !workspace.localSessionId))))));
        }
        function ScenarioSetup({ helpers }) {
          const links = useApplicationLinks(helpers);
          const { detailPreset, openApps, openPlan, openRobot, openCalendar, openTodos, openCard, offline, workspace, tz } = helpers;
          const [choice, setChoice] = React.useState(detailPreset?.value?.goal);
          const [copied, setCopied] = React.useState('');
          if (links.wait) return links.wait;
          const { data, check, busy, receipt } = links;
          const key = data.preferenceKey && 'pa24.goal.' + data.preferenceKey;
          const goals = [
            ['day', 'calendarRange', 'blue', L('查看日程', 'Calendar'), L('请按我提供的时间，帮我安排今天。先别写进日历。', 'Plan my day using the times I give you. Leave my calendar unchanged.')],
            ['todo', 'tasks', 'green', L('处理待办', 'Tasks'), L('把我接下来发的事情按轻重缓急排好，先给我一份清单。', 'Sort the tasks I send next and show me a checklist first.')],
            ['note', 'note', 'violet', L('整理笔记', 'Notes'), L('请把我发来的文字整理成三个要点，先在对话里给我看。', 'Turn my text into three key points and show me here first.')],
            ['brief', 'sunrise', 'amber', L('接收晨报', 'Morning brief'), L('我想每天八点收到晨报，先核对已有计划、来源和接收位置。', 'I want an 8 am brief. Check my existing plans, sources and destination first.')],
            ['minutes', 'chat', 'blue', L('查看听记', 'Recordings'), L('请从我粘贴的会议文字中提取结论与行动项。', 'Find decisions and actions in the meeting text I paste.')],
            ['review', 'sunset', 'amber', L('晚间复盘', 'Evening review'), L('请按我说的内容回顾今天，再列出明天的三件事。', 'Review my day based on what I tell you and list three priorities for tomorrow.')],
          ];
          let last = '';
          try { if (key) last = localStorage.getItem(key); } catch {}
          const [goal, , , title, prompt] = goals.find(([id]) => id === (choice || last)) || goals[0];
          const pick = id => {
            setCopied(''); setChoice(id); helpers.rememberSelection({ goal: id });
            try { if (key) localStorage.setItem(key, id); } catch {}
          };
          const button = (id, label, click, primary = false, disabled = offline) =>
            h('button', { type: 'button', 'data-testid': 'goal-' + id, onClick: click, disabled: disabled || !!busy, className: primary ? 'pa24-primary' : '' }, label);
          const real = workspace.config.mode === 'feishu';
          const source = domain => {
            const rows = real ? data.sources.filter(row => row.domain === domain) : [];
            return rows.find(row => row.primary) || rows.find(row => row.state === 'verified') || rows[0];
          };
          const calendar = source('calendar'), todo = source('todo');
          const requirement = (name, row, missing) => h('div', { className: 'pa24-hub-step' },
            h('div', null, h('b', null, name), h('small', null, (row?.name && sourceLabel(row)) || missing)), row && appBadge(row.state));
          const calendarLine = requirement(L('日历', 'Calendar'), calendar, L('还没有连接日历', 'No calendar connected'));
          const todoLine = requirement(L('待办清单', 'Task list'), todo, L('还没有连接清单', 'No list connected'));
          const scene = () => {
            if (goal === 'day' || goal === 'todo') {
              const day = goal === 'day', row = day ? calendar : todo;
              const scope = row && 'source:' + row.id;
              const ready = row?.state === 'verified';
              return h(React.Fragment, null, day ? calendarLine : todoLine,
                h('p', null, ready ? L('已核验读取权限。列表先显示本地记录，空白时请先同步，再核对时间范围和筛选条件。', 'Read access checked. The list opens from local records. If empty, sync and check the date range and filters.')
                  : !row ? L('要查看真实记录，请先选择来源。', 'Choose a source to see real entries.')
                    : L('尚未确认能读取这个来源，不能据此判断有没有安排。', 'Read access is unconfirmed. Your schedule may still have entries.')),
                ready ? button('open', day ? L('查看今天', 'View today') : L('查看未完成', 'View open tasks'),
                  () => (day ? openCalendar : openTodos)({ source: row.id }), true)
                  : !row || ['fault', 'changed'].includes(row.state) ? button('connect', row ? L('修复连接', 'Repair connection') : L('选择应用', 'Choose an app'), () => openApps(row?.platform), true)
                    : button('check', busy ? L('正在检查…', 'Checking…') : L('只检查这个来源', 'Check this source'), () => check(scope), true),
                scope && receipt?.scope === scope && accessFeedback(receipt));
            }
            if (goal === 'brief' || goal === 'review') {
              const morning = goal === 'brief';
              const plans = data.schedules.filter(plan => plan.goal === goal);
              return h(React.Fragment, null, calendarLine, todoLine,
                h('p', null, plans.length ? L('已找到原计划。打开核对时间、接收位置和运行记录。', 'Open an existing plan to review its time, destination and history.')
                  : L('还没有这项计划。先核对时间、资料范围和接收位置，保存后再单独启用。', 'No matching plan. Review the time, sources and destination, then save and activate separately.')),
                plans.length ? plans.map(plan => h('div', { className: 'pa24-hub-step', key: plan.id }, h('div', null, h('b', null, plan.title),
                  h('small', null, plan.active ? L('已启用', 'Enabled') : L('未启用', 'Inactive'))), button('existing', L('查看计划', 'View plan'), () => openPlan(plan.id))))
                  : h(React.Fragment, null, h('p', { className: 'pa24-meta' }, L('建议每天 ', 'Suggested daily time ') + (morning ? '09:00' : '21:00') + ' · ' + tz),
                    button('draft', L('预览设置', 'Preview settings'), () => openCard('digest', null, { scenario: morning ? 'morning' : 'evening' }), true)),
                (!calendar || !todo || calendar.state !== 'verified' || todo.state !== 'verified') && h('p', null,
                  L('未连接的来源可能让结果不完整。', 'Missing sources can leave gaps. '), button('sources', L('核对来源', 'Check sources'), () => openApps((calendar || todo)?.platform))));
            }
            const notes = goal === 'note', wiki = !!workspace.config.wikiNodeToken;
            const folder = data.proofs[wiki ? 'feishu.resource:wiki' : 'feishu.resource:folder'];
            const ready = notes ? real && folder.state === 'verified' : data.minutes.configured && data.minutes.mounted > 0;
            return h(React.Fragment, null, requirement(notes ? wiki ? L('飞书知识库', 'Feishu wiki') : L('飞书笔记文件夹', 'Feishu notes folder') : L('听记工具', 'Recording tools'),
              notes ? folder : { state: ready ? 'mounted' : 'notMounted' }, ''),
              h('p', null, notes ? wiki ? L('当前优先保存到知识库。请先核对节点和权限，再确认草稿。', 'Your wiki takes priority. Check the node and access before confirming a draft.') : L('先在对话中看草稿。选好文件夹、确认内容后再保存到飞书。', 'Review a draft in chat. Choose a folder and confirm the content before saving to Feishu.')
                : L('选择一份听记试读，核对是否有权限。挂载工具不会读取录音。', 'Pick a recording to check read access. Mounting tools does not read recordings.')),
              ready ? button('open', notes ? L('打开对话写草稿', 'Draft in chat') : L('查看听记', 'View recordings'),
                notes ? openRobot : () => openCard('qwennote'), true)
                : button('connect', notes ? wiki ? L('检查知识库', 'Review wiki') : L('选择笔记位置', 'Choose notes folder') : L('检查听记连接', 'Check recording access'),
                  () => notes ? openCard(wiki ? 'wiki' : 'feishu') : openApps('qwennote'), true));
          };
          return h('section', { 'data-testid': 'goal-setup' },
            h('p', { className: 'pa24-meta' }, L('选择只用于记住进度，不会自动授权、写入或发送。', 'Your choice only saves your place. It grants no access and sends or changes nothing.')),
            h('div', { className: 'pa24-hub' },
              h('div', { className: 'pa24-hub-menu', role: 'group', 'aria-label': L('选择目标', 'Choose a goal') },
                goals.map(([id, glyph, tone, name]) => h('button', { key: id, type: 'button', 'aria-pressed': goal === id, disabled: !!busy,
                  'data-testid': 'goal-pick-' + id, onClick: () => pick(id) }, tile(glyph, tone), name))),
              h('div', { className: 'pa24-hub-body', 'data-testid': 'goal-detail-' + goal }, h('h2', null, title), scene(),
                h('div', { className: 'pa24-hub-info' }, h('b', null, L('也可以先在本地聊聊', 'Or start in local chat')), h('p', null, prompt),
                  h('div', { className: 'pa24-row' }, button('copy', L('复制示例', 'Copy example'), async () => {
                    try { await navigator.clipboard.writeText(prompt); setCopied(goal); } catch { setCopied('manual'); }
                  }, false, false), button('chat', L('打开对话', 'Open chat'), openRobot, false, offline || !workspace.localSessionId)),
                  copied && h('small', { role: 'status' }, copied === goal ? L('已复制，粘贴后由你发送。', 'Copied. Paste and send when ready.') : L('请手动复制上面的文字。', 'Copy the text above manually.'))))));
        }


        function draftHandoff(helpers, draft) {
          if (!desktopBinding(helpers.state)) return null;
          return deskButton(L('带草稿回到交办', 'Continue with draft'), () => helpers.compose(draft),
            { disabled: !draft.trim(), 'data-testid': 'manual-continue' });
        }

        function DesktopHistory({ helpers }) {
          const { desktop, openPlan, openRuns, tz } = helpers;
          if (!desktop?.history?.length) return null;
          const current = new Map(desktop.items.map(item => [item.id, item]));
          const labels = { commit: L('修改', 'Change'), bind: L('关联办理结果', 'Link result'),
            undo: L('撤销', 'Undo'), redo: L('重做', 'Redo') };
          // Journal entries belong to the current owner and local conversation.
          // Resolve links against live items. Never display a removed item's body.
          return h('details', { className: 'pa24-card', 'data-testid': 'desktop-history' },
            h('summary', null, L('当前会话的本地变更', 'Local changes in this conversation') + ' · ' + desktop.history.length),
            h('p', { className: 'pa24-meta' }, L('最近 50 条。工具决定见页头的自动授权审查，执行与投递见下方运行记录。', 'Up to 50 entries. See Auto review above for tool decisions and run history below for execution and delivery.')),
            desktop.history.map(entry => h('div', { key: entry.revision, className: 'pa24-job' },
              h('div', { className: 'pa24-row' }, h('b', null, '#' + entry.revision, ' · ', labels[entry.action]),
                h('span', { className: 'pa24-meta' }, entry.origin === 'chat' ? L('一句话交办', 'Conversation') : L('手动调整', 'Manual change'),
                  ' · ', date(entry.createdAt, tz), ' · ', entry.itemIds.length, L(' 项', ' item(s)'))),
              h('div', { className: 'pa24-row' }, entry.itemIds.map(id => {
                const item = current.get(id);
                if (!item) return h('span', { key: id, className: 'pa24-meta' }, L('原事项已移除', 'Item removed'));
                const linked = item.planId || item.workId;
                return linked ? deskButton(item.title, () => item.planId ? openPlan(item.planId) : openRuns({ kind: 'work', range: 'all', workId: item.workId }, null, item.workId), { key: id })
                  : h('span', { key: id }, item.kind === 'note' ? L('本地笔记', 'Local note') : deskTitle(item));
              })))));
        }

        function displayProof(item) {
          if (!item?.reason) return item || {};
          return { state: item.reason === 'connectorUnavailable' ? 'cliUnavailable' : item.reason, checkedAt: item.checkedAt };
        }
        function officialPresent(data, app) {
          const name = '@deepseek-ai/dsh-' + app;
          return data.connectors[app] === 'official' || data.connectorPackages?.some(row => row === name || row.startsWith(name + '@'));
        }
        function sourceRights(item) {
          const verdict = value => ({
            allowed: L('已授权', 'allowed'), denied: L('不允许', 'blocked'), attemptable: L('待实际核验', 'unconfirmed'),
            adapter_unavailable: L('暂不支持', 'unsupported'),
          }[value] || L('未知', 'unknown'));
          return [item.domain === 'todo' ? L('待办', 'Todos') : L('日历', 'Calendar'),
            L('读取', 'Read') + ' ' + appStateText(item.state),
            L('新建', 'Create') + ' ' + verdict(item.create),
            L('修改', 'Update') + ' ' + verdict(item.update)].join(' · ');
        }
        function appProgress(helpers, data, app) {
          const wecom = app === 'wecom', channel = data.connectors[app];
          const installed = officialPresent(data, app);
          const identity = displayProof(data.proofs[app + '.identity']);
          const changed = wecom ? data.changed : data.feishuChanged;
          const match = wecom || data.proofs['feishu.application']?.state === 'verified';
          const mode = helpers.config?.mode === 'feishu';
          const items = (helpers.desktop?.items || []).filter(item => item.target === app);
          const access = items.find(item => item.kind === 'access');
          const pending = items.filter(item => !item.workId && !item.planId && ['event', 'todo'].includes(item.kind));
          const blocked = pending.find(item => {
            const domain = item.kind === 'event' ? 'calendar' : 'todo';
            // Match the handoff's writable destination before checking its
            // evidence. The connections catalog also includes read-only rows.
            const destination = deskDestination(helpers.desktop, item);
            const target = destination && data.sources.find(row => row.platform === app && row.domain === domain && row.id === destination.id);
            return !mode || target?.state !== 'verified' || target.create !== 'allowed';
          });
          const progress = (label, next) => ({ label, next, access, identity });
          if (access?.paused) return progress(L('已暂缓', 'Deferred'), L('草稿保留，准备好后继续。', 'Drafts kept. Resume when ready.'));
          if (!channel) return progress(L('尚未核验', 'Not checked'), L('重新读取接入记录。', 'Reload connection records.'));
          const component = data.components?.[app];
          if (component && (channel === 'missing' || channel === 'official' && component.state !== 'loaded'))
            return progress(componentLabel(component.state), componentHint(component));
          if (channel === 'missing') return installed
            ? progress(L('已安装，组件不可用', 'Installed, CLI unavailable'), L('检查官方插件及命令行配置，修复后重启宿主。', 'Check plugin and CLI settings. Restart the host after repair.'))
            : progress(L('未找到组件', 'Connector missing'), L('先在 DSH 安装官方插件并重启宿主。', 'Install the official plugin in DSH and restart the host.'));
          if (changed) return progress(L('身份已变化', 'Identity changed'), L('请核对原绑定，旧授权不会沿用。', 'Check the original binding. Prior grants no longer apply.'));
          if (identity.state === 'cliUnavailable') return progress(appStateText(identity.state),
            L('请先修复官方插件，再重新核验身份。', 'Repair the official plugin before checking identity again.'));
          if (identity.state === 'expired') return progress(appStateText(identity.state),
            L('本人在官方插件续期后，回到这里重新核验身份。', 'Renew in the official plugin, then verify your identity here.'));
          const known = data.access?.find(row => row.platform === app && ['ready', 'role', 'oneRead', 'demo'].includes(row.reason));
          if (identity.state !== 'verified' && known) return progress(L('已保存分项记录', 'Scope records available'), accessReason(known));
          if (identity.state !== 'verified') return progress(
            identity.state && identity.state !== 'unchecked' ? appStateText(identity.state)
              : channel === 'official' ? L('已安装，待核验身份', 'Installed, verify identity') : L('已配置，待核验身份', 'Configured, verify identity'),
            wecom ? L('本人在官方插件扫码，返回后检查真人和机器人。', 'Scan in the official plugin, then check user and bot here.')
              : L('本人在官方插件登录，返回后点「连接与核验」。', 'Sign in to the official plugin, then choose Connect and verify.'));
          if (!match) return progress(L('本人身份已核验', 'Identity verified'), L('核对飞书应用是否匹配。', 'Check that the Feishu app matches.'));
          if (blocked) return progress(L('身份已核验，写入待核实', 'Identity verified, write pending'),
            blocked.kind === 'event' ? L('核对目标日历和新建权限。', 'Check the calendar and create permission.')
              : L('核对目标清单和新建权限。', 'Check the task list and create permission.'));
          if (items.some(item => item.kind === 'brief' && !item.planId)) {
            const transport = helpers.state.transport;
            if (!wecom && (!mode || !transport?.connected || transport.name === 'fake')) return progress(
              L('本人身份已核验', 'Identity verified'), L('晨报投递还需连接飞书消息服务。', 'Connect Feishu messaging for briefing delivery.'));
            return progress(L('本人身份已核验', 'Identity verified'), L('请核对晨报和接收人，确认后再启用。', 'Review the briefing and recipient before enabling it.'));
          }
          return progress(wecom ? L('真人和机器人已核验', 'User and bot verified') : L('本人和应用已核验', 'User and app verified'),
            wecom && !pending.length ? L('仅绑定机器人不会读取聊天。', 'Bot linking alone does not read chat.')
              : L('业务权限和投递以各项记录为准。', 'Check each permission and delivery separately.'));
        }
        function ConnectionProgress({ helpers, data, app, compact }) {
          const { label, next, access, identity } = appProgress(helpers, data, app);
          const name = app === 'feishu' ? L('飞书', 'Feishu') : L('企业微信', 'WeCom');
          return h('div', { className: 'pa24-progress-row', 'data-testid': 'connection-progress-' + app },
            h('div', { className: 'pa24-row pa24-between' },
              h('strong', null, compact && name + ' · ', label),
              compact && h('button', { type: 'button', className: 'pa24-quiet', onClick: () => helpers.openApps(app),
                'aria-label': L('查看' + name + '接入详情', 'View ' + name + ' details') }, L('详情', 'Details'), icon('arrow', { width: 13, height: 13 }))),
            h('p', null, next),
            h(ReadAccess, { data, app, helpers, compact, tz: helpers.tz }),
            h('div', { className: 'pa24-row pa24-between' },
              identity.checkedAt && h('small', null, L('身份核验于 ', 'Identity checked ') + date(identity.checkedAt, helpers.tz)),
              access && helpers.adjust && h('button', { type: 'button', className: 'pa24-quiet', disabled: helpers.sending || !!helpers.busy || helpers.offline,
                'data-testid': 'access-toggle-' + app, onClick: () => helpers.adjust(access, { paused: !access.paused }) },
                access.paused ? L('继续接入', 'Resume setup') : L('稍后接入', 'Set up later'))));
        }
        function goalEvidence(latest, goalId) {
          return !goalId || latest?.goalId === goalId ? latest : latest?.earlier?.find(entry => entry.goalId === goalId);
        }
        function WecomRead({ helpers, service, goalId, onResult, receiptsOnly, resetOnly, sourceSetup }) {
          const { state, offline, desktop } = helpers;
          const binding = state.workspaceBinding;
          const [busy, setBusy] = React.useState(false), [offer, setOffer] = React.useState(null);
          const [organization, setOrg] = React.useState(''), [problem, setProblem] = React.useState('');
          const [revoking, setRevoking] = React.useState(false);
          const request = React.useRef(null);
          React.useEffect(() => {
            setOffer(null); setOrg(''); setProblem(''); setRevoking(false); setBusy(false);
            return () => { request.current?.abort(); request.current = null; };
          }, [binding, service, goalId, helpers.workspace.configVersion]);
          const evidence = desktop?.wecomRead || {};
          const domains = service ? [service] : ['calendar', 'todo'];
          const title = key => key === 'calendar' ? L('今天的企微日程', 'Today’s WeCom calendar') : L('企微待办', 'WeCom tasks');
          const action = async (op, args) => {
            if (request.current || !binding || offline) return;
            const controller = request.current = new AbortController();
            setBusy(true); setProblem('');
            try {
              const result = await rpc('desktop.change', { workspaceBinding: binding, op, goalId, ...args }, controller.signal);
              if (controller.signal.aborted) return;
              if (result.state === 'confirmation') {
                setOffer(result); setOrg(result.organization || '');
                return;
              }
              setOffer(null); setOrg(''); setRevoking(false);
              if (result.state === 'blocked') setProblem(L(result.nextStep,
                ({ changed:'The person or bot changed. Review the original connection.', identity:'Check your account and bot in the WeCom plugin.',
                  source:'Check the registered scope and access in Sources.', connectorUnavailable:'Check the official WeCom connector.' })[result.reason]
                  || appStateText(result.reason)));
              if (result.service) onResult?.(result.service, result);
              await helpers.observe?.();
            } catch {
              if (!controller.signal.aborted) {
                setOffer(null);
                setProblem(L('本次结果未核实。请查看原记录，再核对本人、组织与来源。', 'Result unconfirmed. Check the original record, account, organization and source.'));
                await helpers.observe?.();
              }
            } finally {
              if (controller === request.current) { request.current = null; setBusy(false); }
            }
          };
          const button = (label, id, click, props = {}) => h('button', { type: 'button', onClick: click, disabled: offline || busy,
            'data-testid': 'wecom-read-' + id, ...props }, label);
          const confirm = () => action('wecom_confirm', { previewId: offer.previewId, organization: organization.trim(), confirm: true });
          function receipt(key) {
            const entry = goalEvidence(evidence[key], goalId), result = entry?.result;
            if (!result || goalId && goalId !== entry.goalId || entry.state !== 'verified') return null;
            return h('details', { key, open: true, 'data-testid':'wecom-read-result' },
              h('summary', null, title(key), ' · ', result.complete ? L('已核对', 'Checked') : L('部分结果', 'Partial'), ' · ', result.items.length),
              h('small', null, sourceLabel(result.source), ' · ', date(result.checkedAt, result.timeZone), ' · ', result.timeZone),
              result.items.length ? h('ul', null, result.items.map(row =>
                h('li', { key: row.id }, row.allDay ? L('全天', 'All day') : row.start ? date(row.start, result.timeZone)
                  : row.dueAt ? date(row.dueAt, result.timeZone) : row.dueDate || '', ' ', row.title))) :
                result.complete && h('p', null, L('已查完所选范围，没有匹配事项。', 'No matches in the checked scope.')),
              !result.complete && h('p', null, L(result.reason || '查询范围不完整。', 'Coverage is incomplete. Check the original source.')));
          }
          if (receiptsOnly) return domains.map(receipt);
          return h('div', { className:'pa24-progress-row', 'aria-busy': busy, 'data-testid': 'wecom-independent-read' },
            !service && !resetOnly && h('strong', null, L('仅查企业微信', 'Read from WeCom only')),
            resetOnly ? null : offer ? h('div', { 'data-testid':'wecom-read-preview' },
              h('p', null, title(offer.service), ' · ', sourceLabel(offer.source), ' · ', sourceRoleLabel(offer.source.filter), ' · ', offer.date, ' · ', offer.timeZone),
              h('p', null, offer.name, ' · ', offer.ownerId, ' · ', offer.authority),
              h('label', null, L('请在企业微信核对所属组织并填写全名', 'Check the organization in WeCom and enter its name'),
                h('input', { value: organization, readOnly: !!offer.organization, maxLength: 100,
                  'data-testid':'wecom-read-organization', onChange: event => setOrg(event.target.value) })),
              h('p', null, L('组织由你核对。仅开放本次只读查询，不改原设置，不写入或推送。', 'You confirm the organization. This single read leaves all settings and records unchanged. It sends nothing.')),
              h('div', { className:'pa24-row' }, button(L('确认本人、组织并读取', 'Confirm account and read'), 'confirm', confirm,
                { disabled: busy || offline || !organization.trim(), className:'pa24-primary' }),
                button(L('取消', 'Cancel'), 'cancel', () => { setOffer(null); setOrg(''); }))) :
              h(React.Fragment, null, sourceSetup,
                h('div', { className:'pa24-row' }, domains.map(key => button((sourceSetup ? L('另查', 'Also check ') : L('查', 'Check ')) + title(key), key,
                  () => action('wecom_preview', { service:key }), { key, className:goalId && !sourceSetup ? 'pa24-primary' : undefined })))),
            h('div', { role:'status' }, busy ? L('正在核对…', 'Checking…') : problem),
            problem && h('button', { type:'button', className:'pa24-quiet', onClick:() => helpers.openApps('wecom') }, L('检查企微接入', 'Check WeCom setup')),
            !resetOnly && domains.map(receipt),
            !service && Object.values(evidence).some(e => e.checkedAt) && (revoking ?
              h('div', null, h('p', null, L('清除本地独立读取确认和结果。官方账号与原计划保持不变。', 'Clear the local read confirmation and results. The account and existing schedules stay unchanged.')),
                button(L('确认清除', 'Confirm reset'), 'revoke-confirm', () => action('wecom_revoke', { confirm:true })),
                button(L('保留', 'Keep'), 'revoke-cancel', () => setRevoking(false))) :
              button(L('撤回本地只读确认', 'Clear local read confirmation'), 'revoke', () => setRevoking(true), { className:'pa24-quiet' })));
        }
        function DesktopConnections({ helpers, compact, activeGoal, links }) {
          const { wait, data } = links;
          return h('section', { className: 'pa24-card pa24-progress', 'data-testid': 'desktop-connections' },
            h('h2', null, L('环境与接入', 'Environment & connections')),
            h(WecomRead, { helpers, resetOnly:activeGoal, key: helpers.state.workspaceBinding + ':' + !!activeGoal }),
            wait || ['feishu', 'wecom'].map(app => h(ConnectionProgress, { helpers, data, app, compact, key: app })));
        }
        function EnvironmentStatus({ helpers, data }) {
          const items = helpers.state.readiness?.items || [];
          const core = ['host', 'config', 'postgres', 'workspace'].map(id => items.find(row => row.id === id)?.state);
          const ready = core.every(value => value === 'ok');
          const review = helpers.session?.review;
          const model = data.proofs.models;
          const route = Object.keys(helpers.config.workerModels || {}).length;
          const policy = review?.installed === false ? L('未安装', 'Not installed')
            : review?.available === false ? L('不可用', 'Unavailable')
            : !review?.available || !review.mode ? L('状态待核实', 'Status unknown')
            : review.mode === 'auto' ? L('本会话已开启', 'On in this session') : L('本会话未开启', 'Off in this session');
          const link = (name, value, id, preset) => h('button', { type: 'button', className: 'pa24-quiet',
            onClick: () => helpers.openCard(id, null, preset) }, name + ' · ' + value, icon('chevron', { width: 14, height: 14 }));
          return h('div', { className: 'pa24-row pa24-environment', 'data-testid': 'environment-status' },
            link(L('工作区与账本', 'Workspace & ledger'), ready ? L('已就绪', 'Ready')
              : core.includes('error') ? L('需处理', 'Needs attention') : L('待核验', 'Unverified'), 'healthcheck'),
            link(L('模型', 'Models'), (route ? L('已设路由', 'Routes set') : L('沿用默认', 'Defaults'))
              + ' · ' + (model?.state === 'verified' ? appStateText(model.state) : L('可用性待核实', 'Availability unknown')), 'budget'),
            h('span', { className: 'pa24-meta' }, L('自动授权审查', 'Auto review') + ' · ' + policy));
        }

        function homeData(extra) {
          const rawCalendar = extra.calendar, rawTodos = extra.todos, rawRuns = extra.runs, rawReview = extra.review;
          const calendar = rawCalendar && Array.isArray(rawCalendar.sources) && Array.isArray(rawCalendar.events) && Array.isArray(rawCalendar.conflicts) && Number.isSafeInteger(rawCalendar.count) ? rawCalendar : null;
          const todos = rawTodos && Array.isArray(rawTodos.sources) && Array.isArray(rawTodos.tasks) && rawTodos.counts && ['open', 'overdue', 'today'].every(key => Number.isSafeInteger(rawTodos.counts[key])) ? rawTodos : null;
          const runs = rawRuns && ['waiting_work', 'active_work', 'failed_work', 'unresolved', 'unresolved_events', 'failed24'].every(key => Number.isSafeInteger(rawRuns[key])) ? rawRuns : null;
          const review = rawReview && Number.isSafeInteger(rawReview.count) ? rawReview : null;
          const valid = { calendar, todos, runs, review };
          const problem = key => extra._errors?.[key] || (extra[key] !== undefined && !valid[key] ? L('首页响应不完整，请重试读取。', 'The home response is incomplete. Retry reading.') : '');
          return { ...valid, problem };
        }

        // These are shortcuts into the existing board, records and settings.
        // Keep card IDs stable for saved preferences and older links.
        const manualStyle = `
          .pa24-progress-row{padding:10px 0;overflow-wrap:anywhere}
          .pa24-progress-row+.pa24-progress-row{border-top:1px solid var(--pa-line)}
          .pa24-progress-row p,.pa24-progress-row small{color:var(--pa-muted);font-size:13px}
          .pa24-progress-row .pa24-row,.pa24-environment{flex-wrap:wrap;gap:4px}
          .pa24 .pa24-progress-row button.pa24-quiet{padding:2px 4px;min-height:30px;color:var(--pa-blue)}
          .pa24-progress-row strong{min-width:0}
          .pa24-environment{margin-bottom:8px;padding:6px;background:var(--pa-soft);border-radius:10px}
          .pa24-directory{margin-bottom:16px;display:grid;gap:10px;padding:16px 20px}
          .pa24-directory-head,.pa24-directory-search,.pa24-directory-list{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
          .pa24-directory-head{justify-content:space-between}
          .pa24-directory-search{min-width:0;max-width:100%;color:var(--pa-muted);position:relative}
          .pa24-directory-search>svg{position:absolute;left:10px;pointer-events:none}
          .pa24-directory-search input{width:265px;max-width:100%;padding:6px 10px 6px 34px}
          .pa24-directory-group{display:grid;grid-template-columns:135px minmax(0,1fr);align-items:baseline;gap:10px;padding-top:8px;border-top:1px solid var(--pa-line)}
          .pa24-directory-group h3{font-size:13px;color:var(--pa-muted)}
          .pa24-directory-list{gap:3px}
          .pa24-directory-list button{background:transparent;border-color:transparent;min-height:32px;padding:4px 9px;white-space:normal;text-align:left}
          .pa24-directory-list button svg{color:var(--tone);flex-shrink:0}
          .pa24-directory-list button:hover:not(:disabled){background:var(--pa-soft)}
          @container(max-width:830px){.pa24-directory-group{grid-template-columns:1fr;gap:4px}}
        `;

        // Index only static labels and synonyms. No personal content is searched.
        const manualGroups = [
          { title: ['事务与计划', 'Work & plans'], tone: 'blue', items: [
            ['agenda', 'calendarRange', '我的安排', 'My agenda', '今天 今日 时间线 today timeline', '帮我按时间列出今天的安排和冲突。', 'Show my schedule and conflicts for today.'],
            ['reminders', 'calendar', '日程', 'Calendar', '会议 日历 改期 meeting', '帮我看看明天下午还有哪些空档。', 'Find my free time tomorrow afternoon.'],
            ['work', 'tasks', '待办', 'Todos', '清单 任务 截止 tasks', '帮我列出我负责且今天到期的待办。', 'Show my own todos due today.'],
            ['brief', 'sunrise', '工作晨报', 'Morning brief', '简报 早报 briefing', '工作日早上八点把晨报发到我的飞书，先给我看预览。', 'Preview a weekday 8 am briefing to me on Feishu.'],
            ['planning', 'sunset', '今日计划与复盘', 'Daily plan & review', '重点 成果 采纳 priorities', '结合今天的日程和待办，先建议三件重点工作。', 'Suggest three priorities based on today’s calendar and todos.'],
            ['digest', 'calendarClock', '定时任务', 'Scheduled tasks', '周期 自动化 暂停 运行 recurring', '列出已启用的定时任务和下次运行时间。', 'List enabled tasks and their next run times.'],
            ['alerts', 'clock', '提醒', 'Reminders', '闹钟 稍后 alert', '帮我核对已有提醒和各自的送达渠道。', 'Check my existing reminders and their delivery channels.'],
            ['skills', 'blocks', 'Skill 管理', 'Skill management', '技能 版本 导入 version', '列出可用的 Skill 和各自需要的权限。', 'List available skills and their required permissions.'],
            ['activity', 'history', '交办与运行记录', 'Requests & run history', '执行 历史 结果 回执 投递 审查 撤销 receipts', '哪些交办还需要我确认或核对结果？', 'Which requests still need my decision or verification?'],
          ] },
          { title: ['知识与资料', 'Knowledge & content'], tone: 'violet', items: [
            ['notes', 'note', '本地笔记', 'Local notes', '记录 想法 memo', '记一条本地笔记，', 'Save a local note, '],
            ['qwennote', 'chat', '听记与录音', 'Minutes & recordings', '转写 纪要 qwennote transcript', '帮我核对听记能读取哪些内容。', 'Check what recordings I can access.'],
            ['review', 'pen', '手写审核', 'Handwriting review', '原稿 候选 审批 materials', '列出需要我审核的手写记录，先不执行候选行动。', 'List handwritten notes awaiting my review. Leave suggested actions pending.'],
            ['wiki', 'folder', '飞书知识库', 'Feishu wiki', '文档 节点 documents', '核对飞书知识库当前选中的节点和读取权限。', 'Check the selected Feishu wiki node and its read access.'],
            ['memory', 'memory', '结构化记忆', 'Structured memory', '事实 修订 历史 json', '请列出已记录的工作偏好和来源。', 'Show my saved work preferences and their sources.'],
            ['discussions', 'chat', '项目讨论', 'Project discussions', '会议 议题 承诺 meeting', '帮我核对项目讨论中还有哪些承诺未完成。', 'Check outstanding commitments from project discussions.'],
          ] },
          { title: ['接入与维护', 'Setup & maintenance'], tone: 'green', items: [
            ['applications', 'plug', '环境与接入', 'Environment & connections', '连接 配置 安装 授权 飞书 企业微信 企微 wecom weixin feishu qwennote', '飞书和企微分别接到哪一步了？下一步需要我做什么？', 'How far along are Feishu and WeCom setup, and what do you need from me?'],
            ['preferences', 'clock', '偏好与通知', 'Preferences & notifications', '语音 时区 隐私 消息 推送 privacy voice', '告诉我现在生效的时区和默认通知渠道。', 'Show my active time zone and default notification channel.'],
            ['workspace', 'folder', '工作区与配置', 'Workspace & config', '目录 绑定 切换 恢复 folder', '现在用的是哪个工作区？配置是否已生效？', 'Which workspace is active and is its configuration in effect?'],
            ['config', 'code', '参数配置', 'Configuration', '高级 设置 工具 来源 settings mcp', '检查有哪些已保存但尚未生效的设置。', 'Check for saved settings that are not yet active.'],
            ['healthcheck', 'shield', '健康检查', 'Health check', '诊断 告警 修复 diagnostics', '根据已有检查记录说明哪些问题需要我处理。', 'Use existing health reports to tell me what needs my attention.'],
            ['budget', 'pulse', '模型与预算', 'Models & budget', '账单 限额 用量 费用 costs usage', '查看当前模型、用量和预算余额。', 'Show the current model, usage and remaining budget.'],
            ['storage', 'history', '账本与备份', 'Ledger & backups', '存储 恢复 数据库 sqlite restore', '上次备份是什么时候？请只查看已有记录。', 'When was the last backup? Read existing records only.'],
          ] },
        ];
        const manualItems = manualGroups.flatMap(group => group.items);
        function manualExample(id, preset) {
          const key = id === 'config' && dailySettings[preset?.value?.section] ? 'preferences'
            : ['feishu', 'wecom', 'weixin', 'scenarios'].includes(id) ? 'applications' : id;
          const item = manualItems.find(row => row[0] === key);
          return item ? L(item[5], item[6]) : '';
        }
        function ManualDirectory({ helpers }) {
          const binding = helpers.state.workspaceBinding;
          const model = planRowState(helpers.planStates, 'manual-directory:' + binding, {});
          const { query = '' } = React.useSyncExternalStore(model.subscribe, model.getSnapshot);
          const words = query.trim().toLowerCase().split(/\s+/);
          const matches = manualGroups.map(group => ({ ...group, items: group.items.filter(([, , zh, en, keywords]) => {
            const index = [zh, en, keywords, ...group.title].join(' ').toLowerCase();
            return words.every(word => index.includes(word));
          }) })).filter(group => group.items.length);
          const open = id => {
            const app = /企微|企业微信|wecom/i.test(query) ? 'wecom'
              : /微信|weixin/i.test(query) ? 'weixin' : /qwennote/i.test(query) ? 'qwennote' : 'feishu';
            helpers.openManual(id, id === 'applications' ? { app } : null, id);
          };
          const search = L('搜索页面，如晨报、企微', 'Find a page, e.g. WeCom');
          return h('section', { className: 'pa24-card pa24-directory', 'aria-labelledby': 'pa24-directory-title', 'data-testid': 'manual-directory' },
            h('div', { className: 'pa24-directory-head' },
              h('h2', { id: 'pa24-directory-title' }, L('查看与调整', 'View & adjust')),
              h('label', { className: 'pa24-directory-search' }, icon('search', { width: 16, height: 16 }),
                h('input', { type: 'search', 'aria-label': search, placeholder: search, value: query,
                  onChange: event => model.update({ query: event.target.value }),
                  onKeyDown: event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === 'Escape') model.update({ query: '' });
                    if (event.key === 'Enter' && matches.length === 1 && matches[0].items.length === 1) {
                      event.preventDefault(); open(matches[0].items[0][0]);
                    }
                  } }))),
            !matches.length && h('p', { role: 'status' }, L('没找到这个页面。换个关键词，或按 Esc 显示全部。', 'No matching pages. Try another term or press Esc to show all.')),
            matches.map(group => h('div', { key: group.tone, className: 'pa24-directory-group pa24-tone-' + group.tone },
              h('h3', null, L(...group.title)), h('div', { className: 'pa24-directory-list' },
                group.items.map(([id, glyph, zh, en]) => h('button', { key: id, type: 'button', 'data-testid': 'home-manual-' + id,
                  onClick: () => open(id) }, icon(glyph, { width: 16, height: 16 }), L(zh, en)))))));
        }

        function MorningBrief({ helpers }) {
          const { data, wait } = useApplicationLinks(helpers);
          const plans = data?.schedules?.filter(plan => plan.goal === 'brief');
          return h(React.Fragment, null, h(DesktopDrafts, { helpers, kinds: ['brief'] }),
            h('section', { className: 'pa24-card' }, wait || (!plans ? h('p', { role: 'alert' }, L('请刷新后重新读取晨报计划。', 'Refresh to reload the briefing plans.'))
              : plans.length ? plans.map(plan => h('div', { key: plan.id, className: 'pa24-hub-step' },
                h('div', null, h('b', null, plan.title), h('small', null, plan.active ? L('已启用', 'Enabled') : L('未启用', 'Inactive'))),
                h('button', { type: 'button', onClick: () => helpers.openPlan(plan.id) }, L('核对时间与接收人', 'Review time and recipient'))))
                : h(React.Fragment, null, h('p', null, L('还没有晨报计划。先核对时间、内容和接收人，确认后再启用。', 'No briefing plan yet. Review time, content and recipient before enabling.')),
                  h('button', { type: 'button', onClick: () => helpers.openCard('digest', null, { scenario: 'morning' }) }, icon('sunrise'), L('预览晨报设置', 'Preview briefing settings'))))));
        }

        function PreferencesDetail({ helpers }) {
          const section = helpers.detailPreset?.value?.section || 'preferences';
          return h(React.Fragment, null,
            h('div', { className: 'pa24-row', style: { marginBottom: 14 } }, Object.entries(dailySettings).map(([id, item]) =>
              h('button', { type: 'button', key: id, 'aria-pressed': id === section, className: id === section ? 'pa24-tone-blue' : 'pa24-quiet',
                onClick: () => helpers.openManual('preferences', { section: id }, 'preferences') }, L(...item.title)))),
            h(ConfigFormDetail, { key: section, helpers: { ...helpers, detailPreset: { card: 'config', value: { section } } } }));
        }

        const manualPages = {
            agenda: ['work', '今天的日程、待办与本地草稿', 'Today’s events, todos and local drafts', helpers => {
              const { calendar, todos, problem } = homeData(helpers.extra);
              return h(React.Fragment, null,
                ((!calendar && !problem('calendar')) || (!todos && !problem('todos'))) &&
                  h('p', { role: 'status', className: 'pa24-meta' }, L('正在读取日程和待办…', 'Loading calendar and todos…')),
                h(DesktopDrafts, { helpers, kinds: ['event', 'todo'] }),
                h('div', { className: 'pa24-home-boards' }, h(HomeCalendarBoard, { data: calendar, error: problem('calendar'), helpers }),
                  h(HomeTodoBoard, { data: todos, error: problem('todos'), helpers })));
            }],
            planning: ['work', '重点、采纳与成果', 'Priorities, decisions and outcomes', helpers => h(HomeWorkPlanning, { helpers })],
            brief: ['work', '草稿和已有计划', 'Drafts and existing plans', helpers => h(MorningBrief, { helpers })],
            alerts: ['work', '日历提醒、条件跟进与历史', 'Calendar reminders, follow-ups and history', helpers => h(ReminderDetail, helpers)],
            notes: ['knowledge', '保存在当前工作区', 'Saved in this workspace', helpers => h(DesktopDrafts, { helpers, kinds: ['note'] })],
            discussions: ['knowledge', '安排、议题与承诺', 'Meetings, topics and commitments', helpers => h(HomeMeetings, { helpers })],
            preferences: ['setup', '个人偏好、通知和隐私', 'Personal settings, delivery and privacy', helpers => h(PreferencesDetail, { helpers })],
        };
        function manualPage(id) {
          if (!Object.hasOwn(manualPages, id)) return null;
          const page = manualPages[id];
          const [cat, zh, en, render] = page;
          return { id, cat, title: manualItems.find(item => item[0] === id).slice(2, 4), sub: [zh, en],
            detail: helpers => helpers.workspace && h(React.Fragment, { key: helpers.state.workspaceBinding }, render(helpers)) };
        }

        function navigationEntry(id) {
          if (id === 'scenarios') return { id, cat: 'setup', title: ['按目标配置', 'Set up by goal'], sub: ['只准备需要的功能', 'Choose what you need'],
            detail: helpers => helpers.workspace ? h(ScenarioSetup, { key: helpers.state.workspaceBinding + helpers.workspace.configVersion, helpers }) : null };
          if (id === 'applications') return { id, cat: 'setup', title: ['应用连接', 'App connections'], sub: ['按需连接和修复', 'Connect or repair'],
            detail: helpers => helpers.workspace ? h(Applications, { key: helpers.state.workspaceBinding + helpers.workspace.configVersion, helpers }) : null };
          return CARDS.find(c => c.id === id) || manualPage(id);
        }

        function BriefSample() {
          const sample = (name,title,time) => h('div',{className:'pa24-row'},icon(name,{width:17,height:17}),title,h('small',{className:'pa24-muted'},time));
          return h('aside',{className:'pa24-sample','data-testid':'install-sample','aria-label':L('工作晨报示例','Sample morning brief')},
            h('div',{className:'pa24-sample-board'},
              h('svg',{viewBox:'0 0 360 126',preserveAspectRatio:'xMidYMid slice','aria-hidden':true},
                h('rect',{width:360,height:126,fill:'#dceee2'}),h('circle',{cx:254,cy:68,r:37,fill:'#f8c76a'}),
                h('path',{d:'M-5 82 Q72 37 166 72 T370 62 V130H-5Z',fill:'#97cbb3'}),
                h('path',{d:'M0 65 Q80 50 173 96 T360 64 V130H0Z',fill:'#5aab8c'}),
                h('path',{d:'M0 106 Q82 86 205 111Q297 98 365 68V130H0Z',fill:'#287965'}),
                h('path',{d:'M-7 119 Q85 99 177 126L375 110V133H-7Z',fill:'#175748'}),
                h('path',{d:'M177 36q5-1 8 4q2-6 7-6M199 25q3 0 5 3q2-4 6-4',stroke:'#307668',strokeWidth:1.5,fill:'none'}),
                h('text',{x:25,y:38,fill:'#195448',fontSize:13,fontWeight:600},L('工作晨报','Morning brief')),
                h('text',{x:23,y:74,fill:'#114537',fontSize:31,fontWeight:600},'08:00')),
              h('div',{className:'pa24-row pa24-between'},h('h2',null,L('今天的安排','Today’s agenda')),badge(L('示例','Sample'),'neutral')),
              sample('calendarRange',L('产品设计评审','Design review'),'09:30 – 10:15'),
              sample('tasks',L('发送评审纪要','Send review notes'),L('11:30 前','By 11:30')),
              sample('calendarRange',L('季度计划讨论','Quarterly planning'),'14:00 – 15:00')),
            h('div',{className:'pa24-row pa24-sample-float'},tile('check','green'),
              h('div',null,h('strong',null,L('内置 Skill · 工作晨报','Built-in Skill · Morning brief')),
                h('p',{className:'pa24-meta'},L('确认时间后再启用','Starts only after confirmation')))));
        }

        function QuickStart({ state, goal, choose, close, create, pending, offline, helpers }) {
          const { workspace, openCard, openCalendar, openRobot, busy } = helpers;
          const goals = [
            { id: 'day', icon: 'calendarRange', tone: 'blue', label: L('安排今天', 'Plan my day'), hint: L('梳理日程和待办，排出先后', 'Put appointments and tasks in order'),
              prompt: L('我今天有几件事要做，帮我排个顺序。先问我有哪些事。', 'Help me plan today. Start by asking what I need to do.') },
            { id: 'note', icon: 'note', tone: 'green', label: L('整理想法', 'Organize my notes'), hint: L('把零散的记录整理成要点', 'Turn rough notes into key points'),
              prompt: L('我会发一段零散的想法，请帮我整理成三个要点。', 'I’ll share some rough notes. Help me turn them into three key points.') },
            { id: 'brief', icon: 'sunrise', tone: 'amber', label: L('设置晨报', 'Set up a briefing'), hint: L('每天早上看看有哪些安排', 'Get a summary each morning'),
              prompt: L('我想每天早上八点收到晨报。请先和我确认内容和接收位置。', 'I’d like an 8 am briefing. Check the content and destination with me first.') },
          ];
          const selected = goals.find(row => row.id === goal);
          const step = !goal ? 'goals' : workspace ? 'result' : 'confirm';
          const [copy, setCopy] = React.useState('');
          const heading = React.useRef(null);
          const firstRender = React.useRef(true);
          React.useEffect(() => {
            if (workspace || !firstRender.current) heading.current?.focus();
            firstRender.current = false;
          }, [step]);
          const intro = (label, title, text) => h('div', { className: 'pa24-quick-intro' }, h(StartLandscape),
            h('div', null, h('small', null, label), h('h2', { tabIndex: -1, ref: heading, id: 'quick-title' }, title), h('p', null, text)));
          const action = (id, label, onClick, primary = false, disabled = false) =>
            h('button', { type: 'button', 'data-testid': 'quick-' + id, onClick, disabled: disabled || pending,
              className: primary ? 'pa24-primary' : 'pa24-quiet' }, label, primary && icon('arrow', { width: 17, height: 17 }));
          const chooseFolder = action('existing', L('使用已有文件夹', 'Use an existing folder'), () => openCard('workspace'));
          const leave = action('home', L('返回首页', 'Go to home'), close);
          const back = action('back', L('重新选择', 'Choose again'), () => choose(null));
          const section = (...body) => h('section', { className: 'pa24-quick', 'aria-labelledby': 'quick-title', 'data-testid': 'quick-start' }, ...body);
          if (!workspace && !goal) return h('section',{className:'pa24-first','data-testid':'quick-start'},
            h('div',null,
              h('div',{className:'pa24-row pa24-desk-sub'}, icon('spark'), L('DSH　 /　 首次使用','DSH　 /　 First use')),
              h('h2',{id:'quick-title'}, L('从今天起，','Starting today,'), h('br'), L('让24私助帮你安排。','let 24PA plan with you.')),
              h('p',{className:'pa24-muted'},L('想让助理每天替你做什么？自带工作晨报，也可以用一句话创建自己的 Skill 应用。定时执行前会先请你确认。','What would you like help with each day? Try the built-in morning brief or describe a Skill of your own. Schedules only start with your confirmation.')),
              h(InstallationCheck,{state,offline,key:state.setupToken,proceed:() => choose('chat'),
                adjust:action('existing',L('调整','Change'),() => openCard('workspace'))})),
            h(BriefSample),
            h('div',{className:'pa24-row pa24-meta'},icon('shield'),L('示例仅供预览。检查环境不会调用模型、登录账号或发送消息。','Sample only. Checking your setup won’t call a model, sign in or send a message.')));
          if (!goal) return section(
            intro(workspace ? L('快速开始', 'Quick start') : L('欢迎使用24私助', 'Welcome to 24PA'),
              L('先从哪件事开始？', 'What would you like to do first?'),
              L('选一件试试。以后随时可以换，其他应用也可以稍后再连。', 'Pick one to try. You can change your mind and connect apps later.')),
            h(InstallationCheck, { state, offline, key: state.workspaceBinding || state.setupToken, proceed: workspace ? close : () => choose('chat') }),
            h('div', { className: 'pa24-goals' }, goals.map(row =>
              h('button', { type: 'button', key: row.id, className: 'pa24-goal pa24-tone-' + row.tone, 'data-testid': 'quick-goal-' + row.id, onClick: () => choose(row.id) },
                tile(row.icon, row.tone), h('b', null, row.label), h('small', null, row.hint), icon('arrow', { width: 17, height: 17 })))),
            h('div', { className: 'pa24-quick-actions' }, workspace ? leave : chooseFolder,
              action('skip', L('先随便聊聊', 'Start with a chat'), () => choose('chat'))));
          if (!workspace) return section(
            intro(selected?.label || L('开始对话', 'Start a chat'), L('为你准备一个专用空间', 'Create a space for your assistant'),
              L('用一个新文件夹保存你的设置和记录。已有文件夹里的资料不会被改动。', 'Your settings and records will go into a new folder. Existing folders will stay untouched.')),
            h('div', { className: 'pa24-quick-box' },
              h('h3', null, icon('folder'), ' ', L('保存在运行24私助的设备上', 'Stored on the device running 24PA')),
              h('p', null, L('可以先体验对话。连接日历、发送消息或开启定时任务时，会另行向你确认。', 'You can try a chat first. Connecting a calendar, sending messages and scheduling tasks need separate confirmation.')),
              h('p', { className:'pa24-meta' }, state.setupDirectory, '/24pa-workspace-… · SQLite'), chooseFolder),
            h('div', { className: 'pa24-quick-actions' }, back,
              action('create', pending ? L('正在准备…', 'Preparing…') : L('创建专用空间', 'Create my space'), create, true, busy || offline)));
          const demo = workspace.config?.mode === 'demo';
          const blocked = offline || !!workspace.configError || !workspace.localSessionId;
          const example = selected?.prompt || L('你能帮我做哪些事？', 'What can you help me with?');
          const copyExample = async () => {
            try { await navigator.clipboard.writeText(example); setCopy(example); }
            catch { setCopy('manual'); }
          };
          const next = goal === 'brief' ? action('plans', L('配置晨报', 'Set up briefing'), () => helpers.openScenarios('brief'))
            : goal === 'day' && !demo ? action('calendar', L('查看日程', 'View calendar'), () => openCalendar({}))
            : action('connect', L('按目标配置', 'Set up by goal'), () => helpers.openScenarios(goal));
          return section(
            intro(selected?.label || L('开始对话', 'Start a chat'), blocked ? L('还需要检查一下', 'A check is needed') : L('可以开始对话了', 'Ready to chat'),
              blocked ? L('请检查连接和当前空间，再继续。', 'Check the connection and current workspace before continuing.')
                : demo ? L('当前是体验模式，可以先聊聊。使用真实日历和待办前，还需要确认连接。', 'Try a chat in demo mode. Check your connections before using real calendars and tasks.')
                : L('继续使用当前空间。打开对话后，由你决定发送什么。', 'Keep using your current space. You choose what to send in chat.')),
            h('div', { className: 'pa24-quick-box', 'data-testid': 'quick-result' },
              h('div', { className: 'pa24-row pa24-between' },
                h('h3', null, L('试着这样说', 'Try saying')),
                action('copy', L('复制示例', 'Copy example'), copyExample)),
              h('p', { className: 'pa24-quick-draft' }, example),
              h('p', { className: 'pa24-meta', role: 'status' }, copy === example
                ? L('已复制。打开对话，粘贴后由你发送。', 'Copied. Open chat, paste and send when ready.')
                : copy === 'manual' ? L('请选中上面的文字手动复制。', 'Select the text above to copy it manually.')
                  : L('这句话只是示例，尚未发送。', 'This is a suggestion. Nothing has been sent.'))),
            h('div', { className: 'pa24-quick-actions' }, h('div', { className: 'pa24-row' }, leave,
              blocked ? action('repair', L('检查工作区', 'Check workspace'), () => openCard('workspace')) : next, !blocked && action('apps', L('应用连接', 'App connections'), () => helpers.openApps())),
              action('chat', L('打开对话', 'Open chat'), openRobot, true, busy || blocked)));
        }


        const meetingStates = {
          pending: ['待确认', 'Awaiting confirmation', 'amber', 'clock'],
          working: ['办理中', 'In progress', 'blue', 'pulse'],
          completed: ['已办理', 'Done', 'green', 'check'],
          check: ['待核对', 'Needs verification', 'amber', 'alert'],
          failed: ['未办理', 'Not completed', 'danger', 'alert'],
          dismissed: ['已撤回预览', 'Preview withdrawn', 'neutral', 'info'],
          blocked: ['需要授权', 'Access needed', 'amber', 'shield'],
        };
        const meetingButton = (id, symbol, label, onClick, disabled = false, className = '') =>
          h('button', { type: 'button', 'data-testid': 'meeting-' + id, className, disabled, onClick }, icon(symbol), label);

        function MeetingDraft({ card, kind, close, helpers }) {
          const input = React.useRef(null), [notice, setNotice] = React.useState('');
          React.useEffect(() => { input.current?.focus(); }, [kind]);
          const reference = card && L(`安排 ${card.meetingId}（版本 ${card.revision}）`, `Meeting ${card.meetingId} (revision ${card.revision})`);
          const draft = kind === 'start'
            ? L('安排明天下午的项目讨论，整理上次会议的未完成事项', 'Schedule a project discussion for tomorrow afternoon and list unfinished items from the last meeting.')
            : [reference, kind === 'ask' ? L('请查这次办理的依据、结果和仍需跟进的事项，不改动日程。', 'Show the evidence, outcome and outstanding items. Do not change the calendar.')
              : kind === 'cancel' ? L('请预览取消这场会议的影响，等我确认。', 'Preview the impact of cancelling this meeting and wait for my confirmation.')
              : L('我想调整时间。请先问我新的起止时间，再给我预览，等我确认。', 'Ask for new start and end times, preview the change, then wait for my confirmation.')].join('\n');
          React.useEffect(() => setNotice(''), [draft]);
          const copy = async () => {
            try { await navigator.clipboard.writeText(draft); if (input.current?.value === draft) setNotice('copied'); }
            catch { if (input.current?.value === draft) { input.current.select(); setNotice('manual'); } }
          };
          return h('div', { className: 'pa24-home-planning-draft', onKeyDown: event => { if (event.key === 'Escape') close(); } },
            h('label', { className: 'pa24-material-field' }, L('对话草稿', 'Chat draft'),
              h('textarea', { ref: input, readOnly: true, rows: 3, value: draft, 'data-testid': 'meeting-draft' })),
            h('div', { className: 'pa24-row' },
              meetingButton('copy', 'note', L('复制草稿', 'Copy draft'), copy),
              draftHandoff(helpers, draft) || meetingButton('chat', 'chat', L('打开对话', 'Open chat'), helpers.openRobot),
              meetingButton('close', 'close', L('关闭草稿', 'Close draft'), close)),
            h('p', { role: 'status', className: 'pa24-meta' }, notice === 'copied' ? L('已复制。请在对话中粘贴、检查后发送。', 'Copied. Paste into chat, check, then send.')
              : notice === 'manual' ? L('请手动复制草稿。', 'Please copy the draft manually.') : L('尚未发送，请在对话中核对。', 'Nothing sent. Review the draft in chat.')));
        }

        function MeetingEvidence({ card }) {
          const latest = card.review?.latest || [], tasks = card.review?.tasks;
          const open = tasks?.tasks?.filter(task => task.status === 'open') || [];
          return h('details', null,
            h('summary', { 'data-testid': 'meeting-evidence' }, L('最近可核实的讨论和未完成事项', 'Latest verified discussion and unfinished items')),
            card.review?.discussionsIncomplete && h('p', { role: 'status' }, L('部分讨论暂时无法核实，可能还有更近的记录。', 'Some discussions could not be verified. A later discussion may be missing.')),
            !latest.length && h('p', null, L('还没有可核实的讨论。请在对话中核对已审核的会议资料。', 'No discussion could be verified. Check the reviewed meeting notes in chat.')),
            latest.length > 1 && h('p', null, L('最近有多条同时的讨论，请核对原会议。', 'Several discussions share the latest time. Check the original meetings.')),
            latest.map(row => h('div', { key: row.noteId },
              h('h3', null, row.meeting.title, ' · ', date(row.discussedAt, card.timeZone)),
              h('p', { className: 'pa24-meta' }, row.title, L(` · 第 ${row.version} 版`, ` · Version ${row.version}`)),
              h('p', { className: 'pa24-meta' }, L('本人确认时间', 'Confirmed by you on'), ' ', date(row.confirmedAt, card.timeZone)),
              h('p', null, L('讨论人', 'Participants'), ' · ', row.participants.map(person => person.context || person.text).join(' · ')),
              row.commitments.length ? h('div', null, L('当时标注的待跟进约定，进展需另核实', 'Flagged for follow-up at the time. Progress needs checking.'),
                h('ul', null, row.commitments.map((item, index) => h('li', { key: index }, item.context || item.text))))
                : h('p', null, L('这份资料中没有已标注的待跟进约定。', 'No commitments flagged for follow-up in these notes.')))),
            h('h3', null, L('项目待办', 'Project tasks')),
            open.length ? h('ul', null, open.map((task, index) => h('li', { key: index }, task.summary, ' · ',
              h('span', { className: 'pa24-meta' }, L('上次核对', 'Last checked'), ' ', date(task.checkedAt, card.timeZone)))))
              : tasks && !tasks.missing.length && h('p', null, L('上次核对时没有未完成的待办。', 'No open tasks at the last check.')),
            (!tasks || tasks.missing.length > 0) && h('p', null, L('只能核实部分待办。请检查原清单和查看权限。', 'Task coverage is limited. Check the original lists and access.')),
            h('p', { className: 'pa24-meta' }, L('这里只整理线索，不会新增、分派或完成待办。', 'This review does not create, assign or close tasks.')));
        }

        function MeetingCard({ helpers, card, settle, saving, draft }) {
          const { state, action, previous, timeZone, workId, delivery } = card;
          const pending = state === 'pending', blocked = state === 'blocked', cancelling = action === 'calendar_cancel';
          const expired = blocked && card.reason === 'expired';
          const changeable = (!cancelling && (pending || state === 'completed' && card.verified)) || (state === 'dismissed' && !!previous);
          const [zhLabel, enLabel, tone, symbol] = meetingStates[state];
          const app = card.platform === 'wecom' ? L('企业微信', 'WeCom') : L('飞书', 'Feishu');
          const range = value => new Intl.DateTimeFormat(displayLocale(), { timeZone, dateStyle: 'medium', timeStyle: 'short', hour12: false })
            .formatRange(new Date(value.start), new Date(value.end));
          const operation = cancelling ? L('取消整场会议', 'Cancel the entire meeting') : action === 'calendar_update' ? L('改期', 'Reschedule') : L('添加到日历', 'Add to calendar');
          const showHistory = id => helpers.openRuns({ kind: 'work', range: 'all', workId: id }, null, id);
          const notifications = { none: L('暂无通知记录', 'No notification recorded'), pending: L('通知待发送', 'Notification pending'), delivered: L('通知已送达', 'Notification delivered'),
            failed: L('通知未送达', 'Notification not delivered'), unknown: L('通知送达待核对', 'Notification delivery unverified') };
          return h('article', { 'data-testid': 'meeting-card', 'data-revision': card.revision },
            h('div', { className: 'pa24-row', role: 'status' }, badge(expired ? L('预览已过期', 'Preview expired') : L(zhLabel, enLabel), tone, symbol),
              h('strong', null, card.name), card.goal && h('span', null, card.goal), !blocked && h('span', null, operation)),
            expired ? h('p', null, L('预览已过期。请在对话中重新核对时间和日历。', 'Preview expired. Check the time and calendar again in chat.'))
              : blocked ? h('p', null, L(`请检查${app}日历的访问与写入权限，再回来刷新。`, `Check ${app} calendar access and write permissions, then refresh here.`))
              : h('div', null,
                h('p', null, card.summary, ' · ', app, ' · ', card.calendarName),
                h('p', null, range(card), ' · ', timeZone),
                previous && !cancelling && h('p', { className: 'pa24-meta' }, L('原时间', 'Previous time'), ' · ', range(previous)),
                saving ? h('p', { role: 'status' }, L('正在提交，请稍候…', 'Submitting…')) : pending && h('p', { className: 'pa24-meta' }, cancelling ? L('确认后将取消原日历上的整场会议。', 'Confirming cancels the entire event on the original calendar.')
                  : L('确认后只调整这份日程，不邀请他人。', 'Only this calendar entry will change. No invitations will be sent.')),
                state === 'dismissed' && previous && h('p', null, L('原会议没有变动。', 'The original meeting is unchanged.')),
                workId && h('p', { className: 'pa24-meta' }, [L('已受理', 'Request accepted'),
                  card.accepted ? L('平台已接收', 'Platform accepted') : L('尚无平台接收凭据', 'No platform receipt yet'),
                  card.verified ? L('已回读核实', 'Verified by reading back') : L('尚未回读核实', 'Not yet verified'), notifications[delivery]].filter(Boolean).join(' · ')),
                state === 'failed' && h('p', null, L('请打开办理记录核对原因，再决定下一步。', 'Check the history before deciding what to do next.')),
                state === 'check' && h('p', null, L('请先核对原日程，避免重复办理。', 'Check the original calendar before trying anything else.'))),
            h('div', { className: 'pa24-row pa24-planning-actions' },
              pending && meetingButton('confirm', 'check', L(`确认${operation}`, `Confirm · ${operation}`), () => settle('confirm'), saving || !card.confirmationId),
              expired && meetingButton('change', 'chat', L('重新预览', 'Preview again'), draft(cancelling ? 'cancel' : 'change'), saving),
              blocked && !expired && meetingButton('access', 'plug', L('检查应用授权', 'Check app access'), () => helpers.openApps(card.platform), saving),
              changeable && meetingButton('change', 'clock', L('调整时间', 'Change time'), draft('change'), saving),
              changeable && !pending && meetingButton('cancel', 'close', L('预览取消会议', 'Preview cancellation'), draft('cancel'), saving),
              (pending || blocked) && card.confirmationId && meetingButton('dismiss', 'close', L('撤回预览', 'Withdraw preview'), () => settle('dismiss'), saving),
              !blocked && meetingButton('ask', 'chat', L('追问依据', 'Ask for evidence'), draft('ask'), saving),
              !blocked && (workId || previous?.workId) && meetingButton('history', 'history', L('查看办理记录', 'View history'), () => showHistory(workId || previous.workId), saving)),
            h(MeetingEvidence, { card }));
        }

        function validMeeting(card) {
          if (!card?.meetingId || !Number.isSafeInteger(card.revision) || !Object.hasOwn(meetingStates, card.state)
            || !['calendar_create', 'calendar_update', 'calendar_cancel'].includes(card.action)
            || !['feishu', 'wecom'].includes(card.platform)) return false;
          if (!card.timeZone) return false;
          try { new Intl.DateTimeFormat(displayLocale(), { timeZone: card.timeZone }); } catch { return false; }
          if (card.review && (!Array.isArray(card.review.latest) || !card.review.latest.every(row =>
            row?.meeting && Array.isArray(row.participants) && Array.isArray(row.commitments))
            || !Array.isArray(card.review.tasks?.tasks) || !Array.isArray(card.review.tasks?.missing))) return false;
          if (card.state === 'blocked') return true;
          const interval = value => Date.parse(value.start) < Date.parse(value.end);
          if (!interval(card) || (card.previous && !interval(card.previous))) return false;
          return card.state !== 'pending' || !!(card.name && card.calendarName && card.confirmationId && card.summary);
        }

        function HomeMeetings({ helpers }) {
          const binding = helpers.state.workspaceBinding, offline = helpers.offline;
          const [items, setItems] = React.useState(null), [selected, select] = React.useState('');
          const [error, setError] = React.useState(null), [saving, setSaving] = React.useState(false);
          const [draft, setDraft] = React.useState(null), [outdated, setOutdated] = React.useState(false);
          const reading = React.useRef(null), changing = React.useRef(false), trigger = React.useRef(null);
          const card = items?.find(item => item.meetingId === selected) || items?.[0];
          const version = card && JSON.stringify([card.meetingId, card.revision, card.state]);
          const startDraft = kind => event => { trigger.current = event.currentTarget; setDraft({ kind, version }); };
          const closeDraft = () => { setDraft(null); trigger.current?.focus(); };
          const fail = failure => { setItems(null); setDraft(null); setError(failure); };
          const load = async manual => {
            if (offline || changing.current || (!manual && reading.current)) return;
            reading.current?.abort();
            const request = reading.current = new AbortController();
            if (manual) { setError(null); setItems(null); setDraft(null); setOutdated(false); }
            try {
              const result = await rpc('project.meetings', { workspaceBinding: binding }, request.signal);
              if (request.signal.aborted) return;
              if (result?.workspaceBinding !== binding || !Array.isArray(result.items) || !result.items.every(validMeeting)) throw new Error();
              setItems(result.items); setError(null);
              select(id => result.items.some(item => item.meetingId === id) ? id : result.items[0]?.meetingId || '');
            } catch (failure) { if (!request.signal.aborted) fail(failure); }
            finally { if (reading.current === request) reading.current = null; }
          };
          React.useEffect(() => {
            if (offline) { setItems(null); setDraft(null); return; }
            void load(true);
            const timer = setInterval(() => void load(false), 5000);
            return () => { clearInterval(timer); reading.current?.abort(); };
          }, [binding, offline]);
          const settle = async action => {
            if (!card?.confirmationId || offline || changing.current) return;
            changing.current = true;
            reading.current?.abort();
            setSaving(true); setDraft(null); setOutdated(false);
            try {
              const result = await rpc('action', { type: 'project.meeting', workspaceBinding: binding, action,
                meetingId: card.meetingId, expectedRevision: card.revision, confirmationId: card.confirmationId });
              if (result?.workspaceBinding !== binding || result.meetingId !== card.meetingId || !validMeeting(result)) throw new Error();
              setOutdated(result.revision !== card.revision);
              setItems(rows => rows?.map(row => row.meetingId === result.meetingId ? result : row) ?? null);
            } catch (failure) { fail(failure); }
            finally { changing.current = false; setSaving(false); }
          };
          const status = offline ? 'offline' : error ? 'error' : !items ? 'loading' : card?.state || 'empty';
          return h('section', { className: 'pa24-card pa24-home-board pa24-meetings', 'data-testid': 'project-meetings', 'data-state': status },
            h('div', { className: 'pa24-row pa24-between' },
              h('h2', null, icon('calendarClock'), L('项目讨论', 'Project discussions')),
              h('div', { className: 'pa24-row' },
                items?.length > 1 && h('select', { value: card.meetingId, 'data-testid': 'meeting-select', disabled: saving,
                  'aria-label': L('最近的安排，最多 20 项', 'Recent meetings, up to 20'), onChange: event => { select(event.target.value); setDraft(null); setOutdated(false); } },
                items.map(row => h('option', { key: row.meetingId, value: row.meetingId },
                  [row.name, row.goal, row.state !== 'blocked' && date(row.start, row.timeZone), row.reason === 'expired' ? L('预览已过期', 'Preview expired') : L(...meetingStates[row.state])].filter(Boolean).join(' · ')))),
                meetingButton('start', 'chat', L('安排讨论', 'Plan discussion'), startDraft('start'), saving || offline || !items),
                meetingButton('refresh', 'refresh', error || offline ? L('重试', 'Retry') : L('刷新安排', 'Refresh meetings'),
                  () => offline ? void helpers.refresh().catch(() => {}) : void load(true), saving, 'pa24-quiet'))),
            offline ? h('p', { role: 'alert' }, L('连接已断开。恢复后请核对这次安排。', 'Offline. Check the meeting after reconnecting.'))
              : error ? h('div', { role: 'alert' }, L('暂时无法核对安排。请重试读取，避免重复办理。', 'Unable to verify the meeting. Reload before trying again.'),
                (error.originalMessage || error.message) && h('details', null, h('summary', null, L('技术详情', 'Technical details')), h('pre', null, error.originalMessage || error.message)))
              : !items ? h('p', { role: 'status' }, L('正在读取安排…', 'Loading meetings…'))
              : card ? h(MeetingCard, { helpers, card, settle, saving, draft: startDraft, key: version })
              : h('p', { className: 'pa24-muted' }, L('还没有安排。试试「安排明天下午的项目讨论，整理上次会议的未完成事项」。',
                'No meetings yet. Try “Schedule a project discussion for tomorrow afternoon and list unfinished items from the last meeting.”')),
            !offline && card && outdated && h('p', { role: 'status' }, L('这份安排已更新。旧操作未提交，请核对当前版本。', 'This meeting changed. The previous action was not applied. Check the latest version.')),
            !offline && draft && (draft.kind === 'start' || draft.version === version)
              && h(MeetingDraft, { card, kind: draft.kind, close: closeDraft, helpers }));
        }

        function HomeOverview(helpers) {
          const { extra, tz } = helpers;
          if (!helpers.workspace) {
            const unavailable = helpers.state.setupState === 'unavailable';
            return h('section', { className: 'pa24-home', 'data-testid': 'home-overview' },
              empty('folder', 'amber', unavailable ? L('助理暂不可用', 'Assistant unavailable') : L('恢复你的工作区', 'Recover your workspace'),
                unavailable ? L('正在准备服务。如果仍未就绪，请刷新或检查服务状态。', 'Preparing the service. Refresh or check its status if this continues.')
                  : L('请选择原来的文件夹，找回之前的设置和记录。', 'Choose your previous folder to recover your settings and records.'),
                h('button', { type: 'button', className: 'pa24-primary', 'data-testid': 'install-recovery', onClick: () => helpers.openCard(unavailable ? 'healthcheck' : 'workspace') },
                  unavailable ? L('查看服务状态', 'Check service status') : L('选择原文件夹', 'Choose original folder'))));
          }
          const { calendar, todos, runs, review, problem } = homeData(extra);
          const loading = key => problem(key) || (extra[key] === undefined ? L('正在读取…', 'Loading…') : '');
          const reviewDetail = review?.counts;
          return h('section', { className: 'pa24-home', 'data-testid': 'home-overview' },
            h('section', { className: 'pa24-home-hero' }, h(StartLandscape),
              h('div', null, h('p', { className: 'pa24-home-date' }, dayText(new Date(), tz || 'Asia/Shanghai'), ' · ', tz || 'Asia/Shanghai'),
                h('h2', null, L('今天，先处理重要的事', 'Focus on what matters today'))),
              h('div', { className: 'pa24-row' },
                helpers.state.setupState === 'ready' && h('button', { type: 'button', 'data-testid': 'quick-open', onClick: helpers.beginGuide }, icon('play'), L('快速开始', 'Quick start')),
                h('button', { type: 'button', 'data-testid': 'home-apps', onClick: () => helpers.openApps() }, icon('plug'), L('应用连接', 'Connected apps')),
                h('button', { type: 'button', 'data-testid': 'home-scenarios', onClick: () => helpers.openScenarios() }, icon('blocks'), L('按目标配置', 'Set up by goal')))),
            h('div', { className: 'pa24-home-priorities' },
              h(HomeWorkPlanning, { helpers, key: helpers.state.workspaceBinding }),
              h('section', { className: 'pa24-card pa24-home-kpis', 'aria-label': L('需要你处理', 'Needs your attention') },
                h('h2', null, icon('check'), L('需要你处理', 'Needs your attention')),
                h(HomeMetric, { name: 'chat', label: L('待我处理交办', 'Work awaiting me'), value: runs?.waiting_work,
                  detail: loading('runs') || (runs?.failed_work ? L(`另有 ${runs.failed_work} 项异常交办`, `${runs.failed_work} failed work item(s)`) : ''),
                  onClick: () => helpers.openRuns({ kind: 'work', range: 'all', includeUnresolved: true, attention: 'waiting' }), tone: 'violet', testId: 'home-metric-work' }),
                h(HomeMetric, { name: 'note', label: L('待审笔记与资料', 'Notes and materials to review'), value: review?.count,
                  detail: loading('review') || [reviewDetail?.returned && L(`退回 ${reviewDetail.returned}`, `${reviewDetail.returned} returned`),
                    reviewDetail?.needs_rereview && L(`需重审 ${reviewDetail.needs_rereview}`, `${reviewDetail.needs_rereview} to review again`),
                    reviewDetail?.verificationUnknown && L(`核验异常 ${reviewDetail.verificationUnknown}`, `${reviewDetail.verificationUnknown} unknown`)].filter(Boolean).join(' · '),
                  onClick: () => helpers.openCard('review'), tone: 'amber', testId: 'home-metric-review' }),
                h(HomeMetric, { name: 'alert', label: L('需核对的运行', 'Unresolved runs'), value: runs?.unresolved,
                  detail: loading('runs') || (runs?.unresolved_events ? L(`另有 ${runs.unresolved_events} 个未执行事件`, `${runs.unresolved_events} unexecuted event(s)`) : ''),
                  onClick: () => helpers.openRuns({ kind: 'runs', range: 'all', includeUnresolved: true, attention: 'unresolved' }), tone: 'amber', testId: 'home-metric-runs' }))),
            helpers.config?.storage === 'sqlite' && helpers.state.workspaceBinding && h(HomeMeetings, { helpers, key: 'meetings:' + helpers.state.workspaceBinding }),
            h('div', { className: 'pa24-home-boards' }, h(HomeCalendarBoard, { data: calendar, error: problem('calendar'), helpers }), h(HomeTodoBoard, { data: todos, error: problem('todos'), helpers })),
            h(HomeAssistantStatus, { helpers, key: helpers.state.workspaceBinding }));
        }

        function CardShell({ card, tier, label, manage, hidden, onToggleHidden, body, foot }) {
          const cardTitle = L(...card.title);
          return h('section', { className: 'pa24-cap pa24-tone-' + card.tone + (hidden ? ' pa24-cap-hidden' : '') + (ATTENTION_TIERS.includes(tier) ? ' pa24-cap-att' : '') },
            manage && h('button', { type: 'button', className: 'pa24-quiet pa24-cap-hide', 'aria-pressed': hidden ? 'true' : 'false', 'aria-label': (hidden ? L('显示 ', 'Show ') : L('隐藏 ', 'Hide ')) + cardTitle, onClick: onToggleHidden }, hidden ? L('显示', 'Show') : L('隐藏', 'Hide')),
            h('div', { className: 'pa24-cap-head' },
              tile(card.icon, card.tone),
              h('div', { className: 'pa24-cap-title' }, h('b', null, cardTitle), h('small', null, L(...card.sub))),
              statusBadge(tier, label || undefined)),
            h('div', { className: 'pa24-cap-body' }, body),
            foot && h('div', { className: 'pa24-cap-foot' }, foot));
        }

        function SettingsHub({ helpers, openSetting }) {
          const { config, tz } = helpers;
          const link = (id, name, label, description, tone) => h('button', { type: 'button', id: 'pa24-setting-' + id,
            'data-testid': 'settings-' + id, className: 'pa24-setting pa24-tone-' + tone,
            onClick: () => openSetting(id) }, tile(name, tone),
            h('span', null, h('b', null, label), h('small', null, description)), icon('chevron', { width: 16, height: 16 }));
          const advanced = (id, name, label) => h('button', { type: 'button', id: 'pa24-setting-' + id, 'data-testid': 'settings-' + id,
            onClick: () => openSetting(id), className: 'pa24-quiet' }, icon(name), label);
          return h('section', { className: 'pa24-settings', 'data-testid': 'settings-hub' },
            h('h2', null, L('常用设置', 'Everyday settings')),
            h('div', { className: 'pa24-settings-grid' },
              link('preferences', 'clock', L(...dailySettings.preferences.title), L('时区与语音', 'Time zone and voice') + (tz ? ' · ' + tz : ''), 'blue'),
              link('apps', 'plug', L('应用连接', 'Connected apps'), L('查看账号和授权范围', 'Check accounts and access'), 'green'),
              link('notifications', 'chat', L(...dailySettings.notifications.title),
                config?.notifyChannel ? L('默认推送', 'Default delivery') + ' · ' + (config.notifyChannel === 'wecom' ? L('企业微信', 'WeCom') : L('飞书', 'Feishu')) : L('默认推送渠道', 'Default delivery channel'), 'amber'),
              link('scenarios', 'blocks', L('助理能力', 'Assistant capabilities'), L('按目标配置日程、笔记或晨报', 'Set up calendars, notes or briefings'), 'violet'),
              link('privacy', 'shield', L(...dailySettings.privacy.title), L('数据保留、工具和记忆', 'Retention, tools and memories'), 'green')),
            h('details', { 'data-testid': 'settings-advanced' },
              h('summary', null, L('高级管理', 'Advanced management')),
              h('div', { className: 'pa24-settings-admin' },
                advanced('models', 'bot', L('模型与 Worker', 'Models and workers')), advanced('skills', 'blocks', L('Skill 管理', 'Skill management')),
                advanced('tools', 'plug', L('MCP 与本地工具', 'MCP and local tools')), advanced('budget', 'pulse', L('用量与预算', 'Usage and budget')),
                advanced('sources', 'calendarRange', L('日历与待办来源', 'Calendar and todo sources')), advanced('activity', 'history', L('运行记录', 'Run history')),
                advanced('storage', 'folder', L('账本与备份', 'Ledger and backup')), advanced('healthcheck', 'shield', L('健康检查', 'Health check')),
                advanced('workspace', 'folder', L('工作区维护', 'Workspace maintenance')), advanced('config', 'code', L('全部参数', 'All settings')))),
            h('h2', null, L('应用与工作区详情', 'App and workspace details')));
        }

        function CardGrid({ cat, helpers, manage, hidden, toggleHidden, openDetail, openSetting }) {
          const cards = CARDS.filter(c => c.cat === cat);
          const tierById = new Map(cards.map(c => [c.id, c.tier(helpers)]));
          // 接入进度只覆盖四个接入卡；工作区与参数配置不计入接入就绪率。
          const progress = cat === 'setup' && !manage ? (() => {
            const tiers = cards.filter(c => ACCESS_CARD_IDS.has(c.id) && !(hidden[cat] || []).includes(c.id)).map(c => tierById.get(c.id));
            const ok = tiers.filter(x => x === 'ok').length;
            const pending = tiers.filter(x => ATTENTION_TIERS.includes(x)).length;
            const unchecked = tiers.length - ok - pending;
            return h('p', { className: 'pa24-meta', style: { margin: '0 2px 12px' } },
              L('接入进度：就绪 ' + ok + ' / ' + tiers.length, 'Access progress: ' + ok + ' ready / ' + tiers.length),
              pending > 0 ? L(' · 需处理 ' + pending, ' · ' + pending + ' need attention') : '',
              unchecked > 0 ? L(' · 未检查或未启用 ' + unchecked, ' · ' + unchecked + ' unchecked or off') : '',
              pending > 0 ? L('——从需处理的卡片开始。', ' — start with the cards needing attention.') : '');
          })() : null;
          return h('div', null, cat === 'setup' && !manage && helpers.workspace && h(SettingsHub, { helpers, openSetting }),
            progress, h('div', { className: 'pa24-cardgrid' }, cards.map(card => {
            const isHidden = (hidden[cat] || []).includes(card.id);
            if (isHidden && !manage) return null;
            const tier = tierById.get(card.id);
            const label = card.label ? card.label(helpers) : null;
            return h(CardShell, {
              key: card.id, card, tier, label: label || '', manage, hidden: isHidden,
              onToggleHidden: () => toggleHidden(cat, card.id),
              body: card.body(helpers),
              foot: [card.quick && h(React.Fragment, { key: 'quick' }, card.quick(helpers)), h('button', { key: 'open', type: 'button', 'aria-label': (card.action ? L(...card.action) : L('查看详情', 'Open')) + '：' + L(...card.title), onClick: () => openDetail(card.id) }, icon('arrow'), card.action ? L(...card.action) : L('查看详情', 'Open'))],
            });
          })));
        }

        const deskStyle = `
          .pa24.pa24-shell{padding:0;--pa-ink:#1a2c2a;--pa-muted:#586d68;--pa-line:#dfe7e4;--pa-surface:#fff;--pa-soft:#f5f8f7;--pa-brand:#126d59;--pa-brand-hover:#095743;--pa-blue:var(--pa-brand);--pa-blue-bg:#e7f5ee;--pa-amber:#97560c;--pa-amber-bg:#fff3d8;--pa-canvas:#f9fbfa;scroll-padding-top:86px}
          body[data-ds-dark-theme] .pa24.pa24-shell{--pa-ink:#e4efed;--pa-muted:#abbcb9;--pa-line:#374644;--pa-surface:#202b29;--pa-soft:#263330;--pa-brand:#76d8b3;--pa-blue:var(--pa-brand);--pa-brand-hover:#8fe3c0;--pa-blue-bg:#203f35;--pa-canvas:#17201e;--pa-danger:#ff9984;--pa-amber:#ffce82;--pa-amber-bg:#463722}
          .pa24-shell>.pa24-wrap{max-width:none}
          .pa24-shell #pa24-content{outline-offset:-3px}
          .pa24-shell #pa24-content:not(:has(>.pa24-desk)){max-width:1250px;padding:clamp(16px,3cqw,36px);margin:auto}
          .pa24-shell .pa24-top,.pa24-app-nav,.pa24-wordmark{display:flex;gap:9px;align-items:center}
          .pa24-shell .pa24-top{min-height:60px;flex-wrap:wrap;background:var(--pa-surface);border-bottom:1px solid var(--pa-line);padding:9px clamp(14px,2.4cqw,40px);position:sticky;top:0;z-index:8}
          .pa24 .pa24-wordmark{font-size:16px;letter-spacing:-.03em;font-weight:650;margin-right:10px}
          .pa24-app-nav{gap:3px;flex-wrap:wrap}
          .pa24 .pa24-top button{min-height:36px;padding:7px 9px;background:transparent;border-color:transparent;color:var(--pa-muted);font-size:13px;font-weight:500}
          .pa24 .pa24-app-nav button{font-size:14px;font-weight:550;padding:8px 11px}
          .pa24 .pa24-app-nav button[aria-pressed=true],.pa24 .pa24-app-library button[aria-pressed=true]{background:var(--pa-blue-bg);color:var(--pa-brand)}
          .pa24-app-nav b{background:var(--pa-brand);color:var(--pa-surface);font-size:12px;padding:0 6px;border-radius:12px}
          .pa24-shell .pa24-desk-actions{margin:12px clamp(16px,3cqw,40px)}
          .pa24-shell .pa24-desk-rail{position:sticky;top:64px;max-height:calc(100vh - 64px);overflow:auto;padding:24px clamp(15px,2cqw,26px);border-left:1px solid var(--pa-line);background:var(--pa-surface);min-height:calc(100vh - 66px)}
          .pa24-shell [data-testid=task-plans] .pa24-plan-row{padding-block:9px}
          @container(min-width:881px){.pa24-shell [data-testid=task-plans] .pa24-plan-cell-label{display:none}}
          .pa24-shell .pa24-desk-body{width:calc(100% - clamp(32px,6cqw,88px));max-width:815px;margin:0 auto;align-self:start;padding:clamp(20px,3.5vh,40px) 0;gap:16px}
          .pa24-shell .pa24-desk{grid-template-columns:minmax(0,1fr) clamp(244px,25%,332px);max-width:1510px;margin:auto;gap:0}
          .pa24-shell .pa24-desk-body h2{font-size:clamp(21px,2.4cqw,28px);letter-spacing:-.025em}
          @container(max-width:940px){.pa24-shell .pa24-top{gap:4px}.pa24 .pa24-top button{padding:6px;font-size:13px}.pa24 .pa24-top button svg{display:none}}
          @container(max-width:730px){.pa24-shell .pa24-desk{grid-template-columns:1fr}.pa24-shell .pa24-desk-rail{position:static;max-height:none;min-height:0;border:0}}
          .pa24.pa24-starting{background:radial-gradient(ellipse at 78% 38%,var(--pa-blue-bg),transparent 62%),var(--pa-canvas)}
          .pa24-starting #pa24-content:has(.pa24-first){min-height:calc(100vh - 110px);display:grid;align-items:center;max-width:1110px;margin:auto;padding:24px 4%}
          .pa24-first{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);align-items:center;gap:40px 4%;padding:24px 0}
          .pa24-first:has([data-testid=install-check]){display:block;max-width:790px;margin:auto}
          .pa24-first:has([data-testid=install-check]) :is(.pa24-sample,.pa24-desk-sub,h2,.pa24-muted){display:none}
          .pa24-first h2{font-size:clamp(27px,3.2cqw,38px);letter-spacing:-.04em;margin:18px 0 15px;line-height:1.32}
          .pa24-first p.pa24-muted{font-size:15px;line-height:1.9;max-width:455px}
          .pa24-first>.pa24-meta{grid-column:1/-1}
          .pa24-first-env{display:grid;gap:6px;margin-top:22px;font-size:13px;overflow-wrap:anywhere}
          .pa24-first-env svg,.pa24-sample .pa24-row svg{color:var(--pa-brand)}
          .pa24-first-env button.pa24-primary{margin-top:16px;padding:12px 21px;font-size:15px}
          .pa24-first-env button.pa24-primary svg{color:inherit}
          .pa24-sample{position:relative;display:grid;place-items:center;isolation:isolate;padding:20px 0 42px}
          .pa24-sample:before{content:'';position:absolute;z-index:-1;width:94%;aspect-ratio:1;max-width:430px;border-radius:50%;background:linear-gradient(153deg,#b9e3ca88,#e8efb844 65%,transparent 86%)}
          .pa24-sample-board,.pa24-sample-float{box-shadow:0 30px 70px -25px #16534240,0 3px 12px #1653420b;border:1px solid var(--pa-line);border-radius:21px;background:var(--pa-surface)}
          .pa24-sample-board{width:86%;max-width:380px;overflow:hidden;transform:rotate(2deg);padding:0 0 20px}
          .pa24-sample-board>svg{width:100%;height:121px;display:block}
          .pa24-sample-board>.pa24-row{margin:0 20px;border-top:1px solid var(--pa-line);padding:12px 0}
          .pa24-sample-board small{margin-left:auto}
          .pa24-sample-board h2{font-size:17px;margin:0}
          .pa24-sample-float{position:absolute;bottom:0;left:0;padding:12px 16px;border-radius:14px}
          .pa24-app-library,.pa24-studio,.pa24-app-fields,.pa24-app-entry{display:grid;gap:14px;min-width:0;overflow-wrap:anywhere}
          .pa24-app-library{margin-top:12px}
          .pa24-app-columns{display:grid;grid-template-columns:minmax(250px,1fr) minmax(0,2.5fr);gap:16px;align-items:start}
          .pa24-app-fields{border:1px solid var(--pa-line);border-radius:12px;padding:16px}
          .pa24-app-fields legend{font-weight:600}
          .pa24-app-fields input[type=checkbox]{width:16px;height:16px;min-height:16px;min-width:16px;display:inline-block;vertical-align:middle}
          .pa24-app-library label{display:grid;gap:5px;color:var(--pa-muted)}
          .pa24-app-library label:has(input[type=checkbox]){display:flex;align-items:center}
          .pa24-app-library textarea,.pa24-app-library input:not([type=checkbox]),.pa24-app-library select{width:100%;min-width:0}
          .pa24-app-library select{max-width:30ch}
          .pa24-app-library textarea{resize:vertical;min-height:72px;padding:10px 12px;font:inherit;line-height:1.6;border:1px solid var(--pa-line);border-radius:9px;color:var(--pa-ink);background:var(--pa-surface)}
          .pa24-morning-copy{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:14px;padding:16px;border-radius:12px;background:var(--pa-soft);color:var(--pa-ink)}
          .pa24-morning-copy p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}
          .pa24-morning-copy small{padding-top:10px;border-top:1px solid var(--pa-line)}
          .pa24-app-entry{border-bottom:1px solid var(--pa-line);gap:6px;padding:12px 0}
          .pa24-app-entry button{justify-content:flex-start;text-align:left;white-space:normal}
          .pa24-app-entry small{color:var(--pa-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
          .pa24-app-grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,294px),1fr))}
          .pa24 .pa24-app-entry{display:flex;flex-direction:column;gap:12px;min-width:0;border:1px solid var(--pa-line);border-radius:15px;background:var(--pa-surface);padding:16px}
          .pa24 .pa24-app-entry>.pa24-row:last-child{margin-top:auto;gap:6px}
          .pa24 .pa24-app-entry button{padding:6px 9px;font-size:13px;min-height:32px}
          .pa24 .pa24-app-entry button:first-child{font-size:15px;font-weight:600;border-color:transparent}
          .pa24 .pa24-app-entry .pa24-row button:first-child{font-size:13px;color:var(--pa-brand);background:var(--pa-blue-bg)}
          .pa24-app-columns>.pa24-catalog{max-height:75vh;overflow:auto;padding:4px;position:sticky;top:78px}
          .pa24-catalog{min-width:0;display:grid;gap:14px}
          .pa24-app-library .pa24-studio{padding:20px;background:var(--pa-surface);border:1px solid var(--pa-line);border-radius:16px}
          .pa24-app-library .pa24-studio h3{font-size:18px}
          .pa24-app-library .pa24-desk-box:has([data-testid=studio-request]){background:linear-gradient(120deg,var(--pa-blue-bg),var(--pa-surface))}
          @container(max-width:780px){.pa24-app-columns{grid-template-columns:1fr}.pa24-app-columns>.pa24-catalog{position:static;max-height:340px}}

          .pa24-desk{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(320px,1fr);align-items:start;gap:18px}
          .pa24-desk-column{min-width:0;display:grid;gap:14px}
          .pa24-desk-box{min-width:0;padding:18px;border:1px solid var(--pa-line);border-radius:15px;background:var(--pa-surface);display:grid;gap:12px;overflow-wrap:anywhere}
          .pa24-desk-box+.pa24-desk-box,.pa24-desk-box+.pa24-card{margin-top:14px}
          .pa24-desk-column>.pa24-desk-box{margin:0}
          .pa24-desk-main{padding:24px;gap:16px;background:linear-gradient(166deg,var(--pa-blue-bg),var(--pa-surface) 45%)}
          .pa24-desk-main h2{font-size:22px;letter-spacing:-.02em;margin-top:5px}
          .pa24-steps{gap:7px}
          .pa24-steps progress{accent-color:var(--pa-brand);width:100%;height:6px}
          .pa24 .pa24-steps details{padding:10px 0;margin:0;border:0;border-bottom:1px solid var(--pa-line);font-size:13px;overflow-wrap:anywhere}
          .pa24 .pa24-steps summary{cursor:pointer;color:var(--pa-muted)}
          .pa24 .pa24-steps summary[aria-current=step]{color:var(--pa-brand);font-weight:650}
          .pa24-desk-compose,.pa24-starter{border:1px solid var(--pa-line);border-radius:15px;padding:clamp(13px,2cqw,21px);box-shadow:0 4px 14px #193c3208;background:var(--pa-surface);min-width:0}
          .pa24-desk-intro h2{margin:7px 0}
          .pa24-desk-compose .pa24-desk-examples{gap:6px;margin-bottom:12px}
          .pa24 .pa24-desk-examples button[aria-pressed=true]{background:var(--pa-blue-bg);color:var(--pa-brand);border-color:var(--pa-brand)}
          .pa24 .pa24-desk-compose .pa24-row:last-child{margin-top:10px}
          .pa24 .pa24-subnav button,.pa24 .pa24-desk-rail [data-testid=desktop-status] button{color:var(--pa-muted);border:0;padding:6px;background:transparent;font-weight:500;justify-content:start;min-height:32px}
          .pa24 .pa24-desk-rail [data-testid=desktop-status]{gap:7px;overflow-wrap:anywhere}
          .pa24 .pa24-desk-rail [data-testid=desktop-status] h3:nth-of-type(2){border-top:1px solid var(--pa-line);margin-top:12px;padding-top:15px}
          .pa24 .pa24-starter button{padding:6px 9px;min-height:34px}
          .pa24 .pa24-desk-rail .pa24-desk-box{padding:14px 0;border:0;border-top:1px solid var(--pa-line);border-radius:0}
          .pa24-desk-compose:focus-within{border-color:var(--pa-blue);box-shadow:0 0 0 3px var(--pa-blue-bg)}
          .pa24 .pa24-desk-compose textarea{display:block;width:100%;border:0;outline:none;box-shadow:none;resize:vertical;min-height:72px;max-height:220px;font:inherit;font-size:15px;line-height:1.7;background:transparent;color:var(--pa-ink);padding:0}
          .pa24 .pa24-desk-examples button,.pa24 .pa24-desk-box button:not(.pa24-primary),.pa24 .pa24-desk-actions button{font-size:12px;padding:5px 9px;min-height:30px;border-radius:8px}
          .pa24 .pa24-desk-compose textarea:focus-visible{outline:0}
          .pa24 details.pa24-desk-review{margin:0;padding:0;border:0;position:relative;font-size:12px;color:var(--pa-muted)}
          .pa24-desk-review summary{cursor:pointer;display:flex;align-items:center;gap:5px;min-height:36px}
          .pa24-desk-review>.pa24-note{position:absolute;z-index:9;right:0;top:100%;background:var(--pa-surface);border:1px solid var(--pa-line);color:var(--pa-ink);padding:18px;width:min(400px,65vw);max-height:60vh;overflow:auto;border-radius:14px;box-shadow:0 10px 38px #0002}
          .pa24-desk-log{display:flex;flex-direction:column;gap:12px;overflow:auto;max-height:clamp(112px,28vh,255px)}
          .pa24-desk-main:has([data-testid=desktop-choice]) .pa24-desk-log{max-height:clamp(88px,15vh,164px)}
          .pa24-desk-log article{background:var(--pa-soft);border-radius:12px;padding:10px 14px;max-width:94%;align-self:flex-start;white-space:pre-wrap;overflow-wrap:anywhere}
          .pa24-desk-log article[data-role=user]{align-self:flex-end;background:var(--pa-blue-bg)}
          .pa24 .pa24-desk-agenda{display:flex;gap:5px;flex-direction:column;align-items:stretch}
          .pa24 .pa24-desk-agenda button{justify-content:flex-start;text-align:left}
          .pa24-desk-item{display:grid;gap:6px;border-top:1px solid var(--pa-line);padding-top:10px}
          .pa24-desk-item input,.pa24-desk-item textarea{min-width:0;max-width:100%;background:var(--pa-surface);color:var(--pa-ink);border:1px solid var(--pa-line);border-radius:7px;font:inherit;padding:6px}
          .pa24-desk-item textarea{width:100%;min-height:75px}
          .pa24-desk-item summary{cursor:pointer;font-size:13px;color:var(--pa-blue)}
          .pa24-desk-actions{margin:0 0 14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
          .pa24-desk-actions>strong{margin-right:auto;font-size:13px}
          .pa24-desk-tip{padding:12px 14px;color:var(--pa-amber);background:var(--pa-amber-bg);border-radius:10px;overflow-wrap:anywhere}
          .pa24 .pa24-desk-tip .pa24-desk-option{display:block;text-align:left;white-space:normal;line-height:1.6}
          .pa24-desk-tip pre,.pa24-desk-response pre{white-space:pre-wrap;overflow-wrap:anywhere}
          .pa24-desk-sub{color:var(--pa-blue);font-size:12px;font-weight:650}
          @container (max-width:840px){.pa24-desk{grid-template-columns:1fr}}
          .pa24-wrap{container-type:inline-size}
        `;

        // Memory only. Remounting the DSH panel must not drop unsent text or
        // offer it in a different workspace.
        const desktopBinding = state => state?.workspace && state.setupState === 'ready' &&
          state.workspace.config?.storage !== 'postgres' ? state.workspaceBinding : null;
        const deskInputs = new Map();
        function deskError(err) {
          const { desktopMessage, desktopDiagnostic } = err.evidence || {};
          return { original: err.originalMessage || err.message,
            message: typeof desktopMessage?.zh === 'string' && typeof desktopMessage.en === 'string' ? desktopMessage : null,
            diagnostic: typeof desktopDiagnostic === 'string' ? desktopDiagnostic : null };
        }
        const deskDetails = text => text && h('details', null, h('summary', null, L('技术详情', 'Technical details')), h('pre', null, text));
        function useDesktop(binding, offline, tick) {
          const [loaded, setLoaded] = React.useState(null);
          const [sending, setSending] = React.useState(false);
          const [failure, setFailure] = React.useState(null);
          const [result, setResult] = React.useState(null);
          const [, rerender] = React.useState(0);
          const request = React.useRef(0), lock = React.useRef(false);
          const input = React.useRef(null);
          const observe = async () => {
            if (!binding || offline || lock.current) return;
            const seq = ++request.current;
            try {
              const data = await rpc('desktop', { workspaceBinding: binding });
              if (seq === request.current) {
                setLoaded({ binding, data });
                setFailure(old => old?.read ? null : old);
              }
            } catch (err) {
              if (seq === request.current) setFailure({ binding, read: true, ...deskError(err) });
            }
          };
          // A timer refresh may supersede reads but must not swallow a
          // confirmation receipt that is still in flight.
          React.useEffect(() => {
            if (!binding || offline) return undefined;
            const timer = setInterval(observe, 5000);
            return () => { ++request.current; clearInterval(timer); };
          }, [binding, offline]);
          React.useEffect(() => { void observe(); }, [binding, offline, tick]);
          const desktop = binding && loaded?.binding === binding ? loaded.data : null;
          const text = deskInputs.get(binding) || '';
          const setText = value => {
            if (!binding) return;
            if (value) deskInputs.set(binding, value); else deskInputs.delete(binding);
            rerender(n => n + 1);
          };
          const compose = example => {
            if (example && !text.includes(example)) setText(text ? text + '\n' + example : example);
            setTimeout(() => input.current?.focus(), 0);
          };
          const change = async (op, params = {}) => {
            if (!desktop || offline || lock.current) return;
            lock.current = true;
            const seq = ++request.current;
            setSending(true); setFailure(null); setResult(null);
            try {
              const next = await rpc('desktop.change', { workspaceBinding: binding, op, locale: L('zh', 'en'),
                requestId: crypto.randomUUID(), expectedRevision: desktop.revision, ...params });
              if (seq === request.current) {
                if (op === 'goal_preview') {
                  if (next.steps.length) setLoaded({binding, data:{...desktop,goalPreview:next}});
                  return next;
                }
                setLoaded({ binding, data: { destinations:desktop.destinations, goalProofs:desktop.goalProofs,
                  wecomRead:desktop.wecomRead, ...next.state } });
                if (next.preview || next.receipt) {
                  setResult({ binding, id: params.id, ...next });
                  setTimeout(() => document.querySelector('.pa24-desk-response')?.focus(), 0);
                }
                return true;
              }
            } catch (err) {
              if (seq === request.current) setFailure({ binding, ...deskError(err) });
            } finally {
              lock.current = false; setSending(false);
              if (seq === request.current) void observe();
            }
          };
          const problem = failure?.binding === binding ? failure : null;
          const message = problem?.message ? L(problem.message.zh, problem.message.en) : technicalText(problem?.original);
          return { desktop, dismiss: () => setResult(null), input, text, setText, compose, change, observe, sending,
            failure: message, diagnostic: problem?.diagnostic || (!problem?.message && knownText(problem?.original) == null && problem?.original),
            result: result?.binding === binding ? result : null,
            adjust: (item, patch, expectedRevision = desktop.revision) => change('edit', { id: item.id, patch, expectedRevision }) };
        }
        const deskButton = (name, onClick, props = {}) => h('button', { type: 'button', onClick, ...props }, name);
        const deskKind = kind => ({ event: L('日程', 'Event'), todo: L('待办', 'Todo'), note: L('笔记', 'Note'),
          brief: L('工作晨报', 'Morning brief'), access: L('接入', 'Connection') })[kind];
        const deskWhen = item => [item.repeat ? (item.repeat === 'weekdays' ? L('工作日', 'Weekdays') : L('每天', 'Daily'))
            : item.briefSchedule?.repeat === 'weekly' && L('每周', 'Weekly') + ' ' + item.briefSchedule.weekdays.join('/'),
          item.date && dayText(item.date + 'T00:00:00Z', 'UTC'), item.time && (item.time + (item.end ? '–' + item.end : '')), item.done && L('已完成', 'Done'),
          item.paused && L('已暂缓', 'Deferred')].filter(Boolean).join(' · ');
        const deskApp = target => target === 'feishu' ? L('飞书', 'Feishu') : L('企业微信', 'WeCom');
        const deskTitle = item => item.kind === 'brief' ? deskKind('brief') : item.kind === 'access' ? deskApp(item.target)
          : item.kind === 'goal' ? goalName(item) : item.title;
        const deskLabel = item => [deskTitle(item), deskWhen(item)].filter(Boolean).join(' · ');
        const deskStatus = item => item.workId || item.planId ? L('已受理，核对回执', 'Accepted, check receipt') :
          item.kind === 'access' ? L('接入意向，查看应用证据', 'Connection request, check evidence') :
          item.kind === 'note' ? L('已保存到本机', 'Saved locally') :
          item.kind === 'brief' ? L('草稿 · 尚未启用', 'Draft · Not enabled') :
          item.target ? L('草稿 · 待确认同步', 'Draft · Pending confirmation') : L('本地草稿 · 未同步', 'Local draft · Not synced');
        const deskDestinations = (desktop, item) => (desktop.destinations || []).filter(row => item.target === row.platform &&
          row.domain === (item.kind === 'event' ? 'calendar' : 'todo'));
        function deskDestination(desktop, item) {
          const targets = deskDestinations(desktop, item);
          return item.destinationId ? targets.find(row => row.id === item.destinationId) : targets.length === 1 ? targets[0] : null;
        }
        function deskTarget(desktop, item) {
          if (item.kind === 'brief' && !item.target && item.briefSchedule)
            return item.briefSchedule.channel === 'weixin' ? L('微信本人','You on WeChat') : L('只保存在工作区','Workspace only');
          if (!item.target || item.kind === 'access') return '';
          const app = deskApp(item.target);
          if (item.kind === 'brief') return app + L('本人', ' · Your account');
          if (item.workId) return [app, item.destinationId].filter(Boolean).join(' · ');
          const destination = deskDestination(desktop, item);
          const sameName = destination && deskDestinations(desktop, item).some(row => row.id !== destination.id && row.name === destination.name);
          const label = destination ? destination.name + (sameName ? ' · ' + destination.id : '') :
            item.destinationId ? item.destinationId + L('（需重新核对）', ' (check again)') :
            item.kind === 'event' ? L('待核对目标日历', 'Check target calendar') : L('待核对目标清单', 'Check target task list');
          return app + ' · ' + label;
        }
        function deskDifference(desktop, start, end, prefix = '') {
          const item = start || end;
          const note = item.sourceId && desktop.items.find(row => row.id === item.sourceId && row.kind === 'note');
          const source = note ? L('来自笔记「' + note.title + '」', 'From note “' + note.title + '”')
            : item.sourceId?.startsWith('d-') ? L('原笔记待核对', 'Check original note')
            : L('本地交办', 'Local request');
          const common = [item.kind !== 'brief' && deskKind(item.kind), deskTitle(item), source];
          const before = [], after = [];
          const timing = row => row.kind === 'access' && !row.paused ? L('继续接入', 'Continue setup') :
            row.kind === 'todo' && !row.done && !deskWhen(row) ? L('待完成', 'Open') : deskWhen(row);
          for (const get of [timing, row => deskTarget(desktop, row), deskStatus]) {
            const a = start && get(start), b = end && get(end);
            if (a && a === b) common.push(a);
            else { if (a) before.push(a); if (b) after.push(b); }
          }
          const title = [...new Set([item.sourceId, start?.destinationId, end?.destinationId].filter(Boolean))].join(' · ');
          return h('span', { title }, prefix, common.filter(Boolean).join(' · '), ' · ',
            before.join(' · ') || (start ? L('未指定', 'Not set') : L('恢复草稿', 'Restore draft')), ' → ',
            after.join(' · ') || (end ? L('未指定', 'Not set') : L('移除草稿', 'Remove draft')));
        }

        function DesktopChoice({ helpers }) {
          const { desktop, change, offline, sending } = helpers;
          const choice = desktop?.choice;
          if (!choice) return null;
          return h('section', { className: 'pa24-desk-tip', 'data-testid': 'desktop-choice' },
            h('h3', null, L('你指的是哪一项？', 'Which one did you mean?')),
            h('p', null, L('选定前不会修改。可以说序号、名称或原时间。', 'Nothing has changed. Reply with a number, name or original time.')),
            choice.options.map(({ before, after }, index) => h('div', { key: before.id, style: { marginTop: 6 } },
              deskButton(deskDifference(desktop, before, after, (index + 1) + '. '),
                () => change('choose', { choiceId: choice.id, id: before.id }), { disabled: offline || sending, className: 'pa24-desk-option', 'data-testid': 'desk-option-' + (index + 1) }))),
            deskButton(L('先不改', 'Cancel'), () => change('cancel', { choiceId: choice.id }), { disabled: offline || sending, className: 'pa24-quiet' }));
        }
        function DesktopActions({ helpers }) {
          const { desktop, change, offline, sending, failure, result } = helpers;
          const [decision, setDecision] = React.useState(null);
          const current = decision && desktop?.[decision.direction]?.id === decision.id ? decision.direction : null;
          const disabled = offline || sending;
          const undo = L('撤销', 'Undo'), redo = L('重做', 'Redo');
          const act = (direction, confirmed = false) => {
            const step = desktop[direction];
            if (direction === 'undo' && desktop.choice) return change('cancel', { choiceId: desktop.choice.id });
            if (!confirmed && step.needConfirm) {
              setDecision({ direction, id: step.id }); return;
            }
            setDecision(null);
            return change(direction, { stepId: step.id, confirm: confirmed });
          };
          const direction = current || desktop?.reversal;
          const step = desktop?.[direction];
          const from = direction === 'undo' ? step?.after : step?.before;
          const to = direction === 'undo' ? step?.before : step?.after;
          const preview = result?.preview, receipt = result?.receipt;
          // A preview probes the source. Switching languages must only
          // select text from the response that supplied the confirmation.
          const locale = L('zh', 'en');
          const copy = preview?.copy?.[locale] ?? preview;
          const last = desktop?.history?.[0];
          const editedGoal = last?.action === 'commit' && last.itemIds?.length === 1
            && desktop.undo?.before?.some(row => row.kind === 'goal' && row.id === last.itemIds[0])
            && desktop.items?.find(row => row.id === last.itemIds[0]);
          const lastLabel = editedGoal ? [editedGoal.paused ? L('已暂缓','Deferred') : L('继续','Resumed'), goalName(editedGoal)].join(' · ')
            : last && L(last.label, last.action === 'bind' ? 'Accepted for processing'
            : (last.origin === 'chat' ? 'Conversation' : 'Manual change') + ' · ' + last.itemIds.length + ' item(s)');
          return h(React.Fragment, null,
            failure && h('div', { className: 'pa24-desk-tip', role: 'alert' }, failure, ' ', L('刷新后核对最新状态。', 'Refresh to check the result.'),
              deskDetails(helpers.diagnostic)),
            desktop && (desktop.undo || desktop.redo || desktop.choice || last) && h('div', { className: 'pa24-desk-actions' },
              h('strong', { role: 'status' }, desktop.choice ? L('有一项调整等你选择', 'Choose a target') :
                last && (last.action === 'undo' ? L('已撤销 · ', 'Undone · ') : last.action === 'redo' ? L('已重做 · ', 'Redone · ') : '') + lastLabel),
              deskButton(undo, () => act('undo'), { 'data-testid': 'desktop-undo', title: desktop.undoUnavailable && technicalText(desktop.undoUnavailable), disabled: disabled || !(desktop.undo || desktop.choice) }),
              deskButton(redo, () => act('redo'), { 'data-testid': 'desktop-redo', disabled: disabled || !desktop.redo || !!desktop.choice })),
            step && h('section', { className: 'pa24-desk-tip', 'data-testid': 'desktop-reversal' },
              h('h3', null, direction === 'undo' ? L('确认撤销这些本地修改？', 'Undo these local changes?') : L('确认重做这些本地修改？', 'Redo these local changes?')),
              [...new Set([...from, ...to].map(x => x.id))].map(id => {
                const start = from.find(x => x.id === id), end = to.find(x => x.id === id);
                return h('p', { key: id }, deskDifference(desktop, start, end));
              }),
              step.locked?.map(id => {
                const item = desktop.items.find(x => x.id === id);
                return h('p', { key: id }, item && [deskLabel(item), deskTarget(desktop, item)].filter(Boolean).join(' · '),
                  L(' · 已受理，保留原回执', ' · Accepted, receipt retained'));
              }),
              h('p', null, L('不会修改平台数据、授权或已投递的消息。', 'Platform data, permissions and delivered messages remain unchanged.')),
              deskButton(L('确认', 'Confirm'), () => act(direction, true), { disabled }),
              deskButton(L('取消', 'Cancel'), () => { setDecision(null); if (desktop.reversal) void change('cancel'); }, { disabled })),
            preview && h('section', { className: 'pa24-desk-box pa24-desk-response', tabIndex: -1 }, h('h3', null, copy.title),
              copy.details.map((x, i) => h('p', { key: i }, x)),
              deskDetails(preview.diagnostic),
              h('div', { className: 'pa24-row' }, preview.blocked
                ? deskButton(L('核对环境与接入', 'Check connections'), () => {
                  helpers.dismiss(); helpers.openApps(desktop.items.find(item => item.id === result.id)?.target);
                })
                : deskButton(L('确认办理', 'Confirm'), () => change('confirm', {
                id: result.id, confirm: true, expectedRevision: result.state.revision, fingerprint: preview.fingerprint, requestId: preview.requestId
              }), { className: 'pa24-primary', disabled: disabled || result.state.revision !== desktop?.revision }),
              deskButton(L('暂不办理', 'Cancel'), helpers.dismiss))),
            receipt && h('section', { className: 'pa24-desk-box pa24-desk-response', tabIndex: -1, role: 'status' },
              h('p', null, receipt.messages?.[locale] ?? receipt.message), h('p', { className: 'pa24-meta' }, [receipt.delivery && ({
                delivered: L('已投递', 'Delivered'), pending: L('待投递', 'Delivery pending'), none: L('未投递', 'Not delivered'),
                failed: L('投递失败', 'Delivery failed'), unknown: L('投递待核对', 'Check delivery'),
              })[receipt.delivery], receipt.operationId, receipt.objectId].filter(Boolean).join(' · ')),
              receipt.url && /^https:\/\//.test(receipt.url) && h('a', { href: receipt.url, target: '_blank', rel: 'noreferrer' }, L('打开原对象', 'Open original')),
              deskButton(L('关闭', 'Close'), helpers.dismiss)));
        }
        function DesktopDraft({ helpers, item, compact }) {
          const { change, adjust, desktop, sending, offline } = helpers;
          const disabled = sending || offline;
          const [edit, setEdit] = React.useState(null);
          const [openError, setOpenError] = React.useState('');
          const locked = !!(item.workId || item.planId);
          const fields = item.kind === 'note' ? ['title', 'body'] : item.kind === 'brief' ? ['time'] :
            ['title', 'date', 'time', ...(item.kind === 'event' ? ['end'] : [])];
          const names = { title: L('标题', 'Title'), date: L('日期', 'Date'), time: L('时间', 'Time'), end: L('结束', 'End'), body: L('正文', 'Text') };
          const status = deskStatus(item);
          const source = item.sourceId && desktop.items.find(i => i.id === item.sourceId);
          const reviewBrief = desktop.morningEditorIds?.includes(item.id);
          const destinations = deskDestinations(desktop, item);
          const needsTarget = !locked && !item.done && item.target && ['todo', 'event'].includes(item.kind)
            && (destinations.length > 1 || item.destinationId && !destinations.some(d => d.id === item.destinationId));
          const select = () => {
            if (item.kind === 'access') helpers.openApps(item.target);
            else if (item.planId) helpers.openPlan(item.planId);
            else if (item.workId) helpers.openRuns({}, null, item.workId);
            else helpers.openManual(({ note: 'notes', brief: 'brief', event: 'reminders', todo: 'work' })[item.kind],
              { desktopId: item.id }, item.kind);
            setTimeout(() => document.getElementById('desk-' + item.id)?.scrollIntoView({ block: 'center' }), 0);
          };
          return h('article', { className: 'pa24-desk-item', 'data-testid': 'desktop-item-' + item.kind, id: 'desk-' + item.id },
            h('div', { className: 'pa24-row pa24-between' },
              h('span', { className: 'pa24-desk-sub' }, deskKind(item.kind), item.target && ' · ' + (item.target === 'feishu' ? L('飞书', 'Feishu') : L('企微', 'WeCom'))),
              h('span', { className: 'pa24-meta' }, status)),
            h('strong', null, deskLabel(item)),
            item.defaultMinutes && h('p', { className: 'pa24-meta' }, L('已用你的默认会议时长 ', 'Using your default duration of '),
              item.defaultMinutes, L(' 分钟', ' minutes')),
            desktop.gaps?.filter(row => row.id === item.id).map(row => h('p', { key: row.reason, className: 'pa24-desk-tip' }, technicalText(row.reason))),
            !compact && item.body && h('p', { className: 'pa24-note' }, item.body),
            !compact && item.quote && h('details', null, h('summary', null, L('查看原文', 'View original')), h('p', { className: 'pa24-note' }, item.quote)),
            source && h('p', { className: 'pa24-meta' }, L('来源 · ', 'Source · '), source.title),
            needsTarget && h('label', null, L('这次写到哪里？', 'Choose a destination for this item'),
              h('select', { value: item.destinationId || '', disabled, onChange: e =>
                change('destination', { id: item.id, destinationId: e.target.value }) },
                h('option', { value: '', disabled: true }, L('选择后仍需核对预览', 'Select, then review the preview')),
                destinations.map(row => h('option', { key: row.id, value: row.id }, row.name + ' · ' + row.id)))),
            !locked && reviewBrief ? h('div', { className:'pa24-row' },
              deskButton(L('核对晨报草稿','Review morning draft'), () => helpers.openMorningDraft(item.id).catch(e => setOpenError(technicalText(e.message))), { disabled }),
              openError && h('p',{ role:'alert' },openError))
            : edit ? h('form', { onSubmit: async e => {
              e.preventDefault();
              if (await adjust(item, edit.patch, edit.revision)) setEdit(null);
            } }, h('div', { className: 'pa24-row' }, fields.map(field => h('label', { key: field }, names[field], ' ',
              h(field === 'body' ? 'textarea' : 'input', { type: field === 'date' ? 'date' : ['time', 'end'].includes(field) ? 'time' : 'text',
                value: edit.patch[field] ?? edit.original[field] ?? '', onChange: e => setEdit({ ...edit, patch: { ...edit.patch, [field]: e.target.value } }) })))),
              h('button', { type: 'submit', disabled: disabled || !Object.keys(edit.patch).length }, L('保存修改', 'Save changes')),
              deskButton(L('取消', 'Cancel'), () => setEdit(null)))
            : h('div', { className: 'pa24-row' },
              (compact || locked || item.kind === 'access') && deskButton(L('查看详情', 'Details'), select),
              !locked && item.kind !== 'access' && deskButton(L('微调', 'Edit'), () => setEdit({ original: item, revision: desktop.revision, patch: {} }), { disabled }),
              !locked && item.kind === 'todo' && deskButton(item.done ? L('恢复待办', 'Reopen') : L('标为完成', 'Done'), () => adjust(item, { done: !item.done }), { disabled }),
              item.kind === 'note' && deskButton(L('提取为待办草稿', 'Draft a todo'), () => change('extract', { id: item.id }), { disabled }),
              !locked && (item.kind === 'brief' || item.target && ['todo', 'event'].includes(item.kind)) && !item.done &&
                deskButton(item.kind === 'brief' ? L('预览晨报', 'Preview brief') : L('预览同步', 'Preview sync'), () => change('preview', { id: item.id }),
                  { disabled: disabled || !!needsTarget && !destinations.some(d => d.id === item.destinationId) }),
              locked && deskButton(L('核对回执', 'Check receipt'), () => change('inspect', { id: item.id }), { disabled })));
        }
        function DesktopDrafts({ helpers, kinds, compact }) {
          const { desktop } = helpers;
          const items = desktop?.items.filter(item => kinds.includes(item.kind)) || [];
          const notes = kinds.length === 1 && kinds[0] === 'note';
          if (!desktop) return h('p', { role: helpers.failure || helpers.offline ? 'alert' : 'status', className: 'pa24-meta' },
            helpers.failure || (helpers.offline ? L('连接中断，恢复后请刷新。', 'Offline. Refresh when reconnected.') :
              L('正在读取本地交办记录…', 'Loading local items…')));
          if (!items.length && !notes) return null;
          return h('section', { className: 'pa24-desk-box' },
            h('h2', null, notes ? L('本地笔记', 'Local notes') : L('交办记录', 'Delegated items')),
            !items.length && h('p', null, L('还没有本地笔记。回到交办，说“记一条笔记”。', 'No notes yet. Ask me to take a note.')),
            items.map(item => h(DesktopDraft, { key: item.id, item, helpers, compact })));
        }
        function DesktopPurposes({ helpers, detail }) {
          const { desktop, openApps } = helpers;
          if (!desktop?.items.length) return null;
          return ['feishu', 'wecom'].map(target => {
            const rows = desktop.items.filter(item => item.target === target && !item.workId && !item.planId);
            if (!rows.length) return null;
            const app = target === 'feishu' ? L('飞书', 'Feishu') : L('企微', 'WeCom');
            const paused = rows.some(item => item.kind === 'access' && item.paused);
            return h('section', { key: target, className: 'pa24-desk-box' },
              h('h3', null, app, L(' · 为什么需要授权', ' · Why connect'), paused && L(' · 已暂缓', ' · Deferred')),
              rows.filter(item => item.kind !== 'access').map(item => h('p', { key: item.id },
                item.kind === 'brief' ? L('把晨报发给你本人', 'Send your brief to you') :
                  item.kind === 'event' ? L('写入指定日历', 'Write to the selected calendar') : L('写入指定清单', 'Write to the selected task list'),
                ' · ', deskLabel(item))),
              h('p', { className: 'pa24-meta' }, target === 'wecom'
                ? L('机器人仅单向推送，不接收聊天。日程、待办需另行指定。', 'The bot only pushes messages. Calendar and task access are separate.')
                : L('本人登录核验身份。未指定的日历、待办不会写入。', 'Sign in to verify identity. No other calendars or tasks will be changed.')),
              h('p', { className: 'pa24-meta' }, L('稍后再接，保留本地草稿。连接后仍须确认同步或启用计划。', 'Drafts stay local. Connecting does not sync data or enable a plan.')),
              !detail && deskButton(L('查看接入进度', 'View connection progress'), () => openApps(target)));
          });
        }

        const goalName = step => step.kind === 'brief' ? deskKind('brief')
          : step.kind !== 'goal' ? [deskKind(step.kind), deskTitle(step)].join(' · ') : ({
          calendar:step.sourceOnly ? L('企微日程来源','WeCom calendar source') : L('今天的企微日程','Today’s WeCom calendar'),
          todo:step.sourceOnly ? L('企微待办来源','WeCom task source') : L('企微待办','WeCom tasks'),
          'feishu-calendar':L('飞书日程','Feishu calendar'), 'feishu-todo':L('飞书待办','Feishu tasks'),
          wecom:L('企业微信','WeCom'), feishu:L('飞书','Feishu'), weixin:L('个人微信','WeChat'),
          minutes:L('听记','Meeting notes'), docs:L('腾讯文档','Tencent Docs'), voice:L('语音试听','Voice sample')
        })[step.title] || step.title;
        // Scope, evidence and the action for each step must refer to the same service.
        const goalKey = item => item.kind === 'access' ? item.target : item.kind === 'brief' ? 'brief' : item.title;
        const goalConnection = item => item.kind === 'goal' || item.kind === 'access';
        const accessDeferral = () => L('暂缓接入后，依赖该账号的草稿需等恢复接入再确认同步或启用。恢复后不会自动补发。',
          'Drafts that use this account must wait for you to resume setup and confirm sync or scheduling. Nothing sends automatically.');
        const goalService = item => item.sourceOnly ? 'wecom' : ({
          calendar:'wecomRead', todo:'wecomRead', 'feishu-calendar':'feishuRead', 'feishu-todo':'feishuRead',
          minutes:'sample', docs:'sample',
        })[goalKey(item)] || goalKey(item);
        function goalScope(step, feishuDelivery, desktop) {
          if (step.kind === 'access') return L('只保存本地接入需求。登录和授权由你另行确认。','Save the connection request locally. Confirm sign-in and access separately.');
          if (step.kind === 'note') return L('只保存本地草稿，不上传。','Local draft only. No upload.');
          if (step.kind === 'event' || step.kind === 'todo') return [deskWhen(step), deskTarget(desktop, step),
            step.target ? L('先保存本地草稿，另行确认后才同步。','Save a local draft. Sync requires separate confirmation.')
              : L('只保存本地草稿。','Local draft only.')].filter(Boolean).join(' · ');
          const service = goalService(step);
          if (service === 'brief') return [deskWhen(step), step.briefSchedule?.timeZone, deskTarget(null,step),
            step.excludedChannels?.length && !step.target && !step.briefSchedule && L('只保存在工作区','Save in workspace only'),
            step.excludedReads?.length && L('不读取','Excluded sources') + ' ' +
              step.excludedReads.map(title => goalName({kind:'goal',title,sourceOnly:true})).join(L('、',', ')),
            L('只留草稿，启用时另行确认','Draft only. Scheduling requires separate confirmation.')].filter(Boolean).join(' · ');
          if (step.sourceOnly) return L('只核对来源和读取权限。需要查看内容时可以另行确认单次查询。','Check the source and read access only. You can confirm a separate one-time read.');
          if (service === 'wecomRead') return L('仅本次读取，先核对本人、企业和机器人','One-time read. Check your account, company and bot first.');
          if (service === 'feishuRead') return L('只核对指定来源的读取范围，不申请写入','Check read access to the selected source only. No write access.');
          if (service === 'sample') return L('只核对你选的一份资料，可暂缓','Check one selected item. You can defer.');
          if (step.title === 'voice') return step.listenOnly
            ? L('仅试听，晨报保留文字','Listen only. Keep the brief in text.')
            : L('先试听，晨报建议使用语音和文字。启用前可改为仅文字。','Preview the voice. The proposed brief includes audio and text. You can switch to text before enabling it.');
          if (service === 'feishu' && feishuDelivery) return L('核对本人和机器人消息收发，无需日历和待办权限','Verify your identity and bot replies. No calendar or task access needed.');
          if (step.title === 'weixin') return L('本人私聊核验，可稍后连接','Check your own direct chat. You can defer.');
          return L('先核对本人身份，不读取日程或待办','Check identity only. No calendar or task reads.');
        }
        function GoalPreview({ preview, helpers, cancel, commit, data }) {
          const disabled = helpers.sending || helpers.offline;
          return h('section', { className:'pa24-desk-box','data-testid':'goal-preview',tabIndex:-1 },
            h('h2', {id:'desk-title'}, L('这样安排，可以吗？','Does this look right?')),
            h('p',{className:'pa24-muted'},preview.text),
            assessGoal(helpers, preview.steps, data).map(({item:step, done, pending, feishuDelivery, priorPause}) => {
              const access = step.kind === 'goal' && data?.access?.find(row => row.platform === 'wecom' && row.domain === step.title);
              return h('div',{key:step.id,className:'pa24-desk-item'},
                h('div',null,h('strong',null,goalName(step)),goalConnection(step) && h('small',{className:'pa24-muted'},' · ',
                  priorPause ? L('原接入已暂缓','Previous setup deferred') : done ? L('沿用已核验项','Already verified') : step.paused ? L('已暂缓','Deferred')
                    : pending ? L('待核对回执','Check receipt') : L('需核对，可暂缓','Review or defer'))),
                h('p',null,goalScope(step, feishuDelivery, helpers.desktop)),
                step.kind === 'note' && h('p',{style:{whiteSpace:'pre-wrap'}},step.body),
                access && h('small',{className:'pa24-muted'},accessReason(access)));
            }),
            h('p',{className:'pa24-meta'},L('沿用已核验的连接。确认只保存交办，可以逐项暂缓。登录、读取和定时分别由你决定。',
              'Verified connections can be reused. This only saves the request. Sign-in, reads and scheduling remain separate.')),
            h('div',{className:'pa24-row'},
              deskButton(L('确认并准备','Confirm and prepare'),commit,{className:'pa24-primary','data-testid':'goal-commit',disabled}),
              deskButton(L('返回修改','Edit request'),() => cancel(true),{'data-testid':'goal-edit',disabled}),
              deskButton(L('取消','Cancel'),() => cancel(false),{'data-testid':'goal-cancel',disabled})));
        }
        const goalMember = row => row.kind === 'goal' || (row.kind === 'brief' || row.kind === 'access') && row.sourceId?.startsWith('goal-');
        function requestedSteps(helpers, id, data, delivery) {
          const { desktop } = helpers;
          const members = desktop?.items.filter(goalMember) || [];
          const current = members.find(row => row.sourceId === id) || members.at(-1);
          if (!current) return [];
          const group = desktop.items.filter(row => row.sourceId === current.sourceId && (row.kind === 'brief' || goalMember(row)));
          return assessGoal(helpers, group, data, delivery);
        }
        function assessGoal({desktop, state, config}, group, data, delivery) {
          const verified = key => data?.proofs?.[key]?.state === 'verified';
          const feishuDelivery = group.some(row => row.kind === 'brief' && row.target === 'feishu');
          const steps = group.map(item => {
            // A local draft's title is owner text, never a connector key.
            if (!goalConnection(item) && item.kind !== 'brief') return { item };
            const key = goalKey(item), service = goalService(item);
            const priorPause = item.kind === 'goal' && desktop.items.some(row =>
              row.kind === 'access' && row.paused && row.target === key);
            const platform = service === 'feishuRead' ? 'feishu' : service;
            const proof = goalEvidence(desktop.wecomRead?.[key],item.sourceId);
            const read = !(item.sourceOnly && data?.changed) && proof?.state === 'verified' && proof.result;
            const sample = desktop.goalProofs?.[item.sourceId]?.[key];
            const messaging = service === 'weixin' || service === 'feishu' && feishuDelivery;
            const message = messaging ? data?.messages?.[platform] : null, reply = message?.reply;
            const answered = !message?.simulated && ['accepted','owner'].includes(reply?.state) && !!reply.receivedAt;
            const domain = item.sourceOnly ? key : service === 'feishuRead' ? key.slice(7) : null;
            const access = domain ? data?.access?.filter(row => row.platform === platform && row.domain === domain) || [] : [];
            let done = false, reason = proof?.reason;
            const plan = item.planId && item.planId === delivery?.id ? delivery : null;
            if (item.kind === 'brief') done = !!plan?.active && !plan.pending && !plan.failed;
            else if (service === 'wecomRead') done = !!read?.complete;
            else if (key === 'weixin') {
              const wx = state.weixin;
              done = !!wx?.binding?.enabled && wx.phase === 'polling' && !!wx.binding.session_ready && answered;
            } else if (key === 'wecom') done = !data?.changed && verified('wecom.identity');
            else if (key === 'feishu') {
              const connected = config?.mode === 'feishu' && state.transport?.connected && state.transport.name !== 'fake';
              done = !data?.feishuChanged && verified('feishu.identity') && verified('feishu.application')
                && (!feishuDelivery || connected && message?.credentials && answered);
              if (reply?.state === 'stale') reason = 'expired';
            }
            else if (domain) {
              const changed = platform === 'feishu' ? data?.feishuChanged : data?.changed;
              const ready = access.length > 0 && access.every(r => r.sourceId && r.reason === 'ready' && r.sourceState === 'verified' && r.checkedAt);
              done = !changed && (ready || item.sourceOnly && !!read?.complete);
              reason ||= access.find(r => r.reason !== 'ready')?.reason;
            } else done = sample?.state === (key === 'voice' ? 'generated' : 'read');
            const pending = plan?.pending || ['pending','unknown'].includes(reply?.state);
            const blocked = plan && (!plan.active || plan.failed) || proof?.state === 'blocked' || reason === 'changed' || data?.[platform === 'feishu' ? 'feishuChanged' : 'changed'] && ['wecom','feishu'].includes(platform);
            return { item, platform, read, reply, access, sample, pending, feishuDelivery, priorPause, done: !item.paused && !priorPause && done,
              status:item.paused ? L('已暂缓','Deferred') : priorPause ? L('原接入已暂缓','Previous setup deferred')
                : done && item.sourceOnly && read?.complete ? L('已核对一次','One-time check complete')
                : done ? item.planId ? L('已关联计划','Scheduled') : L('已核对','Verified')
                : pending ? L('待核对回执','Check receipt') : reason === 'expired' || proof?.state === 'stale' ? L('待续期','Renew access')
                : blocked ? L('受阻','Blocked') : read ? L('部分结果','Partial') : null };
          });
          const next = steps.find(row => !row.item.paused && !row.done);
          for (const step of steps) {
            step.next = step === next;
            step.status ||= step.next ? L('下一步','Next') : L('待核对','Pending');
          }
          return steps;
        }
        function GoalProgress({ helpers, steps, select, inspect, selected }) {
          const ids = [...new Map(helpers.desktop.items.filter(goalMember).map(row => [row.sourceId, row.quote]))];
          const count = steps.filter(step => step.done).length;
          return h('section', { className:'pa24-desk-column pa24-steps','data-testid':'goal-progress' },
            h('h3',null,L('本次进度','Request progress'),' · ',count,' / ',steps.length),
            h('progress',{value:count,max:steps.length,'aria-label':L('已核对','Verified')}),
            ids.length > 1 && h('select', { 'aria-label':L('返回原交办','Return to request'),
              value:steps[0].item.sourceId,onChange:e => select(e.target.value),style:{maxWidth:'100%'} },
              ids.map(([id,quote]) => h('option',{value:id,key:id},quote))),
            steps.map(({item,read,done,next,status,sample}) => h('details',{key:item.id},
              h('summary',{'aria-current':next?'step':undefined},icon(done?'check':next?'arrow':'clock',{width:15,height:15}),' ',goalName(item),' · ',status),
              read && h('p',null,sourceLabel(read.source),' · ',date(read.checkedAt,helpers.tz)),
              sample && h('p',null,date(sample.checkedAt,helpers.tz)),
              item.planId && deskButton(L('查看原计划','Open schedule'),() => helpers.openPlan(item.planId)),
              !next && !item.paused && deskButton(L('查看这一步','View step'),() => inspect(item.id)),
              goalConnection(item) && !done && h('div',null,
                h('p',null,item.kind === 'access' ? accessDeferral() : L('暂缓只跳过这一步，不改变账号和其他事项。','Deferring skips only this step. Other items are unchanged.')),
                deskButton(item.paused ? L('继续','Resume') : L('暂缓','Defer'),
                  async () => { if (await helpers.adjust(item,{paused:!item.paused})) inspect(null); },
                  {disabled:helpers.offline || helpers.sending,'data-testid':'goal-toggle-'+goalKey(item)})))),
            deskButton(selected ? L('返回当前步骤','Back to current step') : L('返回原交办','Return to request'),() => inspect(null)));
        }
        function ConnectionStep({ helpers, step, links, brief, inspect }) {
          const {item,reply,access,platform} = step, key = goalKey(item), service = goalService(item);
          const {data,check,busy,wait} = links;
          const disabled = helpers.offline || helpers.sending || !!busy;
          if (step.priorPause) return h('div',null,
            h('p',null,L('请先在原接入卡片上选择「继续接入」。本次交办不会自动恢复账号。',
              'Choose Resume setup on the original connection card. This request does not resume the account.')),
            deskButton(L('查看原接入','Review original setup'),() => helpers.openApps(platform),{className:'pa24-primary'}));
          if (service === 'wecomRead') return h(WecomRead,{helpers,service:key,goalId:item.sourceId,receiptsOnly:step.done});
          if (key === 'weixin') return h('div',null,
            h('p',null,!reply || reply.state === 'no_activity' || reply.state === 'stale'
              ? L('用本人微信私聊发送「连上了吗」，等收到回复后核对收发记录。','Send “连上了吗” from your private WeChat chat, then check the original reply receipt.')
              : L('请核对当前微信绑定、原消息与回复回执，无需重复发送。','Check the current WeChat binding, original message and reply receipt. No need to resend.')),
            deskButton(L('核对个人微信','Review WeChat'),() => helpers.openApps('weixin'),{className:'pa24-primary'}));
          if (key === 'voice') return brief ? h(MorningPreview,{helpers,item:brief,voiceStep:true,voiceItem:item,inspect}) :
            deskButton(L('检查语音服务','Check voice service'),() => helpers.openPreferences('voice'));
          if (!data) return wait;
          if (service === 'sample') return h(ApplicationSample,{key:data.configVersion,helpers,data,app:key,goalId:item.sourceId,refreshing:links.refreshing});
          const component = data.components?.[platform]?.state || data.connectors?.[platform];
          const changed = platform === 'feishu' ? data.feishuChanged : data.changed;
          const setup = h('div',{className:'pa24-desk-column'},
            h('p',null,component === 'missing' ? L('先在 DSH 插件页添加官方组件。','Add the official plugin in DSH first.') :
              component === 'pending' ? L('已安装，等待 DSH 加载。无需重复安装。','Installed. Wait for DSH to load it.') :
              L('由你在官方入口登录。回来后重新核对本人和当前组织。','Sign in through the official app. Return here to verify your identity and organization.')),
            changed && h('p',{role:'alert'},L('当前登录账号与原确认不同。请先核对原绑定，再决定是否切换。','Your signed-in account differs from the confirmed one. Review the binding before switching.')),
            access.map((row,i) => h('p',{key:i},[sourceLabel(row),accessReason(row)].filter(Boolean).join(' · '))),
            key === 'feishu' && brief?.target === 'feishu' &&
              h('p',null,L('飞书用于接收晨报，只需消息连接。日历、待办和文档授权可以跳过。','Receiving a brief only needs messaging. Skip calendar, tasks and documents.')),
            key === 'feishu' && brief?.target === 'feishu' && !step.done && h('p',null,step.pending
              ? L('请核对原消息的回复回执，无需重复发送。','Review the original reply receipt. Do not resend.')
              : L('连接机器人后，用本人飞书私聊核对收发记录。','After connecting the bot, verify the reply to your own direct message in Feishu.')),
            h('div',{className:'pa24-row'},
              deskButton(L('核对账号与授权','Check account and access'),() => helpers.openApps(platform),{className:'pa24-primary'}),
              platform === 'wecom' && deskButton(L('核验真人和机器人','Verify account and bot'),() => check('wecom.identity'),{disabled}),
              deskButton(L('返回后复核','Recheck after returning'),() => {links.reload(); void helpers.observe();},{disabled})));
          return item.sourceOnly && !changed ? h(WecomRead,{ helpers, service:key, goalId:item.sourceId,
            sourceSetup:setup, receiptsOnly:!!step.read?.complete }) : setup;
        }
        function CurrentGoal({ helpers, steps, links, selected, inspect, setDelivery }) {
          const step = steps.find(row => row.item.id === selected && !row.item.paused) || steps.find(row => row.next);
          const next = step?.item, brief = steps.find(row => row.item.kind === 'brief')?.item;
          return h('section',{className:'pa24-desk-box',id:'pa24-active-goal',tabIndex:-1,'data-testid':'goal-current'},
            h('strong',null,steps[0].item.quote),
            steps.some(row => row.item.title === 'weixin' && row.done && row.reply?.state === 'accepted') &&
              h('p',{className:'pa24-meta'},L('已收到本人私聊，平台已接收回复，无法确认本人已读。','Your message arrived. The platform accepted the reply. Reading is unconfirmed.')),
            selected && deskButton(L('返回当前步骤','Back to current step'),() => inspect(null)),
            next ? h(React.Fragment,null,h('h3',null,step.status,' · ',deskLabel(next)),
              h('p',{className:'pa24-muted'},goalScope(next,step.feishuDelivery,helpers.desktop)),
              next.kind !== 'brief' && h(ConnectionStep,{key:next.id,helpers,step,links,brief,inspect}),
              next.kind === 'access' && !step.done && h('p',{className:'pa24-muted'},accessDeferral()),
              goalConnection(next) && !step.done && deskButton(L('稍后连接','Connect later'),async () => {
                if (await helpers.adjust(next,{paused:true})) inspect(null);
              },{disabled:helpers.sending || helpers.offline,'data-testid':'goal-later'}))
            : h('p',{role:'status'},steps.every(row => row.done) ? L('本次要求都已核对。','All steps checked.')
              : L('还有暂缓项，随时可以继续。','Resume deferred steps at any time.')),
            brief && (brief === next || brief.planId) && h('details',{key:brief.id},
              h('summary',{'data-testid':'goal-brief'},brief.planId
                ? L('核对原晨报、试送与回执','Review briefing, test delivery and receipt') : L('核对晨报草稿','Review morning draft')),
              h(MorningPreview,{helpers,item:brief,setDelivery})),
            steps.filter(row => row.read && row.item !== next).map(({item}) =>
              h(WecomRead,{helpers,key:item.id,service:item.title,goalId:item.sourceId,receiptsOnly:true})));
        }

        function MorningPreview({ helpers, item, voiceStep = false, voiceItem, inspect, setDelivery }) {
          const { state, offline, observe } = helpers, binding = state.workspaceBinding;
          // Keep the selected object and the owner's edits across navigation.
          // Confirmation and authorization must come from a fresh preview.
          const editor = voiceStep ? null : planRowState(helpers.planStates, JSON.stringify(['brief',binding,item?.id]), {});
          const [view, setView] = React.useState(null), [form, setForm] = React.useState(null);
          const [notice, setNotice] = React.useState(''), [problem, setProblem] = React.useState('');
          const [busy, setBusy] = React.useState(''), [audio, setAudio] = React.useState(''), [send, setSend] = React.useState(null);
          const pending = React.useRef(null), player = React.useRef(null);
          const edit = editor?.getSnapshot().edit;
          const conflict = edit && (edit.draftVersion !== view?.draftVersion || !!view?.plan);
          const plan = !conflict && view?.plan, voice = view?.voice, enable = !conflict && view?.enable, receipt = !conflict && view?.receipt;
          const remember = form => editor.update({edit:{...(edit || {itemId:view.itemId,draftVersion:view.draftVersion}),form}});
          React.useEffect(() => {
            if (!setDelivery || !item?.planId) return;
            setDelivery(plan && !problem && !offline ? { id:plan.id, active:plan.active,
              pending:['unknown','pending','running','generated'].includes(receipt?.state),
              failed:['failed','partial'].includes(receipt?.state) } : null);
            return () => setDelivery(null);
          }, [item?.planId, plan, receipt?.state, setDelivery, offline, problem]);
          const disabled = !!busy || offline || helpers.sending;
          const run = async (op, params = {}, onSaved) => {
            if (pending.current || offline) return;
            const controller = pending.current = new AbortController();
            setBusy(op); setProblem(''); setNotice('');
            try {
              // A standalone sample has no owner. All other operations stay
              // on the displayed object, including after saving or enabling.
              const target = item ? {itemId:item.id} : op === 'listen' ? {} : editor.getSnapshot().target;
              const value = await rpc('desktop.change', { op:'morning_' + op, workspaceBinding: binding,
                ...target, ...(op === 'listen' && voiceStep && {goalId:item.sourceId}), ...params }, controller.signal);
              if (controller.signal.aborted || value.workspaceBinding && value.workspaceBinding !== binding) return;
              if (op === 'listen') {
                setAudio(value.audio);
                if (voiceStep) inspect(voiceItem.id);
                if (item) void observe?.();
              }
              else if (op === 'send_preview' && !value.receipt) setSend(value);
              else if (op === 'send' || op === 'send_preview') {
                setView(old => ({ ...old, receipt:value.receipt })); setSend(null);
              } else {
                setView(value); setSend(null);
                if (!item) editor.update({target:{itemId:value.itemId,planId:value.plan?.id}});
                if (op === 'save' || op === 'enable' || value.plan && value.itemId && value.itemId === edit?.itemId)
                  editor?.update({edit:null});
                else if (op === 'preview' && value.draftVersion !== view.draftVersion) remember(form);
                setForm(editor?.getSnapshot().edit?.form ?? value.plan?.schedule ?? value.schedule);
                if (op === 'save' || op === 'enable') {
                  setNotice(op === 'save' ? L('已保存草稿，尚未启用。重新预览后可启用。', 'Saved as a draft. Review it again to enable it.')
                    : value.plan?.active ? L('已启用定时，未立即发送。', 'Schedule enabled. Nothing sent yet.')
                    : L('原计划未启用，请核对暂停或阻断原因。','The schedule is inactive. Review its pause or blocking reason.'));
                  await observe?.();
                  if (!controller.signal.aborted) onSaved?.();
                }
              }
            } catch (error) {
              if (!controller.signal.aborted) {
                setProblem(technicalText(error.message || String(error)));
                if (op === 'send' || op === 'send_preview') setSend(null);
              }
            } finally {
              if (pending.current === controller) { pending.current = null; setBusy(''); }
            }
          };
          React.useEffect(() => {
            setAudio(''); setSend(null); setBusy('');
            setView(old => old?.workspaceBinding === binding && old.itemId === item?.id ? { ...old, enable:null } : null);
            if (binding && !offline) void run('read');
            return () => { pending.current?.abort(); pending.current = null; };
          }, [binding, item?.id, item?.planId, offline, helpers.workspace?.configVersion]);
          React.useEffect(() => {
            if (!audio || !player.current) return;
            player.current.play?.()?.catch(() => {});
          }, [audio]);
          const button = (id, label, action, blocked = false, primary = false) =>
            deskButton(label, action, { 'data-testid':'morning-' + id, disabled:disabled || blocked, className:primary ? 'pa24-primary' : 'pa24-quiet' });
          const title = h('h3', null, L('首份工作晨报', 'First morning briefing'));
          const error = problem && h('p', { role:'alert', className:'pa24-error' }, problem);
          const refresh = button('refresh', L('核对原回执','Check original receipt'), () => run('read'));
          const discard = button('reload',edit ? L('放弃本次修改并重新读取','Discard edits and reload')
            : L('重新选择工作晨报','Select the morning briefing again'), () => {
            editor.update({edit:null,target:null}); setView(null); setForm(null); void run('read');
          });
          if (!view || !form || view.workspaceBinding !== binding) return h('section', { 'data-testid':'morning-preview' }, title,
            error || h('p', { role:'status' }, L('正在读取晨报设置…', 'Loading briefing settings…')), problem && refresh,
            problem && !item && editor.getSnapshot().target && discard);
          const destination = channel => ({ none:L('本工作区','This workspace'), feishu:L('飞书本人','You on Feishu'),
            wecom:L('企微本人','You on WeCom'), weixin:L('微信本人','You on WeChat') }[channel]);
          const change = next => {
            remember(next);
            setForm(next); setView({ ...view, enable:null, text:null }); setNotice(''); setProblem('');
          };
          const location = voice.cloud ? L('豆包云端合成，可能按字数计费。', 'Volcengine cloud synthesis may incur per-character fees.')
            : voice.engine === 'melo' ? L('Melo 在本机合成，不产生云端语音费用。', 'Melo runs locally without cloud speech charges.')
              : L('还未选择语音引擎。', 'No speech engine selected.');
          const configure = () => helpers.openPreferences ? helpers.openPreferences('voice') : helpers.openCard('config', 'pa24-tts-config');
          const outcome = { running:L('正在生成','Generating'), generated:L('生成完成，等待投递记录','Generated, waiting for delivery'),
            pending:L('生成完成，投递中','Generated, sending'), unknown:L('待核对原回执，未自动重发','Receipt uncertain. No automatic resend.'),
            partial:L('部分投递失败','Delivery incomplete'), failed:L('未完成，请查看原运行','Check the original run'),
            accepted:L('平台已接收，无法确认本人已读','Accepted by platform. Reading unconfirmed.'),
            owner:L('已由本人确认收到','Receipt confirmed by you') };
          const preview = () => run('preview', { schedule:form, draftVersion:view.draftVersion });
          const confirm = (op, onSaved) => run(op, { schedule:form, expectedRevision:view.revision, requestId:crypto.randomUUID(),
            confirm:true, fingerprint:enable?.fingerprint }, onSaved);
          const sample = h('details', { open:voiceStep || form.voice || undefined },
                h('summary', null, L('语音与试听', 'Voice and sample')),
                h('p', null, location, voice.voice && ' · ' + voice.voice, ' · ' + voice.speed + '×'),
                h('p', null, L('试听只合成这一句，不会试送。', 'The sample uses only this line and sends no briefing. '), '「', voice.sample, '」'),
                !voice.available && h('p', null, voice.cloud ? L('请先补充语音密钥和音色，或选仅文字。','Add credentials and a voice, or use text only.')
                  : L('可先使用文字。','You can start with text.')),
                h('div', { className:'pa24-row' },
                  button('configure-voice', L('调整音色与语速', 'Voice and speed'), configure),
                  button('listen', voice.cloud ? L('确认云端试听', 'Confirm cloud sample') : L('确认本地试听', 'Play local sample'),
                    () => run('listen',{confirm:true,fingerprint:voice.fingerprint}), !voice.available),
                  !plan && !conflict && (voiceStep || form.voice) && button('text', L('改用仅文字','Use text only'), async () => {
                    if (!voiceStep) return change({...form,voice:false});
                    if (await helpers.adjust(voiceItem,{paused:true})) inspect(null);
                  })),
                audio && h('audio', { ref:player, src:audio, controls:true, style:{maxWidth:'100%'},
                  'aria-label':L('试听晨报短句','Briefing sample') }));
          if (voiceStep) return h('section',{'data-testid':'morning-preview'},error,sample,
            audio && deskButton(L('继续准备晨报','Continue to briefing'),() => inspect(null),{className:'pa24-primary'}));
          const cloud = form.voice && voice.cloud && L('每次正式运行会将晨报口播稿提交豆包云端，可能另收语音费。', 'Each run sends the spoken script to Volcengine. Speech fees may apply.');
          return h('section', { className:'pa24-card', 'data-testid':'morning-preview', 'aria-busy':!!busy },
            title, error, notice && h('p', { role:'status' }, notice),
            busy && h('small', { role:'status' }, L('正在核对，请稍候…', 'Checking…')),
            plan && h('div', { className:'pa24-helper' },
              h('strong', null, plan.title, ' · ', plan.legacy ? L('保留原模板', 'Existing template preserved')
                : plan.active ? L('定时已启用', 'Schedule enabled') : L('未启用或有阻断', 'Off or blocked')),
              h('p', null, destination(plan.schedule?.channel), ' ', plan.target, plan.firstAt && ' · ' + date(plan.firstAt, plan.schedule.timeZone)),
              h('small', null, L('原计划 ', 'Plan ') + plan.id, plan.versionId && ' · ' + plan.versionId),
              button('plan', L('查看原计划', 'Open plan'), () => helpers.openPlan(plan.id))),
            !plan && h(SkillSchedule, { schedule:form, change, tz:view.timeZone, disabled:disabled || conflict, fixed:true }),
            conflict && h('div',{role:'alert'},
              h('p',null,L('原晨报草稿已变化。这里保留了你未保存的修改，请先核对。','The saved briefing changed. Review your unsaved edits here first.')),
              discard),
            !plan && helpers.desktop?.items.some(row => goalConnection(row) && row.sourceId === item?.sourceId && row.paused && goalKey(row) === form.channel) &&
              h('p',{className:'pa24-desk-tip'},L('这个账号已暂缓。可将结果位置改为「只保存在工作区」继续，或在本次进度中恢复账号。','This account is deferred. Choose Workspace only to continue, or resume the account in request progress.')),
            !plan?.legacy && h(React.Fragment, null,
              form.channel !== 'feishu' && h('small', null, L('仅飞书支持附语音。企微和微信只接收文字。', 'Voice delivery is available on Feishu only. WeCom and WeChat receive text.')),
              sample,
              h('p', null, L('预览仅用已获准读取的日程、到期事项和昨日复盘。预览不调用模型，不保存今日建议，不外发。',
                'Preview reads authorized events, deadlines and yesterday’s review. No model call, saved recommendations or delivery.')),
              h('div', { className:'pa24-row' },
                button('load', L('读取资料并预览','Read and preview'), preview, conflict, true),
                !plan && button('save', L('确认只保存草稿','Save draft only'), () => confirm('save'), conflict)),
              view.text && h('div', { className:'pa24-morning-copy', 'data-testid':'morning-copy' },
                h('strong', null, L('今天的文稿预览', 'Today’s preview')),
                h('p', null, L(view.text,view.textEn || view.text)),
                h('small', null, L('正式运行会根据当时的资料生成并保存工作建议，等你采纳。', 'A scheduled run saves recommendations based on current data for your approval.'))),
              enable && h('section', { className:'pa24-helper' },
                h('strong', null, destination(form.channel), ' ', enable.target, ' · ', form.timeZone),
                h('p', null, L('首次运行 ', 'First run '), date(enable.firstAt,form.timeZone), ' · ', enable.versionId),
                h('p', null, trialCountLabel(enable.trialCount)),
                h('p', null, L('定时运行使用模型，按实际用量计费并受工作区预算限制。启用后不会立即外发。', 'Scheduled runs use the model and may incur charges within your budget. Enabling does not send immediately.'), cloud),
                h(ApplicationAccess,{ helpers, preview:enable, onSaved:()=>setView(old=>({...old,enable:null})) }),
                enable.needsSave && h('p', null, L('请先保存调整后的草稿，再预览启用。','Save your changes, then review the schedule.')),
                !enable.grant && enable.missing?.length > 0 && button('access', L('保存草稿并核对账号与授权','Save draft and review access'),
                  () => confirm('save', () => helpers.openApps(scheduleAccount(form)))),
                button('enable', L('确认启用定时','Enable schedule'), () => confirm('enable'),
                  enable.needsSave || !enable.fingerprint || form.voice && !voice.available, true))),
            plan?.active && !plan.legacy && plan.schedule && plan.target && !receipt && !send &&
              button('send', L('试送一份给本人','Review a test delivery'), () => run('send_preview',{planId:plan.id})),
            send && !receipt && h('section',{className:'pa24-helper'},
              h('strong',null,L('只执行这一次','Run once'), ' · ',destination(plan.schedule.channel),' ',send.plan.target),
              h('p',null,L('会使用模型生成并保存今日建议，可能产生费用。按原计划投递，不改变下次时间。','Uses the model to generate and save suggestions. Charges may apply. Sends as configured and keeps the next run unchanged.'),cloud),
              form.channel === 'weixin' && h('p',null,L('若微信明确未送达，按原规则注明原因并回退到飞书本人。','A confirmed WeChat failure follows the existing labeled fallback to your Feishu account.')),
              button('confirm-send', L('确认试送给本人','Confirm delivery to me'),
                () => run('send',{planId:plan.id,confirm:true,fingerprint:send.fingerprint}),false,true),
              button('cancel-send',L('取消','Cancel'),()=>setSend(null))),
            receipt && h('div', { className:'pa24-helper', 'data-testid':'morning-receipt', role:'status' },
              h('strong', null, state.transport?.name === 'fake' && receipt.channel === 'feishu' && L('模拟回执 · ','Simulated receipt · '), outcome[receipt.state]),
              h('p',null,destination(receipt.channel),' ',receipt.target,' · ',date(receipt.at,helpers.tz)),
              h('small',null,receipt.versionId,' · ',receipt.runId || receipt.triggerId),
              receipt.fallback && h('p',null,L('微信未能送达，已按原规则转飞书核对。','WeChat failed. Check the original Feishu fallback.')),
              receipt.deliveries.map(d=>h('p',{key:d.id},destination(d.channel),' ',d.target,' · ',d.kind === 'audio' ? L('语音','Voice') : L('文字','Text'),
                ' #',d.id,' · ',({sent:L('有接收记录','Receipt recorded'),failed:L('失败','Failed'),unknown:L('待核对','Check receipt'),
                  redirected:L('已回退','Redirected'),expired:L('已过期','Expired'),limited:L('受限','Limited')})[d.state] || L('处理中','Processing'),d.platformId && ' · '+d.platformId)),
              receipt.runId && button('run',L('查看本次试送记录','Open this delivery'),() => helpers.openRuns({range:'all',planId:receipt.planId},
                {id:receipt.runId,skillId:morningSkillId,createdAt:receipt.at,source:'manual',test_delivery:true,title:L('晨报试送','Test briefing')}))),
            plan && refresh);
        }
        const morningSkillId = 'builtin:daily-planning';
        const scheduleAccount = schedule => ['weixin','wecom'].includes(schedule?.channel) ? schedule.channel : 'feishu';
        const trialCountLabel = count => count ? L('已试运行 ', 'Trial runs ') + count : L('此版本尚未试运行', 'This version has not been tested');
        const reportExample = () => L('每周五下午五点，把这周的日程和待办整理成工作周报，发到飞书',
          'Every Friday at 5 pm, prepare a weekly report from my calendar and tasks and send it to me on Feishu.');
        function SkillSchedule({ schedule, change, tz, disabled, fixed = false, defaults, defaultChannel = 'none' }) {
          const update = patch => change({ ...schedule, ...patch });
          const labels = [['none', L('只保存在工作区', 'Workspace only')], ['feishu', L('飞书本人', 'Me on Feishu')],
            ['wecom', L('企微本人', 'Me on WeCom')], ['weixin', L('微信本人', 'Me on WeChat')]];
          return h('fieldset', { disabled, className: 'pa24-app-fields' },
            h('legend', null, L('定时任务草稿', 'Proposed schedule')),
            !schedule ? deskButton(L('添加定时安排', 'Add schedule'), () => change({ repeat: 'weekdays', time: '08:00',
              weekdays: [1,2,3,4,5], channel: defaultChannel, voice: false, timeZone: tz, ...defaults }), {'data-testid':'studio-add-schedule'}) :
              h(React.Fragment, null,
                h('div', { className: 'pa24-row' },
                  h('label', null, L('重复', 'Repeat'), h('select', { value: schedule.repeat, onChange: e =>
                    update({ repeat: e.target.value, weekdays: e.target.value === 'weekly' ? [5] : [] }) },
                    ['daily','weekdays','weekly'].map((key, i) => h('option', { key, value: key },
                      [L('每天','Daily'), L('工作日','Weekdays'), L('每周','Weekly')][i])))),
                  h('label', null, L('时间', 'Time'), h('input', { type:'time', required: true, value:schedule.time,
                    onChange: e => update({ time: e.target.value }), 'data-testid':'studio-time' })),
                  h('label', null, L('时区', 'Time zone'), h('input', { value:schedule.timeZone || '', onChange: e => update({ timeZone:e.target.value }) }))),
                schedule.repeat === 'weekly' && h('div', { className:'pa24-row' },
                  L('周一 周二 周三 周四 周五 周六 周日', 'Mon Tue Wed Thu Fri Sat Sun').split(' ').map((name, i) =>
                    h('label', { key:name }, h('input', { type:'checkbox', checked:schedule.weekdays.includes(i+1),
                      onChange: e => update({ weekdays: e.target.checked ? [...schedule.weekdays, i+1] : schedule.weekdays.filter(day => day !== i+1) }) }), name))),
                h('div', { className:'pa24-row' },
                  h('label', null, L('结果位置', 'Destination'), h('select', { 'data-testid':'studio-channel', value: schedule.channel,
                    onChange: e => update({ channel: e.target.value, voice: false }) },
                    labels.map(([value,text]) => h('option', { value, key:value }, text)))),
                  schedule.channel === 'feishu' && h('label', null, h('input', { type:'checkbox', checked:!!schedule.voice,
                    onChange:e => update({voice:e.target.checked}) }), L('附语音', 'Include voice')),
                  !fixed && deskButton(L('移除安排', 'Remove schedule'), () => change(null), { className:'pa24-quiet' }))),
            schedule?.channel === 'weixin' && weixinScheduleNotice(),
            h('small', null, L('保存应用不会创建任务，也不调整已有计划。', 'Saving the app leaves schedules unchanged.')));
        }
        function StudioGrant({ helpers, patch, onSaved }) {
          const binding = helpers.state.workspaceBinding, impact = useConfigurationImpact(binding, patch);
          const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
          const confirm = async () => {
            if (busy || !impact.ready || impact.data?.pendingSavedChanges) return;
            setBusy(true);
            try {
              await rpc('action', { type:'workspace.config-update', workspaceBinding:binding, config:patch,
                expectedConfigHash: helpers.workspace.sourceHash, expectedImpactVersion:impact.data.version });
              onSaved(); await helpers.refresh();
            } catch (e) { setError(technicalText(e.message)); impact.refresh(); }
            finally { setBusy(false); }
          };
          const added = ['enabledWorkers','extraBusinessSkills'].flatMap(field =>
            (patch[field] || []).filter(v => !(helpers.config[field] || []).includes(v)));
          return h('div', { className:'pa24-note' },
            h('strong', null, L('需本人开放工作区能力', 'Workspace access needed'), ' · ', added.join(' / ')),
            h(ConfigurationImpact, { impact }),
            h('p', null, L('只授权上列能力。完成后请重新预览定时任务。', 'This grants the listed capabilities. Review the schedule again afterwards.')),
            error && h('p', { role:'alert' }, error),
            deskButton(L('确认授权', 'Confirm access'), confirm, { disabled:helpers.offline || busy || !impact.ready || impact.data?.pendingSavedChanges,
              'data-testid':'studio-grant' }));
        }
        function ApplicationAccess({ helpers, preview, onSaved }) {
          const trial = preview.purpose === 'trial';
          const label = domain => domain === 'calendar' ? L('日程','Calendar') : L('待办','Tasks');
          const reason = gap => L(gap.text, gap.textEn || ({
            unpublished:'Save this app before scheduling.',
            otherApps:'Enabling business skills would also restore other registered apps. Check the enabled apps in Settings.',
            grant:'Review and allow the required capabilities first.',
            scope:'The schedule would read different sources. Check the sources and preview again.',
            connection:'Check your account, sources and delivery permissions before scheduling.',
          })[gap.code]);
          return h('div',{ 'data-testid':'application-access' },
            preview.authorization && h(PlanAuthorization,{value:{authorization:preview.authorization,sourceLabels:preview.sourceLabels}, config:helpers.config}),
            !preview.authorization && (preview.permissions || []).map(({domain,name,nameEn},i) => h('p',{key:i},
              trial ? L('只读','Read only') : L('所需资料','Requested data'),' · ',label(domain),name && ' · ' + L(name,nameEn || name))),
            (preview.missing || []).map((gap,i) => h('p',{key:i,className:'pa24-error'},reason(gap))),
            preview.grant && h(StudioGrant, { helpers, patch:preview.grant, onSaved }));
        }
        function StudioPreview({ helpers, preview, accept, cancel, disabled }) {
          const trial = preview.purpose === 'trial';
          return h('section', { className:'pa24-card', 'data-testid':'studio-preview' },
            h('h3', null, trial ? L('核对本次试运行','Review trial') : L('核对定时任务','Review schedule')),
            h('p', null, trial ? L('只读试运行。结果留在工作区，不修改资料或对外发送。', 'Read-only trial. Results remain local. Nothing is changed or sent.')
              : L('确认后按下面的时间执行，不立即发送。', 'Runs at the scheduled time after confirmation. No immediate delivery.')),
            h('p', null, preview.versionId, ' · ', preview.timeZone,
              preview.firstAt && ' · ' + L('首次 ', 'First ') + date(preview.firstAt, preview.timeZone)),
            h('p', null, trialCountLabel(preview.trialCount),
              preview.usesModel && L(' · 会使用模型，按实际用量计费，受预算限制。', ' · Model usage may incur charges and is subject to budget limits.')),
            h(ApplicationAccess, { helpers, preview, onSaved:cancel }),
            h('div', { className:'pa24-row' },
              !trial && preview.missing?.length > 0 && deskButton(L('检查账号与授权', 'Review account access'),
                () => helpers.openApps(scheduleAccount(preview.schedule)), { 'data-testid':'studio-access' }),
              preview.existingPlanId ? deskButton(L('打开原计划', 'Open existing schedule'), () => helpers.openPlan(preview.existingPlanId))
              : deskButton(trial ? L('确认试运行','Start trial') : L('确认启用定时','Enable schedule'), accept,
                { disabled: disabled || !trial && (!!preview.grant || !!preview.missing?.length), 'data-testid':'studio-confirm' }),
              deskButton(L('返回修改','Back to editing'), cancel, { disabled:helpers.sending }),
              deskButton(L('返回页头','Back to navigation'), () => document.querySelector('.pa24-app-nav [aria-pressed="true"]')?.focus(),
                {className:'pa24-quiet','data-testid':'studio-nav'})));
        }
        function StudioRun({ helpers, id }) {
          const binding = helpers.state.workspaceBinding;
          const [record, setRecord] = React.useState(null), [problem, setProblem] = React.useState('');
          React.useEffect(() => {
            if (helpers.offline) return;
            const abort = new AbortController();
            let timer;
            const poll = async () => {
              try {
                const value = await rpc('skills.run', { workspaceBinding:binding, runId:id }, abort.signal);
                if (abort.signal.aborted || value.workspaceBinding !== binding || value.run.id !== id) return;
                setRecord(value.run); setProblem('');
                if (['completed','failed','stopped','timed_out','needs_reconciliation'].includes(value.run.status)) return;
              } catch (e) { if (!abort.signal.aborted) setProblem(technicalText(e.message)); }
              if (!abort.signal.aborted) timer = setTimeout(poll, 2500);
            };
            void poll();
            return () => { clearTimeout(timer); abort.abort(); };
          }, [binding, id, helpers.offline]);
          return h('section', { className:'pa24-card', 'data-testid':'studio-result' },
            h('h3', null, L('试运行结果', 'Trial result')),
            h('div', { role:'status' }, problem || (record ? skillProgress(record)
              : L('正在核对执行记录…','Reading execution record…'))),
            record?.result && h('pre', { className:'pa24-json' }, skillResult(record)),
            deskButton(L('查看运行与停止操作','Run details and stop controls'), () => helpers.openRuns({ range:'all' }, { id, skillId:record?.skill_id, createdAt:record?.created_at, source:'trial', title:L('试运行','Trial') })));
        }

        function SkillEditor({ helpers, model, edit, run, view }) {
          const { app, preview, busy } = view, { draft, schedule, builtin } = app;
          if (app.desktopId) {
            const item = helpers.desktop?.items.find(row => row.kind === 'brief' && row.id === app.desktopId);
            return h('section', { className:'pa24-studio', 'data-testid':'studio-editor' },
              item ? h(MorningPreview,{ helpers, key:item.id, item })
                : h('p',{role:'alert'},L('找不到原晨报草稿，请回到交办核对。','The original briefing draft is unavailable. Check your request.')));
          }
          const binding = helpers.state.workspaceBinding, disabled = helpers.offline || busy;
          const change = patch => edit({ ...app, draft: { ...draft, ...patch } }, true);
          const setSchedule = value => edit({ ...app, schedule:value,
            ...(!value && schedule && { draft:{...draft, scheduleDefaults:schedule} }) }, !value);
          const field = (name, label, lines = 0) => h('label', null, label,
            h(lines ? 'textarea' : 'input', { rows:lines || undefined, value:draft[name], 'data-testid':'studio-' + name,
              onChange: e => change({ [name]:e.target.value }) }));
          const button = (key, text, fn, blocked = false) => deskButton(text, () => run(fn),
            { 'data-testid':'studio-' + key, disabled:disabled || blocked });
          const send = (op, values) => rpc('action', { type:'app.change', workspaceBinding:binding, op, ...values });
          const persisted = !view.dirty && !!app.id;
          const published = builtin || persisted && app.activeVersion === app.versionId;
          const save = async () => {
            const saved = await send('save', { requestId:view.changeId, id:app.id, expectedRevision:app.revision,
              copyFrom:app.copyFrom, draft, schedule });
            model.update({ app:saved, dirty:false, scheduleDirty:false, preview:null, tick:(view.tick || 0)+1, changeId:crypto.randomUUID(),
              note:L('草稿已保存，可以重新打开。','Draft saved. You can reopen it.') });
            return saved;
          };
          const review = async purpose => {
            const current = persisted && (builtin || !view.scheduleDirty || purpose === 'enable') ? app : await save();
            const args = { id:current.id, versionId:current.versionId, purpose, ...(purpose === 'enable' && { schedule }) };
            const value = await rpc('apps.preview', { workspaceBinding:binding, ...args });
            model.update({ preview:{ ...value, args, requestId:crypto.randomUUID() } });
          };
          const accept = async () => {
            const { args, requestId, fingerprint, purpose } = preview;
            const result = await send(purpose, { ...args, requestId, fingerprint, confirm:true });
            model.update({ preview:null, tick:(view.tick || 0)+1, runId:result.run?.id, planId:result.plan?.id,
              note: result.plan ? L('已核对定时任务。没有立即外发。','Schedule confirmed. No immediate delivery.')
                : L('试运行已登记。','Trial recorded.') });
          };
          const publish = async () => {
            const saved = await send('publish', { requestId:view.changeId, id:app.id, versionId:app.versionId,
              expectedRevision:app.revision, fingerprint:app.fingerprint, confirm:true });
            model.update({ app:saved, changeId:crypto.randomUUID(), tick:(view.tick || 0)+1, preview:null,
              note:L('应用已保存。定时仍需单独确认。','App saved. Scheduling needs separate confirmation.') });
          };
          return h('section', { className:'pa24-studio', 'data-testid':'studio-editor' },
            h('div', { className:'pa24-row pa24-between' },
              h('h3', null, builtin ? L('工作晨报','Morning brief') : draft.title),
              h('span', { className:'pa24-meta' }, builtin ? L('内置应用','Built in') : view.dirty ? L('尚未保存','Unsaved')
                : published ? L('已保存为应用','Saved app') : L('草稿','Draft'))),
            builtin ? h('div', { className:'pa24-note' },
              h('p', null, L('核对日程、到期待办和有记录的昨日进展，按优先级整理今天的安排。',
                'Review the calendar, due tasks and recorded progress, then prioritize today’s work.')),
              h('p', null, L('缺少的资料会单独说明。内置版本只读，修改请先制作个人副本。',
                'Missing sources are identified. Create a personal copy to customize this read-only app.')),
              button('copy',L('定制个人副本','Customize a copy'),async () => {
                const copy = await rpc('apps.compose',{ workspaceBinding:binding, copyFrom:app.id });
                model.update({ runId:null,planId:null }); edit(copy,true);
              }))
            : h('fieldset', { disabled:busy, className:'pa24-app-fields' },
              h('legend', null, L('应用说明','Application instructions')),
              field('title',L('应用名称','Name')), field('goal',L('目标','Goal'),2),
              h('div', { className:'pa24-row' },
                h('label', null, L('资料周期','Period'), h('select', { value:draft.period, onChange:e => change({period:e.target.value}) },
                  h('option', { value:'day' }, L('当天','Current day')), h('option', { value:'week' }, L('本周','Current week')))),
                ['calendar','todo'].map(source => h('label', { key:source },
                  h('input', { type:'checkbox', checked:draft.sources.includes(source), 'data-testid':'studio-source-' + source,
                    onChange:e => change({ sources:e.target.checked ? [...draft.sources, source] : draft.sources.filter(v => v !== source) }) }),
                  source === 'calendar' ? L('只读日程','Read calendar') : L('只读待办','Read tasks')))),
              field('steps',L('办理步骤','Steps'),3), field('output',L('输出和完成标准','Output and completion criteria'),3)),
            h('details', null, h('summary', null,'SKILL.md'),
              view.dirty && !view.checked ? button('render',L('核对最新内容','Check updated text'),async () => {
                const value = await rpc('apps.compose',{ workspaceBinding:binding,draft,schedule });
                model.update({ checked:value.markdown });
              }) : h('pre', { className:'pa24-json' }, view.checked || app.markdown)),
            !builtin && h(SkillSchedule, { schedule, defaults:draft.scheduleDefaults, change:setSchedule, disabled:busy, tz:helpers.tz, defaultChannel:helpers.config.preferences?.notify ?? 'none' }),
            h('div', { className:'pa24-row' },
              !builtin && button('save',L('只存草稿','Save draft'),save, persisted && !view.scheduleDirty),
              button('try', persisted ? L('预览试运行','Review trial') : L('存草稿并预览试运行','Save draft and review trial'), () => review('trial')),
              !builtin && !published && button('publish',L('确认保存为应用','Save as app'),publish,!persisted || view.scheduleDirty),
              !builtin && schedule && button('schedule',L('预览启用定时','Review schedule'), () => review('enable'),!published),
              app.id && deskButton(L('查看任务与运行','Tasks and runs'), () => helpers.openTaskCenter(app.id))),
            !published && h('p', { className:'pa24-meta' },
              L('启用定时前，先保存草稿并确认保存为应用。','Save the draft and confirm the app before scheduling it.')),
            preview && h(StudioPreview, { helpers, preview, accept:() => run(accept), disabled, cancel:() => model.update({preview:null}) }),
            view.planId && deskButton(L('查看原任务','View schedule'), () => helpers.openPlan(view.planId)),
            view.runId && h(StudioRun, { helpers, key:view.runId, id:view.runId }),
            builtin && h(MorningPreview, { helpers }));
        }

        const belongsToSkill = (run,id) => !id || run.skill_id === id || 'managed:' + run.skill_id === id;
        function ApplicationCard({ helpers, entry, open, disabled, selected }) {
          const morning = entry.id === morningSkillId, editable = morning || entry.applicationEditor;
          const { overview } = helpers;
          const counts = overview?.counts?.find(r => r.skill_id === entry.id);
          const active = overview?.active?.filter(run => belongsToSkill(run,entry.id));
          const name = morning ? L('工作晨报','Morning brief') : entry.name;
          const scope = morning ? L('只读日程、到期待办和昨日进展，整理今天的安排。','Summarize events, due tasks and yesterday’s progress.')
            : entry.applicationSources?.length ? L('只读','Read only') + ' · ' + entry.applicationSources.map(source =>
              source === 'calendar' ? L('日程','Calendar') : L('待办','Tasks')).join(' · ') : entry.description || entry.name;
          const kind = entry.source === 'managed' || entry.applicationEditor ? L('个人','Personal')
            : morning || entry.id.startsWith('builtin:') ? L('内置','Built in') : L('已安装','Installed');
          const detail = () => editable ? open({id:entry.id}) : helpers.openCard('skills',null,{skillId:entry.id});
          return h('article',{className:'pa24-app-entry','data-testid':'app-card-' + entry.id},
            h('button',{type:'button',disabled,'aria-pressed':selected,'data-testid':morning?'studio-morning':undefined,onClick:detail},
              tile(morning?'sunrise':'blocks',morning?'amber':'blue'),name),
            h('div',{className:'pa24-row'},badge(kind,morning?'amber':'blue'),
              (entry.unpublished || entry.managedStatus === 'draft') && badge(L('草稿','Draft'),'neutral'),
              entry.managedStatus === 'disabled' && badge(L('已停用','Disabled'),'amber'),
              entry.status === 'error' && badge(L('需要修复','Needs repair'),'danger')),
            h('p',{className:'pa24-muted'},scope),
            h('small',null,active && overview.counts
              ? L('定时已启用 ','Enabled ') + (counts?.enabled ?? 0) + L(' 项 · 正在运行 ',' · Running ') + active.length
                + (counts?.blocked ? L(' · 受阻 ',' · Blocked ') + counts.blocked : '')
              : L('定时和运行状态待核对','Schedule and run status unknown')),
            h('div',{className:'pa24-row'},
              editable && deskButton(L('试运行','Try'),() => open({id:entry.id},'trial'),{disabled,'data-testid':'app-try-' + entry.id}),
              editable && deskButton(L('设置定时','Schedule'),() => open({id:entry.id},'schedule'),{disabled,'data-testid':'app-schedule-' + entry.id}),
              !editable && deskButton(L('查看详情','View details'),detail,{disabled}),
              deskButton(L('任务与运行','Tasks and runs'),() => helpers.openTaskCenter(entry.id),{className:'pa24-quiet','data-testid':'app-tasks-' + entry.id})));
        }
        function SkillLibrary({ helpers, model, view }) {
          const binding = helpers.state.workspaceBinding;
          const [catalog,reload] = useRpc('skills.catalog',{workspaceBinding:binding},[binding,view.tick]);
          const query = view.query || '', search = value => model.update({query:value});
          const entries = catalog.data?.workspaceBinding === binding ? catalog.data.entries : [];
          const run = async fn => {
            if (model.getSnapshot().busy || helpers.offline) return;
            model.update({busy:true,error:'',note:''});
            try { await fn(); }
            catch (err) { model.update({error:technicalText(err.originalMessage || err.message)}); }
            finally { model.update({busy:false}); }
          };
          const edit = (app, dirty) => model.update({ app, dirty:view.dirty || dirty, scheduleDirty:true, preview:null,
            checked:null, error:'', note:'', runId:null, planId:null, changeId:crypto.randomUUID() });
          const open = (args, purpose) => run(async () => {
            if ((view.dirty || view.scheduleDirty) && !window.confirm(L('切换会放弃尚未保存的修改，继续吗？','Discard unsaved edits and switch?'))) return;
            const app = await rpc('apps.compose', { workspaceBinding:binding,...args });
            if (app.oneOff) { model.update({ note:L('这是一次性交办，已放回输入框，请核对后交办。','Review this one-time request in the composer.') });
              helpers.compose(args.text); return; }
            let preview = null;
            if (purpose === 'trial') {
              const trial = { id:app.id, versionId:app.versionId, purpose };
              const value = await rpc('apps.preview',{workspaceBinding:binding,...trial});
              preview = {...value,args:trial,requestId:crypto.randomUUID()};
            }
            model.update({ app, preview, checked:null, request:args.text || '', dirty:!app.id, scheduleDirty:false, runId:null, planId:null, changeId:crypto.randomUUID() });
            setTimeout(() => {
              const target = document.querySelector(purpose === 'trial' ? '[data-testid="studio-preview"]' :
                purpose === 'schedule' ? '[data-testid="studio-editor"] [data-testid="studio-time"],[data-testid="studio-editor"] [data-testid="morning-preview"]' :
                '[data-testid="studio-editor"]');
              if (target) {
                if (target.tagName === 'SECTION') target.tabIndex = -1;
                target.focus({preventScroll:true}); target.scrollIntoView({block:'nearest'});
              }
            },0);
          });
          const request = view.request || '';
          const rank = entry => entry.id === morningSkillId ? 0 : entry.applicationEditor ? 1 : 2;
          const visible = entries.filter(entry => entry.type !== 'persona' && entry.type !== 'setup').filter(entry => [entry.name,entry.description,entry.id,entry.id === morningSkillId ? L('工作晨报','Morning brief') : '']
            .join(' ').toLowerCase().includes(query.toLowerCase())).sort((a,b) => rank(a) - rank(b));
          const disabled = helpers.offline || view.busy;
          const cards = entries => h('div',{className:'pa24-app-grid'},entries.map(entry =>
            h(ApplicationCard,{key:entry.id,entry,helpers,open,disabled,selected:view.app?.id === entry.id})));
          const apps = visible.filter(entry => rank(entry) < 2);
          const other = visible.filter(entry => rank(entry) === 2);
          return h('section', { className:'pa24-app-library', 'data-testid':'skill-library' },
            h('div', { className:'pa24-row pa24-between' }, h('h2', { id:'desk-title' }, L('应用列表','Apps')),
              h('div',{className:'pa24-row'},
                deskButton(L('新建 Skill','New Skill'),() => document.querySelector('[data-testid="studio-request"]')?.focus(),{'data-testid':'studio-new'}),
                deskButton(L('账号与授权','Accounts and permissions'),() => helpers.openApps(),{'data-testid':'nav-accounts'}),
                deskButton(L('管理 Skill 文件与版本','Manage files and versions'), () => helpers.openCard('skills')))),
            h('div', { className:'pa24-desk-box' },
              h('h3',null,icon('spark'),' ',L('让24私助开发一个 Skill','Ask 24PA to create a Skill')),
              h('label', null, L('想让24私助长期帮你做什么？','What would you like 24PA to do regularly?'),
                h('textarea', { 'data-testid':'studio-request', rows:2, maxLength:4000, value:request, placeholder:reportExample(),
                  onChange:e => model.update({request:e.target.value}), disabled:view.busy })),
              h('div', { className:'pa24-row' },
                deskButton(L('填入周报例句','Try a weekly report'), () => model.update({request:reportExample()}), { 'data-testid':'studio-example', disabled:view.busy }),
                deskButton(L('生成 Skill 草稿','Draft a skill'), () => open({text:request.trim()}),
                  { 'data-testid':'studio-compose',className:'pa24-primary',disabled:disabled || !request.trim() }))),
            view.error && h('p', { role:'alert',className:'pa24-error' },view.error),
            (view.note || view.busy) && h('p',{role:'status',className:'pa24-note'},view.busy ? L('正在核对…','Checking…') : view.note),
            h('div',{className:view.app ? 'pa24-app-columns' : ''},
              h('section',{ className:'pa24-catalog' },
                h('h3',null,query ? L('搜索结果','Search results') : L('我的应用','My apps'),' · ',query ? visible.length : apps.length),
                h('label', null, L('查找应用','Search apps'), h('input',{type:'search','data-testid':'studio-search',value:query,onChange:e=>search(e.target.value)})),
                catalog.status === 'loading' ? h('p',{role:'status'},L('读取应用中…','Loading apps…'))
                  : catalog.error ? h('div',{role:'alert'},catalog.error,deskButton(L('重试','Retry'),reload,{'data-testid':'studio-retry'}))
                  : !visible.length ? h('p',null,L('没有匹配的应用。','No matching apps.'))
                  : query || !apps.length ? cards(visible) : h(React.Fragment,null,cards(apps),
                    other.length > 0 && h('details',null,h('summary',null,L('其他已安装的 Skill','Other installed Skills'),' · ',other.length),cards(other)))),
              view.app && h(SkillEditor,{helpers,model,view,run,edit,key:view.app.id || 'new'})));
        }

        function ActiveRuns({ helpers, skillId }) {
          const { overview, tz, offline, refresh, state } = helpers;
          const active = overview?.active?.filter(run => belongsToSkill(run,skillId));
          const [confirmation, confirm] = React.useState(null);
          const [failure, report] = React.useState(''), [busy, wait] = React.useState(false);
          const stopping = React.useRef(false);
          const stop = async id => {
            if (stopping.current || offline || id !== confirmation) return;
            stopping.current = true; wait(true); report(''); confirm(null);
            try {
              await rpc('action',{type:'skill.run',op:'stop',runId:id,workspaceBinding:state.workspaceBinding});
              await refresh();
            } catch (err) { report(technicalText(err.originalMessage || err.message)); }
            finally { stopping.current = false; wait(false); }
          };
          return h('section',{className:'pa24-desk-box','data-testid':'task-active'},
            h('h3',null,icon('pulse'),' ',L('正在运行','Running'),active && ' · ' + active.length),
            (failure || overview?.error || offline) && h('p',{role:'alert'},failure || L('暂时无法核对运行状态，请刷新。','Run status unavailable. Refresh to retry.')),
            !active && !offline && !overview?.error && h('p',{role:'status'},L('正在读取…','Checking runs…')),
            active?.length === 0 && h('p',{className:'pa24-muted'},L('当前没有在途运行。可从应用列表试运行，或在下方核对下次计划。','No active runs. Try an app or review its next schedule below.')),
            active?.map(row => h('article',{key:row.id,className:'pa24-desk-item','data-testid':'task-run-'+row.id},
              h('div',{className:'pa24-row'},
                h('strong',null,row.skill_id === morningSkillId ? L('工作晨报','Morning brief') : row.name || row.skill_id),badge(runStatusLabel(row.status),'blue','pulse'),
                h('span',{className:'pa24-meta'},date(row.created_at,tz)),
                row.plan_id ? deskButton(row.plan_title || row.plan_id,() => helpers.openPlan(row.plan_id)) :
                  row.trial ? L('试运行','Trial') : L('手动运行','Manual'),
                deskButton(L('查看运行','View run'),() => helpers.openRuns({kind:'runs',range:'all'},
                  {id:row.id,skillId:row.skill_id,title:row.name,createdAt:row.created_at})),
                !['timed_out','stopping'].includes(row.status) && deskButton(L('停止本次','Stop run'),() => confirm(row.id),
                  {disabled:busy || offline,'data-testid':'task-stop-'+row.id})),
              confirmation === row.id && h('div',{className:'pa24-row'},
                L('仅停止本次，不暂停以后的计划。已发出的请求可能仍有回执。','Stops this run only. Future schedules stay active. Pending receipts can still arrive.'),
                deskButton(L('确认停止','Confirm stop'),() => stop(row.id),{'data-testid':'task-stop-confirm-'+row.id,disabled:busy || offline}),
                deskButton(L('取消','Cancel'),() => confirm(null))))));
        }
        function TaskCenter({ helpers, view }) {
          const binding = helpers.state.workspaceBinding, skillId = view.skillId || '';
          const [catalog] = useRpc('skills.catalog',{workspaceBinding:binding},[binding,view.tick]);
          const entries = catalog.data?.entries || [];
          const scoped = { ...helpers, appFilter:skillId };
          return h('section', { 'data-testid':'task-center',className:'pa24-app-library' },
            h('div',{className:'pa24-row pa24-between'},
              h('h2',{id:'desk-title'},L('任务与运行','Tasks and runs')),
              h('div',{className:'pa24-row'},
                deskButton(L('跳到运行记录','Jump to history'),() => document.querySelector('[data-testid="task-runs"]')?.focus(),{className:'pa24-quiet'}),
                h('label',null,L('应用','App'),h('select',{value:skillId,'data-testid':'task-skill',
                  onChange:e => helpers.openTaskCenter(e.target.value)},
                  h('option',{value:''},L('全部应用','All apps')),
                  skillId && !entries.some(row => row.id === skillId) && h('option',{value:skillId},skillId),
                  entries.map(entry=>h('option',{key:entry.id,value:entry.id},entry.id === morningSkillId ? L('工作晨报','Morning brief') : entry.name)))),
                skillId && deskButton(L('清除筛选','Clear filter'),() => helpers.openTaskCenter()),
                deskButton(L('返回应用列表','Back to apps'),() => helpers.switchPage('apps')))),
            catalog.error && h('p',{role:'alert'},catalog.error),
            h(ActiveRuns,{helpers,skillId,key:skillId}),
            h('section',{'data-testid':'task-plans'},h(TaskPlansDetail,scoped)),
            h('section',{'data-testid':'task-runs',tabIndex:-1},h(RunHistoryDetail,scoped)));
        }

        const deskExamples = () => [
          [L('完整接入','Full setup'),L('帮我接入飞书、企业微信和个人微信。日程和待办用企业微信，工作日早上八点把晨报发到飞书。',
            'Connect Feishu, WeCom and WeChat. Use WeCom for my calendar and tasks, and send a morning brief to Feishu at 8 am on weekdays.')],
          [L('只查企微日程','WeCom calendar'),L('只帮我查今天的企微日程，不接飞书。','Only check my WeCom calendar today, without Feishu.')],
          [L('只用飞书','Feishu only'),L('用飞书查日程和待办，每天早上八点把晨报发到飞书。','Check my Feishu calendar and tasks. Send a morning brief to Feishu at 8 am daily.')],
          [L('含语音和资料','Voice and files'),L('帮我接入飞书、企业微信、个人微信、听记和腾讯文档。日程和待办用企微，每天早上八点把语音晨报发到飞书。',
            'Connect Feishu, WeCom, WeChat, meeting notes and Tencent Docs. Use WeCom for my calendar and tasks. Send a voice morning brief to Feishu at 8 am daily.')],
        ];
        function MorningStarter({ helpers }) {
          const { overview, switchPage } = helpers;
          const counts = overview?.counts?.find(r => r.skill_id === morningSkillId);
          const hint = !overview?.counts ? L('定时状态待核对','Checking schedule status') : counts?.total
            ? L('定时 ' + counts.total + ' 项，已启用 ' + counts.enabled + ' 项','Schedules ' + counts.total + ' · Enabled ' + counts.enabled)
              + (counts.blocked ? L('，受阻 ',' · Blocked ') + counts.blocked : '')
            : L('已添加到应用列表，定时运行需要你确认。','Ready to try. Scheduling requires your confirmation.');
          return h('section',{className:'pa24-row pa24-starter','data-testid':'desktop-morning'},
            tile('sunrise','amber'),h('div',{style:{flex:'1 1 176px'}},
              h('strong',null,L('工作晨报','Morning brief')),' ',badge(L('内置 Skill','Built-in Skill'),'amber'),
              h('p',{className:'pa24-meta'},hint)),
            deskButton([icon('grid',{key:'i',width:16,height:16}),L('应用列表','Apps')],() => switchPage('apps'),{'data-testid':'desktop-apps'}),
            deskButton([icon('plus',{key:'i',width:16,height:16}),L('新建 Skill','New Skill')],() => {
              switchPage('apps');
              setTimeout(() => document.querySelector('[data-testid="studio-request"]')?.focus(),0);
            },{className:'pa24-quiet','data-testid':'desktop-new'}));
        }
        function WorkspaceStatus({ helpers }) {
          const { workspace, openPreferences, showManual, session } = helpers;
          return h('section',{className:'pa24-desk-column','data-testid':'desktop-status'},
            h('h3',null,L('安装结果','Installation')),
            h('div',{className:'pa24-row'},icon('check'),L('24私助已加载','24PA loaded')),
            h('div',null,h('strong',null,L('本地工作区','Local workspace'),' · SQLite'),
              h('p',{className:'pa24-meta'},workspace.path),
              h('p',{className:'pa24-meta'},dayText(new Date(),helpers.tz || 'Asia/Shanghai'),' · ',helpers.tz,
                workspace.config?.mode === 'demo' && L(' · 体验模式，本机保存',' · Demo, saved locally'))),
            h('h3',null,L('查看与调整','View & adjust')),
            deskButton(L('来源与通知','Sources & notices'),() => openPreferences('source'),{'data-testid':'desktop-source'}),
            deskButton(L('模型与预算','Models & budget'),() => openPreferences('model'),{'data-testid':'desktop-model'}),
            deskButton(L('查看与调整','View & adjust'),showManual,{'data-testid':'desktop-manual'}),
            h(DesktopReview, {review:session.review,openSession:session.openSession}));
        }

        function DesktopWorkspace({ helpers }) {
          const { text, input, setText, session, offline, desktop, state, extra, config } = helpers;
          const selection = planRowState(helpers.planStates,'goal-view:'+state.workspaceBinding,{});
          const {chosen,selected} = React.useSyncExternalStore(selection.subscribe,selection.getSnapshot);
          const choose = chosen => selection.update({chosen});
          const setSelected = selected => selection.update({selected});
          const inspect = id => {
            setSelected(id);
            setTimeout(() => document.getElementById('pa24-active-goal')?.focus(),0);
          };
          // Keep an open scoped confirmation mounted across passive refreshes.
          // useApplicationLinks rejects a changed workspace or config version.
          const links = useApplicationLinks(helpers,true);
          const [delivery, setDelivery] = React.useState(null);
          const steps = requestedSteps(helpers, chosen, links.data, delivery);
          const returnCheck = React.useRef(null);
          returnCheck.current = () => { if (!offline && !document.hidden) { links.reload(); void helpers.observe(); } };
          React.useEffect(() => {
            if (!steps.length) return;
            const refresh = () => returnCheck.current();
            window.addEventListener('focus',refresh);
            document.addEventListener('visibilitychange',refresh);
            return () => {
              window.removeEventListener('focus',refresh);
              document.removeEventListener('visibilitychange',refresh);
            };
          },[steps.length]);
          const preview = desktop?.goalPreview;
          const finishPreview = async (op, edit) => {
            if (!preview || !await helpers.change(op, { requestId:preview.requestId, expectedRevision:preview.revision,
              ...(op === 'goal_save' && {confirm:true,text:preview.text,timeZone:preview.timeZone}) })) return;
            if (edit) setText(preview.text);
            else if (text.trim() === preview.text) setText('');
            const goal = op === 'goal_save' && preview.steps.find(goalMember);
            if (goal) { choose(goal.sourceId); setSelected(null); }
            setTimeout(() => (goal ? document.getElementById('pa24-active-goal') : input.current)?.focus(),0);
          };
          const [problem, setProblem] = React.useState('');
          const sending = React.useRef(false), log = React.useRef(null);
          const { calendar, todos, runs, review } = homeData(extra);
          const last = session.messages.at(-1);
          const local = (desktop?.items || []).filter(i => !i.workId && !i.planId && !i.done && ['event', 'todo', 'brief'].includes(i.kind))
            .sort((a, b) => ((a.date || '') + a.time).localeCompare((b.date || '') + b.time));
          React.useEffect(() => {
            if (log.current) log.current.scrollTop = log.current.scrollHeight;
          }, [last?.id, last?.text]);
          const submit = async () => {
            if (!text.trim() || sending.current || session.busy || offline) return;
            if (preview) return;
            sending.current = true; setProblem('');
            try {
              if (!desktop || helpers.sending) return;
              const result = await helpers.change('goal_preview',{ text:text.trim() });
              if (!result) return;
              if (result.steps.length) {
                setTimeout(() => document.querySelector('[data-testid="goal-preview"]')?.focus(),0);
                return;
              }
              if (result.cancelled) { setText(''); return; }
              if (result.clarification) {
                setProblem(result.clarification === 'sources'
                  ? L('个人应用目前只能读取日程和待办。请核对要使用的资料。','Personal apps can only use calendars and tasks. Please check your sources.')
                  : result.clarification === 'platform'
                  ? L('个人应用暂不支持按平台筛选同一类资料。','Personal apps cannot filter one source type by platform.')
                  : L('请说明要办理的事项和范围，也可以从「查看与调整」手动办理。','Clarify your request and its scope or use View and adjust.'));
                return;
              }
              if (result.personalSkill) {
                if (await helpers.draftApp(text.trim(),result.application)) setText('');
                return;
              }
              const response = await session.send(text.trim());
              if (response.ok) {
                if (deskInputs.get(state.workspaceBinding) === text) setText('');
                void helpers.observe();
              } else setProblem(response.error);
            } catch (err) { setProblem(err.message); }
            finally { sending.current = false; input.current?.focus(); }
          };
          const examples = deskExamples();
          const pending = session.review.records.some(row => !row.result && row.approval === 'pending');
          return h('div', { className: 'pa24-desk' },
            h('div', { className: 'pa24-desk-column pa24-desk-body' },
              h('section', { className: 'pa24-desk-column pa24-desk-intro' },
                !preview && steps.length > 0 && h('h2',{id:'desk-title'},config.preferences?.name && config.preferences.name + L('，',', '),L('接着办理','Continue your request')),
                !preview && !steps.length && h('div',null,
                  h('div',{className:'pa24-row pa24-desk-sub'},icon('spark',{width:16,height:16}),
                    L('安装完成 · 工作区已准备好','Installed · Workspace ready')),
                  h('h2',{id:'desk-title'},L('你好','Hello'),config.preferences?.name && L('，',', ') + config.preferences.name,
                    L('。想先办什么？','. What shall we do first?')),
                  h('p',{className:'pa24-muted'},L('你可以交代一次性的事，也可以说「帮我做一个每周五发到飞书的周报 Skill」。',
                    'Ask once or say “Make a Skill that sends my weekly report to Feishu every Friday.”'))),
                !preview && last && !steps.length && h('div', { ref: log, className: 'pa24-desk-log', role: 'log', tabIndex: 0, 'aria-label': L('本地会话', 'Local session') },
                  session.messages.map(row => h('article', { key: row.id, 'data-role': row.role },
                    h('div', { className: 'pa24-meta' }, row.role === 'user' ? L('我', 'Me') : t('title')), row.text))),
                pending && h('div', { className: 'pa24-desk-tip' }, deskButton(L('有工具等待你审批', 'Review a pending tool'), session.openSession)),
                h(DesktopChoice, { helpers }),
                preview && h(GoalPreview,{helpers,preview,data:links.data,commit:() => finishPreview('goal_save'),cancel:edit => finishPreview('goal_cancel',edit)}),
                !preview && steps.length > 0 && h(CurrentGoal,{helpers,steps,selected,inspect,links,setDelivery}),
                !preview && steps.length > 0 && last && h('details',null,h('summary',null,L('本地会话','Local session')),
                  h('div',{ref:log,className:'pa24-desk-log',role:'log'},session.messages.map(row => h('article',{key:row.id,'data-role':row.role},row.text)))),
                !preview && h('div', { className: 'pa24-desk-compose' },
                  h('div',{className:'pa24-row pa24-desk-examples'},examples.map(([name,example],index) =>
                    deskButton(name,() => { setText(example); input.current?.focus(); },
                      { key:name,title:example,'aria-pressed':example === text,'data-testid':'desktop-example-' + index }))),
                  h('textarea', { ref: input, readOnly:helpers.sending, rows:4, value: text, 'data-testid': 'desktop-compose', maxLength: 8000,
                    'aria-label': L('一句话交办', 'Delegate'), placeholder: L('可以一次说几件事，比如接入飞书、设晨报、安排两场会议…', 'Tell me about one or more tasks…'),
                    onChange: e => setText(e.target.value),
                    onKeyDown: e => {
                      if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
                      e.preventDefault(); void submit();
                    } }),
                  h('div', { className: 'pa24-row pa24-between' },
                    h('span', { className: 'pa24-meta' }, L('Enter 交办 · Shift + Enter 换行', 'Enter to send · Shift + Enter for a new line')),
                    deskButton(session.busy ? L('正在交办…', 'Sending…') : L('交给24私助', 'Delegate to 24PA'), submit,
                      { className: 'pa24-primary', 'data-testid': 'desktop-send', disabled: !desktop || helpers.sending || offline || !text.trim() || session.busy }))),
                !preview && h(MorningStarter,{helpers}),
                h('div', { className:'pa24-row pa24-subnav' },
                  helpers.button('folder',L('先使用本地功能','Start locally'),() => helpers.openManual('agenda',null,'agenda')),
                  helpers.button('grid',L('自己接入账号','Connect accounts'),() => helpers.openApps(),{'data-testid':'nav-accounts'}),
                  helpers.button('chat',L('普通对话','Open chat'),helpers.openRobot,{'data-testid':'desktop-chat',disabled:offline || helpers.busy})),
                (problem || session.error) && h('div', { role: 'alert', className: 'pa24-desk-tip' }, problem || session.error,
                  deskButton(L('核对原会话', 'Check session'), session.openSession, { disabled: offline }))),
              h(DesktopDrafts, { helpers, kinds: ['event', 'todo', 'brief', 'note'], compact: true })),
            h('aside', { className: 'pa24-desk-column pa24-desk-rail' },
              !preview && steps.length > 0 && h(GoalProgress,{helpers,steps,selected,inspect,select:id => {choose(id); inspect(null);}}),
              h(WorkspaceStatus, {helpers}),
              h('section', { className: 'pa24-desk-box','data-testid':'desktop-agenda' },
                h('div', { className: 'pa24-row pa24-between' }, h('h2', null, L('我的安排', 'My agenda')),
                  deskButton(L('查看全部', 'See all'), () => helpers.openManual('agenda', null, 'agenda'))),
                h('div', { className: 'pa24-row' },
                  deskButton(L('平台今日日程 ', 'Today on calendar ') + (homeAvailable(calendar, calendar?.count) ?? '—') +
                    (calendar && !calendar.complete && calendar.count ? L(' · 部分', ' · Partial') : ''), () => helpers.openCalendar()),
                  deskButton(L('平台待办 ', 'Platform todos ') + (homeAvailable(todos, todos?.counts.open) ?? '—') +
                    (todos && !todos.complete && todos.counts.open ? L(' · 部分', ' · Partial') : ''), () => helpers.openTodos())),
                (!calendar?.complete || !todos?.complete || !calendar.sources.length || !todos.sources.length) &&
                  h('p', { className: 'pa24-meta' }, L('日程 · ', 'Calendar · '), extra._errors?.calendar || homeCoverage(calendar),
                    L('　待办 · ', '　Todos · '), extra._errors?.todos || homeCoverage(todos)),
                local.length > 0 && h('div', { className: 'pa24-desk-agenda' },
                  h('p', { className: 'pa24-meta' }, L('本地草稿 · ', 'Local drafts · '), local.length),
                  local.slice(0, 5).map(item => deskButton(item.kind === 'brief' ? deskLabel(item) : deskKind(item.kind) + ' · ' + deskLabel(item), () => {
                    const row = document.getElementById('desk-' + item.id);
                    row?.scrollIntoView({ block: 'center' }); row?.querySelector('button')?.focus();
                  }, { key: item.id, className: 'pa24-quiet' }))),
                h('h3', null, L('等你决定', 'Your decisions')),
                h('div', { className: 'pa24-row' },
                  deskButton(L('待审核 ', 'Review ') + (review?.count ?? '—'), () => helpers.openCard('review')),
                  deskButton(L('待补充 ', 'Needs input ') + (runs?.waiting_work ?? '—'), () => helpers.openRuns({}))),
                !desktop && h('p', { className: 'pa24-meta' }, L('正在核对本地记录，可刷新重试。', 'Checking local records. Refresh to retry.'))),
              h(DesktopConnections, { helpers, links, compact: true, activeGoal:steps.length > 0 }),
              h(DesktopPurposes, { helpers })));
        }

        function useRunOverview(binding, offline, tick) {
          const [data, setData] = React.useState(null);
          React.useEffect(() => {
            if (!binding || offline) return;
            let live = true, pending = false;
            const refresh = async () => {
              if (pending) return;
              pending = true;
              try {
                const next = await rpc('skills.runs', { workspaceBinding:binding, overview:true });
                if (live && next.workspaceBinding === binding) setData(next);
              } catch { if (live) setData({ workspaceBinding:binding, error:true }); }
              finally { pending = false; }
            };
            void refresh();
            const timer = setInterval(refresh, 5000);
            return () => { live = false; clearInterval(timer); };
          }, [binding, offline, tick]);
          return !offline && data?.workspaceBinding === binding ? data : null;
        }
        function WorkspaceHeader({ helpers, guiding, page, switchPage, showManual }) {
          const { overview, openTaskCenter, openPreferences, refresh, refreshing } = helpers;
          const count = overview?.active?.length;
          const mark = h('svg', { viewBox:'0 0 36 36', width:32, height:32, 'aria-hidden':true },
            h('rect', { width:36, height:36, rx:11, fill:'#126d59' }),
            h('circle',{ cx:18, cy:18, r:11.8, stroke:'#e3fbdf', fill:'none', strokeWidth:1.7, strokeDasharray:'51 25', strokeLinecap:'round', transform:'rotate(-64 18 18)' }),
            h('path',{ d:'M18 10v9l6 3', stroke:'#fff', strokeWidth:2, fill:'none', strokeLinecap:'round' }),
            h('circle',{ cx:9, cy:10, r:3.5, fill:'#f4ca6f' }));
          return h('header', { className:'pa24-top' },
            h('h1', { className:'pa24-wordmark' }, mark, t('title')),
            !guiding && h('nav', { className:'pa24-app-nav','aria-label':L('工作区','Workspace') },
              [['desk',L('交办','Delegate'),'spark'],['apps',L('应用列表','Apps'),'grid'],['tasks',L('任务与运行','Tasks and runs'),'clock']].map(([key,title,name]) =>
                h('button',{ key,type:'button','aria-pressed':key === page,'data-testid':'nav-' + key,onClick:() => switchPage(key) },
                  icon(name,{width:16,height:16}),title,key === 'tasks' && count > 0 && h('b', { 'data-testid':'nav-count' }, count)))),
            h('span',{ style:{flex:1} }),
            !guiding && helpers.button('history',L('记录','History'),() => openTaskCenter('', 'runs'),{'data-testid':'nav-records'}),
            helpers.button('gear',L('参数设置','Settings'),() => openPreferences(),{'data-testid':'nav-preferences'}),
            !guiding && page !== 'desk' && deskButton(L('查看与调整','View & adjust'),showManual,{'data-testid':'desktop-manual'}),
            !guiding && helpers.button('refresh',L('刷新','Refresh'),refresh,{disabled:refreshing,'data-testid':'desktop-refresh'}));
        }

        function Panel() {
          const [state, setState] = React.useState(null), [connError, setConnError] = React.useState('');
          const [tab, setTab] = React.useState('home'), [detail, setDetail] = React.useState(null), [noticeClosed, setNoticeClosed] = React.useState(false);
          const [detailPreset, setDetailPreset] = React.useState(null);
          // F27: 订阅 locale 快照——语言切换即时重渲染（快照含 revision）。
          React.useSyncExternalStore(cb => ctx.locale.subscribe(cb), () => ctx.locale.getSnapshot());
          const [manage, setManage] = React.useState(false), [hidden, setHidden] = React.useState(readHiddenPrefs());
          const [extraTick, setExtraTick] = React.useState(0);
          const [repairContext, setRepairContext] = React.useState(null);
          const [refreshing, setRefreshing] = React.useState(false), [lastRefreshAt, setLastRefreshAt] = React.useState(null);
          // F34: 管理态 Esc 可退（与「完成」等效）；隐藏动作给一条轻反馈，
          // 说明去哪恢复——不留悬念也不打断（无确认弹窗）。
          const [hideNote, setHideNote] = React.useState('');
          const hideNoteTimer = React.useRef(null);
          const formDirty = React.useRef(false);
          const settingOrigin = React.useRef(null);
          const hubSelection = React.useRef(null);
          React.useLayoutEffect(() => {
            const origin = settingOrigin.current;
            if (!origin) return;
            if (origin.binding !== state?.workspaceBinding || manage) { settingOrigin.current = null; return; }
            if (detail) {
              document.querySelector('.pa24-detail-bar button')?.focus();
              return;
            }
            settingOrigin.current = null;
            if (origin.home && tab === 'home') {
              (document.querySelector('[data-testid="home-' + origin.id + '"]') ||
                document.querySelector('[data-testid="goal-current"]') || document.getElementById('pa24-content'))?.focus();
              return;
            }
            if (tab !== 'setup') return;
            const button = document.getElementById('pa24-setting-' + origin.id);
            const details = button?.closest('details');
            if (details) details.open = true;
            button?.focus();
          }, [detail, tab, manage, state?.workspaceBinding]);
          const planStates = React.useRef(new Map());
          React.useEffect(() => () => clearTimeout(hideNoteTimer.current), []);
          React.useEffect(() => {
            if (!manage) return undefined;
            const onKey = e => { if (e.key === 'Escape') setManage(false); };
            window.addEventListener('keydown', onKey);
            return () => window.removeEventListener('keydown', onKey);
          }, [manage]);
          const [preferenceView, setPreferenceView] = React.useState(null);
          React.useEffect(() => {
            if (preferenceView && preferenceView.binding !== state?.workspaceBinding) setPreferenceView(null);
          }, [preferenceView, state?.workspaceBinding]);
          const main = React.useRef(null);
          const snapshotSequence = React.useRef(0);
          const starting = React.useRef(false);
          const [guide, setGuide] = React.useState(null);
          const refresh = async () => {
            setRefreshing(true);
            const sequence = ++snapshotSequence.current;
            try {
              const s = await rpc('snapshot');
              if (sequence === snapshotSequence.current) { setState(s); setConnError(''); setExtraTick(v => v + 1); setLastRefreshAt(new Date().toISOString()); }
              return s;
            } catch (failure) {
              if (sequence === snapshotSequence.current) setConnError(failure.message);
              throw failure;
            } finally { setRefreshing(false); }
          };
          React.useEffect(() => {
            let live = true, pending = false;
            const load = async () => {
              if (pending || starting.current) return;
              pending = true;
              const sequence = ++snapshotSequence.current;
              try { const s = await rpc('snapshot'); if (live && sequence === snapshotSequence.current) { setState(s); setConnError(''); } }
              catch (e) { if (live && sequence === snapshotSequence.current) setConnError(e.message); }
              finally { pending = false; }
            };
            void load(); const timer = setInterval(() => void load(), 2500);
            return () => { live = false; clearInterval(timer); };
          }, []);
          const { busy, error, run, button } = usePanelActions();
          const extra = useExtra(state ? (state.workspace ? state.workspace.path : '') : '', extraTick, state?.workspaceBinding);
          React.useEffect(() => {
            if (tab !== 'home') return undefined;
            const timer = setInterval(() => setExtraTick(value => value + 1), 30000);
            return () => clearInterval(timer);
          }, [tab]);
          const canLeave = () => !formDirty.current || window.confirm(L('有未保存修改，确定放弃吗？', 'Discard unsaved changes?'));
          const selectTab = id => {
            if (!canLeave()) return false;
            settingOrigin.current = null;
            setRepairContext(null);
            formDirty.current = false;
            setGuide(null); setManage(false); setDetailPreset(null); setTab(id); setDetail(null); main.current?.scrollTo({ top: 0 });
            return true;
          };
          const openDetail = id => { setRepairContext(null); setDetailPreset(null); setDetail(id); main.current?.scrollTo({ top: 0 }); };
          const closeDetail = () => {
            if (!canLeave()) return;
            formDirty.current = false;
            if (detailPreset?.binding === state.workspaceBinding && detailPreset?.previous) {
              const previous = detailPreset.previous;
              setRepairContext(null); setDetailPreset(previous); setTab('setup'); setDetail(previous.card);
              main.current?.scrollTo({ top: 0 }); return;
            }
            if (settingOrigin.current && settingOrigin.current.binding === state.workspaceBinding) setTab(settingOrigin.current.home ? 'home' : 'setup');
            setRepairContext(null);
            setDetailPreset(null); setDetail(null);
          };
          const openCard = (id, anchor, preset = null, repair = null) => {
            if (!canLeave()) return;
            const card = navigationEntry(id);
            if (!card) return;
            setRepairContext(repair);
            formDirty.current = false;
            if (tab === 'home' && !detail && binding && manual !== binding) {
              settingOrigin.current = { id, binding, home:true };
            } else if (tab === 'home' && !detail && ['applications', 'scenarios'].includes(id)) {
              settingOrigin.current = { id: id === 'applications' ? 'apps' : 'scenarios', binding: state.workspaceBinding, home: true };
            }
            const fromHub = detailPreset?.binding === state.workspaceBinding && ['applications', 'scenarios'].includes(detail);
            const previous = fromHub ? { ...detailPreset, value: hubSelection.current || detailPreset.value } : detailPreset?.binding === state.workspaceBinding ? detailPreset?.previous : null;
            hubSelection.current = null;
            setDetailPreset(preset || previous ? { card: id, binding: state.workspaceBinding, value: preset || {}, previous } : null);
            setGuide(null); setTab(card.cat); setDetail(id); main.current?.scrollTo({ top: 0 });
            if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 0);
          };
          const openRepair = row => {
            const fields = { 'feishu.application': 'feishuAppId', 'feishu.resource:folder': 'folderToken', 'feishu.resource:wiki': 'wikiNodeToken', 'feishu.resource:tasklist': 'tasklistId', 'feishu.resource:calendar': 'calendarId', 'wecom.push': 'notifyChannel', 'wecom.push-authorization': 'notifyChannel', voice: 'tts.engine', models: 'workerModels', materials: 'extraLocalTools' };
            const field = row.scope.startsWith('source:') || row.scope === 'sources' || row.scope.startsWith('wecom.') && !row.scope.startsWith('wecom.push') ? 'sources' : fields[row.scope] || (row.scope.startsWith('feishu') ? 'larkProfile' : 'mode');
            openCard('config', null, null, { ...row, field, binding: state.workspaceBinding });
          };
          const toggleManage = () => {
            if (!canLeave()) return;
            formDirty.current = false;
            setManage(v => !v); setDetail(null);
          };
          const chatWithRobot = () => {
            if (!canLeave()) return;
            void run(() => openRobot(state.workspaceBinding));
          };
          const toggleHidden = (cat, id) => {
            const list = hidden[cat] || [];
            const wasHidden = list.includes(id);
            const next = { ...hidden, [cat]: wasHidden ? list.filter(x => x !== id) : [...list, id] };
            setHidden(next); writeHiddenPrefs(next);
            if (!wasHidden) {
              const card = CARDS.find(c => c.id === id);
              setHideNote(L('已隐藏「' + L(...card.title) + '」——本管理态中点「显示」可恢复。', 'Hidden "' + L(...card.title) + '" — Show in this manage mode brings it back.'));
              clearTimeout(hideNoteTimer.current);
              hideNoteTimer.current = setTimeout(() => setHideNote(''), 5000);
            }
          };
          const [manual, setManual] = React.useState(null);
          const binding = desktopBinding(state);
          const previousSetup = React.useRef(null);
          React.useEffect(() => {
            if (binding && ['new','recovery'].includes(previousSetup.current)) {
              setTab('home'); setManual(null); setDetail(null); setGuide(null);
              main.current?.scrollTo({top:0});
            }
            previousSetup.current = state?.setupState;
          }, [binding, state?.setupState]);
          const studio = planRowState(planStates.current, 'studio:' + binding, {});
          const studioView = React.useSyncExternalStore(studio.subscribe, studio.getSnapshot);
          const morningOpening = React.useRef(0);
          React.useLayoutEffect(() => () => { ++morningOpening.current; },
            [binding, tab, detail, manual, studioView.page, preferenceView]);
          const overview = useRunOverview(binding, !!connError, extraTick);
          const desk = useDesktop(binding, !!connError, extraTick);
          const session = useDeskSession({ workspaceBinding: binding, sessionId: state?.workspace?.localSessionId, offline: !!connError,
            onChange: () => setExtraTick(n => n + 1) });
          if (!state) return h('main', { className: 'pa24' }, h('style', null, style),
            h('div', { className: 'pa24-wrap', role: connError ? 'alert' : 'status' },
              empty(connError ? 'alert' : 'bot', connError ? 'danger' : 'blue',
                connError ? L('暂时无法连接工作区', 'Cannot reach the workspace right now') : L('正在连接你的工作区', 'Connecting to your workspace'),
                connError ? L('正在自动重连，也可以点下方按钮重试。', 'Reconnecting automatically. You can also retry now.') : L('正在读取配置与当前事项…', 'Reading configuration and current items…'),
                connError && h('div', null,
                  h('button', { type: 'button', disabled: refreshing, onClick: () => void refresh().catch(() => {}) }, icon('refresh'), L('重试', 'Retry')),
                  h('details', null, h('summary', null, L('查看详情', 'Details')), technicalText(connError))))));
          const workspace = state.workspace, config = workspace?.config, tz = config?.timeZone;
          const fresh = !workspace && state.setupState === 'new' && !!state.setupToken && !!state.setupDirectory;
          const guideKey = fresh ? state.setupToken : state.workspaceBinding;
          const currentGuide = guide && guide.key === guideKey ? guide : null;
          const guiding = tab === 'home' && !detail && (fresh || (workspace && state.setupState === 'ready' && !!currentGuide));
          const choose = goal => setGuide({ key: guideKey, goal });
          const hasBoundWorkspace = value => value?.setupState === 'ready' && value.workspace && value.workspaceBinding;
          const createSpace = () => {
            if (starting.current || busy || connError || !fresh) return;
            starting.current = true;
            ++snapshotSequence.current;
            void run(async () => {
              try {
                const result = await rpc('action', { type: 'workspace.start', setupToken: state.setupToken });
                if (!hasBoundWorkspace(result)) {
                  throw new Error(L('还未确认创建结果，请刷新后查看。', 'Creation is unconfirmed. Refresh to check the result.'));
                }
                if (!deskInputs.has(result.workspaceBinding)) deskInputs.set(result.workspaceBinding, deskExamples()[0][1]);
                setState(result);
                setGuide(null);
                setManual(null);
                setTimeout(() => main.current?.scrollTo({top:0}), 0);
              } catch (failure) {
                // A lost response can still mean the space exists. Read, never replay.
                const current = await refresh().catch(() => null);
                if (hasBoundWorkspace(current)) {
                  // A different tab might have bound a space. Show its home without
                  // attributing this binding to our request or reusing the old goal.
                  setGuide(null);
                  return;
                }
                throw failure;
              } finally { starting.current = false; }
            });
          };
          // 一键全量检查（用户裁决：含主动平台探测）：飞书 → 启用中的企微 →
          // 刷新快照与补充数据；单步失败不中断（健康报告会呈现失败项）。
          const runFullCheck = async () => {
            await rpc('action', { type: 'health.check', workspaceBinding: state.workspaceBinding });
            await refresh();
          };
          const openRuns = (filters, selectedRun = null, workId = null) => {
            planRowState(planStates.current, 'run-history:' + state.workspaceBinding, {}).update({ filters: { kind: 'runs', range: '7', includeUnresolved: true, ...filters }, offset: 0, selectedRun, workId, workOffset: 0 }); openCard('activity');
          };
          const openPlan = id => { planRowState(planStates.current, 'task-manager:' + state.workspaceBinding, {}).update({ selected: id, form: null, preview: null }); openCard('digest'); };
          const openTodos = filters => openCard('work', null, { source: '', role: config?.preferences?.todoFilter || '', status: 'open', deadline: 'all', query: '', offset: 0, ...filters });
          const openCalendar = filters => openCard('reminders', null, { date: calendarDay(new Date(), tz || 'Asia/Shanghai'), period: 'day', source: '', role: '', query: '', offset: 0, ...filters });
          const primary = !!binding && manual !== binding && !guiding && !detail && tab === 'home';
          const page = studioView.page || 'desk';
          const switchPage = (page, patch = {}) => {
            studio.update({ page, ...patch });
            main.current?.scrollTo({top:0});
            setTimeout(() => document.getElementById('pa24-content')?.focus(), 0);
          };
          const openTaskCenter = (skillId = '', section = 'plans') => {
            planRowState(planStates.current, 'task-manager:' + binding, {}).update({ skillFilter:skillId, query:'', filter:'',
              offset:0, selected:null, preview:null });
            planRowState(planStates.current, 'run-history:' + binding, {}).update({ filters:{ kind:'runs', range:'all', skillId,
              includeUnresolved:true }, offset:0, selectedRun:null, workId:null, workOffset:0 });
            switchPage('tasks', { skillId });
            if (section === 'runs') setTimeout(() => {
              const history = document.querySelector('[data-testid="task-runs"]');
              history?.focus(); history?.scrollIntoView({block:'start'});
            },0);
          };
          const draftApp = async (text, {draft,schedule}) => {
            if (studioView.busy) return false;
            if ((studioView.dirty || studioView.scheduleDirty) &&
              !window.confirm(L('切换会放弃尚未保存的修改，继续吗？','Discard unsaved edits and switch?'))) return false;
            const app = await rpc('apps.compose', { workspaceBinding:binding,draft,schedule });
            if (app.oneOff) return false;
            switchPage('apps', { app,dirty:true,preview:null,checked:null,note:'',error:'',request:text,runId:null,planId:null,changeId:crypto.randomUUID() });
            return true;
          };
          const compose = text => {
            if (!selectTab('home')) return;
            studio.update({page:'desk'});
            setManual(null); desk.compose(text);
          };
          const showManual = () => {
            if (!selectTab('home')) return;
            setManual(binding);
            setTimeout(() => main.current?.querySelector('.pa24-directory input')?.focus(), 0);
          };
          const openManual = (id, preset, origin) => {
            openCard(id, null, preset);
            settingOrigin.current = { id: 'manual-' + origin, binding, home: true };
          };
          const openMorningDraft = async id => {
            if (studioView.busy) return;
            if ((studioView.dirty || studioView.scheduleDirty) && !window.confirm(L('切换会放弃尚未保存的修改，继续吗？','Discard unsaved edits and switch?'))) return;
            const opening = ++morningOpening.current;
            const app = await rpc('apps.compose', { workspaceBinding:binding,id:morningSkillId });
            if (opening !== morningOpening.current || app.workspaceBinding !== binding || !selectTab('home')) return;
            setManual(null);
            switchPage('apps',{ app:{...app,desktopId:id},dirty:false,scheduleDirty:false,query:'',
              preview:null,checked:null,note:'',error:'',request:'',runId:null,planId:null,changeId:crypto.randomUUID() });
          };
          const helpers = { ...desk, openMorningDraft, overview, showManual, switchPage,
            openPreferences: (page = 'basic') => workspace?.config?.storage !== 'postgres'
              ? setPreferenceView({ binding: state.workspaceBinding, page: Object.hasOwn(preferencePages, page) ? page : 'basic' })
              : openCard('config', null, { section:'preferences' }), session, compose, openManual, openTaskCenter, draftApp, state, extra, workspace, config, tz, offline: !!connError,
            rememberSelection: value => { hubSelection.current = value; },
            openScenarios: goal => openCard('scenarios', null, { goal: typeof goal === 'string' ? goal : undefined }),
            openApps: app => openCard('applications', null, { app: typeof app === 'string' ? app : 'feishu' }),
            openFeishuPlugin: pluginNavigation()?.openBundle ? () => pluginNavigation().openBundle('@deepseek-ai/dsh-feishu') : undefined,
            planStates: planStates.current, busy, button, run, runFullCheck, refresh, refreshing, openCard, openRuns, openPlan, openTodos, openCalendar, openRepair, detailPreset: detailPreset?.binding === state.workspaceBinding ? detailPreset : null, repairContext: repairContext?.binding === state.workspaceBinding ? repairContext : null, setFormDirty: value => { formDirty.current = value; }, openRobot: chatWithRobot };
          const openSetting = id => {
            settingOrigin.current = { id, binding: state.workspaceBinding };
            if (id === 'apps') return helpers.openApps();
            if (id === 'scenarios') return helpers.openScenarios();
            if (dailySettings[id] || ['models', 'tools', 'sources'].includes(id)) openCard('config', null, { section: id });
            else openCard(id);
          };
          // F26: tab 角标＝分类内「需注意/需处理」卡片数；出现 error 时角标转红，
          // 仅 warn 时保持琥珀（口径为实施默认，后续可裁决调整）。
          const chipOf = cat => {
            if (cat === 'home') return null;
            const tiers = CARDS.filter(c => c.cat === cat && !(hidden[cat] || []).includes(c.id)).map(c => c.tier(helpers));
            const errors = tiers.filter(x => x === 'error').length;
            const warns = tiers.filter(x => x === 'warn').length;
            return errors + warns > 0 ? { n: errors + warns, tone: errors > 0 ? 'error' : 'warn' } : null;
          };
          const entry = detail ? navigationEntry(detail) : null;
          let content;
          if (primary) {
            content = page === 'apps' ? h(SkillLibrary,{ key:binding,helpers,model:studio,view:studioView })
              : page === 'tasks' ? h(TaskCenter,{ key:binding,helpers,model:studio,view:studioView })
              : h(DesktopWorkspace, { key: binding, helpers });
          } else if (entry) {
            const example = binding && manualExample(detail, detailPreset);
            content = h('div', null,
              h('div', { className: 'pa24-detail-bar' },
                button('chevron', helpers.detailPreset?.previous ? L('返回上一步', 'Back one step') : settingOrigin.current?.home ? L('返回首页', 'Back home') : settingOrigin.current ? L('返回设置', 'Back to settings') : L('返回卡片', 'Back to cards'), closeDetail, { className: 'pa24-quiet' }),
                h('h2', { style: { margin: 0, flex: '1 1 280px' } }, L(...entry.title), h('span', { className: 'pa24-muted', style: { fontSize: 12, fontWeight: 400, marginLeft: 8 } }, L(...entry.sub))),
                example && deskButton(L('带例句回到交办', 'Use a draft example'), () => compose(example),
                  { 'data-testid': 'manual-example', title: example })),
              binding && ['work', 'reminders'].includes(detail) && h(DesktopDrafts, { helpers, kinds: [({ work: 'todo', reminders: 'event' })[detail]] }),
              binding && detail === 'applications' && h(DesktopPurposes, { helpers, detail: true }),
              entry.detail(helpers));
          } else {
            content = guiding ? h(QuickStart, { helpers, state, goal: currentGuide?.goal, choose, close: () => setGuide(null),
              create: createSpace, pending: starting.current, offline: !!connError })
              : tab === 'home' ? h(React.Fragment, null, binding && h(ManualDirectory, { helpers, openSetting }), h(HomeOverview, { ...helpers, beginGuide: () => choose(null) }))
                : h(CardGrid, { cat: tab, helpers, manage, hidden, toggleHidden, openDetail, openSetting });
          }
          return h('main', { className: 'pa24' + (primary || guiding ? ' pa24-shell' : '') + (manage ? ' pa24-manage' : '') + (guiding ? ' pa24-starting' : ''), ref: main }, h('style', null, style + deskStyle + manualStyle), h('div', { className: 'pa24-wrap' },
            primary || guiding ? h(WorkspaceHeader, { helpers, guiding, page, switchPage, showManual }) :
            h('header', { className: 'pa24-header' },
              h('div', { className: 'pa24-identity' }, h('span', { className: 'pa24-brand' }, icon('bot')), h('div', null, h('div', { className: 'pa24-title-row' }, h('h1', null, t('title')), h('p', { className: 'pa24-tagline' }, L('日常交给我，重要的事由你决定。', 'Leave the routine to me; the important calls stay yours.'))))),
              h('div', { className: 'pa24-row' },
                !binding && !guiding && workspace && state.setupState === 'ready' &&
                  deskButton(L('打开本地会话', 'Open local session'), chatWithRobot, { disabled: busy || !!connError }),
                binding && !guiding && h(DesktopReview, { review: session.review, openSession: session.openSession }),
                binding && deskButton(L('参数设置','Settings'), () => helpers.openPreferences(), { 'data-testid':'nav-preferences' }),
                binding && deskButton(L('返回一句话交办', 'Back to delegation'), () => compose(), { 'data-testid': 'desktop-back' }),
                button('refresh', refreshing ? L('刷新中…', 'Refreshing…') : L('刷新', 'Refresh'), () => refresh(), { className: 'pa24-quiet', disabled: refreshing || starting.current, 'data-testid': 'desktop-refresh' }),
                tab !== 'home' && button('grid', manage ? L('完成（Esc）', 'Done (Esc)') : L('管理卡片', 'Manage cards'), toggleManage, { className: manage ? 'pa24-manage-done' : 'pa24-quiet', 'aria-pressed': manage ? 'true' : 'false' }),
                lastRefreshAt && h('span', { className: 'pa24-meta', role: 'status' }, L('已更新 ', 'Updated ') + date(lastRefreshAt, tz)))),
            manage && h('div', { className: 'pa24-notice pa24-tone-blue' }, icon('info', { width: 18, height: 18 }), h('div', null, h('strong', null, L('管理态', 'Manage')), L(' · 点卡片顶部「隐藏」收起（再点「显示」恢复）；偏好保存在本浏览器，按分类分别记忆；Esc 退出。', ' · Use Hide at the top of a card to tuck it away (Show brings it back); preferences persist in this browser, remembered per category; Esc exits.'), hideNote && h('p', { className: 'pa24-meta', style: { marginTop: 4 } }, hideNote))),
            !primary && !guiding && config?.mode === 'demo' && !noticeClosed && h('div', { className: 'pa24-notice pa24-tone-amber' }, icon('info', { width: 18, height: 18 }), h('div', null, h('strong', null, L('体验模式', 'Demo mode')), L(' · 日常记录保存在本机。接入应用时可按提示核验，创建资源前会单独确认。', ' · Daily records stay local. Connecting an app can check access. Creating resources requires your confirmation.')), h('button', { type: 'button', className: 'pa24-quiet', 'aria-label': L('关闭体验模式提示', 'Dismiss demo-mode notice'), onClick: () => setNoticeClosed(true) }, icon('close', { width: 15, height: 15 }))),
            (error || connError) && h('div', { role: 'alert', className: 'pa24-error' }, h('strong', null, connError ? L('连接暂时中断，以下为上次读取的状态', 'Connection lost — showing the last read state') : L('操作未完成', 'Action did not complete')), h('p', null, error || connError)),
            binding && !guiding && (!primary || page === 'desk') && h(DesktopActions, { helpers }),
            !primary && h('nav', { className: 'pa24-tabs', role: 'tablist', 'aria-label': L('24私助工作区导航', '24PA workspace navigation') }, CATEGORY_TABS.map(([id, name, tone], index) => {
              const chip = chipOf(id);
              return h('button', { key: id, id: 'pa24-tab-' + id, type: 'button', role: 'tab', className: 'pa24-tone-' + tone, 'aria-selected': tab === id, 'aria-controls': 'pa24-content', tabIndex: tab === id ? 0 : -1, onClick: () => selectTab(id), onKeyDown: e => {
                const next = e.key === 'ArrowRight' ? (index + 1) % CATEGORY_TABS.length : e.key === 'ArrowLeft' ? (index + CATEGORY_TABS.length - 1) % CATEGORY_TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? CATEGORY_TABS.length - 1 : null;
                if (next === null) return; e.preventDefault(); if (selectTab(CATEGORY_TABS[next][0])) e.currentTarget.parentElement.querySelectorAll('[role=tab]')[next].focus();
              } }, icon(name, { width: 17, height: 17 }), t(id), chip && h('span', { className: 'pa24-chip show' + (chip.tone === 'error' ? ' error' : ''), 'aria-label': L('该分类有 ' + chip.n + ' 张卡片需要关注（角标按卡片计，健康卡内的数字按检查项计）', chip.n + ' card(s) in this category need attention (the chip counts cards; health-card numbers count checks)') }, String(chip.n)));
            })),
            preferenceView && preferenceView.binding === state.workspaceBinding &&
              h(binding && workspace?.config?.storage === 'sqlite' ? PreferenceDialog : UnboundPreferences,
                { key: state.workspaceBinding, helpers, initial: preferenceView.page, close: () => setPreferenceView(null) }),
            h('div', { id: 'pa24-content', role: primary || guiding ? 'region' : 'tabpanel', 'aria-labelledby': primary ? 'desk-title' : guiding ? 'quick-title' : 'pa24-tab-' + tab, tabIndex: 0 }, content),
            !primary && !guiding && h('footer', { className: 'pa24-footer' }, icon('shield', { width: 13, height: 13 }),
              tab === 'home' && extra.homeObservedAt ? L('首页读取于 ', 'Home read at ') + date(extra.homeObservedAt, tz) + L(' · 请在日程或待办中核验最新状态。', ' · Check for updates in Calendar or Todos.')
                : L('可在工作区与配置中查看保存位置和生效状态。', 'View storage location and active settings in Workspace & config.'))));
        }

        // F20: 企微接入面板模块——对标飞书接入：渠道配置、CLI 与身份、
        // 服务级授权、已核验的续期指引与 nextSteps 导航。
        function WecomView({ state, busy, button, openRobot, openRepair }) {
          const wecom = state.wecom;
          const workspace = state.workspace, config = workspace ? workspace.config : null, tz = tzOf(state);
          const channelBadge = value => value === 'wecom' ? badge(L('企微', 'WeCom'), 'neutral', 'bot') : badge(L('飞书', 'Feishu'), 'neutral', 'plug');
          const serviceMeta = { calendar: L('日程', 'Calendar'), todo: L('待办', 'Todo'), push: L('推送', 'Push') };
          const serviceBadge = s => statusBadge(
            { ok: 'ok', unauthorized: 'missing', expired: 'warn', unavailable: 'error', error: 'error', skipped: 'unchecked' }[s.state] || 'unchecked',
            { unauthorized: L('未授权', 'Unauthorized'), expired: L('已过期', 'Expired'), unavailable: L('企业不可用', 'Enterprise unavailable'), error: L('异常', 'Error'), skipped: L('未启用', 'Not enabled'), unverified: L('未验证', 'Unverified') }[s.state]);
          return h('div', { className: 'pa24-grid' },
            h(ConnectionEvidence, { state, platform: 'wecom', openRepair }),
            h('section', { className: 'pa24-card' },
                sectionHead('bot', L('企微接入', 'WeCom access'), L('日程/待办第二操作渠道与提醒单向推送（不做收信，飞书保持唯一交互入口）。', 'A second operation channel for calendar/todo plus one-way reminder push (no inbound; Feishu stays the only interaction entry).'),
                  h('div', { className: 'pa24-row' },
                    button('refresh', busy ? L('检查中…', 'Checking…') : L('检查企微接入', 'Check WeCom access'), () => rpc('action', { type: 'health.check', scopes: ['wecom'], workspaceBinding: state.workspaceBinding })),
                    button('chat', L('通过对话配置', 'Configure in chat'), openRobot)), 'blue'),
              fields([
                [L('日程渠道', 'Calendar channel'), channelBadge(config ? config.calendarChannel : 'feishu')],
                [L('待办渠道', 'Todo channel'), channelBadge(config ? config.todoChannel : 'feishu')],
                [L('推送渠道', 'Push channel'), channelBadge(config ? config.notifyChannel : 'feishu')],
                [L('上次检查', 'Last check'), wecom ? date(wecom.checkedAt, tz) : L('尚未检查，点击右上方按钮开始', 'Not checked yet — click the button above to start')],
              ]),
              h('div', { className: 'pa24-helper' }, L('可以说：“检查企微接入，告诉我还缺什么。” 检查只读，不发送消息、不建企微对象；完整接入步骤让24私助给出指南（说“给我企微接入指南”）。', 'Try: “Check WeCom access and tell me what is missing.” Checks are read-only — no messages sent, no WeCom objects created; for the full walkthrough ask 24PA for the guide.'))),
            wecom && h('section', { className: 'pa24-card' },
              h('div', { className: 'pa24-row pa24-between' }, h('h2', null, L('CLI 与身份', 'CLI & identity')), statusBadge(wecom.cli.state !== 'ok' || wecom.identity.state === 'error' ? 'error' : wecom.identity.state === 'ok' ? 'ok' : 'warn', wecom.cli.state !== 'ok' ? L('CLI 不可用', 'CLI unavailable') : wecom.identity.state === 'ok' ? undefined : L('身份待核验', 'Identity needs verification'))),
              fields([
                [L('CLI 状态', 'CLI status'), technicalText(cliSourceText(wecom.cli))],
                [L('机器人绑定与授权真人', 'Bot binding & authorized user'), wecom.identity.reason ? wecomRecovery({ state: wecom.identity.reason }).message : technicalText(wecom.identity.message)],
                [L('推送目标', 'Push target'), wecom.identity.userid ? h('span', { className: 'pa24-ellip', title: wecom.identity.userid }, wecom.identity.userid) : L('未解析', 'Unresolved')],
              ]),
              // Connecting WeCom is the official WeCom plugin's operation, done by the owner on the host's Plugins page.
              h('p', { className: 'pa24-helper' }, cliSourceLine(wecom.cli, 'wecom-cli'),
                L('连接企业微信由本人在宿主「插件」页的「企业微信插件」里完成。', 'Connect WeCom on that plugin\'s block of the host\'s Plugins page.'))),
            wecom && h('section', { className: 'pa24-card' },
              sectionHead('shield', L('服务级授权', 'Service-level authorization'), L('按启用渠道只读探测；服务级授权会过期（报 850003 时按指引续期），链接需在企微 App 内打开。', 'Read-only probes per enabled channel; service-level grants expire (follow the renewal guide on 850003), and links must open inside the WeCom app.')),
              (wecom.services ?? []).length === 0
                // The check stops at an unavailable CLI; that is not the same as no WeCom channel being enabled.
                ? h('p', { className: 'pa24-meta' }, wecom.cli.state === 'ok'
                  ? L('没有已启用的企微渠道（三渠道均为 feishu）。', 'No WeCom channel is enabled (all three channels are on feishu).')
                  : L('CLI 不可用，未探测服务级授权。', 'The CLI is unavailable; service-level authorization was not probed.'))
                : (wecom.services ?? []).map(s => h('div', { key: s.id, className: 'pa24-resource' },
                    h('div', { className: 'pa24-row' },
                      h('div', { style: { flex: 1, minWidth: 0 } }, h('h3', null, serviceMeta[s.id] || s.id),
                        h('p', null, s.reason ? wecomRecovery({ state: s.reason }).message : wecomPermission(s) ? wecomPermissionMessage(s)
                          : s.state === 'unavailable' ? wecomUnavailable() : technicalText(s.message))),
                      serviceBadge(s)),
                    wecomPermission(s) && wecomRenewalNote(s))),
              h('details', null, h('summary', null, L('下一步（nextSteps）', 'Next steps')), wecomNextSteps(wecom).map((n, i) => h('div', { key: i, className: 'pa24-note' }, n)))),
            !wecom && h('section', { className: 'pa24-card' }, empty('bot', 'blue', L('尚未检查企微接入', 'WeCom access not checked yet'), L('点击右上方「检查企微接入」发起一次只读检查：CLI 可执行、机器人绑定与授权真人、按启用域的服务级授权探测。', 'Click “Check WeCom access” above for a read-only pass: CLI binary, bot binding and authorized user, and service-level probes per enabled domain.'), button('chat', L('让24私助带我做接入', 'Walk me through it'), openRobot, { className: 'pa24-primary' }))));
        }

        // P53: 宿主侧栏只有图标位——无障碍名由宿主 register 的 label 提供，
        // title 仅补悬停提示。
        const SidebarIcon = () => h('span', { title: t('panel'), style: { display: 'inline-flex' } }, icon('bot', { width: 22, height: 22 }));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'pa24' }, Panel));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'pa24', order: 24, label: () => t('panel') }, SidebarIcon));
        // F35: settings.section 注入撤销——「24私助」分区整体迁回主面板
        // （接入与设置 → 工作区与配置），设置模态不再出现本插件分区。
      },
    };
  },
});
