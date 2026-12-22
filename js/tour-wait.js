// El botón «▶ Recorrido» y el aviso de que el recorrido se está preparando (sim.html).
//
// El recorrido a pie se planea en el motor de a poco (crates/park3d-engine, `camera::PlanPace`): el park lo empieza
// en cuanto carga y, si alguien pulsa el botón antes de que termine, la cámara espera quieta en modo `tour` hasta
// que el plan está. En una máquina rápida no se nota; en una lenta son segundos en los que el botón no parecía
// hacer nada. Mientras dura esa espera el botón dice «Preparando…» (`aria-busy`) y el cartel del medio,
// «Preparando el recorrido…»; pulsar otra vez lo cancela.
//
// Que el recorrido espera lo dice el motor, no la cámara: mientras planea (`park.tourPending`) y mientras lo tiene
// pedido y la imagen todavía no es la suya (`park.modeAsked` es `tour` y `park.mode` no: su primer corte espera la
// lectura de la vista antes de presentarse). El aviso sale mientras el park lo dice, se va cuando deja de decirlo
// (arrancó, se canceló, la cámara pasó a otro modo, llegó otro layout) y vuelve si vuelve a esperar (el cine en
// medio de la espera, y Esc). Lo mira con cada cambio de modo, del pedido o de la imagen, y, mientras hay algo que
// esperar, cada `POLL_MS` (sin recorrido pedido no le pregunta nada al park, y con el motor detenido tampoco). Con
// el recorrido ya planeado y la lectura a tiempo arranca en unos cuadros y el aviso no llega a salir (`WAIT_MS`).
//
// Las órdenes le llegan al motor con su próximo cuadro, y `park.mode` cambia recién ahí: entre la pulsación y ese
// cuadro vale lo que la página pidió (`ordered`), no lo que el park todavía dice. Así una pulsación cancela el
// recorrido que el park todavía no tomó, y otra enseguida lo vuelve a pedir, sin esperar al cuadro.
//
// Ese cuadro puede tardar: en una máquina lenta la GPU se queda más de un minuto con uno solo (el primero a la
// altura de la calle), y mientras tanto el navegador no le da ningún cuadro ni al motor ni a la página. El pedido se
// da por perdido (`GIVE_UP_MS`, pensado para el park que no tiene qué recorrer) solo si además el park tuvo sus
// cuadros para tomarlo (`GIVE_UP_FRAMES` cuadros de animación de la página desde el pedido): dentro de un cuadro
// largo el aviso sigue, y el botón sigue cancelando. Perdido el pedido de la página vale lo que dice el park: el que
// tomó el recorrido y todavía lo debe (una lectura que tarda más que el plazo) lo sigue diciendo, y el botón sigue
// en «Preparando…» y sigue cancelando. Antes volvía a «▶ Recorrido» con el recorrido en camino, y la pulsación de
// quien lo quería pedir lo cancelaba (revisión, L16-9).

/** Lo que espera el aviso antes de salir (ms): un recorrido ya planeado arranca antes. */
export const WAIT_MS = 400;
/** Cada cuánto mira si el recorrido arrancó, mientras espera (ms). */
export const POLL_MS = 100;
/** Si en este tiempo (ms) el park no tomó lo que se le pidió, no lo va a tomar (un park sin vistas que recorrer). */
export const GIVE_UP_MS = 60_000;
/**
 * Y con estos cuadros de animación de la página desde el pedido: el motor corre uno suyo en cada uno, así que con dos
 * ya tuvo el suyo para tomarlo.
 */
export const GIVE_UP_FRAMES = 2;
export const PREPARING = 'Preparando el recorrido…';
export const PREPARING_SHORT = 'Preparando…';

/**
 * @param {{
 *   park: {
 *     readonly mode: string,
 *     readonly modeAsked?: string,
 *     readonly tourPending: boolean,
 *     tour(on: boolean): void,
 *   },
 *   button: HTMLElement,
 *   statusText: { readonly textContent: string | null },
 *   setStatus: (text: string) => void,
 *   stopped?: () => boolean,
 *   now?: () => number,
 *   later?: (fn: () => void, ms: number) => void,
 *   animate?: ((fn: () => void) => void) | null,
 * }} o `button`, el del recorrido; `statusText` y `setStatus`, el texto del cartel del medio y quien lo pone, y
 *   `stopped`, si el motor se detuvo (`statusCard` de engine-stopped.js); `now`, la hora en ms; `later`, el
 *   `setTimeout` con que vuelve a mirar; `animate`, el `requestAnimationFrame` con que cuenta los cuadros que el
 *   navegador le da a la página mientras hay algo pedido (null, donde no lo hay: cuenta solo el tiempo).
 */
