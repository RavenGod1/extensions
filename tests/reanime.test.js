const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const axios = {
  get: async () => ({ data: "" }),
};
global.axios = axios;

const provider = require(path.join(
  __dirname,
  "..",
  "extensions",
  "Anime",
  "reanime.js",
));

// The watch page carries prose containing "episodes:" before the real
// hydration array, and episode titles contain brackets/quotes - a naive
// bracket walk ends early on those.
const watchHtml = `<!doctype html><html><head><title>ONE PIECE</title></head><body>
<p>*This includes the following special episodes:</p>
<script>__sveltekit=[{type:"data",data:[{globalChatOff:1,anime:{english:"ONE PIECE",anilist:21,mal:21},
episodes:[{aired:"1999-10-20T00:00:00Z",dubbed:true,episodeId:"ep-1",episode_number:1,is_filler:false,is_recap:false,playable:true,subbed:true,title:"I'm Luffy! The Man Who's Gonna Be King of the Pirates!",number:1,titles:["I'm Luffy!"],recap:false,filler:false},
{aired:null,dubbed:false,episodeId:"ep-2",episode_number:2,is_filler:false,is_recap:false,playable:false,subbed:true,title:"Weird ] bracket [ inside \\"quoted\\" title",number:2,titles:[],recap:false,filler:false}]}]}];</script>
</body></html>`;

const searchHtml = `<!doctype html><html><body>
<nav><a href="/anime/nav-item">Home</a></nav>
<div class="grid grid-cols-2">
<a href="/anime/one-piece-xamk74" class="card"><img src="https://cdn.test/1.jpg" alt="ONE PIECE"></a>
<a href="/anime/one-piece-xamk74" class="card"><img src="https://cdn.test/1b.jpg" alt="ONE PIECE"></a>
<a href="/anime/naruto-72x" class="card"><img data-src="https://cdn.test/2.jpg" alt="Naruto"></a>
</div>
<footer><a href="/anime/">Browse</a></footer>
</body></html>`;

const homeHtml = `<!doctype html><html><body><script>
__sveltekit=[{type:"data",data:[{latest_aired:[
{anime_id:"show-a",anilist_id:1,format:"TV",status:"Releasing",genres:["Action","Adventure"],season_year:2026,subbed:4,dubbed:4,average_score:80,popularity:500,title:{english:"Show A",romaji:"Show A R"},cover_image:{large:"https://cdn.test/a.jpg"},episode:{episode_number:4,playable:true},can_watch:true},
{anime_id:"show-b",anilist_id:2,format:"Movie",status:"Finished",genres:["Drama"],season_year:2020,subbed:1,dubbed:0,average_score:70,popularity:900,title:{english:"Show B"},cover_image:{large:"https://cdn.test/b.jpg"},episode:{episode_number:1,playable:true},can_watch:true}]}]}];
</script></body></html>`;

const detailHtml = `<!doctype html><html><body><script>
__sveltekit=[{type:"data",data:[{anime:{anime_id:"one-piece-xamk74",anilist_id:21,mal_id:21,
title:{english:"ONE PIECE",romaji:"ONE PIECE"},format:"TV",status:"Releasing",description:"Big<br>adventure",
episodes_total:0,genres:["Action"],cover_image:{extra_large:"https://cdn.test/xl.jpg",large:"https://cdn.test/l.jpg"},
banner_image:"https://cdn.test/banner.jpg",subbed:1180,dubbed:1166,last_episode:1166,season_year:1999,season:"FALL"}}]}];
</script></body></html>`;

test("falls back to reanime.to when the primary host is down", async () => {
  const seen = [];
  axios.get = async (url) => {
    seen.push(String(url));
    if (String(url).includes("reanime.cz")) throw new Error("ECONNREFUSED");
    return { data: homeHtml };
  };
  const result = await provider.fetchRecentEpisodes({});
  assert.equal(result.results.length, 2);
  assert.ok(seen.some((u) => u.includes("reanime.cz")), "primary was tried first");
  assert.ok(seen.some((u) => u.includes("reanime.to")), "mirror was tried after");
});

test("surfaces an error when both hosts are down", async () => {
  axios.get = async (url) => {
    throw new Error(`down: ${url}`);
  };
  await assert.rejects(() => provider.fetchRecentEpisodes({}), /down: https:\/\/reanime\.to/);
});

