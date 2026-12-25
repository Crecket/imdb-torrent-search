import { fetchJson } from "../http.js";
import { toMagnet } from "../magnet.js";
import { formatBytes } from "../../shared/format.js";
import { readAudio } from "../../shared/releases.js";
import { fetchEpisodeList } from "./cinemeta.js";
import { parseSource } from "./eztv.js";

/**
 * Torrentio (a Stremio addon) indexes many trackers keyed directly by IMDb id
 * and answers in ~100ms, where the surviving YTS mirror routinely takes 20s or
 * times out outright. It is the primary movie source for that reason.
 */
export const TORRENTIO_BASE = "https://torrentio.strem.fun";

const QUALITY_RANK = { "2160p": 5, "1440p": 4, "1080p": 3, "720p": 2, "480p": 1, "360p": 0, unknown: -1 };

// An explicit resolution wins: "UHD BDRip 1080p" is a 1080p file.
const RESOLUTION = /\b(2160p|1440p|1080p|720p|480p|360p)\b/i;
const ULTRA_HD = /\b(4k|uhd)\b/i;

const SIZE_UNITS = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };

function readQuality(text) {
    const match = RESOLUTION.exec(text ?? "");
    if (match) return match[1].toLowerCase();
    // Torrentio labels 4K/UHD releases inconsistently; normalise to 2160p so
    // they sort and display alongside everything else.
    return ULTRA_HD.test(text ?? "") ? "2160p" : null;
}

function toBytes(size) {
    const match = /([\d.]+)\s*(KB|MB|GB|TB)/i.exec(size ?? "");
    if (!match) return 0;
    return Math.round(Number(match[1]) * (SIZE_UNITS[match[2].toUpperCase()] ?? 0));
}

const STATS_MARKER = /[\u{1F464}\u{1F4BE}\u2699]/u;

/**
 * A Torrentio title reads "<release>\n[<matched file>\n]<stats>...". The file
 * line appears only when the stream points at one file inside a multi-file
 * torrent, and 💾 then measures that file rather than the whole download.
 */
function splitTitle(title) {
    const lines = typeof title === "string" ? title.split("\n") : [];
    const release = lines[0] ?? "";
    const second = lines[1] ?? "";
    return { release, file: second && !STATS_MARKER.test(second) ? second : "" };
}

/** Turn one Torrentio stream into the shared torrent shape, or null if unusable. */
export function parseStream(stream) {
    const { release, file } = splitTitle(stream?.title);

    const magnet = toMagnet(stream?.infoHash, release);
    if (!magnet) return null;

    const title = typeof stream.title === "string" ? stream.title : "";

    const seeds = Number(/👤\s*(\d+)/.exec(title)?.[1]) || 0;
    const size = /💾\s*([\d.]+\s*[KMGT]B)/i.exec(title)?.[1] ?? "";
    const source = /⚙️\s*([^\s\n]+)/.exec(title)?.[1] ?? "";

    return {
        // The release name is the only thing distinguishing entries whose
        // quality could not be parsed; it feeds the tooltip and info icon.
        title: release,
        file,
        quality: readQuality(release) ?? readQuality(stream.name) ?? "unknown",
        type: source,
        source,
        size,
        sizeBytes: toBytes(size),
        sizeIsPerFile: Boolean(file),
        seeds,
        peers: 0, // Torrentio reports seeders only
        magnet,
        ...readAudio(title),
    };
}

// "S02 [ E01 - 08 ]", "S01E01-E04", "Episodes 1-8". The leading E/EP keeps the
// year in "(2020-2021)" and the channel count in "5.1" out of the match.
const EPISODE_RANGE = /\b(?:EP?|Episodes?\s*)(\d{1,3})\s*(?:-|–|~|to)\s*(?:EP?)?(\d{1,3})\b/i;

/** How many episodes a release name claims to cover, or null when it says nothing. */
export function countEpisodes(name) {
    const match = EPISODE_RANGE.exec(name ?? "");
    if (!match) return null;
    const total = Number(match[2]) - Number(match[1]) + 1;
    return total >= 2 && total <= 200 ? total : null;
}

