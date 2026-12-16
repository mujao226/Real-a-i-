# ForgeAI Platform v0.2

Backend foundation for a hybrid AI App Builder SaaS:
- Auth.js GitHub OAuth + Prisma database adapter
- PostgreSQL data model
- OpenAI Responses API and Anthropic Messages API provider adapters
- Agent tool loop: read/write/list files, run commands, start preview
- E2B sandbox adapter and provider seam for a hardened Docker adapter
- Authenticated preview HTTP proxy
- GitHub repository listing, import, branch push, pull request creation
- Deployment adapter seam for self-hosted and external providers

## Important implementation status

This is a development scaffold, not a production Railway clone.
Implemented: auth, project CRUD, E2B lifecycle adapter, basic multi-provider tool loop,
GitHub API operations, preview HTTP proxy.
Extension points only: local Docker sandbox, WebSocket preview proxy, real deployment
providers, billing, rate limiting, queue workers, organization/team RBAC, audit log,
webhook-driven GitHub sync and robust diff review UI.

## Requirements

- Node.js 20.19+ recommended
- PostgreSQL 15+
- GitHub OAuth App
- E2B API key for cloud sandbox
- At least one AI provider API key

## Setup

1. Copy `.env.example` to `.env`.
2. Generate secrets:

```bash
openssl rand -base64 32
openssl rand -hex 32
```

Set the first as `AUTH_SECRET` and the second as `ENCRYPTION_KEY`.
3. Configure GitHub OAuth App callback URL:
   `http://localhost:3000/api/auth/callback/github`
4. Start PostgreSQL:

```bash
docker compose up -d postgres
```

5. Install and migrate:

```bash
npm install
npx prisma generate
npx prisma migrate dev --name init
npm run dev
```

6. Open http://localhost:3000 and sign in with GitHub.
7. Create a project:

```bash
curl -X POST http://localhost:3000/api/projects \
  -H 'Content-Type: application/json' \
  -d '{"name":"My first app"}'
```

Use an authenticated browser session for API requests. The curl example is illustrative;
unauthenticated calls correctly return 401.

## API routes

- `GET /api/projects` — list own projects
- `POST /api/projects` — create project
- `POST /api/projects/:id/sandbox` — create E2B sandbox
- `POST /api/projects/:id/agent` — run agent (`prompt`, optional `provider`)
- `GET /api/projects/:id/messages` — message history
- `GET /api/github/repos` — list connected GitHub repositories
- `POST /api/projects/:id/github/import` — import repository files (`repositoryUrl`, optional `branch`)
- `POST /api/projects/:id/github/push` — create/update branch commit (`commitMessage`, optional `branch`)
- `POST /api/projects/:id/github/pr` — open pull request (`head`, `title`, optional `body`)
- `GET /api/projects/:id/github/status` — linked repository status
- `GET /api/preview/:id/*` — authenticated HTTP preview proxy
- `POST /api/deploy` — records deployment request; provider adapter still needs implementation

## GitHub permissions

The starter uses GitHub OAuth App scope `repo` because it supports private repository read/write.
This is broad access. For production, prefer a GitHub App installed by the user with the
minimum repository permissions required (Contents read/write, Pull requests read/write,
Metadata read-only). Store installation/user tokens encrypted and handle revocation.

## Hybrid sandbox model

The `SandboxAdapter` is the provider boundary. E2B is implemented. Docker is deliberately
not wired to the web process: a production Docker provider should be a separate worker/control
plane on dedicated hosts, with rootless containers or microVMs, seccomp/AppArmor, no privileged
mode, no host Docker socket exposed to tenant code, CPU/memory/PID/disk quotas, network egress
policy, short-lived credentials and per-tenant isolation.

Do not run untrusted generated code on the Next.js server.

## Preview limitations

E2B's port access can require a traffic access token. The API stores it encrypted using
AES-256-GCM. The included proxy handles ordinary HTTP and rewrites basic absolute asset
paths, but it is not a production reverse proxy: WebSockets, complex base paths, CSP,
streaming edge cases, cookie isolation and iframe sandbox policy need dedicated work.
For production, issue short-lived signed preview URLs and proxy through a separate preview
gateway with per-project hostnames.

## GitHub import/push limitations

Import currently reads up to 500 text files and skips large/binary content.
Push creates a Git tree/commit on a ForgeAI branch; it is not a complete working-tree diff
engine and currently needs a review/diff UI before public use. It does not force-push.
Protect default branches in GitHub and require explicit user confirmation before push/PR.

## Multi-model support

Provider selection:
- `provider: "openai"` uses OpenAI Responses API
- `provider: "anthropic"` uses Anthropic Messages API

Configure model IDs and keys in environment variables. Verify that chosen model names are
enabled for your provider account.

## Before production

- Add CSRF/origin checks to state-changing endpoints.
- Add per-user/project rate limits and usage metering.
- Add durable queue (Redis + BullMQ or managed queue) for long agent runs.
- Add idempotency keys, cancellation, event streaming and audit logs.
- Encrypt OAuth tokens at rest with a managed KMS, rotate encryption keys.
- Add GitHub App auth with least privilege.
- Add repository diff viewer and approval workflow.
- Add Docker adapter as an isolated worker service, not as a privileged route.
- Add WebSocket-aware preview gateway and custom project subdomains.
- Add tests, observability, backups, retention and incident response.
