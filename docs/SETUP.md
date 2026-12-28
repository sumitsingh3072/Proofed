# Setup: putting Proofed online

Everything here works from a browser or phone. Nothing needs to be installed, and no AWS keys are created. Pushing to `main` deploys the backend through GitHub Actions and the site through Vercel.

Type secrets only into the dashboards named below, never into a file in this repository.

## 1. Neon (database and sign-in)
1. console.neon.tech: create a project named `proofed` in **AWS Asia Pacific (Singapore)**.
2. **Connect**: turn on "Pooled connection", role `neondb_owner`, and copy the connection string. This is `DATABASE_URL`.
3. **Auth**: enable it and copy the Auth URL (it ends in `/auth`). This is `NEON_AUTH_BASE_URL`.
4. In the Auth settings, turn on email sign-up with **Verify at sign-up**, using a **verification code**, not a link.
5. Under trusted domains, add the site's address, for example `https://proofed-docs.vercel.app`.
6. Google sign-in is optional. Neon's shared Google keys are meant for development; for real use add your own Google OAuth client, with `<NEON_AUTH_BASE_URL>/callback/google` as its redirect address.

## 2. AWS (once per account)
Sign in to the AWS console, pick the region **Singapore (ap-southeast-1)**, open **CloudShell**, and paste:

```bash
curl -fsSL https://raw.githubusercontent.com/sumitsingh3072/Proofed/main/infra/bootstrap.yaml -o bootstrap.yaml && aws cloudformation deploy --stack-name proofed-bootstrap --template-file bootstrap.yaml --capabilities CAPABILITY_NAMED_IAM --parameter-overrides GitHubOwner=sumitsingh3072 GitHubRepo=Proofed && aws cloudformation describe-stacks --stack-name proofed-bootstrap --query "Stacks[0].Outputs[0].OutputValue" --output text
```

The last line printed is `AWS_ROLE_ARN`. Only this repository's `main` branch can use that role.

If it says the GitHub provider already exists (another project made it), run `aws cloudformation delete-stack --stack-name proofed-bootstrap`, wait a minute, and paste the command again with `CreateGitHubProvider=false` added after `GitHubRepo=Proofed`.

## 3. GitHub (Settings > Secrets and variables > Actions)

| Secrets tab | Value |
|---|---|
| `DATABASE_URL` | from step 1 |
| `NEON_AUTH_BASE_URL` | from step 1 |
| `ADMIN_EMAILS` | your own sign-in email; it can open `/admin` |
| `SECRETS_ENCRYPTION_KEY` | any long random string. Keep it the same forever: it unlocks users' saved Gemini keys |
| `GEMINI_API_KEY` | from aistudio.google.com. Without it, answers are quoted from the documents instead of written |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | optional |

| Variables tab | Value |
|---|---|
| `AWS_ROLE_ARN` | from step 2 |
| `FRONTEND_URL` | `https://proofed-docs.vercel.app` (no slash at the end; separate several with commas) |
| `AWS_REGION`, `PROJECT_NAME` | optional; default `ap-southeast-1` and `proofed` |

Then **Actions > Backend > Run workflow**. The finished run's summary shows the API address.

## 4. Vercel (Settings > Environment Variables)

| Name | Value |
|---|---|
| `NEON_AUTH_BASE_URL` | from step 1 |
| `NEON_AUTH_COOKIE_SECRET` | any random string of 32 or more characters |
| `NEXT_PUBLIC_API_URL` | the API address from step 3 |

Remove the old `NEXT_PUBLIC_SUPABASE_*` variables, then redeploy: `NEXT_PUBLIC_API_URL` is built into the site.

## Moving to another AWS account
Repeat step 2 there, change `AWS_ROLE_ARN` in GitHub, run the workflow, copy the files across with `aws s3 sync`, and set the new API address in Vercel. The database holds only file paths, so nothing in it changes.
