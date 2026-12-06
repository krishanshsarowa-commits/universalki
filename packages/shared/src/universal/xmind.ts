// @effect-diagnostics preferSchemaOverJson:off globalRandom:off globalDate:off -- Preserved standalone artifact format embeds escaped JSON for portable exports.
// AI Mindmap: tree schema, HTML preview renderer, and .xmind export.
// Same pattern as slides.ts/pptx.ts — the model supplies a structured tree as
// create_mindmap tool input; mindmapToHtml renders a previewable artifact and
// exportMindmapToXmind writes a real .xmind file (a ZIP of content.json +
// metadata.json + manifest.json) matching the simple-mind-map / XMind schema.

export interface MindNode {
  title: string;
  children: MindNode[];
}

export interface Mindmap {
  title: string;
  children: MindNode[];
}

// ── Input parsing ────────────────────────────────────────────────────

/** Normalize a raw node tree; caps depth and total nodes so one call can't blow up. */
function normNodes(raw: unknown, depth: number, budget: { n: number }): MindNode[] {
  if (!Array.isArray(raw) || depth > 8) return [];
  const out: MindNode[] = [];
  for (const item of raw) {
    if (budget.n <= 0) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    if (!title) continue;
    budget.n--;
    out.push({ title, children: normNodes(rec.children, depth + 1, budget) });
  }
  return out;
}

export function parseMindmapInput(input: Record<string, unknown>): Mindmap | null {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const children = normNodes(input.nodes, 1, { n: 500 });
  if (!title || children.length === 0) return null;
  return { title, children };
}

// ── HTML preview ─────────────────────────────────────────────────────

export const MINDMAP_DATA_ID = "mindmap-data";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderNode(node: MindNode, depth: number): string {
  const cls = depth === 0 ? "root" : `d${Math.min(depth, 3)}`;
  const tg = node.children.length
    ? `<button class="tg" aria-label="Toggle branch">&lt;</button>`
    : "";
  const kids = node.children.length
    ? `<div class="kids">${node.children.map((c) => renderNode(c, depth + 1)).join("")}</div>`
    : "";
  return `<div class="branch"><div class="nw"><div class="node ${cls}">${esc(node.title)}</div>${tg}</div>${kids}</div>`;
}

/** Recover the structured mindmap from a rendered mindmap-HTML artifact, if present. */
export function extractMindmapFromHtml(html: string): Mindmap | null {
  const m = html.match(
    new RegExp(`<script type="application/json" id="${MINDMAP_DATA_ID}">([\\s\\S]*?)</script>`),
  );
  if (!m) return null;
  try {
    const mm = JSON.parse(m[1]!) as Mindmap;
    return mm && typeof mm.title === "string" && Array.isArray(mm.children) ? mm : null;
  } catch {
    return null;
  }
}

