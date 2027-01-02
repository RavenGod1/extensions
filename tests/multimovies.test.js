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
  "multimovies.js",
));

const BROWSER_UA = /Mozilla\/5\.0 \(Windows NT 10\.0/;

// The site's save button carries the whole row in one HTML-entity-escaped
// attribute; that blob is where title/type/year come from.
const card = ({ slug, kind = "movie", title, year, rating, tmdbId }) => `
  <article class="poster-card">
    <a class="poster-art" href="/${kind}/${slug}" aria-label="${title}">
      <img src="https://image.tmdb.org/t/p/w500/p.jpg">
      <span class="poster-rating">&#9733; ${rating}</span>
    </a>
    <div class="poster-caption">
      <a href="/${kind}/${slug}">${title}</a>
      <button type="button" class="card-save" data-save-title="{&quot;titleId&quot;:${tmdbId},&quot;title&quot;:&quot;${title}&quot;,&quot;type&quot;:&quot;${kind}&quot;,&quot;year&quot;:${year}}"></button>
    </div>
  </article>`;

const catalogHtml = (cards, pager = "") =>
  `<!doctype html><html><body>${cards.join("")}${pager}</body></html>`;

test("fetchRecentEpisodes maps cards, reads pager depth, keeps both types", async () => {
  let requested = "";
  axios.get = async (url) => {
    requested = String(url);
    return {
      status: 200,
      data: catalogHtml(
        [
          card({ slug: "the-matrix", title: "The Matrix", year: 1999, rating: 8.2, tmdbId: 603 }),
          card({ slug: "breaking-bad", kind: "series", title: "Breaking Bad", year: 2008, rating: 9.1, tmdbId: 1396 }),
        ],
        `<div class="pager">
           <a href="/catalog?sort=latest&page=1">1</a>
           <a href="/catalog?sort=latest&page=2">2</a>
           <a href="/catalog?sort=latest&page=362">362</a>
         </div>`,
      ),
    };
  };

  const r = await provider.fetchRecentEpisodes({ page: 1 });
  assert.ok(requested.includes("/catalog?sort=latest&page=1"), requested);
  assert.equal(r.currentPage, 1);
  // the highest page the pager offers is the feed's true depth
  assert.equal(r.totalPages, 362);
  assert.equal(r.hasNextPage, true);
  assert.equal(r.results.length, 2);

  const movie = r.results[0];
  assert.equal(movie.id, "movie-the-matrix");
  assert.equal(movie.title, "The Matrix");
  assert.equal(movie.type, "Movie");
  assert.equal(movie.score, 8.2);
  assert.equal(movie.status, "Completed");
  assert.equal(movie.image, "https://image.tmdb.org/t/p/w500/p.jpg");

  // /series/ is the route segment, so a TV row must not claim type Movie
  const show = r.results[1];
  assert.equal(show.id, "tv-breaking-bad");
  assert.equal(show.type, "TV");
});

test("type and genre filters reach the query string", async () => {
  const seen = [];
  axios.get = async (url) => {
    seen.push(String(url));
    return { status: 200, data: catalogHtml([card({ slug: "x", title: "X", year: 2000, rating: 5, tmdbId: 1 })]) };
  };

  await provider.fetchRecentEpisodes({ type: "Movie" });
  await provider.fetchRecentEpisodes({ type: "TV" });
  await provider.fetchRecentEpisodes({ genre: "Action" });
  // a genre the site has no route for must not be sent as a 404-ing slug
  await provider.fetchRecentEpisodes({ genre: "Drama" });

  assert.ok(seen[0].includes("type=movie"), seen[0]);
  assert.ok(seen[1].includes("type=tv"), seen[1]);
  assert.ok(seen[2].includes("genre=action"), seen[2]);
  assert.ok(!seen[3].includes("genre="), seen[3]);
});

test("a genre row is labelled so the GUI's own client-side pass agrees", async () => {
  axios.get = async () => ({
    status: 200,
    data: catalogHtml([card({ slug: "x", title: "X", year: 2000, rating: 5, tmdbId: 1 })]),
  });

  const r = await provider.fetchRecentEpisodes({ genre: "Action" });
  assert.deepEqual(r.results[0].genres, ["Action"]);
});

test("SearchAnime maps both kinds and is single-page by design", async () => {
  axios.get = async (url, config) => {
    assert.ok(String(url).includes("/api/search?q=batman"), `unexpected ${url}`);
    // the site expects an API-shaped request, not a document navigation
    assert.equal(config.headers["Sec-Fetch-Dest"], "empty");
    return {
      status: 200,
      data: JSON.stringify({
        movies: [
          { id: 155, title: "The Dark Knight", type: "movie", year: 2008, rating: 8.5, poster: "a.jpg", url: "/movie/the-dark-knight-155" },
        ],
        tv_shows: [
          { id: 1399, title: "Game of Thrones", type: "tv", year: 2011, rating: 8.4, poster: "b.jpg", url: "/series/game-of-thrones-1399" },
        ],
        results: [],
        total: 2,
      }),
    };
  };

  const r = await provider.SearchAnime("batman");
  assert.equal(r.hasNextPage, false);
  assert.equal(r.totalPages, 1);
  assert.deepEqual(
    r.results.map((x) => x.id),
    ["movie-the-dark-knight-155", "tv-game-of-thrones-1399"],
  );
  assert.deepEqual(
    r.results.map((x) => x.type),
    ["Movie", "TV"],
  );
});

test("an empty query returns empty without a network call", async () => {
  axios.get = async () => {
    throw new Error("must not fetch");
  };
  const r = await provider.SearchAnime("   ");
  assert.deepEqual(r.results, []);
  assert.equal(r.hasNextPage, false);
});

test("AnimeInfo reads the Movie JSON-LD block", async () => {
  const ld = {
    "@type": "Movie",
    name: "The Matrix",
    description: "A hacker discovers the truth.",
    image: "https://image.tmdb.org/t/p/w1280/m.jpg",
    datePublished: "1999-03-31",
    genre: ["Action", "Science Fiction"],
    aggregateRating: { ratingValue: 8.7 },
  };
  axios.get = async (url, config) => {
    assert.equal(url, "https://m1.multimovies.living/movie/the-matrix-603");
    assert.equal(config.headers["Sec-Fetch-Dest"], "document");
    return {
      status: 200,
      data: `<!doctype html><html><head>
        <script type="application/ld+json">{"@context":"https://schema.org"}</script>
        <script type="application/ld+json">${JSON.stringify(ld)}</script>
      </head><body></body></html>`,
    };
  };

  const info = await provider.AnimeInfo("movie-the-matrix-603");
  assert.equal(info.title, "The Matrix");
  assert.equal(info.type, "Movie");
  assert.equal(info.year, 1999);
  assert.equal(info.status, "Completed");
  assert.equal(info.score, 8.7);
  assert.deepEqual(info.genres, ["Action", "Science Fiction"]);
  assert.equal(info.description, "A hacker discovers the truth.");
});

test("AnimeInfo reads TVSeries and treats a future air date as Upcoming", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("/series/breaking-bad-1396"));
    return {
      status: 200,
      data: `<script type="application/ld+json">${JSON.stringify({
        "@type": "TVSeries",
        name: "Breaking Bad",
        datePublished: "2099-01-20",
        genre: "Drama, Crime",
      })}</script>`,
    };
  };

  const info = await provider.AnimeInfo("tv-breaking-bad-1396");
  assert.equal(info.type, "TV");
  assert.equal(info.status, "Upcoming");
  // a comma string must split into the labels the GUI filters on
  assert.deepEqual(info.genres, ["Drama", "Crime"]);
});

