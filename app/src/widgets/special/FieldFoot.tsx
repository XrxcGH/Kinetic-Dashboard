// Under the field: why there is no robot on it, the status line with its Details, and the pose legend.
import { useId, type RefObject } from 'react';
import { LineIcon, LINE_ICONS } from '../../components/LineIcon';
import PoseLegend from '../../field/poseLegend';
import { actualEstimateLegend } from '../../field/poseStyle';
import { WidgetState, type StateIconName, type WidgetStateKind } from '../basic/common';
import type { FieldReadout } from './fieldReadout';
import { POSE_HINT, type LiveTopics } from './fieldTopics';

/** The empty state: why the field shows no robot, and how to get one. */
export interface NoPoseState {
  kind: WidgetStateKind;
  title: string;
  hint: string;
  icon?: StateIconName;
}

/** The state of a field with no pose value yet. `brief`: the page explains pose publishing in a card of its own. */
export function noPoseState(live: boolean, mainTopic: string | undefined, opModeSeen: boolean, brief: boolean | undefined): NoPoseState {
  if (!live) return { kind: 'offline', title: 'Waiting for the robot', hint: 'Connect to the robot, or replay a recording, to see it on the field.' };
  if (!mainTopic)
    return opModeSeen
      ? { kind: 'empty', title: 'This robot publishes no pose', hint: brief ? 'The Robot pose card says how to publish one.' : POSE_HINT, icon: 'field' }
      : {
          kind: 'waiting',
          title: 'No robot pose yet',
          hint: brief ? 'Poses appear once an OpMode runs.' : `Poses usually appear once an OpMode runs. ${POSE_HINT}`,
          icon: 'field',
        };
  return {
    kind: 'waiting',
    title: 'No robot pose yet',
    hint: `${mainTopic} shows on the field as soon as the robot sends it, usually once an OpMode runs.`,
    icon: 'field',
  };
}

export function FieldFoot({ footRef, shown, state, stateTileOnly, stateHint, readout, barShown, hasDetails, detailsOpen, onDetails, legendShown, posePair }: {
  footRef: RefObject<HTMLDivElement>;
  shown: boolean;
  state: NoPoseState | null;
  /** A narrow card has no room for the state's words: the tile alone, with the title in its tooltip and read out. */
  stateTileOnly: boolean;
  /** The state's hint shows beside its title. */
  stateHint: boolean;
  readout: FieldReadout;
  barShown: boolean;
  hasDetails: boolean;
  detailsOpen: boolean;
  onDetails(open: boolean): void;
  legendShown: boolean;
  posePair: LiveTopics['posePair'];
}) {
  const detailsId = useId();
  const visibleRows = detailsOpen ? readout.details : [];
  return (
    <div ref={footRef} className="sp-field-foot" style={shown ? undefined : { display: 'none' }}>
      {state && (
        <div className="sp-field-state">
          <WidgetState kind={state.kind} title={state.title} hint={state.hint} icon={state.icon} compact action={null} className={stateTileOnly ? 'ws-tile-only' : undefined} />
          {stateHint && (
            <span className="sp-field-state-hint" aria-hidden>
              {state.hint}
            </span>
          )}
        </div>
      )}
      {barShown && (
        <div className="sp-field-bar">
          <span className="sp-field-status" title={readout.full}>
            {readout.status}
          </span>
          {hasDetails && (
            <button
              type="button"
              className="sp-field-details"
              aria-expanded={detailsOpen}
              aria-controls={visibleRows.length > 0 ? detailsId : undefined}
              title={detailsOpen ? 'Hide the other poses, errors, and routes' : 'Show the other poses, errors, and routes'}
              onClick={() => onDetails(!detailsOpen)}
            >
              Details
              <LineIcon d={LINE_ICONS.chevron} size={12} className="sp-field-details-ic" />
            </button>
          )}
        </div>
      )}
      {legendShown && readout.pair && posePair && (
        <PoseLegend items={actualEstimateLegend(posePair.truth, posePair.estimate, readout.pair.measured || undefined)} error={readout.pair.error} />
      )}
      {/* Each row wraps (never cut); the canvas's accessible name has the full text, ends of routes included. */}
      {visibleRows.length > 0 && (
        <div id={detailsId} className="sp-field-readout" title={readout.full} aria-live="off">
          {visibleRows.map((r, i) => (
            <div key={i} className="sp-field-readout-row">
              {r}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
