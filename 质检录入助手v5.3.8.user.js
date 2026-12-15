// ==UserScript==
// @name         质检录入助手（平台 + 飞书协同）
// @namespace    http://tampermonkey.net/
// @version      6.1
// @description  质检录入助手，平台 + 飞书协同
// @author       lynnjun88xh-creator
// @match        *://*.x2robot.com/*
// @match        *://x2robot.com/*
// @match        *://*.feishu.cn/*
// @match        *://feishu.cn/*
// @grant        GM_setClipboard
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @updateURL    https://raw.githubusercontent.com/lynnjun88xh-creator/dev-tools/main/质检录入助手（平台 + 飞书协同）V6.1.user.js
// @downloadURL  https://raw.githubusercontent.com/lynnjun88xh-creator/dev-tools/main/质检录入助手（平台 + 飞书协同）V6.1.user.js
// ==/UserScript==




(function () {
  'use strict';

  var SCRIPT_VER = '6.1';
  var PAYLOAD_V = 2;
  var IS_PLATFORM = /x2robot\.com/i.test(location.href);
  var PAYLOAD_KEY = 'qahelper_payload';
  var ALIVE_ID = 'qaHelperAlive';
  var PANEL_ID = 'qaHelperPanel';
  var COL_NAMES = ['质检日期', '质检人', '分段数', '是否有误', '错误数', '错误明细'];
  // 新表（第二张表）八列：姓名 / 日期 / 标注ID / 初始分段数 / 初检通过分段数 / 多次质检通过分段数 / 任务时长(秒) / 是否通过
  var B_COL_NAMES = ['姓名', '日期', '标注ID', '初始分段数', '初检通过分段数', '多次质检通过分段数', '任务时长(秒)', '是否通过'];
  var PANEL_MODE_KEY = 'qa_panel_mode';

  // ============================================================
  // 注入自证
  // 说明：GM_* 接口只存在于油猴沙箱里，页面控制台永远读到 undefined，
  // 所以不能用它判断脚本有没有跑。DOM 节点是两边共享的，才可靠。
  // 只要 #qaHelperAlive 出现在页面上，就证明脚本确实注入并执行了。
  // ============================================================
  function plantAliveMarker() {
    try {
      var old = document.getElementById(ALIVE_ID);
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var m = document.createElement('div');
      m.id = ALIVE_ID;
      m.style.cssText = 'display:none!important';
      m.setAttribute('data-v', SCRIPT_VER);
      m.setAttribute('data-page', IS_PLATFORM ? 'platform' : 'feishu');
      m.setAttribute('data-t', String(Date.now()));
      (document.documentElement || document.body).appendChild(m);
      return true;
    } catch (e) {
      return false;
    }
  }
  function ensureAlive() {
    if (!document.getElementById(ALIVE_ID)) plantAliveMarker();
  }
  // 挂载点优先用 documentElement：平台是 SPA，body 被重绘也不影响
  function mountPoint() {
    return document.documentElement || document.body;
  }

  // ============================================================
  // GM 接口安全封装：缺失/被禁用时降级，不抛异常中断脚本
  // ============================================================
  function gmGet(k, d) {
    try { if (typeof GM_getValue === 'function') return GM_getValue(k, d); } catch (e) {}
    try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) {}
    return d;
  }
  function gmSet(k, v) {
    try { if (typeof GM_setValue === 'function') { GM_setValue(k, v); return; } } catch (e) {}
    try { localStorage.setItem(k, v); } catch (e) {}
  }
  function legacyCopy(text) {
    // 临时 textarea 会抢走 activeElement，进而破坏飞书内部选中的格；用完必须还回去
    var ae = null;
    try { ae = document.activeElement; } catch (e) {}
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {}
    try {
      if (ae && ae.focus && document.body.contains(ae)) ae.focus({ preventScroll: true });
    } catch (e) {}
  }
  function gmClip(text) {
    try { if (typeof GM_setClipboard === 'function') { GM_setClipboard(text, 'text'); return true; } } catch (e) {}
    legacyCopy(text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () {});
      }
    } catch (e) {}
    return true;
  }

  // 配置存 GM（缺失降级 localStorage），不依赖本机文件 / 路径 / 屏幕坐标
  var CFG = {
    person:  gmGet('qa_person', '邹林均'),
    verdict: gmGet('qa_verdict', 'auto'),
    dateFmt: gmGet('qa_datefmt', 'YYYY/MM/DD')
  };
  function fmtDate() {
    var d = new Date();
    var y = d.getFullYear();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var day = ('0' + d.getDate()).slice(-2);
    return CFG.dateFmt.replace('YYYY', y).replace('MM', m).replace('DD', day);
  }

  function notify(msg, isErr) {
    var t = document.getElementById('qaHelperToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'qaHelperToast';
      t.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);' +
        'padding:10px 18px;border-radius:8px;font-size:14px;z-index:2147483001;' +
        'opacity:0;transition:.2s;pointer-events:none;font-family:sans-serif;' +
        'box-shadow:0 4px 16px rgba(0,0,0,.2)';
      try { mountPoint().appendChild(t); } catch (e) {}
    }
    try {
      t.style.background = isErr ? '#f54a45' : '#1f2329';
      t.style.color = '#fff';
      t.textContent = msg;
      t.style.opacity = '1';
      clearTimeout(t._timer);
      t._timer = setTimeout(function () { t.style.opacity = '0'; }, 2400);
    } catch (e) {}
  }
  function toggleBox(btnId, boxId) {
    var b = document.getElementById(btnId), box = document.getElementById(boxId);
    if (b && box) b.addEventListener('click', function () { box.classList.toggle('hidden'); });
  }

  // ============================================================
  // 面板自愈：被平台 SPA 重绘抹掉时自动补回
  // ============================================================
  var panelNode = null;
  function ensurePanel() {
    if (!panelNode) return;
    try {
      if (!document.documentElement.contains(panelNode)) {
        mountPoint().appendChild(panelNode);
      }
    } catch (e) {}
  }
  function startGuard() {
    setInterval(function () { ensureAlive(); ensurePanel(); }, 2000);
    try {
      var mo = new MutationObserver(function () { ensureAlive(); ensurePanel(); });
      mo.observe(document.documentElement, { childList: true });
    } catch (e) {}
  }

  // ---------- 面板（v5.3.5 胶囊 · 关节轨道 · 浅色） ----------
  // compact=true 用于平台页（宽 302），飞书页 288。
  // joint2 = 第二条关节圆点距顶部的距离：上半段「看数据」，下半段「做动作」。
  var ARM_PATH = '<path d="M4 20.5h4"/><path d="M6 20.5v-6.2"/><circle cx="6" cy="11.6" r="1.9"/>' +
    '<path d="M7.9 11.6h6"/><circle cx="15.8" cy="11.6" r="1.9"/>' +
    '<path d="M17.7 11.2l2.5-3"/><path d="M19.7 6.2l2 2.3"/><path d="M21.7 6l-2.4 1.1"/>';

  function armSvg(color) {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="' + color + '" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ARM_PATH + '</svg>';
  }

  var PANEL_CSS = [
    '#qaHelperPanel{position:fixed;top:84px;left:14px;width:302px;background:#fff;box-sizing:border-box;',
    '  border:1px solid #E4EBF3;border-radius:18px;overflow:hidden;',
    '  box-shadow:0 18px 44px rgba(16,40,70,.16),0 2px 6px rgba(16,40,70,.06);',
    '  z-index:2147483000;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
    '  font-size:13px;color:#16202B;font-variant-numeric:tabular-nums;text-align:left}',
    '#qaHelperPanel *{box-sizing:border-box}',
    '#qaHelperPanel:not(.compact){width:360px;left:auto;right:14px;top:70px}',
    // 关节轨道
    '#qaHelperPanel .rail{position:absolute;left:0;top:0;bottom:0;width:5px;z-index:1;',
    '  background:linear-gradient(180deg,#EAF1FA,#DCE7F4);border-right:1px solid #E4EBF3}',
    '#qaHelperPanel .rail i{position:absolute;left:0;width:10px;height:10px;border-radius:50%;',
    '  border:1.5px solid #B9C6D3;background:radial-gradient(circle at center,#2F6BFF 0 2.6px,#fff 2.7px);',
    '  box-shadow:0 0 0 2px #fff,0 1px 3px rgba(16,40,70,.14)}',
    // 头部
    '#qaHelperPanel .hd{display:flex;align-items:center;gap:7px;padding:12px 12px 9px 18px;',
    '  cursor:move;user-select:none;position:relative;z-index:2}',
    '#qaHelperPanel .hd .arm{width:22px;height:22px;border-radius:7px;background:#EDF3FF;',
    '  display:flex;align-items:center;justify-content:center;flex:none}',
    '#qaHelperPanel .hd .name{font-size:12.5px;font-weight:600;white-space:nowrap}',
    '#qaHelperPanel .hd .tg{font-size:8.5px;padding:1.5px 6px;border-radius:999px;background:#FFF6E5;',
    '  color:#B47708;border:1px solid #F6E0B8;white-space:nowrap}',
    '#qaHelperPanel .hd .ver{margin-left:auto;font-family:Consolas,monospace;font-size:9px;color:#A9B4C1}',
    '#qaHelperPanel .hd .mini{font-size:9px;color:#A9B4C1;padding:2px 0 2px 4px;white-space:nowrap}',
    '#qaHelperPanel .bd{padding:0 0 0 6px}',
    // DATA ID 胶囊
    '#qaHelperPanel .idbar{display:flex;align-items:center;gap:8px;margin:0 12px 9px 8px;',
    '  padding:6px 11px;background:#F5F8FC;border:1px solid #EAF0F7;border-radius:999px}',
    '#qaHelperPanel .idbar .lb{font-size:8.5px;letter-spacing:.1em;color:#93A0AE;font-weight:600;flex:none}',
    '#qaHelperPanel .idbar .id{flex:1;min-width:0;text-align:center;font-family:Consolas,monospace;',
    '  font-size:10.5px;color:#16202B;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    // 三枚指标胶囊
    '#qaHelperPanel .chips3{display:flex;gap:5px;margin:0 12px 9px 8px}',
    '#qaHelperPanel .cm{flex:1;min-width:0;display:flex;align-items:baseline;gap:4px;padding:6px 9px;',
    '  justify-content:center;border-radius:999px;background:#F5F8FC;border:1px solid #EAF0F7;overflow:hidden}',
    '#qaHelperPanel .cm i{font-style:normal;font-size:8.5px;color:#93A0AE;flex:none}',
    '#qaHelperPanel .cm b{font-size:14px;font-weight:600;line-height:1;white-space:nowrap;',
    '  overflow:hidden;text-overflow:ellipsis}',
    '#qaHelperPanel .cm.red{background:#FFF5F5;border-color:#F9E0E1}',
    '#qaHelperPanel .cm.red b{color:#DC3A3F}',
    '#qaHelperPanel .cm.grn{background:#F2FBF6;border-color:#D5F0E1}',
    '#qaHelperPanel .cm.grn b{color:#0F8A47}',
    // 分段胶囊条
    '#qaHelperPanel .segs{display:flex;gap:3px;height:7px;margin:0 12px 9px 8px;overflow:hidden}',
    '#qaHelperPanel .segs .sq{flex:1;min-width:2px;height:7px;border-radius:999px;background:#E9EFF6}',
    '#qaHelperPanel .segs .sq.rej{background:#E5484D}',
    '#qaHelperPanel .segs .sq.ok{background:#22B573}',
    // 六列卡
    '#qaHelperPanel .card6{margin:0 12px 9px 8px;border:1px solid #EAF0F7;border-radius:12px;overflow:hidden}',
    '#qaHelperPanel .hd2{display:flex;align-items:center;padding:5px 10px;background:#F8FBFE;',
    '  border-bottom:1px solid #EAF0F7;font-size:8.5px;letter-spacing:.1em;color:#93A0AE;font-weight:600}',
    '#qaHelperPanel .hd2 .ok{margin-left:auto;letter-spacing:0;color:#0F8A47}',
    '#qaHelperPanel .g6{display:grid;grid-template-columns:1fr 1fr 1fr}',
    '#qaHelperPanel .g6 > div{padding:4px 9px 5px;text-align:center;border-right:1px solid #F0F5FA;',
    '  border-bottom:1px solid #F0F5FA;min-width:0}',
    '#qaHelperPanel .g6 > div:nth-child(3n){border-right:none}',
    '#qaHelperPanel .g6 > div:nth-child(n+4){border-bottom:none}',
    '#qaHelperPanel .g6 .k{font-size:8px;color:#A5B2C0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#qaHelperPanel .g6 .v{font-size:10.5px;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#qaHelperPanel .g6 .v.yn{color:#DC3A3F;font-weight:600}',
    '#qaHelperPanel .g6 .v.mono{font-family:Consolas,monospace;font-size:10px}',
    '#qaHelperPanel .g6 .empty{padding:10px;font-size:9.5px;color:#A9B4C1;grid-column:1/-1}',
    // 驳回清单
    '#qaHelperPanel .rejs{margin:0 12px 9px 8px}',
    '#qaHelperPanel .rejs .hd2{padding:0 0 4px;background:none;border-bottom:none;letter-spacing:.1em}',
    '#qaHelperPanel .rejs .hd2 .ok{margin-left:auto;color:#2F6BFF;cursor:pointer}',
    '#qaHelperPanel .rejlist{max-height:104px;overflow:auto}',
    '#qaHelperPanel .rejitem{display:flex;align-items:center;gap:6px;padding:3px 0;font-size:10px;',
    '  color:#5A6876;cursor:pointer;white-space:nowrap;overflow:hidden}',
    '#qaHelperPanel .rejitem:hover{color:#16202B}',
    '#qaHelperPanel .rejitem .n{font-family:Consolas,monospace;font-size:8.5px;color:#C63B40;',
    '  background:#FFF3F3;border:1px solid #F7D9DA;border-radius:999px;padding:1px 6px;flex:none}',
    '#qaHelperPanel .rejempty{padding:4px 0;font-size:9px;color:#A9B4C1}',
    // 动作区
    '#qaHelperPanel .acts{margin:0 12px 10px 8px;display:flex;flex-direction:column;gap:6px}',
    '#qaHelperPanel .btn{width:100%;height:30px;border:none;border-radius:999px;font-family:inherit;',
    '  font-size:11.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:6px;',
    '  position:relative;cursor:pointer;color:#fff}',
    '#qaHelperPanel .btn.pri{background:linear-gradient(180deg,#6AA0FF 0%,#2F6BFF 55%,#2458DA 100%);',
    '  box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 3px 10px rgba(47,107,255,.30)}',
    '#qaHelperPanel .btn.pri:hover{filter:brightness(1.05)}',
    '#qaHelperPanel .btn.next{flex:1;width:auto;background:linear-gradient(180deg,#43DC93 0%,#12A150 58%,#0B7F40 100%);',
    '  box-shadow:inset 0 1px 0 rgba(255,255,255,.32),0 3px 10px rgba(18,161,80,.26)}',
    '#qaHelperPanel .btn.next.arm{background:linear-gradient(180deg,#FFC062 0%,#F08A0C 58%,#C96A00 100%);',
    '  box-shadow:inset 0 1px 0 rgba(255,255,255,.32),0 3px 10px rgba(240,138,12,.28)}',
    '#qaHelperPanel .btn.rej{height:26px;font-size:10px;margin-top:5px;background:#FFF5F5;color:#C63B40;',
    '  border:1px solid #F7D9DA;box-shadow:none}',
    '#qaHelperPanel .btn.rej:hover{background:#FFEDED;border-color:#F3C6C8}',
    '#qaHelperPanel .btn .kb{position:absolute;right:8px;top:50%;transform:translateY(-50%);',
    '  font-family:Consolas,monospace;font-size:9px;font-weight:400;color:rgba(255,255,255,.85);',
    '  border:1px solid rgba(255,255,255,.42);border-radius:999px;padding:0 5px;line-height:15px;',
    '  background:transparent}',
    '#qaHelperPanel .brow{display:flex;gap:6px;align-items:center}',
    '#qaHelperPanel .circ{width:30px;height:30px;border-radius:50%;background:#F5F8FC;',
    '  border:1px solid #E4EBF3;color:#7C8A99;font-size:11px;display:flex;align-items:center;',
    '  justify-content:center;flex:none;cursor:pointer;font-family:inherit;padding:0}',
    '#qaHelperPanel .circ:hover{background:#EDF3FF;border-color:#CFE0FF;color:#2F6BFF}',
    // 状态条 / 提示
    '#qaHelperPanel .stat{margin:0 12px 9px 8px;padding:6px 11px;border-radius:12px;font-size:10px;',
    '  line-height:1.6;background:#F5F8FC;color:#5A6876;border:1px solid #EAF0F7;word-break:break-word;',
    '  white-space:pre-line}',
    '#qaHelperPanel .stat.ok{background:#F2FBF6;color:#0F8A47;border-color:#D5F0E1}',
    '#qaHelperPanel .stat.warn{background:#FFF6E5;color:#8A6000;border-color:#F6E0B8}',
    '#qaHelperPanel .stat.err{background:#FFF5F5;color:#C63B40;border-color:#F9E0E1}',
    // 底栏 + 说明
    '#qaHelperPanel .foot{display:flex;align-items:center;gap:6px;padding:7px 12px 8px 8px;',
    '  border-top:1px solid #F0F5FA;background:#FCFDFF}',
    '#qaHelperPanel .ring{width:10px;height:10px;border-radius:50%;flex:none;',
    '  background:conic-gradient(#2F6BFF 0 0%,#E4EBF3 0 100%)}',
    '#qaHelperPanel .foot .st{font-size:9px;color:#93A0AE}',
    '#qaHelperPanel .hbtn{margin-left:auto;font-size:9px;color:#5A6876;display:flex;align-items:center;',
    '  gap:3px;padding:3px 8px;border:1px solid #E4EBF3;border-radius:999px;background:#fff;',
    '  cursor:pointer;font-family:inherit;white-space:nowrap}',
    '#qaHelperPanel .hbtn:hover{background:#F5F8FC}',
    '#qaHelperPanel .help{padding:6px 12px 8px 8px;border-top:1px solid #F0F5FA;background:#FBFDFF}',
    '#qaHelperPanel .help .row{display:flex;align-items:flex-start;gap:6px;padding:2.5px 0}',
    '#qaHelperPanel .help .row .k{font-family:Consolas,monospace;font-size:8px;min-width:22px;',
    '  text-align:center;border:1px solid #DCE5EE;border-radius:999px;padding:1px 4px;color:#5A6876;',
    '  background:#fff;flex:none}',
    '#qaHelperPanel .help .row .t{font-size:9px;color:#93A0AE;line-height:1.5}',
    '#qaHelperPanel .help .row .t b{color:#5A6876;font-weight:600}',
    // 设置 / 诊断 / 输入
    '#qaHelperPanel .setbox{margin:0 12px 9px 8px;padding:8px 10px;border:1px solid #EAF0F7;',
    '  border-radius:12px;background:#FBFDFF}',
    '#qaHelperPanel .setbox .fld{margin-bottom:6px}',
    '#qaHelperPanel .fld .k{font-size:8.5px;color:#A5B2C0;margin-bottom:3px}',
    '#qaHelperPanel input{width:100%;border:1px solid #DCE5EE;border-radius:999px;padding:5px 10px;',
    '  text-align:center;font-size:11.5px;font-family:inherit;color:#16202B;background:#fff}',
    '#qaHelperPanel textarea{width:100%;height:104px;margin-top:6px;border:1px solid #DCE5EE;',
    '  border-radius:10px;padding:6px;font-family:Consolas,monospace;font-size:10px;',
    '  resize:vertical;background:#FAFCFE;color:#333}',
    '#qaHelperPanel .sbtn{width:100%;height:26px;border-radius:999px;border:1px solid #E4EBF3;',
    '  background:#F5F8FC;color:#4A5867;font-size:10px;font-family:inherit;cursor:pointer}',
    '#qaHelperPanel .sbtn:hover{background:#EDF3FF;border-color:#CFE0FF;color:#2F6BFF}',
    '#qaHelperPanel .sbtn.on{background:#EDF3FF;border-color:#CFE0FF;color:#2F6BFF;font-weight:600}',
    '#qaHelperPanel .trio{display:flex;gap:5px}',
    '#qaHelperPanel .trio .sbtn{flex:1}',
    // 飞书页整体放大：320 宽 / 大按钮 34 / 小按钮 28 / 六列 11.5
    '#qaHelperPanel:not(.compact) .btn.pri{height:34px;font-size:12.5px}',
    '#qaHelperPanel:not(.compact) .trio .sbtn{height:28px;font-size:10.5px}',
    '#qaHelperPanel:not(.compact) .g6 .k{font-size:8.5px}',
    '#qaHelperPanel:not(.compact) .g6 .v{font-size:12px}',
    '#qaHelperPanel:not(.compact) .g6 > div{padding:6px 11px 7px}',
    '#qaHelperPanel:not(.compact) .mini-sum{font-size:9px}',
    '#qaHelperPanel:not(.compact) .idbar .id{font-size:11px}',
    // 按钮内的图标 / 文案（收起态只留图标）
    '#qaHelperPanel .btn .ic{display:inline-flex;align-items:center;line-height:1}',
    '#qaHelperPanel .btn .tx{white-space:nowrap}',
    '#qaHelperPanel .mini-sum{display:none;font-size:8.5px;color:#A5B2C0;margin:-3px 0 1px;',
    '  text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#qaHelperPanel .hidden{display:none!important}',
    // ---------- 收起态 ----------
    '#qaHelperPanel.collapsed .hd{padding:7px 10px 2px 18px}',
    '#qaHelperPanel.collapsed .hd .name{font-size:11px}',
    '#qaHelperPanel.collapsed .hd .ver{display:none}',
    '#qaHelperPanel.collapsed .hd .mini{font-size:8.5px;margin-left:auto}',
    '#qaHelperPanel.collapsed .idbar,#qaHelperPanel.collapsed .card6,#qaHelperPanel.collapsed .rejs,',
    '  #qaHelperPanel.collapsed .setbox,#qaHelperPanel.collapsed #qahDiagBox,',
    '  #qaHelperPanel.collapsed .foot,#qaHelperPanel.collapsed .help,',
    '  #qaHelperPanel.collapsed .stat{display:none}',
    // 平台：指标胶囊 + 两枚圆钮 + 分段条，两排约 84px；关节轨道保留
    '#qaHelperPanel.compact.collapsed .bd{display:flex;flex-wrap:wrap;align-items:center;padding:0 10px 8px}',
    '#qaHelperPanel.compact.collapsed .chips3{order:1;flex:1 1 auto;min-width:0;margin:0 7px 0 0;gap:4px}',
    '#qaHelperPanel.compact.collapsed .cm{padding:3px 7px;gap:3px}',
    '#qaHelperPanel.compact.collapsed .cm i{font-size:8px}',
    '#qaHelperPanel.compact.collapsed .cm b{font-size:12px}',
    '#qaHelperPanel.compact.collapsed .acts{order:2;flex:none;flex-direction:row;gap:6px;margin:0}',
    '#qaHelperPanel.compact.collapsed .btn{width:28px;height:28px;border-radius:50%;padding:0;font-size:0;gap:0}',
    '#qaHelperPanel.compact.collapsed .btn.next{flex:none;width:28px}',
    '#qaHelperPanel.compact.collapsed .btn .tx,#qaHelperPanel.compact.collapsed .btn .kb{display:none}',
    '#qaHelperPanel.compact.collapsed .btn .ic{font-size:14px}',
    '#qaHelperPanel.compact.collapsed .brow{gap:6px}',
    '#qaHelperPanel.compact.collapsed .circ{display:none}',
    '#qaHelperPanel.compact.collapsed .segs{order:3;flex:1 1 100%;margin:7px 0 0}',
    // 飞书：状态/六列/底栏全收起，只留大按钮 + 三小按钮 + 一行摘要
    '#qaHelperPanel:not(.compact).collapsed .bd{display:block;padding:0}',
    '#qaHelperPanel:not(.compact).collapsed .acts{margin:0 12px 9px 8px;gap:6px}',
    '#qaHelperPanel:not(.compact).collapsed .mini-sum{display:block}',
    '#qaHelperPanel:not(.compact).collapsed #qahModeBtn,#qaHelperPanel:not(.compact).collapsed .bcopy{display:none}',
    // ---------- 双模式：B 新表胶囊态 ----------
    '#qaHelperPanel .bsum{display:none;font-size:9.5px;color:#5A6876;margin:-3px 0 1px;',
    '  text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#qaHelperPanel .btn.mode{height:30px;background:linear-gradient(180deg,#F26064 0%,#D9363B 58%,#C22E33 100%);',
    '  border:1px solid #C22E33;color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 3px 10px rgba(217,54,59,.28)}',
    '#qaHelperPanel .btn.mode:hover{filter:brightness(1.03)}',
    '#qaHelperPanel .btn.mode .ic{color:#FFD23F}',
    '#qaHelperPanel.mode-b .btn.mode{background:linear-gradient(180deg,#F26064 0%,#D9363B 58%,#C22E33 100%);',
    '  box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 3px 10px rgba(217,54,59,.28);color:#fff}',
    '#qaHelperPanel.mode-b .btn.mode .ic{color:#FFD23F}',
    '#qaHelperPanel.mode-b .card6,#qaHelperPanel.mode-b .trio,#qaHelperPanel.mode-b #qahAutoAll,',
    '  #qaHelperPanel.mode-b #qahStat,#qaHelperPanel.mode-b #qahSum{display:none}',
    '#qaHelperPanel.mode-b .bsum{display:block}',
    '#qaHelperPanel.mode-b .bcopy{display:block}'
  ].join('\n');

  function buildPanel(title, bodyHtml, compact, joint2) {
    var panel = document.createElement('div');
    panel.id = PANEL_ID;
    if (compact) panel.classList.add('compact');
    panel.innerHTML = [
      '<style>' + PANEL_CSS + '</style>',
      '<div class="rail"><i style="top:46px"></i><i style="top:' + (joint2 || 262) + 'px"></i></div>',
      '<div class="hd">',
      '<span class="arm">' + armSvg(compact ? '#2F6BFF' : '#12A150') + '</span>',
      '<span class="name">' + title + '</span>',
      compact ? '<span class="tg">质检中</span>' : '',
      '<span class="ver">v' + SCRIPT_VER + '</span>',
      '<span class="mini">收起 ▲</span>',
      '</div>',
      '<div class="bd">' + bodyHtml + '</div>'
    ].join('');
    try { mountPoint().appendChild(panel); } catch (e) { document.body.appendChild(panel); }
    panelNode = panel;

    // 拖拽
    var hd = panel.querySelector('.hd');
    var mini = panel.querySelector('.mini');
    var dragging = false, offX = 0, offY = 0;
    hd.addEventListener('mousedown', function (e) {
      if (e.target === mini) return;
      dragging = true;
      var rect = panel.getBoundingClientRect();
      offX = e.clientX - rect.left;
      offY = e.clientY - rect.top;
      panel.style.right = 'auto';
      panel.style.left = rect.left + 'px';
      panel.style.top = rect.top + 'px';
      e.preventDefault();
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      panel.style.left = (e.clientX - offX) + 'px';
      panel.style.top = (e.clientY - offY) + 'px';
    });
    document.addEventListener('mouseup', function () { dragging = false; });
    mini.addEventListener('click', function (e) {
      e.stopPropagation();
      panel.classList.toggle('collapsed');
      mini.textContent = panel.classList.contains('collapsed') ? '展开 ▼' : '收起 ▲';
    });

    // 使用说明：默认收起，状态记在 qa_help_open
    var ht = panel.querySelector('#qahHelpToggle');
    var hb = panel.querySelector('#qahHelp');
    if (ht && hb) {
      var open = String(gmGet('qa_help_open', '0')) === '1';
      var paintHelp = function () {
        if (open) { hb.classList.remove('hidden'); ht.textContent = '⌨ 使用说明 ⌃'; }
        else { hb.classList.add('hidden'); ht.textContent = '⌨ 使用说明 ⌄'; }
      };
      ht.addEventListener('click', function (e) {
        e.stopPropagation();
        open = !open;
        gmSet('qa_help_open', open ? '1' : '0');
        paintHelp();
      });
      paintHelp();
    }
    return panel;
  }

  // ============================================================
  // 本页诊断（两页共用底座，换电脑第一步就点它）
  // ============================================================
  function diagBase(L) {
    function add(s) { L.push(s); }
    add('===== 质检助手 v' + SCRIPT_VER + ' 本页诊断 =====');
    add('时间=' + new Date().toLocaleString());
    add('URL=' + location.href);
    add('域名=' + location.hostname + ' | 协议=' + location.protocol);
    add('域名落在 x2robot.com=' + /(^|\.)x2robot\.com$/i.test(location.hostname));
    add('在 iframe 内=' + (window.top !== window));
    add('页面类型=' + (IS_PLATFORM ? '平台' : '飞书'));
    add('注入标记=' + (document.getElementById(ALIVE_ID) ? '在（脚本已执行）' : '不在（脚本没跑到这一步）'));
    add('面板数=' + document.querySelectorAll('#' + PANEL_ID).length);
    var gi = '不可读（沙箱隔离，正常现象）';
    try { if (typeof GM_info !== 'undefined' && GM_info.script) gi = GM_info.script.version; } catch (e) {}
    add('油猴脚本版本=' + gi);
    add('GM_setClipboard=' + (typeof GM_setClipboard === 'function' ? '可用' : '不可用'));
    add('GM_getValue/GM_setValue=' +
        (typeof GM_getValue === 'function' && typeof GM_setValue === 'function' ? '可用' : '不可用'));
    add('GM_addValueChangeListener=' +
        (typeof GM_addValueChangeListener === 'function' ? '可用' : '不可用（走轮询兜底）'));
    add('localStorage=' + (function () {
      try { localStorage.setItem('__qa_t', '1'); localStorage.removeItem('__qa_t'); return '可写'; }
      catch (e) { return '不可写 ' + e.name; }
    })());
    var fs = document.querySelectorAll('iframe'), same = 0;
    for (var i = 0; i < fs.length; i++) {
      try { if (fs[i].contentDocument) same++; } catch (e) {}
    }
    add('iframe 总数=' + fs.length + ' | 同源可读=' + same);
    return L;
  }
  function diagDump(L, outId) {
    var out = document.getElementById(outId);
    if (out) out.value = L.join('\n');
    try { console.log(L.join('\n')); } catch (e) {}
    gmClip(L.join('\n'));
    notify('诊断结果已显示，并复制到剪贴板');
  }

  // ============================================================
  // 分段卡片读取（v5.3 新增）
  // 平台的分段是虚拟列表卡片：div[data-entry-key="part-N"]。
  // 只有真正看过 DOM 才知道哪段被驳回、驳回原因是什么，
  // 所以「错误数 / 错误明细 / 是否有误」三列都建立在下面这套读取上。
  // ============================================================
  function allDocs() {
    var out = [];
    function scan(win) {
      try { if (win.document) out.push(win.document); } catch (e) {}
      try { for (var i = 0; i < win.frames.length; i++) scan(win.frames[i]); } catch (e) {}
    }
    scan(window);
    return out;
  }
  function qsaAll(sel) {
    var out = [], ds = allDocs();
    for (var i = 0; i < ds.length; i++) {
      var n = ds[i].querySelectorAll(sel);
      for (var j = 0; j < n.length; j++) out.push(n[j]);
    }
    return out;
  }
  function findCards() {
    var raw = qsaAll('div[data-entry-key^="part-"]');
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var k = raw[i].getAttribute('data-entry-key') || '';
      if (!/^part-\d+$/.test(k)) continue;
      out.push(raw[i]);
    }
    return out;
  }
  function cardNum(card) {
    var k = '';
    try { k = card.getAttribute('data-entry-key') || ''; } catch (e) {}
    var m = k.match(/^part-(\d+)$/);
    // entry-key 从 0 起，页面上人看到的是从 1 起，明细里输出人看到的号
    return m ? parseInt(m[1], 10) + 1 : 0;
  }
  function isRejectedCard(card) {
    var cn = '';
    try { cn = String(card.className || ''); } catch (e) {}
    try { cn += ' ' + String(card.getAttribute('class') || ''); } catch (e) {}
    if (/_entryCard_danger|_entryCard_reject|_entryCard_error/i.test(cn)) return true;
    try {
      // 驳回后卡片上会挂一条「待处理」提示条
      if (card.querySelector('[class*="_reviewNote_pending_"]')) return true;
      if (card.querySelector('[class*="_reviewNote_danger"],[class*="_reviewNote_reject"]')) return true;
    } catch (e) {}
    return false;
  }
  function cardReason(card) {
    try {
      var n = card.querySelector('[class*="_reviewNote"]');
      if (n) {
        var t = String(n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim();
        t = t.replace(/^驳回原因[:：]\s*/, '').replace(/^驳回[:：]\s*/, '');
        if (t) return t;
      }
    } catch (e) {}
    try {
      var d = card.querySelector('[class*="_danger_"],[class*="_rejectReason"]');
      if (d) {
        var t2 = String(d.innerText || d.textContent || '').replace(/\s+/g, ' ').trim();
        if (t2 && t2.length < 80) return t2;
      }
    } catch (e) {}
    return '';
  }
  function readCardsInfo() {
    var cards = findCards(), rej = [], unf = [], pass = [];
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var bad = isRejectedCard(c);
      if (bad) rej.push({ num: cardNum(c), reason: cardReason(c), card: c });
      var cn = '';
      try { cn = String(c.className || ''); } catch (e) {}
      var done = /_entryCard_success|_entryCard_done|_entryCard_passed/i.test(cn);
      if (done && !bad) pass.push({ num: cardNum(c), card: c });
      if (!done && !bad) unf.push({ num: cardNum(c), card: c });
    }
    return { total: cards.length, rejected: rej, passed: pass,
             unfinished: unf.length, unfinishedCards: unf };
  }
  // 找页面上的按钮：精确文字匹配、可见、未禁用；绝不匹配「全部通过」这类批量按钮
  function normText(s) {
    return String(s || '').replace(/\s+/g, '').replace(/[「」『』]/g, '');
  }
  function findBtn(scope, names) {
    if (!scope || !scope.querySelectorAll) return null;
    var btns = scope.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      if (b.disabled) continue;
      var r = b.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      var t = normText(b.innerText || b.textContent);
      for (var j = 0; j < names.length; j++) {
        if (t === normText(names[j])) return b;
      }
    }
    return null;
  }
  function globalPassBtn() {
    var ds = allDocs();
    for (var i = 0; i < ds.length; i++) {
      var b = findBtn(ds[i], ['通过', '取消通过']);
      if (b) return b;
    }
    return null;
  }
  var lastClickedCard = null;
  function wireCardTracking() {
    document.addEventListener('click', function (e) {
      try {
        var el = e.target;
        while (el && el !== document.body) {
          if (el.getAttribute && /^part-\d+$/.test(el.getAttribute('data-entry-key') || '')) {
            lastClickedCard = el; return;
          }
          el = el.parentElement;
        }
      } catch (err) {}
    }, true);
  }
  // 一个分段卡片是否处于「正在编辑」态：平台会在卡片头部挂一个蓝色「正在编辑」标记
  function cardIsEditing(card) {
    if (!card) return false;
    var cn = '';
    try { cn = String(card.className || ''); } catch (e) {}
    if (/_entryCard_(editing|active|selected|current)/i.test(cn)) return true;
    try {
      if (String(card.innerText || '').indexOf('正在编辑') >= 0) return true;
    } catch (e) {}
    return false;
  }
  // 只有见过「正在编辑」标记，才敢用它来判断进编辑态成功与否
  var badgeSeen = false;
  function scanBadge() {
    if (badgeSeen) return true;
    var cards = findCards();
    for (var i = 0; i < cards.length; i++) {
      try {
        if (String(cards[i].innerText || '').indexOf('正在编辑') >= 0) { badgeSeen = true; return true; }
      } catch (e) {}
    }
    return badgeSeen;
  }
  function currentCard() {
    var cards = findCards(), i;
    // ① 正在编辑的那张就是"当前"
    for (i = 0; i < cards.length; i++) if (cardIsEditing(cards[i])) return cards[i];
    // ② 兜底：用户最后点过的那张
    if (lastClickedCard && document.contains(lastClickedCard)) return lastClickedCard;
    return null;
  }
  // 点卡片顶部「分段标注N」这一行：平台的编辑态多半挂在这个标题上
  function clickCardTitle(card) {
    try {
      var nodes = card.querySelectorAll('span,div,a');
      for (var i = 0; i < nodes.length; i++) {
        var t = String(nodes[i].textContent || '').replace(/\s+/g, '');
        if (t && t.length < 16 && /^分段标注\d+$/.test(t)) { nodes[i].click(); return true; }
      }
    } catch (e) {}
    return false;
  }
  // 把某分段切进编辑态：点卡片 → 校验 → 点标题 → 校验；成功与否都如实回报
  function enterSegment(card, done) {
    if (!card) { if (done) done(false); return; }
    try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    if (cardIsEditing(card)) { if (done) done(true); return; }
    try { card.click(); } catch (e) {}
    setTimeout(function () {
      if (cardIsEditing(card)) { if (done) done(true); return; }
      clickCardTitle(card);
      setTimeout(function () {
        if (done) done(cardIsEditing(card));
      }, 130);
    }, 130);
  }
  function jumpCard(card) {
    if (!card) return;
    enterSegment(card, function () {});
    try {
      card.style.outline = '2px solid #ff4d4f';
      card.style.outlineOffset = '-2px';
      setTimeout(function () { try { card.style.outline = ''; } catch (e) {} }, 1800);
    } catch (e) {}
  }

  // ============================================================
  // 平台页
  // ============================================================
  function platformPage() {
    buildPanel('质检助手', [
      '<div class="idbar"><span class="lb">DATA ID</span><span class="id" id="qahId">读取中…</span></div>',
      '<div class="chips3">',
      '  <div class="cm"><i>分段</i><b id="qahSeg">-</b></div>',
      '  <div class="cm red"><i>驳回</i><b id="qahRej">0 个</b></div>',
      '  <div class="cm grn"><i>未完成</i><b id="qahUndone">-</b></div>',
      '</div>',
      '<div class="segs" id="qahSegs"></div>',
      '<div class="card6">',
      '  <div class="hd2">六列预览<span class="ok" id="qahPrevOk">读取中</span></div>',
      '  <div class="g6" id="qahPrev"><div class="empty">读取中…</div></div>',
      '</div>',
      '<div class="rejs">',
      '  <div class="hd2">驳回清单<span class="ok" id="qahRejToggle">展开 ›</span></div>',
      '  <div id="qahRejBox" class="hidden">',
      '    <div class="rejlist" id="qahRejList"></div>',
      '    <button class="btn rej" id="qahPassRej">↩ 通过当前驳回分段</button>',
      '  </div>',
      '</div>',
      '<div class="acts">',
      '  <button class="btn pri" id="qahCopy"><span class="ic">📋</span><span class="tx">读取六列</span><span class="kb">C</span></button>',
      '  <div class="brow">',
      '    <button class="btn next" id="qahNext"><span class="ic">✓</span><span class="tx">全部通过</span><span class="kb">N</span></button>',
      '    <button class="circ" id="qahSetToggle">⚙</button>',
      '    <button class="circ" id="qahDiagBtn">?</button>',
      '  </div>',
      '</div>',
      '<div id="qahSetBox" class="setbox hidden">',
      '  <div class="fld"><div class="k">质检人</div><input type="text" id="qahPerson"></div>',
      '  <div class="fld"><div class="k">是否有误（auto=按驳回自动判定）</div><input type="text" id="qahVerdict" placeholder="auto / 是 / 否"></div>',
      '  <button class="sbtn" id="qahKeyToggle">⌨ 快捷键</button>',
      '</div>',
      '<div id="qahDiagBox" class="hidden" style="margin:0 12px 9px 8px">',
      '  <textarea id="qahDiagOut" readonly placeholder="诊断结果会出现在这里，已自动复制"></textarea>',
      '</div>',
      '<div class="foot"><div class="ring" id="qahRing"></div><span class="st" id="qahProg">—</span>',
      '  <button class="hbtn" id="qahHelpToggle">⌨ 使用说明 ⌄</button></div>',
      '<div class="help hidden" id="qahHelp">',
      '  <div class="row"><span class="k">W S</span><span class="t">上 / 下分段（同时切进编辑态）</span></div>',
      '  <div class="row"><span class="k">F</span><span class="t">回放当前分段</span></div>',
      '  <div class="row"><span class="k">A</span><span class="t">通过当前分段</span></div>',
      '  <div class="row"><span class="k">D</span><span class="t">驳回；原因框里 <b>Enter</b> 确认、<b>Shift+Enter</b> 换行</span></div>',
      '  <div class="row"><span class="k">Q</span><span class="t">跳到下一个未完成 / 驳回分段</span></div>',
      '  <div class="row"><span class="k">Esc</span><span class="t">退出描述框焦点；框内切段用 <b>Alt+W/S</b></span></div>',
      '  <div class="row"><span class="k">六列</span><span class="t">日期 / 质检人 / 分段数 / 是否有误 / 错误数 / 错误明细</span></div>',
      '</div>'
    ].join(''), true, 292);

    toggleBox('qahSetToggle', 'qahSetBox');
    toggleBox('qahDiagBtn', 'qahDiagBox');
    toggleBox('qahRejToggle', 'qahRejBox');
    // 展开/收起文案跟着走
    var elRejTg = document.getElementById('qahRejToggle');
    if (elRejTg) elRejTg.addEventListener('click', function () {
      setTimeout(function () {
        var bx = document.getElementById('qahRejBox');
        if (bx && elRejTg) elRejTg.textContent = bx.classList.contains('hidden') ? '展开 ›' : '收起 ⌃';
      }, 0);
    });
    wireCardTracking();

    var elId = document.getElementById('qahId');
    var elSeg = document.getElementById('qahSeg');
    var elRej = document.getElementById('qahRej');
    var elPrev = document.getElementById('qahPrev');
    var elUndone = document.getElementById('qahUndone');
    var elRing = document.getElementById('qahRing');
    var elProg = document.getElementById('qahProg');
    var elPrevOk = document.getElementById('qahPrevOk');
    var elPerson = document.getElementById('qahPerson');
    var elVerdict = document.getElementById('qahVerdict');
    elPerson.value = CFG.person;
    elVerdict.value = CFG.verdict;

    function normVerdict(v) {
      var s = String(v || '').trim();
      if (s === '是' || s === '否') return s;
      return 'auto';
    }
    function saveCfg() {
      CFG.person = elPerson.value.trim() || '邹林均';
      CFG.verdict = normVerdict(elVerdict.value);
      gmSet('qa_person', CFG.person);
      gmSet('qa_verdict', CFG.verdict);
      refreshPreview(true);
    }
    elPerson.addEventListener('change', saveCfg);
    elVerdict.addEventListener('change', saveCfg);

    // 平台内容可能在同源 iframe 内，递归收集所有 frame 的文本
    function getPlatformText() {
      var texts = [];
      function scan(win) {
        try { if (win.document && win.document.body) texts.push(win.document.body.innerText || ''); } catch (e) {}
        try { for (var i = 0; i < win.frames.length; i++) scan(win.frames[i]); } catch (e) {}
      }
      scan(window);
      return texts.join('\n');
    }
    function readPlatform() {
      var text = getPlatformText();
      var id = '', seg = '', m;
      m = text.match(/数据ID[:：]\s*([A-Za-z0-9_-]{6,})/);
      if (m) id = m[1].trim();
      // 总分段数只认「part · N 条」；不再退到「N 条未处理」（那是未处理数，不是总数）
      m = text.match(/part\s*[·・•]\s*(\d+)\s*条/) || text.match(/part[^\d]{0,6}?(\d+)\s*条/);
      if (m) seg = m[1];
      var info = readCardsInfo();
      if (!seg && info.total) seg = String(info.total);
      return { id: id, seg: seg, info: info };
    }
    // 读取视频总时长（秒）：优先原生 <video>.duration；兜底解析播放器时间文字「当前/总分:秒:帧」；
    // 都读不到返回空串（B 模式 H 列留空，不硬填）。末段为帧/百分秒，不计入秒数。
    function readVideoSec() {
      var v = null;
      try {
        var ds = allDocs();
        for (var di = 0; di < ds.length && !v; di++) v = ds[di].querySelector('video');
        if (!v) v = document.querySelector('video');
      } catch (e) {}
      if (v) {
        try {
          var d = Number(v.duration);
          if (isFinite(d) && d > 0) return Math.round(d);
        } catch (e) {}
      }
      var text = getPlatformText();
      // 三段式：分:秒:帧 / 分:秒:帧
      var m = text.match(/(\d{1,3}):(\d{1,2}):(\d{1,2})\s*\/\s*(\d{1,3}):(\d{1,2}):(\d{1,2})/);
      if (m) return parseInt(m[4], 10) * 60 + parseInt(m[5], 10);
      // 两段式兜底：分:秒 / 分:秒
      m = text.match(/(\d{1,3}):(\d{1,2})\s*\/\s*(\d{1,3}):(\d{1,2})/);
      if (m) return parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
      return '';
    }
    function buildPayload() {
      var p = readPlatform();
      var rej = p.info.rejected;
      var errCount = rej.length;
      var autoVerdict = errCount > 0 ? '是' : '否';
      var verdict = (CFG.verdict === '是' || CFG.verdict === '否') ? CFG.verdict : autoVerdict;
      var detail = errCount > 0 ? '"' + rej.map(function (r) { return r.num; }).join(',') + '"' : '';
      return {
        v: PAYLOAD_V,
        id: p.id,
        seg: p.seg,
        err: errCount,
        verdict: verdict,
        rej: rej.map(function (r) { return { num: r.num, reason: r.reason }; }),
        cols: [fmtDate(), CFG.person, p.seg, verdict, String(errCount), detail],
        durSec: readVideoSec(),
        ts: Date.now()
      };
    }

    var lastSig = '';
    // 完成后自动读取六列：同一条任务只触发一次，DATA ID 变化即复位
    var autoCopied = false;
    var autoTaskId = '';
    function escHtml(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    // 六列渲染成 3×2 胶囊格
    function renderCols(cols) {
      if (!elPrev) return;
      var out = [];
      for (var i = 0; i < 6; i++) {
        var v = cols[i] == null ? '' : String(cols[i]);
        var cls = 'v' + (i === 5 ? ' mono' : '') + (i === 3 && v === '是' ? ' yn' : '');
        out.push('<div><div class="k">' + COL_NAMES[i] + '</div><div class="' + cls + '">' +
          escHtml(v || '(空)') + '</div></div>');
      }
      elPrev.innerHTML = out.join('');
      elPrev.title = cols.map(function (c, i) {
        return COL_NAMES[i] + ': ' + (c || '(空)');
      }).join('\n');
      if (elPrevOk) {
        var miss = 0;
        for (var k = 0; k < cols.length; k++) if (!String(cols[k] || '').trim()) miss++;
        elPrevOk.textContent = miss ? ('缺 ' + miss + ' 列') : '6 / 6 完整';
        elPrevOk.style.color = miss ? '#C63B40' : '#0F8A47';
      }
    }
    // 分段胶囊条：一段一根，通过填绿、驳回填红、没动过的保持浅灰
    function renderSegs(info) {
      var box = document.getElementById('qahSegs');
      if (!box) return;
      var total = info.total || 0;
      if (!total) { box.innerHTML = ''; box.title = ''; return; }
      var cap = Math.min(total, 60);
      var rejSet = {}, okSet = {};
      info.rejected.forEach(function (r) { rejSet[r.num] = 1; });
      (info.passed || []).forEach(function (p) { okSet[p.num] = 1; });
      var out = [];
      for (var i = 1; i <= cap; i++) {
        out.push('<span class="sq' + (rejSet[i] ? ' rej' : (okSet[i] ? ' ok' : '')) + '"></span>');
      }
      box.innerHTML = out.join('');
      box.title = '共 ' + total + ' 段 · 通过 ' + (info.passed || []).length +
        ' · 驳回 ' + info.rejected.length + (info.rejected.length
          ? '（' + info.rejected.map(function (r) { return '第' + r.num + '段'; }).join('、') + '）'
          : '');
    }
    function renderRejList(rej) {
      var box = document.getElementById('qahRejList');
      if (!box) return;
      box.innerHTML = '';
      if (!rej.length) {
        var e = document.createElement('div');
        e.className = 'rejempty';
        e.textContent = '没有驳回分段';
        box.appendChild(e);
        return;
      }
      for (var i = 0; i < rej.length; i++) {
        (function (item) {
          var d = document.createElement('div');
          d.className = 'rejitem';
          var n = document.createElement('span');
          n.className = 'n';
          n.textContent = '第' + item.num + '段';
          d.appendChild(n);
          var txt = item.reason ? ' · ' + item.reason : ' · （平台未给出原因）';
          d.appendChild(document.createTextNode(txt));
          d.addEventListener('click', function () {
            jumpCard(item.card);
            notify('已跳到第' + item.num + '段');
          });
          box.appendChild(d);
        })(rej[i]);
      }
    }
    function refreshPreview(force) {
      scanBadge();
      var p = readPlatform();
      var info = p.info;
      var rejNums = info.rejected.map(function (r) { return r.num; }).join(',');
      var sig = p.id + '|' + p.seg + '|' + rejNums + '|' + info.unfinished + '|' + CFG.verdict + '|' + CFG.person;
      if (!force && sig === lastSig) return;
      lastSig = sig;

      // 切到下一条任务（DATA ID 变化）后，复位自动读取标记
      if (p.id && p.id !== autoTaskId) { autoTaskId = p.id; autoCopied = false; }

      elId.textContent = p.id || '未读到（请停在任务详情页）';
      elSeg.textContent = p.seg || '-';
      elRej.textContent = info.rejected.length ? (info.rejected.length + ' 个') : '0 个';
      elRej.title = info.rejected.map(function (r) {
        return '第' + r.num + '段：' + (r.reason || '无原因');
      }).join('\n') || '没有驳回分段';
      if (elUndone) elUndone.textContent = (typeof info.unfinished === 'number') ? String(info.unfinished) : '-';

      var payload = buildPayload();
      renderCols(payload.cols);
      renderSegs(info);

      var total = info.total || 0;
      var done = total > 0 ? Math.max(0, total - (info.unfinished || 0)) : 0;
      var pct = total > 0 ? Math.round(done / total * 100) : 0;
      if (elRing) elRing.style.background = 'conic-gradient(#2F6BFF 0 ' + pct + '%, #E4EBF3 ' + pct + '% 100%)';
      if (elProg) elProg.textContent = total > 0 ? (done + ' / ' + total + ' 段已处理') : '未识别分段';

      renderRejList(info.rejected);

      // 全部分段处理完（未完成=0，驳回也算已处理）后自动读取一次六列；同一条任务只触发一次
      if (!autoCopied && p.id && info.total > 0 && info.unfinished === 0) {
        autoCopied = true;
        saveCfg();
        gmClip(payload.cols.join('\t'));
        gmSet(PAYLOAD_KEY, JSON.stringify(payload));
        notify('已自动读取六列：' + payload.cols.join(' | '));
      }
    }

    document.getElementById('qahCopy').addEventListener('click', function () {
      saveCfg();
      var p = buildPayload();
      if (!p.id) { notify('读不到数据ID，请停在任务详情页', true); return; }
      gmClip(p.cols.join('\t'));
      gmSet(PAYLOAD_KEY, JSON.stringify(p));
      refreshPreview(true);
      notify('已复制六列：' + p.cols.join(' | '));
    });

    // 全部通过：正常数据一点就走；有驳回时必须再点一次确认，防止误清驳回
    var armUntil = 0;
    var elNext = document.getElementById('qahNext');
    function resetNextBtn() {
      elNext.classList.remove('arm');
      elNext.innerHTML = '<span class="ic">✓</span><span class="tx">全部通过</span><span class="kb">N</span>';
    }
    elNext.addEventListener('click', function () {
      var info = readCardsInfo();
      if (info.rejected.length > 0 && Date.now() > armUntil) {
        armUntil = Date.now() + 4500;
        elNext.classList.add('arm');
        elNext.innerHTML = '<span class="ic">⚠</span><span class="tx">还有 ' + info.rejected.length +
          ' 个驳回，再点一次</span><span class="kb">N</span>';
        notify('还有 ' + info.rejected.length + ' 个驳回分段，4 秒内再点一次才全部通过', true);
        setTimeout(function () { if (Date.now() >= armUntil) resetNextBtn(); }, 4600);
        return;
      }
      armUntil = 0;
      resetNextBtn();

      var clicked = false;
      function findBtnAll(win) {
        try {
          var btns = win.document.querySelectorAll('button');
          for (var i = 0; i < btns.length; i++) {
            var t = normText(btns[i].innerText || btns[i].textContent);
            var r = btns[i].getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && t.indexOf('全部通过') === 0) {
              btns[i].click(); clicked = true; return true;
            }
          }
        } catch (e) {}
        try { for (var j = 0; j < win.frames.length; j++) { if (findBtnAll(win.frames[j])) return true; } } catch (e) {}
        return false;
      }
      findBtnAll(window);
      if (clicked) { notify('已点全部通过，等待下一条加载'); setTimeout(function () { refreshPreview(true); }, 3000); }
      else notify('未找到「全部通过」按钮', true);
    });

    // 通过单个驳回分段（L2：手动逐个，不做全自动连点）
    document.getElementById('qahPassRej').addEventListener('click', function () {
      var info = readCardsInfo();
      if (!info.rejected.length) { notify('当前没有驳回分段'); return; }
      var cur = currentCard();
      var target = (cur && isRejectedCard(cur)) ? cur : info.rejected[0].card;
      var num = cardNum(target);
      var btn = findBtn(target, ['通过', '取消通过']) || globalPassBtn();
      if (!btn) { notify('没找到「通过」按钮，请手动点第' + num + '段的通过', true); return; }
      try { btn.click(); } catch (e) { notify('点通过失败：' + e.message, true); return; }
      notify('已点通过：第' + num + '段（若弹出确认框请手动确认）');
      setTimeout(function () { refreshPreview(true); }, 1200);
    });

    // ============================================================
    // 快捷键：D 驳回 / A 通过 / Q 下一个驳回
    // 只拦截这三个键，且在输入框/可编辑区里完全不响应；
    // 默认开，⚙ 设置里可一键关（平台自身也用 A/D 时可以关掉）。
    // ============================================================
    var KEY_ON = String(gmGet('qa_keys', '1')) === '1';
    var elKeyBtn = document.getElementById('qahKeyToggle');
    function paintKeyBtn() {
      if (!elKeyBtn) return;
      elKeyBtn.classList.toggle('on', KEY_ON);
      elKeyBtn.textContent = KEY_ON ? '⌨ 快捷键 · 已开（点此关闭）' : '⌨ 快捷键 · 已关（点此开启）';
    }
    if (elKeyBtn) {
      elKeyBtn.addEventListener('click', function () {
        KEY_ON = !KEY_ON;
        gmSet('qa_keys', KEY_ON ? '1' : '0');
        paintKeyBtn();
        notify(KEY_ON ? '快捷键已开：W/S 分段 · F 回放 · A 通过 · D 驳回 · Q 下一个未完成' : '快捷键已关，页面按键交还原系统');
      });
    }
    paintKeyBtn();

    function isTyping(e) {
      var t = e.target;
      if (!t) return false;
      var tag = String(t.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (t.isContentEditable) return true;
      try { if (t.closest && t.closest('[contenteditable="true"]')) return true; } catch (err) {}
      return false;
    }
    // 驳回按钮点完后，平台会弹出原因框，把焦点送进去（只聚焦，绝不自动确认）
    function focusRejectReason() {
      var tries = 0;
      var timer = setInterval(function () {
        var box = null, i;
        var panels = qsaAll('[class*="_reasonPanel_"],[class*="_rejectReason"],[class*="_rejectPanel"]');
        for (i = 0; i < panels.length && !box; i++) {
          var ta = panels[i].querySelector('textarea');
          if (ta && ta.getBoundingClientRect().height > 0) box = ta;
        }
        if (!box) {
          var ts = qsaAll('textarea');
          for (i = 0; i < ts.length; i++) {
            var r = ts[i].getBoundingClientRect();
            var ph = String(ts[i].getAttribute('placeholder') || '');
            if (r.height > 0 && /驳回|原因|选填/.test(ph)) { box = ts[i]; break; }
          }
        }
        if (box) { try { box.focus(); } catch (err) {} clearInterval(timer); return; }
        if (++tries > 20) clearInterval(timer);
      }, 100);
    }
    // 当前打开着的「驳回原因」输入框（选填，可不填）
    function reasonBox() {
      var panels = qsaAll('[class*="_reasonPanel_"],[class*="_rejectReason"],[class*="_rejectPanel"]');
      for (var i = 0; i < panels.length; i++) {
        var ta = panels[i].querySelector('textarea');
        if (ta && ta.getBoundingClientRect().height > 0) return ta;
      }
      var ts = qsaAll('textarea');
      for (var j = 0; j < ts.length; j++) {
        var r = ts[j].getBoundingClientRect();
        var ph = String(ts[j].getAttribute('placeholder') || '');
        if (r.height > 0 && /选填|驳回|原因/.test(ph)) return ts[j];
      }
      return null;
    }
    function isReasonBox(el) {
      if (!el || el.tagName !== 'TEXTAREA') return false;
      var ph = String(el.getAttribute('placeholder') || '');
      if (/选填|驳回|原因/.test(ph)) return true;
      var p = el.parentElement, depth = 0;
      while (p && depth < 6) {
        var cn = String(p.className || '') + ' ' + String(p.id || '');
        if (/_reasonPanel_|_rejectReason|_reason_|dialog|modal|popover/i.test(cn)) return true;
        p = p.parentElement; depth++;
      }
      return false;
    }
    // 找「确认驳回」：从原因框往外一层层找，最多 8 层，绝不点别的弹窗的「确定」
    var rejectConfirmLock = false;
    function confirmReject() {
      if (rejectConfirmLock) return;
      var ta = reasonBox();
      var scope = ta ? ta.parentElement : null;
      var b = null, depth = 0;
      while (scope && depth < 8 && !b) {
        b = findBtn(scope, ['确认驳回']);
        if (!b) { scope = scope.parentElement; depth++; }
      }
      if (!b) b = findBtn(document, ['确认驳回']);
      if (!b) { notify('没找到「确认驳回」按钮，请手动点', true); return; }
      var txt = ta && ta.value ? ta.value.trim() : '';
      rejectConfirmLock = true;
      try { b.click(); } catch (err) { rejectConfirmLock = false; notify('点确认驳回失败', true); return; }
      notify('已确认驳回' + (txt ? '（原因：' + txt + '）' : '（原因为空）'));
      setTimeout(function () { rejectConfirmLock = false; refreshPreview(true); }, 800);
    }

    function keyPass() {
      var cur = currentCard();
      var btn = (cur && findBtn(cur, ['通过', '取消通过'])) || globalPassBtn();
      if (!btn) { notify('没找到「通过」按钮', true); return; }
      try { btn.click(); } catch (err) { notify('点通过失败：' + err.message, true); return; }
      notify('已通过当前分段');
      setTimeout(function () { refreshPreview(true); }, 1200);
    }
    function keyReject() {
      var cur = currentCard();
      var btn = (cur && findBtn(cur, ['驳回'])) || null;
      if (!btn) {
        var ds = allDocs();
        for (var i = 0; i < ds.length && !btn; i++) btn = findBtn(ds[i], ['驳回']);
      }
      if (!btn) { notify('没找到「驳回」按钮', true); return; }
      try { btn.click(); } catch (err) { notify('点驳回失败：' + err.message, true); return; }
      notify('已点驳回，填好原因后按 Enter 确认（Shift+Enter 换行）');
      focusRejectReason();
    }
    function keyNext() {
      var info = readCardsInfo();
      var cur = currentCard();
      // 驳回模式：在驳回分段里循环；正常模式：在未完成分段里循环
      var list = info.rejected.length ? info.rejected : info.unfinishedCards;
      if (!list.length) { notify('没有未完成分段'); return; }
      var idx = -1;
      for (var i = 0; i < list.length; i++) if (list[i].card === cur) idx = i;
      var next = list[(idx + 1) % list.length];
      jumpCard(next.card);
      notify('已跳到第' + next.num + '段' + (next.reason ? '：' + next.reason : ''));
    }
    // W/S：上/下切一个分段，并把它切进「正在编辑」态
    function goSeg(dir) {
      var cards = findCards();
      if (!cards.length) { notify('还没读到分段卡片，请刷新页面', true); return; }
      var cur = currentCard();
      var idx = -1;
      for (var i = 0; i < cards.length; i++) if (cards[i] === cur) { idx = i; break; }
      if (idx < 0) idx = dir > 0 ? -1 : cards.length;
      var next = idx + dir;
      if (next < 0 || next >= cards.length) {
        notify(dir > 0 ? '已经是最后一个分段' : '已经是第一个分段');
        return;
      }
      var target = cards[next];
      var num = cardNum(target);
      enterSegment(target, function (ok) {
        var checkable = scanBadge();
        if (ok) {
          notify('第' + num + '段 · ' + (next + 1) + '/' + cards.length + ' · 已进入编辑');
        } else if (checkable) {
          notify('已滚到第' + num + '段，但没进编辑态：请点一下卡片标题「分段标注' + num + '」', true);
        } else {
          notify('第' + num + '段 · ' + (next + 1) + '/' + cards.length);
        }
        try { refreshPreview(true); } catch (e) {}
      });
    }
    // F：回放当前分段（优先点平台自己的回放按钮，其次把 video 倒回 0 秒）
    function findBtnLoose(scope, re) {
      var btns = (scope || document).querySelectorAll('button,[role="button"]');
      for (var i = 0; i < btns.length; i++) {
        var b = btns[i];
        if (b.disabled) continue;
        var r = b.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        var s = String(b.innerText || b.textContent || '') + ' ' +
                String(b.getAttribute('aria-label') || '') + ' ' +
                String(b.getAttribute('title') || '') + ' ' +
                String(b.className || '');
        if (re.test(s)) return b;
      }
      return null;
    }
    function keyReplay() {
      var cur = currentCard();
      var b = (cur && findBtnLoose(cur, /回放|重播/)) || findBtnLoose(document, /回放|重播/);
      if (b) {
        try { b.click(); notify('已回放当前分段'); return; } catch (e) {}
      }
      var v = (cur && cur.querySelector('video')) || document.querySelector('video');
      if (v) {
        try { v.currentTime = 0; v.play(); notify('已把视频倒回开头'); return; } catch (e) {}
      }
      notify('没找到回放按钮，请手动点一下播放器', true);
    }
    document.addEventListener('keydown', function (e) {
      if (!KEY_ON) return;
      var k = String(e.key || '').toLowerCase();
      // 驳回原因框里按 Enter = 确认驳回；Shift+Enter 换行；中文输入法选词时的回车不算
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && isReasonBox(e.target)) {
        if (e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
        try { e.stopImmediatePropagation(); } catch (err) {}
        confirmReject();
        return;
      }
      if (isTyping(e)) {
        // 输入框里：Esc 退出焦点（退出后 W/S 就能切段）
        if (e.key === 'Escape') {
          try { e.target.blur(); } catch (err) {}
          notify('已退出输入框，W/S 可以切段了');
          return;
        }
        // 输入框里想直接切段：按住 Alt，避免打字误触
        if (e.altKey && (k === 'w' || k === 's')) {
          e.preventDefault();
          goSeg(k === 'w' ? -1 : 1);
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'w') goSeg(-1);
      else if (k === 's') goSeg(1);
      else if (k === 'f') keyReplay();
      else if (k === 'd') keyReject();
      else if (k === 'a') keyPass();
      else if (k === 'q') keyNext();
      else return;
      e.preventDefault();
      e.stopPropagation();
      try { e.stopImmediatePropagation(); } catch (err) {}
    }, true);

    document.getElementById('qahDiagBtn').addEventListener('click', function () {
      var L = [];
      diagBase(L);
      var p = readPlatform();
      var info = p.info;
      L.push('===== 分段卡片 =====');
      L.push('卡片数=' + info.total + ' | 驳回=' + info.rejected.length + ' | 未完成=' + info.unfinished);
      L.push('驳回明细=' + (info.rejected.length
        ? info.rejected.map(function (r) { return '第' + r.num + '段(' + (r.reason || '无原因') + ')'; }).join(' / ')
        : '无'));
      L.push('读取到的数据ID=' + (p.id || '空'));
      L.push('读取到的分段数=' + (p.seg || '空'));
      L.push('六列=' + buildPayload().cols.join(' | '));
      L.push('视频总时长(秒)=' + (buildPayload().durSec === '' ? '读不到（留空）' : buildPayload().durSec));
      L.push('快捷键=' + (KEY_ON ? '开（W/S 上下分段 · F 回放 · A 通过 · D 驳回 · Q 下一个未完成 · 原因框 Enter 确认驳回）' : '关'));
      var curC = currentCard();
      L.push('正在编辑标记=' + (badgeSeen ? '可用（以它判断切段是否成功）' : '未发现（不做校验，只滚动）'));
      L.push('当前分段=' + (curC ? ('第' + cardNum(curC) + '段 · ' + (cardIsEditing(curC) ? '编辑中' : '非编辑态')) : '未识别'));
      L.push('GM共享数据=' + (gmGet(PAYLOAD_KEY) ? '已有' : '为空'));
      L.push('===== 结束 =====');
      diagDump(L, 'qahDiagOut');
    });

    refreshPreview(true);
    setInterval(function () { refreshPreview(false); }, 1500);
  }

  // ============================================================
  // 飞书页
  // ============================================================
  function feishuPage() {
    buildPanel('质检助手 · 飞书', [
      '<div class="stat" id="qahStat">就绪 · 等待平台数据</div>',
      '<div class="idbar"><span class="lb">DATA ID</span><span class="id" id="qahId">等待平台读取…</span></div>',
      '<div class="card6">',
      '  <div class="hd2">待写入六列<span class="ok">6 列</span></div>',
      '  <div class="g6" id="qahPrev"><div class="empty">等待平台页点「读取六列」</div></div>',
      '</div>',
      '<div class="acts">',
      '  <div class="mini-sum" id="qahSum">—</div>',
      '  <div class="bsum hidden" id="qahBSum">—</div>',
      '  <button class="btn pri" id="qahAutoAll">🚀 一键粘贴到当前格</button>',
      '  <button class="btn mode" id="qahModeBtn"><span class="ic">⚡</span><span class="tx">切换模式（老表）</span></button>',
      '  <button class="sbtn bcopy hidden" id="qahCopyB">📋 复制新表八列</button>',
      '  <div class="trio">',
      '    <button class="sbtn" id="qahCopy">📋 复制六列</button>',
      '    <button class="sbtn" id="qahReload">↻ 刷新</button>',
      '    <button class="sbtn" id="qahDiagToggle">🛠 排错</button>',
      '  </div>',
      '</div>',
      '<div id="qahDiagBox" class="hidden" style="margin:0 12px 9px 8px">',
      '  <button class="sbtn" id="qahDiag" style="margin-bottom:2px">采集环境自检（自动复制）</button>',
      '  <textarea id="qahDiagOut" readonly placeholder="自检 / 运行日志会出现在这里"></textarea>',
      '  <div class="fld" style="margin-top:6px"><div class="k">同步失败时手动指定数据（按「无错误」生成六列）</div></div>',
      '  <div class="fld"><input type="text" id="qahMid" placeholder="数据ID"></div>',
      '  <div class="fld"><input type="text" id="qahMseg" placeholder="分段数，如 55"></div>',
      '  <button class="sbtn" id="qahMok">✔ 应用手动输入</button>',
      '</div>',
      '<div class="foot"><span class="st">半自动 · 最多等 60s</span>',
      '  <button class="hbtn" id="qahHelpToggle">⌨ 使用说明 ⌄</button></div>',
      '<div class="help hidden" id="qahHelp">',
      '  <div class="row"><span class="k">1</span><span class="t">平台页点「读取六列」，回这里等状态变绿</span></div>',
      '  <div class="row"><span class="k">2</span><span class="t">老表：点 <b>🚀 一键粘贴</b>，脚本自动搜 ID（最多 60 秒）</span></div>',
      '  <div class="row"><span class="k">3</span><span class="t">单击命中行的<b>质检日期</b>格（不要双击），自动粘贴六列</span></div>',
      '  <div class="row"><span class="k">新表</span><span class="t">点 <b>⚡ 切换模式</b> 到新表八列：已复制八列，点中<b>姓名</b>格后手动 Ctrl+V</span></div>',
      '  <div class="row"><span class="k">兜底</span><span class="t">没填进去就按 <b>Ctrl+V</b>，或点「📋 复制」手动粘</span></div>',
      '</div>'
    ].join(''), false, 262);
    toggleBox('qahDiagToggle', 'qahDiagBox');

    var elId = document.getElementById('qahId');
    var elPrev = document.getElementById('qahPrev');
    var current = null;
    var panel = document.getElementById(PANEL_ID);
    var gridTarget = null;
    // A=老表（六列） B=新表（八列），模式记本地，刷新保持
    var mode = String(gmGet(PANEL_MODE_KEY, 'A')) === 'B' ? 'B' : 'A';

    // 新表八列：姓名=质检人 / 日期=今天 / 标注ID / 初始分段数 / 初检通过=分段数−驳回数 /
    // 多次质检通过=空 / 任务时长秒=durSec / 是否通过=驳回0→是，否则否
    function bRow() {
      if (!current) return null;
      var seg = Number(current.seg) || 0;
      var err = Number(current.err) || 0;
      var pass = seg - err;
      var dur = (current.durSec === '' || current.durSec == null) ? '' : String(current.durSec);
      return [
        CFG.person, fmtDate(), current.id || '', String(seg),
        String(pass), '', dur, err === 0 ? '是' : '否'
      ];
    }
    function bRowText() { var r = bRow(); return r ? r.join('\t') : ''; }
    function renderBSum() {
      var el = document.getElementById('qahBSum');
      if (!el) return;
      if (!current) { el.textContent = '—'; return; }
      var seg = Number(current.seg) || 0, err = Number(current.err) || 0;
      el.textContent = (current.id || '-') + ' · ' + (seg - err) + '/' + seg;
    }
    function paintMode() {
      if (!panel) return;
      panel.classList.toggle('mode-b', mode === 'B');
      var mb = document.getElementById('qahModeBtn');
      if (mb) mb.innerHTML = mode === 'B'
        ? '<span class="ic">⚡</span><span class="tx">切换模式（新表）</span>'
        : '<span class="ic">⚡</span><span class="tx">切换模式（老表）</span>';
      var bs = document.getElementById('qahBSum');
      if (bs) bs.classList.toggle('hidden', mode !== 'B');
      var cb = document.getElementById('qahCopyB');
      if (cb) cb.classList.toggle('hidden', mode !== 'B');
      renderBSum();
    }

    function stat(msg, kind) {
      var el = document.getElementById('qahStat');
      if (!el) return;
      el.className = 'stat' + (kind ? ' ' + kind : '');
      el.textContent = msg;
    }

    var gmWeak = (typeof GM_getValue !== 'function' || typeof GM_setValue !== 'function');
    if (gmWeak) {
      stat('⚠️ 油猴存储接口不可用（已自动降级）：跨页同步失效，请在「🧪 排障」里手动指定数据ID与分段数', 'warn');
    }

    function render() {
      if (!current) return;
      elId.textContent = current.id || '-';
      var cols = current.cols || [];
      var elSum = document.getElementById('qahSum');
      if (elSum) {
        elSum.textContent = cols.length === 6
          ? [cols[0], cols[1], cols[2] + ' 段', cols[3] + (cols[4] ? ' · ' + cols[4] + ' 错' : '')].join(' · ')
          : '六列还不完整';
      }
      renderBSum();
      if (!elPrev) return;
      elPrev.innerHTML = cols.map(function (c, i) {
        var v = String(c == null ? '' : c);
        var cls = 'v' + (i === 5 ? ' mono' : '') + (i === 3 && v === '是' ? ' yn' : '');
        return '<div><div class="k">' + (COL_NAMES[i] || ('列' + (i + 1))) + '</div>' +
          '<div class="' + cls + '">' + v.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div></div>';
      }).join('');
    }
    function acceptPayload(p) {
      if (!p) return false;
      current = p; render();
      if (p.v !== PAYLOAD_V || !p.cols || p.cols.length !== 6) {
        stat('⚠️ 平台数据还是旧版四列：请回平台页重新点「读取并复制（六列）」', 'warn');
        return false;
      }
      return true;
    }
    function onPayload(name, oldV, newV) {
      if (!newV) return;
      try {
        var p = JSON.parse(newV);
        if (acceptPayload(p)) {
          stat('已收到平台任务：' + (p.id || '') + ' · 驳回 ' + (p.err || 0) + ' 个', 'ok');
          notify('已收到平台任务：' + (p.id || ''));
        }
      } catch (e) {}
    }
    if (typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(PAYLOAD_KEY, onPayload);
    }
    var initV = gmGet(PAYLOAD_KEY);
    if (initV) {
      try {
        var ip = JSON.parse(initV);
        if (acceptPayload(ip)) {
          stat((gmWeak ? '⚠️ 本机存储有旧数据，跨页同步不可靠\n请用「🧪 排障」手动指定数据ID与分段数 · 驳回 ' + (ip.err || 0) + ' 个'
                       : ('已读到平台任务：' + (ip.id || '') + ' · 驳回 ' + (ip.err || 0) + ' 个')),
               gmWeak ? 'warn' : 'ok');
        }
      } catch (e) {}
    }
    // 轮询兜底：跨标签监听器失效时靠同一扩展的 GM 存储同步
    setInterval(function () {
      try {
        var v = gmGet(PAYLOAD_KEY);
        if (v) {
          var o = JSON.parse(v);
          if (o && o.id && (!current || o.ts !== current.ts)) {
            if (acceptPayload(o)) stat('已同步平台任务：' + (o.id || ''), 'ok');
          }
        }
      } catch (e) {}
    }, 2000);

    document.getElementById('qahReload').addEventListener('click', function () {
      var v = gmGet(PAYLOAD_KEY);
      if (v) {
        try {
          var p = JSON.parse(v);
          var ok = acceptPayload(p);
          stat(ok ? ('已刷新平台数据：' + (p.id || '')) : '平台数据是旧版四列，请回平台重新读取', ok ? 'ok' : 'warn');
          notify(ok ? ('已刷新：' + (p.id || '')) : '平台数据是旧版四列', !ok);
        } catch (e) { stat('数据解析失败，请重新点平台「读取并复制」', 'err'); notify('数据解析失败', true); }
      } else {
        stat('平台还没点「读取并复制」；也可在「🧪 排障」里手动指定数据', 'warn');
        notify('平台还没点「读取并复制」', true);
      }
    });

    document.getElementById('qahCopy').addEventListener('click', function () {
      if (!current || !current.cols) { notify('还没有平台数据', true); return; }
      if (current.cols.length !== 6) {
        notify('当前是旧版四列数据，请回平台重新读取', true);
        stat('⚠️ 平台数据还是旧版四列：请回平台页重新点「读取并复制（六列）」', 'warn');
        return;
      }
      gmClip(current.cols.join('\t'));
      stat('六列已复制到剪贴板，点中日期格后按 Ctrl+V 即可', 'ok');
      notify('已复制：' + current.cols.join(' | '));
    });

    // ===== 模式切换：A 老表六列 / B 新表八列 =====
    function prepareB() {
      if (!current || !current.id) { stat('还没有平台数据：请先在平台点「读取六列」', 'warn'); return; }
      var t = bRowText();
      gmClip(t);
      stat('八列已复制：点中姓名（B列）格后按 Ctrl+V 粘贴', 'ok');
      dlog('[B] 八列=' + t.replace(/\t/g, ' | '));
    }
    document.getElementById('qahModeBtn').addEventListener('click', function () {
      mode = mode === 'A' ? 'B' : 'A';
      gmSet(PANEL_MODE_KEY, mode);
      paintMode();
      if (mode === 'B') prepareB();
      notify(mode === 'B' ? '已切到新表（八列）：点中姓名格后 Ctrl+V 粘贴' : '已切到老表（六列）');
    });

    // B 模式独立手动复制按钮（保留兜底；不调搜索框）
    document.getElementById('qahCopyB').addEventListener('click', function () {
      if (!current || !current.id) { notify('还没有平台数据', true); return; }
      var t = bRowText();
      gmClip(t);
      stat('新表八列已复制，点中姓名格后按 Ctrl+V', 'ok');
      notify('已复制新表八列：' + t.replace(/\t/g, ' | '));
    });

    // B 模式：取消点格自动粘贴；切换时已复制八列到剪贴板，手动 Ctrl+V
    paintMode();

    // ===== 表格内容查找（Ctrl+F）浮层识别 =====
    function inTableFindBox(el) {
      var ph = '';
      try { ph = (el.getAttribute && el.getAttribute('placeholder')) || el.placeholder || ''; } catch (e) {}
      if (/子表内容|搜索当前|表格内容|查找内容|sheet\s*content|search\s*in\s*table/i.test(ph)) return true;
      var p = el, depth = 0;
      while (p && depth < 10) {
        var t = '';
        try { t = p.innerText || p.textContent || ''; } catch (e) {}
        if (/智能查找|智能搜索|查找下一个|搜索当前子表|子表内容/.test(t)) return true;
        var cn = '';
        try { cn = (typeof p.className === 'string' ? p.className : '') + ' ' + (p.id || ''); } catch (e) {}
        if (/\d+\s*\/\s*\d+/.test(t) && /find|search|查找|搜索/i.test(cn)) return true;
        p = p.parentElement; depth++;
      }
      return false;
    }
    function allTextInputs() {
      var out = [];
      function collect(doc) {
        var nodes = doc.querySelectorAll('input, textarea, [contenteditable="true"]');
        for (var i = 0; i < nodes.length; i++) {
          var el = nodes[i], r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          out.push(el);
        }
        var frames = doc.querySelectorAll('iframe');
        for (var j = 0; j < frames.length; j++) {
          try { var fd = frames[j].contentDocument; if (fd && fd.body) collect(fd); } catch (e) {}
        }
      }
      collect(document);
      return out;
    }
    function setInputValue(el, val) {
      var win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        var Proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement : win.HTMLInputElement;
        var setter = Object.getOwnPropertyDescriptor(Proto.prototype, 'value').set;
        setter.call(el, val);
      } else {
        el.textContent = val;
      }
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
      el.focus();
    }
    function focusDesc(el) {
      if (!el) return '(null)';
      try {
        return el.tagName + '#' + (el.id || '') + '.' +
          (typeof el.className === 'string' ? el.className : '') +
          ' [ce=' + el.getAttribute('contenteditable') + ']';
      } catch (e) { return String(el.tagName); }
    }
    function firePaste(tabText, target) {
      var W = (target && target.ownerDocument && target.ownerDocument.defaultView) || window;
      var dispatched = false;
      try {
        var dt = new W.DataTransfer();
        // 只给 text/plain：给 text/html 会把多列整串当单值塞进日期格
        dt.setData('text/plain', tabText);
        target.dispatchEvent(new W.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        dispatched = true;
      } catch (e) {
        try {
          var ev2 = W.document.createEvent('Event');
          ev2.initEvent('paste', true, true);
          Object.defineProperty(ev2, 'clipboardData', {
            value: { getData: function (t) { return t === 'text/plain' ? tabText : ''; } }
          });
          target.dispatchEvent(ev2);
          dispatched = true;
        } catch (e2) {}
      }
      return dispatched;
    }
    function fireKeyOn(key, code, keyCode, target) {
      if (!target) return;
      var W = (target.ownerDocument && target.ownerDocument.defaultView) || window;
      var opt = { key: key, code: code, keyCode: keyCode, which: keyCode, bubbles: true, cancelable: true };
      target.dispatchEvent(new W.KeyboardEvent('keydown', opt));
      target.dispatchEvent(new W.KeyboardEvent('keyup', opt));
    }
    function mainCanvasEl() {
      var best = null, ba = 0, ns = document.querySelectorAll('canvas');
      for (var i = 0; i < ns.length; i++) {
        var r = ns[i].getBoundingClientRect();
        if (r.width * r.height > ba) { ba = r.width * r.height; best = ns[i]; }
      }
      return best;
    }
    function mainRect() {
      var el = mainCanvasEl();
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top),
               w: Math.round(r.width), h: Math.round(r.height) };
    }
    // 飞书选中格子时生成的输入框；日期格的 calendar-picker-input 是可靠信号
    function cellEditor(main) {
      var out = null, panelEl = document.getElementById(PANEL_ID);
      var nodes = document.querySelectorAll('input, textarea, [contenteditable="true"]');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i], r = el.getBoundingClientRect();
        var cn = '';
        try { cn = (typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || ''); } catch (e) {}
        var isPicker = /calendar-picker|reminder-date-picker/i.test(cn);
        if (r.height < 8 || r.height > 80 || (!isPicker && r.width < 30)) continue;
        if (panelEl && panelEl.contains(el)) continue;
        if (/findpanel|find-input|askbase|ai-editor|editor-kit|chat-input|bt-comp-web-ai|ud__native-input/i.test(cn)) continue;
        if (main && (r.left < main.x - 30 || r.left > main.x + main.w ||
                     r.top < main.y - 30 || r.top > main.y + main.h)) continue;
        if (!out || r.width * r.height > out.w * out.h) {
          out = { el: el, x: Math.round(r.left), y: Math.round(r.top),
                  w: Math.round(r.width), h: Math.round(r.height) };
        }
      }
      return out;
    }
    function cellFocusables() {
      var out = [], panelEl = document.getElementById(PANEL_ID);
      var nodes = document.querySelectorAll('[class*="functional-cell"], [contenteditable="true"], ' +
        '[class*="cell-active"], [class*="active-cell"], [class*="cell-selected"], [class*="cell-selection"]');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i], r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (panelEl && panelEl.contains(el)) continue;
        var cn = '';
        try { cn = (typeof el.className === 'string' ? el.className : ''); } catch (e) {}
        if (/editor-kit|bt-comp-web-ai|chat-input|ai-editor/i.test(cn)) continue;
        if (r.left === 0 && r.top === 0) continue;
        if (r.top > (window.innerHeight || 900) + 60) continue;
        out.push(el);
      }
      return out;
    }
    function rectDesc(e) {
      return e ? (focusDesc(e.el) + ' @' + e.x + ',' + e.y + ' ' + e.w + 'x' + e.h) : '(无)';
    }

    // 运行日志写进排障区文本框（默认折叠）
    var diagLines = [];
    function dlog(s) {
      diagLines.push(s);
      var out = document.getElementById('qahDiagOut');
      if (out) out.value = diagLines.join('\n');
      try { console.log('[质检助手] ' + s); } catch (e) {}
    }

    // 通用点格铺写：A 六列 / B 八列共用同一套目标定位与 paste 派发
    function pasteRow(rowText, aimX, aimY, label) {
      var mr = mainRect();
      var fc4 = cellFocusables();
      var ed4 = cellEditor(mr);
      if (ed4 && ed4.el) fc4 = fc4.concat([ed4.el]);
      function distToAim(el) {
        try {
          var r = el.getBoundingClientRect();
          return Math.abs(r.left + r.width / 2 - aimX) + Math.abs(r.top + r.height / 2 - aimY);
        } catch (e) { return 1e9; }
      }
      var near = null, best = 1e9;
      for (var ci = 0; ci < fc4.length; ci++) {
        var c4 = fc4[ci];
        if (!c4 || !c4.getBoundingClientRect) continue;
        var d4 = distToAim(c4);
        if (d4 < best) { best = d4; near = c4; }
      }
      var ae0 = document.activeElement;
      dlog('[8] ① 目标基准=(' + aimX + ',' + aimY + ') | 候选载体=' + fc4.length +
           ' | 最近距离=' + (best === 1e9 ? '无' : Math.round(best) + 'px') +
           ' | 粘贴前焦点=' + focusDesc(ae0));
      dlog('[8a] 剪贴板' + label + '=' + rowText.replace(/\t/g, ' | '));
      dlog('[8b] 格子输入框=' + rectDesc(ed4));
      // 查找框、单选下拉搜索框、面板输入框一律不能当粘贴目标
      var BAD = /findpanel|find-input|askbase|qaHelper|b-select-search|select-input|dropdown|popover/i;
      var t = null, how = '', pn2 = document.getElementById(PANEL_ID);
      var edd = ed4 && ed4.el ? distToAim(ed4.el) : 1e9;
      if (ed4 && ed4.el && edd <= 260) {
        t = ed4.el; how = '格子编辑器(距基准' + Math.round(edd) + 'px)';
      }
      if (!t && ae0 && ae0 !== document.body && !(pn2 && pn2.contains(ae0)) &&
          !BAD.test(focusDesc(ae0))) { t = ae0; how = '飞书点击后自身焦点'; }
      if (!t && near && best <= 260 && !BAD.test(focusDesc(near))) {
        t = near; how = '坐标最近载体(未focus)';
      }
      if (!t && gridTarget) { t = gridTarget; how = '表格canvas'; }
      var weak = false;
      if (!t) {
        t = mainCanvasEl(); how = '表格canvas(兜底)'; weak = true;
        dlog('[8] 无可靠粘贴目标，改用 canvas 兜底并提示 Ctrl+V');
      }
      var ok = t ? firePaste(rowText, t) : false;
      dlog('[8] ② 粘贴目标=' + focusDesc(t) + ' | 来源=' + how + ' | 派发=' + ok);
      dlog('===== 结束 =====');
      if (ok && !weak) stat('已粘贴' + label + ' ✓ 请核对；若没填入，直接按 Ctrl+V', 'ok');
      else stat('自动粘贴可能未生效：剪贴板已是' + label + '，请点中格按 Ctrl+V', 'warn');
      notify(ok ? ('已尝试自动粘贴' + label + '，请核对') : '自动粘贴未生效，请按 Ctrl+V', !ok);
    }

    // ===== 🚀 一键半自动 =====
    // canvas 坐标推算、合成点击、方向键在 v4.7/v4.8 已证伪：
    // 真实鼠标点格会让飞书把焦点交给该格生成的 calendar-picker-input，
    // paste 派给它就能稳定铺开多列，因此完全不依赖坐标 / 分辨率。
    var btnAuto = document.getElementById('qahAutoAll');
    btnAuto.addEventListener('click', function () {
      if (!current || !current.id || !current.cols) {
        stat('还没有平台数据：请先在平台点「📋 读取并复制」，或在「🧪 排障」里手动指定数据', 'warn');
        notify('还没有平台数据', true); return;
      }
      if (current.cols.length !== 6) {
        stat('⚠️ 平台数据是旧版四列，请回平台重新读取', 'warn');
        notify('请回平台重新读取（六列）', true); return;
      }
      var id = current.id;
      var tabText = current.cols.join('\t');
      gmClip(tabText);
      stat('① 正在自动调出查找框并搜索ID…');
      diagLines = [];
      dlog('===== 半自动诊断 v' + SCRIPT_VER + ' =====');
      dlog('ID=' + id + ' | 六列=' + tabText.replace(/\t/g, ' | '));

      // 阶段1：自动调出「表格内容查找」并填入 ID
      function stage2Fill(done) {
        var opened = allTextInputs().filter(inTableFindBox);
        if (opened.length) {
          setInputValue(opened[0], id);
          dlog('[1] 查找框已打开，直接填入');
          stat('② 已调出查找框，正在搜ID…'); done(); return;
        }
        var existing = allTextInputs();
        for (var i = 0; i < existing.length; i++) existing[i].setAttribute('data-qah-old', '1');
        var keyOpts = { key: 'f', code: 'KeyF', keyCode: 70, which: 70,
                        ctrlKey: true, metaKey: true, bubbles: true, cancelable: true };
        document.dispatchEvent(new KeyboardEvent('keydown', keyOpts));
        document.dispatchEvent(new KeyboardEvent('keypress', keyOpts));
        document.dispatchEvent(new KeyboardEvent('keyup', keyOpts));
        try { document.body.dispatchEvent(new KeyboardEvent('keydown', keyOpts)); } catch (e) {}
        try { window.dispatchEvent(new KeyboardEvent('keydown', keyOpts)); } catch (e) {}
        var tries = 0;
        var timer = setInterval(function () {
          tries++;
          var ae = document.activeElement, hit = null;
          if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' ||
                     ae.getAttribute('contenteditable') === 'true') &&
              !ae.getAttribute('data-qah-old') && inTableFindBox(ae)) hit = ae;
          if (!hit) {
            var c = allTextInputs().filter(function (el) {
              return !el.getAttribute('data-qah-old') && inTableFindBox(el);
            });
            if (c.length) hit = c[0];
          }
          if (hit) {
            clearInterval(timer);
            setInputValue(hit, id);
            dlog('[1] 已调出查找框并填入ID：' + focusDesc(hit));
            stat('② 已调出查找框并填入ID，正在定位…'); done(); return;
          }
          if (tries >= 40) {
            clearInterval(timer);
            // 新电脑上浮层文案/语言可能不同 → 不中断，把 ID 放进剪贴板让用户手动搜
            gmClip(id);
            dlog('[1] 超时：查找框未识别，已把ID放进剪贴板，继续等待点格');
            stat('查找框没自动识别：请手动 Ctrl+F → Ctrl+V 粘ID → 回车 → 点一下质检日期格（脚本仍会自动粘贴）', 'warn');
            notify('查找框没弹出，请手动按 Ctrl+F 后 Ctrl+V 搜 ID', true);
            done();
          }
        }, 200);
      }

      // 阶段2：回车定位 → 等用户真实点格 → 自动粘贴六列
      function pasteCols(aimX, aimY) { pasteRow(tabText, aimX, aimY, '六列'); }

      function stage3Fill() {
        notify('已搜索ID，等待飞书定位…');
        setTimeout(function () {
          var findBox = allTextInputs().filter(inTableFindBox)[0];
          if (findBox) fireKeyOn('Enter', 'Enter', 13, findBox);
          dlog('[2] 已向查找框派发 Enter，焦点=' + focusDesc(document.activeElement));
          setTimeout(function () {
            var mr = mainRect();
            dlog('[3] 主画布=' + (mr ? (mr.x + ',' + mr.y + ' ' + mr.w + 'x' + mr.h) : '无'));
            dlog('[4] 搜索完成，请点一下命中行的「质检日期」格');
            stat('③ 请单击命中行的「质检日期」格（不要双击），脚本会自动粘贴', 'warn');
            notify('请点一下「质检日期」格，脚本自动粘贴六列');
            var waitTimer = setTimeout(function () {
              cleanupWait();
              dlog('[9] 等待点格超时(60s)，本次未粘贴');
              dlog('===== 结束 =====');
              stat('等待超时：重新点红色按钮，再点一下质检日期格即可', 'err');
              notify('等待超时，请重新点红色按钮', true);
            }, 60000);
            function cleanupWait() {
              document.removeEventListener('click', onUserClick, true);
              clearTimeout(waitTimer);
            }
            function onUserClick(ev) {
              var el = ev.target, panel = document.getElementById(PANEL_ID);
              if (panel && panel.contains(el)) return;
              var r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
              var inGrid = (el && el.tagName === 'CANVAS') ||
                (mr && r && r.left >= mr.x - 40 && r.top >= mr.y - 40 && r.width > 0 && r.height > 0);
              if (!inGrid) return;
              var cx = Math.round(ev.clientX), cy = Math.round(ev.clientY);
              dlog('[9] 检测到真实点格=(' + cx + ',' + cy + ') 命中=' + focusDesc(el));
              // 真实点击回调里重设剪贴板，保证「自动粘贴」和「手动 Ctrl+V」两条路都拿到六列
              gmClip(tabText);
              stat('④ 已检测到点格，正在自动粘贴六列…');
              gridTarget = (el && el.tagName === 'CANVAS') ? el : mainCanvasEl();
              cleanupWait();
              setTimeout(function () { pasteCols(cx, cy); }, 350);
            }
            document.addEventListener('click', onUserClick, true);
          }, 700);
        }, 1800);
      }

      notify('① 自动调出查找框并搜索ID…');
      stage2Fill(stage3Fill);
    });

    // ===== 🧪 排障：环境自检 =====
    document.getElementById('qahDiag').addEventListener('click', function () {
      var L = [];
      diagBase(L);
      var mr = mainRect();
      L.push('主画布=' + (mr ? (mr.x + ',' + mr.y + ' ' + mr.w + 'x' + mr.h) : '未找到（表格未加载？）'));
      L.push('当前格子输入框=' + rectDesc(cellEditor(mr)));
      var boxes = allTextInputs().filter(inTableFindBox);
      L.push('表格查找框=' + boxes.length + (boxes.length ? ' | ' + focusDesc(boxes[0]) : '（未打开）'));
      L.push('当前任务ID=' + (current ? current.id : '无'));
      L.push('数据版本=' + (current ? String(current.v || 1) : '无') +
             ' | 列数=' + (current && current.cols ? current.cols.length : 0));
      L.push('六列=' + (current && current.cols ? current.cols.join(' | ') : '无'));
      L.push('新表八列=' + (current ? bRow().join(' | ') : '无'));
      L.push('面板模式=' + (mode === 'B' ? 'B 新表' : 'A 老表'));
      L.push('GM共享数据=' + (gmGet(PAYLOAD_KEY) ? '已有' : '为空（平台页未点读取并复制）'));
      L.push('===== 结束 =====');
      diagDump(L, 'qahDiagOut');
      var gmOK = typeof GM_setClipboard === 'function' && typeof GM_getValue === 'function';
      var colOK = !!(current && current.cols && current.cols.length === 6);
      stat('自检：GM接口' + (gmOK ? '正常' : '缺失(已降级)') +
           ' · 主画布' + (mr ? '✓' : '未找到') +
           ' · 查找框' + (boxes.length ? '✓' : '未打开') +
           ' · 数据' + (colOK ? '六列✓' : (current ? '旧版四列⚠' : '为空')),
           gmOK && mr && colOK ? 'ok' : 'warn');
    });

    // 排障兜底：GM 同步异常时手动指定本条数据（按无错误生成六列）
    document.getElementById('qahMok').addEventListener('click', function () {
      var id = document.getElementById('qahMid').value.trim();
      var seg = document.getElementById('qahMseg').value.trim();
      if (!id) { notify('请先填数据ID', true); return; }
      current = { v: PAYLOAD_V, id: id, seg: seg, err: 0, verdict: '否',
        cols: [fmtDate(), gmGet('qa_person', '邹林均'), seg, '否', '0', ''],
        durSec: '', ts: Date.now() };
      gmSet(PAYLOAD_KEY, JSON.stringify(current));
      render();
      stat('已手动指定数据：' + id + '（按无错误生成，驳回数请自行核对）', 'ok');
      notify('已手动应用：' + id);
    });
  }

  // ============================================================
  // 启动
  // ============================================================
  try {
    plantAliveMarker();
    if (IS_PLATFORM) platformPage(); else feishuPage();
    startGuard();
  } catch (e) {
    var msg = '脚本初始化失败：' + (e && e.message ? e.message : e) +
              (e && e.stack ? ' | ' + String(e.stack).split('\n')[1] : '');
    try { notify(msg, true); } catch (_) {}
    try { console.error('[质检助手] ' + msg, e); } catch (_) {}
    try {
      var mk = document.getElementById(ALIVE_ID);
      if (mk) mk.setAttribute('data-err', String(msg));
    } catch (_) {}
  }
})();