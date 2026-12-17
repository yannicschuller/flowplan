# Mapas mentales en la pizarra: especificación

Estado: **acordada, pendiente de validar el manejo con el prototipo**
([mindmap.prototype.html](../../components/whiteboard/mindmap.prototype.html)).
Código de referencia: versión 0.15.0. Los números de línea son orientativos.

Está en español porque es una mejora para una instalación propia. Antes de
proponerla al proyecto original habrá que traducirla (las demás
especificaciones de esta carpeta están en alemán).

## 1. Objetivo

Una persona sin experiencia crea un mapa de 10 temas en menos de un minuto,
sin leer ayuda. Se prioriza volcar y ordenar ideas rápido frente a presentar
o decorar.

Hoy el mapa es un conjunto de formas unidas por conectores
(`addBranch`, `components/whiteboard/whiteboard.tsx:1874`; `mindmapLayout`,
`lib/whiteboard-tools.ts:256`). No se guarda quién es el padre, ni el orden,
ni si una rama está plegada, y borrar una línea rompe el árbol.

### Fuera de la primera versión

- Convertir un tema en tarea (primero de la segunda versión).
- Vista de esquema sincronizada con el mapa.
- Imágenes y adjuntos en los temas.
- Funciones nuevas de IA (ampliar una rama, convertir un documento en mapa).
- Disposición radial, espina de pez y línea de tiempo.
- Importación de AFFiNE al nuevo tipo; XMind, FreeMind y OPML.

## 2. Vocabulario

- **Mapa**: un árbol de temas dentro de una pizarra. Puede haber varios.
- **Tema**: un nodo del mapa. **Tema central**: la raíz.
- **Rama**: un tema con todos sus descendientes.
- **Rama principal**: una rama que cuelga directamente del tema central.
- **Plegar**: ocultar los descendientes de un tema sin borrarlos.

## 3. Creación

1. "Nueva página" ofrece **Mapa mental**. Crea una pizarra normal con un mapa.
2. En una pizarra existente, el menú "+" y la barra de herramientas ofrecen
   **Mapa mental**, que lo inserta en el centro de lo visible.
3. El mapa empieza con "Tema central" seleccionado y en edición, sin ramas de
   ejemplo. Escribir sustituye el texto.
4. Una pista breve ("Tab: subtema · Enter: otro tema") desaparece al llegar a
   cuatro temas.

## 4. Manejo

### 4.1 Teclado con un tema seleccionado

| Tecla | Acción |
|---|---|
| Tab | Crea un subtema y empieza a editarlo. Si la rama estaba plegada, la despliega |
| Enter | Crea un hermano justo debajo. En el tema central crea una rama principal |
| Shift+Tab | Sube un nivel |
| Alt+flecha hacia el centro | Sube un nivel |
| Alt+flecha hacia fuera | Baja un nivel |
| Alt+↑ / Alt+↓ | Cambia el orden entre hermanos del mismo lado |
| Espacio | Pliega o despliega |
| Flechas | Van al tema vecino según lo que se ve en pantalla |
| Letra o símbolo | Edita y sustituye el texto |
| F2 o doble clic | Edita conservando el texto |
| Supr o Retroceso | Borra la rama |

En las ramas a la derecha, "hacia fuera" es →; en las de la izquierda, ←.
En el organigrama los ejes se intercambian: hacia fuera es ↓, y el orden se
cambia con Alt+← / Alt+→.

`Alt+←` es "atrás" en el navegador: se captura siempre que haya un tema
seleccionado, aunque la acción no sea posible.

Fuera de un mapa no cambia nada: Tab y Alt+Enter sobre una nota o forma suelta
siguen creando formas con conectores, y Enter sigue editando.

### 4.2 Teclado durante la edición

| Tecla | Acción |
|---|---|
| Enter | Confirma y deja el tema seleccionado |
| Shift+Enter | Salto de línea |
| Tab | Confirma y crea un subtema |
| Escape | Descarta lo escrito |

Un tema recién creado que se confirma vacío o se descarta desaparece, y la
selección vuelve al tema desde el que se creó. Durante la composición de texto
(IME, acentos) Enter y Tab pertenecen al teclado, no al mapa.

### 4.3 Cambiar de nivel

- La rama se mueve entera.
- **Subir**: pasa a ser hermana de su padre, justo debajo de él. No es posible
  en una rama principal.
- **Bajar**: pasa a ser el último subtema del hermano anterior del mismo lado,
  que se despliega si hacía falta. No es posible sin hermano anterior.
- Si no es posible, el botón aparece desactivado y la tecla no hace nada.

### 4.4 Plegar

- Cada tema con hijos muestra un control en el lado de sus ramas. Plegado,
  indica cuántos temas oculta en total.
- **Mostrar: 1 nivel / 2 niveles / todo** actúa sobre el mapa completo.
- Si la selección queda oculta, pasa al antepasado visible más cercano.
- Quien puede editar pliega para todos; quien solo ve, en su pantalla (igual
  que los marcos, `components/whiteboard/frame-collapse.tsx`).
