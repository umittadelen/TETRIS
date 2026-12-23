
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
const COLS = 10;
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

// Pieces use SRS-standard bounding boxes so rotation centres are stable:
//   I → 4×4,  O → 3×3,  all others → 3×3
const SHAPES = [
    // I  (state-0: row 1 of 4-row box)
    [[0, 0, 0, 0],
     [1, 1, 1, 1],
     [0, 0, 0, 0],
     [0, 0, 0, 0]],
    // J
    [[1, 0, 0],
     [1, 1, 1],
     [0, 0, 0]],
    // L
    [[0, 0, 1],
     [1, 1, 1],
     [0, 0, 0]],
    // O  (3×3 box, minos at cols 1-2 so at spawn x=3 they land on board cols 4-5)
    [[0, 1, 1],
     [0, 1, 1],
     [0, 0, 0]],
    // S
    [[0, 1, 1],
     [1, 1, 0],
     [0, 0, 0]],
    // T
    [[0, 1, 0],
     [1, 1, 1],
     [0, 0, 0]],
    // Z
    [[1, 1, 0],
     [0, 1, 1],
     [0, 0, 0]],
];

// Tetris guideline speed: (0.8 - (level-1)*0.007)^(level-1) seconds, level is 1-based
function getGuidelineSpeed(lv) {
    const l = lv + 1; // lv is 0-based internally
    return Math.pow(0.8 - (l - 1) * 0.007, l - 1) * 1000;
}

// SRS kick tables — states: 0=spawn, 1=CW(R), 2=180, 3=CCW(L)
// dx=right positive, dy=down positive (canvas coords, wiki +y=up is negated)
const KICKS_JLSTZ = {
    '0>1': [[ 0,0],[-1, 0],[-1,-1],[0, 2],[-1, 2]],  // 0->R
    '1>0': [[ 0,0],[ 1, 0],[ 1, 1],[0,-2],[ 1,-2]],  // R->0
    '1>2': [[ 0,0],[ 1, 0],[ 1, 1],[0,-2],[ 1,-2]],  // R->2
    '2>1': [[ 0,0],[-1, 0],[-1,-1],[0, 2],[-1, 2]],  // 2->R
    '2>3': [[ 0,0],[ 1, 0],[ 1,-1],[0, 2],[ 1, 2]],  // 2->L
    '3>2': [[ 0,0],[-1, 0],[-1, 1],[0,-2],[-1,-2]],  // L->2
    '3>0': [[ 0,0],[-1, 0],[-1, 1],[0,-2],[-1,-2]],  // L->0
    '0>3': [[ 0,0],[ 1, 0],[ 1,-1],[0, 2],[ 1, 2]],  // 0->L
};
const KICKS_I = {
    '0>1': [[ 0,0],[-2, 0],[ 1, 0],[-2, 1],[ 1,-2]],  // 0->R
    '1>0': [[ 0,0],[ 2, 0],[-1, 0],[ 2,-1],[-1, 2]],  // R->0
    '1>2': [[ 0,0],[-1, 0],[ 2, 0],[-1,-2],[ 2, 1]],  // R->2
    '2>1': [[ 0,0],[ 1, 0],[-2, 0],[ 1, 2],[-2,-1]],  // 2->R
    '2>3': [[ 0,0],[ 2, 0],[-1, 0],[ 2,-1],[-1, 2]],  // 2->L
    '3>2': [[ 0,0],[-2, 0],[ 1, 0],[-2, 1],[ 1,-2]],  // L->2
    '3>0': [[ 0,0],[ 1, 0],[-2, 0],[ 1, 2],[-2,-1]],  // L->0
    '0>3': [[ 0,0],[-1, 0],[ 2, 0],[-1,-2],[ 2, 1]],  // 0->L
};
const NEXT_QUEUE_SIZE = 3;

// DAS/ARR (guideline: DAS 167ms, ARR 33ms)
const DAS = 167;
const ARR = 33;
const SOFT_DROP_SPEED = 50; // ms per row (guideline: 20× gravity)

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
    if (nextQueue) { renderNext(); renderHold(); }
    render();
}
let relayoutId = 0;
window.addEventListener('resize', () => {
    cancelAnimationFrame(relayoutId);
    relayoutId = requestAnimationFrame(relayout);
});

