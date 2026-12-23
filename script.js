
// Phones and tablets get the touch layout (laptops with a touchscreen keep the desktop one)
const hasTouch = matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) <= 600);
document.body.classList.toggle('has-touch', hasTouch);
const bgMusic = document.getElementById('bg-music');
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
        const src = `./sounds/${file}`;
        fetch(src).then(r => r.arrayBuffer())
            .then(data => new Promise((ok, fail) => _audioCtx.decodeAudioData(data, ok, fail)))
            .then(buffer => { _buffers[src] = buffer; })
            .catch(() => {});
    }
}
document.addEventListener('pointerdown', unlockAudio, true);
document.addEventListener('pointerup', unlockAudio, true);     // touch only counts once the finger lifts
document.addEventListener('keydown', unlockAudio, true);

function playSound(src, volume = 1.0) {
    if (isMuted) return;
    if (_buffers[src]) {
        const node = _audioCtx.createBufferSource(), gain = _audioCtx.createGain();
        node.buffer = _buffers[src];
        gain.gain.value = volume;
        node.connect(gain).connect(_audioCtx.destination);
        node.start();
        return;
    }
    if (!_audioPool[src]) _audioPool[src] = new Audio(src);
    const a = _audioPool[src];
    a.volume = volume;
    a.currentTime = 0;
    a.play().catch(() => {});
}

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const { COLS, SHAPES, NEXT_QUEUE_SIZE, CLEAR_TIME, SOFT_MIN, SOFT_MAX, MOVE, TO_COLUMN, SOFT, Game } = TetrisRules;   // rules.js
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
        const pad = (id, side) => parseFloat(getComputedStyle(document.getElementById(id))[side]) || 0;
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
    document.body.classList.toggle('phone', phone);
    BLOCK = Math.max(8, Math.floor(size * DPR) / DPR);
    MINI = Math.max(16, snapPx(BLOCK * 0.75));
    SIDE_W = 4 * MINI + 10;
    SIDE_H = 3 * MINI + 10;
}
measure();

// Colors matching Python version
const COLORS = [
    '#00ffff', // I - cyan
    '#0000ff', // J - blue
    '#ffa500', // L - orange
    '#ffff00', // O - yellow
    '#ff0000', // S - red
    '#a000f0', // T - purple
    '#00ff00', // Z - green
];

// DAS/ARR (guideline: DAS 167ms, ARR 33ms)
const DAS = 167;
const ARR = 33;

// ─── CANVAS SETUP ────────────────────────────────────────────────────────────
function setupCanvas(canvas, cssW, cssH) {
    canvas.width  = Math.round(cssW * DPR);
    canvas.height = Math.round(cssH * DPR);
    canvas.style.width  = cssW + 'px';
    canvas.style.height = cssH + 'px';
    const context = canvas.getContext('2d');
    context.scale(DPR, DPR);
    return context;
}

const boardCanvas = document.getElementById('board-canvas');
const ctx = setupCanvas(boardCanvas, COLS * BLOCK, ROWS * BLOCK);

const holdCanvas = document.getElementById('hold-canvas');
const hctx = setupCanvas(holdCanvas, SIDE_W, SIDE_H);

const nextCanvas = document.getElementById('next-canvas');
const nctx = setupCanvas(nextCanvas, SIDE_W, NEXT_QUEUE_SIZE * SIDE_H);

// Mobile mini canvases for hold/next
const M_MINI = snapPx(12);
const M_SIDE_W = 4 * M_MINI + 8;
const M_SIDE_H = 3 * M_MINI + 8;

const mHoldCanvas = document.getElementById('m-hold-canvas');
const mhctx = mHoldCanvas ? setupCanvas(mHoldCanvas, M_SIDE_W, M_SIDE_H) : null;

const mNextCanvas = document.getElementById('m-next-canvas');
const mnctx = mNextCanvas ? setupCanvas(mNextCanvas, M_SIDE_W, M_SIDE_H) : null;

function relayout() {
    measure();
    spriteCache.clear();
    setupCanvas(boardCanvas, COLS * BLOCK, ROWS * BLOCK);
    setupCanvas(holdCanvas, SIDE_W, SIDE_H);
    setupCanvas(nextCanvas, SIDE_W, NEXT_QUEUE_SIZE * SIDE_H);
    if (mHoldCanvas) setupCanvas(mHoldCanvas, M_SIDE_W, M_SIDE_H);
    if (mNextCanvas) setupCanvas(mNextCanvas, M_SIDE_W, M_SIDE_H);
    for (const m of messages) m.x = COLS * BLOCK / 2;
    stackDirty = true;
    if (game) { renderNext(); renderHold(); }
    render();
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
let animFrame;
let stackDirty = true;     // settled blocks changed, repaint the cached layer
let lastFrameKey = '';     // what the last drawn frame looked like
let touchDrop = null;      // ms per row while a finger is dragging down

// Board shake
let shakeTimer = 0, shakeAmt = 0, shakeX = 0, shakeY = 0;

// Hard drop trail & lock flash
let hardDropTrail = null;
let lockFlash = null; // { cells, timer, total }
let levelUpFlash = null; // { timer, total }

// Piece enter animation
let pieceEnterAnim = 0; // ms remaining

// Live rank target
let rankTarget = null; // { score, name, rank }
let rankBoard = [];    // the score list as it was when the game began
let ticket = null;     // makes this game count for the world scores, see online.js

// High score (single best score for the "Best" display)
let highScore = parseInt(localStorage.getItem('tetrisHigh') || '0');

let highScores = [];
const MAX_HIGH_SCORES = 6;

const keys = {};
const keyHeld = { ArrowLeft: false, ArrowRight: false, ArrowDown: false, a: false, d: false, s: false };
const keyPress = { ArrowLeft: 0, ArrowRight: 0, ArrowDown: 0, a: 0, d: 0, s: 0 };
const keyRepeat = { ArrowLeft: 0, ArrowRight: 0, ArrowDown: 0, a: 0, d: 0, s: 0 };

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
    const d = Math.floor(h / 24); if (d < 7) return d + 'd ago';
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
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
    next() { pieceEnterAnim = 180; renderNext(); },
    hold() { renderHold(); },
    move() { playSound('./sounds/move.mp3'); },
    fall(from, dist) {
        const { piece } = game, cells = [];
        for (let r = 0; r < piece.shape.length; r++)
            for (let c = 0; c < piece.shape[r].length; c++)
                if (piece.shape[r][c])
                    for (let dy = 0; dy < dist; dy++)
                        cells.push({ x: piece.x + c, y: from + r + dy });
        hardDropTrail = { cells, color: COLORS[piece.idx], timer: 0, total: 60 };
    },
    land(cells, isHard) {
        stackDirty = true;
        lockFlash = { cells, timer: 0, total: 400 };
        playSound(isHard ? './sounds/drop.wav' : './sounds/land.wav');
    },
    clear(num, tspin) {
        if (num === 4 || tspin === 'tspin') triggerShake(num === 4 ? 8 : 5);
        playSound(num === 4 ? './sounds/fourLines.wav' : './sounds/lines.wav');
    },
    cleared() { stackDirty = true; },
    level() {
        playSound('./sounds/levelUp.mp3');
        levelUpFlash = { timer: 0, total: 600 };
        spawnMessage('LEVEL UP!');
    },
    message(text) { spawnMessage(text); },
    stats() { updateUI(); },
    over() { endGame(); },
};

