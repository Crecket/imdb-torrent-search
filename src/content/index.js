import { MESSAGE_TYPES, sendMessage } from "../shared/messages.js";
import { DEFAULTS, getSettings } from "../shared/storage.js";
import { buildSearchLinks } from "../shared/links.js";
import { episodesInSeason } from "../shared/seasons.js";
import logger from "../shared/logger.js";
import { isReadablePage, readImdbId, readPageInfo, readParentSeries } from "./imdb-page.js";
import {
    MAX_SEASON,
    formatAge,
    renderLinks,
    renderMessage,
    renderMovieTable,
    renderSeasonPacks,
    renderSeriesTable,
    renderStatus,
} from "./render.js";

const ICON_ID = "imdb-torrent-search-icon";
const PANEL_ID = "imdb-torrent-search-panel";

const TITLE_TARGETS = ['[data-testid="hero__pageTitle"]', ".titleBar .title_wrapper h1", "h1"];

const magnetIcon = chrome.runtime.getURL("img/icon-magnet.gif");
const logoIcon = chrome.runtime.getURL("img/logo-16x16.png");

let currentPath = null;
let isOpen = false;
/** The viewer's own open/close choice for this page; null until they make one. */
let openChoice = null;
let settings = null;

function findTitleNode() {
    for (const selector of TITLE_TARGETS) {
        const node = document.querySelector(selector);
        if (node) return node;
    }
    return null;
}

function teardown() {
    document.getElementById(ICON_ID)?.remove();
    document.getElementById(PANEL_ID)?.remove();
    isOpen = false;
}

function setPanel(...nodes) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    panel.replaceChildren(...nodes);
}

/** Split the panel into stable slots so links, status and results can each be
 *  replaced without disturbing the others. */
function sections(panel) {
    if (!panel.querySelector(".its-results")) {
        const links = document.createElement("div");
        const status = document.createElement("div");
        status.setAttribute("role", "status");
        const results = document.createElement("div");
        results.className = "its-results";
        panel.replaceChildren(links, status, results);
    }
    const [links, status, results] = panel.children;
    return { links, status, results };
}

/** Put a lookup's results on screen, opened at `season` when one is given. */
function showResults(slot, type, imdbID, result, season) {
    if (type !== MESSAGE_TYPES.SERIES) {
        slot.replaceChildren(renderMovieTable(result.data, { magnetIcon }));
        return;
    }
    slot.replaceChildren(
        renderSeriesTable(result.data, {
            magnetIcon,
            defaultSeason: season,
            // Season 1 is always offered: a show with only season packs has no
            // episodes to make a picker from, and packs hang off the picker.
            extraSeason: season ?? 1,
            knownSeasons: result.seasons,
            loadEpisodes: async (wanted) =>
                (await sendMessage({ type: MESSAGE_TYPES.EPISODES, imdbID, season: wanted })).data,
        }),
    );
    wireSeasonPacks(slot, imdbID, result);
}

/** What to look up for this page. An episode is found through its show. */
function readTarget(imdbID) {
    const info = { ...readPageInfo(document, imdbID), imdbID };
    if (info.type !== "episode") return info;

    const parent = readParentSeries(document, imdbID);
    if (!parent) return info;
    return { type: "series", year: "", ...parent, title: parent.title || info.title };
}

/**
 * Load whole-season downloads for the season currently selected, and refresh
 * them whenever the viewer switches seasons.
 */
