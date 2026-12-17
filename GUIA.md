# Mis Lecturas: guía de instalación (versión 4)

Son 3 partes y se hacen **una sola vez**. Toma unos 20 minutos. Es más cómodo hacerlo desde una computadora, pero también se puede desde el celular con Chrome.

Archivos de la app (los 15 se suben juntos):
`index.html`, `app.js`, `config.js`, `manifest.webmanifest`, `sw.js`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `inter-latin-400-normal.woff2`, `inter-latin-500-normal.woff2`, `inter-latin-600-normal.woff2`, `inter-latin-700-normal.woff2`, `Inter-OFL.txt`, `zxing.min.js`, `zxing-LICENSE.txt`

---

## Parte 1: Publicar la app en GitHub Pages (gratis)

1. Entra a **github.com** y crea una cuenta (o inicia sesión).
2. Arriba a la derecha toca **+** y luego **New repository**.
   - Repository name: `lecturas`
   - Elige **Public**. GitHub Pages gratis lo requiere. Lo público es solo el código; **tus datos no**, porque viven en tu celular y en tu Drive.
   - Toca **Create repository**.
3. En la página del repositorio toca **uploading an existing file**, arrastra o elige los 15 archivos y toca **Commit changes**.
4. Ve a **Settings** y luego **Pages**:
   - Source: **Deploy from a branch**
   - Branch: **main**, carpeta **/ (root)** y toca **Save**.
5. Espera 1 o 2 minutos. Tu app quedará en:
   `https://TU-USUARIO.github.io/lecturas/`

---

## Parte 2: Crear el "ID de cliente" de Google

Esto le permite a la app iniciar sesión con tu Gmail y escribir en tu Drive. Los nombres de los menús pueden variar un poco.

1. Entra a **console.cloud.google.com** con tu Gmail y acepta los términos.
2. Arriba toca el selector de proyecto, luego **Proyecto nuevo**. Ponle de nombre `Mis Lecturas` y toca **Crear**. Asegúrate de que quede seleccionado.
3. **Activa las dos APIs.** Ve a ☰ **APIs y servicios** y luego **Biblioteca**:
   - Busca **Google Sheets API** y toca **Habilitar**.
   - Busca **Google Drive API** y toca **Habilitar**.
   - **No** habilites la Gmail API: la app no lee tu correo.
4. **Configura la pantalla de consentimiento.** Ve a ☰ **Google Auth Platform** (o "Pantalla de consentimiento de OAuth") y toca **Comenzar**:
   - Nombre de la app: `Mis Lecturas`. Correo de asistencia: tu Gmail.
   - Público: **Externo**.
   - Correo de contacto: tu Gmail. Acepta y toca **Crear**.
5. **Limita los permisos.** En **Acceso a datos** (Data access), toca **Agregar o quitar permisos** y marca **solo**:
   `.../auth/drive.file`, que permite ver, editar, crear y borrar solo los archivos de Drive que usas con esta app.
   No agregues `drive`, `drive.readonly`, `spreadsheets` ni ningún permiso de Gmail. Toca **Guardar**.
6. **Agrégate como usuario de prueba.** En **Público** (Audience), en "Usuarios de prueba", toca **Add users** y escribe tu Gmail.
7. **Crea el cliente.** En **Clientes**, toca **Crear cliente**:
   - Tipo de aplicación: **Aplicación web**
   - **Orígenes autorizados de JavaScript**, toca Agregar URI:
     `https://TU-USUARIO.github.io`
     (sin `/lecturas` y sin diagonal al final)
   - **URIs de redireccionamiento autorizados:** déjalo vacío, no se usa.
   - Toca **Crear**.
8. Copia el **ID de cliente**. Termina en `.apps.googleusercontent.com`.
   - El ID de cliente **no es secreto**: es un identificador público de la app. Aun así, no lo escribas en el código; pégalo dentro de la app (Parte 3).
   - Google también te mostrará un **"Secreto del cliente"** (client secret). **No lo uses ni lo copies a ningún lado**: esta app no lo necesita.
   - Tampoco necesitas crear una **clave de API** (API key).