export function tourWait({
  park,
  button,
  statusText,
  setStatus,
  stopped = () => false,
  now = () => performance.now(),
  later = (fn, ms) => setTimeout(fn, ms),
  animate = typeof requestAnimationFrame === 'function' ? fn => requestAnimationFrame(fn) : null,
}) {
  const label = button.textContent;
  /** Lo que la página le pidió al park y el motor todavía no tomó (null: nada, o ya lo tomó). */
  let ordered = null;
  /** Desde cuándo el recorrido espera (null: no espera). */
  let since = null;
  let shown = false;
  const show = on => {
    if (on === shown) return;
    shown = on;
    button.textContent = on ? PREPARING_SHORT : label;
    if (on) {
      button.setAttribute('aria-busy', 'true');
      setStatus(PREPARING);
    } else {
      button.removeAttribute('aria-busy');
      // el cartel puede decir ya otra cosa (un error, el motor detenido, otro layout armándose): eso no se borra
      if (statusText.textContent === PREPARING) setStatus('');
    }
  };
  /**
   * ¿Hay recorrido, para la página? Lo que ella pidió hasta que el motor lo toma; después, lo que dice el park: el
   * modo pedido (`modeAsked`: el recorrido que espera la lectura de su primer corte todavía no es el `mode` de la
   * imagen, y la pulsación que lo corta tiene que cortarlo igual), o `mode` en un park que no lo dice.
   */
  const touring = () => (ordered ? ordered.on : (park.modeAsked ?? park.mode) === 'tour');
  /**
   * ¿El park debe el recorrido? Lo tiene pedido (`modeAsked`) y la imagen todavía no es la suya (`mode`): lo tomó y
   * su primer corte espera la lectura. Un park que no dice lo pedido no debe nada que se pueda leer.
   */
  const owed = () => park.modeAsked === 'tour' && park.mode !== 'tour';
  /** ¿El recorrido pedido todavía no arrancó? Lo de la página hasta que el motor lo toma; después, lo que dice él. */
  const waiting = () => (ordered ? ordered.on : park.tourPending || owed());
  /** Los cuadros de la página desde el pedido, mientras el motor no lo tomó: una sola ronda de `animate`. */
  let counting = false;
  const count = () => {
    counting = false;
    if (!ordered) return;
    ordered.frames++;
    watch();
  };
  const watch = () => {
    if (!animate || counting) return;
    counting = true;
    animate(count);
  };
  /** ¿El park no va a tomar lo pedido? Pasó el plazo y tuvo sus cuadros para tomarlo. */
  const lost = o => now() - o.at >= GIVE_UP_MS && (!animate || o.frames >= GIVE_UP_FRAMES);
  let polling = false;
  const update = () => {
    // el motor detenido ya no contesta nada que sirva, y el cartel es suyo
    if (stopped()) {
      ordered = since = null;
      return show(false);
    }
    // el motor ya tomó lo pedido (el park dice lo mismo), o no lo va a tomar
    if (ordered && (ordered.on === (park.mode === 'tour') || lost(ordered))) ordered = null;
    if (waiting()) {
      since ??= now();
      if (now() - since >= WAIT_MS) show(true);
    } else {
      since = null;
      show(false);
    }
    if ((ordered || since != null) && !polling) {
      polling = true;
      later(() => {
        polling = false;
        update();
      }, POLL_MS);
    }
  };
  /** Le pide al park el recorrido, o que lo corte, y lo anota hasta que el motor lo tome. */
  const order = on => {
    park.tour(on);
    ordered = { on, at: now(), frames: 0 };
    watch();
    update();
  };
  return {
    /** ¿Se pidió el recorrido y todavía no arrancó? */
    get waiting() {
      return !stopped() && waiting();
    },
    /** Se pulsó el botón: pide el recorrido, o lo corta si ya hay uno (en marcha o esperando). Devuelve qué pidió. */
    press() {
      const on = !touring();
      order(on);
      return on;
    },
    /** Algo de la página se lleva la cámara (otro layout): corta el recorrido, si lo hay, y el aviso se va ya. */
    stop() {
      if (touring()) order(false);
    },
    /** Con cada cambio de `mode`, de `modeAsked` y de `tourPending` (además de las miradas de cada `POLL_MS`). */
    update,
  };
}
