# Mis Stocks

Registro de compras y ventas de acciones con cálculo FIFO, cartera, estimación de la Renta (base del ahorro) y avisos.

## Primer arranque
Arranca vacío. Para cargar tus datos: pestaña Ajustes → Restaurar copia (archivo .json). Todo se guarda en `/data/db.json`, que entra en las copias de seguridad de Home Assistant.

## Opciones
- **notify_service**: servicio de notificación para los avisos, por ejemplo `mobile_app_mi_movil` (mira el nombre en Herramientas para desarrolladores → Acciones, buscando `notify.`). Vacío = notificación persistente en HA.
- **minutos_precios**: cada cuántos minutos se actualizan los precios (Yahoo Finance, convertidos a euros; son aproximados).
- **sensores**: publica `sensor.mis_stocks_*` (valor cartera, latente, ganancia del año, base del ahorro, cuota, ahorro de la simulación).
- **avisos**: regla de los 2 meses al registrar una venta con pérdida, alertas de precio y recordatorio de minusvalías en diciembre.

## Criterios
FIFO estricto por ISIN y fecha (el mismo día, compras antes que ventas); lotes parciales prorrateados. Regla de 2 meses. Compensación de pérdidas de 4 años y hasta el 25 % de rendimientos. Escala del ahorro 19/21/23/27/30 %. Estimación de ayuda: no sustituye a la declaración.
