import { getSettings, setSetting } from "../shared/storage.js";
import { isHttpUrl, expandTemplate } from "../shared/urls.js";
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
    toastTimer = setTimeout(
        () => {
            host.hidden = true;
        },
        undo ? 8000 : 3000,
    );
}

function renderCustomUrls(customUrls) {
    const list = $("#custom-links-list");
    list.replaceChildren();

    if (customUrls.length === 0) {
        const empty = document.createElement("li");
        empty.className = "empty";
        empty.textContent = "No custom sites yet.";
        list.append(empty);
        return;
    }

    customUrls.forEach((entry, index) => {
        const item = document.createElement("li");

        const label = document.createElement("span");
        label.className = "template";
        label.textContent = entry.urlTemplate; // never innerHTML: this is user input
        item.append(label);

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove";
        remove.dataset.index = String(index);
        remove.setAttribute("aria-label", `Remove ${entry.urlTemplate}`);
        remove.textContent = "Remove";
        item.append(remove);

        list.append(item);
    });
}

async function refresh() {
    const settings = await getSettings();
    $(".autoshow-torrents-checkbox").checked = settings.autoShow;
    $(".autoshow-links-checkbox").checked = settings.displayLinks;
    renderCustomUrls(settings.customUrls);
    return settings;
}

function reportSaveFailure(error) {
    logger.error(error);
    showToast("Could not save that change.", "error");
}

function wireToggle(selector, key) {
    $(selector).addEventListener("change", ({ target }) => {
        const { checked } = target;
        setSetting(key, checked).catch((error) => {
            target.checked = !checked;
            reportSaveFailure(error);
        });
    });
}

function wireToggles() {
    wireToggle(".autoshow-torrents-checkbox", "autoShow");
    wireToggle(".autoshow-links-checkbox", "displayLinks");
}

/** Edits to the custom list read, change and write it back, so they run one at
 *  a time: overlapping edits would drop each other's change. */
let pendingEdit = Promise.resolve();
function editCustomUrls(edit) {
    pendingEdit = pendingEdit.then(edit).catch(reportSaveFailure);
    return pendingEdit;
}

function wireRemoval() {
    let removedAt = 0;
    $("#custom-links-list").addEventListener("click", (event) => {
        const button = event.target.closest("button.remove");
        if (!button) return;
        // The next site slides under the pointer, where a double click hits it.
        if (Date.now() - removedAt < 500) return;

        editCustomUrls(async () => {
            if (!button.isConnected) return; // the list changed under this click

            const index = Number(button.dataset.index);
            const { customUrls } = await getSettings();
            if (!Number.isInteger(index) || index < 0 || index >= customUrls.length) return;

            const [removed] = customUrls.splice(index, 1);
            await setSetting("customUrls", customUrls);
            renderCustomUrls(customUrls);
            removedAt = Date.now();
            showToast("Removed your custom site.", "info", () =>
                editCustomUrls(async () => {
                    const { customUrls: current } = await getSettings();
                    current.splice(index, 0, removed);
                    await setSetting("customUrls", current);
                    renderCustomUrls(current);
                }),
            );
        });
    });
}

function wireForm() {
    $("#custom_torrent_form").addEventListener("submit", (event) => {
        event.preventDefault();

        const urlTemplate = $("#url_template_custom").value.trim();
        const iconInput = $("#icon_url_custom").value.trim();

        if (expandTemplate(urlTemplate, { name: "x", year: "1", imdbID: "tt1" }) === urlTemplate) {
            showToast("That template has no ${name}, ${year} or ${imdbID} placeholder.", "error");
            return;
        }

        const probe = expandTemplate(urlTemplate, { name: "test", year: "2000", imdbID: "tt0000001" });
        if (!isHttpUrl(probe)) {
            showToast("That template must produce an http or https URL.", "error");
            return;
        }

        if (iconInput && !isHttpUrl(iconInput)) {
            showToast("That icon URL is not a valid http or https URL.", "error");
            return;
        }

        editCustomUrls(async () => {
            const { customUrls } = await getSettings();
            customUrls.push(iconInput ? { urlTemplate, iconUrl: iconInput } : { urlTemplate });
            await setSetting("customUrls", customUrls);

            renderCustomUrls(customUrls);
            showToast("Added your template.", "success");

            $("#url_template_custom").value = "";
            $("#icon_url_custom").value = "";
        });
    });
}

wireToggles();
wireRemoval();
wireForm();
refresh().catch(logger.error);
