// 공개 견적서 (인터넷 사이트) — 결정 39.
// 사내 자동견적서와 같은 화면(app.js)을 쓰되, 서버 대신 이 파일이 계산·미리보기를 브라우저 안에서 처리한다.
// 입력한 고객 정보는 이 브라우저 밖으로 보내지 않는다: 저장·이력·대시보드 전송 없음, 파일은 내 기기에만 저장.
"use strict";
(function () {
  let cat = null;
  const E = window.QuoteEngine;

  async function api(path, body) {
    switch (path) {
      case "/api/catalog": {
        const r = await fetch("catalog.json", {cache: "no-cache"});
        if (!r.ok) throw new Error("가격표를 불러오지 못했습니다. 새로고침해 주세요.");
        return (cat = await r.json());
      }
      case "/api/item": {
        const s = cat.subjects.find(x => x.id === body.subject_id);
        if (!s) throw new Error("가격표에 없는 과목입니다.");
        return E.itemFromSubject(s, 1, 0, body.class_name || "");
      }
      case "/api/calc": return E.calcApi(body.quote, cat);
      case "/api/preview": return {html: E.renderQuote(body.quote, cat, "", body.purpose === "image" ? "image" : "print")};
      default: throw new Error("공개 견적서에서는 쓸 수 없는 기능입니다.");
    }
  }

  // ---- 파일로 저장 (내 기기에만)
  const safeName = s => String(s || "").replace(/[\\/:*?"<>|\s]+/g, "_");
  const fileName = (q, ext) => `견적서_${safeName(q.customer.name || "상담자")}_${safeName(q.course_title || q.items[0]?.name || "견적")}.${ext}`;

  function loadFrame(html, width) {
    return new Promise(resolve => {
      const f = document.createElement("iframe");
      f.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:200px;border:0;`;
      f.srcdoc = html;                                   // 붙이기 전에 넣어야 빈 페이지 load 를 안 기다림
      f.onload = () => { if (f.contentDocument?.querySelector(".doc")) resolve(f); };
      document.body.appendChild(f);
    });
  }

  /** 견적서 HTML → PNG (외부 라이브러리 없이: SVG foreignObject 로 그려서 canvas 로) */
  async function htmlToPng(html, width) {
    const f = await loadFrame(html, width);
    try {
      const doc = f.contentDocument;
      await (doc.fonts?.ready ?? Promise.resolve());
      const height = Math.ceil(doc.documentElement.scrollHeight);
      const xhtml = new XMLSerializer().serializeToString(doc.documentElement);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
                  `<foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      await img.decode();
      const scale = 2;                                   // 카톡에서 글자가 또렷하게
      const canvas = document.createElement("canvas");
      canvas.width = width * scale; canvas.height = height * scale;
      const g = canvas.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
      g.scale(scale, scale);
      g.drawImage(img, 0, 0);
      return await new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error("이미지를 만들지 못했습니다.")), "image/png"));
    } finally {
      f.remove();
    }
  }

  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  async function exportFile(kind, q) {
    if (kind === "pdf") {
      const frame = document.querySelector("#previewFrame");
      frame.srcdoc = E.renderQuote(q, cat, "", "print");
      await new Promise(r => { frame.onload = () => { frame.onload = null; r(); }; });
      frame.contentWindow.print();
      return "인쇄 창에서 대상(프린터)을 「PDF로 저장」으로 고르면 PDF 파일로 저장됩니다.";
    }
    const blob = await htmlToPng(E.renderQuote(q, cat, "", "image"), 480);
    const file = new File([blob], fileName(q, "png"), {type: "image/png"});
    const touch = matchMedia("(pointer: coarse)").matches;
    if (touch && navigator.canShare?.({files: [file]})) {          // 휴대폰: 공유 창 → 카카오톡 바로 보내기
      try { await navigator.share({files: [file], title: file.name}); return "공유 창으로 보냈습니다."; }
      catch (err) { if (err.name === "AbortError") return "공유를 취소했습니다."; }
    }
    download(blob, file.name);
    return `이미지를 저장했습니다: ${file.name} (이 기기의 다운로드 폴더)`;
  }

  function started() {
    document.body.classList.add("public-site");
    const banner = document.createElement("div");
    banner.className = "public-banner";
    banner.textContent = "이 화면에서 만든 견적은 저장되지 않습니다 (입력한 내용은 이 기기 밖으로 보내지 않음). 「미리보기 · 출력」에서 이미지·PDF 로 저장해 보내세요.";
    document.querySelector("#view-editor .form").prepend(banner);
    document.querySelector("#customerPhone").closest("label").style.display = "none";   // 견적서에 안 나오는 칸 — 입력받지 않음
    document.querySelector("#btnPdf").textContent = "PDF (인쇄)";
    if (innerWidth < 700) { previewPurpose = "image"; markSeg(document.querySelector("#previewKind"), "image"); }
    setSaveState("");
  }

  window.PUBLIC_SITE = {api, exportFile, started};
})();
