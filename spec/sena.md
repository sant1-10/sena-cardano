# Seña

## Overview

Un **cliente** deposita ADA como seña. El **comercio** puede cobrarla con su
firma antes de la fecha límite. Si la fecha pasa sin que la cobre, el cliente
puede recuperarla.

## Actors

| Actor    | Role                                                              |
|----------|-------------------------------------------------------------------|
| Cliente  | Deposita la seña y la recupera si venció sin cobrarse.            |
| Comercio | Cobra la seña, con su firma, antes de la fecha límite.            |

## Assets

- **Seña**: el ADA bloqueado en la dirección del script. No se mintean tokens.

## Validators

### `sena` (spending validator)

Parameters: ninguno.

Datum `SenaDatum`, en este orden:
- `cliente: VerificationKeyHash`
- `comercio: VerificationKeyHash`
- `limite: Int` (tiempo POSIX en milisegundos)

Redeemer: `Cobrar` (constructor 0) | `Recuperar` (constructor 1).

| Redeemer    | Must hold                                                                          |
|-------------|------------------------------------------------------------------------------------|
| `Cobrar`    | Firma `comercio` y todo el rango de validez es estrictamente anterior a `limite`.   |
| `Recuperar` | Firma `cliente` y todo el rango de validez es estrictamente posterior a `limite`.   |

Sin datum, el gasto falla.

## Transactions

| | Depositar | Cobrar | Recuperar |
|---|---|---|---|
| Inputs  | UTxOs del cliente | UTxO de la seña | UTxO de la seña |
| Outputs | ADA en el script con datum inline | A elección del comercio | A elección del cliente |
| Firmas  | Cliente | Comercio | Cliente |
| Validez | Libre | Con fin, hasta `limite` (exclusivo) | Con inicio, después de `limite` |
| Mint    | Ninguno | Ninguno | Ninguno |

## Invariants

1. Solo el comercio puede gastar antes de `limite`, y solo el cliente después.
2. Nunca pueden gastar los dos en el mismo momento.
3. Las reglas no dependen de los outputs, por lo que no hay doble satisfacción.

## Out of scope

- Validar el depósito: los scripts no se ejecutan al recibir fondos. Un datum
  ausente o inválido bloquea los fondos, y el comercio debe verificar datum y
  monto antes de aceptar una seña.
- Cobros parciales, cancelación anticipada o prórroga.

## Implementation

- Validator y tests: `on-chain/validators/sena.ak`.
- Transacciones y tests: `off-chain/src/sena.ts` y `off-chain/src/sena.test.ts`.
  El off-chain exige un mínimo de 2 ADA y limita el vencimiento de la
  transacción de cobro a 2 horas; el contrato no impone ninguno de los dos.
