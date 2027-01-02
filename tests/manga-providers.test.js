const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const axios = {
  get: async () => ({ data: {} }),
  post: async () => ({ data: {} }),
};
global.axios = axios;

const load = (name) =>
  require(path.join(__dirname, "..", "extensions", "Manga", `${name}.js`));
const atsu = load("atsu");
const manhwatop = load("manhwatop");
const novelping = load("novelping");
const novelarchive = load("novelarchive");
const novelphoenix = load("novelphoenix");
const mangadoom = load("mangadoom");

test("Atu Moe maps catalogue, metadata, chapters, and CDN pages", async () => {
  axios.get = async (url) => {
    if (url.includes("/collections/manga/documents/search")) {
      return {
        data: {
          found: 1,
          page: 1,
          hits: [
            {
              document: {
                id: "manga-1",
                title: "One Piece",
                poster: "/static/posters/one-piece.jpg",
              },
            },
          ],
        },
      };
    }
    if (url.includes("/manga/manga-1")) {
      return {
        data:
          'window.mangaPage = {"mangaPage":{"id":"manga-1","title":"One Piece","poster":{"image":"posters/one-piece.jpg"},"synopsis":"Pirates.","genres":[{"name":"Action"}],"authors":[{"name":"Oda"}],"otherNames":["OP"],"status":"Ongoing","released":852076800000,"type":"Manga"}};',
      };
    }
    if (url.includes("/api/manga/allChapters")) {
      return {
        data: {
          chapters: [
            {
              id: "chapter-1-top",
              scanlationMangaId: "top",
              number: 1,
              title: "Chapter 1",
              createdAt: 20,
            },
            {
              id: "chapter-1-preferred",
              scanlationMangaId: "preferred",
              number: 1,
              title: "Chapter 1",
              createdAt: 10,
            },
            {
              id: "chapter-1-5",
              scanlationMangaId: "top",
              number: 1.5,
              title: "Chapter 1.5",
              createdAt: 30,
            },
          ],
        },
      };
    }
    if (url.includes("/api/manga/page")) {
      return {
        data: {
          mangaPage: {
            sourcePreference: "preferred",
            scanlators: [
              { id: "top", name: "Top", score: 20 },
              { id: "preferred", name: "Preferred", score: 1 },
            ],
          },
        },
      };
    }
    if (url.includes("/api/read/chapter")) {
      return {
        data: {
          readChapter: {
            pages: [{ number: 0, image: "/static/pages/chapter-1/1.avif" }],
          },
        },
      };
    }
    throw new Error(`Unexpected Atu URL: ${url}`);
  };

  const search = await atsu.searchManga("one piece", 1);
  assert.equal(search.results[0].id, "manga-1");
  assert.equal(
    search.results[0].image,
    "https://cdn.atsu.moe/static/posters/one-piece.jpg",
  );

  const info = await atsu.fetchMangaInfo("manga-1");
  assert.equal(info.year, 1997);
  assert.deepEqual(info.genres, ["Action"]);
  // Detail poster fields omit /static (catalogue rows include it) — the CDN
  // 404s without it, which is what left the hero cover blank.
  assert.equal(info.image, "https://cdn.atsu.moe/static/posters/one-piece.jpg");

  const chapters = await atsu.fetchChapters("manga-1");
  assert.equal(chapters.total, 2);
  assert.equal(chapters.Chapters[0].id, "manga-1::chapter-1-5");
  assert.equal(chapters.Chapters[0].title, "Chapter 1.5");
  assert.equal(chapters.Chapters[1].id, "manga-1::chapter-1-preferred");
  assert.equal(chapters.Chapters[1].title, "Chapter 1");
  const pages = await atsu.fetchChapterPages(chapters.Chapters[1].id);
  assert.equal(pages[0].page, 1);
  assert.equal(
    pages[0].img,
    "https://cdn.atsu.moe/static/pages/chapter-1/1.avif",
  );
});

