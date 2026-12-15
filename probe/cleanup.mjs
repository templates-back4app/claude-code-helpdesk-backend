#!/usr/bin/env node
// Stack: Node.js 22+ | File: probe/cleanup.mjs
// Deletes what probe.mjs created (the ids in probe/leftovers.json), plus the replies on those tickets.
// This is the one script that needs the master key: it reads it from the env file and never prints it.
//
//   node probe/cleanup.mjs --env <file with APP_ID and MASTER_KEY>
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const envFile = process.argv[process.argv.indexOf('--env') + 1]
const env = Object.fromEntries(
  readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z0-9_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')).replace(/^B4A_/, ''), line.slice(line.indexOf('=') + 1).trim()]),
)
const SERVER = (env.SERVER_URL || 'https://parseapi.back4app.com').replace(/\/$/, '')
const headers = { 'X-Parse-Application-Id': env.APP_ID, 'X-Parse-Master-Key': env.MASTER_KEY, 'Content-Type': 'application/json' }
const leftovers = JSON.parse(readFileSync(join(here, 'leftovers.json'), 'utf8'))

async function del(path) {
  const r = await fetch(SERVER + path, { method: 'DELETE', headers })
  return r.status
}
let deleted = 0
for (const ticketId of leftovers.tickets || []) {
  const where = encodeURIComponent(JSON.stringify({ ticket: { __type: 'Pointer', className: 'Ticket', objectId: ticketId } }))
  const replies = await (await fetch(`${SERVER}/classes/Reply?where=${where}&limit=1000`, { headers })).json()
  for (const reply of replies.results || []) if ((await del('/classes/Reply/' + reply.objectId)) === 200) deleted++
  if ((await del('/classes/Ticket/' + ticketId)) === 200) deleted++
}
for (const userId of leftovers.users || []) if ((await del('/users/' + userId)) === 200) deleted++
// A table the probe managed to create by writing to it: delete the row, then the table itself.
for (const path of leftovers.other || []) {
  if ((await del('/classes/' + path)) === 200) deleted++
  if ((await del('/schemas/' + path.split('/')[0])) === 200) deleted++
}
writeFileSync(join(here, 'leftovers.json'), JSON.stringify({ users: [], tickets: [] }, null, 2))
console.log(`deleted ${deleted} record(s)`)
