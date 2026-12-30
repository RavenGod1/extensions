const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const axios = {
  get: async () => ({ data: "" }),
  post: async () => ({ data: "" }),
};
global.axios = axios;

const provider = require(path.join(
  __dirname,
  "..",
  "extensions",
  "Anime",
  "tooniboy.js",
));

// Search page: /s?q=<query> cards link to series and movies.
const searchPage = `<article class="post">
  <a href="/series/one-piece-1999" class="lnk-blk"></a>
  <h2 class="entry-title">One Piece</h2>
  <img src="https://image.tmdb.org/t/p/w185/onepiece.jpg" alt="One Piece">
</article>
<article class="post">
  <a href="/movies/one-piece-film-z" class="lnk-blk"></a>
  <h2 class="entry-title">One Piece Film: Z</h2>
  <img src="https://image.tmdb.org/t/p/w185/filmz.jpg" alt="One Piece Film: Z">
</article>`;

// The /home discover feed links episodes directly.
const homeFeed = `<article>
  <a href="/episode/one-piece-1999-1x1000" class="lnk-blk"></a>
  <img src="https://image.tmdb.org/t/p/w185/onepiece.jpg" alt="One Piece 1x1000">
  <h5 class="entry-title1">One Piece 1x1000</h5>
</article>
<article>
  <a href="/episode/one-piece-1999-1x999" class="lnk-blk"></a>
  <h5 class="entry-title1">One Piece 1x999</h5>
</article>`;

// The series page carries the genre/language links, the season buttons and
// the Season 1 episode list.
const seriesPage = `<article>
  <img src="https://image.tmdb.org/t/p/w185/onepiece.jpg" alt="One Piece">
  <h1 class="entry-title">One Piece</h1>
  <div class="description"><p>Pirates and the Grand Line.</p></div>
  <span class="year">1999</span>
  <div class="genres">
    <a href="/genre/action">Action</a>
    <a href="/language/english">English</a>
    <a href="/language/japaneses">Japaneses</a>
    <a href="/genre/comedy">Comedy</a>
  </div>
  <a class="season-btn active" data-season="1" data-url="/series/one-piece-1999">Season 1</a>
  <a class="season-btn" data-season="2" data-url="/series/one-piece-1999/season/2">Season 2</a>
  <article>
    <a href="/episode/one-piece-1999-1x1" class="lnk-blk"></a>
    <span class="num-epi">1x1</span>
    <h5 class="entry-title1">I'm Luffy!</h5>
  </article>
  <article>
    <a href="/episode/one-piece-1999-1x2" class="lnk-blk"></a>
    <span class="num-epi">1x2</span>
    <h5 class="entry-title1">Enter the East Blue</h5>
  </article>
</article>`;

const season2Page = `<article>
  <a class="season-btn active" data-season="2" data-url="/series/one-piece-1999/season/2">Season 2</a>
  <article>
    <a href="/episode/one-piece-1999-2x1" class="lnk-blk"></a>
    <span class="num-epi">2x1</span>
    <h5 class="entry-title1">A New World</h5>
  </article>
</article>`;

const moviePage = `<article>
  <img src="https://image.tmdb.org/t/p/w185/filmz.jpg" alt="One Piece Film: Z">
  <h1 class="entry-title">One Piece Film: Z</h1>
  <div class="description"><p>Z's plot.</p></div>
  <span class="year">2012</span>
  <div class="genres">
    <a href="/genre/action">Action</a>
    <a href="/language/english">English</a>
  </div>
</article>`;

