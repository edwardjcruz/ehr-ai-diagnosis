import type { Flag as FlagValue } from '../api';
import { flagLabel } from '../format';

export function Flag({ flag }: { flag: FlagValue }) {
  if (!flag) return null;
  return <span className={flag === 'normal' ? 'tag tag-normal' : 'tag'}>{flagLabel(flag)}</span>;
}
