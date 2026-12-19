// The dashboard side panel's state (open, closing, tab, width, search focus requests), kept in localStorage so it
// survives leaving the page and restarts.
import { useEffect, useRef, useState } from 'react';
import {
  SIDE_PANEL_DEFAULT,
  SIDE_PANEL_TAB_KEY,
  SIDE_PANEL_VISIBLE_KEY,
  SIDE_PANEL_WIDTH_KEY,
  clampPanelWidth,
  notifySidePanelChange,
  onSidePanelCloseRequest,
  sidePanelStartsOpen,
} from './layoutStore';
import type { SidePanelTab } from './SidePanel';
import { readLS, writeLS } from '../lib/storage';

/** How long the side panel slides out before it is removed (matches .side-panel.closing in dashboard.css). */
const PANEL_CLOSE_MS = 170;
/** Search-focus requests for the side panel; a counter that survives leaving and reopening the page. */
let focusSeq = 0;

export interface SidePanelState {
  /** The panel is rendered (also while it slides out). */
  panelOpen: boolean;
  panelClosing: boolean;
  /** Open and not sliding out. */
  panelShown: boolean;
  panelTab: SidePanelTab;
  panelWidth: number;
  /** Changes when the panel's search box should take the focus. */
  focusKey: number;
  setPanelTab(t: SidePanelTab): void;
  setPanelWidth(px: number): void;
  openPanel(t: SidePanelTab, focusSearch?: boolean): void;
  closePanel(): void;
  /** Closes the panel when it already shows this tab (and no search focus is asked for), otherwise opens it there. */
  togglePanelTab(t: SidePanelTab, focusSearch?: boolean): void;
}

export function useSidePanelState(): SidePanelState {
  const [panelOpen, setPanelOpen] = useState(sidePanelStartsOpen);
  const [panelClosing, setPanelClosing] = useState(false);
  const [panelTab, setPanelTabState] = useState<SidePanelTab>(() => (readLS(SIDE_PANEL_TAB_KEY) === 'widgets' ? 'widgets' : 'topics'));
  const [panelWidth, setPanelWidthState] = useState(() => clampPanelWidth(parseFloat(readLS(SIDE_PANEL_WIDTH_KEY) ?? '') || SIDE_PANEL_DEFAULT));
  const [focusKey, setFocusKey] = useState(0);
  const closeTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (closeTimer.current != null) clearTimeout(closeTimer.current);
    },
    [],
  );

  const setPanelTab = (t: SidePanelTab) => {
    writeLS(SIDE_PANEL_TAB_KEY, t);
    setPanelTabState(t);
  };
  const setPanelWidth = (px: number) => {
    const w = clampPanelWidth(px);
    writeLS(SIDE_PANEL_WIDTH_KEY, String(w));
    setPanelWidthState(w);
  };
  const openPanel = (t: SidePanelTab, focusSearch = false) => {
    if (closeTimer.current != null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
    writeLS(SIDE_PANEL_VISIBLE_KEY, '1');
    setPanelClosing(false);
    setPanelTab(t);
    setPanelOpen(true);
    if (focusSearch) setFocusKey(++focusSeq);
  };
  const closePanel = () => {
    writeLS(SIDE_PANEL_VISIBLE_KEY, '0');
    if (!panelOpen || panelClosing) return;
    // Focus inside the panel would be lost with it: hand it to the panel toggle before the slide-out starts.
    if (document.querySelector('.side-panel')?.contains(document.activeElement)) document.querySelector<HTMLElement>('.dash-panel-toggle')?.focus();
    setPanelClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setPanelOpen(false);
      setPanelClosing(false);
    }, PANEL_CLOSE_MS);
  };
  const panelShown = panelOpen && !panelClosing;
  // The Grid measures what the panel covers once it is drawn (it lies over the grid while Fit to window is on).
  useEffect(() => notifySidePanelChange(), [panelShown, panelWidth]);
  // A layout from the robot or a file closes the panel (closeSidePanelForLoadedLayout); the latest closePanel runs.
  const closeRef = useRef(closePanel);
  closeRef.current = closePanel;
  useEffect(() => onSidePanelCloseRequest(() => closeRef.current()), []);
  const togglePanelTab = (t: SidePanelTab, focusSearch = false) => {
    if (panelShown && panelTab === t && !focusSearch) closePanel();
    else openPanel(t, focusSearch);
  };

  return { panelOpen, panelClosing, panelShown, panelTab, panelWidth, focusKey, setPanelTab, setPanelWidth, openPanel, closePanel, togglePanelTab };
}