const SEASON_RANGE = /\b(?:S|Seasons?\s*)(\d{1,2})\s*(?:-|–|~|to)\s*(?:S|Season\s*)?(\d{1,2})\b/i;
const SINGLE_SEASON = /\bS\d{1,2}\b|\bSeason\s*\d{1,2}\b/i;

/** True when a pack covers several seasons ("S01-S08", or "Complete" naming no season). */
export function isMultiSeasonPack(name) {
    const range = SEASON_RANGE.exec(name ?? "");
    if (range) return Number(range[2]) > Number(range[1]);
    return /\bComplete\b/i.test(name ?? "") && !SINGLE_SEASON.test(name);
}

/**
 * Give a pack a size describing the download rather than one episode.
 *
 * Torrentio never reports a multi-file torrent's total, so the best available
 * figure is the matched episode multiplied by the season's episode count —
 * marked "~" because episodes are not all the same size. With no count to go
 * on, the per-episode figure is labelled as such rather than passed off as the
 * download size, which is what made a 1.51 GB label pull a whole 2160p season.
 */
function withPackSize(pack, episodeCount) {
    if (!pack.sizeIsPerFile) return pack;

    // One season's episode count says nothing about an eight-season download.
    const episodes = isMultiSeasonPack(pack.title)
        ? null
        : (countEpisodes(pack.title) ?? (episodeCount > 1 ? episodeCount : null));
    if (!episodes || pack.sizeBytes <= 0) {
        return { ...pack, size: pack.size ? `${pack.size}/ep` : "" };
    }

    const sizeBytes = pack.sizeBytes * episodes;
    return {
        ...pack,
        episodes,
        episodeSizeBytes: pack.sizeBytes,
        sizeBytes,
        size: `~${formatBytes(sizeBytes)}`,
        sizeIsPerFile: false,
        sizeIsEstimate: true,
    };
}

const EPISODE_MARKER = /S\d{1,2}[\s.]*EP?\d{1,3}|\bSeason\s*\d{1,2}\W*Episode\s*\d{1,3}\b|\b\d{1,2}x\d{2}\b/i;
const SEASON_MARKER = /\bS\d{1,2}(?:\s*-\s*S?\d{1,2})?\b|\bSeason\s*\d{1,2}\b|\bComplete\b/i;

/**
 * True for a release covering a whole season rather than one episode.
 *
 * EZTV's per-IMDb endpoint returns no season packs at all, so Torrentio's
 * series endpoint is the only source for them. A pack names a season but no
 * individual episode.
 */
export function isSeasonPack(name) {
    if (typeof name !== "string" || name.trim() === "") return false;
    if (EPISODE_MARKER.test(name)) return false;
    return SEASON_MARKER.test(name);
}

/**
 * Season packs for one season. Torrentio keys series streams by episode, so we
 * ask for episode 1 and keep only the entries that cover the whole season.
 */
export async function fetchSeasonPacks(imdbID, season, { fetchJsonImpl = fetchJson, episodeCount } = {}) {
    const id = `${encodeURIComponent(imdbID)}:${Number(season)}:1`;
    const payload = await fetchJsonImpl(`${TORRENTIO_BASE}/stream/series/${id}.json`, {
        retries: 1,
        timeoutMs: 10000,
    });

    const streams = Array.isArray(payload?.streams) ? payload.streams : [];

    return streams
        .filter((stream) => isSeasonPack(splitTitle(stream?.title).release))
        .map(parseStream)
        .filter(Boolean)
        .map((pack) => withPackSize(pack, episodeCount))
        .map((pack) => (isMultiSeasonPack(pack.title) ? { ...pack, multiSeason: true } : pack))
        .sort((a, b) => (QUALITY_RANK[b.quality] ?? -1) - (QUALITY_RANK[a.quality] ?? -1) || b.seeds - a.seeds);
}