// ─── FLOATING MESSAGES ───────────────────────────────────────────────────────
function spawnMessage(text) {
    let py = game ? Math.max(game.piece.y * BLOCK + 20, BLOCK * 3) : ROWS * BLOCK * 0.35;
    // Sit below any message still on screen
    for (const m of messages) if (py < m.y + m.height && py > m.y - 24) py = m.y + m.height;
    // Wrap instead of shrinking, so the letters keep their size
    ctx.font = '20px SegDigits, OSPixel, Arial';
    const lines = [''];
    for (const word of text.split(' ')) {
        const longer = (lines[lines.length - 1] + ' ' + word).trim();
        if (lines[lines.length - 1] && ctx.measureText(longer).width > COLS * BLOCK - 16) lines.push(word);
        else lines[lines.length - 1] = longer;
    }
    messages.push({ lines, height: lines.length * 24 + 4, x: (COLS * BLOCK) / 2, y: py, alpha: 1, vy: -1.5, life: 70, scale: 1.4 });
}

// ─── SHAKE ───────────────────────────────────────────────────────────────────
function triggerShake(intensity) {
    shakeAmt = intensity;
    shakeTimer = 350;
    shakeX = (Math.random() - 0.5) * 2 * intensity;
    shakeY = (Math.random() - 0.5) * 2 * intensity;
}

// ─── RENDER ──────────────────────────────────────────────────────────────────
function shadeColor(hex, pct) {
    // pct: positive = lighten, negative = darken
    const n = parseInt(hex.replace('#', ''), 16);
    let r = (n >> 16) & 0xff, g = (n >> 8) & 0xff, b = n & 0xff;
    r = Math.min(255, Math.max(0, r + Math.round(255 * pct)));
    g = Math.min(255, Math.max(0, g + Math.round(255 * pct)));
    b = Math.min(255, Math.max(0, b + Math.round(255 * pct)));
    return `rgb(${r},${g},${b})`;
}

// Each colour/size is painted once, then stamped
const spriteCache = new Map();

function drawBlockAt(context, px, py, S, color, alpha, outlineOnly) {
    const key = color + S + outlineOnly;
    let sprite = spriteCache.get(key);
    if (!sprite) {
        sprite = document.createElement('canvas');
        const size = sprite.width = sprite.height = Math.round(S * DPR);
        paintBlock(sprite.getContext('2d'), 0, 0, size, color, 1, outlineOnly, Math.max(1, Math.round(DPR)));
        spriteCache.set(key, sprite);
    }
    context.globalAlpha = alpha;
    context.drawImage(sprite, px, py, S, S);
    context.globalAlpha = 1;
}

function paintBlock(context, px, py, S, color, alpha, outlineOnly, u) { // u = line thickness in screen pixels
    context.globalAlpha = alpha;

    if (outlineOnly) {
        context.strokeStyle = color;
        context.lineWidth = u;
        context.strokeRect(px + u / 2, py + u / 2, S - u, S - u);
        context.globalAlpha = 1;
        return;
    }

    // Everything is built from one block pixel, p, so edges, corners and shine all match
    const p = Math.max(u, Math.round(S / 10));
    const size = S - 2 * u, x = px + u, y = py + u;
    const light = shadeColor(color, 0.7), dark = shadeColor(color, -0.35);
    const rect = (fill, rx, ry, w, h) => { context.fillStyle = fill; context.fillRect(x + rx, y + ry, w, h); };

    context.fillStyle = 'rgba(0,0,0,0.7)';              // gap between blocks
    context.fillRect(px, py, S, S);
    rect(shadeColor(color, 0.05), 0, 0, size, size);
    // The two corners where light meets dark keep the face colour
    rect(light, 0, 0, size - p, p);                     // top edge
    rect(light, 0, p, p, size - 2 * p);                 // left edge
    rect(dark, p, size - p, size - p, p);               // bottom edge
    rect(dark, size - p, p, p, size - 2 * p);           // right edge
    rect(light, p, p, p, p);                            // shine

    context.globalAlpha = 1;
}

