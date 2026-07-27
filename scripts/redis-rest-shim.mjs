/**
 * A tiny in-memory Upstash-REST-compatible shim (phase 13c CI aid).
 *
 * There is no real Upstash account (the hard rules keep the cache on its honest UNCONFIGURED
 * default), but the Home performance budget must be measured against the WARM homepage — the one
 * with all eight modules, not the cold shell — so CI needs a last-good cache to point at. This
 * speaks the exact protocol `adapters/upstash/client.ts` uses: POST a JSON command array
 * (`["SET", key, value]` / `["GET", key]` / `["DEL", key]`), Bearer token ignored, response
 * `{ "result": ... }`. In-memory only, one process; `pnpm sanity:seed` warms it and the app reads
 * it. It is a MEASUREMENT harness, never a production dependency, and stores only editorial words
 * (never commerce — DM-10).
 *
 *   node scripts/redis-rest-shim.mjs   # listens on 127.0.0.1:8790
 */
import { createServer } from 'node:http';

const store = new Map();
// Fixed port — the reader (adapters/upstash) and the CI job both address 127.0.0.1:8790. Env is
// read in exactly one file (canon §8), so this measurement harness hardcodes it rather than reach
// for process.env.
const PORT = 8790;

function run(cmd) {
  if (!Array.isArray(cmd) || cmd.length === 0) return { error: 'empty command' };
  switch (String(cmd[0]).toUpperCase()) {
    case 'GET':
      return { result: store.has(cmd[1]) ? store.get(cmd[1]) : null };
    case 'SET':
      store.set(cmd[1], String(cmd[2]));
      return { result: 'OK' };
    case 'DEL': {
      let n = 0;
      for (let i = 1; i < cmd.length; i += 1) if (store.delete(cmd[i])) n += 1;
      return { result: n };
    }
    case 'INCR': {
      const v = (Number(store.get(cmd[1])) || 0) + 1;
      store.set(cmd[1], String(v));
      return { result: v };
    }
    case 'EXPIRE':
    case 'PEXPIRE':
      return { result: 1 };
    default:
      return { result: null };
  }
}

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    try {
      const parsed = JSON.parse(body || '[]');
      res.end(JSON.stringify(Array.isArray(parsed[0]) ? parsed.map(run) : run(parsed)));
    } catch (e) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: String(e) }));
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`redis-rest-shim listening on 127.0.0.1:${PORT}`));