// The episode page: season buttons (episode id -> series + anchor season)
// and the server tabs with their player iframes.
const episodePage = `<a class="season-btn active" data-season="1" data-url="/series/one-piece-1999">Season 1</a>
<a class="season-btn" data-season="2" data-url="/series/one-piece-1999/season/2">Season 2</a>
<aside>
  <div id="options-0" class="video on"><iframe src="https://rubystm.com/e/abc123def456.html"></iframe></div>
  <div id="options-1" class="video"><iframe src="https://vidmoly.biz/embed-vz1m7a4x988b.html"></iframe></div>
  <div id="options-2" class="video"><iframe src="https://voe.sx/e/unknownmirror"></iframe></div>
</aside>
<ul class="aa-tbs-video">
  <li><a class="btn on" href="#options-0">Server <span>1</span><span class="server">Ruby - Multi Audio</span></a></li>
  <li><a class="btn" href="#options-1">Server <span>2</span><span class="server">SD - Multi Audio</span></a></li>
  <li><a class="btn" href="#options-2">Server <span>3</span><span class="server">HD - Multi Audio</span></a></li>
</ul>`;

const rubystmLanding = `<form action="/dl" method="post"></form>`;
const finalUrl = "https://nuvorel.top/e/abc123def456.html";
const masterUrl =
  "https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece.urlset/master.m3u8?t=token";
const rubystmPlayer = `<script>
  jwplayer("vplayer").setup({
    sources: [{file:"${masterUrl}"}]
  });
</script>`;

// A multi-audio master: three audio tracks, two resolutions, one subtitle file.
const rubystmManifest = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="English",LANGUAGE="en",AUTOSELECT=YES,DEFAULT=YES,URI="https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece_l/index-a1.m3u8?t=token"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Hindi",LANGUAGE="hi",AUTOSELECT=NO,DEFAULT=NO,URI="https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece_l/index-a2.m3u8?t=token"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Japanese",LANGUAGE="ja",AUTOSELECT=NO,DEFAULT=NO,URI="https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece_l/index-a5.m3u8?t=token"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",AUTOSELECT=YES,URI="https://cdn.example.com/subs/onepiece.en.vtt"
#EXT-X-STREAM-INF:BANDWIDTH=486096,RESOLUTION=472x360,CODECS="avc1.64001e,mp4a.40.2",AUDIO="audio0"
https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece_l/index-v1-a2.m3u8?t=token
#EXT-X-STREAM-INF:BANDWIDTH=1372629,RESOLUTION=944x720,CODECS="avc1.640020,mp4a.40.2",AUDIO="audio0"
https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece_h/index-v1-a2.m3u8?t=token`;

// The /category/cartoon/ list uses the same series cards as the search page.
const cartoonPage = `<article class="post dfx fcl">
  <header class="entry-header"><h2 class="entry-title">Doraemon</h2></header>
  <div class="post-thumbnail"><img src="https://image.tmdb.org/t/p/w780/doraemon.jpg" alt="Doraemon"></div>
  <a href="/series/doraemon" class="lnk-blk"></a>
</article>
<article class="post dfx fcl">
  <header class="entry-header"><h2 class="entry-title">Shin Chan</h2></header>
  <div class="post-thumbnail"><img src="https://image.tmdb.org/t/p/w780/shinchan.jpg" alt="Shin Chan"></div>
  <a href="/series/shin-chan" class="lnk-blk"></a>
</article>`;

// A second episode whose Rubystm master carries no Hindi track.
const episodeNoHindiPage = `<a class="season-btn active" data-season="1" data-url="/series/one-piece-1999">Season 1</a>
<aside>
  <div id="options-0" class="video on"><iframe src="https://rubystm.com/e/zzz999yyy888.html"></iframe></div>
</aside>
<ul class="aa-tbs-video">
  <li><a class="btn on" href="#options-0">Server <span>1</span><span class="server">Ruby - Multi Audio</span></a></li>
</ul>`;

const finalUrlNoHindi = "https://nuvorel2.top/e/zzz999yyy888.html";
const masterUrlNoHindi =
  "https://rap7c5roebejl0.streamruby.net/hls2/01/00116/nohindi.urlset/master.m3u8?t=token";
const rubystmNoHindiPlayer = `<script>
  jwplayer("vplayer").setup({
    sources: [{file:"${masterUrlNoHindi}"}]
  });
