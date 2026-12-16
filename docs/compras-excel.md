# Compra desde Excel

Cargar una compra de muchas referencias (por ejemplo, un contenedor completo)
desde un Excel, en vez de capturar renglón por renglón. Solo el administrador
con acceso a costos (Administración → Compras y costos).

El **Excel de costos de un contenedor** (columnas PCS, PRECIO CHINA X TIRA y
SOLUALUMINIOS PUBLICO) se sube por el mismo botón y se reconoce solo: queda
como compra del contenedor, ligada a su packing list y con su precio al
público. Ver `docs/compra-contenedor.md`.

## Flujo

1. **Compras y costos → Compra desde Excel → Descargar plantilla.**
   La plantilla (`plantilla-compra.xlsx`) trae:
   - hoja **Compra**: REF, COLOR, ORIGEN (lista China/Nacional), PERFILES,
     VALOR BRUTO, PRECIO UNITARIO, DESCUENTO %, IVA % (hasta el 15/12/2026
     las dos columnas de valor decían «SIN IVA»; las plantillas viejas se
     siguen leyendo);
   - hoja **Instrucciones**;
   - hojas **Referencias** y **Colores** con los códigos activos del catálogo
     (solo perfiles; los accesorios tienen sus propias compras).
2. **Llenarla:** una fila por referencia y color, como en la factura.
   - Valor: VALOR BRUTO (total del renglón) o PRECIO UNITARIO (se multiplica
     por los perfiles).
   - **China (contenedor): el valor va CON el IVA ya incluido y sin
     descuento**; DESCUENTO % e IVA % se dejan en blanco (el IVA % se ignora).
     Costo por perfil = valor ÷ perfiles.
   - **Nacional: el valor SIN IVA**, como en la factura; descuento e IVA
     aparte.
   - DESCUENTO % en blanco = 0. IVA % y ORIGEN en blanco = el valor general
     que se elige en pantalla.
   - Los números se aceptan como se escriben en Colombia (`1.250.000`,
     `25.000,50`), con `$` o con formato de porcentaje.
   - REF y COLOR también se reconocen como en el packing list (`SLU1101`,
     `P.Black`).
3. **Subir el archivo → Revisar archivo.** No se guarda nada todavía. La
   pantalla muestra cada fila con su costo por perfil y lo que falta:
   - **Correcciones** agrupadas: una referencia o un color que no está en el
     catálogo se corrige **una sola vez para todas las filas que lo usan**,
     eligiendo entre las parecidas (primero) o todo el catálogo;
   - **Aplicar las N sugerencias**: aplica de una vez las propuestas
     (`A-009` → `A009`, IVA `0,19` → `19 %`, valor ilegible → precio
     unitario × perfiles…);
   - cada fila se puede editar o quitar; «Ver solo filas con problemas».
4. **Proveedor, número de documento y fecha**, y **Guardar borrador**. Se
   guarda con la misma ruta y validaciones de una compra manual
   (`POST /purchases`). Después se revisa y se **confirma** como siempre.

## Qué revisa

- Bloquea:
  - referencia o color que no están en el catálogo;
  - referencia de accesorios;
  - origen desconocido, o que el proveedor no vende;
  - perfiles que no son un entero mayor que 0;
  - valor vacío, ilegible o 0;
  - porcentajes fuera de 0–100;
  - descuento en una fila de China (se propone «Quitar el descuento»).
- Avisa, sin bloquear:
  - referencia o color inactivos;
  - la misma referencia y color repetidos;
  - valor bruto distinto de precio unitario × perfiles;
  - porcentaje menor que 1 sin «%» (¿0,19 era 19 %?).

## API

- `GET /purchases/import/template` → la plantilla (.xlsx).
- `POST /purchases/import` (multipart, campo `file`, máx. 5 MB) → `{ rows,
  unknownReferences, unknownColors, catalog, notices }`. No escribe en la
  base de datos.
- Ambas solo para `ADMIN` con acceso a costos (`@CostAccess`), igual que
  el resto de compras.
- Una compra admite ahora hasta **300 renglones** (antes 100), en la
  importación y en `POST/PATCH /purchases`.

## Límites

- No crea referencias ni colores nuevos: se crean primero en el catálogo.
- No asocia lotes (eso sigue en «Editar borrador» de cada renglón).
- No crea precios de venta (siguen en «Precios de venta»).
- En el celular la tabla de revisión se desplaza hacia el lado; está pensada
  para computador.