---

## Parte 3: Instalar en tu Galaxy S25 Ultra

1. Abre **Chrome** en tu celular y entra a `https://TU-USUARIO.github.io/lecturas/`.
2. Ve a la pestaña **Cuenta**, pega el ID de cliente y toca **Guardar**.
3. Toca **Conectar con Google** y elige tu Gmail.
   - Verás un aviso de que **"Google no verificó esta app"**. Es normal, porque la app es tuya y no está publicada para otras personas. Toca **Continuar**.
   - Acepta el único permiso que pide: los archivos de Drive que crea esta app. No puede ver tu correo ni el resto de tu Drive. Si desmarcas el permiso, la app te avisará y no podrá guardar en Drive.
4. Se creará la hoja **"Registro de lectura"** en tu Drive.
5. En Chrome toca **⋮** y luego **Agregar a pantalla principal** (o **Instalar app**). Listo: queda con su ícono como cualquier app.

---

## Novedades de la versión 4

**Agregar libros con menos fricción**
- **Escanear el código de barras:** en "Agregar libro", toca **Escanear código de barras** y apunta a la contraportada (el código que empieza con 978 o 979). Si la cámara no abre o no tienes permiso, usa **Tomar foto**. La cámara se pide solo al tocar ese botón. En Android se usa el lector de Chrome; si el teléfono no tiene uno (iPhone), la app usa un lector incluido (ZXing, licencia Apache 2.0 en `zxing-LICENSE.txt`) que funciona sin internet.
- **Tu ISBN se conserva:** si escribes o escaneas un ISBN que no aparece en los catálogos, queda guardado y la app te ofrece **Buscar por título**. Si eliges otra edición, conserva tu ISBN y te recuerda revisar la página final.
- **Mensajes claros:** ISBN no válido, no encontrado, servicio que no respondió o sin conexión, cada uno con qué hacer.

**Sesiones**
- **Resumen al terminar:** tiempo leído, páginas avanzadas, progreso antes → después (el tramo en vino es lo que avanzaste) y cuánto te falta ahora. Ahí mismo puedes agregar una nota o **Corregir sesión**.
- **Cambiar de libro sin perder tiempo:** si tienes una sesión corriendo y empiezas otro libro, la app pregunta: guardar esa sesión y empezar el nuevo, seguir con la actual, o descartarla.
- **Reanudar:** si dejaste una sesión en pausa, el botón principal dice **Reanudar sesión**.
- El cálculo de las predicciones no cambió.

**Para testers**
- **Enviar comentarios** (en Cuenta y en el menú ⋯): incluye la versión, el tipo de teléfono, si está instalada y el modo claro u oscuro. Nunca tus libros ni tu correo.
- **Invitar testers** (en Cuenta, cuando ya tienes el ID de cliente): comparte un enlace que deja lista la conexión con Google en el teléfono de tu amigo.
- **Aviso "Sin conexión"** arriba, con qué espera a que vuelva internet.

**Qué necesita internet:** buscar libros y portadas, iniciar sesión con Google y sincronizar con Drive. Todo lo demás, incluido escanear el código, registrar sesiones y ver estadísticas, funciona sin conexión.

### Opcional: configurar `config.js`
Abre `config.js` en GitHub (ícono de lápiz para editar) y llena lo que quieras:
- `GOOGLE_CLIENT_ID`: tu ID de cliente (termina en `.apps.googleusercontent.com`). **No es un secreto**: es un identificador público, y lo que protege tu proyecto son los orígenes autorizados y la lista de testers. Así nadie tendrá que escribirlo. Si prefieres no editarlo, usa **Invitar testers**.
- `FEEDBACK_WHATSAPP` (solo dígitos con lada, ej. `5215512345678`) o `FEEDBACK_EMAIL`: para que los comentarios lleguen directo. Ojo: lo que pongas aquí queda visible en tu repositorio público.
- Nunca pegues el "secreto del cliente".

