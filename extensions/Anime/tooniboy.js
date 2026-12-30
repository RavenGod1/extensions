/**
 * StrawVerse Extension - Tooniboy (tooniboy.xyz)
 *
 * Search from /s?q=, details from the series and movie pages, the discover
 * feed from /home, episodes from the base series page (Season 1) and the
 * site's season pages - the site has no episode pagination of its own, so
 * page N of the episode list is Season N. Streams come from the episode
 * page's server tabs: Rubystm first (one multi-audio HLS master, exposed as
 * one source per audio track and resolution) with Vidmoly as the HLS
 * fallback. The other mirrors (filesforever, filesunny, abyss, blakite, voe,
 * vidara) carry no stream this build can extract.
 *
 * The discover feed links episodes directly, so an episode id resolves to
 * its series through the episode page's season buttons (series slug, active
 * season).
 */
const cheerio = require("cheerio");
const axios = global.axios || require("axios");

const baseUrl = "https://tooniboy.xyz";
const browserUserAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36";

// The site and the HLS manifests spell the same language in different ways
// ("English"/"en"/"eng"). The genre links carry the site's own spellings:
// "Japaneses", "Malyalam".
const languageCodes = {
  bengali: "bn",
  bn: "bn",
  english: "en",
  en: "en",
  eng: "en",
  hindi: "hi",
  hi: "hi",
  hin: "hi",
  japanese: "ja",
  japaneses: "ja",
  ja: "ja",
  jpn: "ja",
  jp: "ja",
  kannada: "kn",
  kn: "kn",
  kan: "kn",
  korean: "ko",
  ko: "ko",
  kor: "ko",
  malayalam: "ml",
  malyalam: "ml",
  ml: "ml",
  mal: "ml",
  marathi: "mr",
  mr: "mr",
  mar: "mr",
  tamil: "ta",
  ta: "ta",
  tam: "ta",
  telugu: "te",
  te: "te",
  tel: "te",
};

const languageNames = {
  bn: "Bengali",
  en: "English",
  hi: "Hindi",
  ja: "Japanese",
  kn: "Kannada",
  ko: "Korean",
  ml: "Malayalam",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
};

// Series, movie and episode pages are all opened by AnimeInfo and
// fetchEpisode; keep each for a minute so opening a title costs one request.
const detailCache = new Map();

async function fetchDetailPage(path) {
  const hit = detailCache.get(path);
  if (hit && Date.now() - hit.at < 60000) return hit.html;
  const url =
    `${baseUrl}/` +
    path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  const html = await fetchText(url);
  detailCache.set(path, { html, at: Date.now() });
  return html;
}

async function fetchText(url, headers = {}, timeout = 25000) {
  const { data } = await axios.get(url, {
    timeout,
    headers: { Referer: `${baseUrl}/`, ...headers },
    responseType: "text",
    transformResponse: [(d) => d],
  });
  return String(data || "");
}

