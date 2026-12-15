import { supabaseAdmin } from './config.js';
import { mostrarNotificacion, obtenerFechaActualISO, esc, mensajeErrorFuncion } from './utils.js';
import { rangoAnterior, rangoRapido } from './reporteResultado.js';
import { ETIQUETA_MOTIVO } from './motivoAnulacion.js';

// =============================================================================
// Anulaciones y Devoluciones (pantalla #sec-anulaciones-devoluciones)  ·  script 73
//
//   Dos solapas con criterios de fecha SEPARADOS (un pedido puede anularse un día y devolverse otro):
//     Anulaciones   -> cuenta el día en que se anuló          (anulaciones_periodo)
//     Devoluciones  -> cuenta el día en que salió la plata    (devoluciones_periodo)
//   El «pendiente de devolver» es una foto de HOY: no depende de las fechas.
//   Cada función devuelve un solo paquete (jsonb) con totales, resúmenes y detalle.
// =============================================================================

const LIMITE = 500;   // filas de detalle; los totales llegan completos igual

const MOTIVOS = { ...ETIQUETA_MOTIVO, SIN_MOTIVO: 'Sin motivo registrado', SIN_ANULACION: 'Pedido no anulado' };
const ESTADOS = { EN_PREPARACION: 'En preparación', LISTO: 'Listo', ENTREGADO: 'Entregado', ANULADO: 'Anulado' };

// 2 decimales y signo antes del $ (mismo formato que los otros reportes).
const pesos = (n) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const entero = (n) => Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });
const fecha = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '-';
const fechaHora = (iso) => iso ? `${fecha(iso)} ${iso.slice(11, 16)}` : '-';
const motivo = (codigo) => MOTIVOS[codigo] || codigo;

let vista = 'anulaciones';
let secuencia = 0;          // descarta respuestas que llegan tarde
let eventosEnlazados = false;

const el = (id) => document.getElementById(id);

export async function inicializarAnulaciones() {
  enlazarEventos();
  if (!el('filtro-anu-desde').value || !el('filtro-anu-hasta').value) {
    ponerRango('mes');
  }
  await consultar();
}

function ponerRango(tipo) {
  const r = rangoRapido(tipo, obtenerFechaActualISO());
  if (!r) return;
  el('filtro-anu-desde').value = r.desde;
  el('filtro-anu-hasta').value = r.hasta;
}

function enlazarEventos() {
  if (eventosEnlazados) return;
  eventosEnlazados = true;
  el('btn-filtrar-anulaciones').addEventListener('click', consultar);
  document.querySelectorAll('[data-anu-rango]').forEach(b => b.addEventListener('click', () => {
    ponerRango(b.dataset.anuRango);
    consultar();
  }));
  document.querySelectorAll('[data-anu-vista]').forEach(b => b.addEventListener('click', (e) => {
    e?.preventDefault();   // la solapa es un enlace: que no mueva la página
    vista = b.dataset.anuVista;
    document.querySelectorAll('[data-anu-vista]').forEach(x => x.classList.toggle('active', x === b));
    consultar();
  }));
}

async function consultar() {
  const desde = el('filtro-anu-desde').value;
  const hasta = el('filtro-anu-hasta').value;
  if (!desde || !hasta || desde > hasta) {
    mostrarNotificacion('Revisá las fechas: "Desde" no puede ser posterior a "Hasta".', 'warning');
    return;
  }
  const ant = rangoAnterior(desde, hasta);
  const miConsulta = ++secuencia;
  const vistaPedida = vista;
  const funcion = vistaPedida === 'anulaciones' ? 'anulaciones_periodo' : 'devoluciones_periodo';
  const cont = el('contenedor-anulaciones');
  cont.innerHTML = '<p class="text-center text-muted py-4">Cargando...</p>';

  // Del período anterior solo se usan los totales: se pide con el detalle mínimo.
  const [act, prev] = await Promise.all([
    supabaseAdmin.rpc(funcion, { p_desde: desde, p_hasta: hasta, p_limite: LIMITE }),
    supabaseAdmin.rpc(funcion, { p_desde: ant.desde, p_hasta: ant.hasta, p_limite: 1 })
  ]);
  if (miConsulta !== secuencia) return;

  const error = act.error || prev.error;
  if (error || !act.data) {
    const texto = error ? mensajeErrorFuncion(error, 'reporte') : 'La consulta no devolvió datos.';
    cont.innerHTML = `<p class="text-center text-danger py-4">${esc(texto)}</p>`;
    mostrarNotificacion('Error al consultar las anulaciones y devoluciones: ' + texto, 'danger');
    return;
  }
  const comparado = `<p class="text-muted mb-2">Comparado con el período anterior (${fecha(ant.desde)} al ${fecha(ant.hasta)}).</p>`;
  cont.innerHTML = comparado + (vistaPedida === 'anulaciones'
    ? htmlAnulaciones(act.data, prev.data?.resumen)
    : htmlDevoluciones(act.data, prev.data?.resumen));
}

