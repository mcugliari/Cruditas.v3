// =============================================================================
// combos.js  ·  Promociones y combos en el POS (etapa 2). Requiere los scripts 89 y 90.
// =============================================================================
// Se ocupa de: la solapa «Combos», el armado, el bloque del combo en el pedido y lo que se manda a guardar.
// Los precios y el total DEFINITIVOS los calcula la base (guardar_pedido); acá es la vista previa.
// No importa pos.js (evita dependencias circulares): pos.js le pasa lo que necesita con conectarCombos().
//
// Cada combo del pedido (carritoCombos, en state.js) es de uno de dos tipos:
//   - guardado (tiene idCombo): ya está en el pedido; conserva sus precios, descuento y medios.
//   - nuevo o rearmado (sin idCombo): { idPromo, items: [{id_componente, id_producto, cantidad}] }, con precios de hoy.
// =============================================================================
import { supabaseAdmin } from './config.js';
import { carritoCombos, setCarritoCombos } from './state.js';
import { esc, formatearPesos, mostrarNotificacion, obtenerFechaActualISO } from './utils.js';
import { calcularCombo, resumirPedido } from './precios.js';
import { mostrarAvisoConAccion } from './avisoAccion.js';

export const SECCION_COMBOS = '__combos__';
const CLAVE_PRUEBA = 'cruditas_combos_prueba';

let ctx = null;
let promos = [];
let medios = [];
let armado = null;   // combo que se está armando: { uid, idPromo, sel: Map(idComponente -> {idProducto: cantidad}) }
let contador = 0;
const nuevoUid = () => `c${Date.now()}-${++contador}`;

// -----------------------------------------------------------------------------
// Interruptor de prueba: la solapa solo aparece en el equipo donde se activó con ?combos=1
// (se apaga con ?combos=0). Se quita cuando se habilite la venta (tandas 3 y 4).
// -----------------------------------------------------------------------------
export function combosHabilitados() {
  try {
    const p = new URLSearchParams(location.search).get('combos');
    if (p === '1') localStorage.setItem(CLAVE_PRUEBA, '1');
    if (p === '0') localStorage.removeItem(CLAVE_PRUEBA);
    return localStorage.getItem(CLAVE_PRUEBA) === '1';
  } catch (e) {
    return false;
  }
}

export async function cargarCombos() {
  try {
    const [p, m] = await Promise.all([
      supabaseAdmin.from('TB_BPROMOCIONES')
        .select('*, TB_DPROMOCIONES_COMPONENTES(*), TB_DPROMOCIONES_DESCUENTOS(*), TB_APROMOCIONES_MEDIOS_PAGO(*)')
        .order('nombre'),
      supabaseAdmin.from('TB_BMEDIO_PAGO').select('id, nombre').order('nombre')
    ]);
    // Si falla se conserva lo que había: un problema acá no puede frenar la venta común.
    if (!p.error) promos = p.data || [];
    if (!m.error) medios = m.data || [];
  } catch (e) {
    console.error('No se pudieron cargar los combos:', e);
  }
}

// ---------------------------------------------------------------- datos
const componentes = (promo) => promo?.TB_DPROMOCIONES_COMPONENTES || [];
const producto = (id) => ctx.productos().find(p => Number(p.id) === Number(id));
const categoria = (p) => ctx.categorias().find(c => Number(c.id) === Number(p?.id_categoria));
const promoDe = (id) => promos.find(p => Number(p.id) === Number(id));

function vigente(promo) {
  const hoy = obtenerFechaActualISO();
  return Boolean(promo && promo.activo && (!promo.desde || promo.desde <= hoy) && (!promo.hasta || promo.hasta >= hoy)
    && Number(promo.id_lista_precio) === ctx.idLista());
}

function sirve(comp, p) {
  if (!p || Number(p.id) === 999) return false;
  if (comp.id_producto) return Number(p.id) === Number(comp.id_producto);
  if (comp.id_categoria) return Number(p.id_categoria) === Number(comp.id_categoria);
  return Number(categoria(p)?.id_grupo_docena) === Number(comp.id_grupo_docena);
}

