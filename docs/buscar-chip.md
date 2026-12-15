# Buscar chip (frío / caliente)

Pantalla para encontrar un paquete con la pistola Chafon (H100 / H102 / H103)
cuando no se sabe exactamente dónde está. Solo consulta: no cambia el
inventario.

## Cómo se usa

1. Abre **Buscar chip**: desde Inicio, el menú, «Consultar chip → Buscar un
   chip», o «Buscar con la pistola» en el detalle de un paquete (llega con el
   chip ya escrito).
2. Escribe o pega el código del chip y pulsa «Buscar este chip». Si el chip
   tiene paquete, se muestra qué es y dónde lo espera el sistema.
3. Conecta la pistola por Bluetooth (modo **transparente**) y pulsa
   «Iniciar búsqueda» o aprieta el gatillo.
4. Camina por el pasillo apuntando a los paquetes. La pantalla solo escucha el
   chip buscado:
   - **Sin señal**: no lo ve (si ve otros chips, lo dice);
   - **Frío → Tibio → Caliente → ¡Muy caliente!**: la barra se llena y el
     celular pita más rápido y más agudo.
5. Cuando esté caliente, detén la búsqueda, elige distancia **Corta** y
   sigue: solo lo verás muy cerca y sabrás en qué paquete está.

## Cómo funciona

- Cada lectura de la pistola trae la intensidad de señal (RSSI, en dBm).
- La pantalla toma la más fuerte de los últimos 0,7 s del chip buscado. Las
  reflexiones solo debilitan la señal, por eso se usa la más fuerte.
- La pistola envía la señal en décimas de dBm (−260 = −26 dBm).
- De −70 dBm (lejos) a −30 dBm (al lado) la barra va de 0 a 100 %. Medido
  con la H103 real: −26 dBm pegado a la antena («Corta»), −54 dBm a 2 m
  («Media», Tibio) y −69 dBm a 3 m («Larga», Frío).
- Si no lo ve en 1,5 s, vuelve a «Sin señal». La «mejor señal» queda como
  referencia.

## Límites

- El aluminio y los burros reflejan la señal: indica «más cerca / más
  lejos», no la posición exacta.
- No sirve en modo teclado (HID): en ese modo la pistola no envía el RSSI.
- Necesita Chrome en Android o computador, con HTTPS.
- La pistola también pita con cada chip que lee. Eso es del equipo; el
  pitido del celular es solo del chip buscado (se puede apagar).
- Con potencia baja («Corta») el chip responde más débil: a la misma distancia
  marca menos que en «Larga».
