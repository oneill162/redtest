# Network tools logic (`src/features/tools/net/logic`)

Pure TypeScript, no framework, no DOM. Import everything from `./logic` (`index.ts`).

## Conventions

- Functions never throw. They return `Result<T>`: `{ ok: true, value } | { ok: false, error }`.
  `error` = `{ code, message (Spanish), field?, hint?, details? }`; `field` matches the parameter name so the UI can mark the input.
- Results carry display-ready strings plus structured data. Most calculators include `steps: SolutionStep[]`
  (`{ id, title, text, math?, result?, rows? }`) explaining HOW the answer is obtained; text is Spanish, technical terms stay in English.
- Numbers: `formatInteger` groups digits with a NO-BREAK SPACE (`65 534`) and uses a dot as decimal mark. Big IPv6 counts are `bigint` (`BigCount`).
- Uses `src/lib/ipv4.ts` (parse/format/mask helpers) and builds on it; `src/lib/mac.ts` rules are mirrored in `mac-tools.ts`.

## IPv4 (`subnet.ts`, `vlsm.ts`, `summarize.ts`)

| Function | What it does |
|---|---|
| `analyzeSubnet(input, { parentPrefix?, siblingLimit?, ambiguous?, assumeClassful? })` | Full analysis of `"10.0.0.5/20"`, `"10.0.0.5 255.255.240.0"`, `"10.0.0.5 0.0.15.255"` or `{ address, prefix \| mask \| wildcard }`: network, broadcast, first/last host, counts, mask, wildcard, `binary` (with network/host boundary), `ipClass`, `scope`, `addressRole` (network/broadcast/host), `previous`/`next`, `magic` (block-size method), optional `siblings`, `steps`. |
| `splitSubnet(parent, newPrefix, { offset?, limit?, centerOn? })` | Equal subnets of a parent block (paged, default 64). |
| `planVlsm(base, [{ name, hosts }], { pointToPoint31? })` | VLSM: largest first, smallest sufficient prefix. Returns `allocations` (subnet, prefix, mask, range, broadcast, `hostsNeeded`, `hostsAvailable`, `waste`), `freeBlocks`, `totals`, `steps`. Error `does-not-fit` when the base is too small. |
| `planFixedSubnets(base, { subnets: N } \| { hostsPerSubnet: N })` | FLSM: new prefix, subnet list, spare subnets/hosts. |
| `prefixForHosts(hosts)` | Smallest prefix for N usable hosts. |
| `summarizeRoutes(networks[])` | Exact covering summary, `exact` flag, `extraAddresses`/`extraBlocks` and `exactAggregates` (the no-waste alternative). |
| `checkOverlaps(subnets[])` | Pairwise conflicts (identical / nested), sorted address plan, verdict text. |

```ts
analyzeSubnet('10.0.0.5/20')   // ok: network 10.0.0.0, broadcast 10.0.15.255, 4 094 hosts, magic.blockSize 16
planVlsm('192.168.1.0/24', [{ name: 'Ventas', hosts: 100 }, { name: 'IT', hosts: 50 }, { name: 'WAN', hosts: 2 }])
summarizeRoutes(['192.168.0.0/24', '192.168.1.0/24', '192.168.2.0/24', '192.168.3.0/24']) // 192.168.0.0/22 exact
```

## Wildcards (`wildcard.ts`)

`maskToWildcard(mask | prefix)`, `wildcardToMask(wildcard)`, `describeWildcardMatch(base, wildcard)` (range/pattern per octet, non-contiguous explanation, ACL notation `host`/`any`),
`testWildcardMatch(ip, base, wildcard)` (which bits break the match), `wildcardForAddresses(list)` and `wildcardForRange(first, last)` (single entry when possible, otherwise the tightest entry plus an exact CIDR cover).

## Bases and bits (`bases.ts`)

`convertBase(text, 2|8|10|16|'auto')` (arbitrary size via bigint, accepts `0x`/`0b`/`0o` and separators), `ipv4OctetView(ip)` (per-bit weights 128…1), `ipv4BitwiseAnd(ip, mask | prefix)` (bit-by-bit AND columns).

## IPv6 (`ipv6.ts`)

