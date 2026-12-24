// The empty state of a card that finds its data by itself and found nothing, built on the
// widgets' WidgetState (widgets/basic/common.tsx).  The words depend on what the app knows so far:
//   not connected (no replay)                 offline   "Waiting for the robot"      Connect to the robot to see {label}.
//   connected, topic list not complete yet    waiting   "No value yet"               Connected. Looking for {label}.
//   list complete, no OpMode has run yet      empty     "{Label} isn't sent yet"     + Show me how
//   (while the layout is locked, an empty state is its icon and title, without Show me how: WidgetState run mode)
//   list complete, an OpMode has run          empty     the catalog's not-found title and hint, + Show me how
// The robot simply lacks this, which is not an error, so it is 'empty' (accent), never 'missing' (that stays for a
// topic the user chose that is not published).
//
//   <SlotState bind="gamePiece" />          a role-bound card (WidgetFrame renders it for an unresolved bind)
//   <SlotState bind="robotButtons" />       a card that lists what the robot sends (its own empty state)
import { useState } from 'react';
import { useRobot } from '../robot/store';
import { useRobotLive } from '../robot/selectors';
// The widgets' WidgetState (common.tsx): the shared state plus the hint fit, so a hint that does not fit a card's
// tier is dropped from view (read out and in the tooltip) instead of cut.
import { useOpModeSeen, WidgetState, type WidgetStateProps } from '../widgets/basic/common';
import { useOpenSettings } from './widgetEnv';
import { helpFor, labelStart, notSentTitle, type HelpId } from './slotHelp';
import { SlotHelpDialog } from './SlotHelpDialog';

/** Which of the four slot states applies (exported for widgets that pick their own words). */
export type SlotStateKind = 'offline' | 'looking' | 'notSent' | 'notFound';

/** The slot state for the robot as it is now. */
export function useSlotStateKind(): SlotStateKind {
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed || s.source === 'replay');
  const opModeSeen = useOpModeSeen();
  if (!live) return 'offline';
  if (!listed) return 'looking';
  return opModeSeen ? 'notFound' : 'notSent';
}

export interface SlotStateProps {
  /** What the card needs: a BIND_CATALOG id or a card help id (slotHelp.ts). */
  bind: HelpId;
  /** The card's default-tab slot (config.slot), when it has one. */
  slot?: string;
  /** Always the one-row form (for a status line under other content). */
  compact?: boolean;
  /** What the offline text says the card shows, when it is not the bind itself (a graph of a mechanism). */
  see?: string;
  /** Extra class on the state's root. */
  className?: string;
}

export function SlotState({ bind, compact, see, className }: SlotStateProps) {
  const kind = useSlotStateKind();
  const openSettings = useOpenSettings();
  const [helpOpen, setHelpOpen] = useState(false);
  const entry = helpFor(bind);

  const showHow = { label: 'Show me how', icon: 'help' as const, onClick: () => setHelpOpen(true) };
  let props: WidgetStateProps;
  if (kind === 'offline') props = { kind: 'offline', hint: `Connect to the robot to see ${see ?? entry.label}.`, action: null };
  else if (kind === 'looking') props = { kind: 'waiting', title: 'No value yet', hint: `Connected. Looking for ${entry.label}.`, action: null };
  else if (kind === 'notSent')
    props = {
      kind: 'empty',
      title: notSentTitle(entry),
      hint: 'Many robots send this only while an OpMode runs.',
      icon: 'help',
      action: showHow,
    };
  else props = { kind: 'empty', title: entry.notFound, hint: entry.hint, icon: 'help', action: showHow };

  return (
    <>
      <WidgetState {...props} compact={compact} className={className} />
      {helpOpen && (
        <SlotHelpDialog
          help={bind}
          onClose={() => setHelpOpen(false)}
          onChooseTopic={
            openSettings
              ? () => {
                  setHelpOpen(false);
                  openSettings();
                }
              : undefined
          }
        />
      )}
    </>
  );
}

/** The label at the start of a sentence, for widgets that build their own slot words ("The battery voltage"). */
export function slotLabel(bind: HelpId): string {
  return labelStart(helpFor(bind).label);
}
