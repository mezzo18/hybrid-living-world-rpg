// Tes WorldClock — Blueprint §4.3: "jalankan waktu 60 menit, pastikan waktu maju
// tepat 60 menit" + kalender konfigurabel §3.3.
import { WorldClock } from '../core/world-clock.js';
import { assert, assertEqual, assertThrows } from './assert.js';

export function getClockTests() {
  const clock = new WorldClock();

  return [
    {
      name: 'epoch default: Tahun 1 Bulan 1 Hari 1 00:00 tick 0',
      run() {
        const t = clock.createTime();
        assertEqual(t.tick, 0);
        assertEqual(clock.format(t), 'Tahun 1 Bulan 1 Hari 1 00:00');
      },
    },
    {
      name: 'advance tepat 60 menit dari epoch → 01:00 hari yang sama, tick 60',
      run() {
        const t = clock.advance(clock.createTime(), 60);
        assertEqual(t.hour, 1);
        assertEqual(t.minute, 0);
        assertEqual(t.day, 1);
        assertEqual(t.tick, 60);
      },
    },
    {
      name: 'advance 0 menit tidak mengubah waktu',
      run() {
        const t0 = clock.createTime({ year: 3, month: 5, day: 7, hour: 9, minute: 15 });
        const t1 = clock.advance(t0, 0);
        assertEqual(clock.tickOf(t1), clock.tickOf(t0));
        assertEqual(t1.day, 7);
      },
    },
    {
      name: 'lintas tengah malam: 23:30 + 60 menit → hari berikutnya 00:30',
      run() {
        const t = clock.advance(clock.createTime({ day: 1, hour: 23, minute: 30 }), 60);
        assertEqual(t.day, 2);
        assertEqual(t.hour, 0);
        assertEqual(t.minute, 30);
      },
    },
    {
      name: 'lintas akhir bulan: 31 Jan 23:30 + 60 menit → 1 Feb 00:30',
      run() {
        const t = clock.advance(clock.createTime({ month: 1, day: 31, hour: 23, minute: 30 }), 60);
        assertEqual(t.month, 2);
        assertEqual(t.day, 1);
      },
    },
    {
      name: 'lintas akhir tahun: 31 Des 23:00 + 120 menit → Tahun 2 Bulan 1 Hari 1 01:00',
      run() {
        const t = clock.advance(clock.createTime({ month: 12, day: 31, hour: 23, minute: 0 }), 120);
        assertEqual(t.year, 2);
        assertEqual(t.month, 1);
        assertEqual(t.day, 1);
        assertEqual(t.hour, 1);
      },
    },
    {
      name: 'advance satu tahun penuh (365 hari) kembali ke tanggal yang sama tahun berikutnya',
      run() {
        const t0 = clock.createTime({ year: 1, month: 6, day: 15, hour: 8, minute: 0 });
        const t1 = clock.advance(t0, 365 * 24 * 60);
        assertEqual(t1.year, 2);
        assertEqual(t1.month, 6);
        assertEqual(t1.day, 15);
        assertEqual(clock.diffMinutes(t0, t1), 365 * 24 * 60);
      },
    },
    {
      name: 'diffMinutes adalah invers advance',
      run() {
        const t0 = clock.createTime({ month: 3, day: 10, hour: 12, minute: 0 });
        const t1 = clock.advance(t0, 90);
        assertEqual(clock.diffMinutes(t0, t1), 90);
        assertEqual(clock.diffMinutes(t1, t0), -90);
      },
    },
    {
      name: 'kalender kustom: 10 bulan × 30 hari — lintas bulan ke-10 ke tahun baru',
      run() {
        const custom = new WorldClock({ minutesPerHour: 60, hoursPerDay: 24, daysInMonth: Array(10).fill(30) });
        const t = custom.advance(custom.createTime({ month: 10, day: 30, hour: 23, minute: 30 }), 60);
        assertEqual(t.year, 2);
        assertEqual(t.month, 1);
        assertEqual(t.day, 1);
        assertEqual(t.hour, 0);
        assertEqual(t.minute, 30);
        const yearLater = custom.advance(custom.createTime(), 10 * 30 * 24 * 60);
        assertEqual(yearLater.year, 2);
        assertEqual(yearLater.month, 1);
        assertEqual(yearLater.day, 1);
      },
    },
    {
      name: 'menolak menit negatif / bukan integer',
      run() {
        assertThrows(() => clock.advance(clock.createTime(), -1), 'integer >= 0');
        assertThrows(() => clock.advance(clock.createTime(), 1.5), 'integer >= 0');
      },
    },
    {
      name: 'menolak waktu di luar kalender (tanggal 31 di bulan 30 hari, bulan 13, jam 24)',
      run() {
        assert(!clock.isValidTime({ year: 1, month: 4, day: 31, hour: 0, minute: 0 }));
        assert(!clock.isValidTime({ year: 1, month: 13, day: 1, hour: 0, minute: 0 }));
        assert(!clock.isValidTime({ year: 1, month: 1, day: 1, hour: 24, minute: 0 }));
        assertThrows(() => clock.createTime({ month: 4, day: 31 }), 'tidak valid');
      },
    },
    {
      name: 'advance tidak memutasi waktu asal',
      run() {
        const t0 = clock.createTime({ day: 1, hour: 23, minute: 0 });
        const before = JSON.stringify(t0);
        clock.advance(t0, 600);
        assertEqual(JSON.stringify(t0), before);
      },
    },
  ];
}