// ─── GAME STATE ──────────────────────────────────────────────────────────────
let grid, piece, nextQueue, heldIdx, canHold;
let score, level, linesCleared, combo, b2b;
let lastActionRotation, pieceRotation, lastKick = 0;
let bag;
let dropTimer, softDropTimer, lastTime;
let messages = [];
let gameRunning = false;
let gamePaused = false;
let animFrame;
let stackDirty = true;     // settled blocks changed, repaint the cached layer
let lastFrameKey = '';     // what the last drawn frame looked like
let queuedRotation = 0;    // rotate pressed during a line clear, applied to the next piece
let touchDrop = null;      // ms per row while a finger is dragging down

// Lock delay
const LOCK_DELAY = 500;
const MAX_LOCK_RESETS = 15;
let lockTimer = 0, lockDelayActive = false, lockResets = 0;

// Line clear animation
let lineClearAnim = null; // { rows, timer, total, num, lv, prevB2b }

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

// High score (single best score for the "Best" display)
let highScore = parseInt(localStorage.getItem('tetrisHigh') || '0');

// High scores table data
let highScores = [];
const MAX_HIGH_SCORES = 6; // Limit the number of high scores in the table

// Key state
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

function getSpeed() {
    return Math.max(17, getGuidelineSpeed(level));
}

function nextFromBag() {
    if (!bag.length) {
        bag = [...Array(SHAPES.length).keys()];
        // shuffle
        for (let i = bag.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [bag[i], bag[j]] = [bag[j], bag[i]];
        }
    }
    return bag.pop();
}

function rotateCW(shape) {
    const rows = shape.length, cols = shape[0].length;
    const result = Array.from({ length: cols }, () => Array(rows).fill(0));
    for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
            result[c][rows - 1 - r] = shape[r][c];
    return result;
}

function rotateCCW(shape) {
    const rows = shape.length, cols = shape[0].length;
    const result = Array.from({ length: cols }, () => Array(rows).fill(0));
    for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
            result[cols - 1 - c][r] = shape[r][c];
    return result;
}

function collides(px, py, shape) {
    for (let r = 0; r < shape.length; r++)
        for (let c = 0; c < shape[r].length; c++)
            if (shape[r][c]) {
                const x = px + c, y = py + r;
                if (x < 0 || x >= COLS || y >= ROWS) return true;
                if (y >= 0 && grid[y][x] !== null) return true;
            }
    return false;
}

function cellOccupied(r, c) {
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return true;
    return grid[r][c] !== null;
}

// ─── PIECE MANAGEMENT ────────────────────────────────────────────────────────
function resetPieceState() {
    lastActionRotation = false;
    pieceRotation = 0;
    lockResets = 0;
    lockDelayActive = false; lockTimer = 0;
    dropTimer = 0; softDropTimer = 0;
    touchDrop = null;      // a held drag never slams the next piece down
}

function newPiece() {
    const idx = nextQueue.shift();
    nextQueue.push(nextFromBag());
    piece = {
        idx,
        shape: SHAPES[idx].map(r => [...r]),
        x: Math.floor((COLS - SHAPES[idx][0].length) / 2),
        y: 0,
        rot: 0,
    };
    canHold = true;
    resetPieceState();
    if (collides(piece.x, piece.y, piece.shape)) {
        endGame();
        return;
    }
    pieceEnterAnim = 180;
    renderNext();
    if (queuedRotation) { const r = queuedRotation; queuedRotation = 0; rotatePiece(r < 0); }
}

function tryRotate(rotated, newRot) {
    const key = `${pieceRotation}>${newRot}`;
    const kicks = piece.idx === 0 ? KICKS_I[key] : KICKS_JLSTZ[key];
    for (const [i, [dx, dy]] of (kicks || [[0,0]]).entries()) {
        if (!collides(piece.x + dx, piece.y + dy, rotated)) {
            piece.x += dx; piece.y += dy;
            piece.shape = rotated;
            pieceRotation = newRot;
            lastActionRotation = true;
            lastKick = i;
            if (lockDelayActive && lockResets < MAX_LOCK_RESETS) { lockTimer = 0; lockResets++; }
            return;
        }
    }
}

