// Small parts of the Tunables page and the Tunables card: the icon, and long names that wrap at word boundaries.
import { LINE_ICONS, LineIcon, type LineIconProps } from '../LineIcon';

export const IC = LINE_ICONS;
export const Icon = ({ size = 14, ...p }: LineIconProps) => <LineIcon className="tn-ic" size={size} {...p} />;

/**
 * A Java identifier with line-break chances after "_" and "." and between camelCase words, so a long name
 * (CRUISE_SPEED_IN_PER_SEC, RobotConstants) wraps at a word boundary in a narrow column instead of being cut.
 */
export function softBreaks(text: string) {
  // After "_", after a "." that starts a name (not inside a number like 0.85), and before a camelCase capital.
  const parts = text.split(/(?<=_)|(?<=\.)(?=[A-Za-z])|(?<=[a-z0-9])(?=[A-Z])/);
  if (parts.length < 2) return text;
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 && <wbr />}
      {p}
    </span>
  ));
}
