// The one-time "Use this project's dashboard layout" card (item 9 S17b).  When the Project folder (Settings > Project)
// holds TeamCode/src/main/assets/kinetic/layout.json and that layout differs from the one on screen, a slim card above
// the grid offers it.  "Use this layout…" asks first (layoutFiles.openProjectLayout: Ctrl+Z undoes it); using it or
// dismissing it is remembered per project folder, so the card never comes back for that project.  A starter template
// project (lib/useTemplateProject.ts) is named on the card; any project with the file gets the offer.  Desktop app only:
// a plain browser cannot read the folder, and a deployed robot already serves the same file as its fallback layout.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DashIcon } from './icons';
import { fitLayout, useLayout } from './layoutStore';
import { openProjectLayout, readProjectLayout } from './layoutFiles';
import { layoutDiffSummary, markOfferAnswered, offerAnswered, parseOfferRecord, PROJECT_LAYOUT_OFFER_KEY, projectLayoutDiffers } from './projectLayout';
import type { DashboardLayout } from './types';
import { dashTabId } from './TabBar';
import { useTemplateProject } from '../lib/useTemplateProject';
import { templateTitle } from '../lib/templateProject';
import { readLS, writeLS } from '../lib/storage';

function answeredFor(dir: string): boolean {
  return offerAnswered(parseOfferRecord(readLS(PROJECT_LAYOUT_OFFER_KEY)), dir);
}

function markAnswered(dir: string) {
  writeLS(PROJECT_LAYOUT_OFFER_KEY, JSON.stringify(markOfferAnswered(parseOfferRecord(readLS(PROJECT_LAYOUT_OFFER_KEY)), dir)));
}

/** Rendered by DashboardPage above the grid; null unless there is a project layout to offer. */
export function ProjectLayoutOffer() {
  const { dir, project } = useTemplateProject();
  const loaded = useLayout((s) => s.loaded);
  const current = useLayout((s) => s.layout);
  // The project's layout and the folder it was read from (a new folder drops the last one's copy while it reads).
  const [offer, setOffer] = useState<{ dir: string; layout: DashboardLayout } | null>(null);
  const [answered, setAnswered] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOffer(null);
    setAnswered(!dir || answeredFor(dir));
    if (!dir || answeredFor(dir)) return;
    let live = true;
    readProjectLayout(dir).then(
      (layout) => {
        // A layout with no tabs has nothing to offer.
        if (live && layout?.tabs.length) setOffer({ dir, layout });
      },
      () => {
        /* not a Kinetic layout: no offer (File > Open from a file says what is wrong with it) */
      },
    );
    return () => {
      live = false;
    };
  }, [dir]);

  const ref = useRef<HTMLElement>(null);
  // Compared as replaceLayout would show it (widgets below today's minimum size enlarged), so a used layout matches.
  const fitted = useMemo(() => (offer ? fitLayout(offer.layout).layout : null), [offer]);
  const differs = useMemo(() => !!fitted && projectLayoutDiffers(fitted, current), [fitted, current]);
  const summary = useMemo(() => (fitted && differs ? layoutDiffSummary(fitted, current) : ''), [fitted, differs, current]);
  if (!loaded || !offer || offer.dir !== dir || answered || !differs) return null;

  const from = project ? `${templateTitle(project.template)}: ` : '';
  const answer = () => {
    // The card goes away: focus moves from its buttons to the selected tab instead of falling to the page.
    const hadFocus = !!ref.current?.contains(document.activeElement);
    markAnswered(offer.dir);
    setAnswered(true);
    if (hadFocus) requestAnimationFrame(() => document.getElementById(dashTabId(useLayout.getState().activeTabId))?.focus());
  };
  const use = async () => {
    setBusy(true);
    const ok = await openProjectLayout(offer.dir, offer.layout);
    setBusy(false);
    if (ok) answer();
  };

  return (
    <section ref={ref} className="dash-project-offer fade-in" aria-labelledby="dash-project-offer-title">
      <span className="dash-project-offer-icon" aria-hidden>
        <DashIcon name="layout" size={18} />
      </span>
      <div className="dash-project-offer-text">
        <div id="dash-project-offer-title" className="dash-project-offer-title">
          This project has its own dashboard layout
        </div>
        <p>
          {from}
          {summary} Your tabs stay as they are until you choose.
        </p>
      </div>
      <div className="dash-project-offer-actions">
        <button type="button" className={`btn small primary${busy ? ' busy' : ''}`} onClick={() => void use()} disabled={busy}>
          Use this project's layout…
        </button>
        <button
          type="button"
          className="btn small ghost icon"
          onClick={answer}
          aria-label="Dismiss: do not offer this project's layout again"
          title="Not offered again for this project. File > Open from a file opens it any time."
        >
          <DashIcon name="close" />
        </button>
      </div>
    </section>
  );
}
