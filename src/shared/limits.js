/** Releases listed per quality tier. Movies get one more than episodes: a film
 *  has a single row per release, where a season lists every episode. */
export const MOVIE_PER_QUALITY = 3;

/** Films kept per quality. More than are listed, because the recommended one
 *  depends on the viewer's size limit, which can rule out the best seeded. */
export const MOVIE_STORED_PER_QUALITY = 10;

export const EPISODE_PER_QUALITY = 2;

/** A seeded torrent of just this title beats a pack that merely contains it. */
const isDedicated = (torrent) => !torrent.sizeIsPerFile && (torrent.seeds ?? 0) > 0;

/**
 * Keep only the best few releases of each quality: torrents of just this title
 * first, then those with original or English audio, then the best seeded.
 *
 * Torrentio can return 50+ streams for one film and 60+ for one episode, most
 * of them near-duplicates at the same quality. Showing every one buries the
 * useful entries.
 */
export function limitPerQuality(torrents, max = EPISODE_PER_QUALITY) {
    const buckets = new Map();

    for (const torrent of torrents ?? []) {
        const key = torrent.quality ?? "unknown";
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(torrent);
    }

    const kept = new Set();
    for (const bucket of buckets.values()) {
        bucket.sort(
            (a, b) =>
                isDedicated(b) - isDedicated(a) ||
                Boolean(a.foreign) - Boolean(b.foreign) ||
                (b.seeds ?? 0) - (a.seeds ?? 0),
        );
        for (const torrent of bucket.slice(0, max)) kept.add(torrent);
    }

    // Preserve the incoming order (already sorted by quality) rather than
    // regrouping, so the table still reads best-quality-first.
    return (torrents ?? []).filter((torrent) => kept.has(torrent));
}

/** limitPerQuality applied to each episode of a flat episode list. */
export function limitPerEpisode(torrents) {
    const episodes = new Map();
    for (const torrent of torrents) {
        const key = `${torrent.season}:${torrent.episode}`;
        if (!episodes.has(key)) episodes.set(key, []);
        episodes.get(key).push(torrent);
    }
    return [...episodes.values()].flatMap((rows) => limitPerQuality(rows));
}
