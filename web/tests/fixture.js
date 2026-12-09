// Seeds an empty scratch database with the prototype's sample data, through the real API,
// so the app and the prototype can be compared screen by screen.
// THINGS4_NO_SEED=1 THINGS4_FAKE_EVENTS=1 THINGS4_DB=<new file> Things4 --webtest web/tests/fixture.js
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  const api = (m, p, b) => window.__thingsAPI(m, p, b)
  const icons = {}
  try {
    const area = async (title, icon) => { const a = await api('POST', '/areas', { title }); icons[a.id] = icon; return a.id }
    const life = await area('Life', '🏡'), work = await area('Work', '💼'), learning = await area('Learning', '📚')
    const project = async (title, icon, areaID, notes, extra = {}) => {
      const p = (await api('POST', '/projects', { title, area: areaID, notes, ...extra }))[0]; icons[p.id] = icon; return p.id
    }
    const bank = await project('Bank reconciliation', '🏦', work, '# Goal\nClose November by Friday.\n- Statements are in the shared drive\n- Variance notes go to Sam', { deadline: 'in 3 days' })
    const meta = await project('Metabase clean-up', '📊', work, 'Retire stale questions and rename collections by team.')
    const jobs = await project('Job application site', '🧑‍💻', life, '# Why\nA small site with my CV, two case studies and a contact form.\n# Done when\n- [ ] Domain bought\n- [ ] Two case studies live\n- [x] Design picked')
    const writing = await project('Writing', '✍️', life, 'One essay a month. Drafts live here first.')
    const rust = await project('Rust in 30 days', '🦀', learning, 'Book + exercises, 30 minutes a day.')
    await project('Move flat', '📦', life, 'Somewhere closer to the office next year.', { when: 'someday' })
    const content = await api('POST', `/projects/${jobs}/headings`, { title: 'Content' })
    const build = await api('POST', `/projects/${jobs}/headings`, { title: 'Build' })

    const todo = async (o) => {
      const body = { title: o.title }
      if (o.list) body['list-id'] = o.list
      if (o.area && !o.list) body['list-id'] = o.area
      if (o.heading) body['heading-id'] = o.heading
      for (const k of ['when', 'deadline', 'tags', 'notes', 'priority', 'estimate', 'state', 'person', 'agent', 'reminder']) if (o[k] !== undefined) body[k] = o[k]
      if (o.checklist) body['checklist-items'] = o.checklist
      if (o.waiting) body['waiting-on'] = o.waiting
      const t = (await api('POST', '/tasks', body))[0]
      const patch = {}
      if (o.leftOff) patch['left-off'] = o.leftOff
      if (o.done) patch.completed = true
      if (o.trashed) await api('DELETE', `/tasks/${t.id}`)
      if (Object.keys(patch).length) await api('PATCH', `/tasks/${t.id}`, patch)
      if (o.ask) await api('POST', `/tasks/${t.id}/comments`, { text: o.ask[1], kind: 'question', agent: o.ask[0] })
      return t.id
    }
    await todo({ title: 'Download November statements', list: bank, when: 'today', priority: 'high', estimate: '20', done: true })
    const match = await todo({ title: 'Match card payments to invoices', list: bank, when: 'today', priority: 'high', estimate: '90', deadline: 'tomorrow', tags: ['Finance'], checklist: ['Stripe', 'Paystack', 'Bank transfers'], state: 'in-progress', leftOff: 'Stripe done; next: Paystack batch from 14 Nov' })
    const full = await api('GET', `/tasks/${match}`)
    await api('PATCH', `/tasks/${match}`, { 'toggle-checklist-item': full.checklist[2].id })
    await todo({ title: 'Q4 numbers', list: bank, waiting: 'Sam' })
    await todo({ title: 'Write variance notes', list: bank, deadline: 'in 3 days', estimate: '45' })
    await todo({ title: 'Archive questions nobody opened in 90 days', list: meta, estimate: '30', tags: ['Quick'] })
    await todo({ title: 'Fix the broken revenue question', list: meta, priority: 'medium', tags: ['Bug'], when: 'today', agent: 'Codex',
      ask: ['Codex', 'The question joins on the old invoices table. Should I point it at invoices_v2, or keep both until month end?'] })
    await todo({ title: 'PowerBI access', list: meta, waiting: 'Henry' })
    await todo({ title: 'Rename collections by team', list: meta, state: 'backlog' })
    await todo({ title: 'Write the CX dashboard case study', list: jobs, heading: content.id, estimate: '120', tags: ['Writing'], priority: 'medium' })
    await todo({ title: 'Second case study: bank reconciliation tool', list: jobs, heading: content.id, estimate: '120', tags: ['Writing'] })
    await todo({ title: 'Contact form spam check', list: jobs, heading: build.id, tags: ['Bug'], agent: 'Copilot', state: 'in-progress' })
    await todo({ title: 'Pick a domain', list: jobs, heading: build.id, when: 'in 2 days' })
    await todo({ title: 'Pick a design', list: jobs, heading: build.id, done: true })
    await todo({ title: 'Outline: what I learned from three years of dashboards', list: writing, when: 'evening', estimate: '45', tags: ['Writing'] })
    await todo({ title: 'Edit the December essay', list: writing, when: 'in 4 days' })
    await todo({ title: 'Chapter 4: ownership', list: rust, when: 'evening', estimate: '30', tags: ['Learning'] })
    await todo({ title: 'Exercises: borrowing', list: rust, estimate: '30' })
    await todo({ title: 'Renew passport', area: life, deadline: (() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })(), priority: 'medium', tags: ['Errand'], when: 'today', notes: 'Photos from the booth at the post office.' })
    await todo({ title: 'Buy groceries', area: life, when: 'today', tags: ['Errand'], checklist: ['Eggs', 'Spinach', 'Rice', 'Coffee'], agent: 'Plain',
      ask: ['Plain', 'I can order these for delivery tonight between 6 and 8. Want me to go ahead?'] })
    await todo({ title: 'Call mum', area: life, when: 'evening' })
    await todo({ title: 'Morning drills', area: life, when: 'today', estimate: '20', tags: ['Health'] })
    await todo({ title: 'Send Tolu the deck', area: work, when: 'today', person: 'Tolu', priority: 'medium', estimate: '15', tags: ['Email'] })
    await todo({ title: 'Book dentist', tags: ['Errand'] })
    await todo({ title: 'Look into standing desk options' })
    await todo({ title: 'Reply to the recruiter', tags: ['Email'], deadline: 'in 2 days' })
    await todo({ title: 'Read DDIA chapter 5', tags: ['Learning'] })
    await todo({ title: 'Pay council tax', area: life, when: 'tomorrow 9am', tags: ['Finance'] })
    await todo({ title: '1:1 notes for Feyikemi', area: work, when: 'tomorrow', person: 'Feyikemi' })
    await todo({ title: 'Plan Christmas trip', area: life, when: 'in 6 days' })
    await todo({ title: 'Quarterly goals draft', area: work, when: 'in 12 days', deadline: 'in 16 days', priority: 'medium' })
    await todo({ title: 'Learn to make sourdough', when: 'someday' })
    await todo({ title: 'A weekend in Lisbon', area: life, when: 'someday' })
    await todo({ title: 'Clear old Drive files', area: work, estimate: '30' })
    for (const t of ['Submit expense report', 'Gym', 'Fix Metabase filter on the churn question', 'Send invoice', 'Water plants', 'Review the export job PR', 'Draft newsletter']) await todo({ title: t, area: life, done: true })
    await todo({ title: 'Old idea for a podcast', trashed: true })
    await api('POST', '/ideas', { title: 'Tide: flashcards from PDFs', stage: 'researching', area: learning, notes: 'Turn any PDF chapter into spaced-repetition cards.\n# Research\n- Anki import is a zip with SQLite inside' })
    await api('POST', '/ideas', { title: 'Personal finance tracker', stage: 'raw', area: life, notes: 'Pull bank CSVs into one view. Monthly budget against actual.' })
    await api('POST', '/ideas', { title: 'Habit streak widget', stage: 'ready', area: life, notes: 'A tiny widget showing streaks from repeating to-dos.' })
    await api('POST', '/scratchpad', { text: '# Monday brain dump\nMetabase clean-up:\n- archive old revenue questions\n- ask Tolu which dashboards CX still uses\nwaiting on Henry for PowerBI access\nemail the recruiter back by friday !!\nwip: variance notes for November\nprep the ops review deck 2h' })
    // Work pages, as in the prototype's Work section.
    const cx = await api('POST', '/pages', { title: 'CX Dashboard', section: 'work', icon: '📊', markdown: '# Why\nSupport leads can’t see first response time in business hours.\n## Metrics\n- First response time\n- Ticket volume by channel\n- CSAT' })
    await api('POST', '/pages', { title: 'Metric definitions', parent: cx.id, icon: '📐', markdown: 'FRT counts business hours only.' })
    await api('POST', '/pages', { title: 'Things 4', section: 'work', icon: '✅', markdown: 'The task app, rebuilt.' })
    await api('PATCH', '/ui/meta', { icons, favorites: [cx.id] })
    log('ok   fixture seeded')
    native({ native: 'done', failures: 0 })
  } catch (e) {
    log('FAIL fixture: ' + (e && e.message) + ' ' + (e && e.stack ? e.stack : e))
    native({ native: 'done', failures: 1 })
  }
})()
