/**
 * Which option of a sheet gets the TV's initial focus: the selected one, else the first safe one. A confirmation
 * ("Delete playlist?") usually lists the destructive action first, and one OK press on the remote must not run it.
 */
export function preferredOptionKey<K>(options: readonly { key: K; selected?: boolean; destructive?: boolean; disabled?: boolean }[]): K | undefined {
  return (
    options.find((o) => o.selected)?.key ??
    options.find((o) => !o.destructive && !o.disabled)?.key ??
    options.find((o) => !o.disabled)?.key ??
    options[0]?.key
  );
}
