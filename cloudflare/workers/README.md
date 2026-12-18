# Cloudflare Workers

Each folder here is one Worker, and [`workers.yml`](../../.github/workflows/workers.yml)
handles them all the same way. A folder is a Worker when it holds a `wrangler.jsonc`.

## What a worker folder holds

```
<name>/                 lowercase letters, digits and dashes
  wrangler.jsonc        name, entry point, compatibility date, routes, bindings
  package.json          the scripts below; wrangler pinned in devDependencies
  package-lock.json     committed: CI runs `npm ci`
  README.md             what it does, its secrets, anything set by hand in Cloudflare
  <code and tests>
```

`package.json` must have three scripts, which is all CI ever runs:

| Script | Runs | Usually |
|---|---|---|
| `test` | on every change | `node --test` |
| `build` | on every change, after `test` | `wrangler deploy --dry-run --outdir dist` |
| `deploy` | on `master`, after `build` | `wrangler deploy` |

CI uses Node 24 and installs with `npm ci --ignore-scripts`.

## Rules

- **No secrets in the folder.** `npx wrangler secret put NAME` once, from a machine logged in to
  the account; deploys keep it. List each secret's name in the worker's README.
- **Everything else in `wrangler.jsonc`.** Routes, custom domains and bindings are code, so a
  deploy can recreate the Worker. Turn off `workers_dev` and `preview_urls` unless the Worker
  needs them, so it has no second, unlisted address.
- **Write down what is not code.** A zone setting the Worker depends on (a WAF rule, Bot
  Fight Mode) goes in its README, with why.
- **Pin wrangler.** Dependabot bumps it; a bump is tested and built like any change.

## Adding one

1. Copy an existing folder, change `name` and the routes in `wrangler.jsonc`.
2. `npm install`, then `npm test` and `npm run build` locally (`npx wrangler dev` to try it).
3. Set its secrets with `npx wrangler secret put`.
4. Open a pull request. The merge deploys it.

## Removing one

Delete the folder in a pull request, then by hand: `npx wrangler delete <name>`, and the
custom domain's leftover certificate under SSL/TLS → Edge Certificates.
