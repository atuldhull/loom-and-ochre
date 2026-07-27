import { ForbiddenView } from '../../../ui/system-views';

/** `/403` (PAGE-ADM-30). The same view the gate renders inline for a caller it cannot admit. */
export default function ForbiddenPage() {
  return <ForbiddenView />;
}
