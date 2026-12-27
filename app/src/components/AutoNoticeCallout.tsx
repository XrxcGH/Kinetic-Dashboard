// The line beside START when the autonomous runs nothing (robot/autoNotice.ts).
import { useAutoNotice } from '../robot/autoNotice';
import { Callout } from './pageKit';

export function AutoNoticeCallout() {
  const n = useAutoNotice();
  if (!n) return null;
  return (
    <Callout kind="warn" role="status">
      <b>{n.title}.</b> {n.reason}
    </Callout>
  );
}