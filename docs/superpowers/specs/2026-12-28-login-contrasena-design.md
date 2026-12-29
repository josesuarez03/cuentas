# Entrar con email y contraseña — Diseño

Fecha: 2026-12-28 · Estado: aprobado por Jose el 2026-12-28

Amplía la sección 2 de `2026-10-30-finanzas-personales-design.md`. **(D)** = decidido por Jose. **(P)** = propuesta o decisión nuestra, revisable.

## 1. Intención

En la app instalada en el iPhone, Google abre otra web dentro de Kuadrix. Al cerrarla con la ✕, la sesión se pierde y hay que empezar otra vez. Jose quiere entrar sin salir de la app y que la sesión aguante.

### Objetivos
- Crear cuenta y entrar con nombre, apellido, email y contraseña, sin salir de la app.
- Es la misma cuenta y los mismos datos que con Google.
- Solo entran los emails de `ALLOWED_EMAILS`.
- La sesión dura 2 meses y se renueva con el uso.

### Fuera de este bloque
- Arreglar la ventana de Google en iPhone (se intentó y se revirtió).
- Cambiar de email, passkeys, doble factor y borrar la cuenta.

### Sería un fracaso si…
- alguien pudiera ponerle contraseña a una cuenta sin tener acceso a su correo;
- registrarse creara una cuenta vacía en lugar de usar la que ya existe con Google;
- algún paso obligara a salir de la app en el iPhone.

## 2. Formas de confirmar el email

| Opción | A favor | En contra |
|---|---|---|
| **A. Código de 6 cifras (elegida, D)** | Todo ocurre dentro de la app | Hay que mirar el correo y volver |
| B. Enlace | Un toque | En iPhone abre Safari, con otra sesión: repite el problema |
| C. Solo código, sin contraseña | Nada que recordar | Correo en cada entrada; no es lo pedido |

## 3. Pantallas

```
Entrar                     Crear cuenta               Revisa tu correo
Email                      Nombre                     Hemos enviado un código a
Contraseña      [Ver]      Apellido                   jo…@gmail.com
[Entrar]                   Email                      Código [ _ _ _ _ _ _ ]
He olvidado mi contraseña  [Continuar]                Contraseña nueva   [Ver]
── o ──                    Ya tengo cuenta            [Confirmar]
[Entrar con Google]                                   Reenviar código (en 60 s)
Crear cuenta                                          Cambiar email
Volver
```

- **La portada** es la primera pantalla: nombre, lema, la cuenta («Ingresos − Gastos…») y un botón «Iniciar sesión», que abre **Entrar** en la misma página; «Volver» regresa. Con un error de Google, un código pendiente o un aviso guardado se va directo a su paso. En Entrar, la contraseña es la vía principal y Google queda debajo. (D, cambiado por Jose el 2026-12-29; antes la primera pantalla era Entrar)
- **«Entrar con Google» se ofrece en todas partes**, también en la app instalada en iPhone o iPad. (D, cambiado por Jose el 2026-12-29; antes ahí no se mostraba)
- **He olvidado mi contraseña:** email → la misma pantalla de código y contraseña nueva → dentro. Si el email está en la lista pero aún no tiene cuenta: «Todavía no hay ninguna cuenta con este email.» y un botón «Crear cuenta» que conserva el email. No descubre nada que la lista no descubra ya. (P)
- Tras entrar se respeta el destino pendiente (`next`), por ejemplo el enlace de confirmar la nómina.
- Los campos permiten que el iPhone guarde y rellene la contraseña, y que proponga el código recibido. El código abre el teclado numérico y se puede pegar.
- **Ir a mirar el correo no hace perder el paso.** El iPhone puede recargar la app al volver, así que el paso, el email y el nombre se guardan en el dispositivo durante los 10 minutos del código. La contraseña no se guarda nunca: por eso se escribe junto al código y no antes. (P)

### Ajustes › Acceso (P)
Muestra el email y las formas de entrar que tiene la cuenta (contraseña, Google). Un botón, «Poner contraseña» o «Cambiar contraseña», envía el código al email de la cuenta. Es el camino más corto para quien ya está dentro con Google.

## 4. Reglas

### 4.1 Registro y cuentas existentes
- No se crea ni se cambia **nada** hasta que el código es correcto. Ninguna otra vía de registro con contraseña queda abierta en el servidor.
- Email nuevo de la lista: se crea la cuenta con el email ya confirmado.
- Email que ya tiene cuenta: se le añade o sustituye la contraseña y se conservan todos los datos. El nombre se actualiza con lo escrito.
- El nombre y el apellido se guardan juntos en el campo `name`, porque la app no los usa por separado. (P)
- Entrar después con Google usando el mismo email enlaza con la misma cuenta.
- Email fuera de la lista: «Este email no tiene acceso.», sin enviar ningún correo. Se comprueba al pedir el código, al confirmarlo, al entrar y, como ahora, en cada visita. El email no distingue mayúsculas ni espacios alrededor.

