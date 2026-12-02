const jerusalemClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jerusalem", year: "numeric", month: "numeric", day: "numeric",
  hour: "numeric", minute: "numeric", hourCycle: "h23",
});
const hourMs = 60 * 60 * 1000;

function wallTime(instant: number) {
  const parts = Object.fromEntries(jerusalemClock.formatToParts(instant).map(part => [part.type, Number(part.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

export function nextNightlyMonitorAt(now: number) {
  const local = new Date(wallTime(now));
  const todayAtOne = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 1);
  const target = todayAtOne + (+local >= todayAtOne ? 24 * hourMs : 0);
  // Try the offsets on either side of this local time. An overlapping hour runs once, at its first occurrence.
  const candidates = [-12, 12].map(hours => {
    const probe = target + hours * hourMs;
    return target - (wallTime(probe) - probe);
  }).sort((a, b) => a - b);
  const scheduled = candidates.find(candidate => wallTime(candidate) === target) ??
    candidates.find(candidate => wallTime(candidate) > target);
  if (scheduled === undefined) throw new Error("Could not determine the next nightly supplier scan");
  return new Date(scheduled).toISOString();
}
