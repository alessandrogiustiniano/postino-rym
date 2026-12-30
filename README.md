# Postino 1.2.3 for Rateyourmusic

**Postino** is a userscript that takes a release from **Discogs**, **Bandcamp**, **Beatport**, **MusicBrainz**, **Apple Music** or **Deezer** and fills in the **Rateyourmusic "Add Release" form** for you, following the Rym wiki.

It never submits anything by itself: you check the form, press Preview and submit. You always have the last word.

---

## What's new in 1.2.3

- **Linked artists everywhere**: when you pick an artist with 🔍, type its `[Artist123]` code or add it in "File under", the code goes in every credit line and every track with that name.
- **Guests**: in `A feat. B - Title` and `A Presents B - Title` only A gets the 🔍. Guests written with "feat." in the track artist are proposed in the credits.
- **Single or EP**: when the source does not say it, 2-3 songs are a single only if the record is named after one of them. Otherwise it is an EP, and no new title is proposed.
- **Untitled releases**: the catalog number is proposed as the title, or the artist name when there is no catalog number.
- **Versions**: `(A ft. B Remix)` gives two remixers, not a guest, and the title stays whole. `(Name Edit)` and `(Name Rework)` go in the credits too.
- **"Free Download"** and "Name Your Price" are removed from the titles, so the catalog number next to them is found.
- **Remembered artists**: an artist you linked once is linked by itself on the next releases (Discogs, MusicBrainz and Beatport).
- **Guests on one artist's record**: a track by someone else keeps their name, even when there is only one guest.
- **Capitalization**: the language is detected title by title; names of places and people stay in capitals in six languages; German nouns; "I'm So Tired".
- **Sets with different formats** (LP + CD, CD + DVD): each format has its own line and numbers, and the disc titles are kept.
- **Bandcamp credits** are read with their tracks ("vocals on 3 by ...") and in more languages.
- **Fixes**: "Walking on Sunshine", "The End (Name Remix)"; country tags like `Austin (ro)` on Bandcamp; impossible dates; `&amp;` in titles; a message when the source does not answer.

## What's new in 1.2.2

- **Side names** like "This Side" and "That Side" are not imported any more: they are only used to write `A1, A2, B1` when the source has plain numbers.
- **Disc titles**: "CD 1: The Album" becomes "The Album", and "Disc One" alone is left out, as the wiki asks.
- **Titles**: songs called "Silence" or "Blank" are not deleted any more; "Bossa Nova", "Berlin 99" or "(Volume 10)" are not cut; the remix name stays in "Song feat. X (Y Remix)"; "(With You)" stays in the title.
- **Names** like "Tyler, The Creator" and "Kool & The Gang" are not split into two artists.
- **Slashes** always have spaces ("Intro / Song"), but not in "24/7" or "AC/DC".
- **Silent tracks** in a row become a single `[silence]`.
- **Track times** of cassettes and tapes follow the vinyl rule: only if they are printed.
- **Credits**: "(prod. by X)" goes in the credits as producer.
- **Fixes**: "The End", "The A-Team", "80s", "DJ"; "Live in the Moment" or "Take 5" do not tick wrong attributes.

## What's new in 1.2.1

- **One button**: paste the link of the release in the Rym panel and press **Fill form**. The button on the source pages is gone.
- **Clean panel** at every reload: no data or warnings from the previous record.
- **Discogs** works even when its API refuses the request: the data comes from the release page, or from a personal token you add once.
- **"File under" with an alternative name** (`[Artist123,Name]`): the tracklist is linked too.
- **Fixes**: several people in one credit name now get one line each; acronyms like `JGL` stay in capitals; "The" inside names; old date and country of the page cleared; the Apple Music label from the ℗ line is only a suggestion; 3 different songs with no focal track are an EP; label names written in lowercase keep their styling in the title.

## What's new in 1.2.0

- **New sources**: MusicBrainz, Apple Music and Deezer.
- **Import from link**: paste the link of a release in the Rym panel, without opening the source.
- **Classical music** following the Rym wiki: performers and composers in "File under", work headers, links to the works, credits and title.
- **Media links**: on the Rym media link page, a small panel inserts the listening links of the release.
- **Covers in high quality** from every source.
- **Capitalization**: separate choice for the release title and the tracklist; German nouns; artist names with English rules; Roman numerals, file extensions, phrasal verbs.
- Many fixes: splits and collaborations, remixes, vinyl sides, lettered positions, catalog numbers, credit roles.

## What it fills in

