export function displaySeatCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function visibleSessionStates(sessions = [], { nowValue = Date.now(), cutoffMinutes = 30 } = {}) {
  const now = Number(nowValue);
  return (Array.isArray(sessions) ? sessions : [])
    .filter(session => new Date(session?.startAt).getTime() > now)
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt))
    .map(session => {
      const minutes = (new Date(session.startAt).getTime() - now) / 60000;
      return {
        session,
        minutes,
        seats: displaySeatCount(session.available),
        boxoffice: session.onlineSalesOpen === false || minutes <= cutoffMinutes
      };
    });
}