function wireSeasonPacks(panel, imdbID, { data, seasons }) {
    const select = panel.querySelector(".its-season-select");
    if (!select) return;

    let requestToken = 0;

    const show = (node) => {
        const existing = panel.querySelector(".its-packs");
        if (existing) existing.replaceWith(node);
        else select.closest(".its-season-picker")?.after(node);
    };

    const load = async (season) => {
        const token = (requestToken += 1);

        // Packs are indexed by season number; a year would never match one.
        if (season > MAX_SEASON) {
            panel.querySelector(".its-packs")?.remove();
            return;
        }

        // The whole body is guarded, not just the network call: a render fault
        // here previously escaped as an unhandled rejection and took the
        // season-pack row down silently.
        try {
            show(renderSeasonPacks([], { magnetIcon, season, state: "loading" }));

            // Torrentio sizes a pack by one episode file, so the background
            // needs the season's length to report the download's real size.
            const result = await sendMessage({
                type: MESSAGE_TYPES.SEASON,
                imdbID,
                season,
                episodeCount:
                    episodesInSeason(data, season) ?? seasons?.find((entry) => entry.season === season)?.count,
            });

            // Ignore a response for a season the viewer has already moved off.
            if (token !== requestToken || !panel.isConnected) return;
            show(renderSeasonPacks(result.data, { magnetIcon, season }));
        } catch (error) {
            logger.error(error);
            if (token !== requestToken || !panel.isConnected) return;
            try {
                show(renderSeasonPacks([], { magnetIcon, season, state: "error" }));
            } catch (renderError) {
                logger.error(renderError);
            }
        }
    };

    select.addEventListener("change", (event) => load(Number(event.target.value)).catch(logger.error));
    load(Number(select.value)).catch(logger.error);
}

/** The season currently chosen, so a background refresh does not yank the
 *  viewer back to the default season mid-browse. */
function selectedSeason(panel) {
    const select = panel.querySelector(".its-season-select");
    return select ? Number(select.value) : undefined;
}

function showLinks(slot, info) {
    if (!settings.displayLinks) {
        slot.replaceChildren();
        return;
    }
    slot.replaceChildren(
        renderLinks(
            buildSearchLinks(info, settings.customUrls).map((link) => ({
                ...link,
                iconUrl: link.iconUrl ?? (link.icon ? chrome.runtime.getURL(link.icon) : undefined),
            })),
        ),
    );
}

async function loadResults(pageID) {
    const info = readTarget(pageID);
    const { imdbID } = info;
    logger.debug("page info", info);

    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    // An updated or reloaded extension leaves this script running in open tabs
    // with every chrome.* call throwing.
    if (!chrome.runtime?.id) {
        panel.replaceChildren(renderMessage("The extension was updated. Reload this page to use it."));
        return;
    }

    const slots = sections(panel);
    showLinks(slots.links, info);

    const type = info.type === "series" ? MESSAGE_TYPES.SERIES : MESSAGE_TYPES.MOVIE;

    slots.status.replaceChildren();
    if (info.type === "episode") {
        slots.results.replaceChildren(renderMessage("Open the show's own page to see its torrents."));
        return;
    }
    slots.results.replaceChildren(renderMessage("Loading torrents…"));

    let cached;
    try {
        cached = await sendMessage({ type, imdbID });
    } catch (error) {
        // The MV2 version swallowed this and left "Loading..." on screen forever.
        logger.error(error);
        if (document.getElementById(PANEL_ID) === panel) {
            slots.results.replaceChildren(renderMessage(`Could not load torrents: ${error.message}`));
        }
        return;
    }

    if (document.getElementById(PANEL_ID) !== panel) return; // navigated away mid-request

    showResults(slots.results, type, imdbID, cached, info.season);

    if (cached.partial) {
        slots.status.replaceChildren(renderStatus("Some results could not be loaded.", "error"));
        return;
    }

    if (!cached.stale) {
        slots.status.replaceChildren(renderStatus(`Updated ${formatAge(Date.now() - cached.fetchedAt)}.`, "fresh"));
        return;
    }

    // Stale-while-revalidate: the cached results above are already on screen,
    // so the refresh happens behind them rather than behind a spinner.
    slots.status.replaceChildren(
        renderStatus(`Updating… showing results from ${formatAge(Date.now() - cached.fetchedAt)}.`, "updating"),
    );

    try {
        const fresh = await sendMessage({ type, imdbID, revalidate: true });
        if (document.getElementById(PANEL_ID) !== panel) return;

        const hadFocus = document.activeElement?.matches(".its-season-select") ?? false;
        showResults(slots.results, type, imdbID, fresh, selectedSeason(panel));
        if (hadFocus) slots.results.querySelector(".its-season-select")?.focus({ preventScroll: true });
        slots.status.replaceChildren(renderStatus("Updated just now.", "fresh"));
    } catch (error) {
        logger.error(error);
        if (document.getElementById(PANEL_ID) !== panel) return;

        // Keep the stale results visible: out-of-date data beats an error page.
        slots.status.replaceChildren(
            renderStatus(
                `Could not refresh (${error.message}). Showing results from ${formatAge(Date.now() - cached.fetchedAt)}.`,
                "error",
            ),
        );
    }
}

