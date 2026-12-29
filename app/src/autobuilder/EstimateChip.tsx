// The Timeline's "Estimated AUTO" chip: the estimate of the open auto
// in one line ("Estimated AUTO: LEAVE 3 + PARK 5 + 1 HIVE TIP 20 = 28", math/score.ts estimateText), and a popover with
// each part, every assumption, and the team's counts the estimate reads (editable; stored with the season's params in
// app settings, season.params.<packId>, so the Season rules card and the Practice page's tip assist read the same
// values).  No season pack, or nothing to score, shows "No AUTO estimate" and says why: never a zero score.
//
// `useOpenAutoEstimate` reads the stores (the open auto, the active season, its params, and the shot log) and hands
// them to useAutoEstimate.ts, which does the gathering and the math.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { KAuto } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { autoTimeline } from './derived';
import { AbIcon } from './icons';
import { NumberField } from './panels/controls';
import { shownState, useOptimizer } from './optimize/ui/state';
import { allPaths, fileKey, useAutoBuilder } from './store';
import { useActiveSeason, useSeasonParams } from '../lib/season';
import { readJSON } from '../lib/storage';
import { cssZoomFactor } from '../lib/uiScale';
import { SHOT_LOG_KEY, useAutoEstimate, type EstimateView, type TimelineFor } from './useAutoEstimate';
import './estimate.css';

/** The stored shot log, read again when another window changes it or this one gets the focus back. */
function useShotLog(): unknown {
  const [log, setLog] = useState<unknown>(() => readJSON<unknown>(SHOT_LOG_KEY, []));
  useEffect(() => {
    let last = JSON.stringify(log);
    const read = () => {
      const next = readJSON<unknown>(SHOT_LOG_KEY, []);
      const text = JSON.stringify(next);
      if (text === last) return;
      last = text;
      setLog(next);
    };
    window.addEventListener('storage', read);
    window.addEventListener('focus', read);
    return () => {
      window.removeEventListener('storage', read);
      window.removeEventListener('focus', read);
    };
    // Read once per mount; the listeners keep it current.
  }, []);
  return log;
}

export interface OpenAutoEstimate {
  view: EstimateView | null;
  pack: SeasonPack | null;
  setParam(id: string, value: number | null): void;
}

/** The estimate of the auto named `name` (null name: nothing to estimate), with the optimizer's result while it waits. */
export function useOpenAutoEstimate(name: string | null): OpenAutoEstimate {
  useOptimizer((o) => o.result);
  const auto = useAutoBuilder((s) => (name ? (shownState(s).files[fileKey('auto', name)]?.doc as KAuto | undefined) : undefined)) ?? null;
  const files = useAutoBuilder((s) => shownState(s).files);
  const project = useAutoBuilder((s) => shownState(s).project);
  const alliance = useAutoBuilder((s) => s.view.alliance);
  const { pack } = useActiveSeason();
  const [params, setParams] = useSeasonParams(pack);
  const shotLog = useShotLog();
  const timelineFor = useMemo<TimelineFor>(() => {
    const paths = allPaths({ files } as never);
    return (a) => (auto ? autoTimeline(auto, paths, project, a) : { totalS: 0, items: [], drives: [], startPose: null, issues: [] });
  }, [auto, files, project]);
  const view = useAutoEstimate({ pack, project, auto, timelineFor, alliance, params, shotLog });
  const setParam = useCallback((id: string, value: number | null) => setParams(id, value), [setParams]);
  return { view, pack, setParam };
}

const STATUS_ICON: Record<EstimateView['parts'][number]['status'], string> = { yes: '✓', no: '✕', count: '#', unknown: '?' };

/** The chip next to the AUTO fit chip, and its popover. */
export function EstimateChip({ est }: { est: OpenAutoEstimate }) {
  const { view } = est;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popId = useId();
  if (!view) return null;
  const ready = view.state === 'ready';
  const label = ready ? `${view.chipText}. Show the assumptions` : `${view.chipText}. Show why`;
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`ab-chip ab-chip-btn ab-est-chip${ready ? '' : ' ab-est-empty'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={label}
        title={view.chipText}
        data-audit-allow-truncate
        onClick={() => setOpen((v) => !v)}
      >
        <AbIcon name={ready ? 'sparkle' : 'warn'} size={13} />
        <span className="ab-chip-text">{view.chipText}</span>
      </button>
      {open && btnRef.current && <EstimatePopover id={popId} anchor={btnRef.current} est={est} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The popover, above the chip (the Timeline sits at the bottom of the page) and kept inside the window.  Escape, a
 * click outside, or tabbing past either end closes it and gives the focus back to the chip.
 */
function EstimatePopover({ id, anchor, est, onClose }: { id: string; anchor: HTMLElement; est: OpenAutoEstimate; onClose(): void }) {
  const { view, setParam } = est;
  const ref = useRef<HTMLDivElement>(null);
  const headId = useId();
  const [pos, setPos] = useState<{ left: number; bottom: number; maxH: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const z = cssZoomFactor();
      const a = anchor.getBoundingClientRect();
      const bar = document.querySelector('.connbar')?.getBoundingClientRect().bottom ?? 0; // its STOP stays in view
      const w = el.offsetWidth * z;
      const left = Math.max(6, Math.min(a.right - w, window.innerWidth - w - 6));
      setPos({ left: left / z, bottom: (window.innerHeight - a.top + 6) / z, maxH: Math.max(120, a.top - 12 - bar) / z });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor]);

  const placed = pos != null;
  useEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t)) return;
      onClose();
    };
    const onResize = () => onClose();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onResize);
    };
    // Set up once per opening: onClose only flips the chip's flag.
  }, [anchor]);

  if (!view) return null;
  const closeToChip = () => {
    onClose();
    anchor.focus();
  };
  return createPortal(
    <div
      ref={ref}
      id={id}
      className="ab-est-pop"
      role="dialog"
      aria-labelledby={headId}
      tabIndex={-1}
      style={{ left: pos?.left ?? 0, bottom: pos?.bottom ?? 0, maxHeight: pos?.maxH, visibility: pos ? undefined : 'hidden' }}
      onKeyDown={(ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          closeToChip();
          return;
        }
        if (ev.key !== 'Tab') return;
        const focusable = [...(ref.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"]), select, [href]') ?? [])].filter((x) => !x.hasAttribute('disabled'));
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const at = document.activeElement;
        if ((!ev.shiftKey && (at === last || !last)) || (ev.shiftKey && (at === first || at === ref.current))) {
          ev.preventDefault();
          closeToChip();
        }
      }}
    >
      <div className="ab-est-head">
        <h3 id={headId} className="ab-est-title">
          AUTO estimate
        </h3>
        <button type="button" className="btn ghost icon small" aria-label="Close" title="Close (Esc)" onClick={closeToChip}>
          <span aria-hidden>×</span>
        </button>
      </div>
      {view.state === 'ready' ? <p className="ab-est-total">{view.chipText}</p> : <p className="ab-est-empty-text">{view.emptyText}</p>}

      {view.parts.length > 0 && (
        <section className="ab-est-sec" aria-label="Parts">
          <h4 className="ab-sub">Parts</h4>
          <ul className="ab-est-parts">
            {view.parts.map((p) => (
              <li key={p.id} className={`ab-est-part ab-est-${p.status}`}>
                <span className="ab-est-part-icon" aria-hidden>
                  {STATUS_ICON[p.status]}
                </span>
                <span className="ab-est-part-label">{p.label}</span>
                <span className="ab-est-part-text">{p.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view.assumptions.length > 0 && (
        <section className="ab-est-sec" aria-label="Assumptions">
          <h4 className="ab-sub">Assumptions</h4>
          <ul className="ab-est-list">
            {view.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </section>
      )}

      {view.params.length > 0 && (
        <section className="ab-est-sec" aria-label="Your counts">
          <h4 className="ab-sub">Your counts</h4>
          <p className="hint">Measured on your field. Saved with the season rules, so the Practice page uses the same counts.</p>
          <div className="ab-est-params">
            {view.params.map((p) => {
              // A count of pieces is a whole number of at least 1; any other param (a factor a value model reads) may
              // be a fraction, as in the Season rules card.
              const whole = p.unit === 'pieces';
              return (
                <NumberField
                  key={p.id}
                  label={whole || !p.unit ? p.label : `${p.label} (${p.unit})`}
                  value={p.value}
                  optional
                  placeholder="Not set"
                  min={whole ? 1 : 0}
                  max={whole ? 99 : undefined}
                  integer={whole}
                  step={whole ? 1 : 0.1}
                  decimals={whole ? 0 : 2}
                  onChange={(v) => setParam(p.id, v)}
                />
              );
            })}
          </div>
        </section>
      )}
    </div>,
    document.body,
  );
}
