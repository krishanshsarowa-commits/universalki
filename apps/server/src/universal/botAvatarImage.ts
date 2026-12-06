/**
 * Asks OpenAI for a picture. A plain function with its transport passed in, so it can be tested
 * without the network. The key travels only in the header, and is never in an error message.
 */
const IMAGE_MODELS = ["gpt-image-2", "gpt-image-1"] as const;

// @effect-diagnostics-next-line extendsNativeError:off - thrown in promise code and matched with instanceof
export class BotAvatarImageError extends Error {
  override readonly name = "BotAvatarImageError";
}

export async function generateBotAvatarImage(
  input: { readonly apiKey: string; readonly description: string; readonly signal?: AbortSignal },
  transport: typeof fetch = fetch,
): Promise<string> {
  const prompt = `A small, friendly round character picture for a chat app, on a plain dark background, no text: ${input.description}`;
  let lastStatus = 0;
  for (const model of IMAGE_MODELS) {
    let response: Response;
    try {
      response = await transport("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${input.apiKey}` },
        body: JSON.stringify({ model, prompt, size: "1024x1024", quality: "low", n: 1 }),
        ...(input.signal ? { signal: input.signal } : {}),
      });
    } catch {
      throw new BotAvatarImageError(
        "OpenAI can't be reached. Check your connection and try again.",
      );
    }
    lastStatus = response.status;
    if (response.ok) {
      const body = (await response.json().catch(() => undefined)) as
        | { readonly data?: ReadonlyArray<{ readonly b64_json?: string }> }
        | undefined;
      const image = body?.data?.[0]?.b64_json;
      if (!image) throw new BotAvatarImageError("OpenAI didn't send a picture back. Try again.");
      return `data:image/png;base64,${image}`;
    }
    await response.body?.cancel().catch(() => undefined);
    // Only an unknown model is worth trying again with another one.
    if (response.status !== 400 && response.status !== 404) break;
  }
  if (lastStatus === 401 || lastStatus === 403) {
    throw new BotAvatarImageError("OpenAI rejected your API key. Check it in Settings.");
  }
  if (lastStatus === 429) {
    throw new BotAvatarImageError("OpenAI is limiting requests on this key. Try again later.");
  }
  throw new BotAvatarImageError("OpenAI couldn't make this picture. Try a different description.");
}
