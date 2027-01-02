/**
 * StrawVerse Extension - AniXo (anixo.live)
 * Catalogue + search + details via the AniList GraphQL API, episode lists via
 * the ani.zip mappings API (tmdb fallback), and streams via the megaplay.buzz
 * /stream/ani/<anilistId>/<ep>/<track> -> getSources -> AES-256-CBC `enc`
 * chain. The decrypted master needs `Referer: https://megaplay.buzz/`, which
 * travels with each source's headers and the app's segment proxy.
 */
const axios = global.axios || require("axios");
const crypto = require("crypto");

const baseUrl = "https://anixo.live";
const GRAPHQL = "https://graphql.anilist.co";
const MEGA = "https://megaplay.buzz";
const ANIZIP = "https://api.ani.zip/mappings";
const TMDB_EPISODES = "https://ritesh0997-index.hf.space/api/tmdb/episodes";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const HTML_ENTITIES = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

function stripHtml(text) {
  return String(text || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&(amp|quot|apos|lt|gt|nbsp);/g, (_, name) => HTML_ENTITIES[name] || "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function mapStatus(status) {
  if (/finished|completed/i.test(String(status || ""))) return "Completed";
  if (/releasing|airing|ongoing/i.test(String(status || ""))) return "Ongoing";
  return "Unknown";
}

// ---------------------------------------------------------------------------
// AniList GraphQL
// ---------------------------------------------------------------------------

async function gql(query, variables) {
  const res = await axios.post(
    GRAPHQL,
    { query, variables },
    { headers: { "Content-Type": "application/json", "User-Agent": UA }, timeout: 15000 },
  );
  const body = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
  if (body && body.errors && body.errors.length) {
    throw new Error(body.errors[0].message || "anixo: graphql error");
  }
  return (body && body.data) || {};
}

const PAGE_QUERY = `query ($search: String, $page: Int, $perPage: Int, $status: MediaStatus, $format: MediaFormat, $genre: String, $sort: [MediaSort]) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { currentPage hasNextPage total }
    media(search: $search, type: ANIME, status: $status, format: $format, genre: $genre, sort: $sort) {
      id idMal status format season seasonYear episodes averageScore popularity
      title { romaji english native }
      coverImage { extraLarge large medium }
    }
  }
}`;

const DETAIL_QUERY = `query ($id: Int) { Media(id: $id, type: ANIME) {
  id idMal status format season seasonYear episodes averageScore popularity description genres bannerImage
  startDate { year month day }
  title { romaji english native }
  coverImage { extraLarge large medium }
} }`;

// The API's status filter only accepts its own vocabulary (RELEASING /
// FINISHED); anything else silently returns nothing.
function mapFilterStatus(value) {
  const v = String(value || "").trim().toLowerCase();
  if (!v) return "";
  if (v === "currently-airing" || v === "airing" || v === "ongoing" || v === "releasing")
    return "RELEASING";
  if (v === "finished-airing" || v === "finished" || v === "completed") return "FINISHED";
  return "";
}

function mapFormat(type) {
  const t = String(type || "").trim().toUpperCase();
  return ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"].includes(t)
    ? t
    : undefined;
}

function mapSort(value, fallback) {
  const v = String(value || "");
  if (v === "score") return ["SCORE"];
  if (v === "most-viewed") return ["POPULARITY"];
  if (v === "name-az") return ["TITLE_ROMAJI"];
  if (v === "latest-updated") return ["UPDATED_AT"];
  return fallback;
}

function rowToResult(row) {
  // AniList ids: both the ani.zip episode API and the megaplay stream pages
  // key on them (the MAL id is rejected there).
  const id = row.id;
  const title =
    (row.title && (row.title.english || row.title.romaji || row.title.native)) || String(id);
  const cover = row.coverImage || {};
  return {
    id: String(id),
    title,
    image: cover.extraLarge || cover.large || cover.medium || null,
  };
}

async function listPage(query, filters = {}, fallbackSort = undefined) {
  const page = Number(filters.page || 1);
  const variables = { page, perPage: 20 };
  if (query) variables.search = query;
  const status = mapFilterStatus(filters.status);
  if (status) variables.status = status;
  const format = mapFormat(filters.type);
  if (format) variables.format = format;
  const genreRaw = Array.isArray(filters.genre) ? filters.genre[0] : filters.genre;
  if (genreRaw) variables.genre = String(genreRaw);
  const sort = mapSort(filters.sort, fallbackSort);
  if (sort) variables.sort = sort;

  const data = await gql(PAGE_QUERY, variables);
  const p = data.Page || {};
  const info = p.pageInfo || {};
  const results = (p.media || []).map(rowToResult);
  const hasNextPage = Boolean(info.hasNextPage);
  const totalPages = hasNextPage
    ? Math.max(1, Math.ceil((info.total || results.length) / 20))
    : info.currentPage || page;
  return {
    currentPage: info.currentPage || page,
    hasNextPage,
    totalPages,
    results,
  };
}

async function SearchAnime(query, filters = {}) {
  return listPage(String(query || ""), filters);
}

// AniList carries no sub/dub counts, so language filtering is not possible
// server-side; the rest of the catalogue filters map to GraphQL variables.
async function fetchRecentEpisodes(filters = {}) {
  return listPage("", filters, ["UPDATED_AT"]);
}

async function AnimeInfo(id) {
  const numeric = Number(id);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error(`anixo: unknown anime id ${id}`);
  }
  const data = await gql(DETAIL_QUERY, { id: numeric });
  const m = data.Media;
  if (!m) throw new Error(`anixo: unknown anime id ${id}`);
  const cover = m.coverImage || {};
  return {
    id: String(id),
    title:
      (m.title && (m.title.english || m.title.romaji || m.title.native)) || String(id),
    image: cover.extraLarge || cover.large || cover.medium || m.bannerImage || null,
    description: stripHtml(m.description || ""),
    genres: m.genres || [],
    status: mapStatus(m.status),
    year: (m.startDate && m.startDate.year) || m.seasonYear || null,
    season: m.season || null,
    type: m.format || "TV",
    totalEpisodes: m.episodes || null,
    dataId: String(m.id),
  };
}

