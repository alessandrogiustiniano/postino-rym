// ==UserScript==
// @name         Postino
// @namespace    postino-rym
// @version      1.2.1
// @description  Compila il modulo "Add Release" di Rateyourmusic con i dati di una release di Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music o Deezer. Non invia nulla: anteprima e invio restano a te.
// @author       Alessandro Giustiniano
// @homepageURL  https://github.com/alessandrogiustiniano/postino-rym
// @supportURL   https://github.com/alessandrogiustiniano/postino-rym/issues
// @match        https://rateyourmusic.com/*
// @connect      api.discogs.com
// @connect      www.discogs.com
// @connect      bandcamp.com
// @connect      www.beatport.com
// @connect      musicbrainz.org
// @connect      music.apple.com
// @connect      www.deezer.com
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

// Uso: sulla pagina "Add release" di Rym incolla nel pannello il link della release e premi "Compila modulo"; poi controlla il modulo e invialo tu.
// Sezioni: 1 utilità · 2 pagina di Rym · 3 importazione dal link · 4 lettori delle fonti · 5 release caricata ·
// 6 tabelle del modulo: formati e attributi · 7 paesi, etichette, catalogo · 8 artisti · 9 tipo di release e attributi · 10 posizioni delle tracce ·
// 11 maiuscole · 12 lingua dei titoli · 13 titolo e tracce · 14 musica classica · 15 data di registrazione · 16 crediti · 17 campi del modulo ·
// 18 artisti collegati · 19 opere (classica) · 20 compilazione · 21 pannello

(function () {
  'use strict';

  // =====================================================================
  // 1. UTILITÀ
  // =====================================================================
  const $ = (sel) => document.querySelector(sel);
  const pad2 = (n) => String(n).padStart(2, '0');
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fold = (x) => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const css = (el, styles) => { Object.assign(el.style, styles); return el; };

  function btn(text, onClick, bg = '#2a6fdb') {
    const b = document.createElement('button');
    b.textContent = text;
    b.type = 'button';
    css(b, { background: bg, color: '#fff', border: 'none', borderRadius: '4px', padding: '6px 10px', margin: '3px', cursor: 'pointer', fontSize: '13px', fontWeight: 'bold' });
    b.addEventListener('click', () => { try { onClick(); } catch (e) { console.error('Postino:', e); toast(e.message, false); } });
    return b;
  }

  // avviso temporaneo in basso a destra (verde = ok, rosso = errore)
  function toast(msg, ok = true) {
    let t = document.getElementById('postino_toast');
    if (!t) { t = document.createElement('div'); t.id = 'postino_toast'; document.body.appendChild(t); }
    css(t, { position: 'fixed', bottom: '75px', right: '20px', zIndex: 100000, maxWidth: '380px', padding: '10px 14px',
      background: ok ? '#27ae60' : '#c0392b', color: '#fff', borderRadius: '6px', fontSize: '14px', fontWeight: 'bold',
      boxShadow: '0 2px 8px rgba(0,0,0,.4)', transition: 'opacity .4s', opacity: '1' });
    t.textContent = msg;
    clearTimeout(t.hideTimer);
    t.hideTimer = setTimeout(() => { t.style.opacity = '0'; }, ok ? 4000 : 8000);
  }

  // "Artista (2)" -> "Artista"; "Beatles, The" -> "The Beatles"
  const clean = (s) => String(s == null ? '' : s).replace(/\s\(\d+\)$/, '').trim().replace(/^([^,]+), (The|Los|Las|Les)$/, '$2 $1');
  const isVarious = (name) => /^various( artists)?$/i.test(clean(name));

  // confronto tra nomi: nameKey ("A and B" = "A & B"), looseKey (anche senza "The", accenti e punteggiatura), norm (anche senza " (2)")
  const nameKey = (x) => fold(x).replace(/\s*(&|\band\b|\+)\s*/g, ' & ').replace(/\s+/g, ' ').trim();
  const looseKey = (x) => fold(x).replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
  const norm = (x) => looseKey(clean(x));
  const sameName = (a, b) => { const x = nameKey(a), y = nameKey(b); if (!x || !y) return false; const p = looseKey(a); return x === y || (!!p && p === looseKey(b)); };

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

  // "3:45" / "1:02:05" -> secondi; vuoto -> null
  function durSec(t) {
    if (!t) return null;
    const p = String(t).split(':').map(Number);
    if (p.some(isNaN)) return null;
    return p.reduce((a, v) => a * 60 + v, 0);
  }

  // =====================================================================
  // 2. PAGINA DI RYM
  // =====================================================================
  const form = document.getElementById('release_ac');
  if (document.getElementById('postino')) return; // c'è già l'altra versione (italiana o inglese)

  // link d'ascolto delle ultime release compilate, per la pagina dei link media di Rym
  const MEDIA = 'postino_media';
  const readMedia = () => { try { return JSON.parse(GM_getValue(MEDIA) || '[]').filter((x) => x && Array.isArray(x.links) && x.links.length); } catch (e) { return []; } };

  function saveMedia() {
    if (D.mediaLinks.length) GM_setValue(MEDIA, JSON.stringify([{ url: D.url, artist: D.artist, title: D.title, links: D.mediaLinks }].concat(readMedia().filter((x) => x.url !== D.url)).slice(0, 10)));
  }

  // pagina dei link media: pulsanti con i link della release nominata nella pagina, o dell'ultima compilata
  if (!form) {
    const fields = () => [...document.querySelectorAll('form textarea, form input[type=text], form input[type=url], form input:not([type])')].filter((x) => /url|link|embed|media/i.test((x.name || '') + ' ' + (x.id || '') + ' ' + (x.placeholder || '')));
    const all = /media|link/i.test(location.pathname + location.search) && fields().length ? readMedia() : [];
    if (!all.length) return;
    const page = document.body.textContent.toLowerCase();
    const rel = all.find((x) => [x.artist, x.title].every((y) => y && page.includes(String(y).toLowerCase()))) || all[0];
    const box = css(document.createElement('div'), { position: 'fixed', right: '16px', bottom: '16px', zIndex: 2147483647, background: '#1e1e1e', color: '#eee', padding: '10px', borderRadius: '8px', fontSize: '12px', maxWidth: '360px', boxShadow: '0 2px 10px rgba(0,0,0,.4)' });
    box.innerHTML = '<b>Postino – link media</b><div style="opacity:.7;margin:2px 0 6px">' + esc(rel.artist + ' – ' + rel.title) + '</div>';
    rel.links.forEach((l) => box.appendChild(btn('Inserisci ' + l.service, () => {
      const el = fields().find((x) => !x.value) || fields()[0];
      if (!el) return toast('Campo del link non trovato', false);
      el.value = l.url; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      GM_setClipboard(l.url);
      toast('Link inserito (anche negli appunti): ' + l.service);
    })));
    box.appendChild(btn('×', () => box.remove(), '#555'));
    box.id = 'postino';
    document.body.appendChild(box);
    return;
  }

  const W = unsafeWindow;

  // =====================================================================
  // 3. IMPORTAZIONE DAL LINK
  // =====================================================================
  const WAIT = 25000; // fonte che non risponde: ci si ferma dopo 25 secondi
  const OFFLINE = 'la fonte non è raggiungibile';
  const NO_DATA = 'dati della release non trovati';
  const MISSING_TRACKS = 'La pagina della fonte non contiene tutte le tracce: completa la tracklist a mano';

  // richiesta GET: ok(testo) oppure ko(motivo); il motivo è il codice HTTP o una frase
  function get(url, ok, ko, opt) {
    GM_xmlhttpRequest(Object.assign({
      method: 'GET', url, timeout: WAIT,
      ontimeout: () => ko('la fonte non risponde, riprova'),
      onerror: () => ko(OFFLINE),
      onload: (r) => (r.status === 200 ? ok(r.responseText || '') : ko(r.status))
    }, opt || {}));
  }

  function getJSON(url, ok, ko, timeout) {
    const headers = { Accept: 'application/json' };
    const token = /^https:\/\/api\.discogs\.com\//.test(url) ? String(GM_getValue('discogs_token') || '').trim() : '';
    if (token) headers.Authorization = 'Discogs token=' + token;
    get(url, (text) => {
      const data = tryRead(() => parseData(text));
      if (data && typeof data === 'object') ok(data); else ko(NO_DATA);
    }, ko, { headers, anonymous: true, timeout: timeout || WAIT }); // anonymous: senza i cookie del sito, che possono far rispondere 401 a Discogs
  }

  // JSON di una fonte, senza le voci vuote delle liste
  const parseData = (text) => JSON.parse(text, (key, v) => (Array.isArray(v) ? v.filter((x) => x != null) : v));

  // lettura dei dati di una fonte: un dato rotto o una pagina cambiata non deve fermare il pannello
  function tryRead(read) {
    try { return read(); } catch (e) { console.warn('Postino:', e); return null; }
  }

  // link incollato: va bene anche senza https:// o con altro testo intorno
  function readLink(text) {
    const m = String(text || '').match(/(?:[\w-]+\.)+[a-z]{2,}\/[^\s<>"']+/i);
    try { return m ? new URL('https://' + m[0].replace(/[).,;\]]+$/, '')) : null; } catch (e) { return null; }
  }

  // legge la release dalla fonte senza aprirla: done(dati) oppure fail(motivo). Gli indirizzi sono quelli permessi in @connect
  function importFromLink(text, done, fail) {
    const u = readLink(text);
    if (!u) return fail('link non valido');
    const at = (site) => u.hostname === site || u.hostname.endsWith('.' + site);
    const page = (url, read, offline) => get(url, (html) => {
      const data = tryRead(() => read(new DOMParser().parseFromString(html, 'text/html'), new URL(url)));
      if (data) done(data); else fail(NO_DATA);
    }, (why) => fail(why === OFFLINE && offline ? offline : why));
    const other = () => fail('il link non è di una release o di un album');
    const open = (re, base, read, offline) => { const m = u.pathname.match(re); if (m) page(base + m[0], read, offline); else other(); };
    if (at('discogs.com')) {
      const m = u.pathname.match(/\/(release|master)\/(\d+)/);
      return m ? importDiscogs(m[1], m[2], done, fail) : other();
    }
    // un artista con un dominio suo: bandcamp.com rimanda là, dove lo script non può leggere
    if (at('bandcamp.com')) return open(/^\/(?:album|track)\/[^/]+/, u.origin, readBandcamp, 'pagina non raggiungibile; quelle con un dominio proprio non si possono leggere');
    if (at('beatport.com')) return open(/^.*\/release\/[^/]+\/\d+/, 'https://www.beatport.com', readBeatport);
    if (at('musicbrainz.org')) return open(/^\/release\/[0-9a-f-]{36}/i, 'https://musicbrainz.org', readMusicBrainz);
    if (at('apple.com')) return open(/^.*\/album\/.+/, 'https://music.apple.com', readApple);
    if (at('deezer.com')) return open(/^.*\/album\/\d+/, 'https://www.deezer.com', readDeezer);
    return fail('sito non supportato (Discogs, Bandcamp, Beatport, MusicBrainz, Apple Music, Deezer)');
  }

  // Discogs: API, con la pagina del sito per gli artisti delle sotto-tracce (l'API non li dà) e di riserva se l'API rifiuta; poi nomi alternativi
  // dell'artista e anno del master
  function importDiscogs(kind, id, done, fail) {
    const API = 'https://api.discogs.com/', SITE = 'https://www.discogs.com/';
    const refused = (why) => why === 401 || why === 403;
    const stop = (why) => fail(refused(why) ? ('Discogs ha rifiutato la richiesta (' + why + '). Serve un token personale: discogs.com/settings/developers') : why);
    // token personale: si chiede al massimo una volta per importazione, poi resta salvato
    let asked = false;
    const askToken = () => {
      if (asked) return false;
      asked = true;
      const t = String(prompt('Discogs chiede un token personale per leggere i dati.\nCrealo su discogs.com/settings/developers ("Generate new token") e incollalo qui (resta salvato):', '') || '').trim();
      if (t) GM_setValue('discogs_token', t);
      return !!t;
    };
    const finish = (d, master, doc) => {
      const data = tryRead(() => readDiscogs(d, doc));
      if (!data) return fail(NO_DATA);
      const setMaster = (m) => { data.masterYear = m.year || null; data.mainRelease = m.main_release || null; };
      if (master) { setMaster(master); data.fromMaster = true; }
      const year = () => (master || !d.master_id ? done(data) : getJSON(API + 'masters/' + d.master_id, (m) => { setMaster(m); done(data); }, () => done(data), 8000));
      const a = (d.artists || []).find((x) => x && x.id && !isVarious(x.name));
      if (!a) return year();
      getJSON(API + 'artists/' + a.id, (x) => {
        if (!(x.members || []).length) data.firstName = firstNameOf(a.name, x.realname);
        data.latinName = [a.name].concat(x.namevariations || []).filter((y) => typeof y === 'string').map(clean).find((y) => /\p{Script=Latin}/u.test(y)) || '';
        data.aliases = [x.realname].concat((x.aliases || []).map((y) => y && y.name), x.namevariations || []).filter((y) => typeof y === 'string' && y.trim()).map(clean).slice(0, 30);
        year();
      }, year, 8000);
    };
    const fromApi = (rid, master, doc) => getJSON(API + 'releases/' + rid, (d) => finish(d, master, doc), (why) => {
      const d = doc && tryRead(() => discogsPageToApi(doc));
      if (d && String(d.id) === String(rid)) {
        const data = tryRead(() => readDiscogs(d, doc));
        if (data) return done(data);
      }
      if (refused(why) && askToken()) return fromApi(rid, master, doc);
      stop(why);
    });
    const release = (rid, master) => get(SITE + 'release/' + rid, (html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      fromApi(rid, master, doc.getElementById('dsdata') ? doc : null);
    }, () => fromApi(rid, master, null), { timeout: 12000 });
    // master: la release principale, dall'API o dalla pagina
    const fromMaster = () => getJSON(API + 'masters/' + id, (m) => (m.main_release ? release(m.main_release, m) : fail(NO_DATA)), (why) => {
      const again = () => (refused(why) && askToken() ? fromMaster() : stop(why));
      get(SITE + 'master/' + id, (html) => {
        const m = html.match(/mainRelease[^}]{0,80}?Release:\{\\?"discogsId\\?":(\d+)/) || html.match(/href="\/release\/(\d+)/);
        if (m) release(m[1], null); else again();
      }, again);
    });
    if (kind === 'master') fromMaster(); else release(id, null);
  }

  // =====================================================================
  // 4. LETTORI DELLE FONTI
  // =====================================================================
  // ogni lettore restituisce i campi elencati in checkRelease(); quelli che mancano prendono un valore vuoto

  // testo di un dato, su una riga; niente -> ''
  const oneLine = (x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();

  // testo semplice, per titoli e nomi (wiki "Text formatting"): caratteri normali, apostrofi, virgolette e trattini dritti, parentesi tonde, niente
  // di invisibile
  const SMALL_CAPS = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ';

  function plainText(s0) {
    let x = String(s0 == null ? '' : s0);
    x = x.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, (c, i) => (c === '\u200D' && /\p{Extended_Pictographic}/u.test(x) ? c : ''));  // zero-width (non dentro un'emoji)
    // segni larghi: lo spazio che contengono resta ("曲（Live）" -> "曲 (Live)")
    x = x.replace(/(?<=\S)（(?=\s*[\p{Script=Latin}\d])|(?<=[\p{Script=Latin}\d])（/gu, ' (').replace(/([）：；，！？])(?=[\p{Script=Latin}\d])/gu, '$1 ');
    x = x.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
    // caratteri che imitano un font: 𝐁𝐨𝐥𝐝, Ⓑ, 🅱, ʙᴏʟᴅ, ﬁ -> Bold, fi
    x = x.replace(/[\u{1D400}-\u{1D7FF}\u24B6-\u24E9\uFB00-\uFB06]/gu, (c) => c.normalize('NFKC'));
    x = x.replace(/[\u{1F130}-\u{1F149}\u{1F150}-\u{1F169}\u{1F170}-\u{1F189}]\uFE0F?/gu, (c) => String.fromCharCode(65 + (c.codePointAt(0) - 0x1F130) % 32));
    x = x.replace(new RegExp('[' + SMALL_CAPS + ']{2,}', 'gu'), (w) => (/[^x]/.test(w) ? [...w].map((c) => String.fromCharCode(97 + [...SMALL_CAPS].indexOf(c))).join('') : w));
    // lettere coperte di segni ("zalgo") o sbarrate ("H̷i̷"): restano le lettere
    const zalgo = /\p{L}[\u0300-\u036F]{2,}/u.test(x);
    if (zalgo || /[\u0334-\u0338\u0488\u0489]/.test(x)) x = (zalgo ? x.normalize('NFD') : x).replace(/[\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/g, '').normalize('NFC');
    x = x.replace(/[‘’‚‛′ʼ´`]/g, "'").replace(/[“”„‟″]/g, '"').replace(/\b(\d{1,2})\s?''(?!')/g, '$1"').replace(/…/g, '...'); // "12'' Mix" -> "12" Mix"
    x = x.replace(/[‐‑‒–—―−]/g, '-').replace(/[∕⁄]/g, '/').replace(/[∶꞉׃]/g, ':');
    if ((x.match(/\{/g) || []).length === (x.match(/\}/g) || []).length) x = x.replace(/\{/g, '(').replace(/\}/g, ')');
    return x.replace(/[⟨〈]/g, '<').replace(/[⟩〉]/g, '>').replace(/(<+)(?!\s|3(?!\d))([^<>]*[^\s<>])(>+)/g, (all, a, t, b) => (a.length === b.length ? '('.repeat(a.length) + t + ')'.repeat(a.length) : all)); // non "<3"
  }

  // chi compila o presenta una raccolta
  const COMPILER_ROLE = /\b(compiled|compiler|presenter|presented|selected|selector|curated|curator)\b/i;

  // contenitori, non formati
  const isContainer = (x) => /^(Box Set|All Media)$/.test(x.name || '');

  // supporti con i lati
  const SIDED_FMT = /^(vinyl|lathe cut|flexi-disc|shellac|acetate|cassette|microcassette|reel-to-reel|8-track cartridge)$/i;

  // 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB (box set)
  const sideLetter = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

  // intestazioni della tracklist: i nomi dei lati ("Side A", "This Side") non si scrivono; dei dischi resta solo il titolo ("CD 1: The Album" → "The
  // Album") (wiki "Standards for track listings")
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

  // codici degli artisti sulla fonte: servono per ricordare un artista già collegato, senza confondere gli omonimi
  function artistIds(prefix, pairs) {
    const seen = new Set();
    return pairs.filter(([name, id]) => { const n = String(name || '').trim(), k = n + '|' + id; if (!n || !id || isVarious(n) || /^(unknown( artist)?|no artist|anonymous|traditional|\[.*\])$/i.test(n) || seen.has(k)) return false; seen.add(k); return true; })
      .map(([name, id]) => [String(name).trim(), prefix + id]).slice(0, 600);
  }

  // servizi accettati nei media link di Rym (wiki "Media links" §1): niente YouTube Music né playlist; Bandcamp e SoundCloud vogliono il codice da
  // incorporare, non il link
  const MEDIA_SERVICES = [['Spotify', /open\.spotify\.com\/(?:intl-[a-z-]+\/)?album\//i], ['Apple Music', /music\.apple\.com\/.*\/album\//i], ['Deezer', /deezer\.com\/(?:[a-z]{2}\/)?album\//i],
    ['Tidal', /tidal\.com\/(?:browse\/)?album\//i], ['Qobuz', /qobuz\.com\/.*album\//i], ['YouTube', /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?|youtu\.be\/)/i]];

  function mediaFrom(urls) {
    const out = [];
    (urls || []).forEach((u) => {
      const svc = MEDIA_SERVICES.find(([, re]) => re.test(u || ''));
      if (!svc) return;
      // Spotify: solo open.spotify.com, senza "intl-xx" e parametri
      let url = String(u).trim();
      if (svc[0] === 'Spotify') url = url.replace(/\/intl-[a-z-]+\//i, '/').replace(/\?.*$/, '');
      if (svc[0] === 'YouTube') { const id = (url.match(/[?&]v=([\w-]{6,})|youtu\.be\/([\w-]{6,})/) || []).slice(1).find(Boolean); if (!id) return; url = 'https://www.youtube.com/watch?v=' + id; }
      if (!out.some((x) => x.url === url)) out.push({ service: svc[0], url });
    });
    return out;
  }

  // tracce senza titolo: su Discogs "Unknown", su MusicBrainz "[unknown]" -> "Untitled" ("[untitled]" su Rym)
  const UNKNOWN = /^[\[(]?\s*unknown(?:\s+(?:title|track|song))?\s*[\])]?$/i;
  const noUnknown = (title) => (UNKNOWN.test(oneLine(title)) ? 'Untitled' : title);

  // numero di lettere diverse tra due parole
  function letterGap(x, y) {
    let row = Array.from({ length: y.length + 1 }, (v, j) => j);
    [...x].forEach((c, i) => { let diag = i; row[0] = i + 1; [...y].forEach((d, j) => { const up = row[j + 1]; row[j + 1] = Math.min(up + 1, row[j] + 1, diag + (c === d ? 0 : 1)); diag = up; }); });
    return row[y.length];
  }

  // nome per i crediti (wiki "Add release information" §18.6): il nome intero dell'artista, non la variante stampata ("M. Rother" -> "Michael
  // Rother"); uno pseudonimo ("Jack Frost" per Bob Dylan) resta
  function creditName(printed, name) {
    const p = clean(printed), n = clean(name);
    if (!p || !n || looseKey(p) === looseKey(n)) return n || p;
    const words = (x) => fold(x).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(?:the|and|of|dj|mc|jr|sr|dr|mr|mrs|ms)$/.test(w));
    const a = words(p), b = words(n), latin = (x) => /\p{Script=Latin}/u.test(x), dj = (x) => /^(?:dj|mc)\s/i.test(x);
    const near = (x, y) => x === y || (x[0] === y[0] && (x.length === 1 || y.length === 1 || (Math.min(x.length, y.length) >= 5 && letterGap(x, y) <= 2)));
    const inside = (x, y) => { let i = 0; y.forEach((w) => { if (i < x.length && near(x[i], w)) i++; }); return !!i && i === x.length; };
    const initials = (x, y) => x.length === 1 && y.length > 1 && x[0] === y.map((w) => w[0]).join('');
    const variation = latin(p) !== latin(n) || (!(dj(p) !== dj(n) && a.length !== b.length) && (inside(a, b) || inside(b, a))) || initials(a, b) || initials(b, a) ||
      (a.length > 1 && b.length > 1 && (near(a[a.length - 1], b[b.length - 1]) || a.some((w, i) => w.length > 2 && b.some((v, j) => v === w && i + j > 0))));
    if (!variation) return p;
    // "J. Smith" sulla fonte, "John Smith" sul disco: il nome intero è quello stampato
    return b.some((w) => w.length === 1) && a.length >= b.length && a.every((w) => w.length > 1) ? p : n;
  }

  // nome di battesimo, se l'artista è una persona col suo nome ("Kate Bush", all'anagrafe "Catherine Bush")
  function firstNameOf(name, real) {
    const a = clean(name).split(/\s+/), b = clean(real).split(/\s+/), last = (x) => looseKey(x[x.length - 1]);
    if (a.length < 2 || b.length < 2 || /^(?:dj|mc|lil|big|young|kid|dr|sir|mr|mrs|miss|captain|king|queen|prince|lady|little|old|the)\.?$/i.test(a[0])) return '';
    return looseKey(a[0]) === looseKey(b[0]) || last(a) === last(b) ? a[0] : '';
  }

  // varianti stampate -> nome intero, per gli ospiti scritti nel nome dell'artista
  const variantsOf = (list) => list.map((x) => [clean(x.anv), creditName(x.anv, x.name)]).filter(([p, n]) => p && n && p !== n);

  // nei crediti restano testo semplice, senza collegamento (wiki "Add release information" §18.4.3)
  const ANON = /^\(?(?:anonymous|anon\.?|unknown(?: artist)?)\)?$/i;

  // "none" su Discogs, "[none]" su MusicBrainz: la release non ha un numero di catalogo
  const catalog = (c) => { const catno = oneLine(c), none = /^[\[(]?(?:none|n\/a)[\])]?$/i.test(catno); return { catno: none ? '' : catno, none }; };

  // "A (feat. B)" nel nome di un artista -> "A feat. B"
  const openFeat = (name) => name.replace(/\s*[(\[]\s*((?:feat\.?|ft\.?|featuring)\s+[^()\[\]]+?)\s*[)\]]/gi, ' $1');

  // due artisti che firmano insieme una traccia: sempre "&" (wiki "Standards for track listings" §3); "feat.", "with", "vs." e "presents" restano
  const linkWord = (join) => (/^(?:and|x|\+|et|und|y|e)$/i.test(join) ? '&' : join);

  // ["A", "B"] -> "A & B"
  const withAnd = (names) => names.map((name, i) => ({ name, join: i < names.length - 1 ? '&' : '' }));

  // Discogs: risposta dell'API; la pagina (doc) dà gli artisti delle sotto-tracce che l'API a volte non ha
  function readDiscogs(d, doc) {
    // artista
    let artist = '';
    (d.artists || []).forEach((a) => {
      artist += clean(a.anv || a.name);
      if (a.join) artist += a.join === ',' ? ', ' : ' ' + a.join + ' ';
    });
    artist = artist.trim();

    // data
    const [y, mo, da] = (d.released || String(d.year || '')).split('-');

    // formato: salta i contenitori ("Box Set", "All Media") e prende il primo supporto reale
    const media = (d.formats || []).filter((x) => !isContainer(x));
    const f = media[0] || (d.formats || [])[0] || {};

    // tracce. Le opere in più movimenti ("index track" di Discogs) diventano, come su Rym, una riga d'intestazione senza numero (il titolo
    // dell'opera) seguita dai movimenti. Anche le intestazioni di sezione ("Registrazioni Live", il nome di un'opera…) diventano righe senza numero;
    // si saltano solo quelle generiche dei lati ("Side A") e dei supporti senza titolo ("CD 1", "DVD").
    const classical = (d.genres || []).includes('Classical');
    const sidedFmt = SIDED_FMT.test(f.name || '');
    let sideNo = 0; // lato corrente dalle intestazioni
    const PLAIN_MEDIA_HEADING = /^(cd|dvd|blu-?ray|bd|sacd|disc|disk|lp|vinyl|cassette|tape|record|vhs)\s*[-.:#]?\s*\d*\.?$/i;
    const MEDIA_HEADING = /^(cd|dvd|blu-?ray|bd|sacd|disc|disk|vhs)\b/i; // es. 'DVD "Concerto Live"'
    // artista della traccia (compilation V/A): "Adham Zahran", "A & B", "A feat. B"
    const artistOf = (list) => {
      let a = '';
      (list || []).forEach((x) => { const join = linkWord(oneLine(x.join)); a += clean(x.anv || x.name); if (join) a += join === ',' ? ', ' : ' ' + join + ' '; });
      return a.trim();
    };
    const namesOf = (list) => (list || []).map((x) => clean(x.name)).filter((x) => x && !isVarious(x));
    // l'API a volte non dà gli artisti delle sottotracce: si prendono dai dati della pagina Discogs (stessa release)
    const pageArtists = new Map();
    try {
      const ds = parseData(doc && doc.getElementById('dsdata') ? doc.getElementById('dsdata').textContent : 'null').data || {};
      if (Object.keys(ds).some((k) => k === 'Release:{"discogsId":' + d.id + '}')) {
        Object.values(ds).forEach((v) => {
          if (!v || !/^(Sub)?Track$/.test(v.__typename || '') || !(v.primaryArtists || []).length) return;
          const list = v.primaryArtists.map((a) => ({ name: a.displayName || '', anv: a.nameVariation || '', join: a.joiningText || '' }));
          pageArtists.set((v.position || '').trim() + '|' + (v.title || '').trim(), list);
        });
      }
    } catch (e) { /* pagina senza dati: si usa solo l'API */ }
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
        if (rh.side) sideNo++;
        if (!h || PLAIN_MEDIA_HEADING.test(h) || !rh.title) return;
        const row = { pos: '', title: rh.title, dur: '', header: true };
        if (MEDIA_HEADING.test(h)) row.mediaHeading = true; // sostituita dalla riga "CD"/"DVD" se ci sono più supporti
        tracks.push(row);
        return;
      }
      if (t.type_ === 'index' && Array.isArray(t.sub_tracks) && t.sub_tracks.length) {
        tracks.push({ pos: '', title: t.title, dur: '', header: true });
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
          tracks.push(hint({ pos, title: noUnknown(s.title), dur: s.duration || '', artist: artistOf(sa), artists: namesOf(sa) }));
        });
        return;
      }
      if (t.type_ === 'track' || t.type_ === 'index') {
        n++;
        tracks.push(hint({ pos: (t.position || String(n)).trim(), title: noUnknown(t.title), dur: t.duration || '', artist: artistOf(t.artists), artists: namesOf(t.artists) }));
      }
    });

    const roles = (list, re) => (list || []).filter((c) => re.test(c.role || ''));
    const extra = (d.extraartists || []).filter(Boolean), compiled = roles(extra, COMPILER_ROLE).filter((c) => !c.tracks);
    const everyTrack = (d.tracklist || []).flatMap((t) => [t].concat(t.sub_tracks || []));
    const people = [d].concat(everyTrack).flatMap((x) => [].concat(x.artists || [], x.extraartists || [])).filter(Boolean);
    const credit = (c, tracks) => ({ name: creditName(c.anv, c.name), printed: clean(c.anv || c.name), role: c.role, tracks });
    const idents = (re) => (d.identifiers || []).filter((x) => re.test(x.type || ''));
    const descs = (list) => list.flatMap((x) => x.descriptions || []), texts = (list) => list.map((x) => x.text || '').filter(Boolean), formats = (d.formats || []).filter(Boolean);
    return {
      source: 'Discogs', id: d.id, url: 'https://www.discogs.com/release/' + d.id,
      artist, artistSearch: clean((d.artists || [])[0]?.name || artist),
      // artisti principali con le congiunzioni ("&", "Feat.", "/")
      artistsList: (d.artists || []).map((a) => ({ name: clean(a.name), anv: clean(a.anv), join: (a.join || '').trim(), various: isVarious(a.name) })),
      artistIds: artistIds('d', people.flatMap((a) => [[clean(a.name), a.id], [clean(a.anv), a.id]])), variants: variantsOf(people),
      various: (d.artists || []).some((a) => isVarious(a.name)), classical,
      title: d.title, year: y === '0000' ? '' : y, month: mo, day: da, country: d.country,
      labels: (d.labels || []).map((l) => Object.assign({ name: clean(l.name) }, catalog(l.catno))),
      series: (d.series || []).map((x) => clean(x.name) + (x.catno && !/^none$/i.test(x.catno) ? ' ' + x.catno : '')),
      rightsSocieties: idents(/rights society/i).map((x) => x.value), depositoLegal: idents(/dep[oó]sito legal/i).length > 0,
      // tipo e misura li decide il supporto principale (con il contenitore "Box Set"); il colore, solo i vinili
      formatName: f.name, descriptions: descs(formats), mainDescriptions: descs(formats.filter((x) => x === f || isContainer(x))),
      formatTexts: texts(formats), vinylTexts: texts(formats.filter((x) => /vinyl|lathe|flexi|shellac/i.test(x.name || ''))),
      formatsAll: formats, boxSet: formats.some((x) => x.name === 'Box Set'),
      tracks,
      // crediti di tutta la release (con il campo delle tracce) e delle singole tracce
      creditList: extra.map((c) => credit(c, c.tracks)).concat(everyTrack.flatMap((t) => (t.extraartists || []).filter(Boolean).map((c) => credit(c, t.position)))),
      // chi ha compilato o presentato la raccolta (può essere anche l'artista della release)
      compilers: compiled.map((c) => clean(c.name)),
      performers: roles(extra, /conductor|orchestra|ensemble|choir|chorus|soloist|quartet|trio|violin|viola|cello|piano|soprano|tenor|baritone|mezzo|contralto|harpsichord|organ|guitar|flute|oboe|clarinet|bassoon|horn|trumpet|harp/i).map((c) => clean(c.anv || c.name)),
      genres: d.genres, styles: d.styles, notes: d.notes,
      artUrl: ((d.images || []).find((x) => x.type === 'primary') || (d.images || [])[0] || {}).uri
    };
  }

  // pagina della release Discogs (dati "dsdata") nella stessa forma dell'API: serve quando l'API non risponde
  function discogsPageToApi(doc) {
    const el = doc && doc.getElementById('dsdata');
    if (!el) return null;
    const d = (parseData(el.textContent) || {}).data || {};
    const rk = Object.keys(d).find((k) => /^Release:\{/.test(k));
    if (!rk) return null;
    const rel = d[rk];
    const ref = (x) => (x && x.__ref ? d[x.__ref] || {} : x || {});
    const idOf = (x) => { const m = String((x && x.__ref) || '').match(/(\d+)/); return m ? +m[1] : null; };
    const cap = (x) => String(x || '').toLowerCase().replace(/_/g, ' ').replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    const arts = (l) => (l || []).map((a) => ({ name: a.displayName || ref(a.artist).name || '', anv: a.nameVariation || '', join: a.joiningText || '', id: idOf(a.artist) }));
    const credits = (l) => (l || []).map((c) => ({ name: c.displayName || ref(c.artist).name || '', anv: c.nameVariation || '', role: c.creditRole || '', tracks: c.applicableTracks || '', id: idOf(c.artist) }));
    const track = (t) => ({ type_: String(t.trackType || 'TRACK').toLowerCase(), position: t.position || '', title: t.title || '', duration: secToTime(t.durationInSeconds),
      artists: arts(t.primaryArtists), extraartists: credits(t.trackCredits), sub_tracks: t.subTracks ? t.subTracks.map(ref).map(track) : undefined });
    const labels = [], series = [];
    (rel.labels || []).forEach((l) => {
      const name = l.displayName || ref(l.label).name || '';
      const list = { LABEL: labels, SERIES: series }[l.labelRole];
      if (list) list.push({ name, catno: l.catalogNumber || 'none' });
    });
    const ik = Object.keys(rel).find((k) => /^images/.test(k));
    const img = ik && rel[ik] && rel[ik].edges && rel[ik].edges[0] ? ref(rel[ik].edges[0].node) : null;
    const full = img && img.fullsize ? String(img.fullsize.__ref || '').match(/"sourceUrl":"([^"]+)"/) : null;
    const nk = rel.notes ? Object.keys(rel.notes).find((k) => /^html/.test(k)) : null;
    const notes = nk ? String(rel.notes[nk] || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '';
    return {
      id: rel.discogsId, title: rel.title || '', artists: arts(rel.primaryArtists), released: rel.released || '', year: +(String(rel.released || '').slice(0, 4)) || 0,
      country: rel.country || '', labels, series,
      formats: (rel.formats || []).map((f) => ({ name: f.name, qty: String(f.quantity || '1'), descriptions: f.description || [], text: f.text || '' })),
      genres: rel.genres || [], styles: rel.styles || [], notes,
      identifiers: (rel.barcodes || []).map((b) => ({ type: cap(b.type).replace(/^Matrix Runout$/, 'Matrix / Runout'), value: b.value || '', description: b.description || '' })),
      extraartists: credits(rel.releaseCredits), tracklist: (rel.tracks || []).map(ref).map(track),
      master_id: idOf(rel.masterRelease), images: full ? [{ type: 'primary', uri: full[1] }] : []
    };
  }

  // Bandcamp: dati dell'album nella pagina (data-tralbum e schema.org)
  function readBandcamp(doc, loc) {
    const ld = readJsonLd(doc) || {}, tr = readTralbum(doc) || {}, cur = tr.current || {};
    const nameOf = (x) => String((x && x.name) || '').trim();
    const keyOf = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const isTrack = loc.pathname.startsWith('/track/');
    const title = stripPromo(String(cur.title || ld.name || '').trim());
    const artist = String(tr.artist || nameOf(ld.byArtist)).trim();
    if (!title || !artist) throw new Error('no data');
    // artista scritto apposta sulla pagina di un altro (di solito un'etichetta): non si indovina
    const account = nameOf(ld.publisher);
    const labelish = /\b(records?|recordings|sounds?|music|label|tapes|audio|editions?|productions?|imprint|collective)\b/i.test(artist);
    const explicit = !!account && keyOf(account) !== keyOf(artist) && !labelish && !isVarious(artist);

    // tracce: dal blocco data-tralbum, se no da schema.org
    const info = (Array.isArray(tr.trackinfo) ? tr.trackinfo : []).filter(Boolean);
    const items = ((ld.track && ld.track.itemListElement) || []).map((x) => Object.assign({ position: x.position }, x.item));
    const tracks = (info.length ? info.map((t) => ({ pos: t.track_num, title: t.title, dur: secToTime(t.duration), artist: t.artist }))
      : items.length ? items.map((t) => ({ pos: t.position, title: t.name, dur: secToTime(isoToSec(t.duration)) }))
        : isTrack ? [{ title: ld.name || title, dur: secToTime(isoToSec(ld.duration)) }] : [])
      .slice(0, isTrack ? 1 : undefined).map((t, i) => ({ pos: isTrack ? '1' : String(+t.pos || i + 1), title: String(t.title || ''), dur: t.dur, artist: String(t.artist || '').trim() }));
    splitTrackTitles(tracks, artist, title);
    const people = (x) => x.split(/\s*,\s*|\s+&\s+/).map((y) => y.trim()).filter(Boolean);
    tracks.forEach((t) => { t.artist = openFeat(noCountry(t.artist)); t.artists = t.artist.split(FEAT_SEP).flatMap(people); });

    // artista: con nomi diversi nelle tracce è un V/A (o uno split) dell'etichetta che pubblica
    const names = [];
    tracks.forEach((t) => people(t.artist.split(FEAT_SEP)[0]).forEach((n) => { if (!names.some((x) => keyOf(x) === keyOf(n))) names.push(n); })); // gli ospiti non contano
    const others = names.filter((n) => keyOf(n) !== keyOf(artist));
    const saysVA = /\b(various artists|v\/a)\b|(^|[\s\/|(\[-])va([\s)\]:|\/-]|$)/i.test((cur.title || ld.name || '') + ' ' + artist);
    const multi = others.length >= 2 || (saysVA && names.length >= 2);
    let who = artist, relTitle = title;
    if (!multi && !explicit && others.length === 1 && names.length === 1 && (labelish || tracks.every((t) => t.artists.length))) who = others[0];
    // "Artista - Titolo [CAT]" sulla pagina di un'etichetta
    const pair = !multi && title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (pair) {
      const first = pair[1].trim(), code = /[\[(]\s*[A-Za-z]{2,8}[\s-]?\d{2,5}[A-Za-z]?\s*[\])]\s*$/.test(title);
      const guess = !explicit && !saysVA && who === artist && (labelish || code || (names.length === 1 && keyOf(names[0]) === keyOf(first)));
      if (keyOf(first) === keyOf(who) || guess) { who = first; relTitle = pair[2].trim(); }
    }

    // edizioni in vendita: digitale e fisiche; etichetta: "recordLabel", poi chi pubblica se è diverso dall'artista
    const editions = [].concat(ld.albumRelease || (ld.inAlbum && ld.inAlbum.albumRelease) || []).filter((x) => x && typeof x === 'object');
    const labelOf = (x) => nameOf(x && x.recordLabel);
    const label = labelOf(editions.find((x) => /DigitalFormat$/.test(String(x.musicReleaseFormat || '')))) || editions.map(labelOf).find(Boolean) || account;
    const labels = label && keyOf(label) !== keyOf(artist) ? [{ name: label }] : multi || who !== artist ? [{ name: artist }] : [];

    // la data di uscita la sceglie l'artista, quella di pubblicazione dice quando l'album è comparso
    const day = (v) => { const x = new Date(v || ''); return isNaN(x) ? '' : [x.getUTCFullYear(), pad2(x.getUTCMonth() + 1), pad2(x.getUTCDate())].join('-'); };
    const relDate = day(cur.release_date || tr.album_release_date || ld.datePublished), pubDate = day(cur.publish_date);
    // Bandcamp c'è dal 2008: una data precedente è quella originale, non dell'issue digitale; Rym la vuole vuota
    const oldDate = relDate && relDate < '2008' ? relDate : '';
    const [y, m, d] = (oldDate ? '' : relDate).split('-');

    // su Rym l'issue Bandcamp è quella che si scarica, sempre lossless (wiki "Digital releases" §1.1); se la pagina non offre il download c'è un
    // avviso
    const noDownload = !tr.freeDownloadPage && info.length > 0 && info.every((t) => t.is_downloadable === false);
    const partOfAlbum = isTrack && !!(tr.album_url || (ld.inAlbum && ld.inAlbum.numTracks > 1));
    const artId = tr.art_id || cur.art_id;

    // testi della pagina: i crediti scritti a mano diventano righe di crediti
    const textOf = (sel) => [...doc.querySelectorAll(sel)].map((el) => { const c = el.cloneNode(true); c.querySelectorAll('br').forEach((b) => b.replaceWith('\n')); return c.textContent; }).join('\n');
    const about = String(cur.about || textOf('.tralbum-about')), credits = String(cur.credits || textOf('.tralbum-credits'));

    return {
      source: 'Bandcamp', url: loc.origin + loc.pathname,
      artist: multi ? 'Various Artists' : who, artistSearch: multi ? '' : who, various: multi || isVarious(artist),
      title: relTitle, year: y, month: m, day: d, oldDate, relDate, pubDate,
      lateUpload: !!relDate && !!pubDate && Date.parse(pubDate) - Date.parse(relDate) > 45 * 864e5, // ristampa digitale di un disco più vecchio?
      preorder: !!(tr.album_is_preorder || tr.is_preorder), partOfAlbum, typeHint: isTrack && !partOfAlbum ? 'i' : '',
      labels, labelLocation: nameOf(ld.publisher && ld.publisher.foundingLocation), selfReleased: !labels.length,
      formatName: 'File', streaming: true, lossless: true, noDownload,
      tracks, creditList: credits.split(/[\r\n;]+/).flatMap((l) => readCreditLine(l, tracks.length) || []),
      styles: [...doc.querySelectorAll('.tralbum-tags a, a.tag')].map((a) => a.textContent),
      notes: [about, credits].filter(Boolean).join('\n'),
      cc: !!doc.querySelector('a[href*="creativecommons.org/licenses"], #license a[href*="creativecommons.org"]'),
      artUrl: artId ? 'https://f4.bcbits.com/img/a' + String(artId).padStart(10, '0') + '_0.jpg' : '', noArt: !artId, // _0: il file caricato dall'artista
      mediaLinks: bandcampEmbed(doc, loc, title, artist),
      physical: physicalEditions(editions, Array.isArray(tr.packages) ? tr.packages.filter(Boolean) : [], day)
    };
  }

  // titoli con dentro posizione e artista ("A1 Ter Bandits : Calling Pete"): in t.title resta solo il titolo
  function splitTrackTitles(tracks, artist, relTitle) {
    if (tracks.length < 2) return;
    const key = (x) => x.toLowerCase().replace(/\s+/g, ' ').trim(), same = (list) => new Set(list.map(key)).size === 1;
    // posizioni: solo se sono in ordine; "99 Problems" e "7 AM" sono titoli
    const POS = /^\s*([A-Za-z]?\d{1,2}|[A-Za-z](?=\s*[.):]|\s+[-–—]\s))(?:\s*[.):]\s*|\s+[-–—]\s+|\s+)(?=\S)/;
    const marks = tracks.map((t) => ((t.title.match(POS) || [])[1] || '').toUpperCase());
    const next = (a, b) => { const p = (x) => [x.replace(/\d+$/, ''), +(x.match(/\d+$/) || [0])[0]], [A, i] = p(a), [B, j] = p(b); return A === B ? j === i + 1 : !!A && !!B && B.charCodeAt(0) === A.charCodeAt(0) + 1 && (j <= 1 || j === i + 1); };
    if (/^(?:[A-Z]?0?1|[A-Z])$/.test(marks[0]) && marks.every((x, i) => x && (!i || next(marks[i - 1], x)))) {
      const rest = tracks.map((t) => t.title.replace(POS, ''));
      const counting = same(rest) && tracks.every((t) => /^\s*\w+\s+\p{L}/u.test(t.title)) && !UNTITLED.test(rest[0].trim()); // "1 AM", "2 AM"
      if (!counting) tracks.forEach((t, i) => { t.sidePos = marks[i].replace(/^0+/, ''); t.title = rest[i]; });
    }
    const own = new RegExp('^\\s*' + escRe(artist) + '\\s*(?::|\\s-|\\s–)\\s+', 'i');
    if (tracks.filter((t) => own.test(t.title)).length >= tracks.length / 2) tracks.forEach((t) => { t.title = t.title.replace(own, ''); });
    // "Artista - Titolo" in quasi tutte le tracce (raccolte delle etichette)
    const pairs = tracks.map((t) => (t.artist ? null : t.title.match(/^(.+?)\s+[-–—]\s+(.+)$/))), found = pairs.filter(Boolean);
    if (!found.length || found.length < tracks.length * 0.8) return;
    // la parte prima del trattino non è un artista: "Chapter 1 - …", "Night 1 - …" / "Night 2 - …", "Nocturne - I", "Foo - Radio Edit"
    const PART = /^(?:pt|part|parte|teil|partie|chapter|capitolo|kapitel|cap[ií]tulo|chapitre|act|atto|acte|akt|movement|movimento|mov|mvt|scene|scena|scène|side|lato|seite|face|track|traccia|brano|vol|volume|disc|disco|cd|day|giorno|phase|fase|episode|episodio|step|stage|section|sezione|verse|no|nr|op|opus|study|studio|session|variation|variazione|loop|level|take|version)\.?\s*(?:#?\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|[a-z])$/i;
    const NUMERAL = /^(?:(?:pt|part|parte|movement|mov|mvt|no|vol|take|version)\.?\s*)?(?:#?\d+|[ivxlc]+)$/i, VERSION = /^[^()\[\]]*\b(?:re-?mix|rmx|mix|re-?edit|edit|re-?work|dub|version|instrumental|reprise|acapp?ella)$/i;
    const left = found.map((x) => x[1].trim()), right = found.map((x) => x[2].trim());
    const numbered = !same(left) && same(left.map((x) => x.replace(/\s*#?\b(?:\d+|[ivxlc]+)$/i, '')));
    if (left.every((x) => PART.test(x)) || numbered || right.every((x) => NUMERAL.test(x)) || (same(left) && (key(left[0]) === key(relTitle) || right.every((x) => VERSION.test(x))))) return;
    tracks.forEach((t, i) => { if (pairs[i]) { t.artist = pairs[i][1].trim(); t.title = pairs[i][2].trim(); } });
  }

  // codice da incorporare per i link media di Rym (solo album: Rym non accetta le tracce di Bandcamp)
  function bandcampEmbed(doc, loc, title, artist) {
    const el = doc.querySelector('[data-embed]'), em = el && tryRead(() => JSON.parse(el.getAttribute('data-embed')));
    if (!em || !em.tralbum_param || em.tralbum_param.name !== 'album') return [];
    const safe = (x) => String(x).replace(/[<>"]/g, '');
    return [{ service: 'Bandcamp', url: '<iframe style="border: 0; width: 350px; height: 470px;" src="https://bandcamp.com/EmbeddedPlayer/album=' + safe(em.tralbum_param.value) +
      '/size=large/bgcol=ffffff/linkcol=0687f5/tracklist=false/transparent=true/" seamless><a href="' + loc.origin + loc.pathname + '">' + safe(em.album_title || title) + ' by ' + safe(em.artist || artist) + '</a></iframe>' }];
  }

  // vinili, CD e cassette in vendita: da schema.org e dal blocco "packages"
  function physicalEditions(editions, packages, day) {
    const FORMATS = { VinylFormat: 'Vinyl', CDFormat: 'CD', CassetteFormat: 'Cassette', DVDFormat: 'DVD' };
    const guess = (x) => (/vinyl|record|lp\b|7"|10"|12"/i.test(x) ? 'Vinyl' : /cassette|tape/i.test(x) ? 'Cassette' : /\bcd\b|compact disc/i.test(x) ? 'CD' : '');
    const listed = editions.filter((x) => x.musicReleaseFormat && !/DigitalFormat$/.test(String(x.musicReleaseFormat)));
    return (listed.length ? listed : packages).map((x, i) => {
      const p = packages[i] || {}, e = listed.length ? x : {};
      return {
        format: FORMATS[String(e.musicReleaseFormat || '').replace(/^.*\//, '')] || (listed.length ? '' : guess(p.type_name || p.title || '')),
        name: e.name || p.title, type: p.type_name || p.type_title, desc: e.description || p.description,
        catno: e.catalogNumber || p.catalog_number || p.sku, date: day(p.release_date || p.new_date), edition: p.edition_size
      };
    });
  }

  function readJsonLd(doc) {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const j = parseData(s.textContent);
        const t = [].concat(j['@type'] || []).join(' ');
        if (/MusicAlbum|MusicRecording/.test(t)) return j;
      } catch (e) { /* blocco non valido: ignora */ }
    }
    return null;
  }

  function readTralbum(doc) {
    const el = doc.querySelector('[data-tralbum]');
    if (!el) return null;
    return tryRead(() => parseData(el.getAttribute('data-tralbum')));
  }

  // "Austin (ro)", "Offset (ECU)", "DAV (Croatia)": la nazione distingue gli omonimi, non fa parte del nome
  const CC = 'UK|GB|US|USA|NL|DE|GER|FR|FRA|IT|ITA|ES|ESP|SP|PT|BR|BRA|AR|ARG|AU|AUS|CA|CAN|JP|JPN|RO|ROU|ECU|EC|CL|CHL|CO|COL|PE|PER|MX|MEX|UY|URU|VE|VEN|BE|BEL|CH|SUI|AT|AUT|PL|POL|CZ|SK|HU|HUN|BG|BUL|RS|SRB|HR|CRO|SI|GR|GRE|TR|TUR|RU|RUS|UA|UKR|BY|GE|GEO|AM|AZ|IL|ISR|IE|IRL|DK|DEN|SE|SWE|NO|NOR|FI|FIN|EE|LV|LT|IS|LU|MD|KR|KOR|CN|IN|IND|ZA|RSA|TN|TUN|MA|MAR|EG|LB|NZ';
  const noCountry = (n) => { const x = String(n || ''); const m = x.match(/^(.*\S)\s+\(([^()]+)\)$/); return m && (new RegExp('^(?:' + CC + ')$', 'i').test(m[2]) || RYM_COUNTRIES.some((c) => c.toLowerCase() === m[2].toLowerCase())) ? m[1] : x; };

  // ruoli scritti in altre lingue -> ruolo Discogs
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

  // riga di crediti scritta a mano: "Written and produced by X", "Vocals on 3 by X", "Scritto e prodotto da X", "Artwork: X" -> [{ name, role, tracks
  // }]
  function readCreditLine(line, count) {
    let l = String(line || '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().replace(/^[-–—•*·]\s*/, '').replace(/[.,]$/, '');
    if (!l || l.length > 160) return null;
    // "Written by A, except track 3 written by B": A su tutte tranne la 3, B sulla 3
    const ex = l.match(/^(.+?),?\s*[(]?\b(?:except|excluding|tranne|eccetto|salvo|excepto|exceto|sauf|außer)\b\s*(?:for\s+|on\s+|la\s+|le\s+)?(?:tracks?|tracc[ei]a?|bran[oi]|pistas?|titres?|faixas?|songs?)?\s*(\d{1,3}(?:\s*(?:,|&|and|e)\s*\d{1,3})*)\b\s*[,:]?\s*(.*?)[)]?$/i);
    if (ex) {
      const out = ex[2].split(/\D+/).map(Number), A = readCreditLine(ex[1], count);
      if (!A || out.some((n) => n < 1 || n > count)) return null;
      const rest = Array.from({ length: count }, (x, i) => i + 1).filter((n) => !out.includes(n)).join(', ');
      return A.map((c) => Object.assign(c, { tracks: rest })).concat((ex[3] && readCreditLine('track ' + out.join(', ') + ' ' + ex[3], count)) || []);
    }
    // tracce: "on 3", "on tracks 2 & 4", "(tracks 1-3)", "sulla traccia 3"; solo numeri che esistono nel disco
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
    // con "di", "da", "por"… servono ruoli noti: "Canzoni di una volta" non è un credito
    if (!native && !known.every(Boolean)) return null;
    // "mix: Bob" è un ruolo; "Mix by" pure; "Master of Puppets by X" resta fuori per la regola delle 3 parole
    const names = m[3].replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+(?:at|@|for|in|presso|nello|nel|chez|bei|im|en)\s+.*$/i, '').split(native ? /\s*(?:,|&|\band\b|\+)\s*/i : /\s*(?:,|&|\+|\s(?:e|ed|et|y|und)\s)\s*/i).map((n) => n.trim()).filter((n) => n && n.length <= 40 && !/https?:|www\.|\bby\b/i.test(n));
    return names.flatMap((n) => roles.map((r, i) => { const x = known[i] || r; return { name: n, role: x.charAt(0).toUpperCase() + x.slice(1) + (/ by$/i.test(x) ? '' : ' By'), tracks }; }));
  }

  // Beatport: dati Next.js della pagina
  function readBeatport(doc) {
    const pp = parseData(doc.getElementById('__NEXT_DATA__').textContent).props.pageProps;
    const r = pp.release;
    // "DAV (Croatia)": la nazione tra parentesi serve a Beatport per distinguere omonimi
    const bpName = (n) => oneLine(n).replace(/\s+\((?:[A-Z][a-z]+(?:\s[A-Z][a-z]+)*|UK|US|USA|NL|DE|FR|IT|ES|BR|AR|AU|CA|JP)\)$/, '');
    const q = (pp.dehydratedState?.queries || []).find((x) => Array.isArray(x.queryKey) && x.queryKey[0] === 'tracks');
    const data = (q && q.state && q.state.data) || {};
    const list = (data.results || []).filter(Boolean);
    // l'ordine dei dati è al contrario di quello del sito: si ordina per id crescente
    list.sort((x, y) => (x.id || 0) - (y.id || 0));
    const bogus = (n) => /^(remixes|various|various artists|va|v\/a)$/i.test(n), on = (t) => (t.artists || []).map((a) => bpName(a.name));
    // Beatport somma gli artisti di tutte le tracce: chi è solo in qualche traccia del disco di un altro non va nel file under (wiki "Collaborations"
    // §3.1)
    const everyone = (r.artists || []).map((a) => bpName(a.name)).filter(Boolean), lead = everyone.filter((n) => list.length && list.every((t) => on(t).includes(n)));
    const solo = lead.length === 1 && everyone.every((n) => n === lead[0] || (list.filter((t) => on(t).includes(n)).length || Infinity) * 2 < list.length);
    const relArtists = solo ? lead : everyone;
    const various = /^various artists$/i.test(oneLine(r.name)) || relArtists.length >= 5 || relArtists.every(bogus);
    const artist = various ? 'Various Artists' : relArtists.join(', ');
    const artistsList = various ? [{ name: 'Various Artists', anv: '', join: '', various: true }] : relArtists.map((n, i) => ({ name: n, anv: '', join: i < relArtists.length - 1 ? ',' : '', various: false }));
    const tracks = list.map((t, i) => {
      let title = oneLine(t.name);
      const mix = oneLine(t.mix_name);
      // "Original Mix" non si scrive; le altre versioni tra parentesi, se non già nel nome
      if (mix && !/^original( mix| version)?$/i.test(mix) && !new RegExp('[(\\[]\\s*' + escRe(mix) + '\\s*[)\\]]|(?:^|\\s)' + escRe(mix) + '$', 'i').test(title)) title += ' (' + mix + ')';
      const artists = (t.artists || []).map((a) => bpName(a.name)).filter((n) => n && !bogus(n));
      return { pos: String(i + 1), title, dur: oneLine(t.length), artist: artists.join(', '), artists, remixers: (t.remixers || []).map((a) => bpName(a.name)) };
    });
    const creditList = [];
    tracks.forEach((t) => t.remixers.forEach((n) => creditList.push({ name: n, role: 'Remix', tracks: t.pos })));
    tracks.forEach((t) => { delete t.remixers; });
    const genres = [...new Set(list.map((t) => oneLine(t.genre && t.genre.name)).concat(list.map((t) => oneLine(t.sub_genre && t.sub_genre.name))).filter(Boolean))];
    let [year, month, day] = (oneLine(r.new_release_date || r.publish_date).match(/^(\d{4})-(\d{2})-(\d{2})/) || []).slice(1);
    let oldDate = '';
    // Beatport esiste dal 2004: una data precedente non è quella dell'issue digitale
    if (year && +year < 2004) { oldDate = [year, month, day].join('-'); year = month = day = ''; }
    // "Howl Label" / "Howl (Label)": "Label" è un'aggiunta interna di Beatport per gli omonimi
    const label = oneLine(r.label && r.label.name).replace(/\s*(?:\(label\)|\blabel)\s*$/i, '').trim();
    const catno = oneLine(r.catalog_number);
    const img = r.image && (r.image.dynamic_uri || r.image.uri) ? String(r.image.dynamic_uri || r.image.uri).replace('{w}x{h}', '1400x1400') : '';
    return {
      source: 'Beatport', url: 'https://www.beatport.com/release/' + (r.slug || 'release') + '/' + r.id,
      artist, artistSearch: various ? '' : relArtists[0], artistsList, various,
      artistIds: artistIds('b', [r].concat(list).flatMap((x) => [].concat(x.artists || [], x.remixers || [])).map((a) => [bpName(a.name), a.id])),
      title: oneLine(r.name), year, month, day, oldDate, preorder: !!r.pre_order,
      labels: label ? [{ name: label, catno: catno !== oneLine(r.upc) ? catno : '' }] : [], selfReleased: !label,
      // solo anteprime e streaming per DJ, non un servizio di ascolto: niente "Streaming" (wiki "Digital releases" §8)
      formatName: 'File', lossless: true,
      tracks, creditList, incomplete: data.next || data.count > list.length ? MISSING_TRACKS : '',
      genres: genres.length ? ['Electronic'] : [], styles: genres, notes: oneLine(r.desc), artUrl: img
    };
  }

  // MusicBrainz: dati dentro la pagina
  function readMusicBrainz(doc, loc) {
    const js = [...doc.querySelectorAll('script[type="application/json"]')].map((x) => x.textContent).find((x) => x.includes('"initialCreditsMode"'));
    if (!js) throw new Error('no data');
    const j = parseData(js);
    const r = j.release;
    const LT = (j.initialLinkedEntities && j.initialLinkedEntities.link_type) || {};
    // "[unknown]", "[anonymous]": i nomi speciali di MusicBrainz
    const mbName = (x) => { const m = oneLine(x).match(/^\[(unknown|anonymous|traditional|no artist)\]$/i); return m ? { unknown: 'Unknown Artist', anonymous: 'Anonymous', traditional: 'Traditional', 'no artist': 'No Artist' }[m[1].toLowerCase()] : oneLine(x); };
    const acList = (ac) => ((ac && ac.names) || []).map((a) => ({ name: mbName(a.artist && a.artist.name) || mbName(a.name), anv: mbName(a.name), join: oneLine(a.joinPhrase) }));
    const acText = (ac, word) => acList(ac).map((a, i, l) => a.anv + (i < l.length - 1 ? (a.join === ',' ? ', ' : ' ' + (word ? word(a.join) : a.join) + ' ') : '')).join('').replace(/\s+([,;])/g, '$1').replace(/\s{2,}/g, ' ').trim();
    const msTime = (ms) => secToTime(Math.round((ms || 0) / 1000));
    const cap = (x) => oneLine(x).replace(/(^|\s)(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase());
    // ruolo in stile Discogs dal tipo di relazione MusicBrainz
    const MOD = /^(additional|guest|solo|assistant|associate|co|executive|partial|live|instrumental|cover|translator)$/;
    const roleOf = (rl) => {
      const id = rl.linkTypeID;
      const attrs = (rl.attributes || []).map((a) => oneLine(a.typeName || (a.type && a.type.name))).filter(Boolean);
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
    const mediums = (r.mediums || []).filter(Boolean);
    const multi = mediums.length > 1;
    const credits = new Map();
    // relazione con un artista: nome intero e nome stampato
    const credit = (rel, role, pos) => {
      const full = mbName(rel.target.name), printed = mbName(rel.entity0_credit) || full, name = creditName(printed, full), k = name.toLowerCase() + '|' + role;
      if (!credits.has(k)) credits.set(k, { name, printed, role, tracks: [], all: false });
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
      if (mt) tracks.push({ pos: '', title: mt, dur: '', header: true });
      (m.tracks || []).forEach((t) => {
        const num = oneLine(t.number) || String(t.position);
        const pos = multi && /^\d+$/.test(num) ? m.position + '-' + num : num;
        const rec = t.recording || {};
        const rels = rec.relationships || [];
        rels.filter((x) => x.target_type === 'artist').forEach((x) => {
          if (x.linkTypeID === 151 || x.linkTypeID === 150) conductor = true;
          roleOf(x).forEach((role) => credit(x, role, pos));
        });
        // opere: compositori (e parolieri/arrangiatori) e opera "madre" per i movimenti
        let work = '', parent = null;
        rels.filter((x) => x.linkTypeID === 278 && x.target).forEach((x) => {
          const w = x.target;
          work = work || oneLine(w.name);
          (w.relationships || []).forEach((y) => {
            if (y.target_type === 'artist' && [168, 165, 167, 293, 164].includes(y.linkTypeID)) { roleOf(y).forEach((role) => credit(y, role, pos)); if (y.linkTypeID === 168) composerIds.add(y.target.gid || y.target.name); }
            if (y.linkTypeID === 281 && y.backward && y.target) { parent = parent || { id: y.target.gid || y.target.id, name: oneLine(y.target.name) }; anyParts = true; }
          });
          // traccia collegata all'opera intera che ha dei movimenti: più tracce consecutive sono i suoi movimenti
          if (!parent && (w.relationships || []).some((y) => y.linkTypeID === 281 && !y.backward)) { parent = { id: w.gid || w.id, name: oneLine(w.name) }; anyParts = true; }
        });
        const al = acList(t.artistCredit);
        rows.push({ pos, title: /^\[/.test(t.name) ? noUnknown(t.name) : t.name, dur: msTime(t.length || rec.length), artist: acText(t.artistCredit, linkWord), artists: al.map((a) => a.name).filter((n) => n && !isVarious(n)), work, parent });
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
      roleOf(x).forEach((role) => credit(x, role, null));
    });
    const allPos = tracks.filter((t) => !t.header).map((t) => t.pos);
    const incomplete = mediums.some((m) => (m.tracks || []).length < (m.track_count || 0)) ? MISSING_TRACKS : '';
    const creditList = [...credits.values()].map((c) => ({ name: c.name, printed: c.printed, role: c.role, tracks: c.all || allPos.every((p) => c.tracks.includes(p)) ? '' : c.tracks.join(', ') }));
    const artistsList = acList(r.artistCredit).map((a) => ({ name: a.name, anv: a.anv !== a.name ? a.anv : '', join: a.join.replace(/;$/, '-'), various: isVarious(a.name) }));
    const ev = (r.events || []).find((e) => e.date && e.date.year) || (r.events || [])[0] || {};
    const dt = ev.date || {};
    // formato: dal primo supporto ("12\" Vinyl", "CD", "Digital Media")
    const fmtOf = (name) => {
      const n = oneLine(name);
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
    const genres = [...doc.querySelectorAll('.genre-list a')].map((a) => oneLine(a.textContent)).filter(Boolean);
    // classica: genere "classical", oppure direttori/orchestre, oppure opere divise in movimenti oppure, come nello stile classico di MusicBrainz,
    // "Compositori; Interpreti" nell'artista della release
    const trackArtists = mediums.flatMap((m) => m.tracks || []).flatMap((t) => acList(t.artistCredit));
    const relAc = ((r.artistCredit && r.artistCredit.names) || []).map((a) => a.artist && (a.artist.gid || a.artist.name));
    const compCover = relAc.some((id) => composerIds.has(id)) && relAc.some((id) => !composerIds.has(id));
    const classical = genres.some((g) => /classical|opera|baroque|romantic|chamber|symphon/i.test(g)) || conductor || anyParts || compCover;
    const labels = (r.labels || []).map((l) => Object.assign({ name: oneLine(l.label && l.label.name) }, catalog(l.catalogNumber))).filter((l) => l.name && !/^\[no label\]$/i.test(l.name));
    const gid = r.gid || loc.pathname.split('/')[2], lead = (((r.artistCredit && r.artistCredit.names) || [])[0] || {}).artist;
    // link di ascolto della release (Spotify, Deezer, Apple Music, Tidal, Qobuz, YouTube, SoundCloud, Bandcamp) per i media link di Rym
    const mediaLinks = mediaFrom((r.relationships || []).filter((x) => x.target_type === 'url').map((x) => oneLine(x.target && (x.target.name || x.target.href_url))).concat([...doc.querySelectorAll('.external_links a[href]')].map((a) => a.href)));
    return {
      source: 'MusicBrainz', id: gid, url: 'https://musicbrainz.org/release/' + gid,
      artist: acText(r.artistCredit), artistSearch: (artistsList.find((a) => !a.various) || {}).name, artistsList, various: artistsList.some((a) => a.various), classical,
      firstName: lead && lead.typeID === 1 ? (oneLine(lead.sort_name).match(/^[^,]+, (.+)$/) || [])[1] : '', // "Lipa, Dua"
      artistIds: artistIds('m', mbArtists(r)), variants: variantsOf(trackArtists.concat(acList(r.artistCredit))),
      title: oneLine(r.name), year: dt.year, month: dt.month, day: dt.day, country: oneLine(ev.country && ev.country.name),
      labels, selfReleased: (r.labels || []).some((l) => /^\[no label\]$/i.test(oneLine(l.label && l.label.name))),
      formatName: f.name, descriptions: desc, formatsAll,
      tracks, creditList, incomplete,
      genres: classical ? ['Classical'] : [], styles: genres,
      artUrl: r.cover_art_presence === 'present' ? 'https://coverartarchive.org/release/' + gid + '/front' : '', mediaLinks
    };
  }

  // tutti gli artisti citati nei dati MusicBrainz, col loro identificativo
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

  // Apple Music: JSON-LD e "serialized-server-data" della pagina
  function readApple(doc, loc) {
    const ldEl = doc.getElementById('schema:music-album') || [...doc.querySelectorAll('script[type="application/ld+json"]')].find((x) => /MusicAlbum/.test(x.textContent));
    const ld = ldEl ? parseData(ldEl.textContent) : null;
    const sd = doc.getElementById('serialized-server-data');
    const srv = sd ? parseData(sd.textContent) : null;
    const page = srv && (Array.isArray(srv.data) ? srv.data[0] : srv[0]);
    const sections = (page && page.data && page.data.sections) || [];
    const head = (sections.find((x) => x.itemKind === 'containerDetailHeaderLockup') || { items: [] }).items[0] || {};
    const items = sections.filter((x) => x.itemKind === 'trackLockup').flatMap((x) => x.items || []);
    const foot = ((sections.find((x) => x.itemKind === 'containerDetailTracklistFooterLockup') || { items: [] }).items[0] || {}).description || '';
    if (!ld && !head.title) throw new Error('no data');
    // " - EP" / " - Single" nel titolo: è il tipo, non fa parte del titolo
    let title = oneLine(head.title || (ld && ld.name));
    const tm = title.match(/\s+-\s+(EP|Single)$/i);
    if (tm) title = title.slice(0, tm.index);
    const artists = (head.subtitleLinks || []).map((x) => oneLine(x.title)).filter(Boolean);
    const ldArtists = [].concat((ld && ld.byArtist) || []).map((a) => oneLine(a.name)).filter(Boolean);
    const names = artists.length ? artists : ldArtists;
    const discs = new Set(items.map((x) => x.discNumber || 1));
    const tracks = items.length ? items.map((x, i) => ({ pos: discs.size > 1 ? (x.discNumber || 1) + '-' + (x.trackNumber || i + 1) : String(x.trackNumber || i + 1), title: oneLine(x.title), dur: secToTime(Math.round((x.duration || 0) / 1000)), artist: oneLine(x.artistName), artists: oneLine(x.artistName) ? [oneLine(x.artistName)] : [] }))
      : [].concat((ld && ld.tracks) || []).map((x, i) => ({ pos: String(i + 1), title: oneLine(x.name), dur: secToTime(isoToSec(x.duration)) }));
    const relArtist = names.join(' & ');
    tracks.forEach((t) => { if (t.artist && t.artist.toLowerCase() === relArtist.toLowerCase()) { t.artist = ''; t.artists = []; } });
    // compositori per traccia (campo "composer") come crediti
    const comp = new Map();
    items.forEach((x, i) => String(x.composer || '').split(/\s*(?:,|&)\s*/).map(oneLine).filter(Boolean).forEach((n) => { if (!comp.has(n)) comp.set(n, []); comp.get(n).push(tracks[i].pos); }));
    const allPos = tracks.map((t) => t.pos);
    const creditList = [...comp.entries()].map(([name, ps]) => ({ name, role: 'Written-By', tracks: ps.length === allPos.length ? '' : ps.join(', ') }));
    const date = oneLine(ld && ld.datePublished).match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
    // etichetta dalla riga ℗ ("℗ 2026 Semantica Records")
    const pl = (foot.match(/℗\s*(?:\d{4}\s+)?([^,\n]+)/) || [])[1] || '';
    const label = oneLine(pl).replace(/\s+under exclusive licen[cs]e.*$/i, '');
    const art = head.artwork && head.artwork.dictionary;
    const artUrl = art && art.url ? art.url.replace('{w}x{h}', (art.width || 3000) + 'x' + (art.height || 3000)).replace('{f}', 'jpg') : '';
    const url = oneLine((page && page.data && page.data.canonicalURL) || (ld && ld.url) || (loc.origin + loc.pathname));
    return {
      source: 'Apple Music', url,
      artist: relArtist, artistSearch: names[0], artistsList: withAnd(names), various: names.some(isVarious),
      title, year: date[1], month: date[2], day: date[3],
      labels: label ? [{ name: label, fromP: true }] : [],
      // Rym vuole la qualità più alta disponibile (wiki "Digital releases" §1)
      formatName: 'File', streaming: true, lossless: !!(head.audioBadges && (head.audioBadges.lossless || head.audioBadges.hiResLossless)), descriptions: tm ? [tm[1].toUpperCase() === 'EP' ? 'EP' : 'Single'] : [],
      tracks, creditList, styles: [].concat((ld && ld.genre) || []).map(oneLine).filter((g) => g !== 'Music'), notes: foot,
      artUrl, noArt: !artUrl, mediaLinks: mediaFrom([url.replace(/\?.*$/, '')])
    };
  }

  // Deezer: stato della pagina (window.__DZR_APP_STATE__)
  function readDeezer(doc, loc) {
    const sc = [...doc.querySelectorAll('script')].map((x) => x.textContent).find((x) => x.includes('__DZR_APP_STATE__'));
    if (!sc) throw new Error('no data');
    const st = parseData(sc.slice(sc.indexOf('{'), sc.lastIndexOf('}') + 1));
    const d = st.DATA || {};
    const songs = (st.SONGS && st.SONGS.data) || [];
    const names = (d.ARTISTS || []).filter((a) => String(a.ROLE_ID || '0') === '0').map((a) => oneLine(a.ART_NAME)).filter(Boolean);
    if (!names.length && d.ART_NAME) names.push(oneLine(d.ART_NAME));
    const relArtist = names.join(' & ');
    const discs = new Set(songs.map((x) => +x.DISK_NUMBER || 1));
    const tracks = songs.map((x, i) => {
      const al = (x.ARTISTS || []).map((a) => oneLine(a.ART_NAME)).filter(Boolean);
      const own = al.length && al.join(' & ').toLowerCase() === relArtist.toLowerCase();
      return { pos: discs.size > 1 ? (+x.DISK_NUMBER || 1) + '-' + (+x.TRACK_NUMBER || i + 1) : String(+x.TRACK_NUMBER || i + 1), title: [oneLine(x.SNG_TITLE), oneLine(x.VERSION)].filter(Boolean).join(' '), dur: secToTime(+x.DURATION || 0), artist: own ? '' : al.join(' & '), artists: own ? [] : al };
    });
    // crediti delle tracce (autori, compositori, tecnici)
    const ROLE = { author: 'Written-By', composer: 'Composed By', lyricist: 'Lyrics By', producer: 'Producer', vocalproducer: 'Vocal Producer', mixer: 'Mixed By', mixingengineer: 'Mixed By', masteringengineer: 'Mastered By', recordingengineer: 'Recorded By', engineer: 'Engineer', assistantengineer: 'Assistant Engineer', orchestra: 'Orchestra', conductor: 'Conductor', featuredartist: 'Featuring', arranger: 'Arranged By' };
    const cr = new Map();
    songs.forEach((x, i) => Object.entries(x.SNG_CONTRIBUTORS || {}).forEach(([k, list]) => {
      const role = ROLE[k.toLowerCase().replace(/[\s_]/g, '')];
      if (!role) return;
      [].concat(list || []).map(oneLine).filter(Boolean).forEach((n) => { const key = n + '|' + role; if (!cr.has(key)) cr.set(key, { name: n, role, ps: [] }); cr.get(key).ps.push(tracks[i].pos); });
    }));
    const allPos = tracks.map((t) => t.pos);
    const creditList = [...cr.values()].map((c) => ({ name: c.name, role: c.role, tracks: c.ps.length === allPos.length ? '' : c.ps.join(', ') }));
    const date = oneLine(d.DIGITAL_RELEASE_DATE || d.PHYSICAL_RELEASE_DATE || d.ORIGINAL_RELEASE_DATE).match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
    const label = oneLine(d.LABEL_NAME);
    const id = oneLine(d.ALB_ID) || (loc.pathname.match(/album\/(\d+)/) || [])[1] || '';
    const url = 'https://www.deezer.com/album/' + id;
    return {
      source: 'Deezer', url,
      artist: relArtist, artistSearch: names[0], artistsList: withAnd(names), various: names.some(isVarious),
      title: [oneLine(d.ALB_TITLE), oneLine(d.VERSION)].filter(Boolean).join(' '), year: date[1], month: date[2], day: date[3],
      labels: label ? [{ name: label }] : [], selfReleased: !label,
      formatName: 'File', streaming: true, descriptions: (d.SUBTYPES || {}).isCompilation ? ['Compilation'] : [],
      tracks, creditList, notes: [oneLine(d.PRODUCER_LINE), oneLine(d.COPYRIGHT)].filter(Boolean).join('\n'),
      artUrl: d.ALB_PICTURE ? 'https://cdn-images.dzcdn.net/images/cover/' + d.ALB_PICTURE + '/1800x1800-000000-80-0-0.jpg' : '', noArt: !d.ALB_PICTURE,
      mediaLinks: id ? [{ service: 'Deezer', url }] : []
    };
  }

  // =====================================================================
  // 5. RELEASE CARICATA
  // =====================================================================
  let D = null;            // release caricata
  let SRC = 'Discogs';     // la sua fonte
  let imported = '';       // gli stessi dati, come sono arrivati dalla fonte
  let filled = false;      // modulo già compilato
  let settingsChanged = false;
  let durVinyl = false;    // vinili e nastri: importa il minutaggio (solo se stampato)

  // maiuscole: 'auto' | 'en' (inglese) | 'other' (altra lingua) | 'keep' (come sulla fonte), separate per titolo e tracklist
  let capsTitle = 'auto', capsTracks = 'auto';
  let lastReport = null;

  // quello che lo script ha modificato, per poterlo annullare prima di compilare un'altra release
  const touched = { attribs: new Set(), notesUrl: '', tracks: false, fields: new Set(), credits: [], filed: { of: '', rows: [] } };

  // dati di un lettore -> release per il pannello: solo i campi previsti, ognuno del suo tipo, qualunque cosa abbia risposto la fonte
  function checkRelease(o) {
    const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
    const char = (all, name, dec, hex) => { if (name) return ENT[name.toLowerCase()]; const c = dec ? +dec : parseInt(hex, 16); return c >= 32 && c <= 0x10ffff ? String.fromCodePoint(c) : all; };
    // testo senza entità HTML ("Rock &amp; Roll") e con ogni accento unito alla sua lettera ("e" + "´" -> "é", come nei file dei Mac); una riga sola,
    // senza caratteri invisibili
    const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').normalize('NFC').replace(/&(?:(amp|quot|apos|lt|gt|nbsp)|#(\d{1,6})|#x([0-9a-f]{1,5}));/gi, char);
    const line = (v) => text(v).replace(/[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    const cell = (v) => line(v).replace(/\|/g, '/'); // "|" separa le colonne della tracklist di Rym
    const num = (v, re) => (re.test(line(v)) ? line(v).padStart(2, '0') : '');
    const link = (v) => (/^https:\/\//.test(line(v)) ? line(v) : '');
    const arr = (v) => (Array.isArray(v) ? v : []);
    const lines = (v) => arr(v).map(line).filter(Boolean);
    const objs = (v) => arr(v).filter((x) => x && typeof x === 'object' && !Array.isArray(x));
    // "3.45" -> "3:45", "03:05" -> "3:05"
    const time = (v) => line(v).replace(/^(\d{1,3})[.'](\d{2})$/, '$1:$2').replace(/^0+(?=\d+:\d{2}(?::\d{2})?$)/, '');
    // nomi: testo semplice, con le parentesi tonde (wiki "Text formatting" §4.2)
    const who = (v) => openFeat(plainText(line(v)).replace(/\[/g, '(').replace(/\]/g, ')').replace(/\|/g, '/'));
    const whos = (v) => arr(v).map(who).filter(Boolean);
    // nomi che non sono una persona; "No Artist" su Discogs è una traccia senza artista ("Locked Groove")
    const NOBODY = /^(?:\*+|\(?no artist\)?|various( artists)?|)$/i, real = (n) => (NOBODY.test(n) ? '' : n);
    return {
      source: line(o.source), id: o.id, url: link(o.url), artUrl: link(o.artUrl), noArt: !!o.noArt,
      artist: who(o.artist), artistSearch: who(o.artistSearch), aliases: whos(o.aliases),
      artistsList: objs(o.artistsList).map((a) => ({ name: who(a.name), anv: who(a.anv), join: line(a.join), various: !!a.various })).filter((a) => a.name),
      firstName: who(o.firstName), latinName: who(o.latinName),
      variants: arr(o.variants).filter((x) => Array.isArray(x) && x.every((n) => typeof n === 'string')).map((x) => x.map(who)),
      artistIds: arr(o.artistIds).filter((x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string').map(([n, id]) => [who(n), id]),
      various: !!o.various, classical: !!o.classical, title: line(o.title),
      year: num(o.year, /^\d{4}$/), month: num(o.month, /^(?:0?[1-9]|1[0-2])$/), day: num(o.day, /^(?:0?[1-9]|[12]\d|3[01])$/),
      oldDate: line(o.oldDate), relDate: line(o.relDate), pubDate: line(o.pubDate), lateUpload: !!o.lateUpload, preorder: !!o.preorder, partOfAlbum: !!o.partOfAlbum,
      labels: objs(o.labels).map((l) => ({ name: plainText(line(l.name)), catno: line(l.catno), none: !!l.none, fromP: !!l.fromP })), labelLocation: line(o.labelLocation), selfReleased: !!o.selfReleased,
      country: line(o.country), rightsSocieties: lines(o.rightsSocieties), depositoLegal: !!o.depositoLegal, series: lines(o.series),
      formatName: line(o.formatName), descriptions: lines(o.descriptions), mainDescriptions: lines(o.mainDescriptions), formatTexts: lines(o.formatTexts), vinylTexts: lines(o.vinylTexts), boxSet: !!o.boxSet,
      formatsAll: objs(o.formatsAll).map((f) => ({ name: line(f.name), qty: line(f.qty), descriptions: lines(f.descriptions), text: line(f.text) })),
      streaming: !!o.streaming, lossless: !!o.lossless, noDownload: !!o.noDownload,
      physical: objs(o.physical).map((p) => ({ format: line(p.format), name: line(p.name), type: line(p.type), desc: line(p.desc), catno: line(p.catno), date: line(p.date), edition: line(p.edition) })),
      tracks: objs(o.tracks).map((t) => Object.assign({}, t, { pos: cell(t.pos), title: cell(t.title), dur: time(t.dur), artist: real(who(t.artist)), artists: whos(t.artists).filter(real) })),
      incomplete: line(o.incomplete), typeHint: line(o.typeHint),
      creditList: objs(o.creditList).map((c) => ({ name: who(c.name), printed: who(c.printed), role: line(c.role), tracks: line(c.tracks) })).filter((c) => !NOBODY.test(c.name)),
      compilers: whos(o.compilers), performers: whos(o.performers),
      genres: lines(o.genres), styles: lines(o.styles), notes: text(o.notes), cc: !!o.cc,
      mediaLinks: objs(o.mediaLinks).map((x) => ({ service: line(x.service), url: line(x.url) })).filter((x) => x.service && x.url).slice(0, 12),
      masterYear: o.masterYear || null, mainRelease: o.mainRelease || null, fromMaster: !!o.fromMaster
    };
  }

  // carica una release nel pannello; false se i dati sono vuoti
  function loadRelease(data) {
    const json = JSON.stringify(data), next = checkRelease(JSON.parse(json));
    if (!next.title && !next.tracks.length) return false;
    D = next;
    SRC = D.source;
    imported = json;
    capsTitle = 'auto'; capsTracks = 'auto';
    durVinyl = false;
    settingsChanged = false;
    lastReport = null;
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

  // =====================================================================
  // 6. TABELLE DEL MODULO: FORMATI E ATTRIBUTI
  // =====================================================================
  // nomi Discogs -> codici del modulo di Rym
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

  // formati video: il tipo di release è Video
  const VIDEO_FMTS = [78, 100, 88, 40, 41, 89, 79, 81];

  // limite minimo plausibile dell'anno per formato (prima di quell'anno il formato non esisteva o quasi)
  const FORMAT_YEAR = { 60: 1982, 32: 1990, 83: 1995, 54: 2004, 76: 1999, 78: 1996, 100: 1997, 77: 2000, 62: 2003, 88: 2006, 48: 1992,
    104: 1987, 105: 1992, 66: 1963, 101: 1969, 21: 1964, 103: 1962, 102: 1966, 40: 1976, 41: 1975, 89: 1978, 79: 1993, 81: 2004, 58: 2000, 59: 2000 };

  const DISC_SIZE = { '12"': 88, '10"': 89, '7"': 90, '5"': 91, '3"': 92, '16"': 93, '11"': 94, '9"': 95, '8"': 96, '6"': 97, '4"': 98 };
  const VINYL = [95, 96];
  const OPTICAL = [60, 32, 78, 100, 88, 76, 83, 54, 89, 79, 81];
  const OPTICAL_ALL = [60, 32, 78, 100, 77, 88, 76, 83, 54, 89, 79, 81, 62];
  const DVD = [78, 100];

  // descrizioni ufficiali Discogs -> attributi Rym (id verificati sul modulo Rym)
  const ATTRIB = {
    'Remastered': 23, 'Limited Edition': 16, 'Numbered': 73, 'Promo': 11, 'Deluxe Edition': 59, 'Mono': 75,
    'Test Pressing': 108, 'White Label': 107, 'Picture Disc': 31, 'Single Sided': 104, 'Etched': 105,
    'Quadraphonic': 103, 'Enhanced': 63, 'Copy Protected': 61, 'Censored': 47, 'Special Edition': 49,
    'SHM-CD': 86, 'Box Set': 12, 'Advance': 11, 'Transcription': 11, 'Club Edition': 72, '2-Track Mono': 75, '4-Track Mono': 75
  };

  // velocità: Discogs le mette nelle descrizioni ("33 ⅓ RPM", "7 ½ ips"); regex per tollerare varianti
  const SPEEDS = [
    [/^16\s*(⅔|2\/3)?\s*rpm$/i, 40, '16 rpm'], [/^33\s*(⅓|1\/3)?\s*rpm$/i, 19, '33 rpm'], [/^45\s*rpm$/i, 41, '45 rpm'],
    [/^78\s*rpm$/i, 42, '78 rpm'], [/^80\s*rpm$/i, 112, '80 rpm'],
    [/^3\s*(¾|3\/4)\s*ips$|^3\.75\s*ips$/i, 113, '3¾ IPS'], [/^7\s*(½|1\/2)\s*ips$|^7\.5\s*ips$/i, 114, '7½ IPS']
  ];

  // peso: su Discogs NON è una descrizione, sta nel testo libero del formato ("180g", "180 Gram", "180gr")
  const WEIGHTS = { 120: 43, 140: 115, 150: 116, 160: 117, 180: 44, 200: 118, 220: 119 };
  const WEIGHT_RE = /\b(120|140|150|160|180|200|220)\s*-?\s*(g|gr|grams?|grammes?)\b/i;

  // indizi nel testo libero del formato, per ogni casella di "Issue attributes": [regex, codice, nome, formati ammessi (null = tutti), si cerca anche
  // nel titolo (true, o la regex da usare lì)]
  const TEXT_ATTRIBS = [
    // contenuto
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
    [/remaster/i, 23, 'Remastered', null, /[(\[][^()\[\]]*\bremaster(?:ed)?\b[^()\[\]]*[)\]]\s*$/i],
    [/re-?recorded|taylor'?s version/i, 29, 'Re-recorded', null, true],
    [/single[\s-]?sided/i, 104, 'Single-sided', null, false],
    // tipo di uscita
    // non "10th Anniversary Compilation", "25th Anniversary Concert"
    [/\d+(?:st|nd|rd|th)?[\s-]*(?:years?[\s-]*)?anniversary|\banniversary\s+(?:edition|version|issue|reissue|deluxe|remaster|box|release)/i, 120, 'Anniversary Edition', null,
      /\banniversary\s+(?:\w+\s+){0,2}(?:edition|version|issue|reissue|deluxe|remaster(?:ed)?|pressing|release)\b|[(\[]\s*\d+(?:st|nd|rd|th)?[\s-]*(?:years?[\s-]*)?anniversary\s*[)\]]/i],
    [/box\s*set/i, 12, 'Box Set', null, false],
    [/collector'?s edition|special edition/i, 49, 'Collector\'s Edition', null, true],
    [/deluxe (edition|version)/i, 59, 'Deluxe Edition', null, /\bdeluxe (edition|version)\b|[(\[]\s*(?:super\s+)?deluxe\s*[)\]]/i],
    [/\bexclusive\b/i, 72, 'Exclusive', null, false],
    [/fan\s*club/i, 38, 'Fan Club Release', null, false],
    [/limited (edition|to \d)|\bltd\b/i, 16, 'Limited Edition', null, /[(\[]\s*limited (?:edition|version)\s*[)\]]/i],
    [/\bnumbered\b/i, 73, 'Numbered Edition', null, false],
    [/\bpromo\b/i, 11, 'Promo', null, false],
    // confezione
    [/amaray|keep\s*case/i, 67, 'Amaray Case', OPTICAL, false],
    [/mini[\s-]?lp|lp[\s-]?replica|replica (sleeve|jacket)/i, 60, 'CD Sized Album Replica', OPTICAL, false],
    [/digibook/i, 109, 'Digibook', null, false],
    [/digi-?pac?k/i, 21, 'Digipak', null, false],
    [/gatefold/i, 30, 'Gatefold', null, false],
    [/hand-?made/i, 33, 'Handmade', null, false],
    [/jewel\s*case/i, 76, 'Jewel Case (DVD only)', DVD, false],
    [/slide-?pac|music-?pac/i, 110, 'MusicPac / SlidePac', OPTICAL, false],
    [/(card(board)?|paper)[\s-]?(?:sleeve|wallet)|digi[\s-]?(?:sleeve|file)|\bmini[\s-]?sleeve/i, 81, 'Paper/Cardboard Sleeve', OPTICAL, false],
    [/\bslip-?(case|cover)\b|\bo-?card\b/i, 111, 'Slipcase / O-Card', null, false],
    [/\busb\b|flash\s*drive/i, 80, 'USB/Flash Drive', null, false],
    // vinile
    [/etched/i, 105, 'Etched', VINYL, false],
    [/flexi/i, 66, 'Flexi-disc', VINYL, false],
    [/multi-?groove/i, 106, 'Multi-Groove', VINYL, false],
    [/picture\s*disc/i, 31, 'Picture Disc', VINYL, false],
    [/test\s*pressing/i, 108, 'Test Pressing', VINYL, false],
    [/white\s*label/i, 107, 'White Label', VINYL, false],
    // stampa
    [/\bgold\s*(cd|disc)\b|24\s*k(t|arat)?\b/i, 52, 'Gold Disc', OPTICAL, false],
    [/\bshm\b|shm-?(cd|sacd)/i, 86, 'SHM', OPTICAL, false]
  ];

  // confezioni citate solo nelle note Discogs (da confermare con un clic)
  const PACK_NOTES = [
    [/\bgatefold\b/i, 30, 'Gatefold', null],
    [/\bdigi-?pac?k\b/i, 21, 'Digipak', null],
    [/\b(card(board)?|paper)[\s-]?(?:sleeve|wallet)\b|\bdigi[\s-]?(?:sleeve|file)\b/i, 81, 'Paper/Cardboard Sleeve', OPTICAL],
    [/\bslip-?case\b|\bo-?card\b/i, 111, 'Slipcase / O-Card', null],
    [/\bdigibook\b/i, 109, 'Digibook', null],
    [/\bmini[\s-]?lp\b|\blp[\s-]?replica\b|\bpaper sleeve replica\b/i, 60, 'CD Sized Album Replica', OPTICAL],
    [/\bhand-?made\b|\bhand-?assembled\b/i, 33, 'Handmade', null]
  ];

  // Colored vinyl: qualunque colore nel testo del vinile, tranne il nero e le parti che parlano d'altro (etichette, copertina…)
  const COLOR_WORDS = /\b(red|blue|green|yellow|orange|pink|purple|violet|white|clear|transparent|translucent|gold(en)?|silver|marbled?|marble|splatter(ed)?|swirl(ed)?|smok(e|y)|gr[ae]y|brown|colou?red|multi-?colou?r(ed)?|cream|bone|beige|olive|teal|magenta|turquoise|ruby|amber|tan|maroon|mint|lilac|lavender|aqua|cyan|coral|peach|bronze|copper|rose|crystal|milky|opaque|neon|glow[\s-]in[\s-]the[\s-]dark|galaxy|tri-?colou?r|coke\s*bottle|sea\s*(blue|glass|foam)|oxblood|burgundy|indigo|navy|lime|khaki|sand|ivory|pearl|fluorescent|tie[\s-]dye|cloudy|vortex|haze|bubblegum)\b/i;
  const NOT_VINYL = /\b(labels?|sleeves?|cover|insert|obi|jacket|poster|sticker|printed|print|booklet|inner|outer|spine|lettering|logo|box|case|shell)\b/i;

  function isColored(texts) {
    return texts.join(',').split(/[,;\/+&]|\band\b|\bwith\b/i).some((part) => COLOR_WORDS.test(part) && !NOT_VINYL.test(part));
  }

  // minutaggio di dischi, nastri e cilindri (gruppi "Record", "Tape" e "Other" del modulo): Rym lo vuole solo se è stampato, decide la casella nel
  // pannello (wiki "Standards for track listings" §5)
  const PRINTED_TIMES = [95, 96, 21, 103, 80, 41, 66, 104, 105, 101, 102, 92, 40, 91];
  const isVinyl = () => /^(vinyl|lathe cut|flexi-disc|shellac|acetate)$/i.test(D.formatName);
  const isAnalog = () => PRINTED_TIMES.includes(FORMAT[D.formatName]);

  // le note Discogs dicono che le durate non sono stampate (o sono state misurate)
  const NOT_PRINTED = /(track\s*)?(durations?|timings?|times|running\s+times?|lengths?)\s+(are\s+|were\s+)?not\s+(printed|listed|stated|given|shown|indicated)|(durations?|timings?|times)\s+(were\s+|are\s+)?(taken|timed|measured|calculated)\s+(from|with|by|on)/i;
  const durNotPrinted = () => NOT_PRINTED.test(D.notes);

  // =====================================================================
  // 7. PAESI, ETICHETTE, CATALOGO
  // =====================================================================
  // elenco ufficiale di Rym (suggerimenti del modulo); le altre aree restano vuote: vuoto = tutto il mondo
  const RYM_COUNTRIES = ['Europe', 'Asia', 'Afghanistan', 'Albania', 'Algeria', 'American Samoa', 'Andorra', 'Angola', 'Anguilla', 'Antarctica', 'Antigua and Barbuda', 'Argentina', 'Armenia', 'Aruba', 'Australia', 'Austria', 'Azerbaijan', 'Bahamas', 'Bahrain', 'Bangladesh', 'Barbados', 'Belarus', 'Belgium', 'Belize', 'Benin', 'Bermuda', 'Bhutan', 'Bolivia', 'Bonaire, Sint Eustatius, and Saba', 'Bosnia-Herzegovina', 'Botswana', 'Bouvet Island', 'Brazil', 'British Indian Ocean Territory', 'British Virgin Islands', 'Brunei Darussalam', 'Bulgaria', 'Burkina Faso', 'Burma', 'Burundi', 'Cambodia', 'Cameroon', 'Canada', 'Canary Islands', 'Cape Verde', 'Cayman Islands', 'Central African Republic', 'Chad', 'Chile', 'China', 'Christmas Island', 'Cocos Island', 'Colombia', 'Comoros', 'Congo', 'Cook Islands', 'Costa Rica', 'Croatia', 'Cuba', 'Curaçao', 'Cyprus', 'Czechia', 'Czechoslovakia (Former)', 'Democratic Republic of Congo', 'Denmark', 'Djibouti', 'Dominica', 'Dominican Republic', 'East Timor', 'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea', 'Eritrea', 'Estonia', 'Eswatini', 'Ethiopia', 'Falkland Islands', 'Faroe Islands', 'Fiji', 'Finland', 'France', 'French Guiana', 'French Southern Territories', 'FYRO Macedonia', 'Gabon', 'Gambia', 'Georgia', 'Georgia & Sandwich Islands', 'Germany', 'Ghana', 'Gibraltar', 'Greece', 'Greenland', 'Grenada', 'Guadeloupe', 'Guam', 'Guatemala', 'Guernsey', 'Guinea', 'Guinea-Bissau', 'Guyana', 'Haiti', 'Heard Island and McDonald Islands', 'Honduras', 'Hong Kong', 'Hungary', 'Iceland', 'India', 'Indonesia', 'Iran', 'Iraq', 'Ireland', 'Isle of Man', 'Israel', 'Italy', 'Ivory Coast', 'Jamaica', 'Japan', 'Jersey', 'Jordan', 'Kazakhstan', 'Kenya', 'Kiribati', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lesotho', 'Liberia', 'Libya', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Macau', 'Madagascar', 'Malawi', 'Malaysia', 'Maldives', 'Mali', 'Malta', 'Marshall Islands', 'Martinique', 'Mauritania', 'Mauritius', 'Mayotte', 'Mexico', 'Micronesia', 'Moldova', 'Monaco', 'Mongolia', 'Montenegro', 'Montserrat', 'Morocco', 'Mozambique', 'Myanmar (Former Burma)', 'Namibia', 'Nauru', 'Nepal', 'Netherlands', 'Netherlands Antilles', 'New Caledonia', 'New Zealand', 'Nicaragua', 'Niger', 'Nigeria', 'Niue', 'Norfolk Island', 'Northern Marianas', 'North Korea', 'Norway', 'Oman', 'Pakistan', 'Palau', 'Palestine National Authority', 'Panama', 'Papua New Guinea', 'Paraguay', 'Peru', 'Philippines', 'Pitcairn Islands', 'Poland', 'Polynesia', 'Portugal', 'Puerto Rico', 'Qatar', 'Reunion', 'Romania', 'Russian Federation', 'Rwanda', 'Saint Barthélemy', 'Saint Kitts and Nevis', 'Saint Lucia', 'Saint Martin (French)', 'Saint Vincent and the Grenadines', 'Samoa', 'San Marino', 'Sao Tome', 'Saudi Arabia', 'Senegal', 'Serbia', 'Serbia and Montenegro (obsolete)', 'Seychelles', 'Sierra Leone', 'Singapore', 'Sint Maarten (Dutch part)', 'Slovakia', 'Slovenia', 'Solomon Islands', 'Somalia', 'South Africa', 'South Korea', 'South Sudan', 'Spain', 'Sri Lanka', 'St. Helena', 'St Pierre And Miquelon', 'Sudan', 'Suriname', 'Svalbard And Jan Mayen', 'Sweden', 'Switzerland', 'Syria', 'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand', 'Timor-Leste', 'Togo', 'Tokelau', 'Tonga', 'Trinidad and Tobago', 'Tunisia', 'Turkey', 'Turkmenistan', 'Turks And Caicos Islands', 'Tuvalu', 'Uganda', 'Ukraine', 'United Arab Emirates', 'United Kingdom', 'United States', 'Uruguay', 'US Minor Outlying Islands', 'US-Western Sahara', 'Uzbekistan', 'Vanuatu', 'Vatican City State', 'Venezuela', 'Vietnam', 'Virgin Islands', 'Wallis And Futuna Islands', 'Yemen', 'Zambia', 'Zimbabwe'];
  const RYM_BY_LOW = new Map(RYM_COUNTRIES.map((n) => [n.toLowerCase(), n]));

  // nomi Discogs diversi da quelli Rym (chiave in minuscolo; più paesi = elenco)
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

  // nomi con "&", "and" o virgole da non spezzare (chiavi dell'elenco sopra e nomi Rym composti)
  const COMPOUND = Object.keys(COUNTRY_ALIAS).concat(RYM_COUNTRIES.map((n) => n.toLowerCase()))
    .filter((k) => /,|&|\band\b/i.test(k)).sort((a, b) => b.length - a.length);

  // aree di Discogs senza corrispondenza su Rym (Rym accetta solo "Europe" e "Asia"): restano vuote (vuoto = mondiale)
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
    AACIMH: 'Honduras', AADI: 'Argentina', ACAM: 'Costa Rica', ACDAM: 'Cuba', ALBAUTOR: 'Albania', AMAR: 'Brazil', ASSIM: 'Brazil', JACAP: 'Jamaica', MACA: 'Macau', MCSK: 'Kenya',
    BBDA: 'Burkina Faso', BCDA: 'Congo', BGDA: 'Guinea', BMDA: 'Morocco', BNDA: 'Niger', BSDA: 'Senegal', BUBEDRA: 'Benin', BUCADA: 'Central African Republic', BUMDA: 'Mali', BURIDA: 'Ivory Coast', BUTODRA: 'Togo',
    COSOMA: 'Malawi', COTT: 'Trinidad and Tobago', KAZAK: 'Kazakhstan', KCI: 'Indonesia', MASA: 'Mauritius', MCSN: 'Nigeria', MCT: 'Thailand', NASCAM: 'Namibia', OMDA: 'Madagascar', ONDA: 'Algeria', SACERAU: 'Egypt',
    SACIM: 'El Salvador', SARRAL: 'South Africa', SBACEM: 'Brazil', SLPRS: 'Sri Lanka', SOBODAYCOM: 'Bolivia', SOCINADA: 'Cameroon', SOCINPRO: 'Brazil', SONECA: 'Democratic Republic of Congo', SPAC: 'Panama', ZIMRA: 'Zimbabwe' };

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

  // etichetta: Rym vuole la più specifica (principio LCD), Discogs mette per prima la più grande
  const BIG_GROUPS = /^(sony music( entertainment)?|sony bmg( music entertainment)?|universal music( group)?|universal|warner music( group)?|warner|emi( group| music)?|bmg( rights management)?)$/i;
  const DIGITAL_DISTRIB = /^(the orchard|believe( digital)?|tunecore|distrokid|cd ?baby|amuse|ditto( music)?|routenote|awal|ingrooves|onerpm|symphonic( distribution)?|level|soundrop|united masters|unitedmasters|empire|fuga|label ?worx|record union|spinnup|zimbalam|repost network)$/i;
  const DISTRIBUTORS = new Set(["!k7", "1 stop", "101 distribution", "3d system inc.", "3mv", "a&a music", "a&m distribution", "a-musik", "abc records group", "abeille musique", "above board distribution", "abraxas", "absolute distribution", "adda distribution", "albany music distributors", "album world", "alive", "allegro", "alliance entertainment", "allmusica", "almada corporation", "alphamagic", "alta record distributors", "altafonte music distribution", "alternative distribution alliance", "amato distribution", "amazing d.c.", "amg records", "amv", "amy mala bell records", "anticraft", "apt", "arabesque distribution", "aris", "art union corporation", "astral music", "atono", "audioglobe", "avex marketing inc.", "baked goods distribution", "bayside entertainment distribution", "beatspace", "bellaphon", "bertus", "big daddy music distribution", "bigwax distribution", "bmg distribution", "bonnier amigo music group", "boomkat", "border music distribution", "bottlenekk distribution", "boundee inc.", "bridge inc.", "brody distribution group", "broken silence", "burnside distribution", "cadiz music", "cameo parkway", "canadian music sales corp.", "caravan record sales", "cargo records", "carlton musikvertrieb", "caroline distribution", "carrere distribution", "carrot top distribution", "caytronics", "cema", "cfd", "challenge", "changing world distribution", "chat noir distribution", "city hall records", "clear spot international", "clone distribution", "cobraside distribution", "cod&s", "coda music", "codaex", "code 7", "cometomusic", "compagnie européenne du disque", "complete usa", "connected music vertrieb", "corona", "cosmophilia", "cosmos music group", "crosstalk", "crown tokuma", "cure", "da music", "daiki sound", "dame", "dbh music", "dbn", "deathwish direct", "decoder muzique", "deejay.de", "dell & stoffel", "delta music", "deltadischi", "demajors", "dep", "diamante music group", "diamond and pearls music", "diana charité", "differ-ant", "diger distro", "disco-deal", "discobel", "discobox", "discodis", "discograph", "discomagic", "discomania", "discord distribution", "disctrade", "disk union", "distribution fusion iii", "distribution pelléas", "distribution select", "distributions musitel", "distributionz", "distrijazz", "distrimusic", "distrisound", "dmr", "dms tonträger-vertriebs-gmbh", "dover records", "downstairs records", "ducale", "eams", "edel", "efa", "egea distribution", "electric distribution", "elektra distribution", "elite music", "emi music distribution", "eone distribution", "eos music", "essential music & marketing", "euromusica", "family affair distributions", "fast forward", "fat beats distribution", "festival distribution", "firestarter distribution", "fonior", "fonobrás", "fontana distribution", "fontana north distribution", "forced exposure", "forte distribution", "fuse music group", "fwd inc.", "galileo music communication", "gamut distribution", "genie music corporation", "gillmore music", "give five", "global net", "globe", "goldenrod music", "gonzo media group", "goodfellas", "goya music distribution", "groove attack", "groove distribution", "h'art musik-vertrieb", "happinet pm", "hard wax", "harmonia mundi", "hausmusik distribution", "hillcan sales enterprises", "hillside cd productions", "hitland distribution", "hoanzl", "holborne distributing", "hollandsche decca distributie", "hongly", "house arrest distribution", "house of kicks distribution", "i play vinyl", "i.l.s.", "ideal", "idn", "ids", "impetus distribution", "important record distributors, inc.", "ims", "in-akustik", "independent label distribution", "indi", "indigo", "indisc", "inelco", "inertia distribution", "infinity music distribution", "ingrooves", "integrale muzique limited", "intercord", "interdisc distribution", "intergroove", "international music distribution", "intertape", "intégral distribution", "ioda", "irascible distribution", "ird", "irda", "j-disc", "j/g", "japan music system", "jay-gee records", "jazz network", "jem records", "jes field", "jpt", "juno distribution", "jupiter distribuzione", "just'in distribution", "klm distribution", "knowledge alliance", "koch entertainment", "kompakt distribution", "konkurrent", "kudos", "l'autre distribution", "l.o.a.d media", "la baleine", "lab music", "landspeed records", "les allumés du jazz", "level-one distribution", "line music", "lobster distribution", "lumberjack mordam", "m-system", "m.d diffusion", "m.d.s.", "madrigal", "making waves", "mana initiative", "mandaï distribution", "marsal", "mca distributing corp.", "mcp sound & media", "mdi distribution", "mdm", "megaphon", "membran", "mercury inc.", "metrodisc", "metronome distribution", "mgm distribution", "microservice", "mid-town distribution", "mill city music", "mo's music machine", "modulor", "mosaic music distribution", "mti", "mushroom distribution services", "music & words", "music art emotions", "music distributor", "music mail", "musicast", "musicontact", "musicor", "musidisc", "musikkoperatørene", "musikvertrieb ag", "musimart", "musisoft", "mvh", "média 7", "mélodie distribution", "n.e.w.s.", "nail distribution", "navarre", "naxos", "naxos deutschland", "neuton", "new music distribution", "new note limited", "night & day", "nine mile", "nocturne", "non stop music", "northcountry distributors", "note 1", "nova", "nova tekk", "nrw distribution", "nsd", "ntt medien gmbh", "nu urban music", "nuclear blast", "nuplastix distribution", "omd", "ong distribution", "oomoxx media", "open music company", "orkhêstra international", "our distribution", "outside music", "oxymoron p&d incorporated", "p*dis", "p.j. imports", "parasol", "pci music", "peppermint jam distribution", "phd canada distributing", "philips phonografische industrie", "phon und ton", "phonag", "phonocolor", "pias", "pilz media group", "pingo distribution", "pinnacle", "plastic head music distribution", "plattlangarna", "playground music scandinavia", "plop distribution", "pmv (polygram musik vertrieb)", "poison city records", "pool music & media service", "popstock everlasting", "pp sales forces", "premiere music distributors", "prime direct distribution", "prime distribution", "proper music distribution", "proper sales & distribution", "psyshop", "pv (polygram vertrieb)", "pängg", "q-vertrieb", "qualiton imports ltd.", "rainbo records", "raleigh record sales", "ratspack records", "ready made", "record peddler", "red", "redeye distribution", "republic of music", "resolute distribution", "revdistribution", "revolver", "revolver usa", "rhythmethod", "rige", "right track", "riot! distributors", "river city music entertainment", "roblan distributors", "rock inc.", "rough trade arvato", "rough trade distribution", "rsk entertainment", "rtm (rough trade marketing)", "rue stendhal", "rumm", "rush hour distribution", "ryko distribution", "s.t. holdings", "safari ambiance", "sam-distribution", "sc distribution", "scp", "seikodo", "select", "select-o-hits", "selecta limited", "self distribuzione", "semaphore", "shellshock", "sidep", "silenzio", "slagerfabrikken", "socadisc", "sofrason", "sonet distribusjon", "sonic rendezvous", "sonodisc", "sonopress", "sonopresse", "sony music distribution", "soulfood", "sound base music", "sound idea distribution", "sound of nashville", "sound pollution distribution", "sounddesign austria", "sounds of music", "southern record distributors", "southern records", "southwest wholesale", "space shower networks inc.", "spartan records", "spv", "sri", "starday-king records", "stickfigure distribution", "stomp entertainment", "straight distribution", "street level llc", "studio distribution", "subterranean music distribution", "suburban distribution", "subwax distribution", "sunnymoon distribution", "sunshine record distributors", "syncrophone", "t.h.a. music distribution", "tcd records and tapes", "teldec telefunken-decca schallplatten gmbh", "tesco distribution", "the basar", "the business", "the cartel", "the compo company", "the entertainment network (ten)", "the orchard", "the planet company", "the pusher distribution", "the total record company", "the woods", "tim", "tommy boy distribution", "tonpool", "topplers", "topsound", "tower records", "town music", "tratore", "trc", "trend records & tapes", "triple vision record distribution", "tripsichord", "twilight", "two hands distribution", "töölön musiikkitukku", "ultra-vybe", "umg commercial services", "underclass", "underground music", "undertow recordings", "unearthed sounds", "uni distribution corp.", "unique", "universal music group distribution", "uvm distribution", "venus distribuzione", "venus records", "veto music wholesale", "videolar", "vinyl distribution", "vinyl france distribution", "vinyl-labor.com", "virgin music group", "virgin records america inc.", "vital distribution", "vivid sound", "voice music", "voices music & entertainment", "wagram music", "wakyo inc.", "warner-pioneer corporation", "waterslide records", "wea", "wea filipacchi music", "wirikuta distribution", "wmd", "woodstock", "wordandsound", "world international group inc.", "world serpent distribution", "zomba distribution"]);

  function pickLabel(labels) {
    const real = labels.filter((l) => l.name);
    let lab = real[0];
    const weak = (l) => BIG_GROUPS.test(l.name) || DISTRIBUTORS.has(l.name.toLowerCase()) || DIGITAL_DISTRIB.test(l.name);
    if (real.length > 1 && lab && weak(lab)) {
      const better = real.find((l) => !weak(l) && !/^not on label/i.test(l.name));
      if (better) lab = better;
    }
    return { lab, distributor: !!lab && DIGITAL_DISTRIB.test(lab.name) };
  }

  // cose che non sono numeri di catalogo (wiki "Catalog numbers" §8)
  function badCatno(c, labelName) {
    if (!c) return '';
    const x = c.trim();
    if (/^(B0|X0)[0-9A-Z]{8}$/.test(x)) return 'un ASIN di Amazon';
    if (/^(LC|EU\s*Label\s*Code)\s*-?\s*0*\d{4,6}$/i.test(x)) return 'un label code (LC)';
    if (/^DID[CPXYZ]\s*-?\s*\d+/i.test(x)) return 'un codice DID di Sony DADC';
    if (/^(AAA|AAD|ADD|DDD|DAD)$/.test(x)) return 'un codice SPARS';
    if (/^\d{12,13}$/.test(x)) return 'un codice a barre (UPC/EAN)';
    if (labelName && x.toLowerCase() === labelName.toLowerCase()) return 'il nome dell\'etichetta';
    return '';
  }

  // codice di distribuzione francese ("PY 899", "WE 833"), stampato accanto al numero di catalogo (wiki "Catalog numbers" §8.5)
  const isPriceCode = (c) => /^(?:BA|BM|CA|CB|EW|PY|WE)\s?\d{3}$/.test(String(c || '').trim()) && /\b(?:France|Europe)\b/.test(D.country);

  // =====================================================================
  // 8. ARTISTI
  // =====================================================================
  // nomi della release, pronti finché non cambia: tutti, e quelli unici che contengono "," o "&" ("Tyler, The Creator", "Kool & The Gang")
  let nameCache = {};

  function knownNames() {
    if (nameCache.of === D && nameCache.list === D.artistsList) return nameCache;
    const artists = D.artistsList.flatMap((a) => [a.name, a.anv]).concat(D.tracks.flatMap((t) => t.artists)), credits = D.creditList.flatMap((c) => [c.name, c.printed]);
    const joined = oneByOne() ? [...new Set(artists.concat(SRC === 'Deezer' ? [] : credits).map(clean))].filter((n) => /,|&|\sand\s|\sx\s|\svs\.?\s/i.test(n)).sort((a, b) => b.length - a.length) : [];
    nameCache = { of: D, list: D.artistsList, featNames: /^(Discogs|MusicBrainz)$/.test(SRC) ? [...new Set(D.artistsList.map((a) => a.name).concat(D.tracks.flatMap((t) => t.artists)))].filter((n) => /\s(?:feat\.?|ft\.?|featuring)(?:\s|$)/i.test(n)) : [], full: new Map(D.variants.map(([printed, name]) => [nameKey(printed), name])), keys: [...new Set(artists.concat(credits).filter(Boolean).map(nameKey))], joined: joined.map((n) => ({ low: n.toLowerCase(), re: new RegExp('(^|[^\\p{L}\\p{N}])(' + escRe(n) + ')(?=$|[^\\p{L}\\p{N}])', 'giu') })) };
    return nameCache;
  }

  const releaseNames = () => (D ? knownNames().keys : []);
  const fullName = (n) => knownNames().full.get(nameKey(n)) || n; // "M. Rother" -> "Michael Rother"

  // nomi unici che contengono "," o "&" ("Tyler, The Creator", "Kool & The Gang"): non si dividono
  function hideNames(str) {
    const out = [];
    let x = String(str || '');
    const put = (n) => { out.push(n); return String.fromCharCode(0xE000 + out.length - 1); };
    const low = x.toLowerCase();
    if (D) knownNames().joined.forEach((n) => { if (low.includes(n.low)) x = x.replace(n.re, (all, pre, nm) => pre + put(nm)); });
    x = x.replace(/[^,&\uE000-\uF8FF]+,\s+(?:The Creator|(?:Jr|Sr|Ltd|Inc)\b\.?)(?!\p{L})/giu, (m) => (m.match(/^\s*/)[0]) + put(m.trim())); // "Harry Connick, Jr."
    x = x.replace(/[^\s,&\uE000-\uF8FF]+\s+[^\s,&\uE000-\uF8FF]+\s+(?:&|and)\s+The\s+\p{L}+s\b/giu, put);
    return { text: x, show: (y) => String(y).replace(/[\uE000-\uF8FF]/g, (c) => out[c.charCodeAt(0) - 0xE000] || c) };
  }

  const splitNames = (str) => { const H = hideNames(str); return H.text.split(/\s*(?:,|&|\band\b)\s*/i).map((n) => H.show(n).trim()).filter(Boolean); };

  // più artisti: "A & B", "A, B & C"; le parti con feat./vs./x restano così
  function joinNames(str0) {
    const H = hideNames(str0), str = H.text;
    // i codici "[Artist123,Nome]" non si dividono sulla virgola
    const keep = [];
    const hidden = String(str || '').replace(/\[(?:Artist|Label|Work)\d+[^\]]*\]/gi, (m) => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0001'; });
    const out = hidden.split(/(\s+(?:(?<!\blittle\s+)(?:feat\.?|ft\.?|featuring)(?=\s+[^\s&,])|vs\.?|with|x|pres\.?|presents)\s+)/i).map((seg, i) => {
      if (i % 2) return seg.replace(/\b(feat|ft)(?=\s)/i, '$1.').replace(/\bvs\.?(?=\s)/i, 'vs.'); // "ft" -> "ft.", "Vs" -> "vs."
      const n = seg.split(/\s*,\s*|\s+&\s+/).map((x) => x.trim()).filter(Boolean).map((x) => (/\u0001/.test(x) ? x : capName(H.show(x))));
      return n.length < 2 ? (n[0] || seg) : n.length === 2 ? n.join(' & ') : n.slice(0, -1).join(', ') + ' & ' + n[n.length - 1];
    }).join('');
    return out.replace(/\u0001(\d+)\u0001/g, (m, k) => keep[+k]);
  }

  // ospiti e presentazioni nel nome: "A feat. B", "A Presents B"; l'artista è A, il resto rimane testo
  const FEAT_SEP = /(?:(?<!^|[\/&,+]|\blittle)\s+(?:feat\.?|featuring:?)|(?<!(?:^|[\/&,+]\s*)\d*)\s+ft\.?)\s+(?=[^\s&,])/i; // non "Little Feat", "10 Ft. Ganja Plant"
  const PRES_SEP = /(?<!^|[\/&,+])\s+(?:pres\.?|presents)\s+(?=[^\s&,])/i;

  function splitLead(str) {
    const s = String(str || ''), hide = (m) => '\u0001'.repeat(m.length);
    // i codici "[Artist123,A feat. B]" non si toccano, e nemmeno un artista che si chiama così ("Round Table Featuring Nino")
    const x = (D ? knownNames().featNames : []).reduce((y, n) => y.split(n).join(hide(n)), s.replace(/\[(?:Artist|Label|Work)\d+[^\]]*\]/gi, hide));
    const hit = [['feat', FEAT_SEP], ['pres', PRES_SEP], ['with', /\s+with\s+(?=\S)/i]].map(([kind, re]) => { const m = x.match(re); return m && m.index > 0 ? { kind, i: m.index, n: m[0].length } : null; })
      .filter(Boolean).sort((a, b) => a.i - b.i)
      .find((h) => {
        if (h.kind !== 'with') return true;
        // "A with B" solo se A e B sono due artisti della release ("Sleeping with Sirens" è un nome solo)
        const k = releaseNames(), a = s.slice(0, h.i), b = s.slice(h.i + h.n);
        return (/\u0001/.test(x.slice(0, h.i)) || k.includes(nameKey(a))) && (/\u0001/.test(x.slice(h.i + h.n)) || splitNames(b).every((n) => k.includes(nameKey(n))));
      });
    return hit ? { lead: s.slice(0, hit.i), sep: s.slice(hit.i, hit.i + hit.n), rest: s.slice(hit.i + hit.n), kind: hit.kind } : { lead: s, sep: '', rest: '', kind: '' };
  }

  // nome senza gli ospiti, che su Rym vanno solo nei crediti (wiki "Corrections queue moderation" §1.4, "Add release information" §18.4): "A feat. B"
  // -> A + B, "A Presents B feat. C" -> "A Presents B" + C, "A feat. B vs. C" -> "A vs. C" + B
  function cutGuests(str) {
    const L = splitLead(str);
    if (!L.kind) return { name: String(str || ''), guests: [] };
    if (L.kind === 'pres') { const R = cutGuests(L.rest); return { name: L.lead + L.sep + R.name, guests: R.guests }; }
    const m = L.rest.match(/\s+(?:vs\.?|pres\.?|presents)\s+(?=\S)/i), R = cutGuests(m ? L.rest.slice(m.index + m[0].length) : '');
    return { name: L.lead + (m ? m[0] + R.name : ''), guests: [{ who: m ? L.rest.slice(0, m.index) : L.rest, kind: L.kind === 'feat' ? 'featured' : 'guest' }].concat(R.guests) };
  }

  // fonti che danno gli artisti uno per uno
  const oneByOne = () => /^(?:Discogs|MusicBrainz|Beatport|Deezer)$/.test(SRC);

  // "Kim x Bob" in un testo (Bandcamp, Apple Music) sono due artisti se la release li ha anche da soli
  function apart(n) {
    const parts = oneByOne() ? [] : n.split(/\s*,\s*|\s+(?:&|\+|\/|and|x|vs\.?)\s+/i).filter(Boolean);
    return parts.length > 1 && parts.every((p) => releaseNames().includes(nameKey(p))) ? parts : [n];
  }

  // artisti principali di una traccia, senza gli ospiti
  function mainArtists(t) {
    const list = (t.artists || []).filter((n) => n && !isVarious(n));
    const own = (names) => names.map((n) => { const l = splitLead(n); return l.kind ? l.lead.trim() : n; }).flatMap(apart);
    if (!list.length) return t.artist && !isVarious(t.artist) ? own([t.artist]) : [];
    const L = splitLead(t.artist), count = (x) => splitNames(x.replace(/\s+(?:feat\.?|ft\.?|featuring|with|vs\.?|pres\.?|presents)\s+/gi, ', ')).length;
    if (!L.kind || list.length < 2) return own(list);
    const lead = Math.max(1, list.length - count(L.rest)), G = cutGuests(t.artist), vs = G.name.slice(L.lead.length).match(/^\s+vs\.?\s+(.+)$/i);
    const back = vs && G.guests.length ? lead + count(G.guests[0].who) : list.length; // "A feat. B vs. C": anche C
    return own(list.slice(0, lead).concat(list.slice(back, back + (vs ? count(vs[1]) : 0))));
  }

  // separatori tra artisti; la virgola dentro "[Artist123,Nome]" non conta
  const SEP = /(\s*(?:&|,(?![^\[]*\])|\s+and\s+|\s+vs\.?\s+|\s+x\s+(?![&,]))\s*)/i;

  // indici pari = nomi, dispari = separatori; ospiti e "Presents ..." contano come separatore: restano testo, senza lente
  const splitArtists = (str) => { const L = splitLead(str); const H = hideNames(L.lead); const p = H.text.split(SEP).map((y) => H.show(y)); return L.kind ? p.concat(L.sep + L.rest) : p; };

  // chi firma ogni traccia dice che cos'è (modulo, 1.3c): tutti insieme = collaborazione, ognuno per conto suo = split, un po' e un po' = "Neither /
  // not applicable"
  const shareKind = (per, all) => (per.every((a) => all.every((k) => a.includes(k))) ? 'collab' : per.every((a) => a.length === 1) ? 'split' : 'mixed');

  // come si archivia la release (wiki "Add a release" §3-4): V/A con 5 o più artisti, split con 2-4, anche se la fonte dice Various; "feat."/"with" =
  // crediti, non file under
  let modeCache = {};

  function releaseMode() {
    if (modeCache.of !== D || modeCache.list !== D.artistsList) modeCache = { of: D, list: D.artistsList, mode: findMode() };
    return modeCache.mode;
  }

  function findMode() {
    const boot = bootRemixes();
    if (boot && boot.remixers.length) return { mode: boot.remixers.length > 1 ? boot.kind : 'single', fileUnder: boot.remixers, featured: [], guests: [], byCompiler: false, trackArtists: false, manyArtists: false };
    const list = D.artistsList.length ? D.artistsList : (D.artist ? [{ name: D.artistSearch || D.artist, anv: '', join: '' }] : []);
    const fileUnder = [], featured = [], guests = [];
    let joinKind = null, role = 'main';
    list.forEach((a, i) => {
      if (!(a.various || isVarious(a.name))) {
        if (role === 'feat') featured.push(a.name); else if (role === 'with') guests.push(a.name); else if (!fileUnder.some((n) => norm(n) === norm(a.name))) fileUnder.push(a.name); // due nomi dello stesso artista contano una volta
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
    const hostK = D.creditList.filter((c) => /\bhost(ed)?\b/i.test(c.role)).map((c) => norm(c.name));
    if (hostK.length && fileUnder.some((n) => !hostK.includes(norm(n)))) for (let i = fileUnder.length - 1; i >= 0; i--) if (hostK.includes(norm(fileUnder[i]))) fileUnder.splice(i, 1);
    const byKey = new Map();
    D.tracks.filter((t) => !t.header).forEach((t) => mainArtists(t).forEach((n) => { if (n && !isVarious(n) && !byKey.has(norm(n))) byKey.set(norm(n), n); }));
    const distinct = [...byKey.values()], per = D.tracks.filter((t) => !t.header).map((t) => [...new Set(mainArtists(t).map(norm))]);
    let mode = 'single';
    // l'artista della release è chi ha compilato/presentato la raccolta e le tracce sono di altri: è un V/A
    // i compilatori vengono dall'elenco della fonte e dai crediti
    const compilers = [...new Set(D.compilers.concat(D.creditList.filter((c) => COMPILER_ROLE.test(c.role) && !c.tracks).map((c) => c.name)))].map(norm);
    const byCompiler = !mainDesc().includes('Mixed') && fileUnder.length > 0 && fileUnder.every((n) => compilers.includes(norm(n))) && distinct.filter((n) => !compilers.includes(norm(n))).length >= 2;
    if (D.classical) mode = 'classical';
    else if (byCompiler) mode = 'va';
    else if (D.various) {
      // le tracce senza nome non dicono niente
      const kind = shareKind(per.filter((a) => a.length), [...byKey.keys()]);
      mode = distinct.length < 2 || (distinct.length >= 5 && kind !== 'collab') ? 'va' : kind;
    } else if (fileUnder.length >= 2) {
      // una traccia senza nome è di tutti gli artisti della release
      const rel = fileUnder.map(norm), many = fileUnder.length >= 5, kind = shareKind(per.map((a) => (a.length ? a : rel)), rel);
      const own = rel.filter((k) => per.some((a) => a.includes(k))).length, few = new Set(rel.concat([...byKey.keys()])).size <= 4;
      if (kind === 'collab') mode = many && joinKind === 'split' && !distinct.length ? 'split' : 'collab';
      else if (kind === 'split' && own >= 2 && (many || few)) mode = many ? 'va' : 'split';
      // 5 o più artisti presentati come split, con un nome su ogni traccia: Various Artists (wiki "Add a release" §3)
      else mode = many && joinKind === 'split' && per.every((a) => a.length) ? 'va' : 'mixed';
    }
    // tracce con artisti propri diversi da quelli della release: "Artista - Titolo" anche fuori dai V/A
    const others = distinct.filter((n) => !fileUnder.some((f) => norm(f) === norm(n)));
    // un solo altro artista: conta se firma solo una parte delle tracce; se le firma tutte è un altro nome dello stesso artista
    const alone = others.length === 1 && D.tracks.filter((t) => !t.header).some((t) => !mainArtists(t).some((n) => norm(n) === norm(others[0])));
    return { mode, fileUnder: D.various && /^(?:split|collab|mixed)$/.test(mode) ? distinct : fileUnder, featured, guests, byCompiler, trackArtists: others.length >= 2 || (alone && mode !== 'classical') || mode === 'mixed', manyArtists: others.length >= 2 };
  }

  // nome accreditato come sulla release, con le parole di legame in minuscolo: "featuring", "with", "vs.", "presents" (wiki "Add release information"
  // §3)
  function creditedString() {
    const list = D.artistsList;
    if (!list.length) return D.artist;
    const joined = list.map((a, i) => {
      const j = a.join.toLowerCase(), name = capName(a.anv || a.name);
      if (i === list.length - 1) return name;
      if (j === ',') return name + ', ';
      return name + ' ' + (/^(?:feat\.?|featuring|ft\.?)$/.test(j) ? 'featuring ' : /^(?:pres\.?|presents)$/.test(j) ? 'presents ' : j ? j + ' ' : '');
    }).join('').replace(/\s{2,}/g, ' ').trim();
    // nome non latino: col nome inglese tra quadre, se la fonte lo dà
    const latin = (x) => /\p{Script=Latin}/u.test(x), en = [list[0].name, D.latinName].find((x) => x && latin(x));
    return list.length === 1 && /\p{L}/u.test(joined) && !latin(joined) && en ? joined + ' [' + en + ']' : joined;
  }

  // serve il campo "Use:"? Rym scrive da solo "A & B" per le collaborazioni e "A / B" per il resto
  function customCredit(mode, extra) {
    const list = D.artistsList, joins = list.slice(0, -1).map((a) => a.join.toLowerCase());
    if (D.various) return false; // "Various", "V/A", "Kim Presents Various": non è il nome di chi suona
    if (extra.length || list.some((a) => a.anv && norm(a.anv) !== norm(a.name))) return true;
    return mode === 'collab' ? joins.some((j) => !/^(?:&|and|\+|,|)$/.test(j)) : /^(?:split|mixed)$/.test(mode) && joins.some((j) => !/^(?:\/|,|-|split|)$/.test(j));
  }

  // =====================================================================
  // 9. TIPO DI RELEASE E ATTRIBUTI
  // =====================================================================
  // wiki "Release types"
  const TYPE_NAME = { s: 'Album', c: 'Compilation', e: 'EP', i: 'Single', m: 'Mixtape', x: 'Additional', j: 'DJ Mix', b: 'Bootleg', d: 'Video' };
  const ALBUM_MIN = 28 * 60; // Rym: un album dura di solito almeno 28 minuti

  // formati a due lati: titolo del singolo = "Brano A / Brano B"
  const TWO_SIDED = ['Vinyl', 'Lathe Cut', 'Flexi-disc', 'Shellac', 'Cassette', 'Microcassette', 'Reel-To-Reel', '8-Track Cartridge', 'Acetate'];
  const VERSION_WORDS = /\b(remix(es)?|rmx|mix|edit|dub|version|instrumental|inst|instr|rework|re-?edit|radio|extended|club|a ?capp?ella|vip|bootleg|reprise|mono|stereo|live|demo|acoustic|original|remaster(ed)?|vocal|beats|clean|explicit|dirty|feat|ft|featuring)\b/i;
  const UNTITLED = /^[\[(]?\s*untitled\s*[\])]?$/i;

  // descrizioni del supporto principale: un 7" bonus o un sampler allegato non cambiano tipo e misura
  const mainDesc = () => (D.source === 'Discogs' && D.mainDescriptions.length ? D.mainDescriptions : D.descriptions);

  // raccolta mixata di più artisti, e i DJ che la firmano: "DJ Mix" su Discogs, o "Mixed By" su tutto il disco
  const isMixComp = () => mainDesc().includes('Mixed') && (D.various || releaseMode().mode === 'va' || releaseMode().manyArtists);

  function mixDJs() {
    const by = (test) => [...new Set(D.creditList.filter(test).map((c) => c.name))], dj = by((c) => /\bdj[\s-]mix\b/i.test(c.role));
    return dj.length || !isMixComp() ? dj : by((c) => !c.tracks && /(?:^|,)\s*mixed(?:[\s-]by)?\s*(?:,|$)/i.test(c.role));
  }

  // remix ed edit non autorizzati (Discogs "Unofficial Release"): per Rym sono un'uscita normale di chi li ha fatti, non un bootleg; l'artista
  // originale va solo nei crediti (wiki "Digital releases" §5)
  let bootCache = {};

  function bootRemixes() {
    if (bootCache.of !== D) bootCache = { of: D, found: findBootRemixes() };
    return bootCache.found;
  }

  function findBootRemixes() {
    const desc = D.descriptions, songs = D.tracks.filter((t) => !t.header), by = new Map();
    if (!desc.includes('Unofficial Release') || desc.includes('Mixed') || desc.includes('Mixtape') || !songs.length) return null;
    const VERSION = /\b(?:remix(?:ed)?|rmx|re-?edit(?:ed)?|edit(?:ed)?|re-?work(?:ed)?|mash-?up)\b/i, put = (n) => { if (n && !isVarious(n)) by.set(norm(n), n); };
    const credits = D.creditList.filter((c) => VERSION.test(c.role)), made = songs.map(() => []); // chi ha rifatto ogni traccia
    const add = (i, n) => { if (!isVarious(n) && !made[i].includes(norm(n))) made[i].push(norm(n)); };
    credits.forEach((c) => { put(c.name); (c.tracks ? [...rowsIn(c.tracks, songs).picked] : songs.map((t, i) => i)).forEach((i) => add(i, c.name)); });
    // chi firma un remix può firmare anche un "Dub" nello stesso disco
    const signed = songs.flatMap((t) => versionAuthors(t.title)).map((v) => nameKey(v.name));
    songs.forEach((t, i) => versionAuthors(t.title, signed).forEach((v) => { put(fullName(v.name)); add(i, fullName(v.name)); }));
    if (made.filter((m) => m.length).length <= songs.length / 2 && !/\b(?:re-?edits?|edits|re-?works?|remix(?:es|ed)|mash-?ups?)\b/i.test(D.title)) return null;
    // fatti dall'artista della release, o da più mani in una raccolta: il file under non cambia
    const own = [D.artist, D.artistSearch].concat(D.artistsList.map((a) => a.name)).map(norm), swap = !D.various && by.size > 0 && by.size < 5 && !own.some((k) => by.has(k));
    return { remixers: swap ? [...by.values()] : [], kind: shareKind(made, [...by.keys()]), by: new Map(songs.map((t, i) => [t, by.get(made[i][0])])), originals: swap ? D.artistsList.map((a) => a.name).filter((n) => !ANON.test(n)) : [] };
  }

  // { type, sure }: "sure" quando lo dice la fonte; se no è una stima, con il motivo; skip = descrizione da non considerare
  function guessType(fmt, size, T, skip) {
    const desc = mainDesc().filter((x) => x !== skip), RM = releaseMode();
    const tracks = D.tracks.filter((t) => !t.header && !t.extra); // non le intestazioni delle opere né i contenuti in più
    const n = tracks.length;
    const times = tracks.map((t) => durSec(t.dur)).filter((x) => x != null);
    const sum = times.reduce((x, y) => x + y, 0), complete = n > 0 && times.length === n;
    const long = sum >= ALBUM_MIN; // anche con durate parziali, se già si superano i 28 minuti
    const sure = (type) => ({ type, sure: true });
    const guess = (type, reason) => ({ type, sure: false, reason });
    const byTime = (type, reason) => Object.assign(guess(type, reason), { noTimes: !complete });
    const count = n + (n === 1 ? ' traccia' : ' tracce');
    const mins = complete ? Math.round(sum / 60) + ' min' : sum ? 'oltre ' + Math.round(sum / 60) + ' min' : 'durata ignota';
    const but = count + ' ma ' + mins, and = count + ', ' + mins;

    // video (concerti, raccolte di videoclip): tipo Video; "Music video" su Rym non ha formato né etichetta, quindi non vale per un supporto fisico
    if (VIDEO_FMTS.includes(fmt)) {
      if (n === 1 || desc.includes('Single')) return guess('d', 'video di un solo brano');
      return [40, 41, 89].includes(fmt) ? sure('d') : guess('d', 'formato video (' + D.formatName + ')');
    }
    if (desc.includes('Unofficial Release') && !bootRemixes()) return sure('b');
    // "Mixed" = DJ mix solo se le tracce sono di artisti diversi e il disco è di un DJ (wiki "Release types" §6); un disco continuo di un solo
    // artista resta un album
    if (desc.includes('Mixed') && isMixComp() && (mixDJs().length || !(D.various || RM.mode === 'va'))) return sure('j');
    if (desc.includes('Mixtape')) return sure('m');
    // compilation per Rym = materiale già uscito (oltre il 50%). L'etichetta di Discogs sui V/A non è affidabile: V/A lunghi = compilation, salvo
    // inediti dichiarati; V/A di 3-4 tracce no, salvo "previously released" nelle note
    const old = /\b(previously released|originally released|first released|taken from|appeared (originally )?on)\b/i.test(D.notes);
    const fresh = !old && /\b(previously unreleased|unreleased|exclusive(ly)?|brand[\s-]new|new (tracks|music|material|songs))\b/i.test(D.notes);
    const isVA = D.various || RM.mode === 'va';
    if (desc.includes('Compilation')) {
      if (!isVA) return sure('c');
      if (!fresh && (n >= 5 || old)) return guess('c', 'V/A con "Compilation" su ' + SRC);
    } else if (isVA && old && n >= 5) return guess('c', 'V/A, le note dicono "previously released"');
    else if (isVA && !fresh && n >= 5 && samplerKind()) return guess('c', 'sampler di etichetta: di solito brani già usciti');
    if (desc.includes('EP') || desc.includes('Mini-Album') || hasEpMarker(D.title)) return sure('e');
    if (desc.includes('Single') || desc.includes('Maxi-Single') || D.typeHint === 'i') return sure('i');
    if (desc.includes('Album') || desc.includes('LP')) return sure('s');

    // da qui in poi è una stima; senza tracklist restano solo gli indizi del formato
    if (!n) {
      if (size === '7"') return guess('i', '7" senza tracklist');
      if (fmt === 95 && size === '12"') return guess('i', '12" senza "LP" né tracklist (tipico 12" club)');
      return Object.assign(guess('s', ''), { unknown: true });
    }
    // 2-3 brani: singolo se il disco ha il nome di uno di loro, altrimenti EP
    const title = (T && T.title) || D.title;
    const few = (why) => {
      if (n < 2) return byTime('i', why);
      if (UNTITLED.test(title) || (D.various && isVarious(title))) return n === 2 ? byTime('i', why) : byTime('e', why + ', disco senza titolo');
      return namedAfterTrack(title, T ? T.tracks : D.tracks) ? byTime('i', why + ', il disco ha il nome di una traccia')
        : byTime('e', why + ', il titolo del disco non è quello di una traccia');
    };
    // "Untitled" ripetuto non vuol dire "versioni dello stesso brano"
    if (n >= 2 && new Set(tracks.map((t) => genericTitle(t.title).toLowerCase())).size === 1 && !tracks.every((t) => UNTITLED.test(t.title))) return guess('i', n + ' versioni dello stesso brano');
    // split o V/A con un brano per artista: nessun brano principale -> EP, non singolo
    const by = tracks.map((t) => mainArtists(t).map(norm).join('|'));
    if (n >= 2 && n <= 7 && !long && (isVA || RM.mode === 'split') && by.every(Boolean) && new Set(by).size === n) return guess('e', 'split/V/A, un brano per artista');
    // 7"/10"/12" che Discogs non segna come LP: fino a 3 tracce singolo o EP, da 4 a 6 EP; album solo oltre i 45 minuti (wiki "Release types" §2: un
    // EP può durare anche 40 minuti)
    if (fmt === 95 && ['7"', '10"', '12"'].includes(size) && n <= 6) {
      const notLP = size + ' non LP, ';
      if (n <= 3) return few(notLP + and);
      return sum > 45 * 60 ? byTime('s', notLP + but) : byTime('e', notLP + and);
    }
    if (n <= 3) return long ? byTime('s', but) : few(and);
    if (size === '7"' && n <= 4) return guess('e', '7" con ' + count);
    // club: 4-6 tracce lunghe sono ancora un EP fino a 45 minuti
    if (n <= 7) return byTime(long && !(isClub() && n <= 6 && sum <= 45 * 60) ? 's' : 'e', and);
    return byTime('s', and);
  }

  // il titolo del disco è il nome di una traccia (o l'elenco delle tracce, "A / B")? versioni e parentesi non contano
  function namedAfterTrack(title, tracks) {
    const strip = (x) => genericTitle(String(x || '')).replace(/\s+(?:the\s+)?(?:remix(?:es|ed)?|mixes|versions)$/i, '').replace(/(\s*[(\[][^)\]]*[)\]])+\s*$/, '');
    const key = (x) => looseKey(strip(x)) || nameKey(strip(x));
    const names = (tracks || []).filter((t) => !t.header && !t.extra).map((t) => key(t.plain || t.title)).filter(Boolean);
    const whole = key(title);
    if (whole && names.includes(whole)) return true;
    const parts = String(title || '').split(/\s*(?:\/|;|,|&|\+|\band\b)\s*/i).map(key).filter(Boolean);
    return parts.length >= 2 && parts.every((p) => names.includes(p));
  }

  // "EP", "E.P.", "E.P", "(EP)", "Mini Album", "Mini-Album"
  const hasEpMarker = (title) => /(^|[\s(\[:\-–])e\.?\s?p\.?(?=$|[\s)\]:,\-–])/i.test(title || '') || /\bmini[\s-]?album\b/i.test(title || '');

  // nome "generico" del brano: senza sottotitoli di versione ("(Radio Edit)", "[Dub Mix]", "- Club Mix")
  function genericTitle(t) {
    let s = (t || '').trim(), prev;
    do {
      prev = s;
      s = s.replace(/\s*[(\[]([^)\]]*)[)\]]\s*$/, (m, inner) => (VERSION_WORDS.test(inner) ? '' : m));
      // "- Club Mix": solo se la parte dopo il trattino FINISCE con una parola di versione (così "Band - Live Forever" non viene tagliato)
      s = s.replace(/\s+[-–]\s+[^-–]*$/, (m) => (/\b(remix|rmx|mix|edit|dub|version|instrumental|rework|re-?edit|vip|a ?capp?ella|vocal|beats|clean|explicit|dirty)\s*$/i.test(m) ? '' : m));
    } while (s !== prev);
    return s.trim();
  }

  // titolo standard Rym per i singoli fisici (wiki "Release types" §4.1-4.2)
  function singleTitle(tracks, title) {
    const list = (tracks || []).filter((t) => !t.header && !t.extra);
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

  // attributi di performance (wiki "Release attributes" §1), dai titoli delle tracce: oltre il 50%, o almeno il 20% ciascuno se insieme lo superano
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

  // contenuti da "Additional release" (§1.2.3): [regex, codice, nome]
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

  // sampler: con brani scelti da un album è "Additional release"; quello di un'etichetta, con più artisti, no (wiki "Release attributes" §1.2.2). {
  // album, sure, many }, o null
  function samplerKind() {
    const tagged = mainDesc().includes('Sampler'), text = [D.title].concat(D.formatTexts).join(' | ');
    if (!tagged && !/\bsampler\b/i.test(text)) return null;
    const RM = releaseMode(), many = /^(?:va|split|mixed)$/.test(RM.mode) || RM.manyArtists;
    const named = (many ? /\b(?:album|compilation)[\s-]+sampler\b/i : /\b(?:album|lp|compilation)[\s-]+sampler\b/i).test(text);
    // le note di un sampler con più artisti citano spesso l'album di un solo brano
    const noted = (many ? /\bsampler\b[^.\n]{0,60}\b(?:album|lp|compilation)\b/i : /\b(?:from|for|of)\s+(?:the|his|her|their|an?)\s+[^.\n]{0,60}\b(?:album|lp)\b/i).test(D.notes);
    return { album: named || noted || (tagged && !many), sure: named || noted, many };
  }

  // restituisce { attrs: [[codice, nome]], additional, sampler, other (contenuti da "Additional release" oltre al sampler), warn, liveHint, aiHint }
  function perfAttrs(T, type) {
    const tracks = T.tracks.filter((t) => !t.header && !t.extra);
    const n = tracks.length;
    const title = D.title;
    const styles = D.styles.concat(D.genres).map((s) => s.toLowerCase());
    const desc = mainDesc();
    const notes = D.notes;
    const out = [], warn = [];
    let liveHint = '';
    const share = (re) => (n ? tracks.filter((t) => re.test(t.title)).length / n : 0);
    // singoli: conta il brano principale, cioè quello col titolo della release (se no il primo)
    const baseT = (x) => (x || '').replace(/(\s*[(\[][^)\]]*[)\]])+\s*$/, '').trim().toLowerCase();
    const focal = n ? (tracks.find((t) => baseT(t.plain || t.title) === baseT(title)) || tracks[0]).title : '';
    const isSingle = type === 'i';

    // contenuti "Additional release"
    const shares = ADDITIONAL.map(([re, id, name]) => [id, name, isSingle ? (re.test(focal) ? 1 : 0) : share(re)]);
    if (/\binstrumentals\b/i.test(title)) shares.find((s) => s[0] === 127)[2] = 1;      // "The Instrumentals"
    if (styles.includes('interview')) shares.find((s) => s[0] === 14)[2] = 1;
    const sampler = samplerKind();
    if (sampler && sampler.album) shares.push([132, 'Sampler', 1]);
    // demo promozionale (es. demo metal su cassetta/CD-R): "Demo" nel testo del formato o nel titolo
    const promoDemo = D.formatTexts.some((x) => /^\s*(demo|promo(tional)? demo)\s*$/i.test(x)) ||
      /(^|[\s(\[:-])(demo( tape| cassette| cd-?r?)?|rehearsal( tape)?|promo tape)(\s+'?((19|20)\d\d|\d\d))?\s*[)\]]?\s*$/i.test(title);
    if (promoDemo) shares.push([18, 'Promotional demo', 1]);
    const union = isSingle ? (shares.some((s) => s[2] > 0) ? 1 : 0)
      : (n ? tracks.filter((t) => ADDITIONAL.some(([re]) => re.test(t.title))).length / n : 0);
    let addl = shares.filter((s) => s[2] > 0.5);
    if (!addl.length && union > 0.5) addl = shares.filter((s) => s[2] >= 0.2);
    addl.forEach(([id, name]) => out.push([id, name]));
    // a metà esatta la wiki non è d'accordo con se stessa ("Release types" §7: almeno il 50%; "Release attributes" §1.2.2: più del 50%)
    if (!addl.length && union === 0.5) warn.push('Metà dei brani è da "Additional release" (' + shares.filter((s) => s[2] > 0).map((s) => s[1]).join(', ') + '): decidi tu, la wiki dice sia "almeno metà" sia "più della metà".');

    // Live (o Live sessions se già rilevate sopra)
    const liveShare = isSingle ? (isLiveTitle(focal) ? 1 : 0) : (n ? tracks.filter((t) => isLiveTitle(t.title)).length / n : 0);
    const liveTitle = isLiveTitle(title);
    const liveNotes = /recorded live\b|live recording/i.test(notes) && !/live (in|at) (the )?studio|live in studio/i.test(notes);
    // Live solo con più del 50% delle tracce; titolo o note da soli = da verificare (wiki "Release attributes" §1.2.3)
    if (!out.some((a) => a[0] === 131) && liveShare <= 0.5 && (liveTitle || liveNotes)) liveHint = liveTitle ? 'titolo' : 'note della release';
    if (!out.some((a) => a[0] === 131) && liveShare > 0.5) {
      out.push([5, 'Live']);
      warn.push('Live: per Rym solo se registrato davanti a un pubblico vero; le sessioni in studio/radio vanno in "Live sessions".');
    }

    // Remixes: singoli -> solo se il brano principale è un remix
    // remix: parole nel titolo, "(Nome Mix)", crediti Remix sulle tracce, titolo della release "… Remixes"
    // versioni dell'artista stesso (Dub, Club, Vocal, "Sadomasy Mix"…) non sono remix: serve un remixer diverso
    const NOT_REMIX = /^(original|radio|extended|album|single|club|main|instrumental|vocal|dub|vip|dj|short|full|long|edit|clean|explicit|dirty|stereo|mono|acapp?ella|a capp?ella|alternate|alternative|alt|bonus|demo|live|acoustic|piano|beats|tool|reprise|7"?|10"?|12"?|lp)\b/i;
    const ownKeys = [D.artist, D.artistSearch].concat(D.artistsList.map((a) => a.name)).filter(Boolean).map(nameKey);
    const isOwn = (who) => { const k = nameKey(who.replace(/['’]s$/i, '')); return !k || ownKeys.some((o) => o === k || (o.length >= 4 && k.includes(o))); };
    const isRemix = (t) => {
      // parole fuse che finiscono in "mix" ("Bizzaremix", "Viamix"): versioni remix
      if (/(?:^|[^\p{L}])\p{L}{3,}(?:re)?mix(?:es)?(?=$|[^\p{L}])/iu.test(t.title) && !/(?:^|[^\p{L}])(megamix|premix|minimix)/i.test(t.title)) return true;
      const groups = [...t.title.matchAll(/[(\[]([^()\[\]]+)[)\]]/g)].map((m) => m[1].trim());
      if (!groups.length) return PERF.remix.test(t.title);
      return groups.some((inner) => {
        if (PERF.remix.test(inner)) { const who = inner.replace(/\s*\b(remix(ed)?|rmx|re-?mix|rework(ed)?|re-?edit)\b.*$/i, '').trim(); return !who || !isOwn(who); }
        const m = inner.match(/^(.+?)['’]?s?\s+mix$/i);
        return !!m && !NOT_REMIX.test(m[1].trim()) && !isOwn(m[1].trim());
      });
    };
    const rc = D.creditList.filter((c) => /\bremix/i.test(c.role) && !isOwn(c.name));
    const byCredit = new Set();
    rc.forEach((c) => {
      if (!c.tracks) tracks.forEach((t) => byCredit.add(t));
      else rowsIn(c.tracks, tracks).picked.forEach((i) => byCredit.add(tracks[i]));
    });
    const remixed = (t) => isRemix(t) || byCredit.has(t);
    const focalT = n ? (tracks.find((t) => t.title === focal) || tracks[0]) : null;
    let remixShare = isSingle ? (focalT && remixed(focalT) ? 1 : 0) : (n ? tracks.filter(remixed).length / n : 0);
    // titolo della release con "(Remix)", "(Remixes)", "Remixed", "(The Mixes)": tutta la release
    if (bootRemixes() || /\b(the\s+)?remix(es|ed)\b|\bremix\s+ep\b|\brmxs\b|[(\[]\s*(remix|the\s+mixes|mixes)\s*[)\]]|\bthe\s+mixes\b/i.test(title)) remixShare = 1;
    if (remixShare > 0.5) out.push([24, 'Remixes']);

    // Selector Comp: compilation V/A non mixata, uscita col nome di chi l'ha compilata (artista della release o nel titolo); un semplice credito non
    // basta
    const byCompiler = releaseMode().byCompiler, selectors = D.compilers.filter((x) => !isVarious(x));
    if ((byCompiler || (D.various && selectors.some((x) => norm(x).length > 2 && norm(title).includes(norm(x))))) && !desc.includes('Mixed')) {
      out.push([10, 'Selector Comp']);
      warn.push('Selector Comp: aggiungi il compilatore nei crediti (ruolo "compiler").');
    } else if (D.various && selectors.length && !desc.includes('Mixed')) warn.push('Raccolta compilata da ' + selectors.join(', ') + ': "Selector Comp" solo se è uscita col suo nome in evidenza.');

    // Archival: registrato almeno 10 anni prima dell'uscita (anno nelle note: "Recorded ... 1972")
    const recYears = [...notes.matchAll(/recorded[^.\n]{0,80}?\b(19\d\d|20\d\d)\b/gi)].map((m) => +m[1]);
    const reissue = desc.includes('Reissue') || desc.includes('Repress') || /originally released/i.test(notes); // ristampa: non è archival
    if (recYears.length && D.year && !reissue && !['c', 'b'].includes(type)) {
      const rec = Math.min(...recYears);
      if (+D.year - rec >= 10) out.push([7, 'Archival']);
    }

    // Creative Commons
    if (D.cc || /creative\s*commons|creativecommons\.org|\bcc[\s-]by\b/i.test(notes)) out.push([78, 'Creative Commons']);

    // colonne sonore (stili Discogs / tag Bandcamp)
    const st = (s) => styles.some((x) => x === s || (s.length > 4 && x.includes(s))); // "ost" solo esatto (non "post-punk")
    const text = (title + ' ' + notes).toLowerCase();
    if (st('score') || st('film score')) out.push([53, 'Film Score']);
    else if (st('soundtrack') || st('ost') || st('video game music') || st('vgm')) {
      if (st('video game') || st('vgm') || /video\s*game|game soundtrack/.test(text)) out.push([56, 'Video Game Soundtrack']);
      else if (/\b(tv|television|series)\b/.test(text)) out.push([55, 'Television Soundtrack']);
      else out.push([54, 'Motion Picture Soundtrack']);
    }
    if (st('musical')) out.push([57, 'Cast Recording']);
    if (out.some((a) => [53, 54, 55, 56, 57].includes(a[0]))) warn.push('Colonna sonora: verifica il tipo (film, TV, videogioco, cast) e il "file under" (compositori o V/A).');

    // "Songs inspired by...": musica scritta dopo il film
    if (/songs?\s+(from\s+and\s+)?inspired\s+by|music\s+(from\s+and\s+)?inspired\s+by/i.test(text)) out.push([69, 'Songs "Inspired By..."']);
    // AI-generated: mai spuntato da solo; copertina, video, testi, mix e mastering fatti con l'AI non contano (wiki "AI-generated music" §1)
    const aiHint = notes.split(/\n+|(?<=[.!?])\s+/).some((x) => /\bai[- ]generated\b|\bgenerated (with|by|using) (ai|suno|udio)\b|\bmade (with|using) (suno|udio)\b|\b(suno|udio)\s+(ai|v?\d)/i.test(x) &&
      !/\b(art|artwork|cover|image|images|picture|photo|visuals?|video|lyrics|words|mix(?:ed|ing)?|master(?:ed|ing)?|no|not|without)\b/i.test(x));
    if (promoDemo) warn.push('Promotional demo: è una demo preparata per cercare un contratto (o una demo metal). Se sono demo uscite dopo l\'album, usa "Demo recordings".');

    const additional = addl.length > 0, other = addl.some((a) => a[0] !== 132);
    if (other) warn.push('Contenuti da "Additional release" (' + addl.map((a) => a[1]).join(', ') + '): per Rym va in quella sezione. Verifica.');
    return { attrs: out, additional, sampler, other, warn, liveHint, aiHint };
  }

  // =====================================================================
  // 10. POSIZIONI DELLE TRACCE
  // =====================================================================
  // posizioni delle tracce nello standard Rym (solo numeri o lato+numero):
  // - punto finale e prefisso del supporto: "1." -> "1", "CD.1" -> "1", "DVD 3" -> "3", "CD.7a" -> "7a"
  // - più dischi: "1-1", "CD2-03", "2.4" -> "1.1", "2.3", "2.4" (un solo disco: "1-5" -> "5")
  // - supporti diversi (CD + DVD): una riga senza numero "CD" / "DVD" prima delle rispettive tracce,
  // numerazione a due livelli 1.x / 2.x
  // - lati: "A01" -> "A1"; lati non standard ("AA", "AA1", "BB") -> A, B, C... in ordine
  // - un solo brano sul lato: "A1" -> "A"
  // - numeri: "01" -> "1"
  const MEDIA_LABEL = { cd: 'CD', dvd: 'DVD', bluray: 'Blu-ray', bd: 'Blu-ray', sacd: 'SACD', vhs: 'VHS' };

  function normPositions(rows) {
    const tracks = rows.filter((t) => !t.header && !t.extra);
    const discRe = /^(?:disc|disk)?\s*(\d+)\s*[-–.]\s*0*(\d+)([a-z]?)$/i;
    const sideRe = /^([A-Z])(\1*)\s*0*(\d*)((?:[a-z]|\.\d+|\.[a-z])?)$/; // "A", "AA2", "A01", "A1a"

    // 0) numeri romani come posizioni ("i", "ii", "IV") su CD e formati senza lati -> 1, 2, 4
    const romanVal = (r) => { const v = { i: 1, v: 5, x: 10, l: 50 }; let n = 0; const a = r.toLowerCase(); for (let k = 0; k < a.length; k++) { const c = v[a[k]], d = v[a[k + 1]] || 0; n += c < d ? -c : c; } return n; };
    const posList = tracks.map((t) => t.pos.trim().replace(/\.$/, '')).filter(Boolean);
    const allRoman = posList.length >= 2 && posList.every((p) => /^(x{0,3}(ix|iv|v?i{0,3})|X{0,3}(IX|IV|V?I{0,3}))$/.test(p) && p);
    const sided = isVinyl() || /cassette/i.test(D.formatName), anySided = SIDED_FMT.test(D.formatName) || D.formatsAll.some((f) => SIDED_FMT.test(f.name));
    if (allRoman && (!sided || posList.some((p) => /^[ivx]+$/.test(p) || p.length > 1 && !/^(.)\1*$/.test(p)))) {
      tracks.forEach((t) => { const p = t.pos.trim().replace(/\.$/, ''); if (p) t.pos = String(romanVal(p)); });
    }

    // 0b) lati scritti in minuscolo ("a1", "b2", "lp1-a1") -> maiuscoli; una lettera sola ("a") no, quando può essere la parte di un'opera
    if (anySided) {
      const LOW_SIDE = /^((?:lp|mlp|ep|mc|k7)\s*\d{0,2}\s*[-.:\s]\s*)?([a-z])\2?(?=\s*\d)/i, numbered = new Set(tracks.map((t) => (t.pos.trim().match(LOW_SIDE) || [])[2]).filter(Boolean).map((x) => x.toUpperCase()));
      const alone = !rows.some((r) => r.header);
      tracks.forEach((t) => { const p = t.pos.trim(); t.pos = /^([a-z])\1?\.?$/.test(p) && alone && !numbered.has(p[0].toUpperCase()) ? p.toUpperCase() : p.replace(LOW_SIDE, (x) => x.toUpperCase()); });
    } else if (tracks.length && tracks.every((t) => /^[a-z]\d*$/i.test(t.pos.trim())) && D.formatsAll.every((f) => /^(?:CDr?|SACD|HDCD|File)$/.test(f.name) || isContainer(f))) {
      // CD e digitale non hanno lati: "A1, A2, B1" -> 1, 2, 3; due CD chiamati A e B -> 1.1, 2.1 (wiki "Standards for track listings" §1)
      const letters = [...new Set(tracks.map((t) => t.pos.trim()[0].toUpperCase()))], discs = D.formatsAll.reduce((n, f) => n + (f.name === 'File' || isContainer(f) ? 0 : +f.qty || 1), 0);
      if (discs < 2) tracks.forEach((t, i) => { t.pos = String(i + 1); });
      else if (letters.length === discs) tracks.forEach((t) => { const p = t.pos.trim(); t.disc = letters.indexOf(p[0].toUpperCase()) + 1; t.pos = p.slice(1) || '1'; });
    }

    // 1) punto finale e prefisso del supporto
    tracks.forEach((t) => {
      let p = t.pos.trim().replace(/\.$/, '');
      const m = p.match(/^(cd|dvd|blu-?ray|bd|sacd|vhs)\s*[.:\-]?\s*(\d.*)$/i);
      if (m) { t.media = MEDIA_LABEL[m[1].toLowerCase().replace('-', '')]; p = m[2]; }
      // "LP-A1", "LP2-B1", '7"-A', "MC A1": prefisso di un supporto con i lati
      const am = !m && p.match(/^(?:\d\s*x\s*)?(LP|MLP|EP|(?:7|10|12)(?:"|''|”|\s?inch)|Vinyl|VINYL|MC|K7|Cassette|Cass|Tape)\s*(\d{0,2})\s*[-.:\s]\s*([A-Z]{1,2}\s*\d*[a-z]?)$/);
      if (am) { t.sided = /^(MC|K7|Cass|Tape)/.test(am[1]) ? 'Cassette' : /^\d/.test(am[1]) ? am[1].match(/^\d+/)[0] + '"' : /^V/i.test(am[1]) ? 'Vinyl' : am[1]; t.sidedNo = am[2] || '1'; p = am[3].replace(/\s+/g, ''); }
      t.pos = p;
    });
    sidedMedia(tracks);
    // 1b) lettere finali come tracce normali ("A1a, A1b, A2" -> "A1, A2, A3"; "1a, 1b, 2" -> "1, 2, 3"); non con intestazioni (indici) né solchi
    // paralleli
    if (!rows.some((r) => r.header) && tracks.some((t) => /^([A-Z]?)\d+[a-z]$/.test(t.pos)) && tracks.every((t) => /^([A-Z]?)\d*[a-z]?$/.test(t.pos))) {
      const cnt = {};
      tracks.forEach((t) => { const L = (t.pos.match(/^[A-Z]?/) || [''])[0]; cnt[L] = (cnt[L] || 0) + 1; t.pos = L + cnt[L]; });
    }
    // 1c) vinile con posizioni solo numeriche (errore della fonte): tracce divise a metà per lato, A/B/C/D… per più dischi
    let oddSides = false;
    const skipped = []; // "A3 → A2"
    // lati dati dalle intestazioni ("This Side", "Side Two") o scritti nelle posizioni ("This 1", "That 2"): diventano A1, A2, B1...
    if (SIDED_FMT.test(D.formatName)) {
      const wp = tracks.map((t) => t.pos.match(/^(\p{L}{3,})(?:\s+side)?\s*[-.]?\s*(\d*)$/iu));
      const words = [...new Set(wp.map((m) => (m ? m[1].toLowerCase() : '')))];
      if (tracks.length >= 2 && wp.every(Boolean) && words.length >= 2) tracks.forEach((t, i) => { t.sideHint = words.indexOf(wp[i][1].toLowerCase()) + 1; t.pos = '1'; });
      if (tracks.length >= 2 && tracks.every((t) => t.sideHint && /^\d+$/.test(t.pos) && !t.disc && !t.media) && new Set(tracks.map((t) => t.sideHint)).size >= 2) {
        const cnt = {}, ord = [...new Set(tracks.map((t) => t.sideHint))];
        tracks.forEach((t) => { cnt[t.sideHint] = (cnt[t.sideHint] || 0) + 1; t.pos = sideLetter(ord.indexOf(t.sideHint)) + cnt[t.sideHint]; });
      }
    }
    if (isVinyl() && !rows.some((r) => r.header) && tracks.length >= 2 && tracks.every((t) => /^\d+$/.test(t.pos) && !t.disc && !t.media)) {
      const discsN = Math.max(1, +((D.formatsAll.find((f) => /vinyl|shellac|lathe/i.test(f.name)) || {}).qty) || 1);
      const sides = Math.min(2 * discsN, tracks.length);
      const baseN = Math.floor(tracks.length / sides), extra = tracks.length % sides;
      let k = 0;
      for (let si = 0; si < sides; si++) {
        const size = baseN + (si < extra ? 1 : 0);
        for (let j = 1; j <= size; j++) tracks[k++].pos = sideLetter(si) + j;
      }
      oddSides = extra > 0;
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
    const sideAll = new Set(); // tracce coi lati già sistemati
    // ogni supporto ha i suoi lati (LP + 7")
    [''].concat([...new Set(tracks.map((t) => (t.sided && t.media === t.sided ? t.media : '')).filter(Boolean))]).forEach((group) => {
      const ofGroup = tracks.filter((t) => (group ? t.media === group && t.sided : !t.media));
      const side = new Map(); // traccia -> { s: lato, n: numero, r: resto }
      // solchi paralleli (AA1, AB1…): posizioni lasciate come sono
      const parallel = ofGroup.some((t) => /^([A-Z])(?!\1)[A-Z]\d/.test(t.pos.trim()));
      ofGroup.forEach((t) => {
        if (t.disc || parallel) return;
        const m = t.pos.match(sideRe);
        if (!m) return;
        side.set(t, { s: (m[1] + m[2]).toUpperCase(), n: m[3], r: m[4] });
      });
      // lettera ripetuta senza numero ("BB", "BBB") quando il lato esiste già: è la traccia 2, 3… di quel lato (A, B, BB -> A, B1, B2). Eccezione:
      // "A" + "AA" senza lato B è un singolo double A-side, AA è il retro (-> B).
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
      // il numero è il posto del brano sul lato: "A1, A3" senza A2 -> A1, A2, con una nota (wiki "Standards for track listings" §1)
      order.forEach((x) => {
        const list = [...side.values()].filter((v) => v.s === x), n = list.map((v) => +v.n);
        if (list.some((v) => !v.n || v.r) || n.some((y, i) => i && y <= n[i - 1]) || n[n.length - 1] - n[0] < n.length) return;
        list.forEach((v, i) => { if (+v.n !== n[0] + i) skipped.push(letter[x] + v.n + ' → ' + letter[x] + (n[0] + i)); v.n = String(n[0] + i); });
      });
      side.forEach((v, t) => {
        const L = letter[v.s];
        t.pos = perSide[v.s] === 1 && !v.r ? L : L + (v.n ? String(+v.n) : '') + v.r;
      });
      side.forEach((v, t) => sideAll.add(t));
    });

    // 4) zeri iniziali
    tracks.forEach((t) => { if (!sideAll.has(t) && /^0+\d/.test(t.pos)) t.pos = t.pos.replace(/^0+(?=\d)/, ''); });

    // brano nascosto prima della traccia 1 di un CD: "0" -> "-1" (wiki "Standards for track listings")
    if (/^(?:CDr?|SACD|HDCD)$/.test(D.formatName)) tracks.forEach((t, i) => { if (t.pos === '0' && !t.disc && (tracks[i + 1] || {}).pos === '1') t.pos = '-1'; });

    // 5) numerazione finale e righe dei supporti
    let media = [...new Set(tracks.map((t) => t.media).filter(Boolean))];
    // un solo supporto con prefisso ("DVD1") e altre tracce senza: queste sono del supporto principale (es. CD)
    const baseLabel = MEDIA_LABEL[D.formatName.toLowerCase().replace('-', '')];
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
      // con un vinile o una cassetta ogni supporto tiene la sua numerazione (A1, B1 / 1, 2); solo CD e DVD: 1.1, 2.1
      const own = tracks.some((t) => t.sided);
      const discTitle = (x) => { const y = String(x || '').replace(/^(?:cd|dvd|blu-?ray|bd|sacd|disc|disk|vhs)\b\s*[-.:#]?\s*\d*\s*[-.:–]?\s*/i, '').replace(/^["“(\[](.*)["”)\]]$/, '$1').trim(); return /^(?:pal|ntsc|region\b.*|bonus(?: cd| dvd| disc)?|audio|video|mono|stereo)?$/i.test(y) ? '' : y; };
      const out = [];
      let curMedia = null, trailingHeads = 0;
      rows.forEach((r) => {
        if (r.header) {
          // 'CD 1: Rosso', 'DVD "Concerto"': resta il titolo del disco, il supporto ha la sua riga
          if (r.mediaHeading || /^bonus\s+(?:cd|dvd|disc|disk|blu-?ray|vhs)s?$/i.test(r.title)) { r.title = discTitle(r.title.replace(/^bonus\s+/i, '')); if (!r.title) return; }
          out.push(r); trailingHeads++; return;
        }
        if (r.extra) { out.push(r); trailingHeads = 0; return; }
        if (r.media !== curMedia) {
          curMedia = r.media;
          // vinile o cassetta con un CD o un DVD: solo l'intestazione "Bonus CD" (wiki "Standards for track listings" §1.5)
          const extra = own && tracks[0].sided && !r.sided, alone = tracks[0].sided && r.media === tracks[0].media && media.filter((x) => tracks.some((t) => t.sided && t.media === x)).length === 1;
          if (!alone) {
            const heads = out.splice(out.length - trailingHeads).filter((h) => !extra || !/^bonus(?:\s+(?:tracks?|songs?|materials?|contents?))?$/i.test(h.title)); // "Bonus Tracks" sotto "Bonus CD" sarebbe un doppione
            out.push({ pos: '', title: (extra ? 'Bonus ' : '') + r.media + (extra && discsOf[r.media].size > 1 ? 's' : ''), dur: '', header: true, mediaRow: true }, ...heads);
          }
        }
        if (!own) r.pos = (units.indexOf(r.unit) + 1) + '.' + r.pos;
        else if (!r.sided && discsOf[r.media].size > 1) r.pos = (r.disc || 1) + '.' + r.pos;
        out.push(r); trailingHeads = 0;
      });
      return { rows: out, oddSides, skipped };
    }
    const discs = new Set(tracks.filter((t) => t.disc).map((t) => t.disc));
    tracks.forEach((t) => { if (t.disc && discs.size > 1) t.pos = t.disc + '.' + t.pos; });
    return { rows, oddSides, skipped };
  }

  // tracce scritte in un credito ("A1 to B3, B5", "2-4", "Side A") -> righe con quelle posizioni della fonte; ok = le ha trovate tutte
  function rowsIn(spec, rows) {
    const key = (p) => String(p || '').trim().toUpperCase().replace(/^TRACKS?\s+/, '').replace(/\.$/, '');
    const at = new Map(), picked = new Set();
    let ok = true;
    rows.forEach((t, i) => { const k = key(t.orig || t.pos); if (!at.has(k)) at.set(k, i); });
    String(spec).split(/\s*[,&]\s*/).filter(Boolean).forEach((part) => {
      let r = part.split(/\s+to\s+/i);
      if (r.length === 1 && !at.has(key(part))) r = part.split(/\s*[-–]\s*/);
      const a = at.get(key(r[0])), b = at.get(key(r[r.length - 1]));
      if (a == null || b == null) {
        // un lato intero: "A", "Side A", "A-Side"
        const side = (key(part).match(/^(?:SIDE\s+)?([A-Z]{1,2})(?:[\s-]SIDE)?$/) || [])[1], list = [...at].filter(([p]) => side && new RegExp('^' + side + '\\d').test(p));
        list.forEach(([, i]) => picked.add(i));
        if (!list.length) ok = false;
        return;
      }
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(i);
    });
    return { picked, ok };
  }

  // supporti con i lati: "LP1-A1, LP1-B1, LP2-A1" -> A1, B1, C1 (doppio vinile: lati A-B-C-D); con un CD o un 7" insieme ogni supporto ha la sua riga
  // e la sua numerazione (wiki "Standards for track listings")
  function sidedMedia(tracks) {
    const SIDE = /^([A-Z]{1,2})(\d*[a-z]?)$/;
    const kinds = [...new Set(tracks.map((t) => t.sided).filter(Boolean))];
    kinds.forEach((k) => {
      const list = tracks.filter((t) => t.sided === k), nos = [...new Set(list.map((t) => t.sidedNo))];
      if (nos.length < 2) return;
      const lettersOf = (n) => [...new Set(list.filter((t) => t.sidedNo === n).map((t) => (t.pos.match(SIDE) || [])[1]))];
      const all = nos.flatMap(lettersOf);
      if (new Set(all).size === all.length) return; // i lati continuano già (A, B, C, D)
      const map = new Map();
      list.forEach((t) => { const m = t.pos.match(SIDE), key = m && t.sidedNo + m[1]; if (key && !map.has(key)) map.set(key, sideLetter(map.size)); });
      list.forEach((t) => { const m = t.pos.match(SIDE); if (m) t.pos = map.get(t.sidedNo + m[1]) + m[2]; });
    });
    // vinile o cassetta senza prefisso insieme a un CD/DVD ("A1, B1, CD-1")
    const optical = tracks.some((t) => t.media || t.mediaHint);
    const plain = tracks.filter((t) => !t.sided && !t.media && !t.mediaHint && !t.disc && SIDE.test(t.pos));
    if ((optical || kinds.length) && plain.length && D.formatsAll.length >= 2) {
      const f = D.formatsAll.find((x) => SIDED_FMT.test(x.name || ''));
      const size = f && (f.descriptions || []).find((x) => /^(?:LP|(?:7|10|12)")$/.test(x));
      const label = f ? (/^(vinyl|lathe|flexi|shellac|acetate)/i.test(f.name) ? size || 'Vinyl' : f.name) : '';
      if (label && !kinds.includes(label)) plain.forEach((t) => { t.sided = label; });
    }
    const n = new Set(tracks.map((t) => t.sided).filter(Boolean)).size;
    if (n >= 2 || (n && optical)) tracks.forEach((t) => { if (t.sided) t.media = t.sided; });
  }

  // =====================================================================
  // 11. MAIUSCOLE
  // =====================================================================
  // wiki "Capitalization" e "Non-English Latin language capitalization"
  // inglese: maiuscola a ogni parola, tranne articoli, congiunzioni coordinanti e preposizioni brevi; sempre maiuscole la prima e l'ultima parola di
  // ogni sezione (dopo : ? ! — ( " e " / ")
  const LOWER_WORDS = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'yet', 'so', 'as', 'at', 'by', 'in', 'of', 'on', 'to',
    'versus', 'vs', 'vs.', 'v.', 'etc', 'etc.', "o'", "'n'", "n'", "'n",
    // slang (wiki §3.4): segue la parola che sostituisce (da/tha = the, an' = and, fo' = for, ta = to)
    'da', 'tha', "an'", "fo'", 'ta']);

  const NEVER_FORCE = new Set(['versus', 'vs', 'vs.', 'v.', 'etc', 'etc.', "o'", "'n'", "n'", "'n"]); // minuscole anche se ultime ("Time After Time etc.")
  const AMBIGUOUS = new Set(['as', 'by', 'in', 'on', 'to', 'but', 'so']); // possono essere avverbi -> maiuscola
  const ACRONYMS = new Set(('DJ MC TV USA UK NYC NY OK EP LP CD DVD BBC MTV VIP UFO USSR R&B BPM SOS ASAP FM DC AI EU UN ' +
    'ABBA ABC ACAB ADHD AOL ASMR ASOT ATM BBQ BDSM BMW BMX CBGB CBS CEO CIA CNN DDR DIY DMT DNA EBM EDM ESP FAQ FBI FIFA FOMO GPS HBO HIV IBM IDGAF IDM IQ IYKYK JFK KEXP KGB LAPD LGBT LSD MDMA MGMT MLK MVP ' +
    'AT&T NASA NATO NBA NBC NFL NPR NWA NWOBHM NYE NYPD OCD OMG PCP PTSD RNA RSVP SMS STFU SUV SWLABR THC TNT UEFA UNESCO UNICEF URL USB VCR VHS WTF WWII XOXO XTC YMCA YOLO').split(' '));

  // sigle che sono anche parole o sembrano tali: restano solo dove la fonte le scrive tutte maiuscole apposta
  const LOUD_ACRONYMS = new Set('US AM PM LA ID RIP REM MIA RAM ROM PIN SIM POW LED OD OG AIDS ASCII AWOL CERN COVID DILF EBITDA FEMA HAARP IKEA ILY LMAO LOL MIDI MILF NAAFI NAFTA NAACP NOLA OPEC RIAA ROFL SARS SETI SWAT TARDIS UNIX'.split(' '));

  // senza vocali ("LSD", "KMFDM"): una sigla, tranne abbreviazioni ("MR", "ST") e versi ("SHH"); nelle lingue slave "r" e "l" fanno da vocale ("KRV",
  // "VLK")
  const NOT_ACRONYMS = new Set('vol vols cap inc ohm jan feb mar apr jun jul aug sep sept oct nov dec mon tue thu fri mr mrs ms dr drs st jr sr vs ft pt nr mt ltd sgt lt cpt blvd bzw mlle mlles mgr hr hrs yr yrs lb lbs hmm hmmm shh shhh mmm mmmm brr brrr grr grrr grrl grrrl psst pst pfft tsk nth zzz zzzz'.split(' '));
  const stretched = (x) => /(\p{L})\1\1/u.test(x) && x.length > 3 && !/^x+$/.test(x); // "YAHHH", "GRRRLS"
  const noVowels = (w) => { const x = fold(w).replace(/[^\p{L}]/gu, ''); return x.length > 1 && !w.includes('*') && !stretched(x) && !/[aeiouyøæœаеёиоуыэюя]/.test(x) && !NOT_ACRONYMS.has(x) && !(/[rl]/.test(x) && /\b(?:Czech|Slovakia|Slovenia|Croatia|Serbia|Bosnia|Macedonia|Montenegro|Yugoslavia)/.test(D.country)); };

  // sigle note scritte male sulla fonte ("Dj Tools", "Tv") → "DJ", "TV"; "80S" → "80s"
  const TITLE_ACR = /^(dj|ep|lp|tv|uk|usa|nyc|ufo|cd|dvd|bbc|mtv|vip|bpm|lsd|dna|mdma|dmt|fbi|kgb|nasa|bmw|jfk|tnt|omg|wtf|ymca|vhs|edm|ebm|idm|nba)$/i;
  const ROMAN = /^X{0,3}(IX|IV|V?I{0,3})$/;
  const isRoman = (x) => ROMAN.test(x) || /^(?=.{4})M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/.test(x); // "XIV", "MCMXCIX"
  const FILE_EXT = new Set(['wav', 'mp3', 'flac', 'aiff', 'aif', 'ogg', 'midi', 'jpg', 'jpeg', 'png', 'pdf', 'exe', 'aac', 'm4a', 'wma', 'mp4', 'mov', 'avi', 'mkv']);

  // verbi frasali comuni: la particella è un avverbio e va maiuscola ("Keep On", "Come In", "Hold On")
  const PHRASAL = /^(keep|keeps|keepin'?|keeping|kept|come|comes|comin'?|coming|came|hold|holds|holdin'?|holding|held|carry|carries|carryin'?|carrying|carried|turn|turns|turnin'?|turning|turned|hang|hangs|hangin'?|hanging|hung|move|moves|movin'?|moving|moved|log|logs|logged|sign|signs|signed|check|checks|checked|tune|tunes|tuned|plug|plugs|plugged|switch|switches|switched|stand|stands|standing|stood|drop|drops|droppin'?|dropping|dropped|sink|sinks|sinking|sank|give|gives|givin'?|giving|gave|hold|lean|leans|leaning|leaned|pass|passes|passing|passed|walk|walks|walkin'?|walking|walked|stop|stops|stopped|run|runs|running|ran|roll|rolls|rollin'?|rolling|rolled)$/i;

  // una parola: segni prima, parola, segni dopo
  const TOKEN = /^([^\p{L}\p{N}'’]*)(.*?)([^\p{L}\p{N}'’.&]*)$/u;

  // titoli non inglesi: dove comincia una nuova sezione
  const SECTIONS = /(\s*[—()"“”\[\]]\s*|\s*[:?!](?:\s+|$)|(?<!\.)\.\s+|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/;

  // lingue con maiuscole "all'inglese" ma con eccezioni proprie (wiki "Non-English Latin language capitalization")
  const TITLE_LANGS = {
    tr: { low: new Set(['ve', 'ile', 'ya', 'veya', 'yahut', 'ki', 'da', 'de']), particle: /^m[ıiuü](s[ıiuü]n(ız|iz|uz|üz)?|y[ıiuü]m|y[ıiuü]z|d[ıiuü]r|yd[ıiuü]|ym[ıiuü]ş)?$/u, locale: 'tr' },
    id: { low: new Set(['para', 'si', 'sang', 'karena', 'pun', 'dong', 'kok', 'sih', 'di', 'ke', 'dari', 'pada', 'untuk', 'dengan', 'dan', 'atau', 'tapi', 'yang', 'dalam', 'oleh', 'bagi', 'akan', 'agar', 'bahwa']), locale: 'id', redup: true },
    tl: { low: new Set(['ang', 'ng', 'sa', 'mga', 'o', 'at', "'t"]), locale: 'fil' }
  };

  const CAP_EN = { low: LOWER_WORDS, never: NEVER_FORCE, locale: 'en', lang: 'en', particle: null, redup: false };

  // regole in uso
  let CAP = CAP_EN;
  const lower = (x) => x.toLocaleLowerCase(CAP.locale);
  const upper = (x) => x.toLocaleUpperCase(CAP.locale);

  // un titolo con le regole inglesi; names = nomi da lasciare come sono ("The Best of The Temptations")
  function capEN(str, names, lang) {
    const prev = CAP;
    if (lang && TITLE_LANGS[lang]) CAP = Object.assign({}, CAP_EN, TITLE_LANGS[lang], { lang, never: new Set() });
    try { return capENcore(str, names); } finally { CAP = prev; }
  }

  function capENcore(str, names) {
    const src = str || '';
    const letters = src.replace(/[^\p{L}]/gu, '');
    const mode = !letters ? 'mixed' : letters === letters.toUpperCase() ? 'upper' : letters === letters.toLowerCase() ? 'lower' : 'mixed';
    const flags = [];
    const parts = src.split(/(\s*[:?!—()"“”\[\]]\s*|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/);
    const text = parts.map((seg, i) => (i % 2 ? seg : capSegment(seg, mode, flags))).join('').replace(/(?<=\p{L}['’])N(?=['’]\p{L})/gu, 'n'); // "Rock'n'Roll", "R'n'B"
    return { text: keepNames(text, src, names), flags };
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
      if (prev != null && isHour(tokens[prev], t)) return t.toUpperCase();
      // "Sonata in A Minor": nota, non articolo
      if (pk === 'a' && prev != null && /^in$/i.test(tokens[prev]) && /^(?:flat|sharp|minor|major)\b/i.test(tokens[words[words.indexOf(i) + 1]] || '')) return t.toUpperCase();
      // "Da Da Da": vocalizzo, non l'articolo
      if (/^[dt]a$/.test(pk) && [prev, words[words.indexOf(i) + 1]].some((k) => k != null && /^\W*(?:da|de|di|du|la|li|na|ta|ba|dum|doo|dee)\W*$/i.test(tokens[k]))) return capWord(t, true, false, mode, []);
      if (prev != null && /^(on|in|by)$/.test(pk) && PHRASAL.test(tokens[prev].replace(/[^\p{L}']/gu, ''))) {
        const nx = tokens[words[words.indexOf(i) + 1]] || '';
        const prep = /^(walk|walks|walkin'?|walking|walked|run|runs|running|ran|stop|stops|stopped|roll|rolls|rollin'?|rolling|rolled|pass|passes|passing|passed|stand|stands|standing|stood|drop|drops|dropped|sink|sinks|sank|lean|leans|leaning|leaned|hang|hangs|hanging|hung)$/i.test(tokens[prev].replace(/[^\p{L}']/gu, '')) && /^(the|a|an|my|your|his|her|our|their|this|that|me|you|him|us|them|it)$/i.test(nx.replace(/[^\p{L}]/gu, ''));
        // "Walking on Sunshine", "Running on Empty": con questi verbi "on/in/by" è quasi sempre una preposizione; avverbio solo in fondo o davanti a
        // un'altra particella ("Walk On By")
        const moves = /^(walk|walks|walkin'?|walking|walked|run|runs|running|ran|stand|stands|standing|stood|lean|leans|leaning|leaned|stop|stops|stopped|sink|sinks|sinking|sank)$/i.test(tokens[prev].replace(/[^\p{L}']/gu, ''));
        const adv = !nx || /^(by|home|over|through|down|up|out|and|&|or)$/i.test(nx.replace(/[^\p{L}&]/gu, ''));
        if (!prep && (!moves || adv)) return capWord(t, true, i === last, mode, []);
      }
      // "I'm So Tired", "Not So Fast": "so" è avverbio; minuscolo solo quando vuol dire "perciò" ("... so I Can Breathe")
      if (CAP.lang === 'en' && pk === 'so' && prev != null) {
        const nx = (tokens[words[words.indexOf(i) + 1]] || '').replace(/[^\p{L}']/gu, ''), pv = tokens[prev].replace(/[^\p{L}']/gu, '');
        if (!/^(?:i|i'm|i'll|you|you'll|we|we'll|they|he|she|that|the|my|your)$/i.test(nx) || /^(?:and|not|is|are|was|be|why|ain't)$/i.test(pv)) return capWord(t, true, i === last, mode, []);
      }
      if (CAP.lang === 'en' && prev != null && (pk === 'as' || pk === 'but' || pk === 'aka')) {
        const at = words.indexOf(i), word = (k) => (tokens[words[at + k]] || '').replace(/[^\p{L}']/gu, '').toLowerCase(), next = word(1), after = word(2);
        // "aka" resta minuscolo o diventa la sigla "AKA" (wiki §4.2)
        if (pk === 'aka' && next) return /^\p{Ll}/u.test(t) ? t : t.toUpperCase();
        // "As Good As It Gets": il primo "as" è avverbio, il secondo congiunzione se segue un soggetto, o in "as long as"; "Come As You Are" (wiki
        // §1.2)
        const subject = /^(?:i|you|he|she|it|we|they|there)(?:'\p{L}+)?$/u.test(next) && after && !/^(?:and|or|of|in|on|at|to|for|with)$/.test(after);
        if (pk === 'as' && ((word(2) === 'as' && !/[^s]s$/.test(next)) || subject || (word(-2) === 'as' && /^(?:long|soon|far|much|many)$/.test(word(-1)) && next))) return capWord(t, true, false, mode, []);
        // "Life Is But a Dream": avverbio dopo essere e davanti a un articolo (wiki §2.2.1)
        if (pk === 'but' && /^(?:is|are|was|were|be|been|am|ain't|isn't|aren't|'tis|life's|it's)$/.test(word(-1)) && /^(?:a|an|the|one)$/.test(next)) return capWord(t, true, false, mode, []);
      }
      return capWord(t, i === first, i === last, mode, flags);
    }).join('');
  }

  const SMALL_DIGIT = /[²³¹⁰-₟]/; // "mc²", "H₂O"
  const isHour = (before, t) => /^\W*\d{1,2}(?:[:.]\d\d)?$/.test(before || '') && /^[ap]m\W*$/i.test(t); // "6 AM", "11:30 PM"

  function capWord(token, isFirst, isLast, mode, flags) {
    const m = token.match(TOKEN);
    // codici con numeri e trattino ("289-m", "CKD-289") restano come sono
    if (/\d/.test(m[2]) && m[2].includes('-') && !/^\d+-\d+$/.test(m[2])) return token;
    const pieces = m[2].split('-'); // composti col trattino: ogni parte come parola a sé ("Will-o'-the-Wisp", "Drive-In")
    const out = pieces.map((p, k) => {
      if (TITLE_ACR.test(p)) return p.toUpperCase();
      if (/^(?:dj|mc|cd|lp|tv|ufo|dvd)s$/i.test(p)) return p.slice(0, -1).toUpperCase() + 's'; // "DJs"
      if (/^['’]?\d+['’]?S$/.test(p)) return p.slice(0, -1) + 's';
      if (/^\p{Lu}(?:&\p{Lu})+$/u.test(p)) return p; // "Q&A"
      if (pieces.length > 1 && k === 0 && /^\p{L}$/u.test(p) && CAP.lang === 'en') return upper(p); // "A-Team", "X-Ray"
      if (pieces.length > 2 && /^[dt]a$/i.test(p)) return capFirst(p, mode); // "Hey-Da-Da-Dow"
      return capPiece(p, isFirst && k === 0, isLast && k === pieces.length - 1, mode, flags);
    });
    // indonesiano: raddoppio parziale ("Berlompat-lompat") -> seconda parte minuscola
    if (CAP.redup && pieces.length === 2 && lower(pieces[0]) !== lower(pieces[1])) out[1] = lower(out[1]);
    return m[1] + out.join('-') + m[3];
  }

  function capPiece(p, forceFirst, forceLast, mode, flags) {
    if (!/\p{L}/u.test(p) || isCode(p) || SMALL_DIGIT.test(p)) return p;
    if (DIGIT_WORD.test(p) && p === upper(p)) return /^\d+(?:ST|ND|RD|TH)$/.test(p) ? lower(p) : lower(p).replace(/\p{L}/u, upper); // "1ST" -> "1st", "4EVER" -> "4Ever"
    const key = lower(p.replace(/[’‘]/g, "'"));
    if (/^(\p{L}\.){2,}\p{L}?\.?$/u.test(p) && key !== 'a.k.a.') return mode === 'mixed' ? p : upper(p); // R.E.M.
    if (mode === 'mixed' && /\p{Lu}/u.test(p.replace(/^['’]+/, '').slice(1))) return p; // camelcase o sigla già scritta (McCartney, DJ, iPad); l'apostrofo iniziale non conta ("'Til")
    // numeri romani sempre maiuscoli, anche da una fonte minuscola ("iv" -> "IV", "viith" -> "VIIth"; non "I", "V", "X" da soli)
    {
      const rm = p.match(/^([ivxIVX]{2,})(th|st|nd|rd)?$/), ordinal = { th: /./, st: /XXI$/, nd: /^(?:XX)?II$/, rd: /^(?:XX)?III$/ }; // "Vind", "Vist" sono parole
      if (rm && ROMAN.test(rm[1].toUpperCase()) && !/^xx$/i.test(rm[1]) && !(forceFirst && /^[VX]i$/.test(p)) && (!rm[2] || ordinal[rm[2]].test(rm[1].toUpperCase()))) return rm[1].toUpperCase() + (rm[2] || '');
      if (/^[IVX]{4,}$/.test(p)) return p; // "VIXIVI"
    }
    // estensioni dei file da sole: maiuscole ("A WAV File"); dopo un nome restano minuscole ("whatever.wav")
    if (FILE_EXT.has(key)) return p.toUpperCase();
    if (/^[^.]+\.(\p{L}{2,4})$/u.test(p) && FILE_EXT.has(p.split('.').pop().toLowerCase())) { const b = p.replace(/\.[^.]+$/, ''); return (mode === 'mixed' ? b : lower(b)) + '.' + p.split('.').pop().toLowerCase(); }
    if (mode !== 'mixed') {
      const up = p.toUpperCase();
      if (ACRONYMS.has(up)) return up;
      if (mode === 'upper' && up.length >= 2 && (isRoman(up) || noVowels(up))) return up; // numeri romani, "LSD"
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

  // codici con lettere e numeri ("OOZ001", "UX009", "TR-808") restano come sono; "1ST", "20TH" e "4EVER" sono parole
  const DIGIT_WORD = /^(?:\d+(?:st|nd|rd|th)|[24](?:ever|eva|give|get|nite|night|gether|day|morrow|moro|real|ya)|gr8|l8r?|sk8(?:er|rs?)?|str8|m8s?|h8(?:ers?)?|w8)$/i;
  const isCode = (p) => /\d/.test(p) && /^[A-Z0-9]+$/.test(p) && /[A-Z]{2}/.test(p) && !DIGIT_WORD.test(p);

  // "MCCARTNEY" -> "McCartney", "D'ANGELO" -> "D'Angelo", "ROCK'N'ROLL" -> "Rock'n'Roll", "ME&U" -> "Me&U": maiuscole interne da rimettere partendo
  // dal minuscolo
  const innerCaps = (low) => low.replace(/^(mc|[odl]['’])(?!y(?:ou|er|all)(?!\p{L}))(\p{L})(?=\p{L}{2})|(&|['’]n['’])(\p{L})/gu, (all, a, b, c, d) => (a ? a.charAt(0).toUpperCase() + a.slice(1) + b.toUpperCase() : c + d.toUpperCase()));

  function capFirst(p, mode) {
    const s = mode === 'mixed' ? p : lower(p);
    const i = s.search(/[\p{L}\p{N}]/u);
    if (i < 0 || /\p{N}/u.test(s.charAt(i))) return s; // "1st" resta "1st"
    return s.slice(0, i) + upper(s.charAt(i)) + (CAP.lang === 'en' && mode !== 'mixed' ? innerCaps(s) : s).slice(i + 1);
  }

  // titoli non inglesi: maiuscola solo la prima parola del titolo e di ogni sezione (dopo . : ? ! — ( " e " / "); restano come sono sigle (DJ,
  // R.E.M.), camelcase, numeri romani, abbreviazioni (Op., Vol., St.), nome dell'artista e nomi propri riconosciuti
  const ACRONYMS_SAFE = new Set('DJ MC TV USA UK NYC CD DVD LP EP BBC MTV VIP UFO USSR R&B BPM SOS FM ADN BMW CCCP DDR DMT DNA FBI GPS JFK KGB LSD MDMA NASA NBA ONU PCP SMS TGV TNT URSS VHS YMCA'.split(' '));

  function capSentence(str, names, lang) {
    let src = str || '';
    // gaelico: la lettera aggiunta davanti resta minuscola ("na mBan", "na hÉireann", "na h-Alba")
    if (lang === 'other') src = src.replace(/(^|[^\p{L}])(M(?=B)|N(?=[CDG])|G(?=C)|D(?=T)|T(?=S)|B[Hh](?=F)|H(?=[AEIOUÁÉÍÓÚ]))(?=\p{Lu}\p{Ll})/gu, (all, pre, x) => pre + x.toLowerCase());
    // francese: spazio prima di ":", ";", "!" e "?" (in Canada solo prima di ":") (wiki §5.4)
    const canada = /\bCanada\b/.test(D.country);
    if (lang === 'fr') src = src.replace(canada ? /([^\s:])(:)(?=\s|$)/g : /([^\s:;!?.])([:;!?]+)(?=[\s)"]|$)/g, '$1 $2');
    const letters = src.replace(/[^\p{L}]/gu, '');
    const mode = !letters ? 'mixed' : letters === letters.toUpperCase() ? 'upper' : letters === letters.toLowerCase() ? 'lower' : 'mixed';
    // francese: dopo " : ", " ! ", " ? " si continua in minuscolo ("Oxygène : la magie de la musique"), in Canada solo dopo " : "
    // ": ? !" dividono le sezioni solo se seguiti da spazio o a fine titolo ("Hör!-spiel" resta una parola)
    const SPLIT = lang !== 'fr' ? SECTIONS : canada ? /(\s*[—()"“”\[\]]\s*|\s*[?!](?:\s+|$)|(?<!\.)\.\s+|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/ : /(\s*[—()"“”\[\]]\s*|(?<=[^\s:?!])[:?!](?:\s+|$)|(?<!\.)\.\s+|\s+\/\s+|\s+=\s+|\s+[-–]\s+)/;
    const parts = src.split(SPLIT);
    let text = parts.map((seg, i) => {
      if (i % 2) return seg;
      let first = true;
      return seg.split(/(\s+)/).map((tok, ti, toks) => {
        if (!/[\p{L}\p{N}]/u.test(tok)) return tok;
        if (isHour(toks[ti - 2], tok)) return tok.toUpperCase();
        const m = tok.match(TOKEN);
        if (/^\p{Lu}$/u.test(m[2]) && !first && mode !== 'lower' && !toks.slice(ti + 1).some((x) => /[\p{L}\p{N}]/u.test(x))) return tok; // "Studio I", "Concierto A": numero romano o lettera in fondo
        if (/\d/.test(m[2]) && m[2].includes('-') && !/^\d+-\d+$/.test(m[2])) { first = false; return tok; }
        const out = m[2].split('-').map((p, k) => sentencePiece(p, first && k === 0, mode)).join('-');
        first = false;
        return m[1] + out + m[3];
      }).join('');
    }).join('');
    text = properNouns(text, lang);
    text = keepNames(text, src, names);
    // olandese: "IJ" è una lettera sola; "'s"/"'t" iniziali restano minuscoli e si alza la parola dopo
    if (lang === 'nl') {
      text = text.replace(/(^|[^\p{L}])Ij(?=\p{L})/gu, '$1IJ');
      text = text.replace(/^(['’])([st])\s+(\p{L})/iu, (all, ap, l, c) => ap + l.toLowerCase() + ' ' + c.toUpperCase());
    }
    return text;
  }

  // accenti persi in un titolo che non ne ha ("MON PERE" -> "Mon père", "PERCHE'" -> "Perché", "E' Vero" -> "È vero"): solo parole che senza accento
  // non esistono (wiki "Capitalization" §6)
  const ACCENTED = {
    it: 'perché poiché finché affinché benché così più giù già può cioè città libertà verità felicità realtà università gioventù virtù tribù caffè lunedì martedì mercoledì giovedì venerdì lassù laggiù quaggiù bontà serenità eternità oscurità immensità società identità umanità velocità elettricità',
    fr: 'père mère frère été rêve rêves rêver étoile étoiles école étrange étranger dernière première lumière lumières rivière prière forêt fête tête très après déjà voilà noël français française garçon garçons ça même mêmes être bientôt plutôt château âme âmes fenêtre hôpital théâtre musée désolé mélodie poésie mémoire vérité liberté beauté éternité réalité félicité soirée journée année années idée idées poupée fée écoute éclair écume époque état énergie électrique émotion désir désirs désert leçon façade',
    es: 'corazón canción detrás también aquí así jamás quizás después música niño niña niños niñas señor señora señorita mañana españa español sueño sueños día días más perdón ilusión pasión razón revolución estación habitación lección ningún algún según árbol ángel río lágrima lágrimas pájaro pájaros último última único única mágico mágica fantasía alegría energía melodía poesía teléfono años',
    pt: 'não coração canção você vocês ilusão paixão razão solidão irmão irmãos sertão verão chão mão mãos então amanhã manhã já também ninguém alguém além porém água águas céu música história memória lágrima último única mágico pássaro',
    de: 'für über mädchen könig königin träume glück nächte grün zurück münchen köln frühling während'
  };
  // le stesse parole senza accento -> con l'accento
  const PLAIN = Object.fromEntries(Object.entries(ACCENTED).map(([k, v]) => [k, new Map(v.split(' ').flatMap((w) => [[fold(w), w]].concat(k === 'de' ? [[w.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'), w]] : [])))]));

  function restoreAccents(str, lang) {
    let x = String(str || '');
    // la stessa maiuscola della fonte
    const like = (src, w) => (src.length > 1 && src === src.toUpperCase() ? w.toUpperCase() : /^\p{Lu}/u.test(src) ? w.charAt(0).toUpperCase() + w.slice(1) : w);
    // apostrofo al posto dell'accento; "un po'", "di'", "va'" restano
    if (lang === 'it' && !/(^|\s)'\p{L}/u.test(x)) {
      const ACUTE = /(?:ch|n|s|tr)e$/i, accent = (w) => { const v = { a: 'à', e: ACUTE.test(w) && w.length > 3 ? 'é' : 'è', i: 'ì', o: 'ò', u: 'ù' }[w.slice(-1).toLowerCase()]; return like(w, w.slice(0, -1).toLowerCase() + v); };
      x = x.replace(/(^|[^\p{L}'])((?:c|dov|com|cos|quant|qual|non c)')?(e)'(?=$|[^\p{L}'])/giu, (all, pre, el, e) => pre + (el || '') + (e === 'E' ? 'È' : 'è'))
        .replace(/(^|[^\p{L}'])(piu|giu|gia|puo|cio|eta|la|li|si|\p{L}{3,}[aeiou])'(?=$|[^\p{L}'])/giu, (all, pre, w) => pre + accent(w));
    }
    if (!PLAIN[lang] || /[à-öø-ÿœ]/i.test(x)) return x;
    // i nomi di luogo restano ("Rio de Janeiro")
    return x.split(PLACE_RE).map((p, i) => (i % 3 === 2 ? p : p.replace(/\p{L}+/gu, (w) => { const y = PLAIN[lang].get(w.toLowerCase()); return y ? like(w, y) : w; }))).join('');
  }

  function sentencePiece(p, isFirst, mode) {
    if (!/\p{L}/u.test(p) || isCode(p) || SMALL_DIGIT.test(p) || /^\p{Lu}(?:&\p{Lu})+$/u.test(p)) return p; // "Q&A"
    // articolo eliso: "L'Uomo" -> "L'uomo", "Dell'Amore" -> "Dell'amore"
    const el = p.match(/^(\p{L}{1,4}['’])(\p{L}.*)$/u);
    if (el) return (isFirst ? capFirst(el[1].toLowerCase(), 'lower') : el[1].toLowerCase()) + sentencePiece(el[2], false, mode);
    if (/^(\p{L}\.){2,}\p{L}?\.?$/u.test(p)) return mode === 'mixed' ? p : p.toUpperCase();      // R.E.M.
    if (DIGIT_WORD.test(p) && p === p.toUpperCase()) return p.toLowerCase();                      // "1ST" -> "1st"
    if (mode === 'mixed' && /\p{Lu}/u.test(p.replace(/^['’]+/, '').slice(1))) return p; // DJ, McCartney (non "'Ntussicatu")
    if (mode === 'mixed' && /^\p{Lu}\p{Ll}{0,3}\.$/u.test(p)) return p;                           // Op., Vol., St., Nr.
    if (mode !== 'mixed' && ACRONYMS_SAFE.has(p.toUpperCase())) return p.toUpperCase();
    if (mode === 'upper' && p.length >= 2 && (isRoman(p) || noVowels(p))) return p;                // II, IV, LSD
    if (keepInner && mode === 'mixed' && /^\p{Lu}\p{Ll}{2,}$/u.test(p)) return p;
    const low = p.toLowerCase();
    return isFirst ? capFirst(low, 'lower') : low;
  }

  // la fonte scrive già "La canzone di Zaira" (minuscole vere nei titoli): le maiuscole interne sono nomi propri e restano
  let keepInner = false;

  function sourceSentence() {
    let lowN = 0, upN = 0;
    [D.title].concat(D.tracks.map((t) => t.title)).filter(Boolean).forEach((t) => {
      const L = t.replace(/[^\p{L}]/gu, '');
      if (L === L.toUpperCase() || L === L.toLowerCase() || langHint(t).en) return;
      t.split(/\s*[-–—:?!()"“”\[\]\/]\s*/).forEach((seg) => seg.split(/\s+/).slice(1).forEach((w) => { const m = w.match(/^\p{L}{5,}$/u); if (m) { if (w === w.toLowerCase()) lowN++; else if (/^\p{Lu}\p{Ll}+$/u.test(w)) upN++; } }));
    });
    return lowN >= 3 && lowN / (lowN + upN) >= 0.7;
  }

  // nomi propri riconoscibili, per lingua: regioni, città, Stati, nomi di persona comuni; fuori le parole ambigue (Prato, Rosa, Marina, Pace…)
  const PROPER = {
    it: 'Abruzzo|Basilicata|Calabria|Campania|Emilia|Romagna|Emilia-Romagna|Friuli|Venezia Giulia|Friuli Venezia Giulia|Lazio|Liguria|Lombardia|Molise|Piemonte|Puglia|Sardegna|Sicilia|Toscana|Trentino|Alto Adige|Umbria|Valle d\'Aosta|Veneto|Salento|Irpinia|Cilento|Brianza|Maremma|Langhe|Barbagia|Gallura|Ciociaria|Lucania|Carnia|Italia|Europa|Africa|America|Asia|Oceania|Australia|Francia|Spagna|Germania|Inghilterra|Grecia|Turchia|Russia|Cina|Giappone|India|Brasile|Argentina|Messico|Cuba|Egitto|Marocco|Tunisia|Algeria|Libia|Albania|Portogallo|Svizzera|Austria|Belgio|Olanda|Irlanda|Scozia|Svezia|Norvegia|Finlandia|Danimarca|Islanda|Polonia|Ungheria|Romania|Bulgaria|Jugoslavia|Serbia|Croazia|Slovenia|Bosnia|Palestina|Israele|Libano|Siria|Iran|Iraq|Afghanistan|Vietnam|Corea|Cile|Bolivia|Venezuela|Colombia|Canada|Etiopia|Eritrea|Somalia|Nigeria|Senegal|Congo|Sudafrica|Kenya|Angola|Mozambico|Parigi|Londra|Berlino|Madrid|Lisbona|Vienna|Mosca|Atene|Praga|Varsavia|Budapest|Bruxelles|Amsterdam|Dublino|Stoccolma|Oslo|Copenaghen|Helsinki|Istanbul|Gerusalemme|Beirut|Damasco|Baghdad|Teheran|Cairo|Tunisi|Algeri|Pechino|Tokyo|Belgrado|Zagabria|Tirana|Bucarest|Kiev|Avana|Sarajevo|Abruzzi|Agrigento|Alessandria|Ancona|Aosta|Arezzo|Ascoli Piceno|Asti|Avellino|Bari|Barletta|Belluno|Benevento|Bergamo|Biella|Bologna|Bolzano|Brescia|Brindisi|Cagliari|Caltanissetta|Campobasso|Caserta|Catania|Catanzaro|Chieti|Como|Cosenza|Cremona|Crotone|Cuneo|Enna|Ferrara|Firenze|Foggia|Forlì|Frosinone|Genova|Gorizia|Grosseto|Imperia|Isernia|La Spezia|Lecce|Lecco|Livorno|Lucca|Macerata|Mantova|Matera|Messina|Milano|Modena|Monza|Napoli|Novara|Nuoro|Oristano|Padova|Palermo|Parma|Pavia|Perugia|Pesaro|Pescara|Piacenza|Pisa|Pistoia|Pordenone|Ragusa|Ravenna|Reggio Calabria|Reggio Emilia|Rieti|Rimini|Roma|Rovigo|Salerno|Sassari|Savona|Siena|Siracusa|Sondrio|Taranto|Teramo|Terni|Torino|Trapani|Trento|Treviso|Trieste|Udine|Varese|Venezia|Verbania|Vercelli|Verona|Vibo Valentia|Vicenza|Viterbo|Urbino|Cesena|Andria|Trani|Amalfi|Positano|Sorrento|Capri|Ischia|Procida|Lampedusa|Pantelleria|Taormina|Gela|Marsala|Caltagirone|Tevere|Arno|Adige|Piave|Etna|Vesuvio|Alpi|Appennini|Dolomiti|Dio|Gesù|Cristo|Madonna|Natale|Pasqua|Ferragosto|Giovanni|Giuseppe|Antonio|Mario|Luigi|Francesco|Angelo|Vincenzo|Pietro|Salvatore|Carlo|Franco|Domenico|Bruno|Paolo|Michele|Giorgio|Aldo|Sergio|Luciano|Roberto|Marco|Andrea|Stefano|Luca|Alessandro|Massimo|Davide|Matteo|Lorenzo|Nicola|Enrico|Alberto|Fabrizio|Claudio|Maurizio|Giacomo|Riccardo|Simone|Filippo|Emilio|Tommaso|Gianni|Peppino|Totò|Nino|Rocco|Gino|Pino|Beppe|Mimmo|Tonino|Carmine|Gennaro|Ciro|Raffaele|Gaetano|Pasquale|Sandro|Renato|Ugo|Guido|Dario|Fabio|Piero|Gigi|Lucio|Federico|Leonardo|Ettore|Achille|Umberto|Vittorio|Corrado|Arturo|Ernesto|Giuliano|Rino|Turi|Saro|Maria|Anna|Giuseppina|Angela|Giovanna|Teresa|Lucia|Carmela|Caterina|Francesca|Antonietta|Carla|Elena|Concetta|Rita|Franca|Paola|Laura|Giulia|Sara|Santa Chiara|Martina|Valentina|Silvia|Elisa|Federica|Alessandra|Barbara|Cristina|Monica|Daniela|Roberta|Patrizia|Simona|Emma|Sofia|Alice|Beatrice|Nina|Lina|Mimì|Marisa|Luisa|Graziella|Giorgia|Ornella|Gina|Lisa|Carmen|Rosalia|Agata|Assunta|Nannina|Marianna|Giulietta|Romeo|Pinocchio|Garibaldi|Mazzini|Dante|Petrarca|Leopardi|Manzoni|Giuseppe Verdi|Puccini|Rossini'.split('|'),
    it2: 'Marinella|Zaira|Mediterraneo|Adriatico|Tirreno|Trastevere|Testaccio|Garbatella|Lambrate|Quarto Oggiaro|Corvetto|Porta Romana|Porta Venezia|San Siro|Posillipo|Mergellina|Scampia|Forcella|Ballarò|Mondello|Sanremo|San Remo|Riccione|Viareggio|Versilia|Portofino|Cesenatico|Jesolo|Marghera|Mestre|Murano|Burano|Stromboli|Panarea|Favignana|Gargano|Aspromonte|Cefalù|Ortigia|Danubio|Nilo|Gange|Tamigi|Senna|Mercurio|Venere|Marte|Giove|Saturno|Urano|Nettuno|Plutone|Lago Maggiore|Lago di Garda|Lago di Como|Tanaro|Ticino|Isonzo|Buenos Aires|Nuova York|Barcellona|Siviglia|Marsiglia|Nizza|Ginevra|Zurigo|Amburgo|Edimburgo|Città del Messico|Rio|Hiroshima|Nagasaki|Marilena|Loredana|Mariù|Rosina|Teresina|Carolina|Eleonora|Ilaria|Irene|Michela|Ivana|Milena|Pamela|Samantha|Sabrina|Tatiana|Claudia|Flavia|Fulvia|Giuditta|Ofelia|Desdemona|Beatrice|Edoardo|Manuel|Samuele|Gabriele|Daniele|Emanuele|Raffaella|Gianna|Pippo|Ulisse|Penelope|Orfeo|Euridice|Icaro|Narciso|Assisi|Surriento|Porta Portese|Piazza Navona|Piazza Alimonda|Giovanna d\'Arco|Maria Maddalena|Ponzio Pilato|Dracula|Supramonte'.split('|'),
    fr: 'France|Paris|Marseille|Lyon|Toulouse|Nantes|Strasbourg|Montpellier|Bordeaux|Rennes|Toulon|Grenoble|Avignon|Nîmes|Biarritz|Brest|Saint-Tropez|Saint-Germain|Saint-Denis|Saint-Malo|Bretagne|Normandie|Provence|Alsace|Lorraine|Corse|Bourgogne|Auvergne|Camargue|Picardie|Montmartre|Montparnasse|Pigalle|Belleville|Ménilmontant|Barbès|Champs-Élysées|Notre-Dame|Garonne|Loire|Rhône|Rhin|Danube|Tamise|Eiffel|Vénus|Jupiter|Saturne|Neptune|Pluton|Méditerranée|Atlantique|Bruxelles|Belgique|Genève|Suisse|Québec|Montréal|Canada|Acadie|Louisiane|Europe|Afrique|Amérique|Asie|Océanie|Italie|Rome|Venise|Naples|Milan|Sicile|Espagne|Madrid|Barcelone|Séville|Andalousie|Portugal|Lisbonne|Angleterre|Londres|Irlande|Dublin|Écosse|Allemagne|Berlin|Autriche|Pologne|Varsovie|Russie|Moscou|Grèce|Athènes|Turquie|Istanbul|Égypte|Le Caire|Algérie|Alger|Tunisie|Tunis|Maroc|Casablanca|Marrakech|Tanger|Sénégal|Dakar|Abidjan|Bamako|Kinshasa|Congo|Cameroun|Haïti|Guadeloupe|Martinique|Tahiti|Japon|Tokyo|Pékin|Shanghai|Inde|Vietnam|Saïgon|Brésil|Argentine|Mexique|Cuba|La Havane|Jamaïque|Californie|Hollywood|Broadway|Manhattan|Harlem|Chicago|Dieu|Jésus|Christ|Noël|Pâques|Marie|Jean|Paul|Jacques|Michel|Philippe|Nicolas|François|Françoise|Claude|Louis|Louise|Henri|Charles|Georges|Émile|Antoine|Julien|Julie|Juliette|Sophie|Camille|Isabelle|Catherine|Hélène|Nathalie|Sylvie|Monique|Brigitte|Valérie|Véronique|Céline|Mathilde|Madeleine|Manon|Lola|Lucie|Alice|Emma|Léa|Chloé|Élise|Anne|Jeanne|Suzanne|Thérèse|Gabrielle|Joséphine|Alexandre|Laurent|Marcel|Marcelle|Fernande|Germaine|Yvonne|Napoléon|Verlaine|Rimbaud|Baudelaire'.split('|'),
    es: 'España|Madrid|Barcelona|Sevilla|Granada|Valencia|Málaga|Cádiz|Córdoba|Bilbao|Zaragoza|Toledo|Salamanca|Galicia|Asturias|Andalucía|Cataluña|Euskadi|Navarra|Aragón|Canarias|Mallorca|Ibiza|Tenerife|Triana|Sacromonte|México|Guadalajara|Veracruz|Jalisco|Michoacán|Oaxaca|Tijuana|Acapulco|Monterrey|Chihuahua|Sinaloa|Durango|Zacatecas|Puebla|Yucatán|Chiapas|Tepito|Cuba|La Habana|Matanzas|Puerto Rico|San Juan|Santo Domingo|Santiago|Colombia|Bogotá|Medellín|Cali|Cartagena|Barranquilla|Venezuela|Caracas|Maracaibo|Argentina|Tucumán|Mendoza|Patagonia|Chile|Valparaíso|Perú|Cusco|Ayacucho|Bolivia|Ecuador|Guayaquil|Paraguay|Asunción|Uruguay|Montevideo|Panamá|Costa Rica|Nicaragua|Managua|Honduras|El Salvador|Guatemala|América|Europa|África|Asia|Latinoamérica|Brasil|Francia|París|Italia|Roma|Londres|Inglaterra|Alemania|Berlín|Portugal|Lisboa|Rusia|Moscú|Japón|Tokio|Marruecos|Tánger|Egipto|Jerusalén|Israel|Palestina|Amazonas|Orinoco|Guadalquivir|Ebro|Danubio|Nilo|Venus|Marte|Júpiter|Saturno|Urano|Neptuno|Plutón|Los Andes|Mediterráneo|El Caribe|Dios|Jesús|Cristo|Jesucristo|Navidad|María|José|Juan|Pedro|Pablo|Luis|Carlos|Miguel|Manuel|Antonio|Francisco|Fernando|Rafael|Javier|Jorge|Alejandro|Diego|Andrés|Ramón|Enrique|Ricardo|Roberto|Eduardo|Alberto|Tomás|Joaquín|Sergio|Raúl|Pancho|Carmen|Lola|Ana|Isabel|Teresa|Elena|Lucía|Sofía|Carolina|Cristina|Marta|Laura|Patricia|Gabriela|Adela|Adelita|Magdalena|Guadalupe|Juana|Rosita|Macarena|Catalina|Mariana|Valentina|Camila|Julia|Bárbara|Zapata|Che Guevara|Quijote|Pachamama'.split('|'),
    pt: 'Brasil|Belém|Portugal|Lisboa|Coimbra|Braga|Alfama|Algarve|Alentejo|Açores|Tejo|Douro|Mondego|Danúbio|Nilo|Vênus|Vénus|Marte|Júpiter|Saturno|Netuno|Plutão|Rio de Janeiro|Bahia|São Paulo|Ipanema|Copacabana|Leblon|Portela|Pernambuco|Recife|Olinda|Ceará|Maranhão|Piauí|Paraíba|Amazonas|Amazônia|Pará|Minas Gerais|Belo Horizonte|Brasília|Goiás|Paraná|Santa Catarina|Porto Alegre|Rio Grande do Sul|São Francisco|Angola|Luanda|Benguela|Moçambique|Maputo|Cabo Verde|Mindelo|Guiné|África|Europa|América|Ásia|França|Paris|Itália|Roma|Espanha|Madrid|Inglaterra|Londres|Alemanha|Berlim|Rússia|Japão|Tóquio|Índia|Argentina|Cuba|Deus|Jesus|Cristo|Iemanjá|Oxum|Ogum|Xangô|Oxalá|Oxóssi|Iansã|Maria|João|José|Antônio|António|Pedro|Paulo|Carlos|Luiz|Luís|Francisco|Chico|Manuel|Miguel|Fernando|Ricardo|Roberto|Eduardo|Rafael|Tiago|Joana|Ana|Isabel|Teresa|Helena|Luíza|Carolina|Gabriela|Januária|Iracema|Conceição|Severina|Bárbara|Jorge|Zumbi'.split('|'),
    nl: 'Nederland|Holland|Amsterdam|Rotterdam|Den Haag|Scheveningen|Utrecht|Eindhoven|Groningen|Maastricht|Nijmegen|Arnhem|Haarlem|Delft|Breda|Tilburg|Brabant|Limburg|Friesland|Zeeland|Texel|Maas|Waal|Rijn|Schelde|Donau|Venus|Mars|Jupiter|Saturnus|België|Vlaanderen|Antwerpen|Brussel|Gent|Brugge|Leuven|Oostende|Duitsland|Berlijn|Parijs|Frankrijk|Londen|Engeland|Spanje|Italië|Rome|Europa|Afrika|Amerika|Azië|Rusland|Moskou|Suriname|Paramaribo|Curaçao|Aruba|Indonesië|Jezus|Sinterklaas|Kerstmis|Johanna|Annie|Willem|Hendrik|Maria|Marie|Pieter'.split('|'),
    de: 'Wiener|Berliner|Hamburger|Münchner|Kölner|Frankfurter|Leipziger|Dresdner|Pariser|Londoner|Schweizer|Deutschland|Berlin|Hamburg|München|Köln|Frankfurt|Leipzig|Dresden|Düsseldorf|Stuttgart|Kreuzberg|Österreich|Wien|Salzburg|Schweiz|Zürich|Basel|Europa|Afrika|Amerika|Asien|Italien|Rom|Venedig|Spanien|Frankreich|Paris|London|England|Russland|Moskau|Prag|Tokio|Japan|China|Gott|Jesus|Weihnachten|Maria|Anna|Peter|Hans|Lili Marleen'.split('|'),
    other: 'København|Danmark|Norge|Bergen|Sverige|Stockholm|Göteborg|Malmö|Suomi|Helsinki|Ísland|Reykjavík|Polska|Warszawa|Kraków|Gdańsk|Wisła|Česko|Praha|Brno|Vltava|Slovensko|Bratislava|Dunaj|Magyarország|Duna|România|București|Hrvatska|Zagreb|Srbija|Beograd|Bosna|Slovenija|Ljubljana|Catalunya|València|Mallorca|Euskal Herria|Euskadi|Bilbo|Donostia|Éire|Éireann|Alba|Eesti|Tallinn|Latvija|Rīga|Lietuva|Vilnius|Shqipëria|Kosova|Tirana|Cymru|Caerdydd|Jesus|Jezus|Kristus|Europa'.split('|'),
    all: 'Café del Mar|Cafe del Mar|Tour de France|Cirque du Soleil|Santa Claus|Big Bang|Rolls Royce|Taj Mahal|New York|Los Angeles|San Francisco|San Diego|Santa Monica|Santa Fe|Buenos Aires|Rio de Janeiro|Hong Kong|Tel Aviv|Las Vegas|New Orleans|Berlin|Tokyo|Istanbul|Madrid|Barcelona|Amsterdam|Chicago|Detroit|Memphis|Manhattan|Brooklyn|Harlem|Hollywood|Broadway|California|Texas|Miami|Boston|Philadelphia|Kingston|Jamaica|Cuba|Casablanca|Marrakech|Dakar|Congo|Angola|Vietnam|Shanghai|Bangkok|Ibiza|Kinshasa|Lagos|Kyoto|Osaka|Hiroshima|Nagasaki|Sarajevo|Budapest|Bahia|Copacabana|Ipanema|Caracas|Bogotá|Montevideo|Babylon|Zanzibar|Leonardo da Vinci|Da Vinci|Vasco da Gama|Cristoforo Colombo|Dante Alighieri|Giordano Bruno|Galileo Galilei|Marco Polo|Giulio Cesare|Joan Miró|Che Guevara|Fidel Castro|Ho Chi Minh|Nelson Mandela|Martin Luther King|Malcolm X|Rosa Parks|Rosa Luxemburg|Frida Kahlo|Salvador Dalí|Pablo Picasso|Pablo Neruda|Andy Warhol|Marilyn Monroe|James Dean|Marlon Brando|Brigitte Bardot|Greta Garbo|Charlie Chaplin|Bruce Lee|Lana Del Rey|Benicio del Toro|Guillermo del Toro|Vanessa del Rio|Simon Le Bon|Pepe Le Pew|Jake La Motta|Danny La Rue|Kim Il Sung|Kim Jong Il|Elvis Presley|Jimi Hendrix|John Lennon|Bob Dylan|Bob Marley|Johnny Cash|Frank Sinatra|Kurt Cobain|David Bowie|Lou Reed|Jim Morrison|Janis Joplin|Miles Davis|John Coltrane|Charlie Parker|Billie Holiday|Chet Baker|Kim Wilde|Jack Kerouac|Arthur Rimbaud|King Kong|Peter Pan|Robin Hood|Sherlock Holmes|Don Giovanni|Don Chisciotte|Don Quijote|Mona Lisa|Coca Cola|Coca-Cola|Rolls-Royce|Ford Mustang|Alfa Romeo|Los Feliz|Sand Creek|Paris|London|Roma|Milano|Napoli|Venezia|Firenze|Torino|Palermo|Bologna|Genova|Bari|Europa|America|Africa|Mexico|Maria|Lola'.split('|')
  };

  // nomi di più parole, uguali in tutte le lingue: non dicono la lingua del titolo e tengono la loro grafia anche in inglese ("Café del Mar")
  const PLACES = new Map(PROPER.all.filter((n) => n.includes(' ')).map((n) => [n.toLowerCase(), n]));
  const PLACE_RE = new RegExp('(^|[^\\p{L}])(' + [...PLACES.keys()].map(escRe).join('|') + ')(?=$|[^\\p{L}])', 'giu');
  // locuzioni straniere dei dizionari inglesi: in un disco in inglese seguono le regole inglesi, coi loro articoli e preposizioni minuscoli (wiki
  // "Capitalization" §3.8)
  const LOANS = ("C'est la Vie|C'est la Guerre|Ménage à Trois|Crème de la Crème|Crème de Menthe|Crème Brûlée|Crème Fraîche|Vis-à-Vis|Tête-à-Tête|Pièce de Résistance|Raison d'Être|Joie de Vivre|Esprit de Corps|Fin de Siècle|Savoir Faire|Objet d'Art|Roman à Clef|" +
    "Trompe l'Oeil|Pas de Deux|Cul-de-Sac|Laissez-Faire|Prêt-à-Porter|Bête Noire|Folie à Deux|Au Revoir|Je Ne Sais Quoi|Coup d'État|Coup de Grâce|Coup de Théâtre|Eau de Cologne|Eau de Parfum|Eau de Toilette|Eau de Vie|Hors de Combat|Hors d'Oeuvre|Mal de Mer|" +
    "Nom de Plume|Nom de Guerre|Mise en Scène|Pied-à-Terre|Tout le Monde|Entre Nous|À la Carte|À la Mode|Cherchez la Femme|Cinéma Vérité|Comme Ci, Comme Ça|Comme il Faut|Fleur-de-Lis|Fleur de Lys|Fleur de Sel|Mot Juste|La Petite Mort|Petite Mort|Tour de Force|Cri de Coeur|" +
    "Café au Lait|Soup du Jour|Plat du Jour|Vol-au-Vent|S'il Vous Plaît|Vive la Différence|Chacun à Son Goût|La Dolce Vita|Dolce Vita|Dolce Far Niente|Prima Donna|Cosa Nostra|Commedia dell'Arte|Sotto Voce|Da Capo|Poco a Poco|Con Amore|Tutti Frutti|Mamma Mia|" +
    "Que Será, Será|Que Será Será|Hasta la Vista|Hasta Luego|Hasta Mañana|Mano a Mano|Vaya con Dios|El Niño|La Niña|Cinco de Mayo|Día de los Muertos|Sturm und Drang|Et Tu, Brute|Et Tu Brute|Sine Qua Non").split('|');
  const loanKey = (x) => fold(x).replace(/[-,]/g, ' ').replace(/\s+/g, ' ').trim(), LOAN_MAP = new Map(LOANS.map((x) => [loanKey(x), x]));
  // con o senza accenti e trattini
  const LOAN_RE = new RegExp("(?<![\\p{L}'])(?:" + LOANS.map((x) => [...x.toLowerCase()].map((c) => (/[\s-]/.test(c) ? '[\\s-]' : fold(c) !== c ? '[' + c + fold(c) + ']' : escRe(c))).join('')).join('|') + ")(?![\\p{L}'])", 'giu');
  const asLoan = (x) => { const as = LOAN_MAP.get(loanKey(x)); return as && as.length === x.length ? [...x].map((c, i) => (/\p{Lu}/u.test(as[i]) ? c.toUpperCase() : c.toLowerCase())).join('') : x; };
  const isLoan = (x) => LOAN_MAP.has(loanKey(String(x || '').replace(/\s*[(\[][^()\[\]]*[)\]]\s*$/, '').replace(/\s-\s[^()\[\]-]*$/, (y) => (VERSION_TAIL.test(y) ? '' : y)).replace(/[.!?…]+$/, '')));
  const ENGLISH_COUNTRY = /\b(?:US|USA|UK|United States|United Kingdom|England|Scotland|Wales|Ireland|Australia|New Zealand)\b/;
  // il disco è in inglese? Se non lo dicono gli altri titoli, lo dice il paese
  const inEnglish = (C) => { const other = C.proof.filter((x) => !isLoan(x.t) && x.l !== 'unknown'); return other.length ? C.lang === 'en' || other.every((x) => x.l === 'en') : ENGLISH_COUNTRY.test(D.country); };
  // "Coup de Grace", "Crème de Banane" in un titolo inglese
  const LOAN_DE = /(?<!\p{L})(coup|tour|cr[eè]me|joie|raison|pas|fleur|nom|caf[eé]|cri|eau|esprit|objet|fin|bal|cordon)( De(?: La)?)(?= )/giu;
  const PROPER_RE = {};

  function properNouns(text, lang) {
    // elenco della lingua del titolo, o del paese del disco per i titoli "non inglesi"
    const key = PROPER[lang] && lang !== 'all' ? lang : (['tr', 'id', 'tl', 'ru'].includes(lang) ? 'all' : (countryLangs()[0] || 'all'));
    if (!PROPER_RE[key]) {
      const list = key === 'all' ? PROPER.all : PROPER[key].concat(key === 'it' ? PROPER.it2 : [], PROPER.all), map = new Map(list.map((n) => [n.toLowerCase(), n]));
      // anche scritti senza accento ("Medellin" -> "Medellín"), se non sono altre parole ("Pará", "para"); se è un nome di un'altra lingua resta così
      // ("Maria")
      const names = new Map(Object.values(PROPER).flat().map((n) => [n.toLowerCase(), n]));
      list.forEach((n) => { const plain = fold(n); if (!map.has(plain) && !langsOf(plain).length) map.set(plain, names.get(plain) || n); });
      PROPER_RE[key] = { re: new RegExp('(^|[^\\p{L}])(' + [...map.keys()].sort((a, b) => b.length - a.length).map(escRe).join('|') + ')(?=$|[^\\p{L}])', 'giu'), map };
    }
    const P = PROPER_RE[key];
    text = text.replace(P.re, (all, pre, name) => pre + (P.map.get(name.toLowerCase()) || name));
    // santi: "santa chiara", "santa maría", "são joão" quando il nome è riconosciuto; "saint-jean"
    const saint = { it: /(^|[^\p{L}])(san|santa|santo|santi|sant['’])(\s*)(?=\p{Lu})/gu, es: /(^|[^\p{L}])(san|santa|santo)(\s+)(?=\p{Lu})/gu, pt: /(^|[^\p{L}])(são|santa|santo)(\s+)(?=\p{Lu})/gu }[key];
    if (saint) text = text.replace(saint, (all, pre, s, sp) => pre + s.charAt(0).toUpperCase() + s.slice(1) + sp);
    // e i fiumi col nome di una parola comune: "il Po", "la Seine"
    if (key === 'fr') text = text.replace(/(^|[^\p{L}])(sainte?)([\s-]+)(\p{L})/gu, (all, pre, s, sp, c) => (sp === '-' || /\p{Lu}/u.test(c) ? pre + s.charAt(0).toUpperCase() + s.slice(1) + sp + c.toUpperCase() : all)).replace(/(^|\s)(la|en) seine(?=$|[^\p{L}])/giu, '$1$2 Seine')
      .replace(/(^|\s)(ste?)(\.?\s+)(\p{L})/giu, (all, pre, s, sp, c) => pre + s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() + sp + c.toUpperCase()); // "St Sébastien"
    if (key === 'it') text = text.replace(/(^|\s)(il|del|dal|sul|nel|al) po(?=$|[^\p{L}'’])/giu, '$1$2 Po');
    return text;
  }

  // tedesco (wiki "Non-English capitalization" §5.5): maiuscola alla prima parola di ogni sezione e ai sostantivi riconoscibili (dopo articoli,
  // possessivi, "'s", aggettivi in -isch; suffissi -ung, -heit…); il resto come sulla fonte
  const DE_ART = new Set("der die das den dem des ein eine einen einem einer eines mein meine meinen meinem meiner dein deine deinen deinem sein seine seinen seinem ihr ihre ihren ihrem unser unsere unseren euer eure kein keine keinen keinem jeder jede jedes jeden dieser diese dieses diesen alle zum zur im am vom beim ins de dat en up'n".split(' '));
  const DE_NOUN = /\p{L}{2,}(ung|heit|keit|schaft|tion|tät|nis|tum|ling|lein|ismus)(en|e|s|se)?$/u;

  // parole tedesche che non sono sostantivi: su una fonte con ogni parola maiuscola si abbassano solo queste, le altre restano
  const DE_SMALL = new Set("und oder aber doch nicht ist sind war waren bin bist hat habe haben hast hatte wird werden wurde kann kannst können muss musst müssen will willst wollen soll sollst sollen darf mag möchte ich du er sie es wir ihr mich dich sich uns euch mir dir ihm ihnen wer was wie wo wann warum wenn weil dass daß ob als nach auf aus bei mit von vor zu zwischen über unter durch für gegen ohne um bis seit hinter neben an ab hier da dort dann nun jetzt immer nie nur noch schon sehr so auch mehr heute gestern wieder danach davor allein zusammen gibt geht gehen kommt komm kommen lass lasst sag sagt mach macht machen steht stehen lebt liebt tanzt weiß bleibt bleib läßt lässt laß 'ne 'n 's 'nen 'nem 'ner in man ja nein denn also etwas nichts alles viel viele wenig statt trotz wegen sowie bevor nachdem damit sondern hin her mal zurück weiter vorbei dazu darum wohin woher wieso weshalb seid wäre wär würde könnte hätte sei tut tun beide jemand niemand einmal niemals manchmal vielleicht fast ganz genau zwei drei vier fünf sechs sieben acht neun zehn elf zwölf hundert tausend gib nimm hör schau bring lauf brauch braucht dreht klingt kennt kennst liebst sieht fliegt läuft fällt schläft weint lacht singt spielt träumt brennt stirbt wartet ihn selbst einfach gerade endlich wirklich plötzlich später besser sogar trotzdem deshalb natürlich bald kaum beinahe völlig ziemlich oben unten draußen drinnen hinaus hinein heraus herein hinauf herauf davon irgendwann irgendwie irgendwas irgendwer bitte danke leider bricht daran dabei dafür dagegen damals überall irgendwo unterwegs".split(' '));

  // aggettivi comuni: minuscoli davanti al sostantivo ("zwei kleine Italiener") e come predicato ("so schnell", "ist einsam")
  const DE_ADJS = 'schön|blau|rot|grün|gelb|schwarz|weiß|grau|golden|silbern|bunt|alt|neu|jung|klein|groß|lang|kurz|dunkl|dunkel|hell|tief|hoh|hoch|still|leis|leise|laut|kalt|warm|heiß|leer|voll|letzt|erst|zweit|dritt|ganz|gut|best|böse|wild|frei|fern|ewig|süß|bitter|traurig|einsam|verloren|vergessen|verboten|deutsch|heilig|lieb|arm|reich|tot|toll|zart|leicht|schwer|weit|schnell|langsam|müde|allein|verkehrt';
  const DE_ADJ = new RegExp('^(?:' + DE_ADJS + ')(?:e|en|er|es|em)$'), DE_BARE = new RegExp('^(?:' + DE_ADJS + ')$');
  const DE_PRED = /^(?:ist|sind|war|waren|bin|bist|seid|sei|wird|werden|wurde|bleib|bleibt|macht|mach|so|zu|sehr|nur|wie|nicht|noch|immer|nie|schon|wieder|mehr|viel|ganz|mich|dich|sich|uns|euch)$/;
  const DE_SUBJ = /^(?:ich|du|er|es|sie|wir|ihr|man)$/, DE_PREP = /^(?:in|auf|aus|mit|von|vor|für|gegen|ohne|um|nach|bei|durch|über|unter|zwischen|hinter|neben|an)$/;
  const DE_MODAL = /(?:^|\s)(?:darf|darfst|dürfen|kann|kannst|können|will|willst|wollen|woll'n|muss|muß|musst|mußt|müssen|soll|sollst|sollen|möchte|möcht'?|wird|wirst|werden|würde|lass|laß|lasst|laßt|lässt|läßt)(?=\s)/i;

  // sostantivi comuni, anche quando la fonte li scrive minuscoli
  const DE_NOUNS = new Set('lied lieder musik himmel sonne mond stern sterne feuer wasser straße stadt haus häuser tür fenster herz auge augen träume traum tod krieg frieden freiheit welt zeit nacht nächte tag tage wald meer berg wind regen schnee eis licht schatten mann frau kind kinder mutter vater bruder schwester könig königin engel teufel gott seele blut hand hände kopf mund wort worte stimme klang ton maschine auto zug bahn autobahn garten blume blumen baum bäume vogel vögel hund katze sommer winter frühling herbst morgenrot abend heimat'.split(' '));
  // sostantivi in -e: dopo un articolo sembrerebbero aggettivi ("Nur die Liebe lässt uns leben")
  const DE_E_NOUNS = new Set('liebe erde brücke stunde reise seele stimme sprache farbe blume rose träne küste wüste wolke wolken flamme flammen lampe kirche schule küche katze schlange hölle höhle quelle welle wellen kälte wärme freude trauer rache ruhe ehre lüge frage sache leute menschen herzen füße beine jahre stunden minuten straßen sterne tränen rosen farben ende'.split(' '));

  function capGerman(str, names) {
    const src = str || '';
    const words = src.split(/\s+/).filter((w) => /^[^\p{L}'’]*\p{L}[\p{L}'’]/u.test(w)); // non "'ne"
    const letters = src.replace(/[^\p{L}]/gu, ''), small = (w) => { const x = w.replace(/[^\p{L}']/gu, '').toLowerCase(); return DE_SMALL.has(x) || DE_ART.has(x); };
    // fonte tutta maiuscola/minuscola o con ogni parola maiuscola ("Es Ist Ein Schnee Gefallen"): si riparte dal minuscolo
    const titled = words.every((w) => /^[^\p{L}]*\p{Lu}/u.test(w)) && (words.length > 2 || (words.length === 2 && small(words[1])));
    const reset = letters === letters.toUpperCase() || titled;
    const parts = src.split(SECTIONS);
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
        // "Das Beste Von DAF": sigla scritta apposta
        if (titled && letters !== letters.toUpperCase() && /^\P{L}*\p{Lu}{2,}\P{L}*$/u.test(w)) return w;
        if (reset && !/^(\p{L}\.){2,}/u.test(w) && !ACRONYMS_SAFE.has(w.toUpperCase()) && !(letters === letters.toUpperCase() && noVowels(w))) w = w.toLowerCase();
        if (j === 0) return up1(w);
        const pv = bare(ws[j - 1]), nx = bare(ws[j + 1]);
        const b = bare(k);
        if (DE_ART.has(b)) return w;
        if (titled) {
          // participio: "ist ... gefallen", "nur geträumt", "völlig losgelöst"
          const part = (x) => (/^ge\p{L}{3,}(?:t|en)$/u.test(x) && /(?:^|\s)(?:ist|sind|war|waren|bin|bist|hat|habe|haben|hast|wird|wurde)(?=\s)/i.test(seg)) ||
            (/^(?:los|ab|an|auf|aus|ein|mit|nach|vor|zu|weg|hin|her|um|durch|zurück)?ge\p{L}{3,}t$/u.test(x) && !/(?:gebot|geburt|gesicht|gedicht|gewicht|gericht|geschäft|gebiet|gemüt|gerät|gewalt|gestalt|gehalt|gegenwart)$/.test(x));
          const before = nx && !DE_ART.has(nx) && !DE_SMALL.has(nx) && !(part(nx) && k === ws[ws.length - 2]), noun = DE_NOUNS.has(b) || DE_E_NOUNS.has(b) || DE_NOUN.test(b);
          if (DE_ART.has(pv) && !nx && /^(?:zurück|nein|ja|nichts|morgen|warum)$/.test(b)) return up1(w); // "Kein Zurück"
          if (DE_SMALL.has(b) || /\p{L}{2}'n$/u.test(b)) return w; // "geh'n"
          // aggettivo: "eine kleine Nachtmusik", "zwei kleine Italiener", "so schnell"
          if (!noun && before && (DE_ADJ.test(b) || (DE_ART.has(pv) && /(?:e|en|er|es|em)$/.test(b)))) return w;
          if (DE_BARE.test(b) && (DE_PRED.test(pv) || (!nx && !DE_ART.has(pv) && !DE_PREP.test(pv) && !DE_ADJ.test(pv) && pv !== 'und'))) return w;
          // verbo: dopo o prima del soggetto, davanti a "sich", participio o infinito in fondo ("Einmal sehen wir uns wieder", "Die Welt dreht sich",
          // "Dieser Traum darf niemals sterben")
          if (DE_SUBJ.test(pv) || (!nx && (part(b) || /iert$/.test(b)))) return w;
          if (!noun && !DE_ART.has(pv) && !/[,;:.!?)]$/.test(t) && (DE_SUBJ.test(nx) || (nx === 'sich' && !DE_SMALL.has(pv)))) return w;
          if (!noun && !nx && /(?:en|ern|eln)$/.test(b) && !DE_ART.has(pv) && !DE_ADJ.test(pv) && !DE_PREP.test(pv) && (DE_MODAL.test(seg) || (pv === 'zu' && !/^(?:boden|zeiten|weihnachten|ostern|pfingsten|gunsten)$/.test(b)))) return w;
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
    return keepNames(text, src, names);
  }

  // gruppi con un nome non inglese ("Le Mystère Des Voix Bulgares", "Gatto Ciliegia Contro Il Grande Freddo"): articoli, preposizioni e congiunzioni
  // minuscoli in mezzo (wiki "Non-English capitalization" §1); non i cognomi ("Lana Del Rey")
  const PARTICLE = /^(?:y|e|et|und|de|del|di|da|do|dos|das|des|du|dei|degli|delle|della|dello|al|aux|au|la|le|les|los|las|el|il|lo|i|gli|der|die|den|van|von|ter|ten|zu|contro|contra|contre|gegen)$/i;

  function lowerParticles(name) {
    const w = name.split(' ');
    if (w.length < 3 || !(/^(?:le|la|les|los|las|el|il|i|gli|os|die|der|das|het) /i.test(name) || / (?:des|aux|los|las|les|dei|degli|delle|y (?:sus?|los|las|el|la)|contro (?:il|la|i|gli|le)|contra (?:el|la|los)) /i.test(name))) return name;
    return w.map((x, i) => (i && i < w.length - 1 && PARTICLE.test(x) ? x.toLowerCase() : x)).join(' ');
  }

  // nomi di artisti in caratteri latini: regole inglesi (wiki §1, §3.5), tranne le grafie volute (tutto minuscolo, tutto maiuscolo, camelCase); "The"
  // resta maiuscolo dentro un nome
  function capName(name) {
    const n = String(name || '');
    if (!/\p{L}/u.test(n) || /\[Artist\d+/i.test(n) || /(?!\p{Script=Latin})\p{L}/u.test(n)) return n;
    const L = n.replace(/[^\p{L}]/gu, '');
    if (L === L.toLowerCase() || L === L.toUpperCase()) return n;
    const out = lowerParticles(capEN(n, []).text).split(/(\s+)/);
    const src = n.split(/(\s+)/);
    // "The" maiuscolo solo a inizio nome o dopo "and"/"&" ("Nick Cave and The Bad Seeds", non "Sounds of The Suburbs")
    return out.map((w, i) => (src[i] === 'The' && (i === 0 || /^(and|&|und|et|y)$|,$/i.test(src[i - 2] || '')) ? 'The' : /^['’]?N['’]?$/.test(src[i] || '') || (i && src[i] === 'x') || (i && PARTICLE.test(src[i] || '') && src[i] === src[i].toLowerCase()) ? src[i] : w)).join(''); // "Guns N' Roses", "Kim x Bob", "Paul van Dyk"
  }

  // nomi della release dentro un titolo, con la loro grafia ("The Best of The Temptations", "deadmau5"); un nome di una parola sola può essere anche
  // una parola comune ("Luna", "MOOD", "night"): allora vale solo se è tutto il titolo, o dove la fonte lo scrive in maiuscolo apposta
  const nameRules = new Map();

  function nameRule(name) {
    if (!nameRules.has(name)) {
      const word = /^\p{L}+$/u.test(name), caps = word && name === name.toUpperCase() && name !== name.toLowerCase();
      const when = !word ? 'always' : isWord(name.toLowerCase()) ? (caps ? 'caps' : 'whole') : caps && name.length > 3 && /[AEIOUY]/i.test(name) ? 'written' : 'always';
      nameRules.set(name, { when, re: new RegExp('(^|[^\\p{L}])(' + escRe(name) + ')(?=$|[^\\p{L}])', 'giu'), exact: new RegExp('(^|[^\\p{L}])' + escRe(name) + '(?=$|[^\\p{L}])', 'u'), shown: capName(name) });
    }
    return nameRules.get(name);
  }

  function keepNames(text, src, names) {
    const low = text.toLowerCase();
    (names || []).forEach((name) => {
      if (!name || name.length < 3 || isVarious(name) || !low.includes(name.toLowerCase())) return;
      const R = nameRule(name);
      const ok = R.when === 'always' || src.trim().toLowerCase() === name.toLowerCase() || (R.when !== 'whole' && R.exact.test(src) && (R.when === 'written' || /\p{Ll}/u.test(src)));
      if (ok) text = text.replace(R.re, (all, pre) => pre + R.shown);
    });
    return text;
  }

  // =====================================================================
  // 12. LINGUA DEI TITOLI
  // =====================================================================
  // lingua stimata dall'insieme di titolo + tracce (parole frequenti di ogni lingua)
  const LANG_WORDS = {
    en: 'the a and of you your my me i in on to is it its love be all for with this that we are not what when dont cant am night day time from at by an so up out down baby girl heart man world one get go got just like let make never now oh way will been was were have has do yes into over as no he she they our his her but or if off only more how why who there here back again keep eyes long see gonna wanna gotta die everybody everybodys nobody somebody feel need want know say take give tell think look find good new old little big life home light dream lost mind free away high run dance music sky blue black fire two three four five six seven eight nine ten intro outro interlude reprise part theme song extra radio edit mix version',
    it: 'il lo la le gli i di del della dello dei delle degli che e è non per una un uno con ma mi ti si sei sono nel nella al alla ai come cosa quando tu io noi mio mia tuo tua ancora notte cuore vita sempre più perché se questa questo in chi nei hai fra fare ora dire viene altre vedere deve fosse fu alle da su ci vi mie tue nostre vostro vostra dallo sullo sugli quelle',
    es: 'el los las del de que y en un una por con para mi tu te no es amor corazón noche vida como pero más sin yo soy eres está la lo su al se le les ser nos ni cada ya estar será poder haber tanto nombre sola dos tres aguas',
    fr: 'le les des du de et est un une pour avec dans sur je tu il nous vous mon ma mes ton ta pas qui que au aux amour nuit cest jai ne la à en ce qu se te ses va encore là sous aller chose dire ai ou tes nos vos par quel quelle quelles soleil mer dix',
    de: 'der die das und ist ich du nicht ein eine mit von zu im am auf für dem den wir sie es liebe nacht auch in wie bei mir dir uns vor werden waren macht sag sagt niemand beide',
    pt: 'o os as do da dos das que e um uma não em no na com por para meu minha você amor coração eu de é se te como mais ao ser tem são à vai este nem cada lá antes sabe estava deve estar todas será ti sobre entre ou esta sol vida negro dois posso ai',
    nl: 'de het een en van ik je niet op met voor zijn wat jij mijn in is te nu hier hun echt heel mee staat hele worden werden mag anders noch viel macht waren beide',
    tr: 've ile bir bu ne için gibi çok sen ben benim senin seni beni aşk gece gün yok var mı mi değil ki ya ama gel git iyi kötü sevgili yar yarim güzel gönül dünya sevda kız olmaz',
    id: 'yang dan di ke dari aku kau kamu cinta untuk dengan tak tidak ini itu ada kita hati malam',
    tl: 'ang ng sa mga ko mo ikaw ako kita hindi pag-ibig mahal puso gabi'
  };

  // altre parole comuni nei titoli: con poche tracce bastano a capire la lingua, titolo per titolo
  const MORE_WORDS = {
    de: 'klein kleine kleiner kleines licht hier morgen dag war sein mein dein himmel sonne mond sterne feuer wasser straße stadt haus tür fenster herz augen träume traum leben tod krieg frieden freiheit welt zeit lied tanz tanzen musik nach reise danach wieder immer nie alles nichts jetzt heute gestern ' +
      'noch nur doch viel einfach selbst hab jahr ihn jahren seiner diesem wurden dort gerade neue erst ersten ihrer lassen sollte wirklich wohl kommen bitte sehen während bereits uhr wegen besser gemacht danke konnte neuen etwa ' +
      'natürlich gute finden geben werde gleich teil allem eigentlich richtig tun arbeit erste jedoch grossen liegt welche wissen einige gab sicher frauen darauf hatten letzten schön sogar vielen zwar allerdings schnell später ' +
      'wollte ganze seite spiel weitere heisst sagte fragen gehört platz besonders geschichte nehmen darüber deren gesagt guten sonst bekommen gesehen spielen weniger sollten arbeiten eigenen möglich weit deshalb eben gewesen ' +
      'glaube ausserdem findet ganzen musste unternehmen woche würden besten bleiben daher beispiel genug dessen halten kleinen solche zeigt überhaupt essen ebenfalls eher alten erhalten junge lieber sofort zweiten bringen deutlich ' +
      'männer nächsten unserer endlich gefunden schwer wichtig zeigen gesellschaft hoch letzte anfang gegenüber oben rund strasse bekannt bisher eltern hätten wochen denke meisten schreiben treffen trotzdem geh sterben sprach ' +
      'wunder kaputt wahre verliebt',
    en: 'come fine boat nights lights dark darkness white green golden silver deep river rain storm thunder ice snow sun moon star stars earth dreams dreaming dreamer sleep morning evening midnight sunrise sunset summer spring autumn road street city town house room door window wall bridge train drive driving ride riding running walk walking dancing dancer songs sound sounds rhythm groove beats soul body hands eye face head blood bone skin kiss touch feeling feelings loving lover lovers friend friends people children child boys girls woman women lady king queen devil ghost ghosts shadow shadows mirror memory memories truth lies found broken break breaking fall falling rise rising burn burning shine shining fly flying freedom wild crazy mad bad better best young first second third ending beginning stop wait waiting stay leave leaving gone going coming comes always forever closer behind beyond between through without within inside outside around across along another every everything nothing something someone together tonight today tomorrow yesterday believe thinking talk talking speak hear heard looking watch watching bring hold holding lose losing fight fighting kill killing living dead death dying alive power strange stranger sweet short hot cold warm hard soft easy slow fast quiet loud empty true same beautiful pretty ugly happy sad sorry thank thanks please hello goodbye farewell welcome money work working play playing journey travel island mountain valley forest tree trees flower flowers garden fields ocean beach wave waves stone stones steel gold glass bird birds dog dogs cats horse wolf snake fish would could should might must wants wont didnt doesnt isnt youre theyre thats whats theres ive lets him them their these those which while where than too very much many some any enough really maybe perhaps because before after until since during against both each few other own such about coffee water game games number ' +
      'adore tempo war wind ensemble met van bent intruder above addicted affair afraid afternoon age ago ahead aint almost alone already alright amazing american angels angry answer anybody anymore anyone anything anytime anyway anywhere apart appeal armed arms army ashes ask ' +
      'automatic awake awesome backseat backyard balloon basement battle beast beat beating beauty become bedroom bees being bells belong belongs below bend benefit bet beware bigger biggest birthday bitch bitches bittersweet blame ' +
      'bleed bleeding blessed blessings blinded bloody blow bluebird bomb bombs bones book boots border born bother bottle bottom bounce bound bow boy boyfriend brain brass bread breakdown breakfast breakin breaks breath breathe ' +
      'breathing breeze brick bridges bright brighter bringing broke brother brothers bucket build building built bullet bummer business busy butt butterflies butterfly buy call called calling calls came can captain careless carry ' +
      'cars cash castles cat catch cathedral caught celebrate celebration century chain chains changed changes changing chasing cheap check chemistry cherry chicken choice choose christmas church circle circles clarity class clean ' +
      'clear clock clocks close closed clothes clouds cmon coast cocaine collide colour comin common complicated connection corner couldnt count counting country county cow crawl cream creep cried crooked cross crowd crown crush ' +
      'cry cryin crying cupid current cut cuts dad daddy damage damn danced dancefloor dances dancin dangerous darker darlin dat daughter dawn daydream daylight days daze deadly deal dear decade dedicated deeper degrees delight ' +
      'delirious dem demons deserve desire destroy diamonds did died difference different dinner dirt disaster disease disguise dive diver does doin doing dollar done doors dope doubt downtown dress dressed drifting drink drinking ' +
      'drip drivin drop drops drown drowning drug drums drunk dry duets dumb dusk dust early ease east eat echoes edge elephant else emotions endless ends enemy energy enjoy enter envy erase eternal ever everyday everyone everytime ' +
      'everywhere evil excuse exile expectations experience explain eyed faces factory facts faded fading faith faithful fake fallen fallin family famous fantasy farm fashioned faster father fault favorite fear feather feed feelin ' +
      'feels feet fell fever field fifty filthy finally fingers flame flames flesh flies flight floating flood floor follow food fool fooled foolish fools forbidden forget forgive forgot forgotten forty forward freak freeze ' +
      'frequency fresh friday fuck fucking fun funny further future gentle gently gets gettin getting giant gimme girlfriend giving glad gods goes goin goodbyes goodnight grace graduation grapevine grass grateful gravity gravy ' +
      'great groovy ground grow growing grown guess guilty gun gunna guns guy guys hair halfway hangin hanging happen happened happening happens happier happiness harder hate hates haunted headed heads health heartache heartbeat ' +
      'heartbreak hearted heartless hearts heat heaven heavens heavy hell help heres heroes hidden hide hiding higher highway hills history holiday holidays holy hometown homies honest honey honky hope hopeless hopes horses hour ' +
      'hours houses human hundred hungry hurricane hurry hurt hurts hustle ignite imaginary industry inner insane inspired introducing jail jams jealous jerk joy judge juice juicy july jump jumpin kaleidoscope keeping keeps key ' +
      'keys kicks kid kids killed killer kills kinda kings kissed kisses kissing kitchen knees knew knife known knows lace lack ladies laid lake landslide language last late lately laugh laughing laughter law lay lazy lead learn ' +
      'learned learning leather leaves leavin left legacy legendary legs less lesson lessons letter letting lick lifes lifetime lifted lightning likes lil lines lips liquid listen listening lives loaded locked loneliness lonesome ' +
      'longer looked lookin looks loose lord lot louder loved lovely loves lovin low luck lucky lullaby luv luxury lying made madman madness magic makes making march market married marry masterpiece matter matters may mean means ' +
      'meant meek meet meeting meets melody melt mercy mess method middle mighty milk minds mirrors misery miss missed missing mistake mixed monday monkey moonlight mornin mother mothers mountains mouth move movement moves movie ' +
      'movies movin moving murder myself mystery naked nasty native naturally near neck needed needs nervous nevermind next nightmare noise north nothin nothings notorious nowhere numb numbers offset older once ones order ordinary ' +
      'others outta paid paint painted painting panic pants paper paradise passenger path pay peace peaceful peaches peanut peoples perfect petty phone pick picture pictures piece pieces pigs pill pillow pills pink plain plane ' +
      'player players plays pleasure pocket poison poor poppin praise pray prayer preacher precious pressure pretend price pride princess prisoner problems promise promised promises proof psychedelic pull pump puppet purple purpose ' +
      'pursuit push put quick quit rainbow raindrops raining rains rainy raise raised rather rattle reach read ready reality reason reasons reckless reflections remember remind repeat reply reputation rescue resurrection return ' +
      'revealed revenge reverse rewind rich rider riders ridin right righteous rings rivers roads rocket rocking rocks rolling roof rough round ruin rule rules runaway runnin runs rush sacred sadness safe safety said sake satisfied ' +
      'satisfy saturday savage save saved saving saw says scared scars scary school scratch scream screaming searching season seasons seat seconds secrets seeing seek seems seen self selfish sell serious setting settle shade shades ' +
      'shake shame shape shed sheep shelter shes ship ships shit shoe shoes shook shoot shooting shore shorty shot shotgun shots shoulder shout shower shut shy sick sides sight sign signs silent silly simply sin singer singing ' +
      'sings sinner sister sisters sittin sitting sixteen skeletons skies sleeping sleepless slide slowly small smile smiling smoke smooth snakes society softly sold soldier soldiers someday somethin somethings sometimes somewhere ' +
      'soon sorrow souls soup sour south space spaceship speechless speed spell spend spinning spirit spirits square squeeze standing stardust starlight start started starting steady steal step steps stick still stories story ' +
      'straight strangers streets strength strictly strike strikes strings strong stronger struggle stuck stuff stupid success sugar summertime sunburn sunday sunflower sunshine sure surrender survive swag sway swear sweat sweeter ' +
      'sweetest sweetheart swim swimming swinging swings switch sympathy takes taking talkin talks taste teach teacher tear tears teenage teeth telephone telling temporary tender tha thang theatre then theory therapy thief thin ' +
      'thing things thinkin thought thoughts thousand thrill throne throw thru thugs tight til times tiny tired told tongue tonk took tough toy trade traffic treasure treat tried trilogy trip trippin truck truly trumpets trust try ' +
      'tryin trying tuesday turn turned turning twenty twice twins twisted uncle underground understand unforgettable universe unknown upon upside us use used vacation vault velvet victory view voice voices void wake waking walked ' +
      'walkin walks walls wanted warning warriors wash wasnt waste wasted wasting waters ways weak weapon wear weather wedding weekend weight weird well went westside weve whatcha whatever wheel wheels whenever wherever whine whip ' +
      'whiskey whisper whispers whole whos wicked wide wife win winds wine wings winner wire wish wishing wit witch witness woke womans wonder wonderful wondering wood word words workin works worlds worldwide worry worst worth ' +
      'wouldnt wrap write writing written wrong wrote ya yall yeah year years yellow yet yo youd youll younger yours yourself youth youve ' +
      'able add aftermath agree allow among ancient anger appear apple awakening backwards bamboo barren bassline beacon beam ' +
      'bear began beneath beside birth blade bleak bless blessing bliss bloom blossom blur blurred board bold bonfire boundary ' +
      'boundless branch broadcast brown bubble bumpy bush candle candy cannot carousel castle catcher cavern cell chamber ' +
      'chapel chapter charm chase chief chill choir citizen climb clockwork cloud cluster coat cocoon collapse collapsing ' +
      'collect colony comfort company compass conscious cook copper cotton countdown covenant crack cracked cradle crash crater ' +
      'crawling creation crest crimson crow crusade crystal cup curiosity curse curtain daily dawning deaf debt decay deceive ' +
      'decline deer defeat defend delay deny depth descent desk destined device diamond diary difficult dipped dirty disappear ' +
      'disconnect discover discovery disorder dispatch dissolve distorted distortion disturbed dizzy dolphin doom downfall ' +
      'drained draw drawn dreamland dreamscape drought duck dull duty dwell dweller eagle ear ecstasy either elevate elevation ' +
      'elevator ember embers emerald endgame endlessly engine entity entropy envelope epiphany escalator eternity evaporate ' +
      'event evergreen except expanse exposure fail faint falcon fence feral fierce finish fireflies firefly fireworks fist ' +
      'flashback float foam fog foggy foot footprints footsteps foreign forgiven fork foundation fountain fox frame ' +
      'frantic freezing frequencies frosty frozen fury fuzz gallery garbage gateway gather gave ghostly glance glare gleam ' +
      'glide glimpse glitch gloom glory glove glow glowing goat gravel gray grey grid grief grim growth guard guest guilt ' +
      'guitar gunshot gypsy handle harbor harvest haunt haunting haze hazy headlights heal heatwave height hero hideaway ' +
      'highland hill hole hollow homecoming homeless honeymoon hook hourglass hover howl howling humming hunt hunter husband ' +
      'hymn hypnotic idle ignition incense inch infinity infrared insight instead interstellar iron itch ivory jacket jewel ' +
      'join joke joyride jumper june junkie keeper kingdom knee knock ladder lamb lantern lasting layers leader leaf leak least ' +
      'legend lemon level liar liberty liftoff lightbulb lighthouse lily linger locust lonely longing loss lurking magnetic ' +
      'mail maple marble marching maze meadow meat mechanical melancholy melting member mercury merge mesmerize mile mindful ' +
      'misty moist molecule month mood moonrise moonshine moss motionless mourning mud myth nail narrow needle needles neighbor ' +
      'nerve news nightfall nocturnal noon nose nothingness nurse oak obey oblivion observatory odyssey offshore often oil ' +
      'onward opposite orchard orchid orphan outer outlaw outsider overcast overdrive overflow overload palace particle ' +
      'particles pathway pattern pearl pencil pendulum petals phenomenon pillar pine pinnacle pitch plague playground plunge ' +
      'poem polish postcard powder prayers priest prophecy proud pulse quake quest quicksand quite quiver radiant ragged ' +
      'railway rapture raw realm rebirth rebuild recall receive reckoning recovery redemption reef relapse relay release ' +
      'relentless remain remedy remnants remove renegade residue resonance restless revelation ribbon rice riot ripple ripples ' +
      'roar root rope ruins runner saddle sail sailor salvation sanctuary sandstorm sapphire scar scare scarlet scatter ' +
      'scattered scent screen sea search seashore seed seem sequence serenity servant severed shack shackles shallow share ' +
      'shark sharp shattered shell shift shimmer shirt shiver shock shop shoreline shrine shuffle shutdown silk sink sirens ' +
      'size skull skyline skyscraper slumber smell snowfall soap solace somber spark sparkle spectrum sphere spider splash ' +
      'splendor splinter spoon spotlight sprawl squad stain stair staircase starfish stargazer steam sting stolen stood storms ' +
      'strain stranded stretch strobe study subject submerged suburban subway sudden sunken supper supply surf suspended ' +
      'swallow swamp swan swarm swirl sword symmetry synthetic tail tangle tangled tapestry tempest temptation thaw thick ' +
      'thirst thirteen thirty thorn though thread threshold thrive throat thumb thursday tidal timeless tomb tooth torch ' +
      'torment toward tower toxic transcend transform transmitter traveler traveller treacherous trembling trespass trial tribe ' +
      'trick trigger tropics trouble trumpet tumbling turmoil twelve twilight twin ultraviolet umbrella unbroken uncertain ' +
      'undercover undercurrent underwater unfold unfolding unity unleash unravel unseen unsteady untamed upper uptown vanish ' +
      'vanished vanishing veil vein venom vessel vicious vigil vines viper visionary visitor vivid volcano voltage vow vulture ' +
      'wander warehouse warmth warp warrior wasteland waterfall wavelength weaver wednesday weep weightless whale whirlpool ' +
      'whirlwind whistle widow wilderness wildfire willow windmill windy wireless wisdom wither wizard womb worker workshop ' +
      'wrath wreck wreckage yard yearning yonder ' +
      'female inhale exhale fairytale nightingale concrete encounter survivor nonstop rave electric counterpoint static sonic attack copy domestic threat partial orbit pacific basic channel effect equal example exit fact card design inertia',
    it: 'te tè me no fine male pace due sole mare cielo terra luna stella stelle vento pioggia neve fuoco acqua fiume montagna montagne strada strade città casa porta finestra mattina mattino giorno giorni sera sere notti domani ieri oggi estate inverno primavera autunno amore amori amare amica amiche amico amici donna donne uomo uomini bambino bambini bambina ragazzo ragazzi ragazza ragazze mamma papà figlio figli figlia fratello sorella padre madre angelo angeli diavolo dio mano mani occhi occhio bocca testa sangue corpo anima pelle bacio baci baciami voce voci parole parola canzone canzoni musica danza ballo ballare balla sogno sogni sognare sognando dormire morte morire morto vivere viva nascere guerra libertà libero libera verità bugia bugie silenzio rumore ombra ombre luce luci buio nero nera bianco bianca rosso rossa azzurro azzurra verde giallo piccolo piccola bello bella bellissima brutto nuovo nuova vecchio vecchia prima ultimo ultima soli tutto tutti tutta tutte niente nulla qualcosa qualcuno nessuno ogni altro altra senza dopo mai forse così bene quale quanto quanta dove qui qua dentro fuori sopra sotto poi però anche proprio quasi siamo siete hanno abbiamo ero eri sarà sarò voglio vuoi vuole posso puoi può fai fatto dimmi dici detto vado vai andare andiamo vieni venire torna tornare torno resta restare lascia lasciami guarda guardami senti sentire sento ascolta penso pensare credo amo voi loro lei lui questi quello quella quel quei quelli dal dalla dalle dai sul sulla sulle sui col ad ed mille treno mondo tempo viaggio viaggi giù stai sta cera perduto perduta persa lontano lontana vicino insieme triste dolce amaro addio ciao buongiorno buonanotte grazie scusa storia storie ricordi ricordo ricordati paura rabbia follia festa domenica lunedì sabato gennaio febbraio marzo aprile maggio giugno luglio settembre ottobre novembre dicembre lettera nostro nostra nostri suo sua rosa piazza chitarra ' +
      'essere cui stato anni molto altri già quindi secondo lavoro nelle persone stata stesso cose primo contro qualche suoi aveva anno stati avere fino erano meglio queste ciò sarebbe aver invece agli sembra oltre perchè troppo ' +
      'vero allora alcuni davvero quali verso volte comunque negli possono cazzo gruppo stessa famiglia paese molti potrebbe ecco esempio fanno possibile rispetto abbia adesso bisogno allo almeno miei infatti avuto spesso subito ' +
      'inoltre parlare scuola appena buona siano alcune avrebbe corso mesi seguito senso successo diritto scritto soprattutto stanno piace settimana trovare vengono genere letto migliore pubblico realtà livello lungo mezzo seconda ' +
      'diversi grandi particolare ragione dovrebbe presso quattro situazione attività attraverso consiglio faccio qualsiasi sapere saranno soldi buon dagli faccia prendere progetto accordo avevo capo giusto tratta unico gioco nello ' +
      'ricerca unica capire facendo fatti luogo nemmeno ormai passato avanti avete favore molte sicurezza tuttavia domanda trova capito chiesa cioè maggior pochi titolo vorrei cinque nuove nuovi paesi dietro maggiore messo ' +
      'questione abbastanza dico giornata lingua mettere posizione possibilità potere controllo devono dovuto mercato neanche veramente avevano davanti magari nonostante piuttosto possiamo punti scelta semplice tanti trovato tuoi ' +
      'ultimi condizioni fronte leggi poter probabilmente rapporto sicuro attenzione farlo giovani nessun risposta ruolo stessi vedi tempi uniti contesto caffè pensieri coda paradiso bravi volare dipinto busta bimbo bellezza ' +
      'tesoro cantare piangere ridere correre partire canto sorriso destino nebbia foglie farfalla farfalle zingara zingaro innamorato innamorata innamorati',
    es: 'me a digas sol aquí allí ahora siempre nunca jamás nada todo todos toda todas alguien nadie algo quiero quieres quiere puedo puede tengo tienes tiene voy vas vamos ven dame dime dices dile mira mírame escucha corazones ojos boca mano manos sangre cuerpo alma piel beso besos bésame voz palabra palabras canción canciones cantar cantando baile bailar baila bailando sueño sueños soñar dormir muerte morir muerto vivir guerra paz libertad verdad mentira mentiras silencio sombra sombras luz oscuridad negro negra blanco blanca rojo roja azul verde amarillo pequeño pequeña bonito bonita linda lindo nuevo nueva viejo vieja primero primera último última cielo mar tierra luna estrella estrellas viento lluvia nieve fuego agua río montaña calle ciudad casa puerta ventana mañana día días noches tarde ayer hoy verano invierno otoño mujer mujeres hombre hombres niño niña niños muchacho muchacha amigo amiga amigos madre padre hijo hija hermano hermana reina ángel diablo dios santo porque cuando cuándo cómo dónde donde quién quien qué mí tú él ella ellos nosotros usted este esta esto ese esa eso aquel aquella mis tus sus nuestro nuestra muy mucho mucha poco después antes hasta desde entre hacia sobre otra otro vez estoy estás están somos hay había volver vuelve vuelvo adiós hola gracias perdón feliz triste loco loca locura fiesta domingo sábado mundo tiempo viaje lejos cerca juntos perdido perdida olvidar olvido recuerdo recuerdos miedo llorar llorona lágrimas enero febrero unos unas aunque mío mía ' +
      'fue también así años hacer hace mejor mismo año otros cosas tener trabajo creo hecho sólo cuenta decir estos estaba tienen bueno luego pueden pues mientras veces muchos cual debe dijo entonces algunos además muchas según ' +
      'acuerdo cualquier fueron manera ley bajo fuera buena hizo pasado tenemos ahí aún buen misma tenía esos alguna equipo gusta pasa dinero ejemplo algunas hablar señor siendo derecho haciendo nuestros puedes mierda través podría ' +
      'realidad algún dicho eran incluso cuatro varios sería hacen hemos juego llegar posible proyecto sigue cierto razón todavía mayoría salir seguridad cabeza haya situación ayuda siguiente veo dejar educación cuanto derechos ' +
      'ello hijos ningún puesto siento suerte pregunta fuerza peor allá hubiera película vuelta llamado movimiento jefe llama necesito llegó vaya dije juegos hago conmigo llamada imposible chica efecto pienso versión conoce ' +
      'teléfono deseo perfecto perro viernes calles salió verdadero esperanza barrio empezó siente encanta dijeron afuera quieras suena historias piedra doy vacaciones mirada quisiera pregunto sentimientos avión colores perros ' +
      'pasos montón cae novio oye viejos cero encontré salga caliente millón pido emergencia quedo cabello estadio poquito vuelva caballero anoche estés felices pared darte llego peligroso tuya duele acabó culpable entera costumbre ' +
      'dejes labios boda deseos fría conocí fuiste locos verla mueve olvidado quita soledad desierto botella dioses llamas sigues volar nena enamorado escándalo promesas perdí blancas fantasía mueren estabas amanecer helado nubes ' +
      'volví playas señorita nacer extraños quédate gano muera peligrosa portavoz hablemos sombrero fin semana reyes solo amarte eternamente echame échame culpa quiéreme dejame déjame cumbia bachata perreo gasolina ganas ' +
      'olvidarte extrañarte besarte bebe bebé rica rico loquita suave despacito contigo verte tenerte quererte ojalá ojala',
    fr: 'me on si ciel terre lune étoile étoiles vent pluie neige feu eau rivière montagne rue ville maison porte fenêtre matin soir jour jours nuits demain hier aujourdhui été hiver printemps automne amours aimer aime taime homme hommes femme femmes enfant enfants garçon fille filles ami amis amie mère père fils frère soeur sœur roi reine ange anges diable dieu mains yeux oeil œil bouche tête sang corps âme peau baiser baisers voix mot mots chanson chansons chanter chante danse danser rêve rêves rêver dormir mort mourir vivre vivant guerre paix liberté vérité mensonge bruit ombre ombres lumière noir noire blanc blanche rouge bleu bleue vert verte jaune petite petit beau belle nouveau nouvelle vieux vieille premier première dernier dernière seul seule tout tous toute toutes rien quelque personne chaque autre autres sans après avant jamais toujours ainsi bien quand où comment pourquoi parce dedans dehors contre vers aussi presque mais sommes êtes ont avons avez était étais sera veux veut peux peut faire fait vais allons viens venir reviens revenir reste rester laisse laissez regarde écoute crois ça cette cet ces leur leurs notre votre elle elles ils moi toi lui monde temps voyage vie loin près ensemble heureux heureuse triste doux douce adieu bonjour bonsoir merci histoire histoires souvenir souvenirs peur folie fête dimanche lundi samedi janvier février avril mai juin juillet août septembre octobre décembre cœur coeur fou folle lettre france revoir ' +
      'sont comme être même deux suis très avoir alors avait peu fois faut voir depuis donc moins déjà quoi soit trop chez gens juste oui vraiment beaucoup quelques cela trois ici doit partie bonne mieux puis année ceux plusieurs ' +
      'mois sais années fais travail compte prendre état cours politique personnes également eux lors vrai droit selon mettre serait pense tant avais groupe maintenant étaient aurait famille parler assez besoin demande savoir ' +
      'société trouve celle côté pouvoir raison ailleurs certains devant jeu souvent effet général surtout équipe choses enfin parle seulement aucun loi dès peuvent trouver autant gros passé pourrait quatre semaine donner ligne ' +
      'problème vient début jeune système aucune façon heure heures projet conseil idée notamment vont argent vue dessus meilleur ensuite plutôt avaient tard ayant titre sait afin choix française retour journée musique allez chacun ' +
      'rendez palais jardin amoureux cherchez volé chérie',
    pt: 'me a sim vocês nós eles elas ele ela isso isto aquele aquela esse essa meus minhas teu tua seu sua nosso nossa sem pra pro quando onde quem qual porque muito muita pouco tudo nada todo todos alguém ninguém sempre nunca já agora aqui hoje ontem amanhã manhã noite noites dia dias tarde céu mar terra lua estrela estrelas vento chuva neve fogo água rio montanha rua cidade casa porta janela verão inverno primavera outono mulher mulheres homem homens menino menina criança moça rapaz amigo amiga mãe pai filho filha irmão rei rainha anjo diabo deus mão mãos olhos olhar boca cabeça sangue corpo alma pele beijo beijos voz palavra palavras canção cantar canta samba dança dançar sonho sonhos sonhar morte morrer viver guerra paz liberdade verdade mentira silêncio sombra luz escuridão preto preta branco branca vermelho azul verde amarelo pequeno pequena bonito bonita lindo linda novo velho velha primeiro último só sozinho saudade saudades tristeza alegria felicidade feliz mundo tempo viagem longe perto juntos perdido adeus olá obrigado história lembrança medo loucura festa domingo sábado vou vem vamos quero quer pode fazer faz diz dizer volta voltar fica ficar deixa sou és está estou foi às aos nos nas pelo pela barquinho águas garota chega março ' +
      'também bem até mesmo pessoas ainda anos assim depois estão tenho melhor foram coisa suas mim outros tão então trabalho seja maior qualquer acho coisas sendo falar tinha três além vezes após duas meio primeira outras enquanto ' +
      'fez outra pelos algumas acordo jogo pessoa têm através quase preciso vão disso fazendo direito muitos numa dinheiro queria mesma muitas precisa projeto região sair temos teve esses alguma comigo embora essas geral lhe vários ' +
      'equipe feito segurança exemplo crianças deste feira população quatro ficou nossos desta tenha várias algum desenvolvimento início livro relação deles pelas atenção chegar desse informações ponto possível quais quiser apesar ' +
      'começou gosto maneira nesse estes fala passado veja jovem tentando praia chão dou avião foda oração escolheu',
    nl: 'me wij hij zij ons onze deze dit dat die als maar ook nog geen wel naar uit bij door tot zonder tussen onder achter alles niets iets iemand niemand altijd nooit weer daar waar wie waarom hoe dag dagen morgen avond zon maan ster sterren lucht vuur regen regent wind straat stad huis deur raam zomer lente herfst vrouw vrouwen kinderen jongen meisje vriend vrienden moeder vader zoon dochter broer koning koningin duivel ogen mond hoofd bloed lichaam ziel huid kus woord woorden lied liedje liedjes muziek dans dansen droom dromen slapen leven sterven oorlog vrede vrijheid waarheid stilte licht donker zwart wit rood blauw groen geel groot kleine mooi mooie nieuw nieuwe oud oude eerste laatste alleen samen liefde lief verliefd wereld tijd reis dichtbij gelukkig hemel aarde beetje bent heb hebt heeft hebben gaat gaan kom komt komen blijf ' +
      'aan meer wordt haar kunnen veel jaar moet mensen werd goed zich zou doen tegen maken mij twee zien zal moeten eens toch zoals omdat toen jullie tijdens weet laten gewoon grote terug laat uur steeds zie eigen keer maakt ' +
      'willen iedereen binnen zit één drie zelf aantal geven vinden kunt plaats snel deel elkaar nodig vanaf vind weten doet krijgen allemaal beter erg staan zeggen zegt denk gemaakt naam zeker zullen misschien verschillende ' +
      'volgens goede houden volgende blijven graag jou kwam verder wanneer vandaag vragen werken eerst elke vraag zelfs gebruikt gezien helemaal jaren lijkt kijk vooral leuk nemen vaak gedaan natuurlijk sinds bijna geeft kijken ' +
      'dood hadden kon nieuws rond zitten jouw tweede ligt manier politie welke buiten enkele geleden geweest zei eten klaar echter gebruik helpen bekend dingen genoeg groep maart mogelijk ziet soms thuis gebruiken krijgt niks ' +
      'spelen zoek blijft onderzoek terwijl zeg zorgen eigenlijk informatie waarin vanuit vindt zouden maak ooit soort zeer zuid gebied moest vrij werkt zodat daarom leren ongeveer regio vijf boven verhaal brengen eerder meest ' +
      'grootste horen opnieuw ander bestaat kreeg naast slechts waarbij zetten daarna duidelijk vond wachten zorg zowel boek gehad hoor lekker maanden vroeg weinig belangrijk blij druk gelijk houdt lopen mogen precies afgelopen ' +
      'betekent dezelfde geval sommige zoeken zoveel lezen moeilijk ouders weken zaken bezig hulp krijg nadat loon oom'
  };

  // le altre lingue in caratteri latini (nordiche, slave, baltiche, ungherese, rumeno, catalano, basco, gaelico, gallese, albanese): solo la prima
  // parola maiuscola, quindi basta riconoscerle insieme; parole che non esistono nelle liste sopra
  const OTHER_WORDS = 'vill upp blir än göra över även bli kanske varför väl själv denna nej säga känner bort mellan är inte för ett när vad här där mycket efter allt ingen aldrig alltid ditt hennes kärlek hjärta hjärtat natten sommar sommaren vintern ' +
    'höst himlen solen stjärnor havet snö skogen vägen gatan staden huset hemma flickan pojken kvinna barnen vänner dröm drömmar livet döden världen svart liten ängel och skal ved være hvis godt kunne bliver havde lidt vores hvordan ' +
    'andet hvorfor stor jeg hvor hvad meget noget altid nogen mellem kærlighed hjerte hjertet sommeren vinteren stjerne stjerner vand skoven vejen gaden byen hjem pigen dreng kvinde børn børnene venner drøm drømme døden hvid gammel ' +
    'gamle ikke har noe vokt hadde gjør vært igjen gjennom noen hva etter mye uten aldri mellom kjærlighet høst himmelen veien jente jenta gutt gutten kvinne barna drømmer hvit olen ihan hyvin hänen vaan koska ennen näin tämän eikä mutta hän kuin ' +
    'aina mikä aika minä sinä minun sinun kuka missä koskaan rakkaus rakastan sydän sydämen yö päivä päivän kesä kesän talvi talven syksy kevät taivas taivaan aurinko kuu tähti tähdet vesi tuuli metsä metsän katu kaupunki koti kotiin ' +
    'tyttö poika nainen lapsi lapset äiti isä ystävä laulu laulun tanssi tanssii unelma elämä elämän kuolema maailma maailman valkoinen punainen sininen vihreä suuri vanha uusi enkeli joulu tym tego jeszcze które jako jestem który ' +
    'nawet teraz gdy tej wiem ludzie ludzi dobrze kto bardziej dlaczego chce dnia czy przez tylko mnie kiedy gdzie wszystko zawsze czas dzieci nigdy kocham serce serca nocy zima wiosna niebo nieba gwiazda gwiazdy morze woda deszcz ' +
    'wiatr miasto domu dziewczyna kobieta matka ojciec piosenka piosenki taniec sny czasu czarny stary nowy moje twoja twoje jsou nebo byl jsme mám která tím nás jste kdy dnes mít jde jsem není kdo nikdy jsi láska lásky miluji srdce ' +
    'dny léto podzim nebe slunce voda sníh vítr ulice dívka holka smrt bílý bílá zelený malý malá velký starý nový tvoje boli medzi tým ľudí ľudia deti már még azt ezt így olyan lesz lehet vagyok majd úgy nincs után amikor nekem ilyen ' +
    'jól miért volna azért tudom milyen hát arra át legyen hogy egy csak vagy mindig mikor soha szerelem szeretlek szív szívem éjszaka nyár tavasz csillag csillagok tenger víz szél utca város ház lány férfi gyerek barát tánc álom élet ' +
    'halál világ fekete fehér piros kék zöld kicsi szép în într chiar îi avut îl pentru sunt prin când timp unde timpul mereu totul dragoste dragostea iubire iubirea iubesc inima noapte noaptea ziua iarna cerul soare soarele stelele ' +
    'foc ploaie ploaia drumul copii cântec cântecul moarte lumea negru albastru vechi koje tako jedan mogu ovaj svi nema bih nisu koju zato vam preko kroz nije sve samo gde gdje vreme uvek vrijeme mene tvoja uvijek nikad ljubav ljubavi ' +
    'volim srce srca ljeto jesen sunce mjesec mesec zvijezda zvezda zvijezde vatra snijeg vjetar ulica djevojka devojka djeca deca majka otac pjesma pesma pjesme pesme ples snovi svijet svet crna bijela crvena plava zelena velika stari ' +
    'tudi lahko vse jih nekaj saj zaradi kjer vedno veliko aquest aquesta molt perquè després així ells més seva són això ciutat avui nosaltres meva teva demà nits estiu hivern tardor lluna estrelles aigua pluja camí carrer nens cançó ' +
    'cançons somni somnis negre vermell vell fyrir eru frá eftir svo hefur hafa úr út hér voru yfir hjá mér getur ekki ég hún mín hvar alltaf aldrei ást hjarta nótt dagur vetur himinn sól tungl stjarna haf vatn eldur regn vindur hús ' +
    'stelpa börn söngur draumur líf heimur tími svartur lítill stór gamall nýr savu tev visu viss paldies tevi laiku laika laiks dienas yra kaip buvo savo nuo apie taip labai jis daug éireann amhrán grá croí oíche samhradh spéir grian ' +
    'gealach réalta farraige uisce báisteach gaoth bóthar sráid cailín buachaill máthair athair ceol damhsa domhan dearg gorm bhfiann sliabh seacht flùr cridhe oidhche mná mór gure bihotza gaua eguna zerua eguzkia ilargia itsasoa euria ' +
    'haizea bidea kalea etxea neska mutila emakumea gizona dantza ametsa bizitza heriotza mundua denbora beltza zuria gorria urdina txikia dhe është nuk gjithmonë kurrë dashuri dashuria zemra zemër qielli dielli yjet zjarri rruga ' +
    'qyteti shtëpia vajza djali gruaja këngë vdekja koha bardhë meie minu ainult kunagi armastus armastan süda öö päev suvi talv sügis kevad taevas päike täht vihm tuul tüdruk sõber laul tants unistus maailm valge punane sinine väike ' +
    'yn dydd cariad lleuad môr dŵr eira gwynt ffordd tŷ bachgen ffrind cân breuddwyd bywyd amser coch gwyrdd mawr newydd';

  // lettere che esistono solo in quelle lingue
  const OTHER_LETTERS = /[åłąęńśźżćčďěňřšťůžőűþðășțţāēīūģķļņėįųđ]/i;

  const LANG_SETS = Object.fromEntries(Object.entries(LANG_WORDS).map(([k, v]) => [k, new Set((v + ' ' + (MORE_WORDS[k] || '')).split(' '))]).concat([['other', new Set(OTHER_WORDS.split(' '))]]));
  // anche le parole usate per le maiuscole tedesche dicono la lingua, tranne quelle che esistono altrove
  const DE_SHARED = new Set("seine eure jeden ins up'n bin hat er wo ob aus bis ab nun ja also hin mal tut vier acht elf lauf stern tag tage berg eis schatten mann kind kinder engel gott hand hände mund klang auto vogel hund sommer winter rose ende lampe".split(' '));
  [DE_ART, DE_SMALL, DE_NOUNS, DE_E_NOUNS].forEach((words) => words.forEach((w) => { if (!DE_SHARED.has(w) && !Object.keys(LANG_SETS).some((k) => k !== 'de' && LANG_SETS[k].has(w))) LANG_SETS.de.add(w); }));
  // "MON PERE", "PERCHE NON VIENI": anche una parola rimasta senza accento dice la lingua, se non e' un nome o una parola di un'altra lingua
  const PLAIN_SHARED = new Set('gia tribu mere reves rever premiere tete tres deja noel ca meme memes ame ames chateau theatre poesie melodie liberte idee fee etat energie emotion desert facade aqui asi musica nino nina dia dias mas rio angel lagrimas ultimo ultima unico unica magico magica fantasia alegria energia melodia poesia telefono anos nao voce voces chao mao ja alem agua aguas historia memoria fur uber gluck'.split(' '));
  Object.entries(PLAIN).forEach(([k, words]) => words.forEach((w, plain) => { if (!PLAIN_SHARED.has(plain)) LANG_SETS[k].add(plain); }));

  // parole che da sole bastano, anche su un disco in un'altra lingua
  const SURE_WORDS = { it: 'il gli della dello delle degli nella nello nelle negli sulla sulle perché senza è così più', es: 'y muy aquí corazón canción siempre mañana estoy', fr: 'avec dans une où cœur toujours jamais', pt: 'não você saudade coração às', nl: 'het een niet' };
  const SURE_SETS = Object.fromEntries(Object.entries(SURE_WORDS).map(([k, v]) => [k, new Set(v.split(' '))]));

  // testo da cui si capisce la lingua: senza la versione ("(Radio Edit)", "- Single Version"), le sigle ("N.W.O.", "A & E"), le parole compitate
  // ("D-I-V-O-R-C-E") e i vocalizzi ("la la la", "Ob-La-Di"); "in da club" vale "in the club"
  function langText(text) {
    const all = String(text || '').toLowerCase().replace(/’/g, "'").replace(/\bc'mon\b/g, 'cmon').replace(/\bi'm\b/g, 'i am'), core = all.replace(/[(\[][^()\[\]]*[)\]]/g, (x) => (VERSION_IN.test(x) ? ' ' : x)).replace(/\s-\s[^()\[\]-]*$/, (x) => (VERSION_TAIL.test(x) ? ' ' : x));
    return (/\p{L}/u.test(core) ? core : all).replace(PLACE_RE, '$1 ').replace(/(?:\p{L}\.){2,}\p{L}?\.?/gu, ' ').replace(/\S+/g, (w) => (/[*$]/.test(w) ? ' ' : w)) // "F**k"
      .replace(/\bin [a-g](?:[\s-](?:flat|sharp)(?: (?:minor|major))?| (?:minor|major))\b/g, 'in the key')
      .replace(/(^|[^\p{L}'])\p{L}(?:[\s.-]+\p{L}){2,}(?=$|[^\p{L}'])/gu, '$1 ')
      .replace(/(^|[^\p{L}'])\p{L}\s*&\s*\p{L}(?=$|[^\p{L}'])/gu, '$1 ')
      .replace(/(^|[^\p{L}'-])\p{L}{1,5}(?:-\p{L}{1,5}){2,}(?=$|[^\p{L}'-])/gu, '$1 ')
      .replace(/(^|[^\p{L}'])(?:(?:da|de|do|di|du|la|li|na|ta|ba|ob|sha|dum|doo|dee|hey|oh|ooh|ah|uh|yeah)(?:[\s,-]+|$)){3,}/gu, '$1 ').replace(/^\s*(?:da|ta|la|na|ba)\s(?:da|ta|la|na|ba)\s*$/, ' ')
      .replace(/(^|[^\p{L}'])(\p{L}{1,3})(?:[\s,-]+\2)+(?=$|[^\p{L}'])/gu, '$1 ')
      .replace(/\bnon[\s-]stop\b/g, 'nonstop').replace(/\b(?:sea )?lo que sea\b/g, 'lo que') // "Sea Lo Que Sea"
      .replace(/(^|\s)\p{L}-(?=\p{L})/gu, '$1') // "E-Pro", "X-Ray"
      .replace(/(^|\s)(in|on|to|for|of|with|wit|all|from|is|and|like|at|by|up) da(?=\s|$)/g, '$1$2 the');
  }

  // words = parole del titolo, senza le contrazioni inglesi ("o'", "'n'"); hints = anche l'articolo con l'apostrofo e la parola dopo ("L'amour",
  // "dell'inverno") e l'accento scritto con l'apostrofo, che è italiano ("E' festa", "Citta'"). Si tengono a mente perché servono più volte
  const langMemo = new Map();

  function langInfo(text) {
    if (!langMemo.has(text)) {
      if (langMemo.size > 3000) langMemo.clear();
      const x = langText(text), words = x.replace(/(^|\s)(o|n)'(?=\s|$)|'n'/g, ' ').replace(/'/g, '').split(/[^\p{L}]+/u).filter(Boolean);
      const articles = [...x.matchAll(/(?:^|[^\p{L}'])((?:l|d|dell|all|nell|sull|dall|un|quest|qu|j|n|c|s|m|t)')(\p{L}{3,})/gu)].flatMap((m) => [m[1], m[2]]);
      if (/(?:^|[^\p{L}'])(?:e|si|la|li|piu|giu|gia|puo|cio|\p{L}{2,}(?:\p{L}ta|r[ao]|che|osi|tu|edi))'(?=$|[^\p{L}'])/u.test(x)) articles.push("e'");
      langMemo.set(text, { words, hints: words.concat(articles) });
    }
    return langMemo.get(text);
  }

  "e' l' d' c' s' m' t' un' dell' all' nell' sull' dall' quest'".split(' ').forEach((w) => LANG_SETS.it.add(w));
  "l' d' c' s' m' t' j' n' qu'".split(' ').forEach((w) => LANG_SETS.fr.add(w));

  // lingue di una parola: dagli elenchi, se no dalle lettere accentate ("pequeñito", "corações"), tranne le parole accentate usate anche in inglese
  const ACCENT_LANGS = [[/ñ/, ['es']], [/[ãõ]/, ['pt']], [/[êîôûœ]/, ['fr']], [/[òùì]/, ['it']], [/è/, ['fr', 'it']], [/à/, ['it', 'fr', 'pt']], [/ç/, ['fr', 'pt']], [/[áíóú]/, ['es', 'pt']], [/é/, ['es', 'fr', 'pt']]];
  const ACCENT_LOANS = /^(?:cafés?|rosé|olé|voilà|déjà|cliché|touché|fiancée?|protégé|résumé|passé|señor|señorita|piñata|jalapeño|são|josé|andré|renée?|chloé|zoé|beyoncé|pelé)$/;

  function langsOf(w) {
    const listed = Object.keys(LANG_SETS).filter((k) => LANG_SETS[k].has(w));
    return listed.length || ACCENT_LOANS.test(w) ? listed : (ACCENT_LANGS.find(([re]) => re.test(w)) || [0, []])[1];
  }

  const italianAccent = (words) => words.includes("e'") && !words.some((w) => w !== 'a' && LANG_SETS.en.has(w)); // "Liberta'"

  // "Seré Discreto": basta una parola accentata, se non ce ne sono di inglesi
  const accentHint = (words) => words.length > 1 && words.some((w) => !ACCENT_LOANS.test(w) && /[áéíóúñãõçìò]/.test(w)) && !words.some((w) => w !== 'a' && LANG_SETS.en.has(w));

  // scritture: cirillico = regole russe; scritture senza maiuscole (o non coperte dalla wiki) = non toccare
  function scriptOf(text) {
    if (/\p{Script=Cyrillic}/u.test(text)) return 'ru';
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Greek}\p{Script=Georgian}\p{Script=Armenian}\p{Script=Ethiopic}]/u.test(text)) return 'zz';
    return null;
  }

  // parole inglesi che esistono anche in quelle lingue
  const SHARED_WORDS = new Set('a i to do at man on for over so her have be by an are me no in is he ten my all as it am let part mind hold'.split(' '));

  // "En Sommar i Bohuslän", "Kocham cię", "Łąka śpi": più indizi delle altre lingue in caratteri latini, e nessuna parola inglese
  const nordic = () => !!D && /\b(?:Sweden|Norway|Denmark|Finland|Iceland|Estonia|Slovakia|Hungary)\b/.test(D.country);
  const OTHER_COUNTRY = /\b(?:Sweden|Norway|Denmark|Finland|Iceland|Faroe Islands|Estonia|Latvia|Lithuania|Poland|Czech Republic|Czechoslovakia|Slovakia|Slovenia|Croatia|Serbia|Bosnia|Montenegro|Macedonia|Kosovo|Albania|Yugoslavia|Romania|Moldova|Hungary|Bulgaria|Ireland)\b/;
  // parole nordiche e slave che esistono anche in altre lingue: contano solo nei loro paesi
  const LOCAL_WORDS = [[/\b(?:Sweden|Norway|Denmark|Finland|Iceland|Faroe Islands)\b/, new Set('en et ett den det de du er han hon hun vi ni min mitt mit din dit sin vår av af på til till fra från med men som se om dig mig mej dej sig sej liv dag nat natt tid barn var vara bara bare nu ny når der eller ej lille lilla mil ja nej alle alla alt'.split(' '))],
    [/\b(?:Poland|Czech Republic|Czechoslovakia|Slovakia|Slovenia|Croatia|Serbia|Bosnia|Montenegro|Macedonia|Yugoslavia|Bulgaria)\b/, new Set('nie ne na za je ja ty ti mi po od sa se si da ko kad kao dan dana noc noć moj moja moje tvoj tvoja ten ta jak tak jest dla bez pod nad vse sve samo'.split(' '))]];

  function otherLang(text) {
    const w = langInfo(text).words, home = !!D && OTHER_COUNTRY.test(D.country), local = (LOCAL_WORDS.find(([re]) => !!D && re.test(D.country)) || [])[1];
    // nei loro paesi basta una parola sicura
    const hints = w.reduce((n, x) => n + (LANG_SETS.other.has(x) ? (home ? 2 : 1) : OTHER_LETTERS.test(x) || (nordic() && /[äöøåæ]/.test(x)) || (local && local.has(x)) ? 1 : 0), 0);
    return hints > 1 && !w.some((x) => LANG_SETS.en.has(x) && !SHARED_WORDS.has(x));
  }

  // lettere tedesche: ß, ä, oppure ö/ü con gruppi tedeschi (sch, ei, ie…), e niente lettere di altre lingue (il turco ha ö/ü)
  const germanLetters = (t) => (/[ßä]/i.test(t || '') || (/[öü]/i.test(t || '') && /sch|ch|ei|ie|tz|pf|ck/i.test(t || ''))) && !/[ğışåøæőűéèêàâçñõã]/i.test(t || '') && (/ß/.test(t) || (!nordic() && !langInfo(t).words.some((w) => LANG_SETS.other.has(w) || langsOf(w).join() === 'en')));

  // riserva quando non ci sono parole frequenti: nei titoli italiani/spagnoli/portoghesi e nei dialetti (siciliano, napoletano: -u) quasi tutte le
  // parole finiscono in a/i/o/u, in quelli inglesi quasi mai. Le parole inglesi comuni ("you") non contano. Restituisce 'xx' (non inglese), 'en' o
  // 'unknown'.
  function vowelGuess(text, hi, lo) {
    const words = langInfo(text).words.filter((w) => w.length >= 3 && !LANG_SETS.en.has(w));
    if (words.length < 2) return 'unknown';
    const r = words.filter((w) => /[aiouàòìùú]$/.test(w)).length / words.length;
    // dove le parole finiscono spesso in consonante la prova non vale
    return r >= hi ? 'xx' : r <= lo && !(D && OTHER_COUNTRY.test(D.country)) && !countryLangs().some((k) => k === 'de' || k === 'nl') ? 'en' : 'unknown';
  }

  // lingue del paese del disco (la prima anche per i nomi propri)
  const COUNTRY_LANGS = [[/\b(?:Italy|San Marino)\b/, ['it']], [/\b(?:France|Monaco|Senegal|Haiti|Canada)\b/, ['fr']], [/\bBelgium\b/, ['fr', 'nl']], [/\bLuxembourg\b/, ['fr', 'de']], [/\bSwitzerland\b/, ['fr', 'de', 'it']], [/\b(?:Germany|GDR|Austria)\b/, ['de']], [/\bNetherlands\b/, ['nl']], [/\b(?:Brazil|Portugal|Angola|Mozambique|Cape Verde)\b/, ['pt']],
    [/\b(?:Spain|Mexico|Argentina|Chile|Colombia|Peru|Venezuela|Uruguay|Cuba|Ecuador|Bolivia|Paraguay|Puerto Rico|Dominican Republic|Guatemala|Costa Rica|Panama)\b/, ['es']]];
  const countryLangs = () => (COUNTRY_LANGS.find(([re]) => !!D && re.test(D.country)) || [0, []])[1];

  // la lingua del paese vince se almeno due parole sono sue, e più di quelle solo inglesi
  function homeLang(words) {
    const own = (k) => words.filter((w) => LANG_SETS[k].has(w) && !LANG_SETS.en.has(w)).length, best = countryLangs().map((k) => [k, own(k)]).sort((a, b) => b[1] - a[1])[0];
    if (!best || best[1] < 2) return '';
    // "La Canción Más Triste de Mi Vida" su un disco brasiliano: "la" e "mi" non sono portoghesi
    const english = words.filter((w) => LANG_SETS.en.has(w) && !SHARED_WORDS.has(w)).length, foreign = words.filter((w) => langsOf(w).length && !LANG_SETS.en.has(w) && !LANG_SETS[best[0]].has(w)).length;
    return best[1] > english && best[1] > foreign ? best[0] : '';
  }

  // lingue lontane: fuori dai loro paesi servono due parole solo loro ("Flava in Ya Ear" non è turco)
  const FAR_LANGS = [['tr', /\bTurkey\b/], ['id', /\b(?:Indonesia|Malaysia)\b/], ['tl', /\bPhilippines\b/]];

  function detectLang(text, perTitle) {
    const scr = scriptOf(text || '');
    if (scr) return scr;
    // lettere tipiche del turco (il rumeno ha anche ț e ă)
    if (/[ğış]|İ/u.test(text || '') && !/[ţță]/i.test(text)) return 'tr';
    const words = langInfo(text).hints;
    if (perTitle && words.includes('the')) return 'en'; // "the" c'è solo in inglese
    if (perTitle && italianAccent(words)) return 'it';
    if (otherLang(text)) return 'other';
    if (germanLetters(text)) return 'de';
    const home = perTitle && homeLang(words);
    if (home) return home;
    const score = {};
    let hits = 0; // parole riconosciute in almeno una lista
    Object.keys(LANG_SETS).forEach((k) => { score[k] = 0; });
    words.forEach((w) => {
      const langs = langsOf(w);
      if (langs.length) hits++;
      langs.forEach((k) => { score[k] += 1 / langs.length; });
    });
    FAR_LANGS.forEach(([k, country]) => { if (!(D && country.test(D.country)) && new Set(words.filter((w) => langsOf(w).join() === k)).size < 2) score[k] = 0; });
    const foreign = words.some((w) => langsOf(w).length && !LANG_SETS.en.has(w)), english = words.some((w) => w !== 'a' && LANG_SETS.en.has(w));
    // in un singolo titolo una sola parola non basta ("Original Sin": "sin" è anche spagnolo), e nemmeno due in un titolo lungo pieno di nomi
    if (perTitle && (hits < 2 || hits < words.length / 5)) return accentHint(words) ? 'xx' : vowelGuess(text, 0.6, 0.2);
    const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
    // non troppo incerto; tra spagnolo e portoghese, che si scrivono con le stesse regole, basta un po' di vantaggio
    const [first, top] = ranked[0], iberian = (k) => k === 'es' || k === 'pt', rival = ranked.slice(1).find(([k, n]) => !(iberian(first) && iberian(k) && n < top))[1];
    const clear = top >= 1 && !(rival > 0 && top < 1.5 * rival);
    if (clear) return ranked[0][0];
    // indizi deboli ma tutti dalla stessa parte: solo parole di lingue non inglesi ("la", "del") -> non inglese
    const other = Object.keys(score).filter((k) => k !== 'en').reduce((a, k) => a + score[k], 0);
    // serve almeno una parola che in inglese non c'è, perché "a", "no", "sin", "me" ci sono anche in inglese
    if (foreign && (english ? other >= 1.5 && other >= 2.5 * score.en : other >= 0.5)) return 'xx';
    if (other === 0 && score.en >= 0.5) return 'en';
    const guess = perTitle ? vowelGuess(text, 0.6, 0.2) : vowelGuess(text, 0.5, 0.25);
    return guess === 'xx' && score.en >= other ? 'unknown' : guess;
  }

  // lingua solo con indizi forti: scrittura, lettere tipiche, almeno 2 parole note
  function detectLangStrong(text) {
    const scr = scriptOf(text || '');
    if (scr) return scr;
    if (/[ğış]|İ/u.test(text || '') && !/[ţță]/i.test(text)) return 'tr';
    const words = langInfo(text).hints;
    if (words.includes('the')) return 'en';
    if (italianAccent(words)) return 'it';
    if (otherLang(text)) return 'other';
    if (germanLetters(text)) return 'de';
    const known = words.filter((w) => langsOf(w).length).length;
    return known >= 2 ? detectLang(text, true) : 'unknown';
  }

  // un solo indizio nel titolo ("Il Sole", "Night Drive"): parole solo inglesi e parole di altre lingue
  function langHint(text) {
    const non = {};
    let en = 0;
    langInfo(text).hints.forEach((w) => {
      const L = langsOf(w);
      if (L.length === 1 && L[0] === 'en') en++;
      else if (!L.length && OTHER_LETTERS.test(w)) non.other = (non.other || 0) + 1;
      else if (L.length && !L.includes('en')) L.forEach((k) => { non[k] = (non[k] || 0) + 1 / L.length; });
    });
    return { en, non };
  }

  // lingua di una parte del titolo, solo se è chiara
  function partLang(p) {
    const l = detectLangStrong(p), H = langHint(p);
    return l !== 'unknown' ? l : H.en && !Object.keys(H.non).length ? 'en' : '';
  }

  // parole in consonante usate anche in italiano, spagnolo e portoghese: "Bar Tropicale", "Sport Nazionale" non sono titoli inglesi
  const GUEST_WORDS = new Set(('film sport gas club autostop rock jazz blues pop punk funk folk rap trap beat hip hop dub swing twist tennis nord sud est ovest internet web bus autobus filobus omnibus tram quiz record weekend rum whisky toast smog stop tilt flash flirt sex sexy relax stress test spot ' +
    'staff standard stand bonus caos chaos cosmos lapis iris ananas virus campus corpus humus opus rebus lapsus lupus bis tris gratis set party baby hobby jolly derby rugby basket golf box ring jeans foulard croissant dessert parquet cabaret ballet robot yacht sprint start scoop gossip circus cult kitsch sos ' +
    'atlas supermarket bancomat tic tac tip tap bum zig zag clic crac cric tam album forum quorum harem show chic choc shock snob spray blackout clip videoclip deficit express fitness flop gulag habitat handicap hostess iceberg kit leasing look marketing match mix pub raid ranch rally round sandwich shopping sketch ' +
    'slip snack strip surf tank team ticket trust vamp yogurt zoom reloj bistec coñac zigzag complot flow swag dembow madrid bagdad beirut budapest').split(' '));

  // "Solar System", "Basic Channel" su un disco italiano: certe consonanti finali in italiano, spagnolo e portoghese non ci sono
  const WRONG_END = { it: /[^aeiouàèéìòùlnr]$/, es: /[bcfghjkmpqtvwx]$|[^aeou]y$/, pt: /[bcdfghjkpqtvwx]$|[^aeou]y$/ };
  const OWN_END = /[aiouàèéìòù]$|.{3}ale$|.{2}(?:ione|iore|ente|ante|evole|ibile|abile|trice)$/; // "Gran Finale"

  function wrongEndings(text, lang) {
    const all = langInfo(text).words, words = all.filter((w) => w.length > 2), R = WRONG_END[lang];
    const foreign = (w) => (!SHARED_WORDS.has(w) && langsOf(w).length > 0 && !langsOf(w).includes('en')) || (/[^\x20-\x7E]/.test(w) && !ACCENT_LOANS.test(w)); // "Anioły I Demony"
    if (LOCAL_WORDS.some(([, set]) => all.filter((w) => set.has(w)).length > 1)) return false; // "Det Snurrar I Min Skalle"
    return !!R && words.length > 1 && words.some((w) => R.test(w) && !GUEST_WORDS.has(w)) && !all.some(foreign) && !words.some((w) => OWN_END.test(w));
  }

  // "Charlie Mingus, Wally Cirillo, John La Porta": nomi e cognomi, non parole
  function isNameList(text) {
    const names = text.split(/\s*[,&]\s*/), words = langInfo(text).words;
    return names.length > 2 && names.every((n) => /^\p{Lu}\S*(?:\s+\p{Lu}\S*)+$/u.test(n.trim())) && words.filter((w) => !langsOf(w).length).length >= words.length / 2;
  }

  function sureLang(text, H) {
    if (H.en) return '';
    const w = langInfo(text).words;
    if (w.length < 2) return '';
    const hit = Object.keys(SURE_SETS).filter((k) => w.some((x) => SURE_SETS[k].has(x)));
    return hit.length === 1 ? hit[0] : '';
  }

  // "Koba La Drum", "Sube La Radio", "Friedhof Der Kuscheltiere": un articolo straniero tra due parole basta, se prima non c'è una parola inglese
  // ("Meet El Presidente") e dopo ce n'è al massimo una; "Ooh La Fever", "Eggs a La Mode", "Van Der Graaf", "Dirty LA Nights", "Hector La Rocca -
  // Drive" (artista e titolo) e i nomi intorno a "vs." restano
  const ARTICLES = new Map(Object.entries({ xx: 'la le les del una dos das', es: 'el los las', fr: 'des du une', it: 'il gli della dello delle degli', pt: 'uma', de: 'der und ein eine einen' }).flatMap(([k, v]) => v.split(' ').map((w) => [w, k])));
  const ARTICLE_RE = new RegExp("(?<![\\p{L}'])([\\p{L}']+) +(" + [...ARTICLES.keys()].join('|') + ')(?= +(\\p{L}+))', 'u');
  const NO_ARTICLE = /^(?:a|à|van|von|dj|mc|remix|mix|edit|o+h*|u+h+|a+h+|e+h+|hey|sha|cha|tra|fa|na|ba|da|do|di|ra|ta|ya|yeah)$/; // parole dopo cui non è un articolo
  const NOT_PHRASE = /(?<!\p{L})(?:the|of|and|my|your|you|for|with|from|by|at|to|is|are|we|our|this|that|vs|versus|presents?|presenta|pres|feat|ft)(?!\p{L})/u;

  function innerArticle(text) {
    const x = ARTICLE_RE.test(text.toLowerCase()) ? langText(text) : '', m = x.match(ARTICLE_RE);
    if (!m || NO_ARTICLE.test(m[1]) || NOT_PHRASE.test(x) || /\s[-–]\s/.test(x) || /[,&]/.test(x.slice(0, m.index)) || (/\p{Ll}/u.test(text) && new RegExp('(?<!\\p{L})' + m[2].toUpperCase() + '(?!\\p{L})', 'u').test(text))) return '';
    const english = (w) => langsOf(w).join() === 'en', short = (w) => !langsOf(w).length && SHORT_WORDS.has(w), words = (y) => y.replace(/'/g, '').split(/[^\p{L}]+/u).filter(Boolean);
    if (words(x.slice(0, m.index) + m[1]).some(english) || words(x).filter((w) => english(w) || short(w)).length > 1) return '';
    // "Pepe Le Pew", "Blanche Du Bois": tra due parole sconosciute, "le" e "du" stanno quasi sempre in un nome
    return /^(?:le|du)$/.test(m[2]) && ![m[1], m[3]].some((w) => langsOf(w).length || GUEST_WORDS.has(w)) ? '' : /^(?:des|das)$/.test(m[2]) && countryLangs().includes('de') ? 'de' : ARTICLES.get(m[2]);
  }

  // lingua del disco e se è affidabile: almeno 3 titoli riconosciuti per quella lingua, o indizi forti
  function releaseLangInfo() {
    const lang = guessReleaseLang();
    const titles = [D.title].concat(D.tracks.map((t) => t.title)).filter(Boolean);
    const per = titles.map((t) => detectLang(t, true));
    const n = per.includes(lang) ? per.filter((l) => l === lang || (l === 'xx' && /^(?:it|es|fr|pt|tr|id|tl)$/.test(lang))).length : 0;
    const strong = titles.filter((t) => detectLangStrong(t) === lang).length;
    return { lang, sure: !['unknown', 'xx'].includes(lang) && (n >= 3 || strong >= 2) };
  }

  // a maggioranza tra i titoli riconoscibili; con meno di 3 voti o in parità decidono tutte le parole insieme
  function guessReleaseLang() {
    const titles = [D.title].concat(D.tracks.map((t) => t.title)).filter(Boolean);
    const votes = {};
    titles.forEach((t) => { const l = detectLang(t, true); if (l !== 'unknown') votes[l] = (votes[l] || 0) + 1; });
    const en = votes.en || 0;
    const nonEn = Object.keys(votes).filter((k) => k !== 'en');
    const nonEnTotal = nonEn.reduce((a, k) => a + votes[k], 0);
    if (en + nonEnTotal < 3) return detectLang(titles.join(' ')); // troppo pochi voti
    if (en > nonEnTotal) return 'en';
    if (nonEnTotal > en) {
      const named = nonEn.filter((k) => k !== 'xx').sort((a, b) => votes[b] - votes[a]), home = named.find((k) => countryLangs().includes(k) && votes[k] * 2 >= votes[named[0]]);
      return home || named[0] || 'xx'; // quasi alla pari: la lingua del paese
    }
    return detectLang(titles.join(' '));
  }

  // modo delle maiuscole scelto nel pannello, per il titolo o per la tracklist
  function capsState(which) {
    const L = releaseLangInfo();
    const sel = which === 'tracks' ? capsTracks : capsTitle;
    const titles = [D.title].concat(D.tracks.filter((t) => t.title).map((t) => t.title));
    const base = { lang: L.lang, sure: L.sure, proof: titles.map((t) => ({ t, l: detectLang(t, true), h: langHint(t) })) };
    if (sel === 'keep') return Object.assign(base, { english: false, auto: false, hold: 'keep' });
    if (sel === 'en') return Object.assign(base, { english: true, auto: false, hold: null });
    if (sel === 'other') return Object.assign(base, { english: false, auto: false, hold: null });
    if (D.classical) return Object.assign(base, { english: false, auto: true, hold: 'classical' });
    return Object.assign(base, { english: L.lang === 'en' || L.lang === 'unknown', auto: true, hold: null });
  }

  // modalità per un singolo titolo: 'en' (inglese), 'sent' (solo iniziale), 'keep' (non toccare). In automatico decide titolo per titolo (dischi con
  // brani in più lingue); senza indizi vale la lingua della release.
  function capsModeFor(str, C) {
    const scr = scriptOf(str || '');
    if (scr === 'zz') return { m: 'keep' };
    if (scr === 'ru') return { m: 'sent', lang: 'ru' };
    if ((!C.auto && C.english) || (C.auto && isLoan(str) && inEnglish(C))) return { m: 'en' };
    if (!C.auto) {
      // "Altra lingua": tedesco con i sostantivi maiuscoli, le altre solo iniziale
      const lo = detectLangStrong(str) !== 'unknown' ? detectLang(str, true) : C.lang;
      if (lo === 'de' || (lo !== 'en' && C.lang === 'de')) return { m: 'de' };
      if (TITLE_LANGS[lo]) return { m: 'title', lang: lo };
      return { m: 'sent', lang: ['en', 'unknown'].includes(lo) ? (['en', 'unknown'].includes(C.lang) ? '' : C.lang) : lo };
    }
    let lt = detectLang(str, true);
    const article = /^(?:en|unknown)$/.test(lt) && /^(?:en|unknown|xx|it|es|fr|pt)$/.test(C.lang) ? innerArticle(str) : '';
    if (article) lt = article;
    else if (lt === 'unknown' || (C.sure && detectLangStrong(str) === 'unknown')) {
      // un solo indizio: vale se è netto, se è inglese, o se altri titoli del disco sono in quella lingua; se no decide la lingua del disco
      const H = langHint(str), sure = sureLang(str, H), non = Object.keys(H.non);
      const proof = (k) => C.proof.reduce((a, x) => a + (x.t === str || x.h.en ? 0 : x.l === k ? 1 : (x.h.non[k] || 0) >= 0.5 ? 0.5 : 0), 0);
      const best = H.en || (C.sure && C.lang === 'en') ? null : non.map((k) => [k, proof(k), H.non[k]]).filter((x) => x[1] >= 1).sort((a, b) => b[1] - a[1] || b[2] - a[2])[0];
      if (sure) lt = sure;
      else if (H.en && !non.length && vowelGuess(str, 0.6, 0.2) !== 'xx') lt = 'en';
      else if (best) lt = best[0];
      else if (wrongEndings(str, C.lang)) lt = 'en';
      // il disco intero vale solo se è sicuro, altrimenti "Perturbation Theory" diventerebbe portoghese
      else if (C.sure || lt === 'unknown') lt = C.lang;
    }
    // titolo "non inglese" senza lingua precisa: vale la lingua del disco (francese, olandese…), o quella del paese se ha regole sue
    const hints = Object.keys(langHint(str).non);
    if (lt === 'xx' && C.lang && !['en', 'unknown', 'xx'].includes(C.lang) && (!hints.length || hints.includes(C.lang))) lt = C.lang;
    if (/^(?:unknown|en)$/.test(lt) && /\bIndonesia\b/.test(D.country) && !langHint(str).en) lt = 'id';
    if (lt === 'xx') lt = (/\b(?:Indonesia|Malaysia)\b/.test(D.country) && 'id') || (/\bTurkey\b/.test(D.country) && 'tr') || (/\bPhilippines\b/.test(D.country) && 'tl') || lt;
    // ancora incerta tra lingue scritte allo stesso modo: la più probabile, per riconoscere i nomi propri ("El Río / Santa Lucía")
    if (lt === 'xx') lt = hints.filter((k) => /^(?:it|es|pt)$/.test(k)).sort((a, b) => langHint(str).non[b] - langHint(str).non[a])[0] || lt;
    if (TITLE_LANGS[lt]) return { m: 'title', lang: lt };
    // tedesco: sostantivi maiuscoli (wiki §5.5)
    if (lt === 'de') return { m: 'de' };
    if (lt === 'zz') return { m: 'keep' };
    return lt === 'en' || lt === 'unknown' ? { m: 'en' } : { m: 'sent', lang: lt };
  }

  // nomi delle lingue per il campo "Languages", come compaiono sulle pagine di Rym
  const RYM_LANG = { en: 'English', it: 'Italian', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', nl: 'Dutch', ru: 'Russian', tr: 'Turkish', id: 'Indonesian', tl: 'Tagalog' };

  // lingua per il campo Languages a partire dalla scrittura
  function scriptLang(text) {
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'Japanese';
    if (/\p{Script=Hangul}/u.test(text)) return 'Korean';
    if (/\p{Script=Han}/u.test(text)) return 'Chinese';
    if (/\p{Script=Arabic}/u.test(text)) return 'Arabic';
    if (/\p{Script=Hebrew}/u.test(text)) return 'Hebrew';
    if (/\p{Script=Thai}/u.test(text)) return 'Thai';
    if (/\p{Script=Greek}/u.test(text)) return 'Greek';
    if (/\p{Script=Devanagari}/u.test(text)) return 'Hindi';
    return '';
  }

  // lingue dei testi stimate dai titoli; niente lingua per release strumentali
  function lyricLanguages(T) {
    const styles = D.styles.concat(D.genres).join(' ').toLowerCase();
    const vocals = D.creditList.some((c) => /vocal|voice|lyrics|\brap\b|singer|\bmc\b|spoken/i.test(c.role));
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

  // =====================================================================
  // 13. TITOLO E TRACCE
  // =====================================================================
  // 8 tracce: programma di ogni brano, dai lati A-D della fonte o dalle intestazioni "Program 1"; false se non si capisce
  function readPrograms(rows) {
    const NAME = /^(?:program(?:me)?|track|side|channel)\s*(?:#\s*)?([1-4]|one|two|three|four|[A-D])$/i, number = (x) => NUM_WORDS[x.toLowerCase()] || +x || x.toUpperCase().charCodeAt(0) - 64;
    if (!/^8-Track/i.test(D.formatName) || rows.some((t) => t.mediaRow)) return false;
    let now = 0;
    const programs = rows.map((t) => {
      const m = t.header ? t.title.match(NAME) : t.pos.match(/^([A-D])\d*$|^([1-4])\.\d+$/);
      if (m) now = number(m[1] || m[2]);
      else if (!t.header && !/^\d*$/.test(t.pos)) now = 0; // un lato che un 8 tracce non ha
      return now;
    }), songs = programs.filter((n, i) => !rows[i].header);
    // ogni brano nel suo programma, e i programmi in ordine
    if (new Set(songs).size < 2 || songs.some((n, i) => !n || (i && n < songs[i - 1]))) return false;
    rows.forEach((t, i) => { if (!t.header) t.program = programs[i]; else if (NAME.test(t.title)) t.programHead = true; });
    return true;
  }

  // righe per il modulo; 8 tracce: "P1"-"P4" nel campo del numero, e sotto ogni programma i suoi brani col trattino davanti (wiki "Standards for
  // track listings" §1.4)
  function formRows(T) {
    let now = 0;
    return T.tracks.filter((t) => !t.programHead).flatMap((t) => {
      if (!t.program) return [t.extra ? '|- ' + t.title + '|' + t.dur : t.pos + '|' + t.title + '|' + t.dur];
      const head = t.program !== now ? ['P' + t.program + '||'] : [];
      now = t.program;
      return head.concat('|- ' + t.title + '|' + t.dur);
    });
  }

  // titolo e tracce pronti per Rym; le righe senza numero (opere, sezioni, "CD"/"DVD") vanno in grassetto: [b]Titolo[/b]
  function prepare() {
    const res = { title: D.title, titleEn: '', titleCat: '', tracks: D.tracks.map((t) => Object.assign({}, t, { orig: t.pos, src: t })), warn: [], capsCheck: [], featured: [], guests: [], producers: [] };
    cleanTitles(res);
    fixPositions(res);
    mergeSilence(res);
    digitalBonus(res);
    takeGuests(res);
    if (isAnalog() && (!durVinyl || durNotPrinted())) res.tracks.forEach((t) => { t.dur = ''; });
    fixCaps(res);
    if (D.classical) classicalTexts(res);
    // tracce senza titolo: "[untitled]" (wiki "Add release information" §17.1), dopo le maiuscole
    res.tracks.forEach((t) => {
      if (t.silent) t.title = '[silence]';
      else if (!t.header) t.title = t.title.replace(/^(.+?)((?:\s+\[[a-z][^\[\]]*\])*)$/, (all, x, note) => (UNTITLED.test(x.trim()) ? '[untitled]' + note : all));
    });
    addArtists(res);
    res.programs = readPrograms(res.tracks);
    res.tracks.forEach((t) => { if (t.header && t.title && !/^\[b\].*\[\/b\]$/i.test(t.title)) t.title = '[b]' + t.title + '[/b]'; });
    return res;
  }

  // testo secondo la wiki "Text formatting"
  function normText(s0) {
    let x = plainText(s0).replace(/\s-\s/g, ' - ');
    // "( Live )" -> "(Live)", "Song(Live)" -> "Song (Live)"; non "( )", "Mega(mix)"
    x = x.replace(/([(\[])\s+(?=[^\s)\]])/g, '$1').replace(/([^\s(\[])\s+(?=[)\]])/g, '$1');
    x = x.replace(/(?<=[\p{L}\p{N}!?.'"])(?<!(?:^|[^\p{L}])(?:re|pre|mega|mini|maxi))(?=[(\[](?=[\p{Lu}\p{N}])([^()\[\]]+)[)\]])/giu, (all, inner) => (VERSION_IN.test(inner) ? ' ' : ''));
    // le quadre restano solo per il testo editoriale in minuscolo ("[bonus track]", "[untitled]")
    x = x.replace(/\[([^\]]*)\]/g, (all, inner) => (/^[a-z0-9 .,'#&-]+$/.test(inner) && /[a-z]/.test(inner) ? all : '(' + inner + ')'));
    x = x.replace(/\|/g, '/');
    // "Vol.1" -> "Vol. 1" (anche Pt., No., Op., Nr., Ch., Bk., Mvt.)
    x = x.replace(/\b(Vol|Pt|No|Op|Nr|Ch|Bk|Mvt)\.(?=\d)/gi, '$1. ');
    // "It'S", "Don'T", "We'Re", "I'M" in un titolo con le minuscole: maiuscole messe dalla fonte dopo l'apostrofo
    if (/\p{Ll}/u.test(x)) x = x.replace(/(\p{Ll}'|(?<!\p{L})I'|(?<!\p{L})Y')(S|D|T|M|Ll|LL|Re|RE|Ve|VE|All|Hui)(?!\p{L})/gu, (all, a, b) => a + b.toLowerCase());
    // "RMX"/"Rmx" -> "Remix"
    x = x.replace(/\b(rmx|rmxd)\b/gi, (m) => (/d$/i.test(m) ? 'Remixed' : 'Remix'));
    // barra: sempre con gli spazi ("Intro/Song" → "Intro / Song"), non nei numeri (24/7) e in "AC/DC", "w/"
    x = x.replace(/\s*\/\s*/g, (m, off, all) => {
      const l = (all.slice(0, off).match(/[^\s\/(\["]*$/) || [''])[0], r = (all.slice(off + m.length).match(/^[^\s\/)\]"]*/) || [''])[0];
      if (!/[\p{L}\p{N}.!?')]$/u.test(l) || !/^[\p{L}\p{N}'(]/u.test(r)) return m;
      if (/\d$/.test(l) && /^\d/.test(r)) return m;
      if (/^(ac\/dc|w\/.*|b\/w|c\/w|c\/o|n\/a|v\/a|s\/t)$/i.test(l + '/' + r)) return m;
      return ' / ';
    });
    return x.replace(/\s{2,}/g, ' ').trim();
  }

  // brani in più e nascosti: nota in minuscolo tra quadre, anche se è stampata nel titolo; "(Live Bonus Track)" -> "(Live) [bonus track]" (wiki
  // "Standards for track listings" §2.8.2)
  function editorial(title0) {
    const title = /\b(?:bonus|hidden|unlisted|uncredited)\b/i.test(title0) && !/\p{Ll}/u.test(title0) ? lower(title0) : title0; // "SONG (BONUS TRACK)"
    const KIND = '(?:(bonus)(?:\\s+(?:tracks?|cuts?|songs?))?|(hidden|unlisted|uncredited)(?:\\s+(?:tracks?|cuts?|songs?))?)';
    const note = (bonus, other) => (bonus ? '[bonus track]' : /^hidden$/i.test(other) ? '[hidden track]' : '[unlisted]');
    const PLACE = '(?:japan(?:ese)?|u\\.?k\\.?|u\\.?s\\.?a?\\.?|european?|eu|german(?:y)?|french|france|australian?|canad(?:a|ian)|international|itunes|amazon|spotify|bandcamp|digital|download|cd|vinyl|lp|cassette|tape|exclusive|special|extra)';
    let m = title.match(new RegExp('^(.*\\S)\\s*[(\\[](?:' + PLACE + '\\s+(?:only\\s+)?)*(?:(.+?)[,;/\\s-]+)?' + KIND + '(?:\\s+(?:for|from|on)\\s+[^()\\[\\]]+)?[)\\]]$', 'i'));
    if (m && m[2] && ((!VERSION_IN.test(m[2]) && !UNTITLED.test(m[2])) || /(?:[+&]|\b(?:and|with|plus|incl\w*\.?))$/i.test(m[2]))) m = null; // "(The Lost Bonus Track)", "(2009 Remaster + Bonus Tracks)"
    if (m) return m[1] + (m[2] && !UNTITLED.test(m[2]) ? ' (' + m[2] + ')' : '') + ' ' + note(m[3], m[4]);
    m = title.match(/^(.*\S)\s+[-–]\s+(bonus)\s+track$/i);
    if (m) return m[1] + ' [bonus track]';
    m = title.match(/^[(\[*]?\s*(?:bonus|(hidden))\s+track\s*[)\]*]?\s*[:–-]\s*(.*\S)$/i);
    if (m) return m[2] + ' ' + note(!m[1], m[1]);
    return /^[(\[]\s*(?:untitled\s+)?hidden\s+track\s*[)\]]$/i.test(title) ? '[untitled] [hidden track]' : title0;
  }

  // toglie da titolo e tracce quello che non è titolo: testo promozionale, sigle, "Various Artists", sottotitoli generici, "(Original Mix)"
  function cleanTitles(res) {
    const songs = res.tracks.filter((t) => !t.header);
    // testo semplice: apostrofi e virgolette dritte, trattini normali, parentesi tonde, niente caratteri invisibili (wiki "Text formatting")
    res.title = normText(res.title);
    res.tracks.forEach((t) => { t.title = normText(t.title); if (!t.header) t.title = editorial(t.title); });
    // "Free Download"; "(Explicit)" dei negozi di streaming
    const store = /^(?:Apple Music|Deezer|Beatport|Bandcamp)$/.test(SRC);
    const promo = (x) => stripPromo((store && x.replace(/\s*[(\[]\s*(?:explicit|clean)(?:\s+version)?\s*[)\]]\s*$/i, '')) || x);
    res.title = promo(res.title);
    songs.forEach((t) => { t.title = promo(t.title); });
    // "Night (Ambient)" e "Night (Techno)" sono due versioni: lì il genere resta
    if (SRC === 'Bandcamp') { const bare = songs.map((t) => stripGenre(t.title)), low = bare.map((x) => x.toLowerCase()); songs.forEach((t, i) => { if (low.indexOf(low[i]) === low.lastIndexOf(low[i])) t.title = bare[i]; }); }
    takeCode(res);
    dropRepeated(res, songs);
    // V/A: "/ Various Artists", "- VA", "(V/A)", "VA - " non fanno parte del titolo, salvo che sia tutto lì
    if (D.various) {
      const VA = '(?:various artists|v\\/a|va)';
      res.title = res.title.replace(new RegExp('(?:\\s*[-–—:|/~]+\\s*[\\[(]?|\\s*[\\[(]\\s*)' + VA + '\\s*[\\])]?\\s*$|\\s+various artists\\s*$', 'i'), '').replace(new RegExp('^\\s*[\\[(]?' + VA + '[\\])]?\\s*[-–—:|/~]+\\s*', 'i'), '').trim() || res.title;
    }
    splitTranslations(res, songs);
    // sottotitoli generici da colonna sonora: li dicono già gli attributi (wiki, 2021)
    const SOUNDTRACK = /\s*(?:[(\[]\s*|[:\-–]\s+)(?:(?:the\s+)?original\s+)?(?:(?:music|songs?)\s+(?:from\s+)?(?:and\s+inspired\s+by\s+)?(?:the\s+)?(?:original\s+)?(?:motion\s+picture|film|movie|netflix\s+(?:film|series)|(?:television|tv)(?:\s+series)?|series|video\s*game|game|musical)(?:\s+soundtrack)?|(?:(?:motion\s+picture|film|movie|television|tv|series|video\s*game|game|(?:original\s+)?(?:broadway\s+)?cast)\s+)?(?:soundtrack|score|cast\s+recording)(?:\s+(?:album|recording))?)\s*[)\]]?\s*$/i;
    res.title = res.title.replace(SOUNDTRACK, '').trim() || res.title;
    // "A b/w B" -> "A / B" (wiki "Release types" §4.1)
    res.title = res.title.replace(/\s+(?:b\/w|c\/w)\s+/gi, ' / ');
    const ORIGINAL = /\s*(?:[(\[]\s*original(?:\s+(?:mix|version))?\s*[)\]]|\s[-–]\s*original(?:\s+(?:mix|version))?)\s*$/i;
    res.title = res.title.replace(ORIGINAL, '') || res.title;
    songs.forEach((t) => { t.title = t.title.replace(ORIGINAL, '') || t.title; });
  }

  // "Free Download", "Free DL", "Name Your Price" non fanno parte del titolo (salvo che il titolo sia solo quello); "New Song!", "Out Now", "Official
  // Audio" e i dati del file ("128 BPM", "24 bit", "WAV") solo tra parentesi o dopo un trattino (wiki "Standards for track listings" §2.7)
  function stripPromo(str) {
    const P = '(?:free\\s*(?:download|d\\s*\\/?\\s*l)|name\\s+your\\s+price)\\s*[!*]*';
    const Q = '(?:(?:brand\\s+)?new\\s+(?:song|track|single|ep|album|release)\\s*!+|out\\s+now\\s*!*|official\\s+(?:audio|video|music\\s+video|lyrics?\\s+video)|premiere|\\d{2,3}\\s*bpm|(?:16|24)[\\s-]?bits?|wav|mp3|flac)';
    let x = String(str || ''), prev;
    do {
      prev = x;
      x = x.replace(new RegExp('\\s*[\\[(]\\s*[*!]*\\s*(?:' + P + '|' + Q + ')\\s*[\\])]\\s*[!*]*', 'gi'), ' ')
        .replace(new RegExp('(?:\\s*[-–—:|/~*]+\\s*|\\s+)' + P + '\\s*$', 'i'), '').replace(new RegExp('\\s+[-–—|/~*]+\\s*' + Q + '\\s*$', 'i'), '')
        .replace(new RegExp('^\\s*[*!]*\\s*(?:' + P + '|premiere)\\s*[-–—:|/~]+\\s*', 'i'), '').replace(/\s{2,}/g, ' ').trim();
    } while (x !== prev);
    x = x.replace(/^[-–—:|/~]+\s+|\s+[-–—:|/~]+$/g, '').trim();
    return /[\p{L}\p{N}]/u.test(x) && !new RegExp('^' + P + '$', 'i').test(x) ? x : String(str || '');
  }

  // genere in fondo al titolo, come fanno alcuni su Bandcamp ("Night (Dub Techno)", "Night #techno #ambient"): non è titolo (wiki "Standards for
  // track listings" §2.7); "(Dub)" o "(Acid)" possono essere versioni e restano
  const GENRE = '(?:(?:deep|dub|minimal|melodic|hard|acid|detroit|raw|hypnotic|dark|atmospheric|tech|progressive|afro|lo-?fi|ambient|experimental|industrial|psychedelic|liquid|vocal|uk|italo|space|nu)\\s+)*(?:techno|house|trance|electro|ambient|drone|idm|electronica|downtempo|breakbeat|breaks|jungle|drum\\s*(?:&|and|n|\'n\')\\s*bass|dnb|d&b|dubstep|garage|hardcore|gabber|disco|synthwave|vaporwave|trap|hip[\\s-]?hop|lo-?fi|noise|post-?rock|shoegaze|edm|electronic)';
  const GENRE_TAIL = new RegExp('\\s*[(\\[]\\s*' + GENRE + '(?:\\s*(?:[,/|+&]|\\band\\b)\\s*' + GENRE + ')*\\s*[)\\]]\\s*$', 'i');

  function stripGenre(title) {
    const x = title.replace(/(?:\s+#\p{L}[\p{L}\p{N}_-]*)+\s*$/u, '').replace(GENRE_TAIL, '').trim();
    return /[\p{L}\p{N}]/u.test(x) ? x : title;
  }

  // sigla di catalogo nel titolo ("[UX009] Title", "Title (ABC-012)", "UX009 - Title"): fuori dal titolo, nel numero di catalogo
  function takeCode(res) {
    // "Berlin 99", "Volume 10", "Summer 98" sono parole: con lo spazio serve una sigla maiuscola con lo zero davanti o tre cifre, o il numero di
    // catalogo dell'etichetta
    const CODE = '([A-Za-z]{2,8}[\\s-]?\\d{2,5}[A-Za-z]?)', L = '\\s*[\\[(]\\s*', R = '\\s*[\\])]\\s*', SEP = '[-–—:|/~]';
    const sure = (code, inBrackets) => sureCode(code, inBrackets) && !/^(ep|lp|cd|dvd|vol|part|pt|no|op|mix|tape|demo|side|disc|track|bwv|kv|d)\b/i.test(code.replace(/[\s-]?\d.*$/, '')) && !/^(19|20)\d\d$/.test(code.replace(/^\D+/, ''));
    // [forma, posto della sigla, posto del titolo, tra parentesi]
    const forms = [['^' + L + CODE + R + SEP + '{0,3}\\s*(.+)$', 1, 2, true], ['^\\s*' + CODE + '\\s*' + SEP + '{1,3}\\s+(.+)$', 1, 2, false], ['^(.+?)' + L + CODE + R + '$', 2, 1, true], ['^(.+?)\\s+' + SEP + '{1,3}\\s*' + CODE + '\\s*$', 2, 1, false]];
    for (const [re, code, title, inBrackets] of forms) {
      const m = res.title.match(new RegExp(re));
      if (m && m[title].trim() && sure(m[code], inBrackets)) { res.titleCat = m[code].toUpperCase(); res.title = m[title].trim(); return; }
    }
  }

  // è davvero una sigla di catalogo? "UX009" sì, "Volume 10" no
  function sureCode(c, br) {
    const flat = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (D.labels.some((l) => l.catno && flat(l.catno) === flat(c))) return true;
    const L = (c.match(/^[A-Za-z]+/) || [''])[0], n = (c.match(/\d+/) || [''])[0];
    if (/^(volume|volumes|chapter|season|series|episode|summer|winter|spring|autumn|live|take|session|route|area|apollo|room|studio|level|phase|version|mark|class|year|covid|opus|suite|symphony|sonata)$/i.test(L)) return false;
    if (/\s/.test(c)) return L === L.toUpperCase() && L.length <= 5 && (/^0/.test(n) || (br && n.length >= 3));
    if (/-/.test(c)) return L === L.toUpperCase();
    return br || L === L.toUpperCase() || /^0/.test(n);
  }

  // titolo della release o sigla ripetuti in fondo a molte tracce ("Preasure (VA - Summer Mind 3)", "Song [CMX001]")
  function dropRepeated(res, songs) {
    const key = (x) => String(x || '').toLowerCase().replace(/^\s*(v\/a|va|various artists)\s*[-–:]\s*/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const END = /\s*(?:[(\[]([^()\[\]]+)[)\]]|\s[-–]\s+([^-–]+))\s*$/;
    const endOf = (t) => { const m = t.title.match(END); return m ? (m[1] || m[2]).trim() : ''; };
    const title = key(res.title), ends = new Map(); // finale -> { quante volte, com'è scritto }
    songs.forEach((t) => { const e = endOf(t), k = key(e); if (k) ends.set(k, { n: ((ends.get(k) || {}).n || 0) + 1, as: (ends.get(k) || {}).as || e }); });
    const isCodeEnd = (k) => /^[A-Za-z]{2,8}[\s-]?\d{2,5}[A-Za-z]?$/.test(ends.get(k).as) && sureCode(ends.get(k).as, true);
    const isTitle = (k) => title && (k === title ? /\s/.test(title) || !VERSION_WORDS.test(title) : !VERSION_WORDS.test(k) && (k.includes(title) || (title.includes(k) && k.length > 4)));
    const drop = [...ends.keys()].filter((k) => ends.get(k).n >= 2 && ends.get(k).n >= songs.length / 2 && (isTitle(k) || isCodeEnd(k) || D.labels.some((l) => key(l.catno) === k)));
    songs.forEach((t) => { if (drop.includes(key(endOf(t)))) t.title = t.title.replace(END, '').trim(); });
    const code = drop.find(isCodeEnd);
    if (code && !res.titleCat) res.titleCat = ends.get(code).as.toUpperCase(); // spazi compresi (wiki "Catalog numbers" §3)
  }

  // due lingue nello stesso titolo: "Песня = Song" (Discogs), "Күһүннүү / Autumn"
  function splitTranslations(res, songs) {
    const other = (x) => /(?!\p{Script=Latin})\p{L}/u.test(x); // scrittura non latina
    // "Canzone = Song" sì (su Discogs è la regola), "E = mc²" e "1 + 1 = 3" no
    const translated = (p) => p.length > 1 && (p.some(other) !== p.every(other) || (SRC === 'Discogs' && !p.some((x) => /[\d+*²³]/.test(x) || !/\p{L}{2}/u.test(x))));
    const title = res.title.split(/\s+=\s+/);
    if (translated(title)) {
      const rest = title.slice(1).join(' = ');
      if (other(title[0]) && !other(rest)) { res.title = title[0]; res.titleEn = capEN(rest, [D.artist, D.artistSearch]).text; }
      else res.warn.push('Il titolo ha due lingue unite da " = ": su Rym va nella scrittura principale della release, l\'eventuale traduzione inglese nel campo localizzato.');
    } else if (other(res.title)) {
      res.warn.push('Titolo in scrittura non latina: nel campo "localized to English" metti la traduzione ufficiale o una traslitterazione standard (mai una traduzione automatica).');
    }
    // nelle tracce la traduzione va tra parentesi ("Add release information" §17.2)
    songs.forEach((t) => {
      const eq = t.title.split(/\s+=\s+/), sl = t.title.split(/\s+\/\s+/);
      if (translated(eq)) t.title = eq[0] + ' (' + eq.slice(1).join(' / ') + ')';
      else if (sl.length === 2 && other(sl[0]) && !other(sl[1]) && /\p{L}/u.test(sl[1])) t.title = sl[0] + ' (' + sl[1] + ')';
    });
  }

  // contenuti in più, col trattino e senza numero: la parte per computer di un CD, sotto "Enhanced Content" e solo con audio e video; gli extra di un
  // video (wiki "Standards for track listings" §6 e §7.1.1)
  function extraContents(res) {
    res.tracks.forEach((t) => { t.extra = t.src.extra = false; });
    const isVideo = (name) => VIDEO_FMTS.includes(FORMAT[name]), videoPos = /^(?:dvd|blu-?ray|bd|vhs|vcd|ld)\b/i;
    const allVideo = D.formatsAll.length ? D.formatsAll.every((f) => isVideo(f.name) || isContainer(f)) : isVideo(D.formatName);
    const someVideo = allVideo || D.formatsAll.some((f) => isVideo(f.name));
    const pc = !someVideo && /^(?:CD|CDr|SACD|HDCD)$/.test(D.formatName), enhanced = D.descriptions.concat(D.formatTexts).some((x) => /enhanced|cd[\s-]?(?:extra|plus|rom)/i.test(x));
    if (!pc && !someVideo) return;
    const PC_HEAD = enhanced ? /\b(?:enhanced|cd-?rom|multimedia|computer|data|quicktime|videos?|visuals?)\b/i : /\b(?:enhanced\s+(?:cd|content|section|part|tracks?|videos?|portion)|cd-?rom|multimedia|quicktime)\b/i;
    const PC_POS = /^(?:videos?|cd-?rom|data|multimedia|enhanced|mpe?g|avi|quicktime)(?:\s+track)?\s*[-.:]?\s*\d*$/i;
    const EXTRA_HEAD = /^(?:(?:dvd|blu-?ray|vhs)\s*[:-]?\s*)?(?:(?:the\s+)?extras?|bonus(?:es)?|(?:bonus|special|extra|additional)\s+(?:features?|materials?|contents?|footage|videos?|extras?|clips?|films?|chapters?)|supplements?|supplementa(?:l|ry)\s+materials?)\s*:?$/i;
    const EXTRA_POS = /^(?:(?:dvd|blu-?ray)[\s-]*)?(extra|bonus|special(?:\s+features?)?)s?\s*[-.:]?\s*\d*$/i;
    // altre parti del contenuto per computer, dopo la prima
    const PC_MORE = /\b(?:photos?|pictures?|images?|gallery|web|links?|internet|lyrics|interviews?|extras?|bonus|videos?|audio|games?|screen\s*savers?)\b/i;
    let head = null, section = false, disc = '';
    const rows = res.tracks, picked = new Set(), under = new Map(); // traccia -> la sua intestazione
    rows.forEach((t) => {
      if (t.header) { head = t; section = (pc ? PC_HEAD : EXTRA_HEAD).test(t.title.trim()) || (pc && section && PC_MORE.test(t.title)); disc = ''; return; }
      const p = t.pos.trim(), no = (p.match(/^\D*(\d+)[-.]\d/) || [])[1] || '';
      if (section && !pc && disc && no !== disc) section = false; // gli extra finiscono col loro disco
      disc = no;
      const onVideo = allVideo || videoPos.test(p) || videoPos.test(t.mediaHint || '');
      under.set(t, head);
      if (pc ? section || PC_POS.test(p) : onVideo && (section || EXTRA_POS.test(p))) picked.add(t);
    });
    // non se tutto il disco (o il DVD) è fatto così: allora è il contenuto principale
    const main = rows.filter((t) => !t.header && !picked.has(t) && (pc || allVideo || videoPos.test(t.pos.trim()) || videoPos.test(t.mediaHint || '')));
    if (!picked.size || !main.length) return;
    const NOT_AV = /\b(?:photos?|photographs?|pictures?|images?|(?:photo|picture|image|art)\s*galler(?:y|ies)|gallery|slide\s*show|web\s*(?:links?|site)|links?|website|internet|lyrics|biograph(?:y|ies)|bio|discograph(?:y|ies)|screen\s*savers?|wall\s*papers?|desktop|artwork|booklet|credits|games?|e-?cards?|software|liner\s+notes|pdf|text|icons?)\b/i;
    const AV = /\b(?:videos?|clips?|film|movie|trailer|interviews?|documentary|audio|live|mix|remix|making\s+of|performance|footage|songs?|tracks?)\b/i;
    const gone = [], out = [], heads = new Set([...picked].map((t) => under.get(t)).filter((h) => h && [...under].every(([t, x]) => x !== h || picked.has(t))));
    let titled = false;
    rows.forEach((t) => {
      if (pc && t.header && (heads.has(t) || (PC_HEAD.test(t.title) && ![...under.values()].includes(t)))) return; // un'intestazione sola
      if (!picked.has(t)) { out.push(t); return; }
      t.src.extra = true; // non conta per il tipo di release
      if (pc && NOT_AV.test(t.title) && !AV.test(t.title)) { gone.push(t.title); return; }
      if (pc && !titled) { out.push({ pos: '', title: 'Enhanced Content', dur: '', header: true, fixed: true }); titled = res.enhanced = true; }
      if (!pc && !titled && !(under.get(t) && EXTRA_HEAD.test(under.get(t).title.trim()))) { out.push({ pos: '', title: /^bonus/i.test((t.pos.trim().match(EXTRA_POS) || [])[1] || '') ? 'Bonus' : 'Extras', dur: '', header: true, fixed: true }); titled = true; }
      t.pos = ''; t.extra = true;
      out.push(t);
    });
    res.tracks = out;
    if (gone.length) res.warn.push('Enhanced CD: Rym vuole solo audio e video. Non inseriti: ' + gone.join(', ') + '.');
  }

  function fixPositions(res) {
    extraContents(res);
    const { rows, oddSides, skipped } = normPositions(res.tracks);
    res.tracks = rows;
    if (skipped.length) res.warn.push('Numeri saltati sulla fonte: ' + skipped.join(', ') + '. Se invece manca una traccia, aggiungila.');
    if (oddSides) res.warn.push('Lati stimati (tracce dispari, il lato A ne ha una in più): verifica sul disco.');
  }

  // tracce mute di fila ("[silence]", "(Silent Track)"): una sola, con le durate sommate; "Silence" da solo è un titolo normale. Le righe "(no
  // audio)" non si elencano
  function mergeSilence(res) {
    const quiet = (t) => !!t && !t.header && /^[(\[]\s*(silence|silent( track)?)\s*[)\]]$/i.test(t.title.trim());
    const named = (t) => !!t && !t.header && /^(silence|silent track|blank)$/i.test(t.title.trim());
    const rows = res.tracks, out = [];
    for (let i = 0; i < rows.length;) {
      const kind = quiet(rows[i]) ? quiet : named(rows[i]) ? named : null;
      let j = i + 1;
      while (kind && kind(rows[j])) j++;
      out.push(rows[i]);
      if (kind === quiet || (kind && j - i >= 3)) {
        rows[i].title = '[silence]'; rows[i].silent = true;
        if (j - i > 1) rows[i].dur = secToTime(rows.slice(i, j).reduce((sum, t) => sum + (durSec(t.dur) || 0), 0));
        i = j;
      } else i++;
    }
    res.tracks = out.filter((t) => t.header || !/^[(\[]?\s*no audio\s*[)\]]?$|^[(\[]\s*blank\s*[)\]]$/i.test(t.title.trim()));
  }

  // bonus digitali (codice di download): intestazione "Digital Bonus Track(s)" e numerazione propria (wiki "Release attributes" §2.1)
  function digitalBonus(res) {
    const at = res.tracks.findIndex((t) => t.header && /(digital|download|mp3|file)/i.test(t.title) && /bonus/i.test(t.title));
    if (at < 0) return;
    const after = res.tracks.slice(at + 1), next = after.findIndex((t) => t.header);
    const bonus = next < 0 ? after : after.slice(0, next);
    if (!bonus.length) return;
    const others = res.tracks.filter((t) => !t.header && !bonus.includes(t));
    res.tracks[at].title = bonus.length === 1 ? 'Digital Bonus Track' : 'Digital Bonus Tracks';
    res.tracks[at].fixed = true;
    if (others.some((t) => /^[A-Z]/.test(t.pos))) bonus.forEach((t, k) => { t.pos = String(k + 1); });
    else {
      const several = others.some((t) => /^\d+\./.test(t.pos));
      if (!several) others.forEach((t) => { t.pos = '1.' + t.pos; });
      const last = several ? Math.max(...others.map((t) => parseInt(t.pos, 10) || 1)) : 1;
      bonus.forEach((t, k) => { t.pos = (last + 1) + '.' + (k + 1); });
    }
    res.warn.push('Bonus digitali: la wiki si contraddice (2018: non elencarli; pagina attributi: solo i brani in più, sotto "Digital Bonus Tracks"). Se i brani sono gli stessi del disco, toglili.');
  }

  // "feat."/"with"/"prod. by" nei titoli: per Rym vanno nei crediti, il nome del remix resta
  function takeGuests(res) {
    const FEAT_BR = /\s*[(\[]\s*(?:feat\.?|ft\.?|featuring)\s+([^)\]]+?)\s*[)\]]/gi;
    const WITH_BR = /\s*[(\[]\s*(?:with\s+|w\/\s*)([^)\]]+?)\s*[)\]]/gi;
    const WITH_END = /\s+[wW]\/\s*(\p{Lu}[^()\[\]]*?)(?=\s*[(\[]|\s*$)/u; // "Song w/ Zoe"
    // "Song feat. X (Y Remix)", "Song feat. X - Extended Mix": resta la versione; "No Mean Feat for Him" e "6 ft Under" non sono ospiti
    const FEAT_END = /\s+(?:[Ff][Ee][Aa][Tt]\.|[Ff][Tt]\.|[Ff]eaturing|FEATURING|(?:[Ff]eat|FEAT)(?=\s+(?!(?:[Oo][Ff]|[Ff][Oo][Rr]|[Ii][NnSs]|[Tt][Oo]|[Ww]as|[Tt]hat|[Bb]y|[Oo]n|[Aa]t|[Ff]rom)\b)\p{L})|(?<!\d\s*)[Ff]t(?=\s+\p{Lu}(?!orth\b)))\s+([^()\[\]]+?)(?=\s*[(\[]|\s+[-–]\s+|\s*$)/u;
    const FEAT_IN = /([(\[][^()\[\]]*?)\s+(?:feat\.?|ft\.?|featuring)\s+([^()\[\]]+?)\s*([)\]])/gi; // "(Y Remix feat. X)"
    const PROD_BR = /\s*[(\[]\s*prod(?:\.|uced)?(?:\s+by)?\s*[.:]?\s+([^)\]]+?)\s*[)\]]/gi; // "(prod. by X)", "[Produced by X]"
    // "(with Dua Lipa)" sì, "(With You)", "(With Strings)" no
    const known = releaseNames();
    const isGuest = (who, lowerWith) => {
      if (splitNames(who).some((n) => known.includes(nameKey(n)))) return true;
      if (!lowerWith && !/^(Apple Music|Deezer|Beatport)$/.test(SRC)) return false;
      if (/^(a|an|the|my|your|his|her|our|their|you|me|us|him|them|it|no|all|every|some|this|that|or)\b/i.test(who) && !/^the\s+\p{Lu}/u.test(who)) return false;
      if (/\b(strings?|orchestra|choir|piano|vocals?|lyrics|intro|outro|love|commentary|beats|drums|dub|hook|you|me)\b/i.test(who)) return false;
      return /^\p{Lu}|^\d/u.test(who);
    };
    // "(A ft. B Remix)": A e B hanno fatto insieme la versione, non sono ospiti del brano
    const VERSION_END = /\b(?:remix(?:es|ed)?|re-?mix|rmx|re-?edit|edit|re-?work(?:ed)?|dub|mix|version|vip)(?:\s+(?:pt\.?\s*)?\d+)?$/i;
    const take = (title, pos) => {
      const put = (list, who) => { if (pos != null) res[list].push({ who: who.trim(), pos }); }; // null: riga senza numero
      const cut = (x, re, list) => { const m = x.match(re); if (!m || !m.index) return x; put(list, m[1]); return x.slice(0, m.index) + x.slice(m.index + m[0].length); };
      let x = title.replace(FEAT_BR, (all, who) => (VERSION_END.test(who.trim()) ? all : (put('featured', who), '')))
        .replace(FEAT_IN, (all, a, who, b) => (VERSION_END.test(who.trim()) ? all : (put('featured', who), a + b)))
        .replace(PROD_BR, (all, who) => (put('producers', who), ''))
        .replace(WITH_BR, (all, who) => (isGuest(who.trim(), /[(\[]\s*w(?:ith|\/)/.test(all)) ? (put('guests', who), '') : all));
      x = cut(cut(x, FEAT_END, 'featured'), WITH_END, 'guests').replace(/\s{2,}/g, ' ').trim();
      return /[^\s()\[\]–—-]/.test(x) ? x : title; // mai un titolo vuoto
    };
    res.title = take(res.title, '');
    res.tracks.forEach((t) => { if (!t.header) t.title = take(t.title, t.extra ? null : t.pos); });
  }

  // maiuscole di titolo e tracce, titolo per titolo secondo la lingua
  function fixCaps(res) {
    const Ct = capsState('title'), Cr = capsState('tracks');
    if (Ct.hold === 'classical' && Cr.hold === 'classical') {
      res.warn.push('Classica: maiuscole lasciate come sulla fonte (le opere seguono regole proprie). Controllale, oppure scegli una modalità.');
      return;
    }
    // nomi da rispettare: artista ed etichetta; dai crediti e dalle tracce solo quelli di più parole
    const several = (n) => /\S\s+\S/.test(n);
    const names = [...new Set([D.artist, D.artistSearch].concat(D.artistsList.map((a) => a.name), D.creditList.flatMap((c) => [c.name, c.printed]).filter(several), D.tracks.flatMap((t) => t.artists).map(clean).filter(several), D.labels.map((l) => clean(l.name))).filter(Boolean))].sort((a, b) => b.length - a.length);
    const rows = res.tracks.filter((t) => !t.mediaRow && !t.fixed); // le righe "CD"/"DVD" e "Digital Bonus Tracks" restano così
    // sigla tutta maiuscola ("JGL", "N.W.O.") in una tracklist che non lo è: resta com'è (wiki §3.3)
    const someLower = rows.some((t) => !t.header && /\p{Ll}/u.test(t.title));
    const shortCaps = (x) => { const w = x.trim().split(/\s+/); return someLower && /\p{Lu}/u.test(x) && !/\p{Ll}/u.test(x) && w.length <= 2 && w.every((y) => isAcronym(y, Cr.lang)); };
    const loudNames = new Set(names.filter((n) => /^\p{Lu}[\p{Lu}'’]+$/u.test(n))), odd = new Set();
    // "(Radio Edit)", "- Single Version": maiuscole inglesi
    const isVersion = (x) => VERSION_IN.test(x) && !FOREIGN_VERSION.test(x) && !/(?!\p{Script=Latin})\p{L}/u.test(x);
    const versions = (x) => x.replace(/([(\[])([^()\[\]]+)([)\]])/g, (all, a, inner, b) => (isVersion(inner) ? a + capEN(inner, names).text + b : all))
      .replace(/(\s-\s)([^()\[\]]+)$/, (all, dash, tail) => (VERSION_TAIL.test(tail) && isVersion(tail) && !Object.keys(langHint(tail).non).length ? dash + capEN(tail, names).text : all));
    const flags = new Set();
    let foreign = false;
    // gli accenti si rimettono solo se la lingua è sicura
    const accents = (str, lang, C) => ((C.sure && C.lang === lang) || detectLangStrong(str) === lang ? restoreAccents(str, lang) : str);
    const fix = (str0, C, isTrack) => {
      let str = str0;
      if (C.hold) return str;
      // note tra quadre: restano minuscole
      const note = str.match(/^(.*?)(\s*\[[a-z][^\[\]]*\](?:\s+\[[a-z][^\[\]]*\])*)$/);
      if (note) return (note[1] && fix(note[1], C, isTrack)) + note[2];
      // "Girl(s)", "(S)he": parentesi dentro una parola
      const inWord = str.replace(/(?<=\p{L})\((\p{Ll}+|\p{Lu}{1,4})\)|\((\p{L}{1,4})\)(?=\p{Ll})/gu, (all, a, b) => '\uE000' + (a || b) + '\uE001');
      if (inWord !== str) return fix(inWord, C, isTrack).replace(/\uE000/g, '(').replace(/\uE001/g, ')');
      if (/^s\/t$/i.test(str)) return 'S/T';
      // "THE END (Kim Remix)": la parte tutta maiuscola fuori dalle parentesi si sistema da sola
      const cp = str.match(/^([^()\[\]]*\p{Lu}[^()\[\]]*?)(\s*[(\[].*)$/u);
      if (cp && !/\p{Ll}/u.test(cp[1]) && /\p{Ll}/u.test(cp[2]) && cp[1].replace(/[^\p{L}]/gu, '').length >= 3 && !shortCaps(cp[1])) {
        const head = fix(cp[1], C, isTrack), all = fix(lower(cp[1]) + cp[2], C, isTrack);
        if (head.length === cp[1].length) return head + all.slice(cp[1].length);
      }
      if (isTrack && shortCaps(str)) return str;
      // "La dolce vita (The Sweet Life)": parti in lingue diverse, ognuna con le sue regole
      const parts = str.split(/(\s*[()\[\]]\s*|\s+[/-]\s+)/), langs = parts.map((p, i) => (i % 2 || VERSION_IN.test(p) ? '' : isNameList(p) ? 'en' : partLang(p) || (!i && !/[-–]/.test(parts[1]) && innerArticle(p)))).filter(Boolean);
      if (C.auto && langs.includes('en') && langs.some((l) => l !== 'en')) return parts.map((p, i) => (i % 2 || !/\p{L}/u.test(p) ? p : fix(p, C, isTrack))).join('');
      const { m, lang } = capsModeFor(str, C);
      if (m !== 'keep') str = calmCaps(str, m === 'de' ? 'de' : lang || 'en', loudNames, odd);
      let out = str;
      if (m === 'en') { const r = capEN(str, names); r.flags.forEach((f) => flags.add(f)); out = r.text.replace(PLACE_RE, (all, pre, n) => pre + PLACES.get(n.toLowerCase())).replace(LOAN_DE, (all, w, de) => w + de.toLowerCase()).replace(LOAN_RE, asLoan); }
      else if (m === 'title') out = versions(capEN(str, names, lang).text);
      else if (m === 'sent') out = versions(capSentence(accents(str, lang, C), names, lang));
      else if (m === 'de') out = versions(capGerman(accents(str, 'de', C), names));
      else if (str) foreign = true;
      // traduzione latina tra parentesi in un titolo non latino: maiuscole inglesi
      if (scriptOf(str)) out = out.replace(/\(([^()]*)\)/g, (all, inner) => (!/(?!\p{Script=Latin})\p{L}/u.test(inner) && /\p{L}/u.test(inner) ? '(' + capEN(inner, names).text + ')' : all));
      return out.replace(/([(\[][^()\[\]]*\s)(feat|ft)\.?(?=\s)/gi, (all, a, f) => a + f.toLowerCase() + '.'); // "(A ft. B Remix)"
    };
    keepInner = sourceSentence();
    res.title = fix(res.title, Ct);
    rows.forEach((t) => { t.title = fix(t.title, Cr, !t.header); });
    if (foreign) res.warn.push('Titoli in scritture non latine lasciati come sulla fonte: controllali a mano.');
    // "in", "on", "by"…: minuscolo se preposizione, maiuscolo se avverbio ("Keep On Rockin'")
    // e le parole tutte maiuscole che potrebbero essere sigle
    res.capsCheck = [...flags, ...odd];
  }

  // parole che indicano una versione, tra parentesi: sempre maiuscole inglesi, anche in un titolo in un'altra lingua
  const VERSION_IN = /\b(remix|remixed|mix|dub|edit|re-edit|rework|version|instrumental|original|extended|radio|club|vocal|reprise|live|demo|acoustic|remaster|remastered|mono|stereo|unplugged|karaoke|excerpt|outtake|alternate|take \d+|bonus track|intro|outro|interlude|medley|megamix|vip|acapella|a cappella|edition|soundtrack)\b/i;
  const VERSION_TAIL = /\b(?:remix|remixed|mix|dub|edit|version|instrumental|unplugged|live|demo|remaster|remastered|single|reprise|outtake|medley|acapella|karaoke|edition|soundtrack)(?:\s+\d+)?$/i;
  // la stessa cosa detta in un'altra lingua: "(Banda sonora original)", "(Versión remix)"
  const FOREIGN_VERSION = /(?<!\p{L})(?:banda sonora|colonna sonora|trilha sonora|bande originale|edici[oó]n|edizione|edi[cç][aã]o|versión|versione|vers[aã]o|en vivo|en directo|ao vivo|dal vivo)(?!\p{L})/iu;

  // parole di due o tre lettere: "THE END" e "SUN" sono parole, "JGL" e "KPO" sigle
  const SHORT_WORDS = new Set(('ace act add age ago aid ail aim air ale all ann amy and ant any ape arc are ark arm art ash ask ate awe axe aye bad bag ban bar bat bay bed bee beg ben bet big bin bit bob boi bow box boy bra bud bug bum bun bus but buy bye cab can cap car cat cop cow cry cub cue cup cut dad dam dan day dem den dew did die dig dim din dip dis dog dot dry dub due dug duo dye ear eat ego elf elk elm end era eva eve ewe eye ' +
    'fab fad fan far fat fax fed fee few fig fin fir fit fix flu fly foe fog for fox fry fun fur gag gap gas gay gel gem get gig gin god gon got gum gun gus gut guy gym had ham has hat hay hem hen her hey hid him hip his hit hob hog hop hot how hub hue hug hum hut ice icy ill ink inn its ivy jab jam jar jaw jaz jay jet jig jim job joe jog jon joy jug jus keg key kid kim kin kiss kit lab lad lag lap law lay lee leg leo let lid lie lip lit log lot lou love low lux ' +
    'mad man map mat max may men met mid mob mom moo mop mud mug mum nag nan nap nay net new nib nil nip nod nor not now nun nut oak oar oat odd off oil old one opt orb ore our out owe owl own pad pam pan par pat paw pay pea peg pen pep per pet pew pie pig pit ply pod pop pot pro pub pug pun pup put rag ran rap rat raw ray red rib rid rig rim rob rod roe ron rot row roy rub rug rum run rut rye ' +
    'sad sam sap sat saw say sea see set sew sex she shy sin sip sir sis sit six ski sky sly sob son soy spa spy sue sum sun tab tag tan tap tar tax tea ted ten the thy tie tim tin tip toe tom ton too top toy try tub tug two urn use van vat vet vex via vow wag war was wax way web wed wet who why wig win wit woe won woo wow yak yam yep yes yet yo you yum zap zen zip zoe zoo ' +
    'fi lo sci non pre ah ay ba be by do eh ha he hi ho if in is it ma me my na no of oh on or ow ox re so to uh um up we ya ye').split(' '));
  const isWord = (w) => SHORT_WORDS.has(w) || Object.keys(LANG_SETS).some((k) => k !== 'other' && LANG_SETS[k].has(w));

  // una parola tutta maiuscola è una sigla? Quelle note, quelle senza vocali ("KMFDM"), corte e sconosciute ("KPO") o impronunciabili ("WMMR"); le
  // altre sono parole
  const ONSET = /^(?:[bcdfghjklmnpqrstvwxyz]?|bh|bl|br|ch|chl|chr|cl|cr|cz|dh|dj|dr|dw|dz|fj|fl|fr|gh|gl|gn|gr|gw|hj|jh|kh|kj|kl|kn|kr|kv|kw|ll|mb|mc|mn|nd|ng|nh|nj|ph|phl|phr|pf|pl|pn|pr|ps|pt|rh|sc|sch|schl|schm|schn|schr|schw|scl|scr|sf|sh|shr|sj|sk|skj|skl|skr|sl|sm|sn|sp|sph|spl|spr|sq|sr|st|stj|str|sv|sw|sz|th|thr|tj|tr|ts|tsch|tw|tz|vl|vr|wh|wr|xh|zh|zl|zn|zw)$/;
  const CODA = /^(?:[bcdfghjklmnpqrstvwxyz]?|([bcdfgklmnprstvz])\1s?|[bcdfghkmnprtw]s|ch|cht|ck|cks|ct|cts|dt|ft|fts|gh|ght|ghts|gn|hl|hm|hn|hr|ht|ks|kt|l[bcdfgkmnpstvz]|l[dfkmpt]s|lch|lth|mb|mbs|mp|mph|mps|mpt|mt|n[cdgkstxz]|n[dgkt]s|nch|nks|nst|nth|nths|ngst|ph|phs|ps|pt|pts|r[bcdfgklmnpstvz]|r[bdfgkmnpt]s|rch|rls|rld|rlds|rnt|rsch|rst|rth|rts|rtz|sc|sch|sh|sk|sks|sm|sms|sp|sps|st|sts|tch|th|ths|ts|tsch|tz|w[dkln]|wls|wns|wth|xt)$/;
  const wordIn = (w, lang) => SHORT_WORDS.has(w) || LANG_SETS.en.has(w) || !!(LANG_SETS[lang] && LANG_SETS[lang].has(w));

  function isAcronym(w, lang) {
    if (/^\P{L}*(?!I['’]M)\p{L}(?:[.*•·'’-]\p{L})+\P{L}*$|\/|\d/u.test(w)) return !DIGIT_WORD.test(w); // "N.W.O.", "H*A*M", "G N'R", "AC/DC"
    if (/\p{L}['’]\p{L}/u.test(w)) return false; // "O'ER", "Y'ALL"
    if (/\p{L}-\p{L}/u.test(w)) return w.split('-').every((x) => x.length < 2 || isAcronym(x, lang)); // "CD-ROM", "K-POP"
    const L = w.replace(/[^\p{L}]/gu, ''), up = L.toUpperCase(), low = L.toLowerCase();
    if (L.length < 2) return !/^[IA]$/.test(L);
    // "UN", "LA", "MIA" in un titolo italiano, francese o spagnolo sono parole
    if (lang && lang !== 'en' && up !== 'AI' && !isRoman(up) && LANG_SETS[lang] && LANG_SETS[lang].has(low)) return false;
    if (ACRONYMS.has(up) || LOUD_ACRONYMS.has(up) || (isRoman(up) && !wordIn(low, 'en'))) return true;
    if (wordIn(low, lang) || NOT_ACRONYMS.has(low) || stretched(low) || /^mc\p{L}{4}/u.test(low)) return false; // "MCDONALD"
    const x = fold(low);
    return noVowels(low) || L.length <= (/\p{Script=Cyrillic}/u.test(L) ? 4 : 3) || (/^[a-z]{4,5}$/.test(x) && !(ONSET.test(x.match(/^[^aeiouy]*/)[0]) && CODA.test(x.match(/[^aeiouy]*$/)[0])));
  }

  // sigle di stati e province dopo il nome della città
  const STATES = /^(?:A[BKLRZ]|BC|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ABDEINOST]|N[BCDEHJLMSVY]|O[HKNR]|P[AE]|QC|RI|S[CDK]|T[NX]|UT|V[AT]|W[AIVY])$/;

  // parole tutte maiuscole in un titolo che non lo è ("The SOUND of Music"): maiuscole solite, salvo sigle e nomi (wiki "Capitalization" §4.2). keep
  // = nomi della release scritti così; odd = parole sconosciute, da controllare
  function calmCaps(str, lang, keep, odd) {
    if (!/\p{Ll}/u.test(str)) return str;
    const LOUD = /(?<![\p{L}\p{N}_.$@&*]|[\p{L}\p{N}]['’])\p{Lu}[\p{Lu}'’]*\p{Lu}(?:['’]\p{L}{1,2})?(?![\p{L}\p{N}_$@&*#]|-\d)|(?<![\p{L}*])\p{Lu}+\*+\p{Lu}+(?![\p{L}*])/gu;
    return str.split(/(\s*[()\[\]]\s*|\s+[-–/]\s+)/).map((seg, i) => {
      if (i % 2) return seg;
      const loud = !/\p{Ll}/u.test(seg) && (seg.match(/\p{L}{2,}/gu) || []).length > 1; // "(JOE BLOW REMIX)": parte tutta maiuscola
      const names = i && !loud ? signers(seg) : [];
      return seg.replace(LOUD, (w, at) => {
        const low = w.toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en'), before = seg.slice(0, at);
        const end = (w.match(/['’](?:[sS]|\p{Ll}\p{L}?)$/u) || [''])[0], base = w.slice(0, w.length - end.length); // "DJ's", "MC'd"
        if (keep.has(w) || keep.has(base) || names.includes(base)) return w;
        // "Una notte a LA", "Live in Portland, OR", "Live on WERS" (radio)
        if ((w === 'LA' && before.trim()) || (/,\s*$/.test(before) && STATES.test(w)) || (/^[KW]\p{Lu}{3}$/u.test(w) && /\b(?:on|at|from)\s+$/i.test(before) && !wordIn(low, lang))) return w;
        if (/\*/.test(w) || (w === 'AM' && /(?:^|\s)I\s+$/.test(before))) return low; // "F*CK", "I AM"
        if (loud ? ACRONYMS.has(base) || isRoman(w) || noVowels(base) : isAcronym(base, lang)) return base + end.toLowerCase();
        // parola corta e sconosciuta: potrebbe essere una sigla
        if (base.length < 7 && ![/['’]/g, /n?['’].*$/, /^.*['’]/].some((x) => wordIn(base.toLowerCase().replace(x, ''), lang))) odd.add(w);
        if (lang === 'de' && ![DE_SMALL, DE_ART].some((x) => x.has(low)) && !DE_ADJ.test(low) && !DE_BARE.test(low)) return w.charAt(0) + low.slice(1);
        const x = lang === 'en' ? innerCaps(low) : low;
        return x === low ? low : x.charAt(0).toUpperCase() + x.slice(1);
      });
    }).join('');
  }

  // "SOPHIE Remix", "THIRTY SECONDS TO MARS Edit": di chi firma la versione resta il nome com'è scritto; "EXTENDED Mix" no
  function signers(seg) {
    if (!/\b(?:remix|mix|dub|edit|re-?edit|re-?work|version|vip|flip|bootleg)\b/i.test(seg)) return [];
    const generic = (x) => V_WORDS.has(x) || x.split('-').every((y) => V_WORDS.has(y));
    const groups = seg.match(/(?<!\p{L})[\p{Lu}'’-]{2,}(?!\p{Ll})(?:[\s&]+[\p{Lu}'’-]+(?!\p{Ll}))*/gu) || [];
    return groups.filter((x) => !x.toLowerCase().split(/[\s&]+/).every(generic)).flatMap((x) => x.split(/[\s&-]+/)).map((x) => x.replace(/['’]S?$/, ''));
  }

  // "Artista - Titolo" (trattino corto con gli spazi) nei V/A, negli split e dove le tracce hanno artisti propri (wiki "Add a release" §4); gli
  // ospiti restano nei crediti
  function addArtists(res) {
    const RM = releaseMode(), shared = RM.mode === 'va' || RM.mode === 'split' || (RM.mode === 'mixed' && D.various), boot = bootRemixes();
    if (!shared && !RM.trackArtists) return;
    const by = (t) => (boot && boot.remixers.length ? boot.by.get(t.src) : t.artist); // remix non autorizzati: di chi li ha fatti
    const own = (t) => { const m = mainArtists(t).map(norm); return splitLead(t.artist).kind !== 'pres' && m.length === RM.fileUnder.length && RM.fileUnder.every((n) => m.includes(norm(n))); };
    const songs = res.tracks.filter((t) => !t.header);
    // disco di un artista con qualche ospite: le tracce sue restano senza nome
    const ownBare = !shared && RM.fileUnder.length > 0 && songs.filter((t) => !t.artist || own(t)).length * 2 >= songs.length;
    songs.forEach((t) => {
      const artist = by(t);
      if (!artist || isVarious(artist) || (ownBare && own(t))) return;
      t.led = true; // comincia col nome dell'artista: si può collegare
      const name = cutGuests(artist).name, twice = [artist, name].map((x) => x + ' - ').find((x) => t.title.toLowerCase().startsWith(x.toLowerCase())); // la fonte ripete l'artista nel titolo
      t.plain = twice ? t.title.slice(twice.length) : t.title; // senza artista: serve per il titolo proposto dei singoli
      t.title = joinNames(name) + ' - ' + t.plain;
    });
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

  // =====================================================================
  // 14. MUSICA CLASSICA
  // =====================================================================
  // wiki "Classical music"

  // crediti di composizione: vanno sulle opere, mai nei crediti della release
  const COMPOSE_ROLE = /^(composed|composer|music by|written[- ]by|lyrics by|libretto|arranged by|arranger|words by|text by|orchestrated by|transcribed by)/i;
  const COMPOSER_ONLY = /^(composed|composer|music by|written[- ]by)/i;

  // ruoli che non sono esecuzione (tecnici, grafica, note…)
  const NONPERF_ROLE = /engineer|produc|design|art direction|artwork|photo|liner|notes|master|mix|record|edit|lacquer|cover|layout|supervis|translat|illustr|compil|executive|a&r|manage|copyright|lyrics|libretto|composed|composer|written|arrang|music by|text by|words by|transcri|orchestrat|booklet|paint|graphic|typograph|cut by|transfer|restor|technician|assistant|coordinat|consultant|research|publish|sleeve|logo|concept|tape op|balance|programm|liaison|commission|dedicat|sponsor|copy|presenter|other/i;
  const ORCH_NAME = /orchest|philharmoni|symphon|sinfoni|filarm|camerata|staatskapelle|gewandhaus/i;
  const CHOIR_NAME = /choir|\bchor\b|chorus|\bcoro\b|chœur|choeur|voices|singers|cantores|schola|chorale|kantorei/i;
  const ENS_NAME = /ensemble|quartet|quartett|quatuor|cuarteto|quartetto|kwartet|\btrio\b|quintet|sextet|septet|octet|consort|players|collegium|\bduo\b|akademie|academy|soloists/i;
  const rolesOf = (c) => String(c.role).split(/,\s*(?![^\[]*\])/).map((r) => r.trim()).filter(Boolean);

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
    const { picked, ok } = rowsIn(spec, rows);
    return ok ? [...picked] : null;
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
    D.creditList.forEach((c) => {
      const roles = rolesOf(c);
      if (roles.some((r) => COMPOSER_ONLY.test(r))) add(comps, c.name, c.tracks);
      const pr = roles.filter((r) => !NONPERF_ROLE.test(r));
      if (pr.length) add(perfs, c.name, c.tracks, pr);
    });
    // artisti in copertina: compositori ("Compositore - Interpreti") o interpreti; chi compone e suona resta interprete
    const list = D.artistsList.filter((a) => !a.various && !isVarious(a.name));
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
    let t = res.title;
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
    if (t) res.title = t;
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

  // =====================================================================
  // 15. DATA DI REGISTRAZIONE
  // =====================================================================
  // date di registrazione: frasi "Recorded…" delle note, oppure la data nel titolo di un live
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
      if (a <= 12 && b > 12) push(m[3], a, b); else push(m[3], b, a); // ordine USA solo se il giorno è > 12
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

  function recordingDates() {
    const key = (d) => d.y + (d.m || '00') + (d.d || '00');
    // solo se la fonte lo dice in modo esplicito ("Recorded at…", "Registrato…"); niente righe ©/℗ né nomi come "… Recordings"
    const EXPLICIT = /\b(recorded|recording (date|session)s?|registrat[oaie]|registrazion[ei]|enregistr[ée]|aufgenommen|aufnahme|grabad[oa]|grabaci[óo]n|gravad[oa]|tracked)\b/i;
    const sentences = D.notes.split(/\n+|(?<=[.!?])\s+/).filter((x) => EXPLICIT.test(x) && !/[©℗]|\((c|p)\)|\b(copyright|phonographic)\b/i.test(x));
    let dates = sentences.flatMap((x) => datesIn(x));
    if (!dates.length && /\blive\b|\bconcert/i.test(D.title)) dates = datesIn(D.title).filter((d) => !d.weak);
    dates = dates.filter((d) => +d.y >= 1877 && (!D.year || +d.y <= +D.year));
    if (!dates.length) return null;
    dates.sort((a, b) => key(a).localeCompare(key(b)));
    const from = dates[0], last = dates[dates.length - 1];
    return { from, to: key(last) !== key(from) ? last : null };
  }

  // =====================================================================
  // 16. CREDITI
  // =====================================================================
  // ruoli ufficiali di Rym (pagina "Music roles")
  const RYM_ROLES = new Map('10-string double violin|12-string acoustic guitar|12-string baritone guitar|12-string bass|12-string electric guitar|12-string guitar|12-string lead guitar|2-row accordion|2D animator|2D design|3-row diatonic button accordion|3D animator|3D modeling|6-string bass guitar|7-string acoustic guitar|8-string guitar|A clarinet|A&R administrator|A&R chief|A&R coordinator|A&R desk|A&R director|A&R executive|A&R manager|A&R producer|A&R supervisor|accompanist|accordina|accordion|accountant|Acetone organ|acme siren|acoustic baritone guitar|acoustic bass|acoustic guitar|acoustic piano|acoustic piccolo bass|acoustic rhythm guitar|action camera|actor|ad-libs|adaptation|additional animator|additional arranger|additional art|additional backing vocals|additional bass|additional composer|additional design|additional director|additional drums|additional effects|additional engineer|additional executive producer|additional guitar|additional instrumentation|additional keyboards|additional lyricist|additional manipulation|additional mastering engineer|additional mixing engineer|additional orchestra|additional orchestration|additional overdubbing|additional percussion|additional photography|additional piano|additional post-production|additional producer|additional programming|additional rhythm arrangements|additional sound design|additional vocal arrangements|additional vocals|adjá|administrator|adufe|adungo|adungu|Aeolian harp|agogô|agoual|agwal|ajaeng|akonting|alarm clock|alboka|album title|alfaia|algoza|alperidoo|alphorn|alto balalaika|alto clarinet|alto cornamuse|alto crumhorn|alto flute|alto fluteophone|alto guitar|alto horn|alto kamancheh|alto psaltery|alto rebec|alto saxophone|alto shawm|alto trombone|alto viol|alto violin|alto vocals|altyn shoor|Aluphone|amadinda|ambisonics|amplification|amplified objects|amplified piano|amplified sitar|amyrga|analog delay|analog sequencer|analog synthesizer|analogue electronics|anandi|angklung|Anglo concertina|angular harp|animal noises|animal trainer|animated art|animation director|animation producer|animator|ankle bells|announcer|antiphony|apito|Appalachian dulcimer|arbajo|archaic fretless zithers|arched harp|archive engineer|archivist|archlute|ardin|Argentinean guitarrón|arghul|ARP|ARP Explorer I|ARP Odyssey|ARP Solina string synthesizer|arpa jarocha|arpeggione|arpegina|arrangement supervisor|arranger|art|art concept|art department|art department assistant|art direction|art manipulation|art producer|art supervisor|artist manager|artist promotion|artistic assistant|artistic director|artists and repertoire|artwork restoration|asatayak|ashiko|askavlos|assembly editor|assistant art director|assistant choreographer|assistant conductor|assistant coordinator|assistant designer|assistant director|assistant engineer|assistant executive producer|assistant grip|assistant leader|assistant manager|assistant mastering engineer|assistant producer|assistant production manager|assistant production supervisor|assistant scenographer|assistant set designer|assistant set manager|assistant vocal engineer|assistant vocal recording engineer|associate director|associate executive producer|associate music director|associate producer|atabal|atabaque|atarigane|atenteben|atmosphere|attributed|atumpan|audio restoration|aulos|author|authoring|auto-wah|autoharp|axabeba|ayoyote|aşik sazı|A♭ clarinet|A♮ clarinet|B-Bender|babatoni|back cover art|back cover photography|background actors\' coordinator|background artist|backing band|backing vocal arrangements|backing vocals|backline technician|backstage photography|backup dancer|bagpipes|Bahian gaita|Bahian guitar|bajo quinto|bajo sexto|bak|Bakhshi staccato ornamentation|balafon|balalaika|ballet dancer|balloon|Baltic psalteries|bamboo flute|bamboo saxophone|bamhum|ban-sitar|band photography|bandola|bandolim|bandolin|bandoneón|bandora|bandura|bandurria|bangzi|banjeaurine|banjo|banjola|banjolele|banjolin|bansuri|bantar|barabanka|barbat|barbiton|baritone Anglo concertina|baritone guitar|baritone horn|baritone saxophone|baritone ukulele|baritone violin|baritone vocals|barking dog|Baroque bassoon|Baroque cello|Baroque flute|Baroque guitar|Baroque harp|Baroque oboe|Baroque trumpet|Baroque viola|Baroque violin|barrel organ|barrel piano|baryton|baryton-Martin|bas|bas-prim|basolia|bass|bass Anglo concertina|bass balalaika|bass banjo|bass clarinet|bass cornamuse|bass crumhorn|bass drum|bass dulcian|bass flugelhorn|bass flugelhorn in B♭|bass flute|bass guitar|bass guitar synthesizer|bass harmonica|bass lute|bass marimba|bass moraharpa|bass nyckelharpa|bass oboe|bass pan|bass pedals|bass piano accordion|bass programming|bass psaltery|bass pulse|bass rebec|bass recorder|bass recording engineer|bass sackbut|bass santur|bass saxophone|bass synth keyboard|bass technician|bass trombone|bass trumpet|bass tuba|bass tube|bass tār|bass ukulele|bass veena|bass viol|bass violin|bass vocals|bass-baritone vocals|basset clarinet|basset horn|bassetto|basskannel|basso profondo|bassoon|basy kaliskie|bat kine|Batajón|Batajón Itotele|Batajón Iya|Batajón Okónkolo|baton|battala|batá|bawa|bawu|bayan|Bayanola|bazooka|bağlama family|baş sazı|beat box|beats|beauty stylist|bedug|begena|Belarusian duda|bell tree|bells|bena|bendir|benyol|berimbau|best boy|bhapang|bianqing|bianzhong|bijol|bilo|binioù kozh|birbynė|birch trumpet|bird call|bisernica|bishguur|biwa|bladder fiddle|blarge|blowing horn|blul|bo|boatswain\'s call|bodega|bodhrán|body percussion|boha|bolon|bombard|bombardon|bombo|bonang|bonang barung|bonang panerus|bones|bongos|book|booklet|booklet cover|booklet design|booklet photography|booklet structure|Boomwhacker|border pipes|bordonúa|botalo|botija|bottle|bottleneck guitar|boté|bougarabou|boula|bouzouki|bouzouki-guitar|bow harp|bow-shaped Jew\'s harp|bowed banjo|bowed bass guitar|bowed electric guitar|bowed glockenspiel|bowed guitar|bowed gusli|bowed lute|bowed psaltery|bowls|boîte à bourdons|braithophone|brake drum|brass|brasswinds|Brazilian fife|Brazilian guitar|breakbeats|breakdancer|breaking glass|bridge vocals|bronté|broom|brushes|BTS DP|bucium|Buddha machine|bugarabu|bugarija|bugle|buhay|buisine|bukhalo|bukkehorn|bulbul tarang|bulgari|Bulgarian tambura|bull horn|bullroarer|bungkaka|button accordion|buzuq|buzzer|byou uchi-daiko|byzaanchy|Byzantine lyra|béndré|B♭ clarinet|B♭ soprano sarrusophone|B♭ soprano saxophone|B♭ trumpet|B♭ whistle|C clarinet|C soprano saxophone|C trumpet|C whistle|c-melody saxophone|cabasa|cabrette|cacho|cadenza|caixa|caixa de folia|caja andina|caja vallenata|cajita china|Cajun accordion|cajón|calabash|Calabrian lira|caller|calligraphy|calliope|camcorder operator|cameo|camera assistant|camera control unit|camera operator|campana|campanula|can-jo|candombe drums|cantaor|cantaro|cantor|capped reeds|card design|caricature|carillon|Carlsfelder concertina|carnyx|carts|castanets|casting|casting associate|casting director|CAT synthesizer|cathedral organ|catá|cavaquinho|caxixi|caña rociera|CD player|CD prep|cedar flute|celempung|celesta|cello|cello banjo|cello da spalla|cello pan|Cellotar|Celtic harp|cetara|ceterone|cevgen|CG artist|CG director|ch\'ili|chabbaba|chadagan|chain saw|chajchas|chakhe|chalumeau|chamber organ|Chamberlin|changi|chant|chanza|chapey|Chapman Stick|character designer|charango|charanguita|charangón|chardha|charrasca|chaturangu|chelys|Chemnitzer concertina|chief director|chief planner|chief producer|chijin|child vocals|children\'s choir|Chilean guitarrón|chime tree|chincha quena|chinchín|chindon|ching|chitarra battente|chitarrone|chitravina|choghur|choir|choir organ|choirmaster|chopping and screwing|choquela|choral arrangements|choral lyricist|chord harmonica|chord organ|Chorda|chordophones|choreographer|chorus|chorus effect|chromatic accordion|chromelodeon|chuniri|churuca|chuzao shamisen|chácaras|chácharo|cigar box guitar|cimbalom|cimbasso|cimpoi|cinco|cinematographer|circuit bending|cirrampla|cithara|citole|cittern|clarin|clarinet|clarisax|clarophone|classical kemenche|claves|clavicembelo|clavichord|clavicymbalum|clavicytherium|Clavinet|claviola|Clavioline|claviorgan|claymation|clayrimba|clean vocals|CLEX|click sticks|clock|clockworks|clog dancer|clog violin|cloud-chamber bowls|clàrsach|co-arranger|co-director|co-executive producer|co-producer|co-sound producer|co-writer|cobza|cocktail drum|colascione|collage artist|Colombian gaita|Colombian tambora|color coordinator|color designer|color grading|colorist|comb|combolin|comedian|comic book|comics|Companion organ|compilation engineer|compilation producer|compiler|composer|composer coordinator|composer\'s assistant|compositing|composition|compressor|computer|computer animation|computer manipulation|computer programming|concept|concert promotion|concert timpani|concert uilleann pipes|concert ukulele|concertina|concertmaster|conch shell trumpet|condanctor|conductor|congas|Conn-o-sax|console steel guitar|consultant|contact microphone|content structure|content structure assistant|Continuum Fingerboard|contra-alto clarinet|contrabass balalaika|contrabass clarinet|contrabass flute|contrabass guitar|contrabass recorder|contrabass saxophone|contrabass trombone|contrabassoon|contraforte|contraguitar|contralto saxophone|contralto vocals|contraviola|cookbook|cooperator|coordinator|copyist|copywriter|cornamuse|cornemuse du Centre|cornet|cornett|corrugaphone|Cosmic Beam|costume assistant|costume designer|couesnophone|countertenor vocals|cover art|cover concept|cover coordinator|cover design|cover illustration|cover model|cover photography|cover styling|cow horn trumpet|cowbell|cracked everyday electronics|Cracklebox|crane operator|crash box|Craviola|creative coordinator|creative director|creative producer|creator|Cretan laouto|Cretan lyra|cristal Baschet|cromorne|crotales|crowdy-crawn|crumhorn|cruzaphone|crwth|cuatro|Cuban tres|cuica|cultrun|cumaco|cununo|cura|curator|cutting engineer|cymbals|cymbow|cümbüş|cümbüş tanbur|D whistle|da\'uli da\'uli|daejaeng|dalang|daluo|damaha|damaru|dambus|dancer|dang bipa|danso|darabukka|daruan|daudytės|davul|daxophone|dayereh|death whistle|deejay (vocals)|deff|delay|dengakubue|denshig|design|design coordinator|design director|design producer|desk|desktop publishing|devangui|devices|devil\'s fiddle|dhantal|dhog-dhog|dhol|dholak|dholki|dhyangro|dialogue editor|diatonic accordion|dictaphone|dictation machine|diddley bow|didgeridoo|Didjeribone|digital audio workstation|digital delay|digital editing|digital engineer|digital imaging technician|digital mastering|digital painting|digital reverb|digital sequencer|digital transfer|dilruba|ding|dingulator|diplica|diplipito|direct metal mastering|director|director of choreography|disc design|disc production assistant|disc production director|distortion|divan sazı|division viol|diyinruan|dizi|DJ|DJ controller|DJ mixing|djembe|djoze|Dobro|Dobro bass|dobulbash|dojo|dolceola|dolly grip|dombura|Dominican tambora|domra|donno|donso n\'goni|door spring|doshpuluur|dotar|dotar gourd lute|dotara|double|double bass|double clarinet|double flute|double reed|double second|double tenor|double-action harp|double-headed drums|doundoumba|dragon\'s teeth|dramaturge|dramyen|drawings|dressmaker|drill|driver|drone fiddle|Drone Machine|drone operator|drum arrangements|drum director|drum editing|drum kit|drum loops|drum machine|drum pad|drum programming|drum recording engineer|drum technician|drums|dual-bell trumpet|dub|ducheke|duck call|duclar|dude|duduk|dudy|duet concertina|duggi tarang|dulce melos|Dulcetina|dulcian|dulcimer|dulcitone|dulzaina|dungchen|dungdkar|dunun|dutar|duxianqin|DVD player|dvojnice|dwojnica|dùndún|düngür|EBow|echo cornet|editing|editing assistant|editorial coordinator|effects|Eigenharp|ektara|ekue|ekwe|electric autoharp|electric bandolim|electric banjo|electric baritone guitar|electric bass|electric bass dombra|electric bouzouki|electric cello|electric cellotar|electric dombra|electric grand piano|electric guitar|electric harp|electric harpsichord|electric kalimba|electric keyboard|electric mandola|electric mandolin|electric oud|electric piano|electric piccolo bass|electric rake|electric rhythm guitar|electric saw|electric saz|electric solid-body banjo|electric soprano guitar|electric spoons|electric tambourine|electric tenor guitar|electric tres|electric trombone|electric trumpet|electric ukulele|electric upright bass|electric vibraphone|electric viola|electric viola da gimbri|Electric Viola Grande|electric violin|electric zither|electric-acoustic guitar|electrical assistant|electrician|electro-theremin|electrocardiophone|electrochord|electroencephalophone|electroneddas|electronic bagpipes|electronic drums|electronic effects|electronic organ|electronic percussion|electronic piano|electronic tanpura|electronics|electronics / electromechanical devices / machines|electrophone|elong|embaire xylophone|Emulator|end-blown flutes|endangered guitar|energized surfaces|engineer|engineer coordinator|engineering|engineering supervisor|English concertina|English guitar|English horn|enhanced content creator|ensemble|equipment technician|ergek shoor|erhu|erke|erxian|esraj|esseharpa|esterilla|etching artwork|ethnographic consultant|euphonium|ever buree|EVI|ewartophone|Ewe drums|EWI|executive coordinator|executive director|executive producer|executive sound producer|executive supervisor|extra|E♭ clarinet|E♭ contrabass sarrusophone|E♭ whistle|F bass flute|F whistle|Fairlight|falsetto|fan|Fanfarlophone|fanfrnoch|Farfisa|fashion director|featured|feedback|felt piano|ferrinho|fiddlesticks|fidel płocka|field organ|field recordings|fife|fight choreographer|filimbi|filmmaker|filouphone|final engineering|finger cymbals|finger snaps|finish|fire extinguisher|first assistant camera|first assistant director|first lighting assistant|first tenor vocals|first violin|fiscorn|five string banjo|fiðla|flabiol|flabuta|flageolet|flamenco dancer|flamenco guitar|flanger|flapamba|flat-set uilleann pipes|flauta de millo|Flemish bagpipes|flexatone|flogera|floor slide|floor tom|fluba|flugelhorn|fluid piano|fluier|flumpet|flute|flute arrangements|fluteophone|flutonette|flûte d\'amour|foghorn|FOH engineer|foot stomper|foot tapping|fortepiano|fou|founder|four string banjo|four-course bouzouki|fractal art|frame drum|Franglo concertina|free reeds|French horn|fretless banjo|fretless bass|fretless guitar|fretless zither|fretted dulcimer|friction drum|friction idiophones|front cover art|front cover photography|fruja|frula|fuhun|fujara|funde|furruco|futozao shamisen|futujara|fuyara|fuzz|fyell|G clarinet|G whistle|gachi|gadulka|gaffer|gaida|gaita|gaita asturiana|gaita charra|gaita de caboclinho|gaita de foles|gaita hembra|gaita macho|gaita ponto|gaita transmontana|gajdica|gaklab|gallal|gambang kayu|Game Boy|game call|gamelan|gandang|gandharvi|gang vocals|gangkoqui|gangsa|gangsa gong|gangsa kantilan|gangsa metallophone|gangsa pemadé|ganza|gaohu|gaoyinruan|garden rake|gardon|Garifuna drum|garklein recorder|garmon|gasba|Gbedu|gemshorn|gendér|gendér barung|gendér panerus|general assistant|general producer|general sound producer|general supervisor|gentorak|geomungo|German concertina|ghatam|ghaychak|ghungroo|gidjak|gitouki|gittern|glass harmonica|glass harp|glass marimba|Glissando Headjoint flute|Glissentar|glockenspiel|glossolalia|goat horn trumpet|goblet drum|goje|gome|gong|gorosu|gottan|goura|gourd banjo|graffiti|grage|graile|gralla|gralla baixa|gralla curta|gralla dolça|gralla llarga|gralla subbaixa|gramophone|grand piano|grande bourbonnaise|grandes cornemuses du Centre|granular synthesizer|graphic design|graphics|graphics coordinator|graphics layout|graw|great bass crumhorn|great Highland bagpipes|Greek baglama|grip|groovebox|group|growls|guacharaca|guache|guan|guasá|guayo|gudastviri|gudok|guest|guest speaker|guide-chant|guitalele|guitalin|guitar|guitar loops|guitar phím lõm|guitar recording engineer|guitar synthesizer|guitar technician|guitar-o-lin|Guitaret|guitarra conchera|guitarra de golpe|guitarra-da-terra micaelense|guitarra-da-terra terceirense|guitarrino|guitarro|guitjo|guitolão|guitorgan|gumbass|gungon|guqin|gusle|gusli|gut-string guitar|guzheng|gwoka|gyaling|gyil|güira|güiro|h\'arpeggione|Hadjira|haegeum|hair stylist|hair stylist assistant|halldorophone|hambone|hammer|hammered dulcimer|Hammond organ|hand gong|hand percussion|handbells|handclaps|Hang|hapi drum|hard drives|Hardanger d\'amore|hardingfele|harmonic cannon|harmonica|harmonies|harmonium|harmony composer|harp|harp guitar|harp-lute|harpejji|harpsichord|Harryphone|harsh vocals|haute-contre|Hawaiian guitar|hayashi|head of creative|headless tambourine|headphones|hearpe|heckel-clarina|Heckelphone|hegelung|helicon|heligonka|hi-hat|hichiriki|highland hornpipe|hindehoo|hirtenschalmei|homemade instruments|hooked harp|hooligan drums|horagai|horn|horn arrangements|hosho|hosozao shamisen|host|hot fountain pen|huapanguera|hubcap|hulusi|hummel|humming|Hungarian citera|hunting horn|huobosi|huqin|hurdy gurdy|huēhuētl|hyang bipa|hype man|hyperbass flute|hyōshigi|härjedalspipa|hümmelchen|idioglottic reed|idiophones|ieta|igil|ikh khuur|illustration|ilu|image consultant|image editor|image selection|images|immersive mixing engineer|imzad|inbetween animation checker|inbetween animator|incantation|Indian harmonium|Indian slide guitar|Indian tambura|Innato flute|innenklavier|inner design|inner photography|inner sleeve photography|insert design|instructor|instrument maintenance|instrument technician|instrument tuning|instrumentation|instruments|instruments recording engineer|international marketing|interviewee|interviewer|intimacy coordinator|intonarumori|iPad|iPod|ipu|Irish bouzouki|Irish flute|Irish tenor banjo|isitontolo|itótele|iyá|jal tarang|jaleo|jam block|jaminator|jang sae-nap|janggu|Jankó keyboard|jarana huasteca|jarana jarocha|jarana primera|jarana segunda|jauram|jawbone|jawsaphone|jazzophone|jejy voatavo|jeli n\'goni|jengglong|jentreng|Jew\'s harp|jewelry|jez kernei|jib operator|jing|jouhikko|jouras|jublag|jug|jungga|junggeum|junghaegeum|junjung|jushichi-gen|jwago|jīnghú|k\'lông pút|kabosy|kabuli rebab|kacapi|kacapi indung|kacapi rincik|kachapitar|kaganu|kagurabue|kalyuka|kamalen n\'goni|kaman|kamayacha|kamānche|kane|kangling|kanjira|kanklės|kannel|kanonaki|kanrang|kantele|kanun|Kaoss Pad|karinding|karinian|kartal|kaser|kaval|kawala|kayagum|kayamb|kazoo|Kazooka|kaşık|kebero|kecrek|kecèr|kemenche|kempli|kempul|kendang lanang|kengirge|kenken|kenkeni|kenong|kepyak|kethuk|key animator|key grip|key hair stylist|key makeup|keyboard arrangements|keyboard programming|keyboard sitar|keyboard technician|keyboards|keymonica harmonica|keyolin|keytar|kha dae-kha bart|khaen|khaen baet|khaen jet|khanwe|khapchyk|khloy|khlui|khomok|khoomei|khulsan khuur|khurtal|khuuchir|kick drum|kick snare|kidumbak|kissar|kit violin|kitchen utensils|kkwaenggwari|klavifon|klaxon|klentong|knee slapping|knife|kobyz|kobza|kokiriko|kokle|kokyū|kologo|koncovka|kong vong toch|konghou|konnakol|kontra|kontrasípos duda|kopuz|kora|Korean jabara|kortholt|kotamo|koto|krachappi|krar|kroboto|kromaatiline kannel|kroncong|kse diev|kubing|kubyz|kuduhorn|kudüm|kugikly|kuhmoongo|kukkopilli|kulcapi|kulintang|kunstharmonium|kutiriba|kutirindingo|kutiro|kutiyapi|kyam|kyl kyiak|kyêma|kèn|kōauau|kūchō|kơ ní|Labanoro dūda|label assistant director|label design|label director|lagerphone|lali|lambe|lamellate Jew\'s harp|lamellophones|langden|langeleik|langspil|language consultant|language instructor|laouto|lap pedal steel guitar|lap steel|laser harp|laterna|Latin percussion|launeddas|lavta|layout|layout restoration|laúd|lead arranger|lead CG artist|lead composer|lead compositor|lead dancer|lead guitar|lead tenor vocals|lead vocals|leader|leading actor|legal|leona|lepenelauta|Leslie speaker|librettist|light board operator|lighting|lighting assistant|lighting designer|lighting director|lighting operator|limbi|line producer|liner notes|liner notes design|liner notes editor|liner notes translator|lingm|Linn LM-1|LinnStrument|liquindi|lira|lira da braccio|lirone|lithophone|litungu|liuqin|live coding|live electronics|live producer|live recording crew|live recording engineer|live sampling|live sound engineer|live vocal processing engineer|llautë|location coordinator|location manager|location scout|log drum|logger|logistics|logo|lokanga bara|lokolé|long string drone|long string instrument|loops|loudspeaker|lounga|low D whistle|low whistle|Lowrey organ|ludaya|luikku|lujon|Lumatone keyboard|lumzdelis|lur|lurk|lusheng|lute|lute guitar|lute-harpsichord|lyra|lyra viol|lyre|lyric baritone vocals|lyric tenor vocals|lyrical concept|lyricist|Lyricon|lyrics consultant|lyrics translator|låtfiol|låtmandola|Léode|lõõtspill|m\'bung m\'bung|M4|madal|magnetic cartridge|magnetic resonator piano|Mahai Metak|makeup|makeup assistant|makhoyane|makwa|male soprano vocals|MalletKAT|mallets|malta|management desk|manager|mando guitar|mandobass|mandocello|mandol|mandola|mandolin|mandolin-banjo|mandolino|mandoliny|mandolone|mandolute|mandora|mandozither|manga|mangala vadya|manicurist|manipulation|manipulation assistant|manzello|mapping|maracas|maracones|marching drums|marching trombone|marimba|marimba de chonta|marimbaphone|marimbau|marketing|marketing assistant|marketing cooperation|marketing director|marketing planner|Martinshorn|Marxophone|marímbula|masankop|masenko|mastering consultant|mastering coordinator|mastering engineer|matchbox|matófono|mazanki|mazhar|mbira|MC|media manager|medieval harp|megaphone|mejoranera|mellophone|mellophonium|Mellotron|melodeon|melodeon accordion|melodeon organ|melodica|membranophones|merchandiser|metal pipes|metallophones|metronome|Mexican guitarrón|Mexican tambora|Mexican vihuela|meydan sazı|mezzo-soprano saxophone|mezzo-soprano vocals|mi-solo guitar|Micromoog|microphone|microtonal bass guitar|microtonal electric guitar|microtonal guitar|MIDI|MIDI controller|MIDI programming|milanolo|military band|military snare drum|mime|mini 12-string guitar|MiniDisc|Minimoog|miraj|mirwās|misattribution|mixing assistant|mixing consultant|mixing coordinator|mixing engineer|mizwid|mišnice|mobile phone|model|modular synthesizer|mohan veena|mohoceño|monitor engineer|monkey stick|monochord|Monome grid|moo box|Moodswinger|Moog|Moog Liberation|Moog Taurus bass|mora-oud|moraharpa|morchunga|morin khuur|moringa|morsing|motion graphics design|motorized devices|mouth music|mouth speaker|mouthpiece|movement director|MPC|mridangam|mukkur|multi audio engineer|multi-instrumentalist|murgu|musette|musette Béchonnet|music box|music contractor|music designer|music director|music librarian|music production director|music programming|music supervisor|musical assistant|musical bow|musician coordinator|mute cornett|muyuz kernei|mwanzi|mänkeri|mùyú|müsa|n\'goni|n\'vike|nafīr|nagada|nagado-daiko|nagaswaram|Nagoya Harp|nai|nail violin|nakers|naqareh|naqos|narration|narsinga|nasal chorus|Native American flute|nattuvangam talam|natural horn|natural trumpet|nağara|ndehou|ndzedze|Nepali flute|Nepali sarangi|ney|ngoma|ngombi|nickelodeon|niju-gen|no-input mixing board|noh utai|nohkan|noise|noise generator|Northumbrian pipes|Norwegian lyre|nose flute|nose organ|Novachord|Novation Launchpad|novel|NS/Stick|Nyabinghi drums|nyangile|nyatiti|nyckelharpa|o\'ele\'n strings|objects|oboe|oboe d\'amore|oboe da caccia|ocarina|Ocean drum|ochlebky|octave mandola|octave splitter|octave violin|octobass|octophone|offline editing|okónkolo|olifant|omele méta|Omnichord|ondes Martenot|Ondioline|online editing|ophicleide|optical synthesizers|Optigan|Optron|orchestra|orchestral accompaniment|orchestral arrangements|orchestral percussion|Orchestron|organ|organetto|organistrum|orpharion|orutu|oscillator|Otamatone|oud|oungum|overdrive|overtone flute|overtone singing|ožragis|p\'iri|package coordinator|package design|packaging|packaging art direction|Paetzold recorder|page turner|pahu|paimensoittu|painting|pakhawaj|palheta|palitos|palmas|Pamiri rubab|Pamiri tanbur|Pamiri tar|pan flute|pandeiro|pandero cuadrado de Peñaparda|pandero jarocho|pandur|pandura|panduri|panhuēhuētl|pansori aniri|pansori gosu|Papoose|Paraguayan harp|parai|pardessus de viole|parkapzuk|parkour|patsu|Pedabro|pedal accordion|pedal harp|pedal keyboard|pedal piano|pedal steel guitar|pedals|pena|pencilina|penny whistle|pentarpa|penyacah|pepa|percuphone|percussion|percussion arrangements|percussion programming|percussive dance|percussive objects|percuteria|performance supervisor|performer|Persian bagpipe|phaser|Philicorda|phin|phin nam tao|phin pia|phonograph|photographic assistant|photography|phototypesetting|physiophonograph|phách|pi joom|Pianet|piano|piano accordion|piano arrangements|piano harp|piano recording engineer|piano technician|piano wire|pianola|pianolin|pibgorn|piccolo|piccolo Anglo concertina|piccolo balalaika|piccolo bass|piccolo guitar|piccolo oboe|piccolo trombone|piccolo trumpet|pickup|pifana|piffero|pifre|Pikasso guitar|pinkillo|pipa|pipe|pipe organ|piri|pistoñ|pitch pipe|pitched percussion|pito herreño|piva|pixel art|pixiphone|pkhachich|pku|placeholder art|planner|planning adviser|plastic bucket|plate reverb|plating engineer|playback engineer|Playtron|plectrum guitar|pleneras|plosive aerophones|pocket cornet|pocket trumpet|podorythmie|poet|poica|Polymoog|polyphonia harmonica|polyphonic synthesizer|pommer|pone pon|Pontic kemenche|pook|popping|portative organ|portrait photography|Portuguese cavaquinho|Portuguese guitar|positive organ|post horn|post-production|post-production assistant|post-production manager|post-production supervisor|poster design|pots|pots and pans|practice chanter|practice goose|prato-e-faca|pre-production|preaca|precision driver|premastering engineer|premixing engineer|prepared bass guitar|prepared double bass|prepared drums|prepared guitar|prepared harpsichord|prepared piano|prepared Sardinian guitar|preret|presenter|press release|prim|prima balalaika|principal bass|principal cello|principal dancer|principal flute|principal viola|prkno|Pro Tools|processing|producer|product coordinator|product design|product manager|product producer|production|production assistant|production consultant|production control|production cooperator|production coordinator|production desk|production director|production engineer|production manager|production supervisor|programming|programming assistant|project assistant|project coordination|project producer|project supervisor|Projectron|promotion chief|promotion desk|promotion supervisor|proofreader|Prophet 5|Prophet-10|props|prosvirelka|psalmodicon|psalterium|psaltery|pseudo-organ|pshina|public address technician|public relations|publicist|publisher|Puerto Rican cuatro|Puerto Rican tres|puik-puik|puili|pungi|puppet designer|puppeteer|purring|putipù|PVC pipes|pyngyr|pyrotechnician|pythagorean harp|pyzhatka|pūtōrino|qamlapsh|qanbūs|qiben|qilaut|qing|qinqin|qraqeb|quadraphant|quartara|quena|quenacho|Quindola|quinto|quinton|quitiplás|rabeca|rabel|rackett|radio|radio transmitter|raft zither|rahvakannel|rainstick|rajão|ranat ek|rap|rap arrangements|ratchet|rattle|rauschpfeife|ravanhatta|ravanne|rawap|re-editing|re-recording engineer|re-recording mixer|Reactable|reamping|rearranger|rebab|rebana|rebec|rebolo|recitation|record executive|recorder|recording assistant|recording coordinator|recording director|recording engineer|recording equipment|recording manager|recording producer|recording supervisor|recordings|redactor|reed organ|reed trumpet|regal|reissue supervisor|release operator|remastering engineer|remixer|remixing engineer|renaissance guitar|Renaissance violin|rendering|repeater|repinique|repique de mão|requinto guitar|requinto jarocho|research|resident|resistor|resonator guitar|resonator mandolin|reverb|reverse flugelhorn|reyong|rhaita|rhamani|Rhodes|rhymes|rhythm guitar|rhythm programming|rhythm section|rhythm section arranger|rhythm sticks|ribbon reed|Richter-tuned harmonica|ride cymbal|rim-blown flutes|rindik|ring modulator|riq|roadie|rocar|Roman bells|rommelpot|rondador|roneat ek|ronroco|rosem|roto-tom|rozhok|ruan|rubarp|rubber bands|rudra veena|Rumorarmonio|runner|Russian guitar|rute|ryuteki|sabar|sabar n\'der|sabaro|sac de gemecs|sackbut|saenghwang|saggeypo|salamuri|salo|salpinx|saluang|Samchillian|samica|samjuk|sample clearance|sample preparation|sampler|sampling|sanba|sandpaper blocks|sangban|sanshin|santoor|santur|sanxian|sapeh|Sardinian guitar|sarinda|sarod|saron|saron barung|saron demung|saron panerus|saron wayang|sarrusophone|sarune|sasando|sassa|satar|sato|satârâ|saung|saw|saw sam sai|saw u|saxello|saxhorn|saxobone|saxonette|saxophone|saz|sazabo|scanning|scat|scenographer|scetavajasse|scheitholt|Schrammelharmonika|schreierpfeifen|Schwyzerörgeli|schäferpfeife|score preparation|score reconstruction|Scottish smallpipes|Scottish snare drum|Scottish tenor drum|scraper|scratching|screenprint|script supervisor|scriptwriter|scythe|se|Seaboard|second assistant camera|second assistant director|second cello|second lighting assistant|second tenor vocals|second unit director|second viola|second violin|seeds|sekunda balalaika|selector|self-oscillating drum|semi-acoustic guitar|Sensory Percussion|seperewa|sequencer|sequencing|serp|serpent|serpent Forveille|serraggia|serunai|session manager|session musician|session vocalist|set builder|set designer|set dresser|set manager|setar|setor|seul|Shah Kaman|shahi baaja|shakers|shakubyōshi|shakuhachi|shamisen|shantu|shanz|shargia|shawm|shehnai|shekeres|shells|sheng|sherter|shime-daiko|shinobue|shishi-odoshi|shofar|shoor|shrieks|shuangqing|shulberry|shurangiz|shvi|shyngyrash|shō|sico|sign-language interpreter|sikulu|simbing|simsimiyya|singing bowls|single reed|single-headed dhol|single-stringed zithers|sintir|Sioux drum|sipsi|siren|sirenette|sistrum|sitar|sitar guitar|sitarla|sitello|siter|six string banjo|sixian|skratji|skudučiai|sleeve|sleeve coordinator|sleeve design|sleeve notes|sleeve photography|sleigh bells|slenthem|slide bass|slide clarinet|slide guitar|slide piano log|slide saxophone|slide whistle|slit drum|smart guitar|snare drum|social media manager|soft drink can|sogeum|sogo|sohaegeum|Solina|soloist|Soma pipe|somporing|song lang|song titles|songwriter|sopilka|sopranino clarinet|sopranino rauschpfeife|sopranino recorder|sopranino saxophone|sopranino schreierpfeifen|sopranissimo saxophone|soprano clarinet|soprano cornamuse|soprano cornet|soprano crumhorn|soprano dulcian|soprano flute|soprano guitar|soprano psaltery|soprano rebec|soprano recorder|soprano saxophone|soprano schreierpfeifen|soprano trombone|soprano violin|soprano vocals|sound|sound A&R|sound composer|sound consultant|sound coordinator|sound creator|sound designer|sound director|sound editor|sound effects|sound effects programming|sound icon|sound manager|sound operator|sound planner|sound producer|sound programming|sound sculpture|sound supervisor|sound support|souravli|source material supplier|sousaphone|Spanish guitar|Spanish vihuela|spark|special coordinator|special effects|special effects makeup|special effects supervisor|spilåpipa|spinet|spinet harpsichord|spinet piano|spinning drum|splash cymbal|spoken word|sponsor|spoons|spring drum|spring güiro|spring reverb|square piano|squeezebox|sruti box|stabule|stage director|stage engineer|stage producer|steadicam|steadicam assistant|steel drum|steel guitar|steel tongue drum|steel-string acoustic guitar|stem mastering|stereographer|stick dulcimer|stick zither|StikHarpe|stomp box|stones|story|storyboard artist|straight alto saxophone|straight tenor saxophone|street organ|string arrangements|string drum guitar|string engineer|string recording engineer|string synthesizer|strings|strings contractor|strings orchestrator|stritch|Stroh violin|structure writer|studio assistant|studio coordinator|studio personnel|stunt coordinator|stunt performer|stunt rigger|stylist|stylist assistant|stylophone|sub-contrabass balalaika|subcontrabass tubax|subtitles|subu|sueng|sugudu|suka|suling|sundatang|sundri|suona|Superbone|supervising producer|supervisor|surbahar|surdo|suupeli|Suzuki Andes|svirel|swarmandal|swarsangam|Swedish säckpipa|swing|symphonie|Synclavier|Syndrum|synthesizer|synthesizer manipulation|synthesizer operator|synthesizer pads|synthesizer programming|synthetic vocals|system engineer|sáo|sārangī|sīgǔ|t\'bel|taal|taawahekan|tabla|tabla tarang|tablak|table-top guitar|tabor|tabor pipe|tack piano|taegum|taepyeongso|Tahitian ukulele|taika|taiko|tailor|taishōgoto|talempong|talent agent|talharpa|talk box|talking drum|talutt|tam tam|tama|tamba|tambin|tambooro|tambor alegre|tambor llamador|tambor repicador|tambori|tamborim|tambour|tambouras|tambourine|tambura|tamburaško čelo|tamburello|tamburello marchigiano|tamburi|tamburica|tammorra|tanbou|tanbur|tanburag|tangent piano|tanjore|Tannerin|tantan|Taos drum|tap dancer|tap guitar|tape delay|tape loops|tape operator|tape replay keyboard|tapes|taphon|tar|tara quena|taraban|tarawangsa|Tarhu|tarija|tarima|tarka|tarol|tarota|tasha|taus|tav shvi|tavil|tañador|TB-303|tbilat|tea chest bass|technical assistant|technical director|technical production|technical supervisor|telegraph key|telenka|telephone|television|television producer|temple blocks|tenor banjo|tenor bass|tenor cornamuse|tenor cornett|tenor crumhorn|tenor drums|tenor dulcian|tenor guitar|tenor oboe|tenor pan|tenor psaltery|tenor rackett|tenor rauschpfeife|tenor recorder|tenor saxophone|tenor trombone|tenor ukulele|tenor viol|tenor violin|tenor vocals|tenora|Tenori-on|tenoroon|teponaztli|terraphone|tetsu-zutsu|teueikan|thammátama|theater organ|theorbo|theremin|third assistant camera|third assistant director|thon|three-course bouzouki|throat singing|thumbnail designer|thunder|thunder sheet|ti bwa|tianqin|Tibetan singing bell|tible|tifa|tilinkó|timba|timbal|timbales|timbalitos|timbrel|timpani|timple|tina|tindé|tingsha|tinya|tiorbino|tiple|tiptar|title card designer|title translation|titles|tlalpanhuēhuētl|tlapitzalli|to\'ere|TogaMan GuitarViol|tololoche|tom-tom|tonbak|Tonette|tongatong|tonkori|tonkorongh|topshur|torban|torototela|torupill|toubeleki|Touch Guitar|TouchMe|toudri|tour manager|touxian|toy clarinet|toy drums|toy guitar|toy instruments|toy keyboard|toy piano|toy saxophone|toy synthesizer|toy trumpet|toy xylophone|toys|tracanholas|track art|track commentary|tracking engineer|traditional dhol|train whistle|transcriber|transferring|translator|transpositeur|transverse flute|transverse mirliton flutes|transverse shakuhachi|transverso|trash can|Trautonium|treatments|treble Anglo concertina|treble flute|treble recorder|treble viol|treble violin|treble vocals|trembita|tremolo|tremoloa|tres|tres-dos|triangle|tribute to|triccheballacche|tricordia|trikitixa|trimba|triple guitar pan|triple harp|tro|tromba marina|trombone|trombonium|tromboon|trombophone|trompa de Ribagorça|Tronichord|trough zither|trumpbone|trumpet|trupé|trutruca|tréculas|trống chầu|trống cơm|tsampouna|Tsugaru shamisen|tsuzumi|tuba|tubaphone|Tubax|tube|tube drums|Tubon|tubular bells|tulum|tumba|tumur khuur|tun|tungna|tungso|tuning fork|turntable|turtle shells|tussefløyte|tuyug|tuyuk shoor|txalaparta|txistu|tyamko|tympanum|typesetting|typewriter|typography|tárogató|tār|u-bolt|uchiwa-daiko|udu|ugly stick|uhadi|uilleann pipes|ukulele|umakhweyana|umtshingo|umuduri|unit still photographer|unitar|unpitched percussion|upright piano|vaccine|vacuum cleaner|valdimbula|valide trombone|valiha|valve trombone|valve-slide trombone hybrids|valved cimbasso|variable tension chordophones|Variophone|Varitone|VCR|veena|Venezuelan cuatro|Venezuelan tambora|venu|veuze|VFX|VFX coordinator|VFX creative director|VFX producer|VFX supervisor|Vibra-Slap|Vibrandoneon|vibraphone|Vibratosax|vichitra veena|video assist operator|video commissioner|video concept|video director|video editing|video post-production|video producer|video production coordinator|video technician|videographer|vielle|viol|viola|viola amarantina|viola baixo|viola bastarda|viola beiroa|viola braguesa|viola caipira|viola caiçara|viola campaniça|viola cubana|viola d\'amore|viola de cocho|viola de fado|viola dinâmica|viole d\'Orphée|Violectra|violin|violin d\'amore|violin octet family|violin uke|violino grande|violone|virginals|virtual audio producer|vision mixer|visual collage|visual coordinator|Vitar|vivo|VJ|vocal arrangements|vocal coach|vocal consultant|vocal contractor|vocal direction|vocal editor|vocal effects|vocal engineer|vocal mixing|vocal percussion|vocal producer|vocal programming|vocal recording engineer|Vocaloid|vocals|vocoder|voice actor|voice flute|volynka|vozembouch|VR producer|vuvuzela|väikekannel|Wagner tuba|wah-wah|wah-wah pedal|wah-wah tube|walaycho|waldzither|walkie-talkie|wankara|wardrobe stylist|Warr Guitar|washboard|washint|washtub bass|wassakhoumba|water drums|water flute|watercolor|Waterphone|Wavedrum|website staff|Weissenborn|Welsh bagpipes|Western concert flute|whip|whirligig|whirling aerophones|whistle|whistling|white noise|willow flute|wind chimes|wind controller|wind gong|wind machine|wind wand|winds|wine glasses|wire viola|wobble board|wolgeum|wood blocks|wood chimes|wood flute|wooden frog|wooden horn trumpet|Woodrow|woodwind arrangements|woodwinds|wrench|writer|Wurlitzer|Xaphoon|xeremia|xiao|xiaoruan|xirula|xomus|xun|xylophone|Xylosynth|yakumo-goto|yanggeum|yangqin|yatga|yaylı tanbur|yehu|yelling|yodeling|yokobue|yoochin|yotsutake|yu|yueqin|yunluo|zabumba|zabumbateria|zambomba|zampogna|zampoña|zapateado|zena|zerbaghali|Zetland pipes|zeze|zhaleika|zhonghu|zhongruan|zhu|zhuxian|zither|Zube Tube|zuffolo|zukra|zurna|złóbcoki|çeng|çifteli|çöğür saz|çığırtma|épinette des Vosges|üçtelli sazı|čelović|đàn bầu|đàn gáo|đàn môi|đàn nguyệt|đàn nhị|đàn sến|đàn t\'rưng|đàn ta lư|đàn tam|đàn tam thập lục|đàn tranh|đàn tính|đàn tứ|đàn tỳ bà|đàn đáy|ģīga|ōdaiko|ōtsuzumi|šupelka|ūžynė'.split('|').map((x) => [x.toLowerCase(), x]));

  // ruoli Discogs (senza "By") -> ruoli Rym, quando il nome è diverso
  const ROLE_MAP = { 'technician': 'technical assistant', 'digital master': 'mastering engineer', 'digital mastering': 'mastering engineer', 'master': 'mastering engineer', 'cover photo': 'photography', 'artwork & design': 'design', 'all music': 'composer', 'all tracks written': 'songwriter', 'mastered': 'mastering engineer', 'mastering': 'mastering engineer', 'remastered': 'remastering engineer', 'remastering': 'remastering engineer', 'lacquer cut': 'cutting engineer', 'cut': 'cutting engineer', 'dmm cut': 'direct metal mastering', 'mixed': 'mixing engineer', 'mixing': 'mixing engineer', 'mix': 'mixing engineer', 'assistant mixed': 'mixing assistant', 'additional mixed': 'additional mixing engineer', 'recorded': 'recording engineer', 'recording': 'recording engineer', 'engineered': 'engineer', 'assistant engineered': 'assistant engineer', 'remix': 'remixer', 'remixed': 'remixer', 'featuring': 'featured', 'voice': 'vocals', 'vocal': 'vocals', 'programmed': 'programming', 'arranged': 'arranger', 'arrangement': 'arranger', 'orchestrated': 'arranger', 'written': 'songwriter', 'songwriter': 'songwriter', 'lyrics': 'lyricist', 'words': 'lyricist', 'text': 'lyricist', 'libretto': 'librettist', 'music': 'composer', 'composed': 'composer', 'composition': 'composer', 'score': 'composer', 'artwork': 'art', 'cover': 'cover art', 'cover artwork': 'cover art', 'photo': 'photography', 'photographs': 'photography', 'paintings': 'painting', 'designed': 'design', 'sleeve design': 'sleeve design', 'illustrated': 'illustration', 'layout': 'layout', 'dj mix': 'DJ mixing', 'mixed dj': 'DJ mixing', 'turntables': 'turntable', 'scratches': 'scratching', 'turntablism': 'scratching', 'edited': 'editing', 'edit': 'editing', 'compiled': 'compiler', 'compilation': 'compiler', 'hosted': 'host', 'presented': 'presenter', 'directed': 'director', 'film director': 'director', 'narrator': 'narration', 'narrated': 'narration', 'translated': 'translator', 'translation': 'translator', 'notes': 'liner notes', 'a&r': 'artists and repertoire', 'management': 'manager', 'managed': 'manager', 'sound design': 'sound designer', 'upright bass': 'double bass', 'contrabass': 'double bass', 'acoustic bass': 'double bass', 'lap steel guitar': 'lap steel', 'shaker': 'shakers', 'beatbox': 'beat box', 'human beatbox': 'beat box', 'all instruments': 'instruments', 'synth': 'synthesizer', 'synthesizers': 'synthesizer', 'keyboard': 'keyboards', 'samples': 'sampling', 'field recording': 'field recordings', 'tape': 'tapes', 'post production': 'post-production', 'band leader': 'leader', 'bandleader': 'leader', 'choir master': 'choirmaster', 'chorus master': 'choirmaster', 'executive-producer': 'executive producer', 'producer [executive]': 'executive producer', 'additional production': 'additional producer', 'co-produced': 'co-producer', 'produced': 'producer', 'liner notes': 'liner notes', 'spoken word': 'spoken word', 'speech': 'spoken word', 'mc': 'MC', 'emcee': 'MC', 'rapper': 'rap', 'handclaps': 'handclaps', 'claps': 'handclaps' };

  // ruoli che Rym non ha e tracce dei crediti che non ci sono in tracklist, per le note nei "Dettagli"
  const unknownRoles = new Set(), oddTracks = new Set();

  // musica elettronica/club: "Written-By" resta "writer" (chi firma un brano strumentale non è un songwriter)
  const isClub = () => /\b(electronic|house|techno|electro|trance|minimal|drum n bass|drum & bass|jungle|breakbeat|breaks|dubstep|garage|disco|idm|ambient|downtempo|dance|edm|hardcore|hardstyle|bass music|club)\b/i.test(D.genres.concat(D.styles).join(' '));

  function rymRole(r) {
    const role = findRole(r);
    if (role === 'songwriter' && /^\s*written/i.test(r || '') && isClub()) return 'writer';
    return role;
  }

  function findRole(r) {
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

  // "Featuring [Guitar]", "Vocals [Guest]", "Guest Vocals" -> { kind: 'featured' | 'guest', role: 'guitar' }: vanno sulla stessa riga (wiki "Add
  // release information" §18.4)
  function guestRole(r) {
    const kindOf = (x) => (/^(?:feat\.?|featur(?:ing|ed)|featured artist)$/i.test(x) ? 'featured' : /^(?:special\s+)?guests?(?:\s+(?:artist|musician|performer|appearance|star))?$/i.test(x) ? 'guest' : '');
    const x = String(r || '').replace(/\s+/g, ' ').trim(), br = x.match(/^(.*?)\s*\[([^\]]+)\]$/), own = x.match(/^guest\s+(.+)$/i);
    if (kindOf(x)) return { kind: kindOf(x), role: '' };
    if (own && !br) return { kind: 'guest', role: rymRole(own[1]) };
    if (!br) return null;
    const inner = br[2].split(/\s*,\s*/).filter(Boolean), extra = inner.map(kindOf).find(Boolean), base = kindOf(br[1]);
    if (!base && !extra) return null;
    const rest = inner.filter((y) => !kindOf(y));
    // "Featuring [And Introducing]" non è un ruolo: nessun avviso
    if (base) { const before = new Set(unknownRoles), roles = rest.map(rymRole).filter(Boolean); unknownRoles.forEach((u) => { if (!before.has(u)) unknownRoles.delete(u); }); return { kind: base, role: roles[0] || '' }; }
    return { kind: extra, role: rymRole(br[1] + (rest.length ? ' [' + rest.join(', ') + ']' : '')) };
  }

  // tracce Discogs ("A1 to B3, B5") -> Rym: intervalli con "-" che non attraversano lati o dischi (wiki §18.3)
  function rymTracks(spec, T) {
    if (!/\d|\p{Lu}/u.test(spec || '')) return '';
    const byDisc = discTracks(spec, T);
    if (byDisc) return byDisc;
    const rows = T.tracks.filter((t) => !t.header);
    const { picked, ok } = rowsIn(spec, rows);
    if (ok && picked.size) return trackSpans(picked, rows);
    oddTracks.add(spec);
    return spec.replace(/\s+to\s+/gi, '-');
  }

  // crediti per disco ("Vol. 1 & 2", "CD1", "Disc 3-12"): un intervallo per disco, dalla prima all'ultima traccia (wiki §18.3: niente intervalli tra
  // supporti)
  function discTracks(spec, T) {
    const m = String(spec).trim().match(/^(?:vol(?:ume)?s?\.?|cds?|discs?|disks?|dvds?)\s*(.+)$/i);
    if (!m || !/^\d/.test(m[1])) return '';
    // volume -> disco dalle intestazioni ("Volume 12 …" seguita da 13.1); altrimenti volume N = disco N
    const vols = [];
    let pend = null;
    T.tracks.forEach((t) => {
      const h = t.header && String(t.title).replace(/\[\/?b\]/g, '').match(/^(?:vol(?:ume)?\.?|cd|disc|disk)\s*(\d+[a-z]?)\b/i);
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
      else if (r.length === 2 && /^\d+$/.test(r[0]) && /^\d+$/.test(r[1])) { for (let i = +r[0]; i <= Math.min(+r[1], +r[0] + 500); i++) discs.push(discOf(String(i))); }
      else if (r[0]) discs.push(discOf(r[0]));
    });
    const rows = T.tracks.filter((t) => !t.header);
    const out = [];
    for (const dsc of [...new Set(discs)]) {
      const list = rows.filter((t) => (String(t.orig || '').match(/^(\d+)[.-]\d+/) || [])[1] === dsc);
      if (!list.length) return '';
      out.push(trackSpans(list.map((t) => rows.indexOf(t)), rows));
    }
    return out.join(', ');
  }

  // indici di tracce -> "1, 2", "1-3", "A1, B2"; un intervallo vale solo tra numeri di fila sullo stesso lato o disco: il modulo rifiuta "3a-3c" e
  // "1-4" senza la 3
  function trackSpans(picked, rows) {
    const part = (p) => String(p).match(/^(.*?)([1-9]\d*)$/) || [];
    const follows = (p, q) => { const x = part(p), y = part(q); return !!x[2] && x[1] === y[1] && +y[2] === +x[2] + 1; };
    const runs = [];
    [...new Set([...picked].sort((x, y) => x - y).map((i) => (rows[i].program ? 'P' + rows[i].program : rows[i].pos)).filter(Boolean))].forEach((p) => {
      const run = runs[runs.length - 1];
      if (run && follows(run[run.length - 1], p)) run.push(p); else runs.push([p]);
    });
    // due tracce di fila: "1, 2" (come nelle release ben compilate); da tre in su "1-3"
    return runs.map((run) => (run.length > 2 ? run[0] + '-' + run[run.length - 1] : run.join(', '))).join(', ');
  }

  // "(Nome Remix)", "(A & B Re-Edit)", "(Edit by X)", "Brano - Nome Remix": chi ha fatto la versione e con che ruolo Rym
  const V_KEY = 'remix(?:ed)?|re-?mix|rmx|re-?edit|edit|re-?work(?:ed)?|dub';

  // parole che descrivono la versione, in coda al nome ("Joe Blow Extended Remix")
  const V_TAIL = /^(?:extended|vocal|vocals|instrumental|radio|club|dub|original|short|full|long|vip|acapp?ella|unreleased|alternate|alternative|alt\.?|special|bonus|mix|edit|re-?edit|version|remix|rework|rmx|reprise|\d+"|(?:19|20)\d\d|['’]\d\d)$/i;

  // parole comuni che da sole non sono un nome ("Deep Dub", "Late Night Edit")
  const V_WORDS = new Set(('the a an my your his her our in on of for from to with at and & n official album single maxi short long full extended original main vocal vocals instrumental acapella acappella radio club clubby dub dubby dubbed mix mixes remix remixed edit edited re-edit rework version reprise vip dj live studio demo early final first second third new old classic classical film movie video tv cinema clean dirty explicit uk us usa european euro digital vinyl cd tape cassette lp ep unreleased uncut uncensored promo street underground warehouse bonus special alternate alternative alt secret lost rare private exclusive limited festival party dance dancefloor floor disco house deep acid jazz jazzy funk funky soul soulful latin afro tribal dark light hard soft slow fast late night nite day morning evening afternoon summer winter spring autumn midnight sunset sunrise beach pool space spacey cosmic balearic techno trance ambient garage electro electronic breakbeat breaks break jungle minimal percussion percussive drum drums drumless bass bassline beat beats piano guitar strings string sax synth organ orchestral acoustic electric chill chillout lounge downtempo after hours afterhours warm warmup peak time tool tools super mega ultra big little mini heavy raw rough smooth sexy love summer\'s italian french german spanish english japanese american british berlin detroit chicago london paris milano roma ibiza new york part pt no vol one two three stereo mono clear dream dreamy sleepy ' +
    'hip-hop hiphop trip-hop trap dubstep dnb edm reggae reggaeton dancehall rock pop metal punk industrial gospel blues country folk swing samba salsa cumbia bachata hardcore hardstyle footwork juke grime drill amapiano gqom lofi lo-fi synthwave progressive psychedelic').split(' '));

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
    // due o più autori: "A ft. B", "A & B", "A, B & C"; "Kruder & Dorfmeister" (nomi di una parola sola, sconosciuti) resta unito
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
        // "(Rainfall Dub)": è il nome del brano
        if (!isKnown && song && (song === k || (' ' + song + ' ').includes(' ' + k + ' '))) return;
        // "(Deep Blue Dub)", "(B. Boy's Shoutin' Dub)": di solito non è una persona; solo nomi già presenti nella release
        if (/^dub$/i.test(m[2]) && !isKnown) return;
        const role = /edit/i.test(m[2]) ? 're-editing' : 'remixer';
        if (!out.some((o) => o.name === name && o.role === role)) out.push({ name, role });
      });
    });
    return out;
  }

  // righe pronte: [{ name, roles, tracks }], una per artista e gruppo di tracce
  function creditLines(T) {
    unknownRoles.clear(); oddTracks.clear();
    const vaRel = releaseMode().mode === 'va', mixed = isMixComp();
    const groups = new Map(), special = new Map();
    const rowsAll = T.tracks.filter((t) => !t.header);
    // crediti dei soli contenuti in più, che non hanno un numero ("Video 1"): su Rym non si possono indicare
    const onlyExtras = (spec) => { if (!spec || !rowsAll.some((t) => t.extra)) return false; const { picked, ok } = rowsIn(spec, rowsAll); return ok && picked.size > 0 && [...picked].every((i) => rowsAll[i].extra); };
    // posizioni Rym già pronte ("A1", "A1-A3, B1") -> righe; null se una non c'è
    const rowsAt = (text) => {
      const picked = new Set(), ix = (p) => rowsAll.findIndex((t) => t.pos === p);
      return text.split(/\s*,\s*/).filter(Boolean).every((p) => {
        const m = ix(p) < 0 && p.match(/^(.+?)-(.+)$/), a = m ? ix(m[1]) : ix(p), b = m ? ix(m[2]) : a;
        if (a < 0 || b < 0) return false;
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(i);
        return true;
      }) ? picked : null;
    };
    // righe con un compito speciale (featured, guest, producer dal titolo), col ruolo se la fonte lo lega
    const addSpecial = (name, kind, tracks, role) => splitNames(name).map(fullName).forEach((n) => {
      const k = [n.toLowerCase(), kind, role || ''].join('|');
      if (!special.has(k)) special.set(k, { name: n, kind, roles: [kind].concat(role || []), rows: new Set(), odd: [], all: false });
      const x = special.get(k), rows = tracks && rowsAt(tracks);
      if (!tracks) x.all = true; else if (rows) rows.forEach((i) => x.rows.add(i)); else x.odd.push(tracks);
    });
    // più persone in un solo nome ("Nile Rodgers, Bernard Edwards", come danno Deezer e Apple Music): una riga per persona; non si dividono i gruppi
    // ("Earth, Wind & Fire", "Bob Marley & The Wailers")
    const people = (n) => {
      const p = String(n || '').split(/\s*,\s*|\s+&\s+|\s+and\s+|\s*\/\s*|\s*;\s*/).map((x) => x.trim()).filter(Boolean);
      return p.length >= 2 && p.every((x) => /\S\s+\S/.test(x) && !/^the\s/i.test(x)) ? p : [n];
    };
    D.creditList.filter((c) => !onlyExtras(c.tracks)).flatMap((c) => people(c.name).map((name) => Object.assign({}, c, { name }))).forEach((c) => {
      const tracks = rymTracks(c.tracks, T);
      c.role.split(/,\s*(?![^\[]*\])/).forEach((r) => {
        // classica: i ruoli di composizione vanno sulle opere; gli altri ruoli della stessa persona restano
        if (D.classical && COMPOSE_ROLE.test(r.trim())) return;
        const guest = guestRole(r);
        if (guest) return addSpecial(c.name, guest.kind, tracks, guest.role);
        // nei V/A chi presenta o seleziona la raccolta è il "compiler" di Rym; in un DJ mix chi firma il mix è "DJ mixing"
        const role = COMPILER_ROLE.test(r) && !c.tracks && vaRel ? 'compiler' : mixed && !c.tracks && /^\s*mixed([\s-]by)?\s*$/i.test(r) ? 'DJ mixing' : rymRole(r);
        if (!role) return;
        const k = c.name.toLowerCase() + '|' + tracks;
        if (!groups.has(k)) groups.set(k, { name: c.name, roles: [], tracks, raw: c.tracks || '' });
        const g = groups.get(k);
        if (!g.roles.includes(role)) g.roles.push(role);
      });
    });
    // autori delle versioni dai titoli: "(Nome Remix)", "(A ft. B Rework)" -> remixer, "(Nome Edit)" -> re-editing; non le versioni dell'artista
    // stesso né chi ha già quel credito sulla fonte
    {
      const known = new Set(D.creditList.filter((c) => /remix|edit|rework|version|mix(ed)?\b.*\bversion/i.test(c.role) && !/^mixed/i.test(c.role)).flatMap((c) => [nameKey(c.name), nameKey(c.printed)]));
      const own = [D.artist, D.artistSearch].concat(D.artistsList.map((a) => a.name)).filter((x) => x && !isVarious(x)).map(nameKey);
      const made = new Map();
      // chi firma un remix può firmare anche un "Dub" nello stesso disco
      const signed = rowsAll.flatMap((t) => versionAuthors(t.plain || t.title || '')).map((v) => nameKey(v.name));
      rowsAll.filter((t) => !t.extra).forEach((t) => {
        const mine = own.concat(mainArtists(t).map(nameKey)); // un ospite può anche firmare il remix
        versionAuthors(t.plain || t.title || '', signed).forEach(({ name, role }) => {
          const k = nameKey(name);
          if (known.has(k) || mine.includes(k)) return;
          const key = k + '|' + role;
          if (!made.has(key)) made.set(key, { name: fullName(name), role, pos: [] });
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
    rowsAll.filter((t) => !t.extra).forEach((t) => cutGuests(t.artist).guests.forEach((g) => addSpecial(g.who, g.kind, t.pos)));
    T.featured.forEach((f) => addSpecial(f.who, 'featured', f.pos));
    T.guests.forEach((g) => addSpecial(g.who, 'guest', g.pos));
    (T.producers || []).forEach((g) => { if (!D.creditList.some((c) => /^produc/i.test(c.role) && nameKey(c.name) === nameKey(fullName(g.who)))) addSpecial(g.who, 'producer', g.pos); });
    const R = releaseMode();
    R.featured.forEach((n) => addSpecial(n, 'featured', ''));
    R.guests.forEach((n) => addSpecial(n, 'guest', ''));
    // "feat. X" nel titolo e "Featuring [Vocals]" nei crediti della stessa traccia: basta la riga col ruolo
    const guests = [...special.values()];
    guests.filter((x) => x.roles.length > 1).forEach((x) => guests.filter((y) => y.roles.length === 1 && y.kind !== 'producer' && y.name.toLowerCase() === x.name.toLowerCase()).forEach((y) => {
      if (y.kind === 'featured' && (y.all ? x.all : [...x.rows].some((i) => y.rows.has(i)))) x.roles[0] = 'featured';
      if (x.all) y.rows.clear(); else x.rows.forEach((i) => y.rows.delete(i));
      if (y.all ? x.all : !y.rows.size && !y.odd.length) y.gone = true;
    }));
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
      .concat(guests.filter((x) => !x.gone).map((x) => ({ name: x.name, roles: x.roles, tracks: x.all ? '' : [trackSpans(x.rows, rowsAll)].concat(x.odd).filter(Boolean).join(', ') })));
  }

  // =====================================================================
  // 17. CAMPI DEL MODULO
  // =====================================================================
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
    if (!el || !v || ![...el.options].some((o) => o.value === v)) return false;
    return setVal(el, v);
  }

  function clearSelect(id) {
    const el = document.getElementById(id);
    if (!el || el.selectedIndex === 0) return;
    el.selectedIndex = 0;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clickRadio(name, value) {
    const el = form.querySelector('input[type=radio][name="' + name + '"][value="' + value + '"]');
    if (!el) return false;
    if (!el.checked) el.click();
    return true;
  }

  const radioVal = (name) => (form.querySelector('input[type=radio][name="' + name + '"]:checked') || {}).value;

  function check(id) {
    const el = document.getElementById(id);
    if (!el) return false;
    if (!el.checked) { el.click(); touched.attribs.add(id); }
    return true;
  }

  function uncheck(id) {
    const el = document.getElementById(id);
    if (el && el.checked) { el.click(); touched.attribs.delete(id); }
  }

  // 1.1: issue primaria o secondaria
  const isPrimary = () => !$('#parent_id') || $('#parent_id').value === '0';

  // stato iniziale dei pulsanti radio, per poterlo ripristinare
  const INITIAL = {};
  ['category', 'type', 'format', 'disc_size', 'collab_type', 'credited_name'].forEach((n) => { INITIAL[n] = radioVal(n); });

  // annulla quello che lo script aveva compilato (prima di compilare un'altra release)
  function resetForm() {
    touched.attribs.forEach((id) => { const el = document.getElementById(id); if (el && el.checked) el.click(); });
    touched.attribs.clear();
    Object.keys(INITIAL).forEach((n) => { if (INITIAL[n] != null) clickRadio(n, INITIAL[n]); });
    ['year', 'month', 'day'].forEach(clearSelect);
    const clear = (id) => clearVal(document.getElementById(id));
    ['title', 'catalog_no', 'countries'].forEach(clear);
    const notes = $('#notes');
    if (notes && touched.notesUrl) {
      notes.value = notes.value.replace(touched.notesUrl, '').replace(/\n{2,}/g, '\n').trim();
      touched.notesUrl = '';
    }
    ['title_en', 'addendum', 'languages', 'va_labels'].filter((id) => touched.fields.has(id)).forEach(clear);
    if (touched.fields.has('rec')) ['rec_from_year', 'rec_from_month', 'rec_from_day', 'rec_to_year', 'rec_to_month', 'rec_to_day'].forEach(clearSelect);
    if (touched.fields.has('credited')) ['credited_firstname', 'credited_lastname'].forEach(clear);
    touched.fields.clear();
    touched.credits.forEach((n) => { try { W.deleteCredit(n); } catch (e) { /* - */ } });
    touched.credits = [];
    if (touched.filed.of !== D.url) touched.filed.rows.splice(0).forEach(unfile); // ricompilando la stessa release restano
    pendingLink = null; pendingTrack = null; links.clear();
    clearInterval(vaTimer);
    if (touched.tracks) {
      try { W.goAdvanced(); $('#track_advanced').value = ''; W.goSimple(); } catch (e) { /* - */ }
      touched.tracks = false;
    }
  }

  // ricerche del modulo: stesso campo, stesso riquadro e stesso indirizzo che usa Rym
  function search(field, frame, url, who) {
    setVal($(field), who);
    const fr = $(frame);
    if (fr) fr.src = url + encodeURIComponent(who);
  }

  const searchPerformer = (who) => search('#filed_under_searchterm', '#filed_underperformerlist', '/go/searchcredits?target=filedunderperformer&label=performer&searchterm=', who);
  const searchComposer = (who) => search('#filed_under_composer_searchterm', '#filed_undercomposerlist', '/go/searchcredits?target=filedundercomposer&label=composer&searchterm=', who);
  const searchLabel = (who) => search('#searchterm', '#labellist', '/go/search?searchtype=b&searchterm=', who);
  const searchCredit = (who) => search('#credit_searchterm', '#creditlist', '/go/searchcredits?searchterm=', who);

  // prefissi dei cognomi che vanno nel First name, minuscoli (wiki "Names with prefixes"); negli altri paesi, e quando non si sa, restano nel Last
  // name con la maiuscola
  const PREFIX_FIRST = [[/Netherlands/, /^(?:van|van der|van den|van de|van het|van 't|in 't|op 't|op de|op den|in de|de|den|te|ter|ten|'t)$/], [/Germany|Austria|Switzerland/, /^(?:van|von|von der|zu|aus der|auf der)$/], [/France|Monaco/, /^(?:de|d')$/],
    [/Spain|Mexico|Argentina|Colombia|Chile|Peru|Venezuela|Uruguay|Cuba/, /^(?:de|del|de la|de las|de los)$/], [/Portugal|Brazil|Angola|Mozambique|Cape Verde/, /^(?:da|de|do|das|dos)$/], [/Romania/, /^de$/], [/Norway/, /^(?:van|van der|van den|von|von der|zu)$/]];

  // campi "Use:" del nome accreditato; first = nome di battesimo, se è una persona
  function setCreditedName(str, first) {
    const radio = $('#credited_name_specified');
    if (!radio) return;
    if (!radio.checked) radio.click();
    const f = $('#credited_firstname'), l = $('#credited_lastname');
    [f, l].forEach((x) => { if (x) x.disabled = false; });
    // articolo iniziale nel campo First Name (wiki "Alphabetization" §1.2) oppure il nome di persona iniziale (wiki "Add release information" §3)
    const c = D.country, article = new RegExp('^(the|a|an|le|la|les|il|lo|gli|el|los|las|die|der|das|de|het' + (/Italy/.test(c) ? '|i' : /Brazil|Portugal/.test(c) ? '|o|os|as' : '') + ')\\s+(.+)$', 'i');
    const person = !!first && str.startsWith(first + ' '), m = person ? [str, first, str.slice(first.length + 1)] : str.match(article);
    let fn = m ? m[1] : '', ln = m ? m[2] : str;
    // nomi islandesi, vietnamiti e malesi: tutti nel Last name
    if (person && /Iceland|Vietnam|Malaysia/.test(c)) { fn = ''; ln = str; }
    // prefissi dei cognomi secondo la nazione: nel First name, minuscoli, o nel Last name, maiuscoli
    const P = person && fn ? ln.match(/^(van der|van den|van de|van het|van 't|in 't|op 't|op de|op den|in de|von der|aus der|aus'm|auf der|de la|de las|de los|van|von|vom|zum|zur|zu|am|im|del|den|de|du|des|da|do|das|dos|di|le|la|les|las|los|te|ter|ten|'t)\s+(.+)$/i) || ln.match(/^(d')(.+)$/i) : null;
    if (P) {
      // "Jean de La Fontaine": in Francia "de" nel First name, l'articolo nel Last name
      if (/^de la$/i.test(P[1]) && /France|Monaco/.test(c)) { P[1] = 'de'; P[2] = 'La ' + P[2]; }
      const pre = P[1].toLowerCase(), rule = PREFIX_FIRST.find(([country]) => country.test(c));
      // Canada: conta come si scrive la persona ("de" minuscolo = regola francese)
      if (/Canada/.test(c) ? P[1] === pre && /^(?:de|d')$/.test(pre) : !!rule && rule[1].test(pre)) { fn += ' ' + pre; ln = P[2]; }
      else ln = P[1].charAt(0).toUpperCase() + P[1].slice(1) + (pre === "d'" ? '' : ' ') + P[2];
    } else if (person && fn && /Brazil|Portugal|Angola|Mozambique|Cape Verde/.test(c)) {
      // "Antônio Carlos Jobim": due nomi senza trattino, il primo va nel First name
      const two = ln.match(/^(.+)\s+(\S+)$/);
      if (two) { fn += ' ' + two[1]; ln = two[2]; }
    }
    if (f) { f.value = fn; f.dispatchEvent(new Event('change', { bubbles: true })); }
    setVal(l, ln);
    touched.fields.add('credited');
  }

  // artisti già scelti sulla pagina, da confrontare con quello della release
  function pageArtists() {
    return [...document.querySelectorAll('[id^="filed_under_performer_artist_"][id$="_preview"] a')].map((a) => a.textContent.trim()).filter(Boolean);
  }

  function artistMismatch() {
    const names = pageArtists();
    if (!D || D.various || !names.length) return null;
    // per la classica valgono anche gli interpreti (Discogs mette spesso il compositore come artista)
    const boot = bootRemixes(), want = [D.artistSearch, D.artist].concat(D.performers, D.aliases, boot ? boot.remixers : []).map(norm).filter(Boolean);
    const ok = names.some((n) => want.some((w) => norm(n).includes(w) || w.includes(norm(n))));
    // nome accreditato ("Use:") uguale all'artista della release: la pagina è giusta (alias)
    const sp = $('#credited_name_specified');
    const used = sp && sp.checked ? norm([($('#credited_firstname') || {}).value, ($('#credited_lastname') || {}).value].filter(Boolean).join(' ')) : '';
    const usedOk = used && [D.artistSearch, D.artist].map(norm).some((w) => w && (w === used || used.includes(w)));
    return ok || usedOk ? null : names.join(', ');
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
      if (radioVal('category') === 'va' && lab.value && lab.value !== '0' && !va.value.trim()) {
        setVal(va, '[Label' + lab.value + ']'); touched.fields.add('va_labels'); done = true;
        toast('Classifier V/A: [Label' + lab.value + ']');
      }
    }, 1000);
  }

  // =====================================================================
  // 18. ARTISTI COLLEGATI
  // =====================================================================
  // l'artista scelto una volta (🔍, "File under", codice scritto a mano) vale per tutto il documento: tracklist e crediti con lo stesso nome
  const links = new Map(); // nome -> { code, rymName }
  let pendingLink = null, creditObs = null, linking = false;
  let pendingTrack = null, decorating = false, trackObs = null;
  let lastPick = { code: '', until: 0 }; // ultimo artista scelto per collegare, e fino a quando un altro clic su di lui è un doppione
  let lastT = null, bareTitles = new Set(); // tracklist scritta dallo script, e i suoi titoli senza artista davanti
  const isCodeTok = (p) => /^\[Artist\d+(,[^\]]*)?\]$/.test(String(p || '').trim());
  const codeId = (code) => (String(code).match(/\d+/) || [''])[0];

  // al posto del nome su Rym: il nome stampato si scrive sempre nel codice
  const ASIS = '\u0000';

  // nome Rym diverso da quello stampato: "[ArtistNNN,Nome stampato]"
  const codeFor = (code, printed, rymName) => (rymName && printed && printed.trim() !== rymName.trim() && nameKey(printed) !== nameKey(rymName) ? code.replace(/\]$/, ',' + printed.trim() + ']') : code);
  // le righe senza numero sono intestazioni, tranne quelle che cominciano col trattino: brani di un 8 tracce, contenuti in più
  const DASH = /^\s*-\s+/, dashOf = (v) => (String(v || '').match(DASH) || [''])[0];
  const isHeading = (number, title) => /^\s*\[b\]/i.test(title || '') || (!String(number || '').trim() && !DASH.test(title || ''));
  const isHeadRow = (el) => isHeading((document.getElementById(el.id.replace('title', 'number')) || {}).value, el.value);

  // riga con l'artista davanti -> [trattino, artista, titolo]; "Night - Part One" di un solo artista non ce l'ha
  function leadOf(title) {
    const dash = dashOf(title), rest = String(title || '').slice(dash.length), m = bareTitles.has(rest) ? null : rest.match(/^(.+?)\s+-\s+(.+)$/);
    return m && [dash, m[1], m[2]];
  }

  // cambia i nomi degli artisti nelle righe "Artista - Titolo", in tutte e due le viste della tracklist; codeOf(nome) dà il codice o niente
  function changeTrackArtists(codeOf) {
    const swap = (title) => {
      const m = leadOf(title);
      if (!m) return title;
      const code = (p) => (isCodeTok(p) ? '' : codeOf(p));
      const out = code(m[1]) || splitArtists(m[1]).map((p, i) => (i % 2 || !p.trim() ? p : p.match(/^\s*/)[0] + (code(p.trim()) || p.trim()) + p.match(/\s*$/)[0])).join('');
      return out === m[1] ? title : m[0] + out + ' - ' + m[2];
    };
    let n = 0;
    document.querySelectorAll('input[id^="track_track_title"]').forEach((el) => { if (isHeadRow(el)) return; const v = swap(el.value); if (v !== el.value) { setVal(el, v); n++; } });
    const adv = $('#track_advanced');
    if (adv && adv.value) {
      const v = adv.value.split('\n').map((l) => { const p = l.split('|'); if (p.length > 1 && !isHeading(p[0], p[1])) p[1] = swap(p[1]); return p.join('|'); }).join('\n');
      if (v !== adv.value) setVal(adv, v);
    }
    return n;
  }

  function replaceTrackArtist(name, code, rymName) {
    return changeTrackArtists((p) => (sameName(p, name) ? codeFor(code, p, rymName) : ''));
  }

  // artisti scelti in "File under"; con un nome alternativo si scrive sempre il nome stampato: "[ArtistNNN,Nome]"
  function linkTrackArtists() {
    const filed = filedArtists();
    if (!filed.length) return 0;
    return changeTrackArtists((name) => {
      const by = (same) => filed.find((x) => [x.name, x.alt].some((n) => n && same(n)));
      const f = by((n) => nameKey(n) === nameKey(name)) || by((n) => sameName(n, name));
      return f ? codeFor(f.code, name, f.alt && !f.name ? ASIS : f.name) : '';
    });
  }

  // anche "[ArtistNNN,Nome alternativo]": si confronta sia il nome Rym sia quello alternativo
  function filedArtists() {
    return [...document.querySelectorAll('#filed_under_performerx li')].map((li) => {
      const raw = ((li.querySelector('input[type=text]') || {}).value || '').trim();
      const m = raw.match(/^\[Artist(\d+)(?:,([^\]]+))?\]$/);
      const a = li.querySelector('.filed_under_artist_preview a, .filed_under_artist_preview');
      return m ? { li, code: '[Artist' + m[1] + ']', name: a ? a.textContent.trim() : '', alt: (m[2] || '').trim() } : null;
    }).filter((x) => x && (x.name || x.alt));
  }

  // split, e dischi con tracce di più artisti principali
  const isShared = () => !!D && /^(?:split|mixed)$/.test(releaseMode().mode) && radioVal('category') !== 'va';

  // posto di un nome (stampato o di Rym) o di una riga di "File under" tra gli artisti della release; -1 se non c'è
  const rankOf = (names) => releaseMode().fileUnder.findIndex((n) => names.some((x) => x && (sameName(n, x) || sameName(n, fullName(x)))));
  const rowRank = (f) => rankOf([f.name, f.alt].concat([...links.values()].filter((l) => l.code === f.code).map((l) => l.name)));

  // una riga nuova va al suo posto, nell'ordine della release (wiki "Add a release" §4.2)
  function placeRow(li) {
    const all = filedArtists(), mine = all.find((f) => f.li === li), at = mine ? rowRank(mine) : -1;
    const next = at < 0 ? null : all.find((f) => f.li !== li && rowRank(f) > at);
    if (!next || li.compareDocumentPosition(next.li) & li.DOCUMENT_POSITION_FOLLOWING) return;
    li.parentNode.insertBefore(li, next.li);
    try { W.updateFiledUnderOrder('performer'); } catch (e) { /* - */ }
  }

  // su un'issue secondaria "File under" può essere quello della primary
  const ownFiling = () => typeof W.addFiledUnder === 'function' && (isPrimary() || !($('#filed_under_same_as_parent_yes') || {}).checked);

  // in uno split chi viene collegato va anche in "File under"
  function fileArtist(name, code, rymName) {
    if (!isShared() || !ownFiling()) return false;
    const row = () => filedArtists().find((f) => f.code === code);
    if (rankOf([name]) < 0 || row()) return false;
    try { W.addFiledUnder('performer', codeId(code), esc(rymName && rymName !== ASIS ? rymName : name)); } catch (e) { return false; }
    const mine = row();
    if (!mine) return false;
    touched.filed.of = D.url;
    touched.filed.rows.push(mine.li.id);
    placeRow(mine.li);
    return true;
  }

  function unfile(id) {
    if (document.getElementById(id)) try { W.deleteFiledUnder(+id.replace(/\D+/g, ''), 'performer'); } catch (e) { /* - */ }
  }

  function linkFiledCredits() {
    let n = 0;
    linking = true;
    try { filedArtists().forEach((f) => [...new Set([f.name, f.alt].filter(Boolean))].forEach((x) => { n += linkCredits(x, f.code, f.name || x); })); } finally { linking = false; }
    return n;
  }

  const creditEl = (k, n) => document.getElementById('credits_' + k + '_' + n);

  function linkCredits(name, code, rymName) {
    let k = 0;
    [...document.querySelectorAll('#creditsx input[id^="credits_artist_"]')].forEach((el) => {
      const v = el.value.trim();
      if (!v || isCodeTok(v) || !sameName(v, name) || ((el.closest('li') || {}).dataset || {}).postinoPlain) return;
      if (relinkLine(+el.id.replace(/\D+/g, ''), code, rymName)) k++;
    });
    return k;
  }

  // riga nuova con l'artista collegato, creata dalle funzioni di Rym, al posto di quella in testo semplice
  function relinkLine(n, code, rymName) {
    const old = creditEl('artist', n);
    if (!old) return false;
    const printed = old.value.trim(), roles = (creditEl('roles', n) || {}).value || '', tracks = (creditEl('tracks', n) || {}).value || '';
    try { W.addCredit('a', codeId(code), String(rymName && rymName !== ASIS ? rymName : printed).replace(/[<>&"]/g, ' ').trim(), n); } catch (e) { return false; }
    const k = W.credits_num, a = creditEl('artist', k);
    if (!a || k === n) return false;
    const li = document.getElementById('credits_' + k);
    if (li) li.dataset.postino = '1';
    setVal(a, codeFor(code, printed, rymName));
    setVal(creditEl('roles', k), roles);
    setVal(creditEl('tracks', k), tracks);
    try { W.deleteCredit(n); } catch (e) { /* - */ }
    if (touched.credits.includes(n)) touched.credits = touched.credits.map((x) => (x === n ? k : x));
    return true;
  }

  // restituisce quante voci ha collegato
  function linkEverywhere(name, code, rymName, more = '') {
    if (!name || !/^\[Artist\d+\]$/.test(code)) return 0;
    links.set(nameKey(name), { name, code, rymName });
    remember(name, code, rymName);
    let t = 0, c = 0;
    linking = true;
    try { t = replaceTrackArtist(name, code, rymName); c = linkCredits(name, code, rymName); } finally { linking = false; }
    const filed = fileArtist(name, code, rymName);
    decorateTracks();
    if (t || c || filed) toast('Collegato: ' + name + ' → ' + code + ' (' + t + (t === 1 ? ' traccia, ' : ' tracce, ') + c + (c === 1 ? ' credito' : ' crediti') + (filed ? ', File under' : '') + ')' + more);
    return t + c;
  }

  // artista già collegato (scelto prima, o in "File under")
  function linkOf(name) {
    const l = links.get(nameKey(name)) || [...links.values()].find((x) => sameName(x.name, name));
    if (l) return l;
    const f = filedArtists().find((x) => [x.name, x.alt].some((y) => y && sameName(y, name)));
    return f ? { code: f.code, rymName: f.name || name } : null;
  }

  // nome sostituito a mano da "[ArtistNNN]" o "[ArtistNNN,Nome]"
  function typedCode(old, now) {
    const m = String(now || '').trim().match(/^\[Artist(\d+)(,[^\]]*)?\]$/);
    const o = String(old || '').trim().match(/^\[Artist(\d+)(,[^\]]*)?\]$/);
    if (o) { if (!m || m[1] !== o[1]) changeCode(o[1], m ? m[1] : ''); return; }
    if (!m || !old || isCodeTok(old) || !/[\p{L}\p{N}]/u.test(old)) return;
    linkEverywhere(old.trim(), '[Artist' + m[1] + ']', m[2] ? ASIS : '');
  }

  // codice corretto a mano ("[Artist1]" -> "[Artist2]", o di nuovo il nome): vale dappertutto e aggiorna la memoria
  function changeCode(from, to) {
    const hit = [...links.values()].filter((x) => codeId(x.code) === from);
    if (!hit.length) return;
    hit.forEach((x) => { links.delete(nameKey(x.name)); if (!to) forget(x.name); });
    const wrong = filedArtists().find((f) => codeId(f.code) === from && touched.filed.rows.includes(f.li.id)); // messo dallo script col codice sbagliato
    if (wrong) { touched.filed.rows = touched.filed.rows.filter((id) => id !== wrong.li.id); unfile(wrong.li.id); }
    if (!to) return;
    const re = new RegExp('\\[Artist' + from + '(?=[,\\]])', 'g'), put = (el) => { const v = el.value.replace(re, '[Artist' + to); if (v !== el.value) setVal(el, v); };
    linking = true;
    try {
      document.querySelectorAll('input[id^="track_track_title"], #creditsx input[id^="credits_artist_"]').forEach(put);
      if ($('#track_advanced')) put($('#track_advanced'));
    } finally { linking = false; }
    hit.forEach((x) => { links.set(nameKey(x.name), { name: x.name, code: '[Artist' + to + ']', rymName: '' }); remember(x.name, '[Artist' + to + ']', ''); });
    if (wrong) hit.forEach((x) => fileArtist(x.name, '[Artist' + to + ']', ''));
  }

  // righe in testo semplice; 🔍 cerca l'artista e lo collega
  function addCreditLines(lines) {
    if (typeof W.addCredit !== 'function') return toast('Funzione crediti di Rym non trovata.', false);
    lines.forEach((ln) => {
      try { W.addCredit(0, 'XXX', ''); } catch (e) { return; }
      const n = W.credits_num;
      const a = creditEl('artist', n);
      if (!a) return;
      const li = document.getElementById('credits_' + n);
      if (li) li.dataset.postino = '1';
      // "Anonymous", "Unknown Artist" e l'artista originale di un remix non autorizzato restano testo semplice
      const plain = ln.plain || ANON.test(ln.name), L = plain ? null : linkOf(ln.name);
      if (li && plain) li.dataset.postinoPlain = '1';
      if (L) a.value = ln.name; else setVal(a, ln.name);
      setVal(creditEl('roles', n), ln.roles.join(', '));
      setVal(creditEl('tracks', n), ln.tracks);
      touched.credits.push(n);
      if (L) relinkLine(n, L.code, L.rymName);
    });
    watchCreditLinks();
    decorateCredits();
    toast('Crediti aggiunti: ' + lines.length);
  }

  // memoria degli artisti collegati: codice sulla fonte ("d123" su Discogs) -> [codice Rym, nome Rym]. Resta in Tampermonkey; senza un codice
  // affidabile (Bandcamp, Apple Music, Deezer) non si ricorda nulla, per non confondere gli omonimi
  const MEM = 'postino_artists';
  const readMem = () => { try { const o = JSON.parse(GM_getValue(MEM) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } };
  const saveMem = (m) => GM_setValue(MEM, JSON.stringify(m));

  // codice sulla fonte di un nome; due artisti con lo stesso nome nel disco: nessuno
  let idIndex = null, idOwner = null;

  function sourceId(name) {
    if (!D) return '';
    if (idOwner !== D) {
      idIndex = new Map(); idOwner = D;
      D.artistIds.forEach(([n, id]) => { const k = looseKey(n) || nameKey(n); if (!idIndex.has(k)) idIndex.set(k, new Set()); idIndex.get(k).add(id); });
    }
    const ids = idIndex.get(looseKey(name) || nameKey(name));
    return ids && ids.size === 1 ? [...ids][0] : '';
  }

  function remember(name, code, rymName) {
    const id = sourceId(name), c = codeId(code);
    if (!id || !c) return;
    const mem = readMem(), r = String(rymName || ''), old = mem[id];
    if (old && old[0] === c && (old[1] === r || !r)) return;
    delete mem[id]; // il più recente va in fondo
    mem[id] = [c, r];
    const keys = Object.keys(mem);
    keys.slice(0, Math.max(0, keys.length - 5000)).forEach((k) => { delete mem[k]; });
    saveMem(mem);
  }

  function forget(name) { const id = sourceId(name), mem = readMem(); if (id && mem[id]) { delete mem[id]; saveMem(mem); } }

  // artisti scelti in "File under"
  function rememberFiled() {
    filedArtists().forEach((f) => (D ? D.artistIds : []).filter(([n]) => [f.name, f.alt].some((y) => y && sameName(y, n))).forEach(([n]) => remember(n, f.code, f.name)));
  }

  // artista ricordato -> il suo codice su Rym, o null
  const remembered = (name, mem = readMem()) => { const x = mem[sourceId(name)]; return Array.isArray(x) && /^\d+$/.test(x[0]) ? { code: '[Artist' + x[0] + ']', rymName: x[1] } : null; };

  // artisti già collegati in passato: subito nella tracklist, nei crediti quando si aggiungono; restituisce i loro nomi
  function linkRemembered() {
    const mem = readMem(), found = new Map(); // chiave del nome -> collegamento
    D.artistIds.forEach(([name]) => {
      const k = nameKey(name), x = found.has(k) ? null : remembered(name, mem);
      if (!x) return;
      const link = { name, code: x.code, rymName: x.rymName };
      links.set(k, link);
      found.set(k, link);
      if (looseKey(name)) found.set('~' + looseKey(name), link);
    });
    if (!found.size) return [];
    linking = true;
    try { changeTrackArtists((p) => { const x = found.get(nameKey(p)) || found.get('~' + looseKey(p)); return x ? codeFor(x.code, p, x.rymName) : ''; }); } finally { linking = false; }
    return [...new Set([...found.values()].map((x) => x.name))];
  }

  // 🔍 accanto a un campo
  function lens(title, run) {
    const a = css(document.createElement('a'), { marginLeft: '4px', textDecoration: 'none', fontSize: '12px', cursor: 'pointer' });
    a.className = 'postino_lens'; a.textContent = '🔍'; a.title = title;
    a.addEventListener('click', run);
    return a;
  }

  // 🔍 accanto a ogni nome ancora in testo nei crediti, anche scritto a mano
  function decorateCredits() {
    document.querySelectorAll('#creditsx li[id^="credits_"]').forEach((li) => {
      const n = +li.id.replace(/\D+/g, ''), a = creditEl('artist', n), old = li.querySelector('.postino_lens'), name = a ? a.value.trim() : '';
      const open = !!name && !isCodeTok(name) && !li.dataset.postinoPlain && !ANON.test(name);
      if (old && !open) old.remove();
      else if (open && !old) (li.querySelector('.credits_artist') || li).appendChild(lens('Cerca e collega l\'artista', () => { pendingLink = n; pendingTrack = null; watchCreditLinks(); searchCredit(a.value.trim()); }));
    });
  }

  // artisti ancora in testo nella tracklist: [campo, nome]
  function plainTrackArtists() {
    // pagina appena aperta: ogni riga comincia con l'artista solo nei V/A e negli split
    const cat = radioVal('category');
    if (!D && cat !== 'va' && (cat !== 'multi' || radioVal('collab_type') === 'collab' || filedArtists().length < 2)) return [];
    return [...document.querySelectorAll('input[id^="track_track_title"]')].flatMap((el) => {
      const m = isHeadRow(el) ? null : leadOf(el.value); // intestazioni ("[b]Love & Liberty - A Cantata[/b]"): niente lente
      return m ? splitArtists(m[1]).filter((p, i) => i % 2 === 0 && p.trim() && !isCodeTok(p)).map((p) => [el, p.trim()]) : [];
    });
  }

  // 🔍 accanto a ogni artista ancora in testo nella tracklist (vista Simple), e nei crediti
  function decorateTracks() {
    if (decorating) return;
    decorating = true;
    try {
      decorateCredits();
      document.querySelectorAll('.postino_lens').forEach((x) => { if (!x.closest('#creditsx')) x.remove(); });
      if (D && D.classical) { decorateWorks(); return; }
      plainTrackArtists().forEach(([el, who]) => {
        el.parentNode.appendChild(lens('Cerca ' + who + ' e collegalo in tracklist e crediti', () => {
          pendingTrack = who; pendingLink = null;
          watchCreditLinks();
          searchCredit(who);
          toast('Scegli "' + who + '" nella ricerca crediti a destra');
        }));
      });
    } finally { decorating = false; }
  }

  // scelto dalla ricerca dei crediti solo per avere il codice, poi scritto a mano nella tracklist: senza ruolo non è un credito
  function dropPicked(text) {
    const ids = [...String(text).matchAll(/\[Artist(\d+)/g)].map((m) => m[1]);
    document.querySelectorAll('#creditsx li[data-postino-picked]').forEach((li) => {
      const n = +li.id.replace(/\D+/g, ''), v = (k) => ((creditEl(k, n) || {}).value || '').trim();
      if (!ids.includes(codeId(v('artist'))) || v('roles') || v('tracks')) return;
      try { W.deleteCredit(n); } catch (e) { return; }
      toast('Tolto dai crediti: serviva solo per la tracklist');
    });
  }

  function watchTracks() {
    const box = $('#tracks_simp') || $('#tracks');
    if (!box || trackObs) return;
    let t = null;
    // si ignorano le modifiche fatte dalle lenti stesse (altrimenti il pannello si ridisegnerebbe all'infinito)
    const ours = (n) => n.nodeType === 1 && n.classList.contains('postino_lens');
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
      const a = (leadOf(was.get(e.target)) || [])[1], b = (leadOf(e.target.value) || [])[1];
      was.set(e.target, e.target.value);
      if (b && a !== b) dropPicked(b);
      if (!a || !b || a === b) return;
      if (isCodeTok(b)) { typedCode(a, b); return; }
      const p = splitArtists(a), q = splitArtists(b);
      if (p.length === q.length) p.forEach((x, i) => { if (i % 2 === 0 && x !== q[i]) typedCode(x, q[i]); });
    });
  }

  function watchCreditLinks() {
    const ul = $('#creditsx');
    if (!ul || creditObs) return;
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(decorateCredits, 200); };
    creditObs = new MutationObserver((list) => {
      later();
      // l'artista scelto dalla ricerca arriva in fondo; le righe copiate con la freccia di Rym (sotto l'originale, o con indice 0) non contano
      const added = list.flatMap((m) => [...m.addedNodes]).filter((x) => x.nodeType === 1 && /^credits_\d+$/.test(x.id) && !x.dataset.postino && x.isConnected && !x.nextElementSibling && !x.querySelector('[name="credits_index_0"]'));
      added.forEach((li) => {
        const n = +li.id.replace(/\D+/g, '');
        const a = creditEl('artist', n);
        if (!a || !/^\[Artist\d+\]$/.test(a.value.trim())) return;
        li.dataset.postino = '1';
        const code = a.value.trim(), line = pendingLink == null ? null : creditEl('artist', pendingLink);
        // una 🔍 aperta su un nome collegato nel frattempo non vale più
        const forTrack = pendingTrack != null && plainTrackArtists().some(([, x]) => sameName(x, pendingTrack)) ? pendingTrack : null;
        const forLine = line && line.value.trim() && !isCodeTok(line.value) ? pendingLink : null;
        pendingTrack = null; pendingLink = null;
        // chi serve a collegare non è un credito in più: la riga aggiunta da Rym si toglie, e anche quella di un secondo clic sul risultato
        const drop = (ms) => {
          lastPick = { code, until: Math.max(lastPick.code === code ? lastPick.until : 0, Date.now() + ms) };
          try { W.deleteCredit(n); } catch (e) { /* - */ }
        };
        if (forTrack == null && forLine == null && code === lastPick.code && Date.now() < lastPick.until) { drop(1000); return; }
        // nome Rym dall'anteprima del credito (può arrivare un attimo dopo): se è diverso, "[ArtistNNN,Nome stampato]"
        let tries = 0;
        const done = () => {
          const pv = document.getElementById('credits_artist_' + n + '_preview');
          const rymName = pv ? pv.textContent.trim() : '', text = forLine == null ? null : creditEl('artist', forLine);
          if (pv && !rymName && tries++ < 8) { setTimeout(done, 200); return; }
          if (forTrack != null) {
            drop(4000);
            linkEverywhere(forTrack, code, rymName);
          } else if (text) {
            const who = text.value.trim();
            drop(4000);
            if (!isCodeTok(who)) linkEverywhere(who, code, rymName);
          } else if (rymName && (D || plainTrackArtists().some(([, x]) => sameName(x, rymName)))) {
            // scelto dalla ricerca senza passare da 🔍: se ha collegato qualcosa serviva a quello, altrimenti è un credito
            if (linkEverywhere(rymName, code, rymName, '. Se vuoi anche un credito, sceglilo di nuovo')) drop(1000);
            else li.dataset.postinoPicked = '1';
          } else li.dataset.postinoPicked = '1';
        };
        done();
      });
    });
    creditObs.observe(ul, { childList: true });
    // codice scritto a mano in una riga di credito al posto del nome: vale per tutte le voci
    const was = new WeakMap();
    ul.addEventListener('focusin', (e) => { if (/^credits_artist_\d+$/.test(e.target.id || '')) was.set(e.target, e.target.value.trim()); });
    ul.addEventListener('change', (e) => {
      later();
      if (linking || !D || !was.has(e.target)) return;
      const old = was.get(e.target), now = e.target.value.trim();
      was.set(e.target, now);
      typedCode(old, now);
    });
  }

  // tipo e profilo di collaborazione da mantenere quando cambia il file under
  let wantCollab = null, collabProfile = '';

  // classica: artisti da aggiungere senza accredito
  const pendingUncredited = new Set();
  let filedObs = null;

  function watchFiledUnder() {
    const ul = $('#filed_under_performerx');
    if (!ul || filedObs) return;
    // se l'utente cambia a mano il tipo di collaborazione, lo script non lo tocca più
    form.querySelectorAll('input[type=radio][name="collab_type"]').forEach((r) => r.addEventListener('click', (e) => { if (e.isTrusted) wantCollab = null; }));
    const seen = new Set([...ul.querySelectorAll('li[id]')].map((li) => li.id));
    filedObs = new MutationObserver(() => {
      // in uno split anche l'artista scelto dalla ricerca di "File under" va al suo posto; le righe spostate a mano restano dove sono
      ul.querySelectorAll('li[id]').forEach((li) => { if (seen.has(li.id)) return; seen.add(li.id); if (isShared()) placeRow(li); });
      // Rym rimette il tipo di collaborazione quando cambia il file under: lo si riapplica, salvo scelta a mano
      if (wantCollab && radioVal('collab_type') !== wantCollab) clickRadio('collab_type', wantCollab);
      // collaborazione: con il profilo "A & B" già scelto, i singoli artisti aggiunti dopo sono non accreditati
      if (collabProfile) {
        const lis = [...ul.querySelectorAll('li')];
        const raw = (li) => { const a = li.querySelector('.filed_under_artist_preview'); return a ? a.textContent.trim() : ''; };
        const isProf = (x) => !!x && (norm(x) === norm(collabProfile) || /&|\sand\s|\s\+\s/i.test(x));
        if (lis.some((li) => isProf(raw(li)))) lis.forEach((li) => {
          const x = raw(li), cb = li.querySelector('input[type=checkbox][id*="name_credit"]');
          if (x && !isProf(x) && cb && cb.checked && !li.dataset.postinoUncredited) { li.dataset.postinoUncredited = '1'; cb.click(); }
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
      if (linkTrackArtists() || inCredits) { decorateTracks(); toast('Artisti collegati nella tracklist e nei crediti'); }
    });
    filedObs.observe(ul, { childList: true, subtree: true });
  }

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

  // =====================================================================
  // 19. OPERE (CLASSICA)
  // =====================================================================
  // classica: 🔍 apre la ricerca "work" di Rym; l'opera scelta sostituisce la riga ("[WorkNNN,titolo come stampato]")
  let pendingWork = null, shortcutHooked = false;

  function hookShortcut() {
    if (shortcutHooked || typeof W.createShortcut !== 'function') return;
    shortcutHooked = true;
    const orig = W.createShortcut;
    W.createShortcut = function (type, id, text) {
      if (pendingWork && type === 'r') {
        const { el, label } = pendingWork, [, name, note] = label.match(/^(.*?)((?:\s*\[[^\[\]]*\])*)$/); // "[bonus track]" resta fuori dal codice
        pendingWork = null;
        const same = text != null && fold(text).trim() === fold(name).trim(), link = '[Work' + id + (name && !same ? ',' + name : '') + ']' + note;
        // un'opera in più tracce è un'intestazione e resta in grassetto (wiki "Classical music" §2.8)
        setVal(el, /^\s*\[b\]/i.test(el.value) ? '[b]' + link + '[/b]' : dashOf(el.value) + link);
        try { W.closeShortcut(); } catch (e) { /* - */ }
        decorateTracks();
        return undefined;
      }
      return orig.apply(this, arguments);
    };
  }

  const plainTitle = (v) => String(v || '').replace(/\[\/?b\]/gi, '').replace(DASH, '').trim();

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
    GM_setClipboard(term);
    prefillShortcut(term);
    toast('Cerca l\'opera: ' + term);
  }

  function decorateWorks() {
    const inputs = [...document.querySelectorAll('input[id^="track_track_title"]')];
    inputs.filter((el) => plainTitle(el.value) && !/^\[Work\d+/i.test(plainTitle(el.value)))
      .forEach((el) => el.parentNode.appendChild(lens('Cerca l\'opera su Rym e collegala', () => openWork(el, workTerm(el, inputs)))));
  }

  // =====================================================================
  // 20. COMPILAZIONE
  // =====================================================================
  // i numeri (1.2, 3.1…) sono quelli delle sezioni del modulo
  const BLUE = '#2a6fdb', GREEN = '#27ae60', PURPLE = '#8e44ad', GREY = '#555', RED = '#b03a2e';

  function fill() {
    if (!D) return;
    try { fillForm(); } catch (e) {
      console.error('Postino:', e);
      toast('Compilazione interrotta, controlla il modulo: ' + e.message, false);
    }
  }

  function fillForm() {
    if (filled) resetForm(); // via i dati della compilazione precedente
    filled = true;
    settingsChanged = false;
    const F = {
      T: prepare(),            // titolo e tracce pronti per Rym
      RM: releaseMode(),       // V/A, split, collaborazione…
      desc: D.descriptions, mdesc: mainDesc(),
      primary: isPrimary(),
      titles: [],              // titoli da proporre
      todo: [], notes: [],     // righe dei "Dettagli": prima quelle che chiedono qualcosa
      actions: []              // pulsanti sotto il riepilogo; "once": sparisce dopo il clic
    };
    F.act = (label, run, color, once) => F.actions.push({ label, run, color, once });
    F.find = (who) => F.act('Cerca: ' + capName(who), () => searchPerformer(who), BLUE, true);
    readFormat(F);
    fillArtist(F);
    fillType(F);
    fillDate(F);
    fillTitle(F);
    fillFormat(F);
    fillLabel(F);
    proposeTitles(F);
    fillCountry(F);
    fillAttributes(F);
    fillRecording(F);
    const known = fillTracks(F);
    fillSources(F);
    issueNotes(F);
    offerCredits(F, known);
    // un solo titolo proposto, per non confondere
    F.titles.filter((x) => x && x.toLowerCase() !== F.T.title.toLowerCase()).slice(0, 1)
      .forEach((x) => F.act('Usa titolo: ' + x, () => setVal($('#title'), x), PURPLE));
    saveMedia();
    lastReport = { lines: [...new Set(F.todo.concat(F.notes))], actions: F.actions };
    renderPanel();
  }

  // formato e misura: servono anche per stimare il tipo
  function readFormat(F) {
    const { desc, mdesc } = F;
    let fmt = FORMAT[D.formatName];
    // Rym: Digital File o Lossless Digital, mai insieme; si preferisce la qualità più alta
    if (/^(File|Memory Stick|Floppy Disk)$/.test(D.formatName) && (D.lossless || desc.some((x) => /^(FLAC|WAV|ALAC|AIFF?C?|APE|DSF|DFF|WavPack|SHN|TTA)$/i.test(x)))) fmt = 59;
    // varianti indicate nelle descrizioni Discogs: DVD-Audio, HDCD
    if (fmt === 78 && desc.includes('DVD-Audio')) fmt = 77;
    if (fmt === 60 && desc.includes('HDCD')) fmt = 83;
    let size = Object.keys(DISC_SIZE).find((k) => mdesc.includes(k));
    if (!size && fmt === 95 && mdesc.includes('LP')) size = '12"';
    // misure non standard (6½", 5½", 3½", 2", 1")
    F.oddSize = !size && mdesc.some((x) => /^(6½|5½|3½|2|1|14|13|15)"$/.test(x));
    // dischi ottici: la misura si imposta solo se non è quella standard (es. CD 3")
    if (size === '5"' && OPTICAL_ALL.includes(fmt)) size = undefined;
    Object.assign(F, { fmt, size, digital: fmt === 58 || fmt === 59, vinyl: fmt === 95 || fmt === 96 });
  }

  // 1.2 categoria, 1.3 file under, 1.4 nome accreditato (wiki "Add a release": V/A con 5 o più artisti, split con 2-4, collaborazioni)
  function fillArtist(F) {
    const { T, RM, todo, notes, act, find } = F;
    const filed = !!form.querySelector('input[id^="filed_under_performer_artist_"]');
    const djs = isMixComp() ? mixDJs() : [];
    const hosts = [...new Set(D.creditList.filter((c) => /\bhost(ed)?\b/i.test(c.role)).map((c) => c.name))];
    // il primo nome si cerca da solo, gli altri hanno un pulsante; in uno split chi è ricordato si aggiunge con un clic
    const search = (names) => {
      const left = names.filter((n) => !filedArtists().some((f) => [f.name, f.alt].some((y) => y && sameName(y, n))));
      const known = /^(?:split|mixed)$/.test(RM.mode) ? left.filter((n) => remembered(n)) : [], others = left.filter((n) => !known.includes(n));
      if (known.length) act('Aggiungi in File under: ' + known.map(capName).join(', '), () => known.forEach((n) => { const x = remembered(n); if (x) fileArtist(n, x.code, x.rymName); }), BLUE, true);
      if (!filed && others.length) searchPerformer(others[0]);
      others.slice(filed ? 0 : 1).forEach(find);
    };
    collabProfile = '';
    wantCollab = null;
    if (D.classical) {
      const CP = T.cplan || classicalPlan(T);
      // nessun interprete su almeno il 25%: Various Artists (non classica), come chiede la wiki
      clickRadio('category', CP.va ? 'va' : 'classical');
      clickRadio('collab_type', 'not_applicable');
      if (!CP.va) {
        search(CP.credited.map((p) => p.name));
        // non accreditati: dopo la scelta su Rym la spunta "Credited name" si toglie da sola
        CP.uncredited.forEach((p) => act('Cerca (non accreditato): ' + p.name, () => { pendingUncredited.add(norm(p.name)); searchPerformer(p.name); }, BLUE, true));
        // scritta di copertina con "&"/"and" -> "Use:"
        if (CP.creditedName) setCreditedName(CP.creditedName, CP.first);
        // compositori ("File under composer"): solo chi ha scritto almeno il 25% della release
        const composers = CP.filedComposers.map((c) => c.name);
        const done = !!form.querySelector('input[id^="filed_under_composer_artist_"]');
        if (!done && composers.length) searchComposer(composers[0]);
        composers.slice(done ? 0 : 1).forEach((n) => act('Cerca compositore: ' + n, () => searchComposer(n), BLUE, true));
      }
      notes.push('Classica: con 🔍 nella tracklist collega ogni traccia alla sua opera; poi "Get composers from Works" riempie i compositori.');
    } else if ((D.various || RM.mode === 'va') && djs.length) {
      // DJ mix: file under al DJ, non Various Artists, se la release è accreditata a lui
      clickRadio('category', 'multi');
      search(djs);
      todo.push('DJ Mix: file under al DJ (' + djs.join(', ') + ') solo se la release è accreditata a lui, altrimenti Various Artists');
      act('Usa Various Artists', () => { clickRadio('category', 'va'); clickRadio('type', guessType(F.fmt, F.size, T, 'Mixed').type); }, GREY);
    } else if (RM.mode === 'va') {
      clickRadio('category', 'va');
    } else {
      clickRadio('category', 'multi');
      const names = RM.fileUnder.length ? RM.fileUnder : [D.artistSearch].filter(Boolean);
      // "mixed": più artisti, tracce da soli e insieme
      if (/^(?:split|mixed)$/.test(RM.mode)) todo.push((RM.mode === 'mixed' ? 'Né solo split né solo collaborazione ("Neither / not applicable")'
        : 'Split di ' + names.length + ' artisti' + (D.various ? ', non Various Artists' : '')) + (ownFiling() ? ': chi scegli con 🔍 va anche in "File under"' : ''));
      const type = { split: 'split', collab: 'collab', mixed: 'not_applicable' }[RM.mode];
      if (type) { clickRadio('collab_type', type); wantCollab = type; }
      if (RM.mode === 'collab' && names.length > 1) {
        // prima si cerca il profilo "A & B"; se c'è, i singoli artisti si aggiungono non accreditati (wiki "Collaborations" §3)
        collabProfile = joinNames(names.join(' & '));
        if (!filed) searchPerformer(collabProfile);
        names.forEach(find);
        notes.push('Collaborazione: se Rym ha il profilo "' + collabProfile + '", sceglilo; poi i singoli artisti vengono aggiunti non accreditati. Altrimenti scegli solo i singoli.');
      } else if (names.length > 1 || !filed) search(names);
      // nome accreditato: quando la scritta sulla release è diversa da quella che Rym compone da solo
      const extra = RM.featured.concat(RM.guests), boot = bootRemixes();
      if (boot && boot.remixers.length) todo.push('Remix non autorizzati: per Rym il disco è di chi li ha fatti (' + boot.remixers.join(', ') + '); ' + boot.originals.join(', ') + ' va solo nei crediti, come "performer" in testo semplice');
      else if (customCredit(RM.mode, extra)) {
        const credited = creditedString(), lead = (D.artistsList[0] || {}).anv || (D.artistsList[0] || {}).name || '';
        // artista col suo nome di persona: il nome di battesimo ha il suo campo
        const first = !D.firstName || !/\s/.test(lead) ? '' : lead.startsWith(D.firstName + ' ') ? D.firstName : lead.split(/\s+/)[0];
        act('Nome accreditato: ' + credited, () => setCreditedName(credited, first), PURPLE);
      }
      if (extra.length) notes.push('"feat."/"with" nell\'artista: niente file under per ' + extra.join(', ') + ', solo crediti featured/guest.');
    }
    if (hosts.length) notes.push('Mixtape: gli host (' + hosts.join(', ') + ') vanno solo nei crediti, mai nel file under.');
  }

  // 1.5 tipo di release; gli attributi di performance possono spostarla in "Additional releases"
  function fillType(F) {
    const { T, todo, notes, desc } = F;
    let G = guessType(F.fmt, F.size, T);
    const P = perfAttrs(T, G.type), boot = bootRemixes(), S = P.sampler, plain = G.type;
    if (P.additional && G.type !== 'b') G = { type: 'x', reason: 'contenuti ' + P.attrs.filter((a) => ADDITIONAL.some((x) => x[1] === a[0]) || a[0] === 132 || a[0] === 18).map((a) => a[1]).join(', '), sure: false };
    if (boot) G.sure = true; // il motivo è già nella nota sui remix
    F.type = G.type; F.perf = P;
    clickRadio('type', G.type);
    if (S && G.type !== 'b' && !P.other) {
      if (S.album) G.sure = true; // lo dice la riga qui sotto
      if (S.sure) notes.push('Sampler di un album: per Rym è "Additional release" ("Release attributes" §1.2.2).');
      else if (S.album) {
        todo.push('Sampler: "Additional release" va bene se i brani vengono da un album. Se no, usa il pulsante sotto');
        F.act('Non viene da un album: ' + TYPE_NAME[plain], () => { clickRadio('type', plain); uncheck('attrib132'); }, GREY, true);
      } else {
        notes.push(S.many ? 'Sampler con più artisti: quello di un\'etichetta non è "Additional release" ("Release attributes" §1.2.2). Se i brani vengono da un album, usa il pulsante sotto.'
          : 'Sampler: è "Additional release" solo se i brani vengono da un album ("Release attributes" §1.2.2). In quel caso usa il pulsante sotto.');
        F.act('Viene da un album: ' + TYPE_NAME.x, () => { clickRadio('type', 'x'); if (isPrimary()) check('attrib132'); }, GREY, true);
      }
    }
    if (G.unknown) todo.push('Scegli il tipo di release (1.5)');
    else if (!G.sure) todo.push('Tipo stimato: ' + TYPE_NAME[G.type] + ' (' + G.reason + ')');
    if (G.noTimes) notes.push('Durate mancanti o parziali: la stima si basa soprattutto sul numero di tracce.');
    if (G.type === 'c' && D.various) notes.push('Compilation V/A: per Rym è compilation solo se oltre il 50% è già uscito. Se è materiale inedito usa Standard Album.');
    if (G.type === 'j') notes.push('DJ Mix solo se la release è accreditata al DJ che l\'ha mixata.');
    else if (isMixComp()) notes.push('Raccolta mixata senza un DJ accreditato: per Rym non è un DJ Mix.');
    if (boot) todo.push('Remix non autorizzati: per Rym sono un\'uscita normale (' + TYPE_NAME[G.type] + '), non un bootleg');
    if (G.type === 'd') {
      notes.push('Video: solo uscite ufficiali (niente bootleg video). Il videoclip di un solo brano può stare anche come "Music video" (1.5), senza formato ed etichetta.');
      if (desc.includes('Unofficial Release')) todo.push('Video non ufficiale: Rym non accetta video bootleg');
    }
    if (G.type === 'i' && F.size === '12"' && D.year && +D.year < 1976) notes.push('I 12" singoli non esistevano prima del 1976: probabile EP o album.');
    // titolo dei singoli su supporto fisico; i digitali tengono quello del negozio
    const single = G.type === 'i' && !F.digital ? singleTitle(T.tracks, T.title) : '';
    if (single && single.toLowerCase() !== T.title.toLowerCase()) F.titles.push(single);
  }

  // 1.6 data
  function fillDate(F) {
    const { todo, notes, act, fmt, digital } = F;
    // mese e giorno sempre come sulla fonte: se mancano, il campo torna vuoto
    const put = (id, v) => setSelect(id, v) || clearSelect(id);
    const setDate = (y, m, d) => { put('year', y); put('month', m); put('day', d); };
    // anno plausibile per il formato (niente CD prima del 1982, niente digitale prima del 2000)
    let year = D.year, day = D.day;
    if (year && +year < (FORMAT_YEAR[fmt] || 0)) {
      if (digital) {
        todo.push('Data digitale lasciata vuota (prima del 2000): cerca quando è uscita davvero in digitale');
        year = '';
      } else todo.push('Controlla anno e formato (' + year + ', ' + D.formatName + ')');
    }
    // giorno che non esiste nel mese (30 febbraio): resta il mese
    if (+day && +D.month && +day > new Date(+D.year || 2000, +D.month, 0).getDate()) {
      todo.push('Il giorno sulla fonte non esiste (' + [D.year, D.month, day].join('-') + '): controlla la data');
      day = '';
    }
    const bandcampDate = SRC === 'Bandcamp' && D.pubDate && (D.oldDate || D.lateUpload);
    if (setSelect('year', year)) { put('month', D.month); put('day', day); }
    else {
      if (D.year) setDate('', '', ''); // anno che Rym non accetta: niente resti della data di prima
      if (!(digital && D.year) && !bandcampDate) todo.push('Data mancante');
    }
    // Discogs a volte usa l'anno del © come data: Rym non lo accetta (wiki "Add release information" §6)
    const copyright = [...D.notes.matchAll(/[©℗]\s*(?:copyright\s*)?((?:19|20)\d\d)/gi)].map((m) => m[1]);
    if (year && !D.month && copyright.includes(year)) notes.push('Solo l\'anno, uguale a quello del ©/℗: potrebbe essere la data di copyright, non di uscita. Verifica.');
    // Bandcamp: la data di uscita la sceglie l'artista, quella di pubblicazione dice quando l'album è comparso
    if (bandcampDate) {
      act('Usa la data di pubblicazione ' + D.pubDate, () => setDate(...D.pubDate.split('-')), BLUE);
      if (D.relDate && !D.oldDate) {
        act('Usa la data di uscita ' + D.relDate, () => setDate(...D.relDate.split('-')), GREY);
        todo.push('Bandcamp: uscita ' + D.relDate + ', pubblicata ' + D.pubDate + ': scegli la data (pulsanti sotto)');
      }
      notes.push('Se è una ristampa digitale di un disco più vecchio, la data dell\'issue digitale è quando è comparsa in digitale.');
    }
    if (D.preorder) notes.push('Pre-order: su Rym le uscite future vanno solo se annunciate con titolo e data (anno in corso o prossimo).');
    if (D.partOfAlbum) {
      notes.push('Questa traccia fa parte di un album: non è un singolo a sé, salvo che sia uscita anche come singolo.');
      todo.push('Traccia di un album: verifica che esista come singolo');
    }
    if (D.physicalApplied) notes.push('Edizione fisica da Bandcamp: data, etichetta, catalogo e paese vanno verificati sul disco.');
  }

  // release senza un titolo suo: "Untitled" e "Unknown" su Discogs, "[untitled]" su MusicBrainz, "S/T"; in digitale vale il titolo del negozio, anche
  // "Untitled" (wiki "Digital releases" §9)
  function hasNoTitle(F) {
    const is = (re) => [D.title, F.T.title].some((x) => re.test(x.trim()));
    if (is(/^[\[(]?\s*(?:s\/t|self[\s-]?titled)\s*[\])]?$/i) || (D.various && isVarious(F.T.title))) return true;
    if (/^\[/.test(D.title)) return is(UNTITLED) || is(UNKNOWN);
    return SRC === 'Discogs' && (is(UNKNOWN) || (!F.digital && is(UNTITLED)));
  }

  // il titolo previsto dalla wiki: i brani per un singolo ("Release types" §4), la traccia A1 per un EP di quattro brani (§2.1), se no il nome
  // dell'artista ("Add release information" §8.5)
  function wikiTitle(F) {
    const { T, RM, notes, titles } = F, songs = T.tracks.filter((t) => !t.header && !t.extra);
    const list = RM.mode === 'split' || (D.various && RM.mode === 'mixed');
    const artist = list ? RM.fileUnder.map(capName).join(' / ') : D.various && RM.mode === 'collab' ? joinNames(RM.fileUnder.join(', ')) : RM.mode === 'va' || D.various ? 'Various Artists' : D.classical ? D.artist : joinNames(cutGuests(D.artist).name);
    const first = F.type === 'e' && !F.digital && songs.length === 4 && !D.various && RM.mode !== 'split' ? genericTitle(songs[0].plain || songs[0].title) : '';
    F.untitled = true;
    const single = titles.shift(), a1 = !single && !!first && !UNTITLED.test(first), title = single || (a1 ? first : artist);
    if (title.toLowerCase() === T.title.toLowerCase()) return title;
    const really = !a1 && UNTITLED.test(D.title) && !/^\[/.test(D.title); // può anche chiamarsi "Untitled"
    notes.push((single ? 'Release senza titolo: messi i brani, come vuole la wiki per i singoli ("Release types" §4)'
      : a1 ? 'EP di quattro brani senza titolo: messa la traccia A1; se in copertina ne spicca un\'altra, usa quella ("Release types" §2.1)'
        : 'Release senza titolo: messo ' + (list ? 'l\'elenco degli artisti' : 'il nome dell\'artista') + ', come vuole la wiki (§8.5)')
      + (really ? '. Se si chiama davvero «Untitled», usa il pulsante sotto' : '') + '.');
    if (a1) titles.push(artist); else if (really) titles.push('Untitled');
    return title;
  }

  // 2.1 titolo
  function fillTitle(F) {
    const { T, todo, notes } = F;
    if (hasNoTitle(F)) T.title = wikiTitle(F);
    setVal($('#title'), T.title);
    if (T.titleEn && setVal($('#title_en'), T.titleEn)) touched.fields.add('title_en');
    notes.push(...T.warn);
    // testo senza spazi che rompe la pagina (wiki "Text formatting" §4.2)
    const long = [T.title, D.artist].concat(T.tracks.map((t) => t.title)).find((x) => /[^\s\/-]{50}/.test(x || ''));
    if (long) todo.push('Testo lunghissimo senza spazi («' + long.match(/[^\s\/-]{50}/)[0].slice(0, 20) + '...»): Rym chiede di dividerlo con uno o più spazi');
    if (T.capsCheck.length) todo.push('Maiuscole da verificare: ' + T.capsCheck.map((w) => '«' + w + '»').join(', '));
  }

  // 3.1 formato, 3.2 misura del disco (obbligatoria per i vinili)
  function fillFormat(F) {
    const { todo, notes, fmt, size } = F;
    if (!fmt || !clickRadio('format', fmt)) todo.push('Scegli il formato (3.1)');
    if (fmt === 58) notes.push('Digital File: se è uscita anche in FLAC, WAV o ALAC, Rym vuole "Lossless Digital" (3.1).');
    if (F.digital) {
      // di solito sia "Digital file" sia "Streaming" (wiki "Digital releases" §1.1)
      check('attrib122');
      if (D.streaming) check('attrib123');
      if (D.noDownload) notes.push('Questa pagina di Bandcamp non offre il download: se il disco si può solo ascoltare, togli "Digital file".');
    }
    if (D.oldDate) {
      notes.push(SRC + ' indica ' + D.oldDate + ': è la data originale, non quella dell\'uscita digitale. Rym la vuole vuota se non c\'è una fonte affidabile. Probabile issue secondaria (1.1).');
      todo.push('Data originale ' + D.oldDate + ' non usata: probabile issue secondaria (1.1)');
    }
    if (size) clickRadio('disc_size', DISC_SIZE[size]);
    else if (F.oddSize) clickRadio('disc_size', 99);
    else if (fmt === 95) todo.push('Imposta Disc size (3.2)');
  }

  // 3.3 etichetta, 3.4 numero di catalogo (wiki "Catalog numbers")
  function fillLabel(F) {
    const { T, todo, notes, act } = F;
    const { lab, distributor } = pickLabel(D.labels);
    if (distributor) todo.push('«' + lab.name + '» è un distributore digitale, non un\'etichetta: su Rym probabilmente "(No Label)", col numero di catalogo "n/a"');
    const noLabel = lab ? /^not on label/i.test(lab.name) : D.selfReleased;
    const who = noLabel ? 'No Label' : lab ? lab.name : '';
    // Apple Music: la riga ℗ dice chi ha i diritti, non sempre l'etichetta -> solo un pulsante
    if (who && lab && lab.fromP) act('Etichetta? ' + who + ' (dalla riga ℗, verifica)', () => searchLabel(who), BLUE);
    else if (who) searchLabel(who);
    // più numeri per la stessa etichetta: il primo che non è un codice di distribuzione
    const numbers = [...new Set(D.labels.filter((l) => lab && l.name === lab.name && l.catno).map((l) => l.catno))], real = numbers.filter((x) => !isPriceCode(x));
    let catno = real[0] || numbers[0] || '';
    // cose che non sono numeri di catalogo (wiki "Catalog numbers" §8)
    const bad = badCatno(catno, lab && lab.name);
    if (bad) {
      notes.push('Numero di catalogo «' + catno + '» scartato: sembra ' + bad + '.');
      todo.push('Catalogo da verificare sulla costa (' + SRC + ' dà «' + catno + '»: ' + bad + ')');
      catno = '';
    }
    if (!catno) catno = T.titleCat; // sigla presa dal titolo
    if (real.length > 1) todo.push(SRC + ' ha più numeri di catalogo per ' + lab.name + ' (' + real.join(', ') + '): usa quello sulla costa');
    else if (!real.length && numbers.length) todo.push('Catalogo «' + numbers[0] + '»: sembra un codice di distribuzione francese, controlla sulla costa');
    // senza numero (§2, §7): "n/a" se la release non è di un'etichetta o la fonte dice che non ce l'ha; un digitale di un'etichetta resta vuoto, un
    // disco si controlla sulla costa
    const other = D.labels.find((l) => lab && l.name !== lab.name && l.catno);
    if (!catno && (noLabel || (!F.digital && lab && lab.none && !other))) catno = 'n/a';
    else if (!catno && !F.digital && !bad) {
      todo.push(!lab ? SRC + ' non dà l\'etichetta né il numero di catalogo: cercali sul disco; se il numero non c\'è, scrivi "n/a"'
        : other ? SRC + ' non dà un numero per ' + lab.name + ', ma per ' + other.name + ' (' + other.catno + '): scegli l\'etichetta e il suo numero'
          : SRC + ' non dà il numero di catalogo: cercalo sulla costa; se non c\'è, scrivi "n/a"');
    }
    setVal($('#catalog_no'), catno);
    // V/A: il classifier dell'etichetta ([LabelXXXX]) è obbligatorio, si compila appena scegli l'etichetta
    if (radioVal('category') === 'va') {
      if (noLabel) todo.push('V/A senza etichetta: Rym vuole almeno un classifier (1.7), cercalo con "open list"');
      else watchVaLabel();
      if (D.series.length) todo.push('Serie su ' + SRC + ': ' + D.series.join(', ') + ' → cerca il classifier ([DescriptorXXXX]) con "open list"');
      const trib = D.title.match(/\btribute to\s+(.+?)\s*$/i);
      if (trib) todo.push('Tributo: in "Tribute(s)" metti il link [ArtistXXXX] di ' + trib[1]);
    }
    if (noLabel) notes.push('Senza etichetta' + (SRC === 'Bandcamp' ? ' (probabile autoproduzione)' : '') + ': scegli "(No Label)" nei risultati a destra (3.3).');
  }

  // "Kicking Television (Live In Chicago)", "Ambient 1 - Music For Airports" -> "Kicking Television: Live in Chicago", "Ambient 1: Music for
  // Airports"; '' se non è un sottotitolo
  function subtitled(title) {
    const dash = title.match(/^([^:]{2,}?)\s+-\s+(.{3,})$/), br = title.match(/^([^:()]+?)\s+\(([^()]+)\)$/);
    const SUB = /^(?:live (?:at|in|from)\b|recorded (?:at|in|live)\b|vol(?:ume|\.)\s*\S+$|(?:19|20)\d\d\s*-\s*(?:(?:19|20)?\d\d)$|the (?:very )?best of\b|the (?:complete|collected|early|singles|lost)\b|(?:music|songs|sounds) (?:for|from|of)\b|an? (?:tribute|collection|journey|selection|compilation|anthology)\b)/i;
    if (/\bedition\b/i.test(title)) return '';
    if (dash && !(/\d$/.test(dash[1]) && /^\d/.test(dash[2])) && (SUB.test(dash[2]) || !VERSION_WORDS.test(dash[2])) && !/^(?:ep|lp|single|album)$/i.test(dash[2])) return dash[1] + ': ' + dash[2];
    return br && SUB.test(br[2]) ? br[1] + ': ' + br[2] : '';
  }

  // titoli da proporre con un pulsante; quello dei singoli è già in lista
  function proposeTitles(F) {
    const { T, RM, notes, titles } = F;
    // split senza un titolo vero: il titolo è l'elenco degli artisti (wiki §8.5)
    if (RM.mode === 'split' && F.type !== 'i' && !F.untitled && / \/ /.test(D.title) && RM.fileUnder.length) {
      titles.push(RM.fileUnder.join(' / '));
      notes.push('Split: se la release non ha un titolo vero, il titolo è l\'elenco degli artisti (pulsante sotto)');
    }
    // sottotitolo: con i due punti, non con " - " o tra parentesi (wiki §8.2)
    if (!F.untitled && F.type !== 'i') titles.push(subtitled(T.title));
    // "Album (Deluxe Edition)", "(2011 Remaster)", "(Bonus Track Version)": lo dicono già gli attributi, di solito non è il titolo
    const bare = T.title.replace(/\s*[(\[](?:(?:super\s+)?deluxe(?:\s+(?:edition|version))?|(?:(?:19|20)\d\d\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+(?:version|edition|(?:19|20)\d\d))?|(?:limited|special|collector'?s)\s+(?:edition|version)|bonus\s+tracks?(?:\s+(?:version|edition))?)[)\]]$/i, '');
    if (bare && bare !== T.title) {
      titles.push(bare);
      notes.push('«' + T.title.slice(bare.length).trim() + '»: lo dicono già gli attributi (3.6); se non fa parte del titolo, usa il pulsante sotto');
    }
    // edition name: solo il testo stampato sulla release, solo per le issue secondarie (wiki §9)
    const ed = findEdition(T.title, D.formatTexts);
    if (ed) {
      F.act('Edition name: ' + ed.name + (ed.inTitle ? ' (togli dal titolo)' : ''), () => {
        setVal($('#addendum'), ed.name); touched.fields.add('addendum');
        if (ed.inTitle) setVal($('#title'), ed.cutTitle);
      }, PURPLE);
      notes.push('Edition name «' + ed.name + '»: solo se stampato sulla release, e solo per un\'issue secondaria (pulsante sotto)');
    }
  }

  // 3.5 paese: vuoto = tutto il mondo; per il digitale Rym non lo vuole
  function fillCountry(F) {
    const { todo, notes } = F;
    if (F.digital) return clearVal($('#countries'));
    const society = countryFromSocieties(D.rightsSocieties), offer = (x) => F.act('Paese: ' + x.country + ' (' + x.society + ')', () => setVal($('#countries'), x.country), BLUE);
    if (!D.country) {
      if (society.length === 1) { offer(society[0]); todo.push(SRC + ' non dà il paese: la società dei diritti ' + society[0].society + ' indica ' + society[0].country); }
      return;
    }
    const C = mapCountries(D.country);
    setVal($('#countries'), C.value);
    // "Europe" solo quando non c'è modo di trovare il paese: spesso lo dice la società dei diritti (wiki "Places issued")
    if (/\bEurope\b/.test(C.value)) {
      if (society.length === 1) {
        offer(society[0]);
        todo.push('"Europe" solo se nessun indizio dà il paese: la società dei diritti ' + society[0].society + ' indica ' + society[0].country);
      } else notes.push('"Europe" è ammesso solo per etichette multinazionali, senza distributore nazionale e con BIEM/BEL o nessuna società dei diritti. Controlla la release.');
      if (D.depositoLegal) notes.push('C\'è un Depósito Legal: indizio di un\'uscita spagnola (o portoghese).');
    }
    if (C.skipped.length) notes.push(SRC + ' indica "' + C.skipped.join(', ') + '": è un\'area, non un paese. Lasciato vuoto (vuoto = mondiale).');
    if (C.unknown.length) todo.push('Paese "' + C.unknown.join(', ') + '" non esiste su Rym: sceglilo a mano (3.5)');
  }

  // Bonus Tracks (62), Bonus CD (50), Bonus DVD (51): da "(Bonus Track)" nei titoli e dalle intestazioni della tracklist; non gli extra di un video,
  // né un CD con le stesse tracce del vinile (wiki "Release attributes" §2.1)
  function bonusAttrs(fmt) {
    const key = (t) => looseKey(t.title) || nameKey(t.title), found = D.tracks.some((t) => !t.header && /bonus track/i.test(t.title)) ? [62] : [];
    D.tracks.forEach((t, i) => {
      if (!t.header || !/\bbonus\b/i.test(t.title)) return;
      const after = D.tracks.slice(i + 1), end = after.findIndex((x) => x.header), songs = end < 0 ? after : after.slice(0, end), known = D.tracks.slice(0, i).filter((x) => !x.header).map(key);
      if (!songs.length || songs[0].extra || songs.every((x) => known.includes(key(x)))) return;
      const where = t.title + ' ' + songs[0].pos, newDisc = /^\D*(?:[2-9]|1\d)[-.]0*1$/.test(songs[0].pos);
      found.push(/\b(?:dvd|blu-?ray)\b/i.test(where) ? 51 : /\bcd\b/i.test(where) || (fmt === 60 && newDisc) ? 50 : 62);
    });
    return found;
  }

  // 3.6 attributi dell'issue (descrizioni Discogs + testo libero del formato), 4.3 attributi di performance
  function fillAttributes(F) {
    const { todo, notes, act, desc, mdesc, fmt, vinyl, digital, perf } = F;
    const set = new Set(); // attributi spuntati dallo script
    const add = (id) => { if (!set.has(id) && check('attrib' + id)) set.add(id); };
    const texts = D.formatTexts, free = texts.join(' | ');
    desc.forEach((x) => { if (ATTRIB[x]) add(ATTRIB[x]); });
    SPEEDS.forEach(([re, id]) => { if (mdesc.concat(texts).some((x) => re.test(x))) add(id); });
    if (vinyl) {
      const w = (desc.join(' | ') + ' | ' + free).match(WEIGHT_RE);
      if (w) add(WEIGHTS[w[1]]);
      if (isColored(D.vinylTexts.length ? D.vinylTexts : texts)) add(32); // Colored Vinyl
    }
    TEXT_ATTRIBS.forEach(([re, id, , formats, inTitle]) => { if ((!formats || formats.includes(fmt)) && (re.test(free) || (inTitle && (inTitle === true ? re : inTitle).test(D.title)))) add(id); });
    bonusAttrs(fmt).forEach(add);
    if (F.T.enhanced) add(63);                            // Enhanced CD, anche se la fonte non lo dice
    // Digital Download: solo un codice nella confezione, non un acquisto su Bandcamp
    if (SRC !== 'Bandcamp' && !digital && (free + '\n' + D.notes).split(/[.;\n]/).some((x) => /download (code|card|coupon|voucher)|includes? (a )?(digital )?download/i.test(x) && !/\b(?:no|not|without|never|\w+n't)\b.*download/i.test(x))) add(101);
    if (D.boxSet) add(12);                                // Box Set
    if (D.formatName === 'Memory Stick') add(80);         // USB/Flash Drive
    if (D.formatName === 'Flexi-disc') add(66);           // Flexi-disc
    if (digital && D.noArt) add(83);                      // No Artwork [Digital]
    if (desc.includes('Unofficial Release') && (desc.includes('Mixed') || desc.includes('Mixtape'))) add(100); // Unauthorized mixtape/DJ mix
    // un secondo supporto DVD con il CD: probabile "Bonus DVD"
    const more = D.formatsAll.filter((x) => !isContainer(x)).slice(1);
    if (fmt === 60 && more.some((x) => /^(DVD|Blu-ray)/.test(x.name))) { add(51); notes.push('Bonus DVD: verifica che il DVD abbia materiale in più rispetto all\'uscita originale.'); }
    if (vinyl && more.some((x) => x.name === 'CD')) notes.push('Vinile con CD: "Bonus CD" solo se il CD ha materiale in più, non se è lo stesso album.');
    // confezione citata solo nelle note Discogs: da confermare
    PACK_NOTES.forEach(([re, id, name, formats]) => {
      if (!set.has(id) && (!formats || formats.includes(fmt)) && re.test(D.notes)) act('Spunta ' + name + ' (dalle note)', () => check('attrib' + id), GREY);
    });
    // attributi che su Rym si escludono
    const drop = (id) => {
      const el = document.getElementById('attrib' + id);
      if (set.delete(id) && el && el.checked && touched.attribs.delete('attrib' + id)) el.click();
    };
    if (set.has(73)) drop(16);                              // Numbered: niente Limited
    if (set.has(60) || set.has(110)) drop(81);              // replica LP, MusicPac: niente Paper/Cardboard Sleeve
    if (['i', 'e', 'c'].includes(F.type)) drop(37);         // Abridged: non per singoli, EP e compilation

    // attributi di performance: solo sulla primary issue (wiki "Add release information" §20)
    if (!F.primary) return;
    perf.attrs.forEach(([id]) => add(id));
    notes.push(...perf.warn);
    if (perf.liveHint) {
      todo.push('Live? Indizio: ' + perf.liveHint + '. Spuntalo solo se registrato davanti a un pubblico (pulsante sotto)');
      act('Spunta Live', () => check('attrib5'), GREY);
    }
    if (perf.aiHint) {
      todo.push('Le note parlano di musica fatta con l\'AI: spunta "AI-generated" solo se lo è quasi tutta (pulsante sotto)');
      act('Spunta AI-generated', () => check('attrib133'), GREY);
    }
    // colonne sonore: file under ai compositori con almeno il 25%, altrimenti Various Artists (wiki §3.2)
    if (!D.classical && perf.attrs.some((a) => [53, 54, 55, 56].includes(a[0]))) {
      const comps = [...new Set(D.creditList.filter((c) => /composed by|^composer|^score|music by/i.test(c.role)).map((c) => c.name))];
      if (comps.length) notes.push('Colonna sonora: file under ai compositori con almeno il 25% della release: ' + comps.slice(0, 4).join(', '));
      comps.slice(0, 5).forEach((c) => act('Cerca compositore: ' + capName(c), () => searchPerformer(c), BLUE, true));
    }
  }

  // data di registrazione e lingue dei testi: solo sulla primary issue
  function fillRecording(F) {
    if (!F.primary) return;
    const rec = recordingDates();
    if (rec) {
      [['rec_from', rec.from], ['rec_to', rec.to]].forEach(([id, d]) => { if (d) { setSelect(id + '_year', d.y); setSelect(id + '_month', d.m); setSelect(id + '_day', d.d); } });
      touched.fields.add('rec');
    }
    const langs = D.classical ? [] : lyricLanguages(F.T);
    if (langs.length) F.act('Lingue: ' + langs.join(', '), () => { setVal($('#languages'), langs.join(', ')); touched.fields.add('languages'); }, BLUE);
  }

  // 3.7 tracklist: dalla modalità Advanced, poi di nuovo Simple come chiede Rym; restituisce gli artisti già collegati in passato
  function fillTracks(F) {
    const { T, todo } = F;
    if (D.incomplete) todo.push(D.incomplete);
    if (!T.tracks.length) return [];
    const list = formRows(T).join('\n');
    try {
      W.goAdvanced();
      $('#track_advanced').value = list;
      W.goSimple();
      touched.tracks = true;
      lastT = T; bareTitles = new Set(T.tracks.filter((t) => !t.led).map((t) => t.title));
      rememberFiled();
      linkTrackArtists();
      const known = linkRemembered();
      decorateTracks();
      watchTracks();
      watchCreditLinks();
      return known;
    } catch (e) {
      console.warn('Postino:', e);
      GM_setClipboard(list);
      todo.push('Tracklist non inserita: è negli appunti, incollala in Advanced');
      return [];
    }
  }

  // 5.1 fonte: solo il link
  function fillSources(F) {
    const box = $('#notes'), url = D.url.replace(/\(/g, '%28').replace(/\)/g, '%29');
    if (box && url && !box.value.includes(url)) {
      setVal(box, (box.value ? box.value.replace(/\s+$/, '') + '\n' : '') + url);
      touched.notesUrl = url;
    }
    if (D.fromMaster) F.todo.push('Dal master Discogs è stata presa la release principale: controlla che sia l\'issue che hai');
  }

  // 1.1 primary o secondaria, e altri avvisi
  function issueNotes(F) {
    const { todo, desc } = F;
    if (desc.includes('Reissue') || desc.includes('Repress')) todo.push('Ristampa: imposta la primary issue (1.1)' + (F.primary ? ' e ricompila: su un\'issue secondaria data di registrazione, attributi di performance e quasi tutti i crediti non vanno' : ''));
    else if (D.masterYear && D.year && +D.year > +D.masterYear && D.mainRelease !== D.id) todo.push('Probabile ristampa (prima uscita ' + D.masterYear + '): aggiungila come issue (1.1)');
    // un sampler è un disco a sé, uscito solo come promo: può essere la primary issue
    if (desc.includes('Promo') && !F.perf.sampler) todo.push('Promo: va come issue secondaria (1.1), salvo che il disco sia uscito solo così');
    if (/^8-track/i.test(D.formatName) && !F.T.programs) todo.push('8-Track: Rym vuole i programmi P1, P2, P3, P4 nel campo del numero, con le tracce sotto: sistemali a mano');
    if (new Set(D.labels.map((l) => l.name)).size > 1) todo.push('Più etichette su ' + SRC + ': scegli la più specifica o la più vicina all\'artista' + (radioVal('category') === 'va' ? '; nel campo "Label(s)" dei V/A (1.7) puoi metterle tutte' : ''));
    // digitale non autorizzato (wiki "Digital releases" §4) e interviste digitali (§7)
    if (F.digital && desc.includes('Unofficial Release') && !bootRemixes()) todo.push('Digitale non autorizzato: Rym accetta solo registrazioni mai uscite prima e scaricabili, non singoli né raccolte di brani già usciti');
    if (F.digital && F.perf.attrs.some((a) => a[0] === 14)) todo.push('Rym non accetta uscite digitali di sole interviste');
  }

  // crediti: righe pronte in testo semplice, da collegare con 🔍; featured, guest e remixer compresi
  function offerCredits(F, known) {
    const { T, notes } = F;
    const lines = creditLines(T);
    // solo i nomi che compaiono davvero in tracklist o nei crediti
    const keys = new Set(lines.map((l) => l.name).concat(T.tracks.filter((t) => t.led).flatMap((t) => splitArtists(cutGuests(t.artist).name).filter((x, i) => i % 2 === 0))).flatMap((n) => [nameKey(n), '~' + looseKey(n)]));
    const used = known.filter((n) => keys.has(nameKey(n)) || (looseKey(n) && keys.has('~' + looseKey(n))));
    if (used.length) notes.push('Artisti già collegati in passato: ' + used.join(', ') + ' (se uno è sbagliato, scrivi il codice giusto al suo posto)');
    const boot = bootRemixes();
    if (boot) boot.originals.forEach((name) => lines.push({ name, roles: ['performer'], tracks: '', plain: true }));
    // su un'issue secondaria solo featured, guest e remixer (wiki "Add release information" §18.5)
    const allowed = (primary) => (primary ? lines : lines.map((l) => Object.assign({}, l, { roles: l.roles.filter((r) => /^(?:featured|guest|remixer)$/.test(r)) })).filter((l) => l.roles.length));
    const n = allowed(F.primary).length;
    if (n) F.act('Aggiungi ' + n + (n === 1 ? ' riga di crediti' : ' righe di crediti') + ' (poi collega con 🔍)', () => addCreditLines(allowed(isPrimary())), GREEN, true);
    // gli ospiti tolti dai titoli si perderebbero senza i crediti
    if (T.featured.length || T.guests.length || T.tracks.some((t) => cutGuests(t.artist).guests.length)) F.todo.push('Gli ospiti (feat., with) vanno solo nei crediti: aggiungili col pulsante verde');
    if (unknownRoles.size) notes.push('Ruoli che Rym non ha, non scritti nei crediti: ' + [...unknownRoles].join(', '));
    if (oddTracks.size) F.todo.push('Crediti con tracce che non sono in tracklist, da correggere prima dell\'invio: ' + [...oddTracks].join('; '));
    if (n < lines.length) notes.push('Issue secondaria: solo i crediti featured, guest e remixer; gli altri vanno sulla primary.');
  }

  // edizione fisica venduta su Bandcamp: la stessa release diventa un'issue fisica
  function applyPhysical(p) {
    const txt = [p.name, p.type, p.desc].filter(Boolean).join(', ');
    const format = p.format || (/vinyl|\blp\b|record|7"|10"|12"/i.test(txt) ? 'Vinyl' : /cassette|tape/i.test(txt) ? 'Cassette' : /\bcd\b|compact disc/i.test(txt) ? 'CD' : '');
    if (!format) return toast('Formato dell\'edizione non riconosciuto.', false);
    const descs = [];
    const size = txt.match(/\b(7|10|12)\s*(?:"|''|”|-?inch\b|in\b)/i);
    if (format === 'Vinyl' && size) descs.push(size[1] + '"');
    else if (format === 'Vinyl' && /\blp\b/i.test(txt)) descs.push('LP');
    if (/\blimited\b/i.test(txt) || p.edition) descs.push('Limited Edition');
    if (/\bnumbered\b/i.test(txt)) descs.push('Numbered');
    const [y, m, d] = p.date.split('-');
    D = Object.assign({}, D, {
      formatName: format, descriptions: descs, formatTexts: [txt], vinylTexts: format === 'Vinyl' ? [p.desc || p.name] : [],
      lossless: false, streaming: false, noDownload: false, noArt: false,
      tracks: SIDED_FMT.test(format) && D.tracks.every((t) => t.sidePos) ? D.tracks.map((t) => Object.assign({}, t, { pos: t.sidePos })) : D.tracks, // posizioni lette nei titoli
      labels: (D.labels.length || !p.catno ? D.labels : [{ name: 'Not On Label' }]).map((l) => Object.assign({}, l, { catno: p.catno })),
      year: y || D.year, month: y ? m : D.month, day: y ? d : D.day,
      country: countryFromLocation(D.labelLocation), physicalApplied: true, oldDate: '', lateUpload: false, pubDate: ''
    });
    fill();
  }

  // =====================================================================
  // 21. PANNELLO
  // =====================================================================
  const panel = css(document.createElement('div'), {
    position: 'fixed', top: '70px', right: '15px', width: '320px', maxHeight: '80vh', overflowY: 'auto',
    background: '#1e2433', color: '#eee', border: '2px solid #c0392b', borderRadius: '8px', padding: '10px',
    zIndex: 99999, fontSize: '13px', lineHeight: '1.4', boxShadow: '0 3px 10px rgba(0,0,0,.5)'
  });

  panel.id = 'postino';
  const banner = (text, color) => '<div style="background:' + color + ';color:#fff;border-radius:4px;padding:6px;margin:6px 0">' + esc(text) + '</div>';

  // campo del link + "Compila modulo": con un link importa la release e compila, senza ricompila quella caricata
  let importNo = 0; // vale solo l'ultimo link chiesto

  function importRow() {
    const row = css(document.createElement('div'), { margin: '6px 3px 2px', display: 'flex', gap: '4px' });
    row.innerHTML = '<input id="postino_link" type="text" placeholder="Link della release (Discogs, Bandcamp…)" style="flex:1;min-width:0;font-size:12px;padding:3px">';
    const field = row.querySelector('input'), label = 'Compila modulo';
    const failed = (why) => toast('Importazione non riuscita: ' + (why === 404 ? 'release non trovata, controlla il link' : why === 429 ? 'troppe richieste, riprova tra un minuto' : typeof why === 'number' ? 'la fonte ha risposto con l\'errore ' + why : why), false);
    const go = () => {
      const link = field.value.trim();
      if (!link) return D ? fill() : toast('Incolla il link di una release', false);
      const no = ++importNo;
      const end = (then) => (x) => { if (no === importNo) { run.textContent = label; then(x); } };
      run.textContent = '…';
      importFromLink(link, end((data) => {
        if (!loadRelease(data)) return failed(NO_DATA);
        const now = panel.querySelector('#postino_link');
        if (now && now.value.trim() === link) now.value = '';
        fill();
      }), end(failed));
    };
    const run = css(btn(label, go, GREEN), { margin: '0' });
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    row.appendChild(run);
    return row;
  }

  // (ri)disegna il pannello; lo riapre se era stato chiuso
  function renderPanel() {
    const typed = (panel.querySelector('#postino_link') || {}).value || ''; // link non ancora usato
    const other = D ? artistMismatch() : null;
    const lab = D && D.labels[0] ? D.labels[0] : { name: '', catno: '' };
    panel.innerHTML =
      '<div style="font-weight:bold;font-size:15px;margin-bottom:4px">Postino' + (D ? ' · ' + esc(SRC) + ' → Rym' : '') + '<span id="postino_x" title="Chiudi" style="float:right;cursor:pointer;opacity:.6">✕</span></div>' +
      (D ? '<div><b>' + esc(D.artist) + '</b> – ' + esc(D.title) + '</div>' +
        '<div>' + esc([D.year, D.formatName === 'File' ? 'Digitale' : D.formatName, D.descriptions.join(', ')].filter(Boolean).join(' · ')) + '</div>' +
        '<div>' + esc([lab.name, lab.catno, D.country].filter(Boolean).join(' · ')) + '</div>' +
        '<div style="opacity:.7">' + D.tracks.filter((t) => !t.header).length + ' tracce</div>' +
        // le impostazioni non toccano il modulo finché non si preme "Compila modulo"
        (settingsChanged && filled ? banner('Impostazioni cambiate: premi "Compila modulo" per applicarle (le tue correzioni a mano verranno sostituite).', BLUE) : '') +
        (other ? banner('Questa pagina è dell\'artista "' + other + '", la release è di "' + D.artist + '". Apri la pagina Add release giusta.', RED) : '') : '');
    panel.querySelector('#postino_x').addEventListener('click', () => panel.remove());
    panel.appendChild(importRow());
    panel.querySelector('#postino_link').value = typed;
    if (D) {
      watchFiledUnder();
      watchCredited();
      panel.appendChild(settings(other));
      if (lastReport) panel.appendChild(report(lastReport));
    }
    if (!panel.isConnected) document.body.appendChild(panel);
  }

  // pulsanti e impostazioni della release caricata
  function settings(other) {
    const bar = document.createElement('div');
    bar.id = 'postino_bar';
    const add = (label, run, color) => bar.appendChild(btn(label, run, color));
    const changed = (set) => (e) => { set(e.target); settingsChanged = true; renderPanel(); };
    if (other) add('Cerca "' + D.artistSearch + '" su Rym', () => GM_openInTab('https://rateyourmusic.com/search?searchterm=' + encodeURIComponent(D.artistSearch) + '&searchtype=a', { active: true }), RED);
    if (D.artUrl) add('Copertina originale', () => GM_openInTab(D.artUrl, { active: true }));
    if (D.physicalApplied) add('Torna al digitale', () => { loadRelease(JSON.parse(imported)); fill(); }, GREY);

    // maiuscole: un menu per il titolo e uno per la tracklist
    const caps = css(document.createElement('div'), { margin: '3px', fontSize: '12px' });
    const options = [['auto', 'Auto'], ['en', 'Inglese'], ['other', 'Altra lingua'], ['keep', 'Come sulla fonte']];
    const menu = (id, now) => '<select id="' + id + '" style="font-size:11px;margin:0 6px 0 3px">' + options.map(([v, l]) => '<option value="' + v + '"' + (v === now ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>';
    caps.title = 'Auto: titolo per titolo secondo la lingua. Altra lingua: solo iniziale (tedesco: sostantivi maiuscoli). Come sulla fonte: solo per grafie ufficiali ammesse dalla wiki.';
    caps.innerHTML = 'Maiuscole – titolo' + menu('postino_capt', capsTitle) + '<br>Tracklist' + menu('postino_capr', capsTracks);
    caps.querySelector('#postino_capt').addEventListener('change', changed((el) => { capsTitle = el.value; }));
    caps.querySelector('#postino_capr').addEventListener('change', changed((el) => { capsTracks = el.value; }));
    bar.appendChild(caps);

    // edizioni fisiche in vendita su Bandcamp
    if (D.physical.length && !D.physicalApplied) {
      const head = css(document.createElement('div'), { margin: '6px 3px 2px', fontSize: '12px', opacity: '.9' });
      head.textContent = 'Edizioni fisiche su Bandcamp:';
      bar.appendChild(head);
      D.physical.forEach((p) => add((p.format || p.type || '?') + (p.name ? ' – ' + p.name.slice(0, 40) : ''), () => applyPhysical(p), PURPLE));
    }

    // minutaggio di vinili e nastri: solo se la fonte ce l'ha
    if (isAnalog() && !durNotPrinted() && D.tracks.some((t) => t.dur)) {
      const times = css(document.createElement('label'), { display: 'block', margin: '3px', cursor: 'pointer' });
      times.title = 'Vinili e nastri: su Rym solo se è stampato sul supporto o sulla copertina';
      times.innerHTML = '<input type="checkbox" id="postino_dur"' + (durVinyl ? ' checked' : '') + '> Importa minutaggio (se stampato)';
      times.querySelector('input').addEventListener('change', changed((el) => { durVinyl = el.checked; }));
      bar.appendChild(times);
    }
    return bar;
  }

  // riepilogo: conferma, dettagli (chiusi) e pulsanti
  function report({ lines, actions }) {
    const out = css(document.createElement('div'), { marginTop: '6px' });
    out.id = 'postino_out';
    out.innerHTML = '<div style="color:#7dda8a;font-size:12px">✔ Compilato</div>' +
      (lines.length ? '<details style="margin-top:6px;opacity:.8;font-size:12px"><summary style="cursor:pointer">Dettagli</summary>' + lines.map((l) => '<div>' + esc(l) + '</div>').join('') + '</details>' : '');
    actions.filter((a) => !(a.once && a.done)).forEach((a) => {
      const text = () => (a.done ? '✔ ' : '') + a.label;
      const b = btn(text(), () => {
        a.run();
        a.done = true;
        if (a.once) b.remove(); else b.textContent = text();
      }, a.color);
      out.appendChild(b);
    });
    return out;
  }

  renderPanel();

  // voce nel menu di Tampermonkey, per non aggiungere pulsanti al pannello
  GM_registerMenuCommand('Dimentica gli artisti ricordati', () => { GM_deleteValue(MEM); links.clear(); toast('Artisti ricordati cancellati'); });

  // 🔍 anche su una pagina appena aperta: dopo l'anteprima, o modificando una release
  watchCreditLinks();
  decorateTracks();
})();
