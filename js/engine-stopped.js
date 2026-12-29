// Lo que la página le dice a quien mira cuando el motor del park se detiene (js/app.js y js/editor/park-3d.js).
//
// El motor avisa con el evento `error` del park y con el rechazo de lo que se le pida después; el motivo va en
// `error.code`. `crashed` es el que no tiene vuelta sin recargar la página: un pánico del motor, un error del render o
// la GPU que el navegador le sacó a la página (el dispositivo de WebGPU perdido). Su `message` es técnico (el texto del
// pánico de Rust o el de WebGPU): el motor ya lo escribió en la consola, y la página dice qué pasó y qué hacer.

/** ¿El motor se detuvo y no vuelve sin recargar la página? (`error` del evento `error` del park, o de un rechazo.) */
export const engineStopped = error => error?.code === 'crashed';

/**
 * ¿Venció el plazo del park? (`timeout`: el motor no avanzó en un minuto con la página recibiendo cuadros.) En un
 * park que ya estaba en pantalla (el evento `error` del park, el rechazo de un `setLayout`) es, para quien mira, un
 * motor detenido: la imagen quieta, y pedirle otra cosa es esperar otro minuto. Va con el mismo cartel que `crashed`
 * (`live` en `errorNotice` y en `showStopped`). El mismo `code` en el rechazo de `createPark` es una carga que no
 * llegó: ahí no hubo park, y la página lo dice como una carga que no llegó, también con la acción de recargar (`load`).
 */
export const parkStalled = error => error?.code === 'timeout';

/** ¿Falta WebGPU? (`webgpu`: el navegador no lo tiene, o no hay ningún adaptador.) Recargar la página no lo cambia. */
export const noWebGPU = error => error?.code === 'webgpu';

/**
 * Un fallo de la carga que es de la página y no del park, con su motivo en `code` como los del park: `nave`, esa
 * dirección no es la de una nave (el id no vale, o su plano no está publicado); `link`, el diseño que venía en el
 * enlace (`#layout=…`) no se puede leer.
 * @param {string} code
 * @param {string} message
 */
export const pageError = (code, message) => Object.assign(new Error(message), { code });

/**
 * El aviso de un error del park para quien mira: el texto, si va con la acción de recargar (`reload`) o con la de
 * volver a la lista de naves (`back`), y si queda puesto (`stays`). `what` es cómo se llama el 3D en esa página;
 * `prefix`, lo que va delante del mensaje del motor en los errores que no lo detienen; `live`, que el error es de un
 * park que ya estaba en pantalla (su plazo vencido cuenta como detenido: `parkStalled`); `load`, que es el de la carga
 * (la página no llegó a tener su park): ahí cada motivo va con su frase llana y con lo que se puede hacer
 * (`loadNotice`), y `photos` dice qué fotos tiene la nave para decirlo (`'360'`: con vistas de 360°; `true`: sin ellas)
 * y `sheet`, si su ficha se puede ver (la que no se pudo armar no se promete). Un motor que se cae al cargar es una
 * carga que falló: no llegó a verse nada, así que no «se detuvo».
 * @param {unknown} error
 * @param {{ what?: string, prefix?: string, live?: boolean, load?: boolean, photos?: boolean | '360', sheet?: boolean }} [names]
 * @returns {{ text: string, reload: boolean, back: boolean, stays: boolean }}
 */
export function errorNotice(
  error,
  {
    what = 'El simulador 3D',
    prefix = 'Error en el simulador: ',
    live = false,
    load = false,
    photos = false,
    sheet = true,
  } = {},
) {
  const stopped = engineStopped(error) || (live && parkStalled(error));
  // el de un park que estaba en pantalla es un motor detenido aunque llegue con `load`
  if (load && !(live && stopped)) return loadNotice(error, what, photos, sheet);
  if (stopped)
    return {
      text: `${what} se detuvo. Recarga la página para volver a verlo.`,
      reload: true,
      back: false,
      stays: true,
    };
  const text = prefix + (/** @type {{ message?: string }} */ (error)?.message ?? String(error));
  return { text, reload: false, back: false, stays: false };
}

