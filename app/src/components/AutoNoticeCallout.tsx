// The line beside START when the autonomous runs nothing (robot/autoNotice.ts).
import { autoNoticeText, useAutoNotice } from '../robot/autoNotice';
import { Callout } from './pageKit';

/** The same in the head of a card that has no room for the line. */
export function AutoNoticeBadge() {
  const n = useAutoNotice();
  return n && (
    <span className="badge warn" title={autoNoticeText(n)}>
      ▲ {n.short}
    </span>
  );
}

export function AutoNoticeCallout() {
  const n = useAutoNotice();
  if (!n) return null;
  return (
    <Callout kind="warn" role="status">
      <b>{n.title}.</b> {n.reason}
    </Callout>
  );
}