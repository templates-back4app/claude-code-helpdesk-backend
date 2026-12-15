start: 2026-12-14T15:02:43Z
blocked: create_parse_app("helpdesk-lab") returned "MCP error -32603: Back4App API error: Bad Gateway" on all 53 attempts between 15:02:53Z and 15:42:30Z; get_parse_apps kept working and never listed the app. Nothing was created or deployed on Back4app.
end: 2026-12-14T15:42:35Z
resume: 2026-12-15T12:18:06Z

## Day 1 (2026-12-14) — correction and call list

Correction to the "blocked" line above: I wrote 53 attempts; recounting my own commands gives 52
create_parse_app calls (1 + 1 + 3 + 4 + 1 + 16 + 25 + 1), first at 15:02:53Z, last at 15:42:30Z.

MCP tool calls on day 1, in order of first use:
- get_parse_apps x13 — look for an existing helpdesk-lab, then re-check after failures. All worked; never listed the app.
- create_parse_app x52 — create "helpdesk-lab". All failed: `MCP error -32603: Back4App API error: Bad Gateway`
- get_current_app x1 — worked: `{"message": "No current app set"}`
Nothing was created or deployed that day. Files written locally: cloud/main.js, setup/schema.json, scripts/rest.mjs, .gitignore.

## Day 2 (2026-12-15) — resumed after the coordinator created helpdesk-lab by hand in the dashboard

App: helpdesk-lab, application id mhWoSuqN4pWT4fji94PQu8tlGbUwieulS8IpUOoM. Keys are in .env (git-ignored).

### MCP tool calls, in order (times UTC)

 1. 12:18 get_parse_apps — find helpdesk-lab. Worked.
 2. 12:18 get_parse_app — read the app's keys straight into .env (never printed). Worked; keys for this app are not masked.
 3. 12:18 call_parse_server_rest_api — GET /schemas. Worked (200): only _User and _Role, both fully open.
 4. 12:18 call_parse_server_rest_api — GET /schemas, /serverInfo, /roles, /users. Worked: no roles, 0 users.
 5. 12:18 list_cloud_code_and_web_hosting_files — worked: no cloud code, no web hosting.
 6. 12:18 call_parse_server_rest_api — send setup/schema.json (4 requests). PARTLY FAILED:
      POST /schemas/Ticket -> 400 {"code":102,"error":"Field _updated_at does not exist, cannot add index."}
      POST /schemas/Reply  -> 400 {"code":102,"error":"Field _created_at does not exist, cannot add index."}
      PUT /schemas/_User -> 200, PUT /schemas/_Role -> 200
 7. 12:19 call_parse_server_rest_api — GET /schemas to confirm no class was half-created. Worked: still only _User, _Role.
 8. 12:19 call_parse_server_rest_api — POST /schemas/Ticket and /schemas/Reply with corrected indexes. Worked (200, 200).
 9. 12:19 call_parse_server_rest_api — POST /roles {name: staff, ACL: {}} -> 201; POST /functions/me BEFORE any deploy
      -> 400 {"code":141,"error":"Invalid function: \"me\""}  (the "not deployed" baseline)
10. 12:19 deploy_cloud_code_files — main.js. Worked: release v1.
11. 12:19 call_parse_server_rest_api — POST /functions/me AFTER deploy -> 400 {"code":209,"error":"Sign in first."}
12. 12:19 list_cloud_code_and_web_hosting_files — worked: main.js version 1.
13. 12:19 call_parse_server_rest_api — does the tool send the master key when I do not ask for it? 5 requests. It does:
      GET /classes/Ticket (closed class) -> 200 with no intent, with requiresMasterKey:false and with requiresMasterKey:true;
      POST /functions/setStaff (master-only) -> 404 {"code":101,"error":"User not found."} either way (i.e. it got past the master check).
14-16. 12:20 call_parse_server_rest_api x3 — sign up the `staff` account (201), log in (200), then 5 requests with its sessionToken:
      POST /functions/me -> 400 {"code":209,"error":"Sign in first."}   <- the session token is ignored because the master key is sent too
      GET /users/me -> 400 {"code":209,"error":"Permission denied"};  GET /classes/Ticket, /users, /roles -> 200 (master)
17-21. 12:20 call_parse_server_rest_api x5 — log in, then try to make the tool act as a client by passing something else in its
      required masterKey argument (a wrong value, an empty string, the REST key, the JS key). All four: 403 {"error":"unauthorized"}.
