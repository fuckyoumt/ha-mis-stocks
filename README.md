# Mis Stocks – complemento para Home Assistant

Registro de operaciones de bolsa con FIFO, cartera con precios (Yahoo Finance), estimación de la base del ahorro del IRPF y avisos al móvil.

## Instalación
1. En Home Assistant: Ajustes → Aplicaciones → Tienda → ⋮ → Repositorios → añadir `https://github.com/fuckyoumt/ha-mis-stocks`.
2. Instalar **Mis Stocks**, configurar `notify_service` y activar *Mostrar en la barra lateral*.
3. Cargar los datos con Ajustes → Restaurar copia.

El repositorio solo contiene el programa; los datos se guardan en `/data/db.json` dentro de Home Assistant.
