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

/**
 * Series lookup: EZTV's episodes, or failing that just the list of seasons.
 *
 * EZTV returns a whole show in a few paged requests, but it is blocked outright
 * in some countries (HTTP 451) and misses some shows. Torrentio needs one
 * request per episode — hundreds for a long show — so the fallback only names
 * the seasons, and each one is loaded when the viewer selects it.
 *
 * `onFailure` is called for each source that fails, so the caller can tell
 * "nothing exists" from "nothing found while a source was down".
 */
export async function fetchSeriesTorrents(
    imdbID,
    { eztv = fromEztv, listEpisodes = fetchEpisodeList, onFailure } = {},
) {
    let eztvError;
    try {
        let partial = false;
        const data = await eztv(imdbID, { onPartial: () => (partial = true) });
        if (data.length > 0) return { data, partial };
    } catch (error) {
        logger.debug(`eztv failed for ${imdbID}`, error);
        eztvError = error;
        onFailure?.(error);
    }

    try {
        return { data: [], seasons: countSeasons(await listEpisodes(imdbID)) };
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
