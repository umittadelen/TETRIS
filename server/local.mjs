// Runs the score server on this computer, for trying things out: node server/local.mjs [address] [database file]
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import worker from './worker.js';

// The few parts of Cloudflare's D1 that worker.js uses
export function localDatabase(file = ':memory:') {
    const db = new DatabaseSync(file);
    const statement = (sql, args = []) => ({
        bind: (...a) => statement(sql, a),
        all: async () => ({ results: db.prepare(sql).all(...args) }),
        first: async () => db.prepare(sql).get(...args) ?? null,
        run: async () => { db.prepare(sql).run(...args); },
    });
    return {
        prepare: sql => statement(sql),
        async batch(list) {
            db.exec('BEGIN');
            try {
                const out = [];
                for (const s of list) out.push(await s.all());
                db.exec('COMMIT');
                return out;
            } catch (e) { db.exec('ROLLBACK'); throw e; }
        },
    };
}

export function serve(address, port, DB) {
    return createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
        const answer = await worker.fetch(new Request(`http://${address}:${port}${req.url}`, { method: req.method, body }), { DB });
        res.writeHead(answer.status, Object.fromEntries(answer.headers));
        res.end(await answer.text());
    }).listen(port, address);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [address = '127.0.0.1', file] = process.argv.slice(2);
    serve(address, 8787, localDatabase(file));
    console.log(`Score server: http://${address}:8787/scores`);
}