export async function fetchMovieTorrents(imdbID, { fetchJsonImpl = fetchJson } = {}) {
    const url = `${TORRENTIO_BASE}/stream/movie/${encodeURIComponent(imdbID)}.json`;
    const payload = await fetchJsonImpl(url, { retries: 1, timeoutMs: 10000 });

    const streams = Array.isArray(payload?.streams) ? payload.streams : [];

    return streams
        .map(parseStream)
        .filter(Boolean)
        .map((torrent) =>
            // One film out of a collection: the download is bigger than this.
            torrent.sizeIsPerFile && torrent.size ? { ...torrent, size: `${torrent.size}/file` } : torrent,
        )
        .sort((a, b) => (QUALITY_RANK[b.quality] ?? -1) - (QUALITY_RANK[a.quality] ?? -1) || b.seeds - a.seeds);
}

/** Most episodes looked up for one season, newest first. Soaps and daily shows
 *  run to 250 a season, at a request each. */
export const MAX_EPISODES = 60;

/** Episode requests in flight at once; enough to finish a long show in seconds
 *  without hammering Torrentio. */
const EPISODE_CONCURRENCY = 6;

/**
 * One season's episodes, and the torrents of those not in `have`, in EZTV's row
 * shape so the same list renders either source. Returns { data, episodes,
 * truncated }: `episodes` names what the season holds, and `truncated` says that
 * older episodes were left out.
 *
 * Torrentio keys series streams by episode, so the episode list comes from
 * Cinemeta and each episode is a request of its own. Season packs are dropped:
 * they already have their own row. A failed episode is skipped rather than
 * failing the season, unless every episode fails; `onPartial` reports it.
 */
export async function fetchEpisodeTorrents(
    imdbID,
    season,
    {
        fetchJsonImpl = fetchJson,
        listEpisodes = fetchEpisodeList,
        concurrency = EPISODE_CONCURRENCY,
        have = [],
        onPartial,
    } = {},
) {
    const listed = (await listEpisodes(imdbID)).filter((entry) => entry.season === season);
    const known = new Set(have);
    const missing = listed.filter(({ episode }) => !known.has(episode));
    const episodes = missing.slice(-MAX_EPISODES);
    const collected = [];
    let failures = 0;
    let succeeded = 0;
    let throttled = false;
    let lastError;
    let next = 0;

    const fetchEpisode = async ({ episode }) => {
        const id = `${encodeURIComponent(imdbID)}:${season}:${episode}`;
        const payload = await fetchJsonImpl(`${TORRENTIO_BASE}/stream/series/${id}.json`, {
            retries: 1,
            timeoutMs: 10000,
        });
        const streams = Array.isArray(payload?.streams) ? payload.streams : [];

        for (const stream of streams) {
            if (isSeasonPack(splitTitle(stream?.title).release)) continue;
            const parsed = parseStream(stream);
            if (!parsed) continue;
            collected.push({
                season,
                episode,
                title: parsed.title,
                quality: parsed.quality,
                // ⚙️ names the tracker; the episode table shows the release
                // source (WEB, HDTV...) as EZTV rows do.
                source: parseSource(parsed.title),
                magnet: parsed.magnet,
                seeds: parsed.seeds,
                peers: parsed.peers,
                sizeBytes: parsed.sizeBytes,
                ...(parsed.sizeIsPerFile && { sizeIsPerFile: true }),
                ...(parsed.foreign && { foreign: true, languages: parsed.languages }),
            });
        }
    };

    const worker = async () => {
        while (next < episodes.length && !throttled) {
            const target = episodes[next];
            next += 1;
            try {
                await fetchEpisode(target);
                succeeded += 1;
            } catch (error) {
                failures += 1;
                lastError = error;
                // Asking on after a 429 only prolongs the block.
                if (error.status === 429) throttled = true;
            }
        }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, episodes.length) }, worker));

    if (failures > 0 && succeeded === 0) throw lastError;
    if (failures > 0) onPartial?.(lastError);

    const wanted = new Set(episodes);
    return {
        data: collected,
        episodes: listed
            .filter((entry) => wanted.has(entry) || known.has(entry.episode))
            .map(({ episode, name }) => ({ episode, ...(name && { name }) })),
        truncated: missing.length > episodes.length,
    };
}