function drawBlock(context, x, y, color, alpha = 1, outlineOnly = false) {
    drawBlockAt(context, x * BLOCK, y * BLOCK, BLOCK, color, alpha, outlineOnly);
}

function drawMiniPiece(context, shapeIdx, canvasW, canvasH, miniSize) {
    context.clearRect(0, 0, canvasW, canvasH);
    if (shapeIdx === null) return;
    const shape = SHAPES[shapeIdx];
    const color = COLORS[shapeIdx];
    const mini = miniSize || MINI;
    const offX = snapPx((canvasW - shape[0].length * mini) / 2);
    const offY = snapPx((canvasH - shape.length * mini) / 2);
    for (let r = 0; r < shape.length; r++)
        for (let c = 0; c < shape[r].length; c++)
            if (shape[r][c])
                drawBlockAt(context, offX + c * mini, offY + r * mini, mini, color, 1, false);
}

function renderHold() {
    drawMiniPiece(hctx, game.heldIdx, SIDE_W, SIDE_H);
    if (mhctx) drawMiniPiece(mhctx, game.heldIdx, M_SIDE_W, M_SIDE_H, M_MINI);
}
function renderNext() {
    const w = SIDE_W;
    const totalH = NEXT_QUEUE_SIZE * SIDE_H;
    nctx.clearRect(0, 0, w, totalH);
    const slotH = Math.floor(totalH / game.nextQueue.length);
    game.nextQueue.forEach((idx, i) => {
        const mini = i === 0 ? MINI : snapPx(MINI * 0.72);
        const shape = SHAPES[idx];
        const offX = snapPx((w - shape[0].length * mini) / 2);
        const offY = i * slotH + snapPx((slotH - shape.length * mini) / 2);
        for (let r = 0; r < shape.length; r++)
            for (let c = 0; c < shape[r].length; c++)
                if (shape[r][c])
                    drawBlockAt(nctx, offX + c * mini, offY + r * mini, mini, COLORS[idx], 1, false);
    });
    if (mnctx) drawMiniPiece(mnctx, game.nextQueue[0], M_SIDE_W, M_SIDE_H, M_MINI);
}

function drawMessages() {
    if (!messages.length) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); // draw in screen pixels
    ctx.textAlign = 'left';
    ctx.lineJoin = 'miter';
    ctx.shadowColor = '#00eeff';
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    for (const m of messages) {
        // Pops in one whole pixel size larger, then settles
        const px = Math.max(1, Math.round(2 * DPR)) + (m.scale > 1.2 ? 1 : 0);
        ctx.font = px * 10 + 'px SegDigits, OSPixel, Arial';
        ctx.lineWidth = px * 2;
        ctx.globalAlpha = m.alpha;
        m.lines.forEach((line, i) => {
            const x = Math.round(m.x * DPR - ctx.measureText(line).width / 2);
            const y = Math.round(m.y * DPR) + i * px * 12;
            ctx.shadowBlur = 12 * DPR; // colored glow
            ctx.strokeText(line, x, y);
            ctx.shadowBlur = 0;
            ctx.fillText(line, x, y);
        });
    }
    ctx.restore();
}

// Background, grid lines and settled blocks only change when a piece locks
const stackCanvas = document.createElement('canvas');
function paintStack() {
    stackDirty = false;
    const c = setupCanvas(stackCanvas, COLS * BLOCK, ROWS * BLOCK);
    c.fillStyle = '#0a0a0a';
    c.fillRect(0, 0, COLS * BLOCK, ROWS * BLOCK);
    c.strokeStyle = '#1c1c1c';
    c.lineWidth = 0.5;
    c.beginPath();
    for (let r = 0; r <= ROWS; r++) { c.moveTo(0, r * BLOCK); c.lineTo(COLS * BLOCK, r * BLOCK); }
    for (let x = 0; x <= COLS; x++) { c.moveTo(x * BLOCK, 0); c.lineTo(x * BLOCK, ROWS * BLOCK); }
    c.stroke();
    if (!game) return;
    for (let r = 0; r < ROWS; r++)
        for (let x = 0; x < COLS; x++)
            if (game.grid[r][x]) drawBlock(c, x, r, COLORS[game.grid[r][x] - 1]);
}