</script>`;

// No Hindi track on this master: English must take the first slot.
const rubystmNoHindiManifest = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="English",LANGUAGE="en",AUTOSELECT=YES,DEFAULT=YES,URI="https://rap7c5roebejl0.streamruby.net/hls2/01/00116/nohindi_l/index-a1.m3u8?t=token"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Japanese",LANGUAGE="ja",AUTOSELECT=NO,DEFAULT=NO,URI="https://rap7c5roebejl0.streamruby.net/hls2/01/00116/nohindi_l/index-a5.m3u8?t=token"
#EXT-X-STREAM-INF:BANDWIDTH=486096,RESOLUTION=472x360,CODECS="avc1.64001e,mp4a.40.2",AUDIO="audio0"
https://rap7c5roebejl0.streamruby.net/hls2/01/00116/nohindi_l/index-v1-a2.m3u8?t=token
#EXT-X-STREAM-INF:BANDWIDTH=1372629,RESOLUTION=944x720,CODECS="avc1.640020,mp4a.40.2",AUDIO="audio0"
https://rap7c5roebejl0.streamruby.net/hls2/01/00116/nohindi_h/index-v1-a2.m3u8?t=token`;

// The Vidmoly player carries the episode's subtitle file in baseTracks.
const vidmolyPlayer = `<script>
  var baseTracks = [
    {
      file: 'https://srt.vidmoly.me/srt/01924/vz1m7a4x988b_English.vtt',
      label: 'English',
      kind: 'captions',
      "default": true
    }
  ];
  var playerInstance = player.setup({
    sources: [{ file: 'https://prx.example.com/hls2/01/00116/vidmaster.m3u8?t=token' }]
  });
</script>`;

// One dispatcher for every test: the fixtures are consistent, and the
// extension caches detail pages for a minute between calls.
axios.get = async (url) => {
  if (url === "https://tooniboy.xyz/s?q=one%20piece") {
    return { data: searchPage };
  }
  if (url === "https://tooniboy.xyz/home") return { data: homeFeed };
  if (url === "https://tooniboy.xyz/category/cartoon/") {
    return { data: cartoonPage };
  }
  if (url === "https://tooniboy.xyz/series/one-piece-1999") {
    return { data: seriesPage };
  }
  if (url === "https://tooniboy.xyz/series/one-piece-1999/season/2") {
    return { data: season2Page };
  }
  if (url === "https://tooniboy.xyz/episode/one-piece-1999-1x1") {
    return { data: episodePage };
  }
  if (url === "https://tooniboy.xyz/movies/one-piece-film-z") {
    return { data: moviePage };
  }
  if (url === "https://rubystm.com/e/abc123def456.html") {
    return { data: rubystmLanding, request: { responseUrl: finalUrl } };
  }
  if (url === masterUrl) return { data: rubystmManifest };
  if (url === "https://tooniboy.xyz/episode/one-piece-1999-1x2") {
    return { data: episodeNoHindiPage };
  }
  if (url === "https://rubystm.com/e/zzz999yyy888.html") {
    return { data: rubystmLanding, request: { responseUrl: finalUrlNoHindi } };
  }
  if (url === masterUrlNoHindi) return { data: rubystmNoHindiManifest };
  if (url.startsWith("https://vidmoly.biz/")) return { data: vidmolyPlayer };
  throw new Error(`Unexpected URL: ${url}`);
};
axios.post = async (url) => {
  if (url === "https://nuvorel2.top/dl") {
    return { data: rubystmNoHindiPlayer };
  }
  assert.equal(url, "https://nuvorel.top/dl");
  return { data: rubystmPlayer };
};

test("search returns series and movie cards with TMDB artwork", async () => {
  const found = await provider.SearchAnime("one piece");
  assert.equal(found.results.length, 2);
  assert.equal(found.results[0].id, "series/one-piece-1999");
  assert.equal(found.results[0].title, "One Piece");
  assert.equal(
    found.results[0].image,
    "https://image.tmdb.org/t/p/w500/onepiece.jpg",
  );
  assert.equal(found.results[1].id, "movies/one-piece-film-z");
});

