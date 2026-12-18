# Ficha de Play Store — Moni

Contenido para completar "Ficha de Play Store predeterminada" (Play Console → Recursos de la
tienda). Ver también `docs/ANDROID_PLAY_STORE.md` para la parte de firma/build del AAB.

## Nombre de la aplicación (máx. 30 caracteres)

```
Moni
```

## Descripción breve (máx. 80 caracteres)

```
Tu nuevo asistente financiero en tu teléfono
```

## Descripción completa (máx. 4000 caracteres)

```
Moni es tu asistente financiero personal: organizá tus gastos, ingresos y ahorros sin
plantillas complicadas ni hojas de cálculo.

• Registro rápido de gastos e ingresos, con categorización automática.
• Asistente con inteligencia artificial que entiende tus finanzas y responde en lenguaje
  simple: cuánto gastaste, en qué, y cómo vas con tus objetivos.
• Presupuestos y metas de ahorro para planificar sin esfuerzo.
• Detección de pagos recurrentes y gastos hormiga, para que no se te escapen de vista.
• Informes mensuales explicados en palabras simples, sin jerga financiera.
• Salud financiera: un estado claro de cómo estás hoy y hacia dónde vas.
• Importá y exportá tus movimientos en Excel cuando lo necesites.
• Compartí gastos con otras personas (familia, pareja, roommates) y llevá las cuentas
  claras entre todos.
• Soporte para múltiples monedas.

Moni no te complica la vida con configuraciones eternas: la idea es que en minutos tengas
tu plata bajo control, sin vueltas.

Descargá Moni y empezá a tomar mejores decisiones con tu dinero, todos los días.
```

## Categoría sugerida

```
Finanzas
```

## Datos de contacto

- Email: **hola@soymoniapp.com.ar** — la app lo lee desde `VITE_SUPPORT_EMAIL`
  (fijo en el código como valor por defecto).
- Sitio web: opcional, no hay uno fijado todavía.

## Política de privacidad y eliminación de cuenta (obligatorio, URLs públicas)

- Política de privacidad: `https://ij-moni.netlify.app/legal/privacidad`
- URL de eliminación de cuenta y datos (Seguridad de los datos): `https://ij-moni.netlify.app/legal/eliminar-cuenta`

Son rutas públicas de la propia app (sin login; fallback SPA en `netlify.toml`). Se activan al desplegar el front
actual a Netlify. Respuestas completas del formulario: `docs/PLAY_DATA_SAFETY.md`. Pendientes: `docs/PLAY_RELEASE_CHECKLIST.md`.

## Gráficos

- **Ícono 512x512**: `public/pwa-512x512.png` (ya cumple la medida exacta, listo para subir).
- **Gráfico destacado 1024x500**: `docs/store-assets/feature-graphic-1024x500.png`
  (generado con los colores y el logo de marca reales).
- **Capturas de pantalla**: `docs/store-assets/screenshots/` — una toma de `/bienvenida` y
  otra de `/legal/acerca-de`, en los tres tamaños que pide Play Console:
  - `phone-*.png` (1080x1920)
  - `tablet7-*.png` (1350x2400)
  - `tablet10-*.png` (1800x3200)

  Son capturas reales de la app corriendo en modo dev (no mockups), pero muestran pantallas
  públicas sin datos de usuario porque todavía no hay una cuenta de prueba cargada. Sirven
  para poder publicar ahora; conviene reemplazarlas por capturas del dashboard/asistente con
  datos de ejemplo una vez que la app esté en modo productivo.