// Tarjeta con la comparación. Acá todo lo que SUBE es para mirar (rojo) y lo que baja, verde.
function tarjeta(titulo, valor, icono, color, actual, anterior, formato) {
  let comparacion = '';
  if (anterior !== undefined) {
    const dif = Number(actual) - Number(anterior);
    const clase = Math.abs(dif) < 0.005 ? 'text-muted' : (dif > 0 ? 'text-danger' : 'text-success');
    const flecha = Math.abs(dif) < 0.005 ? 'fa-equals' : (dif > 0 ? 'fa-arrow-up' : 'fa-arrow-down');
    comparacion = `<span class="${clase}"><i class="fas ${flecha} mr-1"></i>Antes: ${formato(anterior)}</span>`;
  }
  return `
    <div class="col-md-4 mb-2">
      <div class="info-box bg-light border h-100">
        <span class="info-box-icon ${color} text-white"><i class="fas ${icono}"></i></span>
        <div class="info-box-content">
          <span class="info-box-text font-weight-bold">${titulo}</span>
          <span class="info-box-number text-dark">${valor}</span>
          ${comparacion}
        </div>
      </div>
    </div>`;
}

// Tabla genérica. columnas = [{ t: título, d: true si va a la derecha, v: fila => html }]
// Las funciones v() escapan con esc() todo texto que viene de la base.
// anchos (opcional) = un ancho en px por columna, o null para "lo que sobre". Se usa en los
// resúmenes (Por motivo, Por usuario, Por medio y cuenta): son tablas separadas y, con ancho
// automático, cada una repartía las columnas según su contenido y las líneas divisorias de
// Cantidad / Importe quedaban desfasadas entre una y otra. Con anchos fijos coinciden.
function tabla(titulo, columnas, filas, vacio, anchos = null) {
  const cls = (c) => c.d ? ' class="text-right"' : '';
  let estiloTabla = '';
  let colgroup = '';
  if (anchos) {
    // Ancho mínimo = columnas fijas + 220 px por cada columna flexible; por debajo de eso,
    // el contenedor (.table-responsive) desliza de costado en vez de aplastar las columnas.
    const minimo = anchos.reduce((suma, w) => suma + (w || 220), 0);
    // overflow-wrap: un email o nombre muy largo baja de línea sin empujar a las otras columnas.
    estiloTabla = ` style="table-layout:fixed;min-width:${minimo}px;overflow-wrap:anywhere"`;
    colgroup = `<colgroup>${anchos.map(w => w ? `<col style="width:${w}px">` : '<col>').join('')}</colgroup>`;
  }
  const cuerpo = filas.length
    ? filas.map(f => `<tr>${columnas.map(c => `<td${cls(c)}>${c.v(f)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${columnas.length}" class="text-center text-muted py-3">${vacio}</td></tr>`;
  return `
    <h5 class="font-weight-bold mt-4 mb-2">${titulo}</h5>
    <div class="table-responsive">
      <table class="table table-bordered table-hover mb-0"${estiloTabla}>
        ${colgroup}
        <thead class="thead-dark"><tr>${columnas.map(c => `<th${cls(c)}>${c.t}</th>`).join('')}</tr></thead>
        <tbody>${cuerpo}</tbody>
      </table>
    </div>`;
}

// Anchos de los resúmenes (px, en el orden de las columnas; null = ocupa lo que sobra).
// Las columnas numéricas miden lo mismo en todos los resúmenes para que las líneas coincidan.
const ANCHOS_CANT_IMPORTE = [null, 130, 190];
const ANCHOS_CANT_IMPORTE_PAGO = [null, 130, 190, 130];
const ANCHOS_MEDIO_CUENTA = [null, null, 130, 190];

const colCantidad = { t: 'Cantidad', d: true, v: f => entero(f.cantidad) };
const colImporte = { t: 'Importe', d: true, v: f => pesos(f.importe) };
const colPedido = { t: 'Pedido', v: f => `#${esc(f.id_pedido)}` };
const colCliente = { t: 'Cliente', v: f => esc(f.cliente || '-') };
const colMotivo = {
  t: 'Motivo',
  v: f => esc(motivo(f.motivo)) + (f.detalle ? `<div class="text-muted">${esc(f.detalle)}</div>` : '')
};

const avisoRecorte = (filas, total) => total > filas.length
  ? `<p class="text-warning font-weight-bold mt-2 mb-0"><i class="fas fa-info-circle mr-1"></i>Se muestran las ${entero(filas.length)} más recientes de ${entero(total)}. Los totales incluyen todas.</p>`
  : '';

// Qué pasó con la plata de un pedido anulado (situación actual).
function queHizoConElPago(f) {
  if (Number(f.ingresado) <= 0) return '<span class="text-muted">Sin pago</span>';
  const partes = [];
  if (Number(f.devuelto) > 0) partes.push(`Devuelto ${pesos(f.devuelto)}`);
  if (Number(f.traspasado) > 0) partes.push(`Traspasado ${pesos(f.traspasado)}`);
  if (Number(f.a_devolver) > 0) partes.push(`<strong class="text-danger">Falta devolver ${pesos(f.a_devolver)}</strong>`);
  return partes.join('<br>');
}

function htmlAnulaciones(d, ant) {
  const r = d.resumen;
  const conPago = { t: 'Con pago', d: true, v: f => entero(f.con_pago) };
  return `
    <div class="row">
      ${tarjeta('Pedidos anulados', entero(r.cantidad), 'fa-ban', 'bg-secondary', r.cantidad, ant?.cantidad, entero)}
      ${tarjeta('Importe anulado', pesos(r.importe), 'fa-file-invoice-dollar', 'bg-warning', r.importe, ant?.importe, pesos)}
      ${tarjeta('Anulados que tenían pago', entero(r.con_pago), 'fa-hand-holding-usd', 'bg-info', r.con_pago, ant?.con_pago, entero)}
    </div>
    <p class="text-muted mb-0">El importe anulado no es plata perdida: incluye errores de carga y cambios que se volvieron a cargar.
      Cuenta el día en que se anuló. «Qué pasó con el pago» muestra la situación de hoy.</p>
    ${tabla('Por motivo', [{ t: 'Motivo', v: f => esc(motivo(f.motivo)) }, colCantidad, colImporte, conPago], d.por_motivo, 'No hubo anulaciones en el período.', ANCHOS_CANT_IMPORTE_PAGO)}
    ${tabla('Por quién anuló', [{ t: 'Usuario', v: f => esc(f.email) }, colCantidad, colImporte, conPago], d.por_usuario, 'No hubo anulaciones en el período.', ANCHOS_CANT_IMPORTE_PAGO)}
    ${tabla('Detalle', [
      colPedido,
      { t: 'Anulado el', v: f => fechaHora(f.fecha_hora) },
      colCliente,
      colMotivo,
      { t: 'Estaba', v: f => esc(ESTADOS[f.estado_anterior] || f.estado_anterior || '-') },
      { t: 'Anuló', v: f => esc(f.email) },
      colImporte,
      { t: 'Qué pasó con el pago', v: queHizoConElPago }
    ], d.detalle, 'No hubo anulaciones en el período.')}
    ${avisoRecorte(d.detalle, d.detalle_total)}`;
}

function htmlDevoluciones(d, ant) {
  const r = d.resumen;
  const p = d.pendiente;
  return `
    <div class="row">
      ${tarjeta('Devoluciones', entero(r.cantidad), 'fa-undo', 'bg-secondary', r.cantidad, ant?.cantidad, entero)}
      ${tarjeta('Importe devuelto', pesos(r.importe), 'fa-money-bill-wave', 'bg-danger', r.importe, ant?.importe, pesos)}
      ${tarjeta('Falta devolver (hoy)', pesos(p.importe), 'fa-exclamation-circle', 'bg-warning')}
    </div>
    <p class="text-muted mb-0">Cuenta el día en que se devolvió la plata. El total coincide con las devoluciones de Ventas por Período.</p>
    ${tabla('Por motivo', [{ t: 'Motivo', v: f => esc(motivo(f.motivo)) }, colCantidad, colImporte], d.por_motivo, 'No hubo devoluciones en el período.', ANCHOS_CANT_IMPORTE)}
    ${tabla('Por quién devolvió', [{ t: 'Usuario', v: f => esc(f.email) }, colCantidad, colImporte], d.por_usuario, 'No hubo devoluciones en el período.', ANCHOS_CANT_IMPORTE)}
    ${tabla('Por medio y cuenta', [{ t: 'Medio', v: f => esc(f.medio || '-') }, { t: 'Cuenta', v: f => esc(f.cuenta) }, colCantidad, colImporte], d.por_medio, 'No hubo devoluciones en el período.', ANCHOS_MEDIO_CUENTA)}
    ${tabla('Detalle', [
      colPedido,
      { t: 'Devuelto el', v: f => fechaHora(f.fecha_hora) },
      colCliente,
      colMotivo,
      { t: 'Devolvió', v: f => esc(f.email) },
      { t: 'Medio y cuenta', v: f => `${esc(f.medio || '-')}<div class="text-muted">${esc(f.cuenta)}</div>` },
      colImporte
    ], d.detalle, 'No hubo devoluciones en el período.')}
    ${avisoRecorte(d.detalle, d.detalle_total)}
    ${tabla('Pendiente de devolver hoy (no depende de las fechas)', [
      colPedido,
      { t: 'Fecha del pedido', v: f => fecha(f.fecha) },
      colCliente,
      { t: 'Estado', v: f => esc(ESTADOS[f.estado] || f.estado) },
      { t: 'Falta devolver', d: true, v: f => pesos(f.importe) }
    ], p.detalle, 'No hay plata pendiente de devolver.')}
    ${p.cantidad > p.detalle.length ? `<p class="text-warning font-weight-bold mt-2 mb-0">Se muestran ${entero(p.detalle.length)} de ${entero(p.cantidad)} pendientes.</p>` : ''}`;
}
