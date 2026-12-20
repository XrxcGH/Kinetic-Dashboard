// Code & Deploy, Build & Deploy card: one card with a tab for each step after editing (Build, Simulator, Deploy,
// Commit).  The steps and the console of every job show in the Output card below it, whichever tab is open.  While the
// Simulator tab's setup is open, the simulated robot's setup card (sim/SimSetup.tsx) shows under this card, across the
// page.
import { useState } from 'react';
import { useAppSetting } from '../../lib/appSettings';
import { vocab } from '../../lib/vocab';
import { useCode } from './codeStore';
import { CardHead } from '../../components/pageKit';
import { CardTabPanel, CardTabs, type CardTab, type Ctx } from './shared';
import { BuildTab } from './BuildTab';
import { SimTab } from './SimTab';
import { DeployTab } from './DeployTab';
import { CommitTab } from './CommitTab';
import { SimSetupCard, confirmLeaveSimSetup, hasUnsavedSimSetup } from './sim/SimSetup';
import { useSimPhase } from './simRunStore';

type ShipTab = 'build' | 'sim' | 'deploy' | 'commit';

export function BuildDeployCard({ ctx }: { ctx: Ctx }) {
  const [tab, setShownTab] = useAppSetting<ShipTab>('codeShipTab', 'deploy');
  const status = useCode((s) => s.status);
  const pipeline = useCode((s) => s.pipelineRunning);
  const simPhase = useSimPhase();
  const [setupOpen, setSetupOpenNow] = useState(false);
  // another tab, or hiding the setup, closes the setup card: its unsaved changes are asked about first
  const leaveSetup = (go: () => void) => {
    if (!setupOpen || !hasUnsavedSimSetup()) go();
    else void confirmLeaveSimSetup().then((ok) => ok && go());
  };
  const setTab = (t: ShipTab) => (t === tab || tab !== 'sim' ? setShownTab(t) : leaveSetup(() => setShownTab(t)));
  const setSetupOpen = (open: boolean) => (open ? setSetupOpenNow(true) : leaveSetup(() => setSetupOpenNow(false)));
  const changed = ctx.info?.git?.dirty ? ctx.info.git.changedFiles.length : 0;
  const tabs: CardTab<ShipTab>[] = [
    { id: 'build', label: 'Build', icon: 'box', title: 'Build the APK, and choose the Java and offline settings' },
    { id: 'sim', label: 'Simulator', icon: 'desktop', title: `Run this project’s ${vocab('opModes')} on this laptop, with no robot` },
    { id: 'deploy', label: 'Deploy', icon: 'rocket', title: 'Install the app on the robot over Wi-Fi or USB' },
    { id: 'commit', label: 'Commit', icon: 'commit', count: changed, title: 'Save changes in the Git history' },
  ];
  const card = (
    <section className="panel pg-card cd-card" aria-labelledby="ship-title">
      <CardHead icon="rocket" title="Build & Deploy" id="ship-title" sub="Build the app, try it in the simulator, install it on the robot, and commit">
        {(status === 'running' || pipeline) && (
          <span className="badge info">
            <span className="spinner" aria-hidden /> Working…
          </span>
        )}
        {simPhase === 'running' && status !== 'running' && !pipeline && <span className="badge ok">● Simulator running</span>}
      </CardHead>
      <CardTabs idBase="ship" label="Build, simulate, deploy, or commit" tabs={tabs} value={tab} onChange={setTab} />
      <CardTabPanel idBase="ship" id="build" active={tab === 'build'}>
        <BuildTab ctx={ctx} />
      </CardTabPanel>
      <CardTabPanel idBase="ship" id="sim" active={tab === 'sim'}>
        <SimTab ctx={ctx} active={tab === 'sim'} setupOpen={setupOpen} onSetup={setSetupOpen} />
      </CardTabPanel>
      <CardTabPanel idBase="ship" id="deploy" active={tab === 'deploy'}>
        <DeployTab ctx={ctx} onBuildSettings={() => setTab('build')} />
      </CardTabPanel>
      <CardTabPanel idBase="ship" id="commit" active={tab === 'commit'}>
        <CommitTab ctx={ctx} />
      </CardTabPanel>
    </section>
  );
  return (
    <>
      {card}
      {tab === 'sim' && setupOpen && ctx.dir && (
        <div className="span-all cd-sim-setup">
          <SimSetupCard dir={ctx.dir} />
        </div>
      )}
    </>
  );
}
