# Postino

A userscript that fills in the **Rateyourmusic "Add Release" form** from a link, following the Rym wiki.

It reads **Discogs**, **Bandcamp**, **Beatport**, **MusicBrainz**, **Apple Music** and **Deezer**. It never submits anything: you check the form, then preview and submit it yourself.

Version **1.2.1**, in [English](postino.en.user.js) and [Italian](postino.it.user.js).

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (free) on Chrome or Firefox.
2. On Chrome, go to *Extensions → Tampermonkey → Details* and turn on **"Allow user scripts"**.
3. Open [`postino.en.user.js`](postino.en.user.js) or [`postino.it.user.js`](postino.it.user.js), click **Raw** and confirm. Or create a new script in Tampermonkey, paste the file and save.

## How to use

1. Open the **Add Release** page of the artist on Rym.
2. Paste the link of the release in the Postino panel and press **Fill form**.
3. Use the buttons you need, check everything, then preview and submit.

The panel has two settings. Press **Fill form** again to apply them:

- **Caps**, for the title and for the tracklist: Auto, English, Other language, As on source.
- **Import track times**, for records and tapes: Rym wants them only if they are printed on the item or the sleeve.

If Discogs refuses the request, Postino reads the release page instead. If that fails too, it asks once for a free personal token: *Discogs → Settings → Developers → Generate new token*.

## What it fills in

- **Artist and category**: Various Artists only from 5 artists on, whatever Discogs says. A record by 2-4 artists is a split when each track is by one of them, a collaboration when they are always together, "Neither / not applicable" when it is a bit of both. Featured artists, compilers and mixtape hosts go in the credits, never in "File under".
- **Release type**: the one the source gives. Without it, an estimate from the number and the length of the tracks: 2-3 songs are a single only if the record is named after one of them, and a split with one track per artist is an EP. A sampler is an additional release when its tracks come from an album, not when it is a label sampler.
- **Date, format and disc size**, with a note when the date is impossible or looks like the © year. Bandcamp is always Lossless Digital, with "Digital file" and "Streaming".
- **Title**, without catalog codes, "Free Download", "VA" and generic soundtrack subtitles. An untitled release gets the name of the artist, a four-track EP the title of track A1. The English translation of a non-Latin title goes in the localized field.
- **Label and catalog number**: the most specific label, not the group or the distributor. Barcodes, label codes and Amazon codes are left out, and a code found in the title is used. If the release has no number the field gets `n/a`. It stays empty for digital releases on a label, and when the source does not say.
- **Country**, with the names Rym uses. Digital releases get none.
- **Attributes**: colored vinyl, weight, speed, gatefold, limited, numbered, remastered, box set... and live, remixes, instrumental, demo, archival, soundtrack...
- **Recording date**, only when the source states it.
- **Tracklist**:
  - positions as Rym wants them: `A01` → `A1`, `1-1` → `1.1`, `AA` → `B`, `LP2-A1` → `C1`
  - vinyl with plain numbers is divided into sides, 8-track tapes into programs (P1-P4)
  - in sets like LP + CD each format has its own numbers, and the CD goes under "Bonus CD"; disc titles are kept
  - `Artist - Title` when the tracks have their own artists. On a record by one artist, only the other names are written
  - "feat. ..." is removed from titles and artists: guests go in the credits
  - "(Original Mix)" and side names are removed, untitled and unknown tracks become `[untitled]`
  - `Song (Bonus Track)` → `Song [bonus track]`, and the same for hidden and unlisted tracks
  - videos on an enhanced CD and extras on a DVD have a hyphen and no number
- **Capitalization**, title by title: English rules, or only the first letter for other languages, with the special cases of French, Dutch, German, Turkish, Indonesian, Filipino and Russian. Names of places and people keep their capital, artist names their own styling. Words in all capitals become normal, acronyms stay: `The SOUND of NASA` → `The Sound of NASA`. Lost accents come back: `MON PERE` → `Mon père`.
- **Text**: straight quotes and apostrophes, plain hyphens, `Vol. 1`, `RMX` → `Remix`.
- **Classical music**: performers and composers in the right "File under" fields, credited name, works in several movements under a header.
- **Source**: the link of the release.

