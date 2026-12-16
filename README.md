# ViewGuessr

[![ViewGuessr: which video has more views?](og.png)](https://kokokiki315.github.io/viewguessr/)

**[Play it here: kokokiki315.github.io/viewguessr](https://kokokiki315.github.io/viewguessr/)**

Two YouTube videos, one question: **which has more views?** Pick the bigger one, guess its view count, and score up to 5,000 points over 5 rounds.

- **Daily challenge:** the same 5 matchups for every player each day, getting harder from round 1 to 5, with a Wordle-style shareable result and day streaks
- **Practice:** unlimited games with a choice of pack and difficulty
- **Endless:** higher/lower until your first wrong pick
- **Creators:** play any channel's own videos ("How well do you know MrBeast?") and send fans a challenge link; featured creators are pre-built nightly, any other channel loads live
- **Versus:** send a challenge link with your score to beat, play a pass-the-device duel, or play live on two devices with a room code (players find each other through many public relays with [Trystero](https://github.com/dmotz/trystero), bundled in `vendor/`, then play browser-to-browser; no server of our own)
- **Packs:** Music, K-pop, Latin, Kids, Creators, Viral classics, Singapore & Malaysia
- **Real thumbnails, 12-second clip previews and live view counts**, refreshed daily from the YouTube Data API, with titles tidied up (no hashtags, emoji or "(Official Video)")
- **Installable app:** add it to your home screen; it opens offline with the last downloaded videos
- **Sound effects** made in the browser (no audio files), with a mute button

## How it works

```
data/sources.json  ──►  scripts/fetch-videos.mjs  ──►  data/videos.json  ──►  index.html
 (video IDs + packs)     (GitHub Action, daily)          data/daily.json        (the game)
                                                         (counts, puzzles)
```

The API key lives only in GitHub Secrets. A scheduled GitHub Action fetches the stats once a day and commits `data/videos.json`, so players never call the API: there's no exposed key and no quota problems however many people play. A full refresh uses about 20 of the 10,000 free daily quota units.

Daily puzzles are chosen a week ahead by the updater and stored in `data/daily.json`; a day is never changed once written, so every player gets the same five matchups all day even when view counts refresh mid-day. Rounds get harder from a 4× gap to within 60%. If the file is missing, the game falls back to a date-seeded shuffle. Estimate points use the distance on a log scale: `500 × e^(−3 × |log10(guess) − log10(actual)|)`.

## Setup

1. **Create the repo.** On GitHub, create a new public repository (for example `viewguessr`) and upload every file from this folder, keeping the folders as they are. Check that `.github/workflows/update-videos.yml` was uploaded, since some upload tools skip folders that start with a dot.
2. **Turn on GitHub Pages.** Go to Settings → Pages → Source: *Deploy from a branch* → `main` / root. Your game will be at `https://<your-username>.github.io/viewguessr/` (it already works with the sample data).
3. **Get a YouTube API key.** In [Google Cloud Console](https://console.cloud.google.com/), create a project, enable **YouTube Data API v3**, then go to Credentials → Create credentials → API key. Restrict the key to the YouTube Data API v3.
4. **Add the key to GitHub.** Go to Settings → Secrets and variables → Actions → New repository secret. Name it `YT_API_KEY` and paste the key.
5. **Run the updater once.** Go to the Actions tab → *Update video data* → Run workflow. When it finishes, `data/videos.json` holds a few hundred videos with live counts. After that it runs automatically every day at 00:05 Singapore time.

## Creator mode: live lookup key (optional)

Featured creators (the `creators` list in `data/sources.json`) are built every night and cost players nothing. To let players load **any** channel, the page needs a second, public API key in `config.js`:

1. In Google Cloud Console → Credentials, create another API key.
2. Application restrictions: **Websites**, add `https://kokokiki315.github.io/*`.
3. API restrictions: **YouTube Data API v3** only.
4. Paste it into `config.js` (`window.VG_KEY = '...'`) and commit.

This key is visible in the page, which is normal for browser keys; the website restriction stops other sites using it. Each new channel costs about 9 of the 10,000 daily units and is remembered on the player's device for a day. Keep this key separate from the `YT_API_KEY` secret.

## Adding videos and packs

Edit `data/sources.json`:

- Add video IDs (the part after `watch?v=`) to a pack's `ids` list.
- Add a channel's latest uploads with a `playlists` entry, either by handle (`{"handle": "@MrBeast", "max": 50}`) or by playlist ID. The uploads playlist ID is the channel ID with `UC` changed to `UU` (channel `UCX6OQ3DkcsbYNE6H8uQQuVA` → uploads `UUX6OQ3DkcsbYNE6H8uQQuVA`).
- Add a new pack by adding a new key with a `label`. A pack only appears in the game once it has 6 or more videos.
- `minViews` drops anything smaller (default 1 million).

Wrong or private IDs are skipped with a warning in the Action log, so nothing breaks.

## Updating the game files

The service worker (`sw.js`) caches the game so it opens offline. When you change `index.html` or other files, raise `VERSION` in `sw.js` (for example `vg-v1` to `vg-v2`) so returning players get the new version. Video data is always fetched fresh when online.

## Run locally

The game loads a JSON file, so open it through a local server rather than by double-clicking:

```
npx serve .
```

To refresh the data on your own machine: `YT_API_KEY=your_key node scripts/fetch-videos.mjs`.

## Tech

Plain HTML, CSS and JavaScript with no build step and no dependencies. Node 20 runs the updater script. Stats and streaks are kept in the player's browser (localStorage).

ViewGuessr is a fan-made game and is not affiliated with YouTube or Google.
