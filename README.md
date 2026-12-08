# Secret Santa

[![CI](https://github.com/Stephan5/secret-santa/actions/workflows/ci.yml/badge.svg)](https://github.com/Stephan5/secret-santa/actions/workflows/ci.yml)

Secret Santa, sorted. Put everyone's names in, draw them all at once, and send one link: each person picks their name and sees who they're buying for, on their own phone, wherever they are. And it stays secret, even from the organiser: nobody sees who has whom until the results are revealed, if they ever are, and if anyone peeks, it shows.

[santa.blakeslee.uk](https://santa.blakeslee.uk)

![The front page, with snow falling and settling on the button and the steps](docs/home.gif)

## How it works

- **A Secret Santa** (a *group* in the code) has a name, an organiser password, the names in the hat (*people*), some rules, and its *draws*: 2026, 2027 and so on. Anyone can start one. It lives at `/g/<uuid>`, and the link is the only way in: nothing lists them.
- **The organiser** is one of the people, always: starting a Secret Santa asks for your name, put in the hat first, and then everyone else's. Everyone's told who's organising, by name, wherever the site says to ask them something (to reset a name, say), and their message on a draw is signed with it. They stay in the hat until they hand over to someone else, on the organiser's page (who then needs the password); they can still sit a draw out. Secret Santas started before it was asked have none until the organiser says who it is, and say "the group organiser" meanwhile.
- **Signing in**: the organiser signs in at `/g/<uuid>/admin` with the password to add, rename and take out people, set the rules, and create, run, redo and delete draws, and take someone out of a draw that's been drawn (from the draw, or when taking them out of the hat, which asks). They see who has opened their name, never who has whom.
- **A draw** pairs up some of the people, chosen when it's created, all at once on the server, so nobody's left holding their own name. Each person buys for one other, or for two or three, also set on the draw (and bought for by as many). Until anyone has looked, it can be drawn again, undone or deleted.
- **Opening a name** is tied to the first browser to do it: that one can come back to it, any other is told it's already been opened. And a browser can open just one name in a draw, the organiser's included (to try it out, a private window is a new browser). So peeking can't be stopped (anyone with the link can open a name nobody's opened yet, from another browser), but it shows: the real person finds theirs already opened, and asks the organiser, who can reset it. Resetting a name frees the browser that had it to open another.
- **Someone dropping out** once names are drawn doesn't mean drawing them all again. Everyone who's opened theirs keeps who they've got, except whoever was buying for the person leaving, and everyone who hasn't is drawn again (nobody's seen theirs, so nobody can tell). The rules are kept if they can be; if they can't, it goes ahead anyway, dropping the least of them it can (one big loop first, then no swaps, then repeats, couples last), and tells the organiser which. Only if there's no way at all, even with no rules, does someone else who's opened theirs change. Whoever's slip changed sees it next time they look, on the same device, with a note saying so. The organiser isn't told whose changed (that would say who had whom), so they ask everyone who's opened theirs to look again.
- **A draw's details**: a budget (a whole amount, in pounds, euros or one of a few dollars), the day presents are swapped, and a message from the organiser (where, when, a theme). They're shown to everyone on the group's page, before and after they open their name, and can be changed whenever, before names are drawn or after. A new draw starts with the last one's budget.
- **The message to send with the link**: on the organiser's page, a message for the group chat, made up from the latest draw's budget and day and ending with the link, which the organiser can change before copying it. A change is kept in that browser (`localStorage`), for that draw, not on the server.
- **Results** are kept secret for good, or shown to everyone from the day after presents are swapped (from midnight, in the organiser's time zone), following the day if it moves. Before then nobody, the organiser included, can see a pairing but its giver. (The API still takes any date and time, and a draw from before that was the choice keeps whatever it had until it's changed.)
- **Rules**: people who never draw each other (couples, either way round), not getting who you had in the last N draws (one, by default), no swaps (if A has B, B doesn't have A), and one big loop (A → B → C → … → A; with more than one each, every round is its own loop). When no draw fits, it says which rules are in the way, and, with more than one each, how many each could buy for instead.

The site never calls a person "a Secret Santa", which could mean either end of a pairing: you're "buying for" someone.

## Tech stack

- **React 19 + TypeScript**, built with **Vite 8**: a single-page app, plain CSS, always dark (a snowy Christmas night), in Baloo 2, Space Mono and Caveat (OFL, in `src/web/fonts/`)
- **Node 22** for the API and the site's server, one process, on **Fly.io**
- **SQLite** (Node's own `node:sqlite`) to keep things, on a Fly volume, copied to **Cloudflare R2** by **Litestream**
- **Node's test runner** for the unit tests, **Playwright** end to end, **Oxlint**

TypeScript runs straight in Node (which strips the types), so the API, scripts and tests need no build step; only the server is bundled, by esbuild.

## Project structure

- `src/shared/`: the API's request and response types, and the limits on names and so on, used by both ends
- `src/api/`
  - `draw.ts`: drawing names (below)
  - `app.ts`: the API's routes and what each does, given a store, a clock and randomness, so the tests run it whole
  - `store/`: where things are kept. `store.ts` is the interface, `sqlite.ts` SQLite's implementation (its comment has the tables), `memory.ts` an in-memory one for development and tests, and `dynamo-export.ts` reads the old DynamoDB table's export, for `import.ts`
  - `secrets.ts`: ids, tokens and scrypt password hashing; `validate.ts`, `views.ts`, `http.ts`: checking requests, shaping responses
  - `local-server.ts`: the web server, with its security headers (`security-headers.json`); `server.ts`: the entry point on Fly; `import.ts`: the one-off import from DynamoDB
- `src/web/`: the site. `pages/` has one component per page (Home, Create, GroupPage, Admin), `api.ts` the API client, `device.ts` this browser's token, `router.ts` the routing
- `scripts/`: `dev.ts` (local development), `serve.ts` (the built site and API together, for the end-to-end tests), `build-api.ts` (bundles the server), `start.sh` (the container's entry point: Litestream, then the server), `record-gif.ts` (the README's GIF of the front page; its options are at the top)
- `e2e/`: Playwright tests
- `Dockerfile`, `fly.toml`, `litestream.yml`, `docs/fly.md`: running on Fly.io

## Local development

```
npm install
npm run dev      # the site on http://localhost:5173, the API on :8787
npm run build    # type-check, build the site (dist/) and bundle the server (dist-server/)
npm run lint
npm test         # unit tests
npm run e2e      # end-to-end tests (first time: npx playwright install chromium)
npm run record-gif   # re-record docs/home.gif, the front page in the README, from the build (needs ffmpeg; gifsicle optional)
```

`npm run dev` keeps its data in memory, saved to `.dev-data.json` between restarts: delete it to start afresh.

The store's tests run against both stores, SQLite in memory. The end-to-end tests run on SQLite in memory too, as production does on disk.

## Drawing names

`src/api/draw.ts`. A draw is a random permutation of the people in it, in which nobody gets themselves and every rule holds. It shuffles until a shuffle fits, so every draw that fits is equally likely. With more than one each, it's that many rounds, each a permutation, none giving anyone someone they have in another, shuffled a round at a time (random, though no longer exactly uniform). If the rules leave so few that 20,000 shuffles all miss, it searches for one instead (still random, though not quite uniform), or proves there isn't one, and then tries dropping each rule in turn to say which are in the way. Randomness comes from `crypto.randomInt`.

Taking someone out of a drawn draw (`repair`, in the same file) is the same thing with some of each round already filled in: those who've opened theirs, kept. The rest of each round is shuffled in around them, so every way of finishing it is equally likely (with one each), and searched for if shuffling keeps missing. It tries the rules first, then without the fewest, least important of them it can, and only if that fails with no rules at all lets go of those who've opened theirs, one at a time, starting with whoever was buying for the person leaving (they're changing anyway).

Its tests (`draw.test.ts`) check, against a brute-force enumeration of hundreds of random small groups and rule sets (one each and several), that it finds a draw exactly when one exists and that every draw keeps every rule, and that each possible draw comes up equally often with one each (chi-squared); and, for a repair, that it keeps everyone it can, drops the fewest, least important rules it can (against the same brute force), and finishes each repair equally likely.

## Security

- **Links**: a group's id is a random UUID, and knowing it is what lets you see the group and open names. Nothing lists groups. Every page is `noindex`.
- **The organiser password** is hashed with scrypt at OWASP's recommended cost (N = 2^17, r = 8, p = 1). Signing in gives a session token, good for 12 hours, kept in the tab's `sessionStorage`; the API stores only its hash. Ten wrong passwords in a row lock a group's sign-in for 15 minutes. There's no recovery yet.
- **Opening a name** sends a random token the browser keeps in `localStorage`; the API keeps its hash on the pairing, set by one conditional write, so only one browser can ever win it. One name a browser is checked against the draw as read just before, not in that write, so two names opened at the same instant could both get through; and a private window or cleared site data is a new browser. It's to stop the casual peek, not the determined one.
- **Rate limits**: an address can start ten Secret Santas an hour.
- **The organiser can't see pairings**, but could see them all by setting the day presents are swapped to yesterday, with the results shown after, which shows them to everyone, so it would be noticed.
- **Headers**: responses carry a strict content security policy (`src/api/security-headers.json`), HSTS and the rest, from the same server the end-to-end tests run against, so they'd catch a page breaking it.
- **The data** is one SQLite file on the Fly volume and its copy in R2, which only the app's R2 token (in Fly's secrets) can read.

## Infrastructure

```
 santa.blakeslee.uk (CNAME → secret-santa-sorted.fly.dev)
        │
        ▼
 Fly.io, lhr: one machine, stopped when idle
 Node server (src/api/server.ts): dist/ and /api/*  ──▶  SQLite on a Fly volume  ──Litestream──▶  Cloudflare R2
```

All of it, setup, running it, and getting a copy of the data, is in **[docs/fly.md](docs/fly.md)**.

- **The image** (`Dockerfile`) is Node 22 with `dist/`, the bundled `dist-server/server.mjs` and Litestream. `fly.toml` has one small machine in London that stops when idle, with the database's volume.
- **Backups**: Litestream sends every change to R2 within a second or so, and a new or empty volume is restored from there on start. Any moment's copy can be had back with `litestream restore`.
- **Secrets**: the R2 token's `LITESTREAM_ACCESS_KEY_ID` and `LITESTREAM_SECRET_ACCESS_KEY`, with `LITESTREAM_BUCKET` and `LITESTREAM_ENDPOINT`, in Fly's secrets. In the repository's settings, `FLY_API_TOKEN` is a deploy token for the app.
- **DNS**: one CNAME, and `fly certs add santa.blakeslee.uk` got a Let's Encrypt certificate.

It costs next to nothing: Fly charges for the machine only while it runs, plus pennies for the volume, and R2's free tier is far more than it needs.

It used to run on AWS (Lambda, DynamoDB, CloudFront and S3, by Terraform) and then on Fly against the same DynamoDB table; that's all in the history before December 2026.

### CI and deploys

`.github/workflows/ci.yml`, on every pull request and push to master:

1. **test**: lint, build (with its type-check), unit tests, end-to-end tests, and builds the Docker image and checks Litestream runs in it
2. **deploy**, on pushes to master once that passes: deploys the tested build to Fly.io, and checks it answers, a GET and a POST

## Still to do

- Recovering a forgotten organiser password, perhaps by email
- Wish lists, or asking your Secret Santa a question anonymously
