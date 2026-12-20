// =============================================================================
// estadoConexion.js  ·  FRANJA «SIN CONEXIÓN» (D4)
// =============================================================================
//
// QUÉ HACE
//   Muestra una franja roja arriba mientras el equipo no tiene red, y la saca cuando vuelve
//   (con un aviso verde «Volvió la conexión.»).
//
// CÓMO LO SABE
//   El navegador dispara los eventos 'offline' y 'online' cuando el equipo pierde o recupera la red
//   (navigator.onLine). Límite: con WiFi pero sin internet el navegador sigue diciendo «online»;
//   ese caso lo cubre el aviso de «no se pudo confirmar» que ya existe al enviar (esErrorDeConexion).
//
// QUÉ NO HACE
//   No guarda pedidos para enviarlos después (no hay cola sin conexión: mueve plata y es una decisión aparte).
//   Los botones de guardar y cobrar se frenan solos con el mismo mensaje (pos.js y cobro.js usan hayConexion).
//
// CÓMO SE CONECTA: main.js (la inicia una vez, después del login), utils.js y aviso-pedidos.css (el estilo).
// =============================================================================

import { mostrarNotificacion, hayConexion } from './utils.js';

let iniciada = false;

export function iniciarEstadoConexion() {
  if (iniciada) return;   // una sola franja y un solo par de oyentes, aunque se llame dos veces
  iniciada = true;

  // role="status": los lectores de pantalla leen el cambio en voz alta.
  const franja = document.createElement('div');
  franja.id = 'franja-sin-conexion';
  franja.className = 'franja-sin-conexion';
  franja.setAttribute('role', 'status');
  franja.hidden = true;
  franja.innerHTML = '<i class="fas fa-exclamation-triangle" aria-hidden="true"></i>'
    + '<span>Sin conexión: no se puede guardar ni cobrar hasta que vuelva internet.</span>';
  document.body.appendChild(franja);

  let estabaSinConexion = false;

  const actualizar = () => {
    const sin = !hayConexion();
    franja.hidden = !sin;
    // El aviso de "volvió" solo si antes estuvo cortada (no al arrancar con red).
    if (!sin && estabaSinConexion) mostrarNotificacion('Volvió la conexión.', 'success');
    estabaSinConexion = sin;
  };

  window.addEventListener('offline', actualizar);
  window.addEventListener('online', actualizar);
  actualizar();   // por si la página se abre estando ya sin red
}
