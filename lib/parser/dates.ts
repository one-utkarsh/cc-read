const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function parseFlexibleDate(s: string, fallbackYear?: number): Date | null {
  if (!s) return null;
  const trimmed = s.trim();

  let m = /(\d{1,2})[\s/-]+([A-Za-z]{3,9})[\s/-]+(\d{2,4})/.exec(trimmed);
  if (m) {
    const day = parseInt(m[1], 10);
    const mon = MONTHS[m[2].toLowerCase()];
    let yr = parseInt(m[3], 10);
    if (yr < 100) yr += 2000;
    if (mon != null) return new Date(Date.UTC(yr, mon, day));
  }

  m = /([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})/.exec(trimmed);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase()];
    const day = parseInt(m[2], 10);
    let yr = parseInt(m[3], 10);
    if (yr < 100) yr += 2000;
    if (mon != null) return new Date(Date.UTC(yr, mon, day));
  }

  // DD/MM/YYYY — Indian convention.
  m = /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(trimmed);
  if (m) {
    const day = parseInt(m[1], 10);
    const mon = parseInt(m[2], 10) - 1;
    let yr = parseInt(m[3], 10);
    if (yr < 100) yr += 2000;
    if (day >= 1 && day <= 31 && mon >= 0 && mon <= 11) {
      return new Date(Date.UTC(yr, mon, day));
    }
  }

  m = /(\d{1,2})[\s/-]+([A-Za-z]{3,9})/.exec(trimmed);
  if (m && fallbackYear) {
    const day = parseInt(m[1], 10);
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon != null) return new Date(Date.UTC(fallbackYear, mon, day));
  }

  return null;
}
