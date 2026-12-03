import {
  type Data,
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  deserializeAddress,
  MeshTxBuilder,
  MeshWallet,
  mConStr0,
  mConStr1,
  OfflineFetcher,
  SLOT_CONFIG_NETWORK,
  slotToBeginUnixTime,
  UTxO,
} from "@meshsdk/core";
import {
  getTransactionOutputs,
  getTransactionValidityInterval,
  OfflineEvaluatorScalus,
} from "@meshsdk/core-cst";
import { beforeAll, describe, expect, it } from "vitest";

import { bundledBlueprint, hasBundledBlueprint } from "./contract.js";
import { parseSenaDatum, SenaContract, senaDatumToData } from "./sena.js";

// Sin red ni devnet: wallets descartables, UTxOs inventados y el validador
// compilado ejecutado localmente con el evaluador de Mesh.
const LIMITE = 1_800_000_000_500; // a mitad de un slot, a propósito
const ANTES = LIMITE - 600_000;
const DESPUES = LIMITE + 600_000;
const SLOTS = SLOT_CONFIG_NETWORK.preview;
const SENA = 10_000_000n;

type Actor = { address: string; keyHash: string; wallet: any };

async function actor(id: number): Promise<Actor> {
  const words = MeshWallet.brew() as string[];
  const mesh = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await mesh.init();
  const address = await mesh.getChangeAddress();
  const utxo = (outputIndex: number, lovelace: string): UTxO => ({
    input: { txHash: id.toString(16).padStart(64, "0"), outputIndex },
    output: { address, amount: [{ unit: "lovelace", quantity: lovelace }] },
  });
  const utxos = [utxo(0, "100000000"), utxo(1, "10000000")];
  return {
    address,
    keyHash: deserializeAddress(address).pubKeyHash,
    wallet: {
      getUtxos: async () => utxos,
      getCollateral: async () => [utxos[1]],
      getChangeAddress: async () => address,
      signTx: (tx: string) => mesh.signTx(tx),
      submitTx: async () => "",
    },
  };
}

