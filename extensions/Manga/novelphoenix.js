/**
 * StrawVerse Extension - NovelPhoenix Scraper
 * NovelPhoenix is an HTML prose source; chapters render as SVG pages.
 */
const axios = global.axios || require("axios");

const baseUrl = "https://novelphoenix.com";
const SVG_LINES_PER_PAGE = 42;
const SVG_LINE_CHARS = 72;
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
  return decodeEntities(
    String(html || "")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/p\s*>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
}

function collapseText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function meta(html, key) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)="${key}"[^>]+content="([^"]*)"|<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${key}"`,
    "i",
  );
  const m = re.exec(String(html));
  return m ? decodeEntities(m[1] || m[2] || "") : "";
}

function maxPage(html, re) {
  let max = 1;
  for (const m of String(html).matchAll(re)) {
    max = Math.max(max, Number(m[1] || 0));
  }
  return max;
}

// Cards are <li|div class="novel-item"> blocks: lazy covers put the real URL
// in data-src (src is a data: placeholder on listings, direct on search).
function parseNovelItems(html) {
  const src = String(html);
  const results = [];
  const seen = new Set();

  for (const part of src.split(/class="novel-item"/).slice(1)) {
    const seg = part.slice(0, 1500);
    const href = /href="\/novel\/([a-z0-9][a-z0-9-]*)"/i.exec(seg);
    if (!href || seen.has(href[1])) continue;

    const title = /class="novel-title[^"]*"[^>]*>([^<]+)</.exec(seg);
    const text = collapseText(stripTags(title ? title[1] : ""));
    if (!text) continue;

    let image = /data-src="([^"]+)"/.exec(seg);
    if (!image) image = /<img[^>]+src="([^"]+)"/.exec(seg);
    const raw = image ? image[1] : "";
    const cover = raw && !raw.startsWith("data:") ? raw : null;

    seen.add(href[1]);
    results.push({
      id: href[1],
      title: text,
      image: cover ? new URL(cover, baseUrl).href : null,
    });
  }

  return results;
}

async function latestManga(page = 1, filters = {}) {
  const currentPage = Math.max(1, Number(page || 1));
  const html = await get("/latest-release-novels", {
    params: currentPage > 1 ? { page: currentPage } : {},
  });
  const totalPages = maxPage(html, /[?&](?:amp;)?page=(\d+)/g);
  return {
    current_page: currentPage,
    currentPage,
    totalPages,
    hasNextPage: currentPage < totalPages,
    results: parseNovelItems(html),
  };
}

async function searchManga(query, page = 1, filters = {}) {
  const q = String(query || "").trim();
  if (!q) return latestManga(page, filters);

  const currentPage = Math.max(1, Number(page || 1));
  const html = await get("/search", {
    params:
      currentPage > 1 ? { keyword: q, page: currentPage } : { keyword: q },
  });
  const totalPages = maxPage(html, /[?&](?:amp;)?page=(\d+)/g);
  return {
    current_page: currentPage,
    currentPage,
    totalPages,
    hasNextPage: currentPage < totalPages,
    results: parseNovelItems(html),
  };
}

async function fetchMangaInfo(mangaId) {
  const html = await get(`/novel/${mangaId}`);

  const title = /<h1[^>]*class="[^"]*novel-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/.exec(
    html,
  );
  const author = /itemprop="author"[^>]*>([^<]+)</.exec(html);
  const status =
    /<strong class="[^"]*">([^<]+)<\/strong>\s*<small>Status<\/small>/.exec(
      html,
    );
  const genresBlock = /<h4>Genres<\/h4>\s*<ul>([\s\S]*?)<\/ul>/.exec(html);
  const genres = genresBlock
    ? [...genresBlock[1].matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) =>
        collapseText(m[1]),
      )
    : [];

  let description = "";
  const summaryAt = html.indexOf(">Summary</h4>");
  if (summaryAt >= 0) {
    description = [
      ...html.slice(summaryAt, summaryAt + 4000).matchAll(
        /<p[^>]*>([\s\S]*?)<\/p>/g,
      ),
    ]
      .map((m) => stripTags(m[1]))
      .filter(Boolean)
      .join("\n");
  }

  return {
    id: mangaId,
    title: title ? collapseText(stripTags(title[1])) : "",
    image: meta(html, "og:image") || null,
    description,
    genres,
    author: author ? collapseText(decodeEntities(author[1])) : "",
    altNames: "",
    type: "Novel",
    released: null,
    year: null,
    status: status ? collapseText(status[1]) : "Unknown",
  };
}

async function fetchChapters(mangaId) {
  const html = await get(`/novel/${mangaId}/chapters`);
  const re = new RegExp(
    `href="[^"]*?/novel/${mangaId}/chapter-(\\d+)"[^>]*>([\\s\\S]*?)<\\/a>`,
    "gi",
  );
  const seen = new Set();
  const Chapters = [];

  for (const m of html.matchAll(re)) {
    const number = Number(m[1]);
    if (seen.has(number)) continue;
    seen.add(number);
    const title = collapseText(stripTags(m[2]));
    Chapters.push({
      id: `${baseUrl}/novel/${mangaId}/chapter-${number}`,
      number,
      title: title || `Chapter ${number}`,
    });
  }

  return { TotalPages: 1, total: Chapters.length, Chapters };
}

// Balanced div walk: the reader container is followed by nav/footer markup
// whose <p> tags must not leak into the chapter text.
function divContainer(html, startIdx) {
  const open = html.indexOf(">", startIdx);
  if (open < 0) return "";
  const start = open + 1;
  const re = /<\/?div\b/gi;
  re.lastIndex = start;
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    depth += m[0][1] === "/" ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index);
  }
  return html.slice(start, start + 200000);
}

function wrapParagraph(text) {
  const words = collapseText(text).split(" ").filter(Boolean);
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
  const url = String(chapterId).startsWith("http")
    ? String(chapterId)
    : `${baseUrl}/novel/${chapterId}`;
  const html = await get(url);
  const at = html.indexOf('id="chapter-container"');
  if (at < 0) return [];

  const container = divContainer(html, at);
  const paragraphs = [...container.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => stripTags(m[1]))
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
  name: "novelphoenix",
  version: "1.0.0",
  baseUrl,
  headerRules: [
    {
      match: ["novelphoenix.com"],
      headers: { Referer: `${baseUrl}/` },
    },
  ],
  latestManga,
  searchManga,
  fetchMangaInfo,
  fetchChapters,
  fetchChapterPages,
};
