# Piloto operativo de 17:17 Barbería

8 de diciembre de 2026

## Cómo se usa la versión de prueba

- **Inicio** lleva a Caja, Mi semana y Consultas. Al iniciar sesión, quien pertenece a una sola barbería llega directamente a Inicio. Los reportes, las liquidaciones, las distribuciones y la configuración siguen disponibles en sus propias vistas. El menú indica que una navegación está en curso y respeta la preferencia de movimiento reducido.
- **Mi semana** abre la última semana completa de la sucursal. Expone ingresos, gastos y devoluciones, saldo del registro, medios de pago, diferencias de arqueo y cobros con tarjeta pendientes de conciliar. La revisión queda guardada con el usuario, la fecha y los totales. Si los totales cambian entre lo que vio el operador y el guardado, hay que volver a revisar. El saldo operativo y el reparto mensual se consultan en sus respectivos flujos.
- **Consultas** registra nombre, teléfono, origen, próximo contacto y las etapas Contactada, Reservó y Asistió. Las conversiones usan consultas ingresadas a partir de la fecha indicada. WhatsApp abre manualmente y los cambios de etapa requieren confirmación del operador. Una consulta abierta por teléfono se deduplica dentro de la sucursal. La asistencia se registra manualmente. La lista permite filtrar por etapa y consultar el historial de las cerradas o atendidas. Para clientes existentes, Seguimiento permite registrar el contacto en la actividad de la ficha.
- **Reservar** sigue capturando el turno en la landing. Los tres caminos de catálogo, disponibilidad y reserva tienen rutas específicas del mismo sitio que apuntan al servicio público. El respaldo ofrece coordinación por WhatsApp. Los reenvíos a la API productiva están limitados al dominio canónico público. Para probar en otro dominio, usar los destinos y orígenes del entorno aislado.

## Conectar Google Sheets

1. En Google Cloud, habilitar Google Sheets API para una cuenta de servicio destinada al CRM. Compartir la planilla con esa cuenta como **Lector**. Esteban conserva su flujo y sus permisos de edición en la planilla.
2. En el entorno de prueba del CRM, cargar por el gestor de secretos **FINANCE_GOOGLE_READER** como JSON con `client_email` y `private_key`. Configurar **FINANCE_GOOGLE_SHEETS** como JSON con una entrada `"uuid-de-organización:uuid-de-sucursal":"id-de-planilla"`. Los nombres están en `.env.example`. Las credenciales se mantienen en el servidor.
3. En el CRM, ir a **Mi semana → Traer mi planilla → Usar la planilla conectada → Analizar archivo**. El sistema toma las ocho columnas originales de **Registro Diario**. Los cálculos se generan a partir de los movimientos. La ventana actual admite hasta la fila 2000.
4. Revisar el primer lote junto a Esteban antes de confirmarlo, cotejando los movimientos ya ingresados en Caja o cargados por Excel. Elegir equivalencias solamente si aparecen conceptos ambiguos. Los siguientes lotes recuerdan las equivalencias confirmadas para esa sucursal. Repetir el análisis del mismo origen detecta sus filas ya importadas. Si cambian sus posiciones o valores, se bloquea esa importación y se muestran las filas a revisar. La actualización de un movimiento requiere la corrección contable correspondiente.
5. Comparar una semana de prueba con el original y validar cada medio. La planilla de producción debe mantenerse en modo de lectura para la cuenta de servicio. Las filas que ya existen en Caja se revisan manualmente durante el primer traspaso.

## Probar el acceso de Esteban

Usar su cuenta existente. Entrar con correo y contraseña y habilitar **Agregar llave de esta computadora** desde Seguridad de la cuenta durante una sesión ya verificada. El entorno de prueba requiere **AUTH_DEVICE_MFA=true** y WebAuthn como segundo factor habilitado en Supabase para el dominio exacto del CRM. En Edge o Chrome compatible, comprobar que Windows Hello complete el acceso, que el autenticador siga disponible y que cerrar todas las sesiones invalide el acceso anterior. La activación y confirmación de la llave la realiza Esteban en su PC.

## Prueba de aceptación antes de producción

- Abrir Agenda, Caja y Mi semana desde la PC del local. Medir desde el clic hasta que el usuario puede trabajar.
- Repetir el cálculo de una semana real con Esteban. Verificar diferencias de efectivo, tarjetas con tarifa pendiente, importes de la planilla y resultado de la revisión.
- Hacer una reserva desde una versión de prueba de la landing con datos sintéticos e impedir tráfico desde esa landing a rutas de gestión interna. Confirmar turno, profesional, servicio y referencia.
- Registrar una consulta sintética, darle seguimiento y comprobar cómo cambia el embudo. Probar acceso con dos organizaciones y dos sucursales.
- Validar en la API pública de prueba que el proxy de Vercel conserva el origen y la limitación de solicitudes. Cambiar la configuración y aplicar la migración únicamente en la publicación que se apruebe.

## Evidencia de las pruebas

- El CRM compila con Next.js 16.5.1. Se actualizó el lector de Excel a 5.12.1 y npm audit reportó cero avisos en las dependencias de producción.
- Los casos de unidad comprueban importaciones repetidas, filas editadas o borradas, fechas, permisos y los contratos de reserva. La suite de integración aplica las migraciones a PostgreSQL aislado, conserva registros previos y comprueba aislamiento, cierre semanal, tarjetas y reversión.
- En Chromium se comprobó el formulario con contraseña, el alta y uso de una llave WebAuthn virtual, el cierre en móvil y escritorio, el embudo y el importador de archivo y planilla. Las llamadas a Auth y Sheets en estas pruebas se simularon. También se verificaron Caja, Agenda, Google Calendar, distribuciones y accesibilidad con teclado y movimiento reducido.
- En la landing pasaron el build, los tests de rutas y seis recorridos en navegador. La prueba contra staging real requiere configurar su backend y quedó fuera de esta ejecución. La verificación HTTP local confirmó el redireccionamiento al login sin sesión y el control de origen en escrituras privadas.
- La skill oficial de Cloudflare quedó instalada en la revisión `c1c8a8c` con 20 archivos cotejados. Se usó como guía de revisión defensiva. Sus validadores de informes tienen controles de apertura de archivos que esta estación Windows no ofrece.

## Alcance de la entrega

Cambios preparados en worktrees locales de CRM y landing. Producción y planilla real siguen bajo control del propietario. La lectura de Sheets y la llave del equipo requieren configuración del entorno de prueba y validación en los dispositivos reales. Las consultas de WhatsApp e Instagram se cargan manualmente. El cronómetro de rendimiento de la PC del local queda para el piloto.
