// Builds src/lib/iconData.json for the icon picker: Phosphor's filled icons (MIT), grouped by
// category with search tags. Run: node scripts/gen-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { icons as meta } from '@phosphor-icons/core'
const set = JSON.parse(readFileSync(new URL('../node_modules/@iconify-json/ph/icons.json', import.meta.url)))
const out = []
for (const m of meta) {
  const body = set.icons[m.name + '-fill']?.body
  if (!body) continue
  const tags = m.tags.filter(t => !t.startsWith('*')).join(' ')
  out.push([m.name, m.figma_category ?? 'other', tags, body.replace(/\s+/g, ' ')])
}
writeFileSync(new URL('../src/lib/iconData.json', import.meta.url), JSON.stringify(out))
console.log(out.length, 'icons,', Math.round(JSON.stringify(out).length / 1024), 'KB')
