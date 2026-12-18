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

Sin logo de Simple Icons (16.36.0 no las tiene): Amazon (la tienda) sigue con el ícono de la categoría; para Cabify,
DiDi, PedidosYa, Mercado Libre, YPF, Axion, Despegar, Aerolíneas Argentinas y Flybondi ver la sección siguiente.

### Logos oficiales de comercios y apps (recuperados el 2026-12-08)

Mismo criterio que «Logos oficiales tomados de los sitios de cada entidad»: nivel 1 = kit de marca o prensa de la
empresa; nivel 2 = archivo de logo o ícono que sirve el sitio oficial. Los dominios se confirmaron por el certificado
TLS (organización de la empresa) o porque es la web que la empresa declara en su ficha de App Store. No se dibujó,
redibujó, calcó ni recoloreó nada. Los SVG se limpiaron con un parser XML (solo formas, trazados, grupos, recortes y
estilos locales; sin scripts, `foreignObject`, referencias externas ni manejadores de eventos), con sus colores
originales. Los PNG solo perdieron sus metadatos de texto/EXIF.

| Archivo | Marca (id) | Página de origen | Archivo original | Formato y tamaño | Nivel | Términos hallados |
| --- | --- | --- | --- | --- | --- | --- |
| `cabify.svg` | Cabify (`cabify`) | https://cabify.com/ (ficha de App Store: vendedor Cabify Inc., sitio https://cabify.com) | https://design-assets.cabifil.es/logos/cabify/svg/cabify_favicon.svg (ícono SVG que declara cabify.com en su `<link rel="icon">`) | SVG 16x16 (viewBox), 714 B, limpiado con un parser XML, sin otros cambios | nivel 2, 2026-12-08 | El kit de marca (https://brand.cabify.com, «Descargar logotipo», y https://cabify.com/es/prensa, «Descargar logotipos») está en carpetas de Google Drive que no se pueden listar sin JavaScript, por eso no es nivel 1. En https://cabify.com/ar/legal/terminos-y-condiciones: «todos los derechos de propiedad intelectual e industrial sobre los contenidos [...] (incluyendo, sin limitación, marcas, logotipos [...]) pertenecen a Cabify» y «Cualquier otro uso o explotación de cualesquiera contenidos y/u otros elementos insertados en la Aplicación y/o Sitio Web distinto de los aquí expresamente previstos estará sujeto a la autorización previa de Cabify.» Reserva de derechos, sin prohibición expresa de reproducción |
| `didi.png` | DiDi (`didi`) | https://web.didiglobal.com/ar/ (certificado TLS de Beijing Didi Infinity Technology and Development Co., Ltd.) | https://web.didiglobal.com/didiicon.ico (ícono del sitio; pese a la extensión es un PNG) | PNG 200x200, 4,7 KB, sin modificar (solo metadatos EXIF y de texto quitados) | nivel 2, 2026-12-08 | En https://web.didiglobal.com/ar/legal/ solo hay avisos de privacidad y bases de promociones; no se encontraron términos sobre marca o logo |
| `pedidosya.png` | PedidosYa (`pedidosya`) | https://www.pedidosya.com/ (la web que declara su ficha de App Store, vendedor Pedidos Ya S.A.; pedidosya.com.ar bloqueó la lectura automática con HTTP 403 y no se evadió) | https://live.pystatic.com/webassets/pwa/icons/icon-384x384.png (ícono de la app web, también su `og:image`) | PNG 384x384, 2,5 KB, sin modificar | nivel 2, 2026-12-08 | Pie: «PedidosYa © 2010-2026». Los términos de pedidosya.com.ar no se pudieron leer (HTTP 403) |
| `mercadolibre.svg` | Mercado Libre (`mercadolibre`) | https://www.mercadolibre.com.ar/ (ficha de App Store: vendedor MercadoLibre S.A.; el archivo lo sirve http2.mlstatic.com, certificado TLS de Mercadolibre Inc) | https://http2.mlstatic.com/frontend-assets/ml-web-navigation/ui-navigation/5.21.22/mercadolibre/favicon.svg | SVG 64x64, 5,7 KB, limpiado con un parser XML (sin atributos de editor), sin otros cambios | nivel 2, 2026-12-08 | En https://www.mercadolibre.com.ar/ayuda/terminos-y-condiciones-de-uso_991 (10- Propiedad Intelectual): «Mercado Libre y/o sus sociedades relacionadas son propietarias de todos los derechos de propiedad intelectual sobre sus sitios, todo su contenido, servicios, productos, marcas, nombres comerciales, logos [...]» y «Aunque Mercado Libre otorga permiso para usar sus productos y servicios conforme a lo previsto en los Términos y Condiciones, esto no implica una autorización para usar su Propiedad Intelectual, excepto consentimiento previo y expreso de Mercado Libre y/o sus sociedades vinculadas.» Reserva de derechos, sin prohibición expresa de reproducción |
| `aerolineas.svg` | Aerolíneas Argentinas (`aerolineas`) | https://www.aerolineas.com.ar/ (la web que enlaza su ficha de App Store, vendedor Aerolineas Argentinas S.A.) | https://content.services.aerolineas.com.ar/media/2025-10/AR_horiz_0.svg (logo horizontal del encabezado) | SVG 546 B, limpiado con un parser XML y con el `viewBox` recortado al cóndor, sin el texto «Aerolíneas Argentinas» (los trazados del texto quedaban fuera del recorte y se quitaron). El cóndor es apaisado: a 32 px se ve chico | nivel 2, 2026-12-08 | No se encontraron términos sobre marca o logo en https://www.aerolineas.com.ar/legales. El único texto restrictivo hallado es el pie del portal interno de empleados («Sublos»): «Este sitio contiene información reservada cuyo uso es exclusivo de Aerolíneas Argentinas. La publicación, uso, copia e impresión total o parcial de la información queda prohibida [...]», que se refiere a la información de ese portal, no a la marca |
| `ypf.png` | YPF (`ypf`) | https://app.ypf.com/ (subdominio de ypf.com; certificado TLS `*.ypf.com` de YPF S.A.; ficha de App Store: vendedor YPF S.A., sitio https://www.ypf.com) | https://app.ypf.com/images/video/logo-ypf.png (logo de la página de la app YPF) | PNG 150x150, 1,6 KB, sin modificar | nivel 2, 2026-12-08 | **Prohíben su uso**: ver «Decisión del dueño sobre YPF y Axion (08/12/2026)» |
| `axion.png` | Axion (`axion`) | https://www.axionenergy.com/ (certificado TLS de PAN AMERICAN ENERGY, S.L SUCURSAL ARGENTINA; ficha de App Store «ON AXION»: vendedor PAN AMERICAN ENERGY, L.L.C., sitio https://www.axionenergy.com/) | https://www.axionenergy.com/contenido/media/2026/08/cropped-favicon-axion-180x180.png (apple-touch-icon) | PNG 180x180, 8,3 KB, sin modificar (no tenía metadatos) | nivel 2, 2026-12-08 | **Prohíben su uso**: ver «Decisión del dueño sobre YPF y Axion (08/12/2026)» |
| `despegar.png` | Despegar (`despegar`) | https://apps.apple.com/ar/app/despegar-vuelos-y-hoteles/id511479725 (ficha pública de App Store: vendedor «DESPEGAR ONLINE S.A», desarrollador «Despegar.com», sitio https://www.despegar.com/). El sitio oficial responde HTTP 403 con un desafío anti-bots (www.despegar.com.ar, www.despegar.com e investor.despegar.com) y no se evadió | https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/a1/e6/b0/a1e6b067-ebbe-c6ea-629e-f0950f52e0c3/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/512x512bb.png (ícono de la app: la plantilla figura como `image` de la ficha y coincide con `artworkUrl512` de la API pública de búsqueda de iTunes para id511479725) | PNG 512x512, 14,5 KB, sin modificar (solo metadatos EXIF e iTXt quitados) | ícono oficial de App Store, 2026-12-08 | No se pudieron leer los términos del sitio (HTTP 403) |
| `flybondi.svg` | Flybondi (`flybondi`) | https://commons.wikimedia.org/wiki/File:Flybondi_monogram_logo.svg (Flybondi no tiene app en App Store Argentina; https://flybondi.com/ responde HTTP 403 con un desafío de Cloudflare y no se evadió) | https://upload.wikimedia.org/wikipedia/commons/a/a2/Flybondi_monogram_logo.svg (monograma «b» con el avión; Commons cita como fuente la página de Facebook de Flybondi) | SVG 100x143 (viewBox), 1,3 KB, limpiado con un parser XML (sin metadatos de Inkscape/RDF), colores originales | Wikimedia Commons, 2026-12-08 | Licencia en Commons: dominio público (`PD-textlogo`: «This logo image consists only of simple geometric shapes or text. It does not meet the threshold of originality needed for copyright protection»), con la advertencia `Trademarked`: «This work includes material that may be protected as a trademark in some jurisdictions. If you want to use it, you have to ensure that you have the legal right to do so and that you do not infringe [...]». Los términos de flybondi.com no se pudieron leer (HTTP 403) |

