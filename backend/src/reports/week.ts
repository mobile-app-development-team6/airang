export function koreanDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function weekRange(
  weekOf?: string,
  now = new Date(),
): { start: string; end: string; days: string[] } {
  const date = new Date(`${weekOf ?? koreanDate(now)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, index) =>
    new Date(date.getTime() + index * 86400000).toISOString().slice(0, 10),
  );
  return {
    start: days[0]!,
    end: new Date(date.getTime() + 7 * 86400000).toISOString().slice(0, 10),
    days,
  };
}
