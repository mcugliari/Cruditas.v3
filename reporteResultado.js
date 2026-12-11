import { supabaseAdmin } from './config.js';
import { mostrarNotificacion, obtenerFechaActualISO, esc, mensajeErrorFuncion } from './utils.js';

// =============================================================================
// Resultado del Período (pantalla #sec-resultado-periodo)  ·  script 72, decisiones D49 y D50
//
//   QUÉ MUESTRA (en BASE CAJA, es decir: lo que realmente se cobró y se pagó en el período)
//     Cobrado neto (cobros menos devoluciones de venta, por fecha de pago, sin traspasos)
//       - pagos a proveedores   (por fecha del pago)
//       - gastos                (por fecha del gasto)
//       = RESULTADO DEL PERÍODO.
//     Los RETIROS del dueño van aparte: no son un gasto del negocio y no restan del resultado.
//     Informativo: compras del período (aunque no estén pagas) y deuda a proveedores al cierre.
//   Cada número se compara con el período anterior de igual duración.
//   No es la ganancia contable: una compra grande pagada en el período lo baja aunque el insumo se use después.
//
//   DE DÓNDE SALEN LOS DATOS (funciones de solo lectura, Encargado y Dueño):
//     resultado_periodo(p_desde, p_hasta)  -> una fila (se pide 2 veces: período actual y anterior)
//     retiros_periodo(p_desde, p_hasta)    -> una fila por retiro
//   El desglose de gastos por categoría NO está acá: es la solapa "Gastos por categoría" de Compras y Gastos (D50).
//
//   Las 3 consultas se hacen en paralelo y, si el usuario cambia el filtro enseguida, la respuesta vieja
//   se descarta (contador `secuencia`).
// =============================================================================

// Formato propio (mismo criterio que reporteVentasPeriodo.js): 2 decimales, coma decimal y el signo antes del $.
// Se redondea primero para que un -0,0000001 de la base no se vea como "-$0,00".
const formatearPesos = (n) => {
  const valor = Math.round(Number(n || 0) * 100) / 100;
  const texto = Math.abs(valor).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (valor < 0 ? '-$' : '$') + texto;
};
const formatearEntero = (n) => Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });

const MS_DIA = 86400000;
// Las fechas ISO (AAAA-MM-DD) se manejan como UTC a medianoche: así el huso horario del equipo no corre un día.
const isoAMs = (iso) => { const [a, m, d] = iso.split('-').map(Number); return Date.UTC(a, m - 1, d); };
const msAIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const fechaLarga = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// Período anterior de igual duración: si el rango es 18 al 24, el anterior es 11 al 17.
export function rangoAnterior(desde, hasta) {
  const dias = (isoAMs(hasta) - isoAMs(desde)) / MS_DIA + 1;
  const prevHasta = isoAMs(desde) - MS_DIA;
  const prevDesde = prevHasta - (dias - 1) * MS_DIA;
  return { desde: msAIso(prevDesde), hasta: msAIso(prevHasta) };
}

// Rangos de los botones rápidos, a partir de "hoy" (fecha de Argentina).
export function rangoRapido(tipo, hoy) {
  const ms = isoAMs(hoy);
  const [a, m] = [Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7))];
  if (tipo === 'hoy') return { desde: hoy, hasta: hoy };
  if (tipo === 'semana') {
    // Las semanas van de lunes a domingo (como en Ventas por Período).
    const dow = new Date(ms).getUTCDay();            // 0 = domingo
    return { desde: msAIso(ms - ((dow + 6) % 7) * MS_DIA), hasta: hoy };
  }
  if (tipo === 'mes') return { desde: msAIso(Date.UTC(a, m - 1, 1)), hasta: hoy };
  if (tipo === 'mes-anterior') {
    return { desde: msAIso(Date.UTC(a, m - 2, 1)), hasta: msAIso(Date.UTC(a, m - 1, 0)) };
  }
  return null;
}