22. 12:21 deploy_cloud_code_files — TEST set: main.js (cloud-test), helpdesk.js, clientProbe.js. Worked: release v2.
23-25. 12:22 call_parse_server_rest_api x3 — first use of clientProbe (REST key, JS key, no key). Worked; see "the workaround".
26-45. 12:23 call_parse_server_rest_api x20 — scripts/check.mjs run 1: 82 passed, 7 failed (details below).
46. 12:25 call_parse_server_rest_api — PUT /schemas/_User: get -> requiresAuthentication. Worked (200).
47. 12:25 deploy_cloud_code_files — TEST set again with the fixes. Worked: release v3.
48-68. 12:25 call_parse_server_rest_api x21 — check run 2: 90 passed, 3 failed.
69-89. 12:26 call_parse_server_rest_api x21 — check run 3: 91 passed, 2 failed.
90. 12:26 deploy_cloud_code_files — PRODUCTION: main.js (cloud) + helpdesk.js. Worked: release v4.
91. 12:26 list_cloud_code_and_web_hosting_files — worked. clientProbe.js is still listed: a deploy does not remove files it leaves out.
92. 12:26 call_parse_server_rest_api — production proof (5 requests), see "proof".
93-96. 12:27 call_parse_server_rest_api x4 — delete 4 leftover sessions and the hook-test user (all 200), read back the final state.
97. 12:27 call_parse_server_rest_api — PUT /schemas/_Session (class appeared with the first login, fully open). Worked (200).
98. 12:27 deploy_cloud_code_files — TEST entry point (main.js only). Worked: release v5.
99-119. 12:27 call_parse_server_rest_api x21 — check run 4 with three session checks added: 94 passed, 2 failed. Output kept in check-output.txt.
120. 12:28 deploy_cloud_code_files — PRODUCTION entry point (main.js only). Worked: release v6. This is what is live.
121. 12:28 call_parse_server_rest_api — final production proof and state (9 requests), see "proof".
122. 12:28 list_cloud_code_and_web_hosting_files — worked: main.js v6, helpdesk.js v3, clientProbe.js v2 (present, not loaded).

Totals for day 2: call_parse_server_rest_api 110, deploy_cloud_code_files 6, list_cloud_code_and_web_hosting_files 4,
get_parse_apps 1, get_parse_app 1 = 122. Both days: 188 tool calls (plus one tools/list on day 1).
These are counted from my own commands. The bridge's log is shared with other sessions and shows more calls in the same
window (e.g. a get_parse_app / set_current_app / list / deploy sequence at 12:24 that I did not make), so it cannot be used as my count.
The app's releases v1..v6 are exactly my six deploys.

### Errors, in the order they happened, and what I did

E1. Index on a system column refused (call 6): `Field _updated_at does not exist, cannot add index.` (code 102), same for `_created_at`.
    The schema API only indexes declared fields. Fix: new Ticket field `lastActivityAt` (set on create, reply, close, reopen),
    tickets are listed by it, and the indexes use it; Reply is indexed on `_p_ticket` only.
E2. The MCP REST tool cannot act as a client (calls 13-21). It sends the master key on every request, whatever `intent.requiresMasterKey`
    says, and Parse Server then ignores the session token: `{"code":209,"error":"Sign in first."}` from my own function for a
    logged-in user. Any other value in the masterKey argument: `403 {"error":"unauthorized"}`. So "customer A cannot see customer B"
    cannot be tested through the tool directly. Workaround: a test-only Cloud function `clientProbe` (cloud-test/clientProbe.js),
    callable only with the master key, that sends real HTTPS requests from Back4app to https://parseapi.back4app.com with the
    application id + REST or JS key + session token and no master key, and returns each status and body.
    It is deployed only while scripts/check.mjs runs.
E3. Check run 1: `PUT /roles/<id>` as a customer -> `400 {"code":111,"error":"schema mismatch for _Role.users; expected Relation<_User> but got Relation"}`.
    Refused, but for the wrong reason: Parse decodes Cloud function parameters, so the Pointer in my test body had lost its class by
    the time the probe sent it. Fix: the probe now takes each body as a JSON string. After the fix the same request -> `400 {"code":119,"error":"Permission denied"}`.
