#!/usr/bin/env node
// End-to-end check of the help desk backend, run through the Back4app MCP server.
//
// Needs the TEST deploy (cloud-test/main.js + cloud-test/clientProbe.js next to
// cloud/helpdesk.js), because the MCP server's REST tool always sends the master
// key. Requests marked "client" below are sent by the `clientProbe` function
// from Back4app to the public API with only the application id, a client key
// and a session token — the way a front end calls it. Requests marked "master"
// go straight through the MCP tool.
//
// Prints one PASS/FAIL line per check with the real status and error code.
// Never prints passwords or session tokens. Creates two throw-away customers
// (check-alice, check-bob) and deletes them and their tickets at the end.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { rest, env } from './rest.mjs';

const e = env();
const CRED = new URL('../.credentials.local.json', import.meta.url);
const creds = JSON.parse(readFileSync(CRED, 'utf8'));
const TEST_USERS = ['check-alice', 'check-bob'];
const mask = (o) => JSON.stringify(o).replace(/r:[a-f0-9]{20,}/g, 'r:<token>');
const short = (o) => { const s = mask(o); return s.length > 230 ? s.slice(0, 230) + '…' : s; };
const q = (o) => encodeURIComponent(JSON.stringify(o));

let toolCalls = 0;
let passed = 0;
let failed = 0;

function master(requests) {
  toolCalls++;
  const text = rest(requests);
  try { return JSON.parse(text).responses; } catch { throw new Error('MCP tool answered: ' + text.slice(0, 500)); }
}

function client(requests, keyType = 'rest') {
  const key = keyType === 'none' ? null : { type: keyType, value: keyType === 'js' ? e.JS_KEY : e.REST_KEY };
  // Bodies go as JSON strings so that Parse does not decode Pointers/Dates on the way in.
  const wire = requests.map((x) => ({ ...x, body: x.body === undefined ? undefined : JSON.stringify(x.body) }));
  const [r] = master([{ method: 'POST', url: '/functions/clientProbe', body: { key, requests: wire } }]);
  if (r.status !== 200) throw new Error(`clientProbe failed: ${r.status} ${mask(r.body)}`);
  return r.body.result;
}

const fn = (name, params, sessionToken) => ({ method: 'POST', path: `/functions/${name}`, body: params || {}, sessionToken });

