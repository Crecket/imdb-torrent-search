import { formatBytes } from "../shared/format.js";
import { MOVIE_PER_QUALITY, limitPerQuality } from "../shared/limits.js";
import {
    QUALITIES,
    compareVersions,
    pickBest,
    qualityKey,
    qualityLabel,
    qualityRank,
    releaseTags,
} from "../shared/releases.js";
import { isSafeUrl } from "../shared/urls.js";

/**
 * Every node here is built with createElement and filled with textContent.
 * The MV2 implementation concatenated API and user strings into innerHTML,
 * which let an EZTV episode title or a user-supplied icon URL execute script
 * in the content-script context.
 *
 * Nothing here listens for events: a control names what it does in
 * `data-action` and `data-value`, and the panel handles them in one place.
 */

const GB = 1024 ** 3;

function el(tag, { text, className, attrs, action, value } = {}, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    for (const [key, attribute] of Object.entries(attrs ?? {})) node.setAttribute(key, attribute);
    if (action) node.dataset.action = action;
    if (value !== undefined) node.dataset.value = String(value);
    node.append(...children.filter(Boolean));
    return node;
}

const SVG = "http://www.w3.org/2000/svg";
const ICONS = {
    magnet: ["M6.5 8.5V13a5.5 5.5 0 0 0 11 0V8.5M6.5 3v3.5M17.5 3v3.5"],
    copy: ["M9 11a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2z", "M5 15V5a1 1 0 0 1 1-1h9"],
    close: ["M6 6l12 12M18 6L6 18"],
    settings: ["M4 7h10M18 7h2M4 17h2M10 17h10", "M14 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0"],
    refresh: ["M20 11a8 8 0 1 0-2 6M20 5v6h-6"],
    expand: ["M6 9l6 6 6-6"],
    done: ["M5 12l5 5 9-10"],
};

export function icon(name) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", `its-icon its-icon-${name}`);
    for (const d of ICONS[name]) {
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", d);
        svg.append(path);
    }
    return svg;
}

export function iconButton(name, label, action, value, attrs) {
    return el(
        "button",
        {
            className: "its-icon-button",
            attrs: { type: "button", "aria-label": label, title: label, ...attrs },
            action,
            value,
        },
        icon(name),
    );
}

const sizeOf = (torrent) => torrent.size || formatBytes(torrent.sizeBytes);

