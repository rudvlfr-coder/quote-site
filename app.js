// 견적 작성 화면. 계산은 모두 서버(/api/calc, engine.py)에서 하고, 여기서는 입력만 다룬다.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const won = n => `${Math.round(n || 0).toLocaleString("ko-KR")}원`;
const digits = s => { const n = parseInt(String(s || "").replace(/[^\d-]/g, ""), 10); return isNaN(n) ? 0 : n; };
const today = (offset = 0) => { const d = new Date(); d.setDate(d.getDate() + offset);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));

let CAT = null;     // 가격표
let Q = null;       // 작성 중인 견적 (engine.Quote 와 같은 모양)
// 공개 견적서(인터넷 사이트, 공개견적서\site): 서버 없이 브라우저에서 계산하고 아무것도 저장·전송하지 않는다 (결정 39)
const PUBLIC = !!window.PUBLIC_SITE;

async function api(path, body) {
  if (PUBLIC) return window.PUBLIC_SITE.api(path, body);
  let r;
  try {
    r = await fetch(path, body === undefined ? {} : {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
  } catch {
    throw new Error("프로그램이 종료되어 있습니다. 자동견적서를 다시 실행해 주세요.");
  }
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}

// 서버 모드에서 다른 PC 로 열었을 때 (대시보드 로그인) — 서버 PC 자신이면 local: true
let ME = {local: true};
function downloadFile(url) {
  const a = document.createElement("a");
  a.href = url; a.download = "";
  document.body.appendChild(a); a.click(); a.remove();
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ------------------------------------------------------------ 새 견적
// randomUUID 는 https·127.0.0.1 에서만 됨 → 사내 주소(http://192.168.0.236:8765)로 열어도 되게 getRandomValues 로 만든다
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");

function newQuote() {
  const me = CAT.mentors.find(m => ME.display_name && m.name === ME.display_name);   // 로그인한 멘토를 기본 담당으로
  return {
    id: newId(),          // 같은 견적은 같은 id 로 덮어써야 하므로 화면에서 정한다
    quote_date: today(), due_date: today(1),
    customer: {name: "", phone: "", ref_id: "", ref_kind: ""},
    renewal_info: {},
    mentor_id: me?.id || CAT.mentors[0]?.id || "", course_title: "", day_type: "평일",
    items: [emptyItem()],
    support_package: CAT.support_packages[0] || "", support_items: [...CAT.support_items],
    voucher: 0, pre_paid: 0, online_option: "", online_price: null, online_display: "",
    memo: "", show_validity_notice: true, monthly_months: null, layout: "summary", catalog_version: CAT.meta.version,
  };
}
function emptyItem() {
  return {subject_id: "", name: "", day_type: "", class_name: "", schedule: "", start: "안내예정", unit_price: 0,
          paid: 1, free: 0, extra: 0, base_paid: null, base_free: null,
          days_per_month: "", hours_per_month: "", free_time: "", orig_price: null};
}

// ------------------------------------------------------------ 가격표에서 오는 선택 목록 (가격표가 바뀌면 다시 호출)
function fillCatalogOptions() {
  $("#academyName").textContent = `${CAT.academy.name} 자동 견적서`;
  $("#catalogVer").textContent = `가격표 v${CAT.meta.version} · ${String(CAT.meta.updated_at).slice(0, 10)}`;
  $("#mentor").innerHTML = CAT.mentors.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
  $("#courseNames").innerHTML = CAT.course_names.map(c => `<option value="${esc(c)}">`).join("");
  $("#supportPackage").innerHTML = CAT.support_packages.map(p => `<option>${esc(p)}</option>`).join("");
  $("#onlineLabel").textContent = CAT.online.label;
  $("#noticeText").textContent = `※ ${CAT.notices.validity}`;
  $("#onlineOption").innerHTML = `<option value="">선택 안 함</option>` +
    CAT.online.options.map(o => `<option>${esc(o.name)}</option>`).join("");
}

// ------------------------------------------------------------ 탭
function showView(name) {
  document.querySelectorAll(".view").forEach(v => v.hidden = v.id !== `view-${name}`);
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.view === name));
  $("#editorActions").hidden = name !== "editor";
  if (name === "history") HistoryView.refresh();
  if (name === "catalog") CatalogView.open();
}

// ------------------------------------------------------------ 저장 상태
let dirty = false, savedStatus = "";
function setSaveState(text) { $("#saveState").textContent = text; }
function markDirty() { dirty = true; setSaveState(savedStatus ? `${savedStatus} · 수정됨` : "저장 안 됨"); }
function markSaved(r) {
  dirty = false;
  savedStatus = r.status === "issued" ? "발행됨" : "임시저장됨";
  setSaveState(`${savedStatus} ${String(r.updated_at).slice(11, 16)}`);
}
async function saveQuote(status = "draft", output = "") {
  if (PUBLIC) return null;                                         // 공개 견적서는 저장하지 않음
  const r = await api("/api/quotes/save", {quote: Q, status, output});
  markSaved(r);
  if (r.status === "issued") setTimeout(refreshDashState, 1500);   // 발행 → 대시보드 전송 결과 표시
  return r;
}

// ------------------------------------------------------------ 상담·매출 대시보드 연동
async function refreshDashState() {
  try {
    const s = await api("/api/dashboard/config", {});
    const el = $("#dashState");
    if (!s.url || !s.key_set) { el.textContent = "대시보드 미연결"; el.className = "muted"; return; }
    if (s.pending) {
      el.textContent = `대시보드 전송 대기 ${s.pending}건`;
      el.className = "warn-text";
      el.title = s.last_error || "서버에 연결되면 자동으로 보냅니다";
    } else {
      el.textContent = s.review ? `대시보드 연결됨 · 확인 필요 ${s.review}건` : "대시보드 연결됨";
      el.className = "muted";
      el.title = s.review ? "대시보드 「확인 필요」 탭에서 상담을 연결해 주세요" : `마지막 전송 ${s.last_sent_at || "-"}`;
    }
  } catch { /* 표시만 */ }
}

async function openDashboardSettings() {
  const cur = await api("/api/dashboard/config", {}).catch(() => ({url: "", key_set: false}));
  const url = prompt("대시보드 주소 (예: http://192.168.0.236:3000)", cur.url || "http://192.168.0.236:3000");
  if (url === null) return;
  const key = prompt(cur.key_set ? "연동 키 (바꾸지 않으려면 비워 두세요)" : "연동 키 (대시보드 관리자 → 견적 프로그램 연동에서 발급)", "");
  if (key === null) return;
  try {
    const r = await api("/api/dashboard/config/save", {url, key});
    alert(`연결되었습니다 (${r.key_name}).${r.pending ? `\n쌓여 있던 견적 ${r.pending}건을 보냅니다.` : ""}`);
  } catch (e) {
    alert(e.message);
  }
  refreshDashState();
}

/** 대시보드 「견적」 버튼으로 열렸으면 상담자(또는 추등 학생) 정보를 채운다
 *  상담: ?ref=상담ID&t=일회용코드 / 추가등록: ?ref=추등ID&kind=renewal&t=일회용코드 */
async function prefillFromDashboard() {
  const p = new URLSearchParams(location.search);
  const ref = p.get("ref"), t = p.get("t"), kind = p.get("kind") === "renewal" ? "renewal" : "";
  if (!ref || !t) return;
  history.replaceState(null, "", location.pathname);       // 주소창·기록에 코드가 남지 않게
  try {
    const d = await api("/api/dashboard/prefill", {ref, t, kind});
    Q.customer = {name: d.name, phone: d.phone, ref_id: d.ref, ref_kind: d.kind || ""};
    if (d.mentor_id) Q.mentor_id = d.mentor_id;
    if (d.kind === "renewal") {
      Q.renewal_info = d.renewal_info || {};
      if (d.item) { Q.items = [{...emptyItem(), ...d.item}]; Q.course_title = d.item.name; }
    }
    renderAll(); recalc();
    const from = d.kind === "renewal" ? "대시보드 추가등록에서 열림" : "대시보드 상담에서 열림";
    setSaveState(`${from}${d.mentor_id ? "" : ` (멘토 「${d.mentor_name}」를 가격표에서 찾지 못함)`}`);
    if (d.kind === "renewal" && !d.item) alert("추가등록 과목을 가격표에서 찾지 못했습니다. 과목을 직접 골라 주세요.");
  } catch (e) {
    alert(`대시보드에서 정보를 받아오지 못했습니다.\n${e.message}`);
  }
}

/** 추가등록 견적이면 작성 화면 위쪽에 참고 정보(과목·남은 수강권·원단가) 표시. 견적서에는 나오지 않는다 */
function renderRenewalBanner() {
  const box = $("#renewalBanner");
  const r = Q.renewal_info || {};
  box.hidden = Q.customer.ref_kind !== "renewal";
  if (box.hidden) return;
  const parts = [r.subject_name && `과목 ${esc(r.subject_name)}`,
                 r.remaining_tickets != null && `남은 수강권 <b>${esc(r.remaining_tickets)}</b>`,
                 r.orig_price && `원단가 ${won(r.orig_price)}`,
                 r.catalog_price && r.catalog_price !== r.orig_price && `현재 가격표 ${won(r.catalog_price)}`].filter(Boolean);
  box.innerHTML = `<b>추가등록 견적</b> · ${parts.join(" · ")} <span class="muted">(참고용 · 견적서에는 표시되지 않음)</span>`;
}

/** 이력에서 견적 불러오기 (history.js 에서 호출) */
function loadQuote(q, status) {
  Q = q;
  dirty = false;
  savedStatus = status === "issued" ? "발행됨" : "임시저장됨";
  setSaveState(`${savedStatus} · 불러옴`);
  renderAll(); recalc(); refreshPreview();
  showView("editor");
}
function confirmDiscard() {
  return !dirty || confirm("저장하지 않은 내용이 있습니다. 버리고 계속할까요?");
}

// ------------------------------------------------------------ 상단 고정 영역 (한 번만 연결)
function setupStatic() {
  fillCatalogOptions();
  $("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) showView(b.dataset.view); };
  $("#btnQuit").onclick = async () => {
    if (!confirmDiscard() || !confirm("자동견적서 프로그램을 종료할까요?")) return;
    dirty = false;
    await api("/api/shutdown", {}).catch(() => {});
    document.body.innerHTML = `<div class="empty" style="padding-top:120px">프로그램을 종료했습니다. 이 탭은 닫으셔도 됩니다.<br>
      다시 쓰려면 바탕화면의 '자동견적서'를 실행하세요.</div>`;
  };
  $("#btnSave").onclick = async () => {
    try { await saveQuote("draft"); } catch (e) { alert(`저장 실패: ${e.message}`); }
  };
  $("#btnDashboard").onclick = openDashboardSettings;

  const bind = (sel, set) => $(sel).addEventListener("input", e => { set(e.target.value); changed(); });
  bind("#customerName", v => Q.customer.name = v);
  bind("#customerPhone", v => Q.customer.phone = v);
  bind("#mentor", v => Q.mentor_id = v);
  bind("#quoteDate", v => Q.quote_date = v);
  bind("#courseTitle", v => Q.course_title = v);
  bind("#supportPackage", v => Q.support_package = v);
  bind("#prePaid", v => Q.pre_paid = digits(v));
  bind("#dueDate", v => Q.due_date = v);
  bind("#memo", v => Q.memo = v);
  $("#showNotice").addEventListener("change", e => { Q.show_validity_notice = e.target.checked; changed(); });
  bind("#monthlyMonths", v => { const n = parseInt(v, 10); Q.monthly_months = n > 0 ? n : null; });   // 비우면 자동
  bind("#onlinePrice", v => { Q.online_price = v.trim() === "" ? null : digits(v); Q.online_display = ""; });
  $("#onlineOption").addEventListener("change", e => {
    const o = CAT.online.options.find(o => o.name === e.target.value);
    Q.online_option = e.target.value;
    Q.online_price = o ? o.price : null;
    Q.online_display = o ? o.display : "";
    renderAll(); changed();
  });
  segment("#layout", () => Q.layout, v => { Q.layout = v; });
  document.querySelectorAll("input.money").forEach(el =>
    el.addEventListener("blur", () => { if (el.value.trim()) el.value = digits(el.value).toLocaleString("ko-KR"); }));

  $("#btnAddItem").onclick = () => { Q.items.push(emptyItem()); renderItems(); changed(); };
  $("#btnNew").onclick = () => {
    if (!confirmDiscard()) return;
    Q = newQuote(); renderAll(); changed();
    dirty = false; savedStatus = ""; setSaveState("새 견적");
  };
  $("#btnPreview").onclick = () => { $("#drawer").hidden = false; refreshPreview(); };
  $("#mbPreview").onclick = () => $("#btnPreview").click();
  $("#btnClosePreview").onclick = () => { $("#drawer").hidden = true; };

  // 출력
  $("#previewKind").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    previewPurpose = b.dataset.v; markSeg($("#previewKind"), previewPurpose); refreshPreview();
  };
  $("#btnPrint").onclick = async () => {
    if (previewPurpose !== "print") { previewPurpose = "print"; markSeg($("#previewKind"), "print"); }
    $("#previewFrame").srcdoc = (await api("/api/preview", {quote: Q, purpose: "print"})).html;
    $("#previewFrame").onload = () => { $("#previewFrame").onload = null; $("#previewFrame").contentWindow.print(); };
    try { await saveQuote("issued", "인쇄"); } catch (e) { /* 계산 경고는 미리보기에서 확인 */ }
  };
  $("#btnPdf").onclick = () => exportFile("pdf", "PDF를 만드는 중입니다… (10초 정도 걸립니다)");
  $("#btnPng").onclick = () => exportFile("png", "카톡 이미지를 만드는 중입니다…");
  $("#btnFolder").onclick = () => api("/api/open-folder", {});
}

let previewPurpose = "print";

async function exportFile(kind, msg) {
  const st = $("#exportStatus"), btns = ["#btnPdf", "#btnPng"].map(s => $(s));
  st.hidden = false; st.className = "status"; st.textContent = msg;
  btns.forEach(b => b.disabled = true);
  try {
    if (PUBLIC) { st.textContent = await window.PUBLIC_SITE.exportFile(kind, Q); return; }   // 내 기기에 저장

    const r = await api("/api/export", {quote: Q, kind});
    if (r.download) downloadFile(r.download);                          // 다른 PC: 이 PC 로 내려받기
    st.textContent = r.download ? `내려받았습니다: ${r.name} (이 PC 의 다운로드 폴더, 견적 이력에도 저장됨)`
                                : `저장했습니다: ${r.name} (견적 이력에도 저장됨)`;
    markSaved(r.saved);
  } catch (e) {
    st.className = "status err"; st.textContent = `저장 실패: ${e.message}`;
  } finally {
    btns.forEach(b => b.disabled = false);
  }
}

function segment(sel, get, set) {
  const el = $(sel);
  el.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    set(b.dataset.v); markSeg(el, b.dataset.v); changed();
  });
}
function markSeg(el, v) { el.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === v)); }

