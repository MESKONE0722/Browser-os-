/* SolsticeOS — Window Manager (Frontend 1)
 *
 * Classic script, no DOM access at load. Attaches Sol.WM.
 *
 * API
 *   Sol.WM.init(layerEl, { onChange(list), onFocus(handle|null) })
 *   Sol.WM.open({ appId, title, icon, content, width, height, fill,
 *                 onClose, canClose, onFocus, onMinimize, onRestore, onResize })
 *     -> handle { id, appId, title, focused, minimized, maximized, el, bodyEl,
 *                 close(force?) -> Promise<bool>, minimize(), restore(),
 *                 maximizeToggle(), focus(), setTitle(t) }
 *   Sol.WM.list()        -> handles, bottom-to-top z order
 *   Sol.WM.get(appId)    -> topmost handle for appId, or null
 *   Sol.WM.focused()     -> focused handle, or null (Lead owns the Esc stack)
 *   Sol.WM.closeAll(force?) -> Promise<number closed>  (force skips canClose)
 *
 * Notes
 *   - content: Element / DocumentFragment / HTML string. icon: SVG string,
 *     Element, or an icon name resolved through Sol.icon(name, size) if present.
 *   - canClose() may return bool or Promise<bool>; false (or a throw) vetoes.
 *   - onResize(w, h) reports the *body* size, once after open and on every
 *     geometry change that alters it (resize, maximize, snap, sheet switch).
 *   - Geometry is inline (left/top/width/height/z-index); all visual styling
 *     belongs to Designer 1 via .win / .win-titlebar / .win-icon / .win-title /
 *     .win-controls / .win-btn (+ .win-btn-min/-max/-close) / .win-body /
 *     .win-resize (+ .win-resize-<dir>) / .win-snap-preview / .win-drag-shield.
 *     State classes: .focused, .minimized, .maximized, .snapped-left/right,
 *     .win-mobile, .win-fill, .win-dragging, .win-resizing (plus win- aliases).
 *   - Work area: below the topbar (never above y=52) and above the dock when
 *     #dock / #topbar are measurable; falls back to 52 / 0 when they are not.
 *   - <=720px wide: windows become full-width sheets in the work area,
 *     drag/resize/maximize are inert, resize handles are hidden. Crossing
 *     back to desktop restores the pre-sheet rect.
 */
