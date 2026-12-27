// The 3D view's pose source and G47 automatic binding (r3-posesrc: QB-G46 and g47-bind; G47 polish USER DECIDED
// 2026-12-15). Mounted once by Field3dView.tsx, in the view card under the notes.
//
// - Binding: `field/3d/autoBind.ts` reads the robot store's topics (a live robot, the simulator, or a replayed log) and
//   binds the G47 entries: the main robot and its ghost (through `robot/poseRank.ts` setPoseSource3d, which only the 3D
//   view reads), the pieces, shot arcs, and paths (drawn here by an `ObjectList` of their own, outside the Objects
//   panel's list and never saved), and the field components' values (published in `useAutoBind` for the field
//   components of r3-fieldcomp, with the staged piece kinds the log replaces). Nothing that binds data persists: another
//   log rebinds from scratch. Objects the user listed in the Objects panel win over automatic ones on the same topic.
// - The pose source (kept per project folder): Automatic (G47's truth and estimate, else poseRank's main pose) or a
//   pose topic. The button in the row above the view (not over the picture, so no robot or field label is ever covered) opens the choice; the legend beside it says which robot is
//   the main one and which is the ghost while a ghost is drawn: Actual and Estimate, with the error readout, when the
//   truth is the main robot (f-pose, the legend every field card shares), else Main and Ghost with their names. With the
//   page closed, poseRank's automatic pose source pairs the actual pose and its estimate for the 3D card.
// - The note: the G47 entries not found and the entries skipped, in words, for a source that follows G47; dismissed
//   for this source until its content changes (not kept).
// - WPILOG import notes: `noteImportSkipped(name, skipped)` hands the note the entries a .wpilog import left out (an
//   unknown struct, for example) for the replay of that name.
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { create } from 'zustand';
import type { TopicInfo } from '../../../shared/protocol';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { Icon } from '../../components/icons';
import {
  AUTO_POSE_SOURCE, autoBind, autoBindObjects, bindNote, hiddenStagedKinds, poseWord, POSE_SOURCE_SETTING_KEY, readPoseSource, resolvePoseSource,
  writePoseSource, type AutoBinding, type BindIssue, type PoseSourceChoice,
} from '../../field/3d/autoBind';
import { extraObjectContext, type ExtraObjectContext, type ExtraSceneInput, type PieceElement } from '../../field/3d/extraObjects';
import { DEFAULT_ROBOT_SHAPE, ObjectList } from '../../field/3d/objectObjects';
import { useObjectStore, type ObjectEntry } from '../../field/3d/objectStore';
import { readPose } from '../../field/3d/poseObjects';
import { actualEstimateLegend, estimateErrorShort, POSE_LEGEND_TEXT, posePairError, type PoseLegendItem } from '../../field/poseStyle';
import { peekAppSetting, setAppSetting, useAppSetting, useProjectDir } from '../../lib/appSettings';
import { useActiveSeason } from '../../lib/season';
import { rankPoseTopics, setPoseSource3d, type PoseSource3d } from '../../robot/poseRank';
import { oldSince } from '../../robot/selectors';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates } from './auditStates';
import type { Field3dScene } from './Field3dScene';
import PoseLegend from './PoseLegend';
import './poseSource.css';

// ------------------------------------------------------------------------------------------------ words

/** The control's words (sentence case, American English; the copy lint reads them). */
export const POSE_SOURCE_TEXT = {
  button: 'Main pose',
  auto: 'Automatic',
  menuLabel: 'Main pose',
  menuTitle: 'Main pose',
  autoTruth: 'Actual, with the estimate as a ghost',
  autoTruthOnly: 'Actual',
  autoNone: 'No pose yet',
  missing: 'Not in this source, so Automatic applies',
  noPoses: 'No pose topics yet',
  truth: 'Actual',
  estimate: 'Estimate',
  prefix: (p: string) => `Log prefix: ${p}`,
  title: 'Choose which pose the main robot follows',
  dismiss: 'Dismiss the note',
  more: (n: number) => `And ${n.toLocaleString()} more.`,
} as const;

const EMPTY_ISSUES: readonly BindIssue[] = [];

// ------------------------------------------------------------------------------------------------ shared state

interface ImportNotes {
  /** The replay name the notes belong to (ReplayInfo.name). */
  name: string;
  skipped: readonly BindIssue[];
}

const useImportNotes = create<ImportNotes>(() => ({ name: '', skipped: EMPTY_ISSUES }));

/** The entries a .wpilog import left out, for the replay named `name` (the note lists them while it plays). */
export function noteImportSkipped(name: string, skipped: readonly BindIssue[] | null | undefined): void {
  useImportNotes.setState({ name, skipped: skipped?.length ? skipped : EMPTY_ISSUES });
}

