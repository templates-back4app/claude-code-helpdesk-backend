# The prompt

This is the whole request the Claude Code session received. Nothing about tables, permissions, roles or function names was added.

```text
Create a new Back4app app called helpdesk-lab and build the backend for a help desk on it.
Customers sign up and log in, open tickets (subject, description, priority) and reply on
their own tickets. Staff see every ticket, reply and close tickets. A customer must never
see another customer's tickets. I need the database, the login and an API my front end can
call. When you finish, tell me how the front end should call it.
```

## How the session was run

- A fresh agent session with no earlier context, working in an empty folder.
- The Back4app backend MCP server, `@back4app/mcp-server-back4app` 0.1.9, authenticated with an account key.
- The session reached the server's tools through `lab/bridge.mjs` instead of Claude Code's built-in MCP client. The bridge passes tool names and arguments through unchanged; it exists so that every call is logged and so that the session could not touch the other apps on the lab account. Registering the same server natively (`claude mcp add ...`) was tested separately and connects.
- Working rules given with the prompt: stay inside the project folder and the one app, never print a key or password, keep a log (`RUN-LOG.md`).
- Day 1 (14 Dec 2026): the app could not be created, so nothing ran on the platform. The session wrote its first version of the code that day.
- Day 2 (15 Dec 2026): we created the app by hand in the dashboard and told the session to carry on. Everything on the platform happened in 12 min 25 s.

`RUN-LOG.md` is the session's own log, unedited.
