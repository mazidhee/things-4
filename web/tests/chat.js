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
  const seen = []
  window.addEventListener('message', e => { if (e.data?.type) seen.push({ type: e.data.type, origin: e.origin }) })
  try {
    await waitFor(() => $('.sb'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }))
    await sleep(300)
    check(!!$('.xc.on'), '⌘J opens the chat panel')
    check($$('.xc-face').length === 4, 'the panel shows Plain, Work, School and Career')
    check(!!$('.xc-chip'), 'the panel shows what you’re looking at')
    const frame = $('.xc-frame')
    check(frame?.getAttribute('src')?.startsWith('plain-embed://app/?embed=1&agent=plain'), 'the chat loads Plain through the app')
    const ready = await waitFor(() => seen.some(m => m.type === 'plain:ready'))
    check(ready, `Plain’s chat loads and says it’s ready (${JSON.stringify(seen.slice(0, 3))})`)
    check(seen.every(m => m.origin === 'plain-embed://app' || !m.type.startsWith('plain:')), 'its messages come from the embed origin')
    seen.length = 0
    $$('.xc-face')[1].click(); await sleep(300)
    check($('.xc-frame')?.getAttribute('src')?.includes('agent=work'), 'clicking Work switches the chat to Work')
    check(await waitFor(() => seen.some(m => m.type === 'plain:ready')), 'Work’s chat loads too')
    location.hash = 'agent:Plain'; await sleep(800)
    check(!!$('.xc-tab-frame .xc-frame'), 'Plain’s page opens on its Chat tab')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true })); await sleep(300)
    check(!$('.xc.on'), '⌘J closes the panel again')
  } catch (e) {
    log('FAIL script error: ' + (e && e.stack ? e.stack : e)); failures++
  }
  native({ native: 'done', failures })
})()
