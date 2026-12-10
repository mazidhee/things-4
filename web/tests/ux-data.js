// UX pass (undo, palette, search rows, shortcuts) on a scratch COPY of real data: THINGS4_DB=<copy> Things4 --webtest web/tests/ux-data.js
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
  const type = async (el, v) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(350) }
  const palette = async q => { if (!$('.xpal')) { key('k', { metaKey: true }); await sleep(250) } await type($('.xpal input'), q); await sleep(400) }
  const closeAll = async () => { for (let i = 0; i < 3; i++) { if ($('.xpal input')) key('Escape', { target: $('.xpal input') }); key('Escape'); await sleep(120) } }
  const toastUndo = () => $('.toast.on button')
  try {
    await sleep(1800)
    check(!(window.__errs || []).length, 'no errors on load ' + (window.__errs || []).join(' | '))

    // ---------- 2. Command palette ----------
    location.hash = 'calendar'; await sleep(500)
    location.hash = 'inbox'; await sleep(500)
    key('k', { metaKey: true }); await sleep(300)
    check(!!$('.xpal'), '⌘K opens the palette')
    const heads = $$('.xpal-h').map(h => h.textContent)
    check(heads.includes('Recent') && heads.includes('Suggested'), 'empty palette shows Recent and Suggested: ' + heads.join(','))
    check($$('.xpal-it').some(e => e.textContent.includes('Calendar')) , 'Recent includes Calendar')
    await type($('.xpal input'), 'ibx'); await sleep(200)
    check($('.xpal-it.on')?.textContent.includes('Inbox'), 'fuzzy “ibx” puts Inbox first')
    await type($('.xpal input'), 'calendar'); await sleep(200)
    check($('.xpal-it.on .xpal-k')?.textContent === '⌘3', 'shortcut shown beside Calendar')
    key('Enter', { target: $('.xpal input') }); await sleep(400)
    check(location.hash === '#calendar' && !$('.xpal'), 'Enter goes to Calendar and closes')
    await palette('dark theme')
    check($$('.xpal-it').some(e => /Switch to (dark|light) theme/.test(e.textContent)), 'theme toggle command')
    await palette('full width')
    check($$('.xpal-it').some(e => /Full width/.test(e.textContent)), 'full width command')
    await palette('sidebar')
    check($$('.xpal-it').some(e => /Hide sidebar|Show sidebar/.test(e.textContent)), 'sidebar toggle command')
    await palette('settings')
    check($$('.xpal-it').some(e => e.textContent.includes('Open settings') && e.textContent.includes('⌘,')), 'settings command with ⌘,')
    await palette('new page')
    check($('.xpal-it.on')?.textContent.includes('New page'), 'new page command first')
    await palette('ask Career what is next')
    check($('.xpal-it.on')?.textContent.includes('Ask Career: what is next'), 'ask Career … item first')
    await palette('ask ')
    check($$('.xpal-t .l').filter(e => /^Ask (Dee|Work|School|Career)…$/.test(e.textContent)).length === 4, 'bare “ask” lists the four agents')
    await palette('focus')
    const f = byText('.xpal-it', 'Start focus timer')
    check(!!f, 'focus timer command'); f.click(); await sleep(300)
    check(!!$('.xpal-mode') && $$('.xpal-it').length > 0, 'focus mode lists to-dos')
    key('Escape', { target: $('.xpal input') }); await sleep(200)
    check(!$('.xpal-mode') && !!$('.xpal'), 'Esc leaves focus mode first')
    // arrow navigation wraps
    await type($('.xpal input'), '')
    const n = $$('.xpal-it').length
    key('ArrowUp', { target: $('.xpal input') }); await sleep(100)
    check($$('.xpal-it').indexOf($('.xpal-it.on')) === n - 1, 'ArrowUp wraps to the last item')
    await palette('qzxqzxqzvv')
    check(!!$('.xpal-none'), 'no results says so: ' + ($('.xpal-none')?.textContent ?? ''))
    check($$('.xpal-it').some(e => e.textContent.includes('Add “qzxqzxqzvv” to the Inbox')), 'no results offers adding it as a to-do')

    // ---------- 5. Rows in search ----------
    const dbs = await A('GET', '/databases')
    const db = dbs.find(d => d.rows > 2) || dbs[0]
    const full = await A('GET', `/databases/${db.id}`)
    const r = full.rows[1], title = r.values[full.columns[0].id]
    const word = title.split(/\s+/).filter(w => w.length > 4)[0].toLowerCase()
    const s1 = await A('GET', `/search?q=${encodeURIComponent(word)}`)
    check(s1.rows.some(x => x.row === r.id && x.db === db.id && x.database === db.title), `server finds row by title word “${word}”`)
    await A('PATCH', `/databases/${db.id}/rows/${r.id}`, { markdown: 'Notes about the zebrafinchword meeting.' })
    const s2 = await A('GET', '/search?q=zebrafinchword')
    check(s2.rows.length === 1 && s2.rows[0].row === r.id && /zebrafinchword/.test(s2.rows[0].match), 'server finds row by its row page text')
    const other = full.columns.find((c, i) => i > 0 && typeof r.values[c.id] === 'string' && r.values[c.id].length > 6)
    if (other) {
      const w2 = r.values[other.id].split(/\s+/).find(w => w.length > 5)
      const s3 = await A('GET', `/search?q=${encodeURIComponent(w2)}`)
      check(s3.rows.some(x => x.row === r.id), `server finds row by another column (${other.name}: “${w2}”)`)
    }
    let opened = null
    window.addEventListener('things:open-row', e => { opened = e.detail })
    await palette('zebrafinchword')
    const hit = byText('.xpal-it', title.slice(0, 20))
    check(!!hit && $$('.xpal-h').some(h => h.textContent === 'Database rows'), 'palette shows the row under Database rows')
    check(hit && hit.textContent.includes(db.title), 'row result names its database')
    hit?.click(); await sleep(900)
    check(decodeURIComponent(location.hash).includes(db['page-id']), 'choosing it opens the database page')
    check(opened && opened.db === db.id && opened.row === r.id, 'and dispatches things:open-row {db, row}')
    // page text
    const pg = await A('POST', '/pages', { title: 'UX test page', markdown: 'Somewhere inside: quokkaword lives here.' })
    const s4 = await A('GET', '/search?q=quokkaword')
    check(s4.pages.some(p => p.id === pg.id), 'server finds a page by its text')
    await palette('quokkaword')
    check($$('.xpal-h').some(h => h.textContent === 'Found in pages') && !!byText('.xpal-it', 'UX test page'), 'palette shows the page under Found in pages')
    await closeAll()

    // ---------- 1. Undo instead of confirm ----------
    let confirmed = 0
    window.confirm = () => { confirmed++; return true }
    // page via sidebar
    location.hash = 'home'; await sleep(500)
    const pageRow = $$('.si').find(e => e.textContent.includes('UX test page'))
    check(!!pageRow, 'test page in sidebar')
    pageRow.querySelector('[title^="Delete"]').click(); await sleep(200)
    byText('.pop .mi', 'Move to Trash').click(); await sleep(700)
    check((await A('GET', `/pages/${pg.id}`)).trashed === true, 'page trashed at once (no confirm)')
    check(!!toastUndo() && /Moved “UX test page” to the Trash/.test($('.toast').textContent), 'toast with Undo')
    toastUndo().click(); await sleep(900)
    check(!(await A('GET', `/pages/${pg.id}`)).trashed, 'Undo restores the page')
    // ⌘Z
    $$('.si').find(e => e.textContent.includes('UX test page')).querySelector('[title^="Delete"]').click(); await sleep(200)
    byText('.pop .mi', 'Move to Trash').click(); await sleep(700)
    check((await A('GET', `/pages/${pg.id}`)).trashed === true, 'trashed again')
    document.body.focus(); key('z', { metaKey: true, target: document.body }); await sleep(900)
    check(!(await A('GET', `/pages/${pg.id}`)).trashed, '⌘Z right after restores it')
    // sub-page trashed earlier stays trashed after undo of parent
    const child = await A('POST', '/pages', { title: 'UX child', parent: pg.id })
    await A('DELETE', `/pages/${child.id}`)
    await sleep(300)
    $$('.si').find(e => e.textContent.includes('UX test page')).querySelector('[title^="Delete"]').click(); await sleep(200)
    byText('.pop .mi', 'Move to Trash').click(); await sleep(900)
    toastUndo().click(); await sleep(1200)
    check(!(await A('GET', `/pages/${pg.id}`)).trashed && (await A('GET', `/pages/${child.id}`)).trashed === true, 'Undo leaves an earlier-trashed sub-page in the Trash')

    // to-do via Peek, keeping its state
    const [todo] = await A('POST', '/tasks', { title: 'UX undo me', when: 'today' })
    await sleep(400)
    window.__thingsOpenPeek(todo.id); await sleep(500)
    $$('.ib[title="More"]').pop().click(); await sleep(200)
    byText('.pop .mi', 'Move to Trash').click(); await sleep(700)
    check((await A('GET', `/tasks/${todo.id}`)).status === 'trashed', 'to-do trashed from its peek')
    check(/UX undo me/.test($('.toast').textContent), 'toast names the to-do')
    key('z', { metaKey: true, target: document.body }); await sleep(900)
    const back = await A('GET', `/tasks/${todo.id}`)
    check(back.status === 'open' && back.list === 'today', '⌘Z restores the to-do to Today')

    // project with a completed to-do, from the project page (was a confirm)
    const [proj] = await A('POST', '/projects', { title: 'UX project', 'to-dos': ['Open one', 'Done one'] })
    const kids = (await A('GET', `/projects/${proj.id}`))['to-dos']
    const doneKid = kids.find(k => k.title === 'Done one')
    await A('POST', `/tasks/${doneKid.id}/complete`)
    location.hash = 'project:' + proj.id; await sleep(800)
    $('.tbtn[title="More"]').click(); await sleep(200)
    byText('.pop .mi', 'Move to Trash').click(); await sleep(900)
    check(confirmed === 0, 'no confirm() dialog was shown')
    check((await A('GET', `/tasks/${proj.id}`)).status === 'trashed' && location.hash === '#home', 'project trashed, back on Home')
    toastUndo().click(); await sleep(1500)
    const k2 = (await A('GET', `/projects/${proj.id}`))['to-dos']
    check((await A('GET', `/tasks/${proj.id}`)).status === 'open', 'Undo restores the project')
    check(k2.length === 2 && k2.find(k => k.title === 'Done one')?.status === 'completed' && k2.find(k => k.title === 'Open one')?.status === 'open', 'its to-dos come back inside it, the done one still done')
    check(decodeURIComponent(location.hash) === '#project:' + proj.id, 'and you are back on the project (' + location.hash + ')')

    // delete forever waits for Undo
    await A('DELETE', `/pages/${pg.id}`); await sleep(400)
    $('.sb-bottom .si').click(); await sleep(600)
    const trow = $$('.xtrash').find(e => e.textContent.includes('UX test page'))
    check(!!trow, 'page listed in Trash panel')
    byText('.xtrash button', 'Delete') && trow.querySelector('button[title^="Delete forever"]').click(); await sleep(300)
    check(!$$('.xtrash').some(e => e.textContent.includes('UX test page')), 'Delete forever hides it at once')
    toastUndo().click(); await sleep(300)
    check($$('.xtrash').some(e => e.textContent.includes('UX test page')), 'Undo shows it again')
    await sleep(7000)
    check((await A('GET', '/pages?trashed=1')).some(p => p.id === pg.id), 'and it was never deleted')
    $$('.xtrash').find(e => e.textContent.includes('UX test page')).querySelector('button[title^="Delete forever"]').click()
    await sleep(7200)
    check(!(await A('GET', '/pages?trashed=1')).some(p => p.id === pg.id), 'without Undo it is deleted after the toast')
    await closeAll()

    // ---------- 3. Shortcuts ----------
    key('/', { metaKey: true }); await sleep(300)
    check(!!$('.xkeys') && $$('.xkeys-row').length > 35, `⌘/ opens the shortcuts sheet (${$$('.xkeys-row').length} rows)`)
    check($$('.xkeys-body h4').map(h => h.textContent).join(',') === 'General,Go to,Tabs and panels,To-dos,Pages,Chat,In the command palette', 'grouped')
    await type($('.xkeys-head input'), 'tab'); await sleep(100)
    check($$('.xkeys-row').length >= 4 && $$('.xkeys-row').length < 12, 'filter narrows it')
    key('Escape'); await sleep(200)
    check(!$('.xkeys'), 'Esc closes it')
    key('?', { target: document.body }); await sleep(200)
    check(!!$('.xkeys'), '? opens it outside a text field')
    key('Escape'); await sleep(200)
    window.__thingsShortcuts(); await sleep(200)
    check(!!$('.xkeys'), 'the Help menu hook opens it')
    key('Escape'); await sleep(200)

    // ---------- 4. Some empty states with real data ----------
    location.hash = 'tag:nosuchtagux'; await sleep(500)
    check(!!$('[data-empty]') && /Nothing tagged nosuchtagux/.test($('[data-empty]').textContent), 'empty tag page')
    location.hash = 'calendar'; await sleep(1500)
    log('calendar note: ' + ($('.xcal-empty')?.textContent ?? '(events present)'))
    check(!(window.__errs || []).length, 'no errors ' + (window.__errs || []).join(' | '))
  } catch (e) { log('FAIL ' + (e.stack || e)); failures++ }
  log(`passed ${passes}, failed ${failures}`)
  native({ native: 'done', failures })
})()
