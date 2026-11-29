# Running on Fly.io (for now)

The AWS account is restricted until it's verified: it can't make CloudFront distributions ("Your account must be verified before you can add new CloudFront resources"), and it can't even read the Lambda that's already there (`GetFunction` is `AccessDeniedException: UnknownError`, for an administrator too). DynamoDB, IAM and Route 53 work. So until AWS lifts that, the site runs on [Fly.io](https://fly.io), on the same DynamoDB table, and nothing needs migrating when it moves back.

```
            santa.blakeslee.uk (Route 53 CNAME → <app>.fly.dev, Let's Encrypt certificate from Fly)
                 │
                 ▼
   Fly.io, London (lhr): one shared-CPU machine, stopped when idle
   Node server (src/api/server.ts): dist/ and /api/*  ──▶  DynamoDB (eu-west-2, the same table)
                                                           as IAM user secret-santa-fly
```

- **The server** is `src/api/server.ts`: the API on the DynamoDB store, configured as the Lambda is, and the built site, both served by `src/api/local-server.ts` (the same server the end-to-end tests use), which adds the security headers and compression that CloudFront would. `npm run build` bundles it, AWS SDK and all, into `dist-server/server.mjs`, so the image (`Dockerfile`) is `node:22-alpine` plus `dist/` and that one file, run as `node`, not root.
- **`fly.toml`**: one `shared-cpu-1x` machine with 512 MB (each organiser sign-in's scrypt hash needs 128 MB of its own), in `lhr`. It's stopped when nobody's using it and started by Fly's proxy on the next request, which takes a second or so. HTTPS only, health checked at `/api/health`. The table's name and region are in its `[env]`, not secrets.
- **Client addresses**, for the rate limit on new Secret Santas, come from Fly's `Fly-Client-IP` header, which Fly's proxy sets and overwrites. The server trusts that header only because `fly.toml` sets `CLIENT_IP_HEADER=fly-client-ip`. Locally and in the tests it's the connection's own address, as before.
- **AWS access**: an IAM user, `secret-santa-fly` (`infra/bootstrap/fly.tf`), that can do only what the Lambda's role can on the one table: `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` and `ConditionCheckItem`. Transactions need no permission of their own, because each item in one is checked as its own action ([AWS](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html)). The store doesn't batch or scan. You make its access key by hand, straight into Fly's secrets, so it's never in Terraform's state or the repository.
- **Terraform** (`infra/`) has a `hosting` variable, `"aws"` or `"fly"`, which CI takes from the repository variable `HOSTING`. On `"fly"` it makes none of CloudFront or the Lambda, keeps the table, bucket and certificate, and points `santa.blakeslee.uk` at the Fly app with a CNAME. It reads the app's name from `fly.toml`. `infra/tests/hosting.tftest.hcl` checks both settings against mocked providers.
- **CI**: with `HOSTING=fly`, a push to master applies `infra/` (the table and DNS) as before but uploads nothing to S3, and the `deploy-fly` job deploys the tested build to Fly and smoke-tests it at `https://<app>.fly.dev`.

Fly charges for a machine only while it's running, plus a little for its disk while it's stopped ([pricing](https://fly.io/docs/about/pricing/)), so with a family's traffic it's next to nothing.

## Setting it up

You need [flyctl](https://fly.io/docs/flyctl/install/), a Fly account with a card on it, Terraform, and an AWS administrator's credentials in your shell. Run everything from the repository's root unless it says otherwise.

### 1. Make the app

```bash
fly auth login
```

```bash
fly apps create secret-santa-sorted
```

App names are global on Fly. To use another name, change `app` in `fly.toml`. That's the only place the code reads it from: Terraform and CI both take it from there. The commands in this guide use `secret-santa-sorted`.

### 2. Give it access to the table

Apply the bootstrap config again. It adds the `secret-santa-fly` user and leaves the deploy role as it was:

```bash
cd infra/bootstrap
terraform init -backend-config="bucket=secret-santa-tfstate-<account id>"
terraform plan    # should add aws_iam_user.fly and aws_iam_user_policy.fly, and change nothing else
terraform apply
cd ../..
```

Then make its access key and put it straight into Fly's secrets, without it ever being printed. `--stage` saves the secrets without trying to deploy, since there's nothing deployed yet:

```bash
aws iam create-access-key --user-name secret-santa-fly --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text | { read -r id secret; fly secrets set --stage AWS_ACCESS_KEY_ID="$id" AWS_SECRET_ACCESS_KEY="$secret"; }
```

```bash
fly secrets list    # AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, digests only
```

`AWS_REGION` and `TABLE_NAME` are in `fly.toml`.

### 3. Deploy it once by hand

The Dockerfile copies in what the build made, so build first:

```bash
npm ci
npm run build
fly deploy --ha=false
```

`--ha=false` keeps it to one machine. Fly makes two by default, and one is plenty. If you already have two, run `fly scale count 1`.

Check it's working and that it can reach the table:

```bash
curl https://secret-santa-sorted.fly.dev/api/health
```

```bash
fly logs
```

Then open `https://secret-santa-sorted.fly.dev`, start a test Secret Santa, sign in as its organiser and draw it. That exercises every kind of write the store makes. An `AccessDenied` in `fly logs` means the key or policy is wrong. "Region is missing" or `ResourceNotFoundException` means the `[env]` in `fly.toml` is. Give people `santa.blakeslee.uk` links, not `fly.dev` ones. The site builds its share links from the address you're on, and the browser that opens a name remembers it per address.

### 4. Make Terraform forget the Lambda

`terraform plan` fails while the Lambda can't be read, because Terraform reads everything in its state first. So take the Lambda out of the state without touching it: `state rm` changes only the state file, not AWS. With your administrator credentials:

```bash
cd infra
terraform init -backend-config="bucket=secret-santa-tfstate-<account id>"
terraform state list
```

```bash
terraform state list | grep '^aws_lambda_' | xargs -r -n1 terraform state rm
```

That's `aws_lambda_function.api`, and `aws_lambda_function_url.api` and the `aws_lambda_permission`s if they got that far. The function stays in AWS, unused; the switch back deals with it. Then:

```bash
terraform plan -var hosting=fly
```

It should:

- add `aws_route53_record.fly`, the CNAME
- destroy any CloudFront pieces the first apply made before the distribution failed: origin access controls, the SPA function, the response headers and origin request policies
- not touch the table, the bucket, the certificate or the API's role

If it plans to destroy the table, stop: something's wrong (and its deletion protection would refuse anyway). Don't apply here. CI will, in step 6.

If CI's apply later fails to delete one of those CloudFront pieces because the account is restricted, `terraform state rm` it too and delete it by hand once AWS allows it. Then add it to the list in [Switching back to AWS](#switching-back-to-aws).

```bash
cd ..
```

### 5. The certificate

Fly gets a Let's Encrypt certificate for `santa.blakeslee.uk` once the name points at the app. If the zone has CAA records, they decide which authorities may issue for it, so check first:

```bash
dig +short CAA blakeslee.uk
```

```bash
dig +short CAA santa.blakeslee.uk
```

Nothing back means any authority may issue, and you're fine. If there are records, they must include `0 issue "letsencrypt.org"` (keep `amazon.com` as well, for ACM's certificate on the way back). Add it in Route 53 by hand, since the deploy role can only change `santa.blakeslee.uk`'s own records.

Then:

```bash
fly certs add santa.blakeslee.uk
```

It lists the DNS records it wants. The CNAME to `secret-santa-sorted.fly.dev` is the one Terraform makes in the next step. It may also offer an `_acme-challenge` CNAME, which lets it issue the certificate before the name points at it. That's only needed to avoid downtime when moving a live site, and `santa.blakeslee.uk` isn't live yet, so skip it.

### 6. Hand it to CI

In the repository's settings (Secrets and variables → Actions):

- **Secret** `FLY_API_TOKEN`: a deploy token, which can deploy this one app and nothing else in the account:

  ```bash
  fly tokens create deploy --expiry 8760h
  ```

- **Variable** `HOSTING`: `fly`

`AWS_DEPLOY_ROLE_ARN` and `TF_STATE_BUCKET` stay as they are, because the deploy job still applies `infra/`. Then push to master, or re-run the latest CI run on master. `deploy` applies `infra/` with `hosting=fly`, which makes the CNAME and removes the CloudFront pieces. `deploy-fly` deploys and smoke-tests the app.

### 7. Check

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
- **Rotating the AWS key**: make a new one as in step 2, but without `--stage`, so it redeploys with it. Then delete the old one with `aws iam delete-access-key --user-name secret-santa-fly --access-key-id <old id>`. A user can have two keys at once.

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

### 1. Clear away what Terraform forgot

Terraform no longer knows about the old Lambda, so it would fail making a new one of the same name. Delete it, which deletes its function URL and permissions with it:

```bash
aws lambda delete-function --function-name secret-santa-api --region eu-west-2
```

To keep it instead, import it into the state: `terraform -chdir=infra import -var hosting=aws 'aws_lambda_function.api[0]' secret-santa-api`, and the same for `aws_lambda_function_url.api[0]`. Deleting it is simpler, though, since the next apply replaces its code anyway.

Delete anything else you took out of the state by hand in step 4, too.

### 2. Plan it

```bash
cd infra
terraform plan -var hosting=aws
cd ..
```

It should add the Lambda, its function URL and permissions, the CloudFront distribution and its pieces, the bucket policy and the A and AAAA alias records, and destroy `aws_route53_record.fly`. The table's untouched.

### 3. Switch

Set the repository variable `HOSTING` to `aws` and re-run the latest CI run on master, or push. `deploy` applies `infra/`, uploads the site to S3, invalidates CloudFront and smoke-tests it, and `deploy-fly` is skipped. Making a distribution takes several minutes.

Route 53 won't have a CNAME and A records under the same name, and Terraform deletes one and makes the other at the same time. So the first apply may fail making the A and AAAA records after it has deleted the CNAME. If it does, re-run the job: the second apply makes them. The site is unreachable in between, from the CNAME going until the alias records exist, so do it when nobody's about to open their name.

Then check:

```bash
curl -sI https://santa.blakeslee.uk/ | grep -i '^via'    # (CloudFront)
```

```bash
curl https://santa.blakeslee.uk/api/health
```

### 4. Turn Fly off

Once you're happy, and resolvers have had time to forget the CNAME (it had a five-minute TTL):

```bash
fly apps destroy secret-santa-sorted
```

- Delete the `FLY_API_TOKEN` secret from the repository's settings.
- Remove the IAM user and its key: set `fly_user = false` in `infra/bootstrap/terraform.tfvars`, then `terraform apply` in `infra/bootstrap/`.
- The Fly pieces in the repository (`fly.toml`, `Dockerfile`, `.dockerignore`, `src/api/server.ts`, the `deploy-fly` job, the `"fly"` branch in `infra/dns.tf`) can stay for another time, or go. `infra/dns.tf` reads `fly.toml`, so if `fly.toml` goes, take `aws_route53_record.fly` and `local.fly_app` out with it, and the `on_fly` test in `infra/tests/`.