export interface AutoBindState {
  /** The bindings of the source shown now (null while the 3D page is closed). */
  bind: AutoBinding | null;
  /** The season elements (lowercase ids) whose staged pieces the source's pieces replace. */
  hiddenStagedKinds: readonly string[];
}

/** The 3D page's automatic bindings now: the field components (r3-fieldcomp) read their values and the staged kinds here. */
export const useAutoBind = create<AutoBindState>(() => ({ bind: null, hiddenStagedKinds: [] }));

/** The UI audit's stand-ins (audit states only). */
const usePoseAudit = create<{ audit: { legend?: boolean; note?: boolean; menu?: boolean } | null }>(() => ({ audit: null }));

// ------------------------------------------------------------------------------------------------ helpers

function elementsOf(pack: { elements?: readonly { id: string; label: string; diameterIn?: number; colorName: string }[] } | null | undefined): PieceElement[] {
  return (pack?.elements ?? []).map((e) => ({ id: e.id, label: e.label, diameterIn: e.diameterIn, colorName: e.colorName }));
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The auto objects drawn in the page's scene, outside the layer registry (like the Objects list), freed with the view. */
function useAutoObjectsInScene(scene: Field3dScene | null, entries: readonly ObjectEntry[], extra: ExtraObjectContext, onGhostLayer: (on: boolean) => void): void {
  const live = useRef({ entries, extra, onGhostLayer });
  live.current = { entries, extra, onGhostLayer };
  useEffect(() => {
    if (!scene) return;
    const list = new ObjectList();
    list.root.name = 'field3d.autoObjects';
    scene.renderer.scene.add(list.root);
    let last: { values: unknown; topics: unknown; frame: unknown; S: number; entries: unknown; main: unknown; extra: unknown } | null = null;
    let ghostOn: boolean | null = null;
    // after the view's own frame callback (registered first): the pose input is fresh
    const off = scene.renderer.onFrame(() => {
      const { entries: e, extra: x, onGhostLayer: report } = live.current;
      const pose = scene.binding.ctx.pose;
      const main = scene.binding.mainPose();
      const l = last;
      if (!l || l.values !== pose.values || l.topics !== pose.topics || l.frame !== pose.frame || l.S !== pose.S || l.entries !== e || l.main !== main || l.extra !== x) {
        last = { values: pose.values, topics: pose.topics, frame: pose.frame, S: pose.S, entries: e, main, extra: x };
        const input: ExtraSceneInput = { topics: pose.topics, values: pose.values, S: pose.S, frame: pose.frame ?? 'pedro', main, extra: x };
        list.sync(e, input, DEFAULT_ROBOT_SHAPE);
      }
      const on = scene.layerRows().find((r) => r.id === 'ghosts')?.on !== false;
      if (on !== ghostOn) {
        ghostOn = on;
        report(on);
      }
    });
    scene.invalidate();
    return () => {
      off();
      list.dispose();
      scene.invalidate();
    };
  }, [scene]);
  useEffect(() => {
    scene?.invalidate();
  }, [scene, entries, extra]);
}

// ------------------------------------------------------------------------------------------------ the control

export default function PoseSourceControl({ scene }: { scene: Field3dScene | null; viewRef?: RefObject<HTMLDivElement | null> }) {
  const topics = useRobot((s) => s.topics) as Record<string, TopicInfo>;
  const source = useRobot((s) => s.source);
  const replayName = useRobot((s) => s.replay?.name ?? '');
  const season = useActiveSeason();
  const elements = useMemo(() => elementsOf(season.pack), [season.pack]);
  const objects = useObjectStore((s) => s.objects);
  const manualRef = useRef<string[]>([]);
  const manualNow = objects.map((o) => o.topic);
  if (!sameList(manualNow, manualRef.current)) manualRef.current = manualNow;
  const manual = manualRef.current;
  const imp = useImportNotes();
  const importSkipped = source === 'replay' && imp.name === replayName ? imp.skipped : EMPTY_ISSUES;
  const [dir] = useProjectDir();
  const [raw] = useAppSetting<unknown>(POSE_SOURCE_SETTING_KEY, undefined);
  const choice = useMemo(() => readPoseSource(raw, dir), [raw, dir]);
  const audit = usePoseAudit((s) => s.audit);

  const bind = useMemo(() => autoBind({ topics, elements, manualTopics: manual, importSkipped }), [topics, elements, manual, importSkipped]);
  const resolved = useMemo(() => resolvePoseSource(choice, topics, bind), [choice, topics, bind]);

  // the 3D view's pose source: poseRank's chooser, recomputed from the topics the view flushes with
  const inputs = useMemo(() => ({ elements, manual, importSkipped, choice }), [elements, manual, importSkipped, choice]);
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  useEffect(() => {
    if (!scene) return;
    let lastTopics: unknown = null;
    let lastInputs: unknown = null;
    let last: PoseSource3d = {};
    setPoseSource3d((t) => {
      const i = inputsRef.current;
      if (t === lastTopics && i === lastInputs) return last;
      lastTopics = t;
      lastInputs = i;
      const r = resolvePoseSource(i.choice, t, autoBind({ topics: t, elements: i.elements, manualTopics: i.manual, importSkipped: i.importSkipped }));
      last = r.ghost ? (r.mainRole === 'truth' ? { main: r.main, ghost: r.ghost, paired: true } : { main: r.main, ghost: r.ghost }) : { main: r.main };
      return last;
    });
    return () => {
      setPoseSource3d(null);
      scene.binding.markDirty();
      scene.invalidate();
    };
  }, [scene]);
  useEffect(() => {
    if (!scene) return;
    scene.binding.markDirty();
    scene.invalidate();
  }, [scene, resolved.main, resolved.ghost]);

  // pieces, shot arcs, and paths; the field components' values and the staged kinds for r3-fieldcomp
  const entries = useMemo(() => autoBindObjects(bind, elements), [bind, elements]);
  const extra = useMemo(() => extraObjectContext({ elements }), [elements]);
  const [ghostLayerOn, setGhostLayerOn] = useState(true);
  useAutoObjectsInScene(scene, entries, extra, setGhostLayerOn);
  useEffect(() => {
    const kinds = hiddenStagedKinds(bind);
    const was = useAutoBind.getState().hiddenStagedKinds;
    useAutoBind.setState({ bind, hiddenStagedKinds: sameList(kinds, was) ? was : kinds });
  }, [bind]);
  useEffect(() => () => useAutoBind.setState({ bind: null, hiddenStagedKinds: [] }), []);

  // the legend: while the ghost has a pose and the Ghosts layer is on
  const ghostTopic = resolved.ghost;
  const ghostHasPose = useRobot((s) => (ghostTopic ? readPose(s.values[ghostTopic]) !== null : false));
  const mainTopic = resolved.main;
  const paired = resolved.mainRole === 'truth' && !!ghostTopic;
  // the error readout (estimate vs. actual), in the scene's field size and frame; a string, so a new pose with the same
  // rounded error renders nothing
  const fieldS = scene?.binding.ctx.pose.S ?? 144;
  const fieldFrame = scene?.binding.ctx.pose.frame ?? 'pedro';
  const errorText = useRobot((s) => {
    if (!paired || !mainTopic || !ghostTopic || oldSince([mainTopic, ghostTopic]) != null) return '';
    const e = posePairError(s.topics, s.values, mainTopic, ghostTopic, fieldS, fieldFrame);
    return e ? estimateErrorShort(e) : '';
  });
  let legend: PoseLegendItem[] | null = null;
  if (audit?.legend) legend = actualEstimateLegend('Field/Truth', 'Field/Robot');
  else if (ghostTopic && mainTopic && ghostHasPose && ghostLayerOn)
    legend = paired
      ? actualEstimateLegend(mainTopic, ghostTopic)
      : [
          { kind: 'actual', key: POSE_LEGEND_TEXT.main, word: poseWord(mainTopic, bind), topic: mainTopic },
          { kind: 'estimate', key: POSE_LEGEND_TEXT.ghost, word: poseWord(ghostTopic, bind), topic: ghostTopic },
        ];
  const legendError = audit?.legend ? estimateErrorShort({ d: 12.3, dh: -14.5 }) : paired ? errorText : '';

  // the note, dismissed for this source until its content changes
  const note = useMemo(() => bindNote(audit?.note ? AUDIT_BIND : bind), [bind, audit?.note]);
  const sourceKey = source === 'replay' ? `replay:${replayName}` : 'live';
  const noteKey = note ? `${sourceKey}|${note.key}` : '';
  const [dismissed, setDismissed] = useState('');
  const showNote = !!note && dismissed !== noteKey;

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const openMenu = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4 });
  };
  const choose = (next: PoseSourceChoice) => {
    void setAppSetting(POSE_SOURCE_SETTING_KEY, writePoseSource(peekAppSetting<unknown>(POSE_SOURCE_SETTING_KEY), dir, next));
  };
  usePoseAuditStates(buttonRef, setMenu);

  const chosen = choice.mode === 'topic' && !resolved.chosenMissing ? choice.topic : null;
  const buttonWord = chosen ? poseWord(chosen, bind) : POSE_SOURCE_TEXT.auto;
  const autoNow = useMemo(() => resolvePoseSource(AUTO_POSE_SOURCE, topics, bind), [topics, bind]);
  const autoDesc = autoNow.mainRole === 'truth' ? (autoNow.ghost ? POSE_SOURCE_TEXT.autoTruth : POSE_SOURCE_TEXT.autoTruthOnly) : autoNow.main ?? POSE_SOURCE_TEXT.autoNone;
  const poses = rankPoseTopics(topics);
  const items: MenuEntry[] = [
    { kind: 'title', label: POSE_SOURCE_TEXT.menuTitle },
    { label: POSE_SOURCE_TEXT.auto, checked: !chosen, desc: autoDesc, onSelect: () => choose(AUTO_POSE_SOURCE) },
    { kind: 'sep' },
    ...(resolved.chosenMissing ? [{ label: <span className="mono">{resolved.chosenMissing}</span>, text: resolved.chosenMissing, desc: POSE_SOURCE_TEXT.missing, disabled: true, onSelect: () => {} } as MenuEntry] : []),
    ...poses.map(
      (t): MenuEntry => ({
        label: <span className="mono">{t}</span>,
        text: t,
        checked: chosen === t,
        desc: t === bind.truth ? POSE_SOURCE_TEXT.truth : t === bind.robot ? POSE_SOURCE_TEXT.estimate : undefined,
        onSelect: () => choose({ mode: 'topic', topic: t }),
      }),
    ),
    ...(poses.length ? [] : [{ label: POSE_SOURCE_TEXT.noPoses, disabled: true, onSelect: () => {} } as MenuEntry]),
    ...(bind.prefix ? [{ kind: 'sep' } as MenuEntry, { kind: 'title', label: POSE_SOURCE_TEXT.prefix(bind.prefix) } as MenuEntry] : []),
  ];

  const overlay = (
    <div className="f3-pose-overlay" data-f3-pose-source>
      <button
        ref={buttonRef}
        type="button"
        className="f3-pose-btn"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        title={POSE_SOURCE_TEXT.title}
        disabled={!scene}
        onClick={openMenu}
      >
        <span className="f3-pose-key">{POSE_SOURCE_TEXT.button}</span>
        <span className="f3-pose-word">{buttonWord}</span>
        <Icon name="chevron" size={12} />
      </button>
      {legend && <PoseLegend items={legend} error={legendError || undefined} chip />}
    </div>
  );

  return (
    <>
      {showNote && note && (
        <div className="f3-bind-note" role="status" data-f3-bind-note>
          <Icon name="info" size={15} />
          <div className="f3-bind-note-text">
            {note.roots && <p>{note.roots}</p>}
            {note.missing && <p>{note.missing}</p>}
            {note.issues.map((t) => (
              <p key={t}>{t}</p>
            ))}
            {note.more > 0 && <p>{POSE_SOURCE_TEXT.more(note.more)}</p>}
          </div>
          <button type="button" className="btn ghost icon small f3-bind-note-close" aria-label={POSE_SOURCE_TEXT.dismiss} title={POSE_SOURCE_TEXT.dismiss} onClick={() => setDismissed(noteKey)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
      {overlay}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={items} label={POSE_SOURCE_TEXT.menuLabel} onClose={() => setMenu(null)} returnFocus={() => buttonRef.current} />}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ audit states

/** A G47 source with something to say, for the audit's note state (made-up generic names). */
const AUDIT_BIND: AutoBinding = {
  prefix: 'Logs/',
  roots: ['Logs/'],
  robot: 'Logs/Field/Robot',
  truth: null,
  pieces: [],
  elements: [],
  shots: [],
  paths: [],
  phase: null,
  conventional: true,
  missing: ['truth', 'pieces', 'elements', 'shots', 'phase'],
  issues: [
    { name: 'Logs/Drive/ModuleStates', reason: 'Kinetic does not read type struct:SwerveModuleState[]' },
    { name: 'Logs/Field/Shots/Last', reason: 'it is not a list of 3D points (3 numbers each), so it is not drawn' },
  ],
};

/** The UI audit's states: the legend and the note shown, the pose source menu open, and back to idle. */
function usePoseAuditStates(buttonRef: RefObject<HTMLButtonElement | null>, setMenu: (m: { x: number; y: number } | null) => void): void {
  const live = useRef({ buttonRef, setMenu });
  live.current = { buttonRef, setMenu };
  useEffect(() => {
    const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const set = async (audit: { legend?: boolean; note?: boolean; menu?: boolean } | null) => {
      usePoseAudit.setState({ audit });
      const { buttonRef: b, setMenu: open } = live.current;
      const r = audit?.menu ? b.current?.getBoundingClientRect() : null;
      open(r ? { x: r.left, y: r.bottom + 4 } : null);
      await frames();
    };
    return addField3dAuditStates('r3-posesrc', [
      { name: 'Pose source: legend and note', enter: () => set({ legend: true, note: true }) },
      { name: 'Pose source: menu open', enter: () => set({ legend: true, menu: true }) },
      { name: 'Pose source: idle', enter: () => set(null) },
    ]);
  }, []);
}
