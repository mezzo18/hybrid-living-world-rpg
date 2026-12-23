// World Clock (Blueprint §3.3, §4): waktu dunia dari kalender ruleset sendiri,
// bukan waktu komputer. Satuan internal yang konsisten = menit.
// `tick` pada WorldTime = total menit sejak Tahun 1 Bulan 1 Hari 1 00:00.

export const DEFAULT_CALENDAR = Object.freeze({
  minutesPerHour: 60,
  hoursPerDay: 24,
  // Kalender Gregorian non-kabisat per ruleset M0 (sederhana & deterministik).
  daysInMonth: Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]),
});

function validateCalendar(calendar) {
  if (!calendar || typeof calendar !== 'object') throw new TypeError('WorldClock: calendar wajib berupa objek');
  const { minutesPerHour, hoursPerDay, daysInMonth } = calendar;
  if (!Number.isInteger(minutesPerHour) || minutesPerHour <= 0) throw new RangeError('WorldClock: minutesPerHour harus integer positif');
  if (!Number.isInteger(hoursPerDay) || hoursPerDay <= 0) throw new RangeError('WorldClock: hoursPerDay harus integer positif');
  if (!Array.isArray(daysInMonth) || daysInMonth.length === 0 || !daysInMonth.every(d => Number.isInteger(d) && d > 0)) {
    throw new RangeError('WorldClock: daysInMonth harus array berisi integer positif');
  }
  return Object.freeze({
    minutesPerHour,
    hoursPerDay,
    daysInMonth: Object.freeze([...daysInMonth]),
  });
}

export class WorldClock {
  constructor(calendar = DEFAULT_CALENDAR) {
    this.calendar = validateCalendar(calendar);
    this.daysPerYear = this.calendar.daysInMonth.reduce((a, b) => a + b, 0);
    this.minutesPerDay = this.calendar.hoursPerDay * this.calendar.minutesPerHour;
  }

  isValidTime(time) {
    if (!time || typeof time !== 'object') return false;
    const { year, month, day, hour, minute } = time;
    if (![year, month, day, hour, minute].every(Number.isInteger)) return false;
    if (year < 1) return false;
    if (month < 1 || month > this.calendar.daysInMonth.length) return false;
    if (day < 1 || day > this.calendar.daysInMonth[month - 1]) return false;
    if (hour < 0 || hour >= this.calendar.hoursPerDay) return false;
    if (minute < 0 || minute >= this.calendar.minutesPerHour) return false;
    return true;
  }

  assertValidTime(time, label = 'WorldTime') {
    if (!this.isValidTime(time)) throw new RangeError(label + ' tidak valid menurut kalender ruleset: ' + JSON.stringify(time));
  }

  /** Total menit sejak epoch dunia untuk waktu yang valid. */
  tickOf(time) {
    this.assertValidTime(time);
    let days = (time.year - 1) * this.daysPerYear + (time.day - 1);
    for (let m = 0; m < time.month - 1; m++) days += this.calendar.daysInMonth[m];
    return days * this.minutesPerDay + time.hour * this.calendar.minutesPerHour + time.minute;
  }

  fromTick(totalMinutes) {
    if (!Number.isInteger(totalMinutes) || totalMinutes < 0) throw new RangeError('WorldClock.fromTick: total menit harus integer >= 0');
    const mph = this.calendar.minutesPerHour;
    const days = Math.floor(totalMinutes / this.minutesPerDay);
    const minuteOfDay = totalMinutes % this.minutesPerDay;
    const hour = Math.floor(minuteOfDay / mph);
    const minute = minuteOfDay % mph;
    const year = 1 + Math.floor(days / this.daysPerYear);
    let dayOfYear = days % this.daysPerYear;
    let month = 1;
    while (dayOfYear >= this.calendar.daysInMonth[month - 1]) {
      dayOfYear -= this.calendar.daysInMonth[month - 1];
      month++;
    }
    return { year, month, day: dayOfYear + 1, hour, minute, tick: totalMinutes };
  }

  createTime({ year = 1, month = 1, day = 1, hour = 0, minute = 0 } = {}) {
    const time = { year, month, day, hour, minute, tick: 0 };
    time.tick = this.tickOf(time); // sekaligus validasi
    return time;
  }

  /** Maju `minutes` menit (integer >= 0). Mengembalikan WorldTime BARU. */
  advance(time, minutes) {
    if (!Number.isInteger(minutes) || minutes < 0) throw new RangeError('WorldClock.advance: minutes harus integer >= 0');
    return this.fromTick(this.tickOf(time) + minutes);
  }

  /** Selisih menit dari a ke b (negatif bila b lebih lampau). */
  diffMinutes(from, to) {
    return this.tickOf(to) - this.tickOf(from);
  }

  format(time) {
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return 'Tahun ' + time.year + ' Bulan ' + time.month + ' Hari ' + time.day + ' ' + p(time.hour) + ':' + p(time.minute);
  }
}
