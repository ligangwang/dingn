import {
  courseQuery,
  driveTitle,
  destinations,
  driveSlug,
} from "../src/data/drive.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LOCALES } from "../scripts/i18n.mjs";
import {
  categoryPageHtml,
  embedPageHtml,
  fillSlot,
  gamePageHtml,
  homePageHtml,
  indexableGame,
  sitemapWithGames,
} from "../scripts/game-seo.mjs";

const page = [
  "<title>Play · dingn</title>",
  '<meta name="description" content="Discover games on dingn."/>',
  '<meta name="robots" content="noindex, nofollow"/>',
  '<link rel="canonical" href="https://dingn.com/play/"/>',
  '<link rel="alternate" hrefLang="en" href="https://dingn.com/play/"/>',
  '<link rel="alternate" hrefLang="zh-CN" href="https://dingn.com/zh/play/"/>',
  '<link rel="alternate" hrefLang="x-default" href="https://dingn.com/play/"/>',
  '<meta property="og:title" content="Play"/>',
  '<meta property="og:description" content="Discover games on dingn."/>',
  '<meta property="og:url" content="https://dingn.com/play/"/>',
  '<meta property="og:image" content="https://dingn.com/og.jpg"/>',
  '<meta property="og:image:width" content="1200"/>',
  '<meta property="og:image:height" content="630"/>',
  '<meta property="og:image:alt" content="dingn"/>',
  '<meta name="twitter:title" content="Play"/>',
  '<meta name="twitter:description" content="Discover games on dingn."/>',
  '<meta name="twitter:image" content="https://dingn.com/og.jpg"/>',
  "</head><body>",
  '<div class="game-about" data-fill="game"></div>',
  "</body>",
].join("");

const version = {
  title: { en: "Crowd Rush", zh: "人潮突击" },
  description: { en: 'Grow your "squad" <fast>', zh: "壮大队伍" },
  entry: "index.html",
  cover: "cover.jpg",
  reviewedAt: "2026-11-09T00:00:00Z",
};
const game = (extra = {}) => ({
  id: "crowdrush",
  owner: "uid1",
  status: "listed",
  live: "1.0.0",
  versions: { "1.0.0": version },
  ...extra,
});

