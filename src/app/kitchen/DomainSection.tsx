import { useState } from 'react';
import { Badge, Button, Callout, CodeBlock, ErrorBoundary, Icon, Kbd, Row, Section, Stack, Term } from '@/ui';

function Bomb(): never {
  throw new Error('Error de ejemplo');
}

const GALLERY = ['Router', 'Server', 'Network', 'Cable', 'HardDrive', 'Cpu', 'Wifi', 'Shield', 'Terminal', 'Activity'];

export function DomainSection() {
  const [boom, setBoom] = useState(false);
  return (
    <Stack gap={6}>
      <Section title="Term" description="Toca el término subrayado para ver su definición.">
        <p>
          Cuando un equipo quiere hablar con otra red, envía el paquete a su <Term id="default-gateway">default gateway</Term>; si
          el destino está en otra <Term id="vlan">VLAN</Term> el <Term id="router">router</Term> debe hacer el enrutamiento. Si el id no existe en el glosario,
          el texto se muestra normal y en desarrollo aparece un aviso en la consola.
        </p>
      </Section>

      <Section title="CodeBlock">
        <Stack gap={3}>
          <CodeBlock title="Linux" mode="cli" prompt="admin@srv01:~$" code={'ip -br addr\n> lo      UNKNOWN 127.0.0.1/8\n> eth0    UP      192.168.10.20/24\nsudo systemctl restart ssh'} />
          <CodeBlock title="IOS" mode="cli" prompt="SW1(config)#" code={'vlan 10\n name VENTAS\ninterface gi0/1\n switchport access vlan 10'} />
          <CodeBlock code={'Hostname: sw-core-01\nIP: 192.168.10.2/24'} />
        </Stack>
      </Section>

      <Section title="Kbd, Icon y Badge">
        <Row gap={3} wrap align="center">
          <span>Copiar: <Kbd>Ctrl</Kbd> + <Kbd>C</Kbd></span>
          <Badge tone="info">Registro de iconos</Badge>
        </Row>
        <Row gap={4} wrap>{GALLERY.map((n) => <Icon key={n} name={n} size="lg" label={n} />)}</Row>
      </Section>

      <Section title="ErrorBoundary">
        <Button variant="secondary" onClick={() => setBoom(true)}>Provocar un error</Button>
        <ErrorBoundary resetKey={boom}>{boom ? <Bomb /> : <Callout tone="info">Todo funciona.</Callout>}</ErrorBoundary>
      </Section>
    </Stack>
  );
}
