// World scores, running as a Cloudflare Worker with a D1 database.
//
//   GET  /scores   every player: { at, all: [[name, score, date], ...] }, best first
//   POST /game     a ticket for one game: its random seed, signed and dated
//   POST /scores   a finished game: { ticket, rules, rows, startLevel, log, name, key }
//   POST /device   use a player's code on this device: { key, code, create }
//
// Players send their moves, and the score comes from replaying them with the page's own
// rules (rules.js). A score in the request is ignored.
import '../rules.js';

const { RULES, replay } = globalThis.TetrisRules;
const LIST_LIFE = 3600 * 1000;             // ms before the score list is made again
const MAX_NAME = 10;
// What a device proves its names with: a player's code, or the longer key of the first version
const CODE = /^[2-9A-HJ-KM-NP-Z]{12}$/;
const KEY = /^[0-9a-f]{32}$/;
const MAX_BODY = 1_000_000;                 // characters, hours of play
const TICKET_LIFE = 24 * 3600 * 1000;
const CLOCK_SLACK = 2000;                   // ms

const HEADERS = {
    'Access-Control-Allow-Origin': '*',     // no logins or cookies, so any page may ask
    'Cache-Control': 'no-store',
};
const reply = (data, status = 200) => Response.json(data, { status, headers: HEADERS });
class Refused extends Error {
    constructor(status, code) { super(code); this.status = status; }
}

// ─── DATABASE ────────────────────────────────────────────────────────────────
const TABLES = [
    // One row per name, holding its best game
    `CREATE TABLE IF NOT EXISTS players (
        name_key TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL,
        score INTEGER NOT NULL, lines INTEGER NOT NULL, at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS players_by_score ON players (score DESC, at)`,
    `CREATE INDEX IF NOT EXISTS players_by_owner ON players (owner)`,
    // Tickets already used, so a game counts once
    `CREATE TABLE IF NOT EXISTS used (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];
let ready = null;       // resolves to the signing key, once per running copy of the Worker
function prepare(db) {
    ready ??= (async () => {
        await db.batch(TABLES.map(sql => db.prepare(sql)));
        // The secret is made here on first use and never leaves the database
        const fresh = hex(crypto.getRandomValues(new Uint8Array(32)));
        await db.prepare(`INSERT OR IGNORE INTO settings VALUES ('secret', ?)`).bind(fresh).run();
        const { value } = await db.prepare(`SELECT value FROM settings WHERE name = 'secret'`).first();
        return crypto.subtle.importKey('raw', bytes(value), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    })().catch(e => { ready = null; throw e; });
    return ready;
}

const hex = data => [...new Uint8Array(data)].map(b => b.toString(16).padStart(2, '0')).join('');
const bytes = text => Uint8Array.from(text.match(/../g) || [], h => parseInt(h, 16));
const utf8 = text => new TextEncoder().encode(text);

// The whole score list is made at most once an hour and kept as one text, so sending it reads a
// single row. Browsers keep it for the rest of that hour. A row holds 2 MB, enough for 30,000 players.
async function scoreList(db) {
    const read = async () => (await db.prepare(`SELECT value FROM settings WHERE name = 'list'`).first())?.value;
    const ageOf = text => Date.now() - parseInt(text.slice('{"at":'.length));
    let text = await read();
    if (!text || ageOf(text) >= LIST_LIFE) {
        await db.prepare(`INSERT INTO settings
            SELECT 'list', json_object('at', CAST(? AS INTEGER), 'all', json_group_array(json_array(name, score, at)))
            FROM (SELECT name, score, at FROM players ORDER BY score DESC, at LIMIT 30000) WHERE true
            ON CONFLICT (name) DO UPDATE SET value = excluded.value`).bind(Date.now()).run();
        text = await read();
    }
    const left = Math.max(0, Math.ceil((LIST_LIFE - ageOf(text)) / 1000));
    return new Response(text, { headers: { ...HEADERS, 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${left}` } });
}

async function readBody(request, max = 1000) {
    const body = await request.text();
    if (body.length > max) throw new Refused(413, 'size');
    let sent = null;
    try { sent = JSON.parse(body); } catch { /* refused below */ }
    if (!sent || typeof sent !== 'object') throw new Refused(400, 'json');
    return sent;
}

// ─── TICKETS ─────────────────────────────────────────────────────────────────
async function newTicket(key) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const text = `${crypto.randomUUID()}.${Date.now()}.${seed}`;
    return { ticket: `${text}.${hex(await crypto.subtle.sign('HMAC', key, utf8(text)))}`, seed, rules: RULES };
}

async function readTicket(key, ticket) {
    const [id, time, seed, sign] = String(ticket).split('.');
    const good = /^[0-9a-f]{64}$/.test(sign || '') &&
        await crypto.subtle.verify('HMAC', key, bytes(sign), utf8(`${id}.${time}.${seed}`));
    if (!good) throw new Refused(400, 'ticket');
    const age = Date.now() - time;
    if (age > TICKET_LIFE) throw new Refused(410, 'expired');
    return { id, seed: Number(seed), age };
}

