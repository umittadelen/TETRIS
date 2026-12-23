# World scores

`worker.js` keeps the world scores on Cloudflare's free plan. Players send in their moves, and it
replays them with `../rules.js` to get the score, so a made-up score does nothing.

## Going online

You only do this once.

1. Push this repository to GitHub.
2. Make a free account at https://dash.cloudflare.com and confirm your email address.
3. Go to Workers & Pages > Create application > GitHub. When GitHub asks what Cloudflare may see,
   choose "Only select repositories" and pick `TETRIS`.
4. Name it `tetris`, the same as in `wrangler.jsonc`. Leave the build command empty and press
   "Save and Deploy". Cloudflare makes the database during this step.
5. Open the address you get (`https://tetris.<something>.workers.dev`) with `/scores` at the end.
   You should see `{"scores":[]}`.
6. Put the address, without `/scores`, between the quotes of `SCORE_SERVER` in `online.js`.
7. Copy the database's ID from the dashboard into `wrangler.jsonc`, as `"database_id": "..."` next
   to `database_name`. Later updates then keep using the same database.
8. Push again.

## Names and codes

A name belongs to the first player who saves a score with it. Every player has a code, shown under
"my scores and code". Typing it on another device makes that device the same player, and it also
brings a name back after the browser data was cleared. The database only keeps a hash of the code,
so a lost code can't be looked up. Free the name instead, as below.

## Removing a score

Open the database in the Cloudflare dashboard, go to Console and run this, with the name in small
letters:

    DELETE FROM players WHERE name_key = 'the name';

Someone else can then take the name.

## Changing the game

The rules are in `rules.js`. If a change there makes games play out differently, raise `RULES` too.
One push updates both the page and the score server.

    node server/test.mjs     tests the rules and the score server
    node server/local.mjs    runs the score server on this computer
