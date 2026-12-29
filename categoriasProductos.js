// =============================================================================
// categoriasProductos.js  ·  ADMINISTRACIÓN DE LAS CATEGORÍAS DE PRODUCTOS
// =============================================================================
//
// QUÉ HACE
//   Ventana "Categorías de productos" (#modal-categorias-producto), que se abre con el botón
//   "Categorías" de la pantalla Gestión de Productos. Trabaja sobre TB_BCATEGORIAS
//   (Empanada, Canastita, Pizza simple...). Permite:
//     - crear una categoría nueva y cambiar su nombre,
//     - elegir su SECCIÓN DEL MENÚ (id_seccion): dónde se muestra al tomar el pedido, y
//     - elegir su UNIDAD DE NEGOCIO (id_unidad_negocio): cómo se suman sus ventas,
//     - elegir su GRUPO DE DOCENA (id_grupo_docena, opcional): qué categorías suman juntas para la docena,
//     - crear y renombrar secciones, unidades y grupos de docena.
//   Un grupo pertenece a una sola unidad de negocio (la base lo exige) y después de creado no se muda.
//   La base bloquea cambiar la unidad de una categoría con ventas; el grupo sí se puede cambiar.
//   NO borra categorías: tienen productos y pedidos detrás (y no tienen "activo"). Las categorías
//   internas del sistema (Bonificación, id 99 / grupo SISTEMA) no se muestran ni se tocan.
//
// CÓMO SE CONECTA
//   - Se engancha sola (delegación de eventos) con #btn-categorias-productos, #form-categoria-producto, etc.
//   - productos.js la importa y le pasa, con registrarAlCambiarCategoriasProductos, la función que
//     refresca esa pantalla. Así este archivo NO importa a productos.js (evita la dependencia circular).
//   - Al guardar actualiza el caché de categorías (state.js) que usan el select de productos y el POS.
//
// REQUIERE los scripts 81, 85 y 86. Quien escribe en estas tablas: solo el Dueño.
// =============================================================================

import { supabaseAdmin } from './config.js';
import { setCacheCategorias } from './state.js';
import { cargarCategorias } from './catalogo.js';
import { mostrarNotificacion, esc, mensajeErrorFuncion } from './utils.js';

// Todas las categorías de la última carga (incluidas las del sistema, que se necesitan para el caché).
let categorias = [];
// Secciones, unidades y grupos de docena de la última carga (los grupos traen además su unidad).
const maestros = { seccion: [], unidad: [], grupo: [] };
const TIPOS = {
  seccion: { tabla: 'TB_BSECCIONES', titulo: 'Secciones del menú', entidad: 'sección' },
  unidad:  { tabla: 'TB_BUNIDADES_NEGOCIO', titulo: 'Unidades de negocio', entidad: 'unidad de negocio' },
  grupo:   { tabla: 'TB_BGRUPOS_DOCENA', titulo: 'Grupos de docena', entidad: 'grupo de docena' }
};
// Nombres internos: no se ofrecen ni se pueden renombrar.
const esInterno = (m) => m.nombre === 'SISTEMA' || m.nombre === 'OTROS';
// Función que refresca la pantalla de Productos (la registra productos.js).
let alCambiar = null;

export function registrarAlCambiarCategoriasProductos(funcion) {
  alCambiar = funcion;
}

// Categorías internas del sistema: no se muestran ni se editan (mismo criterio que productos.js).
function esCategoriaSistema(cat) {
  if (!cat) return false;
  return Number(cat.id) === 99 || String(cat.seccion || '').trim().toUpperCase() === 'SISTEMA';
}