test("the home feed lists recent episodes and page 2 is empty", async () => {
  const feed = await provider.fetchRecentEpisodes({});
  assert.equal(feed.results.length, 2);
  assert.equal(feed.results[0].id, "episode/one-piece-1999-1x1000");
  assert.equal(feed.results[0].title, "One Piece 1x1000");
  assert.equal(
    feed.results[0].image,
    "https://image.tmdb.org/t/p/w500/onepiece.jpg",
  );
  // A card without artwork falls back to the episode title.
  assert.equal(feed.results[1].title, "One Piece 1x999");
  assert.equal(feed.results[1].image, null);

  const page2 = await provider.fetchRecentEpisodes({ page: 2 });
  assert.equal(page2.results.length, 0);
});

test("the catalog category filter lists the site's cartoon category", async () => {
  // The app renders the provider's filters export and sends the option value.
  assert.equal(provider.filters.category.options.Cartoon, "cartoon");
  assert.equal(provider.filters.category.options.All, "");

  const results = await provider.fetchRecentEpisodes({ category: "cartoon" });
  assert.equal(results.results.length, 2);
  assert.equal(results.results[0].id, "series/doraemon");
  assert.equal(results.results[0].title, "Doraemon");
  assert.equal(
    results.results[0].image,
    "https://image.tmdb.org/t/p/w500/doraemon.jpg",
  );
  assert.equal(results.hasNextPage, false);

  // An unknown or empty category falls back to the home feed.
  const fallback = await provider.fetchRecentEpisodes({ category: "" });
  assert.equal(fallback.results[0].id, "episode/one-piece-1999-1x1000");
});

test("AnimeInfo splits languages from genres and marks movies", async () => {
  const info = await provider.AnimeInfo("series/one-piece-1999");
  assert.equal(info.title, "One Piece");
  assert.equal(info.year, 1999);
  assert.equal(info.type, "TV");
  assert.equal(info.totalEpisodes, 2);
  // "Japaneses" and "English" are language categories, not genres.
  assert.deepEqual(info.genres, ["Action", "Comedy"]);
  assert.equal(info.hasSub, true);
  assert.equal(info.hasDub, true);
  assert.equal(info.subOrDub, "both");
  assert.equal(info.id, "series/one-piece-1999");

  const movie = await provider.AnimeInfo("movies/one-piece-film-z");
  assert.equal(movie.type, "Movie");
  assert.equal(movie.totalEpisodes, 1);
  // English-only: dubbed, not subbed.
  assert.equal(movie.hasSub, false);
  assert.equal(movie.hasDub, true);
  assert.equal(movie.subOrDub, "dub");
});

test("fetchEpisode pages through seasons and resolves an episode id", async () => {
  const season1 = await provider.fetchEpisode("series/one-piece-1999");
  assert.equal(season1.episodes.length, 2);
  assert.equal(season1.episodes[0].id, "episode/one-piece-1999-1x1");
  assert.equal(season1.episodes[0].number, 1);
  assert.equal(season1.episodes[1].number, 2);
  assert.equal(season1.totalPages, 2);
  assert.deepEqual(season1.episodes[0].langs, ["sub", "dub"]);

  const season2 = await provider.fetchEpisode("series/one-piece-1999", 2);
  assert.equal(season2.episodes.length, 1);
  assert.equal(season2.episodes[0].id, "episode/one-piece-1999-2x1");
  assert.equal(season2.currentPage, 2);
  assert.equal(season2.hasNextPage, false);

  // An episode id starts at the season its page marks active.
  const byEpisode = await provider.fetchEpisode("episode/one-piece-1999-1x1");
  assert.equal(byEpisode.currentPage, 1);
  assert.equal(byEpisode.episodes.length, 2);
});

