// Fetches live view counts for every video listed in data/sources.json
// and writes data/videos.json for the game. Runs daily in GitHub Actions.
// Usage: YT_API_KEY=xxx node scripts/fetch-videos.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';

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
const packMin = Object.fromEntries(Object.entries(src.packs).map(([k, d]) => [k, d.minViews ?? minViews]));
const add = (id, pack) => { if (id && !packOf.has(id)) packOf.set(id, pack); };

for (const [pack, def] of Object.entries(src.packs)) {
  for (const id of def.ids || []) add(id, pack);
  for (const pl of def.playlists || []) {
    let pageToken = '', got = 0;
    try {
      // a channel can be given by @handle or by name; "top" takes its most-viewed videos
      if (!pl.id && (pl.handle || pl.channel)) {
        let ch = pl.handle ? (await api('channels', { part: 'id,contentDetails', forHandle: pl.handle })).items?.[0] : null;
        if (!ch && pl.channel) {   // search by name (uses the separate 100-a-day search allowance)
          const s = await api('search', { part: 'snippet', type: 'channel', q: pl.channel, maxResults: 1 });
          const cid = s.items?.[0]?.id?.channelId;
          if (cid) ch = (await api('channels', { part: 'id,contentDetails', id: cid })).items?.[0];
        }
        if (!ch) throw new Error('channel not found');
        if (pl.top) {
          const r = await api('search', { part: 'id', channelId: ch.id, order: 'viewCount', type: 'video', maxResults: Math.min(50, pl.top) });
          for (const it of r.items) if (it.id?.videoId) { add(it.id.videoId, pack); got++; }
          console.log(`top videos ${pl.note || pl.channel || pl.handle}: ${got} videos`);
          continue;
        }
        pl.id = ch.contentDetails?.relatedPlaylists?.uploads;
      }
      while (got < (pl.max ?? 50)) {
        const r = await api('playlistItems', { part: 'contentDetails', playlistId: pl.id, maxResults: 50, ...(pageToken && { pageToken }) });
        for (const it of r.items) { if (got++ < (pl.max ?? 50)) add(it.contentDetails.videoId, pack); }
        if (!r.nextPageToken) break;
        pageToken = r.nextPageToken;
      }
      console.log(`playlist ${pl.note || pl.handle || pl.id}: ${got} videos`);
    } catch (e) {
      console.warn(`skipped playlist ${pl.note || pl.handle || pl.id}: ${e.message}`);
    }
  }
}

