import { supabaseAdmin } from './config.js';
import { mostrarNotificacion, obtenerFechaActualISO, esc, mensajeErrorFuncion } from './utils.js';
import { rangoAnterior, rangoRapido } from './reporteResultado.js';

// =============================================================================
// Diferencias de Caja (pantalla #sec-diferencias-caja)  ·  script 74
//   Cuenta el DÍA DE CAJA del cierre o arqueo, aunque se haya cerrado después.
//   Todo sale de diferencias_caja(p_desde, p_hasta): totales, cierres con sus tramos,
//   días con movimientos sin cerrar y cierres anulados (que no suman). Solo lectura.
// =============================================================================

const pesos = (n) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const fecha = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// Faltante en rojo y sobrante en celeste (mismos colores que la ventana de caja). Siempre con texto.
function resultado(n) {
  const v = Math.round(Number(n || 0) * 100) / 100;
  if (v === 0) return '<span class="text-success"><i class="fas fa-check mr-1"></i>Sin diferencia</span>';
  return v < 0
    ? `<span class="text-danger font-weight-bold">Faltante ${pesos(v)}</span>`
    : `<span class="text-info font-weight-bold">Sobrante +${pesos(v)}</span>`;
}

let secuencia = 0;   // descarta respuestas que llegan tarde
let eventosEnlazados = false;
const el = (id) => document.getElementById(id);

export async function inicializarDiferenciasCaja() {
  enlazarEventos();
  if (!el('filtro-dif-desde').value || !el('filtro-dif-hasta').value) ponerRango('mes');
  await consultar();
}

function ponerRango(tipo) {
  const r = rangoRapido(tipo, obtenerFechaActualISO());
  if (!r) return;
  el('filtro-dif-desde').value = r.desde;
  el('filtro-dif-hasta').value = r.hasta;
}

function enlazarEventos() {
  if (eventosEnlazados) return;
  eventosEnlazados = true;
  el('btn-filtrar-diferencias').addEventListener('click', consultar);
  document.querySelectorAll('[data-dif-rango]').forEach(b => b.addEventListener('click', () => {
    ponerRango(b.dataset.difRango);
    consultar();
  }));
  // «Ver detalle» se dibuja con cada consulta: se escucha una sola vez en el contenedor.
  el('contenedor-diferencias').addEventListener('click', (e) => {
    const boton = e.target.closest('[data-dif-ver]');
    if (!boton) return;
    const oculto = el('dif-detalle-' + boton.dataset.difVer).classList.toggle('d-none');
    boton.innerHTML = oculto ? '<i class="fas fa-eye"></i> Ver detalle' : '<i class="fas fa-eye-slash"></i> Ocultar';
  });
}

async function consultar() {
  const desde = el('filtro-dif-desde').value;
  const hasta = el('filtro-dif-hasta').value;
  if (!desde || !hasta || desde > hasta) {
    mostrarNotificacion('Revisá las fechas: "Desde" no puede ser posterior a "Hasta".', 'warning');
    return;
  }
  const ant = rangoAnterior(desde, hasta);
  const miConsulta = ++secuencia;
  const cont = el('contenedor-diferencias');
  cont.innerHTML = '<p class="text-center text-muted py-4">Cargando...</p>';

  const [act, prev] = await Promise.all([
    supabaseAdmin.rpc('diferencias_caja', { p_desde: desde, p_hasta: hasta }),
    supabaseAdmin.rpc('diferencias_caja', { p_desde: ant.desde, p_hasta: ant.hasta })
  ]);
  if (miConsulta !== secuencia) return;

  const error = act.error || prev.error;
  if (error || !act.data) {
    const texto = error ? mensajeErrorFuncion(error, 'reporte') : 'La consulta no devolvió datos.';
    cont.innerHTML = `<p class="text-center text-danger py-4">${esc(texto)}</p>`;
    mostrarNotificacion('Error al consultar las diferencias de caja: ' + texto, 'danger');
    return;
  }
  // Sin días cerrados en el período anterior no hay contra qué comparar.
  const antes = prev.data?.resumen?.dias_cerrados > 0 ? prev.data.resumen : null;
  cont.innerHTML = htmlReporte(act.data, antes, ant);
}

function tarjeta(titulo, valor, icono, color, anterior) {
  return `
    <div class="col-lg-3 col-sm-6 mb-2">
      <div class="info-box bg-light border h-100">
        <span class="info-box-icon ${color} text-white"><i class="fas ${icono}"></i></span>
        <div class="info-box-content">
          <span class="info-box-text font-weight-bold">${titulo}</span>
          <span class="info-box-number text-dark">${valor}</span>
          <span class="text-muted">${anterior === null ? 'Sin cierres anteriores' : 'Antes: ' + anterior}</span>
        </div>
      </div>
    </div>`;
}

const tabla = (titulos, cuerpo) => `
  <div class="table-responsive">
    <table class="table table-bordered table-hover mb-0">
      <thead class="thead-dark"><tr>${titulos.map(t => `<th>${t}</th>`).join('')}</tr></thead>
      <tbody>${cuerpo}</tbody>
    </table>
  </div>`;

