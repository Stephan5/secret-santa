# Running on Fly.io

The site and the API are one Node server on [Fly.io](https://fly.io), keeping everything in a SQLite database on a Fly volume. [Litestream](https://litestream.io) copies every change to a bucket in [Cloudflare R2](https://developers.cloudflare.com/r2/) within a second or so, and puts the database back from there if the volume's ever new or lost. Nothing's on AWS.

```
            santa.blakeslee.uk (CNAME → secret-santa-sorted.fly.dev, Let's Encrypt certificate from Fly)
                 │
                 ▼
   Fly.io, London (lhr): one shared-CPU machine, stopped when idle
   Litestream ─┬─ runs ─▶ Node server (src/api/server.ts): dist/ and /api/*
               │                  │
               │                  ▼
               └─ copies ──  /data/secret-santa.db (Fly volume secret_santa_data)
                    │
                    ▼
              Cloudflare R2, bucket secret-santa-db
```

- **The server** is `src/api/server.ts`: the API on the SQLite store (`src/api/store/sqlite.ts`, using Node's own `node:sqlite`, so there's nothing to install) and the built site, both served by `src/api/local-server.ts`, the same server the end-to-end tests use. `npm run build` bundles it into `dist-server/server.mjs`.
- **The image** (`Dockerfile`) is `node:22-bookworm-slim`, Litestream's binary, `dist/` and `dist-server/`. Its entry point, `scripts/start.sh`, restores the database from R2 if the volume hasn't got one, then runs the server under `litestream replicate`, all as the `node` user.
- **`fly.toml`**: one `shared-cpu-1x` machine with 512 MB (each organiser sign-in's scrypt hash needs 128 MB of its own), in `lhr`, with the volume at `/data`. It's stopped when nobody's using it and started by Fly's proxy on the next request, which takes a second or so. HTTPS only, health checked at `/api/health`.
- **Client addresses**, for the rate limit on new Secret Santas, come from Fly's `Fly-Client-IP` header, which Fly's proxy sets and overwrites. The server trusts that header only because `fly.toml` sets `CLIENT_IP_HEADER=fly-client-ip`.
- **CI**: a push to master runs the `deploy` job, which deploys the tested build to Fly and smoke-tests it at `https://secret-santa-sorted.fly.dev`.

Why SQLite: there's one small machine and a family's worth of data, so a database server would be more to run and pay for than the app. A file goes anywhere a container does, Litestream's copy is plain S3 storage, and the bucket's at Cloudflare rather than Fly, so either can be swapped without the other. Fly charges for the machine only while it's running, plus a few pence a month for a 1 GB volume ([pricing](https://fly.io/docs/about/pricing/)); R2's free tier is 10 GB ([pricing](https://developers.cloudflare.com/r2/pricing/)).

## Moving off DynamoDB (once)

The site was on a DynamoDB table until December 2026. This is how its data moves into SQLite, in order. Do it at a quiet time: between the deploy (step 4) and the import (step 6), existing Secret Santas aren't there, for a few minutes. Nothing's lost, because nothing writes to DynamoDB once the new version's live.

You need [flyctl](https://fly.io/docs/flyctl/install/), the AWS CLI with your own administrator's credentials (not `secret-santa-fly`'s: it can't scan), and a Cloudflare account. Run everything from the repository's root.

### 1. Keep a copy of the table

```bash
aws dynamodb scan --table-name secret-santa --region eu-west-2 --output json > secret-santa-dynamodb-before.json
```

The CLI pages through the whole table and writes it as one file. It holds organisers' password hashes, so keep it somewhere private, and out of the repository. This one's only a backstop: step 5 takes the copy that's imported.

### 2. Make the bucket

In the Cloudflare dashboard, R2 → Create bucket:

- Name: `secret-santa-db`
- Location: Automatic, or a location hint of Western Europe

Then R2 → Manage API tokens → Create API token:

- Permissions: Object Read & Write
- Specify bucket: `secret-santa-db` only
- TTL: forever

It shows an Access Key ID, a Secret Access Key, and an S3 endpoint, `https://<account id>.r2.cloudflarestorage.com`. You won't see the secret again.

### 3. Give the app its volume and secrets

```bash
fly volumes create secret_santa_data --app secret-santa-sorted --region lhr --size 1
```

It warns that one volume means no redundancy. That's what the copy in R2 is for, so say yes.

Then the bucket's settings, and away with the AWS key. `--stage` keeps them for the next deploy rather than restarting the app with them now (the current version can't use them):

```bash
fly secrets set --stage --app secret-santa-sorted \
  LITESTREAM_BUCKET=secret-santa-db \
  LITESTREAM_ENDPOINT=<account id>.r2.cloudflarestorage.com \
  LITESTREAM_ACCESS_KEY_ID=<access key id> \
  LITESTREAM_SECRET_ACCESS_KEY=<secret access key>
fly secrets unset --stage --app secret-santa-sorted AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
```

(Run the `set` with a space in front of it, if your shell's set to keep those out of its history, or type the secret in from a prompt.)

### 4. Deploy

Merge the pull request. CI deploys it. If it fails at the volume, check step 3's `fly volumes list`: the volume has to be in `lhr`, and unattached.

```bash
fly logs --app secret-santa-sorted
```

should show Litestream starting, finding no backup to restore (`-if-replica-exists`), and the server `Serving the site and the API on :8080, database /data/secret-santa.db`.

### 5. Take the copy to import

Now that nothing writes to DynamoDB, scan it again:

```bash
aws dynamodb scan --table-name secret-santa --region eu-west-2 --output json > secret-santa-dynamodb.json
jq '[.Items[] | select(.sk.S == "GROUP")] | length' secret-santa-dynamodb.json
```

That's how many Secret Santas there are.

### 6. Import it

Wake the machine, then put the file on the volume:

```bash
curl https://secret-santa-sorted.fly.dev/api/health
fly ssh sftp shell --app secret-santa-sorted
```

In the sftp shell: `put secret-santa-dynamodb.json /data/dynamodb.json`, then Ctrl-D. Then run the import, as the `node` user like the server, so any file it makes is the server's:

```bash
fly ssh console --app secret-santa-sorted -C "setpriv --reuid=node --regid=node --init-groups node /app/dist-server/import.mjs /data/dynamodb.json /data/secret-santa.db"
```

It says how many groups it imported, and how many groups, people, draws and pairings the database now holds. The groups should match step 5's count. It's safe to run again: a group that's already there is skipped. Sessions and rate limit counters aren't brought over, so organisers just sign in again.

Then delete the file from the volume:

```bash
fly ssh console --app secret-santa-sorted -C "rm /data/dynamodb.json"
```

### 7. Check

Open a Secret Santa you know at `https://santa.blakeslee.uk/g/<id>`: its people, draws, and who's opened their names should all be as they were. Sign in as its organiser. Then check the copy in R2 (below, [Getting a copy](#getting-a-copy-of-the-database)) has it too.

### 8. Delete the AWS pieces

Only once step 7's done. In the IAM console:

- **Users** → `secret-santa-fly` → Delete. The console deletes its access keys and policies with it.
- **Roles** → `secret-santa-deploy` and `secret-santa-api` → Delete. (`secret-santa-api` was the old Lambda's; nothing runs it.)

And in the repository's settings (Secrets and variables → Actions → Variables), delete `AWS_DEPLOY_ROLE_ARN`, `TF_STATE_BUCKET` and `HOSTING`, which nothing reads now.

What's still on AWS after that, all unused, for whenever the account's closed: the DynamoDB table `secret-santa`, the Lambda and its log group, the site's S3 bucket, Terraform's state bucket `secret-santa-tfstate-<account id>`, the ACM certificate for `santa.blakeslee.uk`, the IAM policy `secret-santa-boundary`, and in Route 53, the `santa.blakeslee.uk` CNAME and the certificate's validation record. Keep the CNAME until the zone moves.

## Running it

- **Logs**: `fly logs`. **Status**: `fly status`. **Releases**: `fly releases --image`. Roll back with `fly deploy --image <an earlier release's image>`. (A rollback to a version from before SQLite won't work: those used DynamoDB.)
- **Deploys**: every push to master, through CI. A deploy by hand is `npm run build && fly deploy --ha=false`. `--ha=false` keeps it to one machine, which it has to be: the volume, and so the database, is one machine's.
- **Draw day**: a stopped machine takes a second or so to start on the first request. If that matters (when everyone's opening their names at once, say), set `min_machines_running = 1` in `fly.toml` and push, and put it back to `0` afterwards.
- **Rotating the R2 key**: make a new token as in step 2, `fly secrets set LITESTREAM_ACCESS_KEY_ID=… LITESTREAM_SECRET_ACCESS_KEY=…` (which restarts the app with it), then delete the old token in Cloudflare.
- **Schema changes**: `sqlite.ts` keeps its tables' version in SQLite's `user_version`, and brings the database up to date when it opens it. Add a step to the end of `schema`; never change one that's been deployed.

### Getting a copy of the database

With [Litestream](https://litestream.io/install/) and `sqlite3` installed locally, and the same four settings as Fly's secrets in your shell:

```bash
export LITESTREAM_BUCKET=secret-santa-db LITESTREAM_ENDPOINT=<account id>.r2.cloudflarestorage.com \
  LITESTREAM_ACCESS_KEY_ID=<access key id> LITESTREAM_SECRET_ACCESS_KEY=<secret access key>
DB_PATH=/data/secret-santa.db litestream restore -config litestream.yml -o secret-santa.db /data/secret-santa.db
sqlite3 secret-santa.db 'SELECT name, created_at FROM groups'
```

`-timestamp 2026-12-20T09:00:00Z` gets it as it was then, instead.

### If the volume's lost

Delete the machine's volume if it's still there, make a new one as in step 3, and deploy: `start.sh` restores the database from R2 before the server starts.

### Moving it somewhere else

It's a container and a file. Anywhere that runs a container with a disk can run the same image, with `DB_PATH` set and the four `LITESTREAM_*` settings, and it'll restore itself from R2 on first start. Stop the old one first, so there's only ever one writing to the bucket.