Todas las marcas de esta sección tienen logo y están en el catálogo de `merchantBrands.ts`.

### Decisión del dueño sobre los logos de comercios y apps

El 08/12/2026 el dueño de Moni decidió usar, para estas marcas que no están en Simple Icons, el logo que sirve el
sitio oficial de cada empresa, aceptando el riesgo de marca igual que con los bancos. Cuando el sitio oficial bloquea
la lectura automática (Despegar, Flybondi), no se evadió el bloqueo: se usó el ícono que la propia empresa publica en
su ficha de App Store o, si no tiene, el archivo de Wikimedia Commons. Para retirar un logo hay que borrar su archivo
de esta carpeta y su entrada en `MERCHANT_BRANDS` de `src/shared/lib/merchantBrands.ts`; el movimiento vuelve a
mostrar el ícono de la categoría.

### Decisión del dueño sobre YPF y Axion (08/12/2026)

Los términos de ambos sitios prohíben expresamente usar sus logos:

- **YPF**, en https://ypf.com/terminos-y-condiciones.html: el contenido del sitio («imágenes, videos, audio, marcas,
  designaciones, diseños, logos, frases publicitarias [...]») «no podrá ser utilizado por persona distinta a YPF S.A.
  sin su previa y expresa autorización» y «Cualquier reproducción y uso en contrario del contenido se encuentra
  expresamente prohibido.»
