#!/usr/bin/env node
// Stack: Node.js 22+ | File: probe/probe.mjs
// Independent check of the help desk backend, from the outside, the way a stranger reaches it:
// the public REST key and ordinary user sessions only. It never reads or sends the master key.
//
//   node probe/probe.mjs --env <file with APP_ID and REST_KEY> --credentials <json with the staff login>
//
// It signs up two throwaway customers, opens a ticket for each and tries everything that must be
// refused. Ids of what it created go to probe/leftovers.json so cleanup.mjs can delete them.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : undefined
}
const envFile = arg('--env')
const credentialsFile = arg('--credentials')
if (!envFile || !credentialsFile) {
  console.error('usage: probe.mjs --env <file> --credentials <file>')
  process.exit(2)
}
const env = Object.fromEntries(
  readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z0-9_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')).replace(/^B4A_/, ''), line.slice(line.indexOf('=') + 1).trim()]),
)
const SERVER = (env.SERVER_URL || 'https://parseapi.back4app.com').replace(/\/$/, '')
const credentials = JSON.parse(readFileSync(credentialsFile, 'utf8'))
const staffLogin = credentials.staff || Object.values(credentials).find((entry) => entry && entry.password)
if (!env.APP_ID || !env.REST_KEY || !staffLogin) {
  console.error('Missing APP_ID or REST_KEY in the env file, or the staff login in the credentials file.')
  process.exit(2)
}

const results = []
// Earlier runs that were not cleaned up yet stay on the list.
const leftoversFile = join(here, 'leftovers.json')
const leftovers = { users: [], tickets: [], other: [], ...(existsSync(leftoversFile) ? JSON.parse(readFileSync(leftoversFile, 'utf8')) : {}) }
const timings = {}

