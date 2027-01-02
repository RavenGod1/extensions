const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const axios = {
  get: async () => ({ data: "" }),
  post: async () => ({ data: {} }),
};
global.axios = axios;

const provider = require(path.join(
  __dirname,
  "..",
  "extensions",
  "Anime",
  "anixo.js",
));

// Same constants as decryptMegaplayEnc, so the fixture round-trips offline.
function encPayload(obj) {
  const key = Buffer.alloc(32);
  Buffer.from("i?LMTAx0Q6,:}50U", "utf8").copy(key, 0, 0, 16);
  const iv = Buffer.alloc(16);
  Buffer.from("W0;27ToaUpl_P%'c", "utf8").copy(iv, 0, 0, 16);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  return Buffer.concat([
    cipher.update(JSON.stringify(obj), "utf8"),
    cipher.final(),
  ]).toString("base64");
}

function gqlPage(media, pageInfo) {
  return {
    data: {
      data: {
        Page: { pageInfo: pageInfo || { currentPage: 1, hasNextPage: false, total: media.length }, media },
      },
    },
  };
}

const mediaRow = (over = {}) => ({
  id: 16498,
  idMal: 16498,
  status: "FINISHED",
  format: "TV",
  season: "SPRING",
  seasonYear: 2013,
  episodes: 25,
  averageScore: 85,
  popularity: 1081173,
  title: { romaji: "Shingeki no Kyojin", english: "Attack on Titan", native: "進撃の巨人" },
  coverImage: { extraLarge: "https://example.test/xl.jpg", large: "https://example.test/l.jpg" },
  ...over,
});

test("catalogue rows come back with AniList ids and AniList titles", async () => {
  axios.post = async (url, body) => {
    assert.ok(String(url).includes("graphql.anilist.co"));
    assert.equal(body.variables.search, "attack on titan");
    return gqlPage([mediaRow()]);
  };
  const result = await provider.SearchAnime("attack on titan");
  assert.equal(result.results.length, 1);
  assert.deepEqual(result.results[0], {
    id: "16498",
    title: "Attack on Titan",
    image: "https://example.test/xl.jpg",
  });
  assert.equal(result.hasNextPage, false);
  assert.equal(result.totalPages, 1);
});

test("catalogue filters use the GraphQL status/format/sort vocabulary", async () => {
  let seen = null;
  axios.post = async (url, body) => {
    seen = body.variables;
    return gqlPage([mediaRow()], { currentPage: 1, hasNextPage: true, total: 1400 });
  };

  const ongoing = await provider.fetchRecentEpisodes({ status: "currently-airing" });
  assert.equal(seen.status, "RELEASING");
  assert.deepEqual(seen.sort, ["UPDATED_AT"]);
  assert.equal(ongoing.hasNextPage, true);
  assert.equal(ongoing.totalPages, 70);

  await provider.fetchRecentEpisodes({ type: "Movie" });
  assert.equal(seen.format, "MOVIE");

  await provider.fetchRecentEpisodes({ sort: "score" });
  assert.deepEqual(seen.sort, ["SCORE"]);

  await provider.fetchRecentEpisodes({ genre: "Action" });
  assert.equal(seen.genre, "Action");
});

test("sources decrypt the megaplay enc blob and report the HLS resolution", async () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2300316,RESOLUTION=1920x1080,FRAME-RATE=23.974
index-f1-v1-a1.m3u8`;
  axios.get = async (url) => {
    const target = String(url);
    if (target.includes("/stream/ani/")) {
      // dub track is missing on this title -> <title>Error, no data-id
      if (target.endsWith("/dub")) return { data: "<html><title>Error - MegaPlay</title></html>" };
      return { data: '<html><title>File 36088 - MegaPlay</title><div data-id="36088"></div></html>' };
    }
    if (target.includes("/stream/getSources")) {
      return {
        data: {
          tracks: [
            { file: "https://subs.test/en.vtt", label: "English", kind: "captions" },
            { file: "https://subs.test/thumbs.vtt", kind: "thumbnails" },
          ],
          intro: { start: 138, end: 215 },
          outro: { start: 1452, end: 1542 },
          server: 4,
          enc: encPayload({ file: "https://cdn.test/anime/x/master.m3u8" }),
        },
      };
    }
    if (target.includes("cdn.test")) return { data: master };
    throw new Error(`Unexpected URL: ${target}`);
  };

  // sub requested, sub track answers first
  const result = await provider.fetchEpisodeSources("16498:1", "sub");
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].url, "https://cdn.test/anime/x/master.m3u8");
  assert.equal(result.sources[0].quality, "1080p");
  assert.equal(result.sources[0].name, "MegaPlay");
  assert.equal(result.sources[0].type, "sub");
  assert.equal(result.sources[0].isM3U8, true);
  assert.deepEqual(result.sources[0].headers, { Referer: "https://megaplay.buzz/" });
  assert.equal(result.subtitles.length, 1);
  assert.equal(result.subtitles[0].lang, "English");
});

test("a dub request falls back to sub when the dub track is missing", async () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=854x480
index-480.m3u8`;
  axios.get = async (url) => {
    const target = String(url);
    if (target.includes("/stream/ani/")) {
      if (target.endsWith("/dub")) return { data: "<html><title>Error - MegaPlay</title></html>" };
      return { data: '<div data-id="36088"></div>' };
    }
    if (target.includes("/stream/getSources")) {
      return { data: { tracks: [], enc: encPayload({ file: "https://cdn.test/480/master.m3u8" }) } };
    }
    if (target.includes("cdn.test")) return { data: master };
    throw new Error(`Unexpected URL: ${target}`);
  };

  const result = await provider.fetchEpisodeSources("16498:1", "dub");
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].type, "sub");
  assert.equal(result.sources[0].quality, "480p");
  assert.equal(result.sources[0].isDub, false);
});

test("200 + empty episode maps fall through to tmdb and log why (unmapped entries)", async () => {
  // The shape unmapped AniList entries (TVCM/MUSIC/TV_SHORT/ONA) return:
  // HTTP 200 with episodes:{} — both upstreams, so the list stays empty.
  const seen = [];
  axios.get = async (url) => {
    const target = String(url);
    seen.push(target);
    if (target.includes("api.ani.zip")) return { data: { episodes: {}, mappings: {} } };
    if (target.includes("/api/tmdb/episodes/")) return { data: { episodes: {} } };
    throw new Error(`Unexpected URL: ${target}`);
  };
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.join(" "));
  try {
    const result = await provider.fetchEpisode("183827");
    assert.equal(result.episodes.length, 0);
    assert.equal(result.total, 0);
  } finally {
    console.error = origError;
  }
  assert.equal(seen.length, 2, "ani.zip empty must fall through to the tmdb endpoint");
  assert.equal(logged.length, 1);
  assert.ok(logged[0].includes("183827"));
});

test("episode lists map ani.zip rows in numeric order", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("api.ani.zip/mappings?anilist_id=16498"));
    return {
      data: {
        episodeCount: 2,
        episodes: {
          "2": { episodeNumber: 2, title: { en: "That Day", ja: "あの日" }, runtime: 24 },
          "1": { episodeNumber: 1, title: { en: "To You, 2000 Years Ago" } },
        },
      },
    };
  };
  const result = await provider.fetchEpisode("16498");
  assert.equal(result.total, 2);
  assert.deepEqual(
    result.episodes.map((e) => [e.id, e.number, e.title, e.duration]),
    [
      ["16498:1", 1, "To You, 2000 Years Ago", null],
      ["16498:2", 2, "That Day", 24],
    ],
  );
});
