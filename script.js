
// Phones and tablets get the touch layout (laptops with a touchscreen keep the desktop one)
const hasTouch = matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) <= 600);
document.body.classList.toggle('has-touch', hasTouch);
const bgMusic = $('bg-music');
bgMusic.volume = 0.4;
let isMuted = false;

// Effects are decoded once and played through Web Audio: <audio> lags on phones.
// Opened straight from disk, fetch fails and the <audio> pool takes over.
const _audioPool = {}, _buffers = {};
let _audioCtx = null;
function unlockAudio() {
    if (_audioCtx) { if (_audioCtx.state !== 'running') _audioCtx.resume().catch(() => {}); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    _audioCtx = new Ctx();
    for (const file of ['move.mp3', 'levelUp.mp3', 'drop.wav', 'land.wav', 'lines.wav', 'fourLines.wav']) {
        fetch('sounds/' + file).then(r => r.arrayBuffer())
            .then(data => new Promise((ok, fail) => _audioCtx.decodeAudioData(data, ok, fail)))
            .then(buffer => { _buffers[file] = buffer; })
            .catch(() => {});
    }
}
for (const type of ['pointerdown', 'pointerup', 'keydown'])      // touch only counts once the finger lifts
    document.addEventListener(type, unlockAudio, true);

function playSound(file, volume = 1) {
    if (isMuted) return;
    if (_buffers[file]) {
        const node = _audioCtx.createBufferSource(), gain = _audioCtx.createGain();
        node.buffer = _buffers[file];
        gain.gain.value = volume;
        node.connect(gain).connect(_audioCtx.destination);
        node.start();
        return;
    }
    const a = _audioPool[file] ??= new Audio('sounds/' + file);
    a.volume = volume;
    a.currentTime = 0;
    a.play().catch(() => {});
}

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const { START_LEVELS, COLS, SHAPES, NEXT_QUEUE_SIZE, CLEAR_TIME, SOFT_MIN, SOFT_MAX, MOVE, TO_COLUMN, SOFT, Game } = TetrisRules;   // rules.js
const ROWS = hasTouch || window.innerWidth <= 600 ? 20 : 22;   // the standard 20 makes bigger blocks on phones

// Block size, recomputed whenever the window changes
let BLOCK, MINI, SIDE_W, SIDE_H, DPR;
// Sizes and positions land on whole screen pixels, so edges stay sharp at any display scaling
const snapPx = v => Math.round(v * DPR) / DPR;
const SIDE_BAR = 78;   // px, width of the info column on short phone screens
function measure() {
    DPR = window.devicePixelRatio || 1;
    const w = window.innerWidth, h = window.innerHeight;
    const sideways = h <= 500 && w > h;
    const mobile = hasTouch || w <= 600 || sideways;
    const phone = mobile && !sideways;
    const fit = (width, height) => Math.min(width / COLS, height / ROWS);
    let size;
    if (phone) {
        // Bars above and below the board. On short screens (browser toolbars showing)
        // the top one moves beside the board, wherever that gives bigger blocks.
        const pad = (id, side) => parseFloat(getComputedStyle($(id))[side]) || 0;
        const frame = 14, safeTop = pad('mobile-top-bar', 'paddingTop');
        const bottom = 60 + pad('mobile-controls', 'paddingBottom');
        const above = fit(w - frame - 2, h - frame - bottom - safeTop - 72);
        const beside = fit(w - frame - 4 - SIDE_BAR, h - frame - bottom - safeTop);
        const side = beside > above;
        size = Math.max(above, beside);
        document.body.classList.toggle('bar-side', side);
        document.body.style.setProperty('--bar-top', safeTop + (side ? 0 : 72) + 'px');
        document.body.style.setProperty('--bar-bottom', bottom + 'px');
        document.body.style.setProperty('--bar-side', (side ? SIDE_BAR : 0) + 'px');
    } else {
        document.body.classList.remove('bar-side');
        size = fit(w * (mobile ? 0.95 : 1) - (mobile ? 14 : 40), h - (sideways ? 22 : 76));
    }
    document.body.classList.toggle('mobile', mobile);
    document.body.classList.toggle('phone', phone);
    document.body.classList.toggle('sideways', sideways);
    BLOCK = Math.max(8, Math.floor(size * DPR) / DPR);
    MINI = Math.max(16, snapPx(BLOCK * 0.75));
    SIDE_W = 4 * MINI + 10;
    SIDE_H = 3 * MINI + 10;
}
measure();

// Colours of the normal look
const COLORS = [
    '#00ffff', // I - cyan
    '#0000ff', // J - blue
    '#ffa500', // L - orange
    '#ffff00', // O - yellow
    '#ff0000', // S - red
    '#a000f0', // T - purple
    '#00ff00', // Z - green
];

// A held key moves again after DAS ms, then every ARR ms
const DAS = 167, ARR = 33;

// ─── CANVAS SETUP ────────────────────────────────────────────────────────────
const [ctx, hctx, nctx, mhctx, mnctx] = ['board-canvas', 'hold-canvas', 'next-canvas', 'm-hold-canvas', 'm-next-canvas']
    .map(id => $(id).getContext('2d'));
const stack = document.createElement('canvas').getContext('2d');    // background and settled blocks

// Hold and next in the phone's bar
const M_MINI = snapPx(12), M_SIDE_W = 4 * M_MINI + 8, M_SIDE_H = 3 * M_MINI + 8;

function sizeCanvas(context, w, h) {
    const { canvas } = context;
    canvas.width = Math.round(w * DPR);
    canvas.height = Math.round(h * DPR);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    context.scale(DPR, DPR);
}
function sizeCanvases() {
    sizeCanvas(ctx, COLS * BLOCK, ROWS * BLOCK);
    sizeCanvas(hctx, SIDE_W, SIDE_H);
    sizeCanvas(nctx, SIDE_W, NEXT_QUEUE_SIZE * SIDE_H);
    sizeCanvas(mhctx, M_SIDE_W, M_SIDE_H);
    sizeCanvas(mnctx, M_SIDE_W, M_SIDE_H);
}
sizeCanvases();

function relayout() {
    measure();
    sizeCanvases();
    redraw();
    drawRows(true);
}
let relayoutId = 0;
window.addEventListener('resize', () => {
    cancelAnimationFrame(relayoutId);
    relayoutId = requestAnimationFrame(relayout);
});

// ─── GAME STATE ──────────────────────────────────────────────────────────────
let game = null;           // the running or last played game, see rules.js
let lastTime, partMs = 0;  // time of the last frame, and the part of a millisecond left over
let messages = [];
let gameRunning = false;
let gamePaused = false;
const playing = () => gameRunning && !gamePaused;
let animFrame;
let stackDirty = true;     // settled blocks changed, repaint the cached layer
let lastFrameKey = '';     // what the last drawn frame looked like
let touchDrop = null;      // ms per row while a finger is dragging down

// Short animations on the board by name: { time, total, ... }
let effects = {};
const startEffect = (name, total, more) => { effects[name] = { time: 0, total, ...more }; };

let rankBoard = [];        // the score list as it was when the game began
let rankTarget = null;     // the next player to pass: { score, name, rank }
const rankAt = rank => rank ? { ...rankBoard[rank - 1], rank } : null;
let ticket = null;         // makes this game count for the world scores, see online.js

let highScores = loadScores();
const bestScore = () => highScores.length ? highScores[0].score : 0;

// ─── HELPERS ─────────────────────────────────────────────────────────────────
const shortDate = (ts, more) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...more });
function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
    const d = Math.floor(h / 24); if (d < 7) return d + 'd ago';
    return shortDate(ts);
}

