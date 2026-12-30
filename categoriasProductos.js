// =============================================================================
// categoriasProductos.js  ·  ADMINISTRACIÓN DE LAS CATEGORÍAS DE PRODUCTOS
// =============================================================================
//
// QUÉ HACE
//   Pantalla "Categorías" (#sec-categorias-productos), con cuatro solapas: Categorías, Secciones del menú,
//   Unidades de negocio y Grupos de docena. Se llega desde el menú lateral o desde el botón "Categorías"
//   de Gestión de Productos. Permite:
//     - crear una categoría y editarla (ventana #modal-categorias-producto): nombre, SECCIÓN DEL MENÚ
//       (dónde se muestra al tomar el pedido), UNIDAD DE NEGOCIO (cómo se suman sus ventas) y
//       GRUPO DE DOCENA (opcional: qué categorías suman juntas para la docena),
//     - crear y renombrar secciones, unidades y grupos de docena (ventana #modal-catprod-maestro).
//   Un grupo pertenece a una sola unidad de negocio (la base lo exige) y después de creado no se muda.
//   La base bloquea cambiar la unidad de una categoría con ventas; el grupo sí se puede cambiar.
//   NO borra nada: las categorías tienen productos y pedidos detrás (y no tienen "activo"). Las categorías
//   internas del sistema (Bonificación, id 99 / grupo SISTEMA) no se muestran ni se tocan.
//
// CÓMO SE CONECTA
//   - main.js hace la navegación y llama a abrirCategoriasProducto() al entrar.
//   - El resto se engancha solo (delegación de eventos).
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
// `solapa` es el nombre usado en el HTML; los demás textos son los de botones y ventanas.
const TIPOS = {
  seccion: { tabla: 'TB_BSECCIONES', entidad: 'sección', nuevo: 'Nueva sección', renombrar: 'Renombrar sección',
             campo: 'id_seccion', largo: 50 },
  unidad:  { tabla: 'TB_BUNIDADES_NEGOCIO', entidad: 'unidad de negocio', nuevo: 'Nueva unidad de negocio',
             renombrar: 'Renombrar unidad de negocio', campo: 'id_unidad_negocio', largo: 50 },
  grupo:   { tabla: 'TB_BGRUPOS_DOCENA', entidad: 'grupo de docena', nuevo: 'Nuevo grupo de docena',
             renombrar: 'Renombrar grupo de docena', campo: 'id_grupo_docena', largo: 60 }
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
  document.getElementById('catprod-titulo').textContent = 'Nueva categoría';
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

// Tabla de secciones, unidades o grupos, con las categorías que usan cada uno.
function dibujarMaestro(tipo) {
  const { campo } = TIPOS[tipo];
  const esGrupo = tipo === 'grupo';
  const columnas = esGrupo ? 4 : 3;
  const visibles = maestros[tipo].filter(m => !esInterno(m));
  const usadoPor = (m) => {
    const nombres = categorias.filter(c => !esCategoriaSistema(c) && Number(c[campo]) === Number(m.id))
      .map(c => c.nombre);
    return nombres.length ? esc(nombres.join(', ')) : '<span class="text-muted">Ninguna</span>';
  };

  document.getElementById(`tabla-catprod-${tipo}-body`).innerHTML = visibles.length === 0
    ? `<tr><td colspan="${columnas}" class="text-center text-muted py-3">Todavía no hay nada cargado.</td></tr>`
    : visibles.map(m => `
      <tr>
        <td class="font-weight-bold">${esc(m.nombre)}</td>
        ${esGrupo ? `<td>${esc(nombreDe('unidad', m.id_unidad_negocio))}</td>` : ''}
        <td>${usadoPor(m)}</td>
        <td class="text-center">
          <button type="button" class="btn btn-accion btn-accion-editar" data-maestro="renombrar" data-tipo="${tipo}" data-id="${m.id}"><i class="fas fa-pen"></i> Renombrar</button>
        </td>
      </tr>`).join('');
}

// Devuelve false si alguna tabla no se pudo leer (ya se avisó).
async function cargarMaestros() {
  for (const tipo of Object.keys(TIPOS)) {
    const { data, error } = await supabaseAdmin.from(TIPOS[tipo].tabla).select(tipo === 'grupo' ? 'id, nombre, id_unidad_negocio' : 'id, nombre').order('nombre');
    if (error) {
      mostrarNotificacion(mensajeErrorFuncion(error, TIPOS[tipo].entidad), 'danger');
      return false;
    }
    maestros[tipo] = data || [];
    // Los grupos se cargan al final (orden de TIPOS): necesitan las unidades ya leídas.
    if (tipo === 'grupo') llenarSelectGrupo(document.getElementById('catprod-grupo').value);
    else llenarSelect(tipo);
    dibujarMaestro(tipo);
  }
  return true;
}

// Abre la ventana chica de alta (id = null) o de cambio de nombre.
function abrirModalMaestro(tipo, id = null) {
  const actual = id ? maestros[tipo].find(m => Number(m.id) === Number(id)) : null;
  if (id && !actual) return;
  const { nuevo, renombrar, largo } = TIPOS[tipo];

  document.getElementById('maestro-tipo').value = tipo;
  document.getElementById('maestro-id').value = id || '';
  document.getElementById('maestro-titulo').textContent = actual ? renombrar : nuevo;
  const nombre = document.getElementById('maestro-nombre');
  nombre.maxLength = largo;
  nombre.value = actual?.nombre || '';

  // La unidad solo se elige al CREAR un grupo (después no se puede mudar).
  const pideUnidad = tipo === 'grupo' && !actual;
  document.getElementById('maestro-unidad-wrap').classList.toggle('d-none', !pideUnidad);
  const unidad = document.getElementById('maestro-unidad');
  unidad.required = pideUnidad;
  unidad.innerHTML = '<option value="">Elegí una…</option>' + maestros.unidad.filter(u => !esInterno(u))
    .map(u => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('');

  $('#modal-catprod-maestro').one('shown.bs.modal', () => nombre.focus()).modal('show');
}

// Alta (sin id) o cambio de nombre (con id). idUnidad solo se usa al crear un grupo de docena.
async function guardarMaestro(tipo, id, texto, boton, idUnidad) {
  const { tabla, entidad, largo: maximo } = TIPOS[tipo];
  const esGrupo = tipo === 'grupo';
  // Secciones y unidades van en mayúsculas; los grupos se guardan como se escriben.
  const nombre = esGrupo ? String(texto || '').trim().replace(/\s+/g, ' ') : normalizarNombreMaestro(texto);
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
  boton.disabled = false;
  if (error) {
    // 23505 = nombre repetido. En grupos no se puede repetir ni siquiera entre unidades distintas.
    mostrarNotificacion(error.code === '23505'
      ? `Ese nombre ya existe: elegí otro para ${tipo === 'grupo' ? 'el grupo de docena' : 'la ' + entidad}.`
      : mensajeErrorFuncion(error, entidad), 'danger');
    return;   // la ventana queda abierta para corregir
  }
  $('#modal-catprod-maestro').modal('hide');
  mostrarNotificacion(id ? 'Nombre cambiado.' : 'Agregado.');
  await cargarCategoriasProducto();        // los nombres se ven también en la tabla y en el caché
  if (alCambiar) await alCambiar();
}

// Tabla de categorías, filtrada por lo escrito en el buscador (no consulta la base).
function dibujarCategorias() {
  const tbody = document.getElementById('tabla-catprod-body');
  const buscado = normalizar(document.getElementById('catprod-buscar').value);
  const propias = categorias.filter(c => !esCategoriaSistema(c));
  const visibles = propias.filter(c => normalizar(c.nombre).includes(buscado));

  if (visibles.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-3">${propias.length
      ? 'No hay categorías con ese nombre.' : 'Todavía no hay categorías.'}</td></tr>`;
    return;
  }

  tbody.innerHTML = visibles.map(c => `
      <tr>
        <td class="font-weight-bold">${esc(c.nombre)}</td>
        <td>${esc(nombreDe('seccion', c.id_seccion))}</td>
        <td>${esc(nombreDe('unidad', c.id_unidad_negocio))}</td>
        <td>${c.grupo_docena ? esc(c.grupo_docena) : '<span class="text-muted">Sin grupo</span>'}</td>
        <td class="text-center">
          <button type="button" class="btn btn-accion btn-accion-editar" title="Editar"
                  data-catprod="editar" data-id="${c.id}"><i class="fas fa-edit"></i> Editar</button>
        </td>
      </tr>`).join('');
}

// Mensaje de "cargando" o de error en las cuatro tablas.
function mensajeEnTablas(html) {
  [['tabla-catprod-body', 5], ['tabla-catprod-seccion-body', 3], ['tabla-catprod-unidad-body', 3], ['tabla-catprod-grupo-body', 4]]
    .forEach(([id, columnas]) => {
      document.getElementById(id).innerHTML = `<tr><td colspan="${columnas}" class="text-center py-3">${html}</td></tr>`;
    });
}

async function cargarCategoriasProducto() {
  const { data, error } = await cargarCategorias('id');

  if (error) {
    mensajeEnTablas(`<span class="text-danger">${esc(mensajeErrorFuncion(error, 'categoría'))}</span>`);
    return;
  }

  categorias = data || [];
  // El caché lo usan el select de productos y el POS (necesitan TODAS, incluida la del sistema).
  setCacheCategorias(categorias);
  if (!(await cargarMaestros())) {
    mensajeEnTablas('<span class="text-danger">No se pudieron cargar los datos. Volvé a entrar a la pantalla.</span>');
    return;
  }
  dibujarCategorias();
}

function mostrarSolapa(solapa) {
  document.querySelectorAll('[data-catprod-solapa]').forEach(a => {
    const activa = a.dataset.catprodSolapa === solapa;
    a.classList.toggle('active', activa);
    a.setAttribute('aria-selected', String(activa));
  });
  document.querySelectorAll('[data-catprod-panel]').forEach(p =>
    p.classList.toggle('d-none', p.dataset.catprodPanel !== solapa));
}

// La llama main.js cada vez que se entra a la pantalla (por el menú o desde Productos).
export async function abrirCategoriasProducto() {
  mostrarSolapa('categorias');
  document.getElementById('catprod-buscar').value = '';
  mensajeEnTablas('Cargando...');
  await cargarCategoriasProducto();
}

function abrirModalCategoria() {
  $('#modal-categorias-producto')
    .one('shown.bs.modal', () => document.getElementById('catprod-nombre').focus())
    .modal('show');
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
  document.getElementById('catprod-titulo').textContent = 'Editar categoría';
  abrirModalCategoria();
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
    $('#modal-categorias-producto').modal('hide');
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
  const solapa = e.target.closest('[data-catprod-solapa]');
  if (solapa) {
    e.preventDefault();
    mostrarSolapa(solapa.dataset.catprodSolapa);
    return;
  }
  if (e.target.closest('#btn-nueva-catprod')) {
    prepararFormulario();
    abrirModalCategoria();
    return;
  }
  const editar = e.target.closest('[data-catprod="editar"]');
  if (editar) {
    editarCategoriaProducto(editar.dataset.id);
    return;
  }
  const boton = e.target.closest('[data-maestro]');
  if (!boton) return;
  const { maestro, tipo, id } = boton.dataset;
  abrirModalMaestro(tipo, maestro === 'renombrar' ? id : null);
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'catprod-buscar') dibujarCategorias();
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
  if (e.target.id === 'form-catprod-maestro') {
    e.preventDefault();
    guardarMaestro(
      document.getElementById('maestro-tipo').value,
      document.getElementById('maestro-id').value || null,
      document.getElementById('maestro-nombre').value,
      document.getElementById('btn-guardar-maestro'),
      document.getElementById('maestro-unidad').value
    );
  }
});
