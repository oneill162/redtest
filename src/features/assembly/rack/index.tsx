import { Badge, Card, Grid, Page } from '@/ui';
import { useProgress } from '@/lib/progress';
import type { FeatureProps } from '@/app/routes';
import { listWorkOrders } from './logic';
import { FreeScreen } from './FreeScreen';
import { OrderScreen, OrdersList, orderProgressId } from './OrderScreens';
import { TUTORIAL_PROGRESS_ID, TutorialScreen } from './TutorialScreen';
import { BASE_PATH } from './util';

function Home() {
  const tutorialDone = useProgress((s) => s.isDone('assembly', TUTORIAL_PROGRESS_ID));
  const ordersDone = useProgress((s) => s.countDone('assembly', listWorkOrders().map((o) => orderProgressId(o.id))));
  const total = listWorkOrders().length;
  return (
    <Page title="Montaje de rack" subtitle="Aprende a ensamblar un rack como en campo: equipo pesado abajo, energía redundante, aire que fluye y todo dentro de los límites eléctricos." back={{ to: 'ensamblaje', label: 'Ensamblaje' }} width="wide">
      <Grid min="md">
        <Card title="Tutorial guiado" description="Monta paso a paso un rack de pared de 12U, con el porqué de cada decisión." icon="BookOpen" to={`${BASE_PATH}/tutorial`} aside={tutorialDone ? <Badge tone="success" icon="Check">Hecho</Badge> : <Badge tone="info">Empieza aquí</Badge>} />
        <Card title="Libre" description="Elige el rack y el voltaje del sitio y arma lo que quieras. Guarda, carga y duplica tus racks." icon="Server" to={`${BASE_PATH}/libre`} />
        <Card title="Órdenes de trabajo" description="Encargos con inventario y criterios de aceptación, incluido encontrar los errores de un rack mal armado." icon="ClipboardList" to={`${BASE_PATH}/ordenes`} aside={<Badge tone={ordersDone === total ? 'success' : 'neutral'}>{`${ordersDone}/${total}`}</Badge>} />
      </Grid>
    </Page>
  );
}

/** "Montaje de rack". `path` = the segments after "ensamblaje/rack". */
export default function RackModule({ path }: FeatureProps) {
  const [mode, id] = path;
  if (mode === 'tutorial') return <TutorialScreen />;
  if (mode === 'libre') return <FreeScreen />;
  if (mode === 'ordenes') return id ? <OrderScreen id={id} /> : <OrdersList />;
  return <Home />;
}