## What it suggests

Uncertain things are never applied by themselves. You get a button, and you click it only if you agree. Short notes are in **Details**.

- **Credits** with the Rym roles, the tracks and the full name of each artist. Remixers, editors, producers and guests are taken from the titles too, and on Bandcamp from the text of the page. A reissue gets only the credits that Rym allows.
- **Title** for singles (`Track A / Track B`), for subtitles (`Title: Subtitle`), and without "(Deluxe Edition)" or "(Remastered)".
- **Credited name**, **edition name**, **languages** and packaging named only in the notes.
- **Country** from the rights society, when Discogs only says "Europe" or nothing.
- **Date** of release or of publication, and **physical editions**, on Bandcamp.
- **Original cover** in full size.

## Linked artists

Press 🔍 next to a name and pick the artist from the Rym search: its code goes in every track and credit line with that name. It works in the same way when you add the artist in "File under" or type `[Artist123]` by hand. If the printed name is different, it is kept: `[Artist123,Printed Name]`. The 🔍 is also there after a preview, or when you edit a release.

On a split, or a mix of split and collaboration, the artist you pick also goes in "File under", in the order of the release.

Artists from Discogs, MusicBrainz and Beatport are remembered by their id, and linked by themselves on the next releases. If one is wrong, type the right code in its place. To clear the list: Tampermonkey icon → *Forget the remembered artists*.

On classical releases 🔍 links each track to its work.

## Media links

When the release is on Rym, open its media link page: a small panel inserts the listening links, like the Bandcamp player, Apple Music or Deezer.

## Known limits

- Rym has no API: you still pick new artists, label and works from its search results.
- Release type, languages and vinyl sides can be wrong when the source gives no clear information.
- Proper names in titles that are not in English are recognized only in part.
- A rare acronym can be read as a word and lose its capitals: Details lists the words to check.
- Bandcamp pages with their own domain, not `bandcamp.com`, cannot be read.
- Bandcamp, Apple Music and Deezer give no reliable artist id, so the artists linked there are not remembered.
- Beatport, Apple Music and Deezer often show the date of a digital reissue.
- Apple Music gives no label: the name on the ℗ line is only suggested.
- Sources have mistakes too: compare the data with your copy.

## Privacy

The script only reads the release you paste, from its source. The Discogs token is sent only to Discogs. The token, the linked artists and the listening links of the last releases stay in Tampermonkey, on your computer.

## Changelog

**1.2.1**
- One button: paste the link on Rym and press **Fill form**. No more buttons on the source pages, and the panel starts clean at every reload.
- Pick an artist once with 🔍: it is linked in the whole tracklist and in the credits, and remembered for the next releases.
- Guests, remixers, editors and producers are taken from the titles and go in the credits.
- A record by 2-4 artists is a split, a collaboration, or "Neither / not applicable", never Various Artists. On splits, 🔍 also fills "File under".
- 2-3 songs with no main track are an EP. Label samplers are not additional releases.
- Untitled releases get the name of the artist, unknown tracks become `[untitled]`, and a missing catalog number is `n/a`.
- Tracklists: sets like LP + CD, disc titles, 8-track tapes, enhanced CDs, bonus and hidden tracks.
- Capitals title by title, by language: names, acronyms, words in all capitals, lost accents.
- Bandcamp is always Lossless Digital, and the credits written on the page are read.
- Discogs works also when its API refuses the request.
- Every rule was checked again on the Rym wiki.

**1.2.0**
- MusicBrainz, Apple Music and Deezer, classical music, media links.

## Feedback

Bug reports and ideas are welcome: open an [issue](https://github.com/alessandrogiustiniano/postino-rym/issues) with the link of the release.
