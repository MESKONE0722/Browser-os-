/**
 * TidalOS — Window Manager
 * ========================
 * ES module. Owns window chrome, dragging, resizing, stacking and state.
 * It does NOT own visual styling: the Design agent's stylesheet must style
 * the classes below. Inline styles are used only for left/top/width/height,
 * z-index, and `display:none` is avoided in favour of the `hidden` property.
 *
 * API
 * ---
 *   import { WindowManager } from './window-manager.js';
 *
 *   const wm = new WindowManager(desktopEl, {
 *     onFocus(win)        {},  // a window became the active window
 *     onClose(win)        {},  // a window was closed (already removed)
 *     onMinimize(win)     {},  // a window was minimized (hidden)
 *     onStateChange(list) {},  // any open/close/minimize/restore/focus/
 *                              // maximize/title change; list === wm.list()
 *   });
 *
 *   const win = wm.open({
 *     id,                 // string, required for singleton behaviour;
 *                         // auto-generated ("win-1", ...) when omitted
 *     title,              // string shown in the titlebar
 *     icon,               // emoji/text, or an SVG markup string ("<svg…>")
 *     contentEl,          // HTMLElement appended into win.bodyEl
 *                         // (a string is also accepted and set as HTML)
 *     width, height,      // px; defaults 640×440, clamped to the desktop
 *     x, y,               // px; default: cascade from the top-left
 *     resizable = true,   // false hides resize handles + maximize button
 *     singleton = true,   // true: re-opening the same id focuses/restores
 *                         // the existing window and returns it unchanged
 *                         // (new contentEl/title are ignored)
 *   });
 *
 *   win = { id, el, bodyEl, title, icon, minimized, maximized, focused,
 *           focus(), close(), minimize(), restore(), maximizeToggle(),
 *           setTitle(t), setIcon(icon) }
 *
 *   wm.list()      -> [{ id, title, icon, minimized, maximized, focused }]
 *                     in stacking order (last = topmost). For the taskbar.
 *   wm.get(id)     -> win | undefined
 *   wm.focus(id) / wm.close(id) / wm.minimize(id) / wm.restore(id)
 *   wm.destroy()   -> remove global listeners and all windows
 *
 * Behaviour
 * ---------
 * - Drag by titlebar (Pointer Events: mouse + touch + pen), kept inside
 *   the desktop (titlebar always reachable). Dragging a maximized window
 *   restores it and keeps it under the pointer.
 * - Drag to the top edge (<= 4px) shows a snap preview; releasing there
 *   maximizes the window.
 * - Resize from all 8 edges/corners (E, S, SE included) when resizable.
 * - Double-click titlebar toggles maximize. Minimize hides the window
 *   (taskbar restores it via win.restore() / wm.restore(id)).
 * - Clicking/tapping anywhere in a window focuses it (z-index stacking,
 *   most-recently-used order). Alt+Tab / Alt+Shift+Tab cycles windows.
 *   Esc deliberately does nothing.
 *
 * Required CSS classes (Design agent)
 * -----------------------------------
 * Structure created per window:
 *
 *   <section class="tos-win [tos-win--active|tos-win--inactive]
 *                         [tos-win--maximized] [tos-win--minimized]
 *                         [tos-win--resizable] [tos-win--dragging]
 *                         [tos-win--resizing] [tos-win--opening]"
 *            data-window-id="…">
 *     <header class="tos-titlebar">
 *       <span class="tos-win-icon">…emoji or <svg>…</span>
 *       <span class="tos-win-title">Title</span>
 *       <div class="tos-win-controls">
 *         <button class="tos-win-btn tos-win-btn--minimize"
 *                 aria-label="Minimize">−</button>
 *         <button class="tos-win-btn tos-win-btn--maximize"
 *                 aria-label="Maximize">▢</button>   (glyph becomes ❐
 *                                                      when maximized)
 *         <button class="tos-win-btn tos-win-btn--close"
 *                 aria-label="Close">✕</button>
 *       </div>
 *     </header>
 *     <div class="tos-win-body">…contentEl…</div>
 *     <div class="tos-resize-handle tos-resize-handle--n"></div>
 *     … --s --e --w --ne --nw --se --sw …
 *   </section>
 *   <div class="tos-snap-preview"></div>  (direct child of desktop,
 *                                          shown while snapping to top)
 *
 * CSS expectations:
 * - .tos-win          { position:absolute; display:flex; flex-direction:column;
 *                       overflow:hidden; }  (left/top/width/height/z-index inline)
 * - .tos-win[hidden]  { display:none; }    (minimized windows)
 * - .tos-win-body     { flex:1; min-height:0; overflow:auto; position:relative; }
 * - .tos-titlebar     { display:flex; align-items:center; touch-action:none;
 *                       user-select:none; cursor:grab; flex:none; }
 * - .tos-win--dragging .tos-titlebar { cursor:grabbing; }
 * - .tos-win-title    { flex:1; min-width:0; overflow:hidden;
 *                       text-overflow:ellipsis; white-space:nowrap; }
 * - .tos-win-icon svg { width:1em; height:1em; display:block; }
 * - .tos-win-controls { display:flex; flex:none; }
 * - .tos-resize-handle{ position:absolute; touch-action:none; z-index:5; }
 *     --n  { top:0;    left:8px;  right:8px;  height:6px; cursor:ns-resize; }
 *     --s  { bottom:0; left:8px;  right:8px;  height:6px; cursor:ns-resize; }
 *     --e  { right:0;  top:8px;   bottom:8px; width:6px;  cursor:ew-resize; }
 *     --w  { left:0;   top:8px;   bottom:8px; width:6px;  cursor:ew-resize; }
 *     --ne { top:0;    right:0;  width:14px; height:14px; cursor:nesw-resize; }
 *     --nw { top:0;    left:0;   width:14px; height:14px; cursor:nwse-resize; }
 *     --se { bottom:0; right:0;  width:14px; height:14px; cursor:nwse-resize; }
 *     --sw { bottom:0; left:0;   width:14px; height:14px; cursor:nesw-resize; }
 * - .tos-win--maximized .tos-resize-handle { display:none; }
 * - .tos-snap-preview { position:absolute; pointer-events:none; z-index:9998; }
 *                       (left/top/width/height set inline while visible;
 *                        `hidden` property toggles visibility)
 * - .tos-win--active / --inactive: focused vs unfocused chrome (titlebar
 *   colour, shadow, opacity, …). --opening is present for ~300ms after
 *   open for an entry animation. --dragging / --resizing while interacting.
 *
 * The desktop element should be position:relative (or otherwise the
 * containing block) with overflow:hidden; windows are positioned in px
 * relative to it.
 */