- **Axion (Pan American Energy)**, en https://www.axionenergy.com/terminos-y-condiciones-politica-de-privacidad/:
  «Todas las denominaciones, marcas, logos y diseños gráficos que aparezcan en el Sitio pertenecen a PAE o bien le ha
  sido acordado su uso y no podrán ser utilizados por personas distintas a su titular, salvo expresa autorización de
  PAE o su titular si no fueran los mismos.»

Aun así, el 08/12/2026 el dueño de Moni decidió **usarlos**, asumiendo explícitamente ese riesgo de marca. Esta
decisión **debe revisarse antes de publicar la app en Play Store o App Store** (pedir autorización a cada empresa o
retirar los logos). Para retirarlos hay que borrar `ypf.png` y `axion.png` de esta carpeta y las entradas `ypf` y
`axion` de `MERCHANT_BRANDS` en `src/shared/lib/merchantBrands.ts`.

### Logos de comercios, servicios y cines argentinos (recuperados el 2026-12-10)

Mismo criterio y misma decisión del dueño que arriba (uso nominativo, riesgo de marca asumido; para retirar un logo
se borra el archivo y su entrada en `MERCHANT_BRANDS`). Nivel 1 (kit de marca) no estuvo accesible en ninguna; nivel
2 = archivo que sirve el sitio oficial; «Commons» = archivo de Wikimedia Commons (licencia indicada en la página del
archivo: dominio público por ser solo texto/formas simples, con la advertencia `Trademarked`). No se dibujó ni
recoloreó nada. Los SVG se limpiaron con un parser XML (sin metadatos de editor, scripts ni referencias externas). Los
PNG se reescalaron (máx. 256 px) y perdieron sus metadatos; los ICO se convirtieron a PNG con su cuadro más grande.
No se leyeron los términos de uso de los sitios (salvo lo indicado); hay que asumir «todos los derechos reservados».

