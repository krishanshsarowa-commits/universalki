import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { ArtifactPreview } from "./ArtifactPreview";

it("keeps imported active HTML outside the application origin", async () => {
  const title = document.title;
  await using screen = await render(
    <ArtifactPreview
      title="Untrusted document"
      content={
        '<h1>Imported document</h1><script>parent.document.title="compromised"</script><img src="data:,broken" onerror="parent.document.title=\'compromised\'">'
      }
    />,
  );
  const frame = screen.container.querySelector("iframe")!;
  await expect.element(screen.getByTitle("Untrusted document")).toBeVisible();
  await vi.waitFor(() => {
    expect(frame.contentWindow).not.toBeNull();
    expect(() => frame.contentWindow!.document).toThrow();
  });
  expect(document.title).toBe(title);
});