function rotatePiece(ccw = false) {
    if (lineClearAnim) { queuedRotation = ccw ? -1 : 1; return; }
    if (piece.idx === 3) return; // O – no rotation
    const newRot = ccw ? (pieceRotation + 3) % 4 : (pieceRotation + 1) % 4;
    tryRotate(ccw ? rotateCCW(piece.shape) : rotateCW(piece.shape), newRot);
}

function holdPiece() {
    if (lineClearAnim) return;
    if (!canHold) return;
    canHold = false;
    if (heldIdx === null) {
        heldIdx = piece.idx;
        newPiece();
        canHold = false;
    } else {
        const tmp = heldIdx;
        heldIdx = piece.idx;
        piece = {
            idx: tmp,
            shape: SHAPES[tmp].map(r => [...r]),
            x: Math.floor((COLS - SHAPES[tmp][0].length) / 2),
            y: 0,
            rot: 0,
        };
        resetPieceState();
        if (collides(piece.x, piece.y, piece.shape)) { endGame(); }
    }
    renderHold();
}

function movePiece(dx, dy) {
    if (lineClearAnim) return false;
    if (!collides(piece.x + dx, piece.y + dy, piece.shape)) {
        piece.x += dx;
        piece.y += dy;
        if (dx !== 0) {
            lastActionRotation = false;
            playSound('./sounds/move.mp3');
            if (lockDelayActive && lockResets < MAX_LOCK_RESETS) {
                lockTimer = 0;
                lockResets++;
            }
        }
        if (dy > 0) { lastActionRotation = false; dropTimer = 0; lockDelayActive = false; lockTimer = 0; }
        return true;
    } else if (dy > 0) {
        if (!lockDelayActive) { lockDelayActive = true; lockTimer = 0; }
        return false;
    }
    return false;
}

function hardDrop() {
    if (lineClearAnim) return;
    const startY = piece.y;
    let dist = 0;
    while (!collides(piece.x, piece.y + 1, piece.shape)) { piece.y++; dist++; }
    if (dist > 0) lastActionRotation = false;
    // Spawn trail cells from start to landing
    if (dist > 0) {
        const cells = [];
        for (let r = 0; r < piece.shape.length; r++)
            for (let c = 0; c < piece.shape[r].length; c++)
                if (piece.shape[r][c])
                    for (let dy = 0; dy < dist; dy++)
                        cells.push({ x: piece.x + c, y: startY + r + dy });
        hardDropTrail = { cells, color: COLORS[piece.idx], timer: 0, total: 60 };
    }
    lockDelayActive = false; lockTimer = 0;
    lockPiece(dist, true);
}

function ghostY() {
    let gy = piece.y;
    while (!collides(piece.x, gy + 1, piece.shape)) gy++;
    return gy;
}

// ─── T-SPIN DETECTION ────────────────────────────────────────────────────────
function detectTspin() {
    if (piece.idx !== 5 || !lastActionRotation) return null;
    const cy = piece.y + 1, cx = piece.x + 1;
    const corners = [
        cellOccupied(cy - 1, cx - 1), cellOccupied(cy - 1, cx + 1),
        cellOccupied(cy + 1, cx - 1), cellOccupied(cy + 1, cx + 1),
    ];
    const count = corners.filter(Boolean).length;
    if (count < 3) return null;
    const frontPairs = {
        0: [corners[0], corners[1]], // front = top  (flat side faces up at spawn)
        1: [corners[1], corners[3]], // front = right (after CW)
        2: [corners[2], corners[3]], // front = bottom (after 180)
        3: [corners[0], corners[2]], // front = left (after CCW)
    };
    const [f1, f2] = frontPairs[pieceRotation];
    return (f1 && f2) || lastKick === 4 ? 'tspin' : 'mini';
}

