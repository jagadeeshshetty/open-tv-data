// Run from the repository folder: node test/data.test.js
const assert = require('assert')
const D = require('../js/data.js')

const m3u = `#EXTM3U x-tvg-url="https://example.com/guide.xml.gz"
#EXTINF:-1 tvg-id="1Plus1International.ua@HD" tvg-logo="https://i.imgur.com/x.png" group-title="General;Kids",1+1 International, HD (720p) [Not 24/7]
#EXTVLCOPT:http-user-agent=Foo
https://example.com/a.m3u8
#EXTINF:-1 tvg-name="Kanali 7" tvg-id="Kanali7.al" tvg-country="AL" tvg-language="Albanian" tvg-logo="javascript:alert(1)" group-title="Albania",Kanali 7
https://example.com/b.m3u8
#EXTINF:-1,No URL follows
not-a-url
#EXTINF:-1 group-title="Undefined",Radio
http://example.com/c.mp3
`
const { header, channels } = D.parseM3U(m3u)
assert.equal(header['x-tvg-url'], 'https://example.com/guide.xml.gz')
assert.equal(channels.length, 3)
assert.deepEqual(
  [channels[0].name, channels[0].quality, channels[0].labels, channels[0].groups, channels[0].country],
  ['1+1 International, HD', '720p', ['Not 24/7'], ['General', 'Kids'], 'UA'],
)
assert.equal(channels[1].country, 'AL')
assert.deepEqual(channels[1].langs, ['Albanian'])
assert.equal(channels[1].logo, '', 'non-http logos are dropped')
assert.deepEqual(channels[2].groups, [])

// Free-TV style: the country is in group-title, so it becomes the country, not a category
const byGroup = D.parseM3U(['Italy', 'VOD Italy', 'UK', '日本 / Japan', 'United Arab Emirates', 'Czech Republic', 'News', 'VOD Movies (EN)']
  .map((g) => `#EXTINF:-1 group-title="${g}",X\nhttps://example.com/${encodeURIComponent(g)}.m3u8`).join('\n')).channels
assert.deepEqual(byGroup.map((c) => c.country), ['IT', 'IT', 'GB', 'JP', 'AE', 'CZ', '', ''])
assert.deepEqual(byGroup.map((c) => c.groups.join()), ['', '', '', '', '', '', 'News', 'VOD Movies (EN)'])
assert.deepEqual(channels[1].groups, [], '"Albania" is a country, not a category')

assert.equal(D.xmltvTime('20261209143000 +0530'), Date.UTC(2026, 11, 9, 9, 0))
assert.equal(D.xmltvTime('20261209000000 -0100'), Date.UTC(2026, 11, 9, 1, 0))
assert.equal(D.xmltvTime('20261209000000'), Date.UTC(2026, 11, 9))
assert.ok(Number.isNaN(D.xmltvTime('nope')))

assert.equal(D.normName('Zee News HD (1080p)'), D.normName('ZEE NEWS'))
assert.equal(D.countryFromId('Foo.in@SD'), 'IN')
assert.equal(D.countryFromId(''), '')
assert.equal(D.countryFromId('BBCOne.uk@HD'), 'GB')
assert.equal(D.flag('IN'), '🇮🇳')
assert.equal(D.dayKey(new Date(2026, 0, 5)), '2026-01-05')

const radio = D.fromRadioBrowser({ name: ' AIR FM Rainbow ', url: 'x', url_resolved: 'https://air.example/a.m3u8', favicon: '', countrycode: 'in', iso_3166_2: 'IN-KA', language: 'kannada,english', codec: 'AAC', bitrate: 64 })
assert.deepEqual(
  [radio.name, radio.country, radio.states, radio.langs, radio.groups, radio.quality, radio.radio],
  ['AIR FM Rainbow', 'IN', ['IN-KA'], ['Kannada', 'English'], ['Radio'], 'AAC 64 kbps', true],
)
assert.equal(D.fromRadioBrowser({ url: 'ftp://x' }), null)
assert.deepEqual(D.fromRadioBrowser({ url: 'http://r.example/s', codec: 'UNKNOWN', bitrate: 0, iso_3166_2: '' }).states, [])
assert.equal(D.upgrade('http://a.example/x', 'https:'), 'https://a.example/x')
assert.equal(D.upgrade('http://a.example/x', 'http:'), 'http://a.example/x')

const cam = D.fromFamelack({ name: 'Beach cam', sources: { youtube: ['https://www.youtube-nocookie.com/embed/22Qz-cMUNm0'] }, languages: [], country: 'ro', isGeoBlocked: false }, 'webcams')
assert.deepEqual([cam.url, cam.country, cam.groups, cam.labels], ['https://www.youtube-nocookie.com/embed/22Qz-cMUNm0', 'RO', ['Webcams'], []])
const fl = D.fromFamelack({ name: 'Opa', sources: { streams: ['https://a.example/p.m3u8'], youtube: ['https://www.youtube-nocookie.com/embed/aaaaaaaaaaa'] }, languages: ['spa', 'kan'], country: 'uk', isGeoBlocked: true }, 'tv')
assert.deepEqual([fl.url, fl.country, fl.langs, fl.labels, fl.groups], ['https://a.example/p.m3u8', 'GB', ['Spanish', 'Kannada'], ['Geo-blocked'], []])
assert.equal(D.fromFamelack({ name: 'x', sources: {} }, 'radio'), null)
assert.equal(D.youtubeId(cam.url), '22Qz-cMUNm0')
assert.equal(D.youtubeId('https://www.youtube.com/embed/22Qz-cMUNm0?x=1'), '22Qz-cMUNm0')
assert.equal(D.youtubeId('https://a.example/p.m3u8'), '')

