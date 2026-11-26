# RedLab — arquitectura y reglas de trabajo

Plataforma web para **aprender y practicar ensamblaje, administración y mantenimiento de redes y servidores**.
App estática (sin backend): React 19 + TypeScript + Vite. Todo corre en el navegador y debe usarse igual de bien en
teléfono, tableta y PC.

> Fase actual: **funcionalidad primero**. El diseño estético viene después y se hará cambiando `src/styles/tokens.css`
> y los estilos de `src/ui`, así que ningún módulo debe llevar colores, tamaños ni tiempos escritos a mano.

## Mapa del código

| Ruta | Qué es | Dueño |
|---|---|---|
| `src/app/` | Shell, navegación, hash router (`router.tsx`), tabla de rutas (`routes.tsx`) | UI kit |
| `src/ui/` | Componentes compartidos (botones, tabs, modales, hojas, `Term`…) | UI kit |
| `src/styles/` | `tokens.css` (variables de diseño) y `global.css` | UI kit |
| `src/lib/` | Utilidades puras: `ipv4.ts`, `mac.ts`, `storage.ts`, `progress.ts` | base |
| `src/sim/types.ts`, `src/sim/api.ts` | **Contrato** del simulador de red (estado y API) | kernel |
| `src/sim/core/` | Motor de simulación (eventos, L1/L2/L3, servicios, ACL, NAT, OSPF) | kernel |
| `src/sim/ios/` | CLI estilo Cisco IOS sobre el simulador | CLI IOS |
| `src/sim/linux/` | Shell Linux simulado (FS virtual, usuarios, servicios, red) | shell Linux |
| `src/shell/types.ts` | **Contrato** terminal ↔ shell (`ShellSession`, `ShellIO`) | base |
| `src/terminal/` | Componente `<Terminal>` táctil que renderiza cualquier `ShellSession` | terminal |
| `src/features/netlab/` | Espacio de trabajo de red: canvas, panel de equipo, cables, animación | netlab |
| `src/features/sandbox/` | Laboratorio libre (usa netlab) | netlab |
| `src/features/labs/` | Catálogo y ejecución de labs guiados + validación | labs |
| `src/features/maintenance/` | Incidentes con fallas inyectadas + monitor en vivo | mantenimiento |
| `src/features/assembly/` | Ensamblaje: `server/`, `rack/`, `cabling/` | ensamblaje |
| `src/features/tools/` | Calculadoras y referencias: `net/`, `sys/` | herramientas |
| `src/features/learn/` | Lecciones, quizzes, glosario (motor) | aprender |
| `src/content/` | Contenido: `glossary/`, `lessons/`, `labs/`, `incidents/` | contenido |
| `src/features/home/`, `src/features/progress/` | Panel de inicio, progreso, logros y ajustes | inicio |

Cada módulo de `src/features/<id>/index.tsx` exporta por defecto un componente que recibe `FeatureProps`
(`{ path, query }`, ver `src/app/routes.tsx`). Las subrutas se resuelven dentro del módulo con `path`.
Para enlazar usa `Link`/`navigate` de `@/app/router` (rutas hash: `#/labs/vlan-basico`).

## Reglas para quien trabaja en paralelo (obligatorias)

1. **Solo editas tus carpetas.** Lo demás es de solo lectura. Si necesitas un cambio en código compartido, no lo
   hagas: resuélvelo dentro de tu carpeta y anótalo en tu informe final bajo "Peticiones".
2. **No instales ni actualices dependencias** y no toques `package.json`, `tsconfig.json` ni `vite.config.ts`.
   Disponibles: `react`, `zustand`, `motion` (`motion/react`), `lucide-react`, `vitest`, `@testing-library/react`, `jsdom`.
3. **No ejecutes comandos git que cambien estado** (`commit`, `add`, `stash`, `checkout`, `reset`, `restore`, `clean`…).
   Otros agentes escriben en el mismo árbol de trabajo al mismo tiempo. Leer (`git status`, `git diff`) sí.
4. **No borres ni "arregles" archivos de otros**, aunque `tsc` muestre errores en ellos: pueden estar a medio escribir.
   Verifica tu parte con `npx tsc --noEmit 2>&1 | grep -E "src/<tu-carpeta>"` y `npx vitest run src/<tu-carpeta>`.