// Compara nombres sin tildes ni mayúsculas: "Pizza" y "pizza " son la misma.
function normalizar(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

// Secciones y unidades se guardan en mayúsculas y con un solo espacio (la base exige mayúsculas).
function normalizarNombreMaestro(texto) {
  return String(texto || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

// -----------------------------------------------------------------------------
// validarCategoria  (interna, sin pantalla: se puede probar sola)
//   Recibe: datos -> { id, nombre, idSeccion, idUnidad, idGrupo }; existentes -> categorías ya cargadas
//   Devuelve { error } o { payload: { nombre, id_seccion, id_unidad_negocio, id_grupo_docena } }
// -----------------------------------------------------------------------------
export function validarCategoria(datos, existentes) {
  const nombre = String(datos.nombre || '').trim().replace(/\s+/g, ' ');

  if (nombre.length < 2) return { error: 'El nombre es obligatorio (mínimo 2 letras).' };
  if (nombre.length > 80) return { error: 'El nombre es demasiado largo (máximo 80 letras).' };
  if (!Number(datos.idSeccion)) return { error: 'Elegí la sección del menú.' };
  if (!Number(datos.idUnidad)) return { error: 'Elegí la unidad de negocio.' };

  const repetida = (existentes || []).some(c =>
    String(c.id) !== String(datos.id || '') && normalizar(c.nombre) === normalizar(nombre));
  if (repetida) return { error: 'Ya existe una categoría con ese nombre.' };

  return { payload: {
    nombre,
    id_seccion: Number(datos.idSeccion),
    id_unidad_negocio: Number(datos.idUnidad),
    id_grupo_docena: Number(datos.idGrupo) || null   // null = sin grupo: no arma docenas
  } };
}

// Deja el formulario en modo "nueva categoría".
function prepararFormulario() {
  document.getElementById('catprod-id').value = '';
  document.getElementById('catprod-nombre').value = '';
  document.getElementById('catprod-seccion').value = '';
  document.getElementById('catprod-unidad').value = '';
  llenarSelectGrupo('');
  avisarGrupo('');
  document.getElementById('catprod-label').innerText = 'Nueva categoría';
  document.getElementById('btn-guardar-catprod').innerText = 'Agregar';
  document.getElementById('catprod-cancelar-wrap').classList.add('d-none');
}

const nombreDe = (tipo, id) => maestros[tipo].find(m => Number(m.id) === Number(id))?.nombre || '';

// Llena un desplegable conservando lo que ya estaba elegido.
function llenarSelect(tipo) {
  const sel = document.getElementById(`catprod-${tipo}`);
  const actual = sel.value;
  sel.innerHTML = '<option value="">Elegí una…</option>' + maestros[tipo].filter(m => !esInterno(m))
    .map(m => `<option value="${m.id}">${esc(m.nombre)}</option>`).join('');
  sel.value = actual;
}

// El desplegable de grupos ofrece SOLO los de la unidad de negocio elegida. Si el grupo pedido no es
// de esa unidad, queda en "Sin grupo".
function llenarSelectGrupo(elegido) {
  const sel = document.getElementById('catprod-grupo');
  const idUnidad = Number(document.getElementById('catprod-unidad').value);
  const delaUnidad = maestros.grupo.filter(g => Number(g.id_unidad_negocio) === idUnidad);
  sel.innerHTML = '<option value="">Sin grupo</option>' + delaUnidad
    .map(g => `<option value="${g.id}">${esc(g.nombre)}</option>`).join('');
  sel.value = delaUnidad.some(g => Number(g.id) === Number(elegido)) ? String(elegido) : '';
}

function avisarGrupo(texto) {
  const aviso = document.getElementById('catprod-aviso-grupo');
  aviso.textContent = texto;
  aviso.classList.toggle('d-none', !texto);
}

// Al editar, avisa si el grupo elegido es distinto del que la categoría tiene guardado.
function revisarCambioDeGrupo() {
  const id = document.getElementById('catprod-id').value;
  const cat = categorias.find(c => String(c.id) === id);
  const nuevo = Number(document.getElementById('catprod-grupo').value) || 0;
  if (!cat || nuevo === (Number(cat.id_grupo_docena) || 0)) return avisarGrupo('');
  avisarGrupo('Cambiar el grupo de docena afecta a los pedidos nuevos y a los que edites.');
}

// Lista de secciones, unidades o grupos con "Renombrar" y, abajo, el alta. `editando` = id de la fila abierta.
function dibujarMaestro(tipo, editando = null) {
  const { titulo, entidad } = TIPOS[tipo];
  const largo = tipo === 'grupo' ? 60 : 50;
  // El alta de un grupo pide además a qué unidad de negocio pertenece.
  const unidadDelGrupo = tipo !== 'grupo' ? '' : `
      <select class="form-control" data-alta-unidad aria-label="Unidad de negocio del grupo">
        <option value="">Unidad de negocio…</option>
        ${maestros.unidad.filter(u => !esInterno(u)).map(u => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('')}
      </select>`;
  const fila = (m) => Number(m.id) === Number(editando) ? `
      <div class="input-group mb-2">
        <input type="text" class="form-control" maxlength="${largo}" value="${esc(m.nombre)}" data-nombre-maestro="${tipo}" aria-label="Nuevo nombre">
        <div class="input-group-append">
          <button type="button" class="btn btn-warning" data-maestro="guardar" data-tipo="${tipo}" data-id="${m.id}"><i class="fas fa-check mr-1"></i>Guardar</button>
          <button type="button" class="btn btn-secondary" data-maestro="cancelar" data-tipo="${tipo}"><i class="fas fa-times mr-1"></i>Cancelar</button>
        </div>
      </div>` : `
      <div class="d-flex align-items-center justify-content-between mb-2">
        <span><span class="font-weight-bold">${esc(m.nombre)}</span>${tipo === 'grupo'
          ? `<span class="text-muted ml-2">(${esc(nombreDe('unidad', m.id_unidad_negocio))})</span>` : ''}</span>
        <button type="button" class="btn btn-accion btn-accion-editar" data-maestro="renombrar" data-tipo="${tipo}" data-id="${m.id}"><i class="fas fa-pen mr-1"></i>Renombrar</button>
      </div>`;

  document.getElementById(`catprod-maestro-${tipo}`).innerHTML = `
    <h6 class="font-weight-bold">${titulo}</h6>
    ${maestros[tipo].filter(m => !esInterno(m)).map(fila).join('')}
    <div class="input-group mt-2 mb-3">
      <input type="text" class="form-control" maxlength="${largo}" placeholder="${tipo === 'grupo' ? 'Nuevo' : 'Nueva'} ${entidad}" data-alta-maestro="${tipo}" aria-label="Nombre">${unidadDelGrupo}
      <div class="input-group-append">
        <button type="button" class="btn btn-outline-dark" data-maestro="agregar" data-tipo="${tipo}"><i class="fas fa-plus mr-1"></i>Agregar</button>
      </div>
    </div>`;
}

async function cargarMaestros() {
  for (const tipo of Object.keys(TIPOS)) {
    const { data, error } = await supabaseAdmin.from(TIPOS[tipo].tabla).select(tipo === 'grupo' ? 'id, nombre, id_unidad_negocio' : 'id, nombre').order('nombre');
    if (error) {
      mostrarNotificacion(mensajeErrorFuncion(error, TIPOS[tipo].entidad), 'danger');
      return;
    }
    maestros[tipo] = data || [];
    // Los grupos se cargan al final (orden de TIPOS): necesitan las unidades ya leídas.
    if (tipo === 'grupo') llenarSelectGrupo(document.getElementById('catprod-grupo').value);
    else llenarSelect(tipo);
    dibujarMaestro(tipo);
  }
}

// Alta (sin id) o cambio de nombre (con id). idUnidad solo se usa al crear un grupo de docena.
async function guardarMaestro(tipo, id, texto, boton, idUnidad) {
  const { tabla, entidad } = TIPOS[tipo];
  const esGrupo = tipo === 'grupo';
  // Secciones y unidades van en mayúsculas; los grupos se guardan como se escriben.
  const nombre = esGrupo ? String(texto || '').trim().replace(/\s+/g, ' ') : normalizarNombreMaestro(texto);
  const maximo = esGrupo ? 60 : 50;
  if (nombre.length < 2 || nombre.length > maximo) {
    mostrarNotificacion(`El nombre tiene que tener entre 2 y ${maximo} letras.`, 'warning');
    return;
  }
  if (esGrupo && !id && !Number(idUnidad)) {
    mostrarNotificacion('Elegí la unidad de negocio del grupo.', 'warning');
    return;
  }
  boton.disabled = true;
  const nuevo = esGrupo ? { nombre, id_unidad_negocio: Number(idUnidad), m_activo: true } : { nombre };
  const { error } = id
    ? await supabaseAdmin.from(tabla).update({ nombre }).eq('id', id)
    : await supabaseAdmin.from(tabla).insert([nuevo]);
  if (error) {
    boton.disabled = false;
    // 23505 = nombre repetido. En grupos no se puede repetir ni siquiera entre unidades distintas.
    mostrarNotificacion(esGrupo && error.code === '23505'
      ? 'Ya existe un grupo de docena con ese nombre.'
      : mensajeErrorFuncion(error, entidad), 'danger');
    return;
  }
  mostrarNotificacion(id ? 'Nombre cambiado.' : 'Agregado.');
  await cargarCategoriasProducto();        // los nombres se ven también en la tabla y en el caché
  if (alCambiar) await alCambiar();
}

async function cargarCategoriasProducto() {
  const tbody = document.getElementById('tabla-catprod-body');

  const { data, error } = await cargarCategorias('id');

  if (error) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-danger text-center">${esc(mensajeErrorFuncion(error, 'categoría'))}</td></tr>`;
    return false;
  }

  categorias = data || [];
  // El caché lo usan el select de productos y el POS (necesitan TODAS, incluida la del sistema).
  setCacheCategorias(categorias);
  await cargarMaestros();

  const visibles = categorias.filter(c => !esCategoriaSistema(c));
  if (visibles.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-3">Todavía no hay categorías.</td></tr>';
    return true;
  }

  tbody.innerHTML = visibles.map(c => {
    return `
      <tr>
        <td class="font-weight-bold">${esc(c.nombre)}</td>
        <td>${esc(nombreDe('seccion', c.id_seccion))}</td>
        <td>${esc(nombreDe('unidad', c.id_unidad_negocio))}</td>
        <td>${c.grupo_docena ? esc(c.grupo_docena) : '<span class="text-muted">Sin grupo</span>'}</td>
        <td class="text-center">
          <button type="button" class="btn btn-accion btn-accion-editar" title="Editar"
                  data-catprod="editar" data-id="${c.id}"><i class="fas fa-edit"></i> Editar</button>
        </td>
      </tr>`;
  }).join('');
  return true;
}

async function abrirModalCategoriasProducto() {
  prepararFormulario();
  await cargarCategoriasProducto();
  $('#modal-categorias-producto').modal('show');
}

function editarCategoriaProducto(id) {
  const cat = categorias.find(c => Number(c.id) === Number(id));
  if (!cat || esCategoriaSistema(cat)) return;
  document.getElementById('catprod-id').value = cat.id;
  document.getElementById('catprod-nombre').value = cat.nombre || '';
  document.getElementById('catprod-seccion').value = cat.id_seccion;
  document.getElementById('catprod-unidad').value = cat.id_unidad_negocio;
  llenarSelectGrupo(cat.id_grupo_docena);
  avisarGrupo('');
  document.getElementById('catprod-label').innerText = 'Editar categoría';
  document.getElementById('btn-guardar-catprod').innerText = 'Guardar';
  document.getElementById('catprod-cancelar-wrap').classList.remove('d-none');
  document.getElementById('catprod-nombre').focus();
}

async function guardarCategoriaProducto(event) {
  event.preventDefault();
  const id = document.getElementById('catprod-id').value;
  const boton = document.getElementById('btn-guardar-catprod');

  const r = validarCategoria({
    id,
    nombre: document.getElementById('catprod-nombre').value,
    idSeccion: document.getElementById('catprod-seccion').value,
    idUnidad: document.getElementById('catprod-unidad').value,
    idGrupo: document.getElementById('catprod-grupo').value
  }, categorias);
  if (r.error) {
    mostrarNotificacion(r.error, 'warning');
    return;
  }

  boton.disabled = true;   // evita un doble clic que cree la categoría dos veces
  try {
    const resultado = id
      ? await supabaseAdmin.from('TB_BCATEGORIAS').update(r.payload).eq('id', id)
      : await supabaseAdmin.from('TB_BCATEGORIAS').insert([r.payload]);

    if (resultado.error) {
      mostrarNotificacion(mensajeErrorFuncion(resultado.error, 'categoría'), 'danger');
      return;
    }

    mostrarNotificacion(id ? 'Categoría actualizada.' : 'Categoría creada.');
    prepararFormulario();
    await cargarCategoriasProducto();
    if (alCambiar) await alCambiar();   // la pantalla de Productos refleja el cambio (select y tabla)
  } finally {
    boton.disabled = false;
  }
}

// -----------------------------------------------------------------------------
// Enganche de eventos (delegación sobre document: no depende de cuándo se dibujó cada elemento)
// -----------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  if (e.target.closest('#btn-categorias-productos')) {
    abrirModalCategoriasProducto();
    return;
  }
  if (e.target.closest('#btn-cancelar-edicion-catprod')) {
    prepararFormulario();
    return;
  }
  const editar = e.target.closest('[data-catprod="editar"]');
  if (editar) editarCategoriaProducto(editar.dataset.id);

  const boton = e.target.closest('[data-maestro]');
  if (!boton) return;
  const { maestro, tipo, id } = boton.dataset;
  const lugar = document.getElementById(`catprod-maestro-${tipo}`);
  if (maestro === 'renombrar') dibujarMaestro(tipo, id);
  else if (maestro === 'cancelar') dibujarMaestro(tipo);
  else if (maestro === 'guardar') guardarMaestro(tipo, id, lugar.querySelector('[data-nombre-maestro]').value, boton);
  else guardarMaestro(tipo, null, lugar.querySelector('[data-alta-maestro]').value, boton,
    lugar.querySelector('[data-alta-unidad]')?.value);
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'catprod-grupo') revisarCambioDeGrupo();
  if (e.target.id !== 'catprod-unidad') return;
  // Cambió la unidad: se ofrecen sus grupos. Si había uno elegido y no corresponde, se avisa.
  const antes = document.getElementById('catprod-grupo').value;
  llenarSelectGrupo(antes);
  revisarCambioDeGrupo();
  if (antes && !document.getElementById('catprod-grupo').value) {
    avisarGrupo('El grupo de docena quedó en «Sin grupo» porque cambiaste la unidad de negocio.');
  }
});

document.addEventListener('submit', (e) => {
  if (e.target.id === 'form-categoria-producto') guardarCategoriaProducto(e);
});