// The filled cells of a piece standing at x, y. part is which bit of an I piece it is:
// 0-3 from the left, or 4-7 from the top when upright.
function cellsOf(shape, x = 0, y = 0) {
    const cells = [];
    shape.forEach((row, r) => row.forEach((on, c) => {
        if (on) cells.push({ x: x + c, y: y + r, part: shape.length < 4 ? 0 : row.every(v => v) ? c : 4 + r });
    }));
    return cells;
}

// ─── PLAYING ─────────────────────────────────────────────────────────────────
// Every move goes to the rules through game.act, which also logs it for the score server
const movePiece = dir => game.act(dir < 0 ? MOVE.left : MOVE.right);
const stepDown = () => game.act(MOVE.down);
const rotatePiece = (ccw = false) => { game.act(ccw ? MOVE.ccw : MOVE.cw); };
const holdPiece = () => { game.act(MOVE.hold); };
const hardDrop = () => { game.act(MOVE.drop); };
const returnToColumn = col => { if (game.piece.x !== col) game.act(TO_COLUMN + col); };
const setSoftDrop = (ms, atOnce = false) => { game.act(SOFT + ms * 2 + (atOnce ? 1 : 0)); };

// What the page shows and plays when something happens in the game
const gameEvents = {
    piece() { touchDrop = null; },      // a held drag never slams the next piece down
    next() { startEffect('enter', 180); renderNext(); },
    hold() { renderHold(); },
    move() { playSound('move.mp3'); },
    fall(from, dist) {
        const { piece } = game;
        const cells = Array.from({ length: dist }, (_, dy) => cellsOf(piece.shape, piece.x, from + dy)).flat();
        startEffect('trail', 60, { cells, color: blockColor(piece.idx) });
    },
    land(cells, isHard) {
        const { piece, grid } = game;
        if (piece.idx === 0) for (const { x, y, part } of cellsOf(piece.shape, piece.x, piece.y)) {
            if (!grid[y]) continue;
            if (!landedParts.has(grid[y])) landedParts.set(grid[y], []);
            landedParts.get(grid[y])[x] = part;
        }
        stackDirty = true;
        startEffect('lock', 400, { cells });
        playSound(isHard ? 'drop.wav' : 'land.wav');
    },
    clear(num, tspin) {
        if (num === 4 || tspin === 'tspin') startEffect('shake', 350, { size: num === 4 ? 8 : 5 });
        playSound(num === 4 ? 'fourLines.wav' : 'lines.wav');
    },
    cleared() { stackDirty = true; },
    level() {
        playSound('levelUp.mp3');
        startEffect('levelUp', 600);
        redraw();       // some styles change colour with the level
        spawnMessage('LEVEL UP!');
    },
    message(text) { spawnMessage(text); },
    stats() { updateUI(); },
    over() { endGame(); },
};

// ─── MESSAGES OVER THE BOARD ─────────────────────────────────────────────────
const MESSAGE_TIME = 1100;      // ms

function spawnMessage(text) {
    // Wrap instead of shrinking, so the letters keep their size
    ctx.font = '20px OSPixel, Arial';
    const lines = [''];
    for (const word of text.split(' ')) {
        const longer = (lines[lines.length - 1] + ' ' + word).trim();
        if (lines[lines.length - 1] && ctx.measureText(longer).width > COLS * BLOCK - 16) lines.push(word);
        else lines[lines.length - 1] = longer;
    }
    // Under the messages still on screen
    let y = BLOCK * 4;
    for (const m of messages) y = Math.max(y, m.y + m.lines.length * 26);
    messages.push({ lines, y, time: 0 });
}

// ─── RENDER ──────────────────────────────────────────────────────────────────
// The sprite sheet of the current style, see styles.js
const TILE = 8, SHEET_H = 32;
let sheet = null;