describe.runIf(hasBundledBlueprint())("Seña off-chain", () => {
  let cliente: Actor, comercio: Actor, extrano: Actor;
  let fetcher: any;
  let evaluator: OfflineEvaluatorScalus;
  let sena: UTxO;

  const contrato = (a: Actor, now: number, extra: object = {}) =>
    new SenaContract({
      fetcher,
      submitter: undefined as never,
      evaluator,
      wallet: a.wallet,
      network: "preview",
      now: () => now,
      ...extra,
    });

  beforeAll(async () => {
    [cliente, comercio, extrano] = (await Promise.all([1, 2, 3].map(actor))) as [
      Actor,
      Actor,
      Actor,
    ];
    const known: UTxO[] = [];
    for (const a of [cliente, comercio, extrano]) known.push(...(await a.wallet.getUtxos()));
    const offline = new OfflineFetcher("preview");
    fetcher = Object.assign(Object.create(offline), {
      fetchCostModels: async () => [
        DEFAULT_V1_COST_MODEL_LIST,
        DEFAULT_V2_COST_MODEL_LIST,
        DEFAULT_V3_COST_MODEL_LIST,
      ],
      fetchProtocolParameters: async () => DEFAULT_PROTOCOL_PARAMETERS,
      fetchUTxOs: async (hash: string, index?: number) =>
        known.filter(
          (u) =>
            u.input.txHash === hash &&
            (index === undefined || u.input.outputIndex === index),
        ),
      fetchAddressUTxOs: async (address: string) =>
        known.filter((u) => u.output.address === address),
    });
    evaluator = new OfflineEvaluatorScalus(fetcher, "preview");

    // La seña de los tests sale de la transacción de bloqueo real.
    const c = contrato(cliente, ANTES);
    const tx = await c.bloquearSena({
      direccionComercio: comercio.address,
      lovelace: SENA,
      limite: LIMITE,
    });
    sena = getTransactionOutputs(tx).find((u) => u.output.address === c.scriptAddress)!;
    known.push(sena);
  });

  it("usa el mismo script que el blueprint", () => {
    const c = contrato(cliente, ANTES);
    const v = bundledBlueprint!.validators.find((x) => x.title === "sena.sena.spend")!;
    expect(c.scriptHash).toBe(v.hash);
    expect(c.scriptAddress.startsWith("addr_test1")).toBe(true);
  });

  it("bloquea el monto con el datum correcto", () => {
    expect(sena.output.amount).toEqual([
      { unit: "lovelace", quantity: SENA.toString() },
    ]);
    expect(parseSenaDatum(sena)).toEqual({
      cliente: cliente.keyHash,
      comercio: comercio.keyHash,
      limite: LIMITE,
    });
  });

  it("rechaza depósitos inválidos", async () => {
    const c = contrato(cliente, ANTES);
    const ok = { direccionComercio: comercio.address, lovelace: SENA, limite: LIMITE };
    await expect(c.bloquearSena({ ...ok, lovelace: 1n })).rejects.toThrow("mínima");
    await expect(c.bloquearSena({ ...ok, limite: ANTES })).rejects.toThrow("futura");
    await expect(c.bloquearSena({ ...ok, limite: NaN })).rejects.toThrow("futura");
    await expect(
      c.bloquearSena({ ...ok, direccionComercio: "addr1xyz" }),
    ).rejects.toThrow("preview");
    await expect(
      c.bloquearSena({ ...ok, direccionComercio: c.scriptAddress }),
    ).rejects.toThrow("script");
  });

  it("el comercio cobra antes del límite (ejecuta el validador)", async () => {
    const tx = await contrato(comercio, ANTES).cobrarSena(sena);
    const { invalidBefore, invalidHereafter } = getTransactionValidityInterval(tx);
    expect(invalidBefore).toBeUndefined();
    expect(slotToBeginUnixTime(invalidHereafter!, SLOTS)).toBeLessThanOrEqual(LIMITE);
    expect(
      getTransactionOutputs(tx).every((u) => u.output.address === comercio.address),
    ).toBe(true);
    // Vuelve a correr el script sobre la transacción final.
    expect(await evaluator.evaluateTx(tx)).toHaveLength(1);
  });

  it("acota el vencimiento si el límite está lejos", async () => {
    const now = LIMITE - 30 * 24 * 3600_000;
    const tx = await contrato(comercio, now).cobrarSena(sena);
    const { invalidHereafter } = getTransactionValidityInterval(tx);
    expect(slotToBeginUnixTime(invalidHereafter!, SLOTS)).toBeLessThanOrEqual(
      now + 2 * 3600_000,
    );
  });

  it("el cliente recupera pasado el límite (ejecuta el validador)", async () => {
    const tx = await contrato(cliente, DESPUES).recuperarSena(sena);
    const { invalidBefore } = getTransactionValidityInterval(tx);
    expect(slotToBeginUnixTime(invalidBefore!, SLOTS)).toBeGreaterThan(LIMITE);
    expect(
      getTransactionOutputs(tx).every((u) => u.output.address === cliente.address),
    ).toBe(true);
    expect(await evaluator.evaluateTx(tx)).toHaveLength(1);
  });

  it("rechaza fuera de plazo, incluso en el borde", async () => {
    for (const now of [LIMITE, DESPUES])
      await expect(contrato(comercio, now).cobrarSena(sena)).rejects.toThrow("ya pasó");
    for (const now of [ANTES, LIMITE])
      await expect(contrato(cliente, now).recuperarSena(sena)).rejects.toThrow(
        "Todavía no pasó",
      );
  });

  it("rechaza a la wallet equivocada", async () => {
    for (const a of [cliente, extrano])
      await expect(contrato(a, ANTES).cobrarSena(sena)).rejects.toThrow("no es la de");
    for (const a of [comercio, extrano])
      await expect(contrato(a, DESPUES).recuperarSena(sena)).rejects.toThrow(
        "no es la de",
      );
  });

  it("rechaza datums y direcciones ajenas", async () => {
    const sinDatum = { ...sena, output: { ...sena.output, plutusData: undefined } };
    const basura = { ...sena, output: { ...sena.output, plutusData: "d87980" } };
    const otraDir = { ...sena, output: { ...sena.output, address: extrano.address } };
    expect(() => parseSenaDatum(sinDatum)).toThrow("datum");
    expect(() => parseSenaDatum(basura)).toThrow("datum");
    await expect(contrato(comercio, ANTES).cobrarSena(otraDir)).rejects.toThrow(
      "dirección",
    );
  });

  it("encuentra la seña por el hash de la transacción", async () => {
    const c = contrato(comercio, ANTES);
    expect(await c.getSenaUtxo(sena.input.txHash)).toEqual(sena);
    expect(await c.getSenaUtxo("f".repeat(64))).toBeUndefined();
  });

  // Saltea los controles off-chain: el que debe rechazar es el contrato.
  describe("el validador compilado", () => {
    const armar = async (
      a: Actor,
      redeemer: Data,
      plazo: { desde?: number; hasta?: number },
      firma: string,
    ) => {
      const [fondos, colateral] = await a.wallet.getUtxos();
      const b = new MeshTxBuilder({ fetcher, evaluator, network: "preview" });
      b.setCostModels(await fetcher.fetchCostModels());
      const c = contrato(a, ANTES);
      b.spendingPlutusScript("V3")
        .txIn(
          sena.input.txHash,
          sena.input.outputIndex,
          sena.output.amount,
          sena.output.address,
        )
        .txInInlineDatumPresent()
        .txInRedeemerValue(redeemer)
        .txInScript((c as any).scriptCbor)
        .requiredSignerHash(firma);
      if (plazo.desde) b.invalidBefore(plazo.desde);
      if (plazo.hasta) b.invalidHereafter(plazo.hasta);
      return b
        .changeAddress(a.address)
        .txInCollateral(
          colateral.input.txHash,
          colateral.input.outputIndex,
          colateral.output.amount,
          colateral.output.address,
        )
        .selectUtxosFrom([fondos])
        .complete();
    };
    const slot = (ms: number) =>
      Math.floor((ms - SLOTS.zeroTime) / SLOTS.slotLength) + SLOTS.zeroSlot;
    const temprano = { hasta: slot(LIMITE) };
    const tarde = { desde: slot(LIMITE) + 1 };
    const cobrar = mConStr0([]);
    const recuperar = mConStr1([]);

    it("acepta los dos casos válidos (control)", async () => {
      await armar(comercio, cobrar, temprano, comercio.keyHash);
      await armar(cliente, recuperar, tarde, cliente.keyHash);
    });

    it("rechaza firmas y plazos incorrectos", async () => {
      const casos: Parameters<typeof armar>[] = [
        [cliente, cobrar, temprano, cliente.keyHash],
        [extrano, cobrar, temprano, extrano.keyHash],
        [comercio, cobrar, { hasta: slot(LIMITE) + 1 }, comercio.keyHash],
        [comercio, cobrar, {}, comercio.keyHash],
        [comercio, recuperar, tarde, comercio.keyHash],
        [extrano, recuperar, tarde, extrano.keyHash],
        [cliente, recuperar, { desde: slot(LIMITE) }, cliente.keyHash],
        [cliente, recuperar, {}, cliente.keyHash],
      ];
      for (const caso of casos) {
        await expect(armar(...caso)).rejects.toMatchObject({
          cause: { name: "ScriptEvaluationError" },
        });
      }
    });
  });

  it("el datum usa el orden del contrato", () => {
    expect(senaDatumToData({ cliente: "aa", comercio: "bb", limite: 1 })).toEqual(
      mConStr0(["aa", "bb", 1]),
    );
  });
});
