# Running on Fly.io (for now)

The AWS account is restricted until it's verified: it can't make CloudFront distributions ("Your account must be verified before you can add new CloudFront resources"), and it can't even read the Lambda that's already there (`GetFunction` is `AccessDeniedException: UnknownError`, for an administrator too). DynamoDB, IAM and Route 53 work. So until AWS lifts that, the site runs on [Fly.io](https://fly.io), on the same DynamoDB table, and nothing needs migrating when it moves back.

Nothing runs Terraform against AWS while the site's on Fly. The few AWS pieces it needs are made by hand with the AWS CLI, and they only touch IAM, Route 53 and DynamoDB, the services that still work. Terraform's state is left alone, as it was, until the way back.

```
            santa.blakeslee.uk (Route 53 CNAME → secret-santa-sorted.fly.dev, Let's Encrypt certificate from Fly)
                 │
                 ▼
   Fly.io, London (lhr): one shared-CPU machine, stopped when idle
   Node server (src/api/server.ts): dist/ and /api/*  ──▶  DynamoDB (eu-west-2, the same table)
                                                           as IAM user secret-santa-fly
```

- **The server** is `src/api/server.ts`: the API on the DynamoDB store, configured as the Lambda is, and the built site. Both are served by `src/api/local-server.ts`, the same server the end-to-end tests use, which adds the security headers and compression that CloudFront would. `npm run build` bundles it, AWS SDK and all, into `dist-server/server.mjs`. So the image (`Dockerfile`) is `node:22-alpine` plus `dist/` and that one file, run as `node`, not root.
- **`fly.toml`**: one `shared-cpu-1x` machine with 512 MB (each organiser sign-in's scrypt hash needs 128 MB of its own), in `lhr`. It's stopped when nobody's using it and started by Fly's proxy on the next request, which takes a second or so. HTTPS only, health checked at `/api/health`. The table's name and region are in its `[env]`, not secrets.
- **Client addresses**, for the rate limit on new Secret Santas, come from Fly's `Fly-Client-IP` header, which Fly's proxy sets and overwrites. The server trusts that header only because `fly.toml` sets `CLIENT_IP_HEADER=fly-client-ip`. Locally and in the tests it's the connection's own address, as before.
- **AWS access**: an IAM user, `secret-santa-fly`, with the policy in `infra/fly/table-policy.json`. It allows only what the Lambda's role can do, on the one table: `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` and `ConditionCheckItem`. Transactions need no permission of their own, because each item in one is checked as its own action ([AWS](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html)). The store doesn't batch or scan. Its access key goes straight into Fly's secrets, never into the repository.
- **DNS**: one CNAME, `santa.blakeslee.uk` → `secret-santa-sorted.fly.dev` (`infra/fly/dns.json`).
- **CI**: with the repository variable `HOSTING=fly`, a push to master runs the `deploy-fly` job, which deploys the tested build to Fly and smoke-tests it at `https://secret-santa-sorted.fly.dev`. The AWS `deploy` job runs only with `HOSTING=aws`, so CI doesn't touch AWS meanwhile.

The app's name, `secret-santa-sorted`, is in `fly.toml` (CI and Terraform read it from there), and in `infra/fly/dns.json` and the commands below.

Fly charges for a machine only while it's running, plus a little for its disk while it's stopped ([pricing](https://fly.io/docs/about/pricing/)), so with a family's traffic it's next to nothing.

## Setting it up

You need [flyctl](https://fly.io/docs/flyctl/install/), a Fly account with a card on it, the AWS CLI, and an AWS administrator's credentials in your shell. Run everything from the repository's root, in one shell (bash or zsh), since later steps use variables set in earlier ones. They're written `${account}`, with braces, because zsh reads `$account:user` as `$account` uppercased (`:u`) followed by `ser`.

### 1. Make the app

Skip this step if you've already made it.

```bash
fly auth login
```

```bash
fly apps create secret-santa-sorted
```

### 2. Check the table

These calls only read. The table should already be there, from Terraform's first apply:

```bash
export AWS_REGION=eu-west-2 AWS_PAGER=""
account=$(aws sts get-caller-identity --query Account --output text)
aws dynamodb describe-table --table-name secret-santa --query 'Table.[TableStatus,TableArn,KeySchema]'
```

It should be `ACTIVE`, keyed on `pk` (HASH) and `sk` (RANGE).

```bash
aws dynamodb describe-time-to-live --table-name secret-santa
```

It should show `ENABLED` on `ttl`, which is how sessions and rate-limit counters expire.

### 3. Give the app access to the table

Make the user. It has no password, so it can't sign in to the console:

```bash
aws iam create-user --user-name secret-santa-fly --tags Key=project,Value=secret-santa
```

Give it the table policy, with your account id filled in:

```bash
aws iam put-user-policy --user-name secret-santa-fly --policy-name table \
  --policy-document "$(sed "s/ACCOUNT_ID/${account}/" infra/fly/table-policy.json)"
```

Check that it can do what it should and nothing more. This only asks IAM and changes nothing:

```bash
aws iam simulate-principal-policy \
  --policy-source-arn "arn:aws:iam::${account}:user/secret-santa-fly" \
  --resource-arns "arn:aws:dynamodb:eu-west-2:${account}:table/secret-santa" \
  --action-names dynamodb:Query dynamodb:PutItem dynamodb:UpdateItem dynamodb:DeleteItem dynamodb:Scan dynamodb:DeleteTable \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output table
```

Expect `allowed` for the first four, and `implicitDeny` for `Scan` and `DeleteTable`.

Then make its access key and put it straight into Fly's secrets, without it ever being printed. `--stage` saves the secrets without trying to deploy, since there's nothing deployed yet:

```bash
aws iam create-access-key --user-name secret-santa-fly --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text | { read -r id secret; fly secrets set --stage AWS_ACCESS_KEY_ID="${id}" AWS_SECRET_ACCESS_KEY="${secret}"; }
```

```bash
fly secrets list    # AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, digests only
```

**In the console instead**: IAM → Users → Create user, `secret-santa-fly`, with no console access. On the user, go to Permissions → Add permissions → Create inline policy → JSON. Paste in `infra/fly/table-policy.json` with `ACCOUNT_ID` replaced by your account id, and name it `table`. For the key, go to Security credentials → Create access key → "Application running outside AWS". Paste both values into `fly secrets set --stage AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…` and close the page without downloading the .csv.

### 4. Deploy it once by hand

The Dockerfile copies in what the build made, so build first:

```bash
npm ci
npm run build
fly deploy --ha=false
```

`--ha=false` keeps it to one machine. Fly makes two by default, and one is plenty. If you already have two, run `fly scale count 1`.

This builds the image locally and pushes it to Fly's registry. If the push stalls on a layer, a VPN is the likely culprit: turn it off, or add `--remote-only` to build on Fly's side, which sends only the build context.

Check it's working and that it can reach the table:

```bash
curl https://secret-santa-sorted.fly.dev/api/health
```

```bash
fly logs
```

Then open `https://secret-santa-sorted.fly.dev`, start a test Secret Santa, sign in as its organiser and draw it. That exercises every kind of write the store makes.

- An `AccessDenied` in `fly logs` means the key or policy is wrong.
- "Region is missing" or `ResourceNotFoundException` means the `[env]` in `fly.toml` is.

Give people `santa.blakeslee.uk` links, not `fly.dev` ones. The site builds its share links from the address you're on, and the browser that opens a name remembers it per address.

### 5. The certificate

Fly gets a Let's Encrypt certificate for `santa.blakeslee.uk` once the name points at the app. If the zone has CAA records, they decide which authorities may issue for it, so check first:

```bash
dig +short CAA blakeslee.uk
```

```bash
dig +short CAA santa.blakeslee.uk
```

Nothing back means any authority may issue, and you're fine. If there are records, they must include `0 issue "letsencrypt.org"`. Add it in Route 53 to the existing CAA record, keeping the values already there (`amazon.com`, which ACM needs, among them): an edit replaces the whole record.

Then:

```bash
fly certs add santa.blakeslee.uk
```

It lists the DNS records it wants. The CNAME to `secret-santa-sorted.fly.dev` is the one the next step makes. It may also offer an `_acme-challenge` CNAME, which lets it issue the certificate before the name points at it. That's only needed to avoid downtime when moving a live site, and `santa.blakeslee.uk` isn't live yet, so skip it.

### 6. Point the name at it

Find the hosted zone, and check there's nothing at `santa.blakeslee.uk` yet. Its certificate validation record, `_<something>.santa.blakeslee.uk`, doesn't count: that's a different name.

```bash
zone=$(aws route53 list-hosted-zones-by-name --dns-name blakeslee.uk --query 'HostedZones[0].Id' --output text)
aws route53 list-resource-record-sets --hosted-zone-id "${zone}" --query "ResourceRecordSets[?Name=='santa.blakeslee.uk.']"
```

That should print `[]`. Then make the CNAME. `infra/fly/dns.json` uses `CREATE`, so it refuses rather than overwrites if something's already there:

```bash
aws route53 change-resource-record-sets --hosted-zone-id "${zone}" --change-batch file://infra/fly/dns.json
```

Wait until `get-change` says `INSYNC`, usually under a minute, using the `Id` that just printed:

```bash
aws route53 get-change --id <the change's Id>
```

**In the console instead**: Route 53 → Hosted zones → `blakeslee.uk` → Create record. Record name `santa`, type CNAME, value `secret-santa-sorted.fly.dev`, TTL 300.

### 7. Hand it to CI

In the repository's settings (Secrets and variables → Actions):

- **Secret** `FLY_API_TOKEN`: a deploy token, which can deploy this one app and nothing else in the account:

  ```bash
  fly tokens create deploy --expiry 8760h
  ```

- **Variable** `HOSTING`: `fly`

Leave `AWS_DEPLOY_ROLE_ARN` and `TF_STATE_BUCKET` as they are. Nothing uses them until `HOSTING` is `aws` again. Then push to master, or re-run the latest CI run on master: `deploy-fly` deploys and smoke-tests the app, and `deploy` is skipped.

### 8. Check

```bash
fly certs check santa.blakeslee.uk
```

Wait until it says the certificate's issued, usually a minute or two after the CNAME appears. If someone looked the name up before it existed, their resolver may remember that it didn't for up to 15 minutes.

```bash
curl -sI https://santa.blakeslee.uk/ | grep -i '^via'    # fly.io
```

```bash
curl https://santa.blakeslee.uk/api/health
```

## Running it

- **Logs**: `fly logs`. **Status**: `fly status`. **Releases**: `fly releases --image`. Roll back with `fly deploy --image <an earlier release's image>`.
- **Deploys**: every push to master, through CI. A deploy by hand is `npm run build && fly deploy --ha=false`.
- **Draw day**: a stopped machine takes a second or so to start on the first request. If that matters (when everyone's opening their names at once, say), set `min_machines_running = 1` in `fly.toml` and push, and put it back to `0` afterwards.
- **Rotating the AWS key**: make a new one as in step 3, but without `--stage`, so it redeploys with it. Then delete the old one with `aws iam delete-access-key --user-name secret-santa-fly --access-key-id <old id>`. A user can have two keys at once.

### If DynamoDB is blocked as well

The fallback is a SQLite `Store` on a [Fly volume](https://fly.io/docs/volumes/), held to the same tests as the other two (`src/api/store/store.test.ts`), with the server using it when there's no `TABLE_NAME`. It isn't built. It would also mean migrating the data back to DynamoDB later, a scan of one and a write into the other, which keeping the table avoids.

## Switching back to AWS

Once the account's verified, check that the two things that were refused now work:

```bash
aws lambda get-function --function-name secret-santa-api --region eu-west-2
```

```bash
aws cloudfront list-distributions    # and that the console no longer warns about verification
```

The data needs nothing done to it: it's the same table either way. Organiser sessions and the browsers that have opened names carry on, since the site keeps its address.

### 1. Plan it

Terraform's state is as the first apply left it, Lambda and all. Now that the Lambda can be read again, a plan works. It only reads:

```bash
cd infra
terraform init -backend-config="bucket=secret-santa-tfstate-<account id>"
terraform plan -var hosting=aws
cd ..
```

It should:

- move the Lambda to `aws_lambda_function.api[0]`, and update its code
- add the function URL and permissions, if the first apply didn't get that far
- add the CloudFront distribution and any of its pieces not already there
- add the bucket policy, and the A and AAAA alias records

It shouldn't touch the table. It doesn't know about the hand-made CNAME, IAM user or Fly at all.

### 2. Switch

Route 53 won't have a CNAME and A records under the same name, so the CNAME has to go before Terraform can make the alias records. Either way, the site is unreachable from the CNAME going until the alias records exist, so do it when nobody's about to open their name.

- **Simplest**: delete the CNAME, set the repository variable `HOSTING` to `aws`, and re-run the latest CI run on master (or push). `deploy` applies `infra/`, uploads the site to S3, invalidates CloudFront and smoke-tests it, and `deploy-fly` is skipped. Making a distribution takes several minutes, and that's how long the site is down.
- **Shorter downtime**: set `HOSTING` to `aws` and run CI first. The apply makes the distribution and everything else, then fails on the A and AAAA records because the CNAME is still there. Then delete the CNAME and re-run the failed job, which makes just the records and deploys the site.

To delete the CNAME (the change has to match the record exactly, which `dns.json` does):

```bash
zone=$(aws route53 list-hosted-zones-by-name --dns-name blakeslee.uk --query 'HostedZones[0].Id' --output text)
aws route53 change-resource-record-sets --hosted-zone-id "${zone}" --change-batch "$(sed 's/"CREATE"/"DELETE"/' infra/fly/dns.json)"
```

Then check:

```bash
curl -sI https://santa.blakeslee.uk/ | grep -i '^via'    # (CloudFront)
```

```bash
curl https://santa.blakeslee.uk/api/health
```

### 3. Turn Fly off

Once you're happy, and resolvers have had time to forget the CNAME (it had a five-minute TTL):

```bash
fly apps destroy secret-santa-sorted
```

Delete the `FLY_API_TOKEN` secret from the repository's settings. Then delete the IAM user: its keys and policy first, since IAM won't delete a user that still has them.

```bash
aws iam list-access-keys --user-name secret-santa-fly --query 'AccessKeyMetadata[].AccessKeyId' --output text | xargs -n1 aws iam delete-access-key --user-name secret-santa-fly --access-key-id
aws iam delete-user-policy --user-name secret-santa-fly --policy-name table
aws iam delete-user --user-name secret-santa-fly
```

The Fly pieces in the repository can stay for another time, or go:

- `fly.toml`, `Dockerfile`, `.dockerignore`, `infra/fly/`, `src/api/server.ts`
- the `deploy-fly` job in CI
- the `"fly"` branch in `infra/dns.tf`

`infra/dns.tf` reads `fly.toml`, so if `fly.toml` goes, take `aws_route53_record.fly` and `local.fly_app` out with it, and the `on_fly` test in `infra/tests/`.

## Letting Terraform do it instead

`infra/` can also run the site's AWS side on Fly: `terraform apply -var hosting=fly` makes none of CloudFront or the Lambda, keeps the table, bucket and certificate, and takes over the CNAME. `infra/tests/hosting.tftest.hcl` checks that against mocked providers. It isn't the way above because it runs Terraform against the restricted account:

- It would destroy any CloudFront pieces the first apply made before the distribution failed.
- It needs the Lambda taken out of the state first, since Terraform reads everything in its state before planning, and the Lambda can't be read. `terraform state list | grep '^aws_lambda_' | xargs -r -n1 terraform state rm` changes only the state file, not AWS.

The way back from there is the same, except that Terraform no longer knows about the old Lambda: delete it (`aws lambda delete-function --function-name secret-santa-api`) before applying with `hosting=aws`, or `terraform import` it. CI never applies `hosting=fly`; this would be by hand.