/**
 * El aviso de una carga que falló, por motivo. Ninguno lleva el texto técnico (va a la consola, de mano de quien
 * atrapa la carga):
 * - sin WebGPU (`webgpu`: el navegador no lo tiene, no hay adaptador, o el adaptador no da un dispositivo): este
 *   navegador o este dispositivo no puede mostrar el 3D, y recargar no lo cambia; dice lo que sí se puede ver (la
 *   ficha si se arma, y las fotos si la nave las tiene), sin botón;
 * - el layout que el motor no puede armar (`layout`): lo mismo, con su frase;
 * - la dirección que no es de una nave (`nave`, de la página): con la acción de volver a la lista;
 * - el diseño del enlace que no se lee (`link`, de la página): recargar da lo mismo, así que también va con la de
 *   volver a la lista;
 * - el plazo vencido (`timeout`), la carga cancelada (un `AbortError`) y cualquier otro (la descarga del motor que
 *   falló, la red que se cortó, un error o un pánico del motor): con la acción de recargar, que es lo que hay para
 *   hacer.
 * @param {unknown} error
 * @param {string} what
 * @param {boolean | '360'} photos
 * @param {boolean} sheet
 */
function loadNotice(error, what, photos, sheet) {
  const e = /** @type {{ code?: string, name?: string }} */ (error);
  const the = what[0].toLowerCase() + what.slice(1);
  const views = photos === '360' ? ', con sus vistas de 360°,' : '';
  const rest = !sheet
    ? photos
      ? ` Las fotos de la nave${views} se pueden ver igual: botón «Fotos».`
      : ''
    : photos
      ? ` La ficha y las fotos de la nave${views} se pueden ver igual: botones «Ficha» y «Fotos».`
      : ' La ficha de la nave se puede ver igual: botón «Ficha».';
  const notice = (text, reload = false, back = false) => ({ text, reload, back, stays: true });
  if (noWebGPU(error)) return notice(`Este navegador o este dispositivo no puede mostrar ${the}.${rest}`);
  if (e?.code === 'layout') return notice(`El plano de esta nave no se puede mostrar en 3D.${rest}`);
  if (e?.code === 'nave')
    return notice('Esta dirección no es la de ninguna nave. Vuelve a la lista para elegir una.', false, true);
  if (e?.code === 'link')
    return notice(
      'El diseño de este enlace no se puede abrir: el enlace llegó incompleto o dañado. Pide que te lo envíen de nuevo, o mira las naves.',
      false,
      true,
    );
  const again = 'Recarga la página para volver a intentarlo.';
  if (parkStalled(error)) return notice(`${what} no llegó a cargar. ${again}`, true);
  if (e?.name === 'AbortError') return notice(`La carga se canceló. ${again}`, true);
  return notice(`${what} no se pudo cargar. ${again}`, true);
}

/**
 * Lo que dice la ficha cuando no se pudo armar, sin el texto técnico (va a la consola): si lo que falló fue traer lo
 * que la arma (`fetch`: la red, el servidor), recargar puede arreglarlo; si es la nave la que no se deja dibujar, no.
 * @param {unknown} error
 */
export const sheetNotice = error =>
  /** @type {{ code?: string }} */ (error)?.code === 'fetch'
    ? 'La ficha no se pudo cargar. Recarga la página para volver a intentarlo.'
    : 'La ficha de esta nave no se puede mostrar.';

/**
 * Un botón de acción al final de `card`, una sola vez por cartel y por acción (`name`: su `data-` atributo);
 * devuelve el botón.
 * @param {HTMLElement} card
 * @param {string} name
 * @param {string} label
 * @param {() => void} act
 */
function addAction(card, name, label, act) {
  const had = card.querySelector(`button[data-${name}]`);
  if (had) return had;
  const b = card.ownerDocument.createElement('button');
  b.type = 'button';
  b.dataset[name] = '';
  b.textContent = label;
  b.onclick = () => act();
  card.append(b);
  return b;
}

/**
 * El botón «Recargar la página» al final de `card`, una sola vez por cartel; devuelve el botón.
 * @param {HTMLElement} card
 * @param {() => void} [reload]
 */
export const addReload = (card, reload = () => location.reload()) =>
  addAction(card, 'reload', 'Recargar la página', reload);

/**
 * El botón «Ver las naves» al final de `card` (a la lista de naves, la página de al lado), una sola vez por cartel;
 * devuelve el botón.
 * @param {HTMLElement} card
 * @param {() => void} [back]
 */
export const addBack = (card, back = () => location.assign('./')) => addAction(card, 'back', 'Ver las naves', back);

