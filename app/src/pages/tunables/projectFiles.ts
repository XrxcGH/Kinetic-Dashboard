// What "Write to code" reads from a starter-template project folder, and the motor catalog behind its derived values.
import { native } from '../../lib/ipc';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { joinPath } from '../../lib/paths';
import { loadTemplateProject } from '../../lib/templateProject';

/** Kinetic's FTC motor catalog: a template ticks field at 0 derives from it, and the drive motor updates the project file. */
export const MOTORS = parseMotorCatalog(catalogJson).motors;
/** Where a template project keeps kinetic.project.json (TA/). */
export const PROJECT_JSON_FOLDER = 'TeamCode/src/main/assets/kinetic';

/** kinetic.project.json in `dir`'s template assets, parsed now (null when absent or not JSON). */
export async function readProjectJson(dir: string): Promise<Record<string, unknown> | null> {
  try {
    const p = joinPath(dir, `${PROJECT_JSON_FOLDER}/kinetic.project.json`);
    if (!(await native.fs.exists(p))) return null;
    const v = JSON.parse((await native.fs.readText(p)).replace(/^\uFEFF/, '')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The Kinetic starter template's map in `dir`, read now (null when the folder has none). */
export function readTemplateMap(dir: string) {
  return loadTemplateProject(async (rel) => {
    const p = joinPath(dir, rel);
    return (await native.fs.exists(p)) ? native.fs.readText(p) : null;
  });
}
