// Lo que winit le lee a cada evento del DOM que escucha, y si un evento lo tiene.
//
// winit (el backend web de la versión `WINIT`) recibe cada evento con un cast sin comprobar: su oyente de `keydown`
// trata lo que llegue como un `KeyboardEvent`, el de `pointerdown` como un `PointerEvent`. Un evento con ese nombre
// que no es de esa clase (un `new Event('keydown')` de un script, el que despacha un autocompletado, un `MouseEvent`
// llamado `pointerdown`) detenía el park: wasm-bindgen lee `code`, `key` y `pointerType` como textos sin atrapar nada
// (`undefined.length` tira dentro del `.wasm`, y para el guardia eso es el motor caído), winit hace `expect` sobre
// el botón de un `pointerdown` (un -1 es un pánico), y un `pagehide` hecho a mano le dice que la página se va: sale
// de su ciclo sin que nadie tire nada.
//
// El guardia (src/engine-guard.ts) le da al navegador, en lugar de cada oyente de winit, uno que primero mira el
// evento con lo de acá y no entra al `.wasm` si no tiene lo que winit le va a leer. Se mira por propiedad y no por
// clase ni por `isTrusted`: el evento de un autocompletado es de confianza y no tiene `code`, y un `KeyboardEvent`
// armado con el constructor de otro marco (un iframe) no es `instanceof` del de acá y sí tiene todo. Solo `pagehide`
// y `pageshow` se miran por `isTrusted`: nada más distingue al de verdad.
//
// La lista es la de winit `WINIT` (platform_impl/web: event_loop/runner.rs, web_sys/canvas.rs, web_sys/pointer.rs,
// web_sys/event.rs). Con otro winit hay que leerla otra vez: lo dice una prueba (src/engine-events.test.ts, por el
// `Cargo.lock` del motor) y el control del glue (scripts/engine-glue.mjs).
/** La versión de winit a la que corresponde la lista. */
export const WINIT = '0.30.13';
const text = (v) => typeof v === 'string';
const whole = (v) => Number.isInteger(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
/**
 * El botón más alto que winit lee como es: lo recibe en 16 bits con signo (`MouseEvent::button()` de web-sys), y uno
 * de 32768 en adelante le llega negativo (un `button` propio de 65535 es su -1).
 */
const TOP_BUTTON = 32767;
/** Una tecla: `key` y `code` son los dos textos que winit lee (el del canvas, los dos; el de la ventana, `code`). */
const key = (e) => text(e.key) && text(e.code);
/**
 * Un evento de puntero: el tipo (`pointerType`, un texto: «mouse», «touch», «pen» o vacío), su número, la posición
 * (con una que no es un número la cámara recibe `NaN`) y el botón, un entero desde `least` hasta `TOP_BUTTON`: winit
 * hace `expect` sobre el de `pointerdown` y `pointerup` (que no puede ser -1, «ninguno») y sobre uno menor que -1 en
 * cualquiera, y eso es lo que lee de uno más alto.
 */
const pointer = (e, least) => text(e.pointerType) &&
    whole(e.pointerId) &&
    finite(e.offsetX) &&
    finite(e.offsetY) &&
    whole(e.button) &&
    e.button >= least &&
    e.button <= TOP_BUTTON;
const press = (e) => pointer(e, 0);
const other = (e) => pointer(e, -1);
const wheel = (e) => finite(e.deltaX) && finite(e.deltaY) && whole(e.deltaMode);
/**
 * El `pagehide` de verdad es el de una página que se va (o que el navegador guarda): con uno hecho a mano winit sale
 * de su ciclo con la página en pie.
 */
const trusted = (e) => e.isTrusted === true;
/**
 * Lo que mira a los eventos de los oyentes de una instancia del motor. `of(type)`: la comprobación de los eventos que
 * llegan a un oyente puesto para `type`, o null si winit no les lee nada con lo que pueda caerse (`focus`, `blur`,
 * `touchstart`, `contextmenu`, `visibilitychange`, y cualquier tipo que no sea de winit): esos oyentes quedan como
 * están.
 */
export function eventChecks() {
    /**
     * Ya pasó un `pointermove` sin botón con `getCoalescedEvents`. winit decide una vez si el navegador lo tiene, con
     * el primero que le llega, y desde ahí lo llama en todos: el que venga después sin esa función lo tiraría.
     */
    let coalesced = false;
    const move = (e) => {
        if (!other(e))
            return false;
        // con un botón (un «acorde») winit no pasa por ahí
        if (e.button !== -1)
            return true;
        const has = typeof e.getCoalescedEvents === 'function';
        if (!has && (coalesced || e.getCoalescedEvents !== undefined))
            return false;
        coalesced ||= has;
        return true;
    };
    const checks = {
        keydown: key,
        keyup: key,
        pointerdown: press,
        pointerup: press,
        pointermove: move,
        pointerover: other,
        pointerout: other,
        pointercancel: other,
        wheel,
        pagehide: trusted,
        pageshow: trusted,
    };
    return {
        of(type) {
            const check = Object.hasOwn(checks, type) ? checks[type] : undefined;
            if (!check)
                return null;
            return event => {
                try {
                    return check(event);
                }
                catch {
                    // nada (`null`, `undefined`), o una propiedad que tira al leerla: tampoco es lo que winit espera
                    return false;
                }
            };
        },
    };
}
//# sourceMappingURL=engine-events.js.map