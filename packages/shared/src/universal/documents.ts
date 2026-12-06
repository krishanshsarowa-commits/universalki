// @effect-diagnostics preferSchemaOverJson:off -- Preserved standalone artifact format embeds escaped JSON for portable exports.
// AI Docs + AI Sheets renderers. Same pattern as slides.ts: the model supplies
// structured tool input, these produce self-contained HTML artifacts
// (previewable in ArtifactPanel, downloadable, printable to PDF).

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── AI Docs ──────────────────────────────────────────────────────────

export interface DocInput {
  title: string;
  /** Document body as HTML (headings, paragraphs, lists, tables). */
  bodyHtml: string;
}

export function parseDocInput(input: Record<string, unknown>): DocInput | null {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const bodyHtml = typeof input.body_html === "string" ? input.body_html.trim() : "";
  if (!title || !bodyHtml) return null;
  return { title, bodyHtml };
}

export function docToHtml(doc: DocInput): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${esc(doc.title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f4f6; font-family: Georgia, 'Times New Roman', serif; color: #1f2937; }
  .page { max-width: 760px; margin: 32px auto; background: #fff; padding: 64px 72px; box-shadow: 0 1px 8px rgba(0,0,0,.08); border-radius: 4px; }
  h1.doc-title { font-size: 2rem; margin: 0 0 0.4rem; border-bottom: 3px solid #f59e0b; padding-bottom: 0.6rem; }
  .doc-body h1 { font-size: 1.5rem; margin-top: 2rem; }
  .doc-body h2 { font-size: 1.25rem; margin-top: 1.6rem; }
  .doc-body h3 { font-size: 1.05rem; margin-top: 1.2rem; }
  .doc-body p, .doc-body li { font-size: 1rem; line-height: 1.75; }
  .doc-body table { border-collapse: collapse; width: 100%; margin: 1rem 0; font-family: system-ui, sans-serif; font-size: 0.9rem; }
  .doc-body th, .doc-body td { border: 1px solid #d1d5db; padding: 8px 10px; text-align: left; }
  .doc-body th { background: #fef3c7; }
  .doc-body blockquote { border-left: 4px solid #f59e0b; margin: 1rem 0; padding: 0.2rem 0 0.2rem 1rem; color: #6b7280; }
  .doc-body code { font-family: Consolas, monospace; background: #f3f4f6; padding: 1px 5px; border-radius: 3px; font-size: 0.88em; }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; padding: 24px 8px; max-width: none; } }
</style>
</head>
<body>
<div class="page">
  <h1 class="doc-title">${esc(doc.title)}</h1>
  <div class="doc-body">${doc.bodyHtml}</div>
</div>
</body>
</html>`;
}

// ── AI Sheets ────────────────────────────────────────────────────────

export interface SheetInput {
  title: string;
  columns: string[];
  rows: string[][];
}

export function parseSheetInput(input: Record<string, unknown>): SheetInput | null {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const columns = Array.isArray(input.columns)
    ? input.columns.filter((c): c is string => typeof c === "string" && !!c.trim())
    : [];
  const rows = Array.isArray(input.rows)
    ? input.rows
        .filter((r): r is unknown[] => Array.isArray(r))
        .map((r) => r.map((cell) => (cell === null || cell === undefined ? "" : String(cell))))
    : [];
  if (!title || columns.length === 0 || rows.length === 0) return null;
  return { title, columns, rows };
}

export function sheetToHtml(sheet: SheetInput): string {
  const header = sheet.columns
    .map((c, i) => `<th data-col="${i}">${esc(c)} <span class="dir"></span></th>`)
    .join("");
  const body = sheet.rows
    .map((r) => `<tr>${sheet.columns.map((_, i) => `<td>${esc(r[i] ?? "")}</td>`).join("")}</tr>`)
    .join("");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${esc(sheet.title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #111827; }
  .bar { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 2px solid #f59e0b; position: sticky; top: 0; background: #fff; }
  .bar h1 { font-size: 1rem; margin: 0; flex: 1; }
  .bar input { padding: 6px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 0.85rem; width: 200px; }
  .bar button { padding: 6px 12px; border: 1px solid #d1d5db; border-radius: 6px; background: #fef3c7; font-size: 0.85rem; cursor: pointer; }
  table { border-collapse: collapse; width: 100%; font-size: 0.88rem; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 8px 12px; text-align: left; white-space: nowrap; }
  th { background: #f9fafb; position: sticky; top: 53px; cursor: pointer; user-select: none; font-weight: 600; }
  th:hover { background: #fef3c7; }
  tbody tr:nth-child(even) { background: #fafafa; }
  tbody tr:hover { background: #fffbeb; }
  .count { padding: 8px 16px; color: #6b7280; font-size: 0.8rem; }
</style>
</head>
<body>
<div class="bar">
  <h1>${esc(sheet.title)}</h1>
  <input id="filter" placeholder="Filter rows…">
  <button id="csv">Export CSV</button>
</div>
<table id="sheet"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>
<div class="count" id="count"></div>
<script>
  var table = document.getElementById('sheet');
  var tbody = table.tBodies[0];
  var countEl = document.getElementById('count');
  function updateCount() {
    var visible = [].filter.call(tbody.rows, function (r) { return r.style.display !== 'none'; }).length;
    countEl.textContent = visible + ' / ' + tbody.rows.length + ' rows';
  }
  document.getElementById('filter').addEventListener('input', function () {
    var q = this.value.toLowerCase();
    [].forEach.call(tbody.rows, function (r) {
      r.style.display = r.textContent.toLowerCase().indexOf(q) > -1 ? '' : 'none';
    });
    updateCount();
  });
  var sortDir = {};
  [].forEach.call(table.tHead.rows[0].cells, function (th) {
    th.addEventListener('click', function () {
      var col = +th.dataset.col;
      var dir = sortDir[col] = -(sortDir[col] || -1);
      var rows = [].slice.call(tbody.rows);
      rows.sort(function (a, b) {
        var x = a.cells[col].textContent, y = b.cells[col].textContent;
        var nx = parseFloat(x.replace(/[^0-9.\\-]/g, '')), ny = parseFloat(y.replace(/[^0-9.\\-]/g, ''));
        if (!isNaN(nx) && !isNaN(ny)) return (nx - ny) * dir;
        return x.localeCompare(y) * dir;
      });
      rows.forEach(function (r) { tbody.appendChild(r); });
      [].forEach.call(table.tHead.querySelectorAll('.dir'), function (el) { el.textContent = ''; });
      th.querySelector('.dir').textContent = dir > 0 ? '\\u2191' : '\\u2193';
    });
  });
  document.getElementById('csv').addEventListener('click', function () {
    var lines = [];
    var quote = function (s) { return '"' + s.replace(/"/g, '""') + '"'; };
    lines.push([].map.call(table.tHead.rows[0].cells, function (c) { return quote(c.textContent.replace(/[\\u2191\\u2193]/g, '').trim()); }).join(','));
    [].forEach.call(tbody.rows, function (r) {
      if (r.style.display === 'none') return;
      lines.push([].map.call(r.cells, function (c) { return quote(c.textContent); }).join(','));
    });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\\n')], { type: 'text/csv' }));
    a.download = 'sheet.csv';
    a.click();
  });
  updateCount();
</script>
</body>
</html>`;
}