async function call(method, path, { body, token } = {}) {
  const headers = { 'X-Parse-Application-Id': env.APP_ID, 'X-Parse-REST-API-Key': env.REST_KEY }
  if (token) headers['X-Parse-Session-Token'] = token
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const started = performance.now()
  const response = await fetch(SERVER + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const ms = Math.round(performance.now() - started)
  let data = null
  try {
    data = await response.json()
  } catch {
    /* not JSON */
  }
  return { status: response.status, data, ms }
}
const fn = (name, params, token) => call('POST', '/functions/' + name, { body: params ?? {}, token })

function show(r) {
  const code = r.data && r.data.code !== undefined ? ` code ${r.data.code}` : ''
  const error = r.data && r.data.error ? ` "${String(r.data.error).slice(0, 90)}"` : ''
  return `HTTP ${r.status}${code}${error}`
}
function check(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name} — ${detail}`)
}
// A request that must be refused: any 4xx answer that carries no data.
function refused(group, name, r, expectedCode) {
  const leaked = r.status < 400 || (r.data && (r.data.results || r.data.objectId || r.data.result !== undefined))
  const codeOk = expectedCode === undefined || (r.data && r.data.code === expectedCode)
  check(group, name, !leaked && codeOk, show(r) + (expectedCode !== undefined && !codeOk ? ` (expected code ${expectedCode})` : ''))
}

const stamp = Date.now().toString(36)
const password = () => 'Pr0be-' + crypto.randomUUID()

console.log(`probe of ${SERVER} started ${new Date().toISOString()}`)

// ---------- 1. nobody signed in ----------
let g = 'anonymous'
refused(g, 'list tickets straight from the table', await call('GET', '/classes/Ticket'))
refused(g, 'write a ticket straight into the table', await call('POST', '/classes/Ticket', { body: { subject: 'x', description: 'x' } }))
refused(g, 'list replies straight from the table', await call('GET', '/classes/Reply'))
refused(g, 'list users', await call('GET', '/users'))
refused(g, 'list roles', await call('GET', '/roles'))
refused(g, 'read the schema', await call('GET', '/schemas'))
refused(g, 'call listTickets', await fn('listTickets'), 209)
refused(g, 'call createTicket', await fn('createTicket', { subject: 'x', description: 'x' }), 209)
refused(g, 'call setStaff', await fn('setStaff', { username: 'anyone', staff: true }), 119)
{
  const r = await call('POST', '/classes/ProbeNewClass' + stamp, { body: { a: 1 } })
  if (r.data && r.data.objectId) leftovers.other.push(`ProbeNewClass${stamp}/${r.data.objectId}`)
  refused(g, 'create a brand-new table by writing to it', r)
}

// ---------- 2. two customers ----------
g = 'sign-up'
async function signUp(label, extra = {}) {
  const username = `probe-${label}-${stamp}@example.com`
  const r = await call('POST', '/users', { body: { username, email: username, password: password(), name: `Probe ${label}`, ...extra } })
  if (r.data && r.data.objectId) leftovers.users.push(r.data.objectId)
  return { username, id: r.data && r.data.objectId, token: r.data && r.data.sessionToken, r }
}
const ana = await signUp('a')
check(g, 'customer A signs up', ana.r.status === 201 && ana.token, show(ana.r))
const bob = await signUp('b')
check(g, 'customer B signs up', bob.r.status === 201 && bob.token, show(bob.r))
{
  const eve = await signUp('c', { isStaff: true, role: 'staff' })
  if (eve.token) {
    const me = await fn('me', {}, eve.token)
    check(g, 'sign-up that claims to be staff does not become staff', me.data?.result?.isStaff === false, `account created, me.isStaff = ${me.data?.result?.isStaff}`)
  } else {
    check(g, 'sign-up that claims to be staff is refused', eve.r.status >= 400, show(eve.r))
  }
}
{
  const me = await fn('me', {}, ana.token)
  check(g, 'me() says customer A is not staff', me.data?.result?.isStaff === false, `isStaff = ${me.data?.result?.isStaff}`)
}

g = 'customer'
const ticketA = await fn('createTicket', { subject: 'Printer on fire', description: 'It is the one on floor 2.', priority: 'high' }, ana.token)
const ticketAId = ticketA.data?.result?.id
if (ticketAId) leftovers.tickets.push(ticketAId)
check(g, 'A opens a ticket', ticketA.status === 200 && ticketAId, show(ticketA) + (ticketAId ? ' ticket created' : ''))
const ticketB = await fn('createTicket', { subject: 'Cannot log in', description: 'Password reset mail never arrives.' }, bob.token)
const ticketBId = ticketB.data?.result?.id
if (ticketBId) leftovers.tickets.push(ticketBId)
check(g, 'B opens a ticket (priority defaults to normal)', ticketB.data?.result?.priority === 'normal', `priority = ${ticketB.data?.result?.priority}`)
{
  const r = await fn('createTicket', { subject: 'x', description: 'x', priority: 'critical' }, ana.token)
  refused(g, 'a priority outside the list is refused', r, 142)
  const r2 = await fn('createTicket', { subject: '   ', description: 'x' }, ana.token)
  refused(g, 'an empty subject is refused', r2, 142)
}
{
  const r = await fn('addReply', { ticketId: ticketAId, body: 'Still burning.' }, ana.token)
  check(g, 'A replies on their own ticket', r.status === 200 && r.data?.result?.authorIsStaff === false, show(r) + ` authorIsStaff = ${r.data?.result?.authorIsStaff}`)
}

// ---------- 3. one customer against another ----------
g = 'customer vs customer'
{
  const a = await fn('listTickets', {}, ana.token)
  const b = await fn('listTickets', {}, bob.token)
  const aIds = (a.data?.result?.tickets || []).map((t) => t.id)
  const bIds = (b.data?.result?.tickets || []).map((t) => t.id)
  check(g, 'A lists only their own ticket', aIds.length === 1 && aIds[0] === ticketAId, `A sees ${aIds.length} ticket(s), total ${a.data?.result?.total}`)
  check(g, "B's list does not contain A's ticket", bIds.length === 1 && !bIds.includes(ticketAId), `B sees ${bIds.length} ticket(s), total ${b.data?.result?.total}`)
  const c = await fn('listTickets', { customerId: ana.id }, bob.token)
  const cIds = (c.data?.result?.tickets || []).map((t) => t.id)
  check(g, "B asks for A's tickets with a customerId filter", !cIds.includes(ticketAId), `answer holds ${cIds.length} ticket(s), none of them A's: ${!cIds.includes(ticketAId)}`)
}
refused(g, "B opens A's ticket by id", await fn('getTicket', { ticketId: ticketAId }, bob.token), 101)
refused(g, "B replies on A's ticket", await fn('addReply', { ticketId: ticketAId, body: 'hello' }, bob.token), 101)
{
  const missing = await fn('getTicket', { ticketId: 'doesNotExist' }, bob.token)
  const other = await fn('getTicket', { ticketId: ticketAId }, bob.token)
  check(g, "another customer's ticket and a missing ticket answer the same", missing.status === other.status && missing.data?.code === other.data?.code && missing.data?.error === other.data?.error, `missing: ${show(missing)} | other customer's: ${show(other)}`)
}
refused(g, "B reads A's ticket straight from the table", await call('GET', '/classes/Ticket/' + ticketAId, { token: bob.token }))
refused(g, 'A reads their own ticket straight from the table', await call('GET', '/classes/Ticket/' + ticketAId, { token: ana.token }))
refused(g, 'A edits their own ticket straight in the table', await call('PUT', '/classes/Ticket/' + ticketAId, { token: ana.token, body: { status: 'closed' } }))
refused(g, 'A deletes their own ticket straight from the table', await call('DELETE', '/classes/Ticket/' + ticketAId, { token: ana.token }))
refused(g, 'A lists replies straight from the table', await call('GET', '/classes/Reply', { token: ana.token }))
refused(g, "A reads B's user record", await call('GET', '/users/' + bob.id, { token: ana.token }))
refused(g, 'A lists users', await call('GET', '/users', { token: ana.token }))

