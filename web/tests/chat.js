// Plain's chat in Things 4 (needs Plain running): Things4 --webtest web/tests/chat.js
(async () => {
  const native = m => window.webkit.messageHandlers.things.postMessage(m)
  const log = text => native({ native: 'log', text })
  let failures = 0
  const check = (ok, label) => { log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) failures++ }
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const $ = s => document.querySelector(s)
  const $$ = s => [...document.querySelectorAll(s)]
  const waitFor = async (fn, ms = 15000) => { for (let i = 0; i < ms / 100; i++) { if (fn()) return true; await sleep(100) } return false }
    try {
    await waitFor(() => $('.sb'))
    // Tabs from an earlier run are restored (as in Notion), so start from Home.
    location.hash = 'home'; await sleep(500)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }))
    await sleep(300)
    check(!!$('.xc.on'), '⌘J opens the chat panel')
    check($$('.xc-face').length === 4, 'the panel shows Plain, Work, School and Career')
    check(!!$('.xc-chip'), 'the panel shows what you’re looking at')
    // The chat is native now: Plain's conversation drawn by Things (nothing here sends a message).
    const loaded = await waitFor(() => $('.xc .xmsgs') && ($('.xc .xm-ag') || $('.xc .xm-you') || $('.xc .xm-empty h3')))
    check(loaded, 'Plain’s conversation loads natively in the panel (no iframe)')
    check(!$('.xc iframe'), 'there is no embedded Plain page')
    check(!!$('.xc .xcomp textarea'), 'the panel has the composer')
    // Replies read as words: no raw fences, Telegram escapes or Markdown tables; nothing wider than the panel.
    await sleep(800)
    const words = $$('.xc .xm-txt, .xc .xm-you').map(e => e.textContent).join('\n')
    check(!/```|\\[.\-()!]|^\|.*\|$/m.test(words), 'replies show no raw Markdown or escapes')
    check(!$$('.xc .xm-you').some(e => /^(Wren|Plain): /.test(e.textContent)), 'Plain’s old relayed words aren’t shown as yours')
    const panel = $('.xc .xmsgs')
    check(panel && !$$('.xc .xmsgs *').some(e => e.getBoundingClientRect().right > panel.getBoundingClientRect().right + 1 && !e.closest('.xm-table')), 'nothing spills past the panel')
    check(!/^Wren: /.test(($('.xc-who .sub')?.textContent ?? '').replace(/^· /, '')), 'the chat’s title isn’t a relayed message')
    $$('.xc-face')[1].click(); await sleep(300)
    check($('.xc-face.on')?.title === 'Work', 'clicking Work switches the chat to Work')
    check(await waitFor(() => $('.xc .xm-ag') || $('.xc .xm-you') || $('.xc .xm-empty h3')), 'Work’s conversation loads too')
    $('.xc-who').click(); await sleep(400)
    check(!!$('.xc-hist'), 'the header opens the agent’s chats')
    $('.xc-who').click(); await sleep(100)
    location.hash = 'agent:Plain'; await sleep(1200)
    check(!!$('.xcp .xconv'), 'Plain’s page opens on its Chat tab, natively')
    check(!!$('.xcp-threads button'), 'with its chats as tabs')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true })); await sleep(300)
    check(!$('.xc.on'), '⌘J closes the panel again')
    // On an agent's own page the page is the chat: ⌘J goes to its composer, never a second chat.
    location.hash = 'agent:School'; await sleep(700)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true })); await sleep(400)
    check(!$('.xc.on') && document.activeElement?.tagName === 'TEXTAREA', '⌘J on an agent page focuses its chat instead of opening a second one')
    // Claude Code sessions (read-only here: nothing is sent to a real terminal).
    const answer = await window.__thingsAPI('GET', '/plain/api/code-sessions')
    const sessions = Array.isArray(answer) ? answer : answer?.sessions
    check(Array.isArray(sessions), `Things can list Claude Code sessions through Plain (${Array.isArray(sessions) ? sessions.length : 'none'})`)
    const st = await window.__thingsAPI('GET', '/ui/state')
    const proj = st.tasks.find(t => t.type === 'project' && t.status === 'open' && st.tasks.some(c => c['project-id'] === t.id && c.status === 'open'))
    await window.__thingsAPI('PATCH', `/tasks/${proj.id}`, { repo: '~/Documents/code/things-4/things4' })
    location.hash = 'project:' + proj.id; await sleep(900)
    check(/Code\s*Linked/.test(document.body.textContent), 'the project page says its code is linked')
    check(!/Ghostty|terminal|no tab open/i.test(document.querySelector('.main, main')?.textContent ?? document.body.textContent), 'and shows no terminal or session controls')
    const child = (await window.__thingsAPI('GET', '/ui/state')).tasks.find(t => t['project-id'] === proj.id && t.status === 'open' && t.type === 'to-do')
    check(child.repo === '~/Documents/code/things-4/things4', 'its to-dos carry the folder for agents')
    window.__thingsOpenPeek(child.id); await sleep(500)
    check(!$('.xsendcc') && !/Send to Claude Code/.test($('.peek')?.textContent ?? ''), 'the task peek has no Send to Claude Code')
  } catch (e) {
    log('FAIL script error: ' + (e && e.stack ? e.stack : e)); failures++
  }
  native({ native: 'done', failures })
})()
