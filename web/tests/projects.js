// Projects as pages: groups, project properties, the home (priorities, standing, body),
// sub-pages and meetings. Run on a scratch database: Things4 --webtest web/tests/projects.js
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) failures++ }
  const api = (m, p, b) => window.__thingsAPI(m, p, b)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  try {
    const rank = await api('POST', '/areas', { title: 'Rank', section: 'work', icon: '🏦' })
    check(rank.section === 'work' && rank.icon === '🏦', 'an area is a group in a section, with an icon')
    const again = await api('POST', '/areas', { title: 'Rank' })
    check(again.id === rank.id, 'the same area title returns the existing group')
    const moved = await api('PATCH', `/areas/${rank.id}`, { section: 'personal' })
    check(moved.section === 'personal', 'a group can move between sections')
    await api('PATCH', `/areas/${rank.id}`, { section: 'work' })

    const recon = (await api('POST', '/projects', { title: 'recon test', area: rank.id }))[0]
    const p = await api('PATCH', `/tasks/${recon.id}`, { status: 'ongoing', agent: 'Work', repo: '~/Documents/code/recon', icon: '🧾' })
    check(p['project-status'] === 'ongoing' && p.agent === 'Work' && p.repo === '~/Documents/code/recon' && p.icon === '🧾', 'project status, agent, repo and icon')

    let home = await api('GET', `/projects/${recon.id}/home`)
    check(home.priorities === '' && home.standing === '' && Array.isArray(home.meetings), 'a new project has an empty home')
    home = await api('PATCH', `/projects/${recon.id}/home`, { priorities: '1. Health check passing', standing: 'Live in production.', agent: 'Work', markdown: '## Notes\nFinance runs daily.' })
    check(home.priorities.includes('Health check') && home.standing === 'Live in production.' && home['standing-by'] === 'Work' && !!home['standing-at'], 'priorities and Where it stands save, stamped with who and when')
    check(home.markdown.includes('Finance runs daily'), 'the home body saves as Markdown')
    const byTitle = await api('GET', '/projects/recon test/home')
    check(byTitle.project.id === recon.id, 'a project home can be read by title')

    const sub = await api('POST', '/pages', { title: 'Finance templates spec', parent: recon.id, markdown: 'Spec.' })
    home = await api('GET', `/projects/${recon.id}/home`)
    check(home.pages.some(x => x.id === sub.id), 'a page made with parent = project is a sub-page of it')
    const pages = await api('GET', '/pages')
    check(!pages.some(x => x.id === recon.id), 'the project’s own body isn’t listed as a separate page')

    const m1 = await api('POST', `/projects/${recon.id}/meetings`, { url: 'https://wisprflow.ai/r/abc' })
    check(m1.status === 'reading' && m1.source === 'Wispr Flow', 'a pasted Wispr Flow link makes a “reading” row')
    const m2 = await api('POST', `/projects/${recon.id}/meetings`, { url: 'https://wisprflow.ai/r/abc' })
    check(m2.id === m1.id, 'the same link twice opens the existing row')
    const filled = await api('PATCH', `/meetings/${m1.id}`, { title: 'Alerts review', date: '2026-12-09', summary: 'Cut the message to 10 lines', status: 'ready' })
    check(filled.title === 'Alerts review' && filled.status === 'ready', 'the agent fills a meeting in')
    const failed = await api('POST', `/projects/${recon.id}/meetings`, { url: 'https://wisprflow.ai/r/private' })
    await api('PATCH', `/meetings/${failed.id}`, { status: 'failed', problem: 'Couldn’t open the link' })
    const list = await api('GET', `/projects/${recon.id}/meetings`)
    check(list.length === 2 && list.some(x => x.problem === 'Couldn’t open the link'), 'meetings list with problems')
    await api('DELETE', `/meetings/${failed.id}`)
    check((await api('GET', `/projects/${recon.id}/meetings`)).length === 1, 'a meeting can be deleted')
    const st = await api('GET', '/ui/state')
    check(st.areas.find(a => a.id === rank.id)?.section === 'work', 'the interface sees groups with their section')
    // The sidebar: Work › Rank › recon › its pages, with ∞ for ongoing.
    location.hash = 'home'; await sleep(900)
    const rows = [...document.querySelectorAll('.sb .si')]
    const at = t => rows.findIndex(r => r.querySelector('.lbl')?.textContent === t)
    const work = [...document.querySelectorAll('.sb .sec-h')].find(h => h.textContent.startsWith('Work'))
    const workRows = work ? [...work.parentElement.querySelectorAll('.si')].map(r => r.querySelector('.lbl')?.textContent) : []
    check(workRows.includes('Rank') && workRows.includes('recon test') && workRows.includes('Finance templates spec'), 'Work › Rank › recon › its sub-page in the sidebar')
    check(at('Rank') < at('recon test') && at('recon test') < at('Finance templates spec'), 'in tree order')
    check(rows[at('recon test')]?.querySelector('.xongo')?.textContent === '∞', 'an ongoing project shows ∞')
    check(!!rows[at('recon test')]?.closest('.tree.d1') && !!rows[at('Finance templates spec')]?.closest('.tree.d2'), 'guide lines for each level')
    // Icons, as in Notion: Emoji / Icons / Upload, with Remove.
    location.hash = 'page:' + sub.id; await sleep(900)
    ;[...document.querySelectorAll('.title-tools button')].find(b => b.textContent.includes('Add icon'))?.click(); await sleep(400)
    check(!!document.querySelector('.xip-tabs') && document.querySelectorAll('.xip-grid .em').length > 500, 'Add icon opens the picker with every emoji')
    ;[...document.querySelectorAll('.xip-tabs button')].find(b => b.textContent === 'Icons').click(); await sleep(300)
    const filter = document.querySelector('.xip-filter input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(filter, 'bank'); filter.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300)
    const hit = document.querySelector('.xip-grid .ic'); check(!!hit, 'the Icons tab filters monochrome icons')
    hit.click(); await sleep(900)
    let pg = (await api('GET', '/pages')).find(x => x.id === sub.id)
    check(pg.icon?.startsWith('ph:') && !!document.querySelector('.sb .si .ic svg.xglyph'), 'a monochrome icon is saved and drawn in the sidebar')
    document.querySelector('.icon-big').click(); await sleep(400)
    ;[...document.querySelectorAll('.xip-tabs button')].find(b => b.textContent === 'Upload').click(); await sleep(200)
    const c = document.createElement('canvas'); c.width = c.height = 300; c.getContext('2d').fillRect(0, 0, 300, 300)
    const file = new File([await (await fetch(c.toDataURL('image/png'))).blob()], 'logo.png', { type: 'image/png' })
    const input = document.querySelector('.xip-upbtn input'); const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true })); await sleep(1200)
    pg = (await api('GET', '/pages')).find(x => x.id === sub.id)
    check(pg.icon?.startsWith('img:data:image/png') && pg.icon.length < 60000 && !!document.querySelector('.sb .si .ic img.xglyph-img'), 'an uploaded image (a logo) becomes the icon, kept small')
    document.querySelector('.icon-big').click(); await sleep(400)
    ;[...document.querySelectorAll('.xip-tabs button')].find(b => b.textContent === 'Remove').click(); await sleep(800)
    check(!(await api('GET', '/pages')).find(x => x.id === sub.id).icon, 'Remove clears the icon')
    // Your own picture shows wherever you appear (here: the page's activity faces).
    const px = document.createElement('canvas'); px.width = px.height = 8; px.getContext('2d').fillRect(0, 0, 8, 8)
    await api('PATCH', '/ui/meta', { youImage: px.toDataURL('image/png') })
    await api('PATCH', `/pages/${sub.id}`, { markdown: 'Spec.\nA line you wrote.' })
    location.hash = 'page:' + sub.id; await sleep(1200)
    check(!![...document.querySelectorAll('.xpa .av img')].find(i => i.src.startsWith('data:image/png')), 'your own picture shows as your face')
    await api('PATCH', '/ui/meta', { youImage: '' })
    // Settings, as in Notion: a sheet with sections; changes save at once; search; Esc closes.
    window.__thingsSettings('prefs'); await sleep(700)
    check(!!document.querySelector('.xs-sheet') && document.querySelector('.xs-body h1')?.textContent === 'Preferences', 'Settings opens as a sheet on Preferences')
    const dockBefore = (await api('GET', '/settings')).dockBadge
    const dockRow = [...document.querySelectorAll('.xs-row')].find(r => r.textContent.includes('Count on the Dock icon'))
    dockRow.querySelector('.xs-toggle').click(); await sleep(500)
    check((await api('GET', '/settings')).dockBadge === !dockBefore, 'a toggle saves straight away')
    dockRow.querySelector('.xs-toggle').click(); await sleep(400)
    const sin = document.querySelector('.xs-search input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(sin, 'theme'); sin.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300)
    check([...document.querySelectorAll('.xs-row .t')].some(t => t.textContent === 'Theme'), 'searching settings finds Theme')
    ;[...document.querySelectorAll('.xs-item')].find(b => b.textContent.includes('Connections')).click(); await sleep(500)
    check(document.querySelectorAll('.xs-row').length >= 5 && !!document.querySelector('.xs-dot'), 'Connections lists what Dee reads, with a status dot each')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(300)
    check(!document.querySelector('.xs-sheet'), 'Esc closes Settings')
    // Briefs: a weekly brief with stats, time, feedback; the old daily shape still works.
    const wk = await api('PUT', '/brief', { kind: 'weekly', period: '2026-W50', markdown: 'A heavy work week that squeezed study.',
      stats: [{ value: '34 / 41', label: 'to-dos done', change: '+6' }, { value: '6.5h', label: 'studied in Tide', change: '−3.5h' }],
      sections: [{ name: 'Work', minutes: 1260 }, { name: 'School', minutes: 390 }], feedback: [{ agent: 'School', text: 'Tide planned 10h; you did 6.5.' }] })
    check(wk.kind === 'weekly' && wk.period === '2026-W50' && wk.stats.length === 2, 'a weekly brief saves with its blocks')
    const daily = await api('PUT', '/brief', { markdown: 'Morning.' })
    check(daily.kind === 'daily' && daily.markdown === 'Morning.', 'the old daily shape still works')
    let badPeriod = false
    try { await api('PUT', '/brief', { kind: 'weekly', period: 'next week', markdown: 'x' }) } catch { badPeriod = true }
    check(badPeriod, 'a bad period is refused')
    location.hash = 'briefs'; await sleep(1200)
    ;[...document.querySelectorAll('.xbr-tabs button')].find(b => b.textContent === 'Weekly')?.click(); await sleep(800)
    check(!!document.querySelector('.xbr-stats .st') && document.querySelector('.xbr-stats em.dn')?.textContent === '−3.5h' && document.querySelectorAll('.xbr-bars .bar').length === 2 && !!document.querySelector('.xbr-fb'),
      'Briefs › Weekly shows the stats (down in red), where the time went and each agent’s feedback')
    // Agent notifications: the same message id is posted once.
    const n1 = await api('POST', '/ui/notify', { title: 'Work', body: 'Test note', page: 'agent:Work', id: 'test-' + Date.now() })
    check(n1.ok && !n1.duplicate, 'an agent message can post a desktop notification')
    // Opening files: only inside the home folder.
    let refused = false
    try { await api('POST', '/ui/open', { path: '/etc/hosts' }) } catch (e) { refused = /home folder/.test(e.message) }
    check(refused, 'opening a file outside the home folder is refused')
    // The workspace logo: pick an emoji.
    document.querySelector('.ws-badge').click(); await sleep(300)
    document.querySelector('.xemo-grid button')?.click(); await sleep(700)
    check(!!(await api('GET', '/ui/state')).meta.workspaceIcon && document.querySelector('.ws-badge.custom'), 'the workspace icon can be changed')
    check(!document.querySelector('.invite'), 'no Invite agents card in the sidebar')
    await sleep(10)
  } catch (e) {
    log('FAIL script error: ' + (e && e.message) + ' ' + (e && e.stack)); failures++
  }
  native({ native: 'done', failures })
})()
