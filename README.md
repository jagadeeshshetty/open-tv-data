# open-tv-data

Free, daily-updated lists of live TV channels, radio stations and webcams that their owners stream openly on the internet, gathered from open sources and published in one simple JSON format. Use them in any app, site or project: the code and format are [MIT](LICENSE), and each file keeps its source's terms (all of which allow reuse; see [NOTICE.md](NOTICE.md)).

**Published at:** <https://jagadeeshshetty.github.io/open-tv-data/>, rebuilt every day at about 02:30 UTC. Files are served compressed and can be read from any website (CORS `*`).

This repository hosts no video or audio, only links to streams, and says nothing about whether a stream may be watched where you are.

## Files

| File | What it holds | Size (gzip) |
|---|---|---|
| [`index.json`](https://jagadeeshshetty.github.io/open-tv-data/index.json) | Every file below, with its source, licence, entry count and when it was last rebuilt | < 2 KB |
| `playlists/iptv-org.json` | TV channels from [iptv-org](https://github.com/iptv-org/iptv) (about 11,000) | 0.6 MB |
| `playlists/famelack-tv.json` | TV channels from [famelack-data](https://github.com/famelack/famelack-data) (about 7,000) | 0.2 MB |
| `playlists/famelack-radio.json` | Radio stations from famelack-data (about 27,000) | 0.6 MB |
| `playlists/famelack-webcams.json` | Webcams from famelack-data, as YouTube embed links (about 3,800) | 0.1 MB |
| `playlists/radio-browser.json` | The 3,000 most played stations on [Radio Browser](https://www.radio-browser.info) | 0.2 MB |
| `meta.json` | Languages and states (regions) for iptv-org channel IDs, and state names | 0.4 MB |

### Playlist files

```json
{
  "name": "iptv-org",
  "source": "https://iptv-org.github.io/iptv/index.m3u",
  "licence": "Unlicense (public domain)",
  "updated": "2026-12-11T17:40:12.578Z",
  "count": 11417,
  "channels": [
    {
      "url": "https://example.com/live.m3u8",
      "name": "Example News",
      "quality": "720p",
      "labels": ["Geo-blocked"],
      "tvgId": "ExampleNews.us@SD",
      "logo": "https://example.com/logo.png",
      "groups": ["News"],
      "country": "US",
      "langs": ["English"],
      "states": ["US-NY"]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `url` | The stream: HLS (`.m3u8`), plain audio or video, or a YouTube embed link (`https://www.youtube-nocookie.com/embed/<id>`) |
| `name` | Channel or station name, with quality and labels taken out |
| `quality` | For example `720p`, or `MP3 128 kbps` for radio; may be empty |
| `labels` | Notes from the source such as `Geo-blocked` or `Not 24/7` |
| `tvgId` | The iptv-org channel ID (`Channel.cc@Feed`), used by XMLTV guides; may be empty |
| `logo` | An `http(s)` image URL, or empty |
| `groups` | Categories, for example `News`, `Kids`, `Radio`, `Webcams` |
| `country` | ISO 3166-1 alpha-2 code (`GB`, not `UK`), or empty |
| `langs` | Language names in English |
| `states` | ISO 3166-2 region codes, for example `IN-KA` |
| `radio` | `true` for Radio Browser stations; absent otherwise |

`updated` is when the file was last rebuilt from its source. If a source cannot be downloaded, or suddenly shrinks by more than half, yesterday's file is published again with its old `updated` date, and `index.json` says why. Treat a file more than two or three days old as stale.

### `meta.json`

```json
{
  "feeds": { "ExampleNews.us@SD": [["English"], ["US-NY"]], "ExampleNews.us": [["English"], ["US-NY"]] },
  "states": { "US-NY": "New York" }
}
```

`feeds` maps a `tvgId` (and, for a channel's main feed, the ID without `@Feed`) to `[languages, states]`. IDs with neither are left out. `states` names every state code used.

## Run it yourself

Needs Node.js 22 or later. No packages.

```sh
node test/data.test.js   # parser tests
node build.js public     # writes the files to public/
```

`PREVIOUS_URL=https://…/ node build.js public` keeps the previous file for any source that fails.

## How it is published

[`.github/workflows/publish.yml`](.github/workflows/publish.yml) runs the tests and the build every day, on every push to `main`, and by hand (Actions → Publish → Run workflow), then deploys `public/` to GitHub Pages. Nothing is committed, so the repository stays small.

GitHub pauses scheduled workflows in a public repository after 60 days without a commit. If the files stop updating, re-enable the workflow under Actions, or push any commit.

## Removal

To remove a stream, ask the source list that carries it (linked above), or open an issue here with the stream URL. Removed streams are listed in [`blocked.json`](blocked.json) (a full URL, or a host name for every stream on that server) and are left out of every file from the next build.

## Contributing

Issues and pull requests are welcome. A new source must allow its data to be republished; say where its terms are. Keep `js/data.js` free of dependencies and add a test in `test/data.test.js` for any parsing change.
