// Functional smoke: call every extension's real entry points against the live
// sites. Reports per-call status so a broken surface is visible, not just a
// dead homepage.
const path = require("path");
const axios = require("axios");

global.axios = axios;
global.setDynamicReferer = () => {};
global.setFallbackReferer = () => {};

const ROOT = path.join(__dirname, "extensions");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const load = (cat, name) => require(path.join(ROOT, cat, `${name}.js`));

const timeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms))]);

let failures = 0;
async function check(label, fn, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await timeout(fn(), 30000, label);
    const ms = Date.now() - t0;
    const arr =
      r && typeof r === "object" && !Array.isArray(r)
        ? r.results || r.episodes || r.Chapters || r.chapters || r.pages || r.sources
        : r;
    const n = Array.isArray(arr) ? arr.length : r && r.title ? `title=${JSON.stringify(String(r.title).slice(0, 40))}` : "ok";
    // An empty result from a function with a catch-all is a hidden failure,
    // not a pass (novelping.fetchChapters used to swallow its 403 this way).
    // A metadata-only extension returns no sources on purpose, so its empty
    // list is the correct answer rather than a swallowed error.
    if (Array.isArray(arr) && arr.length === 0 && !opts.emptyIsOk) {
      failures++;
      console.log(`  FAIL ${label.padEnd(34)} ${String(ms).padStart(5)}ms  EMPTY result`);
      return null;
    }
    console.log(`  PASS ${label.padEnd(34)} ${String(ms).padStart(5)}ms  ${n}`);
    return r;
  } catch (e) {
    failures++;
    console.log(`  FAIL ${label.padEnd(34)} ${String(Date.now() - t0).padStart(5)}ms  ${e.response ? `HTTP ${e.response.status}` : e.message}`);
    return null;
  }
}

(async () => {
  // ---------------- MANGA ----------------
  for (const name of ["atsu", "mangakatana", "manhwatop", "novelping", "novelarchive", "novelphoenix", "mangadoom"]) {
    console.log(`\n=== ${name} ===`);
    const p = load("Manga", name);
    const latest = await check(`${name}.latestManga(1)`, () => p.latestManga(1));
    // "one piece" tops out at a chapter-less doujin on manga-doom, which the
    // empty-result check below would flag as a failure even though the
    // extension is right; these queries land on real multi-chapter series.
    const q =
      name === "novelping" || name === "mangadoom" ? "berserk" : "one piece";
    const sr = await check(`${name}.searchManga(${q})`, () => p.searchManga(q, 1));
    const id = sr && sr.results && sr.results[0] && sr.results[0].id;
    if (id) {
      await check(`${name}.fetchMangaInfo`, () => p.fetchMangaInfo(id));
      const ch = await check(`${name}.fetchChapters`, () => p.fetchChapters(id));
      const list = ch && (ch.Chapters || ch.chapters);
      const chId = list && list[0] && list[0].id;
      if (chId) await check(`${name}.fetchChapterPages`, () => p.fetchChapterPages(chId));
      else console.log(`  SKIP ${name}.fetchChapterPages (no chapter id)`);
    } else {
      console.log(`  SKIP ${name} detail chain (no search result)`);
    }
  }

  // ---------------- ANIME ----------------
  for (const name of ["reanime", "anixo", "piratexplay", "tooniboy", "screenscape"]) {
    console.log(`\n=== ${name} ===`);
    const p = load("Anime", name);
    await check(`${name}.fetchRecentEpisodes({})`, () => p.fetchRecentEpisodes({}));
    const sr = await check(`${name}.SearchAnime("one piece")`, () => p.SearchAnime("one piece"));
    const id = sr && sr.results && sr.results[0] && sr.results[0].id;
    if (id) {
      await check(`${name}.AnimeInfo`, () => p.AnimeInfo(id));
      const ep = await check(`${name}.fetchEpisode`, () => p.fetchEpisode(id));
      const epId = ep && ep.episodes && ep.episodes[0] && ep.episodes[0].id;
      if (epId)
        await check(`${name}.fetchEpisodeSources`, () => p.fetchEpisodeSources(epId, "sub"), {
          // screenscape is metadata-only: it deliberately returns no sources
          // because its stream endpoint is auth-gated. That is not a failure.
          emptyIsOk: name === "screenscape",
        });
      else console.log(`  SKIP ${name}.fetchEpisodeSources (no episode id)`);
    } else {
      console.log(`  SKIP ${name} detail chain (no search result)`);
    }
  }

  // ---------------- MOVIES / TV ----------------
  for (const name of ["multimovies"]) {
    console.log(`\n=== ${name} ===`);
    const p = load("movies-tvshows", name);
    await check(`${name}.fetchRecentEpisodes({})`, () => p.fetchRecentEpisodes({}));
    const sr = await check(`${name}.SearchAnime("batman")`, () => p.SearchAnime("batman"));
    const rows = (sr && sr.results) || [];

    // Movie chain — this is the one that must yield a playable source.
    const movie = rows.find((r) => r.type === "Movie");
    if (movie) {
      await check(`${name}.AnimeInfo(movie)`, () => p.AnimeInfo(movie.id));
      const ep = await check(`${name}.fetchEpisode(movie)`, () => p.fetchEpisode(movie.id));
      const epId = ep && ep.episodes && ep.episodes[0] && ep.episodes[0].id;
      if (epId)
        await check(`${name}.fetchEpisodeSources(movie)`, () => p.fetchEpisodeSources(epId, "sub"));
      else console.log(`  SKIP ${name}.fetchEpisodeSources (no movie episode id)`);
    } else console.log(`  SKIP ${name} movie chain (search returned no movie)`);

    // TV chain — episodes must list with real titles, but every embed host
    // returns an empty payload on the site today, so empty is the right answer.
    const tv = rows.find((r) => r.type === "TV");
    if (tv) {
      await check(`${name}.AnimeInfo(tv)`, () => p.AnimeInfo(tv.id));
      const ep = await check(`${name}.fetchEpisode(tv)`, () => p.fetchEpisode(tv.id));
      const epId = ep && ep.episodes && ep.episodes[0] && ep.episodes[0].id;
      if (epId)
        await check(`${name}.fetchEpisodeSources(tv)`, () => p.fetchEpisodeSources(epId, "sub"), {
          emptyIsOk: true,
        });
      else console.log(`  SKIP ${name}.fetchEpisodeSources (no tv episode id)`);
    } else console.log(`  SKIP ${name} tv chain (search returned no tv)`);
  }

  console.log(`\n${failures ? `FAILURES: ${failures}` : "ALL PASS"}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error("HARNESS ERROR", e);
  process.exit(1);
});
