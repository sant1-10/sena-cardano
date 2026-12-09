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

Especificación completa: [`spec/sena.md`](spec/sena.md) · Validador: [`on-chain/validators/sena.ak`](on-chain/validators/sena.ak) · Off-chain: [`off-chain/src/sena.ts`](off-chain/src/sena.ts)

## Stack

| Parte | Herramienta | Carpeta |
|-------|-------------|---------|
| Contrato (on-chain) | Aiken | `on-chain/` |
| Transacciones (off-chain) | MeshJS + TypeScript | `off-chain/` |
| Interfaz web | Vite | `web/` |
| Red local | Yaci DevKit | `devnet/` |

Generado con [cardano-init](https://github.com/input-output-hk/cardano-init). Red: **preview**.

## Tests

```bash
just test
```

- **Aiken:** 23/23 tests, de los cuales 18 son del validador Seña (firmas, plazos, bordes del límite, datum faltante).
- **MeshJS:** 36 tests pasan, incluida la ejecución del validador compilado desde off-chain.

## Correr la web

```bash
cd web
npm install
npm run dev
```

## Autor

Santiago Fernandez ([@sant1-10](https://github.com/sant1-10)). Cardano DevEx Hackathon, diciembre 2026.