function render() {
    ctx.clearRect(0, 0, boardCanvas.width, boardCanvas.height);

    ctx.save();
    if (shakeTimer > 0) ctx.translate(shakeX, shakeY);

    if (stackDirty) paintStack();
    ctx.drawImage(stackCanvas, 0, 0, COLS * BLOCK, ROWS * BLOCK);

    // Hard drop trail
    if (hardDropTrail) {
        const t = hardDropTrail.timer / hardDropTrail.total;
        const alpha = t < 0.2 ? (t / 0.2) * 0.3 : (1 - t) * 0.3;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = hardDropTrail.color;
        for (const cell of hardDropTrail.cells) {
            ctx.fillRect(cell.x * BLOCK + 2, cell.y * BLOCK + 2, BLOCK - 4, BLOCK - 4);
        }
        ctx.globalAlpha = 1;
    }

    // Lock flash: cells blink white 3 times
    if (lockFlash) {
        const t = lockFlash.timer / lockFlash.total;
        const alpha = Math.max(0, Math.sin(t * Math.PI * 3)) * (1 - t) * 0.85;
        if (alpha > 0) {
            ctx.globalAlpha = alpha;
            ctx.fillStyle = '#ffffff';
            for (const cell of lockFlash.cells) {
                ctx.fillRect(cell.x * BLOCK, cell.y * BLOCK, BLOCK, BLOCK);
            }
            ctx.globalAlpha = 1;
        }
    }

    // Level-up flash: whole board pulses twice
    if (levelUpFlash) {
        const t = levelUpFlash.timer / levelUpFlash.total;
        const p1 = Math.max(0, 1 - t / 0.2);
        const p2 = Math.max(0, 1 - Math.abs(t - 0.35) / 0.15);
        const alpha = Math.max(p1, p2 * 0.5) * 0.45;
        if (alpha > 0) {
            ctx.globalAlpha = alpha;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, COLS * BLOCK, ROWS * BLOCK);
            ctx.globalAlpha = 1;
        }
    }

    // Line clear animation: flash bright then collapse rows
    const clearing = game && game.clearing;
    if (clearing) {
        const t = 1 - game.clearLeft / CLEAR_TIME;
        for (const r of clearing.rows) {
            if (t < 0.4) {
                // Phase 1: bright white flash
                const flashT = t / 0.4;
                ctx.globalAlpha = 1 - flashT * 0.3;
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, r * BLOCK, COLS * BLOCK, BLOCK);
                ctx.fillStyle = 'rgba(180,230,255,0.6)';
                ctx.fillRect(0, r * BLOCK, COLS * BLOCK, BLOCK);
            } else {
                // Phase 2: collapse inward (shrink height to 0)
                const collapseT = (t - 0.4) / 0.6;
                const h = BLOCK * (1 - collapseT);
                const yOff = r * BLOCK + (BLOCK - h) / 2;
                ctx.globalAlpha = 1 - collapseT * 0.8;
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, yOff, COLS * BLOCK, h);
            }
        }
        ctx.globalAlpha = 1;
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
        const n = parseInt(COLORS[piece.idx].slice(1), 16);
        const luma = (0.21 * (n >> 16) + 0.72 * (n >> 8 & 255) + 0.07 * (n & 255)) / 255;
        const lineAlpha = luma < 0.1 ? 0.9 : 0.35 + 0.3 * (1 - luma);   // dark colours need more, blue most
        const line = Math.max(1, Math.round(DPR)) / DPR;
        const filled = (r, c) => piece.shape[r] && piece.shape[r][c];
        ctx.fillStyle = COLORS[piece.idx];
        for (let r = 0; r < piece.shape.length; r++)
            for (let c = 0; c < piece.shape[r].length; c++) {
                if (!filled(r, c)) continue;
                const x = (piece.x + c) * BLOCK, y = (gy + r) * BLOCK;
                ctx.globalAlpha = luma < 0.1 ? 0.18 : 0.09;
                ctx.fillRect(x, y, BLOCK, BLOCK);
                ctx.globalAlpha = lineAlpha;
                if (!filled(r - 1, c)) ctx.fillRect(x, y, BLOCK, line);
                if (!filled(r + 1, c)) ctx.fillRect(x, y + BLOCK - line, BLOCK, line);
                if (!filled(r, c - 1)) ctx.fillRect(x, y, line, BLOCK);
                if (!filled(r, c + 1)) ctx.fillRect(x + BLOCK - line, y, line, BLOCK);
            }
        ctx.globalAlpha = 1;
    }

    for (let r = 0; r < piece.shape.length; r++)
        for (let c = 0; c < piece.shape[r].length; c++)
            if (piece.shape[r][c]) drawBlock(ctx, piece.x + c, piece.y + r, COLORS[piece.idx]);

    // Piece enter flash: quick bright pop, eases out
    if (pieceEnterAnim > 0) {
        const t = pieceEnterAnim / 180;
        const flashAlpha = t * t * 0.75; // quadratic ease-out
        ctx.globalAlpha = flashAlpha;
        ctx.fillStyle = '#ffffff';
        for (let r = 0; r < piece.shape.length; r++)
            for (let c = 0; c < piece.shape[r].length; c++)
                if (piece.shape[r][c])
                    ctx.fillRect((piece.x + c) * BLOCK + 1, (piece.y + r) * BLOCK + 1, BLOCK - 2, BLOCK - 2);
        ctx.globalAlpha = 1;
    }

    drawMessages();
    ctx.restore();
}

function updateUI() {
    const best = highScores.length > 0 ? highScores[0].score : 0;
    spinValue('score-val', game.score);
    spinValue('level-val', game.level + 1);
    spinValue('lines-val', game.linesCleared);
    spinValue('best-val', best);
    updateMobileUI();
}

