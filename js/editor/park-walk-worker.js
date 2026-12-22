// El worker de lo que se camina del editor (editor.html): `walkabilityReport` del núcleo Rust (~1 s) sobre el park
// exacto que se muestra, fuera del hilo de la página y aparte del worker del park (park-worker.js), así medir un park
// no frena el siguiente. Con `createAutoLayoutSession` en el paquete, `finish`: lo que autoLayout hace después de armar
// el park (medirlo y lo que sale de eso) y el informe de esa medición, con el park final (park-run.js, `runWalk`);
// antes, lo que se camina en el park del exacto, apenas se mide (`partial`: `finish` ya no lo mide otra vez).
// Cada respuesta lleva el `layoutHash` del park que midió: la página la muestra como la de ahora solo si es la del park
// que está en el plano (park-panel.js). Lo demás, como park-worker.js.
import { createHandler, tagOf } from './park-run.js?v=543ea68ebf08';
import { serve, siteOf } from './site-id.js?v=543ea68ebf08';

// de qué publicación del sitio es este archivo y con cuál lo pidió la página (site-id.js): si son dos, no trabaja (ni
// baja el núcleo) y lo dice en cada respuesta
const site = siteOf(self.location?.href, new URL('./park-walk-worker.js?v=543ea68ebf08', import.meta.url));
const api = site.mixed
  ? null
  : Promise.all([
      import('../../park3d/autolayout.js?v=543ea68ebf08'),
      import('../../park3d/validate.js?v=543ea68ebf08'),
      import('../../park3d/plan.js?v=543ea68ebf08'),
    ]).then(([a, v, p]) => ({
      session: typeof a.createAutoLayoutSession === 'function' ? a.createAutoLayoutSession() : null,
      walkabilityReport: v.walkabilityReport,
      slopeFrame: p.slopeFrame,
    }));
api?.catch(() => {}); // el error lo contesta cada pedido
// lo que se camina en el park del exacto sale apenas se mide (`partial`), antes de lo que hace `finish` después
const answer = serve(site, api ? createHandler(api) : null, tagOf);

self.onmessage = ({ data }) => answer(data, m => self.postMessage(m));
