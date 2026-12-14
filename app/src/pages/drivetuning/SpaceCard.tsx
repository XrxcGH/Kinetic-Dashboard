// The Space card (item 7 plan S11b and S11c; DRIVE-TUNING-SPEC §5.2, §9 "Space"; SOLO-TESTING-SPEC §2.11): before a
// test can start, the student reads how much clear floor it needs, in tiles and inches, drawn to scale on 24 in tiles,
// and confirms the space is clear, once per test this session.  In click mode the test card's Start confirms it ("Space
// is clear: start"), so this card shows no button of its own (`ackOnStart`); "Require holding the button" keeps the
// button here.  Pressing Space never acknowledges this card; the acknowledgment is a button.  Full-power tests also ask
// once per session.  SpaceGlance is the drawing and the first line, for the run view's countdown.
import type { ReactElement } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { spaceArea, spaceText, tilesFor, type SpaceTravel } from './testPlan';

export interface SpaceArea {
  lengthIn: number;
  widthIn: number;
  travel: SpaceTravel;
}

/** A typical FTC robot's footprint, for the drawing (inches). */
const ROBOT_IN = 18;

/** The clear area drawn to scale on tiles, front at the top, with the robot where it starts and the way it travels. */
export function SpaceDrawing({ area }: { area: SpaceArea }) {
  const cols = tilesFor(area.widthIn);
  const rows = tilesFor(area.lengthIn);
  // At most 112 px on the longer side, 16 px per tile at most.
  const tile = Math.min(16, 112 / Math.max(rows, cols));
  const px = tile / 24;
  const pad = 2;
  const w = cols * tile;
  const h = rows * tile;
  const aw = area.widthIn * px;
  const ah = area.lengthIn * px;
  const ax = pad + (w - aw) / 2;
  const ay = pad + (h - ah) / 2;
  const r = Math.min(ROBOT_IN * px, aw, ah);
  const rx = area.travel === 'left' ? ax + aw - r : ax + (aw - r) / 2;
  const ry = area.travel === 'forward' ? ay + ah - r : ay + (ah - r) / 2;
  const cx = rx + r / 2;
  const cy = ry + r / 2;
  const arrow =
    area.travel === 'forward' ? `M${cx} ${ry} L${cx} ${ay + 3}` : area.travel === 'left' ? `M${rx} ${cy} L${ax + 3} ${cy}` : null;
  const head =
    area.travel === 'forward'
      ? `M${cx - 3} ${ay + 7} L${cx} ${ay + 3} L${cx + 3} ${ay + 7}`
      : area.travel === 'left'
        ? `M${ax + 7} ${cy - 3} L${ax + 3} ${cy} L${ax + 7} ${cy + 3}`
        : null;
  const tilesWord = `${rows} by ${cols} ${rows * cols === 1 ? 'tile' : 'tiles'}`;
  const label = `Drawn to scale: ${tilesWord}, front at the top; the robot starts ${area.travel === 'forward' ? 'at the back and drives forward' : area.travel === 'left' ? 'at the right and moves left' : 'in the middle'}.`;
  const lines: ReactElement[] = [];
  for (let c = 1; c < cols; c++) lines.push(<line key={`c${c}`} x1={pad + c * tile} y1={pad} x2={pad + c * tile} y2={pad + h} />);
  for (let k = 1; k < rows; k++) lines.push(<line key={`r${k}`} x1={pad} y1={pad + k * tile} x2={pad + w} y2={pad + k * tile} />);
  return (
    <svg className="dt-space-drawing" width={w + pad * 2} height={h + pad * 2} viewBox={`0 0 ${w + pad * 2} ${h + pad * 2}`} role="img" aria-label={label}>
      <rect className="dt-sd-tiles" x={pad} y={pad} width={w} height={h} />
      <g className="dt-sd-grid">{lines}</g>
      <rect className="dt-sd-area" x={ax} y={ay} width={aw} height={ah} />
      <rect className="dt-sd-robot" x={rx} y={ry} width={r} height={r} rx={1.5} />
      <line className="dt-sd-front" x1={rx + 1} y1={ry + 1} x2={rx + r - 1} y2={ry + 1} />
      {arrow && <path className="dt-sd-arrow" d={arrow} />}
      {head && <path className="dt-sd-arrow" d={head} />}
    </svg>
  );
}

/** The space at a glance (the run view's countdown): the drawing and the area line. */
export function SpaceGlance({ area, line }: { area: SpaceArea | null; line: string | undefined }) {
  return (
    <div className="dt-space-glance">
      {area && <SpaceDrawing area={area} />}
      {line && <p className="dt-space-glance-line">{line}</p>}
    </div>
  );
}

export function SpaceCard({
  test,
  variant,
  distanceIn,
  acknowledged,
  fullPower,
  fullPowerConfirmed,
  onAcknowledge,
  onConfirmFullPower,
  titleOverride,
  linesOverride,
  areaOverride,
  ackOnStart,
}: {
  test: DriveTestKind;
  variant: string;
  distanceIn?: number;
  acknowledged: boolean;
  fullPower: boolean;
  fullPowerConfirmed: boolean;
  onAcknowledge(): void;
  onConfirmFullPower(): void;
  titleOverride?: string;
  linesOverride?: string[];
  areaOverride?: SpaceArea;
  /** Click mode: the test card's Start records the acknowledgment, so this card has no button for it. */
  ackOnStart?: boolean;
}) {
  const sp = spaceText(test, variant, distanceIn);
  const title = titleOverride ?? sp.title;
  const lines = linesOverride ?? sp.lines;
  const area = areaOverride ?? spaceArea(test, variant, distanceIn);
  return (
    <section className={`dt-space ${acknowledged ? 'dt-space-ok' : ''}`} aria-label={title} data-space-card={test}>
      <div className="dt-space-head">
        <LineIcon className="dt-ic" d={acknowledged ? LINE_ICONS.check : LINE_ICONS.warn} size={16} />
        <h4 className="dt-space-title">{title}</h4>
        {/* Click mode: the Start label ("Space is clear: start") says it, so no badge here. */}
        {!ackOnStart && <span className={`badge ${acknowledged ? 'ok' : 'warn'}`}>{acknowledged ? 'Space confirmed' : 'Not confirmed'}</span>}
      </div>
      <div className="dt-space-body">
        {area && <SpaceDrawing area={area} />}
        <ul className="dt-space-lines">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </div>
      {/* No empty actions row once the space is confirmed (the card's padding stays even). */}
      {((!acknowledged && !ackOnStart) || fullPower) && (
        <div className="dt-space-actions">
          {!acknowledged && !ackOnStart && (
            <button type="button" className="btn small primary" onClick={onAcknowledge} data-ack-space>
              <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
              The space is clear
            </button>
          )}
          {fullPower && !fullPowerConfirmed && (
            <button type="button" className="btn small warn" onClick={onConfirmFullPower}>
              <LineIcon className="dt-ic" d={LINE_ICONS.power} size={14} />
              Allow full power this session
            </button>
          )}
          {fullPower && fullPowerConfirmed && (
            <span className="dt-inline-note">
              <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
              Full power allowed this session.
            </span>
          )}
        </div>
      )}
    </section>
  );
}
