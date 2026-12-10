// Today's brief on Home › Briefs: it opens on the daily brief, says when and why it was written and up
// to when it read your agent chats, what has happened since, lists who's waiting, what was already
// handled and what's coming, and Refresh asks Dee for a fresh one. Never reaches your real Dee:
// __thingsDryRun answers from __thingsDeeBrief.
// Run on a scratch database: THINGS4_DB=<new file> Things4 --webtest web/tests/briefs.js
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) failures++ }
  const api = (m, p, b) => window.__thingsAPI(m, p, b)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const text = sel => document.querySelector(sel)?.textContent ?? ''
  try {
    window.__thingsDryRun = true
    const pad = n => String(n).padStart(2, '0')
    const d = new Date()
    const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const at = (h, m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).toISOString()
    window.__thingsDeeBrief = {
      status: {
        status: 'ready', day: today, madeAt: at(19, 52),
        basis: { reason: 'you dealt with Sam in your Work chat', evidenceUntil: at(19, 51), read: ['your agent chats', 'Teams', 'mail'] },
        pending: { count: 2, agents: ['Work'], latest: at(20, 5), touches: ['Elizabeth'] },
      },
    }
    // What Plain sends Things 4 for the day (BriefToThings.payload).
    const put = await api('PUT', '/brief', {
      date: today, kind: 'daily', period: today, source: 'plain',
      markdown: 'Hi Divine. Tomorrow starts at 06:00 with the TIS Behavioural Session.',
      full: 'Evening.\n\n## Waiting on you\n\n- Elizabeth Rotimi: meeting time',
      waiting: [{ from: 'Elizabeth Rotimi', what: 'Meeting time for tomorrow', source: 'Teams' }],
      coming: [{ when: '2026-12-15', what: 'FYB Personality of the Day form' }],
      handled: [{ what: 'Asked Sam where the recording goes', where: 'Work chat, 19:45' }],
      basis: { reason: 'you dealt with Sam in your Work chat', evidenceUntil: at(19, 51), read: ['your agent chats', 'Teams', 'mail'] },
      madeAt: at(19, 52),
    })
    check(put.handled?.length === 1 && put.basis?.evidenceUntil === at(19, 51) && put.full?.includes('Waiting on you'),
      'Things 4 keeps the brief’s full text, what was handled and its basis')

    location.hash = 'briefs'; await sleep(1500)
    check(document.querySelector('.xbr-tabs button.on')?.textContent === 'Daily', 'Briefs opens on today’s daily brief')
    check(/Updated \d\d:\d\d · after you dealt with Sam in your Work chat/.test(text('.xbr-fresh .what')), 'it says when and why it was written')
    check(/Read your agent chats up to \d\d:\d\d, and Teams, mail\./.test(text('.xbr-fresh')), 'and what it read, up to when')
    check(/Since then: 2 messages in your Work chat, about Elizabeth\. Dee will update it within minutes/.test(text('.xbr-fresh .since')) && !!document.querySelector('.xbr-fresh.behind'),
      'and what has happened since, marked as behind')
    const lists = [...document.querySelectorAll('.xbr h3')].map(h => h.textContent)
    check(lists.includes('Waiting on you') && lists.includes('Already handled') && lists.includes('Coming up'), 'who’s waiting, what was handled and what’s coming')
    check(text('.xbr-list.done').includes('Asked Sam where the recording goes · Work chat, 19:45'), 'already handled names where it happened')
    check(!!document.querySelector('details.xbr-full'), 'the full brief is one click away')

    const button = [...document.querySelectorAll('.xbr-fresh button')].find(b => b.textContent === 'Refresh')
    button.click(); await sleep(400)
    check((window.__thingsDeeBrief.refreshed ?? []).includes(today), 'Refresh asks Dee to rewrite today’s brief')
    check(/Dee is rewriting it now/.test(text('.xbr-fresh .what')) && document.querySelector('.xbr-fresh button')?.disabled, 'and the page says so until it’s done')

    // Dee finishes: the store gets the new brief and the page shows it without leaving.
    window.__thingsDeeBrief.status = { status: 'ready', day: today, madeAt: at(20, 9), basis: { reason: 'you asked for a fresh one', evidenceUntil: at(20, 8) } }
    await api('PUT', '/brief', { date: today, kind: 'daily', period: today, source: 'plain', markdown: 'Fresh letter.', madeAt: at(20, 9),
      basis: { reason: 'you asked for a fresh one', evidenceUntil: at(20, 8) } })
    await sleep(6500)
    check(text('.xbr-letter').includes('Fresh letter.'), 'a rewritten brief replaces the old one on the page')
    check(/after you asked for a fresh one/.test(text('.xbr-fresh .what')) && !document.querySelector('.xbr-fresh.behind'), 'and it is no longer marked behind')

    // An old brief with no basis says it may have missed the agent chats.
    window.__thingsDeeBrief.status = { status: 'ready', day: today, madeAt: at(20, 9) }
    await api('PUT', '/brief', { date: today, kind: 'daily', period: today, source: 'plain', markdown: 'Old shape.' })
    await sleep(1200)
    check(/Written before Dee read your agent chats/.test(text('.xbr-fresh')), 'a brief written without the agent chats says so')
  } catch (e) {
    log('FAIL script error: ' + (e && e.message) + ' ' + (e && e.stack)); failures++
  }
  native({ native: 'done', failures })
})()
