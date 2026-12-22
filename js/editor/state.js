// El estado del editor de naves (editor.html): la nave que se dibuja, solo el edificio (`{ id, name, city?, shell }`,
// una `Nave` de docs/ESQUEMA.md, sin pista ni zonas), con deshacer/rehacer y su copia en localStorage. Lo comparten el
// dibujo (js/editor/draw*.js, que lo escribe) y el panel del park (js/editor/park*.js, que le pasa la nave a
// `autoLayout` cada vez que cambia). Contrato:
//
// - `getBuilding()`: la nave de ahora, congelada (no se toca: para cambiarla, una copia y `setBuilding`). Siempre es
//   una `Nave` del esquema; el contorno puede tener menos de 3 vértices solo mientras se dibuja de cero
//   (`isDrawn(b)`): ahí `autoLayout` no tiene qué armar.
// - `setBuilding(b, { undoable = true, live = false })`: la reemplaza y avisa. `undoable: false` no deja un paso para
//   deshacer (los cuadros de un arrastre después del primero); `live: true` = en medio de un gesto (arrastrando un
//   vértice): vienen más, conviene no correr nada caro hasta el aviso sin `live`, que llega al soltar. Una nave que
//   pasa una cota de largo del núcleo que la de antes no pasaba, o pasaba por menos (el vértice 65, un nombre de más
//   de 512 bytes), no entra: devuelve cuál, y quien la traía no sigue (`overLimits()`: todo lo que la nave de ahora
//   pasa, si se guardó así antes de que hubiera cotas; `overLimit()`: lo primero, que es lo que diría el núcleo).
// - `subscribe(fn)` → `unsubscribe`: `fn(building, { reason, live })` en cada cambio, con `reason` = `set`, `undo`,
//   `redo` o `load`.
// - `undo()`, `redo()`, `canUndo()`, `canRedo()`.
// - `save()` / `loadSaved()` / `clearSaved()`: la copia en localStorage (se guarda sola, sin `live`, ~0,3 s después de
//   cada cambio); `onSave(fn)` → `fn(building)` justo después de cada guardado, para lo que se guarda aparte y tiene
//   que ir con esa misma nave (dónde cae la imagen de fondo, en sus coordenadas); `exportJSON()` /
//   `parseBuilding(text)`: el JSON de la nave (importa también un layout entero: se queda con su nave).
import { allTooLong, clone, grown, MAX_TEXT, naveOf, rectangleBuilding, textTooBig, tooLong } from './draw-model.js?v=543ea68ebf08';

const KEY = 'naves-editor:building:v1';
const LIMIT = 200;

/** Congela el objeto entero (así un `b.shell.x = …` de quien lo lee falla en vez de cambiar la nave sin avisar). */
function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

const storage = (() => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // sin almacenamiento (Safari privado, sandbox)
  }
})();

/** La nave guardada en localStorage, o null. */
export function loadSaved() {
  try {
    const t = storage?.getItem(KEY);
    return t ? naveOf(JSON.parse(t)) : null;
  } catch (e) {
    console.warn('editor: no se pudo leer la nave guardada', e);
    return null;
  }
}

let building = deepFreeze(loadSaved() ?? rectangleBuilding(15, 40));
const past = [];
const future = [];
const subs = new Set();
let saveTimer = 0;

/** Si el contorno ya está cerrado (3 vértices o más): recién ahí hay una nave que armar. */
export const isDrawn = b => (b?.shell?.outline?.length ?? 0) >= 3;

export const getBuilding = () => building;

function emit(reason, live) {
  for (const fn of subs)
    try {
      fn(building, { reason, live });
    } catch (e) {
      console.error('editor: un suscriptor falló', e);
    }
  if (!live) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }
}

/**
 * Todo lo que la nave de ahora pasa de las cotas de largo del núcleo (`allTooLong`: lo que el import rechaza), en el
 * orden del núcleo; vacío casi siempre. Se calcula una vez por cambio (`setBuilding`, deshacer, rehacer).
 */
