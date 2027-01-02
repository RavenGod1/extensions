// multimovies — movie/TV catalog from m1.multimovies.living.
//
// https://multimovies.help is a LANDING PAGE ONLY: 12 hrefs, 3 ad/tracking
// scripts (GTM, AdSense, Cloudflare Insights), zero content links, and every
// content route (/movie/603, /genre/action, /search?q=, /movie) answers 404.
// Its two real outbound links are this catalog host and an anime sibling
// (multinime.site), so the extension targets the catalog directly.
//
// Playback — MOVIES PLAY. The detail page lists six embed servers as data
// attributes (the <iframe> is `about:blank` and the HTML contains no m3u8 at
// all, so grepping for video tags concludes "no playback" incorrectly), and
// embed.vidrift.net bakes absolute m3u8 URLs into its inline payload.
// Manifests verified live: #EXTM3U, 3 variants, English+Hindi audio groups.
//
// TV currently yields nothing, and that is the site's state rather than a
// missing branch: on the same embed the payload keys exist but are empty
// ("bigbangUrl":"", "orionStreams":null) and the endpoint that would fill them
// (/api/source/tv/...) is WAF-blocked (Cloudflare 403, while /api/subtitles/…
// on the same origin returns 200). The other five hosts are empty, signed
// (hdplay4u ships m3u8_url:"" plus a k:{v,s,c} payload), 404 (vidbolt) or
// unindexed (vidout's GitHub config 404s for this title). Extraction runs for
// both kinds anyway, so TV starts working the moment the site populates it.
//
// Ids are namespaced "movie-<slug>" / "tv-<slug>" because the route segment
// differs (/movie/ vs /series/) and a bare slug could collide between them.
const axios = global.axios || require("axios");
const cheerio = require("cheerio");

const baseUrl = "https://m1.multimovies.living";
const VIDRIFT = "https://embed.vidrift.net";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const NAV_HEADERS = {
  "User-Agent": BROWSER_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-platform": '"Windows"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Upgrade-Insecure-Requests": "1",
};

const API_HEADERS = {
  ...NAV_HEADERS,
  Accept: "application/json, text/plain, */*",
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
};

async function siteGet(path, headers = NAV_HEADERS) {
  const res = await axios.get(`${baseUrl}${path}`, {
    headers: { ...headers, Referer: `${baseUrl}/`, Origin: baseUrl },
    timeout: 25000,
    responseType: "text",
    validateStatus: (s) => s < 500,
  });
  if (res.status >= 400) {
    throw new Error(`multimovies: HTTP ${res.status} for ${path}`);
  }
  return res.data;
}

// Route segment for an id kind: series live under /series/, not /tv/.
function routeFor(kind, slug) {
  return kind === "tv" ? `/series/${slug}` : `/movie/${slug}`;
}

function kindFromHref(href) {
  return /^\/series\//.test(String(href || "")) ? "tv" : "movie";
}

