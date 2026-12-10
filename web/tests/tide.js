// Tide ↔ Things 4, Things' half: study blocks open in Tide from the Calendar, Home says what Tide is
// studying now (and hides it when Tide is studying nothing, or doesn't answer), and Things keeps its own
// append-only sync log of what it received from Tide and what was ticked. Never reaches the real Tide or
// Dee: __thingsDryRun records Tide opens and answers Dee's plan from __thingsPlan, and the app reads a
// fake Tide (web/tests/fake-tide.mjs).
// node web/tests/fake-tide.mjs 47999 &
// THINGS4_TIDE_API=http://127.0.0.1:47999/v1 THINGS4_TIDE_TOKEN=test-token THINGS4_FAKE_EVENTS=tide \
//   THINGS4_DB=<new file> THINGS4_API_PORT=<free port> THINGS4_WEB_URL=file://…/web/dist/index.html Things4 --webtest web/tests/tide.js
// THINGS4_SNAP_DIR=<dir> saves screenshots of Home and the Calendar there.
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) failures++ }
  const api = (m, p, b) => window.__thingsAPI(m, p, b)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const text = sel => document.querySelector(sel)?.textContent ?? ''
  const tide = 'http://127.0.0.1:47999'
  const setNow = body => fetch(`${tide}/__now`, { method: 'POST', body: JSON.stringify(body) })
  const snapDir = window.__thingsSnapDir
  const snap = async name => { if (snapDir) { native({ native: 'snap', path: `${snapDir}/${name}.png` }); await sleep(800) } }
  try {
    window.__thingsDryRun = true
    window.__thingsOpened = []
    const pad = n => String(n).padStart(2, '0')
    const d = new Date()
    const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const at = (h, m) => `${pad(h)}:${pad(m)}`
    const learnLink = 'tide://agenda?item=l-9f8e7d&block=b-12'
    // Dee's plan as the engine sends it: an accepted study block with its link, a proposed one whose Tide
    // link is only in its note (as on the calendar), and a block that isn't study.
    window.__thingsPlan = {
      [today]: { id: 'p-1', blocks: [
        { id: 'b-12', day: today, kind: 'study', title: 'Tide Learn · Recursion', start: at(8, 0), end: at(8, 50), reason: 'Tide’s order, in your peak hours', state: 'accepted', link: learnLink },
        { id: 'b-13', day: today, kind: 'study', title: 'Review · Big-O', start: at(13, 0), end: at(13, 30), reason: 'Spaced review', state: 'proposed', note: 'Big-O\ntide://agenda?item=l-111aaa&block=b-13' },
        { id: 'b-14', day: today, kind: 'work', title: 'Reconciliation', start: at(15, 0), end: at(16, 0), reason: 'Due Friday', state: 'accepted' },
      ] },
    }

    // Home: Studying now, from Tide's /v1/now through the app.
    await setNow({ now: { lesson: 'Python: booleans', itemId: 'l-a1b2c3', startedAt: new Date(Date.now() - 25 * 60_000).toISOString() } })
    location.hash = 'home'; await sleep(2500)
    check(/^Studying now: Python: booleans · 2[56] min$/.test(text('[data-tide-now]')), 'Home says what Tide is studying now, and for how long')
    await snap('home-studying-now')
    const viaApi = await api('GET', '/tide/now')
    check(viaApi.now?.lesson === 'Python: booleans' && viaApi.now?.itemId === 'l-a1b2c3', 'GET /tide/now passes on Tide’s lesson and item, nothing else')

    // Tide without /v1/now (a 404) and then Tide studying nothing: the line goes, quietly.
    await setNow({ missing: true })
    await sleep(16_000) // the app asks Tide at most every 15 seconds
    location.hash = 'calendar'; await sleep(400); location.hash = 'home'; await sleep(1500)
    check(!document.querySelector('[data-tide-now]'), 'no line when Tide doesn’t have /v1/now (404)')
    check(!document.querySelector('.callout.c-red') && !/Tide/.test(text('.xh-letter .err')), 'and no error shown')
    await setNow({ now: null })
    await sleep(16_000)
    location.hash = 'calendar'; await sleep(400); location.hash = 'home'; await sleep(1500)
    check(!document.querySelector('[data-tide-now]'), 'no line when Tide is studying nothing')

    // Calendar: study blocks with a Tide link open in Tide.
    location.hash = 'calendar'; await sleep(2500)
    const grid = document.querySelector('.xcal-grid'); if (grid) grid.scrollTop = (7.5 - 6) * 48
    await sleep(300)
    await snap('calendar-tide-blocks')
    const ev = document.querySelector('.xblk.ev.tide')
    check(ev?.dataset.tide === 'tide://agenda?item=l-a1b2c3&block=b-77', 'a calendar study block Wren wrote carries the tide:// link from its notes')
    check(!!ev?.querySelector('.xtide') && /Open in Tide/.test(ev.querySelector('.xtide').textContent), 'and has an Open in Tide action')
    ev?.click(); await sleep(300)
    check(window.__thingsOpened.includes('tide://agenda?item=l-a1b2c3&block=b-77') && !document.querySelector('.xcal-pop'), 'clicking the block opens it in Tide')
    const accepted = document.querySelector(`.xblk.plan[data-tide="${learnLink}"]`)
    check(!!accepted && accepted.classList.contains('filled'), 'Dee’s accepted study block carries its link')
    accepted?.querySelector('.xtide')?.click(); await sleep(300)
    check(window.__thingsOpened.filter(l => l === learnLink).length === 1, 'its Open in Tide opens that lesson')
    const proposed = document.querySelector('.xblk.plan.proposed.tide')
    check(proposed?.dataset.tide === 'tide://agenda?item=l-111aaa&block=b-13', 'a proposed block’s link is read from its note')
    proposed?.click(); await sleep(400)
    const pop = document.querySelector('.xcal-pop')
    check(!!pop && [...pop.querySelectorAll('button')].some(b => b.textContent === 'Open in Tide') && [...pop.querySelectorAll('button')].some(b => /Accept/.test(b.textContent)),
      'a proposed study block opens its card first, with Accept and Open in Tide')
    await snap('calendar-proposed-card')
    ;[...(pop?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Open in Tide')?.click(); await sleep(300)
    check(window.__thingsOpened.includes('tide://agenda?item=l-111aaa&block=b-13'), 'and Open in Tide there opens it')
    const work = [...document.querySelectorAll('.xblk.plan')].find(b => b.textContent.includes('Reconciliation'))
    check(!!work && !work.classList.contains('tide') && !work.querySelector('.xtide'), 'blocks without a Tide link don’t offer Tide')
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200)

    // A tick in Things is logged in Things only, never sent to Tide.
    const made = (await api('POST', '/tasks', { title: 'Write up the recursion notes', when: 'today', notes: 'For Tide Learn\ntide://agenda?item=l-9f8e7d' }))[0]
    const plain = (await api('POST', '/tasks', { title: 'Buy milk', when: 'today' }))[0]
    await api('POST', `/tasks/${made.id}/complete`)
    await api('POST', `/tasks/${plain.id}/complete`)

    const logged = (await api('GET', '/tide/sync-log')).entries
    const kinds = logged.map(e => e.kind)
    check(logged.some(e => e.kind === 'received' && e.now?.lesson === 'Python: booleans'), 'the sync log records what Tide said was being studied')
    check(logged.some(e => e.kind === 'received' && e.now === null), 'and when Tide said nothing was')
    check(logged.filter(e => e.kind === 'received').length === 2, 'once per change, not once per poll (and not when Tide had no answer)')
    check(logged.filter(e => e.kind === 'opened').length === 3 && logged.filter(e => e.kind === 'opened').every(e => e.dryRun === true && /^tide:\/\//.test(e.link)), 'each Open in Tide is logged (a dry run here: nothing opened)')
    const tick = logged.find(e => e.kind === 'ticked')
    check(tick?.task === made.id && tick.link === 'tide://agenda?item=l-9f8e7d' && tick.toldTide === false, 'a ticked to-do tied to Tide is logged, and Tide is not told')
    check(!logged.some(e => e.task === plain.id), 'other ticks aren’t logged')
    check(logged.every(e => typeof e.at === 'string' && e.at.length >= 19), 'every entry is timed')
    check(kinds.indexOf('received') < kinds.indexOf('opened') && kinds.indexOf('opened') < kinds.indexOf('ticked'), 'entries are appended in order')
    const limited = (await api('GET', '/tide/sync-log?limit=2')).entries
    check(limited.length === 2 && limited[1].kind === 'ticked', 'limit returns the newest entries')
    const bad = await api('POST', '/tide/open', { url: 'https://example.com', dryRun: true }).then(() => 'opened', e => e.status)
    check(bad === 400, 'only tide:// links open')

    const seen = await (await fetch(`${tide}/__log`)).json()
    check(seen.length > 0 && seen.every(r => r.method === 'GET' && r.auth && r.path === '/v1/now'), 'Things only ever read Tide (GET /v1/now, with the token)')
  } catch (e) {
    log('FAIL script error: ' + (e && e.message) + ' ' + (e && e.stack)); failures++
  }
  native({ native: 'done', failures })
})()