test("a malformed JSON-LD block does not hide the valid one after it", async () => {
  axios.get = async () => ({
    status: 200,
    data: `<script type="application/ld+json">{"@type":"Movie", broken</script>
           <script type="application/ld+json">${JSON.stringify({
             "@type": "Movie",
             name: "House",
             datePublished: "1985-11-08",
           })}</script>`,
  });

  const info = await provider.AnimeInfo("movie-house-1985");
  assert.equal(info.title, "House");
});

test("a movie plays as its own single episode", async () => {
  axios.get = async () => ({
    status: 200,
    data: `<script type="application/ld+json">${JSON.stringify({
      "@type": "Movie",
      name: "The Matrix",
      datePublished: "1999-03-31",
    })}</script>`,
  });

  const ep = await provider.fetchEpisode("movie-the-matrix-603");
  assert.equal(ep.total, 1);
  assert.equal(ep.episodes.length, 1);
  assert.equal(ep.episodes[0].number, 1);
  assert.equal(ep.episodes[0].title, "The Matrix");
});

test("TV episode titles come from the name anchor, not nav or thumb junk", async () => {
  // Every one of these anchors shares an href with the real name link; taking
  // the first match yields "Next S1 · E2" or "E1 26m" instead of the title.
  axios.get = async () => ({
    status: 200,
    data: `<html><body>
      <div class="ep-navigator-bar">
        <a href="/series/breaking-bad-1396/season/1/episode/2" class="ep-nav-btn ep-nav-next">
          <span class="ep-nav-label">Next</span><span class="ep-nav-code">S1 · E2</span>
        </a>
      </div>
      <a href="/series/breaking-bad-1396/season/1/episode/1" class="cinejoy-ep-thumb-link">
        <div class="cinejoy-ep-thumb-box"><img src="x.jpg"></div>E1 47m
      </a>
      <a href="/series/breaking-bad-1396/season/1/episode/1" class="cinejoy-ep-name" title="Pilot"> Pilot </a>
      <a href="/series/breaking-bad-1396/season/1/episode/2" class="cinejoy-ep-thumb-link">E2 48m</a>
      <a href="/series/breaking-bad-1396/season/1/episode/2" class="cinejoy-ep-name" title="Cat's in the Bag..."> Cat's in the Bag... </a>
      <a href="/series/breaking-bad-1396/season/2/episode/1" class="cinejoy-ep-name" title="Seven Thirty-Seven"> Seven Thirty-Seven </a>
    </body></html>`,
  });

  const ep = await provider.fetchEpisode("tv-breaking-bad-1396");
  assert.equal(ep.episodes.length, 3);
  assert.deepEqual(
    ep.episodes.map((x) => `${x.season}x${x.number} ${x.title}`),
    [
      "1x1 Pilot",
      "1x2 Cat's in the Bag...",
      "2x1 Seven Thirty-Seven",
    ],
  );
  // sorted by season then number, not by document order
  assert.equal(ep.episodes[2].id, "tv-breaking-bad-1396#s2e1");
});

