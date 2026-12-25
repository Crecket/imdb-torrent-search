import { fetchSeriesTorrents as fromEztv } from "./eztv.js";
import { fetchEpisodeList } from "./cinemeta.js";
import logger from "../../shared/logger.js";

/** Most seasons offered. The longest-running soaps have about seventy. */
export const MAX_SEASONS = 200;

/** Episode list to [{ season, count }], in season order. */
export function countSeasons(episodes) {
    const counts = new Map();
    for (const { season } of episodes) counts.set(season, (counts.get(season) ?? 0) + 1);
    return [...counts.entries()]
        .sort(([a], [b]) => a - b)
        .slice(0, MAX_SEASONS)
        .map(([season, count]) => ({ season, count }));
}

/** What a promise gives within `ms`, or undefined: EZTV's answer is worth
 *  showing without the season list. */
function settled(promise, ms) {
    let timer;
    const deadline = new Promise((resolve) => (timer = setTimeout(resolve, ms)));
    return Promise.race([promise.catch(() => undefined), deadline]).finally(() => clearTimeout(timer));
}

/**
 * Series lookup: EZTV's episodes, and the list of seasons from Cinemeta.
 *
 * EZTV returns a whole show in a few paged requests, but it is blocked outright
 * in some countries (HTTP 451) and misses many episodes. Torrentio needs one
 * request per episode — hundreds for a long show — so this only counts what each
 * season holds, and the gaps are filled when the viewer selects one.
 *
 * `onFailure` is called for each source that fails, so the caller can tell
 * "nothing exists" from "nothing found while a source was down".
 */
export async function fetchSeriesTorrents(
    imdbID,
    { eztv = fromEztv, listEpisodes = fetchEpisodeList, onFailure, graceMs = 4000 } = {},
) {
    const listing = Promise.resolve(listEpisodes(imdbID)).then(countSeasons);
    listing.catch(() => {}); // awaited below, or not needed

    let eztvError;
    try {
        let partial = false;
        const data = await eztv(imdbID, { onPartial: () => (partial = true) });
        if (data.length > 0) {
            // Daily shows are filed by date, which no numbered season matches.
            // One stray dated release does not make a show daily.
            const dated = data.filter((torrent) => torrent.airDate).length;
            if (dated > data.length / 2) return { data, partial };
            return { data, partial, seasons: await settled(listing, graceMs) };
        }
    } catch (error) {
        logger.debug(`eztv failed for ${imdbID}`, error);
        eztvError = error;
        onFailure?.(error);
    }

    try {
        return { data: [], seasons: await listing };
    } catch (error) {
        logger.debug(`cinemeta failed for ${imdbID}`, error);
        if (eztvError) {
            throw new Error(
                `Series lookup failed for ${imdbID} — eztv: ${eztvError.message}; cinemeta: ${error.message}`,
                { cause: error },
            );
        }
        onFailure?.(error);
        return { data: [], seasons: [] };
    }
}