const blockColor = idx => shades ? shades[2] : COLORS[idx];
const landedParts = new WeakMap();      // settled I pieces: grid row -> part per column, see cellsOf

// One block of the sheet, stretched along whole screen pixels. A sheet can hold more levels below each other.
function paintTile(context, size, idx, part, level) {
    const n = idx ? 7 + idx : part, left = n % 4 * TILE, top = level * SHEET_H + Math.floor(n / 4) * TILE;
    let cuts = Array.from({ length: TILE + 1 }, (_, i) => Math.round(i * size / TILE));
    if (style.thin) {       // hairline gap and even edges at any size
        const u = Math.max(1, Math.round(DPR)), p = Math.max(u, Math.round(size / 10)), end = size - u - p;
        cuts = [0, u, u + p, u + 2 * p, end, end, end, size - u, size];
    }
    context.imageSmoothingEnabled = false;
    for (let y = 0; y < TILE; y++)
        for (let x = 0; x < TILE; x++)
            context.drawImage(sheet, left + x, top + y, 1, 1, cuts[x], cuts[y], cuts[x + 1] - cuts[x], cuts[y + 1] - cuts[y]);
}

const styleBtns = document.querySelectorAll('.style-btn');     // on the main menu and the pause menu
let look;       // colours of the board itself
function applyStyle() {
    const board = style.board || (shades && shades[0]);
    look = shades
        ? { board, grid: shades[3] + '12', flash: board, glow: board, text: shades[3], outline: shades[0] }
        : { board: '#0a0a0a', grid: '#1c1c1c', flash: '#fff', glow: 'rgba(180,230,255,0.6)', text: '#fff', outline: '#000' };
    for (const btn of styleBtns) btn.textContent = 'STYLE: ' + styleName;
    const image = new Image();
    image.onload = () => { if (image.src.endsWith(style.blocks)) { sheet = image; redraw(); } };
    image.src = style.blocks;
    redraw();
}

// Each block/size is painted once, then stamped
const spriteCache = new Map();
function redraw() {
    spriteCache.clear();
    stackDirty = true;
    if (game) { renderHold(); renderNext(); }
    render();
}

function drawBlockAt(context, px, py, S, idx, part = 0) {
    if (!sheet) return;
    const level = game ? game.level % (sheet.height / SHEET_H) : 0;
    const key = `${idx},${part},${S},${level}`;
    let sprite = spriteCache.get(key);
    if (!sprite) {
        sprite = document.createElement('canvas');
        const size = sprite.width = sprite.height = Math.round(S * DPR);
        paintTile(sprite.getContext('2d'), size, idx, part, level);
        spriteCache.set(key, sprite);
    }
    context.drawImage(sprite, px, py, S, S);
}

function drawBlock(context, x, y, idx, part) {
    drawBlockAt(context, x * BLOCK, y * BLOCK, BLOCK, idx, part);
}

// A small piece centred in a w x h space, top px from the top
function drawMiniPiece(context, idx, w, h, mini, top = 0) {
    context.clearRect(0, top, w, h);
    if (idx === null) return;
    const shape = SHAPES[idx];
    const left = snapPx((w - shape[0].length * mini) / 2);
    top += snapPx((h - shape.length * mini) / 2);
    for (const { x, y, part } of cellsOf(shape)) drawBlockAt(context, left + x * mini, top + y * mini, mini, idx, part);
}

function renderHold() {
    drawMiniPiece(hctx, game.heldIdx, SIDE_W, SIDE_H, MINI);
    drawMiniPiece(mhctx, game.heldIdx, M_SIDE_W, M_SIDE_H, M_MINI);
}
function renderNext() {
    const h = Math.floor(SIDE_H);
    game.nextQueue.forEach((idx, i) => drawMiniPiece(nctx, idx, SIDE_W, h, i ? snapPx(MINI * 0.72) : MINI, i * h));
    drawMiniPiece(mnctx, game.nextQueue[0], M_SIDE_W, M_SIDE_H, M_MINI);
}

function drawMessages() {
    if (!messages.length) return;
    const px = Math.max(1, Math.round(2 * DPR));     // whole screen pixels, so the letters stay sharp
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); // draw in screen pixels
    ctx.textAlign = 'left';
    ctx.lineJoin = 'miter';
    ctx.font = px * 10 + 'px OSPixel, Arial';
    ctx.lineWidth = px * 2;
    ctx.strokeStyle = look.outline;
    ctx.fillStyle = look.text;
    for (const m of messages) {
        const rise = Math.max(0, 3 - Math.floor(m.time / 30)) * px;     // pops up into place
        m.lines.forEach((line, i) => {
            const x = Math.round((COLS * BLOCK * DPR - ctx.measureText(line).width) / 2);
            const y = Math.round(m.y * DPR) + i * px * 13 + rise;
            ctx.strokeText(line, x, y);
            ctx.fillText(line, x, y);
        });
    }
    ctx.restore();
}

// Background, grid lines and settled blocks only change when a piece locks
function paintStack() {
    stackDirty = false;
    const c = stack;
    sizeCanvas(c, COLS * BLOCK, ROWS * BLOCK);
    c.fillStyle = look.board;
    c.fillRect(0, 0, COLS * BLOCK, ROWS * BLOCK);
    c.strokeStyle = look.grid;
    c.lineWidth = 0.5;
    c.beginPath();
    for (let r = 0; r <= ROWS; r++) { c.moveTo(0, r * BLOCK); c.lineTo(COLS * BLOCK, r * BLOCK); }
    for (let x = 0; x <= COLS; x++) { c.moveTo(x * BLOCK, 0); c.lineTo(x * BLOCK, ROWS * BLOCK); }
    if (!style.dots) c.stroke();
    if (!game) return;
    for (let r = 0; r < ROWS; r++)
        for (let x = 0; x < COLS; x++)
            if (game.grid[r][x]) drawBlock(c, x, r, game.grid[r][x] - 1, landedParts.get(game.grid[r])?.[x]);
            else if (style.dots) drawBlock(c, x, r, 0, 14 + x % 2);      // the two empty cells of the sheet
}