// Rolling numbers: every digit is a 0-9 column that CSS slides to the right line.
// Places the value doesn't reach yet are collapsed, then widen and fade in.
const PLACES = 8;
const rollers = {};
function spinValue(id, newVal) {
    let roller = rollers[id];
    if (!roller) {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.add('rolling');
        el.setAttribute('role', 'img');
        const digits = Array.from({ length: PLACES }, () => {
            const d = document.createElement('span');
            d.className = 'digit';
            return d;
        });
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
    const soft = touchDrop ?? (keyHeld['ArrowDown'] || keyHeld['s'] ? SOFT_MAX : 0);
    if (soft !== game.soft && !game.clearing) setSoftDrop(soft);

    // The rules count whole milliseconds
    partMs += dt;
    const ms = Math.floor(partMs);
    partMs -= ms;
    game.advance(ms);
    if (!gameRunning) return;

    // DAS/ARR
    if (!game.clearing) {
        for (const key of ['ArrowLeft', 'ArrowRight', 'a', 'd']) {
            if (keyHeld[key] && ts - keyPress[key] >= DAS && ts - keyRepeat[key] >= ARR) {
                keyRepeat[key] = ts;
                movePiece(key === 'ArrowLeft' || key === 'a' ? -1 : 1);
            }
        }
    }

    // Shake timer: regenerate offset each frame for jitter feel
    if (shakeTimer > 0) {
        shakeTimer = Math.max(0, shakeTimer - dt);
        const decay = shakeTimer / 350;
        shakeX = (Math.random() - 0.5) * 2 * shakeAmt * decay;
        shakeY = (Math.random() - 0.5) * 2 * shakeAmt * decay;
    }
    // Advance trail/flash timers
    if (hardDropTrail) {
        hardDropTrail.timer += dt;
        if (hardDropTrail.timer >= hardDropTrail.total) hardDropTrail = null;
    }
    if (lockFlash) {
        lockFlash.timer += dt;
        if (lockFlash.timer >= lockFlash.total) lockFlash = null;
    }
    if (levelUpFlash) {
        levelUpFlash.timer += dt;
        if (levelUpFlash.timer >= levelUpFlash.total) levelUpFlash = null;
    }
    if (pieceEnterAnim > 0) pieceEnterAnim = Math.max(0, pieceEnterAnim - dt);

    // Update messages: scale pops in then settles to 1
    for (const m of messages) {
        const f = dt / 16.67; // same speed on 60 Hz and 120 Hz screens
        m.y += m.vy * f;
        m.vy *= Math.pow(0.92, f); // decelerate
        m.life -= f;
        m.alpha = Math.min(1, Math.max(0, m.life / 40));
        m.scale = Math.max(1, m.scale - 0.04 * f);
    }
    messages = messages.filter(m => m.life > 0);

    // Live rank target: check if we just passed someone
    if (rankTarget && game.score > rankTarget.score) {
        spawnMessage(`YOU PASSED ${rankTarget.name}!`);
        playSound('./sounds/levelUp.mp3', 0.5);
        const nextIdx = rankTarget.rank - 2;
        rankTarget = nextIdx >= 0 ? { ...rankBoard[nextIdx], rank: nextIdx + 1 } : null;
    }

    // Skip drawing when nothing on the board has changed
    const { piece } = game;
    const animating = game.clearing || hardDropTrail || lockFlash || levelUpFlash || pieceEnterAnim > 0 || shakeTimer > 0 || messages.length;
    const frameKey = animating || stackDirty ? '' : `${piece.idx},${piece.x},${piece.y},${game.pieceRotation}`;
    if (!frameKey || frameKey !== lastFrameKey) render();
    lastFrameKey = frameKey;
    if (gameRunning) animFrame = requestAnimationFrame(gameLoop);
}

// ─── INPUT ───────────────────────────────────────────────────────────────────
function togglePause() {
    if (!gameRunning) return;
    gamePaused = !gamePaused;
    const po = document.getElementById('pause-overlay');
    if (gamePaused) {
        releaseInput();
        po.style.display = 'flex';
        cancelAnimationFrame(animFrame);
        bgMusic.pause();
    } else {
        po.style.display = 'none';
        document.getElementById('confirm-panel').style.display = 'none';
        document.getElementById('pause-main-btns').style.display = '';
        lastTime = null;
        bgMusic.play().catch(() => { });
        animFrame = requestAnimationFrame(gameLoop);
    }
}

function releaseInput() {
    for (const k in keyHeld) keyHeld[k] = false;
    touchDrop = null;
    drag = null;
}
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => { if (document.hidden && !gamePaused) togglePause(); });

// Letters work with Caps Lock on
const keyName = e => e.key.length === 1 ? e.key.toLowerCase() : e.key;

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { togglePause(); e.preventDefault(); return; }
    if (!gameRunning || gamePaused) return;
    const key = keyName(e);
    const now = performance.now();

    if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'a', 'd', 's'].includes(key) && !keyHeld[key]) {
        keyHeld[key] = true;
        keyPress[key] = now;
        keyRepeat[key] = now;
        if (key === 'ArrowLeft' || key === 'a') { movePiece(-1); e.preventDefault(); }
        if (key === 'ArrowRight' || key === 'd') { movePiece(1); e.preventDefault(); }
        if (key === 'ArrowDown' || key === 's') { stepDown(); e.preventDefault(); }
        return;
    }

    switch (key) {
        case 'ArrowUp':
        case 'w': if (!e.repeat) rotatePiece(false); e.preventDefault(); break;
        case 'z':
        case 'Control': if (!e.repeat) rotatePiece(true); e.preventDefault(); break;
        case ' ': if (!e.repeat) hardDrop(); e.preventDefault(); break;
        case 'Shift':
        case 'ShiftLeft':
        case 'ShiftRight':
        case 'c':
        if (!e.repeat) holdPiece(); e.preventDefault(); break;
    }
});

document.addEventListener('keyup', e => {
    const key = keyName(e);
    if (key in keyHeld) keyHeld[key] = false;
});

// ─── HIGH SCORE MANAGEMENT ───────────────────────────────────────────────────
function loadHighScores() {
    const rawScores = localStorage.getItem('tetrisHighScores');
    if (rawScores) {
        try {
            highScores = JSON.parse(rawScores);
            // Old saves can hold scores as text
            highScores = highScores
                .map(s => ({ name: s.name, score: parseInt(s.score), date: s.date || null }))
                .filter(s => !isNaN(s.score))
                .sort((a, b) => b.score - a.score);
            // In case MAX_HIGH_SCORES got smaller
            if (highScores.length > MAX_HIGH_SCORES) {
                highScores = highScores.slice(0, MAX_HIGH_SCORES);
            }
        } catch (e) {
            console.error("Failed to parse high scores from localStorage", e);
            highScores = [];
        }
    }
    highScore = highScores.length > 0 ? highScores[0].score : 0;
    localStorage.setItem('tetrisHigh', highScore);
}

function saveHighScores() {
    localStorage.setItem('tetrisHighScores', JSON.stringify(highScores));
}

// The world's best when the score server answers, otherwise the ones on this device
const shownScores = () => worldScores || highScores;

