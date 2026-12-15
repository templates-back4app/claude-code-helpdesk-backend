# AGENTS.md

For an AI agent (or a developer in a hurry) working in this repository. Everything here was run on
14 and 15 December 2026 against a Back4app Free-plan app with MCP server `@back4app/mcp-server-back4app` 0.1.9.
It is one run; treat the numbers as what happened once.

## What this repository is

A help desk backend on Back4app (Parse Server): two closed tables (`Ticket`, `Reply`), sign-up and login,
a `staff` role and eight Cloud Code functions. `cloud/` is what is deployed, `setup/schema.json` is the
tables and permissions, `probe/` checks the result from outside. `README.md` has the file-by-file list.

## Steps that need a person

Ask for these; do not try to work around them.

- **Creating the app.** `create_parse_app` answered `Bad Gateway` on 122 of 122 calls in our runs, and the
  dashboard form has a human check. Try it once; if it fails, ask the person to create the app
  (Dashboard → New App → Build your Backend) and tell you its name.
- **Keys.** The person copies `.env.example` to `.env` and fills it in from App Settings → Security & Keys.
  Never print `MASTER_KEY`, never commit `.env` or `.credentials.local.json`.
- **An account key for the MCP server.** It reaches every app on the account: one `get_parse_apps` answer
  carries the master key of each app. Ask before using one, and only on an account with no production apps.
- **Client Class Creation.** App Settings → Advanced Options. On the Free plan the page asked for an upgrade
  before it could be switched off. Changing plan costs money: the person decides.

## Set up on an app that already exists

1. Send the five requests in `setup/schema.json`, in order, to `$SERVER_URL` with the master key. Each entry
   has `method`, `url`, `intent` and `body`.
2. Create the `staff` role, sign up one staff account and call `setStaff` for it with the master key.
   `RUN-LOG.md` has each request.
3. Deploy `cloud/main.js` and `cloud/helpdesk.js` as Cloud Code: the MCP tool `deploy_cloud_code_files`, or
   Dashboard → Cloud Code → Upload → Deploy. A deploy does not remove files you leave out.
4. Prove the code is live with a request, not with the deploy message:

```bash
curl -s -X POST https://parseapi.back4app.com/functions/me -H "X-Parse-Application-Id: $APP_ID" -H "X-Parse-REST-API-Key: $REST_KEY" -H "Content-Type: application/json" -d '{}'
```

`{"code":209,"error":"Sign in first."}` means live. `{"code":141,"error":"Invalid function: \"me\""}` means not deployed.

## Verify with ordinary sessions, never the master key

The MCP REST tool always sends the master key, which skips every permission, so it cannot show that anyone
is kept out. Use the probe: plain HTTPS, the REST key and user sessions it creates itself. Needs Node.js 22+.

```bash
node probe/probe.mjs --env .env --credentials .credentials.local.json
```

```bash
node probe/cleanup.mjs --env .env
```

`cleanup.mjs` deletes only what the probe created and is the one probe file that reads the master key.

## Success criteria

- `me` without a session answers code 209.
- The probe prints `45 passed, 1 failed` on a Free-plan app, the failure being
  `[anonymous] create a brand-new table by writing to it`. Any other FAIL line is a real problem.
- A customer's session cannot read, list or reply to another customer's ticket (the 13 "customer vs customer" checks).
- No file a front end loads contains the master key or the account key.

## The eight functions

| Function | Parameters | Who may call it |
|---|---|---|
| `me` | none | any signed-in user |
| `createTicket` | `subject`, `description`, optional `priority` (`low`, `normal`, `high`, `urgent`) | any signed-in user |
| `listTickets` | optional `status`, `priority`, `limit` (1 to 100), `skip`; staff may add `customerId` | any signed-in user; a customer gets only their own |
| `getTicket` | `ticketId`, optional `replyLimit`, `replySkip` | the ticket's customer, or staff |
| `addReply` | `ticketId`, `body` | the ticket's customer, or staff; refused on a closed ticket |
| `closeTicket`, `reopenTicket` | `ticketId` | staff only |
| `setStaff` | `username`, `staff` (true or false) | the master key only |

All are `POST $SERVER_URL/functions/<name>` with the application id, the REST key and, for a
user, `X-Parse-Session-Token`.

## When something fails

| Answer | Meaning | What to do |
|---|---|---|
| `MCP error -32603: Back4App API error: Bad Gateway` on `create_parse_app` | app creation is failing | ask the person to create the app |
| `{"code":102,"error":"Field _updated_at does not exist, cannot add index."}` | an index names a system column | index a field you declared |
| `{"code":209,"error":"Sign in first."}` for a signed-in user, through the MCP REST tool | the tool sent the master key and ignored the session | test user rules over plain HTTPS |
| `403 {"error":"unauthorized"}` | no valid key for the app | check the application id and key |
| `{"code":141,"error":"Invalid function: ..."}` | Cloud Code is not deployed | deploy, then ask again |

## Ask first

Before using an account key, before anything on an account that holds production apps, before deleting
data other than the probe's own leftovers, and before any change that costs money.

## Clean up

Run `probe/cleanup.mjs`, ask the person to delete the account key (Account Settings → Account Keys), and
remove the server from Claude Code with `claude mcp remove back4app-backend`. The backend keeps working:
a front end never uses the account key.

## Limits

No email verification, password reset or rate limiting is set up. Rules that span several rows are checked
in functions, not enforced by the database.
