// Code & Deploy, Build & Deploy card: one card with a tab for each step after editing (Build, Deploy, Commit).  The
// steps and the console of every job show in the Output card below it, whichever tab is open.
import { useAppSetting } from '../../lib/appSettings';
import { useCode } from './codeStore';
import { CardHead } from '../../components/pageKit';
import { CardTabPanel, CardTabs, type CardTab, type Ctx } from './shared';
import { BuildTab } from './BuildTab';
import { DeployTab } from './DeployTab';
import { CommitTab } from './CommitTab';

type ShipTab = 'build' | 'deploy' | 'commit';

export function BuildDeployCard({ ctx }: { ctx: Ctx }) {
  const [tab, setTab] = useAppSetting<ShipTab>('codeShipTab', 'deploy');
  const status = useCode((s) => s.status);
  const pipeline = useCode((s) => s.pipelineRunning);
  const changed = ctx.info?.git?.dirty ? ctx.info.git.changedFiles.length : 0;
  const tabs: CardTab<ShipTab>[] = [
    { id: 'build', label: 'Build', icon: 'box', title: 'Build the APK, and choose the Java and offline settings' },
    { id: 'deploy', label: 'Deploy', icon: 'rocket', title: 'Install the app on the robot over Wi-Fi or USB' },
    { id: 'commit', label: 'Commit', icon: 'commit', count: changed, title: 'Save changes in the Git history' },
  ];
  return (
    <section className="panel pg-card cd-card" aria-labelledby="ship-title">
      <CardHead icon="rocket" title="Build & Deploy" id="ship-title" sub="Build the app, install it on the robot, and commit your changes">
        {(status === 'running' || pipeline) && (
          <span className="badge info">
            <span className="spinner" aria-hidden /> Working…
          </span>
        )}
      </CardHead>
      <CardTabs idBase="ship" label="Build, deploy, or commit" tabs={tabs} value={tab} onChange={setTab} />
      <CardTabPanel idBase="ship" id="build" active={tab === 'build'}>
        <BuildTab ctx={ctx} />
      </CardTabPanel>
      <CardTabPanel idBase="ship" id="deploy" active={tab === 'deploy'}>
        <DeployTab ctx={ctx} onBuildSettings={() => setTab('build')} />
      </CardTabPanel>
      <CardTabPanel idBase="ship" id="commit" active={tab === 'commit'}>
        <CommitTab ctx={ctx} />
      </CardTabPanel>
    </section>
  );
}