async function fetchEpisode(id, page = 1) {
  let raw = null;
  const problems = [];
  // 200 + episodes:{} counts as "no data" (unmapped entries), so the fallback still runs.
  const hasEpisodes = (data) =>
    data && data.episodes && Object.keys(data.episodes).length > 0;
  try {
    const res = await axios.get(`${ANIZIP}?anilist_id=${encodeURIComponent(id)}`, {
      timeout: 15000,
    });
    const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    if (hasEpisodes(data)) raw = data.episodes;
  } catch (err) {
    problems.push(`ani.zip: ${err.message}`);
  }
  if (!raw) {
    try {
      const res = await axios.get(`${TMDB_EPISODES}/${encodeURIComponent(id)}`, {
        timeout: 15000,
      });
      const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
      if (hasEpisodes(data)) raw = data.episodes;
    } catch (err) {
      problems.push(`tmdb: ${err.message}`);
    }
  }

  const episodes = Object.keys(raw || {})
    .filter((key) => /^\d+$/.test(key))
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => {
      const ep = raw[key] || {};
      return {
        id: `${id}:${key}`,
        number: Number(ep.episodeNumber || key),
        title: (ep.title && (ep.title.en || ep.title.ja)) || `Episode ${key}`,
        duration: Number(ep.runtime || ep.length) || null,
      };
    });

  if (!episodes.length) {
    // Normal for unmapped entries (TVCM/MUSIC/TV_SHORT/ONA): the mapping APIs
    // know the id but carry no cross-ids, so there is nothing to list or play.
    console.error(
      `anixo: no episodes for anilist id ${id} (${problems.join("; ") || "ani.zip + tmdb returned empty episode maps"})`,
    );
  }

  return { episodes, totalPages: 1, total: episodes.length, currentPage: 1 };
}

// ---------------------------------------------------------------------------
// Streams: megaplay stream page -> getSources -> AES-256-CBC `enc` -> master
// ---------------------------------------------------------------------------

function decryptMegaplayEnc(encStr) {
  if (!encStr || typeof encStr !== "string") return null;
  try {
    const key = Buffer.alloc(32);
    Buffer.from("i?LMTAx0Q6,:}50U", "utf8").copy(key, 0, 0, 16);
    const iv = Buffer.alloc(16);
    Buffer.from("W0;27ToaUpl_P%'c", "utf8").copy(iv, 0, 0, 16);
    let base64 = encStr.replace(/-/g, "+").replace(/_/g, "/");
    const pad = base64.length % 4;
    if (pad) base64 += "====".slice(pad);
    const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(base64, "base64")),
      decipher.final(),
    ]).toString("utf8");
    return JSON.parse(decrypted);
  } catch (e) {
    return null;
  }
}

