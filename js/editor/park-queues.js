// Las colas del panel del park del editor (park-panel.js) con sus tres Workers, y el aviso de otra publicación del
// sitio (site-id.js). Sin DOM: el panel le pasa lo que toca de la página (`show`), y los tests lo corren en Node con
// Workers de mentira (`make`), que es donde se ve que cada cola compara el id de su Worker y que el aviso recibe lo
// que pregunta (antes esto vivía en park-panel.js y en park.js, que ningún test monta: revisión de la pasada 18,
// L27-4 y L28-1).
import { createWorkerQueue } from './park-client.js?v=543ea68ebf08';
import { mixedNotice, savesOf, stampOf } from './site-id.js?v=543ea68ebf08';

/** Dónde queda, en la pestaña (`sessionStorage`), la mezcla que el aviso mostró. */
export const MARK_KEY = 'naves-editor:mixed:v1';
/** Cuánto vale esa marca, en ms: lo que el navegador guarda un archivo de Pages (`max-age=600`). */
export const MARK_MS = 600_000;

/**
 * La marca de la mezcla que la página mostró, para saber después de recargar si la recarga no alcanzó (revisión de la
 * pasada 18, L27-2: con el archivo de antes guardado bajo el id nuevo el botón traía el mismo aviso hasta 10 minutos,
 * y pedía recargar otra vez). Lleva los dos ids de la mezcla y la hora. Solo vale para ESA mezcla y por `MARK_MS`:
 * otra publicación en esos minutos es otra mezcla, y ahí recargar sí arregla. Va en `sessionStorage`, que es de la
 * pestaña: la que no recargó no la ve; una pestaña restaurada o duplicada la trae, y vale lo mismo (misma mezcla,
 * misma edad).
 *
 * `storage()` da el almacenamiento y `now()` la hora en ms (los tests pasan los suyos). Todo lo que lo toca, también
 * pedirlo (`window.sessionStorage` tira con los datos del sitio bloqueados), va adentro de un `try`: una marca que no
 * se puede escribir, leer o entender es como si no hubiera.
 */
