# Teclados en el celular: pruebas y hallazgos (07/12/2026)

Análisis de cómo se comportan los teclados del celular en la app: el teclado en
pantalla y la pistola RFID en modo teclado (HID), que escribe el chip y oprime
Enter.

## Cómo se probó

- **Inventario del código:** 150 campos de texto en `apps/web/src`, con su
  tipo, `inputMode`, `autoComplete`, `autoCapitalize`, `spellCheck`,
  `enterKeyHint` y `autoFocus`.
- **Navegador:** Edge sin ventana, emulando un celular Android:
  - 390×844, escala 2, toque y agente de Chrome Android;
  - teclas reales enviadas por el protocolo DevTools: `insertText` + Enter,
    como la pistola HID;
  - base de desarrollo, cuentas temporales de bodega y administrador, ya
    borradas. No se guardó nada en el inventario.
- **Teclado abierto:** se simuló reduciendo el alto a 500 px (teclado de
  ~340 px).
- **Límites:**
  - no se probó en un celular real ni con la pistola física;
  - el zoom de iPhone se deduce de la regla conocida de Safari (amplía los
    campos de menos de 16 px);
  - Chrome en Android, por defecto, no encoge la página con el teclado: lo
    simulado es el peor caso (como Firefox o la app instalada con otro
    ajuste). Los puntos marcados «confirmar en celular» deben verse en un
    equipo real.

## Lo que funciona bien

- **Ingreso:**
  - letra de 16 px;
  - el usuario sin mayúscula automática ni corrector;
  - `autoComplete` correcto (usuario, contraseña actual y nueva).
- **Consultar chip con la pistola HID:** chip + Enter abre el paquete. «Consultar
  otro chip» vuelve con el cursor listo.
- **Registrar con la pistola HID:**
  - **Chip serializado + Enter:** entra a la lista por guardar y el cursor
    vuelve al campo del chip, listo para el siguiente.
  - **Chip de fábrica + Enter:** salta a «Perfiles» con teclado numérico.
    Escribir la cantidad + Enter lo agrega y vuelve al chip.
- **Lectura masiva (modo teclado):** 3 lecturas seguidas con Enter. El campo se
  limpia solo y conserva el cursor.
- **Cotización:** ningún campo está dentro de un formulario, así que Enter no
  guarda nada por accidente.
- **Montos y porcentajes:** 21 campos con teclado decimal. Los nombres de usuario
  se pasan a minúsculas en el servidor.
- **Salir o recargar con paquetes sin guardar:** el navegador pide
  confirmación.

## Hallazgos

### Prioridad alta

1. **Zoom al tocar un campo en iPhone.**
   - **Qué pasa:** 97 de los 99 campos medidos en pantallas de celular tienen
     letra de menos de 16 px:
     - 15 px: la regla `.field input, .field select, .field textarea` de
       `App.css`;
     - 14 px: Usuarios y Códigos de chip.
   - **Efecto:** Safari amplía la página al tocar el campo y no la devuelve;
     hay que pellizcar para volver.
   - **Arreglo:** 16 px en celular (una regla CSS).

2. **Con el teclado abierto queda poco espacio** (confirmar en celular).
   - **Qué ocupa la pantalla:** en Registrar, la barra superior (62 px), el
     aviso amarillo «N paquetes sin guardar» (145 px, fijo arriba) y la barra
     de abajo (67 px).
   - **Qué queda:** en la simulación, ~226 px para el formulario.
   - **Qué no se ve:**
     - en Registrar, el aviso «Chip … agregado a la lista»;
     - en Lectura masiva, el contador de chips leídos queda bajo la barra de
       abajo.
   - **Arreglo:** mientras se escribe en un campo en celular, ocultar la barra
     de abajo y no fijar el aviso amarillo. También se puede mostrar la
     confirmación junto al campo del chip.

3. **Pistola HID y teclado en pantalla** (confirmar en celular).
   - **Qué pasa:** cuando Android detecta un teclado físico (la pistola en modo
     HID), por defecto **oculta el teclado en pantalla**. Para escribir los
     perfiles de un chip de fábrica no aparece el teclado.
   - **Arreglo:** en el celular, activar «Mostrar teclado virtual» (Ajustes →
     Teclado físico). Conviene decirlo en el manual.

### Prioridad media

4. **El teclado aparece solo al abrir algunas pantallas.**
   - **Dónde:** Consultar chip, Canastas de accesorios, Registrar canasta,
     comprobante de accesorios y Recepción China. Tienen `autoFocus` en el
     campo del chip.
   - **Efecto:** en el celular, al entrar se abre el teclado y tapa media
     pantalla. Con la pistola HID es útil; con el dedo o con Bluetooth, estorba.
   - **Arreglo:** enfocar solo en computador, o con un botón «Leer con la
     pistola».

5. **Ningún campo tiene `enterKeyHint`.**
   - **Efecto:** la tecla de acción del teclado no dice qué hace. Por ejemplo,
     en el ingreso, Enter en «Usuario» no pasa a «Contraseña»: muestra el
     mensaje del navegador «Rellena este campo».
   - **Arreglo:** poner «Siguiente», «Buscar», «Ir» o «Listo» según el campo.

6. **El teclado numérico del iPhone no tiene Enter.**
   - **Efecto:** después de escribir los perfiles hay que tocar «Guardar y
     continuar», que con el teclado abierto puede quedar tapado (ver 2).

7. **Leer un chip en Registrar sin haber elegido la ubicación.**
   - **Efecto:** Enter lleva hasta «Sucursal», arriba, con el mensaje genérico
     del navegador. Queda lejos del chip y no explica qué falta.
   - **Arreglo:** un mensaje propio junto al chip: «Elige primero la
     ubicación».

8. **Campos pequeños para tocar.**
   - Códigos de chip: 6 campos de 27 px de alto.
   - Usuarios: 30 selectores de rol y ubicación de 42 px.
   - Lo recomendado es al menos 44 px.

9. **Números sin teclado numérico en iPhone.**
   - **Dónde:** `DispatchView.tsx:268` y `OrderView.tsx:363` son
     `type="number"` sin `inputMode`.
   - **Efecto:** iPhone muestra el teclado completo.

10. **El modo teclado de Lectura masiva se cierra cada vez.**
    - **Efecto:** con la pistola HID hay que abrir «Modo teclado o código
      manual» y tocar el campo en cada visita.
    - **Arreglo:** recordar si quedó abierto.

## Siguiente paso sugerido

Corregir 1 y 2 (CSS, sin tocar la lógica) y probarlos en un Android y un iPhone
reales con la pistola en modo HID. Después: 4, 5 y 7.
