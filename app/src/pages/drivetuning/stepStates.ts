// How a test's state in the order shows: an icon and a word, in the list and on the card.
import { LINE_ICONS } from '../../components/LineIcon';
import type { GatedStep } from '../../tuning/drive/order';

export const STATE_ICON: Record<GatedStep['state'], string> = {
  done: LINE_ICONS.check,
  ready: LINE_ICONS.play,
  blocked: LINE_ICONS.lock,
  manual: LINE_ICONS.pencil,
  later: LINE_ICONS.clock,
};
export const STATE_WORD: Record<GatedStep['state'], string> = { done: 'Done', ready: 'Ready', blocked: 'Locked', manual: 'By hand', later: 'Later version' };