test("fetchEpisodeSources builds per-language sources from Rubystm with subtitles", async () => {
  const result = await provider.fetchEpisodeSources(
    "episode/one-piece-1999-1x1",
  );

  // One source per language at its highest quality, named after the mirror.
  const ruby = result.sources.filter((source) => source.server === "Ruby");
  assert.equal(ruby.length, 3);
  assert.deepEqual(
    [...new Set(ruby.map((source) => source.quality))].sort(),
    ["720p"],
  );
  assert.deepEqual(
    [...new Set(ruby.map((source) => source.lang))].sort(),
    ["English", "Hindi", "Japanese"],
  );

  const japanese = ruby.find(
    (source) => source.lang === "Japanese" && source.quality === "720p",
  );
  assert.equal(japanese.type, "sub");
  assert.equal(japanese.language, "ja");
  assert.equal(
    japanese.url,
    "https://rap7c5roebejl0.streamruby.net/hls2/01/00116/onepiece_h/index-v1-a5.m3u8?t=token",
  );
  assert.equal(japanese.isM3U8, true);
  assert.equal(japanese.headers.Referer, finalUrl);

  // The HLS subtitle rendition and the Vidmoly caption file both surface.
  assert.deepEqual(result.subtitles, [
    {
      lang: "English",
      url: "https://cdn.example.com/subs/onepiece.en.vtt",
    },
    {
      lang: "English",
      url: "https://srt.vidmoly.me/srt/01924/vz1m7a4x988b_English.vtt",
    },
  ]);
});

test("a sub request answers Japanese only; a dub request keeps Hindi first", async () => {
  const sub = await provider.fetchEpisodeSources(
    "episode/one-piece-1999-1x1",
    "sub",
  );
  assert.ok(sub.sources.length > 0);
  assert.ok(sub.sources.every((source) => source.type === "sub"));
  assert.ok(sub.sources.every((source) => source.lang === "Japanese"));
  assert.ok(
    sub.sources.every((source) => !source.url.includes("index-v1-a1.m3u8")),
  );

  const dub = await provider.fetchEpisodeSources(
    "episode/one-piece-1999-1x1",
    "dub",
  );
  assert.ok(dub.sources.length > 0);
  assert.ok(dub.sources.every((source) => source.type === "dub"));
  // The player auto-plays the first source: Hindi stays first at the best
  // quality, the other dubbed languages (English, ...) follow.
  assert.equal(dub.sources[0].lang, "Hindi");
  assert.equal(dub.sources[0].quality, "720p");
  assert.ok(dub.sources.some((source) => source.lang === "English"));
});

test("a dub request falls back to English first when the title has no Hindi", async () => {
  const dub = await provider.fetchEpisodeSources(
    "episode/one-piece-1999-1x2",
    "dub",
  );
  assert.ok(dub.sources.length > 0);
  assert.ok(dub.sources.every((source) => source.type === "dub"));
  // No Hindi track on this master: English takes the auto-play slot.
  assert.equal(dub.sources[0].lang, "English");
  assert.equal(dub.sources[0].quality, "720p");
  assert.ok(dub.sources.every((source) => source.lang === "English"));
});

test("the first source is pre-warmed so the app's 2s probe does not skip it", async () => {
  const fetched = [];
  const originalGet = axios.get;
  axios.get = async (url, config) => {
    fetched.push(String(url));
    return originalGet(url, config);
  };
  try {
    const result = await provider.fetchEpisodeSources(
      "episode/one-piece-1999-1x1",
      "dub",
    );
    assert.ok(result.sources.length > 0);
    assert.equal(result.sources[0].lang, "Hindi");
    // The extension fetches server #1 once itself, so the app's probe hits
    // a warm CDN edge instead of timing out on the cold one.
    assert.ok(
      fetched.includes(result.sources[0].url),
      `no warm-up request for ${result.sources[0].url}`,
    );
  } finally {
    axios.get = originalGet;
  }
});

test("a movie plays as its own single episode", async () => {
  const episodes = await provider.fetchEpisode("movies/one-piece-film-z");
  assert.equal(episodes.episodes.length, 1);
  assert.equal(episodes.episodes[0].id, "movies/one-piece-film-z");
  // English-only page: the movie is dubbed, not subbed.
  assert.deepEqual(episodes.episodes[0].langs, ["dub"]);
});