function fill(color, alpha, x, y, w, h) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
}
function fillCells(cells, color, alpha, inset = 0) {
    for (const { x, y } of cells) fill(color, alpha, x * BLOCK + inset, y * BLOCK + inset, BLOCK - 2 * inset, BLOCK - 2 * inset);
}

function render() {
    const { shake, trail, lock, levelUp, enter } = effects;
    const done = effect => effect.time / effect.total;
    const width = COLS * BLOCK, height = ROWS * BLOCK;
    ctx.clearRect(0, 0, width, height);

    ctx.save();
    if (shake) {
        const jitter = () => (Math.random() - 0.5) * 2 * shake.size * (1 - done(shake));
        ctx.translate(jitter(), jitter());
    }

    if (stackDirty) paintStack();
    ctx.drawImage(stack.canvas, 0, 0, width, height);

    if (trail) {
        const t = done(trail);
        fillCells(trail.cells, trail.color, (t < 0.2 ? t / 0.2 : 1 - t) * 0.3, 2);
    }
    if (lock) {         // blinks three times
        const t = done(lock);
        fillCells(lock.cells, look.flash, Math.max(0, Math.sin(t * Math.PI * 3)) * (1 - t) * 0.85);
    }
    if (levelUp) {      // the whole board pulses twice
        const t = done(levelUp);
        const alpha = Math.max(0, 1 - t / 0.2, (1 - Math.abs(t - 0.35) / 0.15) * 0.5) * 0.45;
        fill(look.flash, alpha, 0, 0, width, height);
    }

    // Cleared lines flash, then collapse
    const clearing = game && game.clearing;
    if (clearing) {
        const t = 1 - game.clearLeft / CLEAR_TIME;
        for (const r of clearing.rows) {
            if (t < 0.4) {
                fill(look.flash, 1 - t / 0.4 * 0.3, 0, r * BLOCK, width, BLOCK);
                fill(look.glow, 1 - t / 0.4 * 0.3, 0, r * BLOCK, width, BLOCK);
            } else {
                const gone = (t - 0.4) / 0.6;
                fill(look.flash, 1 - gone * 0.8, 0, (r + gone / 2) * BLOCK, width, BLOCK * (1 - gone));
            }
        }
    }

    if (!gameRunning || clearing) {
        drawMessages();
        ctx.restore();
        return;
    }

    // Ghost piece: a faint fill and one dim line around the whole shape, so it
    // never looks like settled blocks
    const { piece } = game;
    const gy = game.ghostY();
    if (gy !== piece.y) {
        const color = blockColor(piece.idx), n = parseInt(color.slice(1), 16);
        const luma = (0.21 * (n >> 16) + 0.72 * (n >> 8 & 255) + 0.07 * (n & 255)) / 255;
        const lineAlpha = luma < 0.1 ? 0.9 : 0.35 + 0.3 * (1 - luma);   // dark colours need more, blue most
        const line = Math.max(1, Math.round(DPR)) / DPR;
        const ghost = cellsOf(piece.shape, piece.x, gy);
        const free = (x, y) => !ghost.some(cell => cell.x === x && cell.y === y);
        fillCells(ghost, color, luma < 0.1 ? 0.18 : 0.09);
        for (const { x, y } of ghost) {
            const left = x * BLOCK, top = y * BLOCK;
            if (free(x, y - 1)) fill(color, lineAlpha, left, top, BLOCK, line);
            if (free(x, y + 1)) fill(color, lineAlpha, left, top + BLOCK - line, BLOCK, line);
            if (free(x - 1, y)) fill(color, lineAlpha, left, top, line, BLOCK);
            if (free(x + 1, y)) fill(color, lineAlpha, left + BLOCK - line, top, line, BLOCK);
        }
    }

    const cells = cellsOf(piece.shape, piece.x, piece.y);
    for (const { x, y, part } of cells) drawBlock(ctx, x, y, piece.idx, part);
    if (enter) fillCells(cells, look.flash, (1 - done(enter)) ** 2 * 0.75, 1);

    drawMessages();
    ctx.restore();
}

function updateUI() {
    for (const side of ['', 'm-']) {
        spinValue(side + 'score', game.score);
        spinValue(side + 'level', game.level + 1);
        spinValue(side + 'lines', game.linesCleared);
    }
    spinValue('best', bestScore());
}

// Rolling numbers: every digit is a 0-9 column that CSS slides to the right line.
// Places the value doesn't reach yet are collapsed, then widen and fade in.
const PLACES = 8;
const rollers = {};
function spinValue(id, newVal) {
    let roller = rollers[id];
    if (!roller) {
        const el = $(id);
        el.setAttribute('role', 'img');
        const digits = Array.from({ length: PLACES }, () => make('span', 'digit'));
        el.replaceChildren(...digits);
        el.addEventListener('transitionend', e => { if (e.propertyName === 'width') snapText(); });
        roller = rollers[id] = { el, digits, value: null };
    }
    if (roller.value === newVal) return;
    roller.value = newVal;
    roller.el.setAttribute('aria-label', newVal);
    const text = String(newVal);
    roller.digits.forEach((d, i) => {
        const char = text[text.length - PLACES + i];
        d.classList.toggle('on', char !== undefined);
        d.style.setProperty('--digit', char || 0);
    });
}

