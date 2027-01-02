/**
 * StrawVerse Extension - MangaDoom Scraper
 * MangaDoom is an HTML manga source; chapter pages come from the all-pages
 * view in one request (the single-page view serves one image per request).
 */
const axios = global.axios || require("axios");

const baseUrl = "https://manga-doom.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function get(path, cfg = {}) {
  const url = /^https?:/.test(path) ? path : `${baseUrl}${path}`;
  const { data } = await axios.get(url, {
    headers: { "User-Agent": UA, Referer: `${baseUrl}/` },
    ...cfg,
  });
  return String(data);
}

function decodeEntities(text) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(text || "").replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
    (entity, code) => {
      const lower = code.toLowerCase();
      if (lower.startsWith("#x")) {
        const value = parseInt(lower.slice(2), 16);
        return Number.isFinite(value) ? String.fromCodePoint(value) : entity;
      }
      if (lower.startsWith("#")) {
        const value = parseInt(lower.slice(1), 10);
        return Number.isFinite(value) ? String.fromCodePoint(value) : entity;
      }
      return named[lower] ?? entity;
    },
  );
}

function stripTags(html) {
  return decodeEntities(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function meta(html, key) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)="${key}"[^>]+content="([^"]*)"|<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${key}"`,
    "i",
  );
  const m = re.exec(String(html));
  return m ? decodeEntities(m[1] || m[2] || "") : "";
}

// The page CDN (9giiu0g54k8c.redirectto.cc) answers 403 to any request without
// `Referer: https://manga-doom.com/`. The app only attaches headerRules on
// requests that go through its /api/image proxy, so a raw <img src> 403s first
// and only then self-heals via LazyMangaPage's onError retry (MangaReader.jsx:90)
// — one failed request plus an error flash per page, re-paid on every remount of
// the virtualized list. Returning the proxied URL up front skips that; the GUI
// already emits this same relative form itself.
function viaAppProxy(img) {
  return /^https?:\/\//i.test(img)
    ? `/api/image?url=${encodeURIComponent(img)}`
    : img;
}

function slugFrom(href) {
  try {
    const segs = new URL(href, baseUrl).pathname.split("/").filter(Boolean);
    return segs[0] || "";
  } catch (_) {
    return "";
  }
}

function maxPage(html, re) {
  let max = 1;
  for (const m of String(html).matchAll(re)) {
    max = Math.max(max, Number(m[1] || 0));
  }
  return max;
}

async function latestManga(page = 1, filters = {}) {
  const currentPage = Math.max(1, Number(page || 1));
  const html = await get(
    currentPage > 1 ? `/latest-chapters/${currentPage}` : "/latest-chapters",
  );
  const results = [];
  const seen = new Set();
  const re =
    /<div class="manga-cover">\s*<a href="([^"]+)"[^>]*>\s*<img src="([^"]+)" alt="([^"]*)"/g;

  for (const m of html.matchAll(re)) {
    const id = slugFrom(m[1]);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    results.push({
      id,
      title: decodeEntities(m[3]).trim(),
      image: m[2] || null,
    });
  }

  const totalPages = maxPage(html, /latest-chapters\/(\d+)/g);
  return {
    current_page: currentPage,
    currentPage,
    totalPages,
    hasNextPage: currentPage < totalPages,
    results,
  };
}

async function searchManga(query, page = 1, filters = {}) {
  const q = String(query || "").trim();
  if (!q) return latestManga(page, filters);

  const currentPage = Math.max(1, Number(page || 1));
  const html = await get("/advanced-search", {
    params: { term: q, page: currentPage },
  });

  const results = [];
  const seen = new Set();
  for (const m of html.matchAll(
    /<dt class="manga-title">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g,
  )) {
    const id = slugFrom(m[1]);
    if (!id || seen.has(id)) continue;
    // The cover sits in the col-md-4 sibling before each title cell.
    const before = html.slice(Math.max(0, m.index - 800), m.index);
    const img = [...before.matchAll(/<img src="([^"]+)"/g)].pop();
    seen.add(id);
    results.push({
      id,
      title: stripTags(m[2]),
      image: img ? img[1] : null,
    });
  }

  const totalPages = maxPage(html, /[?&](?:amp;)?page=(\d+)/g);
  return {
    current_page: currentPage,
    currentPage,
    totalPages,
    hasNextPage: currentPage < totalPages,
    results,
  };
}

