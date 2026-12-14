# ForgeAI architecture notes

## Trust boundaries

1. Browser -> Next.js API: authenticated session, Zod validation, ownership check.
2. API -> PostgreSQL: application metadata only; sandbox filesystem is not a database.
3. Agent -> tool dispatcher: JSON schema + bounded loop; tool execution occurs server-side.
4. Tool dispatcher -> sandbox: untrusted code executes outside the control plane.
5. GitHub -> Octokit: OAuth access token never sent to browser or sandbox.
6. Preview -> gateway: authenticated owner check; E2B traffic token stays server-side.

## Hybrid deployment target

- Control plane: Next.js API + worker queue.
- Cloud execution: E2B or another hosted sandbox provider.
- Self-hosted execution: isolated worker pool on dedicated nodes; no Docker socket in API.
- Preview gateway: separate service, TLS, per-project hostname, short-lived access grants.
- Deployment control plane: provider adapters (Vercel/Netlify/Cloudflare and Kubernetes).

## Agent lifecycle

1. Validate user/project ownership and usage budget.
2. Load last N messages and project metadata.
3. Connect to the project's sandbox.
4. Call selected model with tool definitions.
5. Execute tool calls sequentially with per-tool timeout and output cap.
6. Return tool results to the model; max 8 tool rounds per request.
7. Persist user/assistant messages and emit audit events.
8. On completion, persist usage and updated project state.

## GitHub lifecycle

1. User authenticates with GitHub OAuth.
2. Backend retrieves token from Auth.js Account table.
3. Import reads tree and text blobs through GitHub API.
4. Push creates blobs/tree/commit and updates a non-default feature branch.
5. PR endpoint opens a pull request.
6. Future work: GitHub App, webhook sync, branch protection checks, compare/diff UI.
