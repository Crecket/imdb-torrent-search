/** Largest response accepted, after decompression. Cinemeta's list for a
 *  sixty-year-old soap is 14MB; nothing real comes near this. */
export const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

/** `response.json()` with a size limit: one source must not be able to exhaust
 *  the memory of the worker every other lookup shares. */
async function readJson(response, maxBytes) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";

    for (;;) {
        const { done, value } = await reader.read();
        if (done) return JSON.parse(text + decoder.decode());

        bytes += value.byteLength;
        if (bytes > maxBytes) {
            reader.cancel().catch(() => {});
            const error = new Error("Response too large");
            error.retryable = false;
            throw error;
        }
        text += decoder.decode(value, { stream: true });
    }
}

/**
 * Fetch JSON with a hard timeout and a bounded retry.
 *
 * Retries network failures and 5xx responses; a 4xx is treated as a final
 * answer and thrown immediately, as is an oversized response. Replaces the
 * axios usage from the MV2 background page, which relied on XMLHttpRequest and
 * therefore cannot run inside an MV3 service worker.
 */
export async function fetchJson(
    url,
    { fetchImpl = fetch, timeoutMs = 15000, retries = 1, retryDelayMs = 300, maxBytes = MAX_RESPONSE_BYTES } = {},
) {
    let lastError;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            // A redirect would let a source send this browser to any address,
            // the viewer's own network included. Every API answers directly.
            const response = await fetchImpl(url, {
                signal: controller.signal,
                credentials: "omit",
                redirect: "error",
            });

            if (!response.ok) {
                const error = new Error(`HTTP ${response.status} for ${url}`);
                error.status = response.status;
                error.retryable = response.status >= 500;
                throw error;
            }

            return await readJson(response, maxBytes);
        } catch (error) {
            lastError = error;
            if (error.retryable === false) throw error;
        } finally {
            clearTimeout(timer);
        }
    }

    throw lastError;
}