test("a listed, reviewed game gets its own title, description and addresses", () => {
  const en = gamePageHtml(page, game(), "en");
  assert.match(en, /<title>Crowd Rush – Play free online · dingn<\/title>/);
  assert.match(en, /content="index, follow"/);
  assert.match(
    en,
    /rel="canonical" href="https:\/\/dingn.com\/play\/crowdrush\/"/,
  );
  assert.match(
    en,
    /hrefLang="zh-CN" href="https:\/\/dingn.com\/zh\/play\/crowdrush\/"/,
  );
  assert.match(
    en,
    /name="description" content="Grow your &quot;squad&quot; &lt;fast&gt;"/,
  );
  assert.match(en, /og:title" content="Crowd Rush"/);
  const zh = gamePageHtml(page, game(), "zh-CN");
  assert.match(zh, /<title>人潮突击 - 免费在线玩 · dingn<\/title>/);
  assert.match(
    zh,
    /rel="canonical" href="https:\/\/dingn.com\/zh\/play\/crowdrush\/"/,
  );
  assert.match(zh, /og:description" content="壮大队伍"/);
  // Other languages: the pack's words, the game's own English title (it has
  // no Spanish one), and every language's address.
  const es = gamePageHtml(page, game(), "es");
  assert.match(es, /<title>Crowd Rush[^<]*· dingn<\/title>/);
  assert.doesNotMatch(es, /Play free online/);
  assert.match(
    es,
    /rel="canonical" href="https:\/\/dingn.com\/es\/play\/crowdrush\/"/,
  );
  assert.match(
    es,
    /hrefLang="zh-CN" href="https:\/\/dingn.com\/zh\/play\/crowdrush\/"/,
  );
});

test("hidden, unreviewed, taken-down and missing games stay noindex", () => {
  for (const record of [
    null,
    game({ status: "unlisted" }),
    game({ status: "removed" }),
    game({ live: null }),
    game({ versions: { "1.0.0": { ...version, reviewedAt: undefined } } }),
  ]) {
    assert.equal(gamePageHtml(page, record, "en"), page);
    assert.equal(indexableGame(record), null);
  }
  // dingn's own games (no owner) need no review
  assert.ok(
    indexableGame(
      game({
        owner: null,
        versions: { "1.0.0": { ...version, reviewedAt: undefined } },
      }),
    ),
  );
});

test("the sitemap lists every indexable game in every language", () => {
  const xml =
    '<?xml version="1.0"?><urlset><url><loc>https://dingn.com/</loc></url></urlset>';
  const out = sitemapWithGames(xml, [
    game(),
    game({ id: "hidden", status: "unlisted" }),
  ]);
  // One entry per language pack, each listing all of them.
  for (const { lang, path } of LOCALES) {
    const url = `https://dingn.com${path}/play/crowdrush/`;
    assert.ok(out.includes(`<loc>${url}</loc>`), lang);
    assert.ok(out.includes(`hreflang="${lang}" href="${url}"`), lang);
  }
  assert.equal(out.match(/<loc>[^<]*crowdrush/g).length, LOCALES.length);
  assert.match(out, /<lastmod>2026-11-09T00:00:00.000Z<\/lastmod>/);
  assert.doesNotMatch(out, /hidden/);
  assert.ok(out.endsWith("</urlset>"));
  assert.equal(sitemapWithGames(xml, []), xml);
});

const catalogGame = (id, category, extra = {}) => ({
  id,
  category,
  title: { en: id.toUpperCase(), zh: `中${id}` },
  description: { en: `About ${id}`, zh: `关于${id}` },
  cover: `/g/${id}/1.0.0/cover.jpg`,
  plays: { week: 0, month: 0 },
  ...extra,
});
const games = [
  catalogGame("crowdrush", "casual"),
  catalogGame("gemsurge", "casual", { plays: { week: 5, month: 9 } }),
  catalogGame("rubikscube", "puzzle", { cover: null }),
];
const ldOf = (html) =>
  [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1]))
    .flatMap((d) => d["@graph"]);

