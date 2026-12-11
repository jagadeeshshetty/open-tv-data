'use strict'
// Builds the published files into public/ (or the folder given as the first argument).
// Run: node build.js [folder]. Needs Node 22 or later. No packages.
// PREVIOUS_URL (optional) is the published site: a source that fails, or shrinks by more than half,
// keeps its previous file, whose `updated` date then shows how old it is.
const fs = require('fs')
const path = require('path')
const D = require('./js/data.js')

const OUT = path.resolve(process.argv[2] || 'public')
const PREVIOUS = (process.env.PREVIOUS_URL || '').replace(/\/?$/, '/')
const HEADERS = { 'User-Agent': 'open-tv-data/1.0' } // Radio Browser asks for a descriptive user agent
const RADIO = 'https://de1.api.radio-browser.info/json/stations/search?hidebroken=true&order=clickcount&reverse=true&limit=3000'
const API = 'https://iptv-org.github.io/api/'
const FAMELACK = 'MIT License, © 2026 Famelack LLC (see NOTICE.md)'
// Streams removed on request: full URLs or host names (see README, "Removal").
const BLOCKED = JSON.parse(fs.readFileSync(path.join(__dirname, 'blocked.json'), 'utf8'))
const unblocked = (list) => list.filter((c) => !D.isBlocked(c.url, BLOCKED))

const PLAYLISTS = [
  { id: 'iptv-org', name: 'iptv-org', url: 'https://iptv-org.github.io/iptv/index.m3u', licence: 'Unlicense (public domain)', parse: (t) => D.parseM3U(t).channels },
  { id: 'radio-browser', name: 'Radio Browser, 3,000 most played stations', url: RADIO, licence: 'Radio Browser: free to mirror', parse: (t) => JSON.parse(t).map(D.fromRadioBrowser).filter(Boolean) },
  ...[['tv', 'TV'], ['radio', 'Radio'], ['webcams', 'Webcams']].map(([k, label]) => ({
    id: `famelack-${k}`,
    name: `Famelack ${label}`,
    url: `https://raw.githubusercontent.com/famelack/famelack-data/main/${k}/categories/all.json`,
    licence: FAMELACK,
    parse: (t) => JSON.parse(t).map((it) => D.fromFamelack(it, k)).filter(Boolean),
  })),
]

async function get(url, tries = 2) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(120000) })
      if (!res.ok) throw new Error(`${url} answered ${res.status}`)
      return await res.text()
    } catch (e) {
      if (i >= tries) throw e
      await new Promise((r) => setTimeout(r, 5000))
    }
  }
}

async function previous(file) {
  if (!PREVIOUS.startsWith('http')) return null
  try {
    return JSON.parse(await get(PREVIOUS + file, 1))
  } catch {
    return null
  }
}

function write(file, data) {
  const to = path.join(OUT, file)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  const text = JSON.stringify(data)
  fs.writeFileSync(to, text)
  return text.length
}

// Language names and states per iptv-org feed, keyed as playlists give tvg-id: "Channel.cc@Feed" and,
// for a channel's main feed, "Channel.cc". Feeds with neither are left out.
async function buildMeta() {
  const [feeds, langs, subs] = await Promise.all(['feeds', 'languages', 'subdivisions'].map(async (n) => JSON.parse(await get(`${API}${n}.json`))))
  const langName = new Map(langs.map((l) => [l.code, l.name]))
  const subName = new Map(subs.map((s) => [s.code, s.name]))
  const out = {}
  const used = new Set()
  for (const f of feeds) {
    const l = (f.languages || []).map((code) => langName.get(code) || code)
    const s = (f.broadcast_area || []).filter((a) => a.startsWith('s/')).map((a) => a.slice(2))
    if (!l.length && !s.length) continue
    s.forEach((code) => used.add(code))
    out[`${f.channel}@${f.id}`] = [l, s]
    if (f.is_main) out[f.channel] = [l, s]
  }
  const states = Object.fromEntries([...used].sort().map((code) => [code, subName.get(code) || code]))
  return { feeds: out, states }
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true })
  const now = new Date().toISOString()
  const before = await previous('index.json')
  const files = []
  let failed = 0

  const publish = async (file, meta, build) => {
    let entry
    try {
      const data = await build()
      const count = data.channels ? data.channels.length : Object.keys(data.feeds).length
      const last = before && Array.isArray(before.files) && before.files.find((f) => f.path === file)
      if (last && last.count && count < last.count / 2) throw new Error(`only ${count} entries, was ${last.count}`)
      const bytes = write(file, { ...meta, updated: now, count, ...data })
      entry = { path: file, ...meta, updated: now, count, bytes }
    } catch (e) {
      failed++
      const old = await previous(file)
      console.log(`::warning::${file}: ${e.message}${old ? '; keeping the previous file' : '; no previous file'}`)
      if (!old) return
      if (old.channels) old.count = (old.channels = unblocked(old.channels)).length // removals apply to old copies too
      write(file, old)
      entry = { path: file, ...meta, updated: old.updated, count: old.count, error: e.message }
    }
    files.push(entry)
    console.log(`${file}: ${entry.count} entries, updated ${entry.updated}${entry.bytes ? `, ${(entry.bytes / 1e6).toFixed(1)} MB` : ''}`)
  }

  for (const p of PLAYLISTS) {
    await publish(`playlists/${p.id}.json`, { name: p.name, source: p.url, licence: p.licence }, async () => ({ channels: unblocked(p.parse(await get(p.url))) }))
  }
  await publish('meta.json', { name: 'Languages and states per iptv-org feed', source: API, licence: 'Unlicense (public domain)' }, buildMeta)

  write('index.json', { updated: now, licence: 'MIT; see LICENSE and NOTICE.md in the repository', files })
  if (failed) console.log(`::warning::${failed} file(s) not rebuilt today`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
