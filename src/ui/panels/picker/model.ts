/**
 * Pure helpers for the picker: category chips, search filtering and the
 * "last used dance" rule. No DOM, unit-tested in Node.
 */

/** Anything listed in the picker. */
export interface PickerItem {
  id: string;
  name: string;
  source: string;
  category?: string;
}

/** Chip values: 'all' or 'cat:<category>'. */
export type CategoryValue = string;

export const ALL = 'all';

export interface CategoryOption {
  value: CategoryValue;
  label: string;
  count: number;
}

/** "All", then each category in first-seen order. */
export function categoryOptions(items: readonly PickerItem[]): CategoryOption[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const category = item.category?.trim();
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const options: CategoryOption[] = [{ value: ALL, label: 'All', count: items.length }];
  for (const [category, count] of counts) options.push({ value: `cat:${category}`, label: category, count });
  return options;
}

/** Lower-case, accent-free text for matching. */
export function normalizeText(text: string): string {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/** Items in `category` whose name or category contains every word of `query`. */
export function filterItems<T extends PickerItem>(items: readonly T[], category: CategoryValue, query: string): T[] {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (category.startsWith('cat:') && item.category?.trim() !== category.slice(4)) return false;
    if (words.length === 0) return true;
    const haystack = normalizeText(`${item.name} ${item.category ?? ''}`);
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * The dance a new dancer gets: the dance most recently chosen or changed on
 * stage, when it still exists, else `fallback`.
 */
export function lastUsedDance(
  previous: readonly { id: string; danceId: string }[] | undefined,
  next: readonly { id: string; danceId: string }[],
  remembered: string | null,
): string | null {
  if (!previous) return next.length > 0 ? next[next.length - 1]!.danceId : remembered;
  const before = new Map(previous.map((d) => [d.id, d.danceId]));
  let found = remembered;
  for (const dancer of next) {
    const old = before.get(dancer.id);
    if (old !== dancer.danceId) found = dancer.danceId;
  }
  return found;
}
