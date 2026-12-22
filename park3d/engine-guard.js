// El guardia del motor Rust: se entera de que el `.wasm` se cayó aunque no haya pasado por su hook de pánico, y desde
// ahí no deja que nada vuelva a entrar.
//
// Un pánico de Rust lo avisa el motor (el hook de crates/park3d-web/src/web.rs). Lo que no pasa por el hook, no: una
// excepción de JS que tira una función del navegador que wasm-bindgen llama sin `catch` (`createBindGroup`,
// `createShaderModule`) y que atraviesa al `.wasm`, o una trampa sin pánico (sin memoria, `unreachable`). El cuadro
// queda cortado sin correr un solo destructor (lo que estaba tomado, tomado), el ciclo no pide otro cuadro, y la
// página quedaba con el canvas en negro, sin cartel y con los oyentes del motor puestos. Y después de cualquier caída,
// con pánico o sin él, lo que quedaba pendiente (promesas, temporizadores, cuadros pedidos) seguía entrando a un
// `.wasm` a medio correr: otros pánicos, otros errores sin atrapar.
//
// Cómo se distingue un error del motor de uno de la página: por dónde sale, no por cómo se llama ni por su pila. El
// guardia envuelve las funciones que exporta la instancia del `.wasm` del motor (todo lo que entra al `.wasm` pasa
// por una de ellas: la API, cada oyente, cada promesa, cada cuadro). Una excepción que sale de una de esas funciones
// atravesó la pila del motor: eso es el motor caído, sea una trampa (`WebAssembly.RuntimeError`), una excepción de
// una función importada o un desborde de pila. El error de un script de la página nunca sale por ahí (aunque sea un
// `RuntimeError` de otro `.wasm`), y lo que la página tira dentro de un oyente del park lo atrapa el motor. La única
// excepción que no cuenta es la que wasm-bindgen tira por su cuenta antes de correr nada del motor (un objeto ya
// liberado o tomado, una clausura ya soltada): pasa por su función importada `__wbindgen_throw`, se anota ahí, y
// vale solo al salir de la función que la tiró (si además atraviesa otra entrada al `.wasm`, cortó al motor).
// Los errores que la API devuelve (`Err`) los tira el glue después de que el `.wasm` volvió: no pasan por acá.
//
// Con el motor caído ninguna función exportada vuelve a entrar al `.wasm`: lo que llega solo desde el navegador (las
// clausuras de wasm-bindgen: oyentes, promesas, temporizadores, cuadros; y los destructores del recolector) no hace
// nada, y lo que se pide a propósito tira el error de la caída. Si la caída queda a mitad de otra entrada (una
// función importada que llamó de vuelta al `.wasm`), todo tira hasta que la pila del motor termina de salir.
//
// El guardia también se queda con los dispositivos de WebGPU que pide el motor (su función importada `requestDevice`)
// y los destruye en la caída: el motor ya no puede, y sus texturas y búferes quedaban tomados hasta recargar.
//
// Y mira los eventos que le llegan a winit. winit recibe cada evento del DOM con un cast sin comprobar, y uno con
// nombre de teclado o de puntero que no tiene lo que winit le lee (el `new Event('keydown')` de un script o de un
// autocompletado, un `MouseEvent` llamado `pointerdown`) tiraba dentro del `.wasm`: para el guardia, el motor caído.
// winit pone todos sus oyentes por una sola función importada del glue (`addEventListener`), y el guardia le da al
// navegador, en lugar de cada oyente, uno que primero mira el evento (src/engine-events.ts, la lista de lo que winit
// lee) y no entra al `.wasm` si no lo tiene; al sacarlo (`removeEventListener`) saca ese mismo.
//
// Para envolver las funciones exportadas hay que estar entre `WebAssembly.instantiateStreaming` y el glue de
// wasm-bindgen, que no deja otro lugar: desde que el glue arranca (`initGuarded`) hasta que hace su llamada, esa
// función pasa por acá, y solo la llamada con la respuesta del `.wasm` del motor se toca (las demás siguen de largo
// tal cual). Hecha la llamada, `WebAssembly` vuelve a quedar como estaba: la descarga y la compilación siguen sin
// nada en el medio. Si el servidor no da el tipo `application/wasm`, el glue pide la instancia otra vez con los bytes,
// por `WebAssembly.instantiate`: esa función se toca recién ahí, hasta esa segunda llamada. Las copias del paquete
// que haya en la página comparten un solo cambio (por una clave de `Symbol.for` en `globalThis`), que se deshace
// cuando ninguna espera ya su llamada.
//
// Cuando el guardia no se puede poner, el motor carga igual, como antes de que existiera (queda el hook de pánico
// solo), y se dice una vez por la consola: si `WebAssembly` no se deja cambiar (una página que congela sus globales),
// si no hay `instantiateStreaming`, o si el glue no tiene `__wbindgen_throw` con ese nombre. Los nombres del glue de
// los que depende los mira `glueProblems`, que corre sobre el glue de verdad en cada compilación del motor
// (scripts/web-build.sh) y en `pnpm test` cuando el glue está compilado; ahí mismo el glue de verdad se arranca bajo
// Node con `initGuarded` y un `.wasm` de mentira que exporta lo mismo que el de verdad, para ver que el guardia quede
// puesto y que, con el motor caído, ninguna clausura ni finalizador del glue tire ni entre al `.wasm`
// (scripts/engine-glue.mjs).
import { eventChecks, WINIT } from './engine-events.js?v=543ea68ebf08';
/**
 * Lo que entra solo desde el navegador: las clausuras de wasm-bindgen y los destructores del recolector. `CLOSURE` es
 * el nombre de la función exportada por la que entra una clausura (su puente): la comprobación del glue lo usa para
 * saber, de lo que exporta el `.wasm`, cuáles son los puentes (scripts/engine-glue.mjs).
 */
