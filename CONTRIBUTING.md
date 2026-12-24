# Guía de Contribución — Galvarino Liga Fútbol

¡Gracias por tu interés en contribuir! Este proyecto es un sitio estático construido con **Astro**, donde toda la información del campeonato vive en archivos Markdown (`src/content/`).

## Requisitos previos

- **Node.js** `>= 22.23.4`
- **pnpm** `11.x`

## Configuración local

```bash
git clone https://github.com/Hector-2710/galvarinoliga.git
cd galvarinoliga
pnpm install
pnpm dev
```

## Cómo actualizar datos del campeonato

1. Los clubes, temporadas, jornadas y goles están en `src/content/`.
2. Sigue las convenciones definidas en [`src/content.config.ts`](src/content.config.ts): fechas válidas, slugs en minúsculas y estados `programado`, `finalizado`, `pendiente` o `anulado`.
3. Antes de hacer commit, valida la integridad de los datos:

```bash
pnpm validar
```

## Comandos de verificación

Antes de abrir un Pull Request, asegúrate de que pasen todas las validaciones:

```bash
pnpm validar   # Verifica referencias, slugs, goles y fechas en src/content/
pnpm lint      # Revisa estilo y formato con Biome
pnpm check     # Typecheck de Astro y TypeScript
pnpm test      # Ejecuta los tests unitarios con Vitest
pnpm build     # Genera el sitio estático en dist/
pnpm test:smoke # Verifica las rutas principales sobre el sitio construido
```

## Flujo de Pull Requests

1. Crea una rama desde `main` (por ejemplo: `feat/tabla-goleadores` o `datos/fecha-9`).
2. Realiza tus cambios y verifica que los hooks de `lefthook` pasen al hacer commit.
3. Abre un Pull Request usando la plantilla incluida y verifica que el CI en GitHub Actions quede en verde.