// ------------------------------------------------------------ 화면 채우기
function renderAll() {
  $("#customerName").value = Q.customer.name;
  $("#customerPhone").value = Q.customer.phone;
  $("#mentor").value = Q.mentor_id;
  $("#quoteDate").value = Q.quote_date;
  $("#courseTitle").value = Q.course_title;
  $("#supportPackage").value = Q.support_package;
  $("#prePaid").value = Q.pre_paid ? Q.pre_paid.toLocaleString("ko-KR") : "";
  $("#dueDate").value = Q.due_date;
  $("#memo").value = Q.memo;
  $("#showNotice").checked = Q.show_validity_notice !== false;     // 예전 저장본은 표시
  $("#monthlyMonths").value = Q.monthly_months || "";               // 예전 저장본은 자동
  $("#onlineOption").value = Q.online_option;
  $("#onlinePrice").value = Q.online_price == null ? "" : Q.online_price.toLocaleString("ko-KR");
  $("#onlinePrice").placeholder = Q.online_display || (Q.online_option ? "직접 입력" : "");
  markSeg($("#layout"), Q.layout);
  renderVouchers();
  renderSupportItems();
  renderRenewalBanner();
  renderItems();
}

function renderVouchers() {
  const box = $("#voucherChips");
  const preset = [0, ...CAT.vouchers];
  box.innerHTML = preset.map(v => `<button data-v="${v}" class="${Q.voucher === v ? "on" : ""}">${v ? won(v) : "없음"}</button>`).join("") +
    `<input class="money" inputmode="numeric" placeholder="직접 입력" value="${preset.includes(Q.voucher) ? "" : Q.voucher.toLocaleString("ko-KR")}">`;
  box.onclick = e => { const b = e.target.closest("button"); if (!b) return; Q.voucher = +b.dataset.v; renderVouchers(); changed(); };
  const inp = $("input", box);
  inp.oninput = () => { Q.voucher = digits(inp.value); box.querySelectorAll("button").forEach(b => b.classList.toggle("on", +b.dataset.v === Q.voucher && !inp.value)); changed(); };
}

