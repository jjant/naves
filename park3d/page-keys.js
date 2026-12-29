/**
 * De quién es el teclado de la página: la única pregunta que hace lo que el park escucha en `window` (las teclas de
 * caminar que le pasa al motor y el atajo del cine: src/park-rust.ts y src/cinema-overlay.ts) antes de tomar una
 * tecla, y cuando el foco cambia de lugar. Una capa nueva de la página no necesita que nadie se acuerde de ella acá:
 * alcanza con que sea lo que la plataforma dice que es (`showModal()`, `aria-modal`, `inert`, `role="dialog"`).
 * @internal
 */
/** Hasta cuántos niveles se baja a buscar el panel de una capa que no tiene caja propia. */
const DEPTH = 3;
/**
 * ¿Se ve de verdad? Una capa cerrada puede seguir llevando su `aria-modal`: con `hidden` o `display: none`, invisible
 * (`visibility: hidden`, `opacity: 0`), sin tamaño, o corrida fuera de la ventana (un cajón que se cierra con un
 * `transform`). Ninguna de esas tapa al park.
 *
 * La que no tiene caja propia (sin tamaño, o de un píxel) tapa lo que tapen sus hijos, si no los recorta: un
 * envoltorio vacío con `aria-modal` y el panel desbordándolo es una capa abierta, y un texto solo para lectores de
 * pantalla (1 × 1 px con `overflow: hidden`) no lo es. Lo que esto no ve: un hijo `position: fixed` que se escapa del
 * recorte de un envoltorio sin tamaño, y un envoltorio con `display: contents`.
 */
function shown(el, depth = 0) {
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
        return false;
    const r = el.getBoundingClientRect();
    if (r.width * r.height > 1)
        return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
    if (depth >= DEPTH)
        return false;
    const { overflowX, overflowY } = getComputedStyle(el);
    if (overflowX !== 'visible' || overflowY !== 'visible')
        return false;
    for (const child of el.children)
        if (shown(child, depth + 1))
            return true;
    return false;
}
/**
 * ¿Hay una capa modal abierta encima del park de `canvas`? Un `<dialog>` abierto con `showModal()` o un elemento a la
 * vista con `aria-modal="true"` (lo que ARIA le pide a la capa que deja inerte al resto de la página: un visor de
 * fotos, una galería) que no contiene al canvas; o el canvas dentro de un elemento `inert`.
 * @internal
 */
export function underModal(canvas) {
    if (canvas.closest('[inert]'))
        return true;
    for (const el of document.querySelectorAll('dialog:modal,[aria-modal="true"]'))
        if (!el.contains(canvas) && shown(el))
            return true;
    return false;
}
/**
 * ¿El teclado es del park de `canvas` con el foco donde lo tiene `e` (una tecla, o el foco que acaba de entrar a un
 * elemento)? No mientras se escribe en un campo, ni con el foco dentro de un diálogo de la página que no es el del
 * park (`<dialog>`, `role="dialog"`: modal o no, ahí las flechas son suyas; un panel al lado del park no le saca el
 * teclado hasta que el foco entra en él), ni con una capa modal abierta encima ({@link underModal}): ahí el teclado
 * es de la capa (su Esc la cierra a ella, no saca al park del cine).
 * @internal
 */
export function keyForPark(canvas, e) {
    const t = e.target;
    if (t instanceof Element) {
        if (t.closest('input,select,textarea,[contenteditable]'))
            return false;
        const dialog = t.closest('dialog,[role="dialog"]');
        if (dialog && !dialog.contains(canvas))
            return false;
    }
    return !underModal(canvas);
}
//# sourceMappingURL=page-keys.js.map