import fs from 'node:fs';
export const readSecret = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } };
