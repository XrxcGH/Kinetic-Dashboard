// The Shooter header's one "OpModes" menu: the shooter tuner and the vision check OpModes
// with INIT, START, and STOP, and "Choose OpModes…" (the page's settings dialog).  START stays instant: the
// person presses it at the laptop, where STOP is.  Safety: while one of these OpModes is in INIT or running, its name,
// state, and STOP stay in the header outside the menu, so STOP is never inside a closed menu.
// The menu is a small dialog under its button: focus moves into it and stays there (Tab wraps), Esc closes it and puts
// focus back on the button, and a click outside closes it.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useRobot } from '../../robot/store';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useNotResponding } from '../../robot/reach';
import { useEscStops } from '../../robot/autoStop';
import { useAskedInit } from '../../robot/initGuard';
import { useOpModeActions } from '../../components/OpModeRunner';
import { Icon } from '../../components/panelKit';
import { cssZoomFactor } from '../../lib/uiScale';
import { headerActiveOpMode, menuLeft } from './quickRun';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** The open menu's widest size, in px (it also stays inside the page area). */
const MENU_WIDTH = 440;

/** One OpMode in the menu: its name, its state while it is the robot's OpMode, and INIT, START, and STOP. */
function MenuRow({ name }: { name: string }) {
  const state = useRobot((s) => s.opModeState);
  const quiet = useNotResponding();
  const { busy, act } = useOpModeActions();
  const canStop = useEscStops();
  const asked = useAskedInit() === name;
  const mine = state?.name === name && state.state !== 'STOPPED';
  const running = mine && state?.state === 'RUNNING';
  return (
    <div role="group" aria-label={`Run ${name}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
      <span className="sp-ellipsis" style={{ fontWeight: 600, flex: '1 1 140px', minWidth: 0 }} title={name}>
        {name}
      </span>
      {mine && <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ Running' : '◐ INIT'}</span>}
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <button type="button" className={`btn small primary op-keep ${busy === 'init' ? 'busy' : ''}`} disabled={quiet || !!busy || running} onClick={() => act('init', name)} title={quiet ? OFF_NOT_RESPONDING : `Initialize ${name}`}>
          INIT
        </button>
        <button type="button" className={`btn small go op-keep ${busy === 'start' ? 'busy' : ''}`} disabled={quiet || !!busy || !mine || running} onClick={() => act('start', name)} title={quiet ? OFF_NOT_RESPONDING : mine ? `Start ${name}` : `INIT ${name} first`}>
          <Icon name="play" size={13} /> START
        </button>
        <button type="button" className={`btn small stop op-stop op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={busy === 'stop' || (!mine && !(canStop && asked))} onClick={() => act('stop')} title="Stop the OpMode now">
          <Icon name="stop" size={13} /> STOP
        </button>
      </span>
    </div>
  );
}

/** The header's active menu OpMode: its name, state, and STOP, always outside the menu. */
function ActiveOpMode({ name }: { name: string }) {
  const running = useRobot((s) => s.opModeState?.state === 'RUNNING');
  const { busy, act } = useOpModeActions();
  return (
    <span role="group" aria-label={`${name} is ${running ? 'running' : 'in INIT'}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }} data-shooter-active-opmode>
      <span className="sp-ellipsis" style={{ fontWeight: 600, maxWidth: 180 }} title={name}>
        {name}
      </span>
      <span className={`badge ${running ? 'ok' : 'info'}`}>{running ? '▶ Running' : '◐ INIT'}</span>
      <button type="button" className={`btn small stop op-stop op-keep ${busy === 'stop' ? 'busy' : ''}`} disabled={busy === 'stop'} onClick={() => act('stop')} title={`Stop ${name} now`} data-shooter-stop>
        <Icon name="stop" size={13} /> STOP
      </button>
    </span>
  );
}

export function OpModesMenu({ names, onChoose }: { names: readonly string[]; onChoose(): void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const opModes = useRobot((s) => s.opModes);
  const state = useRobot((s) => s.opModeState);
  const have = names.filter((n) => opModes.some((o) => o.name === n));
  const active = headerActiveOpMode(state, names);

  // Under the button, right edges in line, but inside the page area.  It keeps its place in the window while it is open:
  // INIT puts the active OpMode before the button, which moves the button.
  const at = useRef<number | null>(null);
  const place = useCallback(() => {
    const el = pop.current;
    const b = btn.current;
    const area = b?.closest('main');
    if (!el || !b || !area) return;
    const z = cssZoomFactor();
    el.style.maxWidth = `${Math.min(MENU_WIDTH, area.clientWidth - 32)}px`;
    const width = el.offsetWidth * z;
    const left = area.getBoundingClientRect().left;
    at.current = menuLeft(at.current ?? b.getBoundingClientRect().right - width, width, { left, right: left + area.clientWidth * z });
    el.style.left = `${(at.current - b.parentElement!.getBoundingClientRect().left) / z}px`;
  }, []);
  useLayoutEffect(() => {
    if (!open) at.current = null;
    place();
  });
  useEffect(() => {
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [place]);

  // Open: focus the first control inside; a press outside the menu (and its button) closes it.
  useEffect(() => {
    if (!open) return;
    const p = pop.current;
    (p?.querySelector<HTMLElement>(FOCUSABLE) ?? p)?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (pop.current?.contains(t) || btn.current?.contains(t))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !pop.current) return;
    const list = [...pop.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!list.length) {
      e.preventDefault();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === pop.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      {active && <ActiveOpMode name={active} />}
      <span style={{ position: 'relative', display: 'inline-flex' }}>
        <button
          ref={btn}
          type="button"
          className="btn ghost small"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen((o) => !o)}
          title="Run the shooter tuner and vision check OpModes"
          data-shooter-opmodes
        >
          <Icon name="play" size={14} /> OpModes
        </button>
        {open && (
          <div
            ref={pop}
            id={id}
            role="dialog"
            aria-label="OpModes"
            tabIndex={-1}
            className="panel"
            onKeyDown={onKeyDown}
            style={{
              position: 'absolute',
              top: 'calc(100% + 6px)',
              zIndex: 40,
              width: 'max-content',
              minWidth: 260,
              padding: 'var(--space-3)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-3)',
            }}
            data-shooter-opmodes-menu
          >
            {have.length ? (
              have.map((n) => <MenuRow key={n} name={n} />)
            ) : (
              <p className="hint" style={{ margin: 0, overflowWrap: 'anywhere' }}>
                The robot has no shooter tuner or vision check OpMode yet.
              </p>
            )}
            <button
              type="button"
              className="btn ghost small"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                setOpen(false);
                onChoose();
              }}
            >
              <Icon name="sliders" size={14} /> Choose OpModes…
            </button>
          </div>
        )}
      </span>
    </>
  );
}
