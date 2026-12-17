// Keep the actual database timestamp (including fractional seconds) unless the
// operator changes the visible date or minute in the record editor.
export function formatRecordInput(value) {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function resolveRecordTime(input, original) {
  if (!input || !Number.isFinite(new Date(input).getTime())) return null;
  // The time control exposes minutes, not seconds. Restore the original exact
  // value if the displayed minute has not changed, even if re-entered.
  if (original && formatRecordInput(original) === String(input).slice(0,16)) {
    return original;
  }
  return new Date(input).toISOString();
}

export function elapsedMinutes(start, end) {
  if (!start || !end) return null;
  const minutes = (new Date(end).getTime()-new Date(start).getTime())/60000;
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
}

export function recordTimes(record) {
  const start = resolveRecordTime(record.horaInicio,record.hora_inicio);
  const end = resolveRecordTime(record.horaFin,record.hora_fin);
  return {start,end,elapsed:elapsedMinutes(start,end)};
}
