'use strict';

/* =========================================================
 *  公司營運架構 × 現金流預估（Apple HIG 風格重構版）
 *  - 內部金額以「元」儲存；介面輸入與顯示皆隨「萬／元」切換
 *  - 資料自動儲存在 localStorage
 * ========================================================= */

const LS_KEY = 'company-cashflow-v1';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let seq = 0;
const nid = p => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isBlank = v => v === null || v === undefined || v === '' || Number.isNaN(v);
const num = v => (isBlank(v) ? 0 : Number(v));

const FREQ = [[0, '單一專案（僅一次）'], [-1, '分期開發票／指定收款'], [1, '每月'], [2, '每 2 月'], [3, '每季'], [6, '每半年'], [12, '每年']];
const IN_DELAY = [[0, '當月收'], [1, '次月收'], [2, '2 月後收'], [3, '3 月後收']];
const OUT_DELAY = [[0, '當月付'], [1, '次月付'], [2, '2 月後付'], [3, '3 月後付']];
const COST_MODE = [['pct', '% 收入'], ['once', '僅此專案一次'], ['per', '每次發生'], ['monthly', '每月固定']];

const costParentLabel = p => (p ? p.replace(/收入$/, '支出') : '');

const labelOf = (list, val) => (list.find(([v]) => String(v) === String(val))?.[1] ?? '');

function nextMonthYM() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/* ---------------- 預設資料（對應原圖） ---------------- */
function defaults() {
  const C = (name, mode, value = null, delay = 0) => ({ id: nid('c'), name, mode, value, delay });
  const E = (name, group = '', everyN = 1, start = 1) => ({ id: nid('e'), name, group, amount: null, everyN, start });
  const K = name => ({ id: nid('k'), name, amount: null, month: 1 });
  return {
    company: '公司名稱',
    cash: null,
    startYM: nextMonthYM(),
    horizon: 12,
    unit: '萬',
    heroTheme: 'dew',
    revenues: [
      {
        id: nid('r'), name: '商品收入', amount: 1000000, unitLabel: '專案', everyN: 0, start: 1, delay: 1,
        audiences: ['一般民眾'], revDashed: false, costDashed: false,
        costs: [C('商品設計', 'pct', 30), C('商品製作', 'pct', 10), C('發行通路抽成', 'pct', 30), C('行銷廠商抽成', 'pct', 10), C('行銷費用', 'pct', 30)],
      },
      {
        id: nid('r'), name: '占卜服務', amount: 80000, unitLabel: '月', everyN: 1, start: 1, delay: 0,
        audiences: ['一般民眾'], revDashed: false, costDashed: true,
        costs: [C('占卜工具', 'monthly'), C('場地租金（非工作室的特約場地）', 'monthly')],
      },
      {
        id: nid('r'), name: '占卜教學', amount: 80000, unitLabel: '期', everyN: 3, start: 1, delay: 0,
        audiences: ['一般民眾', '在業人士'], revDashed: false, costDashed: true,
        costs: [C('占卜工具', 'per'), C('講義印製', 'per'), C('場地租金（非工作室的特約場地）', 'per')],
      },
      {
        id: nid('r'), name: '宮廟服務', amount: null, unitLabel: '月', everyN: 1, start: 1, delay: 0,
        audiences: ['在業人士', '在業人士'], revDashed: false, costDashed: true,
        costs: [C('供奉費', 'per')],
      },
      {
        id: nid('r'), name: '自媒體經營', amount: null, unitLabel: '月', everyN: 1, start: 1, delay: 0,
        audiences: ['一般民眾'], revDashed: true, costDashed: true,
        costs: [C('剪輯外包 or AI工具', 'monthly')],
      },
    ],
    expenses: [
      E('租金'), E('人事薪資'),
      E('交通', '公司一般管銷'), E('餐費', '公司一般管銷'), E('行政雜費', '公司一般管銷'),
      E('交際', '公司一般管銷'), E('水電', '公司一般管銷'), E('網路 / 電話', '公司一般管銷'),
      E('資訊設備（AI工具）'), E('公司廣告（IG/FB）'), E('供俸費用（廟宇捐款）'),
      E('營業稅', '稅金', 2), E('營所稅', '稅金', 12), E('會計師', '稅金'),
    ],
    capex: [K('設備'), K('裝潢'), K('公司成立前置籌備雜支'), K('其他（安神神桌）')],
    overrides: {},
  };
}

let state = load();
let activeTab = 'structure';
let diagramZoom = 'fit'; // 'fit' | 0.85 | 1
let heroMode = 'monthly'; // 'monthly' | 'cum'
let viewMode = 'actual'; // 'budget' (純架構圖) | 'actual' (實際＋預估)
const heroSeriesOn = { in: true, out: true, net: true, cash: true };
let lastResult = null;
const openDrawers = new Set();

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return { ...defaults(), ...JSON.parse(raw) };
  } catch (e) { /* ignore */ }
  return defaults();
}
function save() {
  localStorage.setItem(LS_KEY, JSON.stringify(state));
  scheduleCloudSave();
}

/* ---------------- 單位與格式化 ---------------- */
// 所有輸入框一律以「元」直接填寫（300 元就填 300，免換算小數）；右上角「萬／元」控制圖表與總數顯示單位
const unitMul = () => (state.unit === '萬' ? 10000 : 1);
const inputUnitSuffix = () => '元';

function toDisplayInput(yuanVal) {
  if (isBlank(yuanVal)) return '';
  return Math.round(Number(yuanVal) * 100) / 100;
}

function months() {
  let [y, m] = String(state.startYM || '').split('-').map(Number);
  if (!y || !m) [y, m] = nextMonthYM().split('-').map(Number);
  return Array.from({ length: state.horizon }, (_, i) => {
    const d = new Date(y, m - 1 + i, 1);
    const yy = d.getFullYear(), mm = String(d.getMonth() + 1).padStart(2, '0');
    return { ym: `${yy}-${mm}`, label: `${yy}/${mm}`, short: `${yy % 100}/${mm}` };
  });
}

function fmt(v, sign = false) {
  if (!Number.isFinite(v)) v = 0;
  const a = Math.abs(v);
  const s = state.unit === '萬'
    ? (a / 10000).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) + ' 萬'
    : Math.round(a).toLocaleString('zh-TW') + ' 元';
  return (v < 0 ? '-' : sign && v > 0 ? '+' : '') + s;
}

function fmtCell(v, showZero = false) {
  if (!v) return showZero ? '0' : '';
  return state.unit === '萬'
    ? (v / 10000).toLocaleString('zh-TW', { maximumFractionDigits: 2 })
    : Math.round(v).toLocaleString('zh-TW');
}

function parseUserNumber(str) {
  const norm = String(str ?? '')
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[．。]/g, '.')
    .replace(/[－—]/g, '-')
    .replace(/[,\s元$＄]/g, '')
    .trim();
  if (norm === '') return null;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

const opts = (list, sel) => list.map(([v, t]) => `<option value="${v}" ${String(v) === String(sel) ? 'selected' : ''}>${t}</option>`).join('');

/* ---------------- 計算核心 ---------------- */
const occurs = (m, everyN, start) => (everyN === 0 ? m === start : m >= start && (m - start) % everyN === 0);

function compute(useOverrides = (viewMode !== 'budget')) {
  const ms = months();
  const H = ms.length;
  const zero = () => Array(H).fill(0);
  const lines = [];
  const info = {};
  let beyondIn = 0, beyondOut = 0;

  const place = (series, month, amt, dir) => {
    if (!amt) return;
    if (month >= 1 && month <= H) series[month - 1] += amt;
    else if (month > H) { if (dir === 'in') beyondIn += amt; else beyondOut += amt; }
  };

  state.revenues.forEach(r => {
    const amt = num(r.amount);
    const s = zero();
    let occ = 0;
    const revKey = 'rev:' + r.id;
    const revOv = useOverrides ? (state.overrides[revKey] || {}) : {};
    const revOvIdx = new Set();
    const isInst = Number(r.everyN) === -1;
    const insts = isInst && Array.isArray(r.installments) ? r.installments : [];

    if (isInst) {
      insts.forEach(ins => {
        const a = num(ins.amount);
        if (a > 0) { occ++; place(s, num(ins.payMonth) || 1, a, 'in'); }
      });
    } else {
      for (let m = 1; m <= H; m++) if (occurs(m, r.everyN, r.start)) { occ++; place(s, m + num(r.delay), amt, 'in'); }
    }
    ms.forEach((mo, i) => {
      if (revOv[mo.ym] !== undefined) {
        s[i] = revOv[mo.ym];
        revOvIdx.add(i);
      }
    });
    lines.push({ key: revKey, kind: 'rev', name: r.name, series: s, ov: revOvIdx });
    info[revKey] = { occ };

    let pctSum = 0;
    r.costs.forEach(c => {
      const v = num(c.value);
      const cs = zero();
      const basePer = c.mode === 'pct' ? amt * v / 100 : v;
      if (c.mode === 'pct') pctSum += v;

      if (isInst) {
        if (c.mode === 'monthly') {
          const firstM = Math.min(...insts.map(x => num(x.invMonth) || 1), r.start || 1);
          for (let m = firstM; m <= H; m++) place(cs, m + num(c.delay), v, 'out');
        } else if (c.mode === 'once') {
          const firstM = insts.length ? (num(insts[0].invMonth) || 1) : (r.start || 1);
          place(cs, firstM + num(c.delay), v, 'out');
        } else {
          insts.forEach(ins => {
            const payIdx = (num(ins.payMonth) || 1) - 1;
            if (revOvIdx.has(payIdx)) return;
            const a = c.mode === 'pct' ? num(ins.amount) * v / 100 : v;
            place(cs, (num(ins.invMonth) || 1) + num(c.delay), a, 'out');
          });
        }
      } else {
        for (let m = 1; m <= H; m++) {
          let a = 0;
          if (c.mode === 'monthly') {
            if (m >= r.start) a = v;
          } else if (c.mode === 'once') {
            if (m === r.start) a = v;
          } else if (occurs(m, r.everyN, r.start)) {
            const revMonthIdx = m + num(r.delay) - 1;
            if (!revOvIdx.has(revMonthIdx)) a = basePer;
          }
          place(cs, m + num(c.delay), a, 'out');
        }
      }

      // 月表手動新增／修改收入時，% 收入與「每次發生」成本自動連動計算
      if (c.mode === 'pct' || c.mode === 'per') {
        revOvIdx.forEach(i => {
          const ovAmt = s[i];
          if (ovAmt > 0) {
            const addAmt = c.mode === 'pct' ? ovAmt * v / 100 : v;
            place(cs, i + 1 + num(c.delay), addAmt, 'out');
          }
        });
      }
      lines.push({ key: 'cost:' + c.id, kind: 'cost', name: c.name, parent: r.name, parentId: r.id, series: cs });
      info['cost:' + c.id] = { per: basePer, mode: c.mode };
    });
    info[revKey].pctSum = pctSum;
  });

  state.expenses.forEach(e => {
    const s = zero();
    for (let m = 1; m <= H; m++) if (occurs(m, e.everyN, e.start)) place(s, m, num(e.amount), 'out');
    lines.push({ key: 'exp:' + e.id, kind: 'exp', name: e.name, group: e.group, series: s });
  });

  state.capex.forEach(k => {
    const s = zero();
    place(s, num(k.month) || 1, num(k.amount), 'out');
    lines.push({ key: 'cap:' + k.id, kind: 'cap', name: k.name, series: s });
  });

  lines.forEach(l => {
    if (l.kind === 'rev') return; // 收入覆寫已於上方套用
    const ov = useOverrides ? state.overrides[l.key] : null;
    l.ov = new Set();
    if (!ov) return;
    ms.forEach((mo, i) => { if (ov[mo.ym] !== undefined) { l.series[i] = ov[mo.ym]; l.ov.add(i); } });
  });
  lines.forEach(l => { l.total = l.series.reduce((a, b) => a + b, 0); });

  const sumKind = kind => {
    const s = zero();
    lines.filter(l => l.kind === kind).forEach(l => l.series.forEach((v, i) => { s[i] += v; }));
    return s;
  };
  const inS = sumKind('rev'), costS = sumKind('cost'), expS = sumKind('exp'), capS = sumKind('cap');
  const outS = inS.map((_, i) => costS[i] + expS[i] + capS[i]);
  const net = inS.map((v, i) => v - outS[i]);
  const opNet = inS.map((v, i) => v - costS[i] - expS[i]);
  const cash0 = num(state.cash);
  const open = [], close = [];
  let bal = cash0;
  net.forEach(n => { open.push(bal); bal += n; close.push(bal); });

  let cum = 0, minCum = 0, opPeakIdx = -1, breakEven = -1, wasNeg = false;
  opNet.forEach((v, i) => {
    cum += v;
    if (cum < minCum) { minCum = cum; opPeakIdx = i; }
    if (cum < 0) wasNeg = true;
    if (wasNeg && cum >= 0 && breakEven < 0) breakEven = i;
  });

  const sum = a => a.reduce((x, y) => x + y, 0);
  return {
    ms, H, lines, info, inS, costS, expS, capS, outS, net, opNet, open, close, cash0,
    totIn: sum(inS), totCost: sum(costS), totExp: sum(expS), totCap: sum(capS), totOut: sum(outS),
    opNeed: -minCum, opPeakIdx, breakEven, beyondIn, beyondOut,
  };
}

function countBlank() {
  let n = isBlank(state.cash) ? 1 : 0;
  state.revenues.forEach(r => { if (isBlank(r.amount)) n++; r.costs.forEach(c => { if (isBlank(c.value)) n++; }); });
  state.expenses.forEach(e => { if (isBlank(e.amount)) n++; });
  state.capex.forEach(k => { if (isBlank(k.amount)) n++; });
  return n;
}

