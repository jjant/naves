/**
 * Núcleo Rust → WebAssembly (`crates/park3d-core`), con tipos.
 *
 * `loadCore()` carga el `.wasm` una sola vez y devuelve funciones síncronas. En el navegador lo pide
 * con `fetch` y lo compila en streaming (los bundlers ven el `new URL(…, import.meta.url)` y copian el
 * archivo solos); en Node lo lee del disco.
 *
 * ```ts
 * import { loadCore } from '@snowpark-bcn/park3d/core';
 * const core = await loadCore();
 * const { errors, warnings, info } = core.validateLayout(layout); // lo mismo que validateLayout(layout)
 * const { layout: park, issues } = core.autoLayout(nave, { lanes: 3 }); // lo mismo que autoLayout(nave, …)
 * ```
 *
 * El `.wasm` viene compilado en `pkg/` (versionado): quien usa el paquete no necesita Rust. `validateLayout`,
 * `layoutIssues` y `autoLayout` de la entrada principal son este mismo núcleo (la entrada lo carga al importarse).
 */
import init, { SlopeFrameHandle, autoLayoutExactJson as wasmAutoLayoutExactJson, autoLayoutFanoutJobsJson as wasmAutoLayoutFanoutJobsJson, autoLayoutFanoutPlansJson as wasmAutoLayoutFanoutPlansJson, autoLayoutFanoutStepJson as wasmAutoLayoutFanoutStepJson, autoLayoutFinishJson as wasmAutoLayoutFinishJson, autoLayoutFirstJson as wasmAutoLayoutFirstJson, autoLayoutForget as wasmAutoLayoutForget, autoLayoutMeasureJson as wasmAutoLayoutMeasureJson, autoLayoutPendingJson as wasmAutoLayoutPendingJson, autoLayoutJson as wasmAutoLayoutJson, autoLayoutProvisionalJson as wasmAutoLayoutProvisionalJson, edgeFrameFlat as wasmEdgeFrameFlat, evacuationWalkJson as wasmEvacuationWalkJson, insidePolyFlat as wasmInsidePolyFlat, layoutIssuesJson as wasmLayoutIssuesJson, maxPlatformHeight as wasmMaxPlatformHeight, planSvgJson as wasmPlanSvgJson, preconditionErrorsJson as wasmPreconditionErrorsJson, programChecksJson as wasmProgramChecksJson, programJson as wasmProgramJson, roofModelJson as wasmRoofModelJson, validateLayoutJson as wasmValidateLayoutJson, version as wasmVersion, walkabilityReportJson as wasmWalkabilityReportJson, } from '../pkg/park3d_core.js?v=543ea68ebf08';
import * as wasmExports from '../pkg/park3d_core.js?v=543ea68ebf08';
import { jsonFloor, MAX_TEXT } from './json-floor.js?v=543ea68ebf08';
/** Error del núcleo: layout sin la estructura del esquema, `.wasm` que no se pudo cargar o que falló. */
export class CoreError extends Error {
    name = 'CoreError';
}
let pending;
/** Puesto si el `.wasm` hizo trap: desde ahí el núcleo no se usa más (ver `validateLayoutJson`). */
let broken;
/**
 * `autoLayoutProbeJson` del `.wasm` de la sonda (feature `probe` de park3d-core); el de `pkg/` no lo exporta. Se busca
 * recién cuando alguien pide la sonda: sin ella, el módulo del `.wasm` se usa como siempre. Y por un nombre que se arma
 * al correr, no como `wasmExports.autoLayoutProbeJson`: con eso, quien empaqueta el paquete veía un aviso por un
 * export que no está («Import `autoLayoutProbeJson` will always be undefined», rolldown / Vite 8).
 */
const PROBE_EXPORT = ['autoLayout', 'ProbeJson'].join('');
const wasmProbeJson = () => wasmExports[PROBE_EXPORT];
export function loadCore(options = {}) {
    if (broken)
        return Promise.reject(broken);
    pending ??= instantiate(options).catch((e) => {
        pending = undefined; // que se pueda reintentar
        throw e instanceof CoreError ? e : new CoreError(`no se pudo cargar el núcleo WASM: ${String(e)}`, { cause: e });
    });
    return pending;
}
/** `validateLayout` en WASM, cargando el núcleo si hace falta. */
export async function validateLayoutWasm(layout) {
    return (await loadCore()).validateLayout(layout);
}
/** `autoLayout` en WASM, cargando el núcleo si hace falta. */
export async function autoLayoutWasm(nave, options) {
    return (await loadCore()).autoLayout(nave, options);
}
/** La cota de `shell.outline` en la regla del rango del núcleo: los vértices de un contorno. */
const MAX_OUTLINE = 64;
/**
 * `JSON.stringify(value)` para una entrada del núcleo, si el texto no va a pasar de `MAX_TEXT`. El núcleo rechaza un
 * texto más largo sin leerlo, pero para entonces ya se escribió entero y se copió al `.wasm`: acá se mira antes
 * (`jsonFloor`: una cota por lo bajo, que nunca rechaza lo que el núcleo aceptaría) y se lanza lo mismo sin escribirlo.
 */
