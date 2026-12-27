// The Robot model card of the 3D Field page: which robot is shown, and the switch between the box and the demo robot.
import { Icon } from '../../components/icons';
import type { RobotModelKind, RobotModelState } from './panels';
import { FIELD3D_TEXT } from './field3dText';

export function RobotCard({ robot, ready, onChoose }: { robot: RobotModelState; ready: boolean; onChoose: (kind: RobotModelKind) => void }) {
  return (
    <div className="f3-robot" data-f3-robot={robot.kind}>
      {robot.loading ? (
        <p className="f3-robot-line" role="status">
          <Icon name="refresh" size={15} />
          <span>{FIELD3D_TEXT.loading}</span>
        </p>
      ) : robot.kind === 'box' ? (
        <>
          <p className="f3-robot-title">{FIELD3D_TEXT.emptyTitle}</p>
          <p className="hint">{FIELD3D_TEXT.emptyHint}</p>
        </>
      ) : (
        <>
          <p className="f3-robot-title">{robot.name || FIELD3D_TEXT.demoName}</p>
          {robot.kind === 'demo' && <p className="hint">{FIELD3D_TEXT.demoHint}</p>}
        </>
      )}
      {robot.fallback && (
        <p className="f3-robot-line" role="status">
          <Icon name="alert" size={15} />
          <span>{robot.fallback}</span>
        </p>
      )}
      <div className="f3-robot-actions">
        {robot.kind === 'box' ? (
          <button type="button" className="btn small" disabled={!ready || robot.loading} onClick={() => onChoose('demo')} data-f3-use-demo>
            {FIELD3D_TEXT.useDemo}
          </button>
        ) : (
          <button type="button" className="btn small" disabled={!ready || robot.loading} onClick={() => onChoose('box')} data-f3-use-box>
            {FIELD3D_TEXT.useBox}
          </button>
        )}
      </div>
    </div>
  );
}