### 4.2 Contraseña y código (P)
- Contraseña: de 10 a 128 caracteres, sin exigir símbolos. Se guarda cifrada con el método de Better Auth.
- Código: 6 cifras, caduca a los 10 minutos, un solo uso y 3 intentos. Pedir otro anula el anterior. Se guarda cifrado, nunca en claro ni en los registros del servidor.
- **Cada código va ligado al dispositivo que lo pidió** (identificador aleatorio en una cookie que la página no puede leer). Que otra persona pida un código con tu email no anula ni gasta el tuyo.
- Envíos: reenvío a los 60 segundos; 5 códigos por hora y dispositivo, 10 por hora y dirección IP, y 10 al día por email entre todos los dispositivos no conocidos.
- Fallos al entrar: 5 en 15 minutos por email bloquean la contraseña 15 minutos **en los dispositivos no conocidos**. Un dispositivo conocido lleva su propia cuenta de fallos.
- Dispositivo conocido: aquel en el que ya se ha entrado con éxito en esa cuenta. Tiene además su propio cupo de códigos (5 por hora), así nadie que solo sepa tu email puede dejarte fuera de tu móvil.
- Los límites se guardan en la base de datos, porque en Vercel la memoria no se comparte.
- **Riesgo aceptado:** un ataque continuo podría impedir durante un día entrar con contraseña desde un dispositivo nuevo; queda Google desde el navegador. Con 30 intentos de código al día como máximo, acertar uno tras un año entero de ataque ronda el 1 %, con avisos constantes en el correo.
- Cambiar la contraseña cierra las demás sesiones de la cuenta y olvida sus dispositivos conocidos, menos el que la cambia.

### 4.3 Sesión (D)
- Caduca a los **60 días sin usar la app** y se renueva al usarla, como mucho una vez al día. No hay tope fijo.
- Se renuevan la sesión guardada y la cookie del navegador. Hay que comprobarlo: las pantallas que se generan en el servidor no pueden escribir la cookie por sí solas.
- Las sesiones abiertas hoy pasan a la duración nueva en su siguiente renovación.

### 4.4 Mensajes
| Caso | Texto |
|---|---|
| Email o contraseña incorrectos | «El email o la contraseña no son correctos.» |
| Cuenta sin contraseña | El mismo texto; debajo, siempre visible, «He olvidado mi contraseña» |
| Demasiados fallos | «Demasiados intentos. Prueba en 15 minutos o cambia la contraseña.» |
| Código incorrecto | «El código no es correcto. Te quedan 2 intentos.» |
| Código caducado o agotado | «Este código ya no vale. Pide otro.» |
| Fallo al enviar el correo | «No hemos podido enviar el código. Inténtalo de nuevo.» |
| Sin conexión | Botones desactivados y el aviso «Sin conexión» habitual |

### 4.5 Correo
Asunto: «Tu código de Kuadrix: 481902». Texto breve con el código, su caducidad y «Si no lo has pedido, ignora este correo.». Se envía con Resend, igual que los avisos.

## 5. Restricciones

- Las de `CLAUDE.md`: textos en español, 390 px, objetivos ≥ 44 px, foco visible, contraste ≥ 4.5:1 y colores solo de los tokens. El service worker nunca guarda `/api/auth`.
- Sin dependencias nuevas: Better Auth ya incluye contraseña y códigos por correo; lo que no cubra (códigos por dispositivo y límites por email) se hace con código propio.
- Se construye en la rama `login-contrasena`, desde `main`, y puede publicarse antes que el plan 5. Si ambos añaden migraciones, el segundo en llegar regenera la suya.

## 6. Comprobación

- **Integración:** registro nuevo; registro con cuenta de Google previa (mismos datos, sin duplicado); nada cambia sin código; email fuera de la lista en cada paso; código caducado, agotado, reutilizado y sustituido; límites de envío y de fallos; pedir o fallar códigos desde otro dispositivo no afecta al propio; un dispositivo conocido entra aunque otro haya agotado los intentos; cambio de contraseña que cierra otras sesiones; renovación a 60 días.
- **E2E a 390 px:** crear cuenta con código, salir, entrar con contraseña y llegar al destino pendiente; olvidar la contraseña; recargar en el paso del código y continuar.
- **Jose, en su iPhone con la app instalada:** crear contraseña, cerrar la app, abrirla y seguir dentro. También confirma que el correo llega a los dos emails.

## 7. Queda para quien lo construya

Estructura de componentes, uso concreto de Better Auth o de acciones propias, cómo se renueva la cookie, cómo leen el código las pruebas E2E y textos menores.
