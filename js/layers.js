// Las capas del visor (sim.html): la ficha, la galería de fotos y el visor 360°, en una pila.
//
// Una capa abierta es un diálogo (`role="dialog"`) y Esc cierra la de arriba y nada más. Hay dos clases, y cuál es
// cada una lo dice su `modal` con lo que la capa mide en ese momento (al abrirla, al cerrar otra, al cambiar el tamaño
// de la ventana):
// - modal: tapa la página (la galería, el visor 360°, la ficha en una pantalla angosta). Lleva `aria-modal="true"`, el
//   resto de la página queda `inert` (ni Tab ni Enter llegan a lo que tiene debajo), el foco entra a la capa y al
//   cerrarla vuelve a quien la abrió. createPark no toma el teclado de la página mientras tanto (src/page-keys.ts mira
//   `inert` y `aria-modal`; README del paquete, la opción `keyboard`). Si deja de ser modal sin cerrarse (la ventana
//   se ensancha y la ficha pasa a estar al lado), el foco que la página le había metido vuelve a quien lo tenía: con
//   el foco dentro del panel el park no oye las teclas.
// - no modal: un panel al lado del park, que se sigue viendo y manejando (la ficha en una pantalla ancha). No toca el
//   resto de la página ni el foco: el park sigue con el teclado, salvo cuando el foco está dentro del panel (ahí las
//   flechas lo desplazan a él; src/page-keys.ts mira `role="dialog"`).
// Cerrada, una capa no es un diálogo y queda `inert`: sus botones no están en el orden de Tab aunque solo esté
// corrida fuera de la pantalla. Una capa nueva se abre con `layer()` y queda cubierta;
// apps/naves/scripts/ui-check.mjs lo prueba en el navegador con las tres de hoy.
// Por encima de todas va lo que la página tiene que poder decir siempre (`keepAbove`: el cartel de que el motor se
// detuvo, con su botón de recargar): no queda inerte debajo de una modal, el foco que tiene no se lo saca una capa, y
// mientras está la modal no lleva `aria-modal` (ese atributo dice que fuera de la capa no hay nada, y el cartel está
// fuera; el resto de la página sigue `inert`).
// Con una modal abierta el foco está en ella, en una capa abierta después o en lo de arriba: si al cerrar una capa
// queda en otro lado (quien la abrió quedó inerte debajo de una ficha que pasó a ser modal mientras tanto), entra a
// la modal.

/** Todas las capas, y las abiertas con la de arriba al final. */
const layers = [];
const stack = [];
/** Lo que quedó `inert` por la capa modal de arriba, para devolverlo cuando se cierre. */
const held = new Set();
/** Lo que va por encima de las capas: nunca queda inerte por una modal (`keepAbove`). */
const above = new Set();

const set = (el, name, value) => (value == null ? el.removeAttribute(name) : el.setAttribute(name, value));

/** ¿`el` tapa entero a `under`? Con lo que miden en el layout (un `transform` de entrada no cuenta). */
export const covers = (el, under) => el.offsetWidth >= under.offsetWidth && el.offsetHeight >= under.offsetHeight;

/** La capa modal de más arriba, si hay alguna abierta. */
const topModal = () => stack.findLast(l => l.modal) ?? null;

/** ¿El foco está donde la modal `top` lo deja estar: en ella, en una capa abierta después o en lo de arriba? */
function focusKept(top) {
  const at = document.activeElement;
  return stack.slice(stack.indexOf(top)).some(l => l.el.contains(at)) || [...above].some(el => el.contains(at));
}

/** Deja cada capa y el resto de la página como le toca con la pila de ahora. */
function sync() {
  for (const el of held) el.removeAttribute('inert');
  held.clear();
  for (const l of layers) {
    const open = stack.includes(l);
    l.modal = open && l.isModal();
    set(l.el, 'role', open ? 'dialog' : null);
    set(l.el, 'aria-modal', l.modal && !above.size ? 'true' : null);
    set(l.el, 'inert', open ? null : '');
  }
  const top = topModal();
  if (!top) return;
  // quedan la modal de arriba y lo que se abrió después de ella; lo demás de la página, inerte
  const kept = new Set(stack.slice(stack.indexOf(top)).map(l => l.el));
  for (let el = top.el; el.parentElement; el = el.parentElement)
    for (const other of el.parentElement.children)
      if (other !== el && !kept.has(other) && !above.has(other) && !other.hasAttribute('inert')) {
        other.setAttribute('inert', '');
        held.add(other);
      }
}