const elegibles = (comp) => ctx.productos()
  .filter(p => sirve(comp, p) && ctx.precios(p.id, p.id_categoria).unidad > 0)
  .sort((a, b) => Number(a.id_categoria) - Number(b.id_categoria) || (a.orden ?? Infinity) - (b.orden ?? Infinity) || a.id - b.id);

function nombreComponente(comp) {
  if (comp.id_producto) return producto(comp.id_producto)?.nombre || 'Producto';
  if (comp.id_categoria) return ctx.categorias().find(c => Number(c.id) === Number(comp.id_categoria))?.nombre || 'Categoría';
  return ctx.categorias().find(c => Number(c.id_grupo_docena) === Number(comp.id_grupo_docena))?.grupo_docena || 'Grupo de docena';
}

// Línea con el formato de precios.js.
function lineaCalculo(idProducto, cantidad) {
  const p = producto(idProducto);
  const cat = categoria(p);
  const precios = p ? ctx.precios(p.id, p.id_categoria) : { unidad: 0, docena: 0 };
  return {
    idProducto: Number(idProducto), cantidad, precioUnidad: precios.unidad || 0, precioDocena: precios.docena || 0,
    permiteDocena: !!p?.m_permite_docena, grupoDocena: cat?.id_grupo_docena ?? null, idUnidadNegocio: cat?.id_unidad_negocio ?? null
  };
}

function sumarPorProducto(items) {
  const porProducto = new Map();
  items.forEach(i => porProducto.set(Number(i.id_producto), (porProducto.get(Number(i.id_producto)) || 0) + Number(i.cantidad)));
  return [...porProducto].map(([id_producto, cantidad]) => ({ id_producto, cantidad }));
}

// Reparte productos y cantidades entre los componentes de un combo (primero el más específico).
function asignar(promo, lineas) {
  const resto = new Map(sumarPorProducto(lineas).map(l => [l.id_producto, l.cantidad]));
  const items = [];
  const peso = (c) => c.id_producto ? 0 : c.id_categoria ? 1 : 2;
  let completo = true;
  [...componentes(promo)].sort((a, b) => peso(a) - peso(b)).forEach(comp => {
    let falta = comp.unidades;
    resto.forEach((cant, id) => {
      const toma = Math.min(falta, cant);
      if (toma > 0 && sirve(comp, producto(id))) {
        items.push({ id_componente: comp.id, id_producto: id, cantidad: toma });
        resto.set(id, cant - toma);
        falta -= toma;
      }
    });
    if (falta > 0) completo = false;
  });
  return { items, completo: completo && [...resto.values()].every(n => n === 0) };
}

// ¿Los items siguen coincidiendo con los componentes de hoy?
function coincide(promo, items) {
  return componentes(promo).every(c => items.filter(i => i.id_componente === c.id)
      .reduce((n, i) => n + i.cantidad, 0) === c.unidades)
    && items.every(i => componentes(promo).some(c => c.id === i.id_componente && sirve(c, producto(i.id_producto))));
}

// Importes de un combo del pedido. error != '' significa que así no se puede guardar.
function calcular(c) {
  const unidades = (c.idCombo ? c.lineas : c.items).reduce((n, x) => n + x.cantidad, 0);
  if (c.idCombo) return { ...c, unidades, lineas: c.lineas, error: '' };

  const promo = promoDe(c.idPromo);
  const lineas = sumarPorProducto(c.items).map(i => lineaCalculo(i.id_producto, i.cantidad));
  const calculo = calcularCombo(lineas, promo?.TB_DPROMOCIONES_DESCUENTOS || []);
  const error = !vigente(promo) ? 'Este combo ya no está disponible. Quitalo del pedido.'
    : !coincide(promo, c.items) ? 'El combo cambió. Tocá «Editar» para armarlo de nuevo.'
    : lineas.some(l => !(l.precioUnidad > 0)) ? 'Un producto del combo no tiene precio en esta lista.'
    : calculo.excede ? 'El descuento supera el precio de los productos. Revisá el combo en Promociones.' : '';
  return { ...c, ...calculo, unidades, lineas, error };
}