export const CLOSURE = /convert__closures_+invoke/;
const DESTROY = /^__wbindgen_destroy_closure$/;
const FREE = /^__wbg_\w+_free$/;
const unasked = (name) => CLOSURE.test(name) || DESTROY.test(name) || FREE.test(name);
const THROW = /^__wbg___wbindgen_throw_/;
const REQUEST_DEVICE = /^__wbg_requestDevice_/;
/** Por donde el motor (winit) pone y saca todos sus oyentes del DOM. */
const LISTENERS = [
    ['addEventListener', /^__wbg_addEventListener_/],
    ['removeEventListener', /^__wbg_removeEventListener_/],
];
/**
 * La forma de esas dos funciones en el glue: el blanco, el tipo (un texto del `.wasm`: puntero y largo) y el oyente.
 * El guardia se apoya en ella para saber a qué tipo de evento va cada oyente sin leer la memoria del `.wasm`.
 */
const listenShape = (method) => new RegExp(String.raw `\b__wbg_${method}_\w+: function\(\) \{ return handleError\(function \(arg0, arg1, arg2, arg3\) \{\s*arg0\.${method}\(getStringFromWasm0\(arg1, arg2\), arg3\);\s*\}, arguments\); \}`);
/**
 * Lo que el guardia necesita del glue de wasm-bindgen y no encuentra en su texto (vacío: está todo). Con otra versión
 * de wasm-bindgen los nombres pueden cambiar sin que nada más lo diga: el motor cargaría sin guardia, o con uno que
 * no suelta el dispositivo o que deja tirar a las clausuras pendientes.
 */
