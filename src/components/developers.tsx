"use client";
// The developer guide at /developers/: how to build a game for dingn with
// the game SDK. The SDK and starter are served from /sdk/v1/
// (scripts/build-sdk.mjs).
import Link from "next/link";
import { useLocale } from "./locale";

const IMPORT = `import { connect } from "https://dingn.com/sdk/v1/dingn-sdk.js";

const dingn = await connect();`;

const MANIFEST = `{
  "id": "mygame",
  "version": "1.0.0",
  "title": { "en": "My Game", "zh": "我的游戏", "es": "Mi juego" },
  "description": { "en": "…", "zh": "…", "es": "…" },
  "languages": ["en", "zh-CN", "es"],
  "entry": "index.html",
  "category": "casual",
  "cover": "cover.jpg"
}`;

const REFERENCE: [string, string][] = [
  [
    "dingn.locale",
    'The player\'s language, one your game.json "languages" lists (English if the player\'s isn\'t one of them; "en" and "zh-CN" when the game lists none). Show your game in it.',
  ],
  [
    "dingn.onLanguage(fn)",
    "Called with the new language when the player switches language while playing. Show your text and pictures in it and keep their game going. Returns a function that stops listening.",
  ],
  [
    "dingn.player",
    "{ signedIn, name, avatar, tester }. tester is true for a test account dingn's admins made: show test tools only to it. Never an email address or account id.",
  ],
  [
    "dingn.onPlayer(fn)",
    "Called when the player signs in or out. Returns a function that stops listening.",
  ],
  [
    "dingn.storage.get(key)\ndingn.storage.set(key, value)",
    "Saves JSON on this device only. Keys are up to 64 letters, digits, dots, dashes or underscores. Values are up to 16 KB.",
  ],
  [
    "dingn.progress.load()\ndingn.progress.save(data)",
    'Saves JSON to the signed-in player\'s account, so it follows them to any device. Up to 16 KB. save() fails with the code "signed_out" when no one is signed in.',
  ],
  [
    "dingn.rewards.unlock(id)\ndingn.rewards.list()",
    'Awards a badge listed in your game.json, such as "level-10". Each badge pays its dingn coins once per player, and dingn shows a "Badge earned" popup. unlock() fails with the code "signed_out" when no one is signed in. list() gives your badges and which ones the player has.',
  ],
  [
    "dingn.rewards.spend(id)\ndingn.rewards.shop()",
    'Sells an upgrade listed in your game.json "shop", such as "power-1", for the player\'s dingn coins. dingn asks the player to confirm first. spend() fails with the code "cancelled", "not_enough_coins", "requires" or "signed_out". shop() gives your upgrades and which ones the player owns.',
  ],
  [
    "dingn.rewards.earn(coins)",
    'Pays the signed-in player 1 to 10 dingn coins for play itself, such as a failed level that still got somewhere. Each game can pay a player up to 500 coins a day this way, on top of its badges; past that, earn() pays 0. dingn shows the coins over the game. It fails with the code "signed_out" when no one is signed in.',
  ],
  [
    "dingn.challengeLink(challenge)\ndingn.challenge",
    "Makes a link that challenges anyone to beat a score on the same round: { mode, seed, score, unit }, with unit one of points, digits, cards, levels, stars, words or coins. dingn saves the challenge, lists a signed-in player's one for other players, and gives you the link to share. When a player opens a challenge, dingn.challenge holds it (null otherwise): start that round.",
  ],
  [
    "dingn.challengeStanding(challenge)",
    'Asks, without posting anything, whether the level of { mode, seed, score, unit } already has an open challenge. It gives null when it has none, otherwise { name, score, mine, rank, players }: who owns the challenge, their score to beat, and the place this score would take. Call it at the end of a round: with none, offer "Challenge anyone"; with one, offer to join it. Either way challengeLink() then posts the score.',
  ],
  [
    "dingn.challengeResult(score)",
    'Call it when the player finishes the round of dingn.challenge, with their score. dingn shows whether they won and posts a signed-in player\'s score under the challenge, where every result is ranked and each player keeps their best. It gives { beat, posted, best, rank, players }, and fails with the code "no_challenge" when the page was not opened from a challenge.',
  ],
  [
    "dingn.roundEnded()",
    "Tells dingn a round was played to the end, won or lost, for the play statistics. Call it once per finished round.",
  ],
  [
    "dingn.showSignIn(reasons)\ndingn.hideSignIn()",
    'Shows dingn\'s sign-in box over your game, or takes it away. Draw no sign-in text or buttons of your own: only decide when the box shows, such as on the result of a round. reasons lists what the player would gain: "score", "rewards" (coins and badges) or "progress". Nothing shows for a signed-in player.',
  ],
  [
    "dingn.requestSignIn()",
    "Sends the player to sign in. They come back to your game afterwards.",
  ],
  [
    "dingn.navigate(path)",
    'Leaves your game for a dingn page, such as "/" for the game list.',
  ],
  [
    "dingn.ready()",
    "Hides dingn's loading screen. Call it once your game can be played.",
  ],
];

const SANDBOX_RULES = [
  "Your game runs in its own isolated origin. It cannot read dingn's pages, cookies or the player's account.",
  "localStorage, sessionStorage, IndexedDB and cookies are blocked. Use dingn.storage and dingn.progress instead.",
  "Load your own files with relative paths, such as img/hero.png. Each version of a game is served from its own folder.",
  "Full screen, sound, game controllers and pointer lock work. Links open in a new tab.",
  "Requests to other servers need CORS, because your game's origin is opaque.",
];