export function resumenCombos() {
  const entradas = carritoCombos.map(calcular);
  const suma = (campo) => Math.round(entradas.reduce((n, e) => n + (Number(e[campo]) || 0), 0) * 100) / 100;
  return { entradas, unidades: suma('unidades'), bruto: suma('bruto'), descuento: suma('descDocena') + suma('descCombo'), total: suma('total') };
}

// Unidades por producto dentro de los combos (para los contadores de las solapas).
export function unidadesEnCombos() {
  return carritoCombos.flatMap(c => (c.idCombo ? c.lineas.map(l => ({ id_producto: l.idProducto, cantidad: l.cantidad })) : c.items));
}

// Lo que se manda a guardar_pedido en p_combos.
export function payloadCombos() {
  return carritoCombos.map(c => c.idCombo ? { id_combo: c.idCombo } : { id_promocion: c.idPromo, items: c.items });
}

export function errorEnCombos() {
  const mal = resumenCombos().entradas.find(e => e.error);
  return mal ? `${mal.nombre}: ${mal.error}` : '';
}

export function fotoCombos() {
  return carritoCombos.map(c => c.idCombo ? `g${c.idCombo}` : `${c.idPromo}:${JSON.stringify(c.items)}`);
}

// ---------------------------------------------------------------- medios de pago
// null = ninguno restringe (cualquier medio).
function mediosComunes(listas) {
  const conLimite = listas.filter(l => l && l.length);
  if (!conLimite.length) return null;
  return conLimite.reduce((a, b) => a.filter(x => b.includes(x)));
}
const mediosDePromo = (promo) => (promo?.TB_APROMOCIONES_MEDIOS_PAGO || []).map(x => Number(x.id_medio_pago));
const mediosDeEntrada = (c) => c.idCombo ? c.medios : mediosDePromo(promoDe(c.idPromo));
const nombresMedios = (ids) => medios.filter(m => ids.includes(Number(m.id))).map(m => m.nombre).join(' o ');

// ---------------------------------------------------------------- cobro con un medio que el combo no acepta
export function combosQueRechazan(idMedio) {
  return carritoCombos.filter(c => { const m = mediosDeEntrada(c); return m.length && !m.includes(Number(idMedio)); })
    .map(c => ({ uid: c.uid, nombre: c.nombre }));
}

// Total del pedido si esos combos se desarman (vista previa con los precios de hoy).
export function totalSinCombos(uids) {
  const fuera = carritoCombos.filter(c => uids.includes(c.uid));
  const sueltas = fuera.flatMap(c => (c.idCombo ? c.lineas.map(l => ({ id_producto: l.idProducto, cantidad: l.cantidad })) : c.items))
    .map(i => lineaCalculo(i.id_producto, i.cantidad));
  const quedan = carritoCombos.filter(c => !uids.includes(c.uid)).map(calcular).reduce((n, e) => n + e.total, 0);
  return Math.round((resumirPedido([...ctx.lineasSueltas(), ...sueltas]).total + quedan) * 100) / 100;
}

// «Quitar promo»: los productos quedan sueltos en el pedido.
export function quitarCombos(uids) {
  const fuera = carritoCombos.filter(c => uids.includes(c.uid));
  setCarritoCombos(carritoCombos.filter(c => !uids.includes(c.uid)));
  fuera.forEach(aSueltos);
}

// ---------------------------------------------------------------- solapa y armado
export function hayArmado() { return Boolean(armado); }
export function cerrarArmado() { armado = null; }

export function renderCombos(contenedor, filtro, normalizar) {
  if (armado) { renderArmado(contenedor, filtro, normalizar); return; }
  const disponibles = promos.filter(vigente);
  contenedor.innerHTML = `<div class="pos-catalog-content">${disponibles.length ? `<div class="combo-lista">${disponibles.map(p => `
    <button type="button" class="combo-tarjeta" data-combo="elegir" data-id="${p.id}">
      <strong>${esc(p.nombre)}</strong>
      <span>${componentes(p).map(c => `${c.unidades} × ${esc(nombreComponente(c))}`).join(' + ')}</span>
      <span class="combo-ahorro">Descuento ${formatearPesos((p.TB_DPROMOCIONES_DESCUENTOS || []).reduce((n, d) => n + Number(d.importe), 0))}</span>
      <span class="combo-armar"><i class="fas fa-plus" aria-hidden="true"></i> Armar</span>
    </button>`).join('')}</div>`
    : '<p class="text-muted text-center my-4">No hay combos vigentes para esta lista de precios.</p>'}</div>`;
}