// The stream URL is an HLS master; its EXT-X-STREAM-INF line carries the real
// resolution, so report that instead of a "default" quality.
async function detectQuality(url, headers) {
  try {
    const { data } = await axios.get(url, {
      headers,
      timeout: 10000,
      responseType: "text",
    });
    const match = /RESOLUTION=\d+x(\d+)/i.exec(String(data || ""));
    if (match) return `${Number(match[1])}p`;
  } catch (_) {}
  return "default";
}

async function fetchEpisodeSources(episodeId, category = null) {
  const raw = String(episodeId ?? "");
  const idx = raw.lastIndexOf(":");
  const aniId = idx > 0 ? raw.slice(0, idx) : raw;
  const number = idx > 0 ? Number(raw.slice(idx + 1)) || 1 : 1;
  const wanted = String(category || "").toLowerCase() === "dub" ? ["dub", "sub"] : ["sub", "dub"];

  for (const track of wanted) {
    try {
      // The stream page rejects requests without an anixo.live referer
      // (missing/wrong -> <title>Error, no data-id).
      const sp = await axios.get(`${MEGA}/stream/ani/${encodeURIComponent(aniId)}/${number}/${track}`, {
        headers: { Referer: `${baseUrl}/`, "User-Agent": UA },
        timeout: 15000,
        responseType: "text",
      });
      const page = String(sp.data || "");
      const dataId = (/data-id="(\d+)"/.exec(page) || [])[1];
      if (!dataId || /<title>Error/.test(page)) continue;

      // getSources 403s without both of these headers.
      const gs = await axios.get(
        `${MEGA}/stream/getSources?id=${dataId}&platform=OTHER&st=other`,
        {
          headers: {
            Accept: "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Referer: `${MEGA}/`,
            "User-Agent": UA,
          },
          timeout: 15000,
        },
      );
      const body = typeof gs.data === "string" ? JSON.parse(gs.data) : gs.data;
      const dec = body && decryptMegaplayEnc(body.enc);
      if (!dec || !dec.file) continue;

      const headers = { Referer: `${MEGA}/` };
      const quality = await detectQuality(dec.file, headers);
      const subtitles = (Array.isArray(body.tracks) ? body.tracks : [])
        .filter((t) => t && t.file && String(t.kind || "").toLowerCase() !== "thumbnails")
        .map((t) => ({
          url: t.file,
          lang: t.label || t.language || "English",
        }));
      return {
        sources: [
          {
            url: dec.file,
            quality,
            name: "MegaPlay",
            type: track,
            isM3U8: true,
            isDub: track === "dub",
            isHsub: false,
            headers,
          },
        ],
        subtitles,
      };
    } catch (err) {
      console.error(`anixo ${track} track failed:`, err.message);
    }
  }
  return { sources: [], subtitles: [] };
}

// ---------------------------------------------------------------------------
// Self-healing: history written by the old version stored MAL ids, which the
// new chain can't resolve (everything keys on AniList ids) - re-search by
// title when the stored id resolves to something else.
// ---------------------------------------------------------------------------

async function healId({ oldId, title, folderName }) {
  try {
    const norm = (s) =>
      String(s || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    const target = norm(title || folderName);
    if (oldId) {
      try {
        const info = await AnimeInfo(oldId);
        if (info && info.title && (!target || norm(info.title) === target)) {
          return { id: oldId, title: info.title };
        }
      } catch (_) {}
    }
    if (target) {
      const res = await SearchAnime(String(title || folderName).slice(0, 80));
      const hit = (res?.results || []).find((r) => norm(r.title) === target);
      if (hit?.id) return { id: hit.id, title: hit.title };
    }
  } catch (_) {}
  return null;
}

module.exports = {
  name: "anixo",
  version: "1.1.1",
  // Languages the app can offer in its "Others" picker.
  statuses: ["Sub & Dub", "HLS"],
  baseUrl,
  headerRules: [
    { match: ["anixo.live"], headers: { Referer: `${baseUrl}/` } },
    { match: ["megaplay.buzz"], headers: { Referer: `${MEGA}/` } },
  ],
  SearchAnime,
  searchAnime: SearchAnime,
  AnimeInfo,
  fetchEpisode,
  fetchEpisodeSources,
  fetchRecentEpisodes,
  healId,
};
