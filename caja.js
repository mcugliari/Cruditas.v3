// =============================================================================
// caja.js  ·  CIERRE DE CAJA DIARIO E HISTORIAL DE CIERRES
// =============================================================================
//
// QUÉ HACE
//   1) Cierre del día: muestra qué se cobró hoy y qué salió de la caja (gastos,
//      pagos a proveedores y retiros), calcula el efectivo que debería haber, y
//      permite cerrar comparándolo con el efectivo realmente contado.
//   2) Anular el cierre de hoy (reabre la caja).
//   3) Historial: lista de cierres por fechas y su detalle.
//   4) Arqueo de turno (script 43): contar el efectivo del cajón y registrarlo SIN
//      cerrar la caja ni mover plata (cambio de turno). Es una solapa de la ventana de
//      cierre, con el historial de arqueos del día. El detalle de cada cierre del
//      historial también muestra los arqueos de ese día (solo lectura).
//   La ventana muestra arriba el efectivo esperado (una sola vez), el detalle del día
//   plegado y dos solapas: "Cerrar caja" y "Arqueo de turno".
//   5) Cajón y reservas (script 44): si hay cuentas de reserva, al cerrar se indica cuánto QUEDA
//      en el cajón para mañana y a qué reserva(s) va el resto. La base valida que el reparto sume
//      exacto y crea las transferencias automáticas del cierre. Sin reservas, la ventana es la de siempre.
//   6) Ventas por unidad de negocio (script 45): dentro del "Ver detalle del día", una tabla con las ventas del día
//      por unidad de negocio (Empanada, Pizza...) y el neto cobrado en efectivo de cada uno, para decidir
//      cuánto va a cada reserva. Es solo informativa y se carga aparte: si falla, el cierre no se afecta.
//   7) Historial de cierres: el detalle muestra efectivo inicial, lo que quedó en caja y a qué reserva
//      pasó cada importe (sale de las transferencias automáticas del cierre).
//
// QUÉ CAMBIÓ RESPECTO DE LA VERSIÓN ANTERIOR
//   - Los números ya NO se calculan en el navegador: los calcula la base de datos
//     (funciones resumen_caja, cerrar_caja y anular_cierre, script 07). Lo que se
//     ve antes de cerrar es exactamente lo que se guarda.
//   - Las ventas se cuentan por la FECHA DE COBRO (el día en que el pedido pasó a
//     COMPLETADO), no por la fecha del pedido.
//   - El cierre resta los egresos del día.
//   - Se puede cerrar un día que solo tuvo egresos.
//   - El cierre se guarda completo o no se guarda (antes eran dos pasos separados).
//
// CÓMO SE CONECTA
//   index.html (modalCierreCaja, modalDetalleCierre, sección del historial), main.js
//   (conecta el historial), utils.js y config.js. Los nombres de las funciones
//   exportadas y los id del HTML son los mismos de siempre.
// =============================================================================

import { supabaseAdmin } from './config.js';
import { puedeAlMenos } from './roles.js';   // el rol decide si se ve "Anular cierre"
import {
  mostrarNotificacion, esc, mensajeErrorFuncion, mensajeErrorBD,
  formatearPesos, formatearFechaAR, obtenerFechaActualISO, confirmarAccion
} from './utils.js';


// El cálculo del día que se está viendo en la ventana de cierre (lo devuelve la
// función de la base "resumen_caja"). Lo guardamos acá para poder calcular la
// diferencia mientras el usuario escribe el efectivo contado.
// null significa "no hay nada para cerrar" (día vacío o ya cerrado).
let resumenCierreActual = null;

// Copia de los cierres que muestra el historial, para abrir el detalle sin volver
// a consultar (antes se guardaba en "window", una variable global; es más
// prolijo que sea una variable de este módulo).
let cierresCache = [];

// Arqueos de turno del rango consultado en el historial, agrupados por fecha ('AAAA-MM-DD' -> lista).
// null = no se pudieron cargar: en ese caso el detalle de un cierre simplemente no muestra la sección.
let arqueosPorFecha = null;

// Arqueo de turno: efectivo que el sistema espera en el cajón según el último resumen
// cargado (null = no se puede arquear: caja cerrada o error) y los arqueos de hoy.
let esperadoArqueo = null;
let contadorCargaArqueos = 0;   // evita que una carga lenta pise a una más nueva

// Cuentas de reserva de efectivo activas (a dónde puede ir lo que sale del cajón al cerrar) y las filas del
// reparto que se está armando. Cada fila: { id_cuenta: '' | 'id', monto: 'texto del importe' }.
let reservasCierre = [];
let filasReparto = [];

// Evita que la respuesta lenta de una carga anterior de "Ventas por unidad de negocio" pise a una más nueva.
let contadorCargaUnidadesNegocio = 0;

// Igual para el detalle del reparto a reservas en el historial de cierres.
let contadorCargaReparto = 0;

// Redondea a centavos (evita 0.30000000000000004 al sumar o restar decimales).
const redondear2 = (n) => Math.round(Number(n) * 100) / 100;

// -----------------------------------------------------------------------------
// htmlMovimientoCuentas  (interna)
//   Arma las filas de la tabla "Movimiento por cuenta": dónde quedó la plata del día.
//   Se usa en dos lugares: el cierre del día y el detalle de un cierre del historial.
//   Recibe: filas -> lista de { nombre, sinCuenta, entra, sale, traspasos, neto } (importes como número).
//   Devuelve: el HTML ('' si no hay filas). Son "items" de un list-group: quien la llama
//   los pone dentro de uno.
//     entra = ventas cobradas · sale = gastos, pagos a proveedores y retiros
//     traspasos = transferencias y ajustes (+ entra a la cuenta, - sale) · neto = entra - sale + traspasos
// -----------------------------------------------------------------------------
function htmlMovimientoCuentas(filas) {
  if (filas.length === 0) return '';

  // Las columnas se definen en styles.css (.mov-cuenta-fila), la misma grilla para el encabezado y
  // para cada fila. En pantallas angostas cada cuenta se muestra apilada: el nombre arriba y cada
  // importe con su rótulo (data-label), así nada se corta.

  const encabezado = `
    <div class="list-group-item bg-light py-1 small font-weight-bold text-uppercase">Movimiento por cuenta</div>
    <div class="list-group-item py-1 small text-muted mov-cuenta-fila mov-cuenta-cab">
      <span></span><span class="text-right">Entra</span><span class="text-right">Sale</span><span class="text-right">Traspasos y ajustes</span><span class="text-right">Neto</span>
    </div>`;

  const cuerpo = filas.map(f => {
    const neto = Number(f.neto);
    const traspasos = Number(f.traspasos || 0);
    return `
    <div class="list-group-item py-2 mov-cuenta-fila">
      <span class="mov-cuenta-nombre">${esc(f.nombre)}${f.sinCuenta ? '<br><small class="text-muted">cobros o pagos sin cuenta cargada</small>' : ''}</span>
      <span class="text-right" data-label="Entra">${formatearPesos(f.entra)}</span>
      <span class="text-right ${Number(f.sale) > 0 ? 'text-danger' : 'text-muted'}" data-label="Sale">${Number(f.sale) > 0 ? formatearPesos(-Number(f.sale)) : '-'}</span>
      <span class="text-right ${traspasos < 0 ? 'text-danger' : (traspasos > 0 ? 'text-success' : 'text-muted')}" data-label="Traspasos y ajustes">${traspasos === 0 ? '-' : (traspasos > 0 ? '+' : '') + formatearPesos(traspasos)}</span>
      <span class="text-right font-weight-bold" data-label="Neto">${formatearPesos(neto)}</span>
    </div>`;
  }).join('');

  return encabezado + cuerpo;
}


// -----------------------------------------------------------------------------
// htmlBannerEsperado  (interna)
//   El efectivo que el sistema espera en el cajón. Se muestra UNA sola vez, arriba de las
//   solapas "Cerrar caja" y "Arqueo de turno", porque las dos lo usan para comparar.
// -----------------------------------------------------------------------------
function htmlBannerEsperado(efectivoEsperado, efectivoInicial = 0) {
  // Si el día arrancó con efectivo en el cajón (lo que quedó del cierre anterior), se aclara que ya está incluido.
  const textoInicial = Number(efectivoInicial) > 0
    ? `<br><small class="text-muted">incluye ${formatearPesos(efectivoInicial)} que había al empezar el día</small>` : '';
  return `
    <div class="d-flex justify-content-between align-items-center p-3 mb-2 rounded border border-warning" style="background:#fff8e1;">
      <span><strong>EFECTIVO ESPERADO EN CAJA</strong><br>
        <small class="text-muted">lo que debería haber en el cajón según el sistema</small>${textoInicial}</span>
      <strong class="h4 mb-0">${formatearPesos(efectivoEsperado)}</strong>
    </div>`;
}


// =============================================================================
// 1. CIERRE DEL DÍA
// =============================================================================

// -----------------------------------------------------------------------------
// cargarResumenVentasDia
//   Se ejecuta cada vez que se abre la ventana de cierre. Le pide a la base el
//   resumen de hoy y dibuja uno de tres casos:
//     A) la caja de hoy ya está cerrada  -> aviso + botón para anular el cierre
//     B) no hay nada para cerrar         -> aviso
//     C) hay movimientos                 -> detalle y formulario para cerrar
// -----------------------------------------------------------------------------
// ---- Días sin cerrar (usa diferencias_caja, script 74) ----
let fechaCierre = null;                        // null = hoy; si no, el día atrasado que se está cerrando
let contadorResumen = 0;                       // descarta cargas viejas si se cambia de día rápido
let pendientesAnteriores = Promise.resolve([]);  // días sin cerrar anteriores al que se muestra

