'use strict';

/*
 * Help desk backend — Cloud Code (Parse Server on Back4app).
 *
 * The Ticket and Reply classes are closed to clients (class-level permissions
 * allow nothing without the master key). Every read and write goes through the
 * functions below, which decide what the caller may see from the session user:
 *   - customer: only tickets whose `customer` is the caller
 *   - staff (member of the `staff` role): every ticket
 *
 * Error codes returned to the client:
 *   209  not signed in / session expired
 *   119  signed in but not allowed (e.g. a customer calling closeTicket)
 *   101  ticket not found — also returned for another customer's ticket,
 *        so a customer cannot tell whether a ticket id exists
 *   142  invalid input (message says which field)
 */

const STAFF_ROLE = 'staff';
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const STATUSES = ['open', 'closed'];
const MAX = { subject: 200, description: 10000, body: 10000, name: 100 };
const MK = { useMasterKey: true };

// ---------- helpers ----------

function fail(code, message) {
  throw new Parse.Error(code, message);
}

function requireUser(request) {
  if (!request.user) fail(Parse.Error.INVALID_SESSION_TOKEN, 'Sign in first.');
  return request.user;
}

async function isStaff(user) {
  const q = new Parse.Query(Parse.Role);
  q.equalTo('name', STAFF_ROLE);
  q.equalTo('users', user);
  return (await q.count(MK)) > 0;
}

async function requireStaff(request) {
  const user = requireUser(request);
  if (!(await isStaff(user))) fail(Parse.Error.OPERATION_FORBIDDEN, 'Staff only.');
  return user;
}

function text(value, field, max) {
  if (typeof value !== 'string' || !value.trim()) fail(Parse.Error.VALIDATION_ERROR, `${field} is required.`);
  const v = value.trim();
  if (v.length > max) fail(Parse.Error.VALIDATION_ERROR, `${field} must be at most ${max} characters.`);
  return v;
}

function oneOf(value, field, allowed, fallback) {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    fail(Parse.Error.VALIDATION_ERROR, `${field} is required.`);
  }
  if (!allowed.includes(value)) {
    fail(Parse.Error.VALIDATION_ERROR, `${field} must be one of: ${allowed.join(', ')}.`);
  }
  return value;
}

