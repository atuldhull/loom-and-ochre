import { MaintenanceView } from '../../../ui/system-views';

/**
 * `/maintenance` (PAGE-ADM-30, NFR-ADM-14). What the STOREFRONT being down looks like from inside
 * the Console — it never locks Aarti out of the Console, which stays up in a maintenance window.
 */
export default function MaintenancePage() {
  return <MaintenanceView />;
}
