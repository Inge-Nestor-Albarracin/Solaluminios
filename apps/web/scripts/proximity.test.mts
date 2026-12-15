// Tests for src/lib/proximity.ts («Buscar chip», frío / caliente).
// Run: pnpm test (Node 24 runs TypeScript directly). No device needed.
import assert from 'node:assert/strict';
import {
  LOST_MS,
  ProximityTracker,
  WINDOW_MS,
  beepFrequency,
  beepInterval,
  heatOf,
  proximity,
} from '../src/lib/proximity.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
  } catch (err) {
    console.error(`proximity: ${name}`);
    throw err;
  }
};

test('RSSI to 0..1, clamped', () => {
  assert.equal(proximity(-70), 0);
  assert.equal(proximity(-90), 0);
  assert.equal(proximity(-30), 1);
  assert.equal(proximity(-20), 1);
  assert.equal(proximity(-50), 0.5);
});

test('real H103 readings: on the antenna, 2 m and 3 m', () => {
  assert.equal(heatOf(proximity(-26)), 'burning');
  assert.equal(heatOf(proximity(-54)), 'warm');
  assert.equal(heatOf(proximity(-69)), 'cold');
});

test('levels', () => {
  assert.equal(heatOf(null), 'none');
  assert.equal(heatOf(0), 'cold');
  assert.equal(heatOf(0.3), 'warm');
  assert.equal(heatOf(0.6), 'hot');
  assert.equal(heatOf(0.9), 'burning');
});

test('beeps faster and higher when closer', () => {
  assert.equal(beepInterval(0), 1000);
  assert.equal(beepInterval(1), 100);
  assert.ok(beepInterval(0.7) < beepInterval(0.3));
  assert.ok(beepFrequency(0.7) > beepFrequency(0.3));
  assert.equal(beepInterval(5), 100);
});

test('strongest recent read wins; lost after LOST_MS', () => {
  const t = new ProximityTracker();
  assert.equal(t.signal(0), null);
  t.push(-60, 1000);
  t.push(-45, 1100);
  t.push(-58, 1200);
  assert.equal(t.signal(1200), -45);
  assert.equal(t.best, -45);
  assert.equal(t.count, 3);
  // The strong read leaves the window: the remaining ones count.
  assert.equal(t.signal(1100 + WINDOW_MS + 1), -58);
  // No read in the window but not lost yet: the last read.
  assert.equal(t.signal(1200 + WINDOW_MS + 100), -58);
  // Lost.
  assert.equal(t.signal(1200 + LOST_MS + 1), null);
  t.reset();
  assert.equal(t.best, null);
  assert.equal(t.signal(1300), null);
});

test('old reads are dropped (memory bounded)', () => {
  const t = new ProximityTracker();
  for (let i = 0; i < 10000; i += 1) t.push(-50 - (i % 10), i * 10);
  assert.ok((t as unknown as { reads: unknown[] }).reads.length <= 200);
  assert.equal(t.count, 10000);
});

console.log(`proximity: ${passed}/${passed} ok`);
