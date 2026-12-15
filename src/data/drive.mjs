// Challenge rounds and aggregate stats retain
// their original persistent keys across the game ID change.
export const driveId = "dingndrive";
export const legacyDriveId = "scenicsprint";
export const currentId = (id) => (id === legacyDriveId ? driveId : id);
export const persistentId = (id) => (id === driveId ? legacyDriveId : id);

// Only playable destinations belong here. Each landing page owns a public
// slug, localized search titles and the courses accepted by its iframe.
export const destinations = {
  "san-francisco": {
    slug: driveId,
    courses: ["bridge", "city"],
    titles: {
      en: "San Francisco Driving Simulator – Free Online",
      ar: "محاكي القيادة في سان فرانسيسكو مجانًا عبر الإنترنت",
      de: "Fahrsimulator San Francisco – kostenlos online",
      es: "Simulador de conducción en San Francisco gratis en línea",
      fil: "Simulator sa pagmamaneho sa San Francisco – libre online",
      fr: "Simulateur de conduite à San Francisco gratuit en ligne",
      hi: "सैन फ़्रांसिस्को ड्राइविंग सिम्युलेटर – मुफ़्त ऑनलाइन",
      id: "Simulator Mengemudi San Francisco Gratis Online",
      ja: "サンフランシスコを走る無料オンラインドライブシミュレーター",
      ko: "샌프란시스코 무료 온라인 운전 시뮬레이터",
      ms: "Simulator Pemanduan San Francisco Percuma Dalam Talian",
      "pt-BR": "Simulador de direção em São Francisco grátis online",
      th: "เกมจำลองขับรถในซานฟรานซิสโกออนไลน์ฟรี",
      "ur-PK": "سان فرانسسکو ڈرائیونگ سمیولیٹر – مفت آن لائن",
      vi: "Mô phỏng lái xe ở San Francisco miễn phí trực tuyến",
      "zh-CN": "旧金山驾驶模拟器 – 免费在线畅玩",
      "zh-TW": "舊金山駕駛模擬器 – 免費線上暢玩",
    },
  },
};
export const destination = (id) =>
  Object.values(destinations).find((d) => d.slug === currentId(id));
export function driveTitle(id, locale) {
  const page = destination(id);
  return page
    ? (page.titles[locale] ?? page.titles.en) + " | Dingn Drive"
    : null;
}
// The first destination owns /play/dingndrive/. Additional entries use
// "dingndrive/<city>" with a localized description and an iframe destination.
export function driveSlug(path) {
  const slug = /^\/play\/(dingndrive(?:\/[a-z0-9-]+)?)\/?$/.exec(path)?.[1];
  return destination(slug)?.slug;
}
export function courseQuery(slug, search) {
  const page = destination(slug);
  const params = new URLSearchParams(search);
  if (!page || params.has("c")) return "";
  const query = new URLSearchParams();
  if (page.slug !== driveId) query.set("destination", page.slug.split("/")[1]);
  const course = params.get("course");
  if (page.courses.includes(course)) query.set("course", course);
  const at = params.get("at");
  if (
    page.slug === driveId &&
    page.courses.includes(course) &&
    /^\d{1,5}$/.test(at)
  ) {
    query.set("at", at);
    const light = params.get("light");
    if (["day", "sunset", "night"].includes(light)) query.set("light", light);
    if (params.get("fog") === "1") query.set("fog", "1");
  }
  return query.size ? "?" + query : "";
}
