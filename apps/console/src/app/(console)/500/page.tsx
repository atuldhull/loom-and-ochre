import { ServerErrorView } from '../../../ui/system-views';

/** `/500` (PAGE-ADM-30). The honest, first-person error page — no stack trace, ever. */
export default function ServerErrorPage() {
  return <ServerErrorView />;
}
