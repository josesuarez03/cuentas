# Mes del 28 al 27 y tarjeta desglosada — Diseño

Fecha: 2026-12-28 · Estado: pendiente de aprobación de Jose

Amplía `2026-10-30-finanzas-personales-design.md` y manda sobre él donde se contradigan (5.1, 5.3, 5.6 y sección 7).
**(D)** = decidido por Jose. **(P)** = propuesta aceptada o decisión nuestra, revisable.

## 1. Intención

Jose cobra y hace cuentas el 28: ahí empieza su mes de verdad. Hoy la app va por meses naturales, así que el 28 de diciembre sigue enseñando diciembre. Además, no deja corregir ni borrar partidas, una suscripción nueva no aparece hasta el mes siguiente y la tarjeta es una línea sin explicación. Quiere abrir el mes y ver qué paga, en qué se va la tarjeta y qué está fraccionado.

### Objetivos
- El mes de la app coincide con su ciclo de cuentas.
- Toda partida del mes se puede añadir, editar y eliminar con gestos de móvil.
- Cada gasto de tarjeta se ve por separado y cuenta en el mes en que lo cobra el banco.
- Las cuentas de un mismo banco se ven juntas.

### Fuera de este bloque
- Bloques siguientes, cada uno con su diseño: 2) nómina y patrimonio, incluida la doble suma si se actualiza el saldo antes de confirmar; 3) dólares y bolívares; 4) login con contraseña; 5) asistente.
- Límite y objetivo de deuda de la tarjeta (sigue en el backlog).
- Editar o eliminar gastos de bolsa y movimientos de hucha.
- Devoluciones de la tarjeta como ingreso: se edita o elimina la compra.

### Sería un fracaso si…
- un gasto contara dos veces (en su categoría y en Tarjeta, o en dos meses);
- se borrara algo por un gesto accidental;
- las cenas y zapatillas se mezclaran con el alquiler en Recurrentes.

## 2. Restricciones

Las de `CLAUDE.md`: céntimos enteros, meses `YYYY-MM`, `Europe/Madrid`, filtro por `userId` en servidor, sin conexión solo lectura, 390 px, objetivos ≥ 44 px, foco visible, colores solo desde tokens. Sin dependencias nuevas.

## 3. Formas de construirlo

| Opción | A favor | En contra |
|---|---|---|
| **1. Lista propia de compras que genera partidas (elegida)** | Corregir una compra actualiza lo que falta sin tocar meses cerrados; permite calcular la deuda | Una tabla más |
| 2. Reutilizar las recurrentes (pago completo = 1 cuota) | La más rápida | Ensucia Recurrentes y no guarda el día de compra, necesario para el corte |
| 3. Calcular el recibo al vuelo | Sin datos duplicados | Cambiaría meses cerrados; Mes, Inicio y Patrimonio sumarían de dos sitios |

Jose dio por buena la 1 y pidió que lo recurrente y las cuotas se separen con un filtro (sección 7).

## 4. El mes va del 28 al 27 (D)

- El mes `M` va del día 28 del mes natural anterior al 27 de `M`. Enero de 2027 = 28/12/2026 – 27/01/2027.
- Afecta a todo lo que pregunta «¿qué mes es hoy?» o «¿cuándo empieza `M`?»: Mes, Inicio, cierre automático, cron, histórico de Patrimonio, Ajustes. Las claves `YYYY-MM` guardadas no cambian.
- El 28 es fijo en el código para todos los usuarios, no un ajuste. (P)
- Bajo el título del mes se lee el rango: «28 dic – 27 ene». (P)
- Las recurrentes siguen sin día: «anual en marzo» significa el mes `Marzo` de la app. (P)

