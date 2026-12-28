/** "1 persona" / "2 personas": the noun agrees with the number (zero and anything but 1 take the plural). */
export function countOf(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}
