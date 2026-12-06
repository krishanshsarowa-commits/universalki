import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { useTheme } from "../../hooks/useTheme";
import { ThemeLibrary } from "./ThemeSettings";

function ThemePicker() {
  const theme = useTheme();
  return (
    <ThemeLibrary
      {...theme}
      customThemes={[]}
      initialAppearance={theme.resolvedTheme}
      isImportOpen={false}
      onImportOpenChange={() => {}}
    />
  );
}

it("selects and persists every UniversalKi theme from the appearance library", async () => {
  await using screen = await render(<ThemePicker />);
  for (const [label, id] of [
    ["Orange Galaxy", "orange-galaxy"],
    ["Original", "original"],
    ["UNI style 1", "uni-style-1"],
    ["UNI style 2", "uni-style-2"],
    ["UNI style 3", "uni-style-3"],
  ]) {
    await screen.getByRole("button", { name: `Use ${label} theme`, exact: true }).click();
    await vi.waitFor(() => {
      expect(window.localStorage.getItem("t3code:theme")).toBe(id);
      expect(document.documentElement.dataset.themeId).toBe(id);
    });
  }
});
