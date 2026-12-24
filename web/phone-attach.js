// Photos and files from the phone (PY decision 9): the + in a message box ([data-attach] in a form, the C1 field) and the
// + in the terminal's dock ([data-attach-into="term"], the C2 dock). A tap on a + opens iOS's own picker (Photo Library,
// Take Photo, Choose File) through one hidden file input, made once on the body, outside every part of the page, so a
// repaint never loses it. Each file is told apart by the phone's own map (its extension first, then its type), photos
// are prepared one at a time (decoded straight to at most 2048 px on the long side, saved as JPEG at 0.85, so HEIC
// becomes JPEG and EXIF and GPS go; a small PNG and any GIF go as they are), and each goes up at once, one at a time
// per phone, to /api/phone/orb/<orbId|main>/files (lib/phone-uploads.js) by XMLHttpRequest with progress and a 120 s
// limit; a 429 that says when to come back is tried again by itself up to three times. The picks live in page state,
// by box (say, tell:<orbId>, term:<orbId|main>), never in a part's markup: a box's picks show as chips at the top of its
// form, drawn again after each repaint, with Remove and Try again. A terminal's file goes with into=term, so the
// computer types its path into Claude Code's input line; its + shows a thin progress ring and its view's line says what
// is going (the bubbling aidinal-attach event, detail {text}). The page's send asks count, sending, failed, settle,
// ready and clear (C3); busy keeps a reload for a new shell from losing picks. Names are shown as text only.
// In a page this is window.AidinalPhoneAttach and boots itself; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build(root);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneAttach = api;
  if (!hasModule && typeof document === 'object' && document.documentElement) api.boot(root);
}(typeof globalThis === 'object' ? globalThis : this, function build(root) {
  'use strict';
  const LEAD = 'I attached';                 // how the computer starts a message's file lines (lib/phone-uploads.js)
  const MOST = 5;                            // files a message takes
  const MB = 1024 * 1024;
  const CAPS = Object.freeze({ photo: 10 * MB, pdf: 20 * MB, text: 2 * MB, office: 20 * MB });
  const LONG_SIDE = 2048, PNG_AS_IS = 2 * MB, NO_SIZE_MOST = 8 * MB, HEAD_BYTES = 256 * 1024;
  const JPEG_QUALITY = 0.85, THUMB_PX = 96, THUMB_QUALITY = 0.72;
  const TIMEOUT_MS = 120 * 1000, RETRIES = 3, WAIT_TOP_S = 30, NAME_CHARS = 120, NOTE_MS = 8000;
  const ORB = /^[A-Za-z0-9_-]{1,80}$/;
  const STYLE_ID = 'aidinal-phone-attach';
  const REDUCED = '(prefers-reduced-motion: reduce)';
  const ACCEPT = 'image/*,application/pdf,text/plain,text/markdown,text/csv,application/json,.pdf,.txt,.md,.markdown,.csv,.json,.log,.yaml,.yml,.docx,.xlsx,.pptx';
  const OOXML = 'application/vnd.openxmlformats-officedocument.';
  const BY_EXT = Object.freeze({
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
    pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv',
    json: 'application/json', yaml: 'text/yaml', yml: 'text/yaml', docx: `${OOXML}wordprocessingml.document`, xlsx: `${OOXML}spreadsheetml.sheet`,
    pptx: `${OOXML}presentationml.presentation`,
  });
  const ALIAS = Object.freeze({ 'image/jpg': 'image/jpeg', 'image/heic-sequence': 'image/heic', 'image/heif-sequence': 'image/heif',
    'text/x-markdown': 'text/markdown', 'application/x-yaml': 'text/yaml', 'application/yaml': 'text/yaml', 'text/x-yaml': 'text/yaml' });
  const KIND = Object.freeze(Object.fromEntries([...new Set(Object.values(BY_EXT))].map(t => [t,
    t.startsWith('image/') ? 'photo' : t === 'application/pdf' ? 'pdf' : t.startsWith(OOXML) ? 'office' : 'text'])));

  const WORDS = Object.freeze({
    add: 'Add a photo or file', addTerm: 'Add a photo or file to the terminal',
    kind: 'This kind of file cannot be sent. Send a photo, a PDF, a text file, or a Word, Excel or PowerPoint file.',
    unreadable: 'This photo could not be read on the phone, so it was not added.',
    tooLarge: 'This photo is too large to prepare on the phone, so it was not added.',
    most: 'A message takes at most 5 files.',
    lost: 'The file did not reach the computer. Check the connection and try again.',
    big: Object.freeze({ photo: 'Photos can be up to 10 MB, so this one was not sent.', pdf: 'PDFs can be up to 20 MB, so this one was not sent.',
      text: 'Text files can be up to 2 MB, so this one was not sent.', office: 'Word, Excel and PowerPoint files can be up to 20 MB, so this one was not sent.' }),
    sending: Object.freeze({ photo: 'Sending the photo.', pdf: 'Sending the PDF.', text: 'Sending the text file.', office: 'Sending the document.' }),
    named: Object.freeze({ photo: 'Photo', pdf: 'PDF', text: 'Text file', office: 'Document' }),
    retry: 'Try again',
  });
  const say = Object.freeze({
    many: n => `Sending ${n} files.`, remove: name => `Remove ${name}`, retry: name => `Try sending ${name} again`,
    going: name => `Sending ${name}.`, ready: name => `${name} is ready.`, failed: name => `${name} was not sent.`,
  });
  const ICON = Object.freeze({
    remove: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.4 6.4l7.2 7.2M13.6 6.4l-7.2 7.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    file: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 2.8h6l3.4 3.4v10.2a.9.9 0 0 1-.9.9H5.5a.9.9 0 0 1-.9-.9V3.7a.9.9 0 0 1 .9-.9z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>'
      + '<path d="M11.3 2.9v3.5h3.5M7.4 10.4h5.2M7.4 13.3h3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  });
  const STYLE = `
.attach-chips { align-self:stretch; min-width:0; max-width:100%; margin:0 0 8px; }
form.composer > .attach-chips { margin-bottom:0; }   /* the C1 form is a column with an 8 px gap */
.attach-row { display:flex; gap:8px; margin:0 -8px; padding:2px 8px; overflow-x:auto; overscroll-behavior-x:contain; scrollbar-width:none; }
.attach-row::-webkit-scrollbar { display:none; }
.attach-chip { --attach-progress:0; position:relative; flex:none; display:flex; align-items:center; gap:10px; height:52px; padding:0 0 0 6px;
  border:1px solid var(--line, #24322c); border-radius:16px; background:var(--panel, #0d1413); box-shadow:inset 0 1px 0 #ffffff08, 0 6px 16px -10px #000000c0; overflow:hidden; }
.attach-thumb, .attach-tile { flex:none; display:block; width:40px; height:40px; border-radius:11px; background:#13221a; transition:opacity .2s ease; }
.attach-thumb { object-fit:cover; }
.attach-tile { display:grid; place-items:center; color:var(--soft, #b4c9bc); }
.attach-tile svg { width:20px; height:20px; }
.attach-name { flex:0 1 auto; min-width:56px; max-width:128px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text, #eef2ed); font-size:14px; line-height:1.3; }
.attach-retry { flex:none; min-height:44px; margin:0 -4px 0 0; padding:0 4px; border:0; background:none; color:var(--mint, #c2efd0); font-size:13.5px; font-weight:600; }
.attach-remove { flex:none; display:grid; place-items:center; width:44px; height:44px; margin-left:-6px; padding:0; border:0; border-radius:50%; background:transparent; color:var(--muted, #8fa59a); }
.attach-remove svg { width:16px; height:16px; }
.attach-remove:active { background:#1b2923; color:var(--text, #eef2ed); }
.attach-chip::before, .attach-chip::after { content:''; position:absolute; left:12px; right:12px; bottom:5px; height:2px; border-radius:1px; opacity:0; transition:opacity .2s ease; }
.attach-chip::before { background:#ffffff14; }
.attach-chip::after { background:var(--mint, #c2efd0); transform:scaleX(var(--attach-progress)); transform-origin:left center; transition:transform .25s cubic-bezier(.2,.9,.25,1), opacity .2s ease; }
.attach-chip:is([data-state="waiting"], [data-state="preparing"], [data-state="sending"])::before,
.attach-chip:is([data-state="waiting"], [data-state="preparing"], [data-state="sending"])::after { opacity:1; }
.attach-chip:is([data-state="waiting"], [data-state="preparing"]) :is(.attach-thumb, .attach-tile) { opacity:.55; }
.attach-chip[data-state="failed"] { border-color:#ffa9a066; }
.attach-chip[data-state="failed"] :is(.attach-thumb, .attach-tile) { opacity:.45; }
.attach-note { margin:6px 2px 0; color:var(--muted, #8fa59a); font-size:13.5px; }
.attach-note[role="alert"] { color:var(--bad, #ffa9a0); }
/* the + in a box and in the terminal: while its files go, a thin mint ring fills around its 36 px circle */
.attach[data-attach], .term-attach { position:relative; }
.attach[data-attach]::after, .term-attach::after { content:''; position:absolute; left:50%; top:50%; width:36px; height:36px; margin:-18px 0 0 -18px; border-radius:50%;
  pointer-events:none; opacity:0; transition:opacity .2s ease;
  background:conic-gradient(var(--mint, #c2efd0) calc(var(--attach-progress, 0) * 1turn), #ffffff1f 0);
  -webkit-mask:radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 2px)); mask:radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 2px)); }
.attach[data-attach][data-attach-state="sending"]::after, .term-attach[data-attach-state="sending"]::after { opacity:1; }
@media ${REDUCED} { .attach-chip::after, .attach-chip::before, .attach-thumb, .attach-tile, .attach[data-attach]::after, .term-attach::after { transition:none; } }
`;

  const isObj = v => v !== null && typeof v === 'object';
  const str = v => (typeof v === 'string' ? v : '');
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const quietly = fn => { try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* already gone */ } };
  const plainError = text => Object.assign(new Error(text), { plain: true });
  const isTerm = key => str(key).startsWith('term:');
  const BOX_FORM = 'form[data-act]';

  // ---------- kinds and sizes ----------

  /**
   * The type a file goes as and its kind, by the phone's own map: the extension first, then the type (iOS often gives
   * none for .md, .log, .yaml and .yml); null for anything that cannot be sent. HEIC and HEIF are converted to JPEG.
   * @param {string} name
   * @param {string} type
   * @returns {{type: string, kind: 'photo'|'pdf'|'text'|'office', convert: boolean}|null}
   */
  function typeOf(name, type) {
    const ext = (/\.([A-Za-z0-9]{1,9})$/.exec(str(name)) || [])[1];
    const given = str(type).split(';')[0].trim().toLowerCase();
    const t = ext && Object.hasOwn(BY_EXT, ext.toLowerCase()) ? BY_EXT[ext.toLowerCase()] : ALIAS[given] || given;
    if (!Object.hasOwn(KIND, t)) return null;
    return { type: t, kind: KIND[t], convert: t === 'image/heic' || t === 'image/heif' };
  }

  const be16 = (b, i) => (b[i] << 8) | b[i + 1];
  const be32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const le16 = (b, i) => b[i] | (b[i + 1] << 8);
  const le24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const text4 = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
  const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

  // The EXIF orientation in a JPEG's APP1 segment (body starts at i, n bytes), or 1.
  function exifTurn(b, i, n) {
    if (n < 14 || text4(b, i) !== 'Exif') return 1;
    const t = i + 6, little = b[t] === 0x49;
    const u16 = at => (little ? le16(b, at) : be16(b, at));
    const u32 = at => (little ? (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + (b[at + 3] << 24 >>> 0) : be32(b, at));
    const ifd = t + u32(t + 4);
    if (ifd + 2 > i + n) return 1;
    for (let k = 0, at = ifd + 2; k < u16(ifd) && at + 12 <= i + n; k += 1, at += 12) if (u16(at) === 0x0112) return u16(at + 8);
    return 1;
  }

  function jpegSize(b) {
    let turn = 1;
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const m = b[i + 1];
      if (m === 0xff || m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += m === 0xff ? 1 : 2; continue; }
      const n = be16(b, i + 2);
      if (n < 2) return null;
      if (m === 0xe1) turn = exifTurn(b, i + 4, n - 2);
      if (SOF.has(m)) { const h = be16(b, i + 5), w = be16(b, i + 7); return turn >= 5 && turn <= 8 ? { w: h, h: w } : { w, h }; }
      i += 2 + n;
    }
    return null;
  }

  // The largest image HEIC describes (its ispe boxes), stood up by its irot box.
  function heicSize(b) {
    let best = null, turn = 0;
    for (let i = 4; i + 5 <= b.length; i += 1) {
      const tag = text4(b, i);
      if (tag === 'ispe' && i + 16 <= b.length) { const w = be32(b, i + 8), h = be32(b, i + 12); if (w && h && (!best || w * h > best.w * best.h)) best = { w, h }; }
      if (tag === 'irot') turn = b[i + 4] & 3;
    }
    return best && turn % 2 ? { w: best.h, h: best.w } : best;
  }

  function webpSize(b) {
    const chunk = text4(b, 12);
    if (chunk === 'VP8 ' && b.length >= 30) return { w: le16(b, 26) & 0x3fff, h: le16(b, 28) & 0x3fff };
    if (chunk === 'VP8L' && b.length >= 25) return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    if (chunk === 'VP8X' && b.length >= 30) return { w: 1 + le24(b, 24), h: 1 + le24(b, 27) };
    return null;
  }

  /**
   * A photo's size as it shows, from its first bytes (JPEG SOF turned by EXIF, PNG IHDR, GIF, WebP, HEIC ispe turned by
   * irot), or null when the header gives none.
   * @param {Uint8Array} b
   * @returns {{w: number, h: number}|null}
   */
  function photoSize(b) {
    if (!b || b.length < 12) return null;
    const ok = s => (s && s.w > 0 && s.h > 0 ? s : null);
    if (b[0] === 0xff && b[1] === 0xd8) return ok(jpegSize(b));
    if (b[0] === 0x89 && text4(b, 12) === 'IHDR' && b.length >= 24) return ok({ w: be32(b, 16), h: be32(b, 20) });
    if (text4(b, 0) === 'GIF8') return ok({ w: le16(b, 6), h: le16(b, 8) });
    if (text4(b, 0) === 'RIFF' && text4(b, 8) === 'WEBP') return ok(webpSize(b));
    return text4(b, 4) === 'ftyp' ? ok(heicSize(b)) : null;
  }

  // ---------- preparing a photo ----------

  const fit = (w, h, most) => { const k = Math.min(1, most / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; };
  const freeCanvas = c => { quietly(() => { c.width = 0; c.height = 0; }); };

  function thumbOf(d, bitmap) {
    const c = d.canvas(THUMB_PX, THUMB_PX);
    try {
      const k = Math.max(THUMB_PX / bitmap.width, THUMB_PX / bitmap.height), w = bitmap.width * k, h = bitmap.height * k;
      c.getContext('2d').drawImage(bitmap, (THUMB_PX - w) / 2, (THUMB_PX - h) / 2, w, h);
      return c.toDataURL('image/jpeg', THUMB_QUALITY);
    } finally { freeCanvas(c); }
  }

  function saveJpeg(d, bitmap) {
    const size = fit(bitmap.width, bitmap.height, LONG_SIDE), c = d.canvas(size.w, size.h);
    const done = blob => { freeCanvas(c); return blob; };
    try {
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(bitmap, 0, 0, size.w, size.h);
    } catch (e) { freeCanvas(c); return Promise.reject(e); }
    return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(done(b)) : reject(done(null) || new Error('no JPEG'))), 'image/jpeg', JPEG_QUALITY));
  }

  // The options that decode a photo straight to its target: only the long side is named, so its shape always holds.
  function decodeOptions(size) {
    if (!size || Math.max(size.w, size.h) <= LONG_SIDE) return { imageOrientation: 'from-image' };
    return { imageOrientation: 'from-image', resizeQuality: 'high', ...(size.w >= size.h ? { resizeWidth: LONG_SIDE } : { resizeHeight: LONG_SIDE }) };
  }

  /**
   * A photo made ready to send: decoded straight to at most 2048 px on its long side where the browser can, its 96 px
   * thumbnail drawn from the same bitmap, then saved as JPEG at 0.85 (a PNG of at most 2048 px and 2 MB, and any GIF,
   * go as they are); the bitmap is closed and every canvas freed. Refused in plain words when it cannot be read, or when
   * its header gives no size and it is over 8 MB.
   * @param {{size: number, slice: Function}} file
   * @param {{type: string}} info from typeOf
   * @param {{createImageBitmap: Function, canvas: (w: number, h: number) => object, readHead?: Function}} d
   * @returns {Promise<{blob: object, type: string, thumb: string}>}
   */
  async function prepare(file, info, d) {
    const read = has(d, 'readHead') ? d.readHead : f => f.slice(0, HEAD_BYTES).arrayBuffer().then(b => new Uint8Array(b));
    let size = null;
    try { size = photoSize(await read(file)); } catch { size = null; }
    if (!size && file.size > NO_SIZE_MOST) throw plainError(WORDS.tooLarge);
    let bitmap = null;
    try { bitmap = await d.createImageBitmap(file, decodeOptions(size)); } catch { throw plainError(WORDS.unreadable); }
    try {
      const thumb = thumbOf(d, bitmap);
      const asIs = info.type === 'image/gif' || (info.type === 'image/png' && size && Math.max(size.w, size.h) <= LONG_SIDE && file.size <= PNG_AS_IS);
      if (asIs) return { blob: file, type: info.type, thumb };
      return { blob: await saveJpeg(d, bitmap), type: 'image/jpeg', thumb };
    } catch (e) {
      throw e && e.plain ? e : plainError(WORDS.unreadable);
    } finally { quietly(() => bitmap.close()); }
  }

  // ---------- sending ----------

  const parse = text => { try { const v = JSON.parse(text); return isObj(v) ? v : {}; } catch { return {}; } };

  // One try: resolves {status, json, wait} (status 0 when nothing came back), never rejects.
  function sendOnce(st, pick, url) {
    return new Promise(resolve => {
      let xhr = null;
      try { xhr = new st.XHR(); } catch { resolve({ status: 0, json: {} }); return; }
      const ended = () => resolve({ status: 0, json: {} });
      xhr.open('POST', url, true);
      xhr.timeout = TIMEOUT_MS;
      xhr.setRequestHeader('Content-Type', pick.type);
      if (pick.name) xhr.setRequestHeader('x-aidinal-name', encodeURIComponent(pick.name.slice(0, NAME_CHARS)));
      if (isObj(xhr.upload)) xhr.upload.onprogress = e => { if (e && e.lengthComputable && e.total > 0) progress(st, pick.lid, Math.min(1, e.loaded / e.total)); };
      xhr.onload = () => resolve({ status: Number(xhr.status) || 0, json: parse(xhr.responseText), wait: xhr.getResponseHeader('retry-after') });
      xhr.onerror = ended; xhr.ontimeout = ended; xhr.onabort = ended;
      st.xhrs = new Map([...st.xhrs, [pick.lid, xhr]]);
      xhr.send(pick.blob);
    });
  }

  const sleep = (st, s) => new Promise(resolve => st.setTimer(resolve, Math.min(WAIT_TOP_S, Math.max(0, s)) * 1000));
  const urlOf = key => {
    const [kind, orb] = key === 'say' ? ['say', 'main'] : key.split(':');
    return `/api/phone/orb/${encodeURIComponent(orb)}/files${kind === 'term' ? '?into=term' : ''}`;
  };

  // A file up, with a 429 that says when to come back tried again by itself up to three times.
  async function upload(st, pick) {
    for (let tries = 0; ; tries += 1) {
      const r = await sendOnce(st, pick, urlOf(pick.key));
      const wait = r.wait === null || r.wait === undefined ? NaN : Number(r.wait);
      if (r.status !== 429 || !Number.isFinite(wait) || tries >= RETRIES || !find(st, pick.lid)) return r;
      await sleep(st, wait);
      if (!find(st, pick.lid)) return r;
    }
  }

  // ---------- the picks ----------

  const all = st => [...st.picks.values()].flat();
  const find = (st, lid) => all(st).find(p => p.lid === lid) || null;
  const listOf = (st, key) => st.picks.get(key) || [];
  const going = p => p.state === 'waiting' || p.state === 'preparing' || p.state === 'sending';
  const shownName = p => p.name || WORDS.named[p.kind];

  function put(st, key, list) {
    st.picks = new Map([...st.picks].filter(([k]) => k !== key).concat(list.length ? [[key, list]] : []));
  }

  function change(st, lid, edit) {
    const p = find(st, lid);
    if (!p) return null;
    const next = { ...p, ...edit };
    put(st, p.key, listOf(st, p.key).map(x => (x.lid === lid ? next : x)));
    return next;
  }

  function progress(st, lid, share) {
    const p = change(st, lid, { progress: share });
    if (!p) return;
    const chip = st.chips.get(lid);
    if (chip) setVar(chip, '--attach-progress', share);
    rings(st);
  }

  function setVar(el, name, value) {
    const v = String(Math.round(value * 1000) / 1000);
    if (has(el.style, 'setProperty')) el.style.setProperty(name, v); else el.style[name] = v;
  }
  function dropVar(el, name) {
    if (has(el.style, 'removeProperty')) el.style.removeProperty(name); else delete el.style[name];
  }

  function remove(st, lid) {
    const p = find(st, lid);
    if (!p) return;
    put(st, p.key, listOf(st, p.key).filter(x => x.lid !== lid));
    st.chips = new Map([...st.chips].filter(([k]) => k !== lid));
    const xhr = st.xhrs.get(lid);
    if (xhr) quietly(() => xhr.abort());
    if (p.state === 'ready' && p.id) quietly(() => st.win.fetch(`${urlOf(p.key).split('?')[0]}/${encodeURIComponent(p.id)}/drop`, { method: 'POST', credentials: 'same-origin' }));
    after(st);
  }

  function retry(st, lid) {
    const was = find(st, lid);
    if (!was) return;
    st.batches = new Map([...st.batches, [was.key, batchOf(st, was.key, 1)]]);
    change(st, lid, { state: 'waiting', progress: 0, error: '' });
    after(st);
    pump(st);
  }

  // How a box's files are coming along: done of total in the files going now, for the + ring and the line.
  function batchOf(st, key, more = 0) {
    const was = listOf(st, key).some(going) ? st.batches.get(key) : null;
    return { total: (was ? was.total : 0) + more, done: was ? was.done : 0 };
  }

  function note(st, key, text, alert = false) {
    if (isTerm(key)) { line(st, key, text); return; }
    const old = st.notes.get(key);
    if (old) st.clearTimer(old.timer);
    const timer = st.setTimer(() => { st.notes = new Map([...st.notes].filter(([k]) => k !== key)); draw(st); }, NOTE_MS);
    st.notes = new Map([...st.notes, [key, { text, alert, timer }]]);
    draw(st);
  }

  function addFiles(st, key, files) {
    if (!/^(?:say|tell:[A-Za-z0-9_-]{1,80}|term:[A-Za-z0-9_-]{1,80})$/.test(str(key))) return;
    const room = isTerm(key) ? MOST : MOST - listOf(st, key).length;
    const given = [...(files || [])];
    if (given.length) unkeep(st, key);
    if (given.length > room) note(st, key, WORDS.most);
    const fresh = given.slice(0, Math.max(0, room)).flatMap(file => {
      const info = file ? typeOf(file.name, file.type) : null;
      if (!info) { note(st, key, WORDS.kind); return []; }
      if (info.kind !== 'photo' && file.size > CAPS[info.kind]) { note(st, key, WORDS.big[info.kind]); return []; }
      st.seq += 1;
      return [{ lid: st.seq, key, file, name: str(file.name), kind: info.kind, type: info.type, info, state: 'waiting', progress: 0, id: '', thumb: '', error: '' }];
    });
    if (!fresh.length) return;
    st.batches = new Map([...st.batches, [key, batchOf(st, key, fresh.length)]]);
    put(st, key, [...listOf(st, key), ...fresh]);
    after(st);
    pump(st);
  }

  // The next file waiting, prepared if it is a photo, then sent; one at a time for the whole phone.
  async function pump(st) {
    if (st.active || st.stopped) return;
    const next = all(st).sort((a, b) => a.lid - b.lid).find(p => p.state === 'waiting');
    if (!next) return;
    st.active = next.lid;
    try { await run(st, next); } finally {
      st.active = 0;
      st.xhrs = new Map([...st.xhrs].filter(([k]) => k !== next.lid));
      after(st);
      pump(st);
    }
  }

  async function run(st, pick) {
    let p = pick;
    if (p.kind === 'photo' && !p.blob) {
      change(st, p.lid, { state: 'preparing' });
      after(st);
      try {
        const made = await prepare(p.file, p.info, st.draw);
        if (made.blob.size > CAPS.photo) throw plainError(WORDS.big.photo);
        p = change(st, p.lid, { ...made, file: null });
      } catch (e) {
        if (find(st, p.lid)) { note(st, pick.key, e && e.plain ? e.message : WORDS.unreadable); remove(st, p.lid); }
        return;
      }
      if (!p) return;
    }
    p = change(st, p.lid, { state: 'sending', progress: 0, blob: p.blob || p.file });
    if (!p) return;
    after(st);
    const r = await upload(st, p);
    if (!find(st, p.lid)) return;
    if (r.status === 200 && typeof r.json.id === 'string') { sent(st, p, r.json.id); return; }
    const why = str(r.json.error) || WORDS.lost;
    if (isTerm(p.key)) { line(st, p.key, why); remove(st, p.lid); return; }
    change(st, p.lid, { state: 'failed', error: why });
    st.reveal = p.lid;
    status(st, p.key, say.failed(shownName(p)));
    note(st, p.key, why, true);
  }

  function sent(st, p, id) {
    const b = st.batches.get(p.key);
    if (b) st.batches = new Map([...st.batches, [p.key, { ...b, done: b.done + 1 }]]);
    if (isTerm(p.key)) { remove(st, p.lid); return; }
    change(st, p.lid, { state: 'ready', id, progress: 1, blob: null });
    status(st, p.key, say.ready(shownName(p)));
  }

  function status(st, key, text) { st.status = new Map([...st.status, [key, text]]); }

  // After any change: the chips, the rings, the terminal's line and anyone waiting for a box to settle.
  function after(st) {
    draw(st);
    rings(st);
    lines(st);
    st.waiters = st.waiters.filter(w => { if (listOf(st, w.key).some(going)) return true; st.clearTimer(w.timer); w.resolve(); return false; });
  }

  // ---------- drawing ----------

  function make(doc, tag, cls, attrs = {}) {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  }
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const setAttr = (el, k, v) => { if (v === null) { if (el.getAttribute(k) !== null) el.removeAttribute(k); } else if (el.getAttribute(k) !== v) el.setAttribute(k, v); };

  function chipFor(st, p) {
    const had = st.chips.get(p.lid);
    if (had) return had;
    const doc = st.doc, chip = make(doc, 'div', 'attach-chip', { role: 'listitem', 'data-lid': String(p.lid) });
    const nameEl = make(doc, 'span', 'attach-name'), quiet = make(doc, 'span', 'vh attach-state');
    const removeBtn = make(doc, 'button', 'attach-remove', { type: 'button' });
    const retryBtn = make(doc, 'button', 'attach-retry', { type: 'button' });
    removeBtn.innerHTML = ICON.remove;
    retryBtn.textContent = WORDS.retry;
    removeBtn.addEventListener('click', () => remove(st, p.lid));
    retryBtn.addEventListener('click', () => retry(st, p.lid));
    const tile = make(doc, 'span', 'attach-tile', { 'aria-hidden': 'true' });
    tile.innerHTML = ICON.file;
    chip.append(tile, nameEl, quiet, retryBtn, removeBtn);
    setVar(chip, '--attach-progress', 0);
    st.chips = new Map([...st.chips, [p.lid, chip]]);
    return chip;
  }

  // A chip shows its pick: the thumbnail once there is one, the name as text, its state and its buttons.
  function paintChip(st, chip, p) {
    const name = shownName(p);
    const [lead, nameEl, quiet, retryBtn, removeBtn] = chip.children;
    if (p.thumb && lead.tagName !== 'IMG') {
      const img = make(st.doc, 'img', 'attach-thumb', { alt: '', src: p.thumb });
      lead.replaceWith(img);
    }
    setText(nameEl, name);
    setText(quiet, { ready: say.ready(name), failed: say.failed(name) }[p.state] || say.going(name));
    setAttr(chip, 'data-state', p.state);
    setAttr(removeBtn, 'aria-label', say.remove(name));
    setAttr(retryBtn, 'aria-label', say.retry(name));
    if (retryBtn.hidden !== (p.state !== 'failed')) retryBtn.hidden = p.state !== 'failed';
    if (going(p) || p.state === 'ready') setVar(chip, '--attach-progress', p.progress);
  }

  function chipsBox(st, key) {
    if (st.boxes.has(key)) return st.boxes.get(key);
    const doc = st.doc, box = make(doc, 'div', 'attach-chips'), row = make(doc, 'div', 'attach-row', { role: 'list' });
    const live = make(doc, 'span', 'vh', { role: 'status' }), notice = make(doc, 'p', 'attach-note', { role: 'status' });
    notice.hidden = true;
    box.append(row, live, notice);
    st.boxes = new Map([...st.boxes, [key, box]]);
    return box;
  }

  // Slides a box's row so a chip that just failed is in view, with its Try again, without moving the page.
  function reveal(row, chip) {
    if (!chip || !has(row, 'getBoundingClientRect') || !has(chip, 'getBoundingClientRect')) return;
    const r = row.getBoundingClientRect(), c = chip.getBoundingClientRect(), edge = 8;
    if (c.right > r.right) row.scrollLeft += c.right - r.right + edge;
    else if (c.left < r.left) row.scrollLeft -= r.left - c.left + edge;
  }

  function sameOrder(row, chips) { return row.children.length === chips.length && chips.every((c, i) => row.children[i] === c); }

  // One box's chips and line, as the form's first child, touching only what changed.
  function drawBox(st, form, key) {
    const picks = listOf(st, key), n = st.notes.get(key);
    const box = st.boxes.get(key);
    if (!picks.length && !n) { if (box && box.parentNode) box.remove(); return; }
    const b = chipsBox(st, key), [row, live, notice] = b.children;
    const chips = picks.map(p => { const c = chipFor(st, p); paintChip(st, c, p); return c; });
    if (!sameOrder(row, chips)) {
      [...row.children].filter(c => !chips.includes(c)).forEach(c => c.remove());
      row.append(...chips);
    }
    if (row.hidden !== !chips.length) row.hidden = !chips.length;
    setText(live, st.status.get(key) || '');
    setText(notice, n ? n.text : '');
    setAttr(notice, 'role', n && n.alert ? 'alert' : 'status');
    if (notice.hidden !== !n) notice.hidden = !n;
    const first = form.children[0];
    if (first !== b) { if (first) first.before(b); else form.append(b); }
    if (st.reveal && picks.some(p => p.lid === st.reveal)) { reveal(row, st.chips.get(st.reveal)); st.reveal = 0; }
  }

  /** Draws every box's chips on the page now: called after each change and after each repaint. */
  function draw(st) {
    if (st.stopped) return;
    const forms = [...st.doc.querySelectorAll(BOX_FORM)];
    const shown = new Set();
    forms.forEach(form => {
      const key = keyOf(form);
      if (!key || isTerm(key) || shown.has(key)) return;
      shown.add(key);
      drawBox(st, form, key);
    });
    [...st.boxes].filter(([key, box]) => !shown.has(key) && box.parentNode).forEach(([, box]) => box.remove());
  }

  // Each + whose box has files going shows its ring at the share that has gone.
  function rings(st) {
    [...st.doc.querySelectorAll('[data-attach]')].forEach(btn => {
      const key = keyOf(btn), list = listOf(st, key), on = list.some(going);
      setAttr(btn, 'data-attach-state', on ? 'sending' : null);
      if (!on) { dropVar(btn, '--attach-progress'); return; }
      const b = st.batches.get(key) || { total: list.length, done: 0 };
      const now = list.filter(p => p.state === 'sending').reduce((s, p) => s + p.progress, 0);
      setVar(btn, '--attach-progress', b.total ? Math.min(1, (b.done + now) / b.total) : 0);
    });
  }

  // The terminal's line: what is going, or '' once it went. A refusal is kept until new files are picked. Said from its +
  // so the view hears it.
  function lines(st) {
    [...st.doc.querySelectorAll('[data-attach-into="term"]')].forEach(btn => {
      const key = keyOf(btn), had = st.lines.get(key), left = listOf(st, key).filter(going);
      if (had && had.kept) return;
      if (!left.length) { if (had) line(st, key, ''); return; }
      const active = left.find(p => p.lid === st.active) || left[0];
      line(st, key, left.length > 1 ? say.many(left.length) : WORDS.sending[active.kind]);
    });
  }

  // New files picked: the terminal's kept refusal may give way to what goes now (its words stay until then).
  function unkeep(st, key) {
    const had = st.lines.get(key);
    if (had && had.kept) st.lines = new Map([...st.lines, [key, { ...had, kept: false }]]);
  }

  function line(st, key, text) {
    const had = st.lines.get(key);
    const kept = text !== '' && !Object.values(WORDS.sending).includes(text) && !/^Sending \d+ files\.$/.test(text);
    st.lines = new Map([...st.lines, [key, { text, kept }]]);
    if (had && had.text === text) return;
    const btn = [...st.doc.querySelectorAll('[data-attach-into="term"]')].find(b => keyOf(b) === key);
    if (!btn) return;
    const Ev = typeof st.win.CustomEvent === 'function' ? st.win.CustomEvent : null;
    const e = Ev ? new Ev('aidinal-attach', { bubbles: true, detail: { text } }) : Object.assign(new st.win.Event('aidinal-attach', { bubbles: true }), { detail: { text } });
    btn.dispatchEvent(e);
  }

  // ---------- the page ----------

  /**
   * The box a + or a field belongs to: 'say' (the home's box), 'tell:<orbId|main>' (an orb's sheet, the main orb's
   * included) or 'term:<orbId|main>' (a terminal's +); '' for anything else.
   * @param {Element|null} el
   * @returns {string}
   */
  function keyOf(el) {
    if (!el || typeof el.closest !== 'function') return '';
    const term = el.closest('[data-attach-into="term"]');
    if (term) { const orb = str(term.getAttribute('data-orb')); return ORB.test(orb) ? `term:${orb}` : ''; }
    const form = el.closest(BOX_FORM);
    if (!form) return '';
    const act = form.getAttribute('data-act'), orb = str(form.getAttribute('data-orb'));
    if (act === 'say') return 'say';
    return act === 'tell' && ORB.test(orb) ? `tell:${orb}` : '';
  }

  function hiddenInput(st) {
    const input = make(st.doc, 'input', 'vh', { type: 'file', multiple: '', accept: ACCEPT, style: 'font-size:16px', tabindex: '-1', 'aria-hidden': 'true' });
    input.addEventListener('change', () => {
      const files = [...(input.files || [])];
      quietly(() => { input.value = ''; });
      addFiles(st, st.target, files);
    });
    st.doc.body.append(input);
    return input;
  }

  function open(st, btn) {
    const key = keyOf(btn);
    if (!key) return;
    if (!isTerm(key) && listOf(st, key).length >= MOST) { note(st, key, WORDS.most); return; }
    st.target = key;
    if (!st.input || !st.input.isConnected) st.input = hiddenInput(st);
    st.input.click();
  }

  function depsOf(win, doc, o) {
    return {
      XHR: o.XMLHttpRequest || win.XMLHttpRequest,
      setTimer: (fn, ms) => win.setTimeout(fn, ms), clearTimer: id => win.clearTimeout(id),
      draw: {
        createImageBitmap: has(o, 'createImageBitmap') ? o.createImageBitmap : (f, opts) => win.createImageBitmap(f, opts),
        canvas: has(o, 'canvas') ? o.canvas : (w, h) => { const c = doc.createElement('canvas'); c.width = w; c.height = h; return c; },
        ...(has(o, 'readHead') ? { readHead: o.readHead } : {}),
      },
    };
  }

  // Taps on any + (the document, capture): a tap opens the picker; its pointerdown and mousedown are cancelled, so the
  // keyboard does not flicker. Gives the function that takes the listeners off again.
  function listen(st) {
    const plus = e => (e && e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-attach]') : null);
    const onClick = e => { const btn = plus(e); if (btn && !btn.disabled) open(st, btn); };
    const onDown = e => { if (plus(e)) e.preventDefault(); };
    const pairs = [['click', onClick], ['pointerdown', onDown], ['mousedown', onDown]];
    pairs.forEach(([type, fn]) => st.doc.addEventListener(type, fn, true));
    return () => pairs.forEach(([type, fn]) => quietly(() => st.doc.removeEventListener(type, fn, true)));
  }

  // A Promise that settles once a box has no file going, or after ms.
  function settleFor(st, key, ms) {
    return new Promise(resolve => {
      if (!listOf(st, key).some(going)) { resolve(); return; }
      const w = { key, resolve, timer: 0 };
      w.timer = st.setTimer(() => { st.waiters = st.waiters.filter(x => x !== w); resolve(); }, Math.max(0, Number(ms) || 0));
      st.waiters = [...st.waiters, w];
    });
  }

  function clearBox(st, key) {
    const gone = new Set(listOf(st, key).map(p => p.lid));
    put(st, key, []);
    st.chips = new Map([...st.chips].filter(([lid]) => !gone.has(lid)));
    st.status = new Map([...st.status].filter(([k]) => k !== key));
    after(st);
  }

  // Draws again whenever the page changes, except for changes inside its own chips and the microphone's own nodes.
  function watchPage(st) {
    if (st.observer || typeof st.win.MutationObserver !== 'function') { draw(st); return; }
    const OWN = '.attach-chips, .voice-pill, .voice-note, .voice-mic, .voice-stop';
    const ownNode = n => n && n.nodeType === 1 && typeof n.matches === 'function' && n.matches(OWN);
    const inOwn = r => r.target && typeof r.target.closest === 'function' && r.target.closest('.attach-chips');
    const ownRecord = r => inOwn(r) || (r.addedNodes.length + r.removedNodes.length > 0 && [...r.addedNodes, ...r.removedNodes].every(ownNode));
    let queued = false;
    st.observer = new st.win.MutationObserver(records => {
      if (queued || records.every(ownRecord)) return;
      queued = true;
      Promise.resolve().then(() => { queued = false; draw(st); rings(st); });
    });
    st.observer.observe(st.doc.documentElement, { childList: true, subtree: true });
    draw(st);
  }

  /**
   * Photos and files for a page's boxes and terminals. scan draws what is missing; watch draws again whenever the page
   * changes (a MutationObserver that ignores its own chips and the microphone's nodes).
   * @param {{win: Window, doc?: Document, XMLHttpRequest?: Function, createImageBitmap?: Function, canvas?: Function, readHead?: Function}} o
   * @returns {object} the C3 calls, and pick(key, files), scan, watch and destroy
   */
  function createAttach(o) {
    const win = o && o.win, doc = (o && o.doc) || (win && win.document);
    if (!win || !doc || !doc.body) throw new Error('Photos and files need a page to draw in.');
    const st = { win, doc, ...depsOf(win, doc, o), picks: new Map(), chips: new Map(), boxes: new Map(), notes: new Map(), status: new Map(), lines: new Map(),
      batches: new Map(), xhrs: new Map(), waiters: [], seq: 0, active: 0, reveal: 0, target: '', stopped: false, observer: null, input: null };
    st.input = hiddenInput(st);
    const unlisten = listen(st);
    return {
      count: key => listOf(st, key).length,
      sending: key => listOf(st, key).filter(going).length,
      failed: key => listOf(st, key).filter(p => p.state === 'failed').length,
      ready: key => listOf(st, key).filter(p => p.state === 'ready').map(p => p.id),
      settle: (key, ms) => settleFor(st, key, ms),
      clear: key => clearBox(st, key),
      busy: () => st.picks.size > 0 || Boolean(st.active),
      pick: (key, files) => addFiles(st, key, files),
      scan: () => { draw(st); rings(st); },
      watch: () => watchPage(st),
      destroy() {
        st.stopped = true;
        [...st.xhrs.values()].forEach(x => quietly(() => x.abort()));
        if (st.observer) st.observer.disconnect();
        unlisten();
        quietly(() => st.input.remove());
      },
    };
  }

  /**
   * Puts the chips' and the rings' look in a page once (a page that cannot be asked whether it has it gets none).
   * @param {Document} doc
   */
  function style(doc) {
    if (!isObj(doc) || !has(doc, 'createElement') || !has(doc, 'getElementById') || !isObj(doc.head) || doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE;
    doc.head.append(el);
  }

  let booted = null;

  /**
   * Starts photos and files on a page, once, as soon as it has a body.
   * @param {Window} win
   * @returns {object|null}
   */
  function boot(win) {
    if (booted) return booted;
    const doc = win && win.document;
    if (!doc) return null;
    if (!doc.body) { doc.addEventListener('DOMContentLoaded', () => boot(win), { once: true }); return null; }
    try { style(doc); booted = createAttach({ win, doc }); booted.watch(); } catch { booted = null; }
    return booted;
  }

  const on = (fn, fallback) => (...args) => (booted ? booted[fn](...args) : fallback);

  return Object.freeze({
    LEAD, MOST, ACCEPT, WORDS, CAPS, typeOf, photoSize, prepare, keyOf, style, createAttach, boot,
    count: on('count', 0), sending: on('sending', 0), failed: on('failed', 0), ready: (...a) => (booted ? booted.ready(...a) : []),
    settle: (...a) => (booted ? booted.settle(...a) : Promise.resolve()), clear: (...a) => { if (booted) booted.clear(...a); },
    busy: () => Boolean(booted && booted.busy()), pick: (...a) => { if (booted) booted.pick(...a); },
  });
}));