// ─── LOCK & CLEAR ────────────────────────────────────────────────────────────
function lockPiece(dropDist, isHard) {
    score += dropDist * (isHard ? 2 : 1);
    lockDelayActive = false; lockTimer = 0;
    const tspin = detectTspin();
    // Collect locked cells for flash
    const flashCells = [];
    for (let r = 0; r < piece.shape.length; r++)
        for (let c = 0; c < piece.shape[r].length; c++)
            if (piece.shape[r][c] && piece.y + r >= 0) {
                grid[piece.y + r][piece.x + c] = COLORS[piece.idx];
                flashCells.push({ x: piece.x + c, y: piece.y + r });
            }
    stackDirty = true;
    lockFlash = { cells: flashCells, timer: 0, total: 400 };
    playSound(isHard ? './sounds/drop.wav' : './sounds/land.wav');
    const animStarted = clearLines(tspin);
    if (!animStarted) newPiece();
    dropTimer = 0;
}

function clearLines(tspin) {
    const full = [];
    for (let r = 0; r < ROWS; r++)
        if (grid[r].every(c => c !== null)) full.push(r);
    const num = full.length;
    let lv = level + 1;
    const prevB2b = b2b;

    let actionScore = 0, msg = '', isDifficult = false;

    // Prioritize T-spin detection over TETRIS
    if (tspin === 'tspin') {
        // T-spin line clears (including T-spin triple)
        const sc = { 0: 400, 1: 800, 2: 1200, 3: 1600 };
        const ms = { 0: 'T-SPIN!', 1: 'T-SPIN SINGLE', 2: 'T-SPIN DOUBLE', 3: 'T-SPIN TRIPLE' };
        isDifficult = true;
        actionScore = (sc[num] || 0) * lv;
        msg = ms[num] || 'T-SPIN';
    } else if (tspin === 'mini') {
        // Mini T-spin (guideline: 0 lines=100, 1 line=200; no mini double)
        const sc = { 0: 100, 1: 200, 2: 400 };
        const ms = { 0: 'MINI T-SPIN', 1: 'MINI T-SPIN SINGLE', 2: 'MINI T-SPIN DOUBLE' };
        isDifficult = num > 0;
        actionScore = (sc[num] || 0) * lv;
        msg = ms[num] || 'MINI T-SPIN';
    } else if (num === 4) {
        // Only treat as TETRIS if not a T-spin
        const sc = { 4: 800 };
        const ms = { 4: 'TETRIS!' };
        isDifficult = true;
        actionScore = (sc[num] || 0) * lv;
        msg = ms[num] || '';
    } else {
        // Singles, doubles, triples
        const sc = { 1: 100, 2: 300, 3: 500 };
        const ms = { 1: 'SINGLE', 2: 'DOUBLE', 3: 'TRIPLE' };
        isDifficult = false;
        actionScore = (sc[num] || 0) * lv;
        msg = ms[num] || '';
    }

    if (actionScore > 0 || num > 0) {
        if (isDifficult && prevB2b && num > 0) {
            actionScore = Math.floor(actionScore * 1.5);
            msg += ' B2B!';
        }
        if (isDifficult && num > 0) b2b = true;
        else if (num > 0) b2b = false;

        score += actionScore;

        if (num > 0) {
            combo++;
            if (combo > 0) {
                score += 50 * combo;  // guideline combo bonus is flat (not level-scaled)
                msg += ` COMBO x${combo}`;
            }
        } else {
            combo = -1;
        }
        if (msg) spawnMessage(msg);
    } else {
        combo = -1;
    }

    if (num > 0) {
        // Shake on big clears
        if (num === 4 || tspin === 'tspin') triggerShake(num === 4 ? 8 : 5);
        // Start animation – actual row removal deferred to game loop
        playSound(num === 4 ? './sounds/fourLines.wav' : './sounds/lines.wav');
        lineClearAnim = { rows: full, timer: 0, total: 300, num, lv, prevB2b };
        linesCleared += num;
        const newLevel = Math.floor(linesCleared / 10);
        if (newLevel !== level) { level = newLevel; playSound('./sounds/levelUp.mp3'); lv = level + 1; levelUpFlash = { timer: 0, total: 600 }; spawnMessage('LEVEL UP!'); }
        updateUI();
        return true; // caller must NOT call newPiece yet
    }

    // Remove rows immediately when no animation (num === 0 case never reaches here, but safe)
    updateUI();
    return false;
}

