// Project settings (kinetic.project.json): the dialog and its tabs (panels/projectSettings).  Every change goes through
// store.editProject (undoable).
import { useId, type KeyboardEvent } from 'react';
import { Modal } from '../../components/Modal';
import { redoKeys, shortcutLabel } from '../../lib/platform';
import { canRedo, canUndo, useAutoBuilder, type ProjectTab } from '../store';
import { KeepOutPanel } from './KeepOutPanel';
import { RobotTab } from './projectSettings/RobotTab';
import { ConstraintsTab } from './projectSettings/ConstraintsTab';
import { FieldTab } from './projectSettings/FieldTab';
import { ControllerTab } from './projectSettings/ControllerTab';
import './panels.css';
import './envelope.css';

export interface ProjectSettingsDialogProps {
  open: boolean;
  tab: ProjectTab;
  onTab(t: ProjectTab): void;
  onClose(): void;
}

const TABS: { id: ProjectTab; label: string }[] = [
  { id: 'robot', label: 'Robot' },
  { id: 'constraints', label: 'Constraints' },
  { id: 'field', label: 'Field' },
  { id: 'controller', label: 'Controller and commands' },
  { id: 'keepOut', label: 'No-go areas' },
];

export function ProjectSettingsDialog({ open, tab, onTab, onClose }: ProjectSettingsDialogProps) {
  const baseId = useId();
  const undo = useAutoBuilder((s) => s.undo);
  const redo = useAutoBuilder((s) => s.redo);
  const undoable = useAutoBuilder((s) => canUndo(s, 'project'));
  const redoable = useAutoBuilder((s) => canRedo(s, 'project'));
  const dirty = useAutoBuilder((s) => s.projectEntry.dirty);
  if (!open) return null;
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    let next = -1;
    if (dir) next = (i + dir + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onTab(TABS[next].id);
    document.getElementById(`${baseId}-tab-${TABS[next].id}`)?.focus();
  };
  return (
    <Modal
      title="Project settings"
      onClose={onClose}
      width="min(1000px, 94vw)"
      headerExtra={dirty ? <span className="badge warn ab-unsaved"><span aria-hidden>●</span> Unsaved</span> : undefined}
      actions={
        <>
          <span className="hint ab-dialog-note">Changes apply right away. Save the project to keep them.</span>
          <button type="button" className="btn" disabled={!undoable} onClick={() => undo('project')} title={shortcutLabel('Undo (Ctrl+Z)')}>
            Undo
          </button>
          <button type="button" className="btn" disabled={!redoable} onClick={() => redo('project')} title={shortcutLabel(`Redo (${redoKeys()})`)}>
            Redo
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="ab-ps">
        <div className="tabs ab-ps-tabs" role="tablist" aria-label="Project settings sections">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              id={`${baseId}-tab-${t.id}`}
              type="button"
              role="tab"
              className={`tab${tab === t.id ? ' active' : ''}`}
              aria-selected={tab === t.id}
              aria-controls={`${baseId}-panel`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`} className="ab-ps-panel" tabIndex={-1}>
          {tab === 'robot' && <RobotTab />}
          {tab === 'constraints' && <ConstraintsTab />}
          {tab === 'field' && <FieldTab />}
          {tab === 'controller' && <ControllerTab />}
          {tab === 'keepOut' && <KeepOutPanel wide />}
        </div>
      </div>
    </Modal>
  );
}
