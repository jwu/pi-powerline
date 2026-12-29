import { readFileSync } from 'node:fs';
const customStyles = {
  minimal: {
    layout: {
      top: { left: ['folder'], right: ['branch'] },
      bottom: { left: [], right: [] },
      footer: { left: ['input', 'output'], right: ['thinking'] },
      componentSep: ' / ',
      fill: ' ',
      prompt: '>',
    },
  },
  partial: {
    layout: {
      bottom: { left: ['mode', 'branch'], right: ['context', 'cost'] },
      fill: '·',
      componentSep: ' │ ',
      borderColor: '#68b6ef',
      promptColor: '#66c8ff',
    },
  },
  custom: {
    layout: {
      top: {
        left: [
          { text: 'π', fg: '#13121b', bg: '#fa9581', padding: 1 },
          { name: 'folder', fg: '#121022', bg: '#88e2cc', padding: 1 },
        ],
        right: ['provider', 'model'],
      },
      bottom: { left: ['session'], right: ['mode', 'thinking'] },
      footer: { left: ['branch', 'input', 'output'], right: ['cacheHit', 'context'] },
      sep: { left: '', right: '' },
      componentSep: ' / ',
      prompt: 'λ',
    },
  },
};

export const layouts = [
  'default',
  'aurora',
  'paper',
  'ember',
  'lagoon',
  ...Object.keys(customStyles),
];
export const configFor = (name) =>
  name === 'default'
    ? '{}'
    : customStyles[name]
      ? JSON.stringify(customStyles[name])
      : readFileSync(`examples/${name}.json`);
