export function newId(prefix = 'f'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}
