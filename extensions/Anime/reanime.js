/**
 * StrawVerse Extension - Re:Anime Scraper
 * Copyright (C) 2026 TheYogMehta
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 *
 * DISCLAIMER: This extension is intended for research, educational,
 * and developer testing purposes only. It functions as a client-side parser
 * of publicly available web pages. The developers do not host or distribute
 * any copyrighted media. Users are responsible for compliance with the terms of
 * service of the target website.
 *
 * reanime.cz serves SvelteKit pages with full DB rows in inline hydration
 * scripts. Streams come from flixcloud.cc embeds whose manifests are
 * base64+XOR obfuscated; the decoded playlists are served back to the app's
 * stream proxy from a loopback http server advertised as http://127.1:<port>/
 * (127.0.0.1/localhost would be short-circuited by toProxyUrl).
 */

const cheerio = require("cheerio");
const crypto = require("crypto");
const http = require("http");

const axios = global.axios || require("axios");

const baseUrl = "https://reanime.cz";
// reanime.to serves byte-identical markup on every route this extension uses
// and an identical /api/flix body, so it is a verified outage fallback rather
// than a guessed domain. Tried only after the primary fails.
const mirrors = [baseUrl, "https://reanime.to"];

async function siteGet(path, cfg) {
  let lastErr;
  for (const base of mirrors) {
    try {
      return await axios.get(base + path, cfg);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
const FLIX = "https://flixcloud.cc";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

const sha256hex = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

const HTML_ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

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
  if (/releasing|airing|ongoing/i.test(String(status || ""))) return "Ongoing";
  if (/finished|completed/i.test(String(status || ""))) return "Completed";
  return "Unknown";
}

// The site renders `key:{...}` / `key:[...]` object literals inside inline
// <script> hydration. Walk to the matching brace/bracket (string-aware so a
// `]` inside an episode title can't end the scan early), then eval the slice.
// Prose on the same page can contain "episodes:" too, so occurrences whose
// value isn't a literal are skipped.
function hydrateLiteral(html, key, openCh, closeCh) {
  if (typeof html !== "string") return null;
  let from = 0;
  while (from < html.length) {
    const at = html.indexOf(key + ":", from);
    if (at < 0) return null;
    from = at + key.length + 1;
    const open = html.indexOf(openCh, from);
    if (open < 0) return null;
    if (!/^\s*$/.test(html.slice(from, open))) continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = open; i < html.length; i++) {
      const c = html[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        continue;
      }
      if (c === openCh) depth++;
      else if (c === closeCh) {
        depth--;
        if (!depth) {
          try {
            return Function("return (" + html.slice(open, i + 1) + ")")();
          } catch (_) {
            break; // matched brackets inside prose; try the next occurrence
          }
        }
      }
    }
  }
  return null;
}

const hydrateObject = (html, key) => hydrateLiteral(html, key, "{", "}");
const hydrateArray = (html, key) => hydrateLiteral(html, key, "[", "]");

// ---------------------------------------------------------------------------
// Loopback playlist server: serves decoded manifests to the app proxy.
// Advertised as http://127.1:<port>/ because toProxyUrl short-circuits
// 127.0.0.1/localhost strings while 127.1 still routes through
// /api/stream/m3u8 (and resolves to the same bound socket).
// ---------------------------------------------------------------------------

const lbRegistry = new Map(); // path -> playlist body
const LB_MAX = 400; // ~80 sessions of 5 playlists; trims the oldest beyond that
let lbPromise = null;
let lbPort = 0;

function ensureLoopback() {
  if (!lbPromise) {
    lbPromise = new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const path = String(req.url || "").split("?")[0];
        const body = lbRegistry.get(path);
        if (!body) {
          res.statusCode = 404;
          return res.end("not found");
        }
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
        res.end(body);
      });
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        lbPort = server.address().port;
        resolve(lbPort);
      });
    });
  }
  return lbPromise;
}

