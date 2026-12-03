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
- **AWS Lambda** (Node 22) for the API, **DynamoDB** to keep things, behind **CloudFront** with the site on **S3**. For now, until the AWS account's verified, the site and API run on **Fly.io** instead, still on DynamoDB: see [Running on Fly.io (temporary)](#running-on-flyio-temporary)
- **Terraform** for all of it
- **Node's test runner** for the unit tests, **Playwright** end to end, **Oxlint**

TypeScript runs straight in Node (which strips the types), so the API, scripts and tests need no build step; only the Lambda and the Fly server are bundled, by esbuild.

## Project structure

- `src/shared/`: the API's request and response types, and the limits on names and so on, used by both ends
- `src/api/`
  - `draw.ts`: drawing names (below)
  - `app.ts`: the API's routes and what each does, given a store, a clock and randomness, so the tests run it whole
  - `store/`: where things are kept. `store.ts` is the interface, `dynamo.ts` DynamoDB's implementation (its comment has the table's layout), `memory.ts` an in-memory one for development and tests
  - `secrets.ts`: ids, tokens and scrypt password hashing; `validate.ts`, `views.ts`, `http.ts`: checking requests, shaping responses
  - `lambda.ts`: the Lambda's entry point; `local-server.ts`: CloudFront's stand-in, locally and on Fly; `server.ts`: the Fly server's entry point
