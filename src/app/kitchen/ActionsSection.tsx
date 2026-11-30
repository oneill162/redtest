import { useState } from 'react';
import {
  Button, Card, Checkbox, Divider, Field, Grid, IconButton, NumberInput, RadioGroup, Row, SearchInput, SegmentedControl,
  Section, Select, Slider, Stack, Switch, TextArea, TextInput, Toolbar, ToolbarGroup, ToolbarSeparator,
} from '@/ui';

export function ActionsSection() {
  const [host, setHost] = useState('sw-core-01');
  const [vlan, setVlan] = useState<number | null>(10);
  const [mode, setMode] = useState('access');
  const [cable, setCable] = useState<string | null>('straight');
  const [notes, setNotes] = useState('');
  const [strict, setStrict] = useState(true);
  const [ack, setAck] = useState(false);
  const [speed, setSpeed] = useState(1000);
  const [q, setQ] = useState('');
  const [view, setView] = useState('dec');
  const [loading, setLoading] = useState(false);
  const badHost = host.includes(' ') ? 'El hostname no puede llevar espacios.' : undefined;

  return (
    <Stack gap={6}>
      <Section title="Botones" description="Variantes, tamaños, icono, carga y enlace.">
        <Row gap={2} wrap>
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" icon="Trash2">Eliminar</Button>
          <Button size="sm">Small</Button>
          <Button size="lg" iconRight="ChevronRight">Large</Button>
          <Button disabled>Disabled</Button>
          <Button loading={loading} onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 1500); }} icon="Save">Guardar</Button>
          <Button to="_ui" variant="secondary" icon="Link">Enlace interno</Button>
          <Button fullWidth variant="secondary">Ancho completo</Button>
        </Row>
        <Row gap={1} wrap>
          <IconButton label="Añadir equipo" icon="Plus" variant="primary" />
          <IconButton label="Deshacer" icon="Undo2" />
          <IconButton label="Fijar" icon="Pin" pressed />
          <IconButton label="Eliminar" icon="Trash2" variant="danger" size="sm" />
        </Row>
      </Section>

      <Section title="Campos" description="Field conecta etiqueta, ayuda y error con el control.">
        <Grid min="md">
          <Field label="Hostname" hint="Sin espacios. Ejemplo: sw-core-01" error={badHost} required>
            <TextInput value={host} onValueChange={setHost} placeholder="sw-core-01" />
          </Field>
          <Field label="VLAN ID" hint="Entre 1 y 4094">
            <NumberInput value={vlan} onValueChange={setVlan} min={1} max={4094} />
          </Field>
          <Field label="Modo del puerto">
            <Select value={mode} onValueChange={setMode} options={[{ value: 'access', label: 'access' }, { value: 'trunk', label: 'trunk' }, { value: 'dynamic', label: 'dynamic auto' }]} />
          </Field>
          <Field label="Velocidad del enlace">
            <Slider value={speed} onValueChange={setSpeed} min={10} max={10000} step={10} showValue formatValue={(v) => `${v} Mbps`} />
          </Field>
          <Field label="Tipo de cable">
            <RadioGroup variant="card" value={cable} onValueChange={setCable} options={[
              { value: 'straight', label: 'Straight-through', description: 'PC a switch' },
              { value: 'cross', label: 'Crossover', description: 'Switch a switch (sin auto-MDIX)' },
            ]} />
          </Field>
          <Field label="Notas">
            <TextArea value={notes} onValueChange={setNotes} rows={3} placeholder="Qué cambiaste y por qué…" />
          </Field>
        </Grid>
        <Stack gap={2}>
          <Switch checked={strict} onCheckedChange={setStrict} description="El enlace solo sube con el tipo de cable correcto.">Cableado estricto</Switch>
          <Checkbox checked={ack} onCheckedChange={setAck}>Entiendo que reiniciar el lab borra la configuración</Checkbox>
        </Stack>
        <Row gap={3} wrap>
          <SearchInput value={q} onValueChange={setQ} placeholder="Buscar término…" aria-label="Buscar término" />
          <SegmentedControl aria-label="Formato" value={view} onValueChange={setView} options={[{ value: 'dec', label: 'Decimal' }, { value: 'bin', label: 'Binario' }, { value: 'hex', label: 'Hex' }]} />
        </Row>
      </Section>

      <Section title="Layout" description="Card, Grid, Stack, Row, Divider y Toolbar.">
        <Grid min="sm">
          <Card title="Switch SW1" description="24 puertos Gigabit" icon="Network" aside="Activo">Tarjeta estática con cabecera.</Card>
          <Card title="Lab VLAN básico" description="Interactiva: enlace" icon="FlaskConical" to="labs">Toca para abrir.</Card>
          <Card title="Acción" description="Interactiva: botón" icon="Zap" onClick={() => undefined}>Toda la tarjeta es un botón.</Card>
        </Grid>
        <Divider label="Toolbar" />
        <Toolbar bordered aria-label="Herramientas de ejemplo">
          <ToolbarGroup label="Edición"><IconButton label="Seleccionar" icon="MousePointer2" pressed /><IconButton label="Cable" icon="Cable" /><IconButton label="Borrar" icon="Trash2" /></ToolbarGroup>
          <ToolbarSeparator />
          <ToolbarGroup label="Vista"><IconButton label="Acercar" icon="ZoomIn" /><IconButton label="Alejar" icon="ZoomOut" /><IconButton label="Ajustar" icon="Maximize" /></ToolbarGroup>
          <Button size="sm" variant="secondary">Una acción más</Button>
          <Button size="sm" variant="secondary">Otra acción</Button>
          <Button size="sm" variant="secondary">Y otra más</Button>
        </Toolbar>
      </Section>
    </Stack>
  );
}
