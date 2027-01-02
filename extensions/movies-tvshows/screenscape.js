// web.screenscape.fun (official) with screenscape.me as backup — metadata-only.
//
// The site is a Next.js (RSC) app whose catalogue is served by an unauthenticated
// TMDB-shaped JSON API, while its per-title detail API (/api/movies/<id>,
// /api/movie/<id>) answers 401 Unauthorized. Everything a reader needs for
// browsing — list, search, title, synopsis, poster, rating, genres, release date —
// is reachable without auth, so this extension exposes exactly that and nothing
// more: fetchEpisodeSources deliberately returns no sources rather than inventing
// a playback path we have not verified.
//
// IDs are namespaced ("movie-1003596" / "tv-2287") because TMDB movie and TV id
// spaces are independent and a bare number would collide between the two.
const axios = global.axios || require("axios");

// Official domain first, backup second: siteGet() only falls through to the
// backup after the primary throws, so a scrape never silently switches hosts.
const MIRRORS = ["https://web.screenscape.fun", "https://screenscape.me"];
const baseUrl = MIRRORS[0];
const IMAGE_BASE = "https://image.tmdb.org/t/p/w500";

// Cloudflare fronts the site; the API routes answer 200 only with a full
// navigation header block, not with a bare User-Agent.
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-platform": '"Windows"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
};

const NAV_HEADERS = {
  ...HEADERS,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Upgrade-Insecure-Requests": "1",
};

// Referer/Origin must name the host actually being asked — the API is
// same-origin-checked, so they are derived per attempt, not hardcoded.
function headersFor(host, template) {
  return { ...template, Referer: `${host}/`, Origin: host };
}

async function getJson(path) {
  const body = await siteGet(path, HEADERS);
  const data = typeof body === "string" ? JSON.parse(body) : body;
  if (!data || !Array.isArray(data.results)) {
    throw new Error(`screenscape: unexpected payload for ${path}`);
  }
  return data;
}

async function siteGet(path, template = HEADERS) {
  let lastErr = null;
  for (const host of MIRRORS) {
    try {
      const res = await axios.get(`${host}${path}`, {
        headers: headersFor(host, template),
        timeout: 25000,
        responseType: "text",
        validateStatus: (s) => s < 500,
      });
      if (res.status >= 400) {
        throw new Error(`screenscape: HTTP ${res.status} for ${host}${path}`);
      }
      return res.data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`screenscape: all mirrors failed for ${path}`);
}

// TMDB numeric genre ids -> the exact labels the GUI's genre dropdown offers
// (TMDB_GENRES, Catalog.jsx:146). TV-only ids fan out to the nearest label;
// ids with no matching label (Kids, News, Reality, Soap, Talk) are dropped
// rather than invented, because an invented label can never match a filter.
const GENRE_IDS = {
  28: ["Action"],
  12: ["Adventure"],
  16: ["Animation"],
  35: ["Comedy"],
  80: ["Crime"],
  99: ["Documentary"],
  18: ["Drama"],
  10751: ["Family"],
  14: ["Fantasy"],
  36: ["History"],
  27: ["Horror"],
  10402: ["Music"],
  9648: ["Mystery"],
  10749: ["Romance"],
  878: ["Science Fiction"],
  53: ["Thriller"],
  10752: ["War"],
  37: ["Western"],
  10759: ["Action", "Adventure"], // TV: Action & Adventure
  10767: ["War"], // TV: War & Politics
};

function genreNames(ids) {
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    for (const name of GENRE_IDS[id] || []) {
      if (!out.includes(name)) out.push(name);
    }
  }
  return out;
}

// The list API carries no status, only a date. A date we have not reached yet
// is genuinely upcoming; anything else has already been released. Saying
// "Ongoing" here would be a guess — TMDB's list rows do not tell us.
function statusFromDate(dateStr) {
  const d = String(dateStr || "").slice(0, 10);
  if (!d || d === "0000-00-00") return "";
  return d > new Date().toISOString().slice(0, 10) ? "Upcoming" : "Completed";
}

function posterUrl(path) {
  return path ? `${IMAGE_BASE}${path}` : null;
}

function kindOf(item, fallback) {
  if (item.media_type === "movie" || item.media_type === "tv") return item.media_type;
  if (item.title !== undefined && item.name === undefined) return "movie";
  if (item.name !== undefined && item.title === undefined) return "tv";
  return fallback;
}

function toRow(item, fallbackKind) {
  const kind = kindOf(item, fallbackKind);
  const title = item.title || item.name || "";
  if (!title || !item.id) return null;
  const date = item.release_date || item.first_air_date || "";
  return {
    id: `${kind}-${item.id}`,
    title,
    image: posterUrl(item.poster_path),
    status: statusFromDate(date),
    type: kind === "tv" ? "TV" : "Movie",
    genres: genreNames(item.genre_ids),
  };
}