export function mindmapToHtml(mm: Mindmap): string {
  const tree = renderNode({ title: mm.title, children: mm.children }, 0);
  const data = JSON.stringify(mm).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${esc(mm.title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f8fafc; font-family: Georgia, 'Times New Roman', serif; color: #1e293b; }
  #w { position: relative; display: inline-block; padding: 48px 64px; min-width: 100%; }
  #l { position: absolute; top: 0; left: 0; pointer-events: none; }
  .branch { display: flex; align-items: center; position: relative; }
  .nw { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .kids { display: flex; flex-direction: column; justify-content: center; gap: 18px; margin-left: 72px; }
  .kids.hide { display: none; }
  .node { padding: 12px 22px; border-radius: 12px; font-size: 1rem; line-height: 1.3;
          box-shadow: 0 1px 3px rgba(0,0,0,.12); white-space: nowrap; }
  .node.root { background: #c7c3f0; font-weight: 600; font-size: 1.08rem; }
  .node.d1 { background: #bcd6ef; }
  .node.d2 { background: #a6e0c8; }
  .node.d3 { background: #e2e8f0; font-size: 0.9rem; }
  .tg { width: 24px; height: 24px; border-radius: 50%; border: 0; background: #c3d6ea; color: #334155;
        font: 13px/1 monospace; cursor: pointer; flex-shrink: 0; padding: 0; }
  .tg:hover { background: #a9c4e0; }
</style>
</head>
<body>
<div id="w"><svg id="l"></svg>${tree}</div>
<script type="application/json" id="${MINDMAP_DATA_ID}">${data}</script>
<script>
(function () {
  var w = document.getElementById('w');
  var svg = document.getElementById('l');
  function draw() {
    svg.setAttribute('width', w.scrollWidth);
    svg.setAttribute('height', w.scrollHeight);
    var wr = w.getBoundingClientRect(), d = '';
    w.querySelectorAll('.branch').forEach(function (b) {
      var kids = null, nw = null;
      for (var i = 0; i < b.children.length; i++) {
        if (b.children[i].className.indexOf('kids') === 0) kids = b.children[i];
        if (b.children[i].className === 'nw') nw = b.children[i];
      }
      if (!kids || kids.classList.contains('hide')) return;
      var f = nw.getBoundingClientRect();
      var x1 = f.right - wr.left, y1 = f.top + f.height / 2 - wr.top;
      for (var j = 0; j < kids.children.length; j++) {
        var cn = kids.children[j].querySelector(':scope > .nw');
        if (!cn) continue;
        var t = cn.getBoundingClientRect();
        var x2 = t.left - wr.left, y2 = t.top + t.height / 2 - wr.top;
        var mx = (x1 + x2) / 2;
        d += 'M' + x1 + ' ' + y1 + 'C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2;
      }
    });
    svg.innerHTML = '<path d="' + d + '" fill="none" stroke="#7ba3d6" stroke-width="2"/>';
  }
  w.addEventListener('click', function (e) {
    var tg = e.target.closest('.tg');
    if (!tg) return;
    var kids = tg.parentNode.parentNode.querySelector(':scope > .kids');
    if (!kids) return;
    var hidden = kids.classList.toggle('hide');
    tg.innerHTML = hidden ? '&gt;' : '&lt;';
    draw();
  });
  window.addEventListener('resize', draw);
  draw();
})();
</script>
</body>
</html>`;
}

// ── .xmind export (ZIP writer) ───────────────────────────────────────

// XMind ids are opaque; any unique string works for the simple-mind-map ecosystem.
function makeId(): string {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
}

function toTopic(node: MindNode): unknown {
  return {
    id: makeId(),
    structureClass: "org.xmind.ui.logic.right",
    title: node.title,
    children: { attached: node.children.map(toTopic) },
  };
}

function buildSheet(mm: Mindmap, sheetId: string): unknown {
  return {
    id: sheetId,
    class: "sheet",
    title: mm.title,
    extensions: [],
    topicPositioning: "fixed",
    topicOverlapping: "overlap",
    coreVersion: "2.100.0",
    rootTopic: {
      id: makeId(),
      structureClass: "org.xmind.ui.logic.right",
      title: mm.title,
      children: { attached: mm.children.map(toTopic) },
      class: "topic",
    },
  };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(n: number): Uint8Array {
  return new Uint8Array([n & 0xff, (n >>> 8) & 0xff]);
}
function u32(n: number): Uint8Array {
  return new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
}
function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

// Minimal STORED (no-compression) ZIP writer. A .xmind is a plain ZIP; stored
// entries are a valid container that XMind and simple-mind-map open fine.
// ponytail: stored, not deflated — swap in fflate's zipSync if file size matters.
export function zipStore(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;
    const header = concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(size),
      u32(size),
      u16(name.length),
      u16(0),
      name,
    ]);
    local.push(header, e.data);
    central.push(
      concat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(crc),
        u32(size),
        u32(size),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    offset += header.length + e.data.length;
  }
  const cd = concat(central);
  const eocd = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(cd.length),
    u32(offset),
    u16(0),
  ]);
  return concat([concat(local), cd, eocd]);
}

/** Build the .xmind bytes for a mindmap (content.json + metadata.json + manifest.json). */
export function mindmapToXmindBytes(mm: Mindmap): Uint8Array {
  const enc = new TextEncoder();
  const sheetId = "simpleMindMap_" + Date.now();
  const content = JSON.stringify([buildSheet(mm, sheetId)]);
  const metadata = JSON.stringify({
    modifier: "",
    dataStructureVersion: "2",
    creator: { name: "mind-map" },
    layoutEngineVersion: "3",
    activeSheetId: sheetId,
  });
  const manifest = JSON.stringify({ "file-entries": { "content.json": {}, "metadata.json": {} } });
  return zipStore([
    { name: "content.json", data: enc.encode(content) },
    { name: "metadata.json", data: enc.encode(metadata) },
    { name: "manifest.json", data: enc.encode(manifest) },
  ]);
}
