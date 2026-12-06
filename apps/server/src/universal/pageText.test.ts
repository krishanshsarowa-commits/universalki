import { expect, it } from "vite-plus/test";
import { htmlToText } from "./pageText.ts";

const READER_LIMIT = 2 * 1024 * 1024;
const crafted = (unit: string) => unit.repeat(Math.ceil(READER_LIMIT / unit.length));

it("extracts readable text and drops scripts, styles, navigation and comments", () => {
  const page = htmlToText(
    "<!doctype html><html><head><TITLE>Report &amp; notes</TITLE><style>p{}</style></head>" +
      "<body><nav>Menu</nav><!-- hidden --><h1>Heading</h1><p>First&nbsp;line<br/>second line</p>" +
      "<SCRIPT>steal()</SCRIPT><div>Total: 5 < 6</div><svg><title>icon</title></svg></body></html>",
  );
  expect(page.title).toBe("Report & notes");
  expect(page.text).toBe("Report & notes Heading\nFirst line\nsecond line\nTotal: 5 < 6");
});

// Unclosed markup at the 2 MiB reader limit stalled the previous lazy regular
// expressions for minutes to hours; the single-pass scanner keeps it as text.
it("keeps unclosed markup at the reader limit as text", () => {
  const brackets = crafted("<");
  expect(htmlToText(brackets).text).toBe(brackets);
  const navigation = crafted("<nav ");
  expect(htmlToText(navigation).text).toBe(navigation.trimEnd());
  const comments = crafted("<!--");
  expect(htmlToText(comments).text).toBe(comments);
  expect(htmlToText(crafted("<script ")).text.startsWith("<script <script ")).toBe(true);
});

it("removes repeated complete tags at the reader limit", () => {
  expect(htmlToText(crafted("<title>"))).toEqual({ title: "", text: "" });
  expect(htmlToText(crafted("<x>")).text).toBe("");
});