const itemsDelArmado = () => [...armado.sel].flatMap(([idComp, porProducto]) => Object.entries(porProducto)
  .filter(([, n]) => n > 0)
  .map(([id, n]) => ({ id_componente: Number(idComp), id_producto: Number(id), cantidad: n })));
const elegidas = (idComp) => Object.values(armado.sel.get(idComp) || {}).reduce((a, b) => a + b, 0);

function abrirArmado(idPromo, entrada = null) {
  const promo = promoDe(idPromo);
  if (!vigente(promo)) { mostrarNotificacion('Ese combo ya no está disponible para esta lista.', 'warning'); return; }
  const sel = new Map(componentes(promo).map(c => [c.id, {}]));
  if (entrada) {
    const lineas = entrada.idCombo ? entrada.lineas.map(l => ({ id_producto: l.idProducto, cantidad: l.cantidad })) : entrada.items;
    asignar(promo, lineas).items.forEach(i => { sel.get(i.id_componente)[i.id_producto] = i.cantidad; });
  }
  // Los componentes de producto fijo entran solos.
  componentes(promo).filter(c => c.id_producto).forEach(c => {
    sel.set(c.id, elegibles(c).length ? { [c.id_producto]: c.unidades } : {});
  });
  armado = { uid: entrada?.uid || null, idPromo: promo.id, sel };
  ctx.irACombos();
}

function renderArmado(contenedor, filtro, normalizar) {
  const promo = promoDe(armado.idPromo);
  if (!vigente(promo)) { armado = null; renderCombos(contenedor, filtro, normalizar); return; }
  const completo = componentes(promo).every(c => elegidas(c.id) === c.unidades);
  const calculo = calcularCombo(sumarPorProducto(itemsDelArmado()).map(i => lineaCalculo(i.id_producto, i.cantidad)),
    promo.TB_DPROMOCIONES_DESCUENTOS || []);
  const permitidos = mediosDePromo(promo);
  const descuento = (promo.TB_DPROMOCIONES_DESCUENTOS || []).reduce((n, d) => n + Number(d.importe), 0);

  const bloques = componentes(promo).map((c, i) => {
    const n = elegidas(c.id);
    const falta = c.unidades - n;
    let cuerpo = '';
    if (!c.id_producto) {
      const opciones = elegibles(c).filter(p => !filtro || normalizar(p.nombre).includes(filtro));
      cuerpo = opciones.map(p => {
        const cant = armado.sel.get(c.id)[p.id] || 0;
        const boton = (delta, texto, deshabilitado, etiqueta) => `<button type="button" class="combo-btn" data-combo="cant" data-comp="${c.id}" data-id="${p.id}" data-delta="${delta}" aria-label="${etiqueta} ${esc(p.nombre)}"${deshabilitado ? ' disabled' : ''}>${texto}</button>`;
        return `<div class="combo-fila${cant ? ' is-elegida' : ''}">
          <span class="combo-prod">${esc(p.nombre)} <small>${esc(categoria(p)?.nombre || '')}</small></span>
          ${boton(-1, '−', cant === 0, 'Quitar una de')}<span class="combo-n">${cant}</span>${boton(1, '+', falta <= 0, 'Agregar una de')}
          ${c.unidades >= 6 ? boton(6, '+6', falta < 6, 'Agregar seis de') : ''}
        </div>`;
      }).join('') || '<p class="text-muted mb-0">No hay productos para elegir.</p>';
    }
    return `<section class="combo-comp">
      <div class="combo-comp-titulo">
        <strong>${i + 1}. ${esc(nombreComponente(c))}</strong>
        <span class="combo-estado${n === c.unidades ? ' is-ok' : ''}">${n === c.unidades
          ? `<i class="fas fa-check" aria-hidden="true"></i> ${c.id_producto ? 'Incluido' : 'Completo'} ${n} / ${c.unidades}`
          : `Elegidas ${n} / ${c.unidades}`}</span>
      </div>
      <progress max="${c.unidades}" value="${n}">${n}</progress>
      ${cuerpo}
    </section>`;
  }).join('');

  contenedor.innerHTML = `<div class="pos-catalog-content combo-armado">
    <h3 class="combo-nombre"><i class="fas fa-tag" aria-hidden="true"></i> ${esc(promo.nombre)}</h3>
    ${bloques}
    <div class="combo-pie">
      <div>
        <strong>Descuento del combo: ${formatearPesos(descuento)}</strong>
        ${completo ? `<div>Total del combo: <strong>${formatearPesos(calculo.total)}</strong></div>` : '<div>Completá el combo para ver el total.</div>'}
        ${permitidos.length ? `<div class="combo-medios"><i class="fas fa-wallet" aria-hidden="true"></i> Se paga con: ${esc(nombresMedios(permitidos))}</div>` : ''}
      </div>
      <div class="combo-pie-botones">
        <button type="button" class="btn btn-accion btn-accion-peligro" data-combo="cancelar"><i class="fas fa-times"></i> Cancelar</button>
        <button type="button" class="btn btn-accion btn-accion-ok" data-combo="confirmar"${completo ? '' : ' disabled'}><i class="fas fa-check"></i> ${armado.uid ? 'Guardar combo' : 'Agregar al pedido'}</button>
      </div>
    </div>
  </div>`;
}

