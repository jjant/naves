// El lado del park del editor (editor.html): cada cambio de la nave que se dibuja tiene su park en el plano en el mismo
// cuadro (README, «Editor de plano»), y el panel de la derecha: las opciones del generador, lo que dice el núcleo con
// su sitio en el plano (park-issues.js), «Cómo decide» (park-explain.js), «Ver en 3D» y «Abrir en el visor»
// (park-3d.js).
//
// Tres parks, de más rápido a más exacto, cada uno etiquetado con `{ rev, inputKey, layoutHash }` (park-run.js):
//
// - **En el cuadro del cambio** (el rAF de la entrada, en el hilo de la página): el park exacto de la caché si esa
//   misma nave con esas opciones ya se armó (deshacer, rehacer, volver a una posición); si no, el provisional (P) del
//   núcleo de la página cuando el paquete lo trae (park-session.js); si no, el de antes, marcado como de otro plano.
// - **El exacto (E)**, en park-worker.js: uno a la vez y gana el último cambio (park-client.js), sin esperar a que el
//   dibujo se calme. Llega unos cuadros después y queda en la caché.
// - **Lo que se camina (W)**, en park-walk-worker.js, sobre el último park exacto: sus hallazgos se muestran como los de
//   ahora solo si su `layoutHash` es el del park que está en el plano; si no, la circulación queda «midiendo…».
//
// Mientras se arrastra solo se redibuja el park en el plano: la lista, el resumen, «Cómo decide» y el 3D se arman
// cuando la página está quieta, después de que llega el exacto o lo que se camina. En el arrastre el plano muestra el
// park más nuevo que terminó (E o P) de una posición de ese mismo dibujo, **«siguiendo»** (un poco más tenue que el de
// ahora, con un solo aspecto en todo el gesto: no titila), y al soltar sigue así hasta que llega el de la posición
// final; si es su P, **«sin confirmar»** (casi como el de ahora) hasta que llega su exacto, que con el mismo park solo
// cambia la clase y si no, el park. El de otras opciones o de deshacer, que no se está siguiendo, se ve como «de un
// plano anterior» (más tenue).
//
// Del editor usa solo el store de state.js (`getBuilding()` y `subscribe(fn)`, que avisa con `{ live }` en medio de un
// arrastre) y, si lo hay, el grupo del plano en metros de la nave donde dibujar el park (`layer`, o el elemento con
// `data-park-layer`). Sin ese grupo, el park se ve en el plano propio del panel (que está siempre: es donde «Cómo
// decide» muestra las pistas que probó). «Ver en el plano» marca el sitio en los dos y avisa al editor con el evento
// `park:locate` de `window` (`detail`: `{ at: [x, z], rect?, key? }`), por si quiere centrar la vista ahí.
import { ARROW_DEFS, candidateHTML, candidatesSVG, explainHTML, rankedPlans } from './park-explain.js?v=be6a69783765';
import { firstHTML, firstLine } from './park-first.js?v=be6a69783765';
import { issueRows, parkErrorLine, summary, unmeasured } from './park-issues.js?v=be6a69783765';
import { HATCH_DEFS, OVERLAY_OPEN, esc, overlayNodes, overlaySVG, shellSVG, viewBoxOf } from './park-overlay.js?v=be6a69783765';
import { patchKeyed } from './svg-patch.js?v=be6a69783765';
import { NO_OUTLINE, cleanOptions } from './park-run.js?v=be6a69783765';
import { createLRU, createProvisional, inputKeyOf } from './park-session.js?v=be6a69783765';
import { createPerf } from './park-perf.js?v=be6a69783765';
import { open3D, openInViewer } from './park-3d.js?v=be6a69783765';
import { addReload } from '../engine-stopped.js?v=be6a69783765';
import { createParkQueues } from './park-queues.js?v=be6a69783765';

/** Donde se guardan las opciones del panel entre visitas. */
export const OPTIONS_KEY = 'snowpark.editor.park.options';

/** Las opciones guardadas (o las de siempre: todo automático, el gym en el altillo, sin «Cómo decide»). */
export function loadOptions(storage = globalThis.localStorage) {
  try {
    const o = JSON.parse(storage?.getItem(OPTIONS_KEY) ?? '{}');
    return { overlay: true, ...o };
  } catch {
    return { overlay: true };
  }
}

/** La leyenda de la lista atenuada: la de siempre y la de una tecla apretada (ahí el park de ahora ya llegó). */
const STALE_NOTE = 'De un park anterior: la lista se rehace cuando llega el de la nave de ahora.';
const HELD_NOTE = 'De un park anterior: la lista se rehace al soltar la tecla.';

const PANEL = `
<header class="park-head">
  <h2>Park automático</h2>
  <span class="park-status" data-park="status">Esperando la nave…</span>
</header>
<div class="park-mixed" data-park="mixed" role="alert" hidden><span data-park="mixed-text"></span></div>
<form class="park-options" data-park="options">
  <label>Líneas <select name="lanes"><option value="">auto</option><option>2</option><option>3</option><option>4</option></select></label>
  <label>Ancho de línea <select name="laneWidth"><option value="">auto</option><option value="3">3,0 m</option><option value="3.1">3,1 m</option><option value="3.2">3,2 m</option><option value="3.3">3,3 m</option></select></label>
  <label>Plataforma <input name="platformHeight" type="number" min="1" max="5" step="0.05" placeholder="auto" inputmode="decimal"> m</label>
  <label class="park-check"><input name="gymOnMezzanine" type="checkbox" checked> Gym en el altillo (si hay)</label>
  <label class="park-check"><input name="overlay" type="checkbox" checked> Park sobre el plano</label>
  <label class="park-check"><input name="explain" type="checkbox"> Cómo decide</label>
</form>
<p class="park-summary" data-park="summary"></p>
<div class="park-actions">
  <button type="button" data-park="3d" disabled>Ver en 3D</button>
  <button type="button" data-park="viewer" disabled>Abrir en el visor</button>
  <button type="button" data-park="download" disabled>Descargar layout</button>
</div>
<svg class="park-plan" data-park="plan" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" preserveAspectRatio="xMidYMid meet"><defs>${HATCH_DEFS}${ARROW_DEFS}</defs><g data-park="plan-shell"></g><g data-park="plan-park"></g><g data-park="plan-ghost"></g><g data-park="plan-mark"></g></svg>
<section class="park-explain" data-park="explain" hidden></section>
<h3 class="park-h3">Lo que dice el núcleo <small data-park="count"></small></h3>
<p class="park-provisional-note" data-park="provisional" hidden>Del park provisional: puede cambiar al completarlo.</p>
<p class="park-stale-note" data-park="stale-note" hidden>${STALE_NOTE}</p>
<div class="park-first" data-park="first" hidden></div>
<ol class="park-issues" data-park="issues"></ol>
`;

/** Las opciones que cambian el park que arma el generador (las de `cleanOptions` menos `explain`). */
const genKey = o => {
  const c = cleanOptions(o);
  delete c.explain;
  return JSON.stringify(c);
};

/**
 * Si un cambio de opciones pide otro park: solo si cambia lo que arma el generador (líneas, ancho, plataforma, gym) o
 * si se prende «Cómo decide» y el park que hay no trae la explicación. «Park sobre el plano» y apagar «Cómo decide»
 * solo cambian lo que se dibuja (lo que se veía antes: volver a armarlo todo, ~1,5 s, en cada clic de la casilla).
 */
export function needsLayout(before, after, result) {
  if (!result) return true;
  if (genKey(before) !== genKey(after)) return true;
  return !!after.explain && !!result.ok && !result.explain;
}

/** El paso a paso de las candidatas en el plano (arriba de «Cómo decide», fijo al desplazar el panel). */
const STEPPER =
  '<div class="park-stepper"><button type="button" data-step="-1" title="La de mejor puntaje que esta">◀</button>' +
  '<span data-park="cand-head"></span>' +
  '<button type="button" data-step="1" title="La de peor puntaje que esta">▶</button>' +
  '<button type="button" data-step="win" title="Volver a la que ganó">★</button></div>' +
  '<div class="park-cand" data-park="cand"></div>';

/** Una fila de la lista: el nivel, el texto y, si está en el plano, el botón para ir. */
function rowHTML(r, i) {
  const icon = r.level === 'error' ? '✖' : '▲';
  const where = r.where
    ? ` <button type="button" class="park-go" data-row="${i}" title="Ver en el plano">ver</button>`
    : '';
  const tag =
    r.origin === 'walk' ? `<span class="park-tag">circulación${r.rule ? ` · ${esc(r.rule)}` : ''}</span> ` : '';
  return `<li class="park-${r.level}" data-row="${i}"><span class="park-icon" aria-hidden="true">${icon}</span><span>${tag}${esc(r.text)}</span>${where}</li>`;
}

/** La marca de «ver en el plano»: un círculo que late en el punto y el borde del rectángulo, en metros. */
export function markSVG(where) {
  if (!where?.at) return '';
  const [x, z] = where.at;
  const rects = where.rects?.length ? where.rects : where.rect ? [where.rect] : [];
  const box = rects
    .map(
      r =>
        `<rect x="${r.x}" y="${r.z}" width="${r.w}" height="${r.d}" fill="none" stroke="#DF0763" stroke-width="0.18"/>`,
    )
    .join('');
  return `<g class="park-mark">${box}<circle cx="${x}" cy="${z}" r="1.2" fill="none" stroke="#DF0763" stroke-width="0.22"/><circle cx="${x}" cy="${z}" r="0.22" fill="#DF0763"/></g>`;
}

/**
 * Arma el panel en `panel` y lo engancha al store. `layer`: el grupo SVG del plano del editor en metros (o una función
 * que lo devuelve: el editor puede rehacer su SVG), por defecto `[data-park-layer]`. `worker` y `walkWorker`: los
 * workers del park exacto y de lo que se camina (los tests pasan otros). `core`: una promesa con
 * `{ createAutoLayoutSession, slopeFrame }` del paquete en la página, para el park provisional (sin ella, o si el
 * paquete no lo trae, el cuadro dibuja lo de la caché o el park de antes). `perf`: el medidor de `?perf=1`
 * (park-perf.js). `frame` e `idle`: para los tests (por defecto, `requestAnimationFrame` y `requestIdleCallback`).
 * `hz`: el refresco de la pantalla para el presupuesto de P (`?perf=1&hz=120`; por defecto, el del rAF medido).
 * `pMode`: cuándo va P en el cuadro de un cambio. `adaptive` (por defecto): solo si lo que tarda P en esta nave (`pEst`,
 * medido la primera vez fuera del cuadro, con la página quieta) entra en lo que le queda al cuadro; si no, el cuadro
 * dibuja el park de antes (tenue o «siguiendo») y, sin gesto y sin el worker que sigue el dibujo, P se arma después del
 * cuadro y se dibuja al terminar. `always` (`?p=1`): en el cuadro de cada cambio sin gesto y, en un arrastre, si el
 * último P entra (lo de antes).
 * `followWorker`: el worker del park que sigue el dibujo (park-follow-worker.js: P de la posición más nueva fuera del
 * hilo de la página), o una función que lo crea; sin él (los tests), el arrastre sigue solo con el exacto y P de la
 * página. `flag`: el cartel del plano (`#parkFlag` en editor.html, o una función que lo devuelve) que dice con
 * palabras que el park dibujado todavía puede cambiar; sin él, no hay cartel. `followUrl`: la URL del worker que
 * sigue el dibujo en la página (park.js), que park-queues.js arranca cuando no le pasan `followWorker`; su sello
 * es el id de build con que la página lo pide (site-id.js).
 * Devuelve `{ dispose, client, walkClient, followClient, state, cache, walks, renderPanels, locate, showGhost }`.
 */