function registerPlaylist(body) {
  if (lbRegistry.size >= LB_MAX) {
    const oldest = lbRegistry.keys().next().value;
    if (oldest) lbRegistry.delete(oldest);
  }
  const path = `/p${crypto.randomBytes(6).toString("hex")}.m3u8`;
  lbRegistry.set(path, body);
  return path;
}

// ---------------------------------------------------------------------------
// flixcloud embed decode: seed-derived fields -> token API -> WASM pk ->
// pbkdf2/AES master URL. Token is single-use, so one full chain per server.
// ---------------------------------------------------------------------------

function deriveFields(seed) {
  let e = seed;
  for (let i = 0; i < 3; i++) e = sha256hex(e + i);
  let r = e;
  for (let i = 0; i < 3; i++) r = sha256hex(r + i);
  return {
    keyField: "kf_" + e.substring(8, 16),
    ivField: "ivf_" + e.substring(16, 24),
    tokenField: e.substring(48, 64) + "_" + e.substring(56, 64),
    keyFrag2Field: r.substring(0, 16) + "_" + r.substring(16, 24),
  };
}

function pickField(text, field) {
  const m = new RegExp(`(?:^|[{,])"?${field}"?\\s*:\\s*"([^"]+)"`).exec(text);
  return m ? m[1] : null;
}

async function flixDecode(embedUrl) {
  const pageRes = await axios.get(embedUrl, {
    headers: { "User-Agent": UA },
    timeout: 15000,
    responseType: "text",
  });
  const page = String(pageRes.data || "");
  const seed = (/obfuscation_seed\s*:\s*"([^"]+)"/.exec(page) || [])[1];
  if (!seed) throw new Error("no obfuscation_seed");
  const fields = deriveFields(seed);
  const frag1 = pickField(page, fields.keyField);
  const kf2 = pickField(page, fields.keyFrag2Field);
  const iv = pickField(page, fields.ivField);
  const token = pickField(page, fields.tokenField);
  const wPayload = pickField(page, "w_payload");
  if (!frag1 || !kf2 || !iv || !token || !wPayload) throw new Error("missing seed fields");

  const tokRes = await axios.get(`${FLIX}/api/m3u8/${token}`, {
    headers: { "User-Agent": UA, Referer: embedUrl, Accept: "application/json" },
    timeout: 15000,
  });
  const k = typeof tokRes.data === "string" ? JSON.parse(tokRes.data) : tokRes.data;
  const P = k[sha256hex(token + "vid").substring(0, 10)];
  const T = k[sha256hex(token + "key").substring(0, 10)];
  if (!P || !T) throw new Error("token API missing P/T");

  const { instance } = await WebAssembly.instantiate(Buffer.from(wPayload, "base64"), {});
  const ex = instance.exports;
  const frag1B = Buffer.from(frag1, "base64");
  const kf2B = Buffer.from(kf2, "base64");
  const TB = Buffer.from(T, "base64");
  const M = frag1B.length;
  const C = parseInt(seed.substring(0, 8), 16);
  const base = 1000;
  const h = new Uint8Array(ex.memory.buffer);
  h.set(frag1B, base);
  h.set(kf2B, base + M);
  h.set(TB, base + 2 * M);
  ex._s(C);
  ex._r(base, base + M, base + 2 * M, base + 3 * M, M);
  // memory may grow inside _r, so read through a fresh view
  const h2 = new Uint8Array(ex.memory.buffer);
  const j = Buffer.from(h2.subarray(base + 3 * M, base + 4 * M));
  const ptr = ex._c();
  const pk = Buffer.from(new Uint8Array(ex.memory.buffer).slice(ptr, ptr + 32));

  const tt = Buffer.from(crypto.pbkdf2Sync(j, seed, 1000, 32, "sha256"));
  for (let i = 0; i < 32; i++) tt[i] ^= seed.charCodeAt(i % seed.length);
  const aesKey = crypto.createHash("sha256").update(tt).digest();
  const d = crypto.createDecipheriv("aes-256-cbc", aesKey, Buffer.from(iv, "base64"));
  const masterUrl = Buffer.concat([d.update(Buffer.from(P, "base64")), d.final()]).toString("utf8");
  if (!/^https?:\/\//.test(masterUrl)) throw new Error("bad master url");
  return { masterUrl, pk };
}