// Variación contra el período anterior: texto con signo y flecha (no depende solo del color).
// esCosto = true para pagos y gastos: que SUBAN se ve en rojo y que BAJEN en verde.
export function variacion(actual, anterior, esCosto = false) {
  if (anterior === null || anterior === undefined || Number.isNaN(Number(anterior))) {
    return { texto: 'Sin datos del período anterior', clase: 'text-muted', icono: 'fa-minus' };
  }
  const act = Number(actual), ant = Number(anterior);
  const dif = act - ant;
  if (Math.abs(dif) < 0.005) return { texto: 'Igual al período anterior', clase: 'text-muted', icono: 'fa-equals' };
  const signo = dif > 0 ? '+' : '';
  const pct = ant !== 0
    ? ` (${signo}${(dif * 100 / Math.abs(ant)).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %)`
    : '';
  const sube = dif > 0;
  const bueno = esCosto ? !sube : sube;
  return {
    texto: `${signo}${formatearPesos(dif)}${pct}`,
    clase: bueno ? 'text-success' : 'text-danger',
    icono: sube ? 'fa-arrow-up' : 'fa-arrow-down'
  };
}

// ¿El período tuvo algún movimiento? Si no, no se inventa una comparación.
export function hayMovimiento(r) {
  if (!r) return false;
  return ['r_cobros', 'r_devoluciones', 'r_pagos_proveedores', 'r_gastos', 'r_retiros_cajon',
          'r_retiros_reservas', 'r_compras_periodo'].some(k => Math.abs(Number(r[k] || 0)) >= 0.005);
}

let eventosEnlazados = false;
let secuencia = 0;   // cada consulta nueva invalida las anteriores

// Entrada desde el menú (main.js, navegarA). La primera vez deja "este mes" y consulta.
export async function inicializarResultadoPeriodo() {
  enlazarEventos();
  const inputDesde = document.getElementById('filtro-res-desde');
  const inputHasta = document.getElementById('filtro-res-hasta');
  if (inputDesde && inputHasta && (!inputDesde.value || !inputHasta.value)) {
    const r = rangoRapido('mes', obtenerFechaActualISO());   // fecha de Argentina, no UTC
    inputDesde.value = r.desde;
    inputHasta.value = r.hasta;
  }
  await consultarResultado();
}

// Los botones se enlazan una sola vez (la pantalla se inicializa cada vez que se entra).
function enlazarEventos() {
  if (eventosEnlazados) return;
  eventosEnlazados = true;
  document.getElementById('btn-filtrar-resultado')?.addEventListener('click', consultarResultado);
  document.querySelectorAll('[data-res-rango]').forEach(b => {
    b.addEventListener('click', () => {
      const r = rangoRapido(b.dataset.resRango, obtenerFechaActualISO());
      if (!r) return;
      document.getElementById('filtro-res-desde').value = r.desde;
      document.getElementById('filtro-res-hasta').value = r.hasta;
      consultarResultado();
    });
  });
}

export async function consultarResultado() {
  const fDesde = document.getElementById('filtro-res-desde')?.value;
  const fHasta = document.getElementById('filtro-res-hasta')?.value;
  if (!fDesde || !fHasta) {
    mostrarNotificacion('Seleccioná un rango de fechas válido.', 'warning');
    return;
  }
  if (fDesde > fHasta) {
    mostrarNotificacion('La fecha "Desde" no puede ser posterior a "Hasta".', 'warning');
    return;
  }

  const ant = rangoAnterior(fDesde, fHasta);
  const miConsulta = ++secuencia;
  mostrarCargando();

  const [rAct, rAnt, rRet] = await Promise.all([
    supabaseAdmin.rpc('resultado_periodo', { p_desde: fDesde, p_hasta: fHasta }),
    supabaseAdmin.rpc('resultado_periodo', { p_desde: ant.desde, p_hasta: ant.hasta }),
    supabaseAdmin.rpc('retiros_periodo', { p_desde: fDesde, p_hasta: fHasta })
  ]);
  if (miConsulta !== secuencia) return;   // llegó tarde: el usuario ya pidió otra cosa

  const error = rAct.error || rAnt.error || rRet.error;
  if (error) {
    mostrarError(mensajeErrorFuncion(error, 'reporte'));
    mostrarNotificacion('Error al consultar el resultado del período: ' + mensajeErrorFuncion(error, 'reporte'), 'danger');
    return;
  }

  const act = rAct.data?.[0];
  if (!act) { mostrarError('La consulta no devolvió datos.'); return; }
  // Si el período anterior no tuvo movimientos, 'prev' es null y se avisa en lugar de inventar una comparación.
  const prev = hayMovimiento(rAnt.data?.[0]) ? rAnt.data[0] : null;

  dibujarTarjetas(act, prev, ant);
  dibujarTabla(act, prev);
  dibujarRetiros(rRet.data || [], act);
  dibujarInformativo(act, fHasta);
}

