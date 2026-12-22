/**
 * Dropdowns (`<select>`) in TV mode. A TV browser draws a select's own list by itself: Samsung and LG put it in a
 * corner of the screen, as narrow as the button, with the choices cut off, and a page can't style or place it. So OK on
 * a select (and a click with LG's pointer remote, and OK on a paired phone) opens Vibe's list instead (SelectList.tsx).
 * The `<select>` stays the control: picking a row sets it and fires its `change` event, so pages need nothing special.
 */

export interface SelectRow { index: number; value: string; label: string; disabled: boolean; group: string | null }

let host: ((el: HTMLSelectElement) => void) | null = null;
/** SelectList.tsx registers itself here while it is mounted. */
export function setSelectListHost(fn: ((el: HTMLSelectElement) => void) | null) {
  host = fn;
}

/** False when the browser's own list has to do: nothing is mounted to show ours, or the select isn't a dropdown. */
export function canOpenSelectList(el: HTMLSelectElement): boolean {
  return !!host && !el.disabled && !el.multiple && el.size <= 1;
}

export function openSelectList(el: HTMLSelectElement): boolean {
  if (!canOpenSelectList(el)) return false;
  host!(el);
  return true;
}

export function selectRows(el: HTMLSelectElement): SelectRow[] {
  return [...el.options].flatMap((o, index) => {
    if (o.hidden) return [];
    const group = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
    return [{ index, value: o.value, label: o.label, disabled: o.disabled || !!group?.disabled, group: group?.label ?? null }];
  });
}

/** What the select is called: its aria-label, or its <label>'s words without the hint, buttons and the select itself. */
export function selectName(el: HTMLSelectElement): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  const label = el.labels[0]?.cloneNode(true) as HTMLElement | undefined;
  label?.querySelectorAll('select, button, a, svg, small').forEach((x) => x.remove());
  return label?.textContent?.trim() || el.title;
}

/** Sets the select as if the viewer had picked the row in it: nothing happens when it already was the choice. */
export function pickSelectRow(el: HTMLSelectElement, row: SelectRow) {
  // The page may have changed the choices while the list was open: go by value when the place no longer matches.
  const index = el.options[row.index]?.value === row.value ? row.index : [...el.options].findIndex((o) => o.value === row.value);
  if (!el.isConnected || index < 0 || index === el.selectedIndex) return;
  el.selectedIndex = index;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
