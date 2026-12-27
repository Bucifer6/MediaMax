import type { CardAsideInfo } from '@mediamax/shared';
import { Icon } from '../components/Icon';
import '../styles/hwdetect.css';
import { asideSince, cardAsideText } from '../utils/hwText';

/** The graphics cards of a computer, or of this server, that are set aside: a line for each. */
export function CardsAside({ cards = [], where }: { cards?: CardAsideInfo[]; where: 'computer' | 'server' }) {
  return <>{cards.map((c, i) => <p key={i} className="hwd-aside"><Icon name="alert" size={14} /> <span>{cardAsideText(c, asideSince(c.since), where)}</span></p>)}</>;
}