// Días posteriores al último cierre y anteriores a «fecha», con efectivo distinto de cero, del más viejo
// al más nuevo. Los anteriores a un cierre no se listan: ya no se pueden cerrar sin anularlo.
// Devuelve null si la consulta falla (el aviso no debe impedir cerrar la caja).
async function buscarDiasSinCerrar(fecha) {
  const ayer = new Date(Date.parse(fecha + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const { data, error } = await supabaseAdmin.rpc('diferencias_caja', { p_desde: '2000-01-01', p_hasta: ayer });
  if (error || !data) { console.error('No se pudieron revisar los días sin cerrar:', error); return null; }
  const ultimo = data.cierres.reduce((max, c) => c.fecha > max ? c.fecha : max, '');
  return data.sin_cierre
    .filter(d => d.fecha > ultimo && d.fecha < fecha && Number(d.neto) !== 0)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
}

// El recuadro se crea desde acá (arriba del resumen) para no tocar index.html.
function cajaAvisoDias() {
  let aviso = document.getElementById('aviso-dias-sin-cerrar');
  if (aviso) return aviso;
  const resumen = document.getElementById('contenedor-resumen-cierre');
  aviso = document.createElement('div');
  aviso.id = 'aviso-dias-sin-cerrar';
  resumen.parentNode.insertBefore(aviso, resumen);
  aviso.addEventListener('click', (e) => {
    const boton = e.target.closest('[data-cierre-accion]');
    if (!boton) return;
    if (boton.dataset.cierreAccion === 'ver') {
      document.getElementById('lista-dias-sin-cerrar').classList.toggle('d-none');
      return;
    }
    // 'elegir' trae la fecha; 'hoy' no trae ninguna.
    fechaCierre = boton.dataset.fecha || null;
    const obs = document.getElementById('cierre-observaciones');
    if (obs) obs.value = '';   // lo escrito para un día no pasa a otro
    cargarResumenVentasDia();
  });
  return aviso;
}

function dibujarAvisoDias(dias, fecha, esHoy) {
  const aviso = cajaAvisoDias();
  let html = '';
  if (!esHoy) {
    html += `<div class="alert alert-info py-2">Estás cerrando el <strong>${formatearFechaAR(fecha)}</strong>, un día atrasado.
      <button type="button" class="btn btn-accion btn-accion-ver ml-2" data-cierre-accion="hoy"><i class="fas fa-undo"></i> Volver a hoy</button></div>`;
  }
  if (dias === null) {
    html += '<p class="text-muted">No se pudo revisar si hay días sin cerrar.</p>';
  } else if (dias.length) {
    const total = dias.reduce((s, d) => s + Number(d.neto), 0);
    // El botón va solo en el más viejo: cerrar otro dejaría los anteriores sin poder cerrarse.
    const fila = (d, i) => `<div class="d-flex justify-content-between align-items-center border-top py-1">
        <span>${formatearFechaAR(d.fecha)}: <strong>${formatearPesos(d.neto)}</strong></span>
        ${i === 0 ? `<button type="button" class="btn btn-accion btn-accion-ok" data-cierre-accion="elegir" data-fecha="${d.fecha}"><i class="fas fa-lock"></i> Cerrar este día</button>` : ''}
      </div>`;
    const titulo = dias.length === 1
      ? `El ${formatearFechaAR(dias[0].fecha)} quedó sin cerrar`
      : `${dias.length} días sin cerrar, ${formatearPesos(total)} en efectivo`;
    html += `<div class="alert alert-warning py-2">
        <div class="font-weight-bold"><i class="fas fa-exclamation-triangle mr-1"></i>${titulo}</div>
        ${dias.length > 1 ? '<button type="button" class="btn btn-accion btn-accion-ver my-1" data-cierre-accion="ver"><i class="fas fa-list"></i> Ver los días</button>' : ''}
        <div id="lista-dias-sin-cerrar" class="${dias.length > 1 ? 'd-none' : ''}">${dias.map(fila).join('')}</div>
      </div>`;
  }
  aviso.innerHTML = html;
}


export async function cargarResumenVentasDia() {
  const contenedor = document.getElementById('contenedor-resumen-cierre');
  if (!contenedor) return;

  contenedor.innerHTML = `
    <div class="text-center py-3">
      <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
      Cargando totales del día...
    </div>
  `;

  const hoy = obtenerFechaActualISO();
  const fechaISO = fechaCierre || hoy;
  const esHoy = fechaISO === hoy;
  const miCarga = ++contadorResumen;
  const fechaTextoAR = formatearFechaAR(fechaISO);
  cajaAvisoDias().innerHTML = '';
  pendientesAnteriores = Promise.resolve([]);
  // El arqueo es solo de hoy: su solapa se oculta mientras se cierra un día atrasado.
  document.getElementById('tab-link-arqueo')?.parentElement.classList.toggle('d-none', !esHoy);
  if (!esHoy) $('#tab-link-cierre').tab('show');
  resumenCierreActual = null;
  esperadoArqueo = null;

  try {
    // .rpc('nombre', { parámetros }) ejecuta una función de la base y devuelve lo
    // que ella devuelve. Acá, "resumen" es un OBJETO con muchos datos, por ejemplo
    // resumen.total_ventas o resumen.efectivo_esperado (ver script 07).
    const { data: resumen, error } = await supabaseAdmin.rpc('resumen_caja', { p_fecha: fechaISO });
    if (error) throw error;
    if (miCarga !== contadorResumen) return;   // se pidió otro día mientras tanto

    // Con la caja de ese día cerrada no hay nada que avisar. Sin await: no frena el resumen.
    if (!resumen.cerrada) {
      pendientesAnteriores = buscarDiasSinCerrar(fechaISO);
      pendientesAnteriores.then(dias => { if (miCarga === contadorResumen) dibujarAvisoDias(dias, fechaISO, esHoy); });
    }

    // Panel de arqueo: con la caja abierta se puede arquear contra el esperado; con la caja
    // cerrada solo se ve el historial. Se prepara antes de los casos A/B/C (que pueden salir temprano).
    if (esHoy) {
      esperadoArqueo = resumen.cerrada ? null : (Number(resumen.efectivo_esperado) || 0);
      prepararPanelArqueo(!!resumen.cerrada);
      cargarArqueosDia();   // sin await: no frena el dibujo del resumen
    }

    // ---- CASO A: la caja de hoy ya está cerrada ----
    if (resumen.cerrada) {
      contenedor.innerHTML = `
        <div class="alert alert-warning text-center my-2 p-3">
          <h6 class="font-weight-bold mb-1">🔒 La caja del ${fechaTextoAR} ya se encuentra CERRADA.</h6>
          <p class="small mb-2">
            Total rendido: <strong>${formatearPesos(resumen.total_general)}</strong> |
            Dif. Efectivo: <strong>${formatearPesos(resumen.diferencia_efectivo)}</strong>
          </p>
          ${puedeAlMenos('DUENO') ? `<button type="button" class="btn btn-accion btn-accion-peligro mt-1" id="btn-anular-cierre">
            <i class="fas fa-lock-open"></i> Anular cierre y reabrir caja
          </button>` : ''}
        </div>
      `;
      alternarCamposFormulario(true);

      // El botón se acaba de crear, así que el evento se conecta acá, en el momento.
      document.getElementById('btn-anular-cierre')
        ?.addEventListener('click', () => anularCierreCaja(resumen.id_cierre));
      return;
    }

    // ---- CASO B: no hay nada para cerrar ----
    if (Number(resumen.cantidad_pedidos) === 0 && Number(resumen.cantidad_egresos) === 0
        && Number(resumen.cantidad_traspasos || 0) === 0) {
      contenedor.innerHTML = `
        <div class="alert alert-info text-center my-2">
          No hay ventas cobradas, egresos ni traspasos registrados el ${fechaTextoAR}.<br>
          <small>Las ventas se cuentan el día en que se cobran (pedidos completados).</small>
        </div>
      ` + htmlBannerEsperado(resumen.efectivo_esperado, resumen.efectivo_inicial);   // el arqueo se puede hacer igual, aun sin movimientos
      alternarCamposFormulario(true);
      return;
    }

    // ---- CASO C: hay movimientos para cerrar ----
    resumenCierreActual = resumen;
    alternarCamposFormulario(false);

    // Armamos el HTML sumando trozos de texto con "+=" (agrega al final del texto).
    // "html" es el DETALLE DEL DÍA (ventas, egresos, movimiento por cuenta): va plegado, porque quien
    // cierra solo necesita el efectivo esperado (banner de arriba) y contar el cajón.
    let html = '<div class="list-group mb-2">';

    // NUEVO (script 44): efectivo con el que arrancó el día en el cajón (lo que quedó en el cierre anterior).
    const efectivoInicial = Number(resumen.efectivo_inicial || 0);
    if (efectivoInicial !== 0) {
      html += `
        <div class="list-group-item d-flex justify-content-between align-items-center py-2">
          <span>Efectivo en caja al empezar el día <small class="text-muted">(lo que quedó del cierre anterior)</small></span>
          <span class="font-weight-bold">${formatearPesos(efectivoInicial)}</span>
        </div>`;
    }

    // VENTAS COBRADAS, una línea por medio de pago.
    // .filter() se queda con los medios que tuvieron ventas (los que solo tuvieron
    // egresos no van en esta sección) y .forEach() ejecuta algo por cada uno
    // (parecido a .map(), pero sin devolver una lista nueva).
    html += `<div class="list-group-item bg-light py-1 small font-weight-bold text-uppercase">Ventas cobradas ${esHoy ? 'hoy' : 'el ' + fechaTextoAR}</div>`;
    resumen.medios.filter(m => Number(m.cantidad) > 0).forEach(m => {
      html += `
        <div class="list-group-item d-flex justify-content-between align-items-center py-2">
          <span><strong>${esc(m.nombre)}</strong> <small class="text-muted">(${m.cantidad} ped.)</small></span>
          <span class="font-weight-bold">${formatearPesos(m.ventas)}</span>
        </div>`;
    });
    html += `
      <div class="list-group-item d-flex justify-content-between align-items-center bg-light py-2">
        <span><strong>TOTAL VENTAS:</strong></span>
        <strong class="text-success">${formatearPesos(resumen.total_ventas)}</strong>
      </div>`;

    // EGRESOS: solo se muestra la sección si hubo alguno.
    if (Number(resumen.cantidad_egresos) > 0) {
      html += `<div class="list-group-item bg-light py-1 small font-weight-bold text-uppercase">
                 Egresos del día <span class="text-muted font-weight-normal">(${resumen.cantidad_egresos} mov.)</span></div>`;

      // Función ayudante: agrega una línea de egreso solo si el monto es mayor a cero.
      const lineaEgreso = (texto, monto) => Number(monto) > 0 ? `
        <div class="list-group-item d-flex justify-content-between align-items-center py-2">
          <span>${texto}</span>
          <span class="font-weight-bold text-danger">${formatearPesos(-monto)}</span>
        </div>` : '';

      html += lineaEgreso('Gastos y pagos en efectivo', resumen.gastos_efectivo);
      html += lineaEgreso('Gastos y pagos por banco / otros medios <small class="text-muted">(no salen de la caja)</small>', resumen.gastos_banco);
      html += lineaEgreso('Retiros de efectivo <small class="text-muted">(del cajón)</small>', resumen.retiros_efectivo);
    }

    // MOVIMIENTO POR CUENTA: dónde quedó la plata del día.
    // La clave "cuentas" la calcula la base (script 12); si todavía no existe, no se muestra nada.
    html += htmlMovimientoCuentas((resumen.cuentas || []).map(c => ({
      nombre: c.nombre, sinCuenta: c.id_cuenta === null, entra: c.entra, sale: c.sale, traspasos: c.traspasos, neto: c.neto
    })));

    // TRASPASOS DE EFECTIVO: depósitos al banco, extracciones y ajustes en la cuenta Efectivo.
    // Cambian el efectivo esperado (la plata ya no está en la caja, o volvió), por eso se muestran
    // en una línea aparte. Se ve solo si hubo alguno (la clave la calcula la base, script 15).
    const traspasosEfectivo = Number(resumen.traspasos_efectivo || 0);
    if (traspasosEfectivo !== 0) {
      html += `
        <div class="list-group-item d-flex justify-content-between align-items-center py-2">
          <span>Traspasos y ajustes de efectivo <small class="text-muted">(depósitos, extracciones)</small></span>
          <span class="font-weight-bold ${traspasosEfectivo < 0 ? 'text-danger' : 'text-success'}">${traspasosEfectivo < 0 ? '' : '+'}${formatearPesos(traspasosEfectivo)}</span>
        </div>`;
    }

    // VENTAS POR UNIDAD DE NEGOCIO (script 45): el contenido se carga aparte, sin frenar el dibujo del resumen.
    html += `<div class="list-group-item py-2" id="ventas-por-grupo-cierre"><small class="text-muted">Cargando ventas por unidad de negocio...</small></div>`;

    // Cómo se llega al efectivo esperado (el importe está en el banner de arriba).
    html += `
      <div class="list-group-item py-2 small text-muted">
        <strong>Efectivo esperado</strong> = efectivo al empezar el día + ventas en efectivo − gastos en efectivo − retiros del cajón ± traspasos de efectivo
      </div>
    </div>`;

    // Banner con el efectivo esperado (siempre visible) + botón que despliega el detalle.
    contenedor.innerHTML = htmlBannerEsperado(resumen.efectivo_esperado, resumen.efectivo_inicial) + `
      <button type="button" class="btn btn-link btn-sm p-0 mb-2" data-toggle="collapse"
              data-target="#detalle-dia-cierre" aria-expanded="false" aria-controls="detalle-dia-cierre">
        <i class="fas fa-chevron-down"></i> Ver detalle del día
      </button>
      <div class="collapse" id="detalle-dia-cierre">${html}</div>`;

    cargarVentasPorUnidadNegocio(fechaISO);   // sin await: es informativo y no debe demorar el cierre

    // Reinicia el formulario y muestra el efectivo esperado como pista.
    const inputEf = document.getElementById('input-efectivo-real');
    if (inputEf) inputEf.value = '';
    actualizarDiferenciaEfectivo();

    // NUEVO (script 44): "queda en caja" y reparto a reservas (solo si hay reservas).
    await prepararBloqueQueda();

  } catch (err) {
    console.error('Error al cargar el resumen de caja:', err);
    contenedor.innerHTML = `<div class="alert alert-danger">Error: ${esc(mensajeErrorFuncion(err, 'cierre'))}</div>`;
    alternarCamposFormulario(true);
    prepararPanelArqueo(true);
  }
}


// -----------------------------------------------------------------------------
// alternarCamposFormulario  (interna)
//   Habilita o deshabilita los campos del formulario de cierre.
//   Recibe: deshabilitar -> true para bloquearlos, false para habilitarlos.
// -----------------------------------------------------------------------------
function alternarCamposFormulario(deshabilitar) {
  const inputEf = document.getElementById('input-efectivo-real');
  const inputObs = document.getElementById('cierre-observaciones');
  const btnConf = document.getElementById('btn-confirmar-cierre');

  if (inputEf) inputEf.disabled = deshabilitar;
  if (inputObs) inputObs.disabled = deshabilitar;
  if (btnConf) btnConf.disabled = deshabilitar;

  // "Queda en caja": con la caja cerrada o sin nada para cerrar, el bloque se oculta y se limpia.
  const inputQueda = document.getElementById('input-efectivo-queda');
  if (inputQueda) inputQueda.disabled = deshabilitar;
  if (deshabilitar) {
    document.getElementById('bloque-queda-cierre')?.classList.add('d-none');
    const contReparto = document.getElementById('contenedor-reparto-cierre');
    if (contReparto) contReparto.innerHTML = '';
    filasReparto = [];
  }

  const contDif = document.getElementById('contenedor-diferencia-efectivo');
  if (contDif && deshabilitar) contDif.innerHTML = '';
}


// -----------------------------------------------------------------------------
// actualizarDiferenciaEfectivo  (interna)
//   Compara el efectivo contado que se está escribiendo con el esperado y muestra
//   si hay sobrante, faltante o ninguna diferencia. Es solo informativo: la
//   diferencia que se guarda la calcula la base al cerrar.
// -----------------------------------------------------------------------------
function actualizarDiferenciaEfectivo() {
  const inputEf = document.getElementById('input-efectivo-real');
  const contDif = document.getElementById('contenedor-diferencia-efectivo');
  // Si no hay un cálculo cargado (nada para cerrar), no hay con qué comparar.
  if (!inputEf || !contDif || inputEf.disabled || !resumenCierreActual) return;

  const esperado = Number(resumenCierreActual.efectivo_esperado);
  const textoContado = inputEf.value.trim();

  if (textoContado === '') {
    contDif.innerHTML = '';   // el esperado ya se ve arriba: no se repite acá
    return;
  }

  // Math.round(x * 100) / 100 redondea a centavos: evita diferencias como
  // 0.30000000000000004 que aparecen al restar números con decimales en JavaScript.
  const dif = Math.round((Number(textoContado) - esperado) * 100) / 100;

  if (dif === 0) {
    contDif.innerHTML = `<span class="text-success">✔ Caja conforme (sin diferencia).</span>`;
  } else if (dif > 0) {
    contDif.innerHTML = `<span class="text-info">ℹ Sobrante de efectivo: +${formatearPesos(dif)}</span>`;
  } else {
    contDif.innerHTML = `<span class="text-danger">⚠️ Faltante de efectivo: ${formatearPesos(-Math.abs(dif))}</span>`;
  }
}


// -----------------------------------------------------------------------------
// nombreUnidadNegocio  (interna)
//   La unidad de negocio llega en mayúsculas desde la base ("EMPANADA"): se muestra con solo la primera en mayúscula.
// -----------------------------------------------------------------------------
function nombreUnidadNegocio(nombre) {
  const t = String(nombre || '');
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}


// -----------------------------------------------------------------------------
// htmlVentasPorUnidadNegocio  (interna)
//   Arma la tabla de ventas por unidad de negocio. Recibe: datos -> lo que devuelve ventas_por_unidad_negocio (script 45),
//   y letraGrande -> true en el detalle del historial (15 px); en la ventana del día queda compacta.
//   Columnas: Unidad de negocio | Unidades | Ventas brutas | Descuento docena | Neto | Neto cobrado en efectivo.
//   Esta última es la útil para decidir el reparto a reservas. Si la suma de las unidades de negocio no da el total
//   (pedidos viejos o editados), se agrega la fila "Otros / ajustes" con la diferencia.
// -----------------------------------------------------------------------------
function htmlVentasPorUnidadNegocio(datos, { letraGrande = false } = {}) {
  const chica = letraGrande ? '' : 'small';
  const estilo = letraGrande ? 'style="font-size: 0.95rem;"' : '';
  // Siempre en el mismo orden: alfabético y la unidad de negocio "OTROS" al final. Se ordena al mostrar (sobre una copia),
  // así vale también para los repartos ya guardados en los cierres, sin modificarlos.
  const esOtros = g => String(g.unidad_negocio).trim().toUpperCase() === 'OTROS' ? 1 : 0;
  const unidadesNegocio = [...(datos.unidades_negocio || [])].sort((a, b) =>
    esOtros(a) - esOtros(b) || String(a.unidad_negocio).localeCompare(String(b.unidad_negocio), 'es', { sensitivity: 'base' }));

  // La columna de promos aparece solo el día en que hubo alguna.
  const hayPromos = unidadesNegocio.some(g => Number(g.descuento_promo || 0) !== 0);

  const filas = unidadesNegocio.map(g => {
    const desc = Number(g.descuento_docena);
    const promo = Number(g.descuento_promo || 0);   // los cierres anteriores al script 92 no lo traen
    return `
      <tr>
        <td class="font-weight-bold">${esc(nombreUnidadNegocio(g.unidad_negocio))}</td>
        <td class="text-right">${Number(g.unidades)}</td>
        <td class="text-right">${formatearPesos(g.ventas_brutas)}</td>
        <td class="text-right ${desc > 0 ? 'text-danger' : 'text-muted'}">${desc > 0 ? formatearPesos(-desc) : '-'}</td>
        ${hayPromos ? `<td class="text-right ${promo > 0 ? 'text-danger' : 'text-muted'}">${promo > 0 ? formatearPesos(-promo) : '-'}</td>` : ''}
        <td class="text-right">${formatearPesos(g.neto)}</td>
        <td class="text-right font-weight-bold" style="background:#fff8e1;">${formatearPesos(g.neto_efectivo)}</td>
      </tr>`;
  }).join('');

  // Diferencia que no se pudo asignar a una unidad de negocio (solo si existe).
  const otros = Number(datos.otros_neto || 0);
  const otrosEf = Number(datos.otros_neto_efectivo || 0);
  const filaOtros = (otros !== 0 || otrosEf !== 0) ? `
      <tr class="text-muted">
        <td>Otros / ajustes<br><span class="${chica}">pedidos sin detalle o editados</span></td>
        <td class="text-right">-</td><td class="text-right">-</td><td class="text-right">-</td>${hayPromos ? '<td class="text-right">-</td>' : ''}
        <td class="text-right">${formatearPesos(otros)}</td>
        <td class="text-right" style="background:#fff8e1;">${formatearPesos(otrosEf)}</td>
      </tr>` : '';

  // Totales de la tabla: unidades, brutas y descuentos suman las unidades de negocio; el neto es el total vendido.
  const sumar = (campo) => unidadesNegocio.reduce((acc, g) => acc + Number(g[campo] || 0), 0);
  const descTotal = sumar('descuento_docena');
  const promoTotal = sumar('descuento_promo');

  return `
    <div class="${chica} font-weight-bold text-uppercase mb-1" ${estilo}>Ventas por unidad de negocio</div>
    <div class="table-responsive">
      <table class="table table-sm table-borderless mb-1 ${chica}" ${estilo}>
        <thead class="text-muted">
          <tr>
            <th>Unidad de negocio</th><th class="text-right">Unid.</th><th class="text-right">Ventas brutas</th>
            <th class="text-right">Desc. docena</th>${hayPromos ? '<th class="text-right">Desc. promos</th>' : ''}<th class="text-right">Neto</th>
            <th class="text-right" style="background:#fff8e1;">Neto en efectivo</th>
          </tr>
        </thead>
        <tbody>${filas}${filaOtros}</tbody>
        <tfoot class="border-top font-weight-bold">
          <tr>
            <td>Total</td>
            <td class="text-right">${sumar('unidades')}</td>
            <td class="text-right">${formatearPesos(sumar('ventas_brutas'))}</td>
            <td class="text-right ${descTotal > 0 ? 'text-danger' : 'text-muted'}">${descTotal > 0 ? formatearPesos(-descTotal) : '-'}</td>
            ${hayPromos ? `<td class="text-right ${promoTotal > 0 ? 'text-danger' : 'text-muted'}">${promoTotal > 0 ? formatearPesos(-promoTotal) : '-'}</td>` : ''}
            <td class="text-right">${formatearPesos(datos.total)}</td>
            <td class="text-right" style="background:#fff8e1;">${formatearPesos(datos.total_efectivo)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <div class="text-muted ${chica}" ${estilo}>Solo informativo. El neto en efectivo sirve para decidir cuánto va a cada reserva.</div>`;
}


// -----------------------------------------------------------------------------
// cargarVentasPorUnidadNegocio  (interna)
//   Pide a la base las ventas por unidad de negocio del día (función ventas_por_unidad_negocio, script 45) y las dibuja en el
//   lugar reservado dentro del detalle del día. Es informativo: si falla (por ejemplo, si todavía no se
//   ejecutó el script 45), muestra un aviso discreto y el cierre sigue funcionando.
//   Recibe: fechaISO -> día a consultar ('AAAA-MM-DD').
// -----------------------------------------------------------------------------
async function cargarVentasPorUnidadNegocio(fechaISO) {
  const miCarga = ++contadorCargaUnidadesNegocio;
  const lugar = document.getElementById('ventas-por-grupo-cierre');
  if (!lugar) return;

  try {
    const { data, error } = await supabaseAdmin.rpc('ventas_por_unidad_negocio', { p_fecha: fechaISO });
    if (error) throw error;
    if (miCarga !== contadorCargaUnidadesNegocio) return;   // llegó una carga más nueva: esta se descarta

    const destino = document.getElementById('ventas-por-grupo-cierre');
    if (!destino) return;   // la ventana cambió mientras tanto
    if (Number(data.cantidad_pedidos) === 0) {
      destino.classList.add('d-none');   // un día solo de egresos no tiene ventas que desglosar
      return;
    }
    destino.innerHTML = htmlVentasPorUnidadNegocio(data);
  } catch (err) {
    console.error('No se pudieron cargar las ventas por unidad de negocio:', err);
    if (miCarga !== contadorCargaUnidadesNegocio) return;
    const destino = document.getElementById('ventas-por-grupo-cierre');
    if (destino) destino.innerHTML = '<small class="text-muted">No se pudieron cargar las ventas por unidad de negocio.</small>';
  }
}


// -----------------------------------------------------------------------------
// mostrarUnidadesNegocioDelCierre  (interna)
//   Ventas por unidad de negocio en el detalle de un cierre del historial.
//   - Con copia guardada al cerrar (script 78): se muestra esa, aunque después cambien las unidades de negocio.
//   - Sin copia y cierre vigente: se calcula ahora y se avisa.
//   - Sin copia y cierre anulado: no se muestra, porque ese día pudo tener más movimientos después.
//   Recibe: cierre -> la fila del historial.
// -----------------------------------------------------------------------------
async function mostrarUnidadesNegocioDelCierre(cierre) {
  const lugar = document.getElementById('ventas-por-grupo-historial');
  if (!lugar) return;

  let datos = cierre.ventas_unidad_negocio;
  let aviso = '';

  if (!datos) {
    if (cierre.estado !== 'CERRADO') return;
    lugar.textContent = 'Cargando ventas por unidad de negocio...';
    try {
      const { data, error } = await supabaseAdmin.rpc('ventas_por_unidad_negocio', { p_fecha: cierre.fecha });
      if (error) throw error;
      datos = data;
      aviso = '<div class="alert alert-warning py-2 mb-2" style="font-size: 0.95rem;">'
        + 'Calculado hoy con las unidades de negocio actuales: puede diferir de lo que se veía el día del cierre.</div>';
    } catch (err) {
      console.error('No se pudieron cargar las ventas por unidad de negocio del cierre:', err);
      if (lugar.isConnected) lugar.textContent = 'No se pudieron cargar las ventas por unidad de negocio.';
      return;
    }
    // Si mientras tanto se abrió otro cierre, este lugar ya no está en la página: no se toca el nuevo.
    if (!lugar.isConnected) return;
  }

  // Un día sin ventas (solo egresos) no tiene nada para desglosar.
  lugar.innerHTML = Number(datos.cantidad_pedidos) === 0
    ? ''
    : `<div class="mb-3">${aviso}${htmlVentasPorUnidadNegocio(datos, { letraGrande: true })}</div>`;
}


// -----------------------------------------------------------------------------
// prepararBloqueQueda  (interna)
//   Muestra el campo "Queda en caja" y el reparto a reservas SOLO si existen cuentas de reserva
//   (efectivo activo que no es el cajón). Si no hay (o la consulta falla, por ejemplo si todavía no se
//   ejecutó el script 44), el bloque queda oculto y el cierre funciona como siempre.
// -----------------------------------------------------------------------------
async function prepararBloqueQueda() {
  const bloque = document.getElementById('bloque-queda-cierre');
  const inputQueda = document.getElementById('input-efectivo-queda');
  if (!bloque || !inputQueda) return;

  inputQueda.value = '';
  filasReparto = [];
  reservasCierre = [];

  try {
    const { data, error } = await supabaseAdmin
      .from('TB_BCUENTAS')
      .select('id, nombre')
      .eq('tipo', 'EFECTIVO').eq('es_caja_operativa', false).eq('activo', true)
      .order('nombre', { ascending: true });
    if (error) throw error;
    reservasCierre = data || [];
  } catch (err) {
    console.error('No se pudieron cargar las cuentas de reserva:', err);
  }

  bloque.classList.toggle('d-none', reservasCierre.length === 0);
  dibujarReparto();
}


// -----------------------------------------------------------------------------
// datosSalidaCajon  (interna)
//   Lee lo escrito en pantalla: efectivo contado, lo que queda en caja y, de ahí, lo que sale del cajón.
//   Devuelve { real, queda, salida, estado }:
//     estado 'sin_queda' -> no se escribió "queda" (queda todo en el cajón, no hay reparto)
//     estado 'sin_real'  -> se escribió "queda" pero todavía no el efectivo contado
//     estado 'invalido'  -> falta el contado o "queda" es negativo o mayor al contado
//     estado 'ok'        -> salida = contado - queda (puede ser 0)
// -----------------------------------------------------------------------------
function datosSalidaCajon() {
  const textoQueda = (document.getElementById('input-efectivo-queda')?.value || '').trim();
  const textoReal = (document.getElementById('input-efectivo-real')?.value || '').trim();
  if (textoQueda === '') return { real: null, queda: null, salida: 0, estado: 'sin_queda' };
  // Todavía no se escribió el efectivo contado: no hay con qué comparar (no se avisa nada).
  if (textoReal === '') return { real: null, queda: null, salida: 0, estado: 'sin_real' };

  const real = Number(textoReal);
  const queda = Number(textoQueda);
  if (isNaN(real) || isNaN(queda) || queda < 0 || queda > real + 0.004) {
    return { real, queda, salida: 0, estado: 'invalido' };
  }
  return { real, queda, salida: redondear2(real - queda), estado: 'ok' };
}


// -----------------------------------------------------------------------------
// autocompletarUltimaFila  (interna)
//   La última fila del reparto siempre se completa con lo que falta: salida - lo de las otras filas.
//   Con una sola fila, es toda la salida.
// -----------------------------------------------------------------------------
function autocompletarUltimaFila(salida) {
  if (filasReparto.length === 0) return;
  const ultima = filasReparto.length - 1;
  const otras = filasReparto.slice(0, ultima).reduce((acc, f) => acc + (Number(f.monto) || 0), 0);
  filasReparto[ultima].monto = String(Math.max(0, redondear2(salida - otras)));
}


// -----------------------------------------------------------------------------
// opcionesReservas  (interna)
//   <option> de las reservas para el desplegable de una fila del reparto.
// -----------------------------------------------------------------------------
function opcionesReservas(idElegida) {
  return reservasCierre.map(r =>
    `<option value="${r.id}" ${String(r.id) === String(idElegida) ? 'selected' : ''}>${esc(r.nombre)}</option>`).join('');
}


// -----------------------------------------------------------------------------
// dibujarReparto  (interna)
//   Dibuja las filas del reparto (reserva + importe) según lo que sale del cajón. Se llama al
//   cambiar el contado o el "queda", y al agregar o quitar una fila. Al escribir un importe NO se
//   redibuja (para no perder el foco): ahí solo se actualiza la última fila y el estado.
// -----------------------------------------------------------------------------
function dibujarReparto() {
  const cont = document.getElementById('contenedor-reparto-cierre');
  if (!cont) return;

  if (reservasCierre.length === 0) { cont.innerHTML = ''; filasReparto = []; return; }

  const d = datosSalidaCajon();
  if (d.estado === 'sin_queda' || d.estado === 'sin_real') { cont.innerHTML = ''; filasReparto = []; return; }
  if (d.estado === 'invalido') {
    filasReparto = [];
    cont.innerHTML = `<div class="small text-danger font-weight-bold">⚠️ Lo que queda en caja tiene que estar entre $0 y el efectivo contado.</div>`;
    return;
  }
  if (d.salida <= 0) {
    filasReparto = [];
    cont.innerHTML = `<div class="small text-success font-weight-bold">✔ No sale efectivo del cajón: queda todo.</div>`;
    return;
  }

  // Hay plata que sale: tiene que haber al menos una fila.
  if (filasReparto.length === 0) filasReparto = [{ id_cuenta: String(reservasCierre[0].id), monto: '' }];
  autocompletarUltimaFila(d.salida);

  const filas = filasReparto.map((f, i) => `
    <div class="form-row align-items-center mb-1">
      <div class="col-7">
        <select class="form-control form-control-sm reparto-cuenta" data-fila="${i}" aria-label="Reserva de destino">${opcionesReservas(f.id_cuenta)}</select>
      </div>
      <div class="col-4">
        <input type="number" step="0.01" min="0" class="form-control form-control-sm reparto-monto" data-fila="${i}" value="${esc(f.monto)}" aria-label="Importe">
      </div>
      <div class="col-1 text-right">
        ${filasReparto.length > 1 ? `<button type="button" class="btn btn-link btn-sm text-danger p-0 reparto-quitar" data-fila="${i}" title="Quitar">&times;</button>` : ''}
      </div>
    </div>`).join('');

  const puedeDividir = reservasCierre.length > filasReparto.length;
  cont.innerHTML = `
    <div class="small font-weight-bold mb-1">Pasan a reserva: <span class="text-primary">${formatearPesos(d.salida)}</span></div>
    ${filas}
    ${puedeDividir ? '<button type="button" class="btn btn-link btn-sm p-0 reparto-dividir">+ Repartir entre otra reserva</button>' : ''}
    <div class="small font-weight-bold mt-1" id="estado-reparto"></div>`;
  actualizarEstadoReparto();
}


// -----------------------------------------------------------------------------
// actualizarEstadoReparto  (interna)
//   Debajo del reparto: "Reparto completo" o cuánto falta / sobra repartir.
// -----------------------------------------------------------------------------
function actualizarEstadoReparto() {
  const estado = document.getElementById('estado-reparto');
  if (!estado) return;
  const { salida } = datosSalidaCajon();
  const repartido = redondear2(filasReparto.reduce((acc, f) => acc + (Number(f.monto) || 0), 0));
  const falta = redondear2(salida - repartido);
  if (falta === 0) {
    estado.className = 'small font-weight-bold mt-1 text-success';
    estado.textContent = '✔ Reparto completo.';
  } else {
    estado.className = 'small font-weight-bold mt-1 text-danger';
    estado.textContent = falta > 0
      ? `Falta repartir ${formatearPesos(falta)}.`
      : `Te pasaste por ${formatearPesos(Math.abs(falta))}.`;
  }
}


// -----------------------------------------------------------------------------
// validarReparto  (interna)
//   Controla el reparto antes de enviarlo (la base lo vuelve a validar).
//   Recibe: salida -> lo que sale del cajón.
//   Devuelve { error } con un texto, o { reparto } con la lista [{ id_cuenta, monto }] lista para la base.
// -----------------------------------------------------------------------------
function validarReparto(salida) {
  if (filasReparto.length === 0) return { error: 'Elegí a qué reserva va el efectivo que sale del cajón.' };
  const usadas = new Set();
  const reparto = [];
  for (const f of filasReparto) {
    const monto = redondear2(f.monto);
    if (f.id_cuenta === '' || isNaN(monto) || monto <= 0) {
      return { error: 'Cada reserva del reparto necesita un importe mayor a cero.' };
    }
    if (usadas.has(f.id_cuenta)) return { error: 'No repitas la misma reserva en el reparto.' };
    usadas.add(f.id_cuenta);
    reparto.push({ id_cuenta: Number(f.id_cuenta), monto });
  }
  const suma = redondear2(reparto.reduce((acc, r) => acc + r.monto, 0));
  if (suma !== redondear2(salida)) {
    return { error: `El reparto suma ${formatearPesos(suma)} y tienen que ser ${formatearPesos(salida)}.` };
  }
  return { reparto };
}


// -----------------------------------------------------------------------------
// conectarRepartoCierre  (interna)
//   Eventos del reparto. Las filas se redibujan, así que los eventos se conectan UNA vez en el
//   contenedor y se resuelve con e.target (delegación de eventos).
// -----------------------------------------------------------------------------
function conectarRepartoCierre() {
  const cont = document.getElementById('contenedor-reparto-cierre');
  if (!cont) return;

  cont.addEventListener('change', (e) => {
    const select = e.target.closest('.reparto-cuenta');
    if (select) filasReparto[Number(select.dataset.fila)].id_cuenta = select.value;
  });

  cont.addEventListener('input', (e) => {
    const input = e.target.closest('.reparto-monto');
    if (!input) return;
    const i = Number(input.dataset.fila);
    filasReparto[i].monto = input.value;
    // Si se tocó una fila que no es la última, la última se completa sola con lo que falta.
    if (i < filasReparto.length - 1) {
      autocompletarUltimaFila(datosSalidaCajon().salida);
      const ultimo = cont.querySelector(`.reparto-monto[data-fila="${filasReparto.length - 1}"]`);
      if (ultimo) ultimo.value = filasReparto[filasReparto.length - 1].monto;
    }
    actualizarEstadoReparto();
  });

  cont.addEventListener('click', (e) => {
    if (e.target.closest('.reparto-dividir')) {
      const libre = reservasCierre.find(r => !filasReparto.some(f => f.id_cuenta === String(r.id)));
      if (libre) filasReparto.push({ id_cuenta: String(libre.id), monto: '' });
      dibujarReparto();
      return;
    }
    const quitar = e.target.closest('.reparto-quitar');
    if (quitar) {
      filasReparto.splice(Number(quitar.dataset.fila), 1);
      dibujarReparto();
    }
  });
}


// -----------------------------------------------------------------------------
// anularCierreCaja
//   Anula el cierre indicado y reabre la caja. Pide confirmación y un motivo.
//   Recibe: idCierre -> número del cierre.
//   La base se ocupa de liberar los egresos y de reabrir los cobros del día.
// -----------------------------------------------------------------------------
export async function anularCierreCaja(idCierre, fechaDelCierre) {
  // Una sola ventana: avisa qué pasa al anular y pide el motivo (obligatorio).
  // confirmarAccion (utils.js) devuelve el texto escrito, o null si se cancela.
  const motivo = await confirmarAccion({
    titulo: 'Anular cierre de caja',
    mensaje: `¿Estás seguro de anular ${fechaDelCierre ? 'el cierre del ' + formatearFechaAR(fechaDelCierre) : 'el cierre actual'}? `
      + 'Quedará en el historial como ANULADO, se anulan su ajuste de diferencia y sus pases a reservas, y podrás cerrar ese día de nuevo.',
    pedirMotivo: true,
    textoConfirmar: 'Anular cierre',
    peligro: true
  });
  if (!motivo) return;   // canceló: no se anula nada

  const { error } = await supabaseAdmin.rpc('anular_cierre', { p_id: idCierre, p_motivo: motivo });

  if (error) {
    mostrarNotificacion(mensajeErrorFuncion(error, 'cierre'), 'danger');
    return;
  }

  mostrarNotificacion('Cierre anulado. Ya podés volver a cerrar ese día.');
  actualizarIndicadorCaja();   // el encabezado vuelve a "Caja abierta"
  refrescarHistorialCierres();   // el historial (si ya estaba consultado) refleja la anulación
  // Desde el Historial la ventana de caja está cerrada: no hace falta recalcularla (se carga al abrirla).
  if (document.getElementById('modalCierreCaja')?.classList.contains('show')) {
    await cargarResumenVentasDia();   // vuelve a calcular y mostrar el día
  }
}


// =============================================================================
// 1b. ARQUEO DE TURNO  (script 43)
// =============================================================================
// Sirve para el cambio de turno: se cuenta el efectivo del cajón y se registra cuánto
// había contra cuánto esperaba el sistema. NO cierra la caja, NO mueve plata y NO bloquea
// nada: se puede seguir cobrando y cargando gastos. Los arqueos no se borran: el Dueño
// puede anular uno (con motivo). La diferencia que importa para el cierre es la del cierre.
//
// Funciones de la base: registrar_arqueo (Encargado y Dueño) y anular_arqueo (solo Dueño).
// La lista se lee directo de TB_TARQUEOS_CAJA (solo lectura para Encargado y Dueño).

const ZONA_HORARIA_AR = 'America/Argentina/Buenos_Aires';

// Hora (HH:MM) de un momento guardado en la base, siempre en hora de Argentina.
function horaDeArqueo(momentoISO) {
  const d = new Date(momentoISO);
  if (isNaN(d)) return '';
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: ZONA_HORARIA_AR });
}