- `src/web/`: the site. `pages/` has one component per page (Home, Create, GroupPage, Admin), `api.ts` the API client, `device.ts` this browser's token, `router.ts` the routing
- `scripts/`: `dev.ts` (local development), `serve.ts` (the built site and API together, for the end-to-end tests), `build-api.ts` (bundles the Lambda and the Fly server), `record-gif.ts` (the README's GIF of the front page; its options are at the top)
- `e2e/`: Playwright tests
- `infra/`: Terraform. `bootstrap/` is applied once by hand; the rest by CI on every push to master
- `Dockerfile`, `fly.toml`, `infra/fly/`, `docs/fly.md`: running on Fly.io, for now

## Local development

```
npm install
npm run dev      # the site on http://localhost:5173, the API on :8787
npm run build    # type-check, build the site (dist/) and bundle the Lambda (dist-api/) and Fly server (dist-server/)
npm run lint
npm test         # unit tests
npm run e2e      # end-to-end tests (first time: npx playwright install chromium)
npm run record-gif   # re-record docs/home.gif, the front page in the README, from the build (needs ffmpeg; gifsicle optional)
```

`npm run dev` keeps its data in memory, saved to `.dev-data.json` between restarts: delete it to start afresh.

The store's tests run against the in-memory store, and against DynamoDB too when `DYNAMODB_ENDPOINT` is set, as CI does. To run them against [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html) yourself:

```
docker run --rm -p 8000:8000 amazon/dynamodb-local:2.6.1
DYNAMODB_ENDPOINT=http://localhost:8000 npm test
```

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
- **AWS**: the bucket and the Lambda's function URL are private, reached only through CloudFront with Origin Access Control. The Lambda's role can only read and write its table and write its logs. Responses carry a strict content security policy (`infra/security-headers.json`), which the local server applies too, so the end-to-end tests would catch a page breaking it.

## Infrastructure

```
            santa.blakeslee.uk (Route 53 → CloudFront, ACM certificate)
                 │
   ┌─────────────┴──────────────┐
   │ /*                         │ /api/*
   ▼                            ▼
 S3 bucket (dist/)        Lambda function URL (dist-api/) ──▶ DynamoDB
 SPA rewrite function     signed by CloudFront (OAC)
```

- `infra/`: the site's bucket (`site.tf`), the distribution, its policies and the SPA rewrite function (`cdn.tf`, `spa-rewrite.js`), the Lambda, its role and the table (`api.tf`), and the certificate and DNS records (`dns.tf`). State is in S3, locked with S3's own lock files.
- `infra/bootstrap/`: the role GitHub Actions deploys with, and the permissions boundary on any role that role makes. See below.

Browsers send their request bodies' SHA-256 in `x-amz-content-sha256` (`src/web/api.ts`): CloudFront has to sign its requests to the function URL, body included, and can't hash the body itself.

It costs next to nothing: Lambda and DynamoDB charge per request (Lambda's free tier is a million a month, and DynamoDB's on-demand charges for a family's worth come to fractions of a penny), and the rest is CloudFront's and Route 53's pennies.

### CI and deploys

`.github/workflows/ci.yml`, on every pull request and push to master:

1. **test**: lint, build (with its type-check), unit tests (against DynamoDB Local too), end-to-end tests
2. **terraform**: `fmt` and `validate` both configs, and `test` the main one
3. **deploy**, on pushes to master once both pass: assumes the deploy role by OIDC (no AWS secrets in the repo), `terraform apply`, uploads the site (hashed assets cached for a year, `index.html` never), invalidates CloudFront, and checks the API answers through it, a GET and a signed POST. It runs only with `HOSTING=aws`
4. **deploy-fly**, with `HOSTING=fly` ([above](#running-on-flyio-temporary)): deploys the tested build to Fly.io, and checks it answers

### The deploy role

The role (`infra/bootstrap/main.tf`) trusts only this repository's pushes to master, by its owner and repository ids as well as names, so a re-created repository of the same name doesn't match. It can manage only what's named `secret-santa*`: the site bucket, the table, the Lambda, its log group, the state; DNS records for `santa.blakeslee.uk` (and its certificate's validation records) only; and CloudFront, apart from the distributions it's told to leave alone. Any role it creates or changes must carry the `secret-santa-boundary` permissions boundary, which allows no more than the API needs, so it can't use a Lambda to get more than it has.

### First-time setup

Once, with your own AWS credentials (an administrator's), from the repository's root:

1. Make the bucket for Terraform's state:

   ```
   ./infra/bootstrap/create-state-bucket.sh secret-santa-tfstate-<account id>
   ```

2. Make the deploy role. Copy `infra/bootstrap/terraform.tfvars.example` to `terraform.tfvars` beside it and fill it in, then:

   ```
   cd infra/bootstrap
   terraform init -backend-config="bucket=secret-santa-tfstate-<account id>"
   terraform apply
   ```

3. In the repository's settings (Secrets and variables → Actions → Variables), set:
   - `AWS_DEPLOY_ROLE_ARN`: the `deploy_role_arn` the apply printed
   - `TF_STATE_BUCKET`: the bucket's name
   - `HOSTING`: `aws` (or `fly`: see [docs/fly.md](docs/fly.md))

4. Push to master, or re-run the latest CI run. The first deploy makes everything; the certificate's validation and the new distribution take a while.

Until the variables are set, CI tests everything and skips the deploy.

## Running on Fly.io (temporary)

The AWS account can't make CloudFront distributions or run the Lambda until it's verified, so for now the site runs on Fly.io. The whole thing, setup and the way back, is in **[docs/fly.md](docs/fly.md)**.

```
 santa.blakeslee.uk (Route 53 CNAME → secret-santa-sorted.fly.dev)
        │
        ▼
 Fly.io, lhr: one machine, stopped when idle
 Node server (src/api/server.ts): dist/ and /api/*  ──▶  DynamoDB, the same table
```

- **Architecture**: one Node server (`src/api/server.ts`) serves the site and the API, on the same DynamoDB table, so nothing moves either way. It's `local-server.ts`, the server the end-to-end tests run against, with the security headers and compression CloudFront would add. The image (`Dockerfile`) is Node 22 Alpine with `dist/` and the bundled `dist-server/server.mjs`, run as a non-root user. `fly.toml` has one small machine in London that stops when idle.
- **Where it runs** is the repository variable `HOSTING`, `aws` or `fly`. With `fly`, CI's `deploy-fly` job deploys the tested build and smoke-tests it, and the AWS `deploy` job doesn't run, so nothing runs Terraform against the restricted account.
- **AWS, by hand**: the IAM user `secret-santa-fly`, with the policy in `infra/fly/table-policy.json`, which only reads and writes items in the one table, and the CNAME in `infra/fly/dns.json`. Both are made with the AWS CLI, which touches only IAM and Route 53.
- **Secrets**: the user's `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in Fly's secrets. In the repository's settings, `FLY_API_TOKEN` is a deploy token for the app.
- **DNS**: the CNAME, and `fly certs add santa.blakeslee.uk` gets a Let's Encrypt certificate. Check `dig CAA blakeslee.uk` allows Let's Encrypt first.
- **Switching back**: once the Lambda and CloudFront work, check `terraform plan -var hosting=aws`. Delete the CNAME, set `HOSTING` to `aws`, and re-run CI. Then destroy the Fly app and delete the IAM user. The details are in [docs/fly.md](docs/fly.md#switching-back-to-aws). (`infra/` can also run with `hosting=fly`, making none of CloudFront or the Lambda, but that runs Terraform against the account, so it isn't the way chosen.)
- **If DynamoDB is blocked as well**, the fallback is a SQLite `Store` on a Fly volume, held to `src/api/store/store.test.ts`. It isn't built.

## Still to do

- Recovering a forgotten organiser password, perhaps by email
- Wish lists, or asking your Secret Santa a question anonymously