function renderSupportItems() {
  $("#supportItems").innerHTML = CAT.support_items.map(s =>
    `<label><input type="checkbox" value="${esc(s)}" ${Q.support_items.includes(s) ? "checked" : ""}>${esc(s)}</label>`).join("");
  $("#supportItems").onchange = () => {
    Q.support_items = [...document.querySelectorAll("#supportItems input:checked")].map(i => i.value);
    changed();
  };
}

// ------------------------------------------------------------ 과목 선택 계단식 메뉴
// 버튼을 누르면 [평일|주말] + 분류 목록이 열리고, 분류에 마우스를 올리면 오른쪽에 과목이 펼쳐진다.
const dayBadge = d => d ? `<span class="day ${d === "주말" ? "we" : "wd"}">${esc(d)}</span>` : "";

const SubjectMenu = (() => {
  const menu = $("#subjectMenu"), cats = $("#cmCats"), subs = $("#cmSubs");
  let onPick = null, day = "평일", activeCat = "", selectedId = "", hoverTimer = null;

  function list() { return CAT.subjects.filter(s => s.active !== false && s.day_type === day); }

  function renderCats() {
    markSeg($("#cmDay"), day);
    const ss = list();
    cats.innerHTML = [...new Set(ss.map(s => s.category))].map(c => {   // 평일/주말 각자 원래 순서대로
      const mine = ss.some(s => s.category === c && s.id === selectedId);
      return `<li data-cat="${esc(c)}" class="${c === activeCat ? "on" : ""} ${mine ? "mine" : ""}">
        <span>${esc(c)}</span><span class="cnt">${ss.filter(s => s.category === c).length} ▸</span></li>`;
    }).join("");
    renderSubs();
  }

  function renderSubs() {
    const ss = list().filter(s => s.category === activeCat);
    subs.hidden = !ss.length;
    subs.innerHTML = ss.map(s => `<li data-id="${s.id}" class="${s.id === selectedId ? "on" : ""}">
      <span class="nm">${esc(s.name)}${(s.classes || []).length ? ` <small>${s.classes.map(c => esc(c.name)).join("/")}</small>` : ""}
        ${s.note ? `<small class="note">${esc(s.note)}</small>` : ""}</span>
      <span class="pr">${won(s.price)}</span></li>`).join("");
  }

  function setCat(c) { if (c !== activeCat) { activeCat = c; renderCats(); } }

  // ---- 검색: 평일·주말 전체에서 찾는다. 띄어쓰기·기호(/·()-) 무시, 여러 단어는 많이 맞는 순서
  const search = $("#cmSearch"), results = $("#cmResults");
  const body = menu.querySelector(".cm-body");
  let hits = [], hitIdx = 0;
  const norm = s => String(s || "").toLowerCase().replace(/[\s\/·・,.()\[\]\-_~]+/g, "");
  const tokens = q => String(q || "").toLowerCase().split(/[\s\/·・,.()\[\]\-_~]+/).map(norm).filter(Boolean);

  function runSearch() {
    const ts = tokens(search.value);
    body.hidden = !!ts.length;
    results.hidden = !ts.length;
    $("#cmDay").classList.toggle("dim", !!ts.length);
    if (!ts.length) return;
    // 반이 있는 과목은 반마다 한 줄 (「웹툰 토반」처럼 바로 고를 수 있게)
    const rows = [];
    CAT.subjects.filter(s => s.active !== false).forEach((s, order) => {
      const classes = (s.classes || []).length ? s.classes : [null];
      for (const c of classes) {
        const hay = norm([s.name, s.category, s.day_type, s.note, c?.name, c?.schedule ?? s.schedule].join(" "));
        let score = ts.filter(t => hay.includes(t)).length;
        if (!score) continue;
        // 과목 이름이 단어와 똑같거나, 반 이름이 단어로 시작하면 더 위로 (「웹툰 토」 → 웹툰 토반이 스토리보다 먼저)
        if (ts.includes(norm(s.name))) score += 0.5;
        if (c && ts.some(t => norm(c.name).startsWith(t))) score += 0.5;
        rows.push({s, c, score, order, starts: norm(s.name).startsWith(ts[0])});
      }
    });
    rows.sort((a, b) => b.score - a.score || b.starts - a.starts || a.order - b.order);
    hits = rows.slice(0, 40);
    hitIdx = 0;
    renderHits();
  }

  function renderHits() {
    results.innerHTML = hits.length ? hits.map(({s, c}, i) => `<li data-i="${i}" class="${i === hitIdx ? "on" : ""}">
        <span class="nm">${dayBadge(s.day_type)} ${esc(s.name)}${c ? ` <small>${esc(c.name)}</small>` : ""}
          <small class="note">${esc(s.category)}${s.note ? ` · ${esc(s.note)}` : ""}</small></span>
        <span class="pr">${won(c?.price ?? s.price)}</span></li>`).join("")
      : `<li class="none">「${esc(search.value)}」에 맞는 과목이 없습니다</li>`;
    results.querySelector("li.on")?.scrollIntoView({block: "nearest"});
  }

  function pickHit(i) {
    const h = hits[i]; if (!h || !onPick) return;
    const pick = onPick; close(); pick(h.s.id, h.c?.name || "");
  }

  search.addEventListener("input", runSearch);
  search.addEventListener("keydown", e => {
    if (results.hidden) return;
    if (e.key === "ArrowDown") { e.preventDefault(); hitIdx = Math.min(hitIdx + 1, hits.length - 1); renderHits(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); hitIdx = Math.max(hitIdx - 1, 0); renderHits(); }
    else if (e.key === "Enter") { e.preventDefault(); pickHit(hitIdx); }
  });
  results.addEventListener("mousemove", e => {
    const li = e.target.closest("li[data-i]"); if (li && +li.dataset.i !== hitIdx) { hitIdx = +li.dataset.i; renderHits(); }
  });
  results.addEventListener("click", e => { const li = e.target.closest("li[data-i]"); if (li) pickHit(+li.dataset.i); });

  function open(anchor, item, pick) {
    onPick = pick;
    selectedId = item.subject_id;
    const cur = CAT.subjects.find(s => s.id === selectedId);
    day = cur?.day_type || day;                 // 고른 과목이 있으면 그 요일, 없으면 마지막으로 본 요일
    activeCat = cur?.category || "";
    search.value = "";
    runSearch();
    renderCats();
    menu.hidden = false;
    search.focus();                             // 메뉴를 열면 바로 타자로 찾을 수 있게
    const r = anchor.getBoundingClientRect();
    const top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8);
    menu.style.top = `${Math.max(8, top)}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 640))}px`;   // 과목 목록이 펼쳐진 폭 기준 (휴대폰은 style.css 가 꽉 차게)
  }
  function close() { menu.hidden = true; onPick = null; }

  $("#cmDay").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    search.value = ""; runSearch();             // 평일/주말을 누르면 검색을 지우고 분류 목록으로
    day = b.dataset.v; activeCat = ""; renderCats();
  };
  // 분류: 마우스를 올리면 잠깐 뒤 펼침(대각선으로 과목 쪽으로 옮길 때 다른 분류로 바뀌지 않게), 클릭하면 바로 펼침
  cats.addEventListener("mouseover", e => {
    const li = e.target.closest("li[data-cat]"); if (!li) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => setCat(li.dataset.cat), activeCat ? 150 : 0);
  });
  cats.addEventListener("click", e => { const li = e.target.closest("li[data-cat]"); if (li) { clearTimeout(hoverTimer); setCat(li.dataset.cat); } });
  subs.addEventListener("mouseenter", () => clearTimeout(hoverTimer));
  subs.addEventListener("click", e => {
    const li = e.target.closest("li[data-id]"); if (!li || !onPick) return;
    const pick = onPick; close(); pick(li.dataset.id);
  });
  document.addEventListener("mousedown", e => {
    if (!menu.hidden && !menu.contains(e.target) && !e.target.closest(".picker-btn")) close();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  // 창 너비가 바뀔 때만 닫음 (휴대폰은 검색칸을 누르면 키보드가 올라오며 높이만 바뀜)
  let lastW = window.innerWidth;
  window.addEventListener("resize", () => { if (window.innerWidth !== lastW) { lastW = window.innerWidth; close(); } });

  return {open, close, isOpen: () => !menu.hidden};
})();