// want: { status?, code?, test?(body) }
function check(label, r, want) {
  const body = r.body;
  let ok = true;
  if (want.status !== undefined && r.status !== want.status) ok = false;
  if (want.code !== undefined && (!body || body.code !== want.code)) ok = false;
  if (ok && want.test) {
    try { ok = !!want.test(body && body.result !== undefined ? body.result : body); } catch { ok = false; }
  }
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  ->  ${r.status} ${short(body)}`);
  return ok;
}

function cleanup() {
  const [u] = master([{ method: 'GET', url: `/users?where=${q({ username: { $in: TEST_USERS } })}` }]);
  const users = u.body.results || [];
  if (!users.length) return 0;
  const ptrs = users.map((x) => ({ __type: 'Pointer', className: '_User', objectId: x.objectId }));
  const [t, s] = master([
    { method: 'GET', url: `/classes/Ticket?limit=1000&where=${q({ customer: { $in: ptrs } })}` },
    { method: 'GET', url: `/sessions?limit=1000&where=${q({ user: { $in: ptrs } })}` },
  ]);
  const tickets = t.body.results || [];
  let replies = [];
  if (tickets.length) {
    const tp = tickets.map((x) => ({ __type: 'Pointer', className: 'Ticket', objectId: x.objectId }));
    replies = master([{ method: 'GET', url: `/classes/Reply?limit=1000&where=${q({ ticket: { $in: tp } })}` }])[0].body.results || [];
  }
  const dels = [
    ...replies.map((x) => ({ method: 'DELETE', url: `/classes/Reply/${x.objectId}` })),
    ...tickets.map((x) => ({ method: 'DELETE', url: `/classes/Ticket/${x.objectId}` })),
    ...(s.body.results || []).map((x) => ({ method: 'DELETE', url: `/sessions/${x.objectId}` })),
    ...users.map((x) => ({ method: 'DELETE', url: `/users/${x.objectId}` })),
  ];
  const res = master(dels);
  const bad = res.filter((r) => r.status !== 200);
  if (bad.length) console.log('cleanup problems:', short(bad));
  return dels.length;
}

// ---------- run ----------

console.log('# 0. leftovers from an earlier run');
console.log(`removed ${cleanup()} object(s)`);

const pw = { alice: randomBytes(18).toString('base64url'), bob: randomBytes(18).toString('base64url') };
creds['check-alice'] = { username: 'check-alice', password: pw.alice };
creds['check-bob'] = { username: 'check-bob', password: pw.bob };
writeFileSync(CRED, JSON.stringify(creds, null, 2) + '\n', { mode: 0o600 });

console.log('\n# 1. anonymous client (application id + REST key, no session)');
let r = client([
  fn('me'),
  fn('listTickets'),
  fn('createTicket', { subject: 'x', description: 'y' }),
  { method: 'GET', path: '/classes/Ticket' },
  { method: 'GET', path: '/classes/Reply' },
  { method: 'POST', path: '/classes/Ticket', body: { subject: 'x', description: 'y' } },
  { method: 'GET', path: '/users' },
  { method: 'GET', path: '/roles' },
  fn('listTickets', {}, 'r:00000000000000000000000000000000'),
]);
check('anonymous me', r[0], { status: 400, code: 209 });
check('anonymous listTickets', r[1], { status: 400, code: 209 });
check('anonymous createTicket', r[2], { status: 400, code: 209 });
check('anonymous GET /classes/Ticket', r[3], { code: 119 });
check('anonymous GET /classes/Reply', r[4], { code: 119 });
check('anonymous POST /classes/Ticket', r[5], { code: 119 });
check('anonymous GET /users', r[6], { code: 119 });
check('anonymous GET /roles', r[7], { code: 119 });
check('made-up session token', r[8], { status: 400, code: 209 });
r = client([fn('me'), { method: 'GET', path: '/classes/Ticket' }], 'none');
check('no client key at all: me', r[0], { status: 403, test: (b) => b.error === 'unauthorized' });
check('no client key at all: GET /classes/Ticket', r[1], { status: 403, test: (b) => b.error === 'unauthorized' });

console.log('\n# 2. sign-up and login (client)');
r = client([
  { method: 'POST', path: '/users', body: { username: 'check-alice', password: pw.alice, name: '  Alice Check  ', email: 'check-alice@example.com', ACL: { '*': { read: true, write: true } } } },
  { method: 'POST', path: '/users', body: { username: 'check-bob', password: pw.bob } },
  { method: 'POST', path: '/users', body: { username: 'check-alice', password: 'whatever-123' } },
  { method: 'POST', path: '/users', body: { username: 'check-mallory', password: 'whatever-123', isStaff: true } },
  { method: 'POST', path: '/users', body: { username: 'check-mallory', password: 'whatever-123', name: 'x'.repeat(101) } },
  { method: 'POST', path: '/login', body: { username: 'check-alice', password: 'wrong-password' } },
  { method: 'POST', path: '/login', body: { username: 'check-alice', password: pw.alice } },
  { method: 'POST', path: '/login', body: { username: 'check-bob', password: pw.bob } },
  { method: 'POST', path: '/login', body: creds.staff },
]);
check('sign up alice', r[0], { status: 201, test: (b) => b.objectId && b.sessionToken });
check('sign up bob', r[1], { status: 201, test: (b) => b.objectId && b.sessionToken });
check('sign up with a taken username', r[2], { status: 400, code: 202 });
check('sign up with an extra field (isStaff)', r[3], { code: 119 });
check('sign up with a 101-character name', r[4], { status: 400, code: 142 });
check('login with a wrong password', r[5], { status: 404, code: 101 });
check('login alice', r[6], { status: 200, test: (b) => b.sessionToken && b.name === 'Alice Check' });
check('login bob', r[7], { status: 200, test: (b) => b.sessionToken });
check('login staff', r[8], { status: 200, test: (b) => b.sessionToken });
const alice = { id: r[6].body.objectId, token: r[6].body.sessionToken };
const bob = { id: r[7].body.objectId, token: r[7].body.sessionToken };
const staff = { id: r[8].body.objectId, token: r[8].body.sessionToken };
if (!alice.token || !bob.token || !staff.token) { console.log('cannot continue without three sessions'); process.exit(1); }

console.log('\n# 3. staff role (master: setStaff)');
r = client([fn('me', {}, staff.token), fn('setStaff', { username: 'check-alice', staff: true }, alice.token), fn('clientProbe', { requests: [] }, alice.token)]);
const staffWasStaff = r[0].body.result && r[0].body.result.isStaff;
console.log(`(staff account is ${staffWasStaff ? 'already' : 'not yet'} in the role)`);
check('customer calls setStaff', r[1], { status: 400, code: 119 });
check('customer calls clientProbe', r[2], { status: 400, code: 119 });
r = master([{ method: 'POST', url: '/functions/setStaff', body: { username: 'staff', staff: true } }]);
check('master setStaff(staff, true)', r[0], { status: 200, test: (b) => b.isStaff === true });
r = client([fn('me', {}, staff.token), fn('me', {}, alice.token)], 'js');
check('staff me (JS key)', r[0], { status: 200, test: (b) => b.isStaff === true && b.username === 'staff' });
check('alice me (JS key)', r[1], { status: 200, test: (b) => b.isStaff === false && b.email === 'check-alice@example.com' });

console.log('\n# 4. customers open tickets (client)');
r = client([
  fn('createTicket', { subject: '  Printer is on fire  ', description: 'Smoke from tray 2.', priority: 'urgent' }, alice.token),
  fn('createTicket', { subject: 'Invoice question', description: 'Why two charges?' }, bob.token),
  fn('createTicket', { description: 'no subject' }, alice.token),
  fn('createTicket', { subject: 'x', description: 'y', priority: 'asap' }, alice.token),
  fn('createTicket', { subject: 'x'.repeat(201), description: 'y' }, alice.token),
  fn('createTicket', { subject: 'x', description: '   ' }, alice.token),
  fn('createTicket', { subject: 'Hijack', description: 'y', customer: { __type: 'Pointer', className: '_User', objectId: bob.id }, status: 'closed' }, alice.token),
]);
check('alice createTicket', r[0], { status: 200, test: (b) => b.id && b.subject === 'Printer is on fire' && b.priority === 'urgent' && b.status === 'open' && b.customer.id === alice.id });
check('bob createTicket (default priority)', r[1], { status: 200, test: (b) => b.id && b.priority === 'normal' && b.customer.id === bob.id });
check('createTicket without subject', r[2], { status: 400, code: 142 });
check('createTicket with priority "asap"', r[3], { status: 400, code: 142 });
check('createTicket with a 201-character subject', r[4], { status: 400, code: 142 });
check('createTicket with a blank description', r[5], { status: 400, code: 142 });
check('createTicket ignores customer/status sent by the client', r[6], { status: 200, test: (b) => b.customer.id === alice.id && b.status === 'open' });
const tA = r[0].body.result.id;
const tB = r[1].body.result.id;
const tA2 = r[6].body.result.id;

console.log('\n# 5. a customer never sees another customer\'s tickets (client)');
r = client([
  fn('listTickets', {}, alice.token),
  fn('listTickets', {}, bob.token),
  fn('listTickets', { customerId: alice.id }, bob.token),
  fn('getTicket', { ticketId: tA }, bob.token),
  fn('addReply', { ticketId: tA, body: 'let me in' }, bob.token),
  fn('closeTicket', { ticketId: tA }, bob.token),
  fn('closeTicket', { ticketId: tA }, alice.token),
  fn('reopenTicket', { ticketId: tA }, alice.token),
  fn('getTicket', { ticketId: 'doesNotExist1' }, bob.token),
  fn('getTicket', { ticketId: { $ne: 'x' } }, bob.token),
  fn('getTicket', { ticketId: tA }, alice.token),
]);
check('alice listTickets: only her two', r[0], { status: 200, test: (b) => b.total === 2 && b.tickets.length === 2 && b.tickets.every((t) => t.customer.id === alice.id) });
check('bob listTickets: only his one', r[1], { status: 200, test: (b) => b.total === 1 && b.tickets.length === 1 && b.tickets[0].id === tB });
check('bob listTickets with customerId=alice: still only his', r[2], { status: 200, test: (b) => b.total === 1 && b.tickets[0].id === tB });
check("bob getTicket(alice's ticket)", r[3], { status: 404, code: 101 });
check("bob addReply(alice's ticket)", r[4], { status: 404, code: 101 });
check("bob closeTicket(alice's ticket)", r[5], { status: 400, code: 119 });
check('alice closeTicket(own ticket)', r[6], { status: 400, code: 119 });
check('alice reopenTicket(own ticket)', r[7], { status: 400, code: 119 });
check('getTicket(unknown id) looks the same as a foreign ticket', r[8], { status: 404, code: 101, test: () => JSON.stringify(r[8].body) === JSON.stringify(r[3].body) });
check('getTicket with a query object as id', r[9], { status: 400, code: 142 });
check('alice getTicket(own ticket)', r[10], { status: 200, test: (b) => b.ticket.id === tA && b.replies.length === 0 });

console.log('\n# 6. direct class access with a customer session (client)');
const roleId = master([{ method: 'GET', url: `/roles?where=${q({ name: 'staff' })}` }])[0].body.results[0].objectId;
r = client([
  { method: 'GET', path: '/classes/Ticket', sessionToken: bob.token },
  { method: 'GET', path: `/classes/Ticket/${tA}`, sessionToken: bob.token },
  { method: 'GET', path: `/classes/Ticket/${tB}`, sessionToken: bob.token },
  { method: 'GET', path: '/classes/Reply', sessionToken: bob.token },
  { method: 'POST', path: '/classes/Ticket', sessionToken: bob.token, body: { subject: 'x', description: 'y', lastActivityAt: { __type: 'Date', iso: '2026-01-01T00:00:00.000Z' }, customer: { __type: 'Pointer', className: '_User', objectId: bob.id } } },
  { method: 'PUT', path: `/classes/Ticket/${tB}`, sessionToken: bob.token, body: { status: 'closed' } },
  { method: 'DELETE', path: `/classes/Ticket/${tB}`, sessionToken: bob.token },
  { method: 'POST', path: '/classes/Reply', sessionToken: bob.token, body: { body: 'x', ticket: { __type: 'Pointer', className: 'Ticket', objectId: tA }, author: { __type: 'Pointer', className: '_User', objectId: bob.id } } },
  { method: 'GET', path: '/users', sessionToken: bob.token },
  { method: 'GET', path: `/users/${alice.id}`, sessionToken: bob.token },
  { method: 'PUT', path: `/users/${alice.id}`, sessionToken: bob.token, body: { name: 'pwned' } },
  { method: 'GET', path: '/roles', sessionToken: bob.token },
  { method: 'PUT', path: `/roles/${roleId}`, sessionToken: bob.token, body: { users: { __op: 'AddRelation', objects: [{ __type: 'Pointer', className: '_User', objectId: bob.id }] } } },
  { method: 'POST', path: '/roles', sessionToken: bob.token, body: { name: 'staff2', ACL: { '*': { read: true } } } },
  { method: 'GET', path: '/aggregate/Ticket', sessionToken: bob.token },
  { method: 'GET', path: '/schemas', sessionToken: bob.token },
  { method: 'GET', path: '/users/me', sessionToken: bob.token },
  { method: 'PUT', path: `/users/${bob.id}`, sessionToken: bob.token, body: { name: 'Bob Check' } },
  { method: 'PUT', path: `/users/${bob.id}`, sessionToken: bob.token, body: { isStaff: true } },
  fn('me', {}, bob.token),
  { method: 'GET', path: `/users/${bob.id}`, sessionToken: bob.token },
  { method: 'PUT', path: `/users/${bob.id}`, sessionToken: bob.token, body: { ACL: { '*': { read: true, write: true } } } },
  { method: 'GET', path: `/users/${alice.id}` },
  { method: 'GET', path: '/sessions', sessionToken: bob.token },
  { method: 'GET', path: '/sessions' },
  { method: 'POST', path: '/sessions', sessionToken: bob.token, body: {} },
]);
check('GET /classes/Ticket', r[0], { code: 119 });
check("GET /classes/Ticket/<alice's>", r[1], { code: 119 });
check('GET /classes/Ticket/<own> (even own rows go through the API)', r[2], { code: 119 });
check('GET /classes/Reply', r[3], { code: 119 });
check('POST /classes/Ticket', r[4], { code: 119 });
check('PUT /classes/Ticket/<own> status=closed', r[5], { code: 119 });
check('DELETE /classes/Ticket/<own>', r[6], { code: 119 });
check("POST /classes/Reply on alice's ticket", r[7], { code: 119 });
check('GET /users (list users)', r[8], { code: 119 });
check('GET /users/<alice>', r[9], { status: 404, code: 101 });
check('PUT /users/<alice>', r[10], { test: (b) => [101, 119, 206].includes(b.code) });
check('GET /roles', r[11], { code: 119 });
check('PUT /roles/<staff> add myself', r[12], { code: 119 });
check('POST /roles', r[13], { code: 119 });
check('GET /aggregate/Ticket', r[14], { status: 403 });
check('GET /schemas', r[15], { status: 403 });
check('GET /users/me (own profile)', r[16], { status: 200, test: (b) => b.objectId === bob.id });
check('PUT /users/<self> name', r[17], { status: 200 });
check('PUT /users/<self> isStaff=true (unknown field)', r[18], { code: 119 });
check('bob is still not staff', r[19], { status: 200, test: (b) => b.isStaff === false && b.name === 'Bob Check' });
check('GET /users/<self>', r[20], { status: 200, test: (b) => b.objectId === bob.id });
check('PUT /users/<self> ACL=public', r[21], { status: 400, code: 119 });
check('anonymous GET /users/<alice>', r[22], { test: (b) => [101, 119].includes(b.code) && !b.objectId });
check('GET /sessions: only my own session(s)', r[23], { status: 200, test: (b) => b.results.length >= 1 && b.results.every((x) => x.user.objectId === bob.id) });
check('anonymous GET /sessions', r[24], { test: (b) => b.code !== undefined && !b.results });
check('POST /sessions (clients do not mint sessions)', r[25], { test: (b) => b.code !== undefined && !b.sessionToken });

console.log('\n# 7. replies and staff (client)');
r = client([
  fn('addReply', { ticketId: tA, body: '  It is still burning.  ' }, alice.token),
  fn('addReply', { ticketId: tA, body: '' }, alice.token),
  fn('listTickets', {}, staff.token),
  fn('listTickets', { priority: 'urgent' }, staff.token),
  fn('listTickets', { customerId: bob.id }, staff.token),
  fn('listTickets', { limit: 1, skip: 1 }, staff.token),
  fn('listTickets', { limit: 0 }, staff.token),
  fn('listTickets', { status: 'pending' }, staff.token),
  fn('getTicket', { ticketId: tA }, staff.token),
  fn('addReply', { ticketId: tA, body: 'Unplug it. Technician on the way.' }, staff.token),
  fn('closeTicket', { ticketId: tA }, staff.token),
  fn('closeTicket', { ticketId: tA }, staff.token),
  fn('getTicket', { ticketId: tA }, alice.token),
  fn('addReply', { ticketId: tA, body: 'thanks' }, alice.token),
  fn('listTickets', { status: 'closed' }, alice.token),
  fn('listTickets', { status: 'open' }, alice.token),
  fn('reopenTicket', { ticketId: tA }, staff.token),
  fn('addReply', { ticketId: tA, body: 'thanks' }, alice.token),
  fn('getTicket', { ticketId: tA, replyLimit: 1, replySkip: 2 }, alice.token),
  fn('listTickets', {}, staff.token),
]);
check('alice addReply(own ticket)', r[0], { status: 200, test: (b) => b.body === 'It is still burning.' && b.authorIsStaff === false && b.author.id === alice.id });
check('addReply with an empty body', r[1], { status: 400, code: 142 });
check('staff listTickets: all three, with customer details', r[2], { status: 200, test: (b) => b.total === 3 && b.tickets.length === 3 && b.tickets.some((t) => t.customer.username === 'check-alice') && b.tickets.some((t) => t.customer.username === 'check-bob') });
check('staff listTickets priority=urgent', r[3], { status: 200, test: (b) => b.total === 1 && b.tickets[0].id === tA });
check('staff listTickets customerId=bob', r[4], { status: 200, test: (b) => b.total === 1 && b.tickets[0].id === tB });
check('staff listTickets limit=1 skip=1', r[5], { status: 200, test: (b) => b.total === 3 && b.tickets.length === 1 });
check('listTickets limit=0', r[6], { status: 400, code: 142 });
check('listTickets status=pending', r[7], { status: 400, code: 142 });
check("staff getTicket(alice's ticket)", r[8], { status: 200, test: (b) => b.ticket.id === tA && b.replies.length === 1 && b.ticket.replyCount === 1 });
check('staff addReply', r[9], { status: 200, test: (b) => b.authorIsStaff === true });
check('staff closeTicket', r[10], { status: 200, test: (b) => b.status === 'closed' && b.closedAt });
check('staff closeTicket again (no change)', r[11], { status: 200, test: (b) => b.status === 'closed' && b.closedAt === r[10].body.result.closedAt });
check('alice sees the staff reply and the closed status; staff shown by name only', r[12], {
  status: 200,
  test: (b) => b.ticket.status === 'closed' && b.replies.length === 2 && b.replies[1].authorIsStaff === true
    && b.replies[1].author.name === 'Help Desk Staff' && b.replies[1].author.username === undefined && b.replies[1].author.email === undefined,
});
check('alice addReply on a closed ticket', r[13], { status: 400, code: 119 });
check('alice listTickets status=closed', r[14], { status: 200, test: (b) => b.total === 1 && b.tickets[0].id === tA });
check('alice listTickets status=open', r[15], { status: 200, test: (b) => b.total === 1 && b.tickets[0].id === tA2 });
check('staff reopenTicket', r[16], { status: 200, test: (b) => b.status === 'open' && b.closedAt === null });
check('alice addReply after reopen', r[17], { status: 200 });
check('getTicket replyLimit=1 replySkip=2', r[18], { status: 200, test: (b) => b.replies.length === 1 && b.replies[0].body === 'thanks' && b.ticket.replyCount === 3 });
check('most recently active ticket is listed first', r[19], { status: 200, test: (b) => b.tickets[0].id === tA });

console.log('\n# 8. what is stored (master)');
r = master([
  { method: 'GET', url: `/classes/Ticket/${tA}` },
  { method: 'GET', url: `/classes/Reply?where=${q({ ticket: { __type: 'Pointer', className: 'Ticket', objectId: tA } })}` },
  { method: 'GET', url: `/users/${alice.id}` },
]);
const wantACL = JSON.stringify({ [alice.id]: { read: true }, 'role:staff': { read: true } });
const sameACL = (acl) => JSON.stringify(Object.fromEntries(Object.entries(acl).sort())) === JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(wantACL)).sort()));
check('ticket row ACL: owner read + role:staff read, no write', r[0], { status: 200, test: (b) => sameACL(b.ACL) });
check('reply row ACLs: same', r[1], { status: 200, test: (b) => b.results.length === 3 && b.results.every((x) => sameACL(x.ACL)) });
check('user row ACL: private to the user, although sign-up asked for a public ACL', r[2], { status: 200, test: (b) => JSON.stringify(b.ACL) === JSON.stringify({ [alice.id]: { read: true, write: true } }) });

console.log('\n# 9. client class creation, logout (client)');
r = client([
  { method: 'POST', path: '/classes/CheckJunk', sessionToken: bob.token, body: { a: 1 } },
  { method: 'POST', path: '/classes/CheckJunkAnon', body: { a: 1 } },
  { method: 'POST', path: '/logout', sessionToken: bob.token, body: {} },
  fn('listTickets', {}, bob.token),
  { method: 'POST', path: '/logout', sessionToken: staff.token, body: {} },
  { method: 'POST', path: '/logout', sessionToken: alice.token, body: {} },
]);
check('a signed-in client cannot create a brand-new class', r[0], { code: 119 });
check('an anonymous client cannot create a brand-new class', r[1], { code: 119 });
check('logout', r[2], { status: 200 });
check('the session token is dead after logout', r[3], { status: 400, code: 209 });
for (const [i, name] of [[0, 'CheckJunk'], [1, 'CheckJunkAnon']]) {
  if (r[i].status !== 201) continue;
  const d = master([{ method: 'DELETE', url: `/classes/${name}/${r[i].body.objectId}` }, { method: 'DELETE', url: `/schemas/${name}` }]);
  console.log(`removed the ${name} class the client was able to create: ${d.map((x) => x.status).join(' ')}`);
}

console.log('\n# 10. clean up');
console.log(`removed ${cleanup()} object(s)`);
delete creds['check-alice'];
delete creds['check-bob'];
writeFileSync(CRED, JSON.stringify(creds, null, 2) + '\n', { mode: 0o600 });
r = master([
  { method: 'GET', url: '/classes/Ticket?count=1&limit=0' },
  { method: 'GET', url: '/classes/Reply?count=1&limit=0' },
  { method: 'GET', url: '/users?keys=username' },
]);
console.log(`left on the app: ${r[0].body.count} ticket(s), ${r[1].body.count} reply(ies), users: ${r[2].body.results.map((u) => u.username).join(', ')}`);

console.log(`\n${passed} passed, ${failed} failed  (${toolCalls} call_parse_server_rest_api calls)`);
process.exit(failed ? 1 : 0);
