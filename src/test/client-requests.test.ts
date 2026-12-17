import { afterEach, describe, expect, it, vi } from "vitest";
import { requestJson } from "../lib/csrf-fetch";

const answerSlowly = () =>
  vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return new Response(JSON.stringify({ id: "1" }), { status: 201 });
  });

describe("browser requests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends a double-clicked change once and answers both clicks", async () => {
    document.cookie = "trustgrid_csrf=token";
    const fetchMock = answerSlowly();
    vi.stubGlobal("fetch", fetchMock);
    const submit = () => requestJson("/api/items", { method: "POST", body: { name: "A" } });

    const [first, second] = await Promise.all([submit(), submit()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);

    await submit();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not merge different changes", async () => {
    document.cookie = "trustgrid_csrf=token";
    const fetchMock = answerSlowly();
    vi.stubGlobal("fetch", fetchMock);
    await Promise.all(
      ["A", "B"].map((name) => requestJson("/api/items", { method: "POST", body: { name } })),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("turns a dropped connection into a readable message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const result = await requestJson("/api/items");
    expect(result).toMatchObject({ ok: false, status: 0 });
    expect(result.ok ? "" : result.error).toContain("Check your connection");
  });
});