const MANIFEST_HEADERS = { "User-Agent": UA, "Accept-Encoding": "identity" };

async function fetchText(url) {
  const res = await axios.get(url, {
    headers: MANIFEST_HEADERS,
    timeout: 15000,
    responseType: "text",
  });
  return String(res.data || "");
}

function decodeManifest(body, pk) {
  const text = String(body || "").trim();
  if (text.startsWith("#EXTM3U")) return text;
  const ct = Buffer.from(text, "base64");
  const out = Buffer.alloc(ct.length);
  for (let i = 0; i < ct.length; i++) out[i] = ct[i] ^ pk[i % pk.length];
  return out.toString("utf8");
}

const absUrl = (u, base) => (/^https?:\/\//i.test(u) ? u : new URL(u, base).href);
const isManifestRef = (u) => /\.m3u8(\?|$)/i.test(u);

// Registers a decoded manifest (and, recursively, every child manifest it
// references) under loopback paths. Segment and key URIs stay absolute on the
// original hosts: the app proxy resolves them and appends its referer param,
// which is what the flixcloud segment hosts check.
async function registerDecoded(plaintext, origUrl, pk) {
  const port = await ensureLoopback();
  const children = [];
  for (const line of plaintext.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith("#")) {
      const m = /URI="([^"]+)"/.exec(t);
      if (m && isManifestRef(absUrl(m[1], origUrl))) children.push(absUrl(m[1], origUrl));
    } else if (isManifestRef(absUrl(t, origUrl))) {
      children.push(absUrl(t, origUrl));
    }
  }
  const childMap = new Map();
  for (const childUrl of [...new Set(children)]) {
    const childPlain = decodeManifest(await fetchText(childUrl), pk);
    const childPath = await registerDecoded(childPlain, childUrl, pk);
    childMap.set(childUrl, `http://127.1:${port}${childPath}`);
  }
  const body = plaintext
    .split("\n")
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith("#")) {
        if (!t.includes('URI="')) return line;
        return line.replace(/URI="([^"]+)"/g, (_, u) => {
          const abs = absUrl(u, origUrl);
          return `URI="${childMap.get(abs) || abs}"`;
        });
      }
      const abs = absUrl(t, origUrl);
      return childMap.get(abs) || abs;
    })
    .join("\n");
  return registerPlaylist(body);
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

