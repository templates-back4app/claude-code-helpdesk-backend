'use strict';
/*
 * TEST HARNESS — not part of the production deploy.
 *
 * The Back4app MCP server sends the master key with every REST request, and
 * Parse Server ignores the session token when the master key is present, so
 * nothing called through it can prove what a real client is allowed to do.
 * This function closes that gap: called with the master key, it sends plain
 * HTTPS requests from Back4app to the app's public API exactly as a browser
 * would (application id + client key + optional session token, never the
 * master key) and returns each status and body.
 */
const https = require('https');

const HOST = 'parseapi.back4app.com';
const KEY_HEADERS = { rest: 'X-Parse-REST-API-Key', js: 'X-Parse-JavaScript-Key' };

function send(r, key) {
  return new Promise((resolve) => {
    // The body arrives as a JSON string: Parse decodes function parameters, so a
    // Pointer or Date sent as an object would reach the API in a different shape.
    const data = typeof r.body === 'string' ? r.body : null;
    const headers = { 'X-Parse-Application-Id': Parse.applicationId, 'Content-Type': 'application/json' };
    if (key && KEY_HEADERS[key.type]) headers[KEY_HEADERS[key.type]] = key.value;
    if (r.sessionToken) headers['X-Parse-Session-Token'] = r.sessionToken;
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    const req = https.request({ host: HOST, path: r.path, method: r.method, headers, timeout: 20000 }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        let body;
        try { body = JSON.parse(text); } catch (e) { body = text.slice(0, 500); }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, body: String(e) }));
    if (data) req.write(data);
    req.end();
  });
}

Parse.Cloud.define('clientProbe', async (request) => {
  if (!request.master) throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Master key required.');
  const { key, requests } = request.params;
  if (!Array.isArray(requests) || requests.length > 50) throw new Parse.Error(Parse.Error.VALIDATION_ERROR, 'requests must be an array of at most 50.');
  const out = [];
  for (const r of requests) {
    if (typeof r.path !== 'string' || !r.path.startsWith('/') || typeof r.method !== 'string') {
      out.push({ status: 0, body: 'bad request spec' });
      continue;
    }
    out.push(await send(r, key));
  }
  return out;
});
