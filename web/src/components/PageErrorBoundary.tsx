import { Component, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from './ui';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

/**
 * One page that throws while drawing shows its error inside the app's frame, so the navigation, the music player and
 * sign-out still work. Cleared when the address changes (`resetKey`). App.tsx keeps the last-resort boundary.
 */
export class PageErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState
        icon="alert"
        title={tr('web.app.somethingBroke')}
        message={this.state.error.message}
        action={
          <div className="row-gap">
            <Link className="btn" to="/"><Icon name="home" size={16} /> {tr('item.goHome')}</Link>
            <button className="btn btn-primary" onClick={() => location.reload()}>{tr('admin.activity.reload')}</button>
          </div>
        }
      />
    );
  }
}