5. Usa el alias `@/` (→ `src/`). TypeScript estricto con `verbatimModuleSyntax`: importa tipos con `import type`.
   Sin `any` salvo casos justificados. Identificadores y comentarios de código en inglés.

## Idioma (regla del producto)

- **Toda la interfaz, explicaciones, pistas y mensajes de la plataforma van en español** neutro, tuteando ("Conecta el cable…").
- **Los términos técnicos se quedan en inglés**, tal como se usan en el trabajo y en los equipos: *switch, router, VLAN,
  trunk, access port, default gateway, subnet mask, hostname, firewall, RAID, hot-swap, rack unit, patch panel, uplink,
  lease, ping, boot…* No los traduzcas ("puerta de enlace", "conmutador", "enrutador" quedan prohibidos como término principal).
- **Comandos y salidas de CLI en inglés**, idénticos a los reales (IOS y Linux). Las explicaciones alrededor, en español.
- La primera vez que aparezca un término importante en una vista, envuélvelo en `<Term id="default-gateway">default gateway</Term>`
  (de `@/ui`), que muestra la definición en español. Si el id aún no existe en el glosario, `Term` muestra el texto tal cual.

## Interfaz: táctil, responsive y animada

- **Mobile-first.** Debe funcionar y verse ordenado en 360×640 (teléfono), 768×1024 (tableta) y 1280×800 (PC).
  Breakpoints: `640px`, `900px`, `1200px`. Sin scroll horizontal de página. Usa `dvh` y `env(safe-area-inset-*)`.
- **Todo se puede hacer con un dedo.** Nada depende de hover, clic derecho, doble clic ni teclado físico.
  Objetivos táctiles ≥ 44×44 px (`--touch-target`). Arrastrar se implementa con **Pointer Events** (nunca la API
  HTML5 drag-and-drop) y siempre existe la alternativa "toca para seleccionar → toca el destino".
  En superficies de arrastre usa `touch-action: none`.
- **Estilos:** CSS Modules (`Componente.module.css`) + variables de `tokens.css`. Prohibido escribir colores, radios,
  sombras, duraciones o z-index literales. En SVG usa `currentColor` o `var(--…)`.
- **Animación con propósito:** las transiciones explican qué pasó (un paquete viaja, una pieza encaja, un LED parpadea,
  un panel entra). Usa `--dur-*` y `--ease-*`; para secuencias complejas, `motion/react`. Respeta
  `prefers-reduced-motion` y `:root[data-reduced-motion='true']`.
- **Accesibilidad básica:** HTML semántico, `button` para acciones, `label` en campos, foco visible, `aria-*` en
  widgets propios, contraste suficiente, nada de información solo por color (acompaña con icono o texto).
- Reutiliza `src/ui` antes de crear componentes propios.

## Estado y persistencia

- Guardado local con `@/lib/storage` (`loadJSON`/`saveJSON`); nunca `localStorage` directo (puede fallar en vistas previas).
- Progreso del estudiante: `useProgress` de `@/lib/progress` (`complete(kind, id, { score })`, `isDone`, `visit`).
- El simulador es una instancia mutable con reloj virtual; React la observa con `useSyncExternalStore`
  (`sim.subscribe`, `sim.version`). La UI nunca muta `sim.state` directamente: usa la API de `src/sim/api.ts`.

## Pruebas y verificación

- Lógica pura ⇒ pruebas unitarias con Vitest junto al código (`*.test.ts`). Entorno por defecto `node`; para pruebas de
  componentes añade `// @vitest-environment jsdom` al inicio del archivo.
- UI ⇒ verifícala de verdad en navegador con Playwright (ya instalado: `require('playwright')`, `chromium.launch()`),
  en los tres tamaños de pantalla, con toques simulados (`hasTouch: true`) en el de teléfono. Comprueba que no haya
  errores de consola ni desbordamiento horizontal. Guarda capturas y scripts temporales en `.scratch/<tu-modulo>/`
  (ignorado por git), no en el repo.
- Servidor de desarrollo: `npx vite --port <tu puerto asignado> --strictPort` y ciérralo al terminar.
- Comandos: `npm run typecheck`, `npm test`, `npm run build`.
