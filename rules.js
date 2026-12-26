// The rules of the game. The page plays with this file, and the score server uses it to
// replay finished games, so there is no drawing or sound in here.
//
// A replay has to come out the same on every device, so use whole numbers and don't use the
// clock or Math.random. Raise RULES after any change that makes games play out differently.
globalThis.TetrisRules = (() => {
    const RULES = 2;
    const COLS = 10;

    // Each piece turns around the middle of its box, as in the official rotation rules (SRS)
    const SHAPES = [
        // I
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
        // O, on the right so it starts in the middle of the board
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

    // SRS kicks: when a turned piece doesn't fit, try it moved by [right, down] instead.
    // '0>1' is a turn from upright to right. 2 is upside down and 3 is left.
    const KICKS_JLSTZ = {
        '0>1': [[ 0,0],[-1, 0],[-1,-1],[0, 2],[-1, 2]],
        '1>0': [[ 0,0],[ 1, 0],[ 1, 1],[0,-2],[ 1,-2]],
        '1>2': [[ 0,0],[ 1, 0],[ 1, 1],[0,-2],[ 1,-2]],
        '2>1': [[ 0,0],[-1, 0],[-1,-1],[0, 2],[-1, 2]],
        '2>3': [[ 0,0],[ 1, 0],[ 1,-1],[0, 2],[ 1, 2]],
        '3>2': [[ 0,0],[-1, 0],[-1, 1],[0,-2],[-1,-2]],
        '3>0': [[ 0,0],[-1, 0],[-1, 1],[0,-2],[-1,-2]],
        '0>3': [[ 0,0],[ 1, 0],[ 1,-1],[0, 2],[ 1, 2]],
    };
    const KICKS_I = {
        '0>1': [[ 0,0],[-2, 0],[ 1, 0],[-2, 1],[ 1,-2]],
        '1>0': [[ 0,0],[ 2, 0],[-1, 0],[ 2,-1],[-1, 2]],
        '1>2': [[ 0,0],[-1, 0],[ 2, 0],[-1,-2],[ 2, 1]],
        '2>1': [[ 0,0],[ 1, 0],[-2, 0],[ 1, 2],[-2,-1]],
        '2>3': [[ 0,0],[ 2, 0],[-1, 0],[ 2,-1],[-1, 2]],
        '3>2': [[ 0,0],[-2, 0],[ 1, 0],[-2, 1],[ 1,-2]],
        '3>0': [[ 0,0],[ 1, 0],[-2, 0],[ 1, 2],[-2,-1]],
        '0>3': [[ 0,0],[-1, 0],[ 2, 0],[-1,-2],[ 2, 1]],
    };
    const NEXT_QUEUE_SIZE = 3;
    const START_LEVELS = 10;        // a player can start on any of the first ten

    // Fall speed for each level as on the original Game Boy, in frames per row,
    // turned into milliseconds at 60 frames a second
    const SPEEDS = [53, 49, 45, 41, 37, 33, 28, 22, 17, 11, 10, 9, 8, 7, 6, 6, 5, 5, 4, 4, 3]
        .map(frames => Math.round(frames * 1000 / 60));
    const LOCK_DELAY = 500;
    const MAX_LOCK_RESETS = 15;
    const CLEAR_TIME = 300;         // line clear animation, the game waits for it
    const SOFT_MIN = 20, SOFT_MAX = 50;

    // Moves as they are written in the log
    const MOVE = { left: 1, right: 2, down: 3, cw: 4, ccw: 5, drop: 6, hold: 7 };
    const TO_COLUMN = 20;           // 20 + column (columns start at -3)
    const SOFT = 100;               // 100 + ms per row * 2 + 1 if the first row drops at once

    // Repeatable random numbers from a seed (mulberry32)
    function randomFrom(seed) {
        return () => {
            seed = (seed + 0x6D2B79F5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return (t ^ (t >>> 14)) >>> 0;
        };
    }

    function rotated(shape, ccw) {
        const n = shape.length;
        return shape.map((row, r) => row.map((_, c) => ccw ? shape[c][n - 1 - r] : shape[n - 1 - c][r]));
    }

    class Game {
        // on: functions to call when something happens ({ move, land, clear, ... })
        constructor({ rows, seed, startLevel = 0, on = {} }) {
            this.rows = rows;
            this.seed = seed;
            this.on = on;
            this.random = randomFrom(seed);
            this.grid = Array.from({ length: rows }, () => Array(COLS).fill(0));  // 0 or piece number + 1
            this.bag = [];
            this.nextQueue = Array.from({ length: NEXT_QUEUE_SIZE }, () => this.nextFromBag());
            this.piece = null;
            this.heldIdx = null;
            this.canHold = true;
            this.score = 0;
            this.level = this.startLevel = startLevel;
            this.linesCleared = 0;
            this.combo = -1;
            this.b2b = false;
            this.lastKick = 0;
            this.queuedRotation = 0;    // rotate pressed during a line clear, applied to the next piece
            this.clearing = null;       // { rows, num, lv, prevB2b }
            this.clearLeft = 0;
            this.over = false;
            this.time = 0;              // ms played
            this.log = [];              // ms since the previous move, move, ms, move, ...
            this.logTime = 0;
        }

        start() { this.newPiece(); }

        tell(what, ...args) { if (this.on[what]) this.on[what](...args); }

        // All moves by the player have to go through here to end up in the log
        act(code) {
            if (this.over) return false;
            this.log.push(this.time - this.logTime, code);
            this.logTime = this.time;
            return this.apply(code);
        }

        apply(code) {
            switch (code) {
                case MOVE.left: return this.move(-1, 0);
                case MOVE.right: return this.move(1, 0);
                case MOVE.down: return this.move(0, 1);
                case MOVE.cw: this.rotate(false); return true;
                case MOVE.ccw: this.rotate(true); return true;
                case MOVE.drop: this.hardDrop(); return true;
                case MOVE.hold: this.hold(); return true;
            }
            if (code >= TO_COLUMN - 3 && code < TO_COLUMN + COLS) { this.toColumn(code - TO_COLUMN); return true; }
            const soft = (code - SOFT) >> 1;
            if (soft === 0 || (soft >= SOFT_MIN && soft <= SOFT_MAX)) { this.setSoft(soft, (code & 1) === 1); return true; }
            throw new Error('unknown move');
        }

        // ms per row while dropping fast, 0 for off
        setSoft(ms, atOnce) {
            if (!ms || !this.soft) this.softTimer = 0;
            this.soft = ms;
            if (atOnce) this.softTimer = SOFT_MAX;
        }

        // Let time pass, jumping from one event to the next. One big step gives the same
        // result as many small ones, so the frame rate doesn't matter.
        advance(ms) {
            while (ms > 0 && !this.over) {
                if (this.clearing) {
                    const step = Math.min(ms, this.clearLeft);
                    this.clearLeft -= step;
                    ms -= step;
                    this.time += step;
                    if (this.clearLeft === 0) this.finishClear();
                    continue;
                }
                const speed = SPEEDS[Math.min(this.level, SPEEDS.length - 1)];
                let step = Math.min(ms, speed - this.dropTimer);
                if (this.soft) step = Math.min(step, this.soft - this.softTimer);
                if (this.locking) step = Math.min(step, LOCK_DELAY - this.lockTimer);
                step = Math.max(0, step);
                ms -= step;
                this.time += step;
                this.dropTimer += step;
                if (this.soft) this.softTimer += step;
                if (this.locking) this.lockTimer += step;

                if (this.dropTimer >= speed) {
                    this.dropTimer = 0;
                    this.move(0, 1);
                }
                if (this.soft && this.softTimer >= this.soft) {
                    this.softTimer -= this.soft;
                    // Only for new rows, or turning a piece up and dropping it again would give endless points
                    const { lowest } = this;
                    if (this.move(0, 1) && this.piece.y > lowest) this.score += 1;
                }
                if (this.locking && this.lockTimer >= LOCK_DELAY) {
                    this.stopLocking();
                    if (this.collides(this.piece.x, this.piece.y + 1, this.piece.shape)) this.lockPiece(0, false);
                }
            }
        }

        nextFromBag() {
            if (!this.bag.length) {
                this.bag = SHAPES.map((_, i) => i);
                for (let i = this.bag.length - 1; i > 0; i--) {
                    const j = this.random() % (i + 1);
                    [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
                }
            }
            return this.bag.pop();
        }

        collides(px, py, shape) {
            for (let r = 0; r < shape.length; r++)
                for (let c = 0; c < shape[r].length; c++)
                    if (shape[r][c]) {
                        const x = px + c, y = py + r;
                        if (x < 0 || x >= COLS || y >= this.rows) return true;
                        if (y >= 0 && this.grid[y][x]) return true;
                    }
            return false;
        }

        cellOccupied(r, c) {
            return r < 0 || r >= this.rows || c < 0 || c >= COLS || this.grid[r][c] !== 0;
        }

        stopLocking() { this.locking = false; this.lockTimer = 0; }

        // Returns false when there is no room, which ends the game
        spawn(idx) {
            this.piece = { idx, shape: SHAPES[idx], x: Math.floor((COLS - SHAPES[idx][0].length) / 2), y: 0 };
            this.lowest = 0;        // the lowest row this piece has reached
            this.lastActionRotation = false;
            this.pieceRotation = 0;
            this.lockResets = 0;
            this.stopLocking();
            this.dropTimer = 0;
            this.soft = 0;          // a fast drop never carries over to the next piece by itself
            this.softTimer = 0;
            this.tell('piece');
            if (!this.collides(this.piece.x, this.piece.y, this.piece.shape)) return true;
            this.over = true;
            this.tell('over');
            return false;
        }

        newPiece() {
            const idx = this.nextQueue.shift();
            this.nextQueue.push(this.nextFromBag());
            this.canHold = true;
            if (!this.spawn(idx)) return;
            this.tell('next');
            if (this.queuedRotation) {
                const r = this.queuedRotation;
                this.queuedRotation = 0;
                this.rotate(r < 0);
            }
        }

        rotate(ccw) {
            if (this.clearing) { this.queuedRotation = ccw ? -1 : 1; return; }
            const piece = this.piece;
            if (piece.idx === 3) return; // O: no rotation
            const to = (this.pieceRotation + (ccw ? 3 : 1)) % 4;
            const shape = rotated(piece.shape, ccw);
            const kicks = (piece.idx === 0 ? KICKS_I : KICKS_JLSTZ)[`${this.pieceRotation}>${to}`];
            for (let i = 0; i < kicks.length; i++) {
                const [dx, dy] = kicks[i];
                if (this.collides(piece.x + dx, piece.y + dy, shape)) continue;
                piece.x += dx; piece.y += dy;
                piece.shape = shape;
                this.pieceRotation = to;
                this.lastActionRotation = true;
                this.lastKick = i;
                this.delayLock();
                return;
            }
        }

        // Moving or turning a landed piece gives it more time, up to a limit
        delayLock() {
            if (this.locking && this.lockResets < MAX_LOCK_RESETS) { this.lockTimer = 0; this.lockResets++; }
        }

        hold() {
            if (this.clearing || !this.canHold) return;
            const idx = this.heldIdx;
            this.heldIdx = this.piece.idx;
            if (idx === null) this.newPiece(); else this.spawn(idx);
            this.canHold = false;
            this.tell('hold');
        }

        move(dx, dy) {
            if (this.clearing) return false;
            const piece = this.piece;
            if (!this.collides(piece.x + dx, piece.y + dy, piece.shape)) {
                piece.x += dx;
                piece.y += dy;
                this.lastActionRotation = false;
                if (dx !== 0) { this.tell('move'); this.delayLock(); }
                if (dy > 0) { this.dropTimer = 0; this.stopLocking(); this.lowest = Math.max(this.lowest, piece.y); }
                return true;
            }
            if (dy > 0 && !this.locking) { this.locking = true; this.lockTimer = 0; }
            return false;
        }

        // Put the piece back in a column it just left, as far as the stack allows
        toColumn(col) {
            if (this.clearing) return;
            const piece = this.piece;
            while (piece.x !== col) {
                const dir = Math.sign(col - piece.x);
                if (this.collides(piece.x + dir, piece.y, piece.shape)) return;
                piece.x += dir;
            }
        }

        ghostY() {
            let y = this.piece.y;
            while (!this.collides(this.piece.x, y + 1, this.piece.shape)) y++;
            return y;
        }

        hardDrop() {
            if (this.clearing) return;
            const from = this.piece.y;
            this.piece.y = this.ghostY();
            const dist = this.piece.y - from;
            if (dist > 0) { this.lastActionRotation = false; this.tell('fall', from, dist); }
            this.lockPiece(dist, true);
        }

        detectTspin() {
            const piece = this.piece;
            if (piece.idx !== 5 || !this.lastActionRotation) return null;
            const cy = piece.y + 1, cx = piece.x + 1;
            const corners = [
                this.cellOccupied(cy - 1, cx - 1), this.cellOccupied(cy - 1, cx + 1),
                this.cellOccupied(cy + 1, cx - 1), this.cellOccupied(cy + 1, cx + 1),
            ];
            if (corners.filter(Boolean).length < 3) return null;
            // The two corners on the side the T points to: up, right, down, left
            const [a, b] = [[0, 1], [1, 3], [2, 3], [0, 2]][this.pieceRotation];
            return (corners[a] && corners[b]) || this.lastKick === 4 ? 'tspin' : 'mini';
        }

        lockPiece(dropDist, isHard) {
            const piece = this.piece;
            this.score += dropDist * (isHard ? 2 : 1);
            this.stopLocking();
            const tspin = this.detectTspin();
            const cells = [];
            for (let r = 0; r < piece.shape.length; r++)
                for (let c = 0; c < piece.shape[r].length; c++)
                    if (piece.shape[r][c] && piece.y + r >= 0) {
                        this.grid[piece.y + r][piece.x + c] = piece.idx + 1;
                        cells.push({ x: piece.x + c, y: piece.y + r });
                    }
            this.tell('land', cells, isHard);
            if (!this.clearLines(tspin)) this.newPiece();
        }

        // Returns true when lines were cleared: the next piece waits for the animation
        clearLines(tspin) {
            const full = [];
            for (let r = 0; r < this.rows; r++)
                if (this.grid[r].every(c => c !== 0)) full.push(r);
            const num = full.length;
            const lv = this.level + 1;
            const prevB2b = this.b2b;

            let points, msg, isDifficult;
            if (tspin === 'tspin') {
                points = [400, 800, 1200, 1600][num];
                msg = ['T-SPIN!', 'T-SPIN SINGLE', 'T-SPIN DOUBLE', 'T-SPIN TRIPLE'][num];
                isDifficult = true;
            } else if (tspin === 'mini') {
                points = [100, 200, 400][num] || 0;
                msg = ['MINI T-SPIN', 'MINI T-SPIN SINGLE', 'MINI T-SPIN DOUBLE'][num] || 'MINI T-SPIN';
                isDifficult = num > 0;
            } else {
                points = [0, 100, 300, 500, 800][num];
                msg = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS!'][num];
                isDifficult = num === 4;
            }
            points *= lv;

            if (num > 0) {
                if (isDifficult && prevB2b) {
                    points = Math.floor(points * 1.5);
                    msg += ' B2B!';
                }
                this.b2b = isDifficult;
                this.combo++;
                if (this.combo > 0) {
                    points += 50 * this.combo;  // the same on every level
                    msg += ` COMBO x${this.combo}`;
                }
            } else {
                this.combo = -1;
            }
            this.score += points;
            if (msg) this.tell('message', msg);
            if (!num) { this.tell('stats'); return false; }

            // The rows themselves go once the animation is over
            this.clearing = { rows: full, num, lv, prevB2b };
            this.clearLeft = CLEAR_TIME;
            this.tell('clear', num, tspin);
            this.linesCleared += num;
            const level = Math.max(this.startLevel, Math.floor(this.linesCleared / 10));  // like the Game Boy
            if (level !== this.level) { this.level = level; this.tell('level'); }
            this.tell('stats');
            return true;
        }

        finishClear() {
            const { rows, num, lv, prevB2b } = this.clearing;
            this.grid = this.grid.filter((_, r) => !rows.includes(r));
            while (this.grid.length < this.rows) this.grid.unshift(Array(COLS).fill(0));
            this.clearing = null;
            this.tell('cleared');
            if (this.grid.every(row => row.every(c => c === 0))) {
                this.score += (num === 4 && prevB2b ? 3200 : [0, 800, 1200, 1800, 2000][num]) * lv;
                this.tell('message', 'PERFECT CLEAR!');
                this.tell('stats');
            }
            this.newPiece();
        }
    }

    // Play a logged game again and return it. Throws if the log is not a complete game.
    const MAX_TIME = 6 * 3600 * 1000;
    function replay({ rows, seed, log, startLevel = 0 }) {
        const whole = n => Number.isInteger(n) && n >= 0;
        if (rows !== 20 && rows !== 22) throw new Error('bad board');
        if (!Array.isArray(log) || log.length % 2) throw new Error('bad log');
        if (!whole(startLevel) || startLevel >= START_LEVELS) throw new Error('bad level');
        const game = new Game({ rows, seed, startLevel });
        game.start();
        for (let i = 0; i < log.length; i += 2) {
            if (!whole(log[i]) || !whole(log[i + 1])) throw new Error('bad log');
            game.advance(log[i]);
            if (game.over) throw new Error('moves after the end');
            if (game.time > MAX_TIME) throw new Error('too long');
            game.apply(log[i + 1]);
        }
        // No more moves: the pieces pile up until the game ends
        if (!game.over) game.advance(MAX_TIME);
        if (!game.over) throw new Error('not finished');
        return game;
    }

    return { RULES, START_LEVELS, COLS, SHAPES, NEXT_QUEUE_SIZE, CLEAR_TIME, SOFT_MIN, SOFT_MAX, MOVE, TO_COLUMN, SOFT, Game, replay };
})();
