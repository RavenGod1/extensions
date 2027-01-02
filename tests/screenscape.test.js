const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const axios = {
  get: async () => ({ status: 200, data: "", headers: {} }),
};
global.axios = axios;

const provider = require(path.join(
  __dirname,
  "..",
  "extensions",
  "movies-tvshows",
  "screenscape.js",
));

const movie = (over = {}) => ({
  id: 603,
  title: "The Matrix",
  poster_path: "/m.jpg",
  release_date: "1999-03-31",
  genre_ids: [28, 878],
  media_type: "movie",
  adult: false,
  ...over,
});

const tv = (over = {}) => ({
  id: 1396,
  name: "Breaking Bad",
  poster_path: "/b.jpg",
  first_air_date: "2008-01-20",
  genre_ids: [18, 80],
  media_type: "tv",
  adult: false,
  ...over,
});

function mockList(movies, tvs, extra = {}) {
  axios.get = async (url) => {
    const u = String(url);
    if (u.includes("/api/movies/popular")) {
      return {
        status: 200,
        data: {
          page: 1,
          total_pages: 40,
          results: movies,
          ...extra.movies,
        },
      };
    }
    if (u.includes("/api/tv/popular")) {
      return {
        status: 200,
        data: { page: 1, total_pages: 60, results: tvs, ...extra.tv },
      };
    }
    throw new Error(`unexpected url ${u}`);
  };
}

test("fetchRecentEpisodes interleaves movies and TV and maps TMDB rows", async () => {
  mockList([movie(), movie({ id: 27205, title: "Inception" })], [tv()]);

  const r = await provider.fetchRecentEpisodes({});
  assert.equal(r.currentPage, 1);
  // the two feeds disagree on length; the shorter one caps pagination
  assert.equal(r.totalPages, 40);
  assert.equal(r.hasNextPage, true);
  assert.equal(r.results.length, 3);

  // interleaved, not movies-then-TV, so a type filter can't empty a page
  assert.deepEqual(
    r.results.map((x) => x.id),
    ["movie-603", "tv-1396", "movie-27205"],
  );

  const first = r.results[0];
  assert.equal(first.title, "The Matrix");
  assert.equal(first.image, "https://image.tmdb.org/t/p/w500/m.jpg");
  assert.equal(first.type, "Movie");
  // genre_ids must become the exact TMDB_GENRES labels the GUI offers
  assert.deepEqual(first.genres, ["Action", "Science Fiction"]);
  // a past release date is completed, never "ongoing"
  assert.equal(first.status, "Completed");

  const show = r.results[1];
  assert.equal(show.type, "TV");
  assert.deepEqual(show.genres, ["Drama", "Crime"]);
});

test("fetchRecentEpisodes applies the status/genre/format filters itself", async () => {
  mockList(
    [
      movie(),
      // distinct on every axis the three filters read, so each assertion
      // below can only pass if that one filter actually did the work
      movie({ id: 999, title: "Next Year", release_date: "2099-01-01", genre_ids: [35] }),
    ],
    [tv()],
  );

  const movies = await provider.fetchRecentEpisodes({ type: "Movie" });
  assert.deepEqual(
    movies.results.map((x) => x.type),
    ["Movie", "Movie"],
  );

  const action = await provider.fetchRecentEpisodes({ genre: "Action" });
  assert.deepEqual(
    action.results.map((x) => x.id),
    ["movie-603"],
  );

  const upcoming = await provider.fetchRecentEpisodes({ status: "upcoming" });
  assert.deepEqual(
    upcoming.results.map((x) => x.id),
    ["movie-999"],
  );
});

test("adult and non-title rows are dropped before mapping", async () => {
  mockList(
    [movie({ id: 1, adult: true }), movie({ id: 2, softcore: true })],
    [tv()],
  );

  const r = await provider.fetchRecentEpisodes({});
  assert.deepEqual(
    r.results.map((x) => x.id),
    ["tv-1396"],
  );
});

test("SearchAnime keeps only movie and TV hits", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("/api/search?q=batman"), `unexpected ${url}`);
    return {
      status: 200,
      data: {
        page: 2,
        total_pages: 13,
        results: [
          { media_type: "person", id: 404, name: "Christian Bale" },
          movie({ id: 155, title: "The Dark Knight" }),
          tv({ id: 1399, name: "Game of Thrones" }),
        ],
      },
    };
  };

  const r = await provider.SearchAnime("batman", { page: 2 });
  assert.equal(r.currentPage, 2);
  assert.equal(r.totalPages, 13);
  assert.equal(r.hasNextPage, true);
  assert.deepEqual(
    r.results.map((x) => x.id),
    ["movie-155", "tv-1399"],
  );
});

test("AnimeInfo reads the JSON-LD block out of the detail page", async () => {
  const ld = {
    "@type": "Movie",
    name: "The Matrix",
    description: "A hacker discovers the truth.",
    image: "https://image.tmdb.org/t/p/w500/m.jpg",
    datePublished: "1999-03-31",
    genre: ["Action", "Science Fiction"],
    aggregateRating: { ratingValue: 8.7 },
  };
  axios.get = async (url, config) => {
    assert.equal(url, "https://screenscape.me/movie/603");
    // detail must be fetched as a document, not as an API call
    assert.equal(config.headers["Sec-Fetch-Dest"], "document");
    return {
      status: 200,
      data: `<!doctype html><html><head>
        <script type="application/ld+json">{"@context":"https://schema.org"}</script>
        <script type="application/ld+json">${JSON.stringify(ld)}</script>
      </head><body></body></html>`,
    };
  };

  const info = await provider.AnimeInfo("movie-603");
  assert.equal(info.title, "The Matrix");
  assert.equal(info.type, "Movie");
  assert.equal(info.year, 1999);
  assert.equal(info.status, "Completed");
  assert.equal(info.score, 8.7);
  assert.deepEqual(info.genres, ["Action", "Science Fiction"]);
  assert.equal(info.description, "A hacker discovers the truth.");
});

test("a movie plays as its own single episode and offers no sources", async () => {
  axios.get = async () => ({
    status: 200,
    data: `<!doctype html><html><head>
      <script type="application/ld+json">${JSON.stringify({
        "@type": "Movie",
        name: "The Matrix",
        datePublished: "1999-03-31",
      })}</script></head><body></body></html>`,
  });

  const ep = await provider.fetchEpisode("movie-603");
  assert.equal(ep.total, 1);
  assert.equal(ep.episodes.length, 1);
  assert.equal(ep.episodes[0].number, 1);
  assert.equal(ep.episodes[0].title, "The Matrix");

  // metadata-only by design: the stream endpoint is auth-gated
  const src = await provider.fetchEpisodeSources(ep.episodes[0].id, "sub");
  assert.deepEqual(src.sources, []);
});

test("ids are namespaced and garbage is rejected", async () => {
  await assert.rejects(() => provider.AnimeInfo("603"), /unknown id/);
  await assert.rejects(() => provider.AnimeInfo("movie-abc"), /unknown id/);

  const empty = await provider.SearchAnime("   ");
  assert.deepEqual(empty.results, []);
});
