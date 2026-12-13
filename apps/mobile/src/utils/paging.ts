/**
 * A further page added to the end of a list, without the rows the list already has: in a newest-first list, rows that
 * arrive between two pages push older ones down, so the next page can repeat some.
 */
export function appendNew<T extends { id: string }>(list: T[], page: T[]): T[] {
  const seen = new Set(list.map((x) => x.id));
  return [...list, ...page.filter((x) => !seen.has(x.id))];
}