export function reloadMark({ storage = () => globalThis.sessionStorage, now = () => Date.now() } = {}) {
  return {
    /** ¿Hay una marca de esta misma mezcla (`{ asked, own }`) de hace entre 0 y `MARK_MS`? Una del futuro no vale. */
    matches(pair) {
      try {
        const m = JSON.parse(storage().getItem(MARK_KEY));
        const age = now() - m.at;
        return m.asked === pair.asked && m.own === pair.own && typeof m.at === 'number' && age >= 0 && age <= MARK_MS;
      } catch {
        return false;
      }
    },
    /** Deja la marca de `pair` con la hora de ahora; dice si pudo. */
    write(pair) {
      try {
        storage().setItem(MARK_KEY, JSON.stringify({ asked: pair.asked, own: pair.own, at: now() }));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Las tres colas (park-client.js) del panel: `exact` (park-worker.js, el park exacto), `follow` (park-follow-worker.js,
 * el que sigue el dibujo; null sin él) y `walk` (park-walk-worker.js, lo que se camina).
 *
 * `worker`, `walkWorker` y `followWorker`: el Worker de cada una, o una función que lo crea, si se lo pasan al panel
 * (los tests y las pruebas en Chromium). Sin eso, el de la página: `make(url)` con `exactUrl`, `walkUrl` y
 * `followUrl` (sin `followUrl` ni `followWorker`, nadie sigue el dibujo). `onBusy`, `onExact(r, job)`, `onFollow(r)`,
 * `onWalk(r, job)` y `onWalkPartial(r)`: lo que el panel hace con cada cosa. `show(texto, press)`: muestra el aviso
 * con su botón, que al apretarse llama a `press`. `reload`: recarga la página. `storage` y `now`: los de
 * `reloadMark`.
 */
export function createParkQueues({
  store,
  worker,
  walkWorker,
  followWorker = null,
  exactUrl,
  walkUrl,
  followUrl = null,
  onBusy,
  onExact,
  onFollow,
  onWalk,
  onWalkPartial,
  show,
  make = url => new Worker(url, { type: 'module' }),
  reload = () => globalThis.location.reload(),
  storage,
  now,
}) {
  // los workers (o cómo crearlos: así un worker caído se reemplaza y el pedido en curso se puede cortar)
  const spawnOf = (w, fresh) => (typeof w === 'function' ? w : w ? null : fresh);
  const workerOf = w => (w && typeof w !== 'function' ? w : undefined);
  // La página dice cuando el archivo de un worker es de otra publicación del sitio que ella (site-id.js, con lo que se
  // compara y lo que no). El id de build de esta página es el sello de la URL con que arranca cada worker; solo para
  // los que arma ella (uno que le pasan, los tests y las pruebas en Chromium, no lleva sello). El worker que contesta
  // con otro id, o sin ninguno, es de otra publicación: su cola no le pide nada más (park-client.js) y la página lo
  // avisa una vez, con «Recargar la página». Los demás workers siguen como están. El aviso dice «el dibujo está
  // guardado» solo con el dibujo ya escrito: lo escribe en ese momento (`store.save`: el guardado solo va 0,3 s después
  // de cada cambio, y esa respuesta llega antes), y el botón lo escribe otra vez antes de recargar. Si no se pudo
  // escribir, el aviso lo dice, con lo que vuelve al recargar (`store.loadSaved`: el último guardado, o el rectángulo
  // con que el editor abre)
  const siteOfOwn = (w, url) => (w ? null : stampOf(url));
  // La recarga que no alcanzó: cuando el aviso se muestra queda la marca de esa mezcla (`reloadMark`; así vale
  // también para quien recarga con el botón del navegador), y si al mostrarse ya había una de la misma mezcla, el
  // aviso dice que la recarga no alcanzó. Se lee antes de escribirla. El botón: el dibujo, la marca con la hora de
  // ese momento, y la recarga, que va siempre (ni un guardado ni un almacenamiento que tiran la frenan)
  const mark = reloadMark({ storage, now });
  let told = null;
  const tellMixed = mixedNotice({
    ...savesOf(store),
    again: pair => {
      told = pair;
      const same = mark.matches(pair);
      mark.write(pair);
      return same;
    },
    show: text =>
      show(text, () => {
        try {
          store.save?.();
        } catch {
          // (lo dijo el aviso: lo que no se pudo escribir no vuelve)
        }
        mark.write(told);
        reload();
      }),
  });
  const eQueue = createWorkerQueue({
    worker: workerOf(worker),
    spawn: spawnOf(worker, () => make(exactUrl)),
    name: 'park',
    onBusy,
    onResult: onExact,
    site: siteOfOwn(worker, exactUrl),
    onMixed: tellMixed,
  });
  // el que sigue el dibujo: P de la posición más nueva en su worker, solo si el editor lo trae (no para los tests). El
  // de la página se arma acá con su URL, y su id es el sello de esa misma URL: no hay dos lugares que puedan decir
  // cosas distintas
  const follow = followWorker ?? (followUrl ? () => make(followUrl) : null);
  const fQueue = follow
    ? createWorkerQueue({
        worker: workerOf(follow),
        spawn: typeof follow === 'function' ? follow : null,
        name: 'park que sigue el dibujo',
        onResult: onFollow,
        site: siteOfOwn(followWorker, followUrl),
        onMixed: tellMixed,
      })
    : null;
  const wQueue = createWorkerQueue({
    worker: workerOf(walkWorker),
    spawn: spawnOf(walkWorker, () => make(walkUrl)),
    name: 'chequeo de circulación',
    onBusy,
    onResult: onWalk,
    onPartial: onWalkPartial,
    site: siteOfOwn(walkWorker, walkUrl),
    onMixed: tellMixed,
  });
  return { exact: eQueue, follow: fQueue, walk: wQueue };
}