- **Release type**: album, EP, single, compilation, DJ mix, mixtape, additional release, video, music video... An "EP" stated in the title or by the source wins; club 12"s with 4-6 long tracks stay EPs up to 45 minutes. A split or Various Artists release with one track per artist is an EP, not a single. If the source does not say single or EP, a record with 2-3 songs is a single when it is named after one of them, otherwise an EP. On Various Artists releases, "Compilation" is used only for previously released material. "Mixed" means DJ mix only when the tracks are by different artists. When the source gives no clear info, the type is an estimate (see **Details**).
- **Category**: single artist, split, collaboration or Various Artists (5 or more artists):
  - **split**: every track is by only one of the artists
  - **collaboration**: all tracks are by the artists together, or the tracklist has no names. The script searches the profile of the collaboration (`A & B`) first; if you pick it, the single artists you add after it are set as uncredited
  - **not applicable**: mixed cases (some tracks alone, some together)
  - Rym sometimes resets this choice when "File under" changes: the script sets it again (unless you changed it by hand)
  - a release filed under its compiler or presenter, with tracks by other artists, is a Various Artists release: the compiler goes in the credits and "Selector Comp" is ticked
  - mixtape hosts go only in the credits, never in "File under"
- **Classical music** (wiki "Classical music"):
  - "File under" performers: only the ones on the cover, in the order orchestra, choir or ensemble, conductor, soloists. Performers on at least 25% of the release but not on the cover get a "Search (uncredited)" button, and "Credited name" is unticked by itself. Members of a quartet or ensemble are left out
  - "File under" composers: only the ones who wrote at least 25% of the release (by duration)
  - collaboration type "Neither / not applicable"; composition credits (composer, lyricist, arranger) are not added to the release credits, the other roles of the same person stay
  - title without the names of composers and performers; works by the same composer separated by `;`
  - credited name when the performers are written with "and" / "&" (`Felix` + `Weingartner and The London Symphony Orchestra`)
  - tracklist: works in several movements as headers, a work in one track as `Work: Movements`; a 🔍 on each line opens the Rym work search and replaces the line with `[WorkNNN,title as printed]`
- **Date, title, format and disc size** (also non-standard sizes). Promotional text like "Free Download" is removed from the titles. It warns about dates that are impossible for the format and about dates that look like the © year.
- **Localized English title** for titles in a non-Latin script, when the source gives a translation.
- **Label**: the most specific one, skipping label groups and distributors. Beatport's "Label" tag (`Howl Label`) is removed.
- **Catalog number**: left empty when there is none. A code in the release title (`[UX009] Title`) or repeated in all track titles is moved to the catalog number. Amazon codes, label codes (LC), SPARS codes and barcodes are dropped.
- **Country**, with the official Rym names. No country for digital releases. From the rights society when Discogs says "Europe" (SIAE → Italy, GEMA → Germany...).
- **Issue attributes**: colored vinyl, 180 gram, 33 rpm, gatefold, digipak, limited, numbered, remastered, box set, bonus DVD, USB, no artwork...
- **Digital releases**: Digital file and Streaming; stores like Beatport get Digital file only (they are not listening services).
- **Performance attributes**: live, remixes, instrumental, demo recordings, archival, soundtrack, Creative Commons... (more than 50% of the tracks). Remixes are recognised from `(Name Remix)` titles, from words like `Bizzaremix`, from the Remix credits and from release titles like `(Remix)` or `(The Mixes)`; the artist's own versions are not remixes.
- **Recording date**, only when the source states it.
- **Tracklist**:
  - Rym positions (`CD.1` → `1`, `1-1` → `1.1`, `AA` → `B`, `A01` → `A1`); parallel grooves are left as they are
  - lettered positions as normal tracks (`A1a, A1b, A2` → `A1, A2, A3`)
  - vinyl with numbers only (`1, 2, 3, 4`) → sides (`A1, A2, B1, B2`), with a note to check
  - lines without a number for suites, works and sections, in bold
  - sets with different formats: a line with the format (`LP`, `CD`, `DVD`, `7"`) before its tracks, and the title of each disc when it has one
  - double vinyl: the sides go on (`LP2-A1` → `C1`)
  - untitled tracks as `[untitled]`; rows without audio removed
  - "(Original Mix)", "feat. ..." and the release title repeated in every track are removed
  - `Artist - Title` when the tracks have their own artists, with several artists written `A & B` or `A, B & C`. On a record by one artist, only the tracks by someone else get the name
  - splits: as soon as you pick an artist in "File under", its name in the tracklist becomes the Rym code; Various Artists: a 🔍 next to each artist searches it and links it in all its tracks and credit lines. Guests (`feat.`) and `Presents ...` stay as text. When the Rym name is different from the printed one, the code keeps the printed name (`[Artist1409211,The Willers Brothers]`)
- **Text**: straight apostrophes and quotes, plain hyphens, round brackets, `Vol. 1`, `RMX` → `Remix`, no invisible or "decorative" characters.
- **Capitalization**:
  - English rules for English titles (slang like `da` for "the" included), Roman numerals in capitals, `A WAV File`, phrasal verbs (`Keep On`, `Come In`)
  - first letter only for other languages, with the special rules for Turkish, Indonesian, Filipino, French, Dutch and Russian; version words in brackets stay in English capitals (`(Extended Mix)`)
  - common names of places and people stay in capitals (`Voyage à Paris`, `Garota de Ipanema`)
  - German: nouns capitalized when they can be recognised (after articles, possessives, `-ung`, `-heit`...)
  - artist names follow the English rules (`House of Blue`), except deliberate stylings (all lowercase, all capitals, camelCase)
  - titles in two scripts: the translation goes in brackets (`Күһүннүү уураһыы (Autumn Kiss)`)
  - the language is detected title by title, so `Night Drive` and `Il sole` can stay on the same record