test("fetchEpisode parses the hydration array and skips prose false positives", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("/watch/one-piece-xamk74"), `unexpected url ${url}`);
    return { data: watchHtml };
  };
  const result = await provider.fetchEpisode("one-piece-xamk74");

  assert.equal(result.total, 2);
  assert.equal(result.totalPages, 1);
  assert.equal(result.episodes[0].id, "21:1");
  assert.equal(result.episodes[0].number, 1);
  assert.equal(result.episodes[0].title, "I'm Luffy! The Man Who's Gonna Be King of the Pirates!");
  assert.deepEqual(result.episodes[0].langs, ["sub", "dub"]);
  // the bracket/quote title survives the string-aware walk
  assert.equal(
    result.episodes[1].title,
    'Weird ] bracket [ inside "quoted" title',
  );
  assert.deepEqual(result.episodes[1].langs, ["sub"]);
});

test("SearchAnime maps grid cards, dedupes and ignores nav links", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("/search?q="), `unexpected url ${url}`);
    return { data: searchHtml };
  };
  const result = await provider.SearchAnime("one piece");

  assert.equal(result.hasNextPage, false);
  assert.equal(result.totalPages, 1);
  assert.equal(result.results.length, 2);
  assert.deepEqual(result.results[0], {
    id: "one-piece-xamk74",
    title: "ONE PIECE",
    image: "https://cdn.test/1.jpg",
  });
  assert.equal(result.results[1].id, "naruto-72x");
  assert.equal(result.results[1].image, "https://cdn.test/2.jpg");
});

test("fetchRecentEpisodes serves the home feed with client-side filters", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("/home"), `unexpected url ${url}`);
    return { data: homeHtml };
  };

  const all = await provider.fetchRecentEpisodes({});
  assert.equal(all.results.length, 2);
  // status/type/genres must survive onto the row: the GUI applies the
  // status/genre/format filters client-side (matchItemFilters, Catalog.jsx)
  // and silently passes everything when the field is absent. `status` is the
  // mapped form ("Ongoing"), not raw AniList "Releasing" — the filter
  // compares against "airing"/"ongoing", which "releasing" never matches.
  assert.deepEqual(all.results[0], {
    id: "show-a",
    title: "Show A",
    image: "https://cdn.test/a.jpg",
    status: "Ongoing",
    type: "TV",
    genres: ["Action", "Adventure"],
  });
  assert.deepEqual(all.results[1].status, "Completed");

  const airing = await provider.fetchRecentEpisodes({ status: "currently-airing" });
  assert.deepEqual(airing.results.map((r) => r.id), ["show-a"]);

  const movies = await provider.fetchRecentEpisodes({ type: "Movie" });
  assert.deepEqual(movies.results.map((r) => r.id), ["show-b"]);

  const dubbed = await provider.fetchRecentEpisodes({ language: "dub" });
  assert.deepEqual(dubbed.results.map((r) => r.id), ["show-a"]);
});

test("AnimeInfo maps hydration fields, status and episode counts", async () => {
  axios.get = async (url) => {
    assert.ok(String(url).includes("/anime/one-piece-xamk74"), `unexpected url ${url}`);
    return { data: detailHtml };
  };
  const info = await provider.AnimeInfo("one-piece-xamk74");

  assert.equal(info.title, "ONE PIECE");
  assert.equal(info.image, "https://cdn.test/xl.jpg");
  assert.equal(info.description, "Big\nadventure");
  assert.equal(info.status, "Ongoing");
  // episodes_total lies (0) for long-running shows; subbed wins
  assert.equal(info.totalEpisodes, 1180);
  assert.deepEqual(info.genres, ["Action"]);
  assert.equal(info.year, 1999);
  assert.equal(info.type, "TV");
  assert.equal(info.hasSub, true);
  assert.equal(info.hasDub, true);
  assert.equal(info.subOrDub, "both");
  assert.equal(info.dataId, "21");

  // a finished, sub-only title reports Completed and hasDub false
  axios.get = async () => ({
    data: detailHtml
      .replace('"Releasing"', '"Finished"')
      .replace("subbed:1180,dubbed:1166", "subbed:12,dubbed:0"),
  });
  const done = await provider.AnimeInfo("one-piece-xamk74");
  assert.equal(done.status, "Completed");
  assert.equal(done.totalEpisodes, 12);
  assert.equal(done.hasDub, false);
  assert.equal(done.subOrDub, "sub");
});
