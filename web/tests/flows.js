// Run inside the app on a scratch database: THINGS4_DB=… Things4 --webtest web/tests/flows.js
// Clicks and types the way a person would, then checks Things' own state.
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) failures++ }
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const $ = s => document.querySelector(s)
  const $$ = s => [...document.querySelectorAll(s)]
  const byText = (sel, text) => $$(sel).find(e => e.textContent.trim().includes(text))
  /** Clicks a menu item once its menu has opened (menus open after a re-render). */
  const clickItem = async text => { for (let i = 0; i < 30; i++) { const mi = byText('.pop .mi', text); if (mi) { mi.click(); return } await sleep(100) } throw new Error('menu item not found: ' + text) }
  const state = () => window.__thingsAPI('GET', '/ui/state')
  const setInput = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const key = (el, k, extra = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }))
  const go = async page => { location.hash = page; await sleep(500) }
  /** Opens a menu with `open` and clicks its item, retrying while the page re-renders. */
  const pick = async (open, item) => {
    for (let i = 0; i < 8; i++) {
      open(); await sleep(250)
      const mi = byText('.pop .mi', item)
      if (mi) { mi.click(); await sleep(700); return true }
    }
    throw new Error('menu item not found: ' + item)
  }
  const today = new Date(), tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  const ds = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

  try {
    // Tabs from an earlier run are restored (as in Notion), so start from Home.
    for (let i = 0; i < 40 && !document.querySelector('.sb'); i++) await sleep(200)
    location.hash = 'home'
    for (let i = 0; i < 40 && !document.querySelector('.xh-hello'); i++) await sleep(200)
    // Only this tab: hidden tabs keep their pages alive, which would confuse the selectors below.
    for (let i = 0; i < 12 && document.querySelectorAll('.xtab').length > 1; i++) {
      const tabs = [...document.querySelectorAll('.xtab')]; const other = tabs.findIndex(t => !t.classList.contains('on'))
      tabs[other]?.querySelector('.x')?.click(); await sleep(150)
    }
    await sleep(300)
    if (window.__errs?.length) log('page errors: ' + JSON.stringify(window.__errs))
    check(/Good (morning|afternoon|evening)/.test(document.body.textContent), 'Home opens on today with a greeting')
    check(document.body.textContent.includes('Your three') && !!$('.xh-three-in input'), 'Home asks for your three, and agents don’t fill them')
    check(!document.body.textContent.includes('Plan My Day') && !$('.tev'), 'no Plan My Day buttons or calendar strip on Home')
    // Pick one of your three from today's to-dos.
    const firstToday = (await state()).tasks.find(t => t.status === 'open' && t.list === 'today')
    setInput($('.xh-three-in input'), firstToday.title.slice(0, 12)); await sleep(300)
    $('.xh-sugg button')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await sleep(800)
    check((await state()).meta.three?.ids?.length === 1 && !!$('.xh-row'), 'picking a to-do makes it one of your three')
    // The rest of today opens from "N more today".
    $('.xh-more')?.click(); await sleep(400)
    const rowsBefore = $$('.tr').length
    check(rowsBefore > 0, `Home lists today’s to-dos (${rowsBefore})`)

    // Add a to-do to Today from the New To-Do line.
    $$('.addline')[0].click(); await sleep(150)
    let input = $('.tr input'); check(!!input, 'New To-Do opens a text field')
    setInput(input, 'Web test to-do'); key(input, 'Enter'); await sleep(700)
    let s = await state()
    const added = s.tasks.find(t => t.title === 'Web test to-do')
    check(added && (added.list === 'today' || added.list === 'evening'), 'Return adds it to Today')
    input = $('.tr input'); if (input) key(input, 'Escape'); await sleep(200)
    check(!!$$('.tr .tx').find(e => e.textContent === 'Web test to-do'), 'the new to-do shows on Home')

    // Complete it: stays visible, struck through.
    const row = $$('.tr').find(r => r.textContent.includes('Web test to-do'))
    row.querySelector('.tcb').click(); await sleep(700)
    s = await state()
    check(s.tasks.find(t => t.id === added.id)?.status === 'completed', 'ticking the box completes it')
    check(!!$$('.tr.done').find(r => r.textContent.includes('Web test to-do')), 'it stays on screen, struck through')

    // Open another to-do in the side peek and edit it.
    const other = $$('.tr:not(.done)').filter(r => !r.querySelector('.qdot') && !r.querySelector('input')).map(r => r.querySelector('.tx'))[0]
    const otherTitle = other.textContent
    await sleep(300)
    for (let i = 0; i < 10 && !$('.peek.on'); i++) {
      $$('.tr .tx').find(e => e.textContent === otherTitle)?.closest('.tr').click(); await sleep(250)
    }
    check(!!$('.peek.on'), `clicking a to-do opens the side peek (${otherTitle.slice(0, 30)})`)
    const prop = label => $$('.peek .prop').find(p => p.querySelector('.k')?.textContent.trim() === label)
    prop('When').querySelector('.v').click(); await sleep(200)
    await clickItem('Tomorrow'); await sleep(700)
    s = await state()
    const edited = s.tasks.find(t => t.title === otherTitle && t.status === 'open')
    check(edited && edited['start-date'] === ds(tomorrow), 'When › Tomorrow reschedules it')

    prop('Priority').querySelector('.v').click(); await sleep(200)
    await clickItem('High'); await sleep(600)
    s = await state()
    check(s.tasks.find(t => t.id === edited.id)?.priority === 'high', 'Priority › High sets it')

    const step = $('.peek .tchk input'); setInput(step, 'First step'); key(step, 'Enter'); await sleep(600)
    s = await state()
    check(s.tasks.find(t => t.id === edited.id)?.checklist.some(c => c.title === 'First step'), 'Add a step adds a checklist item')
    $$('.peek .tchk .tcb')[0].click(); await sleep(600)
    s = await state()
    check(s.tasks.find(t => t.id === edited.id)?.checklist[0]?.completed === true, 'ticking a step completes it')

    prop('Assignee').querySelector('.v').click(); await sleep(200)
    await clickItem('Codex'); await sleep(600)
    s = await state()
    check(s.tasks.find(t => t.id === edited.id)?.agent === 'Codex', 'Agent › Codex hands it over')
    const box = $('.peek .composer textarea'); check(!!box, 'a comment box appears once an agent is set')
    setInput(box, 'Please start with the tests'); key(box, 'Enter'); await sleep(700)
    s = await state()
    check((s.comments[edited.id] ?? []).some(c => c['from-user'] && c.text === 'Please start with the tests'), 'your comment is saved on the to-do')

    // Answer an agent's question.
    const asked = s.tasks.find(t => t.status === 'open' && (s.comments[t.id] ?? []).some(c => c.kind === 'question' && !c.answered))
    if (asked) {
      window.__thingsOpenPeek(asked.id); await sleep(400)
      const answer = $('.peek .composer textarea')
      check(answer?.placeholder.startsWith('Answer'), 'a question shows an Answer box')
      setInput(answer, 'Only add them'); key(answer, 'Enter'); await sleep(700)
      s = await state()
      check(!(s.comments[asked.id] ?? []).some(c => c.kind === 'question' && !c.answered), 'answering resolves the question')
    } else check(false, 'the test data has an open question')
    // Side peek, center peek and full page, like Notion.
    const modeBtn = () => $$('.peek .ptop .ib')[1]?.click()
    await pick(modeBtn, 'Center peek')
    check(!!$('.peek.on.center') && !!$('.xpeekveil.on'), 'Center peek opens the to-do in the middle over a veil')
    s = await state(); check(s.meta.peekMode === 'center', 'the peek mode is remembered')
    await pick(modeBtn, 'Full page')
    check(!!$('.peek.on.full'), 'Full page fills the page')
    await pick(modeBtn, 'Side peek')
    check(!!$('.peek.on.side'), 'Side peek goes back to the side panel')
    $('.peek .ptop .ib')?.click(); await sleep(300)
    check(!$('.peek.on'), 'the close button shuts the peek')

    // Full width and hiding the sidebar.
    $$('.top .ib').find(b => b.title === 'More').click(); await sleep(200)
    await clickItem('Full width'); await sleep(700)
    check(!!$('.main.wide'), 'Full width widens the page')
    $$('.top .ib').find(b => b.title === 'More').click(); await sleep(200)
    await clickItem('Full width'); await sleep(700)
    check(!$('.main.wide'), 'and turns off again')
    key(window, '\\', { metaKey: true }); await sleep(200)
    check(!!$('.app.sb-hidden'), '⌘\\ hides the sidebar')
    key(window, '\\', { metaKey: true }); await sleep(200)
    check(!$('.app.sb-hidden'), '⌘\\ shows it again')

    // Inbox.
    await go('inbox')
    check(document.body.textContent.includes('Captured'), 'Inbox opens with Captured and Updates')
    byText('.views .vt', 'Updates').click(); await sleep(250)
    check(!!$('.itabs') && document.body.textContent.includes('Mark all as read'), 'Updates has All, Questions, Updates and Mark all as read')
    byText('.itabs .vt', 'Mark all as read').click(); await sleep(700)
    check(!$('.it.unread'), 'Mark all as read clears the unread dots')
    byText('.views .vt', 'Captured').click(); await sleep(250)
    $$('.addline')[0]?.click(); await sleep(150)
    input = $('.tr input'); setInput(input, 'Web test inbox'); key(input, 'Enter'); await sleep(700)
    s = await state()
    check(s.tasks.some(t => t.title === 'Web test inbox' && t.list === 'inbox'), 'New To-Do in Inbox lands in the Inbox')
    input = $('.tr input'); if (input) key(input, 'Escape')

    // Tasks views.
    await go('tasks')
    check(document.body.textContent.includes('Your agents') && !!byText('.views .vt.on', 'Today'), 'Tasks opens on Today: yours, then your agents’')
    byText('.views .vt', 'By date').click(); await sleep(300)
    check(!!$$('.xt-h').find(h => h.textContent.startsWith('Today')) && !!$$('.xt-h').find(h => /Inbox|Anytime|Someday|Next 7 days|Later|Tomorrow/.test(h.textContent)), 'By date groups to-dos by when: Today, Tomorrow, Next 7 days… Someday, Inbox')
    for (const tab of ['Mine', 'Agents', 'Table', 'Done', 'Today']) {
      byText('.views .vt', tab).click(); await sleep(250)
      check(!!byText('.views .vt.on', tab), `Tasks › ${tab} opens`)
    }
    check(!$('.tbar'), 'no row of tag buttons')

    // A project page with board and table views.
    const project = s.tasks.find(t => t.type === 'project' && t.status === 'open' && s.tasks.some(c => c['project-id'] === t.id))
    await go('project:' + project.id)
    check(document.body.textContent.includes(project.title), 'a project opens as a page')
    byText('.views .vt', 'Board').click(); await sleep(300)
    check($$('.board .col').length >= 4, 'Board shows a column per status')
    byText('.views .vt', 'Table').click(); await sleep(300)
    check($$('.tbl tbody tr').length > 0, 'Table lists the project’s to-dos')

    // Other pages.
    await go('upcoming'); check(document.body.textContent.includes('Upcoming'), 'Upcoming opens')
    // The Calendar: a full page from ⌘3, Week first, then Month and Day.
    key(window, '3', { metaKey: true }); await sleep(800)
    check(location.hash === '#calendar' && $$('.xcal-cols.body .xday').length === 7, '⌘3 opens the Calendar on a week')
    byText('.xcal-seg button', 'Month').click(); await sleep(500)
    check($$('.xcal-month .cell').length === 42, 'Month shows six weeks')
    byText('.xcal-seg button', 'Day').click(); await sleep(500)
    check($$('.xcal-cols.body .xday').length === 1 && !!$('.xcal-rail .xcal-mini'), 'Day shows one day, with the mini month in the rail')
    byText('.xcal-seg button', 'Week').click(); await sleep(300)
    // Today and the brief are one page: the brief's sections sit under Home's head.
    await go('home')
    check(document.body.textContent.includes('Your three') && document.body.textContent.includes('Good ') && document.body.textContent.includes('From '), 'Home is the daily brief: a letter from Dee, then your three')
    check(!$('.xbrief') && !$('.tline'), 'no separate brief line, and no time plan on Home')
    await go('brief'); check(location.hash !== '#brief' && !!$('#brief'), 'old brief links open Home at the brief')
    await go('ideas'); check(document.body.textContent.includes('Ideas'), 'Ideas opens')
    await go('agent:Codex'); check(document.body.textContent.includes(otherTitle), 'Codex’s page lists what it was handed')

    await go('scratchpad')
    const pad = $('textarea.scratch'); setInput(pad, (pad.value ? pad.value + '\n' : '') + 'web test scratch line')
    for (let i = 0; i < 30; i++) { s = await state(); if (s.scratchpad.includes('web test scratch line')) break; await sleep(200) }
    check(s.scratchpad.includes('web test scratch line'), 'typing in the scratchpad saves it')

    // Search.
    key(window, 'k', { metaKey: true }); await sleep(250)
    const find = $('.tfind input'); check(!!find, '⌘K opens search')
    setInput(find, 'Web test'); await sleep(250)
    check($$('.tfind .mi').some(m => m.textContent.includes('Web test inbox')), 'search finds to-dos')
    key(find, 'Escape'); await sleep(150)
    check(!$('.tfind'), 'Esc closes search')

    // Tabs, as in Notion: ⌘T opens one, ⌘-click opens a page in one, ⌘W closes it.
    await go('tasks')
    // Tabs left from an earlier run stay (as in Notion): close the others first.
    for (let i = 0; i < 12 && $$('.xtab').length > 1; i++) { const other = $$('.xtab').findIndex(t => !t.classList.contains('on')); $$('.xtab .x')[other]?.click(); await sleep(150) }
    const tabsBefore = $$('.xtab').length
    window.__thingsTab('new'); await sleep(400)
    check($$('.xtab').length === tabsBefore + 1 && location.hash === '#home', '⌘T opens a new tab on Home')
    $$('.sb .si').find(e => e.textContent.includes('Scratchpad')).dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true })); await sleep(400)
    check($$('.xtab').length === tabsBefore + 2 && location.hash === '#scratchpad', '⌘-click opens a page in a new tab')
    $$('.xtab')[0].click(); await sleep(400)
    check(location.hash === '#tasks' && $$('.xtab')[0].classList.contains('on'), 'clicking a tab switches to its page')
    window.__thingsTab('close'); await sleep(400)
    check($$('.xtab').length === tabsBefore + 1, '⌘W closes the tab')
    // A tab keeps its page alive: scroll down Tasks, switch away and back, and it's where it was.
    $$('.xtab')[0].click(); await sleep(300); await go('tasks')
    byText('.views .vt', 'Table').click(); await sleep(300)
    const sc = $('.scroll.on'); sc.scrollTop = 120; await sleep(100)
    $$('.xtab')[1].click(); await sleep(300)
    $$('.xtab')[0].click(); await sleep(300)
    check($('.scroll.on').scrollTop === 120 && !!byText('.views .vt.on', 'Table'), 'switching tabs keeps the page where you left it (scroll and view)')
    // Back and forward, per tab.
    await go('inbox'); window.__thingsTab('back'); await sleep(400)
    check(location.hash === '#tasks', 'Back returns to the previous page in this tab')
    window.__thingsTab('forward'); await sleep(400)
    check(location.hash === '#inbox', 'Forward goes again')
    window.__thingsTab('close'); await sleep(300); window.__thingsTab('next'); await sleep(300)
    // Sidebar navigation.
    $$('.sb .si').find(e => e.textContent.includes('Tasks')).click(); await sleep(300)
    check(location.hash === '#tasks', 'sidebar Tasks navigates')
  } catch (e) {
    log('FAIL script error: ' + (e && e.stack ? e.stack : e)); failures++
  }
  native({ native: 'done', failures })
})()