function slugFromHref(href) {
  return String(href || "")
    .replace(/^\/(movie|series)\//, "")
    .split(/[?#]/)[0];
}

// The card's save button carries a JSON blob with the numeric TMDB id, title,
// type and year — one attribute instead of a detail fetch per row.
function saveMeta($el) {
  const raw = $el.find("button.card-save").attr("data-save-title");
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

// The site carries no status field anywhere, so a year we have not reached yet
// is the only honest "Upcoming"; everything else has been released. Detail
// pages carry an exact datePublished and use that instead.
function statusFromYear(year) {
  const y = Number(year);
  if (!y) return "";
  return y > new Date().getFullYear() ? "Upcoming" : "Completed";
}

function statusFromDate(dateStr) {
  const d = String(dateStr || "").slice(0, 10);
  if (!d || d === "0000-00-00") return "";
  return d > new Date().toISOString().slice(0, 10) ? "Upcoming" : "Completed";
}

// TMDB genre labels the GUI offers -> the site's /genre/<slug> route. Only
// slugs verified to exist are listed; the site has no drama/history/music/war/
// western pages, and inventing a slug would 404 the whole feed.
const GENRE_ROUTES = {
  Action: "action",
  Adventure: "adventure",
  Animation: "animation",
  Comedy: "comedy",
  Crime: "crime",
  Documentary: "documentary",
  Family: "family",
  Fantasy: "fantasy",
  Horror: "horror",
  Mystery: "mystery",
  Romance: "romance",
  "Science Fiction": "science-fiction",
  Thriller: "thriller",
};

// The GUI matches filters against TMDB label casing, so compare
// case-insensitively but hand back the canonical label for the row itself.
function genreRoute(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  const want = String(raw || "").trim().toLowerCase();
  if (!want) return null;
  for (const [label, slug] of Object.entries(GENRE_ROUTES)) {
    if (label.toLowerCase() === want) return { label, slug };
  }
  return null;
}

function cardToRow($, el) {
  const $el = $(el);
  const href =
    $el.find("a.poster-art").attr("href") || $el.find("a[href]").first().attr("href");
  const slug = slugFromHref(href);
  if (!slug) return null;

  const meta = saveMeta($el);
  const kind = kindFromHref(href);
  const title =
    (meta && meta.title) ||
    $el.find("a.poster-art").attr("aria-label") ||
    $el.find(".poster-caption a").first().text().trim();
  if (!title) return null;

  const image = $el.find("a.poster-art img").attr("src") || null;
  const ratingText = $el.find(".poster-rating").first().text();
  const rating = Number((/([\d.]+)/.exec(ratingText) || [])[1]);

  return {
    id: `${kind}-${slug}`,
    title,
    image,
    status: statusFromYear(meta && meta.year),
    type: kind === "tv" ? "TV" : "Movie",
    score: Number.isFinite(rating) && rating ? rating : null,
  };
}

// Rows are filtered server-side through /catalog?type= &genre=, so a page can
// hold one type only — emitting the requested genre as well keeps the GUI's own
// client-side pass in agreement with what the server returned.
function parseCatalog(html, requestedGenre) {
  const $ = cheerio.load(html);
  const rows = $("article.poster-card")
    .map((_, el) => cardToRow($, el))
    .get()
    .filter(Boolean);

  if (requestedGenre) {
    for (const row of rows) row.genres = [requestedGenre];
  }

  // The pager prints first/prev/numbers/next/last; the highest page it offers
  // is the feed's true depth (362 pages on /catalog?sort=latest).
  let totalPages = 1;
  for (const href of $('a[href*="page="]').map((_, el) => $(el).attr("href")).get()) {
    const m = /[?&]page=(\d+)/.exec(href);
    if (m) totalPages = Math.max(totalPages, Number(m[1]));
  }

  return { rows, totalPages };
}

async function fetchRecentEpisodes(filters = {}) {
  const page = Math.max(1, Number(filters.page) || 1);
  const qs = [`sort=latest`, `page=${page}`];

  const type = String(filters.type || "").trim().toLowerCase();
  if (type === "movie" || type === "tv") qs.push(`type=${type}`);

  const genre = genreRoute(filters.genre);
  if (genre) qs.push(`genre=${genre.slug}`);

  const html = await siteGet(`/catalog?${qs.join("&")}`);
  const { rows, totalPages } = parseCatalog(html, genre && genre.label);

  return {
    currentPage: page,
    hasNextPage: page < totalPages,
    totalPages,
    results: rows,
  };
}

async function SearchAnime(query, filters = {}) {
  const q = String(query || "").trim();
  if (!q) {
    return { currentPage: 1, hasNextPage: false, totalPages: 1, results: [] };
  }

  const page = Math.max(1, Number(filters.page) || 1);
  const body = await siteGet(
    `/api/search?q=${encodeURIComponent(q)}&page=${page}`,
    API_HEADERS,
  );
  const data = typeof body === "string" ? JSON.parse(body) : body;

  // results is the merged movies+tv_shows list; an EMPTY results array is just
  // as much a reason to fall back as an absent one.
  const raw =
    Array.isArray(data.results) && data.results.length
      ? data.results
      : [...(data.movies || []), ...(data.tv_shows || [])];

  const rows = raw
    .filter((item) => item && item.url && (item.type === "movie" || item.type === "tv"))
    .map((item) => {
      const kind = kindFromHref(item.url);
      const slug = slugFromHref(item.url);
      if (!slug) return null;
      return {
        id: `${kind}-${slug}`,
        title: item.title || "",
        image: item.poster || null,
        status: statusFromYear(item.year),
        type: kind === "tv" ? "TV" : "Movie",
        score: Number(item.rating) || null,
      };
    })
    .filter(Boolean)
    .filter((row) => row.title);

  // The search API reports a total but no page count, and page= is not honoured
  // (page 2 returns the same rows), so search is a single page by design.
  return {
    currentPage: 1,
    hasNextPage: false,
    totalPages: 1,
    results: rows,
  };
}

function parseJsonLd(html) {
  const blocks = String(html || "").match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
  );
  if (!blocks) return null;
  for (const block of blocks) {
    const raw = block
      .replace(/^<script type="application\/ld\+json">/, "")
      .replace(/<\/script>$/, "");
    try {
      const obj = JSON.parse(raw);
      if (obj && (obj["@type"] === "Movie" || obj["@type"] === "TVSeries")) return obj;
    } catch (_) {
      // one malformed block must not hide the valid one after it
    }
  }
  return null;
}

function splitGenres(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === "string" && value.trim()) {
    return value.split(",").map((g) => g.trim()).filter(Boolean);
  }
  return [];
}

async function AnimeInfo(id) {
  const parsed = parseId(id);
  const html = await siteGet(routeFor(parsed.kind, parsed.slug));
  const ld = parseJsonLd(html);
  if (!ld || !ld.name) {
    throw new Error(`multimovies: no detail metadata for ${id}`);
  }

  const date = String(ld.datePublished || "").slice(0, 10);
  const rating =
    ld.aggregateRating && ld.aggregateRating.ratingValue != null
      ? Number(ld.aggregateRating.ratingValue)
      : null;

  return {
    id: String(id),
    title: ld.name,
    image: ld.image || null,
    description: String(ld.description || "").trim(),
    genres: splitGenres(ld.genre),
    status: statusFromDate(date),
    year: date ? Number(date.slice(0, 4)) : null,
    season: null,
    type: parsed.kind === "tv" ? "TV" : "Movie",
    score: rating,
    totalEpisodes: null,
    dataId: parsed.slug,
  };
}

function parseId(id) {
  const raw = String(id || "");
  const m = /^(movie|tv)-(.+)$/.exec(raw);
  if (m && m[2]) return { kind: m[1], slug: m[2] };
  throw new Error(`multimovies: unknown id ${raw}`);
}

// The download queue appends the requested track to the id (queue.js:1070) and
// passes that same value as `category` (queue.js:1081, mpvPlayer.js:1129), while
// the Movies path forwards the id unstripped (the anime path strips it in
// AnimeManga.js:284). The suffix is the RAW subdub value — language codes like
// "-en" occur on real download tasks, which a fixed sub|dub list misses — so
// strip the exact category when the caller passes one, plus the fixed track
// names as the fallback for callers that don't. Left on, the suffix becomes
// part of the slug (/movie/<slug>-en 404s), and on a TV id it also breaks the
// s<N>e<M> match, silently collapsing every TV episode to 1x1.
const stripTrack = (id, category) => {
  let s = String(id || "");
  if (category) {
    const tok = String(category).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(`-${tok}$`), "");
  }
  return s.replace(/-(sub|dub|hsub|both)$/, "");
};

function parseEpisodeId(episodeId, category) {
  const raw = stripTrack(episodeId, category);
  const hash = raw.lastIndexOf("#");
  const base = hash === -1 ? raw : raw.slice(0, hash);
  const tail = hash === -1 ? "" : raw.slice(hash + 1);
  const parsed = parseId(base);
  const m = /^s(\d+)e(\d+)$/.exec(tail);
  return {
    ...parsed,
    season: m ? Number(m[1]) : 1,
    episode: m ? Number(m[2]) : 1,
    numbered: !!m,
  };
}

async function fetchEpisode(id) {
  // The backend passes ids to this function verbatim (AnimeManga.js:267), so the
  // track suffix and any #sNeM tail must go before the route is built — the
  // episode ids synthesised below are derived from this value.
  id = stripTrack(id).split("#")[0];
  const parsed = parseId(id);

  // A movie plays as its own single episode (the app's Movies pipeline also
  // synthesises one when info carries no episodes, but returning it explicitly
  // keeps the id stable between the two paths).
  if (parsed.kind === "movie") {
    const info = await AnimeInfo(id);
    return {
      episodes: [{ id: `${id}#1`, number: 1, season: null, title: info.title, langs: ["sub"] }],
      totalPages: 1,
      total: 1,
      currentPage: 1,
    };
  }

  const html = await siteGet(routeFor(parsed.kind, parsed.slug));
  const $ = cheerio.load(html);

  const seen = new Set();
  const episodes = [];
  // Real titles sit on a.cinejoy-ep-name (and its title= attr); the thumb and
  // "Next" nav anchors share the same href but read "E1 26m" / "Next S1 · E2".
  const push = (el) => {
    const m = /\/season\/(\d+)\/episode\/(\d+)/.exec($(el).attr("href") || "");
    if (!m) return;
    const season = Number(m[1]);
    const number = Number(m[2]);
    const key = `${season}x${number}`;
    if (seen.has(key)) return;
    seen.add(key);
    const $el = $(el);
    const label = ($el.attr("title") || ($el.hasClass("cinejoy-ep-name") ? $el.text() : ""))
      .replace(/\s+/g, " ")
      .trim();
    episodes.push({
      id: `${id}#s${season}e${number}`,
      number,
      season,
      title: label || `Episode ${number}`,
      langs: ["sub"],
    });
  };
  $("a.cinejoy-ep-name[href*='/season/']").each((_, el) => push(el));
  $("a[href*='/season/']").each((_, el) => {
    if (!$(el).hasClass("ep-nav-btn")) push(el);
  });

  episodes.sort((a, b) => a.season - b.season || a.number - b.number);

  return {
    episodes,
    totalPages: 1,
    total: episodes.length,
    currentPage: 1,
  };
}

// The detail page lists its embed servers in data attributes; the iframe itself
// is populated client-side and holds nothing. vidrift is the one host that
// exposes a directly playable manifest, so it is preferred and the rest are
// ignored rather than shipped as dead servers.
function pickVidriftEmbed(html) {
  const found = String(html || "").match(
    /data-[a-z-]*(?:url|src|file|video|embed)[a-z-]*="(https:\/\/embed\.vidrift\.net\/[^"]+)"/g,
  );
  if (!found) return null;
  const urls = found.map((s) => s.replace(/^[^"]*"/, "").replace(/"$/, "").replace(/&amp;/g, "&"));
  // Prefer an explicit episode embed over the bare movie/show one.
  return urls.find((u) => /\/embed\/tv\/\d+\/\d+\/\d+/.test(u)) || urls[0] || null;
}

function extractVidriftSources(html, embedUrl) {
  const text = String(html || "");
  const origin = (() => {
    try {
      return new URL(embedUrl).origin;
    } catch (_) {
      return VIDRIFT;
    }
  })();

  const out = [];
  const push = (raw, label) => {
    if (!raw) return;
    let url = raw;
    if (url.startsWith("/")) url = origin + url;
    if (!/\.m3u8/i.test(url)) return;
    if (out.some((s) => s.url === url)) return;
    out.push({
      url,
      quality: "default",
      name: `MultiMovies · ${label}`,
      server: "vidrift",
      isM3U8: true,
      headers: { Referer: `${origin}/`, "User-Agent": BROWSER_UA },
    });
  };

  for (const key of ["bigbangUrl", "bigbangFallback"]) {
    const m = new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`).exec(text);
    if (m) push(m[1], key);
  }

  // orionStreams carries {url,type:"hls",provider,name} entries; any root-relative
  // or absolute m3u8 named by a "url" key belongs to it.
  const re = /"url"\s*:\s*"([^"]+\.m3u8[^"]*)"/g;
  let m;
  while ((m = re.exec(text))) push(m[1], "orion");

  return out;
}

// Movies and TV share one path: resolve the embed, read its inline payload.
// TV returns [] today because that payload is empty — deliberately, so the app
// shows NO_SOURCES_AVAILABLE instead of a broken player.
async function fetchEpisodeSources(episodeId, category) {
  const parsed = parseEpisodeId(episodeId, category);

  // TV embeds are declared per episode, on the episode page — the series page
  // only offers season/episode links. A movie's embed sits on its detail page.
  const route =
    parsed.kind === "tv" && parsed.numbered
      ? `${routeFor(parsed.kind, parsed.slug)}/season/${parsed.season}/episode/${parsed.episode}`
      : routeFor(parsed.kind, parsed.slug);

  const html = await siteGet(route);
  const embed = pickVidriftEmbed(html);
  if (!embed) return { sources: [] };

  let embedHtml;
  try {
    embedHtml = await axios.get(embed, {
      // Navigation headers, not CORS ones: the host answers 403 "Embed this
      // page in an iframe." to a fetch-shaped request.
      headers: { ...NAV_HEADERS, Referer: `${baseUrl}/`, Origin: baseUrl },
      timeout: 25000,
      responseType: "text",
      validateStatus: (s) => s < 500,
    });
  } catch (_) {
    return { sources: [] };
  }
  if (embedHtml.status >= 400) return { sources: [] };

  return { sources: extractVidriftSources(String(embedHtml.data), embed) };
}

module.exports = {
  name: "multimovies",
  version: "1.0.0",
  baseUrl,
  fetchRecentEpisodes,
  latestMovies: fetchRecentEpisodes,
  SearchAnime,
  searchAnime: SearchAnime,
  SearchMovies: SearchAnime,
  searchMovies: SearchAnime,
  AnimeInfo,
  MovieInfo: AnimeInfo,
  fetchEpisode,
  fetchEpisodeSources,
};
