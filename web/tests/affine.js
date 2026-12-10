// The AFFiNE pass: two-way relations, gallery previews, resizable columns, Notion import into the open
// page, popovers that follow their anchor, and the pieces ported from AFFiNE (journal, page
// properties and tags, image and file blocks). Run on a scratch COPY of real data:
// THINGS4_DB=<copy> THINGS4_API_PORT=<free port> Things4 --webtest web/tests/affine.js
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) failures++ }
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const $ = s => document.querySelector(s)
  const $$ = s => [...document.querySelectorAll(s)]
  const api = (m, p, b) => window.__thingsAPI(m, p, b)
  const waitFor = async (fn, ms = 5000) => { for (let i = 0; i < ms / 100; i++) { try { if (fn()) return true } catch { /* not yet */ } await sleep(100) } return false }
  const mouse = (el, type, x, y) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  window.__thingsDryRun = true

  try {
    await waitFor(() => $('.sb'))
    location.hash = 'home'; await sleep(400)
    for (let i = 0; i < 12 && $$('.xtab').length > 1; i++) {
      const tabs = $$('.xtab'); const other = tabs.findIndex(t => !t.classList.contains('on'))
      tabs[other]?.querySelector('.x')?.click(); await sleep(150)
    }

    /* ---------- 1. Two-way relations ---------- */
    const host = await api('POST', '/pages', { title: 'AFFiNE pass', section: 'private' })
    const projects = await api('POST', '/databases', { page: host.id, title: 'Projects', columns: [{ name: 'Name' }] })
    const tasks = await api('POST', '/databases', { page: host.id, title: 'Tasks', columns: [{ name: 'Name' }, { name: 'Project', type: 'relation', db: projects.id }] })
    const rel = tasks.columns.find(c => c.name === 'Project')
    const pa = (await api('POST', `/databases/${projects.id}/rows`, { values: { Name: 'Website' } })).rows[0]
    const pb = (await api('POST', `/databases/${projects.id}/rows`, { values: { Name: 'Garden' } })).rows[0]
    const t1 = (await api('POST', `/databases/${tasks.id}/rows`, { values: { Name: 'Pick a domain', Project: [pa.id] } })).rows[0]
    // Two-way on an existing relation: the partner appears and is filled from the links already there.
    let t = await api('PATCH', `/databases/${tasks.id}`, { columns: tasks.columns.map(c => (c.id === rel.id ? { ...c, 'two-way': true } : c)) })
    const relNow = t.columns.find(c => c.id === rel.id)
    let p = await api('GET', `/databases/${projects.id}`)
    const back = p.columns.find(c => c.id === relNow.back)
    check(!!back && back.type === 'relation' && back.db === tasks.id && back.back === rel.id, 'two-way: the other database gets a partner relation column')
    check(back?.name === 'Tasks', 'named after the database it links from')
    check(JSON.stringify(p.rows.find(r => r.id === pa.id).values[back.id]) === JSON.stringify([t1.id]), 'existing links show on the other side at once')
    // Linking from this side links back.
    const t2 = (await api('POST', `/databases/${tasks.id}/rows`, { values: { Name: 'Plant tomatoes', Project: 'Garden' } })).rows[0]
    p = await api('GET', `/databases/${projects.id}`)
    check((p.rows.find(r => r.id === pb.id).values[back.id] ?? []).includes(t2.id), 'a new row linked by name shows on the linked row')
    await api('PATCH', `/databases/${tasks.id}/rows/${t1.id}`, { values: { Project: [pa.id, pb.id] } })
    p = await api('GET', `/databases/${projects.id}`)
    check((p.rows.find(r => r.id === pb.id).values[back.id] ?? []).includes(t1.id), 'adding a link updates the other side')
    await api('PATCH', `/databases/${tasks.id}/rows/${t1.id}`, { values: { Project: [pb.id] } })
    p = await api('GET', `/databases/${projects.id}`)
    check(!(p.rows.find(r => r.id === pa.id).values[back.id] ?? []).includes(t1.id), 'removing a link removes it on the other side')
    // And editing the partner side updates this one.
    await api('PATCH', `/databases/${projects.id}/rows/${pa.id}`, { values: { [back.id]: [t2.id] } })
    t = await api('GET', `/databases/${tasks.id}`)
    check((t.rows.find(r => r.id === t2.id).values[rel.id] ?? []).includes(pa.id), 'editing the reverse relation updates the original')
    // Deleting a row unlinks it; undo links it again.
    const del = await api('DELETE', `/databases/${tasks.id}/rows/${t2.id}`)
    p = await api('GET', `/databases/${projects.id}`)
    check(!p.rows.some(r => (r.values[back.id] ?? []).includes(t2.id)), 'a deleted row disappears from the other side')
    await api('POST', `/databases/${tasks.id}/changes/${del.change}/undo`, {})
    p = await api('GET', `/databases/${projects.id}`)
    check((p.rows.find(r => r.id === pb.id).values[back.id] ?? []).includes(t2.id), 'undoing the delete links it again')

    // In the page: the column menu shows the switch, and a link made in one table shows in the other.
    location.hash = 'page:' + host.id
    await waitFor(() => $$('.xdb').length >= 2)
    await sleep(500)
    const tasksEl = () => $(`.xdb[data-db="${tasks.id}"]`), projEl = () => $(`.xdb[data-db="${projects.id}"]`)
    tasksEl().querySelector(`th[data-col="${rel.id}"] .xdb-col`).click()
    await waitFor(() => $('.xdb-twoway'))
    check(!!$('.xdb-twoway input:checked') && /Projects/.test($('.xdb-twoway').textContent), 'the relation’s menu shows Two-way: show on Projects, switched on')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(300)
    const t3 = (await api('POST', `/databases/${tasks.id}/rows`, { values: { Name: 'Write copy' } })).rows[0]
    await waitFor(() => tasksEl().querySelector(`[data-row="${t3.id}"]`))
    tasksEl().querySelector(`[data-row="${t3.id}"] td.t-relation .xdb-pick`)?.click()
    await waitFor(() => $('.pop .xdb-plist'))
    const pick = [...$$('.pop .xdb-plist .mi')].find(m => m.textContent.includes('Website'))
    check(!!pick, 'the relation picker lists the other database’s rows')
    pick?.click(); await sleep(200)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    const shown = await waitFor(() => [...projEl().querySelectorAll(`[data-row="${pa.id}"] .xdb-chip`)].some(c => c.textContent.includes('Write copy')))
    check(shown, 'a link picked in Tasks shows in the Projects table')
    // Switching it off removes the partner column.
    t = await api('GET', `/databases/${tasks.id}`)
    await api('PATCH', `/databases/${tasks.id}`, { columns: t.columns.map(c => (c.id === rel.id ? { ...c, 'two-way': false } : c)) })
    p = await api('GET', `/databases/${projects.id}`); t = await api('GET', `/databases/${tasks.id}`)
    check(!p.columns.some(c => c.id === back.id) && !t.columns.find(c => c.id === rel.id).back, 'switching two-way off removes the partner column')

    /* ---------- 2. Gallery previews ---------- */
    const g = await api('POST', '/databases', { page: host.id, title: 'Moodboard', columns: [{ name: 'Name' }] })
    await api('PATCH', `/databases/${g.id}`, { views: [{ id: 'vg', name: 'Gallery', type: 'gallery' }] })
    const gi = (await api('POST', `/databases/${g.id}/rows`, { values: { Name: 'With a picture' } })).rows[0]
    const gt = (await api('POST', `/databases/${g.id}/rows`, { values: { Name: 'With words' } })).rows[0]
    await api('POST', `/databases/${g.id}/rows`, { values: { Name: 'Empty' } })
    await api('PATCH', `/databases/${g.id}/rows/${gi.id}`, { markdown: `Seen in Lisbon.\n\n![tiles](${PNG})` })
    await api('PATCH', `/databases/${g.id}/rows/${gt.id}`, { markdown: '# Notes\nFirst line of the notes\n- a bullet' })
    const gd = await api('GET', `/databases/${g.id}`)
    check(gd.rows.find(r => r.id === gi.id).preview?.image === PNG, 'a row’s page image comes back as its preview')
    check(/First line of the notes/.test(gd.rows.find(r => r.id === gt.id).preview?.text ?? ''), 'and its first lines of text')
    const gEl = () => $(`.xdb[data-db="${g.id}"]`)
    await waitFor(() => gEl()?.querySelector(`[data-row="${gi.id}"] .xdb-card-top img`))
    check(gEl()?.querySelector(`[data-row="${gi.id}"] .xdb-card-top img`)?.getAttribute('src') === PNG, 'the gallery card shows the page’s image')
    check(/First line of the notes/.test(gEl()?.querySelector(`[data-row="${gt.id}"] .xdb-card-lines`)?.textContent ?? ''), 'and the first lines of a page without one')
    gEl()?.scrollIntoView({ block: 'center' }); await sleep(300)

    /* ---------- 3. Popovers follow their anchor ---------- */
    const st = await api('POST', '/databases', { page: host.id, title: 'Status board', columns: [{ name: 'Name' }, { name: 'Status', type: 'status' }] })
    await api('POST', `/databases/${st.id}/rows`, { values: { Name: 'One' } })
    const stEl = () => $(`.xdb[data-db="${st.id}"]`)
    await waitFor(() => stEl()?.querySelector('.xdb-pick'))
    stEl().scrollIntoView({ block: 'center' }); await sleep(300)
    const anchor = stEl().querySelector('tbody .xdb-pick') ?? stEl().querySelector('.xdb-pick')
    anchor.click()
    await waitFor(() => $('.pop'))
    await sleep(100)
    const before = { pop: $('.pop').getBoundingClientRect().top, a: anchor.getBoundingClientRect().bottom }
    // Content above the database grows: the anchor moves down; the menu should move with it.
    const spacer = document.createElement('div'); spacer.style.height = '60px'
    stEl().parentElement.insertBefore(spacer, stEl())
    await sleep(150)
    const after = { pop: $('.pop').getBoundingClientRect().top, a: anchor.getBoundingClientRect().bottom }
    check(Math.abs((after.pop - before.pop) - (after.a - before.a)) < 2 && Math.abs(after.a - before.a) > 30, `a popover moves with its anchor when content moves (${Math.round(after.a - before.a)}px)`)
    document.getElementById('scroll')?.scrollBy(0, 40); await sleep(150)
    check(Math.abs($('.pop').getBoundingClientRect().top - anchor.getBoundingClientRect().bottom - 4) < 2 || Math.abs(anchor.getBoundingClientRect().top - $('.pop').getBoundingClientRect().bottom - 4) < 2, 'and when the page scrolls')
    spacer.remove()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200)

    /* ---------- 4. Resizable columns ---------- */
    const cp = await api('POST', '/pages', { title: 'Columns', section: 'private' })
    location.hash = 'page:' + cp.id
    await waitFor(() => window.__thingsEditor && $('.bn-editor') && location.hash.includes(cp.id))
    await sleep(800)
    const ed = window.__thingsEditor
    ed.replaceBlocks(ed.document, [{ type: 'columnList', children: [
      { type: 'column', children: [{ type: 'paragraph', content: 'Left column' }] },
      { type: 'column', children: [{ type: 'paragraph', content: 'Right column' }] }] }])
    await waitFor(() => $$('.xcol-resize').length >= 2)
    const cols = $$('.page-editor .xcol-frame')
    const handle = cols[1]?.querySelector('.xcol-resize')
    check(!!handle && getComputedStyle(handle).display !== 'none', 'the second column has a resize handle on its edge')
    const w0 = cols[0].getBoundingClientRect().width, w1 = cols[1].getBoundingClientRect().width
    const hr = handle.getBoundingClientRect()
    mouse(handle, 'mousedown', hr.left + 7, hr.top + 10)
    mouse(window, 'mousemove', hr.left + 7 + 120, hr.top + 10)
    mouse(window, 'mouseup', hr.left + 7 + 120, hr.top + 10)
    await sleep(300)
    const n0 = cols[0].getBoundingClientRect().width, n1 = cols[1].getBoundingClientRect().width
    check(n0 > w0 + 80 && n1 < w1 - 80, `dragging it makes the left column wider (${Math.round(w0)} → ${Math.round(n0)})`)
    const list = ed.document[0]
    const widths = list.children.map(c => Number(c.props.width))
    check(widths[0] > widths[1] && Math.abs(widths[0] + widths[1] - 2) < 0.01, `the widths are saved on the columns (${widths.map(w => w.toFixed(2)).join(' / ')})`)
    await sleep(1200)
    const saved = await api('GET', `/pages/${cp.id}`)
    check(JSON.stringify(saved.blocks).includes('"width":' + widths[0]), 'and saved with the page')
    // Reopen: the widths come back.
    location.hash = 'home'; await sleep(500); location.hash = 'page:' + cp.id
    await waitFor(() => $$('.page-editor .xcol-frame').length === 2); await sleep(500)
    const rc = $$('.page-editor .xcol-frame')
    check(rc[0].getBoundingClientRect().width > rc[1].getBoundingClientRect().width + 80, 'reopened, the columns keep their widths')

    /* ---------- 5. Notion import goes under the open page ---------- */
    const folder = decodeURIComponent(location.pathname).replace(/\/dist\/index\.html$/, '/tests/fixtures/notion-export')
    location.hash = 'page:' + host.id; await sleep(600)
    window.__thingsLastNative = null
    native({ native: 'importNotion', path: folder, section: 'private', parent: host.id })
    await waitFor(() => window.__thingsLastNative, 8000)
    const r = window.__thingsLastNative
    check(r?.ok && r.pages === 2, `the export imports (${JSON.stringify(r)})`)
    const s = await api('GET', '/ui/state')
    const trip = s.pages.find(x => x.id === r?.page)
    check(trip?.title === 'Trip plan' && trip.parent === host.id, 'its top page lands inside the open page, not at the top of the section')
    check(s.pages.some(x => x.title === 'Packing list' && x.parent === trip?.id), 'with its own sub-page under it')

    /* ---------- B. Ported from AFFiNE ---------- */
  } catch (e) {
    log('FAIL affine: ' + (e && e.message) + ' ' + (e && e.stack ? e.stack : e))
    failures++
  }
  window.__thingsDryRun = false
  native({ native: 'done', failures })
})()