// ─── GAME LOOP ───────────────────────────────────────────────────────────────
function gameLoop(ts) {
    if (!gameRunning) return;
    const dt = lastTime ? Math.min(ts - lastTime, 100) : 0;
    lastTime = ts;

    // Fast drop: a finger dragging down, or a held key
    const soft = touchDrop ?? (held.ArrowDown ? SOFT_MAX : 0);
    if (soft !== game.soft && !game.clearing) setSoftDrop(soft);

    // The rules count whole milliseconds
    partMs += dt;
    const ms = Math.floor(partMs);
    partMs -= ms;
    game.advance(ms);
    if (!gameRunning) return;

    // Held keys
    if (!game.clearing) for (const key of ['ArrowLeft', 'ArrowRight']) {
        if (ts >= held[key]) { held[key] = ts + ARR; ACTIONS[key](); }
    }

    for (const name in effects) if ((effects[name].time += dt) >= effects[name].total) delete effects[name];
    for (const m of messages) m.time += dt;
    messages = messages.filter(m => m.time < MESSAGE_TIME);

    // Passed the next player on the score list
    if (rankTarget && game.score > rankTarget.score) {
        spawnMessage(`YOU PASSED ${rankTarget.name}!`);
        playSound('levelUp.mp3', 0.5);
        rankTarget = rankAt(rankTarget.rank - 1);
    }

    // Skip drawing when nothing on the board has changed
    const { piece } = game;
    const animating = game.clearing || messages.length || Object.keys(effects).length;
    const frameKey = animating || stackDirty ? '' : `${piece.idx},${piece.x},${piece.y},${game.pieceRotation}`;
    if (!frameKey || frameKey !== lastFrameKey) render();
    lastFrameKey = frameKey;
    if (gameRunning) animFrame = requestAnimationFrame(gameLoop);
}

// ─── INPUT ───────────────────────────────────────────────────────────────────
const REPEATS = ['ArrowLeft', 'ArrowRight', 'ArrowDown'];
const ALIASES = { a: 'ArrowLeft', d: 'ArrowRight', s: 'ArrowDown', w: 'ArrowUp', c: 'Shift', Control: 'z' };
const ACTIONS = {       // for the keyboard and the on-screen buttons
    ArrowLeft: () => movePiece(-1),
    ArrowRight: () => movePiece(1),
    ArrowDown: stepDown,
    ArrowUp: () => rotatePiece(),
    z: () => rotatePiece(true),
    ' ': hardDrop,
    Shift: holdPiece,
};
let held = {};          // time each held key repeats next
function press(key) {
    if (REPEATS.includes(key)) held[key] = performance.now() + DAS;
    ACTIONS[key]();
}

// Asks before doing something that ends the game. null closes the question.
let onYes = null;
function askFirst(action) {
    onYes = action;
    $('confirm-panel').hidden = !action;
    $('pause-main-btns').hidden = !!action;
}

function togglePause() {
    if (!gameRunning) return;
    gamePaused = !gamePaused;
    $('pause-overlay').hidden = !gamePaused;
    if (gamePaused) {
        releaseInput();
        cancelAnimationFrame(animFrame);
        bgMusic.pause();
    } else {
        askFirst(null);
        lastTime = null;
        bgMusic.play().catch(() => { });
        animFrame = requestAnimationFrame(gameLoop);
    }
}

function releaseInput() {
    held = {};
    touchDrop = null;
    drag = null;
}
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => { if (document.hidden && !gamePaused) togglePause(); });

// Letters work with Caps Lock on
const keyName = e => { const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; return ALIASES[key] || key; };

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { togglePause(); e.preventDefault(); return; }
    const key = keyName(e);
    if (!playing() || !(key in ACTIONS)) return;
    e.preventDefault();
    if (REPEATS.includes(key) ? !held[key] : !e.repeat) press(key);
});
document.addEventListener('keyup', e => { delete held[keyName(e)]; });

// ─── HIGH SCORE MANAGEMENT ───────────────────────────────────────────────────
// The world's best when the score server answers, otherwise the ones on this device
const shownScores = () => worldScores || highScores;

// Thousands of players would be too much for the page, so only the rows around the
// ones in view exist. Empty space above and below stands in for the others.
const rowHeight = () => $('highscores-list').scrollHeight / shownScores().length || 1;
let drawnFrom = 0;
function drawRows(changed = false) {
    const list = $('highscores-list'), scores = shownScores();
    const from = Math.max(0, Math.floor(list.scrollTop / rowHeight() / 20) * 20 - 20);
    if (from === drawnFrom && !changed) return;
    drawnFrom = from;
    const rows = scores.slice(from, from + 60).map(({ name, score, date }, i) => {
        const rank = from + i + 1;
        const row = make('li', 'highscore-item' + (rank === myRank ? ' mine' : '')), when = make('span', 'hs-date small', date ? timeAgo(date) : '');
        row.dataset.rank = rank;
        if (date) when.append(make('span', 'hs-full', shortDate(date, { year: '2-digit' })));
        row.append(make('span', 'hs-rank small', rank + '.'), make('span', 'hs-name normal', name), make('span', 'hs-score normal gold-text', score), when);
        return row;
    });
    list.style.setProperty('--above', from);
    list.style.setProperty('--below', scores.length - from - rows.length);
    list.replaceChildren(...rows);
    $('no-scores').hidden = rows.length > 0;
}
$('highscores-list').addEventListener('scroll', () => drawRows());

function displayHighScores() {
    $('highscores-title').textContent = worldScores ? 'WORLD SCORES' : 'HIGH SCORES';
    drawRows(true);
    // Opens at the player's place, as the last of the six rows
    const list = $('highscores-list');
    list.scrollTop = Math.max(0, myRank - 6) * rowHeight();
    drawRows();
}

