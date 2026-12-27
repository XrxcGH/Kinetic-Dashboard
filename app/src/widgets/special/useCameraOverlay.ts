// The Camera view's overlays: the camera's det/ and box/ arrays and the marker's topics, read at the widget's update
// period and turned into the shapes components/cameraOverlay.tsx draws.
import { useEffect, useMemo, useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import {
  autoOverlaySource,
  boxTopics,
  buildOverlay,
  detTopics,
  freshnessTopics,
  overlayFreshness,
  overlaySources,
  readBoxes,
  readDetections,
  resolveTagLayoutId,
  tagSizeIn,
} from '../../components/cameraOverlay';
import { sameItems, useThrottledRobot } from '../../dashboard/widgetEnv';
import { num } from '../../lib/num';
import { seasonTagLayoutId, useActiveSeason } from '../../lib/season';
import { DEFAULT_ROI, type CameraConfig } from './cameraConfig';
import { overlayCharW } from './TargetMarker';
import { targetGroup, type TargetTopics } from './visionTopics';

/** The overlay's store read when there is nothing to read. */
const NO_DATA: unknown[] = [];

export interface CameraOverlayInput {
  config: CameraConfig;
  topics: Record<string, TopicInfo>;
  /** The marker's topics, and whether the marker belongs on the shown picture. */
  target: TargetTopics;
  targetOn: boolean;
  shownCamera: string | undefined;
  viewCameras: string[];
  /** The stream's own size (px). */
  natural: { w: number; h: number };
  /** A picture shows. */
  live: boolean;
}

/**
 * `overlayFor` builds the shapes for a picture drawn drawW x drawH px at robot time `now` (ms): the view on every
 * render, and the snapshot at the picture's own size.
 */
export function useCameraOverlay({ config, topics, target, targetOn, shownCamera, viewCameras, natural, live }: CameraOverlayInput) {
  const sources = useMemo(() => overlaySources(Object.keys(topics)), [topics]);
  const pickedSource = (config.overlaySource ?? '').trim();
  const overlaySource = useMemo(
    () =>
      pickedSource ||
      autoOverlaySource(
        sources,
        shownCamera,
        viewCameras,
        target.tx ? targetGroup(topics, target.tx) : undefined,
      ),
    [pickedSource, sources, shownCamera, viewCameras, target.tx, topics],
  );
  const fresh = overlaySource ? freshnessTopics(topics, overlaySource) : null;
  const ovTopics = useMemo(() => {
    // the marker's topics too, with or without an overlay source: the ROI label and tag ids keep clear of its readout
    const markerTopics = [target.tx, target.ty, target.valid].filter(Boolean);
    if (!overlaySource || !fresh) return markerTopics.length ? { list: markerTopics, valid: '', captureAge: '' } : null;
    const list = [...detTopics(overlaySource), ...boxTopics(overlaySource), `${overlaySource}/imageW`, `${overlaySource}/imageH`, fresh.valid, fresh.captureAge, ...markerTopics];
    return { list, ...fresh };
    // keyed on the names only, so the list keeps its identity while the robot announces unrelated topics
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlaySource, fresh?.valid, fresh?.captureAge, target.tx, target.ty, target.valid]);
  // The read starts with the topic list itself, so a read made for another source (the throttled hook keeps its last
  // read until the store changes) is never taken for this one's values.
  const ovData = useThrottledRobot(
    (s) => (ovTopics ? [ovTopics.list, ...ovTopics.list.map((t) => s.values[t]), ...ovTopics.list.map((t) => s.valueTs[t])] : NO_DATA),
    sameItems,
  );
  const seasonLayout = seasonTagLayoutId(useActiveSeason().pack);
  const overlayFor = (drawW: number, drawH: number, now: number) => {
    const vals: Record<string, unknown> = {};
    const ts: Record<string, number | undefined> = {};
    const list = ovTopics && ovData[0] === ovTopics.list ? ovTopics.list : [];
    list.forEach((t, i) => {
      vals[t] = ovData[1 + i];
      ts[t] = num(ovData[1 + list.length + i]);
    });
    const src = overlaySource;
    // det/x and box/cx change with every measurement (det/id may not), so their arrival says the arrays are current.
    const freshness =
      src && ovTopics?.valid ? overlayFreshness(vals[ovTopics.valid], vals[ovTopics.captureAge], [ts[ovTopics.captureAge], ts[`${src}/det/x`], ts[`${src}/box/cx`]], now) : { show: false };
    const layoutId = resolveTagLayoutId(config.tagLayout, seasonLayout);
    const mtx = num(vals[target.tx]);
    const mty = num(vals[target.ty]);
    const marker = targetOn && mtx != null && mty != null && vals[target.valid] !== false && vals[target.valid] !== 0 ? { txDeg: mtx, tyDeg: mty } : null;
    const shapes = buildOverlay({
      drawW,
      drawH,
      imageW: src ? num(vals[`${src}/imageW`]) : undefined,
      imageH: src ? num(vals[`${src}/imageH`]) : undefined,
      streamW: natural.w,
      streamH: natural.h,
      hfovDeg: config.hfov,
      vfovDeg: config.vfov,
      toggles: { crosshair: config.crosshair, tags: config.showTags !== false, boxes: config.showBoxes !== false, roi: !!config.showRoi },
      detections: src ? readDetections(vals, src) : [],
      boxes: src ? readBoxes(vals, src) : [],
      fresh: freshness.show,
      tagSize: (id) => tagSizeIn(layoutId, id),
      roi: config.roi ?? DEFAULT_ROI,
      marker,
      charW: overlayCharW(),
    });
    return { shapes, freshness, marker };
  };
  const wantDetections = config.showTags !== false || config.showBoxes !== false;
  // The stale rule needs the clock to move while no new data arrives.
  const [, setTick] = useState(0);
  const watchAge = live && !!overlaySource && wantDetections;
  useEffect(() => {
    if (!watchAge) return;
    const id = window.setInterval(() => setTick((n) => (n + 1) % 1_000_000), 250);
    return () => window.clearInterval(id);
  }, [watchAge]);
  return { overlayFor, wantDetections };
}
