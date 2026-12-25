import { MESSAGE_TYPES, OPEN_SETTINGS, sendMessage } from "../shared/messages.js";
import { buildSearchLinks } from "../shared/links.js";
import { episodesInSeason } from "../shared/seasons.js";
import logger from "../shared/logger.js";
import {
    MAX_SEASON,
    formatAge,
    groupEpisodes,
    iconButton,
    listSeasons,
    renderLinks,
    renderMessage,
    renderMovie,
    renderSeries,
} from "./render.js";

export const PANEL_ID = "imdb-torrent-search-panel";

const TOAST_MS = 2500;

/**
 * The results panel for one title. It holds what was looked up and what the
 * viewer chose, and redraws from that, so a refresh or a changed setting never
 * loses their place.
 *
 * `target` is the title ({ type, imdbID, title, year, season? }), `options` the
 * settings, `opened` a live Set of downloads used before, and `onOpened` and
 * `onClose` tell the page about the viewer's actions.
 */
export function createPanel({ target, options, opened, onOpened, onClose }) {
    const { type, imdbID } = target;
    const isSeries = type === "series";

    let settings = options;
    let quality = settings.preferredQuality;
    let result = null;
    let error = null;
    let isRefreshing = false;
    let showAll = false;
    let season = target.season;
    let expanded = new Set();
    /** Lookups per season, as { status, have?, ... }. */
    const fills = new Map();
    const packs = new Map();

    const node = document.createElement("aside");
    node.id = PANEL_ID;
    node.className = `its-${settings.view}`;
    node.tabIndex = -1;
    node.setAttribute("aria-label", "Torrents");

    const name = document.createElement("strong");
    name.textContent = target.title || "Torrents";
    const status = document.createElement("span");
    status.className = "its-status";
    status.setAttribute("role", "status");
    const title = document.createElement("div");
    title.className = "its-title";
    title.append(name, status);

    const head = document.createElement("div");
    head.className = "its-head";
    head.append(
        title,
        iconButton("refresh", "Refresh", "refresh"),
        iconButton("settings", "Settings", "settings"),
        iconButton("close", "Close", "close"),
    );

    const body = document.createElement("div");
    body.className = "its-body";
    const links = document.createElement("div");
    links.className = "its-links";
    const toast = document.createElement("div");
    toast.className = "its-toast";
    toast.setAttribute("role", "status");
    node.append(head, body, links, toast);

    // --- drawing ------------------------------------------------------------

    function drawStatus() {
        let text = "";
        let tone = "";
        if (error && result) [text, tone] = [`Could not refresh: ${error}`, "error"];
        else if (isRefreshing) [text, tone] = ["Updating…", "updating"];
        else if (result?.partial) [text, tone] = ["Some results could not be loaded", "error"];
        else if (result) text = `Updated ${formatAge(Date.now() - result.fetchedAt)}`;
        if (status.textContent !== text) status.textContent = text;
        status.dataset.tone = tone;
    }

    /** What the season being shown consists of. */
    function currentSeason() {
        const fill = fills.get(season);
        const grouped = groupEpisodes(result.data);
        const filled = groupEpisodes(fill?.data ?? []);
        const pick = (groups) => groups.find((group) => group.season === season)?.episodes ?? [];
        const indexed = pick(grouped);
        const known = new Set(indexed.map(({ episode }) => episode));
        return {
            fill,
            seasons: listSeasons(grouped, result.seasons, season),
            episodes: [...indexed, ...pick(filled).filter(({ episode }) => !known.has(episode))],
        };
    }

    function content() {
        if (type === "episode") return [renderMessage("Open the show's own page to see its torrents.")];
        if (!result) {
            if (error) return [renderMessage(`Could not load torrents: ${error}`, "refresh")];
            return [renderMessage("Loading torrents…")];
        }
        if (!isSeries) {
            return renderMovie(result.data, {
                imdbID,
                quality,
                maxSizeGB: settings.maxSizeGB,
                opened,
                showAll,
            });
        }
        return renderSeries({
            ...currentSeason(),
            imdbID,
            season,
            packs: packs.get(season),
            quality,
            opened,
            expanded,
        });
    }

    /** Redraw, keeping keyboard focus on the control it was on. */
    function draw() {
        drawStatus();
        const focused = body.contains(document.activeElement) ? document.activeElement : null;
        body.replaceChildren(...content());
        if (!focused?.dataset.action) return;
        const same = [...body.querySelectorAll("[data-action]")].find(
            (candidate) =>
                candidate.dataset.action === focused.dataset.action &&
                candidate.dataset.value === focused.dataset.value,
        );
        (same ?? node).focus({ preventScroll: true });
    }

    function drawLinks() {
        const sites = settings.displayLinks ? buildSearchLinks(target, settings.customUrls, settings.hiddenSites) : [];
        links.replaceChildren(...renderLinks(sites));
    }

    let toastTimer;
    function say(text) {
        toast.textContent = text;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => (toast.textContent = ""), TOAST_MS);
    }

    // --- lookups ------------------------------------------------------------

    /**
     * Ask the background, show the answer, and when that came from an expired
     * cache entry ask again for a fresh one. `show` gets each answer.
     */
    async function lookUp(request, { force, isCurrent, show }) {
        const first = await sendMessage(force ? { ...request, revalidate: true } : request);
        if (!isCurrent()) return;
        show(first);
        if (!first.stale) return;
        const fresh = await sendMessage({ ...request, revalidate: true });
        if (isCurrent()) show({ ...fresh, stale: false });
    }

    /** Look up part of a season, into `store`. */
    async function loadPart(store, request, { force, key }) {
        const entry = { ...store.get(season), status: "loading", key };
        store.set(season, entry);
        const { season: wanted } = request;
        const isCurrent = () => store.get(wanted) === entry;
        try {
            await lookUp(request, {
                force,
                isCurrent,
                show: (answer) => {
                    Object.assign(entry, answer, { status: "ready" });
                    draw();
                },
            });
        } catch (failure) {
            logger.error(failure);
            // An expired answer that could not be renewed still stands.
            if (!isCurrent() || entry.status === "ready") return;
            entry.status = entry.data ? "ready" : "error";
            draw();
        }
    }

    function loadSeason({ force = false } = {}) {
        // Daily shows are filed by year, which no numbered lookup would match.
        if (season < 1 || season > MAX_SEASON) return;

        const indexed = result.data.filter((torrent) => torrent.season === season);
        const have = [...new Set(indexed.map(({ episode }) => episode))].sort((a, b) => a - b);
        const count = result.seasons?.find((entry) => entry.season === season)?.count;
        const episodeCount = count ?? episodesInSeason(result.data, season);

        const needs = (store, key) =>
            force || !["loading", "ready"].includes(store.get(season)?.status) || store.get(season).key !== key;
        if (needs(fills, have.join())) {
            loadPart(fills, { type: MESSAGE_TYPES.EPISODES, imdbID, season, have }, { force, key: have.join() });
        }
        if (needs(packs, episodeCount)) {
            loadPart(packs, { type: MESSAGE_TYPES.SEASON, imdbID, season, episodeCount }, { force, key: episodeCount });
        }
    }

    function apply(answer) {
        result = answer;
        error = null;
        isRefreshing = answer.stale;
        if (isSeries) {
            // The season asked for, or the latest one. Cinemeta decides which
            // that is where it can: EZTV files stray releases under seasons
            // that do not exist.
            const known = (result.seasons?.length ? result.seasons : result.data).map((entry) => entry.season);
            season ??= Math.max(1, ...known);
            loadSeason();
        }
        draw();
    }

    let current = 0;
    async function load({ force = false } = {}) {
        // An updated or reloaded extension leaves this script running in open
        // tabs with every chrome.* call throwing.
        if (!chrome.runtime?.id) {
            body.replaceChildren(renderMessage("The extension was updated. Reload this page to use it."));
            return;
        }

        if (type === "episode") {
            draw(); // no index knows an episode's own id
            return;
        }

        const token = (current += 1);
        error = null;
        isRefreshing = Boolean(result);
        draw();
        try {
            await lookUp(
                { type: isSeries ? MESSAGE_TYPES.SERIES : MESSAGE_TYPES.MOVIE, imdbID },
                { force, isCurrent: () => token === current, show: apply },
            );
        } catch (failure) {
            logger.error(failure);
            if (token !== current) return;
            error = failure.message;
            isRefreshing = false;
            draw();
        }
    }

    // --- actions ------------------------------------------------------------

    function chooseSeason(value) {
        season = Number(value);
        expanded = new Set();
        loadSeason();
        draw();
    }

    const actions = {
        close: () => onClose(),
        settings: () => sendMessage({ type: OPEN_SETTINGS }).catch(logger.error),
        refresh: async () => {
            const force = Boolean(result);
            await load({ force });
            if (force && isSeries && !error) loadSeason({ force });
            draw();
        },
        retry: () => {
            loadSeason({ force: true });
            draw();
        },
        quality: (value) => {
            quality = value;
            draw();
        },
        season: chooseSeason,
        more: () => {
            showAll = !showAll;
            draw();
        },
        expand: (value) => {
            const episode = Number(value);
            if (!expanded.delete(episode)) expanded.add(episode);
            draw();
        },
        copy: (magnet) =>
            navigator.clipboard.writeText(magnet).then(
                () => say("Magnet link copied"),
                () => say("The browser did not allow copying"),
            ),
        open: (id) => {
            onOpened(id);
            say("Opening in your torrent app");
            // After the click, so the link is still there for the browser to follow.
            setTimeout(draw);
        },
    };

    node.addEventListener("click", (event) => {
        const control = event.target.closest?.("button[data-action], a[data-action]");
        if (control) actions[control.dataset.action]?.(control.dataset.value);
    });
    node.addEventListener("change", (event) => {
        if (event.target.dataset.action === "season") chooseSeason(event.target.value);
    });

    drawLinks();

    return {
        node,
        load,
        redraw: draw,
        /** Take changed settings without looking anything up again. */
        update(next) {
            if (next.preferredQuality !== settings.preferredQuality) quality = next.preferredQuality;
            settings = next;
            node.className = `its-${settings.view}`;
            drawLinks();
            draw();
        },
    };
}
