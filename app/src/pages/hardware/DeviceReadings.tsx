// What a device card shows under its controls: the last run's statistics, the 10 s strip chart, and the device readings.
import { DIAG_TOPICS, testerTopic } from '@shared/protocol';
import { useTopicValue } from '../../robot/store';
import { useNamesWithPrefix } from '../../robot/discover';
import { formatVolts } from '../../robot/format';
import { HW_PREFIX, sortProps } from '../../robot/hw';
import { fixed, num } from '../../lib/num';
import { HwValue } from '../../widgets/special/HardwareMonitorWidget';
import { TimeChart, type ChartSeries } from '../../widgets/basic/TimeChart';
import { useBoxSize } from '../../components/diag/useBoxSize';

/**
 * The guard's statistics of a motor's last run (Tester/<motor>/peakA and meanA) and, on the card run last, the lowest
 * hub input voltage of that run (Tester/MinV).  Nothing until the robot publishes them.
 */
export function HoldStats({ name, motor, last }: { name: string; motor: boolean; last: boolean }) {
  const peak = num(useTopicValue(motor ? testerTopic(name, 'peakA') : undefined));
  const mean = num(useTopicValue(motor ? testerTopic(name, 'meanA') : undefined));
  const minV = num(useTopicValue(last ? DIAG_TOPICS.testerMinV : undefined));
  const amps = [peak != null && `peak ${fixed(peak, 1)} A`, mean != null && `average ${fixed(mean, 1)} A`].filter(Boolean);
  if (!amps.length && minV == null) return null;
  return (
    <div className="sp-dev-stats" role="group" aria-label={`${name} last run`}>
      {amps.length > 0 && <span>Last run: {amps.join(', ')}</span>}
      {minV != null && <span>Lowest hub input {formatVolts(minV)}</span>}
    </div>
  );
}

/** The strip chart's window (s). */
export const STRIP_SECONDS = 10;

type StripKind = 'motor' | 'crservo' | 'servo';

/**
 * The last 10 s of a device's device readings (hardware monitor): a motor's position (ticks) and velocity (ticks/s,
 * dashed, on its own scale), a continuous servo's power, a servo's commanded position; a motor's current in its own
 * strip only while the monitor sends it (HW/<motor>/current, at 5 Hz or slower).  A strip shows the shape of the motion
 * (no axis labels: the numbers are the device readings under it); nothing until the readings arrive.  Every line is
 * stepped: the robot sends a reading only when it changes, so a device at rest sends one sample and the line holds it
 * to now (a plain line would draw a lone dot, then nothing once that sample is 10 s old).
 */
export function StripChart({ name, kind }: { name: string; kind: StripKind }) {
  const names = useNamesWithPrefix(`${HW_PREFIX}${name}/`);
  const has = (p: string) => names.includes(`${HW_PREFIX}${name}/${p}`);
  const topic = (p: string) => `${HW_PREFIX}${name}/${p}`;
  const series: ChartSeries[] = [];
  const legend: { label: string; color: string; dashed?: boolean }[] = [];
  if (kind === 'motor') {
    if (has('position')) {
      series.push({ topic: topic('position'), label: 'Position', color: 'var(--series-1)', stepped: true });
      legend.push({ label: 'Position (ticks)', color: 'var(--series-1)' });
    }
    if (has('velocity')) {
      const right = has('position');
      series.push({ topic: topic('velocity'), label: 'Velocity', color: 'var(--series-2)', dashed: true, stepped: true, axis: right ? 'right' : 'left' });
      legend.push({ label: right ? 'Velocity (ticks/s, own scale)' : 'Velocity (ticks/s)', color: 'var(--series-2)', dashed: true });
    }
  } else if (kind === 'crservo') {
    if (has('power')) {
      series.push({ topic: topic('power'), label: 'Power', color: 'var(--series-1)', stepped: true });
      legend.push({ label: 'Power', color: 'var(--series-1)' });
    }
  } else if (has('position')) {
    series.push({ topic: topic('position'), label: 'Commanded position', color: 'var(--series-1)', stepped: true });
    legend.push({ label: 'Commanded position', color: 'var(--series-1)' });
  }
  const current = kind === 'motor' && has('current');
  if (!series.length && !current) return null;
  return (
    <div className="sp-dev-strip" role="group" aria-label={`${name}, last ${STRIP_SECONDS} seconds`}>
      {series.length > 0 && (
        <>
          <Strip series={series} height={64} label={`${name}: ${legend.map((l) => l.label.toLowerCase()).join(' and ')} over the last ${STRIP_SECONDS} seconds`} yRange={kind === 'servo' ? [0, 1] : kind === 'crservo' ? [-1, 1] : undefined} />
          <ul className="sp-dev-legend">
            <li className="sp-dev-legend-when">Last {STRIP_SECONDS} s:</li>
            {legend.map((l) => (
              <li key={l.label}>
                <span className={`sp-dev-swatch ${l.dashed ? 'dashed' : ''}`} style={{ ['--sw' as string]: l.color } as React.CSSProperties} aria-hidden />
                {l.label}
              </li>
            ))}
          </ul>
        </>
      )}
      {current && (
        <>
          <Strip series={[{ topic: topic('current'), label: 'Current', color: 'var(--series-3)', stepped: true }]} height={40} label={`${name}: current in amps over the last ${STRIP_SECONDS} seconds`} yRange={[0, undefined]} />
          <ul className="sp-dev-legend">
            <li>
              <span className="sp-dev-swatch" style={{ ['--sw' as string]: 'var(--series-3)' } as React.CSSProperties} aria-hidden />
              Current (A)
            </li>
          </ul>
        </>
      )}
    </div>
  );
}

function Strip({ series, height, label, yRange }: { series: ChartSeries[]; height: number; label: string; yRange?: [number, number | undefined] }) {
  const [ref, size] = useBoxSize<HTMLDivElement>();
  return (
    <div ref={ref} className="sp-dev-chart" style={{ height }}>
      {size.width > 20 && size.height > 10 && (
        <TimeChart series={series} width={size.width} height={size.height} windowSec={STRIP_SECONDS} yMin={yRange?.[0]} yMax={yRange?.[1]} axes={false} grid={false} lineWidth={1.75} ariaLabel={label} />
      )}
    </div>
  );
}

export function LiveLine({ name }: { name: string }) {
  const raw = useNamesWithPrefix(`${HW_PREFIX}${name}/`);
  if (!raw.length) return null;
  const names = sortProps(raw.map((n) => n.split('/').pop() ?? n)).map((p) => `${HW_PREFIX}${name}/${p}`);
  return (
    <div className="sp-dev-live" aria-label={`${name} device readings`}>
      {names.map((n) => (
        <span key={n}>
          {n.split('/').pop()} <HwValue name={n} />
        </span>
      ))}
    </div>
  );
}