function displayHighScores() {
    document.getElementById('highscores-title').textContent = worldScores ? 'WORLD SCORES' : 'HIGH SCORES';
    document.getElementById('manage-scores-link').textContent = worldScores ? 'my scores and code' : 'manage scores';
    const highscoresList = document.getElementById('highscores-list');
    highscoresList.innerHTML = '';
    
    if (shownScores().length === 0) {
        const li = document.createElement('li');
        li.style.cssText = 'text-align:center; padding: 20px;';
        li.textContent = 'No high scores yet!';
        highscoresList.appendChild(li);
        return;
    }

    shownScores().forEach((entry, index) => {
        const li = document.createElement('li');
        li.className = 'highscore-item';
        
        const rank = document.createElement('span'); rank.className = 'hs-rank'; rank.textContent = (index + 1) + '.';
        const ename = document.createElement('span'); ename.className = 'hs-name'; ename.textContent = entry.name;
        const esc = document.createElement('span'); esc.className = 'hs-score'; esc.textContent = entry.score;
        const edate = document.createElement('span'); edate.className = 'hs-date';
        if (entry.date) {
            const d = new Date(entry.date);
            edate.textContent = timeAgo(entry.date);
            const full = document.createElement('span');
            full.className = 'hs-full';
            full.textContent = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
            edate.appendChild(full);
        }
        li.append(rank, ename, esc, edate);
        highscoresList.appendChild(li);
    });
}

// ─── INIT / RESTART ──────────────────────────────────────────────────────────
function initGame() {
    const overlayH1 = document.getElementById('overlay').querySelector('h1');
    overlayH1.classList.remove('gameover');
    overlayH1.innerHTML = '';
    ['T','E','T','R','I','S'].forEach(ch => {
        const s = document.createElement('span');
        s.textContent = ch;
        overlayH1.appendChild(s);
    });
    document.getElementById('start-btn').textContent = 'START GAME';
    document.getElementById('overlay').style.display = 'none';
    document.getElementById('final-score').style.display = 'none';
    document.getElementById('new-highscore-entry').style.display = 'none';
    document.getElementById('highscores-display').style.display = 'none';
    stackDirty = true; releaseInput();
    ticket = takeTicket();      // from the score server; without one the game only counts on this device
    game = new Game({ rows: ROWS, seed: ticket ? ticket.seed : Math.floor(Math.random() * 2 ** 32), on: gameEvents });
    messages = [];
    lastTime = null; partMs = 0;
    gameRunning = true;
    gamePaused = false;
    shakeTimer = 0; shakeAmt = 0; shakeX = 0; shakeY = 0;
    hardDropTrail = null;
    lockFlash = null;
    pieceEnterAnim = 0;
    levelUpFlash = null;
    rankTarget = null;
    rankBoard = shownScores();
    if (rankBoard.length) rankTarget = { ...rankBoard[rankBoard.length - 1], rank: rankBoard.length };
    setScoreStatus('');
    document.getElementById('pause-overlay').style.display = 'none';
    game.start();
    renderHold();
    updateUI();
    bgMusic.currentTime = 0;
    bgMusic.play().catch(() => { });
}

function endGame() {
    if (!gameRunning) return;
    const { score } = game;
    gameRunning = false;
    cancelAnimationFrame(animFrame);
    animFrame = null;
    bgMusic.pause();
    bgMusic.currentTime = 0;

    const highscoresEntryDiv = document.getElementById('new-highscore-entry');
    const playerNameInput = document.getElementById('player-name-input');
    
    const previousBest = highScores.length > 0 ? highScores[0].score : 0;

    document.getElementById('code-entry').style.display = 'none';
    let isNewHighScoreForTable = false;
    if (score > 0 && (highScores.length < MAX_HIGH_SCORES || score > highScores[highScores.length - 1].score)) {
        isNewHighScoreForTable = true;
        const isTopScore = highScores.length === 0 || score > highScores[0].score;
        document.getElementById('highscore-entry-label').textContent = isTopScore ? 'NEW HIGH SCORE!' : 'LEADERBOARD WORTHY!';
        highscoresEntryDiv.style.display = 'flex';
        playerNameInput.value = localStorage.getItem('tetrisPlayerName') || '';
        document.getElementById('start-btn').style.display = 'none';
    } else {
        highscoresEntryDiv.style.display = 'none';
    }

    const finalScoreElement = document.getElementById('final-score');
    finalScoreElement.style.display = 'flex';

    finalScoreElement.textContent = '';
    const makeNum = v => { const s = document.createElement('span'); s.className = 'num'; s.textContent = v; return s; };
    const makeText = (v, cls = '') => { const s = document.createElement('span'); s.className = 'txt ' + cls; s.textContent = v; return s; };
    if (score > previousBest)
        finalScoreElement.append(makeText('Score:'), makeNum(score), makeText('|'), makeText('New Best:', 'best'), makeNum(score));
    else
        finalScoreElement.append(makeText('Score:'), makeNum(score), makeText('|'), makeText('Best:'), makeNum(previousBest));

    const overlayH1 = document.getElementById('overlay').querySelector('h1');
    overlayH1.classList.add('gameover');
    overlayH1.innerHTML = '';
    'GAME OVER'.split('').forEach(ch => {
        const s = document.createElement('span');
        s.textContent = ch;
        overlayH1.appendChild(s);
    });
    document.getElementById('start-btn').textContent = 'PLAY AGAIN';
    document.getElementById('overlay').style.display = 'flex';

    // Slide the game over screen in
    if (typeof gsap !== 'undefined') {
        const h1  = document.querySelector('#overlay h1');
        const fs  = document.getElementById('final-score');
        const btns = Array.from(document.querySelectorAll('#overlay button')).filter(b => b.style.display !== 'none');
        gsap.fromTo(h1,  { scale: 1.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.35, ease: 'back.out(2)' });
        if (fs)           gsap.fromTo(fs,   { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.3, delay: 0.25, ease: 'power2.out' });
        if (btns.length)  gsap.fromTo(btns, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.3, delay: 0.4, stagger: 0.08, ease: 'power2.out', clearProps: 'transform' });
    }

    document.getElementById('highscores-display').style.display = 'block';
    displayHighScores();

    if (!isNewHighScoreForTable) {
        document.getElementById('start-btn').style.display = 'block';
    } else if (!playerNameInput.value && !hasTouch) {
        // Only a first-time player needs to type. Otherwise leave the box alone, so keys
        // still being pressed from the game don't end up in the name.
        playerNameInput.focus();
    }
}