### Cómo actualizar a la versión 4
1. Sube **los 15 archivos** (son 2 más que en la 3.x: `zxing.min.js` y `zxing-LICENSE.txt`).
2. Confirma en `https://TU-USUARIO.github.io/lecturas/app.js` que diga `APP_VERSION = '4.0'`.
3. Cierra y abre la app dos veces. En Cuenta debe decir **Mis Lecturas 4.0**. Tus datos y Drive se conservan; no hay migración.

## Etapa de pruebas con testers (2–3 semanas)

**Mensaje para tus testers:** comparte el enlace de **Invitar testers** y pídeles que hagan este guion y te manden comentarios con el botón **Enviar comentarios**:

1. Instalar la app (Android: Chrome → ⋮ → Instalar app · iPhone: Safari → Compartir → Agregar a pantalla de inicio).
2. Agregar un libro **escaneando** el código de barras.
3. Agregar otro escribiendo el **título**.
4. Leer 5 minutos con el **teléfono bloqueado** y terminar la sesión; revisar el resumen.
5. **Corregir** esa sesión (cambiar la página final).
6. Empezar otro libro con una sesión en curso y elegir **Guardar y empezar**.
7. Conectar **Google Drive** y abrir la hoja.
8. Activar el **recordatorio** diario.
9. Probar en **modo oscuro**.

**Solo en iPhone, que confirmen explícitamente** (no lo he podido probar en un equipo real):
- [ ] Desde el ícono instalado, "Conectar con Google" abre la ventana de Google **y regresa a la app** conectada.
- [ ] El escáner abre la cámara dentro de la app instalada (si no, ¿funciona "Tomar foto"?).
- [ ] El archivo del recordatorio se abre en el Calendario de Apple y agrega el evento.
- [ ] El cronómetro sigue contando al bloquear el teléfono 5 minutos.
- [ ] Tras cerrar la app varios días, sus libros siguen ahí.

**Cómo clasificar lo que llegue:** anota cada comentario en una tabla con *problema · cuántas personas · impacto (1 detalle, 2 molesto, 3 no pude seguir) · teléfono*. Prioridad 1 = impacto 3 o reportado por 3+ personas; prioridad 2 = impacto 2; prioridad 3 = detalles. Con eso decidimos el alcance final de la siguiente versión.

**Qué dejo para después, según lo que digan los testers:** (1) vista de notas y citas por libro para compartir, la que más recomiendo porque ya capturas esos datos; (2) resumen mensual / "Tu año en lectura"; (3) metas flexibles o días de descanso, solo si las metas actuales les frustran.

## Novedades de la versión 3.1

- **Insights de tu lectura:** en Estadísticas, arriba, tarjetas deslizables con mensajes calculados con tus datos: si lees más rápido que la semana pasada, qué día lees más, cuándo terminarías tu libro actual, cuántos de los últimos 14 días leíste, cómo vas con tu meta anual y cuál es tu lectura más ágil. Solo aparecen los que tienen datos suficientes.
- **Insight del día en Hoy:** una tarjeta pequeña que cambia cada día y te lleva a los insights.
- Para actualizar desde la 3.0 basta subir `index.html`, `app.js` y `sw.js` (subir los 13 también funciona). En Cuenta debe decir **Mis Lecturas 3.1**.

## Novedades de la versión 3

