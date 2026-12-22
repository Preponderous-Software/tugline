# Tugline daily board

A small service with no npm dependencies. A player sends the input log of a daily run; the server plays it
again with the game's own `src/sim` and `src/game`, and keeps the score it worked out itself. The score in
the log is ignored. It is not deployed, so the game's side of it is switched off.

## Run it locally

```sh
node board/server.mjs                  # http://127.0.0.1:8787, data in ./board-data
curl http://127.0.0.1:8787/api/health
```

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` (`0.0.0.0` in the image) | Address to listen on |
| `PORT` | `8787` | Port |
| `BOARD_DATA` | `./board-data` (`/data` in the image) | Where days and logs are stored |
| `BOARD_ORIGINS` | the arcade site and `http://127.0.0.1:*` | Comma-separated origins allowed by CORS. `:*` matches any port. In production, list only the arcade site. |
| `TRUST_PROXY` | unset | `1`: rate-limit by the last `X-Forwarded-For` address. Set it only behind exactly one proxy. |

## Endpoints

- `POST /api/runs` with `{ "name": "ABC", "log": { ... } }`, where `log` is what **Save replay** writes.
  Returns `{ ok: true, score, rank }`, or `{ ok: false, error }` with a message that can be shown to the
  player. `rank` is the player's standing for that day (their best run, which may not be this one), or
  `null` if the day is full of better runs. Status: 400 refused, 403 origin, 413 too big, 429 rate limit,
  503 busy.
- `GET /api/board?date=YYYY-MM-DD`: the top 20, `[{ rank, name, score, wave }]`.
- `GET /api/health`.

## Rules

- **Dates.** The daily seed is the player's local date. Accepted: any date that is today or yesterday
  somewhere on Earth (UTC-12 to UTC+14), so 3 dates, or 4 for two hours a day.
- **Runs.** Finished (won, lost or ended), not quick, not endless. A log with Keep going is refused: submit
  from the victory screen. Tuned runs are never recorded by the game, and the server always uses the
  standard physics.
- **Limits.** Body at most 2 MB; run at most 30 minutes of ticks and 64 actions; 10 submissions per address
  per minute; one verification at a time with 8 waiting, each in a worker thread stopped after 60 s (the gateway proxy timeout must be at least that); 500
  players a day. Old days are not deleted.
- **One entry per name per day**, the best one. Ties go to the earlier submission.

## What it does not stop

The server proves a score came from those inputs, not that a person made them: a script can play the sim.
Initials are not authenticated, so anyone can use anyone's. Who a run belongs to is decided in
`identity.mjs` alone, ready to be replaced by a sign-in. `store.mjs` is the only code that knows how data is
kept; run one server per data directory.

To re-check a stored run: `node tools/verify-run.mjs board-data/logs/<date>/<id>.json`.

## The game's side

`src/ui/board-client.js` and the results and start screens in `src/ui/run-ui.js`. It is switched off: the
constant `BOARD_URL` there is empty, and while it is, nothing about the board shows. To try it, start the
board, serve the game from `127.0.0.1` and open it with `?board=http://127.0.0.1:8787`.

- **Submit to board** on the results screen of a finished daily run (not quick, endless, tuned, or after
  Keep going; a won run is submitted from the victory screen). 3 initials, remembered in the browser; on a
  gamepad, up / down turns a letter and A moves on. Then "Rank 4 · score 1,234" or the server's error.
- **Today's board** on the start screen: the top 5 for the daily seed's date. If it is empty or cannot be
  reached, it is not shown, and the game never waits for it.

## Deploying to the gateway (needs the owner)

None of this has been done.

1. Agree to the deploy. (Identity is decided: 3 initials.)
2. Open a PR on the gateway's registry adding a route for the board (a hostname or a path), pointing at
   port 8787 of this service, with a persistent volume on `/data`.
3. Build the image from the repository root with `board/Dockerfile` as the gateway builds its services.
4. Set `BOARD_ORIGINS=https://tugline.play.danielstephenson.dev`, and `TRUST_PROXY=1` if the gateway is the
   only way in and appends `X-Forwarded-For`.
5. Check `/api/health` through the public address, then set `BOARD_URL` in `src/ui/board-client.js`. The arcade-onboard skill covers the
   game's own static site; the board is a separate service.
6. Redeploy the board whenever a release changes `src/sim` or `src/game`.