/**
 * El cartel del medio del visor: `status` (el cartel), `text` (su texto), `bar` (la barra de avance) y, si la página
 * la tiene, `said` (lo que un aviso le dice a un lector de pantalla: una región `role="status"` aparte del cartel).
 * - `set(t, done)`: el texto y, si se sabe, la barra (`done` de 0 a 1; sin ella, la barra se va); sin texto, el cartel
 *   se esconde. Es lo que dice el avance de algo que está pasando (la carga, un park que se arma, el recorrido que
 *   se prepara): textos del sitio, cortos y sabidos. La barra es un `progressbar` (sim.html): con medida lleva su
 *   `aria-valuenow` de 0 a 100, y sin ella no lo lleva (la que late donde no entra el texto: un avance sin medida).
 * - `note(t)`: un aviso que queda, con un texto que no es del sitio (el mensaje de un error del park): el cartel
 *   lleva la clase `notice`, y donde la hoja de estilos no tiene lugar para un texto cualquiera no lo dibuja.
 * - `said` lleva el texto de los avisos (`note`, `flash`) y nada más: el avance cambia varias veces por segundo y
 *   taparía todo lo demás. Va fuera del cartel porque el que no se dibuja sale del árbol de accesibilidad con lo
 *   que lleva adentro: con la ficha al lado el aviso espera para el ojo y se dice en el momento. Debajo de una capa
 *   que tapa la página la región queda inerte como el resto, y de ahí el navegador no anuncia nada: el aviso se
 *   escribe cuando la capa se cierra (`seen`). Se vacía cuando el aviso se va y cuando el cartel pasa a ser la
 *   alerta del motor detenido, que se dice sola.
 * - `flash(t)`: un aviso (`notice`) que se va solo a los 4 s (si no lo reemplazó otro). Los 4 s corren desde que se
 *   ve: si sale con el cartel sin dibujar (`drawn()` dice que no: debajo de una capa que tapa el 3D, o donde no
 *   hay lugar para su texto) espera, y `seen()` los arranca cuando el cartel vuelve a dibujarse.
 * - `seen()`: la página avisa que lo que tapa al cartel cambió (se cerró una capa, otro tamaño de ventana).
 * - `showStopped(error, live, load, photos, sheet)`: si `error` es el del motor detenido (o, con `live`, el plazo
 *   vencido de un park que estaba en pantalla; o, con `load`, cualquiera: es el de la carga), el cartel lo dice
 *   (`errorNotice`) con su acción si la tiene (recargar, o volver a la lista de naves), pasa a ser un `role="alert"`
 *   (un lector de pantalla lo lee en el momento, esté donde esté el foco) y queda así: lo que llegue después (el
 *   avance de una carga, otro aviso, el error de un botón que ya no tiene motor) no lo pisa ni lo esconde. Devuelve
 *   si lo era; con cualquier otro error no toca el cartel.
 * - `retell(photos, sheet)`: el cartel de una carga que falló, dicho de nuevo con lo que se supo después (las fotos
 *   que llegaron tarde, la ficha que al final no se armó); en cualquier otro cartel no hace nada.
 * - `focusAction()`: el foco, al botón del cartel que quedó puesto (el teclado queda en lo único que hay para hacer;
 *   sin botón, no lo mueve). Aparte de `showStopped`, para que la página lo pida cuando el cartel está al alcance:
 *   uno que salió debajo de una capa (inerte, o sin dibujar) no toma el foco hasta que la capa se cierra.
 * - `stopped()`: si el cartel ya dice que el motor se detuvo (lo que pregunta `whileRunning`).
 * @param {{ status: HTMLElement, text: HTMLElement, bar: HTMLElement, said?: HTMLElement | null }} card
 * @param {() => void} [reload]
 * @param {() => void} [back]
 * @param {() => boolean} [drawn] si el cartel se dibuja ahora (por defecto, siempre)
 */