/* ---------------- SVG 連接線（Apple Keynote 風格流向線） ---------------- */
function svgConnector(dir, count, dashed) {
  const dash = dashed ? 'stroke-dasharray="4 3.5"' : '';
  const col = dir === 'right' ? 'rgba(117, 146, 173, 0.65)' : 'rgba(207, 163, 76, 0.65)';
  const stroke = `stroke="${col}" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
  const arrowR = y => `<path d="M30,${y - 4.5} L36,${y} L30,${y + 4.5}" ${stroke}/>`;
  const arrowL = y => `<path d="M8,${y - 4.5} L2,${y} L8,${y + 4.5}" ${stroke}/>`;
  const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="2.6" fill="${col}"/>`;

  if (count <= 1) {
    const mid = 41;
    return `<div class="conn"><svg viewBox="0 0 38 82" aria-hidden="true">
      ${dot(dir === 'right' ? 3 : 35, mid)}
      <line x1="${dir === 'right' ? 5 : 33}" y1="${mid}" x2="${dir === 'right' ? 35 : 3}" y2="${mid}" ${stroke} ${dash}/>
      ${dir === 'right' ? arrowR(mid) : arrowL(mid)}
    </svg></div>`;
  }

  const ys = count === 2 ? [20, 62] : [14, 41, 68];
  const paths = ys.map(y => {
    if (dir === 'right') {
      return `<path d="M4,41 C18,41 16,${y} 35,${y}" ${stroke} ${dash}/>${arrowR(y)}`;
    }
    return `<path d="M34,41 C20,41 22,${y} 3,${y}" ${stroke} ${dash}/>${arrowL(y)}`;
  }).join('');
  return `<div class="conn"><svg viewBox="0 0 38 82" aria-hidden="true">${dot(dir === 'right' ? 3 : 35, 41)}${paths}</svg></div>`;
}

const ICONS = {
  rev: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`,
  cost: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>`,
  exp: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="9" y1="6" x2="9" y2="6.01"/><line x1="15" y1="6" x2="15" y2="6.01"/><line x1="9" y1="10" x2="9" y2="10.01"/><line x1="15" y1="10" x2="15" y2="10.01"/><line x1="9" y1="14" x2="9" y2="14.01"/><line x1="15" y1="14" x2="15" y2="14.01"/><path d="M9 22v-4h6v4"/></svg>`,
  cap: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`,
  person: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
};

const gearSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