function renderItems() {
  const box = $("#items");
  box.innerHTML = "";
  Q.items.forEach((it, idx) => box.appendChild(itemCard(it, idx)));
}

function itemCard(it, idx) {
  const el = $("#itemTpl").content.firstElementChild.cloneNode(true);
  const subj = CAT.subjects.find(s => s.id === it.subject_id);

  const btn = $(".f-subject", el);
  btn.innerHTML = it.name
    ? `${dayBadge(it.day_type || subj?.day_type)} <b>${esc(it.name)}</b> <span class="muted">${won(it.unit_price)}</span> <span class="caret">▾</span>`
    : `<span class="muted">과목 선택…</span> <span class="caret">▾</span>`;
  btn.onclick = () => {
    if (SubjectMenu.isOpen()) return SubjectMenu.close();
    SubjectMenu.open(btn, it, async (id, className = "") => {
      const base = await api("/api/item", {subject_id: id, class_name: className});
      Object.assign(it, {subject_id: base.subject_id, name: base.name, day_type: base.day_type,
                         class_name: base.class_name, schedule: base.schedule, unit_price: base.unit_price});
      if (!Q.course_title) Q.course_title = base.name;
      renderAll(); changed();
    });
  };

  const classes = subj?.classes || [];
  $(".f-classes", el).innerHTML = classes.map(c => `<button data-v="${esc(c.name)}" class="${c.name === it.class_name ? "on" : ""}">${esc(c.name)}</button>`).join("");
  $(".f-classes", el).onclick = async e => {
    const b = e.target.closest("button"); if (!b) return;
    const base = await api("/api/item", {subject_id: it.subject_id, class_name: b.dataset.v});
    Object.assign(it, {class_name: base.class_name, schedule: base.schedule, unit_price: base.unit_price});
    renderItems(); changed();
  };

  $(".f-remove", el).onclick = () => {
    if (Q.items.length === 1) { Q.items[0] = emptyItem(); } else { Q.items.splice(idx, 1); }
    renderItems(); changed();
  };

  const field = (cls, key, money = false) => {
    const inp = $(cls, el);
    inp.value = money ? (it[key] ? it[key].toLocaleString("ko-KR") : "") : it[key];
    inp.oninput = () => { it[key] = money ? digits(inp.value) : inp.value; changed(); markPrice(); };
    if (money) inp.onblur = () => { inp.value = it[key] ? it[key].toLocaleString("ko-KR") : ""; };
  };
  // 시간표의 줄바꿈은 한 줄 입력칸에서 ' / ' 로 보여주고, 견적서에서는 다시 줄바꿈으로
  const sch = $(".f-schedule", el);
  sch.value = (it.schedule || "").replace(/\n/g, " / ");
  sch.title = "' / ' 는 견적서에서 줄바꿈으로 표시됩니다";
  sch.oninput = () => { it.schedule = sch.value.replace(/\s*\/\s*/g, "\n"); changed(); };
  field(".f-start", "start");
  field(".f-price", "unit_price", true);
  field(".f-days", "days_per_month");
  field(".f-hours", "hours_per_month");
  const ft = $(".f-freetime", el);
  ft.innerHTML = `<option value="">-</option>` + CAT.free_times.map(t => `<option>${esc(t)}</option>`).join("");
  ft.value = it.free_time;
  ft.onchange = () => { it.free_time = ft.value; changed(); };

  // 가격표와 다른 수강료는 노란색으로 표시 (추가등록 원단가를 고른 경우는 제외)
  const cls = subj && (subj.classes || []).find(c => c.name === it.class_name);
  const catalogPrice = subj ? (cls?.price ?? subj.price) : null;
  function markPrice() {
    if (catalogPrice == null) return;
    $(".f-price", el).classList.toggle("changed", it.unit_price !== catalogPrice && it.unit_price !== it.orig_price);
  }
  markPrice();

  // 추가등록: 원단가와 현재 가격표 가격이 다르면 멘토가 고른다
  if (it.orig_price && catalogPrice && it.orig_price !== catalogPrice) {
    const pick = document.createElement("div");
    pick.className = "chips price-choice";
    const opts = [["원단가", it.orig_price], ["현재 가격표", catalogPrice]];
    pick.innerHTML = opts.map(([label, v]) =>
      `<button data-v="${v}" class="${it.unit_price === v ? "on" : ""}">${label} ${won(v)}</button>`).join("");
    pick.onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      it.unit_price = +b.dataset.v; renderItems(); changed();
    };
    $(".f-price", el).closest("label").after(pick);
  }

  // 패키지 칩: 누르면 유료/무료 기본값 설정, 장학지원혜택 초기화 (engine.apply_package 와 동일)
  const pk = $(".f-packages", el);
  pk.innerHTML = CAT.packages.map((p, i) => {
    const on = it.base_paid === p.paid && it.base_free === p.free;
    const label = p.free ? `${p.paid}+${p.free}` : `${p.paid}개월`;
    return `<button data-i="${i}" class="${on ? "on" : ""}" title="총 ${p.paid + p.free}개월">${label}</button>`;
  }).join("");
  pk.onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    const p = CAT.packages[+b.dataset.i];
    Object.assign(it, {paid: p.paid, free: p.free, extra: 0, base_paid: p.paid, base_free: p.free});
    renderItems(); changed();
  };

  // 개월 스테퍼
  const steppers = $(".steppers", el);
  const showCounts = () => {
    for (const k of ["paid", "free", "extra"]) $(`.v-${k}`, el).textContent = it[k];
    const months = it.paid + it.free + it.extra;
    $(".item-total", el).innerHTML = `총 <b>${months}개월</b> · ${won(it.unit_price * months)}`;
  };
  steppers.onclick = e => {
    const b = e.target.closest("button[data-k]"); if (!b) return;
    const k = b.dataset.k, min = k === "paid" ? 1 : 0;
    it[k] = Math.max(min, it[k] + +b.dataset.d);
    showCounts(); changed();
  };
  showCounts();
  return el;
}