// Importe con signo: +$ 1.500 / -$ 500 / $ 0 (redondeado a centavos; los centavos solo si los hay).
function importeConSigno(n) {
  const v = Math.round(Number(n) * 100) / 100;
  return (v > 0 ? '+' : '') + formatearPesos(v);
}

// Texto con color para una diferencia (contado - esperado).
function htmlDiferenciaArqueo(dif) {
  const v = Math.round(Number(dif) * 100) / 100;
  if (v === 0) return '<span class="text-success">✔ sin diferencia</span>';
  if (v > 0) return `<span class="text-info">sobrante ${importeConSigno(v)}</span>`;
  return `<span class="text-danger">faltante ${importeConSigno(v)}</span>`;
}

// Habilita o bloquea el formulario del arqueo. Con la caja cerrada no hay nada que verificar.
function prepararPanelArqueo(cajaCerrada) {
  const input = document.getElementById('input-arqueo-efectivo');
  const obs = document.getElementById('arqueo-observaciones');
  const btn = document.getElementById('btn-registrar-arqueo');
  const aviso = document.getElementById('arqueo-aviso');
  const contDif = document.getElementById('contenedor-diferencia-arqueo');

  if (input) input.disabled = cajaCerrada;
  if (obs) obs.disabled = cajaCerrada;
  if (btn) btn.disabled = cajaCerrada;
  if (aviso) {
    aviso.innerHTML = cajaCerrada
      ? '<div class="alert alert-warning small py-2 mb-2">La caja de hoy está cerrada: ya no se pueden registrar arqueos. Abajo queda el historial del día.</div>'
      : '';
  }
  if (contDif && cajaCerrada) contDif.innerHTML = '';
  if (!cajaCerrada) actualizarDiferenciaArqueo();
}

