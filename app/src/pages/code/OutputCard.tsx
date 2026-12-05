// Code & Deploy, Output: the Build & Deploy steps and the live console of every job (build, install, clone), across
// the whole page width so long Gradle lines stay readable.
import { Console, StepList } from './Console';

export function OutputCard() {
  return (
    <section className="cd-output span-all" aria-label="Output">
      <StepList />
      <Console />
    </section>
  );
}