// ------------------------------------------------------------ 계산 결과
const recalc = debounce(async () => {
  try {
    const r = await api("/api/calc", {quote: Q});
    const s = r.summary;
    const rows = [["전체 수강료", won(s.gross), ""]];
    if (s.free_total) rows.push([CAT.labels.free, `- ${won(s.free_total)}`, "minus"]);
    if (s.extra_total) rows.push([CAT.labels.extra_free, `- ${won(s.extra_total)}`, "extra"]);
    if (s.voucher) rows.push([CAT.labels.voucher, `- ${won(s.voucher)}`, "minus"]);
    rows.push(["적용 수강료", won(s.applied), ""]);
    if (s.pre_paid) rows.push(["가등록 금액", `- ${won(s.pre_paid)}`, "minus"]);
    rows.push(["총 수강 개월", `${s.total_months}개월`, ""]);
    $("#summary").innerHTML = rows.map(([k, v, c]) => `<dt>${esc(k)}</dt><dd class="${c}">${v}</dd>`).join("");
    $("#final").textContent = won(s.final);
    $("#korean").textContent = `적용 수강료: ${s.applied_korean}`;
    $("#perMonth").textContent = s.monthly_amount
      ? `월 ${Math.floor(s.monthly_amount / 10000).toLocaleString("ko-KR")}만원 (${s.monthly_basis}개월 기준)` : "월 금액 -";
    $("#monthlyMonths").placeholder = s.auto_monthly_months ? `자동 ${s.auto_monthly_months}` : "";
    $("#mbFinal").textContent = won(s.final);                          // 휴대폰 아래 고정 막대
    $("#mbMonth").textContent = s.monthly_amount ? $("#perMonth").textContent : "";
    $("#discretion").innerHTML = r.discretion.length
      ? `<div class="note discretion"><b>재량 적용${PUBLIC ? "" : " (이력에 기록됨)"}</b><ul>${r.discretion.map(d => `<li>${esc(d)}</li>`).join("")}</ul></div>` : "";
    $("#warnings").innerHTML = r.warnings.length
      ? `<div class="note warn"><b>확인 필요</b><ul>${r.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul></div>` : "";
  } catch (e) {
    $("#warnings").innerHTML = `<div class="note warn">계산 오류: ${esc(e.message)}</div>`;
  }
}, 120);