document.getElementById('resume-btn').addEventListener('click', () => {
    togglePause();
});

document.getElementById('new-game-btn').addEventListener('click', () => {
    document.getElementById('confirm-panel').style.display = 'block';
    document.getElementById('pause-main-btns').style.display = 'none';
});

document.getElementById('confirm-yes').addEventListener('click', () => {
    document.getElementById('confirm-panel').style.display = 'none';
    document.getElementById('pause-main-btns').style.display = '';
    document.getElementById('pause-overlay').style.display = 'none';
    gamePaused = false;
    cancelAnimationFrame(animFrame);
    initGame();
    animFrame = requestAnimationFrame(gameLoop);
});

document.getElementById('confirm-no').addEventListener('click', () => {
    document.getElementById('confirm-panel').style.display = 'none';
    document.getElementById('pause-main-btns').style.display = '';
});

document.getElementById('mute-btn').addEventListener('click', () => {
    isMuted = !isMuted;
    bgMusic.muted = isMuted;
    document.getElementById('mute-icon-on').style.display = isMuted ? 'none' : 'inline-block';
    document.getElementById('mute-icon-off').style.display = isMuted ? 'inline-block' : 'none';
    document.getElementById('mute-label').textContent = isMuted ? 'SOUND OFF' : 'SOUND ON';
    document.getElementById('mute-btn').classList.toggle('muted', isMuted);
});

document.getElementById('skip-save-btn').addEventListener('click', () => {
    document.getElementById('new-highscore-entry').style.display = 'none';
    document.getElementById('start-btn').style.display = 'block';
    const overlayH1 = document.getElementById('overlay').querySelector('h1');
    overlayH1.classList.remove('gameover');
    overlayH1.innerHTML = '';
    ['T','E','T','R','I','S'].forEach(ch => {
        const s = document.createElement('span');
        s.textContent = ch;
        overlayH1.appendChild(s);
    });
});

document.getElementById('start-btn').addEventListener('click', async () => {
    if (!nextTicket && ticketRequest) {
        const waitingFor = game;
        await Promise.race([ticketRequest, new Promise(done => setTimeout(done, 1000))]);
        if (gameRunning || game !== waitingFor) return;     // clicked twice
    }
    cancelAnimationFrame(animFrame);
    initGame();
    animFrame = requestAnimationFrame(gameLoop);
});

const setScoreStatus = text => { document.getElementById('score-status').textContent = text; };

// Send the finished game to the score server. Returns the name to save it under,
// or null when the player has to pick another one.
async function addToWorldScores(name) {
    if (!SCORE_SERVER) return name;
    if (!ticket) { setScoreStatus('OFFLINE GAME, SAVED ON THIS DEVICE'); return name; }
    const played = game;
    const say = text => { if (game === played) setScoreStatus(text); };     // not over a newer game
    const entry = { ticket: ticket.ticket, rules: ticket.rules, rows: game.rows, log: game.log, name };
    say('SENDING...');
    try {
        const { name: saved, rank } = await sendGame(entry);
        say(`YOU ARE NUMBER ${rank} IN THE WORLD`);
        return name ? saved : name;
    } catch (e) {
        if (e.refused === 'taken') {
            say('NAME TAKEN. YOURS? USE YOUR CODE');
            if (game === played) document.getElementById('code-entry').style.display = 'flex';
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
document.getElementById('use-code-btn').addEventListener('click', async () => {
    const box = document.getElementById('code-input'), played = game;
    if (submitting || !box.value.trim()) { box.focus(); return; }
    submitting = true;
    setScoreStatus('CHECKING...');
    let problem = '';
    try { await useCode(box.value); } catch (e) { problem = e.refused ? 'WRONG CODE' : 'NO CONNECTION, TRY AGAIN'; }
    submitting = false;
    if (game !== played) return;
    if (problem) { setScoreStatus(problem); box.focus(); return; }
    document.getElementById('code-entry').style.display = 'none';
    document.getElementById('submit-name-btn').click();
});

// Save the score under the typed name, one entry per player
let submitting = false;
document.getElementById('submit-name-btn').addEventListener('click', async () => {
    if (submitting) return;
    const playerNameInput = document.getElementById('player-name-input');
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

    const normalizedName = playerName.toLowerCase();
    const existingEntryIndex = highScores.findIndex(s => s.name.toLowerCase() === normalizedName);
    // Same player, whatever the capitals: keep the spelling already on the board
    if (existingEntryIndex !== -1) playerName = highScores[existingEntryIndex].name;
    if (typed) localStorage.setItem('tetrisPlayerName', playerName);

    if (existingEntryIndex !== -1) {
        // Known player: keep the better score
        if (score > highScores[existingEntryIndex].score) {
            highScores[existingEntryIndex].score = score;
            highScores[existingEntryIndex].date = Date.now();
        } else {
            spawnMessage("Personal best not beaten");
        }
    } else {
        highScores.push({ name: playerName, score: score, date: Date.now() });
    }

    highScores.sort((a, b) => b.score - a.score);
    if (highScores.length > MAX_HIGH_SCORES) {
        highScores = highScores.slice(0, MAX_HIGH_SCORES);
    }

    saveHighScores();
    displayHighScores();
    if (game !== played) return;        // already playing the next one

    document.getElementById('new-highscore-entry').style.display = 'none';
    document.getElementById('start-btn').style.display = 'block';
    const overlayH1 = document.getElementById('overlay').querySelector('h1');
    overlayH1.classList.remove('gameover');
    overlayH1.innerHTML = '';
    ['T','E','T','R','I','S'].forEach(ch => {
        const s = document.createElement('span');
        s.textContent = ch;
        overlayH1.appendChild(s);
    });
    updateUI();
});

document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.repeat || e.target.closest('button, a')) return;
    if (document.getElementById('new-highscore-entry').style.display === 'flex')
        document.getElementById(e.target.id === 'code-input' ? 'use-code-btn' : 'submit-name-btn').click();
});

