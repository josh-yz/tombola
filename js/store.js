// Persistencia local de los sorteos (localStorage). Cada cambio se guarda al instante.
const KEY = 'tombola:sorteos:v2';
const CUR = 'tombola:current:v2';

export function all() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveAll(list) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function get(id) {
  return all().find((s) => s.id === id) || null;
}

export function upsert(s) {
  s.updatedAt = new Date().toISOString();
  const list = all();
  const i = list.findIndex((x) => x.id === s.id);
  if (i >= 0) list[i] = s;
  else list.unshift(s);
  saveAll(list);
}

export function remove(id) {
  saveAll(all().filter((s) => s.id !== id));
  if (getCurrent() === id) localStorage.removeItem(CUR);
}

export function importMany(items) {
  const list = all();
  let n = 0;
  for (const s of items) {
    if (!s || !s.id || !Array.isArray(s.draws) || !Array.isArray(s.prizes)) continue;
    const i = list.findIndex((x) => x.id === s.id);
    if (i >= 0) list[i] = s;
    else list.push(s);
    n++;
  }
  list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  saveAll(list);
  return n;
}

export function setCurrent(id) { localStorage.setItem(CUR, id); }
export function getCurrent() { return localStorage.getItem(CUR); }

export function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}
