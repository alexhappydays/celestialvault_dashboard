'use strict';
// Small JSON store: one file per key in the data folder, written atomically (temp file + rename) with the
// previous version kept as <key>.json.bak, so a crash mid-write never loses the last good copy.
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }
  file(key) {
    if (!/^[a-z0-9-]{1,60}$/.test(key)) throw new Error(`bad store key ${key}`);
    return path.join(this.dir, `${key}.json`);
  }
  load(key, fallback) {
    for (const f of [this.file(key), `${this.file(key)}.bak`]) {
      try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* try the backup */ }
    }
    return fallback;
  }
  save(key, value) {
    const f = this.file(key), tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    try { fs.copyFileSync(f, `${f}.bak`); } catch { /* first write */ }
    fs.renameSync(tmp, f);
  }
}

module.exports = { Store };
