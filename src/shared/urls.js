const SAFE_PROTOCOLS = new Set(["http:", "https:", "magnet:"]);

/**
 * True only for schemes we are willing to put in an href or src.
 * Anything unparseable, empty, or using another scheme (javascript:, data:) is rejected.
 */
export function isSafeUrl(value) {
    if (typeof value !== "string" || value.trim() === "") return false;
    try {
        return SAFE_PROTOCOLS.has(new URL(value.trim()).protocol);
    } catch {
        return false;
    }
}

export function isHttpUrl(value) {
    try {
        return ["http:", "https:"].includes(new URL(value.trim()).protocol);
    } catch {
        return false;
    }
}

const PLACEHOLDER = /\$\{(name|year|imdbID)\}/g;

/**
 * Fill ${name}, ${year} and ${imdbID} in a user-supplied URL template.
 * Every occurrence is replaced, not just the first.
 */
export function expandTemplate(template, vars = {}) {
    if (typeof template !== "string") return "";
    return template.replace(PLACEHOLDER, (_, key) => vars[key] ?? "");
}

/**
 * Turn what the viewer pasted into a template: either one written by hand, or
 * the address of a search for "test". Null when it is neither.
 */
export function toTemplate(input) {
    const text = String(input ?? "").trim();
    const isTemplate = expandTemplate(text, { name: "x", year: "1", imdbID: "tt1" }) !== text;

    let template = text;
    if (!isTemplate) {
        // Only past the host: "test" can be part of a site's own name.
        const [, origin, rest] = /^(https?:\/\/[^/?#]+)(.*)$/i.exec(text) ?? [];
        if (!origin || !/\btest\b/i.test(rest)) return null;
        template = origin + rest.replace(/\btest\b/i, "${name}");
    }
    return isHttpUrl(expandTemplate(template, { name: "test", year: "2000", imdbID: "tt0000001" })) ? template : null;
}