export function statusCard({ status, text, bar, said = null }, reload, back, drawn = () => true) {
  let stopped = false;
  /** @type {HTMLElement | null} */
  let action = null;
  /** El aviso de 4 s que salió sin que el cartel se dibujara y todavía espera a verse (null: ninguno). */
  let unseen = null;
  /** El aviso que salió con `said` inerte (debajo de una capa que tapa la página) y todavía no se dijo. */
  let owed = null;
  /** Lo que `said` dice: el aviso, o nada. */
  const say = t => {
    if (!said) return;
    owed = t && said.hasAttribute('inert') ? t : null;
    said.textContent = owed == null ? t : '';
  };
  const put = (t, done, notice) => {
    text.textContent = t;
    status.hidden = !t;
    bar.hidden = done == null;
    const part = done == null ? NaN : Math.max(0, Math.min(1, done));
    if (done != null) bar.style.setProperty('--done', String(part));
    // sin medida (o con una que no es un número) no hay valor: un `progressbar` sin `aria-valuenow` no la tiene
    if (Number.isFinite(part)) bar.setAttribute('aria-valuenow', String(Math.round(part * 100)));
    else bar.removeAttribute('aria-valuenow');
    status.classList.toggle('notice', notice);
    // lo que había lo reemplaza esto: el aviso que esperaba a verse ya no está
    unseen = null;
    say(notice ? t : '');
  };
  const set = (t, done = null) => {
    if (!stopped) put(t, done, false);
  };
  const note = t => {
    if (!stopped) put(t, null, true);
  };
  const expire = t =>
    setTimeout(() => {
      if (text.textContent === t) set('');
    }, 4000);
  const flash = t => {
    if (stopped) return;
    put(t, null, true);
    if (drawn()) expire(t);
    else unseen = t;
  };
  const seen = () => {
    if (owed != null && !said.hasAttribute('inert')) say(owed);
    if (unseen == null || !drawn()) return;
    const t = unseen;
    unseen = null;
    expire(t);
  };
  /** @type {{ error: unknown, live: boolean, load: boolean } | null} */
  let told = null;
  const showStopped = (error, live = false, load = false, photos = false, sheet = true) => {
    const notice = errorNotice(error, { live, load, photos, sheet });
    if (!notice.stays) return false;
    // antes del texto: lo que se anuncia es el cambio dentro de un `alert` que ya lo es
    status.setAttribute('role', 'alert');
    set(notice.text);
    if (notice.reload) action = addReload(status, reload);
    else if (notice.back) action = addBack(status, back);
    stopped = true;
    told = { error, live, load };
    return true;
  };
  const retell = (photos = false, sheet = true) => {
    if (!told?.load) return;
    const { text: now } = errorNotice(told.error, { ...told, photos, sheet });
    if (text.textContent !== now) text.textContent = now;
  };
  const focusAction = () => action?.focus({ preventScroll: true });
  return { set, note, flash, seen, showStopped, retell, focusAction, stopped: () => stopped };
}

/**
 * Resuelve cuando lo que la página dice ahora ya está pintado: pasado el próximo cuadro de animación, en la tarea que
 * le sigue (el cuadro ya se pintó). Va antes de pedirle al park un trabajo largo (`setLayout`): el motor lo toma en su
 * cuadro siguiente, y en una máquina lenta ese cuadro le lleva a la GPU más de un minuto, en el que el navegador no
 * le da ningún otro a la página. El cartel que no se pintó antes («Armando…») no se vería hasta que el park nuevo ya
 * está: quien mira tendría la imagen quieta y ningún aviso. Sin `requestAnimationFrame` (fuera de un navegador)
 * resuelve enseguida.
 * @returns {Promise<void>}
 */
export const painted = () =>
  new Promise(done => {
    if (typeof requestAnimationFrame !== 'function') done();
    else requestAnimationFrame(() => setTimeout(done, 0));
  });

/**
 * Lo que la página le pregunta al park en cada cuadro sin que nadie toque nada (las etiquetas): `step` corre en cada
 * `requestAnimationFrame` mientras haya motor. Cuando `stopped()` dice que se detuvo, `end` corre una vez y no se
 * pide ningún cuadro más. Un motor detenido contesta igual lo que se le pregunta, así que sin esto las etiquetas
 * seguían detrás del cartel (unas 85 llamadas a `project` por cuadro: 34 000 en 40 s). Lo que la página haga por su
 * cuenta en cada cuadro contra el park va por acá.
 * @param {() => boolean} stopped
 * @param {() => void} step
 * @param {() => void} [end]
 */
export function whileRunning(stopped, step, end = () => {}) {
  const frame = () => {
    if (stopped()) return end();
    requestAnimationFrame(frame);
    step();
  };
  requestAnimationFrame(frame);
}