function parseSearchCards(html) {
  const $ = cheerio.load(typeof html === "string" ? html : "");
  const results = [];
  const seen = new Set();
  $('a[href*="/anime/"]').each((_, el) => {
    const href = $(el).attr("href") || "";
    const m = /\/anime\/([a-z0-9-]+)\/?(?:[?#]|$)/i.exec(href);
    if (!m || seen.has(m[1])) return;
    const img = $(el).find("img").first();
    const title = (img.attr("alt") || $(el).attr("title") || "").trim();
    if (!title) return; // nav/footer links carry no card image
    seen.add(m[1]);
    // The card itself only holds the cover; its wrapper prints the format
    // ("TV· 23m", "MOVIE· 1h 52m"). The format filter compares item.type
    // against the label, so read it off the wrapper rather than leaving the
    // field absent — an absent field makes the filter pass everything.
    const meta = ($(el).parent().text() || "").replace(/\s+/g, " ");
    const fm = /\b(TV|MOVIE|OVA|ONA|TV_SHORT|SPECIAL|MANHWA|NOVEL)\b/i.exec(meta);
    const row = {
      id: m[1],
      title,
      image: img.attr("src") || img.attr("data-src") || null,
    };
    if (fm) row.type = fm[1].toUpperCase();
    results.push(row);
  });
  return results;
}

async function SearchAnime(query, filters = {}) {
  const res = await siteGet(`/search?q=${encodeURIComponent(query)}`, {
    timeout: 15000,
    responseType: "text",
  });
  return {
    currentPage: 1,
    // the site's search grid has no server-side pagination
    hasNextPage: false,
    totalPages: 1,
    results: parseSearchCards(res.data),
  };
}

function rowTitle(t) {
  return (t && (t.english || t.romaji || t.native || t.user_preferred)) || "";
}

// Home feed (`/home`, not `/`): latest_aired carries 12 playable items with
// anilist_id but no mal_id. Filters apply client-side - the feed is static.
async function fetchRecentEpisodes(filters = {}) {
  const res = await siteGet("/home", {
    timeout: 15000,
    responseType: "text",
  });
  const items = hydrateArray(String(res.data || ""), "latest_aired") || [];
  let results = items
    .filter((it) => it && it.anime_id)
    .map((it) => ({
      id: String(it.anime_id),
      title: rowTitle(it.title) || String(it.anime_id),
      image:
        (it.cover_image &&
          (it.cover_image.extra_large || it.cover_image.large || it.cover_image.medium)) ||
        null,
      _status: it.status,
      _format: it.format,
      _genres: it.genres || [],
      _subbed: Number(it.subbed || 0),
      _dubbed: Number(it.dubbed || 0),
      _score: Number(it.average_score || 0),
      _pop: Number(it.popularity || 0),
      _year: Number(it.season_year || 0),
    }));

  const status = String(filters.status || "").toLowerCase();
  if (status.includes("airing") || status.includes("ongoing") || status.includes("releasing")) {
    results = results.filter((r) => /releasing|airing|ongoing/i.test(String(r._status)));
  } else if (status.includes("finished") || status.includes("completed")) {
    results = results.filter((r) => /finished|completed/i.test(String(r._status)));
  }
  const type = String(filters.type || "").trim();
  if (type) results = results.filter((r) => String(r._format || "").toLowerCase() === type.toLowerCase());
  const genreRaw = Array.isArray(filters.genre) ? filters.genre[0] : filters.genre;
  const genre = String(genreRaw || "").trim();
  if (genre) {
    const g = genre.toLowerCase();
    results = results.filter((r) => r._genres.some((x) => String(x).toLowerCase() === g));
  }
  const lang = String(filters.language || "").toLowerCase();
  if (lang === "sub") results = results.filter((r) => r._subbed > 0);
  else if (lang === "dub" || lang === "hsub") results = results.filter((r) => r._dubbed > 0);
  const keyword = String(filters.keyword || "").trim().toLowerCase();
  if (keyword) results = results.filter((r) => r.title.toLowerCase().includes(keyword));

  const sort = String(filters.sort || "");
  if (sort === "score") results.sort((a, b) => b._score - a._score);
  else if (sort === "most-viewed") results.sort((a, b) => b._pop - a._pop);
  else if (sort === "name-az") results.sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === "latest-updated") results.sort((a, b) => b._year - a._year);

  return {
    currentPage: 1,
    hasNextPage: false,
    totalPages: 1,
    // status/type/genres must ride on the row: the GUI applies status/genre/
    // format filters client-side in matchItemFilters (Catalog.jsx), which
    // silently passes everything when the field is missing. `status` goes
    // through mapStatus() because the filter compares against "airing" and
    // "completed" — raw AniList "RELEASING" matches neither.
    results: results.map((r) => ({
      id: r.id,
      title: r.title,
      image: r.image,
      status: mapStatus(r._status),
      type: r._format,
      genres: r._genres,
    })),
  };
}

async function AnimeInfo(id) {
  let res;
  try {
    res = await siteGet(`/anime/${id}`, {
      timeout: 15000,
      responseType: "text",
    });
  } catch (err) {
    console.error(`Error fetching data from Re:Anime (${id}):`, err.message);
    throw new Error("Re:Anime detail page unreachable");
  }
  const a = hydrateObject(String(res.data || ""), "anime");
  if (!a) throw new Error(`Re:Anime detail hydration missing for ${id}`);
  const cover = a.cover_image || {};
  const title = rowTitle(a.title) || String(id);
  const subbed = Number(a.subbed || 0);
  const dubbed = Number(a.dubbed || 0);
  const lastEp = Number(a.last_episode || 0);
  const epsTotal = Number(a.episodes_total || 0);
  const totalEpisodes = subbed > 0 ? subbed : lastEp > 0 ? lastEp : epsTotal > 0 ? epsTotal : null;
  return {
    id: String(id),
    title,
    image: cover.extra_large || cover.large || cover.medium || a.banner_image || null,
    description: stripHtml(a.description || ""),
    genres: Array.isArray(a.genres) ? a.genres : [],
    status: mapStatus(a.status),
    year: a.season_year || null,
    season: a.season || null,
    type: a.format || "TV",
    totalEpisodes,
    // counts are always present on the hydration, so 0 means "none" (false)
    hasSub: a.subbed != null ? subbed > 0 : undefined,
    hasDub: a.dubbed != null ? dubbed > 0 : undefined,
    subOrDub: subbed > 0 && dubbed > 0 ? "both" : dubbed > 0 ? "dub" : subbed > 0 ? "sub" : undefined,
    dataId: a.anilist_id != null ? String(a.anilist_id) : String(id),
  };
}

async function fetchEpisode(id, page = 1) {
  try {
    const res = await siteGet(`/watch/${id}?ep=1`, {
      timeout: 15000,
      responseType: "text",
    });
    const html = String(res.data || "");
    const eps = hydrateArray(html, "episodes");
    if (!eps || !eps.length) return { episodes: [], totalPages: 0, total: 0, currentPage: page };
    // the anilist id sits on the object immediately before the episodes array
    const arrAt = html.indexOf("episodes:[");
    const idMatch = arrAt >= 0 ? /anilist:(\d+)/.exec(html.slice(0, arrAt)) : null;
    const aniId = (idMatch && idMatch[1]) || id;
    const episodes = [];
    for (const e of eps) {
      if (!e || e.episode_number == null) continue;
      const number = Number(e.episode_number);
      episodes.push({
        id: `${aniId}:${number}`,
        number,
        title: e.title || `Episode ${number}`,
        duration: null,
        langs: [e.subbed ? "sub" : null, e.dubbed ? "dub" : null].filter(Boolean),
      });
    }
    return { episodes, totalPages: 1, total: episodes.length, currentPage: 1 };
  } catch (_) {
    return { episodes: [], totalPages: 0, total: 0, currentPage: page };
  }
}

// ---------------------------------------------------------------------------
// Sources: flixcloud server list -> per-server decode -> loopback master
// ---------------------------------------------------------------------------

async function decodeFlixServer(embedUrl, serverName, track) {
  const { masterUrl, pk } = await flixDecode(embedUrl);
  const masterPlain = decodeManifest(await fetchText(masterUrl), pk);
  if (!masterPlain.startsWith("#EXTM3U")) throw new Error("master not decodable");
  const resMatch = /RESOLUTION=\d+x(\d+)/i.exec(masterPlain);
  const quality = resMatch ? `${Number(resMatch[1])}p` : "default";
  const port = await ensureLoopback();
  const masterPath = await registerDecoded(masterPlain, masterUrl, pk);
  return {
    url: `http://127.1:${port}${masterPath}`,
    quality,
    name: serverName || "Flix",
    type: track,
    isM3U8: true,
    isDub: track === "dub",
    isHsub: false,
    headers: { Referer: `${FLIX}/` },
  };
}

async function fetchEpisodeSources(episodeIdStr, category = null) {
  const raw = String(episodeIdStr ?? "");
  const idx = raw.lastIndexOf(":");
  const aniId = idx > 0 ? raw.slice(0, idx) : "";
  const epNum = idx > 0 ? Number(raw.slice(idx + 1)) : NaN;
  if (!aniId || !Number.isFinite(epNum)) return { sources: [], subtitles: [] };

  try {
    const res = await siteGet(`/api/flix/${aniId}/${epNum}`, {
      timeout: 15000,
    });
    const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    const servers = (data && data.servers) || [];
    const cat = String(category || "").toLowerCase();
    const wanted = cat === "dub" ? ["dub"] : cat === "sub" || cat === "hsub" || cat === "softsub" ? ["sub"] : ["sub", "dub"];
    // flix servers carry dataType sub|dub only (no hsub); fall back to the
    // other track when this one has no servers at all
    let candidates = servers.filter((s) => s && s.dataLink && wanted.includes(s.dataType));
    if (!candidates.length) candidates = servers.filter((s) => s && s.dataLink);
    const sources = [];
    for (const s of candidates.slice(0, 4)) {
      if (sources.length >= 2) break;
      try {
        sources.push(await decodeFlixServer(s.dataLink, s.serverName, s.dataType || wanted[0]));
      } catch (err) {
        console.error(`Re:Anime flix decode failed (${s.serverName}):`, err.message);
      }
    }
    return { sources, subtitles: [] };
  } catch (err) {
    console.error("Error fetching Re:Anime sources:", err.message);
    return { sources: [], subtitles: [] };
  }
}

// ---------------------------------------------------------------------------
// Self-healing hooks (v11 marketplace)
// ---------------------------------------------------------------------------

async function isPageLoaded(title, html) {
  try {
    if (!html || typeof html !== "string" || html.length < 2000) return false;
    if (/just a moment|attention required|cf-challenge|challenge-platform/i.test(html)) return false;
    return /reanime|anime_id:|grid-cols-2/.test(html);
  } catch (_) {
    return false;
  }
}

async function healId({ oldId, title, folderName }) {
  try {
    if (oldId) {
      try {
        const info = await AnimeInfo(oldId);
        if (info && info.title) return { id: oldId, title: info.title };
      } catch (_) {}
    }
    const q = title || folderName;
    if (q) {
      const res = await SearchAnime(String(q).slice(0, 80));
      const norm = (s) =>
        String(s || "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
      const target = norm(q);
      // exact title match only: blindly taking results[0] can swap this
      // entry for an unrelated anime
      const hit = (res?.results || []).find((r) => norm(r.title) === target);
      if (hit?.id) return { id: hit.id, title: hit.title };
    }
  } catch (_) {}
  return null;
}

async function checkCanary(canaryData) {
  try {
    const res = await siteGet("/home", { timeout: 12000, responseType: "text" });
    const html = String(res?.data || "");
    if (html.length > 10000 && /latest_aired|anime_id:/.test(html)) return { ok: true };
    return { ok: false, reason: "home feed markers missing" };
  } catch (err) {
    return { ok: false, reason: err?.message || "unreachable" };
  }
}

async function onInfoFetched({ id, info, api }) {
  return { id, info };
}

module.exports = {
  name: "reanime",
  version: "1.2.0",
  // Languages the app can offer in its "Others" picker.
  statuses: ["Sub & Dub", "HLS"],
  baseUrl,
  headerRules: [
    { match: ["reanime.cz", "reanime.to"], headers: { Referer: `${baseUrl}/` } },
    { match: ["flixcloud.cc"], headers: { Referer: `${FLIX}/` } },
  ],
  bypassDomains: ["reanime.cz", "reanime.to"],
  cookieDomains: ["reanime.cz", "reanime.to"],
  isPageLoaded,
  healId,
  checkCanary,
  onInfoFetched,
  SearchAnime,
  searchAnime: SearchAnime,
  AnimeInfo,
  fetchEpisode,
  fetchEpisodeSources,
  fetchRecentEpisodes,
};