const refreshPreview = debounce(async () => {
  if ($("#drawer").hidden) return;
  try {
    const frame = $("#previewFrame");
    frame.onload = fitPreview;
    frame.srcdoc = (await api("/api/preview", {quote: Q, purpose: previewPurpose})).html;
  } catch (e) {
    $("#previewFrame").srcdoc = `<p style="color:#c00">미리보기 오류: ${esc(e.message)}</p>`;
  }
}, 300);

/** 미리보기 견적서가 창보다 넓으면(휴대폰) 화면에서만 줄여 보여 줌 — 출력 파일에는 영향 없음 */
function fitPreview() {
  const frame = $("#previewFrame"), doc = frame.contentDocument, d = doc?.querySelector(".doc");
  if (!d) return;
  doc.documentElement.style.zoom = "";
  const w = d.offsetWidth + 16;
  if (w > frame.clientWidth) doc.documentElement.style.zoom = String(frame.clientWidth / w);
}

function changed() { markDirty(); recalc(); refreshPreview(); }

/** 가격표가 바뀐 뒤(catalog.js) 화면 목록 갱신 */
function onCatalogChanged(newCat) {
  CAT = newCat;
  fillCatalogOptions();
  renderAll(); recalc();
}

window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

// ------------------------------------------------------------ 시작
(async () => {
  CAT = await api("/api/catalog");
  if (!PUBLIC) {
    ME = await api("/api/me").catch(() => ({local: true}));
    if (!ME.local) {                     // 다른 PC (서버 모드): 서버 PC 의 프로그램·폴더·연동 설정은 못 건드림
      ["#btnQuit", "#btnFolder", "#btnDashboard"].forEach(s => { $(s).hidden = true; });
      $("#catalogVer").title = `${ME.display_name || ME.name} 로그인`;
    }
  }
  Q = newQuote();
  setupStatic();
  renderAll();
  recalc();
  setSaveState("새 견적");
  if (PUBLIC) { window.PUBLIC_SITE.started(); return; }
  await prefillFromDashboard();
  refreshDashState();
  setInterval(refreshDashState, 60_000);
})();
