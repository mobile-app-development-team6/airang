// Converts the supplied research files into a reproducible, non-secret dataset.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

function csv(text) {
  const rows = [];
  let quoted = false,
    field = '',
    row = [];
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      field = '';
      row = [];
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (quoted || !rows.length) throw new Error('Invalid CSV');
  const headers = rows.shift();
  if (new Set(headers).size !== headers.length)
    throw new Error('Duplicate CSV column');
  return rows.map((values, index) => {
    if (values.length !== headers.length)
      throw new Error(`CSV row ${index + 2} has wrong width`);
    return Object.fromEntries(
      headers.map((key, i) => {
        let value = values[i] === 'null' ? null : values[i];
        if (value !== null && key.endsWith('_json')) value = JSON.parse(value);
        return [key, value];
      }),
    );
  });
}

function sanitize(value) {
  if (typeof value === 'string') {
    // Public source pages can contain ephemeral servlet session identifiers.
    return value
      .replace(/;jsessionid=[a-z0-9.]+/gi, '')
      .replace(/%3Bjsessionid%3D[a-z0-9.]+/gi, '');
  }
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, sanitize(v)]),
    );
  return value;
}

const folder = process.argv[2];
if (!folder)
  throw new Error('Pass the folder containing the verified CSV files');
const names = [
  'AIRANG_Dongjak_places_verified_2026-11-18.csv',
  'AIRANG_Dongjak_exclusions_verified_2026-11-18.csv',
];
const inputs = names.map((name) => readFileSync(join(folder, name)));
const dataset = sanitize({
  datasetKey: 'dongjak-research',
  checkedOn: '2026-11-18',
  inputs: names.map((name, i) => ({
    name,
    sha256: createHash('sha256').update(inputs[i]).digest('hex'),
  })),
  places: csv(inputs[0].toString('utf8')),
  exclusions: csv(inputs[1].toString('utf8')),
});
const output = new URL(
  '../data/places/dongjak-2026-11-18.json',
  import.meta.url,
);
mkdirSync(new URL('.', output), { recursive: true });
writeFileSync(output, JSON.stringify(dataset, null, 2) + '\n');
console.log(
  JSON.stringify({
    places: dataset.places.length,
    exclusions: dataset.exclusions.length,
  }),
);