export function glueProblems(glue) {
    const imported = glue.match(/\b__wbg_\w+/g) ?? [];
    const exported = [...glue.matchAll(/\bwasm\.(\w+)/g)].map(m => m[1]);
    const problems = [];
    if (!imported.some(name => THROW.test(name)))
        problems.push(`no importa \`__wbindgen_throw\` con el nombre que espera el guardia (${THROW}): no habría guardia`);
    if (!imported.some(name => REQUEST_DEVICE.test(name)))
        problems.push(`no importa \`requestDevice\` con el nombre que espera el guardia (${REQUEST_DEVICE}): el dispositivo de WebGPU no se destruiría en una caída`);
    for (const [method, pattern] of LISTENERS) {
        const names = new Set(imported.filter(name => pattern.test(name)));
        const open = `los oyentes de winit quedarían sin mirar, y un evento hecho a mano con nombre de teclado o de puntero detendría el park (lo que se mira es la lista de winit ${WINIT}: src/engine-events.ts)`;
        if (!names.size)
            problems.push(`no importa \`${method}\` con el nombre que espera el guardia (${pattern}): ${open}`);
        else if (names.size > 1 || !listenShape(method).test(glue))
            problems.push(`su \`${method}\` ya no es una sola función importada de cuatro argumentos que hace \`arg0.${method}(getStringFromWasm0(arg1, arg2), arg3)\` (${[...names].join(', ')}): hay que leerla otra vez; ${open}`);
    }
    for (const [what, pattern] of [
        ['los puentes de las clausuras', CLOSURE],
        ['el destructor de las clausuras', DESTROY],
        ['los destructores de los objetos', FREE],
    ])
        if (!exported.some(name => pattern.test(name)))
            problems.push(`no llama a ${what} con el nombre que espera el guardia (${pattern}): lo pendiente tiraría después de una caída`);
    if (!/\bWebAssembly\.instantiateStreaming\(\s*\w+\s*,\s*\w+\s*\)/.test(glue))
        problems.push('no pide su instancia con `WebAssembly.instantiateStreaming(respuesta, imports)`: no habría guardia');
    return problems;
}
/**
 * Lo que contesta una clausura del motor caído: nada, con la forma en que el glue lee lo que devuelven las que pueden
 * fallar (`ret[1]`: el error, si lo hay).
 */
