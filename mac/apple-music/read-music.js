// Reads songs, play counts, favourites, last-played dates, track numbers, lengths, release dates (the "sort as" of an album too, where you keep the exact date) and your playlists from the Music app. Changes nothing.
function run() {
  const app = Application('Music'); const wasOpen = app.running();
  if (!wasOpen) { app.launch(); delay(20); } // give it time to load the library
  const t = app.libraryPlaylists[0].tracks; const get = (k) => t[k]();
  const kind = get('mediaKind'), name = get('name'), artist = get('artist'), albumArtist = get('albumArtist'), album = get('album'), plays = get('playedCount'), played = get('playedDate'), loved = get('favorited');
  const disc = get('discNumber'), num = get('trackNumber'), of = get('trackCount'), discs = get('discCount'), secs = get('duration'), date = get('releaseDate'), year = get('year'), pid = get('persistentID'), sort = get('sortAlbum');
  // If the library changed halfway through, the lists no longer line up
  if ([artist, albumArtist, album, plays, played, loved, disc, num, of, discs, secs, date, year, pid, sort].some((x) => x.length !== name.length)) throw new Error('the library changed while it was being read');
  const albums = new Map(), at = new Map();
  for (let i = 0; i < name.length; i++) {
    if (kind[i] !== 'song') continue;
    const by = albumArtist[i] || artist[i] || '', al = album[i] || name[i] || '';
    const k = al + '\n' + by; let a = albums.get(k); if (!a) albums.set(k, a = { i: albums.size, t: al, a: by, s: [], p: [i + 1, pid[i]], days: {}, per: {}, discs: 1 });
    if (!a.z && /\d{8}/.test(sort[i] || '')) a.z = sort[i];
    at.set(pid[i], [a.i, a.s.length]);
    a.s.push([name[i] || '', plays[i] || 0, loved[i] ? 1 : 0, played[i] ? Math.floor(played[i].getTime() / 1000) : 0, disc[i] || 0, num[i] || 0, Math.round((secs[i] || 0) * 1000), artist[i] && artist[i] !== by ? artist[i] : '']);
    const d = date[i] ? date[i].toISOString().slice(0, 10) : year[i] > 1000 ? String(year[i]) : ''; if (d) a.days[d] = (a.days[d] || 0) + 1;
    const n = disc[i] || 1; a.per[n] = Math.max(a.per[n] || 0, of[i] || 0); a.discs = Math.max(a.discs, discs[i] || 1);
  }
  const out = [...albums.values()].map(({ i, days, per, discs, ...a }) => {
    // Songs that came out early as singles have their own dates: the album's is the most common one, then the latest
    const d = Object.keys(days).sort((x, y) => days[y] - days[x] || (x < y ? 1 : -1))[0]; if (d) a.d = d;
    // Music counts the songs on each disc, or on some albums the whole album's on every disc
    const n = Object.values(per), all = a.s.length >= n.reduce((x, y) => x + y, 0) || n.every((x) => x === a.s.length); if (n.length < discs || !all) a.x = 1;
    return a;
  });
  // Playlists of your own, smart ones too. A folder, or one of thousands of songs, isn't worth making a list from
  const playlists = [];
  for (const p of app.userPlaylists()) {
    try { if (p.specialKind() !== 'none') continue; const ids = p.tracks.persistentID(); if (!ids.length || ids.length > 5000) continue; const s = ids.map((x) => at.get(x)).filter(Boolean); if (s.length) playlists.push({ n: p.name(), s }); } catch (e) { /* gone or unreadable: leave it out */ }
  }
  if (!wasOpen) app.quit();
  return JSON.stringify({ albums: out, playlists });
}