function mostrarCargando() {
  const tbody = document.getElementById('tbody-resultado');
  if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">Cargando...</td></tr>';
}

function mostrarError(texto) {
  const tbody = document.getElementById('tbody-resultado');
  if (tbody) tbody.innerHTML = `<tr><td colspan="4" class="text-center text-danger py-3">${esc(texto)}</td></tr>`;
  const cont = document.getElementById('contenedor-kpis-resultado');
  if (cont) cont.innerHTML = '';
}

// Cuatro tarjetas, cada una contra el período anterior.
function dibujarTarjetas(act, prev, ant) {
  const cont = document.getElementById('contenedor-kpis-resultado');
  if (!cont) return;
  const tarjeta = (titulo, valor, icono, color, v) => `
      <div class="col-lg-3 col-sm-6 mb-2">
        <div class="info-box bg-light border">
          <span class="info-box-icon ${color} text-white"><i class="fas ${icono}"></i></span>
          <div class="info-box-content">
            <span class="info-box-text font-weight-bold">${esc(titulo)}</span>
            <span class="info-box-number text-dark">${valor}</span>
            <span class="${v.clase} font-weight-bold"><i class="fas ${v.icono} mr-1"></i>${esc(v.texto)}</span>
          </div>
        </div>
      </div>`;
  const comp = (clave, esCosto) => variacion(act[clave], prev ? prev[clave] : null, esCosto);
  const positivo = Number(act.r_resultado) >= 0;
  cont.innerHTML = `
      <p class="small text-muted mb-1">Comparado con el período anterior (${fechaLarga(ant.desde)} al ${fechaLarga(ant.hasta)}).</p>
      <div class="row mb-3">
        ${tarjeta('Resultado del período', formatearPesos(act.r_resultado), 'fa-scale-balanced',
                  positivo ? 'bg-success' : 'bg-danger', comp('r_resultado', false))}
        ${tarjeta('Cobrado neto', formatearPesos(act.r_cobrado_neto), 'fa-cash-register', 'bg-success', comp('r_cobrado_neto', false))}
        ${tarjeta('Pagos a proveedores', formatearPesos(act.r_pagos_proveedores), 'fa-truck', 'bg-info', comp('r_pagos_proveedores', true))}
        ${tarjeta('Gastos', formatearPesos(act.r_gastos), 'fa-receipt', 'bg-warning', comp('r_gastos', true))}
      </div>`;
}

// Tabla "Cómo se llega al resultado": período actual, anterior y variación.
function dibujarTabla(act, prev) {
  const tbody = document.getElementById('tbody-resultado');
  if (!tbody) return;
  // tipo: 'sub' = renglón de detalle (sangrado), 'total' = subtotal o resultado (en negrita)
  const fila = (etiqueta, clave, { tipo = '', esCosto = false, signo = '' } = {}) => {
    const v = variacion(act[clave], prev ? prev[clave] : null, esCosto);
    const cls = tipo === 'total' ? 'font-weight-bold bg-light' : '';
    const sangria = tipo === 'sub' ? 'pl-4 text-muted' : '';
    const ant = prev ? formatearPesos(prev[clave]) : '-';
    return `
      <tr class="${cls}">
        <td class="${sangria}">${signo ? `<span class="text-muted mr-1">${signo}</span>` : ''}${esc(etiqueta)}</td>
        <td class="text-right">${formatearPesos(act[clave])}</td>
        <td class="text-right text-muted">${ant}</td>
        <td class="text-right ${v.clase}"><i class="fas ${v.icono} mr-1"></i>${esc(v.texto)}</td>
      </tr>`;
  };
  tbody.innerHTML =
    fila('Cobros', 'r_cobros', { tipo: 'sub' }) +
    fila('Devoluciones de venta', 'r_devoluciones', { tipo: 'sub' }) +
    fila('Cobrado neto', 'r_cobrado_neto', { tipo: 'total' }) +
    fila('Pagos a proveedores', 'r_pagos_proveedores', { esCosto: true, signo: '−' }) +
    fila('Gastos', 'r_gastos', { esCosto: true, signo: '−' }) +
    fila('RESULTADO DEL PERÍODO', 'r_resultado', { tipo: 'total' });
}

