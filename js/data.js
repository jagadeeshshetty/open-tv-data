'use strict'
// Pure helpers: playlist and guide parsing, dates. No DOM, so test/data.test.js can run them in Node.

const TVData = (() => {
  const isHttp = (s) => /^https?:\/\//i.test(s || '')

  function attrs(text) {
    const out = {}
    for (const m of text.matchAll(/([\w-]+)="([^"]*)"/g)) out[m[1].toLowerCase()] = m[2].trim()
    return out
  }

  // The display name follows the first comma that is not inside a quoted attribute.
  function nameComma(line) {
    let quoted = false
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') quoted = !quoted
      else if (line[i] === ',' && !quoted) return i
    }
    return -1
  }

  // "1+1 International HD (720p) [Not 24/7]" -> name, quality, labels
  function splitName(raw) {
    const quality = (raw.match(/\((\d{3,4}[pi])\)/i) || [])[1] || ''
    const labels = [...raw.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1])
    const name = raw.replace(/\(\d{3,4}[pi]\)/gi, '').replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
    return { name: name || raw.trim(), quality, labels }
  }

  // "Kanali7.al" or "1Plus1International.ua@HD" -> "AL" / "UA"
  function countryFromId(tvgId) {
    const m = /\.([a-z]{2})(?:@|$)/i.exec(tvgId || '')
    return m ? iso(m[1]) : ''
  }

  // Playlists say UK; ISO 3166 (flags, country names) says GB.
  const iso = (cc) => ((cc = cc.toUpperCase()) === 'UK' ? 'GB' : cc)

  // For matching guide channels to playlist channels by name.
  function normName(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/\b(hd|sd|fhd|uhd|4k|tv|channel)\b/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, '')
  }

  // Some playlists (Free-TV) put the country in group-title: "Italy", "VOD Italy", "UK", "日本 / Japan". -> "IT", "GB", "JP"; '' for a category.
  const NAME_ALIAS = { uk: 'GB', usa: 'US', korea: 'KR', 'south korea': 'KR', 'north korea': 'KP', turkey: 'TR', trinidad: 'TT', 'czech republic': 'CZ', macau: 'MO', 'hong kong': 'HK', 'bosnia and herzegovina': 'BA', kosovo: 'XK' }
  let countryNames = null
  function countryFromName(g) {
    if (!countryNames) {
      countryNames = new Map(Object.entries(NAME_ALIAS))
      try {
        const dn = new Intl.DisplayNames(['en'], { type: 'region' })
        for (const part of TZ.replace(/\s/g, '').split(';')) {
          const cc = part.split(':')[0]
          const name = dn.of(cc)
          if (name && name !== cc) countryNames.set(name.toLowerCase(), cc)
        }
      } catch {} // no Intl.DisplayNames: aliases only
    }
    for (const part of String(g || '').replace(/^vod\s+/i, '').split('/')) {
      const cc = countryNames.get(part.trim().toLowerCase())
      if (cc) return cc
    }
    return ''
  }

  function parseM3U(text) {
    const lines = String(text || '').split(/\r?\n/)
    const channels = []
    let header = {}
    let info = null
    for (const raw of lines) {
      const line = raw.trim()
      if (!line) continue
      if (line.startsWith('#EXTM3U')) header = attrs(line)
      else if (line.startsWith('#EXTINF')) {
        const at = nameComma(line)
        info = { attrs: attrs(at < 0 ? line : line.slice(0, at)), raw: at < 0 ? '' : line.slice(at + 1) }
      } else if (line.startsWith('#')) continue
      else {
        if (info && isHttp(line)) {
          const a = info.attrs
          const { name, quality, labels } = splitName(info.raw || a['tvg-name'] || line)
          const tvgId = a['tvg-id'] || ''
          const groups = []
          let named = ''
          for (const g of (a['group-title'] || '').split(';').map((g) => g.trim())) {
            if (!g || g === 'Undefined') continue
            const cc = countryFromName(g)
            if (cc) named ||= cc
            else groups.push(g)
          }
          channels.push({
            url: line,
            name,
            quality,
            labels,
            tvgId,
            logo: isHttp(a['tvg-logo']) ? a['tvg-logo'] : '',
            groups,
            country: iso((a['tvg-country'] || '').split(/[;,]/)[0].trim()) || countryFromId(tvgId) || named,
            langs: (a['tvg-language'] || '').split(/[;,]/).map((l) => l.trim()).filter(Boolean),
            states: [],
          })
        }
        info = null
      }
    }
    return { header, channels }
  }

  // XMLTV time: "20261209143000 +0530" -> epoch ms
  function xmltvTime(s) {
    const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-])?(\d\d)?(\d\d)?/.exec(String(s || '').trim())
    if (!m) return NaN
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))
    const offset = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +(m[9] || 0)) : 0
    return utc - offset * 60000
  }

  // XMLTV read piece by piece: push() text as it arrives, end() gives { chans, progs }.
  // Keeps only programmes that overlap [from, to], and with keep(id, names) only the channels it accepts. Never holds the whole file or a DOM:
  // a country guide can be 160 MB of XML, which killed the page on iPhones (DOMParser needed > 1 GB).
  function xmltvReader(from, to, keep = null) {
    const chans = new Map()
    const kept = new Map() // channel id -> keep() answer
    const progs = new Map()
    let buf = ''
    let sawTv = false
    const unxml = (s) =>
      s
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
          if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1))
          return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()]
        })
    const attr = (tag, name) => {
      const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag)
      return m ? unxml(m[2] ?? m[3]) : ''
    }
    const child = (el, name) => {
      const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(el)
      return m ? unxml(m[1]).trim() : ''
    }
    function element(el, isProg) {
      const open = el.slice(0, el.indexOf('>') + 1)
      if (!isProg) {
        const names = [...el.matchAll(/<display-name(?:\s[^>]*)?>([\s\S]*?)<\/display-name>/g)].map((m) => unxml(m[1]).trim())
        const id = attr(open, 'id')
        if (keep) kept.set(id, keep(id, names))
        if (!keep || kept.get(id)) chans.set(id, names)
        return
      }
      const start = xmltvTime(attr(open, 'start'))
      let stop = xmltvTime(attr(open, 'stop'))
      if (Number.isNaN(stop)) stop = start + 30 * 6e4
      if (!(stop > from && start < to)) return // most of the file: skip before reading its text
      const id = attr(open, 'channel')
      if (keep) {
        if (!kept.has(id)) kept.set(id, keep(id, [])) // a programme for a channel never declared
        if (!kept.get(id)) return
      }
      if (!progs.has(id)) progs.set(id, [])
      progs.get(id).push({ start, stop, title: child(el, 'title') || 'Untitled', sub: child(el, 'sub-title'), desc: child(el, 'desc'), cat: child(el, 'category') })
    }
    function push(text) {
      buf += text
      if (!sawTv) sawTv = /<tv[\s>]/.test(buf)
      let pos = 0
      let keep = -1
      let p = -2 // next '<programme' / '<channel' at or after pos; -1 = none left in buf
      let c = -2
      for (;;) {
        if (p !== -1 && p < pos) p = buf.indexOf('<programme', pos)
        if (c !== -1 && c < pos) c = buf.indexOf('<channel', pos)
        const at = p < 0 ? c : c < 0 ? p : Math.min(p, c)
        if (at < 0) break
        const isProg = at === p
        const close = isProg ? '</programme>' : '</channel>'
        const end = buf.indexOf(close, at)
        if (end < 0) { keep = at; break } // element not complete yet
        element(buf.slice(at, end), isProg)
        pos = end + close.length
      }
      if (keep < 0) {
        const lt = buf.lastIndexOf('<') // a tag name may be cut between pieces
        keep = lt >= pos ? lt : buf.length
      }
      buf = buf.slice(keep)
    }
    function end() {
      if (!sawTv) throw new Error('This is not an XMLTV file.')
      for (const list of progs.values()) list.sort((a, b) => a.start - b.start)
      return { chans, progs }
    }
    return { push, end }
  }

  // IANA time zone -> ISO country: the tz database's zone.tab (public domain, tzdata 2026f) plus the old
  // names browsers still report (Chrome says Asia/Calcutta). Generic zones (UTC, CET, Etc/*) map to nothing.
  const TZ = `
    AD:Europe/Andorra;AE:Asia/Dubai;AF:Asia/Kabul;AG:America/Antigua;AI:America/Anguilla;AL:Europe/Tirane;
    AM:Asia/Yerevan;AO:Africa/Luanda;
    AQ:Antarctica/Casey,Antarctica/Davis,Antarctica/DumontDUrville,Antarctica/Mawson,Antarctica/McMurdo,Antarctica/Palmer,Antarctica/Rothera,Antarctica/South_Pole,Antarctica/Syowa,Antarctica/Troll,Antarctica/Vostok;
    AR:America/Argentina/Buenos_Aires,America/Argentina/Catamarca,America/Argentina/ComodRivadavia,America/Argentina/Cordoba,America/Argentina/Jujuy,America/Argentina/La_Rioja,America/Argentina/Mendoza,America/Argentina/Rio_Gallegos,America/Argentina/Salta,America/Argentina/San_Juan,America/Argentina/San_Luis,America/Argentina/Tucuman,America/Argentina/Ushuaia,America/Buenos_Aires,America/Catamarca,America/Cordoba,America/Jujuy,America/Mendoza,America/Rosario;
    AS:Pacific/Pago_Pago,Pacific/Samoa,US/Samoa;AT:Europe/Vienna;
    AU:Antarctica/Macquarie,Australia/ACT,Australia/Adelaide,Australia/Brisbane,Australia/Broken_Hill,Australia/Canberra,Australia/Currie,Australia/Darwin,Australia/Eucla,Australia/Hobart,Australia/LHI,Australia/Lindeman,Australia/Lord_Howe,Australia/Melbourne,Australia/NSW,Australia/North,Australia/Perth,Australia/Queensland,Australia/South,Australia/Sydney,Australia/Tasmania,Australia/Victoria,Australia/West,Australia/Yancowinna;
    AW:America/Aruba;AX:Europe/Mariehamn;AZ:Asia/Baku;BA:Europe/Sarajevo;BB:America/Barbados;
    BD:Asia/Dacca,Asia/Dhaka;BE:Europe/Brussels;BF:Africa/Ouagadougou;BG:Europe/Sofia;BH:Asia/Bahrain;
    BI:Africa/Bujumbura;BJ:Africa/Porto-Novo;BL:America/St_Barthelemy;BM:Atlantic/Bermuda;BN:Asia/Brunei;
    BO:America/La_Paz;BQ:America/Kralendijk;
    BR:America/Araguaina,America/Bahia,America/Belem,America/Boa_Vista,America/Campo_Grande,America/Cuiaba,America/Eirunepe,America/Fortaleza,America/Maceio,America/Manaus,America/Noronha,America/Porto_Acre,America/Porto_Velho,America/Recife,America/Rio_Branco,America/Santarem,America/Sao_Paulo,Brazil/Acre,Brazil/DeNoronha,Brazil/East,Brazil/West;
    BS:America/Nassau;BT:Asia/Thimbu,Asia/Thimphu;BW:Africa/Gaborone;BY:Europe/Minsk;BZ:America/Belize;
    CA:America/Atikokan,America/Blanc-Sablon,America/Cambridge_Bay,America/Coral_Harbour,America/Creston,America/Dawson,America/Dawson_Creek,America/Edmonton,America/Fort_Nelson,America/Glace_Bay,America/Goose_Bay,America/Halifax,America/Inuvik,America/Iqaluit,America/Moncton,America/Montreal,America/Nipigon,America/Pangnirtung,America/Rainy_River,America/Rankin_Inlet,America/Regina,America/Resolute,America/St_Johns,America/Swift_Current,America/Thunder_Bay,America/Toronto,America/Vancouver,America/Whitehorse,America/Winnipeg,America/Yellowknife,Canada/Atlantic,Canada/Central,Canada/Eastern,Canada/Mountain,Canada/Newfoundland,Canada/Pacific,Canada/Saskatchewan,Canada/Yukon;
    CC:Indian/Cocos;CD:Africa/Kinshasa,Africa/Lubumbashi;CF:Africa/Bangui;CG:Africa/Brazzaville;CH:Europe/Zurich;
    CI:Africa/Abidjan;CK:Pacific/Rarotonga;
    CL:America/Coyhaique,America/Punta_Arenas,America/Santiago,Chile/Continental,Chile/EasterIsland,Pacific/Easter;
    CM:Africa/Douala;CN:Asia/Chongqing,Asia/Chungking,Asia/Harbin,Asia/Kashgar,Asia/Shanghai,Asia/Urumqi,PRC;
    CO:America/Bogota;CR:America/Costa_Rica;CU:America/Havana,Cuba;CV:Atlantic/Cape_Verde;CW:America/Curacao;
    CX:Indian/Christmas;CY:Asia/Famagusta,Asia/Nicosia,Europe/Nicosia;CZ:Europe/Prague;
    DE:Europe/Berlin,Europe/Busingen;DJ:Africa/Djibouti;DK:Europe/Copenhagen;DM:America/Dominica;
    DO:America/Santo_Domingo;DZ:Africa/Algiers;EC:America/Guayaquil,Pacific/Galapagos;EE:Europe/Tallinn;
    EG:Africa/Cairo,Egypt;EH:Africa/El_Aaiun;ER:Africa/Asmara,Africa/Asmera;
    ES:Africa/Ceuta,Atlantic/Canary,Europe/Madrid;ET:Africa/Addis_Ababa;FI:Europe/Helsinki;FJ:Pacific/Fiji;
    FK:Atlantic/Stanley;FM:Pacific/Chuuk,Pacific/Kosrae,Pacific/Pohnpei,Pacific/Ponape,Pacific/Truk,Pacific/Yap;
    FO:Atlantic/Faeroe,Atlantic/Faroe;FR:Europe/Paris;GA:Africa/Libreville;
    GB:Europe/Belfast,Europe/London,GB,GB-Eire;GD:America/Grenada;GE:Asia/Tbilisi;GF:America/Cayenne;
    GG:Europe/Guernsey;GH:Africa/Accra;GI:Europe/Gibraltar;
    GL:America/Danmarkshavn,America/Godthab,America/Nuuk,America/Scoresbysund,America/Thule;GM:Africa/Banjul;
    GN:Africa/Conakry;GP:America/Guadeloupe;GQ:Africa/Malabo;GR:EET,Europe/Athens;GS:Atlantic/South_Georgia;
    GT:America/Guatemala;GU:Pacific/Guam;GW:Africa/Bissau;GY:America/Guyana;HK:Asia/Hong_Kong,Hongkong;
    HN:America/Tegucigalpa;HR:Europe/Zagreb;HT:America/Port-au-Prince;HU:Europe/Budapest;
    ID:Asia/Jakarta,Asia/Jayapura,Asia/Makassar,Asia/Pontianak,Asia/Ujung_Pandang;IE:Eire,Europe/Dublin;
    IL:Asia/Jerusalem,Asia/Tel_Aviv,Israel;IM:Europe/Isle_of_Man;IN:Asia/Calcutta,Asia/Kolkata;IO:Indian/Chagos;
    IQ:Asia/Baghdad;IR:Asia/Tehran,Iran;IS:Atlantic/Reykjavik,Iceland;IT:Europe/Rome;JE:Europe/Jersey;
    JM:America/Jamaica,Jamaica;JO:Asia/Amman;JP:Asia/Tokyo,Japan;KE:Africa/Nairobi;KG:Asia/Bishkek;
    KH:Asia/Phnom_Penh;KI:Pacific/Enderbury,Pacific/Kanton,Pacific/Kiritimati,Pacific/Tarawa;KM:Indian/Comoro;
    KN:America/St_Kitts;KP:Asia/Pyongyang;KR:Asia/Seoul,ROK;KW:Asia/Kuwait;KY:America/Cayman;
    KZ:Asia/Almaty,Asia/Aqtau,Asia/Aqtobe,Asia/Atyrau,Asia/Oral,Asia/Qostanay,Asia/Qyzylorda;LA:Asia/Vientiane;
    LB:Asia/Beirut;LC:America/St_Lucia;LI:Europe/Vaduz;LK:Asia/Colombo;LR:Africa/Monrovia;LS:Africa/Maseru;
    LT:Europe/Vilnius;LU:Europe/Luxembourg;LV:Europe/Riga;LY:Africa/Tripoli,Libya;MA:Africa/Casablanca;
    MC:Europe/Monaco;MD:Europe/Chisinau,Europe/Tiraspol;ME:Europe/Podgorica;MF:America/Marigot;
    MG:Indian/Antananarivo;MH:Kwajalein,Pacific/Kwajalein,Pacific/Majuro;MK:Europe/Skopje;
    ML:Africa/Bamako,Africa/Timbuktu;MM:Asia/Rangoon,Asia/Yangon;
    MN:Asia/Choibalsan,Asia/Hovd,Asia/Ulaanbaatar,Asia/Ulan_Bator;MO:Asia/Macao,Asia/Macau;MP:Pacific/Saipan;
    MQ:America/Martinique;MR:Africa/Nouakchott;MS:America/Montserrat;MT:Europe/Malta;MU:Indian/Mauritius;
    MV:Indian/Maldives;MW:Africa/Blantyre;
    MX:America/Bahia_Banderas,America/Cancun,America/Chihuahua,America/Ciudad_Juarez,America/Ensenada,America/Hermosillo,America/Matamoros,America/Mazatlan,America/Merida,America/Mexico_City,America/Monterrey,America/Ojinaga,America/Santa_Isabel,America/Tijuana,Mexico/BajaNorte,Mexico/BajaSur,Mexico/General;
    MY:Asia/Kuala_Lumpur,Asia/Kuching;MZ:Africa/Maputo;NA:Africa/Windhoek;NC:Pacific/Noumea;NE:Africa/Niamey;
    NF:Pacific/Norfolk;NG:Africa/Lagos;NI:America/Managua;NL:Europe/Amsterdam;NO:Europe/Oslo;
    NP:Asia/Kathmandu,Asia/Katmandu;NR:Pacific/Nauru;NU:Pacific/Niue;
    NZ:NZ,NZ-CHAT,Pacific/Auckland,Pacific/Chatham;OM:Asia/Muscat;PA:America/Panama;PE:America/Lima;
    PF:Pacific/Gambier,Pacific/Marquesas,Pacific/Tahiti;PG:Pacific/Bougainville,Pacific/Port_Moresby;
    PH:Asia/Manila;PK:Asia/Karachi;PL:Europe/Warsaw,Poland;PM:America/Miquelon;PN:Pacific/Pitcairn;
    PR:America/Puerto_Rico;PS:Asia/Gaza,Asia/Hebron;
    PT:Atlantic/Azores,Atlantic/Madeira,Europe/Lisbon,Portugal,WET;PW:Pacific/Palau;PY:America/Asuncion;
    QA:Asia/Qatar;RE:Indian/Reunion;RO:Europe/Bucharest;RS:Europe/Belgrade;
    RU:Asia/Anadyr,Asia/Barnaul,Asia/Chita,Asia/Irkutsk,Asia/Kamchatka,Asia/Khandyga,Asia/Krasnoyarsk,Asia/Magadan,Asia/Novokuznetsk,Asia/Novosibirsk,Asia/Omsk,Asia/Sakhalin,Asia/Srednekolymsk,Asia/Tomsk,Asia/Ust-Nera,Asia/Vladivostok,Asia/Yakutsk,Asia/Yekaterinburg,Europe/Astrakhan,Europe/Kaliningrad,Europe/Kirov,Europe/Moscow,Europe/Samara,Europe/Saratov,Europe/Ulyanovsk,Europe/Volgograd,W-SU;
    RW:Africa/Kigali;SA:Asia/Riyadh;SB:Pacific/Guadalcanal;SC:Indian/Mahe;SD:Africa/Khartoum;SE:Europe/Stockholm;
    SG:Asia/Singapore,Singapore;SH:Atlantic/St_Helena;SI:Europe/Ljubljana;
    SJ:Arctic/Longyearbyen,Atlantic/Jan_Mayen;SK:Europe/Bratislava;SL:Africa/Freetown;SM:Europe/San_Marino;
    SN:Africa/Dakar;SO:Africa/Mogadishu;SR:America/Paramaribo;SS:Africa/Juba;ST:Africa/Sao_Tome;
    SV:America/El_Salvador;SX:America/Lower_Princes;SY:Asia/Damascus;SZ:Africa/Mbabane;TC:America/Grand_Turk;
    TD:Africa/Ndjamena;TF:Indian/Kerguelen;TG:Africa/Lome;TH:Asia/Bangkok;TJ:Asia/Dushanbe;TK:Pacific/Fakaofo;
    TL:Asia/Dili;TM:Asia/Ashgabat,Asia/Ashkhabad;TN:Africa/Tunis;TO:Pacific/Tongatapu;
    TR:Asia/Istanbul,Europe/Istanbul,Turkey;TT:America/Port_of_Spain;TV:Pacific/Funafuti;TW:Asia/Taipei,ROC;
    TZ:Africa/Dar_es_Salaam;UA:Europe/Kiev,Europe/Kyiv,Europe/Simferopol,Europe/Uzhgorod,Europe/Zaporozhye;
    UG:Africa/Kampala;UM:Pacific/Midway,Pacific/Wake;
    US:America/Adak,America/Anchorage,America/Atka,America/Boise,America/Chicago,America/Denver,America/Detroit,America/Fort_Wayne,America/Indiana/Indianapolis,America/Indiana/Knox,America/Indiana/Marengo,America/Indiana/Petersburg,America/Indiana/Tell_City,America/Indiana/Vevay,America/Indiana/Vincennes,America/Indiana/Winamac,America/Indianapolis,America/Juneau,America/Kentucky/Louisville,America/Kentucky/Monticello,America/Knox_IN,America/Los_Angeles,America/Louisville,America/Menominee,America/Metlakatla,America/New_York,America/Nome,America/North_Dakota/Beulah,America/North_Dakota/Center,America/North_Dakota/New_Salem,America/Phoenix,America/Shiprock,America/Sitka,America/Yakutat,HST,Navajo,Pacific/Honolulu,Pacific/Johnston,US/Alaska,US/Aleutian,US/Arizona,US/Central,US/East-Indiana,US/Eastern,US/Hawaii,US/Indiana-Starke,US/Michigan,US/Mountain,US/Pacific;
    UY:America/Montevideo;UZ:Asia/Samarkand,Asia/Tashkent;VA:Europe/Vatican;VC:America/St_Vincent;
    VE:America/Caracas;VG:America/Tortola;VI:America/St_Thomas,America/Virgin;VN:Asia/Ho_Chi_Minh,Asia/Saigon;
    VU:Pacific/Efate;WF:Pacific/Wallis;WS:Pacific/Apia;YE:Asia/Aden;YT:Indian/Mayotte;ZA:Africa/Johannesburg;
    ZM:Africa/Lusaka;ZW:Africa/Harare`
  let tzCountry = null
  function countryFromTimeZone(tz) {
    if (!tzCountry) {
      tzCountry = new Map()
      for (const part of TZ.replace(/\s/g, '').split(';')) {
        const [cc, zones] = part.split(':')
        for (const z of zones.split(',')) tzCountry.set(z, cc)
      }
    }
    return tzCountry.get(tz) || ''
  }

  // The viewer's country, worked out on the device: its time zone, else the region of a browser
  // language (en-IN -> IN). Nothing is sent anywhere. '' when neither says.
  function guessCountry(timeZone, languages = []) {
    const cc = countryFromTimeZone(timeZone)
    if (cc) return cc
    for (const l of languages) {
      const region = String(l || '').split(/[-_]/).slice(1).find((s) => /^[a-z]{2}$/i.test(s))
      if (region) return iso(region)
    }
    return ''
  }

  // Local calendar day, the unit the health checks are kept in.
  function dayKey(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }

  function flag(cc) {
    return /^[A-Z]{2}$/.test(cc || '') ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : ''
  }

  // A Radio Browser station (https://api.radio-browser.info) as a channel.
  function fromRadioBrowser(s) {
    const url = (s && (s.url_resolved || s.url)) || ''
    if (!isHttp(url)) return null
    const title = (w) => w.replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
    return {
      url,
      name: String(s.name || '').trim() || url,
      quality: [s.codec, s.bitrate ? `${s.bitrate} kbps` : ''].filter((x) => x && x !== 'UNKNOWN').join(' '),
      labels: [],
      tvgId: '',
      logo: isHttp(s.favicon) ? s.favicon : '',
      groups: ['Radio'],
      country: iso(s.countrycode || ''),
      langs: String(s.language || '').split(',').map((l) => title(l.trim())).filter(Boolean),
      states: /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(s.iso_3166_2 || '') ? [s.iso_3166_2] : [],
      radio: true,
    }
  }

  // ISO 639-3 ("spa") -> "Spanish", the same names the iptv-org API uses.
  const langName = (() => {
    try {
      const names = new Intl.DisplayNames(['en'], { type: 'language' })
      return (code) => { try { return names.of(code) || code } catch { return code } }
    } catch {
      return (code) => code
    }
  })()

  // A Famelack entry (https://github.com/famelack/famelack-data, MIT) as a channel. kind: tv, radio or webcams.
  function fromFamelack(it, kind) {
    const src = (it && it.sources) || {}
    const url = [...(src.streams || []), ...(src.youtube || [])].find(isHttp)
    if (!url) return null
    return {
      url,
      name: String(it.name || '').trim() || url,
      quality: '',
      labels: it.isGeoBlocked ? ['Geo-blocked'] : [],
      tvgId: '',
      logo: '',
      groups: kind === 'radio' ? ['Radio'] : kind === 'webcams' ? ['Webcams'] : [],
      country: iso(it.country || ''),
      langs: (it.languages || []).map(langName),
      states: [],
    }
  }

  // "https://www.youtube-nocookie.com/embed/22Qz-cMUNm0" -> "22Qz-cMUNm0"
  const youtubeId = (url) => (/^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/.exec(url || '') || [])[1] || ''

  // Removed streams: an entry is a full URL, or a host name that removes everything on it.
  function isBlocked(url, list) {
    let host = ''
    try { host = new URL(url).hostname.toLowerCase() } catch {}
    return list.some((b) => b === url || b.toLowerCase() === host)
  }

  // A secure page can't load http media, so ask for https (many servers offer both).
  const upgrade = (url, pageProtocol) => (pageProtocol === 'https:' ? url.replace(/^http:/i, 'https:') : url)

  return { parseM3U, fromRadioBrowser, fromFamelack, youtubeId, isBlocked, upgrade, splitName, countryFromId, normName, xmltvTime, xmltvReader, guessCountry, dayKey, flag, isHttp }
})()

if (typeof module !== 'undefined') module.exports = TVData