function boundedJson(value) {
    if (jsonFloor(value, MAX_TEXT) > MAX_TEXT)
        throw new CoreError(`entrada inválida: el texto mide al menos ${MAX_TEXT + 1} bytes: más de ${MAX_TEXT}`);
    return JSON.stringify(value);
}
/** `outline.flat()` para el núcleo, si el contorno no tiene más vértices que la cota de `shell.outline`. */
function flatOutline(outline) {
    if (outline.length > MAX_OUTLINE)
        throw new CoreError(`medida fuera de rango: shell.outline tiene ${outline.length} elementos: más de ${MAX_OUTLINE}`);
    return outline.flat();
}
async function instantiate({ wasm }) {
    await init({ module_or_path: (await wasm) ?? (await defaultSource()) });
    /** Una llamada al `.wasm`: errores como `CoreError`, y un trap deja el núcleo fuera de servicio. */
    const call = (fn) => {
        if (broken)
            throw broken;
        try {
            return fn();
        }
        catch (e) {
            if (e instanceof WebAssembly.RuntimeError) {
                // Un trap (un pánico de Rust, memoria agotada) corta la llamada a la mitad: la pila de Rust
                // queda corrida y el heap puede quedar a medias. El glue de wasm-bindgen tiene una sola
                // instancia y su `init()` devuelve esa misma, así que no se puede empezar de cero: mejor
                // lanzar siempre que seguir con la memoria rota.
                broken = new CoreError(`el núcleo WASM falló y quedó fuera de servicio (recargá la página): ${e.message}`, {
                    cause: e,
                });
                pending = undefined;
                throw broken;
            }
            throw new CoreError(e instanceof Error ? e.message : String(e), { cause: e });
        }
    };
    const validateLayoutJson = (json) => JSON.parse(call(() => wasmValidateLayoutJson(json)));
    const onLayout = (fn) => (layout) => JSON.parse(call(() => fn(boundedJson(layout))));
    const autoLayoutJson = (json, options = {}) => JSON.parse(call(() => wasmAutoLayoutJson(json, boundedJson(options))));
    const autoLayoutExact = (nave, options = {}, walk = false) => JSON.parse(call(() => wasmAutoLayoutExactJson(boundedJson(nave), boundedJson(options), walk)));
    const autoLayoutFinish = (nave, options, exact) => {
        // del exacto, solo lo que se mide y lo que se vuelve a poner
        const e = boundedJson({
            key: exact.key,
            order: exact.order,
            ownIssues: exact.ownIssues,
            // (solo en un exacto que ya pasó por la medición: el que dio un `finish` anterior)
            walkIssues: exact.walkIssues,
            layout: exact.result.layout,
            // el núcleo lo compara con el de `nave` y `options`: el exacto de otra entrada no es su park
            inputHash: exact.inputHash,
            // y este, con el del layout que recibe: el park de otro exacto tampoco
            layoutHash: exact.layoutHash,
        });
        return JSON.parse(call(() => wasmAutoLayoutFinishJson(boundedJson(nave), boundedJson(options), e)));
    };
    const autoLayoutProvisional = (nave, options, hint, packs = 1, maxSteps = 0, probe) => {
        if (!probe)
            return JSON.parse(call(() => wasmAutoLayoutProvisionalJson(boundedJson(nave), boundedJson(options), boundedJson(hint), packs, maxSteps)));
        // lo mismo, con el reloj entre parte y parte (la sonda)
        const t0 = performance.now();
        const n = boundedJson(nave);
        const o = boundedJson(options);
        const h = boundedJson(hint);
        const t1 = performance.now();
        const text = call(() => wasmAutoLayoutProvisionalJson(n, o, h, packs, maxSteps));
        const t2 = performance.now();
        const out = JSON.parse(text);
        const t3 = performance.now();
        probe.stringifyMs = t1 - t0;
        probe.callMs = t2 - t1;
        probe.parseMs = t3 - t2;
        probe.charsIn = n.length + o.length + h.length;
        probe.charsOut = text.length;
        const phases = wasmProbeJson();
        if (typeof phases === 'function')
            probe.phases = JSON.parse(call(phases));
        return out;
    };
    const pair = (v, i) => [v[i], v[i + 1]];
    const slopeFrame = (slope) => {
        // el marco vive en el .wasm (lo libera el FinalizationRegistry de wasm-bindgen cuando se suelta el objeto)
        const h = call(() => new SlopeFrameHandle(boundedJson(slope)));
        const data = JSON.parse(call(() => h.dataJson()));
        return {
            ...data,
            toWorld: (sa, u) => pair(call(() => h.toWorld(sa, u)), 0),
            toLocal: (x, z) => pair(call(() => h.toLocal(x, z)), 0),
            profile: (sa, lane) => call(() => h.profile(sa, lane)),
            surfaceAt: (sa, u) => call(() => h.surfaceAt(sa, u)),
            wallAt: k => call(() => h.wallAt(k)),
        };
    };
    return Object.freeze({
        version: wasmVersion(),
        validateLayoutJson,
        validateLayout: (layout) => validateLayoutJson(boundedJson(layout)),
        layoutIssues: onLayout(wasmLayoutIssuesJson),
        programChecks: onLayout(wasmProgramChecksJson),
        evacuationWalk: onLayout(wasmEvacuationWalkJson),
        preconditionErrors: onLayout(wasmPreconditionErrorsJson),
        walkabilityReport: onLayout(wasmWalkabilityReportJson),
        autoLayoutJson,
        autoLayout: (nave, options) => autoLayoutJson(boundedJson(nave), options),
        autoLayoutExact,
        autoLayoutFinish,
        autoLayoutMeasure: onLayout(wasmAutoLayoutMeasureJson),
        autoLayoutFirst: onLayout(wasmAutoLayoutFirstJson),
        autoLayoutPending: (nave, options, layout) => JSON.parse(call(() => wasmAutoLayoutPendingJson(boundedJson(nave), boundedJson(options), boundedJson(layout)))),
        autoLayoutForget: () => call(() => wasmAutoLayoutForget()),
        autoLayoutProvisional,
        autoLayoutFanout: Object.freeze({
            plans: (nave, options, part, parts) => call(() => wasmAutoLayoutFanoutPlansJson(nave, options, part, parts)),
            jobs: (nave, options, jobs) => call(() => wasmAutoLayoutFanoutJobsJson(nave, options, jobs)),
            step: (nave, options, parts, done, workers, winner = '') => call(() => wasmAutoLayoutFanoutStepJson(nave, options, parts, done, workers, winner)),
        }),
        planSVG: (layout, options = {}) => call(() => wasmPlanSvgJson(boundedJson(layout), options.width ?? 760)),
        roofModel: (shell) => JSON.parse(call(() => wasmRoofModelJson(boundedJson(shell)))),
        slopeFrame,
        edgeFrame: (outline, k) => {
            const flat = flatOutline(outline);
            const v = call(() => wasmEdgeFrameFlat(flat, k));
            return { A: pair(v, 0), B: pair(v, 2), len: v[4], dir: pair(v, 5), nIn: pair(v, 7) };
        },
        insidePoly: (outline, x, z) => {
            const flat = flatOutline(outline);
            return call(() => wasmInsidePolyFlat(flat, x, z));
        },
        program: () => JSON.parse(call(() => wasmProgramJson())),
        maxPlatformHeight: (clearHeight) => call(() => wasmMaxPlatformHeight(clearHeight)),
    });
}
/** El `.wasm` del paquete: la URL en el navegador; los bytes en Node, que no hace `fetch` de `file:`. */
async function defaultSource() {
    const url = new URL('../pkg/park3d_core_bg.wasm?v=543ea68ebf08', import.meta.url);
    // getBuiltinModule y no `import('node:fs')`: así ningún bundler intenta empaquetar fs para el navegador
    // sin los tipos de Node: quien usa el paquete en una página no los tiene (tsconfig con `types: []`)
    const node = globalThis.process;
    if (url.protocol !== 'file:') {
        // En el servidor de un bundler (Next con Turbopack) el `new URL` apunta a la copia para el navegador
        // (`/_next/static/media/…`), que Node no puede pedir: mejor decir cómo se arregla que el «Failed to parse URL» de fetch
        if (typeof document === 'undefined' && node?.versions?.node && !/^(https?|data|blob):$/.test(url.protocol))
            throw new CoreError(`el .wasm del núcleo no está en el disco (el bundler lo dejó en ${String(url)}): en el servidor de Next, ` +
                "`serverExternalPackages: ['@snowpark-bcn/park3d']` en next.config; si no, loadCore({ wasm }) con sus bytes");
        return url;
    }
    const fs = node?.getBuiltinModule?.('node:fs/promises');
    if (!fs)
        throw new CoreError(`no se puede leer ${url.href}: pasá el .wasm con loadCore({ wasm })`);
    return fs.readFile(url);
}
//# sourceMappingURL=core.js.map