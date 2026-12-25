/** @jest-environment node */
import { jest } from "@jest/globals";
import { fetchJson } from "../src/background/http.js";

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });

test("returns parsed JSON on success", async () => {
    const fetchImpl = jest.fn(async () => jsonResponse({ hello: "world" }));
    await expect(fetchJson("https://x.test/a", { fetchImpl })).resolves.toEqual({ hello: "world" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test("passes an AbortSignal, omits credentials and refuses redirects", async () => {
    const fetchImpl = jest.fn(async () => jsonResponse({}));
    await fetchJson("https://x.test/a", { fetchImpl });
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.credentials).toBe("omit");
    expect(init.redirect).toBe("error");
});

test("throws on 404 and does not retry", async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(null, 404));
    await expect(fetchJson("https://x.test/a", { fetchImpl, retries: 3 })).rejects.toThrow("HTTP 404");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test("retries a 500 and succeeds on the second attempt", async () => {
    const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(null, 500))
        .mockResolvedValueOnce(jsonResponse({ recovered: true }));
    await expect(fetchJson("https://x.test/a", { fetchImpl, retries: 1 })).resolves.toEqual({ recovered: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
});

test("retries a network rejection then succeeds", async () => {
    const fetchImpl = jest
        .fn()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce(jsonResponse({ recovered: true }));
    await expect(fetchJson("https://x.test/a", { fetchImpl, retries: 1 })).resolves.toEqual({ recovered: true });
});

test("gives up once retries are exhausted", async () => {
    const fetchImpl = jest.fn(async () => {
        throw new Error("network down");
    });
    await expect(fetchJson("https://x.test/a", { fetchImpl, retries: 2 })).rejects.toThrow("network down");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
});

test("aborts once the timeout elapses", async () => {
    const fetchImpl = jest.fn(
        (url, init) =>
            new Promise((_resolve, reject) => {
                init.signal.addEventListener("abort", () => reject(new Error("Aborted")));
            }),
    );
    await expect(fetchJson("https://x.test/a", { fetchImpl, timeoutMs: 5, retries: 0 })).rejects.toThrow("Aborted");
});

test("stops reading an oversized response and does not retry it", async () => {
    let sent = 0;
    const cancel = jest.fn();
    const endless = () =>
        new ReadableStream({
            pull(controller) {
                sent += 1;
                controller.enqueue(new Uint8Array(100).fill(32));
            },
            cancel,
        });
    const fetchImpl = jest.fn(async () => new Response(endless()));
    await expect(fetchJson("https://x.test/a", { fetchImpl, maxBytes: 1000 })).rejects.toThrow("too large");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalled();
    expect(sent).toBeLessThan(20);
});

test("decodes characters split across chunks", async () => {
    const bytes = new TextEncoder().encode('{"name":"👤é"}');
    const body = new ReadableStream({
        start(controller) {
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
            controller.close();
        },
    });
    const fetchImpl = async () => new Response(body);
    await expect(fetchJson("https://x.test/a", { fetchImpl })).resolves.toEqual({ name: "👤é" });
});