test("movie sources extract every real m3u8 and skip empty payloads", async () => {
  axios.get = async (url) => {
    const u = String(url);
    if (u.includes("/movie/")) {
      return {
        status: 200,
        data: `<html><body>
          <div data-embed-src="https://rozgarlelo.modiplay.xyz/embed/tmdb/movie?id=603"></div>
          <div data-embed-url="https://embed.vidrift.net/embed/tmdb/movie?id=603"></div>
        </body></html>`,
      };
    }
    if (u.includes("embed.vidrift.net")) {
      return {
        status: 200,
        data: `<script>
          var p = {"bigbangUrl":"https://cdn.example/p/abc/index.m3u8?cdn=s4",
                  "bigbangFallback":"https://cdn.example/p/abc/index.m3u8?cdn=b",
                  "orionStreams":[{"url":"https://cdn.example/o/xyz/master.m3u8","type":"hls"}],
                  "orionStreams2":null};
        </script>`,
      };
    }
    throw new Error(`unexpected url ${u}`);
  };

  const src = await provider.fetchEpisodeSources("movie-the-matrix-603#1");
  assert.equal(src.sources.length, 3);
  assert.deepEqual(
    src.sources.map((s) => s.url),
    [
      "https://cdn.example/p/abc/index.m3u8?cdn=s4",
      "https://cdn.example/p/abc/index.m3u8?cdn=b",
      "https://cdn.example/o/xyz/master.m3u8",
    ],
  );
  for (const s of src.sources) {
    assert.equal(s.isM3U8, true);
    assert.equal(s.server, "vidrift");
    // the manifest is read as a document from the embed origin
    assert.equal(s.headers.Referer, "https://embed.vidrift.net/");
    assert.match(s.headers["User-Agent"], BROWSER_UA);
  }
});