/** A link to the developer guide in the current language, for the footer. */
export function DevelopersLink() {
  const { t, href } = useLocale();
  return <Link href={href("/developers/")}>{t("Developers")}</Link>;
}

export function Developers() {
  const { t, href } = useLocale();
  return (
    <div className="container dev-page">
      <p className="eyebrow">{t("FOR GAME DEVELOPERS")}</p>
      <h1>{t("Make a game for dingn")}</h1>
      <p className="dev-lead">
        {t(
          "dingn games are web pages: HTML, CSS and JavaScript, made with any engine or framework that builds static files. They run in a secure frame on dingn.com and use the dingn game SDK for the player's language and name, saved progress and sign-in.",
        )}
      </p>
      <p className="dev-actions">
        <a className="button secondary" href="https://assets.dingn.com/">
          {t("Game Assets")}
        </a>
        <a className="button" href="/sdk/v1/starter.zip" download>
          {t("Download the starter game")}
        </a>
        <Link
          className="button secondary"
          href={href("/developers/playground/")}
        >
          {t("Open the playground")}
        </Link>
      </p>

      <h2>{t("Get started in three steps")}</h2>
      <ol className="dev-steps">
        <li>{t("Download the starter game and unzip it.")}</li>
        <li>
          {t("Serve the folder on your computer:")}
          <pre>
            <code>npx serve --cors -l 5173 dingn-starter</code>
          </pre>
          {t(
            "Your server must allow other origins (CORS), because dingn runs games in a sandbox. With Vite, set server.cors to true.",
          )}
        </li>
        <li>
          {t(
            "Open the playground, enter http://localhost:5173/ and press Load. Edit the files, then press Reload game to see your changes.",
          )}
        </li>
      </ol>

      <h2>{t("Add the SDK to your game")}</h2>
      <p>
        {t(
          "Import it from dingn. It works in any modern browser, with or without a bundler.",
        )}
      </p>
      <pre>
        <code>{IMPORT}</code>
      </pre>
      <p>
        {t("Using TypeScript? Download the type definitions:")}{" "}
        <a href="/sdk/v1/dingn-sdk.d.ts" download>
          dingn-sdk.d.ts
        </a>
      </p>
      <p>
        {t(
          "Opened outside dingn, connect() still works: signed out, in the browser's language, with storage that lasts until the page closes.",
        )}
      </p>

      <h2>{t("SDK reference")}</h2>
      <div className="dev-table-wrap">
        <table className="dev-table">
          <thead>
            <tr>
              <th scope="col">{t("Call")}</th>
              <th scope="col">{t("What it does")}</th>
            </tr>
          </thead>
          <tbody>
            {REFERENCE.map(([call, text]) => (
              <tr key={call}>
                <td>
                  <code>{call}</code>
                </td>
                <td>{t(text)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>{t("Rules of the sandbox")}</h2>
      <ul>
        {SANDBOX_RULES.map((rule) => (
          <li key={rule}>{t(rule)}</li>
        ))}
      </ul>

      <h2>game.json</h2>
      <p>
        {t(
          "Every game has a game.json next to its index.html. It names the game in English and Chinese:",
        )}
      </p>
      <pre>
        <code>{MANIFEST}</code>
      </pre>
      <p>
        {t(
          "The id is 2 to 31 lowercase letters and digits, starting with a letter. Every release needs a new version, because published versions never change.",
        )}
      </p>
      <p>
        {t(
          "category is casual, memory, puzzle or adventure: once approved, your game is listed on that category's page and in its menu. cover is required: a picture in your files that shows your game, used for its card and its category page's banner. Make it 16:10, about 1200×750, a .jpg, .png or .webp up to 1 MB, with no text on it, since dingn shows your title next to it.",
        )}
      </p>
      <p>
        {t(
          "clip is optional: a short video of your game being played, which dingn plays silently over the cover in a banner and when a player points at your game's card. Make it a .mp4 (H.264) or .webm of 4 to 8 seconds that loops, 16:10 and framed like your cover, up to 2 MB, with no sound and no text.",
        )}
      </p>

      <h2>{t("Publishing on dingn")}</h2>
      <ol className="dev-steps">
        <li>
          {t(
            "Zip your game's folder, with game.json and index.html at the top. For a game with a build step, zip the built files.",
          )}
        </li>
        <li>
          {t(
            "Upload the zip on My games. It becomes a preview that you can try and share right away.",
          )}
        </li>
        <li>
          {t(
            "dingn reviews the preview and makes it live. For every update, raise version in game.json and upload again.",
          )}
        </li>
      </ol>
      <h3>{t("Uploading from GitHub or a script")}</h3>
      <p>
        {t(
          "Create an upload key on API keys, then send the zip with it. The upload is reviewed like any other. In a GitHub Action, keep the key as a secret named DINGN_UPLOAD_KEY:",
        )}
      </p>
      <pre>
        <code>{`curl --fail-with-body -X POST https://dingn.com/api/developer/games/upload \\
  -H "Authorization: Bearer $DINGN_UPLOAD_KEY" \\
  -H "Content-Type: application/zip" \\
  --data-binary @my-game-1.0.0.zip`}</code>
      </pre>
      <p>
        {t(
          "Anyone can sign up on My games by accepting the developer agreement.",
        )}{" "}
        <Link href={href("/developers/agreement/")}>
          {t("Read the developer agreement")}
        </Link>
      </p>
      <p className="dev-actions">
        <Link className="button" href={href("/developers/games/")}>
          {t("My games")}
        </Link>
      </p>
    </div>
  );
}
