// La primera respuesta de la circulación del park de la sesión (`session.first` del paquete: `WalkFirst`,
// docs/TIEMPO-REAL.md, «rt4-walk-speed, cuarto tramo: la primera respuesta»): lo que el panel dice de ella mientras
// llega el informe entero, que la reemplaza. Dice solo lo que la primera respuesta trae, que es lo que va a decir el
// informe: a qué lugares se llega a pie, el paso más angosto y los hallazgos de los lugares y de la entrada. Sin DOM.
import { esc } from './park-overlay.js?v=543ea68ebf08';

const m = v => `${(Math.round(v * 100) / 100).toFixed(2).replace('.', ',')} m`;
const secs = ms => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

/**
 * Lo que trae la primera respuesta: cuántos lugares hay (`places`) y a cuántos se llega (`reached`), los que no
 * (`cut`, sus nombres), el paso más angosto entre los que se llega y hasta qué lugar (`narrowest`: `{ width, label }`),
 * sus errores y avisos (`errors`, `warnings`: los de `reach`, `corridor`, `accessible`, `board` y `turn`), cuántos
 * lugares esperan al informe para su ancho de pasillo (`waiting`) y si hay desde dónde medir (`complete`). `null` si
 * no es una primera respuesta.
 */
export function firstFacts(first) {
  if (!first || !Array.isArray(first.routes)) return null;
  const routes = first.routes;
  const cut = routes.filter(r => !r.reachable);
  const narrowest = routes
    .filter(r => r.reachable && Number.isFinite(r.width))
    .reduce((a, r) => (!a || r.width < a.width ? r : a), null);
  const findings = Array.isArray(first.findings) ? first.findings : [];
  const errors = findings.filter(f => f.level === 'error').length;
  return {
    complete: first.complete !== false,
    places: routes.length,
    reached: routes.length - cut.length,
    cut: cut.map(r => String(r.label ?? r.key ?? '')),
    narrowest: narrowest ? { width: narrowest.width, label: String(narrowest.label ?? narrowest.key ?? '') } : null,
    errors,
    warnings: findings.length - errors,
    waiting: Array.isArray(first.waiting) ? first.waiting.length : 0,
  };
}

/** La primera respuesta en una frase, para el estado: «se llega a los 9 lugares, paso más angosto 1,10 m». */
export function firstLine(first) {
  const f = firstFacts(first);
  if (!f) return '';
  if (!f.places) return f.complete ? 'sin lugares a los que llegar' : 'sin desde dónde medir';
  if (f.cut.length) return `no se llega a ${f.cut.length} de ${f.places} lugares`;
  return `se llega a los ${f.places} lugares${f.narrowest ? `, paso más angosto ${m(f.narrowest.width)}` : ''}`;
}

/**
 * Con cuánta gente en toda la nave el ancho de pasillo de un lugar espera al informe: `FEW_PEOPLE` de park3d-walk
 * (`check.rs`: 200 personas por metro de paso × 1,00 m, menos una de margen). Con menos, el mínimo es 1,00 m pase
 * quien pase y la primera respuesta ya lo dice.
 */
export const WAITING_FROM = 199;

/**
 * El bloque del panel: lo que dice la primera respuesta (`first`, que tardó `ms`), renglón por renglón, con sus
 * hallazgos como los trae (el mismo texto que van a tener en la lista) y lo que falta medir. Un lugar al que no se
 * llega va una sola vez: en su hallazgo (`reach`, con su nombre); el renglón de la cuenta los nombra solo si alguno
 * no trae el suyo.
 */
export function firstHTML(first, ms) {
  const f = firstFacts(first);
  if (!f) return '';
  const rows = [];
  if (!f.places) {
    for (const n of first.notes ?? []) rows.push(`<li class="park-first-err">${esc(n)}</li>`);
  } else {
    const told = new Set((first.findings ?? []).filter(x => x.rule === 'reach').map(x => x.key));
    const named = first.routes.every(r => r.reachable || told.has(r.key));
    rows.push(
      f.cut.length
        ? `<li class="park-first-err">No se llega a pie a ${f.cut.length} de ${f.places} lugares${named ? '' : `: ${esc(f.cut.join(', '))}`}.</li>`
        : `<li>Se llega a pie desde la entrada a los ${f.places} lugares.</li>`,
    );
    if (f.narrowest) rows.push(`<li>Paso más angosto: ${m(f.narrowest.width)}, hasta ${esc(f.narrowest.label)}.</li>`);
  }
  for (const x of first.findings ?? [])
    rows.push(`<li class="park-first-${x.level === 'error' ? 'err' : 'warn'}">${esc(x.message)}</li>`);
  if (f.waiting)
    rows.push(
      `<li class="park-first-wait">El ancho de pasillo de ${f.waiting} ${f.waiting === 1 ? 'lugar' : 'lugares'} se dice con el informe: con ${WAITING_FROM} personas o más en la nave depende de cuántas pasan por ahí.</li>`,
    );
  const took = Number.isFinite(ms) ? ` <small>en ${secs(ms)}, del park provisional</small>` : '';
  return (
    `<p class="park-first-head"><strong>Primera respuesta de la circulación</strong>${took}</p>` +
    `<ul>${rows.join('')}</ul>` +
    `<p class="park-first-rest">Falta medir: salidas, evacuación, puertas, escaleras, plataforma, retornos, altura libre y barreras.</p>`
  );
}
