// World scores: talks to the score server (server/worker.js).
// Leave the address empty to keep scores on this device only.
const SCORE_SERVER = /^(localhost|127\.|192\.168\.)/.test(location.hostname)
    ? location.origin       // for testing at home
    : 'https://tetris.umittadelen1277.workers.dev';

// The scores kept on this device
const MAX_HIGH_SCORES = 6;
function loadScores() {
    try {
        return JSON.parse(localStorage.getItem('tetrisHighScores') || '[]')
            .map(s => ({ ...s, score: parseInt(s.score) }))     // old saves can hold scores as text
            .filter(s => !isNaN(s.score))
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_HIGH_SCORES);
    } catch { return []; }
}
const saveScores = list => localStorage.setItem('tetrisHighScores', JSON.stringify(list));

const TICKET_FRESH = 6 * 3600 * 1000;   // ms, older ones are swapped before a game
let worldScores = null;                 // every player, best first. null until the server has answered
let listedAt = 0;                       // when the server made that list
let myRank = 0;                         // the player's place on it, 0 for none
const MY_SCORE = 'tetrisMyScore';       // their best world score, as the server confirmed it
let ticketRequest = null;

async function askServer(path, body, timeout = 8000) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeout);
    try {
        const answer = await fetch(SCORE_SERVER + path, { method: body === undefined ? 'GET' : 'POST', body, signal: stop.signal });
        const data = await answer.json();
        if (!answer.ok) throw Object.assign(new Error(data.error), { refused: answer.status < 500 && data.error });
        return data;
    } finally { clearTimeout(timer); }
}

// A game only counts with a ticket from the server, which holds its random seed.
// Fetched before it is needed so the game can start right away, and kept until a game uses it.
const NEXT_TICKET = 'tetrisTicket';
function nextTicket() {
    const t = JSON.parse(localStorage.getItem(NEXT_TICKET));
    return t && t.rules === TetrisRules.RULES && Date.now() - t.at < TICKET_FRESH ? t : null;
}
function prepareTicket() {
    if (!SCORE_SERVER || ticketRequest || nextTicket()) return ticketRequest;
    ticketRequest = askServer('/game', '')
        .then(t => localStorage.setItem(NEXT_TICKET, JSON.stringify({ ...t, at: Date.now() })))
        .catch(() => {})
        .finally(() => { ticketRequest = null; });
    return ticketRequest;
}
function takeTicket() {
    const t = nextTicket();
    localStorage.removeItem(NEXT_TICKET);
    prepareTicket();
    return t;
}

// The server makes the list once an hour and the browser keeps it that long
async function loadWorldScores() {
    if (!SCORE_SERVER || Date.now() - listedAt < 3600 * 1000) return;
    try {
        const { at, all } = await askServer('/scores', undefined, 20000);
        worldScores = all.map(([name, score, date]) => ({ name, score, date }));
        listedAt = at;
    } catch { return; }
    placeMe();
    displayHighScores();
    if (localStorage.getItem(MY_SCORE) !== null || !localStorage.getItem(PLAYER_CODE)) return;
    // Played before scores were remembered here: ask once
    try { await useCode(await playerCode()); } catch (e) { if (e.refused) localStorage.setItem(MY_SCORE, 'null'); }
    placeMe();
    displayHighScores();
}

// Finds the player on the list, and moves them up if their score is newer than the list
function placeMe() {
    const me = JSON.parse(localStorage.getItem(MY_SCORE));
    myRank = 0;
    if (!worldScores || !me) return;
    let i = worldScores.findIndex(s => s.name === me.name && (s.name !== 'Anonymous' || s.date === me.date));
    if (i < 0 || worldScores[i].score < me.score) {
        if (i >= 0) worldScores.splice(i, 1);
        i = worldScores.findIndex(s => s.score < me.score);
        if (i < 0) i = worldScores.length;
        worldScores.splice(i, 0, me);
    }
    myRank = i + 1;
}

// Every player has a code, like K7QM-4XPA-9TRW, that proves a name is theirs. It is made here and
// typed once on any other device they play on. Letters that look like numbers are left out.
const CODE_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const PLAYER_CODE = 'tetrisPlayerKey', NEW_CODE = 'tetrisNewCode';
const isCode = text => /^[2-9A-HJ-KM-NP-Z]{12}$/.test(text);
const showCode = code => code.match(/.{4}/g).join('-');
const readCode = text => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

function makeCode() {
    let code = '';
    while (code.length < 12) {
        const [n] = crypto.getRandomValues(new Uint8Array(1));
        if (n < 248) code += CODE_LETTERS[n % 31];      // 248 = 8 * 31, so every letter is as likely
    }
    return code;
}

// The first version kept a long hidden key instead. It is swapped for a code once, and the new
// code is stored first, so a lost connection halfway can't lose the player's name.
async function playerCode() {
    const key = localStorage.getItem(PLAYER_CODE);
    if (key && isCode(key)) return key;
    if (!key) {
        const code = makeCode();
        localStorage.setItem(PLAYER_CODE, code);
        return code;
    }
    if (!localStorage.getItem(NEW_CODE)) localStorage.setItem(NEW_CODE, makeCode());
    const code = localStorage.getItem(NEW_CODE);
    try { await askServer('/device', JSON.stringify({ key, code, create: true })); } catch { return key; }
    localStorage.setItem(PLAYER_CODE, code);
    localStorage.removeItem(NEW_CODE);
    return code;
}

// Become the player this code belongs to. Fails with refused: 'code' when nobody has it.
async function useCode(text) {
    const code = readCode(text);
    if (!isCode(code)) throw Object.assign(new Error('code'), { refused: 'code' });
    const { name, me } = await askServer('/device', JSON.stringify({ key: await playerCode(), code }));
    localStorage.setItem(PLAYER_CODE, code);
    localStorage.setItem(MY_SCORE, JSON.stringify(me));
    if (name) localStorage.setItem('tetrisPlayerName', name);
    return name;
}

// Returns the name it was saved under
async function sendGame(entry) {
    const { name, best, date } = await askServer('/scores', JSON.stringify({ ...entry, key: await playerCode() }), 15000);
    localStorage.setItem(MY_SCORE, JSON.stringify({ name, score: best, date }));
    placeMe();
    return name;
}

// A game that couldn't be sent, saved for the next visit
const WAITING = 'tetrisWaiting';
function keepForLater(entry) {
    try { localStorage.setItem(WAITING, JSON.stringify(entry)); } catch { /* storage full */ }
}
async function sendWaiting() {
    const text = SCORE_SERVER && localStorage.getItem(WAITING);
    if (!text) return;
    try { await sendGame(JSON.parse(text)); } catch (e) { if (!e.refused) return; }
    if (localStorage.getItem(WAITING) === text) localStorage.removeItem(WAITING);
    displayHighScores();
}