// Mientras se escribe el efectivo contado, muestra la diferencia contra lo esperado.
function actualizarDiferenciaArqueo() {
  const input = document.getElementById('input-arqueo-efectivo');
  const contDif = document.getElementById('contenedor-diferencia-arqueo');
  if (!input || !contDif || input.disabled || esperadoArqueo === null) return;

  const texto = input.value.trim();
  if (texto === '') {
    contDif.innerHTML = '';   // el esperado ya se ve arriba: no se repite acá
    return;
  }
  const dif = Math.round((Number(texto) - esperadoArqueo) * 100) / 100;
  contDif.innerHTML = htmlDiferenciaArqueo(dif);
}

// Dibuja la lista de arqueos (la usan la solapa "Arqueo de turno" y el detalle de un cierre del historial).
//   arqueos        -> filas de TB_TARQUEOS_CAJA ya ordenadas de más viejo a más nuevo (activos y anulados)
//   permitirAnular -> true muestra el botón "Anular" en los activos (solo en la solapa y solo para el Dueño)
// La "variación" compara la diferencia de cada arqueo con la del arqueo ACTIVO anterior: muestra
// cuánto cambió entre un turno y otro.
function htmlListaArqueos(arqueos, { permitirAnular = false } = {}) {
  let difAnterior = null;       // diferencia del último arqueo activo ya dibujado
  let horaAnterior = '';

  return '<div class="list-group">' + arqueos.map(a => {
    const anulado = a.estado !== 'ACTIVO';
    const hora = horaDeArqueo(a.created_at);
    const dif = Number(a.diferencia);

    // Variación contra el arqueo activo anterior (solo para los activos).
    let lineaVariacion = '';
    if (!anulado) {
      if (difAnterior !== null) {
        const v = Math.round((dif - difAnterior) * 100) / 100;
        const clase = v === 0 ? 'text-muted' : (v > 0 ? 'text-success' : 'text-danger');
        lineaVariacion = `<div class="small ${clase}" title="Cuánto cambió la diferencia respecto del arqueo anterior">Variación desde el arqueo de las ${esc(horaAnterior)}: <strong>${importeConSigno(v)}</strong></div>`;
      }
      difAnterior = dif;
      horaAnterior = hora;
    }

    return `
      <div class="list-group-item py-2 ${anulado ? 'text-muted' : ''}">
        <div class="d-flex justify-content-between align-items-center">
          <span><strong>${esc(hora)}</strong>
            <small class="text-muted">${a.usuario ? '· ' + esc(a.usuario) : ''}</small>
            ${anulado ? '<span class="badge badge-danger ml-1">ANULADO</span>' : ''}</span>
          ${!anulado && permitirAnular ? `<button type="button" class="btn btn-sm btn-outline-danger py-0" data-arqueo-anular="${a.id}" title="Anular este arqueo"><i class="fas fa-ban"></i> Anular</button>` : ''}
        </div>
        <div class="small" style="${anulado ? 'text-decoration: line-through;' : ''}">
          Esperado <strong>${formatearPesos(a.efectivo_sistema)}</strong> ·
          Contado <strong>${formatearPesos(a.efectivo_real)}</strong> ·
          ${htmlDiferenciaArqueo(dif)}
        </div>
        ${lineaVariacion}
        ${a.observaciones ? `<div class="small text-muted" style="white-space: pre-line;">${esc(a.observaciones)}</div>` : ''}
        ${anulado && a.motivo_anulacion ? `<div class="small text-danger">Motivo de anulación: ${esc(a.motivo_anulacion)}</div>` : ''}
      </div>`;
  }).join('') + '</div>';
}


