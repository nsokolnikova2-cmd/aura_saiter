#!/usr/bin/env node
// Карта Галактики: переносит планеты из map-data.js (названия, регионы и падежные формы) в cloud/galaxy.sql
// (блок CATALOG-BEGIN … CATALOG-END). Запуск: node scripts/build-galaxy.mjs — печатает ok.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {planetForms} from '../supabase/functions/galaxy-ai/handler.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function catalogBlock() {
  const ctx = {window: {}};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'map-data.js'), 'utf8'), ctx);
  const data = ctx.window.VocGalaxyData;
  const q = s => "'" + String(s).replace(/'/g, "''") + "'";
  const arr = list => q('{' + list.map(f => '"' + f + '"').join(',') + '}');
  const rows = data.planets.map(p => {
    const forms = [...new Set(planetForms(p.name).concat(...(p.aliases || []).map(planetForms)))];
    return '(' + [q(p.id), q(p.name), q(p.region), arr(forms)].join(',') + ')';
  });
  return '-- CATALOG-BEGIN\ndelete from voc_private.galaxy_catalog;\ninsert into voc_private.galaxy_catalog(id,name,region,forms) values\n' +
    rows.join(',\n') + ';\n-- CATALOG-END';
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = path.join(root, 'cloud/galaxy.sql');
  const sql = fs.readFileSync(file, 'utf8');
  const next = sql.replace(/-- CATALOG-BEGIN[\s\S]*?-- CATALOG-END/, catalogBlock());
  fs.writeFileSync(file, next);
  console.log('ok');
}