### 4.1 Nómina
- Un cobro con día ≥ 28 pertenece al mes que abre: el de enero se cobra el 28/12. Con día ≤ 27 se queda en su mes natural. (P)
- La regla de festivos y fines de semana se aplica después, y **no cambia el mes al que pertenece**: si el cobro de enero se adelanta al 24/12, sigue siendo de enero. (D)
- **Cobro adelantado:** cuando llega la fecha de cobro del mes siguiente y ese mes aún no ha empezado, la app lo prepara ya (al cargar o en el cron). El aviso y «Por hacer» enlazan a ese mes para confirmar. (P)
  - El mes actual sigue siendo el que se abre por defecto y permanece abierto hasta el 28.
  - Con el mes siguiente preparado, la flecha › permite verlo.
  - Si entonces se cambia el importe de una recurrente en el mes actual, también cambia en el preparado, salvo que allí ya se haya editado.
  - En Patrimonio, los gastos de un mes preparado cuentan desde su día 28, no desde que se preparó. La nómina cuenta desde que se confirma.

### 4.2 Paso de los datos actuales
- Al desplegar se abre enero de 2027 y diciembre se cierra. Diciembre se puede reabrir para corregirlo.
- **Nóminas:** las de día ≥ 28 se guardaron con la regla antigua. Un script único las mueve al mes siguiente, de la más reciente a la más antigua: la cobrada a finales de diciembre pasa a enero, ya confirmada. Así no se confirma ni suma dos veces. (P)
  - Si el destino tiene la misma nómina pendiente, la sustituye. Si ambas están confirmadas, no toca nada y lo informa.
  - El primer mes registrado queda sin nómina.
  - En los ingresos no mensuales de día ≥ 28 también adelanta un mes la plantilla (mes de inicio y mes del cobro anual), para que la fecha real de cobro no cambie.
  - Tiene modo de prueba que solo muestra los cambios, y repetirlo no mueve nada otra vez. Lo ejecuta Jose en producción, con copia de seguridad previa.
- Los gastos ya registrados no se mueven.

## 5. Partidas del mes

### 5.1 Gestos

```
Normal                          Deslizada a la izquierda (D)
┌──────────────────────────┐    ┌──────────────────────────┐
│ Spotify         −11,99 € │    │ −11,99 € │Editar│Eliminar│
│ Mensual · BBVA           │    │          │      │        │
└──────────────────────────┘    └──────────────────────────┘
```

- Deslizar descubre «Editar» y «Eliminar»; nunca borra por sí solo. Solo hay una fila abierta a la vez. (P)
- Tocar la fila abre la hoja de edición, con «Eliminar» al final. Es la vía para ordenador, teclado y lector de pantalla. Sustituye a la edición del importe en línea. (P)
- Se usa desplazamiento nativo del navegador. El mismo gesto reemplaza los botones «Editar» de las listas de Ajustes; ahí solo se descubre «Editar», y «Eliminar» donde ya exista esa acción. En las recurrentes, «Eliminar» desactiva. (P)
- En un mes cerrado o sin conexión no hay gestos ni edición.

### 5.2 Editar
Se cambian nombre, importe, categoría y cuenta.
- **Importe de una recurrente:** como ahora, vale para este mes y lo heredan los siguientes. En cuotas de una recurrente, solo ese mes.
- **Nombre, categoría o cuenta de una recurrente:** cambian este mes y la plantilla. (P)
- **Ingreso pendiente:** se edita sin confirmarlo.
- **Préstamos:** solo se edita el importe de la salida, y mientras no esté cobrado; actualiza también el préstamo. La devolución no se edita (no hay devoluciones parciales). Hace falta enlazar partida y préstamo: los antiguos que no se puedan emparejar sin duda quedan sin edición ni eliminación. (P)
- **Cambiar la cuenta de un gasto puntual a una tarjeta** lo convierte en compra: pide la fecha y avisa si pasa a otro mes. Al revés, solo un pago completo aún no cobrado puede volver a ser gasto puntual, en el mes actual. Una compra cambia de tarjeta solo antes del primer cobro. (P)

