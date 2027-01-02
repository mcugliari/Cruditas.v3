// -----------------------------------------------------------------------------
// obtenerContenedorAvisos  (interna)
//   El contenedor de los avisos ("toasts") es una región "status" (aria-live="polite"): los
//   lectores de pantalla leen en voz alta cada aviso nuevo. Se crea apenas carga la página (ver el
//   final de este archivo) y no recién con el primer aviso, porque los lectores solo anuncian
//   cambios en regiones que ya existían.
// -----------------------------------------------------------------------------
function obtenerContenedorAvisos() {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    container.style.cssText = 'position: fixed; top: 20px; right: 20px; z-index: 99999; display: flex; flex-direction: column; gap: 8px;';
    document.body.appendChild(container);
  }
  return container;
}

export function mostrarNotificacion(mensaje, tipo = 'success') {
  const container = obtenerContenedorAvisos();

  const colores = { success: '#168647', danger: '#c62828', warning: '#e9b83f', info: '#0d5c6b' };
  const colorFondo = colores[tipo] || colores.success;
  const colorTexto = tipo === 'warning' ? '#1b2d47' : '#ffffff';

  const toast = document.createElement('div');
  toast.innerText = mensaje;
  toast.style.cssText = `
    background-color: ${colorFondo};
    color: ${colorTexto};
    padding: 14px 22px;
    border-radius: 12px;
    font-weight: bold;
    font-size: 1rem;
    line-height: 1.3;
    max-width: 380px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    opacity: 0;
    transform: translateY(-10px);
    transition: all 0.25s ease-in-out;
  `;

  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });

  // Los avisos de error y de advertencia quedan más tiempo en pantalla para poder leerlos.
  const duracion = (tipo === 'danger' || tipo === 'warning') ? 6000 : 3500;

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-10px)';
    setTimeout(() => toast.remove(), 250);
  }, duracion);
}

export function formatearFechaAR(fechaISO) {
  if (!fechaISO) return '-';
  const soloFecha = fechaISO.split('T')[0];
  const [anio, mes, dia] = soloFecha.split('-');
  return `${dia}/${mes}/${anio}`;
}