/** Tooltip for a download: the release name and what is known about it. */
export function describeTorrent(torrent) {
    if (!torrent) return "";

    const parts = [];
    if (torrent.seeds) parts.push(`${torrent.seeds} seeder${torrent.seeds === 1 ? "" : "s"}`);

    // An estimated pack size says what it was estimated from, so nobody has to
    // guess whether "~12 GB" is the download or one episode.
    const size = sizeOf(torrent);
    if (size && torrent.sizeIsEstimate && torrent.episodes) {
        parts.push(`${size} (${torrent.episodes} × ${formatBytes(torrent.episodeSizeBytes)})`);
    } else if (size) {
        parts.push(size);
    }
    if (torrent.sizeIsPerFile) parts.push("one file of a larger torrent");
    if (torrent.source) parts.push(torrent.source);

    const name = torrent.title || "";
    if (!name) return parts.join(" · ");
    return parts.length > 0 ? `${name}\n${parts.join(" · ")}` : name;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (value, noun) => `${value} ${noun}${value === 1 ? "" : "s"}`;

/** Human-readable age for a cached result. */
export function formatAge(ms) {
    if (!Number.isFinite(ms) || ms < MINUTE) return "just now";
    if (ms < HOUR) return `${plural(Math.floor(ms / MINUTE), "minute")} ago`;
    if (ms < DAY) return `${plural(Math.floor(ms / HOUR), "hour")} ago`;
    return `${plural(Math.floor(ms / DAY), "day")} ago`;
}

export function renderMessage(text, retry) {
    return el(
        "div",
        { className: "its-message" },
        el("p", { text }),
        retry &&
            el("button", { className: "its-text-button", text: "Try again", attrs: { type: "button" }, action: retry }),
    );
}

function seeders(count = 0, withWord = false) {
    const level = count >= 100 ? "high" : count >= 20 ? "medium" : "low";
    const node = el("span", {
        className: "its-seeders",
        text: withWord ? plural(count, "seeder") : count,
        attrs: { title: plural(count, "seeder") },
    });
    node.dataset.level = level;
    return node;
}

/** A link that hands the magnet to the torrent app; ticked once used. */
function downloadLink(torrent, { id, opened, label, text }) {
    if (!isSafeUrl(torrent?.magnet)) return null;
    const isOpened = opened.has(id);
    return el(
        "a",
        {
            className: `${text ? "its-main-button" : "its-square-button"}${isOpened ? " its-opened" : ""}`,
            attrs: {
                href: torrent.magnet,
                rel: "noopener noreferrer",
                title: describeTorrent(torrent),
                ...(!text && { "aria-label": isOpened ? `${label} (opened before)` : label }),
            },
            action: "open",
            value: id,
        },
        icon(isOpened ? "done" : "magnet"),
        text && el("span", { text: isOpened ? "Open again" : text }),
    );
}

function choices(name, options, selected, action) {
    return el(
        "div",
        { className: `its-choices its-${action}`, attrs: { role: "group", "aria-label": name } },
        ...options.map(({ value, text }) =>
            el("button", {
                text,
                attrs: { type: "button", "aria-pressed": String(value === selected) },
                action,
                value,
            }),
        ),
    );
}

export const renderQualities = (selected) =>
    choices(
        "Quality",
        QUALITIES.map((value) => ({ value, text: qualityLabel(value) })),
        selected,
        "quality",
    );

/** The recommended download, large, with its one main button. */
function card({ heading, torrent, reason, id, opened }) {
    return el(
        "section",
        { className: "its-best" },
        el(
            "p",
            { className: "its-best-title" },
            el("strong", { text: heading }),
            el("span", { className: "its-best-size", text: sizeOf(torrent) }),
        ),
        el("p", { className: "its-best-reason" }, el("span", { text: reason }), seeders(torrent.seeds, true)),
        el("p", { className: "its-release", text: torrent.title ?? "" }),
        el(
            "div",
            { className: "its-actions" },
            downloadLink(torrent, { id, opened, text: "Open in torrent app" }),
            el(
                "button",
                {
                    className: "its-square-button",
                    attrs: { type: "button", "aria-label": "Copy magnet link", title: "Copy magnet link" },
                    action: "copy",
                    value: torrent.magnet,
                },
                icon("copy"),
            ),
        ),
    );
}

function reasonFor(torrent, { quality, maxSizeGB }) {
    const label = qualityLabel(quality);
    if (!torrent.seeds) return "Nobody is sharing this right now";
    if (torrent.foreign) return "Only dubbed or foreign versions found";
    if (qualityKey(torrent.quality) !== quality) return `No suitable ${label} version, so the closest`;
    if (maxSizeGB > 0 && torrent.sizeBytes > maxSizeGB * GB) return `No ${label} version under ${maxSizeGB} GB`;
    if (torrent.sizeIsPerFile) return `Most seeded ${label}, inside a larger torrent`;
    return maxSizeGB > 0 ? `Most seeded ${label} under ${maxSizeGB} GB` : `Most seeded ${label}`;
}

const heading = (text, count) =>
    el("h2", { className: "its-heading" }, el("span", { text }), el("span", { text: count }));

const infoHash = (magnet) => /btih:([0-9a-f]{40})/i.exec(magnet ?? "")?.[1].toLowerCase() ?? magnet;

export const movieId = (imdbID, torrent) => `${imdbID}:${infoHash(torrent.magnet)}`;
export const episodeId = (imdbID, season, episode) => `${imdbID}:${season}:${episode}`;
export const packId = (imdbID, season) => `${imdbID}:${season}:pack`;

/** Versions listed before "Show more". */
const FIRST_VERSIONS = 5;

export function renderMovie(torrents, { imdbID, quality, maxSizeGB = 0, opened = new Set(), showAll = false }) {
    const usable = (torrents ?? []).filter((torrent) => isSafeUrl(torrent?.magnet));
    if (usable.length === 0) return [renderMessage("No torrents were found. You can still search the sites below.")];

    const best = pickBest(usable, { quality, maxBytes: maxSizeGB > 0 ? maxSizeGB * GB : Infinity });
    const others = limitPerQuality(
        usable.filter((torrent) => torrent !== best),
        MOVIE_PER_QUALITY,
    ).sort(compareVersions(quality));
    const shown = showAll ? others : others.slice(0, FIRST_VERSIONS);

    return [
        renderQualities(quality),
        card({
            heading: qualityLabel(best.quality),
            torrent: best,
            reason: reasonFor(best, { quality, maxSizeGB }),
            id: movieId(imdbID, best),
            opened,
        }),
        others.length > 0 && heading("Other versions", others.length),
        others.length > 0 &&
            el(
                "ul",
                { className: "its-list" },
                ...shown.map((torrent) =>
                    el(
                        "li",
                        { className: "its-version", attrs: { title: torrent.title ?? "" } },
                        el("strong", { text: qualityLabel(torrent.quality) }),
                        el(
                            "div",
                            { className: "its-details" },
                            el("span", { text: sizeOf(torrent) || "Unknown size" }),
                            // An unrecognised quality leaves only the name to go on.
                            el("span", {
                                className: "its-tags",
                                text:
                                    releaseTags(torrent).join(" · ") ||
                                    (qualityKey(torrent.quality) === "unknown" ? torrent.title : ""),
                            }),
                        ),
                        seeders(torrent.seeds),
                        downloadLink(torrent, {
                            id: movieId(imdbID, torrent),
                            opened,
                            label: `Open ${torrent.title || qualityLabel(torrent.quality)}`,
                        }),
                    ),
                ),
            ),
        others.length > FIRST_VERSIONS &&
            el("button", {
                className: "its-text-button",
                text: showAll ? "Show fewer" : `Show ${others.length - FIRST_VERSIONS} more`,
                attrs: { type: "button" },
                action: "more",
            }),
    ].filter(Boolean);
}

/** Group a flat torrent list into seasons and episodes, numerically sorted. */
export function groupEpisodes(torrents) {
    const seasons = new Map();

    for (const torrent of torrents) {
        if (!isSafeUrl(torrent?.magnet)) continue;

        if (!seasons.has(torrent.season)) seasons.set(torrent.season, new Map());
        const episodes = seasons.get(torrent.season);

        if (!episodes.has(torrent.episode)) {
            episodes.set(torrent.episode, { season: torrent.season, episode: torrent.episode, torrents: [] });
        }
        episodes.get(torrent.episode).torrents.push(torrent);
    }

    return [...seasons.entries()]
        .sort(([a], [b]) => a - b)
        .map(([season, episodes]) => ({
            season,
            episodes: [...episodes.values()]
                .sort((a, b) => a.episode - b.episode)
                .map((entry) => ({
                    ...entry,
                    torrents: entry.torrents.sort(
                        (a, b) => qualityRank(b.quality) - qualityRank(a.quality) || (b.seeds ?? 0) - (a.seeds ?? 0),
                    ),
                })),
        }));
}

/** Anything above this is a year, as used for daily shows. */
export const MAX_SEASON = 99;

/**
 * Every season the picker should offer: those with torrents, those Cinemeta
 * names (`known`, as [{ season, count }]) and `extra`, the one asked for.
 * Gaps are filled in rather than skipped, since a season that is not offered
 * cannot be reached at all, except between years.
 */
export function listSeasons(grouped, known = [], extra) {
    const present = [...grouped.map(({ season }) => season), ...known.map(({ season }) => season)];
    const numbered = [...present, Number.isFinite(extra) ? extra : 0].filter((season) => season <= MAX_SEASON);
    const highest = Math.max(0, ...numbered);
    const filled = Array.from({ length: highest }, (_, index) => index + 1);
    return [...new Set([...present, ...filled])].sort((a, b) => a - b);
}

const seasonText = (season) => (season === 0 ? "Specials" : season > MAX_SEASON ? String(season) : `Season ${season}`);

/** Seasons shown as buttons; a longer list becomes a menu. */
const MAX_SEASON_BUTTONS = 4;

function seasonPicker(seasons, selected) {
    if (seasons.length <= MAX_SEASON_BUTTONS) {
        return choices(
            "Season",
            seasons.map((value) => ({ value, text: seasonText(value) })),
            selected,
            "season",
        );
    }
    const select = el(
        "select",
        { className: "its-select", attrs: { "aria-label": "Season" }, action: "season" },
        ...seasons.map((season) => el("option", { text: seasonText(season), attrs: { value: String(season) } })),
    );
    select.value = String(selected);
    return el("div", { className: "its-select-wrap" }, select);
}

function renderPack({ imdbID, season, quality, packs, opened }) {
    if (!packs) return null;
    if (packs.status === "loading" && !packs.data)
        return el("p", { className: "its-note", text: "Looking for whole seasons…" });
    if (packs.status === "error") {
        return el("p", { className: "its-note", text: "Whole-season downloads could not be loaded." });
    }

    const usable = packs.data.filter((pack) => isSafeUrl(pack?.magnet));
    // A pack of several seasons is a far larger download than was asked for.
    const single = usable.filter((pack) => !pack.multiSeason);
    const best = pickBest(single, { quality }) ?? pickBest(usable, { quality });
    if (!best) return el("p", { className: "its-note", text: "No whole-season download was found." });

    const label = qualityLabel(best.quality);
    return card({
        heading: best.multiSeason ? "Several seasons" : `Whole ${seasonText(season).toLowerCase()}`,
        torrent: best,
        reason: best.foreign
            ? `${label}, dubbed or foreign`
            : qualityKey(best.quality) === "unknown"
              ? "Unknown quality"
              : label,
        id: packId(imdbID, season),
        opened,
    });
}

function renderEpisode(entry, { imdbID, season, quality, opened, isExpanded, isLoading }) {
    const id = episodeId(imdbID, season, entry.episode);
    const best = pickBest(entry.torrents, { quality });
    const airDate = entry.torrents[0]?.airDate;
    const name = entry.name ?? airDate ?? (entry.episode === 0 ? "Special" : `Episode ${entry.episode}`);
    const number = el("span", { className: "its-number", text: airDate ? "" : entry.episode });

    if (!best) {
        return el(
            "li",
            { className: "its-episode its-missing" },
            number,
            el(
                "div",
                { className: "its-details" },
                el("strong", { text: name }),
                el("span", { className: "its-tags", text: isLoading ? "Searching…" : "No torrents found" }),
            ),
        );
    }

    const others = entry.torrents.filter((torrent) => torrent !== best).sort(compareVersions(quality));
    const facts = [
        qualityLabel(best.quality),
        sizeOf(best),
        best.sizeIsPerFile && "inside a pack",
        best.foreign && "dubbed",
    ];

    return el(
        "li",
        { className: `its-episode${opened.has(id) ? " its-seen" : ""}` },
        number,
        el(
            "div",
            { className: "its-details" },
            el("strong", { text: name }),
            el(
                "span",
                { className: "its-tags" },
                el("span", { text: facts.filter(Boolean).join(" · ") }),
                seeders(best.seeds),
            ),
        ),
        others.length > 0
            ? iconButton("expand", `Other versions of ${name}`, "expand", entry.episode, {
                  "aria-expanded": String(isExpanded),
              })
            : el("span"),
        downloadLink(best, { id, opened, label: `Open ${name}` }),
        isExpanded &&
            el(
                "ul",
                { className: "its-others" },
                ...others.map((torrent) =>
                    el(
                        "li",
                        {},
                        el(
                            "a",
                            {
                                attrs: {
                                    href: torrent.magnet,
                                    rel: "noopener noreferrer",
                                    title: describeTorrent(torrent),
                                },
                                action: "open",
                                value: id,
                            },
                            el("span", {
                                text: [qualityLabel(torrent.quality), sizeOf(torrent), ...releaseTags(torrent)]
                                    .filter(Boolean)
                                    .join(" · "),
                            }),
                            seeders(torrent.seeds),
                        ),
                    ),
                ),
            ),
    );
}

/**
 * One season of a series. `fill` is the lookup for what EZTV lacks
 * ({ status, data, episodes, partial, truncated }) and `packs` the one for
 * whole seasons; either is undefined when it does not apply.
 */
export function renderSeries({
    imdbID,
    seasons,
    season,
    episodes: found,
    fill,
    packs,
    quality,
    opened = new Set(),
    expanded = new Set(),
}) {
    const isLoading = fill?.status === "loading";
    const byNumber = new Map(found.map((entry) => [entry.episode, { ...entry }]));
    for (const { episode, name } of fill?.episodes ?? []) {
        const entry = byNumber.get(episode) ?? { episode, torrents: [] };
        byNumber.set(episode, { ...entry, name });
    }
    const episodes = [...byNumber.values()].sort((a, b) => a.episode - b.episode);
    const available = episodes.filter((entry) => entry.torrents.length > 0).length;

    let note = null;
    if (isLoading) note = el("p", { className: "its-note", text: "Looking for more episodes…" });
    else if (fill?.status === "error") note = renderMessage("Some episodes could not be looked up.", "retry");
    else if (fill?.partial) note = renderMessage("Some episodes could not be loaded.", "retry");
    else if (fill?.truncated) {
        note = el("p", { className: "its-note", text: "Older episodes of this season were not looked up." });
    } else if (episodes.length === 0) note = renderMessage("No episodes were found for this season.");

    return [
        seasonPicker(seasons, season),
        renderQualities(quality),
        renderPack({ imdbID, season, quality, packs, opened }),
        episodes.length > 0 &&
            heading(
                "Episodes",
                available === episodes.length || isLoading ? episodes.length : `${available} of ${episodes.length}`,
            ),
        episodes.length > 0 &&
            el(
                "ul",
                { className: "its-list" },
                ...episodes.map((entry) =>
                    renderEpisode(entry, {
                        imdbID,
                        season,
                        quality,
                        opened,
                        isExpanded: expanded.has(entry.episode),
                        isLoading,
                    }),
                ),
            ),
        note,
    ].filter(Boolean);
}

export function renderLinks(sites) {
    const safe = (sites ?? []).filter((site) => site && isSafeUrl(site.url));
    if (safe.length === 0) return [];
    return [
        el("span", { text: "Search on" }),
        ...safe.map((site) =>
            el("a", {
                text: site.label ?? site.url,
                attrs: { href: site.url, target: "_blank", rel: "noopener noreferrer" },
            }),
        ),
    ];
}
