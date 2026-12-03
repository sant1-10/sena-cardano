import {
  type Data,
  deserializeAddress,
  deserializeDatum,
  IEvaluator,
  IFetcher,
  ISubmitter,
  mConStr0,
  mConStr1,
  MeshTxBuilder,
  resolveScriptHash,
  serializePlutusScript,
  SLOT_CONFIG_NETWORK,
  slotToBeginUnixTime,
  unixTimeToEnclosingSlot,
  UTxO,
} from "@meshsdk/core";
import { applyParamsToScript } from "@meshsdk/core-cst";

import {
  bundledBlueprint,
  findValidator,
  LANGUAGE_VERSION,
  type GiftCardWallet,
} from "./contract.js";

// Off-chain de la seña (ver ../../spec/sena.md). Como contract.ts, no depende
// de Node: se puede importar desde un frontend.

export type SenaNetwork = "preview" | "preprod" | "mainnet";

/** Datos guardados junto a la seña. Los hashes son de claves de pago (hex). */
export type SenaDatum = {
  cliente: string;
  comercio: string;
  /** Fecha límite: tiempo POSIX en milisegundos. */
  limite: number;
};

export type SenaContractInput = {
  fetcher: IFetcher;
  submitter: ISubmitter;
  /** Por defecto, el `submitter` si también sabe evaluar (p. ej. Blockfrost). */
  evaluator?: IEvaluator;
  wallet: GiftCardWallet;
  network: SenaNetwork;
  /** Reloj en milisegundos; se puede reemplazar en los tests. */
  now?: () => number;
};

// Mínimo conservador: deja lugar al min-UTxO y a la comisión de cobro.
export const MIN_SENA_LOVELACE = 2_000_000n;

// El nodo no convierte a tiempo slots muy lejanos, así que el vencimiento de la
// transacción de cobro se acota aunque la fecha límite esté a semanas.
const MAX_TTL_MS = 2 * 60 * 60 * 1000;

const KEY_HASH = /^[0-9a-f]{56}$/;

export function senaDatumToData(datum: SenaDatum) {
  return mConStr0([datum.cliente, datum.comercio, datum.limite]);
}

/** Lee el datum inline de una seña; falla si no tiene la forma esperada. */
export function parseSenaDatum(utxo: UTxO): SenaDatum {
  const cbor = utxo.output.plutusData;
  if (!cbor) throw new Error("El UTxO no tiene datum inline: no es una seña válida.");

  let data: { constructor?: unknown; fields?: unknown } | undefined;
  try {
    data = deserializeDatum(cbor);
  } catch {
    // Se informa abajo, igual que cualquier otra forma inválida.
  }
  const fields = Array.isArray(data?.fields) ? (data.fields as any[]) : [];
  const cliente = fields[0]?.bytes;
  const comercio = fields[1]?.bytes;
  const limite = Number(fields[2]?.int);
  if (
    Number(data?.constructor) !== 0 ||
    fields.length !== 3 ||
    !KEY_HASH.test(cliente) ||
    !KEY_HASH.test(comercio) ||
    fields[2]?.int === undefined ||
    !Number.isSafeInteger(limite)
  ) {
    throw new Error("El datum del UTxO no es el de una seña válida.");
  }
  return { cliente, comercio, limite };
}

/** Hash de la clave de pago de una dirección de wallet de la red indicada. */
function paymentKeyHash(address: string, network: SenaNetwork): string {
  const prefix = network === "mainnet" ? "addr1" : "addr_test1";
  if (!address.startsWith(prefix)) {
    throw new Error(`La dirección no es de ${network} (debe empezar con ${prefix}).`);
  }
  const { pubKeyHash } = deserializeAddress(address);
  if (!KEY_HASH.test(pubKeyHash)) {
    throw new Error("La dirección debe ser de una wallet, no de un script.");
  }
  return pubKeyHash;
}

export class SenaContract {
  private readonly evaluator?: IEvaluator;
  private readonly now: () => number;
  private readonly scriptCbor: string;
  readonly scriptHash: string;
  readonly scriptAddress: string;

  constructor(private readonly input: SenaContractInput) {
    if (bundledBlueprint === null) {
      throw new Error("Falta el blueprint: corré `just build` desde la raíz.");
    }
    this.evaluator =
      input.evaluator ??
      (typeof (input.submitter as { evaluateTx?: unknown } | undefined)?.evaluateTx ===
      "function"
        ? (input.submitter as unknown as IEvaluator)
        : undefined);
    this.now = input.now ?? Date.now;
    // `sena` no tiene parámetros: esto solo aplica la codificación CBOR.
    this.scriptCbor = applyParamsToScript(
      findValidator(bundledBlueprint, "sena.spend"),
      [],
    );
    this.scriptHash = resolveScriptHash(this.scriptCbor, LANGUAGE_VERSION);
    this.scriptAddress = serializePlutusScript(
      { code: this.scriptCbor, version: LANGUAGE_VERSION },
      undefined,
      input.network === "mainnet" ? 1 : 0,
    ).address;
  }

  private async newTxBuilder(): Promise<MeshTxBuilder> {
    const { fetcher, submitter, network } = this.input;
    const costModels = await fetcher.fetchCostModels();
    const builder = new MeshTxBuilder({
      fetcher,
      submitter,
      evaluator: this.evaluator,
      network,
    });
    builder.setCostModels(costModels);
    return builder;
  }

