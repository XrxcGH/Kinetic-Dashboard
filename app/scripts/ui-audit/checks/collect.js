// What the checks look at: every visible element (all, allSet) and every visible text run (texts).
const all = [];
{
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (SKIP_TAGS.has(n.tagName) || n.id === OVERLAY_ID || n.hasAttribute('data-audit-ignore') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (visible(n)) all.push(n);
}
const allSet = new Set(all);
stats.elements = all.length;

// Text runs: one per text node with visible characters, with its line boxes.
const texts = [];
{
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n && texts.length < 4000; n = walker.nextNode()) {
    const p = n.parentElement;
    if (!p || !allSet.has(p) || !/[\p{L}\p{N}]/u.test(n.data)) continue;
    if (SKIP_TAGS.has(p.tagName) || p.closest('select, textarea')) continue;
    range.selectNodeContents(n);
    const lines = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
    if (!lines.length) continue;
    texts.push({ node: n, el: p, lines, box: union(lines), text: n.data.replace(/\s+/g, ' ').trim() });
  }
}
stats.textNodes = texts.length;
