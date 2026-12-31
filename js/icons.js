/* SolsticeOS — icons.js (Designer 2)
   Sol.icon(name, size=24) -> inline SVG string.
   One consistent style: 24x24 grid, 1.8 stroke, round caps/joins,
   currentColor, fill none (tiny status dots excepted), aria-hidden.
   Unknown names return a generic square — never throws, never empty. */
(function () {
  'use strict';
  var Sol = (window.Sol = window.Sol || {});

  var P = {
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2.2 2.4A2 2 0 0 0 12.7 8H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10.5h18"/>',
    file: '<path d="M6 3h7l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M13 3v5h5"/>',
    text: '<path d="M6 3h7l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M13 3v5h5"/><path d="M8 13h8M8 17h5"/>',
    terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 9 3.2 3L7 15"/><path d="M13 15.5h4.5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M12 3c2.4 2.5 3.7 5.6 3.7 9S14.4 18.5 12 21c-2.4-2.5-3.7-5.6-3.7-9S9.6 5.5 12 3z"/><path d="M3.4 9h17.2M3.4 15h17.2"/>',
    paint: '<path d="M12 3a9 9 0 1 0 0 18c1.3 0 2-.9 2-2 0-.8.7-1.5 1.5-1.5H18a3 3 0 0 0 3-3C21 7.6 17 3 12 3z"/><circle cx="7.6" cy="10" r="1.05" fill="currentColor" stroke="none"/><circle cx="11" cy="6.8" r="1.05" fill="currentColor" stroke="none"/><circle cx="15.6" cy="9" r="1.05" fill="currentColor" stroke="none"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.6" cy="10" r="1.6"/><path d="m4.5 17.5 4.7-4.7 3 3 2.8-2.8 4.5 4.5"/>',
    music: '<path d="M9 18.2V5.6L19 3.6v11.6"/><circle cx="6.4" cy="18.2" r="2.6"/><circle cx="16.4" cy="15.2" r="2.6"/>',
    calculator: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M9 7h6"/><path d="M9 11h.01M12 11h.01M15 11h.01M9 14.5h.01M12 14.5h.01M15 14.5h.01M9 18h.01M12 18h.01M15 18h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/>',
    weather: '<circle cx="7.4" cy="7.4" r="2.9"/><path d="M7.4 2.2v1.6M2.2 7.4h1.6M3.7 3.7l1.2 1.2M11.1 3.7 9.9 4.9"/><path d="M9.4 20.5h8a3.6 3.6 0 0 0 .5-7.16A5.6 5.6 0 0 0 7.2 14.6a3.2 3.2 0 0 0 2.2 5.9z"/>',
    note: '<path d="M6 3.5h12a.5.5 0 0 1 .5.5v11L13 20.5H6a.5.5 0 0 1-.5-.5V4A.5.5 0 0 1 6 3.5z"/><path d="M18.5 15H13v5.5"/><path d="M9 8.5h6M9 12h4"/>',
    whiteboard: '<rect x="3" y="3.5" width="18" height="13.5" rx="2"/><path d="M6.2 6.6h4.6V10l-1.3 1.3H6.2z"/><path d="M10.8 10H9.5v1.3"/><path d="M13.4 7.6c1.5-1 3 1 4.5 0M13.4 11h4.5"/><path d="m8 17-1.6 3.8M16 17l1.6 3.8M9.6 20.8h4.8"/>',
    task: '<path d="m3.5 6.2 1.9 1.9 3.4-3.6"/><path d="M12 6h8.5"/><path d="m3.5 12.2 1.9 1.9 3.4-3.6"/><path d="M12 12h8.5"/><path d="m3.5 18.2 1.9 1.9 3.4-3.6"/><path d="M12 18h8.5"/>',
    mail: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m3.8 7.2 8.2 6 8.2-6"/>',
    map: '<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
    code: '<path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/><path d="m13.6 4-3.2 16"/>',
    sheet: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
    monitor: '<rect x="3" y="4" width="18" height="12.5" rx="2.5"/><path d="M12 16.5V20M8 20.5h8"/><path d="M6 10.2h2.6l1.6-3 2.2 5.2 1.6-2.2H18"/>',
    store: '<path d="M4.5 9.8 5.8 4h12.4l1.3 5.8"/><path d="M4.5 9.8a2.6 2.6 0 0 0 5.2 0 2.6 2.6 0 0 0 5.1 0 2.6 2.6 0 0 0 5.2 0"/><path d="M5.8 12.4V20h12.4v-7.6"/><path d="M10 20v-4.6h4V20"/>',
    settings: '<path d="M10.1 5.3 10.9 5.1 10.9 2.9 13.1 2.9 13.1 5.1 13.9 5.3 15.4 5.9 16.1 6.3 17.7 4.8 19.2 6.3 17.7 7.9 18.1 8.6 18.7 10.1 18.9 10.9 21.1 10.9 21.1 13.1 18.9 13.1 18.7 13.9 18.1 15.4 17.7 16.1 19.2 17.7 17.7 19.2 16.1 17.7 15.4 18.1 13.9 18.7 13.1 18.9 13.1 21.1 10.9 21.1 10.9 18.9 10.1 18.7 8.6 18.1 7.9 17.7 6.3 19.2 4.8 17.7 6.3 16.1 5.9 15.4 5.3 13.9 5.1 13.1 2.9 13.1 2.9 10.9 5.1 10.9 5.3 10.1 5.9 8.6 6.3 7.9 4.8 6.3 6.3 4.8 7.9 6.3 8.6 5.9Z"/><circle cx="12" cy="12" r="3.1"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3A2.6 2.6 0 1 1 12 12.2v1.3"/><path d="M12 17h.01"/>',
    daw: '<path d="M4.5 9.5v5M8.2 6v12M11.9 8.5v7M15.6 4.5v15M19.3 10v4"/>',
    chess: '<circle cx="12" cy="6.6" r="3.1"/><path d="M9.3 12.6h5.4"/><path d="M10.2 12.6c-.7 2.6-1.4 4.7-2.2 6.4h8c-.8-1.7-1.5-3.8-2.2-6.4"/><path d="M6.8 21h10.4"/>',
    snake: '<path d="M4.5 19.5c5.5 0 2-5.2 7-5.2s1.6-4.6 5.2-5.1"/><circle cx="18.6" cy="8.6" r="2.7"/><path d="M19.4 7.6h.01"/><path d="M21.2 9.6l1.6.7M22.8 10.3l-.3-1.4"/>',
    mine: '<circle cx="10.8" cy="14" r="6.8"/><path d="M14.6 8.6c.8-2.8 3.2-4.3 5.7-3.8"/><path d="M20.6 2.6v2M18.8 3.4l1.4 1.4M22.2 4.8h-2"/><path d="M8.4 11.6a3.6 3.6 0 0 1 2-1.9"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.6-4.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 6.5h16"/><path d="M9.5 6V4.2A1.2 1.2 0 0 1 10.7 3h2.6a1.2 1.2 0 0 1 1.2 1.2V6"/><path d="m6 6.5 1 13A2 2 0 0 0 9 21.3h6a2 2 0 0 0 2-1.8l1-13"/><path d="M10 10.5v6M14 10.5v6"/>',
    download: '<path d="M12 4v10.5"/><path d="m6.8 10.3 5.2 5.2 5.2-5.2"/><path d="M4.5 19.5h15"/>',
    play: '<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.4-6.8a.8.8 0 0 0 0-1.4L9.2 4.5A.8.8 0 0 0 8 5.2z"/>',
    pause: '<path d="M8.5 5v14M15.5 5v14"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.6"/>',
    record: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.4" fill="currentColor" stroke="none"/>',
    save: '<path d="M5.5 3.5h10L20 8v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5v-14A1.5 1.5 0 0 1 5.5 3.5z"/><path d="M8 3.5V9h7.5V3.5"/><rect x="8" y="14.5" width="8" height="6"/>',
    'chevron-down': '<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>',
    'chevron-left': '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
    'chevron-right': '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
    'chevron-up': '<path d="m5.5 14.5 6.5-6.5 6.5 6.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.2 5.2l1.7 1.7M17.1 17.1l1.7 1.7M18.8 5.2l-1.7 1.7M6.9 17.1l-1.7 1.7"/>',
    moon: '<path d="M20 14.8A8.6 8.6 0 1 1 9.2 4a7 7 0 0 0 10.8 10.8z"/>',
    star: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.2-4.1 5.8-.8z"/>',
    cloud: '<path d="M7 19h10.2a4.3 4.3 0 0 0 .7-8.55A6.2 6.2 0 0 0 6 12.3 3.8 3.8 0 0 0 7 19z"/>',
    wifi: '<path d="M3 9.6a13.5 13.5 0 0 1 18 0"/><path d="M6 13.2a9 9 0 0 1 12 0"/><path d="M9.1 16.7a4.6 4.6 0 0 1 5.8 0"/><path d="M12 20h.01"/>',
    battery: '<rect x="2.8" y="8" width="16.4" height="8.5" rx="2.2"/><path d="M21.6 11v2.5"/><path d="M6 11.2v2.1M9.3 11.2v2.1M12.6 11.2v2.1"/>',
    user: '<circle cx="12" cy="8.2" r="3.8"/><path d="M4.8 20.2a7.4 7.4 0 0 1 14.4 0"/>',
    lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/><path d="M12 14.8v1.7"/>',
    logout: '<path d="M14.5 4H7a2.5 2.5 0 0 0-2.5 2.5v11A2.5 2.5 0 0 0 7 20h7.5"/><path d="M10.5 12H21"/><path d="m16.8 7.8 4.2 4.2-4.2 4.2"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    minus: '<path d="M5 12h14"/>',
    square: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    'arrow-left': '<path d="M20 12H5"/><path d="m10.5 6.5-5.5 5.5 5.5 5.5"/>',
    'arrow-right': '<path d="M4 12h15"/><path d="m13.5 6.5 5.5 5.5-5.5 5.5"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20.4 3.6v4.6h-4.6"/>',
    home: '<path d="m4 11 8-7 8 7"/><path d="M6.2 9.2V20h11.6V9.2"/><path d="M10 20v-5h4v5"/>',
    heart: '<path d="M12 20.2S3.8 15.4 3.8 9.6A4.6 4.6 0 0 1 12 6.7a4.6 4.6 0 0 1 8.2 2.9c0 5.8-8.2 10.6-8.2 10.6z"/>',
    bolt: '<path d="M13.2 2.8 5 13.4h5.4L9.2 21.2 18 10.2h-5.6z"/>',
    wave: '<path d="M2.8 8.5c3-3.4 6-3.4 9.2 0s6.2 3.4 9.2 0"/><path d="M2.8 15.5c3-3.4 6-3.4 9.2 0s6.2 3.4 9.2 0"/>',
    pin: '<path d="M12 21.2S5.6 15.6 5.6 10.4a6.4 6.4 0 0 1 12.8 0c0 5.2-6.4 10.8-6.4 10.8z"/><circle cx="12" cy="10.4" r="2.4"/>',
    flag: '<path d="M5.5 21.5v-17"/><path d="M5.5 4.8c3.4-1.9 6.6 1.7 12.5-.4v8.2c-5.9 2.1-9.1-1.5-12.5.4"/>',
    timer: '<circle cx="12" cy="13.4" r="7.6"/><path d="M12 9.6v3.8l2.6 1.8"/><path d="M9.5 3h5M12 3v2.8"/>',
    calendar: '<rect x="3.8" y="5.2" width="16.4" height="15" rx="2.2"/><path d="M3.8 9.8h16.4M8 3.2v3.6M16 3.2v3.6"/><path d="M7.6 13.6h.01M12 13.6h.01M16.4 13.6h.01M7.6 17h.01M12 17h.01"/>',
    'code-run': '<path d="m7 7-4.5 5L7 17"/><path d="m17 7 4.5 5L17 17"/><path d="M10.6 9.2v5.6a.6.6 0 0 0 .9.5l4-2.8a.6.6 0 0 0 0-1l-4-2.8a.6.6 0 0 0-.9.5z"/>',
    eye: '<path d="M2.8 12S6 5.6 12 5.6 21.2 12 21.2 12 18 18.4 12 18.4 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="3.1"/>',
    edit: '<path d="M15.6 4.6a2.3 2.3 0 0 1 3.3 0l.5.5a2.3 2.3 0 0 1 0 3.3L8.6 19.2a2 2 0 0 1-1 .5l-3.2.8.8-3.2a2 2 0 0 1 .5-1z"/><path d="m13.8 6.4 3.8 3.8"/>',
    copy: '<rect x="9" y="9" width="11.5" height="11.5" rx="2"/><path d="M5.5 15h-1A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5v1"/>',
    check: '<path d="m4.8 12.6 4.6 4.6L19.2 7"/>',
    alert: '<path d="M12 4 2.8 19.6a1 1 0 0 0 .9 1.5h16.6a1 1 0 0 0 .9-1.5L12 4z"/><path d="M12 10v4.2"/><path d="M12 17.4h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11.2v5"/><path d="M12 7.6h.01"/>',
    volume: '<path d="M4 9.8v4.4h3.4L13 19V5L7.4 9.8z"/><path d="M16 9.4a3.8 3.8 0 0 1 0 5.2"/><path d="M18.6 6.8a7.4 7.4 0 0 1 0 10.4"/>',
    /* aliases / extras other agents may reach for */
    chevron: null, upload: '<path d="M12 14.5V4"/><path d="m6.8 9.2 5.2-5.2 5.2 5.2"/><path d="M4.5 19.5h15"/>',
    maximize: '<path d="M9 4H5a1 1 0 0 0-1 1v4M15 4h4a1 1 0 0 1 1 1v4M9 20H5a1 1 0 0 1-1-1v-4M15 20h4a1 1 0 0 0 1-1v-4"/>',
    minimize: '<path d="M5 12h14"/>',
    sliders: '<path d="M5 7h8M17.5 7H19M5 12h2.5M12 12h7M5 17h11M20 17h-1"/><circle cx="15.2" cy="7" r="2.1"/><circle cx="9.7" cy="12" r="2.1"/><circle cx="18" cy="17" r="2.1"/>',
    share: '<circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.6" r="2.6"/><circle cx="17.5" cy="18.4" r="2.6"/><path d="m8.3 10.8 6.9-4M8.3 13.2l6.9 4"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 11.5 12.5"/><path d="M19 14v5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19V7A1.5 1.5 0 0 1 5.5 5.5H10"/>',
    undo: '<path d="M8.5 6 4.5 10l4 4"/><path d="M4.8 10H15a5 5 0 0 1 0 10h-3.5"/>',
    redo: '<path d="m15.5 6 4 4-4 4"/><path d="M19.2 10H9a5 5 0 0 0 0 10h3.5"/>',
    'zoom-in': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20.5 20.5-4.8-4.8"/><path d="M10.5 7.8v5.4M7.8 10.5h5.4"/>',
    'zoom-out': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20.5 20.5-4.8-4.8"/><path d="M7.8 10.5h5.4"/>',
    hand: '<path d="M8.5 12V6.2a1.6 1.6 0 0 1 3.2 0V11m0-5.6a1.6 1.6 0 0 1 3.2 0V11m0-4.4a1.6 1.6 0 0 1 3.2 0v5.2c0 4.4-2.6 7.7-6.6 7.7-3.4 0-5-1.7-6.8-5.2L3.6 12c-.5-1.1.9-2.1 1.9-1.3l3 2.3"/>',
    eraser: '<path d="m7 20-3.5-3.5a2 2 0 0 1 0-2.8L13 4.2a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L13.5 20z"/><path d="M7 20h13"/><path d="m9 11 6.5 6.5"/>',
    sticky: '<path d="M5 5.5h14V15l-4.5 4.5H5z"/><path d="M19 15h-4.5v4.5"/><path d="M9.2 3.6h5.6v3.6H9.2z"/><path d="M8.5 11h7M8.5 14h4.5"/>'
  };
  P.chevron = P['chevron-down'];

  var FALLBACK = P.square;

  Sol.icon = function (name, size) {
    var s = Number(size);
    if (!isFinite(s) || s <= 0) s = 24;
    s = Math.round(Math.min(256, Math.max(8, s)));
    var body = (typeof name === 'string' && Object.prototype.hasOwnProperty.call(P, name) && P[name])
      ? P[name] : FALLBACK;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true" focusable="false" style="display:block;flex:none">' + body + '</svg>';
  };
  Sol.iconNames = Object.keys(P).sort();
})();