function setTitle(text) {
    const h1 = document.querySelector('#overlay h1');
    h1.classList.toggle('gameover', text !== 'TETRIS');
    h1.replaceChildren(...[...text].map(letter => make('span', '', letter)));
}

// The box to save a score takes the place of the start button
function showEntry(on) {
    $('new-highscore-entry').hidden = !on;
    $('start-btns').hidden = on;
}
function closeEntry() {
    showEntry(false);
    setTitle('TETRIS');
}

// ─── INIT / RESTART ──────────────────────────────────────────────────────────
function startGame() {
    cancelAnimationFrame(animFrame);
    $('overlay').hidden = $('pause-overlay').hidden = true;
    stackDirty = true; releaseInput();
    ticket = takeTicket();      // from the score server; without one the game only counts on this device
    game = new Game({ rows: ROWS, seed: ticket ? ticket.seed : Math.floor(Math.random() * 2 ** 32), startLevel, on: gameEvents });
    messages = [];
    lastTime = null; partMs = 0;
    gameRunning = true;
    gamePaused = false;
    effects = {};
    rankBoard = shownScores().slice(0, MAX_HIGH_SCORES);
    rankTarget = rankAt(rankBoard.length);
    setScoreStatus('');
    game.start();
    renderHold();
    updateUI();
    bgMusic.currentTime = 0;
    bgMusic.play().catch(() => { });
    animFrame = requestAnimationFrame(gameLoop);
}

// Stops the game and shows the main menu, with the box to save a score or without it
function openMenu(title, startText, saving = false) {
    gameRunning = gamePaused = false;
    cancelAnimationFrame(animFrame);
    bgMusic.pause();
    showEntry(saving);
    $('code-entry').hidden = true;
    $('final-score').hidden = title === 'TETRIS';
    setTitle(title);
    $('start-btn').textContent = startText;
    $('pause-overlay').hidden = true;
    $('overlay').hidden = false;
    displayHighScores();
    loadWorldScores();      // only when the list is over an hour old
}

function endGame() {
    if (!gameRunning) return;
    const { score } = game;
    const best = bestScore(), name = $('player-name-input');
    const worthy = score > 0 && (highScores.length < MAX_HIGH_SCORES || score > highScores[highScores.length - 1].score);
    $('highscore-entry-label').textContent = score > best ? 'NEW HIGH SCORE!' : 'LEADERBOARD WORTHY!';
    name.value = myName() || localStorage.getItem('tetrisPlayerName') || '';
    name.readOnly = !!myName();     // one name per player, changed on the name and code page

    const parts = [['Score:', 'gold-text'], [score], ['|', 'gold-text'], score > best ? ['New Best:'] : ['Best:', 'gold-text'], [Math.max(score, best)]];
    $('final-score').replaceChildren(...parts.map(([text, color = '']) => make('span', 'normal ' + color, text)));
    openMenu('GAME OVER', 'PLAY AGAIN', worthy);

    if (typeof gsap !== 'undefined') {
        gsap.fromTo('#overlay h1', { scale: 1.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.35, ease: 'back.out(2)' });
        gsap.fromTo('#final-score', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.3, delay: 0.25, ease: 'power2.out' });
        gsap.fromTo('#overlay button', { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.3, delay: 0.4, stagger: 0.08, ease: 'power2.out', clearProps: 'transform' });
    }

    // Only a first-time player needs to type. Otherwise leave the box alone, so keys
    // still being pressed from the game don't end up in the name.
    if (worthy && !name.value && !hasTouch) name.focus();
}

$('resume-btn').addEventListener('click', togglePause);
$('new-game-btn').addEventListener('click', () => askFirst(startGame));
$('menu-btn').addEventListener('click', () => askFirst(() => openMenu('TETRIS', 'START GAME')));
$('confirm-no').addEventListener('click', () => askFirst(null));
$('confirm-yes').addEventListener('click', () => { onYes(); askFirst(null); });

$('mute-btn').addEventListener('click', () => {
    bgMusic.muted = isMuted = !isMuted;
    $('mute-icon-on').toggleAttribute('hidden', isMuted);
    $('mute-icon-off').toggleAttribute('hidden', !isMuted);
    $('mute-label').textContent = isMuted ? 'SOUND OFF' : 'SOUND ON';
});

// The level a new game starts on, counted from 0
let startLevel;
function setStartLevel(level) {
    startLevel = level >= 0 ? level % START_LEVELS : 0;
    localStorage.setItem('tetrisStartLevel', startLevel);
    $('level-btn').textContent = 'LEVEL: ' + (startLevel + 1);
}
setStartLevel(parseInt(localStorage.getItem('tetrisStartLevel')));
$('level-btn').addEventListener('click', () => setStartLevel(startLevel + 1));

for (const btn of styleBtns) btn.addEventListener('click', () => {
    const names = Object.keys(STYLES);
    setStyle(names[(names.indexOf(styleName) + 1) % names.length]);
    applyStyle();
});

$('skip-save-btn').addEventListener('click', closeEntry);

$('start-btn').addEventListener('click', async () => {
    if (!nextTicket() && ticketRequest) {
        const waitingFor = game;
        await Promise.race([ticketRequest, new Promise(done => setTimeout(done, 1000))]);
        if (gameRunning || game !== waitingFor) return;     // clicked twice
    }
    startGame();
});

const setScoreStatus = text => { $('score-status').textContent = text; };