// Retiros: aparte del resultado. Total del cajón y de reservas, y el detalle.
function dibujarRetiros(filas, act) {
  const resumen = document.getElementById('res-retiros-resumen');
  const tbody = document.getElementById('tbody-res-retiros');
  const tfoot = document.getElementById('tfoot-res-retiros');
  if (!tbody) return;

  const totalCajon = Number(act.r_retiros_cajon || 0);
  const totalRes = Number(act.r_retiros_reservas || 0);
  if (resumen) {
    resumen.innerHTML = `Del cajón: <strong>${formatearPesos(totalCajon)}</strong> · De reservas: <strong>${formatearPesos(totalRes)}</strong> · ` +
      `Total: <strong>${formatearPesos(totalCajon + totalRes)}</strong>`;
  }

  if (filas.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-3">No hubo retiros en el período.</td></tr>';
    if (tfoot) tfoot.style.display = 'none';
    return;
  }
  tbody.innerHTML = filas.map(f => {
    const esCajon = f.r_origen === 'CAJON';
    return `
      <tr>
        <td>${fechaLarga(f.r_fecha)}</td>
        <td>${esc(f.r_concepto)}</td>
        <td>${esc(f.r_cuenta)}</td>
        <td><span class="badge ${esCajon ? 'badge-info' : 'badge-secondary'}">${esCajon ? 'Cajón' : 'Reserva'}</span></td>
        <td class="text-right">${formatearPesos(f.r_monto)}</td>
      </tr>`;
  }).join('');
  if (tfoot) {
    tfoot.style.display = '';
    const t = document.getElementById('total-res-retiros');
    if (t) t.textContent = formatearPesos(filas.reduce((s, f) => s + Number(f.r_monto || 0), 0));
  }
}

// Datos informativos: no entran en el resultado.
function dibujarInformativo(act, fHasta) {
  const cont = document.getElementById('res-informativo');
  if (!cont) return;
  const cant = Number(act.r_cantidad_compras || 0);
  cont.innerHTML = `
      <div class="row">
        <div class="col-md-6 mb-2">
          <div class="border rounded p-3 bg-white h-100">
            <div class="small text-muted font-weight-bold">COMPRAS DEL PERÍODO</div>
            <div class="h4 mb-1 font-weight-bold">${formatearPesos(act.r_compras_periodo)}</div>
            <div class="small text-muted">${formatearEntero(cant)} ${cant === 1 ? 'compra' : 'compras'}, por fecha de la compra, estén o no pagas.
              No entran en el resultado: lo que se pagó a proveedores sí.</div>
          </div>
        </div>
        <div class="col-md-6 mb-2">
          <div class="border rounded p-3 bg-white h-100">
            <div class="small text-muted font-weight-bold">DEUDA A PROVEEDORES AL ${esc(fechaLarga(fHasta))}</div>
            <div class="h4 mb-1 font-weight-bold">${formatearPesos(act.r_deuda_al_cierre)}</div>
            <div class="small text-muted">Lo que quedaba por pagar a esa fecha. Con la fecha de hoy coincide con la pantalla Deuda a Proveedores.</div>
          </div>
        </div>
      </div>`;
}
