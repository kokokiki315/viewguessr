// Fetches live view counts for every video listed in data/sources.json
// and writes data/videos.json for the game. Runs daily in GitHub Actions.
// Usage: YT_API_KEY=xxx node scripts/fetch-videos.mjs
import { readFile, writeFile } from 'node:fs/promises';

const KEY = process.env.YT_API_KEY;
if (!KEY) { console.error('Missing YT_API_KEY environment variable'); process.exit(1); }

const API = 'https://www.googleapis.com/youtube/v3';

// Tidy YouTube titles and channel names so they fit on the game cards
const TAGS = /(official|video|audio|lyrics?|m\/v|\bmv\b|4k|\bhd\b|visuali[sz]er|remaster(ed)?|music|clip)/i;
export function cleanTitle(t) {
  let s = t.split(/\s*[|｜]\s*|\s\/\/\s/)[0];                 // keep the part before the first |
  s = s.replace(/#[\p{L}\p{N}_]+/gu, '');                         // hashtags
  s = s.replace(/[(\[【][^)\]】]*[)\]】]/g, m => TAGS.test(m) ? '' : m); // (Official Video), [MV] ...
  s = s.replace(/\s*\b(official (music )?video|official audio|lyric video|m\/v|mv)\s*$/i, '');
  s = s.replace(/\p{Extended_Pictographic}|\uFE0F/gu, '');         // emoji
  s = s.replace(/\s{2,}/g, ' ').replace(/^[\s\-–:]+|[\s\-–:]+$/g, '').trim();
  if (s.length < 2) s = t.trim();
  return s.length > 70 ? s.slice(0, 67).trimEnd() + '…' : s;
}
export function cleanChannel(c) {
  let s = c.replace(/\s*-\s*Topic$/i, '');
  if (/VEVO$/.test(s)) s = s.replace(/VEVO$/, '').replace(/([a-z])([A-Z])/g, '$1 $2'); // LuisFonsiVEVO -> Luis Fonsi
  s = s.split(/\s+[-–|]\s+/)[0].trim();                              // "Cocomelon - Nursery Rhymes" -> "Cocomelon"
  return s || c;
}

const src = JSON.parse(await readFile('data/sources.json', 'utf8'));
const minViews = src.minViews ?? 1_000_000;

async function api(path, params) {
  const url = `${API}/${path}?${new URLSearchParams({ ...params, key: KEY })}`;
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(`${path}: ${body.error?.message || res.status}`);
  return body;
}

// 1. Collect video IDs (first pack listed wins if an ID appears twice)
const packOf = new Map();
const add = (id, pack) => { if (id && !packOf.has(id)) packOf.set(id, pack); };

for (const [pack, def] of Object.entries(src.packs)) {
  for (const id of def.ids || []) add(id, pack);
  for (const pl of def.playlists || []) {
    let pageToken = '', got = 0;
    try {
      while (got < (pl.max ?? 50)) {
        const r = await api('playlistItems', { part: 'contentDetails', playlistId: pl.id, maxResults: 50, ...(pageToken && { pageToken }) });
        for (const it of r.items) { if (got++ < (pl.max ?? 50)) add(it.contentDetails.videoId, pack); }
        if (!r.nextPageToken) break;
        pageToken = r.nextPageToken;
      }
      console.log(`playlist ${pl.note || pl.id}: ${got} videos`);
    } catch (e) {
      console.warn(`skipped playlist ${pl.note || pl.id}: ${e.message}`);
    }
  }
}

// 2. Look up titles and stats, 50 IDs per request
const ids = [...packOf.keys()];
const videos = [];
for (let i = 0; i < ids.length; i += 50) {
  const batch = ids.slice(i, i + 50);
  const r = await api('videos', { part: 'snippet,statistics', id: batch.join(','), maxResults: 50 });
  const found = new Set();
  for (const it of r.items) {
    found.add(it.id);
    const views = Number(it.statistics?.viewCount);
    if (!Number.isFinite(views) || views < minViews) continue; // hidden counts or too small
    videos.push({
      id: it.id,
      title: cleanTitle(it.snippet.title),
      channel: cleanChannel(it.snippet.channelTitle),
      views,
      year: Number(it.snippet.publishedAt?.slice(0, 4)) || 0,
      pack: packOf.get(it.id),
    });
  }
  for (const id of batch) if (!found.has(id)) console.warn(`not found or private: ${id}`);
}

videos.sort((a, b) => b.views - a.views);
const packs = Object.fromEntries(Object.entries(src.packs).map(([k, d]) => [k, d.label || k]));
const out = { updated: new Date().toISOString(), count: videos.length, packs, videos };
await writeFile('data/videos.json', JSON.stringify(out, null, 0).replace(/\},\{/g, '},\n{') + '\n');
console.log(`wrote ${videos.length} videos to data/videos.json`);