loadHighScores();
displayHighScores();
document.getElementById('highscores-display').style.display = 'block';
spinValue('best-val', highScore);
render();
document.fonts.load('20px SegDigits', '0');     // only used on the board, where fonts don't load by themselves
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
function setupBtn(id, action, key) {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener('pointerdown', e => {
        e.preventDefault();
        btn.classList.add('pressed');
        if (!gameRunning || gamePaused) return;
        action();
        if (key) { keyHeld[key] = true; keyPress[key] = keyRepeat[key] = performance.now(); }
    });
    const up = () => { btn.classList.remove('pressed'); if (key) keyHeld[key] = false; };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(type, up);
    btn.addEventListener('contextmenu', e => e.preventDefault());
}
setupBtn('tb-left', () => movePiece(-1), 'ArrowLeft');
setupBtn('tb-right', () => movePiece(1), 'ArrowRight');
setupBtn('tb-down', () => stepDown(), 'ArrowDown');
setupBtn('tb-rotate', () => rotatePiece(false));
setupBtn('tb-hard', () => hardDrop());
setupBtn('tb-hold', () => holdPiece());
setupBtn('m-hold', () => holdPiece());
document.getElementById('m-pause').addEventListener('click', togglePause);

// ─── TOUCH GESTURES ──────────────────────────────────────────────────────────
// First finger:  drag sideways to move, drag down to drop faster (stays on until
//                you lift), flick down to hard drop, flick up to hold, tap to rotate.
// While it is dropping: nudge the same finger up, or tap a second finger, to rotate.
const TAP_SLOP = 10;            // px a tap may wander
const DROP_START = 22;          // px down before the fast drop starts
const NUDGE = 13;               // px up that counts as a rotate nudge
const FLICK_MS = 260;
const FLICK_SPEED = 0.55;       // px per ms

const SLIP_MS = 80;             // sideways slips this soon before a pull down are undone

let drag = null;

// A thumb rarely pulls straight down. When a drop starts, find where the finger turned
// downwards and undo any column change that came from a small slip around that point.
function undoSlip(x, y, step) {
    const path = drag.path;
    if (!path.length) return;
    let turn = path.length - 1;
    while (turn > 0 && y - path[turn].y < DROP_START - 6) turn--;
    let before = turn;
    while (before > 0 && path[turn].t - path[before].t < SLIP_MS) before--;
    for (const p of [path[before], path[turn]]) {
        if (Math.abs(x - p.x) < step * 0.8) { returnToColumn(p.col); break; }
    }
    if (game.piece.x === drag.startCol) drag.sideways = false;   // can still be a flick
}

document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !gameRunning || gamePaused || e.target.closest('button, #m-hold')) return;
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
        y: e.clientY,           // anchor for starting a drop
        low: e.clientY,         // lowest point since the last nudge
        armed: true, dropping: false, moved: false, sideways: false, spent: false,
    };
});

document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id || !gameRunning || gamePaused) return;
    const { clientX: x, clientY: y } = e;
    // New piece under the same finger: start over from here
    if (drag.piece !== game.piece) {
        if (drag.dropping) { drag.dropping = false; drag.spent = true; }
        drag.piece = game.piece;
        drag.y = y;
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
        if (!drag.dropping) { drag.sideways = true; drag.y = Math.max(drag.y, y - DROP_START / 2); }
    }

    if (!drag.dropping) {
        if (y < drag.y) drag.y = y;
        if (y - drag.y > DROP_START && !game.clearing) {
            undoSlip(x, y, step);
            drag.x = x;             // sideways distance so far doesn't count during the drop
            drag.dropping = drag.armed = true;
            drag.low = y;
            setSoftDrop(SOFT_MAX, true);    // first row drops at once
        }
    }
    if (drag.dropping) {
        // The further down you pull, the faster it goes
        const pull = Math.min(1, Math.max(0, (y - drag.y - DROP_START) / 130));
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
    if (e.type === 'pointercancel' || !gameRunning || gamePaused) return;
    const time = e.timeStamp - d.startT;
    const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
    if (!d.moved && time < 350) { rotatePiece(); return; }
    // Flicks act only on the piece they started on
    if (d.spent || d.piece !== game.piece || d.sideways || time > FLICK_MS) return;
    if (Math.abs(dy) < 36 || Math.abs(dy) < Math.abs(dx) * 1.4 || Math.abs(dy) / time < FLICK_SPEED) return;
    if (dy > 0) {
        returnToColumn(d.startCol);     // a slanted flick still drops where the piece was
        hardDrop();
    } else holdPiece();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// The same numbers in the phone's bar
function updateMobileUI() {
    spinValue('m-score', game.score);
    spinValue('m-level', game.level + 1);
    spinValue('m-lines', game.linesCleared);
}

// Stop the page scrolling or zooming while playing
document.body.addEventListener('touchmove', e => {
    if (gameRunning && !gamePaused) e.preventDefault();
}, { passive: false });
document.addEventListener('gesturestart', e => { if (gameRunning) e.preventDefault(); });