// Rows are interleaved so every page carries both movies and TV; otherwise a
// type filter applied to page 1 would empty the whole page.
function interleave(a, b) {
  const out = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

// Same semantics as matchItemFilters (Catalog.jsx) so server-side and
// client-side filtering agree instead of double-filtering a row away.
function applyFilters(rows, filters = {}) {
  const type = String(filters.type || "").trim().toLowerCase();
  const status = String(filters.status || "").trim().toLowerCase();
  const genreRaw = Array.isArray(filters.genre) ? filters.genre[0] : filters.genre;
  const genre = String(genreRaw || "").trim().toLowerCase();
  if (!type && !status && !genre) return rows;

  return rows.filter((r) => {
    if (type && String(r.type).toLowerCase() !== type) return false;
    if (status) {
      const s = String(r.status).toLowerCase();
      if (!s) return false;
      if (status === "airing" || status === "ongoing") {
        if (!s.includes("airing") && !s.includes("ongoing")) return false;
      } else if (status === "completed" || status === "finished") {
        if (!s.includes("completed") && !s.includes("finished")) return false;
      } else if (!s.includes(status)) {
        return false;
      }
    }
    if (genre && !r.genres.some((g) => String(g).toLowerCase().includes(genre))) {
      return false;
    }
    return true;
  });
}

function pageResult(rows, page, totalPages, hasNextPage) {
  return {
    currentPage: page,
    hasNextPage,
    totalPages,
    results: rows,
  };
}

async function fetchRecentEpisodes(filters = {}) {
  const page = Math.max(1, Number(filters.page) || 1);
  const [movies, tv] = await Promise.all([
    getJson(`/api/movies/popular?page=${page}`),
    getJson(`/api/tv/popular?page=${page}`),
  ]);

  const rows = interleave(movies.results || [], tv.results || [])
    // screenscape marks adult titles with `adult`/`softcore`; drop them on the
    // raw rows, before mapping, so the index-based work below stays aligned.
    .filter((item) => !(item && (item.adult === true || item.softcore === true)))
    .map((item) => toRow(item, "movie"))
    .filter(Boolean);

  const totalPages = Math.min(
    Number(movies.total_pages) || 1,
    Number(tv.total_pages) || 1,
  );

  return pageResult(
    applyFilters(rows, filters),
    page,
    totalPages,
    page < totalPages,
  );
}

async function SearchAnime(query, filters = {}) {
  const q = String(query || "").trim();
  if (!q) return pageResult([], 1, 1, false);
  const page = Math.max(1, Number(filters.page) || 1);

  const data = await getJson(
    `/api/search?q=${encodeURIComponent(q)}&page=${page}`,
  );
  const raw = (data.results || []).filter(
    (item) =>
      (item.media_type === "movie" || item.media_type === "tv") &&
      !(item.adult === true || item.softcore === true),
  );
  const rows = raw.map((item) => toRow(item, "movie")).filter(Boolean);

  const totalPages = Number(data.total_pages) || 1;
  return pageResult(
    applyFilters(rows, filters),
    page,
    totalPages,
    page < totalPages,
  );
}

// Detail comes from the HTML page's JSON-LD, not the API: /api/movies/<id> is
// 401 Unauthorized, while /movie/<id> renders a schema.org block containing
// name, description, image, datePublished, aggregateRating, genre and duration.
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
      if (obj && (obj.name || obj["@type"])) return obj;
    } catch (_) {
      // a malformed block must not hide a later valid one
    }
  }
  return null;
}

function splitGenres(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === "string" && value.trim()) {
    // JSON-LD often joins genres with commas, but TMDB-style labels may
    // themselves contain one ("Science Fiction" does not, "War, Politics" can)
    return value.split(",").map((g) => g.trim()).filter(Boolean);
  }
  return [];
}

async function AnimeInfo(id) {
  const parsed = parseId(id);
  const html = await siteGet(
    `/${parsed.kind}/${parsed.tmdbId}`,
    NAV_HEADERS,
  );
  const ld = parseJsonLd(html);
  if (!ld || !ld.name) {
    throw new Error(`screenscape: no detail metadata for ${id}`);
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
    dataId: String(parsed.tmdbId),
  };
}

function parseId(id) {
  const raw = String(id || "");
  const m = /^(movie|tv)-(\d+)$/.exec(raw);
  if (m) return { kind: m[1], tmdbId: m[2] };
  // ids are namespaced because TMDB movie and TV id spaces are independent;
  // a bare number is ambiguous, so it is rejected rather than guessed at.
  throw new Error(`screenscape: unknown id ${raw}`);
}

// A title with no verified playback path still needs one episode for the
// player to open, so the movie/series itself is offered as a single episode.
async function fetchEpisode(id, page = 1) {
  const info = await AnimeInfo(id);
  return {
    episodes: [
      {
        id: `${id}#1`,
        number: 1,
        title: info.title,
        langs: ["sub"],
      },
    ],
    totalPages: 1,
    total: 1,
    currentPage: 1,
  };
}

// Metadata-only by design: screenscape's stream endpoint is auth-gated and its
// client decrypts the response, which we have not reverse-engineered. Returning
// an empty list is the honest answer — the app surfaces NO_SOURCES_AVAILABLE
// rather than a broken player.
async function fetchEpisodeSources(episodeId, category) {
  return { sources: [] };
}

module.exports = {
  name: "screenscape",
  version: "1.0.0",
  baseUrl,
  fetchRecentEpisodes,
  SearchAnime,
  searchAnime: SearchAnime,
  AnimeInfo,
  fetchEpisode,
  fetchEpisodeSources,
};
