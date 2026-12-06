import { assert, describe, it } from "@effect/vitest";

import { BotAvatarImageError, generateBotAvatarImage } from "./botAvatarImage.ts";

const KEY = "sk-unit-test-key-0123456789";

const failureOf = async (run: () => Promise<unknown>): Promise<Error> => {
  try {
    await run();
  } catch (cause) {
    return cause as Error;
  }
  throw new Error("Expected a failure");
};

describe("generating a bot picture", () => {
  it("sends the key only in a header and returns the picture", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const image = await generateBotAvatarImage(
      { apiKey: KEY, description: "A cheerful comet" },
      (async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), init });
        return Response.json({ data: [{ b64_json: "aGVsbG8=" }] });
      }) as unknown as typeof fetch,
    );
    assert.equal(image, "data:image/png;base64,aGVsbG8=");
    assert.notInclude(calls[0]!.url, KEY);
    assert.notInclude(String(calls[0]!.init.body), KEY);
    assert.include(String(calls[0]!.init.body), "A cheerful comet");
  });

  it("tries the older model when the newer one isn't available", async () => {
    const models: Array<string> = [];
    const image = await generateBotAvatarImage({ apiKey: KEY, description: "x" }, (async (
      _url: string,
      init: RequestInit,
    ) => {
      const { model } = JSON.parse(String(init.body)) as { model: string };
      models.push(model);
      return models.length === 1
        ? Response.json({ error: { message: "unknown model" } }, { status: 404 })
        : Response.json({ data: [{ b64_json: "aGk=" }] });
    }) as unknown as typeof fetch);
    assert.equal(models.length, 2);
    assert.include(image, "aGk=");
  });

  it("explains a rejected key and a limit in plain words, without repeating the key", async () => {
    const answering = (status: number) =>
      (async () =>
        Response.json({ error: { message: `bad ${KEY}` } }, { status })) as unknown as typeof fetch;
    const rejected = await failureOf(() =>
      generateBotAvatarImage({ apiKey: KEY, description: "x" }, answering(401)),
    );
    assert.instanceOf(rejected, BotAvatarImageError);
    assert.include(rejected.message, "rejected your API key");
    assert.notInclude(rejected.message, KEY);
    const limited = await failureOf(() =>
      generateBotAvatarImage({ apiKey: KEY, description: "x" }, answering(429)),
    );
    assert.include(limited.message, "limiting requests");
  });

  it("explains an unreachable service and an empty answer", async () => {
    const down = await failureOf(() =>
      generateBotAvatarImage({ apiKey: KEY, description: "x" }, (async () => {
        throw new Error("down");
      }) as unknown as typeof fetch),
    );
    assert.include(down.message, "can't be reached");
    const empty = await failureOf(() =>
      generateBotAvatarImage({ apiKey: KEY, description: "x" }, (async () =>
        Response.json({ data: [] })) as unknown as typeof fetch),
    );
    assert.include(empty.message, "didn't send a picture");
  });
});
