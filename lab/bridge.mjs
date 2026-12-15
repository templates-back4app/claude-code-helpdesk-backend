#!/usr/bin/env node
// Lab tool. Keeps ONE Back4app backend MCP server (stdio) alive and exposes its tools on the command line,
// so a session that cannot load the server natively can still call the same tools with the same arguments.
//
//   node bridge.mjs serve                     start the daemon (reads the account key from KEY_FILE)
//   node bridge.mjs tools                     list the tools the server declares
//   node bridge.mjs call <tool> '<json>'      call a tool (or: call <tool> @args.json)
//   node bridge.mjs log                       summary of the calls made so far
//   node bridge.mjs stop
//
// Lab guards (they are not part of the MCP server; they protect the other apps on the lab account):
//   - a tool call that names an applicationId the bridge did not see being created in this run is refused;
//   - master keys of apps that were not created in this run are replaced by "<hidden by lab bridge>" in results.
// Every call is appended to LOG_FILE: time, tool, duration, sizes, and how many master keys the raw result held.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const DIR = process.env.B4A_BRIDGE_DIR || path.join(HOME, '.config', 'back4app-lab');
const KEY_FILE = path.join(DIR, 'account-key');
const LOG_FILE = process.env.B4A_BRIDGE_LOG || path.join(DIR, 'calls.jsonl');
const ALLOW_FILE = path.join(DIR, 'allowed-apps.json');
const PORT = Number(process.env.B4A_BRIDGE_PORT || 8765);
const PKG = process.env.B4A_MCP_PKG || '@back4app/mcp-server-back4app@0.1.9';

const readAllow = () => { try { return JSON.parse(fs.readFileSync(ALLOW_FILE, 'utf8')); } catch { return []; } };
const writeAllow = (a) => fs.writeFileSync(ALLOW_FILE, JSON.stringify([...new Set(a)], null, 2), { mode: 0o600 });

function countKeys(text) { return (text.match(/"masterKey"\s*:/g) || []).length; }

// Replace master keys (and other key fields) of apps that are not on the allow list.
function maskForeign(value, allow) {
  if (Array.isArray(value)) return value.map((v) => maskForeign(v, allow));
  if (value && typeof value === 'object') {
    const id = value.applicationId;
    const foreign = typeof id === 'string' && !allow.includes(id);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (foreign && /key$/i.test(k) && typeof v === 'string') out[k] = '<hidden by lab bridge>';
      else out[k] = maskForeign(v, allow);
    }
    return out;
  }
  return value;
}

async function serve() {
  const accountKey = fs.readFileSync(KEY_FILE, 'utf8').trim();
  if (!accountKey) throw new Error(`empty ${KEY_FILE}`);
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['-y', PKG],
    env: { ...process.env, BACK4APP_ACCOUNT_KEY: accountKey, MCP_ANALYTICS_OPT_OUT: 'true' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'b4a-mcp-bridge', version: '0.1.0' }, { capabilities: {} });
  const t0 = Date.now();
  await client.connect(transport);
  const info = client.getServerVersion();
  fs.appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), event: 'connected', ms: Date.now() - t0, server: info }) + '\n');

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    try {
      if (req.url === '/tools') {
        const r = await client.listTools();
        return send(200, r);
      }
      if (req.url === '/stop') { send(200, { ok: true }); await client.close(); process.exit(0); }
      if (req.url === '/call') {
        const { tool, args } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        let allow = readAllow();
        const target = args && args.applicationId;
        if (target && !allow.includes(target)) {
          fs.appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), tool, refusedByLabGuard: true }) + '\n');
          return send(200, { isError: true, content: [{ type: 'text', text: 'LAB GUARD (not part of the MCP server): this run may only touch apps it created. That applicationId was not created in this run.' }] });
        }
        const started = Date.now();
        let result, error = null;
        try { result = await client.callTool({ name: tool, arguments: args || {} }, undefined, { timeout: 300000 }); }
        catch (e) { error = String(e && e.message || e); result = { isError: true, content: [{ type: 'text', text: error }] }; }
        const ms = Date.now() - started;
        const rawText = (result.content || []).map((c) => c.text || '').join('\n');
        const rawKeys = countKeys(rawText);
        // An app created by this run joins the allow list.
        if (tool === 'create_parse_app' && !result.isError) {
          try { const j = JSON.parse(rawText); const id = j.app && j.app.applicationId; if (id) { allow = [...allow, id]; writeAllow(allow); } } catch {}
        }
        // Mask keys of apps this run did not create.
        let maskedCount = 0;
        const content = (result.content || []).map((c) => {
          if (c.type !== 'text') return c;
          try {
            const j = JSON.parse(c.text);
            const m = maskForeign(j, allow);
            const text = JSON.stringify(m, null, 2);
            maskedCount += (text.match(/<hidden by lab bridge>/g) || []).length;
            return { ...c, text };
          } catch { return c; }
        });
        const reqs = Array.isArray(args && args.requests) ? args.requests.map((r) => `${r.method} ${r.url}`) : undefined;
        fs.appendFileSync(LOG_FILE, JSON.stringify({
          at: new Date().toISOString(), tool, ms, isError: !!result.isError,
          argBytes: JSON.stringify(args || {}).length, resultBytes: rawText.length,
          masterKeysInRawResult: rawKeys, keysMaskedByBridge: maskedCount,
          masterKeyPassedAsArgument: !!(args && typeof args.masterKey === 'string'),
          requests: reqs, error,
        }) + '\n');
        return send(200, { isError: !!result.isError, content });
      }
      send(404, { error: 'unknown path' });
    } catch (e) { send(500, { error: String(e && e.message || e) }); }
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`bridge ready on 127.0.0.1:${PORT} · server ${info && info.name} ${info && info.version}`));
}

async function post(pathname, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
  return r.json();
}

const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === 'serve') {
  serve().catch((e) => { console.error('bridge failed:', e.message); process.exit(1); });
} else if (cmd === 'tools') {
  const r = await post('/tools');
  for (const t of r.tools || []) console.log(`${t.name}\n  ${String(t.description).replace(/\s+/g, ' ').slice(0, 400)}\n  input: ${JSON.stringify(t.inputSchema.properties ? Object.fromEntries(Object.entries(t.inputSchema.properties).map(([k, v]) => [k, v.type || 'object'])) : {})} required: ${JSON.stringify(t.inputSchema.required || [])}`);
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
} else if (cmd === 'call') {
  const raw = a2 && a2.startsWith('@') ? fs.readFileSync(a2.slice(1), 'utf8') : (a2 || '{}');
  const r = await post('/call', { tool: a1, args: JSON.parse(raw) });
  for (const c of r.content || []) console.log(c.text);
  if (r.isError) process.exitCode = 2;
} else if (cmd === 'log') {
  const rows = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  for (const r of rows) console.log(r.event ? `${r.at} ${r.event} ${r.ms} ms ${JSON.stringify(r.server)}` : `${r.at} ${r.tool} ${r.ms ?? '-'} ms err=${r.isError} keysInResult=${r.masterKeysInRawResult} masked=${r.keysMaskedByBridge} mkArg=${r.masterKeyPassedAsArgument} ${r.requests ? r.requests.join(' | ') : ''}${r.refusedByLabGuard ? ' REFUSED BY LAB GUARD' : ''}`);
} else if (cmd === 'stop') {
  try { await post('/stop'); console.log('stopped'); } catch { console.log('not running'); }
} else {
  console.log('usage: bridge.mjs serve | tools [--json] | call <tool> <json|@file> | log | stop');
}
