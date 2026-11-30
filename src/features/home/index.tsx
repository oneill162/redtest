import { ROUTES, type FeatureProps } from '@/app/routes';
import { Badge, Callout, Card, Grid, Page, Stack, type IconLike } from '@/ui';

/**
 * Interim home: lists every module and says which ones are usable today.
 * Replaced by the real dashboard (continue where you left off, progress, shortcuts).
 */
const READY_MODULES = new Set(['tools']);

export default function HomePage(_props: FeatureProps) {
  const modules = ROUTES.filter((route) => route.id !== 'home');
  const ready = modules.filter((route) => READY_MODULES.has(route.id));
  const pending = modules.filter((route) => !READY_MODULES.has(route.id));

  return (
    <Page title="RedLab" subtitle="Aprende y practica ensamblaje, administración y mantenimiento de redes y servidores.">
      <Stack gap={5}>
        <Callout tone="info" title="Versión en construcción">
          Esta es una vista previa. Ya puedes usar los módulos marcados como «Disponible»; los demás se están construyendo y por
          ahora solo muestran un aviso.
        </Callout>

        <Grid min="md">
          {[...ready, ...pending].map((route) => {
            const available = READY_MODULES.has(route.id);
            return (
              <Card
                key={route.id}
                to={route.base}
                icon={route.icon as IconLike}
                title={route.label}
                description={route.description}
                aside={<Badge tone={available ? 'success' : 'neutral'}>{available ? 'Disponible' : 'En construcción'}</Badge>}
              />
            );
          })}
        </Grid>
      </Stack>
    </Page>
  );
}
