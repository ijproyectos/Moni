# Logos de servicios (Suscripciones)

Se usan solo para identificar el servicio que la persona contrató dentro de Moni (uso nominativo). Las marcas
y logos pertenecen a sus dueños; Moni no tiene relación con ellos ni uso comercial de las marcas. Los archivos
están guardados localmente (sin enlaces externos). Si algún titular pide retirar un logo, se borra el archivo y
la app muestra un ícono genérico: el catálogo no depende de ninguno.

| Archivo | Fuente | Licencia de la fuente |
| --- | --- | --- |
| claude, gemini, perplexity, cursor, copilot, elevenlabs, suno, netflix, hbomax, spotify, youtube, appletv, crunchyroll, icloud, dropbox, notion, nordvpn, playstation, uber | [Simple Icons](https://simpleicons.org) 16.36 (`simple-icons`), color de marca aplicado al trazo | CC0-1.0 (las marcas siguen siendo de sus dueños) |
| chatgpt (OpenAI), midjourney, runway | [Lobe Icons](https://github.com/lobehub/lobe-icons) (`@lobehub/icons-static-svg`) | MIT |
| canva | [CoreUI brand icons](https://icons.coreui.io) vía `@iconify-json/cib`, color de marca | CC0-1.0 |
| adobe | colección `logos` de Iconify (`@iconify-json/logos`) | CC0-1.0 |
| microsoft365, primevideo, xbox (Game Pass), nintendo (Switch Online), rappi, googleone, onedrive, disneyplus | [Wikimedia Commons](https://commons.wikimedia.org) (SVG) | Dominio público (figuran como «marca registrada») |

Sin logo adecuado, se muestra un ícono genérico: Smart Fit, Megatlon, SportClub y otros gimnasios, VPN genérica y
servicios personalizados.

## Logos de bancos, billeteras y tarjetas (Medios de pago · "Agregar rápido")

Catálogo en `src/features/accounts/domain/bankCatalog.ts`. El dueño del producto aceptó el riesgo de marca y
publicará una política de uso y privacidad en la próxima versión. Mismo criterio que arriba: archivos locales,
uso nominativo, sin enlaces externos.

| Archivo | Fuente | Versión | Licencia de la fuente |
| --- | --- | --- | --- |
| `mercadopago`, `visa`, `mastercard`, `americanexpress`, `hsbc` | [Simple Icons](https://simpleicons.org), descargados de `https://cdn.jsdelivr.net/npm/simple-icons@16.36.0/icons/<slug>.svg`, con el color de marca (hex de `data/simple-icons.json`) aplicado al trazo y sin el `<title>` | `simple-icons@16.36.0` | CC0-1.0 (las marcas siguen siendo de sus dueños) |

### Logos oficiales tomados de los sitios de cada entidad (recuperados el 2026-12-02)

Fuentes en orden de preferencia: nivel 1 = kit de marca o prensa de la entidad; nivel 2 = archivo de logo o ícono
que sirve el sitio oficial de la entidad; nivel 3 = Simple Icons (solo si existe). Ninguno es nivel 1 ni 3: los
kits de marca no eran accesibles (Ualá publica el suyo en una carpeta de Google Drive que requiere sesión) y
Simple Icons 16.36.0 no tiene estas marcas. Los dominios se confirmaron por el certificado TLS (organización
de la entidad: Banco Provincia, BBVA Argentina, Galicia, ICBC, Santander) o, en las fintech con certificado DV,
porque es la web que la propia entidad declara como sitio oficial en su ficha de App Store. No se dibujó,
redibujó ni recoloreó nada. Los únicos cambios son: quitar metadatos del PNG, convertir ICO o WebP a PNG sin
pérdida, y recortar (ver cada fila). Si algún titular lo pide, se borra el archivo y se vuelve al avatar con
iniciales.

| Archivo | Entidad (id) | Página de origen | Archivo original | Formato y tamaño | Nivel | Términos hallados |
| --- | --- | --- | --- | --- | --- | --- |
| `uala.png` | Ualá (`uala`) | https://www.uala.com.ar/ | https://images.ctfassets.net/6n252fx9hkkr/4pC2sp1c3LAFN8sbSxEAPi/8eeb52d65e792818376f72e9a46ba6bf/logo_uala.webp (logo horizontal del sitio, 917x210) | PNG 335x210, 17,8 KB. Recorte del isotipo (la onda) sin el texto, para que se lea en 32 px | nivel 2, 2026-12-02 | En https://www.uala.com.ar/prensa: «Descargá nuestro material institucional» (con carpetas «Logo de Ualá» y «Manual de marca» en Google Drive, que no se pudieron abrir sin sesión). Pie: «Todos los derechos reservados». Sin otras condiciones de uso del logo |
| `cuentadni.png` | Cuenta DNI (`cuenta-dni`) | https://www.bancoprovincia.com.ar/cuentadni/ | https://www.bancoprovincia.com.ar/CDN/Get/logoCDNI (logo de la página de Cuenta DNI) | PNG 322x137, 9,7 KB, sin modificar | nivel 2, 2026-12-02 | No se encontraron términos en la página (sus términos legales no están en HTML estático) |
| `brubank.png` | Brubank (`brubank`) | https://www.brubank.com/ | https://cdn.prod.website-files.com/63091bbd808ef433808b70cd/6ae0ae81b7c2f16d9cee0cb8_favicon.png (apple-touch-icon) | PNG 180x180, 6,9 KB, sin modificar | nivel 2, 2026-12-02 | Pie: «© Brubank, 2025. Todos los derechos reservados.» Los términos y condiciones (https://www.brubank.com/terminos-y-condiciones) no mencionan marca ni logo |
| `lemon.png` | Lemon (`lemon`) | https://www.lemon.me/ | https://framerusercontent.com/images/oY7vruOorqAA7MnBcgpFi2BpIg.png (ícono del sitio) | PNG 500x500, 13,8 KB, sin modificar | nivel 2, 2026-12-02 | No se encontraron términos sobre marca o logo en la página ni en https://www.lemon.me/terms |
| `naranjax.png` | Naranja X (`naranja-x`) | https://www.naranjax.com/ | https://www.naranjax.com/favicon.ico (única imagen de marca disponible: la web mostraba una página de mantenimiento) | PNG 48x48, 1,2 KB (convertido desde ICO). Resolución justa: se ve nítido a 1x, algo blando a 2x | nivel 2, 2026-12-02 | No se encontraron términos en la página |
| `bbva.png` | BBVA (`bbva`) | https://www.bbva.com.ar/ | https://www.bbva.com.ar/favicon.ico (ícono 256x256) | PNG 256x256, 5,8 KB (extraído del ICO sin recodificar) | nivel 2, 2026-12-02 | No se encontraron términos: el sitio bloqueó la lectura automática (HTTP 403) y no se evadió |
| `icbc.svg` | ICBC (`icbc`) | https://www.icbc.com.ar/personas | https://www.icbc.com.ar/contenthandler/dav/fs-type1/themes/icbc-institucional/ICBC/css/images/icbc-logo.svg | SVG 1,9 KB, limpiado con un parser XML (solo formas y estilo local) y con el `viewBox` recortado al emblema circular, sin el texto «ICBC» | nivel 2, 2026-12-02 | En https://www.icbc.com.ar/personas/terminos-y-condiciones: «www.icbc.com.ar y www.accessbanking.com.ar son marcas registradas e identificatorias de servicios de Industrial and Commercial Bank of China (Argentina) S.A.U.» y «COPYRIGHT Industrial and Commercial Bank of China (Argentina) S.A.U. se reserva todos los derechos.» |
| `galicia.png` | Galicia (`galicia`) | https://www.galicia.ar/personas | https://www.galicia.ar/etc.clientlibs/galicia/clientlibs/clientlib-react/resources/logoGalicia.png (apple-touch-icon) | PNG 192x192, 3,9 KB, sin modificar (solo metadatos de texto quitados) | nivel 2, 2026-12-02 | No se encontraron términos en la página (los legales se cargan con JavaScript) |
| `santander.png` | Santander (`santander`) | https://www.santander.com/en (sitio del grupo, enlaza a santander.com.ar) | https://www.santander.com/content/dam/santander-com/resources/favicon/apple-touch-icon.png | PNG 180x180, 6,3 KB, sin modificar (solo metadatos de texto quitados) | nivel 2, 2026-12-02 | En https://www.santander.com/es/sala-de-comunicacion/recursos-para-medios, junto a los logos de prensa: «© Banco Santander – Descarga permitida solo para uso editorial.» En https://www.santander.com/es/landing-pages/aviso-legal: «Todas las denominaciones, diseños y/o logotipos que componen esta página son marcas debidamente registradas. Cualquier uso indebido de las mismas por persona diferente de su legítimo titular podrá ser perseguido de conformidad con la legislación vigente.» El archivo adoptado no sale de ese kit de prensa, pero el uso en una app no es editorial: decisión del dueño, ver abajo |

### Logos sin archivo (siguen con el avatar de iniciales)

- **Banco Nación (`banco-nacion`)**: no adoptado. Los términos de https://www.bna.com.ar/Home/TerminosYCondiciones lo prohíben: «cualquier otro uso, incluyendo la reproducción, modificación, distribución o transmisión sin la expresa autorización del BANCO DE LA NACIÓN ARGENTINA, esta estrictamente prohibida» y «Cualesquiera denominaciones, diseños y/o logotipos [...] son marcas debidamente registradas». Hace falta pedirle autorización.
- **Macro (`macro`)**: el sitio está detrás de un desafío anti-bots (no se evadió) y lo único accesible es un favicon de 16x16 px, demasiado chico.
- **Banco Provincia (`banco-provincia`)**: solo hay una imagen de 176x30 px (isotipo de unos 28 px) y un JPEG con fondo gris opaco; el SVG del encabezado no se pudo obtener y `/CDN/Get/logoBP` devuelve un cartel «Contenido no disponible».

### Decisión del dueño sobre el logo de Santander

El 02/12/2026 el dueño de Moni decidió **mantener** el logo de Santander. El archivo proviene del sitio del grupo, pero la página de prensa del grupo limita la descarga de sus logos a «uso editorial» y el uso en una aplicación financiera no es editorial. El dueño asume el riesgo de marca, igual que con el resto de los logos de este directorio. Para retirarlo hay que borrar `santander.png` y el campo `logo` de la entrada `santander` en `src/features/accounts/domain/bankCatalog.ts`.

### Diseño de las tarjetas de Medios de pago

El color, el dibujo de fondo y el emblema de cada banco y billetera (`src/features/accounts/domain/cardSkins.ts` y
`src/features/accounts/ui/BrandCardArt.tsx`) son ilustraciones propias de Moni, inspiradas en la paleta de cada
entidad: no copian su logo ni una tarjeta física, y nunca muestran números, vencimientos ni datos bancarios. Los
colores son aproximados (no salen de una guía de marca oficial) y cada combinación de texto y fondo cumple un
contraste mínimo de 4,5:1. Cuando una entidad tiene su logo oficial en esta carpeta, se suma en esta carpeta y se
referencia en `bankCatalog.ts`: la tarjeta lo muestra solo en lugar del emblema.

### Ícono de «Hormigas»

`src/shared/ui/AntIcon.tsx` usa la silueta «Ant» de Fluent Emoji High Contrast (Microsoft, licencia MIT,
https://github.com/microsoft/fluentui-emoji), reflejada para mirar hacia la derecha.

## Logos de comercios y apps conocidas (avatar de los movimientos)

Catálogo en `src/shared/lib/merchantBrands.ts`: cuando el nombre de un gasto o ingreso nombra una marca conocida
(«UBER *TRIP», «Netflix»), su logo reemplaza al ícono de la categoría. Reusa los logos de arriba (uber, rappi, netflix,
spotify, disneyplus, hbomax, primevideo, youtube, playstation, xbox) y suma estos archivos, con el mismo criterio que
`mercadopago`: descargados de `https://cdn.jsdelivr.net/npm/simple-icons@16.36.0/icons/<slug>.svg`, con el color de
marca (hex de `data/simple-icons.json`) aplicado al trazo y sin el `<title>`. No se dibujó ni redibujó nada.

| Archivo | Marca (slug de Simple Icons) | Color aplicado | Versión | Licencia de la fuente |
| --- | --- | --- | --- | --- |
| `apple.svg` | Apple (`apple`) | `#000000` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `google.svg` | Google (`google`) | `#4285F4` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `steam.svg` | Steam (`steam`) | `#000000` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `shell.svg` | Shell (`shell`) | `#FFD500` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `starbucks.svg` | Starbucks (`starbucks`) | `#006241` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `mcdonalds.svg` | McDonald's (`mcdonalds`) | `#FBC817` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `burgerking.svg` | Burger King (`burgerking`) | `#D62300` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `airbnb.svg` | Airbnb (`airbnb`) | `#FF5A5F` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |
| `bookingdotcom.svg` | Booking.com (`bookingdotcom`) | `#003A9A` | `simple-icons@16.36.0` | CC0-1.0 (la marca sigue siendo de su dueño) |

Sin logo (siguen con el ícono de la categoría) porque Simple Icons 16.36.0 no las tiene: Cabify, DiDi, PedidosYa,
Mercado Libre, Amazon (la tienda), YPF, Axion, Despegar, Aerolíneas Argentinas y Flybondi.