test("an absent bigbangUrl (the TV state) yields no sources rather than junk", async () => {
  axios.get = async (url) => {
    const u = String(url);
    if (u.includes("/series/")) {
      return {
        status: 200,
        data: `<div data-embed-url="https://embed.vidrift.net/embed/tv/1396/1/1"></div>`,
      };
    }
    if (u.includes("embed.vidrift.net")) {
      // the site ships the key with an empty value on TV today
      return { status: 200, data: `<script>var p={"bigbangUrl":"","orionStreams":null};</script>` };
    }
    throw new Error(`unexpected url ${u}`);
  };

  const src = await provider.fetchEpisodeSources("tv-breaking-bad-1396#s1e1");
  assert.deepEqual(src.sources, []);
});

test("a non-200 embed is reported as no sources, not as a thrown error", async () => {
  axios.get = async (url) => {
    const u = String(url);
    if (u.includes("/movie/")) {
      return { status: 200, data: `<div data-embed-url="https://embed.vidrift.net/embed/tmdb/movie?id=603"></div>` };
    }
    return { status: 403, data: "Attention Required!" };
  };

  const src = await provider.fetchEpisodeSources("movie-the-matrix-603#1");
  assert.deepEqual(src.sources, []);
});

test("the queue's -sub/-dub track suffix never reaches the slug or the episode", async () => {
  // queue.js:1069 appends it and the Movies path does not strip it, so the
  // extension is the last place it can be removed.
  const seen = [];
  axios.get = async (url) => {
    seen.push(String(url));
    if (String(url).includes("/series/")) {
      return {
        status: 200,
        data: `<a href="/series/breaking-bad-1396/season/2/episode/5" class="cinejoy-ep-name" title="Breakage"> Breakage </a>`,
      };
    }
    // movie detail page with no embeds: sources come back empty, which is all
    // this test needs — it only asserts which URL was requested
    return { status: 200, data: `<html><body>no embeds here</body></html>` };
  };

  // a suffixed movie id must request the clean route, or the queue 404s 3x
  await provider.fetchEpisodeSources("movie-the-matrix-603-sub");
  assert.ok(seen[0].includes("/movie/the-matrix-603"), seen[0]);
  assert.ok(!seen[0].includes("-sub"), seen[0]);

  // a suffixed TV id must keep its episode number, or every episode plays 1x1
  seen.length = 0;
  const ep = await provider.fetchEpisode("tv-breaking-bad-1396#s2e5-dub");
  assert.equal(ep.episodes[0].number, 5);
  assert.equal(ep.episodes[0].season, 2);
  assert.ok(seen[0].includes("/series/breaking-bad-1396"), seen[0]);
  assert.ok(!seen[0].includes("-dub"), seen[0]);

  // an id with no suffix is untouched
  const clean = await provider.fetchEpisode("tv-breaking-bad-1396");
  assert.equal(clean.episodes[0].number, 5);

  // the suffix is the RAW subdub value: language codes like -en occur on real
  // download tasks (movie-batman-mask-of-the-phantasm-en) and the fixed sub|dub
  // list misses them — the exact category the caller passes (queue.js:1081,
  // mpvPlayer.js:1129) is the token to strip.
  seen.length = 0;
  await provider.fetchEpisodeSources("movie-the-matrix-603-en", "en");
  assert.ok(seen[0].includes("/movie/the-matrix-603"), seen[0]);
  assert.ok(!seen[0].includes("-en"), seen[0]);
});

test("ids are namespaced and garbage is rejected", async () => {
  await assert.rejects(() => provider.AnimeInfo("603"), /unknown id/);
  await assert.rejects(() => provider.fetchEpisodeSources("1396#s1e1"), /unknown id/);
  // well-formed slug, no such page: must fail loudly, not return empty metadata
  await assert.rejects(() => provider.AnimeInfo("movie-abc"), /no detail metadata/);
});

test("the movie pipeline aliases point at the anime contract functions", () => {
  assert.equal(provider.SearchMovies, provider.SearchAnime);
  assert.equal(provider.searchMovies, provider.SearchAnime);
  assert.equal(provider.MovieInfo, provider.AnimeInfo);
  assert.equal(provider.latestMovies, provider.fetchRecentEpisodes);
  assert.equal(provider.name, "multimovies");
  assert.equal(provider.version, "1.0.0");
});
