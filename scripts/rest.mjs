#!/usr/bin/env node
// Sends Parse REST requests to the app through the Back4app MCP server's
// `call_parse_server_rest_api` tool. Reads APP_ID and MASTER_KEY from .env,
// never prints the master key.
//
//   node scripts/rest.mjs '<json array of requests>'
//   node scripts/rest.mjs @requests.json
//
// Each request: { method, url, body?, sessionToken?, intent? }
import { readFileSync, writeFileSync, rmSync, mkdtempSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = process.env.B4A_MCP_BRIDGE || join(root, 'lab', 'bridge.mjs');

export function env() {
  const out = {};
  for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function callTool(tool, args) {
  const { MASTER_KEY } = env();
  const tmp = join(root, '.tmp');
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(tmp, 'b4a-'));
  const file = join(dir, 'args.json');
  writeFileSync(file, JSON.stringify(args), { mode: 0o600 });
  let text;
  try {
    text = execFileSync('node', [BRIDGE, 'call', tool, '@' + file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    text = (e.stdout || '') + (e.stderr || '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return MASTER_KEY ? text.split(MASTER_KEY).join('<master key>') : text;
}

export function rest(requests) {
  const { APP_ID, MASTER_KEY } = env();
  return callTool('call_parse_server_rest_api', { applicationId: APP_ID, masterKey: MASTER_KEY, requests });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (!arg) {
    console.error('usage: rest.mjs <json array | @file>');
    process.exit(2);
  }
  const requests = JSON.parse(arg.startsWith('@') ? readFileSync(arg.slice(1), 'utf8') : arg);
  console.log(rest(Array.isArray(requests) ? requests : [requests]));
}
