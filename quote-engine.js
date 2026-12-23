// 공개 견적서(서버 없음)용 계산·견적서 그리기.
// 견적서v2/quote_app 의 engine.py · render.py · designs.py 를 그대로 옮긴 것 — 저쪽을 고치면 여기도 같이 고친다.
// 같은지 확인: 견적서v2/tests/test_public_parity.py (파이썬 결과와 이 파일 결과를 비교)
"use strict";
(function (root) {

// ---------------------------------------------------------------- 표기
const group = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pyRound = n => {                       // 파이썬 round() (0.5 는 짝수 쪽)
  const f = Math.floor(n), d = n - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
};
const fmtInt = n => (n < 0 ? "-" : "") + group(Math.abs(n));
const won = n => `${fmtInt(pyRound(Number(n) || 0))}원`;
const manWon = n => `${fmtInt(Math.floor(Math.trunc(Number(n) || 0) / 10000))}만원`;

const DIGITS = "영일이삼사오육칠팔구", SMALL = ["", "십", "백", "천"], BIG = ["", "만", "억", "조"];
function koreanAmount(n) {
  n = pyRound(Number(n) || 0);
  if (n === 0) return "영";
  const neg = n < 0; n = Math.abs(n);
  const parts = []; let big = 0;
  while (n) {
    const chunk = n % 10000; n = Math.floor(n / 10000);
    if (chunk) {
      let s = "";
      for (let i = 3; i >= 0; i--) {
        const d = Math.floor(chunk / 10 ** i) % 10;
        if (d) s += (d === 1 && i > 0 ? "" : DIGITS[d]) + SMALL[i];
      }
      parts.push(s + BIG[big]);
    }
    big++;
  }
  return (neg ? "마이너스 " : "") + parts.reverse().join("");
}

// HTML 이스케이프 + 줄바꿈 → <br>  (파이썬 html.escape 와 같게 ' 도 바꿈)
const e = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;"}[c]))
  .replace(/\n/g, "<br>");

// ---------------------------------------------------------------- 견적 (engine.Quote 와 같은 계산)
const ITEM_DEFAULT = {subject_id: "", name: "", day_type: "", class_name: "", schedule: "", start: "", unit_price: 0,
  paid: 0, free: 0, extra: 0, base_paid: null, base_free: null, days_per_month: "", hours_per_month: "", free_time: "", orig_price: null};

const item = {
  months: i => i.paid + i.free + i.extra,
  gross: i => i.unit_price * item.months(i),
  free_amount: i => i.unit_price * i.free,
  extra_amount: i => i.unit_price * i.extra,
  net: i => i.unit_price * i.paid,
  package_label: i => (!i.free && !i.extra) ? "" : `${i.paid}+${i.free}` + (i.extra ? `+${i.extra}` : ""),
  discretion_note(i) {
    const changed = i.base_paid != null && (i.base_paid !== i.paid || i.base_free !== i.free);
    if (!i.extra && !changed) return "";
    const before = i.base_paid != null ? `${i.base_paid}+${i.base_free}` : "직접입력";
    const after = `${i.paid}+${i.free + i.extra}`;
    const tail = i.extra ? ` (장학지원혜택 ${i.extra}개월)` : "";
    return `기본 ${before} → ${after}${tail}`;
  },
};

function normalize(q) {                      // Quote.from_dict 처럼 빠진 칸은 기본값
  q = {customer: {}, items: [], support_items: [], voucher: 0, pre_paid: 0, online_option: "", online_price: null,
       online_display: "", memo: "", show_validity_notice: true, monthly_months: null, layout: "summary", number: "",
       course_title: "", support_package: "", quote_date: "", due_date: "", mentor_id: "", catalog_version: 0, ...q};
  q.customer = {name: "", phone: "", ref_id: "", ref_kind: "", ...q.customer};
  q.items = q.items.map(i => ({...ITEM_DEFAULT, ...i}));
  return q;
}

function calc(q) {
  const sum = f => q.items.reduce((a, i) => a + f(i), 0);
  const gross = sum(item.gross), free_total = sum(item.free_amount), extra_total = sum(item.extra_amount);
  const support_total = free_total + extra_total, after_support = gross - support_total;
  const applied = after_support - q.voucher, final = applied - q.pre_paid;
  const total_months = sum(item.months);
  const auto_monthly_months = Math.max(0, ...q.items.filter(i => i.name).map(item.months));
  const monthly_basis = (parseInt(q.monthly_months, 10) || 0) || auto_monthly_months;
  const monthly_amount = monthly_basis <= 0 || final <= 0 ? 0 : Math.floor(Math.floor(final / monthly_basis) / 10000) * 10000;
  return {gross, free_total, extra_total, support_total, after_support, applied, final, total_months,
          auto_monthly_months, monthly_basis, monthly_amount};
}

function summary(q) {
  const c = calc(q);
  return {
    gross: c.gross, free_total: c.free_total, extra_total: c.extra_total,
    after_support: c.after_support, voucher: q.voucher, applied: c.applied,
    applied_korean: `일금 ${koreanAmount(c.applied)}원정`, pre_paid: q.pre_paid,
    final: c.final, total_months: c.total_months,
    monthly_basis: c.monthly_basis, auto_monthly_months: c.auto_monthly_months, monthly_amount: c.monthly_amount,
    items: q.items.map(i => ({name: i.name, months: item.months(i), package: item.package_label(i),
      gross: item.gross(i), free_amount: item.free_amount(i), extra_amount: item.extra_amount(i)})),
  };
}

const findSubject = (cat, sid) => cat.subjects.find(s => s.id === sid) || null;
const findMentor = (cat, mid) => cat.mentors.find(m => m.id === mid) || null;

function itemFromSubject(subject, paid = 1, free = 0, class_name = "") {
  let schedule = subject.schedule ?? "", price = subject.price;
  const classes = subject.classes || [];
  if (classes.length) {
    const cls = classes.find(c => c.name === class_name) || classes[0];
    class_name = cls.name; schedule = cls.schedule; price = cls.price ?? price;
  }
  return {...ITEM_DEFAULT, subject_id: subject.id, name: subject.name, day_type: subject.day_type ?? "",
          class_name, schedule, unit_price: price, paid, free};
}

function validate(q, cat) {
  const w = [], c = calc(q);
  if (!q.items.some(i => i.name)) w.push("수강 과목을 선택해 주세요.");
  for (const i of q.items) {
    if (!i.name) continue;
    if (item.months(i) <= 0) w.push(`'${i.name}' 개월수가 0입니다.`);
    if (i.unit_price <= 0) w.push(`'${i.name}' 수강료가 0원입니다.`);
  }
  if (c.final < 0) w.push("최종 수강료가 0원보다 작습니다.");
  if (cat) {
    const ver = parseInt(cat.meta.version, 10);
    if (q.catalog_version && q.catalog_version < ver)
      w.push(`예전 가격표(v${q.catalog_version})로 작성한 견적입니다. 현재 v${ver}.`);
    for (const i of q.items) {
      const s = findSubject(cat, i.subject_id);
      if (!s) continue;
      const ref = itemFromSubject(s, 1, 0, i.class_name).unit_price;
      if (ref !== i.unit_price && i.unit_price !== i.orig_price)
        w.push(`'${i.name}' 수강료가 가격표(${won(ref)})와 다릅니다: ${won(i.unit_price)}`);
    }
  }
  return w;
}

const discretionNotes = q => q.items.filter(i => item.discretion_note(i)).map(i => `${i.name}: ${item.discretion_note(i)}`);

function monthlyRows(q) {
  const rows = [];
  for (const it of q.items) {
    const m = /^\s*(\d{1,2})\s*월/.exec(it.start || "");
    const kinds = [...Array(it.paid).fill("paid"), ...Array(it.free).fill("free"), ...Array(it.extra).fill("extra")];
    kinds.forEach((kind, k) => {
      const month = m ? `${((parseInt(m[1], 10) - 1 + k) % 12 + 12) % 12 + 1}월` : `${k + 1}개월차`;
      rows.push({name: it.name, day_type: it.day_type, month, days: it.days_per_month, hours: it.hours_per_month,
                 price: it.unit_price, kind, support: kind !== "paid" ? it.unit_price : 0});
    });
  }
  return rows;
}

// ---------------------------------------------------------------- 견적서 (render.py)
function fmtDate(iso) {
  const p = String(iso || "").split("-");
  if (p.length === 3 && p.every(x => /^\s*[+-]?\d+\s*$/.test(x))) return `${+p[0]}. ${+p[1]}. ${+p[2]}.`;
  return iso || "";
}

function buildContext(q, cat) {
  const labels = cat.labels, mentor = findMentor(cat, q.mentor_id) || {};
  for (const i of q.items) i.day_type = i.day_type || (findSubject(cat, i.subject_id) || {}).day_type || "";
  const c = calc(q);
  const items = q.items.filter(i => i.name).map(i => ({
    name: i.name, day_type: i.day_type, class_name: i.class_name, schedule: i.schedule, start: i.start,
    unit_price: i.unit_price, paid: i.paid, free: i.free, extra: i.extra, months: item.months(i),
    net: item.net(i), free_amount: item.free_amount(i), extra_amount: item.extra_amount(i), gross: item.gross(i),
    package: item.package_label(i), free_time: i.free_time,
  }));
  const rows = [["전체 수강료", won(c.gross), ""]];
  if (c.free_total) rows.push([q.support_package || labels.free, `- ${won(c.free_total)}`, "minus"]);
  if (c.extra_total) rows.push([labels.extra_free, `- ${won(c.extra_total)}`, "extra"]);
  if (q.voucher) rows.push([labels.voucher, `- ${won(q.voucher)}`, "minus"]);
  rows.push(["적용 수강료", won(c.applied), "sub"]);
  if (q.pre_paid) rows.push(["가등록 금액", `- ${won(q.pre_paid)}`, "minus"]);

  let online = null;
  if (q.online_option) {
    const price = q.online_display || (q.online_price != null ? won(q.online_price) : "");
    online = {label: cat.online.label, option: q.online_option, price};
  }
  return {
    title: q.course_title ? `${q.course_title} 과정` : "수강 견적서",
    course: q.course_title, customer: q.customer.name, mentor,
    quote_date: fmtDate(q.quote_date), due_date: fmtDate(q.due_date), number: q.number,
    items, layout: q.layout, monthly: q.layout === "monthly" ? monthlyRows(q) : [],
    labels, support_package: q.support_package, support_items: q.support_items,
    calc: rows, gross: c.gross, support_total: c.support_total + q.voucher,
    applied: c.applied, applied_korean: `일금 ${koreanAmount(c.applied)}원정`,
    pre_paid: q.pre_paid, final: c.final, total_months: c.total_months,
    monthly_text: c.monthly_amount ? `월 ${manWon(c.monthly_amount)} (${c.monthly_basis}개월 기준)` : "",
    online, memo: q.memo, card_info: cat.card_info, partial_interest: cat.partial_interest,
    notice: q.show_validity_notice && q.due_date ? cat.notices.validity : "", academy: cat.academy,
  };
}

// ---------------------------------------------------------------- 디자인 (designs.py)
const FONT = "'Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', sans-serif";
const BASE_CSS = `
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; background: #fff; color: #1f2328; font-family: ${FONT}; }
table { border-collapse: collapse; width: 100%; }
.r { text-align: right; } .c { text-align: center; } .l { text-align: left; }
.num { font-variant-numeric: tabular-nums; }
.day { display: inline-block; font-size: 10.5px; font-weight: bold; border-radius: 4px; padding: 0 5px; line-height: 1.6;
       vertical-align: 1px; }
.day.wd { background: #e3edf9; color: #1e4f8f; } .day.we { background: #e6f4ea; color: #1e6b34; }
`;
const A4 = "@page { size: A4; margin: 10mm; } @media print { .doc { width: auto !important; padding: 0 !important; } }";

const page = (title, css, body) =>
  `<!doctype html><html lang='ko'><head><meta charset='utf-8'><title>${e(title)}</title>` +
  `<style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;

const hasMentor = m => m && Object.keys(m).length > 0;
function contact(m) {
  if (!hasMentor(m)) return "";
  const parts = [`${m.name} 멘토`, ...[["T", "phone"], ["H", "mobile"], ["E", "email"]].filter(([, f]) => m[f]).map(([k, f]) => `${k} ${m[f]}`)];
  return parts.join(" · ");
}
function info(it, price = false) {
  const parts = [e(it.schedule).replaceAll("<br>", " ")];
  if (price) parts.push(`월 ${won(it.unit_price)}`);
  if (it.start) parts.push(`개강 ${e(it.start)}`);
  if (it.free_time) parts.push(`무료수강 ${e(it.free_time)}`);
  return parts.filter(Boolean).join(" · ");
}
const day = d => d ? `<span class='day ${d === "주말" ? "we" : "wd"}'>${e(d)}</span> ` : "";
const notice = ctx => ctx.notice ? `<p class='notice'>※ ${e(ctx.notice)}</p>` : "";
const itemTitle = it => day(it.day_type) + e(it.name) + (it.class_name ? ` <span class='cls'>${e(it.class_name)}</span>` : "");

function monthlyTable(ctx, headCls = "") {
  const tag = {paid: "", free: ctx.labels.free, extra: ctx.labels.extra_free};
  const rows = ctx.monthly.map((r, idx) =>
    `<tr class='${r.kind}'><td class='c'>${idx + 1}</td><td>${day(r.day_type)}${e(r.name)}</td><td class='c'>${e(r.month)}</td>` +
    `<td class='c'>${e(r.days)}</td><td class='c'>${e(r.hours)}</td>` +
    `<td class='r num'>${won(r.price)}</td><td class='c tag'>${e(tag[r.kind])}</td></tr>`).join("");
  return `<table class='grid monthly'><thead class='${headCls}'><tr><th>No</th><th>과목명</th><th>개강월</th>` +
    `<th>일수</th><th>시간</th><th>수강료</th><th>지원</th></tr></thead><tbody>${rows}</tbody></table>`;
}
const cardsList = ctx => [ctx.card_info.map(c => `<li>${e(c)}</li>`).join(""), ctx.partial_interest.map(c => `<li>${e(c)}</li>`).join("")];
const footer = ctx => e(ctx.academy.footer ?? "");

// ================================================================ A. 클래식
function classic(ctx) {
  const L = ctx.labels;
  let schedule;
  if (ctx.layout === "monthly") schedule = monthlyTable(ctx);
  else {
    let rows = "";
    for (const it of ctx.items) {
      rows += `<tr><td>${itemTitle(it)}</td><td class='c small'>${e(it.schedule)}</td>` +
              `<td class='c small'>${e(it.start)}</td><td class='r num'>${won(it.unit_price)}</td>` +
              `<td class='c'>${it.paid}</td><td class='r num'>${won(it.net)}</td></tr>`;
      if (it.free) rows += `<tr class='free'><td>└ ${e(L.free)}</td><td class='c small'>${e(it.free_time)}</td><td></td>` +
              `<td class='r num'>${won(it.unit_price)}</td><td class='c'>${it.free}</td>` +
              `<td class='r num'>${won(it.free_amount)}</td></tr>`;
      if (it.extra) rows += `<tr class='extra'><td>└ ${e(L.extra_free)}</td><td></td><td></td>` +
              `<td class='r num'>${won(it.unit_price)}</td><td class='c'>${it.extra}</td>` +
              `<td class='r num'>${won(it.extra_amount)}</td></tr>`;
    }
    rows += `<tr class='total'><td colspan='4'>수강 개월 합계 ${ctx.total_months}개월</td><td></td>` +
            `<td class='r num'>${won(ctx.gross)}</td></tr>`;
    schedule = `<table class='grid'><thead><tr><th>과 목 명</th><th>시 간</th><th>개강</th><th>원 수강료</th>` +
               `<th>개월</th><th>과목 수강료</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  const support = ctx.support_items.map(s => `<span>${e(s)}</span>`).join("");
  const calcRows = ctx.calc.map(([a, b, k]) => `<tr class='${k}'><th>${e(a)}</th><td class='r num'>${b}</td></tr>`).join("");
  let online = "";
  if (ctx.online) {
    const o = ctx.online;
    online = `<h2>● 온라인 강좌</h2><table class='grid'><thead><tr><th>내용</th><th>사용기간</th><th>수강료</th></tr></thead>` +
             `<tbody><tr><td class='c'>${e(o.label)}</td><td class='c'>${e(o.option)}</td><td class='c'>${e(o.price)}</td></tr></tbody></table>`;
  }
  const [cards, partial] = cardsList(ctx);
  const m = ctx.mentor;
  const css = A4 + `
    .doc { width: 794px; padding: 34px 40px; font-size: 12.5px; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #333; padding-bottom: 12px; }
    h1 { margin: 0; font-size: 26px; letter-spacing: -0.5px; }
    .meta { font-size: 12px; line-height: 1.8; } .meta b { display: inline-block; width: 52px; color: #555; font-weight: normal; }
    h2 { font-size: 13px; margin: 18px 0 6px; color: #333; }
    .grid th, .grid td { border: 1px solid #b9bec5; padding: 6px 7px; vertical-align: middle; }
    .grid thead th { background: #d9dce1; font-weight: normal; }
    .small { font-size: 11px; line-height: 1.35; }
    .cls { font-size: 11px; color: #555; border: 1px solid #bbb; border-radius: 3px; padding: 0 4px; }
    tr.free td { color: #c00; } tr.extra td { color: #c2410c; } tr.extra td:first-child { font-weight: bold; }
    tr.total td { background: #f3f4f6; font-weight: bold; }
    .monthly tr.free td.tag { color: #c00; } .monthly tr.extra td.tag { color: #c2410c; font-weight: bold; }
    .support { display: flex; flex-wrap: wrap; gap: 6px 14px; color: #c00; }
    .sum { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 18px; }
    .calc th, .calc td { border: 1px solid #b9bec5; padding: 6px 8px; } .calc th { background: #f3f4f6; text-align: left; font-weight: normal; }
    .calc tr.minus td { color: #c00; } .calc tr.extra td, .calc tr.extra th { color: #c2410c; } .calc tr.sub th, .calc tr.sub td { font-weight: bold; }
    .final { border: 1px solid #b9bec5; display: flex; flex-direction: column; }
    .final .t { padding: 10px; text-align: center; font-weight: bold; border-bottom: 1px solid #b9bec5; }
    .final .k { padding: 8px; text-align: center; font-size: 12px; }
    .final .v { background: #bdd6ee; padding: 14px; text-align: center; font-size: 22px; font-weight: bold; flex: 1; display: flex; align-items: center; justify-content: center; }
    .final .d { padding: 7px; text-align: center; font-size: 12px; border-top: 1px solid #b9bec5; }
    .final .per-month { font-size: 14px; font-weight: bold; color: #1e3a5f; }
    .cards { margin-top: 18px; border: 1px solid #b9bec5; }
    .cards h3 { margin: 0; background: #ffff00; text-align: center; font-size: 12px; padding: 5px; }
    .cards ul { columns: 2; margin: 0; padding: 6px 10px 6px 24px; font-size: 11px; line-height: 1.7; }
    .notice { color: #b91c1c; font-size: 11.5px; margin: 12px 0 0; }
    .contact { margin-top: 12px; border: 1px solid #b9bec5; padding: 7px; text-align: center; font-size: 12px; }
    footer { margin-top: 8px; text-align: center; font-size: 10.5px; color: #555; }
    `;
  const body = `<div class="doc">
<header><h1>${e(ctx.title)}</h1><div class="meta">
  <div><b>상담자</b>${e(ctx.customer)} 님</div><div><b>담당자</b>${e(m.name ?? "")} 멘토</div>
  <div><b>견적일</b>${e(ctx.quote_date)}</div>${ctx.number ? `<div><b>견적번호</b>${e(ctx.number)}</div>` : ""}</div></header>
<h2>● 일정 및 수강료 안내</h2>${schedule}
${support ? `<h2>● 지원 내용</h2><div class="support">${support}</div>` : ""}
<div class="sum">
  <div><h2 style="margin-top:0">● 장학지원</h2><table class="calc">${calcRows}</table></div>
  <div class="final"><div class="t">${e(ctx.course ? ctx.course + " 과정 " : "")}최종 납부 수강료</div>
    <div class="k">적용 수강료 : ${e(ctx.applied_korean)}</div><div class="v">₩ ${fmtInt(ctx.final)}</div>
    ${ctx.monthly_text ? `<div class="d per-month">${e(ctx.monthly_text)}</div>` : ""}
    ${ctx.due_date ? `<div class="d">완납일자 : ${e(ctx.due_date)}</div>` : ""}</div>
</div>
${online}
${ctx.memo ? `<h2>● 비고</h2><div>${e(ctx.memo)}</div>` : ""}
<div class="cards"><h3>신용카드 할부 사항</h3><ul>${cards}</ul>${partial ? `<h3>부분 무이자 (이자 부담)</h3><ul>${partial}</ul>` : ""}</div>
${notice(ctx)}
<div class="contact">${e(contact(m))}</div>
<footer>${footer(ctx)}</footer>
</div>`;
  return page(ctx.title, css, body);
}

// ================================================================ B. 모던
function modern(ctx) {
  const L = ctx.labels;
  let schedule;
  if (ctx.layout === "monthly") schedule = monthlyTable(ctx);
  else {
    schedule = "";
    for (const it of ctx.items) {
      let chips = `<span class='chip'>유료 ${it.paid}</span>`;
      if (it.free) chips += `<span class='chip free'>무료 ${it.free}</span>`;
      if (it.extra) chips += `<span class='chip extra'>${e(L.extra_free)} ${it.extra}</span>`;
      let sub = "";
      if (it.free) sub += `<div class='sub free'><span>${e(L.free)} ${it.free}개월</span><span class='num'>- ${won(it.free_amount)}</span></div>`;
      if (it.extra) sub += `<div class='sub extra'><span>${e(L.extra_free)} ${it.extra}개월</span><span class='num'>- ${won(it.extra_amount)}</span></div>`;
      schedule += `<div class="item">
  <div class="item-main"><div class="name">${itemTitle(it)}</div>
    <div class="info">${info(it, false)}</div>
    <div class="chips">${chips}<span class="months">총 ${it.months}개월</span></div></div>
  <div class="item-price"><div class="unit">월 ${won(it.unit_price)}</div><div class="gross num">${won(it.gross)}</div>${sub}</div>
</div>`;
    }
  }
  const support = ctx.support_items.map(s => `<span>✓ ${e(s)}</span>`).join("");
  const calcRows = ctx.calc.map(([a, b, k]) => `<div class='row ${k}'><span>${e(a)}</span><span class='num'>${b}</span></div>`).join("");
  let online = "";
  if (ctx.online) {
    const o = ctx.online;
    online = `<div class='box' style='margin-top:12px'><h2>온라인 강좌</h2><div class='row'><span>${e(o.label)} · ${e(o.option)}</span><span>${e(o.price)}</span></div></div>`;
  }
  const [cards, partial] = cardsList(ctx);
  const m = ctx.mentor;
  const css = A4 + `
    .doc { width: 794px; padding: 0 0 28px; font-size: 12.5px; }
    .band { background: #1e3a5f; color: #fff; padding: 22px 40px 20px; display: flex; justify-content: space-between; align-items: flex-end; }
    .band .academy { font-size: 12px; opacity: .8; margin-bottom: 4px; }
    .band h1 { margin: 0; font-size: 28px; letter-spacing: -0.5px; }
    .band .meta { text-align: right; font-size: 12px; line-height: 1.7; opacity: .95; }
    .wrap { padding: 0 40px; }
    h2 { font-size: 13px; color: #1e3a5f; margin: 20px 0 8px; letter-spacing: .2px; }
    .item { display: flex; justify-content: space-between; gap: 16px; border: 1px solid #e3e7ec; border-radius: 10px; padding: 12px 14px; margin-bottom: 8px; }
    .name { font-size: 15px; font-weight: bold; } .cls { font-size: 11px; color: #1e3a5f; background: #e8eef6; border-radius: 4px; padding: 1px 6px; margin-left: 4px; }
    .info { color: #59636e; font-size: 11.5px; margin: 3px 0 7px; }
    .chips { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
    .chip { font-size: 11px; border-radius: 999px; padding: 2px 9px; background: #eef1f4; color: #333; }
    .chip.free { background: #fde8e8; color: #b91c1c; } .chip.extra { background: #ffedd5; color: #c2410c; font-weight: bold; }
    .months { font-size: 11px; color: #59636e; margin-left: 4px; }
    .item-price { text-align: right; min-width: 210px; } .unit { font-size: 11px; color: #59636e; } .gross { font-size: 15px; font-weight: bold; }
    .sub { display: flex; justify-content: space-between; gap: 10px; font-size: 11.5px; margin-top: 2px; }
    .sub.free { color: #b91c1c; } .sub.extra { color: #c2410c; }
    .grid th, .grid td { border-bottom: 1px solid #e3e7ec; padding: 6px 7px; } .grid thead th { background: #eef1f4; color: #1e3a5f; font-weight: bold; font-size: 11.5px; }
    .monthly tr.free td.tag { color: #b91c1c; } .monthly tr.extra td.tag { color: #c2410c; font-weight: bold; }
    .support { display: flex; flex-wrap: wrap; gap: 6px 16px; color: #1e3a5f; }
    .total { display: grid; grid-template-columns: 1.1fr 1fr; gap: 14px; margin-top: 20px; }
    .box { border: 1px solid #e3e7ec; border-radius: 10px; padding: 12px 14px; }
    .box h2 { margin: 0 0 8px; }
    .row { display: flex; justify-content: space-between; padding: 4px 0; }
    .row.minus .num { color: #b91c1c; } .row.extra, .row.extra .num { color: #c2410c; font-weight: bold; }
    .row.sub { border-top: 1px solid #e3e7ec; margin-top: 4px; padding-top: 7px; font-weight: bold; }
    .final { background: #1e3a5f; color: #fff; border-radius: 10px; padding: 16px 18px; display: flex; flex-direction: column; justify-content: center; }
    .final .lbl { font-size: 12px; opacity: .85; } .final .v { font-size: 30px; font-weight: bold; margin: 4px 0; }
    .final .k { font-size: 11.5px; opacity: .85; } .final .d { margin-top: 8px; font-size: 12px; background: rgba(255,255,255,.12); border-radius: 6px; padding: 5px 8px; }
    .save { margin-top: 8px; font-size: 12px; color: #ffd8b5; }
    .final .pm { font-size: 15px; font-weight: bold; margin-bottom: 4px; }
    .cards { margin-top: 16px; background: #f6f7f9; border-radius: 10px; padding: 10px 14px; font-size: 10.5px; color: #444; }
    .cards b { color: #1e3a5f; } .cards ul { columns: 2; margin: 4px 0 0; padding-left: 16px; line-height: 1.65; }
    .notice { color: #b91c1c; font-size: 11.5px; margin: 12px 0 0; }
    footer { margin-top: 14px; border-top: 1px solid #e3e7ec; padding-top: 10px; display: flex; justify-content: space-between; font-size: 10.5px; color: #59636e; gap: 10px; }
    footer .who { color: #1e3a5f; font-weight: bold; font-size: 11.5px; }
    `;
  const ct = contact(m), rest = hasMentor(m) ? (ct.includes(" · ") ? ct.slice(ct.indexOf(" · ") + 3) : ct) : "";
  const body = `<div class="doc">
<div class="band"><div><div class="academy">${e(ctx.academy.name ?? "")}</div><h1>${e(ctx.title)}</h1></div>
  <div class="meta">상담자 <b>${e(ctx.customer)}</b> 님<br>견적일 ${e(ctx.quote_date)}${ctx.number ? `<br>No. ${e(ctx.number)}` : ""}</div></div>
<div class="wrap">
<h2>일정 및 수강료 안내</h2>${schedule}
${support ? `<h2>지원 내용</h2><div class="support">${support}</div>` : ""}
<div class="total">
  <div class="box"><h2>수강료 계산</h2>${calcRows}</div>
  <div class="final"><div class="lbl">최종 납부 수강료</div><div class="v num">${won(ctx.final)}</div>
    ${ctx.monthly_text ? `<div class="pm">${e(ctx.monthly_text)}</div>` : ""}
    <div class="k">적용 수강료 ${e(ctx.applied_korean)}</div>
    ${ctx.support_total ? `<div class="save">총 ${won(ctx.support_total)} 혜택 적용</div>` : ""}
    ${ctx.due_date ? `<div class="d">완납일자 ${e(ctx.due_date)}</div>` : ""}</div>
</div>
${online}
${ctx.memo ? `<div class='box' style='margin-top:12px'><h2>비고</h2>${e(ctx.memo)}</div>` : ""}
<div class="cards"><b>신용카드 할부 안내</b><ul>${cards}</ul>${partial ? `<b>부분 무이자 (이자 부담)</b><ul>${partial}</ul>` : ""}</div>
${notice(ctx)}
<footer><div><div class="who">담당 ${e(m.name ?? "")} 멘토</div>${e(rest)}</div>
  <div class="r">${footer(ctx)}</div></footer>
</div></div>`;
  return page(ctx.title, css, body);
}

// ================================================================ C. 모바일 (카톡 이미지)
function mobile(ctx) {
  const L = ctx.labels;
  let schedule;
  if (ctx.layout === "monthly") schedule = monthlyTable(ctx);
  else {
    schedule = "";
    for (const it of ctx.items) {
      let lines = `<div class='ln'><span>수강 ${it.paid}개월</span><span class='num'>${won(it.net)}</span></div>`;
      if (it.free) lines += `<div class='ln free'><span>${e(L.free)} ${it.free}개월</span><span class='num'>${won(it.free_amount)}</span></div>`;
      if (it.extra) lines += `<div class='ln extra'><span>${e(L.extra_free)} ${it.extra}개월</span><span class='num'>${won(it.extra_amount)}</span></div>`;
      schedule += `<div class="item"><div class="name">${itemTitle(it)}<span class="pk">${e(it.package)}</span></div>
<div class="info">${info(it, true)}</div>${lines}</div>`;
    }
  }
  const calcRows = ctx.calc.map(([a, b, k]) => `<div class='ln ${k}'><span>${e(a)}</span><span class='num'>${b}</span></div>`).join("");
  const support = ctx.support_items.map(s => e(s)).join(" · ");
  let online = "";
  if (ctx.online) {
    const o = ctx.online;
    online = `<div class='card'><div class='h'>온라인 강좌</div><div class='ln'><span>${e(o.label)} ${e(o.option)}</span><span>${e(o.price)}</span></div></div>`;
  }
  const m = ctx.mentor;
  const [cards, partial] = cardsList(ctx);
  const css = `
    @page { size: A4; margin: 10mm; }
    .cards ul { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.7; color: #444; }
    html, body { background: #eef1f5; }
    .doc { width: 480px; margin: 0 auto; padding: 18px 16px 22px; font-size: 15px; line-height: 1.5; }
    .hero { background: #1e3a5f; color: #fff; border-radius: 18px; padding: 20px 20px 18px; }
    .hero .a { font-size: 12px; opacity: .8; } .hero h1 { margin: 2px 0 12px; font-size: 24px; }
    .hero .who { font-size: 14px; opacity: .95; }
    .hero .final { margin-top: 14px; background: #fff; color: #1e3a5f; border-radius: 12px; padding: 12px 14px; }
    .hero .final .l { font-size: 12px; color: #59636e; } .hero .final .v { font-size: 30px; font-weight: bold; }
    .hero .final .save { font-size: 13px; color: #c2410c; font-weight: bold; }
    .hero .final .pm { font-size: 16px; font-weight: bold; color: #1e3a5f; margin-bottom: 2px; }
    .card { background: #fff; border-radius: 14px; padding: 14px 16px; margin-top: 12px; }
    .card .h { font-size: 13px; color: #1e3a5f; font-weight: bold; margin-bottom: 6px; }
    .item + .item { border-top: 1px solid #eef1f5; margin-top: 10px; padding-top: 10px; }
    .name { font-weight: bold; font-size: 17px; } .cls { font-size: 12px; color: #1e3a5f; background: #e8eef6; border-radius: 5px; padding: 1px 6px; }
    .pk { float: right; font-size: 13px; color: #c2410c; background: #ffedd5; border-radius: 999px; padding: 1px 9px; }
    .info { font-size: 12.5px; color: #59636e; margin: 2px 0 6px; }
    .ln { display: flex; justify-content: space-between; padding: 3px 0; font-size: 14px; }
    .ln.free { color: #b91c1c; } .ln.extra { color: #c2410c; font-weight: bold; } .ln.minus .num { color: #b91c1c; }
    .ln.sub { border-top: 1px solid #eef1f5; margin-top: 4px; padding-top: 7px; font-weight: bold; }
    .grid { font-size: 12px; } .grid th, .grid td { border-bottom: 1px solid #eef1f5; padding: 5px 3px; } .grid thead th { color: #1e3a5f; }
    .monthly tr.free td.tag { color: #b91c1c; } .monthly tr.extra td.tag { color: #c2410c; font-weight: bold; }
    .muted { font-size: 12.5px; color: #59636e; }
    .notice { font-size: 12px; color: #b91c1c; margin: 12px 4px 0; }
    .foot { font-size: 11px; color: #7a828c; text-align: center; margin-top: 10px; }
    `;
  const body = `<div class="doc">
<div class="hero"><div class="a">${e(ctx.academy.name ?? "")}</div><h1>${e(ctx.title)}</h1>
  <div class="who">${e(ctx.customer)} 님 · 담당 ${e(m.name ?? "")} 멘토 · ${e(ctx.quote_date)}</div>
  <div class="final"><div class="l">최종 납부 수강료</div><div class="v num">${won(ctx.final)}</div>
    ${ctx.monthly_text ? `<div class="pm">${e(ctx.monthly_text)}</div>` : ""}
    ${ctx.support_total ? `<div class="save">총 ${won(ctx.support_total)} 혜택 적용</div>` : ""}</div></div>
<div class="card"><div class="h">수강 과목</div>${schedule}</div>
<div class="card"><div class="h">수강료 계산</div>${calcRows}${ctx.due_date ? `<div class="muted" style="margin-top:6px">완납일자 ${e(ctx.due_date)}</div>` : ""}</div>
${support ? `<div class="card"><div class="h">지원 내용</div>${support}</div>` : ""}
${online}
${ctx.memo ? `<div class='card'><div class='h'>비고</div>${e(ctx.memo)}</div>` : ""}
<div class="card cards"><div class="h">신용카드 할부 안내</div><ul>${cards}</ul>
  ${partial ? `<div class="h" style="margin-top:8px">부분 무이자 (이자 부담)</div><ul>${partial}</ul>` : ""}</div>
<div class="card"><div class="h">문의</div><div class="muted">${e(contact(m))}</div></div>
${notice(ctx)}
<div class="foot">${footer(ctx)}</div>
</div>`;
  return page(ctx.title, css, body);
}

const DESIGNS = {classic, modern, mobile};
const DEFAULT_DESIGN = {print: "modern", image: "mobile"};
const designFor = (cat, purpose) => ({...DEFAULT_DESIGN, ...(cat.design || {})})[purpose];

function renderQuote(q, cat, design = "", purpose = "print") {
  const fn = DESIGNS[design || designFor(cat, purpose)] || DESIGNS.modern;
  return fn(buildContext(normalize(JSON.parse(JSON.stringify(q))), cat));
}

// 서버 API 와 같은 모양으로 돌려준다 (app.js 가 그대로 쓰게)
const QuoteEngine = {
  won, koreanAmount, normalize, summary, validate, discretionNotes, monthlyRows, itemFromSubject, renderQuote,
  calcApi: (q, cat) => { q = normalize(JSON.parse(JSON.stringify(q)));
    return {summary: summary(q), warnings: validate(q, cat), discretion: discretionNotes(q), monthly: monthlyRows(q)}; },
};
if (typeof module !== "undefined" && module.exports) module.exports = QuoteEngine;
else root.QuoteEngine = QuoteEngine;
})(typeof window !== "undefined" ? window : globalThis);