// Trae los arqueos de hoy y los dibuja (del más viejo al más nuevo: orden de turnos).
async function cargarArqueosDia() {
  const lista = document.getElementById('lista-arqueos');
  const contador = document.getElementById('arqueo-contador');
  if (!lista) return;

  const miCarga = ++contadorCargaArqueos;
  lista.innerHTML = '<div class="text-center text-muted small py-2"><span class="spinner-border spinner-border-sm"></span> Cargando arqueos...</div>';

  const { data, error } = await supabaseAdmin
    .from('TB_TARQUEOS_CAJA')
    .select('id, efectivo_sistema, efectivo_real, diferencia, observaciones, estado, motivo_anulacion, usuario, created_at')
    .eq('fecha', obtenerFechaActualISO())
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (miCarga !== contadorCargaArqueos) return;   // llegó una carga más nueva

  if (error) {
    lista.innerHTML = `<div class="text-danger small py-2">No se pudieron cargar los arqueos: ${esc(mensajeErrorBD(error))}</div>`;
    return;
  }

  const arqueos = data || [];
  const activos = arqueos.filter(a => a.estado === 'ACTIVO');
  if (contador) contador.innerText = String(activos.length);

  if (arqueos.length === 0) {
    lista.innerHTML = '<div class="text-muted small py-2">Todavía no se registró ningún arqueo hoy.</div>';
    return;
  }

  lista.innerHTML = htmlListaArqueos(arqueos, { permitirAnular: puedeAlMenos('DUENO') });
}