/* ---------------- Tab 1：營運架構圖 ---------------- */
function renderStructure(R = compute()) {
  const ms = months();
  const monthOpts = sel => ms.map((x, i) => `<option value="${i + 1}" ${Number(sel) === i + 1 ? 'selected' : ''}>${x.label}</option>`).join('');
  const uSuf = inputUnitSuffix();
  const isActual = viewMode === 'actual';
  const lineByKey = k => R.lines.find(l => l.key === k);

  state.revenues.forEach(r => { r.audiences = r.audiences.filter(a => String(a).trim() !== ''); });

  const revRow = (r, ri) => {
    const revOpen = openDrawers.has('rev:' + r.id);
    const isInst = Number(r.everyN) === -1;
    const insts = isInst && Array.isArray(r.installments) ? r.installments : [];
    const metaText = isInst ? `分期（${insts.length} 期）` : `${labelOf(FREQ, r.everyN)}・${labelOf(IN_DELAY, r.delay)}`;
    const audCount = Math.max(1, r.audiences.length);
    const rLine = lineByKey('rev:' + r.id);
    const rTot = rLine ? rLine.total : 0;

    return `
      <div class="rev-row">
        <div class="node rev">
          <div class="node-head">
            <input class="node-title" data-bind="revenues.${ri}.name" data-type="text" value="${esc(r.name)}" aria-label="收入名稱">
            ${isActual ? '' : `<button type="button" class="icon-mini del" data-act="del-rev" data-i="${ri}" title="刪除此收入來源">×</button>`}
          </div>
          ${isActual ? `
            <div class="actual-hero-val" data-act="goto-monthly" title="實際金額來自「每月應收應付」，點擊前往編輯">
              <b>${fmt(rTot)}</b>
              <small>月表彙總 ›</small>
            </div>
          ` : `
            <div class="inline-amount">
              <input class="num-in" type="number" min="0" step="any" data-money="revenues.${ri}.amount" value="${esc(toDisplayInput(r.amount))}" placeholder="填寫預估">
              <span class="unit-tag">${uSuf}/<input class="unit-edit" data-bind="revenues.${ri}.unitLabel" data-type="text" value="${esc(r.unitLabel)}" aria-label="單位"></span>
            </div>
          `}
          <div class="meta-row">
            ${isActual ? `<span class="meta-pill">原預算 ${isBlank(r.amount) ? '未填' : fmt(num(r.amount))}</span>` : `
              <button type="button" class="meta-pill ${revOpen ? 'open' : ''}" data-drawer="rev:${r.id}" title="調整開發票月份與收款時間">
                <span>${metaText}</span>${gearSvg}
              </button>`}
            <span class="eq-badge" data-sub="rev:${r.id}"></span>
          </div>
          ${!isActual && revOpen ? `
            <div class="drawer">
              <label>發生頻率<select data-bind="revenues.${ri}.everyN" data-type="int">${opts(FREQ, r.everyN)}</select></label>
              ${isInst ? `
                <div class="inst-box">
                  <div class="inst-head">
                    <span>分期開發票與收款排程</span>
                    <button type="button" class="btn-soft-add" data-act="add-inst" data-i="${ri}">＋ 加一期</button>
                  </div>
                  ${insts.map((ins, ii) => `
                    <div class="inst-item">
                      <div class="inst-top">
                        <span>第 ${ii + 1} 期</span>
                        <button type="button" class="icon-mini del" data-act="del-inst" data-i="${ri}" data-j="${ii}" title="刪除此期">×</button>
                      </div>
                      <div class="inst-grid">
                        <label>開發票月份<select data-bind="revenues.${ri}.installments.${ii}.invMonth" data-type="int">${monthOpts(ins.invMonth)}</select></label>
                        <label>實際收款月<select data-bind="revenues.${ri}.installments.${ii}.payMonth" data-type="int">${monthOpts(ins.payMonth)}</select></label>
                      </div>
                      <div class="inst-amt">
                        <span style="font-size:11px;color:var(--muted);white-space:nowrap">金額</span>
                        <input class="num-in" type="number" min="0" step="any" data-money="revenues.${ri}.installments.${ii}.amount" value="${esc(toDisplayInput(ins.amount))}" placeholder="預估">
                        <span style="font-size:11px;color:var(--muted)">${uSuf}</span>
                      </div>
                    </div>`).join('')}
                  <div class="inst-sum" data-instsum="${r.id}"></div>
                </div>
              ` : `
                <label>開發票月份<select data-bind="revenues.${ri}.start" data-type="int">${monthOpts(r.start)}</select></label>
                <label>收款時間<select data-bind="revenues.${ri}.delay" data-type="int">${opts(IN_DELAY, r.delay)}</select></label>
              `}
            </div>` : ''}
        </div>

        ${svgConnector('right', audCount, r.revDashed)}

        <div class="aud-col">
          ${r.audiences.map((a, ai) => `
            <div class="aud-chip">
              ${ICONS.person}
              <input type="text" data-bind="revenues.${ri}.audiences.${ai}" data-type="text" value="${esc(a)}" aria-label="客群">
              <button type="button" class="aud-del" data-act="del-aud" data-i="${ri}" data-j="${ai}" title="刪除此客群">×</button>
            </div>`).join('')}
          <button type="button" class="aud-add" data-act="add-aud" data-i="${ri}">＋ 新增客群</button>
        </div>

        ${svgConnector('left', audCount, r.costDashed)}

        <div class="node cost">
          <div class="item-list">
            ${r.costs.map((c, ci) => {
              const cOpen = openDrawers.has('cost:' + c.id);
              const isPct = c.mode === 'pct';
              const valStr = isPct ? (c.value ?? '') : toDisplayInput(c.value);
              const cLine = lineByKey('cost:' + c.id);
              const cTot = cLine ? cLine.total : 0;
              const cHasOv = cLine && cLine.ov && cLine.ov.size > 0;
              return `
                <div class="item-row">
                  <span class="item-num">${ci + 1}.</span>
                  <input class="item-name" data-bind="revenues.${ri}.costs.${ci}.name" data-type="text" value="${esc(c.name)}" aria-label="成本名稱">
                  ${isActual ? `
                    <span class="actual-row-val ${cHasOv ? 'is-ov' : ''} ${cTot === 0 ? 'zero' : ''}">${fmt(cTot)}</span>
                    <span></span>
                  ` : `
                    <div class="item-val">
                      <input class="num-in" type="number" min="0" step="any" ${isPct ? `data-bind="revenues.${ri}.costs.${ci}.value" data-type="num"` : `data-money="revenues.${ri}.costs.${ci}.value"`} value="${esc(valStr)}" placeholder="預估">
                      <button type="button" class="unit-switch ${isPct ? '' : 'is-amt'}" data-act="toggle-cost-mode" data-i="${ri}" data-j="${ci}" title="點擊自由切換「% 收入」或「直接填寫金額（${uSuf}）」">${isPct ? '%' : uSuf}</button>
                    </div>
                    <button type="button" class="icon-mini" data-drawer="cost:${c.id}" title="設定計算方式或刪除">${gearSvg}</button>
                  `}
                  <div class="item-calc" data-calc="cost:${c.id}"></div>
                  ${!isActual && cOpen ? `
                    <div class="cost-drawer">
                      <select data-bind="revenues.${ri}.costs.${ci}.mode" data-type="text" aria-label="計算方式">${opts(COST_MODE, c.mode)}</select>
                      <select data-bind="revenues.${ri}.costs.${ci}.delay" data-type="int" aria-label="付款時間">${opts(OUT_DELAY, c.delay)}</select>
                      <button type="button" class="icon-mini del" data-act="del-cost" data-i="${ri}" data-j="${ci}" title="刪除此成本">刪除</button>
                    </div>` : ''}
                </div>`;
            }).join('')}
          </div>
          <div class="node-warn" data-warn="${r.id}"></div>
          <div class="node-foot">
            <span data-sub="costsum:${r.id}"></span>
            ${isActual ? `<button type="button" class="btn-soft-add" data-act="goto-monthly">去月表編輯 ›</button>` : `<button type="button" class="btn-soft-add" data-act="add-cost" data-i="${ri}">＋ 成本</button>`}
          </div>
        </div>
      </div>`;
  };

  // 公司費用：保留原圖 1~7 的清晰編號結構（第3項公司一般管銷、第7項稅金分組）
  let expTopNum = 0;
  let expHtml = '';
  let i = 0;
  while (i < state.expenses.length) {
    const e = state.expenses[i];
    if (e.group) {
      expTopNum++;
      const gName = e.group;
      const items = [];
      while (i < state.expenses.length && state.expenses[i].group === gName) {
        items.push({ item: state.expenses[i], idx: i });
        i++;
      }
      expHtml += `
        <div class="exp-group">
          <div class="exp-group-head">
            <span>${expTopNum}. ${esc(gName)}</span>
            <small data-expgroup="${esc(gName)}"></small>
          </div>
          ${items.map(({ item, idx }) => renderExpRow(item, idx, null, monthOpts, uSuf, isActual, lineByKey('exp:' + item.id))).join('')}
        </div>`;
    } else {
      expTopNum++;
      expHtml += renderExpRow(e, i, expTopNum, monthOpts, uSuf, isActual, lineByKey('exp:' + e.id));
      i++;
    }
  }

  const capHtml = state.capex.map((k, ki) => {
    const kOpen = openDrawers.has('cap:' + k.id);
    const kLine = lineByKey('cap:' + k.id);
    const kTot = kLine ? kLine.total : 0;
    const kHasOv = kLine && kLine.ov && kLine.ov.size > 0;
    return `
      <div class="cap-row">
        <span class="item-num">${ki + 1}.</span>
        <input class="item-name" data-bind="capex.${ki}.name" data-type="text" value="${esc(k.name)}" aria-label="資本支出名稱">
        ${isActual ? `
          <span class="actual-row-val ${kHasOv ? 'is-ov' : ''} ${kTot === 0 ? 'zero' : ''}">${fmt(kTot)}</span>
          <span></span>
        ` : `
          <div class="item-val">
            <input class="num-in" type="number" min="0" step="any" data-money="capex.${ki}.amount" value="${esc(toDisplayInput(k.amount))}" placeholder="預估">
            <span class="u">${uSuf}</span>
          </div>
          <button type="button" class="icon-mini" data-drawer="cap:${k.id}" title="設定支付月份或刪除">${gearSvg}</button>
        `}
        ${!isActual && kOpen ? `
          <div class="cost-drawer">
            <select data-bind="capex.${ki}.month" data-type="int" aria-label="支付月份">${monthOpts(k.month)}</select>
            <button type="button" class="icon-mini del" data-act="del-cap" data-i="${ki}">刪除</button>
          </div>` : ''}
      </div>`;
  }).join('');

  $('#tab-structure').innerHTML = `
    <div class="diagram-canvas">
      <div class="diagram-banner">
        <div class="diagram-title">
          <h2>營運架構總覽${isActual ? '（實際彙總）' : '（預算編輯）'}</h2>
          <span class="diagram-sub-hint">${isActual
            ? '目前顯示「每月應收應付」彙總之實際期間總額（要修改預算公式請切回上方「預算」模式）'
            : '虛線欄位可直接輸入預算金額（元），各區頂部標籤將即時加總'}</span>
        </div>
        <div class="zoom-bar" role="group" aria-label="架構圖縮放">
          <button type="button" class="zoom-btn ${diagramZoom === 'fit' ? 'active' : ''}" data-zoom="fit">全景適應</button>
          <button type="button" class="zoom-btn ${diagramZoom === 0.85 ? 'active' : ''}" data-zoom="0.85">85%</button>
          <button type="button" class="zoom-btn ${diagramZoom === 1 ? 'active' : ''}" data-zoom="1">100%</button>
        </div>
      </div>

      <div class="figma-viewport" id="figmaViewport">
        <div class="figma-board" id="figmaBoard">
          <div class="board">
            <div class="flow">
              <div class="flow-head">
                <div class="col-header rev">
                  <div class="col-header-left"><span class="col-ico">${ICONS.rev}</span><span class="col-name">收入來源</span></div>
                  <span class="col-total" data-coltotal="rev">0</span>
                </div>
                <span></span>
                <span class="col-pill-sub">目標客群</span>
                <span></span>
                <div class="col-header cost">
                  <div class="col-header-left"><span class="col-ico">${ICONS.cost}</span><span class="col-name">支出成本</span></div>
                  <span class="col-total" data-coltotal="cost">0</span>
                </div>
              </div>
              ${state.revenues.map(revRow).join('')}
              <div class="add-rev-wrap">
                <button type="button" class="btn-add-rev" data-act="add-rev">＋ 新增收入來源</button>
              </div>
            </div>

            <div class="v-divider" aria-hidden="true"></div>

            <div class="right-cols">
              <div class="right-col">
                <div class="col-header exp">
                  <div class="col-header-left"><span class="col-ico">${ICONS.exp}</span><span class="col-name">支出公司費用</span></div>
                  <span class="col-total" data-coltotal="exp">0</span>
                </div>
                <div class="node exp">
                  <div class="item-list">${expHtml}</div>
                  <div class="node-foot">
                    <span data-sub="exp-total"></span>
                    <button type="button" class="btn-soft-add" data-act="add-exp">＋ 費用</button>
                  </div>
                </div>
              </div>

              <div class="right-col">
                <div class="col-header cap">
                  <div class="col-header-left"><span class="col-ico">${ICONS.cap}</span><span class="col-name">支出資本</span></div>
                  <span class="col-total" data-coltotal="cap">0</span>
                </div>
                <div class="node cap">
                  <div class="item-list">${capHtml}</div>
                  <div class="node-foot">
                    <span data-sub="cap-total"></span>
                    <button type="button" class="btn-soft-add" data-act="add-cap">＋ 資本</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  applyDiagramZoom();
}

function applyDiagramZoom() {
  const vp = $('#figmaViewport');
  const bd = $('#figmaBoard');
  if (!vp || !bd) return;
  if (diagramZoom === 'fit') {
    const avail = vp.clientWidth;
    const scale = avail > 0 && avail < 1295 ? Math.max(0.45, (avail - 6) / 1295) : 1;
    bd.style.zoom = String(scale);
  } else {
    bd.style.zoom = String(diagramZoom);
  }
}

function renderExpRow(e, ei, topNum, monthOpts, uSuf, isActual, eLine) {
  const eOpen = openDrawers.has('exp:' + e.id);
  const freqHint = e.everyN !== 1 || e.start !== 1 ? `${labelOf(FREQ, e.everyN)}・第 ${e.start} 月起` : '';
  const eTot = eLine ? eLine.total : 0;
  const eHasOv = eLine && eLine.ov && eLine.ov.size > 0;
  return `
    <div class="exp-row ${topNum ? '' : 'sub-item'}">
      <span class="item-num">${topNum ? topNum + '.' : '·'}</span>
      <input class="item-name" data-bind="expenses.${ei}.name" data-type="text" value="${esc(e.name)}" aria-label="費用名稱">
      ${isActual ? `
        <span class="actual-row-val ${eHasOv ? 'is-ov' : ''} ${eTot === 0 ? 'zero' : ''}">${fmt(eTot)}</span>
        <span></span>
      ` : `
        <div class="item-val">
          <input class="num-in" type="number" min="0" step="any" data-money="expenses.${ei}.amount" value="${esc(toDisplayInput(e.amount))}" placeholder="預估">
          <span class="u">${uSuf}</span>
        </div>
        <button type="button" class="icon-mini" data-drawer="exp:${e.id}" title="調整頻率或刪除">${gearSvg}</button>
      `}
      <div class="freq-tag">${freqHint}</div>
      ${!isActual && eOpen ? `
        <div class="cost-drawer">
          <select data-bind="expenses.${ei}.everyN" data-type="int" aria-label="頻率">${opts(FREQ, e.everyN)}</select>
          <select data-bind="expenses.${ei}.start" data-type="int" aria-label="起始月份">${monthOpts(e.start)}</select>
          <button type="button" class="icon-mini del" data-act="del-exp" data-i="${ei}">刪除</button>
        </div>` : ''}
    </div>`;
}

/* 更新各節點即時數字（不重繪輸入框，游標不跳動） */
function updateCalcs(R) {
  const H = R.H;
  state.revenues.forEach(r => {
    const line = R.lines.find(l => l.key === 'rev:' + r.id);
    const inf = R.info['rev:' + r.id];
    const isProject = Number(r.everyN) <= 0; // 單一專案(0) 或 分期(-1)
    const el = $(`[data-sub="rev:${r.id}"]`);
    if (el) {
      if (isBlank(r.amount) && line.total <= 0) {
        el.textContent = '待填預估';
        el.className = 'eq-badge empty';
      } else {
        const hasOv = line.ov && line.ov.size > 0;
        el.innerHTML = isProject
          ? `合計 ${fmt(line.total)}${hasOv ? ` <button type="button" class="btn-soft-add" style="padding:1px 6px;font-size:10.5px;margin-left:3px" data-act="clear-rev-ov" data-key="rev:${r.id}" title="你先前在「每月應收應付」手動新增了 ${line.ov.size} 筆金額，點此清除">含月表+${line.ov.size}筆 ×</button>` : ''}`
          : `月均 ${fmt(line.total / H)}${hasOv ? ` <button type="button" class="btn-soft-add" style="padding:1px 6px;font-size:10.5px;margin-left:3px" data-act="clear-rev-ov" data-key="rev:${r.id}" title="清除此項目的月表手動覆寫">含月表 ×</button>` : ''}`;
        el.className = 'eq-badge';
      }
    }
    const instEl = $(`[data-instsum="${r.id}"]`);
    if (instEl && Number(r.everyN) === -1) {
      const iTot = (r.installments || []).reduce((a, x) => a + num(x.amount), 0);
      instEl.innerHTML = `<span>分期合計</span><b>${fmt(iTot)}</b>`;
    }
    const costLines = R.lines.filter(l => l.kind === 'cost' && l.parentId === r.id);
    const ct = costLines.reduce((a, l) => a + l.total, 0);
    const totalMargin = line.total - ct;
    const cs = $(`[data-sub="costsum:${r.id}"]`);
    if (cs) {
      if (isProject) {
        cs.innerHTML = `專案成本 <b>${fmt(ct)}</b> · 毛利 <b class="${totalMargin < 0 ? 'neg' : 'pos'}">${fmt(totalMargin, true)}</b>`;
      } else {
        const margin = totalMargin / H;
        cs.innerHTML = `月均成本 <b>${fmt(ct / H)}</b> · 毛利 <b class="${margin < 0 ? 'neg' : 'pos'}">${fmt(margin, true)}/月</b>`;
      }
    }
    const w = $(`[data-warn="${r.id}"]`);
    if (w) {
      w.textContent = inf.pctSum > 100
        ? `⚠️ 成本佔比合計 ${inf.pctSum}%，已超過此項收入（每次虧損 ${fmt(num(r.amount) * (inf.pctSum - 100) / 100)}）`
        : '';
    }
    r.costs.forEach(c => {
      const el2 = $(`[data-calc="cost:${c.id}"]`);
      if (!el2) return;
      const ci = R.info['cost:' + c.id];
      const cLine = R.lines.find(l => l.key === 'cost:' + c.id);
      const parts = [];
      if (c.mode === 'pct' && !isBlank(c.value) && !isBlank(r.amount)) {
        if (cLine && Math.abs(cLine.total - ci.per) > 1) {
          parts.push(`單次 ${fmt(ci.per)}・合計 ${fmt(cLine.total)}`);
        } else {
          parts.push(`本專案 ${fmt(ci.per)}`);
        }
      }
      if (c.mode === 'once') parts.push('僅此專案一次');
      if (c.mode === 'monthly') parts.push('每月固定');
      if (c.delay > 0) parts.push(labelOf(OUT_DELAY, c.delay));
      el2.textContent = parts.join('・');
    });
  });

  // 公司費用分組小計
  const groups = {};
  state.expenses.forEach(e => {
    if (!e.group) return;
    const l = R.lines.find(x => x.key === 'exp:' + e.id);
    groups[e.group] = (groups[e.group] || 0) + (l ? l.total : 0);
  });
  Object.entries(groups).forEach(([g, tot]) => {
    const el = $(`[data-expgroup="${CSS.escape(g)}"]`);
    if (el) el.textContent = tot > 0 ? `月均 ${fmt(tot / H)}` : '';
  });

  // 更新架構圖四個頂部標籤的即時總數
  const colMap = { rev: R.totIn, cost: R.totCost, exp: R.totExp, cap: R.totCap };
  Object.entries(colMap).forEach(([key, val]) => {
    const el = $(`[data-coltotal="${key}"]`);
    if (el) el.textContent = fmt(val);
  });

  const e = $('[data-sub="exp-total"]');
  if (e) e.innerHTML = `合計 <b>${fmt(R.totExp)}</b>（月均 ${fmt(R.totExp / H)}）`;
  const k = $('[data-sub="cap-total"]');
  if (k) k.innerHTML = `合計 <b>${fmt(R.totCap)}</b>（一次性）`;
}

/* ---------------- Hero 互動儀表板（藍紫主視覺＋動態點選圖表） ---------------- */
function renderKPIs(R) {
  lastResult = R;
  const H = R.H;
  const minV = Math.min(...R.close);
  const minI = R.close.indexOf(minV);
  const blanks = countBlank();
  const end = R.close[H - 1] ?? R.cash0;
  const opOutTot = R.totCost + R.totExp;
  const opNetTot = R.totIn - opOutTot; // 營業淨收 = 收入來源 - 支出成本 - 支出公司費用

  const today = new Date();
  const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const rib = $('#heroDateRibbon');
  if (rib) rib.textContent = `即時：${dateStr}`;

  const pctIn = R.totIn > 0 ? '100 %' : '0 %';
  const pctOut = R.totIn > 0 ? `${Math.round((opOutTot / R.totIn) * 100)} %` : '—';
  const pctNet = R.totIn > 0 ? `${Math.round((opNetTot / R.totIn) * 100)} %` : '—';

  const bigNum = v => {
    const a = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (state.unit === '萬') return `${sign}${(a / 10000).toLocaleString('zh-TW', { maximumFractionDigits: 1 })} <small>萬 TWD</small>`;
    return `${sign}${Math.round(a).toLocaleString('zh-TW')} <small>TWD</small>`;
  };

  // 若在「實際＋預估」且有月表覆寫，計算與原預算的差異標籤
  const hasAnyOv = Object.keys(state.overrides).length > 0;
  let dNet = '', dIn = '', dOut = '';
  if (viewMode === 'actual' && hasAnyOv) {
    const B = compute(false);
    const bOut = B.totCost + B.totExp;
    const bNet = B.totIn - bOut;
    const diffChip = (diff, invert = false) => {
      if (Math.abs(diff) < 1) return '';
      const bad = invert ? diff > 0 : diff < 0;
      return `<span class="diff-tag ${bad ? 'neg' : ''}">較預算 ${fmt(diff, true)}</span>`;
    };
    dNet = diffChip(opNetTot - bNet, false);
    dIn = diffChip(R.totIn - B.totIn, false);
    dOut = diffChip(opOutTot - bOut, true);
  }

  const modeTag = viewMode === 'budget' ? '（預算）' : '（實際）';

  $('#kpis').innerHTML = `
    <div class="hcard wide">
      <div class="hcard-head">
        <span>營業淨收${modeTag}</span>
        <span class="hcard-pct">${pctNet}</span>
        ${dNet}
      </div>
      <div class="hcard-val ${opNetTot < 0 ? 'neg-txt' : ''}">${bigNum(opNetTot)}</div>
      <div class="hcard-sub">月平均 ${fmt(opNetTot / H, true)}｜收入來源 − 支出成本 − 支出公司費用</div>
    </div>
    <div class="hcard">
      <div class="hcard-head">
        <span>營業總收入</span>
        <span class="hcard-pct">${pctIn}</span>
        ${dIn}
      </div>
      <div class="hcard-val">${bigNum(R.totIn)}</div>
      <div class="hcard-sub">月平均 ${fmt(R.totIn / H)}（${H} 個月）</div>
    </div>
    <div class="hcard">
      <div class="hcard-head">
        <span>營業總支出</span>
        <span class="hcard-pct">${pctOut}</span>
        ${dOut}
      </div>
      <div class="hcard-val">${bigNum(opOutTot)}</div>
      <div class="hcard-sub">月平均 ${fmt(opOutTot / H)}｜成本 ${fmt(R.totCost)}・費用 ${fmt(R.totExp)}</div>
    </div>`;

  const endEl = $('#heroEndCash');
  if (endEl) {
    endEl.textContent = fmt(end);
    endEl.style.color = end < 0 ? '#d70015' : '#1d1d1f';
  }
  const sub = $('#cashSub');
  if (sub) {
    if (isBlank(state.cash)) {
      sub.textContent = blanks ? `待填 ${blanks} 項預估` : '請填現有現金';
    } else if (minV < 0) {
      sub.textContent = `⚠️ ${R.ms[minI]?.label} 水位最低 ${fmt(minV)}`;
    } else {
      sub.textContent = `最低水位 ${fmt(minV)}｜資本 ${fmt(R.totCap)}`;
    }
  }

  renderHeroTrend(R);
}

const VALID_THEMES = new Set(['dew', 'sage', 'mist', 'oat', 'rose', 'lavender']);
const currentHeroTheme = () => (VALID_THEMES.has(state.heroTheme) ? state.heroTheme : 'dew');

/* 左側互動面積折線圖：水藍＝收入、暖黃＝支出、翠綠＝存款餘額（全系列輕透 MUJI／北歐淺底） */
function renderHeroTrend(R) {
  const legEl = $('#heroLegend');
  const wrap = $('#heroChartWrap');
  if (!legEl || !wrap) return;

  const pfx = heroMode === 'monthly' ? '單月' : '累計';
  const cumSum = arr => { let s = 0; return arr.map(v => (s += v)); };
  const opOutS = R.costS.map((v, i) => v + R.expS[i]);

  const seriesList = [
    { key: 'in', label: `${pfx}營業總收入`, color: '#38bdf8', g0: 'rgba(56, 189, 248, 0.24)', g1: 'rgba(56, 189, 248, 0.00)', data: heroMode === 'monthly' ? R.inS : cumSum(R.inS) },
    { key: 'out', label: `${pfx}營業總支出`, color: '#eab308', g0: 'rgba(234, 179, 8, 0.20)', g1: 'rgba(234, 179, 8, 0.00)', data: heroMode === 'monthly' ? opOutS : cumSum(opOutS) },
    { key: 'net', label: `${pfx}營業淨收`, color: '#64748b', g0: null, g1: null, data: heroMode === 'monthly' ? R.opNet : cumSum(R.opNet) },
    { key: 'cash', label: '存款餘額（期末）', color: '#10b981', g0: null, g1: null, data: R.close },
  ];

  legEl.innerHTML = seriesList.map(s => `
    <button type="button" class="leg-pill ${heroSeriesOn[s.key] ? '' : 'off'}" data-hseries="${s.key}">
      <span class="leg-line" style="background:${s.color}"></span>
      <span>${s.label}</span>
    </button>`).join('');

  const activeSeries = seriesList.filter(s => heroSeriesOn[s.key]);
  const vals = [0, ...activeSeries.flatMap(s => s.data)];
  const minVal = Math.min(0, ...vals);
  const maxVal = Math.max(1, ...vals);
  const ticks = niceTicks(minVal, maxVal, 4);
  const lo = ticks[0], hi = ticks.at(-1);

  const W = 680, H = 225, L = 66, Rr = 16, T = 14, B = 28;
  const ih = H - T - B, iw = W - L - Rr;
  const y = v => T + ih - ((v - lo) / (hi - lo)) * ih;
  const x = i => (R.H <= 1 ? L + iw / 2 : L + (iw * i) / (R.H - 1));
  const y0 = Math.min(H - B, Math.max(T, y(0)));
  const every = R.H > 18 ? 3 : R.H > 12 ? 2 : 1;

  const gridZero = 'rgba(71, 85, 105, 0.22)';
  const gridLine = 'rgba(71, 85, 105, 0.08)';
  const guideStroke = 'rgba(56, 189, 248, 0.55)';
  const dotFill = '#ffffff';

  const defs = activeSeries.filter(s => s.g0).map(s => `
    <linearGradient id="hg_${s.key}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${s.g0}"/>
      <stop offset="100%" stop-color="${s.g1}"/>
    </linearGradient>`).join('');

  const grid = ticks.map(t => `<line x1="${L}" x2="${W - Rr}" y1="${y(t)}" y2="${y(t)}" stroke="${t === 0 ? gridZero : gridLine}" stroke-dasharray="${t === 0 ? '' : '3 3'}"/><text x="${L - 8}" y="${y(t) + 3.5}" text-anchor="end">${tickLabel(t)}</text>`).join('');
  const xLabels = R.ms.map((m, i) => (i % every ? '' : `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${R.H > 12 ? m.short : Number(m.ym.slice(5)) + '月'}</text>`)).join('');

  const areasAndLines = activeSeries.map(s => {
    const pts = s.data.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    const area = s.g0 ? `<polygon points="${x(0)},${y0} ${pts} ${x(R.H - 1)},${y0}" fill="url(#hg_${s.key})"/>` : '';
    const dash = s.key === 'cash' ? ' stroke-dasharray="5 4"' : '';
    const line = `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="${s.key === 'net' ? 2.6 : 2.1}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`;
    const dots = s.data.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3.4" fill="${dotFill}" stroke="${s.color}" stroke-width="2" data-hdot="${i}"/>`).join('');
    return area + line + dots;
  }).join('');

  const stepW = R.H > 1 ? iw / (R.H - 1) : iw;
  const hits = R.ms.map((m, i) => `<rect x="${Math.max(L, x(i) - stepW / 2)}" y="${T}" width="${stepW}" height="${ih}" fill="transparent" style="cursor:pointer" data-hidx="${i}"/>`).join('');

  wrap.innerHTML = `
    <svg class="hero-area-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="營收趨勢圖">
      <defs>${defs}</defs>
      ${grid}${xLabels}${areasAndLines}
      <line id="heroGuide" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="${guideStroke}" stroke-dasharray="3 3" visibility="hidden"/>
      ${hits}
    </svg>
    <div id="heroTip" class="hero-tooltip" aria-hidden="true"></div>`;

  // 滑鼠移入／點擊動態檢視各月數值
  const svg = $('svg', wrap);
  const tip = $('#heroTip', wrap);
  const guide = $('#heroGuide', wrap);
  const showIdx = i => {
    const cx = x(i);
    guide.setAttribute('x1', cx);
    guide.setAttribute('x2', cx);
    guide.setAttribute('visibility', 'visible');
    const rows = activeSeries.map(s => `<div class="tt-r"><span><i style="background:${s.color}"></i>${s.label}</span><b>${fmt(s.data[i])}</b></div>`).join('');
    tip.innerHTML = `<div class="tt-h">${R.ms[i].label}（${pfx}）</div>${rows}`;
    const frac = i / Math.max(1, R.H - 1);
    tip.style.left = frac > 0.62 ? 'auto' : `calc(${frac * 100}% + 12px)`;
    tip.style.right = frac > 0.62 ? `calc(${(1 - frac) * 100}% + 12px)` : 'auto';
    tip.classList.add('show');
  };
  svg.addEventListener('mousemove', e => {
    const h = e.target.closest('[data-hidx]');
    if (h) showIdx(Number(h.dataset.hidx));
  });
  svg.addEventListener('click', e => {
    const h = e.target.closest('[data-hidx]');
    if (h) showIdx(Number(h.dataset.hidx));
  });
  svg.addEventListener('mouseleave', () => {
    guide.setAttribute('visibility', 'hidden');
    tip.classList.remove('show');
  });
}

