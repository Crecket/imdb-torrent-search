import { expandTemplate, isSafeUrl } from "./urls.js";

/**
 * Built-in search shortlinks. `only` limits a site to the kind of title it has.
 *
 * rarbg.to (shut down 2023), extratorrent, ibit.to, aiosearch.com and yts.mx
 * were all dropped: they no longer resolve.
 */
export const SEARCH_SITES = [
    {
        id: "tpb",
        label: "The Pirate Bay",
        build: ({ query }) => `https://thepiratebay.org/search.php?q=${query}`,
    },
    {
        id: "1337x",
        label: "1337x",
        build: ({ query }) => `https://1337x.to/search/${query}/1/`,
    },
    {
        id: "yts",
        label: "YTS",
        only: "movie",
        // The address YTS's own API gives for its films.
        build: ({ encodedTitle }) => `https://yts.pw/browse-movies/${encodedTitle}/all/all/0/latest/0/all`,
    },
    {
        id: "eztv",
        label: "EZTV",
        only: "series",
        build: ({ imdbID }) => `https://eztvx.to/search/${imdbID}`,
    },
    {
        id: "knaben",
        label: "Knaben",
        // Meta-search across many trackers, so it covers sites we do not list.
        build: ({ query }) => `https://knaben.org/search/${query}/0/1/seeders`,
    },
    {
        id: "torrentgalaxy",
        label: "TorrentGalaxy",
        build: ({ query }) => `https://torrentgalaxy.one/get-posts/keywords:${query}/`,
    },
];

/**
 * A title the way release names spell it: Latin accents dropped, apostrophes
 * removed, other punctuation as spaces. Other scripts are kept, since stripping
 * them would leave nothing to search for.
 */
function searchableTitle(title) {
    return String(title ?? "")
        .normalize("NFD")
        .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, "$1")
        .normalize("NFC")
        .replace(/['’‘`]/g, "")
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
        .trim();
}

/**
 * Build the full link list for a title: the built-in sites that suit it and are
 * not switched off, followed by the user's own templates. Anything that does
 * not expand to a safe URL is dropped rather than rendered.
 */
export function buildSearchLinks(info, customUrls = [], hiddenSites = []) {
    const encodedTitle = encodeURIComponent(searchableTitle(info?.title));
    const imdbID = info?.imdbID ?? "";
    const year = info?.year ?? "";
    const isSeries = info?.type === "series" || info?.type === "episode";

    // Release names of series rarely carry the year the show began, so
    // searching with it hides nearly every result.
    const query = year && !isSeries ? `${encodedTitle}%20${year}` : encodedTitle;

    const links = [];

    for (const site of SEARCH_SITES) {
        if (hiddenSites.includes(site.id)) continue;
        if (site.only && info?.type && site.only !== (isSeries ? "series" : "movie")) continue;
        const url = site.build({ encodedTitle, query, imdbID });
        if (isSafeUrl(url)) links.push({ label: site.label, url });
    }

    for (const entry of customUrls ?? []) {
        if (!entry || typeof entry.urlTemplate !== "string") continue;
        const url = expandTemplate(entry.urlTemplate, { name: encodedTitle, year, imdbID });
        if (isSafeUrl(url)) links.push({ label: hostLabel(url), url });
    }

    return links;
}

/** A site's name for people: its host without "www.". */
export function hostLabel(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}