/**
 * `el` pasa por encima de las capas y ahí se queda: una modal abierta (ahora o después) no lo deja inerte, y lleva
 * `data-above-layers` para que la hoja de estilos lo dibuje arriba de ellas. Para el cartel de que el motor se detuvo:
 * si pasa con la galería o la ficha angosta abiertas, «Recargar la página» tiene que poder alcanzarse sin cerrarlas,
 * y un lector de pantalla tiene que poder leerlo: desde acá las modales no llevan `aria-modal`.
 */
export function keepAbove(el) {
  above.add(el);
  el.setAttribute('data-above-layers', '');
  if (held.delete(el)) el.removeAttribute('inert');
  for (const l of stack) l.el.removeAttribute('aria-modal');
}

/**
 * El foco, a la capa (a ella misma: un Enter que sigue apretado no le aprieta «Cerrar»), y quién lo tenía (`from`),
 * para devolvérselo si la capa deja de ser modal sin cerrarse.
 */
function focusIn(l, from = document.activeElement) {
  l.from = from;
  if (!l.el.hasAttribute('tabindex')) l.el.setAttribute('tabindex', '-1');
  l.el.focus({ preventScroll: true });
}

/**
 * La capa dejó de ser modal sin cerrarse: el foco que la página le había metido (`focusIn`) y que sigue adentro
 * vuelve a quien lo tenía; si ese ya no lo puede tomar, sale igual de la capa. El que puso el visitante (ya estaba
 * adentro cuando pasó a ser modal) o el que ya salió no se tocan.
 */
function focusOut(l) {
  const from = l.from;
  l.from = null;
  if (!from || !l.el.contains(document.activeElement)) return;
  from.focus?.({ preventScroll: true });
  if (l.el.contains(document.activeElement)) document.activeElement.blur?.();
}

/**
 * Una capa sobre `el`: `show` y `hide` la ponen y la sacan de la vista (una clase del body, `hidden`) y hacen lo que
 * además pasa al abrirla y al cerrarla; `modal` dice si en ese momento tapa la página (por defecto, sí). Devuelve
 * `{ open, close, toggle, isOpen }`; `close` es también lo que hace Esc con la capa de arriba.
 */
export function layer(el, { show, hide, modal = () => true }) {
  /** Quién tenía el foco cuando se abrió. */
  let opener = null;
  const self = {
    el,
    isModal: modal,
    modal: false,
    /** Quién tenía el foco cuando la página se lo metió a la capa (null: no se lo metió, o ya lo devolvió). */
    from: null,
    api: {
      isOpen: () => stack.includes(self),
      open() {
        if (stack.includes(self)) return;
        opener = document.activeElement;
        stack.push(self);
        show();
        sync();
        if (self.modal) focusIn(self, opener);
      },
      close() {
        const i = stack.indexOf(self);
        if (i < 0) return;
        stack.splice(i, 1);
        // el foco que estaba adentro vuelve a quien la abrió (el de afuera no se toca)
        const inside = el.contains(document.activeElement);
        hide();
        sync();
        if (inside) opener?.focus?.({ preventScroll: true });
        // quien la abrió puede haber quedado inerte debajo de una modal (la ficha, que pasó a tapar la página con
        // esta capa abierta): el foco no queda en `body`, entra a esa modal
        const top = topModal();
        if (top && !focusKept(top)) focusIn(top, top.from ?? opener ?? document.activeElement);
        opener = null;
        self.from = null;
      },
      toggle() {
        if (stack.includes(self)) self.api.close();
        else self.api.open();
      },
    },
  };
  layers.push(self);
  sync();
  return self.api;
}

/** ¿Hay alguna capa abierta? */
export const layerOpen = () => stack.length > 0;

// Esc cierra la capa de arriba y solo eso. En la captura de `window` y sin dejar seguir a la tecla: para cuando la
// vieran los demás la capa ya no está, y el park saldría del cine con el mismo Esc que la cerró. Una pulsación, una
// capa: la repetición de la tecla que sigue apretada no cierra la siguiente.
addEventListener(
  'keydown',
  e => {
    if (e.code !== 'Escape' || !stack.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) stack.at(-1).api.close();
  },
  true,
);

// Con otro tamaño de ventana una capa puede pasar a tapar la página o dejar de taparla (la ficha, al girar el
// teléfono): la que pasa a ser modal se queda con el foco, y la que deja de serlo lo devuelve. El foco que está en lo
// de arriba («Recargar la página») no se toca.
addEventListener('resize', () => {
  const were = stack.filter(l => l.modal);
  const before = topModal();
  sync();
  for (const l of were) if (!l.modal) focusOut(l);
  const top = topModal();
  if (top && top !== before && !focusKept(top)) focusIn(top);
});
