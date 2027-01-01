// Historisk inflation (årstakt i procent) – räkning för vyn Makro. Data: functions/api/inflation.js.
// Serier är [['ÅÅÅÅ-MM', värde], …] i tidsordning. Delas av appen och testerna.

const INFLATION_REGIONS = [
  { key: 'se', label: 'Sverige', measure: 'KPIF', color: '#3987e5' },
  { key: 'eu', label: 'Euroområdet', measure: 'HIKP', color: '#d95926' },
  { key: 'us', label: 'USA', measure: 'KPI', color: '#199e70' }
];

// Alla månader från den första till den sista i någon serie, med null där en region saknar värde.
// years = antal år bakåt från den senaste månaden, 0 = allt.
function inflationSeries(data, years) {
  const maps = INFLATION_REGIONS.map(r => new Map((data && data[r.key]) || []));
  const all = maps.flatMap(m => [...m.keys()]).sort();
  if (!all.length) return { months: [], values: maps.map(() => []) };
  const idx = m => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1;
  const last = idx(all[all.length - 1]);
  const first = years ? Math.max(idx(all[0]), last - years * 12) : idx(all[0]);
  const months = [];
  for (let i = first; i <= last; i++) months.push(Math.floor(i / 12) + '-' + String(i % 12 + 1).padStart(2, '0'));
  return { months, values: maps.map(m => months.map(x => m.has(x) ? m.get(x) : null)) };
}

// Snittet av månadernas årstakt per kalenderår, nyast först. Ett år med färre än tio månader ger null,
// utom det senaste året (partial), så att ett halvt startår inte ser ut som ett helt.
function inflationByYear(data) {
  const { months, values } = inflationSeries(data, 0);
  if (!months.length) return [];
  const lastYear = months[months.length - 1].slice(0, 4);
  return [...new Set(months.map(m => m.slice(0, 4)))].reverse().map(year => {
    const avg = values.map(v => {
      const x = v.filter((n, i) => n != null && months[i].startsWith(year));
      return x.length >= 10 || (x.length && year === lastYear) ? x.reduce((a, b) => a + b, 0) / x.length : null;
    });
    return { year, avg, partial: year === lastYear && !months[months.length - 1].endsWith('-12') };
  }).filter(r => r.avg.some(n => n != null));
}

if (typeof module !== 'undefined') module.exports = { INFLATION_REGIONS, inflationSeries, inflationByYear };
