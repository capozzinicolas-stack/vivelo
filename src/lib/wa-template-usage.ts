/**
 * Para que se usa cada plantilla de WhatsApp en Vivelo (se muestra en el
 * espejo de plantillas del admin). Si una plantilla no esta aqui, no la usa
 * ningun envio automatico.
 */
export const WA_TEMPLATE_USAGE: Record<string, string> = {
  prosp_out_vive_noname: 'Prospección · primer mensaje (set v1, o v2 si el lead no tiene calificación en Google)',
  vivelo_perfil_listo: 'Prospección · primer mensaje (set v2)',
  vivelo_early_adopter: 'Prospección · paso 2, a los 7 días sin respuesta',
  vivelo_cierre: 'Prospección · paso 3 (cierre), a los 14 días sin respuesta',
  vivelo_perfil_pendiente: 'Recordatorio · abrió su link y no reclamó el perfil (fuera de la ventana de 24 h)',
  vivelo_servicio_incompleto: 'Recordatorio · servicio sin fotos o con ajustes pedidos',
  vivelo_servicio_recibido: 'Aviso al proveedor · recibimos su servicio y está en revisión',
  vivelo_perfil_publicado: 'Aviso al proveedor · su servicio fue aprobado y ya está publicado',
  vivelo_datos_validados: 'Aviso al proveedor · datos bancarios o fiscales aprobados',
  vivelo_datos_rechazados: 'Aviso al proveedor · datos bancarios o fiscales rechazados',
  vivelo_nueva_resena: 'Aviso al proveedor · recibió una reseña',
  vivelo_proveedor_recordatorio_servicio: 'Aviso al proveedor · se registró y aún no crea su servicio',
  vivelo_proveedor_reserva_nueva: 'Aviso al proveedor · nueva reserva por aceptar (48 h)',
  vivelo_proveedor_reserva_aceptada: 'Aviso al proveedor · confirmación de que aceptó la reserva',
  vivelo_proveedor_reserva_rechazada: 'Aviso al proveedor · reserva rechazada o vencida',
  vivelo_proveedor_reserva_cancelada: 'Aviso al proveedor · el cliente canceló',
  vivelo_proveedor_servicio_completado: 'Aviso al proveedor · servicio completado',
  vivelo_evento_proveedor_manana: 'Aviso al proveedor · su evento es mañana',
  vivelo_evento_proveedor_hoy: 'Aviso al proveedor · su evento es hoy',
  vivelo_cliente_pago_autorizado: 'Aviso al cliente · tarjeta autorizada, esperando al proveedor',
  vivelo_cliente_reserva_confirmada: 'Aviso al cliente · el proveedor confirmó',
  vivelo_cliente_reserva_rechazada: 'Aviso al cliente · el proveedor rechazó o no respondió',
  vivelo_cliente_reserva_cancelada: 'Aviso al cliente · reserva cancelada y reembolso',
  vivelo_cliente_evento_manana: 'Aviso al cliente · su evento es mañana',
  vivelo_cliente_evento_hoy: 'Aviso al cliente · su evento es hoy',
  vivelo_cliente_servicio_iniciado: 'Aviso al cliente · el proveedor inició el servicio',
  vivelo_cliente_servicio_completado: 'Aviso al cliente · servicio completado',
};
