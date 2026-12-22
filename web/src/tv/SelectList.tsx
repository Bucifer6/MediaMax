/** The list a dropdown opens in TV mode, in place of the TV browser's own one (see selectList.ts). Mounted once, in App. */
import { Fragment, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Modal } from '../components/ui';
import { t as tr } from '../i18n';
import { pickSelectRow, selectName, selectRows, setSelectListHost, type SelectRow } from './selectList';

interface OpenList { el: HTMLSelectElement; name: string; rows: SelectRow[]; selected: number; container: Element | null }

export function SelectListHost() {
  const [list, setList] = useState<OpenList | null>(null);
  useEffect(() => {
    setSelectListHost((el) => setList({
      el,
      name: selectName(el),
      rows: selectRows(el),
      selected: el.selectedIndex,
      // Inside a player the list belongs to it: only the player shows in full screen, and it leaves the D-pad to its own menus.
      container: el.closest('.player, .live-player, .mv-shell') ?? document.fullscreenElement,
    }));
    return () => setSelectListHost(null);
  }, []);
  // The page can change underneath (the Guide key, a film started from a phone): the list goes with it.
  const { pathname } = useLocation();
  useEffect(() => setList(null), [pathname]);
  if (!list) return null;
  const close = () => setList(null);
  const { rows, selected } = list;
  return (
    // The list isn't inside the menu its select may be in, and menus close on a press outside them: they don't hear of it.
    <div onMouseDown={(e) => e.stopPropagation()}>
      <Modal open onClose={close} title={list.name || undefined} ariaLabel={rows.find((r) => r.index === selected)?.label} className="select-list-modal" container={list.container}>
        <div className="select-list" role="listbox" aria-label={list.name || undefined}>
          {rows.map((r, i) => (
            <Fragment key={r.index}>
              {r.group && r.group !== rows[i - 1]?.group && <div className="select-list-group" role="presentation">{r.group}</div>}
              <button
                type="button"
                role="option"
                className="select-list-row"
                aria-selected={r.index === selected}
                data-autofocus={r.index === selected || undefined}
                disabled={r.disabled}
                onClick={() => {
                  pickSelectRow(list.el, r);
                  close();
                }}
              >
                {/* A filter's first choice is the button's own word ("Year"), which says nothing under the same title. */}
                <span>{r.value === '' && r.label === list.name ? tr('web.requests.all') : r.label}</span>
                {r.index === selected && <Icon name="check" size={20} />}
              </button>
            </Fragment>
          ))}
        </div>
      </Modal>
    </div>
  );
}
