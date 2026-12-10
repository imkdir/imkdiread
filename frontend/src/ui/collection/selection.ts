/** Toggle exact selection identity without reordering the remaining selection.
 * Feature owners still decide eligibility, normalization and commit policy. */
export function toggleCollectionSelection<T extends string | number>(selected: readonly T[], identity: T): T[] {
  return selected.includes(identity) ? selected.filter(value => value !== identity) : [...selected, identity];
}