function confirmarArmado() {
  const promo = promoDe(armado.idPromo);
  const items = itemsDelArmado();
  if (!vigente(promo) || !coincide(promo, items)) { mostrarNotificacion('El combo está incompleto o cambió. Armalo de nuevo.', 'warning'); return; }
  const entrada = { uid: armado.uid || nuevoUid(), idPromo: promo.id, idLista: ctx.idLista(), nombre: promo.nombre, items };
  const calculada = calcular(entrada);
  if (calculada.error) { mostrarNotificacion(calculada.error, 'warning'); return; }

  const anterior = carritoCombos.find(c => c.uid === entrada.uid);
  const otros = carritoCombos.filter(c => c.uid !== entrada.uid);
  const comunes = mediosComunes([...otros.map(mediosDeEntrada), mediosDePromo(promo)]);
  if (comunes && !comunes.length) {
    mostrarNotificacion('Este combo no comparte ningún medio de pago con los otros del pedido. Cargalo en un pedido aparte.', 'warning');
    return;
  }
  // Si se editó un combo guardado pero quedó igual, se conserva el original (con sus precios).
  const firma = (lista) => JSON.stringify(sumarPorProducto(lista).sort((a, b) => a.id_producto - b.id_producto));
  const igual = anterior?.idCombo && firma(items) === firma(anterior.lineas.map(l => ({ id_producto: l.idProducto, cantidad: l.cantidad })));
  if (!igual) {
    setCarritoCombos(anterior ? carritoCombos.map(c => c.uid === entrada.uid ? entrada : c) : [...carritoCombos, entrada]);
  }
  armado = null;
  ctx.redibujar();
  avisarSiConviene();
}

// Lo que entra en un combo no suma para la docena de lo suelto: a veces el combo sale más caro.
function avisarSiConviene() {
  const sueltas = ctx.lineasSueltas();
  const { entradas, total } = resumenCombos();
  const enCombos = unidadesEnCombos().map(i => lineaCalculo(i.id_producto, i.cantidad));
  const conCombos = resumirPedido(sueltas).total + total;
  const todoSuelto = resumirPedido([...sueltas, ...enCombos]).total;
  if (entradas.length && conCombos > todoSuelto + 0.001) {
    mostrarNotificacion(`Ojo: con el combo el pedido sale ${formatearPesos(conCombos)} y sin combo ${formatearPesos(todoSuelto)}.`, 'warning');
  }
}