function tmdbImage(poster, size = "w500") {
  if (!poster) return null;
  const raw = String(poster).trim();
  if (/^https?:\/\//i.test(raw)) {
    return raw.replace(/(image\.tmdb\.org\/t\/p\/)w\d+/, `$1${size}`);
  }
  const path = raw.startsWith("/") ? raw : `/${raw}`;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

function cleanId(id) {
  return String(id ?? "")
    .trim()
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function splitKind(id) {
  const raw = cleanId(id);
  const slash = raw.indexOf("/");
  return {
    raw,
    kind: slash < 0 ? "" : raw.slice(0, slash),
    slug: slash < 0 ? raw : raw.slice(slash + 1),
  };
}

// The genre links carry both genres and languages: "English", "Japaneses",
// "Tamil" are language categories on this site, not genres.
function splitGenreLanguages($) {
  const texts = $(".genres a")
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);
  const languages = texts.filter((text) => languageCode(text));
  const genres = texts.filter((text) => !languageCode(text));
  return { genres, languages };
}

function isJapaneseName(name) {
  return /^japan/i.test(String(name || ""));
}

// The Japanese track is the SUB version, every other language is dubbed
// audio. The site's language list decides what a title can offer; a title
// with no parseable list is assumed multi-audio (the site's default).
function langsFromLanguages(languages) {
  const langs = [];
  if (languages.some((language) => isJapaneseName(language))) langs.push("sub");
  if (languages.some((language) => !isJapaneseName(language))) langs.push("dub");
  return langs.length ? langs : ["sub", "dub"];
}

function parseSeasonCount($) {
  let count = 1;
  $("a.season-btn[data-season]").each((_, el) => {
    count = Math.max(count, Number($(el).attr("data-season")) || 1);
  });
  return count;
}

function parseEpisodeList($, langs) {
  const episodes = [];
  const seen = new Set();
  $("a.lnk-blk[href*='/episode/']").each((_, el) => {
    const href = $(el).attr("href") || "";
    const slug = href.replace(/^\/episode\//, "").replace(/\/+$/, "");
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    const article = $(el).closest("article");
    const numText = article.find("span.num-epi").first().text().trim();
    const number =
      Number((numText.match(/x(\d+)/) || [])[1]) || episodes.length + 1;
    const title =
      article.find("h5.entry-title1").first().text().trim() ||
      `Episode ${number}`;
    episodes.push({ id: `episode/${slug}`, number, title, langs });
  });
  return episodes;
}

function parseSearchCards(html) {
  const $ = cheerio.load(html);
  const results = [];
  const seen = new Set();
  $("a.lnk-blk[href^='/series/'], a.lnk-blk[href^='/movies/']").each(
    (_, el) => {
      const href = $(el).attr("href") || "";
      const id = href.replace(/^\/+/, "").replace(/\/+$/, "");
      if (!id || seen.has(id)) return;
      const article = $(el).closest("article");
      const title = article.find("h2.entry-title").first().text().trim();
      if (!title) return;
      seen.add(id);
      const img = article.find("img").first();
      results.push({
        id,
        title,
        image: tmdbImage(img.attr("src") || img.attr("data-src")),
      });
    },
  );
  return results;
}

async function SearchAnime(query) {
  const q = String(query || "").trim();
  if (!q) {
    return { currentPage: 1, totalPages: 1, hasNextPage: false, results: [] };
  }
  const html = await fetchText(`${baseUrl}/s?q=${encodeURIComponent(q)}`);
  return {
    currentPage: 1,
    totalPages: 1,
    hasNextPage: false,
    results: parseSearchCards(html),
  };
}

// The discover feed links episodes directly: the episode page's season
// buttons carry the series slug, and the active button is the season the
// episode belongs to (the slug's trailing "19x412" is the fallback).
async function resolveEpisodeId(slug) {
  let html;
  try {
    html = await fetchDetailPage(`episode/${slug}`);
  } catch (_) {
    return null;
  }
  const $ = cheerio.load(html);
  let seriesSlug = "";
  $("a.season-btn[data-url]").each((_, el) => {
    const match = String($(el).attr("data-url") || "").match(
      /^\/series\/([^/?#]+)/,
    );
    if (match) seriesSlug = match[1];
  });
  if (!seriesSlug) return null;
  let anchor = Number($("a.season-btn.active").first().attr("data-season")) || 0;
  if (!anchor) anchor = Number(slug.match(/-(\d+)x\d+$/)?.[1]) || 1;
  return { seriesSlug, anchor };
}

async function AnimeInfo(id) {
  const { raw, kind, slug } = splitKind(id);

  let seriesSlug = "";
  let movieSlug = "";
  if (kind === "movies") movieSlug = slug;
  else if (kind === "series") seriesSlug = slug;
  else if (kind === "episode") {
    const resolved = await resolveEpisodeId(slug);
    if (!resolved) throw new Error(`tooniboy: cannot resolve episode ${slug}`);
    seriesSlug = resolved.seriesSlug;
  } else seriesSlug = raw;

  const pagePath = movieSlug ? `movies/${movieSlug}` : `series/${seriesSlug}`;
  const html = await fetchDetailPage(pagePath);
  const $ = cheerio.load(html);
  const { genres, languages } = splitGenreLanguages($);
  const title =
    $("h1.entry-title").first().text().trim() || movieSlug || seriesSlug;
  const description = $(".description p").first().text().trim();
  const year =
    Number(($(".year").first().text().match(/\d{4}/) || [])[0]) || null;
  const poster = $("img[src*='image.tmdb.org']").first().attr("src") || null;
  const hasJapanese = languages.some((language) => isJapaneseName(language));
  const hasDubbed = languages.some(
    (language) => !isJapaneseName(language),
  );
  const hasSub = languages.length ? hasJapanese : true;
  const hasDub = languages.length ? hasDubbed : true;

  return {
    // The original id, so a feed episode id keeps its season anchor when the
    // app calls fetchEpisode with the details id.
    id: raw,
    title,
    image: tmdbImage(poster),
    description,
    genres,
    status: "Unknown",
    year,
    type: movieSlug ? "Movie" : "TV",
    totalEpisodes: movieSlug
      ? 1
      : $("a.lnk-blk[href*='/episode/']").length || null,
    hasSub,
    hasDub,
    subOrDub: hasSub && hasDub ? "both" : hasDub ? "dub" : "sub",
  };
}

async function fetchEpisode(id, page = 1) {
  const { raw, kind, slug } = splitKind(id);
  const pageNum = Math.max(1, Number(page) || 1);

  // A movie plays as its own single episode.
  if (kind === "movies") {
    const html = await fetchDetailPage(`movies/${slug}`);
    const $ = cheerio.load(html);
    const { languages } = splitGenreLanguages($);
    const title = $("h1.entry-title").first().text().trim() || slug;
    return {
      episodes: [
        {
          id: `movies/${slug}`,
          number: 1,
          title,
          langs: langsFromLanguages(languages),
        },
      ],
      currentPage: 1,
      totalPages: 1,
      total: 1,
    };
  }

  let seriesSlug = "";
  let anchor = 1;
  if (kind === "episode") {
    const resolved = await resolveEpisodeId(slug);
    if (!resolved) {
      return { episodes: [], currentPage: pageNum, totalPages: 1 };
    }
    seriesSlug = resolved.seriesSlug;
    anchor = resolved.anchor;
  } else seriesSlug = kind === "series" ? slug : raw;

  const baseHtml = await fetchDetailPage(`series/${seriesSlug}`);
  const base$ = cheerio.load(baseHtml);
  const seasonCount = parseSeasonCount(base$);
  const langs = langsFromLanguages(splitGenreLanguages(base$).languages);

  // A series id pages through seasons (page 1 = Season 1); an episode id
  // starts at the season it belongs to.
  const season = kind === "episode" ? anchor + pageNum - 1 : pageNum;
  let $ = base$;
  if (season > 1) {
    try {
      $ = cheerio.load(
        await fetchDetailPage(`series/${seriesSlug}/season/${season}`),
      );
    } catch (_) {
      return {
        episodes: [],
        currentPage: season,
        totalPages: seasonCount,
        hasNextPage: false,
      };
    }
  }

  return {
    episodes: parseEpisodeList($, langs),
    currentPage: season,
    totalPages: seasonCount,
    hasNextPage: season < seasonCount,
  };
}

// The site's category lists (anime, cartoon, movies) use the same series
// cards as the search page; the home feed is the only episode-linked list.
const categoryPaths = {
  anime: "/category/anime/",
  cartoon: "/category/cartoon/",
  movies: "/category/movies/",
};

async function fetchRecentEpisodes(filters = {}) {
  const page = Math.max(1, Number(filters?.page || 1));
  // The home feed and every category list are one page; /page/2 404s.
  if (page > 1) {
    return { currentPage: page, totalPages: 1, hasNextPage: false, results: [] };
  }
  const category = categoryPaths[
    String(filters?.category || "").trim().toLowerCase()
  ];
  if (category) {
    const categoryHtml = await fetchText(`${baseUrl}${category}`);
    return {
      currentPage: 1,
      totalPages: 1,
      hasNextPage: false,
      results: parseSearchCards(categoryHtml),
    };
  }
  const html = await fetchText(`${baseUrl}/home`);
  const $ = cheerio.load(html);
  const results = [];
  const seen = new Set();
  $("a.lnk-blk[href*='/episode/']").each((_, el) => {
    const href = $(el).attr("href") || "";
    const slug = href.replace(/^\/episode\//, "").replace(/\/+$/, "");
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    const article = $(el).closest("article");
    const img = article.find("img").first();
    const title =
      String(img.attr("alt") || "").trim() ||
      article.find("h5.entry-title1").first().text().trim();
    if (!title) return;
    results.push({
      id: `episode/${slug}`,
      title,
      image: tmdbImage(img.attr("src") || img.attr("data-src")),
    });
  });
  return { currentPage: 1, totalPages: 1, hasNextPage: false, results };
}

// ---------------------------------------------------------------------------
// HLS master parsing: one source per audio track and per resolution.
// ---------------------------------------------------------------------------

function parseHlsAttributes(line) {
  const attrs = {};
  for (const match of String(line || "").matchAll(
    /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g,
  )) {
    attrs[match[1]] = match[2].replace(/^"|"$/g, "");
  }
  return attrs;
}

function parseHlsTracks(manifest) {
  return String(manifest || "")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("#EXT-X-MEDIA:"))
    .map(parseHlsAttributes);
}

function parseHlsVariants(manifest, manifestUrl) {
  const variants = [];
  let attrs = null;
  for (const line of String(manifest || "").split(/\r?\n/)) {
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      attrs = parseHlsAttributes(line);
      continue;
    }
    if (!attrs || !line || line.startsWith("#")) continue;
    try {
      const height = Number(String(attrs.RESOLUTION || "").split("x")[1]) || 0;
      variants.push({
        url: new URL(line, manifestUrl).href,
        quality: height ? `${height}p` : "default",
        height,
      });
    } catch (_) {}
    attrs = null;
  }
  return variants;
}

function buildHlsSubtitles(masterUrl, manifest) {
  const subtitles = [];
  for (const track of parseHlsTracks(manifest)) {
    if (String(track.TYPE || "").toUpperCase() !== "SUBTITLES" || !track.URI) {
      continue;
    }
    let url = "";
    try {
      url = new URL(track.URI, masterUrl).href;
    } catch (_) {
      continue;
    }
    // A rendition that is a playlist cannot be muxed into a download, only a
    // real subtitle file can.
    if (!/\.(vtt|srt)(\?|$)/i.test(url)) continue;
    subtitles.push({ lang: track.NAME || track.LANGUAGE || "Subtitles", url });
  }
  return subtitles;
}

function languageCode(name) {
  const value = String(name || "").trim().toLowerCase();
  return languageCodes[value] || (/^[a-z]{2,3}$/.test(value) ? value : "");
}

function isEnglishTrack(code, name) {
  const value = String(code || "").trim().toLowerCase();
  return value === "en" || /english/i.test(String(name || ""));
}

function isHindiTrack(code, name) {
  const value = String(code || "").trim().toLowerCase();
  return value === "hi" || /hindi/i.test(String(name || ""));
}

function isJapaneseTrack(code, name) {
  const value = String(code || "").trim().toLowerCase();
  return value === "ja" || /japanese/i.test(String(name || ""));
}

// The track with the original Japanese audio is the SUB version, every other
// track is dubbed audio. The app picks the version by this field, so a SUB
// request must never be answered with the English track.
function trackVersion(code, name) {
  return isJapaneseTrack(code, name) ? "sub" : "dub";
}

// The app asks for one version at a time: sub = Japanese audio, dub = every
// other language. A dub request keeps Hindi/Tamil/... as selectable sources;
// Hindi stays first (then English) because the player auto-plays the first
// source.
function languageWanted(code, name, category) {
  const want = String(category || "").trim().toLowerCase();
  if (!want || want === "both") return true;
  if (want === "sub") return isJapaneseTrack(code, name);
  if (want === "dub") return !isJapaneseTrack(code, name);
  return false;
}

// Dub auto-play order: the player starts the first source, so the languages
// this audience wants come first. Array#sort is stable, so the quality order
// from buildLanguageSources survives inside each language group.
function dubPriority(code, name) {
  if (isHindiTrack(code, name)) return 0;
  if (isEnglishTrack(code, name)) return 1;
  return 2;
}

function filterByCategory(sources, category) {
  const want = String(category || "").trim().toLowerCase();
  if (!want || want === "both") return sources;
  const kept = sources.filter((source) =>
    languageWanted(source.language, source.lang, want),
  );
  if (want === "dub") {
    kept.sort(
      (a, b) =>
        dubPriority(a.language, a.lang) - dubPriority(b.language, b.lang),
    );
  }
  return kept;
}

// The app probes each source with its own headers and a 2s timeout before
// playback; the first playlist fetch of a fresh episode token is cold on the
// CDN edge (seconds) and the priority server gets skipped. Warm server #1
// here so the app's probe hits a cached edge. Playlists only - warming an
// MP4 would download the whole file.
async function warmFirstSource(sources) {
  const first = sources?.[0];
  if (!first?.url || !first.isM3U8) return;
  try {
    await axios.get(first.url, {
      timeout: 6000,
      headers: first.headers,
      responseType: "text",
      transformResponse: [(d) => d],
    });
  } catch (_) {}
}

function audioToken(uri, manifestUrl) {
  try {
    const path = new URL(uri, manifestUrl).pathname;
    return path.match(/\/index-(a\d+)\.m3u8$/)?.[1] || "";
  } catch (_) {
    return "";
  }
}

function variantWithAudio(variantUrl, token) {
  try {
    const url = new URL(variantUrl);
    const match = url.pathname.match(/\/index-(v\d+)-a\d+\.m3u8$/);
    if (!match) return null;
    url.pathname = url.pathname.replace(
      match[0],
      `/index-${match[1]}-${token}.m3u8`,
    );
    return url.href;
  } catch (_) {
    return null;
  }
}

// One source per audio track at its highest quality: the variant URL carries
// the audio token, so the language is picked by rewriting it. Every language
// at every resolution turned the app's server list into a wall of
// near-duplicates, so only the best variant per language is exposed.
function buildLanguageSources(masterUrl, manifest, referer, server = "Rubystm") {
  const variants = parseHlsVariants(manifest, masterUrl).sort(
    (a, b) => b.height - a.height,
  );

  const sources = [];
  const seen = new Set();
  for (const track of parseHlsTracks(manifest)) {
    if (String(track.TYPE || "").toUpperCase() !== "AUDIO") continue;
    const code = languageCode(track.LANGUAGE) || languageCode(track.NAME);
    if (!code) continue;
    const token = audioToken(track.URI, masterUrl);
    if (!token) continue;
    const name = languageNames[code] || track.NAME || code;
    for (const variant of variants) {
      const url = variantWithAudio(variant.url, token);
      if (!url) continue;
      const key = `${code}|${variant.quality}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push({
        url,
        quality: variant.quality,
        // The server is the mirror, the language is the audio track inside it.
        name: `${server} · ${name}`,
        server,
        type: trackVersion(code, name),
        language: code,
        lang: name,
        isM3U8: true,
        headers: { Referer: referer, "User-Agent": browserUserAgent },
      });
      break; // variants are height-sorted: the first valid one is the best
    }
  }
  return sources;
}

// ---------------------------------------------------------------------------
// Server mirrors of the episode page.
// ---------------------------------------------------------------------------

function extractM3u8Url(html) {
  const text = String(html || "").replace(/\\\//g, "/");
  const setup = text.match(
    /sources\s*:\s*\[\s*\{\s*file\s*:\s*["']([^"']+)["']/i,
  );
  const candidates = setup ? [setup[1]] : [];
  for (const match of text.matchAll(
    /https?:\/\/[^"'<>\\\s]+?\.m3u8(?:\?[^"'<>\\\s]*)?/gi,
  )) {
    candidates.push(match[0]);
  }
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate, baseUrl).href;
      if (/\.m3u8(?:$|\?)/i.test(url)) return url;
    } catch (_) {}
  }
  return null;
}

// The episode page lists every server ("Ruby", "SD", "HD", ...) with the
// player iframe next to it, grouped under language tabs.
function parseServerList(html) {
  const $ = cheerio.load(html);
  const players = new Map();
  $("div[id^='options-']").each((_, element) => {
    const id = $(element).attr("id") || "";
    const frame = $(element).find("iframe").first();
    const raw = frame.attr("src") || frame.attr("data-src");
    if (!id || !raw) return;
    try {
      players.set(id, new URL(raw, baseUrl).href);
    } catch (_) {}
  });
  const servers = [];
  $("ul.aa-tbs-video a.btn").each((_, element) => {
    const href = $(element).attr("href") || "";
    const id = href.startsWith("#") ? href.slice(1) : "";
    const url = players.get(id);
    if (!url) return;
    const label = $(element).find("span.server").first().text().trim();
    servers.push({ label, url });
  });
  return servers;
}

// "Rubystm - Multi Audio" -> "Rubystm"
function serverName(label, fallback = "") {
  const clean = String(label || "")
    .split("-")[0]
    .trim();
  return clean || fallback;
}

function hostMatches(url, suffix) {
  try {
    return new URL(url).hostname.endsWith(suffix);
  } catch (_) {
    return false;
  }
}

function hostStartsWith(url, prefix) {
  try {
    return new URL(url).hostname.startsWith(prefix);
  } catch (_) {
    return false;
  }
}

async function resolveRubystm(mirrorUrl) {
  const landing = await axios.get(mirrorUrl, {
    timeout: 25000,
    headers: { Referer: `${baseUrl}/`, "User-Agent": browserUserAgent },
    responseType: "text",
    transformResponse: [(data) => data],
  });
  const finalUrl =
    landing.request?.res?.responseUrl ||
    landing.request?.responseUrl ||
    landing.request?.responseURL ||
    mirrorUrl;
  const code = new URL(finalUrl, baseUrl).pathname.match(
    /\/e\/([A-Za-z0-9]{12})\.html/,
  )?.[1];
  if (!code) return null;

  const response = await axios.post(
    new URL("/dl", finalUrl).href,
    new URLSearchParams({
      op: "embed",
      file_code: code,
      auto: "1",
      referer: `${baseUrl}/`,
    }).toString(),
    {
      timeout: 25000,
      responseType: "text",
      transformResponse: [(data) => data],
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Referer: finalUrl,
        Origin: new URL(finalUrl).origin,
        "User-Agent": browserUserAgent,
      },
    },
  );
  const masterUrl = extractM3u8Url(response.data);
  return masterUrl ? { masterUrl, referer: finalUrl } : null;
}

async function resolveVidmoly(mirrorUrl) {
  const url = new URL(mirrorUrl);
  url.searchParams.set("pxp", Date.now());
  const html = await fetchText(url.href, { "User-Agent": browserUserAgent });
  const masterUrl = extractM3u8Url(html);
  return masterUrl ? { masterUrl, referer: mirrorUrl, html } : null;
}

// The Vidmoly player lists its files in "baseTracks": every entry with the
// kind "captions" is a real subtitle file of the episode.
function parseVidmolySubtitles(html) {
  const text = String(html || "");
  const start = text.search(/baseTracks\s*=\s*\[/i);
  if (start < 0) return [];

  const open = text.indexOf("[", start);
  let depth = 0;
  let end = -1;
  for (let index = open; index < text.length; index++) {
    if (text[index] === "[") depth++;
    else if (text[index] === "]") {
      depth--;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  if (end < 0) return [];

  const subtitles = [];
  for (const block of text.slice(open, end).matchAll(/\{([^{}]*)\}/g)) {
    const entry = block[1];
    const file = entry.match(/file\s*:\s*['"]([^'"]+)['"]/i)?.[1] || "";
    const kind = entry.match(/kind\s*:\s*['"]([^'"]+)['"]/i)?.[1] || "";
    const label = entry.match(/label\s*:\s*['"]([^'"]+)['"]/i)?.[1] || "";
    if (!file || !/\.(vtt|srt)(\?|$)/i.test(file)) continue;
    if (kind && kind.toLowerCase() !== "captions") continue;
    subtitles.push({ lang: label || "English", url: file });
  }
  return subtitles;
}

// A server that carries no subtitle of its own is not the end of the search:
// every other mirror of the same episode can ship one. The unknown players
// list their subtitle files as a plain ".vtt"/".srt" link, so a scan of their
// pages finds them - the file then belongs to every server of the episode,
// because the app muxes the episode subtitles into the stream and the
// download.
async function scanMirrorSubtitles(mirrorUrls) {
  const found = [];
  await Promise.allSettled(
    mirrorUrls.map(async (url) => {
      const html = await fetchText(
        url,
        { "User-Agent": browserUserAgent },
        4000,
      );
      for (const match of html.matchAll(
        /https?:\/\/[^"'()\s<>]+\.(?:vtt|srt)(?:\?[^"'()\s<>]*)?/gi,
      )) {
        const subtitleUrl = match[0];
        const lang =
          subtitleUrl.match(/_([A-Za-z]{2,12})\.(?:vtt|srt)/i)?.[1] ||
          "Subtitles";
        found.push({ lang, url: subtitleUrl });
      }
    }),
  );
  return found;
}

async function fetchEpisodeSources(episodeId, category = null) {
  const { raw, kind, slug } = splitKind(episodeId);
  let path;
  if (kind === "movies" && slug) path = `movies/${slug}`;
  else if (kind === "series") return { sources: [], subtitles: [] };
  else path = `episode/${slug}`; // "episode/..." and bare slugs alike

  let html = "";
  try {
    html = await fetchDetailPage(path);
  } catch (_) {
    return { sources: [], subtitles: [] };
  }

  const servers = parseServerList(html);
  const nameOf = (url) => {
    const entry = servers.find((item) => item.url === url);
    return serverName(entry?.label || "", "");
  };
  const mirrors = servers.map((entry) => entry.url);

  const sources = [];
  const subtitles = [];

  // Rubystm: one multi-audio HLS master with every language and resolution.
  for (const mirrorUrl of mirrors) {
    if (!hostMatches(mirrorUrl, "rubystm.com")) continue;
    try {
      const resolved = await resolveRubystm(mirrorUrl);
      if (!resolved) continue;
      const manifest = await fetchText(resolved.masterUrl, {
        Referer: resolved.referer,
        "User-Agent": browserUserAgent,
      });
      const built = buildLanguageSources(
        resolved.masterUrl,
        manifest,
        resolved.referer,
        nameOf(mirrorUrl) || "Rubystm",
      );
      if (built.length) {
        sources.push(...built);
        subtitles.push(...buildHlsSubtitles(resolved.masterUrl, manifest));
        break;
      }
    } catch (_) {}
  }

  // Vidmoly: the HLS fallback. Its player carries the subtitle files of the
  // episode, so it is read even when another server already works - the
  // subtitles of one server belong to every server of the episode.
  let vidmoly = null;
  for (const mirrorUrl of mirrors) {
    if (!hostStartsWith(mirrorUrl, "vidmoly.")) continue;
    try {
      const resolved = await resolveVidmoly(mirrorUrl);
      if (!resolved) continue;
      vidmoly = { resolved, mirrorUrl };
      subtitles.push(...parseVidmolySubtitles(resolved.html));
      break;
    } catch (_) {}
  }

  if (!sources.length && vidmoly) {
    const { resolved, mirrorUrl } = vidmoly;
    const manifest = await fetchText(resolved.masterUrl, {
      Referer: resolved.referer,
      "User-Agent": browserUserAgent,
    }).catch(() => "");
    const built = buildLanguageSources(
      resolved.masterUrl,
      manifest,
      resolved.referer,
      nameOf(mirrorUrl) || "Vidmoly",
    );
    if (built.length) {
      sources.push(...built);
      subtitles.push(...buildHlsSubtitles(resolved.masterUrl, manifest));
    } else {
      sources.push({
        url: resolved.masterUrl,
        quality: "default",
        name: `${nameOf(mirrorUrl) || "Vidmoly"} · Multi Audio`,
        server: nameOf(mirrorUrl) || "Vidmoly",
        type: "sub",
        language: "multi",
        lang: "Multi Audio",
        isM3U8: true,
        headers: {
          Referer: resolved.referer,
          "User-Agent": browserUserAgent,
        },
      });
    }
  }

  // None of the known mirrors had a subtitle: the other servers of the
  // episode get their say before the episode is given up on.
  if (!subtitles.length) {
    const scanTargets = mirrors.filter(
      (url) =>
        !hostStartsWith(url, "vidmoly.") && !hostMatches(url, "rubystm.com"),
    );
    subtitles.push(...(await scanMirrorSubtitles(scanTargets)));
  }

  const kept = filterByCategory(sources, category);
  await warmFirstSource(kept);
  return {
    sources: kept,
    subtitles: subtitles.filter(
      (subtitle, index) =>
        subtitles.findIndex((other) => other.url === subtitle.url) === index,
    ),
  };
}

module.exports = {
  name: "tooniboy",
  version: "1.0.4",
  // Languages the app can offer in its "Others" picker.
  statuses: ["Multi Audio", "HLS"],
  // Catalog filter controls the app renders for this provider; the selected
  // option's value arrives in fetchRecentEpisodes filters ("All" is empty).
  filters: {
    category: {
      label: "Category",
      options: {
        All: "",
        Anime: "anime",
        Cartoon: "cartoon",
        Movies: "movies",
      },
    },
  },
  baseUrl,
  headerRules: [
    { match: ["tooniboy.xyz"], headers: { Referer: `${baseUrl}/` } },
    {
      match: ["rubystm.com"],
      headers: {
        Referer: `${baseUrl}/`,
        "User-Agent": browserUserAgent,
      },
    },
  ],
  SearchAnime,
  searchAnime: SearchAnime,
  AnimeInfo,
  fetchEpisode,
  fetchEpisodeSources,
  fetchRecentEpisodes,
};
