import {
  type BookAdminStatusInfoKey,
  getAdminStatusInfo,
  type SeriesAdminStatusInfoKey,
} from '../../lib/admin-status-info';
import { InfoPopover } from '../ui/InfoPopover';

export type AdminStatusTermProps =
  | { scope: 'book'; status: BookAdminStatusInfoKey }
  | { scope: 'series'; status: SeriesAdminStatusInfoKey };

export function AdminStatusTerm(props: AdminStatusTermProps) {
  const info =
    props.scope === 'series'
      ? getAdminStatusInfo('series', props.status)
      : getAdminStatusInfo('book', props.status);

  return (
    <dt className="inline-flex items-center gap-1 text-xs font-medium uppercase tracking-wider text-stone-400">
      <span>{info.title}</span>
      <InfoPopover label={info.ariaLabel} title={info.title}>
        <p>{info.purpose}</p>
        <p className="text-stone-400">{info.whyShown}</p>
      </InfoPopover>
    </dt>
  );
}
