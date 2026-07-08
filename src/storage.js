// Minimal localStorage-backed implementation of the { get, set, list } key-value
// API that LectureNotebook expects on window.storage.
function install() {
  if (window.storage) return;
  window.storage = {
    async get(key) {
      const value = window.localStorage.getItem(key);
      return { value: value === null ? undefined : value };
    },
    async set(key, value) {
      window.localStorage.setItem(key, value);
      return { ok: true };
    },
    async delete(key) {
      window.localStorage.removeItem(key);
      return { ok: true };
    },
    async list(prefix) {
      const keys = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix)) keys.push(k);
      }
      return { keys };
    },
  };
}

install();