function int(value, field, fallback, min, max) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(Parse.Error.VALIDATION_ERROR, `${field} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function id(value, field) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(value)) {
    fail(Parse.Error.VALIDATION_ERROR, `${field} is required.`);
  }
  return value;
}

function iso(date) {
  return date instanceof Date ? date.toISOString() : null;
}

// What one user is allowed to learn about another.
// Staff see who the customer is; a customer sees staff only by display name.
function person(user, viewerIsStaff, viewerId) {
  if (!user) return null;
  const name = user.get('name') || null;
  if (viewerIsStaff || user.id === viewerId) {
    return { id: user.id, name: name || user.get('username'), username: user.get('username'), email: user.get('email') || null };
  }
  return { id: user.id, name: name || 'Support' };
}

function ticketJSON(ticket, viewerIsStaff, viewerId) {
  return {
    id: ticket.id,
    subject: ticket.get('subject'),
    description: ticket.get('description'),
    priority: ticket.get('priority'),
    status: ticket.get('status'),
    customer: person(ticket.get('customer'), viewerIsStaff, viewerId),
    replyCount: ticket.get('replyCount') || 0,
    lastReplyAt: iso(ticket.get('lastReplyAt')),
    lastActivityAt: iso(ticket.get('lastActivityAt')),
    closedAt: iso(ticket.get('closedAt')),
    createdAt: iso(ticket.createdAt),
    updatedAt: iso(ticket.updatedAt),
  };
}

function replyJSON(reply, viewerIsStaff, viewerId) {
  return {
    id: reply.id,
    ticketId: reply.get('ticket').id,
    body: reply.get('body'),
    author: person(reply.get('author'), viewerIsStaff, viewerId),
    authorIsStaff: reply.get('authorIsStaff') === true,
    createdAt: iso(reply.createdAt),
  };
}

// Rows carry an ACL as a second lock behind the closed class-level permissions:
// readable by the owning customer and by the staff role, writable by nobody.
function rowACL(customer) {
  const acl = new Parse.ACL();
  acl.setReadAccess(customer.id, true);
  acl.setRoleReadAccess(STAFF_ROLE, true);
  return acl;
}

// The ownership rule lives in the query itself: a customer's lookup is
// constrained to `customer == caller`, so another customer's ticket is
// simply never loaded.
async function loadTicket(ticketId, user, staff) {
  const q = new Parse.Query('Ticket');
  q.equalTo('objectId', id(ticketId, 'ticketId'));
  if (!staff) q.equalTo('customer', user);
  q.include('customer');
  const ticket = await q.first(MK);
  if (!ticket) fail(Parse.Error.OBJECT_NOT_FOUND, 'Ticket not found.');
  return ticket;
}

// ---------- functions (the API) ----------

Parse.Cloud.define('me', async (request) => {
  const user = requireUser(request);
  await user.fetch(MK);
  return {
    id: user.id,
    username: user.get('username'),
    email: user.get('email') || null,
    name: user.get('name') || null,
    isStaff: await isStaff(user),
  };
});

Parse.Cloud.define('createTicket', async (request) => {
  const user = requireUser(request);
  const p = request.params;
  const ticket = new Parse.Object('Ticket');
  ticket.set('subject', text(p.subject, 'subject', MAX.subject));
  ticket.set('description', text(p.description, 'description', MAX.description));
  ticket.set('priority', oneOf(p.priority, 'priority', PRIORITIES, 'normal'));
  ticket.set('status', 'open');
  ticket.set('customer', user);
  ticket.set('replyCount', 0);
  ticket.set('lastActivityAt', new Date());
  ticket.setACL(rowACL(user));
  await ticket.save(null, MK);
  await user.fetch(MK);
  ticket.set('customer', user);
  return ticketJSON(ticket, await isStaff(user), user.id);
});

Parse.Cloud.define('listTickets', async (request) => {
  const user = requireUser(request);
  const staff = await isStaff(user);
  const p = request.params;
  const limit = int(p.limit, 'limit', 20, 1, 100);
  const skip = int(p.skip, 'skip', 0, 0, 100000);

  const status = p.status === undefined ? undefined : oneOf(p.status, 'status', STATUSES);
  const priority = p.priority === undefined ? undefined : oneOf(p.priority, 'priority', PRIORITIES);
  const customerId = staff && p.customerId !== undefined ? id(p.customerId, 'customerId') : undefined;
  const filtered = () => {
    const q = new Parse.Query('Ticket');
    if (!staff) q.equalTo('customer', user);
    if (status) q.equalTo('status', status);
    if (priority) q.equalTo('priority', priority);
    if (customerId) q.equalTo('customer', Parse.User.createWithoutData(customerId));
    return q;
  };

  const [rows, total] = await Promise.all([
    filtered().include('customer').descending('lastActivityAt').limit(limit).skip(skip).find(MK),
    filtered().count(MK),
  ]);
  return { tickets: rows.map((t) => ticketJSON(t, staff, user.id)), total, limit, skip };
});

Parse.Cloud.define('getTicket', async (request) => {
  const user = requireUser(request);
  const staff = await isStaff(user);
  const p = request.params;
  const ticket = await loadTicket(p.ticketId, user, staff);
  const limit = int(p.replyLimit, 'replyLimit', 100, 1, 500);
  const skip = int(p.replySkip, 'replySkip', 0, 0, 100000);

  const q = new Parse.Query('Reply');
  q.equalTo('ticket', ticket);
  q.include('author');
  q.ascending('createdAt');
  q.limit(limit);
  q.skip(skip);
  const replies = await q.find(MK);
  return {
    ticket: ticketJSON(ticket, staff, user.id),
    replies: replies.map((r) => replyJSON(r, staff, user.id)),
  };
});

Parse.Cloud.define('addReply', async (request) => {
  const user = requireUser(request);
  const staff = await isStaff(user);
  const p = request.params;
  const ticket = await loadTicket(p.ticketId, user, staff);
  const body = text(p.body, 'body', MAX.body);
  if (ticket.get('status') === 'closed') {
    fail(Parse.Error.OPERATION_FORBIDDEN, 'This ticket is closed.');
  }

  const reply = new Parse.Object('Reply');
  reply.set('ticket', ticket);
  reply.set('author', user);
  reply.set('body', body);
  reply.set('authorIsStaff', staff);
  reply.setACL(rowACL(ticket.get('customer')));
  await reply.save(null, MK);

  ticket.increment('replyCount');
  ticket.set('lastReplyAt', reply.createdAt);
  ticket.set('lastActivityAt', reply.createdAt);
  await ticket.save(null, MK);

  await user.fetch(MK);
  reply.set('author', user);
  return replyJSON(reply, staff, user.id);
});

async function setStatus(request, status) {
  const user = await requireStaff(request);
  const ticket = await loadTicket(request.params.ticketId, user, true);
  if (ticket.get('status') !== status) {
    ticket.set('status', status);
    ticket.set('lastActivityAt', new Date());
    if (status === 'closed') {
      ticket.set('closedAt', new Date());
      ticket.set('closedBy', user);
    } else {
      ticket.unset('closedAt');
      ticket.unset('closedBy');
    }
    await ticket.save(null, MK);
  }
  return ticketJSON(ticket, true, user.id);
}

Parse.Cloud.define('closeTicket', (request) => setStatus(request, 'closed'));
Parse.Cloud.define('reopenTicket', (request) => setStatus(request, 'open'));

// Owner-only (master key): add a signed-up user to the staff role, or remove them.
// There is deliberately no way to do this with a user session.
Parse.Cloud.define('setStaff', async (request) => {
  if (!request.master) fail(Parse.Error.OPERATION_FORBIDDEN, 'Master key required.');
  const p = request.params;
  if (typeof p.username !== 'string' || !p.username) fail(Parse.Error.VALIDATION_ERROR, 'username is required.');
  if (typeof p.staff !== 'boolean') fail(Parse.Error.VALIDATION_ERROR, 'staff must be true or false.');
  const user = await new Parse.Query(Parse.User).equalTo('username', p.username).first(MK);
  if (!user) fail(Parse.Error.OBJECT_NOT_FOUND, 'User not found.');
  const role = await new Parse.Query(Parse.Role).equalTo('name', STAFF_ROLE).first(MK);
  if (!role) fail(Parse.Error.OBJECT_NOT_FOUND, 'The staff role does not exist.');
  if (p.staff) role.getUsers().add(user);
  else role.getUsers().remove(user);
  await role.save(null, MK);
  return { id: user.id, username: user.get('username'), isStaff: await isStaff(user) };
});

// ---------- hooks ----------

// Second lock: even if someone later opens the class-level permissions,
// tickets and replies can only be written by the functions above.
for (const className of ['Ticket', 'Reply']) {
  Parse.Cloud.beforeSave(className, (request) => {
    if (!request.master) fail(Parse.Error.OPERATION_FORBIDDEN, `${className} is written through the API functions only.`);
  });
  Parse.Cloud.beforeDelete(className, (request) => {
    if (!request.master) fail(Parse.Error.OPERATION_FORBIDDEN, `${className} cannot be deleted by clients.`);
  });
}

Parse.Cloud.beforeSave(Parse.User, (request) => {
  const user = request.object;
  const name = user.get('name');
  if (name !== undefined && name !== null) {
    if (typeof name !== 'string' || name.trim().length > MAX.name) {
      fail(Parse.Error.VALIDATION_ERROR, `name must be text of at most ${MAX.name} characters.`);
    }
    user.set('name', name.trim());
  }
  if (!request.original) {
    // Parse would give a new user a publicly readable row (or whatever ACL the
    // client sent). Start it locked instead; afterSave hands it to its owner.
    user.setACL(new Parse.ACL());
  } else if (!request.master && user.dirty('ACL')) {
    fail(Parse.Error.OPERATION_FORBIDDEN, 'The ACL of a user cannot be changed.');
  }
});

// A user row is readable and writable by that user only.
Parse.Cloud.afterSave(Parse.User, async (request) => {
  if (request.original) return;
  const user = request.object;
  user.setACL(new Parse.ACL(user));
  await user.save(null, MK);
});
