import { supabaseAdmin } from './config.js';
import { mostrarNotificacion, confirmarAccion, esc, mensajeErrorFuncion, formatearPesos } from './utils.js';
import { avisoPrecioDocena } from './precios.js';
import { cargarCategorias } from './catalogo.js';

// -----------------------------------------------------------------------------
// Categorías de sistema (interna)
//   La categoría "Bonificación" (la del renglón de descuento por docena, producto 999)
//   no es algo que se venda, así que no lleva precio: se oculta de las listas.
//   Se detecta por nombre (sin tildes ni mayúsculas) o por pertenecer a la sección SISTEMA,
//   el mismo criterio que usa reporteVentas.js.
// -----------------------------------------------------------------------------
function sinTildes(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function esCategoriaSistema(cat) {
  return sinTildes(cat?.nombre) === 'bonificacion'
    || String(cat?.seccion || cat?.TB_BSECCIONES?.nombre || '').toUpperCase().trim() === 'SISTEMA';
}

// Lista cuyos precios se están mostrando. Sirve para avisar si se cambia de lista con precios
// sin guardar (ver cargarMatrizPrecios).
let listaMostrada = '';

// ¿Hay filas (de categorías o de excepciones por producto) con cambios sin guardar?
function hayCambiosSinGuardar() {
  return document.querySelectorAll('#sec-listas tr.fila-modificada').length > 0;
}

// ¿La ventana "Agregar Excepción" está abierta con algo cargado? Abierta y vacía no cuenta.
function hayPrecioEspecialSinGuardar() {
  if (!document.getElementById('modal-precio-especial')?.classList.contains('show')) return false;
  return ['modal-especial-producto', 'modal-especial-unidad']
    .some(id => document.getElementById(id)?.value);
}

// -----------------------------------------------------------------------------
// permitirSalirDeListas
//   La llama main.js (navegarA) cuando se quiere ir a OTRA sección estando en Listas de precios.
//   Sin cambios sin guardar devuelve true (se puede salir). Con cambios, pregunta:
//     - "Sí, descartar": los precios tocados se descartan (la tabla se vuelve a cargar con lo
//       guardado, para que al volver no queden valores a medias) y devuelve true.
//     - Cancelar: devuelve false y la pantalla queda como estaba.
// -----------------------------------------------------------------------------
export async function permitirSalirDeListas() {
  if (!hayCambiosSinGuardar()) return true;
  const descartar = await confirmarAccion({
    titulo: 'Precios sin guardar',
    mensaje: 'Cambiaste precios y todavía no los guardaste. Si salís de esta pantalla se pierden. ¿Querés descartarlos?',
    textoConfirmar: 'Sí, descartar',
    peligro: true
  });
  if (!descartar) return false;
  cargarMatrizPrecios({ descartar: true });   // sin await: deja la tabla con lo guardado mientras se cambia de pantalla
  return true;
}

// -----------------------------------------------------------------------------
// Aviso del navegador al cerrar la pestaña, recargar o salir de la página con precios sin guardar.
//   Complementa a permitirSalirDeListas (que cubre el cambio de pantalla DENTRO de la aplicación):
//   usa hayCambiosSinGuardar() y, además, mira la ventana "Agregar Excepción". Sin cambios no hace nada.
//   El texto del cartel lo pone el navegador (no se puede personalizar) y algunos navegadores de
//   celular lo ignoran. Se registra una sola vez: los módulos se cargan una única vez.
//   Al guardar, o al descartar, la tabla se vuelve a cargar y las marcas desaparecen: el aviso se apaga solo.
// -----------------------------------------------------------------------------
window.addEventListener('beforeunload', (e) => {
  if (!hayCambiosSinGuardar() && !hayPrecioEspecialSinGuardar()) return;
  e.preventDefault();
  e.returnValue = '';   // algunos navegadores solo muestran el aviso si esto está definido
});

// Marca en amarillo (y con la etiqueta "Sin guardar") las filas cuyo precio se tocó, en las tres tablas.
// Se registra UNA sola vez: las tablas se redibujan, pero cada <tbody> es siempre el mismo.
function iniciarMarcaCambios() {
  ['tabla-precios-categorias-body', 'tabla-precios-grupos-body', 'tabla-precios-productos-body'].forEach(idTabla => {
    const tbody = document.getElementById(idTabla);
    if (!tbody || tbody.dataset.marcaCambios) return;
    tbody.dataset.marcaCambios = '1';
    tbody.addEventListener('input', (e) => {
      const fila = e.target.closest('tr');
      if (!fila) return;
      // defaultValue es el valor con el que se dibujó la fila, o sea lo que está guardado.
      const cambiada = Array.from(fila.querySelectorAll('input[type="number"]')).some(i => i.value !== i.defaultValue);
      fila.classList.toggle('fila-modificada', cambiada);
    });
    // El "Guardar" de grupos y excepciones se atiende acá (no hace falta tocar main.js).
    tbody.addEventListener('click', (e) => {
      const excepcion = e.target.closest('[data-action="guardar-precio-prod"]');
      if (excepcion) guardarPrecioExcepcion(excepcion);
      const grupo = e.target.closest('[data-action="guardar-precio-grupo"]');
      if (grupo) guardarPrecioGrupo(grupo);
    });
  });
}

// -----------------------------------------------------------------------------
// cargarListas (interna)
//   Trae las listas de la base y llena el desplegable "Lista a editar". Si se indica idASeleccionar,
//   deja elegida esa lista. Devuelve true si pudo cargarlas.
// -----------------------------------------------------------------------------
async function cargarListas(idASeleccionar = null) {
  const select = document.getElementById('select-lista-activa');
  const { data: listas, error } = await supabaseAdmin.from('TB_TLISTA_PRECIOS').select('*').order('id', { ascending: true });
  if (error || !listas || listas.length === 0) return false;
  // Las deshabilitadas siguen en la lista (para poder volver a habilitarlas) y se marcan. data-nombre guarda el nombre
  // limpio (sin la marca) para precargarlo al renombrar y para copiar precios; data-activa, el estado.
  select.innerHTML = listas.map(l => {
    const activa = l.activa !== false;   // sin la columna (script 61 sin instalar) se considera activa
    return `<option value="${l.id}" data-nombre="${esc(l.nombre)}" data-activa="${activa}">${esc(l.nombre)}${activa ? '' : ' · deshabilitada'}</option>`;
  }).join('');
  if (idASeleccionar) select.value = String(idASeleccionar);
  actualizarBotonEstadoLista();
  return true;
}

// Nombre "limpio" de una opción del desplegable (sin la marca "· deshabilitada").
const nombreDeOpcion = (o) => o?.dataset?.nombre ?? o?.textContent ?? '';

export async function inicializarModuloListas() {
  conectarBotonesListas();   // los botones "Nueva lista" y "Renombrar" (se conectan una sola vez)

  const select = document.getElementById('select-lista-activa');
  if (select.children.length > 1 && select.value !== '') return;

  if (await cargarListas()) cargarMatrizPrecios();
}


// =============================================================================
// NUEVA LISTA y RENOMBRAR (solo Dueño: lo exige la base en crear_lista_precios y renombrar_lista_precios, script 61)
// =============================================================================
// La ventana se crea sola por código la primera vez (no hace falta tocar index.html para eso).
// Una misma ventana sirve para los dos casos: al crear muestra "Copiar los precios de" (por defecto, la lista
// que se está viendo, para que la lista nueva nazca lista para usar); al renombrar solo pide el nombre.
const ID_MODAL_LISTA = 'modal-lista-precios';
let modoModalLista = 'crear';   // 'crear' | 'renombrar'
let guardandoLista = false;

function conectarBotonesListas() {
  const btnNueva = document.getElementById('btn-nueva-lista');
  const btnRenombrar = document.getElementById('btn-renombrar-lista');
  const btnEstado = document.getElementById('btn-estado-lista');
  const selectLista = document.getElementById('select-lista-activa');
  if (btnEstado && !btnEstado.dataset.conectado) {
    btnEstado.dataset.conectado = '1';
    btnEstado.addEventListener('click', cambiarEstadoListaElegida);
  }
  // Al cambiar de lista, el botón pasa a decir Deshabilitar o Habilitar según corresponda.
  if (selectLista && !selectLista.dataset.conectadoEstado) {
    selectLista.dataset.conectadoEstado = '1';
    selectLista.addEventListener('change', actualizarBotonEstadoLista);
  }
  if (btnNueva && !btnNueva.dataset.conectado) {
    btnNueva.dataset.conectado = '1';
    btnNueva.addEventListener('click', () => abrirModalLista('crear'));
  }
  if (btnRenombrar && !btnRenombrar.dataset.conectado) {
    btnRenombrar.dataset.conectado = '1';
    btnRenombrar.addEventListener('click', () => abrirModalLista('renombrar'));
  }
}

function asegurarModalLista() {
  if (document.getElementById(ID_MODAL_LISTA)) return;
  const modal = document.createElement('div');
  modal.className = 'modal fade';
  modal.id = ID_MODAL_LISTA;
  modal.tabIndex = -1;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-hidden', 'true');
  modal.innerHTML = `
    <div class="modal-dialog modal-dialog-centered" role="document">
      <div class="modal-content">
        <div class="modal-header bg-warning">
          <h5 class="modal-title font-weight-bold"><i class="fas fa-tags mr-2"></i><span id="lista-modal-titulo">Nueva lista</span></h5>
          <button type="button" class="close" data-dismiss="modal" aria-label="Cerrar"><span aria-hidden="true">&times;</span></button>
        </div>
        <form id="form-lista-precios" novalidate>
          <div class="modal-body">
            <div class="form-group">
              <label for="lista-nombre-input">Nombre de la lista *</label>
              <input type="text" class="form-control" id="lista-nombre-input" maxlength="60" autocomplete="off" placeholder="Ej.: Mayorista">
            </div>
            <div class="form-group mb-0" id="lista-grupo-copiar">
              <label for="lista-copiar-de">Copiar los precios de</label>
              <select class="form-control" id="lista-copiar-de"></select>
              <small class="form-text text-muted">Así la lista nueva ya tiene precios y después cambiás solo lo que difiera. Si la dejás vacía, el POS no te deja usarla hasta que le cargues precios.</small>
            </div>
            <p class="text-danger small mt-2 mb-0 d-none" id="lista-modal-error"></p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-dismiss="modal">Cancelar</button>
            <button type="submit" class="btn btn-warning font-weight-bold" id="btn-lista-guardar">Crear lista</button>
          </div>
        </form>
      </div>
    </div>`;
  document.body.appendChild(modal);
  document.getElementById('form-lista-precios').addEventListener('submit', guardarModalLista);
  // Al abrirse, el cursor queda en el nombre (en la tablet se abre el teclado directo).
  $('#' + ID_MODAL_LISTA).on('shown.bs.modal', () => {
    const input = document.getElementById('lista-nombre-input');
    input.focus();
    input.select();
  });
}

function mostrarErrorModalLista(texto) {
  const p = document.getElementById('lista-modal-error');
  p.textContent = texto || '';
  p.classList.toggle('d-none', !texto);
}

async function abrirModalLista(modo) {
  const select = document.getElementById('select-lista-activa');
  const idActual = select.value;
  if (!idActual) {
    mostrarNotificacion('Esperá a que carguen las listas.', 'warning');
    return;
  }
  asegurarModalLista();
  modoModalLista = modo;
  mostrarErrorModalLista('');

  const nombreActual = nombreDeOpcion(select.options[select.selectedIndex]);
  const crear = modo === 'crear';

  document.getElementById('lista-modal-titulo').textContent = crear ? 'Nueva lista de precios' : 'Renombrar lista';
  document.getElementById('btn-lista-guardar').textContent = crear ? 'Crear lista' : 'Guardar nombre';
  document.getElementById('lista-nombre-input').value = crear ? '' : nombreActual;
  document.getElementById('lista-grupo-copiar').classList.toggle('d-none', !crear);

  if (crear) {
    // Por defecto copia la lista que se está viendo; la primera opción permite dejarla vacía.
    document.getElementById('lista-copiar-de').innerHTML =
      '<option value="">No copiar (lista vacía)</option>' +
      Array.from(select.options).map(o =>
        `<option value="${esc(o.value)}"${o.value === idActual ? ' selected' : ''}>${esc(nombreDeOpcion(o))}</option>`).join('');
  }

  $('#' + ID_MODAL_LISTA).modal('show');
}

// -----------------------------------------------------------------------------
// Deshabilitar / habilitar la lista elegida (script 61: cambiar_estado_lista_precios, solo Dueño)
//   No borra nada: la lista, sus precios, los pedidos y las asignaciones de clientes se conservan. Deshabilitada, el POS
//   y la asignación de clientes dejan de ofrecerla. La lista 1 (base, la usa el formulario web) no se puede deshabilitar.
// -----------------------------------------------------------------------------
function actualizarBotonEstadoLista() {
  const boton = document.getElementById('btn-estado-lista');
  const select = document.getElementById('select-lista-activa');
  if (!boton || !select) return;
  const opcion = select.options[select.selectedIndex];
  const hayLista = !!(opcion && opcion.value);
  const activa = !opcion || opcion.dataset.activa !== 'false';
  const esBase = hayLista && opcion.value === '1';

  document.getElementById('btn-estado-lista-texto').textContent = activa ? 'Deshabilitar' : 'Habilitar';
  document.getElementById('btn-estado-lista-icono').className = activa ? 'fas fa-ban mr-1' : 'fas fa-check mr-1';
  boton.classList.toggle('btn-outline-secondary', activa);
  boton.classList.toggle('btn-success', !activa);
  boton.disabled = !hayLista || (esBase && activa);
  boton.title = esBase
    ? 'La lista base no se puede deshabilitar: la usa el formulario web.'
    : (activa ? 'Deja de ofrecer esta lista en el POS y en la asignación de clientes' : 'Vuelve a ofrecer esta lista');
}

async function cambiarEstadoListaElegida() {
  const select = document.getElementById('select-lista-activa');
  const opcion = select.options[select.selectedIndex];
  if (!opcion || !opcion.value) return;
  const idLista = opcion.value;
  const nombre = nombreDeOpcion(opcion);
  const habilitar = opcion.dataset.activa === 'false';

  if (!habilitar) {
    const ok = await confirmarAccion({
      titulo: 'Deshabilitar lista',
      mensaje: `¿Deshabilitar la lista "${nombre}"?\n\nNo se va a poder elegir en el POS ni asignar a clientes. ` +
               'Los clientes que la tengan como predeterminada van a usar la lista base en el POS. ' +
               'Los precios y los pedidos ya hechos se conservan, y la podés volver a habilitar cuando quieras.',
      textoConfirmar: 'Sí, deshabilitar',
      peligro: true
    });
    if (!ok) return;
  }

  const boton = document.getElementById('btn-estado-lista');
  boton.disabled = true;
  const { data: clientes, error } = await supabaseAdmin.rpc('cambiar_estado_lista_precios', {
    p_id: Number(idLista),
    p_activa: habilitar
  });
  if (error) {
    mostrarNotificacion(mensajeErrorFuncion(error, 'lista'), 'danger');
    actualizarBotonEstadoLista();
    return;
  }

  if (habilitar) {
    mostrarNotificacion(`Lista "${nombre}" habilitada.`);
  } else {
    const n = Number(clientes) || 0;
    mostrarNotificacion(
      `Lista "${nombre}" deshabilitada.` +
      (n > 0 ? ` ${n === 1 ? '1 cliente la tenía' : n + ' clientes la tenían'} como predeterminada: en el POS usarán la lista base.` : '')
    );
  }
  // Solo se actualiza el desplegable: no se recarga la tabla de precios (no se pierde lo tocado sin guardar).
  await cargarListas(idLista);
}


async function guardarModalLista(e) {
  e.preventDefault();
  if (guardandoLista) return;   // un doble toque no manda dos veces

  const nombre = document.getElementById('lista-nombre-input').value.trim().replace(/\s+/g, ' ');
  if (!nombre) { mostrarErrorModalLista('Escribí un nombre para la lista.'); return; }
  if (nombre.length > 60) { mostrarErrorModalLista('El nombre puede tener hasta 60 caracteres.'); return; }
  mostrarErrorModalLista('');

  const select = document.getElementById('select-lista-activa');
  const boton = document.getElementById('btn-lista-guardar');
  guardandoLista = true;
  boton.disabled = true;
  try {
    if (modoModalLista === 'crear') {
      const copiarDe = document.getElementById('lista-copiar-de').value;
      const nombreOrigen = copiarDe
        ? (document.getElementById('lista-copiar-de').selectedOptions[0]?.textContent || '')   // ya viene sin la marca
        : '';
      const { data: idNueva, error } = await supabaseAdmin.rpc('crear_lista_precios', {
        p_nombre: nombre,
        p_copiar_de: copiarDe ? Number(copiarDe) : null
      });
      if (error) { mostrarErrorModalLista(mensajeErrorFuncion(error, 'lista')); return; }

      $('#' + ID_MODAL_LISTA).modal('hide');
      mostrarNotificacion(copiarDe
        ? `Lista "${nombre}" creada con los precios de "${nombreOrigen}".`
        : `Lista "${nombre}" creada sin precios: cargalos en esta pantalla antes de usarla en el POS.`);
      await cargarListas(idNueva);
      cargarMatrizPrecios();   // pasa a mostrar la lista nueva (si hay precios sin guardar, pregunta antes)
    } else {
      const idLista = select.value;
      const { data: nombreGuardado, error } = await supabaseAdmin.rpc('renombrar_lista_precios', {
        p_id: Number(idLista),
        p_nombre: nombre
      });
      if (error) { mostrarErrorModalLista(mensajeErrorFuncion(error, 'lista')); return; }

      $('#' + ID_MODAL_LISTA).modal('hide');
      mostrarNotificacion(`Lista renombrada: "${nombreGuardado || nombre}".`);
      // Solo se actualiza el nombre en el desplegable: NO se recarga la tabla de precios, así no se pierde
      // lo que se haya tocado sin guardar.
      await cargarListas(idLista);
    }
  } finally {
    guardandoLista = false;
    boton.disabled = false;
  }
}


// Recargar la MISMA lista conserva lo escrito y sin guardar en otras filas; con { descartar: true } no.
export async function cargarMatrizPrecios({ descartar: descartarCambios = false } = {}) {
  const selectLista = document.getElementById('select-lista-activa');
  const idLista = selectLista.value;
  if (!idLista) return;

  // Si se cambió de lista teniendo precios sin guardar, se pregunta antes de descartarlos.
  if (listaMostrada && idLista !== listaMostrada && hayCambiosSinGuardar()) {
    const descartar = await confirmarAccion({
      titulo: 'Precios sin guardar',
      mensaje: 'Cambiaste precios y todavía no los guardaste. Si cambiás de lista se pierden. ¿Querés descartarlos?',
      textoConfirmar: 'Sí, descartar',
      peligro: true
    });
    if (!descartar) {
      selectLista.value = listaMostrada;   // se vuelve a la lista anterior
      return;
    }
  }
  const mismaLista = idLista === listaMostrada;
  listaMostrada = idLista;
  iniciarMarcaCambios();

  const { data: categoriasTodas } = await cargarCategorias('id');
  const { data: preciosExistentes } = await supabaseAdmin.from('TB_DLISTA_PRECIOS').select('*').eq('id_lista_precio', idLista);

  // Sin la categoría Bonificación (ver esCategoriaSistema).
  const categorias = (categoriasTodas || []).filter(cat => !esCategoriaSistema(cat));
  const preciosProd = preciosExistentes.filter(x => x.id_producto !== null);

  // Se trae también la categoría de cada producto para mostrarla debajo del nombre. Se pide antes de
  // redibujar para que las dos tablas se armen juntas.
  let productos = [];
  if (preciosProd.length > 0) {
    ({ data: productos } = await supabaseAdmin
      .from('TB_BPRODUCTOS')
      .select('id, nombre, TB_BCATEGORIAS ( nombre )')
      .in('id', preciosProd.map(x => x.id_producto)));
  }

  // Foto de lo escrito sin guardar, tomada justo antes de redibujar.
  const pendientes = (mismaLista && !descartarCambios)
    ? Array.from(document.querySelectorAll('#sec-listas tr.fila-modificada input'), i => [i.id, i.value])
    : [];
  const reponerPendientes = () => pendientes.forEach(([id, valor]) => {
    const input = document.getElementById(id);
    if (!input) return;   // la fila ya no existe (por ejemplo, se eliminó la excepción)
    input.value = valor;
    input.dispatchEvent(new Event('input', { bubbles: true }));   // vuelve a marcarla en amarillo
  });

  const tbodyCat = document.getElementById('tabla-precios-categorias-body');
  tbodyCat.innerHTML = categorias.map(cat => {
    const p = preciosExistentes.find(x => x.id_categoria == cat.id && x.id_producto === null) || {};
    const un = p.precio_unidad ?? '';

    return `
      <tr>
        <td class="font-weight-bold">${esc(cat.nombre)}</td>
        <td><input type="number" step="0.01" class="form-control form-control-sm text-right" id="cat-un-${cat.id}" value="${un}" placeholder="0.00"></td>
        <td class="text-center">
          <button class="btn btn-accion btn-accion-pagar" data-action="guardar-precio-cat" data-cat="${cat.id}" data-detalle="${p.id || 'null'}">
            <i class="fas fa-save"></i> Guardar
          </button>
        </td>
      </tr>
    `;
  }).join('');

  await dibujarPreciosGrupo(idLista, categorias, preciosExistentes);

  const tbodyProd = document.getElementById('tabla-precios-productos-body');
  if (preciosProd.length === 0) {
    tbodyProd.innerHTML = `<tr><td colspan="3" class="text-center text-muted py-3">No hay precios especiales asignados.</td></tr>`;
    reponerPendientes();
    return;
  }

  tbodyProd.innerHTML = preciosProd.map(p => {
    const prod = (productos || []).find(x => x.id == p.id_producto) || { nombre: 'Producto #' + p.id_producto };
    const catNombre = prod.TB_BCATEGORIAS?.nombre;
    const un = p.precio_unidad ?? '';
    return `
      <tr>
        <td class="font-weight-bold">
          ${esc(prod.nombre)}
          ${catNombre ? `<br><small class="text-muted font-weight-normal">${esc(catNombre)}</small>` : ''}
        </td>
        <td><input type="number" step="0.01" class="form-control form-control-sm text-right" id="prod-un-${p.id}" value="${un}" placeholder="0.00"></td>
        <td class="text-center">
          <div class="acciones-fila d-flex flex-column flex-xl-row justify-content-center">
            <button class="btn btn-accion btn-accion-pagar" data-action="guardar-precio-prod" data-id="${p.id}">
              <i class="fas fa-save"></i> Guardar
            </button>
            <button class="btn btn-accion btn-accion-peligro ml-xl-2" data-action="eliminar-precio-prod" data-id="${p.id}">
              <i class="fas fa-trash-alt"></i> Eliminar
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  reponerPendientes();
}

// Panel "Precios por grupo de docena": un precio de docena por grupo en la lista elegida.
// Guarda en la fila el unitario más bajo y más alto de sus productos, para revisar el precio al guardar.
async function dibujarPreciosGrupo(idLista, categorias, precios) {
  const tbody = document.getElementById('tabla-precios-grupos-body');
  if (!tbody) return;
  const [grupos, preciosGrupo, productos] = await Promise.all([
    supabaseAdmin.from('TB_BGRUPOS_DOCENA').select('*, TB_BUNIDADES_NEGOCIO(nombre)').order('id'),
    supabaseAdmin.from('TB_DLISTA_PRECIOS_GRUPOS_DOCENA').select('*').eq('id_lista_precio', idLista),
    supabaseAdmin.from('TB_BPRODUCTOS').select('id, id_categoria, m_permite_docena')
  ]);
  if (grupos.error || preciosGrupo.error || productos.error) {
    tbody.innerHTML = '<tr><td colspan="3" class="text-center text-danger py-3">No se pudieron cargar los precios por grupo.</td></tr>';
    return;
  }
  if (!grupos.data.length) {
    tbody.innerHTML = '<tr><td colspan="3" class="text-center text-muted py-3">No hay grupos de docena.</td></tr>';
    return;
  }

  tbody.innerHTML = grupos.data.map(g => {
    const idsCategorias = categorias.filter(c => c.id_grupo_docena === g.id).map(c => c.id);
    // Precio unitario de cada producto del grupo: el propio si tiene excepción, si no el de su categoría.
    const unitarios = productos.data
      .filter(p => p.m_permite_docena && idsCategorias.includes(p.id_categoria))
      .map(p => Number((precios.find(x => x.id_producto === p.id)
        || precios.find(x => x.id_producto === null && x.id_categoria === p.id_categoria))?.precio_unidad || 0))
      .filter(n => n > 0);
    const doc = preciosGrupo.data.find(x => x.id_grupo_docena === g.id)?.precio_docena ?? '';
    const falta = doc === '' && unitarios.length > 0;
    return `
      <tr data-min="${unitarios.length ? Math.min(...unitarios) : ''}" data-max="${unitarios.length ? Math.max(...unitarios) : ''}">
        <td class="font-weight-bold">
          ${esc(g.nombre)}
          <br><small class="text-muted font-weight-normal" style="font-size: 15px">${esc(g.TB_BUNIDADES_NEGOCIO?.nombre || '')}</small>
          ${falta ? '<br><span class="badge badge-warning" style="font-size: 15px"><i class="fas fa-exclamation-triangle mr-1"></i>Sin precio: se cobra por unidad</span>' : ''}
        </td>
        <td><input type="number" step="0.01" class="form-control form-control-sm text-right" id="grp-doc-${g.id}" value="${doc}" placeholder="-" aria-label="Precio de la docena de ${esc(g.nombre)}"></td>
        <td class="text-center">
          <button type="button" class="btn btn-accion btn-accion-pagar" data-action="guardar-precio-grupo" data-grupo="${g.id}">
            <i class="fas fa-save"></i> Guardar
          </button>
        </td>
      </tr>`;
  }).join('');
}

// Aviso ANTES de guardar (no bloquea: se puede "Guardar igual") cuando el precio de la docena parece mal
// cargado. Se compara contra los unitarios de todo el grupo: contra el más caro ("menos que una unidad")
// y contra el más barato ("no genera ahorro"). La regla vive en precios.js (avisoPrecioDocena).
async function confirmarPrecioDocena(nombre, minimo, maximo, precioDocena) {
  let texto = '';
  if (avisoPrecioDocena(maximo, precioDocena) === 'menor_que_unidad') {
    texto = `${nombre}: la docena (${formatearPesos(precioDocena)}) sale menos que una sola unidad (${formatearPesos(maximo)}).`;
  } else if (avisoPrecioDocena(minimo, precioDocena) === 'sin_ahorro') {
    texto = `${nombre}: la docena (${formatearPesos(precioDocena)}) sale más que 12 unidades sueltas de ${formatearPesos(minimo)}, así que en esos gustos no hay ahorro.`;
  }
  if (!texto) return true;
  return confirmarAccion({
    titulo: 'Revisá el precio de la docena',
    aviso: texto,
    mensaje: 'El precio de la docena es lo que cuestan las 12 unidades juntas.',
    textoConfirmar: 'Guardar igual',
    textoCancelar: 'Volver a revisar'
  });
}

// Guarda (o quita, si se deja vacío) el precio de la docena de un grupo en la lista elegida.
async function guardarPrecioGrupo(boton) {
  const idLista = Number(document.getElementById('select-lista-activa').value);
  const idGrupo = Number(boton.dataset.grupo);
  const fila = boton.closest('tr');
  const nombre = fila.querySelector('td').firstChild.textContent.trim();
  const texto = fila.querySelector('input').value.trim();
  const precio = texto === '' ? null : Number(texto);

  if (precio !== null && !(precio > 0)) {
    mostrarNotificacion('El precio de la docena tiene que ser mayor que 0. Para quitarlo, dejalo vacío.', 'warning');
    return;
  }

  boton.disabled = true;   // un doble toque no abre dos ventanas
  try {
    if (precio !== null && !(await confirmarPrecioDocena(nombre, Number(fila.dataset.min), Number(fila.dataset.max), precio))) return;
    const tabla = supabaseAdmin.from('TB_DLISTA_PRECIOS_GRUPOS_DOCENA');
    const { error } = precio === null
      ? await tabla.delete().eq('id_lista_precio', idLista).eq('id_grupo_docena', idGrupo)
      : await tabla.upsert({ id_lista_precio: idLista, id_grupo_docena: idGrupo, precio_docena: precio },
                           { onConflict: 'id_lista_precio,id_grupo_docena' });   // crea o actualiza
    if (error) {
      mostrarNotificacion('Error al guardar el precio: ' + error.message, 'danger');
      return;
    }
    mostrarNotificacion(precio === null
      ? `Se quitó el precio de docena de ${nombre} en esta lista.`
      : `Precio de docena de ${nombre} guardado.`);
    fila.classList.remove('fila-modificada');
    await cargarMatrizPrecios();
  } finally {
    boton.disabled = false;
  }
}

// Guarda el precio cambiado en la fila de una excepción por producto (actualiza esa fila, no crea otra).
async function guardarPrecioExcepcion(boton) {
  const id = boton.dataset.id;
  const fila = boton.closest('tr');
  const nombre = fila.querySelector('td').firstChild.textContent.trim();
  const inputUn = fila.querySelector('input[type="number"]');
  const precio_unidad = inputUn.value.trim() === '' ? null : Number(inputUn.value);

  // En una excepción la unidad es obligatoria: para quitarla está "Eliminar".
  if (precio_unidad === null || !(precio_unidad >= 0)) {
    mostrarNotificacion('Cargá el precio de la unidad. Los precios tienen que ser números de 0 en adelante.', 'warning');
    return;
  }

  boton.disabled = true;   // antes de preguntar: un doble toque no abre dos ventanas
  try {
    const { data, error } = await supabaseAdmin.from('TB_DLISTA_PRECIOS')
      .update({ precio_unidad }).eq('id', id).select('id');
    // Sin error pero sin filas: la excepción ya no existe (se borró desde otro equipo) o no hay permiso.
    if (error || !data?.length) {
      mostrarNotificacion(error ? 'Error al guardar el precio: ' + error.message
        : 'No se guardó: actualizá la pantalla y revisá si la excepción sigue existiendo.', 'danger');
      return;
    }
    fila.classList.remove('fila-modificada');
    mostrarNotificacion(`Precio de ${nombre} guardado.`);
    await cargarMatrizPrecios();
  } finally {
    boton.disabled = false;
  }
}

export async function guardarPrecioCategoria(id_categoria, idDetalle) {
  const idLista = document.getElementById('select-lista-activa').value;
  const inputUn = document.getElementById(`cat-un-${id_categoria}`);
  const fila = inputUn.closest('tr');
  const nombreCat = fila?.querySelector('td')?.textContent.trim() || 'la categoría';
  const boton = fila?.querySelector('[data-action="guardar-precio-cat"]');

  // Campo vacío = sin precio (null). Si hay algo escrito tiene que ser un número de 0 en adelante.
  const textoUn = inputUn.value.trim();
  const precio_unidad = textoUn === '' ? null : Number(textoUn);
  const invalido = (n) => n !== null && (!Number.isFinite(n) || n < 0);
  if (invalido(precio_unidad)) {
    mostrarNotificacion('Los precios tienen que ser números de 0 en adelante.', 'warning');
    return;
  }

  const payload = {
    id_lista_precio: idLista,
    id_categoria: id_categoria,
    id_producto: null,
    precio_unidad
  };

  // El botón se bloquea mientras guarda: un doble toque no puede crear el precio dos veces.
  if (boton) boton.disabled = true;
  try {
    const res = idDetalle
      ? await supabaseAdmin.from('TB_DLISTA_PRECIOS').update(payload).eq('id', idDetalle)
      : await supabaseAdmin.from('TB_DLISTA_PRECIOS').insert([payload]);

    if (res.error) {
      mostrarNotificacion('Error al guardar el precio: ' + res.error.message, 'danger');
      return;
    }

    mostrarNotificacion(
      precio_unidad === null
        ? `Se quitó el precio de ${nombreCat} en esta lista.`
        : `Precio de ${nombreCat} guardado.`
    );
    fila?.classList.remove('fila-modificada');   // esta ya se guardó; las demás conservan lo escrito
    await cargarMatrizPrecios();
  } finally {
    if (boton) boton.disabled = false;
  }
}

export async function abrirModalPrecioEspecial() {
  const { data: prods, error } = await supabaseAdmin
    .from('TB_BPRODUCTOS')
    .select('id, nombre, orden, TB_BCATEGORIAS ( id, nombre, TB_BSECCIONES ( nombre ) )');

  if (error) {
    mostrarNotificacion('Error al cargar los productos: ' + error.message, 'danger');
    return;
  }

  // Sin la bonificación (categoría de sistema / producto 999), ordenados como el POS:
  // categoría → orden (los que no tienen, al final) → nombre.
  const lista = (prods || [])
    .filter(p => Number(p.id) !== 999 && !esCategoriaSistema(p.TB_BCATEGORIAS))
    .sort((a, b) =>
      (a.TB_BCATEGORIAS?.id ?? Infinity) - (b.TB_BCATEGORIAS?.id ?? Infinity)
      || (a.orden ?? Infinity) - (b.orden ?? Infinity)
      || a.nombre.localeCompare(b.nombre));

  // Un <optgroup> por categoría: el nombre de la categoría se ve como título del grupo.
  const grupos = [];
  lista.forEach(p => {
    const nombreCat = p.TB_BCATEGORIAS?.nombre || 'Sin categoría';
    let g = grupos.find(x => x.nombre === nombreCat);
    if (!g) { g = { nombre: nombreCat, productos: [] }; grupos.push(g); }
    g.productos.push(p);
  });

  const select = document.getElementById('modal-especial-producto');
  select.innerHTML = '<option value="">-- Seleccionar Producto --</option>' +
    grupos.map(g => `
      <optgroup label="${esc(g.nombre)}">
        ${g.productos.map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}
      </optgroup>`).join('');

  document.getElementById('form-precio-especial').reset();
  $('#modal-precio-especial').modal('show');
}

let guardandoEspecial = false;

export async function guardarPrecioEspecial(e) {
  e.preventDefault();
  if (guardandoEspecial) return;   // un doble toque no crea dos excepciones
  const idLista = document.getElementById('select-lista-activa').value;
  const select = document.getElementById('modal-especial-producto');
  const id_producto = select.value;
  const precio_unidad = parseFloat(document.getElementById('modal-especial-unidad').value);

  if (!id_producto || !(precio_unidad >= 0)) {
    mostrarNotificacion('Elegí el producto y cargá precios de 0 en adelante.', 'warning');
    return;
  }

  const boton = document.querySelector('#form-precio-especial [type="submit"]');
  guardandoEspecial = true;
  if (boton) boton.disabled = true;
  try {
    // Un producto tiene una sola excepción por lista: si ya la tiene, se edita en su fila.
    const { data: existentes, error: errorBusqueda } = await supabaseAdmin.from('TB_DLISTA_PRECIOS')
      .select('id').eq('id_lista_precio', idLista).eq('id_producto', id_producto);
    if (errorBusqueda) { mostrarNotificacion('Error: ' + errorBusqueda.message, 'danger'); return; }
    if (existentes?.length) {
      mostrarNotificacion('Ese producto ya tiene precio especial en esta lista. Cambialo en su fila y tocá Guardar.', 'warning');
      return;
    }

    const payload = { id_lista_precio: idLista, id_categoria: null, id_producto, precio_unidad };
    const { error } = await supabaseAdmin.from('TB_DLISTA_PRECIOS').insert([payload]);
    if (error) { mostrarNotificacion('Error: ' + error.message, 'danger'); return; }

    $('#modal-precio-especial').modal('hide');
    mostrarNotificacion('Precio especial guardado.');
    await cargarMatrizPrecios();
  } finally {
    guardandoEspecial = false;
    if (boton) boton.disabled = false;
  }
}

export async function eliminarPrecioEspecial(idDetalle) {
  const ok = await confirmarAccion({
    titulo: 'Eliminar precio especial',
    mensaje: '¿Eliminar precio especial? El producto volverá a tomar el precio base de su categoría.',
    textoConfirmar: 'Sí, eliminar',
    peligro: true
  });
  if (ok) {
    const { error } = await supabaseAdmin.from('TB_DLISTA_PRECIOS').delete().eq('id', idDetalle);
    if (error) {
      mostrarNotificacion('Error al eliminar: ' + error.message, 'danger');
      return;
    }
    mostrarNotificacion('Precio especial eliminado.');
    cargarMatrizPrecios();
  }
}