- **Estilo editorial neutro:** fondo gris claro (#F4F5F7), tarjetas blancas, vino para la acción principal y la sección activa, teal apagado para el progreso. Sin texturas ni fondos cálidos. Modo oscuro en grises neutros con los mismos acentos aclarados. Todo el texto cumple contraste AA.
- **Hoy:** saludo arriba del título; tarjeta de meta diaria (minutos, porcentaje, barra, racha y lo que falta); "Continúa tu historia" con avance, páginas y tiempo restante, y el botón "Retomar lectura"; "También leyendo" con un botón para empezar cada libro.
- **Estadísticas con dos vistas:** "Metas de lectura" (meta diaria y meta anual en tarjetas separadas, racha y logro, Ajustar metas y Recordatorios, libros terminados) y "Constancia semanal" (páginas de esta semana vs. tu promedio, gráfica de lunes a domingo con tu mejor día en vino, tu mejor momento, Ver desglose diario y ritmo por libro).
- **Tipografía Inter incluida en la app:** se ve igual en cualquier teléfono y funciona sin internet; no se descarga de servicios externos (licencia libre SIL OFL, en `Inter-OFL.txt`).

### Cómo actualizar a la versión 3

1. En GitHub: **Add file → Upload files** y sube **los 13 archivos**. Son 5 más que antes: las 4 fuentes (`.woff2`) y su licencia. Deben quedar sueltos en la raíz.
2. **Commit changes**, espera 1–2 minutos y confirma en `https://TU-USUARIO.github.io/lecturas/app.js` que diga `APP_VERSION = '3.0'`.
3. Cierra la app por completo y ábrela dos veces. En **Cuenta**, abajo, debe decir **Mis Lecturas 3.0**. Tus datos y la conexión con Drive se conservan.

## Novedades de la versión 2

- **Tiempo al segundo:** el cronómetro guarda el tiempo exacto (por ejemplo 33:33) y todos los cálculos lo usan. La captura manual es en minutos y segundos. Las sesiones de la versión 1 se quedan en minutos enteros.
- **Gráficas:** tu velocidad a lo largo de cada libro, páginas por semana y comparación entre libros. Toca una barra o un punto para ver el detalle, o "Ver datos" para la tabla.
- **Metas y racha:** minutos al día, libros al año, racha actual y mejor racha (pestaña Estadísticas).
- **Notas y reseñas:** una nota opcional en cada sesión; estrellas y reseña al terminar un libro.
- **Portadas automáticas:** al agregar un libro, búscalo por título o ISBN, o escribe el ISBN directamente en su campo, y se llenan solos el título, autor, páginas, ISBN y portada. Se consulta Google Books y, si no responde o no tiene el libro, Open Library. El ISBN puede ser de 10 o 13 dígitos, con o sin guiones; la app revisa que sea válido. Revisa siempre la página final.
- **Lista "Por leer":** cada libro muestra cuánto te tomaría con tu ritmo promedio. Al darle ▶ pasa a "Leyendo".
- **Recordatorio diario:** crea un evento diario con aviso en el Calendario de tu Samsung (archivo .ics), para que te llegue aunque la app esté cerrada.
- **Hoja de Drive:** nuevas columnas (ISBN, calificación, reseña, duración h:mm:ss, segundos, nota). Se actualiza sola con la siguiente sincronización.

### Cómo actualizar de la versión 1 a la 2

1. En tu repositorio de GitHub toca **Add file** y luego **Upload files**.
2. Sube **los 8 archivos** de la app (reemplazan a los anteriores). Con el nuevo diseño cambiaron también el ícono y los colores del manifiesto.
3. Toca **Commit changes** y espera 1 o 2 minutos.
4. En el celular, cierra la app por completo (desde apps recientes) y ábrela de nuevo. En **Cuenta**, abajo, debe decir **Mis Lecturas 2.6**. Si aún ves la anterior, ciérrala y ábrela otra vez.
5. Tus libros, sesiones y la conexión con Drive se conservan. En Google Cloud no hay que cambiar nada.

## Diseño visual (versión 2.6)

- **Paleta cálida en tokens** (`index.html`, al inicio del estilo): fondo `#F6F2EA`, tarjetas `#ECE5D8`, texto `#262421`, texto secundario `#6B655C`, terracota `#B85D43` (acciones y progreso), salvia `#6E7F6B` (completados y confirmaciones), bordes `#D6CEC0`. El modo oscuro usa `#191715` / `#23201D` / `#E6DFD3`, con terracota `#D07A5E` y salvia `#93A48F` ajustadas para contraste. Cambia solo cuando el celular cambia de modo.
- **Contraste:** el texto principal y el secundario cumplen el estándar AA. Terracota y salvia se usan solo en barras, íconos, estrellas y marcadores, nunca como texto pequeño. Los botones principales usan texto grande en negrita para que el blanco sobre terracota sea legible.
- **Texturas:** un grano de papel casi imperceptible en el fondo (entre 3% y 6% de opacidad, sin imágenes externas) y una trama diagonal tenue solo en separadores de sección, portadas sin imagen y estados vacíos. Las tarjetas con texto largo, como reseñas y notas, tienen fondo liso.
- **Formas y elevación:** esquinas de 12 a 20 px. La elevación se logra con el cambio de tono entre fondo y tarjeta, más sombras cálidas muy suaves; no hay sombras negras.
- **Íconos de línea** en vez de emoji, para que todo respete la paleta.
- **Navegación al estilo iPhone:** título grande en cada pestaña, botón "+" arriba a la derecha (en Leyendo y Por leer) y "‹ Atrás" en los detalles. La barra superior y la de pestañas se vuelven translúcidas al desplazarte.
- **Estado de Drive discreto:** un pequeño ícono de nube arriba a la derecha, que solo aparece si conectaste Drive (tócalo para sincronizar). Si hay cambios pendientes o un error, aparece un punto en la nube y en la pestaña Cuenta.
- **Tonos de identidad por libro:** petróleo, naranja quemado, vino y lima. Cada libro recibe uno al agregarlo (se reparten parejo) y lo usa en su portada, su barra de progreso y sus gráficas. Terracota queda solo para acciones. Paleta validada para daltonismo en modo claro y oscuro.
- **Relieve en zigzag tono sobre tono (~5%)** solo en portadas sin imagen y estados vacíos; textos, campos y cifras siempre sobre fondo liso.
- **Estilo luminoso (2.6):** tarjetas blanco cálido con borde fino sobre fondo marfil; vino para la acción principal ("Retomar lectura"), frambuesa y petróleo en los anillos, etiquetas de color en cada tarjeta de Estadísticas. La pestaña de inicio ahora se llama **Hoy**. Arriba: tu racha, un acceso al desglose de los últimos 7 días y el menú de opciones (sincronizar, agregar libro, metas, recordatorio, cuenta); si hay cambios sin guardar en Drive aparece un punto en ese menú.
- **Inicio con bienvenida:** saludo según la hora y un anillo con tu meta de hoy; el libro que estás leyendo aparece destacado con una sola cifra grande (lo que te falta) y el botón "Seguir leyendo". Los demás libros van en filas compactas con un botón redondo para empezar.
- **Detalle sin tablas:** lo que te falta en grande, traducido a sesiones ("≈ 7 sesiones de 30 min"), y el botón principal fijo abajo, al alcance del pulgar.
- **Cronómetro:** anillo que se llena hacia tu meta del día y botones redondos grandes para pausar o terminar.
- **Estadísticas en tarjetas deslizables:** desliza entre Meta y racha, Páginas por semana, Ritmo de lectura y Libros terminados (o toca los puntos). Cada tarjeta tiene un mensaje principal y una frase calculada con tus datos (tu momento más activo, si vas más rápido que la semana pasada, tu lectura más ágil). En Páginas por semana cada barra se divide por libro, con el color de cada uno; toca una barra para ver el detalle.
- **Debajo de las tarjetas** cambia el bloque según la tarjeta: tu logro de constancia, el próximo hito de páginas del mes, tu tiempo de esta semana o tu tiempo total, con sus acciones (Editar metas, Recordatorio, Ver desglose diario, Compartir, Consejos de lectura).
- **Respuesta al toque:** barras y anillos se llenan con animación (se desactiva si tu teléfono tiene "reducir movimiento"), las tarjetas responden al tocarlas y hay una vibración breve al empezar y al guardar.
- **Textos breves:** Restante, Fin estimado, Ritmo y Leído. La explicación del cálculo está plegada en "¿Cómo se calcula?".

## Cómo se usa

- **＋ Agregar libro:** título, autor y la página donde empieza y termina el texto.
- **▶ Empezar a leer:** arranca el cronómetro. Puedes bloquear el celular y el tiempo sigue contando.
- **⏹ Terminar sesión:** escribes la página donde te quedaste y se guarda. La página inicial se llena sola.
- **＋ Sesión manual:** por si se te olvidó el cronómetro.
- Toca una sesión para corregirla o eliminarla.
- Después de cada cambio, la app actualiza tu hoja en Drive. El indicador de arriba muestra **✓ En Drive**, o **↻ Pendiente** si estabas sin internet; si está pendiente, tócalo para sincronizar.

### ¿Cómo calcula "Te faltan"?
- Al empezar un libro usa tu ritmo en **libros anteriores**.
- Cada página que lees le da más peso al **ritmo real de ese libro**. Por ejemplo, a las 50 páginas pesan igual el libro y tu historial, y a las 150 el libro ya pesa 75%.
- Las **sesiones recientes cuentan más** que las viejas: una de hace 2 semanas pesa la mitad.
- **"Terminarías"** usa cuántos minutos al día le dedicas a ese libro.

### Si cambias de celular
Instala la app en el nuevo, conecta tu misma cuenta de Google y la app recupera todo desde tu hoja de Drive.

### Para que nada se rompa
En la hoja de Drive puedes ver, filtrar y hacer gráficas, pero **no cambies los nombres de las pestañas ni de los encabezados**. La app reescribe la hoja con cada sincronización, así que las correcciones se hacen en la app.

---

## Seguridad: qué hace la app y qué no

- **Permisos:** solo `drive.file`. No lee Gmail, no ve el resto de tu Drive y no pide tu perfil.
- **Búsqueda de libros:** se hace en Google Books y Open Library sin tu cuenta ni tu token; solo se envía el título o ISBN que escribes. Las portadas solo se aceptan de esos servicios.
- **Cámara:** se pide solo al tocar "Escanear", la imagen se procesa en el teléfono (no se envía a ningún lado) y la cámara se apaga al cerrar el escáner o salir de la app.
- **Comentarios:** incluyen versión, tipo de teléfono y modo; nunca tus libros, sesiones ni correo.
- **Token de acceso:** vive solo en la memoria de la app y dura 1 hora. **Nunca** se guarda en el celular. Al cerrar la app desaparece y Google entrega uno nuevo cuando hace falta. No se usan tokens de larga duración (refresh tokens).
- **Sin secretos en el código:** no hay contraseñas, claves de API ni client secret. El ID de cliente se guarda en la app, no en los archivos de GitHub.
- **Datos que se mandan a la hoja:** solo los campos del libro (título, autor, páginas, fechas, estado y cálculos) y de cada sesión (fecha, hora, páginas y minutos). Tu correo no se escribe en la hoja.
- **Protección de la hoja:** los textos se envían como texto plano. Si un título empieza con `=`, se guarda como texto y no como fórmula.
- **Registros de error:** solo muestran un código genérico (por ejemplo `HTTP_403`). Nunca imprimen tokens, correos, títulos ni respuestas de Google.
- **Política de seguridad del navegador (CSP):** la app solo puede cargar código propio y la librería oficial de inicio de sesión de Google, y solo puede conectarse a los servidores de Google Sheets y Drive.
- **Respaldos importados:** se aceptan solo los campos conocidos, con tipos y rangos válidos; lo demás se descarta.
- **Borrar todo:** en Cuenta, "Borrar todos los datos de este celular". Para quitarle el acceso a la app desde Google: myaccount.google.com, luego Seguridad, luego "Apps de terceros con acceso a tu cuenta".
