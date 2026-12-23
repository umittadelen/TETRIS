// Checks for the rules and the score server: node server/test.mjs
import { localDatabase } from './local.mjs';
import worker from './worker.js';

const { Game, MOVE, SOFT, TO_COLUMN, RULES, replay } = globalThis.TetrisRules;
let failed = 0;
const check = (what, good, extra = '') => { if (!good) failed++; console.log(good ? 'PASS' : 'FAIL', what, extra); };
const pick = list => list[Math.floor(Math.random() * list.length)];

// Mashes buttons at uneven frame times, like a page would
function mash(seed, rows) {
    const game = new Game({ rows, seed });
    game.start();
    while (!game.over) {
        game.advance(pick([0, 1, 4, 7, 16, 17, 33, 100]));
        if (Math.random() < 0.3) game.act(pick([1, 2, 3, 4, 5, 1, 2, 4, 6, 7,
            SOFT, SOFT + 100, SOFT + 101, SOFT + 40 + 2 * Math.floor(Math.random() * 30), TO_COLUMN + Math.floor(Math.random() * 10)]));
    }
    return game;
}

// Plays properly, one placement per piece, so games last. gap: ms between presses
export function play(seed, rows, pieces, gap = 30) {
    const game = new Game({ rows, seed });
    game.start();
    const press = code => { game.act(code); game.advance(gap); };
    for (let n = 0; n < pieces && !game.over; n++) {
        while (game.clearing) game.advance(16);
        let best = null;
        const { x, y } = game.piece;
        let shape = game.piece.shape;
        for (let turn = 0; turn < 4; turn++) {
            for (let at = -2; at < 10; at++) {
                if (game.collides(at, y, shape)) continue;
                let fall = y;
                while (!game.collides(at, fall + 1, shape)) fall++;
                const g = game.grid.map(r => [...r]);
                shape.forEach((r, i) => r.forEach((c, j) => { if (c) g[fall + i][at + j] = 1; }));
                const left = g.filter(r => r.some(c => !c));
                let holes = 0, height = 0, rough = 0, last = null;
                for (let c = 0; c < 10; c++) {
                    const top = left.findIndex(r => r[c]), h = top < 0 ? 0 : left.length - top;
                    if (top >= 0) for (let r = top; r < left.length; r++) if (!left[r][c]) holes++;
                    height += h;
                    if (last !== null) rough += Math.abs(h - last);
                    last = h;
                }
                const cost = holes * 7.9 + height * 5.1 + rough * 1.8 - (rows - left.length) * 7.6;
                if (!best || cost < best.cost) best = { cost, turn, at };
            }
            const s = shape.length;
            shape = shape.map((r, i) => r.map((_, j) => shape[s - 1 - j][i]));
        }
        if (!best) { press(MOVE.drop); continue; }
        const { piece } = game;
        for (let t = 0; t < best.turn && game.piece === piece; t++) press(MOVE.cw);
        for (let t = 0; t < 12 && game.piece === piece && !game.over && piece.x !== best.at; t++) press(piece.x < best.at ? MOVE.right : MOVE.left);
        if (game.piece === piece && !game.over) press(MOVE.drop);
    }
    while (!game.over) press(MOVE.drop);
    return game;
}

const same = (a, b) => JSON.stringify([a.score, a.time, a.grid, a.level, a.linesCleared, a.piece, a.heldIdx]) ===
    JSON.stringify([b.score, b.time, b.grid, b.level, b.linesCleared, b.piece, b.heldIdx]);

// ─── RULES ───────────────────────────────────────────────────────────────────
let wrong = 0, points = 0;
for (let i = 0; i < 3000; i++) {
    const g = mash(Math.floor(Math.random() * 2 ** 32), pick([20, 22]));
    points = Math.max(points, g.score);
    if (!same(g, replay(g))) wrong++;
}
check('3000 random games replay exactly', wrong === 0, `(${wrong} wrong, best ${points})`);
for (const pieces of [200, 1000, 3000, 10000]) {
    const g = play(12345, 20, pieces);
    const text = JSON.stringify(g.log);
    const times = [];
    let r;
    for (let i = 0; i < 6; i++) { const t = performance.now(); r = replay({ rows: 20, seed: g.seed, log: JSON.parse(text) }); times.push(performance.now() - t); }
    check(`${pieces}-piece game replays exactly`, same(g, r), `score ${g.score}, level ${g.level + 1}, ${Math.round(g.time / 60000)} min, ${Math.round(text.length / 1024)} KB, first ${times[0].toFixed(1)} ms, last ${times[5].toFixed(1)} ms`);
}