// ─── NAMES ───────────────────────────────────────────────────────────────────
// Capitals, extra spaces and the dots on Turkish i's make no difference
function readName(raw) {
    const name = String(raw ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!name) return { name: 'Anonymous', nameKey: null };
    if (name.length > MAX_NAME || !/^[\p{L}\p{M}\p{N} _.\-!?]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) throw new Refused(400, 'name');
    const nameKey = name.toLowerCase().replace(/\u0307/g, '').replace(/ı/g, 'i');
    return nameKey === 'anonymous' ? { name: 'Anonymous', nameKey: null } : { name, nameKey };
}

// Only a hash of the code or key is stored
async function ownerOf(key) {
    if (typeof key !== 'string' || !(CODE.test(key) || KEY.test(key))) throw new Refused(400, 'key');
    return hex(await crypto.subtle.digest('SHA-256', utf8(key)));
}

// Moves everything a device owns to a code. All devices with that code are then the same player.
// create: the code is new. Otherwise it has to own a score already, which catches typing mistakes.
async function useCode(request, db) {
    const sent = await readBody(request);
    if (!CODE.test(sent.code || '')) throw new Refused(400, 'code');
    await prepare(db);
    const from = await ownerOf(sent.key), to = await ownerOf(sent.code);
    if (!sent.create && !await db.prepare(`SELECT owner FROM players WHERE owner = ? LIMIT 1`).bind(to).first()) throw new Refused(404, 'code');
    if (from !== to) await db.batch([
        db.prepare(`UPDATE OR IGNORE players SET name_key = ?, owner = ? WHERE name_key = ?`).bind(`anonymous ${to}`, to, `anonymous ${from}`),
        db.prepare(`UPDATE players SET owner = ? WHERE owner = ? AND name_key NOT LIKE 'anonymous %'`).bind(to, from),
    ]);
    const best = await db.prepare(`SELECT name, score, at AS date FROM players WHERE owner = ? AND name_key NOT LIKE 'anonymous %'
        ORDER BY score DESC LIMIT 1`).bind(to).first();
    return { name: best ? best.name : null, me: best };
}

// ─── SAVING A GAME ───────────────────────────────────────────────────────────
async function saveGame(request, db) {
    const sent = await readBody(request, MAX_BODY);
    if (sent.rules !== RULES) throw new Refused(409, 'rules');      // an old copy of the page

    const { id, seed, age } = await readTicket(await prepare(db), sent.ticket);
    const owner = await ownerOf(sent.key);
    const { name, nameKey } = readName(sent.name);
    const row = nameKey ?? `anonymous ${owner}`;        // everyone may be Anonymous, once per device

    // A name belongs to the device that used it first
    const [taken, used] = (await db.batch([
        db.prepare(`SELECT owner FROM players WHERE name_key = ?`).bind(row),
        db.prepare(`SELECT id FROM used WHERE id = ?`).bind(id),
    ])).map(r => r.results[0]);
    if (used) throw new Refused(409, 'used');
    if (taken && taken.owner !== owner) throw new Refused(409, 'taken');

    let game;
    try { game = replay({ ...sent, seed }); } catch { throw new Refused(422, 'replay'); }
    if (game.time > age + CLOCK_SLACK) throw new Refused(422, 'time');      // "played" faster than real time
    if (game.score <= 0) throw new Refused(422, 'zero');

    // One batch, so if another request already used this ticket, nothing is saved
    const now = Date.now();
    try {
        await db.batch([
            db.prepare(`INSERT INTO used VALUES (?, ?)`).bind(id, now),
            db.prepare(`INSERT INTO players VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (name_key) DO UPDATE SET score = excluded.score, lines = excluded.lines, at = excluded.at
                WHERE owner = excluded.owner AND score < excluded.score`).bind(row, name, owner, game.score, game.linesCleared, now),
        ]);
    } catch (e) {
        if (/UNIQUE/i.test(e.message)) throw new Refused(409, 'used');
        throw e;
    }
    if (Math.random() < 0.02) await db.prepare(`DELETE FROM used WHERE at < ?`).bind(now - 2 * TICKET_LIFE).run();

    const saved = await db.prepare(`SELECT name, owner, score, at AS date FROM players WHERE name_key = ?`).bind(row).first();
    if (!saved || saved.owner !== owner) throw new Refused(409, 'taken');
    return { name: saved.name, score: game.score, best: saved.score, date: saved.date };
}

export default {
    async fetch(request, env) {
        const { pathname } = new URL(request.url);
        const route = `${request.method} ${pathname}`;
        try {
            if (route === 'GET /scores') { await prepare(env.DB); return await scoreList(env.DB); }
            if (route === 'POST /game') return reply(await newTicket(await prepare(env.DB)));
            if (route === 'POST /scores') return reply(await saveGame(request, env.DB));
            if (route === 'POST /device') return reply(await useCode(request, env.DB));
            return reply({ error: 'not found' }, 404);
        } catch (e) {
            if (e instanceof Refused) return reply({ error: e.message }, e.status);
            console.error(e);
            return reply({ error: 'server' }, 500);
        }
    },
};