assert.equal(D.isBlocked('https://a.example/live.m3u8', ['https://a.example/live.m3u8']), true)
assert.equal(D.isBlocked('https://A.example/other.m3u8', ['a.example']), true)
assert.equal(D.isBlocked('https://b.example/live.m3u8', ['a.example', 'https://a.example/live.m3u8']), false)
assert.equal(D.isBlocked('not a url', ['a.example']), false)

// XMLTV streamed in random pieces gives the same result as in one piece
{
  const xml = `<?xml version="1.0"?><!DOCTYPE tv SYSTEM "xmltv.dtd">
<tv generator-info-name="x">
  <channel id="A&amp;B.us"><display-name lang="en">A &amp; B</display-name><display-name>AB</display-name></channel>
  <channel id='c.in'><display-name><![CDATA[Café <One>]]></display-name></channel>
  <programme start="20261209100000 +0000" stop="20261209110000 +0000" channel="A&amp;B.us">
    <title lang="en">News &#38; more &#x263A;</title><sub-title>Part 2</sub-title><desc>Long &lt;text&gt;</desc><category>News</category>
  </programme>
  <programme start="20261209090000 +0000" stop="20261209100000 +0000" channel="A&amp;B.us"><title>Earlier</title></programme>
  <programme start="20261201000000 +0000" stop="20261201010000 +0000" channel="c.in"><title>Too old</title></programme>
  <programme start='20261209120000 +0000' channel='c.in'><title/></programme>
</tv>`
  const from = Date.UTC(2026, 11, 9, 0)
  const to = Date.UTC(2026, 11, 10, 0)
  const read = (pieces) => {
    const r = D.xmltvReader(from, to)
    pieces.forEach(r.push)
    return r.end()
  }
  const whole = read([xml])
  assert.deepEqual([...whole.chans], [['A&B.us', ['A & B', 'AB']], ['c.in', ['Café <One>']]])
  const ab = whole.progs.get('A&B.us')
  assert.deepEqual(ab.map((p) => p.title), ['Earlier', 'News & more ☺'], 'sorted by start')
  assert.deepEqual([ab[1].sub, ab[1].desc, ab[1].cat], ['Part 2', 'Long <text>', 'News'])
  assert.deepEqual(whole.progs.get('c.in'), [{ start: Date.UTC(2026, 11, 9, 12), stop: Date.UTC(2026, 11, 9, 12, 30), title: 'Untitled', sub: '', desc: '', cat: '' }], 'out-of-window dropped, missing stop = 30 min')
  for (let seed = 1; seed <= 200; seed++) {
    const pieces = []
    for (let i = 0, n = seed; i < xml.length; ) {
      n = (n * 1103515245 + 12345) % 2147483648
      const len = 1 + (n % 40)
      pieces.push(xml.slice(i, i + len))
      i += len
    }
    assert.deepEqual(read(pieces), whole, `pieces, seed ${seed}`)
  }
  // keep(): only accepted channels and their programmes; undeclared ids are asked with no names
  const asked = []
  const r = D.xmltvReader(from, to, (id, names) => (asked.push(id), names.includes('AB')))
  r.push(xml.replace('<channel id=\'c.in\'>', '<channel id=\'skip\'>'))
  const some = r.end()
  assert.deepEqual([...some.chans.keys()], ['A&B.us'])
  assert.deepEqual([...some.progs.keys()], ['A&B.us'])
  assert.deepEqual(asked, ['A&B.us', 'skip', 'c.in'])
  assert.throws(() => read(['<html><body>not a guide</body></html>']), /not an XMLTV/)
}

// Country from the device: time zone first (current and old names), then a browser language's region
{
  const g = D.guessCountry
  assert.equal(g('Asia/Kolkata'), 'IN')
  assert.equal(g('Asia/Calcutta'), 'IN', 'Chrome reports the old name')
  assert.equal(g('Asia/Kolkata', ['en-US']), 'IN', 'time zone wins over language')
  assert.equal(g('America/Los_Angeles'), 'US')
  assert.equal(g('Europe/London'), 'GB')
  assert.equal(g('Asia/Rangoon'), 'MM', 'renamed zone added by hand')
  assert.equal(g('UTC', ['en-IN', 'en']), 'IN', 'generic zone: language region')
  assert.equal(g('Etc/GMT+5', ['zh-Hant-TW']), 'TW', 'region after a script subtag')
  assert.equal(g('UTC', ['en-UK']), 'GB')
  assert.equal(g('UTC', ['en', 'fr']), '')
  assert.equal(g(undefined, []), '')
}

console.log('data.test.js: all passed')