// Botón "Registrar arqueo".
async function registrarArqueo() {
  const input = document.getElementById('input-arqueo-efectivo');
  const obsInput = document.getElementById('arqueo-observaciones');
  const btn = document.getElementById('btn-registrar-arqueo');
  if (!input || !btn || input.disabled) return;

  const texto = input.value.trim();
  const contado = Number(texto);
  if (texto === '' || !isFinite(contado) || contado < 0) {
    mostrarNotificacion('Ingresá el efectivo contado en el cajón (un importe válido, sin negativos).', 'warning');
    input.focus();
    return;
  }

  // El esperado que se muestra es el de cuando se abrió la ventana; la base lo recalcula al registrar.
  const detalleDif = esperadoArqueo === null ? '' :
    ` El sistema esperaba ${formatearPesos(esperadoArqueo)}.`;
  const ok = await confirmarAccion({
    titulo: 'Registrar arqueo',
    mensaje: `Vas a registrar un arqueo con ${formatearPesos(contado)} contados.${detalleDif} No cierra la caja ni mueve plata.`,
    textoConfirmar: 'Registrar arqueo'
  });
  if (!ok) return;

  btn.disabled = true;
  btn.innerText = 'Registrando...';
  try {
    const { data, error } = await supabaseAdmin.rpc('registrar_arqueo', {
      p_efectivo_real: contado,
      p_observaciones: obsInput?.value.trim() || null
    });
    if (error) {
      mostrarNotificacion(mensajeErrorFuncion(error, 'arqueo'), 'danger');
      // Si la caja se cerró mientras tanto, se refresca para que el panel quede bloqueado.
      if ((error.message || '').includes('caja_ya_cerrada')) await cargarResumenVentasDia();
      return;
    }

    // Lo que cuenta es lo que calculó la base.
    const dif = Number(data.diferencia);
    let mensaje = 'Arqueo registrado: ' + (dif === 0 ? 'sin diferencia'
      : (dif > 0 ? `sobrante de ${formatearPesos(dif)}` : `faltante de ${formatearPesos(Math.abs(dif))}`));
    const variacion = data.variacion === null || data.variacion === undefined ? null : Number(data.variacion);
    if (variacion !== null && variacion !== 0) {
      mensaje += `. Cambió ${importeConSigno(variacion)} desde el arqueo anterior`;
    }
    mostrarNotificacion(mensaje);

    input.value = '';
    if (obsInput) obsInput.value = '';
    await cargarResumenVentasDia();   // refresca el esperado y la lista de arqueos
  } catch (err) {
    console.error('Error al registrar el arqueo:', err);
    mostrarNotificacion('No se pudo registrar el arqueo. Revisá tu conexión e intentá de nuevo.', 'danger');
  } finally {
    btn.innerText = 'Registrar arqueo';
    // Si la caja se cerró mientras tanto, cargarResumenVentasDia ya lo dejó bloqueado.
    if (esperadoArqueo !== null) btn.disabled = false;
  }
}

// Anular un arqueo (solo Dueño): pide motivo. No se borra, queda marcado como ANULADO.
async function anularArqueo(idArqueo) {
  const motivo = await confirmarAccion({
    titulo: 'Anular arqueo',
    mensaje: '¿Anular este arqueo? Queda en el historial como ANULADO y deja de contar para la variación entre turnos.',
    pedirMotivo: true,
    textoConfirmar: 'Anular arqueo',
    peligro: true
  });
  if (!motivo) return;

  const { error } = await supabaseAdmin.rpc('anular_arqueo', { p_id: idArqueo, p_motivo: motivo });
  if (error) {
    mostrarNotificacion(mensajeErrorFuncion(error, 'arqueo'), 'danger');
    return;
  }
  mostrarNotificacion('Arqueo anulado.');
  await cargarArqueosDia();
}


// -----------------------------------------------------------------------------
// inicializarCierreCaja
//   Conecta los eventos de la ventana de cierre. main.js la ejecuta una sola vez
//   al cargar la página.
// -----------------------------------------------------------------------------
export function inicializarCierreCaja() {
  // Cada vez que la ventana empieza a abrirse, se recalcula el resumen del día.
  $('#modalCierreCaja').on('show.bs.modal', function () {
    fechaCierre = null;   // la ventana siempre abre en el día de hoy
    // El formulario del arqueo arranca limpio (el panel queda cerrado, como en el HTML).
    const inputArq = document.getElementById('input-arqueo-efectivo');
    const obsArq = document.getElementById('arqueo-observaciones');
    if (inputArq) inputArq.value = '';
    if (obsArq) obsArq.value = '';
    $('#tab-link-cierre').tab('show');   // la ventana siempre abre en "Cerrar caja"
    cargarResumenVentasDia();
  });

  // Arqueo de turno: diferencia en vivo, botón registrar y botón anular (uno por fila de la lista).
  document.getElementById('input-arqueo-efectivo')?.addEventListener('input', actualizarDiferenciaArqueo);
  document.getElementById('btn-registrar-arqueo')?.addEventListener('click', registrarArqueo);
  document.getElementById('lista-arqueos')?.addEventListener('click', (e) => {
    const boton = e.target.closest('[data-arqueo-anular]');
    if (boton) anularArqueo(Number(boton.dataset.arqueoAnular));
  });

  // Mientras se escribe el efectivo contado, se muestra la diferencia (y se recalcula el reparto a reservas).
  document.getElementById('input-efectivo-real')?.addEventListener('input', () => {
    actualizarDiferenciaEfectivo();
    dibujarReparto();
  });
  // "Queda en caja": al escribirlo se arma el reparto de lo que sale del cajón.
  document.getElementById('input-efectivo-queda')?.addEventListener('input', dibujarReparto);
  conectarRepartoCierre();

  // Botón "Confirmar y cerrar caja".
  document.getElementById('btn-confirmar-cierre')?.addEventListener('click', async () => {
    const inputEf = document.getElementById('input-efectivo-real');

    if (!resumenCierreActual) {
      mostrarNotificacion('No hay nada para cerrar.', 'warning');
      return;
    }
    if (!inputEf || inputEf.value.trim() === '') {
      mostrarNotificacion('Por favor ingresá la cantidad de efectivo real contado en caja.', 'warning');
      inputEf?.focus();
      return;
    }
    const efectivoReal = Number(inputEf.value);

    // NUEVO (script 44): "queda en caja" y reparto a reservas. Solo cuenta si el bloque está a la vista
    // (hay reservas) y se escribió un "queda"; si no, queda todo lo contado en el cajón (como siempre).
    let efectivoQueda = null;
    let reparto = null;
    const bloqueVisible = !document.getElementById('bloque-queda-cierre')?.classList.contains('d-none');
    const d = datosSalidaCajon();
    if (bloqueVisible && d.estado !== 'sin_queda' && d.estado !== 'sin_real') {
      if (d.estado === 'invalido') {
        mostrarNotificacion('Lo que queda en caja tiene que estar entre $0 y el efectivo contado.', 'warning');
        document.getElementById('input-efectivo-queda')?.focus();
        return;
      }
      efectivoQueda = redondear2(d.queda);
      if (d.salida > 0) {
        const r = validarReparto(d.salida);
        if (r.error) {
          mostrarNotificacion(r.error, 'warning');
          return;
        }
        reparto = r.reparto;
      }
    }

    // Resumen de lo que se va a hacer (la ventana respeta los saltos de línea).
    let mensajeConfirmar = '¿Estás seguro de confirmar y cerrar la caja diaria?';
    let avisoQuedaTodo = '';   // se muestra aparte, en un recuadro amarillo (utils.confirmarAccion, parámetro `aviso`)
    if (efectivoQueda !== null) {
      mensajeConfirmar += `\n\nQueda en caja para mañana: ${formatearPesos(efectivoQueda)}`;
      if (reparto) {
        mensajeConfirmar += `\nPasa a reserva: ${formatearPesos(d.salida)}`;
        reparto.forEach(r => {
          const nombre = reservasCierre.find(x => x.id === r.id_cuenta)?.nombre || 'Reserva';
          mensajeConfirmar += `\n  · ${nombre}: ${formatearPesos(r.monto)}`;
        });
      }
    }
    // Hay reservas pero no se escribió "queda": todo lo contado queda en el cajón. Se dice antes de cerrar
    // para que no pase por olvido. No bloquea: con "Volver" se puede corregir.
    else if (bloqueVisible && efectivoReal > 0) {
      avisoQuedaTodo = `Queda todo en la caja (${formatearPesos(efectivoReal)}). No pasa nada a las reservas.`;
    }

    // Se cierra el día que está en pantalla (el del resumen), no «hoy».
    const fechaACerrar = resumenCierreActual.fecha;
    mensajeConfirmar = `Día que se cierra: ${formatearFechaAR(fechaACerrar)}\n\n${mensajeConfirmar}`;
    // Aviso, sin bloquear: cerrar ahora deja afuera para siempre los días anteriores pendientes.
    const pendientes = await pendientesAnteriores;
    if (resumenCierreActual?.fecha !== fechaACerrar) return;   // cambiaron de día mientras tanto
    if (pendientes?.length) {
      const total = pendientes.reduce((s, x) => s + Number(x.neto), 0);
      mensajeConfirmar += `\n\nATENCIÓN: hay ${pendientes.length} día(s) anteriores sin cerrar (${formatearPesos(total)} en efectivo). `
        + 'Si cerrás igual, no van a entrar en el esperado y no vas a poder cerrarlos sin anular este cierre.';
    }

    // Ventana propia de confirmación (se abre encima de la ventana de cierre).
    const ok = await confirmarAccion({
      titulo: 'Cerrar caja',
      mensaje: mensajeConfirmar,
      aviso: avisoQuedaTodo,
      textoConfirmar: 'Sí, cerrar caja'
    });
    if (!ok) return;

    const btn = document.getElementById('btn-confirmar-cierre');
    btn.disabled = true;
    btn.innerText = 'Guardando cierre...';

    const obs = document.getElementById('cierre-observaciones')?.value.trim() || null;

    try {
      // UNA sola llamada: la función cerrar_caja guarda la cabecera, el detalle por
      // medio de pago y la vinculación de los egresos, todo junto. Si algo falla,
      // no se guarda nada. Los nombres p_... son los parámetros de la función (script 07).
      // Los datos de "queda" y reparto solo se envían si se usaron (son opcionales en la base).
      const parametros = {
        p_fecha: fechaACerrar,
        p_efectivo_real: efectivoReal,
        p_observaciones: obs
      };
      if (efectivoQueda !== null) {
        parametros.p_efectivo_queda = efectivoQueda;
        parametros.p_reparto = reparto;   // null si no sale nada del cajón
      }
      const { data, error } = await supabaseAdmin.rpc('cerrar_caja', parametros);

      if (error) {
        mostrarNotificacion(mensajeErrorFuncion(error, 'cierre'), 'danger');
        return;
      }

      // "data" trae lo que calculó la base: la diferencia que cuenta es la del servidor.
      const dif = Number(data.diferencia);
      const textoDif = dif === 0 ? 'sin diferencia'
        : (dif > 0 ? `sobrante de ${formatearPesos(dif)}` : `faltante de ${formatearPesos(Math.abs(dif))}`);

      const textoReparto = Number(data.efectivo_reparto) > 0
        ? ` Pasaron ${formatearPesos(data.efectivo_reparto)} a reserva.` : '';
      mostrarNotificacion(`¡Cierre de caja guardado con éxito! (${textoDif}).${textoReparto}`);
      actualizarIndicadorCaja();   // el encabezado pasa a "Caja cerrada"
      refrescarHistorialCierres();   // el historial (si ya estaba consultado) muestra el cierre nuevo
      // Tras un día atrasado la ventana queda abierta en hoy, con la lista de pendientes actualizada.
      if (fechaACerrar === obtenerFechaActualISO()) {
        $('#modalCierreCaja').modal('hide');
      } else {
        fechaCierre = null;
        document.getElementById('cierre-observaciones').value = '';
        cargarResumenVentasDia();
      }

    } catch (err) {
      console.error('Error al guardar el cierre de caja:', err);
      mostrarNotificacion('No se pudo guardar el cierre. Revisá tu conexión e intentá de nuevo.', 'danger');
    } finally {
      // Se ejecuta siempre: el botón vuelve a quedar como estaba.
      btn.disabled = false;
      btn.innerText = 'CONFIRMAR Y CERRAR CAJA';
    }
  });
}


