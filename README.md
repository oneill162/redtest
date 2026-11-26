# RedLab

Plataforma interactiva para **aprender y practicar ensamblaje, administración y mantenimiento de redes y servidores**.
Funciona en navegadores de PC, tabletas y teléfonos. La interfaz está en español y los términos técnicos se mantienen en inglés.

> Nombre provisional. Fase actual: funcionalidad; el diseño estético viene después.

## Módulos

- **Aprender** — lecciones cortas, quizzes y glosario.
- **Labs guiados** — prácticas paso a paso con validación automática.
- **Laboratorio libre** — arma tu red, conéctala y configúrala por CLI (estilo IOS y Linux) sobre un simulador real.
- **Ensamblaje** — arma servidores, monta el rack y prepara el cableado.
- **Mantenimiento** — monitorea, diagnostica y resuelve incidentes.
- **Herramientas** — calculadoras y referencias (subnets, RAID, energía, permisos…).

## Desarrollo

```bash
npm install
npm run dev          # servidor de desarrollo
npm test             # pruebas unitarias
npm run typecheck    # TypeScript
npm run build        # compilación para producción (dist/)
npm run build:single # un solo index.html autocontenido (dist-single/)
```

La arquitectura y las reglas del proyecto están en [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md).
