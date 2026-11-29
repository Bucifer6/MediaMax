import { Link } from 'react-router-dom';
import { helpPath } from '../utils/helpLinks';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

/** Small "?" button next to a page or card title that opens the matching Help Centre article. */
export function HelpLink({ slug, label, className }: { slug: string; label?: string; className?: string }) {
  return (
    <Link to={helpPath(slug)} className={`help-link ${className ?? ''}`} aria-label={label ? tr('web.helpLink.help', { label }) : tr('web.helpLink.helpForThisPage')} title={label ? tr('web.helpLink.help', { label }) : tr('nav.help')} data-nav>
      <Icon name="help" size={18} />
    </Link>
  );
}