  private async walletInfo() {
    const utxos = await this.input.wallet.getUtxos();
    if (utxos.length === 0) throw new Error("La wallet no tiene fondos.");
    const address = await this.input.wallet.getChangeAddress();
    return { utxos, address, keyHash: paymentKeyHash(address, this.input.network) };
  }

  /**
   * El cliente (la wallet conectada) deposita la seña. Devuelve la transacción
   * SIN firmar. Solo `signAndSubmit` la envía.
   */
  bloquearSena = async (params: {
    direccionComercio: string;
    lovelace: bigint;
    /** Fecha límite: tiempo POSIX en milisegundos. */
    limite: number;
  }): Promise<string> => {
    const { direccionComercio, lovelace, limite } = params;
    if (lovelace < MIN_SENA_LOVELACE) {
      throw new Error(`La seña mínima es de ${MIN_SENA_LOVELACE} lovelace.`);
    }
    if (!Number.isSafeInteger(limite) || limite <= this.now()) {
      throw new Error("La fecha límite debe ser una fecha futura.");
    }
    const comercio = paymentKeyHash(direccionComercio, this.input.network);
    const { utxos, address, keyHash: cliente } = await this.walletInfo();

    const builder = await this.newTxBuilder();
    return builder
      .txOut(this.scriptAddress, [{ unit: "lovelace", quantity: lovelace.toString() }])
      .txOutInlineDatumValue(senaDatumToData({ cliente, comercio, limite }))
      .changeAddress(address)
      .selectUtxosFrom(utxos)
      .complete();
  };

  /** El comercio cobra, antes del límite. Devuelve la transacción sin firmar. */
  cobrarSena = async (utxo: UTxO): Promise<string> => {
    const datum = parseSenaDatum(utxo);
    const slotConfig = SLOT_CONFIG_NETWORK[this.input.network];
    const now = this.now();
    // Cota superior exclusiva: el slot que contiene al límite empieza en él o antes.
    const hasta = unixTimeToEnclosingSlot(
      Math.min(datum.limite, now + MAX_TTL_MS),
      slotConfig,
    );
    if (now >= slotToBeginUnixTime(hasta, slotConfig)) {
      throw new Error("La fecha límite ya pasó: el comercio no puede cobrar.");
    }
    return this.gastar(utxo, datum.comercio, "el comercio", mConStr0([]), (b) =>
      b.invalidHereafter(hasta),
    );
  };

  /** El cliente recupera, pasado el límite. Devuelve la transacción sin firmar. */
  recuperarSena = async (utxo: UTxO): Promise<string> => {
    const datum = parseSenaDatum(utxo);
    const slotConfig = SLOT_CONFIG_NETWORK[this.input.network];
    // Primer slot que empieza estrictamente después del límite.
    const desde = unixTimeToEnclosingSlot(datum.limite, slotConfig) + 1;
    if (this.now() < slotToBeginUnixTime(desde, slotConfig)) {
      throw new Error(
        "Todavía no pasó la fecha límite: el cliente no puede recuperar la seña.",
      );
    }
    return this.gastar(utxo, datum.cliente, "el cliente", mConStr1([]), (b) =>
      b.invalidBefore(desde),
    );
  };

  private async gastar(
    utxo: UTxO,
    firmante: string,
    rol: string,
    redeemer: Data,
    conPlazo: (builder: MeshTxBuilder) => MeshTxBuilder,
  ): Promise<string> {
    if (utxo.output.address !== this.scriptAddress) {
      throw new Error("El UTxO no está en la dirección del contrato de seña.");
    }
    const { utxos, address, keyHash } = await this.walletInfo();
    if (keyHash !== firmante) {
      throw new Error(`Esta wallet no es la de ${rol} de la seña.`);
    }
    const collateral = (await this.input.wallet.getCollateral())[0];
    if (collateral === undefined) {
      throw new Error("La wallet no tiene colateral (un UTxO solo con ADA, de 5 o más).");
    }

    const builder = await this.newTxBuilder();
    builder
      .spendingPlutusScript(LANGUAGE_VERSION)
      .txIn(
        utxo.input.txHash,
        utxo.input.outputIndex,
        utxo.output.amount,
        utxo.output.address,
      )
      .txInInlineDatumPresent()
      .txInRedeemerValue(redeemer)
      .txInScript(this.scriptCbor)
      .requiredSignerHash(firmante);
    return conPlazo(builder)
      .changeAddress(address)
      .txInCollateral(
        collateral.input.txHash,
        collateral.input.outputIndex,
        collateral.output.amount,
        collateral.output.address,
      )
      .selectUtxosFrom(utxos)
      .complete();
  }

  /**
   * La seña sin gastar creada por `txHash`, o undefined si no existe, ya se
   * gastó o todavía no se confirmó. Ignora datums ajenos o mal formados.
   */
  getSenaUtxo = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.input.fetcher.fetchAddressUTxOs(this.scriptAddress);
    return utxos.find((u) => {
      if (u.input.txHash !== txHash) return false;
      try {
        parseSenaDatum(u);
        return true;
      } catch {
        return false;
      }
    });
  };

  signAndSubmit = async (unsignedTx: string): Promise<string> => {
    const signedTx = await this.input.wallet.signTx(unsignedTx, true); // parcial: hay entradas del script
    return this.input.submitter.submitTx(signedTx);
  };
}