/* ---------------- 圖表（Apple 風格 SVG） ---------------- */
function niceTicks(min, max, n = 4) {
  if (min === max) max = min + 1;
  const step0 = (max - min) / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => s >= step0);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const t = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) t.push(v);
  return t;
}
const tickLabel = v => (state.unit === '萬' ? (v / 10000).toLocaleString('zh-TW', { maximumFractionDigits: 1 }) : Math.round(v).toLocaleString('zh-TW'));

function axisFrame(W, H, L, Rr, T, B, ticks, y, ms, x) {
  const every = ms.length > 18 ? 3 : ms.length > 12 ? 2 : 1;
  return ticks.map(t => `<line x1="${L}" x2="${W - Rr}" y1="${y(t)}" y2="${y(t)}" stroke="${t === 0 ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.06)'}" stroke-dasharray="${t === 0 ? '' : '3 3'}"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${tickLabel(t)}</text>`).join('')
    + ms.map((m, i) => (i % every ? '' : `<text x="${x(i)}" y="${H - B + 18}" text-anchor="middle">${m.short}</text>`)).join('')
    + `<text x="${L}" y="14" text-anchor="start">單位：${state.unit === '萬' ? '萬元' : '元'}</text>`;
}

function barChart(R) {
  const W = 960, H = 270, L = 66, Rr = 16, T = 30, B = 32;
  const max = Math.max(1, ...R.inS, ...R.outS);
  const ticks = niceTicks(0, max);
  const top = ticks.at(-1);
  const ih = H - T - B, bw = (W - L - Rr) / R.H;
  const y = v => T + ih - (v / top) * ih;
  const x = i => L + bw * (i + 0.5);
  const bars = R.ms.map((m, i) => {
    const x0 = L + i * bw, w = Math.min(28, bw * 0.32), gap = 3, cx = x0 + bw / 2;
    const hIn = Math.max(0, y(0) - y(R.inS[i]));
    const hOut = Math.max(0, y(0) - y(R.outS[i]));
    return `<rect x="${cx - w - gap / 2}" y="${y(R.inS[i])}" width="${w}" height="${hIn}" fill="#38bdf8" rx="4"/>
            <rect x="${cx + gap / 2}" y="${y(R.outS[i])}" width="${w}" height="${hOut}" fill="#f0c451" rx="4"/>`;
  }).join('');
  const hits = R.ms.map((m, i) => `<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${ih}" fill="transparent" style="cursor:pointer" data-cidx="${i}"/>`).join('');
  return `<div class="chart-box" data-chart="bar">
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="每月應收與應付長條圖">
      ${axisFrame(W, H, L, Rr, T, B, ticks, y, R.ms, x)}
      <rect class="c-band" x="0" y="${T}" width="${bw}" height="${ih}" fill="rgba(56, 189, 248, 0.08)" rx="6" visibility="hidden"/>
      ${bars}${hits}
      <circle cx="${W - 140}" cy="10" r="4.5" fill="#38bdf8"/><text x="${W - 130}" y="14">應收</text>
      <circle cx="${W - 82}" cy="10" r="4.5" fill="#f0c451"/><text x="${W - 72}" y="14">應付</text>
    </svg>
    <div class="chart-tip" aria-hidden="true"></div>
  </div>`;
}

function lineChart(R) {
  const W = 960, H = 250, L = 66, Rr = 16, T = 30, B = 32;
  const vals = [R.cash0, ...R.close];
  const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals));
  const lo = ticks[0], hi = ticks.at(-1);
  const ih = H - T - B, bw = (W - L - Rr) / R.H;
  const y = v => T + ih - ((v - lo) / (hi - lo)) * ih;
  const x = i => L + bw * (i + 0.5);
  const pts = R.close.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const yZero = Math.min(H - B, Math.max(T, y(0)));
  const area = `${x(0)},${yZero} ${pts} ${x(R.H - 1)},${yZero}`;
  const dots = R.close.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="4.5" fill="#fff" stroke="${v < 0 ? '#e11d48' : '#10b981'}" stroke-width="2.4"/>`).join('');
  const hits = R.ms.map((m, i) => `<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${ih}" fill="transparent" style="cursor:pointer" data-cidx="${i}"/>`).join('');
  return `<div class="chart-box" data-chart="line">
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="現金餘額走勢">
      <defs><linearGradient id="cashGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#10b981" stop-opacity="0.22"/><stop offset="100%" stop-color="#10b981" stop-opacity="0.01"/></linearGradient></defs>
      ${axisFrame(W, H, L, Rr, T, B, ticks, y, R.ms, x)}
      <polygon points="${area}" fill="url(#cashGrad)"/>
      <polyline points="${pts}" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <line class="c-guide" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="rgba(16, 185, 129, 0.45)" stroke-dasharray="3 3" visibility="hidden"/>
      ${dots}${hits}
    </svg>
    <div class="chart-tip" aria-hidden="true"></div>
  </div>`;
}

function bindChartTooltips(root, R) {
  const L = 66, Rr = 16, W = 960, bw = (W - L - Rr) / R.H;
  $$('.chart-box', root).forEach(box => {
    const kind = box.dataset.chart;
    const svg = $('svg', box);
    const tip = $('.chart-tip', box);
    const band = $('.c-band', box);
    const guide = $('.c-guide', box);
    if (!svg || !tip) return;

    const show = i => {
      const cx = L + bw * (i + 0.5);
      if (band) { band.setAttribute('x', L + i * bw); band.setAttribute('visibility', 'visible'); }
      if (guide) { guide.setAttribute('x1', cx); guide.setAttribute('x2', cx); guide.setAttribute('visibility', 'visible'); }
      if (kind === 'bar') {
        const net = R.inS[i] - R.outS[i];
        tip.innerHTML = `<div class="tt-h">${R.ms[i].label}</div>
          <div class="tt-r"><span><i style="background:#38bdf8"></i>應收</span><b>${fmt(R.inS[i])}</b></div>
          <div class="tt-r"><span><i style="background:#f0c451"></i>應付</span><b>${fmt(R.outS[i])}</b></div>
          <div class="tt-r"><span><i style="background:#10b981"></i>淨現金流</span><b class="${net < 0 ? 'neg' : 'pos'}">${fmt(net, true)}</b></div>`;
      } else {
        tip.innerHTML = `<div class="tt-h">${R.ms[i].label}</div>
          <div class="tt-r"><span><i style="background:#94a3b8"></i>期初現金</span><b>${fmt(R.open[i])}</b></div>
          <div class="tt-r"><span><i style="background:#38bdf8"></i>本月淨流</span><b class="${R.net[i] < 0 ? 'neg' : 'pos'}">${fmt(R.net[i], true)}</b></div>
          <div class="tt-r"><span><i style="background:#10b981"></i>期末現金</span><b class="${R.close[i] < 0 ? 'neg' : ''}">${fmt(R.close[i])}</b></div>`;
      }
      const frac = i / Math.max(1, R.H - 1);
      tip.style.left = frac > 0.65 ? 'auto' : `calc(${frac * 100}% + 12px)`;
      tip.style.right = frac > 0.65 ? `calc(${(1 - frac) * 100}% + 12px)` : 'auto';
      tip.classList.add('show');
    };

    svg.addEventListener('mousemove', e => {
      const h = e.target.closest('[data-cidx]');
      if (h) show(Number(h.dataset.cidx));
    });
    svg.addEventListener('click', e => {
      const h = e.target.closest('[data-cidx]');
      if (h) show(Number(h.dataset.cidx));
    });
    svg.addEventListener('mouseleave', () => {
      if (band) band.setAttribute('visibility', 'hidden');
      if (guide) guide.setAttribute('visibility', 'hidden');
      tip.classList.remove('show');
    });
  });
}

/* ---------------- 甜甜圈圖 & Tab 2：圖表分析（北歐輕莫蘭迪色系） ---------------- */
const PALETTE = ['#5bc0eb', '#f0c451', '#d9a7b0', '#9bb8a3', '#8ecae6', '#e6c79c', '#c3b8dc', '#a3d2ca', '#94b8d7', '#e8b4bc', '#b7d3b0', '#b8c5e2'];
const REV_PALETTE = ['#38bdf8', '#7dd3fc', '#8bbbd9', '#9ed5c5', '#b8c5e2', '#a5d8dd', '#94b8d7', '#c3b8dc'];