| Archivo | Marca | Fuente | Formato y cambios |
| --- | --- | --- | --- |
| `carrefour.svg` | Carrefour | https://www.carrefour.com.ar/ → https://carrefourar.vtexassets.com/assets/vtex/assets-builder/carrefourar.theme/17.1.1/logo/isotipo___6ef9d993a624c69c95cffe86770b1517.svg (ícono del sitio) | SVG 1 KB, limpiado, sin otros cambios |
| `jumbo.png` | Jumbo | https://www.jumbo.com.ar/ → https://jumboargentinaio.vtexassets.com/assets/vtex.file-manager-graphql/images/f6057f1f-8694-4a53-8310-2be46ca00397___81e6efd7f5e25248d2438427af2cfa63.png (ícono del sitio) | PNG 192 px, reescalado de 600 px |
| `disco.png` | Disco | https://www.disco.com.ar/ → https://discoargentina.vtexassets.com/assets/vtex.file-manager-graphql/images/f812021e-e4f8-4d42-b508-8c2778b22e03___9c80f4a8473f23115e31caf01f04ded3.png (ícono del sitio) | PNG 224 px, reescalado de 600 px |
| `metrogas.png` | Metrogas | https://www.metrogas.com.ar/ → https://www.metrogas.com.ar/assets/themes/metrogas/apple-touch-icon.png | PNG 180 px, sin modificar |
| `edenor.png` | Edenor | https://www.edenor.com/ → https://www.edenor.com/apple-icon.png | PNG 192 px, sin modificar |
| `edesur.png` | Edesur | https://www.edesur.com.ar/ → https://www.edesur.com.ar/wp-content/uploads/2021/12/cropped-edesur-favicon-270x270.png | PNG reescalado de 270 a 256 px (la barra gris es parte del archivo original) |
| `telecentro.png` | Telecentro | https://www.telecentro.com.ar/ → https://www.telecentro.com.ar/img/icons/favicon.ico | PNG 48 px (del ICO). Resolución justa: se ve algo blando en pantallas 2x |
| `personal.png` | Personal (Telecom) | https://www.personal.com.ar/ → https://www.personal.com.ar/content/dam/teco-cms-ecosystem/assets/favicon-personal.png | PNG 97 px, sin modificar. Es solo el aro del favicon, sin el texto |
| `claro.png` | Claro | https://www.claro.com.ar/personas → https://www.claro.com.ar/favicon.ico | PNG 64 px (del ICO). Es el isotipo del favicon (círculo y rayos), sin el texto |
| `movistar.png` | Movistar | https://www.movistar.com.ar/ → https://www.movistar.com.ar/documents/10180/94725104/largetile.png | PNG reescalado de 310 a 256 px |
| `mostaza.png` | Mostaza | https://mostaza.com.ar/ → https://mostaza.com.ar/wp-content/uploads/2026/11/icono-gota-512-300x300.png | PNG reescalado de 300 a 256 px (la gota, sin el texto) |
| `cinemark.png` | Cinemark | https://www.cinemark.com.ar/ → https://www.cinemark.com.ar/images/logo-cinemark.png (logo del encabezado; el sitio cinemarkhoyts.com.ar redirige ahí) | PNG 256x134, reescalado de 1731x909 |
| `pagofacil.png` | Pago Fácil | https://www.pagofacil.com.ar/ → https://www.pagofacil.com.ar/images_estaticas/PagoFacil_LOGO_Cuadrado_200x200.png (ícono declarado en el sitio) | PNG 200 px, sin modificar |
| `aysa.svg` | AySA | Commons: https://commons.wikimedia.org/wiki/File:Aysa_logo.svg | SVG 7 KB, limpiado |
| `coto.svg` | Coto | Commons: https://commons.wikimedia.org/wiki/File:Logo_Supermercado_Coto.svg (autor indicado: Coto CICSA). El favicon del sitio (32 px) era demasiado chico | SVG 5 KB, limpiado. Apaisado |
| `dia.svg` | Día | Commons: https://commons.wikimedia.org/wiki/File:Dia_2019.svg (autor indicado: dia.es; el sitio argentino sirve su logo en blanco, que no se ve sobre fondo claro; es la misma marca) | SVG 1,5 KB, limpiado |
| `fibertel.svg` | Fibertel | Commons: https://commons.wikimedia.org/wiki/File:Fibertel.svg (autor desconocido; fibertel.com.ar no respondió) | SVG 18 KB, limpiado. Apaisado |
| `farmacity.png` | Farmacity | Commons: https://commons.wikimedia.org/wiki/File:Farmacity_logo.png (autor desconocido; el favicon del sitio mide 32 px) | PNG 91x104: recorte del escudo verde, sin el texto (el mismo escudo que sirve el sitio) |

