/** The button this extension adds to the title. */
export const BUTTON_ID = "imdb-torrent-search-icon";

const IMDB_ID = /\/title\/(tt\d{5,10})/;

const SERIES_TYPES = new Set(["TVSeries", "TVMiniSeries", "TVSeason"]);

const typeOf = (jsonLdType) =>
    jsonLdType === "TVEpisode" ? "episode" : SERIES_TYPES.has(jsonLdType) ? "series" : "movie";

const TITLE_SELECTORS = [
    '[data-testid="hero__primary-text"]',
    '[data-testid="hero__pageTitle"]',
    ".titleBar .title_wrapper h1",
    "h1",
];

/**
 * Extract the IMDb id from a pathname, or null when this is not a title page.
 * The MV2 version indexed the match result directly and threw on every other page.
 */
export function readImdbId(pathname) {
    if (typeof pathname !== "string") return null;
    const match = IMDB_ID.exec(pathname);
    return match ? match[1] : null;
}

/** IMDb escapes its JSON-LD strings as HTML ("Schindler&apos;s List"). The
 *  textarea lives in an inert document and only ever holds text. */
function decodeEntities(doc, text) {
    const area = doc.implementation.createHTMLDocument("").createElement("textarea");
    area.innerHTML = text;
    return area.value;
}

function fromJsonLd(doc, imdbID) {
    for (const node of doc.querySelectorAll('script[type="application/ld+json"]')) {
        let payload;
        try {
            payload = JSON.parse(node.textContent);
        } catch {
            continue; // malformed block: fall through to the next one, then the DOM
        }

        const entries = Array.isArray(payload) ? payload : [payload];
        for (const entry of entries) {
            if (!entry || typeof entry.name !== "string") continue;

            // After a client-side navigation the block can still describe the
            // previous title.
            const describedId = /tt\d{5,10}/.exec(entry.url ?? "")?.[0];
            if (imdbID && describedId && describedId !== imdbID) continue;

            const year = /\d{4}/.exec(entry.datePublished ?? "");
            return {
                title: decodeEntities(doc, entry.name).trim(),
                year: year ? year[0] : "",
                type: typeOf(entry["@type"]),
            };
        }
    }
    return null;
}

function textOf(doc, selectors) {
    for (const selector of selectors) {
        const node = doc.querySelector(selector)?.cloneNode(true);
        node?.querySelector(`#${BUTTON_ID}`)?.remove(); // our own label is not the title
        if (node?.textContent.trim()) return node.textContent.trim();
    }
    return "";
}

function fromDom(doc) {
    // Non-breaking spaces are common in the legacy title markup.
    const rawTitle = textOf(doc, TITLE_SELECTORS).replace(/\u00a0/g, " ");
    const title = rawTitle.replace(/\s*\((?:19|20)\d{2}\)\s*$/, "").trim();

    const metaNodes = [...doc.querySelectorAll('[data-testid="hero__pageTitle"] ~ ul li, .titleBar .subtext')];
    const metaText = metaNodes.map((node) => node.textContent).join(" ");

    let type = "movie";
    if (/\bEpisode\b/i.test(metaText)) type = "episode";
    else if (/\bTV (Mini[- ])?Series\b/i.test(metaText)) type = "series";
    const year = /\b((?:19|20)\d{2})\b/.exec(metaText);

    return { title, year: year ? year[1] : "", type };
}

/**
 * True when the page is safe to read as this title: its main page, or a subpage
 * (cast, reviews...) whose JSON-LD describes it. Elsewhere only a heading such
 * as "User reviews" is left to go on, which would be taken for a film's name.
 */
export function isReadablePage(doc, pathname) {
    if (/\/title\/tt\d{5,10}\/?$/.test(pathname)) return true;
    const imdbID = readImdbId(pathname);
    return imdbID !== null && fromJsonLd(doc, imdbID) !== null;
}

/** Links an episode page carries to its show, most specific first. */
const SERIES_LINKS = [
    'a[data-testid="hero-title-block__series-link"]',
    'a[href*="/title/tt"][href*="ref_=tt_ov_inf"]',
    'a[data-testid="hero-subnav-bar-all-episodes-button"]',
    'a[href*="/title/tt"][href*="/episodes"]',
];

/**
 * The show an episode page belongs to, as { imdbID, title, season }, or null.
 * Torrent indexes only know the show's id, never the episode's own.
 */
export function readParentSeries(doc, episodeID) {
    let parent = null;
    for (const link of SERIES_LINKS.flatMap((selector) => [...doc.querySelectorAll(selector)])) {
        const imdbID = readImdbId(link.getAttribute("href"));
        if (!imdbID || imdbID === episodeID) continue;
        parent ??= { imdbID, title: "" };
        // The "all episodes" links carry no name; the title-block one does.
        if (imdbID === parent.imdbID && !/\/episodes/.test(link.getAttribute("href"))) {
            parent.title ||= link.textContent.trim();
        }
    }
    if (!parent) return null;

    const numbers = doc.querySelector('[data-testid="hero-subnav-bar-season-episode-numbers-section"]');
    const season = /S(\d{1,4})\s*\.?\s*E\d/i.exec(numbers?.textContent ?? "");
    if (season) parent.season = Number(season[1]);
    return parent;
}

/**
 * Read title, year and type for the current title page.
 * JSON-LD is authoritative when present; the DOM scrape is the fallback.
 */
export function readPageInfo(doc, imdbID) {
    return fromJsonLd(doc, imdbID) ?? fromDom(doc);
}
