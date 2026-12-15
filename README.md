# claude-code-helpdesk-backend

[![Deploy on Back4app](https://img.shields.io/badge/Deploy%20on-Back4app-1568B8?style=for-the-badge&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTEyIDJMMiA3djEwbDEwIDUgMTAtNVY3eiIvPjwvc3ZnPg==)](https://www.back4app.com/signup?utm_source=github&utm_medium=repo&utm_campaign=claude-code-helpdesk-backend)

**What do you get when you ask Claude Code for a backend in one prompt, and how do you check it?** A help desk backend (customers open and answer their own tickets, staff see and close all of them) built on a [Back4app](https://www.back4app.com/) app through the Back4app backend MCP server, plus the independent probe we ran against it from the outside. The backend code in `cloud/`, `setup/` and `scripts/` is what the session wrote; `probe/` is ours.

Measured on December 15, 2026: the live backend passed **45 of 46** outside checks made with the public key and ordinary user sessions. The one failure is an app setting, not the generated code: any client can still create a new table, and the Free plan does not let you switch that off. Along the way the session could not create the app (**122 of 122** `create_parse_app` calls failed over 21 hours), and one `get_parse_apps` answer carried the master key of all **17** apps on the account.

> **Read the article:** [How to Build a Backend With Claude Code: Database, Login, API](https://www.back4app.com/blog/build-a-backend-with-claude-code-database-login-api?utm_source=github&utm_medium=repo&utm_campaign=claude-code-helpdesk-backend)

## What the session built

| Piece | What it is |
|---|---|
| `Ticket`, `Reply` | Two tables closed to every client. Rows also carry an ACL: owner read, `staff` role read, no write. |
| `_User`, `_Role`, `_Session` | Sign-up is public; a user reads only their own row; roles are closed; a user sees only their own sessions. |
| Login | Parse's own sign-up and login, with a `staff` role decided on the server. |
| API | Eight Cloud Code functions: `me`, `createTicket`, `listTickets`, `getTicket`, `addReply`, `closeTicket`, `reopenTicket`, `setStaff`. |

## What the outside probe found

| Who asks | Checks | Passed |
|---|---|---|
| Nobody signed in | 10 | 9 |
| Sign-up | 4 | 4 |
| A customer on their own tickets | 5 | 5 |
| One customer against another | 13 | 13 |
| A customer reaching for staff powers | 6 | 6 |
| Staff | 8 | 8 |

The failing check: `POST /classes/<a name that does not exist>` with no session answered `201`. Client class creation is on by default and locked on the Free plan (App Settings → Advanced Options). The full output is in `probe/output-2026-12-15.txt`.

## What is in here

- `AGENTS.md` — the short version for an AI agent: what needs a person, the commands, the success criteria, what to do when a step fails, how to clean up.
- `PROMPT.md` — the one prompt the session received and how the session was run.
- `RUN-LOG.md` — the session's own log: every MCP tool call in order, every error with its exact text, and what it changed to get past each one.
- `cloud/main.js`, `cloud/helpdesk.js` — the Cloud Code that is live: the eight functions and the hooks.
- `setup/schema.json` — the tables, permissions and indexes, as the requests the session sent through `call_parse_server_rest_api`.
- `scripts/check.mjs`, `cloud-test/` — the session's own end-to-end check. The MCP REST tool always sends the master key, so the session wrote a test-only function that calls the public API from the server. `check-output.txt` is its last run: 94 passed, 2 failed (both are client class creation).
- `scripts/rest.mjs` — sends requests through the MCP server's REST tool. One line differs from the session's file: the path to the bridge.
- `probe/probe.mjs` — the independent probe: 46 checks over plain HTTPS with the REST key and user sessions. It never reads the master key.
- `probe/cleanup.mjs` — deletes what the probe created. The only probe file that reads the master key.
- `lab/bridge.mjs` — the small command-line bridge the session used to reach the MCP server, with the per-call log.

## Deploy your own

1. [Create a Back4app account](https://www.back4app.com/signup?utm_source=github&utm_medium=repo&utm_campaign=claude-code-helpdesk-backend) and a backend app (Dashboard → New App → Build your Backend).
2. Copy `.env.example` to `.env` and fill in the keys from App Settings → Security & Keys. `.env` is git-ignored.
3. Send `setup/schema.json` with the master key, create the `staff` role, sign up a staff account and call `setStaff` for it with the master key. `RUN-LOG.md` has each request.
4. Deploy `cloud/main.js` and `cloud/helpdesk.js` as Cloud Code: through the MCP server's `deploy_cloud_code_files`, or Dashboard → Cloud Code → Upload → Deploy.
5. Prove it is live with a request, not with the deploy message:

```bash
curl -s -X POST https://parseapi.back4app.com/functions/me -H "X-Parse-Application-Id: $APP_ID" -H "X-Parse-REST-API-Key: $REST_KEY" -H "Content-Type: application/json" -d '{}'
```

`{"code":209,"error":"Sign in first."}` means the code is live. `{"code":141,"error":"Invalid function: \"me\""}` means it is not.

6. Copy `.credentials.example.json` to `.credentials.local.json` with the staff login, then run the probe and clean up after it:

```bash
node probe/probe.mjs --env .env --credentials .credentials.local.json
```

```bash
node probe/cleanup.mjs --env .env
```

## Limits

- Every rule is enforced by class permissions, row ACLs and Cloud Code. Client class creation stays on unless your plan lets you switch it off.
- No email verification, password reset or rate limiting is set up.
- The probe was run from one machine in Europe against an app hosted in USA East; `listTickets` took a median of 437 ms over 20 calls.

MIT licensed.