// ─── SERVER ──────────────────────────────────────────────────────────────────
const DB = localDatabase();
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const ask = async (method, path, body) => {
    const r = await worker.fetch(new Request('http://test' + path, { method, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) }), { DB });
    return { status: r.status, ...await r.json() };
};
const me = 'a'.repeat(32), other = 'b'.repeat(32);
async function game(name, key, { pieces = 60, wait = true, change = {} } = {}) {
    const t = await ask('POST', '/game');
    const g = play(t.seed, 20, pieces);
    if (wait) ahead += g.time;
    const sent = { ticket: t.ticket, rules: RULES, rows: 20, log: g.log, name, key, ...change };
    return { g, sent, answer: await ask('POST', '/scores', sent) };
}
check('empty list', (await ask('GET', '/scores')).scores.length === 0);
const first = await game('Umit', me);
check('a real game is saved with the replayed score', first.answer.score === first.g.score && first.answer.rank === 1, first.answer.score);
check('sending it twice fails', (await ask('POST', '/scores', first.sent)).error === 'used');
check('a claimed score is ignored', (await game('Liar', other, { change: { score: 999999 } })).answer.score < 999999);
check('same name, other device, other capitals', (await game(' uMIT ', other)).answer.error === 'taken');
check('Turkish capitals count as the same name', (await game('UMİT', other)).answer.error === 'taken');
const again = await game('UMIT', me, { pieces: 150 });
check('own name in other capitals keeps its spelling', again.answer.name === 'Umit' && again.answer.best === Math.max(first.g.score, again.g.score));
const low = await game('Umit', me, { pieces: 3 });
check('a lower score never replaces a better one', low.answer.best === again.answer.best && low.answer.score === low.g.score);
check('played faster than real time', (await game('Fast', other, { wait: false })).answer.error === 'time');
const t2 = (await ask('POST', '/game')).ticket.split('.');
check('changed seed in the ticket', (await game('Seed', other, { change: { ticket: [t2[0], t2[1], '5', t2[3]].join('.') } })).answer.error === 'ticket');
check('ticket of another game', (await game('Swap', other, { change: { ticket: t2.join('.') } })).answer.error !== undefined);
check('unfinished or odd moves', (await game('Odd', other, { change: { log: [5, 6, -1, 2] } })).answer.error === 'replay' && (await game('Odd', other, { change: { log: [0, 99999] } })).answer.error === 'replay');
check('bigger board', (await game('Tall', other, { change: { rows: 40 } })).answer.error === 'replay');
check('old rules', (await game('Old', other, { change: { rules: 0 } })).answer.error === 'rules');
check('bad name', (await game('<b>x', other)).answer.error === 'name' && (await game('12345678901', other)).answer.error === 'name');
check('broken text', (await ask('POST', '/scores', '{')).error === 'json' && (await ask('POST', '/scores', 'null')).error === 'json');
const a1 = await game('', me), a2 = await game('anonymous', other);
check('two Anonymous players', a1.answer.name === 'Anonymous' && a2.answer.name === 'Anonymous' && !a2.answer.error);
// One player, several devices
const code = 'K7QM4XPA9TRW', phone = 'c'.repeat(32), join = (key, code, create) => ask('POST', '/device', { key, code, create });
check('unknown or mistyped code', (await join(phone, code)).error === 'code' && (await join(phone, 'K7QM')).error === 'code');
check('an old key turns into a code and keeps its name', (await join(me, code, true)).name === 'Umit');
check('doing that twice changes nothing', (await join(me, code, true)).name === 'Umit');
check('the old key alone no longer works', (await game('Umit', me, { pieces: 20 })).answer.error === 'taken');
check('phone has its own name first', (await game('Phone', phone, { pieces: 20 })).answer.name === 'Phone');
check('phone without the code is refused', (await game('umit', phone, { pieces: 20 })).answer.error === 'taken');
check('phone types the code and gets the name', (await join(phone, code)).name === 'Umit');
const both2 = await game('umit', code, { pieces: 200 });
check('same name, same score row on every device', both2.answer.name === 'Umit' && both2.answer.best >= again.answer.best);
check('the name the phone had comes along', (await game('Phone', code, { pieces: 20 })).answer.name === 'Phone');
check('strangers are still refused', (await game('Umit', other, { pieces: 20 })).answer.error === 'taken' && (await join(other, 'K7QM4XPA9TRX')).error === 'code');
check('Anonymous score moves with the player', (await ask('GET', '/scores')).scores.filter(s => s.name === 'Anonymous').length === 2);
check('nobody takes names by naming a code', (await join('zz', code)).error === 'key');
const late = await ask('POST', '/game'); ahead += 25 * 3600 * 1000;
check('day-old ticket', (await ask('POST', '/scores', { ...first.sent, ticket: late.ticket })).error === 'expired');
const race = await ask('POST', '/game'), rg = play(race.seed, 20, 40); ahead += rg.time;
const both = await Promise.all([1, 2].map(() => ask('POST', '/scores', { ...first.sent, key: code, ticket: race.ticket, log: rg.log })));
check('sent twice at the same moment counts once', both.filter(r => r.error === 'used').length === 1);
const list = (await ask('GET', '/scores')).scores;
check('list is sorted and holds no private data', list.every((s, i) => !i || list[i - 1].score >= s.score) && Object.keys(list[0]).join() === 'name,score,date', JSON.stringify(list.map(s => [s.name, s.score])));

console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
