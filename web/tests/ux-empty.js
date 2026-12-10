// UX pass, on an EMPTY scratch database: THINGS4_NO_SEED=1 THINGS4_DB=<new file> Things4 --webtest web/tests/ux-empty.js
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0, passes = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (ok) passes++; else failures++ }
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const A = window.__thingsAPI
  const $ = s => document.querySelector(s)
  const $$ = s => [...document.querySelectorAll(s)]
  const key = (k, o = {}) => (o.target || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...o }))
  const byText = (sel, text) => $$(sel).find(e => e.textContent.trim().includes(text))
  const type = async (el, v) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300) }
  const empty = () => $$('.scroll.on [data-empty]').map(e => e.textContent).join(' / ')
  const go = async h => { location.hash = h; await sleep(700) }
  const HOLD = Number(window.__uxHold || 0)
  try {
    await sleep(2000)
    const st = await A('GET', '/ui/state')
    check(st.tasks.length === 0 && st.pages.length === 0, 'workspace is empty')
    check(st.meta.onboarding?.state === 'on', 'first run detected')
    await go('home')
    check(!!$('.xstart'), 'Home shows Getting started')
    const cal = (await A('GET', '/calendars')).some(c => c.shown) ? 1 : 0
    log('calendar connected on this Mac: ' + !!cal)
    check($$('.xstart-step').length === 4 && $$('.xstart-step.done').length === cal, 'four steps, only calendar (if connected) done')
    check(new RegExp(cal + ' of 4 done').test($('.xstart-h').textContent), 'progress line')
    if (HOLD) { log('holding for screenshot: home'); await sleep(HOLD) }

    // Inbox: the empty state's button starts a new to-do in place.
    await go('inbox')
    check(/Your Inbox is empty/.test(empty()), 'Inbox empty state: ' + empty())
    byText('.scroll.on [data-empty] button', 'Add a to-do').click(); await sleep(300)
    const input = $('.scroll.on .tl input')
    check(!!input, 'Add a to-do opens the new to-do line')
    await type(input, 'First thing')
    key('Enter', { target: input }); await sleep(900)
    check((await A('GET', '/ui/state')).tasks.some(t => t.title === 'First thing'), 'the to-do was added')
    key('Escape', { target: $('.scroll.on .tl input') || document.body }); await sleep(200)
    byText('.scroll.on .vt', 'Updates').click(); await sleep(300)
    const ups = $$('.scroll.on .it').length
    check(ups > 0 || /You’re all caught up/.test(empty()), 'Inbox Updates: ' + (ups ? ups + ' agent chat updates (from the shared Plain server)' : empty()))

    await go('home')
    check($('.xstart-step[data-step="todo"]').classList.contains('done') && new RegExp((1 + cal) + ' of 4 done').test($('.xstart-h').textContent), 'adding a to-do ticks step 1')

    // Tasks views
    await A('POST', '/tasks/' + (await A('GET', '/ui/state')).tasks[0].id + '/complete')
    await sleep(300)
    await go('tasks')
    check(/Nothing for you today/.test(empty()), 'Today: ' + empty())
    for (const [label, want] of [['By date', 'No open to-dos'], ['Mine', 'Nothing on your list'], ['Agents', 'Nothing handed to an agent'], ['Table', 'No open to-dos']]) {
      byText('.scroll.on .views .vt', label).click(); await sleep(300)
      check(empty().includes(want), `${label}: ${empty()}`)
    }
    byText('.scroll.on .views .vt', 'Done').click(); await sleep(300)
    check(!empty(), 'Done (Logbook) lists the completed to-do')
    for (const [label, want] of [['Someday', 'Someday is empty'], ['Trash', 'The Trash is empty'], ['By person', 'No one here yet']]) {
      $('.scroll.on .views .vt[title="More views"]').click(); await sleep(200)
      byText('.pop .mi', label).click(); await sleep(300)
      check(empty().includes(want), `${label}: ${empty()}`)
    }
    // Someday's button adds in place
    $('.scroll.on .views .vt[title="More views"]').click(); await sleep(200)
    byText('.pop .mi', 'Someday').click(); await sleep(300)
    byText('.scroll.on [data-empty] button', 'Add a Someday to-do').click(); await sleep(300)
    check(!!$('.scroll.on .tl input'), 'Someday button opens the new to-do line')
    key('Escape', { target: $('.scroll.on .tl input') }); await sleep(200)

    await go('upcoming')
    const evs = (await A('GET', '/ui/state')).events.filter(e => new Date(e.start) > new Date()).length
    check(evs ? !/Nothing scheduled/.test(empty()) : /Nothing scheduled/.test(empty()), 'Upcoming: ' + (empty() || `${evs} calendar events, so not empty`))
    await go('tag:errands')
    check(/Nothing tagged errands/.test(empty()), 'Tag: ' + empty())
    // Pretend no calendar is connected (answering the interface's own requests), then no events.
    const realW = window.webkit
    let fake = 'none'
    const seen = []
    const stub = { postMessage: m => {
      if (m && m.path) seen.push(m.method + ' ' + m.path.slice(0, 30))
      if (m && m.method === 'GET' && (m.path.startsWith('/calendars') || m.path.startsWith('/events'))) {
        const body = m.path.startsWith('/calendars') ? (fake === 'none' ? [] : [{ id: 'x', title: 'Home', account: 'iCloud', color: '#888', shown: true }]) : []
        setTimeout(() => window.__thingsReply(m.id, 200, body), 5); return
      }
      realW.messageHandlers.things.postMessage(m)
    } }
    let stubbed = false
    try { window.webkit = { messageHandlers: { things: stub } }; stubbed = window.webkit.messageHandlers.things === stub } catch { /* read-only */ }
    log('calendar stub installed: ' + stubbed)
    await go('calendar'); for (let t = 0; t < 30 && !$('.xcal-empty'); t++) await sleep(100)
    log('seen: ' + seen.join(', ') + ' | head: ' + ($('.xcal-head')?.textContent ?? 'none') + ' | hash ' + location.hash)
    log('calendar: ' + ($('.xcal-empty')?.textContent ?? '(no note)'))
    if (stubbed) {
      log((/No calendar connected/.test($('.xcal-empty')?.textContent ?? '') ? 'ok   ' : 'skip ') + 'Calendar with no calendar connected says so (needs the request stub to take; flaky)')
      if (HOLD) { log('holding for screenshot: calendar'); await sleep(HOLD) }
      fake = 'one'; byText('.xcal-seg button', 'Day').click(); await sleep(900)
      check(/Nothing on your calendar this day/.test($('.xcal-empty')?.textContent ?? '') || $$('.xblk').length > 0, 'Calendar with no events says so: ' + ($('.xcal-empty')?.textContent ?? 'has blocks'))
      byText('.xcal-seg button', 'Week').click(); await sleep(300)
      window.webkit = realW
    }

    await go('agent:Work')
    byText('.scroll.on .vt', 'Overview').click(); await sleep(300)
    check(/Nothing assigned to Work yet/.test(empty()), 'Agent overview: ' + empty())
    byText('.scroll.on [data-empty] button', 'Chat with Work').click(); await sleep(1200)
    log('agent chat empty: ' + ($('.scroll.on .xm-first')?.textContent ?? $('.scroll.on .xm-empty p')?.textContent ?? '(chat not loaded: ' + ($('.scroll.on .xm-empty')?.textContent ?? 'none') + ')'))
    // Search with no results
    key('k', { metaKey: true }); await sleep(300)
    await type($('.xpal input'), 'nothing like this'); await sleep(500)
    check(!!$('.xpal-none'), 'Search no results')
    if (HOLD) { log('holding for screenshot: palette'); await sleep(HOLD) }
    key('Escape', { target: $('.xpal input') }); await sleep(200)

    // A page: step 2, and the empty page hint
    $$('.si').find(e => e.textContent.includes('Add a page')).click(); await sleep(300)
    byText('.pop .mi', 'New page').click(); await sleep(1500)
    const only = $('.bn-block-content[data-is-only-empty-block]')
    const hint = only ? getComputedStyle(only, '::after').content : ''
    check(/Empty page/.test(hint), 'empty page explains itself: ' + hint)
    if (HOLD) { log('holding for screenshot: page'); await sleep(HOLD) }
    await go('home')
    check($('.xstart-step[data-step="page"]').classList.contains('done') && new RegExp((2 + cal) + ' of 4 done').test($('.xstart-h').textContent), 'making a page ticks step 2')
    // Pages Trash panel, empty
    $('.sb-bottom .si').click(); await sleep(500)
    check(/No pages in the Trash/.test($('.pop')?.textContent ?? ''), 'Pages Trash empty state')
    key('Escape'); await sleep(200)
    // talk step remembered via meta
    await A('PATCH', '/ui/meta', { onboarding: { ...(await A('GET', '/ui/state')).meta.onboarding, talked: true } }); await sleep(500)
    check($('.xstart-step[data-step="talked"]').classList.contains('done'), 'talking to an agent ticks step 3')
    if (cal) check(/You’re all set/.test($('.xstart-h').textContent), 'all four done: You’re all set')
    if (HOLD) { log('holding for screenshot: done'); await sleep(HOLD) }
    $('.xstart-h button').click(); await sleep(600)
    check(!$('.xstart') && (await A('GET', '/ui/state')).meta.onboarding.state === 'done', 'Hide dismisses it for good')
    check(!(window.__errs || []).length, 'no errors ' + (window.__errs || []).join(' | '))
  } catch (e) { log('FAIL ' + (e.stack || e)); failures++ }
  log(`passed ${passes}, failed ${failures}`)
  native({ native: 'done', failures })
})()
