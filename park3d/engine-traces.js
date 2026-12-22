// Lo que el motor Rust deja registrado en el navegador al arrancar su ciclo, para sacarlo de la página si se cae.
//
// El motor corre dentro del event loop de winit, que al arrancar pone sus oyentes en `window`, `document` y el canvas
// (el puntero, la rueda, las teclas, el foco, la visibilidad), escucha `matchMedia` y observa el canvas (su tamaño y
// si está a la vista). Cuando el motor sale por las buenas (`dispose`), winit los saca. Tras un pánico no: el ciclo no
// sale (`panic = "abort"`), y la página queda con los oyentes de un motor caído, que con cada movimiento del ratón
// vuelven a entrar al `.wasm` (y pueden tirar otro error). Desde fuera del `.wasm` no hay cómo pedirle a winit que
// los saque, así que se anotan cuando los pone y los saca el paquete.
//
// Se anotan sin mirar quién llama: el `.wasm` avisa `onRun(true)` justo antes de arrancar y `onRun(false)` justo
// después, en la misma tarea (crates/park3d-web/src/web.rs), y entre las dos llamadas no corre nada de la página.
// Solo en ese rato `addEventListener`, `MediaQueryList.addListener` y los constructores de `ResizeObserver` e
// `IntersectionObserver` pasan por acá; después quedan como estaban. Lo que winit registre más tarde (vuelve a
// escuchar `matchMedia` cuando cambia la escala de la pantalla) no queda anotado.
export function engineTraces() {
    const listeners = [];
    const queries = [];
    const observers = [];
    /** Deja el navegador como estaba antes de anotar (null: no se está anotando). */
    let restore = null;
    const start = () => {
        const undo = [];
        const targets = EventTarget.prototype;
        const add = targets.addEventListener;
        targets.addEventListener = function (type, listener, options) {
            listeners.push([this, type, listener, options]);
            add.call(this, type, listener, options);
        };
        undo.push(() => {
            targets.addEventListener = add;
        });
        // winit escucha `matchMedia` (el tema, la escala de la pantalla) con el `addListener` de antes
        const media = globalThis.MediaQueryList?.prototype;
        if (media) {
            const listen = media.addListener;
            media.addListener = function (change) {
                queries.push([this, change]);
                listen.call(this, change);
            };
            undo.push(() => {
                media.addListener = listen;
            });
        }
        const scope = globalThis;
        for (const name of ['ResizeObserver', 'IntersectionObserver']) {
            const Real = scope[name];
            if (typeof Real !== 'function')
                continue;
            // la misma clase, que además anota a cada observador que se crea
            scope[name] = class extends Real {
                constructor(...args) {
                    super(...args);
                    observers.push(this);
                }
            };
            undo.push(() => {
                scope[name] = Real;
            });
        }
        restore = () => {
            restore = null;
            for (const back of undo)
                back();
        };
    };
    const forget = () => {
        restore?.();
        listeners.length = queries.length = observers.length = 0;
    };
    return {
        recording(on) {
            if (!on)
                restore?.();
            else if (!restore)
                start();
        },
        remove() {
            restore?.();
            // en fase de captura o no, como se puso (`true` suelto dicho como objeto: Node no lo entiende al sacar)
            for (const [target, type, listener, options] of listeners)
                target.removeEventListener(type, listener, typeof options === 'boolean' ? { capture: options } : options);
            for (const [query, change] of queries)
                query.removeListener(change);
            for (const observer of observers)
                observer.disconnect();
            forget();
        },
        forget,
        get size() {
            return listeners.length + queries.length + observers.length;
        },
    };
}
//# sourceMappingURL=engine-traces.js.map