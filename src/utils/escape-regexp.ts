/** Escape a user-entered search term for a literal MongoDB regex match. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
