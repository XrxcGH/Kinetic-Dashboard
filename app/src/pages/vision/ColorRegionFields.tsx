// The color tuner's region of interest: its tunable, its size, and the mask's cleanup.
import type { TunableField } from '@shared/protocol';
import { Icon } from '../../components/icons';
import { roiFromPixels, roiKindOf, type PixelRect } from '../../lib/visionColor';
import { fieldOption, valuesText } from './colorTunerTunables';

export type Cleanup = 'none' | 'open' | 'close' | 'both';

export function ColorRegionFields({
  rois,
  boundId,
  field,
  roi,
  robotW,
  robotH,
  cleanup,
  onBind,
  onClear,
  onCleanup,
}: {
  /** The tunables that can hold a region. */
  rois: readonly TunableField[];
  /** The chosen one's id ('' = none). */
  boundId: string;
  field: TunableField | undefined;
  /** The region in the robot's image pixels; null = the whole picture. */
  roi: PixelRect | null;
  /** The robot's image size (px). */
  robotW: number;
  robotH: number;
  cleanup: Cleanup;
  onBind(id: string): void;
  onClear(): void;
  onCleanup(c: Cleanup): void;
}) {
  return (
    <div className="vp-ct-group">
      <h3 className="vp-ct-title">Region of interest</h3>
      <label className="vp-ct-bind">
        <span className="vp-ct-label">Region tunable</span>
        <select className="select small" value={boundId} onChange={(e) => onBind(e.target.value)}>
          <option value="">None</option>
          {rois.map((b) => (
            <option key={b.id} value={b.id}>
              {fieldOption(b)}
            </option>
          ))}
        </select>
        {field && <span className="hint mono vp-ct-now">Robot: {valuesText(field.value)}</span>}
      </label>
      <p className="hint vp-ct-note">
        {field
          ? roiKindOf(field) === 'rect'
            ? `A Rect: x, y, width, and height in the robot’s image pixels (${robotW} by ${robotH}).`
            : 'Unity-center: left, top, right, and bottom from -1 to 1, with y up.'
          : 'A Rect (whole numbers) or a double[4] (unity-center) the robot publishes.'}
      </p>
      <div className="vp-ct-row">
        <span className="vp-ct-chip mono" data-vp="color-roi">
          {roi && field
            ? roiFromPixels(roiKindOf(field), roi, robotW, robotH).join(', ')
            : roi
              ? `${Math.round(roi.width)} by ${Math.round(roi.height)} pixels`
              : 'Whole picture'}
        </span>
        <button type="button" className="btn ghost small" onClick={onClear} disabled={!roi}>
          <Icon name="undo" size={13} /> Clear the region
        </button>
      </div>
      <label className="vp-ct-field">
        <span className="vp-ct-label">Cleanup</span>
        <select className="select small" value={cleanup} onChange={(e) => onCleanup(e.target.value as Cleanup)}>
          <option value="none">None</option>
          <option value="open">Opening (removes specks)</option>
          <option value="close">Closing (fills holes)</option>
          <option value="both">Opening, then closing</option>
        </select>
      </label>
      <p className="hint vp-ct-note">Cleanup changes the preview only: use the same 3 by 3 steps in your vision code.</p>
    </div>
  );
}