// =============================================================================
// 2. HISTORIAL DE CIERRES
// =============================================================================

// -----------------------------------------------------------------------------
// inicializarHistorialCierres
//   Prepara el filtro (por defecto, el mes actual) y carga la tabla.
// -----------------------------------------------------------------------------
export async function inicializarHistorialCierres() {
  const inputDesde = document.getElementById('filtro-cierre-desde');
  const inputHasta = document.getElementById('filtro-cierre-hasta');

  const hoy = obtenerFechaActualISO();
  // hoy.slice(0, 8) toma los primeros 8 caracteres de 'AAAA-MM-DD' ('AAAA-MM-')
  // y le agregamos '01': el primer día del mes actual.
  const primerDiaMes = hoy.slice(0, 8) + '01';

  if (inputDesde && !inputDesde.value) inputDesde.value = primerDiaMes;
  if (inputHasta && !inputHasta.value) inputHasta.value = hoy;

  await cargarTablaHistorialCierres();
}


// -----------------------------------------------------------------------------
// refrescarHistorialCierres  (interna)
//   Vuelve a cargar la tabla del historial después de cerrar o anular un cierre.
//   Solo si el historial ya se consultó (tiene las dos fechas puestas); si todavía no se
//   abrió, no hace falta: se carga solo al entrar a la sección. Sin "await": no frena nada.
// -----------------------------------------------------------------------------
// Se engancha una sola vez: las filas se vuelven a dibujar en cada consulta.
let anulacionEnlazada = false;
function escucharAnulacionHistorial(contenedor) {
  if (anulacionEnlazada) return;
  anulacionEnlazada = true;
  contenedor.addEventListener('click', (e) => {
    const boton = e.target.closest('[data-anular-cierre]');
    if (boton) anularCierreCaja(Number(boton.dataset.anularCierre), boton.dataset.fecha);
  });
}

function refrescarHistorialCierres() {
  const desde = document.getElementById('filtro-cierre-desde')?.value;
  const hasta = document.getElementById('filtro-cierre-hasta')?.value;
  if (desde && hasta) cargarTablaHistorialCierres();
}


// -----------------------------------------------------------------------------
// cargarTablaHistorialCierres
//   Trae los cierres del rango de fechas elegido y dibuja la tabla.
// -----------------------------------------------------------------------------
export async function cargarTablaHistorialCierres() {
  const contenedor = document.getElementById('tabla-historial-cierres-body');
  if (!contenedor) return;

  const desde = document.getElementById('filtro-cierre-desde')?.value;
  const hasta = document.getElementById('filtro-cierre-hasta')?.value;

  if (!desde || !hasta) {
    mostrarNotificacion('Ingresá ambas fechas para consultar.', 'warning');
    return;
  }

  contenedor.innerHTML = `<tr><td colspan="7" class="text-center py-3"><span class="spinner-border spinner-border-sm"></span> Buscando cierres...</td></tr>`;

  try {
    // Además de la cabecera, se traen los datos de egresos y, para cada medio de
    // pago del cierre, sus montos (TB_DCIERRE_CAJA) con el nombre del medio.
    const { data: cierres, error } = await supabaseAdmin
      .from('TB_TCIERRE_CAJA')
      .select(`
        id, fecha, total_general, efectivo_sistema, efectivo_real, diferencia_efectivo,
        gastos_efectivo, gastos_banco, total_gastos, retiros_efectivo, observaciones, estado,
        efectivo_inicial, efectivo_queda, ventas_unidad_negocio,
        TB_DCIERRE_CAJA (
          monto, egresos, saldo_neto, cantidad_transacciones, TB_BMEDIO_PAGO ( nombre )
        ),
        TB_DCIERRE_CUENTA (
          entra, sale, traspasos, neto, TB_BCUENTAS ( nombre, tipo )
        )
      `)
      .gte('fecha', desde)
      .lte('fecha', hasta)
      .order('fecha', { ascending: false })
      .order('id', { ascending: false });

    if (error) throw error;

    cierresCache = cierres || [];
    arqueosPorFecha = null;
    escucharAnulacionHistorial(contenedor);

    // Solo se puede anular el cierre vigente más reciente de TODOS (no solo del rango filtrado):
    // la base rechaza los demás (cierre_posterior_existe). Es una acción solo del Dueño.
    let idAnulable = null;
    if (puedeAlMenos('DUENO')) {
      const { data: ultimo } = await supabaseAdmin.from('TB_TCIERRE_CAJA')
        .select('id').eq('estado', 'CERRADO').order('fecha', { ascending: false }).limit(1);
      idAnulable = ultimo?.[0]?.id ?? null;
    }

    if (cierresCache.length === 0) {
      contenedor.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-3">No se encontraron cierres entre ${esc(formatearFechaAR(desde))} y ${esc(formatearFechaAR(hasta))}.</td></tr>`;
      return;
    }

    contenedor.innerHTML = cierresCache.map(c => {
      const esCerrado = c.estado === 'CERRADO';
      const badgeClass = esCerrado ? 'badge-success' : 'badge-danger';
      const dif = Number(c.diferencia_efectivo || 0);
      // Operador ternario anidado: 0 -> neutro, positivo (sobrante) -> celeste, negativo -> rojo.
      const difClass = dif === 0 ? 'text-dark' : (dif > 0 ? 'text-info' : 'text-danger');

      return `
        <tr class="${esCerrado ? '' : 'text-muted'}">
          <td><span class="badge badge-secondary">#${c.id}</span></td>
          <td>${formatearFechaAR(c.fecha)}</td>
          <td><span class="badge ${badgeClass}">${esc(c.estado)}</span></td>
          <td class="text-right">${formatearPesos(c.total_general)}</td>
          <td class="text-right">${formatearPesos(c.efectivo_real)}</td>
          <td class="text-right ${difClass} font-weight-bold">${formatearPesos(dif)}</td>
          <td class="text-right">
            <button class="btn btn-accion btn-accion-ver" data-action="ver-detalle-cierre" data-id="${c.id}">
              <i class="fas fa-eye"></i> Ver detalle
            </button>
            ${Number(c.id) === Number(idAnulable) ? `
            <button type="button" class="btn btn-accion btn-accion-peligro ml-3" data-anular-cierre="${c.id}" data-fecha="${c.fecha}">
              <i class="fas fa-ban"></i> Anular cierre
            </button>` : ''}
          </td>
        </tr>`;
    }).join('');

    // Arqueos del mismo rango, para mostrarlos en el detalle de cada cierre. Va aparte y sin frenar la
    // tabla: si falla, el historial se ve igual (solo sin esa sección).
    cargarArqueosDelRango(desde, hasta);

  } catch (err) {
    console.error('Error al cargar historial:', err);
    contenedor.innerHTML = `<tr><td colspan="7" class="text-center text-danger py-3">Error al obtener historial: ${esc(mensajeErrorBD(err))}</td></tr>`;
  }
}


// -----------------------------------------------------------------------------
// cargarArqueosDelRango  (interna)
//   Trae los arqueos de turno entre dos fechas y los guarda agrupados por fecha en "arqueosPorFecha".
//   Si falla (por ejemplo, sin permiso o sin conexión), deja null y el detalle no muestra la sección.
// -----------------------------------------------------------------------------
async function cargarArqueosDelRango(desde, hasta) {
  try {
    const { data, error } = await supabaseAdmin
      .from('TB_TARQUEOS_CAJA')
      .select('id, fecha, efectivo_sistema, efectivo_real, diferencia, observaciones, estado, motivo_anulacion, usuario, created_at')
      .gte('fecha', desde)
      .lte('fecha', hasta)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });
    if (error) throw error;

    const porFecha = {};
    (data || []).forEach(a => { (porFecha[a.fecha] = porFecha[a.fecha] || []).push(a); });
    arqueosPorFecha = porFecha;
  } catch (err) {
    console.error('No se pudieron cargar los arqueos del historial:', err);
    arqueosPorFecha = null;
  }
}


