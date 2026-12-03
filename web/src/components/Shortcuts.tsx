import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isTypingTarget } from '../hooks';
import { REMOTE_HELP } from '../tv/spatial';
import { Modal } from './ui';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

const OPEN_EVENT = 'mm:shortcuts';
/** Open the shortcuts dialog from anywhere (e.g. the Help Centre's "Keyboard shortcuts" button). */
export const openShortcuts = () => window.dispatchEvent(new CustomEvent(OPEN_EVENT));

type Row = [keys: string[], action: string];
interface Group { title: string; rows: Row[] }

/* Gathered from the key handlers: components/Layout.tsx (/), player/VideoPlayer.tsx, player/LivePlayer.tsx, player/Multiview.tsx. */
const GLOBAL: Group = {
  get title() { return tr('web.shortcuts.everywhere'); },
  get rows(): Row[] { return [
    [['/'], tr('web.shortcuts.k.searchCommands')],
    [['Ctrl', 'K'], tr('web.shortcuts.k.searchCommandsMac')],
    [['['], tr('web.shortcuts.k.sidebar')],
    [['?'], tr('web.shortcuts.k.showList')],
    [['Esc'], tr('web.shortcuts.k.closeDialog')],
  ]; },
};

const VIDEO: Group = {
  get title() { return tr('web.shortcuts.videoPlayer'); },
  get rows(): Row[] { return [
    [['Space', 'K'], tr('web.shortcuts.k.playPause')],
    [['←', 'J'], tr('web.shortcuts.k.back10')],
    [['→', 'L'], tr('web.shortcuts.k.fwd10')],
    [['↑', '↓'], tr('web.shortcuts.k.volume')],
    [['0', '…', '9'], tr('web.shortcuts.k.jump')],
    [['F'], tr('web.shortcuts.k.fullscreen')],
    [['M'], tr('web.shortcuts.k.mute')],
    [['P'], tr('web.shortcuts.k.pip')],
    [['C'], tr('web.shortcuts.k.nextSub')],
    [['A'], tr('web.shortcuts.k.nextAudio')],
    [['G', 'H'], tr('web.shortcuts.k.subDelay')],
    [['<', '>'], tr('web.shortcuts.k.speed')],
    [['N'], tr('web.shortcuts.k.nextEpisode')],
    [['I'], tr('web.shortcuts.k.stats')],
    [['Esc'], tr('web.shortcuts.k.closeMenuLeave')],
  ]; },
};

const LIVE: Group = {
  get title() { return tr('web.shortcuts.liveTvPlayer'); },
  get rows(): Row[] { return [
    [['↑', '↓'], tr('web.shortcuts.k.prevNextChannel')],
    [['0', '…', '9'], tr('web.shortcuts.k.typeChannel')],
    [['Enter'], tr('web.shortcuts.k.switchNow')],
    [['Space', 'K'], tr('web.shortcuts.k.playPause')],
    [['←', '→'], tr('web.shortcuts.k.catchUp')],
    [['L', 'I'], tr('web.shortcuts.k.channelList')],
    [['G'], tr('web.shortcuts.k.tvGuide')],
    [['C'], tr('web.shortcuts.k.captions')],
    [['F'], tr('web.shortcuts.k.fullscreen')],
    [['M'], tr('web.shortcuts.k.mute')],
    [['Esc'], tr('web.shortcuts.k.closeListLeave')],
  ]; },
};

const MULTIVIEW: Group = {
  get title() { return tr('web.livePlayer.multiview'); },
  get rows(): Row[] { return [
    [['1', '…', '4'], tr('web.shortcuts.k.tileSound')],
    [['Tab'], tr('web.shortcuts.k.nextTile')],
    [['F'], tr('web.shortcuts.k.fullscreen')],
    [['Esc'], tr('web.shortcuts.k.leaveMultiview')],
  ]; },
};

function groupsFor(path: string): Group[] {
  if (path.startsWith('/play/')) return [VIDEO, GLOBAL];
  if (path.startsWith('/watch/live')) return [LIVE, GLOBAL];
  if (path.startsWith('/watch/multiview')) return [MULTIVIEW, GLOBAL];
  return [GLOBAL, VIDEO, LIVE];
}

/** Listens for "?" (never while typing) and shows the keyboard shortcuts, or the remote-control guide in TV mode. */
export function ShortcutsHost() {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      setOpen((o) => !o);
    };
    const ev = () => setOpen(true);
    window.addEventListener('keydown', key);
    window.addEventListener(OPEN_EVENT, ev);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener(OPEN_EVENT, ev);
    };
  }, []);
  useEffect(() => setOpen(false), [loc.pathname]);
  if (!open) return null;
  const tv = document.documentElement.classList.contains('tv');
  // In a fullscreen player the dialog must live inside the fullscreen element to be visible.
  const container = document.fullscreenElement ?? undefined;
  return (
    <Modal open onClose={() => setOpen(false)} title={tv ? tr('settings.deviceCaps.remoteControl') : tr('web.help.keyboardShortcuts')} size="lg" className="shortcuts-modal" container={container}>
      {tv ? (
        <>
          <p className="muted">{tr('web.shortcuts.arrowKeysMoveThe')} <kbd>OK</kbd> {tr('web.shortcuts.selects')} <kbd>{tr('player.back')}</kbd> {tr('web.shortcuts.goesBack')}</p>
          <dl className="shortcut-list">
            {REMOTE_HELP.map((k) => <Fragment key={k.keys}><dt>{k.keys}</dt><dd>{k.action}</dd></Fragment>)}
          </dl>
        </>
      ) : (
        <div className="shortcut-groups">
          {groupsFor(loc.pathname).map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              <dl className="shortcut-list">
                {g.rows.map(([keys, action]) => (
                  <Fragment key={action}>
                    <dt>{keys.map((k, i) => (k === '…' ? <span key={i} className="muted">–</span> : <kbd key={i}>{k === 'Space' ? tr('web.shortcuts.key.space') : k}</kbd>))}</dt>
                    <dd>{action}</dd>
                  </Fragment>
                ))}
              </dl>
            </section>
          ))}
        </div>
      )}
      <p className="shortcuts-foot muted small">
        <Link to={tv ? '/help/remote-buttons' : '/help/playing-videos'} onClick={() => setOpen(false)}><Icon name="help" size={14} /> {tv ? tr('settings.deviceCaps.remoteControlButtons') : tr('web.shortcuts.moreInTheHelp')}</Link>
      </p>
    </Modal>
  );
}