- Un resultado de búsqueda, un enlace a un elemento o un comentario en un tema
  oculto despliega sus antepasados solo en la pantalla de quien lo abre.

### 4.5 Borrar

- Borrar una rama muestra "Rama eliminada (N temas) · Deshacer", sin diálogo.
- El menú ofrece **Eliminar solo este tema**: sus hijos ocupan su lugar.
- Borrar el tema central borra el mapa entero, con el mismo aviso.

### 4.6 Ratón

- Con un tema seleccionado hay un "+" hacia fuera (subtema) y otro debajo
  (hermano).
- Arrastrar un tema sobre otro cambia su padre; entre dos temas, su orden. Se
  muestra dónde caerá. No se puede soltar dentro de su propia rama.
- Arrastrar el tema central mueve el mapa entero.
- Los temas no se colocan a mano: la posición es siempre automática.
- La barra del mapa solo tiene lo esencial: añadir subtema, añadir tema debajo,
  niveles visibles, deshacer, rehacer y centrar.
- Toda acción de la tabla 4.1 se puede hacer sin teclado: con la barra, los
  controles del propio tema o el menú contextual (4.7).

### 4.7 Menú contextual

- Clic derecho sobre un tema lo selecciona y abre un menú: editar, añadir
  subtema o tema debajo, subir o bajar de nivel, mover arriba o abajo, plegar,
  borrar solo el tema y borrar la rama. En la fase 3 se suman emoji, enlace y
  nota.
- Cada opción muestra su atajo, para aprenderlo usándolo. Lo que no es posible
  aparece desactivado.
- Clic derecho sobre el fondo: mostrar niveles, centrar, deshacer, rehacer y
  ver atajos. Solo cuando la pizarra tiene un mapa.
- También se abre con la tecla de menú o Shift+F10, y en pantallas táctiles con
  una pulsación larga. Se recorre con las flechas y se cierra con Escape.
- Mientras se edita un texto se respeta el menú del navegador (pegar,
  corrector).
- Se reutiliza el menú de `components/block-menu.tsx`, que ya muestra atajos.

### 4.8 Ayuda de atajos

- Un botón **Atajos** en la esquina inferior derecha despliega la lista
  completa en una columna lateral, que estrecha el mapa en vez de taparlo y
  permite seguir trabajando. Ctrl+/ hace lo mismo.
- Empieza oculta. Cada persona conserva su última elección.
- En macOS muestra ⌘ y ⌥. En pantallas táctiles sin teclado no aparece.

### 4.9 Móvil

Ver, plegar, editar, añadir, borrar y cambiar de nivel con botones: al tocar un
tema aparece una barra inferior con esas acciones, porque la pulsación larga no
se descubre sola. Sin
arrastre para reordenar. Las zonas táctiles miden al menos 44 × 44 px.

## 5. Aspecto y contenido

- Disposiciones: **a ambos lados** (por defecto), **a la derecha** y
  **organigrama**. Se cambian con un clic sin perder el orden ni el lado.
- A ambos lados, una rama principal nueva va al lado con menos temas visibles
  terminales. Después conserva su lado hasta que alguien la mueva.
- Estilo automático según nivel (central, rama principal, resto) y un color
  por rama. Unos 5 temas visuales, todos legibles en claro y oscuro.
- Se puede cambiar el color de una rama entera. El formato de un tema concreto
  queda en un menú secundario.
- Cada tema admite texto, emoji, enlace (web o página) y una nota breve.

## 6. Datos

Cada tema es un elemento `shape` de la pizarra con propiedades nuevas en
`WhiteboardItem` (`lib/whiteboard-model.ts:80`):

| Propiedad | Significado |
|---|---|
| `mindMap` | Id del tema central (en él, su propio id) |
| `mindParent` | Id del padre. Ausente en el tema central |
| `mindOrder` | Número para ordenar hermanos; a igualdad, decide el id |
| `mindSide` | `left` o `right`; solo en ramas principales |
| `mindFolded` | Plegado |
| `mindLayout`, `mindTheme` | Solo en el tema central |
| `mindNote` | Nota breve |

Se reutilizan `text`, `emoji` y `link`. Las propiedades son planas, y no un
objeto, para que plegar y mover el mismo tema a la vez no se pisen.

**Líneas.** Se dibujan a partir de `mindParent`; no hay conectores guardados.
Los conectores normales desde o hacia un tema siguen siendo posibles y no
cuentan como parte del árbol.

**Posiciones.** Se guardan la posición del tema central y el tamaño de cada
tema. El resto es una función pura de esos datos, igual en todas las
pantallas. Quien edita guarda además `x`/`y` de lo que se ha movido, para el
código que lee posiciones directamente (servidor, MCP, versiones antiguas). La
pantalla nunca depende de esos valores.

