// A fake Tide study API for web/tests/tide.js, so tests never reach the real Tide.
//   node web/tests/fake-tide.mjs 47999
// It answers like Tide's (Bearer token "test-token"): GET /v1/health and GET /v1/now. The test sets
// what /v1/now says with POST /__now {now: {...} | null} or {missing: true} (then /v1/now is a 404, as
// on a Tide without the endpoint). GET /__log lists every request it saw, so the test can check Things
// only ever read.
import { createServer } from 'node:http'

const port = Number(process.argv[2] || 47999)
let now = null
let missing = false
const seen = []

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' })
  res.end(status === 204 ? undefined : JSON.stringify(body))
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (req.method === 'OPTIONS') return send(res, 204, null)
  if (url.pathname === '/__now' && req.method === 'POST') {
    let text = ''
    for await (const c of req) text += c
    const b = JSON.parse(text || '{}')
    now = b.now ?? null
    missing = !!b.missing
    return send(res, 200, { ok: true })
  }
  if (url.pathname === '/__log') return send(res, 200, seen)
  seen.push({ method: req.method, path: url.pathname, auth: req.headers.authorization === 'Bearer test-token' })
  if (url.pathname === '/v1/health') return send(res, 200, { ok: true, app: 'Tide (fake)' })
  if (req.headers.authorization !== 'Bearer test-token') return send(res, 401, { error: 'token' })
  if (req.method !== 'GET') return send(res, 405, { error: 'read only' })
  if (url.pathname === '/v1/now') return missing ? send(res, 404, { error: 'No such endpoint.' }) : send(res, 200, now)
  send(res, 404, { error: 'No such endpoint.' })
}).listen(port, '127.0.0.1', () => console.log(`fake Tide on ${port}`))