const NOTHING = Object.freeze([]);
/** El guardia y sus dos mitades: las funciones importadas que mira y las exportadas que envuelve. */
function engineGuard(fail) {
    let error = null;
    /** Las entradas al `.wasm` que están corriendo, una dentro de otra. */
    let depth = 0;
    const watchers = new Set();
    const devices = new Set();
    /** Lo que tiró wasm-bindgen por su cuenta y todavía no salió de la función exportada que lo tiró. */
    const own = new WeakSet();
    /**
     * Lo que se encontró en el glue: su `requestDevice` (sin él no hay dispositivo que destruir) y su
     * `addEventListener` (sin él los oyentes de winit quedan sin mirar).
     */
    const found = { device: false, listen: false };
    const events = eventChecks();
    /** Por oyente del motor y por tipo de evento, el que se le dio al navegador en su lugar. */
    const checked = new WeakMap();
    const destroy = (device) => {
        try {
            device.destroy();
        }
        catch {
            // ya destruido o perdido: no hay nada que soltar
        }
    };
    const die = (cause) => {
        if (error)
            return;
        error = fail(cause);
        for (const device of devices)
            destroy(device);
        devices.clear();
        for (const fn of [...watchers]) {
            try {
                fn(error);
            }
            catch (e) {
                console.error(e);
            }
        }
        watchers.clear();
    };
    const hold = (device) => {
        const d = device;
        if (typeof d?.destroy !== 'function')
            return;
        // pedido antes de la caída y entregado después: el motor ya no lo va a usar
        if (error)
            destroy(d);
        else {
            devices.add(d);
            // el que el motor destruye al salir (o se pierde) no se guarda
            void Promise.resolve(d.lost).then(() => devices.delete(d), () => devices.delete(d));
        }
    };
    /**
     * El oyente que va al navegador en lugar de `fn`, un oyente del motor para `type`: el que mira el evento antes de
     * entrar al `.wasm`. Siempre el mismo para el mismo par (el navegador no lo pone dos veces, y sacarlo es sacar
     * ese). `fn` tal cual si a ese tipo no hay nada que mirarle, o si se pregunta para sacar (`make` false) uno que
     * no se puso por acá.
     */
    const listener = (type, fn, make) => {
        if (typeof type !== 'string' || typeof fn !== 'function')
            return fn;
        const by = checked.get(fn) ?? new Map();
        const had = by.get(type);
        if (had || !make)
            return had ?? fn;
        const fits = events.of(type);
        if (!fits)
            return fn;
        const real = fn;
        const made = function (event) {
            return fits(event) ? real.call(this, event) : undefined;
        };
        checked.set(fn, by.set(type, made));
        return made;
    };
    /**
     * Lo que recibe la función importada del glue en lugar del blanco: algo con ese solo método, que pone (o saca) en
     * el blanco de verdad el oyente mirado. Así el tipo llega ya leído, como lo lee el glue.
     */
    const through = (target, method) => ({
        [method]: (type, fn, ...rest) => target[method](type, listener(type, fn, method === 'addEventListener'), ...rest),
    });
    /** Las funciones importadas del glue, con las que el guardia mira; null si no es un glue que conozca. */
    const imports = (all) => {
        if (typeof all !== 'object' || all === null)
            return null;
        let known = false;
        const out = {};
        for (const [space, fns] of Object.entries(all)) {
            if (typeof fns !== 'object') {
                out[space] = fns;
                continue;
            }
            const copy = { ...fns };
            for (const [name, f] of Object.entries(fns)) {
                if (typeof f !== 'function')
                    continue;
                const real = f;
                if (THROW.test(name)) {
                    known = true;
                    copy[name] = (...args) => {
                        try {
                            return real(...args);
                        }
                        catch (e) {
                            if (typeof e === 'object' && e !== null)
                                own.add(e);
                            throw e;
                        }
                    };
                }
                else if (REQUEST_DEVICE.test(name)) {
                    found.device = true;
                    copy[name] = (...args) => {
                        const pending = real(...args);
                        void Promise.resolve(pending).then(hold, () => { });
                        return pending;
                    };
                }
                else {
                    const method = LISTENERS.find(([, pattern]) => pattern.test(name))?.[0];
                    if (!method)
                        continue;
                    if (method === 'addEventListener')
                        found.listen = true;
                    copy[name] = (target, ...rest) => real(through(target, method), ...rest);
                }
            }
            out[space] = copy;
        }
        return known ? out : null;
    };
    const guarded = (name, real) => {
        const alone = unasked(name);
        return (...args) => {
            if (error) {
                if (alone && depth === 0)
                    return NOTHING;
                throw error;
            }
            depth++;
            try {
                return real(...args);
            }
            catch (e) {
                // lo de wasm-bindgen vale una vez: al salir de la función que lo tiró
                if (!(typeof e === 'object' && e !== null && own.delete(e)))
                    die(e);
                throw e;
            }
            finally {
                depth--;
            }
        };
    };
    /** La instancia con sus funciones exportadas envueltas (lo demás, la memoria y las tablas, tal cual). */
    const instance = (real) => {
        const exports = {};
        for (const [name, value] of Object.entries(real.exports))
            exports[name] = typeof value === 'function' ? guarded(name, value) : value;
        return Object.create(real, {
            exports: { value: Object.freeze(exports), enumerable: true },
        });
    };
    const guard = {
        get error() {
            return error;
        },
        onDeath(fn) {
            if (error)
                return () => { };
            watchers.add(fn);
            return () => {
                watchers.delete(fn);
            };
        },
        explain(told) {
            if (error)
                error = told;
        },
    };
    return { guard, imports, instance, found };
}
/** Dónde se encuentran las copias del paquete que haya en la página, para no cambiar `WebAssembly` una sobre otra. */
const KEY = Symbol.for('park3d.engine-guard.1');
let local = null;
function shared() {
    const there = globalThis[KEY] ?? local;
    if (there)
        return there;
    const made = {
        instantiateStreaming: { put: null, waiting: new Map() },
        instantiate: { put: null, waiting: new Map() },
    };
    local = made;
    try {
        Object.defineProperty(globalThis, KEY, { value: made, configurable: true });
    }
    catch {
        // un `globalThis` que no se deja tocar: esta copia sola
    }
    return made;
}
/**
 * Espera que el glue llame a `WebAssembly[name]` con `key` (la respuesta del `.wasm`, o sus funciones importadas), y
 * pone la función de acá en el medio si no estaba. false: no se puede (no existe, o `WebAssembly` no se deja cambiar).
 */