export function mountPark({
  store,
  panel,
  layer,
  worker,
  walkWorker,
  core,
  perf = createPerf(),
  storage = globalThis.localStorage,
  frame = cb => requestAnimationFrame(cb),
  idle = cb =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 300 }) : setTimeout(cb, 0),
  cacheSize = 64,
  hz = 0,
  followWorker = null,
  pMode = 'adaptive',
  flag = null,
  followUrl = null,
}) {
  panel.classList.add('park-panel');
  panel.innerHTML = PANEL;
  const $ = k => /** @type {HTMLElement} */ (panel.querySelector(`[data-park="${k}"]`));
  const form = /** @type {HTMLFormElement} */ ($('options'));
  const layerOf = () =>
    (typeof layer === 'function' ? layer() : layer) ?? document.querySelector('[data-park-layer]') ?? null;
  /**
   * `result`: el park que está en el plano (o el error). `shown`: de qué es (`rev`: el cambio para el que se dibujó;
   * `tier`: `cache`/`E` (el exacto de esa nave), `P` (el provisional) o `stale` (de un plano anterior); `exact`; la
   * nave, `inputKey`). `walk`: lo que se camina en ese mismo park (mismo `layoutHash`), o null mientras se mide.
   */
  const state = {
    result: null,
    shown: null,
    walk: null,
    first: null,
    rows: [],
    options: loadOptions(storage),
    building: null,
    inputKey: null,
    rev: 0,
    live: false,
    busy: null,
    provisional: false,
    pEst: null,
    pFollowEst: null,
    pTrials: 0,
    pLate: 0,
    pageMs: null,
    pOverruns: 0,
    mixed: false,
  };
  // las opciones guardadas, en el formulario
  for (const [k, v] of Object.entries(state.options)) {
    const el = form.elements.namedItem(k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = v !== false;
    else el.value = v ?? '';
  }
  form.elements.namedItem('explain').checked = !!state.options.explain;
  const readOptions = () => {
    const f = form.elements;
    return {
      lanes: f.namedItem('lanes').value,
      laneWidth: f.namedItem('laneWidth').value,
      platformHeight: f.namedItem('platformHeight').value,
      gymOnMezzanine: f.namedItem('gymOnMezzanine').checked,
      overlay: f.namedItem('overlay').checked,
      explain: f.namedItem('explain').checked,
    };
  };

  let lastStatus = '';
  const status = (text, kind = '') => {
    if (lastStatus === `${kind}|${text}`) return;
    lastStatus = `${kind}|${text}`;
    const el = $('status');
    el.textContent = text;
    el.dataset.kind = kind;
  };
  const secs = ms => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

  // ------- los parks exactos (caché), el provisional y los workers -------
  /** inputKey → la respuesta de E (el park exacto o el error del generador: los dos son siempre los mismos). */
  const cache = createLRU(cacheSize);
  /**
   * inputKey → el último error de E que no es del generador (el worker se cayó, el núcleo quedó fuera de servicio): se
   * muestra mientras sea la nave de ahora, pero no cuenta como su park (volver a esa nave lo pide de nuevo).
   */
  const failed = createLRU(8);
  /** Los parks (`layoutHash`) cuya medición se cortó porque se cayó el worker: se miden otra vez, una sola. */
  const walkFailed = createLRU(8);
  /** layoutHash → lo que se camina en ese park. */
  const walks = createLRU(Math.max(8, cacheSize >> 1));
  /** layoutHash → la primera respuesta de la circulación de ese park (`session.first`), mientras llega su informe. */
  const firsts = createLRU(8);
  /**
   * inputKey → el `layoutHash` del park del exacto de la sesión con el que `finish` no va a probar nada, dicho por el
   * núcleo antes de medirlo (`stage: 'pending'`, park-run.js): la nave más grande que lo que mide `autoLayout`.
   */
  const settled = createLRU(8);
  /**
   * Las naves (`inputKey`) cuyo `finish` ya contestó (con su park final o sin él) para el exacto de la sesión que está en
   * la caché: un exacto nuevo de esa nave lo borra (`onExact`).
   */
  const finished = createLRU(Math.max(8, cacheSize >> 1));
  /**
   * Las naves (`inputKey`) cuyo `finish` contestó sin el park final (un error del núcleo: el exacto no era de esa
   * entrada, o no lo pudo completar), con lo que dijo: su exacto se arma otra vez, una sola; si `finish` vuelve a
   * fallar, queda el exacto de la sesión y el estado lo dice.
   */
  const refused = createLRU(8);
  /** El camino de la pista que ganó en el último exacto (lo que el provisional arma sobre la nave nueva). */
  let plan = null;
  /** El exacto más nuevo que llegó (de cualquier nave): el que se muestra si la de ahora no tiene ni P. */
  let newest = null;
  /**
   * Desde qué cambio la nave es otra (una plantilla, una del sitio, un JSON): lo que llegue tarde de la de antes queda
   * en la caché, pero no se muestra encima de esta ni da el camino de la pista del provisional.
   */
  let loadRev = 0;
  /** Lo que tardaron el último exacto y la última medición en su worker (para saber si conviene cortar uno). */
  let eMs = null;
  let wMs = null;
  /** Si el worker del exacto reparte entre ayudantes (lo dice su respuesta, `fanout`): entonces se le avisa el gesto. */
  let eFanout = false;
  /** Desde qué cambio la nave es la de ahora (los cuadros de un arrastre que no la cambian tienen la misma). */
  let keySince = 0;
  /**
   * Si el park del plano sigue el dibujo («siguiendo»): desde la primera movida de un arrastre hasta que, ya suelto,
   * está en el plano el park de la nave de ahora (P, E o la caché). Otro cambio que no es el de soltar (una opción,
   * deshacer, otra nave) lo corta: lo que quede de antes es de un plano anterior.
   */
  let follow = false;
  let prov = null;
  if (core)
    void Promise.resolve(core)
      .then(api => {
        prov = createProvisional(api, { probe: !!perf.on });
        state.provisional = !!prov;
        // si el exacto ya llegó, lo que tarda P en esta nave se mide ya (fuera del cuadro)
        if (plan) wantIdleP(true);
      })
      .catch(() => {});

  const busyNow = () => (eQueue.busy ? 'layout' : wQueue.busy ? 'walk' : null);
  const onBusy = () => {
    state.busy = busyNow();
    panel.dataset.busy = state.busy ?? '';
    schedule();
  };
  // los workers con sus colas, y el aviso de otra publicación del sitio (park-queues.js); acá, lo que el aviso toca del
  // panel
  // (cada `new URL` con el nombre del archivo escrito tal cual: así lo encuentra editor-build.mjs y copia el worker)
  const {
    exact: eQueue,
    follow: fQueue,
    walk: wQueue,
  } = createParkQueues({
    store,
    worker,
    walkWorker,
    followWorker,
    exactUrl: exactWorkerUrl(),
    walkUrl: new URL('./park-walk-worker.js?v=be6a69783765', import.meta.url),
    followUrl,
    onBusy,
    onExact: (r, job) => onExact(r, job),
    onFollow: r => onFollow(r),
    onWalk: (r, job) => onWalk(r, job),
    onWalkPartial: r => onWalkPartial(r),
    show: (text, press) => {
      state.mixed = true;
      $('mixed-text').textContent = text;
      const card = $('mixed');
      card.hidden = false;
      addReload(card, press);
      schedule(true);
    },
  });
  /** El P más nuevo del worker que sigue el dibujo (no va a la caché: no es el exacto). */
  let newestP = null;

  /** Pide el exacto de la nave de ahora, si no está en la caché (con «Cómo decide» si hace falta) ni en camino. */
  const wantExact = ({ retry = false } = {}) => {
    const key = state.inputKey;
    const needExplain = !!state.options.explain;
    const hit = key ? cache.peek(key) : null;
    // un park sirve si trae la explicación cuando hace falta (un error no tiene qué explicar); un pedido en camino, si
    // la pidió
    const covers = r => !!r && (!needExplain || !r.ok || !!r.explain);
    const jobCovers = j => !!j && (!needExplain || !!j.options?.explain);
    if (!key || covers(hit)) return eQueue.drop();
    const f = eQueue.inFlight;
    if (f?.inputKey === key && jobCovers(f)) return eQueue.drop();
    eQueue.want({
      type: 'layout',
      rev: state.rev,
      inputKey: key,
      building: state.building,
      options: cleanOptions(state.options),
      ...(retry ? { retry: true } : {}),
    });
  };
  /**
   * Pide lo que se camina en el park exacto que está en el plano, si no se midió ya ni está en camino. Con la sesión
   * del paquete el worker corre `finish` sobre el exacto (`r.exact`): por eso van también la nave y las opciones.
   */
  const wantWalk = () => {
    const r = state.result;
    const h = r?.layoutHash;
    // en medio de un arrastre no se mide (lo que se camina llega ~1 s después, de una posición que ya pasó, y el worker
    // le quita núcleos a la página): al soltar
    // el park exacto de la nave de ahora, o el de la sesión antes de `finish` (que da el exacto)
    const measurable = state.shown?.exact || (r?.final === false && state.shown?.inputKey === state.inputKey);
    // el exacto de la sesión de esta nave espera a `finish` para el park final aunque lo que se camina en ese mismo
    // park ya se sepa (otras opciones que dan el mismo park: «2 líneas» en una nave que ya tenía 2): sin pedirlo, se
    // quedaba «provisional» para siempre. Una vez por nave (si `finish` contesta sin el final, no se insiste)
    const key = state.shown?.inputKey;
    const needFinal = r?.final === false && !!r.exact && !!key && !finished.has(key);
    const f = wQueue.inFlight;
    if (
      state.live ||
      !measurable ||
      !r?.ok ||
      !h ||
      (walks.has(h) && !needFinal) ||
      (f?.layoutHash === h && (!needFinal || f.inputKey === key))
    )
      return wQueue.drop();
    wQueue.want({
      type: 'walk',
      rev: state.rev,
      inputKey: state.shown.inputKey,
      layoutHash: h,
      layout: r.layout,
      // `finish` va solo sobre el exacto de la sesión (`final: false`), con las opciones con que se armó ese exacto
      // (`r.options`: con o sin «Cómo decide», que no cambia el park ni la clave pero sí el `inputHash` que compara
      // `finish`; con las de ahora lo rechazaba). Del final de `finish` (ya es el park de autoLayout, y su circulación
      // salió de `walks`) solo se mide lo que se camina: otro `finish` sobre él cuesta entero y no tiene qué completar
      ...(r.exact && r.final === false
        ? { exact: r.exact, building: state.building, options: r.options ?? cleanOptions(state.options) }
        : {}),
      ...(walkFailed.has(h) ? { retry: true } : {}),
    });
    // lo que se mide de otro park (uno de en medio, ya sin mostrar) no se espera
    if (wQueue.inFlight && wQueue.inFlight.layoutHash !== h && worthCutting(wQueue, wMs)) wQueue.preempt();
  };
  const onExact = (r, job) => {
    if (!r?.inputKey) return;
    // el worker reparte el exacto entre ayudantes (E en paralelo): desde ahí sabe del gesto (`live`)
    if (r.fanout) eFanout = true;
    if (!r.ok && !r.deterministic) {
      // no es lo que da el generador con esa nave: no queda como su park. La nave de ahora se pide otra vez (una sola:
      // si vuelve a fallar, se muestra el error hasta el próximo cambio)
      failed.set(r.inputKey, r);
      if (r.inputKey === state.inputKey && !job?.retry) wantExact({ retry: true });
      schedule(true);
      return;
    }
    failed.delete(r.inputKey);
    if (r.ok && Number.isFinite(r.ms)) eMs = r.ms;
    const old = cache.peek(r.inputKey);
    // el mismo park, con o sin «Cómo decide»: se queda con la explicación si ya la tenía. El final de esa nave (el de
    // `finish`) no lo reemplaza el exacto de la sesión, que es el de antes de medir lo que se camina: solo le da la
    // explicación que le faltaba
    const entry =
      old?.final === true && r.final === false
        ? { ...old, explain: old.explain ?? r.explain ?? null }
        : { ...r, explain: r.explain ?? old?.explain ?? null };
    cache.set(r.inputKey, entry);
    // un exacto de la sesión nuevo (el final salió de la caché o nunca llegó): lo que contestó `finish` era de la
    // entrada de antes, así que se le pide otra vez (si no, volver a esa nave la dejaba «provisional» para siempre)
    if (entry.final === false) finished.delete(r.inputKey);
    const sameNave = r.rev >= loadRev;
    if (sameNave && r.plan?.key != null) plan = r.plan;
    // lo que tarda P en esta nave, fuera del cuadro: las primeras medidas (`wantsMoreP`: la primera de una página
    // recién abierta es con el `.wasm` todavía sin optimizar: sola, dejaba a P fuera del cuadro), y con la página quieta
    // si lo medido no entra en un cuadro (`fits`, la misma cuenta que hace el cuadro: la nave cambió, puede entrar ahora)
    if (sameNave && pMode === 'adaptive' && (wantsMoreP() || (!state.live && !fits(pEst)))) wantIdleP(true);
    if (sameNave && r.ok && (!newest || r.rev > newest.rev)) newest = entry;
    if (entry.final !== false)
      perf.exactKnown({ inputKey: r.inputKey, layoutHash: entry.layoutHash, ms: r.ms, ok: r.ok });
    // «Cómo decide» se prendió con este pedido ya en camino (sin la explicación): ahora sale el que la pide
    if (state.options.explain && r.ok && !entry.explain && r.inputKey === state.inputKey && !job?.options?.explain)
      wantExact();
    // si es la nave de ahora, el cuadro lo pone (también el mismo park con la explicación que faltaba)
    schedule(true);
  };
  /** Llegó el P del worker que sigue el dibujo: queda si es de esta nave y más nuevo que el último que llegó. */
  const onFollow = r => {
    // lo que tardó en su hilo (también un P que ya no se dibuja): aparte de lo que tarda en la página (`noteFollowP`)
    if (r?.ok && r.rev >= loadRev && pMode === 'adaptive') noteFollowP(r.ms);
    if (!r?.ok || !r.layout || !(r.rev >= loadRev) || (newestP && r.rev <= newestP.rev)) return;
    newestP = { ...r, issues: r.issues ?? [], explain: null };
    schedule();
  };
  /**
   * Pide al worker que sigue el dibujo el P de la nave de ahora (en un cuadro que no la tiene: P no entró o no hay P en
   * la página), si no lo tiene ya ni está en camino.
   */
  const wantFollow = () => {
    const key = state.inputKey;
    if (!fQueue || !key || !plan || !state.options.overlay || newestP?.inputKey === key) return;
    if (fQueue.inFlight?.inputKey === key || fQueue.pending?.inputKey === key) return;
    fQueue.want({
      type: 'provisional',
      rev: state.rev,
      inputKey: key,
      building: state.building,
      options: state.options,
      plan,
    });
  };
  const onWalk = (r, job) => {
    if (!r?.layoutHash) return;
    // el worker se cayó o su núcleo quedó fuera de servicio (no es lo que mide ese park): una vez más, en otro worker
    if (!r.ok && r.fatal && !job?.retry) {
      walkFailed.set(r.layoutHash, true);
      schedule();
      return;
    }
    // con `finish`, el park final de esa nave (el de autoLayout): reemplaza al exacto en la caché y en el plano (también
    // si park3d-walk no lee su layout: entonces llega sin informe, `ok: false`)
    if (r.final?.ok && r.inputKey) {
      const old = cache.peek(r.inputKey);
      const fin = {
        ...r.final,
        type: 'layout',
        rev: r.rev,
        inputKey: r.inputKey,
        ms: old?.ms ?? r.ms,
        explain: r.final.explain ?? old?.explain ?? null,
        final: true,
      };
      cache.set(r.inputKey, fin);
      if (r.rev >= loadRev && fin.plan?.key != null) plan = fin.plan;
      if (newest?.inputKey === r.inputKey) newest = fin;
      perf.exactKnown({ inputKey: r.inputKey, layoutHash: fin.layoutHash, ms: fin.ms });
    }
    if (r.ok && Number.isFinite(r.ms)) wMs = r.ms;
    if (job?.exact && r.inputKey) finished.set(r.inputKey, true);
    // `finish` contestó sin el park final (un error que no es del worker): el exacto de la caché no le sirve
    const unfinished = !!job?.exact && !!r.inputKey && !r.ok && !r.final?.ok;
    if (unfinished) {
      const first = !refused.has(r.inputKey);
      refused.set(r.inputKey, r.error ?? 'finish no dio el park final');
      // la primera vez, ese exacto se arma otra vez (el nuevo vuelve a pedir `finish`: `onExact`); si no era de esta
      // entrada, el nuevo sí. La segunda, no se insiste: queda el de la sesión y el estado lo dice
      if (first && cache.peek(r.inputKey)?.exact === job.exact) {
        cache.delete(r.inputKey);
        if (r.inputKey === state.inputKey) wantExact();
      }
    } else if (r.final?.ok && r.inputKey) refused.delete(r.inputKey);
    // (lo que `measure` ya mostró de ese park, su circulación, no lo pisa el error de `finish`)
    if (!(unfinished && walks.peek(r.layoutHash)?.ok)) walks.set(r.layoutHash, r);
    if (state.result?.layoutHash === r.layoutHash) attachWalk();
    schedule(true);
  };
  /**
   * Lo que se camina en el park del exacto de la sesión, antes de que termine `finish` (park-run.js, `runWalk`): es
   * `walkabilityReport` de ese park, así que queda como lo que se camina en él (si `finish` da otro park, ese trae lo
   * suyo; si da el mismo, lo mismo).
   */
  const onWalkPartial = r => {
    // (sin tocar `wMs`: lo que tarda W entero es lo que dice si conviene cortar el pedido en curso)
    if (!r?.ok || !r.layoutHash || walks.has(r.layoutHash)) return;
    // la primera respuesta (`stage: 'first'`): no es lo que se camina en el park (no va a `walks`: el park sigue sin
    // medir), es lo que se sabe de sus lugares mientras tanto
    if (r.stage === 'first') {
      if (!r.first) return;
      firsts.set(r.layoutHash, r);
      schedule();
      return;
    }
    // lo que `finish` va a probar, dicho antes de medir (`stage: 'pending'`: una nave más grande que lo que mide
    // `autoLayout`): nada. Tampoco es lo que se camina en el park; es lo que deja sacarle la marca ya (`mayChange`)
    if (r.stage === 'pending') {
      if (!r.inputKey || !r.pending || r.pending.exit || r.pending.down) return;
      settled.set(r.inputKey, r.layoutHash);
      schedule(true);
      return;
    }
    walks.set(r.layoutHash, r);
    if (state.result?.layoutHash === r.layoutHash) attachWalk();
    schedule(true);
  };
  /**
   * Si el park del plano es el exacto de la sesión de la nave de ahora (antes de `finish`) y ya se sabe lo que se camina
   * en él: entonces el panel lo muestra con sus avisos y su circulación, sin esperar al final.
   */
  const sessionWalked = () =>
    state.result?.final === false &&
    !state.shown?.guess &&
    state.shown?.inputKey === state.inputKey &&
    !!state.walk?.ok &&
    state.walk.layoutHash === state.result.layoutHash &&
    !isStale();
  /**
   * La primera respuesta de la circulación del park de la sesión que está en el plano (el de la nave de ahora, antes
   * de `finish`), mientras no llega lo que se camina en él: `{ first, ms }`, o `null` (no llegó, el paquete no la da,
   * o ya está el informe, que la reemplaza).
   */
  const sessionFirst = () => {
    const r = state.result;
    const sh = state.shown;
    if (r?.final !== false || !sh || sh.guess || sh.inputKey !== state.inputKey || isStale()) return null;
    if (state.walk?.layoutHash === r.layoutHash) return null;
    return firsts.peek(r.layoutHash) ?? null;
  };
  /**
   * Lo que `finish` va a probar con el park de la sesión que está en el plano, ya medido (`pending` de la parte de
   * `measure`: una salida propuesta más, el gym en planta baja), mientras no contesta: `{ exit, down }`, o `null` si no
   * va a probar nada (o el paquete no lo dice, o `finish` ya contestó que no lo completa). Cada pasada es otra medición
   * entera y puede dejar otro park: hasta entonces el park se ve «sin confirmar» y el estado dice qué se está probando.
   */
  const finishPending = () => {
    const p = sessionWalked() && !refused.has(state.inputKey) ? state.walk.pending : null;
    return p && (p.exit || p.down) ? p : null;
  };
  /**
   * Si el park del plano es el exacto de la sesión de la nave de ahora (antes de `finish`) y todavía no se puede
   * descartar que `finish` deje otro. Lo es **desde que llega**: lo que `finish` va a probar se sabe recién al medir lo
   * que se camina en él (`pending`), y hasta entonces no se puede descartar (antes, de que llegaba a que contestaba
   * `measure` —0,8–2,0 s— el park se veía como el de ahora: segunda revisión de rt4-walk-speed, hallazgo 4). Ya
   * medido, mientras `finish` prueba algo (`finishPending`) o si el paquete no dice qué va a probar. Deja de serlo
   * cuando la medición dice que no va a probar nada, cuando `finish` contesta (el park ya es el final) o cuando
   * contestó que no lo completa. Y antes de medir, si el núcleo ya sabe que `finish` no prueba nada (`settled`: la
   * nave más grande que lo que mide `autoLayout`, donde la medición tarda 6–13 s y no decide nada).
   */
  const mayChange = () => {
    const sh = state.shown;
    if (state.result?.final !== false || !sh || sh.guess || sh.inputKey !== state.inputKey || isStale()) return false;
    if (refused.has(state.inputKey)) return false;
    // `finish` ya contestó para esta nave y dejó este mismo park (lo que se camina en él es lo de su respuesta, que no
    // trae `pending`): el final está en la caché y entra en el cuadro que sigue. Sin esto, lo que se dibuja entre que
    // llega esa respuesta y ese cuadro (el panel, con la página quieta) volvía a marcarlo
    const w = state.walk;
    if (w?.final?.ok && w.inputKey === state.inputKey) return false;
    // el núcleo ya dijo, antes de medir, que `finish` no prueba nada con este park (`stage: 'pending'`)
    if (settled.peek(state.inputKey) === state.result.layoutHash) return false;
    if (!sessionWalked()) return true;
    const p = state.walk.pending;
    return !p || !!(p.exit || p.down);
  };
  /** Lo que se camina en el park del plano, si ya se midió (el mismo `layoutHash`). */
  const attachWalk = () => {
    const h = state.result?.layoutHash;
    const w = h ? (walks.peek(h) ?? null) : null;
    if (w === state.walk) return;
    state.walk = w;
    panelsDirty = true;
    if (w && state.shown) shownWalk = true;
  };
  let shownWalk = false;

  // ------- lo que se dibuja en cada cuadro -------
  let rafId = 0;
  let panelsDirty = true;
  let idleId = 0;
  // la tecla apretada: desde que una tecla repite sola (un `keydown` con `repeat`: deshacer, rehacer o una flecha
  // que no se sueltan) hasta `HOLD_GAP_MS` después de soltar una tecla sin que baje otra (soltar «z» y apretar «y»
  // enseguida es la misma racha), hasta que la ventana pierde el foco o hasta `HOLD_LAPSE_MS` sin otra tecla. Es un
  // gesto, como un arrastre: mientras dura el panel no se rearma (cada repetición trae otro park, y rearmarlo en cada
  // una era ×1,7 de script en toda la racha), y cuando termina, el primer cuadro lo rearma.
  // `heldBehind`: en este gesto la lista ya quedó atrás del plano alguna vez (desde ahí va atenuada y con su leyenda
  // hasta el final, también en un cuadro que vuelve a la nave de la lista: un solo estado para toda la racha)
  let holding = false;
  let heldBehind = false;
  let holdTimer = 0;
  const endHold = () => {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = 0;
    if (!holding) return;
    holding = false;
    heldBehind = false;
    // lo que el gesto dejó sin rearmar: la lista de otra nave, o lo que llegó para la misma (lo que se camina)
    if (!disposed && panelsDirty) schedule();
  };
  /** La racha termina en `ms` si antes no baja otra tecla. */
  const holdFor = ms => {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = setTimeout(endHold, ms);
  };
  /** @param {KeyboardEvent} e */
  const onKeyDown = e => {
    // (un modificador apretado también repite en Linux y en Windows: no es una racha de ediciones)
    if (MODIFIERS.has(e.key)) return;
    // empieza con la primera repetición; la sigue cualquier tecla que baja antes de que termine
    if (e.repeat) holding = true;
    if (holding) holdFor(HOLD_LAPSE_MS);
  };
  const onKeyUp = () => {
    if (holding) holdFor(HOLD_GAP_MS);
  };
  const keys = typeof window === 'undefined' ? null : window;
  keys?.addEventListener('keydown', onKeyDown, true);
  keys?.addEventListener('keyup', onKeyUp, true);
  keys?.addEventListener('blur', endHold);
  /** Pide un cuadro (y, con `panels`, que el panel se rearme cuando la página esté quieta). */
  const schedule = (panels = false) => {
    if (panels) panelsDirty = true;
    if (!rafId) rafId = frame(onFrame) || 1;
  };
  /**
   * Lo que tardó el último P (`ms`) y el cuadro en que se dibujó (`at`). En medio de un gesto, P va solo en un cuadro al
   * que le queda ese tiempo (`fitsP`): si no, se dibuja el de antes y se prueba en el que sigue. Un P más largo que un
   * cuadro no traba el arrastre (tampoco uno de cada dos o tres cuadros). Sin gesto (un clic, una opción) va igual: es un
   * cuadro, el del cambio, y así se vuelve a medir.
   */
  let pCost = { ms: 0, at: -Infinity };
  /**
   * Lo que dura un cuadro de la pantalla: de todos los cuadros seguidos (no de una pausa de más de 100 ms), cada uno
   * acotado entre 240 Hz y 60 Hz. Un cuadro lento (el de un P largo, el de otra tarea) cuenta como uno de 60 Hz: no
   * agranda el presupuesto más que eso (si no, un P lento se haría lugar solo). Con `hz` (`?perf=1&hz=120`), el de esa
   * pantalla (8,33 ms a 120 Hz) aunque el rAF vaya a otro paso (sin pantalla, Chromium da 60 Hz): así el banco mide lo
   * que P puede tardar en un ProMotion.
   */
  let interval = 1000 / (hz > 0 ? hz : 60);
  /** Lo mismo, de la pantalla de verdad también con `hz` (para ver si un cuadro se pasó: `pOverruns`). */
  let vsync = 1000 / 60;
  let lastTs = 0;
  /** Lo que hace la página en el cuadro además del P (el plano, el park, el estado), hasta medirlo (`pageMs`). */
  const PAGE_MS = 3;
  /** Cuánto se sigue viendo como el de ahora un P de un cuadro anterior mientras los cuadros no tienen lugar para otro. */
  const P_GRACE_MS = 50;
  /** ¿Entra un P en lo que le queda al cuadro que empezó en `frameAt`? (`?p=1`, lo de antes: con los 3 ms fijos) */
  const fitsP = frameAt => pCost.ms <= interval - (performance.now() - frameAt) - PAGE_MS;
  /**
   * Lo que le cuesta a la página un cuadro que dibuja un park nuevo después de armarlo (o de elegirlo): de ahí hasta
   * que el cuadro termina de pintar (un mensaje que se manda desde el rAF llega después del estilo, el layout y la
   * pintura de ese cuadro: lo que cuesta el park nuevo en el plano, que no corre en el rAF). Los últimos 7 cuadros con un
   * park nuevo, de P o de otro (el del worker que sigue el dibujo, el exacto): dibujar uno cuesta lo mismo. Hasta tener
   * tres, `PAGE_MS` (en Chromium de acá cuesta más: docs/TIEMPO-REAL.md, «rt2-p-fast»).
   */
  const pageAfter = [];
  const pageMs = () => (pageAfter.length >= 3 ? median(pageAfter) : PAGE_MS);
  /** Los cuadros con un park nuevo que esperan su fin (el mensaje de `frameEnd`). */
  const frameEnds = [];
  const frameEnd = typeof MessageChannel === 'function' ? new MessageChannel() : null;
  if (frameEnd)
    frameEnd.port1.onmessage = () => {
      const f = frameEnds.shift();
      if (!f || disposed) return;
      const t = performance.now();
      remember(pageAfter, t - f.after, 7);
      state.pageMs = pageMs();
    };
  /**
   * Los cuadros con P en el cuadro de una movida que se pasaron (`pOverruns`, los del gesto: de que empezó uno a que
   * empezó el siguiente, más de 1,5 veces lo que dura un cuadro de la pantalla: el contorno perdió un cuadro; con el
   * reloj de la página, no con el del rAF, que en un cuadro atrasado es el de cuando debía empezar) y cuándo empezó el
   * último (`pFrameAt`: después de él se pide el cuadro siguiente, para medirlo aunque no haya otra movida). Con
   * `P_OVERRUNS` entre los últimos `P_WINDOW` cuadros con P, P va solo en el worker que sigue el dibujo por un rato
   * (`pPausedUntil`, abajo; el freno de los parks que siguen el dibujo, `parkRoom`, no alcanza: P va en el cuadro de
   * cada movida). Uno solo puede ser la máquina.
   */
  let pOverruns = 0;
  let pFrameAt = -1;
  /**
   * Con `adaptive`: lo que tarda P en la nave de ahora en el hilo de la página (ms), o null si todavía no se midió
   * (otra nave, la primera vez). Es el cuartil de arriba de los últimos `P_SAMPLES` P de esta nave que armó la página
   * (`pSamples`): los de un cuadro y los de la página quieta. Un P lento de cada siete (el colector, otra pestaña) no
   * lo saca del cuadro; con menos de cuatro muestras es la más lenta. Un P que no dio park (sin pista que entre, un
   * error) cuenta solo si tardó más que eso: el cuadro lo pagó, pero uno que falla rápido no dice lo que tarda armar.
   * (Antes subía de golpe con cada P lento y bajaba de a poco, y en medio de un gesto no se volvía a medir: un P lento
   * al empezar lo dejaba fuera del cuadro por el resto del gesto. docs/TIEMPO-REAL.md, «rt4-page».)
   */
  let pEst = null;
  const pSamples = [];
  const noteP = (ms, good = true) => {
    if (!Number.isFinite(ms) || !(good || pEst == null || ms > pEst)) return;
    remember(pSamples, ms, P_SAMPLES);
    pEst = upperQuartile(pSamples);
    state.pEst = pEst;
  };
  /**
   * Lo que tarda P en el worker que sigue el dibujo (`pFollowEst`: el cuartil de arriba de sus últimos `P_SAMPLES`, con
   * `P_MIN` o más). Es el mismo P en otro hilo, que puede ser más lento o más rápido que el de la página (otro núcleo,
   * su `.wasm` en otro punto de optimización): NO es una muestra de `pEst` (si lo fuera, con un worker un poco más
   * lento P salía del cuadro en una pausa del freno y no volvía, y con uno más rápido entraba en cuadros en que no
   * entra; docs/TIEMPO-REAL.md, «rt4-page», la ronda de arreglos). Sirve de indicio: si la página dice que P no entra
   * y el worker dice que sí, lo medido en la página puede ser de otro momento (el `.wasm` frío, una nave que cambió
   * en el gesto) y la página lo prueba en un cuadro (`pTrial`).
   */
  let pFollowEst = null;
  const followSamples = [];
  const noteFollowP = ms => {
    if (!Number.isFinite(ms)) return;
    remember(followSamples, ms, P_SAMPLES);
    pFollowEst = followSamples.length >= P_MIN ? upperQuartile(followSamples) : null;
    state.pFollowEst = pFollowEst;
  };
  /**
   * Lo que el cuadro de una movida ya lleva cuando la página decide si P va en él (los últimos 7): con eso la cuenta
   * de si P entra es la misma dentro y fuera de un cuadro (`fits`). Hasta tener tres, nada.
   */
  const pageBefore = [];
  const preMs = () => (pageBefore.length >= 3 ? median(pageBefore) : 0);
  /**
   * ¿Entra en un cuadro un P que tarda `ms`? La única cuenta, para el cuadro y para lo que se decide fuera de él: lo
   * que tarda, más lo que la página tardó en dibujar los últimos parks nuevos (`pageMs`), contra lo que dura el cuadro
   * menos lo que ya lleva (`spent`: en un cuadro, desde que empezó; fuera de uno, lo que suele llevar, `preMs`).
   */
  const fits = (ms, spent = preMs()) => ms != null && ms + pageMs() <= interval - spent;
  /** ¿Tarda más de `P_FAR` veces lo que entra? Lejos de entrar: en un gesto no se prueba. */
  const far = (ms, spent = preMs()) => ms != null && ms > P_FAR * (interval - spent - pageMs());
  /**
   * ¿Hace falta otra medida de P con la página quieta? Hasta `P_MIN`; con dos, si la más rápida no entra en un cuadro
   * ya no (el cuartil de arriba no va a entrar: en la plantilla más grande son dos P de ≈ 76 ms y no cuatro).
   */
  const wantsMoreP = () => pSamples.length < P_MIN && !(pSamples.length >= 2 && !fits(Math.min(...pSamples)));
  /**
   * P en el cuadro, en pausa hasta ese cuadro del gesto (`frameNo`): con `P_OVERRUNS` cuadros que se pasaron entre los
   * últimos `P_WINDOW` con P, P va solo en el worker que sigue el dibujo durante `pPause` cuadros y después vuelve a
   * probar; cada pausa del mismo gesto dura el doble que la anterior (una nave en que P entra justo no pierde más que
   * unos pocos cuadros por gesto) y el gesto siguiente empieza de cero.
   */
  let frameNo = 0;
  let pPausedUntil = 0;
  let pPause = P_PAUSE;
  const pRecent = [];
  /**
   * La prueba: en un gesto, con un `pEst` que no entra por poco (no más de `P_FAR` veces lo que entra) y un
   * `pFollowEst` que sí, P va en un cuadro para medirlo en la página (`pTrial`: el cuadro de ahora es una prueba). Si lo
   * que tardó entra, las muestras de antes eran de otro momento: se tiran y P sigue en el cuadro con las nuevas. Si no,
   * es un P que no entró en su cuadro, como cualquier otro (`pRetryAt`). Con un `pEst` lejos de entrar no hay prueba en
   * el gesto: se vuelve a medir con la página quieta, después de soltar.
   */
  let pTrial = false;
  /**
   * La cota de lo que cuesta en un gesto un P que no entra. Un P armado en el cuadro de una movida que tardó más de lo
   * que entraba (`fits` con lo que tardó: ese cuadro llega tarde) deja a P fuera del cuadro de las `pRetryGap` movidas
   * siguientes (`P_RETRY`; el doble cada vez que vuelve a no entrar; son las movidas de esta nave, las de este gesto y
   * las de los que sigan, no sus cuadros, que con las respuestas de los workers son más: `liveNo`). Si tardó más de `P_FAR` veces lo que entraba, además, por lo que queda del gesto
   * (`pGaveUp`). Donde P no entra, armarlo en el cuadro cuesta así a lo sumo un P tarde cada `P_RETRY` movidas y nunca
   * dos seguidos; antes eran dos o tres seguidos al empezar cada gesto (lo medido con la página quieta decía que
   * entraba) y cuatro pruebas en 300 movidas. Un cuadro que se pasa con un P que por lo que tardó sí entraba (un tirón
   * de la máquina) es del freno de arriba (`pPausedUntil`). docs/TIEMPO-REAL.md, «rt4-page», «Lo que cuesta P donde
   * no entra».
   */
  let liveNo = 0;
  let pRetryAt = 0;
  let pRetryGap = P_RETRY;
  let pGaveUp = false;
  /**
   * ¿Entra P, por lo que tarda en esta nave en la página, en lo que le queda al cuadro que empezó en `frameAt`
   * (`fits`)? En un gesto en que se viene pasando de un cuadro, no hasta que termine la pausa. Y si no entra, ¿toca
   * probarlo (`pTrial`)?
   */
  const fitsEst = frameAt => {
    if (pEst == null || (state.live && frameNo < pPausedUntil)) return false;
    const spent = performance.now() - frameAt;
    if (state.live) remember(pageBefore, spent, 7);
    // un P que no entró en su cuadro hace poco (o, en este gesto, que quedó lejos de entrar): todavía no
    if (state.live && (pGaveUp || liveNo < pRetryAt)) return false;
    if (fits(pEst, spent)) return true;
    pTrial = state.live && !far(pEst, spent) && fits(pFollowEst, spent);
    return pTrial;
  };
  /** Si P va en el cuadro de este cambio. */
  const pInFrame = frameAt => (pMode === 'always' ? !state.live || fitsP(frameAt) : fitsEst(frameAt));
  /** El P de después del cuadro (con `adaptive`), si hay uno pedido, y si alguno de los que lo pidieron era para medir. */
  let pIdleId = 0;
  let pIdleMeasure = false;
  /**
   * Arma P en la página y dice lo que tardó: lo que midió `prov.run` o, si no dio nada (sin pista que entre), lo que
   * tardó la llamada. `good`: dio un park.
   */
  const runP = () => {
    const t0 = performance.now();
    const p = prov.run(state.building, state.options, plan);
    return { p, ms: Number.isFinite(p?.ms) ? p.ms : performance.now() - t0, good: !!p && p.ok !== false };
  };
  /**
   * P fuera del cuadro, con la página quieta (`idle`): para medir lo que tarda en esta nave (`measure`: aunque el plano
   * ya tenga el park de ahora) y, si el plano todavía no tiene un park de la nave de ahora, para dibujarlo en el cuadro
   * siguiente (sin el worker que sigue el dibujo, que lo arma fuera del hilo de la página). En medio de un arrastre solo
   * mide (una vez por nave): no se arma P por cada movida fuera del cuadro. Hay un solo rato quieto pedido a la vez: si
   * el que estaba pedido no era para medir y llega uno que sí (el del exacto, al soltar), mide.
   */
  const wantIdleP = (measure = false) => {
    if (pMode !== 'adaptive' || !prov || !plan) return;
    if (measure) pIdleMeasure = true;
    if (pIdleId) return;
    pIdleId =
      idle(() => {
        pIdleId = 0;
        const measuring = pIdleMeasure;
        pIdleMeasure = false;
        if (disposed || !prov || !plan || !state.options.overlay || !state.inputKey) return;
        const key = state.inputKey;
        const shownNow = state.shown?.inputKey === key && (state.shown.exact || state.shown.tier === 'P');
        const draw = !fQueue && !shownNow && !state.live && !cache.peek(key);
        if (!draw && !(measuring || pEst == null)) return;
        if (state.live && pEst != null) return;
        const rev = state.rev;
        const { p, ms, good } = runP();
        // una medida con la página quieta que entra en un cuadro cuando lo medido no entraba: lo de antes era de otro
        // momento (como en la prueba de un cuadro, `pTrial`) y se mide de nuevo desde acá
        if (good && !state.live && pEst != null && !fits(pEst) && fits(ms)) pSamples.length = 0;
        noteP(ms, good);
        // las primeras medidas de la nave, de a una por rato quieto
        if (good && !state.live && wantsMoreP()) wantIdleP(true);
        // lo que llegó mientras tanto (el exacto de esta nave) va antes
        if (draw && p && state.inputKey === key && state.rev === rev && !cache.peek(key)) {
          show(p, { rev, tier: 'P', exact: false, inputKey: key, guess: true });
          schedule();
        }
      }) || 1;
  };
  /**
   * Si el park del plano es de un plano anterior (otra nave u otras opciones): se dibuja más tenue y el estado lo dice.
   * Sale de la clave, no solo de la marca: un park de otra nave nunca pasa por el de ahora. La excepción es un P de hace
   * unos cuadros mientras no entra otro en el cuadro (ya se ve como provisional: marcarlo lo haría titilar).
   */
  const isStale = () => {
    const sh = state.shown;
    if (!sh) return false;
    if (sh.stale || sh.tier === 'stale') return true;
    return sh.inputKey !== state.inputKey && sh.tier !== 'P';
  };
  /**
   * Cómo se ve el park del plano: `follow` («siguiendo»: en medio de un arrastre, el que sea, y al soltar, uno de una
   * posición de ese arrastre mientras no llega el de la final), `stale` (de un plano anterior que no se sigue: más
   * tenue), `unconfirmed` (el P de la nave de ahora, del worker que sigue el dibujo o de la página, hasta que llega su
   * exacto: más tenue que el de ahora y con el trazo cortado, porque a veces el exacto es otro park; y el de la sesión
   * desde que llega, mientras no se pueda descartar que `finish` deje otro, `mayChange`), `current` (el de la nave de
   * ahora: el exacto, o el de la sesión una vez que se sabe que `finish` no va a probar nada) o `none` (sin park).
   */
  const lookOf = () => {
    const sh = state.shown;
    if (!sh) return 'none';
    const mine = sh.inputKey === state.inputKey && !isStale();
    if (follow && (state.live || !mine)) return 'follow';
    if (!mine && isStale()) return 'stale';
    return sh.guess || mayChange() ? 'unconfirmed' : 'current';
  };
  const show = (result, shown) => {
    const before = state.result;
    state.result = result;
    state.shown = shown;
    if (before !== result || shown.tier === 'P') panelsDirty = true;
    attachWalk();
  };
  let disposed = false;
  /**
   * Lo que un park nuevo le agrega a su cuadro en un arrastre (`parkCost`) y cuándo empezó el último. Se mide de su rAF
   * al siguiente (también lo que tarda en pintarse y rasterizarse, que no corre en el hilo de la página), contra lo que
   * va de un rAF al siguiente sin park nuevo en el medio: la mediana de los últimos cuadros con park menos la de los
   * últimos sin park. Así un cuadro que se perdió por otra cosa (la máquina, un mensaje, el GC) no frena, y con la página
   * a 30 cuadros por segundo un park que entra en el cuadro tampoco: frena solo lo que cuesta dibujarlo. En un arrastre,
   * un park nuevo que sigue el dibujo (el exacto de una posición de en medio, el P del worker) va si desde el último
   * pasaron `PARK_SHARE` veces eso (`parkRoom`). Como el rAF va de a cuadros enteros, un park que no entra en el suyo le
   * hace perder uno (o más) al contorno, y el próximo espera cinco veces lo que costó: a lo sumo un cuadro perdido de
   * cada cinco y el contorno sigue al puntero. Con un park que se dibuja dentro del cuadro, en cada cuadro.
   */
  let parkCost = 0;
  let lastParkAt = -Infinity;
  let drawnResult = null;
  let drewAt = 0;
  /** De su rAF al siguiente: los últimos cuadros que dibujaron un park nuevo en un arrastre y los últimos sin. */
  const gapsAfterPark = [];
  const gapsQuiet = [];
  const remember = (list, v, n) => {
    list.push(v);
    if (list.length > n) list.shift();
  };
  const median = list => [...list].sort((a, b) => a - b)[list.length >> 1];
  const parkRoom = at => at - lastParkAt >= PARK_SHARE * parkCost;
  /** El park y el aspecto que la sonda de `?perf=1` ya contó como dibujados. */
  let seen = { result: null, look: 'none' };
  const onFrame = ts => {
    rafId = 0;
    // un cuadro pedido antes de `dispose` (el panel ya no está)
    if (disposed) return;
    const startAt = performance.now();
    const prevTs = lastTs;
    const gap = typeof ts === 'number' && prevTs && ts > prevTs ? ts - prevTs : null;
    if (gap != null && gap <= 100) {
      vsync = vsync * 0.8 + Math.min(Math.max(gap, 1000 / 240), 1000 / 60) * 0.2;
      if (!(hz > 0)) interval = vsync;
    }
    if (typeof ts === 'number') lastTs = ts;
    // si el cuadro anterior dibujó un park nuevo en un arrastre, lo que duró; si no, lo que dura un cuadro acá sin park
    if (gap != null && drewAt && drewAt === prevTs && gap < 250) remember(gapsAfterPark, gap, 5);
    else if (gap != null && gap <= 100) remember(gapsQuiet, gap, 9);
    if (gapsAfterPark.length)
      parkCost = Math.max(0, median(gapsAfterPark) - (gapsQuiet.length ? median(gapsQuiet) : 1000 / 60));
    frameNo += 1;
    // el cuadro anterior armó P en el cuadro de una movida: si se pasó, cuenta (`pOverruns`), y con `P_OVERRUNS` entre
    // los últimos `P_WINDOW`, P sale del cuadro por un rato (cada vez el doble, en el mismo gesto)
    if (pFrameAt >= 0 && state.live) {
      const over = startAt - pFrameAt > 1.5 * vsync;
      remember(pRecent, over ? 1 : 0, P_WINDOW);
      if (over) {
        pOverruns += 1;
        state.pOverruns = pOverruns;
        if (pRecent.reduce((a, b) => a + b, 0) >= P_OVERRUNS) {
          pPausedUntil = frameNo + pPause;
          pPause *= 2;
          pRecent.length = 0;
        }
      }
    }
    pFrameAt = -1;
    drewAt = 0;
    const frameAt = typeof ts === 'number' ? ts : performance.now();
    const rev = state.rev;
    const key = state.inputKey;
    let tier = null;
    let pMs = null;
    let pProbe = null;
    // P está prendido pero este cuadro no tiene lugar para él
    let waitingP = false;
    // este cuadro armó P (haya dado un park o no)
    let ranP = false;
    pTrial = false;
    if (!state.building) {
      // todavía sin nave
    } else if (!key) {
      if (state.result?.error !== NO_OUTLINE)
        show(
          { ok: false, error: NO_OUTLINE, ms: 0, layoutHash: null },
          { rev, tier: 'cache', exact: true, inputKey: null },
        );
      tier = 'cache';
    } else if (
      state.shown?.inputKey === key &&
      state.shown.exact &&
      // el mismo de la caché (o uno que ya salió de ella): si cambió (el final de `finish`), se pone el nuevo
      [undefined, state.result].includes(cache.peek(key))
    ) {
      if (state.shown.stale) state.shown = { ...state.shown, stale: false };
      tier = 'cache';
    } else {
      const hit = cache.get(key);
      const fail = hit ? null : failed.peek(key);
      if (hit?.final === false) {
        // el exacto de la sesión, antes de medir lo que se camina (el de autoLayout lo da `finish`): provisional
        if (state.result !== hit) show(hit, { rev, tier: 'P', exact: false, inputKey: key });
        tier = 'P';
      } else if (hit) {
        show(hit, { rev, tier: 'cache', exact: true, inputKey: key });
        tier = 'cache';
      } else if (fail && !eQueue.busy) {
        // el worker falló con esta nave y no hay otro pedido en camino: el error, como lo de ahora (no es su park)
        if (state.result !== fail) show(fail, { rev, tier: 'E', exact: true, inputKey: key });
        tier = 'cache';
      } else if (state.shown?.inputKey === key && state.shown.tier === 'P') {
        tier = 'P'; // la misma nave que el P de antes (el aviso de soltar): ya está
      } else if (prov && plan && state.options.overlay && pInFrame(frameAt)) {
        const trial = pTrial;
        const spent = performance.now() - frameAt;
        const { p, ms, good } = runP();
        ranP = true;
        pMs = p?.ms ?? null;
        pProbe = p?.probe ?? null;
        if (pMs != null) pCost = { ms: pMs, at: frameAt };
        if (trial) state.pTrials += 1;
        if (state.live && pMode === 'adaptive') {
          if (!fits(ms, spent) || (trial && !good)) {
            // no entró en su cuadro (`pRetryAt`): fuera del cuadro de las movidas que siguen, cada vez por el doble, y
            // si quedó lejos de entrar, de lo que queda del gesto
            state.pLate += 1;
            pRetryAt = liveNo + pRetryGap;
            pRetryGap *= 2;
            if (far(ms, spent)) pGaveUp = true;
          } else {
            // entró; si era una prueba, lo medido antes era de otro momento
            if (trial) pSamples.length = 0;
            pRetryGap = P_RETRY;
          }
        }
        // (un P que no dio park también gastó su parte del cuadro: `noteP` lo cuenta si tardó más que lo medido)
        noteP(ms, good);
        if (p) {
          show(p, { rev, tier: 'P', exact: false, inputKey: key, guess: true });
          tier = 'P';
        } else tier = 'stale';
      } else {
        waitingP = !!(prov && plan && state.options.overlay);
        tier = 'stale';
        // sin lugar en el cuadro: sin gesto, P después del cuadro; la primera vez en esta nave, para medirlo
        if (waitingP && pMode === 'adaptive' && (!state.live || pEst == null)) wantIdleP();
      }
      if (tier === 'stale') {
        // el de antes, o el más nuevo que terminó mientras tanto: un exacto de una posición de en medio o el P del
        // worker que sigue el dibujo (de otra nave: también de otro plano). En un arrastre, un park nuevo de otra
        // posición va solo si al cuadro le queda lugar para dibujarlo (`parkRoom`): el contorno no se traba
        const fp = newestP && (follow || newestP.inputKey === key) ? newestP : null;
        const pick = fp && (!newest || fp.rev > newest.rev) ? fp : newest;
        const mine = !!pick && pick.inputKey === key;
        if (
          pick &&
          (!state.shown || pick.rev > state.shown.rev) &&
          pick !== state.result &&
          (!state.live || parkRoom(frameAt))
        ) {
          if (mine) {
            show(pick, { rev: pick.rev, tier: 'P', exact: false, inputKey: key, guess: pick === fp });
            tier = 'P';
          } else show(pick, { rev: pick.rev, tier: 'stale', exact: false, stale: true, inputKey: pick.inputKey });
        }
        // (un P de hace unos cuadros, mientras no entra otro en el cuadro, no se marca: se vería titilar)
        else if (
          state.shown &&
          !state.shown.stale &&
          state.shown.inputKey !== key &&
          !(waitingP && state.shown.tier === 'P' && frameAt - pCost.at <= P_GRACE_MS)
        )
          state.shown = { ...state.shown, stale: true };
      }
    }
    // lo que hace la página de acá al fin del cuadro (`pageAfter`): después de P, o de elegir el park sin P
    const afterAt = performance.now();
    // ya suelto, el park de la nave de ahora llegó al plano: deja de seguir
    if (follow && !state.live && key && state.shown?.inputKey === key && !isStale()) follow = false;
    // sin un park de la nave de ahora en el plano: su P, al worker que sigue el dibujo
    if (key && state.shown?.inputKey !== key) wantFollow();
    drawLayer();
    markPanel();
    // (el mismo park con otra respuesta, su exacto que confirma el P, no se vuelve a dibujar: no cuenta)
    if (!samePark(state.result, drawnResult)) {
      lastParkAt = frameAt;
      // lo que dura el cuadro con un park nuevo se sabe en el rAF siguiente (`parkRoom`)
      drewAt = state.live && typeof ts === 'number' ? ts : 0;
      // y lo que le costó a la página, cuando termine de pintarlo (`pageAfter`; si fue P en el cuadro de una movida, si
      // se pasó del cuadro)
      if (frameEnd && state.result?.ok) {
        frameEnds.push({ after: afterAt });
        frameEnd.port2.postMessage(0);
      }
    }
    // P en el cuadro de una movida (también uno que no dio park: gastó lo suyo): el cuadro siguiente dice si este se
    // pasó (aunque no llegue otra movida)
    if (ranP && state.live) {
      pFrameAt = startAt;
      schedule();
    }
    drawnResult = state.result;
    if (tier)
      perf.drawn({
        rev,
        tier,
        pMs,
        layoutHash: tier === 'P' ? state.result?.layoutHash : null,
        probe: pProbe,
        marks: perf.on ? { start: startAt, after: afterAt, end: performance.now() } : null,
      });
    if (key && state.shown?.inputKey === key && state.result?.final === false) {
      wantWalk();
      // lo que se camina en el exacto de la sesión, antes de `finish`: ya es lo de ahora en el panel
      if (shownWalk && sessionWalked()) {
        perf.walkShown({ rev, inputKey: key, since: keySince, ms: state.walk.ms });
        shownWalk = false;
      }
    }
    // la sonda de ?perf=1 (la misma regla que editor-park-check): un park que no es el exacto de la nave de ahora tiene
    // que ser P o verse más tenue (la capa `park-stale` o `park-following`, lo que se pinta)
    if (perf.on) {
      const sh = state.shown;
      const current = !!(sh?.exact && sh.inputKey === key);
      const cls = layerOf()?.classList;
      const dimmed = !!(cls?.contains('park-stale') || cls?.contains('park-following'));
      // y el park de la sesión que `finish` cambia por otro (una salida propuesta, el gym abajo): en el cuadro de antes
      // tenía que verse «sin confirmar» (`finishPending`: el núcleo dijo que `finish` iba a probar algo). Si se veía
      // como el de ahora, el cambio no venía anunciado: cuenta como un park sin marcar
      const was = seen.result;
      const now = state.result;
      const swapped = !!(
        was &&
        now &&
        now !== was &&
        was.final === false &&
        now.final === true &&
        was.inputKey === key &&
        now.inputKey === key &&
        was.layoutHash !== now.layoutHash &&
        seen.look === 'current'
      );
      perf.frameState?.({ unmarked: swapped || !!(key && sh && !current && sh.tier !== 'P' && !dimmed) });
      // (el cuadro que sigue lo vuelve a mirar: el aviso es de este cambio, no del park que queda)
      if (swapped) schedule();
      // lo que ve quien dibuja: cada park nuevo en el plano (y cada cambio de aspecto), de qué cambio es y si es el de
      // la nave de ahora (`current`) y el exacto (`exact`)
      const look = lookOf();
      if (state.result !== seen.result || look !== seen.look) {
        perf.parkDrawn?.({
          rev: sh?.rev ?? null,
          current: !!(key && sh?.inputKey === key && !isStale()),
          exact: !!sh?.exact,
          look,
          changed: state.result !== seen.result,
          layoutHash: state.result?.layoutHash ?? null,
          inputKey: sh?.inputKey ?? null,
        });
        seen = { result: state.result, look };
      }
    }
    if (state.shown?.exact && state.shown.inputKey === key && key) {
      perf.exactShown({ rev, inputKey: key, since: keySince });
      wantWalk();
      if (shownWalk && state.walk) {
        perf.walkShown({ rev, inputKey: key, since: keySince, ms: state.walk.ms });
        shownWalk = false;
      }
    }
    updateStatus();
    // la primera respuesta, en el panel desde este cuadro (la sonda: soltar → primera respuesta)
    if (drawFirst()) perf.firstShown({ rev });
    // el panel, con la página quieta: no en medio de un arrastre ni de una tecla apretada. El del park final de la
    // nave de ahora, además, antes: el primer cuadro sin gesto que lo tiene en el plano con la lista de otro park
    // rearma el panel él mismo (una vez por edición: después la lista ya es la suya), y la leyenda «De un park
    // anterior…» no le sobrevive, tampoco a la segunda de dos ediciones seguidas (otro deshacer, un paso del campo de
    // la plataforma). Esperando a la página quieta seguía 1–2 cuadros, y 4–15 con la CPU ×6 cuando el final salía de
    // la caché. Con una tecla apretada (`holding`) cada repetición trae su final: ahí el panel espera a que la racha
    // termine (revisión de rt4-zone, pasadas 3 y 4), y el cuadro que sigue a ese final es este mismo caso. El rato
    // quieto se pide igual que antes, y ahí el panel se rearma solo si quedó algo. En la página, después de un final
    // suelto, ese pedido de más no hace nada: está para no mover el reloj de mentira de editor-park-clock.mjs, que
    // cobra 1 ms por rato quieto (sin él, su caso N1 cae del otro lado de un vsync y da un cuadro tarde que no es de la
    // página: docs/TIEMPO-REAL.md, rt4-zone)
    if (panelsDirty && !state.live) {
      const r = state.result;
      const sh = state.shown;
      const final = !!key && !!r?.ok && r.final !== false && !!sh?.exact && sh.inputKey === key && !isStale();
      if (final && !holding && drawn.rows?.[0] !== r) renderPanels();
      if (!idleId)
        idleId =
          idle(() => {
            idleId = 0;
            if (disposed) return;
            if (state.live || holding) return;
            if (panelsDirty) renderPanels();
          }) || 1;
    }
  };
  /**
   * Por qué `finish` no dio el park final de la nave de ahora, tampoco con su exacto armado de nuevo (lo que dijo el
   * núcleo), o `null`. En ese estado queda el park de la sesión en el plano y no se espera nada más.
   */
  const finishRefused = () => {
    const r = state.result;
    const key = state.inputKey;
    return r?.final === false &&
      key &&
      state.shown?.inputKey === key &&
      !isStale() &&
      finished.has(key) &&
      refused.has(key) &&
      !state.busy
      ? String(refused.peek(key))
      : null;
  };
  const updateStatus = () => {
    // con el aviso de la versión nueva puesto, el estado no dice nada: lo que diría («Armando el park…») ya no llega
    if (state.mixed) return status('');
    const r = state.result;
    const sh = state.shown;
    if (!r) return status(state.busy ? 'Armando el park…' : 'Esperando la nave…', state.busy ? 'busy' : '');
    const stale = isStale();
    // «siguiendo»: el park de una posición del arrastre (o el de esta, en medio del gesto), nunca como el de ahora
    if (lookOf() === 'follow') {
      if (!r.ok && !stale) return status('Siguiendo el dibujo · acá no se puede armar', 'error');
      return status(
        state.live ? 'Siguiendo el dibujo…' : 'Siguiendo el dibujo · armando el de la posición final…',
        'busy',
      );
    }
    if (!r.ok && !stale) return status('No se pudo armar', 'error');
    // `finish` no dio el park final de esta nave, tampoco con su exacto armado de nuevo: queda el de la sesión (con lo
    // que se camina en él, si se midió) y no se espera nada más
    const why = finishRefused();
    if (why !== null) return status(`Park armado en ${secs(r.ms)} · sin completar: ${why}`, 'error');
    const key = state.inputKey;
    // el exacto de la sesión con lo que se camina en él: `finish` todavía puede proponer una salida o bajar el gym
    if (sessionWalked()) {
      // si va a probar algo, qué (cada pasada es otra medición y el park puede cambiar: se ve «sin confirmar»)
      const p = finishPending();
      const next = !p
        ? 'completando…'
        : p.exit && p.down
          ? 'probando otra salida y el gym en planta baja…'
          : p.exit
            ? 'probando otra salida…'
            : 'probando el gym en planta baja…';
      return status(
        unmeasured(state.walk)
          ? `Park armado en ${secs(r.ms)} · circulación sin medir · ${next}`
          : `Park armado en ${secs(r.ms)} · circulación en ${secs(state.walk.ms)} · ${next}`,
        'busy',
      );
    }
    // el exacto de la sesión ya está en el plano (no es una conjetura de P): lo que falta es medir lo que se camina en
    // él, que en una nave de más de ~5.000 m² son 6–13 s. Decía «armando el exacto…» todo ese rato
    if (sh?.tier === 'P' && !sh.guess && r.final === false && sh.inputKey === key && !stale) {
      // con la primera respuesta, lo que ya se sabe de los lugares; lo que falta medir es lo demás
      const f = sessionFirst();
      return status(
        f
          ? `Park armado en ${secs(r.ms)} · ${firstLine(f.first)} · midiendo salidas, puertas y escaleras…`
          : `Park armado en ${secs(r.ms)} · midiendo lo que se camina…`,
        'busy',
      );
    }
    if (sh?.tier === 'P') return status('Park provisional · armando el exacto…', 'busy');
    if (stale) return status('Park de un plano anterior · armando el de ahora…', 'busy');
    const done = `Park armado en ${secs(r.ms)}`;
    // un informe incompleto no es una circulación medida (la rejilla de una nave grande no se armó): se dice, y la lista
    // trae la fila con el porqué
    if (unmeasured(state.walk)) return status(`${done} · circulación sin medir (ver la lista)`, 'error');
    if (state.walk?.ok) return status(`${done} · circulación en ${secs(state.walk.ms)}`, 'ok');
    if (state.walk) return status(`${done} · sin circulación: ${state.walk.error}`, 'error');
    return status(`${done} · midiendo lo que se camina…`, 'busy');
  };

  // ------- dibujo -------
  const planShell = $('plan-shell');
  const planPark = $('plan-park');
  const planGhost = $('plan-ghost');
  const planMark = $('plan-mark');
  const plan_ = $('plan');
  let ghostAt = null;
  /** La explicación que se muestra: con «Cómo decide» y el park exacto que la trae, o null. */
  const explained = () =>
    state.options.explain && state.result?.ok && state.shown?.exact && !isStale()
      ? (state.result.explain ?? null)
      : null;
  /** La pista que gana en `ex` (el número de su candidata). */
  const winnerOf = ex => ex?.packs[ex.winner]?.plan ?? rankedPlans(ex)[0]?.index ?? null;
  /** Con «Cómo decide»: todas las candidatas en el plano, coloreadas por puntaje, y la que se mira (`ghostAt`). */
  const ghost = () => {
    const ex = explained();
    return ex ? candidatesSVG(ex, ghostAt) : '';
  };
  /** La marca de «ver» en el plano del editor, mientras siga el mismo park: `{ where, result }`. */
  let mark = null;
  /**
   * Las piezas del park en el plano para lo de ahora (los elementos descritos de `overlayNodes`; se arman de nuevo solo
   * si cambió el park o lo que se ve).
   */
  let memo = {};
  const layerParts = () => {
    const r = state.result;
    const overlay = !!state.options.overlay;
    const ex = explained();
    const m = mark?.result === r ? mark.where : null;
    // el mismo park con otra respuesta (su exacto que confirma el P, el final de `finish` igual al exacto): las mismas
    // piezas, así lo único que cambia en el plano es el aspecto (una clase)
    const parts =
      samePark(memo.r, r) && memo.overlay === overlay
        ? memo.parts
        : overlay && r?.ok
          ? overlayNodes(r.layout, r.shapes)
          : [];
    const extra =
      memo.r === r && memo.ex === ex && memo.ghostAt === ghostAt && memo.mark === m
        ? memo.extra
        : ghost() + (m ? markSVG(m) : '');
    memo = { r, overlay, ex, ghostAt, mark: m, parts, extra };
    return memo;
  };
  /**
   * Lo que hay en el plano del editor: el grupo del park (una pieza por hijo: `parts`, sus elementos descritos, y
   * `nodes`, los del DOM) y el de las candidatas y la marca.
   */
  let dom = null;
  /**
   * El park en el plano del editor: lo único que se redibuja en cada cuadro de un arrastre, y de cada pieza (la pista,
   * cada zona, cada hueco) solo los atributos y los textos que cambiaron desde el cuadro anterior (svg-patch.js).
   */
  const drawLayer = () => {
    const el = layerOf();
    if (!el) return;
    const ex = explained();
    if (ex && !ex.plans.some(q => q.index === ghostAt)) ghostAt = winnerOf(ex);
    const { parts, extra } = layerParts();
    if (!dom || dom.el !== el || !el.contains(dom.overlay) || dom.overlay.childNodes.length !== dom.nodes.length) {
      el.innerHTML = `${OVERLAY_OPEN}</g><g class="park-extra"></g>`;
      dom = { el, overlay: el.firstElementChild, extra: el.lastElementChild, parts: [], nodes: [], extraText: '' };
    }
    if (parts !== dom.parts) {
      dom.nodes = patchKeyed(dom.overlay, dom.parts, dom.nodes, parts);
      dom.parts = parts;
    }
    if (extra !== dom.extraText) {
      dom.extra.innerHTML = extra;
      dom.extraText = extra;
    }
    el.classList.toggle('park-explaining', !!ex);
    const look = lookOf();
    el.classList.toggle('park-stale', look === 'stale');
    el.classList.toggle('park-following', look === 'follow');
    el.classList.toggle('park-unconfirmed', look === 'unconfirmed');
    // y con palabras, sobre el plano (editor.html, `#parkFlag`): la marca se lee sin mirar el estado del panel. Solo
    // con el park dibujado en el plano («Park sobre el plano»); los avisos del panel van con ella, en el mismo cuadro
    const chip = typeof flag === 'function' ? flag() : flag;
    const flagged = look === 'unconfirmed' && parts.length > 0;
    if (chip && chip.hidden === flagged) chip.hidden = !flagged;
    markProvisional();
    // (sin estilo a propósito, editor-park.css: dice que el park del plano no es el final, nada más; lo que se ve
    // son las tres clases de arriba)
    el.classList.toggle('park-provisional', state.shown?.tier === 'P');
  };
  /** La candidata que se mira: la línea del paso a paso y su puntaje término a término contra la que ganó. */
  const drawCandidate = () => {
    const ex = explained();
    const box = panel.querySelector('[data-park="cand"]');
    const head = panel.querySelector('[data-park="cand-head"]');
    if (!ex || !box || !head) return;
    const c = candidateHTML(ex, ghostAt);
    head.textContent = c.head;
    box.innerHTML = c.html;
  };
  /** Lo que se dibujó en el panel la última vez (si no cambió, no se rehace). */
  const drawn = { plan: null, rows: null, explain: null, view3d: null, first: null };
  /**
   * La primera respuesta de la circulación, encima de la lista, mientras llega el informe del park de la sesión
   * (`sessionFirst`): en el cuadro en que llega y hasta el cuadro en que el informe la reemplaza. Son unas pocas
   * líneas: no espera a la página quieta como el resto del panel. Devuelve si en este cuadro quedó una nueva.
   */
  const drawFirst = () => {
    const f = sessionFirst();
    state.first = f?.first ?? null;
    if (drawn.first === f) return false;
    drawn.first = f;
    const el = $('first');
    el.hidden = !f;
    el.innerHTML = f ? firstHTML(f.first, f.ms) : '';
    return !!f;
  };
  /** El park que no se armó cuyo error está en el resumen (o null: el resumen es de un park, o no hay). */
  let drawnError = null;
  /** Los tres botones que exportan el park del plano (3D, el visor, la descarga) y lo que dicen mientras no se puede. */
  const exportButtons = ['3d', 'viewer', 'download'].map(k => /** @type {HTMLButtonElement} */ ($(k)));
  const EXPORT_WAIT = 'Se habilita con el park final: el del plano todavía puede cambiar';
  /** … y con el park de la sesión que ya no puede cambiar (sin cartel) mientras no llega su final. */
  const EXPORT_WAIT_WALK = 'Se habilita con el park final: falta terminar de medir lo que se camina';
  /**
   * … y si `finish` no lo dio, tampoco con el exacto armado de nuevo: no va a llegar, y decir «se habilita con el park
   * final» era nombrar otra causa (cuarta revisión de rt4-walk-speed, hallazgo 2).
   */
  const EXPORT_REFUSED =
    'No se puede exportar: este park no se terminó de armar (el estado dice por qué). Cambiá algo de la nave para armarlo de nuevo';
  /**
   * En cada cuadro: los tres botones prendidos solo con el exacto final en el plano, que es lo que mira el clic. Antes
   * quedaban como en el último rearmado del panel (que espera a la página quieta): con el cartel de «sin confirmar»
   * puesto se veían prendidos y el clic no hacía ni decía nada (tercera revisión de rt4-walk-speed, hallazgo 3).
   */
  const markExports = () => {
    const r = state.result;
    const can = !!(r?.ok && state.shown?.exact);
    // el de la sesión que `finish` ya no va a cambiar (`current` sin ser el final): lo que falta es su informe
    const sure = r?.final === false && lookOf() === 'current';
    const why = can || !r?.ok ? '' : finishRefused() !== null ? EXPORT_REFUSED : sure ? EXPORT_WAIT_WALK : EXPORT_WAIT;
    for (const b of exportButtons) {
      if (b.disabled === can) b.disabled = !can;
      if (b.title !== why) b.title = why;
    }
  };
  /**
   * En cada cuadro, sin rearmar el panel: si la lista es la del park que está en el plano (`data-stale`) y si lo que se
   * camina que muestra es el de ese mismo park (`data-walk="current"`) o no (`pending`: la de un park anterior, o
   * todavía sin medir). Así lo que se camina de otro park nunca queda como lo de ahora, ni en medio de un arrastre.
   */
  let noteHeld = false;
  const markPanel = () => {
    const r = state.result;
    // sin park en el plano (acá no se puede armar: un vértice llevado a más de 500 m, una planta de más de 6.000 m²),
    // el resumen, la lista y los tres botones son los del error ya en este cuadro, también en medio de un arrastre: el
    // park de antes no está dibujado y «Ver en 3D» no puede abrirlo. Al volver a haber park el panel se rearma con la
    // página quieta: hasta entonces queda sin resumen, no con el error de antes (los botones van con el park del
    // plano en cada cuadro: `markExports`)
    const failed = r && !r.ok ? r : null;
    if (failed !== drawnError) {
      drawnError = failed;
      drawn.rows = undefined;
      panelsDirty = true;
      $('summary').textContent = failed ? parkErrorLine(failed.error, state.building) : '';
      $('summary').dataset.kind = failed ? 'error' : '';
      $('count').textContent = '';
      $('issues').innerHTML = '';
    }
    markExports();
    const listed = drawn.rows;
    const walk = state.walk && state.walk.layoutHash === r?.layoutHash ? state.walk : null;
    // (con una tecla apretada, la lista que ya quedó atrás sigue marcada hasta soltar: `heldBehind`)
    const listedNow = !!listed && listed[0] === r;
    if (holding && r && !listedNow) heldBehind = true;
    const held = holding && heldBehind;
    const fresh = listedNow && !held;
    const mode = !r?.ok ? '' : fresh && walk && listed[1] === walk ? 'current' : 'pending';
    if (panel.dataset.walk !== mode) panel.dataset.walk = mode;
    const stale = r && (!fresh || isStale()) ? '1' : '';
    if ((panel.dataset.stale ?? '') !== stale) panel.dataset.stale = stale;
    // y con palabras, si hay una lista que atenuar (la de un park que se armó): al soltar, hasta que el panel se
    // rearma con la página quieta, la lista es la de la posición de antes al lado de un plano que ya dice
    // «sin confirmar»; atenuada y sin leyenda no decía de qué era (misma revisión)
    const old = !!stale && !!listed?.[0]?.ok;
    const note = $('stale-note');
    // (con la tecla apretada el park de la nave de ahora ya llegó: lo que falta es soltarla)
    if (noteHeld !== held) {
      noteHeld = held;
      note.textContent = held ? HELD_NOTE : STALE_NOTE;
    }
    if (note.hidden === old) note.hidden = !old;
    markProvisional();
  };
  /**
   * Los avisos y el resumen del panel, atenuados y con su leyenda, si son los del park del plano y ese park todavía
   * puede quedar otro: la misma marca que en el plano, y con ella (lo que la capa muestra en este cuadro; sin capa, lo
   * que mostraría).
   */
  const markProvisional = () => {
    const r = state.result;
    const el = layerOf();
    const marked = el ? el.classList.contains('park-unconfirmed') : lookOf() === 'unconfirmed';
    const provisional = r?.ok && !!drawn.rows && drawn.rows[0] === r && marked ? '1' : '';
    if ((panel.dataset.provisional ?? '') !== provisional) {
      panel.dataset.provisional = provisional;
      $('provisional').hidden = !provisional;
    }
  };
  /**
   * El panel: el plano propio, el resumen, la lista y «Cómo decide» del park del plano; cada parte solo si cambió lo
   * que muestra. Lo llama el cuadro cuando la página está quieta (y los tests).
   */
  const renderPanels = ({ force = false } = {}) => {
    panelsDirty = false;
    if (force) for (const k of Object.keys(drawn)) drawn[k] = undefined;
    // el provisional no trae avisos ni «Cómo decide»: el panel sigue con lo del último exacto (marcado) hasta que llegue;
    // el exacto de la sesión (antes de `finish`) sí, en cuanto se sabe lo que se camina en él
    if (state.shown && !state.shown.exact && !sessionWalked()) {
      markPanel();
      return;
    }
    const r = state.result;
    const shell = r?.ok ? r.layout.shell : state.building?.shell;
    const ex0 = explained();
    if (!ex0) ghostAt = null;
    else if (!ex0.plans.some(q => q.index === ghostAt)) ghostAt = winnerOf(ex0);
    // el plano propio repite lo que ya está en el del editor: solo cuando el park no se ve encima del dibujo
    const hidePlan = !!layerOf() && (!!state.options.overlay || !!ex0);
    plan_.toggleAttribute('hidden', hidePlan);
    // escondido también se arma (con la página quieta): al apagar «Park sobre el plano» ya está
    const planKey = [r, shell, ex0, ghostAt];
    if (!same(drawn.plan, planKey)) {
      drawn.plan = planKey;
      plan_.setAttribute('viewBox', viewBoxOf(shell));
      planShell.innerHTML = shellSVG(shell);
      planPark.innerHTML = r?.ok ? overlaySVG(r.layout, r.shapes) : '';
      planGhost.innerHTML = ghost();
      planMark.innerHTML = '';
    }
    // lo que se camina va solo si es de este mismo park
    const walk = state.walk && state.walk.layoutHash === r?.layoutHash ? state.walk : null;
    const pending = !!r?.ok && !walk;
    const rowsKey = [r, walk, state.shown?.tier];
    if (!same(drawn.rows, rowsKey)) {
      drawn.rows = rowsKey;
      state.rows = issueRows(r, walk);
      const sum = r?.ok ? summary(r, walk) : parkErrorLine(r?.error, state.building);
      $('summary').textContent =
        sum +
        (pending && state.shown?.exact
          ? ' · circulación: midiendo…'
          : unmeasured(walk)
            ? ' · circulación sin medir'
            : '');
      $('summary').dataset.kind = r && !r.ok ? 'error' : '';
      drawnError = r && !r.ok ? r : null;
      $('count').textContent = r?.ok ? `(${state.rows.length}${pending ? ' · circulación pendiente' : ''})` : '';
      $('issues').innerHTML = r?.ok
        ? state.rows.map(rowHTML).join('') || '<li class="park-ok">Sin errores ni avisos.</li>'
        : '';
      markExports();
    }
    const exKey = [state.options.explain && r?.ok ? r : null, ex0];
    const exEl = $('explain');
    exEl.hidden = !(state.options.explain && r?.ok);
    if (!same(drawn.explain, exKey)) {
      drawn.explain = exKey;
      exEl.innerHTML = state.options.explain && r?.ok ? (ex0 ? STEPPER : '') + explainHTML(ex0) : '';
    }
    drawCandidate();
    markCandidate();
    drawLayer();
    markPanel();
    const exactLayout = r?.ok && state.shown?.exact && !isStale() ? r.layout : null;
    if (drawn.view3d !== exactLayout) {
      drawn.view3d = exactLayout;
      view3d?.update(exactLayout);
    }
  };
  /** Marca `where` en los dos planos y le avisa al editor (`park:locate`), por si quiere centrar la vista ahí. */
  const locate = where => {
    planMark.innerHTML = markSVG(where);
    // en el plano del editor queda mientras siga el mismo park
    mark = where ? { where, result: state.result } : null;
    drawLayer();
    if (where) window.dispatchEvent(new CustomEvent('park:locate', { detail: where }));
  };
  /** La fila de la candidata que se ve, marcada en las tablas de «Cómo decide» (también si va junto con otras). */
  const markCandidate = () => {
    for (const tr of panel.querySelectorAll('.park-explain tr[data-cand]')) {
      const same_ = (tr.getAttribute('data-same') ?? '').split(',').filter(Boolean).map(Number);
      tr.classList.toggle('park-shown', Number(tr.getAttribute('data-cand')) === ghostAt || same_.includes(ghostAt));
    }
  };
  /** La candidata `i` de «Cómo decide» encima del plano propio y del editor (`null`: la que ganó). */
  const showGhost = i => {
    const ex = explained();
    ghostAt = i ?? winnerOf(ex);
    planGhost.innerHTML = ghost();
    drawLayer();
    drawCandidate();
    markCandidate();
  };
  /** La anterior o la siguiente por puntaje (`step`: −1 / +1), dando la vuelta. */
  const stepGhost = step => {
    const ranked = rankedPlans(explained());
    if (!ranked.length) return;
    const k = ranked.findIndex(p => p.index === ghostAt);
    showGhost(ranked[(k + step + ranked.length) % ranked.length].index);
  };

  // ------- los cambios -------
  /** Un cambio de la nave o de las opciones: el park de la nueva va en el próximo cuadro y su exacto, al worker. */
  const edit = kind => {
    state.rev += 1;
    const key = state.building && isDrawn(state.building) ? inputKeyOf(state.building, state.options) : null;
    if (key !== state.inputKey) keySince = state.rev;
    state.inputKey = key;
    // la primera respuesta de la circulación es del park de la nave de antes: se va con el cambio, no en el cuadro que
    // sigue (un rAF anotado antes que el del panel la veía todavía, con un park que ya no era de esta nave). Solo
    // sacarla: una que llega se muestra en su cuadro, que es el que la sonda cuenta
    if (drawn.first && !sessionFirst()) drawFirst();
    if (perf.on) perf.edit({ rev: state.rev, kind, inputKey: key });
    wantExact();
    if (!state.live) settle();
    schedule();
  };
  /**
   * Con la nave quieta (soltar, una opción, deshacer, otra nave): el exacto de una posición de en medio del arrastre no
   * se espera. Se corta (otro worker, que vuelve a cargar el núcleo) y sale ya el de la nave de ahora.
   */
  const settle = () => {
    const f = eQueue.inFlight;
    if (f && f.inputKey !== state.inputKey && eQueue.pending?.inputKey === state.inputKey && worthCutting(eQueue, eMs))
      eQueue.preempt();
  };
  form.addEventListener('change', () => {
    const before = state.options;
    state.options = readOptions();
    try {
      storage?.setItem(OPTIONS_KEY, JSON.stringify(state.options));
    } catch {
      // sin localStorage (modo privado): las opciones duran lo que la página
    }
    if (!state.options.explain) ghostAt = null;
    if (needsLayout(before, state.options, state.result)) {
      // otras opciones: el park que quede hasta que llegue el nuevo no sigue el dibujo, es de un plano anterior
      follow = false;
      edit('option');
    } else schedule(true);
  });
  form.addEventListener('submit', e => e.preventDefault());
  panel.addEventListener('click', e => {
    const t = /** @type {HTMLElement} */ (e.target);
    const row = t.closest('[data-row]');
    if (row && panel.querySelector('[data-park="issues"]')?.contains(row)) {
      const r = state.rows[Number(row.getAttribute('data-row'))];
      if (r?.where) locate(r.where);
      return;
    }
    const stepBtn = t.closest('[data-step]');
    if (stepBtn) {
      const k = stepBtn.getAttribute('data-step');
      if (k === 'win') showGhost(null);
      else stepGhost(Number(k));
      return;
    }
    const cand = t.closest('[data-cand]');
    if (cand) {
      showGhost(Number(cand.getAttribute('data-cand')));
      return;
    }
    const r = state.result;
    if (!r?.ok || !state.shown?.exact) return;
    if (t.closest('[data-park="3d"]')) {
      // la misma ventana cada vez: al cerrarla el motor queda en pausa, no se suelta
      view3d ??= open3D();
      view3d.update(r.layout);
      drawn.view3d = r.layout;
      view3d.show();
    } else if (t.closest('[data-park="viewer"]'))
      void openInViewer(r.layout).then(blocked => {
        if (blocked) status('El navegador no dejó abrir la pestaña: permití las ventanas emergentes', 'error');
      });
    else if (t.closest('[data-park="download"]')) download(r.layout);
  });
  let view3d = null;

  /** Qué cambió de la nave, para `?perf=1` (`vertex`, `opening`, `column`, `existing` o `set`). */
  let prevBuilding = null;
  const kindOf = (b, info) => {
    if (info?.reason && info.reason !== 'set') return info.reason;
    const a = prevBuilding?.shell;
    const s = b?.shell;
    if (!a || !s) return 'set';
    const j = v => JSON.stringify(v ?? null);
    if (a.outline !== s.outline && j(a.outline) !== j(s.outline)) return 'vertex';
    if (a.openings !== s.openings && j(a.openings) !== j(s.openings)) return 'opening';
    if (j(a.structure?.columns) !== j(s.structure?.columns)) return 'column';
    if (a.existing !== s.existing && j(a.existing) !== j(s.existing)) return 'existing';
    return 'set';
  };
  // cada aviso del store, también en medio de un gesto (`live`): el park de ese cuadro va en ese cuadro
  const onBuilding = (_b, info) => {
    const b = store.getBuilding();
    const wasLive = state.live;
    state.live = !!info?.live;
    if (b === state.building && !wasLive === !state.live) return;
    // el gesto: la primera movida empieza a seguir el dibujo; soltar no lo corta (sigue hasta que llega el de la
    // posición final), y otro cambio sin gesto (una opción, deshacer, otra nave) sí
    // (y P en el cuadro vuelve a probarse: lo que se pasó de un cuadro en el gesto de antes no cuenta para este)
    if (state.live && !wasLive) {
      follow = true;
      pOverruns = 0;
      state.pOverruns = 0;
      pPausedUntil = 0;
      pPause = P_PAUSE;
      pRecent.length = 0;
      pGaveUp = false;
    } else if (!state.live && !wasLive) follow = false;
    // una movida de un gesto (`liveNo`: las de esta nave; lo que espera P después de no entrar en su cuadro)
    if (state.live && b !== state.building) liveNo += 1;
    if (state.live !== wasLive) perf.gesture?.({ live: state.live, rev: state.rev });
    // con E en paralelo, en medio del gesto el worker del exacto usa menos ayudantes y al soltar todos (park-fanout.js)
    if (state.live !== wasLive && eFanout) eQueue.signal({ type: 'live', live: state.live });
    if (b === state.building) {
      // el aviso de soltar con la misma nave: el panel ya puede rearmarse, y el exacto de en medio no se espera
      settle();
      schedule(true);
      return;
    }
    const kind = perf.on ? kindOf(b, info) : 'set';
    prevBuilding = b;
    state.building = b;
    // otra nave (una plantilla, una del sitio, un JSON): el park de la de antes no se muestra encima de esta
    if (info?.reason === 'load') {
      // lo lento que fue el P de la otra nave no cuenta para esta (ni lo que costó dibujar sus parks)
      pCost = { ms: 0, at: -Infinity };
      pEst = null;
      pSamples.length = 0;
      state.pEst = null;
      pFollowEst = null;
      followSamples.length = 0;
      state.pFollowEst = null;
      liveNo = 0;
      pRetryAt = 0;
      pRetryGap = P_RETRY;
      pGaveUp = false;
      state.pTrials = 0;
      state.pLate = 0;
      pageBefore.length = 0;
      pageAfter.length = 0;
      state.pageMs = null;
      loadRev = state.rev + 1;
      newest = null;
      newestP = null;
      // ni el camino de la pista de la de antes: P (en la página y en el worker que sigue el dibujo) espera al primer
      // exacto de esta (sobre otra nave casi nunca entra y, si entra, casi nunca es su park: cambiaría otra vez)
      plan = null;
      if (state.result) {
        state.result = null;
        state.shown = null;
        state.walk = null;
        panelsDirty = true;
      }
    }
    edit(kind);
  };
  const unsubscribe = store.subscribe(onBuilding);
  onBuilding(null, {});
  return {
    client: eQueue,
    walkClient: wQueue,
    followClient: fQueue,
    state,
    cache,
    walks,
    locate,
    showGhost,
    renderPanels,
    /** Si no queda nada por dibujar (ni el cuadro ni el panel). */
    get idle() {
      return !rafId && !idleId && !panelsDirty;
    },
    dispose() {
      const chip = typeof flag === 'function' ? flag() : flag;
      if (chip) chip.hidden = true;
      disposed = true;
      endHold();
      keys?.removeEventListener('keydown', onKeyDown, true);
      keys?.removeEventListener('keyup', onKeyUp, true);
      keys?.removeEventListener('blur', endHold);
      unsubscribe?.();
      eQueue.dispose();
      wQueue.dispose();
      fQueue?.dispose();
      frameEnd?.port1.close();
      view3d?.close();
      perf.dispose?.();
      const el = layerOf();
      if (el) el.innerHTML = '';
      panel.innerHTML = '';
    },
  };
}

/**
 * Cuánto le tiene que faltar a un pedido para cortarlo (`preempt`): el worker nuevo vuelve a cargar el núcleo y arranca
 * con el código del `.wasm` sin optimizar, así que con un exacto corto esperar sale igual o más barato. Lo que falta se
 * estima con lo que tardó el último pedido de ese worker menos lo que lleva el de ahora.
 */
export const PREEMPT_MIN_MS = 2000;

/** Si conviene cortar el pedido en curso de `queue` (`lastMs`: lo que tardó el último que contestó). */
export function worthCutting(queue, lastMs) {
  return lastMs != null && lastMs - queue.inFlightMs > PREEMPT_MIN_MS;
}

/**
 * El worker del exacto, con los ayudantes de E en paralelo que pida la página (`editor.html?ew=N`; sin eso, según los
 * núcleos: park-fanout.js).
 */
function exactWorkerUrl() {
  const u = new URL('./park-worker.js?v=be6a69783765', import.meta.url);
  const ew = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('ew');
  if (ew != null) u.searchParams.set('ew', ew);
  return u;
}

/** Cuántos de los últimos P de la nave dan lo que tarda (`pEst`) y con cuántos deja de medirse con la página quieta. */
export const P_SAMPLES = 7;
export const P_MIN = 4;

/**
 * Con cuántos cuadros que se pasaron (`P_OVERRUNS`) entre los últimos `P_WINDOW` con P en el cuadro de una movida sale P
 * del cuadro, y por cuántos cuadros la primera vez (`P_PAUSE`: medio segundo a 60 Hz; cada pausa del mismo gesto, el
 * doble). Dos de diez es el «uno de cada cinco» de `PARK_SHARE`.
 */
export const P_OVERRUNS = 2;
export const P_WINDOW = 10;
export const P_PAUSE = 30;
/**
 * La tecla apretada (`holding`). `HOLD_GAP_MS`: cuánto después de soltar una tecla termina la racha si no baja otra
 * (soltar «z» y apretar «y» enseguida, o volver a apretar la misma, es la misma racha: el panel se rearma una vez, al
 * final). `HOLD_LAPSE_MS`: cuánto sin otra tecla da por soltada una cuyo `keyup` no llegó (otra ventana se quedó con
 * él; en macOS, una tecla que se suelta con ⌘ apretada no lo manda): más que lo que tarda en repetir una tecla (30–100
 * ms; lo más lento que deja poner un sistema, 400 ms).
 */
export const HOLD_GAP_MS = 150;
export const HOLD_LAPSE_MS = 600;
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn']);

/**
 * Después de un P que no entró en el cuadro de su movida, cuántas movidas pasan sin P en el cuadro (`P_RETRY`: dos
 * segundos a 60 Hz; el doble cada vez que vuelve a no entrar, hasta otra nave), y cuántas veces lo que entra en un
 * cuadro tiene que tardar P para no probarlo más en el gesto (`P_FAR`).
 */
export const P_RETRY = 120;
export const P_FAR = 1.5;

/** El cuartil de arriba de `list` (rango más cercano: con menos de cuatro valores, el más grande), o null. */
export function upperQuartile(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.ceil(0.75 * s.length) - 1];
}

/**
 * Cuántas veces lo que le agregó a su cuadro el último park dibujado en un arrastre espera el próximo (`parkRoom`): un
 * cuadro perdido de cada cinco, a lo sumo (con 3 era uno de cada tres: el contorno se trababa a la vista).
 */
export const PARK_SHARE = 5;

/** Si `a` y `b` son el mismo park: la misma respuesta o el mismo `layoutHash` (el hash del JSON del layout). */
const samePark = (a, b) => a === b || (!!a?.ok && !!b?.ok && a.layoutHash != null && a.layoutHash === b.layoutHash);

/** Si el contorno ya está cerrado (3 vértices o más): recién ahí hay una nave que armar (`isDrawn` de state.js). */
const isDrawn = b => (b?.shell?.outline?.length ?? 0) >= 3;

/** Si dos listas de lo que se dibujó son lo mismo (cada cosa, la misma: el panel no se rehace). */
function same(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

/** Baja el layout armado como `<id>.json` (para `data/layouts/` o para pegarlo en otra herramienta). */
function download(layout) {
  const blob = new Blob([JSON.stringify(layout, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${layout.id || 'nave'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