`isValidIpv6`, `expandIpv6`, `compressIpv6` (RFC 5952), `convertIpv6Notation` (steps), `classifyIpv6` / `analyzeIpv6` (global unicast, unique-local, link-local, multicast with scope/flags, documentation, loopback…),
`ipv6PrefixInfo(addr[/len], prefix?)` (network, range, `slash64Count`, typical use), `listIpv6Subnets(parent, newPrefix, { limit })`, `eui64Address(mac, '/64 prefix')`, `solicitedNodeAddress(addr)` (+ multicast MAC).

## MAC (`mac-tools.ts`)

`parseMac`, `convertMacFormat(mac, 'colon' | 'colon-upper' | 'hyphen' | 'cisco' | 'bare' | 'bare-upper')`, `analyzeMac(mac)` (I/G and U/L bits, OUI/NIC, well-known multicast, EUI-64), `macToEui64(mac)`.

## Transfer and bandwidth (`transfer.ts`)

`transferTime({ size, sizeUnit, rate, rateUnit, overheadPercent?, utilizationPercent? })` (700 MB at 100 Mbps = 56 s; unit-pitfall `warnings`),
`requiredBandwidth({ size, sizeUnit, window, windowUnit, overheadPercent? })` (suggests a standard link), `convertRate(value, unit)`, `convertSize(value, unit)`.
Units: `RATE_UNITS`, `SIZE_UNITS`, `TIME_UNITS`, `OVERHEAD_PRESETS`, `TRANSFER_PITFALLS`.

## Reference datasets (`data/`)

- `PORT_ENTRIES` (71 entries: port, transport, name, Spanish purpose, `secureAlternative`, tags), `findPort`, `searchPorts`, `portsByTag`, `portRangeOf`, `PORT_RANGES`.
- `OSI_LAYERS` (PDU, devices, protocols, `typicalFaults`, `checks`), `TCPIP_LAYERS`, `layerByNumber`.
- `ICMP_TYPES`, `ICMP_NOTES`, `ADMIN_DISTANCES` (Cisco IOS defaults), `PREFIX_TABLE` (/0 to /32) and `PREFIX_CHEAT_SHEET` (/8 to /32), `ETHERNET_STANDARDS`, `CABLE_CATEGORIES`.
- `PRIVATE_IPV4_RANGES`, `IPV4_SPECIAL_RANGES`, `IPV4_WELL_KNOWN_MULTICAST`, `IPV6_SPECIAL_RANGES`, `IPV6_WELL_KNOWN_MULTICAST`.

## Practice (`practice.ts`, `flashcards.ts`, `prng.ts`)

All generators are deterministic for a given `seed` (number or string). `createRng(seed)` gives `next/int/pick/shuffle/chance`.

```ts
const quiz = generateQuiz({ seed: 7, count: 10, difficulty: 'medium', kinds: ['network-address', 'same-subnet'] });
const q = quiz[0];                       // { id, kind, prompt, answerType, inputHint, answer, hint, steps, explanation }
const check = checkAnswer(q, userText);  // { correct, normalized, expected, feedback, malformed }
```

Kinds (`QUESTION_KINDS`): network/broadcast/first-host/last-host/host-range/host-count, subnet-of-host, same-subnet, smallest-prefix, convert-mask, binary-convert.
Difficulty: `easy` (/24-/30, 192.168.x), `medium` (/17-/30), `hard` (/9-/30, any address). `checkAnswer` tolerates spaces, a missing "/", mask instead of prefix, thousands separators, Sí/si/yes, binary without leading zeros, several range separators; `malformed: true` means the text was not understood (do not count it as a miss).

`generatePortFlashcards({ seed, count, direction?, tags? })` and `generateLayerQuestions({ seed, count, mode?: 'terms' | 'faults' | 'mixed' })` return multiple-choice `Flashcard`s (`prompt`, `choices`, `answer`, `explanation`); validate with `checkFlashcard(card, text)`.

## Known limits

`analyzeSubnet` and friends are IPv4 only; IPv6 lives in `ipv6.ts`. Lists are capped (`SPLIT_MAX_LIMIT` 1024, `VLSM_MAX_REQUIREMENTS` 256, `NETWORK_LIST_MAX` 512). Administrative distances are Cisco IOS defaults (other vendors differ).