// Send the finished game to the score server. Returns the name to save it under,
// or null when the player has to pick another one.
async function addToWorldScores(name) {
    if (!SCORE_SERVER) return name;
    if (!ticket) { setScoreStatus('OFFLINE GAME, SAVED ON THIS DEVICE'); return name; }
    const played = game;
    const say = text => { if (game === played) setScoreStatus(text); };     // not over a newer game
    const entry = { ticket: ticket.ticket, rules: ticket.rules, rows: game.rows, startLevel: game.startLevel, log: game.log, name };
    say('SENDING...');
    try {
        const saved = await sendGame(entry);
        say(myRank ? `YOU ARE NUMBER ${myRank} IN THE WORLD` : 'ADDED TO THE WORLD SCORES');
        return saved;
    } catch (e) {
        if (e.refused === 'taken') {
            say('NAME TAKEN. YOURS? USE YOUR CODE');
            if (game === played) $('code-entry').hidden = false;
            return null;
        }
        if (e.refused === 'name') { say('USE LETTERS AND NUMBERS'); return null; }
        if (e.refused === 'used') say('ALREADY ADDED');
        else if (e.refused === 'rules') say('GAME UPDATED, PLEASE RELOAD THE PAGE');
        else if (e.refused) say('NOT ADDED TO THE WORLD SCORES');
        else { keepForLater(entry); say('OFFLINE, WILL BE SENT LATER'); }
        return name;
    }
}

// The name is theirs, but from another device: their code gets it back
$('use-code-btn').addEventListener('click', async () => {
    const box = $('code-input'), played = game;
    if (submitting || !box.value.trim()) { box.focus(); return; }
    submitting = true;
    setScoreStatus('CHECKING...');
    let problem = '';
    try { await useCode(box.value); } catch (e) { problem = e.refused ? 'WRONG CODE' : 'NO CONNECTION, TRY AGAIN'; }
    submitting = false;
    if (game !== played) return;
    if (problem) { setScoreStatus(problem); box.focus(); return; }
    $('code-entry').hidden = true;
    $('submit-name-btn').click();
});

// Save the score under the typed name, one entry per player
let submitting = false;
$('submit-name-btn').addEventListener('click', async () => {
    if (submitting) return;
    const playerNameInput = $('player-name-input');
    const typed = playerNameInput.value.trim().replace(/\s+/g, ' ').substring(0, 10);
    const played = game, { score } = game;
    let playerName = typed;
    if (SCORE_SERVER) {
        submitting = true;
        playerName = await addToWorldScores(typed);
        submitting = false;
        if (playerName === null) { if (game === played) playerNameInput.focus(); return; }
    }
    if (!playerName) playerName = 'Anonymous';

    // Same player, whatever the capitals: keep the spelling already on the board, and the better score
    const known = highScores.find(s => s.name.toLowerCase() === playerName.toLowerCase());
    if (known) playerName = known.name;
    if (playerName !== 'Anonymous') localStorage.setItem('tetrisPlayerName', playerName);
    if (!known) highScores.push({ name: playerName, score, date: Date.now() });
    else if (score > known.score) Object.assign(known, { score, date: Date.now() });
    saveScores(highScores);
    highScores = loadScores();      // sorted, and only the best ones
    displayHighScores();
    if (game !== played) return;        // already playing the next one

    closeEntry();
    updateUI();
});

document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.repeat || e.target.closest('button, a')) return;
    if (!$('new-highscore-entry').hidden)
        $(e.target.id === 'code-input' ? 'use-code-btn' : 'submit-name-btn').click();
});

displayHighScores();
spinValue('best', bestScore());
applyStyle();
loadWorldScores();
prepareTicket();
sendWaiting();
window.addEventListener('online', () => { prepareTicket(); sendWaiting(); });

// Drop the title letters in
(function animateOverlay() {
    if (typeof gsap === 'undefined') return;
    const letters = Array.from(document.querySelectorAll('#overlay h1 span'));
    const sub     = document.querySelector('#overlay .sub');
    const btns    = Array.from(document.querySelectorAll('#overlay button'));
    gsap.set(letters, { y: -60, opacity: 0, rotationX: 90 });
    gsap.set([sub, ...btns], { opacity: 0, y: 20 });
    gsap.to(letters, { y: 0, opacity: 1, rotationX: 0, duration: 0.5, ease: 'back.out(1.4)', stagger: 0.07, delay: 0.1 });
    gsap.to([sub, ...btns], { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out', stagger: 0.1, delay: 0.65, clearProps: 'transform' });
})();

// ─── ON-SCREEN BUTTONS ───────────────────────────────────────────────────────
// Held buttons set the same state as held keys, so the game loop does the repeating
function setupBtn(id, key) {
    const btn = $(id);
    btn.addEventListener('pointerdown', e => {
        e.preventDefault();
        btn.classList.add('pressed');
        if (playing()) press(key);
    });
    const up = () => { btn.classList.remove('pressed'); delete held[key]; };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(type, up);
    btn.addEventListener('contextmenu', e => e.preventDefault());
}
const BUTTONS = {
    'tb-left': 'ArrowLeft', 'tb-right': 'ArrowRight', 'tb-down': 'ArrowDown', 'tb-rotate': 'ArrowUp',
    'tb-hard': ' ', 'tb-hold': 'Shift', 'm-hold': 'Shift',
};
for (const id in BUTTONS) setupBtn(id, BUTTONS[id]);
$('m-pause').addEventListener('click', togglePause);

// ─── TOUCH GESTURES ──────────────────────────────────────────────────────────
// First finger:  drag sideways to move, drag down to drop faster (stays on until
//                you lift), flick down to hard drop, flick up to hold, tap to rotate.
// While it is dropping: nudge the same finger up, or tap a second finger, to rotate.
const TAP_SLOP = 14;            // px a tap may wander
const DROP_START = 36;          // px down before the fast drop starts
const DROP_AFTER_MOVE = 52;     // the same while moving sideways, where a thumb drifts down by itself
const DROP_PULL = 200;          // px further down for the fastest drop
const NUDGE = 13;               // px up that counts as a rotate nudge
// Distance in px, px per ms, longest time in ms. A hard drop can't be undone, so it needs a clearer flick than hold.
const FLICK_DOWN = { far: 60, fast: 0.85, ms: 260 }, FLICK_UP = { far: 30, fast: 0.2, ms: 400 };
const SLIP_MS = 80;             // sideways slips this soon before a pull down are undone

let drag = null;

// A thumb rarely pulls straight down. When a drop starts, find where the finger turned
// downwards and undo any column change that came from a small slip around that point.
function undoSlip(x, y, step, pulled) {
    const path = drag.path;
    if (!path.length) return;
    let turn = path.length - 1;
    while (turn > 0 && y - path[turn].y < pulled - 6) turn--;
    let before = turn;
    while (before > 0 && path[turn].t - path[before].t < SLIP_MS) before--;
    for (const p of [path[before], path[turn]]) {
        if (Math.abs(x - p.x) < step * 0.8) { returnToColumn(p.col); break; }
    }
    if (game.piece.x === drag.startCol) drag.sideways = false;   // can still be a flick
}

document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !playing() || e.target.closest('button, #m-hold')) return;
    if (drag) {
        drag.moved = true;      // lifting the first finger is no longer a tap
        rotatePiece();
        return;
    }
    drag = {
        id: e.pointerId, piece: game.piece, startCol: game.piece.x,
        path: [{ t: e.timeStamp, x: e.clientX, y: e.clientY, col: game.piece.x }],
        startX: e.clientX, startY: e.clientY, startT: e.timeStamp,
        x: e.clientX,           // sideways anchor
        y: e.clientY, downX: e.clientX,     // where a pull down is measured from
        low: e.clientY,         // lowest point since the last nudge
        armed: true, dropping: false, moved: false, sideways: false, spent: false,
    };
});