test("ManhwaTop maps catalogue, AJAX chapters, and CDN reader pages", async () => {
  // Live markup captured from manhwatop.com: listing cards, the search
  // tab shape, the detail page, and the chapters AJAX response.
  const listing = `<div class="page-item-detail">
      <div class="item-thumb c-image-hover" data-post-id="101781">
        <a href="https://manhwatop.com/manga/mood-disorder/" title="Mood Disorder">
          <img width="175" height="238" data-src="https://manhwatop.com/wp-content/uploads/2025/07/Mood-Disorder-cover-175x238.jpg" src="https://manhwatop.com/wp-content/themes/madara/images/dflazy.jpg" alt="Mood Disorder cover">
        </a>
      </div>
      <div class="item-summary"><div class="post-title font-title"><h3 class="h5">
        <span class="manga-title-badges new">NEW</span>
        <a href="https://manhwatop.com/manga/mood-disorder/">Mood Disorder</a>
      </h3></div></div>
    </div>`;

  const search = `<div class="c-tabs-item"><div class="row c-tabs-item__content">
      <div class="col-4 col-md-2"><div class="tab-thumb c-image-hover">
        <a href="https://manhwatop.com/manga/piece-maker-of-flame/" title="Piece Maker of Flame">
          <img width="193" height="278" data-src="https://manhwatop.com/wp-content/uploads/2024/06/manga_84257_image-193x278.jpg" src="https://manhwatop.com/wp-content/themes/madara/images/dflazy.jpg" alt="Piece Maker of Flame">
        </a>
      </div></div>
    </div></div>`;

  const detail = `<meta property="og:image" content="https://manhwatop.com/wp-content/uploads/2025/07/Mood-Disorder-cover.jpg">
    <h1>Mood Disorder</h1>
    <div class="summary_content"><div class="post-content">
      <div class="post-rating">5 Your Rating</div>
      <div class="post-content_item"><div class="summary-heading"><span class="h5">Alternative</span></div>
        <div class="summary-content">Mood Disorder, Emo</div></div>
      <div class="post-content_item"><div class="summary-heading"><span class="h5">Author(s)</span></div>
        <div class="summary-content"><div class="author-content"><a href="/manga-author/x/">Author One</a></div></div></div>
      <div class="post-content_item"><div class="summary-heading"><span class="h5">Genre(s)</span></div>
        <div class="summary-content"><div class="genres-content"><a href="/manga-genre/action/">Action</a>, <a href="/manga-genre/drama/">Drama</a></div></div></div>
      <div class="post-content_item"><div class="summary-heading"><span class="h5">Type</span></div>
        <div class="summary-content">manhua</div></div>
      <div class="post-content_item"><div class="summary-heading"><span class="h5">Release</span></div>
        <div class="summary-content">2025,Updating</div></div>
      <div class="post-content_item"><div class="summary-heading"><span class="h5">Status</span></div>
        <div class="summary-content">OnGoing</div></div>
    </div></div>
    <div class="description-summary"><div class="summary__content show-more">
      <p>Everybody is crazy except me.</p>
    </div></div>`;

  const chapters = `<ul class="main version-chap no-volumn">
      <li class="wp-manga-chapter"><a href="https://manhwatop.com/manga/mood-disorder/chapter-2/">Chapter 2</a>
        <span class="chapter-release-date"><i>2 days ago</i></span></li>
      <li class="wp-manga-chapter"><a href="https://manhwatop.com/manga/mood-disorder/chapter-1/">Chapter 1</a>
        <span class="chapter-release-date"><i>9 days ago</i></span></li>
    </ul>`;

  const chapterPage = `<div class="reading-content">
      <img class="wp-manga-chapter-img img-responsive lazyload" src="https://manhwatop.com/wp-content/themes/madara/images/loading6.svg" data-src="https://c4.manhwatop.com/manga_hash/chapter_1/ch_1_1.jpg">
      <img class="wp-manga-chapter-img img-responsive lazyload" src="https://manhwatop.com/wp-content/themes/madara/images/loading6.svg" data-src="https://c4.manhwatop.com/manga_hash/chapter_1/ch_1_2.jpg">
    </div>`;

  let chaptersUrl = null;
  let latestUrl = null;
  let latestConfig = null;
  axios.get = async (url, config) => {
    latestUrl = url;
    latestConfig = config;
    if (url.includes("/ajax/chapters/")) throw new Error("must be a POST");
    if (url.includes("post_type=wp-manga")) return { status: 200, data: search };
    if (url.includes("/manga/mood-disorder/chapter-1"))
      return { status: 200, data: chapterPage };
    if (url.includes("/manga/mood-disorder"))
      return { status: 200, data: detail };
    // The search rows carry no cover: the extension opens each manga page.
    if (url.includes("/manga/piece-maker-of-flame"))
      return { status: 200, data: detail };
    if (url.includes("/manga/")) return { status: 200, data: listing };
    throw new Error(`Unexpected ManhwaTop GET URL: ${url}`);
  };
  let searchCalls = 0;
  axios.post = async (url, body, config) => {
    if (url.includes("/wp-admin/admin-ajax.php")) {
      searchCalls++;
      // skipBypass/validateStatus must stay unset: they disable the core's
      // 403 Cloudflare-bypass retry that manhwatop.com now requires.
      assert.equal(config.skipBypass, undefined);
      assert.equal(config.strawverseDirectHttp, undefined);
      assert.equal(config.validateStatus, undefined);
      assert.match(config.headers["User-Agent"], /Version\/4\.0/);
      return {
        status: 200,
        data: JSON.stringify({
          success: true,
          data: [
            {
              title: "Piece Maker of Flame",
              url: "https://manhwatop.com/manga/piece-maker-of-flame/",
            },
          ],
        }),
      };
    }
    chaptersUrl = url;
    return { status: 200, data: chapters };
  };

  const latest = await manhwatop.latestManga(1);
  assert.equal(latest.results[0].id, "mood-disorder");
  // The listing serves a -WxH thumbnail; the card needs the full-size cover.
  assert.equal(
    latest.results[0].image,
    "https://manhwatop.com/wp-content/uploads/2025/07/Mood-Disorder-cover.jpg",
  );
  // The default order repeats cards across the page boundary.
  assert.match(latestUrl, /m_orderby=latest/);
  assert.equal(latestConfig.strawverseDirectHttp, undefined);
  assert.match(latestConfig.headers["User-Agent"], /Version\/4\.0/);

  const found = await manhwatop.searchManga("one piece");
  assert.equal(found.results[0].id, "piece-maker-of-flame");
  // The AJAX search rows carry no cover, so each result's manga page is
  // opened for its og:image.
  assert.equal(
    found.results[0].image,
    "https://manhwatop.com/wp-content/uploads/2025/07/Mood-Disorder-cover.jpg",
  );
  assert.equal(searchCalls, 1);

  const info = await manhwatop.fetchMangaInfo("mood-disorder");
  assert.equal(info.title, "Mood Disorder");
  assert.deepEqual(info.genres, ["Action", "Drama"]);
  assert.equal(info.status, "OnGoing");
  assert.equal(info.year, "2025");
  assert.equal(info.author, "Author One");
  assert.match(info.description, /Everybody is crazy except me/);

  const chapterList = await manhwatop.fetchChapters("mood-disorder");
  // The chapter list is AJAX-loaded from the slug endpoint.
  assert.equal(
    chaptersUrl,
    "https://manhwatop.com/manga/mood-disorder/ajax/chapters/",
  );
  assert.equal(chapterList.total, 2);
  assert.equal(chapterList.Chapters[0].number, 2);

  const pages = await manhwatop.fetchChapterPages(
    chapterList.Chapters[1].id,
  );
  assert.equal(pages.length, 2);
  assert.equal(
    pages[0].img,
    "https://c4.manhwatop.com/manga_hash/chapter_1/ch_1_1.jpg",
  );
});

