// Suite B10 Weather (§86.2): tabel transisi deterministik
// berversi; kunci hilang = identitas; pergantian musim memakai
// kunci musim baru; RNG tidak disentuh sama sekali (fork
// isolation); getEnvironmentalModifiers satu-satunya read API.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  advanceWeather,
  createWeatherTable,
  getEnvironmentalModifiers,
  getWeather,
  validateWeatherState,
} from '../ecology/weather.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

const TABLE = createWeatherTable({
  policyVersion: 'weather-v1',
  conditions: [
    { conditionId: 'clear', temperatureMilliC: 20000, precipitationMilliMm: 0, windMmPerTick: 100, humidityBand: 'dry' },
    { conditionId: 'cloudy', temperatureMilliC: 18000, precipitationMilliMm: 0, windMmPerTick: 200, humidityBand: 'cloudy' },
    { conditionId: 'rain', temperatureMilliC: 15000, precipitationMilliMm: 5000, windMmPerTick: 300, humidityBand: 'wet' },
  ],
  transitions: {
    'clear|spring|dry|1': 'cloudy',
    'cloudy|spring|cloudy|2': 'rain',
    'rain|summer|wet|3': 'clear',
  },
});

function advance(w, input, extra = {}) {
  const result = advanceWeather(w, 'lembah', input, { table: TABLE, cadenceTicks: 60, ...extra });
  assertEqual(result.ok, true, JSON.stringify(result.reason ?? ''));
  return result;
}

export function getWeatherTests() {
  return [
    {
      name: 'B10 §86.2 validasi tabel & state (duplikat/tujuan asing ditolak, state tertutup)',
      run() {
        assertThrows(() => createWeatherTable({
          policyVersion: 'x',
          conditions: [
            { conditionId: 'a', temperatureMilliC: 0, precipitationMilliMm: 0, windMmPerTick: 0, humidityBand: 'dry' },
            { conditionId: 'a', temperatureMilliC: 0, precipitationMilliMm: 0, windMmPerTick: 0, humidityBand: 'dry' },
          ],
          transitions: {},
        }), 'WEATHER_TABLE_INVALID');
        assertThrows(() => createWeatherTable({
          policyVersion: 'x',
          conditions: [
            { conditionId: 'a', temperatureMilliC: 0, precipitationMilliMm: 0, windMmPerTick: 0, humidityBand: 'dry' },
          ],
          transitions: { 'a|spring|dry|1': 'hujan' },
        }), 'WEATHER_TABLE_INVALID');
        const w = new WorldManager({ worldId: 'b10-weather-validation', seed: 1801 });
        const result = advance(w, { toTick: 0, seasonId: 'spring' }, { initial: { conditionId: 'clear' } });
        assert(validateWeatherState(result.weather).valid);
        assert(!validateWeatherState({ ...result.weather, extra: 1 }).valid);
      },
    },
    {
      name: 'B10 §86.2 transisi tabel per bucket + season boundary memakai kunci musim baru',
      run() {
        const w = new WorldManager({ worldId: 'b10-weather-transitions', seed: 1802 });
        const first = advance(w, { toTick: 60, seasonId: 'spring' }, { initial: { conditionId: 'clear' } });
        assertEqual(first.weather.conditionId, 'cloudy');
        assertEqual(first.weather.temperatureMilliC, 18000);
        assertEqual(first.weather.updatedTick, 60);
        const second = advance(w, { toTick: 120, seasonId: 'spring' });
        assertEqual(second.weather.conditionId, 'rain');
        assertEqual(second.weather.precipitationMilliMm, 5000);
        const third = advance(w, { toTick: 180, seasonId: 'summer' });
        assertEqual(third.weather.conditionId, 'clear', 'musim summer memakai kunci summer|wet|3');
        assertEqual(third.weather.seasonId, 'summer');
      },
    },
    {
      name: 'B10 §86.2 kunci hilang = identitas; tick sama = changed:false tanpa event',
      run() {
        const w = new WorldManager({ worldId: 'b10-weather-identity', seed: 1803 });
        advance(w, { toTick: 60, seasonId: 'spring' }, { initial: { conditionId: 'clear' } });
        // Bucket 2: cloudy|spring|cloudy|2 -> rain. Bucket 3 & 4 tak punya
        // entri tabel untuk rain di spring: kondisi tetap (identitas).
        const idle = advance(w, { toTick: 240, seasonId: 'spring' });
        assertEqual(idle.weather.conditionId, 'rain', 'tanpa entri tabel kondisi tetap');
        assertEqual(idle.weather.updatedTick, 240);
        assertEqual(idle.events.length, 1);
        const same = advance(w, { toTick: 240, seasonId: 'spring' });
        assertEqual(same.changed, false);
        assertEqual(same.events.length, 0);
      },
    },
    {
      name: 'B10 §86.2 fork/RNG isolation: rngState tak berubah oleh advanceWeather; dua manager identik',
      run() {
        const w = new WorldManager({ worldId: 'b10-weather-rng', seed: 1804 });
        advance(w, { toTick: 0, seasonId: 'spring' }, { initial: { conditionId: 'clear' } });
        const rngBefore = canonicalClone(w.snapshot().rngState);
        advance(w, { toTick: 120, seasonId: 'spring' });
        assertDeepEqual(w.snapshot().rngState, rngBefore);

        const a = new WorldManager({ worldId: 'b10-weather-twin', seed: 1805 });
        const b = new WorldManager({ worldId: 'b10-weather-twin', seed: 1805 });
        for (const m of [a, b]) {
          advance(m, { toTick: 60, seasonId: 'spring' }, { initial: { conditionId: 'clear' } });
          advance(m, { toTick: 120, seasonId: 'spring' });
        }
        assertDeepEqual(getWeather(a.getState(), 'lembah'), getWeather(b.getState(), 'lembah'));
      },
    },
    {
      name: 'B10 §86.2 replay event cuaca persis + getEnvironmentalModifiers (region asing null)',
      run() {
        const w = new WorldManager({ worldId: 'b10-weather-replay', seed: 1806 });
        advance(w, { toTick: 0, seasonId: 'spring' }, { initial: { conditionId: 'clear' } });
        const before = w.snapshot();
        const moved = advance(w, { toTick: 60, seasonId: 'spring' });
        const replay = replayEvents(before, moved.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const mods = getEnvironmentalModifiers(w.getState(), 'lembah');
        assertEqual(mods.conditionId, 'cloudy');
        assertEqual(mods.temperatureMilliC, 18000);
        assertEqual(getEnvironmentalModifiers(w.getState(), 'asing'), null);
        assertEqual(getWeather(w.getState(), 'asing'), null);
      },
    },
  ];
}
