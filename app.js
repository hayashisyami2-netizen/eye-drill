'use strict';
(() => {
  const app = document.getElementById('app');

  // ============================================================
  // 定数
  // ============================================================
  // 左右は「画面で見て」の左右
  const PARTS = [
    { key: 'eyeL', label: '左の目', color: '#4cc2ff' },
    { key: 'eyeR', label: '右の目', color: '#ff8a4c' },
    { key: 'browL', label: '左の眉', color: '#7be07b' },
    { key: 'browR', label: '右の眉', color: '#e07be0' },
  ];
  const STAGES = {
    1: { name: '段階1', desc: '片目だけ隠す' },
    2: { name: '段階2', desc: '両目を隠す' },
    3: { name: '段階3', desc: '両目と眉を隠す' },
  };
  const TAG_GROUPS = [
    { name: '位置', tags: [['pos_up', '上すぎ'], ['pos_down', '下すぎ'], ['pos_in', '内寄り'], ['pos_out', '外寄り']] },
    { name: '大きさ', tags: [['size_big', '大きい'], ['size_small', '小さい']] },
    { name: '角度', tags: [['ang_up', 'つり目寄り'], ['ang_down', 'たれ目寄り']] },
    { name: '形', tags: [['shape_outline', '輪郭の形'], ['shape_iris', '瞳の位置・形']] },
  ];
  const GOOD_TAG = ['good', 'よく描けた'];
  const TAG_LABEL = {};
  TAG_GROUPS.forEach(g => g.tags.forEach(([id, t]) => { TAG_LABEL[id] = g.name + '：' + t; }));
  TAG_LABEL[GOOD_TAG[0]] = GOOD_TAG[1];

  const INK = '#15151a';
  const INK_OVERLAY = '#ff2d55';
  const INK_NOTE = '#0a84ff';

  // ============================================================
  // 小物
  // ============================================================
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') e.className = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (v === true) e.setAttribute(k, '');
        else if (v !== false && v != null) e.setAttribute(k, v);
      }
    }
    for (const k of kids.flat()) {
      if (k == null || k === false) continue;
      e.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return e;
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mkCanvas = (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; };
  const fmtDate = t => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  let toastTimer = 0;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function busy(on) { document.getElementById('busy').classList.toggle('hidden', !on); }

  const Settings = {
    get(k, d) { try { const v = localStorage.getItem('eyedrill.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('eyedrill.' + k, JSON.stringify(v)); } catch (e) { /* 無視 */ } },
  };

  function seg(options, current, onChange) {
    const wrap = h('div', { class: 'seg' });
    const btns = options.map(([val, label]) => {
      const b = h('button', { class: 'btn' + (val === current ? ' on' : ''), onclick: () => { set(val); onChange(val); } }, label);
      wrap.append(b);
      return [val, b];
    });
    function set(val) { btns.forEach(([v, b]) => b.classList.toggle('on', v === val)); }
    wrap.setValue = set;
    return wrap;
  }

  // ============================================================
  // 保存（IndexedDB）
  // ============================================================
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('eye-drill', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          d.createObjectStore('images', { keyPath: 'id' });
          d.createObjectStore('subjects', { keyPath: 'id' });
          const a = d.createObjectStore('attempts', { keyPath: 'id' });
          a.createIndex('subjectId', 'subjectId');
        };
        r.onsuccess = () => { DB.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    tx(store, mode, fn) {
      return new Promise((res, rej) => {
        const t = DB.db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => res(req ? req.result : undefined);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('保存に失敗しました'));
      });
    },
    get: (s, id) => DB.tx(s, 'readonly', st => st.get(id)),
    all: s => DB.tx(s, 'readonly', st => st.getAll()),
    put: (s, v) => DB.tx(s, 'readwrite', st => { st.put(v); }),
    del: (s, id) => DB.tx(s, 'readwrite', st => { st.delete(id); }),
    byIndex: (s, idx, key) => DB.tx(s, 'readonly', st => st.index(idx).getAll(key)),
  };

  // ============================================================
  // 画像
  // ============================================================
  function imgFromBlob(blob) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('画像を読み込めませんでした')); };
      img.src = url;
    });
  }
  const imgCache = new Map();
  async function loadImage(imageId) {
    if (imgCache.has(imageId)) return imgCache.get(imageId);
    const rec = await DB.get('images', imageId);
    if (!rec) throw new Error('画像が見つかりません');
    const img = await imgFromBlob(new Blob([rec.buf], { type: rec.type }));
    if (imgCache.size >= 3) {
      const k = imgCache.keys().next().value;
      imgCache.delete(k);
    }
    imgCache.set(imageId, img);
    return img;
  }
  function thumbOf(source, sx, sy, sw, sh, size) {
    const k = Math.min(1, size / Math.max(sw, sh));
    const c = mkCanvas(Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k)));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }
  async function importFile(file) {
    let buf = await file.arrayBuffer();
    let type = file.type || 'image/png';
    let img = await imgFromBlob(new Blob([buf], { type }));
    let w = img.naturalWidth, hh = img.naturalHeight;
    const MAX = 4096;
    if (Math.max(w, hh) > MAX) {
      const k = MAX / Math.max(w, hh);
      const c = mkCanvas(Math.round(w * k), Math.round(hh * k));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.93));
      buf = await blob.arrayBuffer(); type = 'image/jpeg';
      w = c.width; hh = c.height;
      img = c;
    }
    const imageId = uid();
    await DB.put('images', { id: imageId, buf, type, w, h: hh });
    const subj = {
      id: uid(), imageId, imgW: w, imgH: hh, crop: null, regions: {},
      thumb: thumbOf(img, 0, 0, w, hh, 400).toDataURL('image/jpeg', 0.85),
      name: file.name || '', createdAt: Date.now(),
    };
    await DB.put('subjects', subj);
    return subj;
  }
  async function deleteSubject(subj) {
    const atts = await DB.byIndex('attempts', 'subjectId', subj.id);
    for (const a of atts) await DB.del('attempts', a.id);
    await DB.del('subjects', subj.id);
    const rest = await DB.all('subjects');
    if (!rest.some(s => s.imageId === subj.imageId)) {
      await DB.del('images', subj.imageId);
      imgCache.delete(subj.imageId);
    }
  }

  // ============================================================
  // マスク（目を消して周囲の色でなめらかに埋める）
  // ============================================================
  function pathPoly(ctx, pts) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i) ctx.lineTo(pts[i][0], pts[i][1]); else ctx.moveTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
  }
  function inpaint(c, poly) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of poly) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const big = Math.max(x1 - x0, y1 - y0);
    const m = Math.max(3, 0.08 * big);          // 囲みを少し広げる量
    const pad = m + Math.max(4, 0.1 * big);
    const px = Math.floor(Math.max(0, x0 - pad)), py = Math.floor(Math.max(0, y0 - pad));
    const qx = Math.ceil(Math.min(c.width, x1 + pad)), qy = Math.ceil(Math.min(c.height, y1 + pad));
    const pw = qx - px, ph = qy - py;
    if (pw < 2 || ph < 2) return;
    const k = Math.min(1, 120 / Math.max(pw, ph));
    const ww = Math.max(2, Math.round(pw * k)), wh = Math.max(2, Math.round(ph * k));
    const kx = ww / pw, ky = wh / ph;

    const small = mkCanvas(ww, wh);
    const sctx = small.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(c, px, py, pw, ph, 0, 0, ww, wh);
    const id = sctx.getImageData(0, 0, ww, wh);

    const mk = mkCanvas(ww, wh);
    const mctx = mk.getContext('2d', { willReadFrequently: true });
    mctx.setTransform(kx, 0, 0, ky, -px * kx, -py * ky);
    mctx.fillStyle = '#fff'; mctx.strokeStyle = '#fff'; mctx.lineJoin = 'round'; mctx.lineWidth = 2 * m;
    pathPoly(mctx, poly); mctx.fill(); mctx.stroke();
    const md = mctx.getImageData(0, 0, ww, wh).data;

    const n = ww * wh;
    const unknown = new Uint8Array(n);
    const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const sum = [0, 0, 0]; let known = 0;
    for (let i = 0; i < n; i++) {
      if (md[i * 4 + 3] > 8) { unknown[i] = 1; continue; }
      known++;
      for (let j = 0; j < 3; j++) { const v = id.data[i * 4 + j]; ch[j][i] = v; sum[j] += v; }
    }
    if (!known) return;
    for (let i = 0; i < n; i++) if (unknown[i]) for (let j = 0; j < 3; j++) ch[j][i] = sum[j] / known;

    const W = 1.7;
    for (let j = 0; j < 3; j++) {
      const a = ch[j];
      for (let it = 0; it < 400; it++) {
        for (let y = 0; y < wh; y++) {
          for (let x = 0; x < ww; x++) {
            const i = y * ww + x;
            if (!unknown[i]) continue;
            const l = a[x > 0 ? i - 1 : i + 1], r = a[x < ww - 1 ? i + 1 : i - 1];
            const u = a[y > 0 ? i - ww : i + ww], d = a[y < wh - 1 ? i + ww : i - ww];
            a[i] += W * ((l + r + u + d) / 4 - a[i]);
          }
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (!unknown[i]) continue;
      for (let j = 0; j < 3; j++) id.data[i * 4 + j] = clamp(Math.round(ch[j][i]), 0, 255);
      id.data[i * 4 + 3] = 255;
    }
    sctx.putImageData(id, 0, 0);

    const full = mkCanvas(pw, ph);
    const fctx = full.getContext('2d');
    fctx.setTransform(1, 0, 0, 1, -px, -py);
    fctx.fillStyle = '#fff'; fctx.strokeStyle = '#fff'; fctx.lineJoin = 'round';
    fctx.lineWidth = Math.max(1, 2 * m - 1.5 / k);
    pathPoly(fctx, poly); fctx.fill(); fctx.stroke();

    const patch = mkCanvas(pw, ph);
    const pctx = patch.getContext('2d');
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(small, 0, 0, pw, ph);
    pctx.globalCompositeOperation = 'destination-in';
    pctx.drawImage(full, 0, 0);
    c.getContext('2d').drawImage(patch, px, py);
  }
  // crop の範囲を切り出し、polyList の領域を消したキャンバスを返す
  function buildMasked(img, crop, polyList) {
    const s = Math.min(1, 2400 / Math.max(crop.w, crop.h));
    const c = mkCanvas(Math.max(1, Math.round(crop.w * s)), Math.max(1, Math.round(crop.h * s)));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
    const sx = c.width / crop.w, sy = c.height / crop.h;
    for (const poly of polyList) {
      if (!poly || poly.length < 3) continue;
      inpaint(c, poly.map(p => [(p[0] - crop.x) * sx, (p[1] - crop.y) * sy]));
    }
    return c;
  }

  // ============================================================
  // 線
  // ============================================================
  function drawStroke(ctx, s, color, from) {
    const pts = s.pts;
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const wOf = p => s.size * (s.erase ? 1 : 0.3 + 0.7 * p);
    if (!from) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], wOf(pts[0][2]) / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = Math.max(1, from || 0); i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      ctx.lineWidth = wOf((a[2] + b[2]) / 2);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
  }
  const r2 = v => Math.round(v * 100) / 100;
  const packStrokes = list => list.map(s => ({ size: r2(s.size), erase: !!s.erase, pts: s.pts.map(p => [r2(p[0]), r2(p[1]), r2(p[2])]) }));

  // 1枚のレイヤーに描く線の束（ペン・消しゴム・戻す・やり直す・全部消す）
  function createInk(view, layer, color, base, o) {
    const strokes = (o.initial || []).slice();   // {pts,size,erase} または {clear:true}
    const redo = [];
    let cur = null;
    const visible = () => {
      let from = 0;
      for (let i = strokes.length - 1; i >= 0; i--) if (strokes[i].clear) { from = i + 1; break; }
      return strokes.slice(from);
    };
    const changed = () => { if (o.onChange) o.onChange(); };
    return {
      visible,
      canUndo: () => strokes.length > 0,
      canRedo: () => redo.length > 0,
      render() {
        const c = view.ctxs[layer];
        view.clear(c); view.setTransform(c);
        for (const s of visible()) drawStroke(c, s, color, 0);
      },
      undo() { if (strokes.length) { redo.push(strokes.pop()); changed(); view.invalidate(); } },
      redo() { if (redo.length) { strokes.push(redo.pop()); changed(); view.invalidate(); } },
      clear() { if (visible().length) { strokes.push({ clear: true }); redo.length = 0; changed(); view.invalidate(); } },
      tool: {
        down(p) {
          const erase = o.mode() === 'erase';
          cur = { pts: [[p.x, p.y, p.p]], size: erase ? base * o.eraseV() * 2.2 : base * o.penV() * 0.55, erase };
          strokes.push(cur); redo.length = 0;
          const c = view.ctxs[layer]; view.setTransform(c); drawStroke(c, cur, color, 0);
          changed();
        },
        move(ps) {
          if (!cur) return;
          const from = cur.pts.length;
          for (const p of ps) {
            const l = cur.pts[cur.pts.length - 1];
            if (Math.hypot(p.x - l[0], p.y - l[1]) * view.scale < 0.6) continue;
            cur.pts.push([p.x, p.y, p.p]);
          }
          if (cur.pts.length > from) { const c = view.ctxs[layer]; view.setTransform(c); drawStroke(c, cur, color, from); }
        },
        up() { cur = null; changed(); },
        cancel() { if (cur) { strokes.pop(); cur = null; changed(); view.invalidate(); } },
      },
    };
  }

  function renderInk(strokes, crop, k, color) {
    const c = mkCanvas(Math.max(1, Math.round(crop.w * k)), Math.max(1, Math.round(crop.h * k)));
    const ctx = c.getContext('2d');
    ctx.setTransform(k, 0, 0, k, -crop.x * k, -crop.y * k);
    for (const s of strokes) drawStroke(ctx, s, color, 0);
    return c;
  }

  // ============================================================
  // 表示（拡大・移動・反転つきのキャンバス）
  // ============================================================
  class View {
    constructor(host, nLayers) {
      this.host = host;
      this.layers = []; this.ctxs = [];
      for (let i = 0; i < nLayers; i++) {
        const c = document.createElement('canvas'); c.className = 'layer';
        host.append(c); this.layers.push(c); this.ctxs.push(c.getContext('2d'));
      }
      this.world = { x: 0, y: 0, w: 100, h: 100 };
      this.scale = 1; this.minScale = 1; this.ox = 0; this.oy = 0; this.f = 1;
      this.W = 0; this.H = 0; this.dpr = 1;
      this.tool = null; this.onRender = null;
      this.touches = new Map(); this.toolPid = null; this.dragPid = null; this.dragLast = null;
      this.raf = 0;
      this.fingerDraw = () => false;
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(host);
      host.addEventListener('pointerdown', e => this.pd(e));
      host.addEventListener('pointermove', e => this.pm(e));
      host.addEventListener('pointerup', e => this.pu(e, false));
      host.addEventListener('pointercancel', e => this.pu(e, true));
      host.addEventListener('wheel', e => {
        e.preventDefault();
        const p = this.local(e);
        this.zoomAt(p, p, Math.exp(-e.deltaY * 0.0015));
      }, { passive: false });
      host.addEventListener('contextmenu', e => e.preventDefault());
      this.resize();
    }
    destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); this.onRender = null; }
    resize() {
      const r = this.host.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      this.W = r.width; this.H = r.height;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (const c of this.layers) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr); }
      this.fit();
    }
    setWorld(w) { this.world = w; this.fit(); }
    fit() {
      if (!this.W) return;
      const w = this.world;
      this.minScale = Math.min(this.W / w.w, this.H / w.h) * 0.96;
      this.scale = this.minScale;
      this.ox = this.W / 2 - this.f * this.scale * (w.x + w.w / 2);
      this.oy = this.H / 2 - this.scale * (w.y + w.h / 2);
      this.invalidate();
    }
    flip() {
      const cx = (this.W / 2 - this.ox) / (this.f * this.scale);
      this.f = -this.f;
      this.ox = this.W / 2 - this.f * this.scale * cx;
      this.invalidate();
    }
    local(e) { const r = this.host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    wp(e) {
      const l = this.local(e);
      return {
        x: (l.x - this.ox) / (this.f * this.scale), y: (l.y - this.oy) / this.scale,
        p: e.pointerType === 'pen' ? e.pressure : 0.5,
      };
    }
    setTransform(ctx) {
      const d = this.dpr;
      ctx.setTransform(d * this.f * this.scale, 0, 0, d * this.scale, d * this.ox, d * this.oy);
    }
    clear(ctx) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); }
    invalidate() {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.onRender && this.W) this.onRender(); });
    }
    zoomAt(m0, m1, k) {
      const ns = clamp(this.scale * k, this.minScale * 0.5, this.minScale * 40);
      k = ns / this.scale; this.scale = ns;
      this.ox = m1.x - (m0.x - this.ox) * k;
      this.oy = m1.y - (m0.y - this.oy) * k;
      this.invalidate();
    }
    pd(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try { this.host.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
      if (e.pointerType === 'touch') {
        // ペンで描いている最中の手のひらは無視する
        if (this.toolPid !== null && !this.touches.has(this.toolPid)) return;
        this.touches.set(e.pointerId, this.local(e));
        if (this.touches.size === 1 && this.tool && this.fingerDraw()) {
          this.toolPid = e.pointerId; this.tool.down(this.wp(e));
        } else if (this.touches.size >= 2 && this.toolPid !== null) {
          if (this.tool.cancel) this.tool.cancel();
          this.toolPid = null;
        }
        return;
      }
      if (this.tool) {
        if (this.toolPid === null) { this.toolPid = e.pointerId; this.tool.down(this.wp(e)); }
      } else if (this.dragPid === null) {
        this.dragPid = e.pointerId; this.dragLast = this.local(e);
      }
    }
    pm(e) {
      if (e.pointerId === this.toolPid) {
        const co = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
        const list = co && co.length ? co : [e];
        this.tool.move(list.map(ev => this.wp(ev)));
        return;
      }
      if (e.pointerId === this.dragPid) {
        const p = this.local(e);
        this.ox += p.x - this.dragLast.x; this.oy += p.y - this.dragLast.y;
        this.dragLast = p; this.invalidate();
        return;
      }
      if (e.pointerType !== 'touch' || !this.touches.has(e.pointerId)) return;
      const p = this.local(e);
      const ids = [...this.touches.keys()];
      if (ids.length === 1) {
        const o = this.touches.get(e.pointerId);
        this.ox += p.x - o.x; this.oy += p.y - o.y;
        this.touches.set(e.pointerId, p);
        this.invalidate();
        return;
      }
      const a = ids[0], b = ids[1];
      if (e.pointerId !== a && e.pointerId !== b) { this.touches.set(e.pointerId, p); return; }
      const A0 = this.touches.get(a), B0 = this.touches.get(b);
      this.touches.set(e.pointerId, p);
      const A1 = this.touches.get(a), B1 = this.touches.get(b);
      const m0 = { x: (A0.x + B0.x) / 2, y: (A0.y + B0.y) / 2 }, m1 = { x: (A1.x + B1.x) / 2, y: (A1.y + B1.y) / 2 };
      const d0 = Math.hypot(A0.x - B0.x, A0.y - B0.y), d1 = Math.hypot(A1.x - B1.x, A1.y - B1.y);
      this.zoomAt(m0, m1, d0 > 0 ? d1 / d0 : 1);
    }
    pu(e, cancelled) {
      if (e.pointerId === this.toolPid) {
        this.toolPid = null;
        if (cancelled && this.tool.cancel) this.tool.cancel(); else this.tool.up();
      }
      if (e.pointerId === this.dragPid) this.dragPid = null;
      this.touches.delete(e.pointerId);
    }
  }

  // ============================================================
  // 画面遷移
  // ============================================================
  let leaveFns = [];
  const onLeave = f => leaveFns.push(f);
  async function go(fn, ...args) {
    leaveFns.splice(0).forEach(f => { try { f(); } catch (e) { console.error(e); } });
    app.replaceChildren();
    try { await fn(...args); }
    catch (err) {
      console.error(err);
      app.replaceChildren(
        h('div', { class: 'bar' }, h('button', { class: 'btn', onclick: () => go(homeScreen) }, '← ホーム')),
        h('div', { class: 'page' }, h('p', null, 'エラーが起きました：' + (err && err.message ? err.message : err))));
    }
  }

  function stageOK(subj, stage) {
    const R = subj.regions || {};
    const eyes = (R.eyeL ? 1 : 0) + (R.eyeR ? 1 : 0), brows = (R.browL ? 1 : 0) + (R.browR ? 1 : 0);
    if (!subj.crop) return false;
    if (stage === 1) return eyes >= 1;
    if (stage === 2) return eyes >= 2;
    return eyes >= 1 && brows >= 1;
  }
  function stageWhyNot(subj, stage) {
    if (!subj.crop) return '先に範囲を登録してください';
    if (stage === 2) return '両目の登録が必要です';
    if (stage === 3) return '眉の登録が必要です';
    return '目の登録が必要です';
  }
  function pickHidden(subj, stage) {
    const R = subj.regions;
    const eyes = ['eyeL', 'eyeR'].filter(k => R[k]);
    const brows = ['browL', 'browR'].filter(k => R[k]);
    if (stage === 1) return [eyes[Math.floor(Math.random() * eyes.length)]];
    if (stage === 2) return eyes;
    return [...eyes, ...brows];
  }
  const allPolys = subj => PARTS.map(p => subj.regions[p.key]).filter(Boolean);

  // ============================================================
  // ホーム
  // ============================================================
  async function homeScreen() {
    const [subjects, attempts] = await Promise.all([DB.all('subjects'), DB.all('attempts')]);
    subjects.sort((a, b) => b.createdAt - a.createdAt);
    const counts = {};
    attempts.forEach(a => { counts[a.subjectId] = (counts[a.subjectId] || 0) + 1; });

    const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden' });
    file.addEventListener('change', async () => {
      const files = [...file.files];
      if (!files.length) return;
      busy(true);
      let last = null, fail = 0;
      for (const f of files) { try { last = await importFile(f); } catch (e) { console.error(e); fail++; } }
      busy(false);
      if (fail) toast(fail + '枚は読み込めませんでした');
      if (files.length === 1 && last) go(setupScreen, last.id); else go(homeScreen);
    });

    const randomStart = stage => {
      const ok = subjects.filter(s => stageOK(s, stage));
      if (!ok.length) { toast('この段階で練習できるお題がまだありません'); return; }
      go(practiceScreen, ok[Math.floor(Math.random() * ok.length)].id, stage);
    };

    const page = h('div', { class: 'page' });
    if (!subjects.length) {
      page.append(h('div', { class: 'empty' },
        h('p', null, 'お手本の目を隠して、そこに自分で描き、最後に元の絵と答え合わせをする練習アプリです。'),
        h('ol', null,
          h('li', null, '「画像を追加」でお手本の絵を読み込む'),
          h('li', null, '顔を切り抜き、目と眉をペンで囲んで登録する'),
          h('li', null, '段階を選んで描き、答え合わせをする')),
        h('button', { class: 'btn primary', onclick: () => file.click() }, '＋ 画像を追加')));
    } else {
      page.append(h('div', { class: 'quick' }, 'おまかせで始める：',
        [1, 2, 3].map(s => h('button', { class: 'btn', onclick: () => randomStart(s) }, STAGES[s].name + '（' + STAGES[s].desc + '）'))));
      const grid = h('div', { class: 'grid' });
      for (const s of subjects) {
        const ready = stageOK(s, 1);
        grid.append(h('div', { class: 'card', onclick: () => go(ready ? detailScreen : setupScreen, s.id) },
          h('img', { src: s.thumb, alt: '', draggable: 'false' }),
          !ready && h('div', { class: 'badge' }, '未設定'),
          h('div', { class: 'meta' }, ready ? '練習 ' + (counts[s.id] || 0) + ' 回' : 'タップして範囲を登録')));
      }
      page.append(grid);
    }
    app.append(
      h('div', { class: 'bar' },
        h('h1', null, '目のれんしゅう'), h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => go(statsScreen) }, '傾向を見る'),
        h('button', { class: 'btn primary', onclick: () => file.click() }, '＋ 画像を追加'), file),
      page);
  }

  // ============================================================
  // お題の詳細
  // ============================================================
  async function detailScreen(subjId) {
    const subj = await DB.get('subjects', subjId);
    if (!subj) return go(homeScreen);
    const atts = await DB.byIndex('attempts', 'subjectId', subjId);
    atts.sort((a, b) => b.createdAt - a.createdAt);

    const stageBtns = [1, 2, 3].map(s => {
      const ok = stageOK(subj, s);
      return h('button', { class: 'btn big' + (ok ? ' primary' : ''), disabled: !ok, onclick: () => go(practiceScreen, subj.id, s) },
        STAGES[s].name + '：' + STAGES[s].desc, h('small', null, ok ? '練習を始める' : stageWhyNot(subj, s)));
    });
    const addFace = async () => {
      const copy = { id: uid(), imageId: subj.imageId, imgW: subj.imgW, imgH: subj.imgH, crop: null, regions: {}, name: subj.name, createdAt: Date.now(), thumb: subj.fullThumb || subj.thumb };
      await DB.put('subjects', copy);
      go(setupScreen, copy.id);
    };
    const remove = async () => {
      if (!confirm('このお題と練習の記録を削除します。よろしいですか？')) return;
      await deleteSubject(subj);
      go(homeScreen);
    };

    const page = h('div', { class: 'page' },
      h('div', { class: 'detail' },
        h('img', { class: 'pic', src: subj.thumb, alt: '', draggable: 'false' }),
        h('div', { class: 'stack' }, stageBtns,
          h('div', { class: 'row' },
            h('button', { class: 'btn', onclick: () => go(setupScreen, subj.id) }, '範囲を編集'),
            h('button', { class: 'btn', onclick: addFace }, 'この画像の別の顔を追加'),
            h('button', { class: 'btn danger', onclick: remove }, '削除')))),
      h('h2', null, 'これまでの練習（' + atts.length + '回）'));
    if (atts.length) {
      const grid = h('div', { class: 'grid' });
      for (const a of atts) {
        grid.append(h('div', { class: 'card', onclick: () => go(reviewScreen, a.id, false) },
          h('img', { src: a.thumb, alt: '', draggable: 'false' }),
          h('div', { class: 'meta' }, STAGES[a.stage].name + '・' + fmtDate(a.createdAt),
            h('div', { class: 'tags' }, (a.tags || []).map(t => TAG_LABEL[t] || t).join('、')))));
      }
      page.append(grid);
    } else {
      page.append(h('p', { class: 'note' }, 'まだ記録がありません。'));
    }
    app.append(
      h('div', { class: 'bar' },
        h('button', { class: 'btn', onclick: () => go(homeScreen) }, '← ホーム'),
        h('h1', null, 'お題')),
      page);
  }

  // ============================================================
  // 範囲の登録（顔の切り抜き → 目・眉を囲む）
  // ============================================================
  async function setupScreen(subjId) {
    const subj = await DB.get('subjects', subjId);
    if (!subj) return go(homeScreen);
    busy(true);
    let img;
    try { img = await loadImage(subj.imageId); } finally { busy(false); }
    const IW = img.naturalWidth, IH = img.naturalHeight;
    const full = { x: 0, y: 0, w: IW, h: IH };

    let step = 1;
    let crop = subj.crop ? { ...subj.crop } : null;
    const regions = { ...subj.regions };
    let curKey = (PARTS.find(p => !regions[p.key]) || PARTS[0]).key;
    let preview = false, previewCanvas = null;
    let dragRect = null, lasso = null;

    const bar = h('div', { class: 'bar' });
    const host = h('div', { class: 'host' });
    app.append(bar, host);
    const view = new View(host, 2);
    view.fingerDraw = () => true;
    onLeave(() => view.destroy());

    const back = () => go(stageOK(subj, 1) ? detailScreen : homeScreen, subj.id);

    function renderBar() {
      bar.replaceChildren();
      if (step === 1) {
        bar.append(
          h('button', { class: 'btn', onclick: back }, '← 戻る'),
          h('h1', null, '① 顔を切り抜く'),
          h('span', { class: 'hint' }, '練習したい顔を、ペンでななめにドラッグして四角で囲みます（指2本で拡大・移動）'),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: () => { crop = null; view.invalidate(); } }, '全体を使う'),
          h('button', { class: 'btn primary', onclick: () => { if (!crop) crop = { ...full }; step = 2; enterStep(); } }, '次へ →'));
      } else {
        const chips = PARTS.map(p => h('button', {
          class: 'chip part' + (p.key === curKey ? ' on' : '') + (regions[p.key] ? ' done' : ''),
          onclick: () => { curKey = p.key; renderBar(); },
        }, h('span', { class: 'dot', style: 'background:' + p.color }), p.label));
        bar.append(
          h('button', { class: 'btn', onclick: () => { step = 1; enterStep(); } }, '← 切り抜き'),
          h('h1', null, '② 目と眉を囲む'),
          ...chips,
          h('button', { class: 'btn', disabled: !regions[curKey], onclick: () => { delete regions[curKey]; previewCanvas = null; renderBar(); view.invalidate(); } }, '囲みを消す'),
          h('div', { class: 'spacer' }),
          h('button', { class: 'btn' + (preview ? ' on' : ''), onclick: () => { preview = !preview; previewCanvas = null; renderBar(); view.invalidate(); } }, '隠した状態を確認'),
          h('button', { class: 'btn primary', onclick: save }, '保存'),
          h('span', { class: 'hint', style: 'flex-basis:100%' }, '左右は画面で見たときの左右です。パーツを選んで、まつ毛まで入るように少し大きめにぐるっと囲んでください。眉は省略できます（段階3で使います）。'));
      }
    }
    function enterStep() {
      preview = false; previewCanvas = null;
      view.setWorld(step === 1 ? full : crop);
      renderBar();
    }

    view.tool = {
      down(p) {
        if (step === 1) dragRect = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        else { lasso = [[p.x, p.y]]; }
        view.invalidate();
      },
      move(ps) {
        const p = ps[ps.length - 1];
        if (step === 1 && dragRect) { dragRect.x1 = p.x; dragRect.y1 = p.y; }
        else if (lasso) {
          for (const q of ps) {
            const l = lasso[lasso.length - 1];
            if (Math.hypot(q.x - l[0], q.y - l[1]) * view.scale >= 2) lasso.push([q.x, q.y]);
          }
        }
        view.invalidate();
      },
      up() {
        if (step === 1 && dragRect) {
          const x0 = clamp(Math.min(dragRect.x0, dragRect.x1), 0, IW), x1 = clamp(Math.max(dragRect.x0, dragRect.x1), 0, IW);
          const y0 = clamp(Math.min(dragRect.y0, dragRect.y1), 0, IH), y1 = clamp(Math.max(dragRect.y0, dragRect.y1), 0, IH);
          if ((x1 - x0) * view.scale > 30 && (y1 - y0) * view.scale > 30) {
            crop = { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
          }
          dragRect = null;
        } else if (lasso) {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const p of lasso) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
          if (lasso.length >= 5 && (x1 - x0) * view.scale > 12 && (y1 - y0) * view.scale > 8) {
            regions[curKey] = lasso.map(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
            previewCanvas = null;
            const next = PARTS.find(p => !regions[p.key]);
            if (next) curKey = next.key;
            renderBar();
          }
          lasso = null;
        }
        view.invalidate();
      },
      cancel() { dragRect = null; lasso = null; view.invalidate(); },
    };

    view.onRender = () => {
      const [c0, c1] = view.ctxs;
      view.clear(c0); view.setTransform(c0);
      view.clear(c1); view.setTransform(c1);
      const px = 1 / view.scale;
      if (step === 1) {
        c0.fillStyle = '#fff'; c0.fillRect(0, 0, IW, IH);
        c0.drawImage(img, 0, 0);
        const r = dragRect
          ? { x: Math.min(dragRect.x0, dragRect.x1), y: Math.min(dragRect.y0, dragRect.y1), w: Math.abs(dragRect.x1 - dragRect.x0), h: Math.abs(dragRect.y1 - dragRect.y0) }
          : crop;
        if (r) {
          c1.fillStyle = 'rgba(0,0,0,.6)';
          c1.beginPath(); c1.rect(0, 0, IW, IH); c1.rect(r.x, r.y, r.w, r.h); c1.fill('evenodd');
          c1.strokeStyle = '#3b82f6'; c1.lineWidth = 2.5 * px; c1.strokeRect(r.x, r.y, r.w, r.h);
        }
      } else {
        if (preview) {
          if (!previewCanvas) previewCanvas = buildMasked(img, crop, PARTS.map(p => regions[p.key]).filter(Boolean));
          c0.drawImage(previewCanvas, crop.x, crop.y, crop.w, crop.h);
        } else {
          c0.fillStyle = '#fff'; c0.fillRect(crop.x, crop.y, crop.w, crop.h);
          c0.drawImage(img, crop.x, crop.y, crop.w, crop.h, crop.x, crop.y, crop.w, crop.h);
          for (const p of PARTS) {
            const poly = regions[p.key];
            if (!poly) continue;
            pathPoly(c1, poly);
            c1.globalAlpha = 0.28; c1.fillStyle = p.color; c1.fill();
            c1.globalAlpha = 1; c1.strokeStyle = p.color; c1.lineWidth = (p.key === curKey ? 3 : 1.5) * px; c1.stroke();
          }
        }
        if (lasso && lasso.length > 1) {
          const col = PARTS.find(p => p.key === curKey).color;
          c1.beginPath();
          lasso.forEach((p, i) => (i ? c1.lineTo(p[0], p[1]) : c1.moveTo(p[0], p[1])));
          c1.strokeStyle = col; c1.lineWidth = 2.5 * px; c1.lineJoin = 'round'; c1.stroke();
        }
      }
    };

    async function save() {
      if (!regions.eyeL && !regions.eyeR) { toast('目を少なくとも1つ囲んでください'); return; }
      busy(true);
      try {
        subj.crop = crop; subj.regions = regions;
        if (!subj.fullThumb) subj.fullThumb = subj.thumb;
        const masked = buildMasked(img, crop, allPolys(subj));
        subj.thumb = thumbOf(masked, 0, 0, masked.width, masked.height, 480).toDataURL('image/jpeg', 0.85);
        await DB.put('subjects', subj);
      } finally { busy(false); }
      go(detailScreen, subj.id);
    }

    if (crop) step = 2;
    enterStep();
  }

  // ============================================================
  // 練習
  // ============================================================
  // forceHidden を渡すと、隠すパーツをその指定どおりにする（同じお題のやり直し・逆の目）
  async function practiceScreen(subjId, stage, forceHidden) {
    const subj = await DB.get('subjects', subjId);
    if (!subj || !stageOK(subj, stage)) return go(homeScreen);
    busy(true);
    let img, masked;
    const crop = subj.crop;
    const forced = (forceHidden || []).filter(k => subj.regions[k]);
    const hidden = forced.length ? forced : pickHidden(subj, stage);
    const polys = {};
    hidden.forEach(k => { polys[k] = subj.regions[k]; });
    try {
      img = await loadImage(subj.imageId);
      masked = buildMasked(img, crop, Object.values(polys));
    } finally { busy(false); }

    const base = Math.max(crop.w, crop.h) / 260;
    let mode = 'pen';
    let penV = Settings.get('penSize', 4), eraseV = Settings.get('eraseSize', 5);

    const host = h('div', { class: 'host' });
    const view = new View(host, 2);
    view.fingerDraw = () => Settings.get('fingerDraw', false);
    view.setWorld(crop);
    onLeave(() => view.destroy());

    const ink = createInk(view, 1, INK, base, { mode: () => mode, penV: () => penV, eraseV: () => eraseV, onChange: () => refresh() });
    const visible = ink.visible;
    view.tool = ink.tool;
    view.onRender = () => {
      const c0 = view.ctxs[0];
      view.clear(c0); view.setTransform(c0);
      c0.imageSmoothingQuality = 'high';
      c0.drawImage(masked, crop.x, crop.y, crop.w, crop.h);
      ink.render();
    };

    const undoBtn = h('button', { class: 'btn', onclick: ink.undo }, '↶ 戻す');
    const redoBtn = h('button', { class: 'btn', onclick: ink.redo }, '↷ やり直す');
    const clearBtn = h('button', { class: 'btn', onclick: ink.clear }, '全部消す');
    function refresh() {
      undoBtn.disabled = !ink.canUndo(); redoBtn.disabled = !ink.canRedo(); clearBtn.disabled = !visible().length;
    }
    const size = h('input', { type: 'range', min: '1', max: '10', step: '1', value: String(penV) });
    size.addEventListener('input', () => {
      if (mode === 'erase') { eraseV = +size.value; Settings.set('eraseSize', eraseV); }
      else { penV = +size.value; Settings.set('penSize', penV); }
    });
    const modeSeg = seg([['pen', 'ペン'], ['erase', '消しゴム']], mode, v => { mode = v; size.value = String(v === 'erase' ? eraseV : penV); });
    const fingerBtn = h('button', { class: 'btn' + (Settings.get('fingerDraw', false) ? ' on' : ''), onclick: () => {
      const v = !Settings.get('fingerDraw', false); Settings.set('fingerDraw', v); fingerBtn.classList.toggle('on', v);
    } }, '指で描く');
    const flipBtn = h('button', { class: 'btn', onclick: () => { view.flip(); flipBtn.classList.toggle('on', view.f < 0); } }, '左右反転');

    const leave = () => {
      if (visible().some(s => !s.erase) && !confirm('描いた線は保存されません。戻りますか？')) return;
      go(detailScreen, subj.id);
    };
    const finish = async () => {
      const vs = visible();
      if (!vs.some(s => !s.erase)) { toast('まだ何も描かれていません'); return; }
      busy(true);
      let att;
      try {
        const saved = packStrokes(vs);
        const k = Math.min(1, 480 / Math.max(crop.w, crop.h));
        const t = thumbOf(masked, 0, 0, masked.width, masked.height, 480);
        t.getContext('2d').drawImage(renderInk(saved, crop, k, INK), 0, 0, t.width, t.height);
        att = { id: uid(), subjectId: subj.id, imageId: subj.imageId, stage, hidden, crop: { ...crop }, polys, strokes: saved, tags: [], createdAt: Date.now(), thumb: t.toDataURL('image/jpeg', 0.85) };
        await DB.put('attempts', att);
      } finally { busy(false); }
      go(reviewScreen, att.id, true);
    };

    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? redoBtn : undoBtn).click(); }
    };
    window.addEventListener('keydown', onKey);
    onLeave(() => window.removeEventListener('keydown', onKey));

    app.append(
      h('div', { class: 'bar' },
        h('button', { class: 'btn', onclick: leave }, '← 戻る'),
        h('h1', null, STAGES[stage].name),
        modeSeg,
        h('label', { class: 'rangewrap' }, '太さ', size),
        h('div', { class: 'sep' }),
        undoBtn, redoBtn, clearBtn,
        h('div', { class: 'sep' }),
        flipBtn, fingerBtn,
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: finish }, '答え合わせ →')),
      host);
    refresh();
  }

  // ============================================================
  // 答え合わせ
  // ============================================================
  async function reviewScreen(attId, fresh) {
    const att = await DB.get('attempts', attId);
    if (!att) return go(homeScreen);
    busy(true);
    let img, masked;
    const crop = att.crop;
    try {
      img = await loadImage(att.imageId);
      masked = buildMasked(img, crop, Object.values(att.polys));
    } finally { busy(false); }

    const subj = await DB.get('subjects', att.subjectId);
    const host = h('div', { class: 'host' });
    const view = new View(host, 4);
    view.fingerDraw = () => Settings.get('fingerDraw', false);
    view.setWorld(crop);
    onLeave(() => view.destroy());

    // 書き込み（自分の絵とは別のレイヤー。答えを見ながら描き直しやメモができる）
    let noteMode = 'pen';
    let penV = Settings.get('penSize', 4), eraseV = Settings.get('eraseSize', 5);
    let noteTimer = 0, noteDirty = false;
    const flushNotes = () => {
      clearTimeout(noteTimer);
      if (!noteDirty) return;
      noteDirty = false;
      att.notes = packStrokes(notes.visible());
      DB.put('attempts', att).catch(e => { console.error(e); toast('書き込みの保存に失敗しました'); });
    };
    const notes = createInk(view, 3, INK_NOTE, Math.max(crop.w, crop.h) / 260, {
      initial: att.notes || [], mode: () => noteMode, penV: () => penV, eraseV: () => eraseV,
      onChange: () => { noteDirty = true; clearTimeout(noteTimer); noteTimer = setTimeout(flushNotes, 500); refreshNotes(); },
    });
    view.tool = notes.tool;
    onLeave(flushNotes);

    let mode = 'mine';          // mine | over | orig
    let inkColor = INK, inkAlpha = 0.85;
    let blink = 0, blinkOn = false;
    onLeave(() => clearInterval(blink));

    view.onRender = () => {
      const [c0, c1, c2] = view.ctxs;
      view.clear(c0); view.setTransform(c0);
      c0.imageSmoothingQuality = 'high';
      c0.fillStyle = '#fff'; c0.fillRect(crop.x, crop.y, crop.w, crop.h);
      c0.drawImage(img, crop.x, crop.y, crop.w, crop.h, crop.x, crop.y, crop.w, crop.h);
      view.clear(c1); view.setTransform(c1);
      c1.imageSmoothingQuality = 'high';
      c1.drawImage(masked, crop.x, crop.y, crop.w, crop.h);
      view.clear(c2); view.setTransform(c2);
      for (const s of att.strokes) drawStroke(c2, s, inkColor, 0);
      notes.render();
    };
    const nUndo = h('button', { class: 'btn', onclick: notes.undo }, '↶ 戻す');
    const nRedo = h('button', { class: 'btn', onclick: notes.redo }, '↷ やり直す');
    const nClear = h('button', { class: 'btn', onclick: notes.clear }, '書き込みを全部消す');
    function refreshNotes() {
      nUndo.disabled = !notes.canUndo(); nRedo.disabled = !notes.canRedo(); nClear.disabled = !notes.visible().length;
    }
    const nSize = h('input', { type: 'range', min: '1', max: '10', step: '1', value: String(penV) });
    nSize.addEventListener('input', () => {
      if (noteMode === 'erase') { eraseV = +nSize.value; Settings.set('eraseSize', eraseV); }
      else { penV = +nSize.value; Settings.set('penSize', penV); }
    });
    const nModeSeg = seg([['pen', 'ペン'], ['erase', '消しゴム']], noteMode, v => { noteMode = v; nSize.value = String(v === 'erase' ? eraseV : penV); });
    const nShow = h('button', { class: 'btn on', onclick: () => {
      const on = !nShow.classList.contains('on');
      nShow.classList.toggle('on', on); view.layers[3].style.opacity = on ? '1' : '0';
    } }, '書き込みを表示');
    const fingerBtn = h('button', { class: 'btn' + (Settings.get('fingerDraw', false) ? ' on' : ''), onclick: () => {
      const v = !Settings.get('fingerDraw', false); Settings.set('fingerDraw', v); fingerBtn.classList.toggle('on', v);
    } }, '指で描く');
    refreshNotes();
    function apply(m) {
      const showMine = m === 'mine';
      view.layers[1].style.opacity = showMine ? '1' : '0';
      view.layers[2].style.opacity = m === 'orig' ? '0' : (m === 'over' ? String(inkAlpha) : '1');
      const col = m === 'over' ? INK_OVERLAY : INK;
      if (col !== inkColor) { inkColor = col; view.invalidate(); }
    }
    const alpha = h('input', { type: 'range', min: '10', max: '100', step: '5', value: String(inkAlpha * 100) });
    alpha.addEventListener('input', () => { inkAlpha = +alpha.value / 100; if (mode === 'over' && !blink) apply('over'); });
    const alphaWrap = h('label', { class: 'rangewrap' }, '線の濃さ', alpha);
    const stopBlink = () => { clearInterval(blink); blink = 0; blinkBtn.classList.remove('on'); };
    const modeSeg = seg([['mine', '自分の絵'], ['over', '重ねる'], ['orig', '元の絵']], mode, v => {
      stopBlink(); mode = v; alphaWrap.classList.toggle('hidden', v !== 'over'); apply(v);
    });
    const blinkBtn = h('button', { class: 'btn', onclick: () => {
      if (blink) { stopBlink(); apply(mode); return; }
      blinkBtn.classList.add('on'); blinkOn = false;
      const tick = () => { blinkOn = !blinkOn; apply(blinkOn ? 'orig' : 'mine'); };
      tick(); blink = setInterval(tick, 650);
    } }, '交互に表示');
    const flipBtn = h('button', { class: 'btn', onclick: () => { view.flip(); flipBtn.classList.toggle('on', view.f < 0); } }, '左右反転');
    alphaWrap.classList.add('hidden');
    apply(mode);

    // ズレの記録
    const tags = new Set(att.tags || []);
    const saveTags = () => { att.tags = [...tags]; DB.put('attempts', att).catch(e => { console.error(e); toast('記録の保存に失敗しました'); }); };
    const chip = (id, label, good) => {
      const b = h('button', { class: 'chip' + (good ? ' good' : '') + (tags.has(id) ? ' on' : ''), onclick: () => {
        if (tags.has(id)) tags.delete(id); else tags.add(id);
        b.classList.toggle('on', tags.has(id)); saveTags();
      } }, label);
      return b;
    };
    const tagPanel = h('div', { class: 'tagpanel' },
      h('div', { class: 'title' }, '元の絵と比べて、自分の線はどうズレていましたか？（いくつでも）'),
      h('div', { class: 'taggroups' },
        TAG_GROUPS.map(g => h('div', { class: 'taggroup' }, h('span', null, g.name), g.tags.map(([id, t]) => chip(id, t, false)))),
        h('div', { class: 'taggroup' }, chip(GOOD_TAG[0], GOOD_TAG[1], true))));

    const next = async () => {
      const subs = (await DB.all('subjects')).filter(s => stageOK(s, att.stage));
      const others = subs.filter(s => s.id !== att.subjectId);
      const pool = others.length ? others : subs;
      if (!pool.length) { toast('練習できるお題がありません'); return; }
      go(practiceScreen, pool[Math.floor(Math.random() * pool.length)].id, att.stage);
    };
    // 段階1のときだけ、いま隠していたのと反対側の目で練習する選択肢を出す
    let otherEye = null;
    if (att.stage === 1 && att.hidden.length === 1) {
      const o = att.hidden[0] === 'eyeL' ? 'eyeR' : 'eyeL';
      if (subj && subj.regions && subj.regions[o]) otherEye = o;
    }
    const remove = async () => {
      if (!confirm('この記録を削除します。よろしいですか？')) return;
      noteDirty = false; clearTimeout(noteTimer);
      await DB.del('attempts', att.id);
      go(detailScreen, att.subjectId);
    };

    app.append(
      h('div', { class: 'bar' },
        h('button', { class: 'btn', onclick: () => go(detailScreen, att.subjectId) }, '← お題へ'),
        h('h1', null, '答え合わせ'),
        modeSeg, blinkBtn, alphaWrap, flipBtn,
        h('div', { class: 'spacer' }),
        h('span', { class: 'hint' }, STAGES[att.stage].name + '・' + fmtDate(att.createdAt))),
      h('div', { class: 'bar' },
        h('span', { class: 'hint' }, '書き込み（青）'),
        nModeSeg,
        h('label', { class: 'rangewrap' }, '太さ', nSize),
        h('div', { class: 'sep' }),
        nUndo, nRedo, nClear,
        h('div', { class: 'sep' }),
        nShow, fingerBtn),
      host, tagPanel,
      h('div', { class: 'bar bottom' },
        !fresh && h('button', { class: 'btn danger', onclick: remove }, 'この記録を削除'),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => go(practiceScreen, att.subjectId, att.stage, att.hidden) }, '同じお題をもう一度'),
        otherEye && h('button', { class: 'btn', onclick: () => go(practiceScreen, att.subjectId, 1, [otherEye]) }, '逆の目で練習'),
        h('button', { class: 'btn primary', onclick: next }, '次のお題 →')));
  }

  // ============================================================
  // 傾向
  // ============================================================
  async function statsScreen() {
    const atts = await DB.all('attempts');
    atts.sort((a, b) => a.createdAt - b.createdAt);
    const tagged = atts.filter(a => a.tags && a.tags.length);

    const section = (title, list) => {
      const box = h('div', null, h('h2', null, title + '（記録あり ' + list.length + ' 回）'));
      if (!list.length) { box.append(h('p', { class: 'note' }, 'まだ記録がありません。')); return box; }
      const cnt = {};
      list.forEach(a => a.tags.forEach(t => { cnt[t] = (cnt[t] || 0) + 1; }));
      const rows = Object.keys(TAG_LABEL).map(id => [id, cnt[id] || 0]).filter(r => r[1] > 0).sort((a, b) => b[1] - a[1]);
      for (const [id, c] of rows) {
        const pct = Math.round(c / list.length * 100);
        box.append(h('div', { class: 'statrow' },
          h('div', null, TAG_LABEL[id]),
          h('div', { class: 'track' }, h('div', { class: 'fill' + (id === GOOD_TAG[0] ? ' good' : ''), style: 'width:' + pct + '%' })),
          h('div', { class: 'num' }, c + '回（' + pct + '%）')));
      }
      return box;
    };

    const page = h('div', { class: 'page' }, h('div', { class: 'stat' },
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('b', null, atts.length), h('span', null, '練習した回数')),
        [1, 2, 3].map(s => h('div', { class: 'kpi' }, h('b', null, atts.filter(a => a.stage === s).length), h('span', null, STAGES[s].name)))),
      h('p', { class: 'note' }, '答え合わせで記録したズレの集計です。割合が高いものが、いまの自分のくせです。'),
      section('直近20回', tagged.slice(-20)),
      section('これまで全部', tagged)));
    app.append(
      h('div', { class: 'bar' },
        h('button', { class: 'btn', onclick: () => go(homeScreen) }, '← ホーム'),
        h('h1', null, '傾向')),
      page);
  }

  // ============================================================
  // 起動
  // ============================================================
  document.addEventListener('gesturestart', e => e.preventDefault());
  document.addEventListener('dblclick', e => e.preventDefault());
  window.EyeDrill = { DB, go, homeScreen, setupScreen, detailScreen, practiceScreen, reviewScreen, statsScreen, importFile, buildMasked, loadImage };

  DB.open().then(() => {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(e => console.warn(e));
    }
    return go(homeScreen);
  }).catch(err => {
    app.replaceChildren(h('div', { class: 'page' }, h('p', null, '保存領域を開けませんでした：' + (err && err.message ? err.message : err)),
      h('p', { class: 'note' }, 'プライベートブラウズでは使えないことがあります。通常のタブで開いてください。')));
  });
})();
