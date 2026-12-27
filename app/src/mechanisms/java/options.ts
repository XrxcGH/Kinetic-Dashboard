// What a generated class can be told: the header's date, its package, and what the switch and the motor catalog say.
import type { CatalogMotor } from '../../../shared/motorCatalog.ts';

export interface CodegenOptions {
  /** Date in the header comment (YYYY-MM-DD); default today (local time). */
  date?: string;
  /** Java package; default DEFAULT_PACKAGE (use packageForPath for a picked folder). */
  packageName?: string;
  /**
   * What the limit switch reads at its end of travel.  Default: the setup's `limitSwitchPressed` when it has one, else
   * true (the Homing check's contract).  Many magnetic and touch switches read false when pressed.
   */
  limitPressed?: boolean;
  /**
   * The motor catalog (app/shared/motorCatalog.json, parsed): homeTimeout estimates the homing speed from the motor's
   * free speed when kV is not known yet.  Without it only the gains or a typed motor give the speed.
   */
  motors?: readonly CatalogMotor[];
}

export const today = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