function donutChart(items, centerLabel, centerVal) {
  const valid = items.filter(x => x.value > 0);
  const total = valid.reduce((a, b) => a + b.value, 0);
  if (!total) return `<div class="empty-chart">尚無數據，請先在「營運架構圖」填寫金額</div>`;

  const r = 64, cx = 90, cy = 90, C = 2 * Math.PI * r;
  let offset = 0;
  const arcs = valid.map(it => {
    const frac = it.value / total;
    const len = frac * C;
    const gap = valid.length > 1 ? 2.5 : 0;
    const dAttr = it.drill ? ` data-drill="${esc(it.drill)}"` : '';
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="22"${dAttr}
      stroke-dasharray="${Math.max(0.5, len - gap)} ${C}" stroke-dashoffset="${-offset}"
      transform="rotate(-90 ${cx} ${cy})"><title>${esc(it.label)}：${fmt(it.value)}（${(frac * 100).toFixed(1)}%）</title></circle>`;
    offset += len;
    return seg;
  }).join('');

  // 右側清單列出所有項目（包含尚未填寫或為 0 的類別）
  const legend = items.map(it => {
    const p = total > 0 ? ((it.value / total) * 100).toFixed(1) + '%' : '0.0%';
    const dim = it.value <= 0 ? ' style="opacity:0.52"' : '';
    const dAttr = it.drill ? ` class="drill-row" data-drill="${esc(it.drill)}" title="點擊查看所有細項與佔比"` : '';
    return `<tr${dAttr}${dim}>
      <td><span class="dot" style="background:${it.color}"></span>${esc(it.label)}</td>
      <td><b>${fmt(it.value)}</b></td>
      <td class="sub-txt">${p}</td>
    </tr>`;
  }).join('');

  return `
    <div class="donut-wrap">
      <svg class="donut-svg" viewBox="0 0 180 180" role="img" aria-label="${esc(centerLabel)}">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#efeff4" stroke-width="22"/>
        ${arcs}
        <text x="${cx}" y="${cy - 6}" text-anchor="middle" class="donut-center-k">${esc(centerLabel)}</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" class="donut-center-v">${esc(centerVal)}</text>
      </svg>
      <table class="clean-list">${legend}</table>
    </div>`;
}

let drillState = { kind: null, monthIdx: -1, scope: 'single' }; // monthIdx: -1 = 全期間

function openExpenseDrill(kind, monthIdx = null, scope = null) {
  const R = lastResult || compute();
  if (kind === 'opneed') {
    const defIdx = R.opPeakIdx >= 0 ? R.opPeakIdx : 0;
    drillState = { kind: 'opneed', monthIdx: monthIdx === null ? defIdx : monthIdx, scope: scope || 'single' };
    openOpNeedDrill(R);
    return;
  }
  if (kind === 'remain') { openRemainDrill(R); return; }
  drillState = { kind, monthIdx: monthIdx === null ? -1 : monthIdx, scope: 'single' };
  const meta = {
    rev: { title: '收入（應收）來源明細', center: '應收' },
    cost: { title: '業務直接成本明細', center: '直接成本' },
    exp: { title: '公司固定費用明細', center: '公司費用' },
    cap: { title: '資本支出明細', center: '資本支出' },
  }[kind];
  if (!meta) return;

  const mIdx = drillState.monthIdx;
  const valOf = l => (mIdx < 0 ? l.total : (l.series[mIdx] || 0));
  const rows = R.lines
    .filter(l => l.kind === kind)
    .map(l => ({ l, v: valOf(l) }))
    .sort((a, b) => b.v - a.v);
  const tot = rows.reduce((a, x) => a + x.v, 0);
  const filledCount = rows.filter(x => x.v > 0).length;
  const pal = kind === 'rev' ? REV_PALETTE : PALETTE;

  const slices = rows.map(({ l, v }, idx) => {
    const prefix = l.parent ? `${costParentLabel(l.parent)} › ` : l.group ? `${l.group} › ` : '';
    return { label: `${prefix}${l.name}`, value: v, color: pal[idx % pal.length] };
  });

  const mOpts = `<option value="-1" ${mIdx < 0 ? 'selected' : ''}>全期間（${R.H} 個月合計）</option>`
    + R.ms.map((m, i) => `<option value="${i}" ${mIdx === i ? 'selected' : ''}>單月：${m.label}</option>`).join('');
  const periodTxt = mIdx < 0 ? `${R.H} 個月合計` : `${R.ms[mIdx].label} 單月`;

  $('#drillTitle').textContent = meta.title;
  $('#drillSub').textContent = `共 ${rows.length} 個項目（有金額 ${filledCount} 項）｜${periodTxt} ${fmt(tot)}`;
  $('#drillBody').innerHTML = `
    <div class="modal-bar">
      <label style="font-size:12.5px;color:var(--muted);display:inline-flex;align-items:center;gap:8px">
        檢視區間 <select id="drillMonthSel">${mOpts}</select>
      </label>
      <span style="font-size:12.5px;color:var(--muted)">合計 <b style="color:var(--ink)">${fmt(tot)}</b></span>
    </div>
    ${donutChart(slices, meta.center, fmt(tot))}`;
  $('#drillModal').classList.remove('hidden');
}

function openOpNeedDrill(R) {
  const idx = Math.max(0, Math.min(R.H - 1, drillState.monthIdx));
  const isSingle = drillState.scope === 'single';
  const mLabel = R.ms[idx]?.label ?? '';
  const peakIdx = R.opPeakIdx;

  const pick = arr => (isSingle ? (arr[idx] || 0) : arr.slice(0, idx + 1).reduce((a, b) => a + b, 0));
  const inItems = R.lines.filter(l => l.kind === 'rev').map(l => ({ name: l.name, val: pick(l.series) })).filter(x => x.val > 0);
  const outItems = R.lines.filter(l => l.kind === 'cost' || l.kind === 'exp').map(l => {
    const pfx = l.parent ? `${costParentLabel(l.parent)} › ` : l.group ? `${l.group} › ` : '';
    return { name: `${pfx}${l.name}`, kind: l.kind === 'cost' ? '成本' : '公司費用', val: pick(l.series) };
  }).filter(x => x.val > 0).sort((a, b) => b.val - a.val);

  const totIn = inItems.reduce((a, b) => a + b.val, 0);
  const totOut = outItems.reduce((a, b) => a + b.val, 0);
  const net = totIn - totOut;
  const scopeLabel = isSingle ? `${mLabel} 單月` : `截至 ${mLabel} 累計`;

  const mOpts = R.ms.map((m, i) => `<option value="${i}" ${idx === i ? 'selected' : ''}>${m.label}${i === peakIdx ? '（最高墊付）' : ''}</option>`).join('');

  $('#drillTitle').textContent = '最高墊付週轉金（來源明細）';
  $('#drillSub').textContent = peakIdx >= 0
    ? `期間最高墊付發生於 ${R.ms[peakIdx].label}（${fmt(R.opNeed)}）；下方可切換查看任一單月或累計收支來源。`
    : '預估期間內每月累計營運收支皆為正數；下方仍可切換查看各月收支來源。';

  $('#drillBody').innerHTML = `
    <div class="modal-bar">
      <label style="font-size:12.5px;color:var(--muted);display:inline-flex;align-items:center;gap:8px">
        選擇月份 <select id="drillMonthSel">${mOpts}</select>
      </label>
      <div class="modal-seg" role="group" aria-label="單月或累計">
        <button type="button" class="${isSingle ? 'active' : ''}" data-dscope="single">單月明細</button>
        <button type="button" class="${!isSingle ? 'active' : ''}" data-dscope="cum">截至該月累計</button>
      </div>
    </div>
    <div class="banner ${net < 0 ? 'info' : 'good'}" style="margin:0 0 14px">
      ${scopeLabel}：營運收入 <b>${fmt(totIn)}</b> − 營運支出 <b>${fmt(totOut)}</b> ＝ <b class="${net < 0 ? 'neg' : 'pos'}">${fmt(net, true)}</b>${net < 0 ? `（需墊付 <b>${fmt(-net)}</b>）` : '（正向淨流入）'}
    </div>
    <h4 style="margin:0 0 6px;font-size:13px;color:var(--muted)">＋ ${scopeLabel}營運收入（合計 ${fmt(totIn)}）</h4>
    <table class="clean-list" style="margin-bottom:14px">
      ${inItems.map(x => `<tr><td>${esc(x.name)}</td><td><b class="pos">+${fmt(x.val)}</b></td></tr>`).join('') || '<tr><td class="sub-txt">本月無營運收入</td><td>0</td></tr>'}
    </table>
    <h4 style="margin:0 0 6px;font-size:13px;color:var(--muted)">− ${scopeLabel}營運支出（合計 ${fmt(totOut)}）</h4>
    <table class="clean-list">
      ${outItems.map(x => `<tr><td>${esc(x.name)} <span class="badge" style="margin-left:4px">${x.kind}</span></td><td><b class="neg">-${fmt(x.val)}</b></td></tr>`).join('') || '<tr><td class="sub-txt">本月無營運支出</td><td>0</td></tr>'}
    </table>`;
  $('#drillModal').classList.remove('hidden');
}

function openRemainDrill(R) {
  const remain = R.cash0 - R.totCap - R.opNeed;
  $('#drillTitle').textContent = '剩餘可自由動用資金（計算公式）';
  $('#drillSub').textContent = '從現有現金中扣除「一次性資本支出」與「期間內最高需墊付的營運週轉金」後的可用餘額。';
  $('#drillBody').innerHTML = `
    <table class="clean-list">
      <tr><td>現有現金總計</td><td><b>${fmt(R.cash0)}</b></td></tr>
      <tr><td>− 資本支出（一次性投入）</td><td><b class="neg">-${fmt(R.totCap)}</b></td></tr>
      <tr><td>− 最高墊付週轉金（${R.opPeakIdx >= 0 ? R.ms[R.opPeakIdx].label + ' 最大墊付' : '無需墊付'}）</td><td><b class="neg">-${fmt(R.opNeed)}</b></td></tr>
      <tr><td><b>＝ 剩餘可自由動用資金</b></td><td><b class="${remain < 0 ? 'neg' : 'pos'}">${fmt(remain)}</b></td></tr>
    </table>`;
  $('#drillModal').classList.remove('hidden');
}

function closeExpenseDrill() {
  $('#drillModal')?.classList.add('hidden');
}

function renderCharts(R) {
  const revSlices = state.revenues.map((r, idx) => {
    const line = R.lines.find(l => l.key === 'rev:' + r.id);
    return { label: r.name, value: line ? line.total : 0, color: REV_PALETTE[idx % REV_PALETTE.length] };
  });

  const outSlices = [
    { label: '業務直接成本', value: R.totCost, color: '#f0c451', drill: 'cost' },
    { label: '公司固定費用', value: R.totExp, color: '#d9a7b0', drill: 'exp' },
    { label: '資本支出', value: R.totCap, color: '#9bb8a3', drill: 'cap' },
  ];

  // 各業務線毛利對比
  const bizRows = state.revenues.map(r => {
    const revLine = R.lines.find(l => l.key === 'rev:' + r.id);
    const rev = revLine ? revLine.total : 0;
    const cost = R.lines.filter(l => l.kind === 'cost' && l.parentId === r.id).reduce((a, l) => a + l.total, 0);
    const margin = rev - cost;
    const rate = rev > 0 ? ((margin / rev) * 100).toFixed(1) + '%' : '—';
    return { name: r.name, rev, cost, margin, rate };
  });
  const maxBiz = Math.max(1, ...bizRows.flatMap(b => [b.rev, b.cost]));

  const bizHtml = bizRows.some(b => b.rev > 0 || b.cost > 0)
    ? `<div class="biz-list">${bizRows.map(b => `
        <div class="biz-item">
          <div class="biz-head">
            <span class="biz-name">${esc(b.name)}</span>
            <span class="biz-meta">毛利 <b class="${b.margin < 0 ? 'neg' : 'pos'}">${fmt(b.margin, true)}</b>（毛利率 ${b.rate}）</span>
          </div>
          <div class="biz-bars">
            <div class="biz-track">
              <span>收入</span>
              <div class="biz-bar-bg"><div class="biz-bar-fill" style="width:${(b.rev / maxBiz) * 100}%;background:#38bdf8"></div></div>
              <span class="biz-bar-val">${fmt(b.rev)}</span>
            </div>
            <div class="biz-track">
              <span>成本</span>
              <div class="biz-bar-bg"><div class="biz-bar-fill" style="width:${(b.cost / maxBiz) * 100}%;background:#f0c451"></div></div>
              <span class="biz-bar-val">${fmt(b.cost)}</span>
            </div>
          </div>
        </div>`).join('')}</div>`
    : `<div class="empty-chart">尚無數據，請先在「營運架構圖」填寫金額</div>`;

  $('#tab-charts').innerHTML = `
    <div class="bento-2">
      <div class="card-apple">
        <h3>收入來源佔比</h3>
        <p class="desc">未來 ${R.H} 個月各業務線預估應收金額比例。</p>
        ${donutChart(revSlices, '總應收', fmt(R.totIn))}
      </div>
      <div class="card-apple">
        <h3>總支出結構佔比</h3>
        <p class="desc">點擊「業務直接成本」等任一類別，即可展開所有細項數與圓餅圖佔比。</p>
        ${donutChart(outSlices, '總應付', fmt(R.totOut))}
      </div>
    </div>

    <div class="card-apple">
      <h3>各業務線獲利能力對比（${R.H} 個月合計）</h3>
      <p class="desc">直接比較每條業務線的應收與對應成本，快速找出高毛利主力與虧損項目。</p>
      ${bizHtml}
    </div>

    <div class="card-apple">
      <h3>每月應收 vs 應付</h3>
      <p class="desc">觀察各月份的現金流入與流出節奏，滑鼠移至長條可看明細。</p>
      ${barChart(R)}
    </div>

    <div class="card-apple">
      <h3>期末現金餘額走勢</h3>
      <p class="desc">追蹤未來 ${R.H} 個月手頭現金水位，滑鼠移至任一月份可檢視詳細金額。</p>
      ${lineChart(R)}
    </div>`;
  bindChartTooltips($('#tab-charts'), R);
}

/* ---------------- Tab 3：現金運用 ---------------- */
function renderCash(R) {
  const cash = R.cash0;
  const cap = R.totCap, need = R.opNeed;
  const remain = cash - cap - need;
  const base = Math.max(cash, cap + need, 1);
  const seg = (v, c) => (v > 0 ? `<div style="width:${(v / base) * 100}%;background:${c}" title="${fmt(v)}"></div>` : '');
  const pct = v => (cash > 0 ? ((v / cash) * 100).toFixed(1) + '%' : '—');

  const minV = Math.min(...R.close);
  const negI = R.close.findIndex(v => v < 0);
  const opOutAvg = (R.totCost + R.totExp) / R.H;
  const runwayNoRev = opOutAvg > 0 ? (cash - cap) / opOutAvg : Infinity;

  let verdict;
  if (isBlank(state.cash)) verdict = `<div class="banner info">請先在上方填入「現有現金」，即可立即算出資金配置比例與安全支撐月數。</div>`;
  else if (negI >= 0) verdict = `<div class="banner bad">⚠️ 依目前預估，現金將於 <b>${R.ms[negI].label}</b> 轉負，最低缺口 <b>${fmt(minV)}</b>，建議提前準備週轉金或調整支出。</div>`;
  else verdict = `<div class="banner good">✓ 預估期間內現金充裕，最低水位為 <b>${fmt(minV)}</b>（${R.ms[R.close.indexOf(minV)].label}）。</div>`;

  const kindRows = [
    ['收入（應收）', R.totIn, '#38bdf8', 'rev'],
    ['支出成本', R.totCost, '#f0c451', 'cost'],
    ['公司費用', R.totExp, '#d9a7b0', 'exp'],
    ['資本支出', R.totCap, '#9bb8a3', 'cap'],
  ];
  const peakHint = R.opNeed > 0 && R.opPeakIdx >= 0 ? `（${R.ms[R.opPeakIdx].label} 需先墊付）` : '（期間無需墊付）';
  const detail = R.lines.filter(l => l.total).sort((a, b) => b.total - a.total);
  const kindBadge = {
    rev: '<span class="badge ok" style="margin-left:6px">收入</span>',
    cost: '<span class="badge bad" style="margin-left:6px">成本支出</span>',
    exp: '<span class="badge bad" style="margin-left:6px">公司費用</span>',
    cap: '<span class="badge" style="margin-left:6px">資本支出</span>',
  };

  $('#tab-cash').innerHTML = `
    <div class="bento-2">
      <div class="card-apple">
        <h3>現有現金運用分配</h3>
        <p class="desc">點擊下方任一項目，即可展開計算公式與對應的收支來源明細。</p>
        <div class="storage-bar">${seg(cap, '#9bb8a3')}${seg(need, '#f0c451')}${seg(Math.max(0, remain), '#10b981')}</div>
        <table class="clean-list">
          <tr class="drill-row" data-drill="cap" title="點擊查看資本支出細項"><td><span class="dot" style="background:#9bb8a3"></span>資本支出（設備、裝潢、籌備…）</td><td><b>${fmt(cap)}</b></td><td class="sub-txt">${pct(cap)}</td></tr>
          <tr class="drill-row" data-drill="opneed" title="點擊查看為什麼需要這筆墊付週轉金"><td><span class="dot" style="background:#f0c451"></span>最高墊付週轉金${peakHint}</td><td><b>${fmt(need)}</b></td><td class="sub-txt">${pct(need)}</td></tr>
          <tr class="drill-row" data-drill="remain" title="點擊查看計算公式"><td><span class="dot" style="background:${remain >= 0 ? '#10b981' : '#e11d48'}"></span>${remain >= 0 ? '剩餘可自由動用' : '資金不足（需補足）'}</td><td><b class="${remain < 0 ? 'neg' : 'pos'}">${fmt(remain)}</b></td><td class="sub-txt">${pct(remain)}</td></tr>
          <tr><td><b>現有現金總計</b></td><td><b>${isBlank(state.cash) ? '未填寫' : fmt(cash)}</b></td><td class="sub-txt">${cash > 0 ? '100%' : '—'}</td></tr>
        </table>
        ${verdict}
      </div>

      <div class="card-apple">
        <h3>資金健康度與支撐力</h3>
        <p class="desc">根據您在營運架構圖填寫的收支預估即時推算。</p>
        <div class="stat-rows">
          <div><span>每月平均應收</span><b>${fmt(R.totIn / R.H)}</b></div>
          <div><span>每月平均應付（成本＋公司費用）</span><b>${fmt(opOutAvg)}</b></div>
          <div><span>每月平均營運淨流入</span><b class="${R.totIn / R.H - opOutAvg < 0 ? 'neg' : 'pos'}">${fmt(R.totIn / R.H - opOutAvg, true)}</b></div>
          <div><span>建議安全準備金（3 個月固定費用）</span><b>${fmt((R.totExp / R.H) * 3)} ${!isBlank(state.cash) && R.totExp > 0 ? (minV >= (R.totExp / R.H) * 3 ? '<span class="badge ok" style="margin-left:6px">達標</span>' : '<span class="badge todo" style="margin-left:6px">不足</span>') : ''}</b></div>
          <div><span>零收入時（扣資本支出）可支撐</span><b>${isBlank(state.cash) ? '—' : Number.isFinite(runwayNoRev) ? Math.max(0, runwayNoRev).toFixed(1) + ' 個月' : '無固定支出'}</b></div>
          <div><span>累計營運現金流轉正月份</span><b>${R.opNeed === 0 ? '一開始即為正' : R.breakEven >= 0 ? R.ms[R.breakEven].label : '期間內尚未轉正'}</b></div>
          <div><span>期後待收 / 待付（收付款時間差）</span><b>${fmt(R.beyondIn)} / ${fmt(R.beyondOut)}</b></div>
        </div>
      </div>
    </div>

    <div class="bento-2">
      <div class="card-apple">
        <h3>各類別期間合計</h3>
        <p class="desc">點擊任一類別可展開所有細項與圓餅圖佔比。</p>
        <table class="clean-list">
          ${kindRows.map(([n, v, c, d]) => `<tr class="drill-row" data-drill="${d}" title="點擊查看所有細項"><td><span class="dot" style="background:${c}"></span>${n}</td><td><b>${fmt(v)}</b></td><td class="sub-txt">月均 ${fmt(v / R.H)}</td></tr>`).join('')}
          <tr><td><b>期間淨現金流</b></td><td><b class="${R.totIn - R.totOut < 0 ? 'neg' : 'pos'}">${fmt(R.totIn - R.totOut, true)}</b></td><td class="sub-txt">月均 ${fmt((R.totIn - R.totOut) / R.H, true)}</td></tr>
        </table>
      </div>
      <div class="card-apple">
        <h3>金額佔比前 10 大項目</h3>
        <table class="clean-list">
          ${detail.slice(0, 10).map(l => {
            const isIn = l.kind === 'rev';
            const prefix = l.parent ? `${costParentLabel(l.parent)} › ` : l.group ? `${l.group} › ` : '';
            return `<tr><td>${esc(prefix)}${esc(l.name)}${kindBadge[l.kind]}</td><td><b class="${isIn ? 'pos' : 'neg'}">${isIn ? '+' : '-'}${fmt(l.total)}</b></td></tr>`;
          }).join('') || '<tr><td class="sub-txt">尚無資料，請先在營運架構圖填寫預估金額</td></tr>'}
        </table>
      </div>
    </div>`;
}

/* ---------------- Tab 3：每月應收應付 ---------------- */
function renderMonthly(R) {
  const head = `<tr><th>項目（${state.unit === '萬' ? '萬元' : '元'}）</th>${R.ms.map(m => `<th>${m.label}</th>`).join('')}<th>合計</th></tr>`;
  const numCells = arr => arr.map(v => `<td class="num ${v < 0 ? 'neg' : ''}">${fmtCell(v) || '–'}</td>`).join('');
  const lineRow = l => `<tr>
      <td>${l.parent ? `<span class="sub-name">${esc(costParentLabel(l.parent))} ›</span> ` : l.group ? `<span class="sub-name">${esc(l.group)} ›</span> ` : ''}${esc(l.name)}</td>
      ${l.series.map((v, i) => `<td class="cell ${l.ov.has(i) ? 'ov' : ''}"><input type="text" inputmode="decimal" data-ov="${l.key}" data-ym="${R.ms[i].ym}" value="${fmtCell(v, l.ov.has(i))}" placeholder="–" aria-label="${esc(l.name)} ${R.ms[i].label}"></td>`).join('')}
      <td class="num"><b>${fmtCell(l.total) || '–'}</b></td></tr>`;
  const sec = (t, cls) => `<tr class="sec ${cls}"><td colspan="${R.H + 2}">${t}</td></tr>`;
  const totalRow = (name, arr, cls) => {
    const sum = arr.reduce((a, b) => a + b, 0);
    return `<tr class="${cls}"><td>${name}</td>${numCells(arr)}<td class="num ${sum < 0 ? 'neg' : ''}">${fmtCell(sum) || '–'}</td></tr>`;
  };
  const by = k => R.lines.filter(l => l.kind === k);
  const ovCount = Object.values(state.overrides).reduce((a, o) => a + Object.keys(o).length, 0);

  const modeHint = viewMode === 'budget'
    ? '目前為「預算模式」（完全依營運架構圖公式顯示）。若點擊任一格輸入當月實際金額，系統將自動切換至「實際」模式。'
    : '目前為「實際模式」：黃底為手動輸入的實際金額，白底為沿用預算公式（清空黃底即恢復預算）。首頁營運架構圖會同步顯示此表彙總金額。';

  $('#tab-monthly').innerHTML = `
    <div class="card-apple">
      <div class="table-head-bar">
        <div>
          <h3>未來每月應收應付明細</h3>
          <p class="desc" style="margin-bottom:0">${modeHint}</p>
        </div>
        <button type="button" class="icon-btn" data-act="clear-ov" ${ovCount ? '' : 'disabled'}>清除手動覆寫（${ovCount}）</button>
      </div>
      <div class="table-wrap">
        <table class="mt">
          <thead>${head}</thead>
          <tbody>
            ${sec('應收｜收入來源', 'in')}
            ${by('rev').map(lineRow).join('')}
            ${totalRow('應收合計', R.inS, 'total')}
            ${sec('應付｜支出成本', 'out')}
            ${by('cost').map(lineRow).join('')}
            ${totalRow('成本小計', R.costS, 'total')}
            ${sec('應付｜公司費用', 'out')}
            ${by('exp').map(lineRow).join('')}
            ${totalRow('公司費用小計', R.expS, 'total')}
            ${sec('應付｜資本支出', 'out')}
            ${by('cap').map(lineRow).join('')}
            ${totalRow('資本支出小計', R.capS, 'total')}
            ${totalRow('應付合計', R.outS, 'total')}
            ${totalRow('淨現金流（應收 − 應付）', R.net, 'net')}
            <tr><td>期初現金</td>${numCells(R.open)}<td class="num"></td></tr>
            <tr class="close"><td>期末現金</td>${numCells(R.close)}<td class="num"></td></tr>
          </tbody>
        </table>
      </div>
      ${R.beyondIn || R.beyondOut ? `<p class="desc" style="margin:12px 0 0">＊因收付款時間差，預估期間結束後尚有應收 ${fmt(R.beyondIn)}、應付 ${fmt(R.beyondOut)} 未列入上表。</p>` : ''}
    </div>`;
}

/* ---------------- CSV 匯出 ---------------- */
function exportCSV() {
  const R = compute();
  const rows = [[`${state.company} 每月應收應付（元）`], ['項目', ...R.ms.map(m => m.label), '合計']];
  const add = (name, arr) => rows.push([name, ...arr.map(v => Math.round(v)), Math.round(arr.reduce((a, b) => a + b, 0))]);
  const kinds = [['rev', '應收'], ['cost', '應付-成本'], ['exp', '應付-公司費用'], ['cap', '應付-資本支出']];
  kinds.forEach(([k, t]) => R.lines.filter(l => l.kind === k).forEach(l => add(`${t}｜${l.parent ? costParentLabel(l.parent) + '›' : ''}${l.name}`, l.series)));
  add('應收合計', R.inS); add('應付合計', R.outS); add('淨現金流', R.net);
  rows.push(['期初現金', ...R.open.map(Math.round)]);
  rows.push(['期末現金', ...R.close.map(Math.round)]);
  const csv = '\ufeff' + rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${state.company || 'company'}_現金流預估.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------------- 狀態綁定 ---------------- */
function getPath(path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), state);
}
function setPath(path, val) {
  const parts = path.split('.');
  const last = parts.pop();
  const obj = parts.reduce((o, k) => o[k], state);
  obj[last] = val;
}

function syncStatic() {
  $$('[data-bind]').forEach(el => {
    if (el.closest('main')) return;
    const v = getPath(el.dataset.bind);
    el.value = v ?? '';
  });
  const cashEl = $('#cashInput');
  if (cashEl && document.activeElement !== cashEl) cashEl.value = toDisplayInput(state.cash);
  $$('[data-unit-label]').forEach(el => { el.textContent = '元'; });
  $$('.unit-btn').forEach(b => b.classList.toggle('active', b.dataset.unit === state.unit));
  const theme = currentHeroTheme();
  const banner = $('.hero-banner');
  if (banner) banner.dataset.theme = theme;
  $$('[data-htheme]').forEach(b => b.classList.toggle('active', b.dataset.htheme === theme));
  $$('[data-vmode]').forEach(b => b.classList.toggle('active', b.dataset.vmode === viewMode));
  document.title = `${state.company || '公司'}｜營運架構與現金流預估`;
}

function refresh() {
  const R = compute();
  renderKPIs(R);
  if (activeTab === 'structure' && viewMode === 'actual') renderStructure(R);
  updateCalcs(R);
  if (activeTab === 'charts') renderCharts(R);
  if (activeTab === 'cash') renderCash(R);
  if (activeTab === 'monthly') renderMonthly(R);
  const titleEl = $('#figmaCompanyTitle');
  if (titleEl) titleEl.textContent = state.company || '公司名稱';
  document.title = `${state.company || '公司'}｜營運架構與現金流預估`;
}
function renderAll() { syncStatic(); renderStructure(); refresh(); }

document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.money) {
    const raw = el.value.trim();
    setPath(el.dataset.money, raw === '' ? null : Number(raw));
    save();
    refresh();
    return;
  }
  if (!el.dataset.bind || el.tagName === 'SELECT' || 'rerender' in el.dataset) return;
  let v = el.value;
  if (el.dataset.type === 'num') v = v === '' ? null : Number(v);
  else if (el.dataset.type === 'int') v = parseInt(v, 10);
  setPath(el.dataset.bind, v);
  save();
  refresh();
});

document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'drillMonthSel') {
    openExpenseDrill(drillState.kind, Number(el.value), drillState.scope);
    return;
  }
  if (el.dataset.ov) {
    const parsed = parseUserNumber(el.value);
    const key = el.dataset.ov, ym = el.dataset.ym;
    if (parsed === null || Number.isNaN(parsed)) {
      if (state.overrides[key]) { delete state.overrides[key][ym]; if (!Object.keys(state.overrides[key]).length) delete state.overrides[key]; }
    } else {
      (state.overrides[key] ||= {})[ym] = parsed * unitMul();
      viewMode = 'actual'; // 輸入實際金額時自動切換至「實際」模式
      syncStatic();
    }
    save(); refresh();
    return;
  }
  if (!el.dataset.bind) return;
  if (el.tagName === 'SELECT' || 'rerender' in el.dataset) {
    const prevStartYM = state.startYM;
    let v = el.value;
    if (el.dataset.type === 'int') v = parseInt(v, 10);
    setPath(el.dataset.bind, v);

    // 往前調整「起始月份」（例如開放 2026/12 以前的歷史月份）時，保留原有項目的實際月份位置不跑掉
    if (el.dataset.bind === 'startYM' && prevStartYM && v && prevStartYM !== v) {
      const toNum = ym => { const [y, m] = String(ym).split('-').map(Number); return y * 12 + (m - 1); };
      const delta = toNum(prevStartYM) - toNum(v);
      if (Number.isFinite(delta) && delta !== 0) {
        const shift = m => Math.max(1, (num(m) || 1) + delta);
        state.revenues.forEach(r => {
          r.start = shift(r.start);
          if (Array.isArray(r.installments)) {
            r.installments.forEach(ins => {
              ins.invMonth = shift(ins.invMonth);
              ins.payMonth = shift(ins.payMonth);
            });
          }
        });
        state.expenses.forEach(ex => { ex.start = shift(ex.start); });
        state.capex.forEach(k => { k.month = shift(k.month); });
        // 若往前拉長歷史月份，自動把統計期間補齊避免後面月份被裁掉
        if (delta > 0) {
          const needed = state.horizon + delta;
          const optsH = [6, 12, 18, 24, 36, 48, 60];
          state.horizon = optsH.find(h => h >= needed) || 60;
        }
      }
    }

    // 切換為「分期開發票／指定收款」時，若尚未有分期資料，自動拆出 2 期預設值
    const mInst = el.dataset.bind.match(/^revenues\.(\d+)\.everyN$/);
    if (mInst && v === -1) {
      const r = state.revenues[Number(mInst[1])];
      if (!Array.isArray(r.installments) || !r.installments.length) {
        const half = r.amount ? Math.round(num(r.amount) / 2) : null;
        const s1 = r.start || 1;
        const p1 = Math.min(state.horizon, s1 + num(r.delay));
        const s2 = Math.min(state.horizon, s1 + 1);
        const p2 = Math.min(state.horizon, s2 + num(r.delay));
        r.installments = [
          { id: nid('i'), invMonth: s1, payMonth: p1, amount: half },
          { id: nid('i'), invMonth: s2, payMonth: p2, amount: half },
        ];
      }
    }
    save();
    renderAll();
  }
});

document.addEventListener('click', e => {
  const seg = e.target.closest('.seg-btn');
  if (seg) {
    activeTab = seg.dataset.tab;
    $$('.seg-btn').forEach(b => {
      const on = b === seg;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on);
    });
    $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + activeTab));
    refresh();
    return;
  }

  const dScope = e.target.closest('[data-dscope]');
  if (dScope) {
    openExpenseDrill(drillState.kind, drillState.monthIdx, dScope.dataset.dscope);
    return;
  }

  const drillEl = e.target.closest('[data-drill]');
  if (drillEl) {
    openExpenseDrill(drillEl.dataset.drill);
    return;
  }
  if (e.target.id === 'drillModal' || e.target.closest('#drillClose')) {
    closeExpenseDrill();
    return;
  }

  const vMode = e.target.closest('[data-vmode]');
  if (vMode) {
    viewMode = vMode.dataset.vmode;
    renderAll();
    return;
  }

  const hTheme = e.target.closest('[data-htheme]');
  if (hTheme) {
    state.heroTheme = hTheme.dataset.htheme;
    save();
    syncStatic();
    if (lastResult) renderKPIs(lastResult);
    return;
  }

  const hMode = e.target.closest('[data-hmode]');
  if (hMode) {
    heroMode = hMode.dataset.hmode;
    $$('.mode-btn').forEach(b => b.classList.toggle('active', b === hMode));
    if (lastResult) renderHeroTrend(lastResult);
    return;
  }

  const hSer = e.target.closest('[data-hseries]');
  if (hSer) {
    const k = hSer.dataset.hseries;
    heroSeriesOn[k] = !heroSeriesOn[k];
    if (lastResult) renderHeroTrend(lastResult);
    return;
  }

  const zBtn = e.target.closest('[data-zoom]');
  if (zBtn) {
    diagramZoom = zBtn.dataset.zoom === 'fit' ? 'fit' : Number(zBtn.dataset.zoom);
    $$('.zoom-btn').forEach(b => b.classList.toggle('active', b === zBtn));
    applyDiagramZoom();
    return;
  }

  const uBtn = e.target.closest('.unit-btn');
  if (uBtn) {
    state.unit = uBtn.dataset.unit;
    save();
    renderAll();
    return;
  }

  const dBtn = e.target.closest('[data-drawer]');
  if (dBtn) {
    const k = dBtn.dataset.drawer;
    if (openDrawers.has(k)) openDrawers.delete(k); else openDrawers.add(k);
    renderStructure();
    refresh();
    return;
  }

  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const i = Number(btn.dataset.i), j = Number(btn.dataset.j);
  switch (btn.dataset.act) {
    case 'add-rev':
      state.revenues.push({ id: nid('r'), name: '新收入來源', amount: null, unitLabel: '月', everyN: 1, start: 1, delay: 0, audiences: ['一般民眾'], revDashed: false, costDashed: true, costs: [] });
      break;
    case 'del-rev':
      if (!confirm(`確定刪除「${state.revenues[i].name}」及其成本項目？`)) return;
      state.revenues.splice(i, 1); break;
    case 'add-cost':
      state.revenues[i].costs.push({ id: nid('c'), name: '新成本項目', mode: 'per', value: null, delay: 0 }); break;
    case 'del-cost':
      state.revenues[i].costs.splice(j, 1); break;
    case 'toggle-cost-mode': {
      const r = state.revenues[i];
      const c = r.costs[j];
      const revAmt = num(r.amount);
      if (c.mode === 'pct') {
        // % → 直接填寫金額（自動換算成對應金額方便直接修改）
        const converted = (!isBlank(c.value) && revAmt > 0) ? Math.round(revAmt * num(c.value) / 100) : null;
        c.mode = Number(r.everyN) === 0 ? 'once' : 'per';
        c.value = converted;
      } else {
        // 金額 → % 收入（若已有收入金額自動反推百分比）
        const converted = (!isBlank(c.value) && revAmt > 0) ? Number(((num(c.value) / revAmt) * 100).toFixed(1)) : null;
        c.mode = 'pct';
        c.value = converted;
      }
      break;
    }
    case 'add-aud':
      state.revenues[i].audiences.push('新客群'); break;
    case 'del-aud':
      state.revenues[i].audiences.splice(j, 1); break;
    case 'add-inst': {
      const r = state.revenues[i];
      r.installments ||= [];
      const last = r.installments.at(-1);
      const nextM = last ? Math.min(state.horizon, (num(last.invMonth) || 1) + 1) : 1;
      r.installments.push({ id: nid('i'), invMonth: nextM, payMonth: nextM, amount: null });
      break;
    }
    case 'del-inst':
      state.revenues[i].installments?.splice(j, 1); break;
    case 'add-exp':
      state.expenses.push({ id: nid('e'), name: '新費用', group: '', amount: null, everyN: 1, start: 1 }); break;
    case 'del-exp':
      state.expenses.splice(i, 1); break;
    case 'add-cap':
      state.capex.push({ id: nid('k'), name: '新資本支出', amount: null, month: 1 }); break;
    case 'del-cap':
      state.capex.splice(i, 1); break;
    case 'goto-monthly': {
      activeTab = 'monthly';
      $$('.seg-btn').forEach(b => {
        const on = b.dataset.tab === 'monthly';
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on);
      });
      $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-monthly'));
      refresh();
      return;
    }
    case 'clear-ov':
      if (!confirm('確定清除所有手動覆寫的月份數字？')) return;
      state.overrides = {}; break;
    case 'clear-rev-ov': {
      const k = btn.dataset.key;
      if (k && state.overrides[k]) delete state.overrides[k];
      break;
    }
    default: return;
  }
  save();
  renderAll();
});

document.addEventListener('focusin', e => {
  const el = e.target;
  if (el.dataset && el.dataset.ov) {
    el.value = el.value.replace(/,/g, '');
    requestAnimationFrame(() => el.select());
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeExpenseDrill();
  if (e.key === 'Enter' && e.target?.dataset?.ov) {
    e.preventDefault();
    e.target.blur();
  }
});

/* ---------------- 12 個月實戰範例試算 ---------------- */
function sampleScenario() {
  const C = (name, mode, value, delay = 0) => ({ id: nid('c'), name, mode, value, delay });
  const E = (name, amount, group = '', everyN = 1, start = 1) => ({ id: nid('e'), name, group, amount, everyN, start });
  const K = (name, amount, month = 1) => ({ id: nid('k'), name, amount, month });
  return {
    company: state.company || '公司名稱',
    cash: 2500000,
    startYM: state.startYM || nextMonthYM(),
    horizon: 12,
    unit: '萬',
    heroTheme: currentHeroTheme(),
    revenues: [
      {
        id: nid('r'), name: '商品收入（兩檔聯名）', amount: 1000000, unitLabel: '專案', everyN: -1, start: 4, delay: 1,
        audiences: ['一般民眾'], revDashed: false, costDashed: false,
        installments: [
          { id: nid('i'), invMonth: 3, payMonth: 4, amount: 300000 },
          { id: nid('i'), invMonth: 4, payMonth: 5, amount: 700000 },
          { id: nid('i'), invMonth: 9, payMonth: 10, amount: 360000 },
          { id: nid('i'), invMonth: 10, payMonth: 11, amount: 840000 },
        ],
        costs: [
          C('商品設計', 'pct', 15), C('商品製作', 'pct', 15), C('發行通路抽成', 'pct', 25),
          C('行銷廠商抽成', 'pct', 5), C('行銷費用', 'pct', 15),
        ],
      },
      {
        id: nid('r'), name: '占卜服務', amount: 90000, unitLabel: '月', everyN: 1, start: 1, delay: 0,
        audiences: ['一般民眾'], revDashed: false, costDashed: true,
        costs: [C('占卜工具', 'monthly', 5000), C('場地租金（非工作室的特約場地）', 'monthly', 10000)],
      },
      {
        id: nid('r'), name: '占卜教學', amount: 80000, unitLabel: '期', everyN: 3, start: 3, delay: 0,
        audiences: ['一般民眾', '在業人士'], revDashed: false, costDashed: true,
        costs: [C('占卜工具', 'per', 5000), C('講義印製', 'per', 7000), C('場地租金（非工作室的特約場地）', 'per', 8000)],
      },
      {
        id: nid('r'), name: '宮廟服務', amount: 30000, unitLabel: '月', everyN: 1, start: 1, delay: 0,
        audiences: ['在業人士', '在業人士'], revDashed: false, costDashed: true,
        costs: [C('供奉費', 'pct', 25)],
      },
      {
        id: nid('r'), name: '自媒體經營', amount: 40000, unitLabel: '月', everyN: 1, start: 7, delay: 0,
        audiences: ['一般民眾'], revDashed: true, costDashed: true,
        costs: [C('剪輯外包 or AI工具', 'monthly', 15000)],
      },
    ],
    expenses: [
      E('租金', 35000), E('人事薪資', 100000),
      E('交通', 4000, '公司一般管銷'), E('餐費', 5000, '公司一般管銷'), E('行政雜費', 4000, '公司一般管銷'),
      E('交際', 5000, '公司一般管銷'), E('水電', 4000, '公司一般管銷'), E('網路 / 電話', 3000, '公司一般管銷'),
      E('資訊設備（AI工具）', 5000), E('公司廣告（IG/FB）', 20000), E('供俸費用（廟宇捐款）', 5000),
      E('營業稅', 20000, '稅金', 2, 2), E('營所稅', 0, '稅金', 12, 12), E('會計師', 3000, '稅金'),
    ],
    capex: [
      K('設備', 150000, 1), K('裝潢', 350000, 1),
      K('公司成立前置籌備雜支', 100000, 1), K('其他（安神神桌）', 50000, 1),
    ],
    overrides: {},
  };
}

/* ---------------- AI 老闆＋CFO 一鍵財務診斷 ---------------- */
function openAiDiagnosis() {
  const R = lastResult || compute();
  const H = R.H;
  const opOut = R.totCost + R.totExp;
  const opNet = R.totIn - opOut;
  const gross = R.totIn - R.totCost;
  const avgGross = gross / H;
  const avgExp = R.totExp / H;
  const reserve3m = avgExp > 0 ? avgExp * 3 : (opOut / H) * 3;
  const reserveBasis = avgExp > 0 ? '3 個月公司固定費用' : '3 個月營運支出';
  const minCash = Math.min(...R.close);
  const minIdx = R.close.indexOf(minCash);
  const blanks = countBlank();

  // 掃描所有業務線毛利
  const biz = state.revenues.map(r => {
    const rev = R.lines.find(l => l.key === 'rev:' + r.id)?.total || 0;
    const cost = R.lines.filter(l => l.kind === 'cost' && l.parentId === r.id).reduce((a, l) => a + l.total, 0);
    const margin = rev - cost;
    const rate = rev > 0 ? (margin / rev) * 100 : null;
    return { name: r.name, rev, cost, margin, rate };
  });
  const losers = biz.filter(b => b.rev > 0 && b.margin < 0);
  const stars = biz.filter(b => b.rev > 0 && b.margin > 0).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0));

  // 健康評級
  let grade = 'A', summary = '財務結構健康：營業淨利為正，且預估期間內現金安全水位充裕。';
  if (minCash < 0 && !isBlank(state.cash)) {
    grade = 'D';
    summary = `現金斷鏈警報：依目前預估，現金將於 ${R.ms[minIdx]?.label} 跌破零點（最低 ${fmt(minCash)}），必須立即調整結構或備妥週轉金。`;
  } else if (opNet < 0 || losers.length > 0) {
    grade = 'C';
    summary = opNet < 0
      ? `營運呈現虧損（營業淨額 ${fmt(opNet, true)}）：目前收入毛利尚不足以完全覆蓋每月固定費用，需優化成本結構或拉高高毛利業務。`
      : `整體營業雖為正（${fmt(opNet, true)}），但偵測到虧損業務線，建議先止血再放大。`;
  } else if (isBlank(state.cash) || blanks > 10 || (R.cash0 > 0 && minCash < reserve3m)) {
    grade = 'B';
    summary = isBlank(state.cash)
      ? `營業結構正向（營業淨額 ${fmt(opNet, true)}），但尚未填寫「現有現金」，填入後即可檢核 3 個月安全準備金。`
      : minCash < reserve3m
        ? `營業結構正向，但最低現金水位（${fmt(minCash)}）低於「${reserveBasis}」門檻（${fmt(reserve3m)}），建議補足 3 個月以上安全準備金。`
        : `營業結構正向且現金充裕，補齊剩餘 ${blanks} 項空白預估欄位後即可達 A 級。`;
  }

  // 三大關鍵真相卡片
  const truths = [];
  // 1. 固定管銷 vs 毛利體檢
  if (R.totExp === 0) {
    truths.push({
      cls: 'warn',
      title: '真相 ①｜公司固定費用尚未填寫（小心低估燒錢速度）',
      body: `目前「支出公司費用」合計為 0。建議至少先填入<b>租金、人事薪資、管銷與廣告</b>，才能算出真實的每月損益兩平門檻（目前月均毛利為 <b>${fmt(avgGross)}</b>）。`,
    });
  } else if (avgGross < avgExp) {
    truths.push({
      cls: 'bad',
      title: `真相 ①｜每月固定費用（${fmt(avgExp)}）高於月均毛利（${fmt(avgGross)}）`,
      body: `平均每個月光維持營運就會倒貼 <b>${fmt(avgExp - avgGross)}</b>，${H} 個月累計營業淨額為 <b class="neg">${fmt(opNet, true)}</b>。必須把月固定費用壓低或拉高高毛利業務收入，才能轉虧為盈。`,
    });
  } else {
    truths.push({
      cls: 'good',
      title: `真相 ①｜業務毛利（月均 ${fmt(avgGross)}）已足以覆蓋固定費用（月均 ${fmt(avgExp)}）`,
      body: `平均每月可穩定產生 <b>${fmt(avgGross - avgExp, true)}</b> 營業淨利，${H} 個月營業淨額達 <b class="pos">${fmt(opNet, true)}</b>（淨利率 ${R.totIn > 0 ? Math.round((opNet / R.totIn) * 100) : 0}%）。`,
    });
  }

  // 2. 現金流與 3 個月安全準備金檢核
  if (isBlank(state.cash)) {
    truths.push({
      cls: 'warn',
      title: `真相 ②｜尚未設定「現有現金」（3 個月安全準備金門檻為 ${fmt(reserve3m)}）`,
      body: R.opNeed > 0 && R.opPeakIdx >= 0
        ? `系統偵測到 <b>${R.ms[R.opPeakIdx].label}</b> 最多需先墊付 <b>${fmt(R.opNeed)}</b>（另加資本支出 ${fmt(R.totCap)}），加上 3 個月安全準備金 <b>${fmt(reserve3m)}</b>，建議起手資金至少準備 <b>${fmt(R.opNeed + R.totCap + reserve3m)}</b> 以上。`
        : `依目前支出計算，3 個月安全準備金至少需 <b>${fmt(reserve3m)}</b>，請在上方填入「現有現金」以檢核是否達標。`,
    });
  } else if (minCash < 0) {
    truths.push({
      cls: 'bad',
      title: `真相 ②｜現金將於 ${R.ms[minIdx]?.label} 斷鏈（缺口 ${fmt(-minCash)}）`,
      body: `現有現金 ${fmt(R.cash0)} 無法撐過低谷。若要同時維持「${reserveBasis}（<b>${fmt(reserve3m)}</b>）」以上安全準備金，共需補足 <b>${fmt(-minCash + reserve3m)}</b>。`,
    });
  } else if (minCash < reserve3m) {
    truths.push({
      cls: 'warn',
      title: `真相 ②｜最低現金水位（${fmt(minCash)}）未達 3 個月安全準備金門檻（${fmt(reserve3m)}）`,
      body: `雖然期間內不會歸零，但在 <b>${R.ms[minIdx]?.label}</b> 會跌破 3 個月安全準備金（短缺 <b>${fmt(reserve3m - minCash)}</b>）。建議增備週轉金或將專案改為分期先收訂金。`,
    });
  } else {
    const monthsCovered = avgExp > 0 ? (minCash / avgExp).toFixed(1) : '3+';
    truths.push({
      cls: 'good',
      title: `真相 ②｜安全準備金達標！最低水位 ${fmt(minCash)}（超過 3 個月安全門檻 ${fmt(reserve3m)}）`,
      body: `即使在最低點（${R.ms[minIdx]?.label}）仍保有約 <b>${monthsCovered} 個月</b>固定費用作為安全準備金，現金流具備良好的抗風險緩衝。`,
    });
  }

  // 3. 業務線地雷與金雞母
  if (losers.length) {
    const lStr = losers.map(b => `<b>${esc(b.name)}</b>（毛利 <span class="neg">${fmt(b.margin, true)}</span>，毛利率 ${b.rate.toFixed(0)}%）`).join('、');
    const starStr = stars[0] ? `相對地，<b>${esc(stars[0].name)}</b>毛利率高達 <b>${stars[0].rate.toFixed(0)}%</b>，才是真正的獲利主力。` : '';
    truths.push({
      cls: 'bad',
      title: `真相 ③｜偵測到 ${losers.length} 條虧損業務線（賣越多虧越多！）`,
      body: `${lStr} 目前成本超過收入。${starStr}`,
    });
  } else if (stars.length) {
    const top = stars[0];
    truths.push({
      cls: 'good',
      title: `真相 ③｜獲利金雞母是「${esc(top.name)}」（毛利率 ${top.rate.toFixed(0)}%）`,
      body: `期間貢獻 <b>${fmt(top.margin)}</b> 毛利。建議優先把行銷預算與時間資源往高毛利服務／教學傾斜，放大整體淨利。`,
    });
  } else {
    truths.push({
      cls: 'warn',
      title: '真相 ③｜尚無足夠業務線收入數據',
      body: '請先在「營運架構圖」填寫各業務線預估收入與成本，AI 將自動幫你找出最賺錢與最燒錢的項目。',
    });
  }

  // 具體破局行動建議
  const tips = [];
  if (losers.length) tips.push(`立即調整 <b>${esc(losers[0].name)}</b> 的抽成與行銷比例，將總成本壓回 <b>75% 以內</b>（每檔至少留 25% 毛利）再啟動。`);
  if (!isBlank(state.cash) && minCash < reserve3m) tips.push(`為確保隨時保有 <b>3 個月以上安全準備金（${fmt(reserve3m)}）</b>，建議在 ${R.ms[minIdx]?.label} 前至少補足 <b>${fmt(reserve3m - minCash)}</b> 現金緩衝。`);
  if (R.opNeed > 0) tips.push(`針對大型專案改用「<b>分期開發票／預購先收 30～50% 訂金</b>」，把 ${R.ms[R.opPeakIdx]?.label ?? ''} 的墊付缺口（${fmt(R.opNeed)}）降到最低。`);
  if (avgExp > avgGross && R.totExp > 0) tips.push(`前半年優先控管固定費用，若能每月省下 <b>${fmt(avgExp - avgGross)}</b>（如縮小租金或改外包分潤），就能馬上達成月月損益兩平。`);
  if (stars[0]) tips.push(`放大高毛利的 <b>${esc(stars[0].name)}</b>（毛利率 ${stars[0].rate.toFixed(0)}%），例如增加開班頻率、推出套組或線上錄播課。`);
  if (blanks > 0) tips.push(`尚有 <b>${blanks} 個虛線預估欄位</b>未填寫（如租金、薪資、稅金），補齊後可再點一次「AI 一鍵診斷」取得更精準的 CFO 建議。`);

  $('#drillTitle').textContent = '✨ AI 老闆＋CFO 財務健檢報告';
  $('#drillSub').textContent = `根據你目前填寫的 ${H} 個月營運架構與現金流即時運算`;
  $('#drillBody').innerHTML = `
    <div class="diag-score">
      <div class="diag-grade ${grade}">${grade}</div>
      <div>
        <div style="font-size:12px;color:var(--muted);font-weight:600">綜合財務健康評級</div>
        <div style="font-size:13.5px;font-weight:600;color:var(--ink);margin-top:2px;line-height:1.45">${summary}</div>
      </div>
    </div>
    ${truths.map(t => `<div class="diag-card ${t.cls}"><h4>${t.title}</h4><p>${t.body}</p></div>`).join('')}
    <div class="diag-actions">
      <h4>💡 老闆破局行動建議</h4>
      <ul>${tips.map(t => `<li>${t}</li>`).join('')}</ul>
    </div>`;
  $('#drillModal').classList.remove('hidden');
}

$('#btnSample')?.addEventListener('click', () => {
  if (!confirm('要載入「12 個月完整實戰範例試算」嗎？（會取代目前畫面數值，之後仍可隨時修改或按重設）')) return;
  state = sampleScenario();
  openDrawers.clear();
  save();
  renderAll();
});

$('#btnAiDiag')?.addEventListener('click', openAiDiagnosis);

$('#btnCsv').addEventListener('click', exportCSV);
$('#btnPrint').addEventListener('click', () => {
  const R = compute();
  renderCharts(R); renderCash(R); renderMonthly(R);
  window.print();
});
$('#btnReset').addEventListener('click', () => {
  if (!confirm('確定重設為原始架構？目前填寫的資料將會清除。')) return;
  state = defaults();
  openDrawers.clear();
  save();
  renderAll();
});

/* ---------------- Firebase 登入與雲端即時同步 ---------------- */
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCCCJpuWcZJlnE6pAiiMB0VS6y3loPkAJ8",
  authDomain: "ryan-company-operation-system.firebaseapp.com",
  projectId: "ryan-company-operation-system",
  storageBucket: "ryan-company-operation-system.firebasestorage.app",
  messagingSenderId: "592553976467",
  appId: "1:592553976467:web:025240f119c0c84bb0e366",
};

const CLIENT_ID = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
let fbAuth = null, fbDb = null, unsubDoc = null, saveTimer = null, cloudReady = false;

function setSyncStatus(mode, text) {
  const el = $('#syncPill');
  if (!el) return;
  el.className = `sync-pill ${mode}`;
  const t = $('.sync-txt', el);
  if (t) t.textContent = text;
}

function initFirebase() {
  if (!window.firebase) { setSyncStatus('warn', '離線模式'); return; }
  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  fbAuth = firebase.auth();
  fbDb = firebase.firestore();
}

function workspotDoc() {
  return fbDb ? fbDb.collection('workspaces').doc('workspot') : null;
}

function scheduleCloudSave() {
  if (!cloudReady || !fbAuth?.currentUser || !fbDb) return;
  setSyncStatus('saving', '同步中…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await workspotDoc().set({
        stateJson: JSON.stringify(state),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedBy: fbAuth.currentUser.email || 'workspot',
        clientId: CLIENT_ID,
      });
      setSyncStatus('synced', '雲端已同步');
    } catch (err) {
      console.error('Firestore write error:', err);
      setSyncStatus('warn', '尚未設定資料庫規則');
    }
  }, 550);
}

function startCloudSync() {
  if (unsubDoc) { unsubDoc(); unsubDoc = null; }
  const docRef = workspotDoc();
  if (!docRef) return;
  setSyncStatus('saving', '同步連線中…');

  unsubDoc = docRef.onSnapshot(snap => {
    cloudReady = true;
    if (!snap.exists) {
      // 首次上線：把目前狀態初始化寫入雲端
      scheduleCloudSave();
      return;
    }
    const data = snap.data();
    if (!data || !data.stateJson) return;
    if (data.clientId === CLIENT_ID) {
      setSyncStatus('synced', '雲端已同步');
      return;
    }
    // 另一位使用者更新了資料 → 即時同步到本畫面
    try {
      const remote = JSON.parse(data.stateJson);
      state = { ...defaults(), ...remote };
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      if (!document.activeElement?.dataset?.ov) renderAll();
      setSyncStatus('synced', '已同步最新變更');
    } catch (e) {
      console.error('Parse remote state error:', e);
    }
  }, err => {
    console.error('Firestore listen error:', err);
    cloudReady = false;
    setSyncStatus('warn', '僅本機（待啟用 Firestore）');
  });
}

function setAuthed(ok) {
  const gate = $('#authGate'), shell = $('#appShell');
  if (!gate || !shell) return;
  gate.classList.toggle('hidden', ok);
  shell.classList.toggle('hidden', !ok);
  if (ok) {
    renderAll();
    requestAnimationFrame(applyDiagramZoom);
    startCloudSync();
  } else {
    if (unsubDoc) { unsubDoc(); unsubDoc = null; }
    cloudReady = false;
    $('#authPass').value = '';
    $('#authErr').textContent = '';
    setTimeout(() => $('#authUser')?.focus(), 50);
  }
}

const ACCOUNT_ALIASES = {
  workspot: 'ryanplay88@gmail.com',
  albert: 'albert860410@gmail.com',
};
const resolveLoginEmail = raw => {
  const s = String(raw || '').trim().toLowerCase();
  if (ACCOUNT_ALIASES[s]) return ACCOUNT_ALIASES[s];
  return s.includes('@') ? s : `${s}@workspot.local`;
};

$('#authForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const u = $('#authUser').value.trim();
  const p = $('#authPass').value.trim();
  const email = resolveLoginEmail(u);
  const btn = $('.auth-submit', $('#authForm'));
  $('#authErr').textContent = '';
  if (btn) { btn.disabled = true; btn.textContent = '登入中…'; }

  try {
    if (!fbAuth) throw new Error('Firebase 尚未載入，請檢查網路連線');
    await fbAuth.signInWithEmailAndPassword(email, p);
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
      $('#authErr').textContent = '請先到 Firebase 控制台啟用 Authentication（電子郵件／密碼）';
    } else if (code === 'auth/network-request-failed') {
      $('#authErr').textContent = '網路連線異常，請稍後再試';
    } else {
      $('#authErr').textContent = '帳號或密碼錯誤，請重新輸入';
    }
    const card = $('#authForm');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '登入'; }
  }
});

$('#togglePass')?.addEventListener('click', () => {
  const inp = $('#authPass');
  const btn = $('#togglePass');
  if (!inp || !btn) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  btn.setAttribute('aria-label', show ? '隱藏密碼' : '顯示密碼');
  $('.eye-open', btn)?.classList.toggle('hidden', show);
  $('.eye-off', btn)?.classList.toggle('hidden', !show);
  inp.focus();
});

$('#btnShowReset')?.addEventListener('click', () => {
  $('#authForm')?.classList.add('hidden');
  $('#resetForm')?.classList.remove('hidden');
  const u = ($('#authUser')?.value || '').trim();
  if (u.includes('@') && $('#resetEmail')) $('#resetEmail').value = u;
  const msg = $('#resetMsg');
  if (msg) { msg.textContent = ''; msg.className = 'auth-err'; }
  setTimeout(() => $('#resetEmail')?.focus(), 40);
});

$('#btnBackLogin')?.addEventListener('click', () => {
  $('#resetForm')?.classList.add('hidden');
  $('#authForm')?.classList.remove('hidden');
  setTimeout(() => $('#authUser')?.focus(), 40);
});

$('#resetForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const raw = ($('#resetEmail')?.value || '').trim();
  const email = resolveLoginEmail(raw);
  const msg = $('#resetMsg');
  const btn = $('.auth-submit', $('#resetForm'));
  if (!email || !email.includes('@') || email.endsWith('.local')) {
    msg.className = 'auth-err';
    msg.textContent = '請輸入有效的真實 Email 地址（例如 ryanplay88@gmail.com）';
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = '寄送中…'; }
  try {
    if (!fbAuth) throw new Error('no-auth');
    await fbAuth.sendPasswordResetEmail(email);
    msg.className = 'auth-err ok';
    msg.textContent = '✓ 已寄出重設密碼信！請至信箱點擊連結更改密碼（若沒看到請檢查垃圾郵件）。';
  } catch (err) {
    msg.className = 'auth-err';
    const code = err?.code || '';
    if (code === 'auth/user-not-found') msg.textContent = '此 Email 尚未註冊於系統中';
    else if (code === 'auth/invalid-email') msg.textContent = 'Email 格式不正確';
    else if (code === 'auth/too-many-requests') msg.textContent = '操作過於頻繁，請稍後再試';
    else msg.textContent = '寄送失敗，請確認 Email 已於 Firebase 帳號中註冊';
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '寄送重設密碼信'; }
  }
});

$('#btnLogout')?.addEventListener('click', async () => {
  if (fbAuth) await fbAuth.signOut();
  else setAuthed(false);
});

window.addEventListener('resize', applyDiagramZoom);
initFirebase();
if (fbAuth) {
  fbAuth.onAuthStateChanged(user => setAuthed(!!user));
} else {
  setAuthed(false);
}
