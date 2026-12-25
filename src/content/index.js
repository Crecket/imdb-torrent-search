import { DEFAULTS, OPENED_KEY, addOpened, getOpened, getSettings } from "../shared/storage.js";
import logger from "../shared/logger.js";
import { BUTTON_ID, isReadablePage, readImdbId, readPageInfo, readParentSeries } from "./imdb-page.js";
import { createPanel } from "./panel.js";
import { icon } from "./render.js";

const TITLE_TARGETS = ['[data-testid="hero__pageTitle"]', ".titleBar .title_wrapper h1", "h1"];

let currentPath = null;
let settings = null;
/** Downloads used before; shared with the panel, so it is changed in place. */
const opened = new Set();
/** The open panel, or null while closed. */
let panel = null;
/** The viewer's own open/close choice for this page; null until they make one. */
let openChoice = null;

function findTitleNode() {
    for (const selector of TITLE_TARGETS) {
        const node = document.querySelector(selector);
        if (node) return node;
    }
    return null;
}

/** What to look up for this page. An episode is found through its show. */
function readTarget(imdbID) {
    const info = { ...readPageInfo(document, imdbID), imdbID };
    if (info.type !== "episode") return info;

    const parent = readParentSeries(document, imdbID);
    if (!parent) return info;
    return { type: "series", year: "", ...parent, title: parent.title || info.title };
}

const button = () => document.getElementById(BUTTON_ID);

/** Put the panel where the settings want it, unless it is there already. */
function place() {
    const { node } = panel;
    if (settings.view === "drawer") {
        // Outside IMDb's own tree, so nothing on the page moves or clips it.
        if (node.parentElement !== document.body) document.body.append(node);
        return;
    }
    const titleNode = findTitleNode();
    const parent = titleNode?.parentElement ?? titleNode;
    if (parent && node.parentElement !== parent) parent.append(node);
}

function open(imdbID) {
    panel = createPanel({
        target: readTarget(imdbID),
        options: settings,
        opened,
        onOpened: (id) => {
            opened.add(id);
            addOpened(id).catch(logger.error);
        },
        onClose: () => {
            openChoice = false;
            close();
        },
    });
    button()?.setAttribute("aria-expanded", "true");
    place();
    panel.load().catch(logger.error);
}

function close() {
    if (!panel) return;
    const hadFocus = panel.node.contains(document.activeElement);
    panel.node.remove();
    panel = null;
    button()?.setAttribute("aria-expanded", "false");
    if (hadFocus) button()?.focus({ preventScroll: true });
}

function createButton(imdbID) {
    const node = document.createElement("button");
    node.id = BUTTON_ID;
    node.type = "button";
    node.setAttribute("aria-expanded", String(panel !== null));
    const label = document.createElement("span");
    label.textContent = "Torrents";
    node.append(icon("magnet"), label);

    node.addEventListener("click", (event) => {
        // Opening the panel contacts the torrent sites, so it takes the viewer's
        // own click: any script on the page can call click() on this button.
        if (!event.isTrusted) return;
        openChoice = !panel;
        if (panel) {
            close();
        } else {
            open(imdbID);
            // The side panel is far from the button in the page's order.
            panel.node.focus({ preventScroll: true });
        }
    });
    return node;
}

/**
 * IMDb can re-render the title and take the button, and in the page the panel,
 * with it. Whatever is missing is put back as it was.
 */
function mount(imdbID) {
    if (!button()) {
        const titleNode = findTitleNode();
        if (!titleNode) return;
        titleNode.append(createButton(imdbID));
    }
    if (panel) {
        if (!panel.node.isConnected) place();
    } else if (openChoice ?? settings.autoShow) {
        open(imdbID);
    }
}

/**
 * IMDb navigates client-side, so the content script is not re-injected between
 * titles. Re-mount whenever the path changes, and retry while React is still
 * rendering the title node.
 */
function syncToPage() {
    const { pathname } = location;

    if (pathname !== currentPath) {
        currentPath = pathname;
        openChoice = null;
        close();
        button()?.remove();
    }

    const imdbID = readImdbId(pathname);
    if (!imdbID || !isReadablePage(document, pathname)) return;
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

async function readOpened() {
    const stored = await getOpened();
    opened.clear();
    for (const id of stored) opened.add(id);
}

async function init() {
    settings = await getSettings();
    await readOpened();
    syncToPage();

    new MutationObserver(scheduleSync).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("popstate", scheduleSync);

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !panel || event.defaultPrevented) return;
        // Escape in one of IMDb's own fields or menus is meant for those.
        const isOurs = panel.node.contains(event.target);
        const isPage = event.target === document.body || event.target === button();
        if (!isOurs && !(isPage && settings.view === "drawer")) return;
        openChoice = false;
        close();
    });

    // Pick up popup changes, and downloads opened in other tabs, without
    // needing a page reload. Cache writes land in the same area and fire this
    // constantly, so anything else is ignored.
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;

        if (OPENED_KEY in changes) {
            readOpened()
                .then(() => panel?.redraw())
                .catch(logger.error);
        }
        if (!Object.keys(changes).some((key) => key in DEFAULTS)) return;

        getSettings()
            .then((next) => {
                settings = next;
                if (!panel) return;
                panel.update(settings);
                place();
            })
            .catch(logger.error);
    });
}

init().catch(logger.error);
