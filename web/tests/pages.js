// Pages: run inside the app on a scratch database: Things4 --webtest web/tests/pages.js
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
  const api = (m, p, b) => window.__thingsAPI(m, p, b)
  const waitFor = async (fn, ms = 4000) => { for (let i = 0; i < ms / 100; i++) { if (fn()) return true; await sleep(100) } return false }

  try {
    await waitFor(() => $('.sb'))
    // Only one tab: hidden tabs keep their pages alive, which would confuse the selectors below.
    location.hash = 'home'; await sleep(400)
    for (let i = 0; i < 12 && document.querySelectorAll('.xtab').length > 1; i++) {
      const tabs = [...document.querySelectorAll('.xtab')]; const other = tabs.findIndex(t => !t.classList.contains('on'))
      tabs[other]?.querySelector('.x')?.click(); await sleep(150)
    }
    // @Agent on a line: once you move off the finished line it goes to that agent, once.
    window.__thingsDryRun = true; window.__thingsSent = []
    const mp = await api('POST', '/pages', { title: 'Mention test', section: 'private' })
    location.hash = 'page:' + mp.id; await sleep(1200)
    const ed = window.__thingsEditor
    ed.replaceBlocks(ed.document, [
      { type: 'paragraph', content: [{ type: 'mention', props: { agent: 'Work', sent: 'no' } }, { type: 'text', text: ' pull last week’s failed transfers', styles: {} }] },
      { type: 'paragraph', content: [] }])
    ed.setTextCursorPosition(ed.document[1].id); await sleep(1500)
    check(window.__thingsSent.length === 1 && window.__thingsSent[0].startsWith('Work: @Work pull last week'), 'a finished line with @Work goes to Work')
    check(!!document.querySelector('.xmention.sent'), 'the mention shows it was sent')
    ed.insertBlocks([{ type: 'paragraph', content: [{ type: 'text', text: 'more', styles: {} }] }], ed.document[1], 'after'); await sleep(1500)
    check(window.__thingsSent.length === 1, 'and it’s never sent twice')
    window.__thingsDryRun = false
    // An agent writes a page in Markdown.
    const md = '# Why\nSupport leads can’t see first response time.\n\n## Metrics\n- First response time\n- Ticket volume\n- [ ] Agree definitions\n\n> Keep it to one screen.\n\n```sql\nselect 1;\n```'
    const cx = await api('POST', '/pages', { title: 'CX Dashboard', section: 'work', icon: '📊', markdown: md })
    await sleep(500)
    check(!!byText('.sb .si', 'CX Dashboard'), 'a page made through the API shows in the Work section')
    byText('.sb .si', 'CX Dashboard').click()
    await waitFor(() => $('.bn-editor'))
    check(location.hash.includes(cx.id), 'clicking it opens the page')
    await waitFor(() => $$('.bn-editor [data-content-type="heading"]').length >= 2)
    check($$('.bn-editor [data-content-type="heading"]').length >= 2, 'Markdown headings become heading blocks')
    check($$('.bn-editor [data-content-type="bulletListItem"]').length >= 2, 'bullets become a list')
    check($$('.bn-editor [data-content-type="checkListItem"]').length >= 1, '- [ ] becomes a to-do block')
    check(!!$('.bn-editor [data-content-type="quote"]') || document.body.textContent.includes('Keep it to one screen'), 'the quote is kept')
    check(!!$('.bn-editor [data-content-type="codeBlock"]'), 'the code block is kept')

    // The editor saves its blocks back (and Markdown for agents).
    const editable = $('.bn-editor')
    editable.focus()
    document.execCommand('insertText', false, ' Edited here.')
    await sleep(1500)
    let full = await api('GET', `/pages/${cx.id}`)
    check(Array.isArray(full.blocks) && full.blocks.length > 0, 'typing saves the page’s blocks')
    check(full.markdown.includes('Edited here'), 'and a Markdown copy agents can read')

    // Sub-pages from the sidebar.
    const row = byText('.sb .si', 'CX Dashboard')
    row.querySelector('.tail span[title^="Add a page"]').click()
    await waitFor(() => location.hash.includes('page'))
    await sleep(600)
    const s1 = await api('GET', '/ui/state')
    const child = s1.pages.find(p => p.parent === cx.id)
    check(!!child, '+ on a page makes a page inside it')
    const title = $('h1.title'); title.focus(); title.textContent = 'Metric definitions'; title.blur(); await sleep(700)
    const s2 = await api('GET', '/ui/state')
    check(s2.pages.find(p => p.id === child.id)?.title === 'Metric definitions', 'the title saves')
    check(!!byText('.sb .si', 'Metric definitions'), 'the sub-page is nested under its parent in the sidebar')
    check(document.body.textContent.includes('CX Dashboard') && !!$$('.crumbs .crumb').find(c => c.textContent.includes('CX Dashboard')), 'breadcrumbs show the parent')

    // Back on the parent, the sub-page shows as a link block.
    location.hash = 'page:' + cx.id; await waitFor(() => $('.bn-editor')); await sleep(800)
    check(!!$$('.xpage').find(e => e.textContent.includes('Metric definitions')), 'the parent shows a link to its sub-page')
    $$('.xpage').find(e => e.textContent.includes('Metric definitions')).click(); await sleep(600)
    check(location.hash.includes(child.id), 'the link opens the sub-page')

    // An agent appends a section; the open page picks it up.
    await api('PATCH', `/pages/${cx.id}`, { 'append-markdown': '## Research\nZendesk counts calendar hours.' })
    location.hash = 'page:' + cx.id; await sleep(1200)
    check(document.body.textContent.includes('Zendesk counts calendar hours'), 'an agent’s append shows on the page')
    check(document.body.textContent.includes('Edited here'), 'without losing what you typed')

    // Favourite and trash.
    const menuBtn = byText('.sb .si', 'Metric definitions').querySelector('.tail span[title^="Delete"]')
    menuBtn.click(); await sleep(200)
    await clickItem('Add to Favorites'); await sleep(600)
    check(!!$$('.sec').find(s => s.textContent.startsWith('Favorites') && s.textContent.includes('Metric definitions')), 'a page can be a favourite')
    $$('.sb .si').find(r => r.textContent.includes('Metric definitions') && r.querySelector('.tail')).querySelector('.tail span[title^="Delete"]').click(); await sleep(200)
    await clickItem('Move to Trash'); await sleep(700)
    const s3 = await api('GET', '/ui/state')
    check(!s3.pages.some(p => p.id === child.id), 'Move to Trash removes it from the sidebar')

    // Covers on a page, a project and Home.
    location.hash = 'page:' + cx.id; await waitFor(() => $('.bn-editor')); await sleep(500)
    byText('.title-tools button', 'Add cover').click(); await sleep(800)
    check(!!$('.cover'), 'Add cover puts a cover on a page')
    $('.cover-btns button').click(); await sleep(250)
    $$('.xcovgrid button')[13].click(); await sleep(800)
    let st = await api('GET', '/ui/state')
    check((st.pages.find(p => p.id === cx.id).cover ?? '').startsWith('color:'), 'Change cover › a colour saves it')
    const proj = st.tasks.find(t => t.type === 'project' && t.status === 'open')
    location.hash = 'project:' + proj.id; await sleep(700)
    byText('.title-tools button', 'Add cover').click(); await sleep(800)
    check(!!$('.cover'), 'projects get covers too')
    // An image cover (a tiny red PNG), then Reposition.
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
    await api('PUT', '/covers/' + encodeURIComponent('project:' + proj.id), { data: png })
    st = await api('GET', '/ui/state')
    await api('PATCH', '/ui/meta', { covers: { ...(st.meta.covers ?? {}), ['project:' + proj.id]: 'image:1' } })
    await waitFor(() => ($('.cover')?.style.backgroundImage ?? '').includes('data:image'), 3000)
    const got = await api('GET', '/covers/' + encodeURIComponent('project:' + proj.id))
    check(($('.cover')?.style.backgroundImage ?? '').includes('data:image'), `an uploaded image shows as the cover (stored: ${String(got.data).slice(0, 22)}, style: ${$('.cover')?.getAttribute('style')?.slice(0, 80)})`)
    byText('.cover-btns button', 'Reposition').click(); await sleep(200)
    check(!!$('.cover.moving'), 'Reposition lets you drag the image')
    byText('.cover-btns button', 'Save position').click(); await sleep(700)
    st = await api('GET', '/ui/state')
    check(typeof st.meta.coverPos?.['project:' + proj.id] === 'number', 'the position is saved')
    byText('.cover-btns button', 'Remove').click(); await sleep(800)
    check(!$('.cover'), 'Remove takes the cover off')
    location.hash = 'home'; await sleep(700)
    byText('.title-tools button', 'Add cover').click(); await sleep(800)
    check(!!$('.cover'), 'Home can have a cover')

    // Drag pages to nest and move them; Duplicate; Trash and Restore.
    const A = await api('POST', '/pages', { title: 'Drag A', section: 'work' })
    const Bp = await api('POST', '/pages', { title: 'Drag B', section: 'work' })
    await sleep(600)
    const rowOf = t => $$('.sb .si').find(r => r.querySelector('.lbl')?.textContent === t && r.draggable)
    const dt = new DataTransfer()
    const fire = (el, type, y) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.top + r.height * y })) }
    fire(rowOf('Drag B'), 'dragstart', 0.5); fire(rowOf('Drag A'), 'dragover', 0.5); await sleep(100); fire(rowOf('Drag A'), 'drop', 0.5); fire(rowOf('Drag B'), 'dragend', 0.5)
    await sleep(800)
    let st2 = await api('GET', '/ui/state')
    check(st2.pages.find(p => p.id === Bp.id)?.parent === A.id, 'dragging a page onto another puts it inside')
    fire(rowOf('Drag B'), 'dragstart', 0.5)
    const workHead = $$('.sec-h').find(h => h.textContent.trim().startsWith('Work'))
    workHead.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
    workHead.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); fire(rowOf('Drag B'), 'dragend', 0.5)
    await sleep(800)
    st2 = await api('GET', '/ui/state')
    check(!st2.pages.find(p => p.id === Bp.id)?.parent, 'dropping on the Work title moves it back to the top')
    fire(rowOf('Drag B'), 'dragstart', 0.5); fire(rowOf('Drag A'), 'dragover', 0.1); await sleep(100); fire(rowOf('Drag A'), 'drop', 0.1); fire(rowOf('Drag B'), 'dragend', 0.5)
    await sleep(800)
    st2 = await api('GET', '/ui/state')
    const ia = st2.pages.find(p => p.id === A.id).index, ib = st2.pages.find(p => p.id === Bp.id).index
    check(ib < ia && !st2.pages.find(p => p.id === Bp.id)?.parent, 'dropping near the top edge puts it before')

    rowOf('Drag A').querySelector('.tail span[title^="Delete"]').click(); await sleep(200)
    await clickItem('Duplicate'); await sleep(900)
    st2 = await api('GET', '/ui/state')
    check(st2.pages.some(p => p.title === 'Drag A (copy)'), 'Duplicate makes a copy')
    rowOf('Drag A').querySelector('.tail span[title^="Delete"]').click(); await sleep(200)
    await clickItem('Move to Trash'); await sleep(800)
    byText('.sb-bottom .si', 'Trash').click()
    await waitFor(() => $$('.xtrash').some(r => r.textContent.includes('Drag A')), 4000)
    const trashed = $$('.xtrash').find(r => r.textContent.includes('Drag A'))
    check(!!trashed, 'the Trash lists the deleted page')
    byText('.xtrash button', 'Restore').click(); await sleep(900)
    st2 = await api('GET', '/ui/state')
    check(st2.pages.some(p => p.id === A.id), 'Restore brings it back')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200)

    // Page history, fonts, small text and lock.
    await api('PATCH', `/pages/${A.id}`, { markdown: 'Version one.' })
    await api('PATCH', `/pages/${A.id}`, { markdown: 'Version two.' })
    location.hash = 'page:' + A.id; await waitFor(() => $('.bn-editor')); await sleep(600)
    const more = () => $$('.top .ib').find(b => b.title === 'More').click()
    more(); await sleep(250)
    await clickItem('Page history'); await sleep(800)
    check($$('.xhist-list .mi').length >= 1, 'Page history lists earlier versions')
    check(document.querySelector('.xhist-doc')?.textContent.includes('Version one'), 'and previews them')
    byText('.xhist-bar button', 'Restore version').click(); await sleep(1200)
    const restored = await api('GET', `/pages/${A.id}`)
    check(restored.markdown.includes('Version one'), 'Restore version brings the old text back')
    more(); await sleep(250)
    byText('.xfonts button', 'Serif').click(); await sleep(700)
    check(!!$('.page.f-serif'), 'Serif changes the page font')
    await clickItem('Small text'); await sleep(700)
    check(!!$('.page.small-text'), 'Small text makes it smaller')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200)
    more(); await sleep(250)
    await clickItem('Lock page'); await sleep(900)
    check($('.bn-editor')?.getAttribute('contenteditable') === 'false', 'Lock page stops editing')
    more(); await sleep(250)
    await clickItem('Lock page'); await sleep(900)
    check($('.bn-editor')?.getAttribute('contenteditable') === 'true', 'and unlocking allows it again')

    // ⌘K finds pages.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); await sleep(250)
    const find = $('.tfind input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(find, 'CX Dash'); find.dispatchEvent(new Event('input', { bubbles: true })); await sleep(250)
    check($$('.tfind .mi').some(m => m.textContent.includes('CX Dashboard')), 'search finds pages')
  } catch (e) {
    log('FAIL script error: ' + (e && e.stack ? e.stack : e)); failures++
  }
  native({ native: 'done', failures })
})()