test("a game page shares its cover and describes itself to search engines", () => {
  const en = gamePageHtml(page, game(), "en", games);
  assert.match(
    en,
    /og:image" content="https:\/\/dingn.com\/g\/crowdrush\/1.0.0\/cover.jpg"/,
  );
  assert.match(en, /twitter:image" content="https:\/\/dingn.com\/g\/crowdrush/);
  assert.doesNotMatch(en, /og:image:width/);
  assert.match(en, /twitter:title" content="Crowd Rush"/);
  const [videoGame, crumbs] = ldOf(en);
  assert.equal(videoGame["@type"], "VideoGame");
  assert.equal(videoGame.url, "https://dingn.com/play/crowdrush/");
  assert.equal(videoGame.genre, "Casual");
  assert.deepEqual(
    crumbs.itemListElement.map((c) => c.item),
    [
      "https://dingn.com/",
      "https://dingn.com/casual/",
      "https://dingn.com/play/crowdrush/",
    ],
  );
  // The page lists the category's other games as plain links.
  assert.match(en, /<h1>Crowd Rush<\/h1>/);
  assert.match(en, /href="\/play\/gemsurge\/"/);
  assert.doesNotMatch(en, /href="\/play\/rubikscube\/"/);
  const zh = gamePageHtml(page, game(), "zh-CN", games);
  assert.match(zh, /href="\/zh\/casual\/">休闲游戏/);
  assert.match(zh, /href="\/zh\/play\/gemsurge\/"/);
});

test("text from a game can't break out of the page or its JSON-LD", () => {
  const evil = game({
    versions: {
      "1.0.0": {
        ...version,
        title: { en: "</script><script>alert(1)</script>", zh: "x" },
      },
    },
  });
  const html = gamePageHtml(page, evil, "en", games);
  assert.doesNotMatch(html, /<script>alert/);
  assert.equal(ldOf(html)[0].name, "</script><script>alert(1)</script>");
  // `$` patterns in a title are text, not replacement tokens.
  const dollar = game({
    versions: {
      "1.0.0": { ...version, title: { en: "Dollar $' $` $& Game", zh: "x" } },
    },
  });
  const out = gamePageHtml(page, dollar, "en", games);
  assert.match(out, /<title>Dollar \$' \$` \$&amp; Game – Play/);
  assert.equal(ldOf(out)[0].name, "Dollar $' $` $& Game");
});

test("category pages list their games, most played first", () => {
  const html = categoryPageHtml(
    '<head></head><div class="game-grid" data-fill="games"></div>',
    games,
    "casual",
    "zh-CN",
  );
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ["/zh/play/gemsurge/", "/zh/play/crowdrush/"]);
  const [collection, crumbs] = ldOf(html);
  assert.equal(collection.mainEntity.numberOfItems, 2);
  assert.equal(
    collection.mainEntity.itemListElement[0].url,
    "https://dingn.com/zh/play/gemsurge/",
  );
  assert.equal(crumbs.itemListElement[1].name, "休闲游戏");
});

test("the home page fills each category's top games", () => {
  const html = homePageHtml(
    '<ul data-fill="top-casual"></ul><ul data-fill="top-memory"></ul><ul class="arena-games" data-fill="top-puzzle"></ul>',
    games,
    "en",
  );
  assert.match(html, /data-fill="top-casual"><li><a href="\/play\/gemsurge\/"/);
  assert.match(html, /data-fill="top-memory"><\/ul>/);
  assert.match(html, /href="\/play\/rubikscube\/" title="RUBIKSCUBE"/);
  // Only an empty slot is filled, and a page without one is unchanged.
  assert.equal(fillSlot("<p>hi</p>", "games", "x"), "<p>hi</p>");
});

test("the home page arrives with the latest challenge in its top spot", () => {
  const slot = '<div class="hero-challenge" data-fill="hero-challenge"></div>';
  const challenges = [
    // A game that is not in the catalog lists nothing.
    { id: "aaaaaaaaaaaa", game: "gone", mode: "run", score: 9, unit: "points" },
    {
      id: "Xq3v9TzK1bWm",
      game: "gemsurge",
      mode: "level",
      seed: "28",
      score: 2110,
      unit: "points",
      name: "Ada <b>",
      avatar: "fox",
      results: [
        { name: "Ada <b>", score: 2110, number: "1234567890", avatar: "fox" },
        { name: null, score: 900, photo: "https://example.com/p.jpg" },
      ],
    },
  ];
  const html = homePageHtml(slot, games, "en", challenges);
  assert.match(html, /LATEST CHALLENGE/);
  // The title names the level.
  assert.match(html, / \(Level 28\)<\/span>\. Can you beat it\?<\/a>/);
  assert.doesNotMatch(html, /challenge-round/);
  assert.match(
    html,
    /<h1><a class="challenge-title" href="\/play\/gemsurge\/\?c=Xq3v9TzK1bWm">/,
  );
  // A player's name is text, never markup.
  assert.match(html, /🦊<\/span>Ada &lt;b&gt;<\/span>/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /<span class="challenge-score">2,110 points<\/span>/);
  assert.match(html, /<a href="\/player\/1234567890\/">Ada &lt;b&gt;<\/a>/);
  assert.match(html, /src="https:\/\/example.com\/p.jpg"/);
  assert.match(html, /A player<\/span><\/span><span class="pts">900 points/);
  // In the page's language, under its prefix.
  const zh = homePageHtml(slot, games, "zh-CN", challenges);
  assert.match(zh, /href="\/zh\/play\/gemsurge\/\?c=Xq3v9TzK1bWm"/);
  assert.match(zh, /href="\/zh\/challenges\/"/);
  // No open challenge: the slot stays empty and the page says what dingn is.
  assert.equal(homePageHtml(slot, games, "en", []), slot);
  assert.equal(homePageHtml(slot, games, "en", challenges.slice(0, 1)), slot);
});

test("a challenge link's preview shows the saved score to beat", () => {
  const saved = {
    id: "Xq3v9TzK1bWm",
    game: "crowdrush",
    mode: "run",
    seed: "2026-11-16",
    score: 42,
    unit: "points",
  };
  const en = gamePageHtml(page, game(), "en", [], saved);
  assert.match(
    en,
    /og:title" content="A friend reached 42 points in Crowd Rush \(2026-11-16\)\. Can you beat it\?"/,
  );
  assert.match(en, /twitter:title" content="A friend reached 42 points/);
  assert.match(
    en,
    /og:description" content="Play the same challenge free on dingn/,
  );
  assert.match(
    en,
    /og:url" content="https:\/\/dingn.com\/play\/crowdrush\/\?c=Xq3v9TzK1bWm"/,
  );
  // The page itself is still the game's page.
  assert.match(
    en,
    /rel="canonical" href="https:\/\/dingn.com\/play\/crowdrush\/"/,
  );
  // Its picture is the challenge's own card, not the game's cover; the
  // address carries the score, so a raised score has a new picture.
  const card =
    "https://dingn.com/share/challenge/Xq3v9TzK1bWm.png?l=en&amp;s=42";
  assert.ok(en.includes(`og:image" content="${card}"`), en);
  assert.ok(en.includes(`twitter:image" content="${card}"`));
  assert.match(en, /og:image:width" content="1200"/);
  assert.match(en, /og:image:height" content="630"/);
  assert.match(en, /og:image:alt" content="A friend reached 42 points/);
  assert.doesNotMatch(en, /cover\.jpg"\/>/);
  const zh = gamePageHtml(page, game(), "zh-CN", [], saved);
  assert.match(zh, /Xq3v9TzK1bWm\.png\?l=zh-CN&amp;s=42/);
  assert.match(
    zh,
    /og:title" content="朋友在「人潮突击 \(2026-11-16\)」中达到了 42 分，你能超过吗？"/,
  );
  // With the maker's nickname when they were signed in.
  assert.match(
    gamePageHtml(page, game(), "en", [], { ...saved, name: "Ada" }),
    /og:title" content="Ada reached 42 points in Crowd Rush \(2026-11-16\)/,
  );
  // Another game's challenge, or none, leaves the normal preview.
  for (const other of [{ ...saved, game: "memory" }, null])
    assert.match(
      gamePageHtml(page, game(), "en", [], other),
      /og:title" content="Crowd Rush"/,
    );
});

test("the embedded player's page names its game and points at the game's page", () => {
  const en = embedPageHtml(page, game(), "en");
  assert.match(en, /<title>Crowd Rush · dingn<\/title>/);
  assert.match(
    en,
    /rel="canonical" href="https:\/\/dingn.com\/play\/crowdrush\/"/,
  );
  // Never a search result itself.
  assert.match(en, /name="robots" content="noindex, nofollow"/);
  assert.match(
    embedPageHtml(page, game(), "zh-CN"),
    /<title>人潮突击 · dingn<\/title>/,
  );
  // A game dingn doesn't show is left as the plain page.
  assert.equal(embedPageHtml(page, game({ status: "unlisted" }), "en"), page);
  assert.equal(embedPageHtml(page, null, "en"), page);
});

test("play pages link to game assets and Dingn Drive opens its own collection", () => {
  assert.ok(
    gamePageHtml(page, game(), "en").includes(
      'href="https://assets.dingn.com/?game=crowdrush"',
    ),
  );
  const sprint = gamePageHtml(page, game({ id: "dingndrive" }), "zh-CN");
  assert.ok(
    sprint.includes('href="https://assets.dingn.com/?game=dingndrive"'),
  );
  assert.ok(sprint.includes(">世界 ↗</a>"));
  assert.ok(
    gamePageHtml(page, game({ id: "dingndrive" }), "en").includes(
      ">World ↗</a>",
    ),
  );
});

test("Dingn Drive canonical, previews and sitemap use one slug in every language", async () => {
  const { retiredRedirect } = await import("../scripts/locale-redirect.mjs");
  const drive = game({ id: "dingndrive" });
  const xml = sitemapWithGames("<urlset></urlset>", [drive]);
  const titles = new Set();
  for (const { lang, path } of LOCALES) {
    const base = path + "/play/dingndrive/";
    const tail = "?c=Xq3v9TzK1bWm&r=123&v=beta&x=a%2Bb#drive";
    for (const slash of ["", "/"])
      assert.equal(
        retiredRedirect(path + "/play/scenicsprint" + slash + tail),
        base + tail,
      );
    assert.equal(retiredRedirect(base), null);
    const html = gamePageHtml(page, drive, lang);
    const title = driveTitle(drive.id, lang);
    titles.add(title);
    assert.ok(html.includes("<title>" + title + "</title>"));
    assert.ok(
      html.includes('rel="canonical" href="https://dingn.com' + base + '"'),
    );
    assert.ok(html.includes('property="og:title" content="Dingn Drive"'));
    assert.ok(
      html.includes(
        'hrefLang="x-default" href="https://dingn.com/play/dingndrive/"',
      ),
    );
    assert.ok(xml.includes("<loc>https://dingn.com" + base + "</loc>"));
    assert.ok(!xml.includes("scenicsprint"));
  }
  assert.equal(titles.size, LOCALES.length);
  assert.equal(courseQuery(drive.id, "?course=city"), "?course=city");
  assert.equal(courseQuery(drive.id, "?course=city&c=abc"), "");
  assert.equal(courseQuery(drive.id, "?course=unknown"), "");
  assert.equal(courseQuery("memory", "?course=city"), "");
});

test("only registered destinations get independent landing pages", () => {
  const drive = game({ id: "dingndrive" });
  const slug = "dingndrive/test-city";
  assert.equal(driveSlug("/play/" + slug + "/"), undefined);
  destinations.fixture = {
    slug,
    courses: ["loop"],
    titles: { en: "Test City" },
    description: { en: "Test road" },
  };
  try {
    assert.equal(driveSlug("/play/" + slug + "/"), slug);
    assert.equal(
      courseQuery(slug, "?course=loop"),
      "?destination=test-city&course=loop",
    );
    const html = gamePageHtml(page, drive, "en", [], null, slug);
    assert.ok(
      html.includes("Test City | Dingn Drive") && html.includes("Test road"),
    );
    assert.ok(
      html.includes(
        'rel="canonical" href="https://dingn.com/play/' + slug + '/"',
      ),
    );
    assert.ok(
      sitemapWithGames("<urlset></urlset>", [drive]).includes(
        "/play/" + slug + "/",
      ),
    );
  } finally {
    delete destinations.fixture;
  }
});

test("localized Drive links and validated scenic settings", async () => {
  const { retiredRedirect } = await import("../scripts/locale-redirect.mjs");
  for (const { path } of LOCALES) {
    const base = path + "/play/dingndrive/";
    const city = base + "san-francisco/";
    assert.equal(retiredRedirect(city), base);
    const bridge = city + "golden-gate-bridge/";
    assert.equal(
      retiredRedirect(bridge + "?at=50#view"),
      base + "?at=50&course=bridge#view",
    );
    assert.equal(retiredRedirect(bridge + "?c=abc"), base + "?c=abc");
  }
  const scenic = "?course=bridge&at=15&light=sunset&fog=1";
  assert.equal(courseQuery("dingndrive", scenic + "&extra=foo"), scenic);
  assert.equal(courseQuery("dingndrive", scenic + "&c=abc"), "");
  assert.equal(
    courseQuery("dingndrive", "?course=city&at=-1&light=night"),
    "?course=city",
  );
});