// -----------------------------------------------------------------------------
// cargarRepartoDelCierre  (interna)
//   Completa, en el detalle de un cierre del historial, el lugar "reparto-cierre-detalle" con las
//   reservas a las que se pasó el efectivo: una línea por reserva con su importe. Sale de las
//   transferencias AUTOMÁTICAS que cerrar_caja creó para ese cierre (TB_TMOV_CUENTAS, solo lectura
//   para Encargado y Dueño). Es informativo: si falla, el detalle del cierre se ve igual.
//   Recibe: idCierre -> número del cierre; estadoCierre -> 'CERRADO' o 'ANULADO'.
//   (Si el cierre se anuló, esas transferencias se anularon con él: se muestran como lo que fue el
//    reparto original, aclarándolo.)
// -----------------------------------------------------------------------------
async function cargarRepartoDelCierre(idCierre, estadoCierre) {
  const miCarga = ++contadorCargaReparto;
  const hayLugar = () => document.getElementById('reparto-cierre-detalle');
  if (!hayLugar()) return;

  try {
    const { data: transferencias, error } = await supabaseAdmin
      .from('TB_TMOV_CUENTAS')
      .select('id, monto, id_cuenta_destino')
      .eq('id_cierre', idCierre)
      .eq('tipo', 'TRANSFERENCIA')
      .eq('automatico', true)
      .order('id', { ascending: true });
    if (error) throw error;

    // Nombres de las reservas de destino (consulta aparte: más simple que anidar dos relaciones a la misma tabla).
    const idsDestino = [...new Set((transferencias || []).map(t => t.id_cuenta_destino))];
    let nombres = {};
    if (idsDestino.length > 0) {
      const { data: cuentas, error: errorCuentas } = await supabaseAdmin
        .from('TB_BCUENTAS').select('id, nombre').in('id', idsDestino);
      if (errorCuentas) throw errorCuentas;
      (cuentas || []).forEach(c => { nombres[c.id] = c.nombre; });
    }

    if (miCarga !== contadorCargaReparto) return;   // se abrió otro detalle mientras tanto
    const lugar = hayLugar();
    if (!lugar) return;

    if (!transferencias || transferencias.length === 0) {
      lugar.textContent = 'No hay detalle del reparto para este cierre.';
      return;
    }
    const lineas = transferencias.map(t =>
      `<div>&middot; ${esc(nombres[t.id_cuenta_destino] || 'Reserva')}: <strong>${formatearPesos(t.monto)}</strong></div>`).join('');
    lugar.innerHTML = lineas + (estadoCierre === 'ANULADO'
      ? '<div class="font-italic">(cierre anulado: estos pasajes se anularon con él)</div>' : '');
  } catch (err) {
    console.error('No se pudo cargar el reparto del cierre:', err);
    if (miCarga !== contadorCargaReparto) return;
    const lugar = hayLugar();
    if (lugar) lugar.textContent = 'No se pudo cargar el detalle del reparto.';
  }
}


// -----------------------------------------------------------------------------
// verDetalleCierre
//   Abre la ventana con el detalle de un cierre del historial.
//   Recibe: idCierre -> número del cierre.
// -----------------------------------------------------------------------------
export function verDetalleCierre(idCierre) {
  const cierre = cierresCache.find(c => Number(c.id) === Number(idCierre));
  if (!cierre) return;

  document.getElementById('titulo-modal-detalle-cierre').innerText =
    `Detalle Cierre #${cierre.id} (${formatearFechaAR(cierre.fecha)})`;

  const dif = Number(cierre.diferencia_efectivo || 0);

  // MOVIMIENTO POR CUENTA del cierre (lo guarda cerrar_caja, script 13). Los cierres hechos antes
  // no tienen estas filas: en ese caso la sección no se muestra.
  // Orden: Efectivo primero, "Sin cuenta" al final y el resto por nombre. Los "true/false" se
  // pueden restar (true = 1, false = 0): sirve para que el sort ponga primero a los que cumplen.
  const filasCuenta = [...(cierre.TB_DCIERRE_CUENTA || [])]
    .sort((a, b) =>
      (b.TB_BCUENTAS?.tipo === 'EFECTIVO') - (a.TB_BCUENTAS?.tipo === 'EFECTIVO')
      || (!a.TB_BCUENTAS) - (!b.TB_BCUENTAS)
      || String(a.TB_BCUENTAS?.nombre).localeCompare(String(b.TB_BCUENTAS?.nombre)))
    .map(d => ({
      nombre: d.TB_BCUENTAS?.nombre || 'Sin cuenta', sinCuenta: !d.TB_BCUENTAS,
      entra: d.entra, sale: d.sale, traspasos: d.traspasos, neto: d.neto
    }));
  const bloqueCuentas = filasCuenta.length > 0
    ? `<div class="list-group mb-3">${htmlMovimientoCuentas(filasCuenta)}</div>` : '';

  // ARQUEOS DE TURNO del día (script 43). Solo en el cierre vigente (CERRADO): si el cierre se anuló,
  // el día se reabrió y los arqueos se ven en el cierre nuevo. Solo lectura: acá no se anula nada.
  const arqueosDelDia = (cierre.estado === 'CERRADO' && arqueosPorFecha) ? (arqueosPorFecha[cierre.fecha] || []) : [];
  const bloqueArqueos = arqueosDelDia.length > 0
    ? `<div class="small font-weight-bold text-uppercase text-muted mb-1">Arqueos de turno del día</div>
       <div class="mb-3">${htmlListaArqueos(arqueosDelDia, { permitirAnular: false })}</div>` : '';

  // NUEVO (script 44): efectivo con el que arrancó el día, lo que quedó en caja y lo que pasó a reservas.
  // Los cierres anteriores al script 44 no tienen "queda" (null): en ese caso no se muestra nada de esto.
  const tieneQueda = cierre.efectivo_queda !== null && cierre.efectivo_queda !== undefined;
  const pasoAReservas = tieneQueda ? redondear2(Number(cierre.efectivo_real) - Number(cierre.efectivo_queda)) : 0;
  const bloqueEfectivoInicial = tieneQueda
    ? `<small class="d-block"><strong>Efectivo al empezar el día:</strong> ${formatearPesos(cierre.efectivo_inicial)}</small>` : '';
  const bloqueQueda = tieneQueda
    ? `<small class="d-block"><strong>Quedó en caja para el día siguiente:</strong> ${formatearPesos(cierre.efectivo_queda)}</small>`
      + (pasoAReservas > 0
          ? `<small class="d-block"><strong>Pasó a reservas:</strong> ${formatearPesos(pasoAReservas)}</small>
             <div id="reparto-cierre-detalle" class="small text-muted ml-3">Cargando detalle del reparto...</div>`
          : '')
    : '';

  // Una línea por medio de pago: ventas, y si hubo egresos, cuánto salió y el neto.
  let html = '<div class="list-group mb-3">';
  (cierre.TB_DCIERRE_CAJA || []).forEach(d => {
    const egresos = Number(d.egresos || 0);
    html += `
      <div class="list-group-item py-2">
        <div class="d-flex justify-content-between align-items-center">
          <span><strong>${esc(d.TB_BMEDIO_PAGO?.nombre || 'Medio Pago')}</strong> (${d.cantidad_transacciones} op.)</span>
          <span class="font-weight-bold">${formatearPesos(d.monto)}</span>
        </div>
        ${egresos > 0 ? `
          <div class="d-flex justify-content-between small text-muted">
            <span>Egresos: <span class="text-danger">${formatearPesos(-egresos)}</span></span>
            <span>Neto: <strong>${formatearPesos(d.saldo_neto)}</strong></span>
          </div>` : ''}
      </div>`;
  });

  html += `
      <div class="list-group-item d-flex justify-content-between align-items-center bg-light py-2">
        <span><strong>TOTAL VENTAS:</strong></span>
        <strong class="text-success">${formatearPesos(cierre.total_general)}</strong>
      </div>
    </div>

    ${bloqueCuentas}

    <div id="ventas-por-grupo-historial"></div>

    <div class="p-2 bg-light rounded mb-2 border">
      <small class="d-block"><strong>Gastos y pagos en efectivo:</strong> ${formatearPesos(cierre.gastos_efectivo)}</small>
      <small class="d-block"><strong>Gastos y pagos por banco / otros:</strong> ${formatearPesos(cierre.gastos_banco)}</small>
      <small class="d-block"><strong>Retiros de efectivo:</strong> ${formatearPesos(cierre.retiros_efectivo)}</small>
      ${bloqueEfectivoInicial}
      <small class="d-block"><strong>Efectivo esperado:</strong> ${formatearPesos(cierre.efectivo_sistema)}</small>
      <small class="d-block"><strong>Efectivo contado:</strong> ${formatearPesos(cierre.efectivo_real)}</small>
      <small class="d-block"><strong>Diferencia caja:</strong>
        <span class="${dif < 0 ? 'text-danger' : 'text-success'} font-weight-bold">${formatearPesos(dif)}</span></small>
      ${bloqueQueda}
      <small class="d-block text-muted" style="white-space: pre-line;"><strong>Observaciones:</strong> ${esc(cierre.observaciones) || 'Sin observaciones'}</small>
    </div>

    ${bloqueArqueos}
  `;

  document.getElementById('body-modal-detalle-cierre').innerHTML = html;
  $('#modalDetalleCierre').modal('show');

  mostrarUnidadesNegocioDelCierre(cierre);

  // A qué reserva fue cada importe (se carga aparte para que la ventana abra al instante).
  if (pasoAReservas > 0) cargarRepartoDelCierre(cierre.id, cierre.estado);
}

// =============================================================================
// 3. INDICADOR "CAJA ABIERTA / CERRADA" DEL ENCABEZADO
// =============================================================================

// -----------------------------------------------------------------------------
// actualizarIndicadorCaja
//   Le pregunta a la base si la caja de HOY está cerrada (usa la misma función
//   resumen_caja que la ventana de cierre) y pinta el indicador del encabezado.
//   Si la consulta falla (sin conexión, sesión vencida), muestra "Caja…" en gris
//   en vez de afirmar algo que no sabemos.
// -----------------------------------------------------------------------------
export async function actualizarIndicadorCaja() {
  const indicador = document.getElementById('nav-estado-caja');
  const texto = document.getElementById('nav-estado-caja-texto');
  if (!indicador || !texto) return;

  let estado = 'desconocida';
  try {
    // caja_cerrada devuelve solo true/false: sirve para cualquier rol (resumen_caja trae importes y es de Encargado).
    const { data, error } = await supabaseAdmin.rpc('caja_cerrada', { p_fecha: obtenerFechaActualISO() });
    if (error) throw error;
    estado = data ? 'cerrada' : 'abierta';
  } catch (err) {
    console.error('No se pudo consultar el estado de la caja:', err);
  }

  // classList.remove / add cambian las clases CSS del elemento sin tocar el resto.
  indicador.classList.remove('is-abierta', 'is-cerrada', 'is-desconocida');
  indicador.classList.add('is-' + estado);
  texto.innerText = estado === 'abierta' ? 'Caja abierta'
                  : estado === 'cerrada' ? 'Caja cerrada'
                  : 'Caja…';
}
