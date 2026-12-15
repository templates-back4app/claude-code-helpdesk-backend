// Reads the MCP tool's JSON answer on stdin and prints "status body" per response,
// with session tokens masked.
let s = '';
process.stdin.on('data', (d) => (s += d)).on('end', () => {
  let j;
  try { j = JSON.parse(s); } catch { console.log(s.slice(0, 2000).replace(/r:[a-f0-9]{20,}/g, 'r:<token>')); return; }
  for (const r of j.responses || [j]) {
    console.log(r.status, JSON.stringify(r.body).replace(/r:[a-f0-9]{20,}/g, 'r:<token>'));
  }
});
