// ==UserScript==
// @name         Postino
// @namespace    postino-rym
// @version      1.2.3
// @author       Alessandro Giustiniano
// @homepageURL  https://github.com/alessandrogiustiniano/postino-rym
// @description  Porta i dati di una release da Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music o Deezer nel modulo "Add Release" di Rateyourmusic, seguendo le regole di Rym. Non invia nulla: anteprima e invio restano a te.
// @match        https://rateyourmusic.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      api.discogs.com
// @connect      www.discogs.com
// @connect      bandcamp.com
// @connect      www.beatport.com
// @connect      musicbrainz.org
// @connect      music.apple.com
// @connect      www.deezer.com
// @run-at       document-idle
// ==/UserScript==

// Postino 1.2.3 — Discogs / Bandcamp / Beatport / MusicBrainz / Apple Music / Deezer → Rateyourmusic
// Uso: sulla pagina "Add release" di Rym incolla nel pannello il link della release (Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music, Deezer);
// poi, sulla pagina "Add release" di Rym, premi "Compila modulo" nel pannello e controlla il modulo.

(function () {
  'use strict';
  const LANG = 'it';
  const say = (it, en) => (LANG === 'it' ? it : en);

  const KEY = 'discogs_rym_data';
  const host = location.hostname;

  // ---------- utilità comuni ----------
  // "Artista (2)" -> "Artista"; "Beatles, The" -> "The Beatles" || "Artist (2)" -> "Artist"
  const clean = (s) => (s || '').replace(/\s\(\d+\)$/, '').trim().replace(/^([^,]+), (The|Los|Las|Les)$/, '$2 $1');
  const $ = (sel) => document.querySelector(sel);
  const pad2 = (n) => String(n).padStart(2, '0');
  const isVarious = (name) => /^various( artists)?$/i.test(clean(name));
  const COMPILER_ROLE = /\b(compiled|compiler|presenter|presented|selected|selector|curated|curator)\b/i;

  function css(el, styles) { Object.assign(el.style, styles); return el; }

  function btn(text, onClick, bg = '#2a6fdb') {
    const b = document.createElement('button');
    b.textContent = text;
    b.type = 'button';
    css(b, { background: bg, color: '#fff', border: 'none', borderRadius: '4px', padding: '6px 10px', margin: '3px', cursor: 'pointer', fontSize: '13px', fontWeight: 'bold' });
    b.addEventListener('click', onClick);
    return b;
  }

  // salva i dati e apre Rym sulla ricerca giusta
  // Avviso temporaneo in basso a destra (verde = ok, rosso = errore)
  function toast(msg, ok = true) {
    let t = document.getElementById('drym_toast');
    if (!t) { t = document.createElement('div'); t.id = 'drym_toast'; document.body.appendChild(t); }
    css(t, { position: 'fixed', bottom: '75px', right: '20px', zIndex: 100000, maxWidth: '380px', padding: '10px 14px',
      background: ok ? '#27ae60' : '#c0392b', color: '#fff', borderRadius: '6px', fontSize: '14px', fontWeight: 'bold',
      boxShadow: '0 2px 8px rgba(0,0,0,.4)', transition: 'opacity .4s', opacity: '1' });
    t.textContent = msg;
    clearTimeout(t.hideTimer);
    t.hideTimer = setTimeout(() => { t.style.opacity = '0'; }, ok ? 4000 : 8000);
  }

  // Salva i dati per Rym: il pannello sulla pagina "Add release" già aperta si aggiorna da solo
  function sendToRym(data) {
    data.savedAt = Date.now(); // rende ogni invio diverso dal precedente (serve all'aggiornamento live su Rym)
    GM_setValue(KEY, JSON.stringify(data));
  }

  // secondi -> "m:ss" (o "h:mm:ss" oltre l'ora); 0 o vuoto -> ''
  function secToTime(sec) {
    const s = Math.round(Number(sec) || 0);
    if (s <= 0) return '';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? h + ':' + pad2(m) + ':' + pad2(r) : m + ':' + pad2(r);
  }

  // durata ISO 8601 ("P00H03M45S", "PT3M45S") -> secondi
  function isoToSec(iso) {
    const m = /^P(?:T)?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(iso || '');
    return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  }

  // =====================================================================
  //  LETTURA DELLE FONTI (usata dalle pagine delle fonti e da "Importa da link")
  // =====================================================================
  // fonte che non risponde: ci si ferma dopo 25 secondi || source that does not answer: give up after 25 seconds
  const WAIT = 25000, SLOW = say('la fonte non risponde, riprova', 'the source is not answering, try again');
  function getJSON(url, ok, ko, wait) {
    const headers = { Accept: 'application/json' };
    let tok = '';
    try { tok = /api\.discogs\.com/.test(url) ? String(GM_getValue('discogs_token') || '').trim() : ''; } catch (e) { tok = ''; }
    if (tok) headers.Authorization = 'Discogs token=' + tok;
    // anonymous: senza i cookie del sito (con i cookie di discogs.com l'API può rispondere 401)
    GM_xmlhttpRequest({
      method: 'GET', url, headers, anonymous: true, timeout: wait || WAIT, ontimeout: () => ko(SLOW),
      onload: (r) => {
        if (r.status !== 200) return ko(r.status);
        let j; try { j = JSON.parse(r.responseText); } catch (e) { return ko('JSON'); }
        ok(j);
      },
      onerror: () => ko(say('rete', 'network'))
    });
  }

  // intestazioni della tracklist: i nomi dei lati ("Side A", "This Side") non si scrivono; dei dischi resta solo il titolo ("CD 1: The Album" → "The Album") (wiki "Standards for track listings")
  const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, uno: 1, due: 2, tre: 3, quattro: 4, eins: 1, zwei: 2, drei: 3, vier: 4, un: 1, deux: 2, trois: 3, dos: 2, tres: 3 };
  const SIDE_WORD = '(?:side|seite|face|lato|lado|cara|kant|kante|sida|strona|puoli|сторона)';
  function readHeading(title, sided) {
    const h = String(title || '').trim().replace(/\s*:\s*$/, '');
    const num = '(\\d+|' + Object.keys(NUM_WORDS).join('|') + ')';
    const strip = (x) => String(x || '').trim().replace(/^[-–—:|.,]+\s*/, '').replace(/^\((.*)\)$|^\[(.*)\]$|^["“](.*)["”]$/, (m, a, b, c) => a || b || c || '').trim();
    const noise = (x) => !x || /^of\s+\d+$/i.test(x) || /^[\d⅓\/ .]+\s*rpm$/i.test(x) || /^(mono|stereo)$/i.test(x);
    let disc = 0, rest = h;
    let m = h.match(new RegExp('^(?:cd|dvd|blu-?ray|bd|sacd|disc|disk|disco|disque|lp|vinyl|cassette|tape|record|vhs)\\s*[-.:#]?\\s*' + num + '(?=$|[\\s:.,\\-–—(\\[])(.*)$', 'i'));
    if (m) { disc = +m[1] || NUM_WORDS[m[1].toLowerCase()] || 0; rest = strip(m[2]); if (noise(rest)) return { disc, side: false, title: '' }; }
    // "Side A", "Side One", "Lato 1", "Side A: Night"
    m = rest.match(new RegExp('^' + SIDE_WORD + '\\s*[-.:#]?\\s*["“]?(?:[a-z]{1,2}|\\d+|[ivx]+|' + Object.keys(NUM_WORDS).join('|') + ')["”]?(?=$|[\\s:.,\\-–—(\\[])(.*)$', 'iu'));
    if (m) { const r = strip(m[1]); const again = r && new RegExp('(^|\\s)' + SIDE_WORD + '$', 'iu').test(r); return { disc, side: true, title: noise(r) || again ? '' : r }; }
    // "This Side", "The Other Side", "A-Side"; on records and tapes also "Sunny Side", "This" / "That"
    if (new RegExp('^' + SIDE_WORD + '$', 'iu').test(rest) || /^(?:the\s+)?(?:this|that|other|another|first|second|third|fourth|one|front|back|[a-z]{1,2}|\d+)[\s-]+side\s*(?:\([^)]*\))?$/i.test(rest)) return { disc, side: true, title: '' };
    if (sided && (new RegExp('^(?:[^\\s]+[\\s-]+){1,3}' + SIDE_WORD + '$', 'iu').test(rest) || /^(this|that|the other|other)( one)?$/i.test(rest))) return { disc, side: true, title: '' };
    if (/^[a-z]\d*$|^\d+$/i.test(rest)) return { disc, side: /^[a-z]/i.test(rest), title: '' };
    return { disc, side: false, title: rest };
  }
  // 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB (box set)
  const sideLetter = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));
  const SIDED_FMT = /^(vinyl|lathe cut|flexi-disc|shellac|acetate|cassette|microcassette|reel-to-reel|8-track cartridge)$/i;

  // codici degli artisti sulla fonte: servono per ricordare un artista già collegato, senza confondere gli omonimi || artist ids on the source: used to remember a linked artist without mixing up namesakes
  function artistIds(prefix, pairs) {
    const seen = new Set();
    return pairs.filter(([name, id]) => { const n = String(name || '').trim(), k = n + '|' + id; if (!n || !id || isVarious(n) || /^(unknown( artist)?|no artist|anonymous|traditional|\[.*\])$/i.test(n) || seen.has(k)) return false; seen.add(k); return true; })
      .map(([name, id]) => [String(name).trim(), prefix + id]).slice(0, 600);
  }
  function normalizeDiscogs(d, doc) {
    // Artista
    let artist = '';
    (d.artists || []).forEach((a) => {
      artist += clean(a.anv || a.name);
      if (a.join) artist += a.join === ',' ? ', ' : ' ' + a.join + ' ';
    });
    artist = artist.trim();

    // Data
    const [y, mo, da] = (d.released || String(d.year || '')).split('-');

    // Formato: salta i contenitori ("Box Set", "All Media") e prende il primo supporto reale
    const media = (d.formats || []).filter((x) => !['Box Set', 'All Media'].includes(x.name));
    const f = media[0] || (d.formats || [])[0] || {};

    // Tracce. Le opere in più movimenti ("index track" di Discogs) diventano, come su Rym,
    // una riga d'intestazione senza numero (il titolo dell'opera) seguita dai movimenti.
    // Anche le intestazioni di sezione ("Registrazioni Live", il nome di un'opera…) diventano righe senza numero;
    // si saltano solo quelle generiche dei lati ("Side A") e dei supporti senza titolo ("CD 1", "DVD").
    const classical = (d.genres || []).includes('Classical');
    const sidedFmt = SIDED_FMT.test(f.name || '');
    const sideNames = [];
    let sideNo = 0; // lato corrente dalle intestazioni || current side from the headings
    const PLAIN_MEDIA_HEADING = /^(cd|dvd|blu-?ray|bd|sacd|disc|disk|lp|vinyl|cassette|tape|record|vhs)\s*[-.:#]?\s*\d*\.?$/i;
    const MEDIA_HEADING = /^(cd|dvd|blu-?ray|bd|sacd|disc|disk|vhs)\b/i; // es. 'DVD "Concerto Live"'
    const pipe = (s) => (s || '').replace(/\|/g, '/');
    // artista della traccia (compilation V/A): "Adham Zahran", "A & B", "A feat. B"
    const artistOf = (list) => {
      let a = '';
      (list || []).forEach((x) => { a += clean(x.anv || x.name); if (x.join) a += x.join === ',' ? ', ' : ' ' + x.join + ' '; });
      return pipe(a.trim());
    };
    const namesOf = (list) => (list || []).map((x) => clean(x.name)).filter((x) => x && !isVarious(x));
    // l'API a volte non dà gli artisti delle sottotracce: si prendono dai dati della pagina Discogs (stessa release)
    const pageArtists = new Map();
    try {
      const ds = JSON.parse(doc && doc.getElementById('dsdata') ? doc.getElementById('dsdata').textContent : 'null').data || {};
      if (Object.keys(ds).some((k) => k === 'Release:{"discogsId":' + d.id + '}')) {
        Object.values(ds).forEach((v) => {
          if (!v || !/^(Sub)?Track$/.test(v.__typename || '') || !(v.primaryArtists || []).length) return;
          const list = v.primaryArtists.map((a) => ({ name: a.displayName || '', anv: a.nameVariation || '', join: a.joiningText || '' }));
          pageArtists.set((v.position || '').trim() + '|' + (v.title || '').trim(), list);
        });
      }
    } catch (e) { /* pagina senza dati: si usa solo l'API || page without data: only the API is used */ }
    const subArtists = (s, t) => ((s.artists || []).length ? s.artists : pageArtists.get((s.position || '').trim() + '|' + (s.title || '').trim()) || t.artists);
    // posizioni "disco.traccia" usate dalle tracce normali: le sottotracce "13.1" sono tracce del disco 13, non movimenti
    const discPrefixes = new Set((d.tracklist || []).filter((t) => t.type_ === 'track').map((t) => ((t.position || '').trim().match(/^(\d+)[.-]\d+$/) || [])[1]).filter(Boolean));
    let n = 0;
    const tracks = [];
    // lettere maiuscole tutte diverse nelle sottotracce (A, B… P dei 78 giri): sono lati, non sottotracce
    const subLetters = (d.tracklist || []).flatMap((t) => (t.type_ === 'index' ? t.sub_tracks || [] : [])).map((x) => (x.position || '').trim()).filter((p) => /^[A-Z]$/.test(p));
    const letterSides = subLetters.length > 1 && new Set(subLetters).size === subLetters.length;
    const subLetter = (p) => /^[a-z]$/i.test(p) && !(letterSides && /^[A-Z]$/.test(p));
    // supporto indicato dalle intestazioni ("CD 1", "DVD"): passa alle tracce che seguono
    let curMedia = null;
    const OPTICAL_HEADING = /^(cd|dvd|blu-?ray|bd|sacd|vhs)\s*[-.:#]?\s*(\d*)\.?(?:\s|$)/i;
    const hint = (row) => { if (sideNo) row.sideHint = sideNo; if (curMedia) { row.mediaHint = curMedia.label; if (curMedia.disc) row.discHint = curMedia.disc; } return row; };
    (d.tracklist || []).forEach((t) => {
      if (t.type_ === 'heading') {
        const h = (t.title || '').trim();
        const om = h.match(OPTICAL_HEADING);
        // CD/DVD: il supporto resta alle tracce; gli altri supporti (LP, cassetta, "Disc") azzerano l'informazione
        const rh = readHeading(h, sidedFmt);
        if (om) curMedia = { label: om[1], disc: om[2] || (rh.disc ? String(rh.disc) : '') };
        else if (PLAIN_MEDIA_HEADING.test(h) || MEDIA_HEADING.test(h)) curMedia = null;
        if (rh.side) { sideNo++; if (!/^(side|face|lato)\s*[a-z0-9]+\.?$|^[a-z]\d*$/i.test(h)) sideNames.push(h); }
        if (!h || PLAIN_MEDIA_HEADING.test(h) || !rh.title) return;
        const row = { pos: '', title: pipe(rh.title), dur: '', header: true };
        if (MEDIA_HEADING.test(h)) row.mediaHeading = true; // sostituita dalla riga "CD"/"DVD" se ci sono più supporti
        tracks.push(row);
        return;
      }
      if (t.type_ === 'index' && Array.isArray(t.sub_tracks) && t.sub_tracks.length) {
        tracks.push({ pos: '', title: pipe(t.title), dur: '', header: true });
        // numero dell'opera: dal campo dell'indice, dalle sottotracce "3.1" / "3.a", altrimenti il prossimo numero libero
        const dotted = (p) => (p || '').trim().match(/^(.+?)[.\-](\d+|[a-z])$/i);
        const firstDot = t.sub_tracks.map((x) => dotted(x.position)).find(Boolean);
        let work = (t.position || '').trim() || (firstDot ? firstDot[1] : '');
        const needRun = !work && t.sub_tracks.some((x) => !(x.position || '').trim() || subLetter((x.position || '').trim()));
        if (needRun) { n++; work = String(n); }
        t.sub_tracks.forEach((s, k) => {
          if (!needRun) n++;
          const sp = (s.position || '').trim();
          const letter = String.fromCharCode(97 + k);
          // "3.1", "3.a", "a" o vuoto -> "3a", "3b"…; le posizioni già distinte ("4", "B2", "3a") restano
          const discTrack = !(t.position || '').trim() && /^(\d+)[.-]\d+$/.test(sp) && discPrefixes.has(sp.match(/^(\d+)/)[1]);
          const pos = discTrack ? sp : (!sp || dotted(sp) || subLetter(sp)) && work ? work + letter : (sp || String(n));
          const sa = subArtists(s, t);
          tracks.push(hint({ pos, title: pipe(s.title), dur: s.duration || '', artist: artistOf(sa), artists: namesOf(sa) }));
        });
        return;
      }
      if (t.type_ === 'track' || t.type_ === 'index') {
        n++;
        tracks.push(hint({ pos: (t.position || String(n)).trim(), title: pipe(t.title), dur: t.duration || '', artist: artistOf(t.artists), artists: namesOf(t.artists) }));
      }
    });

    // copertina a piena risoluzione (immagine principale)
    const img0 = (d.images || []).find((x) => x.type === 'primary') || (d.images || [])[0];
    return {
      source: 'Discogs',
      artistIds: artistIds('d', [d].concat((d.tracklist || []).flatMap((t) => [t].concat(t.sub_tracks || []))).flatMap((x) => [].concat(x.artists || [], x.extraartists || [])).flatMap((a) => [[clean(a.name), a.id], [clean(a.anv || ''), a.id]])),
      artUrl: img0 && img0.uri ? img0.uri : '',
      id: d.id,
      url: 'https://www.discogs.com/release/' + d.id,
      artist,
      artistSearch: clean((d.artists || [])[0]?.name || artist),
      title: d.title || '',
      year: y && y !== '0000' ? y : '',
      month: mo && mo !== '00' ? mo : '',
      day: da && da !== '00' ? da : '',
      labels: (d.labels || []).map((l) => ({ name: clean(l.name), catno: /^none$/i.test(l.catno || '') ? '' : (l.catno || ''), noCat: /^none$/i.test(l.catno || '') })),
      country: d.country || '',
      formatName: f.name || '',
      boxSet: (d.formats || []).some((x) => x.name === 'Box Set'),
      various: (d.artists || []).some((a) => isVarious(a.name)),
      classical,
      descriptions: (d.formats || []).flatMap((x) => x.descriptions || []),
      // descrizioni del supporto principale (più quelle del contenitore Box Set/All Media): decidono tipo e misura
      mainDescriptions: (d.formats || []).filter((x) => x === f || ['Box Set', 'All Media'].includes(x.name)).flatMap((x) => x.descriptions || []),
      formatTexts: (d.formats || []).map((x) => x.text || '').filter(Boolean),
      // testo libero dei soli supporti in vinile/shellac (il colore di un CD allegato non conta)
      vinylTexts: (d.formats || []).filter((x) => /vinyl|lathe|flexi|shellac/i.test(x.name || '')).map((x) => x.text || '').filter(Boolean),
      tracks,
      sideNames,
      credits: (d.extraartists || []).map((c) => clean(c.anv || c.name) + ' – ' + c.role + (c.tracks ? ' (' + c.tracks + ')' : '')),
      genres: d.genres || [],
      styles: d.styles || [],
      notes: d.notes || '',
      bonusHeading: (d.tracklist || []).some((t) => t.type_ === 'heading' && /bonus/i.test(t.title || '')),
      compiledBy: (d.extraartists || []).some((c) => COMPILER_ROLE.test(c.role || '') && !c.tracks),
      // chi ha compilato/presentato la raccolta (può comparire anche come artista della release)
      compilers: (d.extraartists || []).filter((c) => COMPILER_ROLE.test(c.role || '') && !c.tracks).map((c) => clean(c.name)),
      // "feat." da aggiungere come crediti featured su Rym (per traccia o per l'intera release)
      featured: [...new Set([
        ...(d.tracklist || []).flatMap((t) => [t].concat(t.sub_tracks || []))
          .flatMap((t) => (t.extraartists || []).filter((c) => /featuring/i.test(c.role || '')).map((c) => clean(c.anv || c.name) + (t.position ? ' (' + t.position + ')' : ''))),
        ...(d.extraartists || []).filter((c) => /featuring/i.test(c.role || '')).map((c) => clean(c.anv || c.name) + (c.tracks ? ' (' + c.tracks + ')' : ''))
      ])],
      // interpreti (per la classica: il file under su Rym va a loro)
      performers: [...new Set((d.extraartists || [])
        .filter((c) => /conductor|orchestra|ensemble|choir|chorus|soloist|quartet|trio|violin|viola|cello|piano|soprano|tenor|baritone|mezzo|contralto|harpsichord|organ|guitar|flute|oboe|clarinet|bassoon|horn|trumpet|harp/i.test(c.role || ''))
        .map((c) => clean(c.anv || c.name) + ' (' + c.role + ')'))],
      // artisti principali con i loro legami ("&", "Feat.", "/")
      artistsList: (d.artists || []).map((a) => ({ name: clean(a.name), anv: clean(a.anv || ''), join: (a.join || '').trim(), various: isVarious(a.name) })),
      // crediti strutturati: release (con campo tracce) e per traccia
      creditList: (d.extraartists || []).map((c) => ({ name: clean(c.anv || c.name), role: c.role || '', tracks: c.tracks || '' }))
        .concat((d.tracklist || []).flatMap((t) => [t].concat(t.sub_tracks || []))
          .flatMap((t) => (t.extraartists || []).map((c) => ({ name: clean(c.anv || c.name), role: c.role || '', tracks: (t.position || '').trim() })))),
      rightsSocieties: (d.identifiers || []).filter((x) => /rights society/i.test(x.type || '')).map((x) => x.value || ''),
      depositoLegal: (d.identifiers || []).some((x) => /dep[oó]sito legal/i.test(x.type || '')),
      companies: (d.companies || []).map((c) => ({ name: clean(c.name), role: c.entity_type_name || '' })),
      series: (d.series || []).map((x) => clean(x.name) + (x.catno && !/^none$/i.test(x.catno) ? ' ' + x.catno : '')),
      formatsAll: (d.formats || []).map((x) => ({ name: x.name || '', qty: x.qty || '1', descriptions: x.descriptions || [], text: x.text || '' }))
    };
  }

  function readJsonLd(doc) {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = JSON.parse(s.textContent);
        const t = [].concat(j['@type'] || []).join(' ');
        if (/MusicAlbum|MusicRecording/.test(t)) return j;
      } catch (e) { /* blocco non valido: ignora */ }
    }
    return null;
  }

  function readTralbum(doc) {
    const el = doc.querySelector('[data-tralbum]');
    if (!el) return null;
    try { return JSON.parse(el.getAttribute('data-tralbum')); } catch (e) { return null; }
  }

  // "Austin (ro)", "Offset (ECU)", "DAV (Croatia)": la nazione distingue gli omonimi, non fa parte del nome
  const CC = 'UK|GB|US|USA|NL|DE|GER|FR|FRA|IT|ITA|ES|ESP|SP|PT|BR|BRA|AR|ARG|AU|AUS|CA|CAN|JP|JPN|RO|ROU|ECU|EC|CL|CHL|CO|COL|PE|PER|MX|MEX|UY|URU|VE|VEN|BE|BEL|CH|SUI|AT|AUT|PL|POL|CZ|SK|HU|HUN|BG|BUL|RS|SRB|HR|CRO|SI|GR|GRE|TR|TUR|RU|RUS|UA|UKR|BY|GE|GEO|AM|AZ|IL|ISR|IE|IRL|DK|DEN|SE|SWE|NO|NOR|FI|FIN|EE|LV|LT|IS|LU|MD|KR|KOR|CN|IN|IND|ZA|RSA|TN|TUN|MA|MAR|EG|LB|NZ';
  const noCountry = (n) => { const x = String(n || ''); const m = x.match(/^(.*\S)\s+\(([^()]+)\)$/); return m && (new RegExp('^(?:' + CC + ')$', 'i').test(m[2]) || RYM_COUNTRIES.some((c) => c.toLowerCase() === m[2].toLowerCase())) ? m[1] : x; };
  // riga di crediti scritta nel testo di Bandcamp: "Written and produced by X", "Vocals on 3 by X", "Scritto e prodotto da X", "Artwork: X" -> [{ name, role, tracks }] || credit line in the Bandcamp text
  const ROLE_WORDS = [
    [/^(?:scritt[oaie]|escrit[oa]s?|écrite?s?|geschrieben)$/i, 'Written'], [/^(?:compost[oaie]|compuest[oa]s?|composée?s?|komponiert)$/i, 'Composed'],
    [/^(?:prodott[oaie]|producid[oa]s?|produzid[oa]s?|produite?s?|produziert|produzione)$/i, 'Produced'], [/^(?:arrangiat[oaie]|arrangiament[oi]|arreglad[oa]s?|arranjad[oa]s?|arrangée?s?|arrangiert)$/i, 'Arranged'],
    [/^(?:registrat[oaie]|registrazion[ei]|grabad[oa]s?|gravad[oa]s?|enregistrée?s?|aufgenommen)$/i, 'Recorded'], [/^(?:mi(?:x|ss)at[oaie]|mi(?:x|ss)aggio|mezclad[oa]s?|mixad[oa]s?|mixagem|mixée?s?|gemischt|abgemischt|mix)$/i, 'Mixed'],
    [/^(?:masterizzat[oaie]|masterizzazione|masterizad[oa]s?|masterização|masterisée?s?|gemastert|master)$/i, 'Mastered'], [/^(?:suonat[oaie]|eseguit[oaie]|tocad[oa]s?|gespielt)$/i, 'Performed'],
    [/^(?:remixat[oaie]|remixad[oa]s?|remixée?s?)$/i, 'Remixed'], [/^(?:copertina|portada|capa|pochette)$/i, 'Cover'], [/^(?:illustrazion[ei]|disegn[oi]|ilustración|illustration)$/i, 'Illustration'], [/^(?:grafica|progetto grafico|diseño|graphisme|grafik|gestaltung)$/i, 'Design'],
    [/^(?:fot[oi]|fotografi[ae]|fotografía|photographies?|fotos?)$/i, 'Photography'], [/^(?:test[oi]|paroles|letras?)$/i, 'Lyrics'], [/^(?:music(?:a|he)|musique|música|musik)$/i, 'Music'], [/^(?:voc[ei]|voix|voz|gesang)$/i, 'Vocals'],
    [/^(?:chitarr[ae]|guitarra|guitare|gitarre)$/i, 'Guitar'], [/^(?:basso|bajo|baixo|basse)$/i, 'Bass'], [/^(?:batteria|batería|bateria|batterie|schlagzeug)$/i, 'Drums'], [/^(?:pianoforte)$/i, 'Piano'], [/^(?:sintetizzator[ei]|synth)$/i, 'Synthesizer'],
    [/^(?:tastier[ae]|teclados?|claviers?)$/i, 'Keyboards'], [/^(?:percussioni|percusión|percussão|percussions)$/i, 'Percussion'], [/^(?:sassofono|sax)$/i, 'Saxophone'], [/^(?:tromba|trompeta|trompette)$/i, 'Trumpet'], [/^(?:violino|violín|violon)$/i, 'Violin']
  ];
  function readCreditLine(line, count) {
    let l = String(line || '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().replace(/^[-–—•*·]\s*/, '').replace(/[.,]$/, '');
    if (!l || l.length > 160) return null;
    // "Written by A, except track 3 written by B": A su tutte tranne la 3, B sulla 3 || A on every track but 3, B on 3
    const ex = l.match(/^(.+?),?\s*[(]?\b(?:except|excluding|tranne|eccetto|salvo|excepto|exceto|sauf|außer)\b\s*(?:for\s+|on\s+|la\s+|le\s+)?(?:tracks?|tracc[ei]a?|bran[oi]|pistas?|titres?|faixas?|songs?)?\s*(\d{1,3}(?:\s*(?:,|&|and|e)\s*\d{1,3})*)\b\s*[,:]?\s*(.*?)[)]?$/i);
    if (ex) {
      const out = ex[2].split(/\D+/).map(Number), A = readCreditLine(ex[1], count);
      if (!A || out.some((n) => n < 1 || n > count)) return null;
      const rest = Array.from({ length: count }, (x, i) => i + 1).filter((n) => !out.includes(n)).join(', ');
      return A.map((c) => Object.assign(c, { tracks: rest })).concat((ex[3] && readCreditLine('track ' + out.join(', ') + ' ' + ex[3], count)) || []);
    }
    // tracce: "on 3", "on tracks 2 & 4", "(tracks 1-3)", "sulla traccia 3"; solo numeri che esistono nel disco || only numbers that exist on the record
    let tracks = '';
    const NUMS = '(\\d{1,3}(?:\\s*(?:,|&|\\+|-|–|\\band\\b|\\be\\b|\\bto\\b)\\s*\\d{1,3})*)';
    const WORD = '(?:track(?:s)?|tracc[ei]a?|bran[oi]|pistas?|titres?|faixas?|songs?|no\\.?|#)';
    const TR = [new RegExp('\\s*[(\\[]\\s*(?:(?:on|su|sulle|sulla|sul|en|sur|auf|em)\\s+)?' + WORD + '?\\s*' + NUMS + '\\s*[)\\]]', 'i'), new RegExp('\\s+(?:on|su|sulle|sulla|sul|en|sur|auf|em)\\s+' + WORD + '?\\s*' + NUMS + '(?=\\s|$|:)', 'i'), new RegExp('^' + WORD + '\\s*' + NUMS + '\\s*[:,-]?\\s+(?=\\p{L})', 'iu')];
    for (const re of TR) {
      const m = l.match(re);
      if (!m) continue;
      const list = [];
      m[1].replace(/\s*(?:to|–)\s*/gi, '-').split(/\s*(?:,|&|\+|\band\b|\be\b)\s*/i).forEach((x) => { const r = x.split(/\s*-\s*/).map(Number); for (let i = r[0]; i <= (r[1] || r[0]) && list.length < 200; i++) list.push(i); });
      if (!list.length || list.some((n) => n < 1 || n > count)) return null;
      tracks = [...new Set(list)].join(', ');
      l = (l.slice(0, m.index) + ' ' + l.slice(m.index + m[0].length)).replace(/\s+/g, ' ').replace(/\s+:/, ':').trim();
      break;
    }
    const m = l.match(/^(\p{L}[\p{L} &\/,'’-]{2,60}?)\s+(by|:|di|del|da|dal|dalla|a cura di|por|par|von|de)\s+(.{2,80})$/iu) || l.match(/^(\p{L}[\p{L} &\/,'’-]{2,60}?)(:)\s*(.{2,80})$/iu);
    if (!m) return null;
    const native = /^(by|:)$/i.test(m[2]);
    const head = m[1].replace(/^(?:all\s+)?(?:tracks?|songs?|music|tutti i brani|tutte le tracce|tutto|brani)\s+(?=\p{L}+(?:ed|en|tt[oaie]|at[oaie]|st[oaie])\b)/iu, '').replace(/^(?:this|the)\s+(?:record|album|ep|lp|release|track|music)\s+(?:was|is|has been)\s+/i, '').replace(/\s+(?:in|at|@)\s+.+$/i, '');
    const roles = head.split(/\s*(?:,|&|\/|\band\b|\bund\b|\s(?:e|ed|et|y)\s)\s*/i).map((r) => r.trim()).filter(Boolean);
    if (!roles.length || !roles.every((r) => r.split(/\s+/).length <= 3)) return null;
    const known = roles.map((r) => (ROLE_WORDS.find(([re]) => re.test(r)) || [])[1]);
    // con "di", "da", "por"… servono ruoli noti: "Canzoni di una volta" non è un credito || with "di", "da", "por"… only known roles
    if (!native && !known.every(Boolean)) return null;
    // "mix: Bob" è un ruolo; "Mix by" pure; "Master of Puppets by X" resta fuori per la regola delle 3 parole || -
    const names = m[3].replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+(?:at|@|for|in|presso|nello|nel|chez|bei|im|en)\s+.*$/i, '').split(native ? /\s*(?:,|&|\band\b|\+)\s*/i : /\s*(?:,|&|\+|\s(?:e|ed|et|y|und)\s)\s*/i).map((n) => n.trim()).filter((n) => n && n.length <= 40 && !/https?:|www\.|\bby\b/i.test(n));
    return names.flatMap((n) => roles.map((r, i) => { const x = known[i] || r; return { name: n, role: x.charAt(0).toUpperCase() + x.slice(1) + (/ by$/i.test(x) ? '' : ' By'), tracks }; }));
  }
  function normalizeBandcamp(doc, loc) {
    const ld = readJsonLd(doc);
    const tr = readTralbum(doc);
    if (!ld && !tr) throw new Error(say('Dati album non trovati.', 'Album data not found.'));
    const isTrack = loc.pathname.startsWith('/track/');

    const title = stripPromo((tr?.current?.title || ld?.name || '').trim());
    const artist = (tr?.artist || ld?.byArtist?.name || '').trim();
    if (!title || !artist) throw new Error(say('Titolo o artista mancanti.', 'Missing title or artist.'));

    // Edizioni in vendita: digitale e fisiche (vinile, CD, cassetta) dallo schema.org
    const releases = [].concat(ld?.albumRelease || ld?.inAlbum?.albumRelease || []).filter((x) => x && typeof x === 'object');
    // Etichetta: prima il campo "recordLabel", poi l'account che pubblica se diverso dall'artista
    const labelOf = (x) => (x && x.recordLabel && x.recordLabel.name) || '';
    const digitalRel = releases.find((x) => /DigitalFormat$/.test(String(x.musicReleaseFormat || '')));
    const recordLabel = (labelOf(digitalRel) || releases.map(labelOf).find(Boolean) || '').trim();
    const publisher = (ld?.publisher?.name || '').trim();
    let labelName = recordLabel || (publisher && publisher.toLowerCase() !== artist.toLowerCase() ? publisher : '');
    let labels = labelName && labelName.toLowerCase() !== artist.toLowerCase() ? [{ name: labelName, catno: '', noCat: false }] : [];

    // Data, es. "15 Mar 2019 00:00:00 GMT"
    const ymd = (v) => { const x = new Date(v || ''); return isNaN(x) ? null : [String(x.getUTCFullYear()), pad2(x.getUTCMonth() + 1), pad2(x.getUTCDate())]; };
    let year = '', month = '', day = '', oldDate = '';
    const rel = ymd(tr?.current?.release_date || tr?.album_release_date || ld?.datePublished);
    // data di pubblicazione: quando l'album è comparso su Bandcamp (la data di uscita la sceglie l'artista)
    const pub = ymd(tr?.current?.publish_date);
    if (rel) {
      [year, month, day] = rel;
      // Bandcamp esiste dal 2008: una data precedente è quella dell'uscita originale, non dell'issue digitale.
      // Rym: se non c'è una fonte affidabile per la data digitale, va lasciata vuota.
      if (+year < 2008) { oldDate = [day, month, year].join('/'); year = month = day = ''; }
    }
    const pubDate = pub ? pub.join('-') : '';
    const relDate = rel ? rel.join('-') : '';
    // pubblicata molto dopo la data di uscita: probabile ristampa digitale di un'uscita più vecchia
    const lateUpload = !!(rel && pub && (Date.parse(pubDate) - Date.parse(relDate)) > 45 * 864e5);

    // Scaricabile? (Rym: issue Bandcamp = versione scaricabile, formato lossless se disponibile)
    const tinfo = (tr && Array.isArray(tr.trackinfo)) ? tr.trackinfo : [];
    let downloadable = null;
    if (tr && tr.freeDownloadPage) downloadable = true;
    else if (tinfo.some((t) => t.is_downloadable === true)) downloadable = true;
    else if (tinfo.length && tinfo.every((t) => t.is_downloadable === false)) downloadable = false;

    // Tracce: prima dal blocco data-tralbum, altrimenti dallo schema.org
    let tracks = [];
    if (tr && Array.isArray(tr.trackinfo) && tr.trackinfo.length) {
      tracks = (isTrack ? tr.trackinfo.slice(0, 1) : tr.trackinfo).map((t, i) => ({ pos: isTrack ? '1' : String(t.track_num || i + 1), title: (t.title || '').replace(/\|/g, '/'), dur: secToTime(t.duration), artist: (t.artist || '').trim() }));
    } else if (ld?.track?.itemListElement) {
      tracks = ld.track.itemListElement.map((e, i) => ({ pos: String(e.position || i + 1), title: (e.item?.name || '').replace(/\|/g, '/'), dur: secToTime(isoToSec(e.item?.duration)) }));
    } else if (isTrack && ld) {
      tracks = [{ pos: '1', title: (ld.name || '').replace(/\|/g, '/'), dur: secToTime(isoToSec(ld.duration)) }];
    }

    // titoli con posizione e artista davanti ("A1 Ter Bandits : Calling Pete"): restano solo i titoli; la posizione serve solo per vinili e cassette
    const POS = /^\s*([A-Za-z]\d{1,2}|\d{1,2})(?:[.)]\s*|\s+-\s+|\s+)(?=\S)/;
    if (tracks.length >= 2 && tracks.every((t) => POS.test(t.title))) tracks.forEach((t) => { t.sidePos = t.title.match(POS)[1].toUpperCase(); t.title = t.title.replace(POS, ''); });
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const ART = new RegExp('^\\s*' + esc(artist) + '\\s*(?::|\\s-|\\s–)\\s+', 'i');
    if (tracks.length && tracks.filter((t) => ART.test(t.title)).length >= Math.ceil(tracks.length / 2)) tracks.forEach((t) => { t.title = t.title.replace(ART, ''); });
    // tracce "Artista - Titolo" (compilation di etichetta): artista e titolo separati
    const SEP_T = /^(.+?)\s+[-–—]\s+(.+)$/;
    if (tracks.length >= 2 && tracks.filter((t) => !t.artist && SEP_T.test(t.title)).length >= Math.ceil(tracks.length * 0.8)) {
      tracks.forEach((t) => { const m = !t.artist && t.title.match(SEP_T); if (m) { t.artist = m[1].trim(); t.title = m[2].trim(); } });
    }
    tracks.forEach((t) => { t.artist = noCountry(t.artist); });
    const keyOf = (x) => (x || '').toLowerCase().replace(/\s+/g, ' ').trim();
    tracks.forEach((t) => { t.artists = (t.artist || '').split(/\s*,\s*|\s+&\s+/).map((x) => x.trim()).filter(Boolean); });
    const trackNames = [];
    tracks.forEach((t) => t.artists.forEach((n) => { if (!trackNames.some((x) => keyOf(x) === keyOf(n))) trackNames.push(n); }));
    const others = trackNames.filter((n) => keyOf(n) !== keyOf(artist));
    // l'account della pagina è spesso l'etichetta: con artisti diversi nelle tracce è un V/A (o split) dell'etichetta
    const pageTitle = (tr?.current?.title || ld?.name || '');
    const vaWords = /\b(various artists|v\/a)\b|(^|[\s\/|(\[-])va([\s)\]:|\/-]|$)/i.test(pageTitle + ' ' + artist);
    const labelish = /\b(records?|recordings|sounds?|music|label|tapes|audio|editions?|productions?|imprint|collective)\b/i.test(artist);
    let multi = false, realArtist = artist;
    if (others.length >= 2 || (vaWords && trackNames.length >= 2)) multi = true;
    else if (others.length === 1 && trackNames.length === 1 && (labelish || tracks.every((t) => t.artists.length))) realArtist = others[0];
    // titolo "Artista - Titolo [CAT]" su un account di etichetta: via l'artista dal titolo, ed è lui l'artista
    let relTitle = title;
    const tm = !multi && title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (tm) {
      const X = tm[1].trim();
      const catInTitle = /[\[(]\s*[A-Za-z]{2,8}[\s-]?\d{2,5}[A-Za-z]?\s*[\])]\s*$/.test(title);
      if (keyOf(X) === keyOf(realArtist)) relTitle = tm[2].trim();
      else if (keyOf(realArtist) === keyOf(artist) && !vaWords && (labelish || catInTitle || (trackNames.length === 1 && keyOf(trackNames[0]) === keyOf(X)))) { realArtist = X; relTitle = tm[2].trim(); }
    }
    if ((multi || realArtist !== artist) && !labels.length) labels = [{ name: artist, catno: '', noCat: false }];
    // crediti scritti nel testo ("mastered by X", "artwork: Y") -> righe di credito
    const creditText = [doc.querySelector('.tralbum-credits') && doc.querySelector('.tralbum-credits').textContent, tr?.current?.credits].find(Boolean) || '';
    const textCredits = [];
    creditText.split(/\n|<br>|;/).forEach((l) => { const c = readCreditLine(l, tracks.length); if (c) textCredits.push(...c); });

    // pagina traccia che fa parte di un album: non è un singolo a sé
    const partOfAlbum = isTrack && !!(tr?.album_url || (ld?.inAlbum && (ld.inAlbum.numTracks || 0) > 1));

    // copertina originale (suffisso _0 = file caricato dall'artista, non l'anteprima quadrata)
    const artId = tr?.art_id || tr?.current?.art_id || 0;
    const artUrl = artId ? 'https://f4.bcbits.com/img/a' + String(artId).padStart(10, '0') + '_0.jpg' : '';

    // codice embed per i media link di Rym (solo album: Rym non supporta le tracce Bandcamp)
    let embed = '';
    try {
      const em = JSON.parse(doc.querySelector('[data-embed]')?.getAttribute('data-embed') || 'null');
      if (em && em.tralbum_param && em.tralbum_param.name === 'album') {
        const href = loc.origin + loc.pathname;
        embed = '<iframe style="border: 0; width: 350px; height: 470px;" src="https://bandcamp.com/EmbeddedPlayer/album=' + em.tralbum_param.value +
          '/size=large/bgcol=ffffff/linkcol=0687f5/tracklist=false/transparent=true/" seamless><a href="' + href + '">' +
          (em.album_title || title).replace(/[<>"]/g, '') + ' by ' + (em.artist || artist).replace(/[<>"]/g, '') + '</a></iframe>';
      }
    } catch (e) { /* - */ }

    // edizioni fisiche: da schema.org e dal blocco "packages" (campi letti con tolleranza)
    const FORMAT_LD = { VinylFormat: 'Vinyl', CDFormat: 'CD', CassetteFormat: 'Cassette', DVDFormat: 'DVD' };
    const pk = Array.isArray(tr?.packages) ? tr.packages : [];
    const physical = releases.filter((x) => x.musicReleaseFormat && x.musicReleaseFormat !== 'DigitalFormat').map((x, i) => {
      const p = pk[i] || {};
      return {
        format: FORMAT_LD[String(x.musicReleaseFormat).replace(/^.*\//, '')] || '',
        name: (x.name || p.title || '').trim(),
        type: (p.type_name || p.type_title || '').trim(),
        desc: (x.description || p.description || '').trim(),
        catno: (x.catalogNumber || p.catalog_number || p.sku || '').toString().trim(),
        date: (ymd(p.release_date || p.new_date) || []).join('-'),
        edition: p.edition_size || ''
      };
    });
    if (!physical.length) pk.forEach((p) => physical.push({
      format: /vinyl|record|lp\b|7"|10"|12"/i.test(p.type_name || p.title || '') ? 'Vinyl' : /cassette|tape/i.test(p.type_name || p.title || '') ? 'Cassette' : /\bcd\b|compact disc/i.test(p.type_name || p.title || '') ? 'CD' : '',
      name: (p.title || '').trim(), type: (p.type_name || '').trim(), desc: (p.description || '').trim(),
      catno: (p.catalog_number || p.sku || '').toString().trim(), date: (ymd(p.release_date || p.new_date) || []).join('-'), edition: p.edition_size || ''
    }));

    return {
      source: 'Bandcamp',
      url: loc.origin + loc.pathname,
      artist: multi ? 'Various Artists' : realArtist,
      artistSearch: multi ? '' : realArtist,
      title: relTitle,
      year, month, day,
      labels,
      creditList: textCredits,
      country: '',
      formatName: 'File',
      boxSet: false,
      various: multi || isVarious(artist),
      descriptions: [],
      formatTexts: [],
      tracks,
      credits: [],
      typeHint: isTrack && !partOfAlbum ? 'i' : '',
      // tag della pagina (servono per riconoscere le colonne sonore) e testi "about"/"credits"
      styles: [...doc.querySelectorAll('.tralbum-tags a, a.tag')].map((a) => a.textContent.trim()).filter(Boolean),
      notes: [...doc.querySelectorAll('.tralbum-about, .tralbum-credits')].map((e) => e.textContent).join('\n') ||
        [tr?.current?.about, tr?.current?.credits].filter(Boolean).join('\n'),
      cc: !!doc.querySelector('#license a[href*="creativecommons.org"], a[href*="creativecommons.org/licenses"]'),
      selfReleased: labels.length === 0,
      streaming: true,
      lossless: downloadable !== false,      // i download Bandcamp includono FLAC/ALAC/WAV
      streamingOnly: downloadable === false,
      downloadUnknown: downloadable === null,
      oldDate,
      relDate, pubDate, lateUpload,
      partOfAlbum,
      preorder: !!(tr?.album_is_preorder || tr?.is_preorder),
      artUrl, noArt: !artId, embed,
      mediaLinks: embed ? [{ service: 'Bandcamp', url: embed }] : [],
      physical,
      labelLocation: (ld?.publisher?.foundingLocation?.name || '').trim()
    };
  }

  function normalizeBeatport(nd) {
    const pp = nd.props.pageProps;
    const r = pp.release;
    const t0 = (x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    // "DAV (Croatia)": la nazione tra parentesi serve a Beatport per distinguere omonimi
    const bpName = (n) => t0(n).replace(/\s+\((?:[A-Z][a-z]+(?:\s[A-Z][a-z]+)*|UK|US|USA|NL|DE|FR|IT|ES|BR|AR|AU|CA|JP)\)$/, '');
    const q = (pp.dehydratedState?.queries || []).find((x) => Array.isArray(x.queryKey) && x.queryKey[0] === 'tracks');
    let list = (q && q.state && q.state.data && q.state.data.results) || [];
    // l'ordine dei dati è al contrario di quello del sito: si ordina per id crescente
    list = list.slice().sort((a, b2) => (a.id || 0) - (b2.id || 0));
    const relArtists = (r.artists || []).map((a) => bpName(a.name)).filter(Boolean);
    const bogus = (n) => /^(remixes|various|various artists|va|v\/a)$/i.test(n);
    const various = /^various artists$/i.test(t0(r.name)) || relArtists.length >= 5 || relArtists.every(bogus);
    const artist = various ? 'Various Artists' : relArtists.join(', ');
    const artistsList = various ? [{ name: 'Various Artists', anv: '', join: '', various: true }] : relArtists.map((n, i) => ({ name: n, anv: '', join: i < relArtists.length - 1 ? ',' : '', various: false }));
    const tracks = list.map((t, i) => {
      let title = t0(t.name);
      const mix = t0(t.mix_name);
      // "Original Mix" non si scrive; le altre versioni tra parentesi, se non già nel nome
      if (mix && !/^original( mix| version)?$/i.test(mix) && !title.toLowerCase().includes(mix.toLowerCase())) title += ' (' + mix + ')';
      const artists = (t.artists || []).map((a) => bpName(a.name)).filter((n) => n && !bogus(n));
      return { pos: String(i + 1), title: title.replace(/\|/g, '/'), dur: t0(t.length), artist: artists.join(', '), artists, remixers: (t.remixers || []).map((a) => bpName(a.name)) };
    });
    const creditList = [];
    tracks.forEach((t) => t.remixers.forEach((n) => creditList.push({ name: n, role: 'Remix', tracks: t.pos })));
    tracks.forEach((t) => { delete t.remixers; });
    const genres = [...new Set(list.map((t) => t0(t.genre && t.genre.name)).concat(list.map((t) => t0(t.sub_genre && t.sub_genre.name))).filter(Boolean))];
    let [year, month, day] = (t0(r.new_release_date || r.publish_date).match(/^(\d{4})-(\d{2})-(\d{2})/) || []).slice(1);
    let oldDate = '';
    // Beatport esiste dal 2004: una data precedente non è quella dell'issue digitale
    if (year && +year < 2004) { oldDate = [year, month, day].join('-'); year = month = day = ''; }
    // "Howl Label" / "Howl (Label)": "Label" è un'aggiunta interna di Beatport per gli omonimi
    const label = t0(r.label && r.label.name).replace(/\s*(?:\(label\)|\blabel)\s*$/i, '').trim();
    const catno = t0(r.catalog_number);
    const img = r.image && (r.image.dynamic_uri || r.image.uri) ? String(r.image.dynamic_uri || r.image.uri).replace('{w}x{h}', '1400x1400') : '';
    return {
      source: 'Beatport',
      artistIds: artistIds('b', [r].concat(list).flatMap((x) => [].concat(x.artists || [], x.remixers || [])).map((a) => [bpName(a.name), a.id])),
      url: 'https://www.beatport.com/release/' + (r.slug || 'release') + '/' + r.id,
      artist,
      artistSearch: various ? '' : relArtists[0] || '',
      artistsList,
      title: t0(r.name),
      year: year || '', month: month || '', day: day || '',
      labels: label ? [{ name: label, catno: catno && catno !== t0(r.upc) ? catno : '', noCat: false }] : [],
      country: '',
      formatName: 'File',
      boxSet: false,
      various,
      descriptions: [], formatTexts: [],
      tracks,
      credits: [], creditList,
      genres: genres.length ? ['Electronic'] : [], styles: genres,
      notes: t0(r.desc),
      typeHint: '',
      selfReleased: !label,
      // Beatport: solo anteprime e streaming in abbonamento per DJ, non un servizio di ascolto -> solo "Digital file" (Digital releases §8)
      streaming: false,
      lossless: true,
      oldDate,
      preorder: !!r.pre_order,
      artUrl: img, noArt: false
    };
  }

  // tutti gli artisti citati nei dati MusicBrainz, col loro identificativo || every artist in the MusicBrainz data, with its id
  function mbArtists(root) {
    const out = [], seen = new Set();
    const walk = (x, depth) => {
      if (!x || typeof x !== 'object' || depth > 14 || seen.has(x)) return;
      seen.add(x);
      if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1));
      if (x.entityType === 'artist' && x.gid) out.push([x.name, x.gid]);
      if (x.artist && x.artist.gid && x.name) out.push([x.name, x.artist.gid]);
      Object.keys(x).forEach((k) => walk(x[k], depth + 1));
    };
    walk(root, 0);
    return out;
  }
  function normalizeMB(doc, loc) {
    const js = [...doc.querySelectorAll('script[type="application/json"]')].map((x) => x.textContent).find((x) => x.includes('"initialCreditsMode"'));
    if (!js) throw new Error(say('dati release non trovati.', 'release data not found.'));
    const j = JSON.parse(js);
    const r = j.release;
    const LT = (j.initialLinkedEntities && j.initialLinkedEntities.link_type) || {};
    const t0 = (x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    const pipe = (x) => t0(x).replace(/\|/g, '/');
    const acList = (ac) => ((ac && ac.names) || []).map((a) => ({ name: t0(a.artist && a.artist.name) || t0(a.name), anv: t0(a.name), join: t0(a.joinPhrase) }));
    const acText = (ac) => acList(ac).map((a, i, l) => a.anv + (i < l.length - 1 ? (a.join === ',' ? ', ' : ' ' + a.join + ' ') : '')).join('').replace(/\s+([,;])/g, '$1').replace(/\s{2,}/g, ' ').trim();
    const msTime = (ms) => secToTime(Math.round((ms || 0) / 1000));
    const cap = (x) => t0(x).replace(/(^|\s)(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase());
    // ruolo in stile Discogs dal tipo di relazione MusicBrainz
    const MOD = /^(additional|guest|solo|assistant|associate|co|executive|partial|live|instrumental|cover|translator)$/;
    const roleOf = (rl) => {
      const id = rl.linkTypeID;
      const attrs = (rl.attributes || []).map((a) => t0(a.typeName || (a.type && a.type.name))).filter(Boolean);
      const own = attrs.filter((a) => !MOD.test(a));
      const pre = attrs.filter((a) => /^(assistant|associate|co|executive)$/.test(a)).map((a) => (a === 'co' ? 'Co-' : cap(a) + ' ')).join('');
      if (id === 148) return own.length ? own.map((a) => (/quartet|quintet|trio|ensemble|consort/i.test(a) ? 'Ensemble' : cap(a))) : ['Instruments'];
      if (id === 149) return own.length ? own.map(cap) : ['Vocals'];
      const fixed = { 150: 'Orchestra', 151: 'Conductor', 152: 'Chorus Master', 156: 'Performer', 153: 'Remix', 154: 'Remix', 143: 'Mixed By', 26: 'Mixed By', 42: 'Mastered By', 136: 'Mastered By', 24: 'Liner Notes', 20: 'Photography By', 18: 'Art Direction', 27: 'Graphic Design', 993: 'Artwork', 19: 'Design', 928: 'Design', 929: 'Booklet Editor', 168: 'Composed By', 165: 'Lyrics By', 167: 'Written-By', 293: 'Arranged By', 297: 'Arranged By', 158: 'Arranged By', 295: 'Arranged By', 164: 'Orchestrated By', 300: 'Orchestrated By' };
      if (fixed[id]) return [pre + fixed[id]];
      const lt = LT[String(id)] || {};
      if (!lt.name || /^(misc|recorded at|mixed at|copyright|phonographic copyright|publishing|premiere|dedication|parts|performance|arrangement|wikidata)/.test(lt.name)) return [];
      return [pre + cap(lt.name)];
    };
    // tracce: posizioni "A1" del vinile o numeri; con più supporti "2-3" come su Discogs
    const mediums = r.mediums || [];
    const multi = mediums.length > 1;
    const credits = new Map();
    const credit = (name, role, pos) => {
      const k = name.toLowerCase() + '|' + role;
      if (!credits.has(k)) credits.set(k, { name, role, tracks: [], all: false });
      const c = credits.get(k);
      if (pos == null) c.all = true; else if (!c.tracks.includes(pos)) c.tracks.push(pos);
    };
    const tracks = [];
    let anyParts = false, conductor = false;
    const composerIds = new Set();
    mediums.forEach((m) => {
      const rows = [];
      // titolo del disco: riga in grassetto sopra le sue tracce
      const mt = multi ? readHeading(m.name, false).title : '';
      if (mt) tracks.push({ pos: '', title: pipe(mt), dur: '', header: true });
      (m.tracks || []).forEach((t) => {
        const num = t0(t.number) || String(t.position);
        const pos = multi && /^\d+$/.test(num) ? m.position + '-' + num : num;
        const rec = t.recording || {};
        const rels = rec.relationships || [];
        rels.filter((x) => x.target_type === 'artist').forEach((x) => {
          if (x.linkTypeID === 151 || x.linkTypeID === 150) conductor = true;
          roleOf(x).forEach((role) => credit(t0(x.target.name) || t0(x.entity0_credit), role, pos));
        });
        // opere: compositori (e parolieri/arrangiatori) e opera "madre" per i movimenti
        let work = '', parent = null;
        rels.filter((x) => x.linkTypeID === 278 && x.target).forEach((x) => {
          const w = x.target;
          work = work || t0(w.name);
          (w.relationships || []).forEach((y) => {
            if (y.target_type === 'artist' && [168, 165, 167, 293, 164].includes(y.linkTypeID)) { roleOf(y).forEach((role) => credit(t0(y.target.name) || t0(y.entity0_credit), role, pos)); if (y.linkTypeID === 168) composerIds.add(y.target.gid || y.target.name); }
            if (y.linkTypeID === 281 && y.backward && y.target) { parent = parent || { id: y.target.gid || y.target.id, name: t0(y.target.name) }; anyParts = true; }
          });
          // traccia collegata all'opera intera che ha dei movimenti: più tracce consecutive sono i suoi movimenti
          if (!parent && (w.relationships || []).some((y) => y.linkTypeID === 281 && !y.backward)) { parent = { id: w.gid || w.id, name: t0(w.name) }; anyParts = true; }
        });
        const al = acList(t.artistCredit);
        rows.push({ pos, title: pipe(t.name), dur: msTime(t.length || rec.length), artist: pipe(acText(t.artistCredit)), artists: al.map((a) => a.name).filter((n) => n && !isVarious(n)), work, parent });
      });
      // movimenti consecutivi della stessa opera: riga d'intestazione con l'opera, e il titolo senza "Opera: " davanti
      for (let i = 0; i < rows.length;) {
        const p = rows[i].parent;
        let j = i;
        while (p && j < rows.length && rows[j].parent && rows[j].parent.id === p.id) j++;
        if (p && j - i >= 2) {
          const grp = rows.slice(i, j);
          const pre = grp.map((x) => (x.title.match(/^(.+?):\s+\S/) || [])[1]).reduce((a, b) => (a === b ? a : null));
          tracks.push({ pos: '', title: (pre || p.name).trim(), dur: '', header: true, mbWork: p.name });
          grp.forEach((x) => { if (pre) x.title = x.title.slice(pre.length).replace(/^:\s*/, ''); x.mbWork = p.name; tracks.push(x); });
          i = j;
        } else { rows[i].mbWork = rows[i].work; tracks.push(rows[i]); i++; }
      }
    });
    tracks.forEach((t) => { delete t.parent; delete t.work; });
    (r.relationships || []).filter((x) => x.target_type === 'artist').forEach((x) => {
      if (x.linkTypeID === 151 || x.linkTypeID === 150) conductor = true;
      roleOf(x).forEach((role) => credit(t0(x.target.name) || t0(x.entity0_credit), role, null));
    });
    const allPos = tracks.filter((t) => !t.header).map((t) => t.pos);
    const creditList = [...credits.values()].map((c) => ({ name: c.name, role: c.role, tracks: c.all || allPos.every((p) => c.tracks.includes(p)) ? '' : c.tracks.join(', ') }));
    const artistsList = acList(r.artistCredit).map((a) => ({ name: a.name, anv: a.anv !== a.name ? a.anv : '', join: a.join.replace(/;$/, '-'), various: isVarious(a.name) }));
    const ev = (r.events || []).find((e) => e.date && e.date.year) || (r.events || [])[0] || {};
    const dt = ev.date || {};
    const p2 = (n) => (n ? String(n).padStart(2, '0') : '');
    // formato: dal primo supporto ("12\" Vinyl", "CD", "Digital Media")
    const fmtOf = (name) => {
      const n = t0(name);
      if (/vinyl/i.test(n)) return { name: 'Vinyl', desc: (n.match(/^(\d+)"/) || [])[1] ? [(n.match(/^(\d+)"/) || [])[1] + '"'] : [] };
      if (/shellac/i.test(n)) return { name: 'Shellac', desc: (n.match(/^(\d+)"/) || [])[1] ? [(n.match(/^(\d+)"/) || [])[1] + '"'] : [] };
      if (/digital media|download/i.test(n)) return { name: 'File', desc: [] };
      if (/sacd/i.test(n)) return { name: 'SACD', desc: [] };
      if (/blu-?ray/i.test(n)) return { name: 'Blu-ray', desc: [] };
      if (/dvd/i.test(n)) return { name: 'DVD', desc: [] };
      if (/cassette/i.test(n)) return { name: 'Cassette', desc: [] };
      if (/\bcd\b/i.test(n)) return { name: 'CD', desc: n.includes('HDCD') ? ['HDCD'] : [] };
      return { name: n, desc: [] };
    };
    const fm = mediums.map((m) => fmtOf(m.format && m.format.name));
    const f = fm[0] || { name: '', desc: [] };
    const rg = r.releaseGroup || {};
    const typeDesc = { 1: 'Album', 2: 'Single', 3: 'EP' }[rg.typeID] || '';
    const sec = rg.secondaryTypeIDs || [];
    const desc = f.desc.concat(typeDesc ? [typeDesc] : []).concat(sec.includes(1) ? ['Compilation'] : []).concat(f.name === 'Vinyl' && typeDesc === 'Album' && f.desc.includes('12"') ? ['LP'] : []);
    const formatsAll = [];
    fm.forEach((x) => { const g = formatsAll.find((y) => y.name === x.name); if (g) g.qty = String(+g.qty + 1); else formatsAll.push({ name: x.name, qty: '1', descriptions: x.desc.concat(typeDesc ? [typeDesc] : []), text: '' }); });
    const genres = [...doc.querySelectorAll('.genre-list a')].map((a) => t0(a.textContent)).filter(Boolean);
    // classica: genere "classical", oppure direttori/orchestre, oppure opere divise in movimenti
    // oppure, come nello stile classico di MusicBrainz, "Compositori; Interpreti" nell'artista della release
    const relAc = ((r.artistCredit && r.artistCredit.names) || []).map((a) => a.artist && (a.artist.gid || a.artist.name));
    const compCover = relAc.some((id) => composerIds.has(id)) && relAc.some((id) => !composerIds.has(id));
    const classical = genres.some((g) => /classical|opera|baroque|romantic|chamber|symphon/i.test(g)) || conductor || anyParts || compCover;
    const labels = (r.labels || []).map((l) => ({ name: t0(l.label && l.label.name), catno: /^\[?none\]?$/i.test(t0(l.catalogNumber)) ? '' : t0(l.catalogNumber), noCat: /^\[?none\]?$/i.test(t0(l.catalogNumber)) })).filter((l) => l.name && !/^\[no label\]$/i.test(l.name));
    const gid = r.gid || loc.pathname.split('/')[2];
    // link di ascolto della release (Spotify, Deezer, Apple Music, Tidal, Qobuz, YouTube, SoundCloud, Bandcamp) per i media link di Rym
    const mediaLinks = mediaFrom((r.relationships || []).filter((x) => x.target_type === 'url').map((x) => t0(x.target && (x.target.name || x.target.href_url))).concat([...doc.querySelectorAll('.external_links a[href]')].map((a) => a.href)));
    return {
      source: 'MusicBrainz',
      artistIds: artistIds('m', mbArtists(r)),
      id: gid,
      url: 'https://musicbrainz.org/release/' + gid,
      artist: acText(r.artistCredit),
      artistSearch: (artistsList.find((a) => !a.various) || {}).name || '',
      artistsList,
      title: t0(r.name),
      year: dt.year ? String(dt.year) : '', month: p2(dt.month), day: p2(dt.day),
      labels,
      selfReleased: (r.labels || []).some((l) => /^\[no label\]$/i.test(t0(l.label && l.label.name))),
      country: t0(ev.country && ev.country.name),
      formatName: f.name,
      boxSet: false,
      various: artistsList.some((a) => a.various),
      classical,
      descriptions: desc, mainDescriptions: desc,
      formatTexts: [], vinylTexts: [],
      formatsAll,
      tracks,
      credits: creditList.map((c) => c.name + ' – ' + c.role + (c.tracks ? ' (' + c.tracks + ')' : '')),
      creditList,
      genres: classical ? ['Classical'] : [], styles: genres,
      notes: '',
      typeHint: '',
      artUrl: r.cover_art_presence === 'present' ? 'https://coverartarchive.org/release/' + gid + '/front' : '', noArt: false,
      mediaLinks
    };
  }

  // servizi accettati nei media link di Rym (wiki "Media links"); Beatport, Juno, Traxsource no
  const MEDIA_SERVICES = [['Spotify', /open\.spotify\.com\/(?:intl-[a-z-]+\/)?album\//i], ['Apple Music', /music\.apple\.com\/.*\/album\//i], ['Deezer', /deezer\.com\/(?:[a-z]{2}\/)?album\//i],
    ['Tidal', /tidal\.com\/(?:browse\/)?album\//i], ['Qobuz', /qobuz\.com\/.*album\//i], ['YouTube', /(?:music\.)?youtube\.com\/(?:playlist|watch)/i], ['SoundCloud', /soundcloud\.com\/[^/]+\/sets\//i], ['Bandcamp', /bandcamp\.com\/album\//i]];
  function mediaFrom(urls) {
    const out = [];
    (urls || []).forEach((u) => {
      const svc = MEDIA_SERVICES.find(([, re]) => re.test(u || ''));
      if (!svc) return;
      // Spotify: solo open.spotify.com, senza "intl-xx" e parametri
      let url = String(u).trim();
      if (svc[0] === 'Spotify') url = url.replace(/\/intl-[a-z-]+\//i, '/').replace(/\?.*$/, '');
      if (!out.some((x) => x.url === url)) out.push({ service: svc[0], url });
    });
    return out;
  }

  // Apple Music: dati della pagina (JSON-LD e "serialized-server-data")
  function normalizeApple(doc, loc) {
    const t0 = (x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    const ldEl = doc.getElementById('schema:music-album') || [...doc.querySelectorAll('script[type="application/ld+json"]')].find((x) => /MusicAlbum/.test(x.textContent));
    const ld = ldEl ? JSON.parse(ldEl.textContent) : null;
    const sd = doc.getElementById('serialized-server-data');
    const srv = sd ? JSON.parse(sd.textContent) : null;
    const page = srv && (Array.isArray(srv.data) ? srv.data[0] : srv[0]);
    const sections = (page && page.data && page.data.sections) || [];
    const head = (sections.find((x) => x.itemKind === 'containerDetailHeaderLockup') || { items: [] }).items[0] || {};
    const items = sections.filter((x) => x.itemKind === 'trackLockup').flatMap((x) => x.items || []);
    const foot = ((sections.find((x) => x.itemKind === 'containerDetailTracklistFooterLockup') || { items: [] }).items[0] || {}).description || '';
    if (!ld && !head.title) throw new Error(say('dati album non trovati.', 'album data not found.'));
    // " - EP" / " - Single" nel titolo: è il tipo, non fa parte del titolo
    let title = t0(head.title || (ld && ld.name));
    const tm = title.match(/\s+-\s+(EP|Single)$/i);
    if (tm) title = title.slice(0, tm.index);
    const artists = (head.subtitleLinks || []).map((x) => t0(x.title)).filter(Boolean);
    const ldArtists = [].concat((ld && ld.byArtist) || []).map((a) => t0(a.name)).filter(Boolean);
    const names = artists.length ? artists : ldArtists;
    const discs = new Set(items.map((x) => x.discNumber || 1));
    const tracks = items.length ? items.map((x, i) => ({ pos: discs.size > 1 ? (x.discNumber || 1) + '-' + (x.trackNumber || i + 1) : String(x.trackNumber || i + 1), title: t0(x.title).replace(/\|/g, '/'), dur: secToTime(Math.round((x.duration || 0) / 1000)), artist: t0(x.artistName), artists: t0(x.artistName) ? [t0(x.artistName)] : [] }))
      : [].concat((ld && ld.tracks) || []).map((x, i) => ({ pos: String(i + 1), title: t0(x.name), dur: secToTime(isoToSec(x.duration)) }));
    const relArtist = names.join(' & ');
    tracks.forEach((t) => { if (t.artist && t.artist.toLowerCase() === relArtist.toLowerCase()) { t.artist = ''; t.artists = []; } });
    // compositori per traccia (campo "composer") come crediti
    const comp = new Map();
    items.forEach((x, i) => String(x.composer || '').split(/\s*(?:,|&)\s*/).map(t0).filter(Boolean).forEach((n) => { if (!comp.has(n)) comp.set(n, []); comp.get(n).push(tracks[i].pos); }));
    const allPos = tracks.map((t) => t.pos);
    const creditList = [...comp.entries()].map(([name, ps]) => ({ name, role: 'Written-By', tracks: ps.length === allPos.length ? '' : ps.join(', ') }));
    const date = t0(ld && ld.datePublished).match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
    // etichetta dalla riga ℗ ("℗ 2026 Semantica Records")
    const pl = (foot.match(/℗\s*(?:\d{4}\s+)?([^,\n]+)/) || [])[1] || '';
    const label = t0(pl).replace(/\s+under exclusive licen[cs]e.*$/i, '');
    const art = head.artwork && head.artwork.dictionary;
    const artUrl = art && art.url ? art.url.replace('{w}x{h}', (art.width || 3000) + 'x' + (art.height || 3000)).replace('{f}', 'jpg') : '';
    const url = t0((page && page.data && page.data.canonicalURL) || (ld && ld.url) || (loc.origin + loc.pathname));
    return {
      source: 'Apple Music', url,
      artist: relArtist, artistSearch: names[0] || '', artistsList: names.map((n, i) => ({ name: n, anv: '', join: i < names.length - 1 ? '&' : '' })),
      title, year: date[1] || '', month: date[2] || '', day: date[3] || '',
      labels: label ? [{ name: label, catno: '', noCat: false, fromP: true }] : [], selfReleased: false,
      country: '', formatName: 'File', boxSet: false, various: names.some(isVarious),
      descriptions: tm ? [tm[1].toUpperCase() === 'EP' ? 'EP' : 'Single'] : [], mainDescriptions: tm ? [tm[1].toUpperCase() === 'EP' ? 'EP' : 'Single'] : [],
      formatTexts: [], tracks, credits: [], creditList,
      genres: [], styles: [].concat((ld && ld.genre) || []).map(t0).filter((g) => g && g !== 'Music'),
      notes: foot, typeHint: '',
      streaming: true, lossless: false,
      artUrl, noArt: !artUrl,
      mediaLinks: mediaFrom([url.replace(/\?.*$/, '')])
    };
  }

  // Deezer: stato della pagina (window.__DZR_APP_STATE__)
  function normalizeDeezer(doc, loc) {
    const t0 = (x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
    const sc = [...doc.querySelectorAll('script')].map((x) => x.textContent).find((x) => x.includes('__DZR_APP_STATE__'));
    if (!sc) throw new Error(say('dati album non trovati.', 'album data not found.'));
    const st = JSON.parse(sc.slice(sc.indexOf('{'), sc.lastIndexOf('}') + 1));
    const d = st.DATA || {};
    const songs = (st.SONGS && st.SONGS.data) || [];
    const names = (d.ARTISTS || []).filter((a) => String(a.ROLE_ID || '0') === '0').map((a) => t0(a.ART_NAME)).filter(Boolean);
    if (!names.length && d.ART_NAME) names.push(t0(d.ART_NAME));
    const relArtist = names.join(' & ');
    const discs = new Set(songs.map((x) => +x.DISK_NUMBER || 1));
    const tracks = songs.map((x, i) => {
      const al = (x.ARTISTS || []).map((a) => t0(a.ART_NAME)).filter(Boolean);
      const own = al.length && al.join(' & ').toLowerCase() === relArtist.toLowerCase();
      return { pos: discs.size > 1 ? (+x.DISK_NUMBER || 1) + '-' + (+x.TRACK_NUMBER || i + 1) : String(+x.TRACK_NUMBER || i + 1), title: (t0(x.SNG_TITLE) + (t0(x.VERSION) ? ' ' + t0(x.VERSION) : '')).replace(/\|/g, '/'), dur: secToTime(+x.DURATION || 0), artist: own ? '' : al.join(' & '), artists: own ? [] : al };
    });
    // crediti delle tracce (autori, compositori, tecnici)
    const ROLE = { author: 'Written-By', composer: 'Composed By', lyricist: 'Lyrics By', producer: 'Producer', vocalproducer: 'Vocal Producer', mixer: 'Mixed By', mixingengineer: 'Mixed By', masteringengineer: 'Mastered By', recordingengineer: 'Recorded By', engineer: 'Engineer', assistantengineer: 'Assistant Engineer', orchestra: 'Orchestra', conductor: 'Conductor', featuredartist: 'Featuring', arranger: 'Arranged By' };
    const cr = new Map();
    songs.forEach((x, i) => Object.entries(x.SNG_CONTRIBUTORS || {}).forEach(([k, list]) => {
      const role = ROLE[k.toLowerCase().replace(/[\s_]/g, '')];
      if (!role) return;
      [].concat(list || []).map(t0).filter(Boolean).forEach((n) => { const key = n + '|' + role; if (!cr.has(key)) cr.set(key, { name: n, role, ps: [] }); cr.get(key).ps.push(tracks[i].pos); });
    }));
    const allPos = tracks.map((t) => t.pos);
    const creditList = [...cr.values()].map((c) => ({ name: c.name, role: c.role, tracks: c.ps.length === allPos.length ? '' : c.ps.join(', ') }));
    const date = t0(d.DIGITAL_RELEASE_DATE || d.PHYSICAL_RELEASE_DATE || d.ORIGINAL_RELEASE_DATE).match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
    const label = t0(d.LABEL_NAME);
    const id = t0(d.ALB_ID) || (loc.pathname.match(/album\/(\d+)/) || [])[1] || '';
    const url = 'https://www.deezer.com/album/' + id;
    const sub = d.SUBTYPES || {};
    return {
      source: 'Deezer', url,
      artist: relArtist, artistSearch: names[0] || '', artistsList: names.map((n, i) => ({ name: n, anv: '', join: i < names.length - 1 ? '&' : '' })),
      title: t0(d.ALB_TITLE) + (t0(d.VERSION) ? ' ' + t0(d.VERSION) : ''),
      year: date[1] || '', month: date[2] || '', day: date[3] || '',
      labels: label ? [{ name: label, catno: '', noCat: false }] : [], selfReleased: !label,
      country: '', formatName: 'File', boxSet: false, various: names.some(isVarious),
      descriptions: sub.isCompilation ? ['Compilation'] : [], mainDescriptions: sub.isCompilation ? ['Compilation'] : [],
      formatTexts: [], tracks, credits: [], creditList,
      genres: [], styles: [], notes: [t0(d.PRODUCER_LINE), t0(d.COPYRIGHT)].filter(Boolean).join('\n'), typeHint: '',
      streaming: true, lossless: false,
      artUrl: d.ALB_PICTURE ? 'https://cdn-images.dzcdn.net/images/cover/' + d.ALB_PICTURE + '/1800x1800-000000-80-0-0.jpg' : '', noArt: !d.ALB_PICTURE,
      mediaLinks: id ? [{ service: 'Deezer', url }] : []
    };
  }

  // Beatport: dati Next.js della pagina
  const nextData = (html, doc) => {
    const el = html ? new DOMParser().parseFromString(html, 'text/html').getElementById('__NEXT_DATA__') : (doc || document).getElementById('__NEXT_DATA__');
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  };

  // Discogs: release (o master -> release principale), alias dell'artista, anno del master
  // Pagina della release Discogs (dati "dsdata") nella stessa forma dell'API: serve quando l'API non risponde
  function discogsPageToApi(doc) {
    const el = doc && doc.getElementById('dsdata');
    if (!el) return null;
    const d = (JSON.parse(el.textContent) || {}).data || {};
    const rk = Object.keys(d).find((k) => /^Release:\{/.test(k));
    if (!rk) return null;
    const rel = d[rk];
    const ref = (x) => (x && x.__ref ? d[x.__ref] || {} : x || {});
    const idOf = (x) => { const m = String((x && x.__ref) || '').match(/(\d+)/); return m ? +m[1] : null; };
    const dur = (n) => (n ? Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0') : '');
    const cap = (x) => String(x || '').toLowerCase().replace(/_/g, ' ').replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    const arts = (l) => (l || []).map((a) => ({ name: a.displayName || ref(a.artist).name || '', anv: a.nameVariation || '', join: a.joiningText || '', id: idOf(a.artist) }));
    const credits = (l) => (l || []).map((c) => ({ name: c.displayName || ref(c.artist).name || '', anv: c.nameVariation || '', role: c.creditRole || '', tracks: c.applicableTracks || '', id: idOf(c.artist) }));
    const track = (t) => ({ type_: String(t.trackType || 'TRACK').toLowerCase(), position: t.position || '', title: t.title || '', duration: dur(t.durationInSeconds),
      artists: arts(t.primaryArtists), extraartists: credits(t.trackCredits), sub_tracks: t.subTracks ? t.subTracks.map(ref).map(track) : undefined });
    const COMP = { PHONOGRAPHIC_COPYRIGHT: 'Phonographic Copyright (p)', COPYRIGHT: 'Copyright (c)', DISTRIBUTED_BY: 'Distributed By', PRESSED_BY: 'Pressed By', MASTERED_AT: 'Mastered At', MANUFACTURED_BY: 'Manufactured By', LICENSED_FROM: 'Licensed From', LICENSED_TO: 'Licensed To', MARKETED_BY: 'Marketed By', RECORDED_AT: 'Recorded At', MIXED_AT: 'Mixed At', PRINTED_BY: 'Printed By', EXPORTED_BY: 'Exported By' };
    const labels = [], series = [], companies = [];
    (rel.labels || []).forEach((l) => {
      const name = l.displayName || ref(l.label).name || '';
      const x = { name, catno: l.catalogNumber || 'none', id: idOf(l.label) };
      if (l.labelRole === 'LABEL') labels.push(x);
      else if (l.labelRole === 'SERIES') series.push(x);
      else companies.push({ name, catno: l.catalogNumber || '', entity_type_name: COMP[l.labelRole] || cap(l.labelRole), id: idOf(l.label) });
    });
    const ik = Object.keys(rel).find((k) => /^images/.test(k));
    const img = ik && rel[ik] && rel[ik].edges && rel[ik].edges[0] ? ref(rel[ik].edges[0].node) : null;
    const full = img && img.fullsize ? String(img.fullsize.__ref || '').match(/"sourceUrl":"([^"]+)"/) : null;
    const nk = rel.notes ? Object.keys(rel.notes).find((k) => /^html/.test(k)) : null;
    const notes = nk ? String(rel.notes[nk] || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '';
    return {
      id: rel.discogsId, title: rel.title || '', artists: arts(rel.primaryArtists), released: rel.released || '', year: +(String(rel.released || '').slice(0, 4)) || 0,
      country: rel.country || '', labels, series, companies,
      formats: (rel.formats || []).map((f) => ({ name: f.name, qty: String(f.quantity || '1'), descriptions: f.description || [], text: f.text || '' })),
      genres: rel.genres || [], styles: rel.styles || [], notes,
      identifiers: (rel.barcodes || []).map((b) => ({ type: cap(b.type).replace(/^Matrix Runout$/, 'Matrix / Runout'), value: b.value || '', description: b.description || '' })),
      extraartists: credits(rel.releaseCredits), tracklist: (rel.tracks || []).map(ref).map(track),
      master_id: idOf(rel.masterRelease), images: full ? [{ type: 'primary', uri: full[1] }] : []
    };
  }

  function discogsFetch(kind, id, doc, done, fail, live) {
    const alive = live || (() => true);
    const loadRelease = (rid, master) => {
      const fromPage = !master && doc ? discogsPageToApi(doc) : null;
      getJSON('https://api.discogs.com/releases/' + rid, (d) => withRelease(d, false), (why) => {
        if (!alive()) return;
        // API non disponibile: si usano i dati della pagina, se ci sono
        if (fromPage && String(fromPage.id) === String(rid)) return withRelease(fromPage, true);
        // 401/403: Discogs chiede l'accesso -> token personale (una volta sola, poi resta salvato)
        if ((why === 401 || why === 403) && askToken()) return loadRelease(rid, master);
        fail(why === 401 || why === 403 ? say('Discogs ha rifiutato la richiesta (' + why + '). Serve un token personale: discogs.com/settings/developers', 'Discogs refused the request (' + why + '). A personal token is needed: discogs.com/settings/developers') : why);
      });
      function withRelease(d, viaPage) {
        if (!alive()) return;
        const data = normalizeDiscogs(d, doc);
        if (viaPage) return done(data);
        if (master) { data.masterYear = master.year || null; data.mainRelease = master.main_release || null; data.fromMaster = true; }
        const a0 = (d.artists || []).find((a) => a.id && !/^various$/i.test(a.name || ''));
        const afterArtist = () => {
          if (master || !d.master_id) return done(data);
          getJSON('https://api.discogs.com/masters/' + d.master_id, (mj) => {
            if (!alive()) return;
            data.masterYear = mj.year || null; data.mainRelease = mj.main_release || null;
            done(data);
          }, () => { if (alive()) done(data); }, 8000);
        };
        if (!a0) return afterArtist();
        getJSON('https://api.discogs.com/artists/' + a0.id, (aj) => {
          if (!alive()) return;
          data.aliases = [aj.realname].concat((aj.aliases || []).map((x) => x.name), aj.namevariations || []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.replace(/\s*\(\d+\)$/, '').trim()).slice(0, 30);
          afterArtist();
        }, () => { if (alive()) afterArtist(); }, 8000);
      }
    };
    let asked = false;
    function askToken() {
      if (asked || typeof prompt !== 'function') return false;
      asked = true;
      const t = prompt(say('Discogs chiede un token personale per leggere i dati.\nCrealo su discogs.com/settings/developers ("Generate new token") e incollalo qui (resta salvato):', 'Discogs asks for a personal token to read the data.\nCreate it at discogs.com/settings/developers ("Generate new token") and paste it here (it stays saved):'), '');
      if (!t || !t.trim()) return false;
      GM_setValue('discogs_token', t.trim());
      return true;
    }
    if (kind === 'master') {
      const getMaster = () => getJSON('https://api.discogs.com/masters/' + id, (mj) => {
        if (!alive()) return;
        if (!mj.main_release) return fail('main_release');
        loadRelease(mj.main_release, mj);
      }, (why) => { if ((why === 401 || why === 403) && askToken()) return getMaster(); fail(why); });
      getMaster();
    } else loadRelease(id, null);
  }

  // "Importa da link": legge la fonte senza aprirla (GM_xmlhttpRequest)
  function importFromLink(link, done, fail) {
    let u;
    try { u = new URL(String(link || '').trim()); } catch (e) { return fail(say('link non valido', 'invalid link')); }
    const h = u.hostname.replace(/^www\./, '');
    const page = (cb) => GM_xmlhttpRequest({
      method: 'GET', url: u.href, timeout: WAIT, ontimeout: () => fail(SLOW),
      onload: (r) => {
        if (r.status !== 200) return fail('HTTP ' + r.status);
        try { cb(r.responseText, new DOMParser().parseFromString(r.responseText, 'text/html')); } catch (e) { fail(e.message); }
      },
      onerror: () => fail(say('rete', 'network'))
    });
    const loc = { origin: u.origin, pathname: u.pathname, href: u.href, hash: u.hash };
    let m;
    // Discogs: API + pagina della release (artisti delle sottotracce che l'API non ha); senza pagina si va avanti con la sola API
    if (h.endsWith('discogs.com') && (m = u.pathname.match(/\/(release|master)\/(\d+)/))) {
      const kind = m[1], id = m[2];
      if (kind === 'master') {
        // master: prima l'API; se rifiuta, la pagina del master dà la release principale, poi si legge la sua pagina
        return discogsFetch(kind, id, null, done, (why) => {
          GM_xmlhttpRequest({
            method: 'GET', url: 'https://www.discogs.com/master/' + id, timeout: WAIT, ontimeout: () => fail(why),
            onload: (r) => {
              const h = r.status === 200 ? r.responseText : '';
              const mm = h.match(/mainRelease[^}]{0,80}?Release:\{\\?"discogsId\\?":(\d+)/) || h.match(/href="\/release\/(\d+)/);
              if (!mm) return fail(why);
              importFromLink('https://www.discogs.com/release/' + mm[1], done, fail);
            },
            onerror: () => fail(why)
          });
        });
      }
      return GM_xmlhttpRequest({
        method: 'GET', url: 'https://www.discogs.com/release/' + id, timeout: 12000, ontimeout: () => discogsFetch(kind, id, null, done, fail),
        onload: (r) => { let doc = null; try { if (r.status === 200) doc = new DOMParser().parseFromString(r.responseText, 'text/html'); } catch (e) { doc = null; } discogsFetch(kind, id, doc && doc.getElementById('dsdata') ? doc : null, done, fail); },
        onerror: () => discogsFetch(kind, id, null, done, fail)
      });
    }
    if (h.endsWith('bandcamp.com') && /^\/(album|track)\//.test(u.pathname)) return page((html, doc) => done(normalizeBandcamp(doc, loc)));
    if (h === 'beatport.com' && /\/release\//.test(u.pathname)) return page((html) => { const nd = nextData(html); if (!nd) throw new Error(say('dati non trovati', 'data not found')); done(normalizeBeatport(nd)); });
    if (/(^|\.)musicbrainz\.org$/.test(h) && /^\/release\/[0-9a-f-]{36}/.test(u.pathname)) return page((html, doc) => done(normalizeMB(doc, loc)));
    if (h === 'music.apple.com' && /\/album\//.test(u.pathname)) return page((html, doc) => done(normalizeApple(doc, loc)));
    if (h === 'deezer.com' && /\/album\/\d+/.test(u.pathname)) return page((html, doc) => done(normalizeDeezer(doc, loc)));
    return fail(say('sito non supportato (Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music, Deezer)', 'site not supported (Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music, Deezer)'));
  }

  // =====================================================================
  //  LATO Rym
  // =====================================================================
  if (!host.endsWith('rateyourmusic.com')) return;
  const form = document.getElementById('release_ac');
  // pagina dei media link di Rym: pannello con i link di ascolto della release importata
  if (!form) {
    const fields = () => [...document.querySelectorAll('form textarea, form input[type=text], form input[type=url], form input:not([type])')].filter((x) => /url|link|embed|media/i.test((x.name || '') + ' ' + (x.id || '') + ' ' + (x.placeholder || '')));
    if (!/media|link/i.test(location.pathname + location.search) || !fields().length) return;
    let MD = null;
    try { MD = JSON.parse(GM_getValue(KEY) || 'null'); } catch (e) { MD = null; }
    const links = (MD && Array.isArray(MD.mediaLinks) ? MD.mediaLinks : []).filter((x) => x && typeof x.url === 'string' && typeof x.service === 'string');
    if (!links.length) return;
    const box = css(document.createElement('div'), { position: 'fixed', right: '16px', bottom: '16px', zIndex: 2147483647, background: '#1e1e1e', color: '#eee', padding: '10px', borderRadius: '8px', fontSize: '12px', maxWidth: '360px', boxShadow: '0 2px 10px rgba(0,0,0,.4)' });
    box.innerHTML = '<b>Postino – ' + esc0(say('link media', 'media links')) + '</b><div style="opacity:.7;margin:2px 0 6px">' + esc0((MD.artist || '') + ' – ' + (MD.title || '')) + '</div>';
    links.forEach((l) => box.appendChild(btn(say('Inserisci ', 'Insert ') + l.service, () => {
      const el = fields().find((x) => !x.value) || fields()[0];
      if (!el) return toast(say('Campo del link non trovato', 'Link field not found'), false);
      el.value = l.url; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      try { GM_setClipboard(l.url); } catch (e) { /* - */ }
      toast(say('Link inserito (anche negli appunti): ', 'Link inserted (also in the clipboard): ') + l.service);
    }, '#2a6fdb')));
    box.appendChild(btn('×', () => box.remove(), '#555'));
    document.body.appendChild(box);
    return;
  }
  function esc0(x) { return String(x || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  const W = unsafeWindow;
  let D = null;          // release attualmente caricata
  let SRC = 'Discogs';
  let rawSeen = null;    // JSON già letto (per capire se è arrivata una release nuova)
  let filledRaw = null;  // JSON usato per l'ultima compilazione
  let durVinyl = false;  // vinili: importa il minutaggio (solo se stampato sul disco)
  // quello che lo script ha modificato, per poterlo annullare prima di compilare un'altra release
  const touched = { attribs: new Set(), notesUrl: '', tracks: false, fields: new Set(), credits: [], radios: new Set() };
  let settingsChanged = false;
  // maiuscole: 'auto' | 'en' (inglese) | 'other' (altra lingua) | 'keep' (come sulla fonte), separate per titolo e tracklist
  let capsTitle = 'auto', capsTracks = 'auto';
  let lastReport = null;
  // Dati salvati: solo un oggetto con i campi del tipo atteso (scarta dati corrotti o di versioni strane)
  function sanitize(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    // "Rock &amp; Roll", "It&#39;s": entità HTML rimaste nei dati della fonte || HTML entities left in the source data
    const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
    const str = (v) => (v == null ? '' : String(v)).replace(/&(?:(amp|quot|apos|lt|gt|nbsp)|#(\d{1,6})|#x([0-9a-f]{1,5}));/gi, (all, n, dec, hex) => (n ? ENT[n.toLowerCase()] : (() => { const c = dec ? +dec : parseInt(hex, 16); return c >= 32 && c <= 0x10ffff ? String.fromCodePoint(c) : all; })()));
    const arr = (v) => (Array.isArray(v) ? v : []);
    ['descriptions', 'formatTexts', 'vinylTexts', 'credits', 'genres', 'styles', 'performers', 'featured', 'compilers', 'sideNames'].forEach((k) => { o[k] = arr(o[k]).filter((x) => typeof x === 'string'); });
    o.labels = arr(o.labels).filter((l) => l && typeof l === 'object').map((l) => ({ name: str(l.name), catno: str(l.catno), noCat: !!l.noCat, fromP: !!l.fromP }));
    o.tracks = arr(o.tracks).filter((t) => t && typeof t === 'object').map((t) => Object.assign({}, t, { pos: str(t.pos), title: str(t.title), dur: str(t.dur), artist: str(t.artist) }));
    ['title', 'artist', 'artistSearch', 'year', 'month', 'day', 'country', 'formatName', 'url', 'notes',
      'relDate', 'pubDate', 'artUrl', 'embed', 'labelLocation', 'oldDate'].forEach((k) => { o[k] = str(o[k]); });
    ['rightsSocieties', 'series', 'mainDescriptions'].forEach((k) => { o[k] = arr(o[k]).filter((x) => typeof x === 'string'); });
    const objs = (v) => arr(v).filter((x) => x && typeof x === 'object' && !Array.isArray(x));
    o.artistsList = objs(o.artistsList).map((a) => ({ name: str(a.name), anv: str(a.anv), join: str(a.join), various: !!a.various }));
    o.creditList = objs(o.creditList).map((c) => ({ name: str(c.name), role: str(c.role), tracks: str(c.tracks) })).filter((c) => !/^(?:\*+|no artist|unknown( artist)?|various( artists)?|)$/i.test(c.name.trim())); // nomi che non sono una persona || names that are not a person
    o.companies = objs(o.companies).map((c) => ({ name: str(c.name), role: str(c.role) }));
    o.artistIds = arr(o.artistIds).filter((x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string').slice(0, 600);
    o.aliases = arr(o.aliases).filter((x) => typeof x === 'string').slice(0, 30);
    o.mediaLinks = objs(o.mediaLinks).filter((x) => typeof x.url === 'string' && typeof x.service === 'string').slice(0, 12);
    o.formatsAll = objs(o.formatsAll).map((f) => ({ name: str(f.name), qty: str(f.qty), descriptions: arr(f.descriptions).filter((x) => typeof x === 'string'), text: str(f.text) }));
    o.physical = objs(o.physical).map((p) => ({ format: str(p.format), name: str(p.name), type: str(p.type), desc: str(p.desc), catno: str(p.catno), date: str(p.date), edition: str(p.edition) }));
    o.tracks.forEach((t) => {
      t.artists = arr(t.artists).filter((x) => typeof x === 'string').map(str);
      // "3.45" -> "3:45", "03:05" -> "3:05"
      t.dur = t.dur.trim().replace(/^(\d{1,3})[.'](\d{2})$/, '$1:$2').replace(/^0+(?=\d+:\d{2}(?::\d{2})?$)/, '');
    });
    return o;
  }

  // Legge i dati salvati (o quelli passati dal listener); true se è arrivata una release più recente
  function loadData(rawArg) {
    const raw = rawArg !== undefined ? rawArg : GM_getValue(KEY);
    if (!raw || raw === rawSeen) return false;
    let parsed;
    try { parsed = sanitize(JSON.parse(raw)); } catch (e) { parsed = null; }
    if (!parsed) { GM_deleteValue(KEY); return false; }
    // mai tornare a una release più vecchia di quella già mostrata
    if (D && (parsed.savedAt || 0) < (D.savedAt || 0)) return false;
    rawSeen = raw;
    D = parsed;
    capsTitle = 'auto'; capsTracks = 'auto';
    durVinyl = false;
    SRC = D.source || 'Discogs';
    // artista scritto in un solo campo ("A feat. B", Bandcamp): si cerca A, B va nei crediti
    if (!D.artistsList.length && D.artist && !D.various && !isVarious(D.artist)) {
      const L = splitLead(D.artist);
      if (L.kind === 'feat') {
        const g = splitNames(L.rest);
        D.artistsList = [{ name: L.lead.trim(), anv: '', join: 'feat.', various: false }].concat(g.map((n, i) => ({ name: n, anv: '', join: i < g.length - 1 ? '&' : '', various: false })));
        D.artistSearch = L.lead.trim();
      }
    }
    return true;
  }

  // ---- mappature verso i valori del modulo Rym ----
  const FORMAT = {
    'Vinyl': 95, 'Lathe Cut': 95, 'Flexi-disc': 95, 'Shellac': 96, 'CD': 60, 'CDr': 32, 'DVD': 78, 'DVDr': 100,
    'Blu-ray': 88, 'Cassette': 66, 'Reel-To-Reel': 92, '8-Track Cartridge': 21, 'VHS': 40, 'Minidisc': 48,
    'SACD': 76, 'HDCD': 83, 'DualDisc': 54, 'Laserdisc': 89, 'Acetate': 80, 'DAT': 104, 'DCC': 105,
    'Microcassette': 101, 'Betamax': 41, 'Cylinder': 91, 'UMD': 81, 'VCD': 79, 'File': 58,
    'HD DVD': 78, 'HD DVD-R': 100, 'Blu-ray-R': 88, 'Pathé Disc': 95, 'Edison Disc': 95, '4-Track Cartridge': 103,
    'PlayTape': 102, 'Elcaset': 66, 'DC-International': 66, 'Pocket Rocker': 66, 'Tefifon': 66, 'Sabamobil': 66,
    'NT Cassette': 101, 'Betacam': 41, 'Betacam SP': 41, 'Cartrivision': 40, 'MiniDV': 40, 'U-matic': 40,
    'Video 2000': 40, 'Video8': 40, 'CDV': 89, 'SelectaVision': 89, 'VHD': 89, 'MVD': 48, 'AVCD': 79, 'SVCD': 79,
    'Floppy Disk': 58, 'Memory Stick': 58, 'Film Reel': 92
  };
  // formati video: il tipo di release è Video (o Music video per un solo brano)
  const VIDEO_FMTS = [78, 100, 88, 40, 41, 89, 79, 81];
  // limite minimo plausibile dell'anno per formato (prima di quell'anno il formato non esisteva o quasi)
  const FORMAT_YEAR = { 60: 1982, 32: 1990, 83: 1995, 54: 2004, 76: 1999, 78: 1996, 100: 1997, 77: 2000, 62: 2003, 88: 2006, 48: 1992,
    104: 1987, 105: 1992, 66: 1963, 101: 1969, 21: 1964, 103: 1962, 102: 1966, 40: 1976, 41: 1975, 89: 1978, 79: 1993, 81: 2004, 58: 2000, 59: 2000 };
  const DISC_SIZE = { '12"': 88, '10"': 89, '7"': 90, '5"': 91, '3"': 92, '16"': 93, '11"': 94, '9"': 95, '8"': 96, '6"': 97, '4"': 98 };
  const OPTICAL_ALL = [60, 32, 78, 100, 77, 88, 76, 83, 54, 89, 79, 81, 62];
  // Descrizioni ufficiali Discogs -> attributi Rym (id verificati sul modulo Rym)
  const ATTRIB = {
    'Remastered': 23, 'Limited Edition': 16, 'Numbered': 73, 'Promo': 11, 'Deluxe Edition': 59, 'Mono': 75,
    'Test Pressing': 108, 'White Label': 107, 'Picture Disc': 31, 'Single Sided': 104, 'Etched': 105,
    'Quadraphonic': 103, 'Enhanced': 63, 'Copy Protected': 61, 'Censored': 47, 'Special Edition': 49,
    'SHM-CD': 86, 'Box Set': 12, 'Advance': 11, 'Transcription': 11, 'Club Edition': 38, '2-Track Mono': 75, '4-Track Mono': 75
  };
  // Velocità: Discogs le mette nelle descrizioni ("33 ⅓ RPM", "7 ½ ips"); regex per tollerare varianti
  const SPEEDS = [
    [/^16\s*(⅔|2\/3)?\s*rpm$/i, 40, '16 rpm'], [/^33\s*(⅓|1\/3)?\s*rpm$/i, 19, '33 rpm'], [/^45\s*rpm$/i, 41, '45 rpm'],
    [/^78\s*rpm$/i, 42, '78 rpm'], [/^80\s*rpm$/i, 112, '80 rpm'],
    [/^3\s*(¾|3\/4)\s*ips$|^3\.75\s*ips$/i, 113, '3¾ IPS'], [/^7\s*(½|1\/2)\s*ips$|^7\.5\s*ips$/i, 114, '7½ IPS']
  ];
  // Peso: su Discogs NON è una descrizione, sta nel testo libero del formato ("180g", "180 Gram", "180gr")
  const WEIGHTS = { 120: 43, 140: 115, 150: 116, 160: 117, 180: 44, 200: 118, 220: 119 };
  const WEIGHT_RE = /\b(120|140|150|160|180|200|220)\s*-?\s*(g|gr|grams?|grammes?)\b/i;
  // Indizi dal testo libero del formato (e dal titolo dove serve), per tutte le spunte "Issue attributes" di Rym.
  // [regex, id Rym, nome, formati Rym ammessi (null = tutti), cerca anche nel titolo]
  const VINYL = [95, 96];
  const OPTICAL = [60, 32, 78, 100, 88, 76, 83, 54, 89, 79, 81];
  const DVD = [78, 100];
  const TEXT_ATTRIBS = [
    // Content
    [/abridged/i, 37, 'Abridged', null, false],
    [/bonus\s*cd/i, 50, 'Bonus CD', null, false],
    [/bonus\s*dvd/i, 51, 'Bonus DVD', null, false],
    [/bonus\s*(usb|flash)/i, 82, 'Bonus Flash Drive', null, false],
    [/bonus\s*tracks?/i, 62, 'Bonus Tracks', null, true],
    [/\bcensored\b|\bclean (version|edit)\b/i, 47, 'Censored', null, true],
    [/copy[\s-]?(protected|control)/i, 61, 'Content/Copy Protected', null, false],
    [/duophonic|re-?channell?ed|electronically re-?processed|simulated stereo|fake stereo/i, 102, 'Duophonic', null, false],
    [/\bmono\b/i, 75, 'Mono', null, false],
    [/quadraphonic|\bquad\b/i, 103, 'Quadraphonic', null, false],
    [/remaster/i, 23, 'Remastered', null, false],
    [/re-?recorded|taylor'?s version/i, 29, 'Re-recorded', null, true],
    [/single[\s-]?sided/i, 104, 'Single-sided', null, false],
    // Release type
    [/\d+(?:st|nd|rd|th)?[\s-]*(?:years?[\s-]*)?anniversary|\banniversary\s+(?:edition|version|issue|reissue|deluxe|remaster|box|release)/i, 120, 'Anniversary Edition', null, true],
    [/box\s*set/i, 12, 'Box Set', null, false],
    [/collector'?s edition|special edition/i, 49, 'Collector\'s Edition', null, true],
    [/deluxe (edition|version)/i, 59, 'Deluxe Edition', null, true],
    [/\bexclusive\b/i, 72, 'Exclusive', null, false],
    [/fan\s*club/i, 38, 'Fan Club Release', null, false],
    [/limited (edition|to \d)|\bltd\b/i, 16, 'Limited Edition', null, false],
    [/\bnumbered\b/i, 73, 'Numbered Edition', null, false],
    [/\bpromo\b/i, 11, 'Promo', null, false],
    // Package type
    [/amaray|keep\s*case/i, 67, 'Amaray Case', OPTICAL, false],
    [/mini[\s-]?lp|lp[\s-]?replica|replica (sleeve|jacket)/i, 60, 'CD Sized Album Replica', OPTICAL, false],
    [/digibook/i, 109, 'Digibook', null, false],
    [/digi-?pac?k/i, 21, 'Digipak', null, false],
    [/gatefold/i, 30, 'Gatefold', null, false],
    [/hand-?made/i, 33, 'Handmade', null, false],
    [/jewel\s*case/i, 76, 'Jewel Case (DVD only)', DVD, false],
    [/slide-?pac|music-?pac/i, 110, 'MusicPac / SlidePac', OPTICAL, false],
    [/(card(board)?|paper)[\s-]?sleeve|cardsleeve/i, 81, 'Paper/Cardboard Sleeve', OPTICAL, false],
    [/\bslip-?(case|cover)\b|\bo-?card\b/i, 111, 'Slipcase / O-Card', null, false],
    [/\busb\b|flash\s*drive/i, 80, 'USB/Flash Drive', null, false],
    // Vinyl specs
    [/etched/i, 105, 'Etched', VINYL, false],
    [/flexi/i, 66, 'Flexi-disc', VINYL, false],
    [/multi-?groove/i, 106, 'Multi-Groove', VINYL, false],
    [/picture\s*disc/i, 31, 'Picture Disc', VINYL, false],
    [/test\s*pressing/i, 108, 'Test Pressing', VINYL, false],
    [/white\s*label/i, 107, 'White Label', VINYL, false],
    // Manufacturing
    [/\bgold\s*(cd|disc)\b|24\s*k(t|arat)?\b/i, 52, 'Gold Disc', OPTICAL, false],
    [/\bshm\b|shm-?(cd|sacd)/i, 86, 'SHM', OPTICAL, false]
  ];

  // Colored vinyl: qualunque colore nel testo del vinile, tranne il nero e le parti che parlano d'altro (etichette, copertina…)
  const COLOR_WORDS = /\b(red|blue|green|yellow|orange|pink|purple|violet|white|clear|transparent|translucent|gold(en)?|silver|marbled?|marble|splatter(ed)?|swirl(ed)?|smok(e|y)|gr[ae]y|brown|colou?red|multi-?colou?r(ed)?|cream|bone|beige|olive|teal|magenta|turquoise|ruby|amber|tan|maroon|mint|lilac|lavender|aqua|cyan|coral|peach|bronze|copper|rose|crystal|milky|opaque|neon|glow[\s-]in[\s-]the[\s-]dark|galaxy|tri-?colou?r|coke\s*bottle|sea\s*(blue|glass|foam)|oxblood|burgundy|indigo|navy|lime|khaki|sand|ivory|pearl|fluorescent|tie[\s-]dye|cloudy|vortex|haze|bubblegum)\b/i;
  const NOT_VINYL = /\b(labels?|sleeves?|cover|insert|obi|jacket|poster|sticker|printed|print|booklet|inner|outer|spine|lettering|logo|box|case|shell)\b/i;
  function isColored(texts) {
    return texts.join(',').split(/[,;\/+&]|\band\b|\bwith\b/i).some((part) => COLOR_WORDS.test(part) && !NOT_VINYL.test(part));
  }

  // ---- Attributi di performance (wiki "Release attributes" §1) ----
  // Basati sui titoli delle tracce: soglie Rym >50% (o ≥20% ciascuno se insieme superano il 50%).
  const PERF = {
    // "(Live)", "[Live at…]", "Live at/in/from…", "- Live" a fine titolo (non "Band - Live Forever")
    live: /\(live\b|\[live\b|\blive at\b|\blive (version|recording)\b|\s[-–]\s*live(\s+(at|in|from|on|version|recording)\b|\s*$)/i,
    remix: /\b(remix(ed)?|rmx|re-?mix|rework(ed)?|re-?edit)\b/i
  };
  // "Live in Berlin" sì; "Live in the Moment", "We Live in Time" no
  function isLiveTitle(t) {
    const x = String(t || '');
    const verb = (rest) => /^(?:the\s+(?:moment|now|dark|light|past|present|future|sun|sunshine|shadows?|night|day|dream|edge)|a|me|my|you|your|us|it|peace|love|fear|harmony|hope|dreams?|sin|time|forever)\b/i.test(rest);
    const m = x.match(/(?:^|(\S+)\s+)[(\[]?live (?:in|from|on)\s+(.+)$/i);
    if (m && verb(m[2]) && !/[(\[]live/i.test(x)) return false;
    if (PERF.live.test(x)) return true;
    return !!m && !verb(m[2]) && !/^(we|i|you|they|to|people|who|where|how|not|can't|cannot|don't|that|let|love|gotta|must|i'll|we'll|still)$/i.test((m[1] || '').replace(/[’]/g, "'"));
  }
  // Contenuti da "Additional release" (§1.2.3): [regex, id, nome]
  const ADDITIONAL = [
    [/\binstrumentals?\b/i, 127, 'Instrumental'],
    [/a\s?capp?ella/i, 124, 'A capella'],
    [/\(demo\b|\[demo\b|\bdemo (version|recording|take)\b|\s[-–]\s*demo\b/i, 129, 'Demo recordings'],
    [/karaoke/i, 125, 'Karaoke'],
    [/\bstems\b|\(stem\)|\bstem (mix|version)\b/i, 126, 'Stems'],
    [/\b(peel|bbc|radio|studio|maida vale|kexp|tiny desk|daytrotter|kcrw|live) sessions?\b|\([^)]*\bsession\b[^)]*\)/i, 131, 'Live sessions'],
    [/outtakes?|alternate (take|version|mix)|\balt\.? take\b|[(\[]\s*take \d+\b|\s[-–]\s*take \d+\b/i, 128, 'Outtakes'],
    [/interview/i, 14, 'Interview'],
    [/commentary/i, 130, 'Commentary']
  ];

  // ---- Paesi: Discogs -> nomi Rym ----
  // Discogs usa sigle (US, UK) e regioni. Rym accetta i paesi e "Europe"; le altre aree restano vuote (vuoto = mondiale).
  // Elenco ufficiale dei paesi di Rym (dal suggerimento del modulo "Add Release": /sourced/autosuggest.js?pre=country)
  const RYM_COUNTRIES = ['Europe', 'Asia', 'Afghanistan', 'Albania', 'Algeria', 'American Samoa', 'Andorra', 'Angola', 'Anguilla', 'Antarctica', 'Antigua and Barbuda', 'Argentina', 'Armenia', 'Aruba', 'Australia', 'Austria', 'Azerbaijan', 'Bahamas', 'Bahrain', 'Bangladesh', 'Barbados', 'Belarus', 'Belgium', 'Belize', 'Benin', 'Bermuda', 'Bhutan', 'Bolivia', 'Bonaire, Sint Eustatius, and Saba', 'Bosnia-Herzegovina', 'Botswana', 'Bouvet Island', 'Brazil', 'British Indian Ocean Territory', 'British Virgin Islands', 'Brunei Darussalam', 'Bulgaria', 'Burkina Faso', 'Burma', 'Burundi', 'Cambodia', 'Cameroon', 'Canada', 'Canary Islands', 'Cape Verde', 'Cayman Islands', 'Central African Republic', 'Chad', 'Chile', 'China', 'Christmas Island', 'Cocos Island', 'Colombia', 'Comoros', 'Congo', 'Cook Islands', 'Costa Rica', 'Croatia', 'Cuba', 'Curaçao', 'Cyprus', 'Czechia', 'Czechoslovakia (Former)', 'Democratic Republic of Congo', 'Denmark', 'Djibouti', 'Dominica', 'Dominican Republic', 'East Timor', 'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea', 'Eritrea', 'Estonia', 'Eswatini', 'Ethiopia', 'Falkland Islands', 'Faroe Islands', 'Fiji', 'Finland', 'France', 'French Guiana', 'French Southern Territories', 'FYRO Macedonia', 'Gabon', 'Gambia', 'Georgia', 'Georgia & Sandwich Islands', 'Germany', 'Ghana', 'Gibraltar', 'Greece', 'Greenland', 'Grenada', 'Guadeloupe', 'Guam', 'Guatemala', 'Guernsey', 'Guinea', 'Guinea-Bissau', 'Guyana', 'Haiti', 'Heard Island and McDonald Islands', 'Honduras', 'Hong Kong', 'Hungary', 'Iceland', 'India', 'Indonesia', 'Iran', 'Iraq', 'Ireland', 'Isle of Man', 'Israel', 'Italy', 'Ivory Coast', 'Jamaica', 'Japan', 'Jersey', 'Jordan', 'Kazakhstan', 'Kenya', 'Kiribati', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lesotho', 'Liberia', 'Libya', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Macau', 'Madagascar', 'Malawi', 'Malaysia', 'Maldives', 'Mali', 'Malta', 'Marshall Islands', 'Martinique', 'Mauritania', 'Mauritius', 'Mayotte', 'Mexico', 'Micronesia', 'Moldova', 'Monaco', 'Mongolia', 'Montenegro', 'Montserrat', 'Morocco', 'Mozambique', 'Myanmar (Former Burma)', 'Namibia', 'Nauru', 'Nepal', 'Netherlands', 'Netherlands Antilles', 'New Caledonia', 'New Zealand', 'Nicaragua', 'Niger', 'Nigeria', 'Niue', 'Norfolk Island', 'Northern Marianas', 'North Korea', 'Norway', 'Oman', 'Pakistan', 'Palau', 'Palestine National Authority', 'Panama', 'Papua New Guinea', 'Paraguay', 'Peru', 'Philippines', 'Pitcairn Islands', 'Poland', 'Polynesia', 'Portugal', 'Puerto Rico', 'Qatar', 'Reunion', 'Romania', 'Russian Federation', 'Rwanda', 'Saint Barthélemy', 'Saint Kitts and Nevis', 'Saint Lucia', 'Saint Martin (French)', 'Saint Vincent and the Grenadines', 'Samoa', 'San Marino', 'Sao Tome', 'Saudi Arabia', 'Senegal', 'Serbia', 'Serbia and Montenegro (obsolete)', 'Seychelles', 'Sierra Leone', 'Singapore', 'Sint Maarten (Dutch part)', 'Slovakia', 'Slovenia', 'Solomon Islands', 'Somalia', 'South Africa', 'South Korea', 'South Sudan', 'Spain', 'Sri Lanka', 'St. Helena', 'St Pierre And Miquelon', 'Sudan', 'Suriname', 'Svalbard And Jan Mayen', 'Sweden', 'Switzerland', 'Syria', 'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand', 'Timor-Leste', 'Togo', 'Tokelau', 'Tonga', 'Trinidad and Tobago', 'Tunisia', 'Turkey', 'Turkmenistan', 'Turks And Caicos Islands', 'Tuvalu', 'Uganda', 'Ukraine', 'United Arab Emirates', 'United Kingdom', 'United States', 'Uruguay', 'US Minor Outlying Islands', 'US-Western Sahara', 'Uzbekistan', 'Vanuatu', 'Vatican City State', 'Venezuela', 'Vietnam', 'Virgin Islands', 'Wallis And Futuna Islands', 'Yemen', 'Zambia', 'Zimbabwe'];
  const RYM_BY_LOW = new Map(RYM_COUNTRIES.map((n) => [n.toLowerCase(), n]));
  // Nomi Discogs diversi da quelli Rym (chiave in minuscolo; più paesi = elenco)
  const COUNTRY_ALIAS = {
    'us': 'United States', 'usa': 'United States', 'u.s.': 'United States', 'u.s.a.': 'United States',
    'uk': 'United Kingdom', 'u.k.': 'United Kingdom', 'england': 'United Kingdom', 'scotland': 'United Kingdom',
    'wales': 'United Kingdom', 'northern ireland': 'United Kingdom', 'great britain': 'United Kingdom',
    'benelux': ['Belgium', 'Netherlands', 'Luxembourg'],
    'russia': 'Russian Federation', 'czech republic': 'Czechia', 'czechoslovakia': 'Czechoslovakia (Former)',
    'bosnia & herzegovina': 'Bosnia-Herzegovina', 'bosnia and herzegovina': 'Bosnia-Herzegovina',
    'antigua & barbuda': 'Antigua and Barbuda', 'trinidad & tobago': 'Trinidad and Tobago',
    'serbia and montenegro': 'Serbia and Montenegro (obsolete)', 'serbia & montenegro': 'Serbia and Montenegro (obsolete)',
    'north macedonia': 'FYRO Macedonia', 'macedonia': 'FYRO Macedonia', 'moldova, republic of': 'Moldova',
    'brunei': 'Brunei Darussalam', 'myanmar': 'Myanmar (Former Burma)', "côte d'ivoire": 'Ivory Coast', "cote d'ivoire": 'Ivory Coast',
    'congo, republic of the': 'Congo', 'republic of the congo': 'Congo', 'congo, democratic republic of the': 'Democratic Republic of Congo',
    'democratic republic of the congo': 'Democratic Republic of Congo', 'zaire': 'Democratic Republic of Congo',
    'swaziland': 'Eswatini', 'macao': 'Macau', 'micronesia, federated states of': 'Micronesia', 'palestine': 'Palestine National Authority',
    'vatican city': 'Vatican City State', 'vatican': 'Vatican City State', 'réunion': 'Reunion', 'sao tome and principe': 'Sao Tome',
    'são tomé and príncipe': 'Sao Tome', 'wallis and futuna': 'Wallis And Futuna Islands', 'saint pierre and miquelon': 'St Pierre And Miquelon',
    'saint helena': 'St. Helena', 'us virgin islands': 'Virgin Islands', 'u.s. virgin islands': 'Virgin Islands',
    'northern mariana islands': 'Northern Marianas', 'french polynesia': 'Polynesia', 'pitcairn': 'Pitcairn Islands',
    'heard and mcdonald islands': 'Heard Island and McDonald Islands', 'south georgia and the south sandwich islands': 'Georgia & Sandwich Islands',
    'cocos (keeling) islands': 'Cocos Island', 'saint martin': 'Saint Martin (French)', 'sint maarten': 'Sint Maarten (Dutch part)',
    'bonaire': 'Bonaire, Sint Eustatius, and Saba', 'caribbean netherlands': 'Bonaire, Sint Eustatius, and Saba',
    'korea, republic of': 'South Korea', 'republic of korea': 'South Korea', 'iran, islamic republic of': 'Iran',
    'syrian arab republic': 'Syria', 'viet nam': 'Vietnam', 'lao pdr': 'Laos', 'türkiye': 'Turkey', 'turkiye': 'Turkey',
    'the netherlands': 'Netherlands', 'holland': 'Netherlands', 'east timor': 'East Timor', 'timor-leste': 'Timor-Leste'
  };
  // Nomi con "&", "and" o virgole da non spezzare (chiavi dell'elenco sopra e nomi Rym composti)
  const COMPOUND = Object.keys(COUNTRY_ALIAS).concat(RYM_COUNTRIES.map((n) => n.toLowerCase()))
    .filter((k) => /,|&|\band\b/i.test(k)).sort((a, b) => b.length - a.length);
  // Aree di Discogs senza corrispondenza su Rym (Rym accetta solo "Europe" e "Asia"): restano vuote (vuoto = mondiale)
  const REGIONS = /^(worldwide|scandinavia|north america|south america|central america|latin america|africa|australasia|oceania|middle east|gulf cooperation council|eastern europe|unknown)$/i;
  function mapCountries(c) {
    const out = [], skipped = [], unknown = [];
    let txt = c || '';
    const kept = [];
    COMPOUND.forEach((k) => {
      const re = new RegExp(escRe(k), 'i');
      if (re.test(txt)) { kept.push(k); txt = txt.replace(re, '§' + (kept.length - 1) + '§'); }
    });
    txt.split(/\s*(?:,|&|\band\b)\s*/i).map((x) => x.trim()).filter(Boolean).forEach((p0) => {
      const p = p0.replace(/§(\d+)§/g, (all, i) => kept[+i]);
      const alias = COUNTRY_ALIAS[p.toLowerCase()];
      if (alias) [].concat(alias).forEach((a) => out.push(a));
      else if (RYM_BY_LOW.has(p.toLowerCase())) out.push(RYM_BY_LOW.get(p.toLowerCase()));
      else if (REGIONS.test(p)) skipped.push(p);
      else unknown.push(p); // es. "USSR", "Yugoslavia": non esistono nell'elenco Rym
    });
    return { value: [...new Set(out)].join(', '), skipped, unknown };
  }

  // ---- regole Rym sui tipi di release (wiki "Release types") ----
  const TYPE_NAME = { s: 'Album', c: 'Compilation', e: 'EP', i: 'Single', m: 'Mixtape', x: 'Additional', j: 'DJ Mix', b: 'Bootleg', o: 'Music video', d: 'Video' };
  // formati a due lati: titolo del singolo = "Brano A / Brano B"
  const TWO_SIDED = ['Vinyl', 'Lathe Cut', 'Flexi-disc', 'Shellac', 'Cassette', 'Microcassette', 'Reel-To-Reel', '8-Track Cartridge', 'Acetate'];
  const ALBUM_MIN = 28 * 60; // Rym: un album dura di solito almeno 28 minuti
  const VERSION_WORDS = /\b(remix(es)?|rmx|mix|edit|dub|version|instrumental|inst|instr|rework|re-?edit|radio|extended|club|a ?capp?ella|vip|bootleg|reprise|mono|stereo|live|demo|acoustic|original|remaster(ed)?|vocal|beats|clean|explicit|dirty|feat|ft|featuring)\b/i;

  // "3:45" / "1:02:05" -> secondi; vuoto -> null
  function durSec(t) {
    if (!t) return null;
    const p = String(t).split(':').map(Number);
    if (p.some(isNaN)) return null;
    return p.reduce((a, v) => a * 60 + v, 0);
  }

  // nome "generico" del brano: senza sottotitoli di versione ("(Radio Edit)", "[Dub Mix]", "- Club Mix")
  function genericTitle(t) {
    let s = (t || '').trim(), prev;
    do {
      prev = s;
      s = s.replace(/\s*[(\[]([^)\]]*)[)\]]\s*$/, (m, inner) => (VERSION_WORDS.test(inner) ? '' : m));
      // "- Club Mix": solo se la parte dopo il trattino FINISCE con una parola di versione
      // (così "Band - Live Forever" non viene tagliato)
      s = s.replace(/\s+[-–]\s+[^-–]*$/, (m) => (/\b(remix|rmx|mix|edit|dub|version|instrumental|rework|re-?edit|vip|a ?capp?ella|vocal|beats|clean|explicit|dirty)\s*$/i.test(m) ? '' : m));
    } while (s !== prev);
    return s.trim();
  }

  // "EP", "E.P.", "E.P", "(EP)", "Mini Album", "Mini-Album"
  const hasEpMarker = (title) => /(^|[\s(\[:\-–])e\.?\s?p\.?(?=$|[\s)\]:,\-–])/i.test(title || '') || /\bmini[\s-]?album\b/i.test(title || '');

  // Restituisce { type, reason, sure }: "sure" = dichiarato dalla fonte, altrimenti stima
  // descrizioni del supporto principale: un 7" bonus o un sampler allegato non cambiano tipo e misura
  const mainDesc = () => (D.source === 'Discogs' && (D.mainDescriptions || []).length ? D.mainDescriptions : (D.descriptions || []));
  // il titolo del disco è il nome di una traccia (o l'elenco delle tracce, "A / B")? versioni e parentesi non contano
  function namedAfterTrack(title, tracks) {
    const strip = (x) => genericTitle(String(x || '')).replace(/\s+(?:the\s+)?(?:remix(?:es|ed)?|mixes|versions)$/i, '').replace(/(\s*[(\[][^)\]]*[)\]])+\s*$/, '');
    const key = (x) => looseKey(strip(x)) || nameKey(strip(x));
    const names = (tracks || []).filter((t) => !t.header).map((t) => key(t.plain || t.title)).filter(Boolean);
    const whole = key(title);
    if (whole && names.includes(whole)) return true;
    const parts = String(title || '').split(/\s*(?:\/|;|,|&|\+|\band\b)\s*/i).map(key).filter(Boolean);
    return parts.length >= 2 && parts.every((p) => names.includes(p));
  }
  const UNTITLED = /^[\[(]?\s*untitled\s*[\])]?$/i;
  function guessType(fmt, size, T) {
    const desc = mainDesc();
    const tracks = (D.tracks || []).filter((t) => !t.header); // le intestazioni delle opere non sono tracce
    const n = tracks.length;
    const known = tracks.map((t) => durSec(t.dur)).filter((x) => x != null);
    const sum = known.reduce((a, b) => a + b, 0);
    const complete = n > 0 && known.length === n;
    const long = sum >= ALBUM_MIN; // anche con durate parziali, se già si superano i 28 minuti
    const mins = complete ? Math.round(sum / 60) + ' min' : (sum ? 'oltre ' + Math.round(sum / 60) + ' min' : 'durata ignota');

    // video (concerti, raccolte di videoclip): tipo Video; un solo brano = Music video
    if (VIDEO_FMTS.includes(fmt)) {
      if (n === 1 || desc.includes('Single')) return { type: 'o', reason: say('video di un solo brano', 'single-song video'), sure: false };
      return { type: 'd', reason: say('formato video', 'video format') + ' (' + D.formatName + ')', sure: [40, 41, 89].includes(fmt) };
    }

    if (desc.includes('Unofficial Release')) return { type: 'b', reason: 'non ufficiale su Discogs', sure: true };
    // "Mixed" = DJ mix solo se le tracce sono di artisti diversi; un disco di un solo artista a flusso continuo resta un album
    const RMx = releaseMode();
    if (desc.includes('Mixed') && (D.various || RMx.mode === 'va' || RMx.manyArtists)) return { type: 'j', reason: say('"Mixed" su Discogs, artisti diversi', '"Mixed" on Discogs, different artists'), sure: true };
    if (desc.includes('Mixtape')) return { type: 'm', reason: '"Mixtape" su Discogs', sure: true };
    // compilation per Rym = materiale già uscito (oltre il 50%). Il tag Discogs sui V/A è poco affidabile:
    // V/A lungo = compilation salvo inediti dichiarati; V/A di 3-4 tracce = no, salvo "previously released" nelle note
    const notesTxt = D.notes || '';
    const prevRel = /\b(previously released|originally released|first released|taken from|appeared (originally )?on)\b/i.test(notesTxt);
    const unrel = !prevRel && /\b(previously unreleased|unreleased|exclusive(ly)?|brand[\s-]new|new (tracks|music|material|songs))\b/i.test(notesTxt);
    const isVA = D.various || releaseMode().mode === 'va';
    if (desc.includes('Compilation')) {
      if (!isVA) return { type: 'c', reason: say('"Compilation" su Discogs', '"Compilation" on Discogs'), sure: true };
      if (!unrel && (n >= 5 || prevRel)) return { type: 'c', reason: say('V/A con "Compilation" su Discogs', 'V/A with "Compilation" on Discogs'), sure: false };
    } else if (isVA && prevRel && n >= 5) return { type: 'c', reason: say('V/A, le note dicono "previously released"', 'V/A, the notes say "previously released"'), sure: false };
    if (desc.includes('EP') || desc.includes('Mini-Album')) return { type: 'e', reason: 'EP su Discogs', sure: true };
    if (hasEpMarker(D.title)) return { type: 'e', reason: 'EP nel titolo', sure: true };
    if (desc.includes('Single') || desc.includes('Maxi-Single')) return { type: 'i', reason: 'Single su Discogs', sure: true };
    if (D.typeHint === 'i') return { type: 'i', reason: 'pagina di una singola traccia', sure: true };
    if (desc.includes('Album') || desc.includes('LP')) return { type: 's', reason: 'Album/LP su Discogs', sure: true };

    // --- stima ---
    // Senza tracklist (frequente su Discogs) restano solo gli indizi del formato
    if (!n) {
      if (size === '7"') return { type: 'i', reason: '7" senza tracklist', sure: false };
      if (fmt === 95 && size === '12"') return { type: 'i', reason: '12" senza "LP" né tracklist (tipico 12" club)', sure: false };
      return { type: 's', reason: 'nessuna tracklist', sure: false, unknown: true };
    }
    const bases = new Set(tracks.map((t) => genericTitle(t.title).toLowerCase()));
    // la fonte non dice né Single né EP: 2-3 brani sono un singolo se il disco ha il nome di uno di loro, altrimenti un EP
    const relTitle = (T && T.title) || D.title || '';
    const few = (why) => {
      const sg = (r) => ({ type: 'i', reason: why + r, sure: false });
      if (n < 2) return sg('');
      if (UNTITLED.test(relTitle) || (D.various && isVarious(relTitle))) return n === 2 ? sg('') : { type: 'e', reason: why + say(', disco senza titolo', ', untitled record'), sure: false };
      return namedAfterTrack(relTitle, T ? T.tracks : D.tracks) ? sg(say(', il disco ha il nome di una traccia', ', named after a track'))
        : { type: 'e', reason: why + say(', il titolo del disco non è quello di una traccia', ', the record is not named after a track'), sure: false };
    };
    // "Untitled" ripetuto non vuol dire "versioni dello stesso brano"
    const untitledAll = tracks.every((t) => /^[\[(]?\s*untitled\s*[\])]?$/i.test((t.title || '').trim()));
    if (n >= 2 && bases.size === 1 && !untitledAll) return { type: 'i', reason: n + ' versioni dello stesso brano', sure: false };
    // split o V/A con un brano per artista: non c'è un brano principale -> EP, non singolo (richiesta dell'utente)
    {
      const ta = tracks.map((t) => mainArtists(t).map(norm).join('|'));
      if (n >= 2 && n <= 7 && !long && (RMx.mode === 'split' || RMx.mode === 'va' || D.various) && ta.every(Boolean) && new Set(ta).size === n && !desc.includes('Single')) {
        return { type: 'e', reason: say('split/V/A, un brano per artista', 'split/V/A, one track per artist'), sure: false };
      }
    }
    // vinile 7"/10"/12" che Discogs non indica come LP: fino a 3 tracce singolo; da 4 a 6 EP,
    // salvo durata totale oltre 30 minuti (album). I 12" da club superano spesso i 28 minuti di un album.
    if (fmt === 95 && ['7"', '10"', '12"'].includes(size) && !desc.includes('LP') && n <= 6) {
      if (n <= 3) return few(size + ' non LP, ' + n + (n === 1 ? ' traccia, ' : ' tracce, ') + mins);
      // gli EP possono durare 40 minuti e oltre (wiki "Release types" §2): album solo oltre i 45
      if (sum > 45 * 60) return { type: 's', reason: size + ' non LP, ' + n + ' tracce ma ' + mins, sure: false };
      return { type: 'e', reason: size + ' non LP, ' + n + (n === 1 ? ' traccia, ' : ' tracce, ') + mins, sure: false };
    }
    if (n <= 3) {
      if (long) return { type: 's', reason: n + ' tracce ma ' + mins, sure: false };
      return few(n + (n === 1 ? ' traccia, ' : ' tracce, ') + mins);
    }
    if (size === '7"' && n <= 4) return { type: 'e', reason: '7" con ' + n + ' tracce', sure: false };
    if (n <= 7) {
      // club: 4-6 tracce lunghe sono ancora un EP fino a 45 minuti
      const clubEp = isClub() && n <= 6 && sum <= 45 * 60;
      if (long && !clubEp) return { type: 's', reason: n + (n === 1 ? ' traccia, ' : ' tracce, ') + mins, sure: false };
      return { type: 'e', reason: n + (n === 1 ? ' traccia, ' : ' tracce, ') + mins, sure: false };
    }
    return { type: 's', reason: n + (n === 1 ? ' traccia, ' : ' tracce, ') + mins, sure: false };
  }

  // Titolo standard Rym per i singoli fisici (wiki "Release types" §4.1-4.2)
  function singleTitle(tracks, title) {
    const list = (tracks || []).filter((t) => !t.header);
    // titolo senza le parentesi finali: "As Long As It's Groovy (Shortly)" -> "As Long As It's Groovy"
    const base = (t) => (t || '').replace(/(\s*[(\[][^)\]]*[)\]])+\s*$/, '').trim();
    const count = {};
    const titleOf = (t) => t.plain || t.title; // nei V/A senza il nome dell'artista
    list.forEach((t) => { const b = base(titleOf(t)).toLowerCase(); count[b] = (count[b] || 0) + 1; });
    const seen = new Map();
    list.forEach((t) => {
      let g = genericTitle(titleOf(t));
      const b = base(titleOf(t));
      if (b && count[b.toLowerCase()] > 1) g = b; // stesso brano in più tracce: un solo nome, senza parentesi
      if (g && !seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g);
    });
    const names = [...seen.values()];
    if (!names.length || names.every((x) => UNTITLED.test(x))) return '';
    if (TWO_SIDED.includes(D.formatName)) return names.join(' / ');
    // un solo lato: solo la traccia principale, cioè quella che ha il nome del disco (se no la prima)
    return names.find((x) => namedAfterTrack(title, [{ title: x }])) || names[0];
  }


  // =====================================================================
  //  MAIUSCOLE Rym (wiki "Capitalization" e "Non-English Latin language capitalization")
  // =====================================================================
  // Inglese: maiuscola a ogni parola tranne articoli, congiunzioni coordinanti e preposizioni brevi;
  // sempre maiuscole la prima e l'ultima parola di ogni sezione (dopo : ? ! — ( " e " / ").
  // Altre lingue latine: solo la prima parola e i nomi propri -> non correggibile in automatico.
  const LOWER_WORDS = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'yet', 'so', 'as', 'at', 'by', 'in', 'of', 'on', 'to',
    'versus', 'vs', 'vs.', 'v.', 'etc', 'etc.', "o'", "'n'", "n'", "'n",
    // slang (wiki §3.4): segue la parola che sostituisce (da/tha = the, an' = and, fo' = for, ta = to)
    'da', 'tha', "an'", "fo'", 'ta']);
  const NEVER_FORCE = new Set(['versus', 'vs', 'vs.', 'v.', 'etc', 'etc.', "o'", "'n'", "n'", "'n"]); // minuscole anche se ultime ("Time After Time etc.")
  const AMBIGUOUS = new Set(['as', 'by', 'in', 'on', 'to', 'but', 'so']); // possono essere avverbi -> maiuscola
  const ACRONYMS = new Set(['DJ', 'MC', 'TV', 'USA', 'UK', 'NYC', 'NY', 'OK', 'EP', 'LP', 'CD', 'DVD', 'BBC', 'MTV', 'VIP', 'UFO', 'USSR', 'R&B', 'BPM', 'SOS', 'ASAP', 'FM', 'DC', 'AI', 'EU', 'UN']);
  const ROMAN = /^X{0,3}(IX|IV|V?I{0,3})$/;
  const FILE_EXT = new Set(['wav', 'mp3', 'flac', 'aiff', 'aif', 'ogg', 'midi', 'jpg', 'jpeg', 'png', 'pdf', 'exe', 'aac', 'm4a', 'wma', 'mp4', 'mov', 'avi', 'mkv', 'dat']);
  // verbi frasali comuni: la particella è un avverbio e va maiuscola ("Keep On", "Come In", "Hold On")
  const PHRASAL = /^(keep|keeps|keepin'?|keeping|kept|come|comes|comin'?|coming|came|hold|holds|holdin'?|holding|held|carry|carries|carryin'?|carrying|carried|turn|turns|turnin'?|turning|turned|hang|hangs|hangin'?|hanging|hung|move|moves|movin'?|moving|moved|log|logs|logged|sign|signs|signed|check|checks|checked|tune|tunes|tuned|plug|plugs|plugged|switch|switches|switched|stand|stands|standing|stood|drop|drops|droppin'?|dropping|dropped|sink|sinks|sinking|sank|give|gives|givin'?|giving|gave|hold|lean|leans|leaning|leaned|pass|passes|passing|passed|walk|walks|walkin'?|walking|walked|stop|stops|stopped|run|runs|running|ran|roll|rolls|rollin'?|rolling|rolled)$/i;
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Lingue con maiuscole "all'inglese" ma con eccezioni proprie (wiki "Non-English Latin language capitalization")
  const TITLE_LANGS = {
    tr: { low: new Set(['ve', 'ile', 'ya', 'veya', 'yahut', 'ki', 'da', 'de']), particle: /^m[ıiuü](s[ıiuü]n(ız|iz|uz|üz)?|y[ıiuü]m|y[ıiuü]z|d[ıiuü]r|yd[ıiuü]|ym[ıiuü]ş)?$/u, locale: 'tr' },
    id: { low: new Set(['para', 'si', 'sang', 'karena', 'pun', 'dong', 'kok', 'sih', 'di', 'ke', 'dari', 'pada', 'untuk', 'dengan', 'dan', 'atau', 'tapi', 'yang', 'dalam', 'oleh', 'bagi', 'akan', 'agar', 'bahwa']), locale: 'id', redup: true },
    tl: { low: new Set(['ang', 'ng', 'sa', 'mga', 'o', 'at', "'t"]), locale: 'fil' }
  };
  const CAP_EN = { low: LOWER_WORDS, never: NEVER_FORCE, locale: 'en', lang: 'en', particle: null, redup: false };
  let CAP = CAP_EN;
  const lower = (x) => x.toLocaleLowerCase(CAP.locale);
  const upper = (x) => x.toLocaleUpperCase(CAP.locale);

  function capFirst(p, mode) {
    const s = mode === 'mixed' ? p : lower(p);
    const i = s.search(/[\p{L}\p{N}]/u);
    if (i < 0 || /\p{N}/u.test(s.charAt(i))) return s; // "1st" resta "1st"
    return s.slice(0, i) + upper(s.charAt(i)) + s.slice(i + 1);
  }

  // codici con lettere e numeri ("OOZ001", "UX009", "TR-808") restano come sono
  const isCode = (p) => /\d/.test(p) && /^[A-Z0-9]+$/.test(p) && /[A-Z]{2}/.test(p);
  function capPiece(p, forceFirst, forceLast, mode, flags) {
    if (!/\p{L}/u.test(p)) return p;
    if (isCode(p)) return p;
    const key = lower(p.replace(/[’‘]/g, "'"));
    if (/^(\p{L}\.){2,}\p{L}?\.?$/u.test(p) && key !== 'a.k.a.') return mode === 'mixed' ? p : upper(p); // R.E.M.
    if (mode === 'mixed' && /\p{Lu}/u.test(p.replace(/^['’]+/, '').slice(1))) return p; // camelcase o sigla già scritta (McCartney, DJ, iPad); l'apostrofo iniziale non conta ("'Til")
    // numeri romani sempre maiuscoli, anche da una fonte minuscola ("iv" -> "IV", "viith" -> "VIIth"; non "I", "V", "X" da soli)
    {
      const rm = p.match(/^([ivxIVX]{2,})(th|st|nd|rd)?$/);
      if (rm && ROMAN.test(rm[1].toUpperCase()) && !/^(xx)$/i.test(rm[1])) return rm[1].toUpperCase() + (rm[2] || '').toLowerCase();
    }
    // estensioni dei file da sole: maiuscole ("A WAV File"); dopo un nome restano minuscole ("whatever.wav")
    if (FILE_EXT.has(key)) return p.toUpperCase();
    if (/^[^.]+\.(\p{L}{2,4})$/u.test(p) && FILE_EXT.has(p.split('.').pop().toLowerCase())) { const b = p.replace(/\.[^.]+$/, ''); return capFirst(b, mode) + '.' + p.split('.').pop().toLowerCase(); }
    if (mode !== 'mixed') {
      const up = p.toUpperCase();
      if (ACRONYMS.has(up)) return up;
      if (mode === 'upper' && up.length >= 2 && ROMAN.test(up)) return up; // numeri romani
    }
    if (CAP.lang === 'en' && (key === 'i' || /^i'/.test(key))) return 'I' + p.slice(1).toLowerCase(); // I, I'm, I'll
    const particle = !!(CAP.particle && CAP.particle.test(key));
    const force = forceFirst || (forceLast && !CAP.never.has(key) && !particle);
    if ((CAP.low.has(key) || particle) && !force) {
      if (CAP.lang === 'en' && AMBIGUOUS.has(key) && (mode !== 'mixed' || /^\p{Lu}/u.test(p))) flags.push(key);
      return lower(p);
    }
    return capFirst(p, mode);
  }

  // sigle note scritte male sulla fonte ("Dj Tools", "Tv") → "DJ", "TV"; "80S" → "80s"
  const TITLE_ACR = /^(dj|tv|uk|usa|nyc|ufo|cd|dvd|bbc|mtv|vip|bpm)$/i;
  function capWord(token, isFirst, isLast, mode, flags) {
    const m = token.match(/^([^\p{L}\p{N}'’]*)(.*?)([^\p{L}\p{N}'’.&]*)$/u);
    // codici con numeri e trattino ("289-m", "CKD-289") restano come sono
    if (/\d/.test(m[2]) && m[2].includes('-') && !/^\d+-\d+$/.test(m[2])) return token;
    const pieces = m[2].split('-'); // composti col trattino: ogni parte come parola a sé ("Will-o'-the-Wisp", "Drive-In")
    const out = pieces.map((p, k) => {
      if (TITLE_ACR.test(p)) return p.toUpperCase();
      if (/^['’]?\d+S$/.test(p)) return p.slice(0, -1) + 's';
      if (pieces.length > 1 && k === 0 && /^\p{L}$/u.test(p) && CAP.lang === 'en') return upper(p); // "A-Team", "X-Ray"
      return capPiece(p, isFirst && k === 0, isLast && k === pieces.length - 1, mode, flags);
    });
    // indonesiano: raddoppio parziale ("Berlompat-lompat") -> seconda parte minuscola
    if (CAP.redup && pieces.length === 2 && lower(pieces[0]) !== lower(pieces[1])) out[1] = lower(out[1]);
    return m[1] + out.join('-') + m[3];
  }

  function capSegment(seg, mode, flags) {
    const tokens = seg.split(/(\s+)/);
    const words = tokens.map((t, i) => (/[\p{L}\p{N}]/u.test(t) ? i : -1)).filter((i) => i >= 0);
    const first = words[0], last = words[words.length - 1];
    return tokens.map((t, i) => {
      if (!words.includes(i)) return t;
      const prev = words[words.indexOf(i) - 1];
      // particella dopo un verbo frasale ("on", "in", "by"): maiuscola, salvo "walk on the…", "run to…" (preposizioni vere)
      const pk = t.replace(/[^\p{L}']/gu, '').toLowerCase();
      if (prev != null && /^(on|in|by)$/.test(pk) && PHRASAL.test(tokens[prev].replace(/[^\p{L}']/gu, ''))) {
        const nx = tokens[words[words.indexOf(i) + 1]] || '';
        const prep = /^(walk|walks|walkin'?|walking|walked|run|runs|running|ran|stop|stops|stopped|roll|rolls|rollin'?|rolling|rolled|pass|passes|passing|passed|stand|stands|standing|stood|drop|drops|dropped|sink|sinks|sank|lean|leans|leaning|leaned|hang|hangs|hanging|hung)$/i.test(tokens[prev].replace(/[^\p{L}']/gu, '')) && /^(the|a|an|my|your|his|her|our|their|this|that|me|you|him|us|them|it)$/i.test(nx.replace(/[^\p{L}]/gu, ''));
        // "Walking on Sunshine", "Running on Empty": con questi verbi "on/in/by" è quasi sempre una preposizione; avverbio solo in fondo o davanti a un'altra particella ("Walk On By")
        const moves = /^(walk|walks|walkin'?|walking|walked|run|runs|running|ran|stand|stands|standing|stood|lean|leans|leaning|leaned|stop|stops|stopped|sink|sinks|sinking|sank)$/i.test(tokens[prev].replace(/[^\p{L}']/gu, ''));
        const adv = !nx || /^(by|home|over|through|down|up|out|and|&|or)$/i.test(nx.replace(/[^\p{L}&]/gu, ''));
        if (!prep && (!moves || adv)) return capWord(t, true, i === last, mode, []);
      }
      // "I'm So Tired", "Not So Fast": "so" è avverbio; minuscolo solo quando vuol dire "perciò" ("... so I Can Breathe") || "so" is an adverb; lowercase only when it means "therefore"
      if (CAP.lang === 'en' && pk === 'so' && prev != null) {
        const nx = (tokens[words[words.indexOf(i) + 1]] || '').replace(/[^\p{L}']/gu, ''), pv = tokens[prev].replace(/[^\p{L}']/gu, '');
        if (!/^(?:i|i'm|i'll|you|you'll|we|we'll|they|he|she|that|the|my|your)$/i.test(nx) || /^(?:and|not|is|are|was|be|why|ain't)$/i.test(pv)) return capWord(t, true, i === last, mode, []);
      }
      return capWord(t, i === first, i === last, mode, flags);
    }).join('');
  }

  // Regole inglesi su un titolo. "protect" = nomi d'artista da lasciare come sono ("The Best of The Temptations")
  function capEN(str, protect, lang) {
    const prev = CAP;
    if (lang && TITLE_LANGS[lang]) CAP = Object.assign({}, CAP_EN, TITLE_LANGS[lang], { lang, never: new Set() });
    try { return capENcore(str, protect); } finally { CAP = prev; }
  }
  function capENcore(str, protect) {
    const src = str || '';
    const letters = src.replace(/[^\p{L}]/gu, '');
    const mode = !letters ? 'mixed' : letters === letters.toUpperCase() ? 'upper' : letters === letters.toLowerCase() ? 'lower' : 'mixed';
    const flags = [];
    const parts = src.split(/(\s*[:?!—()"“”\[\]]\s*|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/);
    let text = parts.map((seg, i) => (i % 2 ? seg : capSegment(seg, mode, flags))).join('');
    (protect || []).forEach((name) => {
      if (!name || name.length < 3 || isVarious(name)) return;
      const re = new RegExp('(^|[^\\p{L}])(' + escRe(name) + ')(?=$|[^\\p{L}])', 'giu');
      text = text.replace(re, (all, pre) => pre + capName(name));
    });
    return { text, flags, mode };
  }

  // Titoli non inglesi (wiki "Non-English Latin language capitalization"): maiuscola solo la prima parola
  // del titolo e di ogni sezione (dopo . : ? ! — ( " e " / "), il resto in minuscolo.
  // Restano come sono: sigle (DJ, R.E.M.), camelcase, numeri romani, abbreviazioni (Op., Vol., St.) e il nome dell'artista.
  // I nomi propri non si possono riconoscere: vanno controllati a mano.
  const ACRONYMS_SAFE = new Set(['DJ', 'MC', 'TV', 'USA', 'UK', 'NYC', 'CD', 'DVD', 'LP', 'EP', 'BBC', 'MTV', 'VIP', 'UFO', 'USSR', 'R&B', 'BPM', 'SOS', 'FM']);
  // la fonte scrive già "La canzone di Zaira" (minuscole vere nei titoli): le maiuscole interne sono nomi propri e restano || the source already writes real lowercase words in the titles: its inner capitals are proper names and stay
  let keepInner = false;
  function sourceSentence() {
    let lowN = 0, upN = 0;
    [D.title].concat((D.tracks || []).map((t) => t.title)).filter(Boolean).forEach((t) => {
      const L = t.replace(/[^\p{L}]/gu, '');
      if (L === L.toUpperCase() || L === L.toLowerCase() || langHint(t).en) return;
      t.split(/\s*[-–—:?!()"“”\[\]\/]\s*/).forEach((seg) => seg.split(/\s+/).slice(1).forEach((w) => { const m = w.match(/^\p{L}{5,}$/u); if (m) { if (w === w.toLowerCase()) lowN++; else if (/^\p{Lu}\p{Ll}+$/u.test(w)) upN++; } }));
    });
    return lowN >= 3 && lowN / (lowN + upN) >= 0.7;
  }
  function sentencePiece(p, isFirst, mode) {
    if (!/\p{L}/u.test(p)) return p;
    if (isCode(p)) return p;
    // articolo eliso: "L'Uomo" -> "L'uomo", "Dell'Amore" -> "Dell'amore"
    const el = p.match(/^(\p{L}{1,4}['’])(\p{L}.*)$/u);
    if (el) return (isFirst ? capFirst(el[1].toLowerCase(), 'lower') : el[1].toLowerCase()) + sentencePiece(el[2], false, mode);
    if (/^(\p{L}\.){2,}\p{L}?\.?$/u.test(p)) return mode === 'mixed' ? p : p.toUpperCase();      // R.E.M.
    if (mode === 'mixed' && /\p{Lu}/u.test(p.replace(/^['’]+/, '').slice(1))) return p;            // DJ, McCartney (non "'Ntussicatu")
    if (mode === 'mixed' && /^\p{Lu}\p{Ll}{0,3}\.$/u.test(p)) return p;                           // Op., Vol., St., Nr.
    if (mode !== 'mixed' && ACRONYMS_SAFE.has(p.toUpperCase())) return p.toUpperCase();
    if (mode === 'upper' && p.length >= 2 && ROMAN.test(p)) return p;                              // II, IV
    if (keepInner && mode === 'mixed' && /^\p{Lu}\p{Ll}{2,}$/u.test(p)) return p;
    const low = p.toLowerCase();
    return isFirst ? capFirst(low, 'lower') : low;
  }
  // nomi propri riconoscibili (titoli italiani): regioni, città, Stati, nomi di persona comuni; escluse le parole ambigue (Prato, Rosa, Marina, Pace…)
  const PROPER = {
    it: 'Abruzzo|Basilicata|Calabria|Campania|Emilia|Romagna|Emilia-Romagna|Friuli|Venezia Giulia|Friuli Venezia Giulia|Lazio|Liguria|Lombardia|Molise|Piemonte|Puglia|Sardegna|Sicilia|Toscana|Trentino|Alto Adige|Umbria|Valle d\'Aosta|Veneto|Salento|Irpinia|Cilento|Brianza|Maremma|Langhe|Barbagia|Gallura|Ciociaria|Lucania|Carnia|Italia|Europa|Africa|America|Asia|Oceania|Australia|Francia|Spagna|Germania|Inghilterra|Grecia|Turchia|Russia|Cina|Giappone|India|Brasile|Argentina|Messico|Cuba|Egitto|Marocco|Tunisia|Algeria|Libia|Albania|Portogallo|Svizzera|Austria|Belgio|Olanda|Irlanda|Scozia|Svezia|Norvegia|Finlandia|Danimarca|Islanda|Polonia|Ungheria|Romania|Bulgaria|Jugoslavia|Serbia|Croazia|Slovenia|Bosnia|Palestina|Israele|Libano|Siria|Iran|Iraq|Afghanistan|Vietnam|Corea|Cile|Bolivia|Venezuela|Colombia|Canada|Etiopia|Eritrea|Somalia|Nigeria|Senegal|Congo|Sudafrica|Kenya|Angola|Mozambico|Parigi|Londra|Berlino|Madrid|Lisbona|Vienna|Mosca|Atene|Praga|Varsavia|Budapest|Bruxelles|Amsterdam|Dublino|Stoccolma|Oslo|Copenaghen|Helsinki|Istanbul|Gerusalemme|Beirut|Damasco|Baghdad|Teheran|Cairo|Tunisi|Algeri|Pechino|Tokyo|Belgrado|Zagabria|Tirana|Bucarest|Kiev|Avana|Sarajevo|Abruzzi|Agrigento|Alessandria|Ancona|Aosta|Arezzo|Ascoli Piceno|Asti|Avellino|Bari|Barletta|Belluno|Benevento|Bergamo|Biella|Bologna|Bolzano|Brescia|Brindisi|Cagliari|Caltanissetta|Campobasso|Caserta|Catania|Catanzaro|Chieti|Como|Cosenza|Cremona|Crotone|Cuneo|Enna|Ferrara|Firenze|Foggia|Forlì|Frosinone|Genova|Gorizia|Grosseto|Imperia|Isernia|La Spezia|Lecce|Lecco|Livorno|Lucca|Macerata|Mantova|Matera|Messina|Milano|Modena|Monza|Napoli|Novara|Nuoro|Oristano|Padova|Palermo|Parma|Pavia|Perugia|Pesaro|Pescara|Piacenza|Pisa|Pistoia|Pordenone|Ragusa|Ravenna|Reggio Calabria|Reggio Emilia|Rieti|Rimini|Roma|Rovigo|Salerno|Sassari|Savona|Siena|Siracusa|Sondrio|Taranto|Teramo|Terni|Torino|Trapani|Trento|Treviso|Trieste|Udine|Varese|Venezia|Verbania|Vercelli|Verona|Vibo Valentia|Vicenza|Viterbo|Urbino|Cesena|Andria|Trani|Amalfi|Positano|Sorrento|Capri|Ischia|Procida|Lampedusa|Pantelleria|Taormina|Gela|Marsala|Caltagirone|Tevere|Arno|Adige|Piave|Etna|Vesuvio|Alpi|Appennini|Dolomiti|Gesù|Cristo|Madonna|Natale|Pasqua|Ferragosto|Giovanni|Giuseppe|Antonio|Mario|Luigi|Francesco|Angelo|Vincenzo|Pietro|Salvatore|Carlo|Franco|Domenico|Bruno|Paolo|Michele|Giorgio|Aldo|Sergio|Luciano|Roberto|Marco|Andrea|Stefano|Luca|Alessandro|Massimo|Davide|Matteo|Lorenzo|Nicola|Enrico|Alberto|Fabrizio|Claudio|Maurizio|Giacomo|Riccardo|Simone|Filippo|Emilio|Tommaso|Gianni|Peppino|Totò|Nino|Rocco|Gino|Pino|Beppe|Mimmo|Tonino|Carmine|Gennaro|Ciro|Raffaele|Gaetano|Pasquale|Sandro|Renato|Ugo|Guido|Dario|Fabio|Piero|Gigi|Lucio|Federico|Leonardo|Ettore|Achille|Umberto|Vittorio|Corrado|Arturo|Ernesto|Giuliano|Rino|Turi|Saro|Maria|Anna|Giuseppina|Angela|Giovanna|Teresa|Lucia|Carmela|Caterina|Francesca|Antonietta|Carla|Elena|Concetta|Rita|Franca|Paola|Laura|Giulia|Sara|Chiara|Martina|Valentina|Silvia|Elisa|Federica|Alessandra|Barbara|Cristina|Monica|Daniela|Roberta|Patrizia|Simona|Emma|Sofia|Alice|Beatrice|Nina|Lina|Mimì|Marisa|Luisa|Graziella|Giorgia|Ornella|Gina|Lisa|Carmen|Rosalia|Agata|Assunta|Nannina|Marianna|Giulietta|Romeo|Pinocchio|Garibaldi|Mazzini|Dante|Petrarca|Leopardi|Manzoni|Verdi|Puccini|Rossini'.split('|'),
    it2: 'Marinella|Zaira|Mediterraneo|Adriatico|Tirreno|Trastevere|Testaccio|Garbatella|Lambrate|Quarto Oggiaro|Corvetto|Porta Romana|Porta Venezia|San Siro|Posillipo|Mergellina|Scampia|Forcella|Ballarò|Mondello|Sanremo|San Remo|Riccione|Viareggio|Versilia|Portofino|Cesenatico|Jesolo|Marghera|Mestre|Murano|Burano|Stromboli|Panarea|Favignana|Gargano|Aspromonte|Cefalù|Ortigia|Lago Maggiore|Lago di Garda|Lago di Como|Tanaro|Ticino|Isonzo|Buenos Aires|Nuova York|Barcellona|Siviglia|Marsiglia|Nizza|Ginevra|Zurigo|Amburgo|Edimburgo|Città del Messico|Rio|Hiroshima|Nagasaki|Marilena|Loredana|Mariù|Rosina|Teresina|Carolina|Eleonora|Ilaria|Irene|Michela|Ivana|Milena|Pamela|Samantha|Sabrina|Tatiana|Claudia|Flavia|Fulvia|Giuditta|Ofelia|Desdemona|Beatrice|Edoardo|Manuel|Samuele|Gabriele|Daniele|Emanuele|Raffaella|Gianna|Pippo|Ulisse|Penelope|Orfeo|Euridice|Icaro|Narciso'.split('|'),
    fr: 'France|Paris|Marseille|Lyon|Toulouse|Nantes|Strasbourg|Montpellier|Bordeaux|Rennes|Toulon|Grenoble|Avignon|Nîmes|Biarritz|Brest|Saint-Tropez|Saint-Germain|Saint-Denis|Saint-Malo|Bretagne|Normandie|Provence|Alsace|Lorraine|Corse|Bourgogne|Auvergne|Camargue|Picardie|Montmartre|Montparnasse|Pigalle|Belleville|Ménilmontant|Barbès|Champs-Élysées|Notre-Dame|Garonne|Méditerranée|Atlantique|Bruxelles|Belgique|Genève|Suisse|Québec|Montréal|Canada|Acadie|Louisiane|Europe|Afrique|Amérique|Asie|Océanie|Italie|Rome|Venise|Naples|Milan|Sicile|Espagne|Madrid|Barcelone|Séville|Andalousie|Portugal|Lisbonne|Angleterre|Londres|Irlande|Dublin|Écosse|Allemagne|Berlin|Autriche|Pologne|Varsovie|Russie|Moscou|Grèce|Athènes|Turquie|Istanbul|Égypte|Le Caire|Algérie|Alger|Tunisie|Tunis|Maroc|Casablanca|Marrakech|Tanger|Sénégal|Dakar|Abidjan|Bamako|Kinshasa|Congo|Cameroun|Haïti|Guadeloupe|Martinique|Tahiti|Japon|Tokyo|Pékin|Shanghai|Inde|Vietnam|Saïgon|Brésil|Argentine|Mexique|Cuba|La Havane|Jamaïque|Californie|Hollywood|Broadway|Manhattan|Harlem|Chicago|Dieu|Jésus|Christ|Noël|Pâques|Marie|Jean|Paul|Jacques|Michel|Philippe|Nicolas|François|Françoise|Claude|Louis|Louise|Henri|Charles|Georges|Émile|Antoine|Julien|Julie|Juliette|Sophie|Camille|Isabelle|Catherine|Hélène|Nathalie|Sylvie|Monique|Brigitte|Valérie|Véronique|Céline|Mathilde|Madeleine|Manon|Lola|Lucie|Alice|Emma|Léa|Chloé|Élise|Anne|Jeanne|Suzanne|Thérèse|Gabrielle|Joséphine|Alexandre|Laurent|Marcel|Marcelle|Fernande|Germaine|Yvonne|Napoléon|Verlaine|Rimbaud|Baudelaire'.split('|'),
    es: 'España|Madrid|Barcelona|Sevilla|Granada|Valencia|Málaga|Cádiz|Córdoba|Bilbao|Zaragoza|Toledo|Salamanca|Galicia|Asturias|Andalucía|Cataluña|Euskadi|Navarra|Aragón|Canarias|Mallorca|Ibiza|Tenerife|Triana|Sacromonte|México|Guadalajara|Veracruz|Jalisco|Michoacán|Oaxaca|Tijuana|Acapulco|Monterrey|Chihuahua|Sinaloa|Durango|Zacatecas|Puebla|Yucatán|Chiapas|Tepito|Cuba|La Habana|Matanzas|Puerto Rico|San Juan|Santo Domingo|Santiago|Colombia|Bogotá|Medellín|Cali|Cartagena|Barranquilla|Venezuela|Caracas|Maracaibo|Argentina|Tucumán|Mendoza|Patagonia|Chile|Valparaíso|Perú|Cusco|Ayacucho|Bolivia|Ecuador|Guayaquil|Paraguay|Asunción|Uruguay|Montevideo|Panamá|Costa Rica|Nicaragua|Managua|Honduras|El Salvador|Guatemala|América|Europa|África|Asia|Latinoamérica|Brasil|Francia|París|Italia|Roma|Londres|Inglaterra|Alemania|Berlín|Portugal|Lisboa|Rusia|Moscú|Japón|Tokio|Marruecos|Tánger|Egipto|Jerusalén|Israel|Palestina|Amazonas|Los Andes|Mediterráneo|El Caribe|Dios|Jesús|Cristo|Jesucristo|Navidad|María|José|Juan|Pedro|Pablo|Luis|Carlos|Miguel|Manuel|Antonio|Francisco|Fernando|Rafael|Javier|Jorge|Alejandro|Diego|Andrés|Ramón|Enrique|Ricardo|Roberto|Eduardo|Alberto|Tomás|Joaquín|Sergio|Raúl|Pancho|Carmen|Lola|Ana|Isabel|Teresa|Elena|Lucía|Sofía|Carolina|Cristina|Marta|Laura|Patricia|Gabriela|Adela|Adelita|Magdalena|Guadalupe|Juana|Rosita|Macarena|Catalina|Mariana|Valentina|Camila|Julia|Bárbara|Zapata|Che Guevara|Quijote|Pachamama'.split('|'),
    pt: 'Brasil|Portugal|Lisboa|Coimbra|Braga|Alfama|Algarve|Alentejo|Açores|Tejo|Rio de Janeiro|Bahia|São Paulo|Ipanema|Copacabana|Leblon|Portela|Pernambuco|Recife|Olinda|Ceará|Maranhão|Piauí|Paraíba|Amazonas|Amazônia|Pará|Minas Gerais|Belo Horizonte|Brasília|Goiás|Paraná|Santa Catarina|Porto Alegre|Rio Grande do Sul|São Francisco|Angola|Luanda|Benguela|Moçambique|Maputo|Cabo Verde|Mindelo|Guiné|África|Europa|América|Ásia|França|Paris|Itália|Roma|Espanha|Madrid|Inglaterra|Londres|Alemanha|Berlim|Rússia|Japão|Tóquio|Índia|Argentina|Cuba|Deus|Jesus|Cristo|Iemanjá|Oxum|Ogum|Xangô|Oxalá|Oxóssi|Iansã|Maria|João|José|Antônio|António|Pedro|Paulo|Carlos|Luiz|Luís|Francisco|Chico|Manuel|Miguel|Fernando|Ricardo|Roberto|Eduardo|Rafael|Tiago|Joana|Ana|Isabel|Teresa|Helena|Luíza|Carolina|Gabriela|Januária|Iracema|Conceição|Severina|Bárbara|Jorge|Zumbi'.split('|'),
    nl: 'Nederland|Holland|Amsterdam|Rotterdam|Den Haag|Scheveningen|Utrecht|Eindhoven|Groningen|Maastricht|Nijmegen|Arnhem|Haarlem|Delft|Breda|Tilburg|Brabant|Limburg|Friesland|Zeeland|Texel|België|Vlaanderen|Antwerpen|Brussel|Gent|Brugge|Leuven|Oostende|Duitsland|Berlijn|Parijs|Frankrijk|Londen|Engeland|Spanje|Italië|Rome|Europa|Afrika|Amerika|Azië|Rusland|Moskou|Suriname|Paramaribo|Curaçao|Aruba|Indonesië|Jezus|Sinterklaas|Kerstmis|Johanna|Annie|Willem|Hendrik|Maria|Marie|Pieter'.split('|'),
    de: 'Deutschland|Berlin|Hamburg|München|Köln|Frankfurt|Leipzig|Dresden|Düsseldorf|Stuttgart|Kreuzberg|Österreich|Wien|Salzburg|Schweiz|Zürich|Basel|Europa|Afrika|Amerika|Asien|Italien|Rom|Venedig|Spanien|Frankreich|Paris|London|England|Russland|Moskau|Prag|Tokio|Japan|China|Gott|Jesus|Weihnachten|Maria|Anna|Peter|Hans|Lili Marleen'.split('|'),
    all: 'Café del Mar|Cafe del Mar|New York|Los Angeles|San Francisco|San Diego|Santa Monica|Santa Fe|Buenos Aires|Rio de Janeiro|Hong Kong|Tel Aviv|Las Vegas|New Orleans|Berlin|Tokyo|Istanbul|Madrid|Barcelona|Amsterdam|Chicago|Detroit|Memphis|Manhattan|Brooklyn|Harlem|Hollywood|Broadway|California|Texas|Miami|Boston|Philadelphia|Kingston|Jamaica|Cuba|Casablanca|Marrakech|Dakar|Congo|Angola|Vietnam|Shanghai|Bangkok|Ibiza|Kinshasa|Lagos|Kyoto|Osaka|Hiroshima|Nagasaki|Sarajevo|Budapest|Bahia|Copacabana|Ipanema|Caracas|Bogotá|Montevideo|Babylon|Zanzibar'.split('|')
  };
  const PROPER_RE = {};
  // paese del disco -> lingua dei nomi, per i titoli "non inglesi" senza lingua precisa || country of the record -> language of the names
  const NAME_LANG = [[/\b(Italy|San Marino)\b/, 'it'], [/\b(France|Belgium|Switzerland|Canada|Senegal|Haiti)\b/, 'fr'], [/\b(Spain|Mexico|Argentina|Chile|Colombia|Peru|Venezuela|Uruguay|Cuba|Ecuador|Bolivia|Paraguay|Puerto Rico|Dominican Republic|Guatemala|Costa Rica|Panama)\b/, 'es'], [/\b(Brazil|Portugal|Angola|Mozambique|Cape Verde)\b/, 'pt'], [/\bNetherlands\b/, 'nl']];
  function properNouns(text, lang) {
    // elenco della lingua del titolo, o del paese del disco per i titoli "non inglesi"
    const key = PROPER[lang] && lang !== 'all' ? lang : (['tr', 'id', 'tl', 'ru'].includes(lang) ? 'all' : (NAME_LANG.find(([re]) => re.test(D.country || '')) || [0, 'all'])[1]);
    if (!PROPER_RE[key]) {
      const list = (key === 'all' ? PROPER.all : PROPER[key].concat(key === 'it' ? PROPER.it2 : [], PROPER.all)).sort((a, b) => b.length - a.length);
      PROPER_RE[key] = { re: new RegExp('(^|[^\\p{L}])(' + list.map(escRe).join('|') + ')(?=$|[^\\p{L}])', 'giu'), map: new Map(list.map((n) => [n.toLowerCase(), n])) };
    }
    const P = PROPER_RE[key];
    text = text.replace(P.re, (all, pre, name) => pre + (P.map.get(name.toLowerCase()) || name));
    // santi: "santa chiara" -> "Santa Chiara" quando il nome è riconosciuto
    if (key === 'it') text = text.replace(/(^|[^\p{L}])(san|santa|santo|santi|sant['’])(\s*)(?=\p{Lu})/gu, (all, pre, s, sp) => pre + s.charAt(0).toUpperCase() + s.slice(1) + sp);
    // "santa maría", "são joão", "saint-jean"; fiumi col nome di una parola comune: "il Po", "la Seine" || rivers named like a common word
    if (key === 'es') text = text.replace(/(^|[^\p{L}])(san|santa|santo)(\s+)(?=\p{Lu})/gu, (all, pre, s, sp) => pre + s.charAt(0).toUpperCase() + s.slice(1) + sp);
    if (key === 'pt') text = text.replace(/(^|[^\p{L}])(são|santa|santo)(\s+)(?=\p{Lu})/gu, (all, pre, s, sp) => pre + s.charAt(0).toUpperCase() + s.slice(1) + sp);
    if (key === 'fr') text = text.replace(/(^|[^\p{L}])(sainte?)([\s-]+)(\p{L})/gu, (all, pre, s, sp, c) => (sp === '-' || /\p{Lu}/u.test(c) ? pre + s.charAt(0).toUpperCase() + s.slice(1) + sp + c.toUpperCase() : all)).replace(/(^|\s)(la|en) seine(?=$|[^\p{L}])/giu, '$1$2 Seine');
    if (key === 'it') text = text.replace(/(^|\s)(il|del|dal|sul|nel|al) po(?=$|[^\p{L}'’])/giu, '$1$2 Po');
    return text;
  }
  function capSentence(str, protect, lang) {
    const src = str || '';
    const letters = src.replace(/[^\p{L}]/gu, '');
    const mode = !letters ? 'mixed' : letters === letters.toUpperCase() ? 'upper' : letters === letters.toLowerCase() ? 'lower' : 'mixed';
    // francese: dopo " : ", " ! ", " ? " con lo spazio prima si continua in minuscolo ("Oxygène : la magie de la musique")
    // ": ? !" dividono le sezioni solo se seguiti da spazio o a fine titolo ("Hör!-spiel" resta una parola)
    const SPLIT = lang === 'fr' ? /(\s*[—()"“”\[\]]\s*|(?<=[^\s:?!])[:?!](?:\s+|$)|\.\s+|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/ : /(\s*[—()"“”\[\]]\s*|\s*[:?!](?:\s+|$)|\.\s+|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/;
    const parts = src.split(SPLIT);
    let text = parts.map((seg, i) => {
      if (i % 2) return seg;
      let first = true;
      return seg.split(/(\s+)/).map((tok, ti, toks) => {
        if (!/[\p{L}\p{N}]/u.test(tok)) return tok;
        const m = tok.match(/^([^\p{L}\p{N}'’]*)(.*?)([^\p{L}\p{N}'’.&]*)$/u);
        if (/^[IVX]$/.test(m[2]) && !first && mode !== 'lower' && !toks.slice(ti + 1).some((x) => /[\p{L}\p{N}]/u.test(x))) return tok; // "Studio I": numero romano in fondo || Roman numeral at the end
        if (/\d/.test(m[2]) && m[2].includes('-') && !/^\d+-\d+$/.test(m[2])) { first = false; return tok; }
        const out = m[2].split('-').map((p, k) => sentencePiece(p, first && k === 0, mode)).join('-');
        first = false;
        return m[1] + out + m[3];
      }).join('');
    }).join('');
    text = properNouns(text, lang);
    (protect || []).forEach((name) => {
      if (!name || name.length < 3 || isVarious(name)) return;
      const re = new RegExp('(^|[^\\p{L}])(' + escRe(name) + ')(?=$|[^\\p{L}])', 'giu');
      text = text.replace(re, (all, pre) => pre + capName(name));
    });
    // olandese: "IJ" è una lettera sola; "'s"/"'t" iniziali restano minuscoli e si alza la parola dopo
    if (lang === 'nl') {
      text = text.replace(/(^|[^\p{L}])Ij(?=\p{L})/gu, '$1IJ');
      text = text.replace(/^(['’])([st])\s+(\p{L})/iu, (all, ap, l, c) => ap + l.toLowerCase() + ' ' + c.toUpperCase());
    }
    return text;
  }

  // nomi di artisti in caratteri latini: regole inglesi (wiki §1, §3.5), tranne le grafie volute (tutto minuscolo, tutto maiuscolo, camelCase); "The" resta maiuscolo dentro un nome
  function capName(name) {
    const n = String(name || '');
    if (!/\p{L}/u.test(n) || /\[Artist\d+/i.test(n) || /(?!\p{Script=Latin})\p{L}/u.test(n)) return n;
    const L = n.replace(/[^\p{L}]/gu, '');
    if (L === L.toLowerCase() || L === L.toUpperCase()) return n;
    const out = capEN(n, []).text.split(/(\s+)/);
    const src = n.split(/(\s+)/);
    // "The" maiuscolo solo a inizio nome o dopo "and"/"&" ("Nick Cave and The Bad Seeds", non "Sounds of The Suburbs")
    return out.map((w, i) => (src[i] === 'The' && (i === 0 || /^(and|&|und|et|y)$|,$/i.test(src[i - 2] || '')) ? 'The' : /^['’]?N['’]?$/.test(src[i] || '') ? src[i] : w)).join(''); // "Guns N' Roses"
  }
  // tedesco (wiki "Non-English capitalization" §5.5): maiuscola alla prima parola di ogni sezione e ai sostantivi riconoscibili (dopo articoli, possessivi, "'s", aggettivi in -isch; suffissi -ung, -heit…); il resto come sulla fonte
  const DE_ART = new Set("der die das den dem des ein eine einen einem einer eines mein meine meinen meinem meiner dein deine deinen deinem sein seine seinen seinem ihr ihre ihren ihrem unser unsere unseren euer eure kein keine keinen keinem jeder jede jedes jeden dieser diese dieses diesen alle zum zur im am vom beim ins de dat en up'n".split(' '));
  const DE_NOUN = /\p{L}{2,}(ung|heit|keit|schaft|tion|tät|nis|tum|ling|lein|ismus)(en|e|s|se)?$/u;
  // parole tedesche che non sono sostantivi: su una fonte con ogni parola maiuscola si abbassano solo queste, le altre restano || German words that are not nouns: when the source capitalizes every word only these are lowered
  const DE_SMALL = new Set("und oder aber doch nicht ist sind war waren bin bist hat habe haben hast hatte wird werden wurde kann kannst können muss musst müssen will willst wollen soll sollst sollen darf mag möchte ich du er sie es wir ihr mich dich sich uns euch mir dir ihm ihnen wer was wie wo wann warum wenn weil dass daß ob als nach auf aus bei mit von vor zu zwischen über unter durch für gegen ohne um bis seit hinter neben an ab hier da dort dann nun jetzt immer nie nur noch schon sehr so auch mehr heute gestern wieder danach davor allein zusammen gibt geht gehen kommt komm kommen lass lasst sag sagt mach macht machen steht stehen lebt liebt tanzt weiß bleibt bleib".split(' '));
  // sostantivi comuni, anche quando la fonte li scrive minuscoli || common nouns, even when the source writes them in lowercase
  const DE_NOUNS = new Set('lied lieder musik himmel sonne mond stern sterne feuer wasser straße stadt haus häuser tür fenster herz auge augen träume traum tod krieg frieden freiheit welt zeit nacht nächte tag tage wald meer berg wind regen schnee eis licht schatten mann frau kind kinder mutter vater bruder schwester könig königin engel teufel gott seele blut hand hände kopf mund wort worte stimme klang ton maschine auto zug bahn autobahn garten blume blumen baum bäume vogel vögel hund katze sommer winter frühling herbst morgenrot abend heimat'.split(' '));
  function capGerman(str, protect) {
    const src = str || '';
    const words = src.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w));
    const letters = src.replace(/[^\p{L}]/gu, '');
    // fonte tutta maiuscola/minuscola o con ogni parola maiuscola ("Es Ist Ein Schnee Gefallen"): si riparte dal minuscolo
    const titled = words.length >= 3 && words.every((w) => /^[^\p{L}]*\p{Lu}/u.test(w));
    const reset = letters === letters.toUpperCase() || titled;
    const parts = src.split(/(\s*[—()"“”\[\]]\s*|\s*[:?!](?:\s+|$)|\.\s+|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/);
    const up1 = (w) => w.replace(/\p{L}/u, (c) => c.toUpperCase());
    let text = parts.map((seg, i) => {
      if (i % 2) return seg;
      const toks = seg.split(/(\s+)/);
      const ws = toks.map((t, k) => (/\p{L}/u.test(t) ? k : -1)).filter((k) => k >= 0);
      const bare = (k) => (k == null ? '' : toks[k].replace(/[^\p{L}']/gu, '').toLowerCase());
      return toks.map((t, k) => {
        const j = ws.indexOf(k);
        if (j < 0) return t;
        let w = t;
        if (reset && !/^(\p{L}\.){2,}/u.test(w) && !ACRONYMS_SAFE.has(w.toUpperCase())) w = w.toLowerCase();
        if (j === 0) return up1(w);
        const pv = bare(ws[j - 1]), nx = bare(ws[j + 1]);
        const b = bare(k);
        if (DE_ART.has(b)) return w;
        if (titled) {
          // "Eine Kleine Nachtmusik": aggettivo tra l'articolo e il sostantivo || adjective between the article and the noun
          const part = (x) => /^ge\p{L}{3,}(?:t|en)$/u.test(x) && /(?:^|\s)(?:ist|sind|war|waren|bin|bist|hat|habe|haben|hast|wird|wurde)(?=\s)/i.test(seg); // "ist ... gefallen"
          const plainNoun = nx && !DE_ART.has(nx) && !DE_SMALL.has(nx) && !(part(nx) && k === ws[ws.length - 2]);
          if (DE_SMALL.has(b) || (DE_ART.has(pv) && plainNoun && /(?:e|en|er|es|em)$/.test(b) && !DE_NOUN.test(b))) return w;
          if ((part(b) && !nx) || /^(?:ich|du|er|wir|ihr|man)$/.test(pv)) return w; // participio in fondo; verbo dopo il pronome || participle at the end; verb after the pronoun
          return up1(w);
        }
        // dopo un articolo/possessivo: sostantivo, salvo che dopo venga un altro articolo (allora è un verbo: "de hät en Thaler")
        if (DE_ART.has(pv) && (!DE_ART.has(nx) || /[,;.]$/.test(t))) return up1(w);
        if (/'s$/.test(pv) || /isch(e|en|er|es|em)?$/.test(pv)) return up1(w);
        if (DE_NOUN.test(b) || DE_NOUNS.has(b)) return up1(w);
        return w;
      }).join('');
    }).join('');
    text = properNouns(text, 'de');
    (protect || []).forEach((name) => {
      if (!name || name.length < 3 || isVarious(name)) return;
      text = text.replace(new RegExp('(^|[^\\p{L}])(' + escRe(name) + ')(?=$|[^\\p{L}])', 'giu'), (all, pre) => pre + capName(name));
    });
    return text;
  }

  // Lingua stimata dall'insieme di titolo + tracce (parole frequenti di ogni lingua)
  const LANG_WORDS = {
    en: 'the and of you your my me i in on to is it its love be all for with this that we are not what when dont cant im night day time from at by an so up out down baby girl heart man world one get go got just like let make never now oh way will been was were have has do yes into over as no he she they our his her but or if off only more how why who there here back again keep eyes long see gonna wanna gotta die everybody everybodys nobody somebody feel need want know say take give tell think look find good new old little big life home light dream lost mind free away high run dance music sky blue black fire two three four five six seven eight nine ten intro outro interlude reprise part theme song extra radio edit mix version',
    it: 'il lo la le gli i di del della dello dei delle degli che e è non per una un uno con ma mi ti si sei sono nel nella al alla ai come cosa quando tu io noi mio mia tuo tua ancora notte cuore vita sempre più perché se questa questo in',
    es: 'el los las del de que y en un una por con para mi tu te no es amor corazón noche vida como pero más sin yo soy eres está la',
    fr: 'le les des du de et est un une pour avec dans sur je tu il nous vous mon ma mes ton ta pas qui que au aux amour nuit cest jai ne la',
    de: 'der die das und ist ich du nicht ein eine mit von zu im auf für dem den wir sie es liebe nacht auch in',
    pt: 'o os as do da dos das que e um uma não em no na com por para meu minha você amor coração eu de',
    nl: 'de het een en van ik je niet op met voor zijn wat jij mijn in is',
    tr: 've ile bir bu ne için gibi çok sen ben benim senin seni beni aşk gece gün yok var mı mi değil ki ya ama gel git iyi kötü sevgili yar yarim güzel gönül dünya sevda kız olmaz',
    id: 'yang dan di ke dari aku kau kamu cinta untuk dengan tak tidak ini itu ada kita hati malam',
    tl: 'ang ng sa mga ko mo ikaw ako kita hindi pag-ibig mahal puso gabi'
  };
  // altre parole comuni nei titoli: con poche tracce bastano a capire la lingua, titolo per titolo || more common title words: with few tracks they are enough to tell the language, title by title
  const MORE_WORDS = {
    de: 'klein kleine kleiner kleines licht hier morgen dag wir war sein mein dein himmel sonne mond sterne feuer wasser straße stadt haus tür fenster herz augen träume traum leben tod krieg frieden freiheit welt zeit lied tanz tanzen musik nach reise danach wieder immer nie alles nichts jetzt heute gestern',
    en: 'come fine boat nights light lights dark darkness black white blue green golden silver deep river rain storm thunder fire ice snow sun moon star stars sky earth world dream dreams dreaming dreamer sleep morning evening midnight sunrise sunset summer spring autumn road street city town home house room door window wall bridge train drive driving ride riding running walk walking dance dancing dancer song songs sound sounds rhythm groove beats soul body mind hands eye face head blood bone skin kiss touch feel feeling feelings loving lover lovers friend friends people children child boys girls woman women lady king queen devil ghost ghosts shadow shadows mirror memory memories truth lies lost found broken break breaking fall falling rise rising burn burning shine shining fly flying free freedom wild crazy mad bad good better best new old young first second third ending beginning stop wait waiting stay leave leaving gone going coming comes always forever away closer behind beyond between through without within inside outside around across along another every everything everybody nothing something someone nobody somebody together tonight today tomorrow yesterday believe know think thinking tell talk talking speak hear heard look looking watch watching find give bring hold holding lose losing fight fighting kill killing living life dead death dying alive power strange stranger sweet little short high hot cold warm hard soft easy slow fast quiet loud empty true same beautiful pretty ugly happy sad sorry thank thanks please hello goodbye farewell welcome money work working play playing journey travel island mountain valley forest tree trees flower flowers garden fields ocean beach wave waves stone stones steel gold glass bird birds dog dogs cats horse wolf snake fish would could should might must need want wants wont didnt doesnt isnt youre theyre thats whats theres ive lets him them their these those which while where than too very much many some any enough really maybe perhaps because before after until since during against both each few other own such about coffee water game games number nine seven eight five ten',
    it: 'te tè me no come fine male pace due sole mare cielo terra luna stella stelle vento pioggia neve fuoco acqua fiume montagna montagne strada strade città casa porta finestra mattina mattino giorno giorni sera sere notti domani ieri oggi estate inverno primavera autunno amore amori amare amica amiche amico amici donna donne uomo uomini bambino bambini bambina ragazzo ragazzi ragazza ragazze mamma papà figlio figli figlia fratello sorella padre madre angelo angeli diavolo dio mano mani occhi occhio bocca testa sangue corpo anima pelle bacio baci baciami voce voci parole parola canzone canzoni musica danza ballo ballare balla sogno sogni sognare sognando dormire morte morire morto vivere viva nascere guerra libertà libero libera verità bugia bugie silenzio rumore ombra ombre luce luci buio nero nera bianco bianca rosso rossa azzurro azzurra verde giallo piccolo piccola bello bella bellissima brutto nuovo nuova vecchio vecchia prima ultimo ultima soli tutto tutti tutta tutte niente nulla qualcosa qualcuno nessuno ogni altro altra senza dopo mai forse così bene quale quanto quanta dove qui qua dentro fuori sopra sotto poi però anche proprio quasi siamo siete hanno abbiamo ero eri sarà sarò voglio vuoi vuole posso puoi può fai fatto dimmi dici detto vado vai andare andiamo vieni venire torna tornare torno resta restare lascia lasciami guarda guardami senti sentire sento ascolta penso pensare credo amo noi voi loro lei lui questi quello quella quel quei quelli dal dalla dalle dai sul sulla sulle sui col ad ed mille treno mondo tempo viaggio viaggi giù stai sta cera perduto perduta persa lontano lontana vicino insieme triste dolce amaro addio ciao buongiorno buonanotte grazie scusa storia storie ricordi ricordo ricordati paura rabbia follia festa domenica lunedì sabato gennaio febbraio marzo aprile maggio giugno luglio settembre ottobre novembre dicembre gli lettera nostro nostra nostri suo sua rosa piazza chitarra',
    es: 'me no a sin digas sol aquí allí ahora siempre nunca jamás nada todo todos toda todas alguien nadie algo quiero quieres quiere puedo puede tengo tienes tiene voy vas vamos ven dame dime digas dices dile mira mírame escucha corazones ojos boca mano manos sangre cuerpo alma piel beso besos bésame voz palabra palabras canción canciones cantar cantando baile bailar baila bailando sueño sueños soñar dormir muerte morir muerto vivir guerra paz libertad verdad mentira mentiras silencio sombra sombras luz oscuridad negro negra blanco blanca rojo roja azul verde amarillo pequeño pequeña bonito bonita linda lindo nuevo nueva viejo vieja primero primera último última cielo mar tierra luna estrella estrellas viento lluvia nieve fuego agua río montaña calle ciudad casa puerta ventana mañana día días noches tarde ayer hoy verano invierno otoño mujer mujeres hombre hombres niño niña niños muchacho muchacha amigo amiga amigos madre padre hijo hija hermano hermana reina ángel diablo dios santo porque cuando cuándo cómo dónde donde quién quien qué mí tú él ella ellos nosotros usted este esta esto ese esa eso aquel aquella mis tus sus nuestro nuestra muy mucho mucha poco después antes hasta desde entre hacia sobre otra otro vez estoy estás está están somos eres hay había volver vuelve vuelvo adiós hola gracias perdón feliz triste loco loca locura fiesta domingo sábado mundo tiempo viaje lejos cerca juntos perdido perdida olvidar olvido recuerdo recuerdos miedo llorar llorona lágrimas enero febrero unos unas aunque mío mía',
    fr: 'me on si ciel terre lune étoile étoiles vent pluie neige feu eau rivière montagne rue ville maison porte fenêtre matin soir jour jours nuits demain hier aujourdhui été hiver printemps automne amours aimer aime taime homme hommes femme femmes enfant enfants garçon fille filles ami amis amie mère père fils frère soeur sœur roi reine ange anges diable dieu mains yeux oeil œil bouche tête sang corps âme peau baiser baisers voix mot mots chanson chansons chanter chante danse danser rêve rêves rêver dormir mort mourir vivre vivant guerre paix liberté vérité mensonge bruit ombre ombres lumière noir noire blanc blanche rouge bleu bleue vert verte jaune petite petit beau belle nouveau nouvelle vieux vieille premier première dernier dernière seul seule tout tous toute toutes rien quelque personne chaque autre autres sans après avant jamais toujours ainsi bien quand où comment pourquoi parce dedans dehors contre vers aussi presque mais sommes êtes ont avons avez était étais sera veux veut peux peut faire fait vais allons viens venir reviens revenir reste rester laisse laissez regarde écoute crois ça cette cet ces leur leurs notre votre elle elles ils moi toi lui monde temps voyage vie loin près ensemble heureux heureuse triste doux douce adieu bonjour bonsoir merci histoire histoires souvenir souvenirs peur folie fête dimanche lundi samedi janvier février avril mai juin juillet août septembre octobre décembre cœur coeur fou folle lettre',
    pt: 'me no a não sim você vocês nós eles elas ele ela isso isto aquele aquela esse essa meus minhas teu tua seu sua nosso nossa sem pra pro quando onde quem qual porque muito muita pouco tudo nada todo todos alguém ninguém sempre nunca já agora aqui hoje ontem amanhã manhã noite noites dia dias tarde céu mar terra lua estrela estrelas vento chuva neve fogo água rio montanha rua cidade casa porta janela verão inverno primavera outono mulher mulheres homem homens menino menina criança moça rapaz amigo amiga mãe pai filho filha irmão rei rainha anjo diabo deus mão mãos olhos olhar boca cabeça sangue corpo alma pele beijo beijos voz palavra palavras canção cantar canta samba dança dançar sonho sonhos sonhar morte morrer viver guerra paz liberdade verdade mentira silêncio sombra luz escuridão preto preta branco branca vermelho azul verde amarelo pequeno pequena bonito bonita lindo linda novo velho velha primeiro último só sozinho saudade saudades tristeza alegria felicidade feliz mundo tempo viagem longe perto juntos perdido adeus olá obrigado história lembrança medo loucura festa domingo sábado vou vem vamos quero quer pode fazer faz diz dizer volta voltar fica ficar deixa sou és está estou foi às aos nos nas pelo pela barquinho águas garota chega março',
    nl: 'me wij hij zij ons onze deze dit dat die als maar ook nog geen wel naar uit bij door tot zonder tussen onder achter alles niets iets iemand niemand altijd nooit weer daar waar wie waarom hoe dag dagen morgen avond zon maan ster sterren lucht vuur regen regent wind straat stad huis deur raam zomer lente herfst vrouw vrouwen kinderen jongen meisje vriend vrienden moeder vader zoon dochter broer koning koningin duivel ogen mond hoofd bloed lichaam ziel huid kus woord woorden lied liedje liedjes muziek dans dansen droom dromen slapen leven sterven oorlog vrede vrijheid waarheid stilte licht donker zwart wit rood blauw groen geel groot kleine mooi mooie nieuw nieuwe oud oude eerste laatste alleen samen liefde lief verliefd wereld tijd reis dichtbij gelukkig beetje bent heb hebt heeft hebben gaat gaan kom komt komen blijf'
  };
  const LANG_SETS = Object.fromEntries(Object.entries(LANG_WORDS).map(([k, v]) => [k, new Set((v + ' ' + (MORE_WORDS[k] || '')).split(' '))]));
  const LANG_NAME = { en: 'inglese', it: 'italiano', es: 'spagnolo', fr: 'francese', de: 'tedesco', pt: 'portoghese', nl: 'olandese', ru: 'russo', tr: 'turco', id: 'indonesiano', tl: 'filippino', zz: 'scrittura non latina', xx: 'non inglese' };
  // nomi delle lingue per il campo "Languages" di Rym (elenco ISO 639-1 in inglese)
  const RYM_LANG = { en: 'English', it: 'Italian', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', nl: 'Dutch', ru: 'Russian', tr: 'Turkish', id: 'Indonesian', tl: 'Tagalog' };
  // scritture: cirillico = regole russe; scritture senza maiuscole (o non coperte dalla wiki) = non toccare
  function scriptOf(text) {
    if (/\p{Script=Cyrillic}/u.test(text)) return 'ru';
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Greek}\p{Script=Georgian}\p{Script=Armenian}\p{Script=Ethiopic}]/u.test(text)) return 'zz';
    return null;
  }
  // lingua per il campo Languages a partire dalla scrittura
  function scriptLang(text) {
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'Japanese';
    if (/\p{Script=Hangul}/u.test(text)) return 'Korean';
    if (/\p{Script=Han}/u.test(text)) return 'Chinese';
    if (/\p{Script=Arabic}/u.test(text)) return 'Arabic';
    if (/\p{Script=Hebrew}/u.test(text)) return 'Hebrew';
    if (/\p{Script=Thai}/u.test(text)) return 'Thai';
    if (/\p{Script=Greek}/u.test(text)) return 'Greek, Modern';
    if (/\p{Script=Devanagari}/u.test(text)) return 'Hindi';
    return '';
  }

  // Riserva quando non ci sono parole frequenti: nei titoli italiani/spagnoli/portoghesi e nei dialetti
  // (siciliano, napoletano: -u) quasi tutte le parole finiscono in a/i/o/u, in quelli inglesi quasi mai.
  // Le parole inglesi comuni ("you") non contano. Restituisce 'xx' (non inglese), 'en' o 'unknown'.
  function vowelGuess(text, hi, lo) {
    const words = (text || '').toLowerCase().replace(/[’']/g, '').split(/[^\p{L}]+/u).filter((w) => w.length >= 3 && !LANG_SETS.en.has(w));
    if (words.length < 2) return 'unknown';
    const r = words.filter((w) => /[aiouàòìùú]$/.test(w)).length / words.length;
    return r >= hi ? 'xx' : r <= lo ? 'en' : 'unknown';
  }

  // lingua solo se ci sono indizi forti (scrittura, lettere tipiche, almeno 2 parole riconosciute)
  // parole per la lingua: senza sigle puntate ("N.W.O." non è "o" portoghese)
  const langWords = (text) => (text || '').toLowerCase().replace(/(?:\p{L}\.){2,}\p{L}?\.?/gu, ' ').replace(/[’]/g, "'").replace(/(^|\s)(o|n)'(?=\s|$)|'n'/g, ' ').replace(/'/g, '').split(/[^\p{L}]+/u).filter(Boolean);
  // "L'amour", "dell'inverno": conta anche la parola dopo l'articolo || the word after the article counts too
  const elided = (text) => [...String(text || '').toLowerCase().replace(/[’]/g, "'").matchAll(/(?:^|[^\p{L}'])(?:l|d|dell|all|nell|sull|dall|un|quest|qu|j|n|c|s|m|t)'(\p{L}{3,})/gu)].map((m) => m[1]);
  // un solo indizio nel titolo ("Il Sole", "Night Drive"): parole solo inglesi e parole di altre lingue || a single hint in the title: English-only words and words of other languages
  function langHint(text) {
    const non = {};
    let en = 0;
    langWords(text).concat(elided(text)).forEach((w) => {
      const L = Object.keys(LANG_SETS).filter((k) => LANG_SETS[k].has(w));
      if (L.length === 1 && L[0] === 'en') en++;
      else if (L.length && !L.includes('en')) L.forEach((k) => { non[k] = (non[k] || 0) + 1 / L.length; });
    });
    return { en, non };
  }
  // parole che da sole bastano, anche su un disco in un'altra lingua || words that are enough by themselves
  const SURE_WORDS = { it: 'il gli della dello delle degli nella nello nelle negli sulla sulle perché senza è così più', es: 'y muy aquí corazón canción siempre mañana estoy', fr: 'avec dans une où cœur toujours jamais', pt: 'não uma você saudade coração às', nl: 'het een niet' };
  const SURE_SETS = Object.fromEntries(Object.entries(SURE_WORDS).map(([k, v]) => [k, new Set(v.split(' '))]));
  function sureLang(text, H) {
    if (H.en) return '';
    const w = langWords(text);
    if (w.length < 2) return '';
    const hit = Object.keys(SURE_SETS).filter((k) => w.some((x) => SURE_SETS[k].has(x)));
    return hit.length === 1 ? hit[0] : '';
  }
  // lettere tedesche: ß, ä, oppure ö/ü con gruppi tedeschi (sch, ei, ie…), e niente lettere di altre lingue (il turco ha ö/ü)
  const germanLetters = (t) => (/[ßä]/i.test(t || '') || (/[öü]/i.test(t || '') && /sch|ch|ei|ie|tz|pf|ck/i.test(t || ''))) && !/[ğışåøæőűéèêàâçñõã]/i.test(t || '');
  function detectLangStrong(text) {
    const scr = scriptOf(text || '');
    if (scr) return scr;
    if (/[ğış]|İ/u.test(text || '')) return 'tr';
    if (germanLetters(text)) return 'de';
    const words = langWords(text).concat(elided(text));
    const known = words.filter((w) => Object.keys(LANG_SETS).some((k) => LANG_SETS[k].has(w))).length;
    return known >= 2 ? detectLang(text, true) : 'unknown';
  }

  function detectLang(text, perTitle) {
    const scr = scriptOf(text || '');
    if (scr) return scr;
    // lettere tipiche del turco
    if (/[ğış]|İ/u.test(text || '')) return 'tr';
    if (germanLetters(text)) return 'de';
    const score = {};
    let hits = 0; // parole riconosciute in almeno una lista
    Object.keys(LANG_SETS).forEach((k) => { score[k] = 0; });
    // via le contrazioni inglesi ("o'", "'n'"), le sigle e le lettere singole
    langWords(text).concat(elided(text)).forEach((w) => {
      const langs = Object.keys(LANG_SETS).filter((k) => LANG_SETS[k].has(w));
      if (langs.length) hits++;
      langs.forEach((k) => { score[k] += 1 / langs.length; });
    });
    // in un singolo titolo una sola parola non basta ("Original Sin": "sin" è anche spagnolo)
    if (perTitle && hits < 2) return vowelGuess(text, 0.6, 0.2);
    const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
    const clear = ranked[0][1] >= 1 && !(ranked[1][1] > 0 && ranked[0][1] < 1.5 * ranked[1][1]); // non troppo incerto
    if (clear) return ranked[0][0];
    // indizi deboli ma tutti dalla stessa parte: solo parole di lingue non inglesi ("la", "del") -> non inglese
    const other = Object.keys(score).filter((k) => k !== 'en').reduce((a, k) => a + score[k], 0);
    if (score.en === 0 && other >= 0.5) return 'xx';
    if (other === 0 && score.en >= 0.5) return 'en';
    return perTitle ? vowelGuess(text, 0.6, 0.2) : vowelGuess(text, 0.5, 0.25);
  }

  // Posizioni delle tracce nello standard Rym (solo numeri o lato+numero):
  //  - punto finale e prefisso del supporto: "1." -> "1", "CD.1" -> "1", "DVD 3" -> "3", "CD.7a" -> "7a"
  //  - più dischi: "1-1", "CD2-03", "2.4" -> "1.1", "2.3", "2.4" (un solo disco: "1-5" -> "5")
  //  - supporti diversi (CD + DVD): una riga senza numero "CD" / "DVD" prima delle rispettive tracce,
  //    numerazione a due livelli 1.x / 2.x
  //  - lati: "A01" -> "A1"; lati non standard ("AA", "AA1", "BB") -> A, B, C... in ordine
  //  - un solo brano sul lato: "A1" -> "A"
  //  - numeri: "01" -> "1"
  let sidesGuessed = false, lettersRenumbered = false;
  const MEDIA_LABEL = { cd: 'CD', dvd: 'DVD', bluray: 'Blu-ray', bd: 'Blu-ray', sacd: 'SACD', vhs: 'VHS' };
  // supporti con i lati: "LP1-A1, LP1-B1, LP2-A1" -> A1, B1, C1 (doppio vinile: lati A-B-C-D); con un CD o un 7" insieme ogni supporto ha la sua riga e la sua numerazione (wiki "Standards for track listings")
  // media with sides: "LP1-A1, LP1-B1, LP2-A1" -> A1, B1, C1 (double vinyl: sides A-B-C-D); with a CD or a 7" in the set each medium has its own line and numbering
  function sidedMedia(tracks) {
    const SIDE = /^([A-Z]{1,2})(\d*[a-z]?)$/;
    const kinds = [...new Set(tracks.map((t) => t.sided).filter(Boolean))];
    kinds.forEach((k) => {
      const list = tracks.filter((t) => t.sided === k), nos = [...new Set(list.map((t) => t.sidedNo))];
      if (nos.length < 2) return;
      const lettersOf = (n) => [...new Set(list.filter((t) => t.sidedNo === n).map((t) => (t.pos.match(SIDE) || [])[1]))];
      const all = nos.flatMap(lettersOf);
      if (new Set(all).size === all.length) return; // i lati continuano già (A, B, C, D) || the sides already go on
      const map = new Map();
      list.forEach((t) => { const m = t.pos.match(SIDE), key = m && t.sidedNo + m[1]; if (key && !map.has(key)) map.set(key, sideLetter(map.size)); });
      list.forEach((t) => { const m = t.pos.match(SIDE); if (m) t.pos = map.get(t.sidedNo + m[1]) + m[2]; });
    });
    // vinile o cassetta senza prefisso insieme a un CD/DVD ("A1, B1, CD-1") || vinyl or tape without a prefix next to a CD/DVD
    const optical = tracks.some((t) => t.media || t.mediaHint);
    const plain = tracks.filter((t) => !t.sided && !t.media && !t.mediaHint && !t.disc && SIDE.test(t.pos || ''));
    if ((optical || kinds.length) && plain.length && (D.formatsAll || []).length >= 2) {
      const f = (D.formatsAll || []).find((x) => SIDED_FMT.test(x.name || ''));
      const size = f && (f.descriptions || []).find((x) => /^(?:LP|(?:7|10|12)")$/.test(x));
      const label = f ? (/^(vinyl|lathe|flexi|shellac|acetate)/i.test(f.name) ? size || 'Vinyl' : f.name) : '';
      if (label && !kinds.includes(label)) plain.forEach((t) => { t.sided = label; });
    }
    const n = new Set(tracks.map((t) => t.sided).filter(Boolean)).size;
    if (n >= 2 || (n && optical)) tracks.forEach((t) => { if (t.sided) t.media = t.sided; });
  }
  function normPositions(rows) {
    const tracks = rows.filter((t) => !t.header);
    const discRe = /^(?:disc|disk)?\s*(\d+)\s*[-–.]\s*0*(\d+)([a-z]?)$/i;
    const sideRe = /^([A-Z])(\1*)\s*0*(\d*)((?:[a-z]|\.\d+|\.[a-z])?)$/; // "A", "AA2", "A01", "A1a"

    // 0) numeri romani come posizioni ("i", "ii", "IV") su CD e formati senza lati -> 1, 2, 4
    const romanVal = (r) => { const v = { i: 1, v: 5, x: 10, l: 50 }; let n = 0; const a = r.toLowerCase(); for (let k = 0; k < a.length; k++) { const c = v[a[k]], d = v[a[k + 1]] || 0; n += c < d ? -c : c; } return n; };
    const posList = tracks.map((t) => (t.pos || '').trim().replace(/\.$/, '')).filter(Boolean);
    const allRoman = posList.length >= 2 && posList.every((p) => /^(x{0,3}(ix|iv|v?i{0,3})|X{0,3}(IX|IV|V?I{0,3}))$/.test(p) && p);
    const sided = isVinyl() || /cassette/i.test(D.formatName || '');
    if (allRoman && (!sided || posList.some((p) => /^[ivx]+$/.test(p) || p.length > 1 && !/^(.)\1*$/.test(p)))) {
      tracks.forEach((t) => { const p = (t.pos || '').trim().replace(/\.$/, ''); if (p) t.pos = String(romanVal(p)); });
    }

    // 1) punto finale e prefisso del supporto
    tracks.forEach((t) => {
      let p = (t.pos || '').trim().replace(/\.$/, '');
      const m = p.match(/^(cd|dvd|blu-?ray|bd|sacd|vhs)\s*[.:\-]?\s*(\d.*)$/i);
      if (m) { t.media = MEDIA_LABEL[m[1].toLowerCase().replace('-', '')]; p = m[2]; }
      // "LP-A1", "LP2-B1", '7"-A', "MC A1": prefisso di un supporto con i lati || prefix of a medium with sides
      const am = !m && p.match(/^(?:\d\s*x\s*)?(LP|MLP|EP|(?:7|10|12)(?:"|''|”|\s?inch)|Vinyl|VINYL|MC|K7|Cassette|Cass|Tape)\s*(\d{0,2})\s*[-.:\s]\s*([A-Z]{1,2}\s*\d*[a-z]?)$/);
      if (am) { t.sided = /^(MC|K7|Cass|Tape)/.test(am[1]) ? 'Cassette' : /^\d/.test(am[1]) ? am[1].match(/^\d+/)[0] + '"' : /^V/i.test(am[1]) ? 'Vinyl' : am[1]; t.sidedNo = am[2] || '1'; p = am[3].replace(/\s+/g, ''); }
      t.pos = p;
    });
    sidedMedia(tracks);
    // 1b) lettere finali come tracce normali ("A1a, A1b, A2" -> "A1, A2, A3"; "1a, 1b, 2" -> "1, 2, 3"); non con intestazioni (indici) né solchi paralleli
    if (!rows.some((r) => r.header) && tracks.some((t) => /^([A-Z]?)\d+[a-z]$/.test(t.pos)) && tracks.every((t) => /^([A-Z]?)\d*[a-z]?$/.test(t.pos))) {
      const cnt = {};
      tracks.forEach((t) => { const L = (t.pos.match(/^[A-Z]?/) || [''])[0]; cnt[L] = (cnt[L] || 0) + 1; t.pos = L + cnt[L]; });
      lettersRenumbered = true;
    }
    // 1c) vinile con posizioni solo numeriche (errore della fonte): tracce divise a metà per lato, A/B/C/D… per più dischi
    sidesGuessed = false;
    // lati dati dalle intestazioni ("This Side", "Side Two") o scritti nelle posizioni ("This 1", "That 2"): diventano A1, A2, B1...
    if (SIDED_FMT.test(D.formatName || '')) {
      const wp = tracks.map((t) => (t.pos || '').match(/^(\p{L}{3,})(?:\s+side)?\s*[-.]?\s*(\d*)$/iu));
      const words = [...new Set(wp.map((m) => (m ? m[1].toLowerCase() : '')))];
      if (tracks.length >= 2 && wp.every(Boolean) && words.length >= 2) tracks.forEach((t, i) => { t.sideHint = words.indexOf(wp[i][1].toLowerCase()) + 1; t.pos = '1'; });
      if (tracks.length >= 2 && tracks.every((t) => t.sideHint && /^\d+$/.test(t.pos) && !t.disc && !t.media) && new Set(tracks.map((t) => t.sideHint)).size >= 2) {
        const cnt = {}, ord = [...new Set(tracks.map((t) => t.sideHint))];
        tracks.forEach((t) => { cnt[t.sideHint] = (cnt[t.sideHint] || 0) + 1; t.pos = sideLetter(ord.indexOf(t.sideHint)) + cnt[t.sideHint]; });
      }
    }
    if (isVinyl() && !rows.some((r) => r.header) && tracks.length >= 2 && tracks.every((t) => /^\d+$/.test(t.pos) && !t.disc && !t.media)) {
      const discsN = Math.max(1, +(((D.formatsAll || []).find((f) => /vinyl|shellac|lathe/i.test(f.name)) || {}).qty) || 1);
      const sides = Math.min(2 * discsN, tracks.length);
      const baseN = Math.floor(tracks.length / sides), extra = tracks.length % sides;
      let k = 0;
      for (let si = 0; si < sides; si++) {
        const size = baseN + (si < extra ? 1 : 0);
        for (let j = 1; j <= size; j++) tracks[k++].pos = sideLetter(si) + j;
      }
      sidesGuessed = extra > 0 ? 'odd' : true;
    }

    // 2) numero di disco ("1-3", "2.10")
    tracks.forEach((t) => {
      const m = t.pos.match(discRe);
      if (m) { t.disc = +m[1]; t.pos = m[2] + m[3]; }
      // supporto e numero di disco dalle intestazioni Discogs ("CD 2", "DVD")
      if (!t.media && t.mediaHint) t.media = MEDIA_LABEL[String(t.mediaHint).toLowerCase().replace('-', '')] || '';
      if (!t.disc && t.discHint) t.disc = +t.discHint;
    });

    // 3) lati del vinile/cassetta
    const sideAll = new Set(); // tracce coi lati già sistemati || tracks whose sides are done
    // ogni supporto ha i suoi lati (LP + 7") || each medium has its own sides (LP + 7")
    [''].concat([...new Set(tracks.map((t) => (t.sided && t.media === t.sided ? t.media : '')).filter(Boolean))]).forEach((group) => {
    const ofGroup = tracks.filter((t) => (group ? t.media === group && t.sided : !t.media));
    const side = new Map(); // traccia -> { s: lato, n: numero, r: resto }
    // solchi paralleli (AA1, AB1…): posizioni lasciate come sono
    const parallel = ofGroup.some((t) => /^([A-Z])(?!\1)[A-Z]\d/.test((t.pos || '').trim()));
    ofGroup.forEach((t) => {
      if (t.disc || parallel) return;
      const m = t.pos.match(sideRe);
      if (!m) return;
      side.set(t, { s: (m[1] + m[2]).toUpperCase(), n: m[3], r: m[4] });
    });
    // Lettera ripetuta senza numero ("BB", "BBB") quando il lato esiste già: è la traccia 2, 3… di quel lato
    // (A, B, BB -> A, B1, B2). Eccezione: "A" + "AA" senza lato B è un singolo double A-side, AA è il retro (-> B).
    const singles = new Set([...side.values()].filter((v) => v.s.length === 1).map((v) => v.s));
    side.forEach((v) => {
      const X = v.s[0];
      if (v.s.length > 1 && !v.n && !v.r && singles.has(X) && (X !== 'A' || singles.has('B'))) { v.n = String(v.s.length); v.s = X; }
    });
    const order = [];
    side.forEach((v) => { if (!order.includes(v.s)) order.push(v.s); });
    const remap = order.some((x) => x.length > 1); // "AA" & co. rimasti: rinomina tutti i lati in ordine
    const letter = {};
    order.forEach((x, i) => { letter[x] = remap && order.length <= 26 ? sideLetter(i) : x; });
    const perSide = {};
    side.forEach((v) => { perSide[v.s] = (perSide[v.s] || 0) + 1; });
    // su un lato con più tracce, quella senza numero è la prima ("B" -> "B1")
    side.forEach((v) => { if (perSide[v.s] > 1 && !v.n && !v.r) v.n = '1'; });
    side.forEach((v, t) => {
      const L = letter[v.s];
      t.pos = perSide[v.s] === 1 && !v.r ? L : L + (v.n ? String(+v.n) : '') + v.r;
    });
    side.forEach((v, t) => sideAll.add(t));
    });

    // 4) zeri iniziali
    tracks.forEach((t) => { if (!sideAll.has(t) && /^0+\d/.test(t.pos)) t.pos = t.pos.replace(/^0+(?=\d)/, ''); });

    // 5) numerazione finale e righe dei supporti
    let media = [...new Set(tracks.map((t) => t.media).filter(Boolean))];
    // un solo supporto con prefisso ("DVD1") e altre tracce senza: queste sono del supporto principale (es. CD)
    const baseLabel = MEDIA_LABEL[(D.formatName || '').toLowerCase().replace('-', '')];
    if (media.length === 1 && baseLabel && baseLabel !== media[0] && tracks.some((t) => !t.media)) {
      for (const t of tracks) { if (t.media) break; t.media = baseLabel; }
      media = [...new Set(tracks.map((t) => t.media).filter(Boolean))];
    }
    if (media.length >= 2) {
      // tracce senza prefisso: stesso supporto della traccia precedente
      let cur = media[0];
      tracks.forEach((t) => { if (t.media) cur = t.media; else t.media = cur; });
      const discsOf = {};
      tracks.forEach((t) => { (discsOf[t.media] = discsOf[t.media] || new Set()).add(t.disc || 1); });
      const units = [];
      tracks.forEach((t) => { t.unit = t.media + '#' + (t.disc || 1); if (!units.includes(t.unit)) units.push(t.unit); });
      // con un vinile o una cassetta ogni supporto tiene la sua numerazione (A1, B1 / 1, 2); solo CD e DVD: 1.1, 2.1 || with a vinyl or a tape each medium keeps its own numbering
      const own = tracks.some((t) => t.sided);
      const discTitle = (x) => { const y = String(x || '').replace(/^(?:cd|dvd|blu-?ray|bd|sacd|disc|disk|vhs)\b\s*[-.:#]?\s*\d*\s*[-.:–]?\s*/i, '').replace(/^["“(\[](.*)["”)\]]$/, '$1').trim(); return /^(?:pal|ntsc|region\b.*|bonus(?: cd| dvd| disc)?|audio|video|mono|stereo)?$/i.test(y) ? '' : y; };
      const out = [];
      let curMedia = null, trailingHeads = 0;
      rows.forEach((r) => {
        if (r.header) {
          // 'CD 1: Rosso', 'DVD "Concerto"': resta il titolo del disco, il supporto ha la sua riga || the disc title stays, the medium has its own line
          if (r.mediaHeading) { r.title = discTitle(r.title); if (!r.title) return; }
          out.push(r); trailingHeads++; return;
        }
        if (r.media !== curMedia) {
          curMedia = r.media;
          out.splice(out.length - trailingHeads, 0, { pos: '', title: r.media, dur: '', header: true, mediaRow: true });
        }
        if (!own) r.pos = (units.indexOf(r.unit) + 1) + '.' + r.pos;
        else if (!r.sided && discsOf[r.media].size > 1) r.pos = (r.disc || 1) + '.' + r.pos;
        out.push(r); trailingHeads = 0;
      });
      return out;
    }
    const discs = new Set(tracks.filter((t) => t.disc).map((t) => t.disc));
    tracks.forEach((t) => { if (t.disc && discs.size > 1) t.pos = t.disc + '.' + t.pos; });
    return rows;
  }

  // Attributi di performance: restituisce { attrs: [[id, nome, motivo]], additional, warn }
  function perfAttrs(T, type) {
    const tracks = T.tracks.filter((t) => !t.header);
    const n = tracks.length;
    const title = D.title || '';
    const styles = (D.styles || []).concat(D.genres || []).map((s) => s.toLowerCase());
    const desc = mainDesc();
    const notes = D.notes || '';
    const out = [], warn = [];
    let liveHint = '';
    const share = (re) => (n ? tracks.filter((t) => re.test(t.title)).length / n : 0);
    const pct = (x) => Math.round(x * 100) + '% tracce';
    // singoli: conta il brano principale, cioè quello col titolo della release (se no il primo)
    const baseT = (x) => (x || '').replace(/(\s*[(\[][^)\]]*[)\]])+\s*$/, '').trim().toLowerCase();
    const focal = n ? (tracks.find((t) => baseT(t.plain || t.title) === baseT(title)) || tracks[0]).title : '';
    const isSingle = type === 'i';

    // Contenuti "Additional release"
    const shares = ADDITIONAL.map(([re, id, name]) => [id, name, isSingle ? (re.test(focal) ? 1 : 0) : share(re)]);
    if (/\binstrumentals\b/i.test(title)) shares.find((s) => s[0] === 127)[2] = 1;      // "The Instrumentals"
    if (styles.includes('interview')) shares.find((s) => s[0] === 14)[2] = 1;
    if (desc.includes('Sampler') && !D.various) shares.push([132, 'Sampler', 1]);    // non per i sampler V/A di etichetta
    // demo promozionale (es. demo metal su cassetta/CD-R): "Demo" nel testo del formato o nel titolo
    const promoDemo = (D.formatTexts || []).some((x) => /^\s*(demo|promo(tional)? demo)\s*$/i.test(x)) ||
      /(^|[\s(\[:-])(demo( tape| cassette| cd-?r?)?|rehearsal( tape)?|promo tape)(\s+'?((19|20)\d\d|\d\d))?\s*[)\]]?\s*$/i.test(title);
    if (promoDemo) shares.push([18, 'Promotional demo', 1]);
    const union = isSingle ? (shares.some((s) => s[2] > 0) ? 1 : 0)
      : (n ? tracks.filter((t) => ADDITIONAL.some(([re]) => re.test(t.title))).length / n : 0);
    let addl = shares.filter((s) => s[2] > 0.5);
    if (!addl.length && union > 0.5) addl = shares.filter((s) => s[2] >= 0.2);
    addl.forEach(([id, name, sh]) => out.push([id, name, sh >= 1 ? 'intera release' : pct(sh)]));

    // Live (o Live sessions se già rilevate sopra)
    const liveShare = isSingle ? (isLiveTitle(focal) ? 1 : 0) : (n ? tracks.filter((t) => isLiveTitle(t.title)).length / n : 0);
    const liveTitle = isLiveTitle(title);
    const liveNotes = /recorded live\b|live recording/i.test(notes) && !/live (in|at) (the )?studio|live in studio/i.test(notes);
    // Live solo con più del 50% delle tracce; titolo o note da soli = da verificare (wiki "Release attributes" §1.2.3)
    if (!out.some((a) => a[0] === 131) && liveShare <= 0.5 && (liveTitle || liveNotes)) liveHint = liveTitle ? say('titolo', 'title') : say('note della release', 'release notes');
    if (!out.some((a) => a[0] === 131) && liveShare > 0.5) {
      out.push([5, 'Live', pct(liveShare)]);
      warn.push('Live: per Rym solo se registrato davanti a un pubblico vero; le sessioni in studio/radio vanno in "Live sessions".');
    }

    // Remixes: singoli -> solo se il brano principale è un remix
    // remix: parole nel titolo, "(Nome Mix)", crediti Remix sulle tracce, titolo della release "… Remixes"
    // versioni dell'artista stesso (Dub, Club, Vocal, "Sadomasy Mix"…) non sono remix: serve un remixer diverso
    const NOT_REMIX = /^(original|radio|extended|album|single|club|main|instrumental|vocal|dub|vip|dj|short|full|long|edit|clean|explicit|dirty|stereo|mono|acapp?ella|a capp?ella|alternate|alternative|alt|bonus|demo|live|acoustic|piano|beats|tool|reprise|7"?|10"?|12"?|lp)\b/i;
    const ownKeys = [D.artist, D.artistSearch].concat((D.artistsList || []).map((a) => a.name)).filter(Boolean).map(nameKey);
    const isOwn = (who) => { const k = nameKey(who.replace(/['’]s$/i, '')); return !k || ownKeys.some((o) => o === k || (o.length >= 4 && k.includes(o))); };
    const isRemix = (t) => {
      // parole fuse che finiscono in "mix" ("Bizzaremix", "Viamix"): versioni remix
      if (/(?:^|[^\p{L}])\p{L}{3,}(?:re)?mix(?:es)?(?=$|[^\p{L}])/iu.test(t.title || '') && !/(?:^|[^\p{L}])(megamix|premix|minimix)/i.test(t.title || '')) return true;
      const groups = [...(t.title || '').matchAll(/[(\[]([^()\[\]]+)[)\]]/g)].map((m) => m[1].trim());
      if (!groups.length) return PERF.remix.test(t.title || '');
      return groups.some((inner) => {
        if (PERF.remix.test(inner)) { const who = inner.replace(/\s*\b(remix(ed)?|rmx|re-?mix|rework(ed)?|re-?edit)\b.*$/i, '').trim(); return !who || !isOwn(who); }
        const m = inner.match(/^(.+?)['’]?s?\s+mix$/i);
        return !!m && !NOT_REMIX.test(m[1].trim()) && !isOwn(m[1].trim());
      });
    };
    const rc = (D.creditList || []).filter((c) => /\bremix/i.test(c.role || '') && !isOwn(c.name || ''));
    const byCredit = new Set();
    rc.forEach((c) => {
      if (!c.tracks) { tracks.forEach((t) => byCredit.add(t)); return; }
      const key = (p) => String(p || '').trim().toUpperCase().replace(/\.$/, '');
      const idx = (p) => tracks.findIndex((t) => key(t.orig || t.pos) === key(p));
      c.tracks.split(/\s*,\s*/).forEach((part) => {
        const r = part.split(/\s+to\s+/i), a = idx(r[0]), b = r.length > 1 ? idx(r[1]) : a;
        if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) byCredit.add(tracks[i]);
      });
    });
    const remixed = (t) => isRemix(t) || byCredit.has(t);
    const focalT = n ? (tracks.find((t) => t.title === focal) || tracks[0]) : null;
    let remixShare = isSingle ? (focalT && remixed(focalT) ? 1 : 0) : (n ? tracks.filter(remixed).length / n : 0);
    // titolo della release con "(Remix)", "(Remixes)", "Remixed", "(The Mixes)": tutta la release
    if (/\b(the\s+)?remix(es|ed)\b|\bremix\s+ep\b|\brmxs\b|[(\[]\s*(remix|the\s+mixes|mixes)\s*[)\]]|\bthe\s+mixes\b/i.test(title)) remixShare = 1;
    if (remixShare > 0.5) out.push([24, 'Remixes', isSingle ? 'brano principale remix' : pct(remixShare)]);

    // Selector Comp: compilation V/A non mixata, con un compilatore accreditato
    if ((D.various || releaseMode().byCompiler) && (D.compiledBy || releaseMode().byCompiler) && !desc.includes('Mixed')) {
      out.push([10, 'Selector Comp', 'compilatore accreditato']);
      warn.push('Selector Comp: aggiungi il compilatore nei crediti (ruolo "compiler").');
    }

    // Archival: registrato almeno 10 anni prima dell'uscita (anno nelle note: "Recorded ... 1972")
    const recYears = [...notes.matchAll(/recorded[^.\n]{0,80}?\b(19\d\d|20\d\d)\b/gi)].map((m) => +m[1]);
    const reissue = desc.includes('Reissue') || desc.includes('Repress') || /originally released/i.test(notes); // ristampa: non è archival
    if (recYears.length && D.year && !reissue && !['c', 'b'].includes(type)) {
      const rec = Math.min(...recYears);
      if (+D.year - rec >= 10) out.push([7, 'Archival', 'registrato nel ' + rec + ', uscito nel ' + D.year]);
    }

    // Creative Commons
    if (D.cc || /creative\s*commons|creativecommons\.org|\bcc[\s-]by\b/i.test(notes)) out.push([78, 'Creative Commons', 'licenza indicata']);

    // Colonne sonore (stili Discogs / tag Bandcamp)
    const st = (s) => styles.some((x) => x === s || (s.length > 4 && x.includes(s))); // "ost" solo esatto (non "post-punk")
    const text = (title + ' ' + notes).toLowerCase();
    if (st('score') || st('film score')) out.push([53, 'Film Score', 'stile "Score"']);
    else if (st('soundtrack') || st('ost') || st('video game music') || st('vgm')) {
      if (st('video game') || st('vgm') || /video\s*game|game soundtrack/.test(text)) out.push([56, 'Video Game Soundtrack', 'colonna sonora di videogioco']);
      else if (/\b(tv|television|series)\b/.test(text)) out.push([55, 'Television Soundtrack', 'colonna sonora TV']);
      else out.push([54, 'Motion Picture Soundtrack', 'stile "Soundtrack"']);
    }
    if (st('musical')) out.push([57, 'Cast Recording', 'stile "Musical"']);
    if (out.some((a) => [53, 54, 55, 56, 57].includes(a[0]))) warn.push('Colonna sonora: verifica il tipo (film, TV, videogioco, cast) e il "file under" (compositori o V/A).');

    // "Songs inspired by...": musica scritta dopo il film
    if (/songs?\s+(from\s+and\s+)?inspired\s+by|music\s+(from\s+and\s+)?inspired\s+by/i.test(text)) out.push([69, 'Songs "Inspired By..."', say('titolo/note', 'title/notes')]);
    // AI-generated: solo se dichiarato esplicitamente (wiki "AI-generated music")
    if (/\bai[- ]generated\b|\bgenerated (with|by|using) (ai|suno|udio)\b|\bmade (with|using) (suno|udio)\b|\b(suno|udio)\s+(ai|v?\d)/i.test(notes)) {
      out.push([133, 'AI-generated', say('dichiarato nelle note', 'stated in the notes')]);
      warn.push(say('AI-generated: la wiki richiede prove precise (dichiarazione, etichetta della piattaforma o rilevatore ≥93%). Verifica prima di inviare.',
        'AI-generated: the wiki asks for clear evidence (statement, platform label or a detector at 93% or higher). Check it before submitting.'));
    }
    if (promoDemo) warn.push(say('Promotional demo: è una demo preparata per cercare un contratto (o una demo metal). Se sono demo uscite dopo l\'album, usa "Demo recordings".',
      'Promotional demo: a demo made to get a record deal (or a metal demo). If they are demos released after the album, use "Demo recordings".'));

    const additional = addl.length > 0;
    if (additional) warn.push('Contenuti da "Additional release" (' + addl.map((a) => a[1]).join(', ') + '): per Rym va in quella sezione. Verifica.');
    if (out.length && (desc.includes('Reissue') || desc.includes('Repress'))) warn.push('Gli attributi di performance si impostano solo sulla primary issue.');
    return { attrs: out, additional, warn, liveHint };
  }

  // Modalità di capitalizzazione per la release corrente (stato della spunta)
  // Lingua della release: voto a maggioranza dei titoli riconoscibili (inglese contro non inglese);
  // con meno di 3 voti o in parità decide l'insieme delle parole.
  // lingua del disco e se è sicura: almeno 3 titoli riconosciuti per quella lingua o indizi forti
  function releaseLangInfo() {
    const lang = releaseLang0();
    const titles = [D.title].concat((D.tracks || []).map((t) => t.title)).filter(Boolean);
    const per = titles.map((t) => detectLang(t, true));
    const n = per.includes(lang) ? per.filter((l) => l === lang || (l === 'xx' && lang !== 'en')).length : 0;
    const strong = titles.filter((t) => detectLangStrong(t) === lang).length;
    return { lang, sure: !['unknown', 'xx'].includes(lang) && (n >= 3 || strong >= 2) };
  }
  function releaseLang0() {
    const titles = [D.title].concat((D.tracks || []).map((t) => t.title)).filter(Boolean);
    const votes = {};
    titles.forEach((t) => { const l = detectLang(t, true); if (l !== 'unknown') votes[l] = (votes[l] || 0) + 1; });
    const en = votes.en || 0;
    const nonEn = Object.keys(votes).filter((k) => k !== 'en');
    const nonEnTotal = nonEn.reduce((a, k) => a + votes[k], 0);
    if (en + nonEnTotal < 3) return detectLang(titles.join(' ')); // troppo pochi voti
    if (en > nonEnTotal) return 'en';
    if (nonEnTotal > en) {
      const named = nonEn.filter((k) => k !== 'xx').sort((a, b) => votes[b] - votes[a]);
      return named.length ? named[0] : 'xx';
    }
    return detectLang(titles.join(' '));
  }

  function capsState(which) {
    const L = releaseLangInfo();
    const sel = which === 'tracks' ? capsTracks : capsTitle;
    const titles = [D.title].concat((D.tracks || []).filter((t) => t.title).map((t) => t.title));
    const base = { lang: L.lang, sure: L.sure, sel, proof: titles.map((t) => ({ t, l: detectLang(t, true), h: langHint(t) })) };
    if (sel === 'keep') return Object.assign(base, { english: false, auto: false, hold: 'keep' });
    if (sel === 'en') return Object.assign(base, { english: true, auto: false, hold: null });
    if (sel === 'other') return Object.assign(base, { english: false, auto: false, hold: null });
    if (D.classical) return Object.assign(base, { english: false, auto: true, hold: 'classical' });
    return Object.assign(base, { english: L.lang === 'en' || L.lang === 'unknown', auto: true, hold: null });
  }
  // Modalità per un singolo titolo: 'en' (inglese), 'sent' (solo iniziale), 'keep' (non toccare).
  // In automatico decide titolo per titolo (dischi con brani in più lingue); senza indizi vale la lingua della release.
  function capsModeFor(str, C) {
    const scr = scriptOf(str || '');
    if (scr === 'zz') return { m: 'keep' };
    if (scr === 'ru') return { m: 'sent', lang: 'ru' };
    if (!C.auto && C.english) return { m: 'en' };
    if (!C.auto) {
      // "Altra lingua": tedesco con i sostantivi maiuscoli, le altre solo iniziale
      const lo = detectLangStrong(str) !== 'unknown' ? detectLang(str, true) : C.lang;
      if (lo === 'de' || (lo !== 'en' && C.lang === 'de')) return { m: 'de' };
      if (TITLE_LANGS[lo]) return { m: 'title', lang: lo };
      return { m: 'sent', lang: ['en', 'unknown'].includes(lo) ? (['en', 'unknown'].includes(C.lang) ? '' : C.lang) : lo };
    }
    let lt = detectLang(str, true);
    if (lt === 'unknown' || (C.sure && detectLangStrong(str) === 'unknown')) {
      // un solo indizio: vale se è netto, se è inglese, o se altri titoli del disco sono in quella lingua; se no decide la lingua del disco
      // a single hint: it counts when clear-cut, when English, or when other titles of the record are in that language; otherwise the language of the record decides
      const H = langHint(str), sure = sureLang(str, H), non = Object.keys(H.non);
      const proof = (k) => (C.proof || []).reduce((a, x) => a + (x.t === str || x.h.en ? 0 : x.l === k ? 1 : (x.h.non[k] || 0) >= 0.5 ? 0.5 : 0), 0);
      const best = H.en || (C.sure && C.lang === 'en') ? null : non.map((k) => [k, proof(k), H.non[k]]).filter((x) => x[1] >= 1).sort((a, b) => b[1] - a[1] || b[2] - a[2])[0];
      if (sure) lt = sure;
      else if (H.en && !non.length && vowelGuess(str, 0.6, 0.2) !== 'xx') lt = 'en';
      else if (best) lt = best[0];
      // il disco intero vale solo se è sicuro, altrimenti "Perturbation Theory" diventerebbe portoghese || the whole record counts only when sure
      else if (C.sure || lt === 'unknown') lt = C.lang;
    }
    // titolo "non inglese" senza lingua precisa: vale la lingua del disco (francese, olandese…)
    if (lt === 'xx' && C.lang && !['en', 'unknown', 'xx'].includes(C.lang)) lt = C.lang;
    if (TITLE_LANGS[lt]) return { m: 'title', lang: lt };
    // tedesco: sostantivi maiuscoli (wiki §5.5)
    if (lt === 'de') return { m: 'de' };
    if (lt === 'zz') return { m: 'keep' };
    return lt === 'en' || lt === 'unknown' ? { m: 'en' } : { m: 'sent', lang: lt };
  }

  // Vinili: Rym vuole il minutaggio solo se è stampato sul disco/copertina. Lo decide chi carica con la spunta
  // "Importa minutaggio" (di base tolta), visibile solo per i vinili.
  const isVinyl = () => /^(vinyl|lathe cut|flexi-disc|shellac|acetate)$/i.test(D.formatName || '');
  // durate: la regola "solo se stampate" vale per tutti i formati analogici, anche cassette e nastri
  const isAnalog = () => isVinyl() || SIDED_FMT.test(D.formatName || '');
  // le note Discogs dicono che le durate non sono stampate (o sono state misurate)
  const NOT_PRINTED = /(track\s*)?(durations?|timings?|times|running\s+times?|lengths?)\s+(are\s+|were\s+)?not\s+(printed|listed|stated|given|shown|indicated)|(durations?|timings?|times)\s+(were\s+|are\s+)?(taken|timed|measured|calculated)\s+(from|with|by|on)/i;
  const durNotPrinted = () => NOT_PRINTED.test(D.notes || '');

  // Testo secondo la wiki "Text formatting"
  function normText(s0) {
    let x = String(s0 || '');
    x = x.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '');                                   // zero-width
    x = x.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' '); // full-width
    x = x.replace(/[\u{1D400}-\u{1D7FF}]/gu, (c) => c.normalize('NFKC'));                          // 𝐁𝐨𝐥𝐝 → Bold
    x = x.replace(/(\p{L})(\p{M}{3,})/gu, (all, l, marks) => l + marks.slice(0, 1));                // zalgo
    x = x.replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"');
    x = x.replace(/\s[–—]\s/g, ' - ').replace(/[–—]/g, '-');
    x = x.replace(/\{([^}]*)\}/g, '($1)').replace(/[<⟨〈]([^>⟩〉]*)[>⟩〉]/g, '($1)');
    // le quadre restano solo per il testo editoriale in minuscolo ("[bonus track]", "[untitled]")
    x = x.replace(/\[([^\]]*)\]/g, (all, inner) => (/^[a-z0-9 .,'#&-]+$/.test(inner) && /[a-z]/.test(inner) ? all : '(' + inner + ')'));
    x = x.replace(/\|/g, '/');
    // "Vol.1" -> "Vol. 1" (anche Pt., No., Op., Nr., Ch., Bk., Mvt.)
    x = x.replace(/\b(Vol|Pt|No|Op|Nr|Ch|Bk|Mvt)\.(?=\d)/gi, '$1. ');
    // "RMX"/"Rmx" -> "Remix" (richiesta dell'utente)
    x = x.replace(/\b(rmx|rmxd)\b/gi, (m) => (/d$/i.test(m) ? 'Remixed' : 'Remix'));
    // barra: sempre con gli spazi ("Intro/Song" → "Intro / Song"), non nei numeri (24/7) e in "AC/DC", "w/"
    x = x.replace(/\s*\/\s*/g, (m, off, all) => {
      const l = (all.slice(0, off).match(/[^\s\/(\["]*$/) || [''])[0], r = (all.slice(off + m.length).match(/^[^\s\/)\]"]*/) || [''])[0];
      if (!/[\p{L}\p{N}.!?')]$/u.test(l) || !/^[\p{L}\p{N}'(]/u.test(r)) return m;
      if (/\d$/.test(l) && /^\d/.test(r)) return m;
      if (/^(ac\/dc|w\/.*|b\/w|c\/w|c\/o|n\/a|v\/a|s\/t|and\/or)$/i.test(l + '/' + r)) return m;
      return ' / ';
    });
    return x.replace(/\s{2,}/g, ' ').trim();
  }

  // Come archiviare la release (wiki "Add a release"): V/A con 5+ artisti, split con 2-4 (file under a ciascuno),
  // collaborazione per "A & B"; "feat."/"with" nell'artista della release = crediti, non file under
  // ---- classica (wiki "Classical music") ----
  // crediti di composizione: vanno sulle opere, mai nei crediti della release
  const COMPOSE_ROLE = /^(composed|composer|music by|written[- ]by|lyrics by|libretto|arranged by|arranger|words by|text by|orchestrated by|transcribed by)/i;
  const COMPOSER_ONLY = /^(composed|composer|music by|written[- ]by)/i;
  // ruoli che non sono esecuzione (tecnici, grafica, note…)
  const NONPERF_ROLE = /engineer|produc|design|art direction|artwork|photo|liner|notes|master|mix|record|edit|lacquer|cover|layout|supervis|translat|illustr|compil|executive|a&r|manage|copyright|lyrics|libretto|composed|composer|written|arrang|music by|text by|words by|transcri|orchestrat|booklet|paint|graphic|typograph|cut by|transfer|restor|technician|assistant|coordinat|consultant|research|publish|sleeve|logo|concept|tape op|balance|programm|liaison|commission|dedicat|sponsor|copy|presenter|other/i;
  const ORCH_NAME = /orchest|philharmoni|symphon|sinfoni|filarm|camerata|staatskapelle|gewandhaus/i;
  const CHOIR_NAME = /choir|\bchor\b|chorus|\bcoro\b|chœur|choeur|voices|singers|cantores|schola|chorale|kantorei/i;
  const ENS_NAME = /ensemble|quartet|quartett|quatuor|cuarteto|quartetto|kwartet|\btrio\b|quintet|sextet|septet|octet|consort|players|collegium|\bduo\b|akademie|academy|soloists/i;
  const rolesOf = (c) => String(c.role || '').split(/,\s*(?![^\[]*\])/).map((r) => r.trim()).filter(Boolean);
  const fold = (x) => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // ordine della wiki: orchestra, coro/ensemble, direttore, solisti
  function perfRank(name, roles) {
    const r = roles.join(' ');
    if (/orchestra/i.test(r) || ORCH_NAME.test(name)) return 0;
    if (/choir|chorus|ensemble|strings|quartet/i.test(r) || CHOIR_NAME.test(name) || ENS_NAME.test(name)) return 1;
    if (/conductor|directed|chorus ?master|choirmaster/i.test(r)) return 2;
    return 3;
  }
  // tracce di un credito ("1 to 5", "A1, B2", vuoto = tutte) -> indici delle righe; null se non si capisce
  function pickRows(spec, T) {
    const rows = T.tracks.filter((t) => !t.header);
    if (!String(spec || '').trim()) return rows.map((t, i) => i);
    const key = (p) => String(p || '').trim().toUpperCase().replace(/\.$/, '');
    const idx = new Map();
    rows.forEach((t, i) => { if (!idx.has(key(t.orig))) idx.set(key(t.orig), i); });
    const out = new Set();
    for (const part of String(spec).split(/\s*[,&]\s*/).filter(Boolean)) {
      let r = part.split(/\s+to\s+/i);
      if (r.length === 1 && !idx.has(key(part)) && /[-–]/.test(part)) r = part.split(/\s*[-–]\s*/);
      const a = idx.get(key(r[0])), b = r.length > 1 ? idx.get(key(r[r.length - 1])) : a;
      if (a == null || b == null) return null;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
    }
    return [...out];
  }
  // quota della release: per durata se tutte le tracce l'hanno, altrimenti per numero di tracce
  function shareOf(list, T) {
    const rows = T.tracks.filter((t) => !t.header);
    if (!list || !rows.length) return null;
    const secs = rows.map((t) => durSec(t.dur));
    if (secs.every((x) => x > 0)) return list.reduce((a, i) => a + secs[i], 0) / secs.reduce((a, b) => a + b, 0);
    return list.length / rows.length;
  }
  // interpreti e compositori per "File under", nome accreditato (wiki "Classical music" §2.2, §2.3, §2.6)
  function classicalPlan(T) {
    const comps = new Map(), perfs = new Map();
    const add = (map, name, spec, roles) => {
      const k = norm(name);
      if (!k) return;
      if (!map.has(k)) map.set(k, { name, roles: [], rows: new Set(), unknown: false, order: map.size });
      const x = map.get(k);
      (roles || []).forEach((r) => { if (!x.roles.includes(r)) x.roles.push(r); });
      const list = pickRows(spec, T);
      if (list) list.forEach((i) => x.rows.add(i)); else x.unknown = true;
    };
    (D.creditList || []).forEach((c) => {
      const roles = rolesOf(c);
      if (roles.some((r) => COMPOSER_ONLY.test(r))) add(comps, c.name, c.tracks);
      const pr = roles.filter((r) => !NONPERF_ROLE.test(r));
      if (pr.length) add(perfs, c.name, c.tracks, pr);
    });
    // artisti in copertina: compositori ("Compositore - Interpreti") o interpreti; chi compone e suona resta interprete
    const list = (D.artistsList || []).filter((a) => !a.various && !isVarious(a.name));
    const cover = [];
    list.forEach((a, i) => {
      const k = norm(a.name);
      const plays = perfs.has(k);
      const writes = comps.has(k) || (!plays && i < list.length - 1 && /^[-–:]$/.test((a.join || '').trim()));
      if (writes && !comps.has(k)) add(comps, a.name, '');
      if (!writes || plays) {
        if (!perfs.has(k)) add(perfs, a.name, '', []);
        cover.push(a);
      }
    });
    const sh = (x) => (x.unknown ? null : shareOf([...x.rows], T));
    const big = (x) => x.share == null || x.share >= 0.25;
    const composers = [...comps.values()].map((x) => ({ name: x.name, share: sh(x), rows: x.rows }));
    const coverIdx = (n) => cover.findIndex((c) => norm(c.name) === norm(n));
    const all = [...perfs.values()].map((x) => ({ name: x.name, roles: x.roles, share: sh(x), rank: perfRank(x.name, x.roles), cov: coverIdx(x.name), order: x.order }));
    const byRank = (a, b) => a.rank - b.rank || (a.cov - b.cov) || (a.order - b.order);
    let credited = all.filter((x) => x.cov >= 0).sort(byRank);
    let uncredited = [];
    let va = false;
    // con un quartetto/ensemble i singoli musicisti sono di solito i suoi membri: non vanno nel file under
    const smallGroup = (l) => l.some((x) => ENS_NAME.test(x.name) || /ensemble|strings|quartet/i.test(x.roles.join(' ')));
    if (!credited.length) {
      // in copertina solo il compositore: interpreti su almeno il 25%, altrimenti Various Artists
      const bigs = all.filter((x) => x.share != null && x.share >= 0.25);
      credited = bigs.filter((x) => x.rank <= 2 || !smallGroup(bigs)).sort(byRank);
      if (!credited.length) va = true;
    } else {
      // non accreditati (25%+): gruppi, direttori e solisti
      const group = smallGroup(credited);
      uncredited = all.filter((x) => x.cov < 0 && x.share != null && x.share >= 0.25 && (x.rank <= 2 || !group)).sort(byRank);
    }
    // 1.4 nome accreditato: interpreti scritti con "&", "and", "und"… (non "/" o ",") -> "Use:" con la scritta di copertina
    let creditedName = '', first = '';
    const cv = cover.filter((c) => credited.some((x) => norm(x.name) === norm(c.name)));
    if (cv.length >= 2 && cv.slice(0, -1).some((c) => !/^(\/|,|-|–|;|)$/.test((c.join || '').trim()))) {
      creditedName = cv.map((c, i) => {
        const j = (c.join || '').trim();
        const name = c.anv || c.name;
        if (i === cv.length - 1) return name;
        if (j === ',') return name + ', ';
        if (/^(\/|-|–|;|)$/.test(j)) return name + ' / ';
        return name + ' ' + j.replace(/^(and|und|et|e|y|with)\b/i, (w) => w.toLowerCase()) + ' ';
      }).join('').replace(/\s{2,}/g, ' ').trim();
      const p0 = all.find((x) => norm(x.name) === norm(cv[0].name));
      const w = (cv[0].anv || cv[0].name).split(/\s+/);
      if (p0 && p0.rank >= 2 && w.length >= 2) first = w[0];
    }
    return { composers, filedComposers: composers.filter(big), credited, uncredited, va, creditedName, first, all };
  }
  // nomi di compositori/interpreti (anche il solo cognome) in un pezzo di titolo: "Beethoven", "Arditti Quartet, Pascal Pongy"
  function namesOnly(seg, CP) {
    const names = [];
    CP.composers.map((x) => Object.assign({ rank: 9 }, x)).concat(CP.all).forEach((x) => {
      const n = fold(x.name).replace(/\s*\(\d+\)$/, '');
      names.push(n);
      // il solo cognome vale per compositori e persone, non per i gruppi ("Quartet")
      const last = n.split(/\s+/).pop();
      if (x.rank >= 2 && last && last.length >= 4 && last !== n) names.push(last);
    });
    let t = ' ' + fold(seg) + ' ';
    names.sort((a, b) => b.length - a.length).forEach((n) => { t = t.split(n).join(' '); });
    return !/\p{L}/u.test(t.replace(/\b(the|and|und|et|e|y|with|conducted by|cond|dir|plays|performs)\b/g, ' ')) && fold(seg).trim() !== '';
  }
  // titolo e intestazioni della classica (wiki "Classical music" §2.5, §2.8)
  function classicalTexts(res) {
    const CP = classicalPlan(res);
    res.cplan = CP;
    const t0 = res.title;
    let t = t0;
    for (let k = 0; k < 3; k++) {
      let m = t.match(/^(.+?)\s*(?::|\s[-–])\s+(.+)$/);
      if (m && namesOnly(m[1], CP)) { t = m[2].trim(); continue; }
      m = t.match(/^(.+?)\s*[(\[]([^()\[\]]+)[)\]]\s*$/);
      if (m && namesOnly(m[2], CP)) { t = m[1].trim(); continue; }
      m = t.match(/^(.+)\s+[-–]\s+(.+?)$/);
      if (m && namesOnly(m[2], CP)) { t = m[1].trim(); continue; }
      break;
    }
    // opere dello stesso compositore separate da ";" (con compositori diversi resta "/")
    if (CP.composers.length === 1 && / \/ /.test(t)) t = t.split(/\s+\/\s+/).join('; ');
    if (t && t !== t0) { res.title = t; res.log.push(say('Classica, titolo: ', 'Classical, title: ') + t0 + ' → ' + t); }
    // intestazioni: via quelle col solo nome del compositore; un'opera in una sola traccia diventa la traccia stessa
    const out = [];
    const rows = res.tracks;
    for (let i = 0; i < rows.length; i++) {
      const h = rows[i];
      if (!h.header || h.mediaHeading) { out.push(h); continue; }
      if (namesOnly(h.title, CP)) continue;
      let n = 0;
      for (let j = i + 1; j < rows.length && !rows[j].header; j++) n++;
      if (n === 1) {
        const nx = rows[i + 1];
        if (fold(nx.title).replace(/\W+/g, '') !== fold(h.title).replace(/\W+/g, '')) nx.title = h.title + ': ' + nx.title;
        continue;
      }
      out.push(h);
    }
    res.tracks = out;
    // per la ricerca delle opere: opera di appartenenza e compositore di ogni riga
    let parent = '', ri = -1;
    const solo = CP.composers.length === 1 ? CP.composers[0].name : '';
    res.tracks.forEach((r) => {
      if (r.header) { parent = r.title; r.work = r.title; return; }
      ri++;
      r.work = parent || r.title;
      const c = CP.composers.find((x) => x.rows.has(ri));
      r.composer = c ? c.name : solo;
    });
    res.tracks.forEach((r, i) => { if (r.header) { const nx = res.tracks.slice(i + 1).find((x) => !x.header); r.composer = nx ? nx.composer : solo; } });
  }

  function releaseMode() {
    const list = (D.artistsList || []).length ? D.artistsList : (D.artist ? [{ name: D.artistSearch || D.artist, anv: '', join: '' }] : []);
    const fileUnder = [], featured = [], guests = [];
    let joinKind = null, role = 'main';
    list.forEach((a, i) => {
      if (!(a.various || isVarious(a.name))) {
        if (role === 'feat') featured.push(a.name); else if (role === 'with') guests.push(a.name); else fileUnder.push(a.name);
      }
      const j = (a.join || '').toLowerCase().trim();
      if (!j || i === list.length - 1) return;
      if (/^(feat\.?|featuring|ft\.?)$/.test(j)) role = 'feat';
      else if (j === 'with') role = 'with';
      else if (role === 'main') {
        if (/^(\/|,|split|-)$/.test(j)) joinKind = 'split';
        else joinKind = joinKind || 'collab';
      }
    });
    // mixtape: gli host vanno solo nei crediti, mai nel file under (Release types §5)
    const hostK = (D.creditList || []).filter((c) => /\bhost(ed)?\b/i.test(c.role || '')).map((c) => norm(c.name));
    if (hostK.length && fileUnder.some((n) => !hostK.includes(norm(n)))) for (let i = fileUnder.length - 1; i >= 0; i--) if (hostK.includes(norm(fileUnder[i]))) fileUnder.splice(i, 1);
    const distinct = [];
    (D.tracks || []).filter((t) => !t.header).forEach((t) => {
      const names = mainArtists(t);
      names.forEach((n) => { if (n && !isVarious(n) && !distinct.some((x) => norm(x) === norm(n))) distinct.push(n); });
    });
    let mode = 'single';
    // l'artista della release è chi ha compilato/presentato la raccolta e le tracce sono di altri: è un V/A
    // anche dai crediti strutturati: funziona pure con dati inviati da una versione precedente
    const compilers = [...new Set((D.compilers || []).concat((D.creditList || []).filter((c) => COMPILER_ROLE.test(c.role || '') && !c.tracks).map((c) => c.name)))].map(norm);
    const byCompiler = fileUnder.length > 0 && fileUnder.every((n) => compilers.includes(norm(n))) && distinct.filter((n) => !compilers.includes(norm(n))).length >= 2;
    if (D.classical) mode = 'classical';
    else if (byCompiler) mode = 'va';
    else if (D.various) mode = distinct.length >= 5 || distinct.length < 2 ? 'va' : 'split';
    // 2-4 artisti: split se in tracklist ogni traccia ha il suo artista, collaborazione se le tracce non hanno nomi (scritte insieme)
    else if (fileUnder.length >= 2 && fileUnder.length <= 4) {
      // ogni traccia di uno solo degli artisti -> split; tutti insieme o nessun nome -> collaborazione; misto o artisti esterni -> non applicabile
      const rel = fileUnder.map(norm);
      const per = (D.tracks || []).filter((t) => !t.header).map((t) => mainArtists(t).map(norm));
      if (per.every((a) => !a.length)) mode = 'collab';
      else if (per.every((a) => a.length === 1 && rel.includes(a[0])) && distinct.length >= 2) mode = 'split';
      else if (per.every((a) => rel.every((r) => a.includes(r)) && a.every((x) => rel.includes(x)))) mode = 'collab';
      else mode = 'mixed';
    }
    else if (fileUnder.length >= 2) mode = joinKind === 'split' ? 'split' : 'collab';
    // tracce con artisti propri diversi da quelli della release: "Artista - Titolo" anche fuori dai V/A
    const others = distinct.filter((n) => !fileUnder.some((f) => norm(f) === norm(n)));
    // un solo altro artista: conta se firma solo una parte delle tracce; se le firma tutte è un altro nome dello stesso artista || a single other artist counts when they sign only some of the tracks; on every track it is another name of the same artist
    const alone = others.length === 1 && (D.tracks || []).filter((t) => !t.header).some((t) => !mainArtists(t).some((n) => norm(n) === norm(others[0])));
    return { mode, fileUnder: mode === 'split' && D.various ? distinct : fileUnder, featured, guests, distinct, joinKind, byCompiler, compilers: byCompiler ? fileUnder : [], trackArtists: others.length >= 2 || (alone && mode !== 'classical'), manyArtists: others.length >= 2 };
  }

  // Titolo e tracce pronti per Rym. Le righe senza numero (suite, opere, sezioni, "CD"/"DVD")
  // vanno in grassetto: [b]Titolo[/b].
  function prepare() {
    const res = prepareTexts();
    if (D.classical) classicalTexts(res);
    // tracce senza titolo: "[untitled]" (wiki Rym, "Add release information" §17.1), dopo le maiuscole
    let untitled = 0;
    res.tracks.forEach((t) => {
      if (t.silent) t.title = '[silence]';
      if (!t.header && /^[\[(]?\s*untitled\s*[\])]?$/i.test((t.title || '').trim())) { t.title = '[untitled]'; untitled++; }
    });
    if (untitled) res.log.push('Tracce senza titolo scritte come "[untitled]": ' + untitled);
    // Various Artists: "Artista - Titolo" (trattino breve con spazi), dopo le maiuscole così il nome resta com'è
    // anche negli split (2-4 artisti) ogni traccia va scritta "Artista - Titolo" (wiki "Add a release" §4)
    const RM = releaseMode();
    if (RM.mode === 'va' || RM.mode === 'split' || RM.trackArtists) {
      let withArtist = 0;
      const isOwnTrack = (t) => { const m = mainArtists(t).map(norm); return !splitLead(t.artist).kind && m.length === RM.fileUnder.length && RM.fileUnder.every((n) => m.includes(norm(n))); };
      const songs = res.tracks.filter((t) => !t.header);
      const ownBare = RM.mode !== 'va' && RM.mode !== 'split' && RM.fileUnder.length > 0 && songs.filter((t) => !t.artist || isOwnTrack(t)).length * 2 >= songs.length;
      res.tracks.forEach((t) => {
        if (t.header || !t.artist || isVarious(t.artist)) return;
        // disco di un artista con qualche ospite: le tracce sue restano senza nome || one artist's record with a few guests: their own tracks stay without the name
        if (ownBare && isOwnTrack(t)) return;
        if (t.title.toLowerCase().startsWith(t.artist.toLowerCase() + ' - ')) return;
        t.plain = t.title; // titolo senza artista: serve per il titolo proposto dei singoli
        t.title = joinNames(t.artist) + ' - ' + t.title; withArtist++;
      });
      if (withArtist) res.log.push('V/A: nome dell\'artista davanti al titolo in ' + withArtist + ' tracce');
    }
    res.tracks.forEach((t) => {
      if (t.header && t.title && !/^\[b\][\s\S]*\[\/b\]$/i.test(t.title)) t.title = '[b]' + t.title + '[/b]';
    });
    return res;
  }

  // più artisti: "A & B", "A, B & C" (le parti con feat./vs./x restano così)
  // ospiti e presentazioni nel nome dell'artista: "A feat. B", "A Presents B". L'artista è A; il resto rimane testo
  const FEAT_SEP = /(?<![\d\/&,+])\s+(?:feat\.?|ft\.?|featuring)\s+(?=[^\s&,])/i;
  const PRES_SEP = /\s+(?:pres\.?|presents)\s+(?=[^\s&,])/i;
  const releaseNames = () => (D ? [].concat((D.artistsList || []).flatMap((a) => [a.name, a.anv]), (D.tracks || []).flatMap((t) => t.artists || []), (D.creditList || []).map((c) => c.name)).filter(Boolean).map(nameKey) : []);
  function splitLead(str) {
    const s = String(str || '');
    // i codici "[Artist123,A feat. B]" non si toccano || codes are left alone
    const x = s.replace(/\[(?:Artist|Label|Work)\d+[^\]]*\]/gi, (m) => '\u0001'.repeat(m.length));
    const hit = [['feat', FEAT_SEP], ['pres', PRES_SEP], ['with', /\s+with\s+(?=\S)/i]].map(([kind, re]) => { const m = x.match(re); return m && m.index > 0 ? { kind, i: m.index, n: m[0].length } : null; })
      .filter(Boolean).sort((a, b) => a.i - b.i)
      .find((h) => {
        if (h.kind !== 'with') return true;
        // "A with B" solo se A e B sono due artisti della release ("Sleeping with Sirens" è un nome solo) || only if A and B are two artists of the release
        const k = releaseNames(), a = s.slice(0, h.i), b = s.slice(h.i + h.n);
        return (/\u0001/.test(x.slice(0, h.i)) || k.includes(nameKey(a))) && (/\u0001/.test(x.slice(h.i + h.n)) || splitNames(b).every((n) => k.includes(nameKey(n))));
      });
    return hit ? { lead: s.slice(0, hit.i), sep: s.slice(hit.i, hit.i + hit.n), rest: s.slice(hit.i + hit.n), kind: hit.kind } : { lead: s, sep: '', rest: '', kind: '' };
  }
  // artisti principali di una traccia, senza gli ospiti
  function mainArtists(t) {
    const list = (t.artists || []).filter((n) => n && !isVarious(n));
    const own = (n) => { const l = splitLead(n); return l.kind ? l.lead.trim() : n; };
    if (!list.length) return t.artist && !isVarious(t.artist) ? [own(t.artist)] : [];
    const L = splitLead(t.artist);
    return (L.kind ? list.slice(0, Math.max(1, list.length - splitNames(L.rest).length)) : list).map(own);
  }
  // nomi unici che contengono "," o "&" ("Tyler, The Creator", "Kool & The Gang"): non si dividono || single names with "," or "&": never split
  function hideNames(str) {
    const out = [];
    let x = String(str || '');
    const put = (n) => { out.push(n); return String.fromCharCode(0xE000 + out.length - 1); };
    if (D && /^(Discogs|MusicBrainz|Beatport|Deezer)$/.test(SRC)) {
      const known = [...new Set([].concat((D.artistsList || []).flatMap((a) => [a.name, a.anv]), (D.tracks || []).flatMap((t) => t.artists || []), SRC === 'Deezer' ? [] : (D.creditList || []).map((c) => c.name)).map(clean))]
        .filter((n) => n && /,|&|\sand\s|\sx\s|\svs\.?\s/i.test(n)).sort((a, b) => b.length - a.length);
      known.forEach((n) => { x = x.replace(new RegExp('(^|[^\\p{L}\\p{N}])(' + escRe(n) + ')(?=$|[^\\p{L}\\p{N}])', 'giu'), (all, pre, nm) => pre + put(nm)); });
    }
    x = x.replace(/[^,&\uE000-\uF8FF]+,\s+The Creator\b/gi, (m) => (m.match(/^\s*/)[0]) + put(m.trim()));
    x = x.replace(/[^\s,&\uE000-\uF8FF]+\s+[^\s,&\uE000-\uF8FF]+\s+(?:&|and)\s+The\s+\p{L}+s\b/giu, put);
    return { text: x, show: (y) => String(y).replace(/[\uE000-\uF8FF]/g, (c) => out[c.charCodeAt(0) - 0xE000] || c), has: (y) => /[\uE000-\uF8FF]/.test(y) };
  }
  const splitNames = (str) => { const H = hideNames(str); return H.text.split(/\s*(?:,|&|\band\b)\s*/i).map((n) => H.show(n).trim()).filter(Boolean); };
  function joinNames(str0) {
    const H = hideNames(str0), str = H.text;
    // i codici "[Artist123,Nome]" non si dividono sulla virgola
    const keep = [];
    const hidden = String(str || '').replace(/\[(?:Artist|Label|Work)\d+[^\]]*\]/gi, (m) => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0001'; });
    const out = hidden.split(/(\s+(?:feat\.?|ft\.?|featuring|vs\.?|with|x|pres\.?|presents)\s+)/i).map((seg, i) => {
      if (i % 2) return seg.replace(/\b(feat|ft)(?=\s)/i, '$1.'); // "ft" -> "ft."
      const n = seg.split(/\s*,\s*|\s+&\s+/).map((x) => x.trim()).filter(Boolean).map((x) => (/\u0001/.test(x) ? x : capName(H.show(x))));
      return n.length < 2 ? (n[0] || seg) : n.length === 2 ? n.join(' & ') : n.slice(0, -1).join(', ') + ' & ' + n[n.length - 1];
    }).join('');
    return out.replace(/\u0001(\d+)\u0001/g, (m, k) => keep[+k]);
  }

  // Titolo e tracce con posizioni Rym e maiuscole corrette
  function sureCode(c, br) {
    const flat = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if ((D.labels || []).some((l) => l.catno && flat(l.catno) === flat(c))) return true;
    const L = (c.match(/^[A-Za-z]+/) || [''])[0], n = (c.match(/\d+/) || [''])[0];
    if (/^(volume|volumes|chapter|season|series|episode|summer|winter|spring|autumn|live|take|session|route|area|apollo|room|studio|level|phase|version|mark|class|year|covid|opus|suite|symphony|sonata)$/i.test(L)) return false;
    if (/\s/.test(c)) return L === L.toUpperCase() && L.length <= 5 && (/^0/.test(n) || (br && n.length >= 3));
    if (/-/.test(c)) return L === L.toUpperCase();
    return br || L === L.toUpperCase() || /^0/.test(n);
  }
  // "Free Download", "Free DL", "Name Your Price" non fanno parte del titolo (salvo che il titolo sia solo quello)
  function stripPromo(str) {
    const P = '(?:free\\s*(?:download|d\\s*\\/?\\s*l)|name\\s+your\\s+price)\\s*[!*]*';
    let x = String(str || ''), prev;
    do {
      prev = x;
      x = x.replace(new RegExp('\\s*[\\[(]\\s*[*!]*\\s*' + P + '\\s*[\\])]\\s*[!*]*', 'gi'), ' ')
        .replace(new RegExp('(?:\\s*[-–—:|/~*]+\\s*|\\s+)' + P + '\\s*$', 'i'), '')
        .replace(new RegExp('^\\s*[*!]*\\s*' + P + '\\s*[-–—:|/~]+\\s*', 'i'), '').replace(/\s{2,}/g, ' ').trim();
    } while (x !== prev);
    x = x.replace(/^[-–—:|/~]+\s+|\s+[-–—:|/~]+$/g, '').trim();
    return /[\p{L}\p{N}]/u.test(x) && !new RegExp('^' + P + '$', 'i').test(x) ? x : String(str || '');
  }
  function prepareTexts() {
    const tracks = (D.tracks || []).map((t) => Object.assign({}, t));
    const res = { title: D.title || '', tracks, log: [], warn: [], titleEn: '', featured: [], guests: [], producers: [] };
    tracks.forEach((t) => { t.orig = t.pos; });
    // testo: apostrofi e virgolette dritti, trattini semplici, parentesi tonde, niente caratteri invisibili (wiki "Text formatting")
    let fixedText = 0;
    const nt = (x) => { const y = normText(x); if (y !== x) fixedText++; return y; };
    res.title = nt(res.title);
    tracks.forEach((t) => { t.title = nt(t.title); });
    {
      let promo = 0;
      // etichetta dei servizi di streaming, non parte del titolo || tag of the streaming services, not part of the title
      const tag = (x) => (/^(?:Apple Music|Deezer|Beatport|Bandcamp)$/.test(SRC) ? String(x || '').replace(/\s*[(\[]\s*(?:explicit|clean)(?:\s+version)?\s*[)\]]\s*$/i, '') || x : x);
      const sp = (x) => { const y = stripPromo(tag(x)); if (y !== x) promo++; return y; };
      res.title = sp(res.title);
      tracks.forEach((t) => { if (!t.header) t.title = sp(t.title); });
      if (promo) res.log.push(say('Tolto il testo promozionale ("Free Download"): ', 'Promotional text removed ("Free Download"): ') + promo + say(' titoli', ' titles'));
    }
    // sigla di catalogo nel titolo ("[UX009] Titolo", "Titolo (ABC-012)", "UX009 - Titolo"): via dal titolo, va nel Catalog number
    {
      // "Berlin 99", "Volume 10", "Summer 98" sono parole, non cataloghi: con lo spazio serve una sigla maiuscola con lo zero davanti o tre cifre, o il catalogo dell'etichetta
      const CODE = '([A-Za-z]{2,8}[\\s-]?\\d{2,5}[A-Za-z]?)';
      const okCode = (c, br) => sureCode(c, br) && !/^(ep|lp|cd|dvd|vol|part|pt|no|op|mix|tape|demo|side|disc|track|bwv|kv|d)\b/i.test(c.replace(/[\s-]?\d.*$/, '')) && !/^(19|20)\d\d$/.test(c.replace(/^\D+/, ''));
      const pats = [new RegExp('^\\s*[\\[(]\\s*' + CODE + '\\s*[\\])]\\s*[-–—:|/~]{0,3}\\s*(.+)$'), new RegExp('^\\s*' + CODE + '\\s*[-–—:|/~]{1,3}\\s+(.+)$')];
      const endPat = new RegExp('^(.+?)\\s*[\\[(]\\s*' + CODE + '\\s*[\\])]\\s*$');
      let m = null, code = '', rest = '';
      for (const p of pats) { m = res.title.match(p); if (m && okCode(m[1], /^\s*[\[(]/.test(res.title))) { code = m[1]; rest = m[2]; break; } }
      const endPat2 = new RegExp('^(.+?)\\s+[-–—:|/~]{1,3}\\s*' + CODE + '\\s*$');
      if (!code) { m = res.title.match(endPat) || res.title.match(endPat2); if (m && okCode(m[2], /[\])]\s*$/.test(res.title))) { code = m[2]; rest = m[1]; } }
      if (code && rest.trim()) {
        res.titleCat = code.toUpperCase();
        res.log.push(say('Sigla di catalogo tolta dal titolo: ', 'Catalog code removed from the title: ') + res.titleCat);
        res.title = rest.trim();
      }
    }
    // titolo della release o catalogo ripetuto in fondo a molte tracce ("Preasure (VA - Summer Mind 3)", "Song [CMX001]"): via dalle tracce
    {
      const key = (x) => String(x || '').toLowerCase().replace(/^\s*(v\/a|va|various artists)\s*[-–:]\s*/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const relKey = key(res.title);
      const SUF = /\s*(?:[(\[]([^()\[\]]+)[)\]]|\s[-–]\s+([^-–]+))\s*$/;
      const sufOf = (t) => { const m = (t.title || '').match(SUF); return m ? (m[1] || m[2] || '').trim() : ''; };
      const counts = {}, sufRaw = {};
      const rowsT = tracks.filter((t) => !t.header);
      rowsT.forEach((t) => { const x = key(sufOf(t)); if (x) { counts[x] = (counts[x] || 0) + 1; sufRaw[x] = sufRaw[x] || sufOf(t); } });
      const codeLike = (x) => /^[a-z]{2,8}\s?\d{2,5}[a-z]?$/i.test(x) && sufRaw[x] && /^[A-Za-z]{2,8}[\s-]?\d{2,5}[A-Za-z]?$/.test(sufRaw[x]) && sureCode(sufRaw[x], true);
      const drop = Object.keys(counts).filter((x) => counts[x] >= 2 && counts[x] >= rowsT.length / 2 && ((relKey && (x === relKey ? /\s/.test(relKey) || !VERSION_WORDS.test(relKey) : !VERSION_WORDS.test(x) && (x.includes(relKey) || relKey.includes(x) && x.length > 4))) || codeLike(x) || (D.labels || []).some((l) => key(l.catno) === x)));
      if (drop.length) {
        let n = 0;
        rowsT.forEach((t) => { if (drop.includes(key(sufOf(t)))) { t.title = t.title.replace(SUF, '').trim(); n++; } });
        res.log.push(say('Tolto dalle tracce il titolo/catalogo ripetuto: ', 'Repeated title/catalog removed from the tracks: ') + n);
        const code = drop.find(codeLike);
        if (code && !res.titleCat) res.titleCat = code.toUpperCase().replace(/\s/g, '');
      }
    }
    // V/A: "/ Various Artists", "- VA", "(V/A)", "VA - " non fanno parte del titolo (salvo che il titolo sia solo quello)
    if (D.various) {
      const VAW = '(?:various artists|v\\/a|va)';
      const cut = res.title.replace(new RegExp('(?:\\s*[-–—:|/~]+\\s*[\\[(]?|\\s*[\\[(]\\s*)' + VAW + '\\s*[\\])]?\\s*$|\\s+various artists\\s*$', 'i'), '').replace(new RegExp('^\\s*[\\[(]?' + VAW + '[\\])]?\\s*[-–—:|/~]+\\s*', 'i'), '').trim();
      if (cut && cut !== res.title) { res.log.push(say('Tolto "Various Artists" dal titolo: «', '"Various Artists" removed from the title: «') + res.title + '» → «' + cut + '»'); res.title = cut; }
    }
    if (fixedText) res.log.push(say('Caratteri sistemati (apostrofi, virgolette, trattini, parentesi): ', 'Characters fixed (apostrophes, quotes, dashes, brackets): ') + fixedText + say(' titoli', ' titles'));
    // traduzioni di Discogs separate da " = "
    const hasNonLatin = (x) => /(?!\p{Script=Latin})\p{L}/u.test(x);
    if (/\s=\s/.test(res.title)) {
      const [a, ...rest] = res.title.split(/\s+=\s+/);
      const b = rest.join(' = ');
      if (hasNonLatin(a) && !hasNonLatin(b)) {
        res.title = a; res.titleEn = capEN(b, [D.artist, D.artistSearch]).text;
        res.log.push(say('Titolo localizzato in inglese preso dalla traduzione Discogs: «', 'Localized English title taken from the Discogs translation: «') + b + '»');
      } else {
        res.warn.push(say('Il titolo ha due lingue unite da " = ": su Rym va nella scrittura principale della release, l\'eventuale traduzione inglese nel campo localizzato.',
          'The title has two languages joined by " = ": on Rym it goes in the main script of the release, any English translation in the localized field.'));
      }
    } else if (hasNonLatin(res.title)) {
      res.warn.push(say('Titolo in scrittura non latina: nel campo "localized to English" metti la traduzione ufficiale o una traslitterazione standard (mai una traduzione automatica).',
        'Title in a non-Latin script: in the "localized to English" field enter the official translation or a standard transliteration (never a machine translation).'));
    }
    let transl = 0;
    tracks.forEach((t) => {
      if (t.header || !/\s=\s/.test(t.title)) return;
      const [a, ...rest] = t.title.split(/\s+=\s+/);
      t.title = a + ' (' + rest.join(' / ') + ')'; transl++;
    });
    // "Күһүннүү Уураһыы / Autumn Kiss": parte non latina + traduzione latina -> traduzione tra parentesi (Add release information §17.2)
    tracks.forEach((t) => {
      if (t.header || !/\s\/\s/.test(t.title)) return;
      const p = t.title.split(/\s+\/\s+/);
      if (p.length === 2 && hasNonLatin(p[0]) && !hasNonLatin(p[1]) && /\p{L}/u.test(p[1])) { t.title = p[0] + ' (' + p[1] + ')'; transl++; }
    });
    if (transl) res.log.push(say('Traduzioni nelle tracce messe tra parentesi: ', 'Translations in tracks put in brackets: ') + transl);
    // sottotitoli generici delle colonne sonore: ridondanti con gli attributi, vanno tolti (wiki, 2021)
    const GENERIC_ST = /\s*(?:[(\[]\s*|[:\-–]\s+)(?:(?:the\s+)?original\s+)?(?:(?:music|songs?)\s+(?:from\s+)?(?:and\s+inspired\s+by\s+)?(?:the\s+)?(?:original\s+)?(?:motion\s+picture|film|movie|netflix\s+(?:film|series)|(?:television|tv)(?:\s+series)?|series|video\s*game|game|musical)(?:\s+soundtrack)?|(?:(?:motion\s+picture|film|movie|television|tv|series|video\s*game|game|(?:original\s+)?(?:broadway\s+)?cast)\s+)?(?:soundtrack|score|cast\s+recording)(?:\s+(?:album|recording))?)\s*[)\]]?\s*$/i;
    if (GENERIC_ST.test(res.title)) {
      const cut = res.title.replace(GENERIC_ST, '').trim();
      if (cut) { res.log.push(say('Tolto il sottotitolo generico da colonna sonora: «', 'Generic soundtrack subtitle removed: «') + res.title + '» → «' + cut + '»'); res.title = cut; }
    }
    // "A b/w B" -> "A / B" (wiki "Release types" §4.1)
    if (/\s(?:b\/w|c\/w)\s/i.test(res.title)) { res.title = res.title.replace(/\s+(?:b\/w|c\/w)\s+/gi, ' / '); res.log.push('b/w → " / "'); }
    // Rym non vuole "(Original Mix)", "(Original)", "(Original Version)" nei titoli
    const ORIGINAL = /\s*(?:[(\[]\s*original(?:\s+(?:mix|version))?\s*[)\]]|\s[-–]\s*original(?:\s+(?:mix|version))?)\s*$/i;
    let origCut = 0;
    tracks.forEach((t) => { if (!t.header && ORIGINAL.test(t.title) && t.title.replace(ORIGINAL, '').trim()) { t.title = t.title.replace(ORIGINAL, ''); origCut++; } });
    if (ORIGINAL.test(res.title) && res.title.replace(ORIGINAL, '').trim()) res.title = res.title.replace(ORIGINAL, '');
    if (origCut) res.log.push('Tolto "(Original Mix)" / "(Original)" da ' + origCut + ' tracce');
    lettersRenumbered = false;
    res.tracks = normPositions(tracks);
    if (sidesGuessed) {
      res.log.push(say('Vinile con posizioni numeriche: convertite in lati', 'Vinyl with numeric positions: converted to sides'));
      if (sidesGuessed === 'odd') res.warn.push(say('Lati stimati (tracce dispari, il lato A ne ha una in più): verifica sul disco.', 'Sides estimated (odd track count, side A has one more): check on the record.'));
    }
    if ((D.sideNames || []).length) res.log.push(say('Nomi dei lati non importati: ', 'Side names not imported: ') + D.sideNames.join(', '));
    if (lettersRenumbered) res.log.push(say('Posizioni con lettera ("A1a, A1b") rinumerate in sequenza', 'Lettered positions ("A1a, A1b") renumbered in sequence'));
    if (tracks.some((t) => /^([A-Z])(?!\1)[A-Z]\d/.test((t.orig || '').trim()))) res.log.push(say('Solchi paralleli (AA1, AB1…): posizioni lasciate come su Discogs', 'Parallel grooves (AA1, AB1…): positions left as on Discogs'));
    // righe senza audio ("(no audio)", "(silence)"): Rym non le elenca
    const noAudio = res.tracks.filter((t) => !t.header && /^[(\[]?\s*no audio\s*[)\]]?$|^[(\[]\s*blank\s*[)\]]$/i.test((t.title || '').trim()));
    // tracce mute di fila ("[silence]", "(Silent Track)"): una sola, con le durate sommate; "Silence" da solo è un titolo normale
    {
      const quiet = (t) => !!t && !t.header && /^[(\[]\s*(silence|silent( track)?)\s*[)\]]$/i.test((t.title || '').trim());
      const same = (t) => !!t && !t.header && /^(silence|silent track|blank)$/i.test((t.title || '').trim());
      const out = [];
      let merged = 0;
      for (let i = 0; i < res.tracks.length;) {
        const t = res.tracks[i];
        const f = quiet(t) ? quiet : same(t) ? same : null;
        let j = i + 1;
        while (f && f(res.tracks[j])) j++;
        out.push(t);
        if (f === quiet || (f && j - i >= 3)) {
          t.title = '[silence]'; t.silent = true;
          if (j - i > 1) {
            const secs = res.tracks.slice(i, j).map((x) => durSec(x.dur) || 0).reduce((x, y) => x + y, 0);
            t.dur = secToTime(secs); merged += j - i - 1;
          }
          i = j;
        } else i++;
      }
      if (merged) { res.tracks = out; res.log.push(say('Tracce mute di fila unite in una: ', 'Silent tracks in a row merged into one: ') + (merged + 1)); }
    }
    if (noAudio.length) {
      res.tracks = res.tracks.filter((t) => !noAudio.includes(t));
      res.log.push(say('Tolte le righe senza audio: ', 'Rows without audio removed: ') + noAudio.map((t) => t.orig).join(', '));
    }
    // bonus digitali (codice download): intestazione "Digital Bonus Track(s)" e numerazione dedicata (wiki "Release attributes" §2.1)
    const dIdx = res.tracks.findIndex((t) => t.header && /(digital|download|mp3|file)/i.test(t.title) && /bonus/i.test(t.title));
    if (dIdx >= 0) {
      const digital = [];
      for (let i = dIdx + 1; i < res.tracks.length && !res.tracks[i].header; i++) digital.push(res.tracks[i]);
      const others = res.tracks.filter((t) => !t.header && !digital.includes(t));
      if (digital.length) {
        res.tracks[dIdx].title = digital.length === 1 ? 'Digital Bonus Track' : 'Digital Bonus Tracks';
        if (others.some((t) => /^[A-Z]/.test(t.pos))) digital.forEach((t, k) => { t.pos = String(k + 1); });
        else {
          const multi = others.some((t) => /^\d+\./.test(t.pos));
          if (!multi) others.forEach((t) => { t.pos = '1.' + t.pos; });
          const top = multi ? Math.max(...others.map((t) => parseInt(t.pos, 10) || 1)) : 1;
          digital.forEach((t, k) => { t.pos = (top + 1) + '.' + (k + 1); });
        }
        res.log.push(say('Bonus digitali: intestazione "', 'Digital bonus: header "') + res.tracks[dIdx].title + say('" e numerazione separata', '" and separate numbering'));
        res.warn.push(say('Bonus digitali: la wiki si contraddice (2018: non elencarli; pagina attributi: solo i brani in più, sotto "Digital Bonus Tracks"). Se i brani sono gli stessi del disco, toglili.',
          'Digital bonus: the wiki contradicts itself (2018: do not list them; attributes page: only the extra songs, under "Digital Bonus Tracks"). If they are the same songs as the record, remove them.'));
      }
    }
    // "feat."/"with" nei titoli: per Rym vanno nei crediti, non nel titolo (il nome del remix invece resta)
    const FEAT_BR = /\s*[(\[]\s*(?:feat\.?|ft\.?|featuring)\s+([^)\]]+?)\s*[)\]]/gi;
    const WITH_BR = /\s*[(\[]\s*(?:with\s+|w\/\s*)([^)\]]+?)\s*[)\]]/gi;
    const WITH_END = /\s+[wW]\/\s*(\p{Lu}[^()\[\]]*?)(?=\s*[(\[]|\s*$)/u; // "Song w/ Zoe"
    // "Song feat. X (Y Remix)", "Song feat. X - Extended Mix": resta la versione || the version stays
    const FEAT_END = /\s+(?:[Ff][Ee][Aa][Tt]\.|[Ff][Tt]\.|[Ff]eaturing|FEATURING|(?:[Ff]eat|FEAT)(?=\s+(?![Oo][Ff]\b)\p{L})|(?<!\d\s*)[Ff]t(?=\s+\p{Lu}(?!orth\b)))\s+([^()\[\]]+?)(?=\s*[(\[]|\s+[-–]\s+|\s*$)/u;
    // "(Y Remix feat. X)"
    const FEAT_IN = /([(\[][^()\[\]]*?)\s+(?:feat\.?|ft\.?|featuring)\s+([^()\[\]]+?)\s*([)\]])/gi;
    // "(prod. by X)", "[Produced by X]"
    const PROD_BR = /\s*[(\[]\s*prod(?:\.|uced)?(?:\s+by)?\s*[.:]?\s+([^)\]]+?)\s*[)\]]/gi;
    // "(with Dua Lipa)" sì, "(With You)", "(With Strings)" no || yes / no
    const isGuestName = (who, lowerWith) => {
      const known = [].concat((D.tracks || []).flatMap((t) => t.artists || []), (D.creditList || []).map((c) => c.name), (D.artistsList || []).map((a) => a.name)).map(nameKey);
      if (splitNames(who).some((n) => known.includes(nameKey(n)))) return true;
      if (!lowerWith && !/^(Apple Music|Deezer|Beatport)$/.test(SRC)) return false;
      if (/^(a|an|the|my|your|his|her|our|their|you|me|us|him|them|it|no|all|every|some|this|that|or)\b/i.test(who) && !/^the\s+\p{Lu}/u.test(who)) return false;
      if (/\b(strings?|orchestra|choir|piano|vocals?|lyrics|intro|outro|love|commentary|beats|drums|dub|hook|you|me)\b/i.test(who)) return false;
      return /^\p{Lu}|^\d/u.test(who);
    };
    // "(A ft. B Remix)": A e B hanno fatto la versione insieme, non sono ospiti del brano; il titolo resta intero
    const VERSION_END = /\b(?:remix(?:es|ed)?|re-?mix|rmx|re-?edit|edit|re-?work(?:ed)?|dub|mix|version|vip)(?:\s+(?:pt\.?\s*)?\d+)?$/i;
    const takeFeat = (title, pos) => {
      let x = title.replace(FEAT_BR, (all, who) => { if (VERSION_END.test(who.trim())) return all; res.featured.push({ who: who.trim(), pos }); return ''; });
      x = x.replace(FEAT_IN, (all, a, who, b) => { if (VERSION_END.test(who.trim())) return all; res.featured.push({ who: who.trim(), pos }); return a + b; });
      x = x.replace(PROD_BR, (all, who) => { res.producers.push({ who: who.trim(), pos }); return ''; });
      x = x.replace(WITH_BR, (all, who) => { if (!isGuestName(who.trim(), /[(\[]\s*w(?:ith|\/)/.test(all))) return all; res.guests.push({ who: who.trim(), pos }); return ''; });
      const m = x.match(FEAT_END);
      if (m) { res.featured.push({ who: m[1].trim(), pos }); x = x.slice(0, m.index) + x.slice(m.index + m[0].length); }
      const g = x.match(WITH_END);
      if (g && g.index > 0) { res.guests.push({ who: g[1].trim(), pos }); x = x.slice(0, g.index) + x.slice(g.index + g[0].length); }
      x = x.replace(/\s{2,}/g, ' ').trim();
      return /[\p{L}\p{N}?!]/u.test(x) ? x : title; // mai un titolo vuoto || never an empty title
    };
    res.title = takeFeat(res.title, '');
    res.tracks.forEach((t) => { if (!t.header) t.title = takeFeat(t.title, t.pos); });
    if (res.featured.length || res.guests.length || res.producers.length) {
      res.log.push(say('Tolti dai titoli: ', 'Removed from titles: ') + res.featured.map((f) => 'feat. ' + f.who).concat(res.guests.map((g) => 'with ' + g.who), res.producers.map((g) => 'prod. ' + g.who)).join(', '));
    }
    const changed = res.tracks.find((t) => !t.header && t.pos !== t.orig);
    if (changed) res.log.push('Posizioni tracce adattate a Rym (es. "' + changed.orig + '" → "' + changed.pos + '")');
    if (isAnalog() && (!durVinyl || durNotPrinted()) && res.tracks.some((t) => t.dur)) {
      res.tracks.forEach((t) => { t.dur = ''; });
      if (durNotPrinted()) res.log.push(say('Le note Discogs dicono che le durate non sono stampate sul disco', 'The Discogs notes say the durations are not printed on the record'));
      res.log.push('Vinile/nastro: minutaggio non importato (spunta "Importa minutaggio" tolta)');
    }
    const mediaRows = res.tracks.filter((t) => t.mediaRow).map((t) => t.title);
    if (mediaRows.length) res.log.push('Righe dei supporti (senza numero): ' + mediaRows.join(', '));
    // nomi da proteggere: artista e, se di più parole, nomi presenti nei crediti e negli artisti delle tracce
    const multi = (n) => /\S\s+\S/.test(n || '');
    const protect = [...new Set([D.artist, D.artistSearch].concat((D.artistsList || []).map((a) => a.name), (D.creditList || []).map((c) => c.name).filter(multi),
      (D.tracks || []).flatMap((t) => t.artists || []).map(clean).filter(multi), (D.labels || []).map((l) => clean(l.name).replace(/\s*\(\d+\)$/, ''))).filter(Boolean))].sort((a, b) => b.length - a.length);
    // le righe "CD"/"DVD" restano così
    const rows = res.tracks.filter((t) => !t.mediaRow);
    const Ct = capsState('title'), Cr = capsState('tracks');
    if (Ct.hold === 'keep' || Cr.hold === 'keep') {
      res.log.push(say('Maiuscole come sulla fonte: ', 'Capitalization as on the source: ') + [Ct.hold === 'keep' ? say('titolo', 'title') : '', Cr.hold === 'keep' ? 'tracklist' : ''].filter(Boolean).join(', '));
    }
    if (Ct.hold === 'classical' && Cr.hold === 'classical') {
      res.warn.push(say('Classica: maiuscole lasciate come sulla fonte (le opere seguono regole proprie). Controllale, oppure scegli una modalità.', 'Classical: capitalization left as on the source (works follow their own rules). Check them, or choose a mode.'));
      return res;
    }
    const before = res.title;
    const flags = new Set();
    const count = { en: 0, sent: 0, keep: 0, title: 0, de: 0 };
    const langsSeen = new Set();
    // parole di versione tra parentesi: sempre maiuscole inglesi, anche in un titolo in un'altra lingua
    const VERSION_W = /\b(remix|remixed|mix|dub|edit|re-edit|rework|version|instrumental|original|extended|radio|club|vocal|reprise|live|demo|acoustic|remastered|bonus track|intro|outro|interlude|medley|megamix|vip|acapella|a cappella|single version|album version)\b/i;
    const versionBr = (out) => out.replace(/([(\[])([^()\[\]]+)([)\]])/g, (all, a, inner, b) => (VERSION_W.test(inner) && !/(?!\p{Script=Latin})\p{L}/u.test(inner) ? a + capEN(inner, protect).text + b : all));
    const featLow = (x) => x.replace(/([(\[][^()\[\]]*\s)(feat|ft)\.?(?=\s)/gi, (all, a, f) => a + f.toLowerCase() + '.'); // "(A ft. B Remix)"
    // sigla tutta maiuscola ("JGL", "N.W.O.") in una tracklist che non è tutta maiuscola: resta com'è (wiki §3.3)
    const someLower = rows.some((t) => !t.header && /\p{Ll}/u.test(t.title || ''));
    // "JGL", "KPO" restano; "THE END", "LOVE", "SUN" sono parole normali
    const COMMON3 = new Set('sun sex god red war air sky fly run hot end two six ten boy sea ice eye car dog cat bad big old new say ask cry die dry fun gun hit joy kid kiss law lie low mad mix pop pay sad son spy try use win wet yes zen acid jam bit bye far few let lot men own put raw set sit top toy van via way who why won you act add age ago aim arm art bar bed bee box bus buy cut due ear eat egg fan fat fix fog fur gas hat hey hip ink jaz jet job key leg lip map may mud net nut oil pig pet pit pot ray rib rob rod row rum sin sir ski tax tea tie tip toe tow war web zoo'.split(' '));
    const shortCaps = (x) => someLower && /\p{Lu}/u.test(x) && !/\p{Ll}/u.test(x) && x.trim().split(/\s+/).length <= 2 && x.trim().split(/\s+/).every((w) => { const L = w.replace(/[^\p{L}]/gu, '').toLowerCase(); return L.length <= 5 && (/^(\p{L}\.){2,}|^\p{Lu}{1,3}\/\p{Lu}{1,3}$/u.test(w) || !/[aeiouyàèéìòùäöü]/.test(L) || (L.length <= 3 && !Object.values(LANG_SETS).some((S) => S.has(L)) && !COMMON3.has(L))); });
    const fix = (str, C, isTrack) => {
      if (C.hold) return str;
      if (/^s\/t$/i.test(str)) return 'S/T';
      // "THE END (Kim Remix)": la parte tutta maiuscola fuori dalle parentesi si sistema da sola || the all-caps part outside the brackets is fixed by itself
      const cp = str.match(/^([^()\[\]]*\p{Lu}[^()\[\]]*?)(\s*[(\[].*)$/u);
      if (cp && !/\p{Ll}/u.test(cp[1]) && /\p{Ll}/u.test(cp[2]) && cp[1].replace(/[^\p{L}]/gu, '').length >= 3 && !shortCaps(cp[1])) {
        const head = fix(cp[1], C, isTrack), all = fix(lower(cp[1]) + cp[2], C, isTrack);
        if (head.length === cp[1].length) return head + all.slice(cp[1].length);
      }
      if (isTrack && shortCaps(str)) return str;
      const md = capsModeFor(str, C);
      let out = str;
      if (md.m === 'en') { const r = capEN(str, protect); r.flags.forEach((f) => flags.add(f)); out = r.text; }
      else if (md.m === 'title') { out = versionBr(capEN(str, protect, md.lang).text); langsSeen.add(md.lang); }
      else if (md.m === 'sent') { out = versionBr(capSentence(str, protect, md.lang)); if (md.lang) langsSeen.add(md.lang); }
      else if (md.m === 'de') { out = versionBr(capGerman(str, protect)); langsSeen.add('de'); }
      if (out !== str) count[md.m]++;
      if (md.m === 'keep' && str) count.keep++;
      // traduzione latina tra parentesi in un titolo non latino: maiuscole inglesi
      if (scriptOf(str)) out = out.replace(/\(([^()]*)\)/g, (all, inner) => (!hasNonLatin(inner) && /\p{L}/u.test(inner) ? '(' + capEN(inner, protect).text + ')' : all));
      return featLow(out);
    };
    keepInner = sourceSentence();
    res.title = fix(res.title, Ct);
    rows.forEach((t) => { t.title = fix(t.title, Cr, !t.header); });
    if (count.en) res.log.push(say('Capitalizzazione inglese Rym: ', 'Rym English capitalization: ') + count.en + say(' titoli', ' titles'));
    if (count.sent) res.log.push(say('Solo iniziale maiuscola (titoli non inglesi): ', 'First letter only (non-English titles): ') + count.sent + say(' titoli', ' titles'));
    if (count.de) res.log.push(say('Tedesco, sostantivi maiuscoli: ', 'German, capitalized nouns: ') + count.de + say(' titoli (controlla i nomi propri)', ' titles (check proper names)'));
    if (count.title) res.log.push(say('Maiuscole secondo le regole di ', 'Capitalization following the rules for ') + [...langsSeen].filter((l) => TITLE_LANGS[l]).map((l) => LANG_NAME[l]).join(', ') + ': ' + count.title + say(' titoli', ' titles'));
    if (langsSeen.has('fr')) res.warn.push(say('Francese: dopo " : ", " ! ", " ? " con lo spazio si continua in minuscolo (non vale in Canada, tranne i due punti).', 'French: after " : ", " ! ", " ? " with a space the text goes on in lowercase (not in Canada, except the colon).'));
    if (res.title !== before) res.log.push(say('Titolo: «', 'Title: «') + before + '» → «' + res.title + '»');
    if (Ct.auto && Ct.lang !== 'unknown') res.log.push(say('Lingua stimata: ', 'Estimated language: ') + LANG_NAME[Ct.lang] + (Ct.sure ? '' : say(' (incerta)', ' (uncertain)')));
    if (flags.size) {
      res.warn.push(say('Maiuscole: controlla ', 'Capitalization: check ') + [...flags].map((f) => '«' + f + '»').join(', ') +
        say(': minuscolo se preposizione o congiunzione, maiuscolo se avverbio (es. "Keep On Rockin\'", "You Are So Beautiful").', ': lowercase if preposition or conjunction, capitalized if adverb (e.g. "Keep On Rockin\'", "You Are So Beautiful").'));
    }
    if (count.keep) res.warn.push(say('Titoli in scritture non latine lasciati come sulla fonte: controllali a mano.', 'Titles in non-Latin scripts left as on the source: check them by hand.'));
    return res;
  }

  // ---- helpers DOM ----
  function clearVal(el) {
    if (!el || el.value === '') return;
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function setVal(el, v) {
    if (!el || v === '' || v == null) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function setSelect(id, v) {
    const el = document.getElementById(id);
    if (!el || !v || !el.querySelector('option[value="' + v + '"]')) return false;
    return setVal(el, v);
  }
  function clickRadio(name, value) {
    const el = form.querySelector('input[type=radio][name="' + name + '"][value="' + value + '"]');
    if (!el) return false;
    if (!el.checked) el.click();
    return true;
  }
  function check(id) {
    const el = document.getElementById(id);
    if (!el) return false;
    if (!el.checked) { el.click(); touched.attribs.add(id); }
    return true;
  }
  const radioVal = (name) => (form.querySelector('input[type=radio][name="' + name + '"]:checked') || {}).value;
  // stato iniziale dei pulsanti radio, per poterlo ripristinare
  const INITIAL = {};
  ['category', 'type', 'format', 'disc_size', 'collab_type', 'credited_name'].forEach((n) => { INITIAL[n] = radioVal(n); });

  // Annulla quello che lo script aveva compilato (prima di compilare un'altra release)
  function resetForm() {
    touched.attribs.forEach((id) => { const el = document.getElementById(id); if (el && el.checked) el.click(); });
    touched.attribs.clear();
    Object.keys(INITIAL).forEach((n) => { if (INITIAL[n] != null) clickRadio(n, INITIAL[n]); });
    ['year', 'month', 'day'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.selectedIndex !== 0) { el.selectedIndex = 0; el.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    ['title', 'catalog_no', 'countries'].forEach((id) => clearVal(document.getElementById(id)));
    const notes = $('#notes');
    if (notes && touched.notesUrl) {
      notes.value = notes.value.replace(touched.notesUrl, '').replace(/\n{2,}/g, '\n').trim();
      touched.notesUrl = '';
    }
    ['title_en', 'addendum', 'languages', 'va_labels'].forEach((id) => { if (touched.fields.has(id)) clearVal(document.getElementById(id)); });
    if (touched.fields.has('rec')) ['rec_from_year', 'rec_from_month', 'rec_from_day', 'rec_to_year', 'rec_to_month', 'rec_to_day'].forEach((id) => { const el = document.getElementById(id); if (el) el.selectedIndex = 0; });
    if (touched.fields.has('credited')) ['credited_firstname', 'credited_lastname'].forEach((id) => clearVal(document.getElementById(id)));
    touched.fields.clear();
    touched.credits.forEach((n) => { try { W.deleteCredit(n); } catch (e) { /* - */ } });
    touched.credits = [];
    pendingLink = null; pendingTrack = null; links.clear();
    clearInterval(vaTimer);
    if (touched.tracks) {
      try { W.goAdvanced(); $('#track_advanced').value = ''; W.goSimple(); } catch (e) { /* ignora */ }
      touched.tracks = false;
    }
  }

  // Artisti già impostati nella pagina (1.3a) e confronto con l'artista della release
  const norm = (s) => clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]/gu, '');
  function pageArtists() {
    return [...document.querySelectorAll('[id^="filed_under_performer_artist_"][id$="_preview"] a')].map((a) => a.textContent.trim()).filter(Boolean);
  }
  function artistMismatch() {
    const names = pageArtists();
    if (!D || D.various || !names.length) return null;
    // per la classica valgono anche gli interpreti (Discogs mette spesso il compositore come artista)
    const want = [D.artistSearch, D.artist].concat((D.performers || []).map((p) => p.replace(/\s*\([^)]*\)$/, '')), D.aliases || []).map(norm).filter(Boolean);
    const ok = names.some((n) => want.some((w) => norm(n).includes(w) || w.includes(norm(n))));
    // nome accreditato ("Use:") uguale all'artista della release: la pagina è giusta (alias)
    const sp = $('#credited_name_specified');
    const used = sp && sp.checked ? norm([($('#credited_firstname') || {}).value, ($('#credited_lastname') || {}).value].filter(Boolean).join(' ')) : '';
    const usedOk = used && [D.artistSearch, D.artist].map(norm).some((w) => w && (w === used || used.includes(w)));
    return ok || usedOk ? null : names.join(', ');
  }

  // ---- aiuti per la compilazione (file under, etichetta, crediti, date, lingue, fonti) ----
  function searchPerformer(who) {
    setVal($('#filed_under_searchterm'), who);
    const fr = $('#filed_underperformerlist'); // stessa URL di searchfiled_under() di Rym / same URL as Rym's searchfiled_under()
    if (fr) fr.src = '/go/searchcredits?target=filedunderperformer&label=performer&searchterm=' + encodeURIComponent(who);
  }
  function searchComposer(who) {
    setVal($('#filed_under_composer_searchterm'), who);
    const fr = $('#filed_undercomposerlist');
    if (fr) fr.src = '/go/searchcredits?target=filedundercomposer&label=composer&searchterm=' + encodeURIComponent(who);
  }

  // nome accreditato come sulla release: "featuring"/"with" in minuscolo (wiki §3)
  function creditedString() {
    const list = D.artistsList || [];
    if (!list.length) return D.artist;
    let out = '';
    list.forEach((a, i) => {
      out += capName(a.anv || a.name);
      if (i === list.length - 1) return;
      const j = (a.join || '').trim();
      if (/^(feat\.?|featuring|ft\.?)$/i.test(j)) out += ' featuring ';
      else if (/^with$/i.test(j)) out += ' with ';
      else if (j === ',') out += ', ';
      else out += j ? ' ' + j + ' ' : ' ';
    });
    return out.replace(/\s{2,}/g, ' ').trim();
  }
  function setCreditedName(str, first) {
    const radio = $('#credited_name_specified');
    if (!radio) return;
    if (!radio.checked) radio.click();
    const f = $('#credited_firstname'), l = $('#credited_lastname');
    [f, l].forEach((x) => { if (x) x.disabled = false; });
    // articolo iniziale nel campo First Name (wiki §3)
    // oppure il nome di persona iniziale (wiki "Classical music" §2.6)
    const m = first && str.startsWith(first + ' ') ? [str, first, str.slice(first.length + 1)] : str.match(/^(the|a|an|le|la|les|il|lo|gli|el|los|las|die|der|das|de|het)\s+(.+)$/i);
    let fn = m ? m[1] : '', ln = m ? m[2] : str;
    // prefissi dei cognomi secondo la nazione (wiki "Names with prefixes"): van/von in Germania e Olanda, de/d' in Francia, de/del in Spagna, da/do in Portogallo -> nel First name, minuscoli
    const P = first && m ? ln.match(/^(van der|van den|van de|von der|aus der|auf der|de la|de las|de los|van|von|zu|de|del|da|do|das|dos)\s+(.+)$/i) || ln.match(/^(d')(.+)$/i) : null;
    if (P) {
      const c = D.country || '', pre = P[1].toLowerCase();
      const toFirst = (/Netherlands/.test(c) && /^(van|de|van der|van den|van de)$/.test(pre)) || (/Germany|Austria|Switzerland/.test(c) && /^(van|von|von der|zu|aus der|auf der)$/.test(pre)) ||
        (/France|Monaco/.test(c) && /^(de|d')$/.test(pre)) || (/Spain|Mexico|Argentina|Colombia|Chile|Peru|Venezuela|Uruguay|Cuba/.test(c) && /^(de|del|de la|de las|de los)$/.test(pre)) ||
        (/Portugal|Brazil|Angola|Mozambique/.test(c) && /^(da|de|do|das|dos)$/.test(pre)) || (/Romania/.test(c) && pre === 'de');
      if (toFirst) { fn = fn + ' ' + pre; ln = P[2]; }
      else if (/^(UK|US|Ireland|Australia|Canada|New Zealand|Italy)\b/.test(c)) ln = P[1].charAt(0).toUpperCase() + P[1].slice(1) + (pre === "d'" ? '' : ' ') + P[2];
    }
    if (f) { f.value = fn; f.dispatchEvent(new Event('change', { bubbles: true })); }
    setVal(l, ln);
    touched.fields.add('credited');
  }

  // Etichetta: Rym vuole la più specifica (principio LCD), Discogs mette per prima la più grande
  const BIG_GROUPS = /^(sony music( entertainment)?|sony bmg( music entertainment)?|universal music( group)?|universal|warner music( group)?|warner|emi( group| music)?|bmg( rights management)?)$/i;
  const DIGITAL_DISTRIB = /^(the orchard|believe( digital)?|tunecore|distrokid|cd ?baby|amuse|ditto( music)?|routenote|awal|ingrooves|onerpm|symphonic( distribution)?|level|soundrop|united masters|unitedmasters|empire|fuga|label ?worx|record union|spinnup|zimbalam|repost network)$/i;
  const DISTRIBUTORS = new Set(["!k7", "1 stop", "101 distribution", "3d system inc.", "3mv", "a&a music", "a&m distribution", "a-musik", "abc records group", "abeille musique", "above board distribution", "abraxas", "absolute distribution", "adda distribution", "albany music distributors", "album world", "alive", "allegro", "alliance entertainment", "allmusica", "almada corporation", "alphamagic", "alta record distributors", "altafonte music distribution", "alternative distribution alliance", "amato distribution", "amazing d.c.", "amg records", "amv", "amy mala bell records", "anticraft", "apt", "arabesque distribution", "aris", "art union corporation", "astral music", "atono", "audioglobe", "avex marketing inc.", "baked goods distribution", "bayside entertainment distribution", "beatspace", "bellaphon", "bertus", "big daddy music distribution", "bigwax distribution", "bmg distribution", "bonnier amigo music group", "boomkat", "border music distribution", "bottlenekk distribution", "boundee inc.", "bridge inc.", "brody distribution group", "broken silence", "burnside distribution", "cadiz music", "cameo parkway", "canadian music sales corp.", "caravan record sales", "cargo records", "carlton musikvertrieb", "caroline distribution", "carrere distribution", "carrot top distribution", "caytronics", "cema", "cfd", "challenge", "changing world distribution", "chat noir distribution", "city hall records", "clear spot international", "clone distribution", "cobraside distribution", "cod&s", "coda music", "codaex", "code 7", "cometomusic", "compagnie européenne du disque", "complete usa", "connected music vertrieb", "corona", "cosmophilia", "cosmos music group", "crosstalk", "crown tokuma", "cure", "da music", "daiki sound", "dame", "dbh music", "dbn", "deathwish direct", "decoder muzique", "deejay.de", "dell & stoffel", "delta music", "deltadischi", "demajors", "dep", "diamante music group", "diamond and pearls music", "diana charité", "differ-ant", "diger distro", "disco-deal", "discobel", "discobox", "discodis", "discograph", "discomagic", "discomania", "discord distribution", "disctrade", "disk union", "distribution fusion iii", "distribution pelléas", "distribution select", "distributions musitel", "distributionz", "distrijazz", "distrimusic", "distrisound", "dmr", "dms tonträger-vertriebs-gmbh", "dover records", "downstairs records", "ducale", "eams", "edel", "efa", "egea distribution", "electric distribution", "elektra distribution", "elite music", "emi music distribution", "eone distribution", "eos music", "essential music & marketing", "euromusica", "family affair distributions", "fast forward", "fat beats distribution", "festival distribution", "firestarter distribution", "fonior", "fonobrás", "fontana distribution", "fontana north distribution", "forced exposure", "forte distribution", "fuse music group", "fwd inc.", "galileo music communication", "gamut distribution", "genie music corporation", "gillmore music", "give five", "global net", "globe", "goldenrod music", "gonzo media group", "goodfellas", "goya music distribution", "groove attack", "groove distribution", "h'art musik-vertrieb", "happinet pm", "hard wax", "harmonia mundi", "hausmusik distribution", "hillcan sales enterprises", "hillside cd productions", "hitland distribution", "hoanzl", "holborne distributing", "hollandsche decca distributie", "hongly", "house arrest distribution", "house of kicks distribution", "i play vinyl", "i.l.s.", "ideal", "idn", "ids", "impetus distribution", "important record distributors, inc.", "ims", "in-akustik", "independent label distribution", "indi", "indigo", "indisc", "inelco", "inertia distribution", "infinity music distribution", "ingrooves", "integrale muzique limited", "intercord", "interdisc distribution", "intergroove", "international music distribution", "intertape", "intégral distribution", "ioda", "irascible distribution", "ird", "irda", "j-disc", "j/g", "japan music system", "jay-gee records", "jazz network", "jem records", "jes field", "jpt", "juno distribution", "jupiter distribuzione", "just'in distribution", "klm distribution", "knowledge alliance", "koch entertainment", "kompakt distribution", "konkurrent", "kudos", "l'autre distribution", "l.o.a.d media", "la baleine", "lab music", "landspeed records", "les allumés du jazz", "level-one distribution", "line music", "lobster distribution", "lumberjack mordam", "m-system", "m.d diffusion", "m.d.s.", "madrigal", "making waves", "mana initiative", "mandaï distribution", "marsal", "mca distributing corp.", "mcp sound & media", "mdi distribution", "mdm", "megaphon", "membran", "mercury inc.", "metrodisc", "metronome distribution", "mgm distribution", "microservice", "mid-town distribution", "mill city music", "mo's music machine", "modulor", "mosaic music distribution", "mti", "mushroom distribution services", "music & words", "music art emotions", "music distributor", "music mail", "musicast", "musicontact", "musicor", "musidisc", "musikkoperatørene", "musikvertrieb ag", "musimart", "musisoft", "mvh", "média 7", "mélodie distribution", "n.e.w.s.", "nail distribution", "navarre", "naxos", "naxos deutschland", "neuton", "new music distribution", "new note limited", "night & day", "nine mile", "nocturne", "non stop music", "northcountry distributors", "note 1", "nova", "nova tekk", "nrw distribution", "nsd", "ntt medien gmbh", "nu urban music", "nuclear blast", "nuplastix distribution", "omd", "ong distribution", "oomoxx media", "open music company", "orkhêstra international", "our distribution", "outside music", "oxymoron p&d incorporated", "p*dis", "p.j. imports", "parasol", "pci music", "peppermint jam distribution", "phd canada distributing", "philips phonografische industrie", "phon und ton", "phonag", "phonocolor", "pias", "pilz media group", "pingo distribution", "pinnacle", "plastic head music distribution", "plattlangarna", "playground music scandinavia", "plop distribution", "pmv (polygram musik vertrieb)", "poison city records", "pool music & media service", "popstock everlasting", "pp sales forces", "premiere music distributors", "prime direct distribution", "prime distribution", "proper music distribution", "proper sales & distribution", "psyshop", "pv (polygram vertrieb)", "pängg", "q-vertrieb", "qualiton imports ltd.", "rainbo records", "raleigh record sales", "ratspack records", "ready made", "record peddler", "red", "redeye distribution", "republic of music", "resolute distribution", "revdistribution", "revolver", "revolver usa", "rhythmethod", "rige", "right track", "riot! distributors", "river city music entertainment", "roblan distributors", "rock inc.", "rough trade arvato", "rough trade distribution", "rsk entertainment", "rtm (rough trade marketing)", "rue stendhal", "rumm", "rush hour distribution", "ryko distribution", "s.t. holdings", "safari ambiance", "sam-distribution", "sc distribution", "scp", "seikodo", "select", "select-o-hits", "selecta limited", "self distribuzione", "semaphore", "shellshock", "sidep", "silenzio", "slagerfabrikken", "socadisc", "sofrason", "sonet distribusjon", "sonic rendezvous", "sonodisc", "sonopress", "sonopresse", "sony music distribution", "soulfood", "sound base music", "sound idea distribution", "sound of nashville", "sound pollution distribution", "sounddesign austria", "sounds of music", "southern record distributors", "southern records", "southwest wholesale", "space shower networks inc.", "spartan records", "spv", "sri", "starday-king records", "stickfigure distribution", "stomp entertainment", "straight distribution", "street level llc", "studio distribution", "subterranean music distribution", "suburban distribution", "subwax distribution", "sunnymoon distribution", "sunshine record distributors", "syncrophone", "t.h.a. music distribution", "tcd records and tapes", "teldec telefunken-decca schallplatten gmbh", "tesco distribution", "the basar", "the business", "the cartel", "the compo company", "the entertainment network (ten)", "the orchard", "the planet company", "the pusher distribution", "the total record company", "the woods", "tim", "tommy boy distribution", "tonpool", "topplers", "topsound", "tower records", "town music", "tratore", "trc", "trend records & tapes", "triple vision record distribution", "tripsichord", "twilight", "two hands distribution", "töölön musiikkitukku", "ultra-vybe", "umg commercial services", "underclass", "underground music", "undertow recordings", "unearthed sounds", "uni distribution corp.", "unique", "universal music group distribution", "uvm distribution", "venus distribuzione", "venus records", "veto music wholesale", "videolar", "vinyl distribution", "vinyl france distribution", "vinyl-labor.com", "virgin music group", "virgin records america inc.", "vital distribution", "vivid sound", "voice music", "voices music & entertainment", "wagram music", "wakyo inc.", "warner-pioneer corporation", "waterslide records", "wea", "wea filipacchi music", "wirikuta distribution", "wmd", "woodstock", "wordandsound", "world international group inc.", "world serpent distribution", "zomba distribution"]);
  function pickLabel(labels) {
    const real = labels.filter((l) => l.name);
    const skipped = [];
    let lab = real[0];
    const weak = (l) => BIG_GROUPS.test(l.name) || DISTRIBUTORS.has(l.name.toLowerCase()) || DIGITAL_DISTRIB.test(l.name);
    if (real.length > 1 && lab && weak(lab)) {
      const better = real.find((l) => !weak(l) && !/^not on label/i.test(l.name));
      if (better) { real.slice(0, real.indexOf(better)).forEach((l) => skipped.push(l.name)); lab = better; }
    }
    return { lab, skipped, distributor: !!(lab && DIGITAL_DISTRIB.test(lab.name)) };
  }

  // cose che non sono numeri di catalogo (wiki "Catalog numbers" §8)
  function badCatno(c, labelName) {
    if (!c || c === 'n/a') return '';
    const x = c.trim();
    if (/^(B0|X0)[0-9A-Z]{8}$/.test(x)) return say('un ASIN di Amazon', 'an Amazon ASIN');
    if (/^(LC|EU\s*Label\s*Code)\s*-?\s*0*\d{4,6}$/i.test(x)) return say('un label code (LC)', 'a label code (LC)');
    if (/^DID[CPXYZ]\s*-?\s*\d+/i.test(x)) return say('un codice DID di Sony DADC', 'a Sony DADC DID code');
    if (/^(AAA|AAD|ADD|DDD|DAD)$/.test(x)) return say('un codice SPARS', 'a SPARS code');
    if (/^\d{12,13}$/.test(x)) return say('un codice a barre (UPC/EAN)', 'a barcode (UPC/EAN)');
    if (labelName && x.toLowerCase() === labelName.toLowerCase()) return say('il nome dell\'etichetta', 'the label name');
    return '';
  }

  // V/A: appena scegli l'etichetta a destra, il suo [LabelXXXX] va nel campo "Label(s)" dei classifier
  let vaTimer = null;
  function watchVaLabel() {
    clearInterval(vaTimer);
    const lab = $('#label'), va = $('#va_labels');
    if (!lab || !va) return;
    let done = false;
    vaTimer = setInterval(() => {
      if (done || !document.contains(va)) return clearInterval(vaTimer);
      const cat = (form.querySelector('input[name=category]:checked') || {}).value;
      if (cat === 'va' && lab.value && lab.value !== '0' && !va.value.trim()) {
        setVal(va, '[Label' + lab.value + ']'); touched.fields.add('va_labels'); done = true;
        toast(say('Classifier V/A: ', 'V/A classifier: ') + '[Label' + lab.value + ']');
      }
    }, 1000);
  }

  // Edition name: solo nomi veri ("30th Anniversary Edition"), non attributi ("Limited Edition")
  const BAD_EDITION = /^(limited|special|numbered|deluxe|super deluxe|standard|first|1st|reissue|re-issue|colou?red|vinyl|promo|digital|collector'?s|remastered|clean|explicit|censored)\s+edition$/i;
  function findEdition(title, texts) {
    const m = (title || '').match(/\s*(?:[(\[]\s*|[-–:]\s+)([^()\[\]:]*?\bedition)\s*[)\]]?\s*$/i);
    if (m && !BAD_EDITION.test(m[1].trim())) {
      const cutTitle = title.slice(0, m.index).trim();
      if (cutTitle) return { name: capEN(m[1].trim()).text, inTitle: true, cutTitle };
    }
    for (const t of texts) {
      const seg = t.split(/[,;|]/).map((x) => x.trim()).find((x) => /\bedition\b/i.test(x) && !BAD_EDITION.test(x) && x.split(/\s+/).length <= 6);
      if (seg) return { name: capEN(seg).text, inTitle: false };
    }
    return null;
  }

  // società dei diritti -> paese (wiki "Places issued" §4); le società "meccaniche" (BIEM, NCB, SDRM) non bastano
  const PRO = { SIAE: 'Italy', GEMA: 'Germany', SACEM: 'France', SGAE: 'Spain', SPA: 'Portugal', SABAM: 'Belgium', BUMA: 'Netherlands', STEMRA: 'Netherlands',
    MCPS: 'United Kingdom', PRS: 'United Kingdom', AKM: 'Austria', SUISA: 'Switzerland', STIM: 'Sweden', TONO: 'Norway', KODA: 'Denmark', TEOSTO: 'Finland',
    STEF: 'Iceland', IMRO: 'Ireland', ZAIKS: 'Poland', OSA: 'Czechia', SOZA: 'Slovakia', ARTISJUS: 'Hungary', UCMR: 'Romania', MUSICAUTOR: 'Bulgaria',
    HDS: 'Croatia', SOKOJ: 'Serbia', SAZAS: 'Slovenia', AEPI: 'Greece', MESAM: 'Turkey', MSG: 'Turkey', RAO: 'Russian Federation', UACRR: 'Ukraine',
    EAU: 'Estonia', AKKA: 'Latvia', LATGA: 'Lithuania', ACUM: 'Israel', JASRAC: 'Japan', KOMCA: 'South Korea', MUST: 'Taiwan', CASH: 'Hong Kong',
    MCSC: 'China', COMPASS: 'Singapore', MACP: 'Malaysia', FILSCAP: 'Philippines', IPRS: 'India', ASCAP: 'United States', BMI: 'United States',
    SESAC: 'United States', HFA: 'United States', AMRA: 'United States', SOCAN: 'Canada', CAPAC: 'Canada', PROCAN: 'Canada', SODRAC: 'Canada',
    CMRRA: 'Canada', APRA: 'Australia', AMCOS: 'Australia', SADAIC: 'Argentina', CAPIF: 'Argentina', ECAD: 'Brazil', ABRAMUS: 'Brazil', UBC: 'Brazil',
    SACM: 'Mexico', SCD: 'Chile', SAYCO: 'Colombia', APDAYC: 'Peru', AGADU: 'Uruguay', SACVEN: 'Venezuela', SAMRO: 'South Africa', SAYCE: 'Ecuador',
    AACIMH: 'Honduras', AADI: 'Argentina', ACAM: 'Costa Rica', ACDAM: 'Cuba', ALBAUTOR: 'Albania', AMAR: 'Brazil', ASSIM: 'Brazil', JACAP: 'Jamaica', MACA: 'Macau', MCSK: 'Kenya' };
  function countryFromSocieties(list) {
    const found = new Map();
    list.forEach((v) => String(v).toUpperCase().split(/[\s\/,;+&-]+/).forEach((tok) => { if (PRO[tok] && !found.has(PRO[tok])) found.set(PRO[tok], tok); }));
    return [...found].map(([country, society]) => ({ country, society }));
  }
  // "Milano, Italia" -> paese Rym (solo se riconosciuto)
  function countryFromLocation(loc) {
    const last = String(loc || '').split(',').pop().trim();
    if (!last) return '';
    const m = mapCountries(last);
    return m.unknown.length || m.skipped.length ? '' : m.value;
  }

  // confezioni citate solo nelle note Discogs (da confermare con un clic)
  const PACK_NOTES = [
    [/\bgatefold\b/i, 30, 'Gatefold', null],
    [/\bdigi-?pac?k\b/i, 21, 'Digipak', null],
    [/\b(card(board)?|paper)[\s-]?sleeve\b|\bcardsleeve\b|\bdigisleeve\b/i, 81, 'Paper/Cardboard Sleeve', OPTICAL],
    [/\bslip-?case\b|\bo-?card\b/i, 111, 'Slipcase / O-Card', null],
    [/\bdigibook\b/i, 109, 'Digibook', null],
    [/\bmini[\s-]?lp\b|\blp[\s-]?replica\b|\bpaper sleeve replica\b/i, 60, 'CD Sized Album Replica', OPTICAL],
    [/\bhand-?made\b|\bhand-?assembled\b/i, 33, 'Handmade', null]
  ];

  // Date di registrazione: frasi "Recorded…" delle note, oppure la data nel titolo di un live
  const MONTHS = { january: 1, jan: 1, gennaio: 1, janvier: 1, januar: 1, enero: 1, february: 2, feb: 2, febbraio: 2, 'février': 2, fevrier: 2, februar: 2, febrero: 2,
    march: 3, mar: 3, marzo: 3, mars: 3, 'märz': 3, april: 4, apr: 4, aprile: 4, avril: 4, abril: 4, may: 5, maggio: 5, mai: 5, mayo: 5,
    june: 6, jun: 6, giugno: 6, juin: 6, juni: 6, junio: 6, july: 7, jul: 7, luglio: 7, juillet: 7, juli: 7, julio: 7, august: 8, aug: 8, agosto: 8, 'août': 8, aout: 8,
    september: 9, sep: 9, sept: 9, settembre: 9, septembre: 9, septiembre: 9, october: 10, oct: 10, ottobre: 10, octobre: 10, oktober: 10, octubre: 10,
    november: 11, nov: 11, novembre: 11, noviembre: 11, december: 12, dec: 12, dicembre: 12, 'décembre': 12, decembre: 12, dezember: 12, diciembre: 12 };
  const MON_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).map(escRe).join('|');
  function datesIn(text0) {
    const text = String(text0 || '').replace(/[–—]/g, '-');
    const out = [], Y = '((?:18|19|20)\\d\\d)';
    const push = (y, m, d, weak) => { if (+m > 12 || +d > 31) return; out.push({ y, m: m ? pad2(+m) : '', d: d ? pad2(+d) : '', weak: !!weak }); };
    let m;
    for (m of text.matchAll(new RegExp('\\b(\\d{1,2})[./-](\\d{1,2})[./-]' + Y + '\\b', 'g'))) {
      const a = +m[1], b = +m[2];
      if (a <= 12 && b > 12) push(m[3], a, b); else push(m[3], b, a); // ordine USA solo se il giorno è > 12 / US order only when the day is > 12
    }
    for (m of text.matchAll(new RegExp('\\b' + Y + '-(\\d{2})-(\\d{2})\\b', 'g'))) push(m[1], m[2], m[3]);
    for (m of text.matchAll(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th|°|º)?(?:\\s*(?:-|to|and|&|e|y|et|und)\\s*(\\d{1,2})(?:st|nd|rd|th)?)?\\s+(?:of\\s+)?(' + MON_RE + ')\\.?,?\\s+' + Y + '\\b', 'gi'))) {
      const mo = MONTHS[m[3].toLowerCase()]; push(m[4], mo, m[1]); if (m[2]) push(m[4], mo, m[2]);
    }
    for (m of text.matchAll(new RegExp('\\b(' + MON_RE + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*-\\s*(\\d{1,2})(?:st|nd|rd|th)?)?,?\\s+' + Y + '\\b', 'gi'))) {
      const mo = MONTHS[m[1].toLowerCase()]; push(m[4], mo, m[2]); if (m[3]) push(m[4], mo, m[3]);
    }
    if (!out.length) for (m of text.matchAll(new RegExp('\\b(' + MON_RE + ')\\.?,?\\s+' + Y + '\\b', 'gi'))) push(m[2], MONTHS[m[1].toLowerCase()], '');
    if (!out.length) for (m of text.matchAll(new RegExp('\\b' + Y + '(?:\\s*(?:-|to|and|&)\\s*' + Y + ')?\\b', 'g'))) { push(m[1], '', '', true); if (m[2]) push(m[2], '', '', true); }
    return out;
  }
  const fmtDate = (d) => [d.y, d.m, d.d].filter(Boolean).join('-');
  function recordingDates() {
    const key = (d) => d.y + (d.m || '00') + (d.d || '00');
    // solo se la fonte lo dice in modo esplicito ("Recorded at…", "Registrato…"); niente righe ©/℗ né nomi come "… Recordings"
    const EXPLICIT = /\b(recorded|recording (date|session)s?|registrat[oaie]|registrazion[ei]|enregistr[ée]|aufgenommen|aufnahme|grabad[oa]|grabaci[óo]n|gravad[oa]|tracked)\b/i;
    const sentences = (D.notes || '').split(/\n+|(?<=[.!?])\s+/).filter((x) => EXPLICIT.test(x) && !/[©℗]|\((c|p)\)|\b(copyright|phonographic)\b/i.test(x));
    let dates = sentences.flatMap((x) => datesIn(x));
    let why = say('note', 'notes');
    if (!dates.length && /\blive\b|\bconcert/i.test(D.title || '')) { dates = datesIn(D.title || '').filter((d) => !d.weak); why = say('titolo del live', 'live title'); }
    dates = dates.filter((d) => +d.y >= 1877 && (!D.year || +d.y <= +D.year));
    if (!dates.length) return null;
    dates.sort((a, b) => key(a).localeCompare(key(b)));
    const from = dates[0], last = dates[dates.length - 1];
    return { from, to: key(last) !== key(from) ? last : null, why };
  }

  // Lingue dei testi stimate dai titoli; niente lingua per release strumentali
  function lyricLanguages(T) {
    const styles = (D.styles || []).concat(D.genres || []).join(' ').toLowerCase();
    const vocals = (D.creditList || []).some((c) => /vocal|voice|lyrics|\brap\b|singer|\bmc\b|spoken/i.test(c.role));
    if (/\b(ambient|drone|instrumental|noise|field recording|techno|house|trance|minimal|idm|electro|breakbeat|drum n bass|jungle|classical|post-rock|jazz|experimental)\b/.test(styles) && !vocals) return [];
    const rows = T.tracks.filter((t) => !t.header && !/^\[untitled\]$/.test(t.title));
    const votes = {};
    rows.concat([{ title: T.title }]).forEach((t) => {
      const ti = t.plain || t.title || '';
      const l = detectLangStrong(ti);
      const name = RYM_LANG[l] || (l === 'zz' ? scriptLang(ti) : '');
      if (name) votes[name] = (votes[name] || 0) + 1;
    });
    const min = Math.max(1, Math.ceil(rows.length * 0.2));
    return Object.entries(votes).filter(([, v]) => v >= min).sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 3);
  }

  // Testo per il campo Sources: solo il link alla fonte
  function sourcesText() {
    const url = (D.url || '').replace(/\(/g, '%28').replace(/\)/g, '%29');
    return url;
  }

  // Crediti: ruoli Rym ufficiali (pagina "Music roles")
  const RYM_ROLES = new Map('10-string double violin|12-string acoustic guitar|12-string baritone guitar|12-string bass|12-string electric guitar|12-string guitar|12-string lead guitar|2-row accordion|2D animator|2D design|3-row diatonic button accordion|3D animator|3D modeling|6-string bass guitar|7-string acoustic guitar|8-string guitar|A clarinet|A&R administrator|A&R chief|A&R coordinator|A&R desk|A&R director|A&R executive|A&R manager|A&R producer|A&R supervisor|accompanist|accordina|accordion|accountant|Acetone organ|acme siren|acoustic baritone guitar|acoustic bass|acoustic guitar|acoustic piano|acoustic piccolo bass|acoustic rhythm guitar|action camera|actor|ad-libs|adaptation|additional animator|additional arranger|additional art|additional backing vocals|additional bass|additional composer|additional design|additional director|additional drums|additional effects|additional engineer|additional executive producer|additional guitar|additional instrumentation|additional keyboards|additional lyricist|additional manipulation|additional mastering engineer|additional mixing engineer|additional orchestra|additional orchestration|additional overdubbing|additional percussion|additional photography|additional piano|additional post-production|additional producer|additional programming|additional rhythm arrangements|additional sound design|additional vocal arrangements|additional vocals|adjá|administrator|adufe|adungo|adungu|Aeolian harp|agogô|agoual|agwal|ajaeng|akonting|alarm clock|alboka|album title|alfaia|algoza|alperidoo|alphorn|alto balalaika|alto clarinet|alto cornamuse|alto crumhorn|alto flute|alto fluteophone|alto guitar|alto horn|alto kamancheh|alto psaltery|alto rebec|alto saxophone|alto shawm|alto trombone|alto viol|alto violin|alto vocals|altyn shoor|Aluphone|amadinda|ambisonics|amplification|amplified objects|amplified piano|amplified sitar|amyrga|analog delay|analog sequencer|analog synthesizer|analogue electronics|anandi|angklung|Anglo concertina|angular harp|animal noises|animal trainer|animated art|animation director|animation producer|animator|ankle bells|announcer|antiphony|apito|Appalachian dulcimer|arbajo|archaic fretless zithers|arched harp|archive engineer|archivist|archlute|ardin|Argentinean guitarrón|arghul|ARP|ARP Explorer I|ARP Odyssey|ARP Solina string synthesizer|arpa jarocha|arpeggione|arpegina|arrangement supervisor|arranger|art|art concept|art department|art department assistant|art direction|art manipulation|art producer|art supervisor|artist manager|artist promotion|artistic assistant|artistic director|artists and repertoire|artwork restoration|asatayak|ashiko|askavlos|assembly editor|assistant art director|assistant choreographer|assistant conductor|assistant coordinator|assistant designer|assistant director|assistant engineer|assistant executive producer|assistant grip|assistant leader|assistant manager|assistant mastering engineer|assistant producer|assistant production manager|assistant production supervisor|assistant scenographer|assistant set designer|assistant set manager|assistant vocal engineer|assistant vocal recording engineer|associate director|associate executive producer|associate music director|associate producer|atabal|atabaque|atarigane|atenteben|atmosphere|attributed|atumpan|audio restoration|aulos|author|authoring|auto-wah|autoharp|axabeba|ayoyote|aşik sazı|A♭ clarinet|A♮ clarinet|B-Bender|babatoni|back cover art|back cover photography|background actors\' coordinator|background artist|backing band|backing vocal arrangements|backing vocals|backline technician|backstage photography|backup dancer|bagpipes|Bahian gaita|Bahian guitar|bajo quinto|bajo sexto|bak|Bakhshi staccato ornamentation|balafon|balalaika|ballet dancer|balloon|Baltic psalteries|bamboo flute|bamboo saxophone|bamhum|ban-sitar|band photography|bandola|bandolim|bandolin|bandoneón|bandora|bandura|bandurria|bangzi|banjeaurine|banjo|banjola|banjolele|banjolin|bansuri|bantar|barabanka|barbat|barbiton|baritone Anglo concertina|baritone guitar|baritone horn|baritone saxophone|baritone ukulele|baritone violin|baritone vocals|barking dog|Baroque bassoon|Baroque cello|Baroque flute|Baroque guitar|Baroque harp|Baroque oboe|Baroque trumpet|Baroque viola|Baroque violin|barrel organ|barrel piano|baryton|baryton-Martin|bas|bas-prim|basolia|bass|bass Anglo concertina|bass balalaika|bass banjo|bass clarinet|bass cornamuse|bass crumhorn|bass drum|bass dulcian|bass flugelhorn|bass flugelhorn in B♭|bass flute|bass guitar|bass guitar synthesizer|bass harmonica|bass lute|bass marimba|bass moraharpa|bass nyckelharpa|bass oboe|bass pan|bass pedals|bass piano accordion|bass programming|bass psaltery|bass pulse|bass rebec|bass recorder|bass recording engineer|bass sackbut|bass santur|bass saxophone|bass synth keyboard|bass technician|bass trombone|bass trumpet|bass tuba|bass tube|bass tār|bass ukulele|bass veena|bass viol|bass violin|bass vocals|bass-baritone vocals|basset clarinet|basset horn|bassetto|basskannel|basso profondo|bassoon|basy kaliskie|bat kine|Batajón|Batajón Itotele|Batajón Iya|Batajón Okónkolo|baton|battala|batá|bawa|bawu|bayan|Bayanola|bazooka|bağlama family|baş sazı|beat box|beats|beauty stylist|bedug|begena|Belarusian duda|bell tree|bells|bena|bendir|benyol|berimbau|best boy|bhapang|bianqing|bianzhong|bijol|bilo|binioù kozh|birbynė|birch trumpet|bird call|bisernica|bishguur|biwa|bladder fiddle|blarge|blowing horn|blul|bo|boatswain\'s call|bodega|bodhrán|body percussion|boha|bolon|bombard|bombardon|bombo|bonang|bonang barung|bonang panerus|bones|bongos|book|booklet|booklet cover|booklet design|booklet photography|booklet structure|Boomwhacker|border pipes|bordonúa|botalo|botija|bottle|bottleneck guitar|boté|bougarabou|boula|bouzouki|bouzouki-guitar|bow harp|bow-shaped Jew\'s harp|bowed banjo|bowed bass guitar|bowed electric guitar|bowed glockenspiel|bowed guitar|bowed gusli|bowed lute|bowed psaltery|bowls|boîte à bourdons|braithophone|brake drum|brass|brasswinds|Brazilian fife|Brazilian guitar|breakbeats|breakdancer|breaking glass|bridge vocals|bronté|broom|brushes|BTS DP|bucium|Buddha machine|bugarabu|bugarija|bugle|buhay|buisine|bukhalo|bukkehorn|bulbul tarang|bulgari|Bulgarian tambura|bull horn|bullroarer|bungkaka|button accordion|buzuq|buzzer|byou uchi-daiko|byzaanchy|Byzantine lyra|béndré|B♭ clarinet|B♭ soprano sarrusophone|B♭ soprano saxophone|B♭ trumpet|B♭ whistle|C clarinet|C soprano saxophone|C trumpet|C whistle|c-melody saxophone|cabasa|cabrette|cacho|cadenza|caixa|caixa de folia|caja andina|caja vallenata|cajita china|Cajun accordion|cajón|calabash|Calabrian lira|caller|calligraphy|calliope|camcorder operator|cameo|camera assistant|camera control unit|camera operator|campana|campanula|can-jo|candombe drums|cantaor|cantaro|cantor|capped reeds|card design|caricature|carillon|Carlsfelder concertina|carnyx|carts|castanets|casting|casting associate|casting director|CAT synthesizer|cathedral organ|catá|cavaquinho|caxixi|caña rociera|CD player|CD prep|cedar flute|celempung|celesta|cello|cello banjo|cello da spalla|cello pan|Cellotar|Celtic harp|cetara|ceterone|cevgen|CG artist|CG director|ch\'ili|chabbaba|chadagan|chain saw|chajchas|chakhe|chalumeau|chamber organ|Chamberlin|changi|chant|chanza|chapey|Chapman Stick|character designer|charango|charanguita|charangón|chardha|charrasca|chaturangu|chelys|Chemnitzer concertina|chief director|chief planner|chief producer|chijin|child vocals|children\'s choir|Chilean guitarrón|chime tree|chincha quena|chinchín|chindon|ching|chitarra battente|chitarrone|chitravina|choghur|choir|choir organ|choirmaster|chopping and screwing|choquela|choral arrangements|choral lyricist|chord harmonica|chord organ|Chorda|chordophones|choreographer|chorus|chorus effect|chromatic accordion|chromelodeon|chuniri|churuca|chuzao shamisen|chácaras|chácharo|cigar box guitar|cimbalom|cimbasso|cimpoi|cinco|cinematographer|circuit bending|cirrampla|cithara|citole|cittern|clarin|clarinet|clarisax|clarophone|classical kemenche|claves|clavicembelo|clavichord|clavicymbalum|clavicytherium|Clavinet|claviola|Clavioline|claviorgan|claymation|clayrimba|clean vocals|CLEX|click sticks|clock|clockworks|clog dancer|clog violin|cloud-chamber bowls|clàrsach|co-arranger|co-director|co-executive producer|co-producer|co-sound producer|co-writer|cobza|cocktail drum|colascione|collage artist|Colombian gaita|Colombian tambora|color coordinator|color designer|color grading|colorist|comb|combolin|comedian|comic book|comics|Companion organ|compilation engineer|compilation producer|compiler|composer|composer coordinator|composer\'s assistant|compositing|composition|compressor|computer|computer animation|computer manipulation|computer programming|concept|concert promotion|concert timpani|concert uilleann pipes|concert ukulele|concertina|concertmaster|conch shell trumpet|condanctor|conductor|congas|Conn-o-sax|console steel guitar|consultant|contact microphone|content structure|content structure assistant|Continuum Fingerboard|contra-alto clarinet|contrabass balalaika|contrabass clarinet|contrabass flute|contrabass guitar|contrabass recorder|contrabass saxophone|contrabass trombone|contrabassoon|contraforte|contraguitar|contralto saxophone|contralto vocals|contraviola|cookbook|cooperator|coordinator|copyist|copywriter|cornamuse|cornemuse du Centre|cornet|cornett|corrugaphone|Cosmic Beam|costume assistant|costume designer|couesnophone|countertenor vocals|cover art|cover concept|cover coordinator|cover design|cover illustration|cover model|cover photography|cover styling|cow horn trumpet|cowbell|cracked everyday electronics|Cracklebox|crane operator|crash box|Craviola|creative coordinator|creative director|creative producer|creator|Cretan laouto|Cretan lyra|cristal Baschet|cromorne|crotales|crowdy-crawn|crumhorn|cruzaphone|crwth|cuatro|Cuban tres|cuica|cultrun|cumaco|cununo|cura|curator|cutting engineer|cymbals|cymbow|cümbüş|cümbüş tanbur|D whistle|da\'uli da\'uli|daejaeng|dalang|daluo|damaha|damaru|dambus|dancer|dang bipa|danso|darabukka|daruan|daudytės|davul|daxophone|dayereh|death whistle|deejay (vocals)|deff|delay|dengakubue|denshig|design|design coordinator|design director|design producer|desk|desktop publishing|devangui|devices|devil\'s fiddle|dhantal|dhog-dhog|dhol|dholak|dholki|dhyangro|dialogue editor|diatonic accordion|dictaphone|dictation machine|diddley bow|didgeridoo|Didjeribone|digital audio workstation|digital delay|digital editing|digital engineer|digital imaging technician|digital mastering|digital painting|digital reverb|digital sequencer|digital transfer|dilruba|ding|dingulator|diplica|diplipito|direct metal mastering|director|director of choreography|disc design|disc production assistant|disc production director|distortion|divan sazı|division viol|diyinruan|dizi|DJ|DJ controller|DJ mixing|djembe|djoze|Dobro|Dobro bass|dobulbash|dojo|dolceola|dolly grip|dombura|Dominican tambora|domra|donno|donso n\'goni|door spring|doshpuluur|dotar|dotar gourd lute|dotara|double|double bass|double clarinet|double flute|double reed|double second|double tenor|double-action harp|double-headed drums|doundoumba|dragon\'s teeth|dramaturge|dramyen|drawings|dressmaker|drill|driver|drone fiddle|Drone Machine|drone operator|drum arrangements|drum director|drum editing|drum kit|drum loops|drum machine|drum pad|drum programming|drum recording engineer|drum technician|drums|dual-bell trumpet|dub|ducheke|duck call|duclar|dude|duduk|dudy|duet concertina|duggi tarang|dulce melos|Dulcetina|dulcian|dulcimer|dulcitone|dulzaina|dungchen|dungdkar|dunun|dutar|duxianqin|DVD player|dvojnice|dwojnica|dùndún|düngür|EBow|echo cornet|editing|editing assistant|editorial coordinator|effects|Eigenharp|ektara|ekue|ekwe|electric autoharp|electric bandolim|electric banjo|electric baritone guitar|electric bass|electric bass dombra|electric bouzouki|electric cello|electric cellotar|electric dombra|electric grand piano|electric guitar|electric harp|electric harpsichord|electric kalimba|electric keyboard|electric mandola|electric mandolin|electric oud|electric piano|electric piccolo bass|electric rake|electric rhythm guitar|electric saw|electric saz|electric solid-body banjo|electric soprano guitar|electric spoons|electric tambourine|electric tenor guitar|electric tres|electric trombone|electric trumpet|electric ukulele|electric upright bass|electric vibraphone|electric viola|electric viola da gimbri|Electric Viola Grande|electric violin|electric zither|electric-acoustic guitar|electrical assistant|electrician|electro-theremin|electrocardiophone|electrochord|electroencephalophone|electroneddas|electronic bagpipes|electronic drums|electronic effects|electronic organ|electronic percussion|electronic piano|electronic tanpura|electronics|electronics / electromechanical devices / machines|electrophone|elong|embaire xylophone|Emulator|end-blown flutes|endangered guitar|energized surfaces|engineer|engineer coordinator|engineering|engineering supervisor|English concertina|English guitar|English horn|enhanced content creator|ensemble|equipment technician|ergek shoor|erhu|erke|erxian|esraj|esseharpa|esterilla|etching artwork|ethnographic consultant|euphonium|ever buree|EVI|ewartophone|Ewe drums|EWI|executive coordinator|executive director|executive producer|executive sound producer|executive supervisor|extra|E♭ clarinet|E♭ contrabass sarrusophone|E♭ whistle|F bass flute|F whistle|Fairlight|falsetto|fan|Fanfarlophone|fanfrnoch|Farfisa|fashion director|featured|feedback|felt piano|ferrinho|fiddlesticks|fidel płocka|field organ|field recordings|fife|fight choreographer|filimbi|filmmaker|filouphone|final engineering|finger cymbals|finger snaps|finish|fire extinguisher|first assistant camera|first assistant director|first lighting assistant|first tenor vocals|first violin|fiscorn|five string banjo|fiðla|flabiol|flabuta|flageolet|flamenco dancer|flamenco guitar|flanger|flapamba|flat-set uilleann pipes|flauta de millo|Flemish bagpipes|flexatone|flogera|floor slide|floor tom|fluba|flugelhorn|fluid piano|fluier|flumpet|flute|flute arrangements|fluteophone|flutonette|flûte d\'amour|foghorn|FOH engineer|foot stomper|foot tapping|fortepiano|fou|founder|four string banjo|four-course bouzouki|fractal art|frame drum|Franglo concertina|free reeds|French horn|fretless banjo|fretless bass|fretless guitar|fretless zither|fretted dulcimer|friction drum|friction idiophones|front cover art|front cover photography|fruja|frula|fuhun|fujara|funde|furruco|futozao shamisen|futujara|fuyara|fuzz|fyell|G clarinet|G whistle|gachi|gadulka|gaffer|gaida|gaita|gaita asturiana|gaita charra|gaita de caboclinho|gaita de foles|gaita hembra|gaita macho|gaita ponto|gaita transmontana|gajdica|gaklab|gallal|gambang kayu|Game Boy|game call|gamelan|gandang|gandharvi|gang vocals|gangkoqui|gangsa|gangsa gong|gangsa kantilan|gangsa metallophone|gangsa pemadé|ganza|gaohu|gaoyinruan|garden rake|gardon|Garifuna drum|garklein recorder|garmon|gasba|Gbedu|gemshorn|gendér|gendér barung|gendér panerus|general assistant|general producer|general sound producer|general supervisor|gentorak|geomungo|German concertina|ghatam|ghaychak|ghungroo|gidjak|gitouki|gittern|glass harmonica|glass harp|glass marimba|Glissando Headjoint flute|Glissentar|glockenspiel|glossolalia|goat horn trumpet|goblet drum|goje|gome|gong|gorosu|gottan|goura|gourd banjo|graffiti|grage|graile|gralla|gralla baixa|gralla curta|gralla dolça|gralla llarga|gralla subbaixa|gramophone|grand piano|grande bourbonnaise|grandes cornemuses du Centre|granular synthesizer|graphic design|graphics|graphics coordinator|graphics layout|graw|great bass crumhorn|great Highland bagpipes|Greek baglama|grip|groovebox|group|growls|guacharaca|guache|guan|guasá|guayo|gudastviri|gudok|guest|guest speaker|guide-chant|guitalele|guitalin|guitar|guitar loops|guitar phím lõm|guitar recording engineer|guitar synthesizer|guitar technician|guitar-o-lin|Guitaret|guitarra conchera|guitarra de golpe|guitarra-da-terra micaelense|guitarra-da-terra terceirense|guitarrino|guitarro|guitjo|guitolão|guitorgan|gumbass|gungon|guqin|gusle|gusli|gut-string guitar|guzheng|gwoka|gyaling|gyil|güira|güiro|h\'arpeggione|Hadjira|haegeum|hair stylist|hair stylist assistant|halldorophone|hambone|hammer|hammered dulcimer|Hammond organ|hand gong|hand percussion|handbells|handclaps|Hang|hapi drum|hard drives|Hardanger d\'amore|hardingfele|harmonic cannon|harmonica|harmonies|harmonium|harmony composer|harp|harp guitar|harp-lute|harpejji|harpsichord|Harryphone|harsh vocals|haute-contre|Hawaiian guitar|hayashi|head of creative|headless tambourine|headphones|hearpe|heckel-clarina|Heckelphone|hegelung|helicon|heligonka|hi-hat|hichiriki|highland hornpipe|hindehoo|hirtenschalmei|homemade instruments|hooked harp|hooligan drums|horagai|horn|horn arrangements|hosho|hosozao shamisen|host|hot fountain pen|huapanguera|hubcap|hulusi|hummel|humming|Hungarian citera|hunting horn|huobosi|huqin|hurdy gurdy|huēhuētl|hyang bipa|hype man|hyperbass flute|hyōshigi|härjedalspipa|hümmelchen|idioglottic reed|idiophones|ieta|igil|ikh khuur|illustration|ilu|image consultant|image editor|image selection|images|immersive mixing engineer|imzad|inbetween animation checker|inbetween animator|incantation|Indian harmonium|Indian slide guitar|Indian tambura|Innato flute|innenklavier|inner design|inner photography|inner sleeve photography|insert design|instructor|instrument maintenance|instrument technician|instrument tuning|instrumentation|instruments|instruments recording engineer|international marketing|interviewee|interviewer|intimacy coordinator|intonarumori|iPad|iPod|ipu|Irish bouzouki|Irish flute|Irish tenor banjo|isitontolo|itótele|iyá|jal tarang|jaleo|jam block|jaminator|jang sae-nap|janggu|Jankó keyboard|jarana huasteca|jarana jarocha|jarana primera|jarana segunda|jauram|jawbone|jawsaphone|jazzophone|jejy voatavo|jeli n\'goni|jengglong|jentreng|Jew\'s harp|jewelry|jez kernei|jib operator|jing|jouhikko|jouras|jublag|jug|jungga|junggeum|junghaegeum|junjung|jushichi-gen|jwago|jīnghú|k\'lông pút|kabosy|kabuli rebab|kacapi|kacapi indung|kacapi rincik|kachapitar|kaganu|kagurabue|kalyuka|kamalen n\'goni|kaman|kamayacha|kamānche|kane|kangling|kanjira|kanklės|kannel|kanonaki|kanrang|kantele|kanun|Kaoss Pad|karinding|karinian|kartal|kaser|kaval|kawala|kayagum|kayamb|kazoo|Kazooka|kaşık|kebero|kecrek|kecèr|kemenche|kempli|kempul|kendang lanang|kengirge|kenken|kenkeni|kenong|kepyak|kethuk|key animator|key grip|key hair stylist|key makeup|keyboard arrangements|keyboard programming|keyboard sitar|keyboard technician|keyboards|keymonica harmonica|keyolin|keytar|kha dae-kha bart|khaen|khaen baet|khaen jet|khanwe|khapchyk|khloy|khlui|khomok|khoomei|khulsan khuur|khurtal|khuuchir|kick drum|kick snare|kidumbak|kissar|kit violin|kitchen utensils|kkwaenggwari|klavifon|klaxon|klentong|knee slapping|knife|kobyz|kobza|kokiriko|kokle|kokyū|kologo|koncovka|kong vong toch|konghou|konnakol|kontra|kontrasípos duda|kopuz|kora|Korean jabara|kortholt|kotamo|koto|krachappi|krar|kroboto|kromaatiline kannel|kroncong|kse diev|kubing|kubyz|kuduhorn|kudüm|kugikly|kuhmoongo|kukkopilli|kulcapi|kulintang|kunstharmonium|kutiriba|kutirindingo|kutiro|kutiyapi|kyam|kyl kyiak|kyêma|kèn|kōauau|kūchō|kơ ní|Labanoro dūda|label assistant director|label design|label director|lagerphone|lali|lambe|lamellate Jew\'s harp|lamellophones|langden|langeleik|langspil|language consultant|language instructor|laouto|lap pedal steel guitar|lap steel|laser harp|laterna|Latin percussion|launeddas|lavta|layout|layout restoration|laúd|lead arranger|lead CG artist|lead composer|lead compositor|lead dancer|lead guitar|lead tenor vocals|lead vocals|leader|leading actor|legal|leona|lepenelauta|Leslie speaker|librettist|light board operator|lighting|lighting assistant|lighting designer|lighting director|lighting operator|limbi|line producer|liner notes|liner notes design|liner notes editor|liner notes translator|lingm|Linn LM-1|LinnStrument|liquindi|lira|lira da braccio|lirone|lithophone|litungu|liuqin|live coding|live electronics|live producer|live recording crew|live recording engineer|live sampling|live sound engineer|live vocal processing engineer|llautë|location coordinator|location manager|location scout|log drum|logger|logistics|logo|lokanga bara|lokolé|long string drone|long string instrument|loops|loudspeaker|lounga|low D whistle|low whistle|Lowrey organ|ludaya|luikku|lujon|Lumatone keyboard|lumzdelis|lur|lurk|lusheng|lute|lute guitar|lute-harpsichord|lyra|lyra viol|lyre|lyric baritone vocals|lyric tenor vocals|lyrical concept|lyricist|Lyricon|lyrics consultant|lyrics translator|låtfiol|låtmandola|Léode|lõõtspill|m\'bung m\'bung|M4|madal|magnetic cartridge|magnetic resonator piano|Mahai Metak|makeup|makeup assistant|makhoyane|makwa|male soprano vocals|MalletKAT|mallets|malta|management desk|manager|mando guitar|mandobass|mandocello|mandol|mandola|mandolin|mandolin-banjo|mandolino|mandoliny|mandolone|mandolute|mandora|mandozither|manga|mangala vadya|manicurist|manipulation|manipulation assistant|manzello|mapping|maracas|maracones|marching drums|marching trombone|marimba|marimba de chonta|marimbaphone|marimbau|marketing|marketing assistant|marketing cooperation|marketing director|marketing planner|Martinshorn|Marxophone|marímbula|masankop|masenko|mastering consultant|mastering coordinator|mastering engineer|matchbox|matófono|mazanki|mazhar|mbira|MC|media manager|medieval harp|megaphone|mejoranera|mellophone|mellophonium|Mellotron|melodeon|melodeon accordion|melodeon organ|melodica|membranophones|merchandiser|metal pipes|metallophones|metronome|Mexican guitarrón|Mexican tambora|Mexican vihuela|meydan sazı|mezzo-soprano saxophone|mezzo-soprano vocals|mi-solo guitar|Micromoog|microphone|microtonal bass guitar|microtonal electric guitar|microtonal guitar|MIDI|MIDI controller|MIDI programming|milanolo|military band|military snare drum|mime|mini 12-string guitar|MiniDisc|Minimoog|miraj|mirwās|misattribution|mixing assistant|mixing consultant|mixing coordinator|mixing engineer|mizwid|mišnice|mobile phone|model|modular synthesizer|mohan veena|mohoceño|monitor engineer|monkey stick|monochord|Monome grid|moo box|Moodswinger|Moog|Moog Liberation|Moog Taurus bass|mora-oud|moraharpa|morchunga|morin khuur|moringa|morsing|motion graphics design|motorized devices|mouth music|mouth speaker|mouthpiece|movement director|MPC|mridangam|mukkur|multi audio engineer|multi-instrumentalist|murgu|musette|musette Béchonnet|music box|music contractor|music designer|music director|music librarian|music production director|music programming|music supervisor|musical assistant|musical bow|musician coordinator|mute cornett|muyuz kernei|mwanzi|mänkeri|mùyú|müsa|n\'goni|n\'vike|nafīr|nagada|nagado-daiko|nagaswaram|Nagoya Harp|nai|nail violin|nakers|naqareh|naqos|narration|narsinga|nasal chorus|Native American flute|nattuvangam talam|natural horn|natural trumpet|nağara|ndehou|ndzedze|Nepali flute|Nepali sarangi|ney|ngoma|ngombi|nickelodeon|niju-gen|no-input mixing board|noh utai|nohkan|noise|noise generator|Northumbrian pipes|Norwegian lyre|nose flute|nose organ|Novachord|Novation Launchpad|novel|NS/Stick|Nyabinghi drums|nyangile|nyatiti|nyckelharpa|o\'ele\'n strings|objects|oboe|oboe d\'amore|oboe da caccia|ocarina|Ocean drum|ochlebky|octave mandola|octave splitter|octave violin|octobass|octophone|offline editing|okónkolo|olifant|omele méta|Omnichord|ondes Martenot|Ondioline|online editing|ophicleide|optical synthesizers|Optigan|Optron|orchestra|orchestral accompaniment|orchestral arrangements|orchestral percussion|Orchestron|organ|organetto|organistrum|orpharion|orutu|oscillator|Otamatone|oud|oungum|overdrive|overtone flute|overtone singing|ožragis|p\'iri|package coordinator|package design|packaging|packaging art direction|Paetzold recorder|page turner|pahu|paimensoittu|painting|pakhawaj|palheta|palitos|palmas|Pamiri rubab|Pamiri tanbur|Pamiri tar|pan flute|pandeiro|pandero cuadrado de Peñaparda|pandero jarocho|pandur|pandura|panduri|panhuēhuētl|pansori aniri|pansori gosu|Papoose|Paraguayan harp|parai|pardessus de viole|parkapzuk|parkour|patsu|Pedabro|pedal accordion|pedal harp|pedal keyboard|pedal piano|pedal steel guitar|pedals|pena|pencilina|penny whistle|pentarpa|penyacah|pepa|percuphone|percussion|percussion arrangements|percussion programming|percussive dance|percussive objects|percuteria|performance supervisor|performer|Persian bagpipe|phaser|Philicorda|phin|phin nam tao|phin pia|phonograph|photographic assistant|photography|phototypesetting|physiophonograph|phách|pi joom|Pianet|piano|piano accordion|piano arrangements|piano harp|piano recording engineer|piano technician|piano wire|pianola|pianolin|pibgorn|piccolo|piccolo Anglo concertina|piccolo balalaika|piccolo bass|piccolo guitar|piccolo oboe|piccolo trombone|piccolo trumpet|pickup|pifana|piffero|pifre|Pikasso guitar|pinkillo|pipa|pipe|pipe organ|piri|pistoñ|pitch pipe|pitched percussion|pito herreño|piva|pixel art|pixiphone|pkhachich|pku|placeholder art|planner|planning adviser|plastic bucket|plate reverb|plating engineer|playback engineer|Playtron|plectrum guitar|pleneras|plosive aerophones|pocket cornet|pocket trumpet|podorythmie|poet|poica|Polymoog|polyphonia harmonica|polyphonic synthesizer|pommer|pone pon|Pontic kemenche|pook|popping|portative organ|portrait photography|Portuguese cavaquinho|Portuguese guitar|positive organ|post horn|post-production|post-production assistant|post-production manager|post-production supervisor|poster design|pots|pots and pans|practice chanter|practice goose|prato-e-faca|pre-production|preaca|precision driver|premastering engineer|premixing engineer|prepared bass guitar|prepared double bass|prepared drums|prepared guitar|prepared harpsichord|prepared piano|prepared Sardinian guitar|preret|presenter|press release|prim|prima balalaika|principal bass|principal cello|principal dancer|principal flute|principal viola|prkno|Pro Tools|processing|producer|product coordinator|product design|product manager|product producer|production|production assistant|production consultant|production control|production cooperator|production coordinator|production desk|production director|production engineer|production manager|production supervisor|programming|programming assistant|project assistant|project coordination|project producer|project supervisor|Projectron|promotion chief|promotion desk|promotion supervisor|proofreader|Prophet 5|Prophet-10|props|prosvirelka|psalmodicon|psalterium|psaltery|pseudo-organ|pshina|public address technician|public relations|publicist|publisher|Puerto Rican cuatro|Puerto Rican tres|puik-puik|puili|pungi|puppet designer|puppeteer|purring|putipù|PVC pipes|pyngyr|pyrotechnician|pythagorean harp|pyzhatka|pūtōrino|qamlapsh|qanbūs|qiben|qilaut|qing|qinqin|qraqeb|quadraphant|quartara|quena|quenacho|Quindola|quinto|quinton|quitiplás|rabeca|rabel|rackett|radio|radio transmitter|raft zither|rahvakannel|rainstick|rajão|ranat ek|rap|rap arrangements|ratchet|rattle|rauschpfeife|ravanhatta|ravanne|rawap|re-editing|re-recording engineer|re-recording mixer|Reactable|reamping|rearranger|rebab|rebana|rebec|rebolo|recitation|record executive|recorder|recording assistant|recording coordinator|recording director|recording engineer|recording equipment|recording manager|recording producer|recording supervisor|recordings|redactor|reed organ|reed trumpet|regal|reissue supervisor|release operator|remastering engineer|remixer|remixing engineer|renaissance guitar|Renaissance violin|rendering|repeater|repinique|repique de mão|requinto guitar|requinto jarocho|research|resident|resistor|resonator guitar|resonator mandolin|reverb|reverse flugelhorn|reyong|rhaita|rhamani|Rhodes|rhymes|rhythm guitar|rhythm programming|rhythm section|rhythm section arranger|rhythm sticks|ribbon reed|Richter-tuned harmonica|ride cymbal|rim-blown flutes|rindik|ring modulator|riq|roadie|rocar|Roman bells|rommelpot|rondador|roneat ek|ronroco|rosem|roto-tom|rozhok|ruan|rubarp|rubber bands|rudra veena|Rumorarmonio|runner|Russian guitar|rute|ryuteki|sabar|sabar n\'der|sabaro|sac de gemecs|sackbut|saenghwang|saggeypo|salamuri|salo|salpinx|saluang|Samchillian|samica|samjuk|sample clearance|sample preparation|sampler|sampling|sanba|sandpaper blocks|sangban|sanshin|santoor|santur|sanxian|sapeh|Sardinian guitar|sarinda|sarod|saron|saron barung|saron demung|saron panerus|saron wayang|sarrusophone|sarune|sasando|sassa|satar|sato|satârâ|saung|saw|saw sam sai|saw u|saxello|saxhorn|saxobone|saxonette|saxophone|saz|sazabo|scanning|scat|scenographer|scetavajasse|scheitholt|Schrammelharmonika|schreierpfeifen|Schwyzerörgeli|schäferpfeife|score preparation|score reconstruction|Scottish smallpipes|Scottish snare drum|Scottish tenor drum|scraper|scratching|screenprint|script supervisor|scriptwriter|scythe|se|Seaboard|second assistant camera|second assistant director|second cello|second lighting assistant|second tenor vocals|second unit director|second viola|second violin|seeds|sekunda balalaika|selector|self-oscillating drum|semi-acoustic guitar|Sensory Percussion|seperewa|sequencer|sequencing|serp|serpent|serpent Forveille|serraggia|serunai|session manager|session musician|session vocalist|set builder|set designer|set dresser|set manager|setar|setor|seul|Shah Kaman|shahi baaja|shakers|shakubyōshi|shakuhachi|shamisen|shantu|shanz|shargia|shawm|shehnai|shekeres|shells|sheng|sherter|shime-daiko|shinobue|shishi-odoshi|shofar|shoor|shrieks|shuangqing|shulberry|shurangiz|shvi|shyngyrash|shō|sico|sign-language interpreter|sikulu|simbing|simsimiyya|singing bowls|single reed|single-headed dhol|single-stringed zithers|sintir|Sioux drum|sipsi|siren|sirenette|sistrum|sitar|sitar guitar|sitarla|sitello|siter|six string banjo|sixian|skratji|skudučiai|sleeve|sleeve coordinator|sleeve design|sleeve notes|sleeve photography|sleigh bells|slenthem|slide bass|slide clarinet|slide guitar|slide piano log|slide saxophone|slide whistle|slit drum|smart guitar|snare drum|social media manager|soft drink can|sogeum|sogo|sohaegeum|Solina|soloist|Soma pipe|somporing|song lang|song titles|songwriter|sopilka|sopranino clarinet|sopranino rauschpfeife|sopranino recorder|sopranino saxophone|sopranino schreierpfeifen|sopranissimo saxophone|soprano clarinet|soprano cornamuse|soprano cornet|soprano crumhorn|soprano dulcian|soprano flute|soprano guitar|soprano psaltery|soprano rebec|soprano recorder|soprano saxophone|soprano schreierpfeifen|soprano trombone|soprano violin|soprano vocals|sound|sound A&R|sound composer|sound consultant|sound coordinator|sound creator|sound designer|sound director|sound editor|sound effects|sound effects programming|sound icon|sound manager|sound operator|sound planner|sound producer|sound programming|sound sculpture|sound supervisor|sound support|souravli|source material supplier|sousaphone|Spanish guitar|Spanish vihuela|spark|special coordinator|special effects|special effects makeup|special effects supervisor|spilåpipa|spinet|spinet harpsichord|spinet piano|spinning drum|splash cymbal|spoken word|sponsor|spoons|spring drum|spring güiro|spring reverb|square piano|squeezebox|sruti box|stabule|stage director|stage engineer|stage producer|steadicam|steadicam assistant|steel drum|steel guitar|steel tongue drum|steel-string acoustic guitar|stem mastering|stereographer|stick dulcimer|stick zither|StikHarpe|stomp box|stones|story|storyboard artist|straight alto saxophone|straight tenor saxophone|street organ|string arrangements|string drum guitar|string engineer|string recording engineer|string synthesizer|strings|strings contractor|strings orchestrator|stritch|Stroh violin|structure writer|studio assistant|studio coordinator|studio personnel|stunt coordinator|stunt performer|stunt rigger|stylist|stylist assistant|stylophone|sub-contrabass balalaika|subcontrabass tubax|subtitles|subu|sueng|sugudu|suka|suling|sundatang|sundri|suona|Superbone|supervising producer|supervisor|surbahar|surdo|suupeli|Suzuki Andes|svirel|swarmandal|swarsangam|Swedish säckpipa|swing|symphonie|Synclavier|Syndrum|synthesizer|synthesizer manipulation|synthesizer operator|synthesizer pads|synthesizer programming|synthetic vocals|system engineer|sáo|sārangī|sīgǔ|t\'bel|taal|taawahekan|tabla|tabla tarang|tablak|table-top guitar|tabor|tabor pipe|tack piano|taegum|taepyeongso|Tahitian ukulele|taika|taiko|tailor|taishōgoto|talempong|talent agent|talharpa|talk box|talking drum|talutt|tam tam|tama|tamba|tambin|tambooro|tambor alegre|tambor llamador|tambor repicador|tambori|tamborim|tambour|tambouras|tambourine|tambura|tamburaško čelo|tamburello|tamburello marchigiano|tamburi|tamburica|tammorra|tanbou|tanbur|tanburag|tangent piano|tanjore|Tannerin|tantan|Taos drum|tap dancer|tap guitar|tape delay|tape loops|tape operator|tape replay keyboard|tapes|taphon|tar|tara quena|taraban|tarawangsa|Tarhu|tarija|tarima|tarka|tarol|tarota|tasha|taus|tav shvi|tavil|tañador|TB-303|tbilat|tea chest bass|technical assistant|technical director|technical production|technical supervisor|telegraph key|telenka|telephone|television|television producer|temple blocks|tenor banjo|tenor bass|tenor cornamuse|tenor cornett|tenor crumhorn|tenor drums|tenor dulcian|tenor guitar|tenor oboe|tenor pan|tenor psaltery|tenor rackett|tenor rauschpfeife|tenor recorder|tenor saxophone|tenor trombone|tenor ukulele|tenor viol|tenor violin|tenor vocals|tenora|Tenori-on|tenoroon|teponaztli|terraphone|tetsu-zutsu|teueikan|thammátama|theater organ|theorbo|theremin|third assistant camera|third assistant director|thon|three-course bouzouki|throat singing|thumbnail designer|thunder|thunder sheet|ti bwa|tianqin|Tibetan singing bell|tible|tifa|tilinkó|timba|timbal|timbales|timbalitos|timbrel|timpani|timple|tina|tindé|tingsha|tinya|tiorbino|tiple|tiptar|title card designer|title translation|titles|tlalpanhuēhuētl|tlapitzalli|to\'ere|TogaMan GuitarViol|tololoche|tom-tom|tonbak|Tonette|tongatong|tonkori|tonkorongh|topshur|torban|torototela|torupill|toubeleki|Touch Guitar|TouchMe|toudri|tour manager|touxian|toy clarinet|toy drums|toy guitar|toy instruments|toy keyboard|toy piano|toy saxophone|toy synthesizer|toy trumpet|toy xylophone|toys|tracanholas|track art|track commentary|tracking engineer|traditional dhol|train whistle|transcriber|transferring|translator|transpositeur|transverse flute|transverse mirliton flutes|transverse shakuhachi|transverso|trash can|Trautonium|treatments|treble Anglo concertina|treble flute|treble recorder|treble viol|treble violin|treble vocals|trembita|tremolo|tremoloa|tres|tres-dos|triangle|tribute to|triccheballacche|tricordia|trikitixa|trimba|triple guitar pan|triple harp|tro|tromba marina|trombone|trombonium|tromboon|trombophone|trompa de Ribagorça|Tronichord|trough zither|trumpbone|trumpet|trupé|trutruca|tréculas|trống chầu|trống cơm|tsampouna|Tsugaru shamisen|tsuzumi|tuba|tubaphone|Tubax|tube|tube drums|Tubon|tubular bells|tulum|tumba|tumur khuur|tun|tungna|tungso|tuning fork|turntable|turtle shells|tussefløyte|tuyug|tuyuk shoor|txalaparta|txistu|tyamko|tympanum|typesetting|typewriter|typography|tárogató|tār|u-bolt|uchiwa-daiko|udu|ugly stick|uhadi|uilleann pipes|ukulele|umakhweyana|umtshingo|umuduri|unit still photographer|unitar|unpitched percussion|upright piano|vaccine|vacuum cleaner|valdimbula|valide trombone|valiha|valve trombone|valve-slide trombone hybrids|valved cimbasso|variable tension chordophones|Variophone|Varitone|VCR|veena|Venezuelan cuatro|Venezuelan tambora|venu|veuze|VFX|VFX coordinator|VFX creative director|VFX producer|VFX supervisor|Vibra-Slap|Vibrandoneon|vibraphone|Vibratosax|vichitra veena|video assist operator|video commissioner|video concept|video director|video editing|video post-production|video producer|video production coordinator|video technician|videographer|vielle|viol|viola|viola amarantina|viola baixo|viola bastarda|viola beiroa|viola braguesa|viola caipira|viola caiçara|viola campaniça|viola cubana|viola d\'amore|viola de cocho|viola de fado|viola dinâmica|viole d\'Orphée|Violectra|violin|violin d\'amore|violin octet family|violin uke|violino grande|violone|virginals|virtual audio producer|vision mixer|visual collage|visual coordinator|Vitar|vivo|VJ|vocal arrangements|vocal coach|vocal consultant|vocal contractor|vocal direction|vocal editor|vocal effects|vocal engineer|vocal mixing|vocal percussion|vocal producer|vocal programming|vocal recording engineer|Vocaloid|vocals|vocoder|voice actor|voice flute|volynka|vozembouch|VR producer|vuvuzela|väikekannel|Wagner tuba|wah-wah|wah-wah pedal|wah-wah tube|walaycho|waldzither|walkie-talkie|wankara|wardrobe stylist|Warr Guitar|washboard|washint|washtub bass|wassakhoumba|water drums|water flute|watercolor|Waterphone|Wavedrum|website staff|Weissenborn|Welsh bagpipes|Western concert flute|whip|whirligig|whirling aerophones|whistle|whistling|white noise|willow flute|wind chimes|wind controller|wind gong|wind machine|wind wand|winds|wine glasses|wire viola|wobble board|wolgeum|wood blocks|wood chimes|wood flute|wooden frog|wooden horn trumpet|Woodrow|woodwind arrangements|woodwinds|wrench|writer|Wurlitzer|Xaphoon|xeremia|xiao|xiaoruan|xirula|xomus|xun|xylophone|Xylosynth|yakumo-goto|yanggeum|yangqin|yatga|yaylı tanbur|yehu|yelling|yodeling|yokobue|yoochin|yotsutake|yu|yueqin|yunluo|zabumba|zabumbateria|zambomba|zampogna|zampoña|zapateado|zena|zerbaghali|Zetland pipes|zeze|zhaleika|zhonghu|zhongruan|zhu|zhuxian|zither|Zube Tube|zuffolo|zukra|zurna|złóbcoki|çeng|çifteli|çöğür saz|çığırtma|épinette des Vosges|üçtelli sazı|čelović|đàn bầu|đàn gáo|đàn môi|đàn nguyệt|đàn nhị|đàn sến|đàn t\'rưng|đàn ta lư|đàn tam|đàn tam thập lục|đàn tranh|đàn tính|đàn tứ|đàn tỳ bà|đàn đáy|ģīga|ōdaiko|ōtsuzumi|šupelka|ūžynė'.split('|').map((x) => [x.toLowerCase(), x]));
  // ruoli Discogs (senza "By") -> ruoli Rym, quando il nome è diverso
  const ROLE_MAP = { 'technician': 'technical assistant', 'digital master': 'mastering engineer', 'digital mastering': 'mastering engineer', 'master': 'mastering engineer', 'cover photo': 'photography', 'artwork & design': 'design', 'all music': 'composer', 'all tracks written': 'songwriter', 'mastered': 'mastering engineer', 'mastering': 'mastering engineer', 'remastered': 'remastering engineer', 'remastering': 'remastering engineer', 'lacquer cut': 'cutting engineer', 'cut': 'cutting engineer', 'dmm cut': 'direct metal mastering', 'mixed': 'mixing engineer', 'mixing': 'mixing engineer', 'mix': 'mixing engineer', 'assistant mixed': 'mixing assistant', 'additional mixed': 'additional mixing engineer', 'recorded': 'recording engineer', 'recording': 'recording engineer', 'engineered': 'engineer', 'assistant engineered': 'assistant engineer', 'remix': 'remixer', 'remixed': 'remixer', 'featuring': 'featured', 'voice': 'vocals', 'vocal': 'vocals', 'guest vocals': 'vocals', 'programmed': 'programming', 'arranged': 'arranger', 'arrangement': 'arranger', 'orchestrated': 'arranger', 'written': 'songwriter', 'songwriter': 'songwriter', 'lyrics': 'lyricist', 'words': 'lyricist', 'text': 'lyricist', 'libretto': 'librettist', 'music': 'composer', 'composed': 'composer', 'composition': 'composer', 'score': 'composer', 'artwork': 'art', 'cover': 'cover art', 'cover artwork': 'cover art', 'photo': 'photography', 'photographs': 'photography', 'paintings': 'painting', 'designed': 'design', 'sleeve design': 'sleeve design', 'illustrated': 'illustration', 'layout': 'layout', 'dj mix': 'DJ mixing', 'mixed dj': 'DJ mixing', 'turntables': 'turntable', 'scratches': 'scratching', 'turntablism': 'scratching', 'edited': 'editing', 'edit': 'editing', 'compiled': 'compiler', 'compilation': 'compiler', 'hosted': 'host', 'presented': 'presenter', 'directed': 'director', 'film director': 'director', 'narrator': 'narration', 'narrated': 'narration', 'translated': 'translator', 'translation': 'translator', 'notes': 'liner notes', 'a&r': 'artists and repertoire', 'management': 'manager', 'managed': 'manager', 'sound design': 'sound designer', 'upright bass': 'double bass', 'contrabass': 'double bass', 'acoustic bass': 'double bass', 'lap steel guitar': 'lap steel', 'shaker': 'shakers', 'beatbox': 'beat box', 'human beatbox': 'beat box', 'all instruments': 'instruments', 'synth': 'synthesizer', 'synthesizers': 'synthesizer', 'keyboard': 'keyboards', 'samples': 'sampling', 'field recording': 'field recordings', 'tape': 'tapes', 'post production': 'post-production', 'band leader': 'leader', 'bandleader': 'leader', 'choir master': 'choirmaster', 'chorus master': 'choirmaster', 'executive-producer': 'executive producer', 'producer [executive]': 'executive producer', 'additional production': 'additional producer', 'co-produced': 'co-producer', 'produced': 'producer', 'liner notes': 'liner notes', 'spoken word': 'spoken word', 'speech': 'spoken word', 'mc': 'MC', 'emcee': 'MC', 'rapper': 'rap', 'handclaps': 'handclaps', 'claps': 'handclaps' };
  const unknownRoles = new Set();
  // musica elettronica/club: "Written-By" resta "writer" (chi firma un brano strumentale non è un songwriter)
  const isClub = () => /\b(electronic|house|techno|electro|trance|minimal|drum n bass|drum & bass|jungle|breakbeat|breaks|dubstep|garage|disco|idm|ambient|downtempo|dance|edm|hardcore|hardstyle|bass music|club)\b/i.test((D.genres || []).concat(D.styles || []).join(' '));
  function rymRole(r) {
    const role = rymRole0(r);
    if (role === 'songwriter' && /^\s*written/i.test(r || '') && isClub()) return 'writer';
    return role;
  }
  function rymRole0(r) {
    const x = (r || '').replace(/\[\s*uncredited\s*\]/i, '').replace(/\s+/g, ' ').trim();
    if (!x) return '';
    const norm = (t) => t.toLowerCase().replace(/[\s-]by$/, '').trim();
    const find = (t) => { const k = norm(t); const a = ROLE_MAP[k] || k; return RYM_ROLES.get(a.toLowerCase()) || null; };
    // "Vocals [Backing]" -> "backing vocals", "Engineer [Mastering]" -> "mastering engineer"
    const br = x.match(/^(.*?)\s*\[([^\]]+)\]$/);
    const cands = [];
    if (br) {
      const base = norm(br[1]);
      br[2].split(',').map((d) => d.trim().toLowerCase()).filter(Boolean).forEach((d) => { cands.push(d + ' ' + base, d + ' ' + (ROLE_MAP[base] || base), d); });
      cands.push(br[1]);
    } else cands.push(x);
    for (const c of cands) { const f = find(c); if (f) return f; }
    // ruolo che Rym non ha: niente riga di credito, solo un avviso nei Dettagli
    const k = norm(br ? br[1] : x);
    unknownRoles.add(k);
    return '';
  }
  // tracce Discogs ("A1 to B3, B5") -> Rym: intervalli con "-" che non attraversano lati o dischi (wiki §18.3)
  function rymTracks(spec, T) {
    if (!spec) return '';
    const byDisc = discTracks(spec, T);
    if (byDisc) return byDisc;
    const rows = T.tracks.filter((t) => !t.header);
    const key = (p) => String(p || '').trim().toUpperCase().replace(/\.$/, '');
    const idx = new Map();
    rows.forEach((t, i) => { if (!idx.has(key(t.orig))) idx.set(key(t.orig), i); });
    const picked = new Set();
    let ok = true;
    spec.split(/\s*,\s*/).forEach((part) => {
      const r = part.split(/\s+to\s+/i);
      const a = idx.get(key(r[0])), b = r.length > 1 ? idx.get(key(r[1])) : a;
      if (a == null || b == null) { ok = false; return; }
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(i);
    });
    if (!ok || !picked.size) return spec.replace(/\s+to\s+/gi, '-');
    return trackSpans(picked, rows);
  }
  // indici di tracce -> "1, 2", "1-3", "A1, B2"
  function trackSpans(picked, rows) {
    const unit = (p) => (String(p).match(/^([A-Z]+|\d+(?=\.))/) || [''])[0];
    const list = [...picked].sort((x, y) => x - y);
    const out = [];
    let start = null, prev = null;
    // due tracce di fila: "1, 2" (come nelle release ben compilate); da tre in su "1-3"
    const span = (a, b) => (a === b ? rows[a].pos : b === a + 1 ? rows[a].pos + ', ' + rows[b].pos : rows[a].pos + '-' + rows[b].pos);
    list.forEach((i) => {
      if (start != null && i === prev + 1 && unit(rows[i].pos) === unit(rows[start].pos)) { prev = i; return; }
      if (start != null) out.push(span(start, prev));
      start = prev = i;
    });
    if (start != null) out.push(span(start, prev));
    return out.join(', ');
  }
  // crediti per disco ("Vol. 1 & 2", "CD1", "Disc 3-12"): un intervallo per disco, dalla prima all'ultima traccia (wiki §18.3: niente intervalli tra supporti)
  function discTracks(spec, T) {
    const m = String(spec).trim().match(/^(?:vol(?:ume)?s?\.?|cds?|discs?|disks?|dvds?)\s*(.+)$/i);
    if (!m || !/^\d/.test(m[1])) return '';
    // volume -> disco dalle intestazioni ("Volume 12 …" seguita da 13.1); altrimenti volume N = disco N
    const vols = [];
    let pend = null;
    T.tracks.forEach((t) => {
      const h = t.header && String(t.title || '').replace(/\[\/?b\]/g, '').match(/^(?:vol(?:ume)?\.?|cd|disc|disk)\s*(\d+[a-z]?)\b/i);
      if (h) { pend = h[1].toLowerCase(); return; }
      const dm = !t.header && String(t.orig || '').match(/^(\d+)[.-]\d+/);
      if (pend && dm) { vols.push({ v: pend, disc: dm[1] }); pend = null; }
    });
    const discOf = (v) => (vols.find((x) => x.v === v) || {}).disc || v.replace(/\D+$/, '');
    const order = vols.map((x) => x.v);
    const discs = [];
    m[1].split(/\s*(?:,|&|\band\b|\+)\s*/i).forEach((part) => {
      const r = part.trim().toLowerCase().split(/\s*(?:-|–|\bto\b)\s*/);
      if (r.length === 2 && order.includes(r[0]) && order.includes(r[1])) order.slice(order.indexOf(r[0]), order.indexOf(r[1]) + 1).forEach((v) => discs.push(discOf(v)));
      else if (r.length === 2 && /^\d+$/.test(r[0]) && /^\d+$/.test(r[1])) { for (let i = +r[0]; i <= +r[1]; i++) discs.push(discOf(String(i))); }
      else if (r[0]) discs.push(discOf(r[0]));
    });
    const rows = T.tracks.filter((t) => !t.header);
    const out = [];
    for (const dsc of [...new Set(discs)]) {
      const list = rows.filter((t) => (String(t.orig || '').match(/^(\d+)[.-]\d+/) || [])[1] === dsc);
      if (!list.length) return '';
      out.push(list.length === 1 ? list[0].pos : list[0].pos + '-' + list[list.length - 1].pos);
    }
    return out.join(', ');
  }
  // "(Nome Remix)", "(A & B Re-Edit)", "(Edit by X)", "Brano - Nome Remix": chi ha fatto la versione e con che ruolo Rym
  const V_KEY = 'remix(?:ed)?|re-?mix|rmx|re-?edit|edit|re-?work(?:ed)?|dub';
  // parole che descrivono la versione, in coda al nome ("Joe Blow Extended Remix") || words that describe the version, after the name
  const V_TAIL = /^(?:extended|vocal|vocals|instrumental|radio|club|dub|original|short|full|long|vip|acapp?ella|unreleased|alternate|alternative|alt\.?|special|bonus|mix|edit|re-?edit|version|remix|rework|rmx|reprise|\d+"|(?:19|20)\d\d|['’]\d\d)$/i;
  // parole comuni che da sole non sono un nome ("Deep Dub", "Late Night Edit") || common words that are not a name by themselves
  const V_WORDS = new Set(('the a an my your his her our in on of for from to with at and & n official album single maxi short long full extended original main vocal vocals instrumental acapella acappella radio club clubby dub dubby dubbed mix mixes remix remixed edit edited re-edit rework version reprise vip dj live studio demo early final first second third new old classic classical film movie video tv cinema clean dirty explicit uk us usa european euro digital vinyl cd tape cassette lp ep unreleased uncut uncensored promo street underground warehouse bonus special alternate alternative alt secret lost rare private exclusive limited festival party dance dancefloor floor disco house deep acid jazz jazzy funk funky soul soulful latin afro tribal dark light hard soft slow fast late night nite day morning evening afternoon summer winter spring autumn midnight sunset sunrise beach pool space spacey cosmic balearic techno trance ambient garage electro electronic breakbeat breaks break jungle minimal percussion percussive drum drums drumless bass bassline beat beats piano guitar strings string sax synth organ orchestral acoustic electric chill chillout lounge downtempo after hours afterhours warm warmup peak time tool tools super mega ultra big little mini heavy raw rough smooth sexy love summer\'s italian french german spanish english japanese american british berlin detroit chicago london paris milano roma ibiza new york part pt no vol one two three stereo mono clear dream dreamy sleepy').split(' '));
  function versionNames(who0) {
    let who = String(who0 || '').replace(/^\s*(?:feat\.?|ft\.?|featuring)\s+/i, '').replace(/^["“]|["”]$/g, '').trim();
    const known = releaseNames();
    const cut = (x) => { let w = x.split(/\s+/); while (w.length > 1 && !known.includes(nameKey(w.join(' '))) && V_TAIL.test(w[w.length - 1])) w = w.slice(0, -1); return w.join(' '); };
    const generic = (x) => { const w = x.toLowerCase().replace(/[^\p{L}\p{N}&\s'-]/gu, '').split(/\s+/).filter(Boolean); return !w.length || w.every((y) => V_WORDS.has(y) || /^\d+$/.test(y) || /^['’]s$/.test(y)); };
    who = cut(who);
    // "Joe Blow's Late Night Remix"
    const ps = who.match(/^(.+?)['’]s\s+(.+)$/);
    if (ps && generic(ps[2]) && (/\s/.test(ps[1]) || known.includes(nameKey(ps[1])))) who = ps[1];
    who = who.replace(/['’]s$/i, '');
    // due o più autori: "A ft. B", "A & B", "A, B & C"; "Kruder & Dorfmeister" (nomi di una parola sola, sconosciuti) resta unito || two or more authors; one-word unknown names stay together
    const out = [];
    who.split(/\s+(?:feat\.?|ft\.?|featuring|vs\.?|x(?!\s*[&,+]))\s+/i).forEach((seg) => {
      const H = hideNames(seg);
      const p = H.text.split(/\s*,\s*|\s+(?:&|and|\+)\s+/i).map((y) => H.show(y).trim()).filter(Boolean);
      const keep = p.length < 2 || p.some((y) => /^the\s/i.test(y)) || (p.every((y) => !/\s/.test(y)) && !p.some((y) => known.includes(nameKey(y))));
      (keep ? [seg.trim()] : p).forEach((y) => { const z = cut(y); const dj = /^(?:dj|mc)\s+\S+/i.test(z) && !/^dj\s+(?:edit|mix|tools?|friendly|only)$/i.test(z); if (z && (known.includes(nameKey(z)) || dj || !generic(z))) out.push(z); });
    });
    return out;
  }
  function versionAuthors(title, extra) {
    const x = String(title || '');
    const song = nameKey(genericTitle(x));
    const parts = [...x.matchAll(/[(\[]([^()\[\]]+)[)\]]/g)].flatMap((m) => m[1].split(/\s+[-–\/]\s+/)).map((y) => y.trim());
    const tail = x.match(/\s[-–]\s+([^-–()\[\]]+)$/);
    if (tail && !parts.length) parts.push(tail[1].trim());
    const known = releaseNames().concat(extra || []), out = [];
    parts.forEach((inner) => {
      const by = inner.match(/^(remix(?:ed)?|re-?edit(?:ed)?|edit(?:ed)?|re-?work(?:ed)?)\s+by\s+(.+)$/i);
      const m = by ? [by[0], by[2], by[1]] : inner.match(new RegExp('^(.+?)\\s+(' + V_KEY + ')(?:\\s+(?:edit|mix|dub|version|instrumental|extended|reprise|radio|short|long|vocal|[\'’]?\\d+|i{2,3}|iv|(?:pt|part|vol)\\.?\\s*\\d+))*$', 'i'));
      if (!m) return;
      versionNames(m[1]).map((y) => y.replace(/(\s(?:&|and)\s)the\b/, '$1The')).forEach((name) => {
        const k = nameKey(name), isKnown = known.includes(k);
        // "(Rainfall Dub)": è il nome del brano || it is the name of the song
        if (!isKnown && song && (song === k || (' ' + song + ' ').includes(' ' + k + ' '))) return;
        // "(Deep Blue Dub)", "(B. Boy's Shoutin' Dub)": di solito non è una persona; solo nomi già presenti nella release || usually not a person: only names already in the release
        if (/^dub$/i.test(m[2]) && !isKnown) return;
        const role = /edit/i.test(m[2]) ? 're-editing' : 'remixer';
        if (!out.some((o) => o.name === name && o.role === role)) out.push({ name, role });
      });
    });
    return out;
  }
  function creditLines(T) {
    unknownRoles.clear();
    const vaRel = releaseMode().mode === 'va';
    const groups = new Map(), special = new Map();
    const rowsAll = T.tracks.filter((t) => !t.header);
    // posizioni Rym già pronte ("A1", "A1-A3, B1") unite in ordine, senza ripetizioni
    const joinPos = (list) => {
      const picked = new Set();
      const ix = (p) => rowsAll.findIndex((t) => t.pos === p);
      const ok = list.join(', ').split(/\s*,\s*/).filter(Boolean).every((p) => {
        let a = ix(p), b = a;
        if (a < 0) { const m = p.match(/^(.+?)-(.+)$/); if (!m) return false; a = ix(m[1]); b = ix(m[2]); }
        if (a < 0 || b < 0) return false;
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(i);
        return true;
      });
      return ok && picked.size ? trackSpans(picked, rowsAll) : [...new Set(list)].join(', ');
    };
    const addSpecial = (name, role, tracks) => {
      splitNames(name).forEach((n) => {
        const k = n.toLowerCase() + '|' + role;
        if (!special.has(k)) special.set(k, { name: n, roles: [role], tracks: [], all: false });
        const x = special.get(k);
        if (tracks) x.tracks.push(tracks); else x.all = true;
      });
    };
    // più persone in un solo nome ("Nile Rodgers, Bernard Edwards", come danno Deezer e Apple Music): una riga per persona; non si dividono i gruppi ("Earth, Wind & Fire", "Bob Marley & The Wailers")
    const people = (n) => {
      const p = String(n || '').split(/\s*,\s*|\s+&\s+|\s+and\s+|\s*\/\s*|\s*;\s*/).map((x) => x.trim()).filter(Boolean);
      return p.length >= 2 && p.every((x) => /\S\s+\S/.test(x) && !/^the\s/i.test(x)) ? p : [n];
    };
    (D.creditList || []).flatMap((c) => people(c.name).map((name) => Object.assign({}, c, { name }))).forEach((c) => {
      const tracks = rymTracks(c.tracks, T);
      c.role.split(/,\s*(?![^\[]*\])/).forEach((r) => {
        // classica: i ruoli di composizione vanno sulle opere; gli altri ruoli della stessa persona restano
        if (D.classical && COMPOSE_ROLE.test(r.trim())) return;
        // nei V/A chi presenta o seleziona la raccolta è il "compiler" di Rym
        const role = COMPILER_ROLE.test(r) && !c.tracks && vaRel ? 'compiler' : rymRole(r);
        if (!role) return;
        if (role === 'featured' || role === 'guest') return addSpecial(c.name, role, tracks);
        const k = c.name.toLowerCase() + '|' + tracks;
        if (!groups.has(k)) groups.set(k, { name: c.name, roles: [], tracks, raw: c.tracks || '' });
        const g = groups.get(k);
        if (!g.roles.includes(role)) g.roles.push(role);
      });
    });
    // autori delle versioni dai titoli: "(Nome Remix)", "(A ft. B Rework)" -> remixer, "(Nome Edit)" -> re-editing; non le versioni dell'artista stesso né chi ha già quel credito sulla fonte
    {
      const known = new Set((D.creditList || []).filter((c) => /remix|edit|rework|version|mix(ed)?\b.*\bversion/i.test(c.role || '') && !/^mixed/i.test(c.role || '')).map((c) => nameKey(c.name)));
      const own = [D.artist, D.artistSearch].concat((D.artistsList || []).map((a) => a.name)).filter((x) => x && !isVarious(x)).map(nameKey);
      const made = new Map();
      const rowsV = T.tracks.filter((t) => !t.header);
      // chi firma un remix può firmare anche un "Dub" nello stesso disco || whoever signs a remix may also sign a "Dub" on the same record
      const signed = rowsV.flatMap((t) => versionAuthors(t.plain || t.title || '')).map((v) => nameKey(v.name));
      rowsV.forEach((t) => {
        const mine = own.concat(mainArtists(t).map(nameKey)); // un ospite può anche firmare il remix || a guest may also sign the remix
        versionAuthors(t.plain || t.title || '', signed).forEach(({ name, role }) => {
          const k = nameKey(name);
          if (known.has(k) || mine.includes(k)) return;
          const key = k + '|' + role;
          if (!made.has(key)) made.set(key, { name, role, pos: [] });
          made.get(key).pos.push(t.orig || t.pos);
        });
      });
      made.forEach((x) => {
        const raw = [...new Set(x.pos)].join(', ');
        const tracks = rymTracks(raw, T) || raw;
        const k = x.name.toLowerCase() + '|' + tracks;
        if (!groups.has(k)) groups.set(k, { name: x.name, roles: [x.role], tracks, raw });
        else if (!groups.get(k).roles.includes(x.role)) groups.get(k).roles.push(x.role);
      });
    }
    // ospiti scritti nel nome dell'artista della traccia ("A feat. B - Titolo"): riga "featured", senza doppioni
    T.tracks.filter((t) => !t.header).forEach((t) => {
      const L = splitLead(t.artist);
      if (L.kind === 'feat' || L.kind === 'with') addSpecial(L.rest.replace(/\s+(?:pres\.?|presents)\s+.*$/i, ''), L.kind === 'feat' ? 'featured' : 'guest', t.pos);
    });
    T.featured.forEach((f) => addSpecial(f.who, 'featured', f.pos));
    T.guests.forEach((g) => addSpecial(g.who, 'guest', g.pos));
    (T.producers || []).forEach((g) => { if (!(D.creditList || []).some((c) => /^produc/i.test(c.role || '') && nameKey(c.name) === nameKey(g.who))) addSpecial(g.who, 'producer', g.pos); });
    const R = releaseMode();
    R.featured.forEach((n) => addSpecial(n, 'featured', ''));
    R.guests.forEach((n) => addSpecial(n, 'guest', ''));
    // stesso artista con gli stessi ruoli su tracce diverse: una sola riga con le tracce unite ("A, B")
    const merged = new Map();
    groups.forEach((g) => {
      const k = g.name.toLowerCase() + '|' + [...g.roles].sort().join(',') + '|' + (g.tracks ? 't' : 'all');
      const m = merged.get(k);
      if (!m) { merged.set(k, Object.assign({}, g)); return; }
      m.raw = [m.raw, g.raw].filter(Boolean).join(', ');
      m.tracks = rymTracks(m.raw, T) || [m.tracks, g.tracks].filter(Boolean).join(', ');
    });
    return [...merged.values()].map(({ name, roles, tracks }) => ({ name, roles, tracks }))
      .concat([...special.values()].map((x) => ({ name: x.name, roles: x.roles, tracks: x.all ? '' : joinPos(x.tracks) })));
  }
  // Righe di credito in testo semplice; 🔍 cerca l'artista. L'artista scelto vale per tutto il documento: crediti e tracklist con lo stesso nome
  let pendingLink = null, creditObs = null, linking = false;
  const links = new Map(); // nome -> { code, rymName } || name -> { code, rymName }
  const codeId = (code) => (String(code).match(/\d+/) || [''])[0];
  const creditEl = (k, n) => document.getElementById('credits_' + k + '_' + n);
  // memoria degli artisti collegati: codice sulla fonte ("d123" su Discogs) -> [codice Rym, nome Rym]. Resta in Tampermonkey; senza un codice affidabile (Bandcamp, Apple Music, Deezer) non si ricorda nulla, per non confondere gli omonimi
  // memory of the linked artists: source id ("d123" on Discogs) -> [Rym id, Rym name]. It stays in Tampermonkey; without a reliable id (Bandcamp, Apple Music, Deezer) nothing is remembered, so namesakes are not mixed up
  const MEM = 'postino_artists';
  const readMem = () => { try { const o = JSON.parse(GM_getValue(MEM) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } };
  const saveMem = (m) => { try { GM_setValue(MEM, JSON.stringify(m)); } catch (e) { /* - */ } };
  // codice sulla fonte di un nome; due artisti con lo stesso nome nel disco: nessuno || source id of a name; two artists with the same name on the record: none
  let idIndex = null, idOwner = null;
  function sourceId(name) {
    if (idOwner !== D) {
      idIndex = new Map(); idOwner = D;
      ((D && D.artistIds) || []).forEach(([n, id]) => { const k = looseKey(n) || nameKey(n); if (!idIndex.has(k)) idIndex.set(k, new Set()); idIndex.get(k).add(id); });
    }
    const ids = idIndex.get(looseKey(name) || nameKey(name));
    return ids && ids.size === 1 ? [...ids][0] : '';
  }
  function remember(name, code, rymName) {
    const id = sourceId(name), c = codeId(code);
    if (!id || !c) return;
    const mem = readMem(), r = String(rymName || ''), old = mem[id];
    if (old && old[0] === c && (old[1] === r || !r)) return;
    delete mem[id]; // il più recente va in fondo || the newest goes last
    mem[id] = [c, r];
    const keys = Object.keys(mem);
    keys.slice(0, Math.max(0, keys.length - 5000)).forEach((k) => { delete mem[k]; });
    saveMem(mem);
  }
  function forget(name) { const id = sourceId(name), mem = readMem(); if (id && mem[id]) { delete mem[id]; saveMem(mem); } }
  // artisti scelti in "File under" || artists picked in "File under"
  function rememberFiled() {
    filedArtists().forEach((f) => ((D && D.artistIds) || []).filter(([n]) => [f.name, f.alt].some((y) => y && sameName(y, n))).forEach(([n]) => remember(n, f.code, f.name)));
  }
  // artisti collegati in passato: tracklist subito, crediti quando si aggiungono; restituisce i nomi || artists linked in the past
  function linkRemembered() {
    const mem = readMem(), names = new Map();
    if (!Object.keys(mem).length) return [];
    const inTracks = new Set((D.tracks || []).flatMap((t) => (t.artist ? splitArtists(t.artist).filter((x, i) => i % 2 === 0).concat(t.artist) : [])).map((x) => looseKey(x)));
    ((D && D.artistIds) || []).forEach(([n]) => {
      const x = mem[sourceId(n)], k = nameKey(n);
      if (!Array.isArray(x) || !/^\d+$/.test(x[0]) || names.has(k)) return;
      names.set(k, n);
      const code = '[Artist' + x[0] + ']';
      links.set(k, { name: n, code, rymName: x[1] });
      linking = true;
      try { if (inTracks.has(looseKey(n))) replaceTrackArtist(n, code, x[1], true); } finally { linking = false; }
    });
    return [...names.values()];
  }
  // codice corretto a mano ("[Artist1]" -> "[Artist2]", o di nuovo il nome): vale dappertutto e aggiorna la memoria || code fixed by hand: applied everywhere, the memory too
  function changeCode(from, to) {
    const hit = [...links.values()].filter((x) => codeId(x.code) === from);
    if (!hit.length) return;
    hit.forEach((x) => { links.delete(nameKey(x.name)); if (!to) forget(x.name); });
    if (!to) return;
    const re = new RegExp('\\[Artist' + from + '(?=[,\\]])', 'g'), put = (el) => { const v = el.value.replace(re, '[Artist' + to); if (v !== el.value) setVal(el, v); };
    linking = true;
    try {
      document.querySelectorAll('input[id^="track_track_title"], #creditsx input[id^="credits_artist_"]').forEach(put);
      if ($('#track_advanced')) put($('#track_advanced'));
    } finally { linking = false; }
    hit.forEach((x) => { links.set(nameKey(x.name), { name: x.name, code: '[Artist' + to + ']', rymName: '' }); remember(x.name, '[Artist' + to + ']', ''); });
  }
  // riga nuova con l'artista collegato, creata dalle funzioni di Rym, al posto di quella in testo semplice || new line with the linked artist, made by Rym's own functions, in place of the plain-text one
  function relinkLine(n, code, rymName) {
    const old = creditEl('artist', n);
    if (!old) return false;
    const printed = old.value.trim(), roles = (creditEl('roles', n) || {}).value || '', tracks = (creditEl('tracks', n) || {}).value || '';
    try { W.addCredit('a', codeId(code), String(rymName || printed).replace(/[<>&"]/g, ' ').trim(), n); } catch (e) { return false; }
    const k = W.credits_num, a = creditEl('artist', k);
    if (!a || k === n) return false;
    const li = document.getElementById('credits_' + k);
    if (li) li.dataset.drym = '1';
    setVal(a, codeFor(code, printed, rymName));
    setVal(creditEl('roles', k), roles);
    setVal(creditEl('tracks', k), tracks);
    try { W.deleteCredit(n); } catch (e) { /* - */ }
    if (touched.credits.includes(n)) touched.credits = touched.credits.map((x) => (x === n ? k : x));
    return true;
  }
  function linkCredits(name, code, rymName) {
    let k = 0;
    [...document.querySelectorAll('#creditsx input[id^="credits_artist_"]')].forEach((el) => {
      const v = el.value.trim();
      if (!v || isCodeTok(v) || !sameName(v, name)) return;
      if (relinkLine(+el.id.replace(/\D+/g, ''), code, rymName)) k++;
    });
    return k;
  }
  function linkEverywhere(name, code, rymName) {
    if (!name || !/^\[Artist\d+\]$/.test(code)) return;
    links.set(nameKey(name), { name, code, rymName });
    remember(name, code, rymName);
    let t = 0, c = 0;
    linking = true;
    try { t = replaceTrackArtist(name, code, rymName); c = linkCredits(name, code, rymName); } finally { linking = false; }
    if (t || c) toast(say('Collegato: ', 'Linked: ') + name + ' → ' + code + ' (' + t + say(' tracce, ', ' tracks, ') + c + say(' crediti)', ' credits)'));
  }
  // artista già collegato (scelto prima, o in "File under") || artist already linked (picked before, or in "File under")
  function linkOf(name) {
    const l = links.get(nameKey(name)) || [...links.values()].find((x) => sameName(x.name, name));
    if (l) return l;
    const f = filedArtists().find((x) => [x.name, x.alt].some((y) => y && sameName(y, name)));
    return f ? { code: f.code, rymName: f.name || name } : null;
  }
  function addCreditLines(lines) {
    if (typeof W.addCredit !== 'function') return toast(say('Funzione crediti di Rym non trovata.', 'Rym credits function not found.'), false);
    lines.forEach((ln) => {
      try { W.addCredit(0, 'XXX', ''); } catch (e) { return; }
      const n = W.credits_num;
      const a = creditEl('artist', n);
      if (!a) return;
      const li = document.getElementById('credits_' + n);
      if (li) li.dataset.drym = '1';
      const L = linkOf(ln.name);
      if (L) a.value = ln.name; else setVal(a, ln.name);
      setVal(creditEl('roles', n), ln.roles.join(', '));
      setVal(creditEl('tracks', n), ln.tracks);
      touched.credits.push(n);
      if (L && relinkLine(n, L.code, L.rymName)) return;
      if (li) {
        const s = document.createElement('a');
        s.href = 'javascript:void(0)'; s.textContent = ' 🔍'; s.title = say('Cerca e collega l\'artista', 'Search and link the artist');
        s.addEventListener('click', () => {
          pendingLink = n; pendingTrack = null;
          const who = a.value.trim() || ln.name;
          setVal($('#credit_searchterm'), who);
          const fr = $('#creditlist'); // stessa URL di searchCredits() di Rym / same URL as Rym's searchCredits()
          if (fr) fr.src = '/go/searchcredits?searchterm=' + encodeURIComponent(who);
        });
        (li.querySelector('.credits_artist') || li).appendChild(s);
      }
    });
    watchCreditLinks();
    toast(say('Crediti aggiunti: ', 'Credits added: ') + lines.length);
  }
  function watchCreditLinks() {
    const ul = $('#creditsx');
    if (!ul || creditObs) return;
    creditObs = new MutationObserver((list) => {
      const added = list.flatMap((m) => [...m.addedNodes]).filter((x) => x.nodeType === 1 && /^credits_\d+$/.test(x.id) && !x.dataset.drym && x.isConnected);
      added.forEach((li) => {
        const n = +li.id.replace(/\D+/g, '');
        const a = creditEl('artist', n);
        if (!a || !/^\[Artist\d+\]$/.test(a.value.trim())) return;
        li.dataset.drym = '1';
        const code = a.value.trim();
        const forTrack = pendingTrack, forLine = pendingLink;
        pendingTrack = null; pendingLink = null;
        // nome Rym dall'anteprima del credito (può arrivare un attimo dopo): se è diverso, "[ArtistNNN,Nome stampato]"
        let tries = 0;
        const done = () => {
          const pv = document.getElementById('credits_artist_' + n + '_preview');
          const rymName = pv ? pv.textContent.trim() : '';
          if (pv && !rymName && tries++ < 8) { setTimeout(done, 200); return; }
          if (forTrack != null) {
            // 🔍 nella tracklist: il risultato scelto non è un credito in più || 🔍 in the tracklist: the picked result is not one more credit
            try { W.deleteCredit(n); } catch (e) { /* - */ }
            linkEverywhere(forTrack, code, rymName);
          } else if (forLine != null && creditEl('artist', forLine)) {
            const who = creditEl('artist', forLine).value.trim();
            try { W.deleteCredit(n); } catch (e) { /* - */ }
            if (isCodeTok(who)) return;
            linkEverywhere(who, code, rymName);
          } else if (rymName) linkEverywhere(rymName, code, rymName); // credito aggiunto a mano || credit added by hand
        };
        done();
      });
    });
    creditObs.observe(ul, { childList: true });
    // codice scritto a mano in una riga di credito al posto del nome: vale per tutte le voci
    const was = new WeakMap();
    ul.addEventListener('focusin', (e) => { if (/^credits_artist_\d+$/.test(e.target.id || '')) was.set(e.target, e.target.value.trim()); });
    ul.addEventListener('change', (e) => {
      if (linking || !was.has(e.target)) return;
      const old = was.get(e.target), now = e.target.value.trim();
      was.set(e.target, now);
      typedCode(old, now);
    });
  }
  // nome sostituito a mano da "[ArtistNNN]" o "[ArtistNNN,Nome]" || name replaced by hand with "[ArtistNNN]" or "[ArtistNNN,Name]"
  function typedCode(old, now) {
    const m = String(now || '').trim().match(/^\[Artist(\d+)(,[^\]]*)?\]$/);
    const o = String(old || '').trim().match(/^\[Artist(\d+)(,[^\]]*)?\]$/);
    if (o) { if (!m || m[1] !== o[1]) changeCode(o[1], m ? m[1] : ''); return; }
    if (!m || !old || isCodeTok(old) || !/[\p{L}\p{N}]/u.test(old)) return;
    linkEverywhere(old.trim(), '[Artist' + m[1] + ']', m[2] ? '\u0000' : '');
  }

  // Split e collab: quando un artista compare in "File under", nella tracklist "Nome - Titolo" diventa "[ArtistNNN] - Titolo"
  const nameKey = (x) => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s*(&|\band\b|\+)\s*/g, ' & ').replace(/\s+/g, ' ').trim();
  // anche "[ArtistNNN,Nome alternativo]": si confronta sia il nome Rym sia quello alternativo
  function filedArtists() {
    return [...document.querySelectorAll('#filed_under_performerx li')].map((li) => {
      const raw = ((li.querySelector('input[type=text]') || {}).value || '').trim();
      const m = raw.match(/^\[Artist(\d+)(?:,([^\]]+))?\]$/);
      const a = li.querySelector('.filed_under_artist_preview a, .filed_under_artist_preview');
      return m ? { code: '[Artist' + m[1] + ']', name: a ? a.textContent.trim() : '', alt: (m[2] || '').trim() } : null;
    }).filter((x) => x && (x.name || x.alt));
  }
  function linkFiledCredits() {
    let n = 0;
    linking = true;
    try { filedArtists().forEach((f) => [...new Set([f.name, f.alt].filter(Boolean))].forEach((x) => { n += linkCredits(x, f.code, f.name || x); })); } finally { linking = false; }
    return n;
  }
  function linkTrackArtists() {
    const fa = filedArtists();
    if (!fa.length) return 0;
    let n = 0;
    // ogni nome dell'artista della traccia ("A & B") si collega da sé; con un nome Rym diverso si tiene quello stampato
    const swap = (title) => {
      const m = String(title || '').match(/^(.+?)\s+-\s+(.+)$/);
      if (!m) return title;
      let hit = false;
      const names = (x) => [x.name, x.alt].filter(Boolean);
      const findA = (p) => fa.find((x) => names(x).some((n) => nameKey(n) === nameKey(p))) || fa.find((x) => names(x).some((n) => sameName(n, p)));
      const whole = findA(m[1]);
      const parts = whole ? [m[1]] : splitArtists(m[1]);
      const out = parts.map((p, i) => {
        if (i % 2 || isCodeTok(p) || !p.trim()) return p;
        const f = findA(p);
        if (!f) return p;
        hit = true;
        const lead = p.match(/^\s*/)[0], trail = p.match(/\s*$/)[0];
        // con un nome alternativo nel file under si scrive sempre il nome stampato: "[ArtistNNN,Nome]"
        return lead + (f.alt && (!f.name || nameKey(p) !== nameKey(f.name)) ? f.code.replace(/\]$/, ',' + p.trim() + ']') : codeFor(f.code, p, f.name)) + trail;
      }).join('');
      if (!hit) return title;
      n++;
      return out + ' - ' + m[2];
    };
    document.querySelectorAll('input[id^="track_track_title"]').forEach((el) => { if (isHeadRow(el)) return; const v = swap(el.value); if (v !== el.value) setVal(el, v); });
    const adv = $('#track_advanced');
    if (adv && adv.value) {
      const v = adv.value.split('\n').map((l) => { const p = l.split('|'); if (p.length > 1 && p[0].trim() && !/^\s*\[b\]/i.test(p[1])) p[1] = swap(p[1]); return p.join('|'); }).join('\n');
      if (v !== adv.value) setVal(adv, v);
    }
    return n;
  }
  // V/A e simili: 🔍 accanto a ogni artista ancora in testo nella tracklist (vista Simple)
  let pendingTrack = null, decorating = false, trackObs = null, lastT = null;
  let wantCollab = null, collabProfile = '';
  const mismatchLines = new Set();
  // campi del nome accreditato: al cambio si ricontrolla l'avviso "pagina di un altro artista"
  let creditedWatch = false;
  function watchCredited() {
    if (creditedWatch) return;
    const els = ['#credited_name_specified', '#credited_firstname', '#credited_lastname'].map((x) => $(x)).filter(Boolean);
    if (!els.length) return;
    creditedWatch = true;
    let t = 0;
    els.forEach((el) => ['change', 'input', 'click'].forEach((ev) => el.addEventListener(ev, () => { clearTimeout(t); t = setTimeout(() => { if (panel && panel.isConnected) renderPanel(); }, 400); })));
  }
  const pendingUncredited = new Set();
  // classica: 🔍 apre la ricerca "work" di Rym; l'opera scelta sostituisce la riga ("[WorkNNN,titolo come stampato]")
  let pendingWork = null, shortcutHooked = false;
  function hookShortcut() {
    if (shortcutHooked || typeof W.createShortcut !== 'function') return;
    shortcutHooked = true;
    const orig = W.createShortcut;
    W.createShortcut = function (type, id, text) {
      if (pendingWork && type === 'r') {
        const { el, label } = pendingWork;
        pendingWork = null;
        const same = text != null && fold(text).trim() === fold(label).trim();
        setVal(el, '[Work' + id + (label && !same ? ',' + label : '') + ']');
        try { W.closeShortcut(); } catch (e) { /* - */ }
        decorateTracks();
        return undefined;
      }
      return orig.apply(this, arguments);
    };
  }
  const plainTitle = (v) => String(v || '').replace(/\[\/?b\]/gi, '').trim();
  function workTerm(el, inputs) {
    const i = inputs.indexOf(el);
    const rows = lastT && lastT.tracks.length === inputs.length ? lastT.tracks : null;
    const r = rows ? rows[i] : null;
    let work = r ? r.mbWork || r.work : plainTitle(el.value);
    // niente anni, "(World Premiere Recording)" e simili: la ricerca Rym li ignora
    work = plainTitle(work).replace(/\((?:[^()]*\d{4}[^()]*|[^()]*(?:recording|premiere|live)[^()]*)\)/gi, '').replace(/\s{2,}/g, ' ').trim();
    const comp = r && r.composer ? r.composer.replace(/\s*\(\d+\)$/, '').split(/\s+/).pop() : '';
    return (comp ? comp + ' ' : '') + work;
  }
  function prefillShortcut(term) {
    const fr = $('#shortcutsearchframe');
    if (!fr) return;
    let tries = 0;
    const tick = () => {
      tries++;
      let done = false;
      try {
        const doc = fr.contentDocument;
        const inp = doc && doc.querySelector('input[type=text], input[type=search]');
        if (inp) {
          inp.value = term;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          if (inp.form) { if (inp.form.requestSubmit) inp.form.requestSubmit(); else inp.form.submit(); }
          else inp.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', keyCode: 13, which: 13, bubbles: true }));
          done = true;
        }
      } catch (e) { done = true; }
      if (!done && tries < 20) setTimeout(tick, 250);
    };
    setTimeout(tick, 300);
  }
  function openWork(el, term) {
    hookShortcut();
    pendingWork = { el, label: plainTitle(el.value) };
    try { W.setCurrentElement(el.id); } catch (e) { /* - */ }
    try { W.openShortcut(el); W.viewshortcut('shortcutwork', ''); } catch (e) { /* - */ }
    try { GM_setClipboard(term); } catch (e) { /* - */ }
    prefillShortcut(term);
    toast(say('Cerca l\'opera: ', 'Search the work: ') + term);
  }
  function decorateWorks() {
    const inputs = [...document.querySelectorAll('input[id^="track_track_title"]')];
    inputs.forEach((el) => {
      if (/^\s*\[Work\d+/i.test(el.value || '') || !plainTitle(el.value)) return;
      const a = document.createElement('a');
      a.className = 'drym_tl'; a.href = 'javascript:void(0)'; a.textContent = '🔍';
      a.title = say('Cerca l\'opera su Rym e collegala', 'Search the work on Rym and link it');
      css(a, { marginLeft: '4px', textDecoration: 'none', fontSize: '12px' });
      a.addEventListener('click', () => openWork(el, workTerm(el, inputs)));
      el.parentNode.appendChild(a);
    });
  }
  // separatori tra artisti; la virgola dentro "[Artist123,Nome]" non conta
  const SEP = /(\s*(?:&|,(?![^\[]*\])|\s+and\s+|\s+vs\.?\s+|\s+x\s+(?![&,]))\s*)/i;
  // indici pari = nomi, dispari = separatori; ospiti e "Presents ..." contano come separatore: restano testo, senza lente
  const splitArtists = (str) => { const L = splitLead(str); const H = hideNames(L.lead); const p = H.text.split(SEP).map((y) => H.show(y)); return L.kind ? p.concat(L.sep + L.rest) : p; };
  const isCodeTok = (p) => /^\[Artist\d+(,[^\]]*)?\]$/.test(String(p || '').trim());
  // confronto tollerante tra nomi: senza "The" iniziale, punteggiatura e accenti
  const looseKey = (x) => fold(x).replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
  // nome Rym diverso da quello stampato: "[ArtistNNN,Nome stampato]"
  const codeFor = (code, printed, rymName) => (rymName && printed && printed.trim() !== rymName.trim() && nameKey(printed) !== nameKey(rymName) ? code.replace(/\]$/, ',' + printed.trim() + ']') : code);
  const isHeadRow = (el) => /^\s*\[b\]/i.test(el.value || '') || !((document.getElementById(el.id.replace('title', 'number')) || {}).value || '').trim();
  const sameName = (a, b) => { const x = nameKey(a), y = nameKey(b); if (!x || !y) return false; const p = looseKey(a); return x === y || (!!p && p === looseKey(b)); };
  function replaceTrackArtist(name, code, rymName, quiet) {
    let n = 0;
    const swap = (title) => {
      const m = String(title || '').match(/^(.+?)\s+-\s+(.+)$/);
      if (!m) return title;
      const parts = sameName(m[1], name) ? [m[1]] : splitArtists(m[1]);
      let hit = false;
      const out = parts.map((p, i) => (i % 2 === 0 && !isCodeTok(p) && sameName(p, name) ? (hit = true, p.match(/^\s*/)[0] + codeFor(code, p, rymName) + p.match(/\s*$/)[0]) : p)).join('');
      if (!hit) return title;
      n++;
      return out + ' - ' + m[2];
    };
    document.querySelectorAll('input[id^="track_track_title"]').forEach((el) => { if (isHeadRow(el)) return; const v = swap(el.value); if (v !== el.value) setVal(el, v); });
    const adv = $('#track_advanced');
    if (adv && adv.value) {
      const v = adv.value.split('\n').map((l) => { const p = l.split('|'); if (p.length > 1 && p[0].trim() && !/^\s*\[b\]/i.test(p[1])) p[1] = swap(p[1]); return p.join('|'); }).join('\n');
      if (v !== adv.value) setVal(adv, v);
    }
    if (!quiet) decorateTracks();
    return n;
  }
  function decorateTracks() {
    if (decorating) return;
    decorating = true;
    try {
      document.querySelectorAll('.drym_tl').forEach((x) => x.remove());
      if (D && D.classical) { decorateWorks(); return; }
      document.querySelectorAll('input[id^="track_track_title"]').forEach((el) => {
        // righe di sezione ("[b]Love & Liberty - A Cantata[/b]") e righe senza numero: niente lente
        if (isHeadRow(el)) return;
        const m = String(el.value || '').match(/^(.+?)\s+-\s+.+$/);
        if (!m) return;
        splitArtists(m[1]).filter((p, i) => i % 2 === 0 && p.trim() && !isCodeTok(p)).forEach((name) => {
          const a = document.createElement('a');
          a.className = 'drym_tl'; a.href = 'javascript:void(0)'; a.textContent = '🔍';
          a.title = say('Cerca ', 'Search ') + name.trim() + say(' e collegalo in tracklist e crediti', ' and link it in tracklist and credits');
          css(a, { marginLeft: '4px', textDecoration: 'none', fontSize: '12px' });
          a.addEventListener('click', () => {
            pendingTrack = name.trim(); pendingLink = null;
            watchCreditLinks();
            setVal($('#credit_searchterm'), pendingTrack);
            const fr = $('#creditlist');
            if (fr) fr.src = '/go/searchcredits?searchterm=' + encodeURIComponent(pendingTrack);
            toast(say('Scegli "', 'Pick "') + pendingTrack + say('" nella ricerca crediti a destra', '" in the credits search on the right'));
          });
          el.parentNode.appendChild(a);
        });
      });
    } finally { decorating = false; }
  }
  function watchTracks() {
    const box = $('#tracks_simp') || $('#tracks');
    if (!box || trackObs) return;
    let t = null;
    // si ignorano le modifiche fatte dalle lenti stesse (altrimenti il pannello si ridisegnerebbe all'infinito)
    const ours = (n) => n.nodeType === 1 && n.classList.contains('drym_tl');
    trackObs = new MutationObserver((list) => {
      if (list.every((m) => [...m.addedNodes, ...m.removedNodes].every(ours))) return;
      clearTimeout(t); t = setTimeout(decorateTracks, 300);
    });
    trackObs.observe(box, { childList: true, subtree: true });
    // codice scritto a mano in una traccia ("[ArtistNNN] - Titolo"): vale per tutte le voci con quel nome
    const was = new WeakMap();
    box.addEventListener('focusin', (e) => { if (/^track_track_title/.test(e.target.id || '')) was.set(e.target, e.target.value); });
    box.addEventListener('change', (e) => {
      clearTimeout(t); t = setTimeout(decorateTracks, 300);
      if (linking || !was.has(e.target) || (D && D.classical)) return;
      const cut = (x) => { const m = String(x || '').match(/^(.+?)\s+-\s+.+$/); return m ? m[1] : ''; };
      const a = cut(was.get(e.target)), b = cut(e.target.value);
      was.set(e.target, e.target.value);
      if (!a || !b || a === b) return;
      if (isCodeTok(b)) { typedCode(a, b); return; }
      const p = splitArtists(a), q = splitArtists(b);
      if (p.length === q.length) p.forEach((x, i) => { if (i % 2 === 0 && x !== q[i]) typedCode(x, q[i]); });
    });
  }
  let filedObs = null;
  function watchFiledUnder() {
    const ul = $('#filed_under_performerx');
    if (!ul || filedObs) return;
    // se l'utente cambia a mano il tipo di collaborazione, lo script non lo tocca più
    form.querySelectorAll('input[type=radio][name="collab_type"]').forEach((r) => r.addEventListener('click', (e) => { if (e.isTrusted) wantCollab = null; }));
    filedObs = new MutationObserver(() => {
      // Rym rimette il tipo di collaborazione quando cambia il file under: lo si riapplica (salvo scelta dell'utente)
      if (wantCollab && radioVal('collab_type') !== wantCollab) clickRadio('collab_type', wantCollab);
      // collaborazione: con il profilo "A & B" già scelto, i singoli artisti aggiunti dopo sono non accreditati
      if (collabProfile) {
        const lis = [...ul.querySelectorAll('li')];
        const raw = (li) => { const a = li.querySelector('.filed_under_artist_preview'); return a ? a.textContent.trim() : ''; };
        const isProf = (x) => !!x && (norm(x) === norm(collabProfile) || /&|\sand\s|\s\+\s/i.test(x));
        if (lis.some((li) => isProf(raw(li)))) lis.forEach((li) => {
          const x = raw(li), cb = li.querySelector('input[type=checkbox][id*="name_credit"]');
          if (x && !isProf(x) && cb && cb.checked && !li.dataset.drymUncred) { li.dataset.drymUncred = '1'; cb.click(); }
        });
      }
      if (pendingUncredited.size) {
        ul.querySelectorAll('li').forEach((li) => {
          const a = li.querySelector('.filed_under_artist_preview');
          const cb = li.querySelector('input[type=checkbox][id*="name_credit"]');
          const k = a ? norm(a.textContent) : '';
          const hit = k && [...pendingUncredited].find((p) => p === k || p.includes(k) || k.includes(p));
          if (hit && cb) { pendingUncredited.delete(hit); if (cb.checked) cb.click(); }
        });
      }
      rememberFiled();
      const inCredits = linkFiledCredits();
      if (linkTrackArtists() || inCredits) { decorateTracks(); toast(say('Artisti collegati nella tracklist e nei crediti', 'Artists linked in the tracklist and in the credits')); }
    });
    filedObs.observe(ul, { childList: true, subtree: true });
  }

  // Edizione fisica venduta su Bandcamp: la stessa release diventa un'issue fisica
  function applyPhysical(p) {
    const txt = [p.name, p.type, p.desc].filter(Boolean).join(', ');
    const fmtName = p.format || (/vinyl|\blp\b|record|7"|10"|12"/i.test(txt) ? 'Vinyl' : /cassette|tape/i.test(txt) ? 'Cassette' : /\bcd\b|compact disc/i.test(txt) ? 'CD' : '');
    if (!fmtName) return toast(say('Formato dell\'edizione non riconosciuto.', 'Edition format not recognised.'), false);
    const descs = [];
    const sz = txt.match(/\b(7|10|12)\s*(?:"|''|”|-?inch\b|in\b)/i);
    if (fmtName === 'Vinyl') { if (sz) descs.push(sz[1] + '"'); else if (/\blp\b/i.test(txt)) descs.push('LP'); }
    if (/\blimited\b/i.test(txt) || p.edition) descs.push('Limited Edition');
    if (/\bnumbered\b/i.test(txt)) descs.push('Numbered');
    const [y, m, d] = (p.date || '').split('-');
    D = Object.assign({}, D, {
      formatName: fmtName, descriptions: descs, formatTexts: [txt], vinylTexts: fmtName === 'Vinyl' ? [p.desc || p.name] : [],
      lossless: false, streaming: false, streamingOnly: false, downloadUnknown: false, noArt: false,
      labels: (D.labels || []).map((l) => Object.assign({}, l, { catno: p.catno || '', noCat: !p.catno })),
      year: y || D.year, month: y ? (m || '') : D.month, day: y ? (d || '') : D.day,
      country: countryFromLocation(D.labelLocation), physicalApplied: true, oldDate: '', lateUpload: false, pubDate: ''
    });
    renderPanel();
    fill();
  }

  // ---- logica di compilazione ----
  function fill() {
    if (loadData()) renderPanel(); // usa sempre l'ultima release salvata
    if (!D) return;
    if (filledRaw) resetForm();    // via i dati della compilazione precedente
    const log = [];                // dettagli (sezione chiusa)
    const warn = [];               // dettagli (sezione chiusa)
    const sum = [];                // riga verde: cosa è stato compilato
    const todo = [];               // in vista: solo ciò che richiede un intervento
    const desc = D.descriptions || [];
    const mdesc = mainDesc();
    const T = prepare();           // titolo e tracce con le maiuscole Rym
    const RM = releaseMode();
    // pulsanti "applica" mostrati sotto il riepilogo
    const actions = [];
    const act = (label, run, color, once) => actions.push({ label, run, color, once });
    // pulsanti di ricerca: spariscono dopo il clic, per non affollare il pannello nei V/A lunghi
    const find = (label, who) => act(label.split(who).join(capName(who)), () => searchPerformer(who), '#2a6fdb', true);
    const primary = !$('#parent_id') || $('#parent_id').value === '0';

    const other = artistMismatch();
    if (other) {
      warn.push('ATTENZIONE: questa pagina è dell\'artista "' + other + '", la release è di "' + D.artist + '". Apri la pagina Add release giusta.');
      todo.push('Pagina di un altro artista ("' + other + '"): apri l\'Add release di "' + D.artist + '"');
      mismatchLines.add(warn[warn.length - 1]); mismatchLines.add(todo[todo.length - 1]);
    }

    // 1.2 Categoria e 1.3 File under (wiki "Add a release": V/A con 5+ artisti, split con 2-4, collaborazioni)
    const filedAlready = !!form.querySelector('input[id^="filed_under_performer_artist_"]');
    const djNames = (D.creditList || []).filter((c) => /^dj mix/i.test(c.role) && !c.tracks).map((c) => c.name);
    const hosts = [...new Set((D.creditList || []).filter((c) => /\bhost(ed)?\b/i.test(c.role)).map((c) => c.name))];
    if (D.classical) {
      const CP = T.cplan || classicalPlan(T);
      if (CP.va) {
        // nessun interprete su almeno il 25%: Various Artists (non-classical), come chiede la wiki
        clickRadio('category', 'va');
        sum.push('V/A');
        log.push(say('Classica senza interpreti su almeno il 25% della release: Various Artists (wiki "Classical music" §2.2)', 'Classical with no performer on at least 25% of the release: Various Artists (wiki "Classical music" §2.2)'));
      } else {
        clickRadio('category', 'classical');
        sum.push(say('Classica', 'Classical'));
      }
      clickRadio('collab_type', 'not_applicable');
      if (!CP.va) {
        const first = CP.credited[0];
        if (!filedAlready && first) searchPerformer(first.name);
        CP.credited.slice(filedAlready ? 0 : 1).forEach((p) => find(say('Cerca: ', 'Search: ') + p.name, p.name));
        // non accreditati: dopo la scelta su Rym la spunta "Credited name" si toglie da sola
        CP.uncredited.forEach((p) => act(say('Cerca (non accreditato): ', 'Search (uncredited): ') + p.name, () => { pendingUncredited.add(norm(p.name)); watchFiledUnder(); searchPerformer(p.name); }, '#2a6fdb', true));
        log.push('File under: ' + CP.credited.map((p) => p.name).join(', ') + (CP.uncredited.length ? say(' + non accreditati: ', ' + uncredited: ') + CP.uncredited.map((p) => p.name).join(', ') : ''));
        // 1.4: scritta di copertina con "&"/"and" -> "Use:"
        if (CP.creditedName) { setCreditedName(CP.creditedName, CP.first); log.push(say('Nome accreditato: ', 'Credited name: ') + CP.creditedName); }
      }
      // compositori ("File under composer"): solo chi ha scritto almeno il 25% della release
      const fc = CP.filedComposers;
      const compFiled = !!form.querySelector('input[id^="filed_under_composer_artist_"]');
      if (!CP.va && fc.length) {
        if (!compFiled) searchComposer(fc[0].name);
        fc.slice(compFiled ? 0 : 1).forEach((c) => act(say('Cerca compositore: ', 'Search composer: ') + c.name, () => searchComposer(c.name), '#2a6fdb', true));
        log.push(say('Compositori: ', 'Composers: ') + fc.map((c) => c.name).join(', '));
      }
      const small = CP.composers.filter((c) => c.share != null && c.share < 0.25);
      if (small.length) log.push(say('Compositori sotto il 25%, fuori dal file under: ', 'Composers under 25%, left out of file under: ') + small.map((c) => c.name).join(', '));
      warn.push(say('Classica: con 🔍 nella tracklist collega ogni traccia alla sua opera; poi "Get composers from Works" riempie i compositori.', 'Classical: with 🔍 in the tracklist link each track to its work; then "Get composers from Works" fills the composers.'));
    } else if (D.various && mdesc.includes('Mixed') && djNames.length) {
      // DJ mix: va sotto il DJ, non sotto Various Artists, se la release è accreditata a lui
      if (!filedAlready) searchPerformer(djNames[0]);
      djNames.slice(filedAlready ? 0 : 1).forEach((n) => find(say('Cerca: ', 'Search: ') + n, n));
      log.push('DJ Mix: file under ' + djNames.join(', '));
      todo.push(say('DJ Mix: file under al DJ (', 'DJ Mix: file under the DJ (') + djNames.join(', ') + say(') solo se la release è accreditata a lui, altrimenti Various Artists', ') only if the release is credited to them, otherwise Various Artists'));
      act(say('Usa Various Artists', 'Use Various Artists'), () => clickRadio('category', 'va'), '#555');
    } else if (RM.mode === 'va') {
      clickRadio('category', 'va');
      log.push(say('Categoria: Various Artists', 'Category: Various Artists') + (RM.distinct.length ? ' (' + RM.distinct.length + say(' artisti', ' artists') + ')' : ''));
      sum.push('V/A');
    } else {
      clickRadio('category', 'multi');
      const names = RM.fileUnder.length ? RM.fileUnder : [D.artistSearch].filter(Boolean);
      wantCollab = null;
      if (RM.mode === 'split') {
        clickRadio('collab_type', 'split'); wantCollab = 'split';
        log.push(say('Split: ', 'Split: ') + names.join(' / '));
        sum.push('Split');
      } else if (RM.mode === 'collab') {
        clickRadio('collab_type', 'collab'); wantCollab = 'collab';
        log.push(say('Collaborazione: ', 'Collaboration: ') + names.join(' & '));
      } else if (RM.mode === 'mixed') {
        clickRadio('collab_type', 'not_applicable'); wantCollab = 'not_applicable';
        log.push(say('Più artisti, tracce miste (da soli e insieme): tipo "Not applicable"', 'Several artists, mixed tracks (alone and together): "Not applicable" type'));
      }
      // collaborazione: prima si cerca il profilo "A & B"; se c'è, i singoli artisti si aggiungono non accreditati (wiki "Collaborations" §3)
      const collabName = RM.mode === 'collab' ? joinNames(names.join(' & ')) : '';
      if (collabName) {
        collabProfile = collabName;
        if (!filedAlready) searchPerformer(collabName);
        names.forEach((n) => find(say('Cerca: ', 'Search: ') + n, n));
        warn.push(say('Collaborazione: se Rym ha il profilo "', 'Collaboration: if Rym has the "') + collabName + say('", sceglilo; poi i singoli artisti vengono aggiunti non accreditati. Altrimenti scegli solo i singoli.', '" profile, pick it; then the single artists are added uncredited. Otherwise pick only the single artists.'));
      } else {
        collabProfile = '';
        if (!filedAlready && names.length) searchPerformer(names[0]);
        // solo con più artisti: con uno solo la ricerca parte già da sé
        if (names.length > 1) names.slice(filedAlready ? 0 : 1).forEach((n) => find(say('Cerca: ', 'Search: ') + n, n));
      }
      // 1.4 nome accreditato: con "feat."/"with" o una variante del nome (ANV)
      const anvDiff = (D.artistsList || []).some((a) => a.anv && norm(a.anv) !== norm(a.name));
      if (RM.featured.length || RM.guests.length || anvDiff) {
        const credited = creditedString();
        act(say('Nome accreditato: ', 'Credited name: ') + credited, () => setCreditedName(credited), '#8e44ad');
      }
      if (RM.featured.length || RM.guests.length) warn.push(say('"feat."/"with" nell\'artista: niente file under per ', '"feat."/"with" in the artist: no file under for ') + RM.featured.concat(RM.guests).join(', ') + say(', solo crediti featured/guest.', ', only featured/guest credits.'));
    }
    if (hosts.length) warn.push(say('Mixtape: gli host (', 'Mixtape: hosts (') + hosts.join(', ') + say(') vanno solo nei crediti, mai nel file under.', ') only go in the credits, never in file under.'));

    // formato e misura servono già per stimare il tipo
    let fmt = FORMAT[D.formatName];
    // Rym: Digital File oppure Lossless Digital, mai entrambi; preferire la qualità più alta
    if (/^(File|Memory Stick|Floppy Disk)$/.test(D.formatName) && (D.lossless || desc.some((x) => /^(FLAC|WAV|ALAC|AIFF?C?|APE|DSF|DFF|WavPack|SHN|TTA)$/i.test(x)))) fmt = 59;
    // varianti indicate nelle descrizioni Discogs: DVD-Audio, HDCD
    if (fmt === 78 && desc.includes('DVD-Audio')) fmt = 77;
    if (fmt === 60 && desc.includes('HDCD')) fmt = 83;
    const digital = fmt === 58 || fmt === 59;
    let size = Object.keys(DISC_SIZE).find((k) => mdesc.includes(k));
    if (!size && fmt === 95 && mdesc.includes('LP')) size = '12"';
    // misure non standard (6½", 5½", 3½", 2", 1")
    const oddSize = !size && mdesc.find((x) => /^(6½|5½|3½|2|1|14|13|15)"$/.test(x));
    // dischi ottici: la misura si indica solo se diversa dallo standard (es. 3" CD)
    if (size === '5"' && OPTICAL_ALL.includes(fmt)) size = undefined;

    // 1.5 Tipo release (+ attributi di performance, che possono spostarlo in "Additional releases")
    let G = guessType(fmt, size, T);
    const P = perfAttrs(T, G.type);
    if (P.additional && G.type !== 'b') G = { type: 'x', reason: 'contenuti ' + P.attrs.filter((a) => ADDITIONAL.some((x) => x[1] === a[1]) || a[0] === 132 || a[0] === 18).map((a) => a[1]).join(', '), sure: false };
    clickRadio('type', G.type);
    log.push('Tipo: ' + TYPE_NAME[G.type] + ' (' + G.reason + ')');
    sum.push(TYPE_NAME[G.type] + (G.sure ? '' : '?'));
    if (G.unknown) { todo.push('Scegli il tipo di release (1.5)'); }
    else if (!G.sure) { todo.push('Tipo stimato: ' + TYPE_NAME[G.type] + ' (' + G.reason + ')'); }
    if (!G.sure && !G.unknown && /durata ignota|oltre/.test(G.reason)) warn.push('Durate mancanti o parziali: la stima si basa soprattutto sul numero di tracce.');
    if (G.type === 'c' && D.various) warn.push('Compilation V/A: per Rym è compilation solo se oltre il 50% è già uscito. Se è materiale inedito usa Standard Album.');
    if (G.type === 'j') warn.push('DJ Mix solo se la release è accreditata al DJ che l\'ha mixata.');
    if (G.type === 'd' || G.type === 'o') {
      warn.push(say('Video: solo uscite ufficiali (niente bootleg video). Un concerto o una raccolta di videoclip = Video; un videoclip di un solo brano = Music video.',
        'Video: official releases only (no bootleg videos). A concert or a music video collection = Video; a single-song music video = Music video.'));
      if (desc.includes('Unofficial Release')) todo.push(say('Video non ufficiale: Rym non accetta video bootleg', 'Unofficial video: Rym does not accept bootleg videos'));
    }
    if (G.type === 'i' && size === '12"' && D.year && +D.year < 1976) warn.push(say('I 12" singoli non esistevano prima del 1976: probabile EP o album.', '12" singles did not exist before 1976: probably an EP or an album.'));
    if (oddSize) { clickRadio('disc_size', 99); log.push(say('Disco: misura non standard ', 'Disc: non-standard size ') + oddSize); }

    // Titolo standard Rym per i singoli (solo formati fisici: per il digitale vale la pagina "Digital singles")
    let suggested = '';
    if (G.type === 'i' && !digital) {
      suggested = singleTitle(T.tracks, T.title);
      if (suggested && suggested.toLowerCase() !== (T.title || '').toLowerCase()) {
      } else suggested = '';
    }

    // 1.6 Data
    // data plausibile per il formato (es. nessun CD prima del 1982, nessuna issue digitale prima del 2000)
    let year = D.year;
    if (fmt && FORMAT_YEAR[fmt] && year && +year < FORMAT_YEAR[fmt]) {
      if (digital) {
        todo.push(say('Data digitale lasciata vuota (prima del 2000): cerca quando è uscita davvero in digitale', 'Digital date left blank (before 2000): find when it really came out digitally'));
        year = '';
      } else {
        todo.push(say('Controlla anno e formato (', 'Check year and format (') + year + ', ' + D.formatName + ')');
      }
    }
    const blankSel = (id) => { const el = document.getElementById(id); if (el && el.selectedIndex !== 0) { el.selectedIndex = 0; el.dispatchEvent(new Event('change', { bubbles: true })); } };
    // giorno che non esiste nel mese (30 febbraio): resta il mese || day that does not exist in the month (30 February): the month stays
    if (+D.day && +D.month && +D.day > new Date(+D.year || 2000, +D.month, 0).getDate()) { todo.push(say('Il giorno sulla fonte non esiste (', 'The day on the source does not exist (') + [D.year, D.month, D.day].join('-') + say('): controlla la data', '): check the date')); D.day = ''; }
    const yearOk = setSelect('year', year);
    if (yearOk) { const dd = [year, D.month, D.day].filter(Boolean).join('-'); log.push(say('Data: ', 'Date: ') + dd); sum.push(dd); }
    else {
      if (D.year) ['year', 'month', 'day'].forEach(blankSel); // la fonte ha un anno che Rym non accetta: niente resti della data di prima || year not accepted by Rym: no leftovers
      if (!(digital && D.year) && !(SRC === 'Bandcamp' && D.pubDate && (D.oldDate || D.lateUpload))) todo.push(say('Data mancante', 'Date missing')); }
    // mese e giorno sempre come la fonte: se mancano, il campo torna vuoto (niente valori vecchi della pagina)
    if (yearOk) { if (!setSelect('month', D.month)) blankSel('month'); if (!setSelect('day', D.day)) blankSel('day'); }
    // digitale: Rym non vuole il paese, si svuota anche se la pagina ne aveva uno
    if (digital && $('#countries') && $('#countries').value) clearVal($('#countries'));
    // Discogs a volte usa l'anno del © come data: Rym non lo accetta (wiki "Add release information" §6)
    const cYears = [...(D.notes || '').matchAll(/[©℗]\s*(?:copyright\s*)?((?:19|20)\d\d)/gi)].map((m) => m[1]);
    if (year && !D.month && cYears.includes(year)) warn.push(say('Solo l\'anno, uguale a quello del ©/℗: potrebbe essere la data di copyright, non di uscita. Verifica.', 'Year only, the same as the ©/℗ year: it may be the copyright date, not the release date. Check it.'));
    // Bandcamp: la data di uscita la sceglie l'artista, quella di pubblicazione dice quando l'album è comparso
    if (SRC === 'Bandcamp' && D.pubDate && (D.oldDate || D.lateUpload)) {
      const setDate = (iso) => { const [y, m, d] = iso.split('-'); setSelect('year', y); setSelect('month', m); setSelect('day', d); };
      act(say('Usa la data di pubblicazione ', 'Use the publish date ') + D.pubDate, () => setDate(D.pubDate), '#2a6fdb');
      if (D.relDate && !D.oldDate) act(say('Usa la data di uscita ', 'Use the release date ') + D.relDate, () => setDate(D.relDate), '#555');
      if (!D.oldDate) todo.push(say('Bandcamp: uscita ', 'Bandcamp: released ') + (D.relDate || D.oldDate) + say(', pubblicata ', ', published ') + D.pubDate + say(': scegli la data (pulsanti sotto)', ': pick the date (buttons below)'));
      warn.push(say('Se è una ristampa digitale di un disco più vecchio, la data dell\'issue digitale è quando è comparsa in digitale.', 'If it is a digital reissue of an older record, the digital issue date is when it first appeared digitally.'));
    }
    if (D.preorder) warn.push(say('Pre-order: su Rym le uscite future vanno solo se annunciate con titolo e data (anno in corso o prossimo).', 'Pre-order: on Rym upcoming releases are allowed only when announced with title and date (this year or next).'));
    if (D.partOfAlbum) { warn.push(say('Questa traccia fa parte di un album: non è un singolo a sé, salvo che sia uscita anche come singolo.', 'This track belongs to an album: it is not a standalone single, unless it was also released as a single.')); todo.push(say('Traccia di un album: verifica che esista come singolo', 'Track from an album: check it exists as a single')); }
    if (SRC === 'Bandcamp' && D.physicalApplied) warn.push(say('Edizione fisica da Bandcamp: data, etichetta, catalogo e paese vanno verificati sul disco.', 'Physical edition from Bandcamp: date, label, catalog number and country need checking on the item.'));

    // 2.1 Titolo (+ esito della correzione maiuscole)
    if (setVal($('#title'), T.title)) log.push('Titolo');
    if (T.titleEn && setVal($('#title_en'), T.titleEn)) { touched.fields.add('title_en'); }
    log.push(...T.log);
    // l'avviso lungo sulle maiuscole resta fuori: basta la riga corta più sotto
    warn.push(...T.warn.filter((w) => !/^(Maiuscole: controlla|Capitalization: check)/.test(w)));

    // 3.1 Formato
    if (fmt && clickRadio('format', fmt)) {
      log.push('Formato: ' + (digital ? 'Digital File' : D.formatName));
      sum.push((digital ? (fmt === 59 ? 'Lossless Digital' : 'Digital File') : D.formatName) + (size ? ' ' + size : ''));
    } else { todo.push('Scegli il formato (3.1)'); }

    if (digital) {
      // Bandcamp: di norma sia "Digital file" sia "Streaming"; solo Streaming se non scaricabile
      const dist = [];
      if (!D.streamingOnly && check('attrib122')) dist.push('Digital file');
      if (D.streaming && check('attrib123')) dist.push('Streaming');
      if (dist.length) log.push('Distribuzione: ' + dist.join(' + '));
      if (D.streamingOnly) warn.push('Sembra disponibile solo in streaming: impostati Digital File + solo "Streaming". Verifica.');
      if (D.downloadUnknown) warn.push('Non so se è scaricabile: se è solo in streaming togli "Digital file" e usa Digital File invece di Lossless.');
    }
    if (D.oldDate) {
      warn.push('Bandcamp indica ' + D.oldDate + ': è la data originale, non quella dell\'uscita digitale. Rym la vuole vuota se non c\'è una fonte affidabile. Probabile issue secondaria (1.1).');
      todo.push('Data originale ' + D.oldDate + ' non usata: probabile issue secondaria (1.1)');
    }

    // 3.2 Disc size (obbligatorio per vinile; per i CD solo se non standard)
    if (size) { clickRadio('disc_size', DISC_SIZE[size]); log.push('Disco: ' + size); }
    else if (fmt === 95) { todo.push('Imposta Disc size (3.2)'); }

    // 3.3 / 3.4 Etichetta e catalogo (wiki "Catalog numbers")
    //  - senza numero di catalogo il campo resta vuoto, mai "n/a" (scelta dell'utente)
    const pick = pickLabel(D.labels || []);
    const lab = pick.lab;
    if (pick.distributor) todo.push(say('«' + lab.name + '» è un distributore digitale, non un\'etichetta: su Rym probabilmente "(No Label)"', '«' + lab.name + '» is a digital distributor, not a label: on Rym probably "(No Label)"'));
    if (pick.skipped.length) log.push(say('Etichette saltate (gruppo o distributore; Rym vuole la più specifica): ', 'Labels skipped (group or distributor; Rym wants the most specific one): ') + pick.skipped.join(', '));
    const noLabel = (lab && /^not on label/i.test(lab.name)) || (!lab && D.selfReleased);
    const labelSearch = noLabel ? 'No Label' : (lab ? lab.name : '');
    // Apple Music: la riga ℗ dice chi ha i diritti, non sempre l'etichetta -> solo un pulsante
    if (labelSearch && lab && lab.fromP) {
      act(say('Etichetta? ', 'Label? ') + labelSearch + say(' (dalla riga ℗, verifica)', ' (from the ℗ line, check it)'), () => {
        setVal($('#searchterm'), labelSearch);
        const lf0 = $('#labellist');
        if (lf0) lf0.src = '/go/search?searchtype=b&searchterm=' + encodeURIComponent(labelSearch);
      }, '#2a6fdb');
    } else if (labelSearch) {
      setVal($('#searchterm'), labelSearch);
      const lf = $('#labellist'); // stessa URL usata da searchLabels() di Rym
      if (lf) lf.src = '/go/search?searchtype=b&searchterm=' + encodeURIComponent(labelSearch);
    }
    let catno = lab ? lab.catno : '';
    // cose che non sono numeri di catalogo (wiki "Catalog numbers" §8)
    const bad = badCatno(catno, lab && lab.name);
    if (bad) {
      warn.push(say('Numero di catalogo «', 'Catalog number «') + catno + say('» scartato: sembra ', '» dropped: it looks like ') + bad + '.');
      todo.push(say('Catalogo da verificare sulla costa (Discogs dà «', 'Catalog # to check on the spine (Discogs gives «') + catno + '»: ' + bad + ')');
      catno = '';
    }
    // sigla presa dal titolo, se manca il catalogo
    if ((!catno || catno === 'n/a') && T.titleCat) { catno = T.titleCat; log.push(say('Catalogo dal titolo: ', 'Catalog # from the title: ') + catno); }
    const sameLabel = (D.labels || []).filter((l) => lab && l.name === lab.name && l.catno && l.catno !== lab.catno);
    if (sameLabel.length) todo.push(say('Discogs ha più numeri di catalogo per ', 'Discogs has several catalog numbers for ') + lab.name + ' (' + [lab.catno].concat(sameLabel.map((l) => l.catno)).join(', ') + say('): usa quello sulla costa', '): use the one on the spine'));
    if (setVal($('#catalog_no'), catno)) { log.push('Catalogo: ' + catno); sum.push('cat. ' + catno); }
    // V/A: il classifier di etichetta ([LabelXXXX]) è obbligatorio: si compila appena scegli l'etichetta
    if (radioVal('category') === 'va') {
      watchVaLabel();
      if ((D.series || []).length) todo.push(say('Serie su Discogs: ', 'Series on Discogs: ') + D.series.join(', ') + say(' → cerca il classifier ([DescriptorXXXX]) con "open list"', ' → look up the classifier ([DescriptorXXXX]) with "open list"'));
      const trib = (D.title || '').match(/\btribute to\s+(.+?)\s*$/i);
      if (trib) todo.push(say('Tributo: in "Tribute(s)" metti il link [ArtistXXXX] di ', 'Tribute: in "Tribute(s)" put the [ArtistXXXX] link of ') + trib[1]);
    }
    if (noLabel) warn.push('Senza etichetta' + (SRC === 'Bandcamp' ? ' (probabile autoproduzione)' : '') + ': scegli "(No Label)" nei risultati a destra (3.3).');

    // release senza titolo: si propone il numero di catalogo (uso di Rym, deciso dall'utente); se manca, il nome dell'artista. "s/t" = nome dell'artista. Singoli a due lati: prima i titoli delle tracce
    const suggestions = suggested ? [suggested] : [];
    const noTitle = [D.title, T.title].some((x) => UNTITLED.test(String(x || '').trim())) || (D.various && isVarious(T.title || ''));
    const selfT = /^[\[(]?\s*(s\/t|self[\s-]?titled)\s*[\])]?$/i.test(String(D.title || '').trim());
    if (noTitle || selfT) {
      const who = D.various ? '' : RM.mode === 'split' ? RM.fileUnder.join(' / ') : D.artist;
      const t = noTitle && catno ? catno : who;
      if (t) {
        suggestions.push(t);
        if (!suggested) warn.push(t === catno ? say('Release senza titolo: proposto il numero di catalogo (pulsante sotto)', 'Untitled release: the catalog number is proposed (button below)')
          : say('Release senza titolo: proposto il nome dell\'artista (pulsante sotto)', 'Untitled release: the artist name is proposed (button below)'));
      }
    }

    // split senza titolo vero: il titolo è l'elenco degli artisti come nel nome (wiki §8.5)
    if (RM.mode === 'split' && G.type !== 'i' && / \/ /.test(D.title || '') && RM.fileUnder.length) {
      suggestions.push(RM.fileUnder.join(' / '));
      warn.push(say('Split: se la release non ha un titolo vero, il titolo è l\'elenco degli artisti (pulsante sotto)', 'Split: if the release has no real title, the title is the list of artists (button below)'));
    }
    // Edition name: solo testo stampato sulla release, solo per le issue secondarie (wiki §9)
    const ed = findEdition(T.title, D.formatTexts || []);
    if (ed) {
      act('Edition name: ' + ed.name + (ed.inTitle ? say(' (togli dal titolo)', ' (remove from the title)') : ''), () => {
        setVal($('#addendum'), ed.name); touched.fields.add('addendum');
        if (ed.inTitle) setVal($('#title'), ed.cutTitle);
      }, '#8e44ad');
      warn.push(say('Edition name «', 'Edition name «') + ed.name + say('»: solo se stampato sulla release, e solo per un\'issue secondaria (pulsante sotto)', '»: only if printed on the release, and only for a secondary issue (button below)'));
    }
    // 3.5 Paesi (vuoto = mondiale; per il digitale Rym non vuole il paese)
    if (D.country && !digital) {
      const C = mapCountries(D.country);
      if (setVal($('#countries'), C.value)) {
        log.push('Paese: ' + C.value);
        sum.push(C.value);
      }
      // "Europe" solo se non c'è modo di trovare il paese: la società dei diritti spesso lo indica (wiki "Places issued")
      if (/\bEurope\b/.test(C.value)) {
        const guess = countryFromSocieties(D.rightsSocieties || []);
        if (guess.length === 1) {
          act(say('Paese: ', 'Country: ') + guess[0].country + ' (' + guess[0].society + ')', () => setVal($('#countries'), guess[0].country), '#2a6fdb');
          todo.push(say('"Europe" solo se nessun indizio dà il paese: la società dei diritti ', '"Europe" only if no clue gives the country: the rights society ') + guess[0].society + say(' indica ', ' points to ') + guess[0].country);
        } else warn.push(say('"Europe" è ammesso solo per etichette multinazionali, senza distributore nazionale e con BIEM/BEL o nessuna società dei diritti. Controlla la release.',
          '"Europe" is allowed only for multinational labels, with no national distributor and with BIEM/BEL or no rights society. Check the release.'));
        if (D.depositoLegal) warn.push(say('C\'è un Depósito Legal: indizio di un\'uscita spagnola (o portoghese).', 'There is a Depósito Legal: a hint of a Spanish (or Portuguese) issue.'));
      }
      if (C.skipped.length) warn.push('Discogs indica "' + C.skipped.join(', ') + '": è un\'area, non un paese. Lasciato vuoto (vuoto = mondiale).');
      if (C.unknown.length) {
        warn.push('Paese "' + C.unknown.join(', ') + '" non presente nell\'elenco Rym: non inserito.');
        todo.push('Paese "' + C.unknown.join(', ') + '" non esiste su Rym: sceglilo a mano (3.5)');
      }
    }

    // 3.6 Attributi dell'issue (descrizioni Discogs + testo libero del formato)
    const attrs = new Map(); // id -> nome, senza doppioni
    const add = (id, name) => { if (!attrs.has(id) && check('attrib' + id)) attrs.set(id, name); };
    const texts = D.formatTexts || [];
    const freeText = texts.join(' | ');
    const vinyl = fmt === 95 || fmt === 96;
    desc.forEach((x) => { if (ATTRIB[x]) add(ATTRIB[x], x); });
    SPEEDS.forEach(([re, id, name]) => { if (mdesc.concat(texts).some((x) => re.test(x.trim()))) add(id, name); });
    if (vinyl) {
      const w = (desc.join(' | ') + ' | ' + freeText).match(WEIGHT_RE);
      if (w) add(WEIGHTS[w[1]], w[1] + ' gram');
      if (isColored(D.vinylTexts && D.vinylTexts.length ? D.vinylTexts : texts)) add(32, 'Colored Vinyl');
    }
    TEXT_ATTRIBS.forEach(([re, id, name, formats, inTitle]) => {
      if (formats && !formats.includes(fmt)) return;
      if (re.test(freeText) || (inTitle && re.test(D.title || ''))) add(id, name);
    });
    // Bonus tracks: anche da un'intestazione "Bonus" nella tracklist o da "(Bonus Track)" nei titoli
    if (D.bonusHeading || (D.tracks || []).some((t) => /bonus track/i.test(t.title))) add(62, 'Bonus Tracks');
    // Digital download: solo coupon/codice nella confezione (non l'acquisto Bandcamp)
    if (SRC !== 'Bandcamp' && !digital && /download (code|card|coupon|voucher)|includes? (a )?(digital )?download/i.test(freeText + ' ' + (D.notes || ''))) add(101, 'Digital Download');
    if (D.boxSet) add(12, 'Box Set');
    if (D.formatName === 'Memory Stick') add(80, 'USB/Flash Drive');
    if (digital && D.noArt) add(83, 'No Artwork [Digital]');
    // secondo supporto DVD insieme al CD: probabile "Bonus DVD"
    const media = (D.formatsAll || []).filter((x) => !['Box Set', 'All Media'].includes(x.name));
    if (media.length > 1 && fmt === 60 && media.slice(1).some((x) => /^(DVD|Blu-ray)/.test(x.name))) { add(51, 'Bonus DVD'); warn.push(say('Bonus DVD: verifica che il DVD abbia materiale in più rispetto all\'uscita originale.', 'Bonus DVD: check that the DVD has material beyond the original release.')); }
    if (media.length > 1 && vinyl && media.slice(1).some((x) => x.name === 'CD')) warn.push(say('Vinile con CD: "Bonus CD" solo se il CD ha materiale in più, non se è lo stesso album.', 'Vinyl with a CD: "Bonus CD" only if the CD has extra material, not if it is the same album.'));
    // confezione citata solo nelle note Discogs (Discogs la mette lì se non distingue la release): da confermare
    PACK_NOTES.forEach(([re, id, name, fmts]) => {
      if (attrs.has(id) || (fmts && !fmts.includes(fmt)) || !re.test(D.notes || '')) return;
      act(say('Spunta ', 'Tick ') + name + say(' (dalle note)', ' (from the notes)'), () => { if (check('attrib' + id)) attrs.set(id, name); }, '#555');
    });
    if (D.formatName === 'Flexi-disc') add(66, 'Flexi-disc');
    if (desc.includes('Unofficial Release') && (desc.includes('Mixed') || desc.includes('Mixtape'))) add(100, 'Unauthorized mixtape/DJ mix');
    // regole Rym di esclusione
    const drop = (id) => { if (attrs.has(id)) { const el = document.getElementById('attrib' + id); if (el && el.checked && touched.attribs.has('attrib' + id)) { el.click(); touched.attribs.delete('attrib' + id); } attrs.delete(id); } };
    if (attrs.has(73)) drop(16);                // Numbered: niente Limited
    if (attrs.has(60)) drop(81);                // replica LP: niente Paper/Cardboard Sleeve
    if (attrs.has(110)) drop(81);               // MusicPac: niente Paper/Cardboard Sleeve
    if (['i', 'e', 'c'].includes(G.type)) drop(37); // Abridged: non per singoli, EP e compilation
    if (attrs.size) log.push('Attributi: ' + [...attrs.values()].join(', '));

    // 4.3 Attributi di performance
    const perf = [];
    P.attrs.forEach(([id, name, why]) => { if (!attrs.has(id) && check('attrib' + id)) { attrs.set(id, name); perf.push(name + ' (' + why + ')'); } });
    if (perf.length) log.push('Performance: ' + perf.join(', '));
    warn.push(...P.warn);
    if (P.liveHint) {
      todo.push(say('Live? Indizio: ', 'Live? Hint: ') + P.liveHint + say('. Spuntalo solo se registrato davanti a un pubblico (pulsante sotto)', '. Tick it only if recorded in front of an audience (button below)'));
      act(say('Spunta Live', 'Tick Live'), () => { if (check('attrib5')) attrs.set(5, 'Live'); }, '#555');
    }
    // remix non autorizzati: file under ai remixer, l'artista originale solo nei crediti in testo semplice (wiki "Digital releases" §5)
    if (desc.includes('Unofficial Release') && P.attrs.some((a) => a[0] === 24)) todo.push(say('Remix non autorizzati: file under ai remixer; l\'artista originale solo nei crediti (testo semplice, ruolo performer)', 'Unauthorized remixes: file under the remixers; the original artist only in the credits (plain text, performer role)'));
    // colonne sonore: file under ai compositori con almeno il 25%, altrimenti Various Artists (wiki §3.2)
    if (!D.classical && P.attrs.some((a) => [53, 54, 55, 56].includes(a[0]))) {
      const comps = [...new Set((D.creditList || []).filter((c) => /composed by|^composer|^score|music by/i.test(c.role)).map((c) => c.name))];
      if (comps.length) {
        warn.push(say('Colonna sonora: file under ai compositori con almeno il 25% della release: ', 'Soundtrack: file under the composers with at least 25% of the release: ') + comps.slice(0, 4).join(', '));
        comps.slice(0, 5).forEach((c) => find(say('Cerca compositore: ', 'Search composer: ') + c, c));
      }
    }
    // data di registrazione (solo primary issue): dalle note "Recorded…" o dalla data nel titolo di un live
    const rec = recordingDates();
    if (rec) {
      if (primary) {
        const setRec = (pre, d) => { setSelect(pre + '_year', d.y); if (d.m) setSelect(pre + '_month', d.m); if (d.d) setSelect(pre + '_day', d.d); };
        setRec('rec_from', rec.from); if (rec.to) setRec('rec_to', rec.to);
        touched.fields.add('rec');
        log.push(say('Data di registrazione: ', 'Recording date: ') + fmtDate(rec.from) + (rec.to ? ' → ' + fmtDate(rec.to) : '') + ' (' + rec.why + ')');
        sum.push('rec. ' + fmtDate(rec.from));
      } else log.push(say('Data di registrazione ', 'Recording date ') + fmtDate(rec.from) + say(': solo sulla primary issue', ': primary issue only'));
    }
    // lingue dei testi (solo primary issue): stima dai titoli, da confermare
    const langs = lyricLanguages(T);
    if (langs.length && primary && !D.classical) {
      act(say('Lingue: ', 'Languages: ') + langs.join(', '), () => { setVal($('#languages'), langs.join(', ')); touched.fields.add('languages'); }, '#2a6fdb');
    }
    const flagWarn = T.warn.find((w) => w.startsWith('Maiuscole: controlla'));
    if (flagWarn) todo.push('Maiuscole da verificare: ' + flagWarn.replace(/^Maiuscole: controlla (.*?): minuscolo.*$/, '$1'));

    // 3.7 Tracklist (via modalità Advanced, poi ritorno a Simple come richiede Rym)
    let known = [];
    if (T.tracks.length) {
      try {
        W.goAdvanced();
        $('#track_advanced').value = T.tracks.map((t) => t.pos + '|' + t.title + '|' + t.dur).join('\n');
        W.goSimple();
        touched.tracks = true;
        lastT = T;
        rememberFiled();
        linkTrackArtists();
        known = linkRemembered();
        decorateTracks();
        watchTracks();
        watchCreditLinks();
        const heads = T.tracks.filter((t) => t.header).length;
        log.push('Tracce: ' + (T.tracks.length - heads) + (heads ? ' + ' + heads + ' intestazioni (opere in più movimenti, senza numero)' : ''));
        sum.push((T.tracks.length - heads) + ' tracce' + (heads ? ' + ' + heads + ' intestazioni' : '') + (isAnalog() && !durVinyl && (D.tracks || []).some((t) => t.dur) ? ', senza minutaggio' : ''));
      } catch (e) {
        // riserva: tracklist negli appunti, da incollare in Advanced
        try { GM_setClipboard(T.tracks.map((t) => t.pos + '|' + t.title + '|' + t.dur).join('\n')); } catch (e2) { /* - */ }
        todo.push(say('Tracklist non inserita: è negli appunti, incollala in Advanced', 'Tracklist not inserted: it is in the clipboard, paste it in Advanced'));
      }
    }

    // 5.1 Fonti: link + cosa viene da dove (i mod lo chiedono, wiki "Sources")
    const notes = $('#notes');
    if (notes) {
      const block = sourcesText();
      if (!notes.value.includes(block)) {
        setVal(notes, (notes.value ? notes.value.replace(/\s+$/, '') + '\n' : '') + block);
        touched.notesUrl = block;
      }
    }
    log.push(say('Fonte: ', 'Source: ') + SRC);
    if (D.fromMaster) todo.push(say('Dal master Discogs è stata presa la release principale: controlla che sia l\'issue che hai', 'The main release was taken from the Discogs master: check it is the issue you own'));

    // Avvisi generali
    if (desc.includes('Reissue') || desc.includes('Repress')) { todo.push('Ristampa: imposta la primary issue (1.1)'); }
    else if (D.masterYear && D.year && +D.year > +D.masterYear && D.mainRelease !== D.id) {
      warn.push('Discogs: la prima uscita di questo disco è del ' + D.masterYear + ', questa è del ' + D.year + '. Probabile ristampa: va aggiunta come issue della release esistente (1.1).');
      todo.push('Probabile ristampa (prima uscita ' + D.masterYear + '): aggiungila come issue (1.1)');
    }
    // crediti: righe pronte (testo semplice) da collegare con la ricerca, featured/guest/remixer compresi
    const lines = creditLines(T);
    // solo i nomi che compaiono davvero in tracklist o nei crediti || only the names really used in the tracklist or credits
    known = known.filter((n) => lines.some((l) => sameName(l.name, n)) || T.tracks.some((t) => !t.header && t.artist && splitArtists(t.artist).some((x, i) => i % 2 === 0 && sameName(x, n)) && String(t.title).includes(' - ')));
    if (known.length) warn.push(say('Artisti già collegati in passato: ', 'Artists you linked before: ') + known.join(', ') + say(' (se uno è sbagliato, scrivi il codice giusto al suo posto)', ' (if one is wrong, type the right code in its place)'));
    if (lines.length) {
      act(say('Aggiungi ', 'Add ') + lines.length + (lines.length === 1 ? say(' riga di crediti', ' credit line') : say(' righe di crediti', ' credit lines')) + say(' (poi collega con 🔍)', ' (then link with 🔍)'), () => addCreditLines(lines), '#27ae60');
      if (unknownRoles.size) warn.push(say('Ruoli che Rym non ha, non scritti nei crediti: ', 'Roles Rym does not have, left out of the credits: ') + [...unknownRoles].join(', '));
      if (!primary) warn.push(say('Issue secondaria: aggiungi solo i crediti che non sono già sulla primary (es. bonus track, featured, remixer).', 'Secondary issue: add only the credits not already on the primary (e.g. bonus tracks, featured, remixers).'));
    }
    if (/^8-track/i.test(D.formatName || '')) todo.push(say('8-Track: Rym vuole i programmi P1, P2, P3, P4 nel campo del numero, con le tracce sotto: sistemali a mano', '8-Track: Rym wants the programs P1, P2, P3, P4 in the number field, with the tracks below: set them by hand'));
    if (desc.includes('Promo')) { todo.push('Promo: va come issue secondaria (1.1)'); }
    if (desc.includes('Promo')) { todo.push('Promo: add it as a secondary issue (1.1)'); }
    if ((D.labels || []).length > 1) { todo.push('Più etichette su Discogs: scegline una'); }

    filledRaw = rawSeen;
    try { GM_setValue(KEY + '_used', D.savedAt || 0); } catch (e) { /* - */ }
    settingsChanged = false;
    renderPanel();
    // un solo titolo proposto, per non creare confusione
    const best = suggestions.find((x) => x && x.toLowerCase() !== (T.title || '').toLowerCase());
    if (best) actions.unshift({ title: best });
    report({ sum, spunte: [...attrs.values()], todo, details: warn, log }, actions);
  }

  // ---- pannello ----
  const panel = css(document.createElement('div'), {
    position: 'fixed', top: '70px', right: '15px', width: '320px', maxHeight: '80vh', overflowY: 'auto',
    background: '#1e2433', color: '#eee', border: '2px solid #c0392b', borderRadius: '8px', padding: '10px',
    zIndex: 99999, fontSize: '13px', lineHeight: '1.4', boxShadow: '0 3px 10px rgba(0,0,0,.5)'
  });
  const banner = (text, color) => '<div style="background:' + color + ';color:#fff;border-radius:4px;padding:6px;margin:6px 0">' + esc(text) + '</div>';

  // (Ri)disegna il pannello con la release corrente; lo riapre se era stato chiuso
  // "Importa da link": incolla l'URL di una release (Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music, Deezer) senza aprirla
  // un solo pulsante "Compila modulo": con un link nel campo prima importa la release, poi compila
  function importRow() {
    const row = css(document.createElement('div'), { margin: '6px 3px 2px', display: 'flex', gap: '4px' });
    row.innerHTML = '<input id="drym_link" type="text" placeholder="' + esc(say('Link della release (Discogs, Bandcamp…)', 'Release link (Discogs, Bandcamp…)')) + '" style="flex:1;min-width:0;font-size:12px;padding:3px">';
    const inp = row.querySelector('input');
    const label = say('Compila modulo', 'Fill form');
    const go = () => {
      const v = inp.value.trim();
      if (!v) {
        if (D) return fill();
        return toast(say('Incolla il link di una release', 'Paste the link of a release'), false);
      }
      b2.textContent = '…';
      importFromLink(v, (data) => {
        b2.textContent = label;
        sendToRym(data);
        onNewData(GM_getValue(KEY));
        if (!panel.isConnected) document.body.appendChild(panel);
        fill();
      }, (why) => { b2.textContent = label; const c = +(String(why).match(/^(?:HTTP )?(\d{3})$/) || [])[1]; toast(say('Importazione non riuscita: ', 'Import failed: ') + (c === 404 ? say('release non trovata, controlla il link', 'release not found, check the link') : c === 429 ? say('troppe richieste, riprova tra un minuto', 'too many requests, try again in a minute') : why), false); });
    };
    const b2 = btn(label, go, '#27ae60');
    css(b2, { margin: '0' });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    row.appendChild(b2);
    return row;
  }
  function renderPanel() {
    if (!D) {
      // nessuna release ancora: solo il campo "Importa da link"
      panel.innerHTML = '<div style="font-weight:bold;font-size:15px;margin-bottom:4px">Postino<a id="drym_x" href="javascript:void(0)" style="float:right;color:inherit;text-decoration:none;opacity:.6">✕</a></div>';
      panel.querySelector('#drym_x').addEventListener('click', () => panel.remove());
      panel.appendChild(importRow());
      if (!panel.isConnected) document.body.appendChild(panel);
      return;
    }
    const lab0 = (D.labels || [])[0] || {};
    const when = D.savedAt ? new Date(D.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const other = artistMismatch();
    panel.innerHTML =
      '<div style="font-weight:bold;font-size:15px;margin-bottom:4px">Postino · ' + esc(SRC) + ' → Rym<a id="drym_x" href="javascript:void(0)" title="' + esc(say('Chiudi', 'Close')) + '" style="float:right;color:inherit;text-decoration:none;opacity:.6">✕</a></div>' +
      '<div><b>' + esc(D.artist) + '</b> – ' + esc(D.title) + '</div>' +
      '<div>' + esc([D.year, D.formatName === 'File' ? 'Digitale' : D.formatName, (D.descriptions || []).join(', ')].filter(Boolean).join(' · ')) + '</div>' +
      '<div>' + esc([lab0.name, lab0.catno, D.country].filter(Boolean).join(' · ')) + '</div>' +
      '<div style="opacity:.7">' + (D.tracks || []).filter((t) => !t.header).length + ' tracce' + (when ? ' · importata alle ' + when : '') + '</div>' +
      // le spunte preparano i dati senza toccare il modulo: si applicano con "Compila modulo"
      (filledRaw && settingsChanged && filledRaw === rawSeen ? banner(say('Impostazioni cambiate: premi "Compila modulo" per applicarle (le tue correzioni a mano verranno sostituite).', 'Settings changed: press "Fill form" to apply them (your manual corrections will be replaced).'), '#2a6fdb') : '') +
      (filledRaw && filledRaw !== rawSeen ? banner('Nuova release caricata. Premi "Compila modulo": i dati della precedente verranno sostituiti.', '#2a6fdb') : '') +
      (other ? banner('Questa pagina è dell\'artista "' + other + '", la release è di "' + D.artist + '". Apri la pagina Add release giusta.', '#b03a2e') : '') +
      '<div id="drym_bar"></div><div id="drym_out" style="margin-top:6px"></div>';

    const bar = panel.querySelector('#drym_bar');
    watchFiledUnder();
    watchCredited();
    panel.insertBefore(importRow(), bar);
    panel.querySelector('#drym_x').addEventListener('click', () => panel.remove());
    if (other) bar.appendChild(btn('Cerca "' + D.artistSearch + '" su Rym', () => GM_openInTab('https://rateyourmusic.com/search?searchterm=' + encodeURIComponent(D.artistSearch) + '&searchtype=a', { active: true }), '#b03a2e'));
    if (D.artUrl) bar.appendChild(btn(say('Copertina originale', 'Original cover'), () => GM_openInTab(D.artUrl, { active: true }), '#2a6fdb'));
    if (D.physicalApplied) bar.appendChild(btn(say('Torna al digitale', 'Back to digital'), () => { rawSeen = null; D = null; loadData(); renderPanel(); }, '#555'));
    bar.appendChild(btn('Cancella dati', () => { GM_deleteValue(KEY); D = null; panel.remove(); }, '#7f1d1d'));

    // maiuscole: un selettore per il titolo e uno per la tracklist (Auto / Inglese / Altra lingua / Come sulla fonte)
    const capRow = css(document.createElement('div'), { margin: '3px', fontSize: '12px' });
    const opts = [['auto', 'Auto'], ['en', say('Inglese', 'English')], ['other', say('Altra lingua', 'Other language')], ['keep', say('Come sulla fonte', 'As on source')]];
    const sel = (id, val) => '<select id="' + id + '" style="font-size:11px;margin:0 6px 0 3px">' + opts.map(([v, l]) => '<option value="' + v + '"' + (v === val ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>';
    capRow.title = say('Auto: titolo per titolo secondo la lingua. Altra lingua: solo iniziale (tedesco: sostantivi maiuscoli). Come sulla fonte: solo per grafie ufficiali ammesse dalla wiki.', 'Auto: title by title by language. Other language: first letter only (German: capitalized nouns). As on source: only for official stylings allowed by the wiki.');
    capRow.innerHTML = esc(say('Maiuscole – titolo', 'Caps – title')) + sel('drym_capt', capsTitle) + '<br>' + esc('Tracklist') + sel('drym_capr', capsTracks);
    capRow.querySelector('#drym_capt').addEventListener('change', (e) => { capsTitle = e.target.value; settingsChanged = true; renderPanel(); });
    capRow.querySelector('#drym_capr').addEventListener('change', (e) => { capsTracks = e.target.value; settingsChanged = true; renderPanel(); });
    bar.appendChild(capRow);

    // edizioni fisiche in vendita su Bandcamp
    if (SRC === 'Bandcamp' && (D.physical || []).length && !D.physicalApplied) {
      const box = css(document.createElement('div'), { margin: '6px 3px 2px', fontSize: '12px', opacity: '.9' });
      box.textContent = say('Edizioni fisiche su Bandcamp:', 'Physical editions on Bandcamp:');
      bar.appendChild(box);
      D.physical.forEach((p) => bar.appendChild(btn((p.format || p.type || '?') + (p.name ? ' – ' + p.name.slice(0, 40) : ''), () => applyPhysical(p), '#8e44ad')));
    }

    if (isAnalog() && !durNotPrinted() && (D.tracks || []).some((t) => t.dur)) { // solo se Discogs ha il minutaggio
      const dl = css(document.createElement('label'), { display: 'block', margin: '3px', cursor: 'pointer' });
      dl.title = say('Vinili e nastri: su Rym solo se è stampato sul supporto o sulla copertina', 'Vinyl and tape: on Rym only if printed on the item or the sleeve');
      dl.innerHTML = '<input type="checkbox" id="drym_dur"' + (durVinyl ? ' checked' : '') + '> ' + esc(say('Importa minutaggio (se stampato)', 'Import track times (if printed)'));
      dl.querySelector('input').addEventListener('change', (e) => { durVinyl = e.target.checked; settingsChanged = true; renderPanel(); });
      bar.appendChild(dl);
    }

    // ridisegnando il pannello (es. dopo una spunta) il riepilogo resta
    if (lastReport && filledRaw === rawSeen) report(...lastReport);
    if (!panel.isConnected) document.body.appendChild(panel);
  }

  // ---- aggiornamento senza ricaricare la pagina ----
  // Quando invii un'altra release da Discogs/Bandcamp, il pannello si aggiorna da solo.
  function onNewData(raw) {
    if (loadData(raw)) renderPanel();
  }
  // voce nel menu di Tampermonkey, per non aggiungere pulsanti al pannello || entry in the Tampermonkey menu, so the panel gets no extra button
  if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand(say('Dimentica gli artisti ricordati', 'Forget the remembered artists'), () => { GM_deleteValue(MEM); links.clear(); toast(say('Artisti ricordati cancellati', 'Remembered artists cleared')); });
  if (typeof GM_addValueChangeListener === 'function') {
    try { GM_addValueChangeListener(KEY, (name, oldValue, newValue) => { if (newValue) onNewData(newValue); }); } catch (e) { /* ignora */ }
  }
  // riserva: ricontrolla quando torni sulla scheda o il browser la riprende dalla cache
  window.addEventListener('focus', () => onNewData());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) onNewData(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) onNewData(); });
  // a ogni caricamento della pagina: via i dati già usati per una compilazione o più vecchi di 30 minuti (pannello pulito, niente avvisi del disco precedente)
  try {
    const p0 = JSON.parse(GM_getValue(KEY) || 'null');
    if (p0 && ((p0.savedAt && p0.savedAt === GM_getValue(KEY + '_used')) || Date.now() - (p0.savedAt || 0) > 30 * 60 * 1000)) GM_deleteValue(KEY);
  } catch (e) { GM_deleteValue(KEY); }
  onNewData();
  if (!D) renderPanel();

  // Riepilogo: riga verde (cosa è stato compilato), "Da fare" (solo ciò che richiede un intervento),
  // e tutto il resto in "Dettagli", chiusa di base.
  function report(R, actions) { // actions = titoli proposti ({ title }) e pulsanti "applica" ({ label, run })
    lastReport = [R, actions];
    const out = panel.querySelector('#drym_out');
    out.innerHTML =
      // pannello corto: niente "Da fare"; le note utili stanno in cima ai Dettagli (chiusi)
      '<div style="color:#7dda8a;font-size:12px">✔ ' + say('Compilato', 'Filled') + '</div>' +
      '<details style="margin-top:6px;opacity:.8;font-size:12px"><summary style="cursor:pointer">Dettagli</summary>' +
      [...new Set(R.todo.concat(R.details))].filter((d) => !(mismatchLines.has(d) && !artistMismatch())).map((d) => '<div>' + esc(d) + '</div>').join('') + '</details>';
    const suggested = (actions || []).filter((a) => a.title != null).map((a) => a.title);
    (actions || []).filter((a) => a.title == null && !(a.once && a.done)).forEach((a) => {
      out.appendChild(btn(a.label, (e) => {
        try {
          a.run();
          if (a.once) { a.done = true; e.target.remove(); } else e.target.textContent = '✔ ' + a.label;
        } catch (err) { toast(String(err && err.message || err), false); }
      }, a.color || '#2a6fdb'));
    });
    [...new Set(suggested)].forEach((t) => {
      out.appendChild(btn('Usa titolo: ' + t, (e) => {
        setVal($('#title'), t);
        out.querySelectorAll('button').forEach((b) => { if (b.textContent.startsWith('Titolo applicato')) b.textContent = b.dataset.label; b.disabled = false; });
        e.target.dataset.label = e.target.textContent;
        e.target.textContent = 'Titolo applicato ✔';
        e.target.disabled = true;
      }, '#8e44ad'));
    });
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
})();