async function fetchMangaInfo(mangaId) {
  const html = await get(`/${mangaId}`);

  // Title is the first widget-heading inside the manga-info block (the
  // chapter list has its own "Chapter list" heading later on the page).
  const infoAt = html.indexOf("manga-info");
  const scope = infoAt >= 0 ? html.slice(infoAt) : html;
  const title = /<h5 class="widget-heading">([^<]+)<\/h5>/.exec(scope);

  const pairs = {};
  for (const m of html.matchAll(
    /<dt>\s*([^<:]+?):?\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g,
  )) {
    const key = m[1].trim();
    if (!(key in pairs)) pairs[key] = m[2];
  }

  const catMatch = /<dt>Categories:<\/dt>\s*<dd>([\s\S]*?)<\/dd>/.exec(html);
  const genres = catMatch
    ? [...catMatch[1].matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) =>
        stripTags(m[1]),
      )
    : [];

  const rawStatus = pairs["Status"] ? stripTags(pairs["Status"]) : "";

  return {
    id: mangaId,
    title: title ? decodeEntities(title[1]).trim() : "",
    image: meta(html, "og:image") || null,
    description: meta(html, "og:description"),
    genres,
    author: pairs["Author"] ? stripTags(pairs["Author"]) : "",
    altNames: pairs["Alternative Name"]
      ? stripTags(pairs["Alternative Name"])
      : "",
    type: pairs["Type"] ? stripTags(pairs["Type"]) : "",
    released: null,
    year: null,
    status: rawStatus && rawStatus !== "-" ? rawStatus : "Unknown",
  };
}

async function fetchChapters(mangaId) {
  const html = await get(`/${mangaId}`);
  const start = html.indexOf('id="chapter_list"');
  if (start < 0) return { TotalPages: 0, total: 0, Chapters: [] };

  const ulEnd = html.indexOf("</ul>", start);
  const seg = html.slice(start, ulEnd > start ? ulEnd : start + 800000);
  const Chapters = [];
  const seen = new Set();

  for (const m of seg.matchAll(
    /<li>\s*<a href="([^"]+)"[^>]*>\s*<span class="val">([^<]+)<\/span>/g,
  )) {
    const number = Number((m[1].match(/(\d+)\/?$/) || [])[1]);
    if (!number || seen.has(number)) continue;
    seen.add(number);
    Chapters.push({
      id: m[1],
      number,
      title: stripTags(m[2]) || `Chapter ${number}`,
    });
  }

  return { TotalPages: 1, total: Chapters.length, Chapters };
}

async function fetchChapterPages(chapterId) {
  const base = String(chapterId).startsWith("http")
    ? String(chapterId)
    : `${baseUrl}/${chapterId}`;
  const url = base.replace(/\/$/, "").endsWith("/all-pages")
    ? base
    : `${base.replace(/\/$/, "")}/all-pages`;
  const html = await get(url);

  const pages = [];
  for (const m of html.matchAll(
    /<img[^>]+src="([^"]+\/chapters\/\d+\/\d+\.(?:jpg|jpeg|png|webp))"/g,
  )) {
    pages.push({ page: pages.length + 1, img: viaAppProxy(m[1]) });
  }
  return pages;
}

module.exports = {
  name: "mangadoom",
  version: "1.0.0",
  baseUrl,
  headerRules: [
    {
      match: ["manga-doom.com", "redirectto.cc"],
      headers: { Referer: `${baseUrl}/` },
    },
  ],
  latestManga,
  searchManga,
  fetchMangaInfo,
  fetchChapters,
  fetchChapterPages,
};
