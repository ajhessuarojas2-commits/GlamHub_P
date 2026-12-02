# Glam Hub

Interfaz React + JavaScript + Vite conectada a la base MySQL mediante una API local en PHP. La aplicación vive en `frontend/`; los comandos de esta guía se ejecutan desde la raíz del repositorio.

## Ejecutar en XAMPP

1. Inicia **Apache** y **MySQL** desde el panel de XAMPP.
2. Confirma que la base `glamhub` y sus tablas estén disponibles. La conexión predeterminada usa `localhost:3307`, usuario `root` y contraseña vacía, igual que `conexion.php` del proyecto original.
3. Desde la raíz del repositorio ejecuta:

   ```bash
   npm install
   npm run dev
   ```

4. Abre la URL que muestra Vite. El proxy envía `/api.php` a `http://localhost/GlamHub/frontend/public/api.php`.

Si cambiaste el nombre de la carpeta del proyecto en XAMPP, actualiza el destino del proxy en `frontend/vite.config.js`. Puedes configurar la base mediante `GLAMHUB_DB_HOST`, `GLAMHUB_DB_PORT`, `GLAMHUB_DB_NAME`, `GLAMHUB_DB_USER` y `GLAMHUB_DB_PASSWORD`.

Para producción, `npm run build` genera `dist/`; copia o publica esa carpeta bajo Apache. Los archivos PHP de `frontend/public/` se incluyen en el build. No expongas `frontend/public/` en un servidor estático que no ejecute PHP.

## Datos y acceso

- Los usuarios, roles, servicios, citas y movimientos se leen de MySQL; los cambios se escriben en la misma base.
- El perfil carga los datos de la sesión del servidor, y sus controles de acceso los verifica PHP.
- El carrito se conserva localmente en el navegador; los pedidos se validan y registran en el servidor.
- Inicia sesión con las cuentas existentes de la base. El SQL incluido en el ZIP contiene contraseñas de demostración en texto plano; PHP las convierte en hash la primera vez que se usan.
- Para importar el SQL original por primera vez, revisa su contenido antes de ejecutarlo: comienza eliminando y recreando la base de datos.

## Validar

```bash
npm run lint
npm run build
```
