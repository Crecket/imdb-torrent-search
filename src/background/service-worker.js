import { MESSAGE_TYPES, OPEN_SETTINGS, ok, fail } from "../shared/messages.js";
import { fetchMovieTorrents } from "./providers/movies.js";
import { fetchSeriesTorrents } from "./providers/series.js";
import { fetchEpisodeTorrents, fetchSeasonPacks } from "./providers/torrentio.js";
import { cacheKey, isStale, readCache, writeCache } from "./cache.js";
import { MOVIE_STORED_PER_QUALITY, limitPerEpisode, limitPerQuality } from "../shared/limits.js";
import logger from "../shared/logger.js";
import "./diagnostics.js";

/**
 * Revalidations in progress, keyed by cache key. Two tabs opening the same
 * title — or the eager refresh below racing the content script's explicit
 * follow-up — must share one network request, not issue two.
 */
const inFlight = new Map();

/** Every lookup as { data, partial?, ... }, cut down to what the page can
 *  show: a popular title has hundreds of near-identical releases, and storing
 *  them all filled the storage quota with a single series. */
async function fetchFor({ type, imdbID, season, episodeCount, have }, onFailure) {
    if (type === MESSAGE_TYPES.SERIES) {
        const result = await fetchSeriesTorrents(imdbID, { onFailure });
        return { ...result, data: limitPerEpisode(result.data) };
    }
    if (type === MESSAGE_TYPES.EPISODES) {
        let partial = false;
        const result = await fetchEpisodeTorrents(imdbID, season, { have, onPartial: () => (partial = true) });
        return { ...result, data: limitPerEpisode(result.data), partial };
    }
    if (type === MESSAGE_TYPES.SEASON) {
        return { data: limitPerQuality(await fetchSeasonPacks(imdbID, season, { episodeCount }), 1) };
    }
    return { data: limitPerQuality(await fetchMovieTorrents(imdbID, { onFailure }), MOVIE_STORED_PER_QUALITY) };
}

/**
 * Fetch and cache. Neither half a result nor an empty one while a source was
 * down is the real answer, so they are never cached, and they must not replace
 * results we already have.
 */
async function fetchAndCache(lookup, key) {
    let sourceFailed = false;
    const { data, partial, ...extra } = await fetchFor(lookup, () => {
        sourceFailed = true;
    });

    if (partial || (data.length === 0 && sourceFailed)) {
        const previous = await readCache(key);
        if (previous?.data.length > 0) throw new Error("a torrent source is unavailable");
        if (partial || !extra.seasons?.length) return { ...extra, data, partial, fetchedAt: Date.now() };
    }
    return writeCache(key, data, undefined, extra);
}

function revalidate(lookup, key) {
    const existing = inFlight.get(key);
    if (existing) return existing;

    const promise = fetchAndCache(lookup, key).finally(() => inFlight.delete(key));

    inFlight.set(key, promise);
    return promise;
}

/** The popup under the toolbar icon where Chrome allows it (127 and up), or the
 *  same page in a tab. */
async function openSettings() {
    try {
        await chrome.action.openPopup();
    } catch {
        await chrome.runtime.openOptionsPage();
    }
    return null;
}

async function handle(request) {
    if (request?.type === OPEN_SETTINGS) return openSettings();
    if (!request || typeof request.imdbID !== "string") {
        throw new Error("Malformed request: missing imdbID");
    }

    const { type, imdbID, season } = request;
    // Only used to estimate season-pack sizes; a bad value is dropped, not fatal.
    const episodeCount =
        Number.isInteger(request.episodeCount) && request.episodeCount > 0 ? request.episodeCount : undefined;
    if (!Object.values(MESSAGE_TYPES).includes(type)) {
        throw new Error(`Unknown request type: ${type}`);
    }
    const perSeason = type === MESSAGE_TYPES.SEASON || type === MESSAGE_TYPES.EPISODES;
    if (perSeason && !Number.isInteger(season)) {
        throw new Error("Season lookups require an integer season");
    }

    // Pack sizes are computed from the episode count, so it is part of the key.
    let scope = imdbID;
    if (perSeason) scope += `:${season}`;
    if (type === MESSAGE_TYPES.SEASON) scope += `:${episodeCount ?? 0}`;
    // Only episodes the page does not have are looked up, so they are too.
    const have = Array.isArray(request.have) ? request.have.filter(Number.isInteger) : [];
    if (type === MESSAGE_TYPES.EPISODES) scope += `:${have.join(",")}`;
    const key = cacheKey(type, scope);
    const lookup = { type, imdbID, season, episodeCount, have };

    // Explicit refresh: the caller is already showing stale data and is willing
    // to wait for the network.
    if (request.revalidate) {
        const entry = await revalidate(lookup, key);
        return { ...entry, stale: false };
    }

    const cached = await readCache(key);
    if (cached) {
        const stale = isStale(cached);

        // Start the refresh now rather than after the caller's round trip; the
        // caller's follow-up request will join this same promise.
        if (stale) revalidate(lookup, key).catch(logger.error);

        return { ...cached, stale };
    }

    const entry = await revalidate(lookup, key);
    return { ...entry, stale: false };
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    logger.debug("request", request);

    // Every path calls sendResponse exactly once. The MV2 version left the
    // caller hanging on any failure, which showed up as a permanent "Loading…".
    handle(request)
        .then((payload) => sendResponse(ok(payload)))
        .catch((error) => {
            logger.error(error);
            sendResponse(fail(error));
        });

    return true; // keep the message channel open for the async reply
});