// ─── FLOATING MESSAGES ───────────────────────────────────────────────────────
function spawnMessage(text) {
    let py = piece ? Math.max(piece.y * BLOCK + 20, BLOCK * 3) : ROWS * BLOCK * 0.35;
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
    drawMiniPiece(hctx, heldIdx, SIDE_W, SIDE_H);
    if (mhctx) drawMiniPiece(mhctx, heldIdx, M_SIDE_W, M_SIDE_H, M_MINI);
}
function renderNext() {
    const w = SIDE_W;
    const totalH = NEXT_QUEUE_SIZE * SIDE_H;
    nctx.clearRect(0, 0, w, totalH);
    const slotH = Math.floor(totalH / nextQueue.length);
    nextQueue.forEach((idx, i) => {
        const mini = i === 0 ? MINI : snapPx(MINI * 0.72);
        const shape = SHAPES[idx];
        const offX = snapPx((w - shape[0].length * mini) / 2);
        const offY = i * slotH + snapPx((slotH - shape.length * mini) / 2);
        for (let r = 0; r < shape.length; r++)
            for (let c = 0; c < shape[r].length; c++)
                if (shape[r][c])
                    drawBlockAt(nctx, offX + c * mini, offY + r * mini, mini, COLORS[idx], 1, false);
    });
    if (mnctx) drawMiniPiece(mnctx, nextQueue[0], M_SIDE_W, M_SIDE_H, M_MINI);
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
    if (!grid) return;
    for (let r = 0; r < ROWS; r++)
        for (let x = 0; x < COLS; x++)
            if (grid[r][x]) drawBlock(c, x, r, grid[r][x]);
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

    // Lock flash — cells blink white 3 times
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

    // Level-up flash — whole board pulses twice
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

    // Line clear animation — flash bright then collapse rows
    if (lineClearAnim) {
        const t = lineClearAnim.timer / lineClearAnim.total;
        for (const r of lineClearAnim.rows) {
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

    if (!gameRunning || lineClearAnim) {
        drawMessages();
        ctx.restore();
        return;
    }

    // Ghost piece: a faint fill and one dim line around the whole shape, so it
    // never looks like settled blocks
    const gy = ghostY();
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

    // Active piece
    for (let r = 0; r < piece.shape.length; r++)
        for (let c = 0; c < piece.shape[r].length; c++)
            if (piece.shape[r][c]) drawBlock(ctx, piece.x + c, piece.y + r, COLORS[piece.idx]);

    // Piece enter flash — quick bright pop, eases out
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

    // Floating messages
    drawMessages();
    ctx.restore();
}

function updateUI() {
    const best = highScores.length > 0 ? highScores[0].score : 0;
    spinValue('score-val', score);
    spinValue('level-val', level + 1);
    spinValue('lines-val', linesCleared);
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

    // Line clear animation (blocks gameplay while running)
    if (lineClearAnim) {
        lineClearAnim.timer += dt;
        if (lineClearAnim.timer >= lineClearAnim.total) {
            const { rows, num, lv, prevB2b } = lineClearAnim;
            // Remove all full rows first (bottom-to-top), then add empty rows at top
            for (const r of [...rows].sort((a, b) => b - a)) {
                grid.splice(r, 1);
            }
            for (let i = 0; i < rows.length; i++) {
                grid.unshift(Array(COLS).fill(null));
            }
            stackDirty = true;
            // Perfect clear check (after rows removed)
            if (grid.every(row => row.every(c => c === null))) {
                const pcBase = { 1: 800, 2: 1200, 3: 1800, 4: 2000 };
                let pcScore = (pcBase[num] || 0) * lv;
                if (num === 4 && prevB2b) pcScore = 3200 * lv;
                score += pcScore;
                spawnMessage('PERFECT CLEAR!');
                updateUI();
            }
            lineClearAnim = null;
            newPiece();
        }
    } else {
        // Gravity
        dropTimer += dt;
        if (dropTimer >= getSpeed()) {
            dropTimer = 0;
            movePiece(0, 1);
        }

        // Soft drop (held down key) — fixed 50ms per row, independent of gravity
        const softInterval = touchDrop ?? (keyHeld['ArrowDown'] || keyHeld['s'] ? SOFT_DROP_SPEED : null);
        if (softInterval !== null) {
            softDropTimer += dt;
            while (softInterval !== null && softDropTimer >= softInterval) {
                softDropTimer -= softInterval;
                if (movePiece(0, 1)) score += 1;
                else break;
            }
        } else {
            softDropTimer = 0;
        }

        // Lock delay
        if (lockDelayActive) {
            lockTimer += dt;
            if (lockTimer >= LOCK_DELAY) {
                lockDelayActive = false; lockTimer = 0;
                if (collides(piece.x, piece.y + 1, piece.shape)) lockPiece(0, false);
            }
        }

        // DAS/ARR
        const now = ts;
        for (const key of ['ArrowLeft', 'ArrowRight', 'a', 'd']) {
            if (keyHeld[key]) {
                if (now - keyPress[key] >= DAS && now - keyRepeat[key] >= ARR) {
                    keyRepeat[key] = now;
                    if (key === 'ArrowLeft' || key === 'a') movePiece(-1, 0);
                    if (key === 'ArrowRight' || key === 'd') movePiece(1, 0);
                }
            }
        }
    }

    // Shake timer — regenerate offset each frame for jitter feel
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

    // Update messages — scale pops in then settles to 1
    for (const m of messages) {
        const f = dt / 16.67; // same speed on 60 Hz and 120 Hz screens
        m.y += m.vy * f;
        m.vy *= Math.pow(0.92, f); // decelerate
        m.life -= f;
        m.alpha = Math.min(1, Math.max(0, m.life / 40));
        m.scale = Math.max(1, m.scale - 0.04 * f);
    }
    messages = messages.filter(m => m.life > 0);

    // Live rank target — check if we just passed someone
    if (rankTarget && score > rankTarget.score) {
        spawnMessage(`YOU PASSED ${rankTarget.name}!`);
        playSound('./sounds/levelUp.mp3', 0.5);
        const nextIdx = rankTarget.rank - 2;
        rankTarget = nextIdx >= 0
            ? { score: highScores[nextIdx].score, name: highScores[nextIdx].name, rank: nextIdx + 1 }
            : null;
    }

    // Skip drawing when nothing on the board has changed
    const animating = lineClearAnim || hardDropTrail || lockFlash || levelUpFlash || pieceEnterAnim > 0 || shakeTimer > 0 || messages.length;
    const frameKey = animating || stackDirty ? '' : `${piece.idx},${piece.x},${piece.y},${pieceRotation}`;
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
        // Reset confirm state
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
        if (key === 'ArrowLeft' || key === 'a') { movePiece(-1, 0); e.preventDefault(); }
        if (key === 'ArrowRight' || key === 'd') { movePiece(1, 0); e.preventDefault(); }
        if (key === 'ArrowDown' || key === 's') { movePiece(0, 1); e.preventDefault(); }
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
            // Ensure scores are numbers and sort them
            highScores = highScores
                .map(s => ({ name: s.name, score: parseInt(s.score), date: s.date || null }))
                .filter(s => !isNaN(s.score))
                .sort((a, b) => b.score - a.score);
            // Trim if there are too many (e.g. if MAX_HIGH_SCORES changed)
            if (highScores.length > MAX_HIGH_SCORES) {
                highScores = highScores.slice(0, MAX_HIGH_SCORES);
            }
        } catch (e) {
            console.error("Failed to parse high scores from localStorage", e);
            highScores = [];
        }
    }
    // Update the single 'highScore' value from the top of the list
    highScore = highScores.length > 0 ? highScores[0].score : 0;
    localStorage.setItem('tetrisHigh', highScore); // Keep original best score in sync if needed
}