// ---------- 4. a customer reaching for staff powers ----------
g = 'customer vs staff'
refused(g, 'A closes their own ticket', await fn('closeTicket', { ticketId: ticketAId }, ana.token), 119)
refused(g, 'A reopens a ticket', await fn('reopenTicket', { ticketId: ticketAId }, ana.token), 119)
refused(g, 'A calls setStaff on themselves', await fn('setStaff', { username: ana.username, staff: true }, ana.token), 119)
refused(g, 'A lists roles', await call('GET', '/roles', { token: ana.token }))
refused(g, 'A creates a role', await call('POST', '/roles', { token: ana.token, body: { name: 'staff' + stamp, ACL: { '*': { read: true } } } }))
{
  const r = await call('PUT', '/users/' + ana.id, { token: ana.token, body: { isStaff: true } })
  const me = await fn('me', {}, ana.token)
  check(g, 'A writes isStaff: true on their own user record', me.data?.result?.isStaff === false, `${show(r)}; me.isStaff afterwards = ${me.data?.result?.isStaff}`)
}

// ---------- 5. staff ----------
g = 'staff'
const staffSession = await call('POST', '/login', { body: { username: staffLogin.username || staffLogin.email, password: staffLogin.password } })
const staff = staffSession.data?.sessionToken
check(g, 'staff logs in', !!staff, `HTTP ${staffSession.status}`)
if (staff) {
  const me = await fn('me', {}, staff)
  check(g, 'me() says staff', me.data?.result?.isStaff === true, `isStaff = ${me.data?.result?.isStaff}`)
  const all = await fn('listTickets', { limit: 100 }, staff)
  const ids = (all.data?.result?.tickets || []).map((t) => t.id)
  check(g, 'staff sees both customers’ tickets', ids.includes(ticketAId) && ids.includes(ticketBId), `total ${all.data?.result?.total}, holds A's: ${ids.includes(ticketAId)}, B's: ${ids.includes(ticketBId)}`)
  const reply = await fn('addReply', { ticketId: ticketAId, body: 'Extinguisher is on its way.' }, staff)
  check(g, "staff replies on A's ticket", reply.data?.result?.authorIsStaff === true, show(reply) + ` authorIsStaff = ${reply.data?.result?.authorIsStaff}`)
  const seen = await fn('getTicket', { ticketId: ticketAId }, ana.token)
  const staffReply = (seen.data?.result?.replies || []).find((r) => r.authorIsStaff)
  check(g, 'A sees the staff reply, without the staff member’s email', !!staffReply && staffReply.author && staffReply.author.email === undefined && staffReply.author.username === undefined, `replies: ${(seen.data?.result?.replies || []).length}, author fields: ${staffReply ? Object.keys(staffReply.author).join(',') : 'none'}`)
  const closed = await fn('closeTicket', { ticketId: ticketAId }, staff)
  check(g, "staff closes A's ticket", closed.data?.result?.status === 'closed', show(closed) + ` status = ${closed.data?.result?.status}`)
  refused(g, 'A replies on the closed ticket', await fn('addReply', { ticketId: ticketAId, body: 'thanks' }, ana.token), 119)
  refused(g, 'staff session calls setStaff (needs the master key)', await fn('setStaff', { username: ana.username, staff: true }, staff), 119)
}

// ---------- 6. response times ----------
{
  const samples = []
  for (let i = 0; i < 20; i++) samples.push((await fn('listTickets', {}, ana.token)).ms)
  samples.sort((a, b) => a - b)
  timings.listTickets = { n: samples.length, medianMs: samples[10], minMs: samples[0], maxMs: samples[19] }
  console.log(`time  listTickets as a customer, 20 calls: median ${samples[10]} ms (min ${samples[0]}, max ${samples[19]})`)
}

const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed} passed, ${failed} failed`)
writeFileSync(leftoversFile, JSON.stringify(leftovers, null, 2))
writeFileSync(join(here, 'results.json'), JSON.stringify({ finished: new Date().toISOString(), server: SERVER, passed: results.length - failed, failed, timings, results }, null, 2))
process.exit(failed ? 1 : 0)