### Logos de Telecom, Flow y Naturgy (recuperados el 2026-12-16)

Mismo criterio y misma decisión del dueño que arriba. Simple Icons 16.36.0 no tiene `naturgy`, `telecom` ni `flow`
(HTTP 404 en `https://cdn.jsdelivr.net/npm/simple-icons@16.36.0/icons/<slug>.svg`), así que se usó el nivel 2 (sitio
oficial) y, para Telecom, Commons. El kit de prensa de Telecom (https://institucional.telecom.com.ar/prensa/toolkit,
que redirige a institucional.personal.com.ar) no ofrece descargas legibles sin JavaScript. Dominios: naturgy.com.ar
por el certificado TLS (organización «Naturgy BAN SA»); personal.com.ar es el sitio de Telecom (certificado DV, sin
organización; es el mismo origen que `personal.png`). No se dibujó ni recoloreó nada; los SVG se limpiaron con un
parser XML (sin scripts, manejadores de eventos, `foreignObject` ni referencias externas) y el PNG perdió sus
metadatos.

| Archivo | Marca | Fuente | Formato y cambios |
| --- | --- | --- | --- |
| `telecom.svg` | Telecom (Telecom Argentina) | Commons: https://commons.wikimedia.org/wiki/File:Telecom_logo_2021.svg → https://upload.wikimedia.org/wikipedia/commons/3/31/Telecom_logo_2021.svg (autor indicado: Telecom Argentina; fuente indicada: https://institucional.telecom.com.ar/prensa/toolkit; licencia en Commons: dominio público `PD-textlogo`, subido el 2021-10-05) | SVG 4 KB, limpiado, sin otros cambios. Es el logotipo de texto, muy apaisado (5:1): a 32 px se ve chico |
| `flow.svg` | Flow (Telecom) | https://www.personal.com.ar/flow → https://www.personal.com.ar/content/dam/teco-cms-ecosystem/assets/favicon-flow.svg (ícono que declara la página de Flow) | SVG 1,8 KB, limpiado, sin otros cambios (aro con el símbolo de play) |
| `naturgy.png` | Naturgy (ex Gas Natural BAN) | https://www.naturgy.com.ar/ → https://www.naturgy.com.ar/img/logo-fab152.png (apple-touch-icon 152x152 del sitio) | PNG 152 px, sin modificar (solo metadatos quitados) |

No se leyeron los términos de uso de naturgy.com.ar ni de personal.com.ar; hay que asumir «todos los derechos reservados».

Sin archivo (siguen con el ícono de la categoría):

- **Rapipago**: rapipago.com.ar no publica ningún logo accesible (el favicon da 404 y el HTML solo carga JavaScript); en Commons solo hay el de Rapiclub.
- **Hoyts**: hoyts.com.ar da 404 y cinemarkhoyts.com.ar redirige a Cinemark; no hay fuente oficial verificable.
- **Farma 24**: existe (farma24.com.ar, farmacia online de la zona sur del GBA) pero es una cadena regional con un nombre genérico que usan otras farmacias; se omitió para evitar falsos positivos.
