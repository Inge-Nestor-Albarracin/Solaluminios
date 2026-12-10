// Tests for src/session/storage.ts (the session kept across a reload).
// Run: pnpm test (Node 24 runs TypeScript directly).
import assert from 'node:assert/strict';
import { SESSION_KEY, clearSession, readSession, saveSession, type SessionStore, type StoredSession } from '../src/session/storage.ts';

function memoryStore(): SessionStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const NOW = 1_800_000_000_000;
const user = {
  id: 'u1', name: 'Andrés Rojas', username: 'andres.rojas', email: null, role: 'WAREHOUSE' as const,
  active: true, defaultInventoryLocationId: null, mustChangePassword: false, costAccess: false, accessoryAccess: false,
};
const session: StoredSession = { token: 'abc.def.ghi', user, expiresAt: NOW + 30 * 60_000 };
let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test('sin nada guardado no hay sesión', () => {
  assert.deepEqual(readSession(memoryStore(), NOW), { session: null, expired: false });
  assert.deepEqual(readSession(null, NOW), { session: null, expired: false });
});

test('guardar y leer devuelve la misma sesión', () => {
  const store = memoryStore();
  assert.equal(saveSession(store, session), true);
  assert.deepEqual(readSession(store, NOW), { session, expired: false });
});

test('una sesión vencida no se restaura, se borra y se avisa', () => {
  const store = memoryStore();
  saveSession(store, { ...session, expiresAt: NOW - 1 });
  assert.deepEqual(readSession(store, NOW), { session: null, expired: true });
  assert.equal(store.data.has(SESSION_KEY), false);
});

test('a punto de vencer (menos de 15 s) tampoco se restaura', () => {
  const store = memoryStore();
  saveSession(store, { ...session, expiresAt: NOW + 10_000 });
  assert.equal(readSession(store, NOW).session, null);
});

test('un valor dañado se borra sin avisar', () => {
  for (const raw of ['{no es json', 'null', '"texto"', JSON.stringify({ token: '', user, expiresAt: NOW + 60_000 }), JSON.stringify({ token: 't', expiresAt: NOW + 60_000 }), JSON.stringify({ token: 't', user: { id: 'u1' }, expiresAt: NOW + 60_000 }), JSON.stringify({ token: 't', user, expiresAt: 'mañana' })]) {
    const store = memoryStore();
    store.setItem(SESSION_KEY, raw);
    assert.deepEqual(readSession(store, NOW), { session: null, expired: false }, raw);
    assert.equal(store.data.has(SESSION_KEY), false, raw);
  }
});

test('cerrar sesión borra lo guardado', () => {
  const store = memoryStore();
  saveSession(store, session);
  clearSession(store);
  assert.equal(readSession(store, NOW).session, null);
});

test('un almacenamiento que falla no rompe nada', () => {
  const broken: SessionStore = {
    getItem: () => { throw new Error('bloqueado'); },
    setItem: () => { throw new Error('lleno'); },
    removeItem: () => { throw new Error('bloqueado'); },
  };
  assert.equal(saveSession(broken, session), false);
  assert.deepEqual(readSession(broken, NOW), { session: null, expired: false });
  clearSession(broken);
});

console.log(`session: ${passed}/${passed} ok`);
