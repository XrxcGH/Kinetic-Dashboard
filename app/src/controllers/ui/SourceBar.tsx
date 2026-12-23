// The source bar of the Controllers page (CONTROLLERS-SPEC sections 4.1 and 5.2): the source switch (This laptop |
// Robot, aria-pressed buttons; "Replay" while a recording plays), the map picker (which OpMode's labels are shown: the
// running one, a saved map, or one the robot code labels; with none running, the last one run or the first TeleOp),
// "Announce presses", and, for the Robot source, the rules note with the rule number from MATCH_RULES and the button
// that turns competition mode on (Settings > Network turns it off).
import type { ControlMap } from '../types';
import type { RobotFallback } from '../importRobot.ts';
import { ALL_TELEOPS } from '../bindingsModel.ts';
import { ROBOT_SOURCE_NOTE } from '../snapshot.ts';
import { turnOnCompetitionMode } from '../../robot/competition';
import { useRobot } from '../../robot/store';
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
  /** The OpModes the robot labels (Kinetic.controls), in Driver Station order. */
  robotOpModes: readonly string[];
  /** The robot OpMode picked under Labels (this session), or null. */
  robotPick: string | null;
  onPickRobot(opMode: string): void;
  /** No OpMode running: whose robot labels show instead (the last one run, or the first TeleOp). */
  fallback: RobotFallback | null;
  announce: boolean;
  onAnnounce(v: boolean): void;
}

const MAX_ADD = 6;

export function SourceBar(p: SourceBarProps) {
  const menu = useMenu();
  const competitionOn = useRobot((s) => s.competitionLocal);
  const known = useRobot((s) => s.opModeState != null);
  const none = known ? 'None is running' : 'Not known now';
  const following = !p.chosen && !p.robotPick;
  const shown = p.chosen ? null : (p.robotPick ?? (p.activeOpMode ? null : (p.fallback?.opMode ?? null)));
  const mapName = shown ?? p.map?.name ?? ALL_TELEOPS;
  const withMap = new Set(p.maps.map((m) => m.opMode).filter(Boolean));
  const add = [...new Set([p.activeOpMode, ...p.teleOps].filter((n): n is string => !!n && !withMap.has(n)))].slice(0, MAX_ADD);
  const fromRobot = p.robotOpModes.filter((n) => !withMap.has(n));
  const items: MenuEntry[] = [
    { kind: 'title', label: 'Show the labels of' },
    {
      label: 'The running OpMode',
      checked: following,
      desc: p.activeOpMode ? `Now: ${p.activeOpMode}` : p.fallback ? `${none}: ${p.fallback.opMode} (${p.fallback.why === 'last' ? 'the last one run' : 'the first TeleOp'})` : `${known ? 'No OpMode is running' : none}: ${ALL_TELEOPS}`,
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
    ...(fromRobot.length ? [{ kind: 'sep' as const }, { kind: 'title' as const, label: 'Labeled in the robot code' }] : []),
    ...fromRobot.map(
      (name): MenuEntry => ({
        label: name,
        text: name,
        checked: !p.chosen && p.robotPick === name,
        onSelect: () => p.onPickRobot(name),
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
            {following && (p.activeOpMode ? (p.map?.opMode ? ' (running)' : '') : p.fallback?.why === 'last' ? ' (last run)' : '')}
          </span>
          <Icon name="chevron" size={13} className="ctl-chevron" />
        </button>
        {following && !p.activeOpMode && p.robotOpModes.length > 1 && (
          <span className="hint ctl-map-hint">The robot labels {p.robotOpModes.length} OpModes. Pick one to see its buttons.</span>
        )}
        {menu.at && <PopupMenu x={menu.at.x} y={menu.at.y} items={items} onClose={menu.close} label="Labels to show" minWidth={260} />}
        <span className="ctl-sourcebar-spacer" />
        <Switch checked={p.announce} onChange={p.onAnnounce} label="Announce presses" title="Screen readers read the pressed buttons (at most 4 times a second)" />
      </div>
      {p.source === 'robot' && (
        <p className="ctl-rules">
          <Icon name="info" size={14} />
          <span>{ROBOT_SOURCE_NOTE}</span>
          {!competitionOn && (
            <button type="button" className="btn small" style={{ flex: 'none' }} onClick={() => void turnOnCompetitionMode()}>
              Turn on competition mode
            </button>
          )}
        </p>
      )}
    </div>
  );
}