- **Sources**: the link of the release.

## What it suggests

Uncertain choices are never applied by themselves: they appear as buttons, and you click only the ones you agree with. Short notes stay in **Details**, closed by default.

- **Credit lines** with the official Rym roles and tracks, featured and guest included. Remixers and editors are taken from `(Name Remix)` and `(Name Edit)` titles when the source has no credits, guests from `A feat. B` track artists; Bandcamp credits written in the text are read too, with their tracks (`mastered by ...`, `vocals on 3 by ...`, `prodotto da ...`). Roles that Rym does not have are left out and listed in **Details**. Press 🔍 on a line to search the artist: the one you pick is linked in the tracklist and in the other lines too.
- **Artists you linked before** are linked by themselves, with their Discogs, MusicBrainz or Beatport id, so artists with the same name are not mixed up. If one is wrong, type the right `[Artist123]` code in its place. To clear the list: Tampermonkey icon → *Forget the remembered artists*.
- **Credited name** with "featuring" / "with" or a name variation; name prefixes by country (`van`, `von`, `de`...).
- **Edition name**, only for secondary issues.
- **Languages** of the lyrics, estimated from the titles.
- **Packaging** mentioned only in the Discogs notes.
- **Single title** in the Rym standard (`Track A / Track B`), and the catalog number as the title of untitled releases.
- **Various Artists**: the label classifier fills in by itself as soon as you pick the label.

## Source extras

- **Discogs**: masters too (the main release is used); aliases and real name of the artist, so no false "another artist's page" warning; the release page is read too, for the track artists the API misses, and it is used on its own when the API refuses.
- **Bandcamp**: release or publish date, pre-orders, physical editions on sale (one click turns the release into a physical issue), label pages with `Artist - Title` in the page title.
- **Beatport**: versions in the titles, remixers in the credits, `DAV (Croatia)` tags cleaned up.
- **MusicBrainz**: works and composers, movements grouped under their work, formats and positions.
- **Apple Music** and **Deezer**: tracks, date, label, writers and other credits.
- **Original cover** in high quality from every source.

## Media links

After you add the release, open its **media link** page on Rym: a small Postino panel shows the listening links of the release (Bandcamp embed, Apple Music, Deezer, Spotify and the others Rym accepts) and inserts the one you click.

## Install

1. Install **Tampermonkey** (free) on Chrome or Firefox, Mac or Windows.
2. **Chrome only**: go to *Extensions → Tampermonkey → Details* and turn on **"Allow user scripts"**.
3. Install the script:
   - open [`postino.en.user.js`](postino.en.user.js), click **Raw**, and Tampermonkey will offer to install it, **or**
   - click the Tampermonkey icon → *Create a new script*, paste the file and save.

An Italian version is also available: [`postino.it.user.js`](postino.it.user.js).

## How to use

1. Open the **Add Release** page of the artist on Rym.
2. Paste the link of the release (**Discogs**, **Bandcamp**, **Beatport**, **MusicBrainz**, **Apple Music** or **Deezer**) in the Postino panel and press **Fill form**.
3. Use the buttons you need, check everything, then press **Preview** and submit.

Every time you reload the page the panel starts clean.

If Discogs refuses the request and its release page cannot be read either, Postino asks once for a **personal token**: create it for free at *discogs.com → Settings → Developers → Generate new token* and paste it. It stays saved in Tampermonkey.

Panel options (they only prepare the data: press **Fill form** to apply them):

- **Caps – title / Tracklist**: Auto, English, Other language, As on source (for the official stylings the wiki allows).
- **Import track times** (vinyl and tape only): Rym wants track times on vinyl and tape only if they are printed on the item or the sleeve.

## Known limits

- **Rym has no API**: you still pick every artist, the label and the works from the search results.
- **Proper names** in non-English titles are recognised only in part: check them by hand.
- **Bandcamp, Apple Music and Deezer** have no reliable artist id, so the artists linked there are not remembered.
- **8-Track** programs (P1-P4) must be set by hand.
- **Estimates**: the release type, the languages, the vinyl sides and some attributes are estimated when the source gives no clear info (see **Details**).
- **Discogs is a secondary source** for Rym: always check the data against your copy.
- **Bandcamp**: only `*.bandcamp.com` pages are supported, not artists with their own domain.
- **Beatport, Apple Music and Deezer** often host digital reissues of older records: check the dates.
- **Apple Music** gives no label: the name on the ℗ line is only suggested, because it is often the rights owner, not the label.

## Privacy

The script only reads the release from the source (the Discogs API or the release page). The optional Discogs token is saved only in Tampermonkey and sent only to Discogs. The data and the list of artists you linked are saved in Tampermonkey on your computer, and only used to fill in the Rym form. Nothing is sent anywhere else.

## Feedback

Bug reports and ideas are welcome. Please open an issue with the link to the release.