function toggle(imdbID) {
    isOpen = !isOpen;
    document.getElementById(ICON_ID)?.setAttribute("aria-expanded", String(isOpen));

    if (!isOpen) {
        setPanel();
        return;
    }
    loadResults(imdbID).catch(logger.error);
}

function mount(imdbID) {
    if (document.getElementById(ICON_ID) && document.getElementById(PANEL_ID)) return true;

    const titleNode = findTitleNode();
    if (!titleNode) return false;

    // IMDb can re-render the title and take the icon, the panel or both with
    // it. Start clean so the two never get out of step.
    teardown();

    // A real button, not a clickable <img>: the icon-only version could not be
    // reached or activated from the keyboard and announced nothing to a
    // screen reader.
    const button = document.createElement("button");
    button.id = ICON_ID;
    button.type = "button";
    button.title = "Toggle torrent results";
    button.setAttribute("aria-label", "Toggle torrent results");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", PANEL_ID);

    const icon = document.createElement("img");
    icon.src = logoIcon;
    icon.alt = "";
    button.append(icon);

    button.addEventListener("click", (event) => {
        // Opening the panel contacts the torrent sites, so it takes the viewer's
        // own click: any script on the page can call click() on this button.
        if (!event.isTrusted) return;
        toggle(imdbID);
        openChoice = isOpen;
    });
    titleNode.append(button);

    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "Torrent results");
    (titleNode.parentElement ?? titleNode).append(panel);

    if (openChoice ?? settings.autoShow) toggle(imdbID);
    return true;
}

/**
 * IMDb navigates client-side, so the content script is not re-injected between
 * titles. Re-mount whenever the path changes, and retry while React is still
 * rendering the title node.
 */
function syncToPage() {
    const imdbID = readImdbId(location.pathname);

    if (location.pathname !== currentPath) {
        currentPath = location.pathname;
        openChoice = null;
        teardown();
    }

    if (!imdbID || !isReadablePage(document, location.pathname)) return;
    mount(imdbID);
}

let scheduled = false;
function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
        scheduled = false;
        try {
            syncToPage();
        } catch (error) {
            logger.error(error);
        }
    });
}

async function init() {
    settings = await getSettings();
    syncToPage();

    new MutationObserver(scheduleSync).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("popstate", scheduleSync);

    // Pick up popup changes without needing a page reload.
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;

        // Cache writes land in the same area and fire this constantly; ignore
        // anything that is not an actual settings key.
        const touched = Object.keys(changes).filter((key) => key in DEFAULTS);
        if (touched.length === 0) return;

        getSettings()
            .then((next) => {
                settings = next;
                // Only the links depend on settings; leave the results alone.
                const imdbID = readImdbId(location.pathname);
                if (isOpen && imdbID && ("displayLinks" in changes || "customUrls" in changes)) {
                    const panel = document.getElementById(PANEL_ID);
                    if (panel) showLinks(sections(panel).links, readTarget(imdbID));
                }
            })
            .catch(logger.error);
    });
}

init().catch(logger.error);