E4. Check run 1: `GET /users/me` with a valid session -> `400 {"code":119,"error":"Permission denied"}`. My _User permissions had `get` closed,
    which would have broken Parse.User.become() / user.fetch() in a front end. Fix: `get` = signed-in users only, and user rows are now
    locked from the moment they are created (beforeSave sets an empty ACL, afterSave gives the row to its owner; a client can no longer
    change a user's ACL). After the fix: GET /users/me -> 200; GET /users/<someone else> -> `404 {"code":101,"error":"Object not found."}`.
E5. Check runs 1-2: four expectations in my script were wrong, the backend was right. "Not found" comes back as HTTP 404 (not 400) with
    code 101; updating someone else's user row is refused with code 206; an anonymous GET /users/<id> is refused with code 101
    "Permission denied". Script corrected.
E6. NOT FIXED — client class creation is on. `POST /classes/CheckJunk` with a customer session -> `201`, and the same without any
    session -> `201`. Anyone holding the app's client keys can create new classes and fill them. It does not expose tickets
    (Ticket/Reply/_User/_Role/_Session are locked), but it is an open door for junk data. It is an app setting and this MCP server has
    no tool for app settings; it has to be switched off in the Back4app dashboard ("Allow client class creation"). The check deletes the
    classes it manages to create (200 200) and keeps reporting these two lines as FAIL until the setting is off.

### Changes to the files written on day 1, and why

- cloud/main.js -> cloud/helpdesk.js (all logic) + a 3-line cloud/main.js that requires it. Reason: E2. The test deploy swaps only the
  entry point (cloud-test/main.js also requires clientProbe.js), so the helpdesk.js that was tested is byte-for-byte the one in
  production (checksum 564f30fc174616c6144e932cddd03fbe in both, as reported by list_cloud_code_and_web_hosting_files).
- cloud/helpdesk.js: `lastActivityAt` added and used for ordering (E1); beforeSave/afterSave on _User rewritten (E4).
  Day-1 edits before any deploy: dates returned as ISO strings; separate count query.
- setup/schema.json: Ticket gets `lastActivityAt` and new indexes, Reply index changed (E1); _User `get` permission (E4);
  a fifth request locks down _Session (new).
- scripts/rest.mjs: temporary argument files now go to .tmp/ inside this folder instead of the system temp folder (sandbox rule).
- .gitignore: added .tmp/.
- New: scripts/check.mjs (the end-to-end check), scripts/show.mjs (prints tool answers with tokens masked),
  cloud-test/main.js and cloud-test/clientProbe.js (test only), check-output.txt (output of the last check run),
  .env and .credentials.local.json (git-ignored).

### Proof that the Cloud Code is live (requests and answers, not the deploy tool's message)

Before the first deploy (call 9):   POST /functions/me -> 400 {"code":141,"error":"Invalid function: \"me\""}
After the first deploy (call 11):   POST /functions/me -> 400 {"code":209,"error":"Sign in first."}   ("Sign in first." is text from my file)
After the final production deploy v6 (call 121, through the MCP tool, master key):
  POST /functions/clientProbe -> 400 {"code":141,"error":"Invalid function: \"clientProbe\""}   (test harness is not loaded)
  POST /functions/me          -> 400 {"code":209,"error":"Sign in first."}
  POST /functions/createTicket-> 400 {"code":209,"error":"Sign in first."}
  POST /functions/setStaff {"username":"staff","staff":true} -> 200 {"result":{"id":"zrccGmNwQy","username":"staff","isStaff":true}}
After production deploy v4 (call 92): POST /users with a public ACL in the body -> 201 and the row came back with
  ACL {"<its own id>":{"read":true,"write":true}} — the _User hooks are running. (That test user was deleted.)
As a real client (check run 4, release v5 = same helpdesk.js + probe): 94 checks passed, e.g.
  anonymous POST /functions/listTickets -> 400 {"code":209,"error":"Sign in first."}
  bob getTicket(alice's ticket)  -> 404 {"code":101,"error":"Ticket not found."}
  bob GET /classes/Ticket        -> 400 {"code":119,"error":"Permission denied"}
  alice closeTicket(own ticket)  -> 400 {"code":119,"error":"Staff only."}
  no client key at all           -> 403 {"error":"unauthorized"}
Limit of this proof: after v6 no client-path request was made (the probe is gone with it); v6 differs from the tested v5 only
in the entry file main.js, which no longer requires clientProbe.js.

### State left on the app

Classes Ticket, Reply (closed to clients), _User, _Role, _Session (restricted); role `staff` with one member; one user `staff`
(password in .credentials.local.json); 0 tickets, 0 replies, 0 sessions; Cloud Code release v6.
Open item: E6 (client class creation) needs the dashboard.
end: 2026-12-15T12:30:31Z
