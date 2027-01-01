/**
 * StrawVerse Extension - NovelArchive Scraper
 * NovelArchive is a JSON API source; prose chapters render as SVG pages.
 * novelarchive.cc is a byte-identical mirror (route-level verified).
 */
const axios = global.axios || require("axios");

const baseUrl = "https://novelarchive.st";
const mirrorUrl = "https://novelarchive.cc";
const SVG_LINES_PER_PAGE = 42;
const SVG_LINE_CHARS = 72;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
// A bare User-Agent gets a Cloudflare 403 from both hosts; the full
// navigation header set is what their WAF actually checks.
const BROWSER_HEADERS = {
  "User-Agent": UA,
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
  "Upgrade-Insecure-Requests": "1",
};

// Primary first; the mirror is only tried after the primary throws (reanime pattern).
async function siteGet(path, cfg = {}) {
  let lastErr;
  for (const host of [baseUrl, mirrorUrl]) {
    try {
      const res = await axios.get(`${host}${path}`, {
        headers: { ...BROWSER_HEADERS, Referer: `${host}/` },
        ...cfg,
      });
      return { data: res.data, host };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function coverUrl(host, cover) {
  if (!cover) return null;
  return /^https?:/.test(cover) ? cover : `${host}${cover}`;
}

function toResults(host, novels) {
  return (novels || []).map((n) => ({
    id: n.id,
    title: String(n.title || "").trim(),
    image: coverUrl(host, n.cover_url || n.image_url || n.novel_image),
  }));
}

async function latestManga(page = 1, filters = {}) {
  // /api/novels/recent serves a fixed 10-item feed with no pagination.
  const { data, host } = await siteGet("/api/novels/recent");
  return {
    current_page: 1,
    currentPage: 1,
    totalPages: 1,
    hasNextPage: false,
    results: toResults(host, data.novels),
  };
}

async function searchManga(query, page = 1, filters = {}) {
  const q = String(query || "").trim();
  if (!q) return latestManga(page, filters);

  const { data, host } = await siteGet("/api/novels", {
    params: { search: q, fuzzy: 1, per_page: 24, page },
  });
  const p = data.pagination || {};
  return {
    current_page: p.page || page,
    currentPage: p.page || page,
    totalPages: p.total_pages || 1,
    hasNextPage: !!p.has_next,
    results: toResults(host, data.novels),
  };
}

async function fetchMangaInfo(mangaId) {
  const { data, host } = await siteGet(
    `/api/novels/${encodeURIComponent(mangaId)}`,
  );
  const n = data.novel || data;
  const year = n.created_at ? Number(String(n.created_at).slice(0, 4)) : null;
  const status = n.release_status
    ? String(n.release_status).replace(/^./, (c) => c.toUpperCase())
    : "Unknown";

  return {
    id: n.id || mangaId,
    title: String(n.title || "").trim(),
    image: coverUrl(host, n.cover_url || n.image_url || n.novel_image),
    description: String(n.description || "")
      .replace(/^\s*Summary:\s*/i, "")
      .trim(),
    genres: String(n.genres || "")
      .split(",")
      .map((genre) => genre.trim())
      .filter(Boolean),
    author: String(n.author || "").trim(),
    altNames: Array.isArray(n.associated_names)
      ? n.associated_names.join(", ")
      : "",
    type: "Novel",
    released: year,
    year,
    status,
  };
}

async function fetchChapters(mangaId) {
  // The chapter list lives in the detail response (chapter_names[]); every
  // separate /chapters-list endpoint 404s.
  const { data } = await siteGet(`/api/novels/${encodeURIComponent(mangaId)}`);
  const names = (data.novel || data).chapter_names || [];
  const Chapters = names.map((title, index) => ({
    id: `${mangaId}::${index + 1}`,
    number: index + 1,
    title: String(title || `Chapter ${index + 1}`).trim(),
  }));
  return { TotalPages: 1, total: Chapters.length, Chapters };
}

function wrapParagraph(text) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ");
  const lines = [];
  let line = "";

  for (const word of words) {
    if (!line) {
      line = word;
    } else if (`${line} ${word}`.length <= SVG_LINE_CHARS) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }

    while (line.length > SVG_LINE_CHARS) {
      lines.push(line.slice(0, SVG_LINE_CHARS));
      line = line.slice(SVG_LINE_CHARS);
    }
  }

  if (line) lines.push(line);
  return lines;
}

function escapeXml(text) {
  return String(text || "")
    .replace(/&/g, "&#38;")
    .replace(/</g, "&#60;")
    .replace(/>/g, "&#62;")
    .replace(/"/g, "&#34;")
    .replace(/'/g, "&#39;");
}

function renderSvgPage(lines) {
  const height = Math.max(120, 64 + lines.length * 30 + 40);
  const spans = lines
    .map(
      (line, index) =>
        `<text x="56" y="${64 + index * 30}" fill="#111827" font-family="Arial, sans-serif" font-size="20">${escapeXml(
          line,
        )}</text>`,
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${height}" viewBox="0 0 900 ${height}"><rect width="900" height="${height}" fill="#ffffff"/>${spans}</svg>`;
}

async function fetchChapterPages(chapterId) {
  const [id, number] = String(chapterId).split("::");
  const { data } = await siteGet(
    `/api/novels/${encodeURIComponent(id)}/chapters/${encodeURIComponent(number)}`,
  );
  const text = String((data.chapter || {}).content || "");
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const lines = [];
  for (const paragraph of paragraphs) {
    if (lines.length) lines.push("");
    lines.push(...wrapParagraph(paragraph));
  }

  const pages = [];
  for (let offset = 0; offset < lines.length; offset += SVG_LINES_PER_PAGE) {
    const pageLines = lines.slice(offset, offset + SVG_LINES_PER_PAGE);
    const svg = renderSvgPage(pageLines);
    pages.push({
      page: pages.length + 1,
      img: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString(
        "base64",
      )}`,
    });
  }

  return pages;
}

module.exports = {
  name: "novelarchive",
  version: "1.0.0",
  baseUrl,
  headerRules: [
    {
      match: ["novelarchive.st", "novelarchive.cc"],
      headers: { Referer: `${baseUrl}/` },
    },
  ],
  latestManga,
  searchManga,
  fetchMangaInfo,
  fetchChapters,
  fetchChapterPages,
};
