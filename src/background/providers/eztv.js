import { fetchJson } from "../http.js";
import { toMagnet } from "../magnet.js";

/** eztv.re now 301s here; requesting the final host directly avoids the redirect. */
const EZTV_BASE = "https://eztvx.to/api/get-torrents";

const PAGE_SIZE = 100;

/**
 * Hard ceiling on pagination. The MV2 implementation recursed for as long as
 * pages came back full, with no upper bound and no reply on error.
 */
export const MAX_PAGES = 20;

const QUALITY = /\b(240p|360p|480p|720p|1080p|1440p|2160p|4K|8K)\b/i;

const CANONICAL = { "4k": "4K", "8k": "8K" };

const SOURCE = /\b(BluRay|BRRip|WEB[- ]?DL|WEBRip|WEB|HDTV|DVDRip|HDRip|REMUX)\b/i;

const SOURCE_LABELS = {
    bluray: "BluRay",
    brrip: "BRRip",
    webdl: "WEB-DL",
    "web-dl": "WEB-DL",
    "web dl": "WEB-DL",
    webrip: "WEBRip",
    web: "WEB",
    hdtv: "HDTV",
    dvdrip: "DVDRip",
    hdrip: "HDRip",
    remux: "REMUX",
};

/**
 * Release source (WEB, HDTV, BluRay...) pulled from the release name.
 * A season often lists the same quality several times over, so this is what
 * makes those entries distinguishable at a glance.
 */
export function parseSource(title) {
    if (typeof title !== "string") return null;
    const match = SOURCE.exec(title);
    if (!match) return null;
    return SOURCE_LABELS[match[1].toLowerCase().replace(/[- ]/g, "")] ?? match[1];
}

/** Pull a display quality out of a release title, or null when absent. */
export function parseQuality(title) {
    if (typeof title !== "string") return null;
    const match = QUALITY.exec(title);
    if (!match) return null;
    const raw = match[1].toLowerCase();
    return CANONICAL[raw] ?? raw;
}

const AIR_DATE = /\b((?:19|20)\d{2})[ .-](0[1-9]|1[0-2])[ .-](0[1-9]|[12]\d|3[01])\b/;

/**
 * Daily shows arrive as season 0, episode 0 with the air date in the name.
 * Filing them by year, and by month and day within it, keeps each show apart
 * and in order.
 */
function fromAirDate(row) {
    if (Number(row.season) || Number(row.episode)) return null;
    const match = AIR_DATE.exec(row.title ?? "");
    if (!match) return null;
    const [, year, month, day] = match;
    return { season: Number(year), episode: Number(month) * 100 + Number(day), airDate: `${year}-${month}-${day}` };
}

function normalise(row) {
    return {
        season: Number(row.season) || 0,
        episode: Number(row.episode) || 0,
        title: typeof row.title === "string" ? row.title : "",
        quality: parseQuality(row.title),
        source: parseSource(row.title),
        // Built from the hash rather than taken from magnet_url, which could name
        // any tracker or peer address for the viewer's torrent client to contact.
        magnet: toMagnet(row.hash, row.title),
        seeds: Number(row.seeds) || 0,
        peers: Number(row.peers) || 0,
        sizeBytes: Number(row.size_bytes) || 0,
        ...fromAirDate(row),
    };
}

/** Pages asked for at once when the first one says there are more. */
const PAGE_CONCURRENCY = 4;

/**
 * Fetch every episode torrent for a series, paging until a short page arrives
 * or MAX_PAGES is reached. Rejects on network failure so the caller can report
 * it rather than waiting forever. A later page failing keeps the pages already
 * fetched and calls `onPartial`.
 *
 * `torrents_count` in the answer only decides how many pages are asked for
 * together, never when to stop, so a wrong count costs time and not results.
 */
export async function fetchSeriesTorrents(imdbID, { fetchJsonImpl = fetchJson, maxPages = MAX_PAGES, onPartial } = {}) {
    const numericId = String(imdbID).replace(/[^0-9]/g, "");
    const collected = [];
    let expectedPages = 1;

    for (let page = 1; page <= maxPages;) {
        const size = Math.min(PAGE_CONCURRENCY, maxPages - page + 1, Math.max(1, expectedPages - page + 1));
        const batch = await Promise.allSettled(
            Array.from({ length: size }, async (_, index) =>
                fetchJsonImpl(`${EZTV_BASE}?limit=${PAGE_SIZE}&imdb_id=${numericId}&page=${page + index}`),
            ),
        );
        page += size;

        for (const { status, value: payload, reason } of batch) {
            if (status === "rejected") {
                if (collected.length === 0) throw reason;
                onPartial?.(reason);
                return collected;
            }
            const rows = Array.isArray(payload?.torrents) ? payload.torrents : [];
            for (const row of rows.slice(0, PAGE_SIZE)) {
                const torrent = row && normalise(row);
                if (torrent?.magnet) collected.push(torrent);
            }
            if (rows.length < PAGE_SIZE) return collected;
            expectedPages = Math.ceil(Number(payload.torrents_count) / PAGE_SIZE) || 1;
        }
    }

    return collected;
}
