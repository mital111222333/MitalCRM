// Contracts as a PDF (A4), without libraries: the very same document that is shown and printed, drawn by the browser and put on the sheet.
// Used by the CRM (invo.js / inst.js send it to the agent's Telegram) and by the agent's cabinet (me.js: «📄 PDF»).
//   CPDF.half(el, css) — a one-time contract: ONE sheet with two copies and the cut line (one for the client, one for us), as INVO.printDocs
//   CPDF.full(el, css) — a long contract: two sheets, a copy on each, as INST.ctPrint
// `el` is the laid-out element of the contract (.cdoc / .kdoc, 190 mm wide). Both return a Blob (application/pdf).
const CPDF = {
  W: 210, H: 297, DOC: 190, // mm
  async canvas(el, css, S = 3) {
    const w = Math.ceil(el.offsetWidth), h = Math.ceil(el.offsetHeight);
    if (!w || !h) throw new Error('договор не нарисован');
    const xml = new XMLSerializer().serializeToString(el.cloneNode(true));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * S)}" height="${Math.round(h * S)}"><foreignObject x="0" y="0" width="${w}" height="${h}" transform="scale(${S})"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${xml}</div></foreignObject></svg>`;
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('браузер не смог нарисовать договор')); });
    const cv = document.createElement('canvas'); cv.width = Math.round(w * S); cv.height = Math.round(h * S);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0);
    return cv;
  },
  async jpeg(el, css) {
    const cv = await CPDF.canvas(el, css), b = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.92));
    if (!b) throw new Error('PDF не получился');
    return { data: new Uint8Array(await b.arrayBuffer()), w: cv.width, h: cv.height };
  },
  // one picture, put on the pages: pages = [{ at: [[x, y mm from the top], …], cut: y mm | null }] → the bytes of the file
  build(img, pages) {
    const enc = new TextEncoder(), k = 72 / 25.4, n = v => String(Math.round(v * 100) / 100), out = [], off = []; let len = 0;
    const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; out.push(b); len += b.length; };
    const obj = (id, f) => { off[id] = len; put(`${id} 0 obj\n`); f(); put('\nendobj\n'); };
    const dw = CPDF.DOC, dh = CPDF.DOC * img.h / img.w, P = pages.map((p, i) => ({ ...p, id: 4 + i * 2 }));
    put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Count ${P.length} /Kids [${P.map(p => p.id + ' 0 R').join(' ')}] >>`));
    obj(3, () => { put(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.data.length} >>\nstream\n`); put(img.data); put('\nendstream'); });
    for (const p of P) {
      const s = p.at.map(([x, y]) => `q ${n(dw * k)} 0 0 ${n(dh * k)} ${n(x * k)} ${n((CPDF.H - y - dh) * k)} cm /Im Do Q`).join('\n')
        + (p.cut ? `\nq 0.5 w 0.3 G [4 3] 0 d 0 ${n((CPDF.H - p.cut) * k)} m ${n(CPDF.W * k)} ${n((CPDF.H - p.cut) * k)} l S Q` : '');
      obj(p.id, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(CPDF.W * k)} ${n(CPDF.H * k)}] /Resources << /XObject << /Im 3 0 R >> >> /Contents ${p.id + 1} 0 R >>`));
      obj(p.id + 1, () => put(`<< /Length ${enc.encode(s).length} >>\nstream\n${s}\nendstream`));
    }
    const xref = len, N = 4 + P.length * 2;
    put(`xref\n0 ${N}\n0000000000 65535 f \n${Array.from({ length: N - 1 }, (_, i) => String(off[i + 1]).padStart(10, '0') + ' 00000 n \n').join('')}`);
    put(`trailer\n<< /Size ${N} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const res = new Uint8Array(len); let i = 0; for (const b of out) { res.set(b, i); i += b.length; }
    return res;
  },
  HALF: [{ at: [[10, 6], [10, 154.5]], cut: 148.5 }],
  FULL: [{ at: [[10, 10]] }, { at: [[10, 10]] }],
  async half(el, css) { return new Blob([CPDF.build(await CPDF.jpeg(el, css), CPDF.HALF)], { type: 'application/pdf' }); },
  async full(el, css) { return new Blob([CPDF.build(await CPDF.jpeg(el, css), CPDF.FULL)], { type: 'application/pdf' }); },
};
