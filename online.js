// World scores: talks to the score server (server/worker.js).
// With no address here the game keeps scores on this device only.
const SCORE_SERVER = '' ||
    (/^(localhost|127\.|192\.168\.)/.test(location.hostname) ? location.origin : '');     // trying things out at home

const TICKET_FRESH = 6 * 3600 * 1000;   // ms, older ones are swapped before a game
let worldScores = null;                 // null until the server has answered
let nextTicket = null, ticketRequest = null;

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

// Every counted game needs a ticket with its random seed. One is always fetched ahead.
function prepareTicket() {
    if (!SCORE_SERVER || ticketRequest || (nextTicket && Date.now() - nextTicket.at < TICKET_FRESH)) return ticketRequest;
    nextTicket = null;
    ticketRequest = askServer('/game', '')
        .then(t => { if (t.rules === TetrisRules.RULES) nextTicket = { ...t, at: Date.now() }; })
        .catch(() => {})
        .finally(() => { ticketRequest = null; });
    return ticketRequest;
}
function takeTicket() {
    const t = nextTicket && Date.now() - nextTicket.at < TICKET_FRESH ? nextTicket : null;
    nextTicket = null;
    prepareTicket();
    return t;
}

async function loadWorldScores() {
    if (!SCORE_SERVER) return;
    try { worldScores = (await askServer('/scores')).scores; } catch { return; }
    displayHighScores();
}

// Names belong to the device that used them first. This key proves it is the same device.
function playerKey() {
    let key = localStorage.getItem('tetrisPlayerKey');
    if (!key) {
        key = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        localStorage.setItem('tetrisPlayerKey', key);
    }
    return key;
}

async function sendGame(entry) {
    const result = await askServer('/scores', JSON.stringify({ ...entry, key: playerKey() }), 15000);
    worldScores = result.scores;
    return result;
}

// A game that could not be sent waits here and goes out on a later visit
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

window.addEventListener('online', () => { prepareTicket(); sendWaiting(); });