const MIN_WIDTH = 240;
const MIN_HEIGHT = 160;
const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 440;
const CASCADE_STEP = 28;
const CASCADE_ORIGIN = 24;
const SNAP_EDGE_PX = 4; // pointer within this many px of the top => snap
const TITLEBAR_KEEP_PX = 48; // px of titlebar kept reachable horizontally

let autoIdCounter = 0;

function isSvgString(icon) {
  return typeof icon === 'string' && icon.trimStart().startsWith('<');
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export class WindowManager {
  /**
   * @param {HTMLElement} desktopEl element windows live inside
   * @param {{onFocus?:Function,onClose?:Function,onMinimize?:Function,
   *          onStateChange?:Function}} [opts]
   */
  constructor(desktopEl, opts = {}) {
    if (!desktopEl || typeof desktopEl.appendChild !== 'function') {
      throw new TypeError('WindowManager: desktopEl must be an HTMLElement');
    }
    this.desktopEl = desktopEl;
    this.onFocus = typeof opts.onFocus === 'function' ? opts.onFocus : null;
    this.onClose = typeof opts.onClose === 'function' ? opts.onClose : null;
    this.onMinimize =
      typeof opts.onMinimize === 'function' ? opts.onMinimize : null;
    this.onStateChange =
      typeof opts.onStateChange === 'function' ? opts.onStateChange : null;

    /** @type {Map<string, object>} id -> internal record */
    this._records = new Map();
    /** @type {string[]} ids in stacking order, last = topmost */
    this._stack = [];
    this._zCounter = 10;
    this._cascadeCount = 0;
    this._activeId = null;

    this._snapPreview = document.createElement('div');
    this._snapPreview.className = 'tos-snap-preview';
    this._snapPreview.hidden = true;
    this.desktopEl.appendChild(this._snapPreview);

    this._onKeyDown = (event) => this._handleKeyDown(event);
    document.addEventListener('keydown', this._onKeyDown);

    // Keep windows reachable when the desktop itself shrinks.
    this._resizeObserver = null;
    if (typeof ResizeObserver === 'function') {
      this._resizeObserver = new ResizeObserver(() => this._clampAll());
      this._resizeObserver.observe(this.desktopEl);
    }
  }

  // ------------------------------------------------------------------ API

  open(options = {}) {
    const {
      title = 'Untitled',
      icon = '',
      contentEl = null,
      resizable = true,
      singleton = true,
    } = options;
    const id = options.id != null ? String(options.id) : `win-${++autoIdCounter}`;

    if (singleton && this._records.has(id)) {
      const existing = this._records.get(id).win;
      existing.restore(); // un-minimize if needed, then focus
      return existing;
    }
    // Non-singleton duplicate id: make the new one addressable separately.
    const uniqueId = this._records.has(id) ? `${id}-${++autoIdCounter}` : id;

    const { width: dw, height: dh } = this._desktopSize();
    const width = clamp(
      Math.round(options.width ?? DEFAULT_WIDTH),
      Math.min(MIN_WIDTH, dw),
      dw,
    );
    const height = clamp(
      Math.round(options.height ?? DEFAULT_HEIGHT),
      Math.min(MIN_HEIGHT, dh),
      dh,
    );

    let x = options.x;
    let y = options.y;
    if (x == null || y == null) {
      const cascade = this._cascadePosition(width, height);
      x = x ?? cascade.x;
      y = y ?? cascade.y;
    }
    const rect = this._clampRect({ x, y, width, height });

    const record = {
      id: uniqueId,
      title: String(title),
      icon,
      resizable: Boolean(resizable),
      minimized: false,
      maximized: false,
      rect, // current geometry (pre-maximize geometry kept in prevRect)
      prevRect: null,
      el: null,
      bodyEl: null,
      titleEl: null,
      iconEl: null,
      maximizeBtn: null,
      win: null,
      onCloseHook: typeof options.onClose === 'function' ? options.onClose : null,
    };

    record.el = this._buildElement(record, contentEl);
    this._applyRect(record);
    this.desktopEl.appendChild(record.el);
    this._records.set(uniqueId, record);
    this._stack.push(uniqueId);

    record.win = this._makeWin(record);

    // Entry-animation hook; removed shortly after regardless of CSS.
    record.el.classList.add('tos-win--opening');
    setTimeout(() => record.el.classList.remove('tos-win--opening'), 320);

    this._focusRecord(record, { silent: true });
    this._emitState();
    if (this.onFocus) this.onFocus(record.win);
    return record.win;
  }

  list() {
    return this._stack
      .map((id) => this._records.get(id))
      .filter(Boolean)
      .map((r) => ({
        id: r.id,
        title: r.title,
        icon: r.icon,
        minimized: r.minimized,
        maximized: r.maximized,
        focused: r.id === this._activeId && !r.minimized,
      }));
  }

  get(id) {
    const record = this._records.get(String(id));
    return record ? record.win : undefined;
  }

  focus(id) {
    const win = this.get(id);
    if (win) win.focus();
    return win;
  }

  close(id) {
    const win = this.get(id);
    if (win) win.close();
    return win;
  }

  minimize(id) {
    const win = this.get(id);
    if (win) win.minimize();
    return win;
  }

  restore(id) {
    const win = this.get(id);
    if (win) win.restore();
    return win;
  }

  destroy() {
    document.removeEventListener('keydown', this._onKeyDown);
    if (this._resizeObserver) this._resizeObserver.disconnect();
    for (const record of this._records.values()) record.el.remove();
    this._records.clear();
    this._stack = [];
    this._activeId = null;
    this._snapPreview.remove();
  }

  // ------------------------------------------------------------- building

  _buildElement(record, contentEl) {
    const el = document.createElement('section');
    el.className = 'tos-win tos-win--inactive';
    if (record.resizable) el.classList.add('tos-win--resizable');
    el.dataset.windowId = record.id;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', record.title);

    const titlebar = document.createElement('header');
    titlebar.className = 'tos-titlebar';

    const iconEl = document.createElement('span');
    iconEl.className = 'tos-win-icon';
    iconEl.setAttribute('aria-hidden', 'true');
    this._renderIcon(iconEl, record.icon);

    const titleEl = document.createElement('span');
    titleEl.className = 'tos-win-title';
    titleEl.textContent = record.title;

    const controls = document.createElement('div');
    controls.className = 'tos-win-controls';

    const minimizeBtn = this._makeButton(
      'tos-win-btn--minimize',
      'Minimize',
      '−',
      () => record.win.minimize(),
    );
    const maximizeBtn = this._makeButton(
      'tos-win-btn--maximize',
      'Maximize',
      '▢',
      () => record.win.maximizeToggle(),
    );
    const closeBtn = this._makeButton(
      'tos-win-btn--close',
      'Close',
      '✕',
      () => record.win.close(),
    );
    if (!record.resizable) maximizeBtn.hidden = true;
    controls.append(minimizeBtn, maximizeBtn, closeBtn);

    titlebar.append(iconEl, titleEl, controls);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'tos-win-body';
    if (contentEl != null) {
      if (typeof contentEl === 'string') bodyEl.innerHTML = contentEl;
      else bodyEl.appendChild(contentEl);
    }

    el.append(titlebar, bodyEl);

    if (record.resizable) {
      for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
        const handle = document.createElement('div');
        handle.className = `tos-resize-handle tos-resize-handle--${dir}`;
        handle.dataset.dir = dir;
        handle.setAttribute('aria-hidden', 'true');
        handle.addEventListener('pointerdown', (event) =>
          this._startResize(event, record, dir),
        );
        el.appendChild(handle);
      }
    }

    record.bodyEl = bodyEl;
    record.titleEl = titleEl;
    record.iconEl = iconEl;
    record.maximizeBtn = maximizeBtn;

    // Focus on any press inside the window (capture so app content that
    // stops propagation still focuses the window).
    el.addEventListener(
      'pointerdown',
      () => this._focusRecord(record),
      { capture: true },
    );
    titlebar.addEventListener('pointerdown', (event) =>
      this._startDrag(event, record),
    );
    titlebar.addEventListener('dblclick', (event) => {
      if (event.target.closest('.tos-win-btn')) return;
      if (record.resizable) record.win.maximizeToggle();
    });

    return el;
  }

  _makeButton(modifierClass, label, glyph, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tos-win-btn ${modifierClass}`;
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.textContent = glyph;
    // Pressing a control must not start a titlebar drag.
    btn.addEventListener('pointerdown', (event) => event.stopPropagation());
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    return btn;
  }

  _renderIcon(iconEl, icon) {
    if (isSvgString(icon)) iconEl.innerHTML = icon;
    else iconEl.textContent = icon == null ? '' : String(icon);
    iconEl.hidden = !icon;
  }

  _makeWin(record) {
    const wm = this;
    const win = {
      id: record.id,
      el: record.el,
      bodyEl: record.bodyEl,
      get title() {
        return record.title;
      },
      get icon() {
        return record.icon;
      },
      get minimized() {
        return record.minimized;
      },
      get maximized() {
        return record.maximized;
      },
      get focused() {
        return wm._activeId === record.id && !record.minimized;
      },
      focus() {
        wm._focusRecord(record);
      },
      close() {
        wm._closeRecord(record);
      },
      minimize() {
        wm._minimizeRecord(record);
      },
      restore() {
        wm._restoreRecord(record);
      },
      maximizeToggle() {
        wm._maximizeToggleRecord(record);
      },
      setTitle(t) {
        record.title = String(t);
        record.titleEl.textContent = record.title;
        record.el.setAttribute('aria-label', record.title);
        wm._emitState();
      },
      setIcon(icon) {
        record.icon = icon;
        wm._renderIcon(record.iconEl, icon);
        wm._emitState();
      },
    };
    return win;
  }

  // ------------------------------------------------------------ lifecycle

  _focusRecord(record, { silent = false } = {}) {
    if (!this._records.has(record.id) || record.minimized) return;
    const alreadyActive = this._activeId === record.id;
    this._activeId = record.id;

    // Move to top of stack + fresh z-index.
    this._stack = this._stack.filter((id) => id !== record.id);
    this._stack.push(record.id);
    record.el.style.zIndex = String(++this._zCounter);

    for (const r of this._records.values()) {
      const active = r.id === record.id;
      r.el.classList.toggle('tos-win--active', active);
      r.el.classList.toggle('tos-win--inactive', !active);
    }

    if (!alreadyActive && !silent) {
      if (this.onFocus) this.onFocus(record.win);
      this._emitState();
    }
  }

  _closeRecord(record, force = false) {
    if (!this._records.has(record.id)) return;
    // Per-window onClose hook (Leader integration fix): may veto by returning false
    // (e.g. Editor unsaved changes). Cleanup hooks run here too.
    if (!force && record.onCloseHook) {
      let verdict;
      try { verdict = record.onCloseHook(record.win); } catch (e) { console.error('[TidalOS] onClose hook failed', e); }
      if (verdict === false) return;
    }
    const wasActive = this._activeId === record.id;
    this._records.delete(record.id);
    this._stack = this._stack.filter((id) => id !== record.id);
    record.el.remove();
    if (wasActive) {
      this._activeId = null;
      this._focusTopmost();
    }
    if (this.onClose) this.onClose(record.win);
    this._emitState();
  }

  _minimizeRecord(record) {
    if (!this._records.has(record.id) || record.minimized) return;
    record.minimized = true;
    record.el.hidden = true;
    record.el.classList.add('tos-win--minimized');
    record.el.classList.remove('tos-win--active');
    record.el.classList.add('tos-win--inactive');
    if (this._activeId === record.id) {
      this._activeId = null;
      this._focusTopmost();
    }
    if (this.onMinimize) this.onMinimize(record.win);
    this._emitState();
  }

  _restoreRecord(record) {
    if (!this._records.has(record.id)) return;
    if (record.minimized) {
      record.minimized = false;
      record.el.hidden = false;
      record.el.classList.remove('tos-win--minimized');
      if (record.maximized) {
        this._applyMaximizedRect(record);
      } else {
        record.rect = this._clampRect(record.rect);
        this._applyRect(record);
      }
    }
    this._focusRecord(record);
    this._emitState();
  }

  _maximizeToggleRecord(record) {
    if (!this._records.has(record.id) || !record.resizable) return;
    if (record.minimized) this._restoreRecord(record);

    if (record.maximized) {
      record.maximized = false;
      record.el.classList.remove('tos-win--maximized');
      record.rect = this._clampRect(record.prevRect ?? record.rect);
      record.prevRect = null;
      this._applyRect(record);
    } else {
      record.prevRect = { ...record.rect };
      record.maximized = true;
      record.el.classList.add('tos-win--maximized');
      this._applyMaximizedRect(record);
    }
    this._updateMaximizeButton(record);
    this._focusRecord(record);
    this._emitState();
  }

  _updateMaximizeButton(record) {
    const label = record.maximized ? 'Restore' : 'Maximize';
    record.maximizeBtn.textContent = record.maximized ? '❐' : '▢';
    record.maximizeBtn.setAttribute('aria-label', label);
    record.maximizeBtn.title = label;
  }

  _focusTopmost() {
    for (let i = this._stack.length - 1; i >= 0; i--) {
      const record = this._records.get(this._stack[i]);
      if (record && !record.minimized) {
        this._focusRecord(record);
        return;
      }
    }
  }

  _emitState() {
    if (this.onStateChange) this.onStateChange(this.list());
  }

  // -------------------------------------------------------------- geometry

  _desktopSize() {
    return {
      width: this.desktopEl.clientWidth || window.innerWidth,
      height: this.desktopEl.clientHeight || window.innerHeight,
    };
  }

  _cascadePosition(width, height) {
    const { width: dw, height: dh } = this._desktopSize();
    const maxSteps = Math.max(
      1,
      Math.floor(
        Math.min(dw - width - CASCADE_ORIGIN, dh - height - CASCADE_ORIGIN) /
          CASCADE_STEP,
      ) + 1,
    );
    const step = this._cascadeCount % maxSteps;
    this._cascadeCount += 1;
    return {
      x: CASCADE_ORIGIN + step * CASCADE_STEP,
      y: CASCADE_ORIGIN + step * CASCADE_STEP,
    };
  }

  /** Keep the window inside the desktop; titlebar always reachable. */
  _clampRect(rect) {
    const { width: dw, height: dh } = this._desktopSize();
    const width = clamp(Math.round(rect.width), Math.min(MIN_WIDTH, dw), dw);
    const height = clamp(Math.round(rect.height), Math.min(MIN_HEIGHT, dh), dh);
    return {
      width,
      height,
      x: clamp(
        Math.round(rect.x),
        -(width - TITLEBAR_KEEP_PX),
        Math.max(0, dw - TITLEBAR_KEEP_PX),
      ),
      y: clamp(Math.round(rect.y), 0, Math.max(0, dh - TITLEBAR_KEEP_PX)),
    };
  }

  _applyRect(record) {
    const { x, y, width, height } = record.rect;
    record.el.style.left = `${x}px`;
    record.el.style.top = `${y}px`;
    record.el.style.width = `${width}px`;
    record.el.style.height = `${height}px`;
  }

  _applyMaximizedRect(record) {
    const { width, height } = this._desktopSize();
    record.el.style.left = '0px';
    record.el.style.top = '0px';
    record.el.style.width = `${width}px`;
    record.el.style.height = `${height}px`;
  }

  _clampAll() {
    for (const record of this._records.values()) {
      if (record.maximized) this._applyMaximizedRect(record);
      else {
        record.rect = this._clampRect(record.rect);
        this._applyRect(record);
      }
    }
  }

  // ----------------------------------------------------------------- drag

  _startDrag(event, record) {
    if (event.button != null && event.button !== 0) return; // primary only
    if (event.target.closest('.tos-win-btn')) return;
    event.preventDefault();

    const titlebar = event.currentTarget;
    const startX = event.clientX;
    const startY = event.clientY;
    let origin = { ...record.rect };
    let restoredFromMax = false;
    let snapping = false;
    let moved = false;

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 3) return; // click, not a drag
      moved = true;

      // Dragging a maximized window restores it under the pointer.
      if (record.maximized && !restoredFromMax) {
        restoredFromMax = true;
        const { width: dw } = this._desktopSize();
        const ratio = dw > 0 ? moveEvent.clientX / dw : 0.5;
        record.maximized = false;
        record.el.classList.remove('tos-win--maximized');
        record.rect = this._clampRect(record.prevRect ?? record.rect);
        record.prevRect = null;
        record.rect.x = Math.round(moveEvent.clientX - record.rect.width * ratio);
        record.rect.y = 0;
        origin = { ...record.rect };
        this._updateMaximizeButton(record);
        this._applyRect(record);
        this._emitState();
      }
      if (record.maximized) return;

      record.el.classList.add('tos-win--dragging');
      record.rect = this._clampRect({
        ...origin,
        x: origin.x + dx,
        y: origin.y + dy,
      });
      this._applyRect(record);

      // Snap-to-top preview.
      const desktopRect = this.desktopEl.getBoundingClientRect();
      snapping =
        record.resizable &&
        moveEvent.clientY - desktopRect.top <= SNAP_EDGE_PX;
      this._showSnapPreview(snapping);
    };

    const onUp = () => {
      titlebar.removeEventListener('pointermove', onMove);
      titlebar.removeEventListener('pointerup', onUp);
      titlebar.removeEventListener('pointercancel', onUp);
      record.el.classList.remove('tos-win--dragging');
      this._showSnapPreview(false);
      if (snapping && moved && !record.maximized) {
        record.prevRect = { ...record.rect };
        record.maximized = true;
        record.el.classList.add('tos-win--maximized');
        this._applyMaximizedRect(record);
        this._updateMaximizeButton(record);
        this._emitState();
      }
    };

    try {
      titlebar.setPointerCapture(event.pointerId);
    } catch {
      /* capture is best-effort; listeners still work without it */
    }
    titlebar.addEventListener('pointermove', onMove);
    titlebar.addEventListener('pointerup', onUp);
    titlebar.addEventListener('pointercancel', onUp);
  }

  _showSnapPreview(show) {
    if (!show) {
      this._snapPreview.hidden = true;
      return;
    }
    const { width, height } = this._desktopSize();
    const style = this._snapPreview.style;
    style.left = '0px';
    style.top = '0px';
    style.width = `${width}px`;
    style.height = `${height}px`;
    style.zIndex = '9998';
    this._snapPreview.hidden = false;
  }

  // --------------------------------------------------------------- resize

  _startResize(event, record, dir) {
    if (event.button != null && event.button !== 0) return;
    if (record.maximized || record.minimized) return;
    event.preventDefault();
    event.stopPropagation();
    this._focusRecord(record);

    const handle = event.currentTarget;
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...record.rect };
    const { width: dw, height: dh } = this._desktopSize();
    record.el.classList.add('tos-win--resizing');

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      let { x, y, width, height } = origin;

      if (dir.includes('e')) width = origin.width + dx;
      if (dir.includes('s')) height = origin.height + dy;
      if (dir.includes('w')) {
        width = origin.width - dx;
        x = origin.x + dx;
      }
      if (dir.includes('n')) {
        height = origin.height - dy;
        y = origin.y + dy;
      }

      // Minimum size, anchoring the opposite edge for w/n drags.
      if (width < MIN_WIDTH) {
        if (dir.includes('w')) x -= MIN_WIDTH - width;
        width = MIN_WIDTH;
      }
      if (height < MIN_HEIGHT) {
        if (dir.includes('n')) y -= MIN_HEIGHT - height;
        height = MIN_HEIGHT;
      }
      // Stay inside the desktop.
      x = clamp(x, 0, dw - MIN_WIDTH);
      y = clamp(y, 0, dh - MIN_HEIGHT);
      width = Math.min(width, dw - x);
      height = Math.min(height, dh - y);

      record.rect = {
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      };
      this._applyRect(record);
    };

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      record.el.classList.remove('tos-win--resizing');
    };

    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* best-effort */
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }

  // -------------------------------------------------------------- keyboard

  _handleKeyDown(event) {
    // Alt+Tab / Alt+Shift+Tab cycles in most-recently-used order.
    // (Esc intentionally does nothing.)
    if (!event.altKey || event.key !== 'Tab') return;
    const candidates = this._stack
      .map((id) => this._records.get(id))
      .filter((r) => r && !r.minimized);
    if (candidates.length < 2) return;
    event.preventDefault();
    const currentIndex = candidates.findIndex((r) => r.id === this._activeId);
    const step = event.shiftKey ? -1 : 1;
    const next =
      candidates[
        (currentIndex + step + candidates.length) % candidates.length
      ];
    this._focusRecord(next);
  }
}

export default WindowManager;
