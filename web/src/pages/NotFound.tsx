import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { t as tr } from '../i18n';
import '../styles/screens-account.css';

export function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="page notfound">
      <div className="notfound-inner">
        <span className="notfound-code" aria-hidden="true">404</span>
        <h1>{tr('web.notFound.pageNotFound')}</h1>
        <p>{tr('web.notFound.thePageYoureLooking')}</p>
        <div className="row-gap">
          <button type="button" className="btn" onClick={() => navigate(-1)}><Icon name="arrowLeft" size={16} /> {tr('web.notFound.goBack')}</button>
          <Link className="btn btn-primary" to="/"><Icon name="home" size={16} /> {tr('item.goHome')}</Link>
        </div>
      </div>
    </div>
  );
}