let over = allTooLong(building);
/** Lo primero que la nave de ahora pasa (lo que diría el núcleo), o `null`. */
export const overLimit = () => over[0] ?? null;
/** Todo lo que pasa: `[]` si nada. */
export const overLimits = () => over;

/**
 * Reemplaza la nave y avisa. Devuelve `null`, o **lo que la nave nueva pasa de una cota de largo del núcleo** (lo de
 * `allTooLong`: el vértice 65 del contorno, un nombre de más de 512 bytes) cuando eso no estaba ya en la de antes, o
 * estaba por menos (`grown`, que mira todo lo que hay de más y no solo lo primero): ahí la nave **no entra** (queda la
 * de antes, sin aviso a nadie) y quien la traía dice por qué, y no sigue como si hubiera entrado. El editor escribía
 * naves que su propio «Importar» rechazaba (cuarta revisión de rt4-walk-speed, hallazgo 1). Recorre la nave una vez
 * por cambio, también en cada cuadro de un arrastre.
 */
export function setBuilding(b, { undoable = true, live = false, reason = 'set' } = {}) {
  // la misma nave otra vez (un campo que se aplica con Enter y al salir) no deja un paso para deshacer
  if (b !== building && (live || JSON.stringify(b) !== JSON.stringify(building))) {
    const next = allTooLong(b);
    const long = grown(next, over);
    if (long) return long;
    over = next;
    if (undoable) {
      past.push(building);
      if (past.length > LIMIT) past.shift();
      future.length = 0;
    }
    building = deepFreeze(Object.isFrozen(b) ? b : clone(b));
  }
  emit(reason, live);
  return null;
}

export function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;

export function undo() {
  if (!past.length) return false;
  future.push(building);
  building = /** @type {any} */ (past.pop());
  over = allTooLong(building);
  emit('undo', false);
  return true;
}

export function redo() {
  if (!future.length) return false;
  past.push(building);
  building = /** @type {any} */ (future.pop());
  over = allTooLong(building);
  emit('redo', false);
  return true;
}

const saveHooks = new Set();
export function onSave(fn) {
  saveHooks.add(fn);
  return () => saveHooks.delete(fn);
}

/** Guarda la nave en localStorage (y lo de `onSave`, en el mismo momento); dice si pudo. */
export function save() {
  try {
    storage?.setItem(KEY, JSON.stringify(building));
  } catch (e) {
    console.warn('editor: no se pudo guardar la nave', e);
    return false;
  }
  for (const fn of saveHooks)
    try {
      fn(building);
    } catch (e) {
      console.warn('editor: no se pudo guardar lo que va con la nave', e);
    }
  return !!storage;
}

export function clearSaved() {
  storage?.removeItem(KEY);
}

/**
 * Reemplaza la nave por otra (una plantilla, una nave del sitio, un JSON importado): se puede deshacer. Devuelve lo de
 * `setBuilding`: `null`, o la cota de largo que la nave nueva pasa (y entonces no entró).
 */
export function loadBuilding(b) {
  return setBuilding(naveOf(b), { reason: 'load' });
}

/** El JSON de la nave, para exportar (con sangría: se lee y se corrige a mano). */
export const exportJSON = (b = building) => JSON.stringify(b, null, 2) + '\n';

/**
 * La nave de un JSON (una nave o un layout entero, del que se queda con la nave). Lanza si no es una, y si el núcleo
 * no la va a leer por su tamaño: un texto de más de 4 MiB (sin leerlo), una lista con más elementos que su cota o un
 * texto o una clave de más bytes que la suya, con las palabras del núcleo (`shell.outline tiene 300 elementos: más de
 * 64`, `shell.existing[0].label mide 30000 bytes: más de 4096`).
 */
export function parseBuilding(text) {
  // (un texto mide en bytes lo que tiene de largo o más: solo se cuentan si puede pasar la cota)
  const bytes = text.length * 3 > MAX_TEXT ? new TextEncoder().encode(text).length : text.length;
  if (bytes > MAX_TEXT) throw new Error(textTooBig(bytes));
  let v;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new Error(`no es JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  const long = tooLong(v);
  if (long) throw new Error(long.msg);
  return naveOf(v);
}
