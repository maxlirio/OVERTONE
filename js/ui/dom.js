// Small DOM helpers shared by every screen. No framework.

// On a Mac the command key is ⌘; everywhere else the same shortcuts are on Ctrl.
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
// Key names as this computer's keyboard prints them: ⌘⇧A on a Mac, Ctrl+Shift+A elsewhere.
export function keyText(s) {
  if (IS_MAC || typeof s !== 'string' || !/[⌘⌥⇧⌃]|Finder/.test(s)) return s;
  return s.replace(/[⌘⌃]/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/⇧/g, 'Shift+').replace(/Show (\w+ )?in Finder/g, 'Show $1in folder').replace(/Finder/g, 'the file browser');
}

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = keyText(v);
    else if (k === 'title') el.title = keyText(v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(3)) if (kid != null && kid !== false) el.append(typeof kid === 'string' ? keyText(kid) : kid);
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Size a canvas for the screen's pixel density. Returns { ctx, w, h } in CSS px.
export function fit(canvas, heightPx) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(10, Math.round(canvas.clientWidth));
  const hh = Math.max(10, Math.round(heightPx != null ? heightPx : canvas.clientHeight));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hh * dpr);
    if (heightPx != null) canvas.style.height = hh + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h: hh };
}

const round = (v, step) => (step ? Math.round(v / step) * step : v);

export function fmtNum(v, digits = 2) {
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(Math.min(digits, 1));
  return v.toFixed(digits);
}

// A labelled slider. opts: label, min, max, step, log, value, def, fmt, onInput, narrow, title
// Double-click returns it to `def`. Returns { el, set(v), get() }.
export function knob(opts) {
  const { min, max, step = 0, log = false, fmt = (v) => fmtNum(v), def } = opts;
  const R = 1000;
  const toPos = (v) => {
    v = Math.min(max, Math.max(min, v));
    if (log) return (Math.log(v / min) / Math.log(max / min)) * R;
    return ((v - min) / (max - min)) * R;
  };
  const fromPos = (p) => {
    const x = p / R;
    const v = log ? min * Math.pow(max / min, x) : min + (max - min) * x;
    return Math.min(max, Math.max(min, round(v, step)));
  };
  let value = opts.value;
  const input = h('input', { type: 'range', min: 0, max: R, step: 1, value: toPos(value) });
  const val = h('span', { class: 'val', text: fmt(value) });
  const fire = (v, done) => {
    value = v;
    val.textContent = fmt(v);
    if (opts.onInput) opts.onInput(v, done);
  };
  input.addEventListener('input', () => fire(fromPos(+input.value), false));
  input.addEventListener('change', () => {
    fire(fromPos(+input.value), true);
    input.blur(); // hand the keyboard back to the shortcuts
  });
  input.addEventListener('dblclick', () => {
    if (def == null) return;
    input.value = toPos(def);
    fire(def, true);
  });
  const el = h('div', { class: 'knob' + (opts.narrow ? ' narrow' : ''), title: opts.title }, h('label', { text: opts.label }), input, val);
  return {
    el,
    get: () => value,
    set(v) {
      value = v;
      input.value = toPos(v);
      val.textContent = fmt(v);
    },
  };
}

export function button(label, onClick, opts = {}) {
  const b = h('button', { class: 'btn ' + (opts.class || ''), title: opts.title, onClick: (e) => {
    onClick(e);
    b.blur();
  } }, label, opts.key ? h('span', { class: 'key', text: opts.key }) : null);
  if (opts.on) b.classList.add('on');
  return b;
}

export function select(options, value, onChange, opts = {}) {
  const s = h('select', { title: opts.title, onChange: () => {
    onChange(s.value);
    s.blur();
  } }, options.map((o) => {
    const [v, label] = Array.isArray(o) ? o : [o, o];
    return h('option', { value: String(v), text: String(label) });
  }));
  s.value = String(value);
  return s;
}

export function check(label, value, onChange) {
  const c = h('input', { type: 'checkbox', checked: !!value, onChange: () => {
    onChange(c.checked);
    c.blur();
  } });
  return h('label', { class: 'check' }, c, label);
}

let toastEl = null, toastTimer = null;
export function toast(text) {
  if (!text) return;
  if (!toastEl) {
    toastEl = h('div', { class: 'toast' });
    document.body.append(toastEl);
  }
  toastEl.textContent = text;
  toastEl.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.style.opacity = '0'), 1400);
}

// Pop-up menu at an element or point. items: { label, key, run, off } | '-' | { head }
export function menu(anchor, items) {
  closeMenus();
  const m = h('div', { class: 'menu' });
  for (const it of items) {
    if (it === '-') m.append(h('hr'));
    else if (it.head) m.append(h('div', { class: 'head', text: it.head }));
    else
      m.append(
        h('div', { class: 'item' + (it.off ? ' off' : ''), onClick: () => {
          closeMenus();
          it.run();
        } }, h('span', { text: it.label }), it.key ? h('span', { class: 'key', text: it.key }) : null)
      );
  }
  document.body.append(m);
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y, top: anchor.y };
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(4, Math.min(innerWidth - mw - 4, r.left)) + 'px';
  m.style.top = (r.bottom + mh + 4 > innerHeight ? Math.max(4, r.top - mh - 2) : r.bottom + 2) + 'px';
  setTimeout(() => addEventListener('pointerdown', outside, true));
  return m;
}
function outside(e) {
  if (!e.target.closest('.menu')) closeMenus();
}
export function closeMenus() {
  removeEventListener('pointerdown', outside, true);
  for (const m of document.querySelectorAll('.menu')) m.remove();
}

// Modal dialog. build(close) returns the body element(s). Resolves with whatever
// close(value) is given; Escape or a click outside resolves null.
export function dialog(title, build, opts = {}) {
  return new Promise((resolve) => {
    const close = (v = null) => {
      scrim.remove();
      removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      }
    };
    const box = h('div', { class: 'dialog' + (opts.wide ? ' wide' : '') }, h('h2', { text: title }));
    const scrim = h('div', { class: 'scrim', onPointerdown: (e) => e.target === scrim && close(null) }, box);
    box.append(...[build(close)].flat());
    document.body.append(scrim);
    addEventListener('keydown', onKey, true);
    const first = box.querySelector('input, select, button.primary');
    if (first) {
      first.focus();
      if (first.select) first.select();
    }
  });
}

export function ask(title, value = '', okLabel = 'OK') {
  return dialog(title, (close) => {
    const input = h('input', { type: 'text', value, onKeydown: (e) => {
      if (e.key === 'Enter') close(input.value.trim());
      e.stopPropagation();
      if (e.key === 'Escape') close(null);
    } });
    return [input, h('div', { class: 'foot' }, button('Cancel', () => close(null)), button(okLabel, () => close(input.value.trim()), { class: 'on primary' }))];
  });
}

export function confirmBox(title, text, okLabel = 'OK') {
  return dialog(title, (close) => [
    h('div', { class: 'dim', text }),
    h('div', { class: 'foot' }, button('Cancel', () => close(false)), button(okLabel, () => close(true), { class: 'on primary' })),
  ]);
}

export function typing(e) {
  const t = e.target;
  if (!t || !t.tagName) return false;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  return t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox';
}
