import { clearSaved, countSaved, getSettings, setSetting } from "../shared/storage.js";
import { SEARCH_SITES, hostLabel } from "../shared/links.js";
import { expandTemplate, toTemplate } from "../shared/urls.js";
import logger from "../shared/logger.js";

const $ = (selector) => document.querySelector(selector);

let toastTimer = null;

function showToast(message, tone = "info", undo) {
    const host = $(".toast-host");
    host.textContent = message;
    host.dataset.tone = tone;
    host.hidden = false;

    if (undo) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "undo";
        button.textContent = "Undo";
        button.addEventListener("click", () => {
            host.hidden = true;
            undo();
        });
        host.append(" ", button);
    }

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (host.hidden = true), undo ? 8000 : 3000);
}

function reportSaveFailure(error) {
    logger.error(error);
    showToast("Could not save that change.", "error");
}

/** Edits to a stored list read, change and write it back, so they run one at a
 *  time: overlapping edits would drop each other's change. */
let pendingEdit = Promise.resolve();
function queueEdit(edit) {
    pendingEdit = pendingEdit.then(edit).catch(reportSaveFailure);
    return pendingEdit;
}

// --- tabs --------------------------------------------------------------------

function wireTabs() {
    const tabs = [...document.querySelectorAll("[role=tab]")];
    const select = (chosen) => {
        for (const tab of tabs) {
            const isChosen = tab === chosen;
            tab.setAttribute("aria-selected", String(isChosen));
            tab.tabIndex = isChosen ? 0 : -1;
            document.getElementById(tab.getAttribute("aria-controls")).hidden = !isChosen;
        }
    };
    tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => select(tab));
        tab.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            const step = event.key === "ArrowRight" ? 1 : -1;
            const next = tabs[(index + step + tabs.length) % tabs.length];
            select(next);
            next.focus();
        });
    });
}

// --- single settings ---------------------------------------------------------

function wireSwitch(selector, key) {
    $(selector).addEventListener("change", ({ target }) => {
        const { checked } = target;
        setSetting(key, checked).catch((error) => {
            target.checked = !checked;
            reportSaveFailure(error);
        });
    });
}

function wireSelect(selector, key, parse = String) {
    $(selector).addEventListener("change", ({ target }) => {
        setSetting(key, parse(target.value)).catch((error) => {
            reportSaveFailure(error);
            refresh().catch(logger.error);
        });
    });
}

const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

async function showSaved() {
    const { lookups, opened } = await countSaved();
    $("#saved-count").textContent = `${plural(lookups, "search result")}, ${plural(opened, "opened download")}`;
}

function wireClear() {
    $("#clear-saved").addEventListener("click", () => {
        clearSaved()
            .then(showSaved)
            .then(() => showToast("Cleared. Your settings are unchanged."))
            .catch((error) => {
                logger.error(error);
                showToast("Could not clear that.", "error");
            });
    });
}

// --- search sites ------------------------------------------------------------

const PROBE = { name: "test", year: "2000", imdbID: "tt0000001" };

function siteRow(label, control, title) {
    const text = document.createElement("span");
    text.textContent = label; // never innerHTML: this is user input
    if (title) text.title = title;
    const item = document.createElement(control.type === "checkbox" ? "label" : "div");
    item.className = "setting";
    item.append(text, control);
    const row = document.createElement("li");
    row.append(item);
    return row;
}

function renderSites({ customUrls, hiddenSites }) {
    const builtIn = SEARCH_SITES.map((site) => {
        const box = document.createElement("input");
        box.type = "checkbox";
        box.className = "switch";
        box.checked = !hiddenSites.includes(site.id);
        box.dataset.site = site.id;
        return siteRow(site.label, box);
    });

    const custom = customUrls.map((entry, index) => {
        const label = hostLabel(expandTemplate(entry.urlTemplate, PROBE));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove";
        remove.dataset.index = String(index);
        remove.setAttribute("aria-label", `Remove ${label}`);
        remove.textContent = "Remove";
        return siteRow(label, remove, entry.urlTemplate);
    });

    $("#site-list").replaceChildren(...builtIn, ...custom);
}

async function saveCustomUrls(customUrls) {
    await setSetting("customUrls", customUrls);
    renderSites(await getSettings());
}

function wireSites() {
    $("#site-list").addEventListener("change", ({ target }) => {
        const { site } = target.dataset;
        if (!site) return;
        const { checked } = target;
        queueEdit(async () => {
            const { hiddenSites } = await getSettings();
            const others = hiddenSites.filter((id) => id !== site);
            try {
                await setSetting("hiddenSites", checked ? others : [...others, site]);
            } catch (error) {
                target.checked = !checked;
                throw error;
            }
        });
    });

    let removedAt = 0;
    $("#site-list").addEventListener("click", (event) => {
        const button = event.target.closest("button.remove");
        if (!button) return;
        // The next site slides under the pointer, where a double click hits it.
        if (Date.now() - removedAt < 500) return;

        queueEdit(async () => {
            if (!button.isConnected) return; // the list changed under this click

            const index = Number(button.dataset.index);
            const { customUrls } = await getSettings();
            if (!Number.isInteger(index) || index < 0 || index >= customUrls.length) return;

            const [removed] = customUrls.splice(index, 1);
            await saveCustomUrls(customUrls);
            removedAt = Date.now();
            showToast("Removed the site.", "info", () =>
                queueEdit(async () => {
                    const { customUrls: current } = await getSettings();
                    current.splice(index, 0, removed);
                    await saveCustomUrls(current);
                }),
            );
        });
    });
}

function wireForm() {
    const input = $("#site-address");
    const setError = (text) => {
        $("#site-error").textContent = text;
        input.setAttribute("aria-invalid", String(text !== ""));
    };
    input.addEventListener("input", () => setError(""));

    $("#add-site").addEventListener("submit", (event) => {
        event.preventDefault();

        const pasted = input.value.trim();
        const urlTemplate = toTemplate(pasted);
        if (!urlTemplate) {
            setError(
                /^https?:\/\//i.test(pasted)
                    ? "That address does not contain “test”. Search for it on the site first."
                    : "Paste a full address that starts with https://",
            );
            return;
        }

        queueEdit(async () => {
            const { customUrls } = await getSettings();
            if (customUrls.some((entry) => entry.urlTemplate === urlTemplate)) {
                setError("You already added that site.");
                return;
            }
            await saveCustomUrls([...customUrls, { urlTemplate }]);
            input.value = "";
            showToast(`Added ${hostLabel(expandTemplate(urlTemplate, PROBE))}.`, "success");
        });
    });
}

async function refresh() {
    const settings = await getSettings();
    $("#preferred-quality").value = settings.preferredQuality;
    $("#max-size").value = String(settings.maxSizeGB);
    $("#view").value = settings.view;
    $("#auto-show").checked = settings.autoShow;
    $("#display-links").checked = settings.displayLinks;
    renderSites(settings);
    await showSaved();
}

wireTabs();
wireSelect("#preferred-quality", "preferredQuality");
wireSelect("#max-size", "maxSizeGB", Number);
wireSelect("#view", "view");
wireSwitch("#auto-show", "autoShow");
wireSwitch("#display-links", "displayLinks");
wireClear();
wireSites();
wireForm();
refresh().catch(logger.error);
