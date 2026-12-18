# ci-doctor infra

The infrastructure behind ci-doctor that is not the tool itself. Public on purpose:
telemetry is a promise, and anyone can read what the endpoint accepts.

```
.github/
  workflows/workers.yml   tests, builds and deploys every Cloudflare Worker (below)
  dependabot.yml          npm per worker folder, and the workflow's actions
cloudflare/
  workers/                one folder per Worker; the rules are in its README
    telemetry/            telemetry.cidoc.dev: ci-doctor's consented usage events → PostHog
```

## How a change ships

| Event | What runs |
|---|---|
| Pull request touching `cloudflare/workers/<name>/` | `npm test` and `npm run build` for that worker |
| Merge to `master` | the same, then `npm run deploy` for that worker |
| Change to `workers.yml` | every worker, as above |
| Manual run (Actions → workers → Run workflow) | deploy one worker by folder name, or all; `master` only |

Only changed workers are built and deployed. A deleted folder is skipped: removing a
Worker from Cloudflare is done by hand (see [`cloudflare/workers/`](cloudflare/workers/README.md)).

## One-time setup

1. **Environment** `cloudflare` (Settings → Environments), deployment branches: `master` only.
2. Its secrets:
   - `CLOUDFLARE_API_TOKEN`: from the "Edit Cloudflare Workers" template, limited to the
     ci-doctor account and the `cidoc.dev` zone.
   - `CLOUDFLARE_ACCOUNT_ID`: the account the Workers live in.

A Worker's own secrets (such as a project token) never live here or in GitHub: set them
once with `npx wrangler secret put`, and every deploy keeps them.

## Conventions

As in [ci-doctor](https://github.com/ci-doctor/ci-doctor/blob/master/CONTRIBUTING.md):
branches `<type>/<slug>`, Conventional Commits, every change through a pull request.