### 5.3 Eliminar
- **Puntual:** se elimina al momento y aparece «Deshacer» unos segundos, que lo restaura con los mismos datos.
- **Recurrente:** pregunta «Solo este mes» o «También los siguientes». Lo segundo además desactiva la plantilla y conserva los meses anteriores.
- **Préstamo:** eliminar la salida elimina el préstamo; si ya está cobrado, primero hay que eliminar la devolución. Eliminar la devolución lo deja otra vez pendiente. (P)

### 5.4 Recurrente nueva
Al crearla o reactivarla entra en los meses abiertos, actual o preparado, en los que toque y no esté. Desactivarla desde Ajustes vale desde el mes siguiente. Cambia el texto de ayuda de Recurrentes.

## 6. Tarjeta

### 6.1 Cuándo cuenta una compra (D)
El banco cobra el día 5. Las compras hechas **antes** del 5 entran en ese cobro; desde el propio día 5, en el siguiente. Cuentan en el mes de la app que contiene el cobro.

| Compra | Cobro | Mes |
|---|---|---|
| 28/12 | 05/01 | Enero |
| 04/01 | 05/01 | Enero |
| 05/01 | 05/02 | Febrero |
| 10/01 | 05/02 | Febrero |

- El corte no se mueve aunque el 5 sea festivo. (P)
- Cada tarjeta guarda su día de cobro (5 por defecto, entre 1 y 27) y la cuenta que la paga. Al migrar se elige la cuenta corriente del mismo banco si hay exactamente una; si no, Ajustes pide elegirla. (P)

### 6.2 Compra
Datos: tarjeta, nombre, categoría, fecha, importe total y número de cuotas (1 = pago completo; de 2 a 120).
- Se apunta desde «Añadir al mes › Gasto» al elegir una tarjeta como cuenta. Aparecen entonces la fecha (hoy por defecto), «Pago completo» / «Fraccionar» y un texto con el resultado: «Se cobra el 5 feb · cuenta en Febrero». (P)
- La primera cuota cae en el primer cobro; las demás, una por mes. El reparto es a partes iguales, con los céntimos sobrantes en la primera. (P)
- Cada cuota es una partida del mes. Se crea en los meses que ya existen y están abiertos; el resto, al generarse cada mes.
- Si es pago completo y su mes está cerrado, no se guarda y se explica: cambiar la fecha o reabrir el mes. Si es a cuotas, las de meses cerrados se dan por pagadas. (P)

**Editar:**
- El importe de una cuota se puede cambiar (intereses): «Solo esta» o «Esta y las siguientes».
- Pasar de pago completo a cuotas, o cambiar fecha o número de cuotas, solo es posible antes del primer cobro.
- Nombre y categoría se pueden cambiar siempre y afectan a toda la compra, salvo a los meses cerrados.

**Eliminar:** quita la compra entera. Si ya hay cuotas en meses cerrados, esas se conservan y se quitan las demás, avisando antes. (P)

### 6.3 En el mes

```
Tarjeta BBVA            se cobra el 5 ene    −139,66 €
  Móvil          Cuota 2 de 3 · Otros         −89,66 €
  Cena           Pago completo · 30 dic       −50,00 €

Próximo recibo          5 feb · no resta aún  109,66 €
  Móvil          Cuota 3 de 3                  89,66 €
  Zapatillas     Cuota 1 de 3 · 10 ene         20,00 €
```

- Un grupo por tarjeta, con todas las partidas de gasto cuya cuenta sea esa tarjeta, incluidas las suscripciones. Llevan su categoría como nota y **no** aparecen en el grupo de su categoría. (P)
- «Próximo recibo» sale solo en el mes actual: todas las cuotas y pagos completos que caen en el mes siguiente, también los de compras antiguas. No incluye suscripciones. No entra en Gastos ni en el disponible. Sus filas también se deslizan.
- Una suscripción con tarjeta cuenta en el mes en que aparece, sin corte del 5, porque no tiene día. (P)
- Inicio no cambia de estructura: el recibo del mes va dentro de Gastos, y «En [mes], además» muestra el próximo recibo en una línea por tarjeta.