function expect(name, key, waiting) {
    const slot = shared()[name];
    const wa = WebAssembly;
    // (la que se puso antes y no se pudo sacar sirve mientras siga siendo la que está; si otro la tapó, va otra encima)
    if (!slot.put || wa[name] !== slot.put.ours) {
        const real = wa[name];
        if (typeof real !== 'function')
            return false;
        const ours = function (source, imports, ...rest) {
            const k = name === 'instantiateStreaming' ? source : imports;
            const w = k == null ? undefined : slot.waiting.get(k);
            // la llamada que se esperaba ya está hecha: no hace falta seguir en el medio
            if (w)
                forget(name, k);
            const mine = w?.(imports);
            if (!mine)
                return real.call(this, source, imports, ...rest);
            return real.call(this, source, mine.imports, ...rest).then(result => mine.done(result), (e) => {
                mine.failed();
                throw e;
            });
        };
        let put = false;
        try {
            put = Reflect.set(wa, name, ours) && wa[name] === ours;
        }
        catch {
            // congelado, o con un `set` que tira: no se puede
        }
        if (!put)
            return false;
        slot.put = { real, ours };
    }
    slot.waiting.set(key, waiting);
    return true;
}
/** Deja de esperar la llamada con `key`; si nadie más espera, `WebAssembly[name]` vuelve a ser la que estaba. */
function forget(name, key) {
    const slot = shared()[name];
    slot.waiting.delete(key);
    if (slot.waiting.size || !slot.put)
        return;
    const wa = WebAssembly;
    const { real, ours } = slot.put;
    try {
        // si otro la envolvió mientras tanto, o `WebAssembly` quedó congelado a mitad, la de acá queda donde está
        // pasando todo de largo (y sirve para el próximo arranque); se saca cuando se pueda
        if (wa[name] === ours && Reflect.set(wa, name, real) && wa[name] === real)
            slot.put = null;
    }
    catch {
        // ídem
    }
}
/** Los avisos de un guardia que no se pudo poner, o que quedó a medias: una vez cada uno. */
const warned = new Set();
function warn(message) {
    if (warned.has(message))
        return;
    warned.add(message);
    console.warn(message);
}
/**
 * Corre `init` (el arranque del glue de wasm-bindgen con `source`, la respuesta del `.wasm`) y devuelve el guardia de
 * la instancia que arma, o null si no se pudo poner (el motor carga igual, y se avisa por la consola). `fail(causa)`
 * arma el error de una caída a partir de lo que salió del `.wasm`. Lo que `init` rechace, se rechaza igual.
 */
export async function initGuarded(source, init, fail) {
    const parts = engineGuard(fail);
    /** El guardia, desde que la instancia del motor quedó envuelta. */
    const made = { guard: null };
    let why = 'el glue no pidió su instancia con la respuesta del `.wasm`';
    /** Las funciones importadas con las que se espera la segunda llamada del glue (sin `application/wasm`). */
    let again;
    /** Lo que devuelve `instantiate`, con la instancia del motor envuelta. */
    const done = (result) => {
        const r = result;
        if (result instanceof WebAssembly.Instance) {
            made.guard = parts.guard;
            return parts.instance(result);
        }
        if (!(r?.instance instanceof WebAssembly.Instance))
            return result;
        made.guard = parts.guard;
        return { module: r.module, instance: parts.instance(r.instance) };
    };
    const take = (first) => {
        return imports => {
            const mine = parts.imports(imports);
            if (!mine) {
                why = 'su glue no tiene `__wbindgen_throw` con el nombre que el guardia espera';
                return null;
            }
            return {
                imports: mine,
                done,
                failed() {
                    // sin el tipo `application/wasm` el glue pide la instancia otra vez, con los bytes y las mismas funciones
                    // importadas: recién ahí hace falta estar en `WebAssembly.instantiate`
                    if (first && again === undefined && expect('instantiate', imports, take(false)))
                        again = imports;
                },
            };
        };
    };
    const waiting = expect('instantiateStreaming', source, take(true));
    if (!waiting)
        why =
            typeof WebAssembly.instantiateStreaming === 'function'
                ? '`WebAssembly.instantiateStreaming` no se deja cambiar'
                : 'no hay `WebAssembly.instantiateStreaming`';
    try {
        await init();
    }
    finally {
        // lo que no se llegó a llamar (el arranque falló antes) no queda esperando
        if (waiting)
            forget('instantiateStreaming', source);
        if (again !== undefined)
            forget('instantiate', again);
    }
    if (!made.guard)
        warn(`park3d: el motor cargó sin su guardia (${why}): si se cae sin un pánico de Rust, el park no se entera y no hay cartel`);
    else {
        if (!parts.found.device)
            warn('park3d: el guardia del motor no encontró `requestDevice` en su glue: si el motor se cae, su dispositivo de WebGPU no se destruye');
        if (!parts.found.listen)
            warn('park3d: el guardia del motor no encontró `addEventListener` en su glue: un evento hecho a mano con nombre de teclado o de puntero puede detener el park');
    }
    return made.guard;
}
//# sourceMappingURL=engine-guard.js.map