# Seña — depósitos de garantía on-chain en Cardano

> **EN:** *Seña* is a Cardano smart contract for merchant deposits. A customer locks a deposit for a merchant with a deadline. The merchant can collect it before the deadline; if they don't, the customer can take it back after the deadline. No intermediaries, no trust needed.

## El problema

En Argentina, para reservar un turno, encargar un producto o señar una compra, se deja una **seña** en efectivo o por transferencia. El cliente tiene que confiar en que el comercio va a cumplir, y el comercio en que el cliente va a volver. Si algo sale mal, recuperar la plata depende de la buena voluntad de la otra parte.

## La solución

Seña bloquea el depósito en un contrato inteligente con tres datos:

| Campo | Qué es |
|-------|--------|
| `cliente` | quien deja la seña |
| `comercio` | quien la puede cobrar |
| `limite` | fecha y hora límite |

Reglas que valida el contrato:

- **Cobrar:** solo el **comercio**, con su firma, y **antes del límite**.
- **Recuperar:** solo el **cliente**, con su firma, y **después del límite**.
- Cualquier otra combinación (sin firma, firma de un tercero, fuera de plazo, sin rango de validez o sin datum) se rechaza.
- Nunca pueden gastar los dos en el mismo momento, y las reglas no dependen de los outputs (sin doble satisfacción).

Especificación completa: [`spec/sena.md`](spec/sena.md) · Validador: [`on-chain/validators/sena.ak`](on-chain/validators/sena.ak) · Off-chain: [`off-chain/src/sena.ts`](off-chain/src/sena.ts) · Web: [`web/src/main.js`](web/src/main.js)

## Cómo funciona

```
 Cliente                        Contrato "sena"                      Comercio
    │  1. deja la seña (ADA + datum)  │                                  │
    │ ───────────────────────────────▶│                                  │
    │                                 │  2a. antes del límite, firma     │
    │                                 │◀──────────────────────────────── │  cobra
    │  2b. después del límite, firma  │                                  │
    │ ───────────────────────────────▶│  recupera                        │
```

- **Dejar la seña** es una transacción común: el cliente manda ADA a la dirección del contrato con un *datum inline* (`cliente`, `comercio`, `limite`). El contrato no se ejecuta acá.
- **Cobrar** y **recuperar** gastan ese UTxO y ahí sí corre el validador, que revisa dos cosas: **quién firma** (`extra_signatories`) y **cuándo** (el *rango de validez* de la transacción completo antes o después del límite).
- El tiempo en Cardano se prueba con el rango de validez: el nodo solo acepta la transacción si el momento actual cae dentro de ese rango, así que el contrato puede confiar en él.

## Stack

| Parte | Herramienta | Carpeta |
|-------|-------------|---------|
| Contrato (on-chain) | Aiken (Plutus V3) | `on-chain/` |
| Transacciones (off-chain) | MeshJS + TypeScript | `off-chain/` |
| Interfaz web | Vite + MeshJS, billetera CIP-30 (Lace, Eternl) | `web/` |
| Red local | Yaci DevKit | `devnet/` |
| Especificación | Markdown | `spec/` |

Generado con [cardano-init](https://github.com/input-output-hk/cardano-init). Red: **preview**. El contrato y el off-chain se conectan solo a través del blueprint CIP-57 (`blueprint/plutus.json`) y del `.env`, como pide la plantilla.

> **Nota:** el ejemplo `giftcard` (validador, spec y CLI) es la plantilla que trae cardano-init. Lo dejamos como referencia; el proyecto del hackatón es **Seña**.

## Tests

```bash
just test
```

- **Aiken:** 23/23 tests, de los cuales 18 son del validador Seña (firmas, plazos, bordes del límite, datum faltante).
- **MeshJS:** 36 tests pasan, incluida la ejecución del validador compilado desde off-chain.

Los casos borde del límite están cubiertos a propósito: cobrar con un rango que termina justo en el límite pasa (el extremo es exclusivo), y cobrar con un rango que incluye el límite falla. Recuperar justo en el límite, o con un rango que cruza el límite, también falla.

## Probarlo en la red Preview

Hacen falta dos billeteras de prueba (una de cliente y otra de comercio) en la red **Preview**, con ADA de prueba del [faucet de Cardano](https://docs.cardano.org/cardano-testnets/tools/faucet).

### Desde la web

```bash
cd web
npm install
npm run dev
```

1. Conectá la billetera del **cliente**, poné la dirección del comercio, el monto (mínimo 2 ADA) y la fecha límite, y tocá **Dejar seña**. Te devuelve el código de la seña (el hash de la transacción).
2. Conectá la billetera del **comercio**, pegá el código, **Buscar seña** y **Cobrar**.
3. O, pasada la fecha límite, desde la billetera del **cliente**: **Buscar seña** y **Recuperar**.

La web consulta la cadena con **Koios** (gratis, sin clave). Como Koios no acepta pedidos directos desde el navegador, el servidor de Vite los reenvía (`/koios`), así que la web se usa con `npm run dev` o `npm run preview`.

### Desde la terminal

Con `MNEMONIC` y `BLOCKFROST_PROJECT_ID` en `off-chain/.env.local` (ver `off-chain/.env.example`):

```bash
just -f off-chain/Justfile sena-bloquear <direccionComercio> 5 2027-01-15T18:00:00-03:00
just -f off-chain/Justfile sena-ver <txHash>
just -f off-chain/Justfile sena-cobrar <txHash>      # con la wallet del comercio
just -f off-chain/Justfile sena-recuperar <txHash>   # con la wallet del cliente
```

## Decisiones de diseño

- **Sin parámetros en el script:** todas las señas comparten una sola dirección y los datos de cada una van en el datum. Es más simple de auditar y de buscar.
- **Firma + plazo y nada más:** quien firma decide a dónde van los fondos, así que no hace falta revisar los outputs. Eso evita la doble satisfacción al gastar varias señas juntas.
- **Rango de validez completo:** se exige que *todo* el rango quede antes (cobrar) o después (recuperar) del límite. Una transacción sin rango se rechaza.
- **Off-chain más estricto que el contrato:** la web y la CLI piden mínimo 2 ADA, fecha futura, direcciones de wallet de la red correcta, y acotan el vencimiento de la transacción de cobro a 2 horas.

## Limitaciones y próximos pasos

- El contrato no puede validar el depósito (los scripts no corren al recibir fondos). El comercio debe revisar monto y datum antes de aceptar una seña; la web lo muestra con **Buscar seña**.
- No hay cobro parcial, cancelación anticipada ni prórroga del plazo.
- Yaci DevKit no corre en Windows, así que el test de integración (`just test-integration`) quedó fuera de `just test`.
- Próximos pasos: señas en pesos con una stablecoin, link o QR para compartir la seña, y aviso al comercio cuando recibe una.

## Autor

Santiago Fernandez ([@sant1-10](https://github.com/sant1-10)). Cardano DevEx Hackathon, diciembre 2026.