// ---------------------------------------------------------------- bloque del pedido
export function htmlCarritoCombos(resumen) {
  return resumen.entradas.map(e => `
    <li class="pos-cart-combo">
      <div class="pos-cart-combo-titulo">
        <strong><i class="fas fa-tag" aria-hidden="true"></i> ${esc(e.nombre)}</strong>
        <strong>${formatearPesos(e.total)}</strong>
      </div>
      <ul>${e.lineas.map(l => `<li><span>${l.cantidad} × ${esc(producto(l.idProducto)?.nombre || 'Producto')}</span><span>${formatearPesos(l.cantidad * l.precioUnidad)}</span></li>`).join('')}
        ${e.descDocena > 0 ? `<li class="is-desc"><span>Descuento por docena</span><span>${formatearPesos(-e.descDocena)}</span></li>` : ''}
        <li class="is-desc"><span>Descuento del combo</span><span>${formatearPesos(-e.descCombo)}</span></li>
      </ul>
      ${e.error ? `<p class="pos-cart-combo-error" role="alert"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i> ${esc(e.error)}</p>` : ''}
      <div class="pos-cart-combo-botones">
        <button type="button" class="btn btn-accion btn-accion-editar" data-combo="editar" data-uid="${esc(e.uid)}"><i class="fas fa-edit"></i> Editar</button>
        <button type="button" class="btn btn-accion btn-accion-peligro" data-combo="quitar" data-uid="${esc(e.uid)}"><i class="fas fa-trash-alt"></i> Quitar</button>
      </div>
    </li>`).join('');
}

function quitar(uid) {
  const indice = carritoCombos.findIndex(c => c.uid === uid);
  if (indice < 0) return;
  const quitado = carritoCombos[indice];
  const despues = carritoCombos.filter(c => c.uid !== uid);
  setCarritoCombos(despues);
  if (armado?.uid === uid) armado = null;
  const idPedido = ctx.idEdicion();
  ctx.redibujar();
  mostrarAvisoConAccion({
    mensaje: `Se quitó ${quitado.nombre}.`,
    textoAccion: 'Deshacer',
    duracionMs: 8000,
    tipo: 'deshacer',
    alAccionar: () => {
      // Solo si el pedido sigue siendo el mismo.
      if (ctx.bloqueado() || carritoCombos !== despues || ctx.idEdicion() !== idPedido) {
        mostrarNotificacion('Ya no se puede deshacer: el pedido cambió.', 'warning');
        return;
      }
      const repuesto = [...despues];
      repuesto.splice(indice, 0, quitado);
      setCarritoCombos(repuesto);
      ctx.redibujar();
    }
  });
}

// ---------------------------------------------------------------- cambios de lista, pedidos cargados y borrador
function aSueltos(entrada) {
  const lineas = entrada.idCombo ? entrada.lineas.map(l => ({ id_producto: l.idProducto, cantidad: l.cantidad })) : entrada.items;
  lineas.forEach(l => ctx.sumarSuelto(l.id_producto, l.cantidad));
}

// Al cambiar de lista, el combo se desarma y sus productos quedan sueltos.
export function disolverPorCambioDeLista() {
  const idLista = ctx.idLista();
  if (armado && !vigente(promoDe(armado.idPromo))) armado = null;
  const fuera = carritoCombos.filter(c => c.idLista !== idLista);
  if (!fuera.length) return;
  setCarritoCombos(carritoCombos.filter(c => c.idLista === idLista));
  fuera.forEach(aSueltos);
  mostrarNotificacion('Cambió la lista de precios: los productos del combo quedaron sueltos.', 'warning');
}

