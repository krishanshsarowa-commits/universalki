import { expect, it } from "vite-plus/test";
import { readPublicPage } from "./research.ts";

it("reads bounded page text and refuses private redirect targets before a second request", async () => {
  const fetched = await readPublicPage(
    "https://example.com/page",
    new AbortController().signal,
    async () =>
      new Response("<title>Evidence</title><script>private()</script><p>Useful result.</p>", {
        headers: { "content-type": "text/html" },
      }),
  );
  expect(fetched.title).toBe("Evidence");
  expect(fetched.content).toBe("Evidence Useful result.");
  let requests = 0;
  await expect(
    readPublicPage("https://example.com/redirect", new AbortController().signal, async () => {
      requests++;
      return new Response(null, { status: 302, headers: { location: "http://[::ffff:7f00:1]/" } });
    }),
  ).rejects.toThrow();
  expect(requests).toBe(1);
});

it("cancels oversized page streams and refuses binary bodies", async () => {
  let cancelled = false;
  await expect(
    readPublicPage(
      "https://example.com/large",
      new AbortController().signal,
      async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "content-type": "text/html" } },
        ),
    ),
  ).rejects.toThrow();
  expect(cancelled).toBe(true);
  await expect(
    readPublicPage(
      "https://example.com/binary",
      new AbortController().signal,
      async () =>
        new Response("binary", { headers: { "content-type": "application/octet-stream" } }),
    ),
  ).rejects.toThrow();
});