(function (global) {
  'use strict';

  var TOPBAR_MIN = 52;
  var MIN_W = 300;
  var MIN_H = 220;
  var MOBILE_MAX = 720;
  var Z_START = 10;
  var Z_CEIL = 480; /* stay under launcher 500 / topbar+dock 600 (PLAN §8) */
  var SNAP_EDGE = 8; /* px from a screen edge that arms snap while dragging */
  var DRAG_THRESHOLD = 3;

  var layer = null;
  var callbacks = {};
  var wins = []; /* internal records, open order */
  var focusedId = null;
  var zTop = Z_START;
  var idCounter = 0;
  var cascadeCounter = 0;
  var shield = null;
  var snapPreview = null;
  var listeningResize = false;

  /* ------------------------------------------------ helpers */

  function clamp(v, lo, hi) {
    if (hi < lo) hi = lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function isMobile() {
    return global.innerWidth <= MOBILE_MAX;
  }

  /* Work area rect: below topbar, above dock. Measured live so a floating
     dock / taller topbar is respected; sane fallbacks when absent/hidden. */
  function workArea() {
    var vw = global.innerWidth || 1024;
    var vh = global.innerHeight || 768;
    var top = TOPBAR_MIN;
    var dockReserve = 0;
    try {
      var doc = global.document;
      var bar = doc && doc.getElementById('topbar');
      if (bar) {
        var br = bar.getBoundingClientRect();
        if (br.height > 0 && br.top <= 4 && br.bottom > top && br.bottom < vh / 2) {
          top = Math.round(br.bottom);
        }
      }
      var dock = doc && doc.getElementById('dock');
      if (dock) {
        var dr = dock.getBoundingClientRect();
        if (dr.height > 0 && dr.bottom >= vh - 2 && dr.top > vh / 2) {
          dockReserve = Math.round(vh - dr.top);
        }
      }
    } catch (e) { /* fallbacks stand */ }
    var bottom = Math.max(top + 80, vh - dockReserve);
    return { x: 0, y: top, w: vw, h: bottom - top, bottom: bottom, vw: vw, vh: vh };
  }

  function clampSize(w, h, wa) {
    return {
      w: clamp(Math.round(w) || 760, Math.min(MIN_W, wa.w), wa.w),
      h: clamp(Math.round(h) || 520, Math.min(MIN_H, wa.h), wa.h)
    };
  }

  function clampRect(r, wa) {
    var s = clampSize(r.w, r.h, wa);
    return {
      w: s.w, h: s.h,
      x: clamp(Math.round(r.x), 0, Math.max(0, wa.w - s.w)),
      y: clamp(Math.round(r.y), wa.y, Math.max(wa.y, wa.bottom - s.h))
    };
  }

  function maximizedRect(wa) {
    return { x: 0, y: wa.y, w: wa.w, h: wa.h };
  }

  function snappedRect(side, wa) {
    var half = Math.floor(wa.w / 2);
    if (side === 'left') return { x: 0, y: wa.y, w: half, h: wa.h };
    return { x: half, y: wa.y, w: wa.w - half, h: wa.h };
  }

  function safeCall(fn, a, b) {
    if (typeof fn !== 'function') return undefined;
    try { return fn(a, b); } catch (e) { return undefined; }
  }

  function raf(fn) {
    if (typeof global.requestAnimationFrame === 'function') global.requestAnimationFrame(fn);
    else setTimeout(fn, 0);
  }

  function iconMarkup(icon, size) {
    if (!icon) return '';
    if (typeof icon !== 'string') return null; /* Element: caller appends */
    if (icon.charAt(0) === '<') return icon;
    if (global.Sol && typeof global.Sol.icon === 'function') {
      var svg = safeCall(global.Sol.icon, icon, size);
      if (typeof svg === 'string' && svg.charAt(0) === '<') return svg;
    }
    return icon.length <= 2 ? icon : ''; /* emoji/char ok, bare name w/o set: blank */
  }

  /* ------------------------------------------------ records */

  function byId(id) {
    for (var i = 0; i < wins.length; i++) if (wins[i].id === id) return wins[i];
    return null;
  }

  function topmostVisible(exceptId) {
    var best = null;
    for (var i = 0; i < wins.length; i++) {
      var w = wins[i];
      if (w.minimized || w.id === exceptId) continue;
      if (!best || w.z > best.z) best = w;
    }
    return best;
  }

  function effectiveRect(win) {
    if (isMobile()) return maximizedRect(workArea());
    return win.rect;
  }

  function applyGeometry(win) {
    var r = effectiveRect(win);
    var el = win.el;
    el.style.left = r.x + 'px';
    el.style.top = r.y + 'px';
    el.style.width = r.w + 'px';
    el.style.height = r.h + 'px';
    el.style.display = win.minimized ? 'none' : '';
    var mobile = isMobile();
    el.classList.toggle('win-mobile', mobile);
    el.classList.toggle('win-sheet', mobile);
    for (var i = 0; i < win.handles.length; i++) {
      win.handles[i].style.display = mobile ? 'none' : '';
    }
  }

  function reportResize(win) {
    if (!win.opts.onResize || win.minimized) return;
    var w = win.bodyEl.clientWidth;
    var h = win.bodyEl.clientHeight;
    if (!w && !h) { var r = effectiveRect(win); w = r.w; h = r.h; }
    if (w === win.lastBodyW && h === win.lastBodyH) return;
    win.lastBodyW = w; win.lastBodyH = h;
    safeCall(win.opts.onResize, w, h);
  }

  function notifyChange() {
    safeCall(callbacks.onChange, list());
  }

  function normalizeZ() {
    var sorted = wins.slice().sort(function (a, b) { return a.z - b.z; });
    for (var i = 0; i < sorted.length; i++) {
      sorted[i].z = Z_START + i;
      sorted[i].el.style.zIndex = String(sorted[i].z);
    }
    zTop = Z_START + sorted.length;
  }

  /* Internal focus. opts.restore un-minimizes; opts.dom moves DOM focus to
     the window section when focus currently lives outside it. */
  function setFocus(win, opts) {
    opts = opts || {};
    if (win && win.minimized) {
      if (!opts.restore) return;
      win.minimized = false;
      win.el.classList.remove('minimized');
      win.el.classList.remove('win-minimized');
      applyGeometry(win);
      safeCall(win.opts.onRestore);
    }
    var changed = (win ? win.id : null) !== focusedId;
    focusedId = win ? win.id : null;
    for (var i = 0; i < wins.length; i++) {
      var on = !!win && wins[i].id === win.id;
      wins[i].el.classList.toggle('focused', on);
      wins[i].el.classList.toggle('win-focused', on);
    }
    if (win) {
      if (zTop >= Z_CEIL) normalizeZ();
      win.z = ++zTop;
      win.el.style.zIndex = String(win.z);
      if (opts.dom) {
        var ae = global.document && global.document.activeElement;
        if (!ae || !win.el.contains(ae)) {
          try { win.el.focus({ preventScroll: true }); } catch (e) { /* older engines */ }
        }
      }
    }
    if (changed || opts.force) {
      safeCall(callbacks.onFocus, win ? win.handle : null);
      if (win) safeCall(win.opts.onFocus);
    }
    if (!opts.silent) notifyChange();
  }

  function setMode(win, mode, rect, prevRect) {
    win.mode = mode;
    win.rect = rect;
    if (prevRect !== undefined) win.prevRect = prevRect;
    win.el.classList.toggle('maximized', mode === 'maximized');
    win.el.classList.toggle('win-maximized', mode === 'maximized');
    win.el.classList.toggle('snapped-left', mode === 'snapped-left');
    win.el.classList.toggle('snapped-right', mode === 'snapped-right');
    var label = (mode === 'maximized' ? 'Restore ' : 'Maximize ') + win.title;
    win.maxBtn.setAttribute('aria-label', label);
    win.maxBtn.title = mode === 'maximized' ? 'Restore' : 'Maximize';
    applyGeometry(win);
    reportResize(win);
  }

  /* ------------------------------------------------ shield / snap preview */

  function ensureChrome() {
    if (!layer) return;
    var doc = global.document;
    if (!shield) {
      shield = doc.createElement('div');
      shield.className = 'win-drag-shield';
      shield.setAttribute('aria-hidden', 'true');
      shield.style.cssText = 'position:fixed;inset:0;z-index:490;display:none;';
      layer.appendChild(shield);
    } else if (shield.parentNode !== layer) {
      layer.appendChild(shield);
    }
    if (!snapPreview) {
      snapPreview = doc.createElement('div');
      snapPreview.className = 'win-snap-preview';
      snapPreview.setAttribute('aria-hidden', 'true');
      snapPreview.style.cssText =
        'position:absolute;z-index:489;display:none;pointer-events:none;' +
        'box-sizing:border-box;border-radius:16px;' +
        'border:2px solid var(--accent,#6ab4ff);' +
        'background:rgba(106,180,255,.16);';
      layer.appendChild(snapPreview);
    } else if (snapPreview.parentNode !== layer) {
      layer.appendChild(snapPreview);
    }
  }

  function showShield(cursor) {
    ensureChrome();
    if (!shield) return;
    shield.style.cursor = cursor || 'grabbing';
    shield.style.display = 'block';
    if (global.document && global.document.body) {
      global.document.body.style.userSelect = 'none';
      global.document.body.style.webkitUserSelect = 'none';
    }
  }

  function hideShield() {
    if (shield) shield.style.display = 'none';
    hideSnapPreview();
    if (global.document && global.document.body) {
      global.document.body.style.userSelect = '';
      global.document.body.style.webkitUserSelect = '';
    }
  }

  function showSnapPreview(rect) {
    ensureChrome();
    if (!snapPreview) return;
    snapPreview.style.left = rect.x + 'px';
    snapPreview.style.top = rect.y + 'px';
    snapPreview.style.width = rect.w + 'px';
    snapPreview.style.height = rect.h + 'px';
    snapPreview.style.display = 'block';
  }

  function hideSnapPreview() {
    if (snapPreview) snapPreview.style.display = 'none';
  }

  /* ------------------------------------------------ gestures */

  function snapTargetAt(px, py, wa) {
    if (py <= wa.y + SNAP_EDGE) return 'maximized';
    if (px <= SNAP_EDGE) return 'snapped-left';
    if (px >= wa.vw - SNAP_EDGE) return 'snapped-right';
    return null;
  }

  function startDrag(win, e) {
    var startX = e.clientX, startY = e.clientY;
    var startRect = { x: win.rect.x, y: win.rect.y, w: win.rect.w, h: win.rect.h };
    var startMode = win.mode;
    var startPrev = win.prevRect;
    var grabDX = startX - win.rect.x;
    var grabDY = startY - win.rect.y;
    var active = false;
    var snap = null;
    var pointerId = e.pointerId;

    function onMove(ev) {
      if (ev.pointerId !== pointerId) return;
      var dx = ev.clientX - startX;
      var dy = ev.clientY - startY;
      if (!active) {
        if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
        active = true;
        win.el.classList.add('win-dragging');
        win.el.style.transition = 'none';
        showShield('grabbing');
        if (win.mode !== 'normal') {
          /* Dragging a maximized/snapped window restores its floating size,
             anchored proportionally under the pointer. */
          var wa0 = workArea();
          var base = win.prevRect || clampRect(
            { x: 0, y: wa0.y, w: win.opts.width || 760, h: win.opts.height || 520 }, wa0);
          var ratioX = clamp(grabDX / Math.max(1, startRect.w), 0.05, 0.95);
          var restored = clampRect({
            w: base.w, h: base.h,
            x: Math.round(ev.clientX - base.w * ratioX),
            y: Math.round(ev.clientY - clamp(grabDY, 8, 40))
          }, wa0);
          grabDX = ev.clientX - restored.x;
          grabDY = ev.clientY - restored.y;
          setMode(win, 'normal', restored, null);
        }
      }
      var wa = workArea();
      var r = clampRect({
        x: ev.clientX - grabDX, y: ev.clientY - grabDY,
        w: win.rect.w, h: win.rect.h
      }, wa);
      win.rect = r;
      applyGeometry(win);
      snap = snapTargetAt(ev.clientX, ev.clientY, wa);
      if (snap === 'maximized') showSnapPreview(maximizedRect(wa));
      else if (snap) showSnapPreview(snappedRect(snap === 'snapped-left' ? 'left' : 'right', wa));
      else hideSnapPreview();
    }

    function finish(ev, cancelled) {
      if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
      global.removeEventListener('pointermove', onMove);
      global.removeEventListener('pointerup', onUp);
      global.removeEventListener('pointercancel', onCancel);
      win.el.classList.remove('win-dragging');
      win.el.style.transition = '';
      hideShield();
      if (!active) return;
      if (cancelled) {
        setMode(win, startMode, startRect, startPrev);
        return;
      }
      if (snap) {
        var wa = workArea();
        /* Restore returns to where the window was before this drag. */
        var prev = startMode === 'normal' ? startRect : startPrev;
        if (snap === 'maximized') setMode(win, 'maximized', maximizedRect(wa), prev);
        else setMode(win, snap, snappedRect(snap === 'snapped-left' ? 'left' : 'right', wa), prev);
      }
      notifyChange();
    }
    function onUp(ev) { finish(ev, false); }
    function onCancel(ev) { finish(ev, true); }

    global.addEventListener('pointermove', onMove);
    global.addEventListener('pointerup', onUp);
    global.addEventListener('pointercancel', onCancel);
  }

  var RESIZE_DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
  var RESIZE_CURSORS = {
    n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
    ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize'
  };

  function handleStyle(dir) {
    var edge = 8, corner = 18, out = 0; /* inside: .win may clip (radius) */
    var s = 'position:absolute;z-index:5;touch-action:none;cursor:' + RESIZE_CURSORS[dir] + ';';
    if (dir === 'n') s += 'top:' + out + 'px;left:' + corner + 'px;right:' + corner + 'px;height:' + edge + 'px;';
    else if (dir === 's') s += 'bottom:' + out + 'px;left:' + corner + 'px;right:' + corner + 'px;height:' + edge + 'px;';
    else if (dir === 'e') s += 'right:' + out + 'px;top:' + corner + 'px;bottom:' + corner + 'px;width:' + edge + 'px;';
    else if (dir === 'w') s += 'left:' + out + 'px;top:' + corner + 'px;bottom:' + corner + 'px;width:' + edge + 'px;';
    else {
      s += 'width:' + corner + 'px;height:' + corner + 'px;';
      s += (dir.indexOf('n') >= 0 ? 'top:' + out + 'px;' : 'bottom:' + out + 'px;');
      s += (dir.indexOf('w') >= 0 ? 'left:' + out + 'px;' : 'right:' + out + 'px;');
    }
    return s;
  }

  function startResize(win, dir, e) {
    var startX = e.clientX, startY = e.clientY;
    var start = { x: win.rect.x, y: win.rect.y, w: win.rect.w, h: win.rect.h };
    var pointerId = e.pointerId;
    win.el.classList.add('win-resizing');
    win.el.style.transition = 'none';
    showShield(RESIZE_CURSORS[dir]);

    function onMove(ev) {
      if (ev.pointerId !== pointerId) return;
      var dx = ev.clientX - startX;
      var dy = ev.clientY - startY;
      var wa = workArea();
      var r = { x: start.x, y: start.y, w: start.w, h: start.h };
      if (dir.indexOf('e') >= 0) r.w = start.w + dx;
      if (dir.indexOf('s') >= 0) r.h = start.h + dy;
      if (dir.indexOf('w') >= 0) { r.x = start.x + dx; r.w = start.w - dx; }
      if (dir.indexOf('n') >= 0) { r.y = start.y + dy; r.h = start.h - dy; }
      /* Clamp against min size first (keeping the anchored edge fixed),
         then against the work area. */
      var minW = Math.min(MIN_W, wa.w), minH = Math.min(MIN_H, wa.h);
      if (r.w < minW) { if (dir.indexOf('w') >= 0) r.x -= (minW - r.w); r.w = minW; }
      if (r.h < minH) { if (dir.indexOf('n') >= 0) r.y -= (minH - r.h); r.h = minH; }
      if (r.x < 0) { r.w += r.x; r.x = 0; }
      if (r.y < wa.y) { r.h += r.y - wa.y; r.y = wa.y; }
      if (r.x + r.w > wa.w) r.w = wa.w - r.x;
      if (r.y + r.h > wa.bottom) r.h = wa.bottom - r.y;
      r.w = Math.max(Math.min(minW, r.w), Math.round(r.w));
      r.h = Math.max(Math.min(minH, r.h), Math.round(r.h));
      r.x = Math.round(r.x); r.y = Math.round(r.y);
      if (win.mode !== 'normal') setMode(win, 'normal', r, null);
      else { win.rect = r; applyGeometry(win); reportResize(win); }
    }
    function finish(ev) {
      if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
      global.removeEventListener('pointermove', onMove);
      global.removeEventListener('pointerup', finish);
      global.removeEventListener('pointercancel', finish);
      win.el.classList.remove('win-resizing');
      win.el.style.transition = '';
      hideShield();
      reportResize(win);
      notifyChange();
    }
    global.addEventListener('pointermove', onMove);
    global.addEventListener('pointerup', finish);
    global.addEventListener('pointercancel', finish);
  }

  /* ------------------------------------------------ window actions */

  function minimize(win) {
    if (win.minimized) return;
    var wasFocused = focusedId === win.id;
    win.minimized = true;
    win.el.classList.add('minimized');
    win.el.classList.add('win-minimized');
    applyGeometry(win);
    safeCall(win.opts.onMinimize);
    if (wasFocused) setFocus(topmostVisible(win.id), { silent: true });
    notifyChange();
  }

  function restore(win) {
    if (!win.minimized) { setFocus(win, { dom: true }); return; }
    setFocus(win, { restore: true, dom: true, silent: true });
    applyGeometry(win);
    reportResize(win);
    notifyChange();
  }

  function maximizeToggle(win) {
    if (isMobile()) return; /* sheet already fills the work area */
    if (win.minimized) restore(win);
    var wa = workArea();
    if (win.mode === 'maximized') {
      var back = win.prevRect ? clampRect(win.prevRect, wa)
        : cascadeRect(win.opts.width, win.opts.height, wa);
      setMode(win, 'normal', back, null);
    } else {
      var prev = win.mode === 'normal' ? win.rect : win.prevRect;
      setMode(win, 'maximized', maximizedRect(wa), prev);
    }
    setFocus(win, { silent: true });
    notifyChange();
  }

  function close(win, force) {
    if (win.closing) return Promise.resolve(false);
    win.closing = true;
    var ask = (!force && typeof win.opts.canClose === 'function')
      ? Promise.resolve().then(function () { return win.opts.canClose(); })
      : Promise.resolve(true);
    return ask.then(function (ok) { return ok !== false; }, function () { return false; })
      .then(function (allowed) {
        win.closing = false;
        if (!allowed) { setFocus(win, { restore: true, dom: true }); return false; }
        var idx = wins.indexOf(win);
        if (idx >= 0) wins.splice(idx, 1);
        var wasFocused = focusedId === win.id;
        if (win.el.parentNode) win.el.parentNode.removeChild(win.el);
        if (!wins.length) cascadeCounter = 0;
        safeCall(win.opts.onClose);
        if (wasFocused) setFocus(topmostVisible(null), { silent: true });
        notifyChange();
        return true;
      });
  }

  function cascadeRect(width, height, wa) {
    var s = clampSize(width, height, wa);
    var availX = Math.max(0, wa.w - s.w);
    var availY = Math.max(0, wa.bottom - s.h - wa.y);
    /* Start near center (nudged up-left so the cascade walks down-right
       through center), always fully inside the work area. */
    var x0 = clamp(Math.round(availX / 2) - 60, 0, availX);
    var y0 = clamp(Math.round(availY / 2) - 60, 0, availY);
    var maxSteps = Math.floor(Math.min(availX - x0, availY - y0) / 30);
    var step = maxSteps > 0 ? (cascadeCounter % (maxSteps + 1)) : 0;
    cascadeCounter++;
    return {
      x: clamp(x0 + step * 30, 0, availX),
      y: wa.y + clamp(y0 + step * 30, 0, availY),
      w: s.w, h: s.h
    };
  }

  /* ------------------------------------------------ public API */

  function init(layerEl, cbs) {
    layer = layerEl || layer;
    callbacks = cbs || {};
    ensureChrome();
    for (var i = 0; i < wins.length; i++) {
      if (layer && wins[i].el.parentNode !== layer) layer.appendChild(wins[i].el);
      applyGeometry(wins[i]);
    }
    if (!listeningResize && typeof global.addEventListener === 'function') {
      listeningResize = true;
      var pending = false;
      global.addEventListener('resize', function () {
        if (pending) return;
        pending = true;
        raf(function () {
          pending = false;
          var wa = workArea();
          for (var j = 0; j < wins.length; j++) {
            var w = wins[j];
            if (w.mode === 'maximized') w.rect = maximizedRect(wa);
            else if (w.mode === 'snapped-left') w.rect = snappedRect('left', wa);
            else if (w.mode === 'snapped-right') w.rect = snappedRect('right', wa);
            else w.rect = clampRect(w.rect, wa);
            if (w.prevRect) w.prevRect = clampRect(w.prevRect, wa);
            applyGeometry(w);
            reportResize(w);
          }
        });
      });
      global.addEventListener('blur', hideShield);
    }
  }

  function makeButton(cls, glyph, iconName, label) {
    var b = global.document.createElement('button');
    b.type = 'button';
    b.className = 'win-btn ' + cls;
    b.setAttribute('aria-label', label);
    b.title = label.split(' ')[0];
    var markup = iconMarkup(iconName, 14);
    if (markup) b.innerHTML = markup;
    else b.textContent = glyph;
    return b;
  }

  function open(opts) {
    opts = opts || {};
    if (!layer) {
      var fallback = global.document.getElementById('window-layer') || global.document.body;
      init(fallback, callbacks);
    }
    ensureChrome();
    var doc = global.document;
    var title = opts.title != null ? String(opts.title) : 'Window';

    var el = doc.createElement('section');
    el.className = 'win' + (opts.fill ? ' win-fill' : '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'false');
    el.setAttribute('aria-label', title);
    el.tabIndex = -1;
    if (opts.appId) el.setAttribute('data-app', String(opts.appId));
    el.style.position = 'absolute';
    el.style.boxSizing = 'border-box';
    el.style.pointerEvents = 'auto';

    var titlebar = doc.createElement('header');
    titlebar.className = 'win-titlebar';
    titlebar.style.touchAction = 'none';
    titlebar.style.userSelect = 'none';
    titlebar.style.webkitUserSelect = 'none';

    var iconEl = doc.createElement('span');
    iconEl.className = 'win-icon';
    iconEl.setAttribute('aria-hidden', 'true');
    var iconVal = iconMarkup(opts.icon, 18);
    if (iconVal === null) iconEl.appendChild(opts.icon);
    else if (iconVal) iconEl.innerHTML = iconVal;

    var titleEl = doc.createElement('span');
    titleEl.className = 'win-title';
    titleEl.textContent = title;

    var controls = doc.createElement('div');
    controls.className = 'win-controls';
    var minBtn = makeButton('win-btn-min win-min', '−', 'minus', 'Minimize ' + title);
    var maxBtn = makeButton('win-btn-max win-max', '□', 'square', 'Maximize ' + title);
    var closeBtn = makeButton('win-btn-close win-close', '×', 'x', 'Close ' + title);
    controls.appendChild(minBtn);
    controls.appendChild(maxBtn);
    controls.appendChild(closeBtn);

    titlebar.appendChild(iconEl);
    titlebar.appendChild(titleEl);
    titlebar.appendChild(controls);

    var bodyEl = doc.createElement('div');
    bodyEl.className = 'win-body';
    bodyEl.style.overflow = opts.fill ? 'hidden' : 'auto';
    bodyEl.style.minHeight = '0';
    if (opts.content != null) {
      if (typeof opts.content === 'string') bodyEl.innerHTML = opts.content;
      else bodyEl.appendChild(opts.content);
    }

    el.appendChild(titlebar);
    el.appendChild(bodyEl);

    var win = {
      id: 'win-' + (++idCounter),
      appId: opts.appId || null,
      title: title,
      opts: opts,
      el: el, bodyEl: bodyEl, titleEl: titleEl, maxBtn: maxBtn,
      rect: null, prevRect: null, mode: 'normal',
      minimized: false, closing: false, z: Z_START,
      handles: [], lastBodyW: 0, lastBodyH: 0, handle: null
    };
    el.setAttribute('data-win-id', win.id);
    win.rect = cascadeRect(opts.width, opts.height, workArea());

    RESIZE_DIRS.forEach(function (dir) {
      var h = doc.createElement('div');
      h.className = 'win-resize win-resize-' + dir;
      h.setAttribute('data-dir', dir);
      h.setAttribute('aria-hidden', 'true');
      h.style.cssText = handleStyle(dir);
      h.addEventListener('pointerdown', function (e) {
        if (e.button !== undefined && e.button > 0) return;
        if (isMobile() || win.mode === 'maximized' || win.minimized) return;
        e.preventDefault();
        e.stopPropagation();
        setFocus(win, { silent: true });
        try { h.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
        startResize(win, dir, e);
      });
      el.appendChild(h);
      win.handles.push(h);
    });

    minBtn.addEventListener('click', function () { minimize(win); });
    maxBtn.addEventListener('click', function () { maximizeToggle(win); });
    closeBtn.addEventListener('click', function () { close(win, false); });

    /* Any press inside raises the window; never blocks the app's own input. */
    el.addEventListener('pointerdown', function () {
      if (focusedId !== win.id) { setFocus(win, { silent: true }); notifyChange(); }
    }, true);

    titlebar.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button > 0) return;
      if (isMobile() || win.minimized) return;
      var t = e.target;
      if (t && t.closest && t.closest('button, .win-controls, input, select, textarea, a, [data-no-drag]')) return;
      e.preventDefault();
      try { titlebar.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
      startDrag(win, e);
    });

    var handle = {
      id: win.id,
      appId: win.appId,
      el: el,
      bodyEl: bodyEl,
      close: function (force) { return close(win, !!force); },
      minimize: function () { minimize(win); },
      restore: function () { restore(win); },
      maximizeToggle: function () { maximizeToggle(win); },
      focus: function () { setFocus(win, { restore: true, dom: true }); },
      setTitle: function (t) {
        win.title = t != null ? String(t) : '';
        titleEl.textContent = win.title;
        el.setAttribute('aria-label', win.title);
        minBtn.setAttribute('aria-label', 'Minimize ' + win.title);
        closeBtn.setAttribute('aria-label', 'Close ' + win.title);
        maxBtn.setAttribute('aria-label',
          (win.mode === 'maximized' ? 'Restore ' : 'Maximize ') + win.title);
        notifyChange();
      }
    };
    Object.defineProperties(handle, {
      title: { enumerable: true, get: function () { return win.title; } },
      focused: { enumerable: true, get: function () { return focusedId === win.id; } },
      minimized: { enumerable: true, get: function () { return win.minimized; } },
      maximized: { enumerable: true, get: function () { return win.mode === 'maximized' || isMobile(); } }
    });
    win.handle = handle;

    wins.push(win);
    layer.appendChild(el);
    applyGeometry(win);
    setFocus(win, { silent: true, force: true });
    notifyChange();
    raf(function () { reportResize(win); });
    return handle;
  }

  function list() {
    return wins.slice()
      .sort(function (a, b) { return a.z - b.z; })
      .map(function (w) { return w.handle; });
  }

  function get(appId) {
    var best = null;
    for (var i = 0; i < wins.length; i++) {
      if (wins[i].appId === appId && (!best || wins[i].z > best.z)) best = wins[i];
    }
    return best ? best.handle : null;
  }

  function focused() {
    var w = focusedId ? byId(focusedId) : null;
    return w ? w.handle : null;
  }

  function closeAll(force) {
    var queue = list().reverse(); /* topmost first */
    var closed = 0;
    var chain = Promise.resolve();
    queue.forEach(function (h) {
      chain = chain.then(function () {
        return h.close(!!force).then(function (ok) { if (ok) closed++; });
      });
    });
    return chain.then(function () { return closed; });
  }

  global.Sol = global.Sol || {};
  global.Sol.WM = {
    init: init,
    open: open,
    list: list,
    get: get,
    focused: focused,
    closeAll: closeAll
  };
})(typeof window !== 'undefined' ? window : this);