// Tramos: qué cambió la diferencia entre un conteo y el siguiente. Suman la diferencia del cierre.
function detalle(c) {
  const obs = (t) => t ? `<div class="text-muted">${esc(t)}</div>` : '';
  let desde = 'Inicio';
  const filas = c.arqueos.map(a => {
    const fila = `<tr><td>${desde} a arqueo ${a.hora}${obs(a.observaciones)}</td><td>${esc(a.usuario || 'Sin dato')}</td><td>${resultado(a.tramo)}</td></tr>`;
    desde = a.hora;
    return fila;
  }).join('');
  const final = `<tr><td>${desde} a cierre</td><td>${esc(c.usuario || 'Sin dato')}</td><td>${resultado(c.tramo_final)}</td></tr>`;
  return tabla(['Tramo', 'Contó', 'Diferencia del tramo'], filas + final)
    + `<p class="text-muted mt-2 mb-0">«Contó» es quien registró el conteo, no necesariamente quien causó la diferencia.</p>`
    + (c.observaciones ? `<p class="mb-0 mt-1"><strong>Observaciones del cierre:</strong> ${esc(c.observaciones)}</p>` : '');
}

function filaCierre(c) {
  const cerradoDespues = c.cerrado_el.slice(0, 10) !== c.fecha
    ? `<div class="text-muted">Cerrado el ${fecha(c.cerrado_el)}</div>` : '';
  const aviso = Number(c.dias_sin_cerrar) > 0
    ? `<div class="text-warning font-weight-bold"><i class="fas fa-exclamation-triangle mr-1"></i>${c.dias_sin_cerrar} día(s) sin cerrar antes: ${pesos(c.efectivo_sin_cerrar)} en efectivo no entraron en el esperado</div>` : '';
  return `
    <tr>
      <td>${fecha(c.fecha)}${cerradoDespues}</td>
      <td class="text-right">${pesos(c.esperado)}</td>
      <td class="text-right">${pesos(c.contado)}</td>
      <td>${resultado(c.diferencia)}${aviso}</td>
      <td>${esc(c.usuario || 'Sin dato')}</td>
      <td class="text-right">${c.arqueos.length}</td>
      <td><button type="button" class="btn btn-accion btn-accion-ver" data-dif-ver="${c.id}"><i class="fas fa-eye"></i> Ver detalle</button></td>
    </tr>
    <tr id="dif-detalle-${c.id}" class="d-none"><td colspan="7">${detalle(c)}</td></tr>`;
}

export function htmlReporte(d, antes, ant) {
  const r = d.resumen;
  const prev = (clave, formato) => antes ? formato(antes[clave]) : null;
  const dias = (x) => `${x.dias_con_diferencia} de ${x.dias_cerrados}`;
  const abiertos = d.sin_cierre.filter(x => !x.es_hoy);

  const cierres = d.cierres.length
    ? d.cierres.map(filaCierre).join('')
    : '<tr><td colspan="7" class="text-center text-muted py-3">No hay cierres en el período.</td></tr>';

  const sinCierre = d.sin_cierre.map(x => `
    <tr>
      <td>${fecha(x.fecha)}${x.es_hoy ? ' <span class="badge badge-info">Hoy, caja abierta</span>' : ''}</td>
      <td class="text-right">${pesos(x.neto)}</td>
      <td>${x.arqueos.length ? x.arqueos.map(a => `${a.hora} ${resultado(a.diferencia)}`).join('<br>') : '-'}</td>
    </tr>`).join('');

  const anulados = d.anulados.map(x => `
    <tr>
      <td>${fecha(x.fecha)}</td><td>#${x.id}</td><td>${resultado(x.diferencia)}</td>
      <td>${esc(x.observaciones || '-')}</td>
    </tr>`).join('');

  return `
    <p class="text-muted mb-2">Comparado con el período anterior (${fecha(ant.desde)} al ${fecha(ant.hasta)}).</p>
    <div class="row mb-2">
      ${tarjeta('Diferencia neta', resultado(r.neta), 'fa-balance-scale', 'bg-secondary', prev('neta', pesos))}
      ${tarjeta(`Faltantes (${r.cant_faltantes})`, pesos(r.faltantes), 'fa-arrow-down', 'bg-danger', prev('faltantes', pesos))}
      ${tarjeta(`Sobrantes (${r.cant_sobrantes})`, pesos(r.sobrantes), 'fa-arrow-up', 'bg-info', prev('sobrantes', pesos))}
      ${tarjeta('Días con diferencia', dias(r), 'fa-calendar-check', 'bg-warning', antes ? dias(antes) : null)}
    </div>
    ${abiertos.length ? `<div class="alert alert-warning"><i class="fas fa-exclamation-triangle mr-1"></i>Hay ${abiertos.length} día(s) con movimientos sin cerrar. Su diferencia no se controló.</div>` : ''}
    <h5 class="font-weight-bold mt-3 mb-2">Cierres</h5>
    ${tabla(['Fecha', 'Esperado', 'Contado', 'Resultado', 'Cerró', 'Arqueos', 'Acciones'], cierres)}
    ${sinCierre ? `<h5 class="font-weight-bold mt-4 mb-2">Días sin cerrar</h5>${tabla(['Fecha', 'Efectivo del día (entró menos salió)', 'Arqueos'], sinCierre)}` : ''}
    ${anulados ? `<h5 class="font-weight-bold mt-4 mb-2">Cierres anulados (no suman)</h5>${tabla(['Fecha', 'Cierre', 'Diferencia', 'Observaciones'], anulados)}` : ''}`;
}
