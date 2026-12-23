// Draws the findings' numbered outlines on the page for a screenshot, and removes them.
function outline(findings) {
  clearOutline();
  const Z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const host = document.createElement('div');
  host.id = OVERLAY_ID;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:2147483647;zoom:${1 / Z};`;
  const COLORS = { 3: '#ff1f4b', 2: '#ff9f1a', 1: '#1fa3ff' };
  findings.forEach((f, i) => {
    if (!f.rect) return;
    const c = COLORS[f.sev] || '#1fa3ff';
    const b = document.createElement('div');
    b.style.cssText = `position:absolute;left:${f.rect.x - 2}px;top:${f.rect.y - 2}px;width:${f.rect.w + 4}px;height:${f.rect.h + 4}px;outline:2px solid ${c};outline-offset:0;background:${c}14;box-sizing:border-box;`;
    const tag = document.createElement('div');
    tag.textContent = String(i + 1);
    tag.style.cssText = `position:absolute;left:-2px;top:-15px;font:700 10px/13px system-ui,sans-serif;color:#fff;background:${c};padding:0 3px;border-radius:3px;`;
    b.appendChild(tag);
    host.appendChild(b);
  });
  document.documentElement.appendChild(host);
}

function clearOutline() {
  document.getElementById(OVERLAY_ID)?.remove();
}