function saveHighScores() {
    localStorage.setItem('tetrisHighScores', JSON.stringify(highScores));
}

function displayHighScores() {
    const highscoresList = document.getElementById('highscores-list');
    highscoresList.innerHTML = ''; // Clear previous entries
    
    if (highScores.length === 0) {
        const li = document.createElement('li');
        li.style.cssText = 'text-align:center; padding: 20px;';
        li.textContent = 'No high scores yet!';
        highscoresList.appendChild(li);
        return;
    }

    highScores.forEach((entry, index) => {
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
    stackDirty = true; queuedRotation = 0; releaseInput();
    grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    bag = [];
    nextQueue = Array.from({ length: NEXT_QUEUE_SIZE }, () => nextFromBag());
    heldIdx = null;
    canHold = true;
    score = 0;
    level = 0;
    linesCleared = 0;
    combo = -1;
    b2b = false;
    lastActionRotation = false;
    pieceRotation = 0;
    messages = [];
    dropTimer = 0;
    softDropTimer = 0;
    lastTime = null;
    gameRunning = true;
    gamePaused = false;
    lockDelayActive = false; lockTimer = 0;
    lineClearAnim = null;
    shakeTimer = 0; shakeAmt = 0; shakeX = 0; shakeY = 0;
    hardDropTrail = null;
    lockFlash = null;
    lockResets = 0;
    pieceEnterAnim = 0;
    levelUpFlash = null;
    rankTarget = null;
    if (highScores.length > 0) {
        for (let i = highScores.length - 1; i >= 0; i--) {
            rankTarget = { score: highScores[i].score, name: highScores[i].name, rank: i + 1 };
            break;
        }
    }
    document.getElementById('pause-overlay').style.display = 'none';
    newPiece();
    renderHold();
    updateUI();
    bgMusic.currentTime = 0;
    bgMusic.play().catch(() => { });
}

function endGame() {
    if (!gameRunning) return;
    gameRunning = false;
    cancelAnimationFrame(animFrame);
    animFrame = null;
    bgMusic.pause();
    bgMusic.currentTime = 0;

    // Check for new high score for the table
    const highscoresEntryDiv = document.getElementById('new-highscore-entry');
    const playerNameInput = document.getElementById('player-name-input');
    
    // Get the previous best score before we process the current one
    const previousBest = highScores.length > 0 ? highScores[0].score : 0;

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

    // --- UPDATED LOGIC HERE ---
    const finalScoreElement = document.getElementById('final-score');
    finalScoreElement.style.display = 'flex';

    finalScoreElement.textContent = '';
    const makeNum = v => { const s = document.createElement('span'); s.className = 'num'; s.textContent = v; return s; };
    const makeText = (v, cls = '') => { const s = document.createElement('span'); s.className = 'txt ' + cls; s.textContent = v; return s; };
    if (score > previousBest)
        finalScoreElement.append(makeText('Score:'), makeNum(score), makeText('|'), makeText('New Best:', 'best'), makeNum(score));
    else
        finalScoreElement.append(makeText('Score:'), makeNum(score), makeText('|'), makeText('Best:'), makeNum(previousBest));
    // --------------------------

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

    // GSAP game-over entrance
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

document.getElementById('start-btn').addEventListener('click', () => {
    cancelAnimationFrame(animFrame);
    initGame();
    animFrame = requestAnimationFrame(gameLoop);
});

// Event listener for submitting player name with duplicate/case-insensitive check
document.getElementById('submit-name-btn').addEventListener('click', () => {
    const playerNameInput = document.getElementById('player-name-input');
    let playerName = playerNameInput.value.trim().replace(/\s+/g, ' ');
    
    if (!playerName) {
        playerName = 'Anonymous'; 
    }
    if (playerName.length > 10) playerName = playerName.substring(0, 10);

    // 1. Check for case-insensitive duplicate
    const normalizedName = playerName.toLowerCase();
    const existingEntryIndex = highScores.findIndex(s => s.name.toLowerCase() === normalizedName);
    // Same player, whatever the capitals: keep the spelling already on the board
    if (existingEntryIndex !== -1) playerName = highScores[existingEntryIndex].name;
    if (playerNameInput.value.trim()) localStorage.setItem('tetrisPlayerName', playerName);

    if (existingEntryIndex !== -1) {
        // Name exists: Only update if the new score is strictly higher
        if (score > highScores[existingEntryIndex].score) {
            highScores[existingEntryIndex].score = score;
            highScores[existingEntryIndex].date = Date.now();
        } else {
            // New score is lower or equal, don't do anything to the list
            // Just move on to showing the table
            spawnMessage("Personal best not beaten");
        }
    } else {
        // Name does not exist: Add as new entry
        highScores.push({ name: playerName, score: score, date: Date.now() });
    }

    // 2. Sort and Trim
    highScores.sort((a, b) => b.score - a.score);
    if (highScores.length > MAX_HIGH_SCORES) {
        highScores = highScores.slice(0, MAX_HIGH_SCORES);
    }

    // 3. Save and UI update
    saveHighScores();
    displayHighScores();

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
    if (document.getElementById('new-highscore-entry').style.display === 'flex') document.getElementById('submit-name-btn').click();
});

// Initial setup on page load
loadHighScores();
displayHighScores();
document.getElementById('highscores-display').style.display = 'block';
spinValue('best-val', highScore);
render();

// GSAP entrance animation for the title overlay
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
setupBtn('tb-left', () => movePiece(-1, 0), 'ArrowLeft');
setupBtn('tb-right', () => movePiece(1, 0), 'ArrowRight');
setupBtn('tb-down', () => movePiece(0, 1), 'ArrowDown');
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
const SOFT_DROP_FAST = 20;      // ms per row at the end of a long drag

const SLIP_MS = 80;             // sideways slips this soon before a pull down are undone

let drag = null;

// Put the piece back in a column it just left, as far as the stack allows
function returnToColumn(col) {
    while (piece.x !== col) {
        const dir = Math.sign(col - piece.x);
        if (collides(piece.x + dir, piece.y, piece.shape)) return;
        piece.x += dir;
    }
}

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
    if (piece.x === drag.startCol) drag.sideways = false;   // can still be a flick
}

document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !gameRunning || gamePaused || e.target.closest('button, #m-hold')) return;
    if (drag) {
        drag.moved = true;      // lifting the first finger is no longer a tap
        rotatePiece();
        return;
    }
    drag = {
        id: e.pointerId, piece, startCol: piece.x,
        path: [{ t: e.timeStamp, x: e.clientX, y: e.clientY, col: piece.x }],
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
    if (drag.piece !== piece) {
        if (drag.dropping) { drag.dropping = false; drag.spent = true; }
        drag.piece = piece;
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
        while (moved < n && movePiece(dir, 0)) moved++;
        // At a wall the anchor follows the finger, so turning back responds at once
        drag.x = moved < n ? x : drag.x + dir * n * step;
        if (!drag.dropping) { drag.sideways = true; drag.y = Math.max(drag.y, y - DROP_START / 2); }
    }

    if (!drag.dropping) {
        if (y < drag.y) drag.y = y;
        if (y - drag.y > DROP_START && !lineClearAnim) {
            undoSlip(x, y, step);
            drag.x = x;             // sideways distance so far doesn't count during the drop
            drag.dropping = drag.armed = true;
            drag.low = y;
            softDropTimer = SOFT_DROP_SPEED; // first row drops at once
        }
    }
    if (drag.dropping) {
        // The further down you pull, the faster it goes
        const pull = Math.min(1, Math.max(0, (y - drag.y - DROP_START) / 130));
        touchDrop = SOFT_DROP_SPEED + (SOFT_DROP_FAST - SOFT_DROP_SPEED) * pull;
        if (drag.armed) {
            if (y > drag.low) drag.low = y;
            else if (drag.low - y >= NUDGE) { rotatePiece(); drag.armed = false; drag.low = y; }
        } else if (y < drag.low) drag.low = y;                                   // still going up
        else if (y - drag.low >= NUDGE / 2) { drag.armed = true; drag.low = y; } // heading down again
    }
    drag.path.push({ t: e.timeStamp, x, y, col: piece.x });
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
    if (d.spent || d.piece !== piece || d.sideways || time > FLICK_MS) return;
    if (Math.abs(dy) < 36 || Math.abs(dy) < Math.abs(dx) * 1.4 || Math.abs(dy) / time < FLICK_SPEED) return;
    if (dy > 0) {
        returnToColumn(d.startCol);     // a slanted flick still drops where the piece was
        hardDrop();
    } else holdPiece();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// Update mobile stat bar alongside desktop UI — patched into updateUI directly
function updateMobileUI() {
    spinValue('m-score', score);
    spinValue('m-level', level + 1);
    spinValue('m-lines', linesCleared);
}

// Stop the page scrolling or zooming while playing
document.body.addEventListener('touchmove', e => {
    if (gameRunning && !gamePaused) e.preventDefault();
}, { passive: false });
document.addEventListener('gesturestart', e => { if (gameRunning) e.preventDefault(); });