test("ManhwaTop does not retry a blocked request", async () => {
  const originalGet = axios.get;
  const originalPost = axios.post;
  let calls = 0;
  try {
    axios.get = originalGet;
    axios.post = async () => {
      calls++;
      const error = new Error("challenge");
      error.response = { status: 403 };
      throw error;
    };

    await assert.rejects(
      manhwatop.searchManga("blocked"),
      /challenge/,
    );
    assert.equal(calls, 1);
  } finally {
    axios.get = originalGet;
    axios.post = originalPost;
  }
});

test("NovelPing maps catalogue and renders escaped prose SVG pages", async () => {
  axios.get = async (url) => {
    if (url.includes("/search")) {
      return {
        data: `<div class="row"><img src="https://images.novelping.com/novel_200_89/test.jpg"><h3 class="novel-title"><a href="https://novelping.com/book/test-novel">Test Novel</a></h3></div><a href="https://novelping.com/search?keyword=test&amp;page&#x3D;2">2</a><a href="https://novelping.com/search?keyword=test&amp;page&#x3D;3">3</a>`,
      };
    }
    if (url.includes("/ajax/chapter-archive")) {
      return {
        data: `<li data-chapter-id="chapter-1" class="chapter-list-item"><a href="https://novelping.com/book/test-novel/chapter-1"><span class="nchr-text chapter-title">Chapter 1 Start</span></a></li>`,
      };
    }
    if (url.includes("/book/test-novel/chapter-1")) {
      return {
        data: `<div id="chr-content" class="chr-c"><p>A &#60;script&#62; tag &#38; more prose.</p><p>Second paragraph.</p></div><hr class="chr-end">`,
      };
    }
    if (url.includes("/book/test-novel")) {
      return {
        data: `<meta property="og:title" content="Test Novel | NovelPing"><meta property="og:image" content="https://images.novelping.com/novel/test-novel.jpg"><meta property="og:novel:author" content="Author"><meta property="og:novel:genre" content="ACTION,FANTASY"><meta property="og:novel:status" content="OnGoing"><div id="novel-description-content"><p>Description.</p></div>`,
      };
    }
    throw new Error(`Unexpected NovelPing URL: ${url}`);
  };

  const search = await novelping.searchManga("test", 1);
  assert.equal(search.results[0].id, "test-novel");
  assert.equal(search.totalPages, 3);
  assert.equal(search.hasNextPage, true);
  // The listing serves a 200x89 banner; the card needs the portrait cover.
  assert.equal(
    search.results[0].image,
    "https://images.novelping.com/novel_328_490/test.jpg",
  );

  const info = await novelping.fetchMangaInfo("test-novel");
  assert.equal(info.title, "Test Novel");
  assert.deepEqual(info.genres, ["ACTION", "FANTASY"]);

  const chapters = await novelping.fetchChapters("test-novel");
  assert.equal(chapters.Chapters[0].number, 1);
  const pages = await novelping.fetchChapterPages(chapters.Chapters[0].id);
  assert.match(pages[0].img, /^data:image\/svg\+xml;base64,/);
  const svg = Buffer.from(pages[0].img.split(",", 2)[1], "base64").toString(
    "utf8",
  );
  assert.match(svg, /&#60;script&#62;/);
  assert.match(svg, /Second paragraph\./);
});

test("NovelArchive maps API catalogue, chapter_names chapters, and prose SVG pages", async () => {
  const novel = {
    id: "n1",
    author: "青花鱼牙",
    chapter_names: ["Chapter 1 Prologue", "Chapter 2 Next"],
    genres: "Fan-Fiction,One Piece",
    cover_url: "/api/novels/n1/cover?w=640&q=72&format=webp",
    title: "Test Novel",
    associated_names: ["Alt Name"],
    description: "Summary: A painter paints.",
    total_chapters: 2,
    release_status: "completed",
    created_at: "2026-08-16T04:55:03.305Z",
  };

  axios.get = async (url, config) => {
    if (url.includes("/api/novels/recent")) {
      return {
        data: {
          novels: [{ id: "n1", title: "Test Novel", cover_url: novel.cover_url }],
        },
      };
    }
    if (url.includes("/chapters/1")) {
      return {
        data: {
          chapter: {
            number: 1,
            name: "Chapter 1 Prologue",
            content: "Para one.\n\nPara two.",
          },
        },
      };
    }
    if (url.endsWith("/api/novels")) {
      assert.equal(config.params.search, "one piece");
      // Their WAF 403s a bare User-Agent; the navigation headers are the fix.
      assert.equal(config.headers["Sec-Fetch-Mode"], "cors");
      assert.match(config.headers["User-Agent"], /Chrome/);
      return {
        data: {
          novels: [{ id: "n1", title: "Test Novel", cover_url: novel.cover_url }],
          pagination: {
            page: 1,
            per_page: 24,
            total: 1,
            total_pages: 1,
            has_prev: false,
            has_next: false,
          },
        },
      };
    }
    if (url.includes("/api/novels/n1")) return { data: { novel } };
    throw new Error(`Unexpected NovelArchive URL: ${url}`);
  };

  const latest = await novelarchive.latestManga(1);
  assert.equal(latest.results[0].id, "n1");
  // Relative cover paths resolve against whichever host answered.
  assert.equal(
    latest.results[0].image,
    "https://novelarchive.st/api/novels/n1/cover?w=640&q=72&format=webp",
  );

  const search = await novelarchive.searchManga("one piece", 1);
  assert.equal(search.results[0].title, "Test Novel");
  assert.equal(search.totalPages, 1);

  const info = await novelarchive.fetchMangaInfo("n1");
  assert.equal(info.title, "Test Novel");
  assert.deepEqual(info.genres, ["Fan-Fiction", "One Piece"]);
  assert.equal(info.status, "Completed");
  assert.equal(info.year, 2026);
  assert.equal(info.description, "A painter paints.");
  assert.equal(info.author, "青花鱼牙");

  const chapters = await novelarchive.fetchChapters("n1");
  assert.equal(chapters.total, 2);
  assert.equal(chapters.Chapters[0].id, "n1::1");
  assert.equal(chapters.Chapters[0].title, "Chapter 1 Prologue");

  const pages = await novelarchive.fetchChapterPages(chapters.Chapters[0].id);
  assert.match(pages[0].img, /^data:image\/svg\+xml;base64,/);
  const svg = Buffer.from(pages[0].img.split(",", 2)[1], "base64").toString(
    "utf8",
  );
  assert.match(svg, /Para one\./);
  assert.match(svg, /Para two\./);
});

test("NovelArchive falls back to novelarchive.cc when the primary is down", async () => {
  const originalGet = axios.get;
  try {
    const hosts = [];
    axios.get = async (url) => {
      hosts.push(url);
      if (url.includes("novelarchive.st")) throw new Error("connect ETIMEDOUT");
      return {
        data: {
          novels: [{ id: "n1", title: "T", cover_url: "/c.jpg" }],
          pagination: { page: 1, total_pages: 1, has_next: false },
        },
      };
    };

    const found = await novelarchive.searchManga("x", 1);
    assert.equal(found.results[0].id, "n1");
    // Cover resolves against the mirror host that actually answered.
    assert.equal(found.results[0].image, "https://novelarchive.cc/c.jpg");
    assert.equal(hosts.length, 2);
    assert.match(hosts[1], /novelarchive\.cc/);

    // Both down: the error must name the last host, so a wrong mirror URL
    // fails offline instead of silently masking the primary's error.
    axios.get = async (url) => {
      throw new Error(`down: ${url}`);
    };
    await assert.rejects(novelarchive.searchManga("x", 1), /novelarchive\.cc/);
  } finally {
    axios.get = originalGet;
  }
});

test("NovelPhoenix maps lazy cards, detail meta, balanced reader container, and prose SVG pages", async () => {
  const latestHtml = `<ul class="novel-list"><li class="novel-item"><div class="cover-wrap"><a href="/novel/test-novel"><figure class="novel-cover"><img class="lazy" src="data:image/gif;base64,R0lGOD" data-src="/server-1/test-novel.jpg"></figure></a></div><div class="item-body"><a href="/novel/test-novel"><h4 class="novel-title text1row">Test Novel</h4></a><a href="/novel/test-novel/chapter-2"><h5 class="chapter">Chapter 2</h5></a></div></li></ul><a href="/latest-release-novels?page=3">3</a>`;
  const searchHtml = `<h1>0 found</h1><ul class="novel-list horizontal col2 chapters"><li class="novel-item"> <a href="/novel/other-novel"> <div class="cover-wrap"><figure class="novel-cover"><img src="/server-1/other-novel.jpg"></figure></div> <div class="item-body"> <h4 class="novel-title text1row">Other &amp; Novel</h4> </div> </a> </li></ul>`;
  const detailHtml = `<title>Read Test Novel</title><meta property="og:image" content="https://novelphoenix.com/server-1/test-novel.jpg"><header><h1 class="novel-title text2row">Test Novel</h1><div class="author"><span>Author:</span> <a href="/author/x" class="property-item"><span itemprop="author">ElvenKing20</span></a> </div><div class="header-stats"><span><strong><i class="icon-book-open"></i> 2</strong><small>Chapters</small></span><span> <strong class="ongoing">Ongoing</strong> <small>Status</small></span></div><div class="categories"><h4>Genres</h4><ul><li><a href="/genre-action/x" class="property-item">Action</a></li><li><a href="/genre-fantasy/x" class="property-item">Fantasy</a></li></ul></div></header><div class="novel-body"><h4 class="lined">Summary</h4><div class="content expand-wrapper"><p>First para &amp; more.</p><p>Second para.</p></div></div>`;
  const chaptersHtml = `<ul><li><a href="/novel/test-novel/chapter-2">Chapter 2 The Fight</a></li><li><a href="/novel/test-novel/chapter-1">Chapter 1 Start</a></li></ul>`;
  // The reader container is balanced-div walked: the nav <p> after it must
  // not leak into the chapter text.
  const readerHtml = `<div id="chapter-container" class="d-chapter-content" data-reader-chapter-container><p>In the East Blue.</p><div class="inner-note"><p>Nested note.</p></div><p>Final para &amp; done.</p></div><nav class="content-nav"><a href="/novel/test-novel/chapter-2">Next</a><p>Leaked nav text.</p></nav>`;

  axios.get = async (url) => {
    if (url.includes("/latest-release-novels")) return { data: latestHtml };
    if (url.includes("/search")) return { data: searchHtml };
    if (url.includes("/chapters")) return { data: chaptersHtml };
    if (url.includes("/chapter-")) return { data: readerHtml };
    if (url.includes("/novel/test-novel")) return { data: detailHtml };
    throw new Error(`Unexpected NovelPhoenix URL: ${url}`);
  };

  const latest = await novelphoenix.latestManga(1);
  assert.equal(latest.results[0].id, "test-novel");
  // Lazy cards carry the real cover in data-src; src is a data: placeholder.
  assert.equal(
    latest.results[0].image,
    "https://novelphoenix.com/server-1/test-novel.jpg",
  );
  assert.equal(latest.totalPages, 3);

  const search = await novelphoenix.searchManga("test", 1);
  assert.equal(search.results[0].id, "other-novel");
  assert.equal(search.results[0].title, "Other & Novel");

  const info = await novelphoenix.fetchMangaInfo("test-novel");
  assert.equal(info.title, "Test Novel");
  assert.equal(info.author, "ElvenKing20");
  assert.equal(info.status, "Ongoing");
  assert.deepEqual(info.genres, ["Action", "Fantasy"]);
  assert.equal(info.image, "https://novelphoenix.com/server-1/test-novel.jpg");
  assert.match(info.description, /First para & more\./);

  const chapters = await novelphoenix.fetchChapters("test-novel");
  assert.equal(chapters.total, 2);
  // Site order (descending) is preserved.
  assert.equal(chapters.Chapters[0].number, 2);
  assert.equal(
    chapters.Chapters[0].id,
    "https://novelphoenix.com/novel/test-novel/chapter-2",
  );

  const pages = await novelphoenix.fetchChapterPages(chapters.Chapters[0].id);
  const svg = Buffer.from(pages[0].img.split(",", 2)[1], "base64").toString(
    "utf8",
  );
  assert.match(svg, /Nested note\./);
  assert.match(svg, /Final para &#38; done\./);
  assert.doesNotMatch(svg, /Leaked nav text/);
});

test("MangaDoom maps latest/search cards, detail dl meta, chapter list, and all-pages images", async () => {
  const latestHtml = `<div class="row"><dl> <div class="manga-cover"> <a href="https://manga-doom.com/one-piece1" class="manga-info-qtip" data-hasqtip="0" oldtitle="One Piece" title="One Piece"> <img src="https://manga-doom.com/pictures/109/1461242075.jpg" alt="One Piece"> </a> </div><dt>x</dt></dl><dl> <div class="manga-cover"> <a href="https://manga-doom.com/solo-leveling" class="manga-info-qtip" title="Solo Leveling"> <img src="https://manga-doom.com/pictures/2/solo.jpg" alt="Solo Leveling"> </a> </div></dl></div><a href="/latest-chapters/2">2</a>`;
  const searchHtml = `<div class="row"><div class="col-md-4"> <a href="https://manga-doom.com/one-piece1"> <img src="https://manga-doom.com/pictures/109/1461242075.jpg" alt="One Piece" class="img-responsive mobile-img"> </a> </div> <div class="col-md-8"> <dl class="dl-horizontal"> <dt class="manga-title"> <a href="https://manga-doom.com/one-piece1" title="Stanle">One Piece</a> </dt> </dl> </div></div><a href="/advanced-search?term=one+piece&amp;page=2">2</a>`;
  const detailHtml = `<title>Read One Piece Manga</title><meta property="og:image" content="https://manga-doom.com/pictures/109/1461242075.jpg"><meta property="og:description" content="Read One Piece manga online."><div class="container manga-info"> <div class="row"> <div class="col-md-8"> <div class="content"> <div class="content-inner inner-page"> <h5 class="widget-heading">One Piece</h5> <div class="row"> <div class="col-md-4"> <img src="https://9giiu0g54k8c.redirectto.cc/s16/manga/109/1461242075.jpg" alt="One Piece" class="img-responsive mobile-img"> </div> <div class="col-md-8"> <dl class="dl-horizontal"> <dt>Alternative Name:</dt> <dd>ワンピース, 海贼王</dd> <dt>Status:</dt> <dd>-</dd> <dt>Categories:</dt> <dd> <a href="https://manga-doom.com/category/action" title="Action">Action</a>, <a href="https://manga-doom.com/category/adventure" title="Adventure">Adventure</a> </dd> <dt>Type :</dt> <dd>Japanese</dd> <dt>Author:</dt> <dd>Oda Eiichiro</dd> </dl> </div> </div> </div> </div> </div> </div><div id="chapter_list"> <h5 class="widget-heading">Chapter list</h5> <ul class="chapter-list"> <li> <a href="https://manga-doom.com/one-piece1/2"> <span class="val">One Piece - 2 </span> <span class="date"> 2 Days</span> </a> </li> <li> <a href="https://manga-doom.com/one-piece1/1"> <span class="val">One Piece - 1 </span> <span class="date"> 9 Days</span> </a> </li> </ul> </div>`;
  const pagesHtml = `<div class="reader"><img src="https://9giiu0g54k8c.redirectto.cc/s16/manga/109/chapters/2/1.jpg"><img src="https://9giiu0g54k8c.redirectto.cc/s16/manga/109/chapters/2/2.jpg"><img src="https://manga-doom.com/logo.png"></div>`;

  axios.get = async (url, config) => {
    if (url.includes("/latest-chapters")) return { data: latestHtml };
    if (url.includes("/advanced-search")) {
      assert.equal(config.params.term, "one piece");
      return { data: searchHtml };
    }
    if (url.includes("/all-pages")) return { data: pagesHtml };
    if (url.endsWith("/one-piece1")) return { data: detailHtml };
    throw new Error(`Unexpected MangaDoom URL: ${url}`);
  };

  const latest = await mangadoom.latestManga(1);
  assert.equal(latest.results.length, 2);
  assert.equal(latest.results[0].id, "one-piece1");
  assert.equal(latest.results[0].title, "One Piece");
  assert.equal(latest.totalPages, 2);

  const search = await mangadoom.searchManga("one piece", 1);
  assert.equal(search.results[0].id, "one-piece1");
  assert.equal(search.results[0].image, "https://manga-doom.com/pictures/109/1461242075.jpg");
  assert.equal(search.totalPages, 2);

  const info = await mangadoom.fetchMangaInfo("one-piece1");
  assert.equal(info.title, "One Piece");
  assert.equal(info.author, "Oda Eiichiro");
  // Site reports "-"; that is unknown, not a status.
  assert.equal(info.status, "Unknown");
  assert.deepEqual(info.genres, ["Action", "Adventure"]);
  assert.equal(info.altNames, "ワンピース, 海贼王");
  assert.equal(info.type, "Japanese");
  assert.match(info.description, /Read One Piece manga online/);

  const chapters = await mangadoom.fetchChapters("one-piece1");
  assert.equal(chapters.total, 2);
  assert.equal(chapters.Chapters[0].number, 2);
  assert.equal(chapters.Chapters[0].id, "https://manga-doom.com/one-piece1/2");

  const pages = await mangadoom.fetchChapterPages(chapters.Chapters[0].id);
  // Non-page images (logo) are filtered out by the /chapters/<n>/<m> pattern.
  assert.equal(pages.length, 2);
  assert.equal(pages[0].page, 1);
  // The CDN 403s without a manga-doom Referer, and the reader's spread view +
  // thumbnails render <img src> directly with no proxy fallback, so pages are
  // handed back pre-wrapped in the app's own /api/image proxy.
  assert.equal(
    pages[0].img,
    "/api/image?url=" +
      encodeURIComponent(
        "https://9giiu0g54k8c.redirectto.cc/s16/manga/109/chapters/2/1.jpg",
      ),
  );
  // The headerRule must still be declared: the proxy relies on it to attach
  // the Referer that makes the CDN answer 200.
  const rule = mangadoom.headerRules.find((r) =>
    r.match.some((m) => m === "redirectto.cc"),
  );
  assert.equal(rule.headers.Referer, "https://manga-doom.com/");
});