// Fecha de HOY (AAAA-MM-DD) siempre en hora de Argentina, aunque el equipo tenga mal la zona horaria (igual que el
// reloj de la barra y que fn_hoy_ar() en la base). Así el listado, los reportes y la caja arrancan en el mismo día
// que la base.
const ZONA_HORARIA_AR = 'America/Argentina/Buenos_Aires';
export function obtenerFechaActualISO() {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA_AR, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const valor = (tipo) => partes.find(p => p.type === tipo).value;
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

// =============================================================================
// HERRAMIENTAS NUEVAS (módulo de compras)
// =============================================================================

// -----------------------------------------------------------------------------
// esc: "escapa" un texto para poder ponerlo de forma segura dentro de HTML.
//
// ¿Para qué? Cuando armamos una tabla con innerHTML, el texto se interpreta
// como HTML. Si alguien guardara un nombre como <b>hola</b>, se vería en
// negrita; y si fuera algo malicioso, podría ejecutarse como código.
// esc() reemplaza los caracteres especiales (< > & " ') por su versión
// inofensiva, así el texto siempre se muestra TAL CUAL fue escrito.
//
// Recibe: cualquier valor (texto, número, null...).
// Devuelve: un texto seguro ('' si el valor era null o undefined).
// -----------------------------------------------------------------------------
export function esc(valor) {
  // "valor ?? ''" significa: si valor es null o undefined, usá '' (vacío).
  // String(...) lo convierte a texto (por si llega un número).
  // .replace(/[&<>"']/g, ...) busca cada uno de esos 5 caracteres (la "g" final
  // significa "todos, no solo el primero") y los cambia según la tabla de abajo.
  return String(valor ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// -----------------------------------------------------------------------------
// mensajeErrorBD: traduce un error de la base de datos a un mensaje claro.
//
// Cuando la base rechaza algo, devuelve un objeto "error" con un código
// (error.code) y un texto técnico (error.message). Este código es del estándar
// de PostgreSQL: por ejemplo 23505 significa "valor repetido en un campo único".
//
// Recibe:  error   -> el objeto de error que devolvió Supabase
//          entidad -> cómo llamar a lo que se guardaba ("proveedor", "insumo"...)
// Devuelve: un texto para mostrarle al usuario.
// -----------------------------------------------------------------------------
export function mensajeErrorBD(error, entidad = 'registro') {
  if (!error) return '';
  const texto = error.message || '';

  if (error.code === '23505') return `Ya existe un ${entidad} con ese nombre.`;
  if (error.code === '23514') return 'Hay un dato inválido (por ejemplo, un nombre vacío).';
  // Este texto lo lanza a propósito un "trigger" de la base (script 05).
  if (texto.includes('unidad_bloqueada')) {
    return 'No se puede cambiar la unidad de un insumo que ya se usó en compras.';
  }
  return 'Ocurrió un error: ' + texto;
}

// =============================================================================
// HERRAMIENTAS NUEVAS (compras y pagos)
// =============================================================================

// -----------------------------------------------------------------------------
// formatearMoneda: da formato argentino a un importe.
// Ejemplo: formatearMoneda(1234.5) -> '1.234,50'
// (No incluye el signo $: se escribe afuera, por ejemplo `$${formatearMoneda(x)}`.)
// toLocaleString('es-AR', ...) usa las reglas de Argentina: punto para los miles
// y coma para los decimales.
// -----------------------------------------------------------------------------
export function formatearMoneda(valor) {
  return Number(valor || 0).toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

// -----------------------------------------------------------------------------
// formatearPesos: ÚNICO formato de importes para mostrar en pantalla.
//   formatearPesos(43000)   -> '$ 43.000'
//   formatearPesos(1234.5)  -> '$ 1.234,50'   (decimales solo si los hay)
//   formatearPesos(-2000)   -> '-$ 2.000'
//   formatearPesos(null)    -> '$ 0'
// Usa un espacio de no separación entre el $ y el número para que nunca se
// corte en dos renglones. Para escribir en un <input> o comparar, no se usa:
// ahí van los números sin formato.
// -----------------------------------------------------------------------------
export function formatearPesos(valor) {
  const n = Number(valor);
  // Redondea a centavos; así 0,004 no se muestra como "-$ 0" ni 1,999 como "1,999".
  const centavos = Math.round((Number.isFinite(n) ? n : 0) * 100);
  const absoluto = Math.abs(centavos) / 100;
  const cuerpo = absoluto.toLocaleString('es-AR', {
    minimumFractionDigits: Number.isInteger(absoluto) ? 0 : 2,
    maximumFractionDigits: 2,
    useGrouping: true
  });
  return `${centavos < 0 ? '-' : ''}$\u00A0${cuerpo}`;
}

// -----------------------------------------------------------------------------
// sumarDiasISO: suma (o resta, con un número negativo) días a una fecha.
// Recibe y devuelve fechas en formato 'AAAA-MM-DD'.
// Ejemplo: sumarDiasISO('2026-10-13', -30) -> '2026-09-13'
//
// ¿Por qué no se usa new Date('2026-10-13') directamente? Porque JavaScript
// interpreta ese texto como hora UTC y, en Argentina (UTC-3), puede terminar
// mostrando el día anterior. Armando la fecha con new Date(año, mes, día)
// se usa la hora local y se evita ese error.
// -----------------------------------------------------------------------------
export function sumarDiasISO(fechaISO, dias) {
  // .split('-') parte el texto en trozos: ['2026', '10', '13'].
  // .map(Number) convierte cada trozo a número. Los meses de JavaScript
  // empiezan en 0 (enero = 0), por eso se resta 1 al mes.
  // Desestructuración de lista: [anio, mes, dia] toma los 3 valores en orden.
  const [anio, mes, dia] = fechaISO.split('-').map(Number);
  const fecha = new Date(anio, mes - 1, dia + dias); // JavaScript acomoda solo los desbordes de mes/año
  // padStart(2, '0') completa con ceros a la izquierda: '9' -> '09'.
  const mm = String(fecha.getMonth() + 1).padStart(2, '0');
  const dd = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${mm}-${dd}`;
}

// -----------------------------------------------------------------------------
// mensajeErrorFuncion: traduce los códigos de error de las FUNCIONES de la base
// (registrar_compra, registrar_pago_compra, etc.) a mensajes claros.
//
// Las funciones del script 04 rechazan operaciones inválidas con un código corto
// (por ejemplo 'monto_supera_saldo'). Acá está la lista de significados.
// Si el error no es de esta lista, se usa mensajeErrorBD (errores generales).
// -----------------------------------------------------------------------------
const MENSAJES_FUNCIONES = {
  // Promociones y combos (script 89)
  // Combos al vender (script 90)
  combos_requeridos: 'Este pedido tiene promos y esta pantalla no las puede guardar. Actualizá la página (Ctrl+F5).',
  combo_invalido: 'No se pudo armar la promo. Quitala del pedido y cargala de nuevo.',
  combo_no_vigente: 'Esa promo está desactivada o fuera de fecha.',
  combo_lista_distinta: 'La promo es de otra lista de precios. Quitala o volvé a la lista de la promo.',
  combo_componentes_no_coinciden: 'A la promo le faltan o le sobran productos, o la promo cambió. Armala de nuevo.',
  combo_descuento_excede: 'El descuento de la promo supera el precio de sus productos. Revisala en Promociones.',
  combos_sin_medio_comun: 'Esas promos no comparten ningún medio de pago: cargalas en pedidos separados.',
  promo_con_pagos: 'Este pedido ya tiene un pago: no se puede quitar la promo. Anulalo y cargalo de nuevo sin la promo, traspasando la seña.',
  sin_promo_que_quitar: 'Ninguna promo de este pedido rechaza ese medio de pago. Actualizá la pantalla.',
  total_cambio: 'El total cambió mientras confirmabas. Volvé a intentar para ver el importe nuevo.',
  medio_no_permitido_combo: 'La promo de este pedido no acepta ese medio de pago.',
  promo_nombre_invalido: 'El nombre de la promo tiene que tener entre 1 y 60 caracteres.',
  promo_nombre_repetido: 'Ya existe una promo con ese nombre. Elegí otro.',
  promo_inexistente: 'Esa promo ya no existe. Actualizá la pantalla.',
  promo_vigencia_invalida: 'La fecha «hasta» no puede ser anterior a «desde».',
  promo_componentes_invalidos: 'Revisá los componentes: cada uno necesita qué incluye y de 1 a 1000 unidades.',
  promo_descuento_invalido: 'Cargá al menos un descuento mayor que cero, solo en unidades de negocio que estén en la promo.',
  promo_descuento_excede: 'El descuento de una unidad de negocio supera lo que valen sus productos en la promo.',
  promo_sin_precio: 'Algún componente no tiene productos con precio en la lista elegida.',
  promo_medio_invalido: 'Algún medio de pago ya no existe. Actualizá la pantalla.',
  // Secciones y unidades de negocio (script 81)
  categoria_con_ventas: 'Esta categoría ya tiene ventas: no se puede cambiar su unidad de negocio. La sección sí se puede cambiar.',
  producto_con_ventas:  'Este producto ya tiene ventas: no se puede pasar a una categoría de otra unidad de negocio.',
  nombre_reservado:     'Ese nombre es de uso interno del sistema. Elegí otro.',
  no_autorizado:        'Tu sesión venció. Volvé a ingresar.',
  sin_permiso:          'No tenés permiso para hacer esto con tu rol.',
  usuario_inexistente:  'Ese usuario ya no existe.',
  rol_invalido:         'Rol no válido.',
  lista_nombre_invalido:   'El nombre de la lista no es válido: tiene que tener entre 1 y 60 caracteres.',
  lista_nombre_repetido:   'Ya existe una lista con ese nombre. Elegí otro.',
  lista_inexistente:       'Esa lista ya no existe. Actualizá la pantalla.',
  lista_base_no_deshabilitable:'La lista base (la que usa el formulario web) no se puede deshabilitar.',
  lista_origen_inexistente:'La lista de la que querías copiar los precios ya no existe. Actualizá la pantalla.',
  propio_rol:           'No podés cambiar tu propio rol. Pedile a otro Dueño que lo haga.',
  fecha_invalida:       'La fecha no es válida (no puede ser futura ni anterior a la compra).',
  vencimiento_invalido: 'El vencimiento no puede ser anterior a la fecha de la compra.',
  proveedor_invalido:   'El proveedor no existe o está inactivo.',
  datos_invalidos:      'Hay datos incompletos o inválidos. Revisá el formulario.',
  insumo_invalido:      'Algún insumo no existe o está inactivo.',
  total_invalido:       'El total de la compra debe ser mayor a cero.',
  monto_invalido:       'El monto no es válido (debe ser mayor a cero y no superar el total).',
  medio_invalido:       'El medio de pago no es válido.',
  dia_cerrado:          'La caja de ese día ya está cerrada: no se pueden registrar cobros, pagos ni gastos. Si hace falta, el Dueño puede anular el cierre de caja.',
  caja_ya_cerrada:      'La caja de ese día ya está cerrada.',
  sin_movimientos:      'No hay ventas cobradas ni egresos para cerrar la caja de ese día.',
  efectivo_invalido:    'El efectivo contado no es válido.',
  cierre_inexistente:   'El cierre de caja no existe.',
  cierre_ya_anulado:    'Ese cierre de caja ya estaba anulado.',
  cierre_posterior_existe: 'Hay cajas cerradas en días posteriores. No se puede cerrar ni anular un día anterior: primero anulá los cierres más nuevos (del último hacia atrás).',
  // Cajón y reservas de efectivo (script 44)
  cuenta_reserva_no_paga: 'Una cuenta de reserva no cobra ni paga. Si hace falta efectivo en el cajón, primero transferí desde la reserva a Efectivo (Cuentas y Saldos → Transferir).',
  queda_invalido:       'Lo que queda en caja no es válido: no puede ser negativo ni mayor al efectivo contado.',
  reparto_no_coincide:  'Lo que sale del cajón tiene que repartirse completo entre las reservas (la suma de los importes debe ser exacta).',
  reparto_invalido:     'El reparto a reservas no es válido: cada reserva una sola vez y con un importe mayor a cero.',
  destino_no_es_reserva: 'El destino del reparto tiene que ser una cuenta de reserva activa (no el cajón).',
  arqueo_inexistente:   'El arqueo no existe.',
  arqueo_ya_anulado:    'Ese arqueo ya estaba anulado.',
  compra_inexistente:   'La compra no existe.',
  compra_anulada:       'La compra está anulada.',
  compra_ya_anulada:    'La compra ya estaba anulada.',
  compra_ya_pagada:     'La compra ya está totalmente pagada.',
  monto_supera_saldo:   'El monto supera lo que se debe.',
  sin_deuda:            'El proveedor no tiene deuda pendiente.',
  compra_con_pagos:     'La compra tiene pagos activos. Primero anulá los pagos.',
  tipo_invalido:        'El tipo de movimiento no es válido.',
  retiro_solo_efectivo: 'Los retiros solo pueden hacerse en efectivo.',
  categoria_invalida:   'La categoría no existe o está inactiva.',
  motivo_requerido:     'Tenés que indicar un motivo.',
  egreso_inexistente:   'El movimiento no existe.',
  egreso_ya_anulado:    'El movimiento ya estaba anulado.',
  egreso_cerrado:       'El movimiento pertenece a un día con la caja cerrada: no se puede anular.',
  cuenta_invalida:      'La cuenta no existe o está inactiva.',
  cuenta_incompatible:  'La cuenta no corresponde al medio de pago (el efectivo va a una cuenta de efectivo; la transferencia, a una cuenta bancaria o billetera).',
  cuenta_requerida:     'Elegí a qué cuenta corresponde el movimiento.',
  monto_traspaso_invalido: 'El monto debe ser mayor a cero.',
  cuentas_iguales:         'La cuenta de origen y la de destino no pueden ser la misma.',
  monto_ajuste_invalido:   'El ajuste no puede ser cero.',
  fecha_futura:            'La fecha no puede ser futura.',
  movimiento_inexistente:  'El movimiento no existe.',
  movimiento_ya_anulado:   'El movimiento ya estaba anulado.',
  movimiento_cerrado:      'El movimiento pertenece a un día con la caja cerrada: no se puede anular. Anulá primero el cierre de caja de ese día.',
  ajuste_de_cierre:        'Este ajuste lo generó un cierre de caja (diferencia de arqueo). Para deshacerlo, anulá ese cierre.',
  cuenta_efectivo_fija: 'El cajón (cuenta Efectivo) es fijo: no se puede desactivar, borrar ni cambiar de tipo, y las cuentas de efectivo no pueden cambiar de tipo.',
  medio_requerido:      'Para cobrar hay que elegir el medio de pago.',
  // Pedidos (guardar_pedido y cambiar_estado_pedido, scripts 23 y 24)
  estado_invalido:      'El estado del pedido no es válido.',
  cliente_invalido:     'El cliente no existe.',
  lista_invalida:       'La lista de precios no existe.',
  referencia_requerida: 'Indicá un nombre o referencia. Solo podés omitirlo si cobrás todo y entregás en el momento.',
  producto_invalido:    'Algún producto no existe, no tiene precio en la lista elegida o la cantidad no es válida.',
  // Link con token del formulario público (crear_pedido_cliente). El link normal no usa token.
  link_invalido:        'Este link para pedir ya no es válido (venció o ya se usó). Entrá desde el link habitual del local o pedinos uno nuevo.',
  pedido_inexistente:   'El pedido no existe.',
  pedido_no_editable:   'Este pedido ya no se puede editar: solo se editan los pedidos en preparación o listos que todavía no tengan pagos.',
  // Pagos de pedidos (scripts 49 y 50)
  pedido_con_pagos:     'Este pedido ya tiene pagos registrados, por eso no se puede editar. Para cambiarlo: anulalo, cargá uno nuevo y traspasá el pago.',
  // Devoluciones y traspasos de pagos (script 51)
  nada_para_devolver:   'Este pedido no tiene plata para devolver.',
  pedido_origen_invalido:  'El pago solo se traspasa desde un pedido anulado.',
  origen_pago_invalido: 'El pago de un pedido anulado solo se puede traspasar a un pedido nuevo y sin cobrarlo en el mismo paso.',
  pedido_destino_invalido: 'El pedido que recibe el pago no puede estar anulado.',
  mismo_pedido:         'El pedido que recibe el pago tiene que ser otro.',
  pagos_insuficientes:  'El pedido no tiene pagos suficientes para traspasar ese monto.',
  devolucion_excede_pagado: 'No se puede devolver más de lo que se pagó.',
  sin_saldo:            'Este pedido no tiene saldo pendiente de cobro.',
  pedido_anulado:       'El pedido está anulado.',
  cobro_excede_saldo:   'El cobro supera lo que falta pagar del pedido.',
  pagos_inmutables:     'Los pagos registrados no se pueden modificar ni borrar.',
  transicion_invalida:  'Ese cambio de estado no está permitido para este pedido. Recargá la lista: puede que ya haya cambiado.',
  // Clave de operación (script 59): evita duplicar un pedido o un cobro si se reintenta tras un corte de conexión
  clave_invalida:       'Falta la clave de la operación. Recargá la página e intentá de nuevo.',
  clave_reutilizada:    'Cambiaste algo después de un envío que no se pudo confirmar. Revisá en "Listado de Pedidos" si ya se guardó antes de volver a intentar.',
  // Reportes de compras (script 28)
  rango_invalido:       'La fecha Desde no puede ser posterior a la fecha Hasta.',
  agrupacion_invalida:  'La forma de agrupar el reporte no es válida.'
};

// -----------------------------------------------------------------------------
// esErrorDeConexion
//   ¿El error es de CONEXIÓN (la respuesta nunca llegó) y no una respuesta de la base?
//   Los errores que vienen de la base traen un código (P0001, 23505, PGRST...); los de red no.
//   Distinguirlos importa: con un error de conexión NO se sabe si la operación se guardó.
// -----------------------------------------------------------------------------
export function esErrorDeConexion(error) {
  if (!error) return false;
  const codigo = String(error.code || '');
  if (codigo && !/^(FETCH|ECONN|ETIMEDOUT|ENOTFOUND)/i.test(codigo)) return false;
  return /failed to fetch|networkerror|network request failed|load failed|timeout|timed out|abort|fetch/i.test(String(error.message || error));
}

// -----------------------------------------------------------------------------
// hayConexion / MENSAJE_SIN_CONEXION
//   ¿El equipo dice que tiene red? (navigator.onLine). Sirve para NO armar un envío que seguro no va a salir.
//   Límite: solo detecta que el equipo perdió la red (WiFi apagado, cable); con WiFi pero sin internet el navegador
//   igual dice "online" y ahí manda el aviso de "no se pudo confirmar" (esErrorDeConexion) al enviar.
//   Un "true" no garantiza que el envío salga; un "false" sí garantiza que no va a salir.
// -----------------------------------------------------------------------------
export function hayConexion() {
  return globalThis.navigator ? globalThis.navigator.onLine !== false : true;
}
export const MENSAJE_SIN_CONEXION = 'No hay conexión a internet: no se puede guardar ni cobrar hasta que vuelva. Lo que cargaste sigue en pantalla.';

// -----------------------------------------------------------------------------
// nuevaClaveOperacion
//   Genera una clave única (uuid) para UNA operación que toca plata (script 59). Se manda a la base y, si hay que
//   reintentar tras un corte de conexión, se manda la MISMA: así la base reconoce el reintento y no lo repite.
//   crypto.randomUUID solo existe en páginas seguras (https o localhost); si no está, se arma con getRandomValues.
// -----------------------------------------------------------------------------
export function nuevaClaveOperacion() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;   // versión 4
  b[8] = (b[8] & 0x3f) | 0x80;   // variante
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function mensajeErrorFuncion(error, entidad = 'registro') {
  const texto = error?.message || '';
  // Object.keys(...) da la lista de códigos; .find() devuelve el primero que
  // aparece dentro del texto del error (o undefined si ninguno).
  const codigo = Object.keys(MENSAJES_FUNCIONES).find(c => texto.includes(c));
  return codigo ? MENSAJES_FUNCIONES[codigo] : mensajeErrorBD(error, entidad);
}

// -----------------------------------------------------------------------------
// llenarSelectCuentas: arma las opciones de un desplegable de cuentas.
// Solo muestra cuentas que NO son de efectivo: el efectivo no se elige, va solo
// a la cuenta Efectivo. Si hay una sola, queda elegida; si hay varias, queda el
// texto "Elegí la cuenta" para obligar a decidir.
//   select           -> el elemento <select> a llenar
//   cuentas          -> lista de cuentas [{ id, nombre, tipo }]
//   idPreseleccion   -> (opcional) cuenta que debe quedar elegida
//   saldos           -> (opcional) { idCuenta: saldo }; si viene, cada opción muestra el saldo
// -----------------------------------------------------------------------------
export function llenarSelectCuentas(select, cuentas, idPreseleccion = null, saldos = null) {
  const lista = cuentas.filter(c => c.tipo !== 'EFECTIVO');
  select.innerHTML =
    '<option value="">— Elegí la cuenta —</option>' +
    lista.map(c => {
      const tieneSaldo = saldos && saldos[c.id] !== undefined;
      const textoSaldo = tieneSaldo ? ` — $${formatearMoneda(saldos[c.id])}` : '';
      return `<option value="${c.id}">${esc(c.nombre)}${textoSaldo}</option>`;
    }).join('');

  // .some() responde si ALGÚN elemento cumple la condición
  if (idPreseleccion && lista.some(c => Number(c.id) === Number(idPreseleccion))) {
    select.value = idPreseleccion;
  } else if (lista.length === 1) {
    select.value = lista[0].id;
  }
}


// =============================================================================
// confirmarAccion: ventana propia de confirmación (reemplaza a confirm() y prompt())
// =============================================================================
// ¿Por qué? Las ventanas del navegador (confirm, prompt, alert) no se pueden
// estilar: se ven distintas en cada navegador y no combinan con el sistema.
// Esta función arma una ventana de Bootstrap con el estilo del sistema.
//
// Recibe un objeto con opciones (todas son opcionales):
//   titulo          encabezado (por defecto 'Confirmar')
//   mensaje         texto principal
//   textoConfirmar  texto del botón principal (por defecto 'Aceptar')
//   textoCancelar   texto del botón secundario (por defecto 'Cancelar')
//   peligro         true = botón rojo e ícono de advertencia (acciones que borran o anulan)
//   pedirMotivo     true = agrega un cuadro de texto OBLIGATORIO
//
// Devuelve una PROMESA (un valor que llega más tarde; se espera con "await"):
//   sin pedirMotivo -> true si aceptó, false si canceló
//   con pedirMotivo -> el texto escrito, o null si canceló
//
// Ejemplo:  if (!(await confirmarAccion({ mensaje: '¿Seguro?' }))) return;
// =============================================================================
export function confirmarAccion({
  titulo = 'Confirmar', mensaje = '', textoConfirmar = 'Aceptar', textoCancelar = 'Cancelar',
  peligro = false, pedirMotivo = false, aviso = ''
} = {}) {
  // new Promise((resolve) => ...): "resolve" es la función que entrega la respuesta
  // cuando la ventana se cierra. Quien llamó con "await" queda esperando hasta entonces.
  return new Promise((resolve) => {
    // Por si quedó una ventana de una vez anterior.
    document.getElementById('modal-confirmar')?.remove();

    // Si se cierra sin aceptar (Cancelar o la tecla Esc), se devuelve este valor.
    let resultado = pedirMotivo ? null : false;

    const modal = document.createElement('div');
    modal.id = 'modal-confirmar';
    modal.className = 'modal fade';
    modal.tabIndex = -1;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('data-backdrop', 'static');   // no se cierra al tocar afuera
    // Por encima de cualquier otra ventana que esté abierta (por ejemplo, el detalle de una compra).
    modal.style.zIndex = 1070;
    modal.innerHTML = `
      <div class="modal-dialog modal-dialog-centered" role="document" style="max-width: 420px;">
        <div class="modal-content">
          <div class="modal-header border-0 pb-0">
            <h5 class="modal-title font-weight-bold">
              <i class="fas ${peligro ? 'fa-exclamation-triangle text-danger' : 'fa-question-circle text-warning'} mr-2"></i>${esc(titulo)}
            </h5>
          </div>
          <div class="modal-body">
            ${aviso ? `
            <div class="alert alert-warning font-weight-bold mb-3" role="alert" style="font-size: 16px; white-space: pre-line;">
              <i class="fas fa-exclamation-triangle mr-2"></i>${esc(aviso)}
            </div>` : ''}
            <p class="mb-0" style="white-space: pre-line;">${esc(mensaje)}</p>
            ${pedirMotivo ? `
            <div class="form-group mt-3 mb-0">
              <textarea class="form-control" id="confirmar-motivo" rows="2" maxlength="300" placeholder="Escribí el motivo..."></textarea>
              <div class="invalid-feedback">El motivo es obligatorio.</div>
            </div>` : ''}
          </div>
          <div class="modal-footer border-0 pt-0">
            <button type="button" class="btn btn-light" data-dismiss="modal">${esc(textoCancelar)}</button>
            <button type="button" class="btn ${peligro ? 'btn-danger' : 'btn-success'} font-weight-bold" id="confirmar-aceptar">${esc(textoConfirmar)}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);

    document.getElementById('confirmar-aceptar').addEventListener('click', () => {
      if (pedirMotivo) {
        const caja = document.getElementById('confirmar-motivo');
        const motivo = caja.value.trim();
        if (!motivo) {                      // sin motivo no se puede continuar
          caja.classList.add('is-invalid');
          caja.focus();
          return;
        }
        resultado = motivo;
      } else {
        resultado = true;
      }
      $(modal).modal('hide');
    });

    // Al empezar a escribir, se saca el aviso de error.
    document.getElementById('confirmar-motivo')?.addEventListener('input', (e) => e.target.classList.remove('is-invalid'));

    $(modal).on('shown.bs.modal', () => {
      // Bootstrap 4 pone el fondo oscuro de la segunda ventana debajo de la primera: lo subimos.
      $('.modal-backdrop').last().css('z-index', 1065);
      // El foco va al cuadro de texto (si hay) o al botón principal (Enter confirma).
      (document.getElementById('confirmar-motivo') || document.getElementById('confirmar-aceptar')).focus();
    });

    $(modal).on('hidden.bs.modal', () => {
      modal.remove();
      // Si había otra ventana abierta debajo, Bootstrap le sacó el bloqueo de scroll: se lo devolvemos.
      if (document.querySelector('.modal.show')) document.body.classList.add('modal-open');
      resolve(resultado);
    });

    $(modal).modal('show');
  });
}

// Se crea el contenedor de avisos al cargar la página (si hay pantalla: así este archivo también se puede
// importar desde las pruebas de Node, donde no hay "document").
if (typeof document !== 'undefined') {
  if (document.body) obtenerContenedorAvisos();
  else document.addEventListener('DOMContentLoaded', obtenerContenedorAvisos);
}


// =============================================================================
// confirmarEntregaConSaldo: pregunta antes de entregar un pedido que NO está pagado por completo
// =============================================================================
// La usan el POS ("Entregar ahora" con un cobro parcial) y el Listado de Pedidos ("Entregar sin cobrar" y
// "Cobrar y entregar" con un cobro parcial), para que el aviso y el texto sean siempre los mismos.
//   saldo -> lo que va a quedar sin cobrar después de entregar (número en pesos).
// Devuelve una promesa: true si se confirma la entrega, false si se vuelve atrás.
// =============================================================================
export function confirmarEntregaConSaldo(saldo) {
  const monto = formatearPesos(saldo);
  return confirmarAccion({
    titulo: 'Entregar con saldo pendiente',
    mensaje: `Se entrega el pedido y quedan ${monto} sin cobrar.\nFigura como \"Debe ${monto}\" en Pendientes.\n\n¿Confirmás la entrega?`,
    textoConfirmar: 'Entregar igual',
    textoCancelar: 'Volver'
  });
}
