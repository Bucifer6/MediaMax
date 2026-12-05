import { useEffect, useState } from 'react';
import type { Channel } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useDebounced } from '../hooks';
import { Icon } from './Icon';
import { Button, Img, Input, Modal, Spinner } from './ui';
import { t as tr } from '../i18n';

type Entry = Pick<Channel, 'id' | 'name' | 'number' | 'logoUrl'>;

const label = (c: Entry) => (c.number != null ? `${c.number} · ${c.name}` : c.name);

/**
 * "Arrange channels" (per profile): pick the channels to list first, in your own order. Channels left out follow in
 * the server's order. Saved with PUT /livetv/channel-order; the channel list, the guide and Home's Live TV rows follow it.
 */
export function ArrangeChannels({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved?: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 250);
  const [found, setFound] = useState<Entry[]>([]);

  useEffect(() => {
    if (!open) return;
    setList(null);
    setSearch('');
    let live = true;
    (async () => {
      const { channelIds } = await api.livetv.channelOrder();
      if (!channelIds.length) return [];
      // Arranged channels come first in the channel list, so one page holds them all (hidden ones drop out).
      const page = await api.livetv.channels({ limit: Math.min(2000, channelIds.length), withEpg: false });
      const byId = new Map(page.items.map((c) => [c.id, c]));
      return channelIds.map((id) => byId.get(id)).filter((c): c is Channel => !!c);
    })().then(
      (l) => live && setList(l),
      (e) => {
        if (!live) return;
        toast.error(e);
        setList([]);
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    api.livetv.channels({ search: q || undefined, limit: 40, withEpg: false }).then((r) => live && setFound(r.items), () => live && setFound([]));
    return () => {
      live = false;
    };
  }, [open, q]);

  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      if (!l) return l;
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const next = [...l];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const remove = (id: string) => setList((l) => l?.filter((c) => c.id !== id) ?? l);
  const add = (c: Entry) => setList((l) => (l && !l.some((x) => x.id === c.id) ? [...l, c] : l));
  const addFavourites = async () => {
    try {
      const favs = await api.livetv.channels({ favorite: true, limit: 500, withEpg: false });
      setList((l) => {
        const have = new Set((l ?? []).map((c) => c.id));
        return [...(l ?? []), ...favs.items.filter((c) => !have.has(c.id))];
      });
    } catch (e) {
      toast.error(e);
    }
  };

  const persist = async (ids: string[]) => {
    setBusy(true);
    try {
      await api.livetv.setChannelOrder(ids);
      toast.show(ids.length ? tr('liveTv.arrange.saved') : tr('liveTv.arrange.resetDone'));
      onSaved?.();
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const arranged = new Set((list ?? []).map((c) => c.id));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr('liveTv.arrange.title')}
      size="md"
      className="arrange-channels"
      footer={
        <>
          <Button variant="ghost" onClick={() => void persist([])} disabled={busy || !list}>
            {tr('settings.resetToDefault')}
          </Button>
          <span className="spacer" />
          <Button variant="ghost" onClick={onClose}>{tr('player.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!list} onClick={() => list && void persist(list.map((c) => c.id))}>
            {tr('settings.audio.save')}
          </Button>
        </>
      }
    >
      <p className="muted ch-intro">{tr('liveTv.arrange.intro')}</p>
      <div className="ac-head">
        <h3>{tr('liveTv.arrange.yourOrder')}</h3>
        <Button size="sm" variant="ghost" icon="star" onClick={() => void addFavourites()} disabled={!list}>{tr('liveTv.arrange.addFavourites')}</Button>
      </div>
      {!list ? (
        <div className="ac-loading"><Spinner /></div>
      ) : !list.length ? (
        <p className="muted ac-empty">{tr('liveTv.arrange.empty')}</p>
      ) : (
        <ol className="ch-list ac-list">
          {list.map((c, i) => (
            <li key={c.id} className="ch-row">
              <span className="ac-pos">{i + 1}</span>
              <Img src={c.logoUrl} width={80} className="ac-logo" fallback={<Icon name="tv" size={16} />} />
              <span className="ch-title">{label(c)}</span>
              <button type="button" className="btn-icon btn-icon-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label={tr('web.customizeHome.moveTitleUp', { title: c.name })}>
                <Icon name="chevronUp" size={16} />
              </button>
              <button type="button" className="btn-icon btn-icon-sm" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={tr('web.customizeHome.moveTitleDown', { title: c.name })}>
                <Icon name="chevronDown" size={16} />
              </button>
              <button type="button" className="btn-icon btn-icon-sm" onClick={() => remove(c.id)} aria-label={tr('liveTv.arrange.remove', { name: c.name })}>
                <Icon name="x" size={16} />
              </button>
            </li>
          ))}
        </ol>
      )}
      <h3 className="ac-add-title">{tr('liveTv.arrange.add')}</h3>
      <Input icon="search" inputSize="sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('web.liveTv.findAChannel')} aria-label={tr('web.liveTv.findAChannel')} />
      <ul className="ch-list ac-found">
        {found.filter((c) => !arranged.has(c.id)).slice(0, 25).map((c) => (
          <li key={c.id} className="ch-row">
            <Img src={c.logoUrl} width={80} className="ac-logo" fallback={<Icon name="tv" size={16} />} />
            <span className="ch-title">{label(c)}</span>
            <button type="button" className="btn btn-sm" onClick={() => add(c)} disabled={!list} aria-label={tr('liveTv.arrange.addName', { name: c.name })}>
              <Icon name="plus" size={14} /> {tr('liveTv.arrange.addShort')}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
