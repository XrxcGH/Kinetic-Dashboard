// The source bar of the Controllers page (CONTROLLERS-SPEC sections 4.1 and 5.2): the source switch (This laptop |
// Robot, aria-pressed buttons; "Replay" while a recording plays), the map picker (which OpMode's labels are shown),
// "Announce presses", and, for the Robot source, the rules note with the rule number from MATCH_RULES.
import type { ControlMap } from '../types';
import { ALL_TELEOPS } from '../bindingsModel.ts';
import { ROBOT_SOURCE_NOTE } from '../snapshot.ts';
import { PopupMenu, useMenu, type MenuEntry } from '../../components/Menu';
import { Switch } from '../../components/Switch';
import { Icon } from '../../components/icons';
import type { PadSource } from './PadCard';

export interface SourceBarProps {
  source: PadSource;
  onSource(s: PadSource): void;
  replay: boolean;
  /** The maps of the shown profile (empty before the first edit). */
  maps: readonly ControlMap[];
  /** The map shown. */
  map: ControlMap | null;
  /** The user picked the map (otherwise it follows the running OpMode). */
  chosen: boolean;
  activeOpMode: string | null;
  /** TeleOp OpModes the robot lists (for "Add map for …"). */
  teleOps: readonly string[];
  onChooseMap(mapId: string | null): void;
  onAddMap(opMode: string): void;
  announce: boolean;
  onAnnounce(v: boolean): void;
}

const MAX_ADD = 6;

export function SourceBar(p: SourceBarProps) {
  const menu = useMenu();
  const mapName = p.map?.name ?? ALL_TELEOPS;
  const withMap = new Set(p.maps.map((m) => m.opMode).filter(Boolean));
  const add = [...new Set([p.activeOpMode, ...p.teleOps].filter((n): n is string => !!n && !withMap.has(n)))].slice(0, MAX_ADD);
  const items: MenuEntry[] = [
    { kind: 'title', label: 'Show the labels of' },
    {
      label: 'The running OpMode',
      checked: !p.chosen,
      desc: p.activeOpMode ? `Now: ${p.activeOpMode}` : `No OpMode is running: ${ALL_TELEOPS}`,
      onSelect: () => p.onChooseMap(null),
    },
    ...(p.maps.length ? [{ kind: 'sep' as const }] : []),
    ...p.maps.map(
      (m): MenuEntry => ({
        label: m.name,
        text: m.name,
        checked: p.chosen && p.map?.id === m.id,
        desc: m.opMode ? `OpMode ${m.opMode}` : 'Every TeleOp without its own map',
        onSelect: () => p.onChooseMap(m.id),
      }),
    ),
    ...(add.length ? [{ kind: 'sep' as const }] : []),
    ...add.map((name): MenuEntry => ({ label: `Add map for ${name}`, onSelect: () => p.onAddMap(name) })),
  ];

  return (
    <div className="ctl-sourcebar">
      <div className="ctl-sourcebar-row">
        <span className="label" id="ctl-source-label">
          Source
        </span>
        <div className="seg ctl-source" role="group" aria-labelledby="ctl-source-label">
          <button type="button" className={p.source === 'laptop' ? 'active' : ''} aria-pressed={p.source === 'laptop'} onClick={() => p.onSource('laptop')} title="Controllers plugged into this laptop">
            This laptop
          </button>
          <button
            type="button"
            className={p.source === 'robot' ? 'active' : ''}
            aria-pressed={p.source === 'robot'}
            onClick={() => p.onSource('robot')}
            title={p.replay ? 'The gamepads in the recording being replayed' : 'gamepad1 and gamepad2 on the robot (from the Driver Station)'}
          >
            {p.replay ? 'Replay' : 'Robot'}
          </button>
        </div>
        <span className="label ctl-map-label" id="ctl-map-label">
          Labels
        </span>
        <button
          type="button"
          className="btn small ctl-map-btn"
          aria-haspopup="menu"
          aria-expanded={!!menu.at}
          aria-labelledby="ctl-map-label ctl-map-name"
          onClick={(e) => menu.openBelow(e.currentTarget)}
        >
          <span id="ctl-map-name" className="ctl-map-name">
            {mapName}
            {!p.chosen && p.map?.opMode ? ' (running)' : ''}
          </span>
          <Icon name="chevron" size={13} className="ctl-chevron" />
        </button>
        {menu.at && <PopupMenu x={menu.at.x} y={menu.at.y} items={items} onClose={menu.close} label="Labels to show" minWidth={260} />}
        <span className="ctl-sourcebar-spacer" />
        <Switch checked={p.announce} onChange={p.onAnnounce} label="Announce presses" title="Screen readers read the pressed buttons (at most 4 times a second)" />
      </div>
      {p.source === 'robot' && (
        <p className="ctl-rules">
          <Icon name="info" size={14} />
          <span>{ROBOT_SOURCE_NOTE}</span>
        </p>
      )}
    </div>
  );
}
