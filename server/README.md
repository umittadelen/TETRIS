# World scores

`worker.js` runs on Cloudflare's free plan and keeps the world scores. It replays every game with
`../rules.js`, the same file the page plays with, and works the score out itself.

## Going online (once)

1. Push this repository to GitHub.
2. Make a free account at https://dash.cloudflare.com and confirm your email address.
3. Open **Workers & Pages > Create application > GitHub**. When GitHub asks, choose
   **Only select repositories** and pick `TETRIS`.
4. Name it `tetris` (the same as in `wrangler.jsonc`), leave the build command empty and press **Save and Deploy**.
   Cloudflare makes the database itself.
5. Open the address you get (`https://tetris.<something>.workers.dev`) with `/scores` at the
   end. It should show `{"scores":[]}`.
6. Put that address, without `/scores`, between the quotes of `SCORE_SERVER` in `online.js`.
7. Copy the database's ID from its page in the dashboard into `wrangler.jsonc`, as
   `"database_id": "..."` next to `database_name`, so later updates keep using the same database.
8. Push again.

## Removing a score

Open the database in the Cloudflare dashboard, then **Console**, and run (name in small letters):

    DELETE FROM players WHERE name_key = 'the name';

This also frees the name for someone else.

## Changing the game

Change rules only in `rules.js`, and raise `RULES` there when a game would play out differently.
Pushing updates the page and the score server together.

    node server/test.mjs     checks the rules and the score server
    node server/local.mjs    runs the score server on this computer
