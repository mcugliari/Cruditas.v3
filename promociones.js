// promociones.js · Configuración > Promociones y combos (solo Dueño). Requiere el script 89.
// Acá solo se ADMINISTRAN los combos. Las reglas (precios, tope de descuento) las controla la base
// al guardar (guardar_promocion); la pantalla no las repite.
import { supabaseAdmin } from './config.js';
import { cargarCategorias } from './catalogo.js';
import { mostrarNotificacion, confirmarAccion, esc, mensajeErrorFuncion, formatearPesos, obtenerFechaActualISO } from './utils.js';

let d = { promos: [], listas: [], productos: [], categorias: [], grupos: [], unidades: [], medios: [], revisar: new Map() };
let idActual = null;      // null = combo nuevo (también al copiar)
let importes = {};        // importe escrito por unidad de negocio; no se pierde al cambiar componentes

const el = (id) => document.getElementById(id);
const TIPOS = { id_grupo_docena: 'Grupo de docena', id_categoria: 'Categoría', id_producto: 'Producto' };
const opciones = (lista, elegido, vacio) => `<option value="">${vacio}</option>` +
  lista.map(x => `<option value="${x.id}"${String(x.id) === String(elegido ?? '') ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('');
const origenes = (tipo) => tipo === 'id_producto' ? d.productos : tipo === 'id_categoria' ? d.categorias : d.grupos;

async function cargar() {
  const t = (tabla, columnas = '*') => supabaseAdmin.from(tabla).select(columnas).order('nombre');
  const r = await Promise.all([
    t('TB_BPROMOCIONES', '*, TB_DPROMOCIONES_COMPONENTES(*), TB_DPROMOCIONES_DESCUENTOS(*), TB_APROMOCIONES_MEDIOS_PAGO(*)'),
    t('TB_TLISTA_PRECIOS'), t('TB_BPRODUCTOS', 'id, nombre, id_categoria'), cargarCategorias('nombre'),
    t('TB_BGRUPOS_DOCENA'), t('TB_BUNIDADES_NEGOCIO'), t('TB_BMEDIO_PAGO'),
    supabaseAdmin.rpc('revisar_promociones')
  ]);
  const fallo = r.find(x => x.error);
  if (fallo) return mensajeErrorFuncion(fallo.error, 'promo');
  const [promos, listas, productos, categorias, grupos, unidades, medios, revisar] = r.map(x => x.data || []);
  // La categoría 99 (descuento por docena) no es vendible.
  const reales = categorias.filter(c => Number(c.id) !== 99);
  // Cada producto se muestra con su categoría adelante: el mismo gusto puede existir en dos
  // (empanada y canastita). Quedan agrupados y ordenados por categoría y después por nombre.
  const conCategoria = productos.flatMap(p => {
    const cat = reales.find(c => c.id === p.id_categoria);
    return cat ? [{ ...p, nombre: `${cat.nombre} - ${p.nombre}` }] : [];
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  d = { promos, listas, grupos, unidades, medios, categorias: reales,
        productos: conCategoria,
        revisar: new Map(revisar.map(x => [x.r_id_promocion, x.r_problema])) };
  return null;
}

export async function abrirPromociones() {
  const tbody = el('tabla-promos-body');
  const fila = (texto) => `<tr><td colspan="5" class="text-center text-muted py-3">${texto}</td></tr>`;
  tbody.innerHTML = fila('Cargando…');
  const error = await cargar();
  if (error) { tbody.innerHTML = fila(esc(error)); return; }
  if (!d.promos.length) { tbody.innerHTML = fila('Todavía no hay promos. Tocá «Nueva promo» para crear la primera.'); return; }

  const hoy = obtenerFechaActualISO();
  const fecha = (f) => f.split('-').reverse().join('/');
  tbody.innerHTML = d.promos.map(p => {
    const [texto, color] = !p.activo ? ['Inactivo', 'secondary'] : p.hasta && p.hasta < hoy ? ['Vencido', 'secondary']
      : p.desde && p.desde > hoy ? ['Programado', 'info'] : ['Activo', 'success'];
    const problema = d.revisar.get(p.id);
    const vigencia = [p.desde && 'desde ' + fecha(p.desde), p.hasta && 'hasta ' + fecha(p.hasta)].filter(Boolean).join(' ') || 'Sin vencimiento';
    return `<tr>
      <td class="font-weight-bold">${esc(p.nombre)}</td>
      <td>${esc(d.listas.find(l => l.id === p.id_lista_precio)?.nombre || '')}</td>
      <td>${vigencia}</td>
      <td><span class="badge badge-${color}">${texto}</span>${problema
        ? `<div class="text-danger mt-1"><i class="fas fa-exclamation-triangle mr-1"></i>Revisar: ${esc(mensajeErrorFuncion({ message: problema }))}</div>` : ''}</td>
      <td class="text-right text-nowrap">
        <button type="button" class="btn btn-accion btn-accion-editar mr-1" data-promo="editar" data-id="${p.id}"><i class="fas fa-edit"></i> Editar</button>
        <button type="button" class="btn btn-accion btn-accion-ver mr-3" data-promo="copiar" data-id="${p.id}"><i class="fas fa-copy"></i> Copiar</button>
        <button type="button" class="btn btn-accion btn-accion-${p.activo ? 'peligro' : 'ok'}" data-promo="estado" data-id="${p.id}">
          <i class="fas fa-${p.activo ? 'ban' : 'check'}"></i> ${p.activo ? 'Desactivar' : 'Activar'}</button>
      </td></tr>`;
  }).join('');
}

function agregarComponente(c = {}) {
  const tipo = c.id_producto ? 'id_producto' : c.id_categoria ? 'id_categoria' : 'id_grupo_docena';
  const fila = document.createElement('div');
  fila.className = 'promo-comp d-flex flex-wrap align-items-center mb-2';
  fila.innerHTML = `
    <select class="form-control promo-tipo mr-2 mb-1" aria-label="Tipo de selección">${Object.entries(TIPOS)
      .map(([v, n]) => `<option value="${v}"${v === tipo ? ' selected' : ''}>${n}</option>`).join('')}</select>
    <select class="form-control promo-origen mr-2 mb-1" aria-label="Qué incluye">${opciones(origenes(tipo), c[tipo], 'Elegí…')}</select>
    <input type="number" class="form-control promo-unidades mr-1 mb-1" min="1" max="1000" step="1" value="${c.unidades || ''}" aria-label="Cantidad de unidades">
    <span class="mr-2 mb-1">unid.</span>
    <button type="button" class="btn btn-accion btn-accion-peligro mb-1" data-promo="quitar"><i class="fas fa-trash-alt"></i> Quitar</button>`;
  el('promo-componentes').appendChild(fila);
}

// Un casillero de descuento por cada unidad de negocio que participa en el combo.
function pintarDescuentos() {
  const ids = new Set([...document.querySelectorAll('.promo-comp')].map(f => {
    const tipo = f.querySelector('.promo-tipo').value;
    const x = origenes(tipo).find(o => String(o.id) === f.querySelector('.promo-origen').value);
    return tipo === 'id_producto' ? d.categorias.find(c => c.id === x?.id_categoria)?.id_unidad_negocio : x?.id_unidad_negocio;
  }).filter(Boolean));
  el('promo-descuentos').innerHTML = d.unidades.filter(u => ids.has(u.id)).map(u => `
    <div class="form-group row mb-2 align-items-center"><label class="col-6 mb-0" for="promo-desc-${u.id}">${esc(u.nombre)}</label>
      <div class="col-6"><input type="number" class="form-control promo-importe" id="promo-desc-${u.id}" data-unidad="${u.id}" min="0" step="0.01" value="${importes[u.id] ?? ''}" placeholder="0"></div></div>`).join('')
    || '<p class="text-muted">Elegí los componentes para cargar el descuento.</p>';
  total();
}

function total() {
  const suma = [...document.querySelectorAll('.promo-importe')].reduce((s, i) => s + (Number(i.value) || 0), 0);
  el('promo-total').textContent = 'Descuento total de la promo: ' + formatearPesos(suma);
}

function abrirFormulario(promo, copia = false) {
  idActual = promo && !copia ? promo.id : null;
  el('form-promo').reset();
  el('promo-titulo').textContent = idActual ? 'Editar promo' : 'Nueva promo';
  el('promo-nombre').value = promo ? (copia ? `${promo.nombre} (copia)`.slice(0, 60) : promo.nombre) : '';
  el('promo-lista').innerHTML = opciones(d.listas.map(l => ({ id: l.id, nombre: l.activa ? l.nombre : `${l.nombre} (deshabilitada)` })),
                                         promo?.id_lista_precio, 'Elegí la lista…');
  el('promo-desde').value = promo?.desde || '';
  el('promo-hasta').value = promo?.hasta || '';
  importes = Object.fromEntries((promo?.TB_DPROMOCIONES_DESCUENTOS || []).map(x => [x.id_unidad_negocio, Number(x.importe)]));
  const elegidos = (promo?.TB_APROMOCIONES_MEDIOS_PAGO || []).map(x => x.id_medio_pago);
  el('promo-medios').innerHTML = d.medios.map(m => `
    <label class="mr-4 promo-medio"><input type="checkbox" class="mr-1" value="${m.id}"${elegidos.includes(m.id) ? ' checked' : ''}> ${esc(m.nombre)}</label>`).join('');
  el('promo-componentes').innerHTML = '';
  (promo?.TB_DPROMOCIONES_COMPONENTES?.length ? promo.TB_DPROMOCIONES_COMPONENTES : [{}]).forEach(agregarComponente);
  pintarDescuentos();
  $('#modal-promo').modal('show');
}

async function guardar(evento) {
  evento.preventDefault();
  const componentes = [...document.querySelectorAll('.promo-comp')].map(f => ({
    [f.querySelector('.promo-tipo').value]: Number(f.querySelector('.promo-origen').value),
    unidades: Number(f.querySelector('.promo-unidades').value)
  }));
  if (!el('promo-lista').value) return mostrarNotificacion('Elegí la lista de precios.', 'warning');
  if (!componentes.length || componentes.some(c => Object.values(c).some(v => !Number.isInteger(v) || v < 1))) {
    return mostrarNotificacion('Completá qué incluye cada componente y cuántas unidades (número entero).', 'warning');
  }
  const boton = el('btn-guardar-promo');
  boton.disabled = true;   // evita crear el combo dos veces con un doble toque
  try {
    const { error } = await supabaseAdmin.rpc('guardar_promocion', {
      p_id: idActual,
      p_nombre: el('promo-nombre').value,
      p_id_lista: Number(el('promo-lista').value),
      p_desde: el('promo-desde').value || null,
      p_hasta: el('promo-hasta').value || null,
      p_activo: null,       // al editar conserva el estado; uno nuevo nace activo
      p_componentes: componentes,
      p_descuentos: [...document.querySelectorAll('.promo-importe')]
        .map(i => ({ id_unidad_negocio: Number(i.dataset.unidad), importe: Number(i.value) || 0 })),
      p_medios: [...document.querySelectorAll('#promo-medios input:checked')].map(i => Number(i.value))
    });
    if (error) return mostrarNotificacion(mensajeErrorFuncion(error, 'promo'), 'danger');
    $('#modal-promo').modal('hide');
    mostrarNotificacion('Promo guardada.');
    abrirPromociones();
  } finally {
    boton.disabled = false;
  }
}

async function cambiarEstado(promo) {
  if (promo.activo && !await confirmarAccion({ titulo: 'Desactivar promo', mensaje: `¿Desactivar "${promo.nombre}"?`,
                                               textoConfirmar: 'Sí, desactivar', peligro: true })) return;
  const { error } = await supabaseAdmin.rpc('cambiar_estado_promocion', { p_id: promo.id, p_activo: !promo.activo });
  if (error) return mostrarNotificacion(mensajeErrorFuncion(error, 'promo'), 'danger');
  mostrarNotificacion(promo.activo ? 'Promo desactivada.' : 'Promo activada.');
  abrirPromociones();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-promo]');
  if (!b) return;
  const accion = b.dataset.promo;
  const promo = d.promos.find(p => String(p.id) === b.dataset.id);
  if (accion === 'nuevo') abrirFormulario(null);
  else if (accion === 'editar') abrirFormulario(promo);
  else if (accion === 'copiar') abrirFormulario(promo, true);
  else if (accion === 'estado') cambiarEstado(promo);
  else if (accion === 'agregar') agregarComponente();
  else if (accion === 'quitar') { b.closest('.promo-comp').remove(); pintarDescuentos(); }
});
document.addEventListener('change', (e) => {
  if (e.target.matches('.promo-tipo')) {
    e.target.closest('.promo-comp').querySelector('.promo-origen').innerHTML = opciones(origenes(e.target.value), '', 'Elegí…');
  }
  if (e.target.matches('.promo-tipo, .promo-origen')) pintarDescuentos();
});
document.addEventListener('input', (e) => {
  if (e.target.matches('.promo-importe')) { importes[e.target.dataset.unidad] = e.target.value; total(); }
});
el('form-promo')?.addEventListener('submit', guardar);
