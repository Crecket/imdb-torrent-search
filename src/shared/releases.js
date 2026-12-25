/** Qualities offered as a choice, best first. */
export const QUALITIES = ["2160p", "1080p", "720p"];

const RANK = { "8K": 6, "2160p": 5, "1440p": 4, "1080p": 3, "720p": 2, "480p": 1, "360p": 0, "240p": 0 };

/** One spelling per quality: EZTV says "4K" where Torrentio says "2160p". */
export function qualityKey(quality) {
    if (!quality) return "unknown";
    return quality === "4K" ? "2160p" : quality;
}

export const qualityRank = (quality) => RANK[qualityKey(quality)] ?? -1;

export function qualityLabel(quality) {
    const key = qualityKey(quality);
    if (key === "2160p") return "4K";
    return key === "unknown" ? "Other" : key;
}

/** Torrentio marks audio with country flags. Chrome on Windows has no flag
 *  glyphs, so they are named instead. */
const LANGUAGES = {
    BG: "Bulgarian",
    BR: "Portuguese",
    CN: "Chinese",
    CZ: "Czech",
    DE: "German",
    DK: "Danish",
    ES: "Spanish",
    FI: "Finnish",
    FR: "French",
    GR: "Greek",
    HU: "Hungarian",
    IL: "Hebrew",
    IN: "Indian languages",
    IT: "Italian",
    JP: "Japanese",
    KR: "Korean",
    MX: "Spanish",
    NL: "Dutch",
    NO: "Norwegian",
    PL: "Polish",
    PT: "Portuguese",
    RO: "Romanian",
    RU: "Russian",
    SA: "Arabic",
    SE: "Swedish",
    TH: "Thai",
    TR: "Turkish",
    TW: "Chinese",
    UA: "Ukrainian",
    VN: "Vietnamese",
};

const FLAG = /[\u{1F1E6}-\u{1F1FF}]{2}/gu;
const countryOf = (flag) => String.fromCharCode(...[...flag].map((char) => char.codePointAt(0) - 0x1f1e6 + 65));

const DUBBED = /\b(?:PL)?DUB(?:BED)?\b|\p{Script=Cyrillic}/iu;

/**
 * What a Torrentio title says about its audio: `foreign` when it names other
 * languages but not English, or calls itself dubbed. A guess from names, so it
 * only ever lowers a release in the list and never hides it.
 */
export function readAudio(title) {
    const countries = (String(title ?? "").match(FLAG) ?? []).map(countryOf);
    const english = countries.includes("GB") || countries.includes("US");
    if (!DUBBED.test(title ?? "") && (countries.length === 0 || english)) return {};

    const languages = [...new Set(countries.map((code) => LANGUAGES[code]).filter(Boolean))];
    return { foreign: true, ...(languages.length > 0 && { languages: languages.slice(0, 2) }) };
}

const TAGS = [
    [/\bREMUX\b|BDREMUX/i, "Remux"],
    [/BLU-?RAY|BDRIP|BRRIP/i, "BluRay"],
    [/\bWEB\b|WEB-?DL|WEB-?RIP/i, "WEB"],
    [/\bHDTV\b/i, "HDTV"],
    [/\bDVD(?:RIP)?\b/i, "DVD"],
    [/\b(?:HD)?(?:CAM|TS)(?:RIP)?\b|TELESYNC/, "Cinema recording"],
];

/** The few facts that tell two releases of one quality apart. */
export function releaseTags(torrent) {
    const name = torrent?.title ?? "";
    const tags = [];
    const origin = TAGS.find(([pattern]) => pattern.test(name))?.[1];
    if (origin) tags.push(origin);
    if (/\bHDR(?:10)?(?:\+|PLUS)?\b|\bDV\b|DOLBY[ .]VISION/i.test(name)) tags.push("HDR");
    if (/\b[xh][ .]?265\b|\bHEVC\b/i.test(name)) tags.push("x265");
    if (torrent?.foreign) tags.push(torrent.languages?.join(", ") ?? "Dubbed");
    if (torrent?.sizeIsPerFile) tags.push("inside a pack");
    return tags;
}

const seedsOf = (torrent) => torrent.seeds ?? 0;

/** A seeded torrent of just this title, with its original or English audio. */
const isGood = (torrent) => seedsOf(torrent) > 0 && !torrent.sizeIsPerFile && !torrent.foreign;

const best = (torrents, compare) => [...torrents].sort((a, b) => compare(a, b) || seedsOf(b) - seedsOf(a))[0];

/**
 * The one release to recommend: the best seeded in the wanted quality that fits
 * the size limit. Each rule is given up in turn when nothing meets it - first
 * the limit, then the quality - so there is an answer whenever there are torrents.
 */
export function pickBest(torrents, { quality, maxBytes = Infinity } = {}) {
    const wanted = qualityRank(quality);
    const nearest = (a, b) => Math.abs(qualityRank(a.quality) - wanted) - Math.abs(qualityRank(b.quality) - wanted);
    const fits = (torrent) => (torrent.sizeBytes ?? 0) <= maxBytes;
    const inQuality = (torrent) => qualityKey(torrent.quality) === qualityKey(quality);

    const all = torrents ?? [];
    const good = all.filter(isGood);
    const seeded = all.filter((torrent) => seedsOf(torrent) > 0);
    const byAudio = (a, b) => Boolean(a.foreign) - Boolean(b.foreign);

    return (
        best(
            good.filter((torrent) => inQuality(torrent) && fits(torrent)),
            () => 0,
        ) ??
        best(good.filter(inQuality), () => 0) ??
        best(good.filter(fits), nearest) ??
        best(good, nearest) ??
        best(seeded, (a, b) => byAudio(a, b) || nearest(a, b)) ??
        best(all, nearest) ??
        null
    );
}

/** Order for the remaining versions: the wanted quality first, then the best. */
export function compareVersions(quality) {
    const wanted = (torrent) => qualityKey(torrent.quality) === qualityKey(quality);
    return (a, b) =>
        wanted(b) - wanted(a) ||
        qualityRank(b.quality) - qualityRank(a.quality) ||
        Boolean(a.foreign) - Boolean(b.foreign) ||
        seedsOf(b) - seedsOf(a);
}