// Combos de un pedido que se abre para editar: se conservan tal como se guardaron.
export function cargarCombosDePedido(pedido) {
  const lineas = pedido.TB_DPEDIDOS || [];
  setCarritoCombos((pedido.TB_DPEDIDOS_COMBOS || []).map(c => {
    const propias = lineas.filter(l => Number(l.id_combo) === Number(c.id));
    const venta = propias.filter(l => Number(l.id_producto) !== 999);
    const menos = (filtro) => -propias.filter(l => Number(l.id_producto) === 999 && filtro(l))
      .reduce((n, l) => n + Number(l.subTotal), 0);
    const bruto = venta.reduce((n, l) => n + Number(l.subTotal), 0);
    const descDocena = menos(l => l.id_grupo_docena != null);
    const descCombo = menos(l => l.id_grupo_docena == null);
    return {
      uid: nuevoUid(), idCombo: c.id, idPromo: c.id_promocion, idLista: Number(pedido.id_lista_precio), nombre: c.nombre,
      medios: (c.medios || []).map(Number), bruto, descDocena, descCombo, total: bruto - descDocena - descCombo,
      lineas: venta.map(l => ({ idProducto: Number(l.id_producto), cantidad: l.cantidad, precioUnidad: Number(l.precioUnitario) }))
    };
  }));
}

// Agrega un combo armado antes (pedido anulado o borrador). Si hoy no se puede, sus productos quedan sueltos.
function rearmar(idPromo, nombre, lineas, items = null) {
  const promo = promoDe(idPromo);
  if (vigente(promo)) {
    const nuevos = items && coincide(promo, items) ? { items, completo: true } : asignar(promo, lineas);
    if (nuevos.completo) {
      setCarritoCombos([...carritoCombos, { uid: nuevoUid(), idPromo: promo.id, idLista: ctx.idLista(), nombre: promo.nombre, items: nuevos.items }]);
      return true;
    }
  }
  lineas.forEach(l => ctx.sumarSuelto(l.id_producto, l.cantidad));
  return false;
}

export function rearmarCombosDePedido(pedido) {
  let sueltos = 0;
  (pedido.TB_DPEDIDOS_COMBOS || []).forEach(c => {
    const lineas = (pedido.TB_DPEDIDOS || []).filter(l => Number(l.id_combo) === Number(c.id) && Number(l.id_producto) !== 999);
    if (!rearmar(c.id_promocion, c.nombre, lineas)) sueltos++;
  });
  if (sueltos) mostrarNotificacion('Un combo ya no está disponible: sus productos quedaron sueltos.', 'warning');
}

export function combosParaBorrador() {
  return carritoCombos.filter(c => !c.idCombo).map(c => ({ idPromo: c.idPromo, nombre: c.nombre, items: c.items }));
}

export function restaurarCombos(guardados) {
  let sueltos = 0;
  (guardados || []).forEach(c => {
    const items = (c.items || []).filter(i => producto(i.id_producto) && Number(i.cantidad) > 0);
    if (!rearmar(c.idPromo, c.nombre, items, items)) sueltos++;
  });
  if (sueltos) mostrarNotificacion('Un combo del pedido recuperado ya no está disponible: quedó suelto.', 'warning');
}

// ---------------------------------------------------------------- eventos
export function conectarCombos(contexto) {
  if (ctx) return;
  ctx = contexto;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-combo]');
    if (!b || b.disabled || ctx.bloqueado()) return;
    const accion = b.dataset.combo;
    if (accion === 'elegir') abrirArmado(b.dataset.id);
    else if (accion === 'cancelar') { armado = null; ctx.redibujar(); }
    else if (accion === 'confirmar') confirmarArmado();
    else if (accion === 'quitar') quitar(b.dataset.uid);
    else if (accion === 'editar') {
      const entrada = carritoCombos.find(c => c.uid === b.dataset.uid);
      if (entrada) abrirArmado(entrada.idPromo, entrada);
    } else if (accion === 'cant' && armado) {
      const comp = componentes(promoDe(armado.idPromo)).find(c => c.id === Number(b.dataset.comp));
      if (!comp) return;
      const porProducto = armado.sel.get(comp.id);
      const actual = porProducto[b.dataset.id] || 0;
      const delta = Math.min(Number(b.dataset.delta), comp.unidades - elegidas(comp.id));
      porProducto[b.dataset.id] = Math.max(0, actual + delta);
      ctx.redibujar();
    }
  });
}