**Insertar entre hermanos.** `mindOrder` toma el punto medio. Si ya no cabe un
número entre dos hermanos, se renumeran en la misma transacción.

### 6.1 Reparación

Los cambios simultáneos pueden dejar un árbol imposible. Se repara al leer,
de forma determinista, sin escribir en el documento:

- Padre inexistente o de otro mapa: el tema cuelga del tema central.
- Ciclo: el tema del ciclo con el id menor cuelga del tema central.
- Falta el tema central: cada tema sin padre válido se muestra como tema
  central de su propio mapa.

Ningún tema desaparece en silencio. La siguiente edición de ese tema guarda el
padre reparado.

### 6.2 Deshacer

Crear un tema y escribir su primer texto es un solo paso. También lo son mover
una rama, borrarla y "Mostrar N niveles". Solo se deshace lo propio.

### 6.3 Compatibilidad

Una versión antigua ignora las propiedades nuevas y muestra los temas como
formas, sin líneas y con todo desplegado. No pierde datos. Se indicará en las
notas de la versión.

## 7. Relación con lo existente

- **Mapas antiguos**: no cambian. Si la selección forma un árbol válido (una
  raíz, sin ciclos, un padre por elemento), aparece **Convertir en mapa
  mental**. Es un solo paso de deshacer.
- **Plantilla, "Crear con IA" y Mermaid/PlantUML** (`mindmap`,
  `@startmindmap`) crean el nuevo tipo. También al crear pizarras por MCP.
- **Pegar una lista** con sangrías o Markdown sobre un tema añade sus ramas.
- **Copiar y pegar** un tema copia su rama con ids nuevos. Pegada fuera de un
  mapa, crea uno nuevo.
- **Exportar**: SVG y PNG tal como se ve, con lo plegado oculto. **Copiar como
  lista Markdown** incluye siempre todos los temas.
- **Marcos, bloqueo, grupos, votos y ocultar contenido** siguen funcionando
  por elemento. Un tema bloqueado no se edita, mueve ni borra; tampoco se
  puede borrar una rama que contenga uno.

Muchos lectores tratan los conectores de forma especial (22 archivos comparan
`type === "connector"`). En la fase 1 hay que revisar al menos exportación,
minimapa, MCP, resumen con IA y búsqueda, para que las líneas y el plegado
también les lleguen.

## 8. Accesibilidad y rendimiento

- El mapa se expone como `tree` y los temas como `treeitem`, con nivel y
  estado desplegado. Los cambios de nivel y borrados se anuncian.
- El color nunca es la única señal.
- Meta: 500 temas con una respuesta inferior a 100 ms al crear, mover o
  plegar. Se mide en la fase 1, en la pizarra real.

## 9. Código

- `lib/whiteboard-mindmap.ts`: árbol, reparación, operaciones y disposición.
  Funciones puras, sin DOM ni Yjs.
- `components/whiteboard/mindmap.tsx`: dibujo, teclado y botones. Se conecta a
  `whiteboard.tsx` como un hook, igual que `useFrameFolding`.

## 10. Fases

Cada fase lleva sus pruebas y sus textos en alemán e inglés, y se prueba antes
de empezar la siguiente.

1. **Núcleo**: datos, reparación, disposición a ambos lados, teclado, botones,
   plegado, borrado, menú contextual, ayuda de atajos y acceso directo.
   *Listo cuando* se cumple el objetivo de la sección 1 y dos navegadores
   editando a la vez no pierden temas.
2. **Manejo visual**: arrastre, las otras dos disposiciones, temas visuales y
   color por rama.
   *Listo cuando* toda reorganización se puede hacer solo con el ratón.
3. **Conexiones**: conversión, plantilla, IA, Mermaid/PlantUML, MCP, pegar
   listas, Markdown, notas, enlaces y móvil.
   *Listo cuando* todas las vías de la sección 7 crean el nuevo tipo.
4. **Cierre**: demás idiomas, documentación en alemán e inglés, pruebas
   visuales y preparación para proponerlo.

Antes de la fase 1 hace falta un clon git: la carpeta actual no tiene
historial.

## 11. Riesgos

- `Alt+←` se puede capturar en Chrome, pero falta comprobar Firefox, Safari y
  la app de escritorio.
- El tamaño de un tema depende de la fuente de quien lo escribe. Por eso se
  guarda y no se recalcula al leer.
- `whiteboard.tsx` ya es muy grande; el código nuevo debe quedar fuera.

## 12. Qué tiene que decidir el prototipo

1. ¿Resulta natural Enter para confirmar y otro Enter para crear un hermano?
2. ¿Se entiende subir y bajar de nivel, también a la izquierda?
3. ¿Es mejor que una rama que sube quede justo debajo de su antiguo padre?
4. ¿Se descubre el plegado sin explicación?
5. ¿Convence que las ramas se repartan solas a ambos lados?