### 6.4 En Patrimonio
- Comprar aumenta la deuda de la tarjeta por la suma de sus cuotas en la fecha de compra.
- El día de cobro, el recibo baja de la cuenta que paga y reduce la deuda en lo mismo: el total no cambia ese día.
- Una suscripción con tarjeta suma deuda al crearse la partida y se paga en el cobro de ese mes. Si se da de alta con ese cobro ya pasado, la deuda se paga en el siguiente, aunque la partida siga contando en su mes.
- Sigue la regla actual: solo cuentan los movimientos posteriores al último saldo guardado. Una compra fechada antes de ese saldo se considera incluida en él.
- Si la tarjeta no tiene cuenta que la pague, solo se mueve la deuda.
- Las partidas de tarjeta anteriores a este cambio conservan su cálculo.

### 6.5 La «Tarjeta · Cuota 2 de 3» actual
Se conserva tal cual. Al editar una recurrente a cuotas aparece «Desglosar en compras»: se elige la tarjeta y se escriben nombre, categoría e importe de cada cuota, que deben sumar la cuota actual; lo que falte queda como «Sin desglosar». Las compras creadas mantienen el número de cuota y el total, sustituyen a la partida en los meses abiertos y desactivan la recurrente. Las cuotas pasadas se dan por pagadas y la deuda pendiente se considera ya incluida en el saldo de la tarjeta: no se suma otra vez. (P)

## 7. Ajustes › Recurrentes

Filtro «Recurrentes | Cuotas», por defecto en Recurrentes. (D: separar; P: la forma)
- **Recurrentes:** mensuales, cada 2 meses y anuales.
- **Cuotas:** compras fraccionadas y recurrentes a plazos, con «Cuota 2 de 3 · quedan 1». Las terminadas van al final.
- Los pagos completos no aparecen aquí: solo en su mes.
- El buscador actúa sobre el filtro activo.

## 8. Cuentas por banco

- En Patrimonio y Ajustes, los bancos con dos cuentas o más forman un grupo; el resto queda como ahora. Se comparan sin distinguir mayúsculas, acentos ni espacios.
- En Patrimonio, el grupo muestra la suma de saldos estimados, con la deuda de la tarjeta en negativo. Si falta el saldo de alguna, lo dice.

```
BBVA · 3 cuentas                    2.140,00 €
  BBVA ahorro · BBVA principal · Tarjeta BBVA
Revolut · 3 cuentas                   310,00 €
Trade                               4.500,00 €
```

(Cifras inventadas.) Los grupos aparecen desplegados. (P)

## 9. Teclado numérico

- «Actualizar saldo» abre el teclado numérico, también cuando el saldo es 0, y al entrar selecciona el valor para escribir encima.
- El teclado numérico del iPhone no tiene «−», así que el descubierto se marca con el interruptor «En descubierto» en vez de escribir el signo. (P)
- Se repasan los demás campos de importe para que se comporten igual.

## 10. Comprobación

- **Unitarias:** límites del mes (27/28, fin de año, febrero, cambio de hora); mes y fecha de la nómina; corte del 5; reparto de cuotas; agrupación por banco.
- **Integración:** alta de recurrente en mes abierto; editar y eliminar por tipo de partida y por usuario ajeno; mes preparado; generación de cuotas; compras con mes cerrado; patrimonio al comprar y al cobrar; script de nóminas ejecutado dos veces.
- **E2E a 390 px:** deslizar y eliminar con Deshacer; apuntar una compra fraccionada y verla en «Próximo recibo»; editar tocando la fila en escritorio.

## 11. Queda para quien lo construya

Nombres de tablas y campos, estructura de componentes, detalles del gesto, textos menores y orden de las tareas. Debe actualizar también `CLAUDE.md` (plan en curso) y el backlog.