// 2. Look up titles and stats, 50 IDs per request
const ids = [...packOf.keys()];
const videos = [];
// If YouTube rejects a batch, split it in half and retry, so one odd video can't stop the whole run
async function videoBatch(batch) {
  try {
    return (await api('videos', { part: 'snippet,statistics', id: batch.join(',') })).items;
  } catch (e) {
    if (batch.length === 1) { console.warn(`skipped video ${batch[0]}: ${e.message}`); return []; }
    const mid = batch.length >> 1;
    return [...await videoBatch(batch.slice(0, mid)), ...await videoBatch(batch.slice(mid))];
  }
}
for (let i = 0; i < ids.length; i += 50) {
  const batch = ids.slice(i, i + 50).filter(id => /^[\w-]{11}$/.test(id));
  if (!batch.length) continue;
  const r = { items: await videoBatch(batch) };
  const found = new Set();
  for (const it of r.items) {
    found.add(it.id);
    const views = Number(it.statistics?.viewCount);
    if (!Number.isFinite(views) || views < packMin[packOf.get(it.id)]) continue; // hidden counts or too small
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

// 3. Daily puzzles, chosen in advance and never changed afterwards,
//    so every player gets the same five matchups all day even if the data updates mid-day.
const DAILY_DIFF = ['easy', 'normal', 'normal', 'hard', 'hard'];
let days = {};
try { days = JSON.parse(await readFile('data/daily.json', 'utf8')).days || {}; } catch { /* first run */ }
const byId = new Map(videos.map(v => [v.id, v]));
const dayKey = offset => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const keep = new Set(Array.from({ length: 38 }, (_, i) => dayKey(i - 30)));   // last 30 days + next 7
for (const k of Object.keys(days)) if (!keep.has(k)) delete days[k];

const ratio = (a, b) => Math.max(a.views, b.views) / Math.min(a.views, b.views);
const fits = (a, b, diff) => {
  if (a.views === b.views) return false;
  const q = ratio(a, b);
  return diff === 'easy' ? q >= 4 : diff === 'hard' ? q >= 1.05 && q <= 1.6 : q >= 1.05 && q <= 8;
};
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

let made = 0;
for (let off = -1; off <= 7; off++) {          // -1 covers players whose local date is behind UTC
  const key = dayKey(off);
  if (days[key] && days[key].flat().every(id => byId.has(id))) continue;   // never change an existing day
  const recent = new Set(Object.values(days).flat(2));
  const big = videos.filter(v => v.views >= minViews);   // daily uses well-known videos only
  let pool = big.filter(v => !recent.has(v.id));
  if (pool.length < 40) pool = [...big];
  const used = new Set(), pairs = [];
  for (const diff of DAILY_DIFF) {
    const left = shuffle(pool.filter(v => !used.has(v.id)));
    let pick = null;
    outer: for (const a of left.slice(0, 60)) for (const b of left) if (a !== b && fits(a, b, diff)) { pick = [a, b]; break outer; }
    pick ||= [left[0], left[1]];
    used.add(pick[0].id); used.add(pick[1].id);
    pairs.push(Math.random() < 0.5 ? [pick[0].id, pick[1].id] : [pick[1].id, pick[0].id]);
  }
  days[key] = pairs; made++;
}
const sorted = Object.fromEntries(Object.keys(days).sort().map(k => [k, days[k]]));
await writeFile('data/daily.json', JSON.stringify({ updated: new Date().toISOString(), days: sorted }, null, 1) + '\n');
console.log(`daily puzzles: ${made} new, ${Object.keys(sorted).length} stored`);

// 4. Creator pages: ready-made for featured channels, so fan traffic costs no quota.
//    Each holds the channel's 50 most-viewed videos plus its latest 200 uploads.
await mkdir('data/creators', { recursive: true });
const index = [];
for (const handle of src.creators || []) {
  try {
    const ch = (await api('channels', { part: 'snippet,contentDetails,statistics', forHandle: handle })).items?.[0];
    if (!ch) throw new Error('channel not found');
    const vids = new Set();
    const top = await api('search', { part: 'id', channelId: ch.id, order: 'viewCount', type: 'video', maxResults: 50 });
    for (const it of top.items) if (it.id?.videoId) vids.add(it.id.videoId);
    let pageToken = '';
    for (let i = 0; i < 4; i++) {
      const r = await api('playlistItems', { part: 'contentDetails', playlistId: ch.contentDetails.relatedPlaylists.uploads, maxResults: 50, ...(pageToken && { pageToken }) });
      for (const it of r.items) vids.add(it.contentDetails.videoId);
      if (!(pageToken = r.nextPageToken)) break;
    }
    const list = [...vids], cv = [];
    for (let i = 0; i < list.length; i += 50) {
      const r = { items: await videoBatch(list.slice(i, i + 50).filter(id => /^[\w-]{11}$/.test(id))) };
      for (const it of r.items) {
        const views = Number(it.statistics?.viewCount);
        if (Number.isFinite(views) && views >= 1000) cv.push({ id: it.id, title: cleanTitle(it.snippet.title), channel: ch.snippet.title, views, year: Number(it.snippet.publishedAt?.slice(0, 4)) || 0 });
      }
    }
    cv.sort((a, b) => b.views - a.views);
    const key = handle.replace(/^@/, '').toLowerCase();
    const info = { handle: ch.snippet.customUrl || handle, id: ch.id, title: ch.snippet.title, avatar: ch.snippet.thumbnails?.default?.url || '',
      subs: ch.statistics?.hiddenSubscriberCount ? 0 : Number(ch.statistics?.subscriberCount) || 0 };
    await writeFile(`data/creators/${key}.json`, JSON.stringify({ ...info, updated: new Date().toISOString(), videos: cv }) + '\n');
    index.push({ key, ...info, count: cv.length });
    console.log(`creator ${handle}: ${cv.length} videos`);
  } catch (e) {
    console.warn(`skipped creator ${handle}: ${e.message}`);
  }
}
await writeFile('data/creators/index.json', JSON.stringify({ updated: new Date().toISOString(), creators: index }, null, 1) + '\n');