document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id || !playing()) return;
    const { clientX: x, clientY: y } = e;
    // New piece under the same finger: start over from here
    if (drag.piece !== game.piece) {
        if (drag.dropping) { drag.dropping = false; drag.spent = true; }
        drag.piece = game.piece;
        drag.y = y; drag.downX = x;
        drag.path = [];
    }
    if (Math.hypot(x - drag.startX, y - drag.startY) > TAP_SLOP) drag.moved = true;

    // Sideways: the piece tracks the finger, with a firmer push needed during a drop
    const step = Math.max(20, Math.min(BLOCK, 34));
    const vertical = Math.abs(y - drag.startY) > Math.abs(x - drag.startX);
    const first = drag.dropping || (!drag.sideways && vertical) ? step * 1.3 : drag.sideways ? step : step * 0.6;
    const dx = x - drag.x;
    if (Math.abs(dx) >= first) {
        const dir = Math.sign(dx), n = Math.max(1, Math.floor(Math.abs(dx) / step));
        let moved = 0;
        while (moved < n && movePiece(dir)) moved++;
        // At a wall the anchor follows the finger, so turning back responds at once
        drag.x = moved < n ? x : drag.x + dir * n * step;
        if (!drag.dropping) { drag.sideways = true; drag.y = y; drag.downX = x; }
    }

    if (!drag.dropping) {
        if (y < drag.y) { drag.y = y; drag.downX = x; }
        const pulled = drag.sideways ? DROP_AFTER_MOVE : DROP_START;
        const steep = y - drag.y > Math.abs(x - drag.downX) * 1.5;
        if (y - drag.y > pulled && steep && !game.clearing) {
            undoSlip(x, y, step, pulled);
            drag.y = y;
            drag.x = x;             // sideways distance so far doesn't count during the drop
            drag.dropping = drag.armed = true;
            drag.low = y;
            setSoftDrop(SOFT_MAX, true);    // first row drops at once
        }
    }
    if (drag.dropping) {
        // The further down you pull, the faster it goes
        const pull = Math.min(1, Math.max(0, (y - drag.y) / DROP_PULL));
        touchDrop = Math.round(SOFT_MAX + (SOFT_MIN - SOFT_MAX) * pull);
        if (drag.armed) {
            if (y > drag.low) drag.low = y;
            else if (drag.low - y >= NUDGE) { rotatePiece(); drag.armed = false; drag.low = y; }
        } else if (y < drag.low) drag.low = y;                                   // still going up
        else if (y - drag.low >= NUDGE / 2) { drag.armed = true; drag.low = y; } // heading down again
    }
    drag.path.push({ t: e.timeStamp, x, y, col: game.piece.x });
    if (drag.path.length > 120) drag.path.shift();
});

function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    touchDrop = null;
    if (e.type === 'pointercancel' || !playing()) return;
    const time = e.timeStamp - d.startT;
    const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
    if (!d.moved && time < 350) { rotatePiece(); return; }
    // Flicks act only on the piece they started on
    if (d.spent || d.piece !== game.piece || d.sideways) return;
    const flick = dy > 0 ? FLICK_DOWN : FLICK_UP;
    if (time > flick.ms || Math.abs(dy) < flick.far || Math.abs(dy) < Math.abs(dx) * 1.4 || Math.abs(dy) / time < flick.fast) return;
    if (dy > 0) {
        returnToColumn(d.startCol);     // a slanted flick still drops where the piece was
        hardDrop();
    } else holdPiece();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// Stop the page scrolling or zooming while playing
document.body.addEventListener('touchmove', e => {
    if (playing()) e.preventDefault();
}, { passive: false });
document.addEventListener('gesturestart', e => { if (gameRunning) e.preventDefault(); });
