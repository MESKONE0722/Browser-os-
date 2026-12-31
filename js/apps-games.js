/* apps-games.js — TidalOS games: Tide Snake.
   Added by Leader during the depth pass. Factory contract matches
   apps-core/apps-extra: createSnakeApp(ctx,args) -> {title,icon,contentEl,width,height,onClose}.
   High score persists per user via Settings ('snakeHighScore' is stored in
   localStorage directly because Settings validates against its DEFAULTS). */
export function createSnakeApp(ctx = {}) {
  const COLS = 24, ROWS = 18, CELL = 22;
  const user = ctx.currentUser || 'guest';
  const scoreKey = `tidalOS.snake.${encodeURIComponent(user)}.v1`;

  const root = document.createElement('div');
  root.className = 'tos-app tos-app-snake';
  root.innerHTML = `
    <div class="tos-app-toolbar">
      <strong>Tide Snake</strong>
      <span class="tos-app-note" data-role="score">Score 0</span>
      <span class="tos-app-note" data-role="best"></span>
      <span class="tos-app-toolbar-spacer"></span>
      <button class="tos-app-btn" data-role="pause">Pause</button>
      <button class="tos-app-btn tos-app-btn-primary" data-role="restart">New game</button>
    </div>
    <div style="display:flex;align-items:center;justify-content:center;padding:14px;flex:1;min-height:0">
      <canvas width="${COLS * CELL}" height="${ROWS * CELL}" tabindex="0" aria-label="Snake game board. Use arrow keys or swipe."
        style="max-width:100%;max-height:100%;border-radius:14px;background:#07272e;box-shadow:inset 0 0 0 1px rgba(159,216,201,.25);touch-action:none;outline:none"></canvas>
    </div>
    <div class="tos-app-statusbar"><span>Arrow keys / WASD / swipe</span><span data-role="state">Eat the sand dots. Don't bite yourself.</span></div>`;

  const canvas = root.querySelector('canvas');
  const g = canvas.getContext('2d');
  const scoreEl = root.querySelector('[data-role=score]');
  const bestEl = root.querySelector('[data-role=best]');
  const stateEl = root.querySelector('[data-role=state]');
  const pauseBtn = root.querySelector('[data-role=pause]');

  let best = 0;
  try { best = Number(localStorage.getItem(scoreKey)) || 0; } catch {}
  let snake, dir, nextDir, food, score, timer = null, paused = false, dead = false;

  function placeFood() {
    do { food = { x: Math.floor(Math.random() * COLS), y: Math.floor(Math.random() * ROWS) }; }
    while (snake.some(s => s.x === food.x && s.y === food.y));
  }
  function reset() {
    snake = [{ x: 8, y: 9 }, { x: 7, y: 9 }, { x: 6, y: 9 }];
    dir = { x: 1, y: 0 }; nextDir = dir; score = 0; dead = false; paused = false;
    pauseBtn.textContent = 'Pause';
    placeFood(); draw(); updateLabels();
    stateEl.textContent = "Eat the sand dots. Don't bite yourself.";
    startLoop();
  }
  function updateLabels() {
    scoreEl.textContent = `Score ${score}`;
    bestEl.textContent = best ? `Best ${best}` : '';
  }
  function speed() { return Math.max(70, 150 - score * 4); }
  function startLoop() {
    stopLoop();
    timer = setInterval(step, speed());
  }
  function stopLoop() { if (timer) { clearInterval(timer); timer = null; } }

  function step() {
    if (paused || dead) return;
    dir = nextDir;
    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
    if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS ||
        snake.some(s => s.x === head.x && s.y === head.y)) {
      dead = true; stopLoop();
      stateEl.textContent = `Game over — score ${score}. New game to ride again.`;
      if (score > best) {
        best = score;
        try { localStorage.setItem(scoreKey, String(best)); } catch {}
        stateEl.textContent += ' New best!';
      }
      updateLabels(); draw();
      return;
    }
    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      score += 1; placeFood(); updateLabels(); startLoop(); // speed up
    } else snake.pop();
    draw();
  }

  function draw() {
    g.fillStyle = '#07272e'; g.fillRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = 'rgba(159,216,201,.07)';
    for (let x = 1; x < COLS; x++) { g.beginPath(); g.moveTo(x * CELL, 0); g.lineTo(x * CELL, canvas.height); g.stroke(); }
    for (let y = 1; y < ROWS; y++) { g.beginPath(); g.moveTo(0, y * CELL); g.lineTo(canvas.width, y * CELL); g.stroke(); }
    // food: sand dot with glow
    g.fillStyle = '#e8dcc3';
    g.beginPath(); g.arc(food.x * CELL + CELL / 2, food.y * CELL + CELL / 2, CELL * 0.32, 0, Math.PI * 2); g.fill();
    // snake: seafoam body, teal head
    snake.forEach((s, i) => {
      g.fillStyle = i === 0 ? '#2aa5a0' : `rgba(159,216,201,${Math.max(.35, 1 - i / (snake.length + 6))})`;
      const pad = i === 0 ? 2 : 3;
      g.beginPath();
      g.roundRect(s.x * CELL + pad, s.y * CELL + pad, CELL - pad * 2, CELL - pad * 2, 6);
      g.fill();
    });
    if (paused && !dead) {
      g.fillStyle = 'rgba(3,20,24,.55)'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = '#e8dcc3'; g.font = '28px Georgia, serif'; g.textAlign = 'center';
      g.fillText('Paused', canvas.width / 2, canvas.height / 2);
    }
  }

  function setDir(x, y) {
    if (dir.x === -x && dir.y === -y) return; // no reversing
    nextDir = { x, y };
  }
  function onKey(e) {
    const k = e.key.toLowerCase();
    const map = { arrowup:[0,-1], w:[0,-1], arrowdown:[0,1], s:[0,1], arrowleft:[-1,0], a:[-1,0], arrowright:[1,0], d:[1,0] };
    if (map[k]) { e.preventDefault(); setDir(...map[k]); }
    if (k === ' ') { e.preventDefault(); togglePause(); }
  }
  function togglePause() {
    if (dead) return;
    paused = !paused;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    draw();
  }
  let touchStart = null;
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('pointerdown', (e) => { touchStart = { x: e.clientX, y: e.clientY }; canvas.focus(); });
  canvas.addEventListener('pointerup', (e) => {
    if (!touchStart) return;
    const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 24) {
      if (Math.abs(dx) > Math.abs(dy)) setDir(Math.sign(dx), 0); else setDir(0, Math.sign(dy));
    }
    touchStart = null;
  });
  pauseBtn.addEventListener('click', togglePause);
  root.querySelector('[data-role=restart]').addEventListener('click', () => { reset(); canvas.focus(); });

  reset();
  setTimeout(() => canvas.focus(), 60);

  return {
    id: 'snake', title: 'Tide Snake', icon: 'game', category: 'Games', singleton: true,
    contentEl: root, width: 620, height: 560, resizable: true,
    onClose() { stopLoop(); canvas.removeEventListener('keydown', onKey); },
  };
}
export default { createSnakeApp };
