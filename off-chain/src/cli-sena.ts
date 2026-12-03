import { hasBundledBlueprint } from "./contract.js";
import { createSenaContractFromEnv, loadEnv } from "./node.js";
import { parseSenaDatum } from "./sena.js";

// CLI de la seña. Se usa con las recetas `sena-*` del Justfile.

const USO = `Uso:
  bloquear <direccionComercio> <ada> <fechaLimite>   (p. ej. 2027-01-15T18:00:00-03:00)
  ver <txHash>
  cobrar <txHash>
  recuperar <txHash>`;

function parseAda(ada: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(ada);
  if (!match) throw new Error(`Monto inválido: "${ada}". Ejemplo: 10 o 10.5`);
  return BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

function parseLimite(fecha: string): number {
  // Sin zona horaria la fecha dependería de la máquina que corre el comando.
  if (!/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(fecha)) {
    throw new Error("La fecha límite debe incluir zona horaria: 2027-01-15T18:00:00-03:00");
  }
  const ms = Date.parse(fecha);
  if (Number.isNaN(ms)) throw new Error(`Fecha límite inválida: "${fecha}".`);
  return ms;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const expected = { bloquear: 3, ver: 1, cobrar: 1, recuperar: 1 }[command ?? ""];
  if (expected === undefined || args.length !== expected) throw new Error(USO);

  // Se validan antes de tocar la wallet o la red.
  const bloqueo =
    command === "bloquear"
      ? {
          direccionComercio: args[0]!,
          lovelace: parseAda(args[1]!),
          limite: parseLimite(args[2]!),
        }
      : undefined;

  if (!hasBundledBlueprint()) {
    throw new Error("Falta el blueprint: corré `just build` desde la raíz.");
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(`Falta configurar: ${env.missing.join(", ")}. Ver .env.example.`);
  }
  const { contract } = await createSenaContractFromEnv({ env: env.env });

  if (bloqueo) {
    const tx = await contract.signAndSubmit(await contract.bloquearSena(bloqueo));
    console.log(`Seña enviada (falta la confirmación de la red).\n  tx: ${tx}`);
    return;
  }

  const utxo = await contract.getSenaUtxo(args[0]!);
  if (!utxo) {
    throw new Error("No hay una seña sin gastar en esa transacción (o no se confirmó aún).");
  }
  if (command === "ver") {
    const { cliente, comercio, limite } = parseSenaDatum(utxo);
    for (const { unit, quantity } of utxo.output.amount) {
      console.log(
        unit === "lovelace" ? `Monto: ${Number(quantity) / 1e6} ADA` : `${quantity} ${unit}`,
      );
    }
    console.log(`Cliente (hash):  ${cliente}`);
    console.log(`Comercio (hash): ${comercio}`);
    const fecha = new Date(limite);
    console.log(
      `Límite: ${Number.isNaN(fecha.getTime()) ? `${limite} ms` : fecha.toISOString()}`,
    );
    return;
  }
  const unsigned =
    command === "cobrar"
      ? await contract.cobrarSena(utxo)
      : await contract.recuperarSena(utxo);
  console.log(`Transacción enviada.\n  tx: ${await contract.signAndSubmit(unsigned)}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